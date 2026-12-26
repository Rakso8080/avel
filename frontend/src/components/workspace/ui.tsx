"use client";

/**
 * Shared dark UI atoms for the command center: modal shell, buttons, loading /
 * error / empty states and small icons. Explicit dark colours keep panels and
 * dialogs consistent in every visual mode.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Briefcase,
  Clock,
  LineChart,
  Loader2,
  Newspaper,
  Quote as QuoteIcon,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Star,
  StickyNote,
  X,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/format";
import type { WidgetType } from "./types";

export const DECK_BTN =
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-white/[0.035] px-2.5 py-1.5 text-[11.5px] font-medium text-[#c8d6e3] transition-colors hover:border-white/25 hover:bg-white/[0.08] hover:text-white disabled:cursor-not-allowed disabled:opacity-40";
export const DECK_BTN_PRIMARY =
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[#8ea9ff]/70 bg-[#8ea9ff] px-2.5 py-1.5 text-[11.5px] font-semibold text-[#05131b] transition-colors hover:bg-[#9ff0e2] disabled:cursor-not-allowed disabled:opacity-50";
export const DECK_BTN_DANGER =
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[#f6607c]/35 bg-[#f6607c]/[0.07] px-2.5 py-1.5 text-[11.5px] font-medium text-[#ffb0aa] transition-colors hover:border-[#f6607c]/60 hover:bg-[#f6607c]/[0.14] disabled:opacity-40";
export const DECK_ICON_BTN =
  "grid h-7 w-7 shrink-0 place-items-center rounded-md border border-transparent text-[#8ea3b7] transition-colors hover:border-white/15 hover:bg-white/[0.08] hover:text-white disabled:cursor-not-allowed disabled:opacity-30";
export const DECK_INPUT =
  "w-full rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[12px] text-[#e9eff4] placeholder:text-[#6e8296] outline-none transition-colors focus:border-[#8ea9ff]/60";

const WIDGET_ICONS: Record<WidgetType, LucideIcon> = {
  watchlist: Star,
  chart: LineChart,
  quote: QuoteIcon,
  news: Newspaper,
  "ai-brief": Sparkles,
  portfolio: Briefcase,
  risk: ShieldAlert,
  sessions: Clock,
  notes: StickyNote,
  viz: Sparkles,
};

export function widgetIcon(type: string): LucideIcon {
  return WIDGET_ICONS[type as WidgetType] ?? StickyNote;
}

/* ── Modal shell ─────────────────────────────────────────────────────────── */

export function DeckModal({
  open,
  onClose,
  title,
  kicker,
  children,
  footer,
  width = "max-w-2xl",
  bodyClassName = "",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  kicker?: string;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
  bodyClassName?: string;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusTimer = window.setTimeout(() => closeRef.current?.focus(), 30);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open || typeof document === "undefined") return null;
  // Portaled to <body> so the dialog escapes any transformed (scaled) canvas ancestor.
  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-black/60 px-3 py-[5vh] backdrop-blur-sm sm:py-[7vh]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn("ed-modal-in relative w-full overflow-hidden rounded-2xl border border-white/12 bg-[#0a121d] text-[#e8eff5] shadow-[0_40px_120px_-30px_rgba(0,0,0,0.9)]", width)}
      >
        <header className="flex items-start justify-between gap-4 border-b border-white/[0.08] px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            {kicker && <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#7f93a8]">{kicker}</p>}
            <h2 className="mt-0.5 truncate text-[16px] font-medium leading-snug text-[#f1f5f8]">{title}</h2>
          </div>
          <button ref={closeRef} type="button" onClick={onClose} className={DECK_ICON_BTN} aria-label="Close dialog">
            <X size={16} />
          </button>
        </header>
        <div className={cn("max-h-[72vh] overflow-y-auto px-4 py-4 sm:px-5", bodyClassName)}>{children}</div>
        {footer && <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-white/[0.08] bg-white/[0.02] px-4 py-3 sm:px-5">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

/* ── Widget states ───────────────────────────────────────────────────────── */

export function WidgetLoading({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="space-y-2 py-1" role="status" aria-live="polite">
      <div className="flex items-center gap-1.5 text-[10.5px] text-[#7f93a8]">
        <Loader2 size={11} className="animate-spin" /> {label}
      </div>
      <div className="h-3 w-2/3 animate-pulse rounded bg-white/[0.06]" />
      <div className="h-3 w-1/2 animate-pulse rounded bg-white/[0.05]" />
      <div className="h-3 w-3/5 animate-pulse rounded bg-white/[0.04]" />
    </div>
  );
}

export function WidgetError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-lg border border-[#f6607c]/25 bg-[#f6607c]/[0.05] px-2.5 py-2 text-[11px] leading-relaxed text-[#e6c7c4]">
      <span className="flex items-start gap-1.5">
        <AlertTriangle size={12} className="mt-0.5 shrink-0 text-[#f6607c]" />
        <span>{message}</span>
      </span>
      {onRetry && (
        <button type="button" onClick={onRetry} className={cn(DECK_BTN, "px-2 py-1 text-[10.5px]")}>
          <RefreshCw size={10} /> Retry
        </button>
      )}
    </div>
  );
}

export function WidgetEmpty({ title, body, children }: { title: string; body?: string; children?: ReactNode }) {
  return (
    <div className="flex min-h-[108px] flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-white/12 bg-white/[0.02] px-3 py-4 text-center">
      <p className="text-[12px] font-medium text-[#dbe5ed]">{title}</p>
      {body && <p className="max-w-[240px] text-[11px] leading-relaxed text-[#8fa5b8]">{body}</p>}
      {children}
    </div>
  );
}

export function DemoPill({ isDemo, title }: { isDemo: boolean; title?: string }) {
  return (
    <span
      title={title ?? (isDemo ? "Simulated demo data" : "Live or delayed provider data")}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-1.5 py-[1px] text-[9px] font-semibold uppercase tracking-[0.1em]",
        isDemo ? "border-[#ffb066]/40 bg-[#ffb066]/10 text-[#f0cb8e]" : "border-[#8ea9ff]/30 bg-[#8ea9ff]/[0.08] text-[#9bead0]",
      )}
    >
      <span className={cn("h-1 w-1 rounded-full", isDemo ? "bg-[#ffb066]" : "bg-[#8ea9ff]")} aria-hidden="true" />
      {isDemo ? "Demo" : "Live"}
    </span>
  );
}

export function WidgetLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#8fa5b8] transition-colors hover:text-[#c9f5ec]">
      {children}
    </a>
  );
}

export function ChangeText({ value, digits = 2, className = "" }: { value: number | null | undefined; digits?: number; className?: string }) {
  if (value === null || value === undefined || !Number.isFinite(value)) return <span className={cn("num text-[#8fa5b8]", className)}>—</span>;
  return (
    <span className={cn("num tabular-nums", value > 0 ? "text-[#8ea9ff]" : value < 0 ? "text-[#f6607c]" : "text-[#a9bac9]", className)}>
      {value > 0 ? "+" : ""}
      {value.toFixed(digits)}%
    </span>
  );
}
