"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { CalendarClock, Info, RotateCcw, Timer } from "lucide-react";
import { qs } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { CalendarEvent } from "@/lib/types";
import { Masthead, MastButton } from "@/components/editorial";
import { Badge, DataBadge, Segmented, EmptyState, ErrorState, DemoNotice } from "@/components/ui";
import { cn, fmtDate, fmtTime, relativeTime } from "@/lib/format";

interface CalendarResponse {
  events: CalendarEvent[];
  count: number;
  next_event: CalendarEvent | null;
  source_meta: { has_demo: boolean; sources: string[]; note: string };
  calendar_coverage: string;
}

const CATEGORY_LABELS: Record<string, string> = {
  central_bank: "Central bank",
  inflation: "Inflation",
  employment: "Employment",
  growth: "Growth",
  other: "Other",
};

function prettyCategory(cat: string): string {
  return CATEGORY_LABELS[cat] || cat.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function importanceTone(importance: string): "down" | "warn" | "neutral" {
  if (importance === "high") return "down";
  if (importance === "medium") return "warn";
  return "neutral";
}

function importanceDot(importance: string): string {
  if (importance === "high") return "bg-down";
  if (importance === "medium") return "bg-warn";
  return "bg-muted/60";
}

function valueText(value: unknown, unit?: string): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "number") {
    const rounded = Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
    if (!unit || unit === "index") return rounded;
    return unit === "%" ? `${rounded}%` : unit === "K" ? `${rounded}K` : `${rounded}${unit}`;
  }
  return String(value);
}

function localDayKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "unknown";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function localDayLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Unknown date";
  return d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
}

function shortDayLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

