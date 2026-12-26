"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, CalendarDays, CandlestickChart, Globe2, RefreshCw, ScanSearch } from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import type { CalendarEvent, DataStatus, MarketStatus, NewsItem, OverviewData, Quote, ResearchSummary } from "@/lib/types";
import { cn, fmtCompact, fmtDate, fmtPrice, fmtTime, fmtVolume, relativeTime } from "@/lib/format";
import { AreaSpark, CategoryTabs, Delta, MastButton, Masthead, SectionHead, SectionLink, TickerStrip, type TickerItem } from "@/components/editorial";
import { MarketHeatmapPanel } from "@/components/lounge/LoungePanels";
import { Badge, DemoNotice, ErrorState } from "@/components/ui";
import { BlockNote, DemoDot, RailHead, Sk, TableSkeleton, type FxStrengthResponse, type PerfResponse, type PerfRow } from "@/components/markets/shared";

/* ── Constants ───────────────────────────────────────────────────────────── */

const INDEX_KEYS = ["SPX", "NDX", "DJI", "RUT", "FTSE", "DAX", "CAC", "STOXX50E", "N225", "HSI"];

const REGIONS: { id: string; label: string; regionMatch?: string; symbols: string[]; note?: string }[] = [
  { id: "us", label: "United States", regionMatch: "North America", symbols: ["SPX", "NDX", "DJI", "RUT", "TSX"] },
  { id: "europe", label: "Europe", regionMatch: "Europe", symbols: ["FTSE", "DAX", "CAC", "STOXX50E"] },
  { id: "asia", label: "Asia-Pacific", regionMatch: "Asia Pacific", symbols: ["N225", "HSI", "SHCOMP", "SENSEX", "KOSPI", "ASX200"] },
  { id: "em", label: "Emerging markets", symbols: ["IBOV", "SHCOMP", "SENSEX"], note: "Tracked emerging benchmarks: Brazil, mainland China and India. Regional groupings are indicative." },
];

const TICKER_SYMBOLS = ["SPX", "NDX", "DJI", "FTSE", "DAX", "N225", "EURUSD", "XAUUSD", "WTI", "BTC", "US10Y"];
const BOND_KEYS = ["US2Y", "US10Y", "US30Y", "DE10Y", "UK10Y", "JP10Y"];
const POLICY_KEYS = ["MACRO_US_FED_FUNDS", "MACRO_EU_ECB_RATE", "MACRO_US_CPI", "MACRO_US_CORE_CPI", "MACRO_EU_CPI", "MACRO_UK_CPI", "MACRO_US_UNEMPLOYMENT"];
const COMMODITY_FEATURES = ["XAUUSD", "XAGUSD", "WTI", "NATGAS"];
const COMMODITY_MORE = ["BRENT", "COPPER", "WHEAT", "CORN", "COFFEE", "XPTUSD"];
const OTHER_PERF_SYMBOLS = "BTC,ETH,SOL,BNB,XRP,ADA,DOGE,AVAX,LINK,LTC,XAUUSD,XAGUSD,XPTUSD,WTI,BRENT,NATGAS,COPPER,WHEAT,CORN,COFFEE";

const TABS: { id: string; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "global", label: "Global" },
  { id: "world", label: "World economy" },
  { id: "indices", label: "Indices" },
  { id: "fx", label: "FX & rates" },
  { id: "commodities", label: "Commodities" },
  { id: "companies", label: "Companies" },
  { id: "crypto", label: "Crypto" },
  { id: "pulse", label: "Heatmap" },
];

const CLASS_TARGET: Record<string, { tab: string; scroll: string }> = {
  index: { tab: "indices", scroll: "indices" },
  equity: { tab: "companies", scroll: "companies" },
  crypto: { tab: "crypto", scroll: "crypto" },
  forex: { tab: "fx", scroll: "fx" },
  commodity: { tab: "commodities", scroll: "commodities" },
  bond: { tab: "fx", scroll: "rates" },
  macro: { tab: "world", scroll: "world" },
};

const IMPORTANCE_TONE: Record<string, "warn" | "neutral" | "info"> = { high: "warn", medium: "info", low: "neutral" };

/* ── Hooks ───────────────────────────────────────────────────────────────── */

/** Fetch /api/market/performance for up to 24 symbols per call and merge rows. */
function usePerfBatch(symbolsKey: string) {
  const [data, setData] = useState<PerfResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const list = symbolsKey.split(",").map((s) => s.trim()).filter(Boolean);
    if (!list.length) return;
    const chunks: string[][] = [];
    for (let i = 0; i < list.length; i += 24) chunks.push(list.slice(i, i + 24));
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    Promise.all(chunks.map((ch) => api<PerfResponse>(`/api/market/performance?symbols=${ch.join(",")}`, { signal: controller.signal, timeoutMs: 90000 })))
      .then((results) => {
        if (controller.signal.aborted) return;
        const rows = results.flatMap((r) => r.rows || []);
        const first = results[0];
        setData({
          as_of: first?.as_of || new Date().toISOString(),
          rows,
          data_status: first?.data_status as DataStatus,
          note: first?.note || "",
        });
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string } | null;
        if (controller.signal.aborted || e?.name === "AbortError") return;
        setError(e?.message || "Performance data is unavailable.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [symbolsKey, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, loading, error, reload };
}

/* ── Small components ────────────────────────────────────────────────────── */

function SectionBody({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={cn("ed-section", className)}>{children}</section>;
}

function RailRow({
  symbol,
  quote,
  perf,
  nameOverride,
}: {
  symbol: string;
  quote?: Quote;
  perf?: PerfRow;
  nameOverride?: string;
}) {
  const price = quote?.price ?? perf?.price ?? null;
  const chg = quote?.change_pct ?? perf?.change_pct ?? null;
  const isDemo = quote?.is_demo ?? perf?.is_demo ?? false;
  const name = nameOverride || quote?.name || perf?.name || symbol;
  const unit = quote?.unit ?? perf?.unit;
  const klass = quote?.asset_class || perf?.asset_class;
  return (
    <Link href={`/terminal?symbol=${encodeURIComponent(symbol)}`} className="group flex items-center gap-2 border-b border-line/45 py-1.5 text-[12px] last:border-0">
      <span className="w-[58px] shrink-0 font-mono text-[11.5px] font-semibold tracking-wide text-ink group-hover:text-accent">{symbol}</span>
      {isDemo && <DemoDot />}
      <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted">{name}</span>
      <span className="num shrink-0 text-[12px] text-ink">{price === null ? "—" : fmtPrice(price, unit, klass)}</span>
      <Delta value={chg} className="w-[56px] shrink-0 text-right text-[11.5px]" />
    </Link>
  );
}

function RailRowSkeleton({ count = 4 }: { count?: number }) {
  return (
    <>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex items-center gap-2 border-b border-line/45 py-2 last:border-0">
          <Sk className="h-3 w-10" />
          <Sk className="h-3 flex-1" />
          <Sk className="h-3 w-14" />
        </div>
      ))}
    </>
  );
}

function YieldCurve({ points }: { points: { label: string; value: number }[] }) {
  const gid = useId().replace(/:/g, "");
  if (points.length < 2) return null;
  const W = 340;
  const H = 150;
  const padX = 36;
  const padTop = 30;
  const padBottom = 34;
  const vals = points.map((p) => p.value);
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const span = max - min || 0.1;
  const coords = points.map((p, i) => [padX + (i / (points.length - 1)) * (W - padX * 2), padTop + (1 - (p.value - min) / span) * (H - padTop - padBottom)] as const);
  const line = coords.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const firstX = coords[0][0];
  const lastX = coords[coords.length - 1][0];
  const baseY = H - padBottom;
  const area = `${line} L${lastX.toFixed(1)},${baseY} L${firstX.toFixed(1)},${baseY} Z`;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-2 h-auto w-full max-w-[520px]" role="img" aria-label="US Treasury yield curve from tracked 2-year, 10-year and 30-year yields">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="rgb(var(--accent))" stopOpacity="0.22" />
          <stop offset="100%" stopColor="rgb(var(--accent))" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 0.5, 1].map((f) => {
        const y = padTop + f * (H - padTop - padBottom);
        return <line key={f} x1={padX} x2={W - padX} y1={y} y2={y} stroke="rgb(var(--line) / 0.7)" strokeDasharray="2 4" />;
      })}
      <path d={area} fill={`url(#${gid})`} />
      <path d={line} fill="none" stroke="rgb(var(--accent))" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      {coords.map(([x, y], i) => (
        <g key={points[i].label}>
          <circle cx={x} cy={y} r="3.4" fill="rgb(var(--accent))" stroke="rgb(var(--surface))" strokeWidth="1.4" />
          <text x={x} y={y - 10} textAnchor="middle" fontSize="10.5" fill="rgb(var(--ink))" className="num">
            {points[i].value.toFixed(2)}%
          </text>
          <text x={x} y={H - 12} textAnchor="middle" fontSize="10" fill="rgb(var(--muted))">
            {points[i].label}
          </text>
        </g>
      ))}
    </svg>
  );
}

