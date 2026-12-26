"use client";

/**
 * Market Correlation Universe — flagship 3D view of how tracked assets move
 * together. Every number on the page comes from GET /api/viz/correlation:
 * Pearson correlation of aligned daily returns over the chosen window, plus the
 * change against the previous window. Demo data is labelled throughout.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, TrendingDown, TrendingUp } from "lucide-react";
import { useApi } from "@/lib/hooks";
import { useScreenReporter } from "@/lib/screen";
import { useVizSettings } from "@/lib/viz/prefs";
import { VIZ_PALETTES } from "@/lib/viz/presets";
import type { CorrelationResponse, CorrelationSymbol, VizPageProps } from "@/lib/viz/types";
import { DataStatusChip, VizSurface, type VizExplainPrompt } from "@/components/viz/engine/VizSurface";
import { cn, fmtDate } from "@/lib/format";
import CorrelationScene from "./Scene";
import {
  CLASS_LEGEND,
  CORR_THRESHOLDS,
  CORR_UNIVERSES,
  CORR_WINDOWS,
  DEFAULT_UNIVERSE_ID,
  allPairs,
  classColor,
  classGroup,
  correlationsFor,
  embedCorrelation,
  pairsAtOrAbove,
  strongestLinks,
  universeById,
  type CorrThreshold,
  type CorrUniverseId,
  type CorrWindow,
} from "./layout";

const SELECT_DARK =
  "h-8 rounded-lg border border-white/10 bg-white/[0.04] px-2 text-[11.5px] text-[#dfe8ee] outline-none transition-colors hover:border-white/25 focus:border-[#c6f75a]/60";
const CONTROL_LABEL = "text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]";

function signedCorr(rho: number | null | undefined): string {
  if (rho === null || rho === undefined || !Number.isFinite(rho)) return "—";
  return `${rho > 0 ? "+" : ""}${rho.toFixed(2)}`;
}

/** Thin bar whose width and colour show the strength or direction of a correlation. */
function RhoBar({ rho }: { rho: number }) {
  const pct = Math.min(100, Math.max(3, Math.abs(rho) * 100));
  return (
    <span className="block h-1 w-full overflow-hidden rounded-full bg-line/60" aria-hidden="true">
      <span className={cn("block h-full rounded-full", rho >= 0 ? "bg-up" : "bg-down")} style={{ width: `${pct}%` }} />
    </span>
  );
}

function DemoDot({ show }: { show: boolean }) {
  if (!show) return null;
  return <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-warn align-middle" title="Simulated demo data" aria-label="Simulated demo data" />;
}

