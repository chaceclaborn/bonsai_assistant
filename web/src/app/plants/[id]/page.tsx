"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertTriangle, ChevronLeft, Cpu, KeyRound } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { PhotoTimeline } from "@/components/PhotoTimeline";
import { WateringLog } from "@/components/WateringLog";
import { FreshnessBadge, MoistureBar, MoistureValue, relativeAge } from "@/components/Freshness";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api, apiFetch } from "@/lib/api-client";

type Detail = {
  id: string;
  name: string;
  species: string | null;
  substrate: string | null;
  triggerPct: number;
  refillPct: number;
  devices: { id: string; name: string | null; lastSeenAt: string | null; firmwareVersion: string | null; revokedAt: string | null }[];
  latest: {
    freshness: "live" | "stale" | "offline" | "no_data";
    moisture: number | null;
    lastKnownMoisture: number | null;
    lastSeenAt: string | null;
    ageMs: number | null;
  };
};

type Forecast =
  | { kind: "insufficient_data"; reason: string }
  | { kind: "not_drying"; reason: string }
  | { kind: "forecast"; hoursUntilTrigger: number; dryingRatePctPerHour: number; confident: boolean; rSquared: number };

type Anomaly = { kind: string; severity: string; message: string };

const RANGES = [
  { hours: 24, label: "24h" },
  { hours: 72, label: "3d" },
  { hours: 24 * 30, label: "30d" },
];

