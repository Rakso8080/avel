/**
 * Market Terrain — pure data helpers (no React, no Three.js).
 *
 * Everything here is computed from GET /api/viz/terrain:
 *  - cumulative return at each date = (normalised series / 100 − 1) × 100
 *  - rolling volatility = sample standard deviation of daily % changes over a
 *    10-session window, annualised by √252 (computed in the browser from the
 *    real normalised series; early sessions use the observations available)
 */
import type { TerrainAsset, TerrainResponse } from "@/lib/viz/types";

export const TERRAIN_W = 6.6;
export const TERRAIN_D = 4.6;
export const BASE_Y = -1.08;
export const RET_HEIGHT_WORLD = 0.82;
export const VOL_HEIGHT_WORLD = 1.22;
export const ROLLING_WINDOW = 10;

export type HeightMode = "returns" | "volatility";
export type TerrainPick = { row: number; col: number };

export const UNIVERSE_OPTIONS: { id: string; label: string; short: string }[] = [
  { id: "indices", label: "Global indices", short: "Indices" },
  { id: "equities", label: "US large caps", short: "US equities" },
  { id: "crypto", label: "Crypto", short: "Crypto" },
  { id: "forex", label: "Forex", short: "Forex" },
  { id: "commodities", label: "Commodities", short: "Commodities" },
  { id: "mixed", label: "Cross-asset", short: "Cross-asset" },
];

export function universeLabel(id: string): string {
  return UNIVERSE_OPTIONS.find((u) => u.id === id)?.label ?? id;
}

export function universeShort(id: string): string {
  return UNIVERSE_OPTIONS.find((u) => u.id === id)?.short ?? id;
}

export const WINDOW_OPTIONS = [30, 63, 126] as const;

export const HEIGHT_OPTIONS: { id: HeightMode; label: string; short: string; unit: string; explanation: string }[] = [
  {
    id: "returns",
    label: "Cumulative return",
    short: "Return",
    unit: "%",
    explanation: "Height is the cumulative return since the first date in the window.",
  },
  {
    id: "volatility",
    label: "Rolling volatility",
    short: "Volatility",
    unit: "% ann.",
    explanation: "Height is 10-session rolling realised volatility of daily changes, annualised (×√252).",
  },
];

export function heightOption(mode: HeightMode) {
  return HEIGHT_OPTIONS.find((o) => o.id === mode) ?? HEIGHT_OPTIONS[0];
}

/**
 * Rolling annualised realised volatility (%) for a normalised series.
 * Same length as the input. With fewer than two daily returns the value is 0;
 * while the window fills, all returns available so far are used.
 */
export function rollingVol(series: number[], window = ROLLING_WINDOW): number[] {
  const n = series.length;
  const out = new Array<number>(n).fill(0);
  if (n < 2) return out;
  const rets: number[] = [];
  let firstValid: number | null = null;
  for (let i = 1; i < n; i += 1) {
    const prev = series[i - 1];
    const cur = series[i];
    const r = Number.isFinite(prev) && Number.isFinite(cur) && prev !== 0 ? cur / prev - 1 : 0;
    rets.push(r);
    if (rets.length < 2) {
      out[i] = NaN;
      continue;
    }
    const slice = rets.slice(Math.max(0, rets.length - window));
    const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
    const variance = slice.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (slice.length - 1);
    const value = Math.sqrt(Math.max(0, variance)) * Math.sqrt(252) * 100;
    out[i] = value;
    if (firstValid === null) firstValid = value;
  }
  const fill = firstValid ?? 0;
  for (let i = 0; i < n; i += 1) {
    if (!Number.isFinite(out[i])) out[i] = fill;
  }
  return out;
}

export type TerrainGrid = {
  assets: TerrainAsset[];
  dates: string[];
  rows: number;
  cols: number;
  /** Display units in the active height mode: [assetRow][dateCol]. */
  height: number[][];
  /** Cumulative return (%) at each point. Always drives colour. */
  ret: number[][];
  /** Rolling 10-session annualised volatility (%) at each point. */
  vol: number[][];
  heightMode: HeightMode;
  heightMin: number;
  heightMax: number;
  heightMaxAbs: number;
  retMin: number;
  retMax: number;
  retAbsMax: number;
  volMax: number;
};

