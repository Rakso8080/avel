"use client";

/**
 * Mission timeline — a readable stream built ONLY from persisted run events,
 * tasks, messages, conflicts and decisions. Used under the 3D canvas.
 */
import { useMemo, useState } from "react";
import { AlertTriangle, ArrowLeftRight, CheckCircle2, ChevronDown, GitBranch, Loader2, MessageSquare, PauseCircle, PlayCircle, RotateCcw, ShieldAlert, Sparkles, XCircle } from "lucide-react";
import type { RunDetail } from "./types";

type Row = { key: string; ts: string; kind: string; label: string; text: string; agent?: string; tone: "run" | "done" | "warn" | "error" | "info" | "synth" };

function shortTime(ts?: string | null): string {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function describe(evt: string, p: Record<string, any>): { label: string; text: string; tone: Row["tone"] } {
  switch (evt) {
    case "run_created": return { label: "Run created", text: p.kind ? `Kind: ${String(p.kind).replace(/_/g, " ")}${p.depth ? ` · depth ${p.depth}` : ""}` : "Run persisted", tone: "info" };
    case "data_ingest": return { label: "Data ingest", text: p.summary || `${p.symbols ? (Array.isArray(p.symbols) ? p.symbols.join(", ") : p.symbols) : "Market data"} requested from providers`, tone: "info" };
    case "memory_retrieved": return { label: "Memory retrieved", text: p.summary || `${p.count ?? 0} entries considered (never treated as authoritative unless verified)`, tone: "info" };
    case "plan_ready": return { label: "Plan ready", text: p.summary || `${Array.isArray(p.tasks) ? p.tasks.length : p.task_count ?? 0} tasks · ${Array.isArray(p.parallel_groups) ? p.parallel_groups.length : p.groups ?? 0} parallel groups`, tone: "info" };
    case "run_started": return { label: "Run started", text: p.message || "Chief Intelligence Agent started the plan", tone: "run" };
    case "task_started": return { label: "Task started", text: `${p.title || p.task_key || "task"}`, tone: "run" };
    case "task_completed": {
      const extras: string[] = [];
      if (p.stance) extras.push(String(p.stance).replace("_", " "));
      if (typeof p.facts === "number") extras.push(`${p.facts} facts`);
      if (typeof p.calculations === "number") extras.push(`${p.calculations} calcs`);
      if (typeof p.duration_ms === "number") extras.push(`${(p.duration_ms / 1000).toFixed(2)} s`);
      return { label: "Task completed", text: `${p.title || p.task_key || "task"}${extras.length ? ` — ${extras.join(" · ")}` : ""}${p.headline ? ` — ${p.headline}` : ""}`, tone: "done" };
    }
    case "task_failed": return { label: "Task failed", text: `${p.title || p.task_key || "task"}: ${p.error || "unknown error"}${p.attempt ? ` (attempt ${p.attempt})` : ""}`, tone: "error" };
    case "task_retry":
    case "retry_requested": return { label: "Retry", text: (p.reason || p.error || "Transient failure") + (p.attempt ? ` · attempt ${p.attempt}` : "") + (p.rule ? ` · rule ${p.rule}` : ""), tone: "warn" };
    case "task_cancelled": return { label: "Task cancelled", text: `${p.title || p.task_key || "task"}`, tone: "warn" };
    case "extra_analysis": return { label: "Extra analysis", text: p.summary || `Additional analysis requested${p.agents ? `: ${Array.isArray(p.agents) ? p.agents.join(", ") : p.agents}` : ""}`, tone: "info" };
    case "agent_message": {
      const m = p.message || p;
      const kind = String(m.kind || "note");
      if (kind === "conflict") return { label: "Conflict raised", text: `${m.from} challenged ${m.to}: ${m.summary || ""}`, tone: "warn" };
      if (kind === "challenge") return { label: "Challenge", text: `${m.from} → ${m.to}: ${m.summary || ""}`, tone: "warn" };
      if (kind === "error") return { label: "Recovery message", text: `${m.from} → ${m.to}: ${m.summary || ""}`, tone: "error" };
      return { label: "Agent message", text: `${m.from} → ${m.to}: ${m.summary || ""}`, tone: "info" };
    }
    case "conflict_detected": return { label: "Conflict detected", text: `${Array.isArray(p.agents) ? p.agents.join(" vs ") : "Agents"}${p.detail || p.summary ? ` — ${p.detail || p.summary}` : ""}`, tone: "warn" };
    case "conflict_resolved": return { label: "Conflict resolved", text: p.summary || p.resolution || (Array.isArray(p.agents) ? p.agents.join(" / ") : "Conflict handled"), tone: "done" };
    case "plan_updated": {
      const added = Array.isArray(p.added_tasks) ? p.added_tasks : [];
      const names = added.map((t: any) => t.title || t.task_key).filter(Boolean);
      return { label: p.revision_round ? `Plan revised · round ${p.revision_round}` : "Plan updated", text: p.reason || p.summary || (names.length ? `Added: ${names.join(", ")}` : "Dependencies updated"), tone: "warn" };
    }
    case "synthesis_started": return { label: "Synthesis started", text: p.summary || "Chief Intelligence Agent is consolidating agent outputs", tone: "synth" };
    case "orchestrator_synthesis": return { label: "Synthesis ready", text: p.summary || (p.headline || "Consolidated result written"), tone: "synth" };
    case "run_paused": return { label: "Run paused", text: p.message || "No new tasks start until you resume", tone: "warn" };
    case "run_resumed": return { label: "Run resumed", text: p.message || "Scheduler continues from the persisted state", tone: "run" };
    case "run_completed": return { label: "Run completed", text: p.summary || `Report saved${p.report_id ? ` #${p.report_id}` : ""}`, tone: "done" };
    case "run_failed": return { label: "Run failed", text: p.error || p.summary || "Run failed", tone: "error" };
    case "run_cancelled": return { label: "Run cancelled", text: p.message || p.reason || "Cancellation requested by the user", tone: "warn" };
    case "monitor_checked": return { label: "Monitor checked", text: p.summary || `${p.kind || "monitor"}: ${p.status || "clear"}`, tone: "info" };
    case "monitor_triggered": return { label: "Monitor triggered", text: `${p.name || p.kind || "Monitor"}${p.summary ? ` — ${p.summary}` : ""}`, tone: "warn" };
    default: return { label: evt.replace(/_/g, " "), text: p.summary || p.message || "", tone: "info" };
  }
}

export function MissionTimeline({ run, compact = false }: { run: RunDetail | null; compact?: boolean }) {
  const [filter, setFilter] = useState<"all" | "decisions" | "errors">("all");
  const [limit, setLimit] = useState(compact ? 40 : 80);

  const rows: Row[] = useMemo(() => {
    if (!run) return [];
    const events = run.events || [];
    if (!events.length) {
      /* Fallback: derive from tasks and decisions if the event log is empty. */
      const list: Row[] = [];
      (run.decisions || []).forEach((d, i) => list.push({ key: `d${i}`, ts: d.ts || "", kind: "decision", label: "Decision", text: `${d.decision} — ${d.reason}`, tone: "synth" }));
      (run.tasks || []).forEach((t, i) => list.push({
        key: `t${i}`, ts: t.finished_at || t.started_at || "", kind: t.status, agent: t.agent_name, label: `${t.title} · ${t.status}`,
        text: t.error || t.summary?.headline || t.instruction || "", tone: t.status === "failed" ? "error" : t.status === "completed" ? "done" : "run",
      }));
      return list.sort((a, b) => (a.ts || "").localeCompare(b.ts || ""));
    }
    return events.map((e) => {
      const d = describe(e.event, e.payload || {});
      return { key: `e${e.id}`, ts: e.ts || "", kind: e.event, label: d.label, text: d.text, agent: e.agent_id || (e.payload as any)?.agent_id || undefined, tone: d.tone };
    });
  }, [run]);

  const decisions = run?.decisions || [];
  const shown = useMemo(() => {
    let list = rows;
    if (filter === "decisions") list = rows.filter((r) => ["conflict_detected", "conflict_resolved", "plan_updated", "decision", "agent_message", "run_paused", "run_resumed", "run_cancelled"].includes(r.kind));
    if (filter === "errors") list = rows.filter((r) => r.tone === "error" || r.tone === "warn");
    return list.slice(-limit);
  }, [rows, filter, limit]);

  const tones: Record<Row["tone"], string> = { run: "#8ea9ff", done: "#a3e670", warn: "#ffb447", error: "#ff4f87", info: "#7fa2ff", synth: "#b09bff" };
  const icons: Record<Row["tone"], React.ReactNode> = {
    run: <Loader2 size={10} className="animate-spin" />, done: <CheckCircle2 size={10} />, warn: <AlertTriangle size={10} />, error: <XCircle size={10} />, info: <MessageSquare size={10} />, synth: <Sparkles size={10} />,
  };

  if (!run) return null;

  return (
    <div className="space-y-3">
      {/* Decisions & conflicts from the persisted run */}
      {(decisions.length > 0 || (run.conflicts || []).length > 0) && (
        <div className="grid gap-2 md:grid-cols-2">
          <div className="rounded-xl border border-white/8 bg-white/[0.025] p-3">
            <h3 className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#8d9bb8]"><GitBranch size={11} />Decisions & plan changes</h3>
            {decisions.length ? (
              <ul className="space-y-1.5">
                {decisions.slice(-6).map((d, i) => (
                  <li key={i} className="rounded-lg border border-white/6 bg-black/20 px-2.5 py-1.5 text-[11px] leading-snug">
                    <span className="font-medium text-[#e8eeff]">{d.decision}</span>
                    <span className="text-[#8d9bb8]"> — {d.reason}</span>
                    {d.ts && <span className="ml-1 text-[9.5px] text-[#66738f]">({shortTime(d.ts)})</span>}
                  </li>
                ))}
              </ul>
            ) : <p className="text-[11px] text-[#8a98b5]">No explicit plan decisions recorded for this run.</p>}
          </div>
          <div className="rounded-xl border border-white/8 bg-white/[0.025] p-3">
            <h3 className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#8d9bb8]"><ShieldAlert size={11} />Agent conflict checks</h3>
            {(run.conflicts || []).length ? (
              <ul className="space-y-1.5">
                {(run.conflicts || []).map((c, i) => (
                  <li key={i} className="rounded-lg border border-[#ffb447]/20 bg-[#ffb447]/[0.06] px-2.5 py-1.5 text-[11px] leading-snug">
                    <span className="font-medium text-[#ffd79a]">{(c.agents || []).join(" vs ") || "Disagreement"}</span>
                    <span className="text-[#d8c3a0]"> — {c.detail || c.type || "Disagreement recorded and consolidated."}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-[11px] text-[#8a98b5]">No agent disagreements recorded for this run.</p>}
          </div>
        </div>
      )}

      {/* Event stream */}
      <div className="rounded-xl border border-white/8 bg-white/[0.025] p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#8d9bb8]"><ArrowLeftRight size={11} />Mission timeline <span className="font-normal normal-case tracking-normal text-[#66738f]">· {rows.length} real events</span></h3>
          <div className="flex items-center gap-1">
            {([["all", "All"], ["decisions", "Decisions"], ["errors", "Errors & retries"]] as const).map(([id, lab]) => (
              <button key={id} type="button" onClick={() => setFilter(id)} aria-pressed={filter === id} className={`rounded-md px-2 py-1 text-[10.5px] font-medium transition-colors ${filter === id ? "bg-white/10 text-[#eef3ff]" : "text-[#8a98b5] hover:text-[#dce5fa]"}`}>{lab}</button>
            ))}
          </div>
        </div>
        {shown.length ? (
          <>
            <ol className="space-y-1">
              {shown.map((r) => (
                <li key={r.key} className="flex items-start gap-2 rounded-lg border border-white/5 bg-black/20 px-2.5 py-1.5">
                  <span className="mt-[2px] grid h-4 w-4 shrink-0 place-items-center rounded-full" style={{ color: tones[r.tone], backgroundColor: `${tones[r.tone]}1c` }}>{icons[r.tone]}</span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-baseline gap-x-1.5 text-[11px] leading-snug">
                      <span className="font-semibold" style={{ color: tones[r.tone] }}>{r.label}</span>
                      {r.agent && r.agent !== "orchestrator" && <span className="font-mono text-[9.5px] text-[#7c8aa8]">{r.agent}</span>}
                      <span className="ml-auto shrink-0 font-mono text-[9px] text-[#66738f]">{shortTime(r.ts)}</span>
                    </p>
                    {r.text && <p className="mt-[1px] break-words text-[11px] leading-snug text-[#a9b6d2]">{r.text}</p>}
                  </div>
                </li>
              ))}
            </ol>
            {rows.length > shown.length && filter === "all" && (
              <button type="button" onClick={() => setLimit((l) => l + 80)} className="mt-2 inline-flex items-center gap-1 text-[10.5px] font-medium text-[#8ea9ff] hover:underline"><ChevronDown size={11} /> Show earlier events ({rows.length - shown.length} more)</button>
            )}
          </>
        ) : (
          <p className="flex items-center gap-2 text-[11.5px] text-[#8a98b5]">
            {run.status === "running" || run.status === "queued" ? <><PlayCircle size={12} className="text-[#8ea9ff]" /> The Chief Intelligence Agent is planning this mission. Events will appear as tasks are dispatched.</> : "No events match this filter."}
          </p>
        )}
        {(run.status === "paused" || run.status === "cancelled") && (
          <p className="mt-2 flex items-center gap-1.5 text-[10.5px] text-[#ffcf80]">{run.status === "paused" ? <PauseCircle size={11} /> : <RotateCcw size={11} />}{run.status === "paused" ? "Run paused. Resume it to continue from the persisted state." : "Run cancelled. Completed work is kept."}</p>
        )}
      </div>
    </div>
  );
}
