"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  CheckCircle2,
  ExternalLink,
  History,
  Info,
  KeyRound,
  Lock,
  Plug,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Unplug,
  XCircle,
} from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useToast } from "@/lib/toast";
import { cn, fmtDate, fmtPrice, relativeTime } from "@/lib/format";
import { Badge, Card, DataBadge, EmptyState, ErrorState, LoadingBlock, Modal, PageHeader, SectionHeading, Segmented, Spinner, Stat, TableWrap } from "@/components/ui";
import { CheckList, ConfirmButton, Field, InlineError, Notice, SymbolPicker, freshLabel, money, signedMoney, type ApiCheck } from "@/components/trading/shared";

/* ── API types (backend/app/routers/brokers.py, analytics/brokers.py) ── */
interface BrokerConnection {
  broker: string;
  connected: boolean;
  environment: string;
  read_only: boolean;
  trading_enabled: boolean;
  kill_switch: boolean;
  last_connected_at?: string | null;
  last_status?: string;
  created_at?: string | null;
  required_confirmation_to_enable: string;
}

interface BrokerRow {
  name: string;
  label: string;
  implemented: boolean;
  requires_key?: boolean;
  environments?: string[];
  order_types?: string[];
  instrument_classes?: string[];
  supports_replace?: boolean;
  supports_cancel_all?: boolean;
  capabilities?: string[];
  credential_fields?: { api_key?: string; api_secret?: string };
  docs_url?: string;
  note?: string;
  connection: BrokerConnection | null;
  status: string;
}

interface BrokersResponse {
  brokers: BrokerRow[];
  trading_limits?: Record<string, number>;
  live_trading_note?: string;
}

interface BrokerAccount {
  provider?: string;
  environment?: string;
  account_id?: string;
  account_number?: string;
  status?: string;
  currency?: string;
  equity?: number | null;
  cash?: number | null;
  buying_power?: number | null;
  portfolio_value?: number | null;
  last_equity?: number | null;
  long_market_value?: number | null;
  short_market_value?: number | null;
  trading_blocked?: boolean;
  account_blocked?: boolean;
  shorting_enabled?: boolean;
  multiplier?: string;
  daytrade_count?: number | null;
  pattern_day_trader?: boolean;
  balances?: Record<string, number> | null;
  cash_by_currency?: Record<string, number> | null;
}

interface BrokerPosition {
  symbol: string;
  side?: string;
  quantity: number;
  avg_price?: number | null;
  market_value?: number | null;
  unrealized_pnl?: number | null;
  unrealized_pnl_pct?: number | null;
  price?: number | null;
  price_source?: string | null;
  price_is_demo?: boolean | null;
  currency?: string;
}

interface AccountResponse {
  account: BrokerAccount;
  positions: BrokerPosition[];
  day_pnl?: number | null;
  day_start_equity?: number | null;
  valuation_notes?: string[];
  unpriced_assets?: string[];
  connection: BrokerConnection;
  environment: string;
  as_of?: string;
}

interface BrokerOrderRec {
  id?: string;
  client_order_id?: string | null;
  symbol?: string;
  side?: string;
  type?: string;
  quantity?: number | null;
  filled_qty?: number | null;
  limit_price?: number | null;
  stop_price?: number | null;
  filled_avg_price?: number | null;
  notional?: number | null;
  status?: string;
  raw_status?: string;
  time_in_force?: string | null;
  submitted_at?: string | null;
  filled_at?: string | null;
  cancelled_at?: string | null;
  expired_at?: string | null;
  environment?: string;
  broker?: string;
}

interface LiveOrderRow {
  id: number;
  broker: string;
  environment: string;
  client_order_id: string;
  broker_order_id?: string | null;
  symbol: string;
  side: string;
  order_type: string;
  quantity: number;
  limit_price?: number | null;
  stop_price?: number | null;
  time_in_force?: string | null;
  status: string;
  raw_status?: string;
  filled_qty?: number | null;
  filled_avg_price?: number | null;
  estimated_notional?: number | null;
  error?: string;
  created_at?: string | null;
  updated_at?: string | null;
}

interface OrdersResponse {
  orders: BrokerOrderRec[];
  environment: string;
  connection: BrokerConnection;
  as_of?: string;
}

interface OrderLogResponse {
  orders: LiveOrderRow[];
}

interface PreviewCheck {
  name: string;
  passed: boolean;
  blocking?: boolean;
  evaluated?: boolean;
  detail: string;
}

interface FeeEstimate {
  amount: number | null;
  currency: string;
  indicative: boolean;
  note: string;
}

interface LivePreview {
  broker: string;
  environment: string | null;
  live_money: boolean;
  would_pass: boolean;
  reason: string | null;
  checks: PreviewCheck[];
  limits?: Record<string, number>;
  estimate: {
    symbol: string;
    side: string;
    quantity: number;
    order_type: string;
    limit_price: number | null;
    stop_price: number | null;
    time_in_force: string | null;
    reference_price: number | null;
    estimated_notional: number | null;
    estimated_fee: FeeEstimate | null;
    quote: { price?: number; source?: string; source_label?: string; is_demo?: boolean; freshness?: string; freshness_label?: string; as_of?: string } | null;
  };
  day_pnl?: number | null;
  valuation_notes?: string[];
  warnings: string[];
  note: string;
}

interface SubmitResponse {
  order: BrokerOrderRec;
  local_order?: LiveOrderRow;
  environment: string;
  warning: string;
  idempotent_replay?: boolean;
}

interface LimitRange {
  [key: string]: [number, number];
}

interface LimitsResponse {
  limits: Record<string, number>;
  defaults: Record<string, number>;
  ranges: LimitRange;
}

/* ── helpers ────────────────────────────────────────────────────────── */
const CRYPTO_SYMBOLS = ["BTC", "ETH", "SOL", "BNB", "XRP", "ADA", "DOGE", "AVAX", "LINK", "LTC"];
const QUICK_EQUITIES = ["AAPL", "MSFT", "NVDA", "AMZN", "TSLA", "META", "GOOGL", "JPM"];
const ORDER_TYPE_LABELS: Record<string, string> = { market: "Market", limit: "Limit", stop: "Stop", stop_limit: "Stop-limit" };
const CANCELABLE = new Set(["accepted", "submitted", "partially_filled", "pending"]);
const REPLACEABLE = new Set(["accepted", "submitted", "partially_filled"]);
const STATUS_LABELS: Record<string, string> = {
  submitting: "Submitting",
  submitted: "Submitted",
  accepted: "Accepted",
  partially_filled: "Partially filled",
  filled: "Filled",
  rejected: "Rejected",
  cancelled: "Cancelled",
  expired: "Expired",
  replaced: "Replaced",
  unknown: "Unknown",
};

type Tone = "neutral" | "accent" | "up" | "down" | "warn" | "info";

function genClientId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `avel-${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
    }
  } catch {
    /* fall through */
  }
  return `avel-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function statusTone(status?: string): Tone {
  const s = (status || "").toLowerCase();
  if (s === "filled") return "up";
  if (s === "accepted" || s === "submitted" || s === "replacing") return "accent";
  if (s === "partially_filled" || s === "submitting") return "warn";
  if (s === "rejected" || s === "cancelled" || s === "expired") return "down";
  return "neutral";
}

function statusLabel(status?: string): string {
  const key = (status || "unknown").toLowerCase();
  return STATUS_LABELS[key] || key.replace(/_/g, " ");
}

function fmtQty(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return value.toLocaleString("en-US", { maximumFractionDigits: 8 });
}

function envLabel(environment?: string | null): string {
  if (environment === "live") return "Live — real money";
  if (environment === "paper") return "Paper endpoint";
  return "Environment unknown";
}

function assetClasses(row: BrokerRow): string[] {
  return Array.isArray(row.instrument_classes) ? row.instrument_classes : [];
}

function canTradeWith(conn: BrokerConnection | null | undefined): boolean {
  return Boolean(conn && conn.connected && conn.trading_enabled && !conn.read_only && !conn.kill_switch);
}

function contractSizeLabel(row: BrokerRow): string {
  const isEquity = assetClasses(row).includes("equity");
  if (isEquity) return "US equity symbols from the instrument catalog (for example AAPL, MSFT, NVDA).";
  return `Crypto symbols from the catalog with a USD pair: ${CRYPTO_SYMBOLS.join(", ")}.`;
}

