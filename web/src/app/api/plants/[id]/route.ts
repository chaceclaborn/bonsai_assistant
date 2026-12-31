import { prisma } from "@/lib/db";
import { getUser, notFound, unauthorized } from "@/lib/auth";
import { removePhotoFiles } from "@/lib/photo-store";
import { getLatestReading } from "@/lib/readings";
import { badPercent, isUuid, percent } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Ownership check folded into the lookup, so a miss is indistinguishable from not-yours. */
async function ownedPlant(userId: string, plantId: string) {
  return prisma.plant.findFirst({
    where: { id: plantId, ownerId: userId },
    select: {
      id: true, name: true, species: true, substrate: true,
      triggerPct: true, refillPct: true, createdAt: true,
      desiredState: true,
      devices: {
        // token_hash is deliberately absent -- it must never reach a client.
        select: { id: true, name: true, lastSeenAt: true, firmwareVersion: true, revokedAt: true },
      },
    },
  });
}

export async function GET(req: Request, { params }: Ctx) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  const plant = await ownedPlant(user.id, id);
  if (!plant) return notFound();

  return Response.json({ plant: { ...plant, latest: await getLatestReading(plant.id) } });
}

export async function PATCH(req: Request, { params }: Ctx) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  const existing = await prisma.plant.findFirst({ where: { id, ownerId: user.id }, select: { id: true, triggerPct: true, refillPct: true } });
  if (!existing) return notFound();

  let body: any;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const data: Record<string, unknown> = {};
  if (typeof body?.name === "string" && body.name.trim()) data.name = body.name.trim().slice(0, 120);
  if (typeof body?.species === "string") data.species = body.species.slice(0, 120) || null;
  if (typeof body?.substrate === "string") data.substrate = body.substrate.slice(0, 120) || null;

  const newTrigger = percent(body?.triggerPct);
  const newRefill = percent(body?.refillPct);
  if (newTrigger === null || newRefill === null) return badPercent();
  if (newTrigger !== undefined) data.triggerPct = newTrigger;
  if (newRefill !== undefined) data.refillPct = newRefill;

  const trigger = newTrigger ?? existing.triggerPct;
  const refill = newRefill ?? existing.refillPct;
  if (refill <= trigger) {
    return Response.json(
      { error: "refill_must_exceed_trigger", detail: "The stop-watering level must be above the start level." },
      { status: 400 },
    );
  }

  const plant = await prisma.plant.update({
    where: { id },
    data,
    select: { id: true, name: true, species: true, triggerPct: true, refillPct: true },
  });

  return Response.json({ plant: { ...plant, latest: await getLatestReading(plant.id) } });
}

export async function DELETE(req: Request, { params }: Ctx) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  // Read first: deleting the plant deletes its photo rows, and the file keys with them.
  const photos = await prisma.photo.findMany({
    where: { plantId: id, plant: { ownerId: user.id } },
    select: { storagePath: true },
  });

  // deleteMany scoped by owner: a non-owner gets count 0, never a deletion.
  const { count } = await prisma.plant.deleteMany({ where: { id, ownerId: user.id } });
  if (count === 0) return notFound();
  await removePhotoFiles(photos.map((p) => p.storagePath));

  return Response.json({ ok: true });
}
