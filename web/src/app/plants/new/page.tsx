"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api-client";

export default function NewPlantPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [species, setSpecies] = useState("");
  const [substrate, setSubstrate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { plant } = await api.createPlant({
        name,
        species: species || undefined,
        substrate: substrate || undefined,
      });
      router.push(`/plants/${plant.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the tree");
      setBusy(false);
    }
  }

  return (
    <AppShell>
      <Link href="/" className="text-muted-foreground hover:text-foreground mb-4 inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" />
        All trees
      </Link>

      <h1 className="mb-6 text-2xl font-semibold tracking-tight">Add a tree</h1>

      <Card className="rise-in py-6">
        <CardContent>
          <form onSubmit={submit} className="space-y-5">
            <div className="space-y-1.5">
              <Label htmlFor="name">Name</Label>
              <Input id="name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Shohin juniper" />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="species">Species</Label>
              <Input
                id="species"
                value={species}
                onChange={(e) => setSpecies(e.target.value)}
                placeholder="Juniperus procumbens"
              />
              <p className="text-muted-foreground text-xs">Used to tailor care advice and seasonal timing.</p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="substrate">Substrate</Label>
              <Input
                id="substrate"
                value={substrate}
                onChange={(e) => setSubstrate(e.target.value)}
                placeholder="Akadama / pumice / lava 1:1:1"
              />
              <p className="text-muted-foreground text-xs">
                Worth recording: coarse inorganic mixes read very differently from potting soil, so probe calibration is per
                tree rather than global.
              </p>
            </div>

            {error && (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            )}

            <Button type="submit" size="lg" className="w-full" disabled={busy || !name.trim()}>
              {busy ? "…" : "Add tree"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </AppShell>
  );
}
