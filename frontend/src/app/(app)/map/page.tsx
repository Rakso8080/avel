"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, CalendarClock, Clock3, Globe2, Layers, MapPin, RefreshCw } from "lucide-react";
import { useApi } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import type { MapData, MapExchange } from "@/lib/types";
import { PageHeader, Card, Badge, DataBadge, PriceChange, LoadingBlock, ErrorState, DemoNotice, EmptyState } from "@/components/ui";
import { QuoteSourceBadge } from "@/components/discovery/shared";
import { WorldMap, type MapLayers, type MapSelection } from "@/components/discovery/WorldMap";
import { cn, fmtDate, fmtPrice, relativeTime } from "@/lib/format";

type SideTab = "venues" | "regions" | "events" | "corridors";

const CONNECTION_COLOR: Record<string, string> = {
  energy: "bg-accent-2",
  metals: "bg-info",
  agriculture: "bg-up",
};

function importanceTone(importance: string): "down" | "warn" | "neutral" {
  if (importance === "high") return "down";
  if (importance === "medium") return "warn";
  return "neutral";
}

function valueText(v: unknown, unit?: string): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "number") return `${v}${unit || ""}`;
  return String(v);
}

export default function MapPage() {
  const { prefs } = useAuth();
  const reducedMotion = Boolean(prefs.reduced_motion);
  const { data, loading, error, refetch } = useApi<MapData>("/api/map", [], { refreshMs: 60000 });
  const [selection, setSelection] = useState<MapSelection>(null);
  const [tab, setTab] = useState<SideTab>("venues");
  const [layers, setLayers] = useState<MapLayers>({ exchanges: true, regions: true, connections: true, events: true });

  const exchanges = data?.exchanges || [];
  const regions = data?.regions || [];
  const connections = data?.connections || [];
  const events = data?.events || [];
  const ds = data?.data_status;

  const openCount = exchanges.filter((e) => e.status === "open").length;

  const selectedExchange: MapExchange | null = useMemo(() => (selection?.type === "exchange" ? exchanges.find((e) => e.code === selection.id) || null : null), [selection, exchanges]);
  const exQuote = (selectedExchange?.quote || null) as null | { price: number | null; change_pct: number | null; is_demo: boolean; source?: string; source_label?: string; freshness?: string; freshness_label?: string; as_of?: string };
  const selectedRegion = useMemo(() => (selection?.type === "region" ? regions.find((r) => r.id === selection.id) || null : null), [selection, regions]);
  const selectedEvent = useMemo(() => (selection?.type === "event" ? events.find((ev) => ev.id === selection.id) || null : null), [selection, events]);

  const sortedExchanges = useMemo(() => [...exchanges].sort((a, b) => Number(b.status === "open") - Number(a.status === "open") || a.name.localeCompare(b.name)), [exchanges]);
  const sortedEvents = useMemo(() => [...events].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()), [events]);

  const layerDefs: { id: keyof MapLayers; label: string; count: number }[] = [
    { id: "exchanges", label: "Exchanges", count: exchanges.length },
    { id: "regions", label: "Commodity regions", count: regions.length },
    { id: "connections", label: "Trade corridors", count: connections.length },
    { id: "events", label: "Events", count: events.length },
  ];

  const focusSelection = (sel: MapSelection, nextTab?: SideTab) => {
    setSelection(sel);
    if (nextTab) setTab(nextTab);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        kicker={`Global market map${data ? ` · ${fmtDate(data.as_of, { withTime: true })}` : ""}`}
        title="Where markets are open"
        description="A live world clock of financial centres: opening status, headline index quotes, commodity production regions, editorial trade corridors and the upcoming economic calendar. Select any marker to inspect it."
        actions={
          <>
            <button type="button" className="btn btn-sm" onClick={refetch} disabled={loading} aria-label="Refresh map">
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh
            </button>
            <Link href="/calendar" className="btn btn-sm"><CalendarClock size={13} /> Calendar</Link>
          </>
        }
      />

      {loading && !data && <LoadingBlock label="Drawing the global market map" />}
      {error && !data && <ErrorState message={`Could not load the global map: ${error}`} onRetry={refetch} />}

      {data && (
        <>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[12px] text-muted">
            <span className="flex items-center gap-1.5 text-ink"><Globe2 size={14} className="text-accent" /> <span className="num font-medium">{openCount}</span> of <span className="num">{exchanges.length}</span> venues open</span>
            <span><span className="num">{events.length}</span> mapped calendar events in the next 7 days</span>
            <span className="hidden sm:inline">{ds?.index_quotes_live ?? 0} live/delayed index quotes · {ds?.index_quotes_demo ?? 0} demo index quotes</span>
            <span className="ml-auto">Updated {relativeTime(data.as_of)}</span>
          </div>

          <div className="grid gap-5 xl:grid-cols-12">
            {/* Map column */}
            <div className="min-w-0 space-y-3 xl:col-span-8">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.12em] text-muted"><Layers size={13} /> Layers</span>
                {layerDefs.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    aria-pressed={layers[l.id]}
                    onClick={() => setLayers((prev) => ({ ...prev, [l.id]: !prev[l.id] }))}
                    className={cn("chip transition-colors", layers[l.id] ? "chip-active" : "opacity-60 hover:opacity-100")}
                  >
                    {l.label} <span className="num opacity-70">{l.count}</span>
                  </button>
                ))}
              </div>

              <WorldMap data={data} selection={selection} onSelect={setSelection} layers={layers} reducedMotion={reducedMotion} />

              {/* Legend */}
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-line/80 bg-surface/60 px-3.5 py-2.5 text-[11.5px] text-muted">
                <span className="flex items-center gap-2"><span className="relative inline-flex h-3 w-3 items-center justify-center"><span className="absolute h-2.5 w-2.5 rounded-full bg-accent/25" /><span className="h-2 w-2 rounded-full bg-accent" /></span> Exchange open</span>
                <span className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-muted" /> Exchange closed</span>
                <span className="flex items-center gap-2"><span className="h-2 w-2 rotate-45 bg-accent-2" /> Commodity region</span>
                <span className="flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-warn" /> Economic event</span>
                <span className="flex items-center gap-2"><span className="h-0.5 w-5 border-t border-dashed border-accent-2" /> Trade corridor (reference)</span>
                <span className="ml-auto hidden lg:inline">Click a marker again, or click the ocean, to clear.</span>
              </div>

              <div className="space-y-1.5 text-[11.5px] leading-relaxed text-muted">
                {((ds?.notes || []) as string[]).map((n: string, i: number) => (
                  <p key={i} className="flex items-start gap-2"><span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-muted" /> {n}</p>
                ))}
                {data.calendar_coverage && <p className="flex items-start gap-2"><span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-muted" /> Calendar coverage: {data.calendar_coverage}</p>}
              </div>

              {((ds?.index_quotes_demo ?? 0) > 0 || ds?.events_is_demo) && (
                <DemoNotice>
                  {ds?.index_quotes_demo ? `${ds.index_quotes_demo} index quote${ds.index_quotes_demo === 1 ? " is" : "s are"} simulated demo data. ` : ""}
                  {ds?.events_is_demo ? "Mapped calendar events are illustrative demo entries, not actual scheduled releases. " : ""}
                  Trade corridors and region notes are editorial reference content.
                </DemoNotice>
              )}
            </div>

            {/* Side column */}
            <div className="min-w-0 space-y-4 xl:col-span-4">
              {/* Focus panel */}
              <Card className="p-4">
                <p className="kicker mb-2">Focus</p>

                {selectedExchange && (
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-display text-[1.25rem] leading-tight text-ink">{selectedExchange.name}</h3>
                        <p className="mt-1 flex items-center gap-1.5 text-[12px] text-muted"><MapPin size={12} /> {selectedExchange.city}, {selectedExchange.country}</p>
                      </div>
                      <Badge tone={selectedExchange.status === "open" ? "up" : "neutral"} className="capitalize">{selectedExchange.is_holiday ? "Holiday" : selectedExchange.status}</Badge>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-line/70 bg-surface/50 px-3 py-2 text-[12px] text-muted">
                      <span className="flex items-center gap-1.5"><Clock3 size={12} className="text-accent" /> Local time <span className="num text-ink">{selectedExchange.local_time || "—"}</span></span>
                      <span>Session <span className="num text-ink">{selectedExchange.open_local}–{selectedExchange.close_local}</span></span>
                    </div>

                    {exQuote ? (
                      <div className="mt-3 rounded-lg border border-line/70 p-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="num text-[12px] font-semibold text-ink">{selectedExchange.index}</p>
                            <p className="truncate text-[11.5px] text-muted">{selectedExchange.index_name || selectedExchange.index}</p>
                          </div>
                          <QuoteSourceBadge quote={{ is_demo: exQuote.is_demo, freshness_label: exQuote.freshness_label || (exQuote.is_demo ? "Demo data" : "Delayed"), source_label: exQuote.source_label || exQuote.source }} />
                        </div>
                        <div className="mt-2 flex items-baseline justify-between gap-2">
                          <span className="num text-[1.35rem] font-medium leading-none text-ink">{fmtPrice(exQuote.price, undefined, "index")}</span>
                          <PriceChange value={exQuote.change_pct} />
                        </div>
                        <p className="mt-2 text-[11px] text-muted">{exQuote.source_label || exQuote.source || "Market provider"}{exQuote.as_of ? ` · as of ${fmtDate(exQuote.as_of, { withTime: true })}` : ""}</p>
                        {selectedExchange.index && (
                          <Link href={`/terminal?symbol=${encodeURIComponent(selectedExchange.index)}`} className="btn btn-sm mt-3 w-full">
                            Open {selectedExchange.index} in Terminal <ArrowUpRight size={12} />
                          </Link>
                        )}
                      </div>
                    ) : (
                      <p className="mt-3 rounded-lg border border-dashed border-line px-3 py-2.5 text-[12px] leading-relaxed text-muted">No headline index quote is mapped to this venue. {selectedExchange.note || ""}</p>
                    )}
                    {exQuote && selectedExchange.note && <p className="mt-2 text-[11px] leading-relaxed text-muted">{selectedExchange.note}</p>}
                  </div>
                )}

                {selectedRegion && (
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-display text-[1.25rem] leading-tight text-ink">{selectedRegion.name}</h3>
                        <p className="mt-1 text-[12px] text-muted">{selectedRegion.commodity}</p>
                      </div>
                      <Badge tone="warn">Commodity region</Badge>
                    </div>
                    <p className="mt-3 text-[12.5px] leading-relaxed text-muted">{selectedRegion.note}</p>
                    <p className="mt-3 mb-1.5 kicker">Related benchmark assets</p>
                    {selectedRegion.quotes && selectedRegion.quotes.length > 0 ? (
                      <ul className="divide-y divide-line/60 rounded-lg border border-line/70">
                        {selectedRegion.quotes.map((q: any) => (
                          <li key={q.symbol}>
                            <Link href={`/terminal?symbol=${encodeURIComponent(q.symbol)}`} className="flex items-center justify-between gap-3 px-3 py-2 transition-colors hover:bg-surface-2/50">
                              <span className="min-w-0">
                                <span className="num block text-[12.5px] font-semibold text-ink">{q.symbol}</span>
                                <span className="block truncate text-[11px] text-muted">{q.name || q.source_label}</span>
                              </span>
                              <span className="shrink-0 text-right">
                                <span className="num block text-[12.5px] text-ink">{fmtPrice(q.price, q.unit, q.asset_class || "commodity")}</span>
                                <PriceChange value={q.change_pct} className="text-[11px]" />
                              </span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-[12px] text-muted">No benchmark quotes available for this region right now.</p>
                    )}
                    <p className="mt-2 text-[11px] leading-relaxed text-muted">Region notes are editorial reference content, not live measurements. Quote badges reflect each asset&apos;s own source.</p>
                  </div>
                )}

                {selectedEvent && (
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-display text-[1.2rem] leading-tight text-ink">{selectedEvent.title}</h3>
                      <Badge tone={importanceTone(selectedEvent.importance)} className="capitalize">{selectedEvent.importance}</Badge>
                    </div>
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted">
                      <span>{selectedEvent.country}</span>
                      <span className="num text-ink">{fmtDate(selectedEvent.date, { withTime: true })}</span>
                      <span>({relativeTime(selectedEvent.date)})</span>
                    </p>
                    <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg border border-line/70 p-3 text-center">
                      {(["actual", "forecast", "previous"] as const).map((k) => (
                        <div key={k}>
                          <p className="kicker">{k}</p>
                          <p className="num mt-1 text-[13px] text-ink">{valueText((selectedEvent as any)[k], (selectedEvent as any).unit)}</p>
                        </div>
                      ))}
                    </div>
                    <div className="mt-2.5 flex items-center justify-between gap-2">
                      {selectedEvent.is_demo ? <DataBadge isDemo freshnessLabel="Demo calendar" /> : <Badge tone="neutral">Provider calendar</Badge>}
                      <Link href="/calendar" className="text-[11.5px] font-medium text-accent hover:underline">Open calendar →</Link>
                    </div>
                    {selectedEvent.is_demo && <p className="mt-2 text-[11px] leading-relaxed text-muted">Illustrative demo calendar entry — not an actual scheduled release.</p>}
                  </div>
                )}

                {!selectedExchange && !selectedRegion && !selectedEvent && (
                  <div>
                    <p className="text-[13px] leading-relaxed text-ink">Select a venue, commodity region or event marker on the map.</p>
                    <p className="mt-1.5 text-[12px] leading-relaxed text-muted">Or pick one from the lists below. Markers with a soft glow are open right now; closed venues show in grey.</p>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <div className="rounded-lg border border-line/70 px-3 py-2">
                        <p className="kicker">Venues open</p>
                        <p className="num mt-1 text-[15px] text-ink">{openCount} <span className="text-[11px] text-muted">/ {exchanges.length}</span></p>
                      </div>
                      <div className="rounded-lg border border-line/70 px-3 py-2">
                        <p className="kicker">Events (7d)</p>
                        <p className="num mt-1 text-[15px] text-ink">{events.length}</p>
                      </div>
                    </div>
                  </div>
                )}
              </Card>

              {/* Lists */}
              <Card className="overflow-hidden">
                <div className="flex border-b border-line px-2 pt-2" role="tablist" aria-label="Map lists">
                  {(
                    [
                      { id: "venues", label: "Venues", count: exchanges.length },
                      { id: "regions", label: "Regions", count: regions.length },
                      { id: "events", label: "Events", count: events.length },
                      { id: "corridors", label: "Corridors", count: connections.length },
                    ] as { id: SideTab; label: string; count: number }[]
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={tab === t.id}
                      onClick={() => setTab(t.id)}
                      className={cn("relative rounded-t-lg px-2.5 py-2 text-[12px] font-medium transition-colors", tab === t.id ? "text-ink" : "text-muted hover:text-ink")}
                    >
                      {t.label} <span className="num text-[10.5px] text-muted">{t.count}</span>
                      {tab === t.id && <span className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-accent" />}
                    </button>
                  ))}
                </div>

                <div className="max-h-[420px] overflow-y-auto p-1.5">
                  {tab === "venues" && (
                    <ul>
                      {sortedExchanges.map((ex) => {
                        const active = selection?.type === "exchange" && selection.id === ex.code;
                        return (
                          <li key={ex.code}>
                            <button
                              type="button"
                              onClick={() => focusSelection(active ? null : { type: "exchange", id: ex.code })}
                              className={cn("flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors", active ? "bg-accent/10" : "hover:bg-surface-2/60")}
                            >
                              <span className={cn("h-2 w-2 shrink-0 rounded-full", ex.status === "open" ? "bg-accent" : "bg-muted/50")} />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[12.5px] font-medium text-ink">{ex.name}</span>
                                <span className="block truncate text-[11px] text-muted">{ex.city}, {ex.country} · {ex.open_local}–{ex.close_local}</span>
                              </span>
                              <span className="shrink-0 text-right">
                                {ex.quote && ex.quote.change_pct !== null && ex.quote.change_pct !== undefined ? (
                                  <>
                                    <PriceChange value={ex.quote.change_pct} className="text-[11.5px]" />
                                    <span className="num block text-[10.5px] text-muted">{ex.index}</span>
                                  </>
                                ) : (
                                  <span className="text-[10.5px] text-muted">No index</span>
                                )}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {tab === "regions" && (
                    <ul>
                      {regions.map((r) => {
                        const active = selection?.type === "region" && selection.id === r.id;
                        return (
                          <li key={r.id}>
                            <button type="button" onClick={() => focusSelection(active ? null : { type: "region", id: r.id })} className={cn("flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors", active ? "bg-accent/10" : "hover:bg-surface-2/60")}>
                              <span className="mt-1.5 h-2 w-2 shrink-0 rotate-45 bg-accent-2" />
                              <span className="min-w-0">
                                <span className="block text-[12.5px] font-medium text-ink">{r.name}</span>
                                <span className="block truncate text-[11px] text-muted">{r.commodity}{r.assets.length ? ` · ${r.assets.join(", ")}` : ""}</span>
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {tab === "events" && (
                    <>
                      {sortedEvents.length === 0 ? (
                        <div className="px-3 py-8"><EmptyState icon={<CalendarClock size={20} />} title="No mapped events" message="No economic calendar events fall in the next 7 days for the countries on this map." /></div>
                      ) : (
                        <ul>
                          {sortedEvents.map((ev) => {
                            const active = selection?.type === "event" && selection.id === ev.id;
                            return (
                              <li key={ev.id}>
                                <button type="button" onClick={() => focusSelection(active ? null : { type: "event", id: String(ev.id) })} className={cn("flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors", active ? "bg-accent/10" : "hover:bg-surface-2/60")}>
                                  <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", ev.importance === "high" ? "bg-warn" : "bg-muted/60")} />
                                  <span className="min-w-0 flex-1">
                                    <span className="block text-[12.5px] font-medium leading-snug text-ink">{ev.title}</span>
                                    <span className="mt-0.5 block text-[11px] text-muted">{ev.country} · {fmtDate(ev.date, { withTime: true })} · {relativeTime(ev.date)}</span>
                                  </span>
                                  {ev.is_demo && <DataBadge isDemo freshnessLabel="Demo" />}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </>
                  )}

                  {tab === "corridors" && (
                    <div>
                      <ul className="space-y-0.5">
                        {connections.map((c, i) => (
                          <li key={i} className="flex items-start gap-2.5 rounded-lg px-2.5 py-2">
                            <span className={cn("mt-2 h-0.5 w-5 shrink-0 border-t-2 border-dashed", CONNECTION_COLOR[c.kind] ? `border-current ${c.kind === "energy" ? "text-accent-2" : c.kind === "metals" ? "text-info" : "text-up"}` : "text-muted")} />
                            <span className="min-w-0">
                              <span className="block text-[12.5px] leading-snug text-ink">{c.label}</span>
                              <span className="block text-[11px] capitalize text-muted">{c.kind} corridor</span>
                            </span>
                          </li>
                        ))}
                      </ul>
                      <p className="px-2.5 pb-2 pt-1 text-[11px] leading-relaxed text-muted">Corridors are illustrative editorial links between production regions and demand centres. They are not live trade-flow measurements.</p>
                    </div>
                  )}
                </div>
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
