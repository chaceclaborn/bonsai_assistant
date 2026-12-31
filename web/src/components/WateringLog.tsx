"use client";

import { useEffect, useState } from "react";
import { Droplets, X } from "lucide-react";
import { relativeAge } from "@/components/Freshness";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, type Watering } from "@/lib/api-client";

const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);

/** A datetime-local input's value, in the viewer's own time zone. */
const localNow = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

export function WateringLog({ plantId, onChange }: { plantId: string; onChange: () => void }) {
  const [waterings, setWaterings] = useState<Watering[] | null>(null);
  const [details, setDetails] = useState(false);
  const [when, setWhen] = useState("");
  const [volume, setVolume] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .listWaterings(plantId)
      .then((r) => !cancelled && setWaterings(r.waterings))
      .catch((e) => !cancelled && setError(message(e, "Could not load waterings")));
    return () => {
      cancelled = true;
    };
  }, [plantId]);

  async function run(action: () => Promise<unknown>, fallback: string) {
    setBusy(true);
    setError(null);
    try {
      await action();
      setWaterings((await api.listWaterings(plantId)).waterings);
      onChange();
    } catch (e) {
      setError(message(e, fallback));
    } finally {
      setBusy(false);
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    void run(async () => {
      await api.logWatering(
        plantId,
        details
          ? {
              ts: when ? new Date(when).toISOString() : undefined,
              volumeMl: volume ? Number(volume) : undefined,
              notes: notes || undefined,
            }
          : {},
      );
      setDetails(false);
      setVolume("");
      setNotes("");
    }, "Could not log the watering");
  }

  return (
    <Card className="rise-in mb-3 py-5" style={{ animationDelay: "30ms" }}>
      <CardContent>
        <form onSubmit={submit} className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-muted-foreground text-sm font-medium">Watering</p>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-expanded={details}
              onClick={() => {
                setWhen(localNow());
                setDetails(!details);
              }}
            >
              {details ? "Hide details" : "Add details"}
            </Button>
          </div>

          {details && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="watered-at">When</Label>
                <Input id="watered-at" type="datetime-local" max={localNow()} value={when} onChange={(e) => setWhen(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="watered-ml">Amount (ml)</Label>
                <Input
                  id="watered-ml"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={100000}
                  value={volume}
                  onChange={(e) => setVolume(e.target.value)}
                  placeholder="Optional"
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="watered-note">Note</Label>
                <Input id="watered-note" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
              </div>
            </div>
          )}

          <Button type="submit" size="lg" className="w-full" disabled={busy}>
            <Droplets />
            {busy ? "Saving…" : details ? "Save watering" : "I watered it"}
          </Button>
        </form>

        {error && (
          <p role="alert" className="text-destructive mt-3 text-sm">
            {error}
          </p>
        )}

        {waterings?.length === 0 && <p className="text-muted-foreground mt-3 text-sm">Nothing logged yet.</p>}
        {waterings && waterings.length > 0 && (
          <ul className="mt-3 divide-y text-sm">
            {waterings.map((w) => (
              <li key={w.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p title={new Date(w.ts).toLocaleString()}>
                    {relativeAge(Date.now() - new Date(w.ts).getTime())}
                    <span className="text-muted-foreground">
                      {w.source === "manual" ? " · by hand" : ` · pump, ${Math.round(w.durationSeconds)} s`}
                      {w.volumeMl !== null && ` · ${w.volumeMl} ml`}
                    </span>
                  </p>
                  {w.notes && <p className="text-muted-foreground break-words text-xs">{w.notes}</p>}
                </div>
                {w.source === "manual" && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Remove this watering"
                    disabled={busy}
                    onClick={() => run(() => api.deleteWatering(plantId, w.id), "Could not remove the watering")}
                  >
                    <X />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
