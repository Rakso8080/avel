"use client";

/**
 * Global Intelligence Globe — the flagship 3D Earth inside the visualization
 * system. Reuses the audited WorldGlobe scene and /api/world/overview data, and
 * adds the shared VizSurface frame: appearance presets, fullscreen, AI actions,
 * favourites and screen-context reporting.
 */
import { Component, useCallback, useMemo, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ArrowUpRight, Globe2, Loader2 } from "lucide-react";
import { useApi } from "@/lib/hooks";
import { useScreenReporter } from "@/lib/screen";
import { VIZ_PALETTES } from "@/lib/viz/presets";
import type { VizPageProps } from "@/lib/viz/types";
import { DataStatusChip, VizPill, VizSurface, type VizExplainPrompt } from "@/components/viz/engine/VizSurface";
import {
  FLOW_LAYERS,
  INDICATORS,
  formatIndicator,
  formatPct,
  indicatorDef,
  indicatorSource,
  indicatorValue,
  type IndicatorId,
  type WorldCountry,
  type WorldOverview,
} from "@/components/world/worldData";
import type { FlowLayerId } from "@/components/world/WorldGlobe";
import { cn, fmtDate } from "@/lib/format";

const WorldGlobe = dynamic(() => import("@/components/world/WorldGlobe"), { ssr: false });

const SELECT_DARK =
  "h-8 rounded-lg border border-white/10 bg-white/[0.04] px-2 text-[11.5px] text-[#dfe8ee] outline-none transition-colors hover:border-white/25 focus:border-[#c6f75a]/60";
const CONTROL_LABEL = "text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]";

