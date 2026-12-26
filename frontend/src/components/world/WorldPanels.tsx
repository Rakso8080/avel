"use client";

/**
 * World Monitor — editorial panels around the 3D globe:
 * country detail rail, comparison table + radar, global events, accessible data
 * table, methodology and the in-stage table view.
 */

import { ArrowUpRight, Check, MapPin, Plus, Sparkles, X } from "lucide-react";
import { cn, fmtDate } from "@/lib/format";
import { AreaSpark, Delta, SectionHead } from "@/components/editorial";
import { DataBadge, ErrorState } from "@/components/ui";
import {
  COMPARE_COLORS,
  COMPARE_ROWS,
  RADAR_AXES,
  formatIndicator,
  formatPct,
  indicatorDef,
  indicatorSource,
  indicatorValue,
  radarValue,
  type DataStatusLite,
  type IndicatorId,
  type WorldCompare,
  type WorldCountry,
  type WorldEvent,
} from "./worldData";

/* ── Tiny shared bits ────────────────────────────────────────────────────── */

function DemoDot({ show, label }: { show?: boolean; label?: string | null }) {
  if (!show) return null;
  return (
    <span
      className="ml-1 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-warn align-middle"
      title={label || "Simulated demo data — not a live market print"}
      aria-label={label || "Simulated demo data"}
    />
  );
}

function Provenance({ isDemo, label }: { isDemo?: boolean; label?: string | null }) {
  return (
    <span
      className="inline-flex items-center gap-1 text-[10px] text-muted"
      title={label || (isDemo ? "Simulated demo data" : "Live or delayed provider data")}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", isDemo ? "bg-warn" : "bg-up")} />
      {isDemo ? "Demo" : "Live"}
    </span>
  );
}

function oneDecimal(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "unavailable";
  return v.toFixed(digits);
}

function StanceChip({ stance }: { stance: string }) {
  const s = stance.toLowerCase();
  const cls =
    s === "constructive"
      ? "border-up/35 bg-up/10 text-up"
      : s === "cautious"
      ? "border-down/35 bg-down/10 text-down"
      : "border-line bg-surface-2/50 text-muted";
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium capitalize", cls)}>
      {stance || "mixed"}
    </span>
  );
}

function importanceClass(importance?: string | null): string {
  if (importance === "high") return "bg-down";
  if (importance === "medium") return "bg-warn";
  return "bg-muted";
}

/* ── Country detail rail ─────────────────────────────────────────────────── */