export default function CalendarPage() {
  const [daysAhead, setDaysAhead] = useState(14);
  const [daysBack, setDaysBack] = useState(0);
  const [importance, setImportance] = useState("all");
  const [category, setCategory] = useState("all");
  const [country, setCountry] = useState("all");

  const path = `/api/calendar${qs({ days_ahead: daysAhead, days_back: daysBack })}`;
  const { data, loading, error, refetch } = useApi<CalendarResponse>(path, [daysAhead, daysBack], { refreshMs: 300000 });

  const events = data?.events || [];
  const nextEvent = data?.next_event || null;
  const meta = data?.source_meta;
  const tz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC";

  const categories = useMemo(() => Array.from(new Set(events.map((e) => e.category))).sort(), [events]);
  const countries = useMemo(() => Array.from(new Set(events.map((e) => e.country).filter(Boolean))).sort(), [events]);

  const filtered = useMemo(
    () =>
      events.filter((e) => (importance === "all" || e.importance === importance) && (category === "all" || e.category === category) && (country === "all" || e.country === country)),
    [events, importance, category, country],
  );

  const groups = useMemo(() => {
    const out: { key: string; label: string; events: CalendarEvent[] }[] = [];
    for (const ev of filtered) {
      const key = localDayKey(ev.date);
      let group = out.find((g) => g.key === key);
      if (!group) {
        group = { key, label: localDayLabel(ev.date), events: [] };
        out.push(group);
      }
      group.events.push(ev);
    }
    return out;
  }, [filtered]);

  const todayKey = localDayKey(new Date().toISOString());
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowKey = localDayKey(tomorrow.toISOString());

  const filtersActive = importance !== "all" || category !== "all" || country !== "all";
  const resetFilters = () => {
    setImportance("all");
    setCategory("all");
    setCountry("all");
  };

  const demoCount = events.filter((e) => e.is_demo).length;

  const upcoming = useMemo(() => {
    const now = Date.now();
    return events
      .filter((e) => new Date(e.date).getTime() >= now)
      .slice()
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
      .slice(0, 5);
  }, [events]);

  const countryCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of events) if (e.country) m.set(e.country, (m.get(e.country) || 0) + 1);
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8);
  }, [events]);

  return (
    <div className="space-y-7">
      <Masthead
        kicker="Calendar · Macro & policy releases"
        meta={
          meta ? (
            <>
              {meta.has_demo ? <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-warn" />Illustrative demo entries</span> : <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-[#b8f24a]" />Connected provider</span>}
              <span className="hidden sm:inline">·</span>
              <span>{(meta.sources || []).join(", ") || "No source connected"}</span>
            </>
          ) : (
            <span>Loading calendar…</span>
          )
        }
        title="Calendar"
        subtitle="Rate decisions, inflation prints, payrolls and growth data across major economies. Times are converted to your local timezone. Without a connected provider, entries are clearly-labelled illustrative demo events."
        actions={
          <>
            <MastButton onClick={refetch} className={loading ? "opacity-60" : ""}><Timer size={13} className={loading ? "animate-spin" : ""} /> Refresh</MastButton>
            <MastButton href="/news">Headlines</MastButton>
            <MastButton href="/research" primary>Ask the AI desk</MastButton>
          </>
        }
      >
        {nextEvent && (
          <div className="-mx-5 mt-6 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-white/10 px-5 pt-3.5 text-[12px] sm:-mx-9 sm:px-9 lg:-mx-11 lg:px-11">
            <span className="ed-mast-kicker text-[10px] font-semibold uppercase tracking-[0.18em]">Next release</span>
            <span className="font-medium text-[#f2f6f8]">{nextEvent.title}</span>
            <span className="ed-mast-muted">· {fmtDate(nextEvent.date, { withTime: true })}</span>
            <span className="ed-mast-muted">· {relativeTime(nextEvent.date)}</span>
            {nextEvent.is_demo && <span className="inline-flex items-center gap-1.5 text-[11px] text-[#f0c98a]"><span className="h-1.5 w-1.5 rounded-full bg-warn" /> Demo entry</span>}
          </div>
        )}
      </Masthead>

      {loading && !data && (
        <div className="space-y-5" aria-hidden="true">
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-7">
              <div className="skeleton h-3 w-28" />
              <div className="skeleton h-8 w-3/4" />
              <div className="skeleton h-4 w-1/2" />
              <div className="skeleton h-20 w-full" />
            </div>
            <div className="space-y-3 lg:col-span-5">
              <div className="skeleton h-3 w-32" />
              <div className="skeleton h-4 w-full" />
              <div className="skeleton h-4 w-5/6" />
            </div>
          </div>
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="space-y-2.5 border-t border-line/70 pt-4">
              <div className="skeleton h-5 w-48" />
              {Array.from({ length: 3 }).map((__, j) => (
                <div key={j} className="skeleton h-9 w-full" />
              ))}
            </div>
          ))}
        </div>
      )}
      {error && !data && <ErrorState message={`Could not load the economic calendar: ${error}`} onRetry={refetch} />}

      {data && (
        <>
          {/* Next release + provenance */}
          <div className="grid gap-x-8 gap-y-6 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <div className="flex items-center justify-between gap-2">
                <p className="kicker flex items-center gap-1.5"><CalendarClock size={12} className="text-accent" /> Next release</p>
                {nextEvent?.is_demo && <DataBadge isDemo freshnessLabel="Demo calendar" />}
              </div>
              {nextEvent ? (
                <>
                  <h2 className="mt-2 max-w-2xl font-display text-[1.65rem] leading-[1.14] tracking-[-0.015em] text-ink">{nextEvent.title}</h2>
                  <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px] text-muted">
                    <Badge tone={importanceTone(nextEvent.importance)} className="capitalize">{nextEvent.importance} importance</Badge>
                    <Badge tone="neutral">{prettyCategory(nextEvent.category)}</Badge>
                    <span>{nextEvent.country}{nextEvent.currency ? ` · ${nextEvent.currency}` : ""}</span>
                  </div>
                  <div className="mt-4 grid gap-x-6 gap-y-3 border-y border-line/75 py-3.5 sm:grid-cols-3">
                    <div>
                      <p className="kicker">When</p>
                      <p className="num mt-1 text-[14px] leading-snug text-ink">{fmtDate(nextEvent.date, { withTime: true })}</p>
                      <p className="mt-0.5 text-[11.5px] text-muted">{relativeTime(nextEvent.date)} · your local time ({tz})</p>
                    </div>
                    <div>
                      <p className="kicker">Forecast</p>
                      <p className="num mt-1 text-[14px] text-ink">{valueText(nextEvent.forecast, nextEvent.unit)}</p>
                      <p className="mt-0.5 text-[11.5px] text-muted">Previous {valueText(nextEvent.previous, nextEvent.unit)}</p>
                    </div>
                    <div>
                      <p className="kicker">Actual</p>
                      <p className="num mt-1 text-[14px] text-ink">{valueText(nextEvent.actual, nextEvent.unit)}</p>
                      <p className="mt-0.5 text-[11.5px] text-muted">{nextEvent.actual === null || nextEvent.actual === undefined ? "Not released yet" : "Released"}</p>
                    </div>
                  </div>
                  {nextEvent.is_demo && <p className="mt-3 text-[11.5px] leading-relaxed text-muted">This is an illustrative demo entry, not an actual scheduled release. Values are synthetic.</p>}
                </>
              ) : (
                <p className="mt-2 max-w-xl text-[13px] leading-relaxed text-muted">No upcoming events are scheduled inside the selected window. Extend the window or include past days to review released data.</p>
              )}
            </div>

            <div className="lg:col-span-5 lg:border-l lg:border-line/70 lg:pl-8">
              <div className="flex flex-wrap items-center gap-2">
                <p className="kicker">Calendar source</p>
                {meta ? (meta.has_demo ? <DataBadge isDemo freshnessLabel="Illustrative demo entries" /> : <Badge tone="up">Connected provider</Badge>) : null}
              </div>
              <p className="mt-2 text-[12.5px] leading-relaxed text-ink/85">{meta?.note}</p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {(meta?.sources || []).map((s) => (
                  <Badge key={s} tone="neutral">{s}</Badge>
                ))}
              </div>
              <div className="mt-4 border-t border-line/70 pt-3">
                <p className="kicker flex items-center gap-1.5"><Info size={12} /> Coverage caveat</p>
                <p className="mt-1 text-[11.5px] leading-relaxed text-muted">{data.calendar_coverage}</p>
              </div>
              <p className="mt-3 text-[11.5px] leading-relaxed text-muted">Times shown in your local timezone: <span className="text-ink">{tz}</span>. Event releases can be revised by the issuing agency — verify against the primary source before acting.</p>
            </div>
          </div>

          {/* Filters */}
          <div className="flex flex-col gap-3 border-y border-line/75 py-3.5 xl:flex-row xl:items-center xl:justify-between">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="kicker">Importance</span>
              <Segmented
                size="sm"
                value={importance}
                onChange={setImportance}
                options={[
                  { value: "all", label: "All" },
                  { value: "high", label: "High" },
                  { value: "medium", label: "Medium" },
                  { value: "low", label: "Low" },
                ]}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-[11.5px] text-muted">
                <span className="kicker">Category</span>
                <select className="select w-auto py-1.5 text-[12px]" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter by category">
                  <option value="all">All categories</option>
                  {categories.map((c) => (
                    <option key={c} value={c}>{prettyCategory(c)}</option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1.5 text-[11.5px] text-muted">
                <span className="kicker">Country</span>
                <select className="select w-auto py-1.5 text-[12px]" value={country} onChange={(e) => setCountry(e.target.value)} aria-label="Filter by country">
                  <option value="all">All countries</option>
                  {countries.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1.5 text-[11.5px] text-muted">
                <span className="kicker">Ahead</span>
                <select className="select w-auto py-1.5 text-[12px]" value={daysAhead} onChange={(e) => setDaysAhead(Number(e.target.value))} aria-label="Days ahead">
                  {[7, 14, 30, 60].map((n) => (
                    <option key={n} value={n}>{n} days</option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1.5 text-[11.5px] text-muted">
                <span className="kicker">Past</span>
                <select className="select w-auto py-1.5 text-[12px]" value={daysBack} onChange={(e) => setDaysBack(Number(e.target.value))} aria-label="Days back">
                  {[0, 3, 7].map((n) => (
                    <option key={n} value={n}>{n === 0 ? "None" : `${n} days`}</option>
                  ))}
                </select>
              </label>
              {filtersActive && (
                <button type="button" className="btn btn-sm" onClick={resetFilters}>
                  <RotateCcw size={12} /> Reset
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted">
            <span><span className="num font-medium text-ink">{filtered.length}</span> of <span className="num">{events.length}</span> events shown</span>
            {demoCount > 0 && <span className="flex items-center gap-1.5 text-warn"><span className="h-1.5 w-1.5 rounded-full bg-warn" /> {demoCount} demo entr{demoCount === 1 ? "y" : "ies"}</span>}
            {loading && <span>Refreshing…</span>}
            <span className="ml-auto flex items-center gap-3">
              <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-down" /> High</span>
              <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-warn" /> Medium</span>
              <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-muted/60" /> Low</span>
            </span>
          </div>

          <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_280px]">
            <div className="min-w-0">
              {groups.length === 0 ? (
                <EmptyState
                  icon={<CalendarClock size={22} />}
                  title="No events match these filters"
                  message="Relax the importance, category or country filter — or extend the calendar window."
                  action={filtersActive ? <button type="button" className="btn btn-sm" onClick={resetFilters}><RotateCcw size={12} /> Reset filters</button> : <button type="button" className="btn btn-sm" onClick={() => { setDaysAhead(30); setDaysBack(7); }}>Show 30 days ahead and 7 past</button>}
                />
              ) : (
                <div className="space-y-8">
                  {groups.map((group) => (
                    <section key={group.key}>
                      <div className="mb-2.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1 border-t border-line/80 pt-3.5">
                        <h2 className="font-display text-[1.25rem] leading-tight tracking-[-0.015em] text-ink">{group.label}</h2>
                        {group.key === todayKey && <Badge tone="accent">Today</Badge>}
                        {group.key === tomorrowKey && <Badge tone="neutral">Tomorrow</Badge>}
                        <span className="ml-auto text-[11.5px] text-muted">{group.events.length} event{group.events.length === 1 ? "" : "s"}</span>
                      </div>
                      <div className="overflow-x-auto rounded-xl border border-line/75 bg-surface/60">
                        <table className="ed-table min-w-[780px]">
                          <thead>
                            <tr>
                              <th className="w-[74px]">Time</th>
                              <th>Event</th>
                              <th className="w-[104px]">Importance</th>
                              <th className="r">Actual</th>
                              <th className="r">Forecast</th>
                              <th className="r">Previous</th>
                              <th className="w-[122px]">Source</th>
                            </tr>
                          </thead>
                          <tbody>
                            {group.events.map((ev) => {
                              const isNext = nextEvent?.id === ev.id;
                              const past = new Date(ev.date).getTime() < Date.now();
                              return (
                                <tr key={ev.id} className={cn(isNext && "bg-accent/[0.06]", past && !isNext && "opacity-80")}>
                                  <td className="num whitespace-nowrap text-[12.5px] text-ink">{fmtTime(ev.date, tz)}</td>
                                  <td>
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                      <span className="text-[13px] font-medium leading-snug text-ink">{ev.title}</span>
                                      {isNext && <Badge tone="accent">Next up</Badge>}
                                    </div>
                                    <p className="mt-0.5 text-[11.5px] text-muted">
                                      {ev.country}{ev.currency ? ` · ${ev.currency}` : ""} · {prettyCategory(ev.category)}
                                    </p>
                                  </td>
                                  <td>
                                    <span className="flex items-center gap-1.5 text-[12px] capitalize text-ink/85">
                                      <span className={cn("h-1.5 w-1.5 rounded-full", importanceDot(ev.importance))} /> {ev.importance}
                                    </span>
                                  </td>
                                  <td className={cn("num whitespace-nowrap text-right text-[12.5px]", ev.actual === null || ev.actual === undefined ? "text-muted" : "font-medium text-ink")}>{valueText(ev.actual, ev.unit)}</td>
                                  <td className="num whitespace-nowrap text-right text-[12.5px] text-muted">{valueText(ev.forecast, ev.unit)}</td>
                                  <td className="num whitespace-nowrap text-right text-[12.5px] text-muted">{valueText(ev.previous, ev.unit)}</td>
                                  <td>
                                    {ev.is_demo ? (
                                      <DataBadge isDemo freshnessLabel="Demo" />
                                    ) : (
                                      <Badge tone="neutral" title={ev.source_label || ev.source}>{ev.source_label || ev.source || "Provider"}</Badge>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  ))}
                </div>
              )}
            </div>

            {/* Side rail */}
            <aside className="space-y-6 xl:sticky xl:top-[82px] xl:h-fit">
              <div className="border-t border-line/80 pt-4">
                <p className="kicker flex items-center gap-1.5"><CalendarClock size={12} className="text-accent" /> Coming up</p>
                <h3 className="mt-0.5 font-display text-[1.1rem] leading-tight text-ink">Next releases in this window</h3>
                {upcoming.length === 0 ? (
                  <p className="mt-3 text-[12px] leading-relaxed text-muted">No upcoming events inside this window. Extend “Ahead” to look further.</p>
                ) : (
                  <ul className="mt-2 divide-y divide-line/50">
                    {upcoming.map((ev) => (
                      <li key={ev.id} className="py-2.5">
                        <div className="flex items-center gap-2 text-[11px] text-muted">
                          <span className={cn("h-1.5 w-1.5 rounded-full", importanceDot(ev.importance))} />
                          <span>{shortDayLabel(ev.date)}</span>
                          <span className="num">· {fmtTime(ev.date, tz)}</span>
                          {ev.is_demo && <span className="ml-auto h-1.5 w-1.5 rounded-full bg-warn" title="Demo entry" />}
                        </div>
                        <p className="mt-0.5 text-[12.5px] font-medium leading-snug text-ink">{ev.title}</p>
                        <p className="text-[11px] text-muted">{ev.country}{ev.currency ? ` · ${ev.currency}` : ""} · {prettyCategory(ev.category)}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="border-t border-line/80 pt-4">
                <p className="kicker">Tracked economies</p>
                {countryCounts.length === 0 ? (
                  <p className="mt-3 text-[12px] leading-relaxed text-muted">No country data in this window.</p>
                ) : (
                  <div className="mt-2.5 flex flex-wrap gap-1.5">
                    {countryCounts.map(([c, n]) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setCountry(country === c ? "all" : c)}
                        className={cn("chip transition-colors", country === c ? "chip-active" : "hover:text-ink")}
                        title={country === c ? `Clear ${c} filter` : `Filter events by ${c}`}
                      >
                        {c} <span className="num opacity-70">{n}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="border-t border-line/80 pt-4">
                <p className="kicker flex items-center gap-1.5"><Info size={12} /> Reading the calendar</p>
                <ul className="mt-2 space-y-2.5 text-[12px] leading-relaxed text-muted">
                  <li><span className="font-medium text-ink">Importance</span> is a visual cue for how much a release usually moves markets — not a forecast of the outcome.</li>
                  <li><span className="font-medium text-ink">Actual vs forecast.</span> A release is measured against its forecast and previous values; the direction of surprise matters more than the level.</li>
                  <li><span className="font-medium text-ink">Demo entries</span> are synthetic placeholders generated around today&apos;s date. Verify every real-world date with the issuing agency.</li>
                </ul>
                <Link href="/research?q=What%20do%20this%20week%27s%20economic%20releases%20mean%20for%20markets%3F" className="mt-3 inline-flex text-[12px] font-medium text-accent hover:underline">
                  Ask the AI desk about this week →
                </Link>
              </div>
            </aside>
          </div>

          {meta?.has_demo && (
            <DemoNotice>
              {demoCount} of {events.length} calendar entries are illustrative demo data generated around today&apos;s date. They are not actual scheduled releases and the values are synthetic. Connect an FMP key in Settings for provider calendar events.
            </DemoNotice>
          )}
        </>
      )}
    </div>
  );
}
