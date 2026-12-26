"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Filter, RefreshCw, RotateCcw, ScanSearch, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { PageHeader, Card, Badge, PriceChange, Toggle, LoadingBlock, EmptyState, DemoNotice, Spinner } from "@/components/ui";
import { CLASS_LABELS, QuoteSourceBadge, SCAN_CLASSES, SessionStrip } from "@/components/discovery/shared";
import { cn, fmtDate, fmtPrice, relativeTime } from "@/lib/format";

interface ScanPreset {
  label: string;
  description: string;
  filters: Record<string, any>;
  unknown?: boolean;
}

type PresetsMap = Record<string, ScanPreset>;

interface ScanRow {
  symbol: string;
  name: string;
  asset_class: string;
  exchange: string;
  currency: string;
  price: number | null;
  change_pct: number | null;
  volume: number | null;
  market_cap: number | null;
  metrics: Record<string, any>;
  is_demo: boolean;
  source: string;
  source_label: string;
  freshness: string;
  freshness_label: string;
  data_note: string;
  reasons: string[];
  explanation: string;
}

interface ScanResponse {
  as_of: string;
  count: number;
  total_scanned: number;
  universe: number;
  results: ScanRow[];
  filters: Record<string, any>;
  sort: string;
  limit: number;
  preset: (ScanPreset & { name: string }) | null;
  disclaimer: string;
  data_status: { live_assets: number; demo_assets: number; sources: Record<string, number>; note: string };
  presets: PresetsMap;
  errors: string[];
}

interface FilterState {
  preset: string | null;
  classes: string[];
  change_min: string;
  change_max: string;
  rsi_min: string;
  rsi_max: string;
  rel_volume_min: string;
  volatility_min: string;
  volatility_max: string;
  price_min: string;
  price_max: string;
  trend: string;
  macd_state: string;
  breakout: string;
  exclude_demo: boolean;
  sort: string;
  limit: number;
}

const DEFAULT_FILTERS: FilterState = {
  preset: null,
  classes: [],
  change_min: "",
  change_max: "",
  rsi_min: "",
  rsi_max: "",
  rel_volume_min: "",
  volatility_min: "",
  volatility_max: "",
  price_min: "",
  price_max: "",
  trend: "",
  macd_state: "",
  breakout: "",
  exclude_demo: false,
  sort: "change_desc",
  limit: 40,
};

const NUMERIC_KEYS = ["change_min", "change_max", "rsi_min", "rsi_max", "rel_volume_min", "volatility_min", "volatility_max", "price_min", "price_max"] as const;

const SORT_OPTIONS = [
  { value: "change_desc", label: "1-day change, highest first" },
  { value: "change_asc", label: "1-day change, lowest first" },
  { value: "rel_volume_desc", label: "Relative volume, highest first" },
  { value: "rsi_desc", label: "RSI(14), highest first" },
  { value: "market_cap_desc", label: "Market cap, largest first" },
];

function filtersFromPreset(key: string, def: ScanPreset, base: FilterState): FilterState {
  const pf = def.filters || {};
  const s = (v: any) => (v === undefined || v === null ? "" : String(v));
  return {
    ...DEFAULT_FILTERS,
    preset: key,
    sort: typeof pf.sort === "string" ? pf.sort : base.sort,
    limit: base.limit,
    classes: Array.isArray(pf.classes) ? pf.classes.map(String) : [],
    change_min: s(pf.change_min),
    change_max: s(pf.change_max),
    rsi_min: s(pf.rsi_min),
    rsi_max: s(pf.rsi_max),
    rel_volume_min: s(pf.rel_volume_min),
    volatility_min: s(pf.volatility_min),
    volatility_max: s(pf.volatility_max),
    price_min: s(pf.price_min),
    price_max: s(pf.price_max),
    trend: s(pf.trend),
    macd_state: s(pf.macd_state),
    breakout: pf.breakout === true ? "true" : pf.breakout === false ? "false" : "",
    exclude_demo: Boolean(pf.exclude_demo),
  };
}

