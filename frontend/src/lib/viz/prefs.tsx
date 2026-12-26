"use client";

/**
 * Visualization preferences: one shared appearance/motion profile for every 3D
 * visualization, plus favourites. Stored in localStorage immediately and synced
 * to the user's preferences (debounced) so settings follow the signed-in user.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@/lib/auth";
import {
  DEFAULT_VIZ_SETTINGS,
  VIZ_PRESETS,
  applyVizPreset,
  normalizeVizSettings,
} from "./presets";
import type { VizPresetName, VizSettings } from "./types";

const LOCAL_KEY = "avel.viz_settings";
const FAV_KEY = "avel.viz_favorites";

type VizSettingsStore = {
  settings: VizSettings;
  favorites: string[];
  update: (patch: Partial<VizSettings>) => void;
  applyPreset: (name: Exclude<VizPresetName, "custom">) => void;
  reset: () => void;
  toggleFavorite: (id: string) => void;
  isFavorite: (id: string) => boolean;
};

const Ctx = createContext<VizSettingsStore | null>(null);

export function VizSettingsProvider({ children }: { children: ReactNode }) {
  const { prefs, updatePrefs, user } = useAuth();
  const [settings, setSettings] = useState<VizSettings>(DEFAULT_VIZ_SETTINGS);
  const [favorites, setFavorites] = useState<string[]>([]);
  const loadedRemote = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Initial load: server preferences first, then localStorage fallback.
  useEffect(() => {
    let fromRemote: Partial<VizSettings> | null = null;
    if (prefs && typeof prefs.viz_settings === "object" && prefs.viz_settings) {
      fromRemote = prefs.viz_settings as Partial<VizSettings>;
      loadedRemote.current = true;
    }
    if (fromRemote) {
      setSettings(normalizeVizSettings(fromRemote));
    } else {
      try {
        const raw = window.localStorage.getItem(LOCAL_KEY);
        if (raw) setSettings(normalizeVizSettings(JSON.parse(raw)));
      } catch {
        /* ignore */
      }
    }
    const favRemote = Array.isArray(prefs?.viz_favorites) ? (prefs!.viz_favorites as unknown[]).filter((v): v is string => typeof v === "string") : null;
    if (favRemote) {
      setFavorites(favRemote);
    } else {
      try {
        const raw = window.localStorage.getItem(FAV_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) setFavorites(parsed.filter((v): v is string => typeof v === "string"));
        }
      } catch {
        /* ignore */
      }
    }
    // Only on mount / user switch; later preference echoes are handled by the debounce below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const persist = useCallback(
    (nextSettings: VizSettings, nextFavorites: string[]) => {
      try {
        window.localStorage.setItem(LOCAL_KEY, JSON.stringify(nextSettings));
        window.localStorage.setItem(FAV_KEY, JSON.stringify(nextFavorites));
      } catch {
        /* ignore */
      }
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        updatePrefs({ viz_settings: nextSettings, viz_favorites: nextFavorites } as any).catch(() => undefined);
      }, 650);
    },
    [updatePrefs],
  );

  useEffect(
    () => () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    },
    [],
  );

  const update = useCallback(
    (patch: Partial<VizSettings>) => {
      setSettings((prev) => {
        const next: VizSettings = { ...prev, ...patch, preset: patch.preset ?? "custom" };
        persist(next, favorites);
        return next;
      });
    },
    [favorites, persist],
  );

  const applyPreset = useCallback(
    (name: Exclude<VizPresetName, "custom">) => {
      const next = applyVizPreset(name);
      setSettings(next);
      persist(next, favorites);
    },
    [favorites, persist],
  );

  const reset = useCallback(() => {
    const next = { ...VIZ_PRESETS.cinematic };
    setSettings(next);
    persist(next, favorites);
  }, [favorites, persist]);

  const toggleFavorite = useCallback(
    (id: string) => {
      setFavorites((prev) => {
        const next = prev.includes(id) ? prev.filter((v) => v !== id) : [...prev, id];
        persist(settings, next);
        return next;
      });
    },
    [persist, settings],
  );

  const isFavorite = useCallback((id: string) => favorites.includes(id), [favorites]);

  const value = useMemo<VizSettingsStore>(
    () => ({ settings, favorites, update, applyPreset, reset, toggleFavorite, isFavorite }),
    [settings, favorites, update, applyPreset, reset, toggleFavorite, isFavorite],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useVizSettings(): VizSettingsStore {
  const ctx = useContext(Ctx);
  if (ctx) return ctx;
  // Safe fallback outside the provider (for isolated tests / requests before hydration)
  return {
    settings: { ...DEFAULT_VIZ_SETTINGS },
    favorites: [],
    update: () => undefined,
    applyPreset: () => undefined,
    reset: () => undefined,
    toggleFavorite: () => undefined,
    isFavorite: () => false,
  };
}
