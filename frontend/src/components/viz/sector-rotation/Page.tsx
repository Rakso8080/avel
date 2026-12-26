"use client";

/**
 * Sector Rotation Universe — flagship visualization page (vizId "sector-rotation").
 *
 * Data: GET /api/viz/sectors (equal-weight sector returns, breadth, relative
 * strength vs SPX and RRG-style quadrants computed on the backend from daily
 * candles). The 3D scene lives in ./Scene, mapping and formatting helpers in
 * ./layout, so the tower positions, colours, overlays and tables always agree.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, BarChart3, Loader2, RefreshCw } from "lucide-react";
import { useApi } from "@/lib/hooks";
import { useScreenReporter } from "@/lib/screen";
import { cn, fmtDate } from "@/lib/format";
import { VIZ_PALETTES } from "@/lib/viz/presets";
import type { SectorRow, SectorsResponse, VizPageProps, VizPalette } from "@/lib/viz/types";
import { DataStatusChip, VizPill, VizSurface, type VizExplainPrompt } from "@/components/viz/engine/VizSurface";
import SectorScene from "./Scene";
import {
  QUADRANT_INFO,
  QUADRANT_ORDER,
  buildSectorLayout,
  countByQuadrant,
  plainPct,
  quadrantColour,
  quadrantOf,
  signedPct,
  signedPp,
  type ColourMode,
} from "./layout";

const SEG_ON = "bg-[#c6f75a]/85 text-[#061019]";
const SEG_OFF = "text-[#93a6ba] hover:text-white";

const QUAD_TEXT: Record<string, string> = {
  Leading: "text-up",
  Weakening: "text-accent-2",
  Improving: "text-info",
  Lagging: "text-down",
  Unknown: "text-muted",
};

const QUAD_DOT: Record<string, string> = {
  Leading: "bg-up",
  Weakening: "bg-accent-2",
  Improving: "bg-info",
  Lagging: "bg-down",
  Unknown: "bg-muted",
};

const COLOUR_MODES: { id: ColourMode; label: string; hint: string }[] = [
  { id: "quadrant", label: "Quadrant", hint: "Colour = RRG quadrant from 1M relative strength and momentum change" },
  { id: "day", label: "Day move", hint: "Colour = average 1-day sector return" },
];

/* ── Stage overlays ───────────────────────────────────────────────────────── */

