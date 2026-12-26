"use client";

/**
 * Command center widgets. Each one renders real data from the existing API and
 * uses explicit dark styling so panels look consistent in every visual mode.
 * Widgets never invent values; loading, error and empty states are explicit.
 */
import { memo, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Sparkles } from "lucide-react";
import { useApi, useQuotes } from "@/lib/hooks";
import { qs } from "@/lib/api";
import { cn, fmtPrice, fmtVolume, relativeTime } from "@/lib/format";
import { fmtMoney } from "@/components/wealth/shared";
import type {
  Candle,
  CandleResponse,
  MarketStatus,
  NewsItem,
  PortfolioDetail,
  PortfolioSummary,
  Quote,
  ResearchSummary,
  RiskPortfolio,
} from "@/lib/types";
import { VizHost } from "@/lib/viz/catalog";
import type { VizId, WorkspacePanel } from "@/lib/viz/types";
import { CHART_TIMEFRAMES, type ChartTimeframe } from "./types";
import { vizDef } from "./helpers";
import { ChangeText, DECK_BTN, DemoPill, WidgetEmpty, WidgetError, WidgetLink, WidgetLoading } from "./ui";

export type WidgetProps = {
  panel: WorkspacePanel;
  activeSymbol: string;
  onPublishSymbol: (symbol: string) => void;
  onUpdateConfig: (panelId: string, patch: Record<string, any>) => void;
};

/** /api/portfolios returns a summary plus an optional per-portfolio error message. */
type PortfolioRow = PortfolioSummary & { error?: string | null; cash?: number | null; holdings_count?: number };

function resolveSymbol(panel: WorkspacePanel, activeSymbol: string, fallback = "SPX"): string {
  if (panel.followSymbol && activeSymbol) return activeSymbol.trim().toUpperCase();
  const cfg = typeof panel.config?.symbol === "string" ? panel.config.symbol.trim().toUpperCase() : "";
  return cfg || (activeSymbol || fallback).trim().toUpperCase();
}

/* ── Watchlist ───────────────────────────────────────────────────────────── */

