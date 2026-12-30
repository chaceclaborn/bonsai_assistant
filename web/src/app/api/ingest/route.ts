import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import type { Prisma } from "@/lib/generated/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Devices authenticate with an opaque token of their own, not a user session.
// This route is the only writer of `readings`, and it labels every row itself.

const MAX_BATCH = 500;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
const TRIGGER_TYPES = new Set(["moisture_low", "scheduled", "manual", "emergency"]);

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

/** Coerce to a finite number, else null. Rejects NaN/Infinity/"", keeps 0. */
function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function pct(v: unknown): number | null {
  const n = num(v);
  return n === null ? null : Math.min(100, Math.max(0, n));
}

function int32(v: unknown): number | null {
  const n = num(v);
  return n === null || Math.abs(n) > 0x7fffffff ? null : Math.trunc(n);
}

function seqOf(v: unknown): bigint | null {
  const n = num(v);
  return n !== null && Number.isSafeInteger(n) ? BigInt(n) : null;
}

/** A clock running ahead would keep an old reading looking live, so cap it at now. */
function timestamp(v: unknown): Date {
  const t = typeof v === "string" ? Date.parse(v) : NaN;
  const now = Date.now();
  return new Date(Number.isNaN(t) || t > now + MAX_CLOCK_SKEW_MS ? now : t);
}

async function authenticate(req: Request) {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  // Real tokens are 64 hex chars. Avoids hashing arbitrary payloads.
  if (!token || token.length > 256) return null;
  return prisma.device.findFirst({
    where: { tokenHash: createHash("sha256").update(token).digest("hex"), revokedAt: null },
    select: { id: true, plantId: true, lastSeq: true },
  });
}

async function desiredStateFor(plantId: string | null) {
  if (!plantId) return null;
  const s = await prisma.desiredState.findUnique({ where: { plantId } });
  return (
    s && {
      watering_enabled: s.wateringEnabled,
      trigger_pct: s.triggerPct,
      refill_pct: s.refillPct,
      window_start_hour: s.windowStartHour,
      window_end_hour: s.windowEndHour,
      max_run_seconds: s.maxRunSeconds,
      cooldown_hours: s.cooldownHours,
      updated_at: s.updatedAt,
    }
  );
}

/**
 * Recompute the hourly averages this batch touched, then drop raw rows past
 * three months. Done here rather than on a schedule because Neon's free
 * compute sleeps when idle, and a sleeping database runs no scheduled jobs.
 */
async function rollUp(tx: Prisma.TransactionClient, plantId: string, from: Date, to: Date) {
  await tx.$executeRaw`
    insert into readings_hourly (
      plant_id, hour, moisture_avg, moisture_min, moisture_max,
      temp_avg, humidity_avg, lux_avg, weight_avg, n
    )
    select plant_id, date_trunc('hour', ts, 'UTC'),
           avg(moisture), min(moisture), max(moisture),
           avg(temp_c), avg(humidity), avg(lux), avg(weight_g), count(*)
      from readings
     where plant_id = ${plantId}::uuid
       and source = 'device'
       and ts >= greatest(
             date_trunc('hour', ${from}::timestamptz, 'UTC'),
             date_trunc('hour', now() - interval '3 months', 'UTC'))
       and ts < date_trunc('hour', ${to}::timestamptz, 'UTC') + interval '1 hour'
     group by 1, 2
    on conflict (plant_id, hour) do update
       set moisture_avg = excluded.moisture_avg,
           moisture_min = excluded.moisture_min,
           moisture_max = excluded.moisture_max,
           temp_avg     = excluded.temp_avg,
           humidity_avg = excluded.humidity_avg,
           lux_avg      = excluded.lux_avg,
           weight_avg   = excluded.weight_avg,
           n            = excluded.n
  `;
  await tx.$executeRaw`
    delete from readings
     where plant_id = ${plantId}::uuid
       and ts < date_trunc('hour', now() - interval '3 months', 'UTC')
  `;
}

/**
 * The node polling for its target state. Deliberately advisory -- the node
 * re-validates against its own cooldown and max-run before acting.
 */
