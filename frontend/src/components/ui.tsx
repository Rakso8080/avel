"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, Inbox, Loader2, RefreshCw, X } from "lucide-react";
import { cn, fmtPct } from "@/lib/format";

/* ── Brand ─────────────────────────────────────────────────────────── */
export function AvelMark({ size = 30, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none" className={className} aria-hidden="true">
      <circle cx="20" cy="20" r="18" stroke="currentColor" strokeOpacity="0.22" strokeWidth="1.2" />
      <path d="M7 27.5C11.5 18 19.5 10.5 33 8.5C26.5 12.8 22.5 18.4 20.6 28.2C17.4 24.6 12.6 24.9 7 27.5Z" fill="rgb(var(--accent))" />
      <path d="M13.5 30.5C18 27.8 23.5 27.4 29 29" stroke="rgb(var(--accent-2))" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="27.3" cy="12.3" r="1.7" fill="rgb(var(--accent-2))" />
    </svg>
  );
}

export function Wordmark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex min-w-0 flex-col justify-center leading-none">
      <span className={cn("font-display font-bold tracking-[0.08em] text-ink", compact ? "text-[15px]" : "text-[17px]")}>AVEL</span>
      <span className={cn("mt-1 whitespace-nowrap font-bold uppercase text-muted", compact ? "text-[7.5px] tracking-[0.15em]" : "text-[8.5px] tracking-[0.17em]")}>Trading Pannel</span>
    </span>
  );
}

/* ── Badges ────────────────────────────────────────────────────────── */
type Tone = "neutral" | "accent" | "up" | "down" | "warn" | "info" | "demo";

const toneClass: Record<Tone, string> = {
  neutral: "border-line/90 text-muted bg-surface/60",
  accent: "border-accent/35 text-accent bg-accent/10",
  up: "border-up/30 text-up bg-up/10",
  down: "border-down/30 text-down bg-down/10",
  warn: "border-warn/35 text-warn bg-warn/10",
  info: "border-info/30 text-info bg-info/10",
  demo: "border-warn/40 text-warn bg-warn/10",
};

export function Badge({ children, tone = "neutral", className = "", title }: { children: React.ReactNode; tone?: Tone; className?: string; title?: string }) {
  return (
    <span title={title} className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold leading-4", toneClass[tone], className)}>
      {children}
    </span>
  );
}

export function DataBadge({ isDemo, freshnessLabel, sourceLabel, className = "", title }: { isDemo?: boolean; freshnessLabel?: string; sourceLabel?: string; className?: string; title?: string }) {
  const demo = Boolean(isDemo);
  const label = freshnessLabel || (demo ? "Demo data" : "Delayed");
  const tone: Tone = demo ? "demo" : /live/i.test(label) ? "up" : "neutral";
  return (
    <span
      title={title || (demo ? "Simulated demo data — not real market data" : `${sourceLabel || "Provider"} data. May be delayed. Confirm with your broker before trading.`)}
      className={cn("inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium leading-4", toneClass[tone], className)}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", demo ? "bg-warn" : /live/i.test(label) ? "bg-up" : "bg-muted")} />
      {label}
    </span>
  );
}

export function PriceChange({ value, digits = 2, className = "", suffix = "%" }: { value: number | null | undefined; digits?: number; className?: string; suffix?: string }) {
  if (value === null || value === undefined) return <span className={cn("num text-muted", className)}>—</span>;
  const cls = value > 0 ? "up" : value < 0 ? "down" : "text-muted";
  return <span className={cn("num font-medium", cls, className)}>{suffix === "%" ? fmtPct(value, digits) : `${value > 0 ? "+" : ""}${value.toFixed(digits)}`}</span>;
}

export function StanceBadge({ stance }: { stance: string }) {
  const s = (stance || "").toLowerCase();
  const tone: Tone = s === "bullish" ? "up" : s === "bearish" ? "down" : s === "cautious" ? "warn" : s === "not_applicable" ? "neutral" : "info";
  const label = s === "not_applicable" ? "n/a" : s || "—";
  return <Badge tone={tone} className="capitalize">{label}</Badge>;
}

export function ConfidenceBadge({ level }: { level?: string | null }) {
  const l = (level || "").toLowerCase();
  return <Badge tone={l === "high" ? "up" : l === "medium" ? "warn" : "down"} className="capitalize">{level ? `${level} confidence` : "confidence n/a"}</Badge>;
}

