"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Briefcase, Layers, Pencil, Plus, Shield, Sparkles, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useToast } from "@/lib/toast";
import { cn, fmtCompact, fmtDate, fmtPrice, relativeTime } from "@/lib/format";
import type { Instrument, PortfolioAIAnalysis, PortfolioDetail, PortfolioSummary, PortfolioTransaction, Quote } from "@/lib/types";
import { Badge, DataBadge, DemoNotice, EmptyState, ErrorState, LoadingBlock, Modal, PageHeader, PriceChange, SectionHeading, Segmented, Spinner } from "@/components/ui";
import { Donut, LineChart } from "@/components/charts";
import { SymbolSearch } from "@/components/wealth/SymbolSearch";
import { CURRENCIES, WeightBar, dayMonth, fmtMoney, fmtMoneySigned, shortDate } from "@/components/wealth/shared";
import { VizEmbed } from "@/components/viz/embed/VizEmbed";
import { UnifiedPortfolio } from "@/components/portfolio/UnifiedPortfolio";

type PortfolioRow = PortfolioSummary & { cash?: number | null; holdings_count?: number; error?: string | null };
type AllocView = "class" | "currency" | "asset";

export default function PortfolioPage() {
  const toast = useToast();
  const list = useApi<PortfolioRow[]>("/api/portfolios");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [txOpen, setTxOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteTx, setDeleteTx] = useState<PortfolioTransaction | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [allocView, setAllocView] = useState<AllocView>("class");
  const [view, setView] = useState<"manual" | "unified">("manual");

  const portfolios = useMemo(() => list.data || [], [list.data]);

  useEffect(() => {
    if (!list.data) return;
    setSelectedId((prev) => (prev !== null && list.data!.some((p) => p.id === prev) ? prev : list.data![0]?.id ?? null));
  }, [list.data]);

  const detail = useApi<PortfolioDetail>(selectedId !== null ? `/api/portfolios/${selectedId}` : null, [selectedId]);
  const d = detail.data && detail.data.id === selectedId ? detail.data : null;
  const ccy = d?.base_currency || "USD";

  const refreshAll = useCallback(() => {
    detail.refetch();
    list.refetch();
  }, [detail.refetch, list.refetch]);

  const confirmDeletePortfolio = async () => {
    if (selectedId === null) return;
    setDeleting(true);
    try {
      await api(`/api/portfolios/${selectedId}`, { method: "DELETE" });
      toast.success("Portfolio deleted.");
      setDeleteOpen(false);
      setSelectedId(null);
      await list.refetch();
    } catch (err: any) {
      toast.error(err?.message || "Could not delete the portfolio.");
    } finally {
      setDeleting(false);
    }
  };

  const confirmDeleteTx = async () => {
    if (selectedId === null || !deleteTx) return;
    setDeleting(true);
    try {
      await api(`/api/portfolios/${selectedId}/transactions/${deleteTx.id}`, { method: "DELETE" });
      toast.success("Transaction removed.");
      setDeleteTx(null);
      refreshAll();
    } catch (err: any) {
      toast.error(err?.message || "Could not delete the transaction.");
    } finally {
      setDeleting(false);
    }
  };

  const allocRows = d ? (allocView === "asset" ? d.allocation.by_asset : allocView === "currency" ? d.allocation.by_currency : d.allocation.by_class) : [];
  const allocTotal = allocRows.reduce((acc, r) => acc + (r.value || 0), 0);
  const symbolsCompact = ccy === "USD" ? "$" : "";

  return (
    <div>
      <PageHeader
        kicker="Wealth · Portfolio"
        title="Portfolio"
        description="One view of your wealth: manual portfolios and a unified portfolio across connected brokers, exchanges and tracked wallets. Every source is labelled and demo prices are always marked."
        actions={
          view === "manual" ? (
            <>
              <button type="button" className="btn" onClick={() => setCreateOpen(true)}>
                <Plus size={15} /> New portfolio
              </button>
              <button type="button" className="btn btn-primary" onClick={() => setTxOpen(true)} disabled={!d}>
                <Plus size={15} /> Add transaction
              </button>
            </>
          ) : undefined
        }
      />

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { value: "manual", label: "Manual portfolios" },
            { value: "unified", label: <span className="inline-flex items-center gap-1.5"><Layers size={13} /> Unified portfolio</span> },
          ]}
        />
        <p className="max-w-xl text-[11.5px] leading-snug text-muted">
          {view === "manual"
            ? "Manual journals: you record every buy and sell. Holdings are valued with the market data layer."
            : "Unified: verified holdings from connected brokers and tracked wallets plus your manual portfolios, with the source and sync time for each."}
        </p>
      </div>

      {view === "unified" ? (
        <UnifiedPortfolio onOpenManual={() => setView("manual")} />
      ) : (
      <>
      {list.loading && !list.data ? (
        <LoadingBlock label="Loading portfolios" />
      ) : list.error && !list.data ? (
        <ErrorState message={list.error} onRetry={list.refetch} />
      ) : portfolios.length === 0 ? (
        <EmptyState
          icon={<Briefcase size={24} />}
          title="No portfolios yet"
          message="Create a portfolio, set its starting cash and record your buys and sells. Avel Trading Pannel then values it with the latest quotes and builds performance, allocation and risk analytics."
          action={
            <button type="button" className="btn btn-primary" onClick={() => setCreateOpen(true)}>
              <Plus size={15} /> Create your first portfolio
            </button>
          }
        />
      ) : (
        <div className="space-y-5">
          {/* Portfolio switcher */}
          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Portfolios">
            {portfolios.map((p) => (
              <button
                key={p.id}
                type="button"
                role="tab"
                aria-selected={p.id === selectedId}
                onClick={() => setSelectedId(p.id)}
                className={cn("chip max-w-full py-1.5", p.id === selectedId ? "chip-active" : "hover:text-ink")}
              >
                <span className="truncate">{p.name}</span>
                {typeof p.return_pct === "number" && <span className={cn("num text-[10.5px]", p.return_pct > 0 ? "up" : p.return_pct < 0 ? "down" : "text-muted")}>{p.return_pct >= 0 ? "+" : ""}{p.return_pct.toFixed(2)}%</span>}
              </button>
            ))}
          </div>

          {selectedId !== null && !d && detail.error ? (
            <ErrorState message={detail.error} onRetry={detail.refetch} />
          ) : !d ? (
            <LoadingBlock label="Valuing portfolio" />
          ) : (
            <>
              {/* Hero */}
              <section className="card relative overflow-hidden p-5 sm:p-6">
                <div className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full bg-accent/[0.07] blur-3xl" />
                <div className="relative flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="kicker">Total value · {ccy}</p>
                      {d.quote_meta?.has_demo ? <Badge tone="demo" title="Some holdings are valued with simulated demo prices">Includes demo prices</Badge> : <Badge tone="up">Provider prices</Badge>}
                    </div>
                    <h2 className="mt-2 font-display text-[1.25rem] leading-tight text-ink">{d.name}</h2>
                    <p className="num mt-1 text-[2.35rem] font-medium leading-none tracking-[-0.03em] text-ink">{fmtMoney(d.total_value, ccy)}</p>
                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
                      <span className={cn("num font-medium", d.total_pnl > 0 ? "up" : d.total_pnl < 0 ? "down" : "text-muted")}>
                        {fmtMoneySigned(d.total_pnl, ccy)} <span className="font-sans text-[12px] text-muted">total P&amp;L</span>
                      </span>
                      <PriceChange value={d.return_pct} className="text-[13px]" />
                      <span className="text-[12px] text-muted">against starting capital {fmtMoney(d.starting_cash, ccy)}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className="btn btn-sm" onClick={() => setAiOpen(true)}>
                      <Sparkles size={13} className="text-accent" /> AI analysis
                    </button>
                    <button type="button" className="btn btn-sm" onClick={() => setEditOpen(true)}>
                      <Pencil size={13} /> Edit
                    </button>
                    <Link href="/risk" className="btn btn-sm">
                      <Shield size={13} /> Risk analytics
                    </Link>
                    <button type="button" className="btn btn-sm btn-danger" onClick={() => setDeleteOpen(true)}>
                      <Trash2 size={13} /> Delete
                    </button>
                  </div>
                </div>

                <div className="relative mt-5 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-line/70 pt-4 sm:grid-cols-3 xl:grid-cols-6">
                  <MoneyStat label="Cash" value={fmtMoney(d.cash, ccy)} />
                  <MoneyStat label="Invested" value={fmtMoney(d.totals.market_value, ccy)} />
                  <MoneyStat label="Unrealised P&L" value={fmtMoneySigned(d.totals.unrealized_pnl, ccy)} tone={d.totals.unrealized_pnl > 0 ? "up" : d.totals.unrealized_pnl < 0 ? "down" : undefined} />
                  <MoneyStat label="Realised P&L" value={fmtMoneySigned(d.totals.realized_pnl, ccy)} tone={d.totals.realized_pnl > 0 ? "up" : d.totals.realized_pnl < 0 ? "down" : undefined} />
                  <MoneyStat label="Fees paid" value={fmtMoney(d.fees_paid ?? 0, ccy)} />
                  <MoneyStat label="Transactions" value={String(d.trade_count ?? d.transactions.length)} />
                </div>
              </section>

              {d.quote_meta?.has_demo && (
                <DemoNotice>
                  Demo prices are used for {d.quote_meta.is_demo_assets && d.quote_meta.is_demo_assets.length > 0 ? d.quote_meta.is_demo_assets.join(", ") : "some holdings"}. Values, P&amp;L and charts are illustrative and not real market valuations.
                  {Array.isArray(d.quote_meta.sources) && d.quote_meta.sources.length > 0 ? ` Sources in use: ${d.quote_meta.sources.join(", ")}.` : ""}
                </DemoNotice>
              )}

              {/* Performance + allocation */}
              <div className="grid gap-5 xl:grid-cols-[1.55fr_1fr]">
                <section className="card p-5">
                  <SectionHeading
                    kicker="History"
                    title="Portfolio value"
                    description="Daily closes from the first transaction to today; cash and carry-forward closes included."
                    action={<Badge tone="neutral">{d.performance.length} days</Badge>}
                  />
                  <LineChart
                    data={(d.performance || []).map((p) => ({ x: p.date, y: p.value }))}
                    height={252}
                    formatValue={(v) => fmtCompact(v, symbolsCompact)}
                    formatX={(x) => shortDate(String(x)).replace(/\s\d{4}$/, "")}
                  />
                </section>

                <section className="card p-5">
                  <SectionHeading
                    kicker="Mix"
                    title="Allocation"
                    action={
                      <Segmented
                        size="sm"
                        value={allocView}
                        onChange={setAllocView}
                        options={[
                          { value: "class", label: "Class" },
                          { value: "currency", label: "Currency" },
                          { value: "asset", label: "Asset" },
                        ]}
                      />
                    }
                  />
                  {allocRows.length === 0 ? (
                    <EmptyState title="No allocation yet" message="Record a transaction to see how the portfolio is distributed." />
                  ) : (
                    <>
                      <Donut
                        segments={allocRows.map((r) => ({ label: r.label, value: r.value }))}
                        size={156}
                        centerValue={fmtCompact(allocTotal, symbolsCompact)}
                        centerLabel="Total"
                      />
                      <ul className="mt-4 space-y-2.5">
                        {allocRows.slice(0, 6).map((r) => (
                          <li key={r.label}>
                            <div className="mb-1 flex items-center justify-between gap-3 text-[12px]">
                              <span className="truncate text-muted">{r.label}</span>
                              <span className="num shrink-0 text-ink">
                                {r.weight_pct.toFixed(1)}% <span className="text-muted">· {fmtMoney(r.value, ccy)}</span>
                              </span>
                            </div>
                            <WeightBar pct={r.weight_pct} />
                          </li>
                        ))}
                      </ul>
                      <p className="mt-3 text-[11px] leading-snug text-muted">Weights include cash and sum to 100% of total portfolio value.</p>
                    </>
                  )}
                </section>
              </div>

              {/* Allocation in 3D */}
              <VizEmbed
                vizId="mini-allocation"
                label="3D · Allocation orb"
                href="/visualizations/portfolio-universe"
                linkLabel="Full portfolio universe"
                portfolioId={selectedId ?? undefined}
                bodyClassName="h-[380px]"
                note="Rings are asset classes sized by their weight in this portfolio. The orb follows the portfolio selected above and uses the same holdings, weights and quotes as the allocation table; demo prices stay labelled."
              />

              {/* Holdings */}
              <section className="card overflow-hidden">
                <div className="flex flex-wrap items-end justify-between gap-3 px-5 pb-3 pt-5">
                  <div>
                    <p className="kicker mb-1">Positions</p>
                    <h2 className="font-display text-[1.35rem] leading-tight text-ink">Holdings</h2>
                    <p className="mt-1 text-[12.5px] text-muted">{d.holdings.length} open {d.holdings.length === 1 ? "position" : "positions"} valued at the latest available quotes.</p>
                  </div>
                  <button type="button" className="btn btn-sm" onClick={() => setTxOpen(true)}>
                    <Plus size={13} /> Add transaction
                  </button>
                </div>
                {d.holdings.length === 0 ? (
                  <div className="px-5 pb-5">
                    <EmptyState
                      title="No open holdings"
                      message="Record a buy transaction to open your first position. Sells reduce or close positions using average-cost accounting."
                      action={<button type="button" className="btn btn-primary" onClick={() => setTxOpen(true)}><Plus size={15} /> Add transaction</button>}
                    />
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="table-base min-w-[940px]">
                      <thead>
                        <tr>
                          <th>Instrument</th>
                          <th className="text-right">Quantity</th>
                          <th className="text-right">Avg cost</th>
                          <th className="text-right">Last price</th>
                          <th className="text-right">Market value</th>
                          <th className="text-right">Unrealised P&amp;L</th>
                          <th>Weight</th>
                          <th className="text-right">Day</th>
                        </tr>
                      </thead>
                      <tbody>
                        {d.holdings.map((h) => (
                          <tr key={h.symbol}>
                            <td>
                              <Link href={`/terminal?symbol=${encodeURIComponent(h.symbol)}`} className="num text-[13px] font-semibold text-ink hover:text-accent">{h.symbol}</Link>
                              <div className="mt-0.5 flex items-center gap-2">
                                <span className="text-[11.5px] text-muted">{h.name}</span>
                                {h.is_demo && <DataBadge isDemo freshnessLabel="Demo" title="This holding is valued with simulated demo data" />}
                              </div>
                              <span className="mt-0.5 block text-[10.5px] uppercase tracking-[0.12em] text-muted/80">{h.asset_class}</span>
                            </td>
                            <td className="num text-right text-[12.5px] text-ink">{h.quantity.toLocaleString("en-US", { maximumFractionDigits: 6 })}</td>
                            <td className="num text-right text-[12.5px] text-muted">{fmtPrice(h.avg_cost, undefined, h.asset_class)}</td>
                            <td className="num text-right text-[12.5px] text-ink">
                              {h.last_price !== null && h.last_price !== undefined ? fmtPrice(h.last_price, undefined, h.asset_class) : <span className="text-muted" title={d.quote_meta?.note}>—</span>}
                            </td>
                            <td className="num text-right text-[12.5px] font-medium text-ink">{fmtMoney(h.market_value, ccy)}</td>
                            <td className="text-right">
                              <span className={cn("num block text-[12.5px] font-medium", h.unrealized_pnl > 0 ? "up" : h.unrealized_pnl < 0 ? "down" : "text-muted")}>{fmtMoneySigned(h.unrealized_pnl, ccy)}</span>
                              <PriceChange value={h.unrealized_pnl_pct} className="text-[11px]" />
                            </td>
                            <td className="w-[110px]">
                              <span className="num text-[12px] text-ink">{h.weight_pct.toFixed(1)}%</span>
                              <WeightBar pct={h.weight_pct} className="mt-1.5" />
                            </td>
                            <td className="text-right">
                              <PriceChange value={h.day_change_pct} className="text-[12px]" />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Transactions */}
              <section className="card overflow-hidden">
                <div className="flex flex-wrap items-end justify-between gap-3 px-5 pb-3 pt-5">
                  <div>
                    <p className="kicker mb-1">Ledger</p>
                    <h2 className="font-display text-[1.35rem] leading-tight text-ink">Transactions</h2>
                    <p className="mt-1 text-[12.5px] text-muted">Manually recorded buys and sells, newest first. Average-cost accounting.</p>
                  </div>
                </div>
                {d.transactions.length === 0 ? (
                  <div className="px-5 pb-5">
                    <EmptyState title="No transactions recorded" message="Add a buy or sell to start tracking this portfolio." />
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="table-base min-w-[820px]">
                      <thead>
                        <tr>
                          <th>Executed</th>
                          <th>Symbol</th>
                          <th>Side</th>
                          <th className="text-right">Quantity</th>
                          <th className="text-right">Price</th>
                          <th className="text-right">Fee</th>
                          <th className="text-right">Gross value</th>
                          <th>Note</th>
                          <th className="text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[...d.transactions].reverse().map((tx) => (
                          <tr key={tx.id}>
                            <td className="whitespace-nowrap text-[12px] text-muted" title={relativeTime(tx.executed_at)}>{fmtDate(tx.executed_at, { withTime: true })}</td>
                            <td>
                              <Link href={`/terminal?symbol=${encodeURIComponent(tx.symbol)}`} className="num text-[12.5px] font-semibold text-ink hover:text-accent">{tx.symbol}</Link>
                            </td>
                            <td>
                              <Badge tone={tx.side === "buy" ? "up" : "down"} className="capitalize">{tx.side}</Badge>
                            </td>
                            <td className="num text-right text-[12.5px] text-ink">{tx.quantity.toLocaleString("en-US", { maximumFractionDigits: 6 })}</td>
                            <td className="num text-right text-[12.5px] text-ink">{fmtMoney(tx.price, ccy)}</td>
                            <td className="num text-right text-[12.5px] text-muted">{fmtMoney(tx.fee, ccy)}</td>
                            <td className="num text-right text-[12.5px] text-ink">{fmtMoney(tx.quantity * tx.price, ccy)}</td>
                            <td className="max-w-[220px] truncate text-[12px] text-muted" title={tx.note}>{tx.note || "—"}</td>
                            <td className="text-right">
                              <button type="button" className="btn btn-ghost btn-sm hover:text-down" onClick={() => setDeleteTx(tx)} title="Delete transaction" aria-label={`Delete ${tx.side} ${tx.symbol} transaction`}>
                                <Trash2 size={13} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Methodology */}
              <details className="card p-4 text-[12.5px] text-muted">
                <summary className="cursor-pointer select-none font-medium text-ink">Accounting method &amp; data notes</summary>
                <ul className="mt-3 space-y-1.5">
                  {(d.methodology || []).map((line, idx) => (
                    <li key={idx} className="flex gap-2"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-muted" /><span>{line}</span></li>
                  ))}
                  {d.quote_meta?.note && <li className="flex gap-2"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-muted" /><span>{d.quote_meta.note}</span></li>}
                  <li className="flex gap-2"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-muted" /><span>Portfolios are manual tracking journals. Avel Trading Pannel does not connect to your brokerage account from this page, and nothing here is investment advice.</span></li>
                </ul>
              </details>
            </>
          )}
        </div>
      )}

      {/* Modals */}
      <PortfolioFormModal
        open={createOpen || editOpen}
        mode={createOpen ? "create" : "edit"}
        initial={editOpen && d ? { id: d.id, name: d.name, base_currency: d.base_currency, starting_cash: d.starting_cash } : null}
        onClose={() => { setCreateOpen(false); setEditOpen(false); }}
        onSaved={(p) => {
          setCreateOpen(false);
          setEditOpen(false);
          setSelectedId(p.id);
          list.refetch();
          detail.refetch();
        }}
      />

      {d && (
        <TransactionModal
          open={txOpen}
          onClose={() => setTxOpen(false)}
          portfolioId={d.id}
          currency={ccy}
          onSaved={() => {
            setTxOpen(false);
            refreshAll();
          }}
        />
      )}

      {d && <AIAnalysisModal open={aiOpen} onClose={() => setAiOpen(false)} portfolioId={d.id} portfolioName={d.name} />}

      <ConfirmModal
        open={deleteOpen}
        title="Delete portfolio"
        busy={deleting}
        confirmLabel="Delete portfolio"
        onClose={() => setDeleteOpen(false)}
        onConfirm={() => void confirmDeletePortfolio()}
      >
        <p className="text-[13px] leading-relaxed text-ink">
          Delete <strong>{d?.name}</strong> and its {d?.transactions.length ?? 0} recorded {(d?.transactions.length ?? 0) === 1 ? "transaction" : "transactions"}?
        </p>
        <p className="mt-2 text-[12px] leading-relaxed text-muted">Reports and AI analyses already generated stay in your library. This action cannot be undone.</p>
      </ConfirmModal>

      <ConfirmModal
        open={deleteTx !== null}
        title="Delete transaction"
        busy={deleting}
        confirmLabel="Delete transaction"
        onClose={() => setDeleteTx(null)}
        onConfirm={() => void confirmDeleteTx()}
      >
        <p className="text-[13px] leading-relaxed text-ink">
          Remove the <strong>{deleteTx?.side}</strong> of <strong>{deleteTx?.quantity}</strong> {deleteTx?.symbol} at {fmtMoney(deleteTx?.price, ccy)}?
        </p>
        <p className="mt-2 text-[12px] leading-relaxed text-muted">The remaining ledger is re-validated: if later sells depend on this buy, the server will keep the transaction and explain why.</p>
      </ConfirmModal>
      </>
      )}
    </div>
  );
}

/* ── Small presentational helpers ─────────────────────────────────── */
function MoneyStat({ label, value, tone }: { label: string; value: string; tone?: "up" | "down" }) {
  return (
    <div className="min-w-0">
      <p className="kicker truncate">{label}</p>
      <p className={cn("num mt-1 truncate text-[15px] font-medium leading-tight", tone === "up" ? "up" : tone === "down" ? "down" : "text-ink")}>{value}</p>
    </div>
  );
}

function ConfirmModal({
  open,
  title,
  children,
  busy,
  confirmLabel,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  children: React.ReactNode;
  busy: boolean;
  confirmLabel: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-danger" onClick={onConfirm} disabled={busy}>{busy ? "Working…" : confirmLabel}</button>
        </>
      }
    >
      {children}
    </Modal>
  );
}

/* ── Portfolio create/edit modal ──────────────────────────────────── */
function PortfolioFormModal({
  open,
  mode,
  initial,
  onClose,
  onSaved,
}: {
  open: boolean;
  mode: "create" | "edit";
  initial: { id: number; name: string; base_currency: string; starting_cash: number } | null;
  onClose: () => void;
  onSaved: (p: PortfolioDetail) => void;
}) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [cash, setCash] = useState("100000");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (mode === "edit" && initial) {
      setName(initial.name);
      setCurrency(initial.base_currency || "USD");
      setCash(String(initial.starting_cash));
    } else {
      setName("");
      setCurrency("USD");
      setCash("100000");
    }
  }, [open, mode, initial]);

  const submit = async () => {
    const amount = Number(cash);
    if (!name.trim()) {
      toast.error("Enter a name for the portfolio.");
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error("Starting cash must be a number greater than zero.");
      return;
    }
    setBusy(true);
    try {
      const body = { name: name.trim(), base_currency: currency, starting_cash: amount };
      const saved =
        mode === "create"
          ? await api<PortfolioDetail>("/api/portfolios", { method: "POST", body })
          : await api<PortfolioDetail>(`/api/portfolios/${initial?.id}`, { method: "PATCH", body });
      toast.success(mode === "create" ? "Portfolio created." : "Portfolio updated.");
      onSaved(saved);
    } catch (err: any) {
      toast.error(err?.message || "Could not save the portfolio.");
    } finally {
      setBusy(false);
    }
  };

  const currencies = CURRENCIES.includes(currency) ? CURRENCIES : [currency, ...CURRENCIES];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === "create" ? "New portfolio" : "Edit portfolio"}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={busy}>{busy ? "Saving…" : mode === "create" ? "Create portfolio" : "Save changes"}</button>
        </>
      }
    >
      <div className="space-y-3.5">
        <div>
          <label className="label" htmlFor="pf-name">Portfolio name</label>
          <input id="pf-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Core Portfolio, Growth sleeve…" maxLength={120} autoFocus />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="pf-ccy">Base currency</label>
            <select id="pf-ccy" className="select" value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {currencies.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="pf-cash">Starting cash</label>
            <input id="pf-cash" type="number" min="0" step="any" className="input num" value={cash} onChange={(e) => setCash(e.target.value)} />
          </div>
        </div>
        <p className="text-[11.5px] leading-relaxed text-muted">
          {mode === "create"
            ? "Starting cash is the capital you deposit before any recorded transactions. Quotes are shown in the base currency; currency conversion is not applied."
            : "Changing starting cash is validated against your transaction history (cash can never go negative). Currency conversion is not applied."}
        </p>
      </div>
    </Modal>
  );
}

