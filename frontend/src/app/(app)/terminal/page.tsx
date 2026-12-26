"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Bell, BookOpen, ChevronDown, Plus, RotateCcw, Search, Star } from "lucide-react";
import { api, qs } from "@/lib/api";
import { useApi, useQuotes } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/lib/toast";
import { cn, fmtDate, fmtNum, fmtPrice, fmtPct, fmtVolume, relativeTime } from "@/lib/format";
import type { CandleResponse, IndicatorResponse, Instrument, NewsItem, Quote, Watchlist } from "@/lib/types";
import { Badge, DataBadge, EmptyState, ErrorState, LoadingBlock, Modal, PriceChange, Segmented, Spinner } from "@/components/ui";
import { PriceChart, OVERLAY_CONFIG, PANE_CONFIG, type Drawing } from "@/components/terminal/PriceChart";
import { useScreenReporter } from "@/lib/screen";

const TIMEFRAMES = ["1h", "4h", "1D", "1W"];

interface AssetDetail {
  instrument: Instrument;
  quote: Quote;
  profile: { description: string; exchange: string; country: string; region: string; sector: string; currency: string; unit: string };
  fundamentals: Record<string, any> | null;
  fundamentals_note: string | null;
  related_symbols: any[];
}

interface SearchResult {
  symbol: string;
  name: string;
  asset_class: string;
  class_label?: string;
  exchange?: string;
}

const ALERT_KINDS: { value: string; label: string }[] = [
  { value: "price_above", label: "Price at or above" },
  { value: "price_below", label: "Price at or below" },
  { value: "pct_change_above", label: "24h change at or above (%)" },
  { value: "pct_change_below", label: "24h change at or below (%)" },
  { value: "rsi_above", label: "RSI(14) at or above" },
  { value: "rsi_below", label: "RSI(14) at or below" },
  { value: "volume_spike", label: "Relative volume at or above (×)" },
];

