"use client";

import { useEffect, useRef, useState } from "react";
import { api, WS_URL, type SensorReading } from "@/lib/api";

type LiveState = {
  reading: SensorReading | null;
  connected: boolean;
  error: string | null;
};

/**
 * Streams live sensor data over the WebSocket, falling back to REST polling
 * if the socket can't connect or drops. The gauge never freezes: whichever
 * source is alive wins.
 */
export function useLiveSensor(): LiveState {
  const [reading, setReading] = useState<SensorReading | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | null = null;

    function startPolling() {
      if (pollRef.current) return;
      const poll = async () => {
        try {
          setReading(await api.currentSensor());
          setError(null);
        } catch (err) {
          setError(err instanceof Error ? err.message : "Connection failed");
        }
      };
      poll();
      pollRef.current = setInterval(poll, 5000);
    }

    function stopPolling() {
      if (pollRef.current) {
        clearInterval(pollRef.current);
        pollRef.current = null;
      }
    }

    function connect() {
      if (closed) return;
      try {
        ws = new WebSocket(WS_URL);
      } catch {
        startPolling();
        return;
      }

      ws.onopen = () => {
        setConnected(true);
        setError(null);
        stopPolling();
      };

      ws.onmessage = (ev) => {
        try {
          setReading(JSON.parse(ev.data) as SensorReading);
        } catch {
          /* ignore malformed frame */
        }
      };

      ws.onerror = () => {
        // onclose fires next; let it handle reconnect + fallback.
      };

      ws.onclose = () => {
        setConnected(false);
        if (closed) return;
        startPolling();
        retry = setTimeout(connect, 4000);
      };
    }

    connect();

    return () => {
      closed = true;
      if (retry) clearTimeout(retry);
      stopPolling();
      ws?.close();
    };
  }, []);

  return { reading, connected, error };
}
