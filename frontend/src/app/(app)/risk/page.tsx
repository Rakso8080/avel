"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight, CheckCircle2, FlaskConical, Shield } from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useToast } from "@/lib/toast";
import { cn } from "@/lib/format";
import type { AllocRow, PortfolioSummary } from "@/lib/types";
import { Badge, Card, DemoNotice, EmptyState, ErrorState, LoadingBlock, PageHeader, SectionHeading, Segmented, Stat, Tabs } from "@/components/ui";
import { corrColor } from "@/components/charts";
import { WeightBar, fmtMoney, fmtMoneySigned } from "@/components/wealth/shared";

type RiskTab = "portfolio" | "sizing" | "limits" | "scenarios";
type PortfolioRow = PortfolioSummary & { cash?: number | null; holdings_count?: number; error?: string | null };

interface LimitCheck {
  key: string;
  label: string;
  value: number | null;
  limit: number;
  unit: string;
  breached: boolean;
}

interface RiskReport {
  portfolio_id?: number;
  portfolio_name?: string;
  total_value?: number;
  cash?: number;
  volatility_annualized_pct?: number | null;
  max_drawdown_pct?: number | null;
  var_95_1d_pct?: number | null;
  var_95_1d_value?: number | null;
  worst_day_loss_pct?: number | null;
  concentration?: { hhi?: number; top_weight_pct?: number; top_holding?: string | null; level?: string; method?: string };
  exposure?: { by_asset?: AllocRow[]; by_class?: AllocRow[]; by_currency?: AllocRow[] };
  correlation?: { symbols: string[]; matrix: (number | null)[][]; note?: string };
  limits_check?: LimitCheck[];
  limits_used?: Record<string, number>;
  methodology?: string[];
  data_quality?: { days?: number; return_observations?: number; is_demo_assets?: string[]; note?: string };
  is_demo_assets?: string[];
  as_of?: string;
  error?: string;
}

interface PositionSizeResult {
  valid: boolean;
  side?: string;
  risk_amount: number | null;
  risk_per_unit: number | null;
  position_size_units: number | null;
  position_value: number | null;
  position_pct_of_account: number | null;
  stop_distance_pct: number | null;
  reward_risk_ratio: number | null;
  target_profit: number | null;
  warnings: string[];
  formula: Record<string, string>;
}

interface ScenarioPreset {
  key: string;
  label: string;
  description: string;
  shocks: Record<string, any>;
}

interface ScenarioResult {
  preset: string;
  preset_label: string;
  preset_description: string | null;
  shocks_applied: Record<string, any>;
  positions: { symbol: string; asset_class: string; value_before: number; shock_pct: number; value_after: number; impact: number }[];
  total: { value_before: number; value_after: number; impact: number; impact_pct: number; cash: number };
  method: string;
  portfolio_id?: number;
  portfolio_name?: string;
  is_demo_assets?: string[];
}

function pctText(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return `${value.toFixed(digits)}%`;
}

const TABS: { id: RiskTab; label: string }[] = [
  { id: "portfolio", label: "Portfolio risk" },
  { id: "sizing", label: "Position sizing" },
  { id: "limits", label: "Risk limits" },
  { id: "scenarios", label: "Scenario analysis" },
];

export default function RiskPage() {
  const [tab, setTab] = useState<RiskTab>("portfolio");
  const portfoliosApi = useApi<PortfolioRow[]>("/api/portfolios");
  const portfolios = useMemo(() => portfoliosApi.data || [], [portfoliosApi.data]);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  useEffect(() => {
    if (!portfoliosApi.data) return;
    setSelectedId((prev) => (prev !== null && portfoliosApi.data!.some((p) => p.id === prev) ? prev : portfoliosApi.data![0]?.id ?? null));
  }, [portfoliosApi.data]);

  return (
    <div>
      <PageHeader
        kicker="Wealth · Risk"
        title="Risk"
        description="Measure portfolio risk with deterministic statistics, size positions before you trade, set the limits the backend enforces, and stress-test holdings against hypothetical shocks."
        actions={
          <Link href="/portfolio" className="btn btn-sm">
            Open portfolios <ArrowRight size={13} />
          </Link>
        }
      />

      <Tabs tabs={TABS.map((t) => ({ id: t.id, label: t.label }))} value={tab} onChange={(id) => setTab(id as RiskTab)} className="mb-5 w-fit" />

      {tab === "portfolio" && <PortfolioRiskTab portfolios={portfolios} portfoliosLoading={portfoliosApi.loading} portfoliosError={portfoliosApi.error} retryPortfolios={portfoliosApi.refetch} selectedId={selectedId} setSelectedId={setSelectedId} />}
      {tab === "sizing" && <PositionSizingTab />}
      {tab === "limits" && <RiskLimitsTab />}
      {tab === "scenarios" && <ScenarioTab portfolios={portfolios} selectedId={selectedId} setSelectedId={setSelectedId} />}

      <p className="mt-8 text-[11.5px] leading-relaxed text-muted">
        Risk statistics are estimates computed from the price history available to Avel Trading Pannel. They can understate losses, especially when history is short or includes simulated demo data. Nothing on this page is investment advice or a guarantee of future results.
      </p>
    </div>
  );
}

