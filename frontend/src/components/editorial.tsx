"use client";

/**
 * Editorial design-system primitives for Avel Trading Pannel.
 *
 * These components carry the publication-grade side of the product:
 * dark cinematic mastheads, hairline section rules, dense data tables,
 * underline category tabs, ticker ribbons, area sparklines and research cards.
 * They read the shared CSS tokens, so they work in all three visual modes.
 */

import { useId } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { cn, fmtPct, fmtPrice } from "@/lib/format";

/* ── Area sparkline (line + gradient fill, optional dark-background tone) ── */
export function AreaSpark({
  data,
  width = 120,
  height = 40,
  className = "",
  tone,
  strokeWidth = 1.6,
  fill = true,
  showDot = false,
}: {
  data?: number[] | null;
  width?: number;
  height?: number;
  className?: string;
  tone?: "up" | "down" | "accent" | "light" | "neutral";
  strokeWidth?: number;
  fill?: boolean;
  showDot?: boolean;
}) {
  const gradientId = useId().replace(/:/g, "");
  const points = (data || []).filter((v) => typeof v === "number" && Number.isFinite(v));
  if (points.length < 2) return <span className={cn("num text-[11px] text-muted", className)}>—</span>;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const coords = points.map((v, i) => [
    (i / (points.length - 1)) * (width - 2) + 1,
    height - 2 - ((v - min) / span) * (height - 5),
  ]);
  const path = coords.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const up = points[points.length - 1] >= points[0];
  const color =
    tone === "light"
      ? "#dbe7ee"
      : tone === "accent"
      ? "rgb(var(--accent))"
      : tone === "neutral"
      ? "rgb(var(--muted))"
      : tone === "up"
      ? "rgb(var(--up))"
      : tone === "down"
      ? "rgb(var(--down))"
      : up
      ? "rgb(var(--up))"
      : "rgb(var(--down))";
  const area = `${path} L${width - 1},${height} L1,${height} Z`;
  const [lx, ly] = coords[coords.length - 1];
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className={cn("shrink-0 overflow-visible", className)} aria-hidden="true">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={fill ? 0.28 : 0} />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {fill && <path d={area} fill={`url(#${gradientId})`} />}
      <path d={path} fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
      {showDot && <circle cx={lx} cy={ly} r={2.1} fill={color} stroke="rgb(var(--surface))" strokeWidth={1} />}
    </svg>
  );
}

/* ── Dark cinematic masthead ─────────────────────────────────────────────── */
function MastheadBackdropSpark({ data }: { data: number[] }) {
  const gradientId = useId().replace(/:/g, "");
  const pts = data.filter((v) => typeof v === "number" && Number.isFinite(v));
  if (pts.length < 3) return null;
  const W = 760;
  const H = 280;
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 1;
  const coords = pts.map((v, i) => [
    12 + (i / (pts.length - 1)) * (W - 24),
    H - 18 - ((v - min) / span) * (H - 56),
  ]);
  const path = coords.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${path} L${W - 12},${H} L12,${H} Z`;
  const [lx, ly] = coords[coords.length - 1];
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-y-0 right-0 z-0 hidden h-full w-[62%] opacity-90 md:block"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${gradientId}-fill`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#8ea9ff" stopOpacity="0.20" />
          <stop offset="100%" stopColor="#8ea9ff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${gradientId}-line`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#6f86e8" stopOpacity="0.15" />
          <stop offset="55%" stopColor="#a9bcff" stopOpacity="0.65" />
          <stop offset="100%" stopColor="#f3f5f9" stopOpacity="0.9" />
        </linearGradient>
        <filter id={`${gradientId}-glow`} x="-20%" y="-40%" width="140%" height="180%">
          <feGaussianBlur stdDeviation="4.5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <path d={area} fill={`url(#${gradientId}-fill)`} />
      <path d={path} fill="none" stroke={`url(#${gradientId}-line)`} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" filter={`url(#${gradientId}-glow)`} vectorEffect="non-scaling-stroke" />
      <path d={path} fill="none" stroke="#8ea9ff" strokeOpacity="0.22" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" transform="translate(0 22)" vectorEffect="non-scaling-stroke" />
      <circle cx={lx} cy={ly} r="4.2" fill="#ffb066" filter={`url(#${gradientId}-glow)`} />
      <circle cx={lx} cy={ly} r="12" fill="none" stroke="rgba(255,176,102,0.45)" strokeWidth="1" />
    </svg>
  );
}

