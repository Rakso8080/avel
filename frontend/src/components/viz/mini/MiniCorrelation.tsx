"use client";

/** Compact Correlation Web — small 3D correlation cluster for cross-asset or crypto sets. */
import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import type { ThreeEvent } from "@react-three/fiber";
import { useApi } from "@/lib/hooks";
import { useScreenReporter } from "@/lib/screen";
import type { CorrelationResponse, VizPageProps, VizPalette, VizSettings } from "@/lib/viz/types";
import { DataStatusChip, VizSurface, type VizExplainPrompt } from "@/components/viz/engine/VizSurface";
import { VizCanvas } from "@/components/viz/engine/VizCanvas";
import { VIZ_PALETTES, fmtCorr, materialProps } from "@/lib/viz/presets";
import { cn } from "@/lib/format";
import { correlationLayout3D, strongestPairs, topCorrelations } from "./miniLayout";
import CorrelationWebScene from "./scenes/CorrelationWebScene";
import { LegendDots, MiniError, MiniLoading, MiniSeg, OverlayCard } from "./miniShared";

type Universe = "cross" | "crypto";

const CRYPTO_SET = ["BTC", "ETH", "SOL", "BNB", "XRP", "ADA", "DOGE", "LTC"];
const CROSS_SET = ["SPX", "NDX", "NVDA", "AAPL", "XOM", "BTC", "ETH", "XAUUSD", "EURUSD", "US10Y"];
const CRYPTO_IDS = new Set([...CRYPTO_SET, "AVAX", "LINK"]);

function initialUniverse(initialSymbol?: string): Universe {
  return initialSymbol && CRYPTO_IDS.has(initialSymbol.toUpperCase()) ? "crypto" : "cross";
}

function symbolsFor(universe: Universe, initialSymbol?: string): string[] {
  if (universe === "crypto") return [...CRYPTO_SET];
  const base = [...CROSS_SET];
  const sym = initialSymbol?.toUpperCase();
  if (sym && /^[A-Z0-9.]{1,10}$/.test(sym) && !base.includes(sym)) base[base.length - 1] = sym;
  return base;
}

function classColor(assetClass: string, palette: VizPalette): string {
  switch (assetClass) {
    case "crypto":
      return palette.accent2;
    case "index":
      return palette.cool;
    case "equity":
      return palette.accent;
    case "forex":
      return palette.up;
    case "commodity":
      return palette.hot;
    case "bond":
      return palette.neutral;
    default:
      return palette.neutral;
  }
}

