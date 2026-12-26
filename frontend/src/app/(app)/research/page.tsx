"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowUpRight, Brain, Clock, Info, Loader2, Search, ShieldCheck, Sparkles, Trash2, X } from "lucide-react";
import { api, qs } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import { useRealtime } from "@/lib/realtime";
import { useToast } from "@/lib/toast";
import { describeAiEvent, eventTime, TONE_DOT, TONE_TEXT, type EventTone } from "@/components/ai/events";
import { ResearchReportView } from "@/components/ai/ResearchReportView";
import { AreaSpark, CategoryTabs, Delta, EditorialCard, MastButton, Masthead, SectionHead, SectionLink } from "@/components/editorial";
import { ErrorState, LoadingBlock, Modal, Segmented } from "@/components/ui";
import { cn, fmtDate, fmtPrice, relativeTime } from "@/lib/format";
import type { AgentsResponse, Briefing, BriefingItem, ResearchReport, ResearchSummary } from "@/lib/types";

type Depth = "fast" | "standard" | "deep";

interface ProgressLine {
  id: number;
  event: string;
  tone: EventTone;
  title: string;
  detail?: string;
  time: string;
}

interface SymbolHit {
  symbol: string;
  name: string;
  asset_class: string;
  exchange?: string;
  class_label?: string;
}

interface PerfRow {
  symbol: string;
  name: string;
  price: number;
  change_pct: number | null;
  returns?: Record<string, number | null>;
  sparkline: number[];
  is_demo: boolean;
  unit?: string;
  asset_class?: string;
  source_label?: string | null;
}

interface PerfResponse {
  as_of: string;
  rows: PerfRow[];
  note?: string;
}

const DEPTH_OPTIONS: { value: Depth; label: string; title: string }[] = [
  { value: "fast", label: "Fast", title: "Core specialist agents and rule-based synthesis. No model-written narrative." },
  { value: "standard", label: "Standard", title: "All selected specialist agents; configured models may write the synthesis narrative." },
  { value: "deep", label: "Deep", title: "Longer model-written synthesis when a model is connected. Evidence is the same." },
];

const STARTERS: { category: string; text: string }[] = [
  { category: "Markets", text: "What is happening in global markets today?" },
  { category: "Equities", text: "Compare NVDA and AMD on valuation, growth and momentum." },
  { category: "Crypto", text: "Why is BTC moving today? Analyse the technical and macro picture." },
  { category: "Risk", text: "What are the biggest risks for a portfolio concentrated in technology stocks?" },
];

const PERF_SYMBOLS = "SPX,NDX,DJI,US10Y,XAUUSD,BTC";

const DESKS: { label: string; text: string }[] = [
  { label: "Company analysis", text: "Company analysis: compare NVDA and AMD on valuation, growth and momentum." },
  { label: "Macro", text: "Macro outlook: growth, inflation and central bank policy." },
  { label: "Central banks", text: "Central banks: what are the major central banks doing and what does it mean for markets?" },
  { label: "Recession watch", text: "Recession watch: what do growth, inflation and rates indicators show?" },
  { label: "Earnings", text: "Earnings analysis: what is driving the largest US companies?" },
  { label: "Market history", text: "Market history: how have major asset classes performed over the past year?" },
];

const SECTION_IDS = ["daily", "featured", "library", "ai"] as const;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (document.documentElement.classList.contains("reduce-motion")) return true;
    if (window.localStorage.getItem("avel.reduced_motion") === "1") return true;
    return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  } catch {
    return false;
  }
}

function BriefingItemLink({ item }: { item: BriefingItem }) {
  if (!item.link) return null;
  const external = item.external || /^https?:\/\//i.test(item.link);
  if (external) {
    return (
      <a href={item.link} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:underline">
        Open source <ArrowUpRight size={12} />
      </a>
    );
  }
  return (
    <Link href={item.link} className="mt-2 inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:underline">
      Open <ArrowUpRight size={12} />
    </Link>
  );
}

