"use client";

/**
 * Shared types and tiny building blocks for the editorial Markets portal.
 * Data shapes mirror GET /api/market/performance and /api/market/fx-strength.
 */

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/format";
import type { DataStatus } from "@/lib/types";

export interface PerfReturns {
  "1w"?: number | null;
  "1m"?: number | null;
  "3m"?: number | null;
  "6m"?: number | null;
  "1y"?: number | null;
  [key: string]: number | null | undefined;
}

export interface PerfRow {
  symbol: string;
  name: string;
  asset_class: string;
  sector?: string;
  region?: string;
  exchange?: string;
  unit?: string;
  price: number;
  change_pct: number | null;
  returns: PerfReturns;
  sparkline: number[];
  is_demo: boolean;
  source?: string;
  source_label?: string | null;
  freshness?: string;
  freshness_label?: string | null;
  as_of?: string | null;
}

export interface PerfResponse {
  as_of: string;
  rows: PerfRow[];
  data_status: DataStatus;
  note: string;
}

export interface FxStrengthRow {
  currency: string;
  name: string;
  avg_change_pct: number;
  pairs: number;
}

export interface FxStrengthResponse {
  as_of: string;
  rows: FxStrengthRow[];
  data_status: DataStatus;
  note: string;
}

/** Amber dot that marks simulated demo data. Carries a title for tooltips/tests. */
export function DemoDot({ title = "Demo data", className = "" }: { title?: string; className?: string }) {
  return <span className={cn("inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-warn align-middle", className)} title={title} aria-label={title} role="img" />;
}

/** Skeleton bar. */
export function Sk({ className = "" }: { className?: string }) {
  return <span className={cn("skeleton inline-block h-3 w-full rounded", className)} aria-hidden="true" />;
}

/** Heading used inside the narrow overview rails. */
export function RailHead({ kicker, href, linkLabel }: { kicker: string; href?: string; linkLabel?: string }) {
  return (
    <div className="mb-1.5 flex items-center justify-between gap-2">
      <p className="kicker">{kicker}</p>
      {href && linkLabel && (
        <Link href={href} className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline">
          {linkLabel} <ArrowRight size={11} />
        </Link>
      )}
    </div>
  );
}

/** Skeleton rows for an editorial table body. */
export function TableSkeleton({ cols, rows = 6 }: { cols: number; rows?: number }) {
  const widths = ["w-[92%]", "w-[78%]", "w-[86%]", "w-[70%]", "w-[88%]", "w-[74%]"];
  return (
    <>
      {Array.from({ length: rows }).map((_, i) => (
        <tr key={i}>
          <td colSpan={cols} className="py-2.5">
            <Sk className={cn("h-3.5", widths[i % widths.length])} />
          </td>
        </tr>
      ))}
    </>
  );
}

/** Inline empty / unavailable note used inside editorial blocks. */
export function BlockNote({ children, tone = "muted" }: { children: React.ReactNode; tone?: "muted" | "warn" }) {
  return <p className={cn("py-4 text-[12px] leading-relaxed", tone === "warn" ? "text-warn" : "text-muted")}>{children}</p>;
}
