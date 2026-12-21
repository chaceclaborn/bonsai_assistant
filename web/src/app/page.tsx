"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Droplet, Plus } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { FreshnessBadge, MoistureBar, MoistureValue } from "@/components/Freshness";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api, type PlantSummary } from "@/lib/api-client";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export default function Home() {
  const router = useRouter();
  const [plants, setPlants] = useState<PlantSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const supabase = createSupabaseBrowserClient();
      if (!supabase?.auth) return;

      const { data } = await supabase.auth.getSession();
      if (cancelled) return;
      if (!data.session) {
        router.replace("/login");
        return;
      }

      try {
        const res = await api.listPlants();
        if (!cancelled) setPlants(res.plants);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not load your trees");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [router]);

  const thirsty =
    plants?.filter((p) => p.latest.freshness === "live" && p.latest.moisture !== null && p.latest.moisture <= p.triggerPct) ?? [];
  const unreachable = plants?.filter((p) => p.latest.freshness === "offline") ?? [];

  return (
    <AppShell>
      <header className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Your trees</h1>
          {plants && (
            <p className="text-muted-foreground mt-1 text-sm">
              {plants.length === 0
                ? "Nothing here yet"
                : thirsty.length > 0
                  ? `${thirsty.length} need${thirsty.length === 1 ? "s" : ""} water`
                  : "All within range"}
            </p>
          )}
        </div>
        <Button asChild size="sm">
          <Link href="/plants/new">
            <Plus />
            Add
          </Link>
        </Button>
      </header>

      {error && (
        <Card className="border-destructive/30 bg-destructive/5 py-4">
          <CardContent>
            <p className="text-destructive text-sm">{error}</p>
          </CardContent>
        </Card>
      )}

      {plants === null && !error && (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-32 rounded-xl" />
          ))}
        </div>
      )}

      {plants?.length === 0 && (
        <Card className="bg-grid-faint border-dashed py-12 shadow-none">
          <CardContent className="text-center">
            <div className="bg-primary/10 ring-primary/15 mx-auto mb-4 flex size-11 items-center justify-center rounded-2xl ring-1">
              <Droplet className="text-primary size-5" />
            </div>
            <p className="font-medium">Add your first tree</p>
            <p className="text-muted-foreground mx-auto mt-1.5 max-w-xs text-sm">
              Then provision a device for it and flash the token. Readings appear here as soon as the node checks in.
            </p>
            <Button asChild className="mt-5">
              <Link href="/plants/new">
                <Plus />
                Add a tree
              </Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {unreachable.length > 0 && (
        <Card className="border-destructive/25 bg-destructive/5 mb-3 py-3 shadow-none">
          <CardContent className="text-sm">
            <span className="text-destructive font-medium">
              {unreachable.length} node{unreachable.length === 1 ? "" : "s"} unreachable.
            </span>{" "}
            <span className="text-muted-foreground">
              Those readings are last-known, not current.
            </span>
          </CardContent>
        </Card>
      )}

      <ul className="space-y-3">
        {plants?.map((p, i) => {
          const live = p.latest.freshness === "live" && p.latest.moisture !== null;
          const dry = live && p.latest.moisture! <= p.triggerPct;

          return (
            <li key={p.id} className="rise-in" style={{ animationDelay: `${Math.min(i, 6) * 45}ms` }}>
              <Link href={`/plants/${p.id}`} className="group block">
                <Card className="hover:shadow-card-hover gap-4 py-5 group-active:scale-[0.995]">
                  <CardContent className="space-y-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{p.name}</p>
                        {p.species && (
                          <p className="text-muted-foreground truncate text-xs italic">{p.species}</p>
                        )}
                      </div>
                      <FreshnessBadge freshness={p.latest.freshness} ageMs={p.latest.ageMs} />
                    </div>

                    <MoistureValue
                      freshness={p.latest.freshness}
                      moisture={p.latest.moisture}
                      lastKnownMoisture={p.latest.lastKnownMoisture}
                      ageMs={p.latest.ageMs}
                    />

                    {live && (
                      <>
                        <MoistureBar value={p.latest.moisture!} triggerPct={p.triggerPct} />
                        <p className={`text-xs ${dry ? "text-destructive font-medium" : "text-muted-foreground"}`}>
                          {dry
                            ? `Below the ${p.triggerPct}% threshold`
                            : `Waters below ${p.triggerPct}% · stops at ${p.refillPct}%`}
                        </p>
                      </>
                    )}
                  </CardContent>
                </Card>
              </Link>
            </li>
          );
        })}
      </ul>
    </AppShell>
  );
}
