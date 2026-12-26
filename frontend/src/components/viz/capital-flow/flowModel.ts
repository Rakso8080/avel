/**
 * Capital Flow — pure helpers shared by the scene and the page.
 *
 * Everything here works from the real flow payload in GET /api/world/overview.
 * Flows are illustrative: momentum arcs are a computed proxy from 1-week index
 * return gaps, trade corridors are reference routes with benchmark-linked
 * intensity. No function invents a measured capital flow.
 */
import { latLonToVec3 } from "@/components/world/worldData";
import type { WorldFlow } from "@/components/world/worldData";
import type { VizPalette } from "@/lib/viz/types";

export type FlowKind = "momentum" | "energy" | "metals" | "agriculture";
export type FlowLayer = "both" | "momentum" | "trade";
export type KeyedFlow = WorldFlow & { key: string };

export type KindMeta = {
  label: string;
  short: string;
  role: "proxy" | "reference";
  roleLabel: string;
  blurb: string;
};

export const FLOW_KIND_ORDER: FlowKind[] = ["momentum", "energy", "metals", "agriculture"];

export const KIND_META: Record<string, KindMeta> = {
  momentum: {
    label: "Momentum proxy",
    short: "Momentum",
    role: "proxy",
    roleLabel: "Proxy",
    blurb: "Computed proxy from the 1-week index return gap. Direction points from the lagging market to the leading market.",
  },
  energy: {
    label: "Energy corridor",
    short: "Energy",
    role: "reference",
    roleLabel: "Reference",
    blurb: "Reference energy trade route. Intensity follows the average daily move of linked energy benchmarks.",
  },
  metals: {
    label: "Metals corridor",
    short: "Metals",
    role: "reference",
    roleLabel: "Reference",
    blurb: "Reference metals trade route. Intensity follows the average daily move of linked metals benchmarks.",
  },
  agriculture: {
    label: "Agriculture corridor",
    short: "Agriculture",
    role: "reference",
    roleLabel: "Reference",
    blurb: "Reference agriculture trade route. Intensity follows the average daily move of linked soft-commodity benchmarks.",
  },
};

export function kindMeta(kind: string): KindMeta {
  return (
    KIND_META[kind] ?? {
      label: "Reference corridor",
      short: "Corridor",
      role: "reference",
      roleLabel: "Reference",
      blurb: "Reference corridor.",
    }
  );
}

/** Arc colour follows the active visualisation palette but keeps the four kinds distinct. */
export function kindColor(kind: string, palette: VizPalette): string {
  switch (kind) {
    case "momentum":
      return palette.accent2;
    case "energy":
      return palette.hot;
    case "metals":
      return palette.cool;
    case "agriculture":
      return palette.up;
    default:
      return palette.accent;
  }
}

/** Stable key for a flow across 60-second refreshes and filter changes. */
export function flowKey(flow: WorldFlow, index: number): string {
  const f = flow.from;
  const t = flow.to;
  return `${flow.kind}|${flow.label}|${f.lat.toFixed(2)},${f.lon.toFixed(2)}->${t.lat.toFixed(2)},${t.lon.toFixed(2)}|${index}`;
}

export function keyFlows(flows: WorldFlow[]): KeyedFlow[] {
  return flows.map((flow, index) => ({ ...flow, key: flowKey(flow, index) }));
}

export function clampStrength(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0.25;
  return Math.min(1, Math.max(0.1, value));
}

/** Filter flows by the only dimensions the payload supports: layer, kind and strength. */
export function filterFlows(
  flows: KeyedFlow[],
  layer: FlowLayer,
  kinds: Record<string, boolean>,
  minStrength: number,
): KeyedFlow[] {
  return flows
    .filter((flow) => {
      if (layer === "momentum" && flow.kind !== "momentum") return false;
      if (layer === "trade" && flow.kind === "momentum") return false;
      if (flow.kind in KIND_META && kinds[flow.kind] === false) return false;
      return clampStrength(flow.strength) >= minStrength - 1e-9;
    })
    .sort((a, b) => clampStrength(b.strength) - clampStrength(a.strength));
}

export function formatFlowValue(flow: Pick<WorldFlow, "value" | "unit">): string {
  if (flow.value === null || flow.value === undefined || !Number.isFinite(flow.value)) return "unavailable";
  if (flow.unit === "pp") return `${flow.value.toFixed(2)} pp`;
  if (flow.unit === "%") return `${flow.value.toFixed(2)}%`;
  return `${flow.value}${flow.unit ? ` ${flow.unit}` : ""}`;
}

type FlowPoint = { lat: number; lon: number; code?: string; name?: string };

/**
 * Readable route names. Points with a name or code use it; unnamed corridor
 * points fall back to the label text (e.g. "Gulf → East Asia energy"), then to
 * coordinates. Nothing is invented beyond what the payload carries.
 */
export function routeEnds(flow: Pick<WorldFlow, "from" | "to" | "label">): { from: string; to: string } {
  const named = (p: FlowPoint): string | null => p.name || p.code || null;
  const coords = (p: FlowPoint) => `${p.lat.toFixed(1)}°, ${p.lon.toFixed(1)}°`;
  const a = named(flow.from as FlowPoint);
  const b = named(flow.to as FlowPoint);
  if (a && b) return { from: a, to: b };
  const parts = (flow.label || "").split(/\s+→\s+|\s+leads\s+/);
  if (parts.length === 2 && parts[0].trim() && parts[1].trim()) {
    return { from: parts[0].trim(), to: parts[1].trim() };
  }
  return {
    from: a ?? coords(flow.from as FlowPoint),
    to: b ?? coords(flow.to as FlowPoint),
  };
}

/** Geographic midpoint (on the sphere) of an arc — used to aim the globe at the selected flow. */
export function flowMidpoint(flow: Pick<WorldFlow, "from" | "to">): { lat: number; lon: number } {
  const a = latLonToVec3(flow.from.lat, flow.from.lon, 1);
  const b = latLonToVec3(flow.to.lat, flow.to.lon, 1);
  let x = a[0] + b[0];
  let y = a[1] + b[1];
  let z = a[2] + b[2];
  const len = Math.hypot(x, y, z) || 1;
  x /= len;
  y /= len;
  z /= len;
  return {
    lat: (Math.asin(Math.max(-1, Math.min(1, y))) * 180) / Math.PI,
    lon: (Math.atan2(-z, x) * 180) / Math.PI,
  };
}

export const DEFAULT_KINDS: Record<string, boolean> = {
  momentum: true,
  energy: true,
  metals: true,
  agriculture: true,
};
