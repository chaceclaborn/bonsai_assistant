import { prisma } from "@/lib/db";
import { getUser, unauthorized } from "@/lib/auth";
import { MODEL, anthropic, plantContext, recordTokens, reserveCall, systemPrompt } from "@/lib/ai/claude";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const user = await getUser(req);
  if (!user) return unauthorized();

  if (!(await reserveCall(user.id, "chat"))) {
    return Response.json({ error: "daily_limit_reached", detail: "You've hit today's chat limit." }, { status: 429 });
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (!message) return Response.json({ error: "message_required" }, { status: 400 });

  // Prior turns, trimmed. Client-supplied, so cap length and role values.
  const history = Array.isArray(body?.history)
    ? body.history
        .filter((m: any) => (m?.role === "user" || m?.role === "assistant") && typeof m?.content === "string")
        .slice(-20)
        .map((m: any) => ({ role: m.role as "user" | "assistant", content: String(m.content).slice(0, 8000) }))
    : [];

  // Scope context to a plant the caller actually owns.
  let context = "";
  if (typeof body?.plantId === "string") {
    const owned = await prisma.plant.findFirst({
      where: { id: body.plantId, ownerId: user.id },
      select: { id: true },
    });
    if (!owned) return Response.json({ error: "plant_not_found" }, { status: 404 });
    context = await plantContext(owned.id);
  }

  const stream = anthropic().messages.stream({
    model: MODEL,
    max_tokens: 16000,
    system: [
      {
        type: "text",
        text: await systemPrompt(),
        // Byte-stable across every request, so this is a cache read after the first.
        cache_control: { type: "ephemeral" },
      },
    ],
    messages: [...history, { role: "user", content: context ? `${context}\n\n${message}` : message }],
  });

  const encoder = new TextEncoder();
  const body_ = new ReadableStream({
    async start(controller) {
      try {
        for await (const event of stream) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            controller.enqueue(encoder.encode(event.delta.text));
          }
        }
        const final = await stream.finalMessage();
        await recordTokens(user.id, "chat", final.usage);
      } catch (e) {
        controller.enqueue(encoder.encode(`\n\n[The assistant stopped unexpectedly: ${e instanceof Error ? e.message : "unknown error"}]`));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(body_, {
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}
