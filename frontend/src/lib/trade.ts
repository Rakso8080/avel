"use client";

/**
 * Shared types and formatting helpers for the unified trade experience.
 * Mirrors backend/app/routers/trade.py and analytics/trade_hub.py.
 */

import { api } from "@/lib/api";

export type TradeMode = "simple" | "advanced";

export interface BrokerCapability {
  broker: string;
  label: string;
  connected: boolean;
  state: "not_connected" | "read_only" | "halted" | "trading_enabled" | string;
  environment: string | null;
  trading_enabled: boolean;
  read_only: boolean | null;
  kill_switch: boolean | null;
  live_money: boolean;
  environments: string[];
  order_types: string[];
  note: string;
}

export interface TradeAsset {
  symbol: string;
  name: string;
  asset_class: string;
  class_label: string;
  exchange: string;
  currency: string;
  country: string;
  region: string;
  sector: string;
  unit: string;
  description: string;
  tradable: boolean;
  demo: boolean;
  view_only: boolean;
  brokers: BrokerCapability[];
  reason: string | null;
}

export interface MarketGroup {
  id: string;
  label: string;
  classes: string[];
  available: boolean;
  note?: string;
}

export interface TradeProvider {
  id: string;
  label: string;
  kind: "demo" | "broker";
  implemented: boolean;
  connected: boolean;
  environment?: string | null;
  live_money: boolean | null;
  asset_classes: string[];
  order_types: string[];
  environments: string[];
  requires_credentials: boolean;
  supports_fractional: boolean;
  docs_url?: string | null;
  note: string;
}

export interface AssetsResponse {
  assets: TradeAsset[];
  markets: MarketGroup[];
  providers: TradeProvider[];
  order_types: string[];
  note: string;
}

export interface TradeSource {
  id: string;
  kind: "demo" | "broker";
  broker: string;
  label: string;
  environment: string | null;
  currency: string;
  cash: number | null;
  buying_power: number | null;
  connected: boolean;
  trading_enabled: boolean;
  read_only: boolean;
  kill_switch: boolean;
  status: "trading_enabled" | "read_only" | "halted" | "not_connected" | string;
  live_money: boolean;
  simulated: boolean;
  order_types: string[];
  asset_classes?: string[];
  environments?: string[];
  note: string;
}

export interface SourcesResponse {
  sources: TradeSource[];
  note: string;
}

export interface TradeTicketSource {
  id: string;
  kind: "demo" | "broker";
  label: string;
  currency: string;
  simulated: boolean;
  live_money: boolean;
  environment: string | null;
  trading_enabled?: boolean;
}

export interface TradeCheck {
  name: string;
  passed: boolean;
  blocking?: boolean;
  evaluated?: boolean;
  detail: string;
}

export interface TradeTicketPreview {
  source: TradeTicketSource;
  symbol: string;
  name: string;
  side: "buy" | "sell";
  order_type: string;
  quantity: number;
  limit_price: number | null;
  stop_price: number | null;
  time_in_force: string | null;
  amount_requested: number | null;
  sell_all: boolean;
  price: {
    price: number | null;
    source?: string | null;
    source_label?: string | null;
    is_demo?: boolean;
    freshness?: string | null;
    freshness_label?: string | null;
    as_of?: string | null;
  } | null;
  estimate: {
    quantity: number;
    price: number | null;
    notional: number | null;
    fee: { amount: number | null; currency: string; known: boolean; note: string };
    total: number | null;
    proceeds: number | null;
  };
  balances: {
    cash: number | null;
    buying_power: number | null;
    held_quantity: number | null;
    equity?: number | null;
    currency: string;
  };
  marketable: boolean | null;
  will_rest_as_pending: boolean | null;
  checks: TradeCheck[];
  would_pass: boolean;
  reason: string | null;
  warnings: string[];
  live_money: boolean;
  simulated: boolean;
  disclaimer: string;
}

