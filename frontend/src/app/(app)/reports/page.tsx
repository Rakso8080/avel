"use client";

import { useEffect, useMemo, useState } from "react";
import { ExternalLink, FileDown, FileText, Plus, Trash2 } from "lucide-react";
import { api, downloadFile } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useToast } from "@/lib/toast";
import { cn, fmtDate, fmtPrice } from "@/lib/format";
import type { GeneratedReport, PortfolioSummary, Quote, Strategy } from "@/lib/types";
import { Badge, DemoNotice, EmptyState, ErrorState, LoadingBlock, Modal, PageHeader, PriceChange, Spinner } from "@/components/ui";

interface ReportRow {
  id: number;
  title: string;
  kind: string;
  period: string;
  created_at?: string | null;
}
type PortfolioRow = PortfolioSummary & { is_demo?: boolean; error?: string | null };

const KIND_LABEL: Record<string, string> = {
  daily: "Daily briefing",
  weekly: "Weekly review",
  market_snapshot: "Market snapshot",
  portfolio: "Portfolio report",
  risk: "Risk report",
  strategy: "Strategy report",
};
const KIND_TONE: Record<string, "accent" | "info" | "warn" | "up" | "neutral"> = {
  daily: "accent",
  weekly: "info",
  portfolio: "up",
  risk: "warn",
  strategy: "accent",
};

function kindLabel(kind: string): string {
  return KIND_LABEL[kind] || kind.replace(/_/g, " ");
}

const GENERATE_OPTIONS: { kind: string; label: string; blurb: string }[] = [
  { kind: "daily", label: "Daily market briefing", blurb: "Market pulse, crypto, rates / FX / commodities, movers, news flow and the week ahead — composed from the current snapshot." },
  { kind: "weekly", label: "Weekly market review", blurb: "The same evidence framed as a week-ending review of global markets." },
  { kind: "portfolio", label: "Portfolio report", blurb: "Summary, holdings, allocation and accounting method for one of your portfolios." },
  { kind: "risk", label: "Risk report", blurb: "Volatility, drawdown, value at risk, concentration, exposure, limits check and methodology." },
  { kind: "strategy", label: "Strategy report", blurb: "Rule definition, risk settings and the latest saved backtest for one of your strategies." },
];