function StageLegend({
  data,
  colourMode,
  palette,
  loading,
  compact,
  counts,
  maxAbs1m,
}: {
  data: SectorsResponse;
  colourMode: ColourMode;
  palette: VizPalette;
  loading: boolean;
  compact: boolean;
  counts: Record<string, number>;
  maxAbs1m: number;
}) {
  if (compact) {
    return (
      <div className="pointer-events-none absolute bottom-2 left-2 z-20 max-w-[82%] rounded-md border border-white/10 bg-[#060d18]/74 px-2 py-1 text-[9.5px] text-[#a9bac9] backdrop-blur-sm">
        <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <span>Colour: {colourMode === "quadrant" ? "RRG quadrant" : "1-day move"}</span>
          <span className="text-[#5c7186]" aria-hidden="true">·</span>
          <span>Height: 1M return</span>
          {data.data_status.demo > 0 && (
            <span className="inline-flex items-center gap-1 text-[#e2c58a]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#ffb056]" aria-hidden="true" /> demo
            </span>
          )}
        </span>
      </div>
    );
  }
  return (
    <div className="pointer-events-none absolute left-3 top-3 z-20 hidden w-[238px] rounded-xl border border-white/10 bg-[#060d18]/80 p-3 backdrop-blur-md sm:block">
      <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]">
        Colour · {colourMode === "quadrant" ? "RRG quadrant" : "1-day move"}
      </p>
      {colourMode === "quadrant" ? (
        <ul className="mt-1.5 space-y-1">
          {QUADRANT_ORDER.map((q) => (
            <li key={q} className="flex items-center justify-between gap-2 text-[10.5px]">
              <span className="flex items-center gap-1.5 text-[#dbe5ed]">
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: quadrantColour(q, palette) }} aria-hidden="true" />
                {q}
              </span>
              <span className="num text-[#8fa5b8]">{counts[q] ?? 0}</span>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="mt-1.5 space-y-1 text-[10.5px] text-[#dbe5ed]">
          <li className="flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: palette.up }} aria-hidden="true" /> Positive day move
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: palette.down }} aria-hidden="true" /> Negative day move
          </li>
          <li className="flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: palette.neutral }} aria-hidden="true" /> Flat or unavailable
          </li>
        </ul>
      )}
      <div className="mt-2.5 border-t border-white/[0.08] pt-2">
        <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]">Height</p>
        <p className="mt-0.5 text-[10.5px] text-[#dbe5ed]">1-month return · equal-weight sector</p>
        <p className="num text-[10px] text-[#8fa5b8]">
          −{maxAbs1m.toFixed(1)}% … +{maxAbs1m.toFixed(1)}%
        </p>
      </div>
      <p className="mt-2 text-[9.5px] leading-snug text-[#7f93a8]">
        Across: relative strength vs {data.benchmark.symbol} (1M). Depth: momentum change (1M RS minus 1W RS; far = positive). Negative bars hang below the glass floor.
      </p>
      {data.data_status.demo > 0 && (
        <p className="mt-1.5 flex items-center gap-1.5 text-[9.5px] text-[#a9bac9]">
          <span className="h-1.5 w-1.5 rounded-full bg-[#ffb056]" aria-hidden="true" /> Includes simulated demo data
        </p>
      )}
      {loading && (
        <p className="mt-1.5 flex items-center gap-1.5 text-[10px] text-[#c6f75a]">
          <Loader2 size={10} className="animate-spin" /> Updating…
        </p>
      )}
    </div>
  );
}

function StageReadout({
  row,
  mode,
  palette,
  compact,
}: {
  row: SectorRow;
  mode: "hover" | "selected";
  palette: VizPalette;
  compact: boolean;
}) {
  const q = quadrantOf(row.quadrant);
  const badge = quadrantColour(q, palette);
  if (compact) {
    return (
      <div className="pointer-events-none absolute right-2 top-2 z-20 max-w-[74%] rounded-lg border border-white/10 bg-[#060d18]/86 px-2 py-1.5 backdrop-blur-md">
        <div className="flex items-center gap-1.5 text-[10.5px] text-[#e9eff4]">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: badge }} aria-hidden="true" />
          <span className="truncate font-medium">{row.sector}</span>
          <span className={cn("num shrink-0", (row.returns["1m"] ?? 0) >= 0 ? "text-[#8ee9c7]" : "text-[#ffb0aa]")}>{signedPct(row.returns["1m"], 1)}</span>
        </div>
        <p className="mt-0.5 truncate text-[9.5px] text-[#8fa5b8]">
          {q} · RS {signedPp(row.relative_strength_1m, 1)}
        </p>
      </div>
    );
  }
  return (
    <div className="pointer-events-none absolute right-3 top-3 z-20 w-[238px] rounded-xl border border-white/10 bg-[#060d18]/82 p-3 backdrop-blur-md">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]">{mode === "hover" ? "Hovering" : "Selected sector"}</p>
        <span className="inline-flex items-center gap-1.5 text-[10px] font-medium" style={{ color: badge }}>
          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: badge }} aria-hidden="true" />
          {q}
        </span>
      </div>
      <p className="mt-1 truncate text-[13px] font-medium text-[#f1f5f8]">{row.sector}</p>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-white/[0.08] pt-2">
        <div>
          <dt className="text-[9px] uppercase tracking-[0.12em] text-[#7f93a8]">1M return</dt>
          <dd className={cn("num mt-0.5 text-[14px]", (row.returns["1m"] ?? 0) >= 0 ? "text-[#8ee9c7]" : "text-[#ffb0aa]")}>{signedPct(row.returns["1m"], 2)}</dd>
        </div>
        <div>
          <dt className="text-[9px] uppercase tracking-[0.12em] text-[#7f93a8]">Day move</dt>
          <dd className={cn("num mt-0.5 text-[14px]", (row.returns["1d"] ?? 0) >= 0 ? "text-[#8ee9c7]" : "text-[#ffb0aa]")}>{signedPct(row.returns["1d"], 2)}</dd>
        </div>
        <div>
          <dt className="text-[9px] uppercase tracking-[0.12em] text-[#7f93a8]">RS · 1M</dt>
          <dd className="num mt-0.5 text-[12px] text-[#e4edf4]">{signedPp(row.relative_strength_1m, 2)}</dd>
        </div>
        <div>
          <dt className="text-[9px] uppercase tracking-[0.12em] text-[#7f93a8]">Momentum</dt>
          <dd className="num mt-0.5 text-[12px] text-[#e4edf4]">{signedPp(row.momentum_change, 2)}</dd>
        </div>
      </dl>
      <div className="mt-2 border-t border-white/[0.08] pt-2">
        <div className="flex items-baseline justify-between text-[10px] text-[#8fa5b8]">
          <span>Breadth · up today</span>
          <span className="num text-[#dbe5ed]">{plainPct(row.breadth_pct, 0)}</span>
        </div>
        <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/10">
          <div className="h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, row.breadth_pct))}%`, backgroundColor: badge }} />
        </div>
      </div>
      <p className="mt-1.5 text-[9.5px] text-[#7f93a8]">
        {row.count} member stock{row.count === 1 ? "" : "s"} · click a tower to pin it
      </p>
    </div>
  );
}

