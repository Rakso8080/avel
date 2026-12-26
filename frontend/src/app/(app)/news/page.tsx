"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, ExternalLink, Info, RefreshCw, Sparkles, X } from "lucide-react";
import { qs } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { NewsItem } from "@/lib/types";
import { Masthead, MastButton, CategoryTabs } from "@/components/editorial";
import { Badge, DataBadge, EmptyState, ErrorState, DemoNotice } from "@/components/ui";
import { AssetSearch } from "@/components/discovery/shared";
import { cn, fmtDate, relativeTime } from "@/lib/format";

interface NewsResponse {
  items: NewsItem[];
  count: number;
  source_meta: { has_demo: boolean; sources: string[]; note: string };
  categories: string[];
}

const SENTIMENT_TONE: Record<string, "up" | "down" | "warn" | "neutral"> = {
  positive: "up",
  negative: "down",
  mixed: "warn",
  neutral: "neutral",
};

function prettyCategory(cat: string): string {
  return cat.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function isHttpUrl(url: string | undefined): boolean {
  return Boolean(url && /^https?:\/\//i.test(url));
}

/* Reported metadata row: source, time, category, data freshness. */
function StoryMeta({ item }: { item: NewsItem }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[11px] text-muted">
      <span className="font-semibold uppercase tracking-[0.12em] text-ink/80">{item.source}</span>
      <span className="h-1 w-1 rounded-full bg-muted/50" />
      <span title={fmtDate(item.published_at, { withTime: true })}>{relativeTime(item.published_at)}</span>
      <span className="chip px-2 py-0.5 text-[10px]">{prettyCategory(item.category)}</span>
      {item.is_demo ? <DataBadge isDemo freshnessLabel="Demo wire" sourceLabel={item.source} /> : <DataBadge freshnessLabel="Provider headline" sourceLabel={item.source} />}
    </div>
  );
}

function StoryHeadline({ item, lead = false }: { item: NewsItem; lead?: boolean }) {
  const cls = cn(
    "ed-headline font-medium transition-colors",
    lead ? "text-[1.7rem] leading-[1.1] tracking-[-0.022em] sm:text-[2.2rem]" : "text-[1.12rem] leading-[1.2]",
    isHttpUrl(item.url) && "hover:text-accent"
  );
  if (isHttpUrl(item.url)) {
    return (
      <a href={item.url} target="_blank" rel="noopener noreferrer" className={cn(cls, "group inline")}>
        {item.title} <ExternalLink size={13} className="ml-0.5 inline-block align-baseline text-muted opacity-60 transition-opacity group-hover:opacity-100" />
      </a>
    );
  }
  return <h2 className={cls}>{item.is_demo ? item.title : `“${item.title}”`}</h2>;
}

/* Rule-based interpretation layer — kept visually separate from reported text. */
function Interpretation({ item, lead = false }: { item: NewsItem; lead?: boolean }) {
  const ai = item.ai || {};
  const sentiment = ai.sentiment;
  const label = (sentiment?.label || "neutral").toLowerCase();
  const score = typeof sentiment?.score === "number" ? sentiment.score : 0;
  const analysisNote = (ai as any).analysis_note as string | undefined;
  const hasCompare = Boolean(ai.source_comparison && ai.source_comparison !== "No duplicate coverage found.");
  const conflicts = ai.conflicting_sources || [];

  return (
    <div className={cn("mt-4 border-l-2 border-accent/45 pl-3.5 sm:pl-4", !lead && "mt-3.5 pl-3")}>
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <span className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
          <Sparkles size={11} className="text-accent" /> Rule-based interpretation
          <span className="font-normal normal-case tracking-normal text-muted/80">· not reported fact</span>
        </span>
        <span className="flex flex-wrap items-center gap-1.5">
          <Badge tone={SENTIMENT_TONE[label] || "neutral"} className="capitalize">{label}</Badge>
          <span className="num text-[10.5px] text-muted" title="Net keyword score between -1 and +1">{score > 0 ? "+" : ""}{score.toFixed(2)}</span>
        </span>
      </div>

      <dl className={cn("space-y-1.5 leading-relaxed", lead ? "text-[12.5px]" : "text-[12px]")}>
        {ai.events && ai.events.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <dt className="kicker mr-1">Events</dt>
            {ai.events.map((ev) => (
              <dd key={ev}><Badge tone="info">{ev}</Badge></dd>
            ))}
          </div>
        )}
        {ai.impact_hypothesis && (
          <div>
            <dt className="kicker">Possible impact (hypothesis)</dt>
            <dd className="mt-0.5 text-ink/85">{ai.impact_hypothesis}</dd>
          </div>
        )}
        {hasCompare && (
          <div>
            <dt className="kicker">Coverage comparison</dt>
            <dd className="mt-0.5 text-ink/85">{ai.source_comparison}</dd>
          </div>
        )}
        {conflicts.length > 0 && (
          <div className="rounded-lg border border-warn/30 bg-warn/[0.07] px-2.5 py-2">
            <dt className="kicker text-warn">Conflicting coverage signal</dt>
            <dd className="mt-0.5 text-[12px] text-ink/90">Sentiment signals conflict with: {conflicts.join(", ")}. Treat the direction as unresolved until you compare the original items.</dd>
          </div>
        )}
      </dl>

      <p className="mt-2 text-[11px] leading-relaxed text-muted">
        {analysisNote || "Rule-based analysis. Sentiment, event labels and impact notes are keyword heuristics, not editorial judgement or forecasts."}
        {" "}This is not investment advice.
      </p>
    </div>
  );
}

