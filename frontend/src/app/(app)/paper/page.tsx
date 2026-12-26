"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Layers, Pause, Play, Plus, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useToast } from "@/lib/toast";
import { cn, fmtDate, fmtNum, fmtPrice, relativeTime } from "@/lib/format";
import { Badge, Card, DataBadge, EmptyState, ErrorState, LoadingBlock, Modal, PageHeader, SectionHeading, Segmented, Spinner, Stat, TableWrap } from "@/components/ui";
import { CheckList, ConfirmButton, Field, InlineError, Notice, SymbolPicker, freshLabel, money, signedMoney, type ApiCheck } from "@/components/trading/shared";
import type { PaperAccountDetail, PaperOrder, PaperPosition, PaperSummary } from "@/lib/types";

interface PaperDetail extends PaperAccountDetail {
  disclaimer?: string;
  has_demo_prices?: boolean;
  price_sources?: string[];
  as_of?: string;
}

interface PaperPreview {
  simulated: boolean;
  symbol: string;
  name: string;
  side: string;
  order_type: string;
  quantity: number;
  limit_price: number | null;
  quote: { price: number; source?: string; source_label?: string; is_demo?: boolean; freshness?: string; as_of?: string };
  estimated_fill_price: number;
  estimated_notional: number;
  estimated_fee: number;
  estimated_total_cost: number | null;
  estimated_net_proceeds: number | null;
  marketable: boolean;
  will_rest_as_pending: boolean;
  stop_loss: number | null;
  take_profit: number | null;
  held_quantity: number;
  limits: Record<string, number>;
  checks: ApiCheck[];
  would_pass: boolean;
  reason: string | null;
  risk_notes: string[];
  disclaimer: string;
}

interface CreateForm {
  name: string;
  starting_cash: string;
  fee_bps: string;
  slippage_bps: string;
}

interface StopsForm {
  symbol: string;
  stop_loss: string;
  take_profit: string;
}

const ORDER_STATUS_TONE: Record<string, "up" | "warn" | "down" | "neutral"> = {
  filled: "up",
  pending: "warn",
  rejected: "down",
  cancelled: "neutral",
};

function reasonLabel(reason?: string | null): string {
  if (!reason) return "—";
  const map: Record<string, string> = {
    manual_close: "Manual close",
    stop_loss: "Stop-loss",
    take_profit: "Take-profit",
    cancelled_by_user: "Cancelled by user",
  };
  return map[reason] || reason.replace(/_/g, " ");
}

function statusLabel(status: string): string {
  if (!status) return "—";
  return status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, " ");
}

