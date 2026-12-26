"use client";

/**
 * Reusable Lounge dashboard panels:
 *  - MarketHeatmapPanel   : interactive, filterable global heatmap (real /api/market/scan rows)
 *  - RecentlyViewedPanel  : history list driven by prefs.recent (no fetching)
 *  - RecommendedPanel     : explainable, rule-based recommendations (/api/ai/recommendations)
 *
 * Every number shown comes from the backend response. Demo instruments keep their
 * amber marker and tooltip. Nothing here is investment advice.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CandlestickChart,
  Clock,
  Copy,
  FileText,
  Info,
  ListMusic,
  Newspaper,
  NotebookPen,
  RefreshCw,
  RotateCcw,
  Sparkles,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useToast } from "@/lib/toast";
import { cn, fmtDate, fmtPrice, fmtPct, fmtVolume, relativeTime } from "@/lib/format";
import { ErrorState, Spinner } from "@/components/ui";

/* ── Shared panel chrome (matches the Lounge widgets) ──────────────── */

function Panel({ children, className = "", id }: { children: React.ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={cn("card flex h-full flex-col p-5 md:p-6", className)}>
      {children}
    </section>
  );
}

function PanelHead({ kicker, title, action, subtitle }: { kicker: string; title: string; action?: React.ReactNode; subtitle?: string }) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="kicker mb-1">{kicker}</p>
        <h2 className="font-display text-[1.35rem] leading-tight tracking-[-0.01em] text-ink">{title}</h2>
        {subtitle && <p className="mt-1 text-[12px] leading-relaxed text-muted">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════
   1. Market Heatmap
   ══════════════════════════════════════════════════════════════════════ */

interface HeatMetrics {
  volatility_pct?: number | null;
  rel_volume?: number | null;
  rsi14?: number | null;
  trend?: string | null;
}

interface HeatRow {
  symbol: string;
  name: string;
  asset_class: string;
  exchange?: string;
  currency?: string;
  price: number | null;
  change_pct: number | null;
  volume?: number | null;
  market_cap?: number | null;
  sector?: string | null;
  country?: string | null;
  region?: string | null;
  unit?: string | null;
  is_demo?: boolean;
  source_label?: string;
  freshness_label?: string;
  metrics?: HeatMetrics | null;
}

interface HeatResponse {
  as_of?: string;
  results?: HeatRow[];
  total_scanned?: number;
  count?: number;
  data_status?: { live_assets?: number; demo_assets?: number; note?: string };
}

type ClassFilter = string; // "all" | asset class key
type PerfFilter = "all" | "up" | "down";
type SortKey = "change" | "volume" | "volatility" | "rel_volume";

const CLASS_LABELS: Record<string, string> = {
  equity: "Equities",
  crypto: "Crypto",
  forex: "Forex",
  commodity: "Commodities",
  index: "Indices",
  bond: "Bonds",
  macro: "Macro",
};

const CLASS_ORDER = ["equity", "crypto", "forex", "commodity", "index", "bond", "macro"];

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "change", label: "Sort: daily move" },
  { value: "volume", label: "Sort: volume" },
  { value: "volatility", label: "Sort: volatility" },
  { value: "rel_volume", label: "Sort: relative volume" },
];

