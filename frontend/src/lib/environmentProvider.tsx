"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { normalizePersonalization, useAuth } from "@/lib/auth";
import {
  ENV_CACHE_KEY,
  GLASS_MATERIALS,
  applyEnvironmentDom,
  clearEnvironmentDom,
  defaultEnvironmentConfig,
  environmentPreset,
  fallbackBackgroundCss,
  hexToRgb,
  isLightPreset,
  materialValues,
  normalizeConfig,
  normalizeEnvironment,
  type EnvironmentConfig,
  type EnvironmentPresetId,
  type EnvironmentState,
  type GlassMaterialId,
  type ModeId,
  type SavedEnvironment,
} from "@/lib/environment";
import { LiquidGlassEngine } from "@/lib/environmentEngine";
import { PaneTracker } from "@/lib/environmentPanes";
import { ArtScene } from "@/components/art/ArtScene";

export type EngineMode = "pending" | "webgl" | "css" | "art";

interface WallpaperResponse {
  image: string;
  mime: string;
  width: number;
  height: number;
  bytes: number;
  updated_at: string | null;
}

interface EnvironmentContextValue {
  env: EnvironmentState;
  config: EnvironmentConfig;
  engineMode: EngineMode;
  lowQuality: boolean;
  wallpaper: string | null;
  wallpaperBusy: boolean;
  wallpaperError: string | null;
  theme: "light" | "dark";
  applyPreset: (id: EnvironmentPresetId) => void;
  updateConfig: (updater: (config: EnvironmentConfig) => EnvironmentConfig) => void;
  setGlassMaterial: (id: GlassMaterialId) => void;
  uploadWallpaper: (file: File) => Promise<void>;
  removeWallpaper: () => Promise<void>;
  clearWallpaperError: () => void;
  savePreset: (name: string, workspaceId: string | null) => void;
  applySaved: (id: string) => void;
  renameSaved: (id: string, name: string) => void;
  duplicateSaved: (id: string) => void;
  deleteSaved: (id: string) => void;
  linkSavedToWorkspace: (id: string, workspaceId: string | null) => void;
  resetEnvironment: () => void;
}

const EnvContext = createContext<EnvironmentContextValue | null>(null);

const WALLPAPER_TYPES = ["image/jpeg", "image/png", "image/webp"];

function saveCache(state: EnvironmentState): void {
  try {
    window.localStorage.setItem(ENV_CACHE_KEY, JSON.stringify(state));
  } catch {
    /* storage unavailable or full: the server profile still holds the settings */
  }
}

function themeOf(mode: unknown): "light" | "dark" {
  return mode === "research" ? "light" : "dark";
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("The image could not be read."));
    img.src = src;
  });
}

async function compressWallpaper(file: File, baseColor: string): Promise<{ dataUrl: string; width: number; height: number; luma: number }> {
  if (!WALLPAPER_TYPES.includes(file.type)) throw new Error("Use a JPG, PNG or WebP image.");
  if (file.size > 15 * 1024 * 1024) throw new Error("The image is larger than 15 MB. Choose a smaller file.");
  const src = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(src);
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;
    if (!w || !h) throw new Error("The image could not be read.");
    const maxDim = 1920;
    const scale = Math.min(1, maxDim / Math.max(w, h));
    w = Math.max(1, Math.round(w * scale));
    h = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser cannot prepare the image.");
    ctx.fillStyle = baseColor;
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    let quality = 0.86;
    let dataUrl = canvas.toDataURL("image/jpeg", quality);
    while (dataUrl.length > 4_600_000 && quality > 0.5) {
      quality -= 0.09;
      dataUrl = canvas.toDataURL("image/jpeg", quality);
    }
    if (dataUrl.length > 4_900_000) throw new Error("This image is too detailed to store. Try a smaller image.");
    // Average luminance (0..1) lets Avel pick a glass theme that keeps text readable.
    let luma = 0.5;
    try {
      const probe = document.createElement("canvas");
      probe.width = 32;
      probe.height = 32;
      const pctx = probe.getContext("2d");
      if (pctx) {
        pctx.drawImage(canvas, 0, 0, 32, 32);
        const data = pctx.getImageData(0, 0, 32, 32).data;
        let sum = 0;
        for (let i = 0; i < data.length; i += 4) {
          sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
        }
        luma = sum / Math.max(1, data.length / 4);
      }
    } catch {
      /* luminance probe is optional */
    }
    return { dataUrl, width: w, height: h, luma };
  } finally {
    URL.revokeObjectURL(src);
  }
}

