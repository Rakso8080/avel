/**
 * Environment model for the Liquid Glass system.
 *
 * A complete environment = background + glass material + surface appearance.
 * Theme (light/dark), accent and density stay in the existing profile
 * preferences so older Appearance controls keep working.
 */

export const ENV_CACHE_KEY = "avel.environment.v1";
export const ENV_VERSION = 1 as const;

export type GlassMaterialId = "clear" | "frosted" | "liquid" | "dark" | "smoked" | "pearl" | "thin";
export type BackgroundType = "solid" | "gradient" | "image" | "animated" | "scene" | "art";
export type ArtworkId = "tide_night" | "tide_light";
export type AnimatedKind = "aurora" | "flow" | "mesh" | "tide" | "stardust";
export type SceneKind = "obsidian_pool" | "glass_orbs" | "orbital_rings" | "strata" | "nebula";
export type PaletteId = "arctic" | "violet" | "aurora" | "ember" | "mint" | "gold" | "mono" | "ice";
export type EnvironmentPresetId = "tide_night" | "tide_light" | "obsidian" | "arctic" | "pearl" | "midnight" | "aurora" | "carbon" | "crystal" | "custom";

/** Painted art scenes (The Meridian Tide). Both themes share one motif. */
export const ARTWORKS: Array<{ id: ArtworkId; name: string; blurb: string; theme: "light" | "dark"; color: string; swatches: string[] }> = [
  { id: "tide_night", name: "Tide Night", blurb: "Night sea and a brass armillary sphere in thick paint.", theme: "dark", color: "#050B14", swatches: ["#071322", "#1C4A63", "#D9A052"] },
  { id: "tide_light", name: "Tide Light", blurb: "Chalk morning tide and the same brass sphere.", theme: "light", color: "#F2EDE3", swatches: ["#EFE9DC", "#6E9A9A", "#C48A35"] },
];

/** Glare-free solid fallback colours for the art scenes. */
export const ART_FALLBACK_CSS: Record<ArtworkId, string> = {
  tide_night: "radial-gradient(110% 85% at 76% 32%, #d9a05244, transparent 52%), linear-gradient(180deg, #061322 0%, #0b2233 55%, #1c4a63 100%)",
  tide_light: "radial-gradient(120% 90% at 78% 30%, #c48a3555, transparent 55%), linear-gradient(180deg, #efe9dc 0%, #dfe3dc 55%, #6e9a9a 100%)",
};

export interface GlassConfig {
  material: GlassMaterialId | "custom";
  /** 0 = dense tinted glass, 1 = almost fully see-through. */
  transparency: number;
  refraction: number;
  blur: number;
  reflection: number;
  edge: number;
  thickness: number;
  animation: number;
  tint: string;
  tintStrength: number;
}

export interface BackgroundConfig {
  type: BackgroundType;
  /** Base colour: solid fill, and the underlay for animated and 3D scenes. */
  color: string;
  gradient: { kind: "linear" | "radial"; angle: number; stops: Array<{ color: string; position: number }> };
  image: {
    fit: "cover" | "contain";
    positionX: number;
    positionY: number;
    scale: number;
    blur: number;
    brightness: number;
    contrast: number;
    saturation: number;
    opacity: number;
    overlay: string;
    overlayOpacity: number;
  };
  animated: { kind: AnimatedKind; palette: PaletteId; intensity: number; speed: number };
  scene: { kind: SceneKind; palette: PaletteId; intensity: number; speed: number };
  art: { artwork: ArtworkId };
  adjust: { brightness: number; contrast: number; saturation: number; blur: number; vignette: number; grain: number };
}

export interface AppearanceConfig {
  /** 0 = airy see-through panels, 1 = solid readable panels. */
  surface: number;
  contrast: number;
  borders: number;
  shadows: number;
}

export interface EnvironmentConfig {
  version: number;
  preset: EnvironmentPresetId;
  background: BackgroundConfig;
  glass: GlassConfig;
  appearance: AppearanceConfig;
}

export type ModeId = "trading" | "research" | "ai";

export interface SavedEnvironment {
  id: string;
  name: string;
  workspaceId: string | null;
  mode: ModeId;
  accent: string | null;
  density?: "comfortable" | "compact";
  config: EnvironmentConfig;
  createdAt: string;
}

export interface EnvironmentState {
  config: EnvironmentConfig;
  saved: SavedEnvironment[];
}

export interface EnvironmentPreset {
  id: EnvironmentPresetId;
  name: string;
  blurb: string;
  mode: ModeId;
  accent: string | null;
  density?: "comfortable" | "compact";
  swatches: string[];
  config: EnvironmentConfig;
}

/* ── Material presets ─────────────────────────────────────────────────────── */

export interface GlassMaterial {
  id: GlassMaterialId;
  name: string;
  blurb: string;
  values: Omit<GlassConfig, "material">;
}

