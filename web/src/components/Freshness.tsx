import { Badge } from "@/components/ui/badge";

export type Freshness = "live" | "stale" | "offline" | "no_data";

const LABEL: Record<Freshness, string> = {
  live: "Live",
  stale: "Stale",
  offline: "Offline",
  no_data: "No data",
};

const VARIANT: Record<Freshness, "live" | "stale" | "offline" | "idle"> = {
  live: "live",
  stale: "stale",
  offline: "offline",
  no_data: "idle",
};

export function relativeAge(ms: number | null): string {
  if (ms === null) return "never";
  const m = Math.round(ms / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

export function FreshnessBadge({ freshness, ageMs }: { freshness: Freshness; ageMs: number | null }) {
  return (
    <Badge
      variant={VARIANT[freshness]}
      title={
        freshness === "live"
          ? "Reported within the last 20 minutes"
          : `Last reported ${relativeAge(ageMs)}`
      }
    >
      <span className={`inline-block size-1.5 rounded-full bg-current ${freshness === "live" ? "animate-pulse" : ""}`} />
      {LABEL[freshness]}
    </Badge>
  );
}

/**
 * Renders a moisture value ONLY when it is live.
 *
 * The UI half of the honesty invariant: there is no prop combination that
 * shows a stale number styled as a current one. Stale and offline plants show
 * their last known value explicitly labelled and desaturated, so it reads as
 * history rather than as a measurement.
 */
export function MoistureValue({
  freshness,
  moisture,
  lastKnownMoisture,
  ageMs,
  size = "lg",
}: {
  freshness: Freshness;
  moisture: number | null;
  lastKnownMoisture: number | null;
  ageMs: number | null;
  size?: "lg" | "xl";
}) {
  const numberClass = size === "xl" ? "text-5xl" : "text-4xl";

  if (freshness === "live" && moisture !== null) {
    return (
      <div className="flex items-baseline gap-1">
        <span className={`${numberClass} font-semibold tabular-nums tracking-tight`}>{moisture.toFixed(1)}</span>
        <span className="text-muted-foreground text-lg">%</span>
      </div>
    );
  }

  if (freshness === "no_data" || lastKnownMoisture === null) {
    return (
      <p className="text-muted-foreground text-sm">
        No readings yet — provision a device and flash its token.
      </p>
    );
  }

  return (
    <div>
      <div className="reading-stale flex items-baseline gap-1">
        <span className={`${numberClass} font-semibold tabular-nums tracking-tight`}>
          {lastKnownMoisture.toFixed(1)}
        </span>
        <span className="text-lg">%</span>
      </div>
      <p className="text-muted-foreground mt-1 text-xs">last known · {relativeAge(ageMs)}</p>
    </div>
  );
}

/**
 * Thin moisture bar with the trigger threshold marked.
 * Only drawn for live readings — a bar implies "now".
 */
export function MoistureBar({ value, triggerPct }: { value: number; triggerPct: number }) {
  const dry = value <= triggerPct;
  return (
    <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <div
        className={`h-full rounded-full transition-[width] duration-700 ease-out ${dry ? "bg-destructive" : "bg-primary"}`}
        style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
      />
      <div
        className="absolute top-0 h-full w-px bg-foreground/25"
        style={{ left: `${Math.min(100, Math.max(0, triggerPct))}%` }}
        title={`Waters below ${triggerPct}%`}
      />
    </div>
  );
}
