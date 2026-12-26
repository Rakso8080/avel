/**
 * Sector Rotation Universe — pure layout, colour and formatting helpers.
 *
 * The backend computes each sector's equal-weight returns, relative strength
 * versus the benchmark (1M) and momentum change (1M relative strength minus 1W
 * relative strength). This module only maps those real values onto the arena:
 *
 *   x  = relative strength vs benchmark over 1 month   (+ right)
 *   z  = momentum change                               (+ momentum → far / top)
 *   y  = 1-month sector return                         (+ up, − below zero plane)
 *
 * RRG-style quadrant semantics: positive relative strength + positive momentum
 * maps to the Leading quadrant (right / far). Nothing here invents data.
 */
import type { SectorRow, VizPalette } from "@/lib/viz/types";

export type ColourMode = "quadrant" | "day";
export type QuadrantId = "Leading" | "Weakening" | "Improving" | "Lagging" | "Unknown";

export const QUADRANT_ORDER: QuadrantId[] = ["Leading", "Weakening", "Improving", "Lagging"];

export const QUADRANT_INFO: Record<QuadrantId, { name: string; short: string; description: string; signs: string }> = {
  Leading: {
    name: "Leading",
    short: "RS + · momentum +",
    description:
      "Ahead of the benchmark over one month, and that relative strength is still rising versus a week ago. Historically this is the strongest quadrant, but it describes past behaviour only.",
    signs: "RS + · momentum +",
  },
  Weakening: {
    name: "Weakening",
    short: "RS + · momentum −",
    description:
      "Still ahead of the benchmark over one month, but relative strength has slipped versus a week ago. The lead is getting smaller.",
    signs: "RS + · momentum −",
  },
  Improving: {
    name: "Improving",
    short: "RS − · momentum +",
    description:
      "Behind the benchmark over one month, but relative strength is recovering versus a week ago. The gap is closing.",
    signs: "RS − · momentum +",
  },
  Lagging: {
    name: "Lagging",
    short: "RS − · momentum −",
    description:
      "Behind the benchmark over one month, and relative strength has weakened further versus a week ago. This is the weakest quadrant on both measures.",
    signs: "RS − · momentum −",
  },
  Unknown: {
    name: "Unknown",
    short: "Not enough history",
    description: "Relative strength or momentum could not be computed from the available price history.",
    signs: "n/a",
  },
};

/* ── Arena geometry constants ─────────────────────────────────────────────── */

export const X_RANGE = 3.9;
export const Z_RANGE = 3.35;
export const H_RANGE = 1.85;
export const TOWER_W = 0.46;
export const TOWER_D = 0.46;
export const MIN_SEPARATION = 0.78;
const MIN_QUADRANT_OFFSET = 0.24;

export type LaidOutSector = {
  sector: string;
  short: string;
  row: SectorRow;
  quadrant: QuadrantId;
  /** Arena x in world units: relative strength (1M) vs benchmark. */
  x: number;
  /** Arena z in world units: negative momentum change → far/top of the screen. */
  z: number;
  /** Signed tower height in world units (positive up, negative below the zero plane). */
  height: number;
  /** World radius of the base ring, from the voronoi-free relaxation. */
  ringRadius: number;
  /** True for the three sectors with the largest absolute 1-month return. */
  labelPriority: boolean;
};

export type SectorLayout = {
  items: LaidOutSector[];
  bySector: Record<string, LaidOutSector>;
  maxRS: number;
  maxMom: number;
  maxAbs1m: number;
  demoCount: number;
};

const FALLBACK_QUADRANT: Record<string, QuadrantId> = {
  leading: "Leading",
  weakening: "Weakening",
  improving: "Improving",
  lagging: "Lagging",
  unknown: "Unknown",
};

export function quadrantOf(raw: string | null | undefined): QuadrantId {
  return FALLBACK_QUADRANT[String(raw || "Unknown").toLowerCase()] ?? "Unknown";
}

