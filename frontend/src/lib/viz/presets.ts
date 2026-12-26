/**
 * Visualization presets: lighting, materials, colour palettes, backgrounds and
 * quality levels. Shared by every 3D scene and the customisation panel.
 */
import type {
  VizBackgroundId,
  VizLightingId,
  VizMaterialId,
  VizPalette,
  VizPaletteId,
  VizPresetName,
  VizQuality,
  VizSettings,
} from "./types";

export const VIZ_PALETTES: Record<VizPaletteId, VizPalette> = {
  aurora: {
    id: "aurora", name: "Orbita",
    accent: "#8ea9ff", accent2: "#f6607c", cool: "#5b8cff",
    up: "#8ea9ff", down: "#f6607c", hot: "#ffb066", neutral: "#8c9ab8", ink: "#f2f5ff",
  },
  ember: {
    id: "ember", name: "Ember",
    accent: "#ff9a5e", accent2: "#ffd166", cool: "#7a8cff",
    up: "#8ea9ff", down: "#ff5c7c", hot: "#ff7a45", neutral: "#9aa6bd", ink: "#fff5ec",
  },
  emerald: {
    id: "emerald", name: "Tidal",
    accent: "#5ff0c0", accent2: "#8ea9ff", cool: "#4f8dff",
    up: "#7dffbe", down: "#ff5c8a", hot: "#ffb066", neutral: "#8fa6bd", ink: "#f0fbf7",
  },
  mono: {
    id: "mono", name: "Glacier",
    accent: "#e6efff", accent2: "#a9bcff", cool: "#8ea6d8",
    up: "#c9f3e2", down: "#ffb3c7", hot: "#ffe0c2", neutral: "#8b9bb4", ink: "#f7f9ff",
  },
};

export const VIZ_QUALITY: { id: VizQuality; name: string; hint: string; dpr: [number, number]; antialias: boolean; detail: number }[] = [
  { id: "high", name: "High", hint: "Sharpest render, more geometry and particles", dpr: [1, 2], antialias: true, detail: 1.5 },
  { id: "balanced", name: "Balanced", hint: "Good detail with smoother frame times", dpr: [1, 1.6], antialias: true, detail: 1 },
  { id: "performance", name: "Performance", hint: "Lower pixel density for slower devices", dpr: [0.75, 1.1], antialias: false, detail: 0.65 },
];

export const VIZ_LIGHTING: { id: VizLightingId; name: string; hint: string }[] = [
  { id: "cinematic", name: "Cinematic", hint: "Warm key light, cool rim, deep shadows" },
  { id: "studio", name: "Studio", hint: "Even neutral light for reading detail" },
  { id: "daylight", name: "Daylight", hint: "Bright, soft and low-contrast" },
  { id: "night", name: "Night", hint: "Dim ambient with strong atmospheric rim" },
];

export const VIZ_MATERIALS: { id: VizMaterialId; name: string; hint: string }[] = [
  { id: "brushed", name: "Brushed metal", hint: "Satin metallic surfaces with soft highlights" },
  { id: "graphite", name: "Graphite", hint: "Dark matte metal, low reflection" },
  { id: "glass", name: "Glass", hint: "Translucent, glossy surfaces" },
  { id: "matte", name: "Matte", hint: "Porcelain-like diffuse surfaces" },
];

export const VIZ_BACKGROUNDS: { id: VizBackgroundId; name: string; css: string }[] = [
  {
    id: "stage",
    name: "Obsidian orbital",
    css: "radial-gradient(125% 95% at 50% 4%, #101a34 0%, #070c1c 34%, #03050c 68%, #010205 100%)",
  },
  {
    id: "deep",
    name: "Obsidian",
    css: "radial-gradient(120% 100% at 50% 0%, #0a1028 0%, #04060f 50%, #010207 100%)",
  },
  {
    id: "indigo",
    name: "Violet void",
    css: "radial-gradient(120% 100% at 50% 0%, #1c1758 0%, #0c0a2a 46%, #03040c 100%)",
  },
];

export function backgroundCss(id: VizBackgroundId): string {
  return (VIZ_BACKGROUNDS.find((b) => b.id === id) ?? VIZ_BACKGROUNDS[0]).css;
}

export function qualitySpec(id: VizQuality) {
  return VIZ_QUALITY.find((q) => q.id === id) ?? VIZ_QUALITY[1];
}

/** Material parameters for meshPhysicalMaterial. Apply per mesh colour. */
export function materialProps(id: VizMaterialId): Record<string, unknown> {
  switch (id) {
    case "brushed":
      return { metalness: 0.55, roughness: 0.36, clearcoat: 0.25, clearcoatRoughness: 0.4 };
    case "graphite":
      return { metalness: 0.35, roughness: 0.62, clearcoat: 0.05 };
    case "glass":
      return { metalness: 0.08, roughness: 0.12, clearcoat: 0.9, clearcoatRoughness: 0.08, transparent: true, opacity: 0.62, envMapIntensity: 1.2 };
    case "matte":
    default:
      return { metalness: 0.06, roughness: 0.86, clearcoat: 0 };
  }
}