function numOr(v: number | null | undefined, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function regionOf(row: HeatRow): string {
  const r = (row.region || row.country || "").trim();
  return r;
}

function sectorOf(row: HeatRow): string {
  return (row.sector || "").trim();
}

interface TileMenuState {
  x: number;
  y: number;
  row: HeatRow;
}

export function MarketHeatmapPanel() {
  const router = useRouter();
  const toast = useToast();
  const menuRef = useRef<HTMLDivElement | null>(null);

  const [data, setData] = useState<HeatResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const [klass, setKlass] = useState<ClassFilter>("all");
  const [sector, setSector] = useState<string>("all");
  const [region, setRegion] = useState<string>("all");
  const [perf, setPerf] = useState<PerfFilter>("all");
  const [sort, setSort] = useState<SortKey>("change");
  const [menu, setMenu] = useState<TileMenuState | null>(null);

  /* Load once on mount; manual refresh keeps the previous snapshot visible. */
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    api<HeatResponse>("/api/market/scan", {
      method: "POST",
      body: { limit: 100 },
      signal: controller.signal,
      timeoutMs: 120000,
    })
      .then((res) => {
        if (!controller.signal.aborted) setData(res);
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string } | null;
        if (controller.signal.aborted || e?.name === "AbortError") return;
        setError(e?.message || "The heatmap could not be loaded.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [tick]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  const rows = useMemo<HeatRow[]>(() => (Array.isArray(data?.results) ? data!.results! : []), [data]);

  /* Options derived from the loaded rows. */
  const classOptions = useMemo(() => {
    const present = new Set(rows.map((r) => r.asset_class).filter(Boolean));
    return CLASS_ORDER.filter((c) => present.has(c)).concat(Array.from(present).filter((c) => !CLASS_ORDER.includes(c)).sort());
  }, [rows]);
  const sectorOptions = useMemo(
    () => Array.from(new Set(rows.map(sectorOf).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [rows],
  );
  const regionOptions = useMemo(
    () => Array.from(new Set(rows.map(regionOf).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [rows],
  );

  /* If a saved filter value vanishes after a refresh, fall back to "all". */
  const activeClass = klass !== "all" && classOptions.includes(klass) ? klass : "all";
  const activeSector = sector !== "all" && sectorOptions.includes(sector) ? sector : "all";
  const activeRegion = region !== "all" && regionOptions.includes(region) ? region : "all";

  const filterActive = activeClass !== "all" || activeSector !== "all" || activeRegion !== "all" || perf !== "all";

  const resetFilters = useCallback(() => {
    setKlass("all");
    setSector("all");
    setRegion("all");
    setPerf("all");
  }, []);

  const filtered = useMemo<HeatRow[]>(() => {
    let list = rows;
    if (activeClass !== "all") list = list.filter((r) => r.asset_class === activeClass);
    if (activeSector !== "all") list = list.filter((r) => sectorOf(r) === activeSector);
    if (activeRegion !== "all") list = list.filter((r) => regionOf(r) === activeRegion);
    if (perf === "up") list = list.filter((r) => typeof r.change_pct === "number" && r.change_pct > 0);
    if (perf === "down") list = list.filter((r) => typeof r.change_pct === "number" && r.change_pct < 0);

    const sorted = [...list];
    sorted.sort((a, b) => {
      switch (sort) {
        case "volume":
          return numOr(b.volume, -1) - numOr(a.volume, -1);
        case "volatility":
          return numOr(b.metrics?.volatility_pct, -1) - numOr(a.metrics?.volatility_pct, -1);
        case "rel_volume":
          return numOr(b.metrics?.rel_volume, -1) - numOr(a.metrics?.rel_volume, -1);
        case "change":
        default:
          return Math.abs(numOr(b.change_pct, 0)) - Math.abs(numOr(a.change_pct, 0));
      }
    });
    return sorted;
  }, [rows, activeClass, activeSector, activeRegion, perf, sort]);

  const maxAbs = useMemo(() => {
    let m = 0.5;
    for (const r of filtered) {
      const a = Math.abs(numOr(r.change_pct, 0));
      if (a > m) m = a;
    }
    return m;
  }, [filtered]);

  /* Context menu lifecycle. */
  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && menuRef.current.contains(e.target as Node)) return;
      setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(null);
    };
    const onDismiss = () => setMenu(null);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onDismiss, true);
    window.addEventListener("resize", onDismiss);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onDismiss, true);
      window.removeEventListener("resize", onDismiss);
    };
  }, [menu]);

  const openMenu = useCallback((e: React.MouseEvent, row: HeatRow) => {
    e.preventDefault();
    const menuWidth = 212;
    const menuHeight = 184;
    const x = Math.max(8, Math.min(e.clientX, window.innerWidth - menuWidth - 8));
    const y = Math.max(8, Math.min(e.clientY, window.innerHeight - menuHeight - 8));
    setMenu({ x, y, row });
  }, []);

  const copySymbol = useCallback(
    async (symbol: string) => {
      try {
        await navigator.clipboard.writeText(symbol);
        toast.success(`${symbol} copied to the clipboard.`);
      } catch {
        toast.error("Could not copy to the clipboard. Check your browser permissions.");
      }
    },
    [toast],
  );

  const openTerminal = useCallback((symbol: string) => router.push(`/terminal?symbol=${encodeURIComponent(symbol)}`), [router]);
  const openResearch = useCallback((symbol: string) => router.push(`/research?q=${encodeURIComponent(`Research brief: ${symbol}`)}`), [router]);

  const menuAction = (run: () => void) => {
    setMenu(null);
    run();
  };

  const secondaryFor = (row: HeatRow): string => {
    const price = fmtPrice(row.price, row.unit || undefined, row.asset_class);
    const vol = row.metrics?.volatility_pct;
    const rv = row.metrics?.rel_volume;
    switch (sort) {
      case "volume":
        return `Vol ${fmtVolume(row.volume)}`;
      case "volatility":
        return typeof vol === "number" ? `${vol.toFixed(1)}% volatility` : "Volatility n/a";
      case "rel_volume":
        return typeof rv === "number" ? `${rv.toFixed(2)}× rel. volume` : "Rel. volume n/a";
      case "change":
      default:
        return price;
    }
  };

  const asOfLabel = data?.as_of ? fmtDate(data.as_of, { withTime: true }) : "";
  const upCount = filtered.filter((r) => typeof r.change_pct === "number" && r.change_pct > 0).length;
  const downCount = filtered.filter((r) => typeof r.change_pct === "number" && r.change_pct < 0).length;

  return (
    <Panel id="pulse">
      <PanelHead
        kicker="Market Pulse"
        title="Global heatmap"
        subtitle="Every tracked instrument in one view. Filter, sort and click any tile to open its chart."
        action={
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={refresh}
              disabled={loading}
              aria-label="Refresh heatmap"
              title="Refresh heatmap"
            >
              {loading ? <Spinner size={13} /> : <RefreshCw size={13} />}
            </button>
            <Link href="/discover" className="btn btn-sm">
              Scanner <ArrowRight size={13} />
            </Link>
          </div>
        }
      />

      {/* Loading skeleton (first load only) */}
      {loading && !data && (
        <div aria-hidden="true">
          <div className="mb-4 flex flex-wrap gap-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="skeleton h-7 w-20 rounded-full" />
            ))}
          </div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-1.5">
            {Array.from({ length: 24 }).map((_, i) => (
              <div key={i} className="skeleton h-[72px] rounded-xl" />
            ))}
          </div>
          <p className="mt-3 text-[11.5px] text-muted">Loading market pulse… this scans every tracked instrument, so it can take a few seconds.</p>
        </div>
      )}

      {/* First-load error */}
      {error && !data && !loading && (
        <ErrorState message={`Market pulse unavailable: ${error}`} onRetry={refresh} className="py-8" />
      )}

      {data && (
        <div className="flex flex-1 flex-col">
          {/* Toolbar */}
          <div className="mb-3.5 flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by asset class">
              <button
                type="button"
                className={cn("chip transition-colors", activeClass === "all" && "chip-active")}
                aria-pressed={activeClass === "all"}
                onClick={() => setKlass("all")}
              >
                All
              </button>
              {classOptions.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={cn("chip transition-colors", activeClass === c && "chip-active")}
                  aria-pressed={activeClass === c}
                  onClick={() => setKlass(c)}
                >
                  {CLASS_LABELS[c] || c}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {sectorOptions.length > 0 && (
                <label className="sr-only" htmlFor="heat-sector">
                  Filter by sector
                </label>
              )}
              {sectorOptions.length > 0 && (
                <select
                  id="heat-sector"
                  className="select w-auto max-w-[190px] py-1.5 pr-7 text-[12px]"
                  value={activeSector}
                  onChange={(e) => setSector(e.target.value)}
                  title="Filter by sector"
                >
                  <option value="all">All sectors</option>
                  {sectorOptions.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              )}

              {regionOptions.length > 0 && (
                <select
                  className="select w-auto max-w-[180px] py-1.5 pr-7 text-[12px]"
                  value={activeRegion}
                  onChange={(e) => setRegion(e.target.value)}
                  aria-label="Filter by region"
                  title="Filter by region"
                >
                  <option value="all">All regions</option>
                  {regionOptions.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              )}

              <div className="flex items-center gap-0.5 rounded-lg border border-line bg-surface/60 p-0.5" role="group" aria-label="Filter by performance">
                {(
                  [
                    { value: "all", label: "All" },
                    { value: "up", label: "Gainers" },
                    { value: "down", label: "Losers" },
                  ] as { value: PerfFilter; label: string }[]
                ).map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    aria-pressed={perf === p.value}
                    onClick={() => setPerf(p.value)}
                    className={cn(
                      "rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                      perf === p.value ? "bg-surface-2 text-ink shadow-soft" : "text-muted hover:text-ink",
                    )}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <select
                className="select ml-auto w-auto max-w-[190px] py-1.5 pr-7 text-[12px]"
                value={sort}
                onChange={(e) => setSort(e.target.value as SortKey)}
                aria-label="Sort heatmap"
                title="Sort tiles"
              >
                {SORT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-muted">
              <span>
                <span className="num font-medium text-ink">{filtered.length}</span> of <span className="num">{rows.length}</span> instruments
                {filtered.length > 0 && (
                  <>
                    {" "}
                    · <span className="up">{upCount} up</span> · <span className="down">{downCount} down</span>
                  </>
                )}
                {filterActive && (
                  <button type="button" onClick={resetFilters} className="ml-2 inline-flex items-center gap-1 text-accent hover:underline">
                    <RotateCcw size={11} /> Reset filters
                  </button>
                )}
              </span>
              {asOfLabel && <span title={data.data_status?.note || undefined}>As of {asOfLabel}</span>}
            </div>
          </div>

          {error && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warn/35 bg-warn/[0.06] px-3 py-2 text-[11.5px] text-muted">
              <span>Showing the last loaded snapshot. Refresh failed: {error}</span>
              <button type="button" className="text-accent hover:underline" onClick={refresh}>
                Try again
              </button>
            </div>
          )}

          {filtered.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line px-5 py-10 text-center">
              <p className="font-display text-[17px] text-ink">No instruments match these filters</p>
              <p className="max-w-sm text-[12.5px] leading-relaxed text-muted">
                Try a wider asset class, sector or region, or reset the filters to see the full map.
              </p>
              <button type="button" className="btn btn-sm mt-1" onClick={resetFilters}>
                <RotateCcw size={12} /> Reset filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-1.5" role="list" aria-label="Market heatmap tiles">
              {filtered.map((row) => {
                const pct = typeof row.change_pct === "number" ? row.change_pct : null;
                const hasMove = pct !== null && pct !== 0;
                const t = Math.min(1, Math.abs(pct ?? 0) / maxAbs);
                const alpha = 0.07 + 0.23 * Math.sqrt(t);
                const barAlpha = 0.45 + 0.5 * t;
                const tone = pct !== null && pct > 0 ? "up" : pct !== null && pct < 0 ? "down" : "flat";
                const background = tone === "flat" ? "rgb(var(--surface-2) / 0.55)" : `rgb(var(--${tone}) / ${alpha.toFixed(3)})`;
                const barColor = tone === "flat" ? "rgb(var(--muted) / 0.35)" : `rgb(var(--${tone}) / ${barAlpha.toFixed(3)})`;
                const title = [
                  `${row.name} (${row.symbol})`,
                  [CLASS_LABELS[row.asset_class] || row.asset_class, sectorOf(row), regionOf(row)].filter(Boolean).join(" · "),
                  `${fmtPrice(row.price, row.unit || undefined, row.asset_class)} · ${pct === null ? "change n/a" : fmtPct(pct)}`,
                  row.is_demo ? "Demo data — simulated, not real market data." : `Source: ${row.source_label || row.freshness_label || "provider"}`,
                ].join("\n");

                return (
                  <button
                    key={row.symbol}
                    type="button"
                    role="listitem"
                    onClick={() => openTerminal(row.symbol)}
                    onContextMenu={(e) => openMenu(e, row)}
                    title={title}
                    aria-label={`${row.symbol}, ${pct === null ? "change unavailable" : `${fmtPct(pct)} today`}${row.is_demo ? ", demo data" : ""}. Open in terminal.`}
                    className="group relative flex min-h-[74px] flex-col justify-between overflow-hidden rounded-xl border border-line/60 px-2.5 pb-2 pt-2.5 text-left transition-[transform,border-color,box-shadow] duration-200 ease-calm hover:-translate-y-0.5 hover:border-ink/25 hover:shadow-soft focus-visible:outline-none"
                    style={{ backgroundColor: background }}
                  >
                    <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[3px]" style={{ backgroundColor: barColor }} />
                    <span className="flex items-start justify-between gap-1">
                      <span className="num truncate text-[12px] font-semibold leading-none tracking-tight text-ink">{row.symbol}</span>
                      {row.is_demo && <span className="mt-[3px] h-1.5 w-1.5 shrink-0 rounded-full bg-warn" title="Demo data" aria-hidden="true" />}
                    </span>
                    <span className="mt-1.5 block">
                      <span
                        className={cn(
                          "num block text-[13px] font-semibold leading-none",
                          tone === "up" ? "text-up" : tone === "down" ? "text-down" : "text-muted",
                        )}
                      >
                        {pct === null ? "—" : fmtPct(pct)}
                      </span>
                      <span className="num mt-1 block truncate text-[10.5px] leading-none text-muted" title={secondaryFor(row)}>
                        {secondaryFor(row)}
                      </span>
                    </span>
                    {!hasMove && <span className="sr-only">No change today</span>}
                  </button>
                );
              })}
            </div>
          )}

          {/* Legend + footer */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-3 text-[10.5px] text-muted">
            <span className="flex items-center gap-1.5" aria-hidden="true">
              <span className="h-2 w-2 rounded-sm bg-down/80" /> Down
              <span className="mx-0.5 h-2 w-4 rounded-sm bg-gradient-to-r from-down/70 via-muted/30 to-up/70" />
              Up <span className="h-2 w-2 rounded-sm bg-up/80" />
            </span>
            <span title={data.data_status?.note || undefined}>
              Factual snapshot of tracked instruments. Colour shows daily change; demo data is marked with an amber dot. Not investment advice.
            </span>
          </div>
        </div>
      )}

      {/* Right-click context menu (rendered in a portal so fixed positioning is viewport-accurate) */}
      {menu &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={`Actions for ${menu.row.symbol}`}
            className="glass fixed z-[130] w-[204px] rounded-xl p-1.5 shadow-glass"
            style={{ left: menu.x, top: menu.y }}
            onContextMenu={(e) => e.preventDefault()}
          >
            <p className="truncate px-2.5 pb-1.5 pt-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">
              {menu.row.symbol} · {CLASS_LABELS[menu.row.asset_class] || menu.row.asset_class}
            </p>
            <div className="my-1 border-t border-line/70" />
            {(
              [
                { label: "Open in Terminal", icon: CandlestickChart, run: () => openTerminal(menu.row.symbol) },
                { label: "Research this asset", icon: Sparkles, run: () => openResearch(menu.row.symbol) },
                {
                  label: "Add quick note",
                  icon: NotebookPen,
                  run: () =>
                    window.dispatchEvent(
                      new CustomEvent("avel:quick-note", {
                        detail: { entityType: "asset", entityId: menu.row.symbol, title: menu.row.name },
                      }),
                    ),
                },
                { label: "Copy symbol", icon: Copy, run: () => void copySymbol(menu.row.symbol) },
              ] as { label: string; icon: LucideIcon; run: () => void }[]
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[12.5px] text-ink transition-colors hover:bg-surface-2/70"
                  onClick={() => menuAction(item.run)}
                >
                  <Icon size={14} className="shrink-0 text-muted" />
                  {item.label}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </Panel>
  );
}

/* ══════════════════════════════════════════════════════════════════════
   2. Recently Viewed
   ══════════════════════════════════════════════════════════════════════ */

export interface RecentItem {
  id: string;
  type: string;
  label: string;
  sub?: string;
  href: string;
  ts: string;
}

const RECENT_ICONS: Record<string, LucideIcon> = {
  chart: CandlestickChart,
  research: Sparkles,
  strategy: TrendingUp,
  news: Newspaper,
  playlist: ListMusic,
  report: FileText,
};

function recentIcon(type: string): LucideIcon {
  return RECENT_ICONS[type] || Clock;
}

export function RecentlyViewedPanel({
  items,
  onClear,
  maxVisible = 8,
}: {
  items: RecentItem[];
  onClear?: () => void;
  maxVisible?: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const confirmTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (confirmTimer.current) window.clearTimeout(confirmTimer.current);
    };
  }, []);

  const list = Array.isArray(items) ? items : [];
  const visible = expanded ? list : list.slice(0, maxVisible);
  const hidden = Math.max(0, list.length - maxVisible);

  const handleClear = () => {
    if (!onClear) return;
    if (!confirming) {
      setConfirming(true);
      if (confirmTimer.current) window.clearTimeout(confirmTimer.current);
      confirmTimer.current = window.setTimeout(() => setConfirming(false), 4000);
      return;
    }
    if (confirmTimer.current) window.clearTimeout(confirmTimer.current);
    setConfirming(false);
    setExpanded(false);
    onClear();
  };

  return (
    <Panel>
      <PanelHead
        kicker="Recently Viewed"
        title="Your recent trail"
        action={
          list.length > 0 && onClear ? (
            <button
              type="button"
              className={cn("btn btn-sm", confirming ? "btn-danger" : "btn-ghost")}
              onClick={handleClear}
              title="Remove all recently viewed items"
            >
              {confirming ? "Confirm clear" : "Clear history"}
            </button>
          ) : undefined
        }
      />

      {list.length === 0 ? (
        <div className="flex flex-1 flex-col items-start justify-center gap-2 rounded-xl border border-dashed border-line p-5">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-surface-2/70 text-muted">
            <Clock size={15} />
          </span>
          <p className="font-display text-[17px] text-ink">Nothing here yet</p>
          <p className="text-[12.5px] leading-relaxed text-muted">Pages, charts and reports you open will appear here.</p>
        </div>
      ) : (
        <>
          <ul className="-mx-1.5 space-y-0.5">
            {visible.map((item) => {
              const Icon = recentIcon(item.type);
              return (
                <li key={item.id}>
                  <Link
                    href={item.href}
                    className="group flex items-center gap-3 rounded-xl px-1.5 py-2 transition-colors hover:bg-surface-2/55"
                  >
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line/70 bg-surface-2/60 text-muted transition-colors group-hover:border-accent/40 group-hover:text-accent">
                      <Icon size={14} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium leading-snug text-ink group-hover:text-accent">{item.label}</span>
                      {item.sub && <span className="mt-0.5 block truncate text-[11px] text-muted">{item.sub}</span>}
                    </span>
                    <span className="shrink-0 text-[10.5px] tabular-nums text-muted" title={item.ts ? new Date(item.ts).toLocaleString() : undefined}>
                      {relativeTime(item.ts)}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          {hidden > 0 && (
            <button type="button" className="btn btn-sm btn-ghost mt-3 self-start" onClick={() => setExpanded((v) => !v)}>
              {expanded ? "Show fewer" : `Show all (${list.length})`}
            </button>
          )}
        </>
      )}
    </Panel>
  );
}

/* ══════════════════════════════════════════════════════════════════════
   3. Recommended Research (explainable, rule-based)
   ══════════════════════════════════════════════════════════════════════ */

interface Recommendation {
  id: string;
  kind: string;
  title: string;
  reason: string;
  href: string;
  symbol?: string | null;
  tag?: string;
}

interface RecommendationsResponse {
  generated_at?: string;
  engine?: string;
  note?: string;
  items?: Recommendation[];
}

const REC_KINDS: Record<string, { icon: LucideIcon; label: string }> = {
  research: { icon: Sparkles, label: "Research" },
  asset: { icon: CandlestickChart, label: "Asset" },
  report: { icon: FileText, label: "Report" },
  playlist: { icon: ListMusic, label: "Playlist" },
};

function SmartLink({ href, className, children, title }: { href: string; className?: string; children: React.ReactNode; title?: string }) {
  if (/^https?:\/\//i.test(href)) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={className} title={title}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href || "/"} className={className} title={title}>
      {children}
    </Link>
  );
}

export function RecommendedPanel() {
  const { data, loading, error, refetch } = useApi<RecommendationsResponse>("/api/ai/recommendations", []);
  const items = Array.isArray(data?.items) ? data!.items! : [];
  const note = data?.note || "Recommendations are generated by transparent rules from your watchlists, playlists, portfolio and saved research. They are not investment advice.";

  return (
    <Panel>
      <PanelHead
        kicker="For you"
        title="Recommended research"
        action={
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={refetch}
            disabled={loading}
            aria-label="Refresh recommendations"
            title="Refresh recommendations"
          >
            {loading ? <Spinner size={13} /> : <RefreshCw size={13} />}
          </button>
        }
      />

      {loading && !data ? (
        <div className="space-y-2.5" aria-hidden="true">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="skeleton h-[62px] w-full rounded-xl" />
          ))}
        </div>
      ) : error && !data ? (
        <ErrorState message={`Recommendations unavailable: ${error}`} onRetry={refetch} className="py-6" />
      ) : items.length === 0 ? (
        <div className="flex flex-1 flex-col items-start justify-center gap-2 rounded-xl border border-dashed border-line p-5">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-surface-2/70 text-muted">
            <Sparkles size={15} />
          </span>
          <p className="font-display text-[17px] text-ink">No suggestions yet</p>
          <p className="text-[12.5px] leading-relaxed text-muted">
            Follow a playlist, add symbols to a watchlist or save a research report, and ideas connected to your interests will appear here.
          </p>
        </div>
      ) : (
        <ul className="space-y-2">
          {items.slice(0, 6).map((item) => {
            const meta = REC_KINDS[item.kind] || { icon: Sparkles, label: "Idea" };
            const Icon = meta.icon;
            return (
              <li key={item.id}>
                <SmartLink
                  href={item.href}
                  title={item.reason}
                  className="group block rounded-xl border border-line/70 bg-surface/50 px-3.5 py-3 transition-colors hover:border-accent/40 hover:bg-surface-2/35"
                >
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent">
                      <Icon size={14} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <span className="chip mb-1.5 inline-flex px-2 py-0.5 text-[10px]">{item.tag || meta.label}</span>
                      <p className="line-clamp-2 text-[13px] font-medium leading-snug text-ink group-hover:text-accent">{item.title}</p>
                      <p className="mt-1 text-[11.5px] leading-snug text-muted">
                        <span className="font-medium text-muted">Why this is here:</span> {item.reason || "Related to your watchlists, playlists or saved research."}
                      </p>
                    </div>
                  </div>
                </SmartLink>
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-3.5 flex items-start gap-1.5 border-t border-line/60 pt-3 text-[10.5px] leading-relaxed text-muted">
        <Info size={12} className="mt-0.5 shrink-0" />
        <p>
          {note}
          {data?.engine ? ` Engine: ${data.engine}.` : ""}
          {data?.generated_at ? ` Updated ${relativeTime(data.generated_at)}.` : ""}
        </p>
      </div>
    </Panel>
  );
}

export type { HeatRow, HeatResponse, Recommendation, RecommendationsResponse };
