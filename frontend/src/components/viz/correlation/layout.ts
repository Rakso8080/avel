/**
 * Market Correlation Universe — universes, correlation helpers and the pure 3D
 * embedding.
 *
 * The layout is a deterministic SMACOF (stress majorization) embedding: each
 * pair of assets is placed so its 3D distance approximates
 * d = sqrt(2 * (1 - rho)), the Euclidean distance implied by the correlation
 * matrix. Perfectly correlated assets end up close; assets that move against
 * each other end up far apart. Nothing is random at render time: the starting
 * guess comes from a seeded PRNG of the symbol list, so a reload reproduces the
 * exact same cloud.
 */
import type { VizPalette } from "@/lib/viz/types";

export type CorrUniverseId = "cross-asset" | "us-equities" | "crypto" | "indices" | "fx-metals";

export type CorrUniverse = {
  id: CorrUniverseId;
  name: string;
  hint: string;
  symbols: string[];
};

export const CORR_UNIVERSES: CorrUniverse[] = [
  {
    id: "cross-asset",
    name: "Cross-asset",
    hint: "Indices, megacaps, FX, metals, oil, crypto and the 10-year yield",
    symbols: ["SPX", "NDX", "AAPL", "NVDA", "XOM", "EURUSD", "USDJPY", "XAUUSD", "WTI", "BTC", "ETH", "US10Y"],
  },
  {
    id: "us-equities",
    name: "US equities",
    hint: "Large US-listed companies across technology, energy, financials and consumer",
    symbols: ["AAPL", "MSFT", "NVDA", "AVGO", "AMD", "TSM", "GOOGL", "META", "AMZN", "TSLA", "JPM", "XOM"],
  },
  {
    id: "crypto",
    name: "Crypto",
    hint: "Major digital assets tracked in the catalog",
    symbols: ["BTC", "ETH", "SOL", "BNB", "XRP", "ADA", "DOGE", "AVAX", "LINK", "LTC"],
  },
  {
    id: "indices",
    name: "Global indices",
    hint: "Headline equity benchmarks across the Americas, Europe and Asia-Pacific",
    symbols: ["SPX", "NDX", "DJI", "RUT", "FTSE", "DAX", "CAC", "STOXX50E", "N225", "HSI", "SHCOMP", "KOSPI"],
  },
  {
    id: "fx-metals",
    name: "FX & metals",
    hint: "Major currency pairs with gold, silver and crude oil",
    symbols: ["EURUSD", "GBPUSD", "USDJPY", "USDCHF", "AUDUSD", "USDCAD", "NZDUSD", "EURGBP", "EURJPY", "USDCNH", "XAUUSD", "XAGUSD", "WTI"],
  },
];

export const DEFAULT_UNIVERSE_ID: CorrUniverseId = "cross-asset";
export const CORR_WINDOWS = [30, 90, 180] as const;
export type CorrWindow = (typeof CORR_WINDOWS)[number];
export const CORR_THRESHOLDS = [0.15, 0.3, 0.5] as const;
export type CorrThreshold = (typeof CORR_THRESHOLDS)[number];

export function universeById(id: CorrUniverseId): CorrUniverse {
  return CORR_UNIVERSES.find((u) => u.id === id) ?? CORR_UNIVERSES[0];
}

/* ── Asset-class colour language ─────────────────────────────────────────── */

export type CorrClassGroup = "equity" | "index" | "crypto" | "forex" | "commodity" | "rates";

export const CLASS_LEGEND: { id: CorrClassGroup; label: string; short: string; sample: string }[] = [
  { id: "equity", label: "Equities", short: "Eq", sample: "equity" },
  { id: "index", label: "Indices", short: "Idx", sample: "index" },
  { id: "crypto", label: "Crypto", short: "Cry", sample: "crypto" },
  { id: "forex", label: "Forex", short: "FX", sample: "forex" },
  { id: "commodity", label: "Commodities", short: "Com", sample: "commodity" },
  { id: "rates", label: "Rates & macro", short: "Rates", sample: "bond" },
];

export function classGroup(assetClass: string): CorrClassGroup {
  switch (assetClass) {
    case "equity":
      return "equity";
    case "index":
      return "index";
    case "crypto":
      return "crypto";
    case "forex":
      return "forex";
    case "commodity":
      return "commodity";
    default:
      return "rates";
  }
}

/** Node colour from the active palette: equities accent, indices cool, crypto accent2, forex up, commodities hot, rates neutral. */
export function classColor(assetClass: string, palette: VizPalette): string {
  switch (classGroup(assetClass)) {
    case "equity":
      return palette.accent;
    case "index":
      return palette.cool;
    case "crypto":
      return palette.accent2;
    case "forex":
      return palette.up;
    case "commodity":
      return palette.hot;
    default:
      return palette.neutral;
  }
}

