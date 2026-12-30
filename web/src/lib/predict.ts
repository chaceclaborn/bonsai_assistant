import { prisma } from "@/lib/db";

/**
 * Predictive watering and drying-rate anomaly detection.
 *
 * Deliberately NOT an LLM feature. Forecasting when one pot will cross its
 * threshold is a regression over that pot's own history -- cheap, instant,
 * explainable, and it works offline. Reserve the model for things that
 * genuinely need judgement.
 */

export type Forecast =
  | { kind: "insufficient_data"; reason: string }
  | { kind: "not_drying"; reason: string }
  | {
      kind: "forecast";
      /** %/hour, positive = drying */
      dryingRatePctPerHour: number;
      hoursUntilTrigger: number;
      predictedAt: Date;
      rSquared: number;
      /** false when the fit is too loose to act on */
      confident: boolean;
      basedOnPoints: number;
    };

export type Point = { t: number; y: number };

/** Ordinary least squares. Returns slope in units of y per hour. */
export function fit(points: Point[]): { slope: number; intercept: number; r2: number } {
  const n = points.length;
  const meanT = points.reduce((s, p) => s + p.t, 0) / n;
  const meanY = points.reduce((s, p) => s + p.y, 0) / n;

  let num = 0;
  let den = 0;
  for (const p of points) {
    num += (p.t - meanT) * (p.y - meanY);
    den += (p.t - meanT) ** 2;
  }
  const slope = den === 0 ? 0 : num / den;
  const intercept = meanY - slope * meanT;

  let ssRes = 0;
  let ssTot = 0;
  for (const p of points) {
    const pred = slope * p.t + intercept;
    ssRes += (p.y - pred) ** 2;
    ssTot += (p.y - meanY) ** 2;
  }
  const r2 = ssTot === 0 ? 0 : 1 - ssRes / ssTot;
  return { slope, intercept, r2 };
}

/**
 * Forecast when this plant next crosses its watering threshold.
 *
 * Only fits data since the last watering: a pot's drying curve resets when it
 * is watered, and fitting across that discontinuity produces nonsense.
 */
export async function forecastNextWatering(plantId: string): Promise<Forecast> {
  const plant = await prisma.plant.findUnique({
    where: { id: plantId },
    select: { triggerPct: true },
  });
  if (!plant) return { kind: "insufficient_data", reason: "unknown plant" };

  const lastWatering = await prisma.wateringEvent.findFirst({
    where: { plantId },
    orderBy: { ts: "desc" },
    select: { ts: true },
  });

  // Look back at most 7 days, and never across the last watering event.
  const weekAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000);
  const since =
    lastWatering && lastWatering.ts > weekAgo
      ? new Date(lastWatering.ts.getTime() + 60 * 60 * 1000) // skip the hour it was watered
      : weekAgo;

  const rows = await prisma.readingHourly.findMany({
    where: { plantId, hour: { gte: since }, moistureAvg: { not: null } },
    orderBy: { hour: "asc" },
    select: { hour: true, moistureAvg: true },
  });

  if (rows.length < 6) {
    return { kind: "insufficient_data", reason: `only ${rows.length} hourly points since the last watering` };
  }

  const t0 = rows[0].hour.getTime();
  const points: Point[] = rows.map((r) => ({
    t: (r.hour.getTime() - t0) / 3_600_000, // hours
    y: r.moistureAvg as number,
  }));

  const { slope, intercept, r2 } = fit(points);
  const dryingRate = -slope; // positive when drying

  if (dryingRate <= 0.01) {
    return { kind: "not_drying", reason: "moisture is flat or rising — recently watered, or the probe may be stuck" };
  }

  const latest = points[points.length - 1];
  const current = slope * latest.t + intercept;
  const hoursUntil = (current - plant.triggerPct) / dryingRate;

  if (hoursUntil < 0) {
    return {
      kind: "forecast",
      dryingRatePctPerHour: dryingRate,
      hoursUntilTrigger: 0,
      predictedAt: new Date(),
      rSquared: r2,
      confident: r2 >= 0.5,
      basedOnPoints: points.length,
    };
  }

  return {
    kind: "forecast",
    dryingRatePctPerHour: dryingRate,
    hoursUntilTrigger: hoursUntil,
    predictedAt: new Date(Date.now() + hoursUntil * 3_600_000),
    rSquared: r2,
    // A loose fit means the pot is not drying predictably. Better to say so
    // than to hand the user a confident-looking wrong date.
    confident: r2 >= 0.5,
    basedOnPoints: points.length,
  };
}

export type Anomaly = { kind: string; severity: "info" | "warning" | "critical"; message: string };

/**
 * Compare this drying cycle against the plant's own baseline.
 *
 * A pot that suddenly dries much faster than its own history usually means
 * something physical changed -- root-bound, a cracked pot, a moved position --
 * and a pot that stops changing at all usually means a dead probe, not stable
 * soil. Both are things the user wants told, not smoothed over.
 */
export async function detectAnomalies(plantId: string): Promise<Anomaly[]> {
  const rows = await prisma.readingHourly.findMany({
    where: { plantId, hour: { gt: new Date(Date.now() - 30 * 24 * 3600 * 1000) }, moistureAvg: { not: null } },
    orderBy: { hour: "asc" },
    select: { hour: true, moistureAvg: true },
  });

  const out: Anomaly[] = [];
  if (rows.length < 48) return out;

  const values = rows.map((r) => r.moistureAvg as number);

  // Stuck probe: no variation at all over the last 24 h.
  const last24 = values.slice(-24);
  const spread = Math.max(...last24) - Math.min(...last24);
  if (spread < 0.5) {
    out.push({
      kind: "sensor_stuck",
      severity: "warning",
      message: `Moisture has not moved more than ${spread.toFixed(2)}% in 24 hours. That usually means a disconnected or failed probe rather than unusually stable soil.`,
    });
  }

  // Drying much faster than this plant's own recent norm.
  const hourlyDeltas: number[] = [];
  for (let i = 1; i < values.length; i++) {
    const d = values[i - 1] - values[i];
    if (d > 0) hourlyDeltas.push(d); // drying only; ignore watering jumps
  }
  if (hourlyDeltas.length >= 24) {
    const sorted = [...hourlyDeltas].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const recent = hourlyDeltas.slice(-12);
    const recentMedian = [...recent].sort((a, b) => a - b)[Math.floor(recent.length / 2)];

    if (median > 0 && recentMedian > median * 2.5) {
      out.push({
        kind: "drying_fast",
        severity: "warning",
        message: `This pot is drying about ${(recentMedian / median).toFixed(1)}x faster than its own recent norm. Worth checking for root-bound growth, a cracked pot, or a change of position.`,
      });
    }
  }

  return out;
}