const WatchlistWidget = memo(function WatchlistWidget({ panel, activeSymbol, onPublishSymbol }: WidgetProps) {
  const symbols = useMemo<string[]>(() => {
    const raw = Array.isArray(panel.config?.symbols) ? panel.config.symbols : [];
    const out: string[] = [];
    for (const item of raw) {
      const sym = String(item).trim().toUpperCase();
      if (sym && !out.includes(sym)) out.push(sym);
    }
    return out;
  }, [panel.config?.symbols]);
  const { quotes, loading, error, refetch } = useQuotes(symbols, 30000);
  const canPublish = panel.publishSymbol !== false;
  const hasQuotes = Object.keys(quotes).length > 0;

  if (symbols.length === 0) {
    return <WidgetEmpty title="No symbols in this watchlist" body="Open panel settings (gear icon) to add symbols from the tracked catalog." />;
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
        {error && !hasQuotes ? (
          <WidgetError message={error} onRetry={refetch} />
        ) : (
          <ul className="space-y-0.5">
            {symbols.map((sym) => {
              const q = quotes[sym];
              const active = sym === activeSymbol;
              const row = (
                <>
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5">
                      <span className="font-mono text-[11.5px] font-semibold tracking-tight text-[#eef4f8]">{sym}</span>
                      {q?.is_demo && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#ffb066]" title="Simulated demo data" aria-label="Simulated demo data" />}
                    </span>
                    <span className="mt-0.5 block truncate text-[10px] text-[#7f93a8]">{q?.name ?? (loading ? "Loading…" : "Quote unavailable")}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="num block text-[11.5px] text-[#e6eef5]">{q ? fmtPrice(q.price, undefined, q.asset_class) : "—"}</span>
                    <ChangeText value={q?.change_pct} className="text-[10px]" />
                  </span>
                </>
              );
              return (
                <li key={sym}>
                  {canPublish ? (
                    <button
                      type="button"
                      onClick={() => onPublishSymbol(sym)}
                      aria-pressed={active}
                      title={`Set ${sym} as the workspace asset`}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 rounded-lg border px-2 py-1.5 text-left transition-colors",
                        active ? "border-[#8ea9ff]/50 bg-[#8ea9ff]/[0.09]" : "border-transparent hover:border-white/10 hover:bg-white/[0.04]",
                      )}
                    >
                      {row}
                    </button>
                  ) : (
                    <div className={cn("flex items-center justify-between gap-2 rounded-lg border px-2 py-1.5", active ? "border-[#8ea9ff]/40 bg-[#8ea9ff]/[0.07]" : "border-transparent")}>
                      {row}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="mt-2 flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-white/[0.06] pt-1.5 text-[10px] text-[#7f93a8]">
        <span>{canPublish ? "Click a row to set the workspace asset" : "Asset publishing is off"}</span>
        <Link href={`/terminal?symbol=${encodeURIComponent(activeSymbol || symbols[0])}`} className="inline-flex items-center gap-1 font-medium text-[#8fa5b8] hover:text-[#c9f5ec]">
          Terminal <ArrowUpRight size={10} />
        </Link>
      </div>
    </div>
  );
});

/* ── Quote ───────────────────────────────────────────────────────────────── */

const QuoteWidget = memo(function QuoteWidget({ panel, activeSymbol }: WidgetProps) {
  const symbol = resolveSymbol(panel, activeSymbol);
  const { data, loading, error, refetch } = useApi<{ quote: Quote }>(`/api/market/quote/${encodeURIComponent(symbol)}`, [symbol], { refreshMs: 30000 });
  const q = data?.quote && data.quote.symbol === symbol ? data.quote : null;

  if (loading && !q) return <WidgetLoading label={`Loading ${symbol}…`} />;
  if (error && !q) return <WidgetError message={error} onRetry={refetch} />;
  if (!q) return <WidgetEmpty title="Quote unavailable" body={`No quote returned for ${symbol}.`} />;

  const range = q.day_low != null && q.day_high != null ? `${fmtPrice(q.day_low, undefined, q.asset_class)} – ${fmtPrice(q.day_high, undefined, q.asset_class)}` : "—";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5">
            <span className="font-mono text-[12px] font-semibold text-[#eef4f8]">{q.symbol}</span>
            <DemoPill isDemo={Boolean(q.is_demo)} />
          </p>
          <p className="mt-0.5 truncate text-[10.5px] text-[#7f93a8]">{q.name}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="num text-[20px] font-medium leading-none tracking-tight text-[#f3f7fa]">{fmtPrice(q.price, undefined, q.asset_class)}</p>
          <p className="mt-1.5 flex items-center justify-end gap-2 text-[11px]">
            <ChangeText value={q.change_pct} className="text-[11.5px] font-medium" />
            {q.change != null && <span className={cn("num", (q.change ?? 0) >= 0 ? "text-[#8ea9ff]" : "text-[#f6607c]")}>{q.change > 0 ? "+" : ""}{q.change.toFixed(Math.abs(q.change) < 10 && q.asset_class === "forex" ? 4 : 2)}</span>}
          </p>
        </div>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-white/[0.06] pt-2.5 text-[10.5px]">
        <div className="flex justify-between gap-2">
          <dt className="text-[#7f93a8]">Prev close</dt>
          <dd className="num text-[#dbe5ed]">{fmtPrice(q.prev_close, undefined, q.asset_class)}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-[#7f93a8]">Open</dt>
          <dd className="num text-[#dbe5ed]">{fmtPrice(q.open, undefined, q.asset_class)}</dd>
        </div>
        <div className="col-span-2 flex justify-between gap-2">
          <dt className="text-[#7f93a8]">Day range</dt>
          <dd className="num text-[#dbe5ed]">{range}</dd>
        </div>
        {q.volume != null && (
          <div className="flex justify-between gap-2">
            <dt className="text-[#7f93a8]">Volume</dt>
            <dd className="num text-[#dbe5ed]">{fmtVolume(q.volume)}</dd>
          </div>
        )}
        <div className="flex justify-between gap-2">
          <dt className="text-[#7f93a8]">Source</dt>
          <dd className="truncate text-right text-[#a9bac9]" title={`${q.source_label || q.source}${q.freshness_label ? ` · ${q.freshness_label}` : ""}`}>
            {q.source_label || q.source}
          </dd>
        </div>
      </dl>

      <div className="mt-auto flex items-center justify-between gap-2 border-t border-white/[0.06] pt-1.5 text-[10px] text-[#7f93a8]">
        <span className="truncate">{q.freshness_label || (q.delayed ? "Delayed" : "Latest available")}</span>
        <Link href={`/terminal?symbol=${encodeURIComponent(q.symbol)}`} className="inline-flex shrink-0 items-center gap-1 font-medium text-[#8fa5b8] hover:text-[#c9f5ec]">
          Open terminal <ArrowUpRight size={10} />
        </Link>
      </div>
    </div>
  );
});

/* ── Chart ───────────────────────────────────────────────────────────────── */

function fmtAxisValue(v: number): string {
  const digits = Math.abs(v) < 10 ? 4 : Math.abs(v) < 100 ? 2 : 1;
  return v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: digits });
}

/** Price formatting for the chart header: keep 4 decimals for sub-10 quotes (FX, some crypto). */
function fmtChartPrice(v: number): string {
  const digits = Math.abs(v) < 10 ? 4 : 2;
  return v.toLocaleString("en-US", { minimumFractionDigits: Math.abs(v) < 10 ? 4 : 2, maximumFractionDigits: digits });
}

function chartDate(t: number, withTime: boolean): string {
  const d = new Date(t * 1000);
  if (Number.isNaN(d.getTime())) return "—";
  const day = d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
  return withTime ? `${day} ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : day;
}

function DarkPriceChart({ candles, intraday }: { candles: Candle[]; intraday: boolean }) {
  const gradientId = useId().replace(/:/g, "");
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const pts = useMemo(() => candles.filter((c) => Number.isFinite(c.c)).map((c) => ({ t: c.t, c: c.c })), [candles]);

  if (pts.length < 2) {
    return <div className="flex h-full min-h-[90px] items-center justify-center rounded-lg border border-dashed border-white/10 text-[11px] text-[#7f93a8]">Not enough candles to draw a chart</div>;
  }

  const W = 620;
  const H = 210;
  const padL = 4;
  const padR = 48;
  const padT = 12;
  const padB = 20;
  const ys = pts.map((p) => p.c);
  let min = Math.min(...ys);
  let max = Math.max(...ys);
  if (min === max) {
    min -= Math.abs(min) * 0.02 || 1;
    max += Math.abs(max) * 0.02 || 1;
  }
  const pad = (max - min) * 0.08;
  const lo = min - pad;
  const hi = max + pad;
  const span = hi - lo || 1;
  const xAt = (i: number) => padL + (i / (pts.length - 1)) * (W - padL - padR);
  const yAt = (v: number) => padT + (1 - (v - lo) / span) * (H - padT - padB);
  const path = pts.map((p, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(2)},${yAt(p.c).toFixed(2)}`).join(" ");
  const area = `${path} L${xAt(pts.length - 1).toFixed(2)},${H - padB} L${padL},${H - padB} Z`;
  const up = pts[pts.length - 1].c >= pts[0].c;
  const stroke = up ? "#8ea9ff" : "#f6607c";
  const ticks = [hi - span * 0.1, (hi + lo) / 2, lo + span * 0.1];

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const vbX = ((e.clientX - rect.left) / rect.width) * W;
    const t = (vbX - padL) / (W - padL - padR);
    const idx = Math.round(Math.min(1, Math.max(0, t)) * (pts.length - 1));
    if (idx !== hover) setHover(idx);
  };

  const active = hover !== null ? pts[Math.min(hover, pts.length - 1)] : null;
  const activePrev = hover !== null && hover > 0 ? pts[hover - 1] : null;
  const activeChg = active && activePrev ? (active.c / activePrev.c - 1) * 100 : null;

  return (
    <div
      ref={wrapRef}
      className="relative h-full w-full touch-pan-y select-none"
      onPointerMove={onMove}
      onPointerDown={onMove}
      onPointerLeave={() => setHover(null)}
    >
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-full w-full overflow-visible" role="img" aria-label="Price chart">
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.26" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((v, i) => (
          <g key={i}>
            <line x1={padL} x2={W - padR} y1={yAt(v)} y2={yAt(v)} stroke="rgba(255,255,255,0.07)" strokeWidth="0.7" strokeDasharray="2 4" />
            <text x={W - padR + 6} y={yAt(v) + 3} fontSize="9" fill="#7f93a8" fontFamily="var(--font-mono)">
              {fmtAxisValue(v)}
            </text>
          </g>
        ))}
        <path d={area} fill={`url(#${gradientId})`} />
        <path d={path} fill="none" stroke={stroke} strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        {hover !== null && active && (
          <g>
            <line x1={xAt(Math.min(hover, pts.length - 1))} x2={xAt(Math.min(hover, pts.length - 1))} y1={padT} y2={H - padB} stroke="rgba(255,255,255,0.22)" strokeWidth="0.8" strokeDasharray="3 3" />
            <circle cx={xAt(Math.min(hover, pts.length - 1))} cy={yAt(active.c)} r="3.2" fill={stroke} stroke="#0e1422" strokeWidth="1.5" />
          </g>
        )}
        <text x={padL} y={H - 5} fontSize="9" fill="#7f93a8" fontFamily="var(--font-mono)">
          {chartDate(pts[0].t, intraday)}
        </text>
        <text x={W - padR} y={H - 5} fontSize="9" fill="#7f93a8" textAnchor="end" fontFamily="var(--font-mono)">
          {chartDate(pts[pts.length - 1].t, intraday)}
        </text>
      </svg>
      {active && (
        <div
          className="pointer-events-none absolute top-1 rounded-md border border-white/10 bg-[#0e1422]/95 px-2 py-1 text-[10px] leading-tight shadow-lg"
          style={{ left: hover !== null && hover / Math.max(1, pts.length - 1) > 0.6 ? "6%" : undefined, right: hover !== null && hover / Math.max(1, pts.length - 1) > 0.6 ? "16%" : undefined }}
        >
          <div className="flex items-center gap-2">
            <span className="num font-medium text-[#eef4f8]">{fmtAxisValue(active.c)}</span>
            <ChangeText value={activeChg} className="text-[10px]" />
          </div>
          <div className="mt-0.5 text-[#7f93a8]">{chartDate(active.t, intraday)}</div>
        </div>
      )}
    </div>
  );
}

