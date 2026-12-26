"use client";

import { cn, fmtNum } from "@/lib/format";

/** Format a money amount with its currency (USD shown with $). */
export function fmtMoney(value: number | null | undefined, currency = "USD"): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  const text = Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sign = value < 0 ? "-" : "";
  const ccy = (currency || "USD").toUpperCase();
  return ccy === "USD" ? `${sign}$${text}` : `${sign}${ccy} ${text}`;
}

/** Format a signed money amount (P&L) with an explicit plus sign for gains. */
export function fmtMoneySigned(value: number | null | undefined, currency = "USD"): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${fmtMoney(value, currency)}`;
}

/** Format share/unit quantities with up to 6 decimals. */
export function fmtUnits(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return fmtNum(value, 0).replace(/\.$/, "") === "—" ? "—" : value.toLocaleString("en-US", { maximumFractionDigits: 6 });
}

/** "2026-12-25" or ISO timestamp → "25 Dec 2026" short label. */
export function shortDate(value: string | null | undefined): string {
  if (!value) return "—";
  const d = value.length === 10 ? new Date(`${value}T00:00:00`) : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value).slice(0, 10);
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

/** Compact date "25 Dec" for chart axes. */
export function dayMonth(value: string | null | undefined): string {
  if (!value) return "";
  const d = value.length === 10 ? new Date(`${value}T00:00:00`) : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
}

/** Horizontal weight bar used for allocation and exposure lists. */
export function WeightBar({ pct, className = "" }: { pct: number | null | undefined; className?: string }) {
  const value = Math.max(0, Math.min(100, pct ?? 0));
  return (
    <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-surface-2", className)} aria-hidden="true">
      <div className="h-full rounded-full bg-accent/80" style={{ width: `${value}%` }} />
    </div>
  );
}

export const CURRENCIES = ["USD", "EUR", "GBP", "JPY", "CHF", "CAD", "AUD", "HKD", "SGD"];
