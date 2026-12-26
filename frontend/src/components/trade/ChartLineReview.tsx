"use client";

/**
 * ChartLineReview — explains the user's own drawn lines (H-lines, trendlines,
 * Fibonacci ranges) against the latest price and trend.
 *
 * The backend computes every sentence deterministically from the candles and
 * the drawings. If the drawings change the review is refreshed automatically.
 * This is research, not advice.
 */

import { useEffect, useRef, useState } from "react";
import { PencilRuler } from "lucide-react";
import { api } from "@/lib/api";
import { Badge, DataBadge, Spinner } from "@/components/ui";
import { cn, fmtPrice } from "@/lib/format";
import type { ChartLineRead, ChartReviewResponse } from "@/lib/trade";
import type { Drawing } from "@/components/terminal/PriceChart";

interface ChartLineReviewProps {
  symbol: string;
  timeframe: string;
  drawings: Drawing[];
  unit?: string;
  assetClass?: string;
  className?: string;
}

function roleTone(role: string): "up" | "down" | "neutral" | "accent" {
  if (role === "support") return "up";
  if (role === "resistance") return "down";
  if (role.includes("trendline")) return "accent";
  return "neutral";
}

export function ChartLineReview({ symbol, timeframe, drawings, unit, assetClass, className = "" }: ChartLineReviewProps) {
  const [data, setData] = useState<ChartReviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);

  // Stable key for the drawing geometry; a new line or a moved anchor triggers a review.
  const payloadKey = JSON.stringify(
    (drawings || []).map((d) => ({
      type: d.type,
      points: (d.points || []).map((p) => [Math.round(Number(p.t)), Math.round(Number(p.price) * 1e6) / 1e6]),
    })),
  );

  useEffect(() => {
    if (!drawings || drawings.length === 0) {
      seq.current += 1;
      setData(null);
      setError(null);
      setLoading(false);
      return;
    }
    const mine = seq.current + 1;
    seq.current = mine;
    setLoading(true);
    setError(null);
    const timer = window.setTimeout(() => {
      api<ChartReviewResponse>("/api/trade/chart-review", {
        method: "POST",
        body: {
          symbol,
          timeframe,
          drawings: drawings.map((d) => ({
            type: d.type,
            points: (d.points || []).map((p) => ({ t: Number(p.t), price: Number(p.price) })),
          })),
        },
        timeoutMs: 45000,
      })
        .then((res) => {
          if (seq.current !== mine) return;
          setData(res);
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (seq.current !== mine) return;
          setError(err instanceof Error ? err.message : "Could not review these lines.");
          setLoading(false);
        });
    }, 450);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, timeframe, payloadKey, tick]);

  if (!drawings || drawings.length === 0) {
    return (
      <section className={cn("card p-5", className)} aria-label="Chart line review">
        <p className="kicker flex items-center gap-1.5"><PencilRuler size={12} /> Chart lines</p>
        <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
          Pick <span className="font-semibold text-ink">Trendline</span>, <span className="font-semibold text-ink">H-line</span> or{" "}
          <span className="font-semibold text-ink">Fib</span> above the chart and click on the chart to place a line. A rule-based review of your
          lines appears here: what each level means for the current trend, what would break it, and what to watch.
        </p>
      </section>
    );
  }

  const price = (v: number | null | undefined) => fmtPrice(v ?? null, unit, assetClass);
  const review = data?.review;

  return (
    <section className={cn("card p-5", className)} aria-label="Chart line review">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="kicker flex items-center gap-1.5"><PencilRuler size={12} /> Chart lines · {timeframe}</p>
          <h2 className="mt-1.5 font-display text-[1.3rem] leading-none tracking-[-0.035em] text-ink">Your lines, explained</h2>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone="accent">Rule-based</Badge>
          {data?.meta ? (
            <DataBadge isDemo={data.meta.is_demo} freshnessLabel={data.meta.freshness_label} sourceLabel={data.meta.source_label} />
          ) : null}
        </div>
      </div>

      {error ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-down/30 bg-down/10 px-3.5 py-3 text-[12px] text-ink">
          <span>{error}</span>
          <button type="button" onClick={() => setTick((t) => t + 1)} className="btn btn-sm">Try again</button>
        </div>
      ) : !review && loading ? (
        <p className="mt-4 inline-flex items-center gap-2 text-[12px] text-muted">
          <Spinner size={13} /> Reading your lines…
        </p>
      ) : review ? (
        <>
          <p className="mt-3 text-[12.5px] leading-relaxed text-ink">{review.summary}</p>
          {review.reads.length > 0 ? (
            <ul className="mt-3.5 space-y-2.5">
              {review.reads.map((r) => (
                <LineReadRow key={r.id} r={r} price={price} />
              ))}
            </ul>
          ) : null}
          {loading ? (
            <p className="mt-3 inline-flex items-center gap-2 text-[11.5px] text-muted">
              <Spinner size={11} /> Updating…
            </p>
          ) : null}
          <p className="mt-3 text-[11px] leading-relaxed text-muted">{review.disclaimer}</p>
        </>
      ) : null}
    </section>
  );
}

function LineReadRow({ r, price }: { r: ChartLineRead; price: (v: number | null | undefined) => string }) {
  return (
    <li className="rounded-2xl border border-line/70 bg-surface-2/30 px-3.5 py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <p className="text-[12.5px] font-semibold text-ink">{r.title}</p>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone={roleTone(r.role)}>{r.role}</Badge>
          {r.position === "above" || r.position === "below" ? (
            <span className="num text-[10.5px] text-muted">
              {r.distance_pct !== null && r.distance_pct !== undefined ? `${Math.abs(r.distance_pct).toFixed(1)}% ${r.position} price` : r.position}
            </span>
          ) : null}
        </div>
      </div>
      <p className="mt-1.5 text-[12px] leading-relaxed text-muted">{r.read}</p>
      {r.watch ? (
        <p className="mt-2 text-[11.5px] leading-relaxed text-ink">
          <span className="font-semibold">Watch:</span> {r.watch}
        </p>
      ) : null}
      {r.type === "fib" && r.levels && r.levels.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {r.levels.map((lv) => (
            <span key={lv.label} className="chip !py-0.5 text-[10.5px]">
              {lv.label} · <span className="num">{price(lv.price)}</span>
            </span>
          ))}
        </div>
      ) : null}
    </li>
  );
}