/* ── Add transaction modal ────────────────────────────────────────── */
function TransactionModal({ open, onClose, portfolioId, currency, onSaved }: { open: boolean; onClose: () => void; portfolioId: number; currency: string; onSaved: () => void }) {
  const toast = useToast();
  const [symbol, setSymbol] = useState("");
  const [symbolName, setSymbolName] = useState("");
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [quantity, setQuantity] = useState("");
  const [price, setPrice] = useState("");
  const [fee, setFee] = useState("");
  const [executedAt, setExecutedAt] = useState("");
  const [note, setNote] = useState("");
  const [priceHint, setPriceHint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSymbol("");
    setSymbolName("");
    setSide("buy");
    setQuantity("");
    setPrice("");
    setFee("");
    setExecutedAt("");
    setNote("");
    setPriceHint(null);
  }, [open]);

  const pickSymbol = (inst: Instrument) => {
    setSymbol(inst.symbol);
    setSymbolName(inst.name);
    setPriceHint(null);
    api<{ quote: Quote }>(`/api/market/quote/${encodeURIComponent(inst.symbol)}`)
      .then((res) => {
        const q = res.quote;
        if (q && q.price !== null && q.price !== undefined) {
          setPrice(String(q.price));
          setPriceHint(`Prefilled from the latest quote (${q.source_label}, ${q.freshness_label}${q.is_demo ? " — demo data" : ""}). Replace it with your actual fill price if different.`);
        }
      })
      .catch(() => undefined);
  };

  const submit = async () => {
    const qty = Number(quantity);
    const px = Number(price);
    const fees = fee.trim() === "" ? 0 : Number(fee);
    const sym = symbol.trim().toUpperCase();
    if (!sym) {
      toast.error("Choose a symbol from the search results.");
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      toast.error("Quantity must be greater than zero.");
      return;
    }
    if (!Number.isFinite(px) || px <= 0) {
      toast.error("Price must be greater than zero.");
      return;
    }
    if (!Number.isFinite(fees) || fees < 0) {
      toast.error("Fee must be zero or greater.");
      return;
    }
    const body: Record<string, any> = { symbol: sym, side, quantity: qty, price: px, fee: fees, note: note.trim() };
    if (executedAt) {
      const dt = new Date(executedAt);
      if (Number.isNaN(dt.getTime())) {
        toast.error("Executed-at date is not valid.");
        return;
      }
      body.executed_at = dt.toISOString();
    }
    setBusy(true);
    try {
      await api<PortfolioDetail>(`/api/portfolios/${portfolioId}/transactions`, { method: "POST", body });
      toast.success(`${side === "buy" ? "Buy" : "Sell"} recorded: ${qty} ${sym}.`);
      onSaved();
    } catch (err: any) {
      toast.error(err?.message || "Could not record the transaction.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add transaction"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={busy}>{busy ? "Recording…" : "Record transaction"}</button>
        </>
      }
    >
      <div className="space-y-3.5">
        <div>
          <label className="label">Symbol</label>
          <SymbolSearch onSelect={pickSymbol} placeholder="Search the instrument catalog…" ariaLabel="Search symbol for transaction" autoFocus />
          {symbol ? (
            <p className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-muted">
              <span className="chip chip-active"><span className="num font-semibold">{symbol}</span></span>
              <span className="truncate">{symbolName}</span>
              <button type="button" className="link text-[11.5px]" onClick={() => { setSymbol(""); setSymbolName(""); setPrice(""); setPriceHint(null); }}>Clear</button>
            </p>
          ) : (
            <p className="mt-2 text-[11.5px] text-muted">Search and pick a supported instrument (indices, equities, crypto, forex, commodities, bonds).</p>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className="label">Side</label>
            <Segmented
              className="w-full"
              value={side}
              onChange={setSide}
              options={[
                { value: "buy", label: "Buy" },
                { value: "sell", label: "Sell" },
              ]}
            />
          </div>
          <div>
            <label className="label" htmlFor="tx-qty">Quantity</label>
            <input id="tx-qty" type="number" min="0" step="any" className="input num" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="e.g. 10" />
          </div>
          <div>
            <label className="label" htmlFor="tx-price">Price ({currency})</label>
            <input id="tx-price" type="number" min="0" step="any" className="input num" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Fill price" />
          </div>
        </div>
        {priceHint && <p className="-mt-1.5 text-[11px] leading-snug text-muted">{priceHint}</p>}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="tx-fee">Fee ({currency}, optional)</label>
            <input id="tx-fee" type="number" min="0" step="any" className="input num" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="0.00" />
          </div>
          <div>
            <label className="label" htmlFor="tx-date">Executed at (local time, optional)</label>
            <input id="tx-date" type="datetime-local" className="input" value={executedAt} onChange={(e) => setExecutedAt(e.target.value)} />
          </div>
        </div>

        <div>
          <label className="label" htmlFor="tx-note">Note (optional)</label>
          <input id="tx-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why did you make this trade?" maxLength={300} />
        </div>

        {!executedAt && <p className="text-[11.5px] leading-snug text-muted">Leave the date empty to record the transaction at the current time. Buys need enough cash; sells need enough units held at that point in time.</p>}
      </div>
    </Modal>
  );
}

/* ── AI portfolio analysis modal ──────────────────────────────────── */
function AIAnalysisModal({ open, onClose, portfolioId, portfolioName }: { open: boolean; onClose: () => void; portfolioId: number; portfolioName: string }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<PortfolioAIAnalysis | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setData(null);
    api<PortfolioAIAnalysis>(`/api/ai/portfolio/${portfolioId}`, { method: "POST", timeoutMs: 120000 })
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err: any) => {
        if (!cancelled) setError(err?.message || "The AI portfolio analysis could not be generated.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, portfolioId]);

  return (
    <Modal open={open} onClose={onClose} title={`Portfolio review — ${portfolioName}`} width="max-w-2xl">
      {loading ? (
        <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
          <Spinner size={20} />
          <p className="text-[13px] text-ink">Reading your holdings and computing portfolio risk…</p>
          <p className="max-w-sm text-[11.5px] leading-relaxed text-muted">Avel Trading Pannel computes every number first, then explains it. This can take several seconds while daily price history is loaded.</p>
        </div>
      ) : error ? (
        <ErrorState message={error} />
      ) : data ? (
        <div className="space-y-5 text-[13px]">
          <p className="leading-relaxed text-ink">{data.summary}</p>

          {data.facts.length > 0 && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {data.facts.map((f) => (
                <div key={f.label} className="rounded-lg border border-line bg-surface/60 px-3 py-2">
                  <p className="kicker truncate">{f.label}</p>
                  <p className="num mt-1 text-[13px] text-ink">{f.value}</p>
                </div>
              ))}
            </div>
          )}

          {data.observations.length > 0 && (
            <section>
              <p className="kicker mb-2">Observations</p>
              <ul className="space-y-1.5">
                {data.observations.map((line, i) => (
                  <li key={i} className="flex gap-2 leading-relaxed text-ink/90"><span className="mt-[8px] h-1 w-1 shrink-0 rounded-full bg-accent" /><span>{line}</span></li>
                ))}
              </ul>
            </section>
          )}

          {data.risks.length > 0 && (
            <section>
              <p className="kicker mb-2">Risks to watch</p>
              <ul className="space-y-1.5">
                {data.risks.map((line, i) => (
                  <li key={i} className="flex gap-2 leading-relaxed text-ink/90"><span className="mt-[8px] h-1 w-1 shrink-0 rounded-full bg-warn" /><span>{line}</span></li>
                ))}
              </ul>
            </section>
          )}

          {data.hypothetical_changes.length > 0 && (
            <section>
              <p className="kicker mb-2">Modelled hypothetical changes</p>
              <ul className="space-y-2">
                {data.hypothetical_changes.map((h, i) => (
                  <li key={i} className="rounded-lg border border-line bg-surface/60 px-3 py-2 leading-relaxed">
                    <span className="block font-medium text-ink">{h.change}</span>
                    <span className="block text-muted">{h.modelled_effect}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {data.risk && (
            <section className="grid grid-cols-2 gap-3 rounded-xl border border-line bg-surface/50 p-3 sm:grid-cols-4">
              <div><p className="kicker">Volatility</p><p className="num mt-1 text-[13px] text-ink">{data.risk.volatility_annualized_pct !== null && data.risk.volatility_annualized_pct !== undefined ? `${data.risk.volatility_annualized_pct.toFixed(2)}%` : "—"}</p></div>
              <div><p className="kicker">VaR 95% 1D</p><p className="num mt-1 text-[13px] text-ink">{data.risk.var_95_1d_pct !== null && data.risk.var_95_1d_pct !== undefined ? `${data.risk.var_95_1d_pct.toFixed(2)}%` : "—"}</p></div>
              <div><p className="kicker">Max drawdown</p><p className="num mt-1 text-[13px] text-ink">{data.risk.max_drawdown_pct !== null && data.risk.max_drawdown_pct !== undefined ? `${data.risk.max_drawdown_pct.toFixed(2)}%` : "—"}</p></div>
              <div><p className="kicker">Concentration</p><p className="num mt-1 text-[13px] capitalize text-ink">{data.risk.concentration?.level || "—"}</p></div>
            </section>
          )}

          <p className="rounded-lg border border-line bg-surface/50 px-3 py-2 text-[11.5px] leading-relaxed text-muted">
            {data.data_quality.note}
            {data.data_quality.has_demo && data.data_quality.demo_assets.length > 0 ? ` Demo assets: ${data.data_quality.demo_assets.join(", ")}.` : ""} Engine: {data.engine}.
          </p>

          {data.limitations.length > 0 && (
            <section>
              <p className="kicker mb-2">Limitations</p>
              <ul className="space-y-1.5">
                {data.limitations.map((line, i) => (
                  <li key={i} className="flex gap-2 text-[12px] leading-relaxed text-muted"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-muted" /><span>{line}</span></li>
                ))}
              </ul>
            </section>
          )}

          <p className="border-t border-line pt-3 text-[11.5px] leading-relaxed text-muted">{data.disclaimer}</p>
        </div>
      ) : null}
    </Modal>
  );
}