function SymbolChips({ symbols }: { symbols: string[] }) {
  if (!symbols || symbols.length === 0) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5">
      <span className="kicker mr-1">Symbols</span>
      {symbols.map((sym) => (
        <Link key={sym} href={`/terminal?symbol=${encodeURIComponent(sym)}`} className="chip transition-colors hover:border-accent/50 hover:text-accent" title={`Open ${sym} in the Terminal`}>
          <span className="num font-semibold">{sym}</span>
        </Link>
      ))}
    </div>
  );
}

function LeadStory({ item }: { item: NewsItem }) {
  return (
    <article className="border-y border-line/80 py-6">
      <StoryMeta item={item} />
      <div className="mt-3 max-w-4xl">
        <StoryHeadline item={item} lead />
      </div>
      {item.summary && <p className="mt-3 max-w-3xl text-[14px] leading-relaxed text-ink/80">{item.summary}</p>}
      <SymbolChips symbols={item.symbols} />
      <div className="max-w-3xl">
        <Interpretation item={item} lead />
      </div>
      {item.data_note && <p className="mt-2.5 text-[11px] leading-relaxed text-muted/90">{item.data_note}</p>}
    </article>
  );
}

function StoryRow({ item }: { item: NewsItem }) {
  return (
    <article className="flex h-full flex-col border-t border-line/75 pt-5">
      <StoryMeta item={item} />
      <h3 className="mt-2.5">
        <StoryHeadline item={item} />
      </h3>
      {item.summary && <p className="mt-2 text-[13px] leading-relaxed text-muted">{item.summary}</p>}
      <SymbolChips symbols={item.symbols} />
      <Interpretation item={item} />
      {item.data_note && <p className="mt-2.5 text-[11px] leading-relaxed text-muted/90">{item.data_note}</p>}
    </article>
  );
}

