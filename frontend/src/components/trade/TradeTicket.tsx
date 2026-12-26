"use client";

/**
 * TradeTicket — the simple Buy / Sell flow.
 *
 * Step 1 form: source, amount presets, live server-side preview (price, quantity,
 * fees, total, checks). Step 2 review: plain-language confirmation. Step 3 result:
 * the provider-reported status, never an assumed fill.
 *
 * Every number in the preview and the final order comes from the backend. The
 * client never computes fees, quantities or permissions.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Info,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { fmtMoney, type TradeTicketPreview } from "@/lib/trade";
import { cn } from "@/lib/format";
import { Badge, Segmented, Spinner } from "@/components/ui";
import { SaveToJournal } from "@/components/trade/SaveToJournal";
import {
  amountPresets,
  currencySymbol,
  fmtQty,
  loadTradeMode,
  makeClientOrderId,
  orderStatusTone,
  orderTypeLabel,
  saveTradeMode,
  sideLabel,
  sourceBadge,
  type SourcesResponse,
  type TradeMode,
  type TradeRecord,
  type TradeSource,
} from "@/lib/trade";

interface TradeOrderResponse {
  order: TradeRecord;
  idempotent_replay?: boolean;
  live_money?: boolean;
  simulated?: boolean;
  warning?: string | null;
  disclaimer?: string;
}

interface AiDraftResponse {
  ok: boolean;
  result?: { draft?: { draft_id?: string; preview?: TradeTicketPreview; submitted?: boolean; requires_user_confirmation?: boolean } };
}

interface TradeTicketProps {
  symbol: string;
  name?: string;
  mode?: TradeMode;
  initialSide?: "buy" | "sell";
  initialAmount?: string;
  onModeChange?: (mode: TradeMode) => void;
  onDone?: () => void;
  className?: string;
}

type Step = "form" | "review" | "done" | "draft";

const SOURCE_KEY = "avel.trade.source";

export function TradeTicket({ symbol, name, mode: modeProp, initialSide = "buy", initialAmount = "", onModeChange, onDone, className = "" }: TradeTicketProps) {
  const [mode, setMode] = useState<TradeMode>(modeProp ?? "simple");
  useEffect(() => {
    if (modeProp) setMode(modeProp);
    else setMode(loadTradeMode());
  }, [modeProp]);
  const changeMode = (next: TradeMode) => {
    setMode(next);
    saveTradeMode(next);
    onModeChange?.(next);
  };

  const [sources, setSources] = useState<TradeSource[] | null>(null);
  const [sourcesError, setSourcesError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);

  const [side, setSide] = useState<"buy" | "sell">(initialSide);
  const [amountInput, setAmountInput] = useState(initialAmount);
  const [sellAll, setSellAll] = useState(false);
  const [sellUnits, setSellUnits] = useState(false);
  const [unitsInput, setUnitsInput] = useState("");
  const [orderType, setOrderType] = useState("market");
  const [limitPrice, setLimitPrice] = useState("");
  const [stopPrice, setStopPrice] = useState("");
  const [tif, setTif] = useState<"day" | "gtc">("day");

  const [preview, setPreview] = useState<TradeTicketPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [context, setContext] = useState<TradeTicketPreview | null>(null);

  const [step, setStep] = useState<Step>("form");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<TradeOrderResponse | null>(null);
  const [aiDraft, setAiDraft] = useState<TradeTicketPreview | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const clientOrderIdRef = useRef<string | null>(null);

  const loadSources = useCallback(() => {
    api<SourcesResponse>("/api/trade/sources")
      .then((res) => {
        setSources(res.sources || []);
        setSourcesError(null);
      })
      .catch((err: unknown) => setSourcesError(err instanceof Error ? err.message : "Trading accounts are unavailable."));
  }, []);

  useEffect(() => {
    loadSources();
  }, [loadSources]);

  // Default source: a previously chosen one, otherwise the demo account (never live money by default).
  useEffect(() => {
    if (!sources || sources.length === 0) return;
    if (selectedId && sources.some((s) => s.id === selectedId)) return;
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(SOURCE_KEY);
    } catch {
      stored = null;
    }
    const pick =
      sources.find((s) => s.id === stored) ||
      sources.find((s) => s.kind === "demo" && s.trading_enabled) ||
      sources.find((s) => s.kind === "demo") ||
      sources.find((s) => s.kind === "broker" && s.connected && s.trading_enabled && !s.live_money) ||
      sources.find((s) => s.connected && s.trading_enabled) ||
      sources[0];
    if (pick) setSelectedId(pick.id);
  }, [sources, selectedId]);

  const source = useMemo(() => sources?.find((s) => s.id === selectedId) || null, [sources, selectedId]);
  const currency = source?.currency || "USD";
  const allowedTypes = useMemo(() => {
    const types = source?.order_types?.length ? source.order_types : ["market"];
    return types;
  }, [source]);
  const effectiveOrderType = mode === "advanced" && allowedTypes.includes(orderType) ? orderType : "market";
  const canTrade = Boolean(source && source.connected && source.trading_enabled);
  const isBroker = source?.kind === "broker";

  // Reset the ticket when the asset changes or the source's trade permissions change.
  useEffect(() => {
    setAmountInput(initialAmount);
    setSellAll(false);
    setUnitsInput("");
    setPreview(null);
    setPreviewError(null);
    setStep("form");
    setResult(null);
    setSubmitError(null);
    setAiDraft(null);
    setAiError(null);
    clientOrderIdRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol]);

  useEffect(() => {
    setAmountInput("");
    setSellAll(false);
    setUnitsInput("");
    setPreview(null);
    setPreviewError(null);
    setOrderType("market");
    setLimitPrice("");
    setStopPrice("");
    setStep("form");
    setResult(null);
    setSubmitError(null);
    setAiDraft(null);
    setAiError(null);
    clientOrderIdRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  const resetOrderIdentity = () => {
    clientOrderIdRef.current = null;
  };

  const selectSide = (next: "buy" | "sell") => {
    if (next === side) return;
    setSide(next);
    setAmountInput("");
    setUnitsInput("");
    setSellAll(false);
    setSellUnits(false);
    setStep("form");
    setResult(null);
    setSubmitError(null);
    setAiDraft(null);
    setAiError(null);
    resetOrderIdentity();
  };

  const setPreset = (value: number) => {
    setAmountInput(String(value));
    setSellAll(false);
    setSellUnits(false);
    setStep("form");
    setAiDraft(null);
    resetOrderIdentity();
  };

  const onAmountChange = (value: string) => {
    setAmountInput(value.replace(/[^\d.,]/g, "").replace(",", "."));
    setSellAll(false);
    if (step !== "form") setStep("form");
    setAiDraft(null);
    resetOrderIdentity();
  };

  const onUnitsChange = (value: string) => {
    setUnitsInput(value.replace(/[^\d.,]/g, "").replace(",", "."));
    setSellAll(false);
    if (step !== "form") setStep("form");
    setAiDraft(null);
    resetOrderIdentity();
  };

  const parsedAmount = useMemo(() => {
    const n = Number.parseFloat(amountInput);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }, [amountInput]);
  const parsedUnits = useMemo(() => {
    const n = Number.parseFloat(unitsInput);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }, [unitsInput]);
  const parsedLimit = useMemo(() => {
    const n = Number.parseFloat(limitPrice);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }, [limitPrice]);
  const parsedStop = useMemo(() => {
    const n = Number.parseFloat(stopPrice);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }, [stopPrice]);

  const usesUnits = side === "sell" && sellUnits;
  const needLimit = effectiveOrderType === "limit" || effectiveOrderType === "stop_limit";
  const needStop = effectiveOrderType === "stop" || effectiveOrderType === "stop_limit";
  const pricesOk = (!needLimit || parsedLimit > 0) && (!needStop || parsedStop > 0);
  const hasInput = sellAll || (usesUnits ? parsedUnits > 0 : parsedAmount > 0);
  const readyForPreview = Boolean(source && canTrade && hasInput && pricesOk);

  const cashAvailable = source?.kind === "demo" ? source.cash : context?.balances?.buying_power ?? context?.balances?.cash ?? null;
  const heldQuantity = context?.balances?.held_quantity ?? null;
  const contextPrice = context?.price?.price ?? null;

  // Context preview: balances and held quantity for the selected source and side.
  useEffect(() => {
    if (!selectedId || !canTrade) {
      setContext(null);
      return;
    }
    let cancelled = false;
    api<TradeTicketPreview>("/api/trade/preview", {
      method: "POST",
      body: { source: selectedId, symbol, side, quantity: 1, order_type: "market" },
      timeoutMs: 30000,
    })
      .then((res) => {
        if (!cancelled) setContext(res);
      })
      .catch(() => {
        if (!cancelled) setContext(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, symbol, side, canTrade]);

  // Debounced, server-side order preview.
  useEffect(() => {
    if (step !== "form") return;
    if (!readyForPreview) {
      setPreview(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    const timer = window.setTimeout(() => {
      const body: Record<string, unknown> = {
        source: selectedId,
        symbol,
        side,
        order_type: effectiveOrderType,
        time_in_force: isBroker ? tif : undefined,
      };
      if (needLimit) body.limit_price = parsedLimit;
      if (needStop) body.stop_price = parsedStop;
      if (sellAll) body.sell_all = true;
      else if (usesUnits) body.quantity = parsedUnits;
      else body.amount = parsedAmount;
      api<TradeTicketPreview>("/api/trade/preview", { method: "POST", body, timeoutMs: 45000 })
        .then((res) => {
          if (cancelled) return;
          setPreview(res);
          setPreviewError(null);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setPreview(null);
          setPreviewError(err instanceof Error ? err.message : "The order preview failed.");
        })
        .finally(() => {
          if (!cancelled) setPreviewLoading(false);
        });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, readyForPreview, selectedId, symbol, side, effectiveOrderType, tif, parsedAmount, parsedUnits, parsedLimit, parsedStop, sellAll, usesUnits, needLimit, needStop, isBroker]);

  const openReview = () => {
    if (!preview || !preview.would_pass) return;
    setSubmitError(null);
    setAiDraft(null);
    setStep("review");
  };

  const activePreview = aiDraft ?? preview;

  const submitOrder = async () => {
    if (!activePreview) return;
    if (!activePreview.would_pass) {
      setSubmitError(activePreview.reason || "The order is blocked by the checks above.");
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    if (!clientOrderIdRef.current) clientOrderIdRef.current = makeClientOrderId();
    const body: Record<string, unknown> = {
      source: activePreview.source.id,
      symbol: activePreview.symbol,
      side: activePreview.side,
      order_type: activePreview.order_type,
      confirm: true,
      client_order_id: clientOrderIdRef.current,
    };
    if (activePreview.limit_price !== null && activePreview.limit_price !== undefined) body.limit_price = activePreview.limit_price;
    if (activePreview.stop_price !== null && activePreview.stop_price !== undefined) body.stop_price = activePreview.stop_price;
    if (activePreview.source.kind === "broker") {
      body.quantity = activePreview.quantity;
      if (activePreview.time_in_force) body.time_in_force = activePreview.time_in_force;
    } else if (activePreview.sell_all) {
      body.sell_all = true;
    } else if (usesUnits && !aiDraft) {
      body.quantity = parsedUnits;
    } else if (activePreview.amount_requested) {
      body.amount = activePreview.amount_requested;
    } else {
      body.quantity = activePreview.quantity;
    }
    try {
      const res = await api<TradeOrderResponse>("/api/trade/orders", { method: "POST", body, timeoutMs: 60000 });
      setResult(res);
      setStep("done");
      clientOrderIdRef.current = null;
      loadSources();
      onDone?.();
    } catch (err: unknown) {
      if (err instanceof ApiError || err instanceof Error) setSubmitError(err.message);
      else setSubmitError("The order could not be submitted.");
    } finally {
      setSubmitting(false);
    }
  };

  const prepareWithAi = async () => {
    if (!source || !canTrade || !hasInput || !pricesOk) return;
    setAiLoading(true);
    setAiError(null);
    const params: Record<string, unknown> = {
      source: selectedId, symbol, side, order_type: effectiveOrderType,
    };
    if (needLimit) params.limit_price = parsedLimit;
    if (needStop) params.stop_price = parsedStop;
    if (sellAll) params.sell_all = true;
    else if (usesUnits) params.quantity = parsedUnits;
    else params.amount = parsedAmount;
    try {
      const res = await api<AiDraftResponse>("/api/ai/actions", {
        method: "POST",
        body: { action: "prepare_trade", params, confirm: false },
        timeoutMs: 45000,
      });
      const draftPreview = res.result?.draft?.preview;
      if (draftPreview) {
        setAiDraft(draftPreview);
        resetOrderIdentity();
        setSubmitError(null);
        setStep("review");
      } else {
        setAiError("The AI did not return a draft. Check your AI permissions in Settings.");
      }
    } catch (err: unknown) {
      setAiError(err instanceof Error ? err.message : "The AI could not prepare a draft.");
    } finally {
      setAiLoading(false);
    }
  };

  const makeAnother = () => {
    setAmountInput("");
    setUnitsInput("");
    setSellAll(false);
    setResult(null);
    setSubmitError(null);
    setAiDraft(null);
    setAiError(null);
    clientOrderIdRef.current = null;
    setStep("form");
  };

  const badge = source ? sourceBadge(source) : null;
  const presets = amountPresets(currency);
  const symbolMark = symbol.slice(0, 1);

  /* ── DONE ─────────────────────────────────────────────────────────── */
  if (step === "done" && result) {
    const order = result.order;
    const tone = orderStatusTone(order.status);
    const isFilled = order.status === "filled";
    return (
      <div className={cn("card overflow-hidden", className)}>
        <div key="done" className="animate-fade-up p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="kicker">Order status</p>
              <h3 className="mt-1.5 font-display text-[1.35rem] leading-tight tracking-[-0.03em] text-ink">
                {isFilled ? `${sideLabel(order.side)} filled` : `${sideLabel(order.side)} ${order.status_label.toLowerCase()}`}
              </h3>
            </div>
            <Badge tone={tone}>{order.status_label}</Badge>
          </div>

          <div className="mt-4 flex items-center gap-3 rounded-2xl border border-line/70 bg-surface-2/40 px-4 py-3.5">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent/15 font-display text-[15px] font-bold text-accent">{symbolMark}</span>
            <div className="min-w-0 flex-1">
              <p className="text-[13.5px] font-semibold text-ink">
                {order.side === "sell" ? "Sold" : isFilled ? "Bought" : "Buy order for"} {fmtQty(order.quantity)} {order.symbol}
              </p>
              <p className="mt-0.5 text-[11.5px] text-muted">{order.source_label} · {order.simulated ? "Simulated" : order.live_money ? "Live money" : "Provider reported"}</p>
            </div>
            {order.simulated ? <Badge tone="demo">Simulated</Badge> : order.live_money ? <Badge tone="down">Live</Badge> : <Badge tone="accent">Provider</Badge>}
          </div>

          <dl className="mt-4 space-y-2.5 text-[12.5px]">
            {order.status === "partially_filled" ? (
              <Row label="Filled so far" value={`${fmtQty(order.filled_qty)} ${order.symbol}`} />
            ) : null}
            {order.fill_price !== null && order.fill_price !== undefined ? <Row label="Fill price" value={fmtMoney(order.fill_price, order.currency || currency, 6)} /> : null}
            {order.notional !== null && order.notional !== undefined ? <Row label="Order value" value={fmtMoney(order.notional, order.currency || currency)} /> : null}
            {order.fee !== null && order.fee !== undefined ? <Row label="Fee" value={fmtMoney(order.fee, order.currency || currency)} /> : null}
            <Row label="Reference" value={order.provider_reference || order.reference || "—"} mono />
            <Row label="Account" value={order.source_label} />
          </dl>

          {result.warning ? (
            <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-down/30 bg-down/10 px-3.5 py-3 text-[12px] leading-relaxed text-ink">
              <AlertTriangle size={14} className="mt-0.5 shrink-0 text-down" />
              <span>{result.warning}</span>
            </div>
          ) : null}
          <p className="mt-3 text-[11.5px] leading-relaxed text-muted">
            {isFilled
              ? result.simulated
                ? "This fill happened in a simulated demo account. No real money or securities were involved."
                : "The provider reported this order as filled."
              : "Submission is not a completed execution. The provider reports the status shown above; track it in Activity for updates."}
          </p>

          <div className="mt-5 flex flex-wrap gap-2">
            <button type="button" onClick={makeAnother} className="btn btn-primary flex-1">
              Make another trade
            </button>
            <Link href="/trade#activity" className="btn">
              View activity <ArrowUpRight size={13} />
            </Link>
          </div>
          <div className="mt-3 border-t border-line/55 pt-3">
            <SaveToJournal record={order} />
          </div>
        </div>
      </div>
    );
  }

  /* ── REVIEW ───────────────────────────────────────────────────────── */
  if (step === "review" || step === "draft") {
    const p = activePreview;
    return (
      <div className={cn("card overflow-hidden", className)}>
        <div key="review" className="animate-fade-up p-5 sm:p-6">
          <button type="button" onClick={() => { setStep("form"); setSubmitError(null); }} className="mb-4 inline-flex items-center gap-1.5 text-[12px] font-semibold text-muted transition-colors hover:text-ink">
            <ArrowLeft size={13} /> Edit order
          </button>
          <p className="kicker">Review order</p>
          <h3 className="mt-1.5 font-display text-[1.35rem] leading-tight tracking-[-0.03em] text-ink">
            {sideLabel(p?.side || side)} {name || symbol}
          </h3>

          {!p ? (
            <p className="mt-4 text-[12.5px] text-muted">The preview is not available. Go back and try again.</p>
          ) : (
            <>
              {aiDraft ? (
                <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-accent/30 bg-accent/10 px-3.5 py-3 text-[12px] leading-relaxed text-ink">
                  <Sparkles size={14} className="mt-0.5 shrink-0 text-accent" />
                  <span>Draft prepared by AI. Nothing has been sent. Check the details and confirm it yourself.</span>
                </div>
              ) : null}

              {p.live_money ? (
                <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-down/35 bg-down/10 px-3.5 py-3 text-[12px] leading-relaxed text-ink">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0 text-down" />
                  <span>
                    <strong className="font-semibold">Live order with real money.</strong> This is sent to {p.source.label} ({p.source.environment}) only after you press confirm.
                  </span>
                </div>
              ) : p.simulated ? (
                <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-warn/30 bg-warn/10 px-3.5 py-3 text-[12px] leading-relaxed text-ink">
                  <Info size={14} className="mt-0.5 shrink-0 text-warn" />
                  <span>{p.source.kind === "demo" ? "Simulated demo order. No real money is involved." : p.disclaimer}</span>
                </div>
              ) : null}

              <dl className="mt-4 space-y-2.5 text-[12.5px]">
                <Row label="Order" value={`${sideLabel(p.side)} · ${orderTypeLabel(p.order_type)}`} />
                <Row label="Account" value={`${p.source.label}${p.source.environment ? ` · ${p.source.environment}` : ""}`} />
                <Row label="Estimated quantity" value={`${fmtQty(p.quantity)} ${p.symbol}`} mono />
                {p.price?.price !== null && p.price?.price !== undefined ? (
                  <Row label="Reference price" value={fmtMoney(p.price.price, currency, 6)} />
                ) : null}
                {p.limit_price !== null && p.limit_price !== undefined ? <Row label="Limit price" value={fmtMoney(p.limit_price, currency)} /> : null}
                {p.stop_price !== null && p.stop_price !== undefined ? <Row label="Stop price" value={fmtMoney(p.stop_price, currency)} /> : null}
                <Row label="Estimated value" value={fmtMoney(p.estimate.notional, currency)} />
                <Row label="Estimated fees" value={p.estimate.fee.known ? fmtMoney(p.estimate.fee.amount, p.estimate.fee.currency || currency) : "Set by provider"} />
                {p.side === "buy" ? (
                  <Row label="Estimated total" value={fmtMoney(p.estimate.total, currency)} strong />
                ) : (
                  <Row label="Estimated proceeds" value={fmtMoney(p.estimate.proceeds, currency)} strong />
                )}
              </dl>

              <p className="mt-2 text-[11px] leading-relaxed text-muted">{p.estimate.fee.note}</p>

              {p.reason && !p.would_pass ? (
                <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-down/35 bg-down/10 px-3.5 py-3 text-[12px] leading-relaxed text-ink">
                  <CircleAlert size={14} className="mt-0.5 shrink-0 text-down" />
                  <span>{p.reason}</span>
                </div>
              ) : null}

              {p.warnings.length > 0 ? (
                <ul className="mt-4 space-y-1.5">
                  {p.warnings.map((w) => (
                    <li key={w} className="flex items-start gap-2 text-[11.5px] leading-relaxed text-muted">
                      <Info size={12} className="mt-0.5 shrink-0 text-muted" />
                      <span>{w}</span>
                    </li>
                  ))}
                </ul>
              ) : null}

              <details className="mt-4 rounded-2xl border border-line/70 bg-surface-2/30 px-3.5 py-2.5">
                <summary className="cursor-pointer text-[11.5px] font-semibold text-muted transition-colors hover:text-ink">
                  {p.checks.filter((c) => c.passed).length} of {p.checks.length} safety checks passed
                </summary>
                <ul className="mt-2.5 space-y-2">
                  {p.checks.map((c) => (
                    <li key={c.name} className="flex items-start gap-2 text-[11.5px] leading-relaxed">
                      {c.passed ? (
                        <CheckCircle2 size={12} className="mt-0.5 shrink-0 text-up" />
                      ) : c.blocking === false ? (
                        <Info size={12} className="mt-0.5 shrink-0 text-warn" />
                      ) : (
                        <CircleAlert size={12} className="mt-0.5 shrink-0 text-down" />
                      )}
                      <span className={c.passed ? "text-muted" : "text-ink"}>{c.detail}</span>
                    </li>
                  ))}
                </ul>
              </details>

              {submitError ? (
                <div className="mt-4 flex items-start gap-2.5 rounded-2xl border border-down/35 bg-down/10 px-3.5 py-3 text-[12px] leading-relaxed text-ink" role="alert">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0 text-down" />
                  <span>{submitError}</span>
                </div>
              ) : null}

              <div className="mt-5 space-y-2.5">
                <button
                  type="button"
                  onClick={submitOrder}
                  disabled={submitting || !p.would_pass}
                  className={cn("btn btn-primary w-full", p.live_money && "!bg-down !text-white hover:!bg-down/90")}
                >
                  {submitting ? (
                    <>
                      <Spinner size={14} /> Sending to {p.source.label}…
                    </>
                  ) : (
                    <>
                      <Lock size={13} /> Confirm {sideLabel(p.side).toLowerCase()} · {p.side === "buy" ? fmtMoney(p.estimate.total, currency) : `${fmtQty(p.quantity)} ${p.symbol}`}
                    </>
                  )}
                </button>
                <p className="text-center text-[11px] leading-relaxed text-muted">
                  {p.live_money
                    ? "Your confirm sends this order to your broker with real money."
                    : p.simulated && p.source.kind === "broker"
                      ? "Sent to the Alpaca paper endpoint. Alpaca simulates the fills."
                      : "Simulated order. Avel never sends demo orders to a provider."}
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  /* ── FORM ─────────────────────────────────────────────────────────── */
  return (
    <div className={cn("card overflow-hidden", className)}>
      <div key="form" className="p-5 sm:p-6">
        <div className="flex items-center justify-between gap-2">
          <Segmented
            options={[
              { value: "buy", label: "Buy" },
              { value: "sell", label: "Sell" },
            ]}
            value={side}
            onChange={selectSide}
          />
          <div className="inline-flex items-center gap-0.5 rounded-full border border-line bg-surface/70 p-0.5" role="group" aria-label="Trading mode">
            {(["simple", "advanced"] as TradeMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => changeMode(m)}
                className={cn(
                  "rounded-full px-2.5 py-1 text-[11px] font-semibold capitalize transition-colors",
                  mode === m ? "seg-active" : "text-muted hover:text-ink",
                )}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        {/* Funding source */}
        <div className="relative mt-4">
          {sourcesError ? (
            <button type="button" onClick={loadSources} className="flex w-full items-center justify-between gap-2 rounded-2xl border border-down/30 bg-down/10 px-4 py-3 text-left text-[12px] text-ink">
              <span>Trading accounts unavailable: {sourcesError}</span>
              <RefreshCw size={13} />
            </button>
          ) : !source ? (
            <div className="flex items-center gap-2 rounded-2xl border border-line/80 bg-surface-2/40 px-4 py-3 text-[12px] text-muted">
              <Spinner size={13} /> Loading your accounts…
            </div>
          ) : (
            <>
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((v) => !v)}
                className="flex w-full items-center justify-between gap-3 rounded-2xl border border-line/80 bg-surface-2/40 px-3.5 py-2.5 text-left transition-colors hover:border-accent/40"
              >
                <span className="flex min-w-0 items-center gap-3">
                  <span className={cn(
                    "grid h-9 w-9 shrink-0 place-items-center rounded-full text-[12px] font-bold",
                    source.kind === "demo" ? "bg-warn/15 text-warn" : source.live_money ? "bg-down/15 text-down" : "bg-accent/15 text-accent",
                  )}>
                    {source.kind === "demo" ? <Sparkles size={15} /> : source.label.slice(0, 1)}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-[13px] font-semibold text-ink">{source.label}</span>
                    <span className="block truncate text-[11px] text-muted">{badge?.label}</span>
                  </span>
                </span>
                <ChevronDown size={15} className={cn("shrink-0 text-muted transition-transform", menuOpen && "rotate-180")} />
              </button>
              {menuOpen ? (
                <>
                  <button type="button" className="fixed inset-0 z-30 cursor-default" aria-label="Close account list" onClick={() => setMenuOpen(false)} />
                  <div className="glass-strong absolute left-0 right-0 z-40 mt-2 space-y-1 rounded-2xl border border-line p-1.5 shadow-glass" role="listbox">
                    {(sources || []).map((s) => {
                      const b = sourceBadge(s);
                      const active = s.id === selectedId;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => {
                            setSelectedId(s.id);
                            try {
                              window.localStorage.setItem(SOURCE_KEY, s.id);
                            } catch {
                              /* ignore */
                            }
                            setMenuOpen(false);
                          }}
                          className={cn(
                            "flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors",
                            active ? "bg-accent/12" : "hover:bg-surface-2/70",
                          )}
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-[12.5px] font-semibold text-ink">{s.label}</span>
                            <span className="block truncate text-[11px] text-muted">{s.kind === "demo" ? "Simulated demo account" : s.status === "not_connected" ? "Not connected" : s.note}</span>
                          </span>
                          <span className="flex shrink-0 items-center gap-2">
                            {s.kind === "demo" && s.cash !== null ? <span className="num text-[11.5px] font-semibold text-ink">{fmtMoney(s.cash, s.currency, 0)}</span> : null}
                            <Badge tone={b.tone}>{s.kind === "demo" ? "Demo" : s.status === "trading_enabled" ? (s.live_money ? "Live" : "Paper") : s.status === "not_connected" ? "Off" : s.status === "read_only" ? "Read-only" : "Halted"}</Badge>
                          </span>
                        </button>
                      );
                    })}
                    <Link href="/connections" onClick={() => setMenuOpen(false)} className="flex items-center justify-between rounded-xl px-3 py-2 text-[11.5px] font-semibold text-accent transition-colors hover:bg-accent/10">
                      Manage connections <ArrowUpRight size={12} />
                    </Link>
                  </div>
                </>
              ) : null}
            </>
          )}
        </div>

        {/* Account state notice */}
        {source && !canTrade ? (
          <div className="mt-3 flex items-start gap-2.5 rounded-2xl border border-warn/30 bg-warn/10 px-3.5 py-3 text-[12px] leading-relaxed text-ink">
            <Info size={14} className="mt-0.5 shrink-0 text-warn" />
            <span>
              {source.note}{" "}
              <Link href={source.kind === "demo" ? "/paper" : "/live"} className="font-semibold text-accent underline-offset-2 hover:underline">
                {source.kind === "demo" ? "Open paper trading" : "Open broker console"}
              </Link>
            </span>
          </div>
        ) : null}

        {/* Amount */}
        <div className="mt-5">
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor={`trade-amount-${symbol}`} className="label mb-0">
              {side === "buy" ? `Amount to invest (${currency})` : usesUnits ? `Units of ${symbol} to sell` : `Amount to sell (${currency})`}
            </label>
            {side === "sell" && mode === "advanced" ? (
              <div className="flex items-center gap-1 text-[11px] font-semibold">
                <button type="button" onClick={() => { setSellUnits(false); setSellAll(false); resetOrderIdentity(); }} className={cn("rounded-full px-2 py-0.5 transition-colors", !sellUnits ? "bg-surface-2 text-ink" : "text-muted hover:text-ink")}>
                  Amount
                </button>
                <button type="button" onClick={() => { setSellUnits(true); setSellAll(false); resetOrderIdentity(); }} className={cn("rounded-full px-2 py-0.5 transition-colors", sellUnits ? "bg-surface-2 text-ink" : "text-muted hover:text-ink")}>
                  Units
                </button>
              </div>
            ) : null}
          </div>

          <div className="mt-2 flex items-center gap-2 rounded-2xl border border-line/80 bg-surface-2/40 px-4 py-3 transition-colors focus-within:border-accent/60 focus-within:shadow-[0_0_0_3px_rgb(var(--accent)/0.14)]">
            {!usesUnits ? <span className="num shrink-0 text-[22px] font-bold tracking-[-0.02em] text-ink">{currencySymbol(currency)}</span> : null}
            <input
              id={`trade-amount-${symbol}`}
              inputMode="decimal"
              autoComplete="off"
              value={usesUnits ? unitsInput : amountInput}
              onChange={(e) => (usesUnits ? onUnitsChange(e.target.value) : onAmountChange(e.target.value))}
              placeholder={usesUnits ? "0" : "0.00"}
              disabled={!source || !canTrade}
              className="num w-full min-w-0 border-0 bg-transparent p-0 text-[22px] font-bold tracking-[-0.02em] text-ink outline-none placeholder:text-muted/50 disabled:opacity-50"
            />
            {usesUnits ? <span className="shrink-0 text-[12px] font-semibold text-muted">{symbol}</span> : null}
          </div>

          {/* Balance / position line */}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11.5px] text-muted">
            <span>
              {side === "buy" ? (
                <>
                  Available:{" "}
                  <span className="num font-semibold text-ink">{cashAvailable !== null && cashAvailable !== undefined ? fmtMoney(cashAvailable, currency) : source?.kind === "demo" ? "—" : "Checked at preview"}</span>
                </>
              ) : (
                <>
                  You hold:{" "}
                  <span className="num font-semibold text-ink">
                    {heldQuantity !== null && heldQuantity !== undefined ? `${fmtQty(heldQuantity)} ${symbol}` : context === null && canTrade ? "—" : "0"}
                  </span>
                  {heldQuantity && contextPrice ? <span> · ≈ {fmtMoney(heldQuantity * contextPrice, currency)}</span> : null}
                </>
              )}
            </span>
            {side === "buy" && source?.kind === "demo" && cashAvailable ? (
              <button type="button" onClick={() => setPreset(Math.floor(cashAvailable * 100) / 100)} disabled={!canTrade} className="text-[11px] font-semibold text-accent transition-colors hover:text-ink disabled:opacity-40">
                Use max
              </button>
            ) : null}
            {side === "sell" && heldQuantity && heldQuantity > 0 ? (
              <button
                type="button"
                onClick={() => {
                  if (source?.kind === "demo") {
                    setSellAll(true);
                    setSellUnits(false);
                    setAmountInput("");
                    setStep("form");
                    setAiDraft(null);
                    resetOrderIdentity();
                  } else if (contextPrice) {
                    setSellAll(false);
                    setSellUnits(false);
                    setAmountInput((heldQuantity * contextPrice).toFixed(2));
                    setStep("form");
                    setAiDraft(null);
                    resetOrderIdentity();
                  }
                }}
                disabled={!canTrade}
                className="text-[11px] font-semibold text-accent transition-colors hover:text-ink disabled:opacity-40"
              >
                Sell all
              </button>
            ) : null}
          </div>

          {/* Presets (buy, or sell by amount) */}
          {!(side === "sell" && usesUnits) ? (
            <div className="mt-3 grid grid-cols-4 gap-2">
              {presets.map((p) => {
                const tooBig = side === "buy" && cashAvailable !== null && cashAvailable !== undefined && p > cashAvailable;
                const active = !sellAll && Math.abs(parsedAmount - p) < 0.005;
                return (
                  <button
                    key={p}
                    type="button"
                    disabled={!canTrade || tooBig}
                    onClick={() => setPreset(p)}
                    className={cn(
                      "chip justify-center !py-2 text-[12px] font-semibold transition-all disabled:opacity-35",
                      active && "chip-active",
                    )}
                  >
                    {currencySymbol(currency)}{p.toLocaleString("en-US")}
                  </button>
                );
              })}
            </div>
          ) : null}

          {side === "sell" && sellAll ? (
            <p className="mt-2.5 text-[11.5px] text-muted">
              Selling your entire eligible position in {name || symbol} — the exact quantity is computed from the server-side position.
            </p>
          ) : null}
        </div>

        {/* Advanced order options */}
        {mode === "advanced" ? (
          <div className="mt-4 space-y-3 rounded-2xl border border-line/70 bg-surface-2/30 p-3.5">
            <p className="kicker flex items-center gap-1.5">
              <ShieldCheck size={12} /> Order options
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="block">
                <span className="label">Order type</span>
                <select
                  className="select"
                  value={effectiveOrderType}
                  onChange={(e) => {
                    setOrderType(e.target.value);
                    resetOrderIdentity();
                    setStep("form");
                  }}
                  disabled={!canTrade}
                >
                  {allowedTypes.map((t) => (
                    <option key={t} value={t}>{orderTypeLabel(t)}</option>
                  ))}
                </select>
              </label>
              {isBroker ? (
                <label className="block">
                  <span className="label">Time in force</span>
                  <select className="select" value={tif} onChange={(e) => setTif(e.target.value === "gtc" ? "gtc" : "day")} disabled={!canTrade}>
                    <option value="day">Day</option>
                    <option value="gtc">Good till cancelled</option>
                  </select>
                </label>
              ) : (
                <div className="flex items-end pb-2 text-[11px] leading-relaxed text-muted">
                  {effectiveOrderType === "limit" ? "A limit order rests until the price crosses your limit." : "Market orders fill at the next available price."}
                </div>
              )}
            </div>
            {needLimit || needStop ? (
              <div className="grid grid-cols-2 gap-2.5">
                {needLimit ? (
                  <label className="block">
                    <span className="label">Limit price ({currency})</span>
                    <input className="input num" inputMode="decimal" value={limitPrice} onChange={(e) => { setLimitPrice(e.target.value.replace(/[^\d.,]/g, "").replace(",", ".")); resetOrderIdentity(); }} placeholder={contextPrice ? contextPrice.toFixed(2) : "0.00"} disabled={!canTrade} />
                  </label>
                ) : null}
                {needStop ? (
                  <label className="block">
                    <span className="label">Stop price ({currency})</span>
                    <input className="input num" inputMode="decimal" value={stopPrice} onChange={(e) => { setStopPrice(e.target.value.replace(/[^\d.,]/g, "").replace(",", ".")); resetOrderIdentity(); }} placeholder={contextPrice ? contextPrice.toFixed(2) : "0.00"} disabled={!canTrade} />
                  </label>
                ) : null}
              </div>
            ) : null}
            <p className="text-[11px] leading-relaxed text-muted">
              {source?.kind === "demo"
                ? "Demo accounts support market and limit orders. Stops and targets can be attached in Paper trading."
                : `Supported by ${source?.label || "this provider"}: ${allowedTypes.map(orderTypeLabel).join(", ")}.`}
            </p>
          </div>
        ) : null}

        {/* Preview */}
        <div className="mt-5 min-h-[4px]">
          {previewLoading ? (
            <div className="flex items-center gap-2 text-[12px] text-muted">
              <Spinner size={13} /> Getting a fresh estimate…
            </div>
          ) : previewError ? (
            <div className="rounded-2xl border border-down/30 bg-down/10 px-3.5 py-3 text-[12px] leading-relaxed text-ink">{previewError}</div>
          ) : preview ? (
            <div className="animate-fade-up space-y-2.5 rounded-2xl border border-line/70 bg-surface-2/35 p-3.5">
              <dl className="space-y-2 text-[12.5px]">
                <Row label="Estimated quantity" value={`${fmtQty(preview.quantity)} ${preview.symbol}`} mono />
                {preview.price?.price !== null && preview.price?.price !== undefined ? (
                  <Row
                    label="Price"
                    value={
                      <span className="inline-flex items-center gap-2">
                        <span className="num">{fmtMoney(preview.price.price, currency, 6)}</span>
                        {preview.price.is_demo ? <Badge tone="demo">Demo data</Badge> : preview.price.freshness_label ? <Badge tone="neutral">{preview.price.freshness_label}</Badge> : null}
                      </span>
                    }
                  />
                ) : null}
                <Row label="Estimated value" value={fmtMoney(preview.estimate.notional, currency)} />
                <Row
                  label="Fees"
                  value={preview.estimate.fee.known ? fmtMoney(preview.estimate.fee.amount, preview.estimate.fee.currency || currency) : "Set by provider"}
                />
                {preview.side === "buy" ? (
                  <Row label="Estimated total" value={fmtMoney(preview.estimate.total, currency)} strong />
                ) : (
                  <Row label="Estimated proceeds" value={fmtMoney(preview.estimate.proceeds, currency)} strong />
                )}
              </dl>
              {preview.will_rest_as_pending ? (
                <p className="text-[11px] leading-relaxed text-muted">This limit order would rest as an open order until the market reaches your limit.</p>
              ) : null}
              {!preview.would_pass ? (
                <div className="flex items-start gap-2 rounded-xl border border-down/30 bg-down/10 px-3 py-2.5 text-[11.5px] leading-relaxed text-ink">
                  <CircleAlert size={13} className="mt-0.5 shrink-0 text-down" />
                  <span>{preview.reason || "This order cannot be placed right now."}</span>
                </div>
              ) : null}
            </div>
          ) : hasInput && !pricesOk ? (
            <p className="text-[12px] text-muted">Enter the {needLimit && needStop ? "limit and stop prices" : needLimit ? "limit price" : "stop price"} to see the estimate.</p>
          ) : null}
        </div>

        {aiError ? (
          <div className="mt-3 rounded-2xl border border-warn/30 bg-warn/10 px-3.5 py-3 text-[12px] leading-relaxed text-ink">
            {aiError}{" "}
            <Link href="/settings#ai-permissions" className="font-semibold text-accent underline-offset-2 hover:underline">
              AI permissions
            </Link>
          </div>
        ) : null}

        <button
          type="button"
          onClick={openReview}
          disabled={!readyForPreview || !preview || !preview.would_pass || previewLoading}
          className="btn btn-primary btn-lg mt-5 w-full"
        >
          Review {side === "buy" ? "buy" : "sell"} <ArrowRight size={14} />
        </button>

        <div className="mt-3 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={prepareWithAi}
            disabled={!readyForPreview || aiLoading}
            className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-muted transition-colors hover:text-accent disabled:opacity-40"
          >
            {aiLoading ? <Spinner size={12} /> : <Sparkles size={12} />} Prepare with AI
          </button>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
            <Lock size={11} /> Prices and checks come from the server
          </span>
        </div>

        {!source || source.kind === "demo" ? (
          <p className="mt-4 border-t border-line/60 pt-3 text-[11px] leading-relaxed text-muted">
            You are in demo mode. To place real orders,{" "}
            <Link href="/connections" className="font-semibold text-accent underline-offset-2 hover:underline">
              connect a broker
            </Link>{" "}
            with your own API keys.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function Row({ label, value, strong = false, mono = false }: { label: string; value: React.ReactNode; strong?: boolean; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className={cn("min-w-0 text-right text-ink", strong ? "num text-[14px] font-bold" : "font-medium", mono && "num")}>{value}</dd>
    </div>
  );
}
