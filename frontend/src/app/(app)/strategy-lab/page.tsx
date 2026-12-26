"use client";

/**
 * /strategy-lab — AI Strategy Lab.
 *
 * The research workspace for the autonomous strategy pipeline:
 * brief → opportunity → hypothesis → entry/exit rules → stops & sizing →
 * backtest with fees and slippage → in-sample / out-of-sample / walk-forward →
 * benchmark → risk challenge → overfitting checks → quality gates → revision →
 * saved strategy + consolidated report.
 *
 * A strategy here is ALWAYS a research candidate. It is never labelled
 * profitable or validated. Paper trading is a separate experiment. Live
 * execution stays blocked by default.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle, ArrowUpRight, BarChart3, CheckCircle2, ChevronRight, Clock, Crosshair, FileText, FlaskConical, History,
  Layers, LineChart as LineChartIcon, Loader2, Play, Plus, Scale, ShieldAlert, ShieldCheck, Sparkles, Target, TrendingDown, TrendingUp, X, XCircle,
} from "lucide-react";
import { Masthead } from "@/components/editorial";
import { api, ApiError } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { relativeTime } from "@/lib/format";
import type {
  BacktestMetrics, BacktestResult, BacktestTrade, RosterResponse, RunDetail, RunStatus, StrategyResearch,
} from "@/components/agents/types";
import { MissionTimeline } from "@/components/agents/MissionTimeline";

const TIMEFRAMES = ["1D", "1W", "4h", "1h"] as const;
const STATUS_COLOR: Record<string, string> = {
  queued: "#7a9cff", running: "#8ea9ff", paused: "#f5b83a", completed: "#40d694", failed: "#f6607c", cancelled: "#94a0ba", retrying: "#f5b83a",
};
const ACTIVE_STATUSES = ["queued", "running", "paused"];

function errText(err: unknown): string {
  if (err instanceof ApiError || (err as any)?.message) return (err as any).message;
  return "Request failed";
}

function pct(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return "—";
  const n = Number(v);
  return `${n >= 0 ? "+" : ""}${n.toFixed(digits)}%`;
}

function ratio(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return "—";
  return Number(v).toFixed(digits);
}

function money(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return "—";
  return `$${Number(v).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

function toneForPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(Number(v))) return "text-[#93a1bf]";
  return Number(v) > 0 ? "text-[#40d694]" : Number(v) < 0 ? "text-[#ff6b98]" : "text-[#c5d0e8]";
}

function shortDate(t?: string | number | null): string {
  if (t === null || t === undefined || t === "") return "—";
  /* Equity points and trades use epoch seconds; period bounds use ISO strings. */
  const numeric = typeof t === "number" ? t : /^-?\d+(\.\d+)?$/.test(String(t)) ? Number(t) : NaN;
  const d = Number.isFinite(numeric) ? new Date(Math.abs(numeric) < 1e12 ? numeric * 1000 : numeric) : new Date(String(t));
  if (Number.isNaN(d.getTime())) return String(t).slice(0, 10);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "2-digit" });
}

/* ── Equity + drawdown chart (pure SVG from real backtest points) ─────────── */
function EquityChart({ points }: { points: { t?: string; equity?: number; drawdown_pct?: number }[] }) {
  const clean = useMemo(
    () => (points || []).filter((p) => typeof p.equity === "number" && Number.isFinite(p.equity)).map((p) => ({
      t: p.t || "", equity: Number(p.equity), dd: Number.isFinite(Number(p.drawdown_pct)) ? Math.abs(Number(p.drawdown_pct)) : 0,
    })),
    [points],
  );
  if (clean.length < 2) {
    return <div className="grid h-[220px] place-items-center rounded-xl border border-white/8 bg-black/25 text-[11.5px] text-[#8a98b5]">No equity series recorded for this backtest.</div>;
  }
  const W = 820;
  const H = 250;
  const padL = 8;
  const padR = 8;
  const eqTop = 14;
  const eqH = 150;
  const ddTop = 186;
  const ddH = 46;
  const minE = Math.min(...clean.map((p) => p.equity));
  const maxE = Math.max(...clean.map((p) => p.equity));
  const spanE = maxE - minE || 1;
  const maxDD = Math.max(0.1, ...clean.map((p) => p.dd));
  const x = (i: number) => padL + (i / (clean.length - 1)) * (W - padL - padR);
  const yE = (v: number) => eqTop + (1 - (v - minE) / spanE) * eqH;
  const yD = (v: number) => ddTop + (v / maxDD) * ddH;
  const eqLine = clean.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${yE(p.equity).toFixed(1)}`).join(" ");
  const eqArea = `${eqLine} L${x(clean.length - 1).toFixed(1)},${eqTop + eqH} L${x(0).toFixed(1)},${eqTop + eqH} Z`;
  const ddLine = clean.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${yD(p.dd).toFixed(1)}`).join(" ");
  const ddArea = `${ddLine} L${x(clean.length - 1).toFixed(1)},${ddTop + ddH} L${x(0).toFixed(1)},${ddTop + ddH} Z`;
  const first = clean[0];
  const last = clean[clean.length - 1];
  const up = last.equity >= first.equity;
  const stroke = up ? "#40d694" : "#f6607c";
  const startLine = yE(first.equity);
  return (
    <div className="rounded-xl border border-white/8 bg-black/25 p-2.5">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2 px-1 text-[10px] text-[#8a98b5]">
        <span className="inline-flex items-center gap-1.5"><LineChartIcon size={11} className="text-[#8ea9ff]" />Equity curve <span className="text-[#66738f]">· {clean.length} bars</span></span>
        <span>
          <span className="font-mono text-[#c5d0e8]">{money(minE)}</span> – <span className="font-mono text-[#c5d0e8]">{money(maxE)}</span>
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`Equity curve from ${money(first.equity)} to ${money(last.equity)} with drawdown panel, maximum drawdown ${maxDD.toFixed(2)} percent`}>
        <defs>
          <linearGradient id="eqFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0" />
          </linearGradient>
          <linearGradient id="ddFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f6607c" stopOpacity="0.42" />
            <stop offset="100%" stopColor="#f6607c" stopOpacity="0.04" />
          </linearGradient>
        </defs>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <line key={f} x1={padL} x2={W - padR} y1={eqTop + f * eqH} y2={eqTop + f * eqH} stroke="rgba(255,255,255,0.06)" strokeDasharray="2 4" />
        ))}
        <line x1={padL} x2={W - padR} y1={startLine} y2={startLine} stroke="rgba(255,255,255,0.22)" strokeDasharray="4 4" strokeWidth="1" />
        <path d={eqArea} fill="url(#eqFill)" />
        <path d={eqLine} fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={x(clean.length - 1)} cy={yE(last.equity)} r="3.4" fill={stroke} />
        <line x1={padL} x2={W - padR} y1={ddTop} y2={ddTop} stroke="rgba(255,255,255,0.1)" />
        <path d={ddArea} fill="url(#ddFill)" />
        <path d={ddLine} fill="none" stroke="#f6607c" strokeWidth="1.4" strokeLinejoin="round" />
        <text x={padL + 2} y={ddTop - 5} fill="#ffb3c4" fontSize="9.5" fontFamily="ui-monospace, monospace">Drawdown depth · max {maxDD.toFixed(2)}%</text>
      </svg>
      <div className="mt-1 flex items-center justify-between px-1 font-mono text-[9.5px] text-[#66738f]">
        <span>{shortDate(first.t)}</span>
        <span>Final equity {money(last.equity)}</span>
        <span>{shortDate(last.t)}</span>
      </div>
    </div>
  );
}