/* ── Small helpers for the supporting panels ──────────────────────────────── */

function PctCell({ value, digits = 1, pp = false }: { value: number | null | undefined; digits?: number; pp?: boolean }) {
  if (value === null || value === undefined || !Number.isFinite(value)) return <td className="r num text-muted">—</td>;
  return (
    <td className={cn("r num", value > 0 ? "up" : value < 0 ? "down" : "text-muted")}>
      {pp ? signedPp(value, digits) : signedPct(value, digits)}
    </td>
  );
}

/* ── Page ─────────────────────────────────────────────────────────────────── */

export default function SectorRotationPage({ compact = false, initialSymbol, className }: VizPageProps) {
  const [colourMode, setColourMode] = useState<ColourMode>("quadrant");
  const [selectedSector, setSelectedSector] = useState<string | null>(null);
  const [hoveredSector, setHoveredSector] = useState<string | null>(null);
  const appliedInitial = useRef<string | null>(null);

  const { data, loading, error, refetch } = useApi<SectorsResponse>("/api/viz/sectors", [], { refreshMs: 120000 });
  const sectors = useMemo(() => data?.sectors ?? [], [data]);
  const sectorsKey = useMemo(() => sectors.map((s) => s.sector).join("|"), [sectors]);

  /* Keep the selection valid; default to the 1-month leader; follow an external asset if it belongs to a sector. */
  useEffect(() => {
    if (sectors.length === 0) {
      setSelectedSector(null);
      appliedInitial.current = null;
      return;
    }
    setSelectedSector((prev) => {
      const wanted = initialSymbol ? initialSymbol.trim().toUpperCase() : null;
      if (wanted && appliedInitial.current !== wanted) {
        appliedInitial.current = wanted;
        const owner = sectors.find((s) => (s.members ?? []).some((m) => m.toUpperCase() === wanted));
        if (owner) return owner.sector;
      }
      if (!wanted) appliedInitial.current = null;
      if (prev && sectors.some((s) => s.sector === prev)) return prev;
      const leader = [...sectors].sort((a, b) => (b.returns?.["1m"] ?? -Infinity) - (a.returns?.["1m"] ?? -Infinity))[0];
      return leader ? leader.sector : null;
    });
  }, [sectors, initialSymbol]);

  useEffect(() => {
    setHoveredSector(null);
  }, [sectorsKey]);

  const layout = useMemo(() => buildSectorLayout(sectors), [sectors]);
  const counts = useMemo(() => countByQuadrant(sectors), [sectors]);

  const activeSector = selectedSector ? sectors.find((s) => s.sector === selectedSector) ?? null : null;
  const hoverRow = hoveredSector ? sectors.find((s) => s.sector === hoveredSector) ?? null : null;
  const readout = hoverRow ?? activeSector;
  const readoutMode: "hover" | "selected" = hoverRow ? "hover" : "selected";

  const handleSelect = useCallback((sector: string | null) => {
    setSelectedSector(sector);
    setHoveredSector(null);
  }, []);

  const handleHover = useCallback((sector: string | null) => setHoveredSector(sector), []);

  const askAI = useCallback((prompt: string) => {
    window.dispatchEvent(new CustomEvent("avel:assistant", { detail: { prompt, auto: true } }));
  }, []);

  /* ── AI prompts built from the live view state ──────────────────────────── */

  const explainPrompts: VizExplainPrompt[] = useMemo(() => {
    const bench = data?.benchmark.symbol ?? "SPX";
    const modeText = colourMode === "quadrant" ? "RRG quadrant" : "1-day move";
    const demoNote = data && data.data_status.demo > 0 ? " Demo-labelled inputs are simulated; say so where it matters." : "";
    const first: VizExplainPrompt = {
      label: "Explain this rotation picture",
      prompt: `Explain the Sector Rotation Universe for US equity sectors versus the ${bench}. Colour mode is "${modeText}", tower height is the equal-weight 1-month sector return, horizontal position is relative strength versus ${bench} over 1 month, and depth is the momentum change (1-month relative strength minus 1-week relative strength). Which sectors are leading, weakening, improving or lagging? Make clear that quadrants describe past behaviour, not forecasts.${demoNote}`,
    };
    const second: VizExplainPrompt = {
      label: "Rotation, breadth and what changed",
      prompt: `Using the sector rotation data for US equity sectors versus ${bench}, explain which sectors have improving or weakening momentum versus the prior week, how breadth looks in each sector, and what changed most recently. Do not invent data.${demoNote}`,
    };
    const third: VizExplainPrompt = activeSector
      ? {
          label: `Drill into ${activeSector.sector}`,
          prompt: `Explain ${activeSector.sector} in this sector rotation view: 1-month return ${signedPct(activeSector.returns?.["1m"], 2)}, relative strength versus ${bench} ${signedPp(activeSector.relative_strength_1m, 2)}, momentum change ${signedPp(activeSector.momentum_change, 2)}, day move ${signedPct(activeSector.returns?.["1d"], 2)}, breadth ${plainPct(activeSector.breadth_pct, 1)} of ${activeSector.count} member stocks positive on the day, quadrant ${quadrantOf(activeSector.quadrant)}. Leaders: ${
            activeSector.leaders.map((l) => `${l.symbol} (1M ${signedPct(l.returns?.["1m"], 1)})`).join(", ") || "none"
          }. What are the main risks and what should I check next? State that this describes past behaviour.${demoNote}`,
        }
      : {
          label: "Compare leaders and laggards",
          prompt: `Compare the leading and lagging US equity sectors in this sector rotation view versus ${bench}. What do relative strength, momentum change and breadth show? State clearly that this is based on past data, not a forecast.${demoNote}`,
        };
    return [first, second, third];
  }, [data, colourMode, activeSector]);

  /* ── Screen context for Screen Intelligence ─────────────────────────────── */

  useScreenReporter(
    "viz-sector-rotation",
    useMemo(
      () => ({
        visualization: "Sector Rotation Universe",
        period: `1M relative strength vs ${data?.benchmark.symbol ?? "SPX"} · 1W momentum change`,
        layers: [`Colour: ${colourMode === "quadrant" ? "RRG quadrant" : "1-day move"}`, "Height: 1-month return"],
        indicator: "Relative strength vs benchmark",
        data_source: data?.data_status?.label,
        note: readout
          ? `${readoutMode === "hover" ? "Hovering" : "Selected"} sector: ${readout.sector} (${quadrantOf(readout.quadrant)}, 1M ${signedPct(readout.returns?.["1m"], 2)}, RS ${signedPp(readout.relative_strength_1m, 2)})`
          : undefined,
      }),
      [data?.benchmark.symbol, data?.data_status?.label, colourMode, readout, readoutMode],
    ),
  );

  /* ── Controls ───────────────────────────────────────────────────────────── */

  const controls = (
    <>
      <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-white/[0.03] p-0.5" role="group" aria-label="Tower colour mode">
        {COLOUR_MODES.map((opt) => (
          <button
            key={opt.id}
            type="button"
            title={opt.hint}
            aria-pressed={colourMode === opt.id}
            onClick={() => setColourMode(opt.id)}
            className={cn("rounded-md px-2 py-1 text-[11px] font-medium transition-colors", colourMode === opt.id ? SEG_ON : SEG_OFF)}
          >
            {opt.label}
          </button>
        ))}
      </div>
      {!compact && data && (
        <span className="ml-auto hidden items-center gap-1.5 text-[10.5px] text-[#7f93a8] xl:flex">
          <BarChart3 size={12} /> {sectors.length} sector{sectors.length === 1 ? "" : "s"} · {data.data_status.total} member stocks · vs {data.benchmark.symbol}
        </span>
      )}
    </>
  );

  /* ── WebGL-off fallback: same sectors as a table ────────────────────────── */

  const fallback = data && sectors.length > 0 ? (
    <div className="flex h-full flex-col overflow-hidden p-3">
      <p className="mb-2 text-[11px] leading-relaxed text-[#93a6ba]">
        The 3D quadrant arena needs WebGL. The same sector data is here as a table — select a sector to inspect it.
      </p>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full text-left text-[11.5px] text-[#dbe5ed]">
          <thead className="text-[9.5px] uppercase tracking-[0.12em] text-[#7f93a8]">
            <tr>
              <th className="px-2 py-1.5">Sector</th>
              <th className="px-2 py-1.5 text-right">1M</th>
              <th className="px-2 py-1.5 text-right">RS 1M</th>
              <th className="px-2 py-1.5">Quadrant</th>
            </tr>
          </thead>
          <tbody>
            {sectors.map((s) => {
              const q = quadrantOf(s.quadrant);
              return (
                <tr key={s.sector} className={cn("border-t border-white/[0.06]", selectedSector === s.sector && "bg-white/[0.05]")}>
                  <td className="px-2 py-1.5">
                    <button type="button" onClick={() => handleSelect(s.sector)} className="text-left font-medium hover:text-white">
                      {s.sector}
                    </button>
                  </td>
                  <td className={cn("num px-2 py-1.5 text-right", (s.returns?.["1m"] ?? 0) >= 0 ? "text-[#8ee9c7]" : "text-[#ffb0aa]")}>{signedPct(s.returns?.["1m"], 1)}</td>
                  <td className="num px-2 py-1.5 text-right">{signedPp(s.relative_strength_1m, 1)}</td>
                  <td className="px-2 py-1.5 text-[#a9bac9]">{q}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  ) : null;

  /* ── Surface ────────────────────────────────────────────────────────────── */

  const surface = (
    <VizSurface
      vizId="sector-rotation"
      title="Sector Rotation Universe"
      kicker="Financial Networks · Relative strength"
      compact={compact}
      stageClassName={compact ? undefined : "h-[500px] sm:h-[570px] lg:h-[610px]"}
      onResetView={() => setHoveredSector(null)}
      meta={
        <>
          <DataStatusChip status={data?.data_status} />
          {data && <VizPill tone="accent">vs {data.benchmark.symbol}</VizPill>}
        </>
      }
      controls={controls}
      explainPrompts={explainPrompts}
      fallback={fallback}
    >
      {({ settings, reducedMotion, active, resetSignal, compact: isCompact }) => {
        const palette = VIZ_PALETTES[settings.palette];
        return (
          <div className="relative h-full w-full">
            {!data ? (
              error ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
                  <BarChart3 size={22} className="text-[#ffb056]" />
                  <p className="text-[13px] font-medium text-[#eef4f8]">Sector rotation snapshot unavailable</p>
                  <p className="max-w-sm text-[12px] leading-relaxed text-[#93a6ba]">{error}</p>
                  <button
                    type="button"
                    onClick={refetch}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-[11.5px] text-[#dfe8ee] hover:bg-white/[0.06]"
                  >
                    <RefreshCw size={12} /> Try again
                  </button>
                </div>
              ) : (
                <div className="flex h-full items-center justify-center gap-2.5 text-[12px] text-[#93a6ba]" role="status">
                  <Loader2 size={15} className="animate-spin" /> Loading sector rotation…
                </div>
              )
            ) : sectors.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
                <BarChart3 size={22} className="text-[#ffb056]" />
                <p className="text-[13px] font-medium text-[#eef4f8]">No sector data for this snapshot</p>
                <p className="max-w-sm text-[12px] leading-relaxed text-[#93a6ba]">
                  The backend returned no sectors with usable history. Try again when market data is available.
                </p>
                <button
                  type="button"
                  onClick={refetch}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-[11.5px] text-[#dfe8ee] hover:bg-white/[0.06]"
                >
                  <RefreshCw size={12} /> Refresh
                </button>
              </div>
            ) : (
              <>
                <SectorScene
                  data={data}
                  settings={settings}
                  reducedMotion={reducedMotion}
                  active={active}
                  resetSignal={resetSignal}
                  compact={isCompact}
                  colourMode={colourMode}
                  selectedSector={activeSector?.sector ?? null}
                  hoveredSector={hoveredSector}
                  onHover={handleHover}
                  onSelect={handleSelect}
                />

                <StageLegend
                  data={data}
                  colourMode={colourMode}
                  palette={palette}
                  loading={loading}
                  compact={isCompact}
                  counts={counts}
                  maxAbs1m={layout.maxAbs1m}
                />

                {readout && <StageReadout row={readout} mode={readoutMode} palette={palette} compact={isCompact} />}
              </>
            )}
          </div>
        );
      }}
    </VizSurface>
  );

  if (compact) {
    return <div className={cn("h-full min-h-0", className)}>{surface}</div>;
  }

  /* ── Supporting panels below the stage (full page) ──────────────────────── */

  const benchmark = data?.benchmark;
  const activeQuadrant = activeSector ? quadrantOf(activeSector.quadrant) : null;

  return (
    <div className={cn("space-y-5", className)}>
      {surface}

      {data && sectors.length > 0 && benchmark && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
          {/* Sector map */}
          <section className="card overflow-hidden">
            <div className="flex flex-wrap items-end justify-between gap-2 border-b border-line/70 px-4 py-3.5 sm:px-5">
              <div>
                <p className="kicker">Sector map</p>
                <h2 className="mt-0.5 font-display text-[1.25rem] leading-tight">US equity sectors vs {benchmark.symbol}</h2>
              </div>
              <span className="text-[11px] text-muted">As of {fmtDate(data.as_of, { withTime: true })}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="ed-table">
                <thead>
                  <tr>
                    <th>Sector</th>
                    <th className="r">1D</th>
                    <th className="r">1W</th>
                    <th className="r">1M</th>
                    <th className="r">3M</th>
                    <th className="r">RS · 1M</th>
                    <th>Quadrant</th>
                    <th className="r">Breadth</th>
                  </tr>
                </thead>
                <tbody>
                  {sectors.map((s) => {
                    const q = quadrantOf(s.quadrant);
                    const selected = selectedSector === s.sector;
                    return (
                      <tr
                        key={s.sector}
                        className={cn("cursor-pointer transition-colors", selected && "bg-accent/[0.06]")}
                        onClick={() => handleSelect(s.sector)}
                      >
                        <td>
                          <button
                            type="button"
                            aria-pressed={selected}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSelect(s.sector);
                            }}
                            className="text-left"
                          >
                            <span className="flex items-center gap-2 text-[12.5px] font-medium text-ink">
                              <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", QUAD_DOT[q])} aria-hidden="true" />
                              {s.sector}
                            </span>
                            <span className="mt-0.5 block pl-3.5 text-[10.5px] text-muted">
                              {s.count} stock{s.count === 1 ? "" : "s"}
                              {s.etf ? ` · ${s.etf}` : ""}
                            </span>
                          </button>
                        </td>
                        <PctCell value={s.returns?.["1d"]} />
                        <PctCell value={s.returns?.["1w"]} />
                        <PctCell value={s.returns?.["1m"]} />
                        <PctCell value={s.returns?.["3m"]} />
                        <PctCell value={s.relative_strength_1m} pp />
                        <td>
                          <span className={cn("text-[11.5px] font-medium", QUAD_TEXT[q])}>{q}</span>
                        </td>
                        <td className="r">
                          <span className="num text-[11.5px] text-ink">{plainPct(s.breadth_pct, 0)}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="border-t border-line/60 px-4 py-2.5 text-[11px] leading-relaxed text-muted sm:px-5">
              Returns are equal-weight averages of member stocks from daily candles. RS is the sector return minus the {benchmark.symbol} return; momentum is the 1M RS minus the 1W RS. Click a row to pin it on the arena.
            </p>
          </section>

          {/* Right column */}
          <div className="space-y-4">
            <section className="card p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <p className="kicker">Selected sector</p>
                {activeQuadrant && (
                  <span className={cn("inline-flex items-center gap-1.5 text-[11px] font-medium", QUAD_TEXT[activeQuadrant])}>
                    <span className={cn("h-1.5 w-1.5 rounded-full", QUAD_DOT[activeQuadrant])} aria-hidden="true" />
                    {activeQuadrant}
                  </span>
                )}
              </div>

              {activeSector && activeQuadrant ? (
                <>
                  <h2 className="mt-1 font-display text-[1.35rem] leading-tight">{activeSector.sector}</h2>
                  <p className="mt-2 text-[12.5px] leading-relaxed text-muted">{QUADRANT_INFO[activeQuadrant].description}</p>

                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-line/60 pt-3">
                    <div>
                      <dt className="kicker">1-month return</dt>
                      <dd className={cn("num mt-0.5 text-[15px]", (activeSector.returns?.["1m"] ?? 0) > 0 ? "up" : (activeSector.returns?.["1m"] ?? 0) < 0 ? "down" : "text-ink")}>
                        {signedPct(activeSector.returns?.["1m"], 2)}
                      </dd>
                    </div>
                    <div>
                      <dt className="kicker">Relative strength · 1M</dt>
                      <dd className="num mt-0.5 text-[15px] text-ink">{signedPp(activeSector.relative_strength_1m, 2)}</dd>
                    </div>
                    <div>
                      <dt className="kicker">Momentum change</dt>
                      <dd className="num mt-0.5 text-[13px] text-ink">{signedPp(activeSector.momentum_change, 2)}</dd>
                    </div>
                    <div>
                      <dt className="kicker">Day move</dt>
                      <dd className={cn("num mt-0.5 text-[13px]", (activeSector.returns?.["1d"] ?? 0) > 0 ? "up" : (activeSector.returns?.["1d"] ?? 0) < 0 ? "down" : "text-ink")}>
                        {signedPct(activeSector.returns?.["1d"], 2)}
                      </dd>
                    </div>
                  </dl>

                  <div className="mt-3.5">
                    <div className="flex items-baseline justify-between gap-2 text-[11px] text-muted">
                      <span>Breadth · members up today</span>
                      <span className="num text-ink">
                        {plainPct(activeSector.breadth_pct, 0)} ({Math.round((activeSector.breadth_pct / 100) * activeSector.count)} of {activeSector.count})
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2">
                      <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(0, Math.min(100, activeSector.breadth_pct))}%` }} />
                    </div>
                  </div>

                  {activeSector.leaders.length > 0 && (
                    <div className="mt-4">
                      <p className="kicker mb-1.5">Leaders · 1-month return</p>
                      <ul className="space-y-1.5">
                        {activeSector.leaders.map((l) => (
                          <li key={l.symbol} className="flex items-center justify-between gap-3 text-[12px]">
                            <span className="min-w-0 truncate">
                              <Link href={`/terminal?symbol=${encodeURIComponent(l.symbol)}`} className="font-mono font-semibold text-ink hover:text-accent">
                                {l.symbol}
                              </Link>
                              <span className="ml-2 text-muted">{l.name}</span>
                            </span>
                            <span className="flex shrink-0 items-center gap-3">
                              <span className={cn("num", (l.returns?.["1m"] ?? 0) >= 0 ? "up" : "down")}>{signedPct(l.returns?.["1m"], 1)}</span>
                              <span className={cn("num text-[11px]", (l.change_pct ?? 0) >= 0 ? "up" : "down")} title="1-day change">
                                {signedPct(l.change_pct, 2)}
                              </span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {activeSector.members.length > 0 && (
                    <div className="mt-3.5">
                      <p className="kicker mb-1.5">Members ({activeSector.members.length})</p>
                      <div className="flex flex-wrap gap-1">
                        {activeSector.members.map((m) => (
                          <span key={m} className="rounded-full border border-line/70 bg-surface/60 px-2 py-0.5 font-mono text-[10.5px] text-muted">
                            {m}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => askAI(explainPrompts[2].prompt)}>
                      Ask AI about this sector
                    </button>
                    <Link href="/visualizations/network" className="btn btn-sm">
                      Open asset network <ArrowUpRight size={12} />
                    </Link>
                  </div>
                </>
              ) : (
                <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
                  Select a tower in the arena or a row in the sector map to inspect its quadrant, breadth and leaders.
                </p>
              )}
            </section>

            {/* Benchmark + method */}
            <section className="card p-4 sm:p-5">
              <p className="kicker">Benchmark &amp; method</p>
              <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium text-ink">
                    {benchmark.name} <span className="font-mono text-[11.5px] text-muted">{benchmark.symbol}</span>
                  </p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted">
                    <span className={cn("h-1.5 w-1.5 rounded-full", benchmark.is_demo ? "bg-warn" : "bg-up")} aria-hidden="true" />
                    {benchmark.is_demo ? "Simulated demo benchmark candles" : benchmark.source_label || "Benchmark daily candles"}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px]">
                  {(["1d", "1w", "1m", "3m"] as const).map((k) => (
                    <span key={k} className="inline-flex items-baseline gap-1">
                      <span className="text-[10px] uppercase tracking-[0.1em] text-muted">{k}</span>
                      <span className={cn("num", (benchmark.returns?.[k] ?? 0) > 0 ? "up" : (benchmark.returns?.[k] ?? 0) < 0 ? "down" : "text-muted")}>
                        {signedPct(benchmark.returns?.[k], 1)}
                      </span>
                    </span>
                  ))}
                </div>
              </div>

              <ul className="mt-3 space-y-1.5 border-t border-line/60 pt-3 text-[12px] leading-relaxed text-muted">
                {data.methodology.map((line, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent/70" aria-hidden="true" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-[11.5px] leading-relaxed text-muted">{data.note}</p>
              <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <span className={cn("h-1.5 w-1.5 rounded-full", data.data_status.live > 0 ? "bg-up" : "bg-warn")} aria-hidden="true" />
                  {data.data_status.label}
                </span>
                <span aria-hidden="true">·</span>
                <span>As of {fmtDate(data.as_of, { withTime: true })}</span>
              </p>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
