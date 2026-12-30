export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

export const WS_URL = API_URL.replace(/^http/, "ws") + "/ws/live";

export type SensorReading = {
  moisture: number | null;
  state: string;
  threshold: number;
  trend: string | null;
  sensor_available: boolean;
  is_simulated: boolean;
  timestamp: string;
};

export type HistoryPoint = {
  timestamp: string;
  moisture: number;
  raw: number;
};

export type WateringEvent = {
  timestamp: string;
  duration: number;
  trigger_moisture: number | null;
  type: string;
  notes: string;
};

export type PumpStatus = {
  total_runtime?: number;
  session_runtime?: number;
  daily_runtime?: number;
  operation_count?: number;
  currently_running: boolean;
  currently_pulsing?: boolean;
  remaining_safe_runtime?: number;
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    throw new Error(`${res.status} ${res.statusText}`);
  }
  return res.json();
}

export const api = {
  currentSensor: () => request<SensorReading>("/sensors/current"),
  sensorHistory: (hours = 24) => request<HistoryPoint[]>(`/sensors/history?hours=${hours}`),
  pumpStatus: () => request<PumpStatus>("/pump/status"),
  water: (durationSeconds: number, pulse: boolean) =>
    request<{ status: string }>("/pump/water", {
      method: "POST",
      body: JSON.stringify({ duration_seconds: durationSeconds, pulse }),
    }),
  wateringHistory: (days = 7) => request<WateringEvent[]>(`/watering/history?days=${days}`),
  todaySummary: () => request<{
    moisture_avg: number;
    moisture_min: number;
    moisture_max: number;
    readings_count: number;
    watering_events: number;
    total_water_time: number;
  }>("/summary/today"),
  chat: (message: string, plant?: { plant_name?: string; species?: string }) =>
    request<{ reply: string }>("/chat", {
      method: "POST",
      body: JSON.stringify({ message, ...plant }),
    }),
  resetChat: () => request<{ status: string }>("/chat/reset", { method: "POST" }),
  getConfig: () => request<BackendConfig>("/config"),
  updateConfig: (patch: Partial<BackendConfig>) =>
    request<BackendConfig>("/config", {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
};

export type BackendConfig = {
  moisture_threshold: number;
  watering_cooldown_hours: number;
};