export function buildTerrainGrid(data: TerrainResponse, mode: HeightMode): TerrainGrid | null {
  const dates = Array.isArray(data.dates) ? data.dates : [];
  const n = dates.length;
  if (n < 2) return null;
  const assets = (data.assets || []).filter((a) => Array.isArray(a.series) && a.series.length === n);
  if (assets.length === 0) return null;

  const ret = assets.map((a) => a.series.map((v) => (v / 100 - 1) * 100));
  const vol = assets.map((a) => rollingVol(a.series, ROLLING_WINDOW));
  const height = mode === "returns" ? ret : vol;

  let hMin = Infinity;
  let hMax = -Infinity;
  let rMin = Infinity;
  let rMax = -Infinity;
  let vMax = 0;
  for (let a = 0; a < assets.length; a += 1) {
    for (let i = 0; i < n; i += 1) {
      const h = height[a][i];
      if (Number.isFinite(h)) {
        if (h < hMin) hMin = h;
        if (h > hMax) hMax = h;
      }
      const r = ret[a][i];
      if (Number.isFinite(r)) {
        if (r < rMin) rMin = r;
        if (r > rMax) rMax = r;
      }
      const v = vol[a][i];
      if (Number.isFinite(v) && v > vMax) vMax = v;
    }
  }
  if (!Number.isFinite(hMin)) hMin = 0;
  if (!Number.isFinite(hMax)) hMax = 0;
  if (!Number.isFinite(rMin)) rMin = 0;
  if (!Number.isFinite(rMax)) rMax = 0;

  const heightMaxAbs =
    mode === "returns" ? Math.max(Math.abs(hMin), Math.abs(hMax), 1.2) : Math.max(hMax, 0.5);
  const retAbsMax = Math.max(Math.abs(rMin), Math.abs(rMax), 1.2);

  return {
    assets,
    dates,
    rows: assets.length,
    cols: n,
    height,
    ret,
    vol,
    heightMode: mode,
    heightMin: hMin,
    heightMax: hMax,
    heightMaxAbs,
    retMin: rMin,
    retMax: rMax,
    retAbsMax,
    volMax: Math.max(vMax, 0.5),
  };
}

/** Map a height value (display units) to world Y. Return terrain is centred on 0; volatility rises from 0. */
export function heightToWorld(h: number, grid: TerrainGrid): number {
  if (!Number.isFinite(h)) return 0;
  if (grid.heightMode === "returns") {
    const t = Math.max(-1.15, Math.min(1.15, h / grid.heightMaxAbs));
    return t * RET_HEIGHT_WORLD;
  }
  const t = Math.max(0, Math.min(1.15, h / grid.heightMaxAbs));
  return t * VOL_HEIGHT_WORLD;
}

/** Bilinear sample of a [row][col] matrix at u (time 0..1) and v (asset 0..1). */
export function sampleGrid(matrix: number[][], u: number, v: number): number {
  const rows = matrix.length;
  if (rows === 0) return 0;
  const cols = matrix[0].length;
  if (cols === 0) return 0;
  const cf = Math.min(1, Math.max(0, u)) * (cols - 1);
  const rf = Math.min(1, Math.max(0, v)) * (rows - 1);
  const c0 = Math.floor(cf);
  const c1 = Math.min(cols - 1, c0 + 1);
  const r0 = Math.floor(rf);
  const r1 = Math.min(rows - 1, r0 + 1);
  const fc = cf - c0;
  const fr = rf - r0;
  const top = matrix[r0][c0] * (1 - fc) + matrix[r0][c1] * fc;
  const bottom = matrix[r1][c0] * (1 - fc) + matrix[r1][c1] * fc;
  return top * (1 - fr) + bottom * fr;
}

export type TerrainCell = {
  row: number;
  col: number;
  symbol: string;
  name: string;
  date: string;
  cumulativeReturn: number;
  rollingVol: number;
  heightValue: number;
  isDemo: boolean;
  sourceLabel?: string | null;
};

export function clampPick(grid: TerrainGrid, row: number, col: number): TerrainPick {
  return {
    row: Math.max(0, Math.min(grid.rows - 1, row)),
    col: Math.max(0, Math.min(grid.cols - 1, col)),
  };
}

export function terrainCell(grid: TerrainGrid, row: number, col: number): TerrainCell {
  const p = clampPick(grid, row, col);
  const asset = grid.assets[p.row];
  return {
    row: p.row,
    col: p.col,
    symbol: asset.symbol,
    name: asset.name,
    date: grid.dates[p.col],
    cumulativeReturn: grid.ret[p.row][p.col],
    rollingVol: grid.vol[p.row][p.col],
    heightValue: grid.height[p.row][p.col],
    isDemo: Boolean(asset.is_demo),
    sourceLabel: asset.source_label ?? null,
  };
}

/** Biggest absolute movers over the window (marked with glow markers on the surface). */
export function terrainMovers(grid: TerrainGrid, count = 3): { row: number; symbol: string; returnsPct: number }[] {
  return grid.assets
    .map((a, row) => ({ row, symbol: a.symbol, returnsPct: a.returns_pct }))
    .sort((a, b) => Math.abs(b.returnsPct) - Math.abs(a.returnsPct))
    .slice(0, count);
}

export function terrainLeaders(grid: TerrainGrid, count = 3): TerrainAsset[] {
  return grid.assets
    .slice()
    .sort((a, b) => b.returns_pct - a.returns_pct)
    .slice(0, count);
}

export function terrainLaggards(grid: TerrainGrid, count = 3): TerrainAsset[] {
  return grid.assets
    .slice()
    .sort((a, b) => a.returns_pct - b.returns_pct)
    .slice(0, count);
}

export function formatTerrainDate(iso: string): string {
  if (!iso) return "";
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
}

export function formatTerrainDateLong(iso: string): string {
  if (!iso) return "";
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

export function signedPct(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value > 0 ? "+" : ""}${value.toFixed(digits)}%`;
}

export function plainPct(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value.toFixed(digits)}%`;
}

/** Legend wording for the active height mode. */
export function heightRangeText(grid: TerrainGrid): string {
  if (grid.heightMode === "returns") {
    return `${signedPct(grid.heightMin, 1)} to ${signedPct(grid.heightMax, 1)}`;
  }
  return `${plainPct(grid.heightMin, 1)} to ${plainPct(grid.heightMax, 1)} ann.`;
}
