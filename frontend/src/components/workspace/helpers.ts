/**
 * Pure helpers for the command center: IDs, cloning, snapping, alignment
 * guides, default panels and template instantiation. No React imports.
 */
import { VIZ_BY_ID, type VizDefinition } from "@/lib/viz/catalog";
import type { WorkspacePanel, WorkspaceSpec, CommandTemplate, VizId } from "@/lib/viz/types";
import {
  CANVAS_WIDTH,
  DEFAULT_WATCHLIST_SYMBOLS,
  GRID,
  HEADER_H,
  MIN_CANVAS_HEIGHT,
  SYMBOL_FOLLOW_VIZ,
  WIDGET_META,
  type GuideLines,
  type Rect,
  type ResizeMode,
  type WidgetType,
} from "./types";

export function randomId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-3)}`;
}

export function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

export function snapTo(value: number, grid = GRID): number {
  return Math.round(value / grid) * grid;
}

export function uniqueName(base: string, existing: string[]): string {
  const trimmed = base.trim() || "Workspace";
  if (!existing.includes(trimmed)) return trimmed;
  for (let n = 2; n < 99; n += 1) {
    const candidate = `${trimmed} ${n}`;
    if (!existing.includes(candidate)) return candidate;
  }
  return `${trimmed} ${Date.now().toString(36)}`;
}

/* ── Panel creation ──────────────────────────────────────────────────────── */

export function defaultPanelConfig(type: WidgetType, vizId?: string): Record<string, any> {
  switch (type) {
    case "watchlist":
      return { symbols: [...DEFAULT_WATCHLIST_SYMBOLS] };
    case "chart":
      return { symbol: "SPX", timeframe: "1D" };
    case "quote":
      return { symbol: "SPX" };
    case "news":
      return { symbol: "SPX" };
    case "portfolio":
    case "risk":
      return { portfolioId: null };
    case "notes":
      return { text: "" };
    case "viz":
      return { vizId: vizId || "globe" };
    default:
      return {};
  }
}

export function makePanel(
  type: WidgetType,
  opts: { x: number; y: number; vizId?: string; title?: string; z?: number; id?: string },
): WorkspacePanel {
  const meta = WIDGET_META[type];
  if (type === "viz") {
    const def = opts.vizId ? VIZ_BY_ID[opts.vizId as VizId] : undefined;
    const vizId = def?.id ?? "globe";
    const compact = def?.size === "compact";
    return {
      id: opts.id ?? randomId("viz"),
      type: "viz",
      title: opts.title ?? def?.title ?? "Visualization",
      x: Math.round(opts.x),
      y: Math.round(opts.y),
      w: compact ? 300 : 560,
      h: compact ? 340 : 460,
      config: { vizId },
      followSymbol: SYMBOL_FOLLOW_VIZ.has(vizId),
      publishSymbol: true,
      z: opts.z ?? 1,
    };
  }
  return {
    id: opts.id ?? randomId(type),
    type,
    title: opts.title ?? meta.label,
    x: Math.round(opts.x),
    y: Math.round(opts.y),
    w: meta.defaultW,
    h: meta.defaultH,
    config: defaultPanelConfig(type),
    followSymbol: meta.followable && type !== "portfolio" ? true : false,
    publishSymbol: meta.publishable && type === "watchlist",
    z: opts.z ?? 1,
  };
}

/** Next free-ish position: below the lowest panel, with a small horizontal cascade. */
export function nextPanelPosition(panels: WorkspacePanel[], width: number): { x: number; y: number } {
  if (panels.length === 0) return { x: 24, y: 24 };
  const bottom = Math.max(...panels.map((p) => p.y + p.h));
  const count = panels.length;
  const x = clamp(24 + (count % 3) * 32, 0, Math.max(0, CANVAS_WIDTH - width - 24));
  return { x, y: bottom + 24 };
}

export function contentHeight(panels: WorkspacePanel[]): number {
  if (panels.length === 0) return MIN_CANVAS_HEIGHT;
  const bottom = Math.max(...panels.map((p) => p.y + (p.minimized ? HEADER_H : p.h)));
  return Math.max(MIN_CANVAS_HEIGHT, bottom + 48);
}

/** Raw panel outer height used for layout (minimized panels collapse to their header). */
export function panelOuterHeight(panel: WorkspacePanel): number {
  return panel.minimized ? HEADER_H : panel.h;
}

/* ── Workspace / template helpers ────────────────────────────────────────── */

export function normalizePanel(raw: WorkspacePanel, index: number): WorkspacePanel {
  const meta = WIDGET_META[(raw.type as WidgetType) in WIDGET_META ? (raw.type as WidgetType) : "notes"];
  const w = Number.isFinite(raw.w) ? Math.max(meta.minW, raw.w) : meta.defaultW;
  const h = Number.isFinite(raw.h) ? Math.max(meta.minH, raw.h) : meta.defaultH;
  return {
    ...raw,
    id: raw.id || randomId("panel"),
    title: raw.title || meta.label,
    x: Number.isFinite(raw.x) ? Math.max(0, raw.x) : 24,
    y: Number.isFinite(raw.y) ? Math.max(0, raw.y) : 24,
    w,
    h,
    config: raw.config && typeof raw.config === "object" ? { ...raw.config } : {},
    followSymbol: Boolean(raw.followSymbol),
    publishSymbol: Boolean(raw.publishSymbol),
    z: Number.isFinite(raw.z) ? Number(raw.z) : index + 1,
    minimized: Boolean(raw.minimized),
  };
}

export function normalizeWorkspace(raw: WorkspaceSpec): WorkspaceSpec {
  const panels = (Array.isArray(raw.panels) ? raw.panels : []).map((p, i) => normalizePanel(p, i));
  return {
    ...raw,
    id: raw.id || randomId("ws"),
    name: (raw.name || "Workspace").slice(0, 80),
    template: raw.template || "custom",
    panels,
    settings: { layout: "freeform", snap: true, ...(raw.settings && typeof raw.settings === "object" ? raw.settings : {}) },
  };
}

export function defaultSymbolForPanels(panels: WorkspacePanel[]): string {
  for (const p of panels) {
    if (p.type === "watchlist" && Array.isArray(p.config?.symbols) && p.config.symbols.length) {
      return String(p.config.symbols[0]).toUpperCase();
    }
  }
  return "SPX";
}

export function workspaceFromTemplate(template: CommandTemplate, name?: string, existingNames: string[] = []): WorkspaceSpec {
  const panels = deepClone(template.panels || []).map((p, i) => normalizePanel({ ...p, z: i + 1 }, i));
  const baseName = name || template.name;
  return {
    id: randomId(`tpl-${template.id}`),
    name: uniqueName(baseName, existingNames),
    template: template.id,
    panels,
    settings: {
      created_by: "template",
      layout: "freeform",
      snap: true,
      activeSymbol: defaultSymbolForPanels(panels),
    },
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

export function blankWorkspace(existingNames: string[] = []): WorkspaceSpec {
  return {
    id: randomId("ws"),
    name: uniqueName("Custom Workspace", existingNames),
    template: "custom",
    panels: [],
    settings: { created_by: "blank", layout: "freeform", snap: true, activeSymbol: "SPX" },
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

export function duplicateWorkspace(ws: WorkspaceSpec, existingNames: string[]): WorkspaceSpec {
  const copy = deepClone(ws);
  return {
    ...copy,
    id: randomId("ws"),
    name: uniqueName(`${ws.name} Copy`, existingNames),
    settings: { ...(copy.settings || {}) },
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

/** Default creation from an AI builder / draft workspace. */
export function workspaceFromDraft(draft: WorkspaceSpec, existingNames: string[]): WorkspaceSpec {
  const panels = deepClone(draft.panels || []).map((p, i) => normalizePanel(p, i));
  const cleaned = (draft.name || "AI Workspace").replace(/\s*·\s*AI draft\s*$/i, "").trim();
  const suffix = draft.settings?.created_by === "ai-builder" ? " · AI" : "";
  return {
    ...draft,
    id: randomId("ai"),
    name: uniqueName(cleaned ? `${cleaned}${suffix}` : "AI Workspace", existingNames),
    panels,
    settings: {
      ...(draft.settings || {}),
      layout: "freeform",
      snap: true,
      activeSymbol: defaultSymbolForPanels(panels),
    },
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

export function vizDef(vizId: string): VizDefinition | undefined {
  return (VIZ_BY_ID as Record<string, VizDefinition>)[vizId];
}

/* ── Geometry: resize + snapping + alignment guides ──────────────────────── */

export function resizeRect(orig: Rect, mode: ResizeMode, dx: number, dy: number, minW: number, minH: number): Rect {
  let { x, y, w, h } = orig;
  if (mode === "move") {
    x = orig.x + dx;
    y = orig.y + dy;
  } else {
    if (mode === "e" || mode === "se") w = orig.w + dx;
    if (mode === "s" || mode === "se") h = orig.h + dy;
  }
  w = Math.max(minW, w);
  h = Math.max(minH, h);
  x = Math.max(0, x);
  y = Math.max(0, y);
  return { x, y, w, h };
}

const ALIGN_THRESHOLD = 6;

/**
 * Snap a moving/resizing rect to the grid and to other panels' edges/centres.
 * Returns the adjusted rect plus guide lines to draw. Pure and deterministic.
 */
export function applySnapping(
  rect: Rect,
  mode: ResizeMode,
  others: WorkspacePanel[],
  opts: { snap: boolean; threshold?: number },
): { rect: Rect; guides: GuideLines } {
  const threshold = opts.threshold ?? ALIGN_THRESHOLD;
  let { x, y, w, h } = rect;
  const guides: GuideLines = { v: [], h: [] };
  const xs: number[] = [];
  const ys: number[] = [];
  for (const o of others) {
    const oh = o.minimized ? HEADER_H : o.h;
    xs.push(o.x, o.x + o.w, o.x + o.w / 2);
    ys.push(o.y, o.y + oh, o.y + oh / 2);
  }

  const addGuide = (arr: number[], value: number) => {
    if (!arr.some((v) => Math.abs(v - value) < 0.5)) arr.push(Math.round(value * 10) / 10);
  };

  if (mode === "move") {
    // Grid first
    if (opts.snap) {
      x = snapTo(x);
      y = snapTo(y);
    }
    // Alignment candidates: left/right/centre for X, top/bottom/middle for Y
    const xCandidates: { target: number; guide: number; delta: number }[] = [];
    const selfX = [x, x + w, x + w / 2];
    for (const ox of xs) {
      for (let i = 0; i < 3; i += 1) {
        const delta = ox - selfX[i];
        if (Math.abs(delta) <= threshold) xCandidates.push({ target: ox, guide: ox, delta });
      }
    }
    xCandidates.sort((a, b) => Math.abs(a.delta) - Math.abs(b.delta));
    if (xCandidates.length) {
      const best = xCandidates[0];
      x += best.delta;
      for (const c of xCandidates) if (Math.abs(c.delta - best.delta) < 0.75 || Math.abs(c.guide - best.guide) < 0.75) addGuide(guides.v, c.guide);
    }
    const yCandidates: { target: number; guide: number; delta: number }[] = [];
    const selfY = [y, y + h, y + h / 2];
    for (const oy of ys) {
      for (let i = 0; i < 3; i += 1) {
        const delta = oy - selfY[i];
        if (Math.abs(delta) <= threshold) yCandidates.push({ target: oy, guide: oy, delta });
      }
    }
    yCandidates.sort((a, b) => Math.abs(a.delta) - Math.abs(b.delta));
    if (yCandidates.length) {
      const best = yCandidates[0];
      y += best.delta;
      for (const c of yCandidates) if (Math.abs(c.delta - best.delta) < 0.75 || Math.abs(c.guide - best.guide) < 0.75) addGuide(guides.h, c.guide);
    }
    x = Math.max(0, x);
    y = Math.max(0, y);
  } else {
    if (opts.snap) {
      if (mode === "e" || mode === "se") w = snapTo(w);
      if (mode === "s" || mode === "se") h = snapTo(h);
    }
    // Right edge snapping for 'e' / 'se'
    if (mode === "e" || mode === "se") {
      const right = x + w;
      let best: { delta: number; guide: number } | null = null;
      for (const ox of xs) {
        const delta = ox - right;
        if (Math.abs(delta) <= threshold && (!best || Math.abs(delta) < Math.abs(best.delta))) best = { delta, guide: ox };
      }
      if (best) {
        w += best.delta;
        addGuide(guides.v, best.guide);
      }
    }
    // Bottom edge snapping for 's' / 'se'
    if (mode === "s" || mode === "se") {
      const bottom = y + h;
      let best: { delta: number; guide: number } | null = null;
      for (const oy of ys) {
        const delta = oy - bottom;
        if (Math.abs(delta) <= threshold && (!best || Math.abs(delta) < Math.abs(best.delta))) best = { delta, guide: oy };
      }
      if (best) {
        h += best.delta;
        addGuide(guides.h, best.guide);
      }
    }
  }
  return { rect: { x, y, w, h }, guides };
}

/* ── Misc formatting ─────────────────────────────────────────────────────── */

export function clampStackHeight(panel: WorkspacePanel): number {
  if (panel.minimized) return HEADER_H;
  const min = WIDGET_META[(panel.type as WidgetType) in WIDGET_META ? (panel.type as WidgetType) : "notes"].minH;
  const preferred = panel.type === "viz" ? Math.max(320, panel.h) : Math.max(240, Math.min(panel.h, 560));
  return Math.max(min, preferred);
}

export function panelKeyLabel(panel: WorkspacePanel): string {
  const meta = WIDGET_META[(panel.type as WidgetType) in WIDGET_META ? (panel.type as WidgetType) : "notes"];
  if (panel.type === "viz") return `3D · ${panel.config?.vizId ?? "viz"}`;
  return meta.label;
}
