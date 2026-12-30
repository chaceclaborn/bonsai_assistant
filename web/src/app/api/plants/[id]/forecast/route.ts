import { prisma } from "@/lib/db";
import { getUser, notFound, unauthorized } from "@/lib/auth";
import { detectAnomalies, forecastNextWatering } from "@/lib/predict";
import { isUuid } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** No LLM involved, so no quota: this is regression over the plant's own history. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  const owned = await prisma.plant.findFirst({ where: { id, ownerId: user.id }, select: { id: true } });
  if (!owned) return notFound();

  const [forecast, anomalies] = await Promise.all([forecastNextWatering(id), detectAnomalies(id)]);
  return Response.json({ forecast, anomalies });
}
