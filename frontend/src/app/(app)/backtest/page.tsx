"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, BarChart3, FlaskConical, History, Play, RotateCcw, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useToast } from "@/lib/toast";
import { cn, fmtCompact, fmtDate, fmtNum, fmtPrice } from "@/lib/format";
import { Badge, Card, DataBadge, EmptyState, ErrorState, LoadingBlock, PageHeader, SectionHeading, Segmented, Spinner, Stat, TableWrap } from "@/components/ui";
import { LineChart } from "@/components/charts";
import { ConfirmButton, Field, InlineError, Notice, SymbolPicker, freshLabel, money, signedMoney, tsDate } from "@/components/trading/shared";
import type { BacktestTrade, Strategy, StrategyTemplate } from "@/lib/types";

/* ── local response shapes (backend/app/routers/trading.py) ─────────── */
interface EquityPoint {
  t: number;
  equity: number;
  drawdown_pct?: number;
}

interface WalkForwardFold {
  fold: number;
  from?: string;
  to?: string;
  bars?: number;
  metrics: Record<string, any>;
  trades?: any[];
}

interface BacktestDetail {
  id: number;
  strategy_id?: number | null;
  strategy_name?: string;
  kind: string;
  symbol: string;
  timeframe: string;
  created_at?: string | null;
  metrics: Record<string, any>;
  equity: EquityPoint[];
  trades: BacktestTrade[];
  walk_forward?: { folds: WalkForwardFold[]; meta?: Record<string, any> } | null;
  params?: Record<string, any>;
  meta?: {
    assumptions?: string[];
    disclaimer?: string;
    strategy_name?: string;
    engine?: string;
    method?: string;
    candle_meta?: {
      source?: string;
      source_label?: string;
      is_demo?: boolean;
      freshness?: string;
      resolution?: string;
      as_of?: string;
      fallback_reason?: string | null;
      note?: string;
    };
    candle_source?: string;
    is_demo?: boolean;
    freshness?: string;
    data_note?: string;
  };
}

interface BacktestSummary {
  id: number;
  strategy_id?: number | null;
  strategy_name?: string;
  symbol: string;
  timeframe: string;
  kind: string;
  created_at?: string | null;
  metrics: Record<string, any>;
}

type SourceKind = "strategy" | "template" | "json";
type RunKind = "backtest" | "walk_forward";

const TIMEFRAMES = [
  { value: "1h", label: "1h" },
  { value: "4h", label: "4h" },
  { value: "1D", label: "1D" },
  { value: "1W", label: "1W" },
];

const EXIT_REASON_LABELS: Record<string, string> = {
  signal: "Exit signal",
  stop_loss: "Stop-loss",
  take_profit: "Take-profit",
  max_holding: "Time stop",
  end_of_data: "End of data",
};

