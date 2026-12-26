"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowDown, ArrowRight, ArrowUp, BookOpen, Brain, CandlestickChart, FileText, ListMusic, Newspaper, NotebookPen, RefreshCw, ScanSearch, Settings2, Sparkles, TrendingUp,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useApi, useQuotes } from "@/lib/hooks";
import { cn, fmtCompact, fmtDate, fmtPrice, fmtPct, relativeTime } from "@/lib/format";
import type { Briefing, BriefingItem, LoungeWidget, OverviewData, Playlist, Preferences, Quote, ResearchSummary } from "@/lib/types";
import { Badge, ConfidenceBadge, DataBadge, EmptyState, ErrorState, Modal, PriceChange, Segmented, Spinner, Toggle } from "@/components/ui";
import { Sparkline } from "@/components/charts";
import { MarketHeatmapPanel, RecentlyViewedPanel, RecommendedPanel } from "@/components/lounge/LoungePanels";
import type { RecentItem } from "@/lib/recent";
import { useToast } from "@/lib/toast";
import { TickerStrip } from "@/components/editorial";

/** Stable DOM anchors so mega-menu and shared links can jump straight to a widget. */
const WIDGET_ANCHORS: Record<string, string> = {
  briefing: "briefing",
  your_markets: "markets",
  daily_mix: "mix",
  continue: "continue",
  recently_viewed: "recently-viewed",
  playlists: "playlists",
  research: "research",
  recommended: "recommended",
  pulse: "pulse",
  heatmap: "heatmap",
  quick_actions: "quick",
};

const WIDGET_LIBRARY: { id: string; label: string; description: string }[] = [
  { id: "briefing", label: "AI Daily Mix & Briefing", description: "Your personal briefing, built only from the sources you enable." },
  { id: "your_markets", label: "Your Markets", description: "Favourite symbols with price, change and sparkline." },
  { id: "daily_mix", label: "Playlist Mix", description: "A blend of your followed market playlists." },
  { id: "continue", label: "Continue", description: "Jump back into your terminal and last research." },
  { id: "recently_viewed", label: "Recently Viewed", description: "Charts, reports and pages you opened recently." },
  { id: "playlists", label: "Playlists", description: "Themed collections of markets and ideas." },
  { id: "research", label: "Research", description: "Your latest AI research reports." },
  { id: "recommended", label: "Recommended Research", description: "Explainable suggestions from your watchlists, playlists, portfolio and saved research." },
  { id: "pulse", label: "Market Pulse", description: "Indices, breadth and crypto in one glance." },
  { id: "heatmap", label: "Market Pulse Heatmap", description: "Interactive global heatmap with filters for asset class, sector, region, performance, volume and volatility." },
  { id: "quick_actions", label: "Quick Actions", description: "Shortcuts to the most-used tools." },
];

const DEFAULT_WIDGETS: LoungeWidget[] = [
  { id: "briefing", visible: true, size: "full" },
  { id: "your_markets", visible: true, size: "full" },
  { id: "daily_mix", visible: true, size: "wide" },
  { id: "continue", visible: true, size: "normal" },
  { id: "recently_viewed", visible: true, size: "normal" },
  { id: "playlists", visible: true, size: "normal" },
  { id: "research", visible: true, size: "normal" },
  { id: "recommended", visible: true, size: "normal" },
  { id: "pulse", visible: true, size: "wide" },
  { id: "heatmap", visible: true, size: "full" },
  { id: "quick_actions", visible: true, size: "normal" },
];

/** Keep a user's saved order, and slot newly released widgets next to their default neighbours. */
function mergeWidgets(saved: LoungeWidget[]): LoungeWidget[] {
  const known = saved
    .filter((w) => w && typeof w.id === "string" && WIDGET_LIBRARY.some((m) => m.id === w.id))
    .map((w) => ({
      id: w.id,
      visible: w.visible !== false,
      size: (w.size === "wide" || w.size === "full" ? w.size : "normal") as LoungeWidget["size"],
    }));
  const seen = new Set(known.map((w) => w.id));
  const merged = [...known];
  for (const d of DEFAULT_WIDGETS) {
    if (seen.has(d.id)) continue;
    const defIdx = DEFAULT_WIDGETS.findIndex((x) => x.id === d.id);
    let insertAt = 0;
    for (let i = 0; i < merged.length; i++) {
      const idx = DEFAULT_WIDGETS.findIndex((x) => x.id === merged[i].id);
      if (idx !== -1 && idx < defIdx) insertAt = i + 1;
    }
    merged.splice(insertAt, 0, { ...d });
    seen.add(d.id);
  }
  return merged;
}

const COVER_GRADIENTS: Record<string, string> = {
  indigo: "linear-gradient(135deg,#27345c,#6c7fd8)",
  amber: "linear-gradient(135deg,#8a5a1f,#e0a84a)",
  copper: "linear-gradient(135deg,#6e3d28,#d08a6a)",
  sand: "linear-gradient(135deg,#8f7a55,#d8c39a)",
  pine: "linear-gradient(135deg,#123f38,#2dd4bf)",
  crimson: "linear-gradient(135deg,#6d2430,#d4626a)",
  slate: "linear-gradient(135deg,#33404d,#8c98a3)",
  teal: "linear-gradient(135deg,#1c4b52,#55b8c4)",
};

const sizeClass = (size: LoungeWidget["size"]) =>
  size === "full" ? "col-span-12" : size === "wide" ? "col-span-12 lg:col-span-6 xl:col-span-8" : "col-span-12 md:col-span-6 xl:col-span-4";

function widgetLabel(id: string): string {
  return WIDGET_LIBRARY.find((w) => w.id === id)?.label || id;
}