export default function NewsPage() {
  const [category, setCategory] = useState("all");
  const [symbolFilter, setSymbolFilter] = useState<string | null>(null);
  const path = `/api/news${qs({ category: category === "all" ? undefined : category, symbol: symbolFilter || undefined, limit: 80 })}`;
  const { data, loading, error, refetch } = useApi<NewsResponse>(path, [category, symbolFilter]);
  const items = data?.items || [];
  const meta = data?.source_meta;
  const categories = data?.categories || [];

  const topSymbols = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) for (const s of item.symbols || []) counts.set(s, (counts.get(s) || 0) + 1);
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 9);
  }, [items]);

  const demoCount = items.filter((i) => i.is_demo).length;
  const lead = items[0];
  const rest = items.slice(1);

  const tabItems = [{ id: "all", label: "All" }, ...categories.map((c) => ({ id: c, label: prettyCategory(c) }))];

  return (
    <div className="space-y-7">
      <Masthead
        kicker="News · Headlines & wires"
        meta={
          meta ? (
            <>
              {meta.has_demo ? <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-warn" />Synthetic demo wire</span> : <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-[#b8f24a]" />Connected news provider</span>}
              <span className="hidden sm:inline">·</span>
              <span>{(meta.sources || []).join(", ") || "No source connected"}</span>
            </>
          ) : (
            <span>Loading source information…</span>
          )
        }
        title="Headlines"
        subtitle="Reported headlines kept separate from machine interpretation. Without a licensed news provider, Avel Trading Pannel shows a clearly-labelled synthetic demo wire — never invented live articles."
        actions={
          <>
            <MastButton onClick={refetch} className={loading ? "opacity-60" : ""}><RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh</MastButton>
            <MastButton href="/calendar">Economic calendar</MastButton>
            <MastButton href="/research" primary><Sparkles size={13} /> Ask the AI desk</MastButton>
          </>
        }
      >
        {tabItems.length > 1 && (
          <div className="-mx-5 mt-5 border-t border-white/10 px-5 sm:-mx-9 sm:px-9 lg:-mx-11 lg:px-11">
            <CategoryTabs items={tabItems} active={category} onChange={(id) => setCategory(id)} ariaLabel="News category" />
          </div>
        )}
      </Masthead>

      {/* Provenance + AI layer */}
      <div className="grid gap-x-8 gap-y-5 border-b border-line/70 pb-6 lg:grid-cols-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="kicker">Headline source</p>
            {meta ? (meta.has_demo ? <DataBadge isDemo freshnessLabel="Demo wire — synthetic" /> : <Badge tone="up">Connected news provider</Badge>) : null}
            {(meta?.sources || []).map((s) => (
              <Badge key={s} tone="neutral">{s}</Badge>
            ))}
          </div>
          <p className="mt-2 text-[12.5px] leading-relaxed text-ink/85">{meta?.note || "Loading source information…"}</p>
          <p className="mt-2 text-[11.5px] leading-relaxed text-muted">
            Items marked <span className="font-medium text-warn">Demo wire</span> are illustrative, synthetic headlines written to demonstrate the product. They are not real reporting. Connect a Finnhub key in <Link href="/settings" className="link">Settings</Link> to load real headlines with original links.
          </p>
        </div>
        <div className="lg:border-l lg:border-line/70 lg:pl-8">
          <p className="kicker flex items-center gap-1.5"><Sparkles size={12} className="text-accent" /> AI layer</p>
          <p className="mt-2 text-[12.5px] leading-relaxed text-ink/85">Sentiment, event labels, impact hypotheses, duplicate clusters and conflicting-source checks are computed with deterministic keyword rules — not an LLM, and not editorial judgement.</p>
          <p className="mt-2 text-[11.5px] leading-relaxed text-muted">Every story keeps reported text and rule-based interpretation visually separate. Treat the interpretation as a prompt for your own reading.</p>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-muted">
          <span><span className="num font-medium text-ink">{items.length}</span> item{items.length === 1 ? "" : "s"}</span>
          {category !== "all" && <span>Category: <span className="text-ink">{prettyCategory(category)}</span></span>}
          {symbolFilter && <span>Symbol: <span className="num text-ink">{symbolFilter}</span></span>}
          {demoCount > 0 && <span className="flex items-center gap-1.5 text-warn"><span className="h-1.5 w-1.5 rounded-full bg-warn" /> {demoCount} demo item{demoCount === 1 ? "" : "s"}</span>}
          {loading && data && <span>Refreshing…</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {symbolFilter && (
            <span className="chip chip-active">
              <span className="num font-semibold">{symbolFilter}</span>
              <button type="button" onClick={() => setSymbolFilter(null)} aria-label={`Clear ${symbolFilter} filter`} className="rounded-full hover:text-ink"><X size={12} /></button>
            </span>
          )}
          <AssetSearch className="w-[260px] max-w-full" placeholder="Filter by symbol…" onSelect={(hit) => setSymbolFilter(hit.symbol)} ariaLabel="Filter news by symbol" />
        </div>
      </div>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_292px]">
        <div className="min-w-0">
          {loading && !data && (
            <div className="space-y-4" aria-hidden="true">
              <div className="border-y border-line/70 py-6 space-y-3">
                <div className="skeleton h-3 w-48" />
                <div className="skeleton h-9 w-11/12" />
                <div className="skeleton h-4 w-3/4" />
                <div className="skeleton h-16 w-full max-w-2xl" />
              </div>
              <div className="grid gap-6 md:grid-cols-2">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="space-y-3 border-t border-line/60 pt-4">
                    <div className="skeleton h-3 w-40" />
                    <div className="skeleton h-5 w-full" />
                    <div className="skeleton h-4 w-5/6" />
                  </div>
                ))}
              </div>
            </div>
          )}
          {error && !data && <ErrorState message={`Could not load news: ${error}`} onRetry={refetch} />}
          {error && data && <p className="mb-4 rounded-lg border border-down/30 bg-down/5 px-3.5 py-2.5 text-[12.5px] text-ink">Refresh failed: {error}. Showing the last loaded items.</p>}
          {data && items.length === 0 && (
            <EmptyState
              title="No news items match these filters"
              message={symbolFilter ? `No items mention ${symbolFilter} in this window. Clear the symbol or category filter to see the full wire.` : "No items were returned for this category. Try another category."}
              action={
                <button type="button" className="btn btn-sm" onClick={() => { setCategory("all"); setSymbolFilter(null); }}>
                  Clear filters
                </button>
              }
            />
          )}

          {data && lead && (
            <>
              <LeadStory item={lead} />
              {rest.length > 0 && (
                <div className="mt-8 grid gap-x-8 gap-y-8 md:grid-cols-2">
                  {rest.map((item) => (
                    <StoryRow key={item.id} item={item} />
                  ))}
                </div>
              )}
              <DemoNotice className="mt-8">
                Demo wire items are synthetic illustrations. They exist so you can explore the news workflow without a licensed feed — do not read them as market events. AI fields on every item are rule-based interpretations.
              </DemoNotice>
            </>
          )}
        </div>

        {/* Side rail */}
        <aside className="space-y-6 lg:sticky lg:top-[82px] lg:h-fit">
          <div className="border-t border-line/80 pt-4">
            <p className="kicker">In this view</p>
            <h3 className="mt-0.5 font-display text-[1.1rem] leading-tight text-ink">Most-mentioned symbols</h3>
            {topSymbols.length === 0 ? (
              <p className="mt-3 text-[12px] leading-relaxed text-muted">No symbol tags in the current items.</p>
            ) : (
              <ul className="mt-2 divide-y divide-line/50">
                {topSymbols.map(([sym, count]) => (
                  <li key={sym}>
                    <button
                      type="button"
                      onClick={() => setSymbolFilter(symbolFilter === sym ? null : sym)}
                      className={cn("flex w-full items-center justify-between gap-2 py-2 text-left text-[12.5px] transition-colors", symbolFilter === sym ? "text-accent" : "text-ink/85 hover:text-accent")}
                      title={symbolFilter === sym ? `Clear ${sym} filter` : `Filter news by ${sym}`}
                    >
                      <span className="num font-semibold">{sym}</span>
                      <span className="flex items-center gap-1.5">
                        <span className="num text-[11px] text-muted">{count}</span>
                        <span className="h-1.5 w-1.5 rounded-full bg-accent/50" />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="border-t border-line/80 pt-4">
            <p className="kicker flex items-center gap-1.5"><Info size={12} /> How to read this feed</p>
            <ul className="mt-2.5 space-y-2.5 text-[12px] leading-relaxed text-muted">
              <li><span className="font-medium text-ink">Reported text first.</span> The headline, summary, source and time come from the provider or the labelled demo wire.</li>
              <li><span className="font-medium text-ink">Interpretation second.</span> Sentiment, events and impact hypotheses are rule-based estimates — they can be wrong and are never facts.</li>
              <li><span className="font-medium text-ink">Duplicates and conflicts.</span> Similar items are clustered. When their sentiment signals disagree, Avel Trading Pannel says so instead of averaging them.</li>
            </ul>
          </div>

          <div className="border-t border-line/80 pt-4">
            <p className="kicker">Next steps</p>
            <div className="mt-2 divide-y divide-line/50">
              <Link href="/calendar" className="flex items-center justify-between py-2 text-[12.5px] text-ink transition-colors hover:text-accent">
                Economic calendar <ArrowUpRight size={13} className="text-muted" />
              </Link>
              <Link href="/research" className="flex items-center justify-between py-2 text-[12.5px] text-ink transition-colors hover:text-accent">
                Research this with AI <ArrowUpRight size={13} className="text-muted" />
              </Link>
              <Link href="/settings" className="flex items-center justify-between py-2 text-[12.5px] text-ink transition-colors hover:text-accent">
                Connect a news provider <ArrowUpRight size={13} className="text-muted" />
              </Link>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