const ChartWidget = memo(function ChartWidget({ panel, activeSymbol, onUpdateConfig }: WidgetProps) {
  const symbol = resolveSymbol(panel, activeSymbol);
  const tfRaw = typeof panel.config?.timeframe === "string" ? panel.config.timeframe : "1D";
  const tf: ChartTimeframe = (CHART_TIMEFRAMES as readonly string[]).includes(tfRaw) ? (tfRaw as ChartTimeframe) : "1D";
  const path = `/api/market/candles/${encodeURIComponent(symbol)}${qs({ tf, limit: 120 })}`;
  const { data, loading, error, refetch } = useApi<CandleResponse>(path, [symbol, tf], { refreshMs: 60000 });
  const view = data && data.symbol === symbol ? data : null;
  const candles = view?.candles ?? [];
  const last = candles.length ? candles[candles.length - 1].c : null;
  const prev = candles.length > 1 ? candles[candles.length - 2].c : null;
  const changePct = last !== null && prev ? (last / prev - 1) * 100 : null;
  const intraday = tf === "1h" || tf === "4h";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5">
            <span className="font-mono text-[12px] font-semibold text-[#eef4f8]">{symbol}</span>
            {view && <DemoPill isDemo={Boolean(view.meta?.is_demo)} />}
          </p>
          <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="num text-[19px] font-medium leading-none tracking-tight text-[#f3f7fa]">{last !== null ? fmtChartPrice(last) : "—"}</span>
            <ChangeText value={changePct} className="text-[11px] font-medium" />
            {view?.name && <span className="truncate text-[10.5px] text-[#7f93a8]">{view.name}</span>}
          </p>
        </div>
        <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-white/[0.03] p-0.5" role="group" aria-label="Chart timeframe">
          {CHART_TIMEFRAMES.map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={tf === t}
              onClick={() => onUpdateConfig(panel.id, { timeframe: t })}
              className={cn("rounded-md px-1.5 py-0.5 text-[10px] font-medium transition-colors", tf === t ? "bg-[#8ea9ff]/85 text-[#061019]" : "text-[#93a6ba] hover:text-white")}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      <div className="relative mt-2 min-h-0 flex-1">
        {loading && !view ? (
          <WidgetLoading label={`Loading ${symbol} candles…`} />
        ) : error && !view ? (
          <WidgetError message={error} onRetry={refetch} />
        ) : candles.length < 2 ? (
          <WidgetEmpty title="No candles returned" body={`No price history is available for ${symbol} on ${tf}. Try another timeframe or asset.`} />
        ) : (
          <DarkPriceChart candles={candles} intraday={intraday} />
        )}
      </div>

      <div className="mt-1.5 flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-white/[0.06] pt-1.5 text-[10px] text-[#7f93a8]">
        <span className="min-w-0 truncate">
          {view?.meta ? `${view.meta.source_label || view.meta.source}${view.meta.freshness_label ? ` · ${view.meta.freshness_label}` : ""} · ${candles.length} bars` : `${symbol} · ${tf}`}
        </span>
        <Link href={`/terminal?symbol=${encodeURIComponent(symbol)}&tf=${tf}`} className="inline-flex shrink-0 items-center gap-1 font-medium text-[#8fa5b8] hover:text-[#c9f5ec]">
          Full chart <ArrowUpRight size={10} />
        </Link>
      </div>
    </div>
  );
});