function buildPayload(f: FilterState): Record<string, any> {
  const payload: Record<string, any> = { sort: f.sort, limit: f.limit };
  if (f.preset) payload.preset = f.preset;
  if (f.classes.length) payload.classes = f.classes;
  for (const key of NUMERIC_KEYS) {
    const raw = f[key].trim();
    if (raw !== "" && Number.isFinite(Number(raw))) payload[key] = Number(raw);
  }
  if (f.trend) payload.trend = f.trend;
  if (f.macd_state) payload.macd_state = f.macd_state;
  if (f.breakout === "true") payload.breakout = true;
  if (f.breakout === "false") payload.breakout = false;
  if (f.exclude_demo) payload.exclude_demo = true;
  return payload;
}

function trendTone(trend: string | undefined): "up" | "down" | "neutral" {
  if (trend === "uptrend") return "up";
  if (trend === "downtrend") return "down";
  return "neutral";
}

function numOrDash(v: any, digits = 2, suffix = ""): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return "—";
  return `${Number(v).toFixed(digits)}${suffix}`;
}

function NumField({ label, value, onChange, placeholder, step = "any" }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; step?: string }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <input type="number" inputMode="decimal" step={step} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="input num px-2.5 py-1.5 text-[12.5px]" />
    </label>
  );
}