export function numOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function safe(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function shortSector(name: string): string {
  const key = (name || "").trim();
  const map: Record<string, string> = {
    "Communication Services": "Comm Services",
    "Consumer Discretionary": "Cons Disc",
    "Consumer Staples": "Cons Staples",
    "Information Technology": "Technology",
    "Health Care": "Health Care",
  };
  return map[key] ?? key.replace("Communication Services", "Comm Services");
}

/** RRG quadrant colour from the active palette. */
export function quadrantColour(quadrant: QuadrantId | string, palette: VizPalette): string {
  switch (quadrantOf(String(quadrant))) {
    case "Leading":
      return palette.up;
    case "Weakening":
      return palette.accent2;
    case "Improving":
      return palette.cool;
    case "Lagging":
      return palette.down;
    default:
      return palette.neutral;
  }
}

/** Tower colour for the active colour mode. */
export function sectorColour(row: SectorRow, mode: ColourMode, palette: VizPalette): string {
  if (mode === "day") {
    const chg = numOrNull(row.returns?.["1d"]);
    if (chg === null || Math.abs(chg) < 0.001) return palette.neutral;
    return chg > 0 ? palette.up : palette.down;
  }
  return quadrantColour(row.quadrant, palette);
}

export function countByQuadrant(sectors: SectorRow[]): Record<QuadrantId, number> {
  const counts: Record<QuadrantId, number> = { Leading: 0, Weakening: 0, Improving: 0, Lagging: 0, Unknown: 0 };
  for (const s of sectors) counts[quadrantOf(s.quadrant)] += 1;
  return counts;
}

/**
 * Deterministic 3D arena layout.
 *
 * Each sector starts at (relative strength, momentum) scaled by the maximum
 * absolute value in the payload, then a short pairwise relaxation keeps towers
 * from overlapping. Towers stay inside the half-plane of their true quadrant
 * (when the quadrant is known), so the visual position never contradicts the
 * label. A fixed seed makes the result stable for identical data.
 */
export function buildSectorLayout(sectors: SectorRow[]): SectorLayout {
  const list = Array.isArray(sectors) ? sectors.filter((s) => s && typeof s.sector === "string") : [];
  const maxRS = Math.max(1, ...list.map((s) => Math.abs(safe(s.relative_strength_1m))));
  const maxMom = Math.max(0.5, ...list.map((s) => Math.abs(safe(s.momentum_change))));
  const maxAbs1m = Math.max(1, ...list.map((s) => Math.abs(safe(s.returns?.["1m"]))));

  const items: LaidOutSector[] = list.map((row) => {
    const quadrant = quadrantOf(row.quadrant);
    const known = quadrant !== "Unknown";
    const rs = safe(row.relative_strength_1m);
    const mom = safe(row.momentum_change);
    const signX = rs >= 0 ? 1 : -1;
    const signZ = mom >= 0 ? -1 : 1;

    let x = (rs / maxRS) * X_RANGE;
    let z = -(mom / maxMom) * Z_RANGE;
    if (known) {
      if (Math.abs(x) < MIN_QUADRANT_OFFSET) x = signX * MIN_QUADRANT_OFFSET;
      if (Math.abs(z) < MIN_QUADRANT_OFFSET) z = signZ * MIN_QUADRANT_OFFSET;
      x = clampToHalf(x, signX, X_RANGE + 0.15, MIN_QUADRANT_OFFSET);
      z = clampToHalf(z, signZ, Z_RANGE + 0.15, MIN_QUADRANT_OFFSET);
    } else {
      x = Math.max(-(X_RANGE - 0.4), Math.min(X_RANGE - 0.4, x));
      z = Math.max(-(Z_RANGE - 0.4), Math.min(Z_RANGE - 0.4, z));
    }

    const raw1m = safe(row.returns?.["1m"]);
    let height = (raw1m / maxAbs1m) * H_RANGE;
    if (Math.abs(height) < 0.08) height = raw1m < 0 ? -0.08 : 0.08;

    return {
      sector: row.sector,
      short: shortSector(row.sector),
      row,
      quadrant,
      x,
      z,
      height,
      ringRadius: 0.33,
      labelPriority: false,
    };
  });

  // Pairwise separation relaxation (deterministic, bounded).
  for (let iter = 0; iter < 56; iter += 1) {
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        const a = items[i];
        const b = items[j];
        let dx = b.x - a.x;
        let dz = b.z - a.z;
        let dist = Math.hypot(dx, dz);
        if (dist >= MIN_SEPARATION) continue;
        if (dist < 1e-4) {
          const angle = (i + 1) * 2.399963 + (j + 1) * 1.618034;
          dx = Math.cos(angle) * 0.05;
          dz = Math.sin(angle) * 0.05;
          dist = 0.05;
        }
        const push = (MIN_SEPARATION - dist) / 2 + 0.004;
        const ux = dx / dist;
        const uz = dz / dist;
        a.x -= ux * push;
        a.z -= uz * push;
        b.x += ux * push;
        b.z += uz * push;
      }
    }
    for (const it of items) {
      if (it.quadrant !== "Unknown") {
        const rs = safe(it.row.relative_strength_1m);
        const mom = safe(it.row.momentum_change);
        const signX = rs >= 0 ? 1 : -1;
        const signZ = mom >= 0 ? -1 : 1;
        it.x = clampToHalf(it.x, signX, X_RANGE + 0.15, MIN_QUADRANT_OFFSET);
        it.z = clampToHalf(it.z, signZ, Z_RANGE + 0.15, MIN_QUADRANT_OFFSET);
      } else {
        it.x = Math.max(-(X_RANGE - 0.4), Math.min(X_RANGE - 0.4, it.x));
        it.z = Math.max(-(Z_RANGE - 0.4), Math.min(Z_RANGE - 0.4, it.z));
      }
    }
  }

  // Label priority: three largest absolute 1-month moves.
  const ranked = [...items].sort((a, b) => Math.abs(safe(b.row.returns?.["1m"])) - Math.abs(safe(a.row.returns?.["1m"])));
  ranked.slice(0, 3).forEach((it) => {
    it.labelPriority = true;
  });

  const bySector: Record<string, LaidOutSector> = {};
  for (const it of items) bySector[it.sector] = it;

  return {
    items,
    bySector,
    maxRS,
    maxMom,
    maxAbs1m,
    demoCount: items.filter((it) => it.row.quadrant === "Unknown").length,
  };
}

