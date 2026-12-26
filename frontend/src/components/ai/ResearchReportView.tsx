"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity, AlertTriangle, ArrowLeft, BookOpen, ChevronDown, ChevronUp, Clock, Database, Download, ExternalLink, FileJson, FileSpreadsheet, FileText,
  Info, Lightbulb, ListChecks, Scale, ShieldAlert, Trash2,
} from "lucide-react";
import { downloadFile } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useToast } from "@/lib/toast";
import { Sparkline } from "@/components/charts";
import { Badge, ConfidenceBadge, DataBadge, PriceChange, StanceBadge } from "@/components/ui";
import { EditorialCard, MastButton, Masthead, SectionHead } from "@/components/editorial";
import { cn, fmtDate, fmtPrice } from "@/lib/format";
import type { AgentOutput, Citation, ResearchReport, ResearchSummary } from "@/lib/types";

/* ── Export menu ───────────────────────────────────────────────────── */
type ExportFormat = "pdf" | "md" | "csv" | "json";

const EXPORTS: { fmt: ExportFormat; label: string; hint: string; icon: typeof FileText }[] = [
  { fmt: "pdf", label: "PDF report", hint: "Editorial layout, print ready", icon: FileText },
  { fmt: "md", label: "Markdown", hint: "Plain text brief", icon: BookOpen },
  { fmt: "csv", label: "CSV data", hint: "Facts, calculations, sources", icon: FileSpreadsheet },
  { fmt: "json", label: "JSON", hint: "Complete structured report", icon: FileJson },
];