/* ── Layout primitives ─────────────────────────────────────────────── */
export function PageHeader({ kicker, title, description, actions }: { kicker?: string; title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-7 border-b border-line/70 pb-5">
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
        <div className="max-w-3xl">
          {kicker && <p className="kicker mb-2.5">{kicker}</p>}
          <h1 className="display-title text-ink">{title}</h1>
          {description && <p className="mt-2.5 max-w-2xl text-[13.5px] leading-relaxed text-muted">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2 md:flex-nowrap">{actions}</div>}
      </div>
    </div>
  );
}

export function SectionHeading({ kicker, title, description, action, className = "" }: { kicker?: string; title: string; description?: string; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("mb-4 flex items-end justify-between gap-3 border-t border-line/70 pt-4", className)}>
      <div>
        {kicker && <p className="kicker mb-1.5">{kicker}</p>}
        <h2 className="font-display text-[1.1rem] leading-[1.25] tracking-[-0.03em] text-ink">{title}</h2>
        {description && <p className="mt-1.5 max-w-2xl text-[12.5px] leading-relaxed text-muted">{description}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function Stat({ label, value, sub, tone, className = "" }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "up" | "down" | "warn" | "muted"; className?: string }) {
  const toneCls = tone === "up" ? "up" : tone === "down" ? "down" : tone === "warn" ? "text-warn" : "";
  return (
    <div className={cn("min-w-0", className)}>
      <p className="kicker truncate">{label}</p>
      <p className={cn("num mt-1 truncate text-[1.35rem] font-medium leading-tight text-ink", toneCls)}>{value}</p>
      {sub && <p className="mt-1 text-[11.5px] text-muted">{sub}</p>}
    </div>
  );
}

export function Card({ children, className = "", ...rest }: React.HTMLAttributes<HTMLDivElement> & { children: React.ReactNode }) {
  return (
    <div className={cn("card", className)} {...rest}>
      {children}
    </div>
  );
}

/* ── States ────────────────────────────────────────────────────────── */
export function Spinner({ size = 16, className = "" }: { size?: number; className?: string }) {
  return <Loader2 size={size} className={cn("animate-spin text-muted", className)} aria-hidden="true" />;
}

/** Calm orbital loader: a slow dashed ring, one orbiting accent bead and a soft core. */
export function OrbitalLoader({ size = 22, className = "" }: { size?: number; className?: string }) {
  return (
    <span className={cn("relative inline-grid shrink-0 place-items-center", className)} style={{ width: size, height: size }} aria-hidden="true">
      <span className="orbital-ring absolute inset-0 rounded-full border border-line/80" />
      <span className="orbital-dot absolute inset-0">
        <span className="absolute left-1/2 top-0 h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-accent shadow-[0_0_10px_rgb(var(--accent)/0.8)]" />
        <span className="absolute bottom-0 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-accent/50" />
      </span>
      <span className="h-1 w-1 rounded-full bg-accent/60" />
    </span>
  );
}

export function LoadingBlock({ label = "Loading", className = "" }: { label?: string; className?: string }) {
  return (
    <div className={cn("flex items-center justify-center gap-3 py-12 text-[12.5px] tracking-[0.01em] text-muted", className)} role="status">
      <OrbitalLoader /> <span>{label}…</span>
    </div>
  );
}

export function ErrorState({ message, onRetry, className = "" }: { message: string; onRetry?: () => void; className?: string }) {
  return (
    <div className={cn("flex flex-col items-center justify-center gap-3 rounded-xl border border-down/25 bg-down/5 px-5 py-10 text-center", className)} role="alert">
      <AlertCircle size={22} className="text-down" />
      <p className="max-w-lg text-[13px] text-ink">{message}</p>
      {onRetry && (
        <button onClick={onRetry} className="btn btn-sm">
          <RefreshCw size={13} /> Retry
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, message, action, icon }: { title: string; message?: string; action?: React.ReactNode; icon?: React.ReactNode }) {
  return (
    <div className="relative isolate flex flex-col items-center justify-center gap-2.5 overflow-hidden rounded-2xl border border-dashed border-line/90 bg-surface/35 px-6 py-14 text-center">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-32 bg-[radial-gradient(55%_100%_at_50%_0%,rgb(var(--accent)/0.12),transparent_72%)]"
      />
      <span className="relative mb-2 grid h-14 w-14 place-items-center rounded-full border border-line/80 bg-surface-2/70 text-muted shadow-[inset_0_1px_0_rgb(255_255_255/0.10),0_10px_26px_-14px_rgb(0_0_0/0.5)]">
        <span aria-hidden="true" className="absolute -inset-2.5 rounded-full border border-dashed border-line/70 opacity-80" />
        <span aria-hidden="true" className="absolute -inset-2.5 rounded-full border-t border-accent/60 opacity-70" />
        {icon || <Inbox size={22} />}
      </span>
      <p className="relative font-display text-[1rem] leading-snug text-ink">{title}</p>
      {message && <p className="relative max-w-md text-[13px] leading-relaxed text-muted">{message}</p>}
      {action && <div className="relative mt-2">{action}</div>}
    </div>
  );
}

/* ── Inputs ────────────────────────────────────────────────────────── */
export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (next: boolean) => void; label?: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4">
      {(label || hint) && (
        <span>
          {label && <span className="block text-[13px] text-ink">{label}</span>}
          {hint && <span className="mt-0.5 block text-[11.5px] text-muted">{hint}</span>}
        </span>
      )}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label || "Toggle"}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative h-5 w-9 shrink-0 rounded-full border shadow-[inset_0_1px_2px_rgb(0_0_0/0.25)] transition-colors duration-200 active:scale-95",
          checked ? "border-accent bg-accent" : "border-line bg-surface-2",
        )}
      >
        <span
          className={cn(
            "absolute left-0.5 top-0.5 h-3.5 w-3.5 rounded-full shadow-[0_1px_3px_rgb(0_0_0/0.35)] transition-[transform,background-color] duration-200 ease-calm",
            checked ? "translate-x-4 bg-white" : "translate-x-0 bg-muted",
          )}
        />
      </button>
    </label>
  );
}