/* ── Small pieces ─────────────────────────────────────────────────────────── */
function Panel({ title, icon, children, right, className = "" }: { title: string; icon?: React.ReactNode; children: React.ReactNode; right?: React.ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl border border-white/8 bg-white/[0.025] p-3.5 ${className}`}>
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[#8d9bb8]">{icon}{title}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}

function PeriodCard({ label, sub, m, highlight = false }: { label: string; sub?: string; m: BacktestMetrics | undefined | null; highlight?: boolean }) {
  const r = m?.net_return_pct;
  return (
    <div className={`rounded-xl border p-3 ${highlight ? "border-[#8ea9ff]/30 bg-[#8ea9ff]/[0.05]" : "border-white/8 bg-black/20"}`}>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#93a1bf]">{label}</p>
        {sub && <span className="text-[9px] text-[#66738f]">{sub}</span>}
      </div>
      <p className={`mt-1.5 font-mono text-[21px] font-semibold leading-none ${toneForPct(r)}`}>{pct(r)}</p>
      <p className="mt-1 text-[9.5px] text-[#7c8aa8]">net return after costs</p>
      <dl className="mt-2.5 grid grid-cols-2 gap-x-2 gap-y-1.5 text-[10.5px]">
        {[
          ["Max drawdown", m?.max_drawdown_pct !== undefined && m?.max_drawdown_pct !== null ? `-${Math.abs(Number(m.max_drawdown_pct)).toFixed(2)}%` : "—"],
          ["Sharpe", ratio(m?.sharpe_ratio)],
          ["Sortino", ratio(m?.sortino_ratio)],
          ["Trades", m?.trade_count !== undefined ? String(m.trade_count) : "—"],
          ["Win rate", m?.win_rate_pct !== undefined && m?.win_rate_pct !== null ? `${Number(m.win_rate_pct).toFixed(1)}%` : "—"],
          ["Profit factor", ratio(m?.profit_factor)],
        ].map(([k, v]) => (
          <div key={k} className="flex items-center justify-between gap-1">
            <dt className="text-[#7c8aa8]">{k}</dt>
            <dd className="font-mono text-[#dce5fa]">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function GateIcon({ passed }: { passed: boolean }) {
  return passed ? <CheckCircle2 size={13} className="shrink-0 text-[#40d694]" /> : <XCircle size={13} className="shrink-0 text-[#f6607c]" />;
}

function severityColor(sev?: string): string {
  switch ((sev || "").toLowerCase()) {
    case "high":
    case "error": return "#f6607c";
    case "medium":
    case "warning": return "#f5b83a";
    case "info": return "#7fa2ff";
    case "low": return "#94a0ba";
    default: return "#a08fff";
  }
}

function normalizeWeakness(w: any): { label: string; detail: string; severity?: string } {
  if (typeof w === "string") return { label: w, detail: "" };
  const rawLabel = w?.label ? String(w.label) : w?.code ? String(w.code).replace(/_/g, " ") : "Weakness";
  return { label: rawLabel.charAt(0).toUpperCase() + rawLabel.slice(1), detail: String(w?.detail || ""), severity: w?.severity ? String(w.severity) : undefined };
}

function gateListOf(gates: any): { code?: string; label?: string; passed?: boolean; detail?: string }[] {
  if (!gates) return [];
  if (Array.isArray(gates.gates)) return gates.gates;
  if (Array.isArray(gates.checks)) return gates.checks;
  return [];
}

function normalizeFactor(f: any): { label: string; detail: string } {
  if (typeof f === "string") return { label: f, detail: "" };
  return { label: String(f?.factor || f?.label || f?.code || "Factor"), detail: String(f?.detail || f?.note || (f?.impact !== undefined ? `impact: ${f.impact}` : "")) };
}

type LabRunRow = {
  run_key: string; query: string; status: RunStatus; created_at?: string | null; finished_at?: string | null; duration_ms?: number | null;
  strategy_research?: Partial<StrategyResearch> | null;
};

/* ── Page ─────────────────────────────────────────────────────────────────── */
export default function StrategyLabPage() {
  const rosterState = useApi<RosterResponse>("/api/agents/roster");
  const roster = rosterState.data;

  /* Brief form */
  const [prompt, setPrompt] = useState("Find promising opportunities in the technology sector and develop a strategy.");
  const [symbols, setSymbols] = useState<string[]>([]);
  const [symbolsTouched, setSymbolsTouched] = useState(false);
  const [timeframe, setTimeframe] = useState<string>("1D");
  const [stopLoss, setStopLoss] = useState("5");
  const [positionPct, setPositionPct] = useState("50");
  const [capital, setCapital] = useState("100000");
  const [feeBps, setFeeBps] = useState("5");
  const [slipBps, setSlipBps] = useState("5");
  const [depth, setDepth] = useState<"fast" | "standard" | "deep">("standard");
  const [showInstruments, setShowInstruments] = useState(false);
  const [developing, setDeveloping] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /* Active run */
  const [history, setHistory] = useState<LabRunRow[]>([]);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [runKey, setRunKey] = useState<string | null>(null);
  const [run, setRun] = useState<RunDetail | null>(null);
  const [loadingRun, setLoadingRun] = useState(false);
  const [liveTick, setLiveTick] = useState(0);

  /* Compare */
  const [compareKeys, setCompareKeys] = useState<string[]>([]);
  const [compare, setCompare] = useState<{ rows: any[]; note?: string } | null>(null);
  const [comparing, setComparing] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);

  /* Paper experiment */
  const [paperCash, setPaperCash] = useState("100000");
  const [paperFee, setPaperFee] = useState("5");
  const [paperSlip, setPaperSlip] = useState("5");
  const [paperBusy, setPaperBusy] = useState(false);
  const [paperError, setPaperError] = useState<string | null>(null);
  const [paperAccount, setPaperAccount] = useState<any | null>(null);
  const formRef = useRef<HTMLDivElement>(null);

  const loadHistory = useCallback(async (selectFirst = false) => {
    try {
      const res = await api<{ runs: LabRunRow[] }>("/api/agents/strategy-lab?limit=30", { timeoutMs: 20000 });
      const rows = res.runs || [];
      setHistory(rows);
      setHistoryLoaded(true);
      if (selectFirst) {
        let urlKey: string | null = null;
        try { urlKey = new URLSearchParams(window.location.search).get("run"); } catch { urlKey = null; }
        const pick = urlKey || rows[0]?.run_key || null;
        if (pick) setRunKey((prev) => prev || pick);
      }
    } catch {
      setHistoryLoaded(true);
    }
  }, []);

  useEffect(() => {
    void loadHistory(true);
  }, [loadHistory]);

  /* Default instrument selection once the roster arrives. */
  const instrumentGroups = roster?.instruments || [];
  useEffect(() => {
    if (!roster || symbolsTouched || symbols.length) return;
    const available = new Set(instrumentGroups.flatMap((g) => g.symbols.map((s) => s.symbol)));
    const defaults = ["NVDA", "MSFT", "AMD"].filter((s) => available.has(s));
    if (defaults.length) setSymbols(defaults);
  }, [roster, symbolsTouched, symbols.length, instrumentGroups]);

  /* Load the active run whenever its key changes. */
  useEffect(() => {
    if (!runKey) { setRun(null); return; }
    let alive = true;
    setLoadingRun(true);
    api<RunDetail>(`/api/agents/strategy-lab/${encodeURIComponent(runKey)}`, { timeoutMs: 25000 })
      .then((detail) => { if (alive) { setRun(detail); setError(null); } })
      .catch((err) => { if (alive) setError(errText(err)); })
      .finally(() => { if (alive) setLoadingRun(false); });
    return () => { alive = false; };
  }, [runKey]);

  const active = Boolean(run && ACTIVE_STATUSES.includes(run.status));

  /* Poll while the run is in flight (and while the selected run is still loading). */
  useEffect(() => {
    if (!runKey || !active) return;
    const id = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      api<RunDetail>(`/api/agents/strategy-lab/${encodeURIComponent(runKey)}`, { timeoutMs: 25000 })
        .then((detail) => { setRun(detail); setLiveTick((v) => v + 1); })
        .catch(() => undefined);
    }, 1000);
    return () => clearInterval(id);
  }, [runKey, active]);

  /* Refresh history when a run reaches a terminal state. */
  useEffect(() => {
    if (!run || ACTIVE_STATUSES.includes(run.status)) return;
    void loadHistory(false);
  }, [run?.run_key, run?.status, loadHistory]);

  /* Prefill paper experiment inputs from the completed backtest cost model. */
  const sr: StrategyResearch | null = (run?.strategy_research as StrategyResearch | null) || null;
  const bt: BacktestResult | null = sr?.backtest || null;
  useEffect(() => {
    if (!bt) return;
    setPaperCash(String(bt.initial_capital ?? 100000));
    setPaperFee(String(bt.costs?.fee_bps ?? 5));
    setPaperSlip(String(bt.costs?.slippage_bps ?? 5));
    setPaperAccount(null);
    setPaperError(null);
  }, [run?.run_key, bt?.initial_capital, bt?.costs?.fee_bps, bt?.costs?.slippage_bps]);

  const pickRun = (key: string) => {
    setRunKey(key);
    setCompare(null);
    setError(null);
    setPaperAccount(null);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("run", key);
      window.history.replaceState(null, "", url.toString());
    }
  };

  const toggleSymbol = (sym: string) => {
    setSymbolsTouched(true);
    setSymbols((prev) => (prev.includes(sym) ? prev.filter((s) => s !== sym) : prev.length >= 6 ? prev : [...prev, sym]));
  };

  const launch = async () => {
    setError(null);
    const q = prompt.trim();
    if (q.length < 3) { setError("Write a short research brief (at least 3 characters)."); return; }
    const stop = Number(stopLoss); const pos = Number(positionPct); const cap = Number(capital); const fee = Number(feeBps); const slip = Number(slipBps);
    if (!(stop >= 1 && stop <= 20)) { setError("Stop loss must be between 1% and 20%."); return; }
    if (!(pos >= 1 && pos <= 100)) { setError("Position size must be between 1% and 100%."); return; }
    if (!(cap >= 100 && cap <= 1_000_000_000)) { setError("Initial capital must be between 100 and 1,000,000,000."); return; }
    if (!(fee >= 0 && fee <= 500) || !(slip >= 0 && slip <= 500)) { setError("Fee and slippage must be between 0 and 500 bps."); return; }
    setDeveloping(true);
    try {
      const res = await api<RunDetail>("/api/agents/strategy-lab/develop", {
        method: "POST",
        timeoutMs: 30000,
        body: {
          prompt: q,
          symbols,
          timeframe,
          risk: { stop_loss_pct: stop, position_pct: pos },
          initial_capital: cap,
          fee_bps: fee,
          slippage_bps: slip,
          depth,
        },
      });
      setPaperAccount(null);
      setCompare(null);
      setRun(res);
      setRunKey(res.run_key);
      setLiveTick((v) => v + 1);
      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        url.searchParams.set("run", res.run_key);
        window.history.replaceState(null, "", url.toString());
      }
      void loadHistory(false);
    } catch (err) {
      setError(errText(err));
    } finally {
      setDeveloping(false);
    }
  };

  const toggleCompare = (key: string) => {
    setCompareError(null);
    setCompareKeys((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : prev.length >= 4 ? prev : [...prev, key]));
  };

  const runCompare = async () => {
    if (compareKeys.length < 2) return;
    setComparing(true);
    setCompareError(null);
    try {
      const res = await api<{ rows: any[]; note?: string }>(`/api/agents/strategy-lab/compare?runs=${encodeURIComponent(compareKeys.join(","))}`, { timeoutMs: 20000 });
      setCompare(res);
    } catch (err) {
      setCompareError(errText(err));
    } finally {
      setComparing(false);
    }
  };

  const createPaper = async () => {
    if (!sr || !run) return;
    setPaperBusy(true);
    setPaperError(null);
    try {
      const name = `AI Lab · ${(sr.spec?.name || "Strategy").slice(0, 70)} · ${run.run_key}`.slice(0, 120);
      const cash = Number(paperCash); const fee = Number(paperFee); const slip = Number(paperSlip);
      if (!(cash >= 100 && cash <= 1_000_000_000)) throw new Error("Starting cash must be between 100 and 1,000,000,000.");
      if (!(fee >= 0 && fee <= 500) || !(slip >= 0 && slip <= 500)) throw new Error("Fee and slippage must be between 0 and 500 bps for a paper account.");
      const res = await api<any>("/api/paper/accounts", { method: "POST", body: { name, starting_cash: cash, fee_bps: fee, slippage_bps: slip }, timeoutMs: 20000 });
      setPaperAccount(res.account || res);
    } catch (err) {
      setPaperError(errText(err));
    } finally {
      setPaperBusy(false);
    }
  };

  /* Derived report pieces */
  const metrics = bt?.metrics || null;
  const gates = sr?.quality_gates || bt?.quality_gates || null;
  const gateList = gateListOf(gates);
  const passedCount = gates?.passed_count ?? gateList.filter((g) => g.passed).length;
  const overfit = sr?.overfitting || bt?.overfitting || null;
  const weaknesses: any[] = Array.isArray(bt?.weaknesses) ? bt!.weaknesses! : [];
  const backtestRunId = sr?.backtest_run_id ?? run?.backtest_run_id ?? bt?.backtest_run_id ?? null;
  const strategyId = sr?.strategy_id ?? run?.strategy_id ?? sr?.strategy?.id ?? null;
  const trades: BacktestTrade[] = Array.isArray(bt?.trades) ? bt!.trades! : [];
  const equity = Array.isArray(bt?.equity) ? bt!.equity! : [];
  const executionTask = (run?.tasks || []).find((t) => t.agent_id === "execution_agent" && (t.output as any)?.execution);
  const execution = (executionTask?.output as any)?.execution || null;
  const tasks = run?.tasks || [];
  const doneTasks = tasks.filter((t) => t.status === "completed").length;
  const runningTasks = tasks.filter((t) => t.status === "running" || t.status === "retrying" || t.status === "queued");
  const historyKey = runKey;

  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-4" data-testid="strategy-lab" data-live-tick={liveTick}>
      <Masthead
        kicker="AI Strategy Lab"
        title={<>Strategy research that <span className="text-[#8ea9ff]">shows its work</span></>}
        subtitle="The agent team turns a brief into a testable hypothesis, entry and exit rules, stops and sizing, then challenges it with fees, slippage, out-of-sample and walk-forward tests. Every candidate stays unvalidated."
        meta={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1.5"><FlaskConical size={12} className="text-[#8ea9ff]" />Research only</span>
            <span className="text-white/20">·</span>
            <span>Paper trading is a separate experiment</span>
            <span className="text-white/20">·</span>
            <span>Live execution is off by default</span>
          </span>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/intelligence" className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.05] px-3 py-2 text-[12px] font-medium text-[#dce5fa] hover:bg-white/[0.09]">
              <Sparkles size={13} /> Command Center
            </Link>
            <Link href="/strategy" className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.05] px-3 py-2 text-[12px] font-medium text-[#dce5fa] hover:bg-white/[0.09]">
              <Layers size={13} /> Strategy Builder <ArrowUpRight size={11} />
            </Link>
          </div>
        }
      />

      <div className="grid gap-4 xl:grid-cols-[400px_minmax(0,1fr)]">
        {/* ── Left: brief + history ─────────────────────────────────────────── */}
        <div className="min-w-0 space-y-4">
          <section ref={formRef} className="relative overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-br from-[#0a1222]/95 via-[#070c18]/95 to-[#0b1020]/95 p-4 shadow-[0_20px_60px_-30px_rgba(0,0,0,0.9)]">
            <div className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full bg-[#8ea9ff]/10 blur-3xl" />
            <div className="relative space-y-3">
              <div>
                <h2 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#8ea9ff]"><Target size={13} />New research brief</h2>
                <p className="mt-1 text-[11px] leading-relaxed text-[#8a98b5]">The Strategy Development agent proposes a hypothesis and rules. Backtesting, Risk Management, Market/Macro and the Chief challenge it. Weak gates trigger one revision round.</p>
              </div>
              <label className="block text-[9.5px] font-semibold uppercase tracking-[0.12em] text-[#8391ae]">Brief
                <textarea
                  data-testid="lab-prompt"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  rows={3}
                  maxLength={600}
                  placeholder="e.g. Find promising opportunities in the technology sector and develop a strategy."
                  className="mt-1 w-full resize-y rounded-xl border border-white/12 bg-black/35 px-3 py-2 text-[12.5px] leading-relaxed text-[#f0f4ff] placeholder:text-[#65728f] focus:border-[#8ea9ff]/55 focus:outline-none"
                />
              </label>

              {/* Instruments */}
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[9.5px] font-semibold uppercase tracking-[0.12em] text-[#8391ae]">Instruments <span className="font-normal normal-case tracking-normal text-[#66738f]">· up to 6</span></span>
                  <div className="flex flex-wrap gap-1">
                    {symbols.map((s) => (
                      <span key={s} className="inline-flex items-center gap-1 rounded-md border border-[#8ea9ff]/35 bg-[#8ea9ff]/10 px-1.5 py-[2px] font-mono text-[10px] font-semibold text-[#c7d4ff]">
                        {s}
                        <button type="button" onClick={() => toggleSymbol(s)} aria-label={`Remove ${s}`} className="text-[#8ea9ff]/70 hover:text-white"><X size={9} /></button>
                      </span>
                    ))}
                    {!symbols.length && <span className="text-[10px] text-[#66738f]">Sector brief will choose focus names</span>}
                  </div>
                </div>
                <button type="button" onClick={() => setShowInstruments((v) => !v)} aria-expanded={showInstruments} className="mt-1.5 inline-flex items-center gap-1 rounded-lg border border-white/12 bg-white/[0.04] px-2 py-1 text-[10.5px] font-medium text-[#c5d0e8] hover:bg-white/[0.08]">
                  <Plus size={11} /> {showInstruments ? "Hide instruments" : "Choose instruments"}
                </button>
                {showInstruments && (
                  <div className="mt-2 max-h-[210px] space-y-2 overflow-y-auto rounded-xl border border-white/8 bg-black/25 p-2">
                    {rosterState.loading && !instrumentGroups.length && <p className="flex items-center gap-1.5 text-[11px] text-[#8a98b5]"><Loader2 size={11} className="animate-spin" /> Loading tracked instruments…</p>}
                    {instrumentGroups.map((g) => (
                      <div key={g.group}>
                        <p className="mb-1 text-[9px] font-semibold uppercase tracking-[0.14em] text-[#7c8aa8]">{g.group}</p>
                        <div className="flex flex-wrap gap-1">
                          {g.symbols.map((s) => {
                            const on = symbols.includes(s.symbol);
                            return (
                              <button key={s.symbol} type="button" onClick={() => toggleSymbol(s.symbol)} aria-pressed={on} title={s.name} className={`rounded-md border px-1.5 py-[3px] font-mono text-[10px] transition-colors ${on ? "border-[#8ea9ff]/50 bg-[#8ea9ff]/15 text-[#c7d4ff]" : "border-white/10 bg-white/[0.03] text-[#a9b6d2] hover:border-white/25 hover:text-white"}`}>
                                {s.symbol}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Constraints */}
              <div className="grid grid-cols-3 gap-2">
                <label className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-[#8391ae]">Timeframe
                  <select data-testid="lab-timeframe" value={timeframe} onChange={(e) => setTimeframe(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-[#111626] px-2 py-1.5 font-mono text-[11.5px] font-medium normal-case tracking-normal text-[#eef3ff] focus:border-[#8ea9ff]/55 focus:outline-none">
                    {TIMEFRAMES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </label>
                <label className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-[#8391ae]">Stop loss %
                  <input data-testid="lab-stop" type="number" min={1} max={20} step="0.5" value={stopLoss} onChange={(e) => setStopLoss(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-black/35 px-2 py-1.5 font-mono text-[11.5px] text-[#eef3ff] focus:border-[#8ea9ff]/55 focus:outline-none" />
                </label>
                <label className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-[#8391ae]">Position size %
                  <input data-testid="lab-position" type="number" min={1} max={100} step="5" value={positionPct} onChange={(e) => setPositionPct(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-black/35 px-2 py-1.5 font-mono text-[11.5px] text-[#eef3ff] focus:border-[#8ea9ff]/55 focus:outline-none" />
                </label>
                <label className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-[#8391ae]">Capital (USD)
                  <input data-testid="lab-capital" type="number" min={100} step="1000" value={capital} onChange={(e) => setCapital(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-black/35 px-2 py-1.5 font-mono text-[11.5px] text-[#eef3ff] focus:border-[#8ea9ff]/55 focus:outline-none" />
                </label>
                <label className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-[#8391ae]">Fee bps
                  <input data-testid="lab-fee" type="number" min={0} max={500} step="0.5" value={feeBps} onChange={(e) => setFeeBps(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-black/35 px-2 py-1.5 font-mono text-[11.5px] text-[#eef3ff] focus:border-[#8ea9ff]/55 focus:outline-none" />
                </label>
                <label className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-[#8391ae]">Slippage bps
                  <input data-testid="lab-slippage" type="number" min={0} max={500} step="0.5" value={slipBps} onChange={(e) => setSlipBps(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-black/35 px-2 py-1.5 font-mono text-[11.5px] text-[#eef3ff] focus:border-[#8ea9ff]/55 focus:outline-none" />
                </label>
              </div>
              <div className="flex items-end gap-2">
                <label className="flex-1 text-[9.5px] font-semibold uppercase tracking-[0.1em] text-[#8391ae]">Depth
                  <select value={depth} onChange={(e) => setDepth(e.target.value as "fast" | "standard" | "deep")} className="mt-1 w-full rounded-lg border border-white/12 bg-[#111626] px-2 py-1.5 text-[11.5px] font-medium normal-case tracking-normal text-[#eef3ff] focus:border-[#8ea9ff]/55 focus:outline-none">
                    <option value="fast">Fast</option><option value="standard">Standard</option><option value="deep">Deep</option>
                  </select>
                </label>
                <button type="button" data-testid="lab-launch" onClick={launch} disabled={developing} className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#8ea9ff] px-4 py-2.5 text-[12.5px] font-semibold text-[#05060c] transition-colors hover:bg-[#a8bcff] disabled:cursor-not-allowed disabled:opacity-45">
                  {developing ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />} {developing ? "Starting research…" : "Develop & test strategy"}
                </button>
              </div>
              <p className="text-[9.5px] leading-snug text-[#7c8aa8]">Fees and slippage are applied to every simulated fill. Capital, stop and size feed both the backtest and the saved strategy definition.</p>
              {error && <p className="flex items-start gap-2 rounded-lg border border-[#f6607c]/30 bg-[#f6607c]/10 px-2.5 py-2 text-[11px] leading-relaxed text-[#ffc2cf]" role="alert"><AlertTriangle size={12} className="mt-[1px] shrink-0" />{error}</p>}
            </div>
          </section>

          {/* History */}
          <section className="rounded-2xl border border-white/8 bg-white/[0.02] p-3.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[#8d9bb8]"><History size={11} />Research history <span className="font-normal normal-case tracking-normal text-[#66738f]">· {history.length}</span></h2>
              <button
                type="button"
                onClick={runCompare}
                disabled={compareKeys.length < 2 || comparing}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#a08fff]/40 bg-[#a08fff]/12 px-2.5 py-1.5 text-[10.5px] font-semibold text-[#d4cbff] hover:bg-[#a08fff]/20 disabled:cursor-not-allowed disabled:opacity-40"
                title="Select 2–4 runs to compare side by side"
              >
                {comparing ? <Loader2 size={11} className="animate-spin" /> : <Scale size={11} />} Compare {compareKeys.length ? `(${compareKeys.length})` : ""}
              </button>
            </div>
            {compareError && <p className="mb-2 rounded-lg border border-[#f6607c]/30 bg-[#f6607c]/10 px-2.5 py-1.5 text-[10.5px] text-[#ffc2cf]">{compareError}</p>}
            {!historyLoaded ? (
              <p className="flex items-center gap-2 py-2 text-[11.5px] text-[#8a98b5]"><Loader2 size={12} className="animate-spin" /> Loading research history…</p>
            ) : history.length === 0 ? (
              <p className="py-2 text-[11.5px] leading-relaxed text-[#8a98b5]">No strategy research yet. Send your first brief above. The team will produce a hypothesis, rules, a cost-aware backtest, risk challenge, gates and a report.</p>
            ) : (
              <ul className="space-y-1.5">
                {history.map((h) => {
                  const selected = h.run_key === historyKey;
                  const c = STATUS_COLOR[h.status] || "#94a0ba";
                  const rowSr = h.strategy_research || null;
                  const rowReturn = rowSr?.backtest?.metrics?.full?.net_return_pct;
                  const inCompare = compareKeys.includes(h.run_key);
                  return (
                    <li key={h.run_key}>
                      <div className={`flex items-start gap-2 rounded-xl border px-2.5 py-2 transition-colors ${selected ? "border-[#8ea9ff]/45 bg-[#8ea9ff]/[0.06]" : "border-white/8 bg-black/20 hover:border-white/20"}`}>
                        <input
                          type="checkbox"
                          checked={inCompare}
                          onChange={() => toggleCompare(h.run_key)}
                          disabled={!inCompare && compareKeys.length >= 4}
                          aria-label={`Select ${h.run_key} for comparison`}
                          className="mt-1 h-3.5 w-3.5 shrink-0 accent-[#a08fff] disabled:opacity-30"
                        />
                        <button type="button" onClick={() => pickRun(h.run_key)} className="min-w-0 flex-1 text-left" aria-pressed={selected} data-testid={`lab-history-${h.run_key}`}>
                          <span className="flex items-center gap-1.5">
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: c }} />
                            <span className="truncate text-[11.5px] font-medium text-[#e8eeff]">{rowSr?.spec?.name || h.query}</span>
                          </span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[9.5px] text-[#7c8aa8]">
                            <span className="font-semibold uppercase tracking-[0.08em]" style={{ color: c }}>{h.status}</span>
                            <span>·</span><span className="font-mono">{h.run_key}</span>
                            {rowSr?.spec?.test_instrument && (<><span>·</span><span className="font-mono text-[#a9b6d2]">{rowSr.spec.test_instrument}</span></>)}
                            {rowReturn !== undefined && rowReturn !== null && (<><span>·</span><span className={toneForPct(rowReturn)}>{pct(rowReturn)}</span></>)}
                            {h.created_at && (<><span>·</span><span>{relativeTime(h.created_at)}</span></>)}
                          </span>
                        </button>
                        <ChevronRight size={12} className={`mt-1 shrink-0 ${selected ? "text-[#8ea9ff]" : "text-[#54617e]"}`} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        {/* ── Right: report workspace ───────────────────────────────────────── */}
        <div className="min-w-0 space-y-4">
          {/* Compare panel */}
          {compare && (
            <Panel
              title="Run comparison"
              icon={<Scale size={12} />}
              right={<button type="button" onClick={() => setCompare(null)} className="rounded-lg border border-white/12 px-2 py-1 text-[10.5px] text-[#a9b6d2] hover:bg-white/[0.06]">Close</button>}
            >
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] border-collapse text-left text-[11px]">
                  <thead>
                    <tr className="border-b border-white/10 text-[9.5px] uppercase tracking-[0.12em] text-[#7c8aa8]">
                      <th className="py-1.5 pr-2 font-semibold">Run</th><th className="px-2 py-1.5 font-semibold">Symbol / TF</th><th className="px-2 py-1.5 font-semibold">Verdict</th>
                      <th className="px-2 py-1.5 text-right font-semibold">Full return</th><th className="px-2 py-1.5 text-right font-semibold">Max DD</th><th className="px-2 py-1.5 text-right font-semibold">Sharpe</th>
                      <th className="px-2 py-1.5 text-right font-semibold">OOS return</th><th className="px-2 py-1.5 text-right font-semibold">WF return</th><th className="px-2 py-1.5 text-right font-semibold">Trades</th><th className="py-1.5 pl-2 text-right font-semibold">Gates</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(compare.rows || []).map((r) => (
                      <tr key={r.run_key} className="border-b border-white/5 align-top">
                        <td className="py-2 pr-2"><p className="font-medium text-[#eef3ff]">{r.name || r.run_key}</p><p className="font-mono text-[9.5px] text-[#7c8aa8]">{r.run_key}</p></td>
                        <td className="px-2 py-2 font-mono text-[10.5px] text-[#c5d0e8]">{r.symbol || "—"} · {r.timeframe || "—"}</td>
                        <td className="px-2 py-2 text-[10.5px] text-[#ffd08c]">{r.verdict_label || "Not validated"}</td>
                        <td className={`px-2 py-2 text-right font-mono ${toneForPct(r.full?.net_return_pct)}`}>{pct(r.full?.net_return_pct)}</td>
                        <td className="px-2 py-2 text-right font-mono text-[#ffb3c4]">{r.full?.max_drawdown_pct !== undefined && r.full?.max_drawdown_pct !== null ? `-${Math.abs(Number(r.full.max_drawdown_pct)).toFixed(2)}%` : "—"}</td>
                        <td className="px-2 py-2 text-right font-mono text-[#dce5fa]">{ratio(r.full?.sharpe_ratio)}</td>
                        <td className={`px-2 py-2 text-right font-mono ${toneForPct(r.out_of_sample?.net_return_pct)}`}>{pct(r.out_of_sample?.net_return_pct)}</td>
                        <td className={`px-2 py-2 text-right font-mono ${toneForPct(r.walk_forward?.net_return_pct)}`}>{pct(r.walk_forward?.net_return_pct)}</td>
                        <td className="px-2 py-2 text-right font-mono text-[#dce5fa]">{r.full?.trade_count ?? "—"}</td>
                        <td className="py-2 pl-2 text-right font-mono text-[10.5px] text-[#c5d0e8]">{r.quality_gates?.passed_count ?? gateListOf(r.quality_gates).filter((g: any) => g.passed).length}/{r.quality_gates?.total ?? (gateListOf(r.quality_gates).length || "—")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-[10px] leading-snug text-[#7c8aa8]">{compare.note || "All rows are research candidates. None is validated or profitable by agent recommendation."}</p>
            </Panel>
          )}

          {!runKey && !loadingRun && (
            <section className="rounded-2xl border border-dashed border-white/12 bg-white/[0.015] p-6">
              <div className="mx-auto max-w-[560px] text-center">
                <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-[#8ea9ff]/30 bg-[#8ea9ff]/10 text-[#8ea9ff]"><FlaskConical size={22} /></span>
                <h2 className="mt-3 text-[18px] font-semibold text-[#f0f4ff]">Start with a research brief</h2>
                <p className="mt-1.5 text-[12px] leading-relaxed text-[#93a1bf]">The agent team follows a fixed, auditable pipeline. Each stage is visible in the 3D Command Center and on the process timeline.</p>
              </div>
              <ol className="mx-auto mt-5 grid max-w-[720px] gap-2 sm:grid-cols-2">
                {[
                  ["1", "Opportunity & hypothesis", "Market, Technical, Fundamental, Macro and News agents scan real data and propose why an edge might exist."],
                  ["2", "Rules, stops & sizing", "Strategy Development writes entry and exit rules, stop loss, position size and risk limits."],
                  ["3", "Backtest with costs", "Fees and slippage are applied to every fill. Results are split into in-sample, out-of-sample and walk-forward windows."],
                  ["4", "Benchmark & challenge", "Risk Management, Portfolio and macro agents challenge the result, check conflicts and list weaknesses."],
                  ["5", "Overfitting & gates", "Quality gates and an overfitting score decide whether one revision round is needed."],
                  ["6", "Saved candidate & report", "The strategy is saved as a research candidate, never validated. Paper testing is a separate step."],
                ].map(([n, t, d]) => (
                  <li key={n} className="flex items-start gap-2.5 rounded-xl border border-white/8 bg-black/20 p-2.5">
                    <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-[#8ea9ff]/35 bg-[#8ea9ff]/10 font-mono text-[10px] font-semibold text-[#8ea9ff]">{n}</span>
                    <span><span className="block text-[11.5px] font-medium text-[#e8eeff]">{t}</span><span className="mt-0.5 block text-[10.5px] leading-relaxed text-[#8a98b5]">{d}</span></span>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {loadingRun && !run && (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/8 bg-white/[0.02] p-10 text-[12px] text-[#93a1bf]"><Loader2 size={15} className="animate-spin text-[#8ea9ff]" /> Loading research run…</div>
          )}

          {run && active && (
            <section className="relative overflow-hidden rounded-2xl border border-[#8ea9ff]/25 bg-[#8ea9ff]/[0.04] p-4" data-testid="lab-progress">
              <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-[#8ea9ff]/10 blur-3xl" />
              <div className="relative">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 text-[13.5px] font-semibold text-[#eef3ff]"><Loader2 size={15} className="animate-spin text-[#8ea9ff]" /> Agents are working on this research run</h2>
                  <span className="rounded-full border border-white/12 bg-black/35 px-2 py-[3px] font-mono text-[10px] text-[#c5d0e8]">{run.run_key}</span>
                </div>
                <p className="mt-1 text-[11.5px] leading-relaxed text-[#a9b6d2]">{run.query}</p>
                <div className="mt-3">
                  <div className="mb-1 flex items-center justify-between text-[10px] text-[#8a98b5]"><span>{doneTasks}/{Math.max(tasks.length, 1)} tasks completed</span><span>{run.status === "paused" ? "Paused" : run.status === "queued" ? "Queued" : `${runningTasks.length} in flight`}</span></div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-white/8"><div className="h-full rounded-full bg-[#8ea9ff] transition-all duration-500" style={{ width: `${Math.max(4, (doneTasks / Math.max(tasks.length, 1)) * 100)}%` }} /></div>
                </div>
                {runningTasks.length > 0 && (
                  <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
                    {runningTasks.slice(0, 6).map((t) => (
                      <li key={t.id} className="flex items-start gap-2 rounded-lg border border-white/8 bg-black/25 px-2.5 py-1.5">
                        {t.status === "queued" ? <Clock size={11} className="mt-[2px] shrink-0 text-[#7a9cff]" /> : <Loader2 size={11} className="mt-[2px] shrink-0 animate-spin text-[#8ea9ff]" />}
                        <span className="min-w-0"><span className="block truncate text-[11px] font-medium text-[#e8eeff]">{t.title}</span><span className="block text-[9.5px] text-[#7c8aa8]">{t.agent_name} · {t.status}</span></span>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-3 text-[10.5px] text-[#8a98b5]">Progress updates every second. You can also watch this run live in the <Link href={`/intelligence?run=${encodeURIComponent(run.run_key)}`} className="font-medium text-[#c7d4ff] hover:underline">AI Command Center</Link>.</p>
              </div>
            </section>
          )}

          {run && !active && !sr && (
            <section className="rounded-2xl border border-[#f6607c]/30 bg-[#f6607c]/[0.06] p-4" role="alert">
              <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[#ffc2d4]"><AlertTriangle size={15} /> {run.status === "cancelled" ? "Research run cancelled" : "Research run failed"}</h2>
              <p className="mt-1 text-[11.5px] leading-relaxed text-[#e3b8c7]">{run.error || "The pipeline stopped before it produced a strategy research result. Open the Command Center to inspect tasks and retry failed work."}</p>
              <Link href={`/intelligence?run=${encodeURIComponent(run.run_key)}`} className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1.5 text-[11px] font-semibold text-[#eef3ff] hover:bg-white/[0.1]">Open run in Command Center <ArrowUpRight size={11} /></Link>
            </section>
          )}

          {run && !active && sr && (
            <>
              {/* Verdict banner */}
              <section className="relative overflow-hidden rounded-2xl border border-[#f5b83a]/30 bg-gradient-to-br from-[#201607]/90 via-[#120e14]/95 to-[#0b0d18]/95 p-4" data-testid="lab-verdict" data-validation-status={sr.validation_status || "not_validated"}>
                <div className="pointer-events-none absolute -right-16 -top-20 h-64 w-64 rounded-full bg-[#f5b83a]/12 blur-3xl" />
                <div className="relative">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <span className="mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-[#f5b83a]/40 bg-[#f5b83a]/12 text-[#ffd08c]"><FlaskConical size={18} /></span>
                      <div className="min-w-0">
                        <p className="text-[9.5px] font-semibold uppercase tracking-[0.18em] text-[#ffd08c]">Verdict · research candidate</p>
                        <h2 className="mt-0.5 text-[19px] font-semibold leading-tight text-[#fff3dd]">{sr.verdict_label || "Not validated — quality gates not passed"}</h2>
                        <p className="mt-1 text-[11.5px] leading-relaxed text-[#cbb896]">{sr.disclaimer || bt?.disclaimer || "This is a research output from automated agents. It is not investment advice and it is not validated for live trading."}</p>
                      </div>
                    </div>
                    <span className="shrink-0 rounded-lg border border-[#f5b83a]/35 bg-[#f5b83a]/10 px-2.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#ffd08c]">Not validated</span>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5 text-[10px]">
                    <span className="rounded-md border border-white/10 bg-black/30 px-2 py-1 text-[#c5d0e8]">Validation status <span className="font-mono text-[#eef3ff]">{sr.validation_status || "not_validated"}</span></span>
                    <span className="rounded-md border border-white/10 bg-black/30 px-2 py-1 text-[#c5d0e8]">Quality gates <span className={`font-mono font-semibold ${gates?.passed ? "text-[#40d694]" : "text-[#ffb3c4]"}`}>{passedCount}/{gateList.length || gates?.total || 0} passed</span></span>
                    <span className="rounded-md border border-white/10 bg-black/30 px-2 py-1 text-[#c5d0e8]">Revision round <span className="font-mono text-[#eef3ff]">{sr.revision_round ?? sr.spec?.revision_round ?? 0}</span></span>
                    {overfit && <span className="rounded-md border border-white/10 bg-black/30 px-2 py-1 text-[#c5d0e8]">Overfitting <span className="font-semibold text-[#eef3ff]">{overfit.level || "—"}</span>{overfit.score !== undefined ? ` (${Number(overfit.score).toFixed(2)})` : ""}</span>}
                    <span className="rounded-md border border-[#a08fff]/25 bg-[#a08fff]/10 px-2 py-1 text-[#cfc4ff]">Research only</span>
                    <span className="rounded-md border border-white/10 bg-black/30 px-2 py-1 text-[#c5d0e8]">Paper trading: separate</span>
                    <span className="rounded-md border border-white/10 bg-black/30 px-2 py-1 text-[#c5d0e8]">Live execution: {execution?.mode ? String(execution.mode).replace(/_/g, " ") : "off by default"}</span>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {run.report_id && <Link href="/reports" className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.05] px-2.5 py-1.5 text-[11px] font-semibold text-[#dce5fa] hover:bg-white/[0.09]"><FileText size={12} /> Report #{run.report_id} <ArrowUpRight size={11} /></Link>}
                    {strategyId && <Link href="/strategy" className="inline-flex items-center gap-1.5 rounded-lg border border-[#8ea9ff]/35 bg-[#8ea9ff]/10 px-2.5 py-1.5 text-[11px] font-semibold text-[#c7d4ff] hover:bg-[#8ea9ff]/20"><Layers size={12} /> Saved strategy #{strategyId} <ArrowUpRight size={11} /></Link>}
                    {backtestRunId && <Link href="/backtest" className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.05] px-2.5 py-1.5 text-[11px] font-semibold text-[#dce5fa] hover:bg-white/[0.09]"><BarChart3 size={12} /> Backtest run #{backtestRunId}</Link>}
                    <Link href={`/intelligence?run=${encodeURIComponent(run.run_key)}`} className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.05] px-2.5 py-1.5 text-[11px] font-semibold text-[#dce5fa] hover:bg-white/[0.09]"><Sparkles size={12} /> Watch in Command Center <ArrowUpRight size={11} /></Link>
                    <span className="ml-auto font-mono text-[9.5px] text-[#66738f]">{run.run_key} · {sr.spec?.test_instrument || bt?.symbol || "—"} · {sr.spec?.timeframe || bt?.timeframe || "—"}</span>
                  </div>
                </div>
              </section>

              {/* Backtest metrics */}
              {metrics && (
                <Panel
                  title="Backtest performance"
                  icon={<BarChart3 size={12} />}
                  right={
                    <span className="text-[10px] text-[#7c8aa8]">
                      {bt?.data_source ? `${bt.data_source}${bt.is_demo ? " · demo data" : ""}` : ""}{bt?.costs ? ` · fees ${bt.costs.fee_bps} bps · slippage ${bt.costs.slippage_bps} bps` : ""}
                    </span>
                  }
                >
                  <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                    <PeriodCard label="Full period" sub={bt?.period ? `${shortDate(bt.period.from)} → ${shortDate(bt.period.to)}` : undefined} m={metrics.full} highlight />
                    <PeriodCard label="In-sample" m={metrics.in_sample} />
                    <PeriodCard label="Out-of-sample" m={metrics.out_of_sample} />
                    <PeriodCard label="Walk-forward" m={metrics.walk_forward} />
                  </div>
                  <div className="mt-2 grid gap-2 lg:grid-cols-[minmax(0,1fr)_260px]">
                    <EquityChart points={equity} />
                    <div className="rounded-xl border border-white/8 bg-black/25 p-3">
                      <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#93a1bf]"><TrendingUp size={11} />Benchmark</p>
                      {metrics.benchmark ? (
                        <div className="mt-2 space-y-1.5 text-[11px]">
                          <p className="font-medium text-[#e8eeff]">{metrics.benchmark.label || "Benchmark"}</p>
                          {([
                            ["Full period", metrics.benchmark.full_return_pct],
                            ["In-sample", metrics.benchmark.in_sample_return_pct],
                            ["Out-of-sample", metrics.benchmark.out_of_sample_return_pct],
                          ] as const).map(([k, v]) => (
                            <div key={k} className="flex items-center justify-between gap-2">
                              <span className="text-[#8a98b5]">{k}</span>
                              <span className={`font-mono ${toneForPct(v as number | undefined)}`}>{pct(v as number | undefined)}</span>
                            </div>
                          ))}
                          <div className="mt-2 border-t border-white/8 pt-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[#8a98b5]">Strategy − benchmark (full)</span>
                              <span className={`font-mono font-semibold ${toneForPct((metrics.full?.net_return_pct ?? 0) - (metrics.benchmark.full_return_pct ?? 0))}`}>
                                {pct((metrics.full?.net_return_pct ?? 0) - (metrics.benchmark.full_return_pct ?? 0))}
                              </span>
                            </div>
                            <div className="mt-1 flex items-center justify-between gap-2">
                              <span className="text-[#8a98b5]">Strategy − benchmark (OOS)</span>
                              <span className={`font-mono font-semibold ${toneForPct((metrics.out_of_sample?.net_return_pct ?? 0) - (metrics.benchmark.out_of_sample_return_pct ?? 0))}`}>
                                {pct((metrics.out_of_sample?.net_return_pct ?? 0) - (metrics.benchmark.out_of_sample_return_pct ?? 0))}
                              </span>
                            </div>
                          </div>
                          <p className="mt-2 text-[9.5px] leading-snug text-[#66738f]">Benchmark is buy-and-hold over the same windows. Past simulated performance does not predict future results.</p>
                        </div>
                      ) : <p className="mt-2 text-[11px] text-[#8a98b5]">No benchmark was recorded for this run.</p>}
                      {bt?.period && (
                        <div className="mt-3 space-y-1 border-t border-white/8 pt-2 text-[10px] text-[#8a98b5]">
                          <p>Initial capital <span className="font-mono text-[#c5d0e8]">{money(bt.initial_capital)}</span></p>
                          <p>Bars tested <span className="font-mono text-[#c5d0e8]">{bt.period.bars ?? metrics.full?.bars ?? "—"}</span> · {bt.period.timeframe || bt.timeframe || "—"}</p>
                          <p>Trade count <span className="font-mono text-[#c5d0e8]">{metrics.full?.trade_count ?? 0}</span> · Exposure <span className="font-mono text-[#c5d0e8]">{metrics.full?.exposure_pct !== undefined && metrics.full?.exposure_pct !== null ? `${Number(metrics.full.exposure_pct).toFixed(1)}%` : "—"}</span></p>
                        </div>
                      )}
                    </div>
                  </div>
                </Panel>
              )}

              {/* Hypothesis, rules, sizing */}
              <div className="grid gap-4 lg:grid-cols-2">
                <Panel title="Strategy definition" icon={<Crosshair size={12} />} right={sr.research_only === false ? null : <span className="rounded-full border border-[#a08fff]/30 bg-[#a08fff]/10 px-2 py-[2px] text-[9px] font-semibold uppercase tracking-[0.1em] text-[#cfc4ff]">Research only</span>}>
                  {sr.spec ? (
                    <div className="space-y-2.5">
                      <div>
                        <p className="text-[14px] font-semibold text-[#f0f4ff]">{sr.spec.name}</p>
                        <p className="mt-0.5 text-[10.5px] text-[#8a98b5]">Template · {sr.spec.template_name || sr.spec.template_key} · v{sr.spec.revision_round ?? 0} revision{sr.spec.revision_round === 1 ? "" : "s"}</p>
                        {sr.spec.description && <p className="mt-1 text-[11px] leading-relaxed text-[#a9b6d2]">{sr.spec.description}</p>}
                      </div>
                      <div className="rounded-xl border border-white/8 bg-black/25 p-2.5">
                        <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#8ea9ff]">Hypothesis</p>
                        <p className="mt-1 text-[11.5px] leading-relaxed text-[#e8eeff]">{sr.spec.hypothesis}</p>
                        {sr.spec.why_interesting && <p className="mt-1.5 text-[10.5px] leading-relaxed text-[#93a1bf]">{sr.spec.why_interesting}</p>}
                      </div>
                      <dl className="grid grid-cols-2 gap-1.5 text-[10.5px] sm:grid-cols-3">
                        {[
                          ["Instruments", (sr.spec.instruments || []).join(", ") || "—"],
                          ["Test instrument", sr.spec.test_instrument || "—"],
                          ["Timeframe", sr.spec.timeframe || "—"],
                          ["Stop loss", `${sr.spec.stop_loss_pct}%`],
                          ["Take profit", sr.spec.take_profit_pct !== undefined && sr.spec.take_profit_pct !== null ? `${sr.spec.take_profit_pct}%` : "Rule-based"],
                          ["Position size", `${sr.spec.position_pct}%`],
                        ].map(([k, v]) => (
                          <div key={k} className="rounded-lg border border-white/6 bg-black/20 px-2 py-1.5">
                            <dt className="text-[9px] font-semibold uppercase tracking-[0.1em] text-[#7c8aa8]">{k}</dt>
                            <dd className="mt-0.5 break-words font-medium text-[#e8eeff]">{v}</dd>
                          </div>
                        ))}
                      </dl>
                      {sr.spec.sizing_rule && <p className="text-[10.5px] leading-relaxed text-[#93a1bf]"><span className="font-semibold text-[#c5d0e8]">Sizing rule:</span> {sr.spec.sizing_rule}</p>}
                      {sr.spec.status_note && <p className="rounded-lg border border-[#f5b83a]/20 bg-[#f5b83a]/[0.06] px-2.5 py-1.5 text-[10.5px] leading-relaxed text-[#ffd79a]">{sr.spec.status_note}</p>}
                    </div>
                  ) : <p className="text-[11.5px] text-[#8a98b5]">No strategy definition recorded.</p>}
                </Panel>

                <div className="space-y-4">
                  <Panel title="Entry & exit rules" icon={<Layers size={12} />}>
                    {sr.spec ? (
                      <div className="grid gap-2.5 sm:grid-cols-2">
                        <div>
                          <p className="mb-1 flex items-center gap-1.5 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#40d694]"><TrendingUp size={11} />Entry</p>
                          <ul className="space-y-1">
                            {(sr.spec.entry_rules || []).map((r, i) => <li key={i} className="flex items-start gap-1.5 rounded-lg border border-white/6 bg-black/20 px-2 py-1.5 text-[11px] leading-snug text-[#c7d2eb]"><span className="mt-[5px] h-1 w-1 shrink-0 rounded-full bg-[#40d694]" />{r}</li>)}
                          </ul>
                        </div>
                        <div>
                          <p className="mb-1 flex items-center gap-1.5 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#ffb3c4]"><TrendingDown size={11} />Exit</p>
                          <ul className="space-y-1">
                            {(sr.spec.exit_rules || []).map((r, i) => <li key={i} className="flex items-start gap-1.5 rounded-lg border border-white/6 bg-black/20 px-2 py-1.5 text-[11px] leading-snug text-[#c7d2eb]"><span className="mt-[5px] h-1 w-1 shrink-0 rounded-full bg-[#f6607c]" />{r}</li>)}
                          </ul>
                        </div>
                      </div>
                    ) : <p className="text-[11.5px] text-[#8a98b5]">No rules recorded.</p>}
                  </Panel>

                  {/* Risk challenge */}
                  <Panel title="Risk challenge & agent disagreement" icon={<ShieldAlert size={12} />}>
                    {sr.risk_challenge ? (
                      <div className="space-y-2">
                        <p className="text-[11.5px] font-medium leading-relaxed text-[#eef3ff]">{sr.risk_challenge.headline || "Risk Management reviewed the proposal."}</p>
                        {sr.risk_challenge.stance && <span className="inline-block rounded-full border border-[#f5b83a]/30 bg-[#f5b83a]/10 px-2 py-[2px] text-[9.5px] font-semibold uppercase tracking-[0.1em] text-[#ffd08c]">Stance · {String(sr.risk_challenge.stance).replace("_", " ")}</span>}
                        {Array.isArray(sr.risk_challenge.risks) && sr.risk_challenge.risks.length > 0 && (
                          <ul className="list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-[#e3d2b3]">{sr.risk_challenge.risks.slice(0, 6).map((r, i) => <li key={i}>{r}</li>)}</ul>
                        )}
                      </div>
                    ) : <p className="text-[11.5px] text-[#8a98b5]">No risk challenge was recorded.</p>}
                    {(run.conflicts || []).length > 0 && (
                      <div className="mt-2.5 border-t border-white/8 pt-2">
                        <p className="mb-1 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#8d9bb8]">Conflicts detected & consolidated</p>
                        <ul className="space-y-1">
                          {(run.conflicts || []).map((c, i) => (
                            <li key={i} className="rounded-lg border border-[#f5b83a]/20 bg-[#f5b83a]/[0.06] px-2 py-1.5 text-[10.5px] leading-snug text-[#e3d2b3]">
                              <span className="font-semibold text-[#ffd79a]">{(c.agents || []).join(" vs ") || "Disagreement"}</span>{c.detail || c.type ? ` — ${c.detail || c.type}` : ""}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </Panel>
                </div>
              </div>

              {/* Gates, overfitting, weaknesses */}
              <div className="grid gap-4 lg:grid-cols-2">
                <Panel title="Quality gates" icon={<ShieldCheck size={12} />} right={<span className={`rounded-full px-2 py-[2px] text-[9.5px] font-semibold uppercase tracking-[0.08em] ${gates?.passed ? "border border-[#40d694]/35 bg-[#40d694]/10 text-[#7fe0bd]" : "border border-[#f6607c]/35 bg-[#f6607c]/10 text-[#ffc2cf]"}`}>{passedCount}/{gateList.length || gates?.total || 0} passed</span>}>
                  {gateList.length ? (
                    <ul className="space-y-1.5">
                      {gateList.map((g, i) => (
                        <li key={g.code || i} className="flex items-start gap-2 rounded-lg border border-white/6 bg-black/20 px-2.5 py-2">
                          <GateIcon passed={Boolean(g.passed)} />
                          <div className="min-w-0">
                            <p className="text-[11.5px] font-medium leading-snug text-[#e8eeff]">{g.label || g.code}</p>
                            <p className="mt-0.5 text-[10.5px] leading-snug text-[#8a98b5]">{g.detail}</p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="text-[11.5px] text-[#8a98b5]">No quality gate details were recorded.</p>}
                </Panel>

                <div className="space-y-4">
                  <Panel title="Overfitting checks" icon={<Scale size={12} />} right={overfit?.level ? <span className="rounded-full border border-white/12 bg-white/[0.04] px-2 py-[2px] text-[9.5px] font-semibold uppercase tracking-[0.08em] text-[#dce5fa]">{overfit.level}{overfit.score !== undefined ? ` · ${Number(overfit.score).toFixed(2)}` : ""}</span> : null}>
                    {overfit && Array.isArray(overfit.factors) && overfit.factors.length > 0 ? (
                      <ul className="space-y-1.5">
                        {overfit.factors.map((f: any, i: number) => {
                          const n = normalizeFactor(f);
                          return (
                            <li key={i} className="rounded-lg border border-white/6 bg-black/20 px-2.5 py-1.5">
                              <p className="text-[11px] font-medium text-[#e8eeff]">{n.label}</p>
                              {n.detail && <p className="mt-0.5 text-[10.5px] leading-snug text-[#8a98b5]">{n.detail}</p>}
                            </li>
                          );
                        })}
                      </ul>
                    ) : <p className="text-[11.5px] leading-relaxed text-[#8a98b5]">{typeof overfit?.factors === "number" ? `Overfitting score ${overfit.score !== undefined ? Number(overfit.score).toFixed(2) : "—"} from ${overfit.factors} input factors. ` : `Overfitting score ${overfit?.score !== undefined ? Number(overfit.score).toFixed(2) : "not available"}. `}No factor detail was included in the report. A low score does not make the strategy validated.</p>}
                  </Panel>
                  <Panel title="Weaknesses & limitations" icon={<AlertTriangle size={12} />}>
                    {weaknesses.length ? (
                      <ul className="space-y-1.5">
                        {weaknesses.map((w, i) => {
                          const n = normalizeWeakness(w);
                          const c = severityColor(n.severity);
                          return (
                            <li key={i} className="rounded-lg border border-white/6 bg-black/20 px-2.5 py-1.5">
                              <p className="flex items-start gap-1.5 text-[11px] font-medium leading-snug text-[#e8eeff]">
                                <AlertTriangle size={11} className="mt-[2px] shrink-0" style={{ color: c }} />
                                <span>{n.label}{n.severity ? <span className="ml-1.5 rounded px-1 py-[1px] text-[9px] font-semibold uppercase tracking-[0.08em]" style={{ color: c, backgroundColor: `${c}1a` }}>{n.severity}</span> : null}</span>
                              </p>
                              {n.detail && <p className="mt-0.5 pl-4 text-[10.5px] leading-snug text-[#8a98b5]">{n.detail}</p>}
                            </li>
                          );
                        })}
                      </ul>
                    ) : <p className="text-[11.5px] text-[#8a98b5]">No weaknesses were recorded. That does not make the strategy validated.</p>}
                  </Panel>
                </div>
              </div>

              {/* Execution boundary + paper experiment */}
              <div className="grid gap-4 lg:grid-cols-2">
                <Panel title="Execution boundary" icon={<ShieldCheck size={12} />}>
                  <div className="space-y-2">
                    <div className="rounded-xl border border-white/8 bg-black/25 px-2.5 py-2 text-[11px] leading-relaxed text-[#c7d2eb]">
                      {execution ? (
                        <>
                          <p className="flex flex-wrap items-center gap-2">
                            <span className="rounded-full border border-white/12 bg-white/[0.04] px-2 py-[2px] text-[9.5px] font-semibold uppercase tracking-[0.08em] text-[#dce5fa]">{String(execution.mode || "blocked").replace(/_/g, " ")}</span>
                            <span>Orders prepared: <span className="font-mono font-semibold text-[#eef3ff]">{execution.orders_prepared?.length ?? 0}</span></span>
                            <span>Submitted: <span className="font-mono font-semibold text-[#eef3ff]">{execution.submitted ?? 0}</span></span>
                          </p>
                          {execution.gate?.reason && <p className="mt-1.5 text-[10.5px] text-[#93a1bf]">{execution.gate.reason}</p>}
                        </>
                      ) : (
                        <p>The execution agent did not prepare any order for this run. Research and strategy development never reach a broker.</p>
                      )}
                    </div>
                    <ul className="list-disc space-y-1 pl-4 text-[10.5px] leading-relaxed text-[#8a98b5]">
                      <li>Research, paper trading and live trading are separate environments with separate records.</li>
                      <li>The execution agent can only prepare draft orders. Live routing needs explicit authorization, limits and the guarded broker console.</li>
                      <li>Live execution is disabled by default and blocked by the emergency stop.</li>
                    </ul>
                  </div>
                </Panel>

                <Panel title="Paper experiment" icon={<FlaskConical size={12} />} right={<span className="rounded-full border border-[#7a9cff]/30 bg-[#7a9cff]/10 px-2 py-[2px] text-[9px] font-semibold uppercase tracking-[0.08em] text-[#b8ccff]">Separate account</span>}>
                  <p className="text-[11px] leading-relaxed text-[#93a1bf]">Test this candidate forward in a paper account. The account uses the same fee and slippage assumptions as the backtest. No orders are placed for you — you decide each paper trade in Paper Trading.</p>
                  {paperAccount ? (
                    <div className="mt-2.5 rounded-xl border border-[#40d694]/30 bg-[#40d694]/[0.07] p-3">
                      <p className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#c9f29c]"><CheckCircle2 size={13} /> Paper account created</p>
                      <dl className="mt-2 grid grid-cols-2 gap-1.5 text-[10.5px]">
                        <div><dt className="text-[#7c8aa8]">Account</dt><dd className="font-medium text-[#eef3ff]">{paperAccount.name || "Paper account"}{paperAccount.id !== undefined ? ` (#${paperAccount.id})` : ""}</dd></div>
                        <div><dt className="text-[#7c8aa8]">Starting cash</dt><dd className="font-mono text-[#eef3ff]">{money(paperAccount.starting_cash ?? paperAccount.cash)}</dd></div>
                        <div><dt className="text-[#7c8aa8]">Fee / slippage</dt><dd className="font-mono text-[#eef3ff]">{paperAccount.fee_bps ?? paperFee} / {paperAccount.slippage_bps ?? paperSlip} bps</dd></div>
                        <div><dt className="text-[#7c8aa8]">Mode</dt><dd className="text-[#eef3ff]">Simulated (paper)</dd></div>
                      </dl>
                      <Link href="/paper" className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg bg-[#8ea9ff] px-2.5 py-1.5 text-[11px] font-semibold text-[#05060c] hover:bg-[#a8bcff]">Open Paper Trading <ArrowUpRight size={11} /></Link>
                    </div>
                  ) : (
                    <>
                      <div className="mt-2 grid grid-cols-3 gap-2">
                        <label className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-[#8391ae]">Starting cash
                          <input data-testid="paper-cash" type="number" min={100} step="1000" value={paperCash} onChange={(e) => setPaperCash(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-black/35 px-2 py-1.5 font-mono text-[11.5px] text-[#eef3ff] focus:border-[#8ea9ff]/55 focus:outline-none" />
                        </label>
                        <label className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-[#8391ae]">Fee bps
                          <input data-testid="paper-fee" type="number" min={0} max={500} step="0.5" value={paperFee} onChange={(e) => setPaperFee(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-black/35 px-2 py-1.5 font-mono text-[11.5px] text-[#eef3ff] focus:border-[#8ea9ff]/55 focus:outline-none" />
                        </label>
                        <label className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-[#8391ae]">Slippage bps
                          <input data-testid="paper-slippage" type="number" min={0} max={500} step="0.5" value={paperSlip} onChange={(e) => setPaperSlip(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-black/35 px-2 py-1.5 font-mono text-[11.5px] text-[#eef3ff] focus:border-[#8ea9ff]/55 focus:outline-none" />
                        </label>
                      </div>
                      <button type="button" data-testid="paper-create" onClick={createPaper} disabled={paperBusy} className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-[#7a9cff]/40 bg-[#7a9cff]/12 px-3 py-2 text-[11.5px] font-semibold text-[#c8d8ff] hover:bg-[#7a9cff]/22 disabled:opacity-50">
                        {paperBusy ? <Loader2 size={12} className="animate-spin" /> : <FlaskConical size={12} />} Create paper account for this candidate
                      </button>
                      {paperError && <p className="mt-2 rounded-lg border border-[#f6607c]/30 bg-[#f6607c]/10 px-2.5 py-1.5 text-[10.5px] leading-relaxed text-[#ffc2cf]">{paperError}</p>}
                    </>
                  )}
                </Panel>
              </div>

              {/* Trades */}
              <Panel title="Simulated trades" icon={<BarChart3 size={12} />} right={<span className="text-[10px] text-[#7c8aa8]">{trades.length} trade{trades.length === 1 ? "" : "s"} · showing {Math.min(trades.length, 50)} · costs included</span>}>
                {trades.length ? (
                  <div className="max-h-[360px] overflow-auto rounded-xl border border-white/8">
                    <table className="w-full min-w-[760px] border-collapse text-left text-[10.5px]">
                      <thead className="sticky top-0 z-10 bg-[#111626]">
                        <tr className="border-b border-white/10 text-[9px] uppercase tracking-[0.12em] text-[#7c8aa8]">
                          <th className="px-2.5 py-2 font-semibold">#</th><th className="px-2 py-2 font-semibold">Side</th><th className="px-2 py-2 font-semibold">Entry</th><th className="px-2 py-2 font-semibold">Exit</th>
                          <th className="px-2 py-2 text-right font-semibold">Entry px</th><th className="px-2 py-2 text-right font-semibold">Exit px</th><th className="px-2 py-2 text-right font-semibold">PnL</th><th className="px-2 py-2 text-right font-semibold">PnL %</th><th className="px-2 py-2 text-right font-semibold">Bars</th><th className="px-2.5 py-2 font-semibold">Exit reason</th>
                        </tr>
                      </thead>
                      <tbody>
                        {trades.slice(-50).map((t, i) => (
                          <tr key={i} className="border-b border-white/5 hover:bg-white/[0.025]">
                            <td className="px-2.5 py-1.5 font-mono text-[#66738f]">{i + 1}</td>
                            <td className="px-2 py-1.5"><span className={`rounded px-1.5 py-[1px] text-[9px] font-semibold uppercase ${String(t.side).toLowerCase() === "short" ? "bg-[#f6607c]/15 text-[#ffb3c4]" : "bg-[#40d694]/15 text-[#7fe0bd]"}`}>{t.side || "long"}</span></td>
                            <td className="px-2 py-1.5 font-mono text-[#a9b6d2]">{shortDate(t.entry_t)}</td>
                            <td className="px-2 py-1.5 font-mono text-[#a9b6d2]">{shortDate(t.exit_t)}</td>
                            <td className="px-2 py-1.5 text-right font-mono text-[#dce5fa]">{t.entry_price !== undefined ? Number(t.entry_price).toFixed(2) : "—"}</td>
                            <td className="px-2 py-1.5 text-right font-mono text-[#dce5fa]">{t.exit_price !== undefined ? Number(t.exit_price).toFixed(2) : "—"}</td>
                            <td className={`px-2 py-1.5 text-right font-mono ${toneForPct(t.pnl)}`}>{t.pnl !== undefined && t.pnl !== null ? money(t.pnl) : "—"}</td>
                            <td className={`px-2 py-1.5 text-right font-mono ${toneForPct(t.pnl_pct)}`}>{pct(t.pnl_pct)}</td>
                            <td className="px-2 py-1.5 text-right font-mono text-[#a9b6d2]">{t.bars_held ?? "—"}</td>
                            <td className="px-2.5 py-1.5 text-[#93a1bf]">{t.exit_reason ? String(t.exit_reason).replace(/_/g, " ") : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <p className="text-[11.5px] leading-relaxed text-[#8a98b5]">No simulated trades were generated by this rule set on the test instrument. An empty trade list is a weak result, not a validation.</p>}
              </Panel>

              {/* Process timeline */}
              <Panel title="Process timeline" icon={<Clock size={12} />} right={<span className="text-[10px] text-[#7c8aa8]">{(run.events || []).length} events · {tasks.length} tasks · {run.decisions?.length || 0} decisions · {run.conflicts?.length || 0} conflicts</span>}>
                <MissionTimeline run={run} compact />
              </Panel>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
