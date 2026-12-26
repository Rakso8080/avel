"use client";

/**
 * Portfolio Universe — flagship visualization (vizId "portfolio-universe").
 *
 * Built only from the user's real tracked portfolios (GET /api/portfolios and
 * GET /api/portfolios/{id}). No demo portfolio and no invented positions: when
 * the account holds no portfolio the stage explains how to create one. Demo
 * prices from the market-data layer are always labelled.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight, Briefcase, Loader2, Sparkles } from "lucide-react";
import { useApi } from "@/lib/hooks";
import { useScreenReporter } from "@/lib/screen";
import { useVizSettings } from "@/lib/viz/prefs";
import { VIZ_PALETTES } from "@/lib/viz/presets";
import type { DataStatusLite, VizPageProps } from "@/lib/viz/types";
import type { PortfolioDetail, PortfolioSummary } from "@/lib/types";
import { AnimatedNumber } from "@/components/motion";
import { DataStatusChip, VizPill, VizSurface, type VizExplainPrompt } from "@/components/viz/engine/VizSurface";
import { fmtMoney, fmtMoneySigned } from "@/components/wealth/shared";
import { clamp, cn, fmtDate, fmtPct } from "@/lib/format";
import PortfolioScene from "./Scene";
import {
  assetClassLabel,
  assetKeyFromClass,
  assetKeyFromLabel,
  buildUniverse,
  classColor,
  type UniverseBody,
} from "./model";

type PortfolioRow = PortfolioSummary & { cash?: number | null; holdings_count?: number; error?: string | null };

const SELECT_DARK =
  "h-8 rounded-lg border border-white/10 bg-white/[0.04] px-2 text-[11.5px] text-[#dfe8ee] outline-none transition-colors hover:border-white/25 focus:border-[#c6f75a]/60";
const CONTROL_LABEL = "text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]";

/* ── Small presentational helpers ──────────────────────────────────────────── */

function CenterNote({ icon, title, body, action }: { icon?: ReactNode; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2.5 px-6 text-center" role="status">
      {icon && <span className="text-[#9fb2c3]">{icon}</span>}
      <p className="text-[13px] font-medium text-[#eef4f8]">{title}</p>
      {body && <p className="max-w-sm text-[12px] leading-relaxed text-[#93a6ba]">{body}</p>}
      {action}
    </div>
  );
}

function RetryButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="rounded-lg border border-white/15 px-3 py-1.5 text-[11.5px] text-[#dfe8ee] transition-colors hover:bg-white/[0.06]">
      Try again
    </button>
  );
}

function ReadStat({ label, value, tone }: { label: string; value: string; tone?: "up" | "down" }) {
  return (
    <div>
      <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">{label}</dt>
      <dd className={cn("num mt-0.5 text-[13px] text-ink", tone === "up" && "up", tone === "down" && "down")}>{value}</dd>
    </div>
  );
}

function compactNumber(value: number | null | undefined, digits = 4): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return value.toLocaleString("en-US", { maximumFractionDigits: digits });
}

function toneOf(value: number | null | undefined): "up" | "down" | undefined {
  if (value === null || value === undefined || !Number.isFinite(value) || value === 0) return undefined;
  return value > 0 ? "up" : "down";
}

function askAssistant(prompt: string) {
  window.dispatchEvent(new CustomEvent("avel:assistant", { detail: { prompt, auto: true } }));
}

/* ── Page ──────────────────────────────────────────────────────────────────── */

