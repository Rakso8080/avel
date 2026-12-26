"use client";

/** Sector Ring — compact ring of 3D pillars for sector 1M returns and rotation quadrants. */
import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import type { ThreeEvent } from "@react-three/fiber";
import { useApi } from "@/lib/hooks";
import { useScreenReporter } from "@/lib/screen";
import type { SectorsResponse, SectorRow, VizPageProps, VizPalette, VizSettings } from "@/lib/viz/types";
import { DataStatusChip, VizSurface, type VizExplainPrompt } from "@/components/viz/engine/VizSurface";
import { VizCanvas } from "@/components/viz/engine/VizCanvas";
import { VIZ_PALETTES, fmtSigned, materialProps } from "@/lib/viz/presets";
import { cn } from "@/lib/format";
import { LegendDots, MiniError, MiniLoading, OverlayCard } from "./miniShared";
import SectorColumnScene from "./scenes/SectorColumnScene";

function quadrantColor(quadrant: string, palette: VizPalette): string {
  switch (quadrant) {
    case "Leading":
      return palette.up;
    case "Weakening":
      return palette.accent2;
    case "Improving":
      return palette.cool;
    case "Lagging":
      return palette.down;
    default:
      return palette.neutral;
  }
}

export function MiniSectors({ compact = false, className }: VizPageProps) {
  const { data, loading, error, refetch } = useApi<SectorsResponse>("/api/viz/sectors", [], { refreshMs: 60000 });
  const sectors = useMemo(() => data?.sectors ?? [], [data]);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    if (sectors.length === 0) return;
    setSelected((prev) => (prev && sectors.some((s) => s.sector === prev) ? prev : sectors[0].sector));
  }, [sectors]);

  const selectedInfo = sectors.find((s) => s.sector === selected) ?? sectors[0] ?? null;
  const leader = useMemo(
    () => (sectors.length ? sectors.slice().sort((a, b) => (b.returns["1m"] ?? -999) - (a.returns["1m"] ?? -999))[0] : null),
    [sectors],
  );
  const laggard = useMemo(
    () => (sectors.length ? sectors.slice().sort((a, b) => (a.returns["1m"] ?? 999) - (b.returns["1m"] ?? 999))[0] : null),
    [sectors],
  );

  useScreenReporter(
    "viz-mini-sectors",
    useMemo(
      () => ({
        visualization: "Sector Ring",
        layers: ["Pillar height: |1M return|", "Colour: rotation quadrant"],
        period: "1M relative strength vs SPX; 1D breadth",
        filters: ["Catalog equity sectors"],
        data_source: data?.data_status?.label,
        note: selectedInfo ? `${selectedInfo.sector}: 1M ${fmtSigned(selectedInfo.returns["1m"])}, ${selectedInfo.quadrant}` : undefined,
      }),
      [selectedInfo, data?.data_status?.label],
    ),
  );

  const explainPrompts: VizExplainPrompt[] = useMemo(
    () => [
      {
        label: "Explain this sector rotation",
        prompt: `Explain the Sector Ring. Pillar height shows the absolute 1-month return and colour shows the RRG-style quadrant versus the S&P 500 (Leading, Weakening, Improving, Lagging).${leader ? ` The strongest 1M sector is ${leader.sector} (${fmtSigned(leader.returns["1m"])}, ${leader.quadrant})` : ""}${laggard ? ` and the weakest is ${laggard.sector} (${fmtSigned(laggard.returns["1m"])}, ${laggard.quadrant}).` : "."} What does this rotation tell us, and what are its limits?`,
      },
      {
        label: "What does the selected sector show?",
        prompt: selectedInfo
          ? `In the Sector Ring, the selected sector is ${selectedInfo.sector}: 1M return ${fmtSigned(selectedInfo.returns["1m"])}, 1D return ${fmtSigned(selectedInfo.returns["1d"])}, relative strength vs SPX ${fmtSigned(selectedInfo.relative_strength_1m)}, momentum change ${fmtSigned(selectedInfo.momentum_change)}, breadth ${selectedInfo.breadth_pct}%, quadrant ${selectedInfo.quadrant}. Explain these figures and name its leaders.`
          : "Explain how to read sector rotation quadrants and breadth.",
      },
    ],
    [leader, laggard, selectedInfo],
  );

  const fallback = sectors.length > 0 ? (
    <div className="flex h-full flex-col gap-1 overflow-auto p-2.5">
      {sectors.map((s) => (
        <button
          key={s.sector}
          type="button"
          onClick={() => setSelected(s.sector)}
          className={cn(
            "flex items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-left text-[11px] transition-colors",
            s.sector === selectedInfo?.sector ? "border-[#c6f75a]/50 bg-[#c6f75a]/10 text-white" : "border-white/10 bg-white/[0.03] text-[#dfe8ee] hover:border-white/25",
          )}
        >
          <span className="truncate font-medium">{s.sector}</span>
          <span className="num shrink-0 text-[10.5px] text-[#9fb2c3]">{fmtSigned(s.returns["1m"])}</span>
        </button>
      ))}
    </div>
  ) : null;

  return (
    <div className={cn(compact ? "h-full min-h-0" : "", className)}>
      <VizSurface
        vizId="mini-sectors"
        title="Sector Ring"
        kicker="Compact 3D · Sector rotation"
        compact={compact}
        stageClassName={compact ? undefined : "h-[440px] sm:h-[520px]"}
        meta={<DataStatusChip status={data?.data_status} compact />}
        explainPrompts={explainPrompts}
        fallback={fallback}
      >
        {({ settings, reducedMotion, active, resetSignal }) => {
          const palette = VIZ_PALETTES[settings.palette];
          const selColor = selectedInfo ? quadrantColor(selectedInfo.quadrant, palette) : palette.neutral;
          return (
            <div className="relative h-full w-full">
              {loading && !data ? (
                <MiniLoading label="Loading sectors…" />
              ) : error && !data ? (
                <MiniError message={error} onRetry={refetch} />
              ) : data && sectors.length > 0 ? (
                <>
                  <SectorColumnScene
                    sectors={sectors}
                    selected={selectedInfo?.sector ?? null}
                    onSelect={setSelected}
                    settings={settings}
                    reducedMotion={reducedMotion}
                    active={active}
                    resetSignal={resetSignal}
                  />

                  {selectedInfo && (
                    <div className="pointer-events-none absolute left-2 top-2 z-20 max-w-[68%]">
                      <OverlayCard>
                        <div className="flex items-center gap-1.5">
                          <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: selColor }} aria-hidden="true" />
                          <span className="truncate text-[11.5px] font-medium">{selectedInfo.sector}</span>
                          <span className="shrink-0 text-[9px] text-[#8fa5b8]">{selectedInfo.quadrant}</span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          <span className="num text-[12.5px]" style={{ color: (selectedInfo.returns["1m"] ?? 0) >= 0 ? palette.up : palette.down }}>
                            {fmtSigned(selectedInfo.returns["1m"])}
                          </span>
                          <span className="text-[9.5px] text-[#8fa5b8]">1M · breadth {selectedInfo.breadth_pct.toFixed(0)}%</span>
                        </div>
                      </OverlayCard>
                    </div>
                  )}

                  <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 bg-gradient-to-t from-black/55 to-transparent px-2.5 pb-1.5 pt-5">
                    <LegendDots
                      items={[
                        { color: palette.up, label: "Leading" },
                        { color: palette.accent2, label: "Weakening" },
                        { color: palette.cool, label: "Improving" },
                        { color: palette.down, label: "Lagging" },
                      ]}
                    />
                  </div>
                </>
              ) : data ? (
                <MiniError message={data.note || "No sector data available."} onRetry={refetch} />
              ) : null}
            </div>
          );
        }}
      </VizSurface>
    </div>
  );
}

export default MiniSectors;
