const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Postgres throws on a malformed uuid, so check before it reaches a query. */
export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID.test(v);
}

/** A 0-100 level: undefined when absent, null when present but not valid. */
export function percent(v: unknown): number | null | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = typeof v === "number" || typeof v === "string" ? Number(v) : NaN;
  return n >= 0 && n <= 100 ? n : null;
}

export const badPercent = () =>
  Response.json(
    { error: "threshold_out_of_range", detail: "Watering levels must be between 0 and 100." },
    { status: 400 },
  );