export default function GlobeVizPage({ compact = false, onSymbolChange, className }: VizPageProps) {
  const { data, loading, error, refetch } = useApi<WorldOverview>("/api/world/overview", [], { refreshMs: 60000 });
  const [indicator, setIndicator] = useState<IndicatorId>("performance");
  const [flowLayer, setFlowLayer] = useState<FlowLayerId>("momentum");
  const [selectedCode, setSelectedCode] = useState<string | null>("US");
  const [globeReset, setGlobeReset] = useState(0);
  const [hoverCode, setHoverCode] = useState<string | null>(null);

  const countries = useMemo(() => data?.countries ?? [], [data]);
  const byCode = useMemo(() => {
    const map: Record<string, WorldCountry> = {};
    for (const c of countries) map[c.code] = c;
    return map;
  }, [countries]);
  const selected = selectedCode ? byCode[selectedCode] ?? null : null;
  const hovered = hoverCode ? byCode[hoverCode] ?? null : null;
  const def = indicatorDef(indicator);
  const activeCodes = useMemo(() => countries.map((c) => c.code), [countries]);
  const flowLabel = FLOW_LAYERS.find((l) => l.id === flowLayer)?.label ?? flowLayer;

  const selectCountry = useCallback(
    (code: string) => {
      setSelectedCode(code);
      const inst = code === "US" ? "SPX" : undefined;
      if (inst && onSymbolChange) onSymbolChange(inst);
    },
    [onSymbolChange],
  );

  useScreenReporter(
    "viz-globe",
    useMemo(
      () => ({
        visualization: "Global Intelligence Globe",
        country: selected?.name,
        indicator: def.label,
        layers: [flowLabel],
        period: "Latest session",
        data_source: data?.data_status?.label,
        note: hovered ? `Hovering ${hovered.name}` : undefined,
      }),
      [selected?.name, def.label, flowLabel, data?.data_status?.label, hovered],
    ),
  );

  const explainPrompts: VizExplainPrompt[] = useMemo(() => {
    const where = selected ? `${selected.name} (${selected.index?.symbol ?? "no index"})` : "the world";
    return [
      {
        label: "Explain what I am seeing",
        prompt: `Explain what I am seeing on the Global Intelligence Globe. The active metric is ${def.label}, the flow layer is ${flowLabel}, and the selected country is ${where}. What are the most important changes for this country and its region?`,
      },
      {
        label: "Why is this country showing increased risk?",
        prompt: `Using the World Monitor country data for ${where}, explain whether it shows signs of elevated risk. Look at inflation, policy rate, 10-year yield, currency, GDP growth, unemployment and index volatility. State clearly when data is demo or unavailable.`,
      },
      {
        label: "Compare this economy with peers",
        prompt: `Compare ${where} with other major economies on growth, inflation, policy rates, market performance and volatility. Which differences matter most for markets?`,
      },
    ];
  }, [selected, def.label, flowLabel]);

  const stageBody = ({ reducedMotion, active, paletteId }: { reducedMotion: boolean; active: boolean; paletteId: keyof typeof VIZ_PALETTES }) => {
    if (loading && !data) {
      return (
        <div className="flex h-full items-center justify-center gap-2.5 text-[12px] text-[#93a6ba]" role="status">
          <Loader2 size={15} className="animate-spin" /> Loading world snapshot…
        </div>
      );
    }
    if (error && !data) {
      return (
        <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
          <Globe2 size={22} className="text-[#ffb056]" />
          <p className="text-[13px] font-medium text-[#eef4f8]">World snapshot unavailable</p>
          <p className="max-w-sm text-[12px] leading-relaxed text-[#93a6ba]">{error}</p>
          <button type="button" onClick={refetch} className="rounded-lg border border-white/15 px-3 py-1.5 text-[11.5px] text-[#dfe8ee] hover:bg-white/[0.06]">
            Try again
          </button>
        </div>
      );
    }
    if (!data) return null;
    return (
      <div className="flex h-full flex-col">
        <div className="min-h-0 flex-1">
          <WorldGlobe
            countries={data.countries}
            flows={data.flows}
            indicator={indicator}
            flowLayer={flowLayer}
            activeCodes={activeCodes}
            selectedCode={selectedCode}
            compareCodes={[]}
            hoveredCode={hoverCode}
            reducedMotion={reducedMotion}
            active={active}
            resetSignal={globeReset}
            rimColor={VIZ_PALETTES[paletteId].accent}
            markerPalette={{
              up: VIZ_PALETTES[paletteId].up,
              down: VIZ_PALETTES[paletteId].down,
              level: VIZ_PALETTES[paletteId].accent2,
              hot: VIZ_PALETTES[paletteId].hot,
              neutral: VIZ_PALETTES[paletteId].neutral,
            }}
            onSelect={selectCountry}
            onHover={(code) => setHoverCode(code)}
          />
        </div>
      </div>
    );
  };

  const fallback = data ? (
    <div className="grid h-full grid-cols-1 gap-1.5 overflow-auto p-4 sm:grid-cols-2">
      {data.countries
        .slice()
        .sort((a, b) => Math.abs(indicatorValue(b, indicator) ?? -1) - Math.abs(indicatorValue(a, indicator) ?? -1))
        .map((c) => (
          <button
            key={c.code}
            type="button"
            onClick={() => selectCountry(c.code)}
            className={cn(
              "flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-[12px] transition-colors",
              c.code === selectedCode ? "border-[#c6f75a]/50 bg-[#c6f75a]/10 text-white" : "border-white/10 bg-white/[0.03] text-[#dbe5ed] hover:border-white/25",
            )}
          >
            <span className="truncate font-medium">{c.name}</span>
            <span className="num shrink-0 text-[11.5px] text-[#9fb2c3]">{formatIndicator(c, indicator)}</span>
          </button>
        ))}
    </div>
  ) : null;

  const surface = (
    <VizSurface
      vizId="globe"
      title="Global Intelligence Globe"
      kicker="Global Intelligence · World Monitor"
      compact={compact}
      stageClassName={compact ? undefined : "h-[460px] sm:h-[540px] lg:h-[590px]"}
      onResetView={() => setGlobeReset((n) => n + 1)}
      meta={
        <>
          <DataStatusChip status={data?.data_status} />
          {selected && !compact && <VizPill tone="accent">{selected.name}</VizPill>}
        </>
      }
      explainPrompts={explainPrompts}
      fallback={fallback}
      controls={
        <>
          <label className="flex items-center gap-1.5">
            <span className={CONTROL_LABEL}>Metric</span>
            <select value={indicator} onChange={(e) => setIndicator(e.target.value as IndicatorId)} className={SELECT_DARK} aria-label="Globe metric">
              {INDICATORS.map((i) => (
                <option key={i.id} value={i.id} className="bg-[#0b131f]">
                  {i.label}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-white/[0.03] p-0.5" role="group" aria-label="Flow layer">
            {FLOW_LAYERS.map((l) => (
              <button
                key={l.id}
                type="button"
                title={l.hint}
                aria-pressed={flowLayer === l.id}
                onClick={() => setFlowLayer(l.id)}
                className={cn(
                  "rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
                  flowLayer === l.id ? "bg-[#c6f75a]/85 text-[#061019]" : "text-[#93a6ba] hover:text-white",
                )}
              >
                {l.label}
              </button>
            ))}
          </div>
          {!compact && (
            <label className="flex items-center gap-1.5">
              <span className={CONTROL_LABEL}>Country</span>
              <select
                value={selectedCode ?? ""}
                onChange={(e) => setSelectedCode(e.target.value || null)}
                className={SELECT_DARK}
                aria-label="Selected country"
              >
                <option value="" className="bg-[#0b131f]">
                  None
                </option>
                {countries.map((c) => (
                  <option key={c.code} value={c.code} className="bg-[#0b131f]">
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      }
    >
      {({ settings: s, reducedMotion, active }) => (
        <div className="relative h-full w-full">
          {data ? (
            <WorldGlobeBoundary
              fallback={fallback}
              content={stageBody({ reducedMotion, active, paletteId: s.palette })}
            />
          ) : (
            stageBody({ reducedMotion, active, paletteId: s.palette })
          )}

          {/* Selected country card */}
          {selected && data && !compact && (
            <div className="pointer-events-none absolute left-3 top-3 hidden w-[248px] rounded-xl border border-white/10 bg-[#060d18]/80 p-3 text-[#e9eff4] shadow-xl backdrop-blur-md sm:block">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-[12.5px] font-medium">{selected.name}</p>
                <span className="rounded-full border border-white/10 px-1.5 py-0.5 text-[9.5px] uppercase tracking-[0.1em] text-[#8fa5b8]">{selected.region}</span>
              </div>
              <p className="mt-0.5 text-[10.5px] text-[#8fa5b8]">
                {selected.index ? `${selected.index.symbol} · ${selected.index.price.toLocaleString("en-US", { maximumFractionDigits: 2 })}` : "No tracked index"}
                {selected.index?.change_pct != null && (
                  <span className={cn("ml-1.5 num", (selected.index.change_pct ?? 0) >= 0 ? "text-[#b8f24a]" : "text-[#ff5c8f]")}>{formatPct(selected.index.change_pct)}</span>
                )}
              </p>
              <dl className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-white/[0.08] pt-2.5 text-[11px]">
                <div>
                  <dt className="text-[9.5px] uppercase tracking-[0.12em] text-[#7f93a8]">{def.short}</dt>
                  <dd className="num mt-0.5 text-[12.5px] text-[#f1f5f8]">{formatIndicator(selected, indicator)}</dd>
                </div>
                <div>
                  <dt className="text-[9.5px] uppercase tracking-[0.12em] text-[#7f93a8]">Inflation</dt>
                  <dd className="num mt-0.5 text-[12.5px] text-[#f1f5f8]">{selected.inflation ? `${selected.inflation.value.toFixed(2)}%` : "unavailable"}</dd>
                </div>
                <div>
                  <dt className="text-[9.5px] uppercase tracking-[0.12em] text-[#7f93a8]">Policy rate</dt>
                  <dd className="num mt-0.5 text-[12.5px] text-[#f1f5f8]">{selected.policy_rate ? `${selected.policy_rate.value.toFixed(2)}%` : "unavailable"}</dd>
                </div>
                <div>
                  <dt className="text-[9.5px] uppercase tracking-[0.12em] text-[#7f93a8]">Session</dt>
                  <dd className="mt-0.5 text-[12px] capitalize text-[#f1f5f8]">{selected.session?.status ?? "n/a"}</dd>
                </div>
              </dl>
              {(() => {
                const src = indicatorSource(selected, indicator);
                return src ? (
                  <p className="mt-2 flex items-center gap-1.5 text-[10px] text-[#8fa5b8]">
                    <span className={cn("h-1.5 w-1.5 rounded-full", src.isDemo ? "bg-[#ffb056]" : "bg-[#b8f24a]")} aria-hidden="true" />
                    {src.isDemo ? "Simulated demo" : src.label}
                  </p>
                ) : null;
              })()}
            </div>
          )}

          {/* Hover read-out */}
          {hovered && data && (
            <div className="pointer-events-none absolute right-3 top-3 rounded-lg border border-white/10 bg-[#060d18]/85 px-2.5 py-1.5 text-[11px] text-[#e2ebf2] shadow-lg backdrop-blur-md">
              <span className="font-medium">{hovered.name}</span>
              <span className="num ml-2 text-[#9fb2c3]">{formatIndicator(hovered, indicator)}</span>
            </div>
          )}

          {/* Legend */}
          {data && (
            <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-gradient-to-t from-black/55 to-transparent px-3 pb-2.5 pt-6 text-[10px] text-[#a9bac9]">
              <span>
                {def.label} · marker colour = {(indicatorValue(selected ?? data.countries[0], indicator) ?? 0) >= 0 ? "positive" : "negative"} / level · gold ring = session open
              </span>
              {!compact && <span className="hidden sm:inline">Drag to orbit · scroll or pinch to zoom · click a marker</span>}
            </div>
          )}
        </div>
      )}
    </VizSurface>
  );

  if (compact) {
    return <div className={cn("h-full min-h-0", className)}>{surface}</div>;
  }

  // Full page: stage + supporting country table and method notes below.
  const rows = data
    ? data.countries.slice().sort((a, b) => Math.abs(indicatorValue(b, indicator) ?? -1) - Math.abs(indicatorValue(a, indicator) ?? -1))
    : [];

  return (
    <div className={cn("space-y-5", className)}>
      {surface}

      {data && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
          <section className="card overflow-hidden">
            <div className="flex flex-wrap items-end justify-between gap-2 border-b border-line/70 px-4 py-3.5 sm:px-5">
              <div>
                <p className="kicker">Same data, accessible view</p>
                <h2 className="mt-0.5 font-display text-[1.25rem] leading-tight">Countries ranked by {def.short.toLowerCase()}</h2>
              </div>
              <span className="text-[11px] text-muted">As of {fmtDate(data.as_of, { withTime: true })}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="ed-table">
                <thead>
                  <tr>
                    <th>Country</th>
                    <th className="r">{def.short}</th>
                    <th className="r">Index 1D</th>
                    <th className="r">Inflation</th>
                    <th className="r">Policy rate</th>
                    <th>Session</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((c) => {
                    const src = indicatorSource(c, indicator);
                    return (
                      <tr key={c.code} className={cn("cursor-pointer", c.code === selectedCode && "bg-accent/[0.06]")} onClick={() => selectCountry(c.code)}>
                        <td>
                          <span className="font-medium text-ink">{c.name}</span>
                          <span className="ml-2 text-[10.5px] text-muted">{c.index?.symbol ?? ""}</span>
                        </td>
                        <td className="r">
                          <span className="num">{formatIndicator(c, indicator)}</span>
                          {src?.isDemo && <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-warn align-middle" title="Simulated demo data" />}
                        </td>
                        <td className={cn("r num", (c.index?.change_pct ?? 0) > 0 ? "up" : (c.index?.change_pct ?? 0) < 0 ? "down" : "")}>{formatPct(c.index?.change_pct)}</td>
                        <td className="r num">{c.inflation ? `${c.inflation.value.toFixed(2)}%` : "—"}</td>
                        <td className="r num">{c.policy_rate ? `${c.policy_rate.value.toFixed(2)}%` : "—"}</td>
                        <td>
                          <span className={cn("inline-flex items-center gap-1.5 text-[11px]", c.session?.status === "open" ? "text-up" : "text-muted")}>
                            <span className={cn("h-1.5 w-1.5 rounded-full", c.session?.status === "open" ? "bg-up" : "bg-muted/50")} />
                            {c.session?.status ?? "n/a"}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <div className="space-y-4">
            <section className="card p-4 sm:p-5">
              <p className="kicker">How to read it</p>
              <h2 className="mt-1 font-display text-[1.2rem] leading-snug">Real geography, labelled data</h2>
              <ul className="mt-2.5 space-y-2 text-[12.5px] leading-relaxed text-muted">
                <li><span className="font-medium text-ink">Marker colour and size</span> follow the selected metric and its distance from the cross-country midpoint.</li>
                <li><span className="font-medium text-ink">Gold ring</span> marks a country whose main exchange session is open now. The terminator uses real UTC time.</li>
                <li><span className="font-medium text-ink">Flow arcs</span> are computed proxies or reference corridors, never measured capital flows. The legend says which.</li>
                <li><span className="font-medium text-ink">Amber dot</span> marks simulated demo data. Every figure carries its source.</li>
              </ul>
            </section>
            <section className="card p-4 sm:p-5">
              <p className="kicker">Sources & method</p>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{data.methodology[0]}</p>
              {data.methodology.length > 1 && (
                <p className="mt-2 text-[12.5px] leading-relaxed text-muted">{data.methodology[1]}</p>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Link href="/world" className="btn btn-sm">
                  Open World Monitor <ArrowUpRight size={12} />
                </Link>
                <Link href="/research?q=What%20is%20happening%20in%20the%20global%20economy%3F" className="btn btn-sm">
                  Ask the AI desk
                </Link>
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

/* Keep a small error boundary around the dynamically loaded canvas. */
class WorldGlobeBoundary extends Component<{ children?: ReactNode; content: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.content;
  }
}