export const VIZ_PRESET_NAMES: { id: Exclude<VizPresetName, "custom">; name: string; hint: string }[] = [
  { id: "cinematic", name: "Cinematic", hint: "Default art direction: obsidian space, chrome and glass, Orbita neon palette" },
  { id: "ember", name: "Ember", hint: "Warm copper night look with denser particles" },
  { id: "studio", name: "Studio", hint: "Even light and glass surfaces for close inspection" },
  { id: "daylight", name: "Daylight", hint: "Bright, calm and still" },
  { id: "performance", name: "Performance", hint: "Lighter render for slower devices" },
  { id: "still", name: "Still", hint: "No automatic motion or rotation" },
];

export const VIZ_PRESETS: Record<Exclude<VizPresetName, "custom">, VizSettings> = {
  cinematic: {
    preset: "cinematic", quality: "balanced", lighting: "cinematic", material: "brushed", palette: "aurora",
    background: "stage", autoRotate: true, motion: 1, speed: 1, particleDensity: 1, showLabels: true,
  },
  ember: {
    preset: "ember", quality: "high", lighting: "night", material: "graphite", palette: "ember",
    background: "deep", autoRotate: true, motion: 1.1, speed: 1.05, particleDensity: 1.2, showLabels: true,
  },
  studio: {
    preset: "studio", quality: "high", lighting: "studio", material: "glass", palette: "mono",
    background: "stage", autoRotate: false, motion: 0.8, speed: 1, particleDensity: 0.85, showLabels: true,
  },
  daylight: {
    preset: "daylight", quality: "balanced", lighting: "daylight", material: "matte", palette: "emerald",
    background: "indigo", autoRotate: false, motion: 0.6, speed: 0.9, particleDensity: 0.7, showLabels: true,
  },
  performance: {
    preset: "performance", quality: "performance", lighting: "studio", material: "matte", palette: "aurora",
    background: "deep", autoRotate: false, motion: 0.45, speed: 0.9, particleDensity: 0.4, showLabels: true,
  },
  still: {
    preset: "still", quality: "balanced", lighting: "cinematic", material: "brushed", palette: "aurora",
    background: "stage", autoRotate: false, motion: 0, speed: 1, particleDensity: 0.8, showLabels: true,
  },
};

export const DEFAULT_VIZ_SETTINGS: VizSettings = { ...VIZ_PRESETS.cinematic };

export function applyVizPreset(name: Exclude<VizPresetName, "custom">): VizSettings {
  return { ...VIZ_PRESETS[name] };
}

export function normalizeVizSettings(raw: unknown): VizSettings {
  const base = { ...DEFAULT_VIZ_SETTINGS };
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Record<string, unknown>;
  const out: VizSettings = { ...base };
  if (typeof r.preset === "string" && (r.preset === "custom" || r.preset in VIZ_PRESETS)) out.preset = r.preset as VizSettings["preset"];
  if (r.quality === "high" || r.quality === "balanced" || r.quality === "performance") out.quality = r.quality;
  if (r.lighting === "cinematic" || r.lighting === "studio" || r.lighting === "daylight" || r.lighting === "night") out.lighting = r.lighting;
  if (r.material === "brushed" || r.material === "graphite" || r.material === "glass" || r.material === "matte") out.material = r.material;
  if (r.palette === "aurora" || r.palette === "ember" || r.palette === "emerald" || r.palette === "mono") out.palette = r.palette;
  if (r.background === "stage" || r.background === "deep" || r.background === "indigo") out.background = r.background;
  if (typeof r.autoRotate === "boolean") out.autoRotate = r.autoRotate;
  if (typeof r.showLabels === "boolean") out.showLabels = r.showLabels;
  const clamp = (v: unknown, lo: number, hi: number, dflt: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt);
  out.motion = clamp(r.motion, 0, 1.5, base.motion);
  out.speed = clamp(r.speed, 0.5, 2, base.speed);
  out.particleDensity = clamp(r.particleDensity, 0.25, 1.5, base.particleDensity);
  return out;
}

/** Scene motion multiplier: 0 means still (honour reduce-motion too). */
export function motionFactor(settings: VizSettings, reducedMotion: boolean): number {
  if (reducedMotion) return 0;
  return Math.max(0, Math.min(1.5, settings.motion));
}

/** Shared stage overlay: subtle star dust and vignette that does not fight the scene. */
export const STAGE_VIGNETTE = "radial-gradient(92% 88% at 50% 42%, transparent 48%, rgba(0,0,0,0.58) 100%)";

/** Formatting helper for 3D annotations. */
export function fmtSigned(value: number | null | undefined, digits = 2, suffix = "%"): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value > 0 ? "+" : ""}${value.toFixed(digits)}${suffix}`;
}

export function fmtCorr(rho: number | null | undefined): string {
  if (rho === null || rho === undefined || !Number.isFinite(rho)) return "—";
  return rho.toFixed(2);
}
