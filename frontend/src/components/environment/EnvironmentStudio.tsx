"use client";

import { useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  Copy,
  Image as ImageIcon,
  Layers,
  Moon,
  Palette,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { normalizePersonalization, useAuth } from "@/lib/auth";
import {
  ANIMATED_OPTIONS,
  ENVIRONMENT_PRESETS,
  GLASS_MATERIALS,
  GRADIENT_PRESETS,
  PALETTES,
  SCENE_OPTIONS,
  SOLID_COLORS,
  defaultEnvironmentConfig,
  fallbackBackgroundCss,
  glassCssVars,
  hexToRgb,
  materialValues,
  rgbToHex,
  type AppearanceConfig,
  type BackgroundConfig,
  ARTWORKS,
  type ArtworkId,
  type BackgroundType,
  type EnvironmentConfig,
  type GlassConfig,
  type GlassMaterialId,
  type PaletteId,
  type SceneKind,
  type AnimatedKind,
} from "@/lib/environment";
import { useEnvironment } from "@/lib/environmentProvider";
import { cn } from "@/lib/format";
import type { Workspace } from "@/lib/types";

const ACCENT_SWATCHES = ["#8EA9FF", "#7FE3FF", "#9B8CFF", "#FF9E56", "#40D694", "#F6E27A", "#FF8AA8", "#C3CBD9"];
const TABS = [
  { id: "background", label: "Background" },
  { id: "glass", label: "Glass material" },
  { id: "interface", label: "Interface" },
] as const;
type TabId = (typeof TABS)[number]["id"];

const BG_TYPES: Array<{ id: BackgroundType; label: string; hint: string }> = [
  { id: "art", label: "Painted scene", hint: "Impasto tide artwork" },
  { id: "solid", label: "Solid", hint: "One calm colour" },
  { id: "gradient", label: "Gradient", hint: "Linear or radial blend" },
  { id: "image", label: "Image", hint: "Upload your own wallpaper" },
  { id: "animated", label: "Animated", hint: "Slow ambient light" },
  { id: "scene", label: "3D scene", hint: "Cinematic shader space" },
];

const BG_TYPE_LABEL: Record<BackgroundType, string> = {
  art: "Painted scene",
  solid: "Solid",
  gradient: "Gradient",
  image: "Wallpaper",
  animated: "Animated",
  scene: "3D scene",
};

function pct(v: number): string {
  return `${Math.round(v * 100)}%`;
}

function x2(v: number): string {
  return `${v.toFixed(2)}×`;
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function sampleVars(glass: GlassConfig, appearance?: Partial<AppearanceConfig>): React.CSSProperties {
  const cfg: EnvironmentConfig = {
    ...defaultEnvironmentConfig(),
    glass,
    appearance: { ...defaultEnvironmentConfig().appearance, ...(appearance || {}) },
  };
  return glassCssVars(cfg) as unknown as React.CSSProperties;
}

/** Small labelled range control with a filled track. */
function RangeControl({
  label,
  value,
  min = 0,
  max = 1,
  step = 0.01,
  onChange,
  format = pct,
  hint,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (value: number) => void;
  format?: (value: number) => string;
  hint?: string;
}) {
  const id = useId();
  const fill = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-[12px] font-medium text-ink/90">{label}</label>
        <span className="num text-[11px] text-muted">{format(value)}</span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="lg-studio-slider mt-2"
        style={{ ["--fill" as string]: `${fill}%` } as React.CSSProperties}
      />
      {hint && <p className="mt-1.5 text-[10.5px] leading-snug text-muted">{hint}</p>}
    </div>
  );
}

function ColorControl({ label, value, onChange }: { label: string; value: string; onChange: (hex: string) => void }) {
  return (
    <div className="flex items-center gap-3">
      <div className="lg-swatch-input" style={{ backgroundColor: value }}>
        <input type="color" value={value} onChange={(e) => onChange(e.target.value)} aria-label={`${label} colour`} />
      </div>
      <div className="min-w-0">
        <p className="text-[12px] font-medium text-ink/90">{label}</p>
        <p className="font-mono text-[10.5px] uppercase tracking-wide text-muted">{value}</p>
      </div>
    </div>
  );
}

function PillGroup<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: Array<{ value: T; label: string; title?: string }>;
  onChange: (value: T) => void;
  ariaLabel: string;
}) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={ariaLabel}>
      {options.map((o) => (
        <button key={o.value} type="button" title={o.title} data-active={value === o.value} onClick={() => onChange(o.value)} className="lg-pill-btn">
          {o.label}
        </button>
      ))}
    </div>
  );
}