interface IndexLite {
  symbol: string;
  name: string;
  price: number | null;
  change_pct: number | null;
  spark: number[];
  is_demo: boolean;
  unit?: string;
  asset_class: string;
}

/* ── Page ────────────────────────────────────────────────────────────────── */

export default function MarketsPage() {
  const router = useRouter();
  const { user, prefs } = useAuth();
  const tz = user?.timezone || undefined;

  const overview = useApi<OverviewData>("/api/market/overview", [], { refreshMs: 60000 });
  const perfIndices = useApi<PerfResponse>("/api/market/performance", [], { refreshMs: 120000 });
  const fxStrength = useApi<FxStrengthResponse>("/api/market/fx-strength", [], { refreshMs: 120000 });
  const status = useApi<MarketStatus>("/api/market/status", [], { refreshMs: 60000 });
  const calendar = useApi<{ events: CalendarEvent[] }>("/api/calendar?days_ahead=10&days_back=0", []);
  const news = useApi<{ items: NewsItem[]; source_meta?: { note?: string; has_demo?: boolean; [key: string]: unknown } }>("/api/news?limit=5", []);
  const research = useApi<{ reports: ResearchSummary[] }>("/api/ai/research", []);

  const otherPerf = usePerfBatch(OTHER_PERF_SYMBOLS);

  const [active, setActive] = useState("overview");
  const [companySort, setCompanySort] = useState<"market_cap" | "change_pct" | "symbol">("market_cap");

  const data = overview.data;
  const groups = useMemo(() => data?.groups || {}, [data]);

  /* Quotes map for quick lookups across all asset classes. */
  const quotes = useMemo(() => {
    const map: Record<string, Quote> = {};
    for (const list of Object.values(groups)) {
      for (const q of list || []) {
        if (q && q.symbol && !q.error && q.price !== null && q.price !== undefined) map[q.symbol] = q;
      }
    }
    return map;
  }, [groups]);

  const perfIndexMap = useMemo(() => {
    const map: Record<string, PerfRow> = {};
    for (const r of perfIndices.data?.rows || []) map[r.symbol] = r;
    return map;
  }, [perfIndices.data]);

  const otherMap = useMemo(() => {
    const map: Record<string, PerfRow> = {};
    for (const r of otherPerf.data?.rows || []) map[r.symbol] = r;
    return map;
  }, [otherPerf.data]);

  /* Equity performance batch follows the loaded equity universe. */
  const equitySymbols = useMemo(() => (groups.equity || []).map((q) => q.symbol).join(","), [groups.equity]);
  const equityPerf = usePerfBatch(equitySymbols);
  const equityMap = useMemo(() => {
    const map: Record<string, PerfRow> = {};
    for (const r of equityPerf.data?.rows || []) map[r.symbol] = r;
    return map;
  }, [equityPerf.data]);

  const loading = overview.loading && !data;
  const failed = Boolean(overview.error) && !data;

  /* Masthead metadata and ticker */
  const tickerItems = useMemo<TickerItem[]>(() => {
    const out: TickerItem[] = [];
    for (const sym of TICKER_SYMBOLS) {
      const q = quotes[sym];
      if (!q || q.price === null) continue;
      out.push({ symbol: sym, price: q.price, change_pct: q.change_pct, href: `/terminal?symbol=${encodeURIComponent(sym)}`, unit: q.unit, asset_class: q.asset_class, is_demo: q.is_demo });
    }
    return out;
  }, [quotes]);

  const spxSpark = perfIndexMap["SPX"]?.sparkline || quotes["SPX"]?.sparkline || null;
  const sessions = status.data?.sessions || [];
  const openSessions = status.data?.open_sessions ?? 0;
  const sessionText = status.data ? (openSessions > 0 ? `${openSessions} session${openSessions === 1 ? "" : "s"} open` : "Exchanges closed · crypto trades 24/7") : null;

  const refreshAll = () => {
    overview.refetch();
    perfIndices.refetch();
    fxStrength.refetch();
    status.refetch();
    calendar.refetch();
    news.refetch();
    research.refetch();
    otherPerf.reload();
    equityPerf.reload();
  };

  const prefersReduced = useCallback(
    () => Boolean(prefs.reduced_motion) || (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches),
    [prefs.reduced_motion]
  );

  const goTo = useCallback(
    (id: string) => {
      setActive(id);
      document.getElementById(id)?.scrollIntoView({ behavior: prefersReduced() ? "auto" : "smooth", block: "start" });
      if (typeof window !== "undefined") window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#${id}`);
    },
    [prefersReduced]
  );

  /* Scroll-spy keeps the active category tab in step with the reading position. */
  useEffect(() => {
    const ids = TABS.map((t) => t.id);
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        let current = ids[0];
        for (const id of ids) {
          const el = document.getElementById(id);
          if (el && el.getBoundingClientRect().top <= 150) current = id;
        }
        setActive((prev) => (prev === current ? prev : current));
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [data]);

  /* Existing /markets?class=... links deep-link to the matching editorial section. */
  const deepLinked = useRef(false);
  const [pendingScroll, setPendingScroll] = useState<string | null>(null);
  useEffect(() => {
    if (deepLinked.current || typeof window === "undefined") return;
    deepLinked.current = true;
    const params = new URLSearchParams(window.location.search);
    const cls = (params.get("class") || "").toLowerCase();
    const target = CLASS_TARGET[cls];
    if (!target) return;
    setActive(target.tab);
    setPendingScroll(target.scroll);
    params.delete("class");
    const qsStr = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qsStr ? `?${qsStr}` : ""}#${target.scroll}`);
  }, []);

  /* Once the market data has rendered the sections, jump to the deep-linked one. */
  useEffect(() => {
    if (!pendingScroll || !data) return;
    const prefers = Boolean(prefs.reduced_motion) || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(() => {
      document.getElementById(pendingScroll)?.scrollIntoView({ behavior: prefers ? "auto" : "smooth", block: "start" });
      setPendingScroll(null);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [pendingScroll, data, prefs.reduced_motion]);

  /* Derived rows */
  const indexLite = useCallback(
    (sym: string): IndexLite | null => {
      const p = perfIndexMap[sym];
      const q = quotes[sym];
      if (!p && !q) return null;
      return {
        symbol: sym,
        name: p?.name || q?.name || sym,
        price: p?.price ?? q?.price ?? null,
        change_pct: p?.change_pct ?? q?.change_pct ?? null,
        spark: p?.sparkline || q?.sparkline || [],
        is_demo: p?.is_demo ?? q?.is_demo ?? false,
        unit: p?.unit ?? q?.unit,
        asset_class: "index",
      };
    },
    [perfIndexMap, quotes]
  );

  const overviewRows = useMemo(() => {
    const rows: { sym: string; name: string; price: number | null; change_pct: number | null; r1w: number | null; r1m: number | null; r1y: number | null; spark: number[]; is_demo: boolean; unit?: string }[] = [];
    for (const sym of INDEX_KEYS) {
      const p = perfIndexMap[sym];
      const q = quotes[sym];
      if (!p && !q) continue;
      rows.push({
        sym,
        name: p?.name || q?.name || sym,
        price: p?.price ?? q?.price ?? null,
        change_pct: p?.change_pct ?? q?.change_pct ?? null,
        r1w: p?.returns?.["1w"] ?? null,
        r1m: p?.returns?.["1m"] ?? null,
        r1y: p?.returns?.["1y"] ?? null,
        spark: p?.sparkline || q?.sparkline || [],
        is_demo: p?.is_demo ?? q?.is_demo ?? false,
        unit: p?.unit ?? q?.unit,
      });
    }
    return rows;
  }, [perfIndexMap, quotes]);

  const perfIndexRows = perfIndices.data?.rows || [];
  const macroRows = groups.macro || [];
  const policyRows = POLICY_KEYS.map((k) => quotes[k]).filter((q): q is Quote => Boolean(q));
  const fxRows = groups.forex || [];
  const cryptoRows = groups.crypto || [];
  const sectors = data?.sectors || [];
  const cg = data?.crypto_global || {};
  const upcomingEvents = useMemo(() => [...(calendar.data?.events || [])].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()).slice(0, 5), [calendar.data]);
  const headlines = (news.data?.items || []).slice(0, 4);
  const reports = (research.data?.reports || []).slice(0, 3);

  const strengthRows = fxStrength.data?.rows || [];
  const strengthMax = Math.max(0.05, ...strengthRows.map((r) => Math.abs(r.avg_change_pct)));

  /* Yield curve from tracked US Treasury yields */
  const curvePoints = (["US2Y", "US10Y", "US30Y"] as const)
    .map((sym) => {
      const q = quotes[sym];
      return q && q.price !== null ? { label: sym === "US2Y" ? "2Y" : sym === "US10Y" ? "10Y" : "30Y", value: q.price } : null;
    })
    .filter((p): p is { label: string; value: number } => Boolean(p));

  /* Companies sorted for the table */
  const companyRows = useMemo(() => {
    const list = (groups.equity || []).map((q) => ({ q, p: equityMap[q.symbol] }));
    const num = (x: { q: Quote }) => (companySort === "market_cap" ? x.q.market_cap ?? 0 : x.q.change_pct ?? -Infinity);
    return [...list]
      .sort((a, b) => (companySort === "symbol" ? a.q.symbol.localeCompare(b.q.symbol) : num(b) - num(a)))
      .slice(0, 14);
  }, [groups.equity, equityMap, companySort]);

  const maxSectorAbs = Math.max(0.5, ...sectors.map((s) => Math.abs(s.change_pct)));

  const onRowKey = (href: string) => (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest("a, button, select")) return;
    router.push(href);
  };

  return (
    <div className="space-y-10 pb-2 sm:space-y-12">
      {/* ── Masthead ─────────────────────────────────────────────────────── */}
      <Masthead
        kicker="Markets · Cross-asset desk"
        title="Markets"
        subtitle="Prices, rates and what is coming. A cross-asset view of global markets — indices, currencies, rates, commodities, companies and crypto — where every figure carries its source and freshness."
        meta={
          data ? (
            <>
              <span className="flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-[#b8f24a]" />
                {data.data_status.live_assets} live/delayed
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-[#e0a84a]" />
                {data.data_status.demo_assets} simulated demo
              </span>
              <span className="hidden sm:inline">·</span>
              <span className="hidden sm:inline">As of {fmtDate(data.as_of, { withTime: true, timeZone: tz })}</span>
              {sessionText && (
                <>
                  <span className="hidden md:inline">·</span>
                  <span className="hidden md:inline">{sessionText}</span>
                </>
              )}
            </>
          ) : (
            <span>Loading market snapshot…</span>
          )
        }
        actions={
          <>
            <MastButton href="/terminal" primary>
              <CandlestickChart size={13} /> Open Terminal
            </MastButton>
            <MastButton href="/discover">
              <ScanSearch size={13} /> Market Scanner
            </MastButton>
            <MastButton href="/calendar">
              <CalendarDays size={13} /> Calendar
            </MastButton>
            <MastButton onClick={refreshAll}>
              <RefreshCw size={13} className={overview.loading ? "animate-spin" : ""} /> Refresh
            </MastButton>
          </>
        }
        spark={spxSpark}
      >
        {tickerItems.length > 0 && (
          <div className="-mx-5 mt-6 border-t border-white/10 sm:-mx-9 lg:-mx-11">
            <TickerStrip items={tickerItems} tone="dark" className="px-2 sm:px-4" />
          </div>
        )}
        <div className={cn("-mx-5 border-t border-white/10 px-3 sm:-mx-9 sm:px-7 lg:-mx-11 lg:px-9", tickerItems.length > 0 ? "mt-0" : "mt-6")}>
          <CategoryTabs items={TABS} active={active} onChange={goTo} className="py-1" ariaLabel="Markets sections" />
        </div>
      </Masthead>

      {/* ── Loading / error states ───────────────────────────────────────── */}
      {loading && (
        <div className="space-y-8" aria-hidden="true">
          <div className="grid gap-x-10 gap-y-8 lg:grid-cols-12">
            <div className="space-y-2.5 lg:col-span-8">
              <Sk className="h-5 w-56" />
              <Sk className="h-3 w-full" />
              {Array.from({ length: 8 }).map((_, i) => (
                <Sk key={i} className="h-6 w-full" />
              ))}
            </div>
            <div className="space-y-5 lg:col-span-4">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="space-y-2.5">
                  <Sk className="h-3.5 w-24" />
                  {Array.from({ length: 4 }).map((__, j) => (
                    <Sk key={j} className="h-4 w-full" />
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {failed && <ErrorState message={`Could not load the market overview: ${overview.error}`} onRetry={overview.refetch} />}

      {data && (
        <>
          {/* ── 01 Featured overview ───────────────────────────────────── */}
          <SectionBody className="!mt-2">
            <div id="overview" className="ed-section !scroll-mt-0">
              <SectionHead
                index="01"
                kicker="Featured overview"
                title="The world in one view"
                description="Benchmarks, currencies, commodities, rates and digital assets side by side, with daily moves and one-year context. Open any row to see its chart."
                action={<SectionLink href="/overview">Market dashboards</SectionLink>}
              />
            </div>
            <div className="grid gap-x-10 gap-y-8 lg:grid-cols-12">
              {/* Lead table */}
              <div className="min-w-0 lg:col-span-8">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <p className="kicker">Global market performance</p>
                  <span className="hidden text-[11px] text-muted sm:inline">Click a row to open the Terminal</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="ed-table min-w-[640px]">
                    <thead>
                      <tr>
                        <th>Index</th>
                        <th className="r">Last</th>
                        <th className="r">1D</th>
                        <th className="r">1W</th>
                        <th className="r">1M</th>
                        <th className="r">1Y</th>
                        <th className="r">40-day trend</th>
                      </tr>
                    </thead>
                    <tbody>
                      {overviewRows.length === 0 && perfIndices.loading && <TableSkeleton cols={7} rows={7} />}
                      {overviewRows.map((row) => (
                        <tr key={row.sym} className="cursor-pointer" onClick={onRowKey(`/terminal?symbol=${encodeURIComponent(row.sym)}`)}>
                          <td>
                            <Link href={`/terminal?symbol=${encodeURIComponent(row.sym)}`} className="group inline-flex flex-col">
                              <span className="flex items-center gap-1.5">
                                <span className="sym group-hover:text-accent">{row.sym}</span>
                                {row.is_demo && <DemoDot />}
                              </span>
                              <span className="mt-0.5 text-[11px] text-muted">{row.name}</span>
                            </Link>
                          </td>
                          <td className="num r text-[12.5px] text-ink">{row.price === null ? "—" : fmtPrice(row.price, row.unit, "index")}</td>
                          <td className="r">
                            <Delta value={row.change_pct} className="text-[12px]" />
                          </td>
                          <td className="r">
                            <Delta value={row.r1w} className="text-[12px]" />
                          </td>
                          <td className="r">
                            <Delta value={row.r1m} className="text-[12px]" />
                          </td>
                          <td className="r">
                            <Delta value={row.r1y} className="text-[12px]" />
                          </td>
                          <td className="r">
                            <div className="flex justify-end">
                              <AreaSpark data={row.spark} width={94} height={28} showDot />
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {perfIndexMap["SPX"] && <p className="mt-2 text-[11px] leading-relaxed text-muted/85">{perfIndices.data?.note || "Period returns are computed from daily candles. Demo instruments use simulated candles and are marked with an amber dot."}</p>}

                {/* Equity breadth strip */}
                {data.breadth && data.breadth.total > 0 && (
                  <div className="mt-5 flex flex-col gap-2 border-t border-line/60 pt-4 sm:flex-row sm:items-center sm:gap-6">
                    <p className="kicker shrink-0">US equity breadth</p>
                    <div className="flex flex-1 items-center gap-3">
                      <span className="num text-[11.5px] text-up">{data.breadth.advancers} advancing</span>
                      <div className="flex h-1.5 flex-1 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`${data.breadth.advancers} advancing, ${data.breadth.decliners} declining`}>
                        <span className="h-full bg-up/80" style={{ width: `${(data.breadth.advancers / data.breadth.total) * 100}%` }} />
                        <span className="h-full bg-muted/35" style={{ width: `${(data.breadth.unchanged / data.breadth.total) * 100}%` }} />
                        <span className="h-full bg-down/80" style={{ width: `${(data.breadth.decliners / data.breadth.total) * 100}%` }} />
                      </div>
                      <span className="num text-[11.5px] text-down">{data.breadth.decliners} declining</span>
                      <span className="hidden text-[11px] text-muted sm:inline">of {data.breadth.total} tracked</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Right rail */}
              <div className="min-w-0 divide-y divide-line/70 lg:col-span-4">
                {/* FX */}
                <div className="pb-4">
                  <RailHead kicker="Forex" href="/markets#fx" linkLabel="All FX" />
                  {fxRows.length > 0 ? (
                    ["EURUSD", "GBPUSD", "USDJPY", "USDCHF", "AUDUSD"].map((sym) => <RailRow key={sym} symbol={sym} quote={quotes[sym]} nameOverride={shortCcyName(quotes[sym]?.name || sym)} />)
                  ) : (
                    <RailRowSkeleton count={5} />
                  )}
                </div>
                {/* Commodities */}
                <div className="py-4">
                  <RailHead kicker="Commodities" href="/markets#commodities" linkLabel="All commodities" />
                  {(["XAUUSD", "XAGUSD", "WTI", "BRENT", "NATGAS"] as const).map((sym) => (
                    <RailRow key={sym} symbol={sym} quote={quotes[sym]} perf={otherMap[sym]} />
                  ))}
                </div>
                {/* Crypto */}
                <div className="py-4">
                  <RailHead kicker="Crypto" href="/markets#crypto" linkLabel="Crypto market" />
                  <RailRow symbol="BTC" quote={quotes["BTC"]} />
                  <RailRow symbol="ETH" quote={quotes["ETH"]} />
                  <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5">
                    <div>
                      <p className="kicker">Market cap</p>
                      <p className="num mt-0.5 text-[13px] text-ink">{cg.available ? fmtCompact(cg.total_market_cap_usd) : "—"}</p>
                    </div>
                    <div>
                      <p className="kicker">24h volume</p>
                      <p className="num mt-0.5 text-[13px] text-ink">{cg.available ? fmtCompact(cg.total_volume_usd) : "—"}</p>
                    </div>
                    <div>
                      <p className="kicker">BTC dominance</p>
                      <p className="num mt-0.5 text-[13px] text-ink">{cg.available && cg.btc_dominance != null ? `${Number(cg.btc_dominance).toFixed(1)}%` : "—"}</p>
                    </div>
                    <div>
                      <p className="kicker">ETH dominance</p>
                      <p className="num mt-0.5 text-[13px] text-ink">{cg.available && cg.eth_dominance != null ? `${Number(cg.eth_dominance).toFixed(1)}%` : "—"}</p>
                    </div>
                  </div>
                  {cg.available && (
                    <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px] text-muted">
                      {cg.is_demo ? <Badge tone="demo">Demo data</Badge> : <Badge tone="neutral">{cg.source_label || cg.source || "CoinGecko"}</Badge>}
                      <span>{cg.is_demo ? "Simulated aggregates — not live market data." : "Aggregated from the public CoinGecko endpoint."}</span>
                    </p>
                  )}
                </div>
                {/* Rates */}
                <div className="pt-4">
                  <RailHead kicker="Government yields" href="/markets#rates" linkLabel="Rates & bonds" />
                  {BOND_KEYS.slice(0, 4).map((sym) => (
                    <RailRow key={sym} symbol={sym} quote={quotes[sym]} nameOverride={shortBondName(quotes[sym]?.name || sym)} />
                  ))}
                </div>
              </div>
            </div>
          </SectionBody>

          {/* ── 02 Global markets ──────────────────────────────────────── */}
          <SectionBody>
            <div id="global" className="ed-section !scroll-mt-0">
              <SectionHead
                index="02"
                kicker="Global markets"
                title="Four regions, one session clock"
                description="Where the world's benchmarks stand today, grouped by region. Session status comes from the exchange clock; crypto trades around the clock."
                action={<SectionLink href="/map">Global market map</SectionLink>}
              />
            </div>
            <div className="grid gap-x-8 gap-y-8 md:grid-cols-2 xl:grid-cols-4">
              {REGIONS.map((r, idx) => {
                const regionSessions = r.regionMatch ? sessions.filter((s) => s.region === r.regionMatch) : [];
                const anyOpen = regionSessions.some((s) => s.status === "open");
                return (
                  <div key={r.id} className={cn("min-w-0", idx > 0 && "xl:border-l xl:border-line/70 xl:pl-7")}>
                    <div className="mb-1 flex items-center justify-between gap-2 border-b border-line pb-2">
                      <h3 className="font-display text-[1.1rem] leading-none tracking-[-0.01em] text-ink">{r.label}</h3>
                      {r.regionMatch && status.data && (
                        <span className="flex items-center gap-1.5 text-[10.5px] uppercase tracking-[0.12em] text-muted" title={regionSessions.map((s) => `${s.name}: ${s.status}`).join(" · ")}>
                          <span className={cn("h-1.5 w-1.5 rounded-full", anyOpen ? "bg-up" : "bg-muted/50")} />
                          {anyOpen ? "Open" : "Closed"}
                        </span>
                      )}
                    </div>
                    {r.symbols.map((sym) => {
                      const row = indexLite(sym);
                      if (!row) {
                        return (
                          <div key={sym} className="flex items-center gap-2 border-b border-line/50 py-2 last:border-0">
                            <Sk className="h-3 w-24" />
                            <Sk className="ml-auto h-3 w-14" />
                          </div>
                        );
                      }
                      return (
                        <Link key={sym} href={`/terminal?symbol=${encodeURIComponent(sym)}`} className="group flex items-center gap-2 border-b border-line/50 py-2 last:border-0">
                          <div className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5">
                              <span className="font-mono text-[11.5px] font-semibold tracking-wide text-ink group-hover:text-accent">{sym}</span>
                              {row.is_demo && <DemoDot />}
                            </span>
                            <span className="mt-0.5 block truncate text-[11px] text-muted">{row.name}</span>
                          </div>
                          <AreaSpark data={row.spark} width={44} height={20} fill={false} />
                          <div className="w-[86px] shrink-0 text-right">
                            <span className="num block text-[12px] text-ink">{row.price === null ? "—" : fmtPrice(row.price, row.unit, "index")}</span>
                            <Delta value={row.change_pct} className="text-[11px]" />
                          </div>
                        </Link>
                      );
                    })}
                    {r.note && <p className="mt-2.5 text-[10.5px] leading-relaxed text-muted/85">{r.note}</p>}
                  </div>
                );
              })}
            </div>
          </SectionBody>

          {/* ── 03 World economy ───────────────────────────────────────── */}
          <SectionBody>
            <div id="world" className="ed-section !scroll-mt-0">
              <SectionHead
                index="03"
                kicker="World economy"
                title="Growth, inflation and policy"
                description="The latest tracked macro readings for the major economies, alongside the sessions in progress and the releases that come next."
                action={<SectionLink href="/calendar">Economic calendar</SectionLink>}
              />
            </div>
            <div className="grid gap-x-10 gap-y-8 lg:grid-cols-12">
              <div className="min-w-0 lg:col-span-8">
                <p className="kicker mb-2">Tracked macro indicators</p>
                <div className="overflow-x-auto">
                  <table className="ed-table min-w-[560px]">
                    <thead>
                      <tr>
                        <th>Indicator</th>
                        <th>Region</th>
                        <th className="r">Latest</th>
                        <th className="r">Change</th>
                      </tr>
                    </thead>
                    <tbody>
                      {macroRows.length === 0 && <TableSkeleton cols={4} rows={8} />}
                      {macroRows.map((q) => {
                        const suffix = q.unit && !["%", "index", "rate", ""].includes(q.unit) ? q.unit : "";
                        return (
                          <tr key={q.symbol}>
                            <td>
                              <Link href={`/terminal?symbol=${encodeURIComponent(q.symbol)}`} className="group inline-flex items-center gap-1.5">
                                <span className="text-[12.5px] font-medium text-ink group-hover:text-accent">{q.name}</span>
                                {q.is_demo && <DemoDot />}
                              </Link>
                              <span className="mt-0.5 block font-mono text-[10px] text-muted">{q.symbol}</span>
                            </td>
                            <td className="text-[12px] text-muted">{q.region || "—"}</td>
                            <td className="num r text-[12.5px] text-ink">
                              {fmtPrice(q.price, q.unit, "macro")}
                              {suffix && <span className="ml-1 text-[10px] font-normal text-muted">{suffix}</span>}
                            </td>
                            <td className="r">
                              <Delta value={q.change_pct} className="text-[12px]" />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-muted/85">Macro series are tracked reference readings updated on their release schedule. Amber dots mark simulated demo values. Not investment advice.</p>
              </div>

              <div className="min-w-0 lg:col-span-4">
                <div className="mb-5">
                  <RailHead kicker="Coming up" href="/calendar" linkLabel="Full calendar" />
                  {upcomingEvents.length === 0 && calendar.loading && <RailRowSkeleton count={4} />}
                  {upcomingEvents.length === 0 && !calendar.loading && <BlockNote>No scheduled releases in the next ten days for the tracked economies.</BlockNote>}
                  {upcomingEvents.map((e) => {
                    const d = new Date(e.date);
                    return (
                      <div key={e.id} className="flex items-start gap-3 border-b border-line/50 py-2.5 last:border-0">
                        <div className="w-11 shrink-0 text-center">
                          <p className="num text-[15px] font-medium leading-none text-ink">{d.toLocaleDateString("en-GB", { day: "2-digit", timeZone: tz })}</p>
                          <p className="mt-0.5 text-[9.5px] uppercase tracking-[0.14em] text-muted">{d.toLocaleDateString("en-GB", { month: "short", timeZone: tz })}</p>
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="flex items-center gap-1.5 text-[12.5px] font-medium leading-snug text-ink">
                            {e.is_demo && <DemoDot title="Demo calendar item" />}
                            <span className="line-clamp-2">{e.title}</span>
                          </p>
                          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px] text-muted">
                            <span>{fmtTime(e.date, tz)}</span>
                            <span>·</span>
                            <span>{e.country}</span>
                            <Badge tone={IMPORTANCE_TONE[e.importance] || "neutral"} className="px-1.5 py-0 text-[9.5px] capitalize">
                              {e.importance}
                            </Badge>
                          </p>
                        </div>
                      </div>
                    );
                  })}
                  {calendar.data?.events?.some((e) => e.is_demo) && <p className="mt-2 text-[10.5px] leading-relaxed text-muted/85">Calendar items marked with an amber dot are illustrative demo releases, not confirmed schedules.</p>}
                </div>

                <div>
                  <RailHead kicker="Market sessions" href="/map" linkLabel="World map" />
                  {sessions.length === 0 && <RailRowSkeleton count={4} />}
                  {sessions.map((s) => (
                    <div key={s.name} className="flex items-center gap-2 border-b border-line/45 py-1.5 text-[11.5px] last:border-0" title={`${s.name}: ${s.status} · ${s.open_local}–${s.close_local} local`}>
                      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", s.status === "open" ? "bg-up" : "bg-muted/50")} />
                      <span className={cn("w-[74px] shrink-0", s.status === "open" ? "text-ink" : "text-muted")}>{s.name}</span>
                      <span className="min-w-0 flex-1 truncate text-[10.5px] text-muted">{s.region}</span>
                      <span className="num text-[11px] text-muted">{s.local_time}</span>
                    </div>
                  ))}
                  {status.data?.summary && <p className="mt-2 text-[10.5px] leading-relaxed text-muted/85">{status.data.summary}</p>}
                </div>
              </div>
            </div>
          </SectionBody>

          {/* ── 04 Indices ─────────────────────────────────────────────── */}
          <SectionBody>
            <div id="indices" className="ed-section !scroll-mt-0">
              <SectionHead
                index="04"
                kicker="Indices"
                title="Global benchmarks & historical performance"
                description="Daily change and returns over one week, one month, three months, six months and one year, computed from daily candles."
                action={<SectionLink href="/discover">Screen the market</SectionLink>}
              />
            </div>
            <div className="overflow-x-auto">
              <table className="ed-table min-w-[880px]">
                <thead>
                  <tr>
                    <th>Index</th>
                    <th>Region</th>
                    <th className="r">Last</th>
                    <th className="r">1D</th>
                    <th className="r">1W</th>
                    <th className="r">1M</th>
                    <th className="r">3M</th>
                    <th className="r">6M</th>
                    <th className="r">1Y</th>
                    <th className="r">40-day trend</th>
                  </tr>
                </thead>
                <tbody>
                  {perfIndexRows.length === 0 && perfIndices.loading && <TableSkeleton cols={10} rows={8} />}
                  {perfIndexRows.length === 0 && !perfIndices.loading && (
                    <tr>
                      <td colSpan={10}>
                        <BlockNote tone={perfIndices.error ? "warn" : "muted"}>{perfIndices.error ? `Performance data is unavailable: ${perfIndices.error}` : "No index history is available right now."}</BlockNote>
                      </td>
                    </tr>
                  )}
                  {perfIndexRows.map((r) => (
                    <tr key={r.symbol} className="cursor-pointer" onClick={onRowKey(`/terminal?symbol=${encodeURIComponent(r.symbol)}`)}>
                      <td>
                        <Link href={`/terminal?symbol=${encodeURIComponent(r.symbol)}`} className="group inline-flex flex-col">
                          <span className="flex items-center gap-1.5">
                            <span className="sym group-hover:text-accent">{r.symbol}</span>
                            {r.is_demo && <DemoDot />}
                          </span>
                          <span className="mt-0.5 text-[11px] text-muted">{r.name}</span>
                        </Link>
                      </td>
                      <td className="text-[11.5px] text-muted">{r.region || "—"}</td>
                      <td className="num r text-[12.5px] text-ink">{fmtPrice(r.price, r.unit, r.asset_class)}</td>
                      <td className="r">
                        <Delta value={r.change_pct} className="text-[12px]" />
                      </td>
                      <td className="r">
                        <Delta value={r.returns?.["1w"]} className="text-[12px]" />
                      </td>
                      <td className="r">
                        <Delta value={r.returns?.["1m"]} className="text-[12px]" />
                      </td>
                      <td className="r">
                        <Delta value={r.returns?.["3m"]} className="text-[12px]" />
                      </td>
                      <td className="r">
                        <Delta value={r.returns?.["6m"]} className="text-[12px]" />
                      </td>
                      <td className="r">
                        <Delta value={r.returns?.["1y"]} className="text-[12px] font-medium" />
                      </td>
                      <td className="r">
                        <div className="flex justify-end">
                          <AreaSpark data={r.sparkline} width={110} height={34} showDot />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-muted/85">
              Returns are computed from daily candles returned by the market data layer; demo instruments use simulated candles and are marked. Not a forecast or recommendation.
            </p>
          </SectionBody>

          {/* ── 05 FX & currencies ─────────────────────────────────────── */}
          <SectionBody>
            <div id="fx" className="ed-section !scroll-mt-0">
              <SectionHead
                index="05"
                kicker="FX & currencies"
                title="Major pairs and currency strength"
                description="Spot exchange rates for the tracked majors, plus a simple strength gauge: each currency's average move against the pairs it trades in."
                action={<SectionLink href="/terminal?symbol=EURUSD">Open EUR/USD chart</SectionLink>}
              />
            </div>
            <div className="grid gap-x-10 gap-y-8 lg:grid-cols-12">
              <div className="min-w-0 lg:col-span-7">
                <p className="kicker mb-2">Major currency pairs</p>
                <div className="overflow-x-auto">
                  <table className="ed-table min-w-[480px]">
                    <thead>
                      <tr>
                        <th>Pair</th>
                        <th className="r">Last</th>
                        <th className="r">1D</th>
                        <th className="r">Recent trend</th>
                      </tr>
                    </thead>
                    <tbody>
                      {fxRows.length === 0 && <TableSkeleton cols={4} rows={6} />}
                      {fxRows.map((q) => (
                        <tr key={q.symbol} className="cursor-pointer" onClick={onRowKey(`/terminal?symbol=${encodeURIComponent(q.symbol)}`)}>
                          <td>
                            <Link href={`/terminal?symbol=${encodeURIComponent(q.symbol)}`} className="group inline-flex items-center gap-2">
                              <span className="sym group-hover:text-accent">{q.symbol}</span>
                              {q.is_demo && <DemoDot />}
                              <span className="text-[11.5px] text-muted">{q.name}</span>
                            </Link>
                          </td>
                          <td className="num r text-[12.5px] text-ink">{fmtPrice(q.price, q.unit, "forex")}</td>
                          <td className="r">
                            <Delta value={q.change_pct} className="text-[12px]" />
                          </td>
                          <td className="r">
                            <div className="flex justify-end">
                              <AreaSpark data={q.sparkline} width={84} height={26} />
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="min-w-0 lg:col-span-5">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="kicker">Currency strength · today</p>
                  <span className="text-[10.5px] text-muted">Average move vs tracked pairs</span>
                </div>
                {strengthRows.length === 0 && fxStrength.loading && <RailRowSkeleton count={6} />}
                {fxStrength.error && !fxStrength.data && <BlockNote tone="warn">Currency strength is unavailable: {fxStrength.error}</BlockNote>}
                {strengthRows.map((r) => {
                  const pos = r.avg_change_pct >= 0;
                  const width = Math.max(3, (Math.abs(r.avg_change_pct) / strengthMax) * 50);
                  return (
                    <div key={r.currency} className="flex items-center gap-3 border-b border-line/45 py-2 last:border-0" title={`${r.name}: average move across ${r.pairs} tracked pair${r.pairs === 1 ? "" : "s"}`}>
                      <span className="w-11 shrink-0 font-mono text-[11.5px] font-semibold tracking-wide text-ink">{r.currency}</span>
                      <span className="hidden w-[124px] shrink-0 truncate text-[11.5px] text-muted sm:block">{r.name}</span>
                      <div className="relative h-1.5 min-w-0 flex-1 rounded-full bg-surface-2">
                        <span className="absolute inset-y-0 left-1/2 w-px bg-line" />
                        <span className={cn("absolute inset-y-0 rounded-full transition-all duration-500", pos ? "left-1/2 bg-up/80" : "right-1/2 bg-down/80")} style={{ width: `${width}%` }} />
                      </div>
                      <Delta value={r.avg_change_pct} className="w-[58px] shrink-0 text-right text-[12px] font-medium" />
                    </div>
                  );
                })}
                {fxStrength.data?.note && <p className="mt-2 text-[10.5px] leading-relaxed text-muted/85">{fxStrength.data.note} Amber dots mark demo quotes.</p>}
              </div>
            </div>
          </SectionBody>

          {/* ── 06 Rates & bonds ───────────────────────────────────────── */}
          <section id="rates" className="!scroll-mt-0">
            <SectionHead
              index="06"
              kicker="Rates & bonds"
              title="Yields, the curve and policy rates"
              description="Government bond yields from the tracked universe, the US 2Y–10Y–30Y curve, and the policy and inflation readings beside them."
              action={<SectionLink href="/research?q=Central%20banks%3A%20what%20are%20the%20major%20central%20banks%20doing%3F">Ask the rates desk</SectionLink>}
            />
            <div>
              <div className="grid gap-x-10 gap-y-8 lg:grid-cols-12">
                <div className="min-w-0 lg:col-span-7">
                  <p className="kicker mb-2">Government bond yields</p>
                  <div className="overflow-x-auto">
                    <table className="ed-table min-w-[460px]">
                      <thead>
                        <tr>
                          <th>Bond</th>
                          <th>Region</th>
                          <th className="r">Yield</th>
                          <th className="r">1D</th>
                        </tr>
                      </thead>
                      <tbody>
                        {BOND_KEYS.map((sym) => {
                          const q = quotes[sym];
                          if (!q) {
                            return (
                              <tr key={sym}>
                                <td colSpan={4}>
                                  <Sk className="h-3.5 w-3/4" />
                                </td>
                              </tr>
                            );
                          }
                          return (
                            <tr key={sym} className="cursor-pointer" onClick={onRowKey(`/terminal?symbol=${encodeURIComponent(sym)}`)}>
                              <td>
                                <Link href={`/terminal?symbol=${encodeURIComponent(sym)}`} className="group inline-flex flex-col">
                                  <span className="flex items-center gap-1.5">
                                    <span className="sym group-hover:text-accent">{sym}</span>
                                    {q.is_demo && <DemoDot />}
                                  </span>
                                  <span className="mt-0.5 text-[11px] text-muted">{q.name}</span>
                                </Link>
                              </td>
                              <td className="text-[11.5px] text-muted">{q.region || "—"}</td>
                              <td className="num r text-[12.5px] text-ink">{fmtPrice(q.price, q.unit, "bond")}</td>
                              <td className="r">
                                <Delta value={q.change_pct} className="text-[12px]" />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {curvePoints.length >= 2 && (
                    <div className="mt-6 border-t border-line/60 pt-4">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="kicker">US Treasury yield curve</p>
                        <span className="text-[10.5px] text-muted">2Y · 10Y · 30Y from tracked yields</span>
                      </div>
                      <YieldCurve points={curvePoints} />
                      <p className="mt-1 text-[10.5px] leading-relaxed text-muted/85">
                        Built only from the tracked US 2-year, 10-year and 30-year yields — not a full curve. Demo values are simulated.
                      </p>
                    </div>
                  )}
                </div>

                <div className="min-w-0 lg:col-span-5">
                  <p className="kicker mb-2">Policy rates & inflation</p>
                  <div className="overflow-x-auto">
                    <table className="ed-table min-w-[380px]">
                      <thead>
                        <tr>
                          <th>Indicator</th>
                          <th>Region</th>
                          <th className="r">Latest</th>
                          <th className="r">1D</th>
                        </tr>
                      </thead>
                      <tbody>
                        {policyRows.length === 0 && <TableSkeleton cols={4} rows={6} />}
                        {policyRows.map((q) => (
                          <tr key={q.symbol}>
                            <td>
                              <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink">
                                {q.is_demo && <DemoDot />}
                                <span>{q.name}</span>
                              </span>
                            </td>
                            <td className="text-[11.5px] text-muted">{q.region || "—"}</td>
                            <td className="num r text-[12.5px] text-ink">{fmtPrice(q.price, q.unit, "macro")}</td>
                            <td className="r">
                              <Delta value={q.change_pct} className="text-[12px]" />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="mt-2 text-[10.5px] leading-relaxed text-muted/85">Policy rates and inflation readings are tracked macro series; some central-bank rates change infrequently. Not a forecast of future policy.</p>
                </div>
              </div>
            </div>
          </section>

          {/* ── 07 Commodities ─────────────────────────────────────────── */}
          <SectionBody>
            <div id="commodities" className="ed-section !scroll-mt-0">
              <SectionHead
                index="07"
                kicker="Commodities"
                title="Real assets"
                description="Precious metals, energy and grains. Daily moves and recent trends; amber dots mark simulated demo series."
                action={<SectionLink href="/discover">Commodity scanner</SectionLink>}
              />
            </div>
            <div className="grid gap-x-7 gap-y-7 sm:grid-cols-2 xl:grid-cols-4">
              {COMMODITY_FEATURES.map((sym) => {
                const q = quotes[sym];
                const p = otherMap[sym];
                const name = q?.name || p?.name || sym;
                const price = q?.price ?? p?.price ?? null;
                const chg = q?.change_pct ?? p?.change_pct ?? null;
                const isDemo = q?.is_demo ?? p?.is_demo ?? false;
                const spark = p?.sparkline || q?.sparkline || [];
                if (!q && !p) {
                  return (
                    <div key={sym} className="border-t border-line/80 pt-3">
                      <Sk className="h-3 w-20" />
                      <Sk className="mt-3 h-7 w-32" />
                      <Sk className="mt-4 h-16 w-full" />
                    </div>
                  );
                }
                return (
                  <Link key={sym} href={`/terminal?symbol=${encodeURIComponent(sym)}`} className="group block border-t border-line/80 pt-3 transition-colors hover:border-accent/50">
                    <div className="flex items-center justify-between gap-2">
                      <p className="kicker truncate group-hover:text-accent">{name}</p>
                      <span className="font-mono text-[10.5px] text-muted">{sym}</span>
                    </div>
                    <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                      <span className="num text-[1.6rem] font-medium leading-none tracking-tight text-ink">{price === null ? "—" : fmtPrice(price, q?.unit, "commodity")}</span>
                      <Delta value={chg} className="text-[12px]" />
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-[10.5px] text-muted">
                      {isDemo ? (
                        <>
                          <DemoDot /> <span>Demo data</span>
                        </>
                      ) : (
                        <span>{q?.source_label || p?.source_label || "Delayed quote"}</span>
                      )}
                    </div>
                    <AreaSpark data={spark} width={240} height={64} className="mt-3 h-16 w-full" showDot />
                  </Link>
                );
              })}
            </div>

            <div className="mt-8">
              <p className="kicker mb-2">Also moving</p>
              <div className="overflow-x-auto">
                <table className="ed-table min-w-[560px]">
                  <thead>
                    <tr>
                      <th>Commodity</th>
                      <th className="r">Last</th>
                      <th className="r">1D</th>
                      <th className="r">1W</th>
                      <th className="r">Recent trend</th>
                    </tr>
                  </thead>
                  <tbody>
                    {COMMODITY_MORE.map((sym) => {
                      const q = quotes[sym];
                      const p = otherMap[sym];
                      const name = q?.name || p?.name || sym;
                      const price = q?.price ?? p?.price ?? null;
                      const chg = q?.change_pct ?? p?.change_pct ?? null;
                      const isDemo = q?.is_demo ?? p?.is_demo ?? false;
                      const spark = p?.sparkline || q?.sparkline || [];
                      if (!q && !p) {
                        return (
                          <tr key={sym}>
                            <td colSpan={5}>
                              <Sk className="h-3.5 w-1/2" />
                            </td>
                          </tr>
                        );
                      }
                      return (
                        <tr key={sym} className="cursor-pointer" onClick={onRowKey(`/terminal?symbol=${encodeURIComponent(sym)}`)}>
                          <td>
                            <Link href={`/terminal?symbol=${encodeURIComponent(sym)}`} className="group inline-flex items-center gap-2">
                              <span className="sym group-hover:text-accent">{sym}</span>
                              {isDemo && <DemoDot />}
                              <span className="text-[11.5px] text-muted">{name}</span>
                            </Link>
                          </td>
                          <td className="num r text-[12.5px] text-ink">{price === null ? "—" : fmtPrice(price, q?.unit, "commodity")}</td>
                          <td className="r">
                            <Delta value={chg} className="text-[12px]" />
                          </td>
                          <td className="r">
                            <Delta value={p?.returns?.["1w"]} className="text-[12px]" />
                          </td>
                          <td className="r">
                            <div className="flex justify-end">
                              <AreaSpark data={spark} width={84} height={26} />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </SectionBody>

          {/* ── 08 Companies + sectors ─────────────────────────────────── */}
          <SectionBody>
            <div id="companies" className="ed-section !scroll-mt-0">
              <SectionHead
                index="08"
                kicker="Companies"
                title="Large caps at a glance"
                description="Tracked companies sorted by market capitalisation, with recent performance and liquidity. Open any row for its chart and fundamentals."
                action={
                  <>
                    <label className="flex items-center gap-2 text-[11.5px] text-muted">
                      <span className="hidden sm:inline">Sort</span>
                      <select className="select w-auto py-1 text-[12px]" value={companySort} onChange={(e) => setCompanySort(e.target.value as typeof companySort)} aria-label="Sort companies">
                        <option value="market_cap">Market cap</option>
                        <option value="change_pct">Daily move</option>
                        <option value="symbol">Name</option>
                      </select>
                    </label>
                    <SectionLink href="/discover">Open the scanner</SectionLink>
                  </>
                }
              />
            </div>
            <div className="overflow-x-auto">
              <table className="ed-table min-w-[840px]">
                <thead>
                  <tr>
                    <th>Company</th>
                    <th>Sector</th>
                    <th className="r">Price</th>
                    <th className="r">1D</th>
                    <th className="r">1W</th>
                    <th className="r">3M</th>
                    <th className="r">Market cap</th>
                    <th className="r">Volume</th>
                  </tr>
                </thead>
                <tbody>
                  {companyRows.length === 0 && loading && <TableSkeleton cols={8} rows={7} />}
                  {companyRows.length === 0 && !loading && (
                    <tr>
                      <td colSpan={8}>
                        <BlockNote>No company quotes are available right now.</BlockNote>
                      </td>
                    </tr>
                  )}
                  {companyRows.map(({ q, p }) => (
                    <tr key={q.symbol} className="cursor-pointer" onClick={onRowKey(`/terminal?symbol=${encodeURIComponent(q.symbol)}`)}>
                      <td>
                        <Link href={`/terminal?symbol=${encodeURIComponent(q.symbol)}`} className="group inline-flex flex-col">
                          <span className="flex items-center gap-1.5">
                            <span className="sym group-hover:text-accent">{q.symbol}</span>
                            {q.is_demo && <DemoDot />}
                          </span>
                          <span className="mt-0.5 text-[11px] text-muted">{q.name}</span>
                        </Link>
                      </td>
                      <td className="text-[11.5px] text-muted">{q.sector || "—"}</td>
                      <td className="num r text-[12.5px] text-ink">{fmtPrice(q.price, q.unit, "equity")}</td>
                      <td className="r">
                        <Delta value={q.change_pct} className="text-[12px]" />
                      </td>
                      <td className="r">
                        <Delta value={p?.returns?.["1w"]} className="text-[12px]" />
                      </td>
                      <td className="r">
                        <Delta value={p?.returns?.["3m"]} className="text-[12px]" />
                      </td>
                      <td className="num r text-[12px] text-muted">{fmtCompact(q.market_cap, "$")}</td>
                      <td className="num r text-[12px] text-muted">{fmtVolume(q.volume)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-muted/85">
              Showing 14 of {groups.equity?.length || 0} tracked companies, sorted by {companySort === "market_cap" ? "market capitalisation" : companySort === "change_pct" ? "daily move" : "name"}. Some tracked companies are simulated demo instruments; weekly and quarterly returns are computed from daily candles.
            </p>

            <div id="sectors" className="ed-section mt-10">
              <div className="mb-3 flex flex-wrap items-end justify-between gap-2 border-t border-line/70 pt-4">
                <div>
                  <p className="kicker mb-1">Sectors</p>
                  <h3 className="font-display text-[1.25rem] leading-tight tracking-[-0.015em] text-ink">Sector performance</h3>
                </div>
                <span className="text-[11px] text-muted">Equal-weighted average daily change of tracked equities</span>
              </div>
              {sectors.length === 0 ? (
                <BlockNote>Sector data is unavailable.</BlockNote>
              ) : (
                <div className="grid gap-x-10 gap-y-2.5 sm:grid-cols-2">
                  {sectors.map((s) => {
                    const width = Math.max(3, (Math.abs(s.change_pct) / maxSectorAbs) * 100);
                    const positive = s.change_pct >= 0;
                    return (
                      <div key={s.sector} className="grid grid-cols-[140px_1fr_64px] items-center gap-3 sm:grid-cols-[150px_1fr_64px]">
                        <span className="truncate text-[12px] text-ink" title={`${s.sector} · ${s.count} tracked equities`}>
                          {s.sector}
                          <span className="ml-1.5 text-[10px] text-muted">{s.count}</span>
                        </span>
                        <div className="relative h-1.5 overflow-hidden rounded-full bg-surface-2">
                          <span className={cn("absolute inset-y-0 rounded-full", positive ? "left-0 bg-up/75" : "right-0 bg-down/75")} style={{ width: `${width}%` }} />
                        </div>
                        <Delta value={s.change_pct} className="text-right text-[11.5px]" />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </SectionBody>

          {/* ── 09 Crypto ──────────────────────────────────────────────── */}
          <SectionBody>
            <div id="crypto" className="ed-section !scroll-mt-0">
              <SectionHead
                index="09"
                kicker="Crypto"
                title="Digital assets"
                description="Major cryptocurrencies with price, daily move, market capitalisation, trading volume and recent trend. Crypto quotes are live from CoinGecko when reachable; otherwise they fall back to labelled demo data."
                action={<SectionLink href="/overview">Crypto global stats</SectionLink>}
              />
            </div>
            <div className="grid gap-x-10 gap-y-8 lg:grid-cols-12">
              <div className="min-w-0 lg:col-span-8">
                <div className="overflow-x-auto">
                  <table className="ed-table min-w-[660px]">
                    <thead>
                      <tr>
                        <th>Asset</th>
                        <th className="r">Price</th>
                        <th className="r">1D</th>
                        <th className="r">Market cap</th>
                        <th className="r">24h volume</th>
                        <th className="r">40-day trend</th>
                      </tr>
                    </thead>
                    <tbody>
                      {cryptoRows.length === 0 && <TableSkeleton cols={6} rows={6} />}
                      {cryptoRows.map((q) => {
                        const p = otherMap[q.symbol];
                        return (
                          <tr key={q.symbol} className="cursor-pointer" onClick={onRowKey(`/terminal?symbol=${encodeURIComponent(q.symbol)}`)}>
                            <td>
                              <Link href={`/terminal?symbol=${encodeURIComponent(q.symbol)}`} className="group inline-flex flex-col">
                                <span className="flex items-center gap-1.5">
                                  <span className="sym group-hover:text-accent">{q.symbol}</span>
                                  {q.is_demo ? <DemoDot /> : q.source_label && <span className="h-1.5 w-1.5 rounded-full bg-up/70" title={`Live/delayed · ${q.source_label}`} />}
                                </span>
                                <span className="mt-0.5 text-[11px] text-muted">{q.name}</span>
                              </Link>
                            </td>
                            <td className="num r text-[12.5px] text-ink">{fmtPrice(q.price, q.unit, "crypto")}</td>
                            <td className="r">
                              <Delta value={q.change_pct} className="text-[12px]" />
                            </td>
                            <td className="num r text-[12px] text-muted">{fmtCompact(q.market_cap, "$")}</td>
                            <td className="num r text-[12px] text-muted">{fmtVolume(q.volume)}</td>
                            <td className="r">
                              <div className="flex justify-end">
                                <AreaSpark data={p?.sparkline || q.sparkline} width={96} height={28} showDot />
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
                  <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-up/70" /> Live or delayed provider quote</span>
                  <span className="flex items-center gap-1.5"><DemoDot /> Simulated demo data</span>
                  <span>Market cap and volume come from the quote provider.</span>
                </div>
              </div>

              <div className="min-w-0 lg:col-span-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="kicker">Crypto market</p>
                  {cg.available ? cg.is_demo ? <Badge tone="demo">Demo data</Badge> : <Badge tone="neutral">{cg.source_label || cg.source || "CoinGecko"}</Badge> : <Badge tone="neutral">Unavailable</Badge>}
                </div>
                {cg.available ? (
                  <>
                    <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-4">
                      <div>
                        <p className="kicker">Total market cap</p>
                        <p className="num mt-1 text-[1.35rem] font-medium leading-none text-ink">{fmtCompact(cg.total_market_cap_usd)}</p>
                        {cg.market_cap_change_24h_pct !== undefined && cg.market_cap_change_24h_pct !== null && (
                          <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-muted">
                            <Delta value={Number(cg.market_cap_change_24h_pct)} className="text-[11.5px]" /> <span>/ 24h</span>
                          </p>
                        )}
                      </div>
                      <div>
                        <p className="kicker">24h volume</p>
                        <p className="num mt-1 text-[1.35rem] font-medium leading-none text-ink">{fmtCompact(cg.total_volume_usd)}</p>
                      </div>
                      <div>
                        <p className="kicker">BTC dominance</p>
                        <p className="num mt-1 text-[1.35rem] font-medium leading-none text-ink">{cg.btc_dominance != null ? `${Number(cg.btc_dominance).toFixed(1)}%` : "—"}</p>
                      </div>
                      <div>
                        <p className="kicker">ETH dominance</p>
                        <p className="num mt-1 text-[1.35rem] font-medium leading-none text-ink">{cg.eth_dominance != null ? `${Number(cg.eth_dominance).toFixed(1)}%` : "—"}</p>
                      </div>
                    </div>
                    <p className="mt-3 text-[11px] leading-relaxed text-muted">
                      {cg.is_demo ? "Simulated demo aggregates — not live market data." : "Aggregated crypto market statistics from the public CoinGecko endpoint."}
                      {cg.as_of ? ` As of ${fmtDate(cg.as_of, { withTime: true, timeZone: tz })}.` : ""}
                    </p>
                  </>
                ) : (
                  <BlockNote>{cg.note || "Global crypto statistics are unavailable right now. Individual crypto quotes fall back to labelled demo data where required."}</BlockNote>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  <button type="button" className="btn btn-sm" onClick={() => goTo("pulse")}>
                    Open crypto heatmap
                  </button>
                  <Link href="/playlists" className="btn btn-sm">
                    Crypto playlists
                  </Link>
                </div>
              </div>
            </div>
          </SectionBody>

          {/* ── 10 Market Pulse heatmap ────────────────────────────────── */}
          <SectionBody>
            <div id="pulse" className="ed-section !scroll-mt-0">
              <SectionHead
                index="10"
                kicker="Market pulse"
                title="The market, in one view"
                description="Every tracked instrument as a tile, coloured by daily change. Filter by asset class, sector or region, and sort by move, volume or volatility. Click a tile to open its chart; right-click for more actions."
                action={<SectionLink href="/discover">Full scanner</SectionLink>}
              />
              <MarketHeatmapPanel />
            </div>
          </SectionBody>

          {/* ── 11 Latest from the desk ────────────────────────────────── */}
          <SectionBody>
            <SectionHead index="11" kicker="Latest from the desk" title="Research, headlines & events" action={<SectionLink href="/research">All research</SectionLink>} />
            <div className="grid gap-x-10 gap-y-8 lg:grid-cols-12">
              {/* Research */}
              <div className="min-w-0 lg:col-span-5">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <p className="kicker">AI research</p>
                  <SectionLink href="/research#ai">Start a brief</SectionLink>
                </div>
                {research.loading && !research.data && <RailRowSkeleton count={3} />}
                {research.data && reports.length === 0 && (
                  <div className="border-t border-line/60 py-4">
                    <p className="text-[12.5px] leading-relaxed text-muted">No saved reports yet. Ask the multi-agent desk a question and the report will appear here and in the library.</p>
                    <Link href="/research#ai" className="btn btn-sm mt-3">
                      Open the research desk <ArrowRight size={12} />
                    </Link>
                  </div>
                )}
                {reports.map((r) => (
                  <Link key={r.id} href={`/research?id=${r.id}`} className="group block border-b border-line/55 py-3 last:border-0">
                    <p className="font-display text-[1.05rem] font-medium leading-snug tracking-[-0.01em] text-ink group-hover:text-accent">{r.title}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
                      {r.created_at && <span>{relativeTime(r.created_at)}</span>}
                      {r.symbols?.length > 0 && (
                        <>
                          <span>·</span>
                          <span className="font-mono text-[10.5px]">{r.symbols.slice(0, 4).join(" · ")}</span>
                        </>
                      )}
                      {r.confidence && (
                        <>
                          <span>·</span>
                          <span className="capitalize">{r.confidence} confidence</span>
                        </>
                      )}
                    </p>
                  </Link>
                ))}
              </div>

              {/* Headlines */}
              <div className="min-w-0 lg:col-span-4">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <p className="kicker">Headlines</p>
                  <SectionLink href="/news">All news</SectionLink>
                </div>
                {news.loading && !news.data && <RailRowSkeleton count={4} />}
                {news.data && headlines.length === 0 && <BlockNote>No headlines are available right now.</BlockNote>}
                {headlines.map((n) => {
                  const external = /^https?:\/\//i.test(n.url || "");
                  const inner = (
                    <>
                      <p className="flex items-start gap-1.5 text-[12.5px] font-medium leading-snug text-ink group-hover:text-accent">
                        {n.is_demo && <DemoDot className="mt-1.5" title="Demo wire item" />}
                        <span className="line-clamp-2">{n.title}</span>
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px] text-muted">
                        <span>{n.source}</span>
                        <span>·</span>
                        <span>{relativeTime(n.published_at)}</span>
                        {n.is_demo && <Badge tone="demo" className="px-1.5 py-0 text-[9.5px]">Demo</Badge>}
                      </p>
                    </>
                  );
                  return external ? (
                    <a key={n.id} href={n.url} target="_blank" rel="noopener noreferrer" className="group block border-b border-line/55 py-3 last:border-0">
                      {inner}
                    </a>
                  ) : (
                    <Link key={n.id} href="/news" className="group block border-b border-line/55 py-3 last:border-0">
                      {inner}
                    </Link>
                  );
                })}
                {news.data?.source_meta?.note && <p className="mt-2 text-[10.5px] leading-relaxed text-muted/85">{news.data.source_meta.note}</p>}
              </div>

              {/* Events */}
              <div className="min-w-0 lg:col-span-3">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <p className="kicker">Next releases</p>
                  <SectionLink href="/calendar">Calendar</SectionLink>
                </div>
                {calendar.loading && !calendar.data && <RailRowSkeleton count={3} />}
                {calendar.data && upcomingEvents.length === 0 && <BlockNote>No releases scheduled in the next ten days.</BlockNote>}
                {upcomingEvents.slice(0, 3).map((e) => (
                  <Link key={e.id} href="/calendar" className="group block border-b border-line/55 py-3 last:border-0">
                    <p className="flex items-center gap-2 text-[10.5px] uppercase tracking-[0.12em] text-muted">
                      <span>{fmtDate(e.date, { timeZone: tz })}</span>
                      <span>·</span>
                      <span>{fmtTime(e.date, tz)}</span>
                      {e.is_demo && <DemoDot title="Demo calendar item" />}
                    </p>
                    <p className="mt-1 text-[12.5px] font-medium leading-snug text-ink group-hover:text-accent">{e.title}</p>
                    <p className="mt-1 flex items-center gap-2 text-[10.5px] text-muted">
                      <span>{e.country}</span>
                      <Badge tone={IMPORTANCE_TONE[e.importance] || "neutral"} className="px-1.5 py-0 text-[9.5px] capitalize">
                        {e.importance}
                      </Badge>
                    </p>
                  </Link>
                ))}
              </div>
            </div>
          </SectionBody>

          {/* ── Data notes ─────────────────────────────────────────────── */}
          {data.data_status.demo_assets > 0 && (
            <div className="flex flex-col gap-3 border-t border-line/70 pt-4 sm:flex-row sm:items-center sm:justify-between">
              <DemoNotice className="max-w-3xl">
                {data.data_status.demo_assets} of {data.data_status.total_assets} instruments on this page are simulated demo data. They are marked with an amber dot wherever they appear. {data.data_status.note} Connect provider keys in Settings to replace demo series with live or delayed feeds.
              </DemoNotice>
              <div className="flex shrink-0 flex-wrap gap-2">
                <Link href="/map" className="btn btn-sm">
                  <Globe2 size={13} /> Global map
                </Link>
                <Link href="/settings#providers" className="btn btn-sm">
                  Data providers
                </Link>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ── Label helpers ───────────────────────────────────────────────────────── */

function shortCcyName(name: string): string {
  if (!name) return "";
  const parts = name.split(" / ");
  return parts.length === 2 ? `${shortCcy(parts[0])}/${shortCcy(parts[1])}` : name;
}

function shortCcy(name: string): string {
  const map: Record<string, string> = { "Euro": "EUR", "US Dollar": "USD", "British Pound": "GBP", "Japanese Yen": "JPY", "Swiss Franc": "CHF", "Australian Dollar": "AUD", "Canadian Dollar": "CAD", "New Zealand Dollar": "NZD", "Offshore Yuan": "CNH" };
  return map[name.trim()] || name.trim();
}

function shortBondName(name: string): string {
  if (!name) return "";
  return name
    .replace("US 2-Year Treasury Yield", "US 2Y yield")
    .replace("US 10-Year Treasury Yield", "US 10Y yield")
    .replace("US 30-Year Treasury Yield", "US 30Y yield")
    .replace("Germany 10-Year Bund Yield", "Germany 10Y Bund")
    .replace("UK 10-Year Gilt Yield", "UK 10Y gilt")
    .replace("Japan 10-Year JGB Yield", "Japan 10Y JGB");
}