function Panel({ children, className = "", id }: { children: React.ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={cn("card card-interactive flex h-full flex-col p-5 md:p-6", className)}>
      {children}
    </section>
  );
}

function PanelHead({ kicker, title, action }: { kicker: string; title: string; action?: React.ReactNode }) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div>
        <p className="kicker mb-1">{kicker}</p>
        <h2 className="font-display text-[1.08rem] leading-[1.25] tracking-[-0.03em] text-ink">{title}</h2>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

function MiniSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2.5" aria-hidden="true">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skeleton h-9 w-full" />
      ))}
    </div>
  );
}

/* ── Daily Briefing ─────────────────────────────────────────────────── */
const ITEM_TONE: Record<string, "accent" | "warn" | "info" | "up" | "down" | "neutral"> = {
  alert: "warn", playlist: "info", research: "accent", market: "neutral", portfolio: "up", news: "info", calendar: "warn", earnings: "warn", crypto: "accent",
};

function BriefingLink({ item, className = "" }: { item: BriefingItem; className?: string }) {
  const external = item.external || /^https?:\/\//i.test(item.link || "");
  const cls = cn("inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:underline", className);
  if (!item.link) return null;
  if (external) return <a href={item.link} target="_blank" rel="noopener noreferrer" className={cls}>Open source <ArrowRight size={12} /></a>;
  return <Link href={item.link} className={cls}>Open <ArrowRight size={12} /></Link>;
}