/* ── Deterministic embedding ─────────────────────────────────────────────── */

export type Vec3 = [number, number, number];

export type EmbedResult = {
  positions: Record<string, Vec3>;
  radius: number;
  /** Kruskal stress-1 (lower is a better fit between 3D distances and correlation distance). */
  stress: number;
  iterations: number;
};

export function hashString(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Correlation distance: 0 for rho = 1, sqrt(2) for rho = 0, 2 for rho = -1. Missing values get a neutral 1.0. */
export function correlationDistance(rho: number | null | undefined): number {
  const v = finiteNumber(rho);
  if (v === null) return 1.0;
  const r = Math.max(-1, Math.min(1, v));
  return Math.sqrt(Math.max(0, 2 * (1 - r)));
}

function pairRho(matrix: (number | null)[][] | null | undefined, i: number, j: number): number | null {
  if (!matrix || !matrix.length) return null;
  const a = finiteNumber(matrix[i]?.[j]);
  if (a !== null) return a;
  const b = finiteNumber(matrix[j]?.[i]);
  return b;
}

function centerInPlace(X: Float64Array, n: number): void {
  let mx = 0;
  let my = 0;
  let mz = 0;
  for (let i = 0; i < n; i += 1) {
    mx += X[i * 3];
    my += X[i * 3 + 1];
    mz += X[i * 3 + 2];
  }
  mx /= n;
  my /= n;
  mz /= n;
  for (let i = 0; i < n; i += 1) {
    X[i * 3] -= mx;
    X[i * 3 + 1] -= my;
    X[i * 3 + 2] -= mz;
  }
}

/**
 * Embed assets in 3D so that Euclidean distance tracks correlation distance.
 * Deterministic for a given symbol order and matrix.
 */
export function embedCorrelation(
  symbols: string[],
  matrix: (number | null)[][],
  options: { radius?: number; iterations?: number } = {},
): EmbedResult {
  const n = symbols.length;
  const radius = options.radius ?? 2.75;
  const iterations = Math.max(1, Math.round(options.iterations ?? 280));
  if (n === 0) return { positions: {}, radius, stress: 0, iterations: 0 };
  if (n === 1) return { positions: { [symbols[0]]: [0, 0, 0] }, radius, stress: 0, iterations: 0 };

  // Target distances: small floor keeps perfectly correlated assets visibly separate.
  const delta = new Float64Array(n * n);
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const d = Math.max(0.08, correlationDistance(pairRho(matrix, i, j)));
      delta[i * n + j] = d;
      delta[j * n + i] = d;
    }
  }

  // Deterministic starting cloud inside a small sphere.
  const rng = seededRandom(hashString(`${symbols.join("|")}|corr-embed-v1`));
  const X = new Float64Array(n * 3);
  for (let i = 0; i < n; i += 1) {
    let x = 0;
    let y = 0;
    let z = 0;
    let len = 0;
    for (let attempt = 0; attempt < 8 && len < 1e-4; attempt += 1) {
      x = rng() * 2 - 1;
      y = rng() * 2 - 1;
      z = rng() * 2 - 1;
      len = Math.hypot(x, y, z);
    }
    if (len < 1e-4) {
      x = 1;
      y = 0;
      z = 0;
      len = 1;
    }
    const r = 1.1 + rng() * 1.3;
    X[i * 3] = (x / len) * r;
    X[i * 3 + 1] = (y / len) * r;
    X[i * 3 + 2] = (z / len) * r;
  }
  centerInPlace(X, n);

  const B = new Float64Array(n * n);
  const NX = new Float64Array(n * 3);
  for (let iter = 0; iter < iterations; iter += 1) {
    // Guttman transform: B_ij = -delta_ij / dist_ij (i != j), B_ii = sum_{j != i} delta_ij / dist_ij
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        const dx = X[i * 3] - X[j * 3];
        const dy = X[i * 3 + 1] - X[j * 3 + 1];
        const dz = X[i * 3 + 2] - X[j * 3 + 2];
        const dist = Math.max(1e-9, Math.hypot(dx, dy, dz));
        const b = -delta[i * n + j] / dist;
        B[i * n + j] = b;
        B[j * n + i] = b;
      }
    }
    for (let i = 0; i < n; i += 1) {
      let diag = 0;
      for (let j = 0; j < n; j += 1) {
        if (j !== i) diag -= B[i * n + j];
      }
      B[i * n + i] = diag;
    }
    for (let i = 0; i < n; i += 1) {
      for (let k = 0; k < 3; k += 1) {
        let acc = 0;
        for (let j = 0; j < n; j += 1) acc += B[i * n + j] * X[j * 3 + k];
        NX[i * 3 + k] = acc / n;
      }
    }
    X.set(NX);
    centerInPlace(X, n);
  }

  // Kruskal stress-1 before normalising the scale.
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const dist = Math.hypot(X[i * 3] - X[j * 3], X[i * 3 + 1] - X[j * 3 + 1], X[i * 3 + 2] - X[j * 3 + 2]);
      const diff = dist - delta[i * n + j];
      num += diff * diff;
      den += dist * dist;
    }
  }
  const stress = den > 1e-12 ? Math.sqrt(num / den) : 0;

  // Normalise to the requested display radius.
  let maxR = 0;
  for (let i = 0; i < n; i += 1) {
    maxR = Math.max(maxR, Math.hypot(X[i * 3], X[i * 3 + 1], X[i * 3 + 2]));
  }
  const scale = maxR > 1e-9 ? radius / maxR : 1;
  const positions: Record<string, Vec3> = {};
  for (let i = 0; i < n; i += 1) {
    positions[symbols[i]] = [
      Math.round(X[i * 3] * scale * 1e4) / 1e4,
      Math.round(X[i * 3 + 1] * scale * 1e4) / 1e4,
      Math.round(X[i * 3 + 2] * scale * 1e4) / 1e4,
    ];
  }
  return { positions, radius, stress: Math.round(stress * 1e4) / 1e4, iterations };
}