export function MiniCorrelation({ compact = false, initialSymbol, className }: VizPageProps) {
  const [universe, setUniverse] = useState<Universe>(() => initialUniverse(initialSymbol));
  const symbols = useMemo(() => symbolsFor(universe, initialSymbol), [universe, initialSymbol]);
  const key = symbols.join(",");
  const { data, loading, error, refetch } = useApi<CorrelationResponse>(
    `/api/viz/correlation?symbols=${encodeURIComponent(key)}&days=90`,
    [key],
    { refreshMs: 120000 },
  );
  const [selected, setSelected] = useState<string | null>(null);

  // Follow the workspace asset across universes (crypto asset -> crypto set).
  useEffect(() => {
    if (!initialSymbol) return;
    const next = initialUniverse(initialSymbol);
    setUniverse((prev) => (prev === next ? prev : next));
  }, [initialSymbol]);

  const usable = useMemo(() => data?.symbols ?? [], [data]);
  const matrix = useMemo(() => data?.matrix ?? [], [data]);
  const symList = useMemo(() => usable.map((s) => s.symbol), [usable]);
  const positions = useMemo(() => correlationLayout3D(matrix), [matrix]);

  useEffect(() => {
    if (usable.length === 0) return;
    setSelected((prev) => {
      if (prev && usable.some((s) => s.symbol === prev)) return prev;
      const wanted = initialSymbol?.toUpperCase();
      if (wanted && usable.some((s) => s.symbol === wanted)) return wanted;
      return usable[0].symbol;
    });
  }, [usable, initialSymbol]);

  const selectedSymbol = selected && symList.includes(selected) ? selected : symList[0] ?? null;
  const selectedInfo = usable.find((s) => s.symbol === selectedSymbol) ?? null;
  const topLinks = useMemo(
    () => (selectedSymbol ? topCorrelations(symList, matrix, selectedSymbol, 3) : []),
    [symList, matrix, selectedSymbol],
  );
  const strongPairs = useMemo(() => strongestPairs(symList, matrix, 6, 0), [symList, matrix]);
  const hasStrongLinks = useMemo(() => strongestPairs(symList, matrix, 6, 0.55).length >= 6, [symList, matrix]);

  const universeLabel = universe === "crypto" ? "Crypto" : "Cross-asset";

  useScreenReporter(
    "viz-mini-correlation",
    useMemo(
      () => ({
        visualization: "Compact Correlation Web",
        symbols: symList.length ? symList : undefined,
        period: "90 sessions",
        layers: ["Links |ρ| ≥ 0.55", `Universe: ${universeLabel}`],
        filters: [universeLabel],
        data_source: data?.data_status?.label,
      }),
      [symList, universeLabel, data?.data_status?.label],
    ),
  );

  const explainPrompts: VizExplainPrompt[] = useMemo(
    () => [
      {
        label: "Explain what I am seeing",
        prompt: `In the Compact Correlation Web (${universeLabel} universe: ${symList.join(", ") || "loading"}; 90 sessions of daily returns), the selected asset is ${selectedSymbol ?? "none"}. Explain its strongest positive and negative correlations and what they mean for diversification. Correlation is not causation.`,
      },
      {
        label: "Which links are strongest?",
        prompt: `Which pairs in this correlation view move together most strongly and which move against each other? Summarise the main clusters. The universe is ${universeLabel}: ${symList.join(", ")}.`,
      },
      {
        label: "What changed versus the previous window?",
        prompt: `Which pairs show the largest correlation changes versus the previous 90-session window${data?.changes?.[0] ? ` (largest in this view: ${data.changes[0].a}/${data.changes[0].b} ${data.changes[0].direction} by ${data.changes[0].delta})` : ""}? Explain that correlation changes are not predictions.`,
      },
    ],
    [universeLabel, symList, selectedSymbol, data?.changes],
  );

  const fallback = data && strongPairs.length > 0 ? (
    <div className="flex h-full flex-col gap-1 overflow-auto p-2.5">
      {strongPairs.map((p) => (
        <div key={`${p.a}-${p.b}`} className="flex items-center justify-between gap-2 rounded-md border border-white/10 bg-white/[0.03] px-2 py-1.5 text-[11px]">
          <span className="truncate font-medium text-[#dfe8ee]">
            {p.a} <span className="text-[#7f93a8]">↔</span> {p.b}
          </span>
          <span className="num shrink-0" style={{ color: p.rho >= 0 ? "#b8f24a" : "#ff5c8f" }}>{fmtCorr(p.rho)}</span>
        </div>
      ))}
    </div>
  ) : data ? (
    <MiniError message={data.note} />
  ) : null;

  return (
    <div className={cn(compact ? "h-full min-h-0" : "", className)}>
      <VizSurface
        vizId="mini-correlation"
        title="Correlation Web"
        kicker="Compact 3D · Financial networks"
        compact={compact}
        stageClassName={compact ? undefined : "h-[440px] sm:h-[520px]"}
        meta={<DataStatusChip status={data?.data_status} compact />}
        explainPrompts={explainPrompts}
        fallback={fallback}
        controls={
          !compact ? (
            <MiniSeg
              label="Universe"
              value={universe}
              onChange={setUniverse}
              options={[
                { id: "cross", name: "Cross-asset" },
                { id: "crypto", name: "Crypto" },
              ]}
            />
          ) : undefined
        }
      >
        {({ settings, reducedMotion, active, resetSignal }) => (
          <div className="relative h-full w-full">
            {loading && !data ? (
              <MiniLoading label="Loading correlations…" />
            ) : error && !data ? (
              <MiniError message={error} onRetry={refetch} />
            ) : data && usable.length >= 2 && matrix.length > 0 ? (
              <>
                <CorrelationWebScene
                  symbols={usable}
                  matrix={matrix}
                  positions={positions}
                  selected={selectedSymbol}
                  onSelect={setSelected}
                  settings={settings}
                  reducedMotion={reducedMotion}
                  active={active}
                  resetSignal={resetSignal}
                />
                {selectedInfo && (
                  <div className="pointer-events-none absolute left-2 top-2 z-20 max-w-[68%]">
                    <OverlayCard>
                      <div className="flex items-baseline gap-1.5">
                        <span className="font-mono text-[11.5px] font-semibold">{selectedInfo.symbol}</span>
                        <span className="truncate text-[10px] text-[#8fa5b8]">{selectedInfo.class_label}</span>
                      </div>
                      {topLinks.length > 0 ? (
                        <div className="mt-0.5 flex flex-col gap-0.5">
                          {topLinks.slice(0, 2).map((l) => (
                            <div key={l.symbol} className="flex items-center justify-between gap-2 text-[10px]">
                              <span className="text-[#a9bac9]">{l.symbol}</span>
                              <span className="num" style={{ color: l.rho >= 0 ? VIZ_PALETTES[settings.palette].up : VIZ_PALETTES[settings.palette].down }}>
                                {l.rho > 0 ? "+" : ""}{fmtCorr(l.rho)}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-0.5 text-[9.5px] text-[#8fa5b8]">Co-movement unavailable</p>
                      )}
                    </OverlayCard>
                  </div>
                )}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 bg-gradient-to-t from-black/55 to-transparent px-2.5 pb-1.5 pt-5">
                  <LegendDots
                    items={[
                      { color: VIZ_PALETTES[settings.palette].up, label: "Positive" },
                      { color: VIZ_PALETTES[settings.palette].down, label: "Negative" },
                    ]}
                  />
                  <span className="text-[9.5px] text-[#8fa5b8]">
                    Distance ≈ 1 − ρ · {hasStrongLinks ? "links |ρ| ≥ 0.55" : "top pairs"} · 90 sessions
                  </span>
                </div>
              </>
            ) : data ? (
              <MiniError message={data.note || "Not enough aligned history for this window."} onRetry={refetch} />
            ) : null}
          </div>
        )}
      </VizSurface>
    </div>
  );
}

export default MiniCorrelation;
