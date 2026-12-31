import { prisma } from "@/lib/db";
import { getUser, notFound, unauthorized } from "@/lib/auth";
import { isUuid, pastTime } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const MAX_VOLUME_ML = 100_000;
const SELECT = { id: true, ts: true, volumeMl: true, durationSeconds: true, source: true, notes: true } as const;

export async function GET(req: Request, { params }: Ctx) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  const owned = await prisma.plant.findFirst({ where: { id, ownerId: user.id }, select: { id: true } });
  if (!owned) return notFound();

  const waterings = await prisma.wateringEvent.findMany({
    where: { plantId: id, source: { not: "simulated" } },
    orderBy: { ts: "desc" },
    take: 10,
    select: SELECT,
  });
  return Response.json({ waterings });
}

/** Watering by hand. The pump's own events arrive through /api/ingest. */
export async function POST(req: Request, { params }: Ctx) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  const owned = await prisma.plant.findFirst({ where: { id, ownerId: user.id }, select: { id: true } });
  if (!owned) return notFound();

  let body: any;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const ts = pastTime(body?.ts);
  if (!ts) {
    return Response.json({ error: "invalid_time", detail: "Pick a time in the past year, not in the future." }, { status: 400 });
  }

  const volumeMl = body?.volumeMl ?? null;
  if (volumeMl !== null && !(typeof volumeMl === "number" && volumeMl > 0 && volumeMl <= MAX_VOLUME_ML)) {
    return Response.json({ error: "invalid_volume", detail: "The amount must be a number of millilitres above 0." }, { status: 400 });
  }

  const watering = await prisma.wateringEvent.create({
    data: {
      plantId: id,
      ts,
      triggerType: "manual",
      // The column is required, and no pump ran.
      durationSeconds: 0,
      volumeMl,
      source: "manual",
      notes: typeof body?.notes === "string" ? body.notes.trim().slice(0, 500) || null : null,
    },
    select: SELECT,
  });
  return Response.json({ watering }, { status: 201 });
}
