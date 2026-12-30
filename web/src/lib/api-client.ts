import { getAccessToken, isNativePlatform } from "@/lib/supabase/client";

/**
 * Single fetch path for both builds.
 *
 * On web, /api/* is same-origin and the session cookie authenticates.
 * On native there is no server and no cookie jar, so relative URLs are
 * rewritten to the deployed origin and a Bearer token is attached.
 *
 * ⚠️ CapacitorHttp must be enabled in capacitor.config.ts, or these
 * cross-origin calls hang forever inside WKWebView and the app sits on
 * loading skeletons with no error.
 *
 * ⚠️ Do NOT read the token from @capacitor/preferences (Keychain) here. A
 * stalled Keychain read on the hot path blocks every request. localStorage,
 * via the native Supabase client, is synchronous and safe.
 */
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json");

  let url = path;
  if (isNativePlatform()) {
    const origin = process.env.NEXT_PUBLIC_API_ORIGIN;
    if (!origin) throw new Error("NEXT_PUBLIC_API_ORIGIN is required for the native build");
    url = `${origin}${path}`;
    const token = await getAccessToken();
    if (token) headers.set("authorization", `Bearer ${token}`);
  }

  const res = await fetch(url, { ...init, headers, cache: "no-store" });

  if (!res.ok) {
    let detail = res.statusText;
    try {
      detail = (await res.json())?.error ?? detail;
    } catch {
      /* non-JSON error body */
    }
    throw new Error(`${res.status} ${detail}`);
  }
  return res.json() as Promise<T>;
}

export type PlantSummary = {
  id: string;
  name: string;
  species: string | null;
  triggerPct: number;
  refillPct: number;
  latest: {
    freshness: "live" | "stale" | "offline" | "no_data";
    moisture: number | null;
    lastKnownMoisture: number | null;
    lastSeenAt: string | null;
    ageMs: number | null;
  };
};

export const api = {
  listPlants: () => apiFetch<{ plants: PlantSummary[] }>("/api/plants"),
  createPlant: (body: { name: string; species?: string; substrate?: string }) =>
    apiFetch<{ plant: PlantSummary }>("/api/plants", { method: "POST", body: JSON.stringify(body) }),
  getPlant: (id: string) => apiFetch<{ plant: PlantSummary }>(`/api/plants/${id}`),
  updatePlant: (id: string, body: Record<string, unknown>) =>
    apiFetch<{ plant: PlantSummary }>(`/api/plants/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deletePlant: (id: string) => apiFetch<{ ok: true }>(`/api/plants/${id}`, { method: "DELETE" }),
  series: (id: string, hours = 24) =>
    apiFetch<{ resolution: "raw" | "hourly"; points: { t: string; moisture: number | null }[] }>(
      `/api/plants/${id}/readings?hours=${hours}`,
    ),
  provisionDevice: (body: { plantId?: string; name?: string }) =>
    apiFetch<{ deviceId: string; token: string }>("/api/devices", {
      method: "POST",
      body: JSON.stringify(body),
    }),
};
