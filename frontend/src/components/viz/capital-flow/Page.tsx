"use client";

/**
 * Global Capital Flow — flagship visualization page.
 *
 * Shows illustrative corridors from GET /api/world/overview on a 3D Earth:
 *  - momentum arcs are a computed proxy from 1-week index return gaps,
 *  - trade corridors are reference routes with benchmark-linked intensity,
 *  - observed capital flows are not available (no feed connected) and are never drawn.
 *
 * The same data is available as a filterable table and an accessible list, so
 * the page works without WebGL and with a keyboard.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, ExternalLink, Info, Loader2 } from "lucide-react";
import { useApi } from "@/lib/hooks";
import { useScreenReporter } from "@/lib/screen";
import { useVizSettings } from "@/lib/viz/prefs";
import { VIZ_PALETTES } from "@/lib/viz/presets";
import type { VizPageProps } from "@/lib/viz/types";
import { DataStatusChip, VizPill, VizSurface, type VizExplainPrompt } from "@/components/viz/engine/VizSurface";
import type { WorldOverview } from "@/components/world/worldData";
import { cn, fmtDate } from "@/lib/format";
import FlowScene from "./Scene";
import {
  DEFAULT_KINDS,
  FLOW_KIND_ORDER,
  clampStrength,
  filterFlows,
  formatFlowValue,
  keyFlows,
  kindColor,
  kindMeta,
  routeEnds,
  type FlowLayer,
} from "./flowModel";

const LAYERS: { id: FlowLayer; label: string; short: string; hint: string }[] = [
  { id: "both", label: "Both", short: "Both", hint: "Momentum proxies and reference corridors" },
  {
    id: "momentum",
    label: "Momentum proxies",
    short: "Momentum",
    hint: "Computed from 1-week index return gaps — a proxy, not measured capital flows",
  },
  {
    id: "trade",
    label: "Reference corridors",
    short: "Trade",
    hint: "Reference trade and energy routes with benchmark-linked intensity",
  },
];

const CONTROL_LABEL = "text-[10px] font-semibold uppercase tracking-[0.13em] text-[#7f93a8]";

export default function CapitalFlowPage({ compact = false, className }: VizPageProps) {
  const { settings: globalSettings } = useVizSettings();
  const palette = VIZ_PALETTES[globalSettings.palette];
  const { data, loading, error, refetch } = useApi<WorldOverview>("/api/world/overview", [], { refreshMs: 60000 });

  const [layer, setLayer] = useState<FlowLayer>("both");
  const [kinds, setKinds] = useState<Record<string, boolean>>({ ...DEFAULT_KINDS });
  const [minStrength, setMinStrength] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const autoPick = useRef(true);
  const askRef = useRef<((prompt: string) => void) | null>(null);

  const keyed = useMemo(() => keyFlows(data?.flows ?? []), [data]);
  const visible = useMemo(() => filterFlows(keyed, layer, kinds, minStrength), [keyed, layer, kinds, minStrength]);
  const selected = useMemo(() => visible.find((f) => f.key === selectedKey) ?? null, [visible, selectedKey]);
  const hovered = useMemo(() => visible.find((f) => f.key === hoveredKey) ?? null, [visible, hoveredKey]);

  // Keep a selection when possible: pick the strongest visible corridor on first load.
  useEffect(() => {
    if (!data) return;
    if (selectedKey && !visible.some((f) => f.key === selectedKey)) {
      setSelectedKey(visible.length ? visible[0].key : null);
    } else if (!selectedKey && autoPick.current && visible.length) {
      setSelectedKey(visible[0].key);
    }
  }, [data, visible, selectedKey]);

  const handleSelect = useCallback((key: string | null) => {
    if (key === null) autoPick.current = false;
    setSelectedKey(key);
  }, []);

  const toggleKind = useCallback((kind: string) => {
    setKinds((prev) => ({ ...prev, [kind]: prev[kind] === false }));
  }, []);

  const resetFilters = useCallback(() => {
    setLayer("both");
    setKinds({ ...DEFAULT_KINDS });
    setMinStrength(0);
  }, []);

  const onResetView = useCallback(() => {
    autoPick.current = false;
    setHoveredKey(null);
    setSelectedKey(null);
  }, []);

  const layerMeta = LAYERS.find((l) => l.id === layer) ?? LAYERS[0];
  const activeKindLabels = FLOW_KIND_ORDER.filter((k) => kinds[k] !== false).map((k) => kindMeta(k).label);
  const filtersActive = layer !== "both" || minStrength > 0 || FLOW_KIND_ORDER.some((k) => kinds[k] === false);
  const selectedColor = selected ? kindColor(selected.kind, palette) : palette.accent;
  const selectedMeta = selected ? kindMeta(selected.kind) : null;
  const selectedRoute = selected ? routeEnds(selected) : null;

  useScreenReporter(
    "viz-capital-flow",
    useMemo(
      () => ({
        visualization: "Global Capital Flow",
        period: "1-week momentum proxy · reference corridors",
        layers: [
          `Layer: ${layerMeta.label}`,
          ...activeKindLabels,
          `Min strength: ${minStrength.toFixed(2)}`,
        ],
        filters: [layerMeta.label, ...(filtersActive ? activeKindLabels : []), ...(minStrength > 0 ? [`Strength ≥ ${minStrength.toFixed(2)}`] : [])],
        data_source: data?.data_status?.label,
        note: selected
          ? `Selected corridor: ${selected.label} — ${selectedMeta?.roleLabel}. Basis: ${selected.basis}. Source label: ${selected.source_label}.`
          : hovered
          ? `Hovering corridor: ${hovered.label}.`
          : "No corridor selected.",
      }),
      [layerMeta.label, activeKindLabels, minStrength, filtersActive, data?.data_status?.label, selected, selectedMeta, hovered],
    ),
  );

  const explainPrompts: VizExplainPrompt[] = useMemo(() => {
    const kindsShort = FLOW_KIND_ORDER.filter((k) => kinds[k] !== false).map((k) => k).join(", ") || "none";
    const focus = selected
      ? `${selected.label} (${selectedMeta?.roleLabel.toLowerCase()}, strength ${clampStrength(selected.strength).toFixed(2)})`
      : "none selected";
    return [
      {
        label: "Explain what I am seeing",
        prompt: `Explain the Global Capital Flow view. Layer: ${layerMeta.label}. Flow types on: ${kindsShort}. Min strength: ${minStrength.toFixed(2)}. Selected: ${focus}. Which corridors are strongest and how is each computed?`,
      },
      {
        label: "Compare momentum proxies with reference corridors",
        prompt:
          "Compare momentum proxy arcs with reference trade corridors in Global Capital Flow: what each type represents, how intensity is computed, and what the difference means. None are measured capital flows.",
      },
      {
        label: "What are the limits of this data?",
        prompt:
          "Explain the data limits of Global Capital Flow: distinguish observed, estimated and modelled flows, and state clearly which parts are illustrative or unavailable.",
      },
    ];
  }, [kinds, layerMeta.label, minStrength, selected, selectedMeta]);

  /* ── Fallback (no WebGL): the same corridors as a list ─────────────────── */

  const fallback = data ? (
    <div className="h-full overflow-auto p-3 sm:p-4">
      <p className="mb-2 text-[11px] leading-relaxed text-[#93a6ba]">
        3D globe unavailable in this browser. The same corridors are listed here ({visible.length} of {keyed.length} arcs, all illustrative).
      </p>
      <div className="space-y-1.5">
        {visible.map((f) => {
          const meta = kindMeta(f.kind);
          const route = routeEnds(f);
          const c = kindColor(f.kind, palette);
          return (
            <button
              key={f.key}
              type="button"
              onClick={() => handleSelect(f.key)}
              aria-pressed={f.key === selectedKey}
              className={cn(
                "flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-[11.5px] transition-colors",
                f.key === selectedKey
                  ? "border-white/35 bg-white/[0.08] text-white"
                  : "border-white/10 bg-white/[0.03] text-[#dbe5ed] hover:border-white/25",
              )}
            >
              <span className="min-w-0">
                <span className="flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: c }} aria-hidden="true" />
                  <span className="truncate font-medium">{f.label}</span>
                </span>
                <span className="mt-0.5 block truncate text-[10.5px] text-[#8fa5b8]">
                  {route.from} → {route.to} · {meta.roleLabel} · strength {clampStrength(f.strength).toFixed(2)}
                </span>
              </span>
              <span className="num shrink-0 text-[11px] text-[#b9c9d7]">{formatFlowValue(f)}</span>
            </button>
          );
        })}
        {visible.length === 0 && <p className="text-[12px] text-[#93a6ba]">No corridor matches these filters.</p>}
      </div>
    </div>
  ) : null;

  /* ── Stage surface ─────────────────────────────────────────────────────── */

  const surface = (
    <VizSurface
      vizId="capital-flow"
      title="Global Capital Flow"
      kicker="Global Intelligence · Capital movement"
      compact={compact}
      stageClassName={compact ? undefined : "h-[470px] sm:h-[550px] lg:h-[600px]"}
      onResetView={onResetView}
      meta={
        <>
          <DataStatusChip status={data?.data_status} />
          <VizPill tone="warn" title="Not observed capital flows: momentum arcs are computed proxies and trade corridors are reference routes">
            Illustrative
          </VizPill>
          {data && !compact && (
            <VizPill title={`${visible.length} of ${keyed.length} corridors pass the current filters`}>
              {visible.length} of {keyed.length} arcs
            </VizPill>
          )}
        </>
      }
      explainPrompts={explainPrompts}
      fallback={fallback}
      controls={
        <>
          <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-white/[0.03] p-0.5" role="group" aria-label="Flow layer">
            {LAYERS.map((l) => (
              <button
                key={l.id}
                type="button"
                title={l.hint}
                aria-pressed={layer === l.id}
                onClick={() => setLayer(l.id)}
                className={cn(
                  "rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
                  layer === l.id ? "bg-[#c6f75a]/85 text-[#061019]" : "text-[#93a6ba] hover:text-white",
                )}
              >
                {compact ? l.short : l.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Flow types">
            {FLOW_KIND_ORDER.map((kind) => {
              const meta = kindMeta(kind);
              const on = kinds[kind] !== false;
              const c = kindColor(kind, palette);
              return (
                <button
                  key={kind}
                  type="button"
                  title={meta.blurb}
                  aria-pressed={on}
                  onClick={() => toggleKind(kind)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors",
                    on
                      ? "border-white/20 bg-white/[0.07] text-[#e6eef5]"
                      : "border-white/[0.07] bg-transparent text-[#6f8498] line-through decoration-[#6f8498]/60",
                  )}
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: on ? c : "#5b6d7f" }} aria-hidden="true" />
                  {meta.short}
                </button>
              );
            })}
          </div>

          <label className="flex items-center gap-2">
            <span className={CONTROL_LABEL}>Min strength</span>
            <input
              type="range"
              min={0}
              max={0.8}
              step={0.05}
              value={minStrength}
              onChange={(e) => setMinStrength(Number(e.target.value))}
              className="h-1 w-[88px] cursor-pointer appearance-none rounded-full bg-white/15"
              style={{ accentColor: palette.accent }}
              aria-label="Minimum flow strength"
            />
            <span className="num w-7 text-right text-[11px] text-[#c7d5e2]">{minStrength.toFixed(2)}</span>
          </label>

          {filtersActive && (
            <button type="button" onClick={resetFilters} className="text-[11px] font-medium text-[#9fdcd2] underline-offset-2 hover:underline">
              Reset filters
            </button>
          )}
        </>
      }
    >
      {({ settings: s, reducedMotion, active, resetSignal, askAI }) => {
        askRef.current = askAI;
        return (
          <div className="relative h-full w-full">
            {data ? (
              <FlowScene
                flows={visible}
                selectedKey={selected && selectedKey ? selected.key : null}
                hoveredKey={hovered ? hoveredKey : null}
                settings={s}
                reducedMotion={reducedMotion}
                active={active}
                resetSignal={resetSignal}
                compact={compact}
                onSelect={handleSelect}
                onHover={setHoveredKey}
              />
            ) : loading ? (
              <div className="flex h-full items-center justify-center gap-2.5 text-[12px] text-[#93a6ba]" role="status">
                <Loader2 size={15} className="animate-spin" /> Loading global flows…
              </div>
            ) : error ? (
              <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
                <Info size={22} className="text-[#ffb056]" />
                <p className="text-[13px] font-medium text-[#eef4f8]">Flow snapshot unavailable</p>
                <p className="max-w-sm text-[12px] leading-relaxed text-[#93a6ba]">{error}</p>
                <button
                  type="button"
                  onClick={refetch}
                  className="rounded-lg border border-white/15 px-3 py-1.5 text-[11.5px] text-[#dfe8ee] hover:bg-white/[0.06]"
                >
                  Try again
                </button>
              </div>
            ) : null}

            {/* Selected corridor card (full stage) */}
            {selected && selectedMeta && selectedRoute && data && !compact && (
              <div className="pointer-events-none absolute left-3 top-3 hidden w-[264px] rounded-xl border border-white/10 bg-[#060d18]/82 p-3 text-[#e9eff4] shadow-xl backdrop-blur-md sm:block">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-[9.5px] font-semibold uppercase tracking-[0.13em] text-[#93a6ba]">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: selectedColor }} aria-hidden="true" />
                    <span className="truncate">{selectedMeta.label}</span>
                  </span>
                  <VizPill tone="warn" title="Illustrative: not an observed capital flow">
                    Illustrative
                  </VizPill>
                </div>
                <p className="mt-1.5 text-[12.5px] font-medium leading-snug">{selected.label}</p>
                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#a9bac9]">
                  <span className="truncate">{selectedRoute.from}</span>
                  <ArrowRight size={11} className="shrink-0 text-[#7f93a8]" aria-hidden="true" />
                  <span className="truncate">{selectedRoute.to}</span>
                </div>
                <div className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-white/[0.08] pt-2.5">
                  <div>
                    <span className="block text-[9.5px] uppercase tracking-[0.12em] text-[#7f93a8]">Strength</span>
                    <span className="num mt-0.5 block text-[12.5px]">{clampStrength(selected.strength).toFixed(2)}</span>
                  </div>
                  <div>
                    <span className="block text-[9.5px] uppercase tracking-[0.12em] text-[#7f93a8]">Value</span>
                    <span className="num mt-0.5 block text-[12.5px]">{formatFlowValue(selected)}</span>
                  </div>
                </div>
                <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/10" aria-hidden="true">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${Math.round(clampStrength(selected.strength) * 100)}%`, backgroundColor: selectedColor }}
                  />
                </div>
                <p className="mt-2 line-clamp-2 text-[10px] leading-relaxed text-[#8fa5b8]" title={selected.basis}>
                  {selected.basis}
                </p>
              </div>
            )}

            {/* Hover read-out */}
            {hovered && !compact && (
              <div className="pointer-events-none absolute right-3 top-3 rounded-lg border border-white/10 bg-[#060d18]/85 px-2.5 py-1.5 text-[11px] text-[#e2ebf2] shadow-lg backdrop-blur-md">
                <span className="font-medium">{hovered.label}</span>
                <span className="num ml-2 text-[#9fb2c3]">
                  {kindMeta(hovered.kind).roleLabel} · {clampStrength(hovered.strength).toFixed(2)}
                </span>
              </div>
            )}

            {/* Compact selected strip */}
            {selected && compact && (
              <div className="pointer-events-none absolute inset-x-2 bottom-2 flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#060d18]/85 px-2.5 py-1.5 text-[10.5px] text-[#e2ebf2] backdrop-blur-md">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: selectedColor }} aria-hidden="true" />
                  <span className="truncate">{selected.label}</span>
                </span>
                <span className="num shrink-0 text-[#93a6ba]">{formatFlowValue(selected)}</span>
              </div>
            )}

            {/* Compact one-line honesty chip */}
            {data && compact && (
              <div className="pointer-events-none absolute left-2 top-2 hidden rounded-full border border-white/10 bg-[#060d18]/75 px-2 py-0.5 text-[9.5px] text-[#a9bac9] backdrop-blur-md sm:block">
                Illustrative arcs · not observed flows
              </div>
            )}

            {/* Full-stage legend with the three-tier honesty labels */}
            {data && !compact && (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 space-y-1 bg-gradient-to-t from-black/70 via-black/35 to-transparent px-3 pb-2.5 pt-8 text-[10px] text-[#a9bac9]">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#8b9bab]" aria-hidden="true" />
                    Observed capital flows: <span className="text-[#e9d9b8]">not available</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: palette.accent2 }} aria-hidden="true" />
                    Computed proxy (momentum)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: palette.hot }} aria-hidden="true" />
                    Reference corridor (trade)
                  </span>
                  <span className="ml-auto hidden text-[#7f93a8] lg:inline">Drag to orbit · scroll to zoom · click an arc</span>
                </div>
                <p className="hidden text-[9.5px] leading-relaxed text-[#7f93a8] sm:block">
                  Momentum arcs show the 1-week index return gap, laggard → leader. Trade corridors are reference routes whose intensity
                  follows linked benchmark moves. None of these arcs is measured capital flow data.
                </p>
              </div>
            )}

            {/* Empty filtered state */}
            {data && visible.length === 0 && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2.5 bg-[#040a14]/55 px-6 text-center backdrop-blur-[2px]">
                <p className="text-[13px] font-medium text-[#eef4f8]">No corridor matches these filters</p>
                <p className="max-w-xs text-[11.5px] leading-relaxed text-[#93a6ba]">
                  Turn a flow type back on, widen the layer, or lower the minimum strength.
                </p>
                <button
                  type="button"
                  onClick={resetFilters}
                  className="rounded-lg border border-white/20 bg-white/[0.06] px-3 py-1.5 text-[11.5px] font-medium text-[#e6eef5] hover:bg-white/[0.12]"
                >
                  Reset filters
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

  /* ── Full page supporting panels ───────────────────────────────────────── */

  const tiers = [
    {
      label: "Observed capital flows",
      status: "Not available",
      body: "No cross-border capital-flow feed is connected. No observed flows are drawn or implied.",
      color: "#8b9bab",
      muted: true,
    },
    {
      label: "Computed proxy",
      status: "Momentum arcs",
      body: "Derived from the 1-week index return gap between the lagging and leading market. The arc points from laggard to leader.",
      color: palette.accent2,
      muted: false,
    },
    {
      label: "Reference corridor",
      status: "Trade routes",
      body: "Long-run energy, metals and agriculture routes. Intensity follows the average daily move of the linked benchmark instruments; it is not shipped volume.",
      color: palette.hot,
      muted: false,
    },
  ];

  return (
    <div className={cn("space-y-5", className)}>
      {surface}

      {data && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
          <section className="card min-w-0 overflow-hidden">
            <div className="flex flex-wrap items-end justify-between gap-2 border-b border-line/70 px-4 py-3.5 sm:px-5">
              <div>
                <p className="kicker">Flows in view</p>
                <h2 className="mt-0.5 font-display text-[1.25rem] leading-tight">Corridors ranked by strength</h2>
              </div>
              <span className="text-[11px] text-muted">
                {visible.length} of {keyed.length} arcs · as of {fmtDate(data.as_of, { withTime: true })}
              </span>
            </div>
            {visible.length === 0 ? (
              <div className="px-4 py-8 text-center text-[12.5px] text-muted sm:px-5">
                No corridor matches these filters.{" "}
                <button type="button" onClick={resetFilters} className="font-medium text-accent underline-offset-2 hover:underline">
                  Reset filters
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="ed-table min-w-[640px]">
                  <thead>
                    <tr>
                      <th>Flow</th>
                      <th>Route</th>
                      <th className="r">Strength</th>
                      <th className="r">Value</th>
                      <th>Type</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((f) => {
                      const meta = kindMeta(f.kind);
                      const c = kindColor(f.kind, palette);
                      const route = routeEnds(f);
                      const sel = f.key === selectedKey;
                      return (
                        <tr
                          key={f.key}
                          className={cn("cursor-pointer", sel && "bg-accent/[0.07]")}
                          onClick={() => handleSelect(f.key)}
                        >
                          <td>
                            <button
                              type="button"
                              className="flex items-start gap-2 text-left"
                              aria-pressed={sel}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleSelect(f.key);
                              }}
                            >
                              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: c }} aria-hidden="true" />
                              <span>
                                <span className="block font-medium text-ink">{f.label}</span>
                                <span className="block text-[10.5px] text-muted">
                                  {meta.label} · illustrative
                                </span>
                              </span>
                            </button>
                          </td>
                          <td className="whitespace-nowrap text-[11.5px] text-muted">
                            {route.from} <span aria-hidden="true">→</span> {route.to}
                          </td>
                          <td className="r">
                            <span className="inline-flex items-center justify-end gap-2">
                              <span className="hidden h-1 w-14 overflow-hidden rounded-full bg-line/70 sm:inline-block" aria-hidden="true">
                                <span
                                  className="block h-full rounded-full"
                                  style={{ width: `${Math.round(clampStrength(f.strength) * 100)}%`, backgroundColor: c }}
                                />
                              </span>
                              <span className="num">{clampStrength(f.strength).toFixed(2)}</span>
                            </span>
                          </td>
                          <td className="num r">{formatFlowValue(f)}</td>
                          <td>
                            <span
                              className={cn(
                                "inline-flex rounded-full border px-2 py-0.5 text-[10px] font-medium",
                                meta.role === "proxy" ? "border-warn/35 bg-warn/[0.07] text-warn" : "border-line text-muted",
                              )}
                            >
                              {meta.roleLabel}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/60 px-4 py-2.5 text-[11px] text-muted sm:px-5">
              <span>Every row is illustrative. Rows select the same corridor as the globe.</span>
              <button
                type="button"
                onClick={() => handleSelect(visible.length ? visible[0].key : null)}
                className="font-medium text-accent underline-offset-2 hover:underline"
                disabled={!visible.length}
              >
                Select strongest
              </button>
            </div>
          </section>

          <div className="min-w-0 space-y-4">
            {/* Selected corridor */}
            <section className="card p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="kicker">Selected corridor</p>
                {selectedMeta && <span className="chip">{selectedMeta.label}</span>}
              </div>
              {selected && selectedMeta && selectedRoute ? (
                <>
                  <h2 className="mt-1 font-display text-[1.25rem] leading-snug">{selected.label}</h2>
                  <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12.5px] text-muted">
                    <span className="font-medium text-ink">{selectedRoute.from}</span>
                    <ArrowRight size={12} aria-hidden="true" />
                    <span className="font-medium text-ink">{selectedRoute.to}</span>
                  </p>
                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-line/70 pt-3 text-[12px]">
                    <div>
                      <dt className="kicker">Strength</dt>
                      <dd className="num mt-0.5 text-[14px] text-ink">{clampStrength(selected.strength).toFixed(2)}</dd>
                    </div>
                    <div>
                      <dt className="kicker">Value</dt>
                      <dd className="num mt-0.5 text-[14px] text-ink">{formatFlowValue(selected)}</dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="kicker">Basis</dt>
                      <dd className="mt-0.5 leading-relaxed text-ink/85">{selected.basis}</dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="kicker">Source label</dt>
                      <dd className="mt-0.5 leading-relaxed text-muted">{selected.source_label}</dd>
                    </div>
                  </dl>
                  <p className="mt-3 rounded-xl border border-warn/25 bg-warn/[0.06] px-3 py-2.5 text-[12px] leading-relaxed text-ink/85">
                    <span className="font-medium">What this does and does not mean.</span>{" "}
                    {selectedMeta.role === "proxy"
                      ? "This is a computed proxy from the difference in one-week index returns between the two markets. It does not measure money moving from one country to another."
                      : "This is a reference trade route. Its intensity follows the average daily move of linked benchmark commodities. It does not measure shipped volume, money or observed capital flow."}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-warn/35 bg-warn/[0.07] px-2.5 py-1 text-[10.5px] font-medium text-warn">
                      Illustrative — {selectedMeta.roleLabel.toLowerCase()}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        askRef.current?.(
                          `Explain this corridor in Global Capital Flow: ${selected.label}. Type: ${selectedMeta.label}. Strength ${clampStrength(selected.strength).toFixed(2)}. What does it measure and not measure?`,
                        )
                      }
                    >
                      Ask AI about this corridor
                    </button>
                  </div>
                </>
              ) : (
                <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
                  Select an arc on the globe or a row in the table to inspect its basis, strength and source label. Every arc is illustrative:
                  momentum arcs are computed proxies and trade corridors are reference routes.
                </p>
              )}
            </section>

            {/* Honesty legend */}
            <section className="card p-4 sm:p-5">
              <p className="kicker">Observed, computed or modelled?</p>
              <h2 className="mt-1 font-display text-[1.2rem] leading-snug">Three tiers, clearly separated</h2>
              <ul className="mt-3 space-y-3">
                {tiers.map((t) => (
                  <li key={t.label} className="flex items-start gap-2.5">
                    <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: t.color }} aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-medium text-ink">
                        {t.label}
                        <span
                          className={cn(
                            "rounded-full border px-1.5 py-0.5 text-[9.5px] font-medium uppercase tracking-[0.08em]",
                            t.muted ? "border-line text-muted" : "border-warn/30 bg-warn/[0.06] text-warn",
                          )}
                        >
                          {t.status}
                        </span>
                      </p>
                      <p className="mt-0.5 text-[12px] leading-relaxed text-muted">{t.body}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>

            {/* Sources & method */}
            <section className="card p-4 sm:p-5">
              <p className="kicker">Sources &amp; method</p>
              <ul className="mt-2 space-y-1.5 text-[12px] leading-relaxed text-muted">
                {data.methodology.slice(2).map((line, idx) => (
                  <li key={idx}>{line}</li>
                ))}
              </ul>
              <p className="mt-2 text-[11.5px] leading-relaxed text-muted">{data.note}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <DataStatusChip status={data.data_status} />
                <Link href="/world" className="btn btn-sm">
                  Open World Monitor <ExternalLink size={12} />
                </Link>
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
