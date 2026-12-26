"use client";

/**
 * Market Terrain — flagship 3D surface visualization.
 *
 * Data: GET /api/viz/terrain (daily candles aligned across the chosen universe,
 * normalised to 100 at the first date). Height shows cumulative return or
 * 10-session rolling volatility; colour always shows cumulative return.
 * The scene, HUD and tables all read the same grid, so every number matches.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, BarChart3, Loader2, RefreshCw } from "lucide-react";
import { useApi } from "@/lib/hooks";
import { useScreenReporter } from "@/lib/screen";
import { VIZ_PALETTES } from "@/lib/viz/presets";
import type { TerrainAsset, TerrainResponse, VizPageProps } from "@/lib/viz/types";
import { cn, fmtDate, fmtPrice } from "@/lib/format";
import { AreaSpark } from "@/components/editorial";
import { AnimatedNumber } from "@/components/motion";
import { VizCanvas } from "@/components/viz/engine/VizCanvas";
import { DataStatusChip, VizPill, VizSurface, type VizExplainPrompt } from "@/components/viz/engine/VizSurface";
import TerrainScene from "./Scene";
import {
  HEIGHT_OPTIONS,
  UNIVERSE_OPTIONS,
  WINDOW_OPTIONS,
  buildTerrainGrid,
  formatTerrainDate,
  formatTerrainDateLong,
  heightOption,
  heightRangeText,
  plainPct,
  signedPct,
  terrainCell,
  terrainLaggards,
  terrainLeaders,
  universeLabel,
  universeShort,
  type HeightMode,
  type TerrainCell,
  type TerrainGrid,
  type TerrainPick,
} from "./data";

const SELECT_DARK =
  "h-8 rounded-lg border border-white/10 bg-white/[0.04] px-2 text-[11.5px] text-[#dfe8ee] outline-none transition-colors hover:border-white/25 focus:border-[#c6f75a]/60";
const CONTROL_LABEL = "text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]";
const SEG_ON = "bg-[#c6f75a]/85 text-[#061019]";
const SEG_OFF = "text-[#93a6ba] hover:text-white";

/* ── HUD overlays (pure presentational, pointer-events none) ──────────────── */