export const GLASS_MATERIALS: GlassMaterial[] = [
  {
    id: "clear",
    name: "Clear Crystal Glass",
    blurb: "Very transparent. Crisp lens bend, fine edge lines, visible depth.",
    values: { transparency: 0.82, refraction: 0.56, blur: 0.14, reflection: 0.62, edge: 0.58, thickness: 0.36, animation: 0.18, tint: "#dbe8ff", tintStrength: 0.12 },
  },
  {
    id: "frosted",
    name: "Frosted Glass",
    blurb: "Soft diffusion, low distortion, calm and highly readable.",
    values: { transparency: 0.46, refraction: 0.18, blur: 0.84, reflection: 0.34, edge: 0.46, thickness: 0.42, animation: 0.08, tint: "#e9eefb", tintStrength: 0.34 },
  },
  {
    id: "liquid",
    name: "Liquid Glass",
    blurb: "Fluid highlights, strong lensing and a slow surface movement.",
    values: { transparency: 0.62, refraction: 0.9, blur: 0.38, reflection: 0.82, edge: 0.82, thickness: 0.56, animation: 0.85, tint: "#a9c6ff", tintStrength: 0.2 },
  },
  {
    id: "dark",
    name: "Dark Optical Glass",
    blurb: "Deep tinted glass with controlled reflections and edge lighting.",
    values: { transparency: 0.34, refraction: 0.5, blur: 0.5, reflection: 0.52, edge: 0.68, thickness: 0.76, animation: 0.2, tint: "#070b16", tintStrength: 0.74 },
  },
  {
    id: "smoked",
    name: "Smoked Glass",
    blurb: "Semi-transparent dark surface with premium depth.",
    values: { transparency: 0.48, refraction: 0.3, blur: 0.62, reflection: 0.36, edge: 0.48, thickness: 0.62, animation: 0.12, tint: "#15171d", tintStrength: 0.62 },
  },
  {
    id: "pearl",
    name: "Soft Pearl Glass",
    blurb: "Luminous light glass. Soft white body with a warm glow.",
    values: { transparency: 0.3, refraction: 0.28, blur: 0.7, reflection: 0.56, edge: 0.72, thickness: 0.5, animation: 0.16, tint: "#f8f4ec", tintStrength: 0.78 },
  },
  {
    id: "thin",
    name: "High-Transparency Glass",
    blurb: "Minimal surface for overlays, chips and floating controls.",
    values: { transparency: 0.88, refraction: 0.36, blur: 0.28, reflection: 0.46, edge: 0.36, thickness: 0.2, animation: 0.1, tint: "#dde6ff", tintStrength: 0.09 },
  },
];

export function materialValues(id: GlassMaterialId): GlassConfig {
  const found = GLASS_MATERIALS.find((m) => m.id === id) || GLASS_MATERIALS[2];
  return { material: found.id, ...found.values };
}

/* ── Background option lists ──────────────────────────────────────────────── */

export const PALETTES: Record<PaletteId, { name: string; colors: [string, string, string] }> = {
  arctic: { name: "Arctic", colors: ["#3b82f6", "#67e8f9", "#a5c8ff"] },
  ice: { name: "Ice", colors: ["#7dd3fc", "#e0f2fe", "#38bdf8"] },
  violet: { name: "Violet", colors: ["#8b5cf6", "#d946ef", "#6366f1"] },
  aurora: { name: "Aurora", colors: ["#34d399", "#6366f1", "#c084fc"] },
  ember: { name: "Ember", colors: ["#f97316", "#fbbf24", "#b91c1c"] },
  mint: { name: "Mint", colors: ["#2dd4bf", "#86efac", "#0ea5e9"] },
  gold: { name: "Gold", colors: ["#f5c97a", "#ffe7b0", "#a16207"] },
  mono: { name: "Mono", colors: ["#9ca3af", "#e5e7eb", "#4b5563"] },
};

export const ANIMATED_OPTIONS: Array<{ id: AnimatedKind; name: string; blurb: string; palette: PaletteId }> = [
  { id: "aurora", name: "Aurora", blurb: "Slow polar light curtains over a dark sky.", palette: "aurora" },
  { id: "flow", name: "Liquid Flow", blurb: "Soft colour masses drifting like ink in water.", palette: "violet" },
  { id: "mesh", name: "Mesh Drift", blurb: "A quiet four-corner gradient that breathes.", palette: "arctic" },
  { id: "tide", name: "Tide", blurb: "Layered horizontal light bands, slow and calm.", palette: "ice" },
  { id: "stardust", name: "Stardust", blurb: "Sparse slow light specks over a deep glow.", palette: "mono" },
];