export default function CorrelationPage({ compact = false, initialSymbol, onSymbolChange, className }: VizPageProps) {
  const { settings } = useVizSettings();
  const pagePalette = VIZ_PALETTES[settings.palette];

  const [universeId, setUniverseId] = useState<CorrUniverseId>(DEFAULT_UNIVERSE_ID);
  const [days, setDays] = useState<CorrWindow>(90);
  const [threshold, setThreshold] = useState<CorrThreshold>(0.15);
  const [selected, setSelected] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);

  const universe = universeById(universeId);
  const path = `/api/viz/correlation?symbols=${encodeURIComponent(universe.symbols.join(","))}&days=${days}`;
  const { data, loading, error, refetch } = useApi<CorrelationResponse>(path, [universeId, days], { refreshMs: 120000 });

  // Optional focus from an embedding workspace: only if it is in the default universe.
  useEffect(() => {
    const sym = (initialSymbol || "").trim().toUpperCase();
    if (!sym) return;
    if (universeById(DEFAULT_UNIVERSE_ID).symbols.includes(sym)) setSelected(sym);
  }, [initialSymbol]);

  const symbols = useMemo<CorrelationSymbol[]>(() => data?.symbols ?? [], [data]);
  const matrix = useMemo<(number | null)[][]>(() => data?.matrix ?? [], [data]);
  const names = useMemo(() => symbols.map((s) => s.symbol), [symbols]);
  const symbolMap = useMemo(() => {
    const map = new Map<string, CorrelationSymbol>();
    for (const s of symbols) map.set(s.symbol, s);
    return map;
  }, [symbols]);

  // Data may briefly belong to the previous universe while the next one loads.
  const dataMatchesUniverse = useMemo(() => {
    if (!data) return false;
    if (data.symbols.length === 0) return false;
    const ok = data.symbols.every((s) => universe.symbols.includes(s.symbol));
    const covered = universe.symbols.every((sym) => data.symbols.some((s) => s.symbol === sym) || data.missing.includes(sym));
    return ok && covered;
  }, [data, universe.symbols]);

  const showData = Boolean(data && dataMatchesUniverse);
  const hasMatrix = Boolean(
    showData && data && data.symbols.length >= 2 && data.matrix.length === data.symbols.length && data.matrix.every((row) => row.length >= data.symbols.length),
  );

  const embedding = useMemo(() => (hasMatrix ? embedCorrelation(names, matrix) : null), [hasMatrix, names, matrix]);
  const positions = embedding?.positions ?? {};

  const validSelected = selected && symbolMap.has(selected) ? selected : null;
  const selectedInfo = validSelected ? symbolMap.get(validSelected) ?? null : null;
  const hoveredInfo = hovered ? symbolMap.get(hovered) ?? null : null;

  const pairs = useMemo(() => (hasMatrix ? pairsAtOrAbove(names, matrix, threshold) : []), [hasMatrix, names, matrix, threshold]);
  const topPairs = useMemo(() => (hasMatrix ? allPairs(names, matrix).slice(0, 10) : []), [hasMatrix, names, matrix]);
  const selectedLinks = useMemo(
    () => (hasMatrix && validSelected ? strongestLinks(names, matrix, validSelected, 5) : null),
    [hasMatrix, validSelected, names, matrix],
  );

  const selectSymbol = useCallback(
    (sym: string | null) => {
      setSelected(sym);
      if (sym) onSymbolChange?.(sym);
    },
    [onSymbolChange],
  );

  const changeUniverse = useCallback((next: CorrUniverseId) => {
    setUniverseId(next);
    setSelected(null);
    setHovered(null);
  }, []);

  const changeWindow = useCallback((next: CorrWindow) => {
    setDays(next);
    setHovered(null);
  }, []);

  /* ── Structured context for Screen Intelligence ─────────────────────────── */

  useScreenReporter(
    "viz-correlation",
    useMemo(
      () => ({
        visualization: "Market Correlation Universe",
        symbols: names.length ? names : universe.symbols,
        symbol: validSelected ?? undefined,
        period: `${days}-session window`,
        layers: [`Links |ρ| ≥ ${threshold.toFixed(2)}`, `Window ${days} sessions`],
        filters: [universe.name],
        data_source: data?.data_status?.label,
        note: hoveredInfo ? `Hovering ${hoveredInfo.symbol} (${hoveredInfo.class_label})` : undefined,
      }),
      [names, universe.symbols, universe.name, validSelected, days, threshold, data?.data_status?.label, hoveredInfo],
    ),
  );

  const explainPrompts: VizExplainPrompt[] = useMemo(() => {
    const list = (names.length ? names : universe.symbols).join(", ");
    const windowDays = data?.window_days || days;
    const priorDays = data?.prior_window_days || days;
    const base = `The Market Correlation Universe shows ${universe.name} (${list}) over a ${windowDays}-session window. Visible links are pairs with |Pearson correlation| at or above ${threshold.toFixed(2)}. `;
    const focus = selectedInfo ? `${selectedInfo.symbol} (${selectedInfo.name})` : null;
    return [
      {
        label: "Explain this correlation structure",
        prompt: `Explain what I am seeing. ${base}Which assets move together, which act as diversifiers, and what are the most important relationships? State clearly that correlation is not causation.`,
      },
      {
        label: "Find the biggest correlation changes",
        prompt: `Which pairs have the largest correlation changes in this view? ${base}Compare the latest window with the previous ${priorDays}-session window. Explain possible reasons without claiming causation.`,
      },
      focus
        ? {
            label: `Find diversifiers for ${focus}`,
            prompt: `If I hold ${focus}, which assets in this ${universe.name} view offer the most diversification and which are most correlated with it? Use the correlation matrix context. ${base}`,
          }
        : {
            label: "Which assets diversify each other?",
            prompt: `Within this ${universe.name} universe, which assets look most like diversifiers for each other, based on the correlation matrix? ${base}`,
          },
    ];
  }, [names, universe.symbols, universe.name, data?.window_days, data?.prior_window_days, days, threshold, selectedInfo]);

  /* ── Controls (stage header) ────────────────────────────────────────────── */

  const segBtn = (active: boolean) =>
    cn(
      "rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
      active ? "bg-[#c6f75a]/85 text-[#061019]" : "text-[#93a6ba] hover:text-white",
    );

  const controls = (
    <>
      <label className="flex min-w-0 items-center gap-1.5">
        <span className={compact ? "sr-only" : CONTROL_LABEL}>Universe</span>
        <select
          value={universeId}
          onChange={(e) => changeUniverse(e.target.value as CorrUniverseId)}
          className={cn(SELECT_DARK, compact ? "max-w-[132px]" : "max-w-[170px]")}
          aria-label="Asset universe"
          title={universe.hint}
        >
          {CORR_UNIVERSES.map((u) => (
            <option key={u.id} value={u.id} className="bg-[#0b131f]">
              {u.name}
            </option>
          ))}
        </select>
      </label>

      <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-white/[0.03] p-0.5" role="group" aria-label="Correlation window">
        <span className={cn(CONTROL_LABEL, compact ? "sr-only" : "hidden pl-1.5 pr-1 sm:inline")}>Window</span>
        {CORR_WINDOWS.map((w) => (
          <button
            key={w}
            type="button"
            title={`Pearson correlation of aligned daily returns over the latest ${w} sessions`}
            aria-pressed={days === w}
            onClick={() => changeWindow(w)}
            className={segBtn(days === w)}
          >
            {w}d
          </button>
        ))}
      </div>

      <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-white/[0.03] p-0.5" role="group" aria-label="Link threshold">
        <span className={cn(CONTROL_LABEL, compact ? "sr-only" : "hidden pl-1.5 pr-1 sm:inline")}>Links |ρ| ≥</span>
        {CORR_THRESHOLDS.map((t) => (
          <button
            key={t}
            type="button"
            title={`Show links for pairs with absolute correlation at or above ${t.toFixed(2)}`}
            aria-pressed={threshold === t}
            onClick={() => setThreshold(t)}
            className={segBtn(threshold === t)}
          >
            {t.toFixed(2)}
          </button>
        ))}
      </div>

      {!compact && <span className="ml-auto hidden text-[10px] text-[#7f93a8] 2xl:inline">{universe.hint}</span>}
    </>
  );

  /* ── WebGL fallback: ranked table with the same data ────────────────────── */

  const fallback = (
    <div className="flex h-full w-full items-start justify-center overflow-auto p-4">
      <div className="w-full max-w-xl">
        <p className="text-[12.5px] font-medium text-[#eef4f8]">The 3D correlation view needs WebGL</p>
        <p className="mt-1 text-[11.5px] leading-relaxed text-[#93a6ba]">
          Every link is still here as a ranked table. {selectedInfo ? `Correlations with ${selectedInfo.symbol}.` : "Strongest links in this view."}
        </p>
        {hasMatrix ? (
          <table className="mt-3 w-full text-left text-[11.5px] text-[#c9d6e2]">
            <thead className="text-[10px] uppercase tracking-[0.12em] text-[#7f93a8]">
              <tr>
                <th className="py-1.5">Pair</th>
                <th className="py-1.5 text-right">ρ</th>
              </tr>
            </thead>
            <tbody>
              {(selectedInfo
                ? correlationsFor(names, matrix, selectedInfo.symbol)
                    .slice(0, 12)
                    .map((c) => ({ a: selectedInfo.symbol, b: c.symbol, rho: c.rho }))
                : topPairs
              ).map((p) => (
                <tr key={`${p.a}-${p.b}`} className="border-t border-white/10">
                  <td className="py-1.5 font-mono">
                    {p.a} ↔ {p.b}
                  </td>
                  <td className={cn("num py-1.5 text-right", p.rho >= 0 ? "text-[#8ee9c7]" : "text-[#ffb0aa]")}>{signedCorr(p.rho)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="mt-3 text-[11.5px] text-[#93a6ba]">Correlation data is loading or unavailable.</p>
        )}
      </div>
    </div>
  );

  /* ── Stage ──────────────────────────────────────────────────────────────── */

  const stageContent = (
    <VizSurface
      vizId="correlation"
      title="Market Correlation Universe"
      kicker="Financial Networks · Co-movement"
      compact={compact}
      stageClassName={compact ? undefined : "h-[480px] sm:h-[560px] lg:h-[590px]"}
      meta={
        <>
          <DataStatusChip status={data?.data_status} />
          {showData && data && !compact && (
            <span className="hidden items-center rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-[#a9bac9] sm:inline-flex">
              {data.window_days} sessions · {symbols.length} assets
            </span>
          )}
        </>
      }
      controls={controls}
      explainPrompts={explainPrompts}
      fallback={fallback}
    >
      {({ settings: s, reducedMotion, active, resetSignal }) => {
        const palette = VIZ_PALETTES[s.palette];
        const presentClasses = CLASS_LEGEND.filter((c) => symbols.some((sym) => classGroup(sym.asset_class) === c.id));

        if (loading && !showData) {
          return (
            <div className="flex h-full items-center justify-center gap-2.5 text-[12px] text-[#93a6ba]" role="status">
              <Loader2 size={15} className="animate-spin" /> Computing correlations…
            </div>
          );
        }
        if (error && !showData) {
          return (
            <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
              <p className="text-[13px] font-medium text-[#eef4f8]">Correlation data unavailable</p>
              <p className="max-w-sm text-[12px] leading-relaxed text-[#93a6ba]">{error}</p>
              <button type="button" onClick={refetch} className="rounded-lg border border-white/15 px-3 py-1.5 text-[11.5px] text-[#dfe8ee] hover:bg-white/[0.06]">
                Try again
              </button>
            </div>
          );
        }
        if (!showData || !data) {
          return (
            <div className="flex h-full items-center justify-center gap-2.5 text-[12px] text-[#93a6ba]" role="status">
              <Loader2 size={15} className="animate-spin" /> Preparing the universe…
            </div>
          );
        }
        if (!hasMatrix) {
          return (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
              <p className="text-[13px] font-medium text-[#eef4f8]">Not enough aligned history</p>
              <p className="max-w-sm text-[12px] leading-relaxed text-[#93a6ba]">
                The correlation matrix needs at least 10 aligned sessions for two or more assets. Try another universe or window.
                {data.missing.length > 0 && ` Unavailable: ${data.missing.join(", ")}.`}
              </p>
            </div>
          );
        }

        const readoutSymbol = hoveredInfo && hoveredInfo.symbol !== validSelected ? hoveredInfo : selectedInfo;
        const readoutIsHover = Boolean(hoveredInfo && hoveredInfo.symbol !== validSelected);
        const closest = selectedLinks?.closest ?? null;
        const stillUpdating = loading;

        return (
          <div className="relative h-full w-full">
            <div className="absolute inset-0 z-0">
              <CorrelationScene
                symbols={symbols}
                matrix={matrix}
                positions={positions}
                threshold={threshold}
                selected={validSelected}
                hovered={hovered}
                settings={s}
                reducedMotion={reducedMotion}
                active={active}
                resetSignal={resetSignal}
                compact={compact}
                onSelect={selectSymbol}
                onHover={setHovered}
              />
            </div>

            {/* Overlay: legend, readout and hint. Pointer-events stay off the canvas. */}
            <div className="pointer-events-none absolute inset-0 z-20 flex flex-col justify-between gap-2 p-2.5 sm:p-3">
              <div className={compact ? "flex flex-col items-start gap-1.5" : "flex items-start justify-between gap-2"}>
                <div className="min-w-0 max-w-full rounded-lg border border-white/10 bg-[#060d18]/75 px-2 py-1.5 backdrop-blur-md">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    {presentClasses.map((item) => (
                      <span key={item.id} className="inline-flex items-center gap-1 text-[10px] leading-none text-[#c3d2df]" title={item.label}>
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: classColor(item.sample, palette) }} aria-hidden="true" />
                        {compact ? item.short : item.label}
                      </span>
                    ))}
                  </div>
                </div>

                {readoutSymbol && (
                  <div
                    className={cn(
                      "rounded-lg border border-white/10 bg-[#060d18]/80 px-2.5 py-1.5 backdrop-blur-md",
                      compact ? "max-w-[88%] self-end" : "max-w-[46%] shrink-0 text-right",
                    )}
                  >
                    <p className="truncate text-[11px] font-medium text-white">
                      <span className="font-mono">{readoutSymbol.symbol}</span>{" "}
                      <span className="font-normal text-[#a9bac9]">· {readoutSymbol.class_label}</span>
                    </p>
                    {readoutIsHover ? (
                      <>
                        <p className="mt-0.5 truncate text-[10px] text-[#9fb2c3]">{readoutSymbol.name}</p>
                        {!compact && <p className="mt-0.5 text-[10px] text-[#7f93a8]">Click to inspect</p>}
                      </>
                    ) : (
                      <p className="mt-0.5 truncate text-[10px] text-[#9fb2c3]">
                        {closest ? (
                          <>
                            Closest link: <span className="font-mono">{closest.symbol}</span>{" "}
                            <span className={cn("num", closest.rho >= 0 ? "text-[#8ee9c7]" : "text-[#ffb0aa]")}>{signedCorr(closest.rho)}</span>
                          </>
                        ) : (
                          "No finite correlation in this window"
                        )}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-end justify-between gap-2">
                <p className="min-w-0 rounded-md bg-black/25 px-2 py-1 text-[10px] leading-snug text-[#a9bac9]">
                  {compact
                    ? `Close = correlated${stillUpdating ? " · updating" : ""}`
                    : `Distance ≈ correlation (d = √(2(1 − ρ))) · ${pairs.length === 0 ? `no pairs at |ρ| ≥ ${threshold.toFixed(2)} — pick a lower threshold to see weaker links` : `${pairs.length} link${pairs.length === 1 ? "" : "s"} at |ρ| ≥ ${threshold.toFixed(2)}`} · drag to orbit, click a node${stillUpdating ? " · updating" : ""}`}
                </p>
                {validSelected && !compact && (
                  <button
                    type="button"
                    onClick={() => selectSymbol(null)}
                    className="pointer-events-auto shrink-0 rounded-md border border-white/15 bg-[#060d18]/80 px-2 py-1 text-[10px] text-[#c3d2df] transition-colors hover:border-white/30 hover:bg-white/10 hover:text-white"
                  >
                    Clear selection
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      }}
    </VizSurface>
  );

  if (compact) {
    return <div className={cn("h-full min-h-0", className)}>{stageContent}</div>;
  }

  /* ── Supporting panels (full page) ──────────────────────────────────────── */

  const rollout = showData && data ? data : null;

  return (
    <div className={cn("space-y-5", className)}>
      {stageContent}

      {rollout && hasMatrix && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          {/* Selected asset or strongest links */}
          <section className="card overflow-hidden">
            <div className="flex flex-wrap items-end justify-between gap-2 border-b border-line/70 px-4 py-3.5 sm:px-5">
              <div className="min-w-0">
                <p className="kicker">{selectedInfo ? "Selected asset" : "Strongest links"}</p>
                <h2 className="mt-0.5 font-display text-[1.25rem] leading-tight">
                  {selectedInfo ? `${selectedInfo.symbol} · ${selectedInfo.name}` : "What moves together"}
                </h2>
                <p className="mt-1 text-[11.5px] leading-relaxed text-muted">
                  {selectedInfo
                    ? `${selectedInfo.class_label}${selectedInfo.sector ? ` · ${selectedInfo.sector}` : ""} · ${selectedInfo.region} · ${rollout.window_days} sessions`
                    : `Top pairs by absolute correlation across the ${universe.name} universe. Click any asset to inspect it in 3D.`}
                </p>
              </div>
              {selectedInfo && (
                <button type="button" className="btn btn-sm" onClick={() => selectSymbol(null)}>
                  Show strongest links
                </button>
              )}
            </div>

            {selectedInfo && selectedLinks ? (
              <div className="grid gap-0 sm:grid-cols-2 sm:divide-x sm:divide-line/60">
                <div className="p-4 sm:p-5">
                  <p className="kicker !text-up">Moves with it</p>
                  {selectedLinks.positive.length === 0 ? (
                    <p className="mt-2 text-[12px] leading-relaxed text-muted">No positive correlations in this window.</p>
                  ) : (
                    <ul className="mt-1.5 space-y-0.5">
                      {selectedLinks.positive.map((link) => {
                        const info = symbolMap.get(link.symbol);
                        return (
                          <li key={link.symbol}>
                            <button
                              type="button"
                              onClick={() => selectSymbol(link.symbol)}
                              className="block w-full rounded-md px-1.5 py-1.5 text-left transition-colors hover:bg-surface-2/60"
                              title={`Inspect ${link.symbol}`}
                            >
                              <span className="flex items-baseline justify-between gap-2">
                                <span className="min-w-0 truncate text-[12px] text-ink">
                                  <span className="font-mono font-semibold">{link.symbol}</span>{" "}
                                  <span className="text-muted">{info?.name ?? ""}</span>
                                </span>
                                <span className="num shrink-0 text-[12px] font-medium up">{signedCorr(link.rho)}</span>
                              </span>
                              <span className="mt-1 flex items-center gap-2">
                                <RhoBar rho={link.rho} />
                                <DemoDot show={Boolean(info?.is_demo)} />
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
                <div className="border-t border-line/60 p-4 sm:border-t-0 sm:p-5">
                  <p className="kicker !text-down">Moves against it</p>
                  {selectedLinks.negative.length === 0 ? (
                    <p className="mt-2 text-[12px] leading-relaxed text-muted">Nothing moved against it in this window.</p>
                  ) : (
                    <ul className="mt-1.5 space-y-0.5">
                      {selectedLinks.negative.map((link) => {
                        const info = symbolMap.get(link.symbol);
                        return (
                          <li key={link.symbol}>
                            <button
                              type="button"
                              onClick={() => selectSymbol(link.symbol)}
                              className="block w-full rounded-md px-1.5 py-1.5 text-left transition-colors hover:bg-surface-2/60"
                              title={`Inspect ${link.symbol}`}
                            >
                              <span className="flex items-baseline justify-between gap-2">
                                <span className="min-w-0 truncate text-[12px] text-ink">
                                  <span className="font-mono font-semibold">{link.symbol}</span>{" "}
                                  <span className="text-muted">{info?.name ?? ""}</span>
                                </span>
                                <span className="num shrink-0 text-[12px] font-medium down">{signedCorr(link.rho)}</span>
                              </span>
                              <span className="mt-1 flex items-center gap-2">
                                <RhoBar rho={link.rho} />
                                <DemoDot show={Boolean(info?.is_demo)} />
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="ed-table">
                    <thead>
                      <tr>
                        <th>Asset pair</th>
                        <th className="r">Correlation</th>
                        <th>Relationship</th>
                        <th className="w-[26%]">Strength</th>
                      </tr>
                    </thead>
                    <tbody>
                      {topPairs.map((p) => {
                        const a = symbolMap.get(p.a);
                        const b = symbolMap.get(p.b);
                        const positive = p.rho >= 0;
                        return (
                          <tr key={`${p.a}-${p.b}`}>
                            <td>
                              <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                <button type="button" onClick={() => selectSymbol(p.a)} className="font-mono text-[12px] font-semibold text-ink underline-offset-2 hover:text-accent hover:underline">
                                  {p.a}
                                </button>
                                <span className="text-muted">↔</span>
                                <button type="button" onClick={() => selectSymbol(p.b)} className="font-mono text-[12px] font-semibold text-ink underline-offset-2 hover:text-accent hover:underline">
                                  {p.b}
                                </button>
                                <DemoDot show={Boolean(a?.is_demo || b?.is_demo)} />
                              </span>
                              <span className="mt-0.5 block truncate text-[10.5px] text-muted">
                                {a?.name ?? p.a} · {b?.name ?? p.b}
                              </span>
                            </td>
                            <td className="r">
                              <span className={cn("num text-[12.5px] font-medium", positive ? "up" : "down")}>{signedCorr(p.rho)}</span>
                            </td>
                            <td>
                              <span className={cn("text-[11.5px]", positive ? "text-up" : "text-down")}>{positive ? "Moves together" : "Moves opposite"}</span>
                            </td>
                            <td>
                              <RhoBar rho={p.rho} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {topPairs.length === 0 && (
                  <p className="px-4 py-4 text-[12.5px] leading-relaxed text-muted sm:px-5">No finite correlations in this window. Try another universe or a longer window.</p>
                )}
                <p className="border-t border-line/60 px-4 py-2.5 text-[10.5px] leading-relaxed text-muted sm:px-5">
                  {pairs.length === 0
                    ? `No pair reaches |ρ| ≥ ${threshold.toFixed(2)} at this threshold. Lower the threshold above the stage to show more links in 3D.`
                    : `${pairs.length} pair${pairs.length === 1 ? "" : "s"} reach |ρ| ≥ ${threshold.toFixed(2)} in the 3D view.`}{" "}
                  Select an asset to see its strongest positive and negative correlations.
                </p>
              </>
            )}
          </section>

          {/* Changes + method */}
          <div className="space-y-4">
            <section className="card overflow-hidden">
              <div className="flex flex-wrap items-end justify-between gap-2 border-b border-line/70 px-4 py-3.5 sm:px-5">
                <div>
                  <p className="kicker">Regime watch</p>
                  <h2 className="mt-0.5 font-display text-[1.2rem] leading-tight">Largest correlation changes</h2>
                </div>
                <span className="text-[10.5px] text-muted">{rollout.prior_window_days >= 12 ? "Latest window vs prior window" : "Prior window unavailable"}</span>
              </div>
              {rollout.changes.length === 0 ? (
                <p className="px-4 py-4 text-[12.5px] leading-relaxed text-muted sm:px-5">
                  There was not enough aligned history before the latest window to compare, or no pair changed. A shorter window gives the comparison more room.
                </p>
              ) : (
                <ul className="divide-y divide-line/50">
                  {rollout.changes.slice(0, 6).map((c) => {
                    const rose = c.delta > 0;
                    const demo = Boolean(symbolMap.get(c.a)?.is_demo || symbolMap.get(c.b)?.is_demo);
                    return (
                      <li key={`${c.a}-${c.b}`}>
                        <button
                          type="button"
                          onClick={() => selectSymbol(c.a)}
                          className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-surface-2/50 sm:px-5"
                          title={`Inspect ${c.a}`}
                        >
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-1.5 truncate text-[12px] text-ink">
                              <span className="font-mono font-semibold">{c.a}</span>
                              <span className="text-muted">↔</span>
                              <span className="font-mono font-semibold">{c.b}</span>
                              <DemoDot show={demo} />
                            </span>
                            <span className="mt-0.5 block text-[11px] text-muted">
                              Previous <span className="num">{signedCorr(c.previous)}</span> → latest <span className="num">{signedCorr(c.recent)}</span>
                            </span>
                          </span>
                          <span
                            className={cn(
                              "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                              rose ? "border-up/35 bg-up/[0.07] text-up" : "border-down/35 bg-down/[0.07] text-down",
                            )}
                          >
                            {rose ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
                            <span className="num">{signedCorr(c.delta)}</span>
                            <span className="sr-only">{rose ? "rose" : "fell"}</span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="border-t border-line/60 px-4 py-2.5 text-[10.5px] leading-relaxed text-muted sm:px-5">
                Change = latest-window correlation minus the previous window. Co-movement can shift with volatility; it does not show cause.
              </p>
            </section>

            <section className="card p-4 sm:p-5">
              <p className="kicker">Method &amp; sources</p>
              <h2 className="mt-1 font-display text-[1.2rem] leading-snug">How to read the universe</h2>
              <ul className="mt-2.5 space-y-2 text-[12.5px] leading-relaxed text-muted">
                <li>
                  <span className="font-medium text-ink">Close nodes move together.</span> Distance is derived from correlation: d = √(2(1 − ρ)).
                </li>
                <li>
                  <span className="font-medium text-ink">Colour shows asset class;</span> green-leaning links are positive correlation, red-leaning links are negative.
                </li>
                <li>
                  <span className="font-medium text-ink">Layout fit:</span> Kruskal stress {embedding ? embedding.stress.toFixed(3) : "—"} (lower means 3D distance follows correlation distance more closely).
                </li>
              </ul>
              <p className="mt-3 text-[12px] leading-relaxed text-muted">{rollout.note}</p>

              <div className="mt-3 rounded-lg border border-line/70 bg-surface-2/40 px-3 py-2 text-[11.5px] leading-relaxed text-muted">
                <p>
                  <span className="font-medium text-ink">Window:</span> latest {rollout.window_days} sessions · prior {rollout.prior_window_days} sessions ·{" "}
                  {rollout.symbols.length} assets
                  {rollout.missing.length > 0 && ` · unavailable: ${rollout.missing.join(", ")}`}.
                </p>
                <p className="mt-1 flex flex-wrap items-center gap-x-1.5">
                  <span className={cn("inline-block h-1.5 w-1.5 rounded-full", rollout.data_status.live > 0 ? "bg-up" : "bg-warn")} aria-hidden="true" />
                  {rollout.data_status.label} · as of {fmtDate(rollout.as_of, { withTime: true })}
                </p>
              </div>

              <details className="mt-3 text-[11.5px] text-muted">
                <summary className="cursor-pointer font-medium text-ink">Sources for each asset</summary>
                <ul className="mt-2 space-y-1">
                  {rollout.symbols.map((s) => (
                    <li key={s.symbol} className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate">
                        <span className="font-mono text-ink">{s.symbol}</span> · {s.source_label}
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5 text-[10.5px]">
                        {s.is_demo ? "Simulated demo" : "Live / delayed"}
                        <DemoDot show={s.is_demo} />
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
