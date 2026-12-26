"use client";

/** Allocation Orb — your tracked portfolio's asset-class allocation as a 3D banded sphere. */
import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import type { ThreeEvent } from "@react-three/fiber";
import { useApi } from "@/lib/hooks";
import { useScreenReporter } from "@/lib/screen";
import type { AllocRow, PortfolioDetail, PortfolioSummary } from "@/lib/types";
import type { VizPageProps, VizPalette, VizSettings } from "@/lib/viz/types";
import { VizPill, VizSurface, type VizExplainPrompt } from "@/components/viz/engine/VizSurface";
import { VizCanvas } from "@/components/viz/engine/VizCanvas";
import { VIZ_PALETTES, materialProps } from "@/lib/viz/presets";
import { cn } from "@/lib/format";
import { MiniEmpty, MiniError, MiniLoading, OverlayCard } from "./miniShared";
import AllocationArmillaryScene from "./scenes/AllocationArmillaryScene";

function classColor(label: string, palette: VizPalette, index: number): string {
  const l = label.toLowerCase();
  if (l.includes("cash")) return palette.neutral;
  if (l.includes("equit")) return palette.accent;
  if (l.includes("crypto")) return palette.accent2;
  if (l.includes("commodit")) return palette.hot;
  if (l.includes("forex") || l.includes("currenc")) return palette.cool;
  if (l.includes("bond") || l.includes("fixed")) return palette.up;
  if (l.includes("index")) return palette.cool;
  const cycle = [palette.accent, palette.cool, palette.accent2, palette.up, palette.hot, palette.neutral];
  return cycle[index % cycle.length];
}

function fmtMoneyCompact(value: number | null | undefined, currency = "USD"): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 }).format(value);
  } catch {
    return value.toLocaleString("en-US", { maximumFractionDigits: 0 });
  }
}

