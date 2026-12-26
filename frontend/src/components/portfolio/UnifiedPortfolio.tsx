"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, CheckCircle2, Layers, RefreshCw, ShieldCheck, TriangleAlert, Wallet, XCircle } from "lucide-react";
import { useApi } from "@/lib/hooks";
import { cn, fmtDate, relativeTime } from "@/lib/format";
import { Badge, DataBadge, EmptyState, ErrorState, LoadingBlock, SectionHeading, Segmented } from "@/components/ui";
import { Donut } from "@/components/charts";
import { WeightBar, fmtMoney, fmtMoneySigned } from "@/components/wealth/shared";

/* ── API response shapes (backend/app/analytics/unified_portfolio.py) ── */
export interface UnifiedAllocationRow {
  label: string;
  value: number;
  weight_pct: number;
}

export interface UnifiedPosition {
  source_type: "manual" | "broker" | "wallet" | string;
  source_id: string;
  source_label: string;
  verified: boolean;
  symbol: string;
  name: string;
  asset_class: string;
  quantity: number;
  price: number | null;
  price_source?: string | null;
  price_is_demo?: boolean;
  value: number | null;
  currency: string;
  unrealized_pnl: number | null;
  weight_pct: number;
  synced_at: string;
  note?: string | null;
  custody?: string;
  side?: string | null;
}

export interface UnifiedSource {
  type: "manual" | "broker" | "wallet" | string;
  id: string;
  label: string;
  verified: boolean;
  environment: string | null;
  status: "ok" | "error" | string;
  ok: boolean;
  error: string | null;
  synced_at: string;
  account: { equity?: number | null; cash?: number | null; buying_power?: number | null; currency?: string } | null;
  holdings_count: number;
  note?: string;
  unpriced_assets?: string[];
  chain?: string;
  address?: string;
  network?: string;
  explorer_url?: string;
  rpc_host?: string;
  transactions_count?: number;
}

export interface UnifiedPortfolioResponse {
  as_of: string;
  base_currency: string;
  include: string[];
  totals: {
    total_value: number;
    verified_value: number;
    manual_value: number;
    invested_value: number;
    cash_value: number;
    unrealized_pnl: number | null;
    unrealized_pnl_sources: number;
    sources_total: number;
    sources_ok: number;
    sources_error: number;
    unpriced_positions: number;
    unpriced_cash: number;
  };
  allocation: {
    by_asset_class: UnifiedAllocationRow[];
    by_currency: UnifiedAllocationRow[];
    by_source: UnifiedAllocationRow[];
  };
  positions: UnifiedPosition[];
  by_symbol: Array<{
    symbol: string;
    name: string;
    asset_class: string;
    quantity: number;
    value: number;
    unpriced: boolean;
    sources: string[];
    verified: boolean;
  }>;
  sources: UnifiedSource[];
  source_values: Array<{ id: string; label: string; type: string; verified: boolean; value: number }>;
  cash: Array<{ source_type: string; source_id: string; source_label: string; verified: boolean; currency: string; amount: number; value: number | null }>;
  unpriced: { positions: Array<{ symbol: string; source_label: string; quantity: number }>; cash: unknown[] };
  notes: string[];
  methods: Record<string, string>;
}

type AllocKey = "asset_class" | "currency" | "source";
type IncludeKey = "manual" | "brokers" | "wallets";

const INCLUDE_OPTIONS: { key: IncludeKey; label: string; hint: string }[] = [
  { key: "manual", label: "Manual", hint: "Portfolios you record yourself" },
  { key: "brokers", label: "Brokers", hint: "Connected broker accounts (Alpaca, Kraken, Coinbase)" },
  { key: "wallets", label: "Wallets", hint: "Tracked public wallet addresses" },
];

const TYPE_LABEL: Record<string, string> = { manual: "Manual", broker: "Broker", wallet: "Wallet" };
const TYPE_TONE: Record<string, "neutral" | "accent" | "info"> = { manual: "neutral", broker: "accent", wallet: "info" };

