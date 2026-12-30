import { prisma } from "@/lib/db";

/**
 * THE HONESTY INVARIANT, app-layer half.
 *
 * The database guarantees a reading is labelled `device` | `simulated` |
 * `manual`, and readings_live already excludes non-device rows. This module
 * adds the other half: a reading that is real but OLD must not render as
 * current. A node reports every 5-15 minutes, so silence past that means the
 * node is unreachable, not that the soil stopped changing.
 *
 * Nothing in the UI may show a moisture number without also showing the
 * freshness that came back with it.
 */
export const FRESH_WITHIN_MS = 20 * 60 * 1000; // 20 min -> "live"
export const STALE_WITHIN_MS = 2 * 60 * 60 * 1000; // 2 h  -> "stale", beyond -> "offline"

export type Freshness = "live" | "stale" | "offline" | "no_data";

export type LatestReading = {
  freshness: Freshness;
  /** null unless freshness === "live". Callers cannot accidentally render a stale value as current. */
  moisture: number | null;
  /** The last value we actually saw, whatever its age. Render it greyed out, with lastSeenAt. */
  lastKnownMoisture: number | null;
  lastSeenAt: Date | null;
  tempC: number | null;
  humidity: number | null;
  ageMs: number | null;
};

type Row = {
  ts: Date;
  moisture: number | null;
  temp_c: number | null;
  humidity: number | null;
};

export function classify(ts: Date | null, now = Date.now()): { freshness: Freshness; ageMs: number | null } {
  if (!ts) return { freshness: "no_data", ageMs: null };
  const ageMs = now - ts.getTime();
  if (ageMs <= FRESH_WITHIN_MS) return { freshness: "live", ageMs };
  if (ageMs <= STALE_WITHIN_MS) return { freshness: "stale", ageMs };
  return { freshness: "offline", ageMs };
}

/**
 * Latest reading for a plant, with freshness applied.
 *
 * Reads `readings_live`, which excludes simulated and manual rows -- so mock
 * hardware can never surface here as a real measurement.
 */
export async function getLatestReading(plantId: string): Promise<LatestReading> {
  const rows = await prisma.$queryRaw<Row[]>`
    select ts, moisture, temp_c, humidity
      from public.readings_live
     where plant_id = ${plantId}::uuid
     order by ts desc
     limit 1
  `;

  const row = rows[0];
  const { freshness, ageMs } = classify(row?.ts ?? null);

  return {
    freshness,
    moisture: freshness === "live" ? (row?.moisture ?? null) : null,
    lastKnownMoisture: row?.moisture ?? null,
    lastSeenAt: row?.ts ?? null,
    tempC: freshness === "live" ? (row?.temp_c ?? null) : null,
    humidity: freshness === "live" ? (row?.humidity ?? null) : null,
    ageMs,
  };
}

/**
 * Latest reading for EVERY plant an owner has, in one query.
 *
 * The obvious implementation is getLatestReading() in a Promise.all, which is
 * one round trip per plant. A LATERAL join keeps it at one regardless of how
 * many plants the user owns, and the (plant_id, ts desc) index makes each
 * sub-scan a single index seek.
 */
export async function getLatestReadingsForOwner(ownerId: string): Promise<Map<string, LatestReading>> {
  const rows = await prisma.$queryRaw<(Row & { plant_id: string })[]>`
    select p.id as plant_id, r.ts, r.moisture, r.temp_c, r.humidity
      from public.plants p
      left join lateral (
        select ts, moisture, temp_c, humidity
          from public.readings_live rl
         where rl.plant_id = p.id
         order by rl.ts desc
         limit 1
      ) r on true
     where p.owner_id = ${ownerId}::uuid
  `;

  const now = Date.now();
  return new Map(
    rows.map((row) => {
      const { freshness, ageMs } = classify(row.ts ?? null, now);
      return [
        row.plant_id,
        {
          freshness,
          moisture: freshness === "live" ? (row.moisture ?? null) : null,
          lastKnownMoisture: row.moisture ?? null,
          lastSeenAt: row.ts ?? null,
          tempC: freshness === "live" ? (row.temp_c ?? null) : null,
          humidity: freshness === "live" ? (row.humidity ?? null) : null,
          ageMs,
        },
      ];
    }),
  );
}

/** Raw samples. Only sensible for short windows -- partitions keep 3 months. */
export async function getRecentReadings(plantId: string, hours = 24) {
  const capped = Math.min(Math.max(hours, 1), 72); // beyond 3 days, use hourly
  return prisma.$queryRaw<Row[]>`
    select ts, moisture, temp_c, humidity
      from public.readings_live
     where plant_id = ${plantId}::uuid
       and ts > now() - make_interval(hours => ${capped}::int)
     order by ts asc
  `;
}

/** Downsampled history. This is the long-term record -- kept forever. */
export async function getHourlyReadings(plantId: string, days = 30) {
  const capped = Math.min(Math.max(days, 1), 365);
  return prisma.readingHourly.findMany({
    where: {
      plantId,
      hour: { gt: new Date(Date.now() - capped * 24 * 60 * 60 * 1000) },
    },
    orderBy: { hour: "asc" },
    select: { hour: true, moistureAvg: true, moistureMin: true, moistureMax: true, tempAvg: true, n: true },
  });
}

/**
 * Choose the right source for a window. Raw is higher resolution but only
 * retained 3 months; hourly is forever. 3 days is the crossover.
 */
export async function getSeries(plantId: string, hours: number) {
  if (hours <= 72) {
    const rows = await getRecentReadings(plantId, hours);
    return { resolution: "raw" as const, points: rows.map((r) => ({ t: r.ts, moisture: r.moisture })) };
  }
  const rows = await getHourlyReadings(plantId, Math.ceil(hours / 24));
  return { resolution: "hourly" as const, points: rows.map((r) => ({ t: r.hour, moisture: r.moistureAvg })) };
}