export function Masthead({
  kicker,
  title,
  subtitle,
  meta,
  actions,
  spark,
  children,
  className = "",
}: {
  kicker?: React.ReactNode;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  spark?: number[] | null;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("ed-masthead overflow-hidden rounded-[22px] sm:rounded-[26px]", className)}>
      {spark && spark.length > 2 && <MastheadBackdropSpark data={spark} />}
      <div className="relative z-10 px-5 pb-5 pt-6 sm:px-9 sm:pb-6 sm:pt-8 lg:px-11 lg:pt-9">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
          {kicker && <p className="ed-mast-kicker text-[10.5px] font-semibold uppercase tracking-[0.2em]">{kicker}</p>}
          {meta && <div className="ed-mast-muted flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">{meta}</div>}
        </div>
        <div className="mt-5 max-w-[46rem] sm:mt-7">
          <h1 className="ed-title text-[2rem] text-[#f3f6f8] sm:text-[2.45rem] lg:text-[2.85rem]">{title}</h1>
          {subtitle && <p className="ed-mast-muted mt-3 max-w-2xl text-[13.5px] leading-relaxed sm:text-[14.5px]">{subtitle}</p>}
        </div>
        {actions && <div className="mt-5 flex flex-wrap items-center gap-2">{actions}</div>}
        {children}
      </div>
    </header>
  );
}

/** Buttons that sit on the dark masthead (explicit colours, independent of mode). */
export function MastButton({
  children,
  href,
  onClick,
  primary = false,
  className = "",
}: {
  children: React.ReactNode;
  href?: string;
  onClick?: () => void;
  primary?: boolean;
  className?: string;
}) {
  const cls = cn(
    "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full border px-4 py-1.5 text-[12px] font-semibold transition-colors",
    primary
      ? "border-[#f3f5f9] bg-[#f3f5f9] font-bold text-[#05060c] hover:bg-white"
      : "border-white/15 bg-white/[0.05] text-[#e6ecfa] hover:border-white/25 hover:bg-white/[0.09]",
    className
  );
  if (href) {
    return (
      <Link href={href} className={cls}>
        {children}
      </Link>
    );
  }
  return (
    <button type="button" onClick={onClick} className={cls}>
      {children}
    </button>
  );
}

/* ── Section header with hairline rule and index number ─────────────────── */
export function SectionHead({
  id,
  index,
  kicker,
  title,
  description,
  action,
  className = "",
}: {
  id?: string;
  index?: string;
  kicker?: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("ed-section-head", className)}>
      <div className="min-w-0 max-w-3xl">
        {(kicker || index) && (
          <p className="kicker mb-1.5">
            {index && <span className="ed-index">{index}</span>}
            {kicker}
          </p>
        )}
        <h2>{title}</h2>
        {description && <p className="mt-1.5 max-w-2xl text-[12.5px] leading-relaxed text-muted">{description}</p>}
      </div>
      {action && <div className="flex shrink-0 items-center gap-2 pb-0.5">{action}</div>}
    </div>
  );
}

export function SectionLink({ href, children, className = "" }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <Link href={href} className={cn("group inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:underline", className)}>
      {children}
      <ArrowRight size={12} className="transition-transform group-hover:translate-x-0.5" />
    </Link>
  );
}

/* ── Ticker ribbon ───────────────────────────────────────────────────────── */
export interface TickerItem {
  symbol: string;
  name?: string;
  price: number | null | undefined;
  change_pct: number | null | undefined;
  href?: string;
  unit?: string;
  asset_class?: string;
  is_demo?: boolean;
}