export const SCENE_OPTIONS: Array<{ id: SceneKind; name: string; blurb: string; palette: PaletteId; color: string }> = [
  { id: "obsidian_pool", name: "Obsidian Pool", blurb: "Dark reflective liquid plane with glinting ripples.", palette: "arctic", color: "#04060c" },
  { id: "glass_orbs", name: "Glass Orbs", blurb: "Refractive glass spheres floating in slow parallax.", palette: "arctic", color: "#04101e" },
  { id: "orbital_rings", name: "Orbital Rings", blurb: "A dark planet limb circled by a thin luminous ring.", palette: "violet", color: "#04040f" },
  { id: "strata", name: "Strata", blurb: "Stacked translucent glass layers with soft edges.", palette: "gold", color: "#08070a" },
  { id: "nebula", name: "Deep Field", blurb: "Layered nebula clouds and distant stars.", palette: "violet", color: "#05041a" },
];

export const GRADIENT_PRESETS: Array<{ name: string; kind: "linear" | "radial"; angle: number; stops: Array<{ color: string; position: number }> }> = [
  { name: "Obsidian", kind: "linear", angle: 150, stops: [{ color: "#04050a", position: 0 }, { color: "#0d1326", position: 55 }, { color: "#1a2748", position: 100 }] },
  { name: "Midnight", kind: "linear", angle: 150, stops: [{ color: "#03081a", position: 0 }, { color: "#081736", position: 50 }, { color: "#12326b", position: 100 }] },
  { name: "Arctic", kind: "linear", angle: 160, stops: [{ color: "#eaf2ff", position: 0 }, { color: "#d9e7ff", position: 55 }, { color: "#f6faff", position: 100 }] },
  { name: "Pearl", kind: "radial", angle: 0, stops: [{ color: "#fdfbf7", position: 0 }, { color: "#f2ece3", position: 55 }, { color: "#e7dfd4", position: 100 }] },
  { name: "Dusk", kind: "linear", angle: 135, stops: [{ color: "#120a2a", position: 0 }, { color: "#3b1d5e", position: 55 }, { color: "#7a3b8f", position: 100 }] },
  { name: "Ocean", kind: "linear", angle: 160, stops: [{ color: "#031420", position: 0 }, { color: "#0b3b57", position: 55 }, { color: "#176b87", position: 100 }] },
  { name: "Forest", kind: "linear", angle: 150, stops: [{ color: "#04120e", position: 0 }, { color: "#0b3b2e", position: 55 }, { color: "#1e6b4f", position: 100 }] },
  { name: "Ember", kind: "linear", angle: 140, stops: [{ color: "#120607", position: 0 }, { color: "#3a1410", position: 55 }, { color: "#7a2e12", position: 100 }] },
];

export const SOLID_COLORS: Array<{ name: string; color: string }> = [
  { name: "Deep black", color: "#04050a" },
  { name: "Graphite", color: "#15171c" },
  { name: "Midnight blue", color: "#071026" },
  { name: "Charcoal", color: "#1e1f22" },
  { name: "Warm neutral", color: "#2a2520" },
  { name: "Forest", color: "#06140f" },
  { name: "Light pearl", color: "#f4f1ec" },
  { name: "Mist", color: "#e9eef6" },
];

/* ── Defaults and helpers ─────────────────────────────────────────────────── */

export function defaultEnvironmentConfig(): EnvironmentConfig {
  return {
    version: ENV_VERSION,
    preset: "tide_night",
    background: {
      type: "art",
      color: "#050B14",
      art: { artwork: "tide_night" },
      gradient: { kind: "linear", angle: 150, stops: [{ color: "#04050a", position: 0 }, { color: "#0d1326", position: 55 }, { color: "#1a2748", position: 100 }] },
      image: { fit: "cover", positionX: 50, positionY: 50, scale: 1, blur: 0, brightness: 1, contrast: 1, saturation: 1, opacity: 1, overlay: "#05070d", overlayOpacity: 0.25 },
      animated: { kind: "aurora", palette: "aurora", intensity: 0.62, speed: 0.32 },
      scene: { kind: "glass_orbs", palette: "arctic", intensity: 0.58, speed: 0.25 },
      adjust: { brightness: 1, contrast: 1, saturation: 1, blur: 0, vignette: 0.34, grain: 0.03 },
    },
    glass: materialValues("dark"),
    appearance: { surface: 0.6, contrast: 0.52, borders: 0.45, shadows: 0.55 },
  };
}

type BackgroundPatch = Partial<Omit<BackgroundConfig, "gradient" | "image" | "animated" | "scene" | "adjust" | "art">> & {
  gradient?: Partial<BackgroundConfig["gradient"]>;
  image?: Partial<BackgroundConfig["image"]>;
  animated?: Partial<BackgroundConfig["animated"]>;
  scene?: Partial<BackgroundConfig["scene"]>;
  art?: Partial<BackgroundConfig["art"]>;
  adjust?: Partial<BackgroundConfig["adjust"]>;
};

