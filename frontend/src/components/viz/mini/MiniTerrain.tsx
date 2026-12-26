"use client";

/** Terrain Strip — compact 3D market terrain (cumulative return surface, colour = return). */
import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import type { ThreeEvent } from "@react-three/fiber";
import { useApi } from "@/lib/hooks";
import { useScreenReporter } from "@/lib/screen";
import type { TerrainAsset, TerrainResponse, VizPageProps, VizPalette, VizSettings } from "@/lib/viz/types";
import { DataStatusChip, VizSurface, type VizExplainPrompt } from "@/components/viz/engine/VizSurface";
import { VizCanvas } from "@/components/viz/engine/VizCanvas";
import { VIZ_PALETTES, fmtSigned, materialProps } from "@/lib/viz/presets";
import { cn } from "@/lib/format";
import { LegendDots, MiniError, MiniLoading, MiniSeg, OverlayCard } from "./miniShared";
import TerrainStripScene from "./scenes/TerrainStripScene";

type TerrainUniverse = "indices" | "crypto";

const DAYS = 30;
type HoverCell = { a: number; t: number };

export function MiniTerrain({ compact = false, className }: VizPageProps) {
  const [universe, setUniverse] = useState<TerrainUniverse>("indices");
  const { data, loading, error, refetch } = useApi<TerrainResponse>(
    `/api/viz/terrain?universe=${universe}&days=${DAYS}`,
    [universe],
    { refreshMs: 60000 },
  );
  const [hover, setHover] = useState<HoverCell | null>(null);
  const [selected, setSelected] = useState(0);

  const assets = useMemo(() => data?.assets ?? [], [data]);
  const dates = data?.dates ?? [];

  useEffect(() => {
    setSelected(0);
    setHover(null);
  }, [data]);

  const selectedIndex = Math.min(selected, Math.max(0, assets.length - 1));
  const selectedAsset = assets[selectedIndex] ?? null;
  const hoverAsset = hover ? assets[hover.a] ?? null : null;
  const hoverDate = hover && dates[hover.t] ? dates[hover.t].slice(5) : "";

  const ranked = useMemo(() => assets.slice().sort((a, b) => b.returns_pct - a.returns_pct), [assets]);
  const leader = ranked[0] ?? null;
  const laggard = ranked[ranked.length - 1] ?? null;
  const universeLabel = universe === "crypto" ? "crypto" : "indices";

  useScreenReporter(
    "viz-mini-terrain",
    useMemo(
      () => ({
        visualization: "Terrain Strip",
        layers: ["Height: cumulative return", "Colour: cumulative return"],
        period: `${DAYS} sessions`,
        filters: [universeLabel],
        symbol: selectedAsset?.symbol,
        data_source: data?.data_status?.label,
      }),
      [universeLabel, selectedAsset?.symbol, data?.data_status?.label],
    ),
  );

  const explainPrompts: VizExplainPrompt[] = useMemo(
    () => [
      {
        label: "Explain this terrain",
        prompt: `Explain the Terrain Strip for ${universeLabel} over ${DAYS} sessions. Height and colour show cumulative return from the first day; time runs left to right and assets front to back.${leader ? ` The strongest asset is ${leader.symbol} (${fmtSigned(leader.returns_pct)}) and the weakest is ${laggard?.symbol} (${fmtSigned(laggard?.returns_pct)}).` : ""} Where are the main peaks and drawdowns?`,
      },
      {
        label: "Which assets show the most stress?",
        prompt: `In the ${universeLabel} terrain over ${DAYS} sessions, which assets show the deepest drawdowns or highest realised volatility? Use the terrain's cumulative returns and volatility figures.`,
      },
    ],
    [universeLabel, leader, laggard],
  );

  const fallback = ranked.length > 0 ? (
    <div className="flex h-full flex-col gap-1 overflow-auto p-2.5">
      {ranked.slice(0, 8).map((a) => (
        <div key={a.symbol} className="flex items-center justify-between gap-2 rounded-md border border-white/10 bg-white/[0.03] px-2 py-1.5 text-[11px]">
          <span className="truncate font-medium text-[#dfe8ee]">{a.symbol}</span>
          <span className="num shrink-0" style={{ color: a.returns_pct >= 0 ? "#b8f24a" : "#ff5c8f" }}>{fmtSigned(a.returns_pct)}</span>
        </div>
      ))}
    </div>
  ) : null;

  return (
    <div className={cn(compact ? "h-full min-h-0" : "", className)}>
      <VizSurface
        vizId="mini-terrain"
        title="Terrain Strip"
        kicker="Compact 3D · Market terrain"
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
                { id: "indices", name: "Indices" },
                { id: "crypto", name: "Crypto" },
              ]}
            />
          ) : undefined
        }
      >
        {({ settings, reducedMotion, active, resetSignal }) => {
          const palette = VIZ_PALETTES[settings.palette];
          const readout = hoverAsset && hover
            ? { symbol: hoverAsset.symbol, pct: (hoverAsset.series[hover.t] ?? 100) - 100, tag: hoverDate || "hover" }
            : selectedAsset
            ? { symbol: selectedAsset.symbol, pct: selectedAsset.returns_pct, tag: "latest" }
            : null;
          return (
            <div className="relative h-full w-full">
              {loading && !data ? (
                <MiniLoading label="Building terrain…" />
              ) : error && !data ? (
                <MiniError message={error} onRetry={refetch} />
              ) : data && assets.length > 0 ? (
                <>
                  <TerrainStripScene
                    assets={assets}
                    selected={selectedIndex}
                    hover={hover}
                    onHover={setHover}
                    onSelect={setSelected}
                    settings={settings}
                    reducedMotion={reducedMotion}
                    active={active}
                    resetSignal={resetSignal}
                  />

                  {readout && (
                    <div className="pointer-events-none absolute left-2 top-2 z-20 max-w-[66%]">
                      <OverlayCard>
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-mono text-[11.5px] font-semibold">{readout.symbol}</span>
                          <span className="truncate text-[9.5px] text-[#8fa5b8]">{hoverAsset ? hoverDate : "latest"}</span>
                        </div>
                        <div className="mt-0.5 flex items-baseline gap-1.5">
                          <span className="num text-[12.5px]" style={{ color: readout.pct >= 0 ? palette.up : palette.down }}>{fmtSigned(readout.pct)}</span>
                          <span className="text-[9.5px] text-[#8fa5b8]">vs start</span>
                        </div>
                      </OverlayCard>
                    </div>
                  )}

                  <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 bg-gradient-to-t from-black/55 to-transparent px-2.5 pb-1.5 pt-5">
                    <LegendDots
                      items={[
                        { color: palette.up, label: "Positive" },
                        { color: palette.down, label: "Negative" },
                      ]}
                    />
                    <span className="text-[9.5px] text-[#8fa5b8]">height = cumulative return · {DAYS} sessions</span>
                  </div>
                </>
              ) : data ? (
                <MiniError message={data.note || "No history for this universe."} onRetry={refetch} />
              ) : null}
            </div>
          );
        }}
      </VizSurface>
    </div>
  );
}

export default MiniTerrain;
