import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

// Devices authenticate with an opaque bearer token, not a Supabase JWT, so this
// function is deployed with verify_jwt=false and does its own auth below.
// Everything it writes goes through the service-role client, which is the only
// identity permitted to INSERT into readings (there is no client-role policy).

const MAX_BATCH = 500;

const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Coerce to a finite number, else null. Rejects NaN/Infinity/"", keeps 0. */
function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function clampPct(v: number | null): number | null {
  if (v === null) return null;
  return v < 0 ? 0 : v > 100 ? 100 : v;
}

/** ISO timestamp if parseable, else null (caller falls back to now()). */
function ts(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

type Device = {
  id: string;
  owner_id: string;
  plant_id: string | null;
  last_seq: number;
};

/** Resolve the device from the bearer token. Null means unauthorized. */
async function authenticate(req: Request): Promise<Device | null> {
  const header = req.headers.get("authorization") ?? "";
  const token = header.replace(/^Bearer\s+/i, "").trim();
  // Length guard: real tokens are 64 hex chars. Avoids hashing arbitrary payloads.
  if (!token || token.length > 256) return null;

  const { data, error } = await admin
    .from("devices")
    .select("id, owner_id, plant_id, last_seq")
    .eq("token_hash", await sha256Hex(token))
    .is("revoked_at", null)
    .maybeSingle();

  if (error || !data) return null;
  return data as Device;
}

async function desiredStateFor(plantId: string | null) {
  if (!plantId) return null;
  const { data } = await admin
    .from("desired_state")
    .select(
      "watering_enabled, trigger_pct, refill_pct, window_start_hour, window_end_hour, max_run_seconds, cooldown_hours, updated_at",
    )
    .eq("plant_id", plantId)
    .maybeSingle();
  return data ?? null;
}

Deno.serve(async (req: Request) => {
  const device = await authenticate(req);
  if (!device) return json({ error: "unauthorized" }, 401);

  // GET: the node polling for its target state. Deliberately advisory --
  // the node re-validates against its own cooldown and max-run before acting.
  if (req.method === "GET") {
    await admin
      .from("devices")
      .update({ last_seen_at: new Date().toISOString() })
      .eq("id", device.id);
    return json({ device_id: device.id, last_seq: device.last_seq, desired_state: await desiredStateFor(device.plant_id) });
  }

  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const incoming = Array.isArray(body?.readings) ? body.readings : [];
  if (incoming.length > MAX_BATCH) {
    return json({ error: "batch_too_large", max: MAX_BATCH }, 413);
  }

  // A device with no plant assigned can still check in, but has nowhere to
  // write readings -- readings.plant_id is NOT NULL by design.
  if (incoming.length > 0 && !device.plant_id) {
    return json({ error: "device_not_assigned_to_plant" }, 409);
  }

  // Idempotency: the node's seq is monotonic, so anything at or below the
  // high-water mark is a retry or a replay and is silently dropped.
  const fresh = incoming.filter((r: any) => {
    const s = num(r?.seq);
    return s !== null && s > device.last_seq;
  });

  const rows = fresh.map((r: any) => ({
    plant_id: device.plant_id,
    device_id: device.id,
    ts: ts(r?.ts) ?? new Date().toISOString(),
    seq: num(r?.seq),
    moisture: clampPct(num(r?.moisture)),
    raw_adc: num(r?.raw_adc) === null ? null : Math.trunc(num(r?.raw_adc)!),
    temp_c: num(r?.temp_c),
    humidity: num(r?.humidity),
    lux: num(r?.lux),
    weight_g: num(r?.weight_g),
    // Hardcoded, never taken from the request. A device cannot claim its
    // readings are anything other than real device data.
    source: "device",
  }));

  if (rows.length > 0) {
    const { error } = await admin.from("readings").insert(rows);
    if (error) return json({ error: "insert_failed", detail: error.message }, 500);
  }

  // Watering events report what the pump ACTUALLY did, not what it was asked to do.
  const events = Array.isArray(body?.watering_events) ? body.watering_events : [];
  let eventsAccepted = 0;
  if (events.length > 0 && device.plant_id) {
    const allowed = new Set(["moisture_low", "scheduled", "manual", "emergency"]);
    const eventRows = events
      .filter((e: any) => allowed.has(e?.trigger_type) && num(e?.duration_seconds) !== null)
      .slice(0, MAX_BATCH)
      .map((e: any) => ({
        plant_id: device.plant_id,
        device_id: device.id,
        ts: ts(e?.ts) ?? new Date().toISOString(),
        trigger_type: e.trigger_type,
        trigger_moisture: clampPct(num(e?.trigger_moisture)),
        duration_seconds: num(e.duration_seconds),
        volume_ml: num(e?.volume_ml),
        verified: typeof e?.verified === "boolean" ? e.verified : null,
        source: "device",
        notes: typeof e?.notes === "string" ? e.notes.slice(0, 500) : null,
      }));
    if (eventRows.length > 0) {
      const { error } = await admin.from("watering_events").insert(eventRows);
      if (error) return json({ error: "event_insert_failed", detail: error.message }, 500);
      eventsAccepted = eventRows.length;
    }
  }

  const maxSeq = rows.reduce((m, r) => (r.seq! > m ? r.seq! : m), device.last_seq);
  const patch: Record<string, unknown> = { last_seen_at: new Date().toISOString() };
  if (maxSeq > device.last_seq) patch.last_seq = maxSeq;
  if (typeof body?.firmware_version === "string") {
    patch.firmware_version = body.firmware_version.slice(0, 64);
  }
  await admin.from("devices").update(patch).eq("id", device.id);

  return json({
    accepted: rows.length,
    duplicates_dropped: incoming.length - rows.length,
    events_accepted: eventsAccepted,
    last_seq: maxSeq,
    // Piggybacked so the node gets its target state without a second round trip.
    desired_state: await desiredStateFor(device.plant_id),
  });
});
