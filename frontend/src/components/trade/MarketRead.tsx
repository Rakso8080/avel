"use client";

/**
 * MarketRead — deterministic trend read and strategy checks for one asset.
 *
 * Everything comes from GET /api/trade/assets/{symbol}/read: a rule-based
 * classification (uptrend / downtrend / range), a plain bias with reasons and
 * cautions, reference levels, and a library of strategy rules evaluated on the
 * latest candles. It is research, not advice, and never places orders.
 */

import { Info } from "lucide-react";
import { Badge, DataBadge, ErrorState, LoadingBlock } from "@/components/ui";
import { useApi } from "@/lib/hooks";
import { cn, fmtPrice } from "@/lib/format";
import type { AssetReadResponse, StrategySignal } from "@/lib/trade";

interface MarketReadProps {
  symbol: string;
  timeframe: string;
  unit?: string;
  assetClass?: string;
  className?: string;
}

function stanceTone(stance: string): "up" | "down" | "neutral" {
  if (stance === "buy") return "up";
  if (stance === "sell") return "down";
  return "neutral";
}

export function MarketRead({ symbol, timeframe, unit, assetClass, className = "" }: MarketReadProps) {
  const state = useApi<AssetReadResponse>(
    `/api/trade/assets/${encodeURIComponent(symbol)}/read?tf=${encodeURIComponent(timeframe)}`,
    [symbol, timeframe],
  );

  if (state.loading && !state.data) {
    return (
      <section className={cn("card p-5", className)} aria-label={`Market read for ${symbol}`}>
        <p className="kicker">Market read · {timeframe}</p>
        <LoadingBlock label="Reading the chart" />
      </section>
    );
  }
  if (state.error && !state.data) {
    return (
      <section className={cn("card p-5", className)} aria-label={`Market read for ${symbol}`}>
        <p className="kicker">Market read · {timeframe}</p>
        <ErrorState message={state.error} onRetry={state.refetch} />
      </section>
    );
  }
  const data = state.data;
  if (!data) return null;
  const read = data.read;
  const price = (v: number | null | undefined) => fmtPrice(v ?? null, unit, assetClass);
  const tone: "up" | "down" | "warn" = read.bias === "buy" ? "up" : read.bias === "sell" ? "down" : "warn";
  const titleColor = read.label === "uptrend" ? "text-up" : read.label === "downtrend" ? "text-down" : "text-ink";
  const invalidationLabel = read.bias === "buy" ? "Read weakens below" : read.bias === "sell" ? "Read weakens above" : "Invalidation";
  const strategies = data.strategies || [];

  return (
    <section className={cn("card p-5", className)} aria-label={`Market read for ${symbol}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="kicker">Market read · {data.timeframe}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <h2 className={cn("font-display text-[1.35rem] leading-none tracking-[-0.035em]", titleColor)}>{read.title}</h2>
            <Badge tone={tone}>{read.bias_label}</Badge>
            {read.strength ? <Badge tone="neutral">{read.strength} trend</Badge> : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge tone="accent">Rule-based</Badge>
          {data.meta ? (
            <DataBadge isDemo={data.meta.is_demo} freshnessLabel={data.meta.freshness_label} sourceLabel={data.meta.source_label} />
          ) : null}
        </div>
      </div>

      {read.ok ? (
        <>
          <p className="mt-3 text-[13px] leading-relaxed text-ink">{read.summary}</p>

          <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <LevelTile label="Nearest support" value={price(read.levels.support)} tone="up" />
            <LevelTile label="Nearest resistance" value={price(read.levels.resistance)} tone="down" />
            <LevelTile label={invalidationLabel} value={price(read.levels.invalidation)} tone="neutral" />
          </div>

          {read.reasons.length > 0 ? (
            <ul className="mt-4 space-y-1.5 border-t border-line/60 pt-3.5 text-[12px] leading-relaxed text-muted">
              {read.reasons.map((r, i) => (
                <li key={i} className="flex gap-2">
                  <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-muted/70" />
                  <span>{r}</span>
                </li>
              ))}
            </ul>
          ) : null}

          {read.cautions.length > 0 ? (
            <div className="mt-3 space-y-2">
              {read.cautions.map((c, i) => (
                <p key={i} className="flex items-start gap-2 rounded-xl border border-warn/25 bg-warn/[0.06] px-3 py-2 text-[11.5px] leading-relaxed text-ink">
                  <Info size={12} className="mt-0.5 shrink-0 text-warn" /> {c}
                </p>
              ))}
            </div>
          ) : null}

          {strategies.length > 0 ? (
            <div className="mt-5 border-t border-line/60 pt-4">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <p className="kicker">Strategy checks</p>
                <span className="text-[10.5px] text-muted">Mechanical rules on the latest candles</span>
              </div>
              <ul className="mt-3 space-y-2.5">
                {strategies.map((s) => (
                  <StrategyRow key={s.id} s={s} price={price} />
                ))}
              </ul>
              <p className="mt-3 text-[11px] leading-relaxed text-muted">{data.strategy_note}</p>
            </div>
          ) : null}
          <p className="mt-2.5 text-[11px] leading-relaxed text-muted">{data.disclaimer}</p>
        </>
      ) : (
        <p className="mt-3 text-[12.5px] leading-relaxed text-muted">{read.summary}</p>
      )}
    </section>
  );
}

function LevelTile({ label, value, tone }: { label: string; value: string; tone: "up" | "down" | "neutral" }) {
  return (
    <div className="rounded-2xl border border-line/70 bg-surface-2/30 px-3.5 py-2.5">
      <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">{label}</p>
      <p className={cn("num mt-0.5 text-[14px] font-semibold", tone === "up" ? "text-up" : tone === "down" ? "text-down" : "text-ink")}>{value}</p>
    </div>
  );
}

function StrategyRow({ s, price }: { s: StrategySignal; price: (v: number | null | undefined) => string }) {
  const lv = s.levels || { entry: null, stop: null, target: null, trigger: null };
  const hasPlan = s.stance !== "wait" && lv.entry !== null && lv.stop !== null && lv.target !== null;
  return (
    <li className="rounded-2xl border border-line/70 bg-surface-2/30 px-3.5 py-3">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
        <div className="min-w-0">
          <p className="text-[12.5px] font-semibold text-ink">{s.name}</p>
          <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">Fits: {s.suits}</p>
        </div>
        <Badge tone={stanceTone(s.stance)}>{s.label}</Badge>
      </div>
      <p className="mt-2 text-[12px] leading-relaxed text-muted">{s.summary}</p>
      {hasPlan ? (
        <p className="num mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
          <span>Entry ref <span className="font-semibold text-ink">{price(lv.entry)}</span></span>
          <span>Stop ref <span className="font-semibold text-ink">{price(lv.stop)}</span></span>
          <span>Target ref <span className="font-semibold text-ink">{price(lv.target)}</span></span>
        </p>
      ) : s.stance === "wait" && lv.trigger !== null && lv.trigger !== undefined ? (
        <p className="num mt-2 text-[11px] text-muted">
          Watch <span className="font-semibold text-ink">{price(lv.trigger)}</span>
        </p>
      ) : null}
      <details className="mt-2">
        <summary className="cursor-pointer text-[11px] font-semibold text-muted transition-colors hover:text-ink">Rule and reasons</summary>
        <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">{s.rule}</p>
        {s.reasons.length > 0 ? (
          <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[11.5px] leading-relaxed text-muted">
            {s.reasons.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        ) : null}
      </details>
    </li>
  );
}