export function CountryRail({
  country,
  events,
  indicator,
  compareCodes,
  onToggleCompare,
  onAskAi,
}: {
  country: WorldCountry;
  events: WorldEvent[];
  indicator: IndicatorId;
  compareCodes: string[];
  onToggleCompare: (code: string) => void;
  onAskAi: (prompt: string) => void;
}) {
  const idx = country.index;
  const def = indicatorDef(indicator);
  const val = indicatorValue(country, indicator);
  const src = indicatorSource(country, indicator);
  const inCompare = compareCodes.includes(country.code);
  const compareFull = compareCodes.length >= 4 && !inCompare;
  const session = country.session;
  const open = session?.status === "open";
  const a = country.analysis;

  const metrics: { label: string; value: string; tone?: "up" | "down" | "muted"; isDemo?: boolean; source?: string | null }[] = [
    {
      label: "FX vs USD",
      value: country.code === "US" ? "Base" : formatPct(country.currency?.change_pct),
      tone:
        country.code === "US"
          ? "muted"
          : country.currency?.change_pct == null
          ? "muted"
          : country.currency.change_pct > 0
          ? "up"
          : country.currency.change_pct < 0
          ? "down"
          : "muted",
      isDemo: country.currency?.is_demo,
      source: country.currency?.source_label,
    },
    {
      label: "10Y yield",
      value: country.bond_10y ? `${oneDecimal(country.bond_10y.value)}%` : "unavailable",
      isDemo: country.bond_10y?.is_demo,
      source: country.bond_10y?.source_label,
    },
    {
      label: "Policy rate",
      value: country.policy_rate ? `${oneDecimal(country.policy_rate.value)}%` : "unavailable",
      isDemo: country.policy_rate?.is_demo,
      source: country.policy_rate?.source_label,
    },
    {
      label: "Inflation",
      value: country.inflation ? `${oneDecimal(country.inflation.value)}%` : "unavailable",
      isDemo: country.inflation?.is_demo,
      source: country.inflation?.source_label,
    },
    {
      label: "GDP growth",
      value: country.gdp_growth ? `${oneDecimal(country.gdp_growth.value)}%` : "unavailable",
      isDemo: country.gdp_growth?.is_demo,
      source: country.gdp_growth?.source_label,
    },
    {
      label: "Unemployment",
      value: country.unemployment ? `${oneDecimal(country.unemployment.value)}%` : "unavailable",
      isDemo: country.unemployment?.is_demo,
      source: country.unemployment?.source_label,
    },
  ];

  return (
    <aside className="rounded-2xl border border-line/75 bg-surface/80 p-5" aria-label={`${country.name} country detail`}>
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-[24px] leading-none" aria-hidden="true">
              {country.flag}
            </span>
            <h2 className="truncate font-display text-[1.55rem] leading-none tracking-[-0.015em] text-ink">{country.name}</h2>
          </div>
          <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
            <span>{country.region}</span>
            {session && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1">
                  <span className={cn("h-1.5 w-1.5 rounded-full", open ? "bg-up" : "bg-muted")} />
                  {session.city} {open ? "open" : "closed"}
                  {session.local_time ? ` · ${session.local_time} local` : ""}
                </span>
              </>
            )}
          </p>
        </div>
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium",
            open ? "border-up/35 bg-up/10 text-up" : "border-line bg-surface-2/50 text-muted",
          )}
          title={session ? `${session.name} · ${session.open_local}–${session.close_local} ${session.timezone}` : "No exchange session mapped"}
        >
          {open ? "Session open" : "Session closed"}
        </span>
      </div>

      {/* The metric currently shown on the globe */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line/70 bg-surface-2/40 px-3 py-2">
        <span className="text-[11px] text-muted">
          Globe metric · <span className="text-ink">{def.short}</span>
        </span>
        <span className="flex items-center gap-2">
          <span
            className={cn(
              "num text-[14px] font-medium",
              val === null ? "text-muted" : def.kind === "diverging" ? (val > 0 ? "up" : val < 0 ? "down" : "text-muted") : "text-ink",
            )}
          >
            {formatIndicator(country, indicator, val)}
          </span>
          {src && <Provenance isDemo={src.isDemo} label={src.label} />}
        </span>
      </div>

      {/* Index quote */}
      {idx ? (
        <div className="mt-4 border-t border-line/70 pt-4">
          <div className="flex items-center justify-between gap-2">
            <p className="kicker truncate">
              {idx.symbol} · {idx.name}
            </p>
            <DataBadge isDemo={idx.is_demo} freshnessLabel={idx.freshness_label || undefined} sourceLabel={idx.source_label || undefined} />
          </div>
          <div className="mt-2 flex items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="num font-display text-[1.75rem] leading-none tracking-[-0.01em] text-ink">
                {idx.price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted">
                <Delta value={idx.change_pct} className="font-medium" />
                <span>
                  1W <Delta value={idx.returns?.["1w"]} />
                </span>
                <span>
                  1M <Delta value={idx.returns?.["1m"]} />
                </span>
              </div>
            </div>
            <AreaSpark
              data={idx.sparkline}
              width={112}
              height={42}
              tone={idx.change_pct != null && idx.change_pct >= 0 ? "up" : "down"}
              showDot
            />
          </div>
        </div>
      ) : (
        <p className="mt-4 border-t border-line/70 pt-4 text-[12px] text-muted">Headline index quote is unavailable in the current data layer.</p>
      )}

      {/* Macro + FX grid */}
      <dl className="mt-4 grid grid-cols-2 gap-x-4 border-t border-line/70">
        {metrics.map((m) => (
          <div key={m.label} className="border-b border-line/60 py-2.5">
            <dt className="text-[10px] font-medium uppercase tracking-[0.12em] text-muted">{m.label}</dt>
            <dd className={cn("num mt-0.5 text-[14px] font-medium", m.tone === "up" ? "up" : m.tone === "down" ? "down" : m.value === "unavailable" ? "text-[12px] font-normal text-muted" : "text-ink")}>
              {m.value}
              <DemoDot show={m.isDemo && m.value !== "unavailable"} label={m.source || undefined} />
            </dd>
          </div>
        ))}
      </dl>

      {/* Rule-based country brief */}
      <div className="mt-4 border-t border-line/70 pt-4">
        <div className="flex items-center justify-between gap-2">
          <p className="kicker">Country brief</p>
          <StanceChip stance={a.stance} />
        </div>
        <p className="mt-2 text-[12.5px] leading-relaxed text-ink/90">{a.summary}</p>
        {a.key_points.length > 0 && (
          <ul className="mt-2.5 space-y-1.5">
            {a.key_points.map((p, i) => (
              <li key={i} className="flex gap-2 text-[11.5px] leading-relaxed text-muted">
                <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                <span>{p}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted">Risks to watch</p>
        <ul className="mt-1.5 space-y-1.5">
          {a.risks.map((r, i) => (
            <li key={i} className="flex gap-2 text-[11.5px] leading-relaxed text-muted">
              <span className="mt-[6px] h-1.5 w-1.5 shrink-0 rounded-full bg-warn" aria-hidden="true" />
              <span>{r}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 border-t border-line/60 pt-2.5 text-[10.5px] leading-relaxed text-muted">
          {a.generated_by}. Deterministic synthesis of the values shown above — not investment advice.
          {a.inputs_include_demo ? " Inputs include simulated demo data." : ""}
        </p>
      </div>

      {/* Country events */}
      <div className="mt-4 border-t border-line/70 pt-4">
        <div className="flex items-center justify-between gap-2">
          <p className="kicker">Releases · next 7 days</p>
          <span className="num text-[10.5px] text-muted">{events.length}</span>
        </div>
        {events.length === 0 ? (
          <p className="mt-2 text-[11.5px] text-muted">No releases for {country.name} are mapped in the next 7 days.</p>
        ) : (
          <ul className="mt-1">
            {events.slice(0, 4).map((e) => (
              <li key={e.id} className="flex items-start gap-2.5 border-b border-line/50 py-2 last:border-b-0">
                <span className={cn("mt-[6px] h-1.5 w-1.5 shrink-0 rounded-full", importanceClass(e.importance))} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="text-[12px] font-medium leading-snug text-ink">
                    {e.title}
                    {e.is_demo && <DemoDot show />}
                  </p>
                  <p className="mt-0.5 text-[10.5px] text-muted">
                    {e.date ? fmtDate(e.date, { withTime: false }) : "Time TBD"}
                    {e.importance ? ` · ${e.importance} importance` : ""}
                    {e.forecast != null ? ` · forecast ${e.forecast}${e.unit || ""}` : ""}
                    {e.actual != null ? ` · actual ${e.actual}${e.unit || ""}` : ""}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Actions */}
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line/70 pt-4">
        <button type="button" className="btn btn-sm btn-primary" onClick={() => onAskAi(`What do you think about ${country.name}'s economy right now?`)}>
          <Sparkles size={13} /> Ask AI about {country.name}
        </button>
        <button
          type="button"
          className={cn("btn btn-sm", inCompare ? "border-accent/50 text-accent" : "")}
          aria-pressed={inCompare}
          disabled={compareFull}
          title={compareFull ? "Compare up to four countries. Remove one first." : inCompare ? "Remove from comparison" : "Add to comparison"}
          onClick={() => onToggleCompare(country.code)}
        >
          {inCompare ? <Check size={13} /> : <Plus size={13} />}
          {inCompare ? "In comparison" : compareFull ? "Compare full (4)" : "Add to compare"}
        </button>
        <a href="/map" className="btn btn-sm btn-ghost">
          <MapPin size={13} /> Open 2D map
        </a>
      </div>
    </aside>
  );
}

/** Shown when no country is selected (Reset view) — concise hint + top movers. */
export function CountryHint({ countries, onSelect }: { countries: WorldCountry[]; onSelect: (code: string) => void }) {
  const movers = [...countries]
    .filter((c) => c.index && c.index.change_pct != null)
    .sort((a, b) => Math.abs(b.index!.change_pct ?? 0) - Math.abs(a.index!.change_pct ?? 0))
    .slice(0, 5);
  return (
    <aside className="rounded-2xl border border-line/75 bg-surface/80 p-5" aria-label="Select a country">
      <p className="kicker">Country detail</p>
      <h2 className="mt-1.5 font-display text-[1.35rem] leading-tight text-ink">Select a country on the globe</h2>
      <p className="mt-2 text-[12.5px] leading-relaxed text-muted">
        Click a marker on the globe or a row in the data table to inspect its index, currency, rates, macro picture and upcoming releases.
      </p>
      <p className="kicker mt-4 border-t border-line/70 pt-4">Largest index moves today</p>
      <ul className="mt-1.5">
        {movers.map((c) => (
          <li key={c.code} className="border-b border-line/50 last:border-b-0">
            <button type="button" onClick={() => onSelect(c.code)} className="flex w-full items-center gap-2 py-2 text-left transition-colors hover:text-accent">
              <span className="text-[16px] leading-none" aria-hidden="true">
                {c.flag}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-medium text-ink">{c.name}</span>
                <span className="block truncate text-[10.5px] text-muted">{c.index?.symbol} · {c.index?.name}</span>
              </span>
              <Delta value={c.index?.change_pct} className="text-[12px] font-medium" />
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );
}

/* ── Radar chart (normalised with fixed, documented scales) ──────────────── */

function RadarChart({ countries }: { countries: WorldCountry[] }) {
  const cx = 160;
  const cy = 150;
  const R = 94;
  const n = RADAR_AXES.length;
  const angle = (i: number) => (Math.PI * 2 * i) / n - Math.PI / 2;
  const pt = (i: number, r: number): [number, number] => [cx + Math.cos(angle(i)) * r, cy + Math.sin(angle(i)) * r];
  const polygon = (r: number) => RADAR_AXES.map((_, i) => pt(i, r).map((v) => v.toFixed(1)).join(",")).join(" ");

  return (
    <div>
      <svg viewBox="0 0 320 300" className="mx-auto block w-full max-w-[330px]" role="img" aria-label={`Radar chart comparing ${countries.map((c) => c.name).join(", ")} on six normalised metrics`}>
        {[0.25, 0.5, 0.75, 1].map((r) => (
          <polygon key={r} points={polygon(R * r)} fill="none" stroke="rgb(var(--line))" strokeWidth={0.7} opacity={0.75} />
        ))}
        {RADAR_AXES.map((ax, i) => {
          const [x, y] = pt(i, R);
          const [lx, ly] = pt(i, R + 20);
          const cos = Math.cos(angle(i));
          const anchor = Math.abs(cos) < 0.25 ? "middle" : cos > 0 ? "start" : "end";
          return (
            <g key={ax.id}>
              <line x1={cx} y1={cy} x2={x} y2={y} stroke="rgb(var(--line))" strokeWidth={0.7} opacity={0.75} />
              <text x={lx} y={ly + 3} textAnchor={anchor} fontSize={9.5} fill="rgb(var(--muted))">
                {ax.label}
              </text>
            </g>
          );
        })}
        {countries.map((c, ci) => {
          const color = COMPARE_COLORS[ci % COMPARE_COLORS.length];
          const vals = RADAR_AXES.map((ax) => radarValue(c, ax));
          const pts = vals.map((v, i) => pt(i, R * (v ?? 0)));
          return (
            <g key={c.code}>
              <polygon points={pts.map((p) => p.map((v) => v.toFixed(1)).join(",")).join(" ")} fill={color} fillOpacity={0.14} stroke={color} strokeWidth={1.6} strokeLinejoin="round" />
              {vals.map((v, i) =>
                v === null ? null : <circle key={i} cx={pts[i][0]} cy={pts[i][1]} r={2.2} fill={color} />,
              )}
            </g>
          );
        })}
      </svg>
      <ul className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-muted">
        {countries.map((c, ci) => (
          <li key={c.code} className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ background: COMPARE_COLORS[ci % COMPARE_COLORS.length] }} aria-hidden="true" />
            {c.name}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[10.5px] leading-relaxed text-muted">
        Normalised on fixed scales and clamped to 0–100%: 1D performance ±2%, FX vs USD ±1%, 10Y yield 0–6%, inflation 0–8%, GDP growth −2% to 8%,
        unemployment 2–12%. A missing value plots at the centre and is marked “unavailable” in the table.
      </p>
    </div>
  );
}

/* ── Compare section ─────────────────────────────────────────────────────── */

export function CompareSection({
  compareCodes,
  countriesByCode,
  data,
  loading,
  error,
  onRetry,
  onRemove,
  onQuickCompare,
}: {
  compareCodes: string[];
  countriesByCode: Record<string, WorldCountry>;
  data: WorldCompare | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onRemove: (code: string) => void;
  onQuickCompare: (codes: string[]) => void;
}) {
  const rows = data?.countries ?? [];
  const quick: { label: string; codes: string[] }[] = [
    { label: "US vs China", codes: ["US", "CN"] },
    { label: "US vs Japan", codes: ["US", "JP"] },
    { label: "Germany vs France", codes: ["DE", "FR"] },
    { label: "US vs UK", codes: ["US", "GB"] },
  ];
  const canCompare = compareCodes.length >= 2;

  return (
    <section id="compare" className="ed-section">
      <SectionHead
        index="02"
        kicker="Country comparison"
        title="Side by side"
        description="Compare two to four countries across markets, currencies, rates and macro. Every value keeps its live or demo label; unavailable values are never estimated here."
      />
      <div className="flex flex-wrap items-center gap-2">
        {compareCodes.map((code) => {
          const c = countriesByCode[code];
          return (
            <span key={code} className="inline-flex items-center gap-1.5 rounded-full border border-line/80 bg-surface/70 py-1 pl-2.5 pr-1.5 text-[12px] text-ink">
              <span aria-hidden="true">{c?.flag}</span>
              {c?.name || code}
              <button
                type="button"
                onClick={() => onRemove(code)}
                className="grid h-5 w-5 place-items-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-ink"
                aria-label={`Remove ${c?.name || code} from comparison`}
              >
                <X size={12} />
              </button>
            </span>
          );
        })}
        {compareCodes.length === 0 && (
          <div className="w-full rounded-2xl border border-dashed border-line px-4 py-6 text-center">
            <p className="font-display text-[1.15rem] text-ink">No countries selected</p>
            <p className="mx-auto mt-1.5 max-w-lg text-[12.5px] leading-relaxed text-muted">
              Use <span className="text-ink">Add to compare</span> in the country panel while exploring the globe, or start with a quick comparison.
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {quick.map((q) => (
                <button key={q.label} type="button" className="btn btn-sm" onClick={() => onQuickCompare(q.codes)}>
                  <Plus size={12} /> {q.label}
                </button>
              ))}
            </div>
          </div>
        )}
        {compareCodes.length === 1 && (
          <p className="text-[12px] text-muted">Add one more country to compare (maximum four).</p>
        )}
      </div>

      {canCompare && loading && !data && (
        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="skeleton h-64 rounded-2xl" />
          <div className="skeleton h-64 rounded-2xl" />
        </div>
      )}
      {canCompare && error && !data && (
        <div className="mt-4">
          <ErrorState message={`Comparison unavailable: ${error}`} onRetry={onRetry} />
        </div>
      )}
      {canCompare && rows.length >= 2 && (
        <div className="mt-4 grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0 overflow-hidden rounded-2xl border border-line/75 bg-surface/70">
            <div className="overflow-x-auto">
              <table className="ed-table min-w-[560px]">
                <caption className="px-4 pt-3 text-left text-[11px] font-normal text-muted">
                  Country comparison · {data?.data_status?.label || "labels per cell"} · amber dots mark simulated demo values.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Metric</th>
                    {rows.map((c) => (
                      <th key={c.code} scope="col" className="r">
                        <span aria-hidden="true">{c.flag}</span> {c.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {COMPARE_ROWS.map((row) => (
                    <tr key={row.label}>
                      <th scope="row" className="!text-left !text-[11px] !font-medium !normal-case !tracking-normal text-muted">
                        {row.label}
                      </th>
                      {rows.map((c) => {
                        const cell = row.render(c);
                        return (
                          <td key={c.code} className="r">
                            <span
                              className={cn(
                                "num",
                                cell.tone === "up" ? "up" : cell.tone === "down" ? "down" : cell.text === "unavailable" ? "text-[11px] text-muted" : "text-ink",
                              )}
                            >
                              {cell.text}
                            </span>
                            <DemoDot show={cell.demo && cell.text !== "unavailable"} />
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="min-w-0 rounded-2xl border border-line/75 bg-surface/70 p-4">
            <p className="kicker mb-2">Normalised profile</p>
            <RadarChart countries={rows} />
          </div>
        </div>
      )}
    </section>
  );
}

/* ── Global events ───────────────────────────────────────────────────────── */

export function EventsSection({ events, onSelectCountry }: { events: WorldEvent[]; onSelectCountry: (code: string) => void }) {
  return (
    <section id="events" className="ed-section">
      <SectionHead
        index="03"
        kicker="Global events"
        title="What is coming up"
        description="Economic releases mapped to the issuing country for the next seven days. Select an event to open its country."
      />
      {events.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-line px-4 py-6 text-center text-[12.5px] text-muted">
          No economic releases are mapped to these countries in the next seven days.
        </p>
      ) : (
        <div className="grid gap-x-8 md:grid-cols-2">
          {events.map((e) => (
            <button
              key={e.id}
              type="button"
              onClick={() => onSelectCountry(e.country_code)}
              className="group flex w-full items-start gap-3 border-b border-line/60 py-2.5 text-left transition-colors hover:bg-surface-2/30"
            >
              <span className="num w-[62px] shrink-0 pt-0.5 text-[11px] text-muted">{e.date ? fmtDate(e.date, { withTime: false }) : "TBD"}</span>
              <span className={cn("mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full", importanceClass(e.importance))} aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block text-[12.5px] font-medium leading-snug text-ink transition-colors group-hover:text-accent">{e.title}</span>
                <span className="mt-0.5 block text-[11px] text-muted">
                  {e.country_code} · {e.country} · {e.category || "Release"}
                  {e.importance ? ` · ${e.importance} importance` : ""}
                  {e.forecast != null ? ` · forecast ${e.forecast}${e.unit || ""}` : ""}
                  {e.actual != null ? ` · actual ${e.actual}${e.unit || ""}` : ""}
                  {e.previous != null ? ` · previous ${e.previous}${e.unit || ""}` : ""}
                </span>
              </span>
              {e.is_demo && (
                <span className="shrink-0 rounded-full border border-warn/30 bg-warn/10 px-1.5 py-0.5 text-[10px] font-medium text-warn">Demo</span>
              )}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

/* ── Accessible world data table ─────────────────────────────────────────── */

export function WorldTableSection({
  countries,
  dataStatus,
  asOf,
  selectedCode,
  regionLabel,
  onSelect,
}: {
  countries: WorldCountry[];
  dataStatus: DataStatusLite;
  asOf: string;
  selectedCode: string | null;
  regionLabel: string;
  onSelect: (code: string) => void;
}) {
  return (
    <section id="world-data" className="ed-section">
      <SectionHead
        index="04"
        kicker="World data"
        title="All countries, one table"
        description={`${dataStatus.label}. Every metric in this table is the same data that drives the globe. “unavailable” means the data layer has no value for that field.`}
      />
      <div className="overflow-hidden rounded-2xl border border-line/75 bg-surface/70">
        <div className="overflow-x-auto">
          <table className="ed-table min-w-[1060px]">
            <caption className="px-4 pt-3 text-left text-[11px] text-muted">
              World Monitor data · {dataStatus.label} · as of {fmtDate(asOf, { withTime: true })} · filter: {regionLabel}. Simulated values are marked demo.
            </caption>
            <thead>
              <tr>
                <th scope="col">Country</th>
                <th scope="col">Index</th>
                <th scope="col" className="r">Last</th>
                <th scope="col" className="r">1D</th>
                <th scope="col" className="r">1W</th>
                <th scope="col" className="r">FX vs USD</th>
                <th scope="col" className="r">10Y</th>
                <th scope="col" className="r">Policy</th>
                <th scope="col" className="r">Inflation</th>
                <th scope="col" className="r">GDP</th>
                <th scope="col" className="r">Unemp.</th>
                <th scope="col" className="r">Vol (30d)</th>
                <th scope="col">Data</th>
              </tr>
            </thead>
            <tbody>
              {countries.map((c) => {
                const i = c.index;
                const active = c.code === selectedCode;
                const na = <span className="text-[10.5px] font-normal text-muted">unavailable</span>;
                const num = (v: number | null | undefined, digits: number) =>
                  v === null || v === undefined || !Number.isFinite(v) ? na : <span className="num">{v.toFixed(digits)}%</span>;
                const chg = (v: number | null | undefined) =>
                  v === null || v === undefined || !Number.isFinite(v) ? (
                    na
                  ) : (
                    <span className={cn("num", v > 0 ? "up" : v < 0 ? "down" : "text-muted")}>
                      {v > 0 ? "+" : ""}
                      {v.toFixed(2)}%
                    </span>
                  );
                const allDemo = [i?.is_demo, c.currency?.is_demo, c.bond_10y?.is_demo, c.inflation?.is_demo, c.policy_rate?.is_demo, c.gdp_growth?.is_demo, c.unemployment?.is_demo].some(Boolean);
                const allLive = [i, c.currency, c.bond_10y, c.inflation, c.policy_rate, c.gdp_growth, c.unemployment].filter(Boolean).every((m) => !(m as { is_demo?: boolean }).is_demo);
                return (
                  <tr
                    key={c.code}
                    onClick={() => onSelect(c.code)}
                    className={cn("cursor-pointer transition-colors hover:bg-surface-2/40", active && "bg-surface-2/60")}
                  >
                    <td>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelect(c.code);
                        }}
                        className="flex items-center gap-2 text-left font-medium text-ink hover:text-accent"
                        aria-label={`Select ${c.name}`}
                      >
                        <span className="text-[15px] leading-none" aria-hidden="true">
                          {c.flag}
                        </span>
                        <span>
                          {c.name}
                          <span className="block text-[10.5px] font-normal text-muted">{c.region}</span>
                        </span>
                      </button>
                    </td>
                    <td>
                      <span className="font-mono text-[11px] font-semibold text-ink">{i?.symbol || "—"}</span>
                      {i?.is_demo && <DemoDot show label="Headline index: simulated demo data" />}
                    </td>
                    <td className="r">
                      {i ? (
                        <span className="num">{i.price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                      ) : (
                        na
                      )}
                    </td>
                    <td className="r">{chg(i?.change_pct)}</td>
                    <td className="r">{chg(i?.returns?.["1w"])}</td>
                    <td className="r">{c.code === "US" ? <span className="text-muted">Base</span> : chg(c.currency?.change_pct)}</td>
                    <td className="r">{num(c.bond_10y?.value, 2)}</td>
                    <td className="r">{num(c.policy_rate?.value, 2)}</td>
                    <td className="r">{num(c.inflation?.value, 2)}</td>
                    <td className="r">{num(c.gdp_growth?.value, 2)}</td>
                    <td className="r">{num(c.unemployment?.value, 2)}</td>
                    <td className="r">{num(i?.volatility_pct, 1)}</td>
                    <td>
                      <span className="whitespace-nowrap text-[10.5px] text-muted">
                        {allLive ? "Live / delayed" : allDemo ? "Demo data" : "Mixed · demo dots"}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

/* ── Methodology ─────────────────────────────────────────────────────────── */

export function MethodologySection({
  methodology,
  note,
  dataStatus,
  eventsError,
}: {
  methodology: string[];
  note: string;
  dataStatus: DataStatusLite;
  eventsError?: string | null;
}) {
  return (
    <section id="methodology" className="ed-section">
      <SectionHead index="05" kicker="Methodology" title="How to read this view" description="What is real, what is demo, and what the flow arcs do and do not measure." />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <ul className="space-y-2.5">
          {methodology.map((m, i) => (
            <li key={i} className="flex gap-3 border-b border-line/60 pb-2.5 text-[12.5px] leading-relaxed text-muted last:border-b-0">
              <span className="num mt-0.5 text-[10.5px] text-accent">{String(i + 1).padStart(2, "0")}</span>
              <span>{m}</span>
            </li>
          ))}
          <li className="text-[11.5px] leading-relaxed text-muted">{note}</li>
          {eventsError && <li className="text-[11.5px] text-warn">Economic calendar unavailable right now: {eventsError}</li>}
        </ul>
        <div className="h-fit rounded-2xl border border-line/75 bg-surface/70 p-4">
          <p className="kicker">Data provenance</p>
          <p className="num mt-2 font-display text-[1.5rem] leading-none text-ink">
            {dataStatus.live}
            <span className="ml-1 text-[12px] font-normal text-muted">live / delayed</span>
          </p>
          <p className="num mt-1 font-display text-[1.5rem] leading-none text-ink">
            {dataStatus.demo}
            <span className="ml-1 text-[12px] font-normal text-muted">simulated demo</span>
          </p>
          <p className="mt-3 border-t border-line/60 pt-3 text-[11px] leading-relaxed text-muted">
            Totals count the index, FX, yield and macro fields that drive the globe. Demo values carry an amber dot wherever they appear.
          </p>
        </div>
      </div>
    </section>
  );
}

/* ── In-stage table view (replaces the canvas when Table view is on) ─────── */

export function StageTable({
  countries,
  indicator,
  selectedCode,
  onSelect,
}: {
  countries: WorldCountry[];
  indicator: IndicatorId;
  selectedCode: string | null;
  onSelect: (code: string) => void;
}) {
  const def = indicatorDef(indicator);
  return (
    <div className="h-full overflow-auto p-3 sm:p-4" style={{ scrollbarWidth: "thin" }}>
      <table className="w-full min-w-[460px] border-collapse text-left">
        <caption className="pb-2 text-left text-[10.5px] uppercase tracking-[0.16em] text-[#8ea3b8]">
          {def.label} · click a row to select
        </caption>
        <thead>
          <tr className="text-[10px] uppercase tracking-[0.14em] text-[#8397ad]">
            <th scope="col" className="border-b border-white/10 py-1.5 pr-2 font-medium">Country</th>
            <th scope="col" className="border-b border-white/10 px-2 py-1.5 text-right font-medium">{def.short}</th>
            <th scope="col" className="border-b border-white/10 px-2 py-1.5 text-right font-medium">Index 1D</th>
            <th scope="col" className="border-b border-white/10 py-1.5 pl-2 text-right font-medium">Session</th>
          </tr>
        </thead>
        <tbody>
          {countries.map((c) => {
            const v = indicatorValue(c, indicator);
            const src = indicatorSource(c, indicator);
            const active = c.code === selectedCode;
            const idxChg = c.index?.change_pct ?? null;
            const open = c.session?.status === "open";
            return (
              <tr
                key={c.code}
                onClick={() => onSelect(c.code)}
                className={cn("cursor-pointer border-b border-white/[0.06] text-[12px] text-[#e6eef5] transition-colors hover:bg-white/[0.05]", active && "bg-white/[0.07]")}
              >
                <td className="py-2 pr-2">
                  <button type="button" onClick={() => onSelect(c.code)} className="flex items-center gap-2 text-left font-medium text-[#f1f6fa] hover:text-[#c6f75a]">
                    <span aria-hidden="true">{c.flag}</span>
                    {c.name}
                    {src?.isDemo && <span className="h-1.5 w-1.5 rounded-full bg-[#ffb066]" title="Simulated demo data" aria-label="Simulated demo data" />}
                  </button>
                </td>
                <td className="num px-2 py-2 text-right" style={{ color: v === null ? "#8397ad" : def.kind === "diverging" ? (v > 0 ? "#8ea9ff" : v < 0 ? "#f6607c" : "#c3d0dc") : "#e9c58f" }}>
                  {formatIndicator(c, indicator, v)}
                </td>
                <td className={cn("num px-2 py-2 text-right", idxChg === null ? "text-[#8397ad]" : idxChg > 0 ? "text-[#8ea9ff]" : idxChg < 0 ? "text-[#f6607c]" : "text-[#c3d0dc]")}>
                  {idxChg === null ? "unavailable" : formatPct(idxChg)}
                </td>
                <td className="py-2 pl-2 text-right text-[11px]">
                  <span className={cn("inline-flex items-center gap-1.5", open ? "text-[#e9c58f]" : "text-[#8397ad]")}>
                    <span className={cn("h-1.5 w-1.5 rounded-full", open ? "bg-[#ffb066]" : "bg-[#54657a]")} />
                    {open ? "Open" : "Closed"}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-3 text-[10.5px] leading-relaxed text-[#8397ad]">
        Table view shows the same data as the globe. The full metric table is in section 04 below.
      </p>
    </div>
  );
}

/** Small reusable text link to the data table (used in WebGL fallback). */
export function JumpToData({ onJump }: { onJump: () => void }) {
  return (
    <button type="button" onClick={onJump} className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.05] px-3 py-1.5 text-[12px] font-medium text-[#dfe8ee] transition-colors hover:border-white/30 hover:bg-white/[0.1]">
      Open the data table <ArrowUpRight size={13} />
    </button>
  );
}
