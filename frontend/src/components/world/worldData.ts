/**
 * World Monitor — shared types, indicator definitions and pure helpers.
 * Shapes mirror GET /api/world/overview and /api/world/compare (backend/app/routers/world.py).
 */

export type WorldMetric = {
  value: number;
  change_pct: number | null;
  unit: string;
  is_demo: boolean;
  source_label: string;
  freshness_label?: string | null;
  as_of?: string | null;
  note?: string | null;
};

export type WorldIndex = {
  symbol: string;
  name: string;
  price: number;
  change_pct: number | null;
  returns: { "1w": number | null; "1m": number | null };
  sparkline: number[];
  volatility_pct: number | null;
  is_demo: boolean;
  source_label?: string | null;
  freshness_label?: string | null;
  as_of?: string | null;
};

export type WorldCurrency = WorldMetric & { code: string; name: string };

export type WorldSession = {
  code: string;
  name: string;
  city: string;
  status: string;
  local_time: string | null;
  open_local: string;
  close_local: string;
  timezone: string;
  is_holiday: boolean;
};

export type WorldAnalysis = {
  summary: string;
  stance: "constructive" | "mixed" | "cautious" | string;
  key_points: string[];
  risks: string[];
  generated_by: string;
  is_analysis: boolean;
  inputs_include_demo: boolean;
};

export type WorldCountry = {
  code: string;
  name: string;
  flag: string;
  region: string;
  lat: number;
  lon: number;
  index: WorldIndex | null;
  currency: WorldCurrency | null;
  bond_10y: WorldMetric | null;
  inflation: WorldMetric | null;
  policy_rate: WorldMetric | null;
  unemployment: WorldMetric | null;
  gdp_growth: WorldMetric | null;
  session: WorldSession | null;
  analysis: WorldAnalysis;
};

export type WorldFlow = {
  kind: "momentum" | "energy" | "metals" | "agriculture" | string;
  label: string;
  from: { lat: number; lon: number; code?: string; name?: string };
  to: { lat: number; lon: number; code?: string; name?: string };
  strength: number;
  value: number | null;
  unit: string;
  basis: string;
  is_illustrative: boolean;
  source_label: string;
};

export type WorldEvent = {
  id: string;
  country: string;
  country_code: string;
  title: string;
  category?: string | null;
  importance?: string | null;
  date?: string | null;
  actual?: string | number | null;
  forecast?: string | number | null;
  previous?: string | number | null;
  unit?: string | null;
  is_demo?: boolean;
  lat?: number;
  lon?: number;
};

export type DataStatusLite = { total: number; live: number; demo: number; label: string };

export type WorldOverview = {
  as_of: string;
  countries: WorldCountry[];
  flows: WorldFlow[];
  events: WorldEvent[];
  events_error?: string | null;
  sessions?: unknown[];
  data_status: DataStatusLite;
  methodology: string[];
  note: string;
};

export type WorldCompare = {
  as_of: string;
  countries: WorldCountry[];
  data_status: DataStatusLite;
  note: string;
};

/* ── Indicators ──────────────────────────────────────────────────────────── */

export type IndicatorId =
  | "performance"
  | "weekly"
  | "fx"
  | "yield"
  | "inflation"
  | "policy"
  | "gdp"
  | "unemployment"
  | "volatility";

export type IndicatorDef = {
  id: IndicatorId;
  label: string;
  short: string;
  hint: string;
  kind: "diverging" | "level";
  decimals: number;
};

export const INDICATORS: IndicatorDef[] = [
  { id: "performance", label: "Market performance (1D)", short: "1D move", hint: "Headline index change on the day", kind: "diverging", decimals: 2 },
  { id: "weekly", label: "1-week return", short: "1W return", hint: "Headline index return over five sessions", kind: "diverging", decimals: 2 },
  { id: "fx", label: "Currency vs USD", short: "FX vs USD", hint: "Currency move against the US dollar on the session", kind: "diverging", decimals: 2 },
  { id: "yield", label: "10-year yield", short: "10Y yield", hint: "10-year government benchmark yield", kind: "level", decimals: 2 },
  { id: "inflation", label: "Inflation (YoY)", short: "Inflation", hint: "Consumer-price inflation, year over year", kind: "level", decimals: 2 },
  { id: "policy", label: "Policy rate", short: "Policy rate", hint: "Central-bank policy rate", kind: "level", decimals: 2 },
  { id: "gdp", label: "GDP growth", short: "GDP", hint: "Real GDP growth", kind: "level", decimals: 2 },
  { id: "unemployment", label: "Unemployment", short: "Unemployment", hint: "Unemployment rate", kind: "level", decimals: 2 },
  { id: "volatility", label: "Realised volatility", short: "Volatility", hint: "30-session annualised volatility of the headline index", kind: "level", decimals: 1 },
];

export function indicatorDef(id: IndicatorId): IndicatorDef {
  return INDICATORS.find((i) => i.id === id) ?? INDICATORS[0];
}