function clampToHalf(value: number, sign: 1 | -1, maxAbs: number, minAbs: number): number {
  const abs = Math.max(minAbs, Math.min(maxAbs, Math.abs(value)));
  return sign * abs;
}

/* ── Formatting shared by the scene overlays and the page panels ──────────── */

export function signedPct(value: number | null | undefined, digits = 1): string {
  const v = numOrNull(value);
  if (v === null) return "—";
  return `${v > 0 ? "+" : ""}${v.toFixed(digits)}%`;
}

export function plainPct(value: number | null | undefined, digits = 1): string {
  const v = numOrNull(value);
  if (v === null) return "—";
  return `${v.toFixed(digits)}%`;
}

/** Difference between two percentage returns: percentage points. */
export function signedPp(value: number | null | undefined, digits = 1): string {
  const v = numOrNull(value);
  if (v === null) return "—";
  return `${v > 0 ? "+" : ""}${v.toFixed(digits)} pp`;
}

/** Plain prose for AI prompts and panels: "1.2 percentage points". */
export function ppWords(value: number | null | undefined, digits = 1): string {
  const v = numOrNull(value);
  if (v === null) return "unavailable";
  return `${v > 0 ? "+" : ""}${v.toFixed(digits)} percentage points`;
}

export function returnTone(value: number | null | undefined): "up" | "down" | "flat" {
  const v = numOrNull(value);
  if (v === null || Math.abs(v) < 0.0001) return "flat";
  return v > 0 ? "up" : "down";
}