/* ── Compact symbol search ─────────────────────────────────────────── */
function TerminalSymbolSearch({ onPick }: { onPick: (symbol: string) => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setResults([]);
      setBusy(false);
      return;
    }
    setBusy(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api<{ results: SearchResult[] }>(`/api/market/search${qs({ q, limit: 8 })}`, { signal: controller.signal })
        .then((res) => setResults(res.results || []))
        .catch(() => undefined)
        .finally(() => setBusy(false));
    }, 160);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  const pick = (symbol: string) => {
    onPick(symbol);
    setQuery("");
    setResults([]);
    setOpen(false);
  };

  return (
    <div className="relative w-[230px] sm:w-[280px]" ref={boxRef}>
      <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
      <input
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && results[0]) {
            e.preventDefault();
            pick(results[0].symbol);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
        placeholder="Search symbol or name…"
        className="input py-1.5 pl-8 pr-3 text-[13px]"
        aria-label="Search for an instrument"
        autoComplete="off"
        spellCheck={false}
      />
      {open && query.trim().length > 0 && (
        <div className="glass absolute left-0 top-[calc(100%+6px)] z-40 w-[320px] max-w-[82vw] rounded-xl p-1.5 shadow-glass">
          {busy && results.length === 0 ? (
            <p className="flex items-center gap-2 px-2.5 py-3 text-[12px] text-muted"><Spinner size={13} /> Searching…</p>
          ) : results.length === 0 ? (
            <p className="px-2.5 py-3 text-[12px] text-muted">No matching instruments.</p>
          ) : (
            results.map((r) => (
              <button
                key={r.symbol}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(r.symbol);
                }}
                className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-surface-2/70"
              >
                <span className="min-w-0">
                  <span className="num block text-[12.5px] font-semibold text-ink">{r.symbol}</span>
                  <span className="block truncate text-[11.5px] text-muted">{r.name}</span>
                </span>
                <span className="shrink-0 text-[10.5px] uppercase tracking-wider text-muted">{r.class_label || r.asset_class}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

/* ── Main workspace ────────────────────────────────────────────────── */
function TerminalWorkspace() {
  const { prefs, updatePrefs } = useAuth();
  const toast = useToast();
  const searchParams = useSearchParams();
  const tprefs = prefs.terminal || {};
  const urlSymbol = (searchParams.get("symbol") || "").trim().toUpperCase();

  const [symbol, setSymbol] = useState<string>(() => urlSymbol || (typeof tprefs.default_symbol === "string" ? tprefs.default_symbol : typeof prefs.default_market === "string" && prefs.default_market ? prefs.default_market : "BTC"));
  const [tf, setTf] = useState<string>(() => (TIMEFRAMES.includes(tprefs.timeframe) ? tprefs.timeframe : "1D"));
  const [chartType, setChartType] = useState<"candles" | "line">(tprefs.chart_type === "line" ? "line" : "candles");
  const [overlays, setOverlays] = useState<string[]>(() =>
    Array.isArray(tprefs.overlays) ? tprefs.overlays.filter((k: any) => OVERLAY_CONFIG.some((c) => c.key === k)) : ["ema20", "ema50"],
  );
  const [panes, setPanes] = useState<string[]>(() => (Array.isArray(tprefs.panes) ? tprefs.panes.filter((k: any) => PANE_CONFIG.some((c) => c.key === k)) : ["rsi", "macd"]));

  // Screen Intelligence: publish what the chart is showing so "this" resolves correctly.
  const activeIndicators = useMemo(() => {
    const labels = [
      ...OVERLAY_CONFIG.filter((c) => overlays.includes(c.key) && c.key !== "levels").map((c) => c.label),
      ...PANE_CONFIG.filter((p) => panes.includes(p.key)).map((p) => p.label),
      ...(overlays.includes("levels") ? ["Support/resistance levels"] : []),
    ];
    return labels;
  }, [overlays, panes]);
  useScreenReporter("terminal", {
    symbol,
    timeframe: tf,
    indicators: activeIndicators,
    visualization: chartType === "candles" ? "Candlestick chart" : "Line chart",
  });

  const [wlId, setWlId] = useState<number | null>(null);
  const [alertOpen, setAlertOpen] = useState(false);
  const [alertKind, setAlertKind] = useState("price_above");
  const [alertThreshold, setAlertThreshold] = useState("");
  const [alertNote, setAlertNote] = useState("");
  const [alertBusy, setAlertBusy] = useState(false);
  const [wlOpen, setWlOpen] = useState(false);
  const [wlBusyId, setWlBusyId] = useState<number | null>(null);

  // Follow links from other pages (?symbol=...) and save the viewed symbol as the terminal default.
  useEffect(() => {
    if (urlSymbol && urlSymbol !== symbol) {
      setSymbol(urlSymbol);
      updatePrefs({ terminal: { ...(prefs.terminal || {}), default_symbol: urlSymbol } }).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlSymbol]);

  const saveTerminal = useCallback(
    (patch: Record<string, any>) => {
      updatePrefs({ terminal: { ...(prefs.terminal || {}), ...patch } }).catch((err) => toast.error(err?.message || "Could not save your terminal layout."));
    },
    [prefs.terminal, updatePrefs, toast],
  );

  const chooseSymbol = useCallback(
    (raw: string) => {
      const next = raw.trim().toUpperCase();
      if (!next) return;
      setSymbol(next);
      saveTerminal({ default_symbol: next });
    },
    [saveTerminal],
  );

  const changeTf = (next: string) => {
    setTf(next);
    saveTerminal({ timeframe: next });
  };
  const changeChartType = (next: "candles" | "line") => {
    setChartType(next);
    saveTerminal({ chart_type: next });
  };
  const toggleOverlay = (key: string) => {
    setOverlays((prev) => {
      const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
      saveTerminal({ overlays: next });
      return next;
    });
  };
  const togglePane = (key: string) => {
    setPanes((prev) => {
      const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
      saveTerminal({ panes: next });
      return next;
    });
  };

  const asset = useApi<AssetDetail>(`/api/market/asset/${encodeURIComponent(symbol)}`, [symbol]);
  const candles = useApi<CandleResponse>(`/api/market/candles/${encodeURIComponent(symbol)}${qs({ tf, limit: 320 })}`, [symbol, tf]);
  const indicators = useApi<IndicatorResponse>(`/api/market/indicators/${encodeURIComponent(symbol)}${qs({ tf, limit: 320, include_series: true })}`, [symbol, tf]);
  const watchlists = useApi<{ watchlists: Watchlist[] }>("/api/watchlists");
  const news = useApi<{ items: NewsItem[] }>(`/api/news${qs({ symbol, limit: 6 })}`, [symbol]);

  const allWatchlists = watchlists.data?.watchlists || [];
  useEffect(() => {
    if (wlId === null && allWatchlists.length > 0) setWlId(allWatchlists[0].id);
  }, [allWatchlists, wlId]);
  const activeWl = allWatchlists.find((w) => w.id === wlId) || allWatchlists[0] || null;
  const wlSymbols = (activeWl?.items || []).map((i) => i.symbol);
  const wlQuotes = useQuotes(wlSymbols, 45000);

  const quote = asset.data?.quote || null;
  const inst = asset.data?.instrument || null;
  const values = indicators.data?.ok ? indicators.data.values : null;
  const candleMeta = candles.data?.meta;

  const drawingKey = `${symbol}:${tf}`;
  const drawings = useMemo<Drawing[]>(() => {
    const store = (tprefs.drawings || {}) as Record<string, Drawing[]>;
    return Array.isArray(store[drawingKey]) ? store[drawingKey] : [];
  }, [tprefs.drawings, drawingKey]);

  const onDrawingsChange = useCallback(
    (next: Drawing[]) => {
      const store: Record<string, Drawing[]> = { ...((prefs.terminal || {}).drawings || {}) };
      if (next.length === 0) delete store[drawingKey];
      else store[drawingKey] = next;
      saveTerminal({ drawings: store });
    },
    [prefs.terminal, drawingKey, saveTerminal],
  );

  const resetLayout = () => {
    setTf("1D");
    setChartType("candles");
    setOverlays(["ema20", "ema50"]);
    setPanes(["rsi", "macd"]);
    saveTerminal({ timeframe: "1D", chart_type: "candles", overlays: ["ema20", "ema50"], panes: ["rsi", "macd"], drawings: {} });
    toast.success("Terminal layout reset to the default. Drawings cleared.");
  };

  const openAlert = () => {
    const base = quote?.price ?? 0;
    setAlertKind("price_above");
    setAlertThreshold(base ? (base * 1.03).toFixed(Math.abs(base) < 1 ? 4 : 2) : "");
    setAlertNote("");
    setAlertOpen(true);
  };

  const changeAlertKind = (kind: string) => {
    setAlertKind(kind);
    const base = quote?.price ?? 0;
    if (!base) return;
    if (kind === "price_above") setAlertThreshold((base * 1.03).toFixed(Math.abs(base) < 1 ? 4 : 2));
    else if (kind === "price_below") setAlertThreshold((base * 0.97).toFixed(Math.abs(base) < 1 ? 4 : 2));
    else if (kind === "pct_change_above") setAlertThreshold("3");
    else if (kind === "pct_change_below") setAlertThreshold("-3");
    else if (kind === "rsi_above") setAlertThreshold("70");
    else if (kind === "rsi_below") setAlertThreshold("30");
    else if (kind === "volume_spike") setAlertThreshold("2");
  };

  const submitAlert = async () => {
    const threshold = Number(alertThreshold);
    if (!alertThreshold.trim() || !Number.isFinite(threshold)) {
      toast.error("Enter a valid numeric threshold.");
      return;
    }
    setAlertBusy(true);
    try {
      await api("/api/alerts", { method: "POST", body: { symbol, kind: alertKind, threshold, note: alertNote.trim() } });
      toast.success(`Alert created for ${symbol}. Avel Trading Pannel checks alerts in the background and notifies you in Notifications.`);
      setAlertOpen(false);
    } catch (err: any) {
      toast.error(err?.message || "Could not create the alert.");
    } finally {
      setAlertBusy(false);
    }
  };

  const addToWatchlist = async (wl: Watchlist) => {
    setWlBusyId(wl.id);
    try {
      await api(`/api/watchlists/${wl.id}/items`, { method: "POST", body: { symbol } });
      toast.success(`${symbol} added to “${wl.name}”.`);
      watchlists.refetch();
    } catch (err: any) {
      toast.error(err?.message || "Could not add the symbol to the watchlist.");
    } finally {
      setWlBusyId(null);
    }
  };

  const dayLow = quote?.day_low ?? null;
  const dayHigh = quote?.day_high ?? null;
  const dayRangePct = dayLow !== null && dayHigh !== null && dayHigh > dayLow && quote?.price !== null && quote?.price !== undefined ? Math.max(0, Math.min(100, ((quote.price - dayLow) / (dayHigh - dayLow)) * 100)) : null;

  const rsiZone = values?.rsi14 === null || values?.rsi14 === undefined ? "" : values.rsi14 >= 70 ? "Overbought" : values.rsi14 <= 30 ? "Oversold" : "Neutral";

  const fundamentalsEntries = asset.data?.fundamentals ? Object.entries(asset.data.fundamentals).filter(([k, v]) => typeof v === "number" || typeof v === "string").filter(([k]) => !["currency", "data_quality", "note"].includes(k)).slice(0, 8) : [];
  const fundamentalsNote = asset.data?.fundamentals && typeof asset.data.fundamentals.note === "string" ? asset.data.fundamentals.note : asset.data?.fundamentals_note;

  return (
    <div>
      {/* Toolbar */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <TerminalSymbolSearch onPick={chooseSymbol} />
          <span className="hidden text-[11.5px] text-muted lg:inline">Charting workspace · layout saved to your profile</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Link href={`/research?q=${encodeURIComponent(`Analyse ${symbol}${inst ? ` (${inst.name})` : ""}: trend, key levels, risks and scenarios`)}`} className="btn btn-sm">
            <BookOpen size={13} /> Research with AI
          </Link>
          <button type="button" className="btn btn-sm" onClick={openAlert}><Bell size={13} /> Alert</button>
          <button type="button" className="btn btn-sm" onClick={() => setWlOpen(true)}><Star size={13} /> Watchlist</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={resetLayout} title="Reset saved layout for the terminal" aria-label="Reset saved layout">
            <RotateCcw size={13} />
          </button>
        </div>
      </div>

      {/* Quote header */}
      <section className="card mb-5 p-5 md:p-6">
        {asset.loading && !asset.data ? (
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="space-y-3">
              <div className="skeleton h-8 w-56" />
              <div className="skeleton h-10 w-44" />
              <div className="skeleton h-4 w-72" />
            </div>
            <div className="grid w-full max-w-md grid-cols-3 gap-3">
              {Array.from({ length: 6 }).map((_, i) => <div key={i} className="skeleton h-10" />)}
            </div>
          </div>
        ) : asset.error && !asset.data ? (
          <ErrorState
            message={`${symbol} could not be loaded: ${asset.error}`}
            onRetry={() => { asset.refetch(); candles.refetch(); indicators.refetch(); }}
            className="border-0 bg-transparent py-4"
          />
        ) : quote && inst ? (
          <>
            <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="font-display text-[2rem] leading-none tracking-[-0.01em] text-ink">{inst.symbol}</h1>
                  <span className="text-[13px] font-medium text-muted">{inst.name}</span>
                  <Badge tone="neutral">{inst.class_label || inst.asset_class}</Badge>
                  {inst.exchange && <Badge tone="neutral">{inst.exchange}</Badge>}
                  <DataBadge isDemo={quote.is_demo} freshnessLabel={quote.freshness_label} sourceLabel={quote.source_label} />
                </div>

                <div className="mt-3 flex flex-wrap items-end gap-x-4 gap-y-1.5">
                  <span className="num text-[2.3rem] font-medium leading-none tracking-[-0.02em] text-ink">{fmtPrice(quote.price, quote.unit, quote.asset_class)}</span>
                  <span className="mb-0.5 flex items-baseline gap-3">
                    <PriceChange value={quote.change} digits={Math.abs(quote.price || 0) < 1 ? 4 : 2} suffix="" className="text-[15px]" />
                    <PriceChange value={quote.change_pct} className="text-[15px]" />
                  </span>
                </div>

                <p className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-muted">
                  <span>{quote.source_label}</span>
                  <span>·</span>
                  <span title={fmtDate(quote.as_of, { withTime: true })}>Updated {relativeTime(quote.as_of)}</span>
                  {quote.delayed && <Badge tone="neutral">Delayed</Badge>}
                  {quote.is_demo && <span className="text-warn">Simulated demo quote — not real market data{quote.fallback_reason ? ` (${quote.fallback_reason})` : ""}.</span>}
                </p>

                {dayRangePct !== null && dayLow !== null && dayHigh !== null && (
                  <div className="mt-4 max-w-sm">
                    <div className="mb-1 flex justify-between text-[10.5px] text-muted">
                      <span className="num">Low {fmtPrice(dayLow, quote.unit, quote.asset_class)}</span>
                      <span className="uppercase tracking-wider">Day range</span>
                      <span className="num">High {fmtPrice(dayHigh, quote.unit, quote.asset_class)}</span>
                    </div>
                    <div className="relative h-1.5 rounded-full bg-surface-2">
                      <span className="absolute inset-y-0 left-0 rounded-full bg-accent/35" style={{ width: `${dayRangePct}%` }} />
                      <span className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface bg-accent shadow-soft" style={{ left: `${dayRangePct}%` }} />
                    </div>
                  </div>
                )}
              </div>

              <dl className="grid w-full shrink-0 grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:w-auto lg:min-w-[360px]">
                {[
                  { label: "Previous close", value: fmtPrice(quote.prev_close, quote.unit, quote.asset_class) },
                  { label: "Open", value: fmtPrice(quote.open, quote.unit, quote.asset_class) },
                  { label: "Day high", value: fmtPrice(quote.day_high, quote.unit, quote.asset_class) },
                  { label: "Day low", value: fmtPrice(quote.day_low, quote.unit, quote.asset_class) },
                  { label: "Volume", value: fmtVolume(quote.volume) },
                  { label: "Class", value: inst.class_label || inst.asset_class },
                ].map((s) => (
                  <div key={s.label}>
                    <dt className="kicker">{s.label}</dt>
                    <dd className="num mt-0.5 text-[13px] text-ink">{s.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
            {quote.note && <p className="mt-3 border-t border-line/60 pt-2.5 text-[11px] leading-relaxed text-muted">{quote.note}</p>}
          </>
        ) : null}
      </section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_330px]">
        {/* Chart column */}
        <div className="min-w-0 space-y-4">
          <section className="card p-4 md:p-5">
            <div className="mb-3.5 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="kicker mb-0.5">Price chart</p>
                <p className="flex flex-wrap items-center gap-2 text-[13px] text-ink">
                  <span className="num font-semibold">{symbol}</span>
                  <span className="text-muted">·</span>
                  <span className="text-muted">{tf}</span>
                  {candleMeta && <DataBadge isDemo={candleMeta.is_demo} freshnessLabel={candleMeta.freshness_label} sourceLabel={candleMeta.source_label} />}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Segmented<string> size="sm" value={tf} onChange={changeTf} options={TIMEFRAMES.map((t) => ({ value: t, label: t, title: `Timeframe ${t}` }))} />
                <Segmented<"candles" | "line"> size="sm" value={chartType} onChange={changeChartType} options={[{ value: "candles", label: "Candles" }, { value: "line", label: "Line" }]} />
              </div>
            </div>

            <div className="mb-3.5 flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted/80">Overlays</span>
              {OVERLAY_CONFIG.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => toggleOverlay(c.key)}
                  aria-pressed={overlays.includes(c.key)}
                  className={cn("chip transition-colors", overlays.includes(c.key) ? "chip-active" : "hover:text-ink")}
                  title={`Toggle ${c.label} on the chart`}
                >
                  <span className="h-0.5 w-2.5 rounded-full" style={{ background: c.color }} />
                  {c.label}
                </button>
              ))}
              <span className="mx-1.5 hidden h-4 w-px bg-line sm:block" />
              <span className="mr-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted/80">Panes</span>
              {PANE_CONFIG.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => togglePane(p.key)}
                  aria-pressed={panes.includes(p.key)}
                  className={cn("chip transition-colors", panes.includes(p.key) ? "chip-active" : "hover:text-ink")}
                  title={`Toggle ${p.label} pane`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            {candles.loading && !candles.data && !candles.error ? (
              <LoadingBlock label="Loading candles" className="h-[420px]" />
            ) : candles.error && !candles.data ? (
              <ErrorState message={`Candles unavailable: ${candles.error}`} onRetry={() => { candles.refetch(); indicators.refetch(); }} className="my-6" />
            ) : candles.data && candles.data.candles.length > 0 ? (
              <PriceChart
                symbol={symbol}
                candles={candles.data.candles}
                timeframe={tf}
                chartType={chartType}
                overlays={overlays}
                panes={panes}
                series={indicators.data?.series || null}
                levels={indicators.data?.support_resistance || null}
                drawings={drawings}
                onDrawingsChange={onDrawingsChange}
                colorsKey={prefs.mode || "research"}
                assetClass={inst?.asset_class || quote?.asset_class}
              />
            ) : (
              <EmptyState title="No candles for this instrument" message="The provider returned no candle data for this symbol and timeframe. Try another timeframe." />
            )}

            {candleMeta && (
              <div className="mt-3.5 border-t border-line/60 pt-3 text-[11px] leading-relaxed text-muted">
                <p>
                  <span className="font-medium text-ink/80">{candleMeta.count} candles</span> · {candleMeta.resolution} · {candleMeta.source_label} · {candleMeta.freshness_label}. {candleMeta.note || (candleMeta.is_demo ? "Simulated demo series — not real market data." : "Prices may be delayed.")}
                  {candleMeta.fallback_reason ? ` Fallback reason: ${candleMeta.fallback_reason}.` : ""}
                </p>
                <p className="mt-1">Indicators are computed deterministically on the backend from these exact candles. AI never invents indicator values.</p>
              </div>
            )}
          </section>

          {/* Indicator snapshot */}
          <section className="card p-5">
            <div className="mb-3.5 flex items-end justify-between gap-3">
              <div>
                <p className="kicker mb-0.5">Indicator snapshot</p>
                <h2 className="font-display text-[1.2rem] leading-tight text-ink">Computed on the {tf} series</h2>
              </div>
              {indicators.loading && <Spinner size={14} />}
            </div>
            {indicators.error && !indicators.data ? (
              <ErrorState message={`Indicators unavailable: ${indicators.error}`} onRetry={indicators.refetch} className="py-6" />
            ) : values ? (
              <>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
                  <div>
                    <p className="kicker">RSI 14</p>
                    <p className="num mt-1 text-[16px] text-ink">{fmtNum(values.rsi14, 1)}</p>
                    <p className="mt-0.5 text-[11px] text-muted">{rsiZone || "—"}</p>
                  </div>
                  <div>
                    <p className="kicker">MACD hist</p>
                    <p className={cn("num mt-1 text-[16px]", (values.macd_hist ?? 0) >= 0 ? "up" : "down")}>{fmtNum(values.macd_hist, 3)}</p>
                    <p className="mt-0.5 text-[11px] text-muted">line {fmtNum(values.macd, 3)} · signal {fmtNum(values.macd_signal, 3)}</p>
                  </div>
                  <div>
                    <p className="kicker">ADX 14</p>
                    <p className="num mt-1 text-[16px] text-ink">{fmtNum(values.adx14, 1)}</p>
                    <p className="mt-0.5 text-[11px] text-muted">+DI {fmtNum(values.plus_di, 1)} · −DI {fmtNum(values.minus_di, 1)}</p>
                  </div>
                  <div>
                    <p className="kicker">ATR 14</p>
                    <p className="num mt-1 text-[16px] text-ink">{values.atr_pct !== null && values.atr_pct !== undefined ? fmtPct(values.atr_pct, 2, false) : "—"}</p>
                    <p className="mt-0.5 text-[11px] text-muted">of price</p>
                  </div>
                  <div>
                    <p className="kicker">Trend</p>
                    <p className="mt-1 text-[14px] capitalize text-ink">{values.trend || "—"}</p>
                    <p className="mt-0.5 text-[11px] text-muted">{values.long_bias || "200-period average not available yet"}</p>
                  </div>
                  <div>
                    <p className="kicker">Rel. volume</p>
                    <p className="num mt-1 text-[16px] text-ink">{values.relative_volume !== null && values.relative_volume !== undefined ? `${Number(values.relative_volume).toFixed(2)}×` : "—"}</p>
                    <p className="mt-0.5 text-[11px] text-muted">vs 20-bar average</p>
                  </div>
                </div>
                <p className="mt-4 border-t border-line/60 pt-3 text-[11px] leading-relaxed text-muted">{indicators.data?.note}</p>
              </>
            ) : (
              <p className="text-[12.5px] text-muted">{indicators.data?.reason || "Indicators are not available for this series yet."}</p>
            )}
          </section>
        </div>

        {/* Side column */}
        <aside className="min-w-0 space-y-4">
          {/* Watchlist */}
          <section className="card p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <p className="kicker mb-0.5">Watchlist</p>
                <h2 className="font-display text-[1.15rem] leading-tight text-ink">Your symbols</h2>
              </div>
              <Link href="/watchlists" className="btn btn-sm btn-ghost">Manage</Link>
            </div>
            {watchlists.data && allWatchlists.length > 0 ? (
              <>
                <div className="relative mb-2.5">
                  <select className="select py-1.5 pr-7 text-[12px]" value={activeWl?.id ?? ""} onChange={(e) => setWlId(Number(e.target.value))} aria-label="Choose watchlist">
                    {allWatchlists.map((w) => <option key={w.id} value={w.id}>{w.name} ({w.items.length})</option>)}
                  </select>
                  <ChevronDown size={13} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted" />
                </div>
                {activeWl && activeWl.items.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-[12px] text-muted">This watchlist is empty. Add {symbol} from the Watchlist button above.</p>
                ) : (
                  <ul className="-mx-1 max-h-[290px] space-y-0.5 overflow-y-auto pr-0.5">
                    {activeWl?.items.map((item) => {
                      const q = wlQuotes.quotes[item.symbol];
                      const active = item.symbol === symbol;
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => chooseSymbol(item.symbol)}
                            className={cn("flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors", active ? "bg-accent/12" : "hover:bg-surface-2/60")}
                          >
                            <span className="min-w-0">
                              <span className="flex items-center gap-1.5">
                                <span className={cn("num text-[12px] font-semibold", active ? "text-accent" : "text-ink")}>{item.symbol}</span>
                                {q?.is_demo && <span className="h-1.5 w-1.5 rounded-full bg-warn" title="Simulated demo data" />}
                              </span>
                              <span className="block truncate text-[10.5px] text-muted">{item.name}</span>
                            </span>
                            <span className="shrink-0 text-right">
                              <span className="num block text-[12px] text-ink">{q ? fmtPrice(q.price, q.unit, q.asset_class) : "—"}</span>
                              {q ? <PriceChange value={q.change_pct} className="text-[10.5px]" /> : <span className="text-[10.5px] text-muted">{wlQuotes.loading ? "…" : "—"}</span>}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <p className="mt-2.5 border-t border-line/60 pt-2 text-[10.5px] text-muted">Quotes poll every 45s. <span className="text-warn">●</span> marks simulated demo data.</p>
              </>
            ) : watchlists.loading ? (
              <div className="space-y-2"><div className="skeleton h-8" /><div className="skeleton h-8" /><div className="skeleton h-8" /></div>
            ) : (
              <div className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-[12px] text-muted">
                No watchlists yet. <Link href="/watchlists" className="link">Create one</Link> to track symbols here.
              </div>
            )}
          </section>

          {/* Key levels */}
          <section className="card p-4">
            <p className="kicker mb-0.5">Key levels</p>
            <h2 className="mb-3 font-display text-[1.15rem] leading-tight text-ink">Support &amp; resistance</h2>
            {values ? (
              <div className="space-y-3">
                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px]"><span className="text-muted">Resistance</span><span className="num text-muted">distance</span></div>
                  <ul className="space-y-1">
                    {(values.resistance || []).slice(-3).reverse().map((lv: number) => (
                      <li key={`r-${lv}`} className="flex items-center justify-between rounded-md bg-down/[0.06] px-2 py-1 text-[12px]">
                        <span className="num text-ink">{fmtPrice(lv, quote?.unit, quote?.asset_class)}</span>
                        <span className="num text-[11px] text-muted">{quote?.price ? fmtPct(((lv - quote.price) / quote.price) * 100, 2) : "—"}</span>
                      </li>
                    ))}
                    {(!values.resistance || values.resistance.length === 0) && <li className="text-[11.5px] text-muted">No resistance levels detected.</li>}
                  </ul>
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px]"><span className="text-muted">Support</span><span className="num text-muted">distance</span></div>
                  <ul className="space-y-1">
                    {(values.support || []).slice(-3).reverse().map((lv: number) => (
                      <li key={`s-${lv}`} className="flex items-center justify-between rounded-md bg-up/[0.06] px-2 py-1 text-[12px]">
                        <span className="num text-ink">{fmtPrice(lv, quote?.unit, quote?.asset_class)}</span>
                        <span className="num text-[11px] text-muted">{quote?.price ? fmtPct(((lv - quote.price) / quote.price) * 100, 2) : "—"}</span>
                      </li>
                    ))}
                    {(!values.support || values.support.length === 0) && <li className="text-[11.5px] text-muted">No support levels detected.</li>}
                  </ul>
                </div>
                <div className="grid grid-cols-2 gap-3 border-t border-line/60 pt-3">
                  <div>
                    <p className="kicker">Volume POC</p>
                    <p className="num mt-0.5 text-[13px] text-ink">{values.volume_profile_poc !== null && values.volume_profile_poc !== undefined ? fmtPrice(values.volume_profile_poc, quote?.unit, quote?.asset_class) : "—"}</p>
                  </div>
                  <div>
                    <p className="kicker">VWAP</p>
                    <p className="num mt-0.5 text-[13px] text-ink">{values.vwap !== null && values.vwap !== undefined ? fmtPrice(values.vwap, quote?.unit, quote?.asset_class) : "—"}</p>
                  </div>
                </div>
                <p className="text-[10.5px] leading-relaxed text-muted">Levels are deterministic pivots from recent candles on the {tf} timeframe. They are observations, not trade signals.</p>
              </div>
            ) : (
              <p className="text-[12px] text-muted">{indicators.loading ? "Calculating levels…" : "Levels are unavailable for this series."}</p>
            )}
          </section>

          {/* News for symbol */}
          <section className="card p-4">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <p className="kicker mb-0.5">Headlines</p>
                <h2 className="font-display text-[1.15rem] leading-tight text-ink">News for {symbol}</h2>
              </div>
              <Link href={`/news?symbol=${encodeURIComponent(symbol)}`} className="btn btn-sm btn-ghost">All</Link>
            </div>
            {news.loading && !news.data ? (
              <div className="space-y-2.5"><div className="skeleton h-9" /><div className="skeleton h-9" /><div className="skeleton h-9" /></div>
            ) : news.data && news.data.items.length > 0 ? (
              <ul className="space-y-2.5">
                {news.data.items.slice(0, 5).map((n) => {
                  const external = /^https?:\/\//i.test(n.url || "");
                  return (
                    <li key={n.id} className="border-b border-line/50 pb-2.5 last:border-0 last:pb-0">
                      {external ? (
                        <a href={n.url} target="_blank" rel="noopener noreferrer" className="text-[12.5px] font-medium leading-snug text-ink hover:text-accent">{n.title}</a>
                      ) : (
                        <p className="text-[12.5px] font-medium leading-snug text-ink">{n.title}</p>
                      )}
                      <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10.5px] text-muted">
                        <span>{n.source}</span><span>·</span><span>{relativeTime(n.published_at)}</span>
                        {n.is_demo && <Badge tone="demo">Demo wire</Badge>}
                        {n.ai?.sentiment && <span className="capitalize">· {n.ai.sentiment.label}</span>}
                      </p>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-[12px] text-muted">No headlines for {symbol} right now.</p>
            )}
            <p className="mt-2.5 border-t border-line/60 pt-2 text-[10.5px] leading-relaxed text-muted">Avel Demo Wire items are synthetic samples, labelled Demo. Sentiment is rule-based interpretation, not fact.</p>
          </section>

          {/* Profile / fundamentals */}
          {inst && asset.data?.profile && (
            <section className="card p-4">
              <p className="kicker mb-0.5">Profile</p>
              <h2 className="mb-2 font-display text-[1.15rem] leading-tight text-ink">About {inst.symbol}</h2>
              <p className="text-[12.5px] leading-relaxed text-muted">{asset.data.profile.description}</p>
              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 text-[12px]">
                {[
                  ["Exchange", inst.exchange],
                  ["Country", inst.country],
                  ["Sector", inst.sector],
                  ["Currency", asset.data.profile.currency],
                  ["Region", asset.data.profile.region],
                  ["Unit", asset.data.profile.unit || "—"],
                ].map(([k, v]) => (
                  <div key={k}>
                    <dt className="kicker">{k}</dt>
                    <dd className="mt-0.5 truncate text-ink">{v || "—"}</dd>
                  </div>
                ))}
              </dl>
              {asset.data.fundamentals && fundamentalsEntries.length > 0 && (
                <div className="mt-3.5 border-t border-line/60 pt-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <p className="kicker">Fundamentals</p>
                    <Badge tone="demo">Illustrative demo</Badge>
                  </div>
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[12px]">
                    {fundamentalsEntries.map(([k, v]) => (
                      <div key={k} className="min-w-0">
                        <dt className="truncate text-[10.5px] uppercase tracking-wider text-muted">{k.replace(/_/g, " ")}</dt>
                        <dd className="num mt-0.5 truncate text-ink">{typeof v === "number" ? fmtNum(v, Number.isInteger(v) ? 0 : 2) : String(v)}</dd>
                      </div>
                    ))}
                  </dl>
                  <p className="mt-2 text-[10.5px] leading-relaxed text-muted">{fundamentalsNote}{asset.data.fundamentals.data_quality === "demo" ? " Data quality: demo." : ""}</p>
                </div>
              )}
            </section>
          )}
        </aside>
      </div>

      {/* Alert modal */}
      <Modal
        open={alertOpen}
        onClose={() => setAlertOpen(false)}
        title={`Price alert — ${symbol}`}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setAlertOpen(false)} disabled={alertBusy}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={() => void submitAlert()} disabled={alertBusy}>{alertBusy ? "Creating…" : "Create alert"}</button>
          </>
        }
      >
        <div className="space-y-3.5">
          <div>
            <label className="label" htmlFor="alert-kind">Condition</label>
            <select id="alert-kind" className="select" value={alertKind} onChange={(e) => changeAlertKind(e.target.value)}>
              {ALERT_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="alert-threshold">Threshold</label>
            <input id="alert-threshold" className="input num" inputMode="decimal" value={alertThreshold} onChange={(e) => setAlertThreshold(e.target.value)} placeholder="e.g. 105.50" />
            {quote?.price !== null && quote?.price !== undefined && (
              <p className="mt-1.5 text-[11.5px] text-muted">Current price: <span className="num">{fmtPrice(quote.price, quote.unit, quote.asset_class)}</span>{quote.is_demo ? " (simulated demo quote)" : ""}.</p>
            )}
          </div>
          <div>
            <label className="label" htmlFor="alert-note">Note (optional)</label>
            <input id="alert-note" className="input" value={alertNote} onChange={(e) => setAlertNote(e.target.value)} placeholder="Why does this level matter?" maxLength={300} />
          </div>
          <p className="text-[11.5px] leading-relaxed text-muted">
            The backend background worker checks enabled alerts and sends a notification when the condition is met; it arms again after firing. Alerts trigger once per condition crossing and are informational only — they do not place orders.
          </p>
        </div>
      </Modal>

      {/* Add to watchlist modal */}
      <Modal open={wlOpen} onClose={() => setWlOpen(false)} title={`Add ${symbol} to a watchlist`}>
        {watchlists.loading && allWatchlists.length === 0 ? (
          <LoadingBlock label="Loading watchlists" className="py-6" />
        ) : allWatchlists.length === 0 ? (
          <div className="space-y-3">
            <p className="text-[13px] text-muted">You do not have a watchlist yet. Create one in Watchlists, then come back to add {symbol}.</p>
            <Link href="/watchlists" className="btn btn-primary btn-sm">Open Watchlists</Link>
          </div>
        ) : (
          <ul className="space-y-2">
            {allWatchlists.map((w) => {
              const exists = w.items.some((i) => i.symbol === symbol);
              return (
                <li key={w.id} className="flex items-center justify-between gap-3 rounded-xl border border-line/70 bg-surface/50 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-medium text-ink">{w.name}</p>
                    <p className="text-[11px] text-muted">{w.items.length} symbols</p>
                  </div>
                  <button type="button" className="btn btn-sm" disabled={exists || wlBusyId === w.id} onClick={() => void addToWatchlist(w)}>
                    {exists ? "Already added" : wlBusyId === w.id ? "Adding…" : <><Plus size={12} /> Add</>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-3 text-[11.5px] leading-relaxed text-muted">Manage watchlists and create new ones on the <Link href="/watchlists" className="link">Watchlists page</Link>.</p>
      </Modal>
    </div>
  );
}

export default function TerminalPage() {
  return (
    <Suspense fallback={<LoadingBlock label="Loading terminal" />}>
      <TerminalWorkspace />
    </Suspense>
  );
}