/* ── Connect form ───────────────────────────────────────────────────── */
function ConnectBrokerForm({ row, onConnected }: { row: BrokerRow; onConnected: () => void }) {
  const toast = useToast();
  const envs = Array.isArray(row.environments) && row.environments.length > 0 ? row.environments : ["live"];
  const bothEnvs = envs.includes("paper") && envs.includes("live");
  const [env, setEnv] = useState<"paper" | "live">(envs.includes("paper") ? "paper" : "live");
  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [liveAck, setLiveAck] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const liveOnly = !envs.includes("paper");
  const liveTarget = env === "live";
  const fields = row.credential_fields || {};
  const keyLabel = fields.api_key || "API key";
  const secretLabel = fields.api_secret || "API secret";
  const isPem = row.name === "coinbase";

  const submit = async () => {
    setError(null);
    if (!apiKey.trim() || !apiSecret.trim()) {
      setError(`Enter both your ${keyLabel} and ${secretLabel}.`);
      return;
    }
    if (liveTarget && !liveAck) {
      setError(`Tick the acknowledgement to connect to the LIVE ${row.label} endpoint.`);
      return;
    }
    setBusy(true);
    try {
      await api(`/api/brokers/${row.name}/connect`, { method: "PUT", body: { api_key: apiKey.trim(), api_secret: apiSecret.trim(), environment: env }, timeoutMs: 45000 });
      setApiKey("");
      setApiSecret("");
      setLiveAck(false);
      toast.success(`${row.label} connected in read-only mode. Trading stays disabled until you enable it explicitly.`);
      onConnected();
    } catch (err: any) {
      setError(err?.message || `Could not connect to ${row.label}.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-5">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <p className="kicker mb-1">Not connected</p>
          <h3 className="font-display text-[1.35rem] leading-tight text-ink">Connect your {row.label} account</h3>
        </div>
        <Badge tone="neutral">Read-only by default</Badge>
      </div>

      <Notice tone="info" className="mb-4" title="How Avel Trading Pannel keeps live trading safe">
        Keys are sent once to the backend, verified against {row.label} and stored encrypted. They are never returned to the browser. A new connection is read-only: order submission needs a separate typed confirmation, your trading limits and the kill switch still apply, and AI features have no path to broker endpoints.
      </Notice>

      {liveOnly && (
        <Notice tone="warn" className="mb-4" title={`${row.label} has no paper endpoint`}>
          This adapter connects to the live {row.label} account. Nothing is sent while trading is disabled, but once you enable trading and confirm an order it uses real money. Start with a small maximum order size in Trading limits.
        </Notice>
      )}

      <div className="space-y-3.5">
        {bothEnvs ? (
          <div>
            <span className="label">Environment</span>
            <Segmented
              className="w-full [&>button]:flex-1"
              value={env}
              onChange={(v) => { setEnv(v); setError(null); }}
              options={[
                { value: "paper", label: "Paper endpoint (simulated by Alpaca)" },
                { value: "live", label: "Live endpoint (real money)" },
              ]}
            />
            <p className="mt-1.5 text-[11px] leading-snug text-muted">
              {liveTarget
                ? "The live endpoint places real orders with real money once trading is enabled. Connecting is still read-only until you type “ENABLE LIVE TRADING” in the permissions panel."
                : "The paper endpoint uses Alpaca’s own paper-trading simulator. No real money is involved there, but it is still read-only until you enable trading."}
            </p>
          </div>
        ) : (
          <p className="chip">
            Environment: <span className="font-medium text-ink">Live only</span>
          </p>
        )}

        <div className={cn("grid gap-3", isPem ? "" : "sm:grid-cols-2")}>
          <Field label={keyLabel} htmlFor={`${row.name}-key`} hint={isPem ? "The full CDP API key name, e.g. organizations/…/apiKeys/…." : undefined}>
            <input id={`${row.name}-key`} className="input font-mono text-[12.5px]" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={isPem ? "organizations/…/apiKeys/…" : "Your API key"} autoComplete="off" spellCheck={false} />
          </Field>
          <Field label={secretLabel} htmlFor={`${row.name}-secret`} hint="Stored encrypted on the server; never shown again.">
            {isPem ? (
              <textarea
                id={`${row.name}-secret`}
                className="input min-h-[94px] font-mono text-[11.5px] leading-relaxed"
                value={apiSecret}
                onChange={(e) => setApiSecret(e.target.value)}
                placeholder={"-----BEGIN EC PRIVATE KEY-----\n…\n-----END EC PRIVATE KEY-----"}
                autoComplete="off"
                spellCheck={false}
              />
            ) : (
              <input id={`${row.name}-secret`} type="password" className="input font-mono text-[12.5px]" value={apiSecret} onChange={(e) => setApiSecret(e.target.value)} placeholder="Your API secret" autoComplete="new-password" spellCheck={false} />
            )}
          </Field>
        </div>
        {isPem && <p className="-mt-1.5 text-[11px] leading-snug text-muted">Paste the PEM private key downloaded from Coinbase CDP (including the BEGIN and END lines). It is encrypted at rest and used only to sign server-side API requests.</p>}

        {liveTarget && (
          <div className={cn("rounded-xl border px-3 py-3", liveAck ? "border-down/35 bg-down/[0.05]" : "border-warn/35 bg-warn/[0.06]")}>
            <label className="flex cursor-pointer items-start gap-2.5 text-[12px] leading-relaxed text-ink">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[rgb(var(--down))]" checked={liveAck} onChange={(e) => setLiveAck(e.target.checked)} />
              <span>
                I understand this connects to {row.label}’s <strong>LIVE</strong> endpoint. Once I type the confirmation phrase there, orders can use real money. I will verify my account, API key permissions and jurisdiction first.
              </span>
            </label>
          </div>
        )}

        {error && <InlineError message={error} />}

        <button type="button" className={cn("btn w-full", liveTarget ? "btn-danger" : "btn-primary")} onClick={() => void submit()} disabled={busy}>
          {busy ? <Spinner size={13} /> : <Plug size={14} />}
          {busy ? `Verifying keys with ${row.label}…` : liveTarget ? `Connect to ${row.label} LIVE (read-only at first)` : `Connect to ${row.label} paper (read-only)`}
        </button>
        <p className="text-[11px] leading-snug text-muted">
          Avel Trading Pannel calls {row.label}’s documented REST API with your keys to verify the connection. The adapter has not been certified for every account type or region — check{" "}
          {row.docs_url ? <a href={row.docs_url} target="_blank" rel="noreferrer noopener" className="link">{row.label}’s documentation</a> : `${row.label}’s documentation`} and your account permissions before enabling trading.
        </p>
      </div>
    </Card>
  );
}

/* ── Permissions + kill switch ──────────────────────────────────────── */
function AccessPanels({ row, connection, onChanged }: { row: BrokerRow; connection: BrokerConnection; onChanged: () => void }) {
  const toast = useToast();
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const live = connection.environment === "live";
  const enabled = connection.trading_enabled && !connection.read_only;

  useEffect(() => {
    setConfirm("");
    setError(null);
  }, [connection.environment, connection.trading_enabled, connection.kill_switch]);

  const setPermission = async (next: boolean) => {
    setError(null);
    setBusy(next ? "enable" : "revoke");
    try {
      if (next) {
        await api(`/api/brokers/${row.name}/permissions`, { method: "POST", body: { trading_enabled: true, confirm } });
        toast.success(`Trading permission enabled for ${row.label} ${live ? "LIVE (real money)" : "paper"}. Orders still need preview and explicit confirmation.`);
        setConfirm("");
      } else {
        await api(`/api/brokers/${row.name}/permissions`, { method: "POST", body: { trading_enabled: false, confirm: "" } });
        toast.success("Trading permission revoked. The connection is read-only again.");
      }
      onChanged();
    } catch (err: any) {
      setError(err?.message || "Could not change trading permission.");
    } finally {
      setBusy(null);
    }
  };

  const setKillSwitch = async (engage: boolean) => {
    setError(null);
    setBusy(engage ? "kill-on" : "kill-off");
    try {
      await api(`/api/brokers/${row.name}/kill-switch`, { method: "POST", body: { engage } });
      toast.success(engage ? "Kill switch engaged. All order submission is blocked and trading permission was revoked." : "Kill switch released. Trading permission stays off until you enable it again.");
      onChanged();
    } catch (err: any) {
      setError(err?.message || "Could not change the kill switch.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      {connection.kill_switch && (
        <Notice tone="down" className="mb-4" title="Kill switch engaged — all order submission is blocked">
          The kill switch was engaged, which also removed trading permission. When you release it, trading stays disabled until you type the confirmation phrase again in the permissions panel. Open orders are not cancelled automatically.
        </Notice>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-xl border border-line bg-surface-2/30 p-4">
          <div className="mb-2 flex items-center gap-2">
            <Lock size={14} className="text-accent" />
            <h3 className="text-[13px] font-medium text-ink">Trading permission</h3>
          </div>
          {enabled ? (
            <>
              <p className="text-[12px] leading-relaxed text-muted">
                Order submission is <span className="font-medium text-down">enabled</span> for the {live ? "LIVE (real money)" : "paper"} endpoint. Every order still requires a preview and a separate confirmation. Revoke permission to return to read-only mode.
              </p>
              <div className="mt-3">
                <ConfirmButton className="btn btn-sm" confirmLabel="Confirm: return to read-only" onConfirm={() => setPermission(false)} disabled={busy !== null}>
                  Revoke trading permission
                </ConfirmButton>
              </div>
            </>
          ) : (
            <>
              <p className="text-[12px] leading-relaxed text-muted">
                This connection is <span className="font-medium text-ink">read-only</span>. To allow order submission on the{" "}
                {live ? <span className="font-medium text-down">LIVE (real money)</span> : "paper"} endpoint, type the exact phrase below. This action is recorded in your audit log.
              </p>
              <div className="mt-2.5">
                <Field label={`Type “${connection.required_confirmation_to_enable}” to confirm`} htmlFor={`${row.name}-confirm`} hint="Case-sensitive, exactly as shown.">
                  <input id={`${row.name}-confirm`} className="input num text-[12.5px]" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={connection.required_confirmation_to_enable} autoComplete="off" spellCheck={false} disabled={connection.kill_switch} />
                </Field>
              </div>
              <button
                type="button"
                className={cn("btn btn-sm mt-2.5 w-full", live ? "btn-danger" : "btn-primary")}
                onClick={() => void setPermission(true)}
                disabled={busy !== null || connection.kill_switch || confirm !== connection.required_confirmation_to_enable}
              >
                {busy === "enable" ? <Spinner size={12} /> : <KeyRound size={13} />}
                {live ? `Enable order submission on ${row.label} LIVE` : `Enable order submission on ${row.label} paper`}
              </button>
              {connection.kill_switch && <p className="mt-1.5 text-[11px] text-muted">Release the kill switch before enabling trading.</p>}
            </>
          )}
        </div>

        <div className={cn("rounded-xl border p-4", connection.kill_switch ? "border-down/35 bg-down/[0.05]" : "border-line bg-surface-2/30")}>
          <div className="mb-2 flex items-center gap-2">
            <Ban size={14} className={connection.kill_switch ? "text-down" : "text-accent"} />
            <h3 className="text-[13px] font-medium text-ink">Kill switch</h3>
          </div>
          {connection.kill_switch ? (
            <>
              <p className="text-[12px] leading-relaxed text-muted">
                The kill switch is <span className="font-medium text-down">engaged</span>. Every order submission and permission change is blocked on the server. Existing broker orders are not cancelled automatically — use Cancel all open orders below or manage them at {row.label}.
              </p>
              <div className="mt-3">
                <ConfirmButton className="btn btn-sm" confirmLabel="Confirm: release kill switch" onConfirm={() => setKillSwitch(false)} disabled={busy !== null}>
                  Release kill switch
                </ConfirmButton>
              </div>
            </>
          ) : (
            <>
              <p className="text-[12px] leading-relaxed text-muted">
                Engage the kill switch to immediately block all new orders and revoke trading permission on this connection. Use it if anything looks wrong.
              </p>
              <div className="mt-3">
                <ConfirmButton className="btn btn-sm btn-danger" confirmLabel="Confirm: engage kill switch" onConfirm={() => setKillSwitch(true)} disabled={busy !== null}>
                  <Ban size={13} /> Engage kill switch
                </ConfirmButton>
              </div>
            </>
          )}
        </div>
      </div>
      {error && <InlineError message={error} className="mt-3" />}
    </>
  );
}

/* ── Order ticket ───────────────────────────────────────────────────── */
function OrderTicket({ row, connection, onSubmitted }: { row: BrokerRow; connection: BrokerConnection; onSubmitted: () => void }) {
  const toast = useToast();
  const orderTypes = Array.isArray(row.order_types) && row.order_types.length > 0 ? row.order_types : ["market", "limit"];
  const isEquity = assetClasses(row).includes("equity");
  const live = connection.environment === "live";

  const [symbol, setSymbol] = useState(isEquity ? "AAPL" : "BTC");
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [orderType, setOrderType] = useState(orderTypes[0]);
  const [quantity, setQuantity] = useState("");
  const [limitPrice, setLimitPrice] = useState("");
  const [stopPrice, setStopPrice] = useState("");
  const [tif, setTif] = useState<"day" | "gtc">(isEquity ? "day" : "gtc");
  const [preview, setPreview] = useState<LivePreview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SubmitResponse | null>(null);
  const [clientOrderId, setClientOrderId] = useState("");

  const needsLimit = orderType === "limit" || orderType === "stop_limit";
  const needsStop = orderType === "stop" || orderType === "stop_limit";
  const formKey = [symbol, side, orderType, quantity, limitPrice, stopPrice, tif].join("|");

  useEffect(() => {
    setPreview(null);
    setConfirmed(false);
    setError(null);
    setClientOrderId(genClientId());
  }, [formKey]);

  useEffect(() => {
    // Keep the idempotency key stable for the current form; create one on first mount.
    setClientOrderId((prev) => prev || genClientId());
  }, []);

  const localCheck = (): string | null => {
    if (!symbol.trim()) return isEquity ? "Choose an equity symbol from the catalog." : "Choose a crypto symbol.";
    if (!isEquity && !CRYPTO_SYMBOLS.includes(symbol.trim().toUpperCase())) return `Choose one of: ${CRYPTO_SYMBOLS.join(", ")}.`;
    if (quantity.trim() === "" || !Number.isFinite(Number(quantity)) || Number(quantity) <= 0) return "Enter a quantity greater than zero.";
    if (needsLimit && (limitPrice.trim() === "" || !Number.isFinite(Number(limitPrice)) || Number(limitPrice) <= 0)) return "This order type needs a limit price greater than zero.";
    if (needsStop && (stopPrice.trim() === "" || !Number.isFinite(Number(stopPrice)) || Number(stopPrice) <= 0)) return "This order type needs a stop price greater than zero.";
    return null;
  };

  const payload = () => ({
    symbol: symbol.trim().toUpperCase(),
    side,
    quantity: Number(quantity),
    order_type: orderType,
    limit_price: needsLimit ? Number(limitPrice) : null,
    stop_price: needsStop ? Number(stopPrice) : null,
    time_in_force: tif,
  });

  const runPreview = async () => {
    setError(null);
    const bad = localCheck();
    if (bad) {
      setPreview(null);
      setError(bad);
      return;
    }
    setPreviewing(true);
    try {
      const res = await api<LivePreview>(`/api/brokers/${row.name}/orders/preview`, { method: "POST", body: payload() });
      setPreview(res);
      setConfirmed(false);
    } catch (err: any) {
      setPreview(null);
      setError(err?.message || "The order could not be previewed.");
    } finally {
      setPreviewing(false);
    }
  };

  const submit = async () => {
    if (!preview || !preview.would_pass || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await api<SubmitResponse>(`/api/brokers/${row.name}/orders`, { method: "POST", body: { ...payload(), confirm: true, client_order_id: clientOrderId || genClientId() } });
      setResult(res);
      setPreview(null);
      setConfirmed(false);
      setQuantity("");
      setLimitPrice("");
      setStopPrice("");
      setClientOrderId(genClientId());
      toast.success(`${row.label} returned status: ${statusLabel(res.order.status)}.${res.warning ? " " + res.warning : ""}`);
      onSubmitted();
    } catch (err: any) {
      setError(err?.message || `${row.label} did not accept the order.`);
    } finally {
      setSubmitting(false);
    }
  };

  const q = preview?.estimate.quote;
  const fee = preview?.estimate.estimated_fee;
  const blockingFailures = preview ? preview.checks.filter((c) => c.blocking !== false && c.evaluated !== false && !c.passed) : [];

  return (
    <Card className={cn("p-5", live && "border-down/40")}>
      <div className="mb-4 flex items-start justify-between gap-2">
        <div>
          <p className="kicker mb-1">Real orders enabled</p>
          <h3 className="font-display text-[1.35rem] leading-tight text-ink">Broker order ticket</h3>
        </div>
        <Badge tone={live ? "down" : "warn"}>{live ? "LIVE — real money" : `${row.label} paper endpoint`}</Badge>
      </div>

      <Notice tone={live ? "down" : "warn"} className="mb-4" title={live ? `This ticket submits REAL orders to ${row.label} LIVE` : `This ticket submits orders to ${row.label}’s paper endpoint`}>
        {live
          ? `A submitted order is sent to ${row.label}’s live endpoint and can execute with real money. Avel Trading Pannel does not guarantee fills, prices or outcomes. Review every preview carefully.`
          : `Orders go to ${row.label}’s paper-trading endpoint (${row.label}’s simulator, not Avel Trading Pannel’s paper account). No real money is involved on that endpoint.`}
      </Notice>

      <div className="space-y-3.5">
        <Field label="Symbol" htmlFor={`${row.name}-symbol`} hint={contractSizeLabel(row)}>
          {isEquity ? (
            <>
              <SymbolPicker inputId={`${row.name}-symbol`} value={symbol} onChange={setSymbol} placeholder="Search equity symbol, e.g. AAPL" />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {QUICK_EQUITIES.map((s) => (
                  <button key={s} type="button" className={cn("chip py-0.5 text-[10.5px]", symbol.trim().toUpperCase() === s && "chip-active")} onClick={() => setSymbol(s)}>
                    {s}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <select id={`${row.name}-symbol`} className="select num" value={symbol} onChange={(e) => setSymbol(e.target.value)}>
              {CRYPTO_SYMBOLS.map((s) => (
                <option key={s} value={s}>{s} / USD</option>
              ))}
            </select>
          )}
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
            <label className="label" htmlFor={`${row.name}-ordertype`}>Order type</label>
            <select id={`${row.name}-ordertype`} className="select" value={orderType} onChange={(e) => setOrderType(e.target.value)}>
              {orderTypes.map((t) => (
                <option key={t} value={t}>{ORDER_TYPE_LABELS[t] || t}</option>
              ))}
            </select>
          </div>
        </div>

        <div className={cn("grid gap-3", needsLimit && needsStop ? "grid-cols-3" : "grid-cols-2")}>
          <Field label="Quantity" htmlFor={`${row.name}-qty`}>
            <input id={`${row.name}-qty`} type="number" inputMode="decimal" min={0} step="any" className="input num" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="e.g. 1" />
          </Field>
          {needsLimit && (
            <Field label="Limit price ($)" htmlFor={`${row.name}-limit`}>
              <input id={`${row.name}-limit`} type="number" inputMode="decimal" min={0} step="any" className="input num" value={limitPrice} onChange={(e) => setLimitPrice(e.target.value)} placeholder="e.g. 200.00" />
            </Field>
          )}
          {needsStop && (
            <Field label="Stop price ($)" htmlFor={`${row.name}-stop`}>
              <input id={`${row.name}-stop`} type="number" inputMode="decimal" min={0} step="any" className="input num" value={stopPrice} onChange={(e) => setStopPrice(e.target.value)} placeholder="Trigger price" />
            </Field>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Time in force" htmlFor={`${row.name}-tif`} hint={isEquity && !needsLimit ? "Alpaca market and stop orders are sent as day orders." : "Venue rules still apply, for example Coinbase market orders settle immediately (IOC)."}>
            <select id={`${row.name}-tif`} className="select" value={tif} onChange={(e) => setTif(e.target.value === "gtc" ? "gtc" : "day")}>
              <option value="day">Day</option>
              <option value="gtc">Good till cancelled (GTC)</option>
            </select>
          </Field>
          <Field label="Idempotency key" hint="Sent with the order. A retry with the same key returns the stored order instead of placing a second one.">
            <div className="input truncate font-mono text-[11px] text-muted" title={clientOrderId}>{clientOrderId || "—"}</div>
          </Field>
        </div>

        {error && <InlineError message={error} />}

        <button type="button" className="btn w-full" onClick={() => void runPreview()} disabled={previewing || submitting}>
          {previewing ? <Spinner size={13} /> : null}
          {previewing ? "Checking…" : "Preview order"}
        </button>

        {preview && (
          <div className={cn("rounded-xl border p-3.5", preview.would_pass ? "border-line bg-surface-2/30" : "border-down/35 bg-down/[0.04]")} aria-live="polite">
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[12.5px] font-medium text-ink">
                Preview · {preview.estimate.side.toUpperCase()} {preview.estimate.quantity} {preview.estimate.symbol} ({ORDER_TYPE_LABELS[preview.estimate.order_type] || preview.estimate.order_type})
              </p>
              <Badge tone={preview.would_pass ? "up" : "down"}>{preview.would_pass ? "Passes checks" : "Blocked"}</Badge>
            </div>

            {!preview.would_pass && preview.reason && <p className="mb-2.5 rounded-lg border border-down/30 bg-down/[0.06] px-2.5 py-2 text-[11.5px] leading-relaxed text-down">{preview.reason}</p>}

            <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[12px]">
              <dt className="text-muted">Reference price</dt>
              <dd className="num text-right text-ink">
                {preview.estimate.reference_price !== null ? fmtPrice(preview.estimate.reference_price) : "Unavailable"}
                {q && (
                  <>
                    {" "}
                    <DataBadge isDemo={q.is_demo} freshnessLabel={q.freshness_label || freshLabel(q.freshness, q.is_demo)} sourceLabel={q.source_label} className="ml-1 align-middle" />
                  </>
                )}
              </dd>
              <dt className="text-muted">Estimated notional</dt>
              <dd className="num text-right text-ink">{money(preview.estimate.estimated_notional)}</dd>
              {preview.estimate.limit_price !== null && (
                <>
                  <dt className="text-muted">Limit price</dt>
                  <dd className="num text-right text-ink">{fmtPrice(preview.estimate.limit_price)}</dd>
                </>
              )}
              {preview.estimate.stop_price !== null && (
                <>
                  <dt className="text-muted">Stop price</dt>
                  <dd className="num text-right text-ink">{fmtPrice(preview.estimate.stop_price)}</dd>
                </>
              )}
              <dt className="text-muted">Environment</dt>
              <dd className="text-right font-medium text-ink">{preview.live_money ? "LIVE — real money" : preview.environment === "paper" ? `${row.label} paper endpoint` : "—"}</dd>
              {typeof preview.day_pnl === "number" && (
                <>
                  <dt className="text-muted">Today&apos;s account change</dt>
                  <dd className={cn("num text-right font-medium", preview.day_pnl > 0 ? "up" : preview.day_pnl < 0 ? "down" : "text-ink")}>{signedMoney(preview.day_pnl)}</dd>
                </>
              )}
            </dl>

            {q?.source_label && (
              <p className="mt-1.5 text-[10.5px] leading-snug text-muted">
                Reference quote: {q.source_label}
                {q.is_demo ? " — demo data, not live market prices. The notional estimate is approximate only." : " — may be delayed. Final fill price is set by the broker and the market."}
              </p>
            )}

            {fee && (
              <p className="mt-2 rounded-lg border border-line/70 bg-surface/50 px-2.5 py-2 text-[11px] leading-snug text-muted">
                <span className="font-medium text-ink">Estimated fee:</span>{" "}
                {fee.amount !== null && fee.amount !== undefined ? `${money(fee.amount)} ${fee.currency}` : "set by the venue"}
                {fee.indicative ? " (indicative)" : ""}. {fee.note}
              </p>
            )}

            {preview.warnings.length > 0 && (
              <ul className="mt-2.5 space-y-1 border-t border-line/70 pt-2.5 text-[11.5px] leading-snug text-muted">
                {preview.warnings.map((w, i) => (
                  <li key={i} className="flex items-start gap-1.5">
                    <AlertTriangle size={12} className="mt-0.5 shrink-0 text-warn" />
                    <span>{w}</span>
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-3 border-t border-line/70 pt-2.5">
              <p className="kicker mb-2">Server-side checks</p>
              <ul className="space-y-1.5">
                {preview.checks.map((c) => {
                  const evaluated = c.evaluated !== false;
                  const blocking = c.blocking !== false;
                  return (
                    <li key={c.name} className="flex items-start gap-2 text-[12px] leading-snug">
                      {!evaluated ? (
                        <Info size={14} className="mt-0.5 shrink-0 text-muted" />
                      ) : c.passed ? (
                        <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-up" />
                      ) : blocking ? (
                        <XCircle size={14} className="mt-0.5 shrink-0 text-down" />
                      ) : (
                        <AlertTriangle size={14} className="mt-0.5 shrink-0 text-warn" />
                      )}
                      <span className={cn("min-w-0", evaluated && c.passed ? "text-muted" : "text-ink")}>
                        <span className="mr-1.5 font-mono text-[10px] text-muted/80">{c.name}</span>
                        {c.detail}
                        {!evaluated && <span className="ml-1 text-[10.5px] text-muted">(not evaluated)</span>}
                        {evaluated && !c.passed && !blocking && <span className="ml-1 text-[10.5px] text-warn">(notice only)</span>}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {blockingFailures.length > 0 && <p className="mt-2 text-[11px] text-muted">{blockingFailures.length} blocking check{blockingFailures.length === 1 ? "" : "s"} must pass before an order can be submitted.</p>}
            </div>

            {preview.would_pass && (
              <>
                <label className={cn("mt-3 flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-[12px] leading-relaxed", live ? "border-down/35 bg-down/[0.05] text-ink" : "border-line bg-surface/60 text-ink")}>
                  <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[rgb(var(--accent))]" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                  <span>
                    {live ? (
                      <>I understand this submits a <strong>REAL order with real money</strong> to {row.label}’s LIVE endpoint for {preview.estimate.quantity} {preview.estimate.symbol} ({preview.estimate.side}), and I confirm it.</>
                    ) : (
                      <>I confirm this order to {row.label}’s paper endpoint for {preview.estimate.quantity} {preview.estimate.symbol} ({preview.estimate.side}).</>
                    )}
                  </span>
                </label>
                <button type="button" className={cn("btn mt-2.5 w-full", live ? "btn-danger" : "btn-primary")} onClick={() => void submit()} disabled={submitting || !confirmed}>
                  {submitting ? <Spinner size={13} /> : <Radio size={14} />}
                  {submitting ? `Sending to ${row.label}…` : live ? `Submit REAL order to ${row.label} LIVE` : `Submit order to ${row.label} paper`}
                </button>
              </>
            )}
            <p className="mt-2 text-[10.5px] leading-snug text-muted">{preview.note}</p>
          </div>
        )}

        {result && (
          <div className={cn("rounded-xl border px-3.5 py-3", result.environment === "live" ? "border-warn/40 bg-warn/[0.06]" : "border-up/30 bg-up/[0.05]")} role="status">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[12.5px] font-medium text-ink">Broker response received</p>
              <Badge tone={statusTone(result.order.status)}>{statusLabel(result.order.status)}</Badge>
            </div>
            {result.idempotent_replay && <p className="mt-1 text-[11px] leading-snug text-muted">Idempotent replay: this client_order_id was already sent. The stored order was returned and no new order was placed.</p>}
            <p className="mt-1 text-[12px] leading-relaxed text-muted">{result.warning}</p>
            <p className="mt-1 text-[10.5px] leading-snug text-muted">
              Order ID: <span className="num">{result.order.id || "—"}</span> · {result.order.symbol} · {result.order.side} {fmtQty(result.order.quantity)} · {ORDER_TYPE_LABELS[result.order.type || ""] || result.order.type || "order"}
              {result.order.limit_price !== null && result.order.limit_price !== undefined ? ` @ limit ${fmtPrice(result.order.limit_price)}` : ""}
              {result.order.stop_price !== null && result.order.stop_price !== undefined ? ` @ stop ${fmtPrice(result.order.stop_price)}` : ""}
              {result.order.raw_status ? ` · venue status: ${result.order.raw_status}` : ""}
            </p>
            <p className="mt-1 text-[10.5px] leading-snug text-muted">Avel only reports what the broker returned. A {statusLabel(result.order.status).toLowerCase()} order is not a fill unless the status says filled — refresh the orders list to follow it.</p>
            {result.environment === "live" && (
              <p className="mt-1.5 flex items-start gap-1.5 text-[11px] leading-snug text-down">
                <ShieldAlert size={12} className="mt-0.5 shrink-0" /> This is a real order. Check your positions and open orders at {row.label}.
              </p>
            )}
          </div>
        )}

        <p className="text-[11px] leading-snug text-muted">
          Every broker action is recorded in your audit log. Avel Trading Pannel does not guarantee execution and does not manage positions for you.
        </p>
      </div>
    </Card>
  );
}

/* ── Locked ticket ──────────────────────────────────────────────────── */
function LockedTicket({ row, connection }: { row: BrokerRow; connection: BrokerConnection }) {
  const canPerm = connection.trading_enabled && !connection.read_only;
  return (
    <Card className="p-5">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <p className="kicker mb-1">Order ticket</p>
          <h3 className="font-display text-[1.35rem] leading-tight text-ink">Ordering is locked</h3>
        </div>
        <Badge tone="neutral">Read-only</Badge>
      </div>
      <p className="mb-3 text-[12.5px] leading-relaxed text-muted">The order ticket stays locked until every safety condition is met. This is deliberate.</p>
      <ul className="space-y-2">
        <li className="flex items-center gap-2 text-[12.5px]"><CheckCircle2 size={14} className="shrink-0 text-up" /> Connected to {row.label}</li>
        <li className="flex items-center gap-2 text-[12.5px]">
          {canPerm ? <CheckCircle2 size={14} className="shrink-0 text-up" /> : <Lock size={14} className="shrink-0 text-muted" />}
          <span className={canPerm ? "text-ink" : "text-muted"}>{canPerm ? "Trading permission enabled" : "Trading permission is off — type the confirmation phrase in the permissions panel"}</span>
        </li>
        <li className="flex items-center gap-2 text-[12.5px]">
          {connection.kill_switch ? <Lock size={14} className="shrink-0 text-down" /> : <CheckCircle2 size={14} className="shrink-0 text-up" />}
          <span className={connection.kill_switch ? "text-muted" : "text-ink"}>{connection.kill_switch ? "Kill switch is engaged — release it to continue" : "Kill switch is not engaged"}</span>
        </li>
      </ul>
      <p className="mt-3.5 text-[11px] leading-snug text-muted">
        Viewing your account and orders is always available while connected. Submitting an order needs all three conditions, plus a preview that passes the server-side checks and your explicit confirmation for each order.
      </p>
      <Link href="/paper" className="btn btn-sm mt-3 w-full">Practice in Paper Trading instead</Link>
    </Card>
  );
}

/* ── Modify order modal ─────────────────────────────────────────────── */
function ModifyOrderModal({ row, order, onClose, onDone }: { row: BrokerRow; order: BrokerOrderRec | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const live = order?.environment === "live";
  const type = (order?.type || "").toLowerCase();
  const [quantity, setQuantity] = useState("");
  const [limitPrice, setLimitPrice] = useState("");
  const [stopPrice, setStopPrice] = useState("");
  const [tif, setTif] = useState<"day" | "gtc">("day");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!order) return;
    setQuantity(order.quantity !== null && order.quantity !== undefined ? String(order.quantity) : "");
    setLimitPrice(order.limit_price !== null && order.limit_price !== undefined ? String(order.limit_price) : "");
    setStopPrice(order.stop_price !== null && order.stop_price !== undefined ? String(order.stop_price) : "");
    setTif((order.time_in_force || "day").toLowerCase() === "gtc" ? "gtc" : "day");
    setConfirm(false);
    setError(null);
  }, [order]);

  if (!order) return null;
  const needsLimit = type === "limit" || type === "stop_limit";
  const needsStop = type === "stop" || type === "stop_limit";

  const submit = async () => {
    if (!order.id) return;
    setError(null);
    const qty = Number(quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      setError("Quantity must be greater than zero.");
      return;
    }
    if (needsLimit && (!Number.isFinite(Number(limitPrice)) || Number(limitPrice) <= 0)) {
      setError("Limit price must be greater than zero.");
      return;
    }
    if (needsStop && (!Number.isFinite(Number(stopPrice)) || Number(stopPrice) <= 0)) {
      setError("Stop price must be greater than zero.");
      return;
    }
    if (!confirm) {
      setError("Tick the confirmation box to send the modification.");
      return;
    }
    const body: Record<string, any> = { quantity: qty, time_in_force: tif, confirm: true };
    if (needsLimit) body.limit_price = Number(limitPrice);
    if (needsStop) body.stop_price = Number(stopPrice);
    setBusy(true);
    try {
      const res = await api<{ order: BrokerOrderRec }>(`/api/brokers/${row.name}/orders/${encodeURIComponent(order.id)}`, { method: "PATCH", body });
      toast.success(`${row.label} accepted the modification. New status: ${statusLabel(res.order?.status)}.`);
      onDone();
      onClose();
    } catch (err: any) {
      setError(err?.message || `${row.label} rejected the modification.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={order !== null}
      onClose={onClose}
      title={`Modify ${order.symbol} order`}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className={cn("btn", live ? "btn-danger" : "btn-primary")} onClick={() => void submit()} disabled={busy || !confirm}>
            {busy ? <Spinner size={12} /> : null}
            {busy ? "Sending…" : live ? "Send REAL modification" : "Send modification"}
          </button>
        </>
      }
    >
      <div className="space-y-3.5">
        <Notice tone={live ? "down" : "warn"} title={`Order ${order.id || ""}`}>
          A modification replaces the open order at {row.label}. A partially filled order keeps its filled quantity; the remaining quantity is modified. {live ? "This acts on a real-money order." : "This acts on an Alpaca paper order."}
        </Notice>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Quantity" htmlFor="mod-qty">
            <input id="mod-qty" type="number" inputMode="decimal" min={0} step="any" className="input num" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </Field>
          <Field label="Time in force" htmlFor="mod-tif">
            <select id="mod-tif" className="select" value={tif} onChange={(e) => setTif(e.target.value === "gtc" ? "gtc" : "day")}>
              <option value="day">Day</option>
              <option value="gtc">Good till cancelled (GTC)</option>
            </select>
          </Field>
          {needsLimit && (
            <Field label="Limit price ($)" htmlFor="mod-limit">
              <input id="mod-limit" type="number" inputMode="decimal" min={0} step="any" className="input num" value={limitPrice} onChange={(e) => setLimitPrice(e.target.value)} />
            </Field>
          )}
          {needsStop && (
            <Field label="Stop price ($)" htmlFor="mod-stop">
              <input id="mod-stop" type="number" inputMode="decimal" min={0} step="any" className="input num" value={stopPrice} onChange={(e) => setStopPrice(e.target.value)} />
            </Field>
          )}
        </div>
        {error && <InlineError message={error} />}
        <label className={cn("flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-[12px] leading-relaxed text-ink", live ? "border-down/35 bg-down/[0.05]" : "border-line bg-surface/60")}>
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[rgb(var(--accent))]" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
          <span>I confirm this modification to the {live ? "LIVE (real money)" : "paper"} order at {row.label}.</span>
        </label>
      </div>
    </Modal>
  );
}

/* ── Orders table ───────────────────────────────────────────────────── */
function OrdersCard({
  row,
  data,
  loading,
  error,
  onRefresh,
  onChanged,
}: {
  row: BrokerRow;
  data: OrdersResponse | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [modifyOrder, setModifyOrder] = useState<BrokerOrderRec | null>(null);
  const orders = data?.orders || [];

  const cancelOrder = async (orderId: string) => {
    setActionError(null);
    setCancellingId(orderId);
    try {
      await api(`/api/brokers/${row.name}/orders/${encodeURIComponent(orderId)}/cancel`, { method: "POST" });
      toast.success(`Cancel request sent to ${row.label}. An order can still fill before the cancel is processed.`);
      onChanged();
    } catch (err: any) {
      setActionError(err?.message || `${row.label} could not cancel the order.`);
      toast.error(err?.message || `${row.label} could not cancel the order.`);
    } finally {
      setCancellingId(null);
    }
  };

  return (
    <Card className="p-5">
      <SectionHeading
        kicker="Broker data"
        title={`${row.label} orders`}
        description={orders.length === 0 ? `No orders returned by ${row.label} for this account.` : `${orders.length} order${orders.length === 1 ? "" : "s"} from ${row.label} (most recent first, up to 50). These are real broker records, not Avel Trading Pannel simulations.`}
        action={
          <button type="button" className="btn btn-sm" onClick={onRefresh} disabled={loading}>
            {loading ? <Spinner size={12} /> : <RefreshCw size={12} />} Refresh
          </button>
        }
      />
      {loading && !data ? (
        <LoadingBlock label={`Loading ${row.label} orders`} className="py-8" />
      ) : error && !data ? (
        <ErrorState message={error} onRetry={onRefresh} className="py-6" />
      ) : orders.length === 0 ? (
        <EmptyState icon={<Radio size={22} />} title={`No orders at ${row.label}`} message="Orders you submit through this connection — or place directly at the broker — appear here. Avel Trading Pannel does not create orders on its own." />
      ) : (
        <TableWrap>
          <table className="table-base min-w-[880px]">
            <thead>
              <tr>
                <th>Submitted</th>
                <th>Symbol</th>
                <th>Side</th>
                <th>Type</th>
                <th className="text-right">Qty</th>
                <th className="text-right">Filled</th>
                <th className="text-right">Avg fill</th>
                <th className="text-right">Limit / Stop</th>
                <th>Status</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o, idx) => {
                const id = o.id || `order-${idx}`;
                const status = (o.status || "unknown").toLowerCase();
                const cancelable = Boolean(o.id && CANCELABLE.has(status));
                const replaceable = Boolean(o.id && row.supports_replace && REPLACEABLE.has(status));
                return (
                  <tr key={id}>
                    <td className="whitespace-nowrap text-[11.5px] text-muted" title={o.submitted_at ? fmtDate(o.submitted_at, { withTime: true }) : undefined}>
                      {o.submitted_at ? relativeTime(o.submitted_at) : "—"}
                    </td>
                    <td className="num font-medium">{o.symbol || "—"}</td>
                    <td>
                      <Badge tone={o.side === "buy" ? "accent" : "neutral"} className="capitalize">{o.side || "—"}</Badge>
                    </td>
                    <td className="capitalize text-[12px] text-muted">{ORDER_TYPE_LABELS[o.type || ""] || o.type || "—"}</td>
                    <td className="num text-right">{fmtQty(o.quantity)}</td>
                    <td className="num text-right">{fmtQty(o.filled_qty ?? 0)}</td>
                    <td className="num text-right">{o.filled_avg_price !== null && o.filled_avg_price !== undefined ? fmtPrice(o.filled_avg_price) : "—"}</td>
                    <td className="num text-right text-[12px]">
                      {o.limit_price !== null && o.limit_price !== undefined ? fmtPrice(o.limit_price) : "—"}
                      {o.stop_price !== null && o.stop_price !== undefined ? <span className="block text-[10.5px] text-muted">stop {fmtPrice(o.stop_price)}</span> : null}
                    </td>
                    <td>
                      <Badge tone={statusTone(status)} title={o.raw_status ? `Venue status: ${o.raw_status}` : undefined}>{statusLabel(status)}</Badge>
                      {o.time_in_force && <span className="mt-1 block text-[10px] uppercase tracking-wide text-muted">{o.time_in_force}</span>}
                    </td>
                    <td className="text-right">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {replaceable && (
                          <button type="button" className="btn btn-sm" onClick={() => setModifyOrder(o)} title="Modify this open order at the broker">
                            Modify
                          </button>
                        )}
                        {cancelable && o.id ? (
                          <ConfirmButton className="btn btn-sm" confirmLabel="Confirm cancel" disabled={cancellingId === o.id} onConfirm={() => cancelOrder(o.id as string)} title={`Request cancellation at ${row.label}`}>
                            {cancellingId === o.id ? <Spinner size={12} /> : null} Cancel
                          </ConfirmButton>
                        ) : !replaceable ? (
                          <span className="text-[11px] text-muted/70">—</span>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      )}
      {actionError && <InlineError message={actionError} className="mt-3" />}
      {orders.some((o) => o.id && CANCELABLE.has((o.status || "").toLowerCase())) && (
        <p className="mt-2.5 text-[11px] leading-snug text-muted">
          Cancellations are requests to {row.label}. An order can still fill before the cancel is processed.
          {!row.supports_replace && ` ${row.label} does not support order replacement through its API — cancel the order and place a new one.`}
        </p>
      )}
      <ModifyOrderModal row={row} order={modifyOrder} onClose={() => setModifyOrder(null)} onDone={onChanged} />
    </Card>
  );
}

/* ── Order log card ─────────────────────────────────────────────────── */
function OrderLogCard({ data, loading, error, onRefresh }: { data: OrderLogResponse | null; loading: boolean; error: string | null; onRefresh: () => void }) {
  const rows = data?.orders || [];
  return (
    <details className="card p-5">
      <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2">
        <span>
          <span className="kicker block">Avel order log</span>
          <span className="mt-1 block font-display text-[1.15rem] leading-tight text-ink">Local order attempts &amp; reconciliation</span>
        </span>
        <span className="flex items-center gap-2">
          <Badge tone="neutral">{rows.length} record{rows.length === 1 ? "" : "s"}</Badge>
          <button type="button" className="btn btn-sm" onClick={(e) => { e.preventDefault(); onRefresh(); }} disabled={loading}>
            {loading ? <Spinner size={12} /> : <RefreshCw size={12} />} Refresh
          </button>
        </span>
      </summary>
      <p className="mt-3 text-[11.5px] leading-relaxed text-muted">
        Every order attempt that reached the submission step, with its idempotency key, the broker order ID and the last status returned. Rejected attempts include the broker error.
      </p>
      <div className="mt-3">
        {loading && !data ? (
          <LoadingBlock label="Loading order log" className="py-6" />
        ) : error && !data ? (
          <ErrorState message={error} onRetry={onRefresh} className="py-4" />
        ) : rows.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line px-4 py-5 text-center text-[12px] text-muted">No order attempts recorded yet for this broker.</p>
        ) : (
          <TableWrap>
            <table className="table-base min-w-[760px]">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Symbol</th>
                  <th>Side / type</th>
                  <th className="text-right">Qty</th>
                  <th>Status</th>
                  <th>Broker order ID</th>
                  <th>Note</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap text-[11.5px] text-muted" title={r.created_at ? fmtDate(r.created_at, { withTime: true }) : undefined}>{r.created_at ? relativeTime(r.created_at) : "—"}</td>
                    <td className="num font-medium">{r.symbol}</td>
                    <td className="text-[12px] capitalize text-muted">{r.side} · {ORDER_TYPE_LABELS[r.order_type] || r.order_type}</td>
                    <td className="num text-right">{fmtQty(r.quantity)}</td>
                    <td>
                      <Badge tone={statusTone(r.status)}>{statusLabel(r.status)}</Badge>
                      {r.raw_status && <span className="mt-1 block text-[10px] text-muted">venue: {r.raw_status}</span>}
                    </td>
                    <td className="num max-w-[150px] truncate text-[11px] text-muted" title={r.broker_order_id || undefined}>{r.broker_order_id || "—"}</td>
                    <td className="max-w-[220px] text-[11px] leading-snug text-muted">
                      {r.error ? <span className="text-down">{r.error}</span> : r.filled_qty ? `filled ${fmtQty(r.filled_qty)}${r.filled_avg_price != null ? ` @ ${fmtPrice(r.filled_avg_price)}` : ""}` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </div>
    </details>
  );
}

/* ── Connected workspace ────────────────────────────────────────────── */
function BrokerWorkspace({ row, onConnectionChanged }: { row: BrokerRow; onConnectionChanged: () => void }) {
  const toast = useToast();
  const connection = row.connection as BrokerConnection;
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accountState = useApi<AccountResponse>(`/api/brokers/${row.name}/account`, [row.name, refresh], { refreshMs: 60000 });
  const ordersState = useApi<OrdersResponse>(`/api/brokers/${row.name}/orders`, [row.name, refresh], { refreshMs: 45000 });
  const logState = useApi<OrderLogResponse>(`/api/brokers/${row.name}/order-log`, [row.name, refresh], { refreshMs: 60000 });

  const bump = useCallback(() => setRefresh((r) => r + 1), []);
  const live = connection.environment === "live";
  const canTrade = canTradeWith(connection);
  const accountData = accountState.data && accountState.data.connection ? accountState.data : null;
  const account = accountData?.account || null;
  const positions = accountData?.positions || [];
  const balances = account?.balances && typeof account.balances === "object" ? Object.entries(account.balances).filter(([, q]) => Number(q) > 0) : [];

  const disconnect = async () => {
    setError(null);
    setBusy(true);
    try {
      await api(`/api/brokers/${row.name}`, { method: "DELETE" });
      toast.success(`${row.label} disconnected and stored credentials deleted.`);
      onConnectionChanged();
    } catch (err: any) {
      setError(err?.message || `Could not disconnect ${row.label}.`);
      toast.error(err?.message || `Could not disconnect ${row.label}.`);
    } finally {
      setBusy(false);
    }
  };

  const cancelAll = async () => {
    setError(null);
    try {
      const res = await api<{ cancelled?: number; note?: string }>(`/api/brokers/${row.name}/orders/cancel-all`, { method: "POST" });
      toast.success(`Cancel-all sent to ${row.label}${typeof res.cancelled === "number" ? ` (${res.cancelled} order${res.cancelled === 1 ? "" : "s"})` : ""}. ${res.note || ""}`);
      bump();
    } catch (err: any) {
      setError(err?.message || `Could not send cancel-all to ${row.label}.`);
      toast.error(err?.message || `Could not send cancel-all to ${row.label}.`);
    }
  };

  const openOrderCount = (ordersState.data?.orders || []).filter((o) => CANCELABLE.has((o.status || "").toLowerCase())).length;

  return (
    <div className="space-y-6">
      {/* Broker header + access */}
      <Card className={cn("p-5", live && "border-down/35")}>
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="mb-1.5 flex flex-wrap items-center gap-2">
              <p className="kicker mb-0">Broker adapter</p>
              <Badge tone="up">Connected</Badge>
              <Badge tone={live ? "down" : "warn"}>{envLabel(connection.environment)}</Badge>
              {connection.trading_enabled && !connection.read_only ? <Badge tone="down">Order submission enabled</Badge> : <Badge tone="neutral">Read-only</Badge>}
              {connection.kill_switch && <Badge tone="down">Kill switch engaged</Badge>}
            </div>
            <h2 className="font-display text-[1.7rem] leading-tight text-ink">{row.label}</h2>
            <p className="mt-1.5 max-w-2xl text-[12.5px] leading-relaxed text-muted">{row.note}</p>
            <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-muted">
              <span>Connected {connection.last_connected_at ? fmtDate(connection.last_connected_at, { withTime: true }) : "—"}</span>
              {connection.last_status && <span>· Broker status: {connection.last_status}</span>}
              {connection.created_at && <span>· Linked {fmtDate(connection.created_at)}</span>}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-sm" onClick={bump} disabled={accountState.loading || ordersState.loading}>
              {accountState.loading || ordersState.loading ? <Spinner size={12} /> : <RefreshCw size={13} />} Refresh
            </button>
            {row.docs_url && (
              <a href={row.docs_url} target="_blank" rel="noreferrer noopener" className="btn btn-sm">
                API docs <ExternalLink size={12} />
              </a>
            )}
            <ConfirmButton className="btn btn-sm btn-danger" confirmLabel="Confirm disconnect" onConfirm={disconnect} disabled={busy} title="Disconnect and delete the encrypted credentials">
              <Unplug size={13} /> Disconnect
            </ConfirmButton>
          </div>
        </div>

        <div className="mt-4">
          <AccessPanels row={row} connection={connection} onChanged={onConnectionChanged} />
        </div>
        {error && <InlineError message={error} className="mt-3" />}
      </Card>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,400px)]">
        <div className="min-w-0 space-y-6">
          {/* Account */}
          <Card className="p-5">
            <SectionHeading
              kicker="Broker data"
              title={`${row.label} account`}
              description={account ? `Live figures from ${row.label} (${live ? "live endpoint" : account.environment === "paper" ? "paper endpoint" : "environment unknown"}) · status ${account.status || "unknown"}${accountData?.as_of ? ` · read ${relativeTime(accountData.as_of)}` : ""}.` : `Account details from ${row.label}.`}
              action={
                <button type="button" className="btn btn-sm" onClick={() => accountState.refetch()} disabled={accountState.loading}>
                  {accountState.loading ? <Spinner size={12} /> : <RefreshCw size={12} />} Refresh
                </button>
              }
            />
            {accountState.loading && !accountState.data ? (
              <LoadingBlock label={`Loading ${row.label} account`} className="py-8" />
            ) : accountState.error && !accountState.data ? (
              <ErrorState message={accountState.error} onRetry={() => accountState.refetch()} className="py-6" />
            ) : account ? (
              <>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="card-quiet p-3.5"><Stat label="Equity" value={money(account.equity)} sub={account.last_equity !== null && account.last_equity !== undefined ? `Last equity ${money(account.last_equity)}` : `Currency ${account.currency || "—"}`} /></div>
                  <div className="card-quiet p-3.5"><Stat label="Cash" value={money(account.cash)} sub={`Currency ${account.currency || "—"}`} /></div>
                  <div className="card-quiet p-3.5"><Stat label="Buying power" value={money(account.buying_power)} sub={account.multiplier ? `Multiplier ${account.multiplier}` : `Currency ${account.currency || "—"}`} /></div>
                  <div className="card-quiet p-3.5"><Stat label="Portfolio value" value={money(account.portfolio_value)} sub={account.long_market_value !== null && account.long_market_value !== undefined ? `Long ${money(account.long_market_value)}${account.short_market_value ? ` · Short ${money(account.short_market_value)}` : ""}` : `${positions.length} position${positions.length === 1 ? "" : "s"}`} /></div>
                </div>

                {typeof accountData?.day_pnl === "number" && (
                  <p className="mt-3 flex flex-wrap items-center gap-2 text-[12px] text-muted">
                    <span className="font-medium text-ink">Today&apos;s account change:</span>
                    <span className={cn("num font-medium", accountData.day_pnl > 0 ? "up" : accountData.day_pnl < 0 ? "down" : "text-ink")}>{signedMoney(accountData.day_pnl)}</span>
                    {accountData.day_start_equity !== null && accountData.day_start_equity !== undefined && <span>from a start-of-day equity of {money(accountData.day_start_equity)} (tracked by Avel from the first account snapshot of the day).</span>}
                  </p>
                )}

                <dl className="mt-3 grid gap-x-6 gap-y-1.5 text-[12px] sm:grid-cols-2">
                  {account.account_number ? <div className="flex justify-between gap-3 border-b border-line/60 py-1.5"><dt className="text-muted">Account number</dt><dd className="num text-ink">{account.account_number}</dd></div> : null}
                  <div className="flex justify-between gap-3 border-b border-line/60 py-1.5"><dt className="text-muted">Status</dt><dd className="flex items-center gap-1.5 text-ink"><span className={cn("h-1.5 w-1.5 rounded-full", /active|connected/i.test(account.status || "") ? "bg-up" : "bg-warn")} />{account.status || "—"}</dd></div>
                  {typeof account.trading_blocked === "boolean" && <div className="flex justify-between gap-3 border-b border-line/60 py-1.5"><dt className="text-muted">Trading blocked</dt><dd className={account.trading_blocked ? "text-down" : "text-ink"}>{account.trading_blocked ? "Yes — broker is blocking trading" : "No"}</dd></div>}
                  {typeof account.account_blocked === "boolean" && <div className="flex justify-between gap-3 border-b border-line/60 py-1.5"><dt className="text-muted">Account blocked</dt><dd className={account.account_blocked ? "text-down" : "text-ink"}>{account.account_blocked ? "Yes — broker account is blocked" : "No"}</dd></div>}
                  {typeof account.shorting_enabled === "boolean" && <div className="flex justify-between gap-3 border-b border-line/60 py-1.5"><dt className="text-muted">Shorting enabled at broker</dt><dd className="text-ink">{account.shorting_enabled ? "Yes" : "No"}</dd></div>}
                  {typeof account.pattern_day_trader === "boolean" && <div className="flex justify-between gap-3 border-b border-line/60 py-1.5"><dt className="text-muted">Pattern day trader</dt><dd className="text-ink">{account.pattern_day_trader ? "Yes" : "No"}{typeof account.daytrade_count === "number" ? ` · ${account.daytrade_count} day trades` : ""}</dd></div>}
                </dl>

                {balances.length > 0 && (
                  <div className="mt-3 rounded-xl border border-line bg-surface-2/25 p-3.5">
                    <p className="kicker mb-2">Asset balances from {row.label}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {balances.slice(0, 16).map(([asset, qty]) => (
                        <span key={asset} className="chip"><span className="num font-medium text-ink">{fmtQty(qty)}</span> {asset}</span>
                      ))}
                    </div>
                    {account.cash_by_currency && Object.keys(account.cash_by_currency).length > 0 && (
                      <p className="mt-2 text-[11px] leading-snug text-muted">
                        Cash by currency: {Object.entries(account.cash_by_currency).filter(([, v]) => Number(v) > 0).map(([k, v]) => `${fmtQty(v)} ${k}`).join(" · ") || "none"}. Only USD cash is included in USD totals; no FX conversion is applied.
                      </p>
                    )}
                  </div>
                )}

                {(accountData?.valuation_notes?.length || accountData?.unpriced_assets?.length) ? (
                  <div className="mt-3 space-y-1.5">
                    {(accountData?.valuation_notes || []).map((n, i) => (
                      <p key={i} className="flex items-start gap-1.5 text-[11.5px] leading-snug text-muted"><Info size={12} className="mt-0.5 shrink-0" /><span>{n}</span></p>
                    ))}
                    {(accountData?.unpriced_assets || []).length > 0 && (
                      <p className="text-[11.5px] text-warn">No price feed available for: {(accountData?.unpriced_assets || []).join(", ")}. These assets are excluded from the equity total.</p>
                    )}
                  </div>
                ) : null}

                <p className="mt-2.5 text-[11px] leading-snug text-muted">These figures come directly from {row.label} for the connected environment, with crypto balances valued through Avel Trading Pannel’s market-data layer where the broker reports only balances. Avel Trading Pannel displays them; it does not manage or verify your account standing.</p>
              </>
            ) : null}
          </Card>

          {/* Positions */}
          <Card className="p-5">
            <SectionHeading
              kicker="Broker data"
              title="Positions"
              description={positions.length === 0 ? `No open positions${row.instrument_classes?.includes("crypto") ? " or non-zero asset balances" : ""} reported by ${row.label}.` : `${positions.length} open position${positions.length === 1 ? "" : "s"} or asset balance${positions.length === 1 ? "" : "s"} from ${row.label}.`}
            />
            {accountState.loading && !accountState.data ? (
              <LoadingBlock label="Loading positions" className="py-6" />
            ) : accountState.error && !accountState.data ? (
              <ErrorState message={accountState.error} onRetry={() => accountState.refetch()} className="py-4" />
            ) : positions.length === 0 ? (
              <p className="rounded-lg border border-dashed border-line px-4 py-5 text-center text-[12px] text-muted">Positions appear here after the broker reports a fill.</p>
            ) : (
              <TableWrap>
                <table className="table-base min-w-[640px]">
                  <thead>
                    <tr>
                      <th>Symbol</th>
                      <th>Side</th>
                      <th className="text-right">Quantity</th>
                      <th className="text-right">Avg price</th>
                      <th className="text-right">Market value</th>
                      <th className="text-right">Unrealised P&amp;L</th>
                      <th>Price source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {positions.map((p) => (
                      <tr key={p.symbol}>
                        <td className="num font-medium">{p.symbol}</td>
                        <td><Badge tone={p.side === "short" ? "down" : "accent"} className="capitalize">{p.side || "long"}</Badge></td>
                        <td className="num text-right">{fmtQty(p.quantity)}</td>
                        <td className="num text-right">{p.avg_price !== null && p.avg_price !== undefined ? fmtPrice(p.avg_price) : "—"}</td>
                        <td className="num text-right">{p.market_value !== null && p.market_value !== undefined ? money(p.market_value) : "Unpriced"}</td>
                        <td className={cn("num text-right", p.unrealized_pnl != null ? (p.unrealized_pnl > 0 ? "up" : p.unrealized_pnl < 0 ? "down" : "text-muted") : "text-muted")}>
                          {p.unrealized_pnl !== null && p.unrealized_pnl !== undefined ? signedMoney(p.unrealized_pnl) : "—"}
                        </td>
                        <td className="text-[11px] leading-snug text-muted">
                          {p.price_source || "Broker account"}
                          {p.price_is_demo ? <DataBadge isDemo sourceLabel={p.price_source || "Market data"} className="ml-1 align-middle" /> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
          </Card>

          {/* Orders */}
          <OrdersCard row={row} data={ordersState.data} loading={ordersState.loading} error={ordersState.error} onRefresh={() => ordersState.refetch()} onChanged={bump} />

          {/* Order log */}
          <OrderLogCard data={logState.data} loading={logState.loading} error={logState.error} onRefresh={() => logState.refetch()} />
        </div>

        {/* Ordering column */}
        <div className="min-w-0 space-y-4 xl:sticky xl:top-[76px]">
          {canTrade ? <OrderTicket row={row} connection={connection} onSubmitted={bump} /> : <LockedTicket row={row} connection={connection} />}

          {row.supports_cancel_all && (
            <Card className="p-5">
              <div className="mb-2 flex items-center gap-2">
                <ShieldAlert size={15} className="text-down" />
                <h3 className="font-display text-[1.15rem] leading-tight text-ink">Emergency: cancel all open orders</h3>
              </div>
              <p className="text-[12px] leading-relaxed text-muted">
                Sends a cancel-all request to {row.label} for every open order on this account ({openOrderCount} open right now). Works even while the kill switch is engaged, because blocking new orders and clearing existing ones are separate safety actions.
              </p>
              <div className="mt-3">
                <ConfirmButton className="btn btn-sm btn-danger w-full" confirmLabel={`Confirm: cancel all at ${row.label}`} onConfirm={cancelAll}>
                  <Ban size={13} /> Cancel all open orders
                </ConfirmButton>
              </div>
              <p className="mt-2 text-[10.5px] leading-snug text-muted">A cancel-all is a request. An order can still fill before {row.label} processes it — check the orders list after refreshing.</p>
            </Card>
          )}

          <Card className="p-5">
            <h3 className="mb-2 font-display text-[1.2rem] leading-tight text-ink">Your safeguards on this connection</h3>
            <ul className="space-y-2 text-[12px] leading-relaxed text-muted">
              <li>• Keys are encrypted at rest and never returned by the API.</li>
              <li>• Read-only is the default; enabling trading needs “{connection.required_confirmation_to_enable}”.</li>
              <li>• Every order passes server-side limits (order size, position, exposure, daily loss, rate) and a preview before confirmation.</li>
              <li>• An idempotency key and duplicate-order protection stop accidental double submissions.</li>
              <li>• The kill switch blocks all orders and revokes permission.</li>
              <li>• AI research can prepare a draft at most; it has no code path to submit an order.</li>
              <li>• Connecting, permission changes, kill-switch actions, orders and disconnects are written to your audit log.</li>
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

/* ── Trading limits editor ──────────────────────────────────────────── */
type LimitKey = "max_order_value" | "max_position_pct" | "max_exposure_pct" | "max_daily_loss" | "max_orders_per_minute";

const LIMIT_FIELDS: { key: LimitKey; label: string; hint: string; prefix?: string; suffix?: string; step: string }[] = [
  { key: "max_order_value", label: "Maximum order size", hint: "Largest estimated order value (USD) allowed for one order.", prefix: "$", step: "100" },
  { key: "max_position_pct", label: "Position limit", hint: "Largest projected single-position value as a share of account equity.", suffix: "%", step: "1" },
  { key: "max_exposure_pct", label: "Exposure limit", hint: "Largest projected invested exposure as a share of account equity.", suffix: "%", step: "5" },
  { key: "max_daily_loss", label: "Daily loss limit", hint: "New orders are blocked when today’s account loss reaches this amount (USD).", prefix: "$", step: "50" },
  { key: "max_orders_per_minute", label: "Order rate limit", hint: "Maximum order attempts per minute across all connected brokers.", suffix: "/ min", step: "1" },
];
const LIMIT_KEY_NAMES: Record<LimitKey, string> = {
  max_order_value: "maximum order size",
  max_position_pct: "position limit",
  max_exposure_pct: "exposure limit",
  max_daily_loss: "daily loss limit",
  max_orders_per_minute: "order rate limit",
};

function toDraft(limits: Record<string, number>): Record<LimitKey, string> {
  return {
    max_order_value: String(limits.max_order_value ?? ""),
    max_position_pct: String(limits.max_position_pct ?? ""),
    max_exposure_pct: String(limits.max_exposure_pct ?? ""),
    max_daily_loss: String(limits.max_daily_loss ?? ""),
    max_orders_per_minute: String(limits.max_orders_per_minute ?? ""),
  };
}

function TradingLimitsCard() {
  const toast = useToast();
  const { data, loading, error, refetch } = useApi<LimitsResponse>("/api/trading/limits", []);
  const [draft, setDraft] = useState<Record<LimitKey, string> | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (data?.limits) setDraft(toDraft(data.limits));
  }, [data]);

  const ranges = data?.ranges || {};
  const defaults = data?.defaults || {};

  const validate = (): Record<LimitKey, number> | null => {
    if (!draft) return null;
    const out = {} as Record<LimitKey, number>;
    for (const f of LIMIT_FIELDS) {
      const raw = draft[f.key.trim() as LimitKey];
      const num = Number(raw);
      const range = ranges[f.key] || [0, Number.MAX_SAFE_INTEGER];
      if (raw.trim() === "" || !Number.isFinite(num) || num < range[0] || num > range[1]) {
        setSaveError(`${f.label} must be a number between ${range[0]} and ${range[1]}.`);
        return null;
      }
      out[f.key] = num;
    }
    return out;
  };

  const save = async () => {
    setSaveError(null);
    const values = validate();
    if (!values) return;
    setBusy("save");
    try {
      const res = await api<LimitsResponse>("/api/trading/limits", { method: "PUT", body: values });
      setDraft(toDraft(res.limits));
      toast.success("Trading limits saved. They apply immediately to every broker preview and order.");
      refetch();
    } catch (err: any) {
      setSaveError(err?.message || "Could not save the trading limits.");
    } finally {
      setBusy(null);
    }
  };

  const reset = async () => {
    setSaveError(null);
    setBusy("reset");
    try {
      const body: Record<string, number> = {};
      for (const f of LIMIT_FIELDS) {
        if (typeof defaults[f.key] === "number") body[f.key] = defaults[f.key];
      }
      const res = await api<LimitsResponse>("/api/trading/limits", { method: "PUT", body });
      setDraft(toDraft(res.limits));
      toast.success("Trading limits reset to the defaults.");
      refetch();
    } catch (err: any) {
      setSaveError(err?.message || "Could not reset the trading limits.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="p-5">
      <SectionHeading
        kicker="Risk controls"
        title="Trading limits"
        description="Server-side limits for every connected broker, paper and live. Each order preview and submission checks them. They never replace broker controls or your own judgement."
        action={
          <button type="button" className="btn btn-sm" onClick={() => refetch()} disabled={loading}>
            {loading ? <Spinner size={12} /> : <RefreshCw size={12} />} Refresh
          </button>
        }
      />
      {loading && !data ? (
        <LoadingBlock label="Loading trading limits" />
      ) : error && !data ? (
        <ErrorState message={error} onRetry={refetch} />
      ) : draft ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {LIMIT_FIELDS.map((f) => (
              <Field key={f.key} label={f.label} htmlFor={`limit-${f.key}`} hint={f.hint}>
                <div className="relative">
                  {f.prefix && <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[12px] text-muted">{f.prefix}</span>}
                  <input
                    id={`limit-${f.key}`}
                    type="number"
                    inputMode="decimal"
                    min={ranges[f.key]?.[0] ?? 0}
                    max={ranges[f.key]?.[1]}
                    step={f.step}
                    className={cn("input num", f.prefix && "pl-7", f.suffix && "pr-14")}
                    value={draft[f.key]}
                    onChange={(e) => setDraft((prev) => (prev ? { ...prev, [f.key]: e.target.value } : prev))}
                  />
                  {f.suffix && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-muted">{f.suffix}</span>}
                </div>
              </Field>
            ))}
            <div className="rounded-xl border border-line/70 bg-surface-2/25 p-3.5 text-[11.5px] leading-relaxed text-muted">
              <p className="kicker mb-1.5">How limits are checked</p>
              <p>Notional uses the limit or stop price when present, otherwise the reference quote (which can be delayed or labelled demo data). Position and exposure use a live broker account snapshot. The daily loss limit compares today’s equity with the first account snapshot of the day. Rate limits count order attempts that reached the broker.</p>
            </div>
          </div>
          {saveError && <InlineError message={saveError} className="mt-3" />}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void save()} disabled={busy !== null}>
              {busy === "save" ? <Spinner size={12} /> : <SlidersHorizontal size={13} />} {busy === "save" ? "Saving…" : "Save limits"}
            </button>
            <button type="button" className="btn btn-sm" onClick={() => void reset()} disabled={busy !== null}>
              {busy === "reset" ? <Spinner size={12} /> : <RefreshCw size={13} />} Reset to defaults
            </button>
            <span className="text-[11px] text-muted">Changes are recorded in your audit log.</span>
          </div>
        </>
      ) : null}
    </Card>
  );
}

/* ── Page ───────────────────────────────────────────────────────────── */
export default function LiveBrokersPage() {
  const [reload, setReload] = useState(0);
  const brokersState = useApi<BrokersResponse>("/api/brokers", [reload], { refreshMs: 60000 });
  const brokers = useMemo(() => brokersState.data?.brokers || [], [brokersState.data]);
  const implemented = useMemo(() => brokers.filter((b) => b.implemented), [brokers]);
  const unavailable = useMemo(() => brokers.filter((b) => !b.implemented), [brokers]);
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const fallbackName = implemented.find((b) => b.status === "connected")?.name || implemented[0]?.name || "alpaca";
  const activeName = selectedName && implemented.some((b) => b.name === selectedName) ? selectedName : fallbackName;
  const selected = implemented.find((b) => b.name === activeName) || null;
  const connection = selected?.connection || null;
  const connected = Boolean(connection?.connected);
  const connectedCount = implemented.filter((b) => b.status === "connected").length;

  const refreshBrokers = () => setReload((r) => r + 1);

  return (
    <div>
      <PageHeader
        kicker="Live Brokers"
        title="Real brokers. Guarded by design."
        description="Connect your own broker account through an independent adapter: Alpaca (paper and live), Kraken and Coinbase Advanced Trade (live). Connections start read-only; enabling order submission takes a separate typed confirmation, every order passes server-side risk limits and a preview, and a kill switch blocks everything."
        actions={
          <button type="button" className="btn" onClick={refreshBrokers} disabled={brokersState.loading}>
            {brokersState.loading ? <Spinner size={13} /> : <RefreshCw size={14} />} Refresh
          </button>
        }
      />

      <Notice tone="down" className="mb-6" title="Live trading involves real money and real risk">
        {brokersState.data?.live_trading_note || "Live trading is optional and disabled by default. AI analysis never submits orders. Every order needs an explicit preview and confirmation, and the backend enforces your trading limits, permissions and the kill switch."} Adapters are provided as-is; you are responsible for your broker account, orders and compliance with your local rules.
      </Notice>

      {brokersState.loading && !brokersState.data ? (
        <LoadingBlock label="Loading brokers" className="py-24" />
      ) : brokersState.error && !brokersState.data ? (
        <ErrorState message={brokersState.error} onRetry={brokersState.refetch} />
      ) : (
        <div className="space-y-6">
          {/* Broker selector */}
          <section aria-label="Broker selection">
            <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
              <p className="kicker">Choose a broker adapter</p>
              <span className="text-[11px] text-muted">{implemented.length} live adapters · {connectedCount} connected</span>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-3" role="tablist" aria-label="Implemented brokers">
              {implemented.map((b) => {
                const active = b.name === activeName;
                const conn = b.connection;
                const isLive = conn?.environment === "live";
                return (
                  <button
                    key={b.name}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSelectedName(b.name)}
                    className={cn(
                      "rounded-xl border p-3.5 text-left transition-colors",
                      active ? "border-accent/60 bg-accent/[0.07]" : "border-line bg-surface/50 hover:bg-surface-2/50",
                    )}
                  >
                    <span className="flex items-start justify-between gap-2">
                      <span className="font-display text-[1.15rem] leading-tight text-ink">{b.label}</span>
                      {b.status === "connected" ? <Badge tone="up">Connected</Badge> : <Badge tone="neutral">Not connected</Badge>}
                    </span>
                    <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {(b.environments || []).map((env) => (
                        <Badge key={env} tone={env === "live" ? "down" : "warn"}>{env === "live" ? "Live only — real money" : "Paper + live"}</Badge>
                      ))}
                      {conn?.kill_switch ? <Badge tone="down">Kill switch</Badge> : null}
                      {conn?.trading_enabled && !conn.read_only && !conn.kill_switch ? <Badge tone="warn">Orders enabled</Badge> : null}
                    </span>
                    <span className="mt-1.5 block text-[11.5px] leading-snug text-muted">
                      {(b.instrument_classes || []).includes("equity") ? "US equities and ETFs" : "Spot crypto (USD pairs)"} · {(b.order_types || []).map((t) => ORDER_TYPE_LABELS[t] || t).join(", ")}
                      {isLive && conn?.connected ? " · live account" : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Selected broker */}
          {selected ? (
            connected ? (
              <BrokerWorkspace key={`${selected.name}:${connection?.environment}:${connection?.last_connected_at || ""}`} row={selected} onConnectionChanged={refreshBrokers} />
            ) : (
              <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,480px)_minmax(0,1fr)]">
                <ConnectBrokerForm key={selected.name} row={selected} onConnected={refreshBrokers} />
                <div className="min-w-0 space-y-4">
                  <Card className="p-5">
                    <SectionHeading kicker={`${selected.label} adapter`} title="What this adapter can do" />
                    {Array.isArray(selected.capabilities) && selected.capabilities.length > 0 && (
                      <ul className="space-y-1.5 text-[12px] leading-relaxed text-muted">
                        {selected.capabilities.map((c) => (
                          <li key={c} className="flex gap-2"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent" /><span>{c}</span></li>
                        ))}
                      </ul>
                    )}
                    <p className="mt-3 text-[11.5px] leading-relaxed text-muted">{selected.note}</p>
                    {selected.docs_url && (
                      <a href={selected.docs_url} target="_blank" rel="noreferrer noopener" className="btn btn-sm mt-3">
                        {selected.label} API documentation <ExternalLink size={12} />
                      </a>
                    )}
                  </Card>
                  <Card className="p-5">
                    <SectionHeading kicker="Safety model" title="What happens after you connect" />
                    <ol className="space-y-2.5 text-[12.5px] leading-relaxed text-muted">
                      <li className="flex gap-2.5"><span className="num mt-0.5 shrink-0 text-accent">01</span><span>Avel Trading Pannel verifies your keys with {selected.label} and stores them encrypted on the server. They are never returned to the browser.</span></li>
                      <li className="flex gap-2.5"><span className="num mt-0.5 shrink-0 text-accent">02</span><span>The connection starts <strong className="font-medium text-ink">read-only</strong>. You can view your account, balances and orders, nothing else.</span></li>
                      <li className="flex gap-2.5"><span className="num mt-0.5 shrink-0 text-accent">03</span><span>Order submission needs a separate typed confirmation (<span className="num">ENABLE TRADING</span> for paper, <span className="num">ENABLE LIVE TRADING</span> for live).</span></li>
                      <li className="flex gap-2.5"><span className="num mt-0.5 shrink-0 text-accent">04</span><span>Every order is checked against your trading limits by the backend first, then needs your explicit confirmation before it is sent.</span></li>
                      <li className="flex gap-2.5"><span className="num mt-0.5 shrink-0 text-accent">05</span><span>The kill switch blocks all orders instantly and revokes trading permission. All actions are written to the audit log.</span></li>
                    </ol>
                  </Card>
                  <Card className="p-5">
                    <h3 className="mb-2 font-display text-[1.2rem] leading-tight text-ink">Simulation first</h3>
                    <p className="text-[12.5px] leading-relaxed text-muted">
                      Not ready for a real broker? Avel Trading Pannel’s built-in paper trading needs no keys and never touches a brokerage. It is the safest place to test order flow, stops and risk limits.
                    </p>
                    <Link href="/paper" className="btn btn-sm mt-3">
                      <CheckCircle2 size={13} /> Open Paper Trading
                    </Link>
                  </Card>
                </div>
              </div>
            )
          ) : null}

          {/* Trading limits */}
          <TradingLimitsCard />

          {/* Unavailable brokers: honest state */}
          {unavailable.length > 0 && (
            <section>
              <SectionHeading kicker="Not available" title="Other brokers and accounts" description="These integrations are catalogued but not implemented in this build. No keys are requested, no connection is simulated, and each row states the real reason." />
              <div className="grid gap-3 md:grid-cols-2">
                {unavailable.map((b) => (
                  <Card key={b.name} className="flex flex-col p-4">
                    <div className="mb-1.5 flex items-start justify-between gap-2">
                      <h3 className="font-display text-[1.1rem] leading-snug text-ink">{b.label}</h3>
                      <Badge tone="neutral" className="shrink-0">Not available</Badge>
                    </div>
                    <p className="mb-3 flex-1 text-[12.5px] leading-relaxed text-muted">{b.note || "Adapter not implemented yet."}</p>
                    {b.name === "revolut" && (
                      <div className="mb-3 rounded-lg border border-line/70 bg-surface-2/25 px-3 py-2.5 text-[11.5px] leading-relaxed text-muted">
                        Legitimate alternatives: record Revolut holdings in a manual portfolio on the{" "}
                        <Link href="/portfolio" className="link">Portfolio</Link> page, or log trades in the{" "}
                        <Link href="/journal" className="link">Journal</Link>. Both stay clearly labelled as manual.
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" className="btn btn-sm" disabled title="This adapter is not implemented in this build">
                        Connect (not implemented)
                      </button>
                      {b.docs_url && (
                        <a href={b.docs_url} target="_blank" rel="noreferrer noopener" className="btn btn-ghost btn-sm">
                          Provider docs <ExternalLink size={11} />
                        </a>
                      )}
                    </div>
                  </Card>
                ))}
              </div>
            </section>
          )}

          <Card className="p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex min-w-0 items-start gap-2.5">
                <ShieldCheck size={16} className="mt-0.5 shrink-0 text-accent" />
                <div className="max-w-3xl">
                  <p className="kicker mb-1">Responsible live trading</p>
                  <p className="text-[12.5px] leading-relaxed text-muted">
                    Avel Trading Pannel is an execution console for your own broker accounts. It does not provide investment advice, does not guarantee fills or prices, and never trades by itself. Confirm every order with your broker records. Paper trading is free of real-money risk — use it to test order flow first.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link href="/connections" className="btn btn-sm"><Plug size={13} /> Connections Center <ArrowRight size={12} /></Link>
                <Link href="/paper" className="btn btn-sm"><History size={13} /> Paper Trading</Link>
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
