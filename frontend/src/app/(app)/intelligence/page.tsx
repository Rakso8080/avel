"use client";

/**
 * /intelligence — AI Command Center.
 *
 * One mission control for the autonomous multi-agent ecosystem:
 *  - Direct the Chief Intelligence Agent (real persisted run)
 *  - 3D citadel + eleven specialist stations, driven by real run state/events
 *  - Inspector, permissions, autonomous monitors
 *  - Mission timeline, decisions, conflicts, report links and run history
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  Activity, AlertTriangle, ArrowUpRight, BrainCircuit, CheckCircle2, ChevronRight, Clock, Cog, Eye, FileText, FlaskConical,
  History, Layers, Loader2, Pause, Play, Radar, RefreshCw, RotateCcw, ShieldCheck, Sparkles, Square, Wifi, WifiOff, XCircle,
} from "lucide-react";
import { Masthead } from "@/components/editorial";
import { useAuth } from "@/lib/auth";
import { useApi } from "@/lib/hooks";
import { relativeTime } from "@/lib/format";
import { useAgentRuntime } from "@/components/agents/useAgentRuntime";
import type { Observability, RunStatus } from "@/components/agents/types";
import CommandCenterCanvas, { type CommandCenterHandle } from "@/components/agents/CommandCenterCanvas";
import { InspectorPanel } from "@/components/agents/InspectorPanel";
import { PermissionsPanel } from "@/components/agents/PermissionsPanel";
import { MonitorsPanel } from "@/components/agents/MonitorsPanel";
import { MissionTimeline } from "@/components/agents/MissionTimeline";

const SUGGESTIONS = [
  "Find promising opportunities in the technology sector and develop a strategy.",
  "Compare NVDA and AMD on valuation, growth and momentum.",
  "Build a risk review of my portfolio and flag concentration risks.",
  "Assess macro risk for BTC and ETH this week.",
];

const STATUS_META: Record<RunStatus, { label: string; color: string }> = {
  queued: { label: "Queued", color: "#7a9cff" },
  running: { label: "Running", color: "#8ea9ff" },
  paused: { label: "Paused", color: "#f5b83a" },
  completed: { label: "Completed", color: "#40d694" },
  failed: { label: "Failed", color: "#f6607c" },
  cancelled: { label: "Cancelled", color: "#94a0ba" },
};

function RunStatusChip({ status, size = "sm" }: { status: RunStatus; size?: "sm" | "md" }) {
  const meta = STATUS_META[status] || { label: status, color: "#94a0ba" };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border font-semibold uppercase tracking-[0.1em] ${size === "md" ? "px-2.5 py-1 text-[10px]" : "px-2 py-[2px] text-[9.5px]"}`}
      style={{ color: meta.color, backgroundColor: `${meta.color}16`, borderColor: `${meta.color}3d` }}
    >
      {status === "running" || status === "queued" ? <Loader2 size={10} className="animate-spin" /> : status === "completed" ? <CheckCircle2 size={10} /> : status === "failed" ? <XCircle size={10} /> : status === "paused" ? <Pause size={10} /> : <Square size={9} />}
      {meta.label}
    </span>
  );
}

function transportLabel(t: string): string {
  switch (t) {
    case "online": return "Realtime WebSocket live";
    case "polling": return "HTTP polling fallback";
    case "connecting": return "Connecting transport…";
    default: return "Transport offline";
  }
}

function fmtDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—";
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`;
}

type RightTab = "inspector" | "permissions" | "monitors";

export default function IntelligenceCommandCenterPage() {
  const { prefs } = useAuth();
  const reducedMotion = Boolean((prefs as any)?.reduced_motion);
  const runtime = useAgentRuntime();
  const canvasRef = useRef<CommandCenterHandle>(null);
  const [query, setQuery] = useState(SUGGESTIONS[0]);
  const [symbols, setSymbols] = useState("");
  const [depth, setDepth] = useState<"fast" | "standard" | "deep">("standard");
  const [kind, setKind] = useState<"research" | "strategy_lab">("research");
  const [starting, setStarting] = useState(false);
  const [tab, setTab] = useState<RightTab>("inspector");
  const [focusId, setFocusId] = useState<string | null>(null);
  const [showAllRuns, setShowAllRuns] = useState(false);
  const obs = useApi<Observability>("/api/agents/observability", [], { refreshMs: 20000 });

  const run = runtime.run;
  const agents = runtime.roster?.agents || [];
  const orchestratorName = runtime.roster?.orchestrator?.name || "Chief Intelligence Agent";
  const runActive = Boolean(run && ["queued", "running", "paused"].includes(run.status));
  const statusMeta = run ? STATUS_META[run.status] : null;

  /* Live 3D events: the canvas reads the persisted run plus newly arrived events. */
  const onSelect = useCallback((agentId: string) => {
    runtime.setSelectedAgentId(agentId);
    setFocusId(agentId);
    setTab("inspector");
  }, [runtime]);

  const onOverview = useCallback(() => {
    setFocusId(null);
    canvasRef.current?.resetView();
  }, []);

  /* Reset camera framing when the active run changes. */
  const runKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (run?.run_key !== runKeyRef.current) {
      runKeyRef.current = run?.run_key || null;
      setFocusId(null);
    }
  }, [run?.run_key]);

  const pickRun = useCallback((key: string) => {
    runtime.selectRun(key);
    setFocusId(null);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("run", key);
      window.history.replaceState(null, "", url.toString());
    }
  }, [runtime]);

  const launch = useCallback(async () => {
    const q = query.trim();
    if (!q) return;
    setStarting(true);
    try {
      const res = await runtime.startRun({
        query: q,
        symbols: symbols.split(/[,\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean),
        depth,
        kind,
      });
      setFocusId(null);
      canvasRef.current?.resetView();
      if (typeof window !== "undefined" && res?.run_key) {
        const url = new URL(window.location.href);
        url.searchParams.set("run", res.run_key);
        window.history.replaceState(null, "", url.toString());
      }
      obs.refetch();
    } catch {
      /* runtime.error is shown below */
    } finally {
      setStarting(false);
    }
  }, [query, symbols, depth, kind, runtime, obs]);

  const doAction = useCallback(async (action: "pause" | "resume" | "cancel" | "retry") => {
    try {
      await runtime.runAction(action);
      obs.refetch();
    } catch {
      /* runtime.error is shown */
    }
  }, [runtime, obs]);

  /* Keep the expanded selection valid. */
  useEffect(() => {
    if (focusId && focusId !== "orchestrator" && agents.length && !agents.some((a) => a.id === focusId)) setFocusId(null);
  }, [focusId, agents]);

  const runs = runtime.runs;
  const shownRuns = showAllRuns ? runs : runs.slice(0, 6);

  const strategyHint = useMemo(() => {
    if (!run) return null;
    const sr = (run.strategy_research && typeof run.strategy_research === "object" ? run.strategy_research : run.result_summary?.strategy_research) || null;
    return sr;
  }, [run]);

  const resultSummary = run?.result_summary || null;
  const confidence = resultSummary?.confidence;
  const confidenceObj = confidence && typeof confidence === "object" ? confidence : null;
  const stats = resultSummary?.stats || null;

  return (
    <div className="mx-auto w-full max-w-[1400px] space-y-4" data-testid="command-center">
      <Masthead
        kicker="AI Command Center"
        title={<>Autonomous multi-agent <span className="text-[#8ea9ff]">intelligence</span></>}
        subtitle="Twelve agents plan, research, challenge each other, backtest and report. Every station, packet and line on the timeline comes from a real persisted run — nothing is simulated."
        meta={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1.5" data-testid="transport-status">
              {runtime.transport === "online" ? <Wifi size={12} className="text-[#40d694]" /> : runtime.transport === "polling" ? <Wifi size={12} className="text-[#8ea9ff]" /> : runtime.transport === "connecting" ? <Loader2 size={12} className="animate-spin text-[#f5b83a]" /> : <WifiOff size={12} className="text-[#f6607c]" />}
              {transportLabel(runtime.transport)}
            </span>
            {obs.data && (
              <>
                <span className="text-white/20">·</span>
                <span>{obs.data.runs.total} runs</span>
                <span className="text-white/20">·</span>
                <span>{obs.data.tasks.completed} tasks completed</span>
                <span className="text-white/20">·</span>
                <span>{obs.data.monitors.enabled}/{obs.data.monitors.total} monitors active</span>
                <span className="text-white/20">·</span>
                <span className={obs.data.permissions.emergency_stop ? "text-[#ff8fae]" : obs.data.permissions.live_authorized ? "text-[#ffcf80]" : "text-[#a9b6d2]"}>
                  live execution: {obs.data.permissions.emergency_stop ? "emergency stop" : obs.data.permissions.live_authorized ? "authorized" : "off"}
                </span>
              </>
            )}
          </span>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/strategy-lab" className="inline-flex items-center gap-1.5 rounded-xl bg-[#8ea9ff] px-3.5 py-2 text-[12px] font-semibold text-[#05060c] transition-colors hover:bg-[#a8bcff]">
              <FlaskConical size={13} /> Open AI Strategy Lab
            </Link>
            <button type="button" onClick={() => { runtime.refreshRuns(); runtime.refreshRun(); obs.refetch(); }} className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.05] px-3 py-2 text-[12px] font-medium text-[#dce5fa] hover:bg-white/[0.09]" title="Refresh runs and observability">
              <RefreshCw size={13} className={runtime.runLoading ? "animate-spin" : ""} /> Refresh
            </button>
          </div>
        }
      />

      {/* Composer */}
      <section className="relative overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-br from-[#0a1222]/95 via-[#070c18]/95 to-[#0b1020]/95 p-4 shadow-[0_20px_60px_-30px_rgba(0,0,0,0.9)]" aria-label="Direct the Chief Intelligence Agent">
        <div className="pointer-events-none absolute -right-24 -top-28 h-72 w-72 rounded-full bg-[#a08fff]/12 blur-3xl" />
        <div className="relative">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="mission-query" className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.18em] text-[#8ea9ff]">
              <BrainCircuit size={13} /> Direct the {orchestratorName}
            </label>
            <span className="text-[10.5px] text-[#7c8aa8]">Task breakdown · parallel work · conflict checks · retries · consolidated report</span>
          </div>
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto]">
            <div className="min-w-0">
              <textarea
                id="mission-query"
                data-testid="mission-query"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                rows={2}
                maxLength={600}
                placeholder="Ask a research question or name a strategy task…"
                onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") void launch(); }}
                className="w-full resize-y rounded-xl border border-white/12 bg-black/35 px-3.5 py-2.5 text-[13px] leading-relaxed text-[#f0f4ff] placeholder:text-[#65728f] focus:border-[#8ea9ff]/55 focus:outline-none"
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {SUGGESTIONS.map((s) => (
                  <button key={s} type="button" onClick={() => setQuery(s)} className="max-w-full truncate rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-left text-[10.5px] text-[#b9c5e0] transition-colors hover:border-[#8ea9ff]/40 hover:text-[#eef3ff]" title={s}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-2 lg:w-[236px]">
              <input
                value={symbols}
                onChange={(e) => setSymbols(e.target.value)}
                placeholder="Focus symbols (optional): NVDA, AMD…"
                aria-label="Focus symbols"
                className="w-full rounded-lg border border-white/12 bg-black/35 px-2.5 py-2 text-[11.5px] text-[#eef3ff] placeholder:text-[#65728f] focus:border-[#8ea9ff]/55 focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[9.5px] font-semibold uppercase tracking-[0.12em] text-[#8391ae]">Kind
                  <select value={kind} onChange={(e) => setKind(e.target.value as "research" | "strategy_lab")} className="mt-1 w-full rounded-lg border border-white/12 bg-[#111626] px-2 py-1.5 text-[11.5px] font-medium normal-case tracking-normal text-[#eef3ff] focus:border-[#8ea9ff]/55 focus:outline-none">
                    <option value="research">Research mission</option>
                    <option value="strategy_lab">Strategy research</option>
                  </select>
                </label>
                <label className="text-[9.5px] font-semibold uppercase tracking-[0.12em] text-[#8391ae]">Depth
                  <select value={depth} onChange={(e) => setDepth(e.target.value as "fast" | "standard" | "deep")} className="mt-1 w-full rounded-lg border border-white/12 bg-[#111626] px-2 py-1.5 text-[11.5px] font-medium normal-case tracking-normal text-[#eef3ff] focus:border-[#8ea9ff]/55 focus:outline-none">
                    <option value="fast">Fast</option>
                    <option value="standard">Standard</option>
                    <option value="deep">Deep</option>
                  </select>
                </label>
              </div>
              <button
                type="button"
                data-testid="launch-mission"
                onClick={launch}
                disabled={starting || !query.trim()}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#8ea9ff] px-4 py-2.5 text-[12.5px] font-semibold text-[#05060c] transition-colors hover:bg-[#a8bcff] disabled:cursor-not-allowed disabled:opacity-45"
              >
                {starting ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                {starting ? "Dispatching…" : "Launch mission"}
              </button>
              <p className="text-[9.5px] leading-snug text-[#7c8aa8]">Runs inside your permissions. Research never places orders. Ctrl/⌘ + Enter to launch.</p>
            </div>
          </div>
          {runtime.error && (
            <p className="mt-3 flex items-start gap-2 rounded-lg border border-[#f6607c]/30 bg-[#f6607c]/10 px-3 py-2 text-[11.5px] leading-relaxed text-[#ffc2cf]" role="alert">
              <AlertTriangle size={13} className="mt-[1px] shrink-0" /> {runtime.error}
            </p>
          )}
        </div>
      </section>

      {/* Run history strip */}
      <section aria-label="Run history" className="rounded-2xl border border-white/8 bg-white/[0.02] p-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#8d9bb8]"><History size={11} />Mission log <span className="font-normal normal-case tracking-normal text-[#66738f]">· {runs.length} persisted runs</span></h2>
          {runs.length > 6 && (
            <button type="button" onClick={() => setShowAllRuns((v) => !v)} className="text-[10.5px] font-medium text-[#8ea9ff] hover:underline">{showAllRuns ? "Show recent" : `Show all (${runs.length})`}</button>
          )}
        </div>
        {!runtime.runsLoaded ? (
          <p className="flex items-center gap-2 py-1 text-[11.5px] text-[#8a98b5]"><Loader2 size={12} className="animate-spin" /> Loading run history…</p>
        ) : runs.length === 0 ? (
          <p className="py-1 text-[11.5px] text-[#8a98b5]">No runs yet. Launch a mission above. The Chief Intelligence Agent will break it down, dispatch specialists and save a report.</p>
        ) : (
          <div className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-3">
            {shownRuns.map((r) => {
              const selected = runtime.activeRunKey === r.run_key;
              const meta = STATUS_META[r.status] || { label: r.status, color: "#94a0ba" };
              return (
                <button
                  key={r.run_key}
                  type="button"
                  onClick={() => pickRun(r.run_key)}
                  aria-pressed={selected}
                  data-testid={`run-row-${r.run_key}`}
                  className={`group flex items-start gap-2 rounded-xl border px-2.5 py-2 text-left transition-colors ${selected ? "border-[#8ea9ff]/45 bg-[#8ea9ff]/[0.07]" : "border-white/8 bg-black/20 hover:border-white/20 hover:bg-white/[0.04]"}`}
                >
                  <span className="mt-[5px] h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: meta.color, boxShadow: selected ? `0 0 8px ${meta.color}` : undefined }} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-[11.5px] font-medium leading-snug text-[#e8eeff]">{r.query}</span>
                    </span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[9.5px] text-[#7c8aa8]">
                      <span className="uppercase tracking-[0.08em]" style={{ color: meta.color }}>{meta.label}</span>
                      <span>·</span><span>{r.kind === "strategy_lab" ? "strategy research" : r.kind === "monitor" ? "monitor run" : "research"}</span>
                      <span>·</span><span className="font-mono">{r.run_key}</span>
                      {r.created_at && (<><span>·</span><span>{relativeTime(r.created_at)}</span></>)}
                    </span>
                  </span>
                  <ChevronRight size={12} className={`mt-0.5 shrink-0 transition-transform ${selected ? "text-[#8ea9ff]" : "text-[#54617e] group-hover:translate-x-0.5"}`} />
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Canvas + side tabs */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_390px]">
        <div className="min-w-0 space-y-3">
          {/* 3D stage */}
          <section className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#03040c] shadow-[0_30px_80px_-40px_rgba(0,0,0,1)]" aria-label="3D Command Center">
            {/* Stage header */}
            <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-2 bg-gradient-to-b from-[#02030a]/95 via-[#02030a]/55 to-transparent p-3">
              <div className="pointer-events-auto min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  {run ? <RunStatusChip status={run.status} size="md" /> : <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.04] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#9aa8c6]"><Radar size={10} /> Standing by</span>}
                  {run && (
                    <>
                      <span className="rounded-full border border-white/10 bg-black/45 px-2 py-[3px] text-[9.5px] font-medium text-[#c5d0e8] backdrop-blur-sm">{run.kind === "strategy_lab" ? "Strategy research" : run.kind === "monitor" ? "Autonomous monitor" : "Research mission"}</span>
                      <span className="rounded-full border border-white/10 bg-black/45 px-2 py-[3px] font-mono text-[9.5px] text-[#9fb0cf] backdrop-blur-sm" data-testid="active-run-key">{run.run_key}</span>
                      {run.plan?.revision_round ? <span className="rounded-full border border-[#f5b83a]/35 bg-[#f5b83a]/10 px-2 py-[3px] text-[9.5px] font-semibold text-[#ffcf80]">Plan revision {run.plan.revision_round}</span> : null}
                    </>
                  )}
                </div>
                {run && <p className="mt-1 max-w-[440px] truncate text-[11.5px] font-medium text-[#dce5fa]" title={run.query}>{run.query}</p>}
              </div>
              <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-1.5">
                <button type="button" onClick={onOverview} className="rounded-lg border border-white/12 bg-black/50 px-2.5 py-1.5 text-[10.5px] font-medium text-[#c5d0e8] backdrop-blur-sm hover:border-white/25 hover:text-white" title="Return camera to overview">Overview</button>
                {run && ["running", "queued"].includes(run.status) && (
                  <>
                    <button type="button" onClick={() => doAction("pause")} disabled={runtime.busy === "pause"} className="inline-flex items-center gap-1 rounded-lg border border-[#f5b83a]/35 bg-[#f5b83a]/10 px-2.5 py-1.5 text-[10.5px] font-semibold text-[#ffd79a] backdrop-blur-sm hover:bg-[#f5b83a]/20 disabled:opacity-50" title="Pause run">{runtime.busy === "pause" ? <Loader2 size={11} className="animate-spin" /> : <Pause size={11} />} Pause</button>
                    <button type="button" onClick={() => doAction("cancel")} disabled={runtime.busy === "cancel"} className="inline-flex items-center gap-1 rounded-lg border border-[#f6607c]/35 bg-[#f6607c]/10 px-2.5 py-1.5 text-[10.5px] font-semibold text-[#ffc2cf] backdrop-blur-sm hover:bg-[#f6607c]/20 disabled:opacity-50" title="Cancel run">{runtime.busy === "cancel" ? <Loader2 size={11} className="animate-spin" /> : <Square size={10} />} Cancel</button>
                  </>
                )}
                {run?.status === "paused" && (
                  <>
                    <button type="button" onClick={() => doAction("resume")} disabled={runtime.busy === "resume"} className="inline-flex items-center gap-1 rounded-lg border border-[#8ea9ff]/40 bg-[#8ea9ff]/12 px-2.5 py-1.5 text-[10.5px] font-semibold text-[#c7d4ff] backdrop-blur-sm hover:bg-[#8ea9ff]/22 disabled:opacity-50" title="Resume run">{runtime.busy === "resume" ? <Loader2 size={11} className="animate-spin" /> : <Play size={11} />} Resume</button>
                    <button type="button" onClick={() => doAction("cancel")} disabled={runtime.busy === "cancel"} className="inline-flex items-center gap-1 rounded-lg border border-[#f6607c]/35 bg-[#f6607c]/10 px-2.5 py-1.5 text-[10.5px] font-semibold text-[#ffc2cf] backdrop-blur-sm hover:bg-[#f6607c]/20 disabled:opacity-50" title="Cancel run"><Square size={10} /> Cancel</button>
                  </>
                )}
                {run && ["failed", "cancelled"].includes(run.status) && (
                  <button type="button" onClick={() => doAction("retry")} disabled={runtime.busy === "retry"} className="inline-flex items-center gap-1 rounded-lg border border-[#8ea9ff]/40 bg-[#8ea9ff]/12 px-2.5 py-1.5 text-[10.5px] font-semibold text-[#c7d4ff] backdrop-blur-sm hover:bg-[#8ea9ff]/22 disabled:opacity-50" title="Retry unfinished tasks">{runtime.busy === "retry" ? <Loader2 size={11} className="animate-spin" /> : <RotateCcw size={11} />} Retry unfinished</button>
                )}
              </div>
            </div>

            <div className="relative h-[540px] w-full sm:h-[580px] lg:h-[620px]">
              <CommandCenterCanvas
                ref={canvasRef}
                agents={agents}
                orchestratorName={orchestratorName}
                run={run}
                liveEvents={runtime.liveEvents}
                selectedId={runtime.selectedAgentId}
                focusId={focusId}
                onSelect={onSelect}
                reducedMotion={reducedMotion}
              />
              {runtime.rosterLoading && !agents.length && (
                <div className="absolute inset-0 z-10 grid place-items-center bg-[#03040c]/70">
                  <p className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/60 px-3 py-2 text-[12px] text-[#c5d0e8]"><Loader2 size={13} className="animate-spin" /> Loading stations…</p>
                </div>
              )}
            </div>

            {/* Legend */}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-wrap items-end justify-between gap-2 bg-gradient-to-t from-[#02030a]/95 via-[#02030a]/55 to-transparent p-3">
              <div className="pointer-events-auto flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-white/8 bg-black/45 px-2.5 py-1.5 text-[9.5px] text-[#a9b6d2] backdrop-blur-sm">
                {[
                  ["#94a0ba", "Idle"], ["#8ea9ff", "Working"], ["#7a9cff", "Queued"], ["#40d694", "Done"], ["#f5b83a", "Retrying / paused"], ["#f6607c", "Error"], ["#b09bff", "Conflict arc"],
                ].map(([c, l]) => (
                  <span key={l} className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: c, boxShadow: `0 0 6px ${c}` }} />{l}</span>
                ))}
                <span className="hidden items-center gap-1.5 md:inline-flex"><span className="h-1.5 w-1.5 rotate-45 bg-white" />Live data packet</span>
              </div>
              <p className="pointer-events-none rounded-lg bg-black/35 px-2 py-1 text-[9.5px] text-[#8a98b5] backdrop-blur-sm">Drag to orbit · scroll to zoom · click a station to inspect</p>
            </div>
          </section>

          {/* Run summary / report strip */}
          {run && (
            <section className="rounded-2xl border border-white/8 bg-white/[0.025] p-3" aria-label="Run summary">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <div className="min-w-0">
                  <p className="text-[9.5px] font-semibold uppercase tracking-[0.16em] text-[#8391ae]">Mission result</p>
                  <p className="mt-0.5 truncate text-[13px] font-semibold text-[#eef3ff]">{resultSummary?.title || (runActive ? "Chief Intelligence Agent is coordinating the plan…" : run.status === "failed" ? "Run failed before a report was written" : run.status === "cancelled" ? "Run cancelled — completed tasks are kept" : run.query)}</p>
                </div>
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  {run.report_id && (
                    <Link href="/reports" className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.05] px-2.5 py-1.5 text-[11px] font-semibold text-[#dce5fa] hover:bg-white/[0.09]"><FileText size={12} /> Report #{run.report_id} <ArrowUpRight size={11} /></Link>
                  )}
                  {strategyHint && (
                    <Link href={`/strategy-lab?run=${encodeURIComponent(run.run_key)}`} className="inline-flex items-center gap-1.5 rounded-lg border border-[#8ea9ff]/40 bg-[#8ea9ff]/10 px-2.5 py-1.5 text-[11px] font-semibold text-[#c7d4ff] hover:bg-[#8ea9ff]/20"><FlaskConical size={12} /> Open in AI Strategy Lab <ArrowUpRight size={11} /></Link>
                  )}
                </div>
              </div>
              <div className="mt-2.5 flex flex-wrap gap-1.5 text-[10px] text-[#a9b6d2]">
                <span className="rounded-md border border-white/8 bg-black/20 px-2 py-1">Duration <span className="font-mono text-[#eef3ff]">{fmtDuration(run.duration_ms)}</span></span>
                {stats && (
                  <>
                    <span className="rounded-md border border-white/8 bg-black/20 px-2 py-1">Agents <span className="font-mono text-[#eef3ff]">{stats.agents ?? agents.length}</span></span>
                    <span className="rounded-md border border-white/8 bg-black/20 px-2 py-1">Tasks <span className="font-mono text-[#eef3ff]">{stats.tasks ?? (run.tasks || []).length}</span></span>
                    <span className="rounded-md border border-white/8 bg-black/20 px-2 py-1">Facts <span className="font-mono text-[#eef3ff]">{stats.facts ?? 0}</span></span>
                    <span className="rounded-md border border-white/8 bg-black/20 px-2 py-1">Citations <span className="font-mono text-[#eef3ff]">{stats.citations ?? 0}</span></span>
                    <span className="rounded-md border border-white/8 bg-black/20 px-2 py-1">Retries <span className="font-mono text-[#eef3ff]">{stats.retries ?? 0}</span></span>
                    <span className="rounded-md border border-white/8 bg-black/20 px-2 py-1">Agent messages <span className="font-mono text-[#eef3ff]">{stats.messages ?? (run.messages || []).length}</span></span>
                  </>
                )}
                {confidenceObj?.level && <span className="rounded-md border border-[#a08fff]/25 bg-[#a08fff]/10 px-2 py-1 text-[#c9bdff]">Confidence <span className="font-semibold text-[#e6dfff]">{String(confidenceObj.level)}</span>{typeof confidenceObj.score === "number" ? ` (${confidenceObj.score})` : ""}</span>}
                {(run.tasks || []).filter((t) => t.status === "failed").length > 0 && <span className="rounded-md border border-[#f6607c]/30 bg-[#f6607c]/10 px-2 py-1 text-[#ffc2cf]">{(run.tasks || []).filter((t) => t.status === "failed").length} failed task(s)</span>}
              </div>
              {Array.isArray(resultSummary?.warnings) && resultSummary!.warnings!.length > 0 && (
                <ul className="mt-2 list-disc space-y-0.5 rounded-lg border border-[#f5b83a]/20 bg-[#f5b83a]/[0.06] py-1.5 pl-7 pr-2 text-[10.5px] leading-snug text-[#ffd79a]">
                  {resultSummary!.warnings!.slice(0, 4).map((w, i) => <li key={i}>{w}</li>)}
                </ul>
              )}
              {run.error && <p className="mt-2 flex items-start gap-2 rounded-lg border border-[#f6607c]/25 bg-[#f6607c]/10 px-2.5 py-2 text-[11px] text-[#ffc2cf]"><AlertTriangle size={12} className="mt-[1px] shrink-0" />{run.error}</p>}
            </section>
          )}

          <MissionTimeline run={run} />
        </div>

        {/* Right rail */}
        <aside className="min-w-0">
          <div className="sticky top-[72px]">
            <div className="mb-2 grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-white/[0.03] p-1" role="tablist" aria-label="Command Center panels">
              {([
                ["inspector", "Inspector", ShieldCheck],
                ["permissions", "Permissions", Cog],
                ["monitors", "Monitors", Activity],
              ] as const).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  data-testid={`tab-${id}`}
                  onClick={() => setTab(id)}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-[11.5px] font-semibold transition-colors ${tab === id ? "bg-[#8ea9ff] text-[#05060c]" : "text-[#93a1bf] hover:bg-white/[0.05] hover:text-[#eef3ff]"}`}
                >
                  <Icon size={12} /> {label}
                  {id === "permissions" && runtime.permissions?.emergency_stop && <span className="h-1.5 w-1.5 rounded-full bg-[#f6607c]" aria-label="Emergency stop engaged" />}
                </button>
              ))}
            </div>
            <div className="max-h-[calc(100vh-140px)] overflow-y-auto pr-0.5" role="tabpanel">
              {tab === "inspector" && (
                <>
                  {/* Agent quick selector */}
                  <div className="mb-2 flex flex-wrap gap-1 rounded-xl border border-white/8 bg-white/[0.02] p-2">
                    <button
                      type="button"
                      onClick={() => onSelect("orchestrator")}
                      aria-pressed={runtime.selectedAgentId === "orchestrator"}
                      className={`rounded-md px-2 py-1 text-[10px] font-semibold transition-colors ${runtime.selectedAgentId === "orchestrator" ? "bg-[#a08fff]/25 text-[#d9d0ff]" : "text-[#8a98b5] hover:bg-white/[0.05] hover:text-[#dce5fa]"}`}
                    >
                      Chief
                    </button>
                    {agents.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => onSelect(a.id)}
                        aria-pressed={runtime.selectedAgentId === a.id}
                        title={a.name}
                        className={`rounded-md px-2 py-1 text-[10px] font-medium transition-colors ${runtime.selectedAgentId === a.id ? "text-[#0a0f14]" : "text-[#8a98b5] hover:bg-white/[0.05] hover:text-[#dce5fa]"}`}
                        style={runtime.selectedAgentId === a.id ? { backgroundColor: a.accent || "#8ea9ff" } : undefined}
                      >
                        {(a.short_name || a.name).replace("Intelligence", "").replace("Analysis", "").replace(" Agent", "").trim()}
                      </button>
                    ))}
                  </div>
                  <InspectorPanel runtime={runtime} agentId={runtime.selectedAgentId} onFocusAgent={(id) => { setFocusId(id); runtime.setSelectedAgentId(id); }} />
                </>
              )}
              {tab === "permissions" && <PermissionsPanel runtime={runtime} />}
              {tab === "monitors" && <MonitorsPanel runtime={runtime} />}
            </div>
          </div>
        </aside>
      </div>

      {/* Footer note */}
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-white/8 bg-black/20 px-3 py-2 text-[10.5px] text-[#7c8aa8]">
        <span className="inline-flex items-center gap-1.5"><ShieldCheck size={11} className="text-[#40d694]" />Research, paper and live stay separate.</span>
        <span className="inline-flex items-center gap-1.5"><Eye size={11} />The inspector shows structured outputs only — no private chain-of-thought.</span>
        <span className="inline-flex items-center gap-1.5"><Layers size={11} />Unverified AI interpretations are labelled and never become authoritative facts.</span>
        <span className="inline-flex items-center gap-1.5"><Clock size={11} />State survives reloads: runs, tasks, events and memory are persisted.</span>
      </p>
    </div>
  );
}
