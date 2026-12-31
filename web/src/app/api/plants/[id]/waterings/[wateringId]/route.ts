import { prisma } from "@/lib/db";
import { getUser, notFound, unauthorized } from "@/lib/auth";
import { isUuid } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Undo a mistaken entry. What the pump reported is a record, and stays. */
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string; wateringId: string }> }) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id, wateringId } = await params;
  if (!isUuid(id) || !isUuid(wateringId)) return notFound();

  const { count } = await prisma.wateringEvent.deleteMany({
    where: { id: wateringId, plantId: id, source: "manual", plant: { ownerId: user.id } },
  });
  return count === 0 ? notFound() : Response.json({ ok: true });
}
