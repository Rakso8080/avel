"use client";

/**
 * World Monitor (/world) — flagship interactive 3D global market view.
 *
 * The globe is loaded on the client only (WebGL) and every visual is bound to
 * GET /api/world/overview. All information is also available as accessible
 * tables, so the page works without WebGL, with keyboard only and with reduced
 * motion.
 */

import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import dynamic from "next/dynamic";
import { AnimatePresence, motion } from "framer-motion";
import { Globe2, Layers, RotateCcw, Table2 } from "lucide-react";
import { useApi } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import { useScreenReporter } from "@/lib/screen";
import { cn, fmtDate } from "@/lib/format";
import { Masthead, MastButton } from "@/components/editorial";
import { ErrorState } from "@/components/ui";
import {
  FLOW_LAYERS,
  GLOBE_DOWN,
  GLOBE_LEVEL,
  GLOBE_NEUTRAL,
  GLOBE_OPEN,
  GLOBE_UP,
  INDICATORS,
  REGIONS,
  flowColor,
  formatIndicator,
  indicatorDef,
  indicatorSource,
  indicatorValue,
  matchesRegion,
  type IndicatorId,
  type RegionFilter,
  type WorldCompare,
  type WorldCountry,
  type WorldOverview,
} from "@/components/world/worldData";
import {
  CompareSection,
  CountryHint,
  CountryRail,
  EventsSection,
  JumpToData,
  MethodologySection,
  StageTable,
  WorldTableSection,
} from "@/components/world/WorldPanels";
import type { FlowLayerId } from "@/components/world/WorldGlobe";

const WorldGlobe = dynamic(() => import("@/components/world/WorldGlobe"), { ssr: false });

const STAGE_BG =
  "radial-gradient(58% 58% at 50% 46%, #12307e 0%, #0a1d58 34%, #040b26 58%, #01030b 82%, #000107 100%)";

const GL_API_URL = "/api/world/overview";

/* ── Small hooks and helpers ─────────────────────────────────────────────── */

function useSystemReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(mq.matches);
    on();
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return reduced;
}

/** True while the stage is on screen and the browser tab is visible. */
function useCanvasActive(ref: RefObject<HTMLElement | null>): boolean {
  const [inView, setInView] = useState(true);
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => setInView(Boolean(entries[0]?.isIntersecting)), { rootMargin: "140px" });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  useEffect(() => {
    const on = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  return inView && visible;
}

function detectWebGL(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(window.WebGLRenderingContext && (canvas.getContext("webgl2") || canvas.getContext("webgl")));
  } catch {
    return false;
  }
}

class GlobeBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/* ── Dark stage fallback / loading visuals ───────────────────────────────── */

function StageSkeleton() {
  return (
    <div className="relative flex h-full items-center justify-center" aria-hidden="true">
      <div
        className="aspect-square w-[46%] max-w-[290px] rounded-full border border-white/10"
        style={{ background: "radial-gradient(circle at 35% 28%, #173451 0%, #0a1a30 46%, #050c18 100%)" }}
      />
      <div className="absolute bottom-4 left-4 text-[10.5px] uppercase tracking-[0.18em] text-white/40">Preparing the globe…</div>
    </div>
  );
}

function StageFallback({
  countries,
  indicator,
  reason,
  onSelect,
  onJump,
}: {
  countries: WorldCountry[];
  indicator: IndicatorId;
  reason: "webgl" | "error";
  onSelect: (code: string) => void;
  onJump: () => void;
}) {
  const def = indicatorDef(indicator);
  const sorted = [...countries].sort((a, b) => Math.abs(indicatorValue(b, indicator) ?? -1) - Math.abs(indicatorValue(a, indicator) ?? -1));
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 overflow-auto px-5 py-6 text-center">
      <span className="grid h-12 w-12 place-items-center rounded-2xl border border-white/10 bg-white/[0.04] text-[#8ea9ff]">
        <Globe2 size={22} />
      </span>
      <div>
        <p className="font-display text-[1.3rem] leading-tight text-[#f3f6f8]">
          {reason === "webgl" ? "The 3D globe needs WebGL" : "The 3D view could not start"}
        </p>
        <p className="mx-auto mt-1.5 max-w-md text-[12px] leading-relaxed text-[#93a6ba]">
          WebGL is turned off, blocked or unavailable in this browser. Every value on the globe is still here: pick a country below or open the table
          view. The full data table is in section 04.
        </p>
      </div>
      <div className="flex max-w-lg flex-wrap items-center justify-center gap-1.5">
        {sorted.slice(0, 10).map((c) => (
          <button
            key={c.code}
            type="button"
            onClick={() => onSelect(c.code)}
            className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.03] px-2.5 py-1 text-[11.5px] text-[#dfe8ee] transition-colors hover:border-white/35 hover:bg-white/[0.08]"
          >
            <span aria-hidden="true">{c.flag}</span>
            {c.name}
            <span className="num text-[10.5px] text-[#93a6ba]">{formatIndicator(c, indicator)}</span>
          </button>
        ))}
      </div>
      <p className="text-[10.5px] text-[#7f93a8]">Showing {def.label.toLowerCase()} ranked by absolute move.</p>
      <JumpToData onJump={onJump} />
    </div>
  );
}