/* ── Portfolio risk ───────────────────────────────────────────────── */
function PortfolioRiskTab({
  portfolios,
  portfoliosLoading,
  portfoliosError,
  retryPortfolios,
  selectedId,
  setSelectedId,
}: {
  portfolios: PortfolioRow[];
  portfoliosLoading: boolean;
  portfoliosError: string | null;
  retryPortfolios: () => void;
  selectedId: number | null;
  setSelectedId: (id: number) => void;
}) {
  const risk = useApi<RiskReport>(selectedId !== null ? `/api/risk/portfolio/${selectedId}` : null, [selectedId]);
  const r = risk.data && risk.data.portfolio_id === selectedId ? risk.data : null;

  if (portfoliosLoading && portfolios.length === 0) return <LoadingBlock label="Loading portfolios" />;
  if (portfoliosError && portfolios.length === 0) return <ErrorState message={portfoliosError} onRetry={retryPortfolios} />;
  if (portfolios.length === 0) {
    return (
      <EmptyState
        icon={<Shield size={24} />}
        title="No portfolios to analyse"
        message="Create a portfolio and record a few transactions. Avel Trading Pannel then computes volatility, value at risk, drawdown, concentration and correlations from daily history."
        action={<Link href="/portfolio" className="btn btn-primary">Go to Portfolio</Link>}
      />
    );
  }

  const ccy = portfolios.find((p) => p.id === selectedId)?.base_currency || "USD";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Choose portfolio">
        {portfolios.map((p) => (
          <button key={p.id} type="button" onClick={() => setSelectedId(p.id)} className={cn("chip py-1.5", p.id === selectedId ? "chip-active" : "hover:text-ink")}>
            {p.name}
          </button>
        ))}
      </div>

      {risk.error && !r ? (
        <ErrorState message={risk.error} onRetry={risk.refetch} />
      ) : !r ? (
        <LoadingBlock label="Computing portfolio risk" />
      ) : r.error ? (
        <ErrorState message={r.error} onRetry={risk.refetch} />
      ) : (
        <>
          {(r.is_demo_assets?.length || 0) > 0 && (
            <DemoNotice>
              Daily closes for {r.is_demo_assets!.join(", ")} are simulated demo data. Volatility, VaR, drawdown and correlation are illustrative only, not estimates of real risk.
            </DemoNotice>
          )}

          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
            <Card className="p-4"><Stat label="Volatility (ann.)" value={pctText(r.volatility_annualized_pct)} sub="Daily returns × √252" /></Card>
            <Card className="p-4"><Stat label="VaR 95% · 1 day" value={pctText(r.var_95_1d_pct)} sub={r.var_95_1d_value !== null && r.var_95_1d_value !== undefined ? `${fmtMoney(r.var_95_1d_value, ccy)} parametric` : "Parametric"} tone="warn" /></Card>
            <Card className="p-4"><Stat label="Max drawdown" value={pctText(r.max_drawdown_pct)} sub="Peak to trough, daily closes" tone={(r.max_drawdown_pct ?? 0) > 0 ? "down" : undefined} /></Card>
            <Card className="p-4"><Stat label="Worst single day" value={pctText(r.worst_day_loss_pct)} sub="Largest one-day loss" /></Card>
            <Card className="p-4"><Stat label="Concentration (HHI)" value={r.concentration?.hhi !== undefined ? r.concentration.hhi.toFixed(3) : "—"} sub={<span className="capitalize">{r.concentration?.level || "—"} concentration</span>} /></Card>
            <Card className="p-4"><Stat label="Top holding" value={pctText(r.concentration?.top_weight_pct, 1)} sub={r.concentration?.top_holding ? `${r.concentration.top_holding} · share of total value` : "Share of total value"} /></Card>
          </div>

          <div className="grid gap-5 xl:grid-cols-[1fr_1fr]">
            {/* Limits check */}
            <Card className="p-5">
              <SectionHeading kicker="Guardrails" title="Limits check" description="Compared with your saved risk limits. Breaches are warnings, not automatic trades." action={<Badge tone={r.limits_check?.some((l) => l.breached) ? "down" : "up"}>{r.limits_check?.some((l) => l.breached) ? "Breach detected" : "All within limits"}</Badge>} />
              <ul className="space-y-3.5">
                {(r.limits_check || []).map((l) => {
                  const value = l.value ?? 0;
                  const ratio = l.limit > 0 ? Math.min(130, (value / l.limit) * 100) : 0;
                  return (
                    <li key={l.key}>
                      <div className="mb-1.5 flex items-center justify-between gap-3">
                        <span className="flex min-w-0 items-center gap-2 text-[12.5px] text-ink">
                          {l.breached ? <AlertTriangle size={13} className="shrink-0 text-down" /> : <CheckCircle2 size={13} className="shrink-0 text-up" />}
                          <span className="truncate">{l.label}</span>
                        </span>
                        <span className="num shrink-0 text-[12px] text-ink">
                          {l.value === null || l.value === undefined ? "—" : `${l.value.toFixed(2)}%`} <span className="text-muted">/ {l.limit.toFixed(2)}%</span>
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
                        <div className={cn("h-full rounded-full", l.breached ? "bg-down" : "bg-accent/80")} style={{ width: `${Math.max(2, Math.min(100, ratio))}%` }} />
                      </div>
                      {l.breached && <p className="mt-1 text-[11px] text-down">Above your limit of {l.limit.toFixed(2)}% — review position size.</p>}
                    </li>
                  );
                })}
              </ul>
            </Card>

            {/* Exposure */}
            <Card className="p-5">
              <SectionHeading kicker="Composition" title="Exposure" description="Share of total portfolio value by asset class and holding; cash is included." />
              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <p className="kicker mb-2">By asset class</p>
                  <ul className="space-y-2.5">
                    {(r.exposure?.by_class || []).map((row) => (
                      <li key={row.label}>
                        <div className="mb-1 flex items-center justify-between gap-2 text-[12px]">
                          <span className="truncate text-muted">{row.label}</span>
                          <span className="num shrink-0 text-ink">{row.weight_pct.toFixed(1)}%</span>
                        </div>
                        <WeightBar pct={row.weight_pct} />
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <p className="kicker mb-2">Top holdings</p>
                  <ul className="space-y-2.5">
                    {(r.exposure?.by_asset || []).slice(0, 8).map((row) => (
                      <li key={row.label}>
                        <div className="mb-1 flex items-center justify-between gap-2 text-[12px]">
                          <span className={cn("num truncate", row.label === "Cash" ? "text-muted" : "text-ink")}>{row.label}</span>
                          <span className="num shrink-0 text-ink">{row.weight_pct.toFixed(1)}%</span>
                        </div>
                        <WeightBar pct={row.weight_pct} />
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
              {(r.exposure?.by_currency || []).length > 0 && (
                <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-line/70 pt-3">
                  <span className="kicker mr-1">Currency</span>
                  {(r.exposure?.by_currency || []).map((row) => (
                    <span key={row.label} className="chip"><span className="num">{row.label}</span> {row.weight_pct.toFixed(1)}%</span>
                  ))}
                </div>
              )}
            </Card>
          </div>

          {/* Correlation */}
          <Card className="p-5">
            <SectionHeading kicker="Co-movement" title="Correlation matrix" description="Pearson correlation of daily returns on dates where both assets have data. +1 moves together, -1 moves opposite." />
            {(r.correlation?.symbols?.length || 0) < 2 ? (
              <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-[12.5px] text-muted">{r.correlation?.note || "Correlation needs at least two held assets."}</p>
            ) : (
              <>
                <div className="overflow-x-auto pb-1">
                  <div className="inline-block min-w-max">
                    <div className="grid items-center" style={{ gridTemplateColumns: `64px repeat(${r.correlation!.symbols.length}, 52px)` }}>
                      <div />
                      {r.correlation!.symbols.map((s) => (
                        <div key={`h-${s}`} className="num px-1 pb-1.5 text-center text-[10px] font-semibold text-muted" title={s}>{s.length > 7 ? s.slice(0, 7) : s}</div>
                      ))}
                      {r.correlation!.symbols.map((rowSym, i) => (
                        <Fragment key={`r-${rowSym}`}>
                          <div className="num truncate pr-2 text-right text-[10.5px] text-muted" title={rowSym}>{rowSym}</div>
                          {r.correlation!.symbols.map((colSym, j) => {
                            const v = r.correlation!.matrix[i]?.[j];
                            return (
                              <div
                                key={`${rowSym}-${colSym}`}
                                title={`${rowSym} vs ${colSym}: ${v === null || v === undefined ? "not available" : v.toFixed(3)}`}
                                className="m-[2px] grid h-11 place-items-center rounded-md border border-line/40 text-[10.5px] text-ink"
                                style={{ backgroundColor: corrColor(v) }}
                              >
                                {v === null || v === undefined ? "—" : v.toFixed(2)}
                              </div>
                            );
                          })}
                        </Fragment>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-muted">
                  <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded-sm" style={{ backgroundColor: corrColor(-1) }} /> -1.0 inverse</span>
                  <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded-sm" style={{ backgroundColor: corrColor(-0.5) }} /> -0.5</span>
                  <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded-sm" style={{ backgroundColor: corrColor(0) }} /> 0</span>
                  <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded-sm" style={{ backgroundColor: corrColor(0.5) }} /> +0.5</span>
                  <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded-sm" style={{ backgroundColor: corrColor(1) }} /> +1.0 together</span>
                </div>
                {r.correlation?.note && <p className="mt-2 text-[11.5px] text-muted">{r.correlation.note}</p>}
              </>
            )}
          </Card>

          {/* Methodology & data quality */}
          <Card className="p-5">
            <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
              <div>
                <p className="kicker mb-2">Methodology</p>
                <ul className="space-y-1.5 text-[12.5px] leading-relaxed text-muted">
                  {(r.methodology || []).map((line, idx) => (
                    <li key={idx} className="flex gap-2"><span className="mt-[8px] h-1 w-1 shrink-0 rounded-full bg-muted" /><span>{line}</span></li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="kicker mb-2">Data quality</p>
                <ul className="space-y-1.5 text-[12.5px] leading-relaxed text-muted">
                  <li className="flex gap-2"><span className="mt-[8px] h-1 w-1 shrink-0 rounded-full bg-muted" /><span>{r.data_quality?.days ?? 0} daily observations, {r.data_quality?.return_observations ?? 0} return observations.</span></li>
                  {r.data_quality?.note && <li className="flex gap-2"><span className="mt-[8px] h-1 w-1 shrink-0 rounded-full bg-muted" /><span>{r.data_quality.note}</span></li>}
                  {(r.data_quality?.is_demo_assets?.length || 0) > 0 && <li className="flex gap-2"><span className="mt-[8px] h-1 w-1 shrink-0 rounded-full bg-warn" /><span>Demo assets included: {r.data_quality!.is_demo_assets!.join(", ")}.</span></li>}
                  {r.portfolio_name && <li className="flex gap-2"><span className="mt-[8px] h-1 w-1 shrink-0 rounded-full bg-muted" /><span>Portfolio: {r.portfolio_name}. Computed from the latest available quotes and history.</span></li>}
                </ul>
              </div>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

/* ── Position sizing ──────────────────────────────────────────────── */
function PositionSizingTab() {
  const toast = useToast();
  const [side, setSide] = useState<"long" | "short">("long");
  const [accountSize, setAccountSize] = useState("100000");
  const [riskPct, setRiskPct] = useState("1");
  const [entry, setEntry] = useState("");
  const [stop, setStop] = useState("");
  const [takeProfit, setTakeProfit] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PositionSizeResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    const acc = Number(accountSize);
    const rp = Number(riskPct);
    const en = Number(entry);
    const st = Number(stop);
    const tp = takeProfit.trim() === "" ? null : Number(takeProfit);
    if (![acc, rp, en, st].every((n) => Number.isFinite(n))) {
      setError("Enter account size, risk %, entry and stop as numbers.");
      return;
    }
    if (tp !== null && !Number.isFinite(tp)) {
      setError("Take profit must be a number or left empty.");
      return;
    }
    setBusy(true);
    try {
      const res = await api<PositionSizeResult>("/api/risk/position-size", {
        method: "POST",
        body: { account_size: acc, risk_pct: rp, entry: en, stop: st, take_profit: tp, side },
      });
      setResult(res);
      if (!res.valid) toast.error(res.warnings[0] || "Those inputs could not be sized.");
    } catch (err: any) {
      setError(err?.message || "Position size could not be calculated.");
      setResult(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[390px_minmax(0,1fr)]">
      <Card className="h-fit p-5">
        <SectionHeading kicker="Planner" title="Fixed-fractional sizing" description="Risk a fixed percentage of your account between entry and stop." />
        <div className="space-y-3.5">
          <div>
            <label className="label">Direction</label>
            <Segmented
              className="w-full"
              value={side}
              onChange={setSide}
              options={[
                { value: "long", label: "Long", title: "Stop below entry" },
                { value: "short", label: "Short", title: "Stop above entry" },
              ]}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="ps-account">Account size</label>
              <input id="ps-account" type="number" min="0" step="any" className="input num" value={accountSize} onChange={(e) => setAccountSize(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="ps-risk">Risk per trade (%)</label>
              <input id="ps-risk" type="number" min="0" max="100" step="any" className="input num" value={riskPct} onChange={(e) => setRiskPct(e.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="ps-entry">Entry price</label>
              <input id="ps-entry" type="number" min="0" step="any" className="input num" value={entry} onChange={(e) => setEntry(e.target.value)} placeholder="e.g. 100.00" />
            </div>
            <div>
              <label className="label" htmlFor="ps-stop">Stop-loss price</label>
              <input id="ps-stop" type="number" min="0" step="any" className="input num" value={stop} onChange={(e) => setStop(e.target.value)} placeholder={side === "long" ? "Below entry" : "Above entry"} />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="ps-tp">Take-profit price (optional)</label>
            <input id="ps-tp" type="number" min="0" step="any" className="input num" value={takeProfit} onChange={(e) => setTakeProfit(e.target.value)} placeholder="Optional — adds reward/risk ratio" />
          </div>
          <p className="text-[11.5px] leading-relaxed text-muted">
            {side === "long" ? "For a long position the stop must be below the entry. " : "For a short position the stop must be above the entry. "}
            Position size = (account × risk %) ÷ |entry − stop|.
          </p>
          <button type="button" className="btn btn-primary w-full" onClick={() => void submit()} disabled={busy}>
            {busy ? "Calculating…" : "Calculate position size"}
          </button>
        </div>
      </Card>

      <div className="min-w-0 space-y-5">
        {error && <ErrorState message={error} />}

        {!result && !error && (
          <Card className="flex min-h-[320px] flex-col items-center justify-center gap-3 p-8 text-center">
            <span className="grid h-11 w-11 place-items-center rounded-full bg-accent/10 text-accent"><FlaskConical size={19} /></span>
            <p className="font-display text-xl text-ink">Size the trade before you risk capital</p>
            <p className="max-w-md text-[13px] leading-relaxed text-muted">
              Enter your account size, the percentage you are willing to lose and your entry and stop levels. Avel Trading Pannel returns the number of units, the position value, the stop distance and — if you add a target — the reward-to-risk ratio.
            </p>
            <p className="max-w-md text-[11.5px] leading-relaxed text-muted">This is a planning calculator. It does not place orders or connect to a broker.</p>
          </Card>
        )}

        {result && !result.valid && (
          <Card className="border-down/30 p-5">
            <p className="kicker mb-2 text-down">Check your inputs</p>
            <ul className="space-y-1.5">
              {result.warnings.map((w, i) => (
                <li key={i} className="flex gap-2 text-[13px] leading-relaxed text-ink"><AlertTriangle size={14} className="mt-0.5 shrink-0 text-down" /><span>{w}</span></li>
              ))}
            </ul>
          </Card>
        )}

        {result && result.valid && (
          <>
            <Card className="p-5">
              <SectionHeading kicker="Result" title="Suggested position" description={`Side: ${result.side || side} · fixed-fractional sizing with stop distance.`} action={<Badge tone="accent">Planning estimate</Badge>} />
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                <Stat label="Position size" value={result.position_size_units !== null ? `${result.position_size_units.toLocaleString("en-US", { maximumFractionDigits: 6 })} units` : "—"} />
                <Stat label="Position value" value={fmtMoney(result.position_value, "USD")} sub={`${pctText(result.position_pct_of_account)} of account`} />
                <Stat label="Risk at stop" value={fmtMoney(result.risk_amount, "USD")} sub={`${pctText(result.stop_distance_pct)} stop distance`} tone="warn" />
                <Stat label="Risk per unit" value={result.risk_per_unit !== null ? result.risk_per_unit.toLocaleString("en-US", { maximumFractionDigits: 6 }) : "—"} />
                <Stat label="Reward / risk" value={result.reward_risk_ratio !== null && result.reward_risk_ratio !== undefined ? result.reward_risk_ratio.toFixed(2) : "—"} sub={result.reward_risk_ratio !== null && result.reward_risk_ratio !== undefined ? (result.reward_risk_ratio >= 2 ? "Strong payoff vs risk" : result.reward_risk_ratio < 1 ? "Target closer than stop" : "Acceptable payoff") : "Add a take profit to compute"} />
                <Stat label="Target profit" value={result.target_profit !== null && result.target_profit !== undefined ? fmtMoney(result.target_profit, "USD") : "—"} />
              </div>
              {result.warnings.length > 0 && (
                <ul className="mt-4 space-y-1.5 rounded-lg border border-warn/30 bg-warn/5 px-3 py-2.5">
                  {result.warnings.map((w, i) => (
                    <li key={i} className="flex gap-2 text-[12.5px] leading-relaxed text-ink"><AlertTriangle size={13} className="mt-0.5 shrink-0 text-warn" /><span>{w}</span></li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-[11px] leading-relaxed text-muted">Money values are shown without a currency symbol because the calculator is currency-agnostic — use your account currency.</p>
            </Card>

            {result.formula && Object.keys(result.formula).length > 0 && (
              <details className="card p-4 text-[12.5px]" open>
                <summary className="cursor-pointer select-none font-medium text-ink">Formula used</summary>
                <dl className="mt-3 grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
                  {Object.entries(result.formula).map(([key, formula]) => (
                    <div key={key} className="flex flex-col rounded-lg border border-line/70 bg-surface/50 px-2.5 py-1.5">
                      <dt className="num text-[11px] text-muted">{key}</dt>
                      <dd className="num text-[12px] text-ink">{formula}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/* ── Risk limits ──────────────────────────────────────────────────── */
const LIMIT_FIELDS: { key: string; label: string; unit: string; hint: string }[] = [
  { key: "max_position_pct", label: "Maximum single position", unit: "% of portfolio", hint: "Largest position weight allowed when a paper or broker order is previewed or placed." },
  { key: "max_order_value", label: "Maximum order value", unit: "account currency", hint: "Largest total value allowed for one order." },
  { key: "max_daily_loss_pct", label: "Maximum daily loss", unit: "% of portfolio", hint: "Daily loss threshold checked against the worst single-day loss." },
  { key: "max_portfolio_drawdown_pct", label: "Maximum portfolio drawdown", unit: "% of portfolio", hint: "Drawdown above this level is flagged in the portfolio risk check." },
  { key: "max_concentration_pct", label: "Maximum single-holding concentration", unit: "% of portfolio", hint: "Top holding weight above this level is flagged as concentrated." },
];
const LIMIT_DEFAULTS: Record<string, number> = { max_position_pct: 20, max_order_value: 25000, max_daily_loss_pct: 3, max_portfolio_drawdown_pct: 15, max_concentration_pct: 30 };

function RiskLimitsTab() {
  const toast = useToast();
  const { data, loading, error, refetch } = useApi<Record<string, number>>("/api/risk/limits");
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"save" | "defaults" | null>(null);

  useEffect(() => {
    if (!data) return;
    const next: Record<string, string> = {};
    for (const f of LIMIT_FIELDS) next[f.key] = data[f.key] !== undefined ? String(data[f.key]) : String(LIMIT_DEFAULTS[f.key]);
    setForm(next);
  }, [data]);

  const putLimits = async (payload: Record<string, number>, mode: "save" | "defaults") => {
    setBusy(mode);
    try {
      const updated = await api<Record<string, number>>("/api/risk/limits", { method: "PUT", body: payload });
      const next: Record<string, string> = {};
      for (const f of LIMIT_FIELDS) next[f.key] = updated[f.key] !== undefined ? String(updated[f.key]) : "";
      setForm(next);
      toast.success(mode === "defaults" ? "Risk limits restored to defaults." : "Risk limits saved.");
    } catch (err: any) {
      toast.error(err?.message || "Could not save risk limits.");
    } finally {
      setBusy(null);
    }
  };

  const save = () => {
    const payload: Record<string, number> = {};
    for (const f of LIMIT_FIELDS) {
      const value = Number(form[f.key]);
      if (form[f.key] === undefined || form[f.key].trim() === "" || !Number.isFinite(value)) {
        toast.error(`${f.label} must be a number.`);
        return;
      }
      payload[f.key] = value;
    }
    void putLimits(payload, "save");
  };

  if (loading && !data) return <LoadingBlock label="Loading risk limits" />;
  if (error && !data) return <ErrorState message={error} onRetry={refetch} />;

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
      <Card className="p-5">
        <SectionHeading kicker="Your guardrails" title="Risk limits" description="Stored in your profile and applied server-side. Changes take effect immediately." />
        <div className="space-y-4">
          {LIMIT_FIELDS.map((f) => (
            <div key={f.key} className="grid gap-2 sm:grid-cols-[1fr_190px] sm:items-start sm:gap-4">
              <div>
                <label className="mb-0.5 block text-[13px] font-medium text-ink" htmlFor={`limit-${f.key}`}>{f.label}</label>
                <p className="text-[11.5px] leading-snug text-muted">{f.hint}</p>
              </div>
              <div className="relative">
                <input
                  id={`limit-${f.key}`}
                  type="number"
                  min="0"
                  step="any"
                  className="input num pr-24"
                  value={form[f.key] ?? ""}
                  onChange={(e) => setForm((prev) => ({ ...prev, [f.key]: e.target.value }))}
                />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[10.5px] text-muted">{f.unit}</span>
              </div>
            </div>
          ))}
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-line/70 pt-4">
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy !== null}>{busy === "save" ? "Saving…" : "Save risk limits"}</button>
          <button type="button" className="btn" onClick={() => void putLimits(LIMIT_DEFAULTS, "defaults")} disabled={busy !== null}>{busy === "defaults" ? "Restoring…" : "Restore defaults"}</button>
          {data && (
            <span className="ml-auto text-[11px] text-muted">
              Current: {LIMIT_FIELDS.map((f) => `${data[f.key] ?? "—"}`).join(" / ")}
            </span>
          )}
        </div>
      </Card>

      <div className="space-y-4">
        <Card className="p-5">
          <p className="kicker mb-2">How limits are used</p>
          <ul className="space-y-2.5 text-[12.5px] leading-relaxed text-muted">
            <li className="flex gap-2"><Shield size={14} className="mt-0.5 shrink-0 text-accent" /><span><strong className="font-medium text-ink">Paper trading:</strong> the backend rejects orders that would exceed the maximum single position weight or maximum order value. Close orders are always allowed so you can reduce risk.</span></li>
            <li className="flex gap-2"><Shield size={14} className="mt-0.5 shrink-0 text-accent" /><span><strong className="font-medium text-ink">Broker orders:</strong> previews and orders through a connected broker run the same server-side risk checks before anything is sent.</span></li>
            <li className="flex gap-2"><FlaskConical size={14} className="mt-0.5 shrink-0 text-accent" /><span><strong className="font-medium text-ink">Portfolio risk:</strong> the limits check flags when the largest position, concentration, drawdown or worst day exceeds your thresholds.</span></li>
          </ul>
        </Card>
        <Card className="p-5">
          <p className="kicker mb-2">Worked defaults</p>
          <div className="overflow-hidden rounded-lg border border-line">
            <table className="table-base">
              <thead><tr><th>Limit</th><th className="text-right">Default</th></tr></thead>
              <tbody>
                {LIMIT_FIELDS.map((f) => (
                  <tr key={f.key}>
                    <td className="text-[12px] text-muted">{f.label}</td>
                    <td className="num text-right text-[12px] text-ink">{LIMIT_DEFAULTS[f.key].toLocaleString("en-US")}{f.key === "max_order_value" ? "" : "%"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-muted">Limits are guardrails you set for yourself. They do not guarantee fills, prevent gaps beyond stops, or protect against market loss.</p>
        </Card>
      </div>
    </div>
  );
}

/* ── Scenario analysis ────────────────────────────────────────────── */
const SHOCK_CLASSES: { id: string; label: string }[] = [
  { id: "index", label: "Indices" },
  { id: "equity", label: "Equities" },
  { id: "crypto", label: "Crypto" },
  { id: "forex", label: "Forex" },
  { id: "commodity", label: "Commodities" },
  { id: "bond", label: "Bonds" },
  { id: "macro", label: "Macro" },
];

function ScenarioTab({ portfolios, selectedId, setSelectedId }: { portfolios: PortfolioRow[]; selectedId: number | null; setSelectedId: (id: number) => void }) {
  const toast = useToast();
  const presetsApi = useApi<ScenarioPreset[]>("/api/risk/scenarios/presets");
  const presets = useMemo(() => presetsApi.data || [], [presetsApi.data]);
  const [mode, setMode] = useState<"preset" | "custom">("preset");
  const [presetKey, setPresetKey] = useState("");
  const [marketShock, setMarketShock] = useState("");
  const [classShocks, setClassShocks] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ScenarioResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!presets.length) return;
    setPresetKey((prev) => (prev && presets.some((p) => p.key === prev) ? prev : presets[0].key));
  }, [presets]);

  useEffect(() => {
    setResult(null);
    setError(null);
  }, [selectedId]);

  const ccy = portfolios.find((p) => p.id === selectedId)?.base_currency || "USD";

  const runPreset = async () => {
    if (selectedId === null) {
      toast.error("Choose a portfolio first.");
      return;
    }
    if (!presetKey) {
      toast.error("Choose a scenario preset.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api<ScenarioResult>("/api/risk/scenario", { method: "POST", body: { portfolio_id: selectedId, preset: presetKey } });
      setResult(res);
    } catch (err: any) {
      setError(err?.message || "Scenario could not be run.");
      setResult(null);
    } finally {
      setBusy(false);
    }
  };

  const runCustom = async () => {
    if (selectedId === null) {
      toast.error("Choose a portfolio first.");
      return;
    }
    const shocks: { market?: number; asset_class?: Record<string, number> } = {};
    const assetClass: Record<string, number> = {};
    for (const c of SHOCK_CLASSES) {
      const raw = (classShocks[c.id] ?? "").trim();
      if (raw === "") continue;
      const value = Number(raw);
      if (!Number.isFinite(value)) {
        toast.error(`${c.label} shock must be a number.`);
        return;
      }
      assetClass[c.id] = value;
    }
    if (Object.keys(assetClass).length > 0) shocks.asset_class = assetClass;
    const mRaw = marketShock.trim();
    if (mRaw !== "") {
      const value = Number(mRaw);
      if (!Number.isFinite(value)) {
        toast.error("Market shock must be a number.");
        return;
      }
      shocks.market = value;
    }
    if (!shocks.market && !shocks.asset_class) {
      toast.error("Enter at least one shock percentage. Use negative values for declines.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await api<ScenarioResult>("/api/risk/scenario", { method: "POST", body: { portfolio_id: selectedId, shocks } });
      setResult(res);
    } catch (err: any) {
      setError(err?.message || "Scenario could not be run.");
      setResult(null);
    } finally {
      setBusy(false);
    }
  };

  const activePreset = presets.find((p) => p.key === presetKey);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        {portfolios.map((p) => (
          <button key={p.id} type="button" onClick={() => setSelectedId(p.id)} className={cn("chip py-1.5", p.id === selectedId ? "chip-active" : "hover:text-ink")}>
            {p.name}
          </button>
        ))}
        <Segmented
          className="ml-auto"
          value={mode}
          onChange={setMode}
          options={[
            { value: "preset", label: "Preset scenarios" },
            { value: "custom", label: "Custom shocks" },
          ]}
        />
      </div>

      {selectedId === null ? (
        <EmptyState icon={<FlaskConical size={24} />} title="No portfolio selected" message="Create a portfolio first, then stress-test its holdings against rate, equity, crypto, oil and dollar shocks." action={<Link href="/portfolio" className="btn btn-primary">Go to Portfolio</Link>} />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[390px_minmax(0,1fr)]">
          {/* Controls */}
          <Card className="h-fit p-5">
            {mode === "preset" ? (
              <>
                <SectionHeading kicker="Preset" title="Choose a scenario" description="Deterministic percentage shocks applied to current holdings; cash is unchanged." />
                {presetsApi.loading && presets.length === 0 ? (
                  <LoadingBlock label="Loading presets" className="py-6" />
                ) : presetsApi.error && presets.length === 0 ? (
                  <ErrorState message={presetsApi.error} onRetry={presetsApi.refetch} />
                ) : (
                  <div className="space-y-2" role="radiogroup" aria-label="Scenario presets">
                    {presets.map((p) => (
                      <button
                        key={p.key}
                        type="button"
                        role="radio"
                        aria-checked={presetKey === p.key}
                        onClick={() => setPresetKey(p.key)}
                        className={cn("block w-full rounded-xl border px-3.5 py-3 text-left transition-colors", presetKey === p.key ? "border-accent/55 bg-accent/[0.08]" : "border-line hover:bg-surface-2/50")}
                      >
                        <span className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-medium text-ink">{p.label}</span>
                          <span className={cn("h-3.5 w-3.5 shrink-0 rounded-full border", presetKey === p.key ? "border-accent bg-accent shadow-[inset_0_0_0_3px_rgb(var(--surface))]" : "border-line")} />
                        </span>
                        <span className="mt-1 block text-[11.5px] leading-relaxed text-muted">{p.description}</span>
                      </button>
                    ))}
                  </div>
                )}
                <button type="button" className="btn btn-primary mt-4 w-full" onClick={() => void runPreset()} disabled={busy || !presetKey}>{busy ? "Running scenario…" : "Run scenario"}</button>
              </>
            ) : (
              <>
                <SectionHeading kicker="Custom" title="Define your own shock" description="Enter percentage moves. Use negative values for declines, e.g. -10 means a 10% fall." />
                <div className="space-y-3">
                  <div>
                    <label className="label" htmlFor="sc-market">Broad market shock (%)</label>
                    <input id="sc-market" type="number" step="any" className="input num" value={marketShock} onChange={(e) => setMarketShock(e.target.value)} placeholder="Applies to holdings without a specific shock, e.g. -8" />
                  </div>
                  <div>
                    <p className="label mb-1.5">Asset-class shocks (%)</p>
                    <div className="grid grid-cols-2 gap-2.5">
                      {SHOCK_CLASSES.map((c) => (
                        <div key={c.id}>
                          <label className="mb-1 block text-[11.5px] text-muted" htmlFor={`sc-${c.id}`}>{c.label}</label>
                          <input
                            id={`sc-${c.id}`}
                            type="number"
                            step="any"
                            className="input num"
                            value={classShocks[c.id] ?? ""}
                            onChange={(e) => setClassShocks((prev) => ({ ...prev, [c.id]: e.target.value }))}
                            placeholder="0"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                  <p className="text-[11.5px] leading-relaxed text-muted">A specific asset-class shock takes priority over the broad market shock. Cash is never shocked.</p>
                  <button type="button" className="btn btn-primary w-full" onClick={() => void runCustom()} disabled={busy}>{busy ? "Running scenario…" : "Run custom scenario"}</button>
                </div>
              </>
            )}
            {mode === "preset" && activePreset && (
              <p className="mt-3 text-[11px] leading-relaxed text-muted">Preset shocks are fixed assumptions shipped with Avel Trading Pannel, not forecasts.</p>
            )}
          </Card>

          {/* Result */}
          <div className="min-w-0 space-y-5">
            {error && <ErrorState message={error} />}
            {!result && !error && (
              <Card className="flex min-h-[300px] flex-col items-center justify-center gap-3 p-8 text-center">
                <span className="grid h-11 w-11 place-items-center rounded-full bg-accent/10 text-accent"><FlaskConical size={19} /></span>
                <p className="font-display text-xl text-ink">What if…?</p>
                <p className="max-w-md text-[13px] leading-relaxed text-muted">Pick a preset or enter your own shocks, then run the scenario to see how the current holdings would change in value. Results are hypothetical, linear estimates and not predictions.</p>
              </Card>
            )}
            {result && (
              <>
                {(result.is_demo_assets?.length || 0) > 0 && (
                  <DemoNotice>Holdings {result.is_demo_assets!.join(", ")} are valued with simulated demo prices, so this scenario is illustrative only.</DemoNotice>
                )}
                <Card className="p-5">
                  <SectionHeading kicker={result.preset === "custom" ? "Custom scenario" : "Preset scenario"} title={result.preset_label} description={result.preset_description || "Percentage shock applied to the current holdings of this portfolio; cash unchanged."} />
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                    <Stat label="Value before" value={fmtMoney(result.total.value_before, ccy)} />
                    <Stat label="Value after" value={fmtMoney(result.total.value_after, ccy)} />
                    <Stat label="Impact" value={fmtMoneySigned(result.total.impact, ccy)} tone={result.total.impact > 0 ? "up" : result.total.impact < 0 ? "down" : undefined} />
                    <Stat label="Impact %" value={`${result.total.impact_pct > 0 ? "+" : ""}${result.total.impact_pct.toFixed(2)}%`} tone={result.total.impact_pct > 0 ? "up" : result.total.impact_pct < 0 ? "down" : undefined} sub={`Cash ${fmtMoney(result.total.cash, ccy)} unchanged`} />
                  </div>

                  {(result.shocks_applied?.market !== undefined || (result.shocks_applied?.asset_class && Object.keys(result.shocks_applied.asset_class).length > 0)) && (
                    <div className="mt-4 flex flex-wrap items-center gap-1.5">
                      <span className="kicker mr-1">Shocks applied</span>
                      {result.shocks_applied.market !== undefined && <span className="chip">Market <span className="num">{result.shocks_applied.market > 0 ? "+" : ""}{result.shocks_applied.market}%</span></span>}
                      {result.shocks_applied.asset_class && Object.entries(result.shocks_applied.asset_class as Record<string, number>).map(([k, v]) => (
                        <span key={k} className="chip capitalize">{k} <span className="num">{v > 0 ? "+" : ""}{v}%</span></span>
                      ))}
                    </div>
                  )}

                  {result.positions.length === 0 ? (
                    <EmptyState title="No holdings to shock" message="This portfolio has no open positions. Record transactions first." />
                  ) : (
                    <div className="mt-4 overflow-x-auto rounded-xl border border-line">
                      <table className="table-base min-w-[620px]">
                        <thead>
                          <tr>
                            <th>Holding</th>
                            <th>Class</th>
                            <th className="text-right">Value before</th>
                            <th className="text-right">Shock</th>
                            <th className="text-right">Value after</th>
                            <th className="text-right">Impact</th>
                          </tr>
                        </thead>
                        <tbody>
                          {[...result.positions].sort((a, b) => a.impact - b.impact).map((p) => (
                            <tr key={p.symbol}>
                              <td><span className="num text-[12.5px] font-semibold text-ink">{p.symbol}</span></td>
                              <td className="text-[11.5px] capitalize text-muted">{p.asset_class}</td>
                              <td className="num text-right text-[12.5px] text-muted">{fmtMoney(p.value_before, ccy)}</td>
                              <td className={cn("num text-right text-[12.5px]", p.shock_pct < 0 ? "down" : p.shock_pct > 0 ? "up" : "text-muted")}>{p.shock_pct > 0 ? "+" : ""}{p.shock_pct.toFixed(2)}%</td>
                              <td className="num text-right text-[12.5px] text-ink">{fmtMoney(p.value_after, ccy)}</td>
                              <td className={cn("num text-right text-[12.5px] font-medium", p.impact < 0 ? "down" : p.impact > 0 ? "up" : "text-muted")}>{fmtMoneySigned(p.impact, ccy)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <p className="mt-3 text-[11.5px] leading-relaxed text-muted">{result.method}</p>
                </Card>
                <p className="text-[11px] leading-relaxed text-muted">Scenario analysis applies simple linear shocks to current market values. It ignores correlations changing under stress, liquidity, currency effects, taxes and fees. Actual losses can be larger.</p>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