function presetConfig(patch: {
  preset: EnvironmentPresetId;
  background?: BackgroundPatch;
  glass?: Partial<GlassConfig>;
  appearance?: Partial<AppearanceConfig>;
}): EnvironmentConfig {
  const base = defaultEnvironmentConfig();
  const bg = patch.background || {};
  return {
    version: ENV_VERSION,
    preset: patch.preset,
    background: {
      ...base.background,
      ...bg,
      gradient: { ...base.background.gradient, ...(bg.gradient || {}) },
      image: { ...base.background.image },
      animated: { ...base.background.animated, ...(bg.animated || {}) },
      scene: { ...base.background.scene, ...(bg.scene || {}) },
      art: { ...base.background.art, ...(bg.art || {}) },
      adjust: { ...base.background.adjust, ...(bg.adjust || {}) },
    },
    glass: { ...base.glass, ...(patch.glass || {}) },
    appearance: { ...base.appearance, ...(patch.appearance || {}) },
  };
}

export const ENVIRONMENT_PRESETS: EnvironmentPreset[] = [
  {
    id: "tide_night",
    name: "Tide Night",
    blurb: "Painted night sea with a brass armillary sphere, clear floating glass and calm solid panels.",
    mode: "trading",
    accent: "#8C9EFF",
    swatches: ["#050b14", "#1c4a63", "#d9a052"],
    config: presetConfig({
      preset: "tide_night",
      background: { type: "art", color: "#050B14", art: { artwork: "tide_night" }, adjust: { vignette: 0.34, grain: 0.03 } },
      glass: materialValues("dark"),
      appearance: { surface: 0.6, contrast: 0.52, borders: 0.45, shadows: 0.55 },
    }),
  },
  {
    id: "tide_light",
    name: "Tide Light",
    blurb: "Painted chalk morning tide and the same brass sphere in soft daylight.",
    mode: "research",
    accent: "#3450D6",
    swatches: ["#f2ede3", "#6e9a9a", "#c48a35"],
    config: presetConfig({
      preset: "tide_light",
      background: { type: "art", color: "#F2EDE3", art: { artwork: "tide_light" }, adjust: { vignette: 0.12, grain: 0.02 } },
      glass: materialValues("clear"),
      appearance: { surface: 0.58, contrast: 0.54, borders: 0.4, shadows: 0.35 },
    }),
  },
  {
    id: "obsidian",
    name: "Obsidian",
    blurb: "Deep black environment with dark optical glass and restrained reflections.",
    mode: "trading",
    accent: "#8EA9FF",
    swatches: ["#04050a", "#0b1224", "#8ea9ff"],
    config: presetConfig({
      preset: "obsidian",
      background: { type: "solid", color: "#04050a", adjust: { vignette: 0.5, grain: 0.05 } },
      glass: { material: "dark", ...GLASS_MATERIALS.find((m) => m.id === "dark")!.values, tint: "#070b16", tintStrength: 0.74 },
      appearance: { surface: 0.55, contrast: 0.5, borders: 0.45, shadows: 0.65 },
    }),
  },
  {
    id: "arctic",
    name: "Arctic",
    blurb: "Cool, clean light environment with clear glass and soft blue lighting.",
    mode: "research",
    accent: "#2F6BFF",
    swatches: ["#eaf2ff", "#c9defc", "#2f6bff"],
    config: presetConfig({
      preset: "arctic",
      background: {
        type: "gradient",
        color: "#eaf2ff",
        gradient: { kind: "linear", angle: 160, stops: [{ color: "#eaf2ff", position: 0 }, { color: "#d9e7ff", position: 55 }, { color: "#f6faff", position: 100 }] },
        adjust: { vignette: 0.1, grain: 0.02 },
      },
      glass: { material: "clear", transparency: 0.42, refraction: 0.62, blur: 0.18, reflection: 0.66, edge: 0.8, thickness: 0.46, animation: 0.2, tint: "#ffffff", tintStrength: 0.55 },
      appearance: { surface: 0.42, contrast: 0.56, borders: 0.45, shadows: 0.28 },
    }),
  },
  {
    id: "pearl",
    name: "Pearl",
    blurb: "Light premium environment with translucent white pearl surfaces and warm light.",
    mode: "research",
    accent: "#8A6A4F",
    swatches: ["#fdfbf7", "#e7dfd4", "#8a6a4f"],
    config: presetConfig({
      preset: "pearl",
      background: {
        type: "gradient",
        color: "#fdfbf7",
        gradient: { kind: "radial", angle: 0, stops: [{ color: "#fdfbf7", position: 0 }, { color: "#f2ece3", position: 55 }, { color: "#e7dfd4", position: 100 }] },
        adjust: { brightness: 1.02, vignette: 0.14, grain: 0.03 },
      },
      glass: { material: "pearl", ...GLASS_MATERIALS.find((m) => m.id === "pearl")!.values, tint: "#fffdf8", tintStrength: 0.76 },
      appearance: { surface: 0.4, contrast: 0.56, borders: 0.35, shadows: 0.3 },
    }),
  },
  {
    id: "midnight",
    name: "Midnight",
    blurb: "Deep navy atmosphere with clear blue-tinted glass and subtle accents.",
    mode: "trading",
    accent: "#6EA8FF",
    swatches: ["#03081a", "#12326b", "#6ea8ff"],
    config: presetConfig({
      preset: "midnight",
      background: {
        type: "gradient",
        color: "#03081a",
        gradient: { kind: "linear", angle: 150, stops: [{ color: "#03081a", position: 0 }, { color: "#081736", position: 50 }, { color: "#12326b", position: 100 }] },
        adjust: { vignette: 0.4, grain: 0.05 },
      },
      glass: { material: "clear", transparency: 0.52, refraction: 0.68, blur: 0.32, reflection: 0.78, edge: 0.7, thickness: 0.5, animation: 0.26, tint: "#bfd3ff", tintStrength: 0.26 },
      appearance: { surface: 0.5, contrast: 0.52, borders: 0.4, shadows: 0.6 },
    }),
  },
  {
    id: "aurora",
    name: "Aurora",
    blurb: "Ambient polar gradients with liquid glass and carefully controlled light.",
    mode: "trading",
    accent: "#9BB0FF",
    swatches: ["#04061a", "#3ddc97", "#c05cff"],
    config: presetConfig({
      preset: "aurora",
      background: { type: "animated", color: "#04061a", animated: { kind: "aurora", palette: "aurora", intensity: 0.68, speed: 0.32 }, adjust: { vignette: 0.35, grain: 0.06 } },
      glass: { material: "liquid", ...GLASS_MATERIALS.find((m) => m.id === "liquid")!.values, tint: "#a9c6ff", tintStrength: 0.2 },
      appearance: { surface: 0.46, contrast: 0.52, borders: 0.42, shadows: 0.55 },
    }),
  },
  {
    id: "carbon",
    name: "Carbon",
    blurb: "Dark graphite surfaces with smoked glass and restrained metallic details.",
    mode: "trading",
    accent: "#C3CBD9",
    swatches: ["#0a0b0e", "#2a2d33", "#c3cbd9"],
    config: presetConfig({
      preset: "carbon",
      background: {
        type: "gradient",
        color: "#0a0b0e",
        gradient: { kind: "linear", angle: 135, stops: [{ color: "#0a0b0e", position: 0 }, { color: "#191b20", position: 52 }, { color: "#0b0c0f", position: 100 }] },
        adjust: { vignette: 0.4, grain: 0.07 },
      },
      glass: { material: "smoked", ...GLASS_MATERIALS.find((m) => m.id === "smoked")!.values, tint: "#1d2026", tintStrength: 0.68 },
      appearance: { surface: 0.58, contrast: 0.5, borders: 0.5, shadows: 0.6 },
    }),
  },
  {
    id: "crystal",
    name: "Crystal",
    blurb: "High-transparency glass over a cinematic glass-orb scene with optical highlights.",
    mode: "trading",
    accent: "#7FE3FF",
    swatches: ["#04101e", "#1b577a", "#7fe3ff"],
    config: presetConfig({
      preset: "crystal",
      background: { type: "scene", color: "#04101e", scene: { kind: "glass_orbs", palette: "arctic", intensity: 0.58, speed: 0.25 }, adjust: { vignette: 0.3, grain: 0.05 } },
      glass: { material: "clear", transparency: 0.86, refraction: 0.84, blur: 0.14, reflection: 0.88, edge: 0.78, thickness: 0.42, animation: 0.3, tint: "#ddf2ff", tintStrength: 0.1 },
      appearance: { surface: 0.34, contrast: 0.52, borders: 0.38, shadows: 0.5 },
    }),
  },
  {
    id: "custom",
    name: "Custom",
    blurb: "Your own environment. Any control you change becomes part of Custom.",
    mode: "trading",
    accent: "#9B8CFF",
    swatches: ["#06051a", "#5b4bd6", "#9b8cff"],
    config: presetConfig({
      preset: "custom",
      background: { type: "animated", color: "#06051a", animated: { kind: "flow", palette: "violet", intensity: 0.5, speed: 0.28 }, adjust: { vignette: 0.38, grain: 0.06 } },
      glass: materialValues("liquid"),
      appearance: { surface: 0.48, contrast: 0.5, borders: 0.42, shadows: 0.55 },
    }),
  },
];

