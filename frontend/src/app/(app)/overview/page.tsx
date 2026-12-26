"use client";

import Link from "next/link";
import { ArrowUpRight, Globe2, RefreshCw } from "lucide-react";
import { useApi } from "@/lib/hooks";
import type { OverviewData, Quote } from "@/lib/types";
import { Masthead, MastButton, SectionHead, SectionLink, TickerStrip, AreaSpark, Delta, type TickerItem } from "@/components/editorial";
import { Badge, DataBadge, PriceChange, EmptyState, ErrorState, DemoNotice } from "@/components/ui";
import { SessionStrip } from "@/components/discovery/shared";
import { cn, fmtCompact, fmtDate, fmtPrice, relativeTime } from "@/lib/format";
import { VizEmbed } from "@/components/viz/embed/VizEmbed";

interface PerfRow {
  symbol: string;
  name: string;
  unit?: string;
  asset_class?: string;
  price: number | null;
  change_pct: number | null;
  returns: Record<string, number | null>;
  sparkline: number[];
  is_demo: boolean;
  source_label?: string | null;
}

interface PerfResponse {
  as_of: string;
  rows: PerfRow[];
}

const INDEX_PERF_SYMBOLS = "SPX,NDX,DJI,RUT,FTSE,DAX,CAC,STOXX50E,N225,HSI";
const TICKER_SYMBOLS = ["SPX", "NDX", "DJI", "FTSE", "DAX", "N225", "EURUSD", "XAUUSD", "WTI", "BTC", "US10Y"];

function DemoDot({ show }: { show?: boolean | null }) {
  if (!show) return null;
  return <span className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-warn align-middle" title="Demo data" aria-label="Demo data" />;
}

function QuoteRow({ quote, className = "" }: { quote: Quote; className?: string }) {
  return (
    <Link
      href={`/terminal?symbol=${encodeURIComponent(quote.symbol)}`}
      className={cn("group flex items-center gap-3 py-2 transition-colors hover:text-accent", className)}
      title={`Open ${quote.symbol} in the Terminal`}
    >
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="num text-[12.5px] font-semibold text-ink group-hover:text-accent">{quote.symbol}</span>
          <DemoDot show={quote.is_demo} />
        </span>
        <span className="block truncate text-[11.5px] text-muted">{quote.name}</span>
      </span>
      <AreaSpark data={quote.sparkline} width={60} height={22} strokeWidth={1.4} />
      <span className="w-[92px] shrink-0 text-right">
        <span className="num block text-[12.5px] text-ink">{fmtPrice(quote.price, quote.unit, quote.asset_class)}</span>
        <PriceChange value={quote.change_pct} className="block text-[11.5px]" />
      </span>
    </Link>
  );
}

function MoversColumn({ kicker, title, rows, emptyText }: { kicker: string; title: string; rows: Quote[]; emptyText: string }) {
  return (
    <div className="min-w-0 border-t border-line/80 pt-4">
      <p className="kicker">{kicker}</p>
      <h3 className="mt-0.5 font-display text-[1.1rem] leading-tight text-ink">{title}</h3>
      {rows.length === 0 ? (
        <p className="py-6 text-center text-[12.5px] text-muted">{emptyText}</p>
      ) : (
        <div className="mt-2 divide-y divide-line/50">
          {rows.map((q) => (
            <QuoteRow key={q.symbol} quote={q} />
          ))}
        </div>
      )}
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-8" aria-hidden="true">
      <div className="grid gap-x-8 gap-y-5 lg:grid-cols-3">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="space-y-3">
            <div className="skeleton h-3 w-24" />
            <div className="skeleton h-9 w-32" />
            <div className="skeleton h-2.5 w-full" />
            <div className="skeleton h-2.5 w-4/5" />
          </div>
        ))}
      </div>
      <div className="space-y-2.5">
        <div className="skeleton h-3 w-28" />
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="skeleton h-9 w-full" />
        ))}
      </div>
    </div>
  );
}