function BriefingWidget({ briefing, loading, error, onRetry }: { briefing: Briefing | null; loading: boolean; error: string | null; onRetry: () => void }) {
  const [open, setOpen] = useState(false);
  const items = briefing?.items || [];
  const shown = items.slice(0, 3);

  return (
    <Panel className="overflow-hidden">
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
        <div className="max-w-3xl">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <span className="kicker">AI Daily Mix · Briefing</span>
            {briefing && (
              <>
                <Badge tone="neutral">{briefing.engine === "llm" ? "LLM synthesis" : briefing.engine || "Rule-based synthesis"}</Badge>
                {briefing.interest_count !== undefined && <Badge tone="neutral">{briefing.interest_count} interests</Badge>}
                {briefing.portfolio_summary && <Badge tone="up">Portfolio {fmtPct(briefing.portfolio_summary.return_pct)}</Badge>}
              </>
            )}
          </div>
          {loading && !briefing ? (
            <div className="space-y-3">
              <div className="skeleton h-9 w-3/4" />
              <div className="skeleton h-4 w-full" />
              <div className="skeleton h-4 w-5/6" />
            </div>
          ) : error && !briefing ? (
            <ErrorState message={`Briefing unavailable: ${error}`} onRetry={onRetry} className="py-6" />
          ) : briefing ? (
            <>
              <h2 className="font-display text-[1.55rem] leading-[1.16] tracking-[-0.04em] text-ink md:text-[1.9rem]">{briefing.headline}</h2>
              <p className="mt-3 max-w-2xl text-[14.5px] leading-relaxed text-ink/80">{briefing.summary}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-muted">
                <span>Generated {fmtDate(briefing.generated_at, { withTime: true })}</span>
                <span>·</span>
                <span>{relativeTime(briefing.generated_at)}</span>
                {briefing.tone && <Badge tone="neutral" className="capitalize">{briefing.tone}</Badge>}
              </div>
            </>
          ) : null}
        </div>

        <div className="flex shrink-0 flex-wrap gap-2">
          {items.length > 0 && (
            <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>
              <Newspaper size={13} /> Full briefing ({items.length})
            </button>
          )}
          <button type="button" className="btn btn-sm btn-ghost" onClick={onRetry} disabled={loading} aria-label="Refresh briefing" title="Refresh briefing">
            {loading ? <Spinner size={13} /> : <RefreshCw size={13} />}
          </button>
        </div>
      </div>

      {shown.length > 0 && (
        <div className="mt-6 grid gap-3 border-t border-line/70 pt-5 md:grid-cols-3">
          {shown.map((item) => (
            <article key={item.id} className="flex min-w-0 flex-col rounded-xl border border-line/70 bg-surface/50 p-3.5">
              <div className="mb-2 flex items-center gap-2">
                <Badge tone={ITEM_TONE[item.kind] || "neutral"} className="capitalize">{item.kind.replace(/_/g, " ")}</Badge>
                {item.is_demo && <Badge tone="demo">Demo data</Badge>}
                {item.symbol && <span className="num text-[11px] text-muted">{item.symbol}</span>}
              </div>
              <h3 className="text-[13.5px] font-medium leading-snug text-ink">{item.title}</h3>
              <p className="mt-1.5 line-clamp-3 text-[12.5px] leading-relaxed text-muted">{item.detail}</p>
              <p className="mt-2.5 line-clamp-2 text-[11.5px] italic leading-snug text-muted/90">Why: {item.why_selected}</p>
              <BriefingLink item={item} className="mt-3" />
            </article>
          ))}
        </div>
      )}

      {briefing && briefing.warnings && briefing.warnings.length > 0 && (
        <p className="mt-3 text-[11.5px] leading-relaxed text-warn">{briefing.warnings.join(" ")}</p>
      )}
      {briefing && (
        <p className="mt-3 text-[11px] leading-relaxed text-muted/80">
          {briefing.disclaimer || "Briefings are informational only and are not investment advice."} Personalised from the sources you enabled in{" "}
          <Link href="/settings#briefing" className="link">Settings → Daily Mix</Link>. Avel Trading Pannel never tunes your Daily Mix to increase trading.
        </p>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="AI Daily Mix · Daily Briefing" width="max-w-2xl">
        {briefing && (
          <div className="space-y-4">
            <div>
              <h3 className="font-display text-[1.2rem] leading-snug tracking-[-0.035em] text-ink">{briefing.headline}</h3>
              <p className="mt-2 text-[13.5px] leading-relaxed text-ink/80">{briefing.summary}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-muted">
                <span>{fmtDate(briefing.generated_at, { withTime: true })}</span>
                <Badge tone="neutral">{briefing.engine === "llm" ? "LLM synthesis" : "Rule-based synthesis"}</Badge>
              </div>
            </div>
            <ul className="space-y-2.5">
              {items.map((item) => (
                <li key={item.id} className="rounded-xl border border-line/70 bg-surface/50 p-3.5">
                  <div className="mb-1.5 flex flex-wrap items-center gap-2">
                    <Badge tone={ITEM_TONE[item.kind] || "neutral"} className="capitalize">{item.kind.replace(/_/g, " ")}</Badge>
                    {item.is_demo && <Badge tone="demo">Demo data</Badge>}
                    {item.symbol && <span className="num text-[11px] text-muted">{item.symbol}</span>}
                  </div>
                  <p className="text-[13.5px] font-medium leading-snug text-ink">{item.title}</p>
                  <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{item.detail}</p>
                  <p className="mt-2 text-[11.5px] italic leading-snug text-muted/90">Why it was selected: {item.why_selected}</p>
                  <BriefingLink item={item} className="mt-2.5" />
                </li>
              ))}
            </ul>
            {briefing.sources && briefing.sources.length > 0 && (
              <div>
                <p className="kicker mb-1.5">Sources in this briefing</p>
                <div className="flex flex-wrap gap-1.5">
                  {briefing.sources.map((s, i) => (
                    <span key={`${s.label}-${i}`} className="chip"><DataBadge isDemo={s.is_demo} freshnessLabel={s.freshness || (s.is_demo ? "Demo data" : "Delayed")} /><span className="ml-0.5">{s.label}</span></span>
                  ))}
                </div>
              </div>
            )}
            <p className="text-[11.5px] leading-relaxed text-muted">{briefing.disclaimer}</p>
          </div>
        )}
      </Modal>
    </Panel>
  );
}

/* ── Your Markets ───────────────────────────────────────────────────── */
function YourMarketsWidget({ symbols, quotes, loading, error, onRetry }: { symbols: string[]; quotes: Record<string, Quote>; loading: boolean; error: string | null; onRetry: () => void }) {
  const list = symbols.map((s) => quotes[s]).filter(Boolean);
  return (
    <Panel>
      <PanelHead
        kicker="Your Markets"
        title="Symbols you follow"
        action={
          <div className="flex items-center gap-1.5">
            <button type="button" className="btn btn-sm btn-ghost" onClick={onRetry} disabled={loading} aria-label="Refresh quotes" title="Refresh quotes">{loading ? <Spinner size={13} /> : <RefreshCw size={13} />}</button>
            <Link href="/watchlists" className="btn btn-sm">Watchlists</Link>
          </div>
        }
      />
      {symbols.length === 0 ? (
        <EmptyState title="No favourites yet" message="Add favourites in Settings or manage symbols in Watchlists." action={<Link href="/watchlists" className="btn btn-sm btn-primary">Open watchlists</Link>} />
      ) : error && list.length === 0 ? (
        <ErrorState message={`Quotes unavailable: ${error}`} onRetry={onRetry} className="py-6" />
      ) : list.length === 0 && loading ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {symbols.slice(0, 4).map((s) => <div key={s} className="skeleton h-[92px]" />)}
        </div>
      ) : (
        <div className="grid flex-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
          {list.map((q) => (
            <Link key={q.symbol} href={`/terminal?symbol=${encodeURIComponent(q.symbol)}`} className="group flex items-center justify-between gap-3 rounded-xl border border-line/70 bg-surface/50 px-3.5 py-3 transition-colors hover:border-accent/40 hover:bg-surface-2/50">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="num text-[12.5px] font-semibold text-ink">{q.symbol}</span>
                  <DataBadge isDemo={q.is_demo} freshnessLabel={q.freshness_label} sourceLabel={q.source_label} />
                </div>
                <p className="mt-0.5 truncate text-[11.5px] text-muted">{q.name}</p>
                <div className="mt-1.5 flex items-baseline gap-2">
                  <span className="num text-[15px] font-medium text-ink">{fmtPrice(q.price, q.unit, q.asset_class)}</span>
                  <PriceChange value={q.change_pct} className="text-[11.5px]" />
                </div>
              </div>
              <Sparkline data={q.sparkline} width={72} height={30} />
            </Link>
          ))}
        </div>
      )}
    </Panel>
  );
}

/* ── Daily Mix ──────────────────────────────────────────────────────── */
function DailyMixWidget({ playlists, loading, error, onRetry }: { playlists: Playlist[]; loading: boolean; error: string | null; onRetry: () => void }) {
  const picks = useMemo(() => {
    const followed = playlists.filter((p) => p.followed);
    return (followed.length ? followed : playlists).slice(0, 3);
  }, [playlists]);
  const withPerf = picks.filter((p) => p.performance && p.performance.avg_change_pct !== null && p.performance.avg_change_pct !== undefined);
  const avg = withPerf.length ? withPerf.reduce((sum, p) => sum + (p.performance?.avg_change_pct || 0), 0) / withPerf.length : null;
  const hasDemo = picks.some((p) => p.performance?.has_demo);
  const leaders = useMemo(() => {
    const seen = new Set<string>();
    const rows: { symbol: string; name: string; change_pct: number | null; is_demo: boolean; playlist: string }[] = [];
    for (const p of picks) {
      for (const l of p.performance?.leaders || []) {
        if (seen.has(l.symbol)) continue;
        seen.add(l.symbol);
        rows.push({ ...l, playlist: p.name });
      }
    }
    return rows.sort((a, b) => (b.change_pct ?? -999) - (a.change_pct ?? -999)).slice(0, 4);
  }, [picks]);

  return (
    <Panel>
      <PanelHead kicker="Daily Mix" title="Your themes, blended" action={<Link href="/playlists" className="btn btn-sm">All playlists</Link>} />
      {loading && playlists.length === 0 ? (
        <MiniSkeleton rows={3} />
      ) : error && playlists.length === 0 ? (
        <ErrorState message={`Playlists unavailable: ${error}`} onRetry={onRetry} className="py-6" />
      ) : picks.length === 0 ? (
        <EmptyState title="No playlists yet" message="Create a playlist to group markets around a theme." action={<Link href="/playlists" className="btn btn-sm btn-primary">Open playlists</Link>} />
      ) : (
        <div className="flex flex-1 flex-col gap-4">
          <div className="flex items-end justify-between gap-4 rounded-xl border border-line/70 bg-surface/50 px-4 py-3.5">
            <div>
              <p className="kicker">Average move today</p>
              <p className={cn("num mt-1 text-[1.8rem] font-medium leading-none", avg === null ? "text-muted" : avg > 0 ? "up" : avg < 0 ? "down" : "text-ink")}>{avg === null ? "—" : fmtPct(avg)}</p>
              <p className="mt-1.5 text-[11.5px] text-muted">{picks.length} playlist{picks.length > 1 ? "s" : ""} in today&apos;s mix{hasDemo ? " · includes demo data" : ""}</p>
            </div>
            <Sparkline data={withPerf[0]?.performance?.series} width={120} height={38} tone="accent" />
          </div>

          <div className="space-y-2">
            {picks.map((p) => (
              <Link key={p.id} href={`/playlists?open=${p.id}`} className="flex items-center gap-3 rounded-lg px-1.5 py-1.5 transition-colors hover:bg-surface-2/50">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-white shadow-soft" style={{ background: COVER_GRADIENTS[p.cover] || COVER_GRADIENTS.pine }}>
                  <ListMusic size={15} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium text-ink">{p.name}</span>
                  <span className="block text-[11px] text-muted">{p.items.filter((i) => i.kind === "asset").length} assets{p.followed ? " · followed" : ""}</span>
                </span>
                <PriceChange value={p.performance?.avg_change_pct ?? null} className="text-[12.5px]" />
              </Link>
            ))}
          </div>

          {leaders.length > 0 && (
            <div className="mt-auto border-t border-line/70 pt-3">
              <p className="kicker mb-2">Leading the mix</p>
              <div className="flex flex-wrap gap-1.5">
                {leaders.map((l) => (
                  <Link key={l.symbol} href={`/terminal?symbol=${encodeURIComponent(l.symbol)}`} className="chip transition-colors hover:border-accent/50 hover:text-ink" title={`${l.name} · ${l.playlist}`}>
                    <span className="num font-semibold">{l.symbol}</span>
                    <PriceChange value={l.change_pct} className="text-[11px]" />
                    {l.is_demo && <span className="h-1.5 w-1.5 rounded-full bg-warn" title="Demo data" />}
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

/* ── Continue ───────────────────────────────────────────────────────── */
function ContinueWidget({ prefs, research, loadingResearch }: { prefs: Preferences; research: ResearchSummary[]; loadingResearch: boolean }) {
  const terminal = prefs.terminal || {};
  const symbol = typeof terminal.default_symbol === "string" ? terminal.default_symbol : "BTC";
  const timeframe = typeof terminal.timeframe === "string" ? terminal.timeframe : "1D";
  const lastReport = research[0];

  return (
    <Panel>
      <PanelHead kicker="Continue" title="Pick up where you left off" />
      <div className="flex flex-1 flex-col gap-3">
        <Link href={`/terminal?symbol=${encodeURIComponent(symbol)}`} className="group flex items-center justify-between gap-3 rounded-xl border border-line/70 bg-surface/50 p-3.5 transition-colors hover:border-accent/40">
          <div className="flex items-center gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-accent/10 text-accent"><CandlestickChart size={16} /></span>
            <div>
              <p className="text-[13px] font-medium text-ink">Terminal — {symbol}</p>
              <p className="text-[11.5px] text-muted">Your saved layout · {timeframe} chart</p>
            </div>
          </div>
          <ArrowRight size={15} className="text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-accent" />
        </Link>

        {loadingResearch && !lastReport ? (
          <div className="skeleton h-[62px]" />
        ) : lastReport ? (
          <Link href={`/research?id=${lastReport.id}`} className="group flex items-center justify-between gap-3 rounded-xl border border-line/70 bg-surface/50 p-3.5 transition-colors hover:border-accent/40">
            <div className="flex min-w-0 items-center gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent-2/15 text-accent-2"><BookOpen size={16} /></span>
              <div className="min-w-0">
                <p className="line-clamp-2 text-[13px] font-medium leading-snug text-ink">{lastReport.title}</p>
                <p className="mt-0.5 truncate text-[11.5px] text-muted">
                  {relativeTime(lastReport.created_at)}{lastReport.confidence ? ` · ${lastReport.confidence} confidence` : ""}
                </p>
              </div>
            </div>
            <ArrowRight size={15} className="shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-accent" />
          </Link>
        ) : (
          <Link href="/research" className="group flex items-center justify-between gap-3 rounded-xl border border-dashed border-line p-3.5 transition-colors hover:border-accent/40">
            <div className="flex items-center gap-3">
              <span className="grid h-9 w-9 place-items-center rounded-lg bg-surface-2 text-muted"><Sparkles size={16} /></span>
              <div>
                <p className="text-[13px] font-medium text-ink">Start a research brief</p>
                <p className="text-[11.5px] text-muted">Ask the multi-agent engine</p>
              </div>
            </div>
            <ArrowRight size={15} className="text-muted transition-transform group-hover:translate-x-0.5" />
          </Link>
        )}

        <Link href="/intelligence" className="group mt-auto flex items-center justify-between rounded-xl px-1.5 py-2 text-[12.5px] font-medium text-accent">
          <span className="flex items-center gap-1.5"><Brain size={14} /> See the AI engine at work</span>
          <ArrowRight size={14} className="transition-transform group-hover:translate-x-0.5" />
        </Link>
      </div>
    </Panel>
  );
}

/* ── Playlists ──────────────────────────────────────────────────────── */
function PlaylistsWidget({ playlists, loading }: { playlists: Playlist[]; loading: boolean }) {
  return (
    <Panel>
      <PanelHead kicker="Playlists" title="Curated for your themes" action={<Link href="/playlists" className="btn btn-sm btn-ghost">View all <ArrowRight size={13} /></Link>} />
      {loading && playlists.length === 0 ? (
        <MiniSkeleton rows={4} />
      ) : playlists.length === 0 ? (
        <EmptyState title="No playlists yet" message="Create your first themed playlist." action={<Link href="/playlists" className="btn btn-sm btn-primary">Open playlists</Link>} />
      ) : (
        <ul className="space-y-1.5">
          {playlists.slice(0, 5).map((p) => (
            <li key={p.id}>
              <Link href={`/playlists?open=${p.id}`} className="flex items-center gap-3 rounded-lg px-1.5 py-1.5 transition-colors hover:bg-surface-2/50">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-white shadow-soft" style={{ background: COVER_GRADIENTS[p.cover] || COVER_GRADIENTS.pine }}>
                  <span className="font-display text-[13px] font-semibold">{p.name.slice(0, 1)}</span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-[12.5px] font-medium text-ink">{p.name}</span>
                    {p.followed && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" title="Followed" />}
                  </span>
                  <span className="block truncate text-[11px] text-muted">{p.items.length} items</span>
                </span>
                <PriceChange value={p.performance?.avg_change_pct ?? null} className="text-[12px]" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/* ── Research ───────────────────────────────────────────────────────── */
function ResearchWidget({ research, loading, error, onRetry }: { research: ResearchSummary[]; loading: boolean; error: string | null; onRetry: () => void }) {
  return (
    <Panel>
      <PanelHead kicker="Research" title="Latest AI research" action={<Link href="/research" className="btn btn-sm btn-primary"><Sparkles size={13} /> New</Link>} />
      {loading && research.length === 0 ? (
        <MiniSkeleton rows={3} />
      ) : error && research.length === 0 ? (
        <ErrorState message={`Research history unavailable: ${error}`} onRetry={onRetry} className="py-6" />
      ) : research.length === 0 ? (
        <div className="flex flex-1 flex-col items-start justify-center gap-2 rounded-xl border border-dashed border-line p-5">
          <p className="font-display text-[15px] text-ink">No research reports yet</p>
          <p className="text-[12.5px] leading-relaxed text-muted">Ask about a market, a symbol or a theme. Eight specialist agents gather evidence and write a cited report.</p>
          <Link href="/research" className="btn btn-sm btn-primary mt-2"><Sparkles size={13} /> Start research</Link>
        </div>
      ) : (
        <ul className="space-y-2">
          {research.slice(0, 4).map((r) => (
            <li key={r.id}>
              <Link href={`/research?id=${r.id}`} className="group block rounded-xl border border-line/70 bg-surface/50 px-3.5 py-3 transition-colors hover:border-accent/40">
                <p className="line-clamp-2 text-[13px] font-medium leading-snug text-ink">{r.title}</p>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-muted">
                  {r.symbols.slice(0, 3).map((s) => <span key={s} className="num rounded bg-surface-2 px-1.5 py-0.5 text-[10.5px] text-ink/80">{s}</span>)}
                  <ConfidenceBadge level={r.confidence} />
                  <span className="ml-auto">{relativeTime(r.created_at)}</span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/* ── Market Pulse ───────────────────────────────────────────────────── */
function PulseWidget({ overview, loading, error, onRetry }: { overview: OverviewData | null; loading: boolean; error: string | null; onRetry: () => void }) {
  const indices = (overview?.groups?.index || []).slice(0, 6);
  const breadth = overview?.breadth;
  const cg = overview?.crypto_global || {};
  const total = breadth?.total || 0;
  const advPct = total ? ((breadth?.advancers || 0) / total) * 100 : 0;
  const decPct = total ? ((breadth?.decliners || 0) / total) * 100 : 0;

  return (
    <Panel>
      <PanelHead
        kicker="Market Pulse"
        title="Indices, breadth and crypto"
        action={
          <div className="flex items-center gap-1.5">
            <button type="button" className="btn btn-sm btn-ghost" onClick={onRetry} disabled={loading} aria-label="Refresh market pulse" title="Refresh">{loading ? <Spinner size={13} /> : <RefreshCw size={13} />}</button>
            <Link href="/overview" className="btn btn-sm">Overview <ArrowRight size={13} /></Link>
          </div>
        }
      />
      {loading && !overview ? (
        <div className="grid gap-3 md:grid-cols-3"><div className="skeleton h-24 md:col-span-2" /><div className="skeleton h-24" /></div>
      ) : error && !overview ? (
        <ErrorState message={`Market overview unavailable: ${error}`} onRetry={onRetry} className="py-6" />
      ) : overview ? (
        <div className="grid flex-1 gap-5 xl:grid-cols-[1.6fr_1fr]">
          <div>
            <div className="grid gap-x-6 gap-y-2.5 xl:grid-cols-2">
              {indices.map((q) => (
                <Link key={q.symbol} href={`/terminal?symbol=${encodeURIComponent(q.symbol)}`} className="group flex items-center justify-between gap-3 rounded-lg py-1 transition-colors hover:text-accent">
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-[12.5px] font-medium text-ink group-hover:text-accent">{q.name}</span>
                      {q.is_demo && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" title="Demo data" />}
                    </span>
                    <span className="num block text-[10.5px] text-muted">{q.symbol}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="num block text-[13px] text-ink">{fmtPrice(q.price, q.unit, q.asset_class)}</span>
                    <PriceChange value={q.change_pct} className="text-[11px]" />
                  </span>
                </Link>
              ))}
              {indices.length === 0 && <p className="text-[12.5px] text-muted">Indices are unavailable right now.</p>}
            </div>

            {breadth && total > 0 && (
              <div className="mt-5 border-t border-line/70 pt-4">
                <div className="mb-2 flex items-center justify-between text-[11.5px]">
                  <span className="kicker">Equity breadth</span>
                  <span className="text-muted"><span className="up font-medium">{breadth.advancers} up</span> · <span className="down font-medium">{breadth.decliners} down</span> · {breadth.unchanged} flat</span>
                </div>
                <div className="flex h-2 w-full overflow-hidden rounded-full bg-surface-2">
                  <span className="h-full bg-up/80" style={{ width: `${advPct}%` }} title={`${breadth.advancers} advancing`} />
                  <span className="h-full bg-down/80" style={{ width: `${decPct}%` }} title={`${breadth.decliners} declining`} />
                </div>
                <p className="mt-1.5 text-[10.5px] text-muted">Share of tracked equities advancing versus declining.</p>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-line/70 bg-surface/50 p-4">
            <div className="mb-3 flex items-center justify-between">
              <p className="kicker">Crypto market</p>
              {cg.available ? <DataBadge isDemo={false} freshnessLabel="Delayed" title="Aggregate crypto statistics from CoinGecko. May be delayed." /> : <Badge tone="neutral">Unavailable</Badge>}
            </div>
            {cg.available ? (
              <div className="grid grid-cols-2 gap-x-3 gap-y-3.5">
                <div>
                  <p className="kicker">Market cap</p>
                  <p className="num mt-0.5 text-[15px] text-ink">{fmtCompact(cg.total_market_cap_usd)}</p>
                  {cg.market_cap_change_24h_pct !== undefined && cg.market_cap_change_24h_pct !== null && <PriceChange value={Number(cg.market_cap_change_24h_pct)} className="text-[11px]" />}
                </div>
                <div>
                  <p className="kicker">24h volume</p>
                  <p className="num mt-0.5 text-[15px] text-ink">{fmtCompact(cg.total_volume_usd)}</p>
                </div>
                <div>
                  <p className="kicker">BTC dominance</p>
                  <p className="num mt-0.5 text-[15px] text-ink">{cg.btc_dominance !== undefined && cg.btc_dominance !== null ? `${Number(cg.btc_dominance).toFixed(1)}%` : "—"}</p>
                </div>
                <div>
                  <p className="kicker">ETH dominance</p>
                  <p className="num mt-0.5 text-[15px] text-ink">{cg.eth_dominance !== undefined && cg.eth_dominance !== null ? `${Number(cg.eth_dominance).toFixed(1)}%` : "—"}</p>
                </div>
              </div>
            ) : (
              <p className="text-[12px] leading-relaxed text-muted">{cg.error || "Global crypto statistics are unavailable right now."} Individual crypto quotes are shown with their own source labels.</p>
            )}
            <p className="mt-4 border-t border-line/70 pt-3 text-[10.5px] leading-relaxed text-muted">Aggregates are delayed third-party data. Some individual instruments in this workspace use simulated demo data, marked with an amber dot or badge.</p>
          </div>
        </div>
      ) : null}
    </Panel>
  );
}

/* ── Quick Actions ──────────────────────────────────────────────────── */
function QuickActionsWidget() {
  const actions: { label: string; hint: string; icon: LucideIcon; href?: string; onClick?: () => void }[] = [
    { label: "New research", hint: "Ask the AI engine", icon: Sparkles, href: "/research" },
    { label: "Open terminal", hint: "Charts & indicators", icon: CandlestickChart, href: "/terminal" },
    { label: "Scan markets", hint: "Find setups", icon: ScanSearch, href: "/discover" },
    { label: "AI Brain", hint: "See the agents work", icon: Brain, href: "/intelligence" },
    { label: "Paper trade", hint: "Simulated orders", icon: TrendingUp, href: "/paper" },
    { label: "Quick note", hint: "Capture an idea", icon: NotebookPen, onClick: () => window.dispatchEvent(new CustomEvent("avel:quick-note", { detail: {} })) },
  ];
  const base = "flex items-center gap-2.5 rounded-xl border border-line/70 bg-surface/50 px-3 py-2 text-left transition-colors hover:border-accent/45 hover:bg-surface-2/50";
  return (
    <Panel>
      <PanelHead kicker="Quick Actions" title="Jump straight in" />
      <div className="grid flex-1 grid-cols-1 gap-1.5">
        {actions.map((a) =>
          a.href ? (
            <Link key={a.label} href={a.href} className={base}>
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent"><a.icon size={15} /></span>
              <span className="min-w-0">
                <span className="block truncate text-[12.5px] font-medium text-ink">{a.label}</span>
                <span className="block truncate text-[10.5px] text-muted">{a.hint}</span>
              </span>
            </Link>
          ) : (
            <button key={a.label} type="button" onClick={a.onClick} className={base}>
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-accent-2/15 text-accent-2"><a.icon size={15} /></span>
              <span className="min-w-0">
                <span className="block truncate text-[12.5px] font-medium text-ink">{a.label}</span>
                <span className="block truncate text-[10.5px] text-muted">{a.hint}</span>
              </span>
            </button>
          ),
        )}
      </div>
      <div className="mt-4 flex flex-wrap gap-1.5 border-t border-line/70 pt-3">
        <Link href="/reports" className="chip hover:text-ink"><FileText size={12} /> Reports</Link>
        <Link href="/news" className="chip hover:text-ink"><Newspaper size={12} /> News</Link>
        <Link href="/map" className="chip hover:text-ink">Global map</Link>
        <Link href="/calendar" className="chip hover:text-ink">Calendar</Link>
      </div>
    </Panel>
  );
}

/* ── Customise modal ────────────────────────────────────────────────── */
function CustomiseModal({ open, onClose, widgets, onSave }: { open: boolean; onClose: () => void; widgets: LoungeWidget[]; onSave: (next: LoungeWidget[]) => Promise<void> | void }) {
  const [draft, setDraft] = useState<LoungeWidget[]>(widgets);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) setDraft(widgets.map((w) => ({ ...w })));
  }, [open, widgets]);

  const move = (index: number, dir: -1 | 1) => {
    setDraft((prev) => {
      const next = [...prev];
      const target = index + dir;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const save = async () => {
    setSaving(true);
    try {
      await onSave(draft);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Customise your Lounge"
      width="max-w-2xl"
      footer={
        <>
          <button type="button" className="btn btn-ghost mr-auto" onClick={() => setDraft(DEFAULT_WIDGETS.map((w) => ({ ...w })))} disabled={saving}>Reset to default</button>
          <button type="button" className="btn" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={saving}>{saving ? "Saving…" : "Save layout"}</button>
        </>
      }
    >
      <p className="mb-4 text-[12.5px] leading-relaxed text-muted">Choose which widgets appear, their size and their order. Your layout is saved to your profile and follows you across devices.</p>
      <ul className="space-y-2">
        {draft.map((w, i) => {
          const meta = WIDGET_LIBRARY.find((m) => m.id === w.id);
          return (
            <li key={w.id} className={cn("rounded-xl border border-line/80 bg-surface/50 p-3 transition-opacity", !w.visible && "opacity-60")}>
              <div className="flex items-start gap-3">
                <div className="flex flex-col gap-0.5 pt-0.5">
                  <button type="button" className="btn-ghost rounded p-0.5 disabled:opacity-30" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${meta?.label || w.id} up`}><ArrowUp size={13} /></button>
                  <button type="button" className="btn-ghost rounded p-0.5 disabled:opacity-30" onClick={() => move(i, 1)} disabled={i === draft.length - 1} aria-label={`Move ${meta?.label || w.id} down`}><ArrowDown size={13} /></button>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium text-ink">{meta?.label || widgetLabel(w.id)}</p>
                  <p className="text-[11.5px] leading-snug text-muted">{meta?.description}</p>
                  {w.visible && (
                    <div className="mt-2">
                      <Segmented
                        size="sm"
                        value={w.size}
                        onChange={(size) => setDraft((prev) => prev.map((p) => (p.id === w.id ? { ...p, size } : p)))}
                        options={[
                          { value: "normal", label: "Standard" },
                          { value: "wide", label: "Wide" },
                          { value: "full", label: "Full width" },
                        ]}
                      />
                    </div>
                  )}
                </div>
                <div className="shrink-0 pt-0.5">
                  <Toggle checked={w.visible} onChange={(visible) => setDraft((prev) => prev.map((p) => (p.id === w.id ? { ...p, visible } : p)))} label="" />
                </div>
              </div>
            </li>
          );
        })}
        {WIDGET_LIBRARY.filter((m) => !draft.some((d) => d.id === m.id)).map((m) => (
          <li key={m.id} className="flex items-center justify-between gap-3 rounded-xl border border-dashed border-line p-3">
            <div>
              <p className="text-[13px] font-medium text-muted">{m.label}</p>
              <p className="text-[11.5px] text-muted/80">{m.description}</p>
            </div>
            <button type="button" className="btn btn-sm" onClick={() => setDraft((prev) => [...prev, { id: m.id, visible: true, size: "normal" }])}>Add</button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

/* ── Page ───────────────────────────────────────────────────────────── */
export default function LoungePage() {
  const { user, prefs, updatePrefs } = useAuth();
  const toast = useToast();
  const [customiseOpen, setCustomiseOpen] = useState(false);

  // Deep link from Settings (/?customise=1) opens the dashboard layout dialog.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("customise") === "1") {
      setCustomiseOpen(true);
      params.delete("customise");
      const qs = params.toString();
      window.history.replaceState(null, "", window.location.pathname + (qs ? `?${qs}` : "") + window.location.hash);
    }
  }, []);

  const briefing = useApi<Briefing>("/api/ai/briefing", [], { refreshMs: 180000 });
  const overview = useApi<OverviewData>("/api/market/overview", [], { refreshMs: 90000 });
  const playlists = useApi<{ playlists: Playlist[] }>("/api/playlists", []);
  const research = useApi<{ reports: ResearchSummary[] }>("/api/ai/research", []);

  const favorites = useMemo(() => {
    const f = Array.isArray(prefs.favorites) ? prefs.favorites.filter((s) => typeof s === "string") : [];
    return f.length ? f : ["BTC", "NVDA", "SPX", "XAUUSD"];
  }, [prefs.favorites]);
  const favQuotes = useQuotes(favorites, 45000);

  const widgets = useMemo<LoungeWidget[]>(() => {
    const saved = Array.isArray(prefs.lounge_widgets) ? prefs.lounge_widgets : [];
    return mergeWidgets(saved);
  }, [prefs.lounge_widgets]);
  const visible = widgets.filter((w) => w.visible);

  const recent = useMemo<RecentItem[]>(() => (Array.isArray(prefs.recent) ? (prefs.recent as RecentItem[]) : []), [prefs.recent]);
  const clearRecent = async () => {
    try {
      await updatePrefs({ recent: [] });
      toast.success("Recently viewed history cleared.");
    } catch (err: any) {
      toast.error(err?.message || "Could not clear your recently viewed history.");
    }
  };

  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const firstName = (user?.name || "investor").split(/\s+/)[0];
  const dateLine = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const ds = overview.data?.data_status;

  const saveLayout = async (next: LoungeWidget[]) => {
    try {
      await updatePrefs({ lounge_widgets: next });
    } catch (err: any) {
      // keep the modal open so the user can retry
      throw err;
    }
  };

  const renderWidget = (w: LoungeWidget) => {
    switch (w.id) {
      case "briefing":
        return <BriefingWidget briefing={briefing.data} loading={briefing.loading} error={briefing.error} onRetry={briefing.refetch} />;
      case "your_markets":
        return <YourMarketsWidget symbols={favorites} quotes={favQuotes.quotes} loading={favQuotes.loading} error={favQuotes.error} onRetry={favQuotes.refetch} />;
      case "daily_mix":
        return <DailyMixWidget playlists={playlists.data?.playlists || []} loading={playlists.loading} error={playlists.error} onRetry={playlists.refetch} />;
      case "continue":
        return <ContinueWidget prefs={prefs} research={research.data?.reports || []} loadingResearch={research.loading} />;
      case "playlists":
        return <PlaylistsWidget playlists={playlists.data?.playlists || []} loading={playlists.loading} />;
      case "research":
        return <ResearchWidget research={research.data?.reports || []} loading={research.loading} error={research.error} onRetry={research.refetch} />;
      case "pulse":
        return <PulseWidget overview={overview.data} loading={overview.loading} error={overview.error} onRetry={overview.refetch} />;
      case "heatmap":
        return <MarketHeatmapPanel />;
      case "recently_viewed":
        return <RecentlyViewedPanel items={recent} onClear={() => void clearRecent()} />;
      case "recommended":
        return <RecommendedPanel />;
      case "quick_actions":
        return <QuickActionsWidget />;
      default:
        return null;
    }
  };

  return (
    <div>
      <header className="mb-5 border-b border-line/70 pb-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0">
            <p className="kicker mb-2">{dateLine}</p>
            <h1 className="font-display text-[1.75rem] leading-[1.08] tracking-[-0.045em] text-ink sm:text-[2.1rem]">{greeting}, {firstName}.</h1>
            <p className="mt-2 max-w-2xl text-[13.5px] leading-relaxed text-muted">
              Your calm starting point for global markets, research and ideas. Everything below is built from your own interests.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button type="button" className="btn" onClick={() => setCustomiseOpen(true)}>
              <Settings2 size={14} /> Customise
            </button>
            <Link href="/research" className="btn btn-primary">
              <Sparkles size={14} /> New research
            </Link>
          </div>
        </div>

        {/* Favourite-quote ribbon — the same real quotes as Your Markets, in a compact editorial strip. */}
        <div className="mt-4 overflow-hidden rounded-[18px] border border-line/80 bg-surface/60">
          <TickerStrip
            tone="light"
            items={favorites.map((sym) => {
              const q = favQuotes.quotes[sym];
              return q
                ? {
                    symbol: q.symbol,
                    name: q.name,
                    price: q.price,
                    change_pct: q.change_pct,
                    href: `/terminal?symbol=${encodeURIComponent(q.symbol)}`,
                    unit: q.unit,
                    asset_class: q.asset_class,
                    is_demo: q.is_demo,
                  }
                : { symbol: sym, price: null, change_pct: null, href: `/terminal?symbol=${encodeURIComponent(sym)}` };
            })}
          />
        </div>

        {ds && (
          <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted">
            <Badge tone={ds.live_assets > 0 ? "up" : "neutral"}>{ds.live_assets} provider-sourced instrument{ds.live_assets === 1 ? "" : "s"}</Badge>
            <Badge tone={ds.demo_assets > 0 ? "demo" : "neutral"}>{ds.demo_assets} simulated demo</Badge>
            <span className="hidden sm:inline">·</span>
            <span className="hidden sm:inline">As of {fmtDate(overview.data?.as_of, { withTime: true })}</span>
          </div>
        )}
      </header>

      {visible.length === 0 ? (
        <EmptyState
          title="Your Lounge is empty"
          message="Turn widgets back on to see your briefing, markets, playlists and research here."
          action={<button type="button" className="btn btn-primary" onClick={() => setCustomiseOpen(true)}><Settings2 size={14} /> Customise layout</button>}
        />
      ) : (
        <div className="stagger grid grid-cols-12 gap-4 md:gap-5" style={{ gridAutoFlow: "dense" }}>
          {visible.map((w) => (
            <div key={w.id} id={WIDGET_ANCHORS[w.id] || w.id} className={cn(sizeClass(w.size), "min-w-0 scroll-mt-24")}>
              {renderWidget(w)}
            </div>
          ))}
        </div>
      )}

      <CustomiseModal open={customiseOpen} onClose={() => setCustomiseOpen(false)} widgets={widgets} onSave={saveLayout} />
    </div>
  );
}