export function environmentPreset(id: EnvironmentPresetId): EnvironmentPreset {
  return ENVIRONMENT_PRESETS.find((p) => p.id === id) || ENVIRONMENT_PRESETS[0];
}

export function isLightPreset(id: EnvironmentPresetId): boolean {
  return id === "tide_light" || id === "arctic" || id === "pearl";
}

/* ── Colour helpers ───────────────────────────────────────────────────────── */

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function isHex(value: unknown): value is string {
  return typeof value === "string" && HEX_RE.test(value);
}

export function hexToRgb(hex: string): [number, number, number] {
  if (!isHex(hex)) return [255, 255, 255];
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

export function hexToRgbString(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  return `${r} ${g} ${b}`;
}

function mixTriplet(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  const k = clamp(t, 0, 1);
  return [Math.round(a[0] + (b[0] - a[0]) * k), Math.round(a[1] + (b[1] - a[1]) * k), Math.round(a[2] + (b[2] - a[2]) * k)];
}

function rgbToHex(rgb: [number, number, number]): string {
  return "#" + rgb.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0")).join("");
}

export function clamp(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
}

function num(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value) ? clamp(value, min, max) : fallback;
}

function str(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function hex(value: unknown, fallback: string): string {
  return isHex(value) ? value.toLowerCase() : fallback;
}

/* ── Normalisation ────────────────────────────────────────────────────────── */

function normalizeGlass(raw: unknown): GlassConfig {
  const base = defaultEnvironmentConfig().glass;
  const g = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const ids: Array<GlassMaterialId | "custom"> = ["clear", "frosted", "liquid", "dark", "smoked", "pearl", "thin", "custom"];
  const material = typeof g.material === "string" && (ids as string[]).includes(g.material) ? (g.material as GlassConfig["material"]) : base.material;
  const preset = material !== "custom" ? GLASS_MATERIALS.find((m) => m.id === material)?.values : null;
  return {
    material,
    transparency: num(g.transparency, preset?.transparency ?? base.transparency, 0, 1),
    refraction: num(g.refraction, preset?.refraction ?? base.refraction, 0, 1),
    blur: num(g.blur, preset?.blur ?? base.blur, 0, 1),
    reflection: num(g.reflection, preset?.reflection ?? base.reflection, 0, 1),
    edge: num(g.edge, preset?.edge ?? base.edge, 0, 1),
    thickness: num(g.thickness, preset?.thickness ?? base.thickness, 0, 1),
    animation: num(g.animation, preset?.animation ?? base.animation, 0, 1),
    tint: hex(g.tint, preset?.tint ?? base.tint),
    tintStrength: num(g.tintStrength, preset?.tintStrength ?? base.tintStrength, 0, 1),
  };
}

function normalizeStops(raw: unknown, fallback: Array<{ color: string; position: number }>): Array<{ color: string; position: number }> {
  if (!Array.isArray(raw)) return fallback;
  const stops = raw.slice(0, 5).map((s, i) => {
    const o = s && typeof s === "object" ? (s as Record<string, unknown>) : {};
    return { color: hex(o.color, fallback[Math.min(i, fallback.length - 1)].color), position: num(o.position, i === 0 ? 0 : 100, 0, 100) };
  });
  if (stops.length < 2) return fallback;
  return stops.sort((a, b) => a.position - b.position);
}

function normalizeBackground(raw: unknown): BackgroundConfig {
  const base = defaultEnvironmentConfig().background;
  const b = raw && typeof raw === "object" ? (raw as Record<string, any>) : {};
  const types: BackgroundType[] = ["solid", "gradient", "image", "animated", "scene", "art"];
  const animKinds: AnimatedKind[] = ["aurora", "flow", "mesh", "tide", "stardust"];
  const sceneKinds: SceneKind[] = ["obsidian_pool", "glass_orbs", "orbital_rings", "strata", "nebula"];
  const palettes = Object.keys(PALETTES) as PaletteId[];
  const gr = b.gradient && typeof b.gradient === "object" ? b.gradient : {};
  const im = b.image && typeof b.image === "object" ? b.image : {};
  const an = b.animated && typeof b.animated === "object" ? b.animated : {};
  const sc = b.scene && typeof b.scene === "object" ? b.scene : {};
  const ar = b.art && typeof b.art === "object" ? b.art : {};
  const ad = b.adjust && typeof b.adjust === "object" ? b.adjust : {};
  return {
    type: typeof b.type === "string" && (types as string[]).includes(b.type) ? (b.type as BackgroundType) : base.type,
    color: hex(b.color, base.color),
    gradient: {
      kind: gr.kind === "radial" ? "radial" : "linear",
      angle: num(gr.angle, base.gradient.angle, 0, 360),
      stops: normalizeStops(gr.stops, base.gradient.stops),
    },
    image: {
      fit: im.fit === "contain" ? "contain" : "cover",
      positionX: num(im.positionX, 50, 0, 100),
      positionY: num(im.positionY, 50, 0, 100),
      scale: num(im.scale, 1, 0.5, 3),
      blur: num(im.blur, 0, 0, 1),
      brightness: num(im.brightness, 1, 0.2, 2),
      contrast: num(im.contrast, 1, 0.2, 2),
      saturation: num(im.saturation, 1, 0, 2.5),
      opacity: num(im.opacity, 1, 0, 1),
      overlay: hex(im.overlay, base.image.overlay),
      overlayOpacity: num(im.overlayOpacity, base.image.overlayOpacity, 0, 1),
    },
    animated: {
      kind: animKinds.includes(an.kind) ? an.kind : base.animated.kind,
      palette: palettes.includes(an.palette) ? an.palette : base.animated.palette,
      intensity: num(an.intensity, base.animated.intensity, 0, 1),
      speed: num(an.speed, base.animated.speed, 0, 1),
    },
    scene: {
      kind: sceneKinds.includes(sc.kind) ? sc.kind : base.scene.kind,
      palette: palettes.includes(sc.palette) ? sc.palette : base.scene.palette,
      intensity: num(sc.intensity, base.scene.intensity, 0, 1),
      speed: num(sc.speed, base.scene.speed, 0, 1),
    },
    art: {
      artwork: ARTWORK_IDS.includes(ar.artwork) ? ar.artwork : base.art.artwork,
    },
    adjust: {
      brightness: num(ad.brightness, 1, 0.3, 1.8),
      contrast: num(ad.contrast, 1, 0.3, 1.8),
      saturation: num(ad.saturation, 1, 0, 2),
      blur: num(ad.blur, 0, 0, 1),
      vignette: num(ad.vignette, base.adjust.vignette, 0, 1),
      grain: num(ad.grain, base.adjust.grain, 0, 0.4),
    },
  };
}

function normalizeAppearance(raw: unknown): AppearanceConfig {
  const base = defaultEnvironmentConfig().appearance;
  const a = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    surface: num(a.surface, base.surface, 0, 1),
    contrast: num(a.contrast, base.contrast, 0, 1),
    borders: num(a.borders, base.borders, 0, 1),
    shadows: num(a.shadows, base.shadows, 0, 1),
  };
}