export default function OverviewPage() {
  const { data, loading, error, refetch } = useApi<OverviewData>("/api/market/overview", [], { refreshMs: 60000 });
  const perf = useApi<PerfResponse>(`/api/market/performance?symbols=${INDEX_PERF_SYMBOLS}`, [], { refreshMs: 120000 });

  const groups = data?.groups || {};
  const indices = (groups.index || []).filter((q) => q.price !== null);
  const equities = groups.equity || [];
  const commodities = (groups.commodity || []).filter((q) => q.price !== null);
  const bonds = (groups.bond || []).filter((q) => q.price !== null);
  const crypto = (groups.crypto || []).filter((q) => q.price !== null);
  const breadth = data?.breadth;
  const ds = data?.data_status;
  const cg = data?.crypto_global || {};
  const sectors = data?.sectors || [];
  const movers = data?.movers || { gainers: [], losers: [], most_active: [] };

  const bySymbol = new Map<string, Quote>();
  for (const list of Object.values(groups)) for (const q of list || []) bySymbol.set(q.symbol, q);
  const perfRows = perf.data?.rows || [];
  const perfBySymbol = new Map(perfRows.map((r) => [r.symbol, r]));

  const tickerItems: TickerItem[] = TICKER_SYMBOLS.map((sym) => {
    const q = bySymbol.get(sym);
    if (!q) return null;
    return {
      symbol: sym,
      name: q.name,
      price: q.price,
      change_pct: q.change_pct,
      href: `/terminal?symbol=${encodeURIComponent(sym)}`,
      unit: q.unit,
      asset_class: q.asset_class,
      is_demo: q.is_demo,
    } as TickerItem;
  }).filter(Boolean) as TickerItem[];

  const spxSpark = perfBySymbol.get("SPX")?.sparkline || bySymbol.get("SPX")?.sparkline || [];

  const total = breadth?.total || 0;
  const advPct = total ? ((breadth?.advancers || 0) / total) * 100 : 0;
  const flatPct = total ? ((breadth?.unchanged || 0) / total) * 100 : 0;
  const decPct = total ? 100 - advPct - flatPct : 0;
  const maxSectorAbs = Math.max(0.5, ...sectors.map((s) => Math.abs(s.change_pct)));

  const featuredIndices = indices.slice(0, 8);
  const hasDemoAny = ds?.has_demo || Boolean(cg.is_demo);

  return (
    <div className="space-y-8">
      <Masthead
        kicker="Market dashboards · Cross-asset snapshot"
        meta={
          ds ? (
            <>
              <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-[#b8f24a]" />{ds.live_assets} live or delayed</span>
              <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-warn" />{ds.demo_assets} simulated demo</span>
              <span className="hidden sm:inline">·</span>
              <span>As of {fmtDate(data?.as_of, { withTime: true })}</span>
            </>
          ) : (
            <span>Loading market data…</span>
          )
        }
        title="Overview"
        subtitle="A calm cross-asset dashboard: what is open, what is moving and where breadth sits. Every figure carries its source and freshness — simulated demo data is always marked."
        actions={
          <>
            <MastButton href="/markets" primary>
              Open Markets portal <ArrowUpRight size={13} />
            </MastButton>
            <MastButton href="/terminal?symbol=SPX">Open Terminal</MastButton>
            <MastButton href="/map"><Globe2 size={13} /> Global map</MastButton>
            <MastButton onClick={refetch} className={loading ? "opacity-60" : ""}><RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh</MastButton>
          </>
        }
        spark={spxSpark}
      >
        {tickerItems.length > 0 && (
          <div className="-mx-5 mt-6 border-t border-white/10 sm:-mx-9 lg:-mx-11">
            <TickerStrip items={tickerItems} tone="dark" />
          </div>
        )}
      </Masthead>

      <SessionStrip />

      {loading && !data && <OverviewSkeleton />}
      {error && !data && <ErrorState message={`Could not load the market overview: ${error}`} onRetry={refetch} />}

      {data && (
        <>
          {/* 01 — Market internals */}
          <section>
            <SectionHead
              index="01"
              kicker="Dashboard"
              title="Market internals"
              description="Equity breadth, data provenance and crypto market conditions at a glance."
              action={<SectionLink href="/markets">Markets portal</SectionLink>}
            />
            <div className="grid gap-x-8 gap-y-7 lg:grid-cols-12">
              <div className="lg:col-span-4">
                <p className="kicker">US equity breadth</p>
                <div className="mt-2.5 flex items-end justify-between gap-4">
                  <div>
                    <p className="num text-[2.3rem] font-medium leading-none tracking-[-0.02em] text-ink">{total > 0 ? `${Math.round(advPct)}%` : "—"}</p>
                    <p className="mt-1.5 text-[12px] text-muted">of tracked equities are advancing</p>
                  </div>
                  <div className="text-right text-[12px]">
                    <p className="num text-ink">
                      <span className="up">{breadth?.advancers ?? 0}</span>
                      <span className="text-muted"> / </span>
                      <span className="text-muted">{breadth?.unchanged ?? 0}</span>
                      <span className="text-muted"> / </span>
                      <span className="down">{breadth?.decliners ?? 0}</span>
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted">advancers / flat / decliners</p>
                  </div>
                </div>
                <div className="mt-4 flex h-2.5 w-full overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`${breadth?.advancers ?? 0} advancing, ${breadth?.decliners ?? 0} declining`}>
                  <span className="h-full bg-up/80 transition-all duration-500" style={{ width: `${advPct}%` }} />
                  <span className="h-full bg-muted/40 transition-all duration-500" style={{ width: `${flatPct}%` }} />
                  <span className="h-full bg-down/80 transition-all duration-500" style={{ width: `${decPct}%` }} />
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
                  <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-up/80" /> Advancing {breadth?.advancers ?? 0}</span>
                  <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-muted/50" /> Unchanged {breadth?.unchanged ?? 0}</span>
                  <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-down/80" /> Declining {breadth?.decliners ?? 0}</span>
                </div>
                <p className="mt-3 text-[11px] leading-relaxed text-muted">Breadth counts price moves across the equity universe tracked by Avel Trading Pannel. It is a descriptive measure, not a signal.</p>
              </div>

              <div className="lg:col-span-4 lg:border-l lg:border-line/70 lg:pl-8">
                <p className="kicker">Data provenance</p>
                <div className="mt-2.5 flex items-baseline gap-2">
                  <span className="num text-[2.3rem] font-medium leading-none tracking-[-0.02em] text-ink">{ds?.live_assets ?? 0}</span>
                  <span className="text-[12px] text-muted">of {ds?.total_assets ?? 0} instruments live or delayed</span>
                </div>
                <div className="mt-2.5 flex items-baseline gap-2">
                  <span className={cn("num text-[1.15rem] font-medium leading-none", (ds?.demo_assets ?? 0) > 0 ? "text-warn" : "text-muted")}>{ds?.demo_assets ?? 0}</span>
                  <span className="text-[11.5px] text-muted">simulated demo instruments</span>
                </div>
                {ds && Object.keys(ds.sources || {}).length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {Object.entries(ds.sources).map(([src, count]) => (
                      <Badge key={src} tone={src === "demo" ? "demo" : "neutral"}>{src.replace(/_/g, " ")} · {count}</Badge>
                    ))}
                  </div>
                )}
                <p className="mt-3 text-[11px] leading-relaxed text-muted">{ds?.note}</p>
              </div>

              <div className="lg:col-span-4 lg:border-l lg:border-line/70 lg:pl-8">
                <div className="flex items-center justify-between gap-2">
                  <p className="kicker">Crypto market</p>
                  {cg.available ? (
                    cg.is_demo ? <DataBadge isDemo freshnessLabel="Demo data" /> : <Badge tone="neutral">{cg.source_label || cg.source || "CoinGecko"}</Badge>
                  ) : (
                    <Badge tone="neutral">Unavailable</Badge>
                  )}
                </div>
                {cg.available ? (
                  <>
                    <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3.5">
                      <div>
                        <p className="kicker truncate">Total market cap</p>
                        <p className="num mt-1 text-[1.3rem] font-medium leading-tight text-ink">{fmtCompact(cg.total_market_cap_usd)}</p>
                        {cg.market_cap_change_24h_pct !== undefined && cg.market_cap_change_24h_pct !== null && <Delta value={Number(cg.market_cap_change_24h_pct)} className="text-[11.5px]" />}
                      </div>
                      <div>
                        <p className="kicker truncate">24h volume</p>
                        <p className="num mt-1 text-[1.3rem] font-medium leading-tight text-ink">{fmtCompact(cg.total_volume_usd)}</p>
                      </div>
                      <div>
                        <p className="kicker truncate">BTC dominance</p>
                        <p className="num mt-1 text-[1.15rem] leading-tight text-ink">{cg.btc_dominance !== undefined && cg.btc_dominance !== null ? `${Number(cg.btc_dominance).toFixed(1)}%` : "—"}</p>
                      </div>
                      <div>
                        <p className="kicker truncate">ETH dominance</p>
                        <p className="num mt-1 text-[1.15rem] leading-tight text-ink">{cg.eth_dominance !== undefined && cg.eth_dominance !== null ? `${Number(cg.eth_dominance).toFixed(1)}%` : "—"}</p>
                      </div>
                    </div>
                    <p className="mt-3 text-[11px] leading-relaxed text-muted">
                      {cg.is_demo ? "Simulated demo aggregates — not live market data." : "Aggregated crypto market statistics from the public CoinGecko endpoint."}
                      {cg.as_of ? ` As of ${fmtDate(cg.as_of, { withTime: true })}.` : ""}
                    </p>
                  </>
                ) : (
                  <div className="mt-3 space-y-1.5">
                    <p className="text-[13px] text-ink">Global crypto statistics are not available right now.</p>
                    <p className="text-[11.5px] leading-relaxed text-muted">{cg.note || "The public crypto data source did not respond. Individual crypto quotes fall back to labelled demo data where required."}</p>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* 3D views — compact scenes driven by the same APIs as the full visualizations */}
          <section aria-label="3D market views">
            <div className="grid gap-x-8 gap-y-8 lg:grid-cols-2">
              <VizEmbed
                vizId="mini-globe"
                label="Global intelligence · 3D globe"
                href="/visualizations/globe"
                linkLabel="Open globe"
                bodyClassName="h-[340px]"
                note="Country colours follow the selected World Monitor indicator. Demo-labelled values stay demo; open the globe to choose the indicator, rotate the Earth and click a country."
              />
              <VizEmbed
                vizId="mini-terrain"
                label="Market terrain · 3D surface"
                href="/visualizations/terrain"
                linkLabel="Open terrain"
                bodyClassName="h-[340px]"
                note="A compact surface of cumulative returns across global indices. Height and colour come from the same terrain data as the full view; demo data is marked."
              />
            </div>
          </section>

          {/* 02 — Major indices */}
          <section>
            <SectionHead
              index="02"
              kicker="Benchmarks"
              title="Major indices"
              description="Headline equity benchmarks with daily change, one-week move and the recent path."
              action={<SectionLink href="/markets#indices">All indices</SectionLink>}
            />
            {featuredIndices.length === 0 ? (
              <EmptyState title="No index quotes available" message="Index quotes did not load. Try refreshing in a moment." />
            ) : (
              <div className="overflow-x-auto rounded-xl border border-line/80 bg-surface/60">
                <table className="ed-table min-w-[680px]">
                  <thead>
                    <tr>
                      <th>Index</th>
                      <th className="r">Last</th>
                      <th className="r">1D</th>
                      <th className="r">1W</th>
                      <th className="r">1M</th>
                      <th className="r">40-day trend</th>
                    </tr>
                  </thead>
                  <tbody>
                    {featuredIndices.map((q) => {
                      const p = perfBySymbol.get(q.symbol);
                      return (
                        <tr key={q.symbol}>
                          <td>
                            <Link href={`/terminal?symbol=${encodeURIComponent(q.symbol)}`} className="group inline-flex flex-col">
                              <span className="sym group-hover:text-accent">{q.symbol}<DemoDot show={q.is_demo} /></span>
                              <span className="text-[11.5px] text-muted">{q.name}</span>
                            </Link>
                          </td>
                          <td className="r num text-[12.5px] text-ink">{fmtPrice(q.price, q.unit, q.asset_class)}</td>
                          <td className="r"><PriceChange value={q.change_pct} className="text-[12px]" /></td>
                          <td className="r">{p ? <Delta value={p.returns?.["1w"]} /> : <span className="num text-muted">—</span>}</td>
                          <td className="r">{p ? <Delta value={p.returns?.["1m"]} /> : <span className="num text-muted">—</span>}</td>
                          <td className="r">
                            <div className="flex justify-end">
                              <AreaSpark data={p?.sparkline || q.sparkline} width={104} height={28} showDot />
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-2 text-[11px] leading-relaxed text-muted">One-week and one-month moves are computed from daily candles. Simulated demo data is marked with an amber dot.</p>
          </section>

          {/* 03 — Sectors & movers */}
          <section>
            <SectionHead
              index="03"
              kicker="Internals"
              title="Sectors & movers"
              description="Average daily move by sector, alongside the day's leaders, laggards and most active names."
              action={<SectionLink href="/discover">Run a scan</SectionLink>}
            />
            <div className="grid gap-x-8 gap-y-7 xl:grid-cols-12">
              <div className="xl:col-span-4">
                <div className="border-t border-line/80 pt-4">
                  <p className="kicker">Sector performance</p>
                  <h3 className="mt-0.5 font-display text-[1.1rem] leading-tight text-ink">Average daily move by sector</h3>
                  <p className="mb-3 mt-1 text-[11.5px] text-muted">Equal-weighted average change of tracked equities in each sector.</p>
                  {sectors.length === 0 ? (
                    <p className="py-6 text-center text-[12.5px] text-muted">Sector data is unavailable.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {sectors.map((s) => {
                        const width = Math.max(3, (Math.abs(s.change_pct) / maxSectorAbs) * 100);
                        const positive = s.change_pct >= 0;
                        return (
                          <div key={s.sector} className="grid grid-cols-[118px_1fr_62px] items-center gap-2.5">
                            <span className="truncate text-[12px] text-ink" title={`${s.sector} · ${s.count} equities`}>{s.sector}</span>
                            <div className="relative h-1.5 overflow-hidden rounded-full bg-surface-2">
                              <span className={cn("absolute top-0 h-full rounded-full", positive ? "left-0 bg-up/75" : "right-0 bg-down/75")} style={{ width: `${width}%` }} />
                            </div>
                            <PriceChange value={s.change_pct} className="text-right text-[11.5px]" />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
              <div className="grid gap-x-6 gap-y-6 md:grid-cols-3 xl:col-span-8">
                <MoversColumn kicker="Leaders" title="Top gainers" rows={movers.gainers || []} emptyText="No gainers available." />
                <MoversColumn kicker="Laggards" title="Top decliners" rows={movers.losers || []} emptyText="No decliners available." />
                <MoversColumn kicker="Activity" title="Most active" rows={movers.most_active || []} emptyText="Volume data is unavailable for these assets." />
              </div>
            </div>
          </section>

          {/* 04 — Other asset classes */}
          <section>
            <SectionHead
              index="04"
              kicker="Cross-asset"
              title="Commodities, crypto & government bonds"
              description="Real assets, digital assets and sovereign yields — the rest of the tracked cross-asset universe."
              action={<SectionLink href="/markets">Explore all markets</SectionLink>}
            />
            <div className="grid gap-x-8 gap-y-7 lg:grid-cols-3">
              {[
                { key: "commodities", kicker: "Real assets", title: "Commodities", rows: commodities, href: "/markets?class=commodity" },
                { key: "crypto", kicker: "Digital assets", title: "Crypto", rows: crypto, href: "/markets?class=crypto" },
                { key: "bonds", kicker: "Rates", title: "Government bonds", rows: bonds, href: "/markets?class=bond" },
              ].map((block, i) => (
                <div key={block.key} className={cn("min-w-0 border-t border-line/80 pt-4", i > 0 && "lg:border-l lg:border-line/70 lg:pl-8")}>
                  <div className="flex items-end justify-between gap-2">
                    <div>
                      <p className="kicker">{block.kicker}</p>
                      <h3 className="mt-0.5 font-display text-[1.15rem] leading-tight text-ink">{block.title}</h3>
                    </div>
                    <SectionLink href={block.href}>View all</SectionLink>
                  </div>
                  {block.rows.length === 0 ? (
                    <p className="py-6 text-center text-[12.5px] text-muted">No quotes available.</p>
                  ) : (
                    <div className="mt-2 divide-y divide-line/50">
                      {block.rows.slice(0, 6).map((q) => (
                        <QuoteRow key={q.symbol} quote={q} />
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Closing strip */}
          <section className="border-y border-line/80 py-5">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
                <div>
                  <p className="kicker">Equities tracked</p>
                  <p className="num mt-0.5 text-[1.35rem] font-medium text-ink">{equities.length}</p>
                </div>
                <div>
                  <p className="kicker">Indices</p>
                  <p className="num mt-0.5 text-[1.35rem] font-medium text-ink">{indices.length}</p>
                </div>
                <div>
                  <p className="kicker">Crypto assets</p>
                  <p className="num mt-0.5 text-[1.35rem] font-medium text-ink">{crypto.length}</p>
                </div>
                <div>
                  <p className="kicker">Updated</p>
                  <p className="mt-0.5 text-[13px] text-ink">{relativeTime(data.as_of)}</p>
                  <p className="text-[11px] text-muted">{fmtDate(data.as_of, { withTime: true })}</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link href="/discover" className="btn btn-sm">Run a scan</Link>
                <Link href="/news" className="btn btn-sm">Read the news</Link>
                <Link href="/calendar" className="btn btn-sm">Calendar</Link>
                <Link href="/research" className="btn btn-primary btn-sm"><ArrowUpRight size={13} /> Ask the AI desk</Link>
              </div>
            </div>
          </section>

          {hasDemoAny && (
            <DemoNotice>
              {ds?.demo_assets ?? 0} of {ds?.total_assets ?? 0} instruments in this overview are simulated demo data. They are marked with an amber dot wherever they appear. Connect a market data provider in Settings to replace them with live or delayed feeds.
            </DemoNotice>
          )}
        </>
      )}
    </div>
  );
}
