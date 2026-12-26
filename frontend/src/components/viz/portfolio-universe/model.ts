/**
 * Pure layout helpers for Portfolio Universe.
 *
 * Everything here derives from the real portfolio detail returned by
 * GET /api/portfolios/{id}: allocation weights, holdings, values and prices.
 * No positions, balances or values are invented. The 3D layout only encodes
 * those values: each asset class gets an orbit ring sized by its weight, and
 * each holding sits on its class ring as a body sized by its portfolio weight.
 */
import type { PortfolioDetail } from "@/lib/types";
import type { VizPalette } from "@/lib/viz/types";

export type AssetKey = "equity" | "index" | "crypto" | "forex" | "commodity" | "bond" | "macro" | "cash" | "other";

const CLASS_TO_KEY: Record<string, AssetKey> = {
  equities: "equity",
  equity: "equity",
  stocks: "equity",
  indices: "index",
  index: "index",
  crypto: "crypto",
  forex: "forex",
  commodities: "commodity",
  commodity: "commodity",
  "rates & bonds": "bond",
  bond: "bond",
  bonds: "bond",
  rates: "bond",
  macro: "macro",
  cash: "cash",
  other: "other",
};

export function assetKeyFromClass(raw: string | null | undefined): AssetKey {
  return CLASS_TO_KEY[String(raw || "").trim().toLowerCase()] ?? "other";
}

export function assetKeyFromLabel(label: string | null | undefined): AssetKey {
  return CLASS_TO_KEY[String(label || "").trim().toLowerCase()] ?? "other";
}

export function assetClassLabel(key: AssetKey): string {
  switch (key) {
    case "equity":
      return "Equities";
    case "index":
      return "Indices";
    case "crypto":
      return "Crypto";
    case "forex":
      return "Forex";
    case "commodity":
      return "Commodities";
    case "bond":
      return "Rates & Bonds";
    case "macro":
      return "Macro";
    case "cash":
      return "Cash";
    default:
      return "Other";
  }
}

