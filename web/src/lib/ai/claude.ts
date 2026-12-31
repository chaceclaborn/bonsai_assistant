import Anthropic from "@anthropic-ai/sdk";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { prisma } from "@/lib/db";

export const MODEL = "claude-opus-5";

/** Daily per-user call caps. Deliberately low until real usage is observed. */
export const DAILY_LIMITS: Record<string, number> = {
  chat: 50,
  diagnose: 10,
  species_id: 5,
};

let client: Anthropic | null = null;
export function anthropic(): Anthropic {
  if (!client) {
    if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set");
    client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  }
  return client;
}

/**
 * The ~2,950-token bonsai knowledge base, cached as an ephemeral system prompt.
 *
 * It comfortably clears Opus 5's 512-token cache minimum, so every request
 * after the first reads it at ~0.1x. Keep this string BYTE-STABLE -- any
 * change, including a timestamp or a per-user detail, invalidates the cache
 * for everyone. Volatile context belongs in the user turn instead.
 */
let knowledge: string | null = null;
export async function systemPrompt(): Promise<string> {
  if (knowledge) return knowledge;
  knowledge = await readFile(path.join(process.cwd(), "src/lib/ai/bonsai-knowledge.md"), "utf8");
  return knowledge;
}

/** Atomically reserve one call. False means the user is over their daily cap. */
export async function reserveCall(userId: string, route: keyof typeof DAILY_LIMITS | string): Promise<boolean> {
  const limit = DAILY_LIMITS[route] ?? 10;
  // One statement, so simultaneous requests can't both take the last call.
  // No row comes back once the limit is reached.
  const rows = await prisma.$queryRaw<{ calls: number }[]>`
    insert into llm_usage (user_id, route, calls)
    values (${userId}::uuid, ${route}, 1)
    on conflict (user_id, day, route) do update
      set calls = llm_usage.calls + 1
      where llm_usage.calls < ${limit}::int
    returning calls
  `;
  return rows.length === 1;
}

export async function recordTokens(
  userId: string,
  route: string,
  usage: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null },
): Promise<void> {
  await prisma.$executeRaw`
    update llm_usage
       set input_tokens       = input_tokens + ${BigInt(usage.input_tokens ?? 0)}::bigint,
           output_tokens      = output_tokens + ${BigInt(usage.output_tokens ?? 0)}::bigint,
           cache_read_tokens  = cache_read_tokens + ${BigInt(usage.cache_read_input_tokens ?? 0)}::bigint,
           cache_write_tokens = cache_write_tokens + ${BigInt(usage.cache_creation_input_tokens ?? 0)}::bigint
     where user_id = ${userId}::uuid
       and day = (now() at time zone 'utc')::date
       and route = ${route}
  `;
}

/**
 * Live context for a plant, rendered into the USER turn.
 *
 * Never put this in `system` -- it changes every call and would invalidate the
 * cached knowledge base on every request.
 *
 * Note it states freshness explicitly. If the node is offline the model is
 * told so rather than being handed a stale number as if it were current;
 * otherwise the AI confidently reasons about a reading from last Tuesday.
 */
export async function plantContext(plantId: string): Promise<string> {
  const [plant, latest, recentWaterings, recentHourly] = await Promise.all([
    prisma.plant.findUnique({
      where: { id: plantId },
      select: { name: true, species: true, substrate: true, triggerPct: true, refillPct: true },
    }),
    import("@/lib/readings").then((m) => m.getLatestReading(plantId)),
    prisma.wateringEvent.findMany({
      where: { plantId },
      orderBy: { ts: "desc" },
      take: 5,
      select: { ts: true, triggerType: true, durationSeconds: true, volumeMl: true, source: true },
    }),
    prisma.readingHourly.findMany({
      where: { plantId, hour: { gt: new Date(Date.now() - 14 * 24 * 3600 * 1000) } },
      orderBy: { hour: "asc" },
      select: { hour: true, moistureAvg: true, tempAvg: true },
    }),
  ]);

  if (!plant) return "<plant_context>unknown plant</plant_context>";

  const moistureLine =
    latest.freshness === "live" && latest.moisture !== null
      ? `${latest.moisture.toFixed(1)}% (live)`
      : latest.lastKnownMoisture !== null
        ? `UNAVAILABLE. The node is ${latest.freshness}; the last reading was ${latest.lastKnownMoisture.toFixed(1)}% about ${Math.round((latest.ageMs ?? 0) / 60000)} minutes ago. Do not treat that as the current value.`
        : "no readings yet";

  const waterings =
    recentWaterings.length > 0
      ? recentWaterings
          .map((w) => {
            const how = w.source === "manual" ? "by hand" : `${w.triggerType}, pump ran ${w.durationSeconds}s`;
            const amount = w.volumeMl === null ? "" : `, ${w.volumeMl} ml`;
            return `  - ${Math.round((Date.now() - w.ts.getTime()) / 3600000)}h ago: ${how}${amount}`;
          })
          .join("\n")
      : "  - none recorded";

  // Downsample to at most ~28 points so a fortnight fits without bloating the turn.
  const step = Math.max(1, Math.ceil(recentHourly.length / 28));
  const trend = recentHourly
    .filter((_, i) => i % step === 0)
    .map((r) => `${r.hour.toISOString().slice(5, 13)}:${r.moistureAvg?.toFixed(0) ?? "-"}`)
    .join(" ");

  return `<plant_context>
Name: ${plant.name}
Species: ${plant.species ?? "unspecified"}
Substrate: ${plant.substrate ?? "unspecified"}
Watering thresholds: start below ${plant.triggerPct}%, stop at ${plant.refillPct}%
Current moisture: ${moistureLine}
Recent watering events:
${waterings}
Moisture trend (MM-DDTHH:pct, last 14 days, hourly averages):
${trend || "  (insufficient history)"}
</plant_context>`;
}