export function Tabs({ tabs, value, onChange, className = "" }: { tabs: { id: string; label: string; count?: number }[]; value: string; onChange: (id: string) => void; className?: string }) {
  return (
    <div className={cn("flex flex-wrap gap-1 rounded-lg border border-line bg-surface/60 p-1", className)} role="tablist">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={cn(
            "rounded-md px-3 py-1.5 text-[12.5px] font-medium transition-colors",
            value === t.id ? "bg-surface text-ink shadow-soft" : "text-muted hover:text-ink",
          )}
        >
          {t.label}
          {t.count !== undefined && <span className="ml-1.5 text-[11px] text-muted">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ options, value, onChange, size = "md", className = "" }: { options: { value: T; label: React.ReactNode; title?: string }[]; value: T; onChange: (v: T) => void; size?: "sm" | "md"; className?: string }) {
  return (
    <div className={cn("inline-flex items-center gap-0.5 rounded-full border border-line bg-surface/70 p-1", className)}>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          title={opt.title}
          onClick={() => onChange(opt.value)}
          className={cn(
            "rounded-full font-semibold transition-all duration-200",
            size === "sm" ? "px-3 py-1 text-[11.5px]" : "px-3.5 py-1.5 text-[12.5px]",
            value === opt.value ? "seg-active" : "text-muted hover:text-ink",
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

/* ── Modal ─────────────────────────────────────────────────────────── */
export function Modal({ open, onClose, title, children, width = "max-w-lg", footer }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; width?: string; footer?: React.ReactNode }) {
  // Portal to <body> so the fixed overlay is anchored to the viewport even when
  // an ancestor (for example the page-enter animation) keeps a transform.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  const overlay = (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-black/50 px-4 py-[8vh] backdrop-blur-md" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={title}
            initial={{ opacity: 0, y: 18, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.985 }}
            transition={{ type: "spring", stiffness: 420, damping: 34, mass: 0.8 }}
            className={cn("glass-strong relative w-full overflow-hidden rounded-[22px] shadow-lift", width)}
          >
            <span aria-hidden="true" className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-white/55 to-transparent opacity-60" />
            <div className="flex items-center justify-between gap-4 border-b border-line/70 px-5 py-4">
              <h3 className="font-display text-lg leading-tight text-ink">{title}</h3>
              <button className="btn-ghost rounded-lg p-1.5" onClick={onClose} aria-label="Close dialog">
                <X size={16} />
              </button>
            </div>
            <div className="px-5 py-4">{children}</div>
            {footer && <div className="flex items-center justify-end gap-2 border-t border-line/70 bg-surface/30 px-5 py-3.5">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
  if (!mounted) return null;
  return createPortal(overlay, document.body);
}

/* ── Table helper ──────────────────────────────────────────────────── */
export function TableWrap({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("overflow-x-auto rounded-xl border border-line bg-surface", className)}>{children}</div>;
}

export function DemoNotice({ children, className = "" }: { children?: React.ReactNode; className?: string }) {
  return (
    <p className={cn("flex items-start gap-2 rounded-lg border border-warn/25 bg-warn/5 px-3 py-2 text-[11.5px] leading-relaxed text-muted", className)}>
      <span className="mt-1 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-warn" />
      <span>{children || "Demo data is simulated for product demonstration. It is not real market data."}</span>
    </p>
  );
}