const PRESET_IDS: EnvironmentPresetId[] = ["tide_night", "tide_light", "obsidian", "arctic", "pearl", "midnight", "aurora", "carbon", "crystal", "custom"];
const ARTWORK_IDS: ArtworkId[] = ["tide_night", "tide_light"];

export function normalizeConfig(raw: unknown): EnvironmentConfig {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    version: ENV_VERSION,
    preset: PRESET_IDS.includes(r.preset as EnvironmentPresetId) ? (r.preset as EnvironmentPresetId) : "custom",
    background: normalizeBackground(r.background),
    glass: normalizeGlass(r.glass),
    appearance: normalizeAppearance(r.appearance),
  };
}

function normalizeSaved(raw: unknown): SavedEnvironment[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedEnvironment[] = [];
  for (const item of raw.slice(0, 16)) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, any>;
    const name = typeof o.name === "string" ? o.name.trim().slice(0, 48) : "";
    if (!name) continue;
    const mode: ModeId = o.mode === "research" || o.mode === "ai" ? o.mode : "trading";
    out.push({
      id: typeof o.id === "string" && o.id ? o.id.slice(0, 64) : `env-${Math.random().toString(36).slice(2, 10)}`,
      name,
      workspaceId: typeof o.workspaceId === "string" && o.workspaceId ? o.workspaceId.slice(0, 64) : null,
      mode,
      accent: isHex(o.accent) ? o.accent.toLowerCase() : null,
      density: o.density === "compact" ? "compact" : o.density === "comfortable" ? "comfortable" : undefined,
      config: normalizeConfig(o.config),
      createdAt: typeof o.createdAt === "string" ? o.createdAt : new Date().toISOString(),
    });
  }
  return out;
}

