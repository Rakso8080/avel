"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import { api, qs } from "@/lib/api";
import { cn } from "@/lib/format";
import { Spinner } from "@/components/ui";

/* ── formatting helpers ─────────────────────────────────────────────── */
export function money(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  const sign = value < 0 ? "-" : "";
  return `${sign}$${Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function signedMoney(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  const sign = value > 0 ? "+" : value < 0 ? "-" : "";
  return `${sign}$${Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function freshLabel(freshness?: string | null, isDemo?: boolean): string {
  if (isDemo || freshness === "demo") return "Demo data";
  if (freshness === "live") return "Live";
  if (freshness === "delayed") return "Delayed";
  return "Freshness unknown";
}

export function tsDate(ts: number | null | undefined, withTime = false): string {
  if (ts === null || ts === undefined) return "—";
  const d = new Date(ts < 1e12 ? ts * 1000 : ts);
  if (Number.isNaN(d.getTime())) return "—";
  if (withTime) return d.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

/* ── layout helpers ─────────────────────────────────────────────────── */
type NoticeTone = "warn" | "info" | "down" | "up" | "neutral";

const noticeClass: Record<NoticeTone, string> = {
  warn: "border-warn/30 bg-warn/[0.06]",
  info: "border-info/30 bg-info/[0.06]",
  down: "border-down/30 bg-down/[0.06]",
  up: "border-up/30 bg-up/[0.06]",
  neutral: "border-line bg-surface-2/50",
};

const noticeDot: Record<NoticeTone, string> = {
  warn: "bg-warn",
  info: "bg-info",
  down: "bg-down",
  up: "bg-up",
  neutral: "bg-muted",
};

export function Notice({ tone = "warn", title, children, className = "" }: { tone?: NoticeTone; title?: string; children?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-[12px] leading-relaxed", noticeClass[tone], className)}>
      <span className={cn("mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full", noticeDot[tone])} />
      <div className="min-w-0">
        {title && <p className="font-medium text-ink">{title}</p>}
        {children && <div className={cn("text-muted", title && "mt-0.5")}>{children}</div>}
      </div>
    </div>
  );
}

export function InlineError({ message, className = "" }: { message: string | null | undefined; className?: string }) {
  if (!message) return null;
  return (
    <p className={cn("rounded-lg border border-down/30 bg-down/[0.06] px-3 py-2 text-[12.5px] leading-relaxed text-down", className)} role="alert">
      {message}
    </p>
  );
}

export function Field({ label, hint, htmlFor, children, className = "" }: { label: string; hint?: React.ReactNode; htmlFor?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <label className="label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {hint && <p className="mt-1 text-[11px] leading-snug text-muted">{hint}</p>}
    </div>
  );
}

export interface ApiCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export function CheckList({ checks }: { checks: ApiCheck[] }) {
  if (!checks?.length) return null;
  return (
    <ul className="space-y-1.5">
      {checks.map((c) => (
        <li key={c.name} className="flex items-start gap-2 text-[12px] leading-snug">
          {c.passed ? <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-up" /> : <XCircle size={14} className="mt-0.5 shrink-0 text-down" />}
          <span className={cn("min-w-0", c.passed ? "text-muted" : "text-ink")}>{c.detail}</span>
        </li>
      ))}
    </ul>
  );
}

/** Two-step destructive action: the first click arms it, the second confirms. */
export function ConfirmButton({
  onConfirm,
  children,
  confirmLabel = "Confirm",
  className = "btn btn-sm btn-danger",
  cancelClassName = "btn btn-sm",
  title,
  disabled,
}: {
  onConfirm: () => void | Promise<void>;
  children: React.ReactNode;
  confirmLabel?: string;
  className?: string;
  cancelClassName?: string;
  title?: string;
  disabled?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(false), 5000);
    return () => window.clearTimeout(t);
  }, [armed]);
  if (!armed) {
    return (
      <button type="button" className={className} title={title} disabled={disabled} onClick={() => setArmed(true)}>
        {children}
      </button>
    );
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        className={className}
        disabled={disabled || busy}
        onClick={() => {
          setBusy(true);
          Promise.resolve(onConfirm())
            .catch(() => undefined)
            .finally(() => {
              setBusy(false);
              setArmed(false);
            });
        }}
      >
        {busy ? <Spinner size={12} /> : null}
        {confirmLabel}
      </button>
      <button type="button" className={cancelClassName} disabled={busy} onClick={() => setArmed(false)}>
        Cancel
      </button>
    </span>
  );
}

/* ── Symbol search picker ───────────────────────────────────────────── */
export interface SearchHit {
  symbol: string;
  name: string;
  asset_class: string;
  exchange?: string;
  class_label?: string;
}

export function SymbolPicker({
  value,
  onChange,
  placeholder = "Search symbol, e.g. AAPL",
  inputId,
  ariaLabel,
  className = "",
  allowEmpty = false,
}: {
  value: string;
  onChange: (symbol: string) => void;
  placeholder?: string;
  inputId?: string;
  ariaLabel?: string;
  className?: string;
  allowEmpty?: boolean;
}) {
  const [query, setQuery] = useState(value || "");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const seqRef = useRef(0);

  useEffect(() => {
    setQuery(value || "");
  }, [value]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (q.length < 1) {
      setHits([]);
      setLoading(false);
      return;
    }
    const seq = ++seqRef.current;
    setLoading(true);
    const timer = window.setTimeout(() => {
      api<{ results: SearchHit[] }>(`/api/market/search${qs({ q, limit: 8 })}`)
        .then((res) => {
          if (seq === seqRef.current) setHits(Array.isArray(res.results) ? res.results : []);
        })
        .catch(() => {
          if (seq === seqRef.current) setHits([]);
        })
        .finally(() => {
          if (seq === seqRef.current) setLoading(false);
        });
    }, 180);
    return () => window.clearTimeout(timer);
  }, [query, open]);

  const pick = (hit: SearchHit) => {
    onChange(hit.symbol.toUpperCase());
    setQuery(hit.symbol.toUpperCase());
    setOpen(false);
    setHits([]);
  };

  return (
    <div ref={boxRef} className={cn("relative", className)}>
      <input
        id={inputId}
        aria-label={ariaLabel}
        className="input pr-8 font-mono uppercase"
        value={query}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          const next = e.target.value.toUpperCase();
          setQuery(next);
          setOpen(true);
          onChange(next.trim());
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          if (e.key === "Enter" && hits.length > 0 && open) {
            e.preventDefault();
            pick(hits[0]);
          }
        }}
      />
      {loading && (
        <span className="absolute right-2.5 top-1/2 -translate-y-1/2">
          <Spinner size={13} />
        </span>
      )}
      {open && query.trim().length > 0 && (
        <div className="glass absolute left-0 top-[calc(100%+4px)] z-40 w-full min-w-[250px] rounded-xl p-1.5 shadow-glass">
          {hits.length === 0 ? (
            <p className="px-2.5 py-2 text-[11.5px] text-muted">{loading ? "Searching the instrument catalog…" : allowEmpty ? "No catalog match. You can leave the field empty." : "No matching instruments in the catalog."}</p>
          ) : (
            <ul className="max-h-64 overflow-y-auto" role="listbox" aria-label="Instrument matches">
              {hits.map((h) => (
                <li key={h.symbol}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={false}
                    className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left transition-colors hover:bg-surface-2/70"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pick(h);
                    }}
                  >
                    <span className="min-w-0">
                      <span className="num block text-[12.5px] font-medium text-ink">{h.symbol}</span>
                      <span className="block truncate text-[11px] text-muted">{h.name}</span>
                    </span>
                    <span className="shrink-0 text-[10.5px] text-muted">{h.class_label || h.asset_class}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/* ── Strategy rule model (mirrors backend/app/analytics/strategies.py) ── */
export interface IndicatorParamMeta {
  key: string;
  label: string;
  type: "int" | "float";
  def: number;
  min: number;
  max: number;
  step: number;
}

export interface IndicatorMeta {
  name: string;
  label: string;
  params: IndicatorParamMeta[];
}

const MACD_PARAMS: IndicatorParamMeta[] = [
  { key: "fast", label: "fast", type: "int", def: 12, min: 2, max: 100, step: 1 },
  { key: "slow", label: "slow", type: "int", def: 26, min: 2, max: 100, step: 1 },
  { key: "signal", label: "signal", type: "int", def: 9, min: 2, max: 100, step: 1 },
];

const BB_PARAMS: IndicatorParamMeta[] = [
  { key: "period", label: "period", type: "int", def: 20, min: 2, max: 500, step: 1 },
  { key: "mult", label: "std dev", type: "float", def: 2, min: 0.5, max: 5, step: 0.1 },
];

const STOCH_PARAMS: IndicatorParamMeta[] = [
  { key: "period", label: "period", type: "int", def: 14, min: 1, max: 500, step: 1 },
  { key: "d", label: "d", type: "int", def: 3, min: 1, max: 100, step: 1 },
];

const PERIOD = (def: number): IndicatorParamMeta[] => [{ key: "period", label: "period", type: "int", def, min: 1, max: 500, step: 1 }];

export const STRATEGY_INDICATORS: IndicatorMeta[] = [
  { name: "close", label: "Close price", params: [] },
  { name: "open", label: "Open price", params: [] },
  { name: "high", label: "High price", params: [] },
  { name: "low", label: "Low price", params: [] },
  { name: "volume", label: "Volume", params: [] },
  { name: "sma", label: "SMA (simple moving average)", params: PERIOD(20) },
  { name: "ema", label: "EMA (exponential moving average)", params: PERIOD(20) },
  { name: "rsi", label: "RSI", params: PERIOD(14) },
  { name: "macd", label: "MACD line", params: MACD_PARAMS },
  { name: "macd_signal", label: "MACD signal line", params: MACD_PARAMS },
  { name: "macd_hist", label: "MACD histogram", params: MACD_PARAMS },
  { name: "bb_upper", label: "Bollinger upper band", params: BB_PARAMS },
  { name: "bb_middle", label: "Bollinger middle band", params: BB_PARAMS },
  { name: "bb_lower", label: "Bollinger lower band", params: BB_PARAMS },
  { name: "atr", label: "ATR (average true range)", params: PERIOD(14) },
  { name: "stoch_k", label: "Stochastic %K", params: STOCH_PARAMS },
  { name: "stoch_d", label: "Stochastic %D", params: STOCH_PARAMS },
  { name: "adx", label: "ADX", params: PERIOD(14) },
  { name: "obv", label: "OBV (on-balance volume)", params: [] },
  { name: "vwap", label: "VWAP", params: [] },
];

export const STRATEGY_OPS: { value: string; label: string }[] = [
  { value: ">", label: "is above (>)" },
  { value: ">=", label: "is at or above (≥)" },
  { value: "<", label: "is below (<)" },
  { value: "<=", label: "is at or below (≤)" },
  { value: "cross_above", label: "crosses above" },
  { value: "cross_below", label: "crosses below" },
];