function PanelCard({
  icon,
  title,
  hint,
  children,
  right,
}: {
  icon?: React.ReactNode;
  title: string;
  hint?: string;
  children: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <section className="card p-4 md:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-[13.5px] font-semibold text-ink">
            {icon}
            {title}
          </h2>
          {hint && <p className="mt-1 text-[11.5px] leading-relaxed text-muted">{hint}</p>}
        </div>
        {right}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function EnvironmentStudio() {
  const {
    env,
    config,
    engineMode,
    lowQuality,
    wallpaper,
    wallpaperBusy,
    wallpaperError,
    applyPreset,
    updateConfig,
    setGlassMaterial,
    uploadWallpaper,
    removeWallpaper,
    clearWallpaperError,
    savePreset,
    applySaved,
    renameSaved,
    duplicateSaved,
    deleteSaved,
    linkSavedToWorkspace,
    resetEnvironment,
  } = useEnvironment();
  const { prefs, updatePrefs } = useAuth();
  const person = normalizePersonalization(prefs.personalization);
  const workspaces = useMemo<Workspace[]>(() => (Array.isArray(prefs.workspaces) ? (prefs.workspaces as Workspace[]) : []), [prefs.workspaces]);
  const isLight = prefs.mode === "research";

  const [tab, setTab] = useState<TabId>("background");
  const [presetName, setPresetName] = useState("");
  const [presetWorkspace, setPresetWorkspace] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [saveNote, setSaveNote] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const bg = config.background;
  const glass = config.glass;
  const app = config.appearance;

  const setBg = (patch: Partial<BackgroundConfig>) => updateConfig((c) => ({ ...c, background: { ...c.background, ...patch } }));
  const chooseBgType = (type: BackgroundType) => {
    if (type === "art") {
      const artwork: ArtworkId = bg.type === "art" ? bg.art.artwork : "tide_night";
      setBg({ type, art: { artwork } });
    } else if (type === "animated") {
      setBg({ type, color: bg.type === "animated" ? bg.color : "#04061a" });
    } else if (type === "scene") {
      const baseColor = SCENE_OPTIONS.find((s) => s.id === bg.scene.kind)?.color || "#04060c";
      setBg({ type, color: bg.type === "scene" ? bg.color : baseColor });
    } else {
      setBg({ type });
    }
  };
  const setGradient = (patch: Partial<BackgroundConfig["gradient"]>) =>
    updateConfig((c) => ({ ...c, background: { ...c.background, gradient: { ...c.background.gradient, ...patch } } }));
  const setImage = (patch: Partial<BackgroundConfig["image"]>) =>
    updateConfig((c) => ({ ...c, background: { ...c.background, image: { ...c.background.image, ...patch } } }));
  const setAnimated = (patch: Partial<BackgroundConfig["animated"]>) =>
    updateConfig((c) => ({ ...c, background: { ...c.background, animated: { ...c.background.animated, ...patch } } }));
  const setScene = (patch: Partial<BackgroundConfig["scene"]>) =>
    updateConfig((c) => ({ ...c, background: { ...c.background, scene: { ...c.background.scene, ...patch } } }));
  const setArt = (artwork: ArtworkId) =>
    updateConfig((c) => ({ ...c, background: { ...c.background, type: "art", art: { artwork } } }));
  const setAdjust = (patch: Partial<BackgroundConfig["adjust"]>) =>
    updateConfig((c) => ({ ...c, background: { ...c.background, adjust: { ...c.background.adjust, ...patch } } }));
  const setGlass = (patch: Partial<GlassConfig>) => updateConfig((c) => ({ ...c, glass: { ...c.glass, ...patch } }));
  const setAppearance = (patch: Partial<AppearanceConfig>) => updateConfig((c) => ({ ...c, appearance: { ...c.appearance, ...patch } }));

  const currentGlassVars = useMemo(() => glassCssVars(config) as unknown as React.CSSProperties, [config]);

  const previewStyle = useMemo<React.CSSProperties>(() => {
    const adj = bg.adjust;
    if (bg.type === "art") {
      const base = bg.art.artwork === "tide_light" ? "/art/tide-light-800.webp" : "/art/tide-night-800.webp";
      return {
        backgroundColor: bg.color,
        backgroundImage: `linear-gradient(90deg, ${rgba(bg.color, 0.74)}, ${rgba(bg.color, 0.18)}), url(${base})`,
        backgroundSize: "cover",
        backgroundPosition: "72% 50%",
        backgroundRepeat: "no-repeat",
      };
    }
    if (bg.type === "image" && wallpaper) {
      const im = bg.image;
      return {
        backgroundColor: bg.color,
        backgroundImage: `linear-gradient(${rgba(im.overlay, im.overlayOpacity)}, ${rgba(im.overlay, im.overlayOpacity)}), url(${wallpaper})`,
        backgroundSize: im.fit === "cover" ? "cover" : "contain",
        backgroundPosition: `${im.positionX}% ${im.positionY}%`,
        backgroundRepeat: "no-repeat",
        filter: `brightness(${(adj.brightness * im.brightness).toFixed(2)}) contrast(${(adj.contrast * im.contrast).toFixed(2)}) saturate(${(adj.saturation * im.saturation).toFixed(2)}) blur(${(im.blur * 18).toFixed(1)}px)`,
      };
    }
    return {
      background: fallbackBackgroundCss(config),
      filter: `brightness(${adj.brightness}) contrast(${adj.contrast}) saturate(${adj.saturation})`,
    };
  }, [bg, config, wallpaper]);

  const onPickFile = (file: File | null) => {
    if (!file) return;
    clearWallpaperError();
    void uploadWallpaper(file);
  };

  const updateStop = (index: number, patch: Partial<{ color: string; position: number }>) => {
    setGradient({ stops: bg.gradient.stops.map((s, i) => (i === index ? { ...s, ...patch } : s)) });
  };

  const addStop = () => {
    const stops = bg.gradient.stops;
    if (stops.length >= 4) return;
    const sorted = [...stops].sort((a, b) => a.position - b.position);
    let bestGap = -1;
    let insertAt = { color: "#ffffff", position: 50 };
    for (let i = 0; i < sorted.length - 1; i++) {
      const gap = sorted[i + 1].position - sorted[i].position;
      if (gap > bestGap) {
        bestGap = gap;
        const a = hexToRgb(sorted[i].color);
        const b = hexToRgb(sorted[i + 1].color);
        insertAt = {
          color: rgbToHex([Math.round((a[0] + b[0]) / 2), Math.round((a[1] + b[1]) / 2), Math.round((a[2] + b[2]) / 2)]),
          position: Math.round((sorted[i].position + sorted[i + 1].position) / 2),
        };
      }
    }
    setGradient({ stops: [...sorted, insertAt].sort((a, b) => a.position - b.position) });
  };

  const removeStop = (index: number) => {
    if (bg.gradient.stops.length <= 2) return;
    setGradient({ stops: bg.gradient.stops.filter((_, i) => i !== index) });
  };

  const saveAccent = (accent: string | null) => {
    void updatePrefs({ personalization: { ...person, accent } } as never).catch(() => undefined);
  };
  const saveDensity = (density: "comfortable" | "compact") => {
    void updatePrefs({ personalization: { ...person, density } } as never).catch(() => undefined);
  };
  const saveAnimation = (animation: "full" | "subtle" | "off") => {
    void updatePrefs({ personalization: { ...person, animation } } as never).catch(() => undefined);
  };
  const saveMode = (mode: "research" | "trading") => {
    if (prefs.mode === mode) return;
    void updatePrefs({ mode } as never).catch(() => undefined);
  };

  const onSavePreset = () => {
    const name = presetName.trim();
    if (!name) return;
    if (env.saved.length >= 16) {
      setSaveNote("You already have 16 saved environments. Delete one to add another.");
      return;
    }
    savePreset(name, presetWorkspace || null);
    setPresetName("");
    setSaveNote(`Saved “${name}”${presetWorkspace ? " and linked it to the workspace" : ""}.`);
    window.setTimeout(() => setSaveNote(null), 3500);
  };

  const engineLabel =
    engineMode === "webgl"
      ? `Shader glass active · WebGL2${lowQuality ? " · lite quality" : ""}`
      : engineMode === "css"
        ? "CSS glass fallback · WebGL2 unavailable"
        : engineMode === "art"
          ? "Painted scene active · art image with CSS glass"
          : "Starting renderer…";

  return (
    <div className="space-y-5">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <Link href="/settings" className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-muted transition-colors hover:text-ink">
            <ArrowLeft size={13} /> Settings
          </Link>
          <p className="kicker mt-2 flex items-center gap-1.5"><Palette size={11} /> Environment studio</p>
          <h1 className="ed-title mt-1.5 text-[1.65rem] md:text-[2rem]">Your environment, engineered.</h1>
          <p className="mt-2 max-w-2xl text-[12.5px] leading-relaxed text-muted">
            Choose a background, tune the Liquid Glass material and adjust the interface. Every change applies live, saves to your profile and follows you across devices.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-medium",
              engineMode === "webgl" && lowQuality
                ? "border-up/40 bg-up/10 text-up"
                : engineMode === "webgl" || engineMode === "art"
                  ? "border-up/40 bg-up/10 text-up"
                  : engineMode === "css"
                    ? "border-warn/40 bg-warn/10 text-warn"
                    : "border-line text-muted",
            )}
            title="Which glass renderer this browser uses"
          >
            <Sparkles size={12} /> {engineLabel}
          </span>
          <button type="button" onClick={resetEnvironment} className="lg-pill-btn">
            <RotateCcw size={13} /> Reset to defaults
          </button>
        </div>
      </header>

      {/* Preset environments */}
      <section>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <p className="kicker">Preset environments</p>
            <p className="mt-0.5 text-[12px] text-muted">Each preset changes background, glass material, accent and lighting together.</p>
          </div>
          {config.preset === "custom" && <span className="chip">Custom · edited by you</span>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {ENVIRONMENT_PRESETS.map((p) => {
            const active = config.preset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p.id)}
                aria-pressed={active}
                className={cn(
                  "group relative overflow-hidden rounded-[20px] border p-3 text-left transition-all duration-300",
                  active ? "border-accent/70 bg-accent/[0.06] shadow-lift" : "border-line/70 bg-surface/40 hover:border-accent/40 hover:bg-surface-2/40",
                )}
              >
                <div
                  className="relative h-[96px] overflow-hidden rounded-[14px]"
                  style={{ background: `linear-gradient(135deg, ${p.swatches[0]} 0%, ${p.swatches[1]} 58%, ${p.swatches[2]} 130%)` }}
                >
                  <div className="absolute inset-x-0 top-0 h-3.5" style={{ background: rgba(p.swatches[0], 0.62) }} />
                  <div className="lg-sample absolute left-3 top-5 h-9 w-[54%]" style={sampleVars(p.config.glass, p.config.appearance)} />
                  <div className="lg-sample absolute bottom-3 right-3 h-6 w-[36%]" style={sampleVars(p.config.glass, p.config.appearance)} />
                  <div
                    className="absolute bottom-3 left-3 h-2.5 w-8 rounded-full"
                    style={{ background: p.accent || "#8ea9ff", boxShadow: `0 0 14px ${rgba(p.accent || "#8ea9ff", 0.6)}` }}
                  />
                  {active && (
                    <span className="absolute right-2 top-2 grid h-5 w-5 place-items-center rounded-full bg-accent text-canvas">
                      <Check size={12} />
                    </span>
                  )}
                </div>
                <div className="mt-2.5 flex items-baseline justify-between gap-2">
                  <p className="text-[13px] font-semibold text-ink">{p.name}</p>
                  <span className="text-[9.5px] font-semibold uppercase tracking-[0.16em] text-muted">{p.mode === "research" ? "Light" : "Dark"}</span>
                </div>
                <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-muted">{p.blurb}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Tab controls + live preview */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {TABS.map((t) => (
              <button key={t.id} type="button" data-active={tab === t.id} onClick={() => setTab(t.id)} className="lg-pill-btn">
                {t.id === "background" ? <ImageIcon size={13} /> : t.id === "glass" ? <Sparkles size={13} /> : <Palette size={13} />}
                {t.label}
              </button>
            ))}
          </div>

          {tab === "background" && (
            <>
              <PanelCard
                icon={<ImageIcon size={15} className="text-accent" />}
                title="Background type"
                hint="Pick the kind of environment behind your workspace. The renderer crossfades every change."
              >
                <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
                  {BG_TYPES.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => chooseBgType(t.id)}
                      data-active={bg.type === t.id}
                      className={cn(
                        "rounded-xl border px-3 py-2.5 text-left transition-colors",
                        bg.type === t.id ? "border-accent/60 bg-accent/[0.08]" : "border-line/70 hover:border-accent/35 hover:bg-surface-2/40",
                      )}
                    >
                      <p className="text-[12px] font-semibold text-ink">{t.label}</p>
                      <p className="mt-0.5 text-[10.5px] leading-snug text-muted">{t.hint}</p>
                    </button>
                  ))}
                </div>
              </PanelCard>

              {bg.type === "art" && (
                <PanelCard icon={<ImageIcon size={15} className="text-accent" />} title="Painted scene" hint="The Meridian Tide — a brass armillary sphere in impasto paint. The art is a static image, so it costs no GPU work.">
                  <div className="grid gap-2 sm:grid-cols-2">
                    {ARTWORKS.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => setArt(a.id)}
                        data-active={bg.art.artwork === a.id}
                        className={cn(
                          "flex items-center gap-3 rounded-2xl border p-3 text-left transition-colors",
                          bg.art.artwork === a.id ? "border-accent/60 bg-accent/[0.08]" : "border-line/70 hover:border-accent/35 hover:bg-surface-2/40",
                        )}
                      >
                        <span
                          className="h-14 w-20 shrink-0 overflow-hidden rounded-xl border border-line/60 bg-cover"
                          style={{ backgroundImage: `url(/art/tide-${a.id === "tide_light" ? "light" : "night"}-800.webp)`, backgroundPosition: "72% 50%" }}
                          aria-hidden="true"
                        />
                        <span className="min-w-0">
                          <span className="block text-[13px] font-semibold text-ink">{a.name}</span>
                          <span className="mt-0.5 block text-[12px] leading-snug text-muted">{a.blurb}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </PanelCard>
              )}

              {bg.type === "solid" && (
                <PanelCard icon={<Layers size={15} className="text-accent" />} title="Solid colour" hint="A single calm colour. Glass reflections still respond to your pointer.">
                  <div className="flex flex-wrap gap-2">
                    {SOLID_COLORS.map((c) => (
                      <button
                        key={c.color}
                        type="button"
                        onClick={() => setBg({ color: c.color })}
                        title={c.name}
                        aria-label={`${c.name} background`}
                        aria-pressed={bg.color.toLowerCase() === c.color.toLowerCase()}
                        className={cn(
                          "flex items-center gap-2 rounded-full border py-1 pl-1 pr-2.5 text-[11.5px] transition-colors",
                          bg.color.toLowerCase() === c.color.toLowerCase() ? "border-accent/70 bg-accent/10 text-ink" : "border-line/70 text-muted hover:text-ink",
                        )}
                      >
                        <span className="h-5 w-5 rounded-full border border-white/20" style={{ background: c.color }} />
                        {c.name}
                      </button>
                    ))}
                  </div>
                  <div className="mt-4">
                    <ColorControl label="Custom colour" value={bg.color} onChange={(hex) => setBg({ color: hex })} />
                  </div>
                </PanelCard>
              )}

              {bg.type === "gradient" && (
                <PanelCard icon={<Layers size={15} className="text-accent" />} title="Gradient" hint="Blend up to four colour stops. Linear gradients follow the angle; radial gradients glow from the centre.">
                  <div className="flex flex-wrap gap-1.5">
                    {GRADIENT_PRESETS.map((g) => (
                      <button
                        key={g.name}
                        type="button"
                        onClick={() => setGradient({ kind: g.kind, angle: g.angle, stops: g.stops.map((s) => ({ ...s })) })}
                        className="lg-pill-btn"
                        title={`${g.name} gradient preset`}
                      >
                        <span
                          className="h-3.5 w-3.5 rounded-full border border-white/25"
                          style={{
                            background:
                              g.kind === "radial"
                                ? `radial-gradient(circle at 35% 35%, ${g.stops[0].color}, ${g.stops[g.stops.length - 1].color})`
                                : `linear-gradient(${g.angle}deg, ${g.stops[0].color}, ${g.stops[g.stops.length - 1].color})`,
                          }}
                        />
                        {g.name}
                      </button>
                    ))}
                  </div>

                  <div className="mt-4 grid gap-4 md:grid-cols-2">
                    <div>
                      <span className="label">Gradient shape</span>
                      <PillGroup
                        ariaLabel="Gradient shape"
                        value={bg.gradient.kind}
                        onChange={(v) => setGradient({ kind: v })}
                        options={[
                          { value: "linear", label: "Linear" },
                          { value: "radial", label: "Radial" },
                        ]}
                      />
                    </div>
                    <RangeControl
                      label="Angle"
                      value={bg.gradient.angle}
                      min={0}
                      max={360}
                      step={1}
                      onChange={(v) => setGradient({ angle: v })}
                      format={(v) => `${Math.round(v)}°`}
                    />
                  </div>

                  <div className="mt-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="label">Colour stops</span>
                      <button type="button" onClick={addStop} disabled={bg.gradient.stops.length >= 4} className="lg-pill-btn disabled:opacity-40">
                        <Plus size={12} /> Add stop
                      </button>
                    </div>
                    {bg.gradient.stops.map((stop, i) => (
                      <div key={i} className="flex flex-wrap items-center gap-3 rounded-xl border border-line/60 bg-surface/35 px-3 py-2">
                        <div className="lg-swatch-input" style={{ backgroundColor: stop.color }}>
                          <input
                            type="color"
                            value={stop.color}
                            aria-label={`Stop ${i + 1} colour`}
                            onChange={(e) => updateStop(i, { color: e.target.value })}
                          />
                        </div>
                        <div className="min-w-[140px] flex-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-muted">Stop {i + 1}</span>
                            <span className="num text-muted">{Math.round(stop.position)}%</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            step={1}
                            value={stop.position}
                            aria-label={`Stop ${i + 1} position`}
                            onChange={(e) => updateStop(i, { position: Number(e.target.value) })}
                            className="lg-studio-slider mt-1.5"
                            style={{ ["--fill" as string]: `${stop.position}%` } as React.CSSProperties}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => removeStop(i)}
                          disabled={bg.gradient.stops.length <= 2}
                          className="btn-ghost rounded-full p-1.5 disabled:opacity-30"
                          aria-label={`Remove stop ${i + 1}`}
                          title="Remove stop"
                        >
                          <X size={13} />
                        </button>
                      </div>
                    ))}
                  </div>
                </PanelCard>
              )}

              {bg.type === "image" && (
                <PanelCard
                  icon={<ImageIcon size={15} className="text-accent" />}
                  title="Wallpaper"
                  hint="Upload a JPG, PNG or WebP image up to 15 MB. Avel resizes it for fast loading and stores it on your profile."
                >
                  {wallpaper ? (
                    <div className="flex flex-wrap items-center gap-3">
                      <div
                        className="h-20 w-32 shrink-0 rounded-xl border border-line/70 bg-surface-2 bg-cover bg-center"
                        style={{ backgroundImage: `url(${wallpaper})` }}
                        role="img"
                        aria-label="Current wallpaper"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={() => fileRef.current?.click()} disabled={wallpaperBusy} className="lg-pill-btn">
                          <Upload size={13} /> {wallpaperBusy ? "Uploading…" : "Change image"}
                        </button>
                        <button type="button" onClick={() => void removeWallpaper()} disabled={wallpaperBusy} className="lg-pill-btn">
                          <Trash2 size={13} /> Remove wallpaper
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileRef.current?.click()}
                      disabled={wallpaperBusy}
                      className="flex w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-line/80 bg-surface/30 px-4 py-8 text-center transition-colors hover:border-accent/50 hover:bg-accent/[0.04]"
                    >
                      <span className="grid h-10 w-10 place-items-center rounded-full bg-accent/15 text-accent"><Upload size={17} /></span>
                      <span className="text-[12.5px] font-semibold text-ink">{wallpaperBusy ? "Uploading and preparing…" : "Upload a wallpaper"}</span>
                      <span className="text-[11px] text-muted">JPG, PNG or WebP · up to 15 MB · stored on your profile</span>
                    </button>
                  )}
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    aria-label="Upload wallpaper image"
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      e.currentTarget.value = "";
                      onPickFile(f);
                    }}
                  />
                  {wallpaperError && (
                    <p className="mt-3 rounded-xl border border-down/40 bg-down/10 px-3 py-2 text-[11.5px] text-down" role="alert">{wallpaperError}</p>
                  )}
                  {!wallpaper && bg.type === "image" && (
                    <p className="mt-3 text-[11.5px] text-muted">No wallpaper yet. Until you upload one, the base colour and gradient fallback stay visible.</p>
                  )}
                  <div className="mt-5 grid gap-4 md:grid-cols-2">
                    <div>
                      <span className="label">Fit</span>
                      <PillGroup
                        ariaLabel="Wallpaper fit"
                        value={bg.image.fit}
                        onChange={(v) => setImage({ fit: v })}
                        options={[
                          { value: "cover", label: "Cover" },
                          { value: "contain", label: "Contain" },
                        ]}
                      />
                    </div>
                    <ColorControl label="Overlay colour" value={bg.image.overlay} onChange={(hex) => setImage({ overlay: hex })} />
                    <RangeControl label="Position X" value={bg.image.positionX} min={0} max={100} step={1} onChange={(v) => setImage({ positionX: v })} format={(v) => `${Math.round(v)}%`} />
                    <RangeControl label="Position Y" value={bg.image.positionY} min={0} max={100} step={1} onChange={(v) => setImage({ positionY: v })} format={(v) => `${Math.round(v)}%`} />
                    <RangeControl label="Scale" value={bg.image.scale} min={0.5} max={3} step={0.05} onChange={(v) => setImage({ scale: v })} format={x2} />
                    <RangeControl label="Image blur" value={bg.image.blur} onChange={(v) => setImage({ blur: v })} />
                    <RangeControl label="Brightness" value={bg.image.brightness} min={0.2} max={2} step={0.02} onChange={(v) => setImage({ brightness: v })} format={x2} />
                    <RangeControl label="Contrast" value={bg.image.contrast} min={0.2} max={2} step={0.02} onChange={(v) => setImage({ contrast: v })} format={x2} />
                    <RangeControl label="Saturation" value={bg.image.saturation} min={0} max={2.5} step={0.02} onChange={(v) => setImage({ saturation: v })} format={x2} />
                    <RangeControl label="Opacity" value={bg.image.opacity} onChange={(v) => setImage({ opacity: v })} />
                    <RangeControl label="Overlay strength" value={bg.image.overlayOpacity} onChange={(v) => setImage({ overlayOpacity: v })} />
                  </div>
                </PanelCard>
              )}

              {bg.type === "animated" && (
                <PanelCard icon={<Wand2 size={15} className="text-accent" />} title="Animated environment" hint="Slow, professional ambient light. Motion stops when Reduce motion or Animation off is active.">
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {ANIMATED_OPTIONS.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => setAnimated({ kind: o.id as AnimatedKind, palette: o.palette })}
                        className={cn(
                          "rounded-xl border px-3 py-2.5 text-left transition-colors",
                          bg.animated.kind === o.id ? "border-accent/60 bg-accent/[0.08]" : "border-line/70 hover:border-accent/35 hover:bg-surface-2/40",
                        )}
                      >
                        <p className="text-[12px] font-semibold text-ink">{o.name}</p>
                        <p className="mt-0.5 text-[10.5px] leading-snug text-muted">{o.blurb}</p>
                      </button>
                    ))}
                  </div>
                  <div className="mt-4">
                    <span className="label">Palette</span>
                    <div className="flex flex-wrap gap-1.5">
                      {(Object.keys(PALETTES) as PaletteId[]).map((pid) => (
                        <button key={pid} type="button" data-active={bg.animated.palette === pid} onClick={() => setAnimated({ palette: pid })} className="lg-pill-btn">
                          <span className="flex -space-x-1">
                            {PALETTES[pid].colors.map((c) => (
                              <span key={c} className="h-3 w-3 rounded-full border border-white/30" style={{ background: c }} />
                            ))}
                          </span>
                          {PALETTES[pid].name}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="mt-4 grid gap-4 md:grid-cols-2">
                    <RangeControl label="Intensity" value={bg.animated.intensity} onChange={(v) => setAnimated({ intensity: v })} />
                    <RangeControl label="Speed" value={bg.animated.speed} onChange={(v) => setAnimated({ speed: v })} />
                  </div>
                  <div className="mt-4">
                    <ColorControl label="Base colour" value={bg.color} onChange={(hex) => setBg({ color: hex })} />
                  </div>
                </PanelCard>
              )}

              {bg.type === "scene" && (
                <PanelCard icon={<Sparkles size={15} className="text-accent" />} title="Cinematic 3D scenes" hint="Procedural shader environments with depth and parallax. They render live and pause when the tab is hidden.">
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {SCENE_OPTIONS.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() =>
                          updateConfig((c) => ({
                            ...c,
                            background: { ...c.background, color: o.color, scene: { ...c.background.scene, kind: o.id as SceneKind, palette: o.palette } },
                          }))
                        }
                        className={cn(
                          "rounded-xl border px-3 py-2.5 text-left transition-colors",
                          bg.scene.kind === o.id ? "border-accent/60 bg-accent/[0.08]" : "border-line/70 hover:border-accent/35 hover:bg-surface-2/40",
                        )}
                      >
                        <p className="text-[12px] font-semibold text-ink">{o.name}</p>
                        <p className="mt-0.5 text-[10.5px] leading-snug text-muted">{o.blurb}</p>
                      </button>
                    ))}
                  </div>
                  <div className="mt-4">
                    <span className="label">Palette</span>
                    <div className="flex flex-wrap gap-1.5">
                      {(Object.keys(PALETTES) as PaletteId[]).map((pid) => (
                        <button key={pid} type="button" data-active={bg.scene.palette === pid} onClick={() => setScene({ palette: pid })} className="lg-pill-btn">
                          <span className="flex -space-x-1">
                            {PALETTES[pid].colors.map((c) => (
                              <span key={c} className="h-3 w-3 rounded-full border border-white/30" style={{ background: c }} />
                            ))}
                          </span>
                          {PALETTES[pid].name}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="mt-4 grid gap-4 md:grid-cols-2">
                    <RangeControl label="Intensity" value={bg.scene.intensity} onChange={(v) => setScene({ intensity: v })} />
                    <RangeControl label="Speed" value={bg.scene.speed} onChange={(v) => setScene({ speed: v })} />
                  </div>
                  <div className="mt-4">
                    <ColorControl label="Deep base colour" value={bg.color} onChange={(hex) => setBg({ color: hex })} />
                  </div>
                </PanelCard>
              )}

              {bg.type !== "art" && (
              <PanelCard icon={<Layers size={15} className="text-accent" />} title="Background adjustments" hint="Global finishing controls applied after the background is drawn.">
                <div className="grid gap-4 md:grid-cols-2">
                  <RangeControl label="Brightness" value={bg.adjust.brightness} min={0.3} max={1.8} step={0.02} onChange={(v) => setAdjust({ brightness: v })} format={x2} />
                  <RangeControl label="Contrast" value={bg.adjust.contrast} min={0.3} max={1.8} step={0.02} onChange={(v) => setAdjust({ contrast: v })} format={x2} />
                  <RangeControl label="Saturation" value={bg.adjust.saturation} min={0} max={2} step={0.02} onChange={(v) => setAdjust({ saturation: v })} format={x2} />
                  <RangeControl label="Blur" value={bg.adjust.blur} onChange={(v) => setAdjust({ blur: v })} hint="Softens the whole environment behind the glass." />
                  <RangeControl label="Vignette" value={bg.adjust.vignette} onChange={(v) => setAdjust({ vignette: v })} />
                  <RangeControl label="Grain" value={bg.adjust.grain} min={0} max={0.4} step={0.01} onChange={(v) => setAdjust({ grain: v })} format={pct} />
                </div>
              </PanelCard>
              )}
            </>
          )}

          {tab === "glass" && (
            <>
              <PanelCard
                icon={<Sparkles size={15} className="text-accent" />}
                title="Glass materials"
                hint="Seven optical materials. Cards use the shader renderer; floating controls use real backdrop blur with the same material. Editing a value creates a custom material."
                right={glass.material === "custom" ? <span className="chip">Custom material</span> : undefined}
              >
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {GLASS_MATERIALS.map((m) => {
                    const active = glass.material === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setGlassMaterial(m.id as GlassMaterialId)}
                        aria-pressed={active}
                        className={cn(
                          "flex items-center gap-3 rounded-2xl border p-2.5 text-left transition-all",
                          active ? "border-accent/65 bg-accent/[0.07] shadow-lift" : "border-line/70 hover:border-accent/40 hover:bg-surface-2/40",
                        )}
                      >
                        <div
                          className="relative h-[62px] w-[92px] shrink-0 overflow-hidden rounded-xl"
                          style={{ background: "linear-gradient(135deg, #060b18 0%, #16305e 38%, #7b8fb8 72%, #efe3cf 100%)" }}
                        >
                          <span className="absolute left-2 top-2 h-2 w-2 rounded-full bg-white/90" />
                          <span className="absolute bottom-2 right-2 h-4 w-10 rounded-full border border-white/50 bg-white/25" />
                          <div className="lg-sample absolute inset-x-2 bottom-2 top-2.5" style={sampleVars(materialValues(m.id))} />
                        </div>
                        <div className="min-w-0">
                          <p className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink">
                            {m.name}
                            {active && <Check size={12} className="text-accent" />}
                          </p>
                          <p className="mt-0.5 text-[10.5px] leading-snug text-muted">{m.blurb}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </PanelCard>

              <PanelCard icon={<Wand2 size={15} className="text-accent" />} title="Material properties" hint="These values drive both the WebGL pane shader and the CSS glass surfaces.">
                <div className="grid gap-4 md:grid-cols-2">
                  <RangeControl label="Transparency" value={1 - glass.transparency} onChange={(v) => setGlass({ transparency: 1 - v, material: "custom" })} hint="Higher means more of the background shows through." />
                  <RangeControl label="Refraction" value={glass.refraction} onChange={(v) => setGlass({ refraction: v, material: "custom" })} hint="How strongly edges bend the background like a lens." />
                  <RangeControl label="Blur" value={glass.blur} onChange={(v) => setGlass({ blur: v, material: "custom" })} hint="Diffusion of the background seen through the glass." />
                  <RangeControl label="Reflection" value={glass.reflection} onChange={(v) => setGlass({ reflection: v, material: "custom" })} hint="Strength of highlights and pointer light." />
                  <RangeControl label="Edge highlights" value={glass.edge} onChange={(v) => setGlass({ edge: v, material: "custom" })} hint="Brightness of the illuminated rim." />
                  <RangeControl label="Thickness" value={glass.thickness} onChange={(v) => setGlass({ thickness: v, material: "custom" })} hint="Adds a deeper lens zone and edge shading." />
                  <RangeControl label="Liquid motion" value={glass.animation} onChange={(v) => setGlass({ animation: v, material: "custom" })} hint="Speed of the slow surface movement. Off when motion is reduced." />
                  <RangeControl label="Tint strength" value={glass.tintStrength} onChange={(v) => setGlass({ tintStrength: v, material: "custom" })} />
                </div>
                <div className="mt-4">
                  <ColorControl label="Glass tint" value={glass.tint} onChange={(hex) => setGlass({ tint: hex, material: "custom" })} />
                  <p className="mt-1.5 text-[10.5px] leading-snug text-muted">Dark tints give optical depth on dark scenes. Light tints give pearl and crystal surfaces on light scenes.</p>
                </div>
              </PanelCard>
            </>
          )}

          {tab === "interface" && (
            <>
              <PanelCard icon={<Palette size={15} className="text-accent" />} title="Theme & accent" hint="Light mode uses the Research palette. Dark mode uses Trading or AI depending on your last choice.">
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={() => saveMode("research")} data-active={isLight} className="lg-pill-btn">
                    <Sun size={13} /> Light
                  </button>
                  <button type="button" onClick={() => saveMode("trading")} data-active={!isLight} className="lg-pill-btn">
                    <Moon size={13} /> Dark
                  </button>
                </div>
                <div className="mt-4">
                  <span className="label">Accent colour</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => saveAccent(null)}
                      data-active={!person.accent}
                      className="lg-pill-btn"
                      title="Use each mode's own accent"
                    >
                      Mode default
                    </button>
                    {ACCENT_SWATCHES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => saveAccent(c)}
                        aria-label={`Accent ${c}`}
                        aria-pressed={person.accent?.toLowerCase() === c.toLowerCase()}
                        className={cn(
                          "grid h-8 w-8 place-items-center rounded-full border transition-transform hover:scale-105",
                          person.accent?.toLowerCase() === c.toLowerCase() ? "border-white/80 ring-2 ring-accent/60" : "border-white/20",
                        )}
                        style={{ background: c }}
                      >
                        {person.accent?.toLowerCase() === c.toLowerCase() && <Check size={14} className="text-canvas" />}
                      </button>
                    ))}
                    <div className="lg-swatch-input ml-1" style={{ backgroundColor: person.accent || "#8EA9FF" }} title="Custom accent">
                      <input
                        type="color"
                        value={person.accent || "#8EA9FF"}
                        aria-label="Custom accent colour"
                        onChange={(e) => saveAccent(e.target.value.toUpperCase())}
                      />
                    </div>
                  </div>
                </div>
              </PanelCard>

              <PanelCard icon={<Layers size={15} className="text-accent" />} title="Surface & interface" hint="Control how present the interface feels over the environment.">
                <div className="grid gap-4 md:grid-cols-2">
                  <RangeControl label="Surface intensity" value={app.surface} onChange={(v) => setAppearance({ surface: v })} hint="Low: airy glass panels. High: solid readable panels." />
                  <RangeControl label="Interface contrast" value={app.contrast} onChange={(v) => setAppearance({ contrast: v })} hint="Strengthens secondary text and separators." />
                  <RangeControl label="Border visibility" value={app.borders} onChange={(v) => setAppearance({ borders: v })} hint="Subtle at low values, crisp at high values." />
                  <RangeControl label="Shadow intensity" value={app.shadows} onChange={(v) => setAppearance({ shadows: v })} hint="Depth of panel and window shadows." />
                </div>
                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  <div>
                    <span className="label">Visual density</span>
                    <PillGroup
                      ariaLabel="Visual density"
                      value={person.density}
                      onChange={saveDensity}
                      options={[
                        { value: "comfortable", label: "Comfortable", title: "Roomier text and table rows" },
                        { value: "compact", label: "Compact", title: "Tighter tables and body text" },
                      ]}
                    />
                  </div>
                  <div>
                    <span className="label">Animation intensity</span>
                    <PillGroup
                      ariaLabel="Animation intensity"
                      value={person.animation}
                      onChange={saveAnimation}
                      options={[
                        { value: "full", label: "Full" },
                        { value: "subtle", label: "Subtle" },
                        { value: "off", label: "Off", title: "Stops glass and background motion" },
                      ]}
                    />
                  </div>
                </div>
                <p className="mt-4 text-[11px] leading-relaxed text-muted">
                  System reduced-motion settings always pause background and glass motion. High-contrast text and data colours stay readable with every material.
                </p>
              </PanelCard>
            </>
          )}
        </div>

        {/* Live preview column */}
        <aside className="min-w-0 space-y-4">
          <div className="card overflow-hidden p-0">
            <div className="flex items-center justify-between gap-2 px-4 pb-3 pt-4">
              <div>
                <p className="kicker">Live preview</p>
                <p className="mt-0.5 text-[12px] font-semibold text-ink">{ENVIRONMENT_PRESETS.find((p) => p.id === config.preset)?.name || "Custom"} · {BG_TYPE_LABEL[bg.type]} · {GLASS_MATERIALS.find((m) => m.id === glass.material)?.name || "Custom glass"}</p>
              </div>
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-line/70 bg-surface/60 text-accent"><Sparkles size={14} /></span>
            </div>
            <div className="relative h-[230px] overflow-hidden border-y border-line/60">
              <div className="absolute inset-0" style={previewStyle} />
              <div className="absolute inset-x-4 bottom-4 top-4 overflow-hidden rounded-2xl" style={{ ...currentGlassVars, background: "transparent" }}>
                <div className="lg-sample absolute inset-x-0 top-0 bottom-14 p-3.5" style={{ ...currentGlassVars, position: "absolute" }}>
                  <p className="text-[9px] font-bold uppercase tracking-[0.16em] text-ink/70">Workspace</p>
                  <p className="mt-1 font-display text-[17px] leading-tight text-ink">Portfolio value</p>
                  <p className="mt-0.5 text-[11px] text-ink/70">$128,406.20 <span className="text-up">+1.84%</span></p>
                </div>
                <div className="absolute bottom-0 left-0 h-10 w-[58%] pt-2">
                  <div className="lg-sample grid h-full place-items-center px-3 text-[10.5px] font-semibold text-ink" style={{ ...currentGlassVars }}>Floating control</div>
                </div>
                <div className="absolute bottom-0 right-0 h-10 w-[34%] pt-2">
                  <div className="lg-sample grid h-full place-items-center px-3 text-[10px] font-semibold text-ink" style={{ ...currentGlassVars }}>Glass pill</div>
                </div>
              </div>
            </div>
            <div className="space-y-1.5 px-4 py-3 text-[11px] leading-relaxed text-muted">
              <p><span className="text-ink/80">Cards:</span> {engineMode === "webgl" ? "refraction, blur, tint and rim light rendered by the glass shader." : "material CSS glass with backdrop blur (fallback)."}</p>
              <p><span className="text-ink/80">Chrome:</span> navigation, modals and trays use the same material with real backdrop blur.</p>
              <p className="text-[10.5px]">Move your pointer over the page to steer the light across the glass.</p>
            </div>
          </div>

          <div className="card p-4">
            <p className="kicker">Saved environments</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
              Save the current background, glass material, theme and accent as a named setup. Link a setup to a workspace and Avel applies it when you switch there.
            </p>
            <div className="mt-3 space-y-2">
              <label className="sr-only" htmlFor="env-preset-name">Environment name</label>
              <input
                id="env-preset-name"
                className="input h-9 w-full text-[12.5px]"
                placeholder="Name, e.g. Trading Setup"
                maxLength={48}
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    onSavePreset();
                  }
                }}
              />
              <label className="sr-only" htmlFor="env-preset-ws">Workspace link</label>
              <select
                id="env-preset-ws"
                className="select h-9 w-full text-[12.5px]"
                value={presetWorkspace}
                onChange={(e) => setPresetWorkspace(e.target.value)}
              >
                <option value="">No workspace link</option>
                {workspaces.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
              <button type="button" onClick={onSavePreset} disabled={!presetName.trim() || env.saved.length >= 16} className="btn btn-sm w-full">
                <Save size={13} /> Save current environment
              </button>
              {saveNote && <p className="text-[11px] text-up" role="status">{saveNote}</p>}
              {env.saved.length >= 16 && <p className="text-[11px] text-warn">Limit reached (16 saved environments). Delete one to save another.</p>}
            </div>
          </div>
        </aside>
      </div>

      {/* Saved list */}
      <PanelCard
        icon={<Save size={15} className="text-accent" />}
        title="Saved environments & workspaces"
        hint="Apply, rename, duplicate or delete your setups. A workspace link applies the environment automatically when you switch to that workspace."
        right={<span className="chip">{env.saved.length} / 16</span>}
      >
        {env.saved.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line/70 bg-surface/30 px-4 py-8 text-center">
            <p className="text-[12.5px] font-semibold text-ink">No saved environments yet</p>
            <p className="mx-auto mt-1 max-w-md text-[11.5px] leading-relaxed text-muted">
              Try a preset, tune it, then save it above as “Trading Setup”, “Research Desk” or “Personal”. Examples: dark background with smoked glass and compact density, or a midnight gradient with frosted glass and a roomier layout.
            </p>
          </div>
        ) : (
          <ul className="grid gap-2.5 md:grid-cols-2">
            {env.saved.map((s) => {
              const active = JSON.stringify(s.config) === JSON.stringify(config);
              const linked = workspaces.find((w) => w.id === s.workspaceId);
              const editing = editingId === s.id;
              return (
                <li key={s.id} className={cn("rounded-2xl border p-3 transition-colors", active ? "border-accent/60 bg-accent/[0.05]" : "border-line/70 bg-surface/30")}>
                  <div className="flex items-start gap-3">
                    <div
                      className="relative h-12 w-16 shrink-0 overflow-hidden rounded-lg border border-white/10"
                      style={{ background: `linear-gradient(135deg, ${s.config.background.color}, ${s.config.glass.tint})` }}
                    >
                      <div className="lg-sample absolute inset-1.5" style={sampleVars(s.config.glass, s.config.appearance)} />
                    </div>
                    <div className="min-w-0 flex-1">
                      {editing ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            className="input h-8 min-w-0 flex-1 text-[12.5px]"
                            value={editName}
                            maxLength={48}
                            autoFocus
                            aria-label="Rename environment"
                            onChange={(e) => setEditName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                renameSaved(s.id, editName);
                                setEditingId(null);
                              }
                              if (e.key === "Escape") setEditingId(null);
                            }}
                          />
                          <button
                            type="button"
                            className="btn-ghost rounded-full p-1.5"
                            aria-label="Confirm rename"
                            onClick={() => {
                              renameSaved(s.id, editName);
                              setEditingId(null);
                            }}
                          >
                            <Check size={13} />
                          </button>
                          <button type="button" className="btn-ghost rounded-full p-1.5" aria-label="Cancel rename" onClick={() => setEditingId(null)}>
                            <X size={13} />
                          </button>
                        </div>
                      ) : (
                        <p className="truncate text-[12.5px] font-semibold text-ink">{s.name}</p>
                      )}
                      <p className="mt-0.5 truncate text-[10.5px] text-muted">
                        {ENVIRONMENT_PRESETS.find((p) => p.id === s.config.preset)?.name || "Custom"} · {BG_TYPE_LABEL[s.config.background.type]} · {GLASS_MATERIALS.find((m) => m.id === s.config.glass.material)?.name || "Custom glass"} · {s.mode === "research" ? "Light" : "Dark"}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <button type="button" onClick={() => applySaved(s.id)} className="lg-pill-btn" data-active={active}>
                          {active ? "In use" : "Apply"}
                        </button>
                        <select
                          className="select h-7 rounded-full px-2.5 text-[11px]"
                          aria-label={`Workspace link for ${s.name}`}
                          value={s.workspaceId || ""}
                          onChange={(e) => linkSavedToWorkspace(s.id, e.target.value || null)}
                          title="Apply this environment when switching to a workspace"
                        >
                          <option value="">No workspace link</option>
                          {workspaces.map((w) => (
                            <option key={w.id} value={w.id}>
                              Link: {w.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col gap-1">
                      <button
                        type="button"
                        className="btn-ghost rounded-full p-1.5"
                        title="Rename"
                        aria-label={`Rename ${s.name}`}
                        onClick={() => {
                          setEditingId(s.id);
                          setEditName(s.name);
                        }}
                      >
                        <Pencil size={13} />
                      </button>
                      <button type="button" className="btn-ghost rounded-full p-1.5" title="Duplicate" aria-label={`Duplicate ${s.name}`} onClick={() => duplicateSaved(s.id)}>
                        <Copy size={13} />
                      </button>
                      <button type="button" className="btn-ghost rounded-full p-1.5 text-down hover:text-down" title="Delete" aria-label={`Delete ${s.name}`} onClick={() => deleteSaved(s.id)}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                  {linked && (
                    <p className="mt-2 inline-flex items-center gap-1 rounded-full border border-accent/35 bg-accent/10 px-2 py-0.5 text-[10px] font-medium text-accent">
                      <Sparkles size={10} /> Applies with {linked.name}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-3 text-[11px] leading-relaxed text-muted">
          Saved environments live in your profile preferences. Wallpapers are stored separately on your profile, so they work on every device you sign in to.
        </p>
      </PanelCard>
    </div>
  );
}