export function normalizeEnvironment(raw: unknown): EnvironmentState {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return { config: normalizeConfig(r.config), saved: normalizeSaved(r.saved) };
}

/* ── CSS variable mapping ─────────────────────────────────────────────────── */

export interface GlassCssVars extends Record<string, string> {
  "--lg-tint": string;
  "--lg-tint-a": string;
  "--lg-blur": string;
  "--lg-reflection": string;
  "--lg-edge": string;
  "--lg-thickness": string;
  "--lg-anim": string;
  "--lg-sat": string;
  "--lg-shadow": string;
  "--lg-surface": string;
  "--lg-border-a": string;
}

/** Alpha (0..1) of the glass body for floating CSS surfaces. */
export function glassBaseAlpha(glass: GlassConfig, appearance: AppearanceConfig): number {
  const raw = 0.08 + glass.tintStrength * (1 - glass.transparency * 0.74) * (0.35 + appearance.surface * 0.95);
  return clamp(raw, 0.045, 0.94);
}

/** Mix of tint colour over the blurred backdrop, shared by CSS and shader glass. */
export function glassTintMix(glass: GlassConfig, appearance: AppearanceConfig): number {
  let tm = glass.tintStrength * (1 - 0.55 * glass.transparency) * 0.88 * (0.82 + appearance.surface * 0.3);
  if (appearance.surface > 0.86) {
    const k = clamp((appearance.surface - 0.86) / 0.14, 0, 1);
    tm = tm + (0.96 - tm) * k;
  }
  return clamp(tm, 0, 0.98);
}

