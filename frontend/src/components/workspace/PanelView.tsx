"use client";

/**
 * Panel chrome for the command center: header (drag grip, title, link badge,
 * actions), resize handles and widget body. Memoised so dragging one panel does
 * not re-render the data widgets in the others.
 */
import { memo, useCallback, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  Copy,
  GripVertical,
  Link2,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Settings2,
  X,
} from "lucide-react";
import { cn } from "@/lib/format";
import type { WorkspacePanel } from "@/lib/viz/types";
import type { AssetOption } from "./types";
import { panelKeyLabel } from "./helpers";
import { WidgetRenderer } from "./widgets";
import { PanelSettings } from "./PanelSettings";
import { DECK_ICON_BTN } from "./ui";

export type PanelViewProps = {
  panel: WorkspacePanel;
  activeSymbol: string;
  selected: boolean;
  stacked: boolean;
  overlay?: boolean;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  assets: AssetOption[];
  onDragStart: (panel: WorkspacePanel, e: ReactPointerEvent) => void;
  onResizeStart: (panel: WorkspacePanel, e: ReactPointerEvent, mode: "e" | "s" | "se") => void;
  onToggleMinimize: (id: string) => void;
  onMaximize: (id: string) => void;
  onDuplicate: (id: string) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, dir: -1 | 1) => void;
  onUpdatePanel: (id: string, patch: Partial<WorkspacePanel>) => void;
  onPublishSymbol: (symbol: string) => void;
  onUpdateConfig: (id: string, patch: Record<string, any>) => void;
};