/** Parse #rrggbb into [r, g, b] (0..255). Returns null for other formats. */
function parseHex(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Linear blend of two hex colours (t=0 → a, t=1 → b). Falls back to `a` when parsing fails. */
export function mixHex(a: string, b: string, t: number): string {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return a;
  const k = Math.max(0, Math.min(1, t));
  const to = (i: number) => Math.round(ca[i] + (cb[i] - ca[i]) * k).toString(16).padStart(2, "0");
  return `#${to(0)}${to(1)}${to(2)}`;
}

/** Palette colour for an asset class. Positive/negative colours stay reserved for returns. */
export function classColor(key: AssetKey, palette: VizPalette): string {
  switch (key) {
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
    case "bond":
      return palette.neutral;
    case "macro":
      return mixHex(palette.cool, palette.neutral, 0.45);
    case "cash":
      return mixHex(palette.neutral, palette.ink, 0.5);
    default:
      return palette.neutral;
  }
}

export type UniverseRing = {
  key: AssetKey;
  label: string;
  color: string;
  weightPct: number;
  value: number;
  /** Orbit radius in scene units; larger weight → wider orbit. */
  radius: number;
  /** Where the first body of this class sits on the ring (radians). */
  angleOffset: number;
  /** Where the class label sits on the ring (radians). */
  labelAngle: number;
};

export type UniverseBody = {
  id: string;
  kind: "holding" | "cash";
  symbol: string;
  name: string;
  classKey: AssetKey;
  classLabel: string;
  color: string;
  weightPct: number;
  value: number;
  /** Sphere radius in scene units (sqrt scaling of weight, clamped). */
  size: number;
  x: number;
  y: number;
  z: number;
  ringRadius: number;
  angle: number;
  phase: number;
  isDemo: boolean;
  holding?: PortfolioDetail["holdings"][number];
};

export type UniverseModel = {
  rings: UniverseRing[];
  bodies: UniverseBody[];
  /** Symbols of the three largest holdings (stable label set for compact views). */
  topIds: string[];
  maxWeight: number;
  totalValue: number;
  holdingsCount: number;
  hasCash: boolean;
  cashWeightPct: number;
};

const GOLDEN_ANGLE = 2.399963229728653;

export const EMPTY_UNIVERSE: UniverseModel = {
  rings: [],
  bodies: [],
  topIds: [],
  maxWeight: 1,
  totalValue: 0,
  holdingsCount: 0,
  hasCash: false,
  cashWeightPct: 0,
};

function buildFromRows(
  detail: PortfolioDetail,
  rows: { key: AssetKey; label: string; weightPct: number; value: number }[],
  palette: VizPalette,
): UniverseModel {
  // Orbit radius follows class weight (larger weight → wider orbit). Rings are
  // kept at least `gap` apart in weight order, and shifted outward as a group
  // when the smallest ring would sit too close to the core, so labels and bodies
  // never stack on top of each other. Weight order is always preserved.
  const activeRows = rows.filter((row) => row.weightPct > 0.005);
  const MIN_R = 1.1;
  const MAX_R = 3.55;
  const GAP = 0.27;
  let radii = activeRows.map((row) => Math.min(MAX_R, Math.max(MIN_R, 1.28 + (row.weightPct / 100) * 2.2)));
  for (let i = 1; i < radii.length; i += 1) radii[i] = Math.min(radii[i], radii[i - 1] - GAP);
  if (radii.length > 0 && radii[radii.length - 1] < MIN_R) {
    const shift = MIN_R - radii[radii.length - 1];
    radii = radii.map((r) => Math.min(MAX_R, r + shift));
    for (let i = radii.length - 2; i >= 0; i -= 1) radii[i] = Math.max(radii[i], radii[i + 1] + GAP);
    const top = radii[0];
    if (top > MAX_R && radii.length > 1) {
      const scale = (MAX_R - MIN_R) / (top - MIN_R);
      radii = radii.map((r) => MIN_R + (r - MIN_R) * scale);
    }
  }
  const rings: UniverseRing[] = [];
  activeRows.forEach((row, idx) => {
    rings.push({
      key: row.key,
      label: row.label,
      color: classColor(row.key, palette),
      weightPct: row.weightPct,
      value: row.value,
      radius: Math.max(1.05, radii[idx] ?? MIN_R),
      angleOffset: 0.62 + idx * 0.83,
      labelAngle: -0.35 + idx * 0.42,
    });
  });

  const ringByKey = new Map<AssetKey, { ring: UniverseRing; index: number }>();
  rings.forEach((ring, index) => ringByKey.set(ring.key, { ring, index }));

  const maxWeight = Math.max(1, ...detail.holdings.map((h) => Math.max(0, h.weight_pct || 0)), ...rings.map((r) => r.weightPct));
  const sizeFor = (weight: number) => {
    const rel = Math.max(0, Math.min(1, weight / maxWeight));
    return Math.min(0.37, 0.1 + Math.sqrt(rel) * 0.27);
  };

  const bodies: UniverseBody[] = [];
  const counters: Record<string, number> = {};
  for (const h of detail.holdings) {
    const key = assetKeyFromClass(h.asset_class);
    const entry = ringByKey.get(key) ?? rings.find((r) => r.key === "other") ?? rings[0];
    if (!entry) continue;
    const ring = "ring" in entry ? entry.ring : entry;
    const ringIndex = "index" in entry ? entry.index : 0;
    const j = counters[key] ?? 0;
    counters[key] = j + 1;
    const angle = ring.angleOffset + j * GOLDEN_ANGLE;
    bodies.push({
      id: h.symbol,
      kind: "holding",
      symbol: h.symbol,
      name: h.name || h.symbol,
      classKey: key,
      classLabel: ring.key === key ? ring.label : assetClassLabel(key),
      color: classColor(key, palette),
      weightPct: Math.max(0, h.weight_pct ?? 0),
      value: h.market_value ?? 0,
      size: sizeFor(Math.max(0, h.weight_pct ?? 0)),
      x: Math.cos(angle) * ring.radius,
      y: 0.06 + 0.07 * Math.sin(angle * 2 + ringIndex),
      z: Math.sin(angle) * ring.radius,
      ringRadius: ring.radius,
      angle,
      phase: ringIndex * 1.3 + j * 0.7,
      isDemo: Boolean(h.is_demo),
      holding: h,
    });
  }

  // Cash is shown as one body on the Cash ring when the backend allocation includes it.
  const cashRing = ringByKey.get("cash");
  let hasCash = false;
  if (cashRing && cashRing.ring.weightPct > 0.005) {
    hasCash = true;
    const ring = cashRing.ring;
    const angle = ring.angleOffset + 0.85;
    bodies.push({
      id: "cash",
      kind: "cash",
      symbol: "Cash",
      name: `Cash (${detail.base_currency || "USD"})`,
      classKey: "cash",
      classLabel: "Cash",
      color: ring.color,
      weightPct: ring.weightPct,
      value: ring.value,
      size: sizeFor(ring.weightPct),
      x: Math.cos(angle) * ring.radius,
      y: 0.04,
      z: Math.sin(angle) * ring.radius,
      ringRadius: ring.radius,
      angle,
      phase: cashRing.index * 1.1,
      isDemo: false,
    });
  }

  const topIds = detail.holdings
    .slice()
    .sort((a, b) => (b.weight_pct ?? 0) - (a.weight_pct ?? 0))
    .slice(0, 3)
    .map((h) => h.symbol);

  return {
    rings,
    bodies,
    topIds,
    maxWeight,
    totalValue: detail.total_value,
    holdingsCount: detail.holdings.length,
    hasCash,
    cashWeightPct: cashRing?.ring.weightPct ?? 0,
  };
}

/** Build the scene model from portfolio detail. Returns EMPTY_UNIVERSE when there is no detail. */
export function buildUniverse(detail: PortfolioDetail | null | undefined, palette: VizPalette): UniverseModel {
  if (!detail) return EMPTY_UNIVERSE;

  let rows = (detail.allocation?.by_class ?? [])
    .filter((r) => r && Number.isFinite(r.value) && Number.isFinite(r.weight_pct) && r.value > 0 && r.weight_pct > 0)
    .map((r) => ({ key: assetKeyFromLabel(r.label), label: r.label || assetClassLabel(assetKeyFromLabel(r.label)), weightPct: r.weight_pct, value: r.value }));

  // Defensive fallback: if the backend sent holdings without class buckets, derive buckets from holdings.
  if (rows.length === 0 && detail.holdings.length > 0) {
    const acc = new Map<AssetKey, { weight: number; value: number }>();
    for (const h of detail.holdings) {
      const key = assetKeyFromClass(h.asset_class);
      const w = Math.max(0, h.weight_pct ?? 0);
      const cur = acc.get(key) ?? { weight: 0, value: 0 };
      acc.set(key, { weight: cur.weight + w, value: cur.value + (h.market_value ?? 0) });
    }
    rows = Array.from(acc.entries())
      .map(([key, v]) => ({ key, label: assetClassLabel(key), weightPct: v.weight, value: v.value }))
      .filter((r) => r.weightPct > 0)
      .sort((a, b) => b.weightPct - a.weightPct);
  }

  // Merge duplicate class keys (e.g. unknown labels mapping to "other") and keep weight order.
  const merged = new Map<AssetKey, { key: AssetKey; label: string; weightPct: number; value: number }>();
  for (const row of rows) {
    const existing = merged.get(row.key);
    if (existing) {
      existing.weightPct += row.weightPct;
      existing.value += row.value;
    } else {
      merged.set(row.key, { ...row });
    }
  }
  const ordered = Array.from(merged.values()).sort((a, b) => b.weightPct - a.weightPct);

  return buildFromRows(detail, ordered, palette);
}

/** True when a body id refers to the cash body. */
export function isCashId(id: string | null | undefined): boolean {
  return id === "cash";
}