function ResearchWorkspace() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const toast = useToast();
  const { prefs } = useAuth();
  const { status: realtimeStatus, subscribe } = useRealtime();

  const meta = useApi<AgentsResponse>("/api/ai/agents");
  const [historyTick, setHistoryTick] = useState(0);
  const history = useApi<{ reports: ResearchSummary[] }>("/api/ai/research", [historyTick]);
  const briefing = useApi<Briefing>("/api/ai/briefing", [], { refreshMs: 180000 });
  const perf = useApi<PerfResponse>(`/api/market/performance?symbols=${PERF_SYMBOLS}`, [], { refreshMs: 120000 });

  /* landing navigation */
  const [activeTab, setActiveTab] = useState<string>("daily");
  const [libQuery, setLibQuery] = useState("");

  /* composer */
  const [query, setQuery] = useState("");
  const [symbols, setSymbols] = useState<string[]>([]);
  const [symbolInput, setSymbolInput] = useState("");
  const [symbolHits, setSymbolHits] = useState<SymbolHit[]>([]);
  const [symbolSearching, setSymbolSearching] = useState(false);
  const [depth, setDepth] = useState<Depth>("standard");
  const depthTouched = useRef(false);
  const queryRef = useRef<HTMLTextAreaElement | null>(null);

  /* run progress */
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ProgressLine[]>([]);
  const [runError, setRunError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const runningRef = useRef(false);
  const trackedRunRef = useRef<string | null>(null);
  const progressIdRef = useRef(0);
  const startRef = useRef(0);
  const lastRunArgsRef = useRef<{ query: string; symbols: string[]; depth: Depth } | null>(null);

  /* report view */
  const [report, setReport] = useState<ResearchReport | null>(null);
  const reportRef = useRef<ResearchReport | null>(null);
  reportRef.current = report;
  const [reportLoading, setReportLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadingIdsRef = useRef<Set<number>>(new Set());
  const [pendingDelete, setPendingDelete] = useState<{ id: number; title: string } | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  useEffect(() => {
    if (depthTouched.current) return;
    const d = prefs.ai?.default_depth;
    if (d === "fast" || d === "standard" || d === "deep") setDepth(d);
  }, [prefs.ai]);

  /* elapsed clock while a run is in flight (honest wall-clock, not progress) */
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setElapsed((Date.now() - startRef.current) / 1000), 250);
    return () => window.clearInterval(id);
  }, [running]);

  /* real backend pipeline events while our request is in flight */
  useEffect(() => {
    return subscribe((evt) => {
      if (!runningRef.current || evt.kind !== "ai") return;
      const rid = evt.run_id || null;
      if (evt.event === "run_started") {
        if (trackedRunRef.current && rid && trackedRunRef.current !== rid) return;
        if (rid) trackedRunRef.current = rid;
      } else if (trackedRunRef.current && rid && rid !== trackedRunRef.current) {
        return;
      } else if (!trackedRunRef.current && rid) {
        trackedRunRef.current = rid;
      }
      const line = describeAiEvent(evt);
      progressIdRef.current += 1;
      const item: ProgressLine = { id: progressIdRef.current, event: line.event, tone: line.tone, title: line.title, detail: line.detail, time: eventTime(evt.ts) };
      setProgress((prev) => [...prev.slice(-23), item]);
    });
  }, [subscribe]);

  /* symbol search */
  useEffect(() => {
    const q = symbolInput.trim();
    if (!q) {
      setSymbolHits([]);
      setSymbolSearching(false);
      return;
    }
    setSymbolSearching(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api<{ results: SymbolHit[] }>(`/api/market/search${qs({ q, limit: 6 })}`, { signal: controller.signal })
        .then((res) => setSymbolHits(res.results || []))
        .catch(() => undefined)
        .finally(() => setSymbolSearching(false));
    }, 180);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [symbolInput]);

  const addSymbol = (sym: string) => {
    const s = sym.trim().toUpperCase();
    if (!s) return;
    if (symbols.includes(s)) {
      setSymbolInput("");
      setSymbolHits([]);
      return;
    }
    if (symbols.length >= 4) {
      toast.error("You can focus on up to four symbols. Remove one first.");
      return;
    }
    setSymbols((prev) => [...prev, s]);
    setSymbolInput("");
    setSymbolHits([]);
  };

  const runResearch = useCallback(
    async (override?: { query?: string; symbols?: string[]; depth?: Depth }) => {
      if (runningRef.current) return;
      const q = (override?.query ?? query).trim();
      const syms = override?.symbols ?? symbols;
      const d = override?.depth ?? depth;
      if (q.length < 3) {
        toast.error("Enter a research question of at least 3 characters.");
        return;
      }
      lastRunArgsRef.current = { query: q, symbols: syms, depth: d };
      setRunError(null);
      setLoadError(null);
      setProgress([]);
      setElapsed(0);
      startRef.current = Date.now();
      trackedRunRef.current = null;
      runningRef.current = true;
      setRunning(true);
      if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "auto" });
      try {
        const rep = await api<ResearchReport>("/api/ai/research", { method: "POST", body: { query: q, symbols: syms, depth: d }, timeoutMs: 240000 });
        setReport(rep);
        setRunning(false);
        runningRef.current = false;
        setHistoryTick((t) => t + 1);
        toast.success("Research report ready.");
        window.scrollTo({ top: 0, behavior: "auto" });
      } catch (err: any) {
        runningRef.current = false;
        setRunning(false);
        setRunError(err?.message || "Research run failed. Check the backend and try again.");
        setHistoryTick((t) => t + 1);
      }
    },
    [query, symbols, depth, toast],
  );

  const openReport = useCallback(
    async (id: number, syncUrl = true, onlyIfMissing = false) => {
      if (loadingIdsRef.current.has(id)) return;
      if (onlyIfMissing && reportRef.current?.id === id) return;
      loadingIdsRef.current.add(id);
      setReportLoading(true);
      setLoadError(null);
      try {
        const rep = await api<ResearchReport>(`/api/ai/research/${id}`);
        setReport(rep);
        setRunError(null);
        if (syncUrl) router.replace(`/research?id=${id}`, { scroll: false });
        window.scrollTo({ top: 0, behavior: "auto" });
      } catch (err: any) {
        const message = err?.message || "Could not load the report.";
        setLoadError(message);
        toast.error(message);
      } finally {
        loadingIdsRef.current.delete(id);
        setReportLoading(false);
      }
    },
    [router, toast],
  );

  const startNew = useCallback(() => {
    setReport(null);
    setReportLoading(false);
    setRunError(null);
    setLoadError(null);
    setProgress([]);
    router.replace("/research", { scroll: false });
    window.scrollTo({ top: 0, behavior: "auto" });
  }, [router]);

  /* deep link: /research?id=<report_id> (used by the AI Brain and library) */
  const idParam = searchParams.get("id");
  const qParam = searchParams.get("q");
  const handledIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!idParam) {
      handledIdRef.current = null;
      return;
    }
    const n = Number(idParam);
    if (!Number.isFinite(n) || n <= 0) return;
    if (handledIdRef.current === idParam) return;
    handledIdRef.current = idParam;
    void openReport(n, false, true);
  }, [idParam, openReport]);

  /* deep link: /research?q=... prefills and runs once */
  const autorunRef = useRef<string | null>(null);
  useEffect(() => {
    if (idParam || !qParam) return;
    if (autorunRef.current === qParam) return;
    autorunRef.current = qParam;
    setQuery(qParam);
    if (!runningRef.current && !reportRef.current) {
      router.replace("/research", { scroll: false });
      void runResearch({ query: qParam, symbols: [], depth });
    }
  }, [qParam, idParam, runResearch, router, depth]);

  const scrollToSection = useCallback((id: string) => {
    setActiveTab(id);
    if (typeof document === "undefined") return;
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
  }, []);

  const prefillQuery = useCallback(
    (text: string) => {
      setQuery(text.slice(0, 600));
      depthTouched.current = true;
      scrollToSection("ai");
      window.setTimeout(() => queryRef.current?.focus(), prefersReducedMotion() ? 0 : 420);
    },
    [scrollToSection],
  );

  /* highlight the section in view while scrolling the landing page */
  const landing = !report;
  useEffect(() => {
    if (!landing || typeof IntersectionObserver === "undefined") return;
    const els = SECTION_IDS.map((id) => document.getElementById(id)).filter(Boolean) as HTMLElement[];
    if (els.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible?.target?.id) setActiveTab(visible.target.id);
      },
      { rootMargin: "-30% 0px -55% 0px", threshold: [0, 0.15, 0.4] },
    );
    els.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [landing, history.data, meta.data]);

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    const { id } = pendingDelete;
    setDeletingId(id);
    try {
      await api(`/api/ai/research/${id}`, { method: "DELETE" });
      toast.success("Research report deleted.");
      if (reportRef.current?.id === id) startNew();
      setPendingDelete(null);
      setHistoryTick((t) => t + 1);
    } catch (err: any) {
      toast.error(err?.message || "Could not delete the report.");
    } finally {
      setDeletingId(null);
    }
  };

  const reports = useMemo(() => {
    const list = [...(history.data?.reports || [])];
    list.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
    return list;
  }, [history.data]);

  const filteredReports = useMemo(() => {
    const q = libQuery.trim().toLowerCase();
    if (!q) return reports;
    return reports.filter((r) => `${r.title} ${r.query} ${(r.symbols || []).join(" ")}`.toLowerCase().includes(q));
  }, [reports, libQuery]);

  /* ── Report view ─────────────────────────────────────────────── */
  const deleteModal = (
    <Modal
      open={pendingDelete !== null}
      onClose={() => setPendingDelete(null)}
      title="Delete this research report?"
      footer={
        <>
          <button type="button" className="btn" onClick={() => setPendingDelete(null)} disabled={deletingId !== null}>Cancel</button>
          <button type="button" className="btn btn-danger" onClick={() => void confirmDelete()} disabled={deletingId !== null}>{deletingId !== null ? "Deleting…" : "Delete report"}</button>
        </>
      }
    >
      <p className="text-[13px] leading-relaxed text-muted">
        “{pendingDelete?.title}” and its sources will be removed from your research library. This cannot be undone.
      </p>
    </Modal>
  );

  if (report) {
    return (
      <>
        <ResearchReportView
          report={report}
          onNew={startNew}
          onDelete={(id) => setPendingDelete({ id, title: report.title || `Report #${id}` })}
          deleting={deletingId === report.id}
        />
        {deleteModal}
      </>
    );
  }

  /* ── Deep-link loading state (?id=...) ───────────────────────── */
  if (idParam) {
    const n = Number(idParam);
    return (
      <div className="mx-auto max-w-[1180px]">
        <div className="mb-6">
          <button type="button" className="btn btn-sm" onClick={startNew}>
            <ArrowLeft size={13} /> All research
          </button>
        </div>
        {loadError && !reportLoading ? (
          <ErrorState message={loadError} onRetry={() => { if (Number.isFinite(n)) void openReport(n, false, true); }} />
        ) : (
          <LoadingBlock label="Loading research report" className="py-20" />
        )}
      </div>
    );
  }

  /* ── Landing / publication view ──────────────────────────────── */
  const promptList = meta.data?.suggested_prompts || [];
  const b = briefing.data;
  const perfRows = perf.data?.rows || [];
  const spx = perfRows.find((r) => r.symbol === "SPX");
  const featured = reports.slice(0, 1);
  const secondary = reports.slice(1, 3);

  return (
    <div className="mx-auto max-w-[1240px] space-y-10 pb-4">
      <Masthead
        kicker="Research · Avel AI Research Desk"
        meta={
          <>
            <span>Rule-based synthesis</span>
            <span className="opacity-50">·</span>
            <span>Cited sources</span>
            <span className="opacity-50">·</span>
            <span>Demo data labelled</span>
          </>
        }
        title="Research"
        subtitle="Daily market notes, company and macro analysis, and multi-agent AI research — every claim tied to its data, every number computed by the backend."
        spark={spx?.sparkline}
        actions={
          <>
            <MastButton primary onClick={() => scrollToSection("ai")}>
              <Sparkles size={13} /> New research brief
            </MastButton>
            <MastButton href="/intelligence">
              <Brain size={13} /> Open AI Brain
            </MastButton>
            <MastButton href="/reports">Reports</MastButton>
          </>
        }
      >
        <div className="mt-6 border-t border-white/10 pt-1">
          <CategoryTabs
            ariaLabel="Research sections"
            active={activeTab}
            onChange={scrollToSection}
            items={[
              { id: "daily", label: "Daily note" },
              { id: "featured", label: "Featured" },
              { id: "library", label: "Library", count: reports.length || undefined },
              { id: "ai", label: "AI research desk" },
            ]}
          />
        </div>
      </Masthead>

      {/* Live run panel (real backend events only) */}
      {running && (
        <section className="card border-accent/30 p-5 md:p-6" role="status" aria-live="polite" aria-label="Research run in progress">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="kicker mb-1.5">Live research run</p>
              <h2 className="ed-headline text-[1.35rem]">{lastRunArgsRef.current?.query || query}</h2>
            </div>
            <span className="num shrink-0 rounded-full border border-line px-2.5 py-1 text-[11.5px] text-muted">{elapsed.toFixed(1)} s elapsed</span>
          </div>
          <p className="mt-2 flex items-center gap-2 text-[12.5px] font-medium text-ink">
            <Loader2 size={15} className="animate-spin text-accent" /> Research engine is working
          </p>
          <p className="mt-1.5 max-w-3xl text-[12px] leading-relaxed text-muted">
            {realtimeStatus === "online"
              ? "Pipeline stages below are real backend events from this run, not a simulated progress bar."
              : realtimeStatus === "connecting"
                ? "Connecting to the realtime channel. If live stages do not appear, the report will still open when the request completes."
                : "The realtime channel is offline, so live stage events may not appear. The report will still open when the request completes."}
          </p>
          {progress.length > 0 ? (
            <ol className="mt-4 max-h-[320px] space-y-1.5 overflow-y-auto pr-1">
              {progress.map((line, i) => (
                <li key={line.id} className="flex items-start gap-2 text-[12px] leading-snug">
                  <span className={cn("mt-[6px] h-1.5 w-1.5 shrink-0 rounded-full", TONE_DOT[line.tone], i === progress.length - 1 && "animate-pulse")} />
                  <span className="num w-[58px] shrink-0 text-[10.5px] leading-relaxed text-muted">{line.time}</span>
                  <span className="min-w-0">
                    <span className={cn("font-medium", TONE_TEXT[line.tone])}>{line.title}</span>
                    {line.detail && <span className="text-muted"> — {line.detail}</span>}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-4 text-[12px] italic text-muted">Waiting for the first backend event…</p>
          )}
        </section>
      )}

      {runError && !running && (
        <ErrorState
          message={`Research run failed: ${runError}`}
          onRetry={() => {
            const args = lastRunArgsRef.current;
            if (args) void runResearch(args);
            else void runResearch();
          }}
        />
      )}

      {/* Research desks: each opens a prepared brief in the AI desk below */}
      <div className="lg-surface flex flex-col gap-2 rounded-[18px] px-4 py-3 sm:flex-row sm:items-center sm:gap-4" data-glass="regular">
        <span className="kicker shrink-0">Research desks</span>
        <div className="hide-scrollbar flex items-center gap-1 overflow-x-auto">
          {DESKS.map((d) => (
            <button
              key={d.label}
              type="button"
              onClick={() => prefillQuery(d.text)}
              title={d.text}
              className="shrink-0 rounded-full px-2.5 py-1 text-[12px] font-medium text-muted transition-colors hover:bg-surface-2/70 hover:text-ink"
            >
              {d.label}
            </button>
          ))}
        </div>
        <span className="ml-auto hidden shrink-0 text-[11px] text-muted lg:inline">Pick a desk — the question is prepared for you to review before it runs.</span>
      </div>

      {/* ── 01 · Daily note ─────────────────────────────────────── */}
      <section id="daily" className="ed-section">
        <SectionHead
          index="01"
          kicker="Daily research"
          title="The daily note"
          description={
            b
              ? `Generated ${fmtDate(b.generated_at, { withTime: true })} · ${b.engine === "llm" ? "model-assisted synthesis" : "rule-based synthesis"} · built from the sources you enabled.`
              : "A calm morning read built from the interests you chose."
          }
          action={<SectionLink href="/">Open full briefing</SectionLink>}
        />
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
          <article className="card min-w-0 p-6 md:p-8">
            {briefing.loading && !b ? (
              <div className="space-y-3">
                <div className="skeleton h-3 w-32" />
                <div className="skeleton h-9 w-3/4" />
                <div className="skeleton h-4 w-full" />
                <div className="skeleton h-4 w-5/6" />
                <div className="skeleton h-24 w-full" />
              </div>
            ) : briefing.error && !b ? (
              <ErrorState message={`Daily note unavailable: ${briefing.error}`} onRetry={briefing.refetch} className="py-8" />
            ) : b ? (
              <>
                <p className="kicker mb-3">
                  Daily note{b.date ? ` · ${b.date}` : ""}
                  {b.tone ? ` · ${b.tone}` : ""}
                </p>
                <h3 className="ed-headline text-[1.7rem] sm:text-[2.15rem]">{b.headline}</h3>
                <p className="mt-4 max-w-3xl text-[14px] leading-relaxed text-ink/80">{b.summary}</p>

                {b.items.length > 0 && (
                  <ul className="mt-6 border-t border-line/70">
                    {b.items.slice(0, 3).map((item) => (
                      <li key={item.id} className="border-b border-line/60 py-3.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="chip px-2 py-0.5 text-[10px] capitalize">{item.kind.replace(/_/g, " ")}</span>
                          {item.is_demo && <span className="chip border-warn/40 bg-warn/10 px-2 py-0.5 text-[10px] text-warn">Demo data</span>}
                          {item.symbol && <span className="num text-[10.5px] text-muted">{item.symbol}</span>}
                        </div>
                        <p className="mt-1.5 text-[13.5px] font-medium leading-snug text-ink">{item.title}</p>
                        <p className="mt-1 line-clamp-3 text-[12.5px] leading-relaxed text-muted">{item.detail}</p>
                        <p className="mt-1.5 text-[11.5px] italic leading-snug text-muted/90">Why: {item.why_selected}</p>
                        <BriefingItemLink item={item} />
                      </li>
                    ))}
                  </ul>
                )}

                <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2">
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => prefillQuery(`Today's market note: ${b.headline}. Summarise what moved and why, and what to watch next.`)}
                  >
                    <Sparkles size={13} /> Discuss with the AI desk
                  </button>
                  <Link href="/settings#briefing" className="text-[11.5px] text-muted hover:text-ink">
                    Choose briefing sources
                  </Link>
                </div>
              </>
            ) : null}
          </article>

          <aside className="card min-w-0 p-5" aria-label="What moved">
            <div className="mb-3 flex items-start justify-between gap-2">
              <div>
                <p className="kicker mb-1">What moved</p>
                <h3 className="font-display text-[1.2rem] leading-tight text-ink">Markets at a glance</h3>
              </div>
              <Link href="/markets" className="text-[11.5px] font-medium text-accent hover:underline">
                Markets portal →
              </Link>
            </div>
            {perf.loading && perfRows.length === 0 ? (
              <div className="space-y-2">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="skeleton h-9" />)}</div>
            ) : perf.error && perfRows.length === 0 ? (
              <ErrorState message={`Market snapshot unavailable: ${perf.error}`} onRetry={perf.refetch} className="py-6" />
            ) : (
              <ul>
                {perfRows.slice(0, 6).map((row) => (
                  <li key={row.symbol}>
                    <Link href={`/terminal?symbol=${encodeURIComponent(row.symbol)}`} className="group flex items-center gap-3 border-b border-line/60 py-2.5 last:border-b-0">
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="num text-[12px] font-semibold text-ink group-hover:text-accent">{row.symbol}</span>
                          {row.is_demo && <span className="h-1.5 w-1.5 rounded-full bg-warn" title="Demo data" />}
                        </span>
                        <span className="block truncate text-[11px] text-muted">{row.name}</span>
                      </span>
                      <AreaSpark data={row.sparkline} width={64} height={24} />
                      <span className="w-[86px] shrink-0 text-right">
                        <span className="num block text-[12px] text-ink">{fmtPrice(row.price, row.unit, row.asset_class)}</span>
                        <Delta value={row.change_pct} className="text-[11px]" />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 border-t border-line/70 pt-2.5 text-[10.5px] leading-relaxed text-muted">
              Prices and daily moves from the market data layer. An amber dot marks simulated demo data.
            </p>
          </aside>
        </div>
      </section>

      {/* ── 02 · Featured research ──────────────────────────────── */}
      <section id="featured" className="ed-section">
        <SectionHead
          index="02"
          kicker="Featured research"
          title="From the desk"
          description="The latest briefs published by the multi-agent engine to your private library."
          action={<SectionLink href="#library">Full library</SectionLink>}
        />
        {history.loading && !history.data ? (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
            <div className="skeleton h-[230px] rounded-2xl" />
            <div className="grid gap-4">
              <div className="skeleton h-[106px] rounded-2xl" />
              <div className="skeleton h-[106px] rounded-2xl" />
            </div>
          </div>
        ) : history.error && !history.data ? (
          <ErrorState message={history.error} onRetry={history.refetch} />
        ) : reports.length > 0 ? (
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
            <EditorialCard
              featured
              kicker={`AI research${featured[0].created_at ? ` · ${fmtDate(featured[0].created_at)}` : ""}`}
              title={featured[0].title}
              standfirst={featured[0].query}
              meta={
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {featured[0].symbols?.length > 0 && <span className="num text-[11px]">{featured[0].symbols.slice(0, 4).join(" · ")}</span>}
                  {featured[0].confidence && (
                    <>
                      <span className="opacity-50">·</span>
                      <span className="capitalize">{featured[0].confidence} confidence</span>
                    </>
                  )}
                  <span className="opacity-50">·</span>
                  <span>{featured[0].engine === "llm" ? "Model-assisted" : "Rule-based"}</span>
                </span>
              }
              href={`/research?id=${featured[0].id}`}
              actionLabel="Read report"
            />
            <div className="flex flex-col gap-4">
              {secondary.map((r) => (
                <EditorialCard
                  key={r.id}
                  kicker={`AI research${r.created_at ? ` · ${fmtDate(r.created_at)}` : ""}`}
                  title={r.title}
                  standfirst={r.query}
                  meta={
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      {r.symbols?.length > 0 && <span className="num">{r.symbols.slice(0, 3).join(" · ")}</span>}
                      {r.confidence && <><span className="opacity-50">·</span><span className="capitalize">{r.confidence}</span></>}
                    </span>
                  }
                  href={`/research?id=${r.id}`}
                  actionLabel="Read"
                />
              ))}
              <button
                type="button"
                onClick={() => scrollToSection("ai")}
                className="group flex flex-1 items-center justify-between gap-3 rounded-2xl border border-dashed border-line bg-surface/40 px-5 py-4 text-left transition-colors hover:border-accent/40 hover:bg-surface"
              >
                <span>
                  <span className="block text-[13px] font-medium text-ink">Start another brief</span>
                  <span className="mt-0.5 block text-[11.5px] text-muted">Ask the desk about a different market, company or theme.</span>
                </span>
                <Sparkles size={15} className="shrink-0 text-accent" />
              </button>
            </div>
          </div>
        ) : (
          <div>
            <p className="mb-3 max-w-2xl text-[12.5px] leading-relaxed text-muted">
              No saved briefs yet. These starting points run the full engine against real (or clearly labelled demo) market data.
            </p>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {STARTERS.map((s) => (
                <button
                  key={s.text}
                  type="button"
                  onClick={() => prefillQuery(s.text)}
                  className="group flex h-full flex-col rounded-2xl border border-line/75 bg-surface/80 p-5 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-accent/40 hover:shadow-lift"
                >
                  <p className="kicker mb-2.5">{s.category}</p>
                  <h3 className="ed-headline text-[1.05rem] leading-[1.22]">{s.text}</h3>
                  <span className="mt-auto inline-flex items-center gap-1 pt-4 text-[11.5px] font-medium text-accent opacity-0 transition-opacity group-hover:opacity-100">
                    Use this brief <ArrowUpRight size={13} />
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* ── 03 · Library ────────────────────────────────────────── */}
      <section id="library" className="ed-section">
        <SectionHead
          index="03"
          kicker="Research library"
          title="Saved research"
          description="Every brief is stored with its sources, agent findings and data caveats."
          action={
            reports.length > 0 ? (
              <div className="relative">
                <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
                <input
                  value={libQuery}
                  onChange={(e) => setLibQuery(e.target.value)}
                  placeholder="Filter reports…"
                  aria-label="Filter saved research"
                  className="input h-8 w-44 py-1 pl-8 text-[12px] sm:w-56"
                />
              </div>
            ) : undefined
          }
        />
        {history.loading && !history.data ? (
          <div className="space-y-2">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-11 rounded-xl" />)}</div>
        ) : history.error && !history.data ? (
          <ErrorState message={history.error} onRetry={history.refetch} />
        ) : reports.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line px-4 py-9 text-center">
            <p className="font-display text-[1.1rem] text-ink">Your library is empty</p>
            <p className="mx-auto mt-1.5 max-w-md text-[12.5px] leading-relaxed text-muted">
              Completed research briefs appear here with their sources, confidence and data caveats. Start with a brief in the AI research desk below.
            </p>
            <button type="button" className="btn btn-sm mt-4" onClick={() => scrollToSection("ai")}>
              <Sparkles size={13} /> Open the AI research desk
            </button>
          </div>
        ) : filteredReports.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line px-4 py-8 text-center">
            <p className="text-[13px] text-ink">No reports match “{libQuery}”.</p>
            <button type="button" className="btn btn-sm mt-3" onClick={() => setLibQuery("")}>Clear filter</button>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-line/75 bg-surface/70">
            <table className="ed-table min-w-[760px]">
              <thead>
                <tr>
                  <th>Brief</th>
                  <th>Symbols</th>
                  <th>Confidence</th>
                  <th>Engine</th>
                  <th className="r">Published</th>
                  <th className="r" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {filteredReports.map((r) => (
                  <tr key={r.id}>
                    <td className="max-w-[430px]">
                      <button type="button" onClick={() => void openReport(r.id)} className="block w-full text-left">
                        <span className="block font-display text-[15px] font-medium leading-snug text-ink transition-colors hover:text-accent">{r.title}</span>
                        <span className="mt-0.5 block truncate text-[11.5px] text-muted">{r.query}</span>
                      </button>
                    </td>
                    <td>
                      <span className="num text-[11px] text-muted">{r.symbols?.length ? r.symbols.slice(0, 3).join(" · ") : "—"}</span>
                    </td>
                    <td className="whitespace-nowrap text-[12px] capitalize text-muted">{r.confidence || "—"}</td>
                    <td className="whitespace-nowrap text-[11.5px] text-muted">{r.engine === "llm" ? "Model-assisted" : "Rule-based"}</td>
                    <td className="r whitespace-nowrap text-[11.5px] text-muted">{relativeTime(r.created_at)}</td>
                    <td className="r whitespace-nowrap">
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => void openReport(r.id)}>
                        Open <ArrowUpRight size={12} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost text-down"
                        onClick={() => setPendingDelete({ id: r.id, title: r.title || `Report #${r.id}` })}
                        aria-label={`Delete ${r.title}`}
                        title="Delete report"
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ── 04 · AI research desk ───────────────────────────────── */}
      <section id="ai" className="ed-section">
        <SectionHead
          index="04"
          kicker="AI research desk"
          title="Ask the desk"
          description="A question in plain language. Specialist agents retrieve data, compute indicators, read news and macro events, flag disagreements and write a source-stamped brief."
        />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,0.82fr)_minmax(0,1.18fr)]">
          {/* How it works */}
          <div className="min-w-0 space-y-5">
            <div>
              <p className="kicker mb-2">How a run works</p>
              {meta.loading && !meta.data ? (
                <div className="space-y-2">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="skeleton h-4" />)}</div>
              ) : meta.error && !meta.data ? (
                <ErrorState message={meta.error} onRetry={meta.refetch} className="py-5" />
              ) : meta.data ? (
                <>
                  <ol className="space-y-1.5">
                    {(meta.data.pipeline || []).map((step, i) => (
                      <li key={step} className="flex items-start gap-2 text-[12.5px] leading-snug text-ink/85">
                        <span className="num mt-[1px] w-4 shrink-0 text-[10px] text-muted">{String(i + 1).padStart(2, "0")}</span>
                        <span>{step}</span>
                      </li>
                    ))}
                  </ol>

                  {(meta.data.agents || []).length > 0 && (
                    <div className="mt-4">
                      <p className="kicker mb-2">Specialist agents</p>
                      <div className="flex flex-wrap gap-1.5">
                        {(meta.data.agents || []).map((a) => (
                          <span key={a.id} className="chip" title={a.role}>
                            {a.name}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="mt-4 rounded-xl border border-line/80 bg-surface/60 px-3.5 py-3">
                    <p className="flex items-center gap-1.5 text-[12px] font-medium text-ink">
                      <Sparkles size={12} className="text-accent" />
                      {meta.data.llm.configured ? `Model-assisted: ${meta.data.llm.label || meta.data.llm.provider}${meta.data.llm.model ? ` · ${meta.data.llm.model}` : ""}` : "Rule-based synthesis"}
                    </p>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-muted">{meta.data.llm.note}</p>
                  </div>

                  <div className="mt-4">
                    <p className="mb-1.5 flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.16em] text-muted">
                      <ShieldCheck size={12} /> Data policy
                    </p>
                    <ul className="space-y-1.5">
                      {(meta.data.data_policy || []).map((p, i) => (
                        <li key={i} className="flex gap-2 text-[11.5px] leading-relaxed text-muted">
                          <span className="mt-[6px] h-1 w-1 shrink-0 rounded-full bg-muted/70" />
                          <span>{p}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </>
              ) : null}
            </div>

            <p className="flex items-start gap-1.5 border-t border-line/70 pt-3.5 text-[11px] leading-relaxed text-muted">
              <Info size={12} className="mt-0.5 shrink-0" />
              Confidence rates the quality of the evidence behind a report (provider versus demo data, freshness, agreement, volatility). It is not a chance of profit.
            </p>
            <Link href="/intelligence" className="link inline-flex items-center gap-1 text-[12px]">
              Watch the engine live on the AI Brain <ArrowUpRight size={12} />
            </Link>
            <p className="flex items-start gap-2 text-[11px] leading-relaxed text-muted">
              <Clock size={12} className="mt-0.5 shrink-0" />
              Reports are saved to your private workspace after each run. Demo data is simulated and labelled wherever it appears.
            </p>
          </div>

          {/* Composer */}
          <div className="min-w-0">
            <section className="card p-5 md:p-6" aria-label="Research composer">
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="research-query" className="kicker">Research question</label>
                <span className="num text-[10.5px] text-muted">{query.length}/600</span>
              </div>
              <textarea
                id="research-query"
                ref={queryRef}
                className="textarea mt-2 min-h-[116px] resize-y text-[15px] leading-relaxed"
                placeholder="e.g. Why is BTC moving today? Analyse the technical and macro picture."
                value={query}
                onChange={(e) => setQuery(e.target.value.slice(0, 600))}
                maxLength={600}
                disabled={running}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                    e.preventDefault();
                    void runResearch();
                  }
                }}
              />

              {/* Focus symbols */}
              <div className="relative mt-4">
                <label htmlFor="research-symbols" className="label">
                  Focus symbols <span className="font-normal normal-case tracking-normal text-muted/80">optional · up to 4 · the engine also detects symbols in your question</span>
                </label>
                <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-2 transition-colors focus-within:border-accent/60">
                  {symbols.map((s) => (
                    <span key={s} className="chip chip-active">
                      <span className="num">{s}</span>
                      <button type="button" onClick={() => setSymbols((prev) => prev.filter((x) => x !== s))} aria-label={`Remove ${s}`} className="rounded-full p-0.5 hover:text-ink" disabled={running}>
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                  <div className="flex min-w-[150px] flex-1 items-center gap-1.5">
                    <Search size={13} className="shrink-0 text-muted" />
                    <input
                      id="research-symbols"
                      value={symbolInput}
                      onChange={(e) => setSymbolInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && symbolHits.length > 0) {
                          e.preventDefault();
                          addSymbol(symbolHits[0].symbol);
                        }
                      }}
                      placeholder={symbols.length ? "Add another…" : "Search BTC, NVDA, SPX…"}
                      className="w-full bg-transparent py-0.5 text-[13px] text-ink outline-none placeholder:text-muted/60"
                      autoComplete="off"
                      spellCheck={false}
                      disabled={running}
                    />
                  </div>
                </div>
                {symbolInput.trim() && (symbolHits.length > 0 || symbolSearching) && (
                  <div className="glass absolute left-0 right-0 top-[calc(100%+4px)] z-30 max-h-56 overflow-y-auto rounded-xl p-1.5 shadow-glass" role="listbox" aria-label="Symbol search results">
                    {symbolSearching && symbolHits.length === 0 ? (
                      <p className="px-2.5 py-2 text-[12px] text-muted">Searching symbols…</p>
                    ) : (
                      symbolHits.map((hit) => (
                        <button
                          key={hit.symbol}
                          type="button"
                          role="option"
                          aria-selected={false}
                          onClick={() => addSymbol(hit.symbol)}
                          className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] transition-colors hover:bg-surface-2/70"
                        >
                          <span className="min-w-0">
                            <span className="num font-medium text-ink">{hit.symbol}</span>
                            <span className="ml-2 text-muted">{hit.name}</span>
                          </span>
                          <span className="shrink-0 text-[10.5px] uppercase tracking-wider text-muted">{hit.class_label || hit.asset_class}</span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              {/* Depth + run */}
              <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="kicker">Depth</span>
                  <Segmented<Depth>
                    options={DEPTH_OPTIONS.map((o) => ({ value: o.value, label: o.label, title: o.title }))}
                    value={depth}
                    size="sm"
                    onChange={(v) => {
                      depthTouched.current = true;
                      setDepth(v);
                    }}
                  />
                </div>
                <button type="button" className="btn btn-primary btn-lg" onClick={() => void runResearch()} disabled={running || query.trim().length < 3}>
                  {running ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
                  {running ? "Running research…" : "Run research"}
                </button>
              </div>
              <p className="mt-2.5 text-[11.5px] leading-relaxed text-muted">
                Press <kbd className="rounded border border-line px-1 font-mono text-[10px]">⌘</kbd>/<kbd className="rounded border border-line px-1 font-mono text-[10px]">Ctrl</kbd> + <kbd className="rounded border border-line px-1 font-mono text-[10px]">Enter</kbd> to run. Typical runs finish in a few seconds to about a minute. The engine never invents prices or sources and cannot place orders.
              </p>

              {/* Suggested prompts */}
              {promptList.length > 0 ? (
                <div className="mt-5 border-t border-line/70 pt-4">
                  <p className="kicker mb-2">Suggested questions</p>
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {promptList.map((p) => (
                      <button
                        key={p.text}
                        type="button"
                        disabled={running}
                        onClick={() => {
                          setQuery(p.text);
                          depthTouched.current = true;
                          queryRef.current?.focus();
                        }}
                        className="card-quiet px-3 py-2.5 text-left transition-colors hover:border-accent/40 hover:bg-surface-2/50 disabled:opacity-50"
                      >
                        <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">{p.category}</span>
                        <span className="mt-0.5 block text-[12.5px] leading-snug text-ink/90">{p.text}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : meta.loading ? (
                <div className="mt-5 space-y-2 border-t border-line/70 pt-4">
                  <div className="skeleton h-3 w-36" />
                  <div className="grid gap-1.5 sm:grid-cols-2">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-[58px]" />)}</div>
                </div>
              ) : null}
            </section>
          </div>
        </div>
      </section>

      <p className="border-t border-line/70 pt-4 text-[11px] leading-relaxed text-muted">
        Avel Trading Pannel research is for information and education only. It is not investment advice, a recommendation or a solicitation. Reports are saved to your private workspace; simulated demo data is always labelled.
      </p>

      {deleteModal}
    </div>
  );
}

export default function ResearchPage() {
  return (
    <Suspense fallback={<LoadingBlock label="Loading research workspace" className="py-24" />}>
      <ResearchWorkspace />
    </Suspense>
  );
}