export function indicatorValue(c: WorldCountry, id: IndicatorId): number | null {
  switch (id) {
    case "performance":
      return numOrNull(c.index?.change_pct);
    case "weekly":
      return numOrNull(c.index?.returns?.["1w"]);
    case "fx":
      if (c.code === "US") return 0;
      return numOrNull(c.currency?.change_pct);
    case "yield":
      return numOrNull(c.bond_10y?.value);
    case "inflation":
      return numOrNull(c.inflation?.value);
    case "policy":
      return numOrNull(c.policy_rate?.value);
    case "gdp":
      return numOrNull(c.gdp_growth?.value);
    case "unemployment":
      return numOrNull(c.unemployment?.value);
    case "volatility":
      return numOrNull(c.index?.volatility_pct);
    default:
      return null;
  }
}

function numOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Provenance of the metric that drives the selected indicator. */
export function indicatorSource(c: WorldCountry, id: IndicatorId): { isDemo: boolean; label: string } | null {
  let m: WorldMetric | WorldIndex | null = null;
  if (id === "performance" || id === "weekly" || id === "volatility") {
    if (!c.index || indicatorValue(c, id) === null) return null;
    return { isDemo: Boolean(c.index.is_demo), label: c.index.source_label || (c.index.is_demo ? "Demo generator" : "Provider") };
  }
  if (id === "fx") m = c.currency;
  else if (id === "yield") m = c.bond_10y;
  else if (id === "inflation") m = c.inflation;
  else if (id === "policy") m = c.policy_rate;
  else if (id === "gdp") m = c.gdp_growth;
  else if (id === "unemployment") m = c.unemployment;
  if (!m) return null;
  return { isDemo: Boolean(m.is_demo), label: m.source_label || (m.is_demo ? "Demo generator" : "Provider") };
}

/** Format a value for the selected indicator. */
export function formatIndicator(c: WorldCountry, id: IndicatorId, value: number | null = indicatorValue(c, id)): string {
  if (value === null) return "unavailable";
  const def = indicatorDef(id);
  if (id === "fx" && c.code === "US") return "base";
  if (def.kind === "diverging") return `${value > 0 ? "+" : ""}${value.toFixed(def.decimals)}%`;
  return `${value.toFixed(def.decimals)}%`;
}

export function formatMetricNumber(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "unavailable";
  return value.toFixed(decimals);
}

export function formatPct(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "unavailable";
  return `${value > 0 ? "+" : ""}${value.toFixed(decimals)}%`;
}

/* ── Globe colours ───────────────────────────────────────────────────────── */

export const GLOBE_UP = "#c6f75a";
export const GLOBE_DOWN = "#ff4f87";
export const GLOBE_LEVEL = "#ffb056";
export const GLOBE_HOT = "#ff7a59";
export const GLOBE_NEUTRAL = "#8391b4";
export const GLOBE_OPEN = "#5b8cff";

export type MarkerPalette = { up: string; down: string; level: string; hot: string; neutral: string };

/** Colour for a marker given the indicator kind and value (optional palette override from visualisation settings). */
export function markerColor(id: IndicatorId, value: number | null, palette?: MarkerPalette): string {
  const p = palette ?? { up: GLOBE_UP, down: GLOBE_DOWN, level: GLOBE_LEVEL, hot: GLOBE_HOT, neutral: GLOBE_NEUTRAL };
  if (value === null) return p.neutral;
  const def = indicatorDef(id);
  if (def.kind === "diverging") {
    if (value > 0) return p.up;
    if (value < 0) return p.down;
    return p.neutral;
  }
  if (id === "volatility" && value >= 25) return p.hot;
  if (id === "inflation" && value >= 4) return p.hot;
  if (id === "gdp" && value < 1) return p.down;
  return p.level;
}

/** 0..1 relative magnitude used for marker size (unavailable → null). */
export function markerScale(values: (number | null)[], value: number | null): number | null {
  if (value === null) return null;
  const nums = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (nums.length === 0) return 0.4;
  const lo = Math.min(...nums);
  const hi = Math.max(...nums);
  const mid = (lo + hi) / 2;
  const span = Math.max(Math.abs(hi - mid), Math.abs(lo - mid), 1e-9);
  return Math.min(1, Math.max(0.18, 0.25 + 0.75 * (Math.abs(value - mid) / span)));
}

/* ── Geography ───────────────────────────────────────────────────────────── */

/** Convert latitude/longitude (degrees) to a point on a sphere of radius r (y-up, lon 0 → +x, -lon → +z). */
export function latLonToVec3(lat: number, lon: number, r = 1): [number, number, number] {
  const la = (lat * Math.PI) / 180;
  const lo = (lon * Math.PI) / 180;
  return [r * Math.cos(la) * Math.cos(lo), r * Math.sin(la), -r * Math.cos(la) * Math.sin(lo)];
}

/** Spin (rotation.y) that brings a longitude to the front (+z) of the scene. */
export function spinForLon(lon: number): number {
  return -Math.PI / 2 - (lon * Math.PI) / 180;
}

/** Closest angle equivalent to `target` relative to `current` (shortest rotation). */
export function nearestAngle(target: number, current: number): number {
  let t = target;
  while (t - current > Math.PI) t -= Math.PI * 2;
  while (t - current < -Math.PI) t += Math.PI * 2;
  return t;
}

