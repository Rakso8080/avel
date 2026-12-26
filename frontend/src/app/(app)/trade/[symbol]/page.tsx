"use client";

/**
 * /trade/[symbol] — one asset page with a simple buy/sell ticket.
 *
 * Simple mode: clean area chart, price, key facts, ticket.
 * Advanced mode: candlestick chart, more timeframes, extended order types in
 * the ticket, plus a link to the full terminal. The mode can change without
 * losing the asset or the ticket state.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  ChevronRight,
  Info,
  Plug,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { Badge, DataBadge, EmptyState, ErrorState, LoadingBlock, Segmented } from "@/components/ui";
import { TradeTicket } from "@/components/trade/TradeTicket";
import { AskAi } from "@/components/trade/AskAi";
import { MarketRead } from "@/components/trade/MarketRead";
import { ChartLineReview } from "@/components/trade/ChartLineReview";
import { PriceChart, type Drawing } from "@/components/terminal/PriceChart";
import { useApi, useQuotes } from "@/lib/hooks";
import { cn, fmtNum, fmtPct, fmtPrice } from "@/lib/format";
import {
  loadTradeMode,
  saveTradeMode,
  type AssetsResponse,
  type TradeAsset,
  type TradeMode,
} from "@/lib/trade";
import type { Candle, CandleResponse } from "@/lib/types";
import { useScreenReporter } from "@/lib/screen";

const SIMPLE_TIMEFRAMES = ["1D", "1W"];
const ADVANCED_TIMEFRAMES = ["1h", "4h", "1D", "1W"];

interface IndicatorsResponse {
  ok?: boolean;
  series?: Record<string, { t: number; v: number }[]> | null;
  support_resistance?: { support: number[]; resistance: number[] } | null;
}

const drawingsKey = (symbol: string, tf: string) => `avel.trade.drawings.v1.${symbol}.${tf}`;

function loadDrawings(symbol: string, tf: string): Drawing[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(drawingsKey(symbol, tf));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((d) => d && (d.type === "hline" || d.type === "trendline" || d.type === "fib") && Array.isArray(d.points))
      .slice(0, 24) as Drawing[];
  } catch {
    return [];
  }
}

function persistDrawings(symbol: string, tf: string, next: Drawing[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(drawingsKey(symbol, tf), JSON.stringify(next));
  } catch {
    /* storage unavailable */
  }
}

function describeDrawings(drawings: Drawing[], symbol: string, tf: string): string {
  if (!drawings.length) return "";
  const parts = drawings
    .slice(0, 12)
    .map((d) => {
      if (d.type === "hline" && d.points[0]) return `horizontal line at ${Number(d.points[0].price).toFixed(2)}`;
      if (d.type === "trendline" && d.points.length >= 2) return `trendline from ${Number(d.points[0].price).toFixed(2)} to ${Number(d.points[1].price).toFixed(2)}`;
      if (d.type === "fib" && d.points.length >= 2) {
        const a = Number(d.points[0].price);
        const b = Number(d.points[1].price);
        return `Fibonacci range ${Math.min(a, b).toFixed(2)} to ${Math.max(a, b).toFixed(2)}`;
      }
      return "";
    })
    .filter(Boolean);
  return parts.length ? `User-drawn lines on the ${tf} chart of ${symbol}: ${parts.join("; ")}.` : "";
}