export default function ReportsPage() {
  const toast = useToast();
  const list = useApi<{ reports: ReportRow[]; count: number }>("/api/reports");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [exporting, setExporting] = useState<"pdf" | "csv" | null>(null);

  const reports = useMemo(() => list.data?.reports || [], [list.data]);

  useEffect(() => {
    if (!list.data) return;
    setSelectedId((prev) => (prev !== null && reports.some((r) => r.id === prev) ? prev : reports[0]?.id ?? null));
  }, [list.data, reports]);

  const reportApi = useApi<GeneratedReport>(selectedId !== null ? `/api/reports/${selectedId}` : null, [selectedId]);
  const r = reportApi.data && reportApi.data.id === selectedId ? reportApi.data : null;

  const onCreated = (created: GeneratedReport) => {
    setGenerateOpen(false);
    setSelectedId(created.id);
    list.refetch();
  };

  const doExport = async (fmt: "pdf" | "csv") => {
    if (!r) return;
    setExporting(fmt);
    try {
      await downloadFile(`/api/reports/${r.id}/export?format=${fmt}`, `avel-${r.kind || "report"}-${r.id}.${fmt}`);
      toast.success(`${fmt.toUpperCase()} export downloaded.`);
    } catch (err: any) {
      toast.error(err?.message || "Export failed.");
    } finally {
      setExporting(null);
    }
  };

  const doDelete = async () => {
    if (selectedId === null) return;
    setDeleting(true);
    try {
      await api(`/api/reports/${selectedId}`, { method: "DELETE" });
      toast.success("Report deleted.");
      setDeleteOpen(false);
      setSelectedId(null);
      await list.refetch();
    } catch (err: any) {
      toast.error(err?.message || "Could not delete the report.");
    } finally {
      setDeleting(false);
    }
  };

  const content = r?.content || {};
  const sections = Array.isArray(content.sections) ? content.sections : [];
  const movers = content.movers || {};
  const gainers: Partial<Quote>[] = Array.isArray((movers as any).gainers) ? (movers as any).gainers : [];
  const losers: Partial<Quote>[] = Array.isArray((movers as any).losers) ? (movers as any).losers : [];
  const newsItems: any[] = Array.isArray(content.news) ? content.news : [];
  const events: any[] = Array.isArray(content.upcoming_events) ? content.upcoming_events : [];
  const limitations: string[] = Array.isArray(content.limitations) ? content.limitations : [];
  const dataStatus: Record<string, any> | undefined = content.data_status && typeof content.data_status === "object" ? content.data_status : undefined;

  return (
    <div>
      <PageHeader
        kicker="Wealth · Reports"
        title="Reports"
        description="Automated market briefings and personal portfolio, risk and strategy reports. Each report records the data it was built from; exports are available as PDF and CSV."
        actions={
          <button type="button" className="btn btn-primary" onClick={() => setGenerateOpen(true)}>
            <Plus size={15} /> Generate report
          </button>
        }
      />

      {list.loading && !list.data ? (
        <LoadingBlock label="Loading reports" />
      ) : list.error && !list.data ? (
        <ErrorState message={list.error} onRetry={list.refetch} />
      ) : reports.length === 0 ? (
        <EmptyState
          icon={<FileText size={24} />}
          title="No reports yet"
          message="Generate a daily market briefing, a weekly review, or a report on one of your portfolios, risk profiles or strategies. Reports are stored in your library and can be exported."
          action={<button type="button" className="btn btn-primary" onClick={() => setGenerateOpen(true)}><Plus size={15} /> Generate your first report</button>}
        />
      ) : (
        <div className="grid gap-5 xl:grid-cols-[310px_minmax(0,1fr)]">
          {/* Library */}
          <aside className="card h-fit p-2.5">
            <div className="flex items-center justify-between px-2 pb-2 pt-1.5">
              <p className="kicker">Library</p>
              <span className="num text-[10.5px] text-muted">{reports.length} saved</span>
            </div>
            <ul className="space-y-1">
              {reports.map((item) => {
                const active = item.id === selectedId;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className={cn("w-full rounded-lg px-2.5 py-2.5 text-left transition-colors", active ? "bg-accent/12" : "hover:bg-surface-2/60")}
                      aria-current={active ? "true" : undefined}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <Badge tone={KIND_TONE[item.kind] || "neutral"}>{kindLabel(item.kind)}</Badge>
                        <span className="text-[10px] text-muted">{item.created_at ? fmtDate(item.created_at) : ""}</span>
                      </span>
                      <span className={cn("mt-1.5 block truncate text-[13px] font-medium", active ? "text-ink" : "text-ink/85")}>{item.title}</span>
                      <span className="mt-0.5 block truncate text-[11px] text-muted">{item.period}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className="mt-2 border-t border-line/70 px-2 pb-1 pt-2.5 text-[11px] leading-snug text-muted">
              Reports are snapshots produced by the rule-based engine from labelled data. They are not continuously updated and not investment advice.
            </p>
          </aside>

          {/* Viewer */}
          <section className="min-w-0">
            {reportApi.error && !r ? (
              <ErrorState message={reportApi.error} onRetry={reportApi.refetch} />
            ) : !r ? (
              <LoadingBlock label="Opening report" />
            ) : (
              <article className="card overflow-hidden">
                {/* Masthead */}
                <header className="border-b border-line/70 px-5 pb-5 pt-5 sm:px-7 sm:pt-6">
                  <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={KIND_TONE[r.kind] || "neutral"}>{kindLabel(r.kind)}</Badge>
                        <span className="text-[11.5px] text-muted">{r.period}</span>
                      </div>
                      <h2 className="mt-2.5 font-display text-[1.9rem] leading-[1.12] tracking-[-0.015em] text-ink">{r.title}</h2>
                      <p className="mt-2 text-[11.5px] text-muted">
                        Generated {content.generated_at ? fmtDate(content.generated_at, { withTime: true }) : r.created_at ? fmtDate(r.created_at, { withTime: true }) : "—"}
                        {content.engine ? ` · engine: ${content.engine}` : ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" className="btn btn-sm" onClick={() => void doExport("pdf")} disabled={exporting !== null}>
                        {exporting === "pdf" ? <Spinner size={13} /> : <FileDown size={13} />} PDF
                      </button>
                      <button type="button" className="btn btn-sm" onClick={() => void doExport("csv")} disabled={exporting !== null}>
                        {exporting === "csv" ? <Spinner size={13} /> : <FileDown size={13} />} CSV
                      </button>
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => setDeleteOpen(true)} title="Delete report" aria-label="Delete report">
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>

                  {/* Data status */}
                  {dataStatus && (
                    <div className="mt-4">
                      {dataStatus.has_demo === true ? (
                        <DemoNotice>
                          This report includes simulated demo data
                          {Array.isArray(dataStatus.is_demo_assets) && dataStatus.is_demo_assets.length > 0 ? ` for ${dataStatus.is_demo_assets.join(", ")}` : ""}
                          {Array.isArray(dataStatus.sources) && dataStatus.sources.length > 0 ? ` (sources: ${dataStatus.sources.join(", ")})` : ""}. Demo entries are labelled in the text and tables below.
                        </DemoNotice>
                      ) : dataStatus.note ? (
                        <p className="rounded-lg border border-line bg-surface/50 px-3 py-2 text-[11.5px] leading-relaxed text-muted">{dataStatus.note}</p>
                      ) : null}
                    </div>
                  )}
                </header>

                {/* Body */}
                <div className="px-5 py-6 sm:px-7">
                  {sections.length === 0 ? (
                    <EmptyState title="This report has no sections" message="The stored report content is empty." />
                  ) : (
                    <div className="space-y-7">
                      {sections.map((section, idx) => (
                        <section key={idx}>
                          <h3 className={cn("font-display leading-tight tracking-[-0.01em] text-ink", idx === 0 ? "text-[1.5rem]" : "text-[1.3rem]")}>{section.heading}</h3>
                          {section.body && <p className="mt-2 text-[14px] leading-[1.75] text-ink/85">{section.body}</p>}
                          {Array.isArray(section.bullets) && section.bullets.length > 0 && (
                            <ul className="mt-3 space-y-1.5">
                              {section.bullets.map((b, i) => (
                                <li key={i} className="flex gap-2.5 text-[13px] leading-relaxed text-ink/80">
                                  <span className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-accent" />
                                  <span>{b}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </section>
                      ))}
                    </div>
                  )}

                  {/* Movers */}
                  {(gainers.length > 0 || losers.length > 0) && (
                    <section className="mt-8">
                      <h3 className="font-display text-[1.3rem] leading-tight text-ink">Movers table</h3>
                      <div className="mt-3 grid gap-4 lg:grid-cols-2">
                        {[{ label: "Gainers", rows: gainers, tone: "up" as const }, { label: "Losers", rows: losers, tone: "down" as const }].map((group) =>
                          group.rows.length > 0 ? (
                            <div key={group.label} className="overflow-hidden rounded-xl border border-line">
                              <table className="table-base">
                                <thead>
                                  <tr>
                                    <th>Symbol</th>
                                    <th className="text-right">Price</th>
                                    <th className="text-right">Change</th>
                                    <th>Source</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {group.rows.slice(0, 6).map((q) => (
                                    <tr key={q.symbol}>
                                      <td>
                                        <span className="num block text-[12.5px] font-semibold text-ink">{q.symbol}</span>
                                        <span className="block truncate text-[11px] text-muted">{q.name}</span>
                                      </td>
                                      <td className="num text-right text-[12px] text-ink">{fmtPrice(q.price, q.unit, q.asset_class)}</td>
                                      <td className="text-right"><PriceChange value={q.change_pct} className="text-[12px]" /></td>
                                      <td>
                                        {q.is_demo ? <Badge tone="demo">Demo</Badge> : <span className="text-[11px] text-muted">{q.freshness_label || q.source || "Provider"}</span>}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          ) : null,
                        )}
                      </div>
                    </section>
                  )}

                  {/* News */}
                  {newsItems.length > 0 && (
                    <section className="mt-8">
                      <h3 className="font-display text-[1.3rem] leading-tight text-ink">News flow</h3>
                      <ul className="mt-3 divide-y divide-line/60 rounded-xl border border-line">
                        {newsItems.map((n, i) => (
                          <li key={i} className="flex items-start justify-between gap-3 px-3.5 py-2.5">
                            <div className="min-w-0">
                              <p className="text-[13px] leading-snug text-ink">{n.title}</p>
                              <p className="mt-0.5 text-[11px] text-muted">
                                {n.source} · {n.published_at ? fmtDate(n.published_at, { withTime: true }) : "—"}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              {n.is_demo && <Badge tone="demo">Demo</Badge>}
                              {typeof n.url === "string" && /^https?:\/\//i.test(n.url) && (
                                <a href={n.url} target="_blank" rel="noopener noreferrer" className="btn btn-ghost btn-sm" aria-label="Open article">
                                  <ExternalLink size={13} />
                                </a>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {/* Upcoming events */}
                  {events.length > 0 && (
                    <section className="mt-8">
                      <h3 className="font-display text-[1.3rem] leading-tight text-ink">Upcoming events</h3>
                      <div className="mt-3 overflow-x-auto rounded-xl border border-line">
                        <table className="table-base min-w-[520px]">
                          <thead>
                            <tr>
                              <th>When</th>
                              <th>Event</th>
                              <th>Country</th>
                              <th>Importance</th>
                              <th>Source</th>
                            </tr>
                          </thead>
                          <tbody>
                            {events.map((e, i) => (
                              <tr key={i}>
                                <td className="whitespace-nowrap text-[12px] text-muted">{e.date ? fmtDate(e.date, { withTime: true }) : "—"}</td>
                                <td className="text-[12.5px] text-ink">{e.title}</td>
                                <td className="text-[12px] text-muted">{e.country || "—"}</td>
                                <td><Badge tone={e.importance === "high" ? "down" : e.importance === "medium" ? "warn" : "neutral"} className="capitalize">{e.importance || "—"}</Badge></td>
                                <td>{e.is_demo ? <Badge tone="demo">Demo calendar</Badge> : <span className="text-[11px] text-muted">Provider</span>}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  )}

                  {/* Limitations + disclaimer */}
                  {(limitations.length > 0 || content.disclaimer) && (
                    <footer className="mt-8 border-t border-line/70 pt-5">
                      {limitations.length > 0 && (
                        <>
                          <p className="kicker mb-2">Limitations</p>
                          <ul className="mb-4 space-y-1.5">
                            {limitations.map((line, i) => (
                              <li key={i} className="flex gap-2 text-[12px] leading-relaxed text-muted">
                                <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-muted" />
                                <span>{line}</span>
                              </li>
                            ))}
                          </ul>
                        </>
                      )}
                      {content.disclaimer && (
                        <p className="rounded-lg border border-line bg-surface/50 px-3.5 py-3 text-[11.5px] leading-relaxed text-muted">{content.disclaimer}</p>
                      )}
                    </footer>
                  )}
                </div>
              </article>
            )}
          </section>
        </div>
      )}

      <GenerateReportModal open={generateOpen} onClose={() => setGenerateOpen(false)} onCreated={onCreated} />

      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Delete report"
        footer={
          <>
            <button type="button" className="btn" onClick={() => setDeleteOpen(false)} disabled={deleting}>Cancel</button>
            <button type="button" className="btn btn-danger" onClick={() => void doDelete()} disabled={deleting}>{deleting ? "Deleting…" : "Delete report"}</button>
          </>
        }
      >
        <p className="text-[13px] leading-relaxed text-ink">Delete <strong>{r?.title}</strong> from your library?</p>
        <p className="mt-2 text-[12px] leading-relaxed text-muted">The report and its exports are removed permanently. You can generate a new report at any time.</p>
      </Modal>
    </div>
  );
}

/* ── Generate modal ───────────────────────────────────────────────── */
function GenerateReportModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (r: GeneratedReport) => void }) {
  const toast = useToast();
  const [kind, setKind] = useState("daily");
  const [portfolioId, setPortfolioId] = useState("");
  const [strategyId, setStrategyId] = useState("");
  const [busy, setBusy] = useState(false);

  const portfoliosApi = useApi<PortfolioRow[]>("/api/portfolios", [], { enabled: open });
  const strategiesApi = useApi<{ strategies: Strategy[] }>("/api/strategies", [], { enabled: open });
  const portfolios = portfoliosApi.data || [];
  const strategies = strategiesApi.data?.strategies || [];

  useEffect(() => {
    if (!open) return;
    setKind("daily");
    setPortfolioId("");
    setStrategyId("");
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (portfolioId === "" && portfolios.length > 0) setPortfolioId(String(portfolios[0].id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, portfoliosApi.data]);

  useEffect(() => {
    if (!open) return;
    if (strategyId === "" && strategies.length > 0) setStrategyId(String(strategies[0].id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, strategiesApi.data]);

  const needsPortfolio = kind === "portfolio" || kind === "risk";
  const needsStrategy = kind === "strategy";
  const selectedOption = GENERATE_OPTIONS.find((o) => o.kind === kind);

  const submit = async () => {
    if (needsPortfolio && !portfolioId) {
      toast.error("Choose a portfolio, or create one on the Portfolio page first.");
      return;
    }
    if (needsStrategy && !strategyId) {
      toast.error("Choose a strategy, or create one in Strategy Lab first.");
      return;
    }
    const body: Record<string, any> = { kind };
    if (needsPortfolio) body.portfolio_id = Number(portfolioId);
    if (needsStrategy) body.strategy_id = Number(strategyId);
    setBusy(true);
    try {
      const created = await api<GeneratedReport>("/api/reports/generate", { method: "POST", body, timeoutMs: 180000 });
      toast.success(`${kindLabel(created.kind)} generated.`);
      onCreated(created);
    } catch (err: any) {
      toast.error(err?.message || "The report could not be generated.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Generate report"
      width="max-w-xl"
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={busy}>
            {busy ? <><Spinner size={13} /> Generating…</> : "Generate report"}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <p className="label mb-1.5">Report type</p>
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Report type">
            {GENERATE_OPTIONS.map((o) => (
              <button
                key={o.kind}
                type="button"
                role="radio"
                aria-checked={kind === o.kind}
                onClick={() => setKind(o.kind)}
                className={cn("rounded-xl border px-3 py-2.5 text-left transition-colors", kind === o.kind ? "border-accent/55 bg-accent/[0.08]" : "border-line hover:bg-surface-2/50")}
              >
                <span className="block text-[12.5px] font-medium text-ink">{o.label}</span>
              </button>
            ))}
          </div>
          {selectedOption && <p className="mt-2 text-[11.5px] leading-relaxed text-muted">{selectedOption.blurb}</p>}
        </div>

        {needsPortfolio && (
          <div>
            <label className="label" htmlFor="gen-portfolio">Portfolio</label>
            {portfoliosApi.loading && portfolios.length === 0 ? (
              <p className="text-[12px] text-muted">Loading portfolios…</p>
            ) : portfolios.length === 0 ? (
              <p className="rounded-lg border border-warn/30 bg-warn/5 px-3 py-2 text-[12px] text-muted">You have no portfolios yet. Create one on the <a href="/portfolio" className="link">Portfolio</a> page and record a transaction first.</p>
            ) : (
              <select id="gen-portfolio" className="select" value={portfolioId} onChange={(e) => setPortfolioId(e.target.value)}>
                {portfolios.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} · {p.base_currency}</option>
                ))}
              </select>
            )}
          </div>
        )}

        {needsStrategy && (
          <div>
            <label className="label" htmlFor="gen-strategy">Strategy</label>
            {strategiesApi.loading && strategies.length === 0 ? (
              <p className="text-[12px] text-muted">Loading strategies…</p>
            ) : strategies.length === 0 ? (
              <p className="rounded-lg border border-warn/30 bg-warn/5 px-3 py-2 text-[12px] text-muted">You have no saved strategies yet. Create one in <a href="/strategy" className="link">Strategy Lab</a> first. The report uses the strategy definition and its latest saved backtest.</p>
            ) : (
              <select id="gen-strategy" className="select" value={strategyId} onChange={(e) => setStrategyId(e.target.value)}>
                {strategies.map((s) => (
                  <option key={s.id} value={s.id}>{s.name} · v{s.version}</option>
                ))}
              </select>
            )}
          </div>
        )}

        <p className="text-[11.5px] leading-relaxed text-muted">
          Market briefings fetch the latest snapshot, news and calendar and take a few seconds. Reports are written by the deterministic rule-based engine; no language model is required. Demo data stays labelled.
        </p>
        {busy && <p className="flex items-center gap-2 text-[12px] text-muted"><Spinner size={13} /> Collecting market data and composing the report…</p>}
      </div>
    </Modal>
  );
}