export interface TradeRecord {
  id: number | null;
  key: string;
  kind: "demo" | "broker" | "manual" | string;
  source_id: string;
  source_label: string;
  source_kind: string;
  symbol: string;
  name: string;
  asset_class: string;
  side: string;
  order_type: string;
  quantity: number;
  limit_price: number | null;
  stop_price?: number | null;
  time_in_force?: string | null;
  status: string;
  status_label: string;
  raw_status: string;
  price: number | null;
  fill_price: number | null;
  filled_qty: number;
  filled_avg_price: number | null;
  notional: number | null;
  fee: number | null;
  currency: string;
  simulated: boolean;
  live_money: boolean;
  verified: boolean;
  environment: string | null;
  client_order_id: string | null;
  reference: string | null;
  provider_reference: string | null;
  reason: string;
  note: string;
  created_at: string | null;
  filled_at: string | null;
  updated_at: string | null;
}

export interface HistoryResponse {
  transactions: TradeRecord[];
  total: number;
  counts: { all: number; demo: number; broker: number; manual: number };
  filters: {
    kinds: { id: string; label: string }[];
    types: string[];
    statuses: string[];
    sources: { id: string; label: string }[];
  };
  note: string;
}

export interface TradeRecordDetail {
  record: TradeRecord;
  details: Record<string, unknown>;
  position: { symbol: string; quantity: number; avg_price: number; realized_pnl: number; stop_loss: number | null; take_profit: number | null } | null;
  provider_order: Record<string, unknown> | null;
  refresh_error: string | null;
}

export interface FundingMethod {
  name: string;
  direction: string;
  supported_in_app: boolean;
  how: string;
  fees: string;
  processing_time: string;
  verification: string;
}

export interface FundingSource {
  kind: string;
  id: string;
  label: string;
  connected: boolean;
  live_money: boolean;
  environment?: string | null;
  methods: FundingMethod[];
  note: string;
  accounts?: { id: string; label: string; cash: number; currency: string }[];
}

export interface FundingResponse {
  sources: FundingSource[];
  note: string;
}

/* ── formatting helpers ─────────────────────────────────────────────── */

export function currencySymbol(currency: string | null | undefined): string {
  const code = (currency || "USD").toUpperCase();
  if (code === "NOK") return "kr";
  try {
    const parts = new Intl.NumberFormat("en-US", { style: "currency", currency: code, maximumFractionDigits: 0 }).formatToParts(0);
    return parts.find((p) => p.type === "currency")?.value || code;
  } catch {
    return code;
  }
}

export function fmtMoney(value: number | null | undefined, currency = "USD", digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  const code = (currency || "USD").toUpperCase();
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: code, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(Number(value));
  } catch {
    return `${code} ${Number(value).toFixed(digits)}`;
  }
}

