"use client";

/**
 * AI Command Center — flagship visualization entry.
 *
 * Renders the live autonomous agent ecosystem (Chief + 11 specialists) in the
 * new 3D command environment. Every station state, pulse and label comes from
 * persisted /api/agents runs and realtime `kind: "agent"` events. Nothing here
 * simulates activity. Full mission control lives at /intelligence.
 */
import { useCallback, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, Bot, Crown, Loader2, Radio, Wrench } from "lucide-react";
import { VizPill, VizSurface, type VizExplainPrompt } from "@/components/viz/engine/VizSurface";
import CommandCenterCanvas, { type CommandCenterHandle } from "@/components/agents/CommandCenterCanvas";
import { useAgentRuntime } from "@/components/agents/useAgentRuntime";
import type { AgentTask, RunStatus } from "@/components/agents/types";
import { useScreenReporter } from "@/lib/screen";
import type { VizPageProps } from "@/lib/viz/types";
import { cn } from "@/lib/format";

const RUN_META: Record<RunStatus, { label: string; dot: string; tone: "neutral" | "accent" | "up" | "down" | "warn" }> = {
  queued: { label: "Queued", dot: "#7aa2ff", tone: "neutral" },
  running: { label: "Running", dot: "#c6f75a", tone: "accent" },
  paused: { label: "Paused", dot: "#ffb447", tone: "warn" },
  cancelled: { label: "Cancelled", dot: "#8fa5b8", tone: "neutral" },
  completed: { label: "Completed", dot: "#b8f24a", tone: "up" },
  failed: { label: "Failed", dot: "#ff5c8f", tone: "down" },
};

const TASK_META: Record<string, { label: string; color: string }> = {
  running: { label: "Working", color: "#c6f75a" },
  retrying: { label: "Retrying", color: "#ffb447" },
  queued: { label: "Queued", color: "#7aa2ff" },
  completed: { label: "Done", color: "#b8f24a" },
  failed: { label: "Error", color: "#ff5c8f" },
  cancelled: { label: "Cancelled", color: "#8fa5b8" },
  skipped: { label: "Skipped", color: "#8fa5b8" },
};

function agentTask(task?: AgentTask | null) {
  if (!task) return { label: "Idle", color: "#8fa5b8" };
  return TASK_META[task.status] ?? { label: task.status, color: "#8fa5b8" };
}

function fmtMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—";
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`;
}

function StatusPillDark({ label, color, pulse }: { label: string; color: string; pulse?: boolean }) {
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium"
      style={{ color, borderColor: `${color}55`, background: `${color}14` }}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", pulse && "animate-pulse")} style={{ background: color }} aria-hidden="true" />
      {label}
    </span>
  );
}

function StatusChip({ label, color }: { label: string; color: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line/80 bg-surface-2/50 px-2 py-0.5 text-[10px] font-medium text-ink">
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: color }} aria-hidden="true" />
      {label}
    </span>
  );
}

export default function AiUniversePage({ compact = false, className }: VizPageProps) {
  const runtime = useAgentRuntime();
  const canvasRef = useRef<CommandCenterHandle>(null);
  const [focusId, setFocusId] = useState<string | null>(null);

  const run = runtime.run;
  const agents = runtime.roster?.agents ?? [];
  const orchestratorName = runtime.roster?.orchestrator?.name ?? "Chief Intelligence Agent";
  const selectedId = runtime.selectedAgentId || "orchestrator";
  const meta = run ? RUN_META[run.status] : null;

  const tasks = run?.tasks ?? [];
  const tasksByAgent = useMemo(() => {
    const map: Record<string, AgentTask[]> = {};
    for (const t of tasks) (map[t.agent_id] ||= []).push(t);
    return map;
  }, [tasks]);
  const latestTask = useCallback(
    (agentId: string): AgentTask | null => {
      const list = tasksByAgent[agentId];
      return list && list.length ? list[list.length - 1] : null;
    },
    [tasksByAgent],
  );

  const activeNames = useMemo(
    () => agents.filter((a) => ["running", "retrying"].includes(latestTask(a.id)?.status ?? "")).map((a) => a.name),
    [agents, latestTask],
  );
  const doneCount = useMemo(
    () => agents.filter((a) => latestTask(a.id)?.status === "completed").length,
    [agents, latestTask],
  );
  const failedCount = useMemo(
    () => agents.filter((a) => latestTask(a.id)?.status === "failed").length,
    [agents, latestTask],
  );

  const focusAgent = selectedId !== "orchestrator" ? agents.find((a) => a.id === selectedId) ?? null : null;
  const focusTask = focusAgent ? latestTask(focusAgent.id) : null;
  const inspector = focusAgent ? runtime.inspector : null;

  const statusLine = useMemo(() => {
    if (!run) return "No mission selected · stations on standby";
    if (run.status === "running" || run.status === "queued") {
      return `${meta?.label ?? "Running"} · ${doneCount} of ${tasks.length || 0} tasks complete${activeNames.length ? ` · ${activeNames.length} working` : ""}`;
    }
    if (run.status === "completed") return `Completed · ${run.result_summary?.title ?? run.query}`;
    if (run.status === "failed") return `Failed · ${run.error ?? "see run log"}`;
    if (run.status === "paused") return `Paused · ${doneCount} of ${tasks.length || 0} tasks complete`;
    return `${meta?.label ?? run.status} · ${run.query}`;
  }, [run, meta, doneCount, tasks.length, activeNames.length]);

  const selectAgent = useCallback(
    (agentId: string) => {
      runtime.setSelectedAgentId(agentId);
      setFocusId(agentId);
    },
    [runtime.setSelectedAgentId],
  );

  const overview = useCallback(() => {
    setFocusId(null);
    canvasRef.current?.resetView();
  }, []);

  const pickRun = useCallback(
    (key: string) => {
      runtime.selectRun(key);
      overview();
      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        url.searchParams.set("run", key);
        window.history.replaceState(null, "", url.toString());
      }
    },
    [runtime.selectRun, overview],
  );

  useScreenReporter(
    "viz-ai-universe",
    useMemo(
      () => ({
        visualization: "AI Command Center — live agent ecosystem",
        layers: activeNames.length ? activeNames : undefined,
        filters: run ? [`Run: ${run.run_key}`, `Kind: ${run.kind}`] : undefined,
        period: run ? `${meta?.label ?? run.status} mission` : "Standby",
        data_source: `Persisted agent runs · transport ${runtime.transport}`,
        note:
          `${statusLine}` +
          (run?.query ? ` · Question: "${run.query.slice(0, 160)}"` : "") +
          (run?.result_summary?.confidence ? ` · Evidence confidence ${typeof run.result_summary.confidence === "string" ? run.result_summary.confidence : `${run.result_summary.confidence.level ?? ""} ${run.result_summary.confidence.score ?? ""}`}` : ""),
      }),
      [activeNames, run, meta, runtime.transport, statusLine],
    ),
  );

  const explainPrompts: VizExplainPrompt[] = useMemo(
    () => [
      {
        label: "Explain what the agents are doing right now",
        prompt:
          `Explain what the AI agents are doing right now in the AI Command Center. Current real state: ${statusLine}.` +
          (run ? ` Mission: "${run.query}" (run ${run.run_key}, status ${run.status}).` : "") +
          ` Working agents: ${activeNames.length ? activeNames.join(", ") : "none"}.` +
          " Use only this run state. If no mission is active, say the stations are on standby and do not invent activity.",
      },
      {
        label: "Which specialists contribute to this mission?",
        prompt: run
          ? `For mission "${run.query}" (${run.kind}), explain which of the 12 agents contributed, which tasks completed or failed, and what each specialist's structured output covers. List failed tasks honestly.`
          : "Describe the 12-agent structure of the AI Command Center: the Chief coordinator and the 11 specialists, what each is responsible for and which tools each uses. Say that no mission is currently selected.",
      },
      {
        label: "Summarise the selected run",
        prompt: run
          ? `Summarise run ${run.run_key} ("${run.query}", status ${run.status}). Tasks: ${tasks.length}; completed agent tasks: ${doneCount}; failed: ${failedCount}.` +
            (run.result_summary?.stats ? ` Stats: ${JSON.stringify(run.result_summary.stats)}.` : "") +
            (run.report_id ? ` Report #${run.report_id} is saved.` : "") +
            " State the main findings, conflicts and next checks from the persisted data only."
          : "No mission is selected. Explain how a mission runs: planning, parallel specialist tasks, risk challenge, synthesis and saved report.",
      },
    ],
    [statusLine, run, activeNames, tasks.length, doneCount, failedCount],
  );

  /* ── WebGL-off fallback: same live data as a list ─────────────────────────── */
  const fallback = (
    <div className="h-full overflow-auto p-4">
      <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#7f93a8]">The 3D command center needs WebGL</p>
      <p className="mt-1 text-[12px] leading-relaxed text-[#a7b9c9]">Station state below is still live from persisted runs. No activity is simulated.</p>
      <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
        {agents.map((agent) => {
          const st = agentTask(latestTask(agent.id));
          return (
            <li key={agent.id} className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-[11.5px] text-[#dbe5ed]">
              <span className="truncate">{agent.name}</span>
              <StatusPillDark label={st.label} color={st.color} />
            </li>
          );
        })}
      </ul>
    </div>
  );

  const surface = (
    <VizSurface
      vizId="ai-universe"
      title="AI Command Center"
      kicker="AI · Autonomous agent ecosystem"
      compact={compact}
      stageClassName={compact ? undefined : "h-[480px] sm:h-[560px] lg:h-[600px]"}
      meta={
        <>
          <VizPill tone={meta?.tone ?? "neutral"} title={statusLine}>
            <span className={cn("h-1.5 w-1.5 rounded-full", run?.status === "running" && "animate-pulse")} style={{ background: meta?.dot ?? "#8fa5b8" }} aria-hidden="true" />
            {meta?.label ?? "Standby"}
          </VizPill>
          {!compact && <VizPill title="Agents registered in this runtime">{agents.length || 11} specialists · 1 chief</VizPill>}
        </>
      }
      controls={
        !compact ? (
          <>
            <span className="inline-flex items-center gap-1.5 text-[10.5px] text-[#8fa5b8]">
              {runtime.transport === "online" ? <Radio size={12} className="text-[#b8f24a]" /> : runtime.transport === "connecting" ? <Loader2 size={12} className="animate-spin" /> : <Radio size={12} className="text-[#ffb447]" />}
              {runtime.transport === "online"
                ? "Realtime channel online"
                : runtime.transport === "polling"
                ? "Live via HTTP polling"
                : runtime.transport === "connecting"
                ? "Connecting transport…"
                : "Transport offline — persisted state only"}
            </span>
            <span className="text-[10.5px] text-[#8fa5b8]">Click a station to inspect it · drag to orbit</span>
            <Link
              href={run ? `/intelligence?run=${encodeURIComponent(run.run_key)}` : "/intelligence"}
              className="ml-auto inline-flex items-center gap-1 rounded-lg border border-[#c6f75a]/35 bg-[#c6f75a]/[0.08] px-2.5 py-1 text-[11px] font-medium text-[#d6f7a0] transition-colors hover:border-[#c6f75a]/60 hover:bg-[#c6f75a]/[0.14]"
            >
              Open full Command Center <ArrowUpRight size={11} />
            </Link>
          </>
        ) : undefined
      }
      explainPrompts={explainPrompts}
      fallback={fallback}
      onResetView={overview}
    >
      {({ reducedMotion }) => (
        <div className="relative h-full w-full overflow-hidden bg-[#02030a]">
          {runtime.rosterLoading && !agents.length && (
            <div className="absolute inset-0 z-10 grid place-items-center text-[12px] text-[#93a6ba]" role="status">
              <span className="inline-flex items-center gap-2">
                <Loader2 size={15} className="animate-spin" /> Loading agent roster…
              </span>
            </div>
          )}

          {!runtime.rosterLoading && runtime.rosterError && !agents.length && (
            <div className="absolute inset-0 z-10 grid place-items-center px-6 text-center">
              <div>
                <p className="text-[13px] font-medium text-[#e9eff4]">Agent roster unavailable</p>
                <p className="mt-1 max-w-sm text-[12px] leading-relaxed text-[#93a6ba]">{runtime.rosterError}</p>
              </div>
            </div>
          )}

          {agents.length > 0 && (
            <>
              <CommandCenterCanvas
                ref={canvasRef}
                agents={agents}
                orchestratorName={orchestratorName}
                run={run}
                liveEvents={runtime.liveEvents}
                selectedId={selectedId}
                focusId={focusId}
                onSelect={selectAgent}
                reducedMotion={reducedMotion}
              />

              {/* Top-left live mission read-out */}
              <div className="pointer-events-none absolute left-3 top-3 z-20 max-w-[calc(100%-1.5rem)] sm:max-w-[min(460px,62%)]">
                <div className="inline-flex max-w-full items-center gap-2 rounded-xl border border-white/10 bg-[#04070f]/80 px-2.5 py-1.5 text-[11px] text-[#dbe5ed] shadow-lg backdrop-blur-md">
                  <span
                    className={cn("h-2 w-2 shrink-0 rounded-full", run?.status === "running" && "animate-pulse")}
                    style={{ background: meta?.dot ?? "#8fa5b8" }}
                    aria-hidden="true"
                  />
                  <span className="truncate font-medium">{statusLine}</span>
                </div>
                {run && !compact && (
                  <div className="mt-1 inline-block max-w-full truncate rounded-lg border border-white/10 bg-[#04070f]/70 px-2 py-1 text-[10px] text-[#a9bac9] backdrop-blur-md" title={run.query}>
                    {run.run_key} · {run.kind.replace(/_/g, " ")} · {run.query}
                  </div>
                )}
                {!run && !compact && (
                  <div className="mt-1 inline-block rounded-lg border border-white/10 bg-[#04070f]/70 px-2 py-1 text-[10px] text-[#a9bac9] backdrop-blur-md">
                    Stations wake only when a real mission runs.
                  </div>
                )}
              </div>

              {/* Top-right view control */}
              <div className="pointer-events-auto absolute right-3 top-3 z-20 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={overview}
                  className="rounded-lg border border-white/12 bg-black/50 px-2.5 py-1.5 text-[10.5px] font-medium text-[#c5d0e8] backdrop-blur-sm transition-colors hover:border-white/25 hover:text-white"
                >
                  Overview
                </button>
              </div>

              {/* Bottom-left legend */}
              {!compact && (
                <div className="pointer-events-none absolute bottom-3 left-3 z-20 hidden rounded-lg border border-white/10 bg-[#04070f]/72 px-2.5 py-2 text-[9.5px] leading-relaxed text-[#9fb0c8] backdrop-blur-md md:block">
                  <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full" style={{ background: "#c6f75a" }} /> Working</span>
                    <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full" style={{ background: "#7aa2ff" }} /> Queued</span>
                    <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full" style={{ background: "#b8f24a" }} /> Done</span>
                    <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full" style={{ background: "#ffb447" }} /> Retrying</span>
                    <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full" style={{ background: "#ff5c8f" }} /> Error</span>
                  </span>
                </div>
              )}

              {/* Bottom-right selected station chip */}
              {focusAgent && (
                <div className="pointer-events-none absolute bottom-3 right-3 z-20 max-w-[62%]">
                  <div className="rounded-lg border border-white/12 bg-[#04070f]/82 px-2.5 py-1.5 text-right text-[10px] text-[#c9d7e3] backdrop-blur-md">
                    <span className="font-medium text-white">{focusAgent.name}</span>
                    <span className="mx-1.5 text-[#5f7288]">·</span>
                    <span style={{ color: agentTask(focusTask).color }}>{agentTask(focusTask).label}</span>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </VizSurface>
  );

  if (compact) {
    return <div className={cn("h-full min-h-0", className)}>{surface}</div>;
  }

  const recentRuns = runtime.runs.slice(0, 6);

  return (
    <div className={cn("space-y-5", className)}>
      {surface}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,0.7fr)]">
        {/* Roster: 12 live stations */}
        <section className="card p-4 sm:p-5" aria-label="Agent roster">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <p className="kicker">Specialists</p>
              <h2 className="mt-0.5 font-display text-[1.35rem] leading-tight">Twelve agents, one command structure</h2>
            </div>
            <span className="text-[11px] text-muted">
              {run ? `${doneCount} done · ${activeNames.length} working · ${failedCount} failed` : `${agents.length} registered`}
            </span>
          </div>
          <p className="mt-1.5 max-w-2xl text-[12.5px] leading-relaxed text-muted">
            Select an agent to move the camera to its station and load its structured record. Status reflects the selected mission only.
          </p>

          <div className="mt-4 grid gap-2.5 sm:grid-cols-2 2xl:grid-cols-3">
            {agents.map((agent) => {
              const task = latestTask(agent.id);
              const st = agentTask(task);
              const active = selectedId === agent.id;
              const headline = task?.summary?.headline || task?.title || null;
              return (
                <button
                  key={agent.id}
                  type="button"
                  onClick={() => selectAgent(agent.id)}
                  aria-pressed={active}
                  className={cn(
                    "flex h-full flex-col rounded-xl border p-3 text-left transition-colors",
                    active ? "border-accent/55 bg-accent/[0.06]" : "border-line/70 bg-surface/40 hover:border-accent/35 hover:bg-surface-2/40",
                  )}
                >
                  <span className="flex items-start justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border border-line/80 bg-surface-2/60" style={{ color: agent.accent || "#c6f75a" }}>
                        <Bot size={14} />
                      </span>
                      <span className="truncate text-[12.5px] font-medium text-ink">{agent.name.replace(/ Agent$/, "")}</span>
                    </span>
                    <StatusChip label={st.label} color={st.color} />
                  </span>
                  <span className="mt-2 line-clamp-2 text-[11.5px] leading-snug text-muted">{agent.role}</span>
                  {headline && <span className="mt-2 line-clamp-2 text-[11.5px] leading-snug text-ink/85">{headline}</span>}
                  <span className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-2.5 text-[10px] text-muted">
                    <span className="inline-flex items-center gap-1">
                      <Wrench size={10} /> {agent.tools?.length ?? 0} tools
                    </span>
                    {task && task.status === "completed" && <span className="num">{fmtMs(task.duration_ms)}</span>}
                    {task?.summary?.facts != null && task.status === "completed" && <span className="num">{task.summary.facts} facts</span>}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        <div className="space-y-5">
          {/* Inspector */}
          <section className="card p-4 sm:p-5" aria-label="Selected agent record">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <p className="kicker">{focusAgent ? "Agent record" : "Coordinator"}</p>
                <h2 className="mt-0.5 font-display text-[1.3rem] leading-tight">{focusAgent ? focusAgent.name : "Chief Intelligence Agent"}</h2>
              </div>
              {focusAgent ? (
                <Link href={`/intelligence?run=${encodeURIComponent(run?.run_key ?? "")}`} className="btn btn-sm">
                  Inspect in Command Center <ArrowUpRight size={12} />
                </Link>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
                  <Crown size={12} className="text-accent" /> Coordinates every mission
                </span>
              )}
            </div>

            {!focusAgent ? (
              <div className="mt-3 space-y-3">
                <p className="text-[12.5px] leading-relaxed text-muted">
                  The Chief plans the mission, assigns specialists, routes shared evidence and checks conflicts before synthesis. It never bypasses
                  your permissions and cannot place orders without explicit authorization.
                </p>
                {run ? (
                  <dl className="grid grid-cols-2 gap-2 text-[11.5px] sm:grid-cols-4">
                    <div className="rounded-lg border border-line/70 bg-surface/40 px-2.5 py-2">
                      <dt className="text-[10px] uppercase tracking-[0.12em] text-muted">Status</dt>
                      <dd className="mt-0.5 font-medium capitalize text-ink">{run.status}</dd>
                    </div>
                    <div className="rounded-lg border border-line/70 bg-surface/40 px-2.5 py-2">
                      <dt className="text-[10px] uppercase tracking-[0.12em] text-muted">Tasks</dt>
                      <dd className="num mt-0.5 font-medium text-ink">{tasks.length}</dd>
                    </div>
                    <div className="rounded-lg border border-line/70 bg-surface/40 px-2.5 py-2">
                      <dt className="text-[10px] uppercase tracking-[0.12em] text-muted">Messages</dt>
                      <dd className="num mt-0.5 font-medium text-ink">{run.messages?.length ?? 0}</dd>
                    </div>
                    <div className="rounded-lg border border-line/70 bg-surface/40 px-2.5 py-2">
                      <dt className="text-[10px] uppercase tracking-[0.12em] text-muted">Conflicts</dt>
                      <dd className="num mt-0.5 font-medium text-ink">{run.conflicts?.length ?? 0}</dd>
                    </div>
                  </dl>
                ) : (
                  <p className="rounded-lg border border-line/70 bg-surface/40 px-3 py-2 text-[11.5px] text-muted">Select a mission from the history or launch one in the Command Center.</p>
                )}
                {run?.decisions?.length ? (
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">Coordination decisions</p>
                    <ul className="mt-1.5 space-y-1.5">
                      {run.decisions.slice(-4).map((d, i) => (
                        <li key={i} className="rounded-lg border border-line/60 bg-surface/30 px-2.5 py-1.5 text-[11px] leading-snug text-muted">
                          <span className="font-medium text-ink">{d.decision}</span> — {d.reason}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {run?.result_summary?.confidence && typeof run.result_summary.confidence === "object" && (
                  <p className="text-[11.5px] text-muted">
                    Evidence confidence: <span className="font-medium text-ink">{run.result_summary.confidence.level ?? "n/a"}</span> ({run.result_summary.confidence.score ?? "n/a"})
                  </p>
                )}
              </div>
            ) : (
              <div className="mt-3 space-y-3">
                <p className="text-[12.5px] leading-relaxed text-muted">{focusAgent.role}</p>

                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusChip label={agentTask(focusTask).label} color={agentTask(focusTask).color} />
                  {focusTask?.summary?.stance && <span className="chip text-[10px] capitalize">{String(focusTask.summary.stance).replace(/_/g, " ")}</span>}
                  {focusTask?.summary?.facts != null && <span className="num text-[11px] text-muted">{focusTask.summary.facts} facts</span>}
                  {focusTask?.duration_ms != null && <span className="num text-[11px] text-muted">{fmtMs(focusTask.duration_ms)}</span>}
                </div>

                {focusTask?.summary?.headline && <p className="rounded-lg border border-line/70 bg-surface-2/40 px-3 py-2 text-[12px] leading-relaxed text-ink/90">{focusTask.summary.headline}</p>}
                {focusTask?.error && <p className="rounded-lg border border-down/35 bg-down/[0.06] px-3 py-2 text-[11.5px] leading-relaxed text-down">{focusTask.error}</p>}

                {focusAgent.tools?.length ? (
                  <div>
                    <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">Tools</p>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {focusAgent.tools.map((tool) => (
                        <span key={tool} className="rounded-md border border-line/70 bg-surface/40 px-1.5 py-0.5 text-[10px] text-muted">{tool}</span>
                      ))}
                    </div>
                  </div>
                ) : null}

                {runtime.inspectorLoading && !inspector ? (
                  <div className="flex items-center gap-2 text-[11.5px] text-muted">
                    <Loader2 size={13} className="animate-spin" /> Loading agent record…
                  </div>
                ) : inspector ? (
                  <>
                    <dl className="grid grid-cols-2 gap-2 text-[11.5px] sm:grid-cols-4">
                      <div className="rounded-lg border border-line/70 bg-surface/40 px-2.5 py-2">
                        <dt className="text-[10px] uppercase tracking-[0.12em] text-muted">Tasks</dt>
                        <dd className="num mt-0.5 font-medium text-ink">{inspector.stats.tasks_total}</dd>
                      </div>
                      <div className="rounded-lg border border-line/70 bg-surface/40 px-2.5 py-2">
                        <dt className="text-[10px] uppercase tracking-[0.12em] text-muted">Success</dt>
                        <dd className="num mt-0.5 font-medium text-ink">{inspector.stats.success_rate_pct}%</dd>
                      </div>
                      <div className="rounded-lg border border-line/70 bg-surface/40 px-2.5 py-2">
                        <dt className="text-[10px] uppercase tracking-[0.12em] text-muted">Avg time</dt>
                        <dd className="num mt-0.5 font-medium text-ink">{fmtMs(inspector.stats.avg_duration_ms)}</dd>
                      </div>
                      <div className="rounded-lg border border-line/70 bg-surface/40 px-2.5 py-2">
                        <dt className="text-[10px] uppercase tracking-[0.12em] text-muted">Memory</dt>
                        <dd className="num mt-0.5 font-medium text-ink">{inspector.memory?.length ?? 0}</dd>
                      </div>
                    </dl>
                    {inspector.recent_tasks?.length ? (
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">Recent tasks</p>
                        <ul className="mt-1.5 space-y-1.5">
                          {inspector.recent_tasks.slice(0, 4).map((t) => {
                            const st = TASK_META[t.status] ?? { label: t.status, color: "#8fa5b8" };
                            return (
                              <li key={t.task_id} className="rounded-lg border border-line/60 bg-surface/30 px-2.5 py-2 text-[11px] leading-snug">
                                <span className="flex items-start justify-between gap-2">
                                  <span className="font-medium text-ink">{t.title}</span>
                                  <StatusChip label={st.label} color={st.color} />
                                </span>
                                {t.headline && <span className="mt-1 block text-muted">{t.headline}</span>}
                                <span className="num mt-1 block text-[10px] text-muted">{t.run_key} · {fmtMs(t.duration_ms)}</span>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <p className="text-[11.5px] text-muted">No persisted record for this agent yet. Its station shows live status from the current mission.</p>
                )}
              </div>
            )}
          </section>

          {/* Run history */}
          <section className="card p-4 sm:p-5" aria-label="Mission history">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <p className="kicker">Mission history</p>
                <h2 className="mt-0.5 font-display text-[1.25rem] leading-tight">Recent runs</h2>
              </div>
              <Link href="/intelligence" className="link inline-flex items-center gap-1 text-[11.5px]">
                New mission <ArrowUpRight size={11} />
              </Link>
            </div>
            {!runtime.runsLoaded ? (
              <div className="mt-3 space-y-2">
                <div className="skeleton h-10 rounded-lg" />
                <div className="skeleton h-10 rounded-lg" />
              </div>
            ) : recentRuns.length === 0 ? (
              <p className="mt-2 text-[12px] leading-relaxed text-muted">No missions have been run yet. The Command Center can start one; every station then fills from real tasks.</p>
            ) : (
              <ul className="mt-3 space-y-1.5">
                {recentRuns.map((r) => {
                  const rm = RUN_META[r.status] ?? RUN_META.queued;
                  const active = r.run_key === runtime.activeRunKey;
                  return (
                    <li key={r.run_key}>
                      <button
                        type="button"
                        onClick={() => pickRun(r.run_key)}
                        aria-pressed={active}
                        className={cn(
                          "flex w-full items-start gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors",
                          active ? "border-accent/50 bg-accent/[0.05]" : "border-line/70 bg-surface/30 hover:border-accent/30 hover:bg-surface-2/40",
                        )}
                      >
                        <span className={cn("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", r.status === "running" && "animate-pulse")} style={{ background: rm.dot }} aria-hidden="true" />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center justify-between gap-2">
                            <span className="truncate text-[11.5px] font-medium text-ink">{r.kind === "strategy_lab" ? "Strategy Lab" : r.kind === "monitor" ? "Monitor" : "Research"} · {r.query}</span>
                            <span className="shrink-0 text-[10px] text-muted">{rm.label}</span>
                          </span>
                          <span className="num mt-0.5 block text-[10px] text-muted">
                            {r.run_key}
                            {r.duration_ms != null ? ` · ${fmtMs(r.duration_ms)}` : ""}
                            {r.report_id ? ` · report #${r.report_id}` : ""}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line/70 bg-surface/40 px-4 py-3">
        <p className="max-w-2xl text-[12px] leading-relaxed text-muted">
          This view is read-only. Start, pause, resume or cancel missions, tune agent permissions and create monitors in the Command Center. Strategy
          research, backtests and paper experiments live in the Strategy Lab.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/intelligence" className="btn btn-primary btn-sm">
            Open Command Center <ArrowUpRight size={12} />
          </Link>
          <Link href="/strategy-lab" className="btn btn-sm">
            AI Strategy Lab <ArrowUpRight size={12} />
          </Link>
        </div>
      </div>
    </div>
  );
}