function ExportMenu({ reportId }: { reportId: number }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const run = async (fmt: ExportFormat) => {
    setBusy(fmt);
    try {
      await downloadFile(`/api/ai/research/${reportId}/export?format=${fmt}`, `avel-research-${reportId}.${fmt}`);
      toast.success(`Export downloaded (${fmt.toUpperCase()}).`);
      setOpen(false);
    } catch (err: any) {
      toast.error(err?.message || "Export failed. Try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="relative" ref={ref}>
      <button type="button" className="btn" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open}>
        <Download size={14} /> Export <ChevronDown size={13} className="text-muted" />
      </button>
      {open && (
        <div className="glass absolute right-0 top-[calc(100%+6px)] z-40 w-64 rounded-xl p-1.5 shadow-glass" role="menu">
          {EXPORTS.map((ex) => {
            const Icon = ex.icon;
            return (
              <button
                key={ex.fmt}
                type="button"
                role="menuitem"
                disabled={busy !== null}
                onClick={() => void run(ex.fmt)}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-surface-2/70 disabled:opacity-50"
              >
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md border border-line text-muted">
                  {busy === ex.fmt ? <span className="h-3 w-3 animate-spin rounded-full border border-accent border-t-transparent" /> : <Icon size={14} />}
                </span>
                <span className="min-w-0">
                  <span className="block text-[12.5px] font-medium leading-tight text-ink">{ex.label}</span>
                  <span className="block truncate text-[11px] text-muted">{ex.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ── Small building blocks ─────────────────────────────────────────── */
function BlockLabel({ children, tone = "muted" }: { children: React.ReactNode; tone?: "muted" | "accent" | "warn" }) {
  return (
    <p className={cn("mb-2 flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.16em]", tone === "accent" ? "text-accent" : tone === "warn" ? "text-warn" : "text-muted")}>
      {children}
    </p>
  );
}

function BulletList({ items, className = "" }: { items: string[]; className?: string }) {
  if (!items || items.length === 0) return <p className="text-[12.5px] text-muted">None recorded.</p>;
  return (
    <ul className={cn("space-y-1.5", className)}>
      {items.map((item, i) => (
        <li key={i} className="flex gap-2 text-[13px] leading-relaxed text-ink/85">
          <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-muted/70" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

/* ── Asset snapshot ────────────────────────────────────────────────── */
function AssetSnapshot({ rows }: { rows: any[] }) {
  if (!rows || rows.length === 0) return null;
  return (
    <section aria-label="Asset snapshot">
      <BlockLabel>Asset snapshot · prices at the time of the run</BlockLabel>
      <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
        {rows.map((q) => (
          <Link key={q.symbol} href={`/terminal?symbol=${encodeURIComponent(q.symbol)}`} className="card-quiet group flex items-center justify-between gap-3 px-3.5 py-3 transition-colors hover:border-accent/40">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="num text-[13px] font-semibold text-ink">{q.symbol}</span>
                <DataBadge isDemo={Boolean(q.is_demo)} freshnessLabel={q.freshness_label} sourceLabel={q.source_label} />
              </div>
              <p className="mt-0.5 truncate text-[11.5px] text-muted">{q.name}</p>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="num text-[15px] font-medium text-ink">{fmtPrice(q.price, q.unit, q.asset_class)}</span>
                <PriceChange value={q.change_pct} className="text-[12px]" />
              </div>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-1.5">
              <Sparkline data={q.sparkline} width={74} height={24} />
              <span className="max-w-[120px] truncate text-[10px] text-muted">{q.source_label || q.source}</span>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}

/* ── Specialist agent card ─────────────────────────────────────────── */
function AgentCard({ agent, index }: { agent: AgentOutput; index: number }) {
  const [open, setOpen] = useState(true);
  const facts = agent.facts || [];
  const calcs = agent.calculations || [];
  const hasError = Boolean(agent.error);

  return (
    <article className="card overflow-hidden">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-start gap-3 px-5 py-4 text-left transition-colors hover:bg-surface-2/30">
        <span className="num mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full border border-line bg-surface-2 text-[10.5px] text-muted">{String(index + 1).padStart(2, "0")}</span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-display text-[1.2rem] leading-tight text-ink">{agent.name}</span>
            <StanceBadge stance={agent.stance} />
            {agent.used_demo_data && <Badge tone="demo">Uses demo data</Badge>}
            {hasError && <Badge tone="down">Incomplete</Badge>}
          </span>
          <span className="mt-0.5 block text-[12px] text-muted">{agent.role}</span>
          <span className="mt-2 block text-[14.5px] font-medium leading-snug text-ink">{agent.headline}</span>
          <span className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
            <span>{facts.length} fact{facts.length === 1 ? "" : "s"}</span>
            <span>{calcs.length} calculation{calcs.length === 1 ? "" : "s"}</span>
            <span>{agent.data_points ?? 0} data points</span>
          </span>
        </span>
        <span className="mt-1 shrink-0 text-muted">{open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</span>
      </button>

      {open && (
        <div className="space-y-5 border-t border-line/70 px-5 py-4">
          {hasError && (
            <p className="flex items-start gap-2 rounded-lg border border-down/30 bg-down/[0.06] px-3 py-2 text-[12.5px] leading-relaxed text-down">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" /> This agent could not finish: {agent.error}
            </p>
          )}

          {facts.length > 0 && (
            <div>
              <BlockLabel>Facts · observed values with source and timestamp</BlockLabel>
              <div className="overflow-x-auto rounded-lg border border-line">
                <table className="ed-table">
                  <thead>
                    <tr>
                      <th className="w-[27%]">Fact</th>
                      <th>Value</th>
                      <th className="w-[27%]">Source</th>
                      <th className="w-[15%]">As of</th>
                    </tr>
                  </thead>
                  <tbody>
                    {facts.map((f, i) => (
                      <tr key={i}>
                        <td className="text-[12.5px] text-muted">{f.label}</td>
                        <td className="text-[13px] font-medium text-ink">{f.value}</td>
                        <td className="text-[12px] text-muted">
                          <span className="block">{f.source}</span>
                          {f.is_demo && <DataBadge isDemo freshnessLabel="Demo" className="mt-1" />}
                        </td>
                        <td className="num whitespace-nowrap text-[11px] text-muted">{f.as_of ? fmtDate(f.as_of, { withTime: true }) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {calcs.length > 0 && (
            <div>
              <BlockLabel>Calculations · deterministic arithmetic over the facts</BlockLabel>
              <div className="divide-y divide-line/60 rounded-lg border border-line">
                {calcs.map((c, i) => (
                  <div key={i} className="flex flex-col gap-1 px-3 py-2.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                    <div className="min-w-0">
                      <p className="text-[12.5px] text-muted">{c.label}</p>
                      <p className="mt-0.5 text-[11.5px] leading-snug text-muted/85">{c.method}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="num text-[13.5px] font-medium text-ink">{c.value}</span>
                      {c.is_demo && <Badge tone="demo">Demo</Badge>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {(agent.interpretations || []).length > 0 && (
            <div className="rounded-lg border border-accent/20 bg-accent/[0.045] px-3.5 py-3">
              <BlockLabel tone="accent"><Lightbulb size={12} /> Interpretation · reading of the evidence, not a fact</BlockLabel>
              <BulletList items={agent.interpretations} />
            </div>
          )}

          {(agent.hypotheses || []).length > 0 && (
            <div>
              <BlockLabel><ListChecks size={12} /> Hypotheses to test</BlockLabel>
              <BulletList items={agent.hypotheses || []} />
            </div>
          )}

          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <BlockLabel tone="warn"><ShieldAlert size={12} /> Risks noted by this agent</BlockLabel>
              <BulletList items={agent.risks || []} />
            </div>
            <div>
              <BlockLabel><Info size={12} /> Limitations</BlockLabel>
              <BulletList items={agent.limitations || []} />
            </div>
          </div>

          {(agent.contradictions || []).length > 0 && (
            <div>
              <BlockLabel tone="warn"><Scale size={12} /> Source conflicts flagged</BlockLabel>
              <BulletList items={agent.contradictions || []} />
            </div>
          )}
        </div>
      )}
    </article>
  );
}

/* ── Citations ─────────────────────────────────────────────────────── */
function citationIcon(type: string) {
  switch (type) {
    case "news":
      return FileText;
    case "market_data":
      return Activity;
    case "economic_calendar":
      return Clock;
    case "fundamentals":
      return Database;
    default:
      return FileText;
  }
}

function Citations({ items }: { items: Citation[] }) {
  if (!items || items.length === 0) return <p className="text-[13px] text-muted">No sources were attached to this run.</p>;
  return (
    <ol className="divide-y divide-line/60 overflow-hidden rounded-xl border border-line bg-surface">
      {items.map((c) => {
        const Icon = citationIcon(c.type);
        const href = typeof c.url === "string" && /^https?:\/\//i.test(c.url) ? c.url : null;
        return (
          <li key={c.id} className="flex items-start gap-3 px-4 py-3">
            <span className="num mt-0.5 w-6 shrink-0 text-right text-[11px] text-muted">{c.id}.</span>
            <Icon size={14} className="mt-0.5 shrink-0 text-muted" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] font-medium leading-snug text-ink">{c.title}</span>
                {c.is_demo ? <DataBadge isDemo freshnessLabel="Demo" /> : <Badge tone="neutral">{c.type.replace(/_/g, " ")}</Badge>}
              </div>
              <p className="mt-0.5 text-[11.5px] text-muted">
                {c.source}
                {(c.published_at || c.as_of) && <> · {fmtDate(c.published_at || c.as_of, { withTime: true })}</>}
              </p>
            </div>
            {href && (
              <a href={href} target="_blank" rel="noopener noreferrer" className="btn btn-sm shrink-0" title="Open original source">
                Open <ExternalLink size={12} />
              </a>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/* ── Main report view ──────────────────────────────────────────────── */
export function ResearchReportView({ report, onNew, onDelete, deleting = false }: { report: ResearchReport; onNew: () => void; onDelete?: (id: number) => void; deleting?: boolean }) {
  const conf = report.confidence;
  const fresh = report.data_freshness;
  const scenarios = report.scenarios || { bullish: [], bearish: [], neutral: [] };
  const agents = report.agents || [];
  const contradictions = report.contradictions || [];
  const legend = report.evidence_legend || {};
  const warnings = report.warnings || [];
  const allDemo = fresh && !fresh.has_demo ? false : Boolean(fresh?.has_demo) && (fresh?.live_assets?.length || 0) === 0;

  /* Report-level stats (falls back to values computed from the sections) */
  const stats = (report.stats || {}) as { agents?: number; facts?: number; citations?: number; contradictions?: number };
  const durationMs = typeof report.duration_ms === "number" ? report.duration_ms : null;
  const agentCount = stats.agents ?? agents.length;
  const factCount = stats.facts ?? agents.reduce((n, a) => n + (a.facts?.length || 0), 0);
  const sourceCount = stats.citations ?? (report.citations?.length || 0);
  const contradictionCount = stats.contradictions ?? contradictions.length;

  /* Related research: other saved briefs that share at least one symbol */
  const relatedList = useApi<{ reports: ResearchSummary[] }>("/api/ai/research");
  const related = (relatedList.data?.reports || [])
    .filter((r) => r.id !== report.id && (r.symbols || []).some((s) => (report.symbols || []).includes(s)))
    .slice(0, 1);
  const followUpQuery = `Follow-up: ${(report.query || report.title || "the market").replace(/\s+/g, " ").trim()}`.slice(0, 220);
  const darkChip = "inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.05] px-2.5 py-1 text-[11px] text-[#dfe8ee]";
  const confDot = conf?.level === "high" ? "bg-[#b8f24a]" : conf?.level === "medium" ? "bg-[#ffd479]" : "bg-[#ff5c8f]";

  return (
    <div className="mx-auto max-w-[1180px]">
      {/* Action bar */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <button type="button" className="btn btn-sm" onClick={onNew}>
          <ArrowLeft size={13} /> All research
        </button>
        <div className="flex items-center gap-2">
          <ExportMenu reportId={report.id} />
          {onDelete && (
            <button type="button" className="btn btn-sm btn-danger" onClick={() => onDelete(report.id)} disabled={deleting}>
              <Trash2 size={13} /> {deleting ? "Deleting…" : "Delete"}
            </button>
          )}
        </div>
      </div>

      {/* Publication masthead */}
      <Masthead
        kicker={`Research · Avel AI Research Desk${report.depth ? ` · ${report.depth} depth` : ""} · #${report.id}`}
        meta={
          <>
            <span>Published {fmtDate(report.generated_at, { withTime: true })}</span>
            <span className="opacity-50">·</span>
            <span>{report.llm_used ? "Model-assisted synthesis" : "Rule-based synthesis"}</span>
          </>
        }
        title={report.title || "Research brief"}
        subtitle={<>“{report.query}”</>}
        actions={
          <>
            <MastButton primary href={`/research?q=${encodeURIComponent(followUpQuery)}`}>Ask a follow-up</MastButton>
            <MastButton onClick={onNew}>New brief</MastButton>
          </>
        }
      >
        <div className="mt-5 flex flex-wrap items-center gap-2">
          {conf?.level && (
            <span className={darkChip}>
              <span className={cn("h-1.5 w-1.5 rounded-full", confDot)} />
              <span className="capitalize">{conf.level} confidence</span>
              {typeof conf.score === "number" && <span className="num text-[#9fb0bd]">· {(conf.score * 100).toFixed(0)}/100</span>}
            </span>
          )}
          <span className={darkChip}>{fresh?.has_demo ? "Includes simulated demo data" : "Provider data only"}</span>
          <span className={darkChip}><span className="num">{agentCount}</span> agents</span>
          <span className={darkChip}><span className="num">{factCount}</span> facts</span>
          <span className={darkChip}><span className="num">{sourceCount}</span> sources</span>
          {contradictionCount > 0 && (
            <span className={darkChip}><span className="num">{contradictionCount}</span> contradiction{contradictionCount === 1 ? "" : "s"}</span>
          )}
          {durationMs != null && <span className={darkChip}><span className="num">{(durationMs / 1000).toFixed(1)} s</span></span>}
        </div>
        {(report.symbols || []).length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="ed-mast-faint mr-1 text-[10px] font-semibold uppercase tracking-[0.16em]">Symbols</span>
            {(report.symbols || []).map((s) => (
              <Link key={s} href={`/terminal?symbol=${encodeURIComponent(s)}`} className={cn(darkChip, "num hover:border-white/40")}>
                {s}
              </Link>
            ))}
          </div>
        )}
        {report.engine_note && (
          <p className="ed-mast-muted mt-4 flex max-w-3xl items-start gap-2 text-[12px] leading-relaxed">
            <Info size={13} className="mt-0.5 shrink-0" /> {report.engine_note}
          </p>
        )}
      </Masthead>

      <div className="space-y-9 pt-7">
        {/* Warnings and data caveats */}
        {warnings.length > 0 && (
          <div className="rounded-xl border border-warn/30 bg-warn/[0.06] px-4 py-3">
            <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-warn"><AlertTriangle size={13} /> Run warnings</p>
            <ul className="space-y-1">
              {warnings.map((w, i) => (
                <li key={i} className="text-[12.5px] leading-relaxed text-ink/85">{w}</li>
              ))}
            </ul>
          </div>
        )}
        {(fresh?.caveats || []).length > 0 && (
          <div className={cn("rounded-xl border px-4 py-3", allDemo || fresh?.has_demo ? "border-warn/25 bg-warn/[0.045]" : "border-line bg-surface/60")}>
            {(fresh?.caveats || []).map((c, i) => (
              <p key={i} className="flex items-start gap-2 text-[12.5px] leading-relaxed text-muted">
                <span className={cn("mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full", fresh?.has_demo ? "bg-warn" : "bg-muted")} /> {c}
              </p>
            ))}
          </div>
        )}

        <AssetSnapshot rows={report.asset_snapshot || []} />

        {/* Executive summary */}
        <section aria-label="Executive summary" className="max-w-[54rem]">
          <BlockLabel>Executive summary</BlockLabel>
          <div className="border-l-2 border-accent/60 pl-5 md:pl-6">
            <p className="font-display text-[1.25rem] leading-[1.55] text-ink md:text-[1.5rem]">{report.executive_summary}</p>
          </div>
        </section>

        {/* Scenarios */}
        <section aria-label="Scenarios">
          <div className="mb-1 flex items-end justify-between gap-3">
            <BlockLabel>Scenarios · conditional, not forecasts</BlockLabel>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {([
              { key: "bullish", label: "Bullish case", cls: "border-up/30 bg-up/[0.05]", dot: "bg-up", text: "text-up", items: scenarios.bullish || [] },
              { key: "neutral", label: "Neutral case", cls: "border-line bg-surface/70", dot: "bg-info", text: "text-info", items: scenarios.neutral || [] },
              { key: "bearish", label: "Bearish case", cls: "border-down/30 bg-down/[0.045]", dot: "bg-down", text: "text-down", items: scenarios.bearish || [] },
            ] as const).map((s) => (
              <div key={s.key} className={cn("rounded-xl border px-4 py-4", s.cls)}>
                <p className={cn("mb-2.5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.15em]", s.text)}>
                  <span className={cn("h-1.5 w-1.5 rounded-full", s.dot)} /> {s.label}
                </p>
                <BulletList items={s.items} />
              </div>
            ))}
          </div>
          {report.scenarios_note && <p className="mt-3 text-[12px] italic leading-relaxed text-muted">{report.scenarios_note}</p>}
        </section>

        {/* Main grid: findings + evidence rail */}
        <div className="grid gap-7 xl:grid-cols-[minmax(0,1fr)_340px]">
          <section aria-label="Specialist findings" className="min-w-0">
            <BlockLabel>Specialist findings · {agents.length} agent{agents.length === 1 ? "" : "s"}</BlockLabel>
            <div className="space-y-4">
              {agents.length === 0 ? (
                <p className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-[13px] text-muted">No specialist outputs were recorded for this run.</p>
              ) : (
                agents.map((agent, i) => <AgentCard key={`${agent.agent_id}-${i}`} agent={agent} index={i} />)
              )}
            </div>
          </section>

          <aside className="space-y-5" aria-label="Evidence and uncertainty">
            {/* Confidence */}
            {conf && (
              <div className="card px-4 py-4">
                <BlockLabel>Evidence confidence</BlockLabel>
                <div className="flex items-baseline gap-3">
                  <span className="num text-[2rem] font-medium leading-none text-ink">{(conf.score * 100).toFixed(0)}<span className="text-[1rem] text-muted">/100</span></span>
                  <ConfidenceBadge level={conf.level} />
                </div>
                <p className="mt-2.5 text-[12px] leading-relaxed text-muted">{conf.methodology}</p>
                <ul className="mt-3.5 space-y-2.5">
                  {(conf.factors || []).map((f, i) => (
                    <li key={i} className="rounded-lg border border-line/70 bg-surface/50 px-3 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12px] font-medium text-ink">{f.factor}</span>
                        <Badge tone={f.impact === "positive" ? "up" : f.impact === "negative" ? "down" : "neutral"} className="capitalize">{f.impact}</Badge>
                      </div>
                      <p className="mt-1 text-[11.5px] leading-relaxed text-muted">{f.detail}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Data freshness */}
            {fresh && (
              <div className="card px-4 py-4">
                <BlockLabel><Database size={12} /> Data freshness & sources</BlockLabel>
                <div className="space-y-2">
                  {(fresh.sources || []).map((s, i) => (
                    <div key={i} className="flex items-start justify-between gap-2 text-[12px]">
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-ink">{s.label}</span>
                        <span className="block text-[11px] text-muted">{s.kind.replace(/_/g, " ")} · {s.count} reference{s.count === 1 ? "" : "s"}{s.latest_as_of ? ` · ${fmtDate(s.latest_as_of, { withTime: true })}` : ""}</span>
                      </span>
                      <DataBadge isDemo={s.is_demo} freshnessLabel={s.is_demo ? "Demo" : "Provider"} className="shrink-0" />
                    </div>
                  ))}
                  {(fresh.sources || []).length === 0 && <p className="text-[12px] text-muted">No source metadata was recorded.</p>}
                </div>
                {(fresh.demo_assets?.length > 0 || fresh.live_assets?.length > 0) && (
                  <div className="mt-3 grid gap-2 border-t border-line/70 pt-3 text-[11.5px]">
                    {fresh.live_assets?.length > 0 && (
                      <p><span className="font-medium text-ink">Provider data:</span> <span className="num text-muted">{fresh.live_assets.join(", ")}</span></p>
                    )}
                    {fresh.demo_assets?.length > 0 && (
                      <p><span className="font-medium text-ink">Simulated demo data:</span> <span className="num text-muted">{fresh.demo_assets.join(", ")}</span></p>
                    )}
                  </div>
                )}
                {fresh.latest_data_at && <p className="mt-2.5 text-[11px] text-muted">Latest data timestamp: {fmtDate(fresh.latest_data_at, { withTime: true })}</p>}
              </div>
            )}

            {/* Key risks */}
            {(report.key_risks || []).length > 0 && (
              <div className="card px-4 py-4">
                <BlockLabel tone="warn"><ShieldAlert size={12} /> Key risks</BlockLabel>
                <BulletList items={report.key_risks} />
              </div>
            )}

            {/* Contradictions */}
            {contradictions.length > 0 && (
              <div className="card border-warn/30 px-4 py-4">
                <BlockLabel tone="warn"><Scale size={12} /> Disagreements & contradictions</BlockLabel>
                <ul className="space-y-3">
                  {contradictions.map((c, i) => (
                    <li key={i}>
                      <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-warn">{String(c.type || "conflict").replace(/_/g, " ")}</p>
                      <p className="mt-1 text-[12.5px] leading-relaxed text-ink/85">{c.detail}</p>
                      {Array.isArray(c.agents) && c.agents.length > 0 && <p className="mt-1 text-[11px] text-muted">Agents: {c.agents.join(", ")}</p>}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Evidence legend */}
            {Object.keys(legend).length > 0 && (
              <div className="card-quiet px-4 py-4">
                <BlockLabel>How to read this report</BlockLabel>
                <dl className="space-y-2">
                  {Object.entries(legend).map(([k, v]) => (
                    <div key={k}>
                      <dt className="text-[11.5px] font-semibold capitalize text-ink">{k}</dt>
                      <dd className="text-[11.5px] leading-relaxed text-muted">{v}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
          </aside>
        </div>

        {/* Sources */}
        <section aria-label="Sources and citations">
          <BlockLabel>Sources & citations · {report.citations?.length ?? 0}</BlockLabel>
          <Citations items={report.citations || []} />
        </section>

        {/* Limitations */}
        {(report.limitations || []).length > 0 && (
          <section aria-label="Limitations" className="card px-5 py-5">
            <BlockLabel><Info size={12} /> Limitations</BlockLabel>
            <BulletList items={report.limitations} />
          </section>
        )}

        {/* Related research */}
        <section aria-label="Related research" className="ed-section">
          <SectionHead kicker="Continue reading" title="Related research" />
          <div className={cn("grid gap-4 md:grid-cols-2", related.length > 0 && "lg:grid-cols-3")}>
            {related.map((r) => (
              <EditorialCard
                key={r.id}
                kicker={`AI research${r.created_at ? ` · ${fmtDate(r.created_at)}` : ""}`}
                title={r.title}
                standfirst={r.query}
                meta={<span className="num">{(r.symbols || []).slice(0, 3).join(" · ")}</span>}
                href={`/research?id=${r.id}`}
                actionLabel="Read report"
              />
            ))}
            <EditorialCard
              kicker="Follow-up"
              title="Ask a follow-up on this report"
              standfirst={`Run a new brief that builds on “${(report.title || report.query || "this report").slice(0, 72)}” with fresh data and sources.`}
              meta={<span>Opens a new brief on the research desk</span>}
              href={`/research?q=${encodeURIComponent(followUpQuery)}`}
              actionLabel="Open brief"
            />
            <EditorialCard
              kicker="New research"
              title="Start a different brief"
              standfirst="Ask the desk about another market, company or theme — or browse the full saved library."
              meta={<span>Research desk · Library</span>}
              href="/research#ai"
              actionLabel="Open the desk"
            />
          </div>
        </section>

        {/* Disclaimer */}
        <footer className="rounded-xl border border-line bg-surface-2/50 px-5 py-4">
          <p className="text-[11.5px] leading-relaxed text-muted">{report.disclaimer}</p>
        </footer>
      </div>
    </div>
  );
}
