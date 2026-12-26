"use client";

/**
 * VizSurface — the shared frame around every 3D visualization.
 *
 * It provides one consistent interaction model:
 *  - dark cinematic stage with appearance presets (background, reset view, fullscreen)
 *  - AI actions built from the view's structured context (no screenshots)
 *  - customisation drawer, favourites, fullscreen, loading and WebGL fallbacks
 *  - visibility-aware rendering: the render prop receives `active`, which the
 *    scene passes to VizCanvas so off-screen canvases stop rendering
 *  - error boundary so a broken WebGL scene never takes the page down
 */
import { Component, useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import {
  ArrowUpRight,
  ChevronDown,
  FileText,
  Maximize2,
  Minimize2,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Star,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useVizSettings } from "@/lib/viz/prefs";
import { backgroundCss, STAGE_VIGNETTE } from "@/lib/viz/presets";
import type { DataStatusLite, VizId, VizSettings } from "@/lib/viz/types";
import { detectWebGL } from "./glow";
import { cn } from "@/lib/format";
import { VizCustomize } from "./VizCustomize";

export type VizExplainPrompt = { label: string; prompt: string };

export type VizSurfaceRender = {
  settings: VizSettings;
  reducedMotion: boolean;
  active: boolean;
  resetSignal: number;
  fullscreen: boolean;
  compact: boolean;
  askAI: (prompt: string) => void;
};

export type VizSurfaceProps = {
  vizId: VizId;
  title: string;
  kicker?: string;
  meta?: ReactNode;
  controls?: ReactNode;
  explainPrompts: VizExplainPrompt[];
  onResetView?: () => void;
  compact?: boolean;
  className?: string;
  stageClassName?: string;
  stageStyle?: CSSProperties;
  fallback?: ReactNode;
  children: (ctx: VizSurfaceRender) => ReactNode;
};

/* ── Small shared status chip ─────────────────────────────────────────────── */

export function DataStatusChip({ status, compact = false }: { status?: DataStatusLite | null; compact?: boolean }) {
  if (!status) return null;
  const live = status.live > 0;
  return (
    <span
      className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-[#a9bac9]"
      title={`${status.live} live or delayed instruments · ${status.demo} simulated demo instruments`}
    >
      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", live ? "bg-[#b8f24a]" : "bg-[#ffb056]")} aria-hidden="true" />
      <span className="truncate">{status.label}</span>
    </span>
  );
}

export function VizPill({ children, tone = "neutral", title }: { children: ReactNode; tone?: "neutral" | "up" | "down" | "warn" | "accent"; title?: string }) {
  const toneCls =
    tone === "up" ? "border-[#b8f24a]/30 text-[#8ee9c7]" :
    tone === "down" ? "border-[#ff4f87]/30 text-[#ffb0aa]" :
    tone === "warn" ? "border-[#ffb056]/35 text-[#f0cb8e]" :
    tone === "accent" ? "border-[#c6f75a]/35 text-[#a9efe3]" :
    "border-white/10 text-[#a9bac9]";
  return (
    <span title={title} className={cn("inline-flex items-center gap-1.5 rounded-full border bg-white/[0.03] px-2 py-0.5 text-[10px] font-medium", toneCls)}>
      {children}
    </span>
  );
}

/* ── Error boundary ───────────────────────────────────────────────────────── */

class VizBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    /* the fallback below explains what happened; no console spam in production */
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

const ICON_BTN =
  "grid h-8 w-8 place-items-center rounded-lg border border-white/10 bg-white/[0.035] text-[#b9c9d7] transition-colors hover:border-white/25 hover:bg-white/[0.08] hover:text-white";

/* ── Surface ──────────────────────────────────────────────────────────────── */

export function VizSurface({
  vizId,
  title,
  kicker,
  meta,
  controls,
  explainPrompts,
  onResetView,
  compact = false,
  className,
  stageClassName,
  stageStyle,
  fallback,
  children,
}: VizSurfaceProps) {
  const { settings, isFavorite, toggleFavorite } = useVizSettings();
  const { prefs } = useAuth();
  const [systemReduced, setSystemReduced] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);
  const [webgl, setWebgl] = useState<boolean | null>(null);
  const [inView, setInView] = useState(true);
  const [visible, setVisible] = useState(true);
  /* Compact views can sit in narrow workspace panels: measure the surface itself
     instead of the viewport and drop secondary chrome when space is tight. */
  const [narrow, setNarrow] = useState(false);
  const rootRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const aiRef = useRef<HTMLDivElement>(null);

  const reducedMotion = Boolean(prefs.reduced_motion) || systemReduced;
  const favorite = isFavorite(vizId);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setWebgl(detectWebGL());
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setSystemReduced(mq.matches);
    on();
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);

  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = (w: number) => setNarrow(w > 0 && w < 430);
    measure(el.getBoundingClientRect().width);
    const ro = new ResizeObserver((entries) => measure(entries[0]?.contentRect.width ?? 0));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => setInView(Boolean(entries[0]?.isIntersecting)), { rootMargin: "140px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const on = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);

  useEffect(() => {
    if (!fullscreen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !customizeOpen) setFullscreen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener("keydown", onKey);
    };
  }, [fullscreen, customizeOpen]);

  useEffect(() => {
    if (!aiOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!aiRef.current?.contains(e.target as Node)) setAiOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAiOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [aiOpen]);

  const askAI = useCallback((prompt: string) => {
    setAiOpen(false);
    window.dispatchEvent(new CustomEvent("avel:assistant", { detail: { prompt, auto: true } }));
  }, []);

  const handleReset = useCallback(() => {
    setResetSignal((s) => s + 1);
    onResetView?.();
  }, [onResetView]);

  const active = fullscreen || (inView && visible);
  const tight = compact && narrow;
  const reportPrompt = `Create a research report from this visualization (${title}). Explain what the view shows, the most important changes, the main risks, and what to check next.`;

  const renderFallback = (
    <div className={cn("h-full w-full overflow-auto", compact ? "p-3" : "p-5")}>
      {fallback ?? (
        <div className="flex h-full min-h-[180px] flex-col items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-6 text-center">
          <p className="text-[13px] font-medium text-[#e9eff4]">The 3D view could not start</p>
          <p className="max-w-sm text-[12px] leading-relaxed text-[#93a6ba]">
            WebGL is turned off, blocked or unavailable in this browser. The same data is available as tables and panels on this page.
          </p>
        </div>
      )}
    </div>
  );

  const outerCls = fullscreen
    ? "fixed inset-0 z-[80] flex flex-col overflow-hidden border-0 bg-[#04080f] p-2 text-[#e9eff4] sm:p-3"
    : cn(
        "flex flex-col overflow-hidden rounded-[22px] border border-white/10 bg-[#060b14] text-[#e9eff4] shadow-[0_30px_80px_-45px_rgba(3,8,16,0.9)]",
        compact ? "h-full min-h-0 rounded-[16px]" : "",
        className,
      );

  const stageCls = fullscreen
    ? "relative min-h-0 flex-1 overflow-hidden rounded-xl"
    : compact && !stageClassName
    ? "relative min-h-[220px] flex-1 overflow-hidden"
    : cn("relative overflow-hidden", stageClassName || "h-[520px] sm:h-[580px]");

  const section = (
    <section ref={rootRef} className={outerCls} data-viz-surface={vizId}>
      {/* Header */}
      <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-white/[0.07] bg-[#070d17]/80", compact ? "px-2.5 py-2" : "px-3 py-2.5 sm:px-4")}>
        <div className={cn("min-w-0 flex-1", !compact && "basis-full sm:basis-auto")}>
          {!compact && kicker && <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#7f93a8]">{kicker}</p>}
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <h2 className={compact ? "truncate text-[12.5px] font-medium text-[#edf3f7]" : "truncate text-[15px] font-medium text-[#f1f5f8]"}>{title}</h2>
            {meta && !tight && <span className="min-w-0 max-w-full">{meta}</span>}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <div className="relative" ref={aiRef}>
            <button
              type="button"
              onClick={() => setAiOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={aiOpen}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#c6f75a]/30 bg-[#c6f75a]/[0.08] px-2.5 text-[11.5px] font-medium text-[#d6f7a0] transition-colors hover:border-[#c6f75a]/55 hover:bg-[#c6f75a]/[0.14]"
              title="Ask Screen Intelligence about this view"
            >
              <Sparkles size={13} /> <span className={tight ? "hidden" : compact ? "hidden sm:inline" : ""}>Ask AI</span>
              <ChevronDown size={12} className={cn("transition-transform", aiOpen && "rotate-180")} />
            </button>
            {aiOpen && (
              <div className="absolute right-0 top-[calc(100%+8px)] z-50 w-[min(320px,84vw)] rounded-xl border border-white/10 bg-[#0b131f]/98 p-1.5 shadow-2xl backdrop-blur-xl" role="menu" aria-label="AI actions">
                <p className="px-2.5 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#7f93a8]">Explain this view</p>
                {explainPrompts.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    role="menuitem"
                    onClick={() => askAI(p.prompt)}
                    className="flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left text-[12px] leading-snug text-[#dbe5ed] transition-colors hover:bg-white/[0.07]"
                  >
                    <Sparkles size={12} className="mt-0.5 shrink-0 text-[#c6f75a]" />
                    <span>{p.label}</span>
                  </button>
                ))}
                <div className="my-1 border-t border-white/[0.08]" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => askAI(reportPrompt)}
                  className="flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left text-[12px] leading-snug text-[#dbe5ed] transition-colors hover:bg-white/[0.07]"
                >
                  <FileText size={12} className="mt-0.5 shrink-0 text-[#ffb056]" />
                  <span>Create a report from this view</span>
                </button>
                <p className="px-2.5 pb-1.5 pt-1 text-[10px] leading-relaxed text-[#7f93a8]">Uses this screen's structured data, layers and selections. The answer is saved to your Research library.</p>
              </div>
            )}
          </div>

          {!tight && (
            <button
              type="button"
              onClick={() => toggleFavorite(vizId)}
              aria-pressed={favorite}
              aria-label={favorite ? "Remove from favorites" : "Save to favorites"}
              title={favorite ? "Saved to favorites" : "Save to favorites"}
              className={cn(ICON_BTN, favorite && "border-[#ffb056]/45 text-[#ffb056]")}
            >
              <Star size={14} fill={favorite ? "currentColor" : "none"} />
            </button>
          )}

          <button type="button" onClick={() => setCustomizeOpen(true)} className={ICON_BTN} aria-label="Customise visualization" title="Customise camera, materials, lighting, colour and motion">
            <SlidersHorizontal size={14} />
          </button>

          {!tight && (
            <button type="button" onClick={handleReset} className={ICON_BTN} aria-label="Reset view" title="Reset view">
              <RotateCcw size={14} />
            </button>
          )}

          <button
            type="button"
            onClick={() => setFullscreen((v) => !v)}
            className={ICON_BTN}
            aria-label={fullscreen ? "Exit fullscreen" : "Fullscreen"}
            title={fullscreen ? "Exit fullscreen (Esc)" : "Fullscreen"}
          >
            {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>

          {compact && !tight && (
            <Link href={`/visualizations/${vizId}`} className={ICON_BTN} aria-label="Open full view" title="Open full view">
              <ArrowUpRight size={14} />
            </Link>
          )}
        </div>
      </div>

      {controls && (
        <div className={cn("flex flex-wrap items-center gap-x-2 gap-y-2 border-b border-white/[0.06] bg-[#070d17]/70", compact ? "px-2.5 py-1.5" : "px-3 py-2 sm:px-4")}>
          {controls}
        </div>
      )}

      {/* Stage */}
      <div ref={stageRef} className={stageCls} style={{ background: backgroundCss(settings.background), ...stageStyle }}>
        <div className="pointer-events-none absolute inset-0 z-0" style={{ background: STAGE_VIGNETTE }} aria-hidden="true" />
        {webgl === false ? (
          <div className="absolute inset-0 z-10">{renderFallback}</div>
        ) : (
          <VizBoundary fallback={<div className="absolute inset-0 z-10">{renderFallback}</div>}>
            <div className="absolute inset-0 z-10">{children({ settings, reducedMotion, active, resetSignal, fullscreen, compact, askAI })}</div>
          </VizBoundary>
        )}
      </div>

      <VizCustomize open={customizeOpen} onClose={() => setCustomizeOpen(false)} />
    </section>
  );

  /* Fullscreen uses a portal so the surface always covers the viewport, even when
     a parent page wrapper keeps a transform (which would trap position: fixed). */
  if (fullscreen && typeof document !== "undefined") return createPortal(section, document.body);
  return section;
}

export default VizSurface;
