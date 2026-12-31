"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { api, type Photo } from "@/lib/api-client";

const MAX_EDGE = 1600;

const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/**
 * Shrink a photo before upload. Redrawing it also drops the hidden data phones
 * add, including where it was taken.
 */
async function shrink(file: File): Promise<string> {
  let image: ImageBitmap;
  try {
    image = await createImageBitmap(file);
  } catch {
    throw new Error("This browser can't open that photo. Try a JPEG or PNG.");
  }
  const scale = Math.min(1, MAX_EDGE / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not prepare the photo.");
  // JPEG has no transparency; without this, clear areas turn black.
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
}

export function PhotoTimeline({ plantId }: { plantId: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [photos, setPhotos] = useState<Photo[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .listPhotos(plantId)
      .then((r) => !cancelled && setPhotos(r.photos))
      .catch((e) => !cancelled && setError(message(e, "Could not load photos")));
    return () => {
      cancelled = true;
    };
  }, [plantId]);

  async function run(action: () => Promise<string | null>, fallback: string) {
    setBusy(true);
    setError(null);
    try {
      const next = await action();
      setPhotos((await api.listPhotos(plantId)).photos);
      show(next);
    } catch (e) {
      setError(message(e, fallback));
    } finally {
      setBusy(false);
    }
  }

  function show(id: string | null) {
    setOpenId(id);
    setConfirming(false);
  }

  function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ""; // so the same photo can be picked again
    if (!file) return;
    void run(async () => {
      const takenAt = new Date(Math.min(file.lastModified || Date.now(), Date.now())).toISOString();
      return (await api.uploadPhoto(plantId, { imageBase64: await shrink(file), takenAt })).photo.id;
    }, "Could not upload the photo");
  }

  const src = (p: Photo) => `/api/plants/${plantId}/photos/${p.id}`;
  const day = (p: Photo) =>
    new Date(p.takenAt).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  const open = photos?.find((p) => p.id === openId) ?? photos?.[0];

  return (
    <Card className="rise-in mb-3 py-5" style={{ animationDelay: "45ms" }}>
      <CardContent className="space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-muted-foreground text-sm font-medium">Photos</p>
          <Button variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}>
            <Camera />
            {busy ? "Working…" : "Add photo"}
          </Button>
          <input ref={input} type="file" accept="image/*" aria-label="Choose a photo" className="hidden" onChange={pick} />
        </div>

        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}

        {photos?.length === 0 && (
          <p className="text-muted-foreground text-sm">No photos yet. One from the same spot each day works best.</p>
        )}

        {open && (
          <figure>
            <img src={src(open)} alt={`Tree on ${day(open)}`} className="max-h-96 w-full rounded-lg border object-contain" />
            <figcaption className="text-muted-foreground mt-1.5 flex items-center justify-between text-xs">
              {day(open)}
              {confirming ? (
                <span className="flex gap-1">
                  <Button
                    variant="destructive"
                    size="xs"
                    disabled={busy}
                    onClick={() => run(async () => (await api.deletePhoto(plantId, open.id), null), "Could not delete the photo")}
                  >
                    Delete for good
                  </Button>
                  <Button variant="ghost" size="xs" onClick={() => setConfirming(false)}>
                    Keep
                  </Button>
                </span>
              ) : (
                <Button variant="ghost" size="icon-xs" aria-label="Delete this photo" onClick={() => setConfirming(true)}>
                  <Trash2 />
                </Button>
              )}
            </figcaption>
          </figure>
        )}

        {photos && photos.length > 1 && (
          <ul className="flex gap-2 overflow-x-auto pb-1">
            {photos.map((p) => (
              <li key={p.id} className="shrink-0">
                <button
                  type="button"
                  onClick={() => show(p.id)}
                  aria-label={`Show photo from ${day(p)}`}
                  aria-current={p.id === open?.id}
                  className={`block overflow-hidden rounded-md border-2 ${p.id === open?.id ? "border-primary" : "border-transparent"}`}
                >
                  <img src={src(p)} alt="" loading="lazy" className="size-16 object-cover" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
