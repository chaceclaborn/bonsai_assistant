import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { getUser, notFound, unauthorized } from "@/lib/auth";
import { isUuid } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Replace a device's token. The old one stops working at once; the new one is shown only here. */
export async function POST(req: Request, { params }: Ctx) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  const token = randomBytes(32).toString("hex");
  const { count } = await prisma.device.updateMany({
    where: { id, ownerId: user.id, revokedAt: null },
    data: { tokenHash: createHash("sha256").update(token).digest("hex") },
  });
  if (count === 0) return notFound();

  return Response.json({ deviceId: id, token }, { headers: { "cache-control": "no-store" } });
}

/** Cut a device off for good. The row stays, because its readings point at it. */
export async function DELETE(req: Request, { params }: Ctx) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  const { count } = await prisma.device.updateMany({
    where: { id, ownerId: user.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (count === 0) return notFound();

  return Response.json({ ok: true });
}
