import { prisma } from "@/lib/db";
import { getUser, unauthorized } from "@/lib/auth";
import { getLatestReading, getLatestReadingsForOwner } from "@/lib/readings";
import { badPercent, percent } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_PLANTS = 100;

/**
 * The database can't tell users apart: every request arrives as the app's own
 * role. These routes are the only way in, so every query must filter on ownerId.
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

  const newTrigger = percent(body?.triggerPct);
  const newRefill = percent(body?.refillPct);
  if (newTrigger === null || newRefill === null) return badPercent();
  const trigger = newTrigger ?? 30;
  const refill = newRefill ?? 45;
  // Mirrors the DB CHECK constraint so the user gets a useful message instead of a 500.
  if (refill <= trigger) {
    return Response.json(
      { error: "refill_must_exceed_trigger", detail: "The stop-watering level must be above the start level." },
      { status: 400 },
    );
  }

  if ((await prisma.plant.count({ where: { ownerId: user.id } })) >= MAX_PLANTS) {
    return Response.json({ error: "too_many_plants", detail: `You can have up to ${MAX_PLANTS} plants.` }, { status: 409 });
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