function fmtQty(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return value.toLocaleString("en-US", { maximumFractionDigits: 8 });
}

function envBadge(src: UnifiedSource): { label: string; tone: "warn" | "info" | "neutral" | "down" } {
  if (src.type === "broker") {
    if (src.environment === "live") return { label: "LIVE", tone: "warn" };
    if (src.environment === "paper") return { label: "Paper endpoint", tone: "info" };
    return { label: "Broker", tone: "neutral" };
  }
  if (src.type === "wallet") return { label: "On-chain · read-only", tone: "info" };
  return { label: "Manual", tone: "neutral" };
}

export function UnifiedPortfolio({ onOpenManual }: { onOpenManual?: () => void }) {
  const [include, setInclude] = useState<Record<IncludeKey, boolean>>({ manual: true, brokers: true, wallets: true });
  const [allocKey, setAllocKey] = useState<AllocKey>("asset_class");

  const includeParam = useMemo(
    () => (Object.keys(include) as IncludeKey[]).filter((k) => include[k]).join(","),
    [include],
  );
  const state = useApi<UnifiedPortfolioResponse>(
    `/api/unified-portfolio?include=${encodeURIComponent(includeParam)}`,
    [includeParam],
    { refreshMs: 60000 },
  );
  const data = state.data;

  const toggleInclude = (key: IncludeKey) => {
    setInclude((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      // The backend treats an empty include list as "everything", so never allow zero selections.
      if (!next.manual && !next.brokers && !next.wallets) return prev;
      return next;
    });
  };

  if (state.loading && !data) return <LoadingBlock label="Building your unified portfolio" />;
  if (state.error && !data) return <ErrorState message={`Unified portfolio unavailable: ${state.error}`} onRetry={state.refetch} />;
  if (!data) return null;

  const { totals, allocation } = data;
  const allocRows = allocKey === "asset_class" ? allocation.by_asset_class : allocKey === "currency" ? allocation.by_currency : allocation.by_source;
  const allocTotal = allocRows.reduce((acc, r) => acc + (r.value || 0), 0);
  const symbolsCompact = data.base_currency === "USD" ? "$" : "";
  const noSources = totals.sources_total === 0;
  const hasAnything = data.positions.length > 0 || data.cash.length > 0;
  const hasUnpriced = data.unpriced.positions.length > 0 || (totals.unpriced_cash ?? 0) > 0;

  return (
    <div className="space-y-5">
      {/* Controls */}
      <div className="flex flex-col gap-3 rounded-xl border border-line/75 bg-surface/60 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="kicker mb-1.5">Sources included</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2" role="group" aria-label="Portfolio sources to include">
            {INCLUDE_OPTIONS.map((opt) => {
              const onlyOneOn = include[opt.key] && !INCLUDE_OPTIONS.some((o) => o.key !== opt.key && include[o.key]);
              return (
                <label key={opt.key} className="flex cursor-pointer items-center gap-2 text-[12.5px] text-ink" title={opt.hint}>
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 accent-[rgb(var(--accent))]"
                    checked={include[opt.key]}
                    disabled={onlyOneOn}
                    onChange={() => toggleInclude(opt.key)}
                  />
                  <span>{opt.label}</span>
                </label>
              );
            })}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-muted" title={fmtDate(data.as_of, { withTime: true })}>
            Refreshed {relativeTime(data.as_of)}
          </span>
          <button type="button" className="btn btn-sm" onClick={state.refetch} disabled={state.loading}>
            <RefreshCw size={12} className={state.loading ? "animate-spin" : ""} /> {state.loading ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>

      {state.error && data && (
        <p className="rounded-lg border border-warn/35 bg-warn/[0.06] px-3 py-2 text-[11.5px] leading-relaxed text-muted" role="status">
          Could not refresh the unified portfolio: {state.error}. Showing the last successful read from {relativeTime(data.as_of)}.
        </p>
      )}

      {noSources ? (
        <EmptyState
          icon={<Layers size={24} />}
          title="No connected sources yet"
          message="The unified portfolio combines manual portfolios with accounts you connect. Add your own Alpaca, Kraken or Coinbase keys in the broker console, or track a public wallet address in the Connections Center. Nothing is connected on your behalf."
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Link href="/connections" className="btn btn-primary btn-sm">
                <Wallet size={13} /> Open Connections Center
              </Link>
              <Link href="/live" className="btn btn-sm">
                <ShieldCheck size={13} /> Broker console
              </Link>
              {onOpenManual && (
                <button type="button" className="btn btn-sm" onClick={onOpenManual}>
                  Open manual portfolios
                </button>
              )}
            </div>
          }
        />
      ) : (
        <>
          {/* Hero */}
          <section className="card relative overflow-hidden p-5 sm:p-6">
            <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-accent/[0.07] blur-3xl" />
            <div className="relative flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="kicker">Unified portfolio · Nominal USD — no FX conversion</p>
                  {totals.sources_error > 0 ? (
                    <Badge tone="warn" title="Some connected sources returned an error and are excluded from totals">
                      {totals.sources_error} source{totals.sources_error === 1 ? "" : "s"} with errors
                    </Badge>
                  ) : (
                    <Badge tone="up" title="Every included source returned data">
                      All sources read
                    </Badge>
                  )}
                  {hasUnpriced && (
                    <Badge tone="warn" title="Some holdings or cash have no price feed; they are excluded from the value total">
                      {totals.unpriced_positions + (totals.unpriced_cash ?? 0)} unpriced
                    </Badge>
                  )}
                </div>
                <p className="num mt-2 text-[2.35rem] font-medium leading-none tracking-[-0.03em] text-ink">{fmtMoney(totals.total_value, "USD")}</p>
                <p className="mt-2 max-w-2xl text-[12px] leading-relaxed text-muted">
                  Total value of the sources that returned data. Verified value comes live from connected brokers and public blockchain RPCs;
                  manual value comes from portfolios you recorded yourself. No FX conversion is applied.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Link href="/connections" className="btn btn-sm">
                  <Wallet size={13} /> Connections
                </Link>
                <Link href="/live" className="btn btn-sm">
                  <ShieldCheck size={13} /> Brokers
                </Link>
              </div>
            </div>

            <div className="relative mt-5 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-line/70 pt-4 sm:grid-cols-3 xl:grid-cols-6">
              <UniStat
                label="Verified value"
                value={fmtMoney(totals.verified_value, "USD")}
                sub="Brokers + wallets"
                tone="up"
              />
              <UniStat label="Manual value" value={fmtMoney(totals.manual_value, "USD")} sub="Entered by you" />
              <UniStat label="Invested" value={fmtMoney(totals.invested_value, "USD")} sub="Holdings, excl. cash" />
              <UniStat label="Cash" value={fmtMoney(totals.cash_value, "USD")} sub="Priced cash only" />
              <UniStat
                label="Unrealised P&L"
                value={totals.unrealized_pnl === null ? "—" : fmtMoneySigned(totals.unrealized_pnl, "USD")}
                sub={totals.unrealized_pnl === null ? "Not reported by these sources" : `${totals.unrealized_pnl_sources} source${totals.unrealized_pnl_sources === 1 ? "" : "s"} report P&L`}
                tone={totals.unrealized_pnl === null ? undefined : totals.unrealized_pnl > 0 ? "up" : totals.unrealized_pnl < 0 ? "down" : undefined}
              />
              <UniStat
                label="Sources"
                value={`${totals.sources_ok} / ${totals.sources_total}`}
                sub={totals.sources_error > 0 ? `${totals.sources_error} failed` : "All read OK"}
              />
            </div>
          </section>

          {/* Allocation */}
          <div className="grid gap-5 xl:grid-cols-[1fr_1.15fr]">
            <section className="card p-5">
              <SectionHeading
                kicker="Mix"
                title="Allocation"
                description="Weights use priced positions and priced cash of the included sources."
                action={
                  <Segmented
                    size="sm"
                    value={allocKey}
                    onChange={setAllocKey}
                    options={[
                      { value: "asset_class", label: "Class" },
                      { value: "currency", label: "Currency" },
                      { value: "source", label: "Source" },
                    ]}
                  />
                }
              />
              {allocRows.length === 0 ? (
                <p className="rounded-lg border border-dashed border-line px-4 py-8 text-center text-[12.5px] text-muted">No priced holdings yet. Allocation appears when at least one position or cash balance has a value.</p>
              ) : (
                <>
                  <Donut
                    segments={allocRows.map((r) => ({ label: r.label, value: r.value }))}
                    size={156}
                    centerValue={`${symbolsCompact}${allocTotal >= 1000 ? `${(allocTotal / 1000).toFixed(allocTotal >= 100000 ? 0 : 1)}k` : allocTotal.toFixed(0)}`}
                    centerLabel="Priced total"
                  />
                  <ul className="mt-4 space-y-2.5">
                    {allocRows.slice(0, 8).map((r) => (
                      <li key={r.label}>
                        <div className="mb-1 flex items-center justify-between gap-3 text-[12px]">
                          <span className="truncate capitalize text-muted">{r.label.replace(/_/g, " ")}</span>
                          <span className="num shrink-0 text-ink">
                            {r.weight_pct.toFixed(1)}% <span className="text-muted">· {fmtMoney(r.value, "USD")}</span>
                          </span>
                        </div>
                        <WeightBar pct={r.weight_pct} />
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>

            {/* Sources */}
            <section className="card p-5">
              <SectionHeading
                kicker="Accounts"
                title="Sources"
                description={`${totals.sources_ok} source${totals.sources_ok === 1 ? "" : "s"} read OK · ${totals.sources_error} with errors. Each source keeps its own label and sync time.`}
              />
              <div className="space-y-3">
                {data.sources.map((src) => {
                  const env = envBadge(src);
                  return (
                    <div key={src.id} className={cn("rounded-xl border p-3.5", src.ok ? "border-line bg-surface-2/25" : "border-down/35 bg-down/[0.04]")}>
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge tone={TYPE_TONE[src.type] || "neutral"}>{TYPE_LABEL[src.type] || src.type}</Badge>
                            <span className="truncate text-[13px] font-medium text-ink">{src.label}</span>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <Badge tone={env.tone}>{env.label}</Badge>
                            {src.ok ? (
                              <Badge tone="up"><CheckCircle2 size={10} /> OK</Badge>
                            ) : (
                              <Badge tone="down"><XCircle size={10} /> Error</Badge>
                            )}
                            {src.verified ? <Badge tone="up">Verified</Badge> : <Badge tone="neutral">Manual</Badge>}
                          </div>
                        </div>
                        <Link
                          href={src.type === "broker" ? "/live" : src.type === "wallet" ? "/connections" : "#manual"}
                          onClick={(e) => {
                            if (src.type === "manual" && onOpenManual) {
                              e.preventDefault();
                              onOpenManual();
                            }
                          }}
                          className="btn btn-ghost btn-sm shrink-0"
                        >
                          {src.type === "broker" ? "Broker console" : src.type === "wallet" ? "Wallets" : "Manual tab"} <ArrowUpRight size={12} />
                        </Link>
                      </div>

                      {src.account && (
                        <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[11.5px] sm:grid-cols-3">
                          <div>
                            <dt className="text-muted">Equity</dt>
                            <dd className="num text-ink">{fmtMoney(src.account.equity ?? null, src.account.currency || "USD")}</dd>
                          </div>
                          <div>
                            <dt className="text-muted">Cash</dt>
                            <dd className="num text-ink">{fmtMoney(src.account.cash ?? null, src.account.currency || "USD")}</dd>
                          </div>
                          <div>
                            <dt className="text-muted">Holdings</dt>
                            <dd className="num text-ink">{src.holdings_count}</dd>
                          </div>
                        </dl>
                      )}

                      {!src.ok && src.error && (
                        <p className="mt-2.5 rounded-lg border border-down/30 bg-down/[0.05] px-2.5 py-2 text-[11.5px] leading-relaxed text-down">
                          {src.error}
                        </p>
                      )}
                      {src.type === "wallet" && src.chain && (
                        <p className="mt-2 break-all text-[10.5px] leading-snug text-muted">
                          {src.network || src.chain} · <span className="font-mono">{src.address}</span>
                          {src.rpc_host ? ` · RPC ${src.rpc_host}` : ""}
                          {typeof src.transactions_count === "number" && src.transactions_count > 0 ? ` · ${src.transactions_count} recent transaction${src.transactions_count === 1 ? "" : "s"} read` : ""}
                        </p>
                      )}
                      <p className="mt-2 text-[10.5px] leading-snug text-muted">
                        {src.note ? `${src.note} ` : ""}Synced {relativeTime(src.synced_at)}{src.ok ? "" : " (last successful read unknown)"}.
                      </p>
                      {src.unpriced_assets && src.unpriced_assets.length > 0 && (
                        <p className="mt-1 text-[10.5px] leading-snug text-warn">
                          No price feed: {src.unpriced_assets.join(", ")}. These assets are excluded from the value total.
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          {/* Positions */}
          <section className="card overflow-hidden">
            <div className="px-5 pb-3 pt-5">
              <SectionHeading
                kicker="Holdings"
                title="All positions"
                description="One row per holding in its own custody location. Verified rows are read live from a broker account or public blockchain RPC; manual rows are entered by you."
                action={<Badge tone="neutral">{data.positions.length} position{data.positions.length === 1 ? "" : "s"}</Badge>}
                className="mb-0 border-t-0 pt-0"
              />
            </div>
            {data.positions.length === 0 ? (
              <div className="px-5 pb-5">
                <EmptyState
                  title="No open positions in the selected sources"
                  message={hasAnything ? "These sources only hold cash right now." : "Connect a broker, track a wallet or record manual transactions to see holdings here."}
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="table-base min-w-[1040px]">
                  <thead>
                    <tr>
                      <th>Source</th>
                      <th>Instrument</th>
                      <th className="text-right">Quantity</th>
                      <th className="text-right">Price</th>
                      <th className="text-right">Value (USD)</th>
                      <th>Weight</th>
                      <th className="text-right">Unrealised P&amp;L</th>
                      <th>Synced</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.positions.map((p, idx) => {
                      const unpriced = p.value === null;
                      return (
                        <tr key={`${p.source_id}-${p.symbol}-${idx}`}>
                          <td className="max-w-[210px]">
                            <div className="flex items-center gap-1.5">
                              <Badge tone={TYPE_TONE[p.source_type] || "neutral"}>{TYPE_LABEL[p.source_type] || p.source_type}</Badge>
                              {p.verified ? <Badge tone="up" title="Read live from a broker or public blockchain RPC">Verified</Badge> : <Badge tone="neutral" title="Entered by you — not verified with an institution">Manual</Badge>}
                            </div>
                            <p className="mt-1 truncate text-[11.5px] text-muted" title={p.source_label}>{p.source_label}</p>
                          </td>
                          <td>
                            <Link href={`/terminal?symbol=${encodeURIComponent(p.symbol)}`} className="num text-[13px] font-semibold text-ink hover:text-accent">{p.symbol}</Link>
                            <div className="mt-0.5 truncate text-[11.5px] text-muted" title={p.name}>{p.name}</div>
                            <span className="mt-0.5 block text-[10.5px] uppercase tracking-[0.12em] text-muted/80">{p.asset_class}{p.side === "short" ? " · short" : ""}</span>
                          </td>
                          <td className="num text-right text-[12.5px] text-ink">{fmtQty(p.quantity)}</td>
                          <td className="text-right">
                            {p.price === null || p.price === undefined ? (
                              <span className="text-[12px] text-muted">—</span>
                            ) : (
                              <>
                                <span className="num block text-[12.5px] text-ink">{fmtMoney(p.price, p.currency || "USD")}</span>
                                <span className="mt-0.5 flex flex-wrap items-center justify-end gap-1 text-[10.5px] text-muted">
                                  {p.price_is_demo ? (
                                    <DataBadge isDemo sourceLabel={p.price_source || undefined} freshnessLabel="Demo price" title="This price is simulated demo data, not live market data" />
                                  ) : (
                                    <span className="max-w-[170px] truncate" title={p.price_source || ""}>{p.price_source || "Price source unknown"}</span>
                                  )}
                                </span>
                              </>
                            )}
                            {p.price === null && p.price_source && <span className="mt-0.5 block text-[10.5px] text-muted">{p.price_source}</span>}
                          </td>
                          <td className="text-right">
                            {unpriced ? (
                              <Badge tone="warn" title="No price feed is available. This position is excluded from the value total — it is not counted as zero.">Unpriced</Badge>
                            ) : (
                              <span className="num text-[12.5px] font-medium text-ink">{fmtMoney(p.value, "USD")}</span>
                            )}
                          </td>
                          <td className="w-[100px]">
                            {unpriced ? (
                              <span className="text-[12px] text-muted">—</span>
                            ) : (
                              <>
                                <span className="num text-[12px] text-ink">{p.weight_pct.toFixed(2)}%</span>
                                <WeightBar pct={p.weight_pct} className="mt-1.5" />
                              </>
                            )}
                          </td>
                          <td className="text-right">
                            {p.unrealized_pnl === null || p.unrealized_pnl === undefined ? (
                              <span className="text-[12px] text-muted" title="This source does not report unrealised P&L for this position">—</span>
                            ) : (
                              <span className={cn("num text-[12.5px] font-medium", p.unrealized_pnl > 0 ? "up" : p.unrealized_pnl < 0 ? "down" : "text-muted")}>
                                {fmtMoneySigned(p.unrealized_pnl, "USD")}
                              </span>
                            )}
                          </td>
                          <td className="whitespace-nowrap text-[11px] text-muted" title={fmtDate(p.synced_at, { withTime: true })}>
                            {relativeTime(p.synced_at)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {data.positions.some((p) => p.note) && (
              <p className="border-t border-line/60 px-5 py-2.5 text-[11px] leading-snug text-muted">
                Position notes: {Array.from(new Set(data.positions.map((p) => p.note).filter(Boolean))).slice(0, 3).join(" · ")}
              </p>
            )}
          </section>

          {/* By symbol */}
          <section className="card overflow-hidden">
            <div className="px-5 pb-3 pt-5">
              <SectionHeading
                kicker="Aggregation"
                title="By symbol"
                description="Combined quantity for the same asset across sources. Custody stays separate: a coin held at a broker and in a wallet appears as one symbol here with both sources listed."
                className="mb-0 border-t-0 pt-0"
              />
            </div>
            {data.by_symbol.length === 0 ? (
              <p className="px-5 pb-5 text-[12.5px] text-muted">No positions to aggregate yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="table-base min-w-[820px]">
                  <thead>
                    <tr>
                      <th>Symbol</th>
                      <th>Name</th>
                      <th>Class</th>
                      <th className="text-right">Combined quantity</th>
                      <th className="text-right">Value (USD)</th>
                      <th>Sources</th>
                      <th>Verification</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.by_symbol.map((row) => (
                      <tr key={row.symbol}>
                        <td>
                          <Link href={`/terminal?symbol=${encodeURIComponent(row.symbol)}`} className="num text-[13px] font-semibold text-ink hover:text-accent">{row.symbol}</Link>
                        </td>
                        <td className="max-w-[200px] truncate text-[12px] text-muted" title={row.name}>{row.name}</td>
                        <td className="text-[11.5px] capitalize text-muted">{row.asset_class.replace(/_/g, " ")}</td>
                        <td className="num text-right text-[12.5px] text-ink">{fmtQty(row.quantity)}</td>
                        <td className="text-right">
                          {row.unpriced && row.value === 0 ? (
                            <Badge tone="warn">Unpriced</Badge>
                          ) : (
                            <>
                              <span className="num text-[12.5px] text-ink">{fmtMoney(row.value, "USD")}</span>
                              {row.unpriced && <span className="mt-0.5 block text-[10px] text-warn">partial: some lots unpriced</span>}
                            </>
                          )}
                        </td>
                        <td>
                          <span className="flex flex-wrap gap-1">
                            {row.sources.map((s) => (
                              <span key={s} className="rounded-md border border-line/80 bg-surface-2/40 px-1.5 py-0.5 text-[10.5px] text-muted">{s}</span>
                            ))}
                          </span>
                        </td>
                        <td>
                          {row.verified ? <Badge tone="up">Verified</Badge> : <Badge tone="neutral">Manual</Badge>}
                          {row.verified && row.sources.length > 1 && <span className="mt-0.5 block text-[10px] text-muted">includes manual</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Unpriced */}
          {hasUnpriced && (
            <section className="card border-warn/35 p-5">
              <SectionHeading
                kicker="Data quality"
                title="Unpriced holdings"
                description="These holdings or cash balances have no price feed, so they are excluded from the value total. They are never counted as zero."
              />
              <ul className="space-y-2 text-[12.5px]">
                {data.unpriced.positions.map((u, i) => (
                  <li key={`${u.symbol}-${u.source_label}-${i}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line/70 bg-surface-2/25 px-3 py-2">
                    <span className="min-w-0">
                      <span className="num font-medium text-ink">{u.symbol}</span>
                      <span className="text-muted"> · {u.source_label}</span>
                    </span>
                    <span className="num text-[12px] text-muted">Quantity {fmtQty(u.quantity)}</span>
                  </li>
                ))}
              </ul>
              {data.unpriced.cash.length > 0 && (
                <p className="mt-2.5 text-[11.5px] leading-relaxed text-muted">
                  {data.unpriced.cash.length} cash balance{data.unpriced.cash.length === 1 ? " has" : "s have"} no USD conversion (no FX conversion is applied).
                </p>
              )}
            </section>
          )}

          {/* Notes */}
          <details className="card p-4 text-[12.5px] text-muted">
            <summary className="cursor-pointer select-none font-medium text-ink">Sources, verification and accounting notes</summary>
            <ul className="mt-3 space-y-1.5">
              {data.notes.map((line, idx) => (
                <li key={idx} className="flex gap-2"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-muted" /><span>{line}</span></li>
              ))}
            </ul>
            {Object.keys(data.methods || {}).length > 0 && (
              <div className="mt-3 border-t border-line/70 pt-3">
                <p className="kicker mb-2">Valuation methods</p>
                <dl className="space-y-1.5">
                  {Object.entries(data.methods).map(([k, v]) => (
                    <div key={k} className="flex flex-col gap-0.5 sm:flex-row sm:gap-2">
                      <dt className="shrink-0 font-medium text-ink/80">{k.replace(/_/g, " ")}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
            <p className="mt-3 flex items-start gap-2 border-t border-line/70 pt-3 text-[11.5px] leading-relaxed">
              <TriangleAlert size={13} className="mt-0.5 shrink-0 text-warn" />
              <span>Unified values are informational and are not investment advice. Confirm balances and fees with your broker or wallet before acting.</span>
            </p>
          </details>
        </>
      )}
    </div>
  );
}

function UniStat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "up" | "down" }) {
  return (
    <div className="min-w-0">
      <p className="kicker truncate">{label}</p>
      <p className={cn("num mt-1 truncate text-[15px] font-medium leading-tight", tone === "up" ? "up" : tone === "down" ? "down" : "text-ink")}>{value}</p>
      {sub && <p className="mt-0.5 truncate text-[10.5px] text-muted">{sub}</p>}
    </div>
  );
}

export default UnifiedPortfolio;
