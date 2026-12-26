"use client";

/**
 * Inspector — identity, inputs, data sources, tools, structured results,
 * errors, stats, controls, config, task history and memory for one agent.
 * Everything shown comes from the backend inspector endpoint or the persisted
 * run (tasks, events, decisions). No private chain-of-thought is displayed.
 */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle, BookOpen, BrainCircuit, CheckCircle2, ChevronRight, Clock, Cog, Database, FileText, History,
  Loader2, PlayCircle, RotateCcw, Send, ShieldCheck, Sparkles, Wrench, XCircle,
} from "lucide-react";
import type { AgentRuntime } from "./useAgentRuntime";
import type { AgentMeta, AgentTask, Fact, Calculation } from "./types";

const STATUS_COLOR: Record<string, string> = {
  running: "#8ea9ff", retrying: "#f5b83a", queued: "#7a9cff", completed: "#40d694", failed: "#f6607c", cancelled: "#94a0ba", skipped: "#94a0ba", idle: "#94a0ba",
};

function Section({ title, icon, children, right }: { title: string; icon?: React.ReactNode; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-white/8 bg-white/[0.025] p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#8d9bb8]">{icon}{title}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}

function KV({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 py-[3px] text-[11.5px]">
      <span className="shrink-0 text-[#8391ae]">{k}</span>
      <span className="min-w-0 break-words text-right font-medium text-[#e8eeff]">{v}</span>
    </div>
  );
}

function fmtMs(v: number | null | undefined): string {
  if (v === null || v === undefined) return "—";
  return v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${Math.round(v)} ms`;
}

function stanceHex(stance: string | null | undefined): string {
  switch ((stance || "").toLowerCase()) {
    case "bullish": return "#40d694";
    case "bearish": return "#f6607c";
    case "cautious": return "#f5b83a";
    case "mixed": return "#a08fff";
    case "neutral": return "#6096ff";
    default: return "#8ea9ff";
  }
}

function TaskBadge({ status }: { status: string }) {
  const c = STATUS_COLOR[status] || "#94a0ba";
  return (
    <span className="inline-flex items-center gap-1 rounded-full px-1.5 py-[2px] text-[9.5px] font-semibold uppercase tracking-[0.08em]" style={{ color: c, backgroundColor: `${c}1a`, border: `1px solid ${c}33` }}>
      {status === "running" || status === "retrying" ? <Loader2 size={9} className="animate-spin" /> : status === "completed" ? <CheckCircle2 size={9} /> : status === "failed" ? <XCircle size={9} /> : <Clock size={9} />}
      {status}
    </span>
  );
}

export function InspectorPanel({ runtime, agentId, onFocusAgent }: { runtime: AgentRuntime; agentId: string; onFocusAgent?: (id: string) => void }) {
  const roster = runtime.roster;
  const meta: AgentMeta | undefined = agentId === "orchestrator" ? roster?.orchestrator : roster?.agents.find((a) => a.id === agentId);
  const inspector = runtime.inspector && runtime.inspector.agent?.id === agentId ? runtime.inspector : null;
  const run = runtime.run;
  const [instruction, setInstruction] = useState("");
  const [symbols, setSymbols] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [float, setFloat] = useState<string>("");
  const [cfg, setCfg] = useState({ retries: 1, timeout_s: 25, verbosity: "standard", model_route: "auto" });

  useEffect(() => {
    setInstruction("");
    setSymbols("");
    setNote(null);
  }, [agentId]);

  useEffect(() => {
    if (inspector?.config) {
      setCfg({
        retries: Number(inspector.config.retries ?? 1),
        timeout_s: Number(inspector.config.timeout_s ?? 25),
        verbosity: String(inspector.config.verbosity ?? "standard"),
        model_route: String(inspector.config.model_route ?? "auto"),
      });
      setFloat(inspector.config.model_route === "provider" && inspector.config.llm_model ? String(inspector.config.llm_model) : "");
    }
  }, [inspector?.agent?.id, inspector?.config]);

  const runTasks = useMemo(() => {
    const all = run?.tasks || [];
    const mine = agentId === "orchestrator" ? all : all.filter((t) => t.agent_id === agentId);
    return [...mine].sort((a, b) => a.order_index - b.order_index);
  }, [run?.tasks, agentId]);

  const activeTask: AgentTask | undefined = useMemo(() => {
    const running = runTasks.find((t) => t.status === "running" || t.status === "retrying");
    if (running) return running;
    const queued = runTasks.find((t) => t.status === "queued");
    if (queued) return queued;
    return [...runTasks].reverse().find((t) => t.status === "failed") || [...runTasks].reverse()[0];
  }, [runTasks]);

  /* For the orchestrator, prefer its own synthesis task output when it exists. */
  const focusTask: AgentTask | undefined = useMemo(() => {
    if (agentId !== "orchestrator") return activeTask;
    const own = runTasks.filter((t) => t.agent_id === "orchestrator");
    const failed = own.find((t) => t.status === "failed");
    const done = [...own].reverse().find((t) => t.status === "completed");
    return failed || done || activeTask;
  }, [agentId, activeTask, runTasks]);

  const out = (focusTask?.output || {}) as Record<string, any>;
  const facts: Fact[] = Array.isArray(out.facts) ? out.facts : [];
  const calcs: Calculation[] = Array.isArray(out.calculations) ? out.calculations : [];
  const interpretations: string[] = Array.isArray(out.interpretations) ? out.interpretations : [];
  const risks: string[] = Array.isArray(out.risks) ? out.risks : [];
  const limitations: string[] = Array.isArray(out.limitations) ? out.limitations : [];
  const failedTasks = runTasks.filter((t) => t.status === "failed");
  const stateColor = agentId === "orchestrator"
    ? run?.status === "running" ? "#8ea9ff" : run?.status === "completed" ? "#40d694" : run?.status === "failed" || run?.status === "cancelled" ? "#f6607c" : run?.status === "paused" ? "#f5b83a" : "#94a0ba"
    : activeTask ? STATUS_COLOR[activeTask.status] || "#94a0ba" : "#94a0ba";
  const stateLabel = agentId === "orchestrator"
    ? (run ? run.status : "idle")
    : activeTask ? activeTask.status : "idle";
  const accent = meta?.accent || "#a08fff";
  const stats = inspector?.stats;

  const submitAssign = async () => {
    if (!instruction.trim()) return;
    try {
      const syms = symbols.split(/[,\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean);
      await runtime.assignTask(agentId, instruction.trim(), syms);
      setInstruction("");
      setSymbols("");
      setNote("Task assigned. A new run was created and the agent is working.");
      onFocusAgent?.(agentId);
    } catch {
      setNote(null);
    }
  };

  const saveConfig = async () => {
    try {
      await runtime.updateAgentConfig(agentId, {
        retries: Math.max(0, Math.min(3, Math.round(Number(cfg.retries) || 0))),
        timeout_s: Math.max(3, Math.min(120, Number(cfg.timeout_s) || 25)),
        verbosity: cfg.verbosity,
        model_route: cfg.model_route,
      });
      setNote("Configuration saved.");
      runtime.refreshInspector();
    } catch {
      setNote(null);
    }
  };

  return (
    <div className="space-y-3">
      {/* Identity */}
      <div className="rounded-xl border border-white/10 bg-gradient-to-br from-white/[0.06] to-transparent p-3">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border" style={{ borderColor: `${accent}55`, backgroundColor: `${accent}18`, color: accent }}>
            {agentId === "orchestrator" ? <BrainCircuit size={17} /> : <Sparkles size={16} />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[14px] font-semibold leading-tight text-[#f2f5ff]">{meta?.name || (inspector?.agent?.name ?? agentId)}</h2>
              <span className="inline-flex items-center gap-1 rounded-full px-2 py-[2px] text-[9.5px] font-semibold uppercase tracking-[0.1em]" style={{ color: stateColor, backgroundColor: `${stateColor}18`, border: `1px solid ${stateColor}3a` }}>
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: stateColor }} />{stateLabel}
              </span>
            </div>
            <p className="mt-1 text-[11.5px] leading-snug text-[#93a1bf]">{meta?.role || inspector?.agent?.role || "Agent"}</p>
            <div className="mt-1.5 flex flex-wrap gap-1.5 text-[10px] text-[#8a98b5]">
              <span className="rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-[2px]">{agentId === "orchestrator" ? "Orchestrator" : `Station · ${meta?.station || agentId}`}</span>
              <span className="rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-[2px]">Permission · {(meta?.permission || "").replace(/_/g, " ")}</span>
            </div>
          </div>
        </div>
        {runtime.inspectorLoading && !inspector && (
          <p className="mt-2 flex items-center gap-1.5 text-[11px] text-[#8a98b5]"><Loader2 size={11} className="animate-spin" /> Loading agent record…</p>
        )}
        {inspector?.error && <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-[#f5b83a]/25 bg-[#f5b83a]/10 px-2 py-1.5 text-[11px] text-[#ffcf80]"><AlertTriangle size={12} className="mt-[1px] shrink-0" />{inspector.error}</p>}
      </div>

      {/* Orchestrator run overview */}
      {agentId === "orchestrator" && (
        <Section title="Active run" icon={<PlayCircle size={11} />}>
          {run ? (
            <div className="space-y-0.5">
              <p className="mb-1.5 text-[12px] leading-snug text-[#e8eeff]">{run.query}</p>
              <KV k="Run key" v={<span className="font-mono text-[10.5px]">{run.run_key}</span>} />
              <KV k="Kind" v={run.kind.replace(/_/g, " ")} />
              <KV k="Status" v={run.status} />
              <KV k="Duration" v={fmtMs(run.duration_ms)} />
              <KV k="Tasks" v={`${(run.tasks || []).filter((t) => t.status === "completed").length}/${(run.tasks || []).length} completed`} />
              <KV k="Revision round" v={run.plan?.revision_round ?? 0} />
              <KV k="Tokens" v={`${(run.usage?.tokens_in || 0) + (run.usage?.tokens_out || 0)} (in ${run.usage?.tokens_in || 0} / out ${run.usage?.tokens_out || 0})`} />
              <KV k="LLM cost" v={`$${Number(run.usage?.cost_usd || 0).toFixed(4)}`} />
              {run.error && <p className="mt-1.5 rounded-lg border border-[#f6607c]/25 bg-[#f6607c]/10 px-2 py-1.5 text-[11px] text-[#ff9dbb]">{run.error}</p>}
              {run.report_id && (
                <Link href={`/reports`} className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-[#8ea9ff] hover:underline">Open saved report #{run.report_id}<ChevronRight size={11} /></Link>
              )}
            </div>
          ) : (
            <p className="text-[11.5px] leading-relaxed text-[#8a98b5]">No run selected. Ask the Chief Intelligence Agent to start a research mission. Each mission becomes a persisted run with tasks, events and a report.</p>
          )}
        </Section>
      )}

      {/* Current task / inputs */}
      {agentId !== "orchestrator" && (
        <Section title="Current task & inputs" icon={<FileText size={11} />}>
          {activeTask ? (
            <div className="space-y-1">
              <div className="flex items-start justify-between gap-2">
                <p className="text-[12px] font-medium leading-snug text-[#eef3ff]">{activeTask.title}</p>
                <TaskBadge status={activeTask.status} />
              </div>
              <p className="rounded-lg border border-white/8 bg-black/25 px-2 py-1.5 text-[11.5px] leading-relaxed text-[#b9c5e0]">{activeTask.instruction}</p>
              <KV k="Task key" v={<span className="font-mono text-[10.5px]">{activeTask.task_key}</span>} />
              <KV k="Depends on" v={activeTask.depends_on?.length ? activeTask.depends_on.join(", ") : "—"} />
              <KV k="Parallel group" v={activeTask.parallel_group} />
              <KV k="Attempts" v={`${activeTask.attempts}/${activeTask.max_attempts}`} />
              <KV k="Timeout" v={`${activeTask.timeout_s ?? 25} s`} />
              {activeTask.error && <p className="mt-1.5 flex items-start gap-1.5 rounded-lg border border-[#f6607c]/25 bg-[#f6607c]/10 px-2 py-1.5 text-[11px] text-[#ff9dbb]"><AlertTriangle size={12} className="mt-[1px] shrink-0" />{activeTask.error}</p>}
            </div>
          ) : <p className="text-[11.5px] text-[#8a98b5]">No task for this agent in the selected run. Use the task form below to assign one.</p>}
        </Section>
      )}

      {/* Structured result */}
      <Section
        title="Structured result"
        icon={<FileText size={11} />}
        right={out.used_demo_data ? <span className="rounded-full border border-[#f5b83a]/30 bg-[#f5b83a]/10 px-1.5 py-[1px] text-[9px] font-semibold uppercase tracking-[0.08em] text-[#ffcf80]">contains demo data</span> : null}
      >
        {out.headline ? (
          <div className="space-y-2.5">
            <div className="rounded-lg border border-white/8 bg-black/25 px-2.5 py-2">
              <div className="mb-1 flex items-center gap-2">
                {out.stance && <span className="rounded-full px-1.5 py-[1px] text-[9.5px] font-semibold uppercase tracking-[0.1em]" style={{ color: stanceHex(out.stance), backgroundColor: `${stanceHex(out.stance)}18`, border: `1px solid ${stanceHex(out.stance)}3a` }}>{String(out.stance).replace("_", " ")}</span>}
                {typeof out.data_points === "number" && <span className="text-[10px] text-[#8391ae]">{out.data_points} data points</span>}
              </div>
              <p className="text-[12px] leading-relaxed text-[#eef3ff]">{out.headline}</p>
            </div>
            {facts.length > 0 && (
              <div>
                <p className="mb-1 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#8391ae]">Facts ({facts.length})</p>
                <ul className="space-y-1">
                  {facts.slice(0, 8).map((f, i) => (
                    <li key={i} className="rounded-lg border border-white/6 bg-white/[0.02] px-2 py-1 text-[11px] leading-snug">
                      <span className="font-medium text-[#e6ecfd]">{f.label}: {f.value}</span>
                      <span className="mt-0.5 block text-[10px] text-[#7c8aa8]">
                        {f.source ? `Source: ${f.source}` : "Source not stated"}{f.as_of ? ` · ${f.as_of.slice(0, 10)}` : ""}{f.is_demo ? " · demo data" : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {calcs.length > 0 && (
              <div>
                <p className="mb-1 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#8391ae]">Calculations ({calcs.length})</p>
                <ul className="space-y-1">
                  {calcs.slice(0, 6).map((c, i) => (
                    <li key={i} className="flex items-start justify-between gap-2 rounded-lg border border-white/6 bg-white/[0.02] px-2 py-1 text-[11px]">
                      <span className="text-[#c2cde6]">{c.label}</span>
                      <span className="shrink-0 font-mono text-[10.5px] font-medium text-[#eef3ff]">{c.value}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {interpretations.length > 0 && (
              <div>
                <p className="mb-1 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#a08fff]">Interpretations · unverified</p>
                <ul className="list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-[#c7d2eb]">{interpretations.slice(0, 4).map((line, i) => <li key={i}>{line}</li>)}</ul>
              </div>
            )}
            {risks.length > 0 && (
              <div>
                <p className="mb-1 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#f5b83a]">Risks ({risks.length})</p>
                <ul className="list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-[#e9d6b8]">{risks.slice(0, 5).map((line, i) => <li key={i}>{line}</li>)}</ul>
              </div>
            )}
            {limitations.length > 0 && (
              <div>
                <p className="mb-1 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#8391ae]">Limitations</p>
                <ul className="list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-[#9fadc9]">{limitations.slice(0, 4).map((line, i) => <li key={i}>{line}</li>)}</ul>
              </div>
            )}
            {out.monitor && typeof out.monitor === "object" && (
              <div>
                <p className="mb-1 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#8391ae]">Monitor finding · {String(out.monitor.status || "")}</p>
                <p className="text-[11.5px] leading-relaxed text-[#c7d2eb]">{out.monitor.summary}</p>
              </div>
            )}
          </div>
        ) : <p className="text-[11.5px] leading-relaxed text-[#8a98b5]">No structured output for this agent in the selected run yet. Results appear here after the agent completes a task.</p>}
      </Section>

      {/* Errors */}
      {(failedTasks.length > 0 || (agentId !== "orchestrator" && activeTask?.error) || run?.error) && (
        <Section title="Errors & recovery" icon={<AlertTriangle size={11} />}>
          <div className="space-y-2">
            {(agentId === "orchestrator" ? (run?.error ? [{ id: 0, title: "Run error", error: run.error }] : []) : failedTasks.map((t) => ({ id: t.id, title: t.title, error: t.error }))).map((item, i) => (
              <div key={i} className="rounded-lg border border-[#f6607c]/25 bg-[#f6607c]/[0.07] px-2.5 py-2">
                <p className="text-[11px] font-medium text-[#ffb3c9]">{item.title}</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-[#e3b8c7]">{item.error || "Task failed."}</p>
                {item.id > 0 && (
                  <button type="button" onClick={() => runtime.restartTask(item.id).catch(() => undefined)} disabled={runtime.busy === `restart-${item.id}`} className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg border border-[#f6607c]/35 bg-[#f6607c]/15 px-2 py-1 text-[10.5px] font-semibold text-[#ffd1de] hover:bg-[#f6607c]/25 disabled:opacity-50">
                    {runtime.busy === `restart-${item.id}` ? <Loader2 size={11} className="animate-spin" /> : <RotateCcw size={11} />} Restart failed task
                  </button>
                )}
              </div>
            ))}
            {agentId !== "orchestrator" && failedTasks.length > 0 && <p className="text-[10.5px] leading-snug text-[#8a98b5]">Restarting keeps completed work and reruns only this task and its dependants.</p>}
          </div>
        </Section>
      )}

      {/* Data sources & tools */}
      <Section title="Data sources & tools" icon={<Database size={11} />}>
        <div className="mb-2 flex flex-wrap gap-1">
          {(meta?.data_sources || []).length ? (meta?.data_sources || []).map((d) => (
            <span key={d} className="inline-flex items-center gap-1 rounded-md border border-[#7a9cff]/25 bg-[#7a9cff]/10 px-1.5 py-[3px] text-[10px] text-[#b8ccff]"><Database size={9} />{d}</span>
          )) : <span className="text-[11px] text-[#8a98b5]">No listed data sources.</span>}
        </div>
        <div className="flex flex-wrap gap-1">
          {(meta?.tools || []).length ? (meta?.tools || []).map((t) => (
            <span key={t} className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-white/[0.04] px-1.5 py-[3px] text-[10px] text-[#c0cbe4]"><Wrench size={9} />{t.replace(/_/g, " ")}</span>
          )) : <span className="text-[11px] text-[#8a98b5]">No listed tools.</span>}
        </div>
      </Section>

      {/* Stats */}
      <Section title="Statistics" icon={<History size={11} />}>
        {stats ? (
          <div className="grid grid-cols-2 gap-1.5">
            {[
              ["Tasks total", String(stats.tasks_total)], ["Completed", String(stats.completed)], ["Failed", String(stats.failed)],
              ["Success rate", `${Number(stats.success_rate_pct || 0).toFixed(0)}%`], ["Avg duration", fmtMs(stats.avg_duration_ms)], ["Retries", String(stats.retries)],
              ["Tokens", String(stats.tokens)], ["LLM cost", `$${Number(stats.llm_cost_usd || 0).toFixed(4)}`],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg border border-white/6 bg-black/20 px-2 py-1.5">
                <p className="text-[9px] font-semibold uppercase tracking-[0.12em] text-[#7c8aa8]">{k}</p>
                <p className="mt-0.5 font-mono text-[12px] font-medium text-[#eef3ff]">{v}</p>
              </div>
            ))}
            <div className="col-span-2 rounded-lg border border-white/6 bg-black/20 px-2 py-1.5 text-[10.5px] text-[#8391ae]">Last active: <span className="text-[#c5d0e8]">{stats.last_active_at ? new Date(stats.last_active_at).toLocaleString() : "—"}</span></div>
          </div>
        ) : <p className="text-[11px] text-[#8a98b5]">Statistics load with the agent record.</p>}
      </Section>

      {/* Controls: assign + config */}
      {agentId !== "orchestrator" && (
        <Section title="Assign a task" icon={<Send size={11} />}>
          <textarea
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            rows={2}
            maxLength={600}
            placeholder={`Give ${meta?.short_name || "this agent"} a focused instruction…`}
            className="w-full resize-y rounded-lg border border-white/12 bg-black/30 px-2.5 py-2 text-[12px] leading-relaxed text-[#eef3ff] placeholder:text-[#65728f] focus:border-[#8ea9ff]/50 focus:outline-none"
          />
          <div className="mt-1.5 flex items-center gap-1.5">
            <input
              value={symbols}
              onChange={(e) => setSymbols(e.target.value)}
              placeholder="Symbols (optional, e.g. NVDA, AMD)"
              className="min-w-0 flex-1 rounded-lg border border-white/12 bg-black/30 px-2.5 py-1.5 text-[11px] text-[#eef3ff] placeholder:text-[#65728f] focus:border-[#8ea9ff]/50 focus:outline-none"
            />
            <button type="button" onClick={submitAssign} disabled={!instruction.trim() || runtime.busy === `assign-${agentId}`} className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#8ea9ff] px-3 py-1.5 text-[11.5px] font-semibold text-[#070b06] transition-colors hover:bg-[#d4ff72] disabled:cursor-not-allowed disabled:opacity-45">
              {runtime.busy === `assign-${agentId}` ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />} Assign
            </button>
          </div>
          <p className="mt-1.5 text-[10.5px] leading-snug text-[#7c8aa8]">Creates a new persisted run that starts with this agent, then passes the result to the Chief Intelligence Agent for synthesis. The agent gets only the permissions you granted.</p>
        </Section>
      )}

      <Section title="Configuration" icon={<Cog size={11} />}>
        <div className="grid grid-cols-2 gap-2">
          <label className="text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Retries (0–3)
            <input type="number" min={0} max={3} value={cfg.retries} onChange={(e) => setCfg((c) => ({ ...c, retries: Number(e.target.value) }))} className="mt-1 w-full rounded-lg border border-white/12 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-[#eef3ff] focus:border-[#8ea9ff]/50 focus:outline-none" />
          </label>
          <label className="text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Timeout (s)
            <input type="number" min={3} max={120} value={cfg.timeout_s} onChange={(e) => setCfg((c) => ({ ...c, timeout_s: Number(e.target.value) }))} className="mt-1 w-full rounded-lg border border-white/12 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-[#eef3ff] focus:border-[#8ea9ff]/50 focus:outline-none" />
          </label>
          <label className="text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Verbosity
            <select value={cfg.verbosity} onChange={(e) => setCfg((c) => ({ ...c, verbosity: e.target.value }))} className="mt-1 w-full rounded-lg border border-white/12 bg-[#111626] px-2 py-1.5 text-[12px] text-[#eef3ff] focus:border-[#8ea9ff]/50 focus:outline-none">
              <option value="compact">Compact</option><option value="standard">Standard</option><option value="detailed">Detailed</option>
            </select>
          </label>
          <label className="text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Model route
            <select value={cfg.model_route} onChange={(e) => setCfg((c) => ({ ...c, model_route: e.target.value }))} className="mt-1 w-full rounded-lg border border-white/12 bg-[#111626] px-2 py-1.5 text-[12px] text-[#eef3ff] focus:border-[#8ea9ff]/50 focus:outline-none">
              <option value="auto">Auto · provider when configured</option><option value="deterministic">Deterministic analysts</option><option value="provider">AI provider synthesis</option>
            </select>
          </label>
        </div>
        {(inspector?.config as any)?.llm_model && (
          <p className="mt-1.5 text-[10.5px] text-[#8391ae]">Resolved model: <span className="font-mono text-[#c5d0e8]">{(inspector?.config as any).llm_model}</span></p>
        )}
        <div className="mt-2 flex items-center gap-2">
          <button type="button" onClick={saveConfig} disabled={runtime.busy === "config"} className="inline-flex items-center gap-1.5 rounded-lg border border-[#8ea9ff]/40 bg-[#8ea9ff]/12 px-2.5 py-1.5 text-[11px] font-semibold text-[#d9ff8d] hover:bg-[#8ea9ff]/20 disabled:opacity-50">
            {runtime.busy === "config" ? <Loader2 size={11} className="animate-spin" /> : <ShieldCheck size={11} />} Save configuration
          </button>
          {note && <span className="text-[10.5px] text-[#9fb0cf]">{note}</span>}
        </div>
      </Section>

      {/* Recent tasks */}
      <Section title="Task history" icon={<BookOpen size={11} />}>
        {(inspector?.recent_tasks || []).length ? (
          <ul className="space-y-1.5">
            {(inspector?.recent_tasks || []).map((t) => (
              <li key={`${t.run_key}-${t.task_id}`} className="rounded-lg border border-white/6 bg-black/20 px-2.5 py-1.5">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[11.5px] font-medium leading-snug text-[#e8eeff]">{t.title}</p>
                  <TaskBadge status={t.status} />
                </div>
                <p className="mt-0.5 text-[10px] text-[#7c8aa8]">
                  <span className="font-mono">{t.run_key}</span> · {fmtMs(t.duration_ms)} · {t.attempts}/{t.max_attempts} attempts{t.headline ? ` · ${t.headline}` : ""}
                </p>
                {t.error && <p className="mt-0.5 text-[10px] text-[#ff9dbb]">{t.error}</p>}
                {run && t.run_key === run.run_key && t.status === "failed" && (
                  <button type="button" onClick={() => runtime.restartTask(t.task_id).catch(() => undefined)} className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-[#ffd1de] hover:underline"><RotateCcw size={10} /> Restart in active run</button>
                )}
              </li>
            ))}
          </ul>
        ) : <p className="text-[11px] text-[#8a98b5]">No task history for this agent yet.</p>}
      </Section>

      {/* Memory */}
      <Section title="Agent memory" icon={<Database size={11} />}>
        {(inspector?.memory || []).length ? (
          <ul className="space-y-1.5">
            {(inspector?.memory || []).slice(0, 10).map((m) => (
              <li key={m.id} className="rounded-lg border border-white/6 bg-black/20 px-2.5 py-1.5">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[11.5px] font-medium leading-snug text-[#e8eeff]">{m.title}</p>
                  <span className={`shrink-0 rounded-full px-1.5 py-[1px] text-[9px] font-semibold uppercase tracking-[0.08em] ${m.verified ? "border border-[#40d694]/35 bg-[#40d694]/10 text-[#bdf08f]" : "border border-[#f5b83a]/30 bg-[#f5b83a]/10 text-[#ffcf80]"}`}>{m.verified ? "verified source" : "unverified"}</span>
                </div>
                {m.headline && <p className="mt-0.5 text-[10.5px] leading-snug text-[#a9b6d2]">{m.headline}</p>}
                <p className="mt-0.5 text-[10px] text-[#7c8aa8]">Source: {m.source}{m.as_of ? ` · as of ${String(m.as_of).slice(0, 10)}` : ""} · {m.kind.replace(/_/g, " ")}{m.created_at ? ` · saved ${new Date(m.created_at).toLocaleDateString()}` : ""}</p>
              </li>
            ))}
          </ul>
        ) : <p className="text-[11px] leading-relaxed text-[#8a98b5]">No memory entries for this agent yet. Only source-stamped, non-demo observations are marked verified. AI interpretations never become authoritative facts.</p>}
      </Section>
    </div>
  );
}
