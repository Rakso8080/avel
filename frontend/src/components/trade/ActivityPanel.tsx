"use client";

/**
 * ActivityPanel — one transaction history across demo orders, broker orders
 * (provider-reported status) and manual portfolio records.
 * Every row keeps its source; details include the provider reference and a
 * status refresh for broker orders. Open orders can be cancelled here.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, History, RefreshCw, X } from "lucide-react";
import { api, qs, ApiError } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { cn, fmtDate, relativeTime } from "@/lib/format";
import { Badge, EmptyState, ErrorState, LoadingBlock, Modal, Segmented, Spinner } from "@/components/ui";
import { SaveToJournal } from "@/components/trade/SaveToJournal";
import {
  OPEN_STATUSES,
  fmtMoney,
  fmtQty,
  normalizeStatus,
  orderStatusTone,
  orderTypeLabel,
  sideLabel,
  type HistoryResponse,
  type TradeMode,
  type TradeRecord,
  type TradeRecordDetail,
} from "@/lib/trade";

interface ActivityPanelProps {
  mode?: TradeMode;
  refreshKey?: number;
  className?: string;
}

export function ActivityPanel({ mode = "simple", refreshKey = 0, className = "" }: ActivityPanelProps) {
  const [kind, setKind] = useState("all");
  const [type, setType] = useState("all");
  const [status, setStatus] = useState("all");
  const [symbolInput, setSymbolInput] = useState("");
  const [symbolFilter, setSymbolFilter] = useState("");
  const [selected, setSelected] = useState<TradeRecord | null>(null);
  const [detail, setDetail] = useState<TradeRecordDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelNote, setCancelNote] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const t = window.setTimeout(() => setSymbolFilter(symbolInput.trim().toUpperCase()), 350);
    return () => window.clearTimeout(t);
  }, [symbolInput]);

  const path = `/api/trade/history${qs({ kind, type, status, symbol: symbolFilter || undefined, limit: 100 })}`;
  const { data, loading, error, refetch } = useApi<HistoryResponse>(path, [refreshKey, tick], { refreshMs: 30000 });

  const rows = data?.transactions || [];

  const loadDetail = async (record: TradeRecord) => {
    if (record.kind === "manual" || record.id === null || record.id === undefined) {
      const recordId = record.reference?.split("-").pop();
      if (!recordId) return;
      setDetailLoading(true);
      setDetailError(null);
      try {
        const res = await api<TradeRecordDetail>(`/api/trade/history/${record.kind}/${recordId}`);
        setDetail(res);
      } catch (err: unknown) {
        setDetailError(err instanceof Error ? err.message : "Could not load this transaction.");
      } finally {
        setDetailLoading(false);
      }
      return;
    }
    setDetailLoading(true);
    setDetailError(null);
    try {
      const res = await api<TradeRecordDetail>(`/api/trade/history/${record.kind}/${record.id}`);
      setDetail(res);
    } catch (err: unknown) {
      setDetailError(err instanceof Error ? err.message : "Could not load this transaction.");
    } finally {
      setDetailLoading(false);
    }
  };

  const openRecord = (record: TradeRecord) => {
    setSelected(record);
    setDetail(null);
    setDetailError(null);
    setCancelError(null);
    setCancelNote(null);
    void loadDetail(record);
  };

  const closeModal = () => {
    setSelected(null);
    setDetail(null);
    setDetailError(null);
    setCancelError(null);
    setCancelNote(null);
  };

  const recordIdOf = (record: TradeRecord): string | null => {
    if (record.id !== null && record.id !== undefined) return String(record.id);
    const ref = record.reference || record.key || "";
    const tail = ref.split(/[:-]/).pop();
    return tail || null;
  };

  const canCancel = (record: TradeRecord): boolean => {
    if (record.kind === "manual") return false;
    const st = normalizeStatus(record.status);
    if (record.kind === "demo") return st === "accepted" && record.raw_status === "pending";
    return OPEN_STATUSES.has(st) && Boolean(record.provider_reference || record.id !== null);
  };

  const cancelOrder = async () => {
    const record = detail?.record || selected;
    if (!record) return;
    const rid = recordIdOf(record);
    if (!rid) return;
    setCancelBusy(true);
    setCancelError(null);
    setCancelNote(null);
    try {
      const res = await api<{ cancelled: boolean; note?: string }>(`/api/trade/history/${record.kind}/${rid}/cancel`, { method: "POST" });
      setCancelNote(res.note || "A cancel request was sent to the provider.");
      await loadDetail(record);
      refetch();
      setTick((t) => t + 1);
    } catch (err: unknown) {
      setCancelError(err instanceof ApiError || err instanceof Error ? err.message : "The order could not be cancelled.");
    } finally {
      setCancelBusy(false);
    }
  };

  const kinds = data?.filters.kinds || [];
  const counts = data?.counts;
  const kindOptions = useMemo(
    () => (kinds.length ? kinds : [{ id: "all", label: "All" }, { id: "demo", label: "Demo" }, { id: "broker", label: "Broker" }, { id: "manual", label: "Manual" }]).map((k) => ({
      value: k.id,
      label: (
        <span className="inline-flex items-center gap-1.5">
          {k.label}
          {counts && k.id in counts ? <span className="num text-[10px] opacity-70">{counts[k.id as keyof typeof counts]}</span> : null}
        </span>
      ),
    })),
    [kinds, counts],
  );

  const detailFields = useMemo(() => {
    if (!detail) return [];
    const d = detail.details || {};
    const r = detail.record;
    const rowsOut: { label: string; value: React.ReactNode }[] = [];
    const add = (label: string, value: React.ReactNode) => {
      if (value === null || value === undefined || value === "") return;
      rowsOut.push({ label, value });
    };
    add("Order type", orderTypeLabel(r.order_type));
    add("Quantity", `${fmtQty(r.quantity)} ${r.symbol}`);
    if (r.status === "partially_filled" || (r.filled_qty > 0 && r.filled_qty < r.quantity)) add("Filled quantity", `${fmtQty(r.filled_qty)} ${r.symbol}`);
    add("Price", r.fill_price !== null && r.fill_price !== undefined ? fmtMoney(r.fill_price, r.currency, 6) : r.price !== null && r.price !== undefined ? fmtMoney(r.price, r.currency, 6) : "Not filled yet");
    if (r.limit_price !== null && r.limit_price !== undefined) add("Limit price", fmtMoney(r.limit_price, r.currency));
    if (r.stop_price !== null && r.stop_price !== undefined) add("Stop price", fmtMoney(r.stop_price, r.currency));
    if (r.time_in_force) add("Time in force", String(r.time_in_force).toUpperCase());
    add("Order value", r.notional !== null && r.notional !== undefined ? fmtMoney(r.notional, r.currency) : "—");
    if (r.fee !== null && r.fee !== undefined && (r.fee > 0 || r.kind !== "broker")) add("Fee", fmtMoney(r.fee, r.currency));
    add("Reference", r.provider_reference || r.reference || "—");
    if (r.client_order_id) add("Idempotency key", r.client_order_id);
    if (r.kind === "demo") add("Demo account", String(d.account_name || r.source_label));
    add("Created", r.created_at ? fmtDate(r.created_at) : "—");
    if (r.filled_at) add("Filled / recorded", fmtDate(r.filled_at));
    if (cancelNote) add("Cancel request", cancelNote);
    add("Reason", r.reason);
    add("Note", r.note);
    return rowsOut;
  }, [detail, cancelNote]);

  return (
    <section id="activity" className={cn("ed-section", className)} aria-label="Transaction history">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="kicker flex items-center gap-2">
            <span className="ed-index">02</span> Activity
          </p>
          <h2 className="mt-1.5 font-display text-[1.5rem] leading-tight tracking-[-0.035em] text-ink">Transaction history</h2>
          <p className="mt-1.5 max-w-2xl text-[12.5px] leading-relaxed text-muted">
            Demo orders, provider-reported broker orders and manual portfolio records in one list. Each row keeps its source and its real status — a submitted order is never shown as filled.
          </p>
        </div>
        <button type="button" onClick={() => { refetch(); setTick((t) => t + 1); }} className="btn btn-sm" aria-label="Refresh transaction history">
          <RefreshCw size={13} /> Refresh
        </button>
      </div>

      <div className="card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-line/70 px-4 py-3.5 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
          <Segmented options={kindOptions} value={kind} onChange={(v) => setKind(v)} size="sm" />
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="activity-symbol">Filter by symbol</label>
            <input
              id="activity-symbol"
              value={symbolInput}
              onChange={(e) => setSymbolInput(e.target.value.toUpperCase())}
              placeholder="Symbol e.g. AAPL"
              className="input !w-[150px] !rounded-full !py-1.5 text-[12px]"
            />
            <label className="sr-only" htmlFor="activity-type">Transaction type</label>
            <select id="activity-type" value={type} onChange={(e) => setType(e.target.value)} className="select !w-auto !rounded-full !py-1.5 text-[12px]">
              {(data?.filters.types || ["all"]).map((t) => (
                <option key={t} value={t}>{t === "all" ? "All types" : sideLabel(t)}</option>
              ))}
            </select>
            <label className="sr-only" htmlFor="activity-status">Order status</label>
            <select id="activity-status" value={status} onChange={(e) => setStatus(e.target.value)} className="select !w-auto !rounded-full !py-1.5 text-[12px]">
              {(data?.filters.statuses || ["all"]).map((s) => (
                <option key={s} value={s}>{s === "all" ? "All statuses" : (rows.find((r) => r.status === s)?.status_label || s)}</option>
              ))}
            </select>
          </div>
        </div>

        {error ? (
          <div className="p-5">
            <ErrorState message={error} onRetry={refetch} />
          </div>
        ) : loading && !data ? (
          <div className="p-5">
            <LoadingBlock label="Loading your transactions" />
          </div>
        ) : rows.length === 0 ? (
          <div className="p-5">
            <EmptyState
              title="No transactions yet"
              message={kind === "all" && !symbolFilter && type === "all" && status === "all"
                ? "Your demo trades, broker orders and manual records will appear here with their real status."
                : "No transactions match these filters. Try another account, type or status."}
              icon={<History size={18} />}
              action={
                kind === "all" && !symbolFilter && type === "all" && status === "all" ? (
                  <Link href="/trade" className="btn btn-sm">
                    Explore markets <ArrowUpRight size={12} />
                  </Link>
                ) : (
                  <button type="button" onClick={() => { setKind("all"); setType("all"); setStatus("all"); setSymbolInput(""); }} className="btn btn-sm">
                    Clear filters
                  </button>
                )
              }
            />
          </div>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="ed-table">
              <thead>
                <tr>
                  <th className="!text-[10px] uppercase tracking-[0.12em] text-muted">When</th>
                  <th className="!text-[10px] uppercase tracking-[0.12em] text-muted">Asset</th>
                  <th className="!text-[10px] uppercase tracking-[0.12em] text-muted">Side</th>
                  <th className="hidden !text-[10px] uppercase tracking-[0.12em] text-muted sm:table-cell">Account</th>
                  <th className="r hidden !text-[10px] uppercase tracking-[0.12em] text-muted md:table-cell">Quantity</th>
                  <th className="r hidden !text-[10px] uppercase tracking-[0.12em] text-muted lg:table-cell">Price</th>
                  <th className="r !text-[10px] uppercase tracking-[0.12em] text-muted">Value</th>
                  <th className="!text-[10px] uppercase tracking-[0.12em] text-muted">Status</th>
                  {mode === "advanced" ? <th className="hidden !text-[10px] uppercase tracking-[0.12em] text-muted xl:table-cell">Reference</th> : null}
                  <th className="sr-only">Open</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const tone = orderStatusTone(r.status);
                  return (
                    <tr
                      key={r.key || `${r.kind}-${r.id}-${r.created_at}`}
                      onClick={() => openRecord(r)}
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          openRecord(r);
                        }
                      }}
                      className="cursor-pointer"
                    >
                      <td className="whitespace-nowrap text-[11.5px] text-muted" title={r.created_at ? fmtDate(r.created_at) : ""}>
                        {r.created_at ? relativeTime(r.created_at) : "—"}
                      </td>
                      <td>
                        <span className="block text-[12.5px] font-semibold text-ink">{r.symbol}</span>
                        <span className="hidden max-w-[150px] truncate text-[11px] text-muted sm:block">{r.name}</span>
                      </td>
                      <td>
                        <span className={cn(
                          "inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.06em]",
                          r.side === "buy" ? "bg-up/12 text-up" : r.side === "sell" ? "bg-down/12 text-down" : "bg-surface-2 text-muted",
                        )}>
                          {sideLabel(r.side)}
                        </span>
                      </td>
                      <td className="hidden sm:table-cell">
                        <span className="block max-w-[160px] truncate text-[11.5px] text-ink">{r.source_label}</span>
                        <span className="text-[10.5px] text-muted">{r.simulated ? "Simulated" : r.kind === "manual" ? "Manual" : r.live_money ? "Live" : "Provider"}</span>
                      </td>
                      <td className="r num hidden text-[11.5px] text-muted md:table-cell">{fmtQty(r.quantity)}</td>
                      <td className="r num hidden text-[11.5px] text-muted lg:table-cell">{r.fill_price !== null && r.fill_price !== undefined ? fmtMoney(r.fill_price, r.currency, 4) : r.price !== null && r.price !== undefined ? fmtMoney(r.price, r.currency, 4) : "—"}</td>
                      <td className="r num text-[12px] font-semibold text-ink">{r.notional !== null && r.notional !== undefined ? fmtMoney(r.notional, r.currency) : "—"}</td>
                      <td>
                        <Badge tone={tone}>{r.status_label}</Badge>
                      </td>
                      {mode === "advanced" ? (
                        <td className="hidden max-w-[150px] truncate font-mono text-[10.5px] text-muted xl:table-cell">{r.provider_reference || r.reference || "—"}</td>
                      ) : null}
                      <td className="r text-muted">
                        <ArrowUpRight size={13} className="ml-auto" />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {data ? (
          <p className="border-t border-line/60 px-4 py-3 text-[11px] leading-relaxed text-muted sm:px-5">
            {data.total > rows.length ? `Showing ${rows.length} of ${data.total} transactions. ` : ""}
            {data.note}
          </p>
        ) : null}
      </div>

      <Modal open={Boolean(selected)} onClose={closeModal} title="Transaction details" width="max-w-xl">
        {selected ? (
          <div>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="kicker">{selected.source_label}</p>
                <h3 className="mt-1 font-display text-[1.3rem] leading-tight tracking-[-0.03em] text-ink">
                  {sideLabel(detail?.record.side || selected.side)} {detail?.record.symbol || selected.symbol}
                </h3>
                <p className="mt-0.5 text-[12px] text-muted">{detail?.record.name || selected.name}</p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone={orderStatusTone(detail?.record.status || selected.status)}>{detail?.record.status_label || selected.status_label}</Badge>
                {(detail?.record.simulated ?? selected.simulated) ? <Badge tone="demo">Simulated</Badge> : (detail?.record.live_money ?? selected.live_money) ? <Badge tone="down">Live</Badge> : null}
                {(detail?.record.verified ?? selected.verified) ? <Badge tone="accent">Provider verified</Badge> : selected.kind === "manual" ? <Badge tone="neutral">Manual record</Badge> : null}
              </div>
            </div>

            {detailLoading ? (
              <div className="mt-5 flex items-center gap-2 text-[12px] text-muted"><Spinner size={13} /> Loading details…</div>
            ) : detailError ? (
              <div className="mt-5 rounded-2xl border border-down/30 bg-down/10 px-3.5 py-3 text-[12px] text-ink">{detailError}</div>
            ) : detail ? (
              <>
                {detail.refresh_error ? (
                  <p className="mt-4 rounded-2xl border border-warn/30 bg-warn/10 px-3.5 py-2.5 text-[11.5px] leading-relaxed text-ink">{detail.refresh_error}</p>
                ) : null}
                <dl className="mt-4 grid gap-x-6 gap-y-2.5 text-[12.5px] sm:grid-cols-2">
                  {detailFields.map((f) => (
                    <div key={f.label} className="flex items-baseline justify-between gap-3 border-b border-line/45 pb-2">
                      <dt className="shrink-0 text-muted">{f.label}</dt>
                      <dd className="num min-w-0 break-words text-right font-medium text-ink">{f.value}</dd>
                    </div>
                  ))}
                </dl>

                {detail.record.kind === "broker" && detail.details?.provider_status_refreshed === true ? (
                  <p className="mt-3 text-[11px] leading-relaxed text-muted">Status was just refreshed from the provider.</p>
                ) : null}
                {detail.record.kind === "broker" && detail.record.status === "accepted" ? (
                  <p className="mt-3 text-[11px] leading-relaxed text-muted">The provider accepted this order but has not reported a fill. Refresh Activity to see status changes.</p>
                ) : null}

                {detail.position ? (
                  <div className="mt-4 rounded-2xl border border-line/70 bg-surface-2/35 px-3.5 py-3">
                    <p className="kicker mb-1.5">Resulting demo position</p>
                    <p className="text-[12px] text-ink">
                      {fmtQty(detail.position.quantity)} {detail.position.symbol} at an average price of {fmtMoney(detail.position.avg_price, detail.record.currency, 4)}
                      {detail.position.stop_loss ? ` · stop ${fmtMoney(detail.position.stop_loss, detail.record.currency)}` : ""}
                      {detail.position.take_profit ? ` · target ${fmtMoney(detail.position.take_profit, detail.record.currency)}` : ""}
                    </p>
                  </div>
                ) : null}

                {cancelError ? (
                  <div className="mt-4 rounded-2xl border border-down/30 bg-down/10 px-3.5 py-2.5 text-[12px] text-ink">{cancelError}</div>
                ) : null}

                <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
                  {detail.record.kind !== "manual" ? (
                    <Link href={`/trade/${encodeURIComponent(detail.record.symbol)}`} className="btn btn-sm" onClick={closeModal}>
                      Open {detail.record.symbol} <ArrowUpRight size={12} />
                    </Link>
                  ) : (
                    <span />
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    {canCancel(detail.record) ? (
                      <button type="button" onClick={cancelOrder} disabled={cancelBusy} className="btn btn-sm !border-down/40 !text-down">
                        {cancelBusy ? <Spinner size={12} /> : <X size={12} />} Cancel order
                      </button>
                    ) : null}
                    <SaveToJournal record={detail.record} />
                    <button type="button" onClick={closeModal} className="btn btn-sm">Close</button>
                  </div>
                </div>
              </>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </section>
  );
}