export default function PlantPage() {
  const { id } = useParams<{ id: string }>();
  const [plant, setPlant] = useState<Detail | null>(null);
  const [series, setSeries] = useState<{ t: string; moisture: number | null }[] | null>(null);
  const [resolution, setResolution] = useState<"raw" | "hourly">("raw");
  const [hours, setHours] = useState(24);
  const [forecast, setForecast] = useState<Forecast | null>(null);
  const [anomalies, setAnomalies] = useState<Anomaly[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [newToken, setNewToken] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [p, s] = await Promise.all([apiFetch<{ plant: Detail }>(`/api/plants/${id}`), api.series(id, hours)]);
        if (cancelled) return;
        setPlant(p.plant);
        setSeries(s.points);
        setResolution(s.resolution);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not load this tree");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, hours]);

  const loadForecast = useCallback(() => {
    apiFetch<{ forecast: Forecast; anomalies: Anomaly[] }>(`/api/plants/${id}/forecast`)
      .then((r) => {
        setForecast(r.forecast);
        setAnomalies(r.anomalies);
      })
      .catch(() => {});
  }, [id]);

  useEffect(loadForecast, [loadForecast]);

  async function provision() {
    setError(null);
    try {
      const res = await api.provisionDevice({ plantId: id, name: "node" });
      setNewToken(res.token);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not provision a device");
    }
  }

  if (error) return <AppShell><p className="text-destructive text-sm">{error}</p></AppShell>;

  if (!plant) {
    return (
      <AppShell>
        <Skeleton className="mb-4 h-6 w-24" />
        <Skeleton className="mb-3 h-40 rounded-xl" />
        <Skeleton className="h-52 rounded-xl" />
      </AppShell>
    );
  }

  const live = plant.latest.freshness === "live" && plant.latest.moisture !== null;

  return (
    <AppShell>
      <Link href="/" className="text-muted-foreground hover:text-foreground mb-4 inline-flex items-center gap-1 text-sm">
        <ChevronLeft className="size-4" />
        All trees
      </Link>

      <header className="mb-5 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-semibold tracking-tight">{plant.name}</h1>
          {plant.species && <p className="text-muted-foreground truncate text-sm italic">{plant.species}</p>}
        </div>
        <FreshnessBadge freshness={plant.latest.freshness} ageMs={plant.latest.ageMs} />
      </header>

      {anomalies.map((a) => (
        <Card key={a.kind} className="border-[var(--warning)]/30 bg-[var(--warning)]/5 mb-3 py-3 shadow-none">
          <CardContent className="flex gap-2.5 text-sm">
            <AlertTriangle className="text-[var(--warning)] mt-0.5 size-4 shrink-0" />
            <p>{a.message}</p>
          </CardContent>
        </Card>
      ))}

      <Card className="rise-in mb-3 py-5">
        <CardContent className="space-y-3.5">
          <MoistureValue
            freshness={plant.latest.freshness}
            moisture={plant.latest.moisture}
            lastKnownMoisture={plant.latest.lastKnownMoisture}
            ageMs={plant.latest.ageMs}
            size="xl"
          />
          {live && <MoistureBar value={plant.latest.moisture!} triggerPct={plant.triggerPct} />}
          <p className="text-muted-foreground text-xs">
            Waters below {plant.triggerPct}% · stops at {plant.refillPct}%
            {plant.substrate ? ` · ${plant.substrate}` : ""}
          </p>

          {forecast?.kind === "forecast" && (
            <div className="border-t pt-3">
              {forecast.confident ? (
                <p className="text-sm">
                  <span className="font-medium">
                    {forecast.hoursUntilTrigger < 1
                      ? "Needs water now"
                      : `Water in about ${Math.round(forecast.hoursUntilTrigger)} h`}
                  </span>
                  <span className="text-muted-foreground">
                    {" "}
                    · drying {forecast.dryingRatePctPerHour.toFixed(2)}%/h
                  </span>
                </p>
              ) : (
                <p className="text-muted-foreground text-sm">
                  Drying unpredictably, so no reliable forecast yet.
                </p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* A watering starts a new drying curve, so the forecast changes with it. */}
      <WateringLog plantId={id} onChange={loadForecast} />
      <PhotoTimeline plantId={id} />

      <Card className="rise-in mb-3 py-5" style={{ animationDelay: "60ms" }}>
        <CardContent>
          <div className="mb-3 flex items-center justify-between">
            <p className="text-muted-foreground text-sm font-medium">
              History <span className="text-xs">({resolution === "raw" ? "raw" : "hourly avg"})</span>
            </p>
            <div className="flex gap-1">
              {RANGES.map((r) => (
                <button
                  key={r.hours}
                  onClick={() => setHours(r.hours)}
                  className={`rounded-md px-2 py-1 text-xs transition-colors ${
                    hours === r.hours ? "bg-accent text-accent-foreground font-medium" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          <div className="h-48">
            {series && series.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={series.map((p) => ({ ...p, t: new Date(p.t).getTime() }))}>
                  <defs>
                    <linearGradient id="moistureFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.28} />
                      <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <XAxis
                    dataKey="t"
                    type="number"
                    domain={["dataMin", "dataMax"]}
                    tickFormatter={(v) =>
                      hours <= 72
                        ? new Date(v).toLocaleTimeString([], { hour: "numeric" })
                        : new Date(v).toLocaleDateString(undefined, { month: "short", day: "numeric" })
                    }
                    stroke="var(--muted-foreground)"
                    fontSize={11}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis domain={[0, 100]} stroke="var(--muted-foreground)" fontSize={11} width={28} tickLine={false} axisLine={false} />
                  <Tooltip
                    contentStyle={{
                      background: "var(--card)",
                      border: "1px solid var(--border)",
                      borderRadius: 10,
                      fontSize: 12,
                    }}
                    labelFormatter={(v) => new Date(Number(v)).toLocaleString()}
                    formatter={(v) => [`${Number(v).toFixed(1)}%`, "moisture"]}
                  />
                  <Area type="monotone" dataKey="moisture" stroke="var(--chart-1)" strokeWidth={2} fill="url(#moistureFill)" />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="text-muted-foreground flex h-full items-center justify-center text-sm">
                No readings in this window.
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      <Card className="rise-in py-5" style={{ animationDelay: "120ms" }}>
        <CardContent className="space-y-3">
          <p className="text-muted-foreground text-sm font-medium">Devices</p>

          {plant.devices.length === 0 ? (
            <p className="text-muted-foreground text-sm">No device yet — provision one and flash its token.</p>
          ) : (
            <ul className="space-y-2">
              {plant.devices.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-sm">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Cpu className="text-muted-foreground size-4 shrink-0" />
                    <div className="min-w-0">
                      <p className="truncate">{d.name ?? "node"}</p>
                      <p className="text-muted-foreground text-xs">
                        {d.revokedAt
                          ? "revoked"
                          : d.lastSeenAt
                            ? `seen ${relativeAge(Date.now() - new Date(d.lastSeenAt).getTime())}`
                            : "never seen"}
                        {d.firmwareVersion && ` · ${d.firmwareVersion}`}
                      </p>
                    </div>
                  </div>
                  {d.revokedAt && <Badge variant="offline">revoked</Badge>}
                </li>
              ))}
            </ul>
          )}

          <Button variant="outline" size="sm" onClick={provision}>
            <KeyRound />
            Provision a device
          </Button>

          {newToken && (
            <div className="border-[var(--warning)]/40 bg-[var(--warning)]/5 rounded-lg border p-3">
              <p className="text-[var(--warning)] text-xs font-medium">
                Copy this now — it is stored only as a hash and can never be shown again, only rotated.
              </p>
              <code className="mt-2 block break-all rounded bg-foreground/5 p-2 font-mono text-xs">{newToken}</code>
            </div>
          )}
        </CardContent>
      </Card>
    </AppShell>
  );
}