export default function TradeAssetPage() {
  const params = useParams<{ symbol: string | string[] }>();
  const rawParam = Array.isArray(params?.symbol) ? params.symbol[0] : params?.symbol;
  const symbol = decodeURIComponent(rawParam || "").toUpperCase();

  const assetsState = useApi<AssetsResponse>("/api/trade/assets", []);
  const { quotes } = useQuotes(symbol ? [symbol] : [], 30000);
  const quote = quotes[symbol];

  const [mode, setMode] = useState<TradeMode>("simple");
  const [tf, setTf] = useState("1D");
  const [initialSide, setInitialSide] = useState<"buy" | "sell">("buy");
  const [initialAmount, setInitialAmount] = useState("");
  const [drawings, setDrawings] = useState<Drawing[]>([]);

  useEffect(() => {
    setMode(loadTradeMode());
    try {
      const sp = new URLSearchParams(window.location.search);
      const s = sp.get("side");
      if (s === "sell" || s === "buy") setInitialSide(s);
      const amt = sp.get("amount");
      if (amt && /^\d+(\.\d+)?$/.test(amt)) setInitialAmount(amt);
    } catch {
      /* ignore */
    }
  }, [symbol]);

  const changeMode = (next: TradeMode) => {
    setMode(next);
    saveTradeMode(next);
    if (next === "simple" && !SIMPLE_TIMEFRAMES.includes(tf)) setTf("1D");
  };

  // Each symbol + timeframe keeps its own drawn lines in this browser.
  useEffect(() => {
    setDrawings(loadDrawings(symbol, tf));
  }, [symbol, tf]);

  const updateDrawings = (next: Drawing[]) => {
    setDrawings(next);
    persistDrawings(symbol, tf, next);
  };

  const asset: TradeAsset | undefined = useMemo(
    () => (assetsState.data?.assets || []).find((a) => a.symbol === symbol),
    [assetsState.data, symbol],
  );

  useScreenReporter("trade-asset", { symbol, title: `${asset?.name || symbol} · Trade`, timeframe: tf });

  const candlesState = useApi<CandleResponse>(
    asset && asset.asset_class !== "macro" ? `/api/market/candles/${encodeURIComponent(symbol)}?tf=${tf}&limit=160` : null,
    [symbol, tf],
  );
  const candles: Candle[] = candlesState.data?.candles || [];
  const candleMeta = candlesState.data?.meta;

  // Advanced chart overlays (EMA 20/50 + support/resistance) come from the
  // same deterministic indicator pack the research desk uses.
  const indicatorsState = useApi<IndicatorsResponse>(
    mode === "advanced" && asset && candles.length >= 2
      ? `/api/market/indicators/${encodeURIComponent(symbol)}?tf=${tf}&limit=160&include_series=true`
      : null,
    [symbol, tf, mode, candles.length >= 2],
  );
  const indicatorSeries = mode === "advanced" ? indicatorsState.data?.series || null : null;
  const indicatorLevels = mode === "advanced" ? indicatorsState.data?.support_resistance || null : null;
  const linesNote = useMemo(() => describeDrawings(drawings, symbol, tf), [drawings, symbol, tf]);

  const timeframes = mode === "advanced" ? ADVANCED_TIMEFRAMES : SIMPLE_TIMEFRAMES;
  const price = quote?.price ?? null;
  const changePct = quote?.change_pct ?? null;

  if (assetsState.loading && !assetsState.data) {
    return (
      <div className="mx-auto max-w-[1240px] py-10">
        <LoadingBlock label="Loading asset" />
      </div>
    );
  }
  if (assetsState.error) {
    return (
      <div className="mx-auto max-w-[1240px] py-10">
        <ErrorState message={assetsState.error} onRetry={assetsState.refetch} />
      </div>
    );
  }
  if (!asset) {
    return (
      <div className="mx-auto max-w-[1240px] py-10">
        <EmptyState
          title={`${symbol || "This asset"} is not in the trade area`}
          message="It may be a macro indicator or not part of the instrument catalog. Browse the tracked markets instead."
          action={<Link href="/trade" className="btn btn-primary btn-sm">Back to Trade</Link>}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1240px] space-y-6 pb-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Link href="/trade" className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-muted transition-colors hover:text-ink">
            <ArrowLeft size={13} /> Trade
          </Link>
          <div className="mt-3 flex items-center gap-3.5">
            <span className={cn(
              "grid h-12 w-12 shrink-0 place-items-center rounded-full font-display text-[17px] font-bold",
              asset.asset_class === "crypto" ? "bg-accent/15 text-accent" : asset.asset_class === "equity" ? "bg-surface-2 text-ink" : "bg-warn/12 text-warn",
            )}>
              {asset.symbol.slice(0, 1)}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display text-[1.7rem] leading-none tracking-[-0.04em] text-ink md:text-[2rem]">{asset.symbol}</h1>
                <span className="chip !py-0.5 text-[10.5px]">{asset.class_label}</span>
                {asset.demo ? <Badge tone="demo">Demo trading</Badge> : null}
                {asset.view_only ? <Badge tone="neutral">View only</Badge> : null}
              </div>
              <p className="mt-1.5 truncate text-[13px] text-muted">{asset.name} · {asset.exchange} · {asset.country || asset.region}</p>
            </div>
          </div>
        </div>

        <div className="flex flex-col items-start gap-2 sm:items-end">
          <Segmented
            options={[
              { value: "simple", label: "Simple", title: "Search, buy, sell, basic chart" },
              { value: "advanced", label: "Advanced", title: "Order types, candlestick chart, extended history" },
            ]}
            value={mode}
            onChange={changeMode}
            size="sm"
          />
          <div className="flex items-baseline gap-3">
            <span className="metric-xl num text-[2rem] leading-none text-ink">
              {price !== null ? fmtPrice(price, quote?.unit || asset.unit, asset.asset_class) : "—"}
            </span>
            {changePct !== null && changePct !== undefined ? (
              <span className={cn("num text-[13px] font-bold", changePct >= 0 ? "text-up" : "text-down")}>{fmtPct(changePct, 2, true)}</span>
            ) : null}
          </div>
          {quote ? (
            <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
              <DataBadge isDemo={quote.is_demo} freshnessLabel={quote.freshness_label} sourceLabel={quote.source_label} />
              <span className="text-[10.5px] text-muted">{quote.source_label}</span>
            </div>
          ) : null}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] xl:grid-cols-[minmax(0,1fr)_410px]">
        {/* Left column */}
        <div className="min-w-0 space-y-6">
          {/* Chart */}
          <section className="card overflow-hidden" aria-label="Price chart">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 px-4 py-3 sm:px-5">
              <div className="flex items-center gap-1.5">
                {timeframes.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTf(t)}
                    className={cn(
                      "rounded-full px-3 py-1 text-[11.5px] font-semibold transition-colors",
                      tf === t ? "seg-active" : "text-muted hover:bg-surface-2 hover:text-ink",
                    )}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                {candleMeta ? <DataBadge isDemo={candleMeta.is_demo} freshnessLabel={candleMeta.freshness_label} sourceLabel={candleMeta.source_label} /> : null}
                <Link href="/terminal" className="hidden items-center gap-1 text-[11.5px] font-semibold text-muted transition-colors hover:text-accent sm:inline-flex">
                  <BarChart3 size={13} /> Terminal <ArrowUpRight size={11} />
                </Link>
              </div>
            </div>

            <div className="px-2 pb-2 pt-3 sm:px-4">
              {candlesState.loading && candles.length === 0 ? (
                <div className="flex h-[220px] items-center justify-center"><LoadingBlock label="Loading chart" /></div>
              ) : candlesState.error ? (
                <div className="p-4"><ErrorState message={candlesState.error} onRetry={candlesState.refetch} /></div>
              ) : candles.length < 2 ? (
                <div className="flex h-[220px] items-center justify-center text-[12px] text-muted">No chart data is available for {asset.symbol}.</div>
              ) : mode === "advanced" ? (
                <div>
                  <PriceChart
                    symbol={asset.symbol}
                    candles={candles}
                    timeframe={tf}
                    chartType="candles"
                    overlays={["ema20", "ema50", "levels"]}
                    panes={[]}
                    series={indicatorSeries}
                    levels={indicatorLevels}
                    drawings={drawings}
                    onDrawingsChange={updateDrawings}
                    colorsKey={document.documentElement.dataset.mode || "trading"}
                    assetClass={asset.asset_class}
                  />
                </div>
              ) : (
                <SimpleAreaChart candles={candles} label={asset.symbol} />
              )}
            </div>
            {candleMeta ? (
              <p className="border-t border-line/60 px-4 py-2.5 text-[11px] leading-relaxed text-muted sm:px-5">
                {candleMeta.source_label} · {candleMeta.freshness_label}{candleMeta.is_demo ? " — simulated demo series, not a live market quote" : ""}.{candleMeta.note ? ` ${candleMeta.note}` : ""}
              </p>
            ) : null}
          </section>

          {/* Rule-based trend read and strategy checks */}
          <MarketRead symbol={asset.symbol} timeframe={tf} unit={asset.unit} assetClass={asset.asset_class} />

          {/* What the user's own drawn lines mean (Advanced mode) */}
          {mode === "advanced" ? (
            <ChartLineReview symbol={asset.symbol} timeframe={tf} drawings={drawings} unit={asset.unit} assetClass={asset.asset_class} />
          ) : null}

          {/* Key facts */}
          <section className="card p-5" aria-label="Market information">
            <p className="kicker">Market information</p>
            <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
              <Fact label="Previous close" value={quote?.prev_close !== null && quote?.prev_close !== undefined ? fmtPrice(quote.prev_close, quote?.unit || asset.unit, asset.asset_class) : "—"} />
              <Fact label="Day range" value={quote?.day_low !== null && quote?.day_low !== undefined && quote?.day_high !== null && quote?.day_high !== undefined ? `${fmtPrice(quote.day_low, quote?.unit || asset.unit, asset.asset_class)} – ${fmtPrice(quote.day_high, quote?.unit || asset.unit, asset.asset_class)}` : "—"} />
              <Fact label="Volume" value={quote?.volume !== null && quote?.volume !== undefined ? fmtNum(quote.volume, 0) : "—"} />
              <Fact label="Market cap" value={quote?.market_cap !== null && quote?.market_cap !== undefined ? fmtMoneyCompact(quote.market_cap, asset.currency) : "—"} />
              <Fact label="Exchange" value={asset.exchange || "—"} />
              <Fact label="Trading currency" value={asset.currency || "—"} />
              <Fact label="Sector" value={asset.sector || "—"} />
              <Fact label="Country" value={asset.country || "—"} />
              <Fact label="Quote source" value={quote?.source_label || "—"} />
            </dl>
            {asset.description ? <p className="mt-4 border-t border-line/60 pt-3.5 text-[12.5px] leading-relaxed text-muted">{asset.description}</p> : null}
            <p className="mt-2.5 text-[11px] leading-relaxed text-muted">
              Market information is for research. Quotes may be delayed or demo data; the provider&apos;s execution price is final.
            </p>
          </section>

          {/* AI */}
          <AskAi symbol={asset.symbol} name={asset.name} side={initialSide} mode={mode} timeframe={tf} linesNote={linesNote} />
        </div>

        {/* Right column */}
        <div className="min-w-0 space-y-4 lg:sticky lg:top-[84px] lg:self-start">
          {asset.tradable ? (
            <TradeTicket
              symbol={asset.symbol}
              name={asset.name}
              mode={mode}
              initialSide={initialSide}
              initialAmount={initialAmount}
              onModeChange={changeMode}
            />
          ) : (
            <div className="card p-5">
              <div className="flex items-center gap-2">
                <Info size={15} className="text-warn" />
                <p className="text-[13px] font-semibold text-ink">View only</p>
              </div>
              <p className="mt-2 text-[12px] leading-relaxed text-muted">{asset.reason || "No adapter in this build can trade this instrument."}</p>
              <Link href="/trade" className="btn btn-sm mt-4">Browse tradable assets</Link>
            </div>
          )}

          {/* Where it can trade */}
          <section className="card p-5" aria-label="Where this asset can trade">
            <p className="kicker flex items-center gap-1.5"><ShieldCheck size={12} /> Where {asset.symbol} can trade</p>
            <ul className="mt-3 space-y-3">
              {asset.demo ? (
                <li className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[12.5px] font-semibold text-ink">Avel Demo</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-muted">Simulated paper account. Market and limit orders; no real money.</p>
                  </div>
                  <Badge tone="demo">Demo</Badge>
                </li>
              ) : null}
              {asset.brokers.map((b) => (
                <li key={b.broker} className="flex items-start justify-between gap-3 border-t border-line/55 pt-3">
                  <div className="min-w-0">
                    <p className="text-[12.5px] font-semibold text-ink">{b.label}</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{b.note}</p>
                    <p className="mt-1 text-[10.5px] text-muted">Order types: {b.order_types.join(", ")}</p>
                  </div>
                  <Badge tone={b.state === "trading_enabled" ? (b.live_money ? "down" : "accent") : b.state === "not_connected" ? "neutral" : "warn"}>
                    {b.state === "trading_enabled" ? (b.live_money ? "Live" : "Paper") : b.state === "not_connected" ? "Not connected" : b.state === "read_only" ? "Read-only" : "Halted"}
                  </Badge>
                </li>
              ))}
            </ul>
            {asset.reason ? (
              <p className="mt-3 flex items-start gap-2 border-t border-line/55 pt-3 text-[11px] leading-relaxed text-muted">
                <Info size={12} className="mt-0.5 shrink-0" /> {asset.reason}
              </p>
            ) : null}
            {asset.brokers.length > 0 ? (
              <div className="mt-4 flex flex-wrap gap-2">
                <Link href="/connections" className="btn btn-sm">
                  <Plug size={12} /> Connections
                </Link>
                <Link href="/live" className="btn btn-sm">
                  Broker console <ChevronRight size={12} />
                </Link>
              </div>
            ) : null}
          </section>

          {asset.demo ? (
            <p className="px-1 text-[11px] leading-relaxed text-muted">
              <Sparkles size={11} className="mr-1 inline text-warn" />
              Demo orders never reach a market or a broker. They are filled by the simulated paper engine and labelled as simulated everywhere.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted">{label}</dt>
      <dd className="num mt-0.5 truncate text-[13px] font-semibold text-ink">{value}</dd>
    </div>
  );
}

function fmtMoneyCompact(value: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: currency || "USD", notation: "compact", maximumFractionDigits: 2 }).format(value);
  } catch {
    return `${value.toLocaleString("en-US")}`;
  }
}

