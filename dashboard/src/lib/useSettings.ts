"use client";

import { useCallback, useEffect, useState } from "react";

export type ThemeMode = "dark" | "light";

export type LocalSettings = {
  plantName: string;
  species: string;
  accent: string;
  theme: ThemeMode;
};

export const ACCENTS: { name: string; value: string }[] = [
  { name: "Leaf", value: "#4ade80" },
  { name: "Moss", value: "#84cc16" },
  { name: "Sky", value: "#38bdf8" },
  { name: "Bloom", value: "#f472b6" },
  { name: "Amber", value: "#fbbf24" },
  { name: "Violet", value: "#a78bfa" },
];

export const SPECIES = [
  "Unspecified",
  "Ficus",
  "Juniper",
  "Chinese Elm",
  "Japanese Maple",
  "Jade",
  "Pine",
  "Azalea",
];

const DEFAULTS: LocalSettings = {
  plantName: "My Bonsai",
  species: "Unspecified",
  accent: ACCENTS[0].value,
  theme: "dark",
};

const KEY = "bonsai-settings";
const EVENT = "bonsai-settings-change";

function read(): LocalSettings {
  if (typeof window === "undefined") return DEFAULTS;
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

export function useSettings() {
  const [settings, setSettings] = useState<LocalSettings>(DEFAULTS);

  // Hydrate from localStorage after mount (avoids SSR mismatch), then stay in
  // sync with any other component that updates settings (custom event) or
  // another browser tab ("storage" event).
  useEffect(() => {
    setSettings(read());
    const resync = () => setSettings(read());
    window.addEventListener(EVENT, resync);
    window.addEventListener("storage", resync);
    return () => {
      window.removeEventListener(EVENT, resync);
      window.removeEventListener("storage", resync);
    };
  }, []);

  const update = useCallback((patch: Partial<LocalSettings>) => {
    const next = { ...read(), ...patch };
    window.localStorage.setItem(KEY, JSON.stringify(next));
    setSettings(next);
    window.dispatchEvent(new Event(EVENT));
  }, []);

  return { settings, update };
}
