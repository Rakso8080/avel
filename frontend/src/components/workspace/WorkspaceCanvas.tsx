"use client";

/**
 * Workspace canvas.
 *
 * Freeform mode renders a 1240 px drafting surface scaled to the container,
 * with pointer-driven move/resize, grid snapping and alignment guides. Narrow
 * screens and the Stack layout render the same panels as a single column.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { LayoutTemplate, Plus } from "lucide-react";
import type { WorkspacePanel, WorkspaceSpec } from "@/lib/viz/types";
import { cn } from "@/lib/format";
import {
  CANVAS_WIDTH,
  NARROW_BREAKPOINT,
  WIDGET_META,
  type AssetOption,
  type GuideLines,
  type Rect,
  type ResizeMode,
  type WidgetType,
} from "./types";
import {
  applySnapping,
  clampStackHeight,
  contentHeight,
  panelOuterHeight,
  resizeRect,
} from "./helpers";
import { PanelView } from "./PanelView";
import { DECK_BTN, DECK_BTN_PRIMARY } from "./ui";

type CommitHandler = (id: string, rect: Rect, mode: ResizeMode) => void;

type SharedHandlers = {
  selectedPanelId: string | null;
  assets: AssetOption[];
  onSelectPanel: (id: string | null) => void;
  onActivatePanel: (id: string) => void;
  onCommitPanel: CommitHandler;
  onToggleMinimize: (id: string) => void;
  onMaximize: (id: string) => void;
  onDuplicate: (id: string) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, dir: -1 | 1) => void;
  onUpdatePanel: (id: string, patch: Partial<WorkspacePanel>) => void;
  onPublishSymbol: (symbol: string) => void;
  onUpdateConfig: (id: string, patch: Record<string, any>) => void;
};

export type WorkspaceCanvasProps = SharedHandlers & {
  workspace: WorkspaceSpec;
  activeSymbol: string;
  assets: AssetOption[];
  stackPref: boolean;
  snap: boolean;
  scrollTarget: { id: string; nonce: number } | null;
  onScrollDone: () => void;
  onAddPanel: () => void;
  onOpenTemplates: () => void;
};

function prefersReduced(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches || window.localStorage.getItem("avel.reduced_motion") === "1";
  } catch {
    return false;
  }
}

const CANVAS_BG = [
  "radial-gradient(900px 420px at 18% -4%, rgba(74,140,255,0.11), transparent 62%)",
  "radial-gradient(760px 380px at 86% 18%, rgba(198,247,90,0.07), transparent 58%)",
  "radial-gradient(circle, rgba(255,255,255,0.07) 1px, transparent 1px)",
].join(", ");

/* ── Freeform canvas ─────────────────────────────────────────────────────── */

type DragState = {
  id: string;
  mode: ResizeMode;
  startX: number;
  startY: number;
  orig: Rect;
  el: HTMLElement | null;
  scale: number;
  moved: boolean;
  minW: number;
  minH: number;
  snap: boolean;
  others: WorkspacePanel[];
};

