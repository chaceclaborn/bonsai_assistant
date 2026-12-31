import { getAccessToken, isNativePlatform } from "@/lib/auth-client";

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
 * stalled Keychain read on the hot path blocks every request. localStorage is
 * synchronous and safe.
 */
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json");

  let url = path;
  if (isNativePlatform()) {
    const origin = process.env.NEXT_PUBLIC_API_ORIGIN;
    if (!origin) throw new Error("NEXT_PUBLIC_API_ORIGIN is required for the native build");
    url = `${origin}${path}`;
    const token = getAccessToken();
    if (token) headers.set("authorization", `Bearer ${token}`);
  }

  const res = await fetch(url, { ...init, headers, cache: "no-store" });

  if (!res.ok) {
    let detail = res.statusText;
    let message: string | null = null;
    try {
      const body = await res.json();
      // `detail` is written for people; `error` is only a code.
      if (body?.detail) message = body.detail;
      detail = body?.error ?? detail;
    } catch {
      /* non-JSON error body */
    }
    throw new Error(message ?? `${res.status} ${detail}`);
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

export type Watering = {
  id: string;
  ts: string;
  volumeMl: number | null;
  durationSeconds: number;
  source: "device" | "manual";
  notes: string | null;
};

export type Photo = { id: string; takenAt: string };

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
  listWaterings: (id: string) => apiFetch<{ waterings: Watering[] }>(`/api/plants/${id}/waterings`),
  logWatering: (id: string, body: { ts?: string; volumeMl?: number; notes?: string }) =>
    apiFetch<{ watering: Watering }>(`/api/plants/${id}/waterings`, { method: "POST", body: JSON.stringify(body) }),
  deleteWatering: (id: string, wateringId: string) =>
    apiFetch<{ ok: true }>(`/api/plants/${id}/waterings/${wateringId}`, { method: "DELETE" }),
  listPhotos: (id: string) => apiFetch<{ photos: Photo[] }>(`/api/plants/${id}/photos`),
  uploadPhoto: (id: string, body: { imageBase64: string; takenAt: string }) =>
    apiFetch<{ photo: Photo }>(`/api/plants/${id}/photos`, { method: "POST", body: JSON.stringify(body) }),
  deletePhoto: (id: string, photoId: string) =>
    apiFetch<{ ok: true }>(`/api/plants/${id}/photos/${photoId}`, { method: "DELETE" }),
  provisionDevice: (body: { plantId?: string; name?: string }) =>
    apiFetch<{ deviceId: string; token: string }>("/api/devices", {
      method: "POST",
      body: JSON.stringify(body),
    }),
};
