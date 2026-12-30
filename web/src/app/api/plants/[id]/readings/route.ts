import { prisma } from "@/lib/db";
import { getUser, notFound, unauthorized } from "@/lib/auth";
import { getSeries } from "@/lib/readings";
import { isUuid } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  const owned = await prisma.plant.findFirst({ where: { id, ownerId: user.id }, select: { id: true } });
  if (!owned) return notFound();

  const hours = Math.min(Math.max(Number(new URL(req.url).searchParams.get("hours") ?? 24) || 24, 1), 24 * 365);

  // getSeries picks raw vs hourly at the 3-day mark, and reads readings_live
  // so simulated rows can never appear in a chart.
  return Response.json(await getSeries(id, hours));
}