function FreeformCanvas({
  panels,
  selectedPanelId,
  activeSymbol,
  assets,
  scale,
  snap,
  offsetX,
  onSelectPanel,
  onActivatePanel,
  onCommitPanel,
  onToggleMinimize,
  onMaximize,
  onDuplicate,
  onRemove,
  onMove,
  onUpdatePanel,
  onPublishSymbol,
  onUpdateConfig,
}: SharedHandlers & {
  panels: WorkspacePanel[];
  activeSymbol: string;
  scale: number;
  snap: boolean;
  offsetX: number;
}) {
  const innerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const lastRectRef = useRef<Rect | null>(null);
  const guidesKeyRef = useRef("");
  const [guides, setGuides] = useState<GuideLines>({ v: [], h: [] });

  useEffect(
    () => () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
      dragRef.current = null;
    },
    [],
  );

  const beginDrag = useCallback(
    (panel: WorkspacePanel, e: ReactPointerEvent, mode: ResizeMode) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const el = innerRef.current?.querySelector(`[data-panel-id="${panel.id}"]`) as HTMLElement | null;
      if (!el) return;
      const meta = WIDGET_META[(panel.type as WidgetType) in WIDGET_META ? (panel.type as WidgetType) : "notes"];
      const outerH = panelOuterHeight(panel);
      const state: DragState = {
        id: panel.id,
        mode,
        startX: e.clientX,
        startY: e.clientY,
        orig: { x: panel.x, y: panel.y, w: panel.w, h: outerH },
        el,
        scale,
        moved: false,
        minW: meta.minW,
        minH: mode === "move" ? outerH : meta.minH,
        snap,
        others: panels.filter((p) => p.id !== panel.id),
      };
      dragRef.current = state;
      lastRectRef.current = null;
      guidesKeyRef.current = "";
      if (mode !== "move") el.style.willChange = "width, height";

      const onMove = (ev: PointerEvent) => {
        const d = dragRef.current;
        if (!d) return;
        if (ev.pointerId !== e.pointerId) return;
        ev.preventDefault();
        const dx = (ev.clientX - d.startX) / d.scale;
        const dy = (ev.clientY - d.startY) / d.scale;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) d.moved = true;
        const minH = d.mode === "move" ? d.orig.h : d.minH;
        let rect = resizeRect(d.orig, d.mode, dx, dy, d.mode === "move" ? 0 : d.minW, minH);
        const snapped = applySnapping(rect, d.mode, d.others, { snap: d.snap });
        rect = snapped.rect;
        if (d.mode === "move") {
          rect.x = Math.min(rect.x, Math.max(0, CANVAS_WIDTH - d.orig.w));
          rect.y = Math.max(0, rect.y);
          if (d.el) {
            d.el.style.left = `${rect.x}px`;
            d.el.style.top = `${rect.y}px`;
          }
        } else {
          rect.w = Math.min(rect.w, Math.max(d.minW, CANVAS_WIDTH - d.orig.x));
          if (d.el) {
            d.el.style.width = `${rect.w}px`;
            d.el.style.height = `${rect.h}px`;
          }
        }
        lastRectRef.current = rect;
        const key = `${snapped.guides.v.join(",")}|${snapped.guides.h.join(",")}`;
        if (key !== guidesKeyRef.current) {
          guidesKeyRef.current = key;
          setGuides(snapped.guides);
        }
      };

      const onUp = (ev: PointerEvent) => {
        if (ev.pointerId !== e.pointerId) return;
        const d = dragRef.current;
        dragCleanupRef.current?.();
        dragCleanupRef.current = null;
        dragRef.current = null;
        setGuides({ v: [], h: [] });
        guidesKeyRef.current = "";
        if (d?.el) d.el.style.willChange = "";
        if (d?.moved) {
          const rect = lastRectRef.current ?? d.orig;
          onCommitPanel(d.id, rect, d.mode);
        } else {
          lastRectRef.current = null;
        }
      };

      const onCancel = (ev: PointerEvent) => {
        if (ev.pointerId !== e.pointerId) return;
        onUp(ev);
      };

      const cleanup = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
      };
      dragCleanupRef.current = cleanup;
      window.addEventListener("pointermove", onMove, { passive: false });
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
    },
    [onCommitPanel, panels, scale, snap],
  );

  const handleDragStart = useCallback((panel: WorkspacePanel, e: ReactPointerEvent) => beginDrag(panel, e, "move"), [beginDrag]);
  const handleResizeStart = useCallback(
    (panel: WorkspacePanel, e: ReactPointerEvent, mode: "e" | "s" | "se") => beginDrag(panel, e, mode),
    [beginDrag],
  );

  const totalH = contentHeight(panels);
  const showGuides = guides.v.length > 0 || guides.h.length > 0;

  return (
    <div
      ref={innerRef}
      className="absolute top-0 origin-top-left"
      style={{ left: offsetX, width: CANVAS_WIDTH, height: totalH, transform: `scale(${scale})` }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onSelectPanel(null);
      }}
    >
      {panels.map((panel) => (
        <div
          key={panel.id}
          data-panel-id={panel.id}
          className="absolute"
          style={{
            left: panel.x,
            top: panel.y,
            width: panel.w,
            height: panelOuterHeight(panel),
            zIndex: panel.z ?? 1,
          }}
          onPointerDownCapture={() => {
            if (selectedPanelId !== panel.id) onActivatePanel(panel.id);
          }}
        >
          <PanelView
            panel={panel}
            activeSymbol={activeSymbol}
            selected={selectedPanelId === panel.id}
            stacked={false}
            assets={assets}
            onDragStart={handleDragStart}
            onResizeStart={handleResizeStart}
            onToggleMinimize={onToggleMinimize}
            onMaximize={onMaximize}
            onDuplicate={onDuplicate}
            onRemove={onRemove}
            onMove={onMove}
            onUpdatePanel={onUpdatePanel}
            onPublishSymbol={onPublishSymbol}
            onUpdateConfig={onUpdateConfig}
          />
        </div>
      ))}

      {/* Alignment guides */}
      {showGuides && (
        <div className="pointer-events-none absolute inset-0 z-[70]" aria-hidden="true">
          {guides.v.map((x) => (
            <span
              key={`v-${x}`}
              className="absolute top-0 h-full w-px bg-[#8ea9ff]/70"
              style={{ left: x, boxShadow: "0 0 8px rgba(198,247,90,0.55)" }}
            />
          ))}
          {guides.h.map((y) => (
            <span
              key={`h-${y}`}
              className="absolute left-0 h-px w-full bg-[#8ea9ff]/70"
              style={{ top: y, boxShadow: "0 0 8px rgba(198,247,90,0.55)" }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/* ── Stacked view ────────────────────────────────────────────────────────── */

function StackView({
  panels,
  activeSymbol,
  assets,
  selectedPanelId,
  ...handlers
}: SharedHandlers & { panels: WorkspacePanel[]; activeSymbol: string }) {
  const noop = useCallback(() => undefined, []);
  const noResize = useCallback(() => undefined, []);
  return (
    <div className="flex flex-col gap-3">
      {panels.map((panel, index) => (
        <div
          key={panel.id}
          data-panel-id={panel.id}
          style={{ height: clampStackHeight(panel) }}
          className="w-full min-w-0"
          onPointerDownCapture={() => {
            if (selectedPanelId !== panel.id) handlers.onSelectPanel(panel.id);
          }}
        >
          <PanelView
            panel={panel}
            activeSymbol={activeSymbol}
            selected={selectedPanelId === panel.id}
            stacked
            canMoveUp={index > 0}
            canMoveDown={index < panels.length - 1}
            assets={assets}
            onDragStart={noop}
            onResizeStart={noResize}
            onToggleMinimize={handlers.onToggleMinimize}
            onMaximize={handlers.onMaximize}
            onDuplicate={handlers.onDuplicate}
            onRemove={handlers.onRemove}
            onMove={handlers.onMove}
            onUpdatePanel={handlers.onUpdatePanel}
            onPublishSymbol={handlers.onPublishSymbol}
            onUpdateConfig={handlers.onUpdateConfig}
          />
        </div>
      ))}
    </div>
  );
}

/* ── Canvas wrapper (measures width, picks layout) ───────────────────────── */

export function WorkspaceCanvas(props: WorkspaceCanvasProps) {
  const {
    workspace,
    activeSymbol,
    selectedPanelId,
    assets,
    stackPref,
    snap,
    scrollTarget,
    onScrollDone,
    onAddPanel,
    onOpenTemplates,
    onSelectPanel,
    ...handlers
  } = props;
  const panels = workspace.panels;
  const wrapRef: RefObject<HTMLDivElement | null> = useRef<HTMLDivElement>(null);
  const [wrapWidth, setWrapWidth] = useState(CANVAS_WIDTH);
  const [wrapHeight, setWrapHeight] = useState(0);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      setWrapWidth(el.clientWidth);
      setWrapHeight(el.clientHeight);
    };
    update();
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  const narrow = wrapWidth > 0 && wrapWidth < NARROW_BREAKPOINT;
  const stacked = stackPref || narrow;

  const ordered = useMemo(() => {
    if (!stacked) return panels;
    const order = Array.isArray(workspace.settings?.stackOrder) ? (workspace.settings.stackOrder as unknown[]).map(String) : [];
    const rank = (p: WorkspacePanel) => {
      const i = order.indexOf(p.id);
      return i === -1 ? Number.MAX_SAFE_INTEGER : i;
    };
    return [...panels].sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      return a.y - b.y || a.x - b.x;
    });
  }, [panels, stacked, workspace.settings?.stackOrder]);

  // Scroll a newly added / selected panel into view once.
  useEffect(() => {
    if (!scrollTarget) return;
    const root = wrapRef.current;
    if (!root) return;
    const timer = window.setTimeout(() => {
      const el = root.querySelector(`[data-panel-id="${scrollTarget.id}"]`) as HTMLElement | null;
      const behavior: ScrollBehavior = prefersReduced() ? "auto" : "smooth";
      if (el) el.scrollIntoView({ behavior, block: "nearest", inline: "nearest" });
      else if (stacked) root.scrollIntoView({ behavior, block: "start" });
      onScrollDone();
    }, 60);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollTarget?.nonce]);

  if (panels.length === 0) {
    return (
      <div
        ref={wrapRef}
        className="relative flex min-h-[420px] w-full items-center justify-center overflow-hidden rounded-[20px] border border-dashed border-white/12 bg-[#070a12] px-4 py-10 sm:min-h-[540px]"
        style={{ backgroundImage: CANVAS_BG, backgroundSize: "auto, auto, 24px 24px" }}
      >
        <div className="relative max-w-md text-center">
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#7f93a8]">Empty canvas</p>
          <h3 className="mt-2 font-display text-[1.7rem] leading-tight text-[#f1f5f8]">Build your command center</h3>
          <p className="mx-auto mt-2.5 max-w-sm text-[12.5px] leading-relaxed text-[#93a6ba]">
            Add widgets and 3D visualizations, move and resize them freely, then connect them to one active asset. Every panel binds to real data.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            <button type="button" onClick={onAddPanel} className={DECK_BTN_PRIMARY}>
              <Plus size={13} /> Add first panel
            </button>
            <button type="button" onClick={onOpenTemplates} className={cn(DECK_BTN, "bg-white/[0.06]")}>
              <LayoutTemplate size={13} /> Start from a template
            </button>
          </div>
        </div>
      </div>
    );
  }

  const scale = Math.min(1, Math.max(0.2, wrapWidth / CANVAS_WIDTH));
  const totalH = contentHeight(panels);
  const offsetX = Math.max(0, (wrapWidth - CANVAS_WIDTH * scale) / 2);
  const scaledHeight = Math.max(totalH * scale, 200);

  return (
    <div
      ref={wrapRef}
      className="relative w-full min-w-0 overflow-hidden rounded-[20px] border border-white/[0.08] bg-[#070a12]"
      style={{ backgroundImage: CANVAS_BG, backgroundSize: "auto, auto, 24px 24px" }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onSelectPanel(null);
      }}
    >
      {stacked ? (
        <div className="relative p-2 sm:p-3">
          <StackView
            panels={ordered}
            activeSymbol={activeSymbol}
            assets={assets}
            selectedPanelId={selectedPanelId}
            onSelectPanel={onSelectPanel}
            onActivatePanel={handlers.onActivatePanel}
            onCommitPanel={handlers.onCommitPanel}
            onToggleMinimize={handlers.onToggleMinimize}
            onMaximize={handlers.onMaximize}
            onDuplicate={handlers.onDuplicate}
            onRemove={handlers.onRemove}
            onMove={handlers.onMove}
            onUpdatePanel={handlers.onUpdatePanel}
            onPublishSymbol={handlers.onPublishSymbol}
            onUpdateConfig={handlers.onUpdateConfig}
          />
          <div className="flex items-center justify-between gap-2 px-1 pb-1 pt-2.5 text-[10px] text-[#7f93a8]">
            <span>Stacked layout{stackPref ? "" : " (screen is narrow)"} · use the arrows in a panel header to reorder</span>
            <span>{panels.length} panel{panels.length === 1 ? "" : "s"}</span>
          </div>
        </div>
      ) : (
        <div className="relative w-full" style={{ height: scaledHeight }}>
          <FreeformCanvas
            panels={panels}
            activeSymbol={activeSymbol}
            assets={assets}
            selectedPanelId={selectedPanelId}
            scale={scale}
            offsetX={offsetX}
            snap={snap}
            onSelectPanel={onSelectPanel}
            onActivatePanel={handlers.onActivatePanel}
            onCommitPanel={handlers.onCommitPanel}
            onToggleMinimize={handlers.onToggleMinimize}
            onMaximize={handlers.onMaximize}
            onDuplicate={handlers.onDuplicate}
            onRemove={handlers.onRemove}
            onMove={handlers.onMove}
            onUpdatePanel={handlers.onUpdatePanel}
            onPublishSymbol={handlers.onPublishSymbol}
            onUpdateConfig={handlers.onUpdateConfig}
          />
        </div>
      )}
    </div>
  );
}

export default WorkspaceCanvas;