function newId(): string {
  return `env-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function EnvironmentProvider({ children }: { children: React.ReactNode }) {
  const { prefs, updatePrefs } = useAuth();
  const [env, setEnv] = useState<EnvironmentState>(() => ({ config: defaultEnvironmentConfig(), saved: [] }));
  const envRef = useRef(env);
  const [engineMode, setEngineMode] = useState<EngineMode>("pending");
  const [lowQuality, setLowQuality] = useState(false);
  const [wallpaper, setWallpaper] = useState<string | null>(null);
  const [wallpaperBusy, setWallpaperBusy] = useState(false);
  const [wallpaperError, setWallpaperError] = useState<string | null>(null);
  const [engineReady, setEngineReady] = useState(0);
  const [prefersReduced, setPrefersReduced] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<LiquidGlassEngine | null>(null);
  const trackerRef = useRef<PaneTracker | null>(null);
  if (!trackerRef.current && typeof window !== "undefined") trackerRef.current = new PaneTracker();

  const wallpaperRef = useRef<string | null>(null);
  const bootedRef = useRef(false);
  const serverSeenRef = useRef(false);
  const lastLocalCommit = useRef(0);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastWorkspaceRef = useRef<string | null>(null);
  const modeSyncedRef = useRef<string | null>(null);

  const person = useMemo(() => normalizePersonalization(prefs.personalization), [prefs.personalization]);
  const theme: "light" | "dark" = themeOf(prefs.mode);
  const isArt = env.config.background.type === "art";
  const anim = person.animation;
  const motion = prefs.reduced_motion || prefersReduced || anim === "off" ? 0 : anim === "subtle" ? 0.5 : 1;
  const motionRef = useRef(motion);
  motionRef.current = motion;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const personRef = useRef(person);
  personRef.current = person;

  /* ── Persist helpers ── */

  const updatePrefsSafe = useCallback(
    (patch: Record<string, unknown>) => {
      void updatePrefs(patch as never).catch((err) => console.warn("[glass] could not save environment", err));
    },
    [updatePrefs],
  );

  const persist = useCallback(
    (next: EnvironmentState) => {
      saveCache(next);
      lastLocalCommit.current = Date.now();
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => {
        saveTimer.current = null;
        updatePrefsSafe({ environment: next });
      }, 500);
    },
    [updatePrefsSafe],
  );

  const pushLocal = useCallback((next: EnvironmentState, persistNow = true) => {
    envRef.current = next;
    setEnv(next);
    if (persistNow) saveCache(next);
  }, []);

  /* ── Wallpaper loading ── */

  useEffect(() => {
    let cancelled = false;
    api<{ wallpaper: WallpaperResponse | null }>("/api/users/me/wallpaper")
      .then((data) => {
        if (cancelled) return;
        const image = data.wallpaper?.image || null;
        wallpaperRef.current = image;
        setWallpaper(image);
      })
      .catch(() => {
        /* fresh user or offline: no wallpaper */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setPrefersReduced(Boolean(mq.matches));
    update();
    mq.addEventListener?.("change", update);
    return () => mq.removeEventListener?.("change", update);
  }, []);

  /* ── Boot: cache + server profile ── */

  useEffect(() => {
    let cached: EnvironmentState | null = null;
    try {
      const raw = window.localStorage.getItem(ENV_CACHE_KEY);
      if (raw) cached = normalizeEnvironment(JSON.parse(raw));
    } catch {
      /* ignore bad cache */
    }
    const server = prefsRef.current.environment ? normalizeEnvironment(prefsRef.current.environment) : null;
    const initial = server || cached || { config: defaultEnvironmentConfig(), saved: [] };
    pushLocal(initial, false);
    saveCache(initial);
    applyEnvironmentDom(initial.config, themeRef.current);
    bootedRef.current = true;
    serverSeenRef.current = Boolean(server);
    modeSyncedRef.current = themeOf(prefsRef.current.mode) === "light" ? "light" : "dark";
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Server preference changes (another device, or the echo of our own save).
  const serverEnvKey = prefs.environment ? JSON.stringify(prefs.environment) : "";
  useEffect(() => {
    if (!bootedRef.current || !prefs.environment) return;
    if (serverSeenRef.current && Date.now() - lastLocalCommit.current < 4000) return;
    serverSeenRef.current = true;
    const next = normalizeEnvironment(prefs.environment);
    if (JSON.stringify(next) === JSON.stringify(envRef.current)) return;
    pushLocal(next, true);
    applyEnvironmentDom(next.config, themeRef.current);
  }, [serverEnvKey, prefs.environment, pushLocal]);

  /* ── Apply glass + background to DOM and engine ── */

  useEffect(() => {
    applyEnvironmentDom(env.config, theme);
    const engine = engineRef.current;
    if (engine) engine.setGlass(env.config.glass, env.config.appearance);
    trackerRef.current?.poke();
  }, [env, theme]);

  const bgKey = env.config.background;
  useEffect(() => {
    const engine = engineRef.current;
    if (engine) engine.setBackground(envRef.current.config);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bgKey, engineReady]);

  useEffect(() => {
    const engine = engineRef.current;
    if (engine) engine.setMotion(motion);
  }, [motion, engineReady]);

  /* ── Engine lifecycle ── */

  useEffect(() => {
    const root = document.documentElement;
    const tracker = trackerRef.current;
    if (isArt) {
      // Painted art scene: no WebGL renderer runs. The art layer is a static <picture>.
      tracker?.stop();
      tracker?.clearPaneClasses();
      setEngineMode("art");
      root.dataset.lgEngine = "art";
      applyEnvironmentDom(envRef.current.config, themeRef.current);
      return () => {
        tracker?.stop();
        tracker?.clearPaneClasses();
        if (document.documentElement.dataset.lgEngine === "art") clearEnvironmentDom();
      };
    }
    const canvas = canvasRef.current;
    if (!canvas || !tracker) return;
    let engine: LiquidGlassEngine | null = null;
    const onLost = () => {
      setEngineMode("css");
      root.dataset.lgEngine = "css";
      tracker.clearPaneClasses();
      engineRef.current = null;
    };
    try {
      engine = new LiquidGlassEngine(canvas, tracker.getPanes, { onContextLost: onLost });
    } catch (err) {
      console.warn("[glass] WebGL2 unavailable. Using CSS glass fallback.", err);
      setEngineMode("css");
      root.dataset.lgEngine = "css";
      tracker.stop();
      return;
    }
    engineRef.current = engine;
    setEngineMode("webgl");
    setLowQuality(engine.lowQuality);
    setEngineReady((n) => n + 1);
    root.dataset.lgEngine = "webgl";
    engine.setGlass(envRef.current.config.glass, envRef.current.config.appearance);
    engine.setMotion(motionRef.current);
    engine.setBackground(envRef.current.config);
    if (wallpaperRef.current) {
      const img = new Image();
      img.onload = () => {
        if (engineRef.current !== engine) return;
        engine?.setImage(img);
        engine?.setBackground(envRef.current.config);
        engine?.notify();
      };
      img.src = wallpaperRef.current;
    }
    tracker.start(() => engineRef.current?.notify());
    tracker.poke();

    const onResize = () => {
      engine?.resize();
      tracker.schedule(80);
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);

    let scrollRaf = 0;
    const onScroll = () => {
      if (scrollRaf) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = 0;
        engine?.notify();
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
      window.removeEventListener("scroll", onScroll);
      if (scrollRaf) cancelAnimationFrame(scrollRaf);
      tracker.stop();
      engine?.destroy();
      if (engineRef.current === engine) engineRef.current = null;
      clearEnvironmentDom();
    };
  }, [isArt]);

  // Pointer light: one listener drives CSS sheen and the shader rim light.
  useEffect(() => {
    let raf = 0;
    let px = 0;
    let py = 0;
    const apply = () => {
      raf = 0;
      const root = document.documentElement;
      root.style.setProperty("--lg-mx", `${((px / Math.max(1, window.innerWidth)) * 100).toFixed(2)}%`);
      root.style.setProperty("--lg-my", `${((py / Math.max(1, window.innerHeight)) * 100).toFixed(2)}%`);
      engineRef.current?.setPointer(px, py);
    };
    const onMove = (e: PointerEvent) => {
      px = e.clientX;
      py = e.clientY;
      if (!raf) raf = requestAnimationFrame(apply);
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  // Load the wallpaper into the engine texture slots.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (!wallpaper) {
      engine.setImage(null);
      engine.setBackground(envRef.current.config);
      engine.notify();
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled || engineRef.current !== engine) return;
      engine.setImage(img);
      engine.setBackground(envRef.current.config);
      engine.notify();
    };
    img.onerror = () => {
      if (cancelled) return;
      engine.setImage(null);
      engine.setBackground(envRef.current.config);
    };
    img.src = wallpaper;
    return () => {
      cancelled = true;
    };
  }, [wallpaper, engineReady]);

  /* ── Mode changes from the rest of the app keep the environment coherent ── */

  const activeTheme = prefs.mode === "research" ? "light" : "dark";
  useEffect(() => {
    if (!bootedRef.current) return;
    const prev = modeSyncedRef.current;
    modeSyncedRef.current = activeTheme;
    if (!prev || prev === activeTheme) return;
    const cfg = envRef.current.config;
    const envIsLight = cfg.background.type === "animated" || cfg.background.type === "scene" ? false : isLightPreset(cfg.preset);
    if ((activeTheme === "light") === envIsLight) return;
    // The user switched light/dark from the top bar or Settings: move to a matching full environment.
    const target: EnvironmentPresetId = activeTheme === "light" ? "tide_light" : "tide_night";
    const preset = environmentPreset(target);
    const next: EnvironmentState = { config: normalizeConfig(preset.config), saved: envRef.current.saved };
    pushLocal(next, true);
    applyEnvironmentDom(next.config, activeTheme);
    persist(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTheme]);

  /* ── Workspace-linked presets ── */

  /* ── Actions ── */

  const updateConfig = useCallback(
    (updater: (config: EnvironmentConfig) => EnvironmentConfig) => {
      const prev = envRef.current;
      const raw = updater(prev.config);
      let nextConfig = normalizeConfig({ ...raw, preset: "custom" });
      // Animated light fields and cinematic scenes are dark worlds. If the user is
      // in a light environment, move to dark glass so text stays readable.
      let forceDark = false;
      let forceMode: ModeId | null = null;
      if ((nextConfig.background.type === "animated" || nextConfig.background.type === "scene") && themeRef.current === "light") {
        forceDark = true;
        const tint = hexToRgb(nextConfig.glass.tint);
        const lum = (0.2126 * tint[0] + 0.7152 * tint[1] + 0.0722 * tint[2]) / 255;
        if (lum > 0.7) {
          const useMaterial = nextConfig.background.type === "scene" && nextConfig.background.scene.kind === "obsidian_pool" ? "carbon" : "aurora";
          const base = normalizeConfig(environmentPreset(useMaterial).config);
          nextConfig = { ...nextConfig, glass: base.glass, appearance: base.appearance };
        }
      }
      // Painted scenes carry their own light: Tide Light lives in the light theme,
      // Tide Night in the dark theme. Switching artwork follows the painting.
      if (nextConfig.background.type === "art") {
        const prevBg = prev.config.background;
        const prevArt = prevBg.type === "art" ? prevBg.art.artwork : null;
        const art = nextConfig.background.art.artwork;
        if (prevArt !== art) {
          const wantLight = art === "tide_light";
          const wantMode: ModeId = wantLight ? "research" : "trading";
          nextConfig = {
            ...nextConfig,
            background: {
              ...nextConfig.background,
              color: wantLight ? "#F2EDE3" : "#050B14",
              art: { artwork: art },
              adjust: { ...nextConfig.background.adjust, vignette: wantLight ? 0.12 : 0.34, grain: 0.025 },
            },
          };
          if (wantLight !== (themeRef.current === "light")) {
            forceMode = wantMode;
            const base = normalizeConfig(environmentPreset(wantLight ? "tide_light" : "tide_night").config);
            nextConfig = { ...nextConfig, glass: base.glass, appearance: base.appearance };
          }
        }
      }
      const next: EnvironmentState = { config: nextConfig, saved: prev.saved };
      pushLocal(next, true);
      persist(next);
      if (forceDark || forceMode) {
        if (saveTimer.current) {
          clearTimeout(saveTimer.current);
          saveTimer.current = null;
        }
        const mode: ModeId = forceMode || "trading";
        modeSyncedRef.current = mode === "research" ? "light" : "dark";
        updatePrefsSafe({ environment: next, mode, personalization: { ...personRef.current, ...(forceMode ? { accent: null } : {}) } });
      }
    },
    [persist, pushLocal, updatePrefsSafe],
  );

  const stampLocal = useCallback(() => {
    lastLocalCommit.current = Date.now();
  }, []);

  const setGlassMaterial = useCallback(
    (id: GlassMaterialId) => {
      if (!GLASS_MATERIALS.some((m) => m.id === id)) return;
      updateConfig((c) => ({ ...c, glass: materialValues(id) }));
    },
    [updateConfig],
  );

  const applyEnvironmentState = useCallback(
    (nextEnv: EnvironmentState, meta: { mode: ModeId; accent: string | null; density?: "comfortable" | "compact" }) => {
      stampLocal();
      pushLocal(nextEnv, true);
      saveCache(nextEnv);
      applyEnvironmentDom(nextEnv.config, themeOf(meta.mode));
      const engine = engineRef.current;
      if (engine) {
        engine.setGlass(nextEnv.config.glass, nextEnv.config.appearance);
        engine.setBackground(nextEnv.config);
        engine.setMotion(motionRef.current);
      }
      // Cancel a pending debounced environment write: this update sends everything at once.
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
      const p = personRef.current;
      const patch: Record<string, unknown> = {
        environment: nextEnv,
        mode: meta.mode,
        personalization: { ...p, accent: meta.accent, density: meta.density ?? p.density },
      };
      modeSyncedRef.current = themeOf(meta.mode);
      updatePrefsSafe(patch);
      trackerRef.current?.poke();
    },
    [pushLocal, stampLocal, updatePrefsSafe],
  );

  const applyPreset = useCallback(
    (id: EnvironmentPresetId) => {
      const preset = environmentPreset(id);
      const next: EnvironmentState = { config: normalizeConfig(preset.config), saved: envRef.current.saved };
      applyEnvironmentState(next, { mode: preset.mode, accent: preset.accent, density: preset.density });
    },
    [applyEnvironmentState],
  );

  const applySaved = useCallback(
    (id: string, keepAccent = false) => {
      const item = envRef.current.saved.find((s) => s.id === id);
      if (!item) return;
      const next: EnvironmentState = { config: normalizeConfig(item.config), saved: envRef.current.saved };
      const p = personRef.current;
      applyEnvironmentState(next, {
        mode: item.mode,
        accent: keepAccent ? p.accent : item.accent ?? p.accent,
        density: item.density ?? p.density,
      });
      lastWorkspaceRef.current = typeof prefsRef.current.active_workspace === "string" ? prefsRef.current.active_workspace : "";
    },
    [applyEnvironmentState],
  );
  const applySavedRef = useRef<((id: string, keepAccent?: boolean) => void) | null>(null);
  applySavedRef.current = applySaved;

  useEffect(() => {
    const active = typeof prefs.active_workspace === "string" ? prefs.active_workspace : "";
    if (lastWorkspaceRef.current === null) {
      lastWorkspaceRef.current = active;
      return;
    }
    if (lastWorkspaceRef.current === active) return;
    lastWorkspaceRef.current = active;
    if (!active) return;
    const linked = envRef.current.saved.find((s) => s.workspaceId === active);
    if (!linked) return;
    applySavedRef.current?.(linked.id);
  }, [prefs.active_workspace]);

  const uploadWallpaper = useCallback(
    async (file: File) => {
      setWallpaperError(null);
      setWallpaperBusy(true);
      try {
        const { dataUrl, width, height, luma } = await compressWallpaper(file, envRef.current.config.background.color);
        await api("/api/users/me/wallpaper", { method: "PUT", body: { image: dataUrl, width, height } });
        wallpaperRef.current = dataUrl;
        setWallpaper(dataUrl);

        const cur = envRef.current;
        const curTheme = themeRef.current;
        // Match the glass family to the wallpaper brightness so text stays readable.
        const wanted: "light" | "dark" | null = luma < 0.36 ? "dark" : luma > 0.66 ? "light" : null;
        if (wanted && wanted !== curTheme) {
          const base = normalizeConfig(environmentPreset(wanted === "dark" ? "tide_night" : "tide_light").config);
          const nextConfig: EnvironmentConfig = {
            ...cur.config,
            preset: "custom",
            background: { ...cur.config.background, type: "image" },
            glass: base.glass,
            appearance: base.appearance,
          };
          const next: EnvironmentState = { config: nextConfig, saved: cur.saved };
          stampLocal();
          pushLocal(next, true);
          applyEnvironmentDom(nextConfig, wanted);
          const engine = engineRef.current;
          if (engine) {
            engine.setGlass(nextConfig.glass, nextConfig.appearance);
            engine.setBackground(nextConfig);
            engine.setMotion(motionRef.current);
          }
          if (saveTimer.current) {
            clearTimeout(saveTimer.current);
            saveTimer.current = null;
          }
          modeSyncedRef.current = wanted;
          updatePrefsSafe({
            environment: next,
            mode: wanted === "light" ? "research" : "trading",
            personalization: { ...personRef.current },
          });
          trackerRef.current?.poke();
        } else {
          updateConfig((c) => ({ ...c, background: { ...c.background, type: "image" } }));
        }
      } catch (err) {
        setWallpaperError(err instanceof Error ? err.message : "The wallpaper could not be saved.");
      } finally {
        setWallpaperBusy(false);
      }
    },
    [pushLocal, stampLocal, updateConfig, updatePrefsSafe],
  );

  const removeWallpaper = useCallback(async () => {
    setWallpaperError(null);
    setWallpaperBusy(true);
    try {
      await api("/api/users/me/wallpaper", { method: "DELETE" });
      wallpaperRef.current = null;
      setWallpaper(null);
      if (envRef.current.config.background.type === "image") {
        const light = themeRef.current === "light";
        const g = environmentPreset(light ? "tide_light" : "tide_night").config.background.gradient;
        updateConfig((c) => ({
          ...c,
          background: {
            ...c.background,
            type: "gradient",
            color: light ? "#eaf2ff" : "#04050a",
            gradient: { kind: g.kind, angle: g.angle, stops: g.stops.map((s) => ({ ...s })) },
          },
        }));
      }
    } catch (err) {
      setWallpaperError(err instanceof Error ? err.message : "The wallpaper could not be removed.");
    } finally {
      setWallpaperBusy(false);
    }
  }, [updateConfig]);

  const savePreset = useCallback(
    (name: string, workspaceId: string | null) => {
      const clean = name.trim().slice(0, 48);
      if (!clean) return;
      const prev = envRef.current;
      if (prev.saved.length >= 16) return;
      const p = personRef.current;
      const item: SavedEnvironment = {
        id: newId(),
        name: clean,
        workspaceId: workspaceId || null,
        mode: (prefsRef.current.mode === "research" || prefsRef.current.mode === "ai" ? prefsRef.current.mode : "trading") as ModeId,
        accent: p.accent,
        density: p.density,
        config: normalizeConfig(prev.config),
        createdAt: new Date().toISOString(),
      };
      const next: EnvironmentState = { config: prev.config, saved: [...prev.saved, item] };
      pushLocal(next, true);
      persist(next);
    },
    [persist, pushLocal],
  );

  const mutateSaved = useCallback(
    (fn: (saved: SavedEnvironment[]) => SavedEnvironment[]) => {
      const prev = envRef.current;
      const next: EnvironmentState = { config: prev.config, saved: fn(prev.saved).slice(0, 16) };
      pushLocal(next, true);
      persist(next);
    },
    [persist, pushLocal],
  );

  const renameSaved = useCallback(
    (id: string, name: string) => {
      const clean = name.trim().slice(0, 48);
      if (!clean) return;
      mutateSaved((saved) => saved.map((s) => (s.id === id ? { ...s, name: clean } : s)));
    },
    [mutateSaved],
  );

  const duplicateSaved = useCallback(
    (id: string) => {
      mutateSaved((saved) => {
        const src = saved.find((s) => s.id === id);
        if (!src) return saved;
        const copy: SavedEnvironment = { ...src, id: newId(), name: `${src.name} copy`.slice(0, 48), workspaceId: null, createdAt: new Date().toISOString() };
        return [...saved, copy];
      });
    },
    [mutateSaved],
  );

  const deleteSaved = useCallback(
    (id: string) => {
      mutateSaved((saved) => saved.filter((s) => s.id !== id));
    },
    [mutateSaved],
  );

  const linkSavedToWorkspace = useCallback(
    (id: string, workspaceId: string | null) => {
      mutateSaved((saved) => saved.map((s) => (s.id === id ? { ...s, workspaceId: workspaceId || null } : s)));
    },
    [mutateSaved],
  );

  const resetEnvironment = useCallback(() => {
    const next: EnvironmentState = { config: defaultEnvironmentConfig(), saved: envRef.current.saved };
    stampLocal();
    pushLocal(next, true);
    saveCache(next);
    applyEnvironmentDom(next.config, "dark");
    const engine = engineRef.current;
    if (engine) {
      engine.setGlass(next.config.glass, next.config.appearance);
      engine.setBackground(next.config);
      engine.setMotion(motionRef.current);
    }
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const p = personRef.current;
    modeSyncedRef.current = "dark";
    setWallpaperError(null);
    updatePrefsSafe({
      environment: next,
      mode: "trading",
      personalization: { ...p, accent: null, density: "comfortable" },
    });
    trackerRef.current?.poke();
  }, [pushLocal, stampLocal, updatePrefsSafe]);

  const clearWallpaperError = useCallback(() => setWallpaperError(null), []);

  const value = useMemo<EnvironmentContextValue>(
    () => ({
      env,
      config: env.config,
      engineMode,
      lowQuality,
      wallpaper,
      wallpaperBusy,
      wallpaperError,
      theme,
      applyPreset,
      updateConfig,
      setGlassMaterial,
      uploadWallpaper,
      removeWallpaper,
      clearWallpaperError,
      savePreset,
      applySaved: (id: string) => applySaved(id),
      renameSaved,
      duplicateSaved,
      deleteSaved,
      linkSavedToWorkspace,
      resetEnvironment,
    }),
    [env, engineMode, lowQuality, wallpaper, wallpaperBusy, wallpaperError, theme, applyPreset, updateConfig, setGlassMaterial, uploadWallpaper, removeWallpaper, clearWallpaperError, savePreset, applySaved, renameSaved, duplicateSaved, deleteSaved, linkSavedToWorkspace, resetEnvironment],
  );

  const bg = env.config.background;
  const img = bg.image;
  const adj = bg.adjust;

  return (
    <EnvContext.Provider value={value}>
      {isArt && <ArtScene artwork={bg.art.artwork} />}
      <canvas ref={canvasRef} className="lg-stage" aria-hidden="true" />
      {engineMode === "css" && (
        <div className="lg-bg-css" aria-hidden="true" data-env-type={bg.type}>
          <div
            className="lg-bg-css-fill"
            style={{
              background: fallbackBackgroundCss(env.config),
              filter: `brightness(${adj.brightness}) contrast(${adj.contrast}) saturate(${adj.saturation})`,
            }}
          />
          {bg.type === "image" && wallpaper && (
            <>
              <div
                className="lg-bg-css-media"
                style={{
                  backgroundImage: `url(${wallpaper})`,
                  backgroundPosition: `${img.positionX}% ${img.positionY}%`,
                  backgroundSize: img.fit === "cover" ? "cover" : "contain",
                  backgroundRepeat: "no-repeat",
                  filter: `blur(${(img.blur * 26).toFixed(1)}px) brightness(${img.brightness}) contrast(${img.contrast}) saturate(${img.saturation})`,
                  transform: `scale(${img.scale})`,
                  opacity: img.opacity,
                }}
              />
              <div className="lg-bg-css-overlay" style={{ backgroundColor: img.overlay, opacity: img.overlayOpacity }} />
            </>
          )}
          <div className="lg-bg-css-vignette" style={{ opacity: adj.vignette }} />
        </div>
      )}
      {children}
    </EnvContext.Provider>
  );
}

export function useEnvironment(): EnvironmentContextValue {
  const ctx = useContext(EnvContext);
  if (!ctx) throw new Error("useEnvironment must be used inside EnvironmentProvider");
  return ctx;
}