function n(m: Record<string, any>, key: string): number | null {
  const v = m[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function pctS(v: number | null, digits = 2): string {
  if (v === null) return "—";
  return `${v > 0 ? "+" : ""}${v.toFixed(digits)}%`;
}

function toneOf(v: number | null): "up" | "down" | undefined {
  if (v === null) return undefined;
  return v > 0 ? "up" : v < 0 ? "down" : undefined;
}

function qtyText(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "—";
  return v.toLocaleString("en-US", { maximumFractionDigits: 6 });
}

interface MetricCard {
  label: string;
  value: string;
  sub?: string;
  tone?: "up" | "down";
}

function buildMetricCards(m: Record<string, any>, isWF: boolean): MetricCard[] {
  const net = n(m, "net_return_pct");
  const ann = n(m, "annualized_return_pct");
  const dd = n(m, "max_drawdown_pct");
  const sharpe = n(m, "sharpe_ratio");
  const sortino = n(m, "sortino_ratio");
  const win = n(m, "win_rate_pct");
  const pf = n(m, "profit_factor");
  const trades = n(m, "trade_count");
  const exposure = n(m, "exposure_pct");
  const avgPct = n(m, "avg_trade_pct");
  const fees = n(m, "fees_paid");
  const folds = n(m, "folds");
  const positiveFolds = n(m, "positive_folds");
  const avgFold = n(m, "avg_fold_return_pct");
  const worstFold = n(m, "worst_fold_return_pct");
  const bestFold = n(m, "best_fold_return_pct");

  const cards: MetricCard[] = [];
  cards.push({ label: "Net return", value: pctS(net), tone: toneOf(net), sub: `Final equity ${money(n(m, "final_equity"))}` });
  if (isWF) {
    cards.push({ label: "Positive folds", value: folds !== null ? `${positiveFolds ?? 0} / ${folds}` : "—", sub: `Avg fold ${pctS(avgFold)} · Worst ${pctS(worstFold)}` });
  } else {
    cards.push({ label: "Annualised return", value: pctS(ann), tone: toneOf(ann), sub: "Extrapolated from the test window" });
  }
  cards.push({ label: "Max drawdown", value: dd === null ? "—" : `${fmtNum(dd, 2)}%`, sub: "Peak-to-trough decline of equity" });
  cards.push({ label: "Sharpe ratio", value: sharpe === null ? "—" : fmtNum(sharpe, 2), sub: "Annualised, risk-free rate 0%" });
  if (!isWF) cards.push({ label: "Sortino ratio", value: sortino === null ? "—" : fmtNum(sortino, 2), sub: "Downside-risk adjusted" });
  cards.push({ label: "Win rate", value: win === null ? "—" : `${fmtNum(win, 1)}%`, sub: trades ? `${trades} closed trade${trades === 1 ? "" : "s"}` : "No closed trades" });
  cards.push({ label: "Profit factor", value: pf === null ? "—" : fmtNum(pf, 2), sub: pf === null && trades ? "No losing trades in this sample" : "Gross profit ÷ gross loss" });
  if (isWF) {
    cards.push({ label: "Worst fold", value: pctS(worstFold), tone: toneOf(worstFold), sub: "Weakest out-of-sample fold" });
    cards.push({ label: "Best fold", value: pctS(bestFold), tone: toneOf(bestFold), sub: "Strongest out-of-sample fold" });
    cards.push({ label: "Fees paid", value: fees === null ? "—" : money(fees), sub: "Charged on entry and exit notional" });
  } else {
    cards.push({ label: "Exposure", value: exposure === null ? "—" : `${fmtNum(exposure, 1)}%`, sub: "Bars with an open position" });
    cards.push({ label: "Avg trade", value: pctS(avgPct), tone: toneOf(avgPct), sub: "Mean return per closed trade" });
    if (fees !== null) cards.push({ label: "Fees paid", value: money(fees), sub: "Charged on entry and exit notional" });
  }
  return cards;
}

/* ── inner page (uses useSearchParams, so it is wrapped in Suspense) ─── */
function BacktestInner() {
  const toast = useToast();
  const searchParams = useSearchParams();
  const urlStrategy = searchParams.get("strategy");
  const urlTemplate = searchParams.get("template");

  const strategiesState = useApi<{ strategies: Strategy[] }>("/api/strategies");
  const templatesState = useApi<{ templates: StrategyTemplate[] }>("/api/strategies/templates");
  const strategies = strategiesState.data?.strategies || [];
  const templates = templatesState.data?.templates || [];

  const [historyReload, setHistoryReload] = useState(0);
  const historyState = useApi<{ backtests: BacktestSummary[] }>("/api/backtests", [historyReload], { refreshMs: 60000 });
  const history = historyState.data?.backtests || [];
  const [openingId, setOpeningId] = useState<number | null>(null);

  const [sourceKind, setSourceKind] = useState<SourceKind>("template");
  const [strategyId, setStrategyId] = useState<string>("");
  const [templateKey, setTemplateKey] = useState<string>("");
  const [jsonText, setJsonText] = useState<string>("");

  const [symbol, setSymbol] = useState("AAPL");
  const [timeframe, setTimeframe] = useState("1D");
  const [limit, setLimit] = useState("320");
  const [initialCapital, setInitialCapital] = useState("100000");
  const [feeBps, setFeeBps] = useState("5");
  const [slippageBps, setSlippageBps] = useState("5");
  const [runKind, setRunKind] = useState<RunKind>("backtest");
  const [folds, setFolds] = useState("4");

  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [result, setResult] = useState<BacktestDetail | null>(null);
  const resultRef = useRef<HTMLDivElement | null>(null);

  const urlApplied = useRef(false);
  const defaultsApplied = useRef(false);

  // Apply deep-link parameters once: /backtest?strategy=ID or ?template=key
  useEffect(() => {
    if (urlApplied.current) return;
    if (urlStrategy) {
      const id = Number(urlStrategy);
      if (Number.isFinite(id) && id > 0) {
        urlApplied.current = true;
        defaultsApplied.current = true;
        setSourceKind("strategy");
        setStrategyId(String(id));
      }
    } else if (urlTemplate) {
      urlApplied.current = true;
      defaultsApplied.current = true;
      setSourceKind("template");
      setTemplateKey(urlTemplate);
    }
  }, [urlStrategy, urlTemplate]);

  // Fill sensible defaults once data arrives.
  useEffect(() => {
    if (defaultsApplied.current) return;
    if (templates.length > 0 && !templateKey) setTemplateKey(templates[0].key);
    if (strategies.length > 0 && !strategyId && sourceKind === "strategy") setStrategyId(String(strategies[0].id));
    if (templates.length > 0 || strategies.length > 0) defaultsApplied.current = true;
  }, [templates, strategies, templateKey, strategyId, sourceKind]);

  const selectedStrategy = strategies.find((s) => String(s.id) === strategyId) || null;
  const selectedTemplate = templates.find((t) => t.key === templateKey) || null;

  const switchSource = (next: SourceKind) => {
    setSourceKind(next);
    setRunError(null);
    if (next === "strategy" && !strategyId && strategies.length > 0) setStrategyId(String(strategies[0].id));
    if (next === "template" && !templateKey && templates.length > 0) setTemplateKey(templates[0].key);
    if (next === "json" && !jsonText.trim() && templates.length > 0) setJsonText(JSON.stringify(templates[0].definition, null, 2));
  };

  const insertTemplateJson = () => {
    const tpl = selectedTemplate || templates[0];
    if (!tpl) {
      toast.info("No templates are available to insert.");
      return;
    }
    setJsonText(JSON.stringify(tpl.definition, null, 2));
    setTemplateKey(tpl.key);
    setRunError(null);
  };

  const buildRequest = (): { body: Record<string, any> | null; error: string | null } => {
    const sym = symbol.trim().toUpperCase();
    if (!sym) return { body: null, error: "Choose an instrument symbol first." };
    const common: Record<string, any> = {
      symbol: sym,
      timeframe,
      limit: Number(limit),
      initial_capital: Number(initialCapital),
      fee_bps: Number(feeBps),
      slippage_bps: Number(slippageBps),
      kind: runKind,
      folds: Number(folds),
    };
    if (sourceKind === "strategy") {
      if (!strategyId) return { body: null, error: "Choose a saved strategy. If you have none yet, create one in Strategy Lab or switch to a template." };
      return { body: { ...common, strategy_id: Number(strategyId) }, error: null };
    }
    if (sourceKind === "template") {
      const tpl = selectedTemplate;
      if (!tpl) return { body: null, error: "Choose a template, or load the template list again." };
      return { body: { ...common, definition: tpl.definition, name: tpl.name }, error: null };
    }
    let parsed: any;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      return { body: null, error: "The inline definition is not valid JSON. Fix the syntax or insert a template." };
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { body: null, error: "The inline definition must be a JSON object with entry, exit, risk and allow_short fields." };
    }
    return { body: { ...common, definition: parsed, name: typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim() : "Inline strategy" }, error: null };
  };

  const runBacktest = async () => {
    setRunError(null);
    const { body, error } = buildRequest();
    if (error || !body) {
      setRunError(error || "The request could not be built.");
      return;
    }
    setRunning(true);
    try {
      const res = await api<BacktestDetail>("/api/backtests", { method: "POST", body, timeoutMs: 180000 });
      setResult(res);
      setHistoryReload((r) => r + 1);
      toast.success(`Backtest complete: ${res.strategy_name || "strategy"} on ${res.symbol} (${res.timeframe}).`);
      window.setTimeout(() => resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
    } catch (err: any) {
      setRunError(err?.message || "The backtest could not be completed.");
    } finally {
      setRunning(false);
    }
  };

  const openRun = async (id: number) => {
    setRunError(null);
    setOpeningId(id);
    try {
      const res = await api<BacktestDetail>(`/api/backtests/${id}`);
      setResult(res);
      window.setTimeout(() => resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
    } catch (err: any) {
      toast.error(err?.message || "Could not load that backtest run.");
    } finally {
      setOpeningId(null);
    }
  };

  const deleteRun = async (id: number) => {
    try {
      await api(`/api/backtests/${id}`, { method: "DELETE" });
      if (result?.id === id) setResult(null);
      setHistoryReload((r) => r + 1);
      toast.success("Backtest run deleted.");
    } catch (err: any) {
      toast.error(err?.message || "Could not delete the run.");
    }
  };

  const meta = result?.meta || {};
  const candleMeta = meta.candle_meta || {};
  const isDemo = Boolean(meta.is_demo ?? candleMeta.is_demo);
  const freshness = meta.freshness ?? candleMeta.freshness;
  const sourceLabel = candleMeta.source_label || meta.candle_source || undefined;
  const dataNote = candleMeta.note || meta.data_note || undefined;
  const assumptions = meta.assumptions || [];
  const disclaimer = meta.disclaimer || "";
  const isWF = result?.kind === "walk_forward";
  const metricCards = useMemo(() => (result ? buildMetricCards(result.metrics || {}, Boolean(isWF)) : []), [result, isWF]);

  const equitySeries = useMemo(() => (result?.equity || []).filter((p) => typeof p.equity === "number").map((p) => ({ x: p.t * 1000, y: p.equity })), [result]);
  const drawdownSeries = useMemo(() => (result?.equity || []).filter((p) => typeof p.drawdown_pct === "number").map((p) => ({ x: p.t * 1000, y: Number(p.drawdown_pct) })), [result]);
  const trades = result?.trades || [];
  const wfFolds = result?.walk_forward?.folds || [];
  const wfMethod = meta.method || result?.walk_forward?.meta?.method || "";
  const hasFoldColumn = trades.some((t: any) => t.fold !== undefined);

  return (
    <div>
      <PageHeader
        kicker="Backtest Lab"
        title="Test ideas against history."
        description="Run a validated rule strategy on historical candles with explicit fees, slippage and risk settings. Signals act on the next bar’s open — never on the bar that produced them."
        actions={
          <>
            <Link href="/strategy" className="btn">
              <FlaskConical size={14} /> Strategy Lab
            </Link>
            {result && (
              <button type="button" className="btn" onClick={() => { setResult(null); setRunError(null); }}>
                <RotateCcw size={14} /> Clear result
              </button>
            )}
          </>
        }
      />

      <Notice tone="warn" className="mb-6" title="Backtests are hypothetical simulations">
        Past performance does not guarantee future results. Results depend on the candles used (demo candles are labelled), the execution assumptions and the chosen parameters. Nothing here is investment advice.
      </Notice>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        {/* Configuration + history */}
        <div className="min-w-0 space-y-4 lg:sticky lg:top-[76px]">
          <Card className="p-5">
            <p className="kicker mb-1">Configuration</p>
            <h2 className="mb-4 font-display text-[1.4rem] leading-tight text-ink">Run a new backtest</h2>

            <div className="space-y-4">
              <div>
                <span className="label">Strategy source</span>
                <Segmented
                  className="w-full [&>button]:flex-1"
                  value={sourceKind}
                  onChange={switchSource}
                  options={[
                    { value: "strategy", label: "Saved" },
                    { value: "template", label: "Template" },
                    { value: "json", label: "JSON" },
                  ]}
                />
              </div>

              {sourceKind === "strategy" && (
                <Field label="Saved strategy" htmlFor="bt-strategy" hint={selectedStrategy ? `Version ${selectedStrategy.version}. Rules and risk settings come from the saved definition.` : undefined}>
                  {strategiesState.loading && !strategiesState.data ? (
                    <div className="flex items-center gap-2 text-[12px] text-muted"><Spinner size={13} /> Loading strategies…</div>
                  ) : strategies.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-line px-3 py-3 text-[12px] leading-relaxed text-muted">
                      You have no saved strategies yet. <Link href="/strategy" className="link">Build one in Strategy Lab</Link> or switch to a template.
                    </div>
                  ) : (
                    <select id="bt-strategy" className="select" value={strategyId} onChange={(e) => { setStrategyId(e.target.value); setRunError(null); }}>
                      {strategies.map((s) => (
                        <option key={s.id} value={String(s.id)}>
                          {s.name} (v{s.version})
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              )}

              {sourceKind === "template" && (
                <Field label="Template" htmlFor="bt-template" hint={selectedTemplate?.description}>
                  {templatesState.loading && !templatesState.data ? (
                    <div className="flex items-center gap-2 text-[12px] text-muted"><Spinner size={13} /> Loading templates…</div>
                  ) : templates.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-line px-3 py-3 text-[12px] text-muted">No templates are available.</div>
                  ) : (
                    <select id="bt-template" className="select" value={templateKey} onChange={(e) => { setTemplateKey(e.target.value); setRunError(null); }}>
                      {templates.map((t) => (
                        <option key={t.key} value={t.key}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              )}

              {sourceKind === "json" && (
                <Field label="Inline strategy definition (JSON)" htmlFor="bt-json" hint="Same schema as saved strategies: entry, exit, risk, allow_short. It is validated on the server before the run starts.">
                  <textarea
                    id="bt-json"
                    className="textarea num min-h-[168px] text-[11.5px] leading-relaxed"
                    value={jsonText}
                    spellCheck={false}
                    onChange={(e) => { setJsonText(e.target.value); setRunError(null); }}
                    placeholder='{"entry": {"all": [...]}, "exit": {"all": [...]}, "risk": {...}, "allow_short": false}'
                  />
                  <button type="button" className="btn btn-sm mt-2" onClick={insertTemplateJson}>
                    Insert {selectedTemplate ? `“${selectedTemplate.name}”` : "a template"} JSON
                  </button>
                </Field>
              )}

              <div className="grid grid-cols-2 gap-3">
                <Field label="Instrument" htmlFor="bt-symbol">
                  <SymbolPicker inputId="bt-symbol" value={symbol} onChange={(s) => { setSymbol(s); setRunError(null); }} />
                </Field>
                <Field label="Timeframe" hint="Candle size used for signals.">
                  <Segmented className="w-full [&>button]:flex-1" value={timeframe} onChange={(v) => setTimeframe(v)} options={TIMEFRAMES} />
                </Field>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <Field label="Candles (60–500)" htmlFor="bt-limit" hint="More candles give longer history.">
                  <input id="bt-limit" type="number" inputMode="numeric" min={60} max={500} step="10" className="input num" value={limit} onChange={(e) => setLimit(e.target.value)} />
                </Field>
                <Field label="Initial capital ($)" htmlFor="bt-capital" hint="100 to 1,000,000,000.">
                  <input id="bt-capital" type="number" inputMode="decimal" min={100} step="1000" className="input num" value={initialCapital} onChange={(e) => setInitialCapital(e.target.value)} />
                </Field>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <Field label="Fee (bps per side)" htmlFor="bt-fee" hint="5 bps = 0.05% of notional.">
                  <input id="bt-fee" type="number" inputMode="decimal" min={0} max={1000} step="1" className="input num" value={feeBps} onChange={(e) => setFeeBps(e.target.value)} />
                </Field>
                <Field label="Slippage (bps per fill)" htmlFor="bt-slip" hint="Buys fill above, sells below the reference price.">
                  <input id="bt-slip" type="number" inputMode="decimal" min={0} max={1000} step="1" className="input num" value={slippageBps} onChange={(e) => setSlippageBps(e.target.value)} />
                </Field>
              </div>

              <div>
                <span className="label">Evaluation mode</span>
                <Segmented
                  className="w-full [&>button]:flex-1"
                  value={runKind}
                  onChange={(v) => setRunKind(v)}
                  options={[
                    { value: "backtest", label: "Single backtest" },
                    { value: "walk_forward", label: "Walk-forward" },
                  ]}
                />
                {runKind === "walk_forward" && (
                  <div className="mt-3 grid grid-cols-[1fr_auto] items-start gap-3">
                    <Field label="Folds (2–10)" htmlFor="bt-folds" hint="History is split into contiguous folds. Each fold starts with the previous fold’s ending capital and warms up indicators from scratch. No parameter optimisation is performed.">
                      <input id="bt-folds" type="number" inputMode="numeric" min={2} max={10} step="1" className="input num" value={folds} onChange={(e) => setFolds(e.target.value)} />
                    </Field>
                  </div>
                )}
              </div>

              {runError && <InlineError message={runError} />}

              <button type="button" className="btn btn-primary btn-lg w-full" onClick={() => void runBacktest()} disabled={running}>
                {running ? <Spinner size={14} /> : <Play size={14} />}
                {running ? "Running backtest…" : runKind === "walk_forward" ? "Run walk-forward analysis" : "Run backtest"}
              </button>
              <p className="text-[11px] leading-snug text-muted">
                The server fetches candles, validates the rules, simulates fills and stores the run in your history. Demo candles are always labelled in the result.
              </p>
            </div>
          </Card>

          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History size={15} className="text-accent" />
                <h3 className="font-display text-[1.15rem] leading-tight text-ink">Saved runs</h3>
              </div>
              <Badge tone="neutral">{history.length}</Badge>
            </div>
            {historyState.loading && !historyState.data ? (
              <LoadingBlock label="Loading history" className="py-6" />
            ) : historyState.error ? (
              <ErrorState message={historyState.error} onRetry={historyState.refetch} className="py-6" />
            ) : history.length === 0 ? (
              <p className="rounded-xl border border-dashed border-line px-3 py-4 text-[12px] leading-relaxed text-muted">No saved runs yet. Completed backtests appear here so you can reopen or compare them.</p>
            ) : (
              <ul className="max-h-[420px] space-y-1.5 overflow-y-auto pr-0.5">
                {history.map((h) => {
                  const ret = typeof h.metrics?.net_return_pct === "number" ? h.metrics.net_return_pct : null;
                  const dd = typeof h.metrics?.max_drawdown_pct === "number" ? h.metrics.max_drawdown_pct : null;
                  return (
                    <li key={h.id} className={cn("rounded-xl border p-2.5 transition-colors", result?.id === h.id ? "border-accent/45 bg-accent/[0.05]" : "border-line/80 bg-surface-2/30")}>
                      <button type="button" className="block w-full text-left" onClick={() => void openRun(h.id)} disabled={openingId === h.id}>
                        <div className="flex items-start justify-between gap-2">
                          <span className="min-w-0">
                            <span className="block truncate text-[12.5px] font-medium text-ink">{h.strategy_name || "Strategy"}</span>
                            <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted">
                              <span className="num font-medium text-ink/80">{h.symbol}</span>
                              <span>· {h.timeframe}</span>
                              <span>· {h.kind === "walk_forward" ? "walk-forward" : "backtest"}</span>
                              <span>· {fmtDate(h.created_at)}</span>
                            </span>
                          </span>
                          <span className={cn("num shrink-0 text-[12px] font-medium", ret === null ? "text-muted" : ret > 0 ? "up" : ret < 0 ? "down" : "text-muted")}>{pctS(ret)}</span>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[10.5px] text-muted">
                          <span>Max DD {dd === null ? "—" : `${fmtNum(dd, 1)}%`} · {h.metrics?.trade_count ?? 0} trades</span>
                          <span className="text-accent">{openingId === h.id ? "Opening…" : "Open →"}</span>
                        </div>
                      </button>
                      <div className="mt-2 flex justify-end">
                        <ConfirmButton className="btn btn-sm btn-ghost" confirmLabel="Delete run?" onConfirm={() => deleteRun(h.id)} title="Delete this saved run">
                          <Trash2 size={12} /> Delete
                        </ConfirmButton>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>

        {/* Results */}
        <div ref={resultRef} className="min-w-0 scroll-mt-20 space-y-4">
          {running && (
            <Card className="p-6">
              <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
                <span className="grid h-11 w-11 place-items-center rounded-full bg-accent/12 text-accent"><BarChart3 size={20} /></span>
                <p className="font-display text-xl text-ink">Simulating the strategy…</p>
                <p className="max-w-md text-[12.5px] leading-relaxed text-muted">
                  Fetching {symbol.trim().toUpperCase() || "the instrument"} {timeframe} candles, warming up indicators, applying fees and slippage, and evaluating stop-losses and targets bar by bar.
                </p>
              </div>
            </Card>
          )}

          {!running && runError && !result && <ErrorState message={runError} onRetry={() => void runBacktest()} />}

          {!running && !result && !runError && (
            <Card className="p-6">
              <EmptyState
                icon={<BarChart3 size={26} />}
                title="Your results will appear here"
                message="Pick a saved strategy, a template or paste a definition, choose an instrument and timeframe, then run the simulation. You will get the equity curve, drawdown, risk metrics, every trade and the exact assumptions used."
              />
              <div className="mx-auto mt-2 grid max-w-xl gap-2 sm:grid-cols-3">
                {[
                  { t: "No look-ahead", d: "Signals act at the next bar’s open." },
                  { t: "Costs included", d: "Fees and slippage apply to every fill." },
                  { t: "Honest data", d: "Demo candles are labelled as demo." },
                ].map((x) => (
                  <div key={x.t} className="rounded-xl border border-line/80 bg-surface-2/30 px-3 py-2.5">
                    <p className="text-[12px] font-medium text-ink">{x.t}</p>
                    <p className="mt-0.5 text-[11px] leading-snug text-muted">{x.d}</p>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {result && !running && (
            <>
              <Card className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="kicker mb-1">
                      {isWF ? "Walk-forward result" : "Backtest result"} · run #{result.id}
                    </p>
                    <h2 className="font-display text-[1.65rem] leading-tight text-ink">
                      {result.strategy_name || "Strategy"} <span className="text-muted">on</span> <span className="num">{result.symbol}</span>
                    </h2>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[12px] text-muted">
                      <Badge tone="accent">{result.timeframe} candles</Badge>
                      <Badge tone="neutral">{isWF ? "Walk-forward" : "Single backtest"}</Badge>
                      <span>{fmtDate(result.created_at, { withTime: true })}</span>
                      {sourceLabel && <span>· Candles: {sourceLabel}</span>}
                      <DataBadge isDemo={isDemo} freshnessLabel={freshLabel(freshness, isDemo)} sourceLabel={sourceLabel} title={dataNote || undefined} />
                    </div>
                  </div>
                  <Badge tone={isDemo ? "demo" : "up"}>{isDemo ? "Simulated candles (demo data)" : "Historical market candles"}</Badge>
                </div>
                {isDemo && (
                  <Notice tone="warn" className="mt-3">
                    This run used demo candles generated for product demonstration — not real market prices. The statistics are a mechanical simulation of the rules on that demo series and say nothing about real-world performance.
                  </Notice>
                )}
                {!isDemo && dataNote && <Notice tone="neutral" className="mt-3">{dataNote}</Notice>}
              </Card>

              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {metricCards.map((c) => (
                  <Card key={c.label} className="p-4">
                    <Stat label={c.label} value={c.value} sub={c.sub} tone={c.tone} />
                  </Card>
                ))}
              </div>

              <Card className="p-5">
                <SectionHeading
                  kicker="Equity"
                  title="Equity curve"
                  description={`Starting capital ${money(result.metrics?.initial_capital ?? result.params?.initial_capital)} → final equity ${money(result.metrics?.final_equity)}. Simulated, after fees and slippage.`}
                />
                <LineChart
                  data={equitySeries}
                  height={260}
                  formatValue={(v) => fmtCompact(v)}
                  formatX={(x) => tsDate(Number(x))}
                  color="rgb(var(--accent))"
                />
                {drawdownSeries.length >= 2 && (
                  <>
                    <div className="mb-1 mt-5 flex items-baseline justify-between gap-2">
                      <p className="kicker">Drawdown from peak</p>
                      <p className="text-[11px] text-muted">Peak-to-trough decline of simulated equity</p>
                    </div>
                    <LineChart data={drawdownSeries} height={140} showYAxis formatValue={(v) => `${v.toFixed(1)}%`} formatX={(x) => tsDate(Number(x))} color="rgb(var(--down))" yTicks={3} />
                  </>
                )}
                <p className="mt-2 text-[11px] leading-snug text-muted">
                  Window: {equitySeries.length > 0 ? `${fmtDate(new Date(equitySeries[0].x))} – ${fmtDate(new Date(equitySeries[equitySeries.length - 1].x))}` : "—"} · {result.equity?.length ?? 0} bars. Equity is marked at each bar close; the final bar liquidates any open position.
                </p>
              </Card>

              {isWF && wfFolds.length > 0 && (
                <Card className="p-5">
                  <SectionHeading kicker="Walk-forward" title="Out-of-sample folds" description={wfMethod || "Each fold is evaluated on its own contiguous slice of history. This is a stability check, not a forecast."} />
                  <TableWrap>
                    <table className="table-base min-w-[680px]">
                      <thead>
                        <tr>
                          <th>Fold</th>
                          <th>Period</th>
                          <th className="text-right">Bars</th>
                          <th className="text-right">Net return</th>
                          <th className="text-right">Max DD</th>
                          <th className="text-right">Sharpe</th>
                          <th className="text-right">Win rate</th>
                          <th className="text-right">Trades</th>
                          <th className="text-right">End equity</th>
                        </tr>
                      </thead>
                      <tbody>
                        {wfFolds.map((f) => {
                          const fm = f.metrics || {};
                          const r = typeof fm.net_return_pct === "number" ? fm.net_return_pct : null;
                          return (
                            <tr key={f.fold}>
                              <td className="num font-medium">#{f.fold}</td>
                              <td className="whitespace-nowrap text-[12px] text-muted">
                                {f.from ? fmtDate(f.from) : "—"} → {f.to ? fmtDate(f.to) : "—"}
                              </td>
                              <td className="num text-right">{f.bars ?? "—"}</td>
                              <td className={cn("num text-right font-medium", r === null ? "text-muted" : r > 0 ? "up" : r < 0 ? "down" : "text-muted")}>{pctS(r)}</td>
                              <td className="num text-right">{typeof fm.max_drawdown_pct === "number" ? `${fmtNum(fm.max_drawdown_pct, 2)}%` : "—"}</td>
                              <td className="num text-right">{typeof fm.sharpe_ratio === "number" ? fmtNum(fm.sharpe_ratio, 2) : "—"}</td>
                              <td className="num text-right">{typeof fm.win_rate_pct === "number" ? `${fmtNum(fm.win_rate_pct, 1)}%` : "—"}</td>
                              <td className="num text-right">{fm.trade_count ?? 0}</td>
                              <td className="num text-right">{money(fm.final_equity)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </TableWrap>
                  <div className="mt-3 grid gap-2 text-[12px] text-muted sm:grid-cols-3">
                    <p className="rounded-lg border border-line/70 bg-surface-2/30 px-3 py-2">Aggregate net return <span className={cn("num font-medium", (n(result.metrics || {}, "net_return_pct") ?? 0) >= 0 ? "up" : "down")}>{pctS(n(result.metrics || {}, "net_return_pct"))}</span></p>
                    <p className="rounded-lg border border-line/70 bg-surface-2/30 px-3 py-2">Average fold <span className="num font-medium text-ink">{pctS(n(result.metrics || {}, "avg_fold_return_pct"))}</span></p>
                    <p className="rounded-lg border border-line/70 bg-surface-2/30 px-3 py-2">Worst fold <span className="num font-medium text-ink">{pctS(n(result.metrics || {}, "worst_fold_return_pct"))}</span></p>
                  </div>
                </Card>
              )}

              <Card className="p-5">
                <SectionHeading
                  kicker="Activity"
                  title="Trades"
                  description={trades.length === 0 ? "No positions were opened in this window." : `${trades.length} simulated trade${trades.length === 1 ? "" : "s"} · ${hasFoldColumn ? "tagged by fold · " : ""}fees and slippage are included in P&L.`}
                  action={<Badge tone="warn">Simulated</Badge>}
                />
                {trades.length === 0 ? (
                  <EmptyState icon={<BarChart3 size={22} />} title="No trades were generated" message="The entry rules never triggered in this window. Try different rules, thresholds or a longer history — an inactive strategy is not evidence of anything." />
                ) : (
                  <TableWrap className="max-h-[440px] overflow-y-auto">
                    <table className="table-base min-w-[820px]">
                      <thead>
                        <tr>
                          <th>#</th>
                          {hasFoldColumn && <th>Fold</th>}
                          <th>Side</th>
                          <th>Entry</th>
                          <th>Exit</th>
                          <th className="text-right">Entry price</th>
                          <th className="text-right">Exit price</th>
                          <th className="text-right">Quantity</th>
                          <th className="text-right">P&amp;L</th>
                          <th className="text-right">P&amp;L %</th>
                          <th className="text-right">Bars</th>
                          <th>Exit reason</th>
                        </tr>
                      </thead>
                      <tbody>
                        {trades.map((t, i) => {
                          const pnl = typeof t.pnl === "number" ? t.pnl : null;
                          const pnlPct = typeof t.pnl_pct === "number" ? t.pnl_pct : null;
                          return (
                            <tr key={`${t.entry_t}-${t.exit_t}-${i}`}>
                              <td className="num text-muted">{i + 1}</td>
                              {hasFoldColumn && <td className="num">{(t as any).fold ?? "—"}</td>}
                              <td>
                                <Badge tone={t.side === "short" ? "down" : "accent"} className="capitalize">
                                  {t.side}
                                </Badge>
                              </td>
                              <td className="whitespace-nowrap text-[12px] text-muted">{tsDate(t.entry_t)}</td>
                              <td className="whitespace-nowrap text-[12px] text-muted">{tsDate(t.exit_t)}</td>
                              <td className="num text-right">{fmtPrice(t.entry_price)}</td>
                              <td className="num text-right">{fmtPrice(t.exit_price)}</td>
                              <td className="num text-right">{qtyText(t.quantity)}</td>
                              <td className={cn("num text-right font-medium", pnl === null ? "text-muted" : pnl > 0 ? "up" : pnl < 0 ? "down" : "text-muted")}>{signedMoney(pnl)}</td>
                              <td className={cn("num text-right", pnlPct === null ? "text-muted" : pnlPct > 0 ? "up" : pnlPct < 0 ? "down" : "text-muted")}>{pctS(pnlPct, 2)}</td>
                              <td className="num text-right">{t.bars_held ?? "—"}</td>
                              <td className="whitespace-nowrap text-[12px] text-muted">
                                {EXIT_REASON_LABELS[t.exit_reason || ""] || t.exit_reason || "—"}
                                {typeof t.fees === "number" && t.fees > 0 ? <span className="ml-1 text-[10.5px] text-muted/80">(fees {money(t.fees)})</span> : null}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </TableWrap>
                )}
              </Card>

              <Card className="p-5">
                <SectionHeading kicker="Method" title="Assumptions & limitations" description={wfMethod ? undefined : "The engine follows these rules for every simulated trade."} />
                {assumptions.length > 0 ? (
                  <ul className="grid gap-2 text-[12.5px] leading-relaxed text-muted md:grid-cols-2">
                    {assumptions.map((a, i) => (
                      <li key={i} className="flex items-start gap-2 rounded-lg border border-line/70 bg-surface-2/30 px-3 py-2">
                        <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent" />
                        <span>{a}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[12px] text-muted">Assumption details were not stored with this run.</p>
                )}
                {disclaimer && (
                  <p className="mt-4 rounded-xl border border-warn/30 bg-warn/[0.06] px-3.5 py-2.5 text-[12px] leading-relaxed text-muted">
                    <span className="font-medium text-ink">Disclaimer: </span>
                    {disclaimer}
                  </p>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  <Link href="/strategy" className="btn btn-sm">
                    Adjust the strategy <ArrowRight size={12} />
                  </Link>
                  <Link href={result.symbol ? `/terminal?symbol=${encodeURIComponent(result.symbol)}` : "/terminal"} className="btn btn-sm">
                    Open {result.symbol} in Terminal <ArrowRight size={12} />
                  </Link>
                </div>
              </Card>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function BacktestPage() {
  return (
    <Suspense fallback={<LoadingBlock label="Loading backtest lab" className="py-24" />}>
      <BacktestInner />
    </Suspense>
  );
}