/* ── Comparison helpers ──────────────────────────────────────────────────── */

export const RADAR_AXES: { id: IndicatorId; label: string; min: number; max: number }[] = [
  { id: "performance", label: "1D perf", min: -2, max: 2 },
  { id: "fx", label: "FX vs USD", min: -1, max: 1 },
  { id: "yield", label: "10Y yield", min: 0, max: 6 },
  { id: "inflation", label: "Inflation", min: 0, max: 8 },
  { id: "gdp", label: "GDP growth", min: -2, max: 8 },
  { id: "unemployment", label: "Unemployment", min: 2, max: 12 },
];

export const COMPARE_COLORS = ["#2f8f74", "#b98a3e", "#3f6fb5", "#b3544c"];

/** Fixed, documented 0..1 scale for the radar axes (clamped). */
export function radarValue(c: WorldCountry, axis: (typeof RADAR_AXES)[number]): number | null {
  const v = indicatorValue(c, axis.id);
  if (v === null) return null;
  return Math.min(1, Math.max(0, (v - axis.min) / (axis.max - axis.min)));
}

export const COMPARE_ROWS: { label: string; render: (c: WorldCountry) => { text: string; tone?: "up" | "down" | "muted"; demo?: boolean } }[] = [
  {
    label: "Index",
    render: (c) => ({ text: c.index ? `${c.index.symbol} · ${c.index.price.toLocaleString("en-US", { maximumFractionDigits: 2 })}` : "unavailable", demo: c.index?.is_demo }),
  },
  {
    label: "Index 1D",
    render: (c) => ({ text: formatPct(c.index?.change_pct), tone: toneOf(c.index?.change_pct), demo: c.index?.is_demo }),
  },
  {
    label: "Index 1W",
    render: (c) => ({ text: formatPct(c.index?.returns?.["1w"]), tone: toneOf(c.index?.returns?.["1w"]), demo: c.index?.is_demo }),
  },
  {
    label: "FX vs USD",
    render: (c) => ({ text: c.code === "US" ? "Base" : formatPct(c.currency?.change_pct), tone: c.code === "US" ? "muted" : toneOf(c.currency?.change_pct), demo: c.currency?.is_demo }),
  },
  {
    label: "10Y yield",
    render: (c) => ({ text: c.bond_10y ? `${c.bond_10y.value.toFixed(2)}%` : "unavailable", demo: c.bond_10y?.is_demo }),
  },
  {
    label: "Policy rate",
    render: (c) => ({ text: c.policy_rate ? `${c.policy_rate.value.toFixed(2)}%` : "unavailable", demo: c.policy_rate?.is_demo }),
  },
  {
    label: "Inflation",
    render: (c) => ({ text: c.inflation ? `${c.inflation.value.toFixed(2)}%` : "unavailable", demo: c.inflation?.is_demo }),
  },
  {
    label: "GDP growth",
    render: (c) => ({ text: c.gdp_growth ? `${c.gdp_growth.value.toFixed(2)}%` : "unavailable", demo: c.gdp_growth?.is_demo }),
  },
  {
    label: "Unemployment",
    render: (c) => ({ text: c.unemployment ? `${c.unemployment.value.toFixed(2)}%` : "unavailable", demo: c.unemployment?.is_demo }),
  },
  {
    label: "Volatility (30d)",
    render: (c) => ({ text: c.index?.volatility_pct != null ? `${c.index.volatility_pct.toFixed(1)}%` : "unavailable", demo: c.index?.is_demo }),
  },
];

function toneOf(v: number | null | undefined): "up" | "down" | "muted" {
  if (v === null || v === undefined || !Number.isFinite(v) || v === 0) return "muted";
  return v > 0 ? "up" : "down";
}

export const REGIONS = ["All", "North America", "Europe", "Asia Pacific", "Latin America"] as const;
export type RegionFilter = (typeof REGIONS)[number];

export function matchesRegion(c: WorldCountry, region: RegionFilter): boolean {
  return region === "All" || c.region === region;
}

export const FLOW_LAYERS: { id: "momentum" | "trade" | "off"; label: string; hint: string }[] = [
  { id: "momentum", label: "Momentum", hint: "Index-return-gap proxy arcs (computed, not measured capital flows)" },
  { id: "trade", label: "Trade corridors", hint: "Reference trade and energy corridors, intensity from linked benchmarks" },
  { id: "off", label: "Off", hint: "Hide all flow arcs" },
];

export function flowColor(kind: string): string {
  switch (kind) {
    case "momentum":
      return "#c6f75a";
    case "energy":
      return "#ff7a59";
    case "metals":
      return "#7fa6ff";
    case "agriculture":
      return "#ffb056";
    default:
      return "#9fb0d6";
  }
}

/** Filter flows for the active layer. */
export function flowsForLayer(flows: WorldFlow[], layer: "momentum" | "trade" | "off"): WorldFlow[] {
  if (layer === "off") return [];
  if (layer === "momentum") return flows.filter((f) => f.kind === "momentum");
  return flows.filter((f) => f.kind !== "momentum");
}