/** Clean area chart for simple mode, drawn from the same server candles. */
function SimpleAreaChart({ candles, label }: { candles: Candle[]; label: string }) {
  const width = 680;
  const height = 210;
  const padTop = 14;
  const padBottom = 14;
  const closes = candles.map((c) => c.c).filter((v) => Number.isFinite(v));
  if (closes.length < 2) return null;
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const span = max - min || Math.abs(max) * 0.01 || 1;
  const innerH = height - padTop - padBottom;
  const points = closes.map((c, i) => {
    const x = (i / (closes.length - 1)) * width;
    const y = padTop + innerH - ((c - min) / span) * innerH;
    return [x, y] as const;
  });
  const line = points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const area = `${line} L${width},${height - padBottom} L0,${height - padBottom} Z`;
  const up = closes[closes.length - 1] >= closes[0];
  const stroke = up ? "rgb(var(--up))" : "rgb(var(--down))";
  const gradientId = `trade-area-${label.replace(/[^A-Za-z0-9]/g, "")}`;
  const periodChange = ((closes[closes.length - 1] - closes[0]) / closes[0]) * 100;
  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="h-[210px] w-full" role="img" aria-label={`${label} price chart`}>
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.26" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#${gradientId})`} />
        <path d={line} fill="none" stroke={stroke} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="flex items-center justify-between px-2 pb-1 text-[10.5px] text-muted">
        <span>{candles.length} periods · low {fmtNum(min, min < 1 ? 4 : 2)} · high {fmtNum(max, max < 1 ? 4 : 2)}</span>
        <span className={cn("num font-semibold", periodChange >= 0 ? "text-up" : "text-down")}>{periodChange >= 0 ? "+" : ""}{periodChange.toFixed(2)}% over the period</span>
      </div>
    </div>
  );
}