export function MiniAllocation({ compact = false, className, portfolioId }: VizPageProps) {
  const list = useApi<PortfolioSummary[]>("/api/portfolios", [], { refreshMs: 60000 });
  const [chosenId, setChosenId] = useState<number | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [systemReduced, setSystemReduced] = useState(false);

  useEffect(() => {
    const rows = list.data;
    if (!rows) return;
    setChosenId((prev) => {
      if (portfolioId != null && rows.some((r) => r.id === portfolioId)) return portfolioId;
      return prev !== null && rows.some((r) => r.id === prev) ? prev : rows[0]?.id ?? null;
    });
  }, [list.data, portfolioId]);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setSystemReduced(mq.matches);
    on();
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);

  const detail = useApi<PortfolioDetail>(
    chosenId !== null ? `/api/portfolios/${chosenId}` : null,
    [chosenId],
    { refreshMs: 60000 },
  );
  const d = detail.data && detail.data.id === chosenId ? detail.data : null;
  const classes = useMemo<AllocRow[]>(() => d?.allocation?.by_class ?? [], [d]);

  useEffect(() => {
    if (classes.length === 0) return;
    setSelected((prev) => (prev && classes.some((c) => c.label === prev) ? prev : classes[0].label));
  }, [classes]);

  const selectedInfo = classes.find((c) => c.label === selected) ?? classes[0] ?? null;
  const noPortfolios = !list.loading && !list.error && Array.isArray(list.data) && list.data.length === 0;
  const loadingAny = (list.loading && !list.data) || (chosenId !== null && detail.loading && !d);
  const errorAny = list.error && !list.data ? list.error : detail.error && !d ? detail.error : null;

  useScreenReporter(
    "viz-mini-allocation",
    useMemo(
      () => ({
        visualization: "Allocation Orb",
        widgets: ["Portfolio"],
        symbols: d?.holdings?.slice(0, 6).map((h) => h.symbol),
        data_source: d ? (d.is_demo ? "Includes simulated demo prices" : "Provider quotes") : undefined,
        note: d ? `${d.name} · ${classes.map((c) => `${c.label} ${c.weight_pct.toFixed(1)}%`).join(", ")}` : undefined,
      }),
      [d, classes],
    ),
  );

  const explainPrompts: VizExplainPrompt[] = useMemo(
    () => [
      {
        label: "Explain this allocation",
        prompt: d
          ? `Explain the allocation of the portfolio "${d.name}": ${classes.map((c) => `${c.label} ${c.weight_pct.toFixed(1)}%`).join(", ")}. Discuss concentration, cash weight and the main risks. Some prices may be simulated demo data, labelled in the app.`
          : "Explain what an allocation view shows once a portfolio with transactions exists. Do not invent holdings.",
      },
      {
        label: "Which exposure is largest?",
        prompt: d
          ? `In the portfolio "${d.name}", the largest allocation bucket is ${selectedInfo ? `${selectedInfo.label} at ${selectedInfo.weight_pct.toFixed(1)}%` : "unknown"}. What does this mean for concentration and risk?`
          : "Explain how to read asset-class weights in a portfolio allocation view.",
      },
    ],
    [d, classes, selectedInfo],
  );

  const fallback = classes.length > 0 ? (
    <div className="flex h-full flex-col gap-1 overflow-auto p-2.5">
      {classes.map((c) => (
        <button
          key={c.label}
          type="button"
          onClick={() => setSelected(c.label)}
          className={cn(
            "flex items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-left text-[11px] transition-colors",
            c.label === selectedInfo?.label ? "border-[#c6f75a]/50 bg-[#c6f75a]/10 text-white" : "border-white/10 bg-white/[0.03] text-[#dfe8ee] hover:border-white/25",
          )}
        >
          <span className="truncate font-medium">{c.label}</span>
          <span className="num shrink-0 text-[10.5px] text-[#9fb2c3]">{c.weight_pct.toFixed(1)}%</span>
        </button>
      ))}
    </div>
  ) : null;

  return (
    <div className={cn(compact ? "h-full min-h-0" : "", className)}>
      <VizSurface
        vizId="mini-allocation"
        title="Allocation Orb"
        kicker="Compact 3D · Portfolio"
        compact={compact}
        stageClassName={compact ? undefined : "h-[440px] sm:h-[520px]"}
        meta={
          d ? (
            <>
              <VizPill tone={d.is_demo ? "warn" : "up"}>{d.is_demo ? "Demo prices included" : "Provider quotes"}</VizPill>
              {!compact && <span className="text-[10px] text-[#7f93a8]">{d.base_currency}</span>}
            </>
          ) : null
        }
        explainPrompts={explainPrompts}
        fallback={fallback}
      >
        {({ settings, reducedMotion, active, resetSignal }) => (
          <div className="relative h-full w-full">
            {loadingAny ? (
              <MiniLoading label="Loading portfolio…" />
            ) : errorAny ? (
              <MiniError message={errorAny} onRetry={() => { list.refetch(); detail.refetch(); }} />
            ) : noPortfolios ? (
              <MiniEmpty
                title="No portfolio yet"
                body="Allocation Orb uses your tracked holdings. Add transactions in Portfolio to build one."
                href="/portfolio"
                cta="Open Portfolio"
              />
            ) : d && classes.length > 0 ? (
              <>
                <AllocationArmillaryScene
                  rows={classes}
                  selected={selectedInfo?.label ?? null}
                  onSelect={setSelected}
                  settings={settings}
                  reducedMotion={reducedMotion || systemReduced}
                  active={active}
                  resetSignal={resetSignal}
                />

                {/* Header read-out */}
                <div className="pointer-events-none absolute left-2 top-2 z-20 max-w-[66%]">
                  <OverlayCard>
                    <p className="truncate text-[11.5px] font-medium">{d.name}</p>
                    <p className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-[10px] text-[#8fa5b8]">
                      <span className="num text-[11.5px] text-[#dfe8ee]">{fmtMoneyCompact(d.total_value, d.base_currency)}</span>
                      <span>total</span>
                      {selectedInfo && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1">
                            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: classColor(selectedInfo.label, VIZ_PALETTES[settings.palette], classes.findIndex((c) => c.label === selectedInfo.label)) }} aria-hidden="true" />
                            {selectedInfo.label} {selectedInfo.weight_pct.toFixed(1)}%
                          </span>
                        </>
                      )}
                    </p>
                  </OverlayCard>
                </div>

                {/* Class chips (clickable) */}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-wrap gap-1 bg-gradient-to-t from-black/55 to-transparent px-2 pb-2 pt-6">
                  {classes.map((c) => {
                    const on = c.label === selectedInfo?.label;
                    const color = classColor(c.label, VIZ_PALETTES[settings.palette], classes.findIndex((x) => x.label === c.label));
                    return (
                      <button
                        key={c.label}
                        type="button"
                        onClick={() => setSelected(c.label)}
                        aria-pressed={on}
                        className={cn(
                          "pointer-events-auto inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9.5px] font-medium backdrop-blur-sm transition-colors",
                          on ? "border-white/35 bg-[#0b1828]/90 text-white" : "border-white/10 bg-[#060d18]/70 text-[#a9bac9] hover:text-white",
                        )}
                      >
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
                        {c.label} <span className="num opacity-80">{c.weight_pct.toFixed(0)}%</span>
                      </button>
                    );
                  })}
                </div>
              </>
            ) : chosenId === null ? (
              <MiniLoading label="Loading portfolio…" />
            ) : (
              <MiniEmpty
                title="No allocation to show"
                body="This portfolio has no positive market values yet. Record a transaction to see its allocation."
                href="/portfolio"
                cta="Open Portfolio"
              />
            )}
          </div>
        )}
      </VizSurface>
    </div>
  );
}

export default MiniAllocation;
