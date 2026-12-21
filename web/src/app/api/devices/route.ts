import { prisma } from "@/lib/db";
import { getUser, unauthorized } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
    const owned = await prisma.plant.findFirst({ where: { id: plantId, ownerId: user.id }, select: { id: true } });
    if (!owned) return Response.json({ error: "plant_not_found" }, { status: 404 });
  }

  const name = typeof body?.name === "string" ? body.name.slice(0, 60) : null;

  const rows = await prisma.$queryRaw<{ device_id: string; token: string }[]>`
    select * from private.provision_device(${user.id}::uuid, ${plantId}::uuid, ${name}::text)
  `;
  const row = rows[0];
  if (!row) return Response.json({ error: "provision_failed" }, { status: 500 });

  return Response.json(
    {
      deviceId: row.device_id,
      token: row.token,
      note: "Store this token in the device now. It is not recoverable -- only rotatable.",
    },
    { status: 201 },
  );
}