export async function GET(req: Request) {
  const device = await authenticate(req);
  if (!device) return json({ error: "unauthorized" }, 401);

  await prisma.device.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } });
  return json({
    device_id: device.id,
    last_seq: Number(device.lastSeq),
    desired_state: await desiredStateFor(device.plantId),
  });
}

export async function POST(req: Request) {
  const device = await authenticate(req);
  if (!device) return json({ error: "unauthorized" }, 401);

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const incoming: any[] = Array.isArray(body?.readings) ? body.readings : [];
  if (incoming.length > MAX_BATCH) return json({ error: "batch_too_large", max: MAX_BATCH }, 413);

  // A device with no plant can still check in, but its readings have nowhere to go.
  const { plantId } = device;
  if (incoming.length > 0 && !plantId) return json({ error: "device_not_assigned_to_plant" }, 409);

  const events: any[] = Array.isArray(body?.watering_events) ? body.watering_events : [];

  const result = await prisma.$transaction(async (tx) => {
    // Locks the device row, so two overlapping uploads can't both pass the check below.
    const [locked] = await tx.$queryRaw<{ last_seq: bigint }[]>`
      select last_seq from devices where id = ${device.id}::uuid for update
    `;
    const lastSeq = locked.last_seq;

    // The node's seq only goes up, so anything at or below the last one is a retry.
    const bySeq = new Map<bigint, any>();
    for (const r of incoming) {
      const seq = seqOf(r?.seq);
      if (seq !== null && seq > lastSeq) bySeq.set(seq, r);
    }

    // plantId and source are ours, never the request's: a device can't claim
    // another plant, or that its readings are anything but device data.
    const rows = plantId
      ? [...bySeq].map(([seq, r]) => ({
          plantId,
          deviceId: device.id,
          seq,
          ts: timestamp(r.ts),
          moisture: pct(r.moisture),
          rawAdc: int32(r.raw_adc),
          tempC: num(r.temp_c),
          humidity: num(r.humidity),
          lux: num(r.lux),
          weightG: num(r.weight_g),
          source: "device",
        }))
      : [];

    if (plantId && rows.length > 0) {
      await tx.reading.createMany({ data: rows });
      const times = rows.map((r) => r.ts.getTime());
      await rollUp(tx, plantId, new Date(Math.min(...times)), new Date(Math.max(...times)));
    }

    // Watering events report what the pump did, not what it was asked to do.
    const eventRows = plantId
      ? events
          .filter((e) => TRIGGER_TYPES.has(e?.trigger_type) && num(e?.duration_seconds) !== null)
          .slice(0, MAX_BATCH)
          .map((e) => ({
            plantId,
            deviceId: device.id,
            ts: timestamp(e.ts),
            triggerType: e.trigger_type as string,
            triggerMoisture: pct(e.trigger_moisture),
            durationSeconds: num(e.duration_seconds)!,
            volumeMl: num(e.volume_ml),
            verified: typeof e.verified === "boolean" ? e.verified : null,
            source: "device",
            notes: typeof e.notes === "string" ? e.notes.slice(0, 500) : null,
          }))
      : [];
    if (eventRows.length > 0) await tx.wateringEvent.createMany({ data: eventRows });

    const newest = rows.reduce((max, r) => (r.seq > max ? r.seq : max), lastSeq);
    await tx.device.update({
      where: { id: device.id },
      data: {
        lastSeenAt: new Date(),
        lastSeq: newest,
        ...(typeof body?.firmware_version === "string"
          ? { firmwareVersion: body.firmware_version.slice(0, 64) }
          : {}),
      },
    });

    return { accepted: rows.length, events: eventRows.length, lastSeq: newest };
  });

  return json({
    accepted: result.accepted,
    duplicates_dropped: incoming.length - result.accepted,
    events_accepted: result.events,
    last_seq: Number(result.lastSeq),
    // Piggybacked so the node gets its target state without a second round trip.
    desired_state: await desiredStateFor(plantId),
  });
}
