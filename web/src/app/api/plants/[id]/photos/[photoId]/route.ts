import { prisma } from "@/lib/db";
import { getUser, notFound, unauthorized } from "@/lib/auth";
import { imageType, photoStore } from "@/lib/photo-store";
import { isUuid } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; photoId: string }> };

async function ownedPhoto(userId: string, plantId: string, photoId: string) {
  if (!isUuid(plantId) || !isUuid(photoId)) return null;
  return prisma.photo.findFirst({
    where: { id: photoId, plantId, plant: { ownerId: userId } },
    select: { id: true, storagePath: true },
  });
}

/** The image itself. The store is private, so this is the only way to see one. */
export async function GET(req: Request, { params }: Ctx) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id, photoId } = await params;
  const photo = await ownedPhoto(user.id, id, photoId);
  if (!photo) return notFound();

  const bytes = await photoStore()?.get(photo.storagePath);
  const type = bytes && imageType(bytes);
  if (!bytes || !type) return notFound();

  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": type.mime,
      // A photo never changes, but it is private to its owner.
      "cache-control": "private, max-age=31536000, immutable",
      vary: "cookie, authorization",
    },
  });
}

export async function DELETE(req: Request, { params }: Ctx) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id, photoId } = await params;
  const photo = await ownedPhoto(user.id, id, photoId);
  if (!photo) return notFound();

  // File first: if that fails the row stays, and deleting again can finish the job.
  const store = photoStore();
  if (!store) return Response.json({ error: "photo_store_not_set_up" }, { status: 503 });
  try {
    await store.remove(photo.storagePath);
  } catch (e) {
    console.error(e);
    return Response.json({ error: "photo_store_failed", detail: "The photo couldn't be deleted. Try again." }, { status: 502 });
  }
  await prisma.photo.deleteMany({ where: { id: photo.id, plant: { ownerId: user.id } } });
  return Response.json({ ok: true });
}