export function fmtQty(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  const n = Number(value);
  if (n === 0) return "0";
  if (Math.abs(n) >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
  if (Math.abs(n) >= 1) return n.toLocaleString("en-US", { maximumFractionDigits: 6 });
  return n.toLocaleString("en-US", { maximumFractionDigits: 8 });
}

/** Preset amounts in the funding source currency. They adapt to the account currency. */
export function amountPresets(currency: string | null | undefined): number[] {
  const code = (currency || "USD").toUpperCase();
  if (code === "NOK" || code === "SEK" || code === "DKK") return [100, 250, 500, 1000];
  if (code === "JPY") return [10000, 25000, 50000, 100000];
  return [100, 250, 500, 1000];
}

export function sourceBadge(source: Pick<TradeSource, "kind" | "label" | "environment" | "simulated" | "live_money" | "status">): { label: string; tone: "up" | "warn" | "down" | "neutral" | "accent" } {
  if (source.kind === "demo") return { label: "Demo · simulated", tone: "warn" };
  if (source.status === "not_connected") return { label: `${source.label} · not connected`, tone: "neutral" };
  if (source.status === "halted") return { label: `${source.label} · halted`, tone: "down" };
  if (source.status === "read_only") return { label: `${source.label} · read-only`, tone: "neutral" };
  if (source.live_money) return { label: `${source.label} · LIVE`, tone: "down" };
  return { label: `${source.label} · ${source.environment || "paper"}`, tone: "accent" };
}

export function orderStatusTone(status: string): "up" | "warn" | "down" | "neutral" | "accent" {
  switch (normalizeStatus(status)) {
    case "filled":
    case "recorded":
      return "up";
    case "submitted":
    case "accepted":
    case "partially_filled":
    case "submitting":
      return "warn";
    case "rejected":
    case "cancelled":
    case "expired":
      return "down";
    case "replaced":
      return "accent";
    default:
      return "neutral";
  }
}

export function normalizeStatus(status: string | null | undefined): string {
  const value = String(status || "").toLowerCase();
  const aliases: Record<string, string> = { pending: "accepted", new: "accepted", open: "accepted", canceled: "cancelled" };
  return aliases[value] || value;
}

export const OPEN_STATUSES = new Set(["submitting", "submitted", "accepted", "partially_filled"]);

export function orderTypeLabel(type: string): string {
  switch (type) {
    case "market":
      return "Market";
    case "limit":
      return "Limit";
    case "stop":
      return "Stop";
    case "stop_limit":
      return "Stop limit";
    case "record":
      return "Recorded trade";
    default:
      return type ? type.charAt(0).toUpperCase() + type.slice(1) : "—";
  }
}

export function sideLabel(side: string): string {
  const s = (side || "").toLowerCase();
  if (s === "buy") return "Buy";
  if (s === "sell") return "Sell";
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "—";
}

export function makeClientOrderId(): string {
  const rand = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID().replace(/-/g, "").slice(0, 16)
    : Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  return `avel-${rand}`;
}

export function shortAddress(value: string | null | undefined, head = 4, tail = 4): string {
  const v = value || "";
  if (v.length <= head + tail + 1) return v;
  return `${v.slice(0, head)}…${v.slice(-tail)}`;
}

export function loadTradeMode(): TradeMode {
  if (typeof window === "undefined") return "simple";
  try {
    const stored = window.localStorage.getItem("avel.trade.mode");
    return stored === "advanced" ? "advanced" : "simple";
  } catch {
    return "simple";
  }
}

export function saveTradeMode(mode: TradeMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem("avel.trade.mode", mode);
  } catch {
    /* storage unavailable */
  }
}

/* ── market read, strategy checks and chart-line review ─────────────── */

export interface TradeReadLevels {
  support: number | null;
  resistance: number | null;
  invalidation: number | null;
  stop_reference: number | null;
  target_reference: number | null;
}

export interface TradeReadMetrics {
  price?: number | null;
  sma20?: number | null;
  sma50?: number | null;
  sma200?: number | null;
  ema20?: number | null;
  ema50?: number | null;
  rsi14?: number | null;
  adx14?: number | null;
  atr14?: number | null;
  atr_pct?: number | null;
  macd_hist?: number | null;
  relative_volume?: number | null;
}

export interface TradeRead {
  ok: boolean;
  label: string;
  title: string;
  bias: "buy" | "sell" | "wait" | string;
  bias_label: string;
  strength: string | null;
  score: number | null;
  summary: string;
  reasons: string[];
  cautions: string[];
  levels: TradeReadLevels;
  metrics: TradeReadMetrics;
}

export interface StrategyLevels {
  entry: number | null;
  stop: number | null;
  target: number | null;
  trigger: number | null;
}

export interface StrategySignal {
  id: string;
  name: string;
  suits: string;
  rule: string;
  stance: "buy" | "sell" | "wait" | string;
  label: string;
  summary: string;
  reasons: string[];
  levels: StrategyLevels;
}

export interface ReadMeta {
  is_demo?: boolean;
  source_label?: string;
  freshness_label?: string;
  note?: string | null;
}

export interface AssetReadResponse {
  symbol: string;
  name: string;
  asset_class: string;
  timeframe: string;
  meta?: ReadMeta | null;
  bars: number;
  read: TradeRead;
  strategies: StrategySignal[];
  engine: string;
  strategy_note: string;
  disclaimer: string;
}

export interface ChartLineRead {
  id: string;
  type: string;
  title: string;
  role: string;
  position: string;
  distance_pct: number | null;
  read: string;
  watch: string;
  level?: number | null;
  levels?: { label: string; price: number }[];
}

export interface ChartReview {
  ok: boolean;
  summary: string;
  reads: ChartLineRead[];
  trend: { label: string; title: string; bias_label: string; strength: string | null } | null;
  watch: string[];
  levels: { label: string; price: number; position?: string }[];
  disclaimer: string;
}

