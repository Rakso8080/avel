/**
 * Market Intelligence Network — pure helpers and deterministic 3D layout.
 *
 * Composition (deliberate, not random):
 *  - the focus asset sits at the centre,
 *  - its sector hub sits between the focus and the peer arc on the left,
 *  - peers form a vertical arc on the left,
 *  - market / macro context nodes (benchmark, currency, geography, rates, macro)
 *    form a mirrored arc on the right.
 * Coordinates are derived only from node kinds and ids, so a refresh keeps the
 * same layout and the user never loses orientation.
 */
import type { NetworkEdge, NetworkNode } from "@/lib/viz/types";

export type Vec3 = [number, number, number];

export type LinkFilter = "all" | "classification" | "comovement";

export type EdgeVisualKind = "focus-sector" | "focus-peer" | "peer-sector" | "focus-ref";

export type LaidOutNode = {
  node: NetworkNode;
  position: Vec3;
  radius: number;
  side: "center" | "left" | "right" | "none";
  labelDir: "above" | "below";
};

export type LaidOutEdge = {
  edge: NetworkEdge;
  a: Vec3;
  b: Vec3;
  kind: EdgeVisualKind;
  /** 90-session Pearson co-movement attached by the backend, when computed. */
  correlation: number | null;
  touchesFocus: boolean;
};

export const REFERENCE_KINDS = ["index", "currency", "country", "rates", "macro"] as const;

export function kindLabel(kind: string): string {
  switch (kind) {
    case "focus":
      return "Focus asset";
    case "sector":
      return "Sector";
    case "peer":
      return "Peer";
    case "index":
      return "Benchmark";
    case "currency":
      return "Currency";
    case "country":
      return "Geography";
    case "rates":
      return "Rates";
    case "macro":
      return "Macro";
    default:
      return "Node";
  }
}

export function nodeCorrelation(node: NetworkNode): number | null {
  const v = node.correlation_90d;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function isDemoNode(node: NetworkNode): boolean {
  return Boolean(node.is_demo ?? node.quote?.is_demo);
}

export function edgeKind(edge: NetworkEdge, byId: Map<string, NetworkNode>): EdgeVisualKind {
  const a = byId.get(edge.source)?.kind;
  const b = byId.get(edge.target)?.kind;
  const has = (k: string) => a === k || b === k;
  if (has("focus") && has("sector")) return "focus-sector";
  if (has("focus") && has("peer")) return "focus-peer";
  if (has("peer") && has("sector")) return "peer-sector";
  return "focus-ref";
}

function hashString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Small deterministic pseudo-random in [-0.5, 0.5] from a string key. */
function jitter(key: string, salt: number): number {
  const h = hashString(`${key}:${salt}`);
  return ((h % 1000) / 1000) - 0.5;
}

export function layoutNetwork(
  nodes: NetworkNode[],
  edges: NetworkEdge[],
): { nodes: LaidOutNode[]; edges: LaidOutEdge[] } {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const positions = new Map<string, Vec3>();
  const radii = new Map<string, number>();
  const sides = new Map<string, LaidOutNode["side"]>();
  const labelDirs = new Map<string, LaidOutNode["labelDir"]>();

  const set = (id: string, pos: Vec3, radius: number, side: LaidOutNode["side"], labelDir: LaidOutNode["labelDir"]) => {
    positions.set(id, pos);
    radii.set(id, radius);
    sides.set(id, side);
    labelDirs.set(id, labelDir);
  };

  // Focus at the centre.
  set("focus", [0, 0.02, 0], 0.34, "center", "below");

  const peers = nodes.filter((n) => n.kind === "peer");
  const sector = nodes.find((n) => n.kind === "sector") ?? null;
  const reference = nodes
    .filter((n) => (REFERENCE_KINDS as readonly string[]).includes(n.kind))
    .sort((a, b) => (REFERENCE_KINDS as readonly string[]).indexOf(a.kind) - (REFERENCE_KINDS as readonly string[]).indexOf(b.kind));
  const extras = nodes.filter((n) => n.kind !== "focus" && n.kind !== "peer" && n.kind !== "sector" && !(REFERENCE_KINDS as readonly string[]).includes(n.kind));
  const rightNodes = [...reference, ...extras];

  // Left arc: peers. Vertical ellipse opening towards the focus.
  const nPeers = peers.length;
  peers.forEach((node, i) => {
    const t = nPeers === 1 ? 0.5 : i / (nPeers - 1);
    const angle = Math.PI + (-0.95 + 1.9 * t);
    const radius = 2.72 + (i % 2 === 0 ? -0.08 : 0.18);
    const x = -0.5 + Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius * 0.66;
    const z = 0.42 - 0.85 * t + (i % 2 === 0 ? -0.12 : 0.22) + jitter(node.id, 1) * 0.14;
    const rho = Math.min(1, Math.abs(nodeCorrelation(node) ?? 0));
    set(node.id, [x, y, z], 0.115 + 0.055 * rho, "left", "above");
  });

  // Sector hub sits in front-left, between the focus and the peer fan.
  if (sector) {
    set(sector.id, [-1.38, 0.3, 0.98], 0.21, "none", "above");
  }

  // Right arc: market and macro context. Order is stable (benchmark, currency,
  // geography, rates, macro) so the arc reads top to bottom.
  const nRight = rightNodes.length;
  rightNodes.forEach((node, i) => {
    const t = nRight === 1 ? 0.5 : i / (nRight - 1);
    const angle = -0.98 + 1.96 * t;
    const radius = 2.8 + (i % 2 === 0 ? -0.06 : 0.2);
    const x = 0.5 + Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius * 0.64;
    const z = 0.36 - 0.78 * t + (i % 2 === 0 ? 0.14 : -0.22) + jitter(node.id, 2) * 0.14;
    const base = node.kind === "index" ? 0.175 : node.kind === "rates" ? 0.16 : node.kind === "macro" ? 0.135 : 0.15;
    const rho = Math.min(1, Math.abs(nodeCorrelation(node) ?? 0));
    const bonus = node.kind === "index" || node.kind === "rates" ? 0.022 * rho : 0;
    set(node.id, [x, y, z], base + bonus, "right", "above");
  });

  // Safety net for unexpected node kinds.
  nodes.forEach((node, i) => {
    if (positions.has(node.id)) return;
    const angle = (i / Math.max(1, nodes.length)) * Math.PI * 2;
    set(node.id, [Math.cos(angle) * 2.7, Math.sin(angle) * 2.7 * 0.6, -0.4], 0.13, "none", "above");
  });

  const laidNodes: LaidOutNode[] = nodes.map((node) => ({
    node,
    position: positions.get(node.id) as Vec3,
    radius: radii.get(node.id) ?? 0.14,
    side: sides.get(node.id) ?? "none",
    labelDir: labelDirs.get(node.id) ?? "above",
  }));

  const laidEdges: LaidOutEdge[] = [];
  for (const edge of edges) {
    const a = positions.get(edge.source);
    const b = positions.get(edge.target);
    if (!a || !b) continue;
    const kind = edgeKind(edge, byId);
    // Co-movement is measured between the focus asset and the linked instrument.
    // Peer -> sector classification links carry no co-movement of their own.
    const computed =
      kind !== "peer-sector" && typeof edge.correlation === "number" && Number.isFinite(edge.correlation)
        ? edge.correlation
        : null;
    laidEdges.push({
      edge,
      a,
      b,
      kind,
      correlation: computed,
      touchesFocus: edge.source === "focus" || edge.target === "focus",
    });
  }

  return { nodes: laidNodes, edges: laidEdges };
}