export function glassCssVars(config: EnvironmentConfig): GlassCssVars {
  const g = config.glass;
  const a = config.appearance;
  return {
    "--lg-tint": hexToRgbString(g.tint),
    "--lg-tint-a": glassBaseAlpha(g, a).toFixed(3),
    "--lg-blur": `${(1.5 + g.blur * 34).toFixed(1)}px`,
    "--lg-reflection": g.reflection.toFixed(2),
    "--lg-edge": g.edge.toFixed(2),
    "--lg-thickness": g.thickness.toFixed(2),
    "--lg-anim": g.animation.toFixed(2),
    "--lg-sat": (1.1 + g.reflection * 0.4).toFixed(2),
    "--lg-shadow": a.shadows.toFixed(2),
    "--lg-surface": a.surface.toFixed(2),
    "--lg-border-a": (0.05 + a.borders * 0.24 + g.edge * 0.08).toFixed(2),
  };
}

const BASE_TOKENS: Record<"light" | "dark", { ink: [number, number, number]; muted: [number, number, number]; line: [number, number, number]; canvas: [number, number, number] }> = {
  light: { ink: [22, 35, 45], muted: [81, 96, 107], line: [211, 201, 184], canvas: [242, 237, 227] },
  dark: { ink: [236, 243, 246], muted: [159, 180, 194], line: [36, 61, 82], canvas: [5, 11, 20] },
};

/** Apply glass, surface and contrast variables on <html>. */
export function applyEnvironmentDom(config: EnvironmentConfig, theme: "light" | "dark"): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const vars = glassCssVars(config);
  for (const [key, value] of Object.entries(vars)) root.style.setProperty(key, value);
  root.dataset.envPreset = config.preset;
  root.dataset.envTheme = theme;

  const base = BASE_TOKENS[theme];
  const a = config.appearance;
  const k = clamp((a.contrast - 0.5) * 2, -1, 1);
  const muted = k >= 0 ? mixTriplet(base.muted, base.ink, k * 0.38) : mixTriplet(base.muted, base.canvas, -k * 0.3);
  let line: [number, number, number];
  if (a.borders < 0.5) line = mixTriplet(base.line, base.canvas, (0.5 - a.borders) * 1.15);
  else line = mixTriplet(base.line, base.ink, (a.borders - 0.5) * 0.42);
  root.style.setProperty("--muted", `${muted[0]} ${muted[1]} ${muted[2]}`);
  root.style.setProperty("--line", `${line[0]} ${line[1]} ${line[2]}`);
}

const ENV_DOM_VARS = [
  "--lg-tint", "--lg-tint-a", "--lg-blur", "--lg-reflection", "--lg-edge", "--lg-thickness",
  "--lg-anim", "--lg-sat", "--lg-shadow", "--lg-surface", "--lg-border-a", "--muted", "--line",
];

export function clearEnvironmentDom(): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  for (const key of ENV_DOM_VARS) root.style.removeProperty(key);
  delete root.dataset.envPreset;
  delete root.dataset.envTheme;
  delete root.dataset.lgEngine;
  delete root.dataset.lgBg;
}

/* ── CSS fallbacks (engine off / boot flash) ──────────────────────────────── */

export function cssGradient(bg: BackgroundConfig): string {
  const stops = [...bg.gradient.stops].sort((x, y) => x.position - y.position);
  if (bg.gradient.kind === "radial") {
    return `radial-gradient(120% 110% at 50% 40%, ${stops.map((s) => `${s.color} ${s.position}%`).join(", ")})`;
  }
  return `linear-gradient(${Math.round(bg.gradient.angle)}deg, ${stops.map((s) => `${s.color} ${s.position}%`).join(", ")})`;
}

/** Static CSS background used before WebGL starts and when WebGL is unavailable. */
export function fallbackBackgroundCss(config: EnvironmentConfig): string {
  const bg = config.background;
  if (bg.type === "art") return ART_FALLBACK_CSS[bg.art.artwork] || ART_FALLBACK_CSS.tide_night;
  if (bg.type === "solid") return bg.color;
  if (bg.type === "gradient") return cssGradient(bg);
  if (bg.type === "animated") {
    const p = PALETTES[bg.animated.palette];
    return `radial-gradient(120% 90% at 20% 10%, ${p.colors[0]}55, transparent 60%), radial-gradient(110% 90% at 85% 20%, ${p.colors[2]}44, transparent 62%), ${bg.color}`;
  }
  if (bg.type === "scene") {
    const p = PALETTES[bg.scene.palette];
    return `radial-gradient(90% 80% at 72% 28%, ${p.colors[1]}44, transparent 60%), radial-gradient(100% 90% at 20% 85%, ${p.colors[0]}3a, transparent 62%), ${bg.color}`;
  }
  return bg.color;
}

export function presetAccentForTheme(theme: "light" | "dark"): string | null {
  return theme === "light" ? "#3450D6" : "#8C9EFF";
}

export { rgbToHex };
