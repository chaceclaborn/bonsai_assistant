import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { getUser, notFound, unauthorized } from "@/lib/auth";
import { imageType, photoStore } from "@/lib/photo-store";
import { isUuid, pastTime } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

// Together these keep one account under 4 GB. The app sends well under 1 MB a photo.
const MAX_BYTES = 2_000_000;
const MAX_PHOTOS = 2000;
const PAGE = 60;

const tooLarge = () =>
  Response.json({ error: "photo_too_large", detail: "That photo is too large. The limit is 2 MB." }, { status: 413 });

export async function GET(req: Request, { params }: Ctx) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  const owned = await prisma.plant.findFirst({ where: { id, ownerId: user.id }, select: { id: true } });
  if (!owned) return notFound();

  const photos = await prisma.photo.findMany({
    where: { plantId: id },
    orderBy: [{ takenAt: "desc" }, { id: "desc" }],
    take: PAGE,
    select: { id: true, takenAt: true },
  });
  return Response.json({ photos });
}

export async function POST(req: Request, { params }: Ctx) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  const owned = await prisma.plant.findFirst({ where: { id, ownerId: user.id }, select: { id: true } });
  if (!owned) return notFound();

  const store = photoStore();
  if (!store) {
    return Response.json({ error: "photo_store_not_set_up", detail: "Photo storage isn't set up on this server yet." }, { status: 503 });
  }

  // Base64 is a third larger than the file. Checked before the body is read.
  const maxBody = MAX_BYTES * 1.34 + 1000;
  if (Number(req.headers.get("content-length") ?? 0) > maxBody) return tooLarge();

  let body: any;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const encoded = body?.imageBase64;
  if (typeof encoded !== "string") return Response.json({ error: "image_required" }, { status: 400 });
  if (encoded.length > maxBody) return tooLarge();
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length > MAX_BYTES) return tooLarge();
  const type = imageType(bytes);
  if (!type) {
    return Response.json({ error: "unsupported_image", detail: "Photos must be JPEG, PNG or WebP." }, { status: 400 });
  }

  const takenAt = pastTime(body?.takenAt, 50);
  if (!takenAt) return Response.json({ error: "invalid_time" }, { status: 400 });

  if ((await prisma.photo.count({ where: { plant: { ownerId: user.id } } })) >= MAX_PHOTOS) {
    return Response.json({ error: "too_many_photos", detail: `You can keep up to ${MAX_PHOTOS} photos.` }, { status: 409 });
  }

  const photoId = randomUUID();
  const storagePath = `${user.id}/${id}/${photoId}.${type.ext}`;
  try {
    await store.put(storagePath, bytes, type.mime);
  } catch (e) {
    console.error(e);
    return Response.json({ error: "photo_store_failed", detail: "The photo couldn't be saved. Try again." }, { status: 502 });
  }

  try {
    const photo = await prisma.photo.create({
      data: { id: photoId, plantId: id, storagePath, takenAt },
      select: { id: true, takenAt: true },
    });
    return Response.json({ photo }, { status: 201 });
  } catch (e) {
    await store.remove(storagePath).catch(() => {});
    throw e;
  }
}