export function TickerStrip({
  items,
  tone = "light",
  className = "",
}: {
  items: TickerItem[];
  tone?: "light" | "dark";
  className?: string;
}) {
  const dark = tone === "dark";
  return (
    <div className={cn("ticker-rail", className)} role="list" aria-label="Market ticker">
      {items.map((q) => {
        const chg = q.change_pct;
        const chgCls = chg === null || chg === undefined ? (dark ? "text-[#8d9aa5]" : "text-muted") : chg >= 0 ? (dark ? "text-[#b8f24a]" : "up") : dark ? "text-[#ff5c8f]" : "down";
        const inner = (
          <>
            <span className={cn("font-mono text-[11px] font-semibold tracking-wide", dark ? "text-[#f2f6f8]" : "text-ink")}>{q.symbol}</span>
            {q.name && <span className={cn("hidden text-[11.5px] sm:inline", dark ? "text-[#93a2af]" : "text-muted")}>{q.name}</span>}
            <span className={cn("num text-[12px]", dark ? "text-[#e6edf2]" : "text-ink")}>{fmtPrice(q.price, q.unit, q.asset_class)}</span>
            <span className={cn("num text-[11.5px] font-medium", chgCls)}>{fmtPct(chg)}</span>
            {q.is_demo && <span className="h-1.5 w-1.5 rounded-full bg-warn" title="Demo data" aria-label="Demo data" />}
          </>
        );
        return q.href ? (
          <Link key={q.symbol} href={q.href} role="listitem" className="ticker-item">
            {inner}
          </Link>
        ) : (
          <span key={q.symbol} role="listitem" className="ticker-item">
            {inner}
          </span>
        );
      })}
    </div>
  );
}

/* ── Underline category tabs ─────────────────────────────────────────────── */
export interface CategoryTab {
  id: string;
  label: React.ReactNode;
  count?: number | string;
}

export function CategoryTabs({
  items,
  active,
  onChange,
  className = "",
  ariaLabel = "Categories",
}: {
  items: CategoryTab[];
  active: string;
  onChange: (id: string) => void;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <div className={cn("hide-scrollbar flex items-center gap-5 overflow-x-auto", className)} role="tablist" aria-label={ariaLabel}>
      {items.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={active === t.id}
          data-active={active === t.id}
          onClick={() => onChange(t.id)}
          className="ed-tab"
        >
          {t.label}
          {t.count !== undefined && <span className="num text-[10.5px] opacity-70">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/* ── Editorial research/article card ─────────────────────────────────────── */
export function EditorialCard({
  kicker,
  title,
  standfirst,
  meta,
  href,
  actionLabel = "Read",
  tone,
  featured = false,
  className = "",
}: {
  kicker?: React.ReactNode;
  title: React.ReactNode;
  standfirst?: React.ReactNode;
  meta?: React.ReactNode;
  href: string;
  actionLabel?: string;
  tone?: string;
  featured?: boolean;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "group relative flex h-full flex-col rounded-2xl border border-line/75 bg-surface/80 p-5 transition-all duration-200 hover:-translate-y-0.5 hover:border-accent/40 hover:shadow-lift",
        featured && "p-6 sm:p-7",
        className
      )}
    >
      {kicker && <p className={cn("kicker mb-2.5", tone)}>{kicker}</p>}
      <h3 className={cn("ed-headline font-medium", featured ? "text-[1.5rem] leading-[1.12] sm:text-[1.8rem]" : "text-[1.08rem] leading-[1.2]")}>{title}</h3>
      {standfirst && <p className={cn("mt-2.5 text-[12.5px] leading-relaxed text-muted", featured && "text-[13.5px]")}>{standfirst}</p>}
      <div className="mt-auto flex items-end justify-between gap-3 pt-4">
        {meta ? <div className="text-[11px] text-muted">{meta}</div> : <span />}
        <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-accent opacity-0 transition-opacity group-hover:opacity-100">
          {actionLabel} <ArrowUpRight size={13} />
        </span>
      </div>
    </Link>
  );
}

/* ── Small inline change text ────────────────────────────────────────────── */
export function Delta({ value, digits = 2, className = "" }: { value: number | null | undefined; digits?: number; className?: string }) {
  if (value === null || value === undefined || !Number.isFinite(value)) return <span className={cn("num text-muted", className)}>—</span>;
  return (
    <span className={cn("num tabular-nums", value > 0 ? "up" : value < 0 ? "down" : "text-muted", className)}>
      {value > 0 ? "+" : ""}
      {value.toFixed(digits)}%
    </span>
  );
}
