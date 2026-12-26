"use client";

/**
 * Market Intelligence Network — visualization page.
 *
 * Data: GET /api/viz/network?symbol=... (catalog classification + quotes +
 * 90-session co-movement). Asset list for the picker comes from
 * GET /api/market/assets. The 3D scene lives in ./Scene, layout helpers in
 * ./layout. Every value on screen is bound to that payload; the "comovement"
 * filter only offers links for which the backend computed a correlation.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Loader2, Network, Sparkles } from "lucide-react";
import { useApi } from "@/lib/hooks";
import { useScreenReporter } from "@/lib/screen";
import { cn, fmtDate, fmtPct } from "@/lib/format";
import { VIZ_PALETTES } from "@/lib/viz/presets";
import type { NetworkNode, NetworkResponse, VizPageProps } from "@/lib/viz/types";
import { DataStatusChip, VizPill, VizSurface, type VizExplainPrompt } from "@/components/viz/engine/VizSurface";
import NetworkScene, { nodeColor } from "./Scene";
import { isDemoNode, kindLabel, nodeCorrelation, type LinkFilter } from "./layout";

type AssetRow = { symbol: string; name: string; asset_class: string; class_label?: string };
type AssetsResponse = { instruments: AssetRow[]; total: number };

const QUICK_SYMBOLS = ["NVDA", "AAPL", "MSFT", "SPX", "BTC", "ETH", "EURUSD", "XAUUSD", "US10Y"];
const KIND_ORDER: Record<string, number> = { peer: 0, index: 1, currency: 2, rates: 3, macro: 4, country: 5, sector: 6 };

const SELECT_DARK =
  "h-8 rounded-lg border border-white/10 bg-white/[0.04] px-2 text-[11.5px] text-[#dfe8ee] outline-none transition-colors hover:border-white/25 focus:border-[#c6f75a]/60";
const CONTROL_LABEL = "text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]";

const LINK_FILTERS: { id: LinkFilter; label: string; short: string; hint: string }[] = [
  { id: "all", label: "All links", short: "All", hint: "Catalog structure plus computed co-movement where available" },
  { id: "classification", label: "Structure", short: "Structure", hint: "Catalog classification only: sector, benchmark, currency, geography, rates and macro" },
  { id: "comovement", label: "Co-movement", short: "Co-move", hint: "Only links with 90-session Pearson co-movement against the focus asset" },
];

function nodePriceText(node: NetworkNode): string {
  const price = node.quote?.price;
  if (price === null || price === undefined || !Number.isFinite(price)) return "n/a";
  const cls = node.asset_class || "";
  if (cls === "bond" || cls === "macro") return `${price.toFixed(2)}%`;
  if (cls === "forex") return price.toFixed(4);
  const abs = Math.abs(price);
  const digits = abs >= 1 ? 2 : 4;
  return price.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function changeHex(change: number | null | undefined): string {
  if (change === null || change === undefined || !Number.isFinite(change) || change === 0) return "text-[#9fb2c3]";
  return change > 0 ? "text-[#b8f24a]" : "text-[#ff5c8f]";
}

function changeTheme(change: number | null | undefined): string {
  if (change === null || change === undefined || !Number.isFinite(change) || change === 0) return "text-muted";
  return change > 0 ? "up" : "down";
}

type ConnectionRow = {
  node: NetworkNode;
  relation: string;
  correlation: number | null;
};

export default function NetworkVizPage({ compact = false, initialSymbol, onSymbolChange, className }: VizPageProps) {
  const startSymbol = (initialSymbol || "NVDA").trim().toUpperCase() || "NVDA";
  const [symbol, setSymbol] = useState(startSymbol);
  const [linkFilter, setLinkFilter] = useState<LinkFilter>("all");
  const [selectedId, setSelectedId] = useState("focus");
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  useEffect(() => {
    if (!initialSymbol) return;
    const next = initialSymbol.trim().toUpperCase();
    if (next) setSymbol(next);
  }, [initialSymbol]);

  useEffect(() => {
    setSelectedId("focus");
    setHoveredId(null);
  }, [symbol]);

  const assets = useApi<AssetsResponse>("/api/market/assets?limit=300");
  const net = useApi<NetworkResponse>(`/api/viz/network?symbol=${encodeURIComponent(symbol)}`, [symbol], { refreshMs: 60000 });
  const view = net.data && net.data.focus.symbol === symbol ? net.data : null;

  const assetRows = assets.data?.instruments;
  // If a symbol is not in the supported catalog, fall back to NVDA once the list is available.
  useEffect(() => {
    if (!assetRows || assetRows.length === 0) return;
    if (!assetRows.some((a) => a.symbol === symbol)) {
      setSymbol(assetRows.some((a) => a.symbol === "NVDA") ? "NVDA" : assetRows[0].symbol);
    }
  }, [assetRows, symbol]);

  const assetOptions = useMemo(() => {
    const rows = assetRows ?? [];
    const order = ["equity", "index", "crypto", "forex", "commodity", "bond", "macro"];
    const sorted = [...rows].sort((a, b) => {
      const diff = order.indexOf(a.asset_class) - order.indexOf(b.asset_class);
      return diff !== 0 ? diff : a.symbol.localeCompare(b.symbol);
    });
    if (sorted.length === 0) return [{ symbol, name: symbol, asset_class: "" } as AssetRow];
    if (!sorted.some((a) => a.symbol === symbol)) return [{ symbol, name: symbol, asset_class: "" } as AssetRow, ...sorted];
    return sorted;
  }, [assetRows, symbol]);

  const changeSymbol = useCallback(
    (next: string) => {
      const clean = next.trim().toUpperCase();
      if (!clean || clean === symbol) return;
      setSymbol(clean);
      onSymbolChange?.(clean);
    },
    [symbol, onSymbolChange],
  );

  const handleSelect = useCallback((id: string) => {
    setSelectedId(id);
    setHoveredId(null);
  }, []);

  const handleHover = useCallback((id: string | null) => setHoveredId(id), []);

  const ask = useCallback((prompt: string) => {
    window.dispatchEvent(new CustomEvent("avel:assistant", { detail: { prompt, auto: true } }));
  }, []);

  const nodes = useMemo(() => view?.nodes ?? [], [view]);
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const selectedNode = nodeById.get(selectedId) ?? nodeById.get("focus") ?? null;
  const effectiveSelectedId = selectedNode?.id ?? "focus";
  const hoveredNode = hoveredId ? nodeById.get(hoveredId) ?? null : null;
  const selectedCorrelation = selectedNode ? nodeCorrelation(selectedNode) : null;

  const rows = useMemo<ConnectionRow[]>(() => {
    if (!view) return [];
    const out: ConnectionRow[] = [];
    for (const node of view.nodes) {
      if (node.kind === "focus") continue;
      const relEdges = view.edges.filter((e) => e.source === node.id || e.target === node.id);
      const labels = Array.from(new Set(relEdges.map((e) => e.label)));
      out.push({ node, relation: labels.join(" · ") || "—", correlation: nodeCorrelation(node) });
    }
    out.sort((a, b) => {
      const ca = a.correlation === null ? -1 : Math.abs(a.correlation);
      const cb = b.correlation === null ? -1 : Math.abs(b.correlation);
      if (cb !== ca) return cb - ca;
      const ka = KIND_ORDER[a.node.kind] ?? 9;
      const kb = KIND_ORDER[b.node.kind] ?? 9;
      return ka - kb || a.node.label.localeCompare(b.node.label);
    });
    return out;
  }, [view]);

  const selectedRelations = useMemo(() => {
    if (!view || !selectedNode) return [];
    const byId = new Map(view.nodes.map((n) => [n.id, n]));
    return view.edges
      .filter((e) => e.source === selectedNode.id || e.target === selectedNode.id)
      .map((edge) => {
        const otherId = edge.source === selectedNode.id ? edge.target : edge.source;
        return { edge, other: byId.get(otherId) ?? null, touchesFocus: edge.source === "focus" || edge.target === "focus" };
      });
  }, [view, selectedNode]);

  const comovementCount = useMemo(
    () => (view ? view.nodes.filter((n) => n.kind !== "focus" && nodeCorrelation(n) !== null).length : 0),
    [view],
  );

  const activeFilter = LINK_FILTERS.find((f) => f.id === linkFilter) ?? LINK_FILTERS[0];
  const linkFilterLabel = activeFilter.id === "all" ? "All links (structure plus computed co-movement)" : activeFilter.id === "classification" ? "Structure only (catalog classification)" : "Co-movement only (90-session correlation)";

  /* ── AI prompts built from the live view state ──────────────────────────── */

  const explainPrompts = useMemo<VizExplainPrompt[]>(() => {
    if (!view) {
      return [
        {
          label: "Explain what I am seeing",
          prompt: `Explain what the Market Intelligence Network shows for ${symbol}, how its links are derived, and its limits. Do not invent connections.`,
        },
      ];
    }
    const focus = view.focus;
    const selectedName = selectedNode ? `${selectedNode.name || selectedNode.label} (${kindLabel(selectedNode.kind)})` : "none";
    const peers = view.nodes.filter((n) => n.kind === "peer").map((n) => n.label);
    const contextNodes = view.nodes.filter((n) => ["index", "currency", "rates"].includes(n.kind)).map((n) => n.label);
    return [
      {
        label: "Explain what I am seeing",
        prompt: `Explain the Market Intelligence Network around ${focus.name} (${focus.symbol}). The active link filter is "${linkFilterLabel}" and the selected node is ${selectedName}. Explain what the links mean, which are catalog classification and which are computed co-movement, and the most important takeaways. Do not treat correlation as causation.`,
      },
      {
        label: "Compare with peers",
        prompt: peers.length
          ? `Compare ${focus.symbol} with its peers shown in the network (${peers.join(", ")}) on price change, sector and 90-session co-movement.`
          : `Explain how ${focus.name} (${focus.symbol}) is classified and what its network does and does not show.`,
      },
      {
        label: "Rates, currency and sector risks",
        prompt: `For ${focus.name} (${focus.symbol}), explain how interest rates, its trading currency (${focus.currency}) and its ${focus.sector || "sector"} classification could matter for risk${contextNodes.length ? ` (network context: ${contextNodes.join(", ")})` : ""}. State clearly what the network data can and cannot show.`,
      },
    ];
  }, [view, selectedNode, linkFilterLabel, symbol]);

  useScreenReporter(
    "viz-network",
    useMemo(
      () => ({
        visualization: "Market Intelligence Network",
        symbol: view?.focus.symbol ?? symbol,
        layers: [linkFilterLabel],
        filters: [view ? `Focus: ${view.focus.name}` : `Focus: ${symbol}`],
        period: "90-session co-movement",
        data_source: view?.data_status?.label,
        note: selectedNode ? `Selected node: ${selectedNode.name || selectedNode.label} (${kindLabel(selectedNode.kind)})` : undefined,
      }),
      [view, symbol, linkFilterLabel, selectedNode],
    ),
  );

  /* ── Controls ───────────────────────────────────────────────────────────── */

  const symbolSelect = (
    <label className="flex min-w-0 items-center gap-1.5">
      <span className={CONTROL_LABEL}>Asset</span>
      <select
        value={symbol}
        onChange={(e) => changeSymbol(e.target.value)}
        className={cn(SELECT_DARK, compact ? "max-w-[128px]" : "max-w-[210px]")}
        aria-label="Focus asset"
      >
        {assetOptions.map((a) => (
          <option key={a.symbol} value={a.symbol} className="bg-[#0b131f]">
            {a.symbol}
            {a.name && a.name !== a.symbol ? ` · ${a.name}` : ""}
          </option>
        ))}
      </select>
    </label>
  );

  const filterControl = (
    <div className="flex items-center gap-0.5 rounded-lg border border-white/10 bg-white/[0.03] p-0.5" role="group" aria-label="Link filter">
      {LINK_FILTERS.map((f) => (
        <button
          key={f.id}
          type="button"
          title={f.hint}
          aria-pressed={linkFilter === f.id}
          onClick={() => setLinkFilter(f.id)}
          className={cn(
            "rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
            linkFilter === f.id ? "bg-[#c6f75a]/85 text-[#061019]" : "text-[#93a6ba] hover:text-white",
          )}
        >
          {compact ? f.short : f.label}
          {f.id === "comovement" && comovementCount > 0 ? ` (${comovementCount})` : ""}
        </button>
      ))}
    </div>
  );

  const quickChips = !compact ? (
    <div className="hide-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto" role="group" aria-label="Quick assets">
      {QUICK_SYMBOLS.map((q) => (
        <button
          key={q}
          type="button"
          aria-pressed={symbol === q}
          onClick={() => changeSymbol(q)}
          className={cn(
            "shrink-0 rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition-colors",
            symbol === q
              ? "border-[#c6f75a]/55 bg-[#c6f75a]/12 text-[#d6f7a0]"
              : "border-white/10 bg-white/[0.03] text-[#93a6ba] hover:border-white/25 hover:text-white",
          )}
        >
          {q}
        </button>
      ))}
    </div>
  ) : null;

  /* ── WebGL fallback: the same connections as a readable list ────────────── */

  const fallback = view ? (
    <div className="grid h-full grid-cols-1 gap-1.5 overflow-auto p-3 sm:grid-cols-2">
      {rows.length === 0 ? (
        <p className="p-3 text-[12px] text-[#93a6ba]">No linked instruments were returned for this asset.</p>
      ) : (
        rows.map(({ node, relation, correlation }) => (
          <div key={node.id} className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-[12px] text-[#dbe5ed]">
            <span className="min-w-0">
              <span className="block truncate font-medium">{node.label}</span>
              <span className="block truncate text-[10.5px] text-[#8fa5b8]">{kindLabel(node.kind)} · {relation}</span>
            </span>
            <span className="shrink-0 text-right">
              <span className="num block text-[11.5px]">
                {node.quote ? `${nodePriceText(node)} ${fmtPct(node.quote.change_pct)}` : "n/a"}
              </span>
              {correlation !== null && <span className="num block text-[10.5px] text-[#8fa5b8]">co-movement {correlation.toFixed(2)}</span>}
            </span>
          </div>
        ))
      )}
    </div>
  ) : null;

  /* ── Surface ────────────────────────────────────────────────────────────── */

  const surface = (
    <VizSurface
      vizId="network"
      title="Market Intelligence Network"
      kicker="Financial Networks · Relationship map"
      compact={compact}
      stageClassName={compact ? undefined : "h-[500px] sm:h-[580px] lg:h-[610px]"}
      meta={
        <>
          <DataStatusChip status={view?.data_status} />
          {view && !compact && <VizPill tone="accent">{view.focus.symbol}</VizPill>}
        </>
      }
      controls={
        <>
          {symbolSelect}
          {filterControl}
          {quickChips}
        </>
      }
      explainPrompts={explainPrompts}
      fallback={fallback}
    >
      {({ settings, reducedMotion, active, resetSignal, compact: isCompact }) => {
        const palette = VIZ_PALETTES[settings.palette];
        return (
          <div className="relative h-full w-full">
            {!view ? (
              net.error ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
                  <Network size={22} className="text-[#ffb056]" />
                  <p className="text-[13px] font-medium text-[#eef4f8]">Network snapshot unavailable</p>
                  <p className="max-w-sm text-[12px] leading-relaxed text-[#93a6ba]">{net.error}</p>
                  <button type="button" onClick={net.refetch} className="rounded-lg border border-white/15 px-3 py-1.5 text-[11.5px] text-[#dfe8ee] hover:bg-white/[0.06]">
                    Try again
                  </button>
                </div>
              ) : (
                <div className="flex h-full items-center justify-center gap-2.5 text-[12px] text-[#93a6ba]" role="status">
                  <Loader2 size={15} className="animate-spin" /> Mapping connections around {symbol}…
                </div>
              )
            ) : (
              <>
                <NetworkScene
                  view={view}
                  settings={settings}
                  reducedMotion={reducedMotion}
                  active={active}
                  resetSignal={resetSignal}
                  compact={isCompact}
                  linkFilter={linkFilter}
                  selectedId={effectiveSelectedId}
                  hoveredId={hoveredId}
                  onHover={handleHover}
                  onSelect={handleSelect}
                />

                {/* Selected node — full view */}
                {!isCompact && selectedNode && (
                  <div className="pointer-events-none absolute left-3 top-3 z-20 hidden w-[252px] rounded-xl border border-white/10 bg-[#060d18]/82 p-3 text-[#e9eff4] shadow-xl backdrop-blur-md sm:block">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[9.5px] font-semibold uppercase tracking-[0.16em] text-[#7f93a8]">
                        {selectedNode.kind === "focus" ? "Focus asset" : kindLabel(selectedNode.kind)}
                      </p>
                      {selectedNode.symbol && (
                        <span className="num rounded-full border border-white/10 px-1.5 py-0.5 text-[9.5px] text-[#9fb2c3]">{selectedNode.symbol}</span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-[13px] font-medium">{selectedNode.name || selectedNode.label}</p>
                    {selectedNode.quote && (
                      <p className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[11px] text-[#a9bac9]">
                        <span className="num text-[13px] text-[#f1f5f8]">{nodePriceText(selectedNode)}</span>
                        <span className={cn("num font-medium", changeHex(selectedNode.quote.change_pct))}>{fmtPct(selectedNode.quote.change_pct)}</span>
                        {selectedNode.quote.is_demo && (
                          <span className="inline-flex items-center gap-1 text-[10px] text-[#e2c58a]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#ffb056]" aria-hidden="true" /> simulated demo
                          </span>
                        )}
                      </p>
                    )}
                    {selectedNode.id !== "focus" && selectedCorrelation !== null && (
                      <p className="mt-1.5 text-[10.5px] text-[#8fa5b8]">
                        Co-movement with {view.focus.symbol} (90 sessions):{" "}
                        <span className={cn("num font-medium", selectedCorrelation >= 0 ? "text-[#8fe5c4]" : "text-[#ffaca6]")}>
                          {selectedCorrelation.toFixed(2)}
                        </span>
                      </p>
                    )}
                    {selectedNode.detail && <p className="mt-1.5 line-clamp-2 text-[10.5px] leading-relaxed text-[#8fa5b8]">{selectedNode.detail}</p>}
                    {selectedRelations.length > 0 && (
                      <p className="mt-1.5 truncate text-[10px] text-[#7f93a8]">
                        {selectedRelations.length} link{selectedRelations.length === 1 ? "" : "s"} ·{" "}
                        {Array.from(new Set(selectedRelations.map((r) => r.edge.label))).slice(0, 3).join(" · ")}
                      </p>
                    )}
                  </div>
                )}

                {/* Selected node — compact embed */}
                {isCompact && selectedNode && (
                  <div className="pointer-events-none absolute bottom-7 left-2 z-20 max-w-[80%] rounded-lg border border-white/10 bg-[#060d18]/86 px-2.5 py-1.5 text-[#e9eff4] shadow-lg backdrop-blur-md">
                    <div className="flex items-center gap-1.5 text-[11px]">
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: nodeColor(selectedNode, palette) }} />
                      <span className="truncate font-medium">{selectedNode.name || selectedNode.label}</span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[10px] text-[#9fb2c3]">
                      <span>{kindLabel(selectedNode.kind)}</span>
                      {selectedNode.quote?.change_pct !== null && selectedNode.quote?.change_pct !== undefined && (
                        <span className={cn("num", changeHex(selectedNode.quote.change_pct))}>{fmtPct(selectedNode.quote.change_pct)}</span>
                      )}
                      {selectedNode.id !== "focus" && selectedCorrelation !== null && <span className="num">co-movement {selectedCorrelation.toFixed(2)}</span>}
                    </div>
                  </div>
                )}

                {/* Hover read-out */}
                {!isCompact && hoveredNode && hoveredNode.id !== selectedNode?.id && (
                  <div className="pointer-events-none absolute right-3 top-3 z-20 hidden rounded-lg border border-white/10 bg-[#060d18]/86 px-2.5 py-1.5 text-[11px] text-[#e2ebf2] shadow-lg backdrop-blur-md sm:block">
                    <span className="font-medium">{hoveredNode.name || hoveredNode.label}</span>
                    <span className="ml-2 text-[#9fb2c3]">{kindLabel(hoveredNode.kind)}</span>
                    {hoveredNode.quote?.change_pct !== null && hoveredNode.quote?.change_pct !== undefined && (
                      <span className={cn("num ml-2", changeHex(hoveredNode.quote.change_pct))}>{fmtPct(hoveredNode.quote.change_pct)}</span>
                    )}
                  </div>
                )}

                {/* Legend */}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-gradient-to-t from-black/60 to-transparent px-3 pb-2 pt-6 text-[10px] text-[#a9bac9]">
                  <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span className="inline-flex items-center gap-1">
                      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: palette.up }} /> price up
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: palette.down }} /> price down
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-0.5 w-3 rounded-full" style={{ backgroundColor: palette.cool }} /> structure
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-0.5 w-3 rounded-full" style={{ backgroundColor: palette.accent }} /> co-movement ≥ 0
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="h-0.5 w-3 rounded-full" style={{ backgroundColor: palette.down }} /> co-movement &lt; 0
                    </span>
                    {!isCompact && <span className="hidden lg:inline">Particles trace relationship links, not measured money flows.</span>}
                  </span>
                  {!isCompact && <span className="hidden sm:inline">Drag to orbit · scroll to zoom · click a node</span>}
                </div>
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

  /* ── Full page: supporting panels from the same payload ─────────────────── */

  const focusPriceLine = view?.focus.quote
    ? `${nodePriceText({ id: "focus", label: view.focus.symbol, kind: "focus", asset_class: view.focus.asset_class, quote: view.focus.quote })} (${fmtPct(view.focus.quote.change_pct)})`
    : null;

  const selectedAskPrompt = !view || !selectedNode
    ? ""
    : selectedNode.id === "focus"
    ? `Explain the most important connections around ${view.focus.name} (${view.focus.symbol}) shown in the network, separating catalog classification from computed co-movement.`
    : `Explain the relationship between ${view.focus.name} (${view.focus.symbol}) and ${selectedNode.name || selectedNode.label} (${kindLabel(selectedNode.kind)}). Evidence shown: ${selectedRelations.map((r) => `${r.edge.label} — ${r.edge.evidence}`).join("; ") || "no direct link listed"}. Distinguish classification from computed co-movement and do not imply causation.`;

  return (
    <div className={cn("space-y-5", className)}>
      {surface}

      {view && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          {/* Connections table */}
          <section className="card overflow-hidden">
            <div className="flex flex-wrap items-end justify-between gap-2 border-b border-line/70 px-4 py-3.5 sm:px-5">
              <div className="min-w-0">
                <p className="kicker">Connections</p>
                <h2 className="mt-0.5 font-display text-[1.25rem] leading-tight">Around {view.focus.name}</h2>
                <p className="mt-1 text-[12px] text-muted">
                  {view.focus.class_label}
                  {view.focus.sector ? ` · ${view.focus.sector}` : ""}
                  {view.focus.country && view.focus.country !== "Global" ? ` · ${view.focus.country}` : ""}
                  {view.focus.quote ? ` · ${focusPriceLine}` : ""}
                </p>
              </div>
              <span className="text-[11px] text-muted">As of {fmtDate(view.as_of, { withTime: true })}</span>
            </div>
            {rows.length === 0 ? (
              <p className="px-4 py-6 text-[12.5px] text-muted sm:px-5">No linked instruments were returned for this asset. The network shows the focus asset alone.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="ed-table">
                  <thead>
                    <tr>
                      <th>Node</th>
                      <th>Type</th>
                      <th className="r">Price / 1D</th>
                      <th className="r">Co-movement</th>
                      <th className="hidden lg:table-cell">Relationship</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ node, relation, correlation }) => (
                      <tr
                        key={node.id}
                        tabIndex={0}
                        onClick={() => handleSelect(node.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            handleSelect(node.id);
                          }
                        }}
                        className={cn("cursor-pointer outline-none focus-visible:bg-surface-2/70", effectiveSelectedId === node.id && "bg-accent/[0.06]")}
                      >
                        <td>
                          <div className="flex items-center gap-2">
                            <span className="sym">{node.label}</span>
                            {node.name && node.name !== node.label && (
                              <span className="hidden max-w-[170px] truncate text-[11.5px] text-muted sm:inline">{node.name}</span>
                            )}
                            {isDemoNode(node) && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" title="Simulated demo data" aria-label="Simulated demo data" />}
                          </div>
                        </td>
                        <td>
                          <span className="chip px-2 py-0.5 text-[10.5px]">{kindLabel(node.kind)}</span>
                        </td>
                        <td className="r">
                          {node.quote ? (
                            <span className="num whitespace-nowrap text-[12px]">
                              {nodePriceText(node)}{" "}
                              <span className={cn("ml-1", changeTheme(node.quote.change_pct))}>{fmtPct(node.quote.change_pct)}</span>
                            </span>
                          ) : (
                            <span className="text-[11.5px] text-muted">no quote</span>
                          )}
                        </td>
                        <td className={cn("r num", correlation === null ? "text-muted" : correlation >= 0 ? "up" : "down")}>
                          {correlation === null ? "—" : correlation.toFixed(2)}
                        </td>
                        <td className="hidden max-w-[220px] truncate text-[11.5px] text-muted lg:table-cell" title={relation}>
                          {relation}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line/70 px-4 py-2.5 text-[11px] text-muted sm:px-5">
              <span><span className="font-medium text-ink">Co-movement</span> = Pearson correlation of daily returns over 90 sessions, where history allows.</span>
              <span>Click a row to select the node in the 3D view.</span>
            </div>
          </section>

          {/* Right rail */}
          <div className="space-y-4">
            {selectedNode && (
              <section className="card p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="kicker">Selected node</p>
                  <span className="chip px-2 py-0.5 text-[10.5px]">{kindLabel(selectedNode.kind)}</span>
                </div>
                <h2 className="mt-1 font-display text-[1.4rem] leading-tight">{selectedNode.name || selectedNode.label}</h2>
                <p className="mt-0.5 text-[12px] text-muted">
                  {selectedNode.label}
                  {selectedNode.detail ? ` · ${selectedNode.detail}` : ""}
                </p>

                {selectedNode.quote && (
                  <div className="mt-3 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                    <span className="num text-[17px] font-medium text-ink">{nodePriceText(selectedNode)}</span>
                    <span className={cn("num text-[13px] font-medium", changeTheme(selectedNode.quote.change_pct))}>{fmtPct(selectedNode.quote.change_pct)}</span>
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
                      {isDemoNode(selectedNode) && <span className="h-1.5 w-1.5 rounded-full bg-warn" aria-hidden="true" />}
                      {selectedNode.quote.source_label || (selectedNode.quote.is_demo ? "Demo generator" : "Provider")}
                      {selectedNode.quote.freshness_label ? ` · ${selectedNode.quote.freshness_label}` : ""}
                      {isDemoNode(selectedNode) ? " · simulated demo" : ""}
                    </span>
                  </div>
                )}

                {selectedNode.id !== "focus" && selectedCorrelation !== null && (
                  <p className="mt-2 text-[12px] text-muted">
                    Co-movement with {view.focus.symbol} over 90 sessions:{" "}
                    <span className={cn("num font-medium", selectedCorrelation >= 0 ? "up" : "down")}>{selectedCorrelation.toFixed(2)}</span>
                  </p>
                )}

                {selectedRelations.length > 0 && (
                  <ul className="mt-3 space-y-2">
                    {selectedRelations.slice(0, 6).map(({ edge, other, touchesFocus }) => (
                      <li key={edge.id} className="rounded-lg border border-line/70 bg-surface/50 px-2.5 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12px] font-medium text-ink">
                            {edge.label}
                            {other ? ` → ${other.name || other.label}` : ""}
                          </span>
                          {touchesFocus && typeof edge.correlation === "number" && (
                            <span className={cn("num shrink-0 text-[11px]", edge.correlation >= 0 ? "up" : "down")}>
                              co-movement {edge.correlation.toFixed(2)}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{edge.evidence}</p>
                      </li>
                    ))}
                  </ul>
                )}

                {selectedRelations.length === 0 && selectedNode.id !== "focus" && (
                  <p className="mt-3 rounded-lg border border-line/70 bg-surface/50 px-2.5 py-2 text-[11.5px] leading-relaxed text-muted">
                    No direct link is listed between this node and the focus asset in the current payload.
                  </p>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {selectedNode.symbol && (
                    <Link href={`/terminal?symbol=${encodeURIComponent(selectedNode.symbol)}`} className="btn btn-sm">
                      Open chart <ArrowUpRight size={12} />
                    </Link>
                  )}
                  <button type="button" className="btn btn-sm" onClick={() => ask(selectedAskPrompt)}>
                    <Sparkles size={12} /> Ask AI about this link
                  </button>
                </div>
              </section>
            )}

            {view.suggested_prompts.length > 0 && (
              <section className="card p-4 sm:p-5">
                <p className="kicker">Questions for the AI desk</p>
                <h2 className="mt-1 font-display text-[1.18rem] leading-snug">Start from this network</h2>
                <div className="mt-2.5 space-y-1.5">
                  {view.suggested_prompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => ask(prompt)}
                      className="flex w-full items-start gap-2 rounded-lg border border-line/70 bg-surface/50 px-2.5 py-2 text-left text-[12px] leading-snug text-ink transition-colors hover:border-accent/40 hover:bg-surface-2/60"
                    >
                      <Sparkles size={12} className="mt-0.5 shrink-0 text-accent" />
                      <span>{prompt}</span>
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-muted">Answers use your saved research engine and are stored in your library. AI analysis is read-only.</p>
              </section>
            )}

            <section className="card p-4 sm:p-5">
              <p className="kicker">Method &amp; limits</p>
              <h2 className="mt-1 font-display text-[1.18rem] leading-snug">Relationships, not causation</h2>
              <ul className="mt-2.5 space-y-2 text-[12.5px] leading-relaxed text-muted">
                {view.notes.map((note, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent/70" aria-hidden="true" />
                    <span>{note}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line/70 pt-3 text-[11px] text-muted">
                <span className="chip">{view.data_status.label}</span>
                {view.data_status.demo > 0 && <span className="chip border-warn/40 text-warn">Amber dots mark simulated demo quotes</span>}
                <span>As of {fmtDate(view.as_of, { withTime: true })}</span>
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-muted">
                Engine: {view.engine}. Data layers and filters are in the stage controls; every figure keeps its source.
              </p>
            </section>
          </div>
        </div>
      )}

      {!view && net.loading && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]" aria-hidden="true">
          <div className="skeleton h-[320px] rounded-2xl" />
          <div className="space-y-4">
            <div className="skeleton h-[200px] rounded-2xl" />
            <div className="skeleton h-[140px] rounded-2xl" />
          </div>
        </div>
      )}
    </div>
  );
}