/* ── Page ────────────────────────────────────────────────────────────────── */

export default function WorldPage() {
  const { prefs } = useAuth();
  const systemReduced = useSystemReducedMotion();
  const reducedMotion = Boolean(prefs.reduced_motion) || systemReduced;

  const { data, loading, error, refetch } = useApi<WorldOverview>(GL_API_URL, [], { refreshMs: 60000 });

  const [indicator, setIndicator] = useState<IndicatorId>("performance");
  const [flowLayer, setFlowLayer] = useState<FlowLayerId>("momentum");
  const [region, setRegion] = useState<RegionFilter>("All");
  const [selectedCode, setSelectedCode] = useState<string | null>("US");
  const [compareCodes, setCompareCodes] = useState<string[]>([]);
  const [tableView, setTableView] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);
  const [webgl, setWebgl] = useState<boolean | null>(null);
  const [hover, setHover] = useState<{ code: string; x: number; y: number } | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasActive = useCanvasActive(stageRef);

  useEffect(() => {
    setWebgl(detectWebGL());
  }, []);

  const countries = useMemo(() => data?.countries ?? [], [data]);
  const countriesByCode = useMemo(() => {
    const map: Record<string, WorldCountry> = {};
    for (const c of countries) map[c.code] = c;
    return map;
  }, [countries]);

  const selected = selectedCode ? countriesByCode[selectedCode] ?? null : null;
  const hovered = hover ? countriesByCode[hover.code] ?? null : null;
  const filteredCountries = useMemo(() => countries.filter((c) => matchesRegion(c, region)), [countries, region]);
  const activeCodes = useMemo(() => filteredCountries.map((c) => c.code), [filteredCountries]);
  const def = indicatorDef(indicator);
  const openCount = useMemo(() => countries.filter((c) => c.session?.status === "open").length, [countries]);
  const usSpark = countriesByCode.US?.index?.sparkline ?? null;
  const countryEvents = useMemo(
    () => (data?.events ?? []).filter((e) => e.country_code === selectedCode),
    [data, selectedCode],
  );
  const compareKey = compareCodes.join(",");
  const compareApi = useApi<WorldCompare>(
    compareCodes.length >= 2 ? `/api/world/compare?codes=${encodeURIComponent(compareKey)}` : null,
    [compareKey],
  );

  const compareNames = useMemo(() => compareCodes.map((code) => countriesByCode[code]?.name ?? code), [compareCodes, countriesByCode]);

  useScreenReporter(
    "world",
    useMemo(
      () => ({
        visualization: `${flowLayer === "momentum" ? "Momentum flow arcs" : flowLayer === "trade" ? "Trade corridor arcs" : "No flow layer"}${tableView ? " · table view" : " · 3D globe"}`,
        country: selected?.name,
        countries: compareNames.length ? compareNames : undefined,
        indicator: def.label,
        note: hovered ? `Hovering ${hovered.name}` : undefined,
      }),
      [flowLayer, tableView, selected?.name, compareNames, def.label, hovered],
    ),
  );

  /* ── Callbacks ─────────────────────────────────────────────────────────── */

  const handleGlobeSelect = useCallback((code: string) => {
    if (code) setSelectedCode(code);
  }, []);

  const handleHover = useCallback((code: string | null, clientX?: number, clientY?: number) => {
    if (!code || clientX === undefined || clientY === undefined) {
      setHover(null);
      return;
    }
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    const maxX = Math.max(8, rect.width - 212);
    const maxY = Math.max(8, rect.height - 108);
    const x = Math.max(8, Math.min(maxX, clientX - rect.left + 14));
    const y = Math.max(8, Math.min(maxY, clientY - rect.top + 12));
    setHover((prev) => (prev && prev.code === code && Math.abs(prev.x - x) < 6 && Math.abs(prev.y - y) < 6 ? prev : { code, x, y }));
  }, []);

  const selectAndShow = useCallback(
    (code: string) => {
      setSelectedCode(code);
      setTableView(false);
      window.requestAnimationFrame(() => {
        stageRef.current?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
      });
    },
    [reducedMotion],
  );

  const jumpToData = useCallback(() => {
    const el = document.getElementById("world-data");
    el?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
  }, [reducedMotion]);

  const resetView = useCallback(() => {
    setSelectedCode(null);
    setHover(null);
    setTableView(false);
    setResetSignal((s) => s + 1);
    stageRef.current?.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
  }, [reducedMotion]);

  const askAi = useCallback((prompt: string) => {
    window.dispatchEvent(new CustomEvent("avel:assistant", { detail: { prompt, auto: true } }));
  }, []);

  const toggleCompare = useCallback((code: string) => {
    setCompareCodes((prev) => {
      if (prev.includes(code)) return prev.filter((c) => c !== code);
      if (prev.length >= 4) return prev;
      return [...prev, code];
    });
  }, []);

  const removeCompare = useCallback((code: string) => {
    setCompareCodes((prev) => prev.filter((c) => c !== code));
  }, []);

  const quickCompare = useCallback((codes: string[]) => {
    setCompareCodes(codes.slice(0, 4));
  }, []);

  /* ── Masthead (always rendered) ────────────────────────────────────────── */

  const meta = data ? (
    <>
      <span className="inline-flex items-center gap-1.5">
        <span className={cn("h-1.5 w-1.5 rounded-full", data.data_status.live > 0 ? "bg-[#b8f24a]" : "bg-[#ffb066]")} />
        {data.data_status.label}
      </span>
      <span className="hidden sm:inline" aria-hidden="true">·</span>
      <span>As of {fmtDate(data.as_of, { withTime: true })}</span>
      <span className="hidden sm:inline" aria-hidden="true">·</span>
      <span>{data.events.length} events · 7 days</span>
    </>
  ) : loading ? (
    "Loading world snapshot…"
  ) : null;

  const masthead = (
    <Masthead
      kicker="World Monitor · Global macro & markets"
      title="World Monitor"
      subtitle="Markets, currencies, rates and macro in one world view. Rotate the globe, switch the metric and open any country for its index, yields, brief and upcoming releases — every figure keeps its source and freshness."
      meta={meta}
      spark={usSpark}
      actions={
        <>
          <MastButton primary href="/research?q=What%20is%20happening%20in%20the%20global%20economy%3F">
            Ask the AI desk
          </MastButton>
          <MastButton href="/map">2D market map</MastButton>
          <MastButton href="/research">Research</MastButton>
        </>
      }
    />
  );

  if (loading && !data) {
    return (
      <div className="mx-auto max-w-[1320px] space-y-7 pb-4">
        {masthead}
        <div className="skeleton h-11 rounded-2xl" />
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_356px]">
          <div className="skeleton h-[420px] rounded-[24px] sm:h-[520px]" />
          <div className="space-y-3">
            <div className="skeleton h-9 w-2/3" />
            <div className="skeleton h-24 rounded-2xl" />
            <div className="skeleton h-44 rounded-2xl" />
          </div>
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="mx-auto max-w-[1320px] space-y-7 pb-4">
        {masthead}
        <ErrorState message={`World snapshot unavailable: ${error}`} onRetry={refetch} />
      </div>
    );
  }

  if (!data) return null;

  const valueColor = (v: number | null) => {
    if (v === null) return "#8397b8";
    if (def.kind === "diverging") return v > 0 ? "#8ea9ff" : v < 0 ? "#ff5c8f" : "#c3d0dc";
    return "#ffb066";
  };
  const hoveredValue = hovered ? indicatorValue(hovered, indicator) : null;
  const hoveredSrc = hovered ? indicatorSource(hovered, indicator) : null;
  const tapeCountries = [...filteredCountries]
    .filter((c) => indicatorValue(c, indicator) !== null)
    .sort((a, b) => Math.abs(indicatorValue(b, indicator) ?? 0) - Math.abs(indicatorValue(a, indicator) ?? 0))
    .slice(0, 6);

  const fallback = (
    <StageFallback
      countries={filteredCountries}
      indicator={indicator}
      reason={webgl === false ? "webgl" : "error"}
      onSelect={selectAndShow}
      onJump={jumpToData}
    />
  );

  const compareData = compareApi.data && compareApi.data.countries.map((c) => c.code).join(",") === compareKey ? compareApi.data : null;

  return (
    <div className="mx-auto max-w-[1320px] space-y-7 pb-4">
      {masthead}

      {/* Controls + stage + rail */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-line/75 bg-surface/70 px-3 py-2.5" role="group" aria-label="Globe controls">
          <label className="flex min-w-0 items-center gap-2 text-[11px] text-muted">
            <span className="kicker shrink-0">Metric</span>
            <select
              value={indicator}
              onChange={(e) => setIndicator(e.target.value as IndicatorId)}
              className="input h-8 min-w-0 max-w-[220px] py-1 pr-7 text-[12px]"
              aria-label="Globe metric"
            >
              {INDICATORS.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.label}
                </option>
              ))}
            </select>
          </label>

          <div className="flex items-center gap-0.5 rounded-lg border border-line/75 bg-surface/70 p-0.5" role="group" aria-label="Flow layer">
            <span className="hidden items-center gap-1 pl-1.5 pr-1 text-[10.5px] uppercase tracking-[0.12em] text-muted sm:inline-flex">
              <Layers size={11} /> Flows
            </span>
            {FLOW_LAYERS.map((l) => (
              <button
                key={l.id}
                type="button"
                title={l.hint}
                aria-pressed={flowLayer === l.id}
                onClick={() => setFlowLayer(l.id)}
                className={cn(
                  "rounded-md px-2 py-1 text-[11.5px] font-medium transition-colors",
                  flowLayer === l.id ? "bg-accent text-white" : "text-muted hover:text-ink",
                )}
              >
                {l.label}
              </button>
            ))}
          </div>

          <label className="flex min-w-0 items-center gap-2 text-[11px] text-muted">
            <span className="kicker shrink-0">Region</span>
            <select
              value={region}
              onChange={(e) => setRegion(e.target.value as RegionFilter)}
              className="input h-8 min-w-0 py-1 pr-7 text-[12px]"
              aria-label="Region filter"
            >
              {REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r === "All" ? "All regions" : r}
                </option>
              ))}
            </select>
          </label>

          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTableView((v) => !v)}
              aria-pressed={tableView}
              className={cn("btn btn-sm btn-ghost", tableView && "border-accent/50 text-accent")}
            >
              <Table2 size={13} /> {tableView ? "Globe view" : "Table view"}
            </button>
            <button type="button" onClick={resetView} className="btn btn-sm btn-ghost" title="Clear selection and reset the globe rotation and camera">
              <RotateCcw size={13} /> Reset view
            </button>
          </div>
        </div>

        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_356px]">
          {/* Stage column */}
          <div id="globe" className="min-w-0 scroll-mt-24">
            <div
              ref={stageRef}
              className="orbita-stage relative h-[380px] overflow-hidden rounded-[24px] border border-line/70 sm:h-[480px] lg:h-[590px] xl:h-[648px]"
              style={{ background: STAGE_BG }}
              role="region"
              aria-label="3D world market globe"
            >
              {tableView ? (
                <StageTable countries={filteredCountries} indicator={indicator} selectedCode={selectedCode} onSelect={handleGlobeSelect} />
              ) : webgl === true ? (
                <GlobeBoundary fallback={fallback}>
                  <WorldGlobe
                    countries={countries}
                    flows={data.flows}
                    indicator={indicator}
                    flowLayer={flowLayer}
                    activeCodes={activeCodes}
                    selectedCode={selectedCode}
                    compareCodes={compareCodes}
                    hoveredCode={hover?.code ?? null}
                    reducedMotion={reducedMotion}
                    active={canvasActive && !tableView}
                    resetSignal={resetSignal}
                    onSelect={handleGlobeSelect}
                    onHover={handleHover}
                  />
                </GlobeBoundary>
              ) : webgl === false ? (
                fallback
              ) : (
                <StageSkeleton />
              )}

              {/* Overlays (only on the live globe) */}
              {!tableView && webgl === true && (
                <>
                  <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex flex-wrap items-start justify-between gap-2 p-3 sm:p-4">
                    <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#070a12]/75 px-3 py-1.5 text-[11px] text-[#dfe8ee] backdrop-blur">
                      {def.kind === "diverging" ? (
                        <span className="inline-flex items-center gap-1" aria-hidden="true">
                          <span className="h-1.5 w-1.5 rounded-full" style={{ background: GLOBE_DOWN }} />
                          <span className="h-1.5 w-1.5 rounded-full" style={{ background: GLOBE_NEUTRAL }} />
                          <span className="h-1.5 w-1.5 rounded-full" style={{ background: GLOBE_UP }} />
                        </span>
                      ) : (
                        <span className="h-1.5 w-1.5 rounded-full" style={{ background: GLOBE_LEVEL }} aria-hidden="true" />
                      )}
                      <span className="font-medium text-[#f1f6fa]">{def.short}</span>
                      <span className="hidden text-[#8ea3b8] sm:inline">· {def.kind === "diverging" ? "green up · red down" : "size = relative level"}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-[#070a12]/75 px-3 py-1.5 text-[11px] text-[#dfe8ee] backdrop-blur">
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: GLOBE_OPEN }} aria-hidden="true" />
                      {openCount} {openCount === 1 ? "market" : "markets"} open now
                    </span>
                  </div>

                  {hover && hovered && (
                    <div
                      className="pointer-events-none absolute z-20 w-[200px] rounded-xl border border-white/10 bg-[#070a12]/95 p-2.5 text-[11px] text-[#dfe8ee] shadow-lift backdrop-blur"
                      style={{ left: hover.x, top: hover.y }}
                      role="tooltip"
                    >
                      <p className="flex items-center gap-1.5 font-medium text-[#f3f6f8]">
                        <span aria-hidden="true">{hovered.flag}</span>
                        {hovered.name}
                      </p>
                      <p className="mt-1 text-[10.5px] uppercase tracking-[0.12em] text-[#8ea3b8]">{def.label}</p>
                      <p className="num mt-0.5 text-[13.5px] font-medium" style={{ color: valueColor(hoveredValue) }}>
                        {formatIndicator(hovered, indicator, hoveredValue)}
                        {hoveredSrc?.isDemo && <span className="ml-2 text-[10px] font-normal text-[#d8aa63]">demo data</span>}
                      </p>
                      <p className="mt-1.5 text-[10px] text-[#7f93a8]">Click to open country detail</p>
                    </div>
                  )}

                  {/* Orbita flag tape: top movers for the active metric (click to focus the globe). */}
                  {tapeCountries.length > 0 && (
                    <div className="pointer-events-none absolute inset-x-0 bottom-10 z-10 hidden justify-center px-4 md:flex">
                      <div className="hide-scrollbar pointer-events-auto flex max-w-full items-center gap-1 overflow-x-auto rounded-full border border-white/10 bg-[#03060f]/70 px-2 py-1.5 backdrop-blur-md">
                        {tapeCountries.map((c) => {
                          const v = indicatorValue(c, indicator);
                          return (
                            <button
                              key={c.code}
                              type="button"
                              onClick={() => handleGlobeSelect(c.code)}
                              className={cn(
                                "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] transition-colors",
                                c.code === selectedCode ? "bg-white/15 text-white" : "text-[#cfd9ee] hover:bg-white/10",
                              )}
                              title={`${c.name} · ${formatIndicator(c, indicator, v)}`}
                            >
                              <span aria-hidden="true">{c.flag}</span>
                              <span className="font-semibold tracking-[0.06em]">{c.code}</span>
                              <span className="num text-[10.5px]" style={{ color: valueColor(v) }}>
                                {formatIndicator(c, indicator, v)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  <p className="pointer-events-none absolute bottom-3 left-4 z-10 hidden text-[10.5px] tracking-wide text-white/45 sm:block">
                    Drag to rotate · Scroll to zoom · Click a marker to inspect
                  </p>
                  <p className="pointer-events-none absolute bottom-3 left-4 z-10 text-[10.5px] tracking-wide text-white/45 sm:hidden">
                    Drag to rotate · Tap a marker
                  </p>
                </>
              )}
            </div>

            {/* Caption under the stage */}
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-1 text-[11px] text-muted">
              <p className="min-w-0">
                <span className="text-ink">{def.label}:</span> {def.hint}. Unavailable countries stay dim grey — values are never estimated for the globe.
              </p>
              <p className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full" style={{ background: GLOBE_OPEN }} aria-hidden="true" /> Session open
                </span>
                {flowLayer !== "off" && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full" style={{ background: flowColor(flowLayer === "momentum" ? "momentum" : "energy") }} aria-hidden="true" />
                    {flowLayer === "momentum" ? "Momentum arcs (computed proxy)" : "Trade corridors (reference, benchmark-driven)"}
                  </span>
                )}
              </p>
            </div>
          </div>

          {/* Rail column */}
          <div className="min-w-0">
            <AnimatePresence mode="wait" initial={false}>
              {selected ? (
                <motion.div
                  key={selected.code}
                  initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? undefined : { opacity: 0, y: -4 }}
                  transition={{ duration: reducedMotion ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
                >
                  <CountryRail
                    country={selected}
                    events={countryEvents}
                    indicator={indicator}
                    compareCodes={compareCodes}
                    onToggleCompare={toggleCompare}
                    onAskAi={askAi}
                  />
                </motion.div>
              ) : (
                <motion.div
                  key="hint"
                  initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? undefined : { opacity: 0, y: -4 }}
                  transition={{ duration: reducedMotion ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
                >
                  <CountryHint countries={countries} onSelect={selectAndShow} />
                </motion.div>
              )}
            </AnimatePresence>

            {/* Flow layer note */}
            <p className="mt-3 px-1 text-[10.5px] leading-relaxed text-muted">
              {flowLayer === "momentum"
                ? "Momentum arcs connect the three weakest to the three strongest headline indices on the week. They are a computed proxy from index returns — not measured capital flows."
                : flowLayer === "trade"
                ? "Trade corridors are reference links; arc intensity follows the average move of linked benchmark assets. They are not measured trade volumes."
                : "Flow layer is off. Switch it on to show momentum or trade-corridor arcs."}
            </p>
          </div>
        </div>

        {selectedCode && !countriesByCode[selectedCode] && (
          <p className="text-[11.5px] text-muted">The selected country is not in this snapshot. Pick another country from the globe or the table.</p>
        )}
      </div>

      {/* 02 · Compare */}
      <CompareSection
        compareCodes={compareCodes}
        countriesByCode={countriesByCode}
        data={compareData}
        loading={compareApi.loading}
        error={compareApi.error}
        onRetry={compareApi.refetch}
        onRemove={removeCompare}
        onQuickCompare={quickCompare}
      />

      {/* 03 · Global events */}
      <EventsSection events={data.events} onSelectCountry={selectAndShow} />

      {/* 04 · World data table */}
      <WorldTableSection
        countries={filteredCountries}
        dataStatus={data.data_status}
        asOf={data.as_of}
        selectedCode={selectedCode}
        regionLabel={region === "All" ? "All regions" : region}
        onSelect={handleGlobeSelect}
      />

      {/* 05 · Methodology */}
      <MethodologySection methodology={data.methodology} note={data.note} dataStatus={data.data_status} eventsError={data.events_error} />

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-4 text-[11px] text-muted">
        <span>
          Related views:{" "}
          <a href="/markets" className="text-accent hover:underline">
            Markets portal
          </a>{" "}
          ·{" "}
          <a href="/map" className="text-accent hover:underline">
            Global Market Map (2D)
          </a>{" "}
          ·{" "}
          <a href="/research" className="text-accent hover:underline">
            Research
          </a>
        </span>
        <button type="button" onClick={refetch} className="text-accent hover:underline" title="Refresh world snapshot">
          Refresh snapshot
        </button>
      </div>

    </div>
  );
}
