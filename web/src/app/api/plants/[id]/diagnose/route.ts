import { prisma } from "@/lib/db";
import { getUser, notFound, unauthorized } from "@/lib/auth";
import { MODEL, anthropic, plantContext, recordTokens, reserveCall, systemPrompt } from "@/lib/ai/claude";
import { isUuid } from "@/lib/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SCHEMA = {
  type: "object",
  properties: {
    overall: { type: "string", enum: ["healthy", "minor_concern", "needs_attention", "critical", "cannot_assess"] },
    summary: { type: "string", description: "Two or three sentences a non-expert can act on." },
    findings: {
      type: "array",
      items: {
        type: "object",
        properties: {
          issue: { type: "string" },
          evidence: { type: "string", description: "What in the photo or the sensor history supports this." },
          confidence: { type: "string", enum: ["low", "medium", "high"] },
          action: { type: "string" },
        },
        required: ["issue", "evidence", "confidence", "action"],
        additionalProperties: false,
      },
    },
    confidence: { type: "number", description: "0-1 overall confidence in this assessment." },
  },
  required: ["overall", "summary", "findings", "confidence"],
  additionalProperties: false,
} as const;

/**
 * Photo diagnosis. Claude rather than a dedicated plant-disease classifier
 * because it can fuse the image WITH two weeks of moisture history, the
 * species, and the watering log in a single call -- which a classifier
 * structurally cannot do. A specialist API is the fallback if naming exact
 * pathogens ever becomes the product.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getUser(req);
  if (!user) return unauthorized();
  const { id } = await params;
  if (!isUuid(id)) return notFound();

  const plant = await prisma.plant.findFirst({ where: { id, ownerId: user.id }, select: { id: true } });
  if (!plant) return notFound();

  let body: any;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  // Expect a base64 data URL from the client, resized to ~1024px before upload.
  const image: string | undefined = body?.imageBase64;
  const mediaType: string = body?.mediaType ?? "image/jpeg";
  if (typeof image !== "string" || image.length < 100) {
    return Response.json({ error: "image_required" }, { status: 400 });
  }
  if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(mediaType)) {
    return Response.json({ error: "unsupported_media_type" }, { status: 400 });
  }
  // ~7MB of base64 ≈ 5MB binary; the API caps images well below this.
  if (image.length > 7_000_000) {
    return Response.json({ error: "image_too_large", detail: "Resize to about 1024px on the long edge." }, { status: 413 });
  }

  // The photo has to be this plant's own, or a diagnosis could point at someone else's.
  const photoId: unknown = body?.photoId ?? null;
  if (photoId !== null) {
    const photo =
      isUuid(photoId) && (await prisma.photo.findFirst({ where: { id: photoId, plantId: id }, select: { id: true } }));
    if (!photo) return Response.json({ error: "photo_not_found" }, { status: 404 });
  }

  if (!(await reserveCall(user.id, "diagnose"))) {
    return Response.json({ error: "daily_limit_reached", detail: "You've hit today's diagnosis limit." }, { status: 429 });
  }

  const context = await plantContext(id);

  const response = await anthropic().messages.create({
    model: MODEL,
    max_tokens: 16000,
    system: [{ type: "text", text: await systemPrompt(), cache_control: { type: "ephemeral" } }],
    output_config: { format: { type: "json_schema", schema: SCHEMA } },
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: mediaType as any, data: image } },
          {
            type: "text",
            text: `${context}

Assess this plant's health from the photo, read together with the sensor history above.

Be honest about uncertainty: if the photo is too dark, blurry, or tightly cropped to judge, return "cannot_assess" rather than guessing. Where the sensor history explains what you can see (for example chronic overwatering, or a pot drying far faster than it used to), say so explicitly -- that correlation is the thing a photo alone cannot give.`,
          },
        ],
      },
    ],
  });

  await recordTokens(user.id, "diagnose", response.usage);

  if (response.stop_reason === "refusal") {
    return Response.json({ error: "refused", detail: "The model declined to analyse this image." }, { status: 422 });
  }

  const text = response.content.find((b) => b.type === "text");
  if (!text || text.type !== "text") {
    return Response.json({ error: "empty_response" }, { status: 502 });
  }

  let parsed: any;
  try {
    parsed = JSON.parse(text.text);
  } catch {
    return Response.json({ error: "unparseable_response" }, { status: 502 });
  }

  const saved = await prisma.diagnosis.create({
    data: {
      plantId: id,
      photoId: photoId as string | null,
      model: MODEL,
      summary: parsed.summary ?? null,
      findings: parsed,
      confidence: typeof parsed.confidence === "number" ? parsed.confidence : null,
    },
    select: { id: true, createdAt: true },
  });

  return Response.json({ diagnosis: { ...saved, ...parsed } }, { status: 201 });
}