export interface ChartReviewResponse {
  symbol: string;
  name: string;
  timeframe: string;
  meta?: ReadMeta | null;
  bars: number;
  review: ChartReview;
  engine: string;
  disclaimer: string;
}

/* ── trade → journal link ───────────────────────────────────────────── */

/** Stable reference stored on a journal entry created from a trade. */
export function tradeJournalRef(record: Pick<TradeRecord, "kind" | "id" | "reference">): string {
  const key = record.id !== null && record.id !== undefined ? String(record.id) : (record.reference || "").split(/[:-]/).pop() || "";
  return `trade:${record.kind}:${key}`;
}

/** Journal draft built only from the record the server returned. */
export function buildTradeJournalDraft(record: TradeRecord): Record<string, unknown> {
  const priceRaw = record.fill_price ?? record.price ?? null;
  const price = priceRaw !== null && priceRaw !== undefined && Number.isFinite(Number(priceRaw)) ? Number(priceRaw) : null;
  const qtyRaw = Number(record.filled_qty || record.quantity || 0);
  const qty = Number.isFinite(qtyRaw) && qtyRaw > 0 ? qtyRaw : null;
  const isSell = (record.side || "").toLowerCase() === "sell";
  const sideWord = sideLabel(record.side);
  const envWord = record.simulated ? "demo" : record.live_money ? "live" : record.kind === "broker" ? "broker" : "manual";
  const stateWord = record.status === "filled" ? "trade" : record.status_label.toLowerCase();
  const title = `${sideWord} ${record.symbol}: ${envWord} ${stateWord}`.slice(0, 180);
  const cur = record.currency || "USD";
  const fillOrPrice = record.fill_price ?? record.price;
  const lines: string[] = [
    "Trade record copied from Activity.",
    "",
    `Asset: ${record.name || record.symbol} (${record.symbol})`,
    `Side: ${sideWord}`,
    `Order type: ${orderTypeLabel(record.order_type)}`,
    `Status: ${record.status_label}`,
    `Account: ${record.source_label} (${envWord}${record.simulated ? ", simulated" : ""})`,
  ];
  if (qty !== null) lines.push(`Quantity: ${fmtQty(qty)} ${record.symbol}`);
  if (fillOrPrice !== null && fillOrPrice !== undefined && Number.isFinite(Number(fillOrPrice))) lines.push(`Price: ${fmtMoney(fillOrPrice, cur, 6)}`);
  if (record.notional !== null && record.notional !== undefined) lines.push(`Order value: ${fmtMoney(record.notional, cur)}`);
  lines.push(`Fee: ${record.fee !== null && record.fee !== undefined ? fmtMoney(record.fee, cur) : "not reported"}`);
  if (record.reference) lines.push(`Reference: ${record.reference}`);
  if (record.client_order_id) lines.push(`Idempotency key: ${record.client_order_id}`);
  if (record.created_at) lines.push(`Created: ${record.created_at}`);
  if (record.filled_at) lines.push(`Filled: ${record.filled_at}`);
  lines.push("", "What went right:", "", "What went wrong:", "", "What I would do differently:", "");
  const payload: Record<string, unknown> = {
    title,
    body: lines.join("\n"),
    symbol: record.symbol || "",
    side: isSell ? "short" : "long",
    tags: ["from-trade", envWord, (record.side || "").toLowerCase()].filter(Boolean),
    chart_ref: tradeJournalRef(record),
  };
  if (qty !== null) payload.quantity = qty;
  if (price !== null) {
    if (isSell) payload.exit_price = price;
    else payload.entry_price = price;
  }
  return payload;
}

/**
 * Save a filled/open trade as a journal entry. Looks up the trade reference
 * first, so clicking twice never creates a duplicate entry.
 */
export async function saveTradeToJournal(record: TradeRecord): Promise<{ id: number; existed: boolean }> {
  const ref = tradeJournalRef(record);
  const list = await api<{ entries?: { id: number; chart_ref?: string }[] }>("/api/journal", { timeoutMs: 30000 });
  const existing = (list.entries || []).find((e) => e.chart_ref === ref);
  if (existing) return { id: existing.id, existed: true };
  const created = await api<{ id: number }>("/api/journal", { method: "POST", body: buildTradeJournalDraft(record), timeoutMs: 30000 });
  return { id: created.id, existed: false };
}