function OrderTicket({
  detail,
  onDone,
}: {
  detail: PaperDetail;
  onDone: () => void | Promise<void>;
}) {
  const toast = useToast();
  const accountId = detail.account.id;
  const halted = Boolean(detail.account.trading_halted);

  const [symbol, setSymbol] = useState("AAPL");
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [orderType, setOrderType] = useState<"market" | "limit">("market");
  const [quantity, setQuantity] = useState("");
  const [limitPrice, setLimitPrice] = useState("");
  const [stopLoss, setStopLoss] = useState("");
  const [takeProfit, setTakeProfit] = useState("");

  const [preview, setPreview] = useState<PaperPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [ticketError, setTicketError] = useState<string | null>(null);

  const formKey = [accountId, symbol, side, orderType, quantity, limitPrice, stopLoss, takeProfit].join("|");
  useEffect(() => {
    setPreview(null);
    setPreviewError(null);
    setTicketError(null);
  }, [formKey]);

  const buildPayload = () => ({
    symbol: symbol.trim().toUpperCase(),
    side,
    quantity: Number(quantity),
    order_type: orderType,
    limit_price: orderType === "limit" ? Number(limitPrice) : null,
    stop_loss: side === "buy" && stopLoss.trim() !== "" ? Number(stopLoss) : null,
    take_profit: side === "buy" && takeProfit.trim() !== "" ? Number(takeProfit) : null,
  });

  const localCheck = (): string | null => {
    if (!symbol.trim()) return "Choose an instrument symbol.";
    if (quantity.trim() === "" || !Number.isFinite(Number(quantity)) || Number(quantity) <= 0) return "Enter a quantity greater than zero.";
    if (orderType === "limit" && (limitPrice.trim() === "" || !Number.isFinite(Number(limitPrice)) || Number(limitPrice) <= 0)) return "A limit order needs a limit price greater than zero.";
    if (side === "buy" && stopLoss.trim() !== "" && (!Number.isFinite(Number(stopLoss)) || Number(stopLoss) <= 0)) return "Stop-loss must be a positive number or empty.";
    if (side === "buy" && takeProfit.trim() !== "" && (!Number.isFinite(Number(takeProfit)) || Number(takeProfit) <= 0)) return "Take-profit must be a positive number or empty.";
    return null;
  };

  const runPreview = async () => {
    setTicketError(null);
    const bad = localCheck();
    if (bad) {
      setPreview(null);
      setPreviewError(bad);
      return;
    }
    setPreviewError(null);
    setPreviewing(true);
    try {
      const res = await api<PaperPreview>(`/api/paper/accounts/${accountId}/orders/preview`, { method: "POST", body: buildPayload() });
      setPreview(res);
    } catch (err: any) {
      setPreview(null);
      setPreviewError(err?.message || "The order could not be previewed.");
    } finally {
      setPreviewing(false);
    }
  };

  const placeOrder = async () => {
    if (!preview) return;
    setTicketError(null);
    setPlacing(true);
    try {
      const res = await api<{ order: PaperOrder; detail: PaperDetail; simulated: boolean }>(`/api/paper/accounts/${accountId}/orders`, { method: "POST", body: buildPayload() });
      const order = res.order;
      const fill = order.fill_price !== null && order.fill_price !== undefined ? ` at ${fmtPrice(order.fill_price)}` : "";
      if (order.status === "pending") toast.info(`Simulated limit order resting as pending: ${order.side} ${order.quantity} ${order.symbol}. No real money is involved.`);
      else if (order.status === "rejected") toast.error(`Simulated order rejected: ${order.reason || "rejected by the paper engine."}`);
      else toast.success(`Simulated ${order.side} order ${order.status}${fill}: ${order.quantity} ${order.symbol} · paper account only.`);
      setPreview(null);
      setQuantity("");
      await onDone();
    } catch (err: any) {
      setTicketError(err?.message || "The paper order was not accepted.");
    } finally {
      setPlacing(false);
    }
  };

  return (
    <Card className="p-5">
      <div className="mb-4 flex items-start justify-between gap-2">
        <div>
          <p className="kicker mb-1">Simulated order</p>
          <h2 className="font-display text-[1.35rem] leading-tight text-ink">Order ticket</h2>
        </div>
        <Badge tone="warn">Paper only</Badge>
      </div>

      {halted && (
        <Notice tone="down" className="mb-4" title="Trading is halted for this account">
          Buy orders are blocked by the account kill switch. Closing existing positions is still allowed. Resume the account to place new orders.
        </Notice>
      )}

      <div className="space-y-3.5">
        <Field label="Instrument" htmlFor="paper-symbol" hint="Any instrument in the Avel Trading Pannel catalog. Quotes may be live or demo — both are labelled.">
          <SymbolPicker inputId="paper-symbol" value={symbol} onChange={setSymbol} />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <span className="label">Side</span>
            <Segmented
              className="w-full [&>button]:flex-1"
              value={side}
              onChange={setSide}
              options={[
                { value: "buy", label: "Buy" },
                { value: "sell", label: "Sell" },
              ]}
            />
          </div>
          <div>
            <span className="label">Order type</span>
            <Segmented
              className="w-full [&>button]:flex-1"
              value={orderType}
              onChange={setOrderType}
              options={[
                { value: "market", label: "Market" },
                { value: "limit", label: "Limit" },
              ]}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Quantity" htmlFor="paper-qty">
            <input id="paper-qty" type="number" inputMode="decimal" min={0} step="any" className="input num" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="e.g. 10" />
          </Field>
          {orderType === "limit" ? (
            <Field label="Limit price ($)" htmlFor="paper-limit">
              <input id="paper-limit" type="number" inputMode="decimal" min={0} step="any" className="input num" value={limitPrice} onChange={(e) => setLimitPrice(e.target.value)} placeholder="e.g. 195.00" />
            </Field>
          ) : (
            <Field label="Reference price" hint="Market orders fill at the simulated ask/bid at submission.">
              <div className="input num flex items-center bg-surface-2/40 text-muted">Set at execution</div>
            </Field>
          )}
        </div>

        {side === "buy" ? (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Stop-loss (optional)" htmlFor="paper-sl" hint="Below the entry price.">
              <input id="paper-sl" type="number" inputMode="decimal" min={0} step="any" className="input num" value={stopLoss} onChange={(e) => setStopLoss(e.target.value)} placeholder="None" />
            </Field>
            <Field label="Take-profit (optional)" htmlFor="paper-tp" hint="Above the entry price.">
              <input id="paper-tp" type="number" inputMode="decimal" min={0} step="any" className="input num" value={takeProfit} onChange={(e) => setTakeProfit(e.target.value)} placeholder="None" />
            </Field>
          </div>
        ) : (
          <p className="rounded-lg border border-line/70 bg-surface-2/30 px-3 py-2 text-[11.5px] leading-relaxed text-muted">
            Selling reduces or closes an existing long position — short selling is not enabled. Stop-loss and take-profit levels can only be attached to buy orders in this long-only paper account.
          </p>
        )}

        {previewError && <InlineError message={previewError} />}

        <button type="button" className="btn w-full" onClick={() => void runPreview()} disabled={previewing || placing}>
          {previewing ? <Spinner size={13} /> : null}
          {previewing ? "Checking…" : "Preview order"}
        </button>

        {preview && (
          <div className="rounded-xl border border-line bg-surface-2/30 p-3.5" aria-live="polite">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[12.5px] font-medium text-ink">
                Preview · {preview.side.toUpperCase()} {fmtNum(preview.quantity, preview.quantity % 1 === 0 ? 0 : 6)} {preview.symbol}
              </p>
              <Badge tone={preview.would_pass ? "up" : "down"}>{preview.would_pass ? "Passes all checks" : "Blocked by checks"}</Badge>
            </div>

            {!preview.would_pass && preview.reason && <p className="mb-2.5 rounded-lg border border-down/30 bg-down/[0.06] px-2.5 py-2 text-[11.5px] leading-relaxed text-down">{preview.reason}</p>}

            <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[12px]">
              <dt className="text-muted">Quote</dt>
              <dd className="num text-right text-ink">
                {fmtPrice(preview.quote.price)}{" "}
                <DataBadge isDemo={preview.quote.is_demo} freshnessLabel={freshLabel(preview.quote.freshness, preview.quote.is_demo)} sourceLabel={preview.quote.source_label} className="ml-1 align-middle" />
              </dd>
              <dt className="text-muted">Estimated fill price</dt>
              <dd className="num text-right text-ink">{fmtPrice(preview.estimated_fill_price)}</dd>
              <dt className="text-muted">Estimated notional</dt>
              <dd className="num text-right text-ink">{money(preview.estimated_notional)}</dd>
              <dt className="text-muted">Estimated fee</dt>
              <dd className="num text-right text-ink">{money(preview.estimated_fee, 4)}</dd>
              {preview.side === "buy" ? (
                <>
                  <dt className="text-muted">Estimated total cost</dt>
                  <dd className="num text-right font-medium text-ink">{money(preview.estimated_total_cost)}</dd>
                </>
              ) : (
                <>
                  <dt className="text-muted">Estimated net proceeds</dt>
                  <dd className="num text-right font-medium text-ink">{money(preview.estimated_net_proceeds)}</dd>
                </>
              )}
              {preview.limit_price !== null && (
                <>
                  <dt className="text-muted">Limit price</dt>
                  <dd className="num text-right text-ink">{fmtPrice(preview.limit_price)}</dd>
                </>
              )}
            </dl>

            {preview.quote.source_label && (
              <p className="mt-1.5 text-[10.5px] leading-snug text-muted">
                Quote source: {preview.quote.source_label}
                {preview.quote.is_demo ? " — demo data, not live market prices." : " — may be delayed."}
              </p>
            )}

            {preview.order_type === "limit" && preview.will_rest_as_pending && (
              <p className="mt-2 rounded-lg border border-warn/30 bg-warn/[0.06] px-2.5 py-1.5 text-[11.5px] leading-snug text-muted">
                This limit is not marketable right now. It will rest as a pending order until the price crosses your limit, then fill or be rejected by the checks at that time.
              </p>
            )}

            <div className="mt-3 border-t border-line/70 pt-2.5">
              <p className="kicker mb-2">Pre-trade checks</p>
              <CheckList checks={preview.checks} />
            </div>

            {preview.risk_notes?.length > 0 && (
              <ul className="mt-2.5 space-y-0.5 border-t border-line/70 pt-2.5 text-[11px] leading-snug text-muted">
                {preview.risk_notes.map((note, i) => (
                  <li key={i}>• {note}</li>
                ))}
              </ul>
            )}

            {ticketError && <InlineError message={ticketError} className="mt-2.5" />}

            <button type="button" className="btn btn-primary mt-3 w-full" onClick={() => void placeOrder()} disabled={placing || !preview.would_pass}>
              {placing ? <Spinner size={13} /> : <Layers size={14} />}
              {placing ? "Placing simulated order…" : "Place simulated order"}
            </button>
            <p className="mt-2 text-[10.5px] leading-snug text-muted">{preview.disclaimer || "Simulated paper order. No real money or securities are involved."} A preview is not an order; changing any field requires a new preview.</p>
          </div>
        )}

        <p className="text-[11px] leading-snug text-muted">Fills use the quote at submission plus account slippage and a modelled 1 bp half-spread. This is a simulation, not an execution service.</p>
      </div>
    </Card>
  );
}