function TerrainLegend({
  grid,
  palette,
  loading,
  compact,
  demoCount,
}: {
  grid: TerrainGrid;
  palette: (typeof VIZ_PALETTES)[keyof typeof VIZ_PALETTES];
  loading: boolean;
  compact: boolean;
  demoCount: number;
}) {
  if (compact) {
    return (
      <div className="pointer-events-none absolute bottom-2 left-2 z-20 rounded-md border border-white/10 bg-[#060d18]/72 px-2 py-1 text-[9.5px] text-[#a9bac9] backdrop-blur-sm">
        Height: {heightOption(grid.heightMode).short} · Colour: cumulative return
      </div>
    );
  }
  return (
    <div className="pointer-events-none absolute left-3 top-3 z-20 w-[228px] rounded-xl border border-white/10 bg-[#060d18]/78 p-3 backdrop-blur-md">
      <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]">Height</p>
      <p className="mt-0.5 text-[11.5px] text-[#e4edf4]">{heightOption(grid.heightMode).label}</p>
      <p className="num text-[10.5px] text-[#8fa5b8]">{heightRangeText(grid)}</p>
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="num text-[10px] text-[#ffb0aa]">−{grid.retAbsMax.toFixed(1)}%</span>
        <span
          className="h-1.5 flex-1 rounded-full"
          style={{ background: `linear-gradient(90deg, ${palette.down}, #22364a, ${palette.up})` }}
          aria-hidden="true"
        />
        <span className="num text-[10px] text-[#8ee9c7]">+{grid.retAbsMax.toFixed(1)}%</span>
      </div>
      <p className="mt-1 text-[10px] text-[#8fa5b8]">Colour · cumulative return to date</p>
      {demoCount > 0 && (
        <p className="mt-1.5 flex items-center gap-1.5 text-[10px] text-[#a9bac9]">
          <span className="h-1.5 w-1.5 rounded-full bg-[#ffb056]" aria-hidden="true" />
          Includes simulated demo data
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

function TerrainReadout({ cell, compact, mode }: { cell: TerrainCell; compact: boolean; mode: "hover" | "selected" }) {
  if (compact) {
    return (
      <div className="pointer-events-none absolute right-2 top-2 z-20 max-w-[80%] rounded-lg border border-white/10 bg-[#060d18]/84 px-2 py-1.5 backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-[#e9eff4]">
          <span className="font-mono font-semibold">{cell.symbol}</span>
          <span className={cn("num", cell.cumulativeReturn >= 0 ? "text-[#8ee9c7]" : "text-[#ffb0aa]")}>
            {signedPct(cell.cumulativeReturn, 1)}
          </span>
          <span className="num text-[#93a6ba]">{plainPct(cell.rollingVol, 0)} vol</span>
        </div>
      </div>
    );
  }
  return (
    <div className="pointer-events-none absolute right-3 top-3 z-20 w-[232px] rounded-xl border border-white/10 bg-[#060d18]/82 p-3 backdrop-blur-md">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]">
          {mode === "hover" ? "Hovering" : "Selected point"}
        </p>
        {cell.isDemo && (
          <span className="inline-flex items-center gap-1 text-[9.5px] text-[#e2c58e]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#ffb056]" aria-hidden="true" /> Demo
          </span>
        )}
      </div>
      <p className="mt-1 truncate text-[12.5px] font-medium text-[#f1f5f8]">
        {cell.name} <span className="font-mono text-[11px] font-normal text-[#9fb2c3]">{cell.symbol}</span>
      </p>
      <p className="mt-0.5 text-[10.5px] text-[#8fa5b8]">{formatTerrainDateLong(cell.date)}</p>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-white/[0.08] pt-2">
        <div>
          <dt className="text-[9px] uppercase tracking-[0.12em] text-[#7f93a8]">Return to date</dt>
          <dd className={cn("num mt-0.5 text-[13px]", cell.cumulativeReturn >= 0 ? "text-[#8ee9c7]" : "text-[#ffb0aa]")}>
            {signedPct(cell.cumulativeReturn, 2)}
          </dd>
        </div>
        <div>
          <dt className="text-[9px] uppercase tracking-[0.12em] text-[#7f93a8]">Rolling vol (10s)</dt>
          <dd className="num mt-0.5 text-[13px] text-[#f1f5f8]">{plainPct(cell.rollingVol, 1)}</dd>
        </div>
      </dl>
      <p className="mt-1.5 text-[9.5px] leading-snug text-[#7f93a8]">
        {cell.sourceLabel ? `${cell.isDemo ? "Demo generator" : cell.sourceLabel}` : cell.isDemo ? "Simulated demo" : "Daily close"} · {formatTerrainDate(cell.date)}
      </p>
    </div>
  );
}

/* ── WebGL-off fallback: the same assets as a dark table ──────────────────── */

function TerrainTableFallback({
  assets,
  selectedSymbol,
  onSelect,
}: {
  assets: TerrainAsset[];
  selectedSymbol?: string | null;
  onSelect: (symbol: string) => void;
}) {
  const sorted = assets.slice().sort((a, b) => b.returns_pct - a.returns_pct);
  return (
    <div className="flex h-full flex-col overflow-hidden p-3">
      <p className="mb-2 text-[11px] leading-relaxed text-[#93a6ba]">
        The 3D terrain needs WebGL. The same data is here as a table — select an asset to highlight it.
      </p>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full text-left text-[11.5px] text-[#dbe5ed]">
          <thead className="text-[9.5px] uppercase tracking-[0.12em] text-[#7f93a8]">
            <tr>
              <th className="px-2 py-1.5">Asset</th>
              <th className="px-2 py-1.5 text-right">Total</th>
              <th className="px-2 py-1.5 text-right">1D</th>
              <th className="px-2 py-1.5 text-right">Vol</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((a) => (
              <tr key={a.symbol} className={cn("border-t border-white/[0.06]", selectedSymbol === a.symbol && "bg-white/[0.05]")}>
                <td className="px-2 py-1.5">
                  <button type="button" onClick={() => onSelect(a.symbol)} className="text-left hover:text-white">
                    <span className="font-mono font-semibold">{a.symbol}</span>
                    <span className="ml-2 hidden text-[#93a6ba] sm:inline">{a.name}</span>
                    {a.is_demo && <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-[#ffb056] align-middle" title="Simulated demo data" />}
                  </button>
                </td>
                <td className={cn("num px-2 py-1.5 text-right", a.returns_pct >= 0 ? "text-[#8ee9c7]" : "text-[#ffb0aa]")}>{signedPct(a.returns_pct)}</td>
                <td className="num px-2 py-1.5 text-right">{signedPct(a.change_1d_pct)}</td>
                <td className="num px-2 py-1.5 text-right">{plainPct(a.volatility_pct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ── Page ─────────────────────────────────────────────────────────────────── */

export default function MarketTerrainPage({ compact = false, initialSymbol, onSymbolChange, className }: VizPageProps) {
  const [universe, setUniverse] = useState("indices");
  const [days, setDays] = useState<number>(63);
  const [heightMode, setHeightMode] = useState<HeightMode>("returns");
  const [selected, setSelected] = useState<{ symbol: string; col: number } | null>(null);
  const [hoverPick, setHoverPick] = useState<TerrainPick | null>(null);

  const path = `/api/viz/terrain?universe=${encodeURIComponent(universe)}&days=${days}`;
  const { data, loading, error, refetch } = useApi<TerrainResponse>(path, [universe, days], { refreshMs: 120000 });

  const grid = useMemo(
    () => (data && Array.isArray(data.assets) && data.assets.length > 0 ? buildTerrainGrid(data, heightMode) : null),
    [data, heightMode],
  );

  const symbolsKey = data ? data.assets.map((a) => a.symbol).join(",") : "";
  const colsKey = data ? data.dates.length : 0;

  /* Keep the selection valid when data changes (new universe / window) and follow an external asset. */
  useEffect(() => {
    if (!data || !symbolsKey) {
      setSelected(null);
      return;
    }
    const syms = symbolsKey.split(",");
    const cols = Math.max(1, colsKey);
    setSelected((prev) => {
      if (initialSymbol) {
        const wanted = initialSymbol.toUpperCase();
        if (syms.includes(wanted)) {
          if (prev && prev.symbol === wanted) return { symbol: wanted, col: Math.min(Math.max(0, prev.col), cols - 1) };
          return { symbol: wanted, col: cols - 1 };
        }
      }
      if (prev && syms.includes(prev.symbol)) {
        return { symbol: prev.symbol, col: Math.min(Math.max(0, prev.col), cols - 1) };
      }
      return null;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialSymbol, symbolsKey, colsKey]);

  useEffect(() => {
    setHoverPick(null);
  }, [symbolsKey, colsKey, universe, days]);

  const selectedRow = useMemo(() => {
    if (!grid || !selected) return null;
    const idx = grid.assets.findIndex((a) => a.symbol === selected.symbol);
    return idx >= 0 ? idx : null;
  }, [grid, selected]);
  const selectedCol =
    selectedRow !== null && grid && selected ? Math.min(Math.max(0, selected.col), grid.cols - 1) : null;

  const hover = hoverPick && grid && hoverPick.row < grid.rows && hoverPick.col < grid.cols ? hoverPick : null;
  const hoverCell = hover && grid ? terrainCell(grid, hover.row, hover.col) : null;
  const selCell = grid && selectedRow !== null && selectedCol !== null ? terrainCell(grid, selectedRow, selectedCol) : null;
  const activeCell = hoverCell ?? selCell;
  const activeMode: "hover" | "selected" = hoverCell ? "hover" : "selected";
  const selAsset = grid && selectedRow !== null ? grid.assets[selectedRow] : null;

  const activeUniverse = data?.universe ?? universe;
  const activeDays = data?.days ?? days;
  const heightDef = heightOption(heightMode);

  const handleSelect = useCallback(
    (pick: TerrainPick) => {
      if (!grid) return;
      const row = Math.max(0, Math.min(grid.rows - 1, pick.row));
      const col = Math.max(0, Math.min(grid.cols - 1, pick.col));
      const symbol = grid.assets[row]?.symbol;
      if (!symbol) return;
      setSelected({ symbol, col });
      onSymbolChange?.(symbol);
    },
    [grid, onSymbolChange],
  );

  const selectAsset = useCallback(
    (symbol: string, col?: number) => {
      if (!grid) return;
      const row = grid.assets.findIndex((a) => a.symbol === symbol);
      if (row < 0) return;
      const c = Math.max(0, Math.min(grid.cols - 1, col ?? grid.cols - 1));
      setSelected({ symbol, col: c });
      onSymbolChange?.(symbol);
    },
    [grid, onSymbolChange],
  );

  const askAI = useCallback((prompt: string) => {
    window.dispatchEvent(new CustomEvent("avel:assistant", { detail: { prompt, auto: true } }));
  }, []);

  /* ── AI context ────────────────────────────────────────────────────────── */

  useScreenReporter(
    "viz-terrain",
    useMemo(
      () => ({
        visualization: "Market Terrain",
        symbol: selCell?.symbol ?? activeCell?.symbol,
        period: `${activeDays} sessions`,
        layers: [`Height: ${heightDef.label}`, "Colour: cumulative return"],
        filters: [universeLabel(activeUniverse)],
        data_source: data?.data_status?.label,
        note: hoverCell
          ? `Hovering ${hoverCell.symbol} on ${hoverCell.date}: cumulative return ${signedPct(hoverCell.cumulativeReturn)}, rolling 10-session volatility ${plainPct(hoverCell.rollingVol)}`
          : undefined,
      }),
      [selCell?.symbol, activeCell?.symbol, activeDays, heightDef.label, activeUniverse, data?.data_status?.label, hoverCell],
    ),
  );

  const explainPrompts: VizExplainPrompt[] = useMemo(() => {
    const uni = universeLabel(activeUniverse);
    const h = heightDef.label;
    const demoNote = data && data.data_status.demo > 0 ? " Demo-labelled inputs are simulated; say so where it matters." : "";
    const selName = selCell ? `${selCell.name} (${selCell.symbol})` : null;
    return [
      {
        label: "Explain what this terrain shows",
        prompt: `Explain what the Market Terrain shows for ${uni} over ${activeDays} sessions. Height encodes ${h.toLowerCase()} and colour encodes cumulative return. Which assets show the strongest trends, peaks or drawdowns, and where are the main clusters?${demoNote}`,
      },
      {
        label: "Find the volatility risk",
        prompt: `Using the Market Terrain for ${uni} (${activeDays} sessions, height = ${h.toLowerCase()}), which assets show the highest realised volatility and largest drawdowns? What does that mean for risk? Distinguish simulated demo data from live data.`,
      },
      {
        label: "Compare leaders and laggards",
        prompt: `Compare the leaders and laggards on the Market Terrain for ${uni}${selName ? `, starting from ${selName}` : ""}. What stands out about their paths, returns and volatility over the ${activeDays}-session window?`,
      },
    ];
  }, [activeUniverse, activeDays, heightDef.label, selCell, data]);

  /* ── Controls ──────────────────────────────────────────────────────────── */

  const controls = (
    <>
      <label className="flex items-center gap-1.5">
        <span className={CONTROL_LABEL}>Universe</span>
        <select value={universe} onChange={(e) => setUniverse(e.target.value)} className={SELECT_DARK} aria-label="Asset universe">
          {UNIVERSE_OPTIONS.map((u) => (
            <option key={u.id} value={u.id} className="bg-[#0b131f]">
              {u.label}
            </option>
          ))}
        </select>
      </label>
      <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-white/[0.03] p-0.5" role="group" aria-label="Window in trading sessions">
        {WINDOW_OPTIONS.map((w) => (
          <button
            key={w}
            type="button"
            aria-pressed={days === w}
            title={`${w} trading sessions`}
            onClick={() => setDays(w)}
            className={cn("rounded-md px-2 py-1 text-[11px] font-medium transition-colors", days === w ? SEG_ON : SEG_OFF)}
          >
            {w}D
          </button>
        ))}
      </div>
      <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-white/[0.03] p-0.5" role="group" aria-label="Surface height">
        {HEIGHT_OPTIONS.map((h) => (
          <button
            key={h.id}
            type="button"
            aria-pressed={heightMode === h.id}
            title={h.explanation}
            onClick={() => setHeightMode(h.id)}
            className={cn("rounded-md px-2 py-1 text-[11px] font-medium transition-colors", heightMode === h.id ? SEG_ON : SEG_OFF)}
          >
            {h.short}
          </button>
        ))}
      </div>
      {!compact && (
        <span className="ml-auto hidden items-center gap-1.5 text-[10.5px] text-[#7f93a8] xl:flex">
          <BarChart3 size={12} /> {grid ? `${grid.assets.length} assets × ${grid.cols} sessions` : "Daily candles"}
        </span>
      )}
    </>
  );

  /* ── Fallback for WebGL-off / scene errors ─────────────────────────────── */

  const fallback = data && data.assets.length > 0 ? (
    <TerrainTableFallback assets={data.assets} selectedSymbol={selected?.symbol} onSelect={(sym) => selectAsset(sym)} />
  ) : undefined;

  /* ── Surface ───────────────────────────────────────────────────────────── */

  const surface = (
    <VizSurface
      vizId="terrain"
      title="Market Terrain"
      kicker="Market Models · Surface analysis"
      compact={compact}
      stageClassName={compact ? undefined : "h-[460px] sm:h-[540px] lg:h-[590px]"}
      meta={
        <>
          <DataStatusChip status={data?.data_status} />
          {!compact && data && <VizPill tone="neutral">{universeShort(activeUniverse)} · {activeDays} sessions</VizPill>}
          {!compact && selCell && <VizPill tone="accent">{selCell.symbol}</VizPill>}
        </>
      }
      explainPrompts={explainPrompts}
      controls={controls}
      fallback={fallback}
    >
      {({ settings, reducedMotion, active, resetSignal }) => {
        const pal = VIZ_PALETTES[settings.palette];
        return (
          <div className="relative h-full w-full">
            {grid && data ? (
              <>
                <VizCanvas
                  settings={settings}
                  reducedMotion={reducedMotion}
                  active={active}
                  resetSignal={resetSignal}
                  cameraPosition={compact ? [0.35, 4.0, 8.6] : [0.55, 3.8, 8.0]}
                  fov={38}
                  near={0.1}
                  far={90}
                  orbit={{
                    minDistance: 4.2,
                    maxDistance: 16.5,
                    minPolarAngle: 0.22,
                    maxPolarAngle: 1.42,
                    target: [0, -0.12, 0],
                    rotateSpeed: 0.62,
                    zoomSpeed: 0.7,
                    autoRotateSpeed: 0.32,
                  }}
                >
                  <TerrainScene
                    grid={grid}
                    palette={pal}
                    settings={settings}
                    reducedMotion={reducedMotion}
                    compact={compact}
                    selectedRow={selectedRow}
                    selectedCol={selectedCol}
                    hover={hover}
                    onHover={setHoverPick}
                    onSelect={handleSelect}
                  />
                </VizCanvas>

                <TerrainLegend
                  grid={grid}
                  palette={pal}
                  loading={loading}
                  compact={compact}
                  demoCount={data.data_status?.demo ?? 0}
                />
                {activeCell && <TerrainReadout cell={activeCell} compact={compact} mode={activeMode} />}
                {!compact && (
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-gradient-to-t from-black/55 to-transparent px-3 pb-2.5 pt-7 text-[10px] text-[#a9bac9]">
                    <span>Drag to orbit · scroll or pinch to zoom · hover a cell to read it · click to select an asset</span>
                    <span className="hidden sm:inline">
                      {grid.assets.length} assets · {grid.cols} sessions · each cell is one daily close
                    </span>
                  </div>
                )}
              </>
            ) : error ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
                <BarChart3 size={22} className="text-[#ffb056]" />
                <p className="text-[13px] font-medium text-[#eef4f8]">Terrain unavailable</p>
                <p className="max-w-sm text-[12px] leading-relaxed text-[#93a6ba]">{error}</p>
                <button
                  type="button"
                  onClick={refetch}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-[11.5px] text-[#dfe8ee] transition-colors hover:bg-white/[0.06]"
                >
                  <RefreshCw size={12} /> Try again
                </button>
              </div>
            ) : loading ? (
              <div className="flex h-full items-center justify-center gap-2.5 text-[12px] text-[#93a6ba]" role="status">
                <Loader2 size={15} className="animate-spin" /> Building the terrain from daily candles…
              </div>
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
                <BarChart3 size={22} className="text-[#ffb056]" />
                <p className="text-[13px] font-medium text-[#eef4f8]">History unavailable for this universe right now</p>
                <p className="max-w-sm text-[12px] leading-relaxed text-[#93a6ba]">
                  {data?.note ?? "No usable daily candles were returned for this window. Try another universe or window."}
                </p>
                <button
                  type="button"
                  onClick={refetch}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-[11.5px] text-[#dfe8ee] transition-colors hover:bg-white/[0.06]"
                >
                  <RefreshCw size={12} /> Try again
                </button>
              </div>
            )}
          </div>
        );
      }}
    </VizSurface>
  );

  if (compact) {
    return <div className={cn("h-full min-h-0", className)}>{surface}</div>;
  }

  /* ── Supporting panels (non-compact) ───────────────────────────────────── */

  const rankedAssets = (grid ? grid.assets : data?.assets ?? []).slice().sort((a, b) => b.returns_pct - a.returns_pct);

  return (
    <div className={cn("space-y-5", className)}>
      {surface}

      {data && grid && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
          <section className="card overflow-hidden">
            <div className="flex flex-wrap items-end justify-between gap-2 border-b border-line/70 px-4 py-3.5 sm:px-5">
              <div>
                <p className="kicker">Leaderboard · {universeLabel(data.universe)}</p>
                <h2 className="mt-0.5 font-display text-[1.25rem] leading-tight">Assets on the terrain</h2>
              </div>
              <span className="text-[11px] text-muted">
                {data.assets.length} assets · {data.days} sessions · as of {fmtDate(data.as_of, { withTime: true })}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="ed-table">
                <thead>
                  <tr>
                    <th>Asset</th>
                    <th className="r">Total return</th>
                    <th className="r">1D</th>
                    <th className="r">Vol (ann.)</th>
                    <th className="hidden sm:table-cell">Path</th>
                  </tr>
                </thead>
                <tbody>
                  {rankedAssets.map((a) => {
                    const isSel = selected?.symbol === a.symbol;
                    return (
                      <tr key={a.symbol} className={cn("cursor-pointer", isSel && "bg-accent/[0.06]")} onClick={() => selectAsset(a.symbol)}>
                        <td>
                          <button
                            type="button"
                            className="text-left"
                            onClick={(e) => {
                              e.stopPropagation();
                              selectAsset(a.symbol);
                            }}
                            aria-label={`Select ${a.name} (${a.symbol}) on the terrain`}
                          >
                            <span className="sym">{a.symbol}</span>
                            <span className="ml-2 text-[12px] text-muted">{a.name}</span>
                          </button>
                          {a.is_demo && (
                            <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-warn align-middle" title="Simulated demo data" />
                          )}
                        </td>
                        <td className={cn("r num font-medium", a.returns_pct > 0 ? "up" : a.returns_pct < 0 ? "down" : "")}>{signedPct(a.returns_pct)}</td>
                        <td className={cn("r num", (a.change_1d_pct ?? 0) > 0 ? "up" : (a.change_1d_pct ?? 0) < 0 ? "down" : "")}>{signedPct(a.change_1d_pct)}</td>
                        <td className="r num">{plainPct(a.volatility_pct)}</td>
                        <td className="hidden sm:table-cell">
                          <AreaSpark data={a.series} width={72} height={24} tone={a.returns_pct >= 0 ? "up" : "down"} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="border-t border-line/70 px-4 py-2.5 text-[11px] leading-relaxed text-muted sm:px-5">
              Select a row to highlight that asset's path on the terrain. “Vol (ann.)” is the annualised standard deviation of daily returns over the full window from the data layer; the 3D surface's volatility mode uses a 10-session rolling measure instead.
            </div>
          </section>

          <div className="space-y-4">
            <section className="card p-4 sm:p-5">
              <div className="flex items-center justify-between gap-2">
                <p className="kicker">Selected asset</p>
                {selAsset?.is_demo && <span className="chip">Simulated demo</span>}
              </div>
              {selAsset ? (
                <>
                  <h2 className="mt-1 font-display text-[1.3rem] leading-tight">{selAsset.name}</h2>
                  <p className="mt-0.5 text-[11.5px] text-muted">
                    <span className="font-mono font-semibold text-ink">{selAsset.symbol}</span> · {selAsset.sector || selAsset.asset_class} · last {fmtPrice(selAsset.price, selAsset.unit, selAsset.asset_class)}
                  </p>
                  <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <AnimatedNumber
                      value={selAsset.returns_pct}
                      format={(n) => signedPct(n)}
                      className={cn("num text-[1.7rem] font-medium leading-none", selAsset.returns_pct >= 0 ? "up" : "down")}
                    />
                    <span className="text-[11.5px] text-muted">total return · {activeDays} sessions</span>
                  </div>
                  <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line/70 pt-3 text-[12px]">
                    <div>
                      <dt className="kicker">1-day move</dt>
                      <dd className={cn("num mt-1 text-[13.5px]", (selAsset.change_1d_pct ?? 0) >= 0 ? "up" : "down")}>{signedPct(selAsset.change_1d_pct)}</dd>
                    </div>
                    <div>
                      <dt className="kicker">Volatility (window)</dt>
                      <dd className="num mt-1 text-[13.5px]">{plainPct(selAsset.volatility_pct)}</dd>
                    </div>
                    <div>
                      <dt className="kicker">Rolling vol at {selCell ? formatTerrainDate(selCell.date) : "cell"}</dt>
                      <dd className="num mt-1 text-[13.5px]">{plainPct(selCell?.rollingVol, 1)}</dd>
                    </div>
                    <div>
                      <dt className="kicker">Return at {selCell ? formatTerrainDate(selCell.date) : "cell"}</dt>
                      <dd className={cn("num mt-1 text-[13.5px]", (selCell?.cumulativeReturn ?? 0) >= 0 ? "up" : "down")}>{signedPct(selCell?.cumulativeReturn)}</dd>
                    </div>
                  </dl>
                  <p className="mt-3 text-[11px] leading-relaxed text-muted">
                    Source: {selAsset.source_label || (selAsset.is_demo ? "Demo generator" : "Provider")}
                    {selAsset.freshness_label ? ` · ${selAsset.freshness_label}` : ""}. Hover another cell to read it; click to move the selection.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Link href={`/terminal?symbol=${encodeURIComponent(selAsset.symbol)}`} className="btn btn-sm">
                      Open chart <ArrowUpRight size={12} />
                    </Link>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        askAI(
                          `Analyse ${selAsset.name} (${selAsset.symbol}) over the ${activeDays}-session window: trend, drawdowns, realised volatility and what to watch next.`,
                        )
                      }
                    >
                      Ask AI about {selAsset.symbol}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <h2 className="mt-1 font-display text-[1.2rem] leading-tight">Inspect any point</h2>
                  <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
                    Click a cell on the terrain or a row in the table to select an asset. Its daily path is drawn on the surface and its figures appear here. Hover any cell to read the return and rolling volatility at that date.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {terrainLeaders(grid, 2).map((a) => (
                      <button key={a.symbol} type="button" className="chip" onClick={() => selectAsset(a.symbol)}>
                        Leader · {a.symbol} <span className="num up">{signedPct(a.returns_pct, 1)}</span>
                      </button>
                    ))}
                    {terrainLaggards(grid, 1).map((a) => (
                      <button key={a.symbol} type="button" className="chip" onClick={() => selectAsset(a.symbol)}>
                        Laggard · {a.symbol} <span className="num down">{signedPct(a.returns_pct, 1)}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </section>

            <section className="card p-4 sm:p-5">
              <p className="kicker">Method &amp; limits</p>
              <h2 className="mt-1 font-display text-[1.2rem] leading-tight">How the surface is built</h2>
              <ul className="mt-2.5 space-y-2 text-[12.5px] leading-relaxed text-muted">
                {(data.methodology || []).map((line, idx) => (
                  <li key={idx}>{line}</li>
                ))}
                <li>
                  Rolling volatility is computed in your browser from the normalised daily series: sample standard deviation of daily percentage changes over the last 10 sessions, multiplied by √252. Early sessions use the observations available so far.
                </li>
                <li>
                  Height is scaled to the largest value in the current view ({heightDef.label.toLowerCase()}); read exact percentages from the overlays and table. Glow markers flag the three largest absolute movers at the latest date.
                </li>
              </ul>
              <p className="mt-3 text-[11px] leading-relaxed text-muted">{data.note}</p>
              {data.data_status && (
                <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted">
                  <span className={cn("h-1.5 w-1.5 rounded-full", data.data_status.live > 0 ? "bg-up" : "bg-warn")} aria-hidden="true" />
                  {data.data_status.label}
                </p>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
