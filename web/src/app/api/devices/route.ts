import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { getUser, unauthorized } from "@/lib/auth";
import { isUuid } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_DEVICES = 50;

export async function GET(req: Request) {
  const user = await getUser(req);
  if (!user) return unauthorized();

  const devices = await prisma.device.findMany({
    where: { ownerId: user.id },
    orderBy: { createdAt: "asc" },
    // token_hash omitted on purpose.
    select: {
      id: true, name: true, plantId: true, lastSeenAt: true,
      firmwareVersion: true, revokedAt: true, calibrationDry: true, calibrationWet: true,
    },
  });
  return Response.json({ devices });
}

/**
 * Provision a device. Returns the plaintext token EXACTLY ONCE -- only its
 * sha256 is stored, so it cannot be recovered later, only rotated.
 */
export async function POST(req: Request) {
  const user = await getUser(req);
  if (!user) return unauthorized();

  let body: any;
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const plantId: string | null = typeof body?.plantId === "string" ? body.plantId : null;

  // Never let a caller attach a device to someone else's plant.
  if (plantId) {
    const owned =
      isUuid(plantId) &&
      (await prisma.plant.findFirst({ where: { id: plantId, ownerId: user.id }, select: { id: true } }));
    if (!owned) return Response.json({ error: "plant_not_found" }, { status: 404 });
  }

  const name = typeof body?.name === "string" ? body.name.slice(0, 60) : null;

  if ((await prisma.device.count({ where: { ownerId: user.id, revokedAt: null } })) >= MAX_DEVICES) {
    return Response.json({ error: "too_many_devices", detail: `You can have up to ${MAX_DEVICES} devices.` }, { status: 409 });
  }

  const token = randomBytes(32).toString("hex");
  const device = await prisma.device.create({
    data: { ownerId: user.id, plantId, name, tokenHash: createHash("sha256").update(token).digest("hex") },
    select: { id: true },
  });

  return Response.json(
    {
      deviceId: device.id,
      token,
      note: "Store this token in the device now. It is not recoverable -- only rotatable.",
    },
    { status: 201 },
  );
}
