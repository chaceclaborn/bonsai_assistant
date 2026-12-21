import { prisma } from "@/lib/db";
import { getUser, unauthorized } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getUser(req);
  if (!user) return unauthorized();

  const profile = await prisma.profile.findUnique({
    where: { id: user.id },
    select: { id: true, email: true, displayName: true, role: true },
  });

  // The profile is created by the on_auth_user_created trigger, so a miss here
  // means the trigger didn't fire — surface it rather than inventing a row.
  if (!profile) {
    return Response.json({ error: "profile_missing" }, { status: 404 });
  }

  return Response.json({ profile });
}