/* ── News ────────────────────────────────────────────────────────────────── */

const NewsWidget = memo(function NewsWidget({ panel, activeSymbol }: WidgetProps) {
  const scoped = panel.followSymbol || typeof panel.config?.symbol === "string";
  const symbol = panel.followSymbol
    ? (activeSymbol || "").trim().toUpperCase()
    : typeof panel.config?.symbol === "string"
    ? panel.config.symbol.trim().toUpperCase()
    : "";
  const path = `/api/news${qs({ symbol: scoped && symbol ? symbol : undefined, limit: 8 })}`;
  const { data, loading, error, refetch } = useApi<{ items: NewsItem[] }>(path, [path], { refreshMs: 120000 });
  const items = (data?.items ?? []).slice(0, 8);
  const anyDemo = items.some((n) => n.is_demo);

  if (loading && !data) return <WidgetLoading label="Loading headlines…" />;
  if (error && !data) return <WidgetError message={error} onRetry={refetch} />;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <p className="mb-1.5 shrink-0 text-[10px] text-[#7f93a8]">
        {scoped && symbol ? `Headlines mentioning ${symbol}` : "Latest market headlines"}
        {anyDemo ? " · includes demo items" : ""}
      </p>
      <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
        {items.length === 0 ? (
          <WidgetEmpty title="No headlines right now" body="The news feed returned no items for this filter." />
        ) : (
          <ul className="space-y-1.5">
            {items.map((n) => (
              <li key={n.id} className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2 transition-colors hover:border-white/15">
                <a
                  href={n.url || "#"}
                  target={n.url ? "_blank" : undefined}
                  rel="noreferrer noopener"
                  className="block text-[11.5px] font-medium leading-snug text-[#e6eef5] hover:text-[#d6f7a0]"
                >
                  {n.title}
                </a>
                <p className="mt-1 flex items-center gap-1.5 text-[10px] text-[#7f93a8]">
                  <span className="truncate">{n.source}</span>
                  <span aria-hidden="true">·</span>
                  <span className="shrink-0">{relativeTime(n.published_at)}</span>
                  {n.is_demo && <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-[#ffb066]" title="Simulated demo news item" aria-label="Simulated demo news item" />}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="mt-2 flex shrink-0 justify-end border-t border-white/[0.06] pt-1.5">
        <WidgetLink href={scoped && symbol ? `/news?symbol=${encodeURIComponent(symbol)}` : "/news"}>All headlines</WidgetLink>
      </div>
    </div>
  );
});

/* ── AI brief ────────────────────────────────────────────────────────────── */

function askAssistant(prompt: string) {
  window.dispatchEvent(new CustomEvent("avel:assistant", { detail: { prompt, auto: true } }));
}

const AiBriefWidget = memo(function AiBriefWidget({ panel, activeSymbol }: WidgetProps) {
  const symbol = resolveSymbol(panel, activeSymbol, "SPX");
  const recent = useApi<{ reports: ResearchSummary[] }>("/api/ai/research", [], { refreshMs: 0 });
  const reports = (recent.data?.reports ?? []).slice(0, 3);

  const prompts = useMemo(
    () => [
      {
        label: `What is moving ${symbol} today?`,
        prompt: `What is happening with ${symbol} today? Summarise price action, momentum and the main drivers using the available data.`,
      },
      {
        label: `Key risks for ${symbol}`,
        prompt: `What are the key risks for ${symbol} right now? Look at its sector, rates, currency and volatility.`,
      },
      {
        label: `Compare ${symbol} with peers`,
        prompt: `Compare ${symbol} with its closest peers on performance, momentum and correlation.`,
      },
    ],
    [symbol],
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1.5 text-[10.5px] text-[#8fa5b8]">
        <span className="rounded-full border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[10px] text-[#c8d6e3]">Active asset · {symbol}</span>
      </div>
      <div className="mt-2 space-y-1">
        {prompts.map((p) => (
          <button
            key={p.label}
            type="button"
            onClick={() => askAssistant(p.prompt)}
            title={p.prompt}
            className="flex w-full items-start gap-2 rounded-lg border border-white/[0.07] bg-white/[0.025] px-2.5 py-2 text-left text-[11.5px] leading-snug text-[#dbe5ed] transition-colors hover:border-[#8ea9ff]/40 hover:bg-[#8ea9ff]/[0.06]"
          >
            <Sparkles size={12} className="mt-0.5 shrink-0 text-[#8ea9ff]" />
            <span>{p.label}</span>
          </button>
        ))}
      </div>

      <div className="mt-3 min-h-0 flex-1 overflow-y-auto border-t border-white/[0.06] pt-2">
        <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]">Recent research</p>
        {recent.loading && !recent.data ? (
          <div className="mt-2"><WidgetLoading label="Loading library…" /></div>
        ) : recent.error && !recent.data ? (
          <p className="mt-1.5 text-[10.5px] text-[#c7a6a2]">Research library unavailable.</p>
        ) : reports.length === 0 ? (
          <p className="mt-1.5 text-[10.5px] leading-relaxed text-[#8fa5b8]">No saved research yet. Ask a question and the answer will appear here.</p>
        ) : (
          <ul className="mt-1.5 space-y-0.5">
            {reports.map((r) => (
              <li key={r.id}>
                <Link href={`/research?id=${r.id}`} className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1 text-[11px] text-[#cfdbe6] transition-colors hover:bg-white/[0.05] hover:text-white">
                  <span className="truncate">{r.title || r.query}</span>
                  {r.confidence && <span className="shrink-0 text-[9.5px] uppercase tracking-[0.08em] text-[#7f93a8]">{r.confidence}</span>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      <p className="mt-2 shrink-0 border-t border-white/[0.06] pt-1.5 text-[9.5px] leading-relaxed text-[#7f93a8]">
        Answers open in the AI assistant and are saved to your Research library. AI analysis is read-only.
      </p>
    </div>
  );
});

/* ── Portfolio ───────────────────────────────────────────────────────────── */

const PortfolioWidget = memo(function PortfolioWidget({ panel, activeSymbol, onPublishSymbol }: WidgetProps) {
  const list = useApi<PortfolioRow[]>("/api/portfolios", [], { refreshMs: 120000 });
  const rows = Array.isArray(list.data) ? list.data : [];
  const wanted = typeof panel.config?.portfolioId === "number" ? panel.config.portfolioId : null;
  const selected = (wanted !== null ? rows.find((p) => p.id === wanted) : undefined) ?? rows[0] ?? null;
  const detail = useApi<PortfolioDetail>(selected ? `/api/portfolios/${selected.id}` : null, [selected?.id], { refreshMs: 120000 });
  const d = detail.data && detail.data.id === selected?.id ? detail.data : null;

  if (list.loading && !list.data) return <WidgetLoading label="Loading portfolios…" />;
  if (list.error && !list.data) return <WidgetError message={list.error} onRetry={list.refetch} />;
  if (rows.length === 0) {
    return (
      <WidgetEmpty title="No portfolio yet" body="Record buys and sells in Portfolio. This widget then shows value, weights and P&L for your real tracked holdings.">
        <Link href="/portfolio" className={cn(DECK_BTN, "mt-1")}>Open Portfolio</Link>
      </WidgetEmpty>
    );
  }
  if (selected?.error) return <WidgetError message={selected.error} onRetry={() => { list.refetch(); detail.refetch(); }} />;
  if (detail.loading && !d) return <WidgetLoading label="Loading holdings…" />;
  if (detail.error && !d) return <WidgetError message={detail.error} onRetry={detail.refetch} />;
  if (!d) return <WidgetEmpty title="Portfolio detail unavailable" body="The portfolio summary loaded but its detail could not be computed." />;

  const holdings = [...d.holdings].sort((a, b) => (b.weight_pct ?? 0) - (a.weight_pct ?? 0)).slice(0, 7);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[10.5px] text-[#7f93a8]">
            <span className="truncate">{d.name}</span>
            {d.is_demo && <DemoPill isDemo title="Some prices are simulated demo data" />}
          </p>
          <p className="num mt-0.5 text-[20px] font-medium leading-none tracking-tight text-[#f3f7fa]">{fmtMoney(d.total_value, d.base_currency)}</p>
          <p className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10.5px]">
            <ChangeText value={d.return_pct} className="text-[11.5px] font-medium" />
            <span className="text-[#7f93a8]">total return</span>
            <span className="text-[#7f93a8]">· cash {fmtMoney(d.cash, d.base_currency)}</span>
          </p>
        </div>
        <Link href="/portfolio" className={cn(DECK_BTN, "px-2 py-1 text-[10.5px]")}>
          Open <ArrowUpRight size={10} />
        </Link>
      </div>

      <div className="mt-2.5 min-h-0 flex-1 overflow-y-auto pr-0.5">
        {holdings.length === 0 ? (
          <WidgetEmpty title="No open holdings" body="Cash only right now. Add a buy transaction in Portfolio." />
        ) : (
          <ul className="space-y-1">
            {holdings.map((h) => {
              const active = h.symbol === activeSymbol;
              const canPublish = panel.publishSymbol !== false;
              return (
                <li key={h.symbol}>
                  <button
                    type="button"
                    onClick={() => {
                      if (canPublish) onPublishSymbol(h.symbol);
                    }}
                    title={canPublish ? `Set ${h.symbol} as the workspace asset` : `${h.symbol} holding`}
                    className={cn(
                      "w-full rounded-lg border px-2 py-1.5 text-left transition-colors",
                      active ? "border-[#8ea9ff]/50 bg-[#8ea9ff]/[0.08]" : "border-white/[0.05] bg-white/[0.02] hover:border-white/15",
                      !canPublish && "cursor-default",
                    )}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="font-mono text-[11px] font-semibold text-[#eef4f8]">{h.symbol}</span>
                        <span className="truncate text-[10px] text-[#7f93a8]">{h.name}</span>
                        {h.is_demo && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#ffb066]" title="Simulated demo price" aria-label="Simulated demo price" />}
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        <ChangeText value={h.day_change_pct} className="text-[10px]" />
                        <span className="num w-11 text-right text-[11px] text-[#e6eef5]">{(h.weight_pct ?? 0).toFixed(1)}%</span>
                      </span>
                    </span>
                    <span className="mt-1.5 flex items-center gap-2">
                      <span className="h-1 flex-1 overflow-hidden rounded-full bg-white/[0.07]" aria-hidden="true">
                        <span className="block h-full rounded-full bg-[#8ea9ff]/70" style={{ width: `${Math.max(0, Math.min(100, h.weight_pct ?? 0))}%` }} />
                      </span>
                      <span className="num w-[74px] text-right text-[10px] text-[#8fa5b8]">{fmtMoney(h.market_value, d.base_currency)}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="mt-1.5 flex shrink-0 items-center justify-between gap-2 border-t border-white/[0.06] pt-1.5 text-[10px] text-[#7f93a8]">
        <span>{d.holdings.length} holding{d.holdings.length === 1 ? "" : "s"} · prices from the market data layer</span>
        <WidgetLink href="/risk">Risk &amp; exposure</WidgetLink>
      </div>
    </div>
  );
});

/* ── Risk summary ────────────────────────────────────────────────────────── */

function RiskStat({ label, value, sub, tone = "neutral" }: { label: string; value: string; sub?: string; tone?: "neutral" | "up" | "down" | "warn" }) {
  const toneCls = tone === "down" ? "text-[#f6607c]" : tone === "up" ? "text-[#8ea9ff]" : tone === "warn" ? "text-[#f0cb8e]" : "text-[#f1f5f8]";
  return (
    <div className="rounded-lg border border-white/[0.07] bg-white/[0.025] px-2.5 py-2">
      <p className="text-[9.5px] font-semibold uppercase tracking-[0.12em] text-[#7f93a8]">{label}</p>
      <p className={cn("num mt-1 text-[16px] font-medium leading-none tracking-tight", toneCls)}>{value}</p>
      {sub && <p className="mt-1 truncate text-[9.5px] text-[#8fa5b8]" title={sub}>{sub}</p>}
    </div>
  );
}

const RiskWidget = memo(function RiskWidget({ panel, activeSymbol }: WidgetProps) {
  const list = useApi<PortfolioRow[]>("/api/portfolios", [], { refreshMs: 120000 });
  const rows = Array.isArray(list.data) ? list.data : [];
  const wanted = typeof panel.config?.portfolioId === "number" ? panel.config.portfolioId : null;
  const selected = (wanted !== null ? rows.find((p) => p.id === wanted) : undefined) ?? rows[0] ?? null;
  const risk = useApi<RiskPortfolio>(selected ? `/api/risk/portfolio/${selected.id}` : null, [selected?.id], { refreshMs: 120000 });
  const r = risk.data && !risk.data.error ? risk.data : null;

  if (list.loading && !list.data) return <WidgetLoading label="Loading portfolios…" />;
  if (list.error && !list.data) return <WidgetError message={list.error} onRetry={list.refetch} />;
  if (rows.length === 0) {
    return (
      <WidgetEmpty title="No portfolio to analyse" body="Risk metrics are computed from your tracked portfolio. Record transactions in Portfolio first.">
        <Link href="/portfolio" className={cn(DECK_BTN, "mt-1")}>Open Portfolio</Link>
      </WidgetEmpty>
    );
  }
  if (risk.loading && !risk.data) return <WidgetLoading label="Computing risk…" />;
  if ((risk.error || risk.data?.error) && !r) {
    return <WidgetError message={risk.error || risk.data?.error || "Risk metrics unavailable."} onRetry={risk.refetch} />;
  }
  if (!r) return <WidgetEmpty title="Risk metrics unavailable" body="The risk engine returned no metrics for this portfolio." />;

  const dd = r.max_drawdown_pct;
  const vol = r.volatility_annualized_pct;
  const varPct = r.var_95_1d_pct;
  const varValue = r.var_95_1d_value;
  const conc = r.concentration;
  const breached = (r.limits_check ?? []).filter((l) => l.breached).length;
  const currency = selected?.base_currency || "USD";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 text-[10.5px] text-[#7f93a8]">
        <span className="truncate">{selected?.name ?? "Portfolio"} · {activeSymbol ? `active ${activeSymbol}` : ""}</span>
        {breached > 0 && <span className="shrink-0 rounded-full border border-[#f6607c]/40 bg-[#f6607c]/10 px-1.5 py-[1px] text-[9.5px] text-[#ffb0aa]">{breached} limit{breached === 1 ? "" : "s"} breached</span>}
      </div>
      <div className="mt-2 grid min-h-0 flex-1 grid-cols-2 gap-1.5 overflow-y-auto">
        <RiskStat label="Volatility (ann.)" value={vol != null ? `${vol.toFixed(1)}%` : "—"} sub="Annualised realised" />
        <RiskStat label="Max drawdown" value={dd != null ? `${dd.toFixed(1)}%` : "—"} sub="Peak to trough" tone={dd != null && dd < -15 ? "down" : "neutral"} />
        <RiskStat label="VaR 95% · 1 day" value={varPct != null ? `${varPct.toFixed(2)}%` : "—"} sub={varValue != null ? fmtMoney(varValue, currency) : "Model estimate"} tone={varPct != null && varPct > 3 ? "warn" : "neutral"} />
        <RiskStat label="Concentration" value={conc?.top_weight_pct != null ? `${conc.top_weight_pct.toFixed(1)}%` : "—"} sub={conc?.top_holding ? `Top: ${conc.top_holding}${conc.hhi != null ? ` · HHI ${conc.hhi.toFixed(2)}` : ""}` : conc?.level ?? "Top position weight"} />
      </div>
      <div className="mt-1.5 flex shrink-0 items-center justify-between gap-2 border-t border-white/[0.06] pt-1.5 text-[10px] text-[#7f93a8]">
        <span className="truncate">Model estimates from history, not forecasts</span>
        <WidgetLink href="/risk">Risk dashboard</WidgetLink>
      </div>
    </div>
  );
});

/* ── Market sessions ─────────────────────────────────────────────────────── */

const SessionsWidget = memo(function SessionsWidget(_: WidgetProps) {
  const { data, loading, error, refetch } = useApi<MarketStatus>("/api/market/status", [], { refreshMs: 60000 });

  if (loading && !data) return <WidgetLoading label="Loading sessions…" />;
  if (error && !data) return <WidgetError message={error} onRetry={refetch} />;
  if (!data) return <WidgetEmpty title="Market sessions unavailable" body="The market clock returned no data." />;

  const sessions = data.sessions ?? [];
  const open = sessions.filter((s) => s.status === "open");

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 text-[10.5px]">
        <span className="text-[#8fa5b8]">
          <span className="text-[#8ea9ff]">{open.length}</span> open · {sessions.length} tracked
        </span>
        <span className="num text-[10px] text-[#7f93a8]">{data.local_time} {data.user_timezone ? `· ${data.user_timezone}` : ""}</span>
      </div>
      <div className="mt-1.5 min-h-0 flex-1 overflow-y-auto pr-0.5">
        {sessions.length === 0 ? (
          <WidgetEmpty title="No sessions tracked" body="The market clock returned an empty session list." />
        ) : (
          <ul className="space-y-0.5">
            {sessions.map((s) => (
              <li key={s.name} className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1 text-[11px]">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", s.status === "open" ? "bg-[#8ea9ff]" : "bg-white/20")} aria-hidden="true" />
                  <span className="truncate text-[#dbe5ed]">{s.name}</span>
                  <span className="hidden shrink-0 text-[9.5px] text-[#7f93a8] sm:inline">{s.region}</span>
                </span>
                <span className="num shrink-0 text-[10px] text-[#8fa5b8]" title={`${s.open_local}–${s.close_local} local`}>
                  {s.local_time}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="mt-1.5 flex shrink-0 items-center justify-between gap-2 border-t border-white/[0.06] pt-1.5 text-[10px] text-[#7f93a8]">
        <span className="truncate">{data.summary || "Session times are local to each exchange."}</span>
        <WidgetLink href="/map">Market map</WidgetLink>
      </div>
    </div>
  );
});

/* ── Notes ───────────────────────────────────────────────────────────────── */

const NotesWidget = memo(function NotesWidget({ panel, onUpdateConfig }: WidgetProps) {
  const text = typeof panel.config?.text === "string" ? panel.config.text : "";
  return (
    <div className="flex h-full min-h-0 flex-col gap-1.5">
      <textarea
        value={text}
        onChange={(e) => onUpdateConfig(panel.id, { text: e.target.value })}
        placeholder="Trade plan, checklist, questions…"
        aria-label="Scratchpad notes"
        maxLength={3500}
        spellCheck={false}
        className="min-h-0 flex-1 w-full resize-none rounded-lg border border-white/10 bg-white/[0.025] p-2.5 text-[11.5px] leading-relaxed text-[#e6eef5] placeholder:text-[#6e8296] outline-none transition-colors focus:border-[#8ea9ff]/50"
      />
      <p className="flex shrink-0 items-center justify-between gap-2 text-[9.5px] text-[#7f93a8]">
        <span>Saved with this workspace</span>
        <span className="num">{text.length}/3500</span>
      </p>
    </div>
  );
});

/* ── Embedded visualization ──────────────────────────────────────────────── */

const VizWidget = memo(function VizWidget({ panel, activeSymbol, onPublishSymbol }: WidgetProps) {
  const vizId = typeof panel.config?.vizId === "string" ? panel.config.vizId : "";
  const def = vizDef(vizId);
  if (!def) {
    return (
      <div className="flex h-full items-center justify-center p-2">
        <WidgetEmpty title="Visualization unavailable" body={`Unknown visualization "${vizId || "none"}". Choose another from the Visualization Library.`}>
          <Link href="/visualizations" className={cn(DECK_BTN, "mt-1")}>Open library</Link>
        </WidgetEmpty>
      </div>
    );
  }
  return (
    <div className="h-full min-h-0 w-full">
      <VizHost
        vizId={vizId as VizId}
        compact
        initialSymbol={panel.followSymbol ? activeSymbol : undefined}
        onSymbolChange={(sym) => {
          if (panel.publishSymbol !== false) onPublishSymbol(sym);
        }}
      />
    </div>
  );
});

/* ── Dispatcher ──────────────────────────────────────────────────────────── */

export const WidgetRenderer = memo(function WidgetRenderer(props: WidgetProps) {
  switch (props.panel.type) {
    case "watchlist":
      return <WatchlistWidget {...props} />;
    case "chart":
      return <ChartWidget {...props} />;
    case "quote":
      return <QuoteWidget {...props} />;
    case "news":
      return <NewsWidget {...props} />;
    case "ai-brief":
      return <AiBriefWidget {...props} />;
    case "portfolio":
      return <PortfolioWidget {...props} />;
    case "risk":
      return <RiskWidget {...props} />;
    case "sessions":
      return <SessionsWidget {...props} />;
    case "notes":
      return <NotesWidget {...props} />;
    case "viz":
      return <VizWidget {...props} />;
    default:
      return <WidgetEmpty title="Unknown panel" body="This panel type is not supported. Remove it or pick another widget." />;
  }
});