export default function DiscoverPage() {
  const { data: presetData } = useApi<PresetsMap>("/api/market/scan/presets");
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [result, setResult] = useState<ScanResponse | null>(null);
  const [scanning, setScanning] = useState(true);
  const [scanError, setScanError] = useState<string | null>(null);
  const [runTick, setRunTick] = useState(0);
  const requestSeq = useRef(0);

  const payload = useMemo(() => buildPayload(filters), [filters]);
  const payloadKey = JSON.stringify(payload);

  useEffect(() => {
    const controller = new AbortController();
    const seq = requestSeq.current + 1;
    requestSeq.current = seq;
    setScanning(true);
    setScanError(null);
    const timer = window.setTimeout(() => {
      api<ScanResponse>("/api/market/scan", { method: "POST", body: payload, signal: controller.signal, timeoutMs: 90000 })
        .then((res) => {
          if (requestSeq.current !== seq) return;
          setResult(res);
        })
        .catch((err: any) => {
          if (controller.signal.aborted || err?.name === "AbortError") return;
          if (requestSeq.current !== seq) return;
          setScanError(err?.message || "The scan could not be completed.");
        })
        .finally(() => {
          if (requestSeq.current === seq) setScanning(false);
        });
    }, 380);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payloadKey, runTick]);

  const presets: PresetsMap = presetData || result?.presets || {};

  const patch = (p: Partial<FilterState>) => setFilters((f) => ({ ...f, ...p, preset: null }));
  const patchView = (p: Partial<FilterState>) => setFilters((f) => ({ ...f, ...p }));
  const choosePreset = (key: string | null) => {
    if (key === null) {
      setFilters({ ...DEFAULT_FILTERS, sort: filters.sort, limit: filters.limit });
      return;
    }
    const def = presets[key];
    if (def) setFilters(filtersFromPreset(key, def, filters));
  };
  const toggleClass = (cls: string) => patch({ classes: filters.classes.includes(cls) ? filters.classes.filter((c) => c !== cls) : [...filters.classes, cls] });
  const resetAll = () => setFilters({ ...DEFAULT_FILTERS });

  const results = result?.results || [];
  const ds = result?.data_status;
  const activePreset = filters.preset ? presets[filters.preset] : null;

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Opportunity scanner"
        title="Discover setups by the numbers"
        description="Screen the Avel Trading Pannel universe with factual criteria: momentum, RSI, relative volume, trend, volatility and price. Every result explains which computed criteria matched. Screens are never recommendations."
        actions={
          <button type="button" className="btn btn-sm" onClick={() => setRunTick((t) => t + 1)} disabled={scanning}>
            {scanning ? <Spinner size={13} /> : <RefreshCw size={13} />} {scanning ? "Scanning…" : "Run scan"}
          </button>
        }
      />

      <SessionStrip />

      <div className="grid gap-5 xl:grid-cols-12">
        {/* Filter rail */}
        <Card className="h-fit p-4 xl:sticky xl:top-[74px] xl:col-span-3">
          <div className="mb-3 flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 font-display text-[1.1rem] text-ink"><Filter size={15} className="text-accent" /> Filters</span>
            <button type="button" className="btn-ghost rounded-md px-2 py-1 text-[11.5px] font-medium" onClick={resetAll} title="Reset all filters">
              <RotateCcw size={12} /> Reset
            </button>
          </div>

          <p className="kicker mb-1.5">Preset screens</p>
          <div className="mb-4 space-y-1">
            <button
              type="button"
              onClick={() => choosePreset(null)}
              className={cn("w-full rounded-lg border px-2.5 py-2 text-left transition-colors", filters.preset === null ? "border-accent/50 bg-accent/10" : "border-transparent hover:bg-surface-2/60")}
            >
              <span className="block text-[12.5px] font-medium text-ink">Full universe</span>
              <span className="mt-0.5 block text-[11px] leading-snug text-muted">No criteria — all tracked exchange-traded assets, sorted by daily change.</span>
            </button>
            {Object.entries(presets).map(([key, def]) => (
              <button
                key={key}
                type="button"
                onClick={() => choosePreset(key)}
                className={cn("w-full rounded-lg border px-2.5 py-2 text-left transition-colors", filters.preset === key ? "border-accent/50 bg-accent/10" : "border-transparent hover:bg-surface-2/60")}
              >
                <span className="block text-[12.5px] font-medium text-ink">{def.label}</span>
                <span className="mt-0.5 block text-[11px] leading-snug text-muted">{def.description}</span>
              </button>
            ))}
          </div>

          <div className="border-t border-line/70 pt-3.5">
            <p className="kicker mb-1.5">Asset class</p>
            <div className="mb-4 flex flex-wrap gap-1.5">
              {SCAN_CLASSES.map((cls) => (
                <button key={cls} type="button" onClick={() => toggleClass(cls)} className={cn("chip transition-colors", filters.classes.includes(cls) ? "chip-active" : "hover:text-ink")} aria-pressed={filters.classes.includes(cls)}>
                  {CLASS_LABELS[cls] || cls}
                </button>
              ))}
            </div>

            <p className="kicker mb-1.5">Daily change (%)</p>
            <div className="mb-3 grid grid-cols-2 gap-2">
              <NumField label="Min" value={filters.change_min} onChange={(v) => patch({ change_min: v })} placeholder="e.g. 2" />
              <NumField label="Max" value={filters.change_max} onChange={(v) => patch({ change_max: v })} placeholder="e.g. 8" />
            </div>

            <p className="kicker mb-1.5">RSI(14)</p>
            <div className="mb-3 grid grid-cols-2 gap-2">
              <NumField label="Min" value={filters.rsi_min} onChange={(v) => patch({ rsi_min: v })} placeholder="0–100" />
              <NumField label="Max" value={filters.rsi_max} onChange={(v) => patch({ rsi_max: v })} placeholder="0–100" />
            </div>

            <p className="kicker mb-1.5">Price</p>
            <div className="mb-3 grid grid-cols-2 gap-2">
              <NumField label="Min" value={filters.price_min} onChange={(v) => patch({ price_min: v })} placeholder="any" />
              <NumField label="Max" value={filters.price_max} onChange={(v) => patch({ price_max: v })} placeholder="any" />
            </div>

            <p className="kicker mb-1.5">Volume, volatility and price action</p>
            <div className="mb-3 space-y-2">
              <NumField label="Relative volume ≥ x" value={filters.rel_volume_min} onChange={(v) => patch({ rel_volume_min: v })} placeholder="e.g. 1.8" />
              <div className="grid grid-cols-2 gap-2">
                <NumField label="Volatility ≥ %" value={filters.volatility_min} onChange={(v) => patch({ volatility_min: v })} placeholder="e.g. 45" />
                <NumField label="Volatility ≤ %" value={filters.volatility_max} onChange={(v) => patch({ volatility_max: v })} placeholder="any" />
              </div>
              <label className="block">
                <span className="label">Trend classification</span>
                <select className="select py-1.5 text-[12.5px]" value={filters.trend} onChange={(e) => patch({ trend: e.target.value })}>
                  <option value="">Any trend</option>
                  <option value="uptrend">Uptrend</option>
                  <option value="downtrend">Downtrend</option>
                  <option value="mixed">Mixed / range</option>
                </select>
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="label">MACD histogram</span>
                  <select className="select py-1.5 text-[12.5px]" value={filters.macd_state} onChange={(e) => patch({ macd_state: e.target.value })}>
                    <option value="">Any</option>
                    <option value="positive">Positive</option>
                    <option value="negative">Negative</option>
                  </select>
                </label>
                <label className="block">
                  <span className="label">20-bar breakout</span>
                  <select className="select py-1.5 text-[12.5px]" value={filters.breakout} onChange={(e) => patch({ breakout: e.target.value })}>
                    <option value="">Any</option>
                    <option value="true">Yes</option>
                    <option value="false">No</option>
                  </select>
                </label>
              </div>
            </div>

            <div className="mb-4 rounded-lg border border-line/70 px-2.5 py-2">
              <Toggle checked={filters.exclude_demo} onChange={(v) => patch({ exclude_demo: v })} label="Exclude demo data" hint="Only assets with live or delayed provider quotes" />
            </div>

            <div className="grid grid-cols-2 gap-2 border-t border-line/70 pt-3.5">
              <label className="block">
                <span className="label">Sort by</span>
                <select className="select py-1.5 text-[12px]" value={filters.sort} onChange={(e) => patchView({ sort: e.target.value })}>
                  {SORT_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="label">Max results</span>
                <select className="select py-1.5 text-[12px]" value={filters.limit} onChange={(e) => patchView({ limit: Number(e.target.value) })}>
                  {[20, 40, 60, 100].map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
              </label>
            </div>
          </div>
        </Card>

        {/* Results */}
        <div className="min-w-0 space-y-4 xl:col-span-9">
          {activePreset && (
            <div className="flex items-start gap-3 rounded-xl border border-accent/25 bg-accent/[0.06] px-4 py-3">
              <Sparkles size={15} className="mt-0.5 shrink-0 text-accent" />
              <div className="min-w-0 text-[12.5px] leading-relaxed">
                <p className="font-medium text-ink">{activePreset.label}</p>
                <p className="text-muted">{activePreset.description} The criteria below are loaded from this preset; edit any filter to turn it into a custom screen.</p>
              </div>
            </div>
          )}

          {result && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px] text-muted">
              <span className="flex items-center gap-2 text-ink">
                <ScanSearch size={14} className="text-accent" />
                <span><span className="num font-medium">{result.count}</span> matches</span>
              </span>
              <span>from <span className="num">{result.total_scanned}</span> scanned</span>
              {(ds?.live_assets ?? 0) > 0 && <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-up" /> {ds?.live_assets} live or delayed</span>}
              {(ds?.demo_assets ?? 0) > 0 && <span className="flex items-center gap-1.5 text-warn"><span className="h-1.5 w-1.5 rounded-full bg-warn" /> {ds?.demo_assets} demo</span>}
              {scanning && <span className="flex items-center gap-1.5 text-accent"><Spinner size={12} /> Updating…</span>}
              <span className="ml-auto">Scanned {relativeTime(result.as_of)} · {fmtDate(result.as_of, { withTime: true })}</span>
            </div>
          )}

          {scanError && (
            <div className="rounded-xl border border-down/30 bg-down/5 px-4 py-3 text-[12.5px] text-ink" role="alert">
              The scan failed: {scanError} {result ? "Showing the previous result below." : ""}
            </div>
          )}

          {!result && scanning && <LoadingBlock label="Scanning the universe — computing indicators from daily candles" />}
          {!result && !scanning && !scanError && <EmptyState title="No scan results yet" message="Adjust a filter or run the scan again." />}

          {result && results.length === 0 && (
            <EmptyState
              icon={<ScanSearch size={22} />}
              title="No assets match these criteria"
              message="Relax a threshold (for example the RSI range or volatility floor) or reset the filters to scan the full universe."
              action={<button type="button" className="btn btn-sm" onClick={resetAll}><RotateCcw size={13} /> Reset filters</button>}
            />
          )}

          {result && results.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-line bg-surface">
              <table className="table-base min-w-[900px]">
                <thead>
                  <tr>
                    <th>Instrument &amp; why it matched</th>
                    <th className="text-right">Price</th>
                    <th className="text-right">1D change</th>
                    <th className="text-right">RSI(14)</th>
                    <th>Trend</th>
                    <th className="text-right">Volatility (ann.)</th>
                    <th className="text-right">Rel. volume</th>
                    <th className="text-right">5-day</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((row) => {
                    const m = row.metrics || {};
                    const change5 = m.change_5d_pct ?? m.change_7d_pct ?? null;
                    return (
                      <tr key={row.symbol} className="align-top">
                        <td className="max-w-[300px]">
                          <Link href={`/terminal?symbol=${encodeURIComponent(row.symbol)}`} className="group inline-flex items-center gap-2">
                            <span className="num text-[13px] font-semibold text-ink group-hover:text-accent">{row.symbol}</span>
                            <span className="text-[10px] uppercase tracking-wider text-muted">{CLASS_LABELS[row.asset_class] || row.asset_class}</span>
                          </Link>
                          <p className="mt-0.5 truncate text-[11.5px] text-muted">{row.name}{row.exchange ? ` · ${row.exchange}` : ""}</p>
                          <p className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-muted" title={row.explanation}>{row.explanation}</p>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <QuoteSourceBadge quote={row} />
                          </div>
                        </td>
                        <td className="num whitespace-nowrap text-right text-[13px] text-ink">{fmtPrice(row.price, undefined, row.asset_class)}</td>
                        <td className="whitespace-nowrap text-right"><PriceChange value={row.change_pct} /></td>
                        <td className="num text-right text-[12.5px] text-ink">{numOrDash(m.rsi14, 1)}</td>
                        <td>
                          <Badge tone={trendTone(m.trend)} className="capitalize">{String(m.trend || "n/a").replace(/_/g, " ")}</Badge>
                        </td>
                        <td className="num whitespace-nowrap text-right text-[12.5px] text-ink" title={m.volatility_method || undefined}>
                          {numOrDash(m.volatility_pct, 1, "%")}
                        </td>
                        <td className="num text-right text-[12.5px] text-ink" title={m.rel_volume === null || m.rel_volume === undefined ? "Relative volume is not available for the crypto 7-day sparkline basis." : undefined}>
                          {m.rel_volume === null || m.rel_volume === undefined ? <span className="text-muted">n/a</span> : `${Number(m.rel_volume).toFixed(2)}x`}
                        </td>
                        <td className="whitespace-nowrap text-right">
                          {change5 === null || change5 === undefined ? <span className="num text-[12px] text-muted">n/a</span> : <PriceChange value={Number(change5)} />}
                          {m.change_5d_pct === null && m.change_7d_pct !== null && m.change_7d_pct !== undefined && <span className="block text-[10px] text-muted">7-day</span>}
                        </td>
                        <td className="whitespace-nowrap text-right">
                          <div className="flex flex-col items-end gap-1">
                            <Link href={`/terminal?symbol=${encodeURIComponent(row.symbol)}`} className="inline-flex items-center gap-1 text-[11.5px] font-medium text-accent hover:underline">
                              Terminal <ArrowUpRight size={12} />
                            </Link>
                            <Link href={`/research?q=${encodeURIComponent(`${row.symbol} outlook and key risks`)}`} className="text-[11.5px] text-muted hover:text-ink hover:underline">
                              Research
                            </Link>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {result && (
            <div className="space-y-2.5">
              {result.errors && result.errors.length > 0 && (
                <p className="text-[11.5px] text-warn">Some assets could not be evaluated: {result.errors.slice(0, 3).join("; ")}{result.errors.length > 3 ? ` (+${result.errors.length - 3} more)` : ""}</p>
              )}
              <p className="text-[11.5px] leading-relaxed text-muted">{ds?.note}</p>
              <p className="text-[11.5px] leading-relaxed text-muted">{result.disclaimer}</p>
              {(ds?.demo_assets ?? 0) > 0 && (
                <DemoNotice>
                  {ds?.demo_assets} of {result.total_scanned} scanned assets use simulated demo quotes and candles. Their scanner metrics are computed from demo series and are not real market observations.
                </DemoNotice>
              )}
              {result.universe > result.total_scanned && (
                <p className="text-[11px] text-muted">Universe: {result.universe} exchange-traded instruments (indices, equities, crypto, forex, commodities). {result.universe - result.total_scanned} instruments had no usable quote for this scan.</p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