export default function PaperTradingPage() {
  const toast = useToast();
  const [reload, setReload] = useState(0);
  const listState = useApi<{ accounts: PaperDetail[]; simulated: boolean; disclaimer?: string }>("/api/paper/accounts", [reload], { refreshMs: 45000 });
  const accounts = listState.data?.accounts || [];

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const selected = accounts.find((a) => a.account.id === selectedId) || accounts[0] || null;

  useEffect(() => {
    if (accounts.length === 0) {
      if (selectedId !== null) setSelectedId(null);
      return;
    }
    if (selectedId === null || !accounts.some((a) => a.account.id === selectedId)) {
      setSelectedId(accounts[0].account.id);
    }
  }, [accounts, selectedId]);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const refetch = listState.refetch;

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState<CreateForm>({ name: "", starting_cash: "100000", fee_bps: "5", slippage_bps: "5" });
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const [stopsForm, setStopsForm] = useState<StopsForm | null>(null);
  const [stopsError, setStopsError] = useState<string | null>(null);
  const [savingStops, setSavingStops] = useState(false);

  const summary: PaperSummary | null = selected?.summary || null;
  const positions: PaperPosition[] = selected?.positions || [];
  const orders: PaperOrder[] = selected?.orders || [];

  const pnlTone = (v: number | null | undefined): "up" | "down" | undefined => {
    if (v === null || v === undefined) return undefined;
    return v > 0 ? "up" : v < 0 ? "down" : undefined;
  };

  const openCreate = () => {
    setCreateForm({ name: "", starting_cash: "100000", fee_bps: "5", slippage_bps: "5" });
    setCreateError(null);
    setCreateOpen(true);
  };

  const createAccount = async () => {
    setCreateError(null);
    if (!Number.isFinite(Number(createForm.starting_cash)) || Number(createForm.starting_cash) < 100) {
      setCreateError("Starting cash must be at least $100.");
      return;
    }
    setCreating(true);
    try {
      const detail = await api<PaperDetail>("/api/paper/accounts", {
        method: "POST",
        body: {
          name: createForm.name.trim() || "Paper account",
          starting_cash: Number(createForm.starting_cash),
          fee_bps: Number(createForm.fee_bps),
          slippage_bps: Number(createForm.slippage_bps),
        },
      });
      setCreateOpen(false);
      setSelectedId(detail.account.id);
      refetch();
      toast.success(`Paper account “${detail.account.name}” created with ${money(detail.account.starting_cash)} in simulated cash.`);
    } catch (err: any) {
      setCreateError(err?.message || "Could not create the paper account.");
    } finally {
      setCreating(false);
    }
  };

  const deleteAccount = async () => {
    if (!selected) return;
    const target = selected.account;
    setActionError(null);
    try {
      await api(`/api/paper/accounts/${target.id}`, { method: "DELETE" });
      setSelectedId(null);
      refetch();
      toast.success(`Paper account “${target.name}” deleted.`);
    } catch (err: any) {
      setActionError(err?.message || "Could not delete the account.");
    }
  };

  const runAction = async (key: string, fn: () => Promise<any>, onSuccess: (res: any) => void) => {
    setActionError(null);
    setBusyAction(key);
    try {
      const res = await fn();
      onSuccess(res);
      refetch();
    } catch (err: any) {
      setActionError(err?.message || "The action failed.");
      toast.error(err?.message || "The action failed.");
    } finally {
      setBusyAction(null);
    }
  };

  const processNow = () => {
    if (!selected) return;
    const id = selected.account.id;
    void runAction(
      "process",
      () => api<{ events: any[]; detail: PaperDetail }>(`/api/paper/accounts/${id}/process`, { method: "POST" }),
      (res) => {
        const events: any[] = Array.isArray(res.events) ? res.events : [];
        if (events.length === 0) toast.info("Processed quotes: no pending limits, stop-losses or take-profits were triggered.");
        else toast.success(`Processed: ${events.length} simulated event${events.length === 1 ? "" : "s"} — ${events.map((e) => `${String(e.type).replace(/_/g, " ")} ${e.symbol}`).join(", ")}.`);
      },
    );
  };

  const toggleHalt = () => {
    if (!selected) return;
    const id = selected.account.id;
    const halted = selected.account.trading_halted;
    void runAction(
      halted ? "resume" : "halt",
      () => api(`/api/paper/accounts/${id}/${halted ? "resume" : "halt"}`, { method: "POST" }),
      () => toast.success(halted ? "Paper account resumed. Orders are allowed again, subject to risk limits." : "Paper account halted. Buy orders are blocked; closing positions is still allowed."),
    );
  };

  const closePosition = async (symbol: string) => {
    if (!selected) return;
    setActionError(null);
    try {
      const res = await api<{ order: PaperOrder; detail: PaperDetail }>(`/api/paper/accounts/${selected.account.id}/positions/${encodeURIComponent(symbol)}/close`, { method: "POST", body: { quantity: null } });
      toast.success(`Simulated close of ${symbol} at ${fmtPrice(res.order.fill_price)}. No real money is involved.`);
      refetch();
    } catch (err: any) {
      setActionError(err?.message || `Could not close ${symbol}.`);
      toast.error(err?.message || `Could not close ${symbol}.`);
    }
  };

  const cancelOrder = async (orderId: number) => {
    if (!selected) return;
    setActionError(null);
    try {
      await api(`/api/paper/accounts/${selected.account.id}/orders/${orderId}`, { method: "DELETE" });
      toast.success("Pending paper order cancelled.");
      refetch();
    } catch (err: any) {
      setActionError(err?.message || "Could not cancel the order.");
      toast.error(err?.message || "Could not cancel the order.");
    }
  };

  const saveStops = async () => {
    if (!selected || !stopsForm) return;
    setStopsError(null);
    const parse = (raw: string, label: string): { ok: boolean; value: number | null } => {
      if (raw.trim() === "") return { ok: true, value: null };
      const n = Number(raw);
      if (!Number.isFinite(n) || n <= 0) {
        setStopsError(`${label} must be a positive number, or leave it empty to clear it.`);
        return { ok: false, value: null };
      }
      return { ok: true, value: n };
    };
    const sl = parse(stopsForm.stop_loss, "Stop-loss");
    if (!sl.ok) return;
    const tp = parse(stopsForm.take_profit, "Take-profit");
    if (!tp.ok) return;
    setSavingStops(true);
    try {
      await api<PaperDetail>(`/api/paper/accounts/${selected.account.id}/positions/${encodeURIComponent(stopsForm.symbol)}`, { method: "PATCH", body: { stop_loss: sl.value, take_profit: tp.value } });
      setStopsForm(null);
      refetch();
      toast.success(`Protective levels updated for ${stopsForm.symbol}.`);
    } catch (err: any) {
      setStopsError(err?.message || "Could not update the protective levels.");
    } finally {
      setSavingStops(false);
    }
  };

  return (
    <div>
      <PageHeader
        kicker="Paper Trading"
        title="Practice with simulated money."
        description="Place market and limit orders against real or labelled demo quotes in a fully simulated account. The backend enforces long-only execution, risk limits, stops, targets and an account kill switch."
        actions={
          <>
            <button type="button" className="btn" onClick={() => refetch()} disabled={listState.loading} title="Refresh quotes and orders">
              {listState.loading ? <Spinner size={13} /> : <RefreshCw size={14} />} Refresh
            </button>
            <button type="button" className="btn btn-primary" onClick={openCreate}>
              <Plus size={14} /> New paper account
            </button>
          </>
        }
      />

      <Notice tone="warn" className="mb-6" title="Simulated paper account — no real money">
        Every order, fill, fee and P&L on this page is simulated by Avel Trading Pannel. No orders are sent to a broker or exchange. Paper results do not predict live performance. Demo quotes are labelled; confirm real prices with your broker before trading.
      </Notice>

      {listState.error && !listState.data && <ErrorState message={listState.error} onRetry={refetch} className="mb-6" />}

      {listState.loading && !listState.data ? (
        <LoadingBlock label="Loading paper accounts" className="py-24" />
      ) : accounts.length === 0 ? (
        <Card className="p-6">
          <EmptyState
            icon={<Layers size={26} />}
            title="No paper accounts yet"
            message="Create a simulated account with virtual cash, fees and slippage. You can then preview and place paper orders, set stops and targets, and track simulated P&L."
            action={
              <button type="button" className="btn btn-primary" onClick={openCreate}>
                <Plus size={14} /> Create your first paper account
              </button>
            }
          />
        </Card>
      ) : selected && summary ? (
        <>
          {/* Account switcher */}
          <div className="mb-5 flex flex-wrap items-center gap-2">
            {accounts.map((a) => {
              const active = a.account.id === selected.account.id;
              const ret = a.summary?.return_pct ?? null;
              return (
                <button
                  key={a.account.id}
                  type="button"
                  onClick={() => setSelectedId(a.account.id)}
                  aria-pressed={active}
                  className={cn(
                    "flex items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors",
                    active ? "border-accent/55 bg-accent/[0.07]" : "border-line bg-surface/60 hover:border-muted/40",
                  )}
                >
                  <span className="min-w-0">
                    <span className="block max-w-[190px] truncate text-[12.5px] font-medium text-ink">{a.account.name}</span>
                    <span className="num block text-[10.5px] text-muted">{money(a.summary?.equity)}</span>
                  </span>
                  <span className={cn("num text-[11.5px] font-medium", ret === null ? "text-muted" : ret > 0 ? "up" : ret < 0 ? "down" : "text-muted")}>{ret === null ? "—" : `${ret > 0 ? "+" : ""}${fmtNum(ret, 2)}%`}</span>
                  {a.account.trading_halted && <Badge tone="down">Halted</Badge>}
                </button>
              );
            })}
          </div>

          {/* Account header */}
          <Card className="mb-4 p-5">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div className="min-w-0">
                <div className="mb-1.5 flex flex-wrap items-center gap-2">
                  <p className="kicker mb-0">Paper account #{selected.account.id}</p>
                  <Badge tone="warn">Simulated</Badge>
                  {selected.account.trading_halted ? <Badge tone="down">Trading halted</Badge> : <Badge tone="up">Trading active</Badge>}
                  {selected.has_demo_prices && <Badge tone="demo">Some prices are demo data</Badge>}
                </div>
                <h2 className="font-display text-[1.7rem] leading-tight text-ink">{selected.account.name}</h2>
                <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted">
                  <span>Base currency {selected.account.base_currency}</span>
                  <span>· Starting cash {money(selected.account.starting_cash)}</span>
                  <span>· Fee {fmtNum(selected.account.fee_bps, 1)} bps</span>
                  <span>· Slippage {fmtNum(selected.account.slippage_bps, 1)} bps + 1 bp half-spread</span>
                  <span>· Created {fmtDate(selected.account.created_at)}</span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="btn btn-sm" onClick={processNow} disabled={busyAction !== null} title="Evaluate pending limit orders, stop-losses and take-profits against fresh quotes">
                  {busyAction === "process" ? <Spinner size={12} /> : <RefreshCw size={13} />} Process now
                </button>
                {selected.account.trading_halted ? (
                  <button type="button" className="btn btn-sm" onClick={toggleHalt} disabled={busyAction !== null}>
                    {busyAction === "resume" ? <Spinner size={12} /> : <Play size={13} />} Resume account
                  </button>
                ) : (
                  <ConfirmButton className="btn btn-sm btn-danger" confirmLabel="Confirm halt" onConfirm={toggleHalt} disabled={busyAction !== null} title="Block new buy orders for this account">
                    <Pause size={13} /> Halt
                  </ConfirmButton>
                )}
                <ConfirmButton onConfirm={deleteAccount} confirmLabel="Delete account?" title="Permanently delete this simulated account and its orders">
                  <Trash2 size={13} /> Delete
                </ConfirmButton>
              </div>
            </div>
            {actionError && <InlineError message={actionError} className="mt-3" />}
          </Card>

          {selected.account.trading_halted && (
            <Notice tone="down" className="mb-4" title="Kill switch engaged — trading halted">
              New buy orders are blocked by the account kill switch. Closing existing positions is still allowed. Resume the account to trade again.
            </Notice>
          )}

          {/* Summary */}
          <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="p-4">
              <Stat label="Equity" value={money(summary.equity)} sub="Simulated cash + positions" />
            </Card>
            <Card className="p-4">
              <Stat label="Total P&L" value={signedMoney(summary.total_pnl)} tone={pnlTone(summary.total_pnl)} sub={`Return ${summary.return_pct > 0 ? "+" : ""}${fmtNum(summary.return_pct, 2)}% on ${money(summary.starting_cash)}`} />
            </Card>
            <Card className="p-4">
              <Stat label="Unrealized P&L" value={signedMoney(summary.unrealized_pnl)} tone={pnlTone(summary.unrealized_pnl)} sub="Open positions at last price" />
            </Card>
            <Card className="p-4">
              <Stat label="Realized P&L" value={signedMoney(summary.realized_pnl)} tone={pnlTone(summary.realized_pnl)} sub="Closed trades, net of exit fees" />
            </Card>
            <Card className="p-4">
              <Stat label="Cash" value={money(summary.cash)} sub="Available simulated cash" />
            </Card>
            <Card className="p-4">
              <Stat label="Positions value" value={money(summary.positions_value)} sub={`Exposure ${fmtNum(summary.exposure_pct, 1)}% of equity`} />
            </Card>
            <Card className="p-4">
              <Stat label="Open positions" value={String(positions.length)} sub="Long-only simulated holdings" />
            </Card>
            <Card className="p-4">
              <Stat label="Orders on record" value={String(orders.length)} sub={`${orders.filter((o) => o.status === "pending").length} pending`} />
            </Card>
          </div>

          <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,392px)_minmax(0,1fr)]">
            <div className="min-w-0 space-y-4">
              <OrderTicket detail={selected} onDone={refetch} />

              <Card className="p-5">
                <p className="kicker mb-1">Backend-enforced limits</p>
                <h3 className="mb-3 font-display text-[1.2rem] leading-tight text-ink">Risk limits for new buys</h3>
                <dl className="space-y-2 text-[12.5px]">
                  <div className="flex items-center justify-between gap-3 rounded-lg border border-line/70 bg-surface-2/30 px-3 py-2">
                    <dt className="text-muted">Max single position</dt>
                    <dd className="num font-medium text-ink">{fmtNum(selected.risk_limits?.max_position_pct ?? 20, 1)}% of equity</dd>
                  </div>
                  <div className="flex items-center justify-between gap-3 rounded-lg border border-line/70 bg-surface-2/30 px-3 py-2">
                    <dt className="text-muted">Max order value</dt>
                    <dd className="num font-medium text-ink">{money(selected.risk_limits?.max_order_value ?? 25000)}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-3 rounded-lg border border-line/70 bg-surface-2/30 px-3 py-2">
                    <dt className="text-muted">Account fee / slippage</dt>
                    <dd className="num font-medium text-ink">{fmtNum(selected.account.fee_bps, 1)} / {fmtNum(selected.account.slippage_bps, 1)} bps</dd>
                  </div>
                </dl>
                <p className="mt-2.5 text-[11px] leading-snug text-muted">
                  Limits are enforced by the paper engine on every buy order and cannot be bypassed from the browser. Closing an existing position is always allowed. Change your limits in <Link href="/risk" className="link">Risk</Link>.
                </p>
                {selected.price_sources && selected.price_sources.length > 0 && (
                  <p className="mt-2 text-[11px] leading-snug text-muted">Price sources in use: {selected.price_sources.join(", ")}. {selected.has_demo_prices ? "Assets marked “Demo data” use simulated prices." : "All open position prices come from connected market-data sources."}</p>
                )}
              </Card>
            </div>

            <div className="min-w-0 space-y-4">
              {/* Positions */}
              <Card className="p-5">
                <SectionHeading
                  kicker="Holdings"
                  title="Open positions"
                  description={positions.length === 0 ? "No open simulated positions." : `${positions.length} long position${positions.length === 1 ? "" : "s"} · marked to the latest quote.`}
                  action={<Badge tone="warn">Simulated</Badge>}
                />
                {positions.length === 0 ? (
                  <EmptyState icon={<Layers size={22} />} title="No open positions" message="Use the order ticket to preview and place a simulated buy. A preview shows every pre-trade check before anything is submitted." />
                ) : (
                  <TableWrap>
                    <table className="table-base min-w-[760px]">
                      <thead>
                        <tr>
                          <th>Instrument</th>
                          <th className="text-right">Qty</th>
                          <th className="text-right">Avg price</th>
                          <th className="text-right">Last price</th>
                          <th className="text-right">Market value</th>
                          <th className="text-right">Unrealized P&amp;L</th>
                          <th className="text-right">Stop / Target</th>
                          <th className="text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {positions.map((p) => {
                          const upnl = typeof p.unrealized_pnl === "number" ? p.unrealized_pnl : null;
                          const upct = typeof p.unrealized_pnl_pct === "number" ? p.unrealized_pnl_pct : null;
                          const isDemo = Boolean(p.is_demo);
                          return (
                            <tr key={p.symbol}>
                              <td>
                                <Link href={`/terminal?symbol=${encodeURIComponent(p.symbol)}`} className="num font-medium text-ink hover:text-accent">{p.symbol}</Link>
                                <span className="block max-w-[170px] truncate text-[11px] text-muted">{p.name || ""}</span>
                              </td>
                              <td className="num text-right">{fmtNum(p.quantity, p.quantity % 1 === 0 ? 0 : 6)}</td>
                              <td className="num text-right">{fmtPrice(p.avg_price)}</td>
                              <td className="text-right">
                                <span className="num">{fmtPrice(p.last_price)}</span>
                                <span className="mt-0.5 block">
                                  <DataBadge isDemo={isDemo} freshnessLabel={freshLabel(p.freshness, isDemo)} sourceLabel={p.price_source_label} title={p.price_as_of ? `Price as of ${fmtDate(p.price_as_of, { withTime: true })}` : undefined} />
                                </span>
                              </td>
                              <td className="num text-right">{money(p.market_value)}</td>
                              <td className={cn("num text-right font-medium", upnl === null ? "text-muted" : upnl > 0 ? "up" : upnl < 0 ? "down" : "text-muted")}>
                                {signedMoney(upnl)}
                                <span className="block text-[11px] font-normal">{upct === null ? "—" : `${upct > 0 ? "+" : ""}${fmtNum(upct, 2)}%`}</span>
                              </td>
                              <td className="num text-right text-[11.5px]">
                                <span className="block">{p.stop_loss !== null && p.stop_loss !== undefined ? `SL ${fmtPrice(p.stop_loss)}` : "No stop"}</span>
                                <span className="block text-muted">{p.take_profit !== null && p.take_profit !== undefined ? `TP ${fmtPrice(p.take_profit)}` : "No target"}</span>
                              </td>
                              <td className="text-right">
                                <div className="flex flex-wrap justify-end gap-1.5">
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    onClick={() => {
                                      setStopsError(null);
                                      setStopsForm({ symbol: p.symbol, stop_loss: p.stop_loss !== null && p.stop_loss !== undefined ? String(p.stop_loss) : "", take_profit: p.take_profit !== null && p.take_profit !== undefined ? String(p.take_profit) : "" });
                                    }}
                                  >
                                    Stops
                                  </button>
                                  <ConfirmButton className="btn btn-sm" confirmLabel="Confirm close" onConfirm={() => closePosition(p.symbol)} title={`Close the whole simulated ${p.symbol} position at the current bid`}>
                                    Close
                                  </ConfirmButton>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </TableWrap>
                )}
                <p className="mt-2.5 text-[11px] leading-snug text-muted">
                  Closing sells the full position at the simulated bid (quote minus slippage and half-spread). Stop-losses and take-profits are checked against quotes when orders or triggers are processed by the backend worker or the “Process now” button.
                </p>
              </Card>

              {/* Orders */}
              <Card className="p-5">
                <SectionHeading
                  kicker="Ledger"
                  title="Orders"
                  description={`${orders.length} simulated order${orders.length === 1 ? "" : "s"} on record (most recent first). Fill price already includes slippage; fee is shown separately.`}
                  action={<Badge tone="warn">Simulated</Badge>}
                />
                {orders.length === 0 ? (
                  <EmptyState icon={<Layers size={22} />} title="No orders yet" message="Preview and place a simulated order to see it here with its status, fill price, fee and reason." />
                ) : (
                  <TableWrap>
                    <table className="table-base min-w-[780px]">
                      <thead>
                        <tr>
                          <th>Time</th>
                          <th>Symbol</th>
                          <th>Side</th>
                          <th>Type</th>
                          <th className="text-right">Qty</th>
                          <th className="text-right">Limit</th>
                          <th>Status</th>
                          <th className="text-right">Fill</th>
                          <th className="text-right">Fee</th>
                          <th>Reason</th>
                          <th className="text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {orders.map((o) => (
                          <tr key={o.id}>
                            <td className="whitespace-nowrap text-[11.5px] text-muted" title={o.created_at ? fmtDate(o.created_at, { withTime: true }) : undefined}>
                              {relativeTime(o.created_at)}
                            </td>
                            <td className="num font-medium">{o.symbol}</td>
                            <td>
                              <Badge tone={o.side === "buy" ? "accent" : "neutral"} className="capitalize">{o.side}</Badge>
                            </td>
                            <td className="capitalize text-[12px] text-muted">{o.order_type}</td>
                            <td className="num text-right">{fmtNum(o.quantity, o.quantity % 1 === 0 ? 0 : 6)}</td>
                            <td className="num text-right">{o.limit_price !== null && o.limit_price !== undefined ? fmtPrice(o.limit_price) : "—"}</td>
                            <td>
                              <Badge tone={ORDER_STATUS_TONE[o.status] || "neutral"}>{statusLabel(o.status)}</Badge>
                            </td>
                            <td className="num text-right">{o.fill_price !== null && o.fill_price !== undefined ? fmtPrice(o.fill_price) : "—"}</td>
                            <td className="num text-right">{o.fee !== undefined && o.fee !== null ? money(o.fee, 4) : "—"}</td>
                            <td className="max-w-[200px] truncate text-[11.5px] text-muted" title={o.reason || undefined}>{reasonLabel(o.reason)}</td>
                            <td className="text-right">
                              {o.status === "pending" ? (
                                <ConfirmButton className="btn btn-sm" confirmLabel="Confirm cancel" onConfirm={() => cancelOrder(o.id)}>
                                  Cancel
                                </ConfirmButton>
                              ) : (
                                <span className="text-[11px] text-muted/70">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </TableWrap>
                )}
                <p className="mt-2.5 text-[11px] leading-snug text-muted">All orders and fills are simulated. Nothing on this page is sent to a broker or exchange.</p>
              </Card>
            </div>
          </div>
        </>
      ) : null}

      {/* Create account modal */}
      <Modal
        open={createOpen}
        onClose={() => { if (!creating) setCreateOpen(false); }}
        title="New paper account"
        footer={
          <>
            <button type="button" className="btn" onClick={() => setCreateOpen(false)} disabled={creating}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={() => void createAccount()} disabled={creating}>
              {creating ? <Spinner size={13} /> : <Plus size={14} />} {creating ? "Creating…" : "Create account"}
            </button>
          </>
        }
      >
        <div className="space-y-3.5">
          <Field label="Account name" htmlFor="pa-name" hint="Defaults to “Paper account” if left empty.">
            <input id="pa-name" className="input" value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} placeholder="e.g. Momentum practice" maxLength={120} autoFocus />
          </Field>
          <Field label="Starting cash ($)" htmlFor="pa-cash" hint="Between 100 and 1,000,000,000 simulated dollars.">
            <input id="pa-cash" type="number" inputMode="decimal" min={100} step="1000" className="input num" value={createForm.starting_cash} onChange={(e) => setCreateForm({ ...createForm, starting_cash: e.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Fee (bps)" htmlFor="pa-fee" hint="0–500 bps per fill.">
              <input id="pa-fee" type="number" inputMode="decimal" min={0} max={500} step="1" className="input num" value={createForm.fee_bps} onChange={(e) => setCreateForm({ ...createForm, fee_bps: e.target.value })} />
            </Field>
            <Field label="Slippage (bps)" htmlFor="pa-slip" hint="0–500 bps plus 1 bp half-spread.">
              <input id="pa-slip" type="number" inputMode="decimal" min={0} max={500} step="1" className="input num" value={createForm.slippage_bps} onChange={(e) => setCreateForm({ ...createForm, slippage_bps: e.target.value })} />
            </Field>
          </div>
          <p className="rounded-lg border border-line/70 bg-surface-2/30 px-3 py-2 text-[11.5px] leading-relaxed text-muted">
            Paper accounts are simulated and long-only. Buy orders must pass your risk limits (max single position size and max order value). No real money or securities are involved.
          </p>
          {createError && <InlineError message={createError} />}
        </div>
      </Modal>

      {/* Stops modal */}
      <Modal
        open={stopsForm !== null}
        onClose={() => { if (!savingStops) setStopsForm(null); }}
        title={stopsForm ? `Protective levels — ${stopsForm.symbol}` : "Protective levels"}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setStopsForm(null)} disabled={savingStops}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={() => void saveStops()} disabled={savingStops}>
              {savingStops ? <Spinner size={13} /> : null} {savingStops ? "Saving…" : "Save levels"}
            </button>
          </>
        }
      >
        {stopsForm && (
          <div className="space-y-3.5">
            <p className="text-[12px] leading-relaxed text-muted">
              Stop-loss and take-profit levels are evaluated against quotes by the backend. For a long position the stop must sit below the target. Leave a field empty to clear that level.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Stop-loss price ($)" htmlFor="stops-sl" hint="Sell trigger below the market.">
                <input id="stops-sl" type="number" inputMode="decimal" min={0} step="any" className="input num" value={stopsForm.stop_loss} onChange={(e) => setStopsForm({ ...stopsForm, stop_loss: e.target.value })} placeholder="None" autoFocus />
              </Field>
              <Field label="Take-profit price ($)" htmlFor="stops-tp" hint="Sell trigger above the market.">
                <input id="stops-tp" type="number" inputMode="decimal" min={0} step="any" className="input num" value={stopsForm.take_profit} onChange={(e) => setStopsForm({ ...stopsForm, take_profit: e.target.value })} placeholder="None" />
              </Field>
            </div>
            {stopsError && <InlineError message={stopsError} />}
            <p className="flex items-start gap-2 text-[11px] leading-snug text-muted">
              <ShieldAlert size={13} className="mt-0.5 shrink-0 text-warn" />
              Stops are simulated triggers checked against quotes, not guaranteed orders. A gap through the stop fills at the worse quoted price.
            </p>
          </div>
        )}
      </Modal>
    </div>
  );
}