/* ── Pair and ranking helpers ────────────────────────────────────────────── */

export type CorrPair = { a: string; b: string; rho: number };
export type CorrLink = { symbol: string; rho: number };

/** All finite pairs, sorted by absolute correlation (strongest first), then by symbol. */
export function allPairs(symbols: string[], matrix: (number | null)[][]): CorrPair[] {
  const out: CorrPair[] = [];
  for (let i = 0; i < symbols.length; i += 1) {
    for (let j = i + 1; j < symbols.length; j += 1) {
      const rho = pairRho(matrix, i, j);
      if (rho !== null) out.push({ a: symbols[i], b: symbols[j], rho });
    }
  }
  out.sort((x, y) => Math.abs(y.rho) - Math.abs(x.rho) || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
  return out;
}

/** Pairs whose absolute correlation is at or above the threshold (positive and negative links). */
export function pairsAtOrAbove(symbols: string[], matrix: (number | null)[][], threshold: number): CorrPair[] {
  return allPairs(symbols, matrix).filter((p) => Math.abs(p.rho) >= threshold);
}

/** One asset's finite correlations with every other asset, ranked by absolute value. */
export function correlationsFor(symbols: string[], matrix: (number | null)[][], focus: string): CorrLink[] {
  const idx = symbols.indexOf(focus);
  if (idx < 0) return [];
  const out: CorrLink[] = [];
  for (let j = 0; j < symbols.length; j += 1) {
    if (j === idx) continue;
    const rho = pairRho(matrix, idx, j);
    if (rho !== null) out.push({ symbol: symbols[j], rho });
  }
  out.sort((x, y) => Math.abs(y.rho) - Math.abs(x.rho) || x.symbol.localeCompare(y.symbol));
  return out;
}

/** Strongest positive and negative correlations for one asset (each list ranked by absolute value). */
export function strongestLinks(
  symbols: string[],
  matrix: (number | null)[][],
  focus: string,
  limit = 5,
): { positive: CorrLink[]; negative: CorrLink[]; closest: CorrLink | null; all: CorrLink[] } {
  const all = correlationsFor(symbols, matrix, focus);
  return {
    positive: all.filter((c) => c.rho > 0).slice(0, limit),
    negative: all.filter((c) => c.rho < 0).slice(0, limit),
    closest: all[0] ?? null,
    all,
  };
}

/** Sum of absolute correlations per asset: how connected each node is in the universe. */
export function networkStrength(symbols: string[], matrix: (number | null)[][]): Record<string, number> {
  const strength: Record<string, number> = {};
  for (const s of symbols) strength[s] = 0;
  for (let i = 0; i < symbols.length; i += 1) {
    for (let j = i + 1; j < symbols.length; j += 1) {
      const rho = pairRho(matrix, i, j);
      if (rho === null) continue;
      strength[symbols[i]] = (strength[symbols[i]] ?? 0) + Math.abs(rho);
      strength[symbols[j]] = (strength[symbols[j]] ?? 0) + Math.abs(rho);
    }
  }
  return strength;
}
