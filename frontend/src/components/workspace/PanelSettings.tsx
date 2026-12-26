"use client";

/**
 * Panel settings dialog: rename, connection flags (follow / publish the active
 * asset), watchlist symbols, chart timeframe, default symbol and portfolio.
 */
import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { useApi } from "@/lib/hooks";
import { cn } from "@/lib/format";
import type { PortfolioSummary } from "@/lib/types";
import type { WorkspacePanel } from "@/lib/viz/types";
import { CHART_TIMEFRAMES, SYMBOL_FOLLOW_VIZ, WIDGET_META, type AssetOption, type ChartTimeframe, type WidgetType } from "./types";
import { DeckModal, DECK_BTN, DECK_BTN_PRIMARY, DECK_INPUT } from "./ui";
import { vizDef } from "./helpers";

const POPULAR_SYMBOLS = ["NVDA", "AAPL", "MSFT", "SPX", "BTC", "ETH", "EURUSD", "XAUUSD", "US10Y"];

function CheckRow({
  checked,
  onChange,
  label,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <label className={cn("flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-white/10 bg-white/[0.025] px-3 py-2.5", disabled && "cursor-not-allowed opacity-50")}>
      <span className="min-w-0">
        <span className="block text-[12px] font-medium text-[#e6eef5]">{label}</span>
        {hint && <span className="mt-0.5 block text-[10.5px] leading-relaxed text-[#8fa5b8]">{hint}</span>}
      </span>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-[#8ea9ff]"
      />
    </label>
  );
}

export function PanelSettings({
  open,
  panel,
  assets,
  onClose,
  onSave,
}: {
  open: boolean;
  panel: WorkspacePanel;
  assets: AssetOption[];
  onClose: () => void;
  onSave: (patch: Partial<WorkspacePanel>) => void;
}) {
  const meta = WIDGET_META[(panel.type as WidgetType) in WIDGET_META ? (panel.type as WidgetType) : "notes"];
  const viz = panel.type === "viz" ? vizDef(String(panel.config?.vizId ?? "")) : undefined;
  const [title, setTitle] = useState(panel.title || meta.label);
  const [follow, setFollow] = useState(Boolean(panel.followSymbol));
  const [publish, setPublish] = useState(panel.publishSymbol !== false);
  const [symbolsText, setSymbolsText] = useState(
    Array.isArray(panel.config?.symbols) ? (panel.config.symbols as unknown[]).map((s) => String(s).toUpperCase()).join(", ") : "",
  );
  const [defaultSymbol, setDefaultSymbol] = useState(typeof panel.config?.symbol === "string" ? panel.config.symbol.toUpperCase() : "");
  const [timeframe, setTimeframe] = useState<ChartTimeframe>(
    (CHART_TIMEFRAMES as readonly string[]).includes(String(panel.config?.timeframe)) ? (panel.config.timeframe as ChartTimeframe) : "1D",
  );
  const [portfolioId, setPortfolioId] = useState<number | null>(typeof panel.config?.portfolioId === "number" ? panel.config.portfolioId : null);
  const [error, setError] = useState<string | null>(null);

  const portfolios = useApi<PortfolioSummary[]>(open && (panel.type === "portfolio" || panel.type === "risk") ? "/api/portfolios" : null, [panel.type]);
  const assetSet = useMemo(() => new Set(assets.map((a) => a.symbol.toUpperCase())), [assets]);

  const validateSymbol = (raw: string, allowEmpty: boolean): string | null => {
    const sym = raw.trim().toUpperCase();
    if (!sym) return allowEmpty ? null : "A default symbol is required.";
    if (assetSet.size === 0) return null;
    if (!assetSet.has(sym)) return `"${sym}" is not in the tracked catalog.`;
    return null;
  };

  const submit = () => {
    setError(null);
    const cleanTitle = title.trim().slice(0, 80) || meta.label;
    const nextConfig: Record<string, any> = { ...(panel.config || {}) };
    let followNext = follow;
    let publishNext = publish;

    if (panel.type === "watchlist") {
      const tokens = symbolsText
        .split(/[\s,]+/)
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      const unique = Array.from(new Set(tokens));
      if (unique.length === 0) {
        setError("Add at least one symbol to the watchlist.");
        return;
      }
      const unknown = assetSet.size > 0 ? unique.filter((s) => !assetSet.has(s)) : [];
      if (unknown.length) {
        setError(`Unknown symbol${unknown.length === 1 ? "" : "s"}: ${unknown.join(", ")}. Use symbols from the tracked catalog.`);
        return;
      }
      nextConfig.symbols = unique.slice(0, 24);
      followNext = false;
    } else if (panel.type === "chart") {
      nextConfig.timeframe = timeframe;
      if (!followNext) {
        const err = validateSymbol(defaultSymbol, false);
        if (err) {
          setError(err);
          return;
        }
        nextConfig.symbol = defaultSymbol.trim().toUpperCase();
      }
      publishNext = false;
    } else if (panel.type === "quote" || panel.type === "news" || panel.type === "ai-brief") {
      if (!followNext) {
        const allowEmpty = panel.type === "news";
        const err = validateSymbol(defaultSymbol || "SPX", allowEmpty);
        if (err) {
          setError(err);
          return;
        }
        if (defaultSymbol.trim()) nextConfig.symbol = defaultSymbol.trim().toUpperCase();
        else delete nextConfig.symbol;
      } else if (defaultSymbol.trim()) {
        nextConfig.symbol = defaultSymbol.trim().toUpperCase();
      }
      publishNext = false;
    } else if (panel.type === "portfolio" || panel.type === "risk") {
      nextConfig.portfolioId = portfolioId;
      followNext = false;
    } else if (panel.type === "viz") {
      // only visualizations that react to the workspace asset can follow it
      if (followNext && !SYMBOL_FOLLOW_VIZ.has(String(nextConfig.vizId ?? ""))) followNext = false;
    } else {
      followNext = false;
      publishNext = false;
    }

    onSave({
      title: cleanTitle,
      followSymbol: followNext,
      publishSymbol: meta.publishable ? publishNext : false,
      config: nextConfig,
    });
  };

  const togglePopular = (sym: string) => {
    const tokens = symbolsText
      .split(/[\s,]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    const next = tokens.includes(sym) ? tokens.filter((s) => s !== sym) : [...tokens, sym];
    setSymbolsText(Array.from(new Set(next)).join(", "));
    setError(null);
  };

  const activeTokens = symbolsText
    .split(/[\s,]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);

  const followHint =
    panel.type === "viz"
      ? SYMBOL_FOLLOW_VIZ.has(String(panel.config?.vizId ?? ""))
        ? "When the workspace asset changes, this visualization highlights or reloads for that asset."
        : "This visualization does not use the workspace asset."
      : "Read the workspace active asset instead of a fixed default symbol.";

  return (
    <DeckModal
      open={open}
      onClose={onClose}
      kicker="Panel settings"
      title={title.trim() || meta.label}
      width="max-w-lg"
      footer={
        <>
          <button type="button" onClick={onClose} className={DECK_BTN}>
            Cancel
          </button>
          <button type="button" onClick={submit} className={DECK_BTN_PRIMARY}>
            Save changes
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label className="mb-1 block text-[11px] font-medium text-[#a9bac9]" htmlFor={`panel-title-${panel.id}`}>
            Panel title
          </label>
          <input id={`panel-title-${panel.id}`} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} className={DECK_INPUT} />
        </div>

        <p className="text-[11px] leading-relaxed text-[#8fa5b8]">{meta.description}</p>

        {panel.type === "watchlist" && (
          <>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#a9bac9]" htmlFor={`panel-symbols-${panel.id}`}>
                Symbols (comma or space separated)
              </label>
              <input
                id={`panel-symbols-${panel.id}`}
                value={symbolsText}
                onChange={(e) => {
                  setSymbolsText(e.target.value.toUpperCase());
                  setError(null);
                }}
                placeholder="NVDA, AAPL, SPX, BTC, EURUSD"
                className={DECK_INPUT}
              />
              <div className="mt-2 flex flex-wrap gap-1" aria-label="Quick add symbols">
                {POPULAR_SYMBOLS.map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => togglePopular(sym)}
                    aria-pressed={activeTokens.includes(sym)}
                    className={cn(
                      "rounded-full border px-2 py-0.5 font-mono text-[10px] transition-colors",
                      activeTokens.includes(sym) ? "border-[#8ea9ff]/50 bg-[#8ea9ff]/10 text-[#c9f5ec]" : "border-white/10 text-[#8fa5b8] hover:border-white/25 hover:text-white",
                    )}
                  >
                    {sym}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-[10px] text-[#7f93a8]">Up to 24 symbols from the tracked catalog.</p>
            </div>
            <CheckRow
              checked={publish}
              onChange={setPublish}
              label="Publish asset selections"
              hint="Clicking a row sets the workspace active asset, so linked panels update."
            />
          </>
        )}

        {panel.type === "chart" && (
          <>
            <CheckRow checked={follow} onChange={setFollow} label="Follow active asset" hint={followHint} />
            {!follow && (
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[#a9bac9]" htmlFor={`panel-symbol-${panel.id}`}>
                  Default symbol
                </label>
                <input
                  id={`panel-symbol-${panel.id}`}
                  value={defaultSymbol}
                  onChange={(e) => {
                    setDefaultSymbol(e.target.value.toUpperCase());
                    setError(null);
                  }}
                  placeholder="SPX"
                  list="workspace-asset-symbols"
                  className={DECK_INPUT}
                />
              </div>
            )}
            <div>
              <p className="mb-1 text-[11px] font-medium text-[#a9bac9]">Timeframe</p>
              <div className="flex flex-wrap gap-1" role="group" aria-label="Chart timeframe">
                {CHART_TIMEFRAMES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={timeframe === t}
                    onClick={() => setTimeframe(t)}
                    className={cn(
                      "rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors",
                      timeframe === t ? "border-[#8ea9ff]/60 bg-[#8ea9ff]/15 text-[#c9f5ec]" : "border-white/10 bg-white/[0.03] text-[#a9bac9] hover:border-white/25 hover:text-white",
                    )}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {(panel.type === "quote" || panel.type === "news" || panel.type === "ai-brief") && (
          <>
            <CheckRow checked={follow} onChange={setFollow} label="Follow active asset" hint={followHint} />
            {!follow && (
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[#a9bac9]" htmlFor={`panel-symbol-${panel.id}`}>
                  Default symbol {panel.type === "news" ? "(leave empty for all headlines)" : ""}
                </label>
                <input
                  id={`panel-symbol-${panel.id}`}
                  value={defaultSymbol}
                  onChange={(e) => {
                    setDefaultSymbol(e.target.value.toUpperCase());
                    setError(null);
                  }}
                  placeholder={panel.type === "news" ? "All market headlines" : "SPX"}
                  list="workspace-asset-symbols"
                  className={DECK_INPUT}
                />
              </div>
            )}
          </>
        )}

        {(panel.type === "portfolio" || panel.type === "risk") && (
          <>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[#a9bac9]" htmlFor={`panel-portfolio-${panel.id}`}>
                Portfolio
              </label>
              <select
                id={`panel-portfolio-${panel.id}`}
                value={portfolioId === null ? "" : String(portfolioId)}
                onChange={(e) => setPortfolioId(e.target.value ? Number(e.target.value) : null)}
                className={DECK_INPUT}
              >
                <option value="" className="bg-[#0e1422]">
                  First portfolio (default)
                </option>
                {(portfolios.data ?? []).map((p) => (
                  <option key={p.id} value={p.id} className="bg-[#0e1422]">
                    {p.name}
                  </option>
                ))}
              </select>
              {portfolios.loading && <p className="mt-1 text-[10px] text-[#7f93a8]">Loading portfolios…</p>}
              {portfolios.error && <p className="mt-1 text-[10px] text-[#ffb0aa]">Portfolio list unavailable: {portfolios.error}</p>}
            </div>
            {panel.type === "portfolio" && (
              <CheckRow
                checked={publish}
                onChange={setPublish}
                label="Publish holding selections"
                hint="Clicking a holding sets the workspace active asset."
              />
            )}
          </>
        )}

        {panel.type === "viz" && (
          <>
            {viz && (
              <div className="flex items-start justify-between gap-3 rounded-lg border border-white/10 bg-white/[0.025] px-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]">Visualization</p>
                  <p className="mt-0.5 truncate text-[12px] font-medium text-[#e6eef5]">{viz.title}</p>
                  <p className="mt-0.5 text-[10.5px] leading-relaxed text-[#8fa5b8]">{viz.tagline}</p>
                </div>
                <Link href={`/visualizations/${viz.id}`} className={cn(DECK_BTN, "shrink-0 px-2 py-1 text-[10.5px]")}>
                  Open <ArrowUpRight size={10} />
                </Link>
              </div>
            )}
            <CheckRow
              checked={follow && SYMBOL_FOLLOW_VIZ.has(String(panel.config?.vizId ?? ""))}
              onChange={setFollow}
              disabled={!SYMBOL_FOLLOW_VIZ.has(String(panel.config?.vizId ?? ""))}
              label="Follow active asset"
              hint={followHint}
            />
            <CheckRow
              checked={publish}
              onChange={setPublish}
              label="Publish asset picks"
              hint="When you pick an asset inside this visualization, update the workspace active asset."
            />
          </>
        )}

        {error && (
          <p role="alert" className="rounded-lg border border-[#f6607c]/30 bg-[#f6607c]/[0.07] px-3 py-2 text-[11px] leading-relaxed text-[#ffc4bf]">
            {error}
          </p>
        )}
        <datalist id="workspace-asset-symbols">
          {assets.slice(0, 300).map((a) => (
            <option key={a.symbol} value={a.symbol}>
              {a.name}
            </option>
          ))}
        </datalist>
      </div>
    </DeckModal>
  );
}
