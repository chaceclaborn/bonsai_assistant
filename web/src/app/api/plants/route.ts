import { prisma } from "@/lib/db";
import { getUser, unauthorized } from "@/lib/auth";
import { getLatestReading, getLatestReadingsForOwner } from "@/lib/readings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Prisma connects as the database owner, which BYPASSES RLS. Authorization
 * here is therefore not optional -- every query must filter on ownerId.
 * The RLS policies are the backstop for anything that reaches PostgREST,
 * not the control for this path.
 */

export async function GET(req: Request) {
  const user = await getUser(req);
  if (!user) return unauthorized();

  const plants = await prisma.plant.findMany({
    where: { ownerId: user.id },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, species: true, triggerPct: true, refillPct: true },
  });

  // One LATERAL join for all plants rather than a query per plant.
  const latest = await getLatestReadingsForOwner(user.id);

  return Response.json({
    plants: plants.map((p) => ({
      ...p,
      latest: latest.get(p.id) ?? {
        freshness: "no_data" as const,
        moisture: null,
        lastKnownMoisture: null,
        lastSeenAt: null,
        tempC: null,
        humidity: null,
        ageMs: null,
      },
    })),
  });
}

export async function POST(req: Request) {
  const user = await getUser(req);
  if (!user) return unauthorized();

  let body: any;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (!name) return Response.json({ error: "name_required" }, { status: 400 });

  const trigger = Number.isFinite(Number(body?.triggerPct)) ? Number(body.triggerPct) : 30;
  const refill = Number.isFinite(Number(body?.refillPct)) ? Number(body.refillPct) : 45;
  // Mirrors the DB CHECK constraint so the user gets a useful message instead of a 500.
  if (refill <= trigger) {
    return Response.json(
      { error: "refill_must_exceed_trigger", detail: "The stop-watering level must be above the start level." },
      { status: 400 },
    );
  }

  const plant = await prisma.plant.create({
    data: {
      ownerId: user.id,
      name: name.slice(0, 120),
      species: typeof body?.species === "string" ? body.species.slice(0, 120) : null,
      substrate: typeof body?.substrate === "string" ? body.substrate.slice(0, 120) : null,
      triggerPct: trigger,
      refillPct: refill,
    },
    select: { id: true, name: true, species: true, triggerPct: true, refillPct: true },
  });

  return Response.json({ plant: { ...plant, latest: await getLatestReading(plant.id) } }, { status: 201 });
}