export default function PortfolioUniversePage({ compact = false, initialSymbol, onSymbolChange, className }: VizPageProps) {
  const { settings } = useVizSettings();
  const palette = VIZ_PALETTES[settings.palette];

  const list = useApi<PortfolioRow[]>("/api/portfolios", [], { refreshMs: 60000 });
  const portfolios = useMemo<PortfolioRow[]>(() => (Array.isArray(list.data) ? list.data : []), [list.data]);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  useEffect(() => {
    if (!list.data) return;
    setSelectedId((prev) => {
      if (prev !== null && list.data!.some((p) => p.id === prev)) return prev;
      return list.data!.find((p) => !p.error)?.id ?? list.data![0]?.id ?? null;
    });
  }, [list.data]);

  const detail = useApi<PortfolioDetail>(selectedId !== null ? `/api/portfolios/${selectedId}` : null, [selectedId], { refreshMs: 60000 });
  const d = detail.data && detail.data.id === selectedId ? detail.data : null;
  const ccy = d?.base_currency || "USD";

  const [selectedSymbol, setSelectedSymbol] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [resetSignal, setResetSignal] = useState(0);

  const universe = useMemo(() => buildUniverse(d, palette), [d, palette]);

  // Keep the selection valid per portfolio; honour initialSymbol from workspaces when it matches a holding.
  const holdingsKey = d ? `${d.id}:${d.holdings.map((h) => h.symbol).join(",")}:${universe.hasCash ? "cash" : ""}` : "";
  useEffect(() => {
    if (!d) {
      setSelectedSymbol(null);
      return;
    }
    const wanted = (initialSymbol || "").trim().toUpperCase();
    setSelectedSymbol((prev) => {
      if (wanted) {
        const direct = d.holdings.find((h) => h.symbol.toUpperCase() === wanted);
        if (direct) return direct.symbol;
        if (wanted === "CASH" && universe.hasCash) return "cash";
      }
      if (prev === "cash") {
        if (universe.hasCash) return "cash";
        const fallback = d.holdings.slice().sort((a, b) => (b.weight_pct ?? 0) - (a.weight_pct ?? 0))[0];
        return fallback?.symbol ?? null;
      }
      if (prev && d.holdings.some((h) => h.symbol === prev)) return prev;
      const top = d.holdings.slice().sort((a, b) => (b.weight_pct ?? 0) - (a.weight_pct ?? 0))[0];
      if (top) return top.symbol;
      return universe.hasCash ? "cash" : null;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holdingsKey, initialSymbol]);

  const selectedBody = useMemo<UniverseBody | null>(
    () => (selectedSymbol ? universe.bodies.find((b) => b.id === selectedSymbol) ?? null : null),
    [universe, selectedSymbol],
  );
  const hoveredBody = useMemo<UniverseBody | null>(
    () => (hoveredId ? universe.bodies.find((b) => b.id === hoveredId) ?? null : null),
    [universe, hoveredId],
  );
  const selectedHolding = selectedBody?.holding ?? null;
  const largest = useMemo<UniverseBody | null>(
    () =>
      universe.bodies
        .filter((b) => b.kind === "holding")
        .slice()
        .sort((a, b) => b.weightPct - a.weightPct)[0] ?? null,
    [universe],
  );

  const sortedHoldings = useMemo(
    () => (d ? d.holdings.slice().sort((a, b) => (b.weight_pct ?? 0) - (a.weight_pct ?? 0)) : []),
    [d],
  );
  const bodyBySymbol = useMemo(() => {
    const map = new Map<string, UniverseBody>();
    for (const b of universe.bodies) map.set(b.id, b);
    return map;
  }, [universe]);

  const status: DataStatusLite | null = useMemo(() => {
    if (!d || d.holdings.length === 0) return null;
    const demoAssets = Array.isArray(d.quote_meta?.is_demo_assets) ? d.quote_meta!.is_demo_assets : [];
    const demoCount = Math.min(
      d.holdings.length,
      demoAssets.length > 0 ? demoAssets.length : d.holdings.filter((h) => h.is_demo).length,
    );
    const liveCount = d.holdings.length - demoCount;
    return {
      total: d.holdings.length,
      demo: demoCount,
      live: liveCount,
      label: liveCount > 0 ? `${liveCount} live/delayed · ${demoCount} simulated demo` : `${demoCount} simulated demo`,
    };
  }, [d]);

  const hasDemo = Boolean(status && status.demo > 0) || Boolean(d?.quote_meta?.has_demo ?? d?.is_demo);

  const selectBody = useCallback(
    (id: string | null) => {
      setSelectedSymbol(id);
      if (!id) return;
      const body = universe.bodies.find((b) => b.id === id);
      if (body?.kind === "holding" && onSymbolChange) onSymbolChange(body.symbol);
    },
    [universe, onSymbolChange],
  );

  const topMix = useMemo(
    () =>
      universe.bodies
        .filter((b) => b.kind === "holding")
        .slice()
        .sort((a, b) => b.weightPct - a.weightPct)
        .slice(0, 3)
        .map((b) => `${b.symbol} ${b.weightPct.toFixed(1)}%`)
        .join(", "),
    [universe],
  );
  const classMix = useMemo(
    () => universe.rings.map((r) => `${r.label} ${r.weightPct.toFixed(1)}%`).join(", "),
    [universe],
  );

  const explainPrompts: VizExplainPrompt[] = useMemo(() => {
    if (!d) return [];
    const name = d.name;
    const selectedSentence = selectedBody
      ? `${selectedBody.name} (${selectedBody.symbol}) is ${selectedBody.weightPct.toFixed(2)}% of total portfolio value, worth ${fmtMoney(selectedBody.value, ccy)}`
      : "No holding is selected";
    const largestLabel = largest ? `${largest.name} (${largest.symbol}, weight ${largest.weightPct.toFixed(1)}%)` : "the largest holding";
    return [
      {
        label: "Explain this allocation and concentration",
        prompt: `Explain what I am seeing in the Portfolio Universe for "${name}". Total value ${fmtMoney(d.total_value, ccy)} across ${d.holdings.length} holdings; largest holdings: ${topMix || "none"}; asset-class mix: ${classMix || "unavailable"}. Explain the allocation, concentration risk and what to watch. Treat any simulated demo prices as demo.`,
      },
      {
        label: selectedBody ? `Explain the ${selectedBody.symbol} position` : "Explain the biggest position",
        prompt: `Explain this position's contribution to "${name}": ${selectedSentence}. Compare it with the other holdings and explain how it affects portfolio risk and returns. Use the recorded portfolio values on screen, and state clearly when prices are simulated demo prices.`,
      },
      {
        label: "Hypothetical: 10% fall in the largest holding",
        prompt: `Hypothetical scenario, not a forecast: what would a 10% fall in ${largestLabel} do to the value of "${name}"? Estimate the direct first-order effect on total portfolio value, show the arithmetic, and explain that the real outcome depends on correlations and the other holdings.`,
      },
    ];
  }, [d, ccy, selectedBody, largest, topMix, classMix]);

  useScreenReporter(
    "viz-portfolio-universe",
    useMemo(
      () =>
        d
          ? {
              visualization: "Portfolio Universe",
              symbols: d.holdings.map((h) => h.symbol),
              symbol: selectedBody && selectedBody.kind === "holding" ? selectedBody.symbol : undefined,
              filters: [d.name],
              period: "Latest prices",
              layers: ["Asset-class orbits", "Body size = portfolio weight"],
              data_source: hasDemo
                ? "Includes simulated demo prices · values from recorded transactions"
                : "Live/delayed prices · values from recorded transactions",
              note: selectedBody ? `Selected: ${selectedBody.name} (${selectedBody.weightPct.toFixed(2)}% weight)` : undefined,
            }
          : { visualization: "Portfolio Universe", note: "No portfolio selected" },
      [d, selectedBody, hasDemo],
    ),
  );

  /* ── Shared stage blocks ─────────────────────────────────────────────────── */

  const emptyStage = (
    <div className="flex h-full items-center justify-center p-4">
      <div className="max-w-sm rounded-2xl border border-white/10 bg-[#060d18]/78 p-5 text-center backdrop-blur-md">
        <span className="mx-auto grid h-11 w-11 place-items-center rounded-xl border border-white/10 bg-white/[0.04] text-[#ffb056]">
          <Briefcase size={19} />
        </span>
        <p className="mt-3 text-[14px] font-medium text-[#f1f5f8]">No portfolio yet</p>
        <p className="mt-1.5 text-[12px] leading-relaxed text-[#93a6ba]">
          The Portfolio Universe is built from your own tracked portfolios. Record transactions in Portfolio to see your holdings in 3D. No demo positions are created for you.
        </p>
        <Link
          href="/portfolio"
          className="mt-3.5 inline-flex items-center gap-1.5 rounded-lg border border-[#c6f75a]/50 bg-[#c6f75a]/15 px-3 py-1.5 text-[11.5px] font-medium text-[#c9f5ec] transition-colors hover:bg-[#c6f75a]/25"
        >
          Open Portfolio <ArrowUpRight size={12} />
        </Link>
      </div>
    </div>
  );

  const fallbackNode = (() => {
    if (list.loading && !list.data) {
      return <CenterNote icon={<Loader2 size={15} className="animate-spin" />} title="Loading portfolios…" />;
    }
    if (list.error && !list.data) {
      return <CenterNote title="Portfolios unavailable" body={list.error} action={<RetryButton onClick={list.refetch} />} />;
    }
    if (portfolios.length === 0) return emptyStage;
    if (selectedId !== null && detail.error && !d) {
      return <CenterNote title="Portfolio could not be valued" body={detail.error} action={<RetryButton onClick={detail.refetch} />} />;
    }
    if (!d) {
      return <CenterNote icon={<Loader2 size={15} className="animate-spin" />} title="Valuing portfolio…" />;
    }
    if (d.holdings.length === 0) {
      return (
        <div className="flex h-full items-center justify-center p-4 text-center text-[12px] leading-relaxed text-[#93a6ba]">
          No open holdings in this portfolio. Cash is {fmtMoney(d.cash, ccy)}
          {universe.hasCash ? ` (${universe.cashWeightPct.toFixed(1)}% of value)` : ""}.
        </div>
      );
    }
    return (
      <div className="grid h-full grid-cols-1 content-start gap-1.5 overflow-auto p-3 sm:grid-cols-2">
        {sortedHoldings.map((h) => {
          const body = bodyBySymbol.get(h.symbol);
          return (
            <button
              key={h.symbol}
              type="button"
              onClick={() => selectBody(h.symbol)}
              className={cn(
                "flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-[11.5px] transition-colors",
                selectedSymbol === h.symbol
                  ? "border-[#c6f75a]/50 bg-[#c6f75a]/10 text-white"
                  : "border-white/10 bg-white/[0.03] text-[#dbe5ed] hover:border-white/25",
              )}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: body?.color }} aria-hidden="true" />
                <span className="truncate font-medium">{h.symbol}</span>
              </span>
              <span className="num shrink-0 text-[11px] text-[#9fb2c3]">
                {(h.weight_pct ?? 0).toFixed(1)}% · {fmtMoney(h.market_value, ccy)}
              </span>
            </button>
          );
        })}
        {universe.hasCash && (
          <button
            type="button"
            onClick={() => selectBody("cash")}
            className={cn(
              "flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-[11.5px] transition-colors",
              selectedSymbol === "cash"
                ? "border-[#c6f75a]/50 bg-[#c6f75a]/10 text-white"
                : "border-white/10 bg-white/[0.03] text-[#dbe5ed] hover:border-white/25",
            )}
          >
            <span className="font-medium">Cash</span>
            <span className="num shrink-0 text-[11px] text-[#9fb2c3]">
              {universe.cashWeightPct.toFixed(1)}% · {fmtMoney(d.cash, ccy)}
            </span>
          </button>
        )}
      </div>
    );
  })();

  const controlsNode =
    portfolios.length > 1 ? (
      <>
        <label className="flex items-center gap-1.5">
          <span className={CONTROL_LABEL}>Portfolio</span>
          <select
            value={selectedId ?? ""}
            onChange={(e) => {
              setSelectedId(Number(e.target.value));
              setHoveredId(null);
            }}
            className={SELECT_DARK}
            aria-label="Portfolio"
          >
            {portfolios.map((p) => (
              <option key={p.id} value={p.id} className="bg-[#0b131f]">
                {p.name}
              </option>
            ))}
          </select>
        </label>
        {d && (
          <span className="text-[10.5px] text-[#7f93a8]">
            {d.holdings.length} holdings{universe.hasCash ? ` · ${universe.cashWeightPct.toFixed(1)}% cash` : ""} · weights include cash
          </span>
        )}
      </>
    ) : d ? (
      <>
        <span className="inline-flex items-center gap-1.5 text-[11.5px] text-[#c3d2df]">
          <Briefcase size={12} className="text-[#ffb056]" /> {d.name}
        </span>
        <span className="text-[10.5px] text-[#7f93a8]">
          {d.holdings.length} holdings{universe.hasCash ? ` · ${universe.cashWeightPct.toFixed(1)}% cash` : ""} · weights include cash
        </span>
      </>
    ) : undefined;

  const surface = (
    <VizSurface
      vizId="portfolio-universe"
      title="Portfolio Universe"
      kicker="Company & Portfolio · Allocation in 3D"
      compact={compact}
      stageClassName={compact ? undefined : "h-[500px] sm:h-[580px] lg:h-[620px]"}
      onResetView={() => setResetSignal((n) => n + 1)}
      meta={
        <>
          <DataStatusChip status={status} />
          {d && status === null && <VizPill>{compact ? "No holdings" : "No open holdings"}</VizPill>}
          {d && !compact && !hasDemo && d.holdings.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-[#a9bac9]">
              <AnimatedNumber value={d.total_value} format={(v) => fmtMoney(v, ccy)} className="num" />
            </span>
          )}
        </>
      }
      controls={controlsNode}
      explainPrompts={explainPrompts}
      fallback={fallbackNode}
    >
      {({ settings: s, reducedMotion, active, resetSignal: viewReset }) => {
        if (list.loading && !list.data) {
          return <CenterNote icon={<Loader2 size={15} className="animate-spin" />} title="Loading portfolios…" />;
        }
        if (list.error && !list.data) {
          return <CenterNote title="Portfolios unavailable" body={list.error} action={<RetryButton onClick={list.refetch} />} />;
        }
        if (portfolios.length === 0) return emptyStage;
        if (selectedId !== null && detail.loading && !d) {
          return <CenterNote icon={<Loader2 size={15} className="animate-spin" />} title="Valuing portfolio…" />;
        }
        if (selectedId !== null && detail.error && !d) {
          return <CenterNote title="Portfolio could not be valued" body={detail.error} action={<RetryButton onClick={detail.refetch} />} />;
        }
        if (!d) return null;

        const cashOnly = d.holdings.length === 0;

        return (
          <div className="relative h-full w-full">
            <PortfolioScene
              universe={universe}
              palette={palette}
              settings={s}
              reducedMotion={reducedMotion}
              active={active}
              compact={compact}
              resetSignal={Math.max(viewReset, resetSignal)}
              selectedId={selectedSymbol}
              hoveredId={hoveredId}
              onSelect={selectBody}
              onHover={setHoveredId}
            />

            {/* Selected body card */}
            {selectedBody && !cashOnly && (
              <div
                className={cn(
                  "pointer-events-none absolute z-20 rounded-xl border border-white/10 bg-[#060d18]/82 text-[#e9eff4] shadow-xl backdrop-blur-md",
                  compact ? "left-2 top-2 w-[158px] px-2.5 py-2" : "left-3 top-3 w-[236px] p-3",
                )}
              >
                {compact ? (
                  <>
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="truncate text-[11.5px] font-medium">{selectedBody.symbol}</span>
                      <span className="num shrink-0 text-[11.5px]" style={{ color: selectedBody.color }}>
                        {selectedBody.weightPct.toFixed(1)}%
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[10px] text-[#93a6ba]">
                      {fmtMoney(selectedBody.value, ccy)}
                      {selectedBody.kind === "holding" && (
                        <>
                          {" · "}
                          <span
                            className={cn(
                              "num",
                              (selectedBody.holding?.day_change_pct ?? 0) > 0
                                ? "text-[#b8f24a]"
                                : (selectedBody.holding?.day_change_pct ?? 0) < 0
                                ? "text-[#ff5c8f]"
                                : "text-[#9fb2c3]",
                            )}
                          >
                            {fmtPct(selectedBody.holding?.day_change_pct)}
                          </span>
                        </>
                      )}
                    </p>
                  </>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-[12.5px] font-medium">{selectedBody.kind === "cash" ? "Cash" : selectedBody.symbol}</p>
                      <span className="inline-flex shrink-0 items-center gap-1 text-[9px] font-semibold uppercase tracking-[0.1em] text-[#8fa5b8]">
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: selectedBody.color }} aria-hidden="true" />
                        {selectedBody.classLabel}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[10.5px] text-[#8fa5b8]">{selectedBody.name}</p>
                    <div className="mt-2 flex items-baseline gap-2">
                      <span className="num text-[21px] font-medium leading-none text-[#f1f5f8]">{selectedBody.weightPct.toFixed(2)}%</span>
                      <span className="text-[9.5px] font-semibold uppercase tracking-[0.12em] text-[#7f93a8]">of portfolio</span>
                    </div>
                    <p className="num mt-1.5 text-[11.5px] text-[#c3d2df]">{fmtMoney(selectedBody.value, ccy)}</p>
                    <div className="mt-2 space-y-1 border-t border-white/[0.08] pt-2 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[#8fa5b8]">Day</span>
                        <span
                          className={cn(
                            "num",
                            (selectedBody.holding?.day_change_pct ?? 0) > 0
                              ? "text-[#b8f24a]"
                              : (selectedBody.holding?.day_change_pct ?? 0) < 0
                              ? "text-[#ff5c8f]"
                              : "text-[#9fb2c3]",
                          )}
                        >
                          {selectedBody.kind === "holding" ? fmtPct(selectedBody.holding?.day_change_pct) : "—"}
                        </span>
                      </div>
                      {selectedBody.holding && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#8fa5b8]">Unrealised P&amp;L</span>
                          <span
                            className={cn(
                              "num",
                              selectedBody.holding.unrealized_pnl > 0
                                ? "text-[#b8f24a]"
                                : selectedBody.holding.unrealized_pnl < 0
                                ? "text-[#ff5c8f]"
                                : "text-[#c3d2df]",
                            )}
                          >
                            {fmtMoneySigned(selectedBody.holding.unrealized_pnl, ccy)}
                          </span>
                        </div>
                      )}
                    </div>
                    {selectedBody.isDemo && (
                      <p className="mt-2 flex items-center gap-1.5 text-[10px] text-[#f0cb8e]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[#ffb056]" aria-hidden="true" /> Simulated demo price
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Asset-class legend */}
            {!compact && universe.rings.length > 0 && (
              <div className="pointer-events-none absolute right-3 top-3 z-20 hidden w-[170px] rounded-xl border border-white/10 bg-[#060d18]/78 p-2.5 text-[#e9eff4] backdrop-blur-md md:block">
                <p className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]">Asset-class orbits</p>
                <ul className="mt-1.5 space-y-1">
                  {universe.rings.map((r) => (
                    <li key={r.key} className="flex items-center justify-between gap-2 text-[10.5px] text-[#c3d2df]">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: r.color }} aria-hidden="true" />
                        <span className="truncate">{r.label}</span>
                      </span>
                      <span className="num shrink-0 text-[#8fa5b8]">{r.weightPct.toFixed(1)}%</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Hover read-out */}
            {hoveredBody && hoveredBody.id !== selectedBody?.id && !compact && (
              <div className="pointer-events-none absolute bottom-9 right-3 z-20 rounded-lg border border-white/10 bg-[#060d18]/85 px-2.5 py-1.5 text-[11px] text-[#e2ebf2] shadow-lg backdrop-blur-md">
                <span className="font-medium">{hoveredBody.symbol}</span>
                <span className="ml-2 text-[#9fb2c3]">{hoveredBody.name}</span>
                <span className="num ml-2 text-[#9fb2c3]">{hoveredBody.weightPct.toFixed(1)}%</span>
                {hoveredBody.holding && (
                  <span
                    className={cn(
                      "num ml-2",
                      (hoveredBody.holding.day_change_pct ?? 0) > 0
                        ? "text-[#b8f24a]"
                        : (hoveredBody.holding.day_change_pct ?? 0) < 0
                        ? "text-[#ff5c8f]"
                        : "text-[#9fb2c3]",
                    )}
                  >
                    {fmtPct(hoveredBody.holding.day_change_pct)}
                  </span>
                )}
              </div>
            )}

            {/* Cash-only note */}
            {cashOnly && (
              <div className="absolute left-1/2 top-3 z-20 w-[min(300px,86%)] -translate-x-1/2 rounded-xl border border-white/10 bg-[#060d18]/86 p-2.5 text-center text-[11.5px] text-[#dbe5ed] shadow-lg backdrop-blur-md">
                <p className="font-medium">No open holdings · cash only</p>
                <p className="mt-0.5 text-[10.5px] text-[#93a6ba]">
                  Cash is {fmtMoney(d.cash, ccy)}
                  {universe.hasCash ? ` (${universe.cashWeightPct.toFixed(1)}% of value)` : ""}.
                </p>
                <Link href="/portfolio" className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#a9efe3] hover:underline">
                  Add a transaction in Portfolio <ArrowUpRight size={11} />
                </Link>
              </div>
            )}

            {/* Bottom legend */}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-gradient-to-t from-black/55 to-transparent px-3 pb-2.5 pt-6 text-[10px] text-[#a9bac9]">
              <span>
                {compact
                  ? "Size = portfolio weight · ring = asset-class weight"
                  : "Body size = portfolio weight · orbit ring = asset-class weight · click a body to select"}
              </span>
              {!compact && <span className="hidden sm:inline">Drag to orbit · scroll or pinch to zoom · values from recorded transactions</span>}
            </div>
          </div>
        );
      }}
    </VizSurface>
  );

  if (compact) {
    return <div className={cn("h-full min-h-0", className)}>{surface}</div>;
  }

  const selectedPrompt = explainPrompts[1]?.prompt ?? "";

  return (
    <div className={cn("space-y-5", className)}>
      {surface}

      {d && (
        <>
          <section className="card overflow-hidden">
            <div className="flex flex-wrap items-end justify-between gap-2 border-b border-line/70 px-4 py-3.5 sm:px-5">
              <div>
                <p className="kicker">Positions</p>
                <h2 className="mt-0.5 font-display text-[1.25rem] leading-tight">Holdings in the universe</h2>
              </div>
              <span className="text-[11px] text-muted">
                {d.name} · {d.holdings.length} open {d.holdings.length === 1 ? "holding" : "holdings"} · valued at latest prices
              </span>
            </div>
            {d.holdings.length === 0 ? (
              <div className="px-5 py-6 text-[12.5px] leading-relaxed text-muted">
                No open holdings yet. Cash is {fmtMoney(d.cash, ccy)}.{" "}
                <Link href="/portfolio" className="link">
                  Record a transaction in Portfolio
                </Link>{" "}
                to add positions.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="ed-table min-w-[740px]">
                  <thead>
                    <tr>
                      <th>Instrument</th>
                      <th>Class</th>
                      <th>Weight</th>
                      <th className="r">Market value</th>
                      <th className="r">Day</th>
                      <th className="r">Unrealised P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedHoldings.map((h) => {
                      const body = bodyBySymbol.get(h.symbol);
                      const color = body?.color ?? classColor(assetKeyFromClass(h.asset_class), palette);
                      const active = selectedSymbol === h.symbol;
                      return (
                        <tr key={h.symbol} className={cn("cursor-pointer", active && "bg-accent/[0.06]")} onClick={() => selectBody(h.symbol)}>
                          <td>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                selectBody(h.symbol);
                              }}
                              className="num text-[12.5px] font-semibold text-ink hover:text-accent"
                            >
                              {h.symbol}
                            </button>
                            <div className="mt-0.5 flex items-center gap-1.5">
                              <span className="text-[11px] text-muted">{h.name}</span>
                              {h.is_demo && (
                                <span
                                  className="inline-block h-1.5 w-1.5 rounded-full bg-warn"
                                  title="Valued with a simulated demo price"
                                  aria-label="Simulated demo price"
                                />
                              )}
                            </div>
                          </td>
                          <td>
                            <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted">
                              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
                              {body?.classLabel ?? assetClassLabel(assetKeyFromClass(h.asset_class))}
                            </span>
                          </td>
                          <td>
                            <div className="flex items-center gap-2">
                              <div className="h-1.5 w-16 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
                                <div className="h-full rounded-full" style={{ width: `${clamp(h.weight_pct ?? 0, 0, 100)}%`, backgroundColor: color }} />
                              </div>
                              <span className="num text-[12px] text-ink">{(h.weight_pct ?? 0).toFixed(2)}%</span>
                            </div>
                          </td>
                          <td className="r num">{fmtMoney(h.market_value, ccy)}</td>
                          <td className={cn("r num", toneOf(h.day_change_pct) === "up" ? "up" : toneOf(h.day_change_pct) === "down" ? "down" : "")}>
                            {fmtPct(h.day_change_pct)}
                          </td>
                          <td className={cn("r num", h.unrealized_pnl > 0 ? "up" : h.unrealized_pnl < 0 ? "down" : "")}>
                            {fmtMoneySigned(h.unrealized_pnl, ccy)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {hasDemo && d.holdings.length > 0 && (
              <p className="border-t border-line/70 px-5 py-2.5 text-[11px] leading-relaxed text-muted">
                Some holdings are valued with simulated demo prices (amber dot). {status ? status.label : ""}. Values are illustrative, not real market valuations.
              </p>
            )}
          </section>

          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
            <section className="card p-4 sm:p-5">
              <p className="kicker">Selected position</p>
              {selectedBody ? (
                <>
                  <div className="mt-1.5 flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="font-display text-[1.3rem] leading-tight text-ink">
                        {selectedBody.kind === "cash" ? "Cash" : selectedBody.name}
                      </h2>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-muted">
                        {selectedBody.kind === "holding" && <span className="num font-semibold text-ink">{selectedBody.symbol}</span>}
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: selectedBody.color }} aria-hidden="true" />
                          {selectedBody.classLabel}
                        </span>
                        {selectedBody.isDemo && (
                          <span className="inline-flex items-center gap-1 text-warn">
                            <span className="h-1.5 w-1.5 rounded-full bg-warn" aria-hidden="true" /> Simulated demo price
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="num text-[1.6rem] font-medium leading-none tracking-[-0.02em] text-ink">{selectedBody.weightPct.toFixed(2)}%</p>
                      <p className="mt-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">of portfolio</p>
                    </div>
                  </div>
                  <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line/70 pt-3.5 sm:grid-cols-3">
                    <ReadStat label="Market value" value={fmtMoney(selectedBody.value, ccy)} />
                    {selectedHolding ? (
                      <>
                        <ReadStat label="Quantity" value={selectedHolding.quantity.toLocaleString("en-US", { maximumFractionDigits: 6 })} />
                        <ReadStat label="Avg cost" value={compactNumber(selectedHolding.avg_cost)} />
                        <ReadStat label="Last price" value={compactNumber(selectedHolding.last_price)} />
                        <ReadStat
                          label="Day change"
                          value={fmtPct(selectedHolding.day_change_pct)}
                          tone={toneOf(selectedHolding.day_change_pct)}
                        />
                        <ReadStat
                          label="Unrealised P&L"
                          value={fmtMoneySigned(selectedHolding.unrealized_pnl, ccy)}
                          tone={toneOf(selectedHolding.unrealized_pnl)}
                        />
                      </>
                    ) : (
                      <ReadStat label="Role" value="Cash balance" />
                    )}
                  </dl>
                  <p className="mt-3 text-[11px] leading-relaxed text-muted">
                    {selectedHolding?.is_demo ? "This position is valued with a simulated demo price. " : ""}
                    {selectedHolding?.source
                      ? `Price source: ${selectedHolding.source}${selectedHolding.freshness ? ` · ${selectedHolding.freshness}` : ""}${
                          selectedHolding.price_as_of ? ` · as of ${fmtDate(selectedHolding.price_as_of, { withTime: true })}` : ""
                        }.`
                      : "Values come from your recorded transactions and the market data layer."}
                  </p>
                  <div className="mt-3.5 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        askAssistant(
                          selectedPrompt ||
                            `Explain the ${selectedBody.symbol} position in "${d.name}".`,
                        )
                      }
                    >
                      <Sparkles size={12} className="text-accent" /> Explain this position with AI
                    </button>
                    {selectedHolding && (
                      <Link href={`/terminal?symbol=${encodeURIComponent(selectedHolding.symbol)}`} className="btn btn-sm">
                        Open chart <ArrowUpRight size={12} />
                      </Link>
                    )}
                  </div>
                </>
              ) : (
                <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
                  Select a body in the universe or a row in the table to see its weight, value, day move and P&amp;L.
                </p>
              )}
            </section>

            <section className="card p-4 sm:p-5">
              <p className="kicker">Mix &amp; method</p>
              <h2 className="mt-0.5 font-display text-[1.3rem] leading-tight text-ink">Allocation and provenance</h2>
              <div className="mt-3.5 grid gap-4 sm:grid-cols-2">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">By asset class</p>
                  <ul className="mt-2 space-y-2">
                    {(d.allocation?.by_class || [])
                      .filter((r) => r.value > 0)
                      .map((r) => {
                        const color = classColor(assetKeyFromLabel(r.label), palette);
                        return (
                          <li key={r.label}>
                            <div className="mb-1 flex items-center justify-between gap-2 text-[11.5px]">
                              <span className="flex min-w-0 items-center gap-1.5 text-muted">
                                <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
                                <span className="truncate">{r.label}</span>
                              </span>
                              <span className="num shrink-0 text-ink">
                                {r.weight_pct.toFixed(1)}% <span className="text-muted">· {fmtMoney(r.value, ccy)}</span>
                              </span>
                            </div>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
                              <div className="h-full rounded-full" style={{ width: `${clamp(r.weight_pct, 0, 100)}%`, backgroundColor: color }} />
                            </div>
                          </li>
                        );
                      })}
                  </ul>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">By currency</p>
                  <ul className="mt-2 space-y-2">
                    {(d.allocation?.by_currency || [])
                      .filter((r) => r.value > 0)
                      .slice(0, 6)
                      .map((r) => (
                        <li key={r.label}>
                          <div className="mb-1 flex items-center justify-between gap-2 text-[11.5px]">
                            <span className="truncate text-muted">{r.label}</span>
                            <span className="num shrink-0 text-ink">{r.weight_pct.toFixed(1)}%</span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
                            <div className="h-full rounded-full bg-accent/80" style={{ width: `${clamp(r.weight_pct, 0, 100)}%` }} />
                          </div>
                        </li>
                      ))}
                  </ul>
                </div>
              </div>
              <p className="mt-3.5 text-[11px] leading-relaxed text-muted">
                Allocation weights include cash and sum to 100% of total portfolio value. Body size shows portfolio weight; orbit radius shows asset-class weight.{" "}
                {hasDemo
                  ? "Some or all prices are simulated demo data — values, P&L and the universe are illustrative."
                  : "Prices come from the market data layer."}{" "}
                Your positions come only from transactions you recorded. Nothing here is investment advice.
              </p>
              {Array.isArray(d.methodology) && d.methodology.length > 0 && (
                <p className="mt-2 text-[11px] leading-relaxed text-muted">{d.methodology[0]}</p>
              )}
              <div className="mt-3.5 flex flex-wrap gap-2">
                <Link href="/portfolio" className="btn btn-sm">
                  Open Portfolio
                </Link>
                <Link href="/risk" className="btn btn-sm">
                  Risk analytics
                </Link>
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
