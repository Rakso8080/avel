"use client";

/** Workspace templates modal with layout previews. Templates are full copies and stay editable. */
import Link from "next/link";
import { LayoutTemplate } from "lucide-react";
import type { CommandTemplate, WorkspacePanel } from "@/lib/viz/types";
import { cn } from "@/lib/format";
import { DeckModal, DECK_BTN, DECK_BTN_PRIMARY } from "./ui";

const WIDTH = 1240;

/** Small SVG map of panel rectangles (used by templates and the AI builder preview). */
export function TemplateMiniMap({ panels, className = "" }: { panels: WorkspacePanel[]; className?: string }) {
  if (!panels || panels.length === 0) {
    return (
      <div className={cn("flex h-[92px] w-full items-center justify-center rounded-lg border border-dashed border-white/10 bg-[#070d16] text-[10.5px] text-[#7f93a8]", className)}>
        Blank canvas — add panels yourself
      </div>
    );
  }
  const maxY = Math.max(...panels.map((p) => p.y + p.h));
  const maxX = Math.max(...panels.map((p) => p.x + p.w));
  const vbW = Math.max(WIDTH, maxX + 24);
  const vbH = Math.max(680, maxY + 24);
  return (
    <div className={cn("h-[92px] w-full overflow-hidden rounded-lg border border-white/10 bg-[#070d16]", className)} aria-hidden="true">
      <svg viewBox={`0 0 ${vbW} ${vbH}`} preserveAspectRatio="xMidYMid meet" className="h-full w-full">
        {panels.map((p) => {
          const isViz = p.type === "viz";
          const fill = isViz ? "rgba(198,247,90,0.32)" : p.type === "watchlist" || p.type === "chart" ? "rgba(210,225,240,0.22)" : "rgba(160,182,204,0.14)";
          const stroke = isViz ? "rgba(198,247,90,0.85)" : "rgba(255,255,255,0.28)";
          return <rect key={p.id} x={p.x} y={p.y} width={p.w} height={p.h} rx={18} fill={fill} stroke={stroke} strokeWidth={6} />;
        })}
      </svg>
    </div>
  );
}

export function TemplatesModal({
  open,
  onClose,
  templates,
  onUseTemplate,
  onUseBlank,
  loading,
}: {
  open: boolean;
  onClose: () => void;
  templates: CommandTemplate[];
  onUseTemplate: (template: CommandTemplate) => void;
  onUseBlank?: () => void;
  loading?: boolean;
}) {
  return (
    <DeckModal
      open={open}
      onClose={onClose}
      kicker="Starting points"
      title="Workspace templates"
      width="max-w-3xl"
      footer={
        <>
          {onUseBlank && (
            <button type="button" onClick={onUseBlank} className={cn(DECK_BTN, "mr-auto")}>
              Blank canvas
            </button>
          )}
          <span className="hidden text-[10.5px] text-[#7f93a8] lg:inline">Using a template creates a new workspace. It never changes your existing ones.</span>
          <button type="button" onClick={onClose} className={DECK_BTN}>
            Close
          </button>
        </>
      }
    >
      {loading ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-[196px] animate-pulse rounded-xl border border-white/10 bg-white/[0.03]" />
          ))}
        </div>
      ) : templates.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-6 text-center">
          <LayoutTemplate size={20} className="mx-auto text-[#7f93a8]" />
          <p className="mt-2 text-[12.5px] text-[#dbe5ed]">Templates could not load.</p>
          <p className="mt-1 text-[11px] text-[#8fa5b8]">Check the connection to the API, then reopen this dialog. You can still add panels one by one.</p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {templates.map((tpl) => (
            <article key={tpl.id} className="flex flex-col rounded-xl border border-white/[0.08] bg-white/[0.025] p-3 transition-colors hover:border-white/20">
              <TemplateMiniMap panels={tpl.panels} />
              <div className="mt-2.5 min-w-0 flex-1">
                <h3 className="text-[13px] font-medium text-[#eef4f8]">{tpl.name}</h3>
                <p className="mt-1 text-[11px] leading-relaxed text-[#8fa5b8]">{tpl.description}</p>
              </div>
              <div className="mt-3 flex items-center justify-between gap-2">
                <span className="text-[10px] text-[#7f93a8]">
                  {tpl.panels.length} panel{tpl.panels.length === 1 ? "" : "s"}
                </span>
                <button type="button" onClick={() => onUseTemplate(tpl)} className={cn(DECK_BTN_PRIMARY, "px-2.5 py-1 text-[11px]")}>
                  Use template
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
      <p className="mt-3 text-[10.5px] leading-relaxed text-[#7f93a8]">
        Templates with options or liquidity panels only include views backed by real data. Where a data feed is missing (for example options chains or order-book depth), the template says so instead of adding a placeholder.{" "}
        <Link href="/visualizations" className="font-medium text-[#a9efe3] hover:underline">
          Browse visualizations
        </Link>
      </p>
    </DeckModal>
  );
}