function PanelViewInner({
  panel,
  activeSymbol,
  selected,
  stacked,
  overlay = false,
  canMoveUp = false,
  canMoveDown = false,
  assets,
  onDragStart,
  onResizeStart,
  onToggleMinimize,
  onMaximize,
  onDuplicate,
  onRemove,
  onMove,
  onUpdatePanel,
  onPublishSymbol,
  onUpdateConfig,
}: PanelViewProps) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const isViz = panel.type === "viz";
  const draggable = !stacked && !overlay;
  const showBadge = overlay || panel.w >= 340;

  const handleHeaderPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLElement>) => {
      if (!draggable) return;
      const target = e.target as HTMLElement;
      if (target.closest("button, input, select, textarea, a, [role='button']")) return;
      e.preventDefault();
      onDragStart(panel, e);
    },
    [draggable, onDragStart, panel],
  );

  const handleSaveSettings = useCallback(
    (patch: Partial<WorkspacePanel>) => {
      onUpdatePanel(panel.id, patch);
      setSettingsOpen(false);
    },
    [onUpdatePanel, panel.id],
  );

  return (
    <section
      aria-label={`${panel.title} panel`}
      className={cn(
        "group/panel relative flex h-full min-h-0 w-full flex-col overflow-hidden border bg-[#0b1522] text-[#e7eef5] transition-[border-color,box-shadow] duration-150",
        overlay ? "rounded-2xl border-white/15 shadow-[0_40px_120px_-30px_rgba(0,0,0,0.95)]" : "rounded-[14px]",
        !overlay && (selected
          ? "border-[#8ea9ff]/55 shadow-[0_22px_50px_-24px_rgba(0,0,0,0.95),0_0_0_1px_rgba(198,247,90,0.18)]"
          : "border-white/10 shadow-[0_18px_40px_-26px_rgba(0,0,0,0.85)] hover:border-white/20"),
      )}
    >
      {/* Header */}
      <header
        onPointerDown={handleHeaderPointerDown}
        className={cn(
          "flex h-10 shrink-0 select-none items-center gap-1.5 border-b border-white/[0.07] bg-[#0a1320]/90 px-1.5",
          draggable && "cursor-grab touch-none active:cursor-grabbing",
        )}
      >
        {stacked && !overlay ? (
          <span className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => onMove(panel.id, -1)}
              disabled={!canMoveUp}
              className={cn(DECK_ICON_BTN, "h-6 w-6")}
              aria-label="Move panel up"
              title="Move up"
            >
              <ArrowUp size={12} />
            </button>
            <button
              type="button"
              onClick={() => onMove(panel.id, 1)}
              disabled={!canMoveDown}
              className={cn(DECK_ICON_BTN, "h-6 w-6")}
              aria-label="Move panel down"
              title="Move down"
            >
              <ArrowDown size={12} />
            </button>
          </span>
        ) : draggable ? (
          <span className="grid h-6 w-5 shrink-0 place-items-center text-[#60758a] transition-colors group-hover/panel:text-[#9db1c4]" aria-hidden="true" title="Drag to move">
            <GripVertical size={13} />
          </span>
        ) : null}

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className="min-w-0 truncate text-left text-[12px] font-medium text-[#e9eff4] transition-colors hover:text-white"
          title={`${panel.title} — edit panel settings`}
        >
          {panel.title}
        </button>

        {showBadge && (
          <span className="hidden shrink-0 rounded border border-white/10 px-1.5 py-[1px] text-[8.5px] font-semibold uppercase tracking-[0.12em] text-[#7f93a8] md:inline">
            {panelKeyLabel(panel)}
          </span>
        )}

        {panel.followSymbol && !overlay && (
          <span
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#8ea9ff]/25 bg-[#8ea9ff]/[0.07] px-1.5 py-[1px] text-[9px] font-medium text-[#9fe9dd]"
            title={`Follows the workspace active asset (${activeSymbol})`}
          >
            <Link2 size={9} aria-hidden="true" />
            {panel.w >= 330 && !stacked ? <span className="max-w-[70px] truncate font-mono">{activeSymbol}</span> : null}
          </span>
        )}

        <span className="ml-auto flex shrink-0 items-center gap-0.5">
          {!overlay && (
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className={cn(DECK_ICON_BTN, "h-6 w-6")}
              aria-label={`Settings for ${panel.title}`}
              title="Panel settings"
            >
              <Settings2 size={12} />
            </button>
          )}
          {!overlay && (
            <button
              type="button"
              onClick={() => onToggleMinimize(panel.id)}
              className={cn(DECK_ICON_BTN, "h-6 w-6")}
              aria-label={panel.minimized ? `Restore ${panel.title}` : `Minimize ${panel.title}`}
              title={panel.minimized ? "Restore panel" : "Minimize panel"}
            >
              {panel.minimized ? <Plus size={13} /> : <Minus size={13} />}
            </button>
          )}
          <button
            type="button"
            onClick={() => onMaximize(panel.id)}
            className={cn(DECK_ICON_BTN, "h-6 w-6")}
            aria-label={overlay ? `Exit fullscreen for ${panel.title}` : `Maximize ${panel.title}`}
            title={overlay ? "Exit fullscreen (Esc)" : "Maximize panel"}
          >
            {overlay ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
          </button>
          {!overlay && (
            <>
              <button
                type="button"
                onClick={() => onDuplicate(panel.id)}
                className={cn(DECK_ICON_BTN, "hidden h-6 w-6 sm:grid")}
                aria-label={`Duplicate ${panel.title}`}
                title="Duplicate panel"
              >
                <Copy size={12} />
              </button>
              <button
                type="button"
                onClick={() => onRemove(panel.id)}
                className={cn(DECK_ICON_BTN, "h-6 w-6 hover:border-[#f6607c]/30 hover:bg-[#f6607c]/10 hover:text-[#ffb0aa]")}
                aria-label={`Remove ${panel.title}`}
                title="Remove panel"
              >
                <X size={13} />
              </button>
            </>
          )}
        </span>
      </header>

      {/* Body */}
      {!panel.minimized && (
        <div className={cn("relative min-h-0 flex-1", isViz ? "overflow-hidden bg-[#060b14]" : "overflow-y-auto p-3")}>
          <WidgetRenderer
            panel={panel}
            activeSymbol={activeSymbol}
            onPublishSymbol={onPublishSymbol}
            onUpdateConfig={onUpdateConfig}
          />
        </div>
      )}

      {/* Resize handles (free positioning only) */}
      {draggable && !panel.minimized && (
        <>
          <div
            role="presentation"
            aria-hidden="true"
            onPointerDown={(e) => onResizeStart(panel, e, "e")}
            className="absolute inset-y-4 right-0 z-20 w-1.5 cursor-ew-resize touch-none"
            title="Drag to resize width"
          />
          <div
            role="presentation"
            aria-hidden="true"
            onPointerDown={(e) => onResizeStart(panel, e, "s")}
            className="absolute inset-x-4 bottom-0 z-20 h-1.5 cursor-ns-resize touch-none"
            title="Drag to resize height"
          />
          <div
            role="presentation"
            aria-hidden="true"
            onPointerDown={(e) => onResizeStart(panel, e, "se")}
            className="absolute bottom-0 right-0 z-20 grid h-4 w-4 cursor-nwse-resize touch-none place-items-center text-[#6f8498] transition-colors hover:text-[#c9f5ec]"
            title="Drag to resize"
          >
            <svg width="8" height="8" viewBox="0 0 8 8" fill="none" aria-hidden="true">
              <path d="M7 1L1 7M7 4.5L4.5 7" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
            </svg>
          </div>
        </>
      )}

      {settingsOpen && (
        <PanelSettings
          open={settingsOpen}
          panel={panel}
          assets={assets}
          onClose={() => setSettingsOpen(false)}
          onSave={handleSaveSettings}
        />
      )}
    </section>
  );
}

export const PanelView = memo(PanelViewInner);
