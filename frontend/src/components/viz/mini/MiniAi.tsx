"use client";

/**
 * Agent Pulse — compact 3D status view of the real multi-agent research engine.
 * Nodes brighten ONLY on real backend events (agent_started / agent_finding /
 * agent_completed) of an actual run, and relax after run_completed or run_failed.
 * When nothing is running the scene says so in words and stays calm.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { ArrowUpRight } from "lucide-react";
import { useApi } from "@/lib/hooks";
import { useRealtime, type WsEvent } from "@/lib/realtime";
import { useScreenReporter } from "@/lib/screen";
import type { AgentMeta, AgentsResponse } from "@/lib/types";
import type { VizPageProps, VizPalette, VizSettings } from "@/lib/viz/types";
import { VizPill, VizSurface, type VizExplainPrompt } from "@/components/viz/engine/VizSurface";
import { VizCanvas } from "@/components/viz/engine/VizCanvas";
import { seededRandom } from "@/components/viz/engine/glow";
import { VIZ_PALETTES, motionFactor } from "@/lib/viz/presets";
import { cn } from "@/lib/format";
import { MiniError, MiniLoading, OverlayCard } from "./miniShared";
import AgentPulseScene3D from "./scenes/AgentPulseScene";

type RunAgentState = { status: "active" | "done"; stance?: string };
type Outcome = { ok: boolean; title: string };

/* ── Widget ───────────────────────────────────────────────────────────────── */

export function MiniAi({ compact = false, className }: VizPageProps) {
  const { data: roster, loading, error, refetch } = useApi<AgentsResponse>("/api/ai/agents");
  const { subscribe } = useRealtime();
  const [states, setStates] = useState<Record<string, RunAgentState>>({});
  const [runActive, setRunActive] = useState(false);
  const [synthesizing, setSynthesizing] = useState(false);
  const [query, setQuery] = useState("");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const runIdRef = useRef<string | null>(null);
  const relaxRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearRelax = useCallback(() => {
    if (relaxRef.current) {
      clearTimeout(relaxRef.current);
      relaxRef.current = null;
    }
  }, []);

  useEffect(() => {
    const onEvent = (evt: WsEvent) => {
      if (evt.kind !== "ai") return;
      const p = (evt.payload || {}) as Record<string, any>;
      const rid = String(evt.run_id || p.run_id || "run");
      const agentId = String(p.agent_id ?? "");
      switch (evt.event) {
        case "run_started":
          clearRelax();
          runIdRef.current = rid;
          setRunActive(true);
          setSynthesizing(false);
          setStates({});
          setOutcome(null);
          setQuery(String(p.query || "").slice(0, 120));
          break;
        case "plan_ready":
          if (runIdRef.current === null) runIdRef.current = rid;
          if (runIdRef.current === rid) setRunActive(true);
          break;
        case "agent_started":
          if (runIdRef.current === null) runIdRef.current = rid;
          if (runIdRef.current !== rid || !agentId) return;
          clearRelax();
          setRunActive(true);
          setStates((prev) => ({ ...prev, [agentId]: { status: "active", stance: prev[agentId]?.stance } }));
          break;
        case "agent_finding":
          if (runIdRef.current !== rid || !agentId) return;
          setStates((prev) => {
            const cur = prev[agentId];
            return {
              ...prev,
              [agentId]: {
                status: cur?.status === "done" ? "done" : "active",
                stance: typeof p.stance === "string" ? p.stance : cur?.stance,
              },
            };
          });
          break;
        case "agent_completed":
          if (runIdRef.current !== rid || !agentId) return;
          setStates((prev) => {
            const cur = prev[agentId];
            return {
              ...prev,
              [agentId]: { status: "done", stance: typeof p.stance === "string" ? p.stance : cur?.stance },
            };
          });
          break;
        case "synthesis_started":
          if (runIdRef.current !== rid) return;
          setSynthesizing(true);
          break;
        case "run_completed":
          if (runIdRef.current !== null && runIdRef.current !== rid) return;
          runIdRef.current = null;
          setRunActive(false);
          setSynthesizing(false);
          setOutcome({ ok: true, title: String(p.title || "Report saved").slice(0, 100) });
          clearRelax();
          relaxRef.current = setTimeout(() => {
            setStates({});
            relaxRef.current = null;
          }, 2600);
          break;
        case "run_failed":
          if (runIdRef.current !== null && runIdRef.current !== rid) return;
          runIdRef.current = null;
          setRunActive(false);
          setSynthesizing(false);
          setOutcome({ ok: false, title: String(p.error || "Run failed").slice(0, 100) });
          clearRelax();
          relaxRef.current = setTimeout(() => {
            setStates({});
            relaxRef.current = null;
          }, 2600);
          break;
        default:
          break;
      }
    };
    const off = subscribe(onEvent);
    return () => {
      off();
      if (relaxRef.current) {
        clearTimeout(relaxRef.current);
        relaxRef.current = null;
      }
    };
  }, [subscribe, clearRelax]);

  const agents = useMemo(() => roster?.agents ?? [], [roster]);
  const stateList = Object.values(states);
  const activeCount = stateList.filter((s) => s.status === "active").length;
  const doneCount = stateList.filter((s) => s.status === "done").length;

  const statusText = runActive
    ? `Run active${query ? `: “${query}”` : ""} — ${activeCount} agent${activeCount === 1 ? "" : "s"} working, ${doneCount} finished${synthesizing ? ", synthesis in progress" : ""}.`
    : outcome
    ? `No run active now. Last run: ${outcome.title} (${outcome.ok ? "completed" : "failed"}).`
    : "Standby — no run active. Nodes brighten only when a real analysis run reports in.";

  const llmLabel = roster?.llm?.configured ? `LLM synthesis: ${roster.llm.label ?? roster.llm.provider ?? "configured"}` : "Rule-based synthesis (no language model)";

  useScreenReporter(
    "viz-mini-ai",
    useMemo(
      () => ({
        visualization: "Agent Pulse (compact AI status)",
        layers: ["Specialist nodes", "Realtime run events"],
        data_source: llmLabel,
        note: statusText,
        widgets: ["AI Brain"],
      }),
      [statusText, llmLabel],
    ),
  );

  const agentNames = agents.map((a) => a.name).join(", ");
  const explainPrompts: VizExplainPrompt[] = useMemo(
    () => [
      {
        label: "Explain the agent status view",
        prompt: `Explain the Agent Pulse view from what it shows right now. Current status: ${statusText} The specialists in the roster are: ${agentNames || "not loaded"}. Explain what each specialist covers and what active versus standby nodes mean. Do not invent any activity.`,
      },
      {
        label: "Which specialists are working?",
        prompt: runActive
          ? `In the Agent Pulse view a real research run is in progress: ${activeCount} agents working and ${doneCount} finished. Explain what typically happens at each stage of the pipeline and how to read the lights.`
          : "No research run is active in the Agent Pulse view. Explain which specialist agents exist and how the live view lights up during a real run, without claiming anything is running now.",
      },
    ],
    [statusText, agentNames, runActive, activeCount, doneCount],
  );

  const fallback = agents.length > 0 ? (
    <div className="flex h-full flex-col gap-1 overflow-auto p-2.5">
      {agents.map((a) => {
        const st = states[a.id];
        return (
          <div key={a.id} className="flex items-center justify-between gap-2 rounded-md border border-white/10 bg-white/[0.03] px-2 py-1.5 text-[11px]">
            <span className="min-w-0">
              <span className="block truncate font-medium text-[#dfe8ee]">{a.name}</span>
              <span className="block truncate text-[9.5px] text-[#7f93a8]">{a.role}</span>
            </span>
            <span className="shrink-0 text-[9.5px]" style={{ color: st?.status === "active" ? "#c9f5ec" : st?.status === "done" ? "#d6f7a0" : "#7f93a8" }}>
              {st?.status === "active" ? "Working" : st?.status === "done" ? (st.stance || "Done") : "Standby"}
            </span>
          </div>
        );
      })}
    </div>
  ) : null;

  return (
    <div className={cn(compact ? "h-full min-h-0" : "", className)}>
      <VizSurface
        vizId="mini-ai"
        title="Agent Pulse"
        kicker="Compact 3D · AI Brain"
        compact={compact}
        stageClassName={compact ? undefined : "h-[440px] sm:h-[520px]"}
        meta={<VizPill tone={runActive ? "accent" : "neutral"}>{runActive ? (synthesizing ? "Synthesis" : "Run active") : "Standby"}</VizPill>}
        explainPrompts={explainPrompts}
        fallback={fallback}
      >
        {({ settings, reducedMotion, active, resetSignal }) => (
          <div className="relative h-full w-full">
            {loading && !roster ? (
              <MiniLoading label="Loading agent roster…" />
            ) : error && !roster ? (
              <MiniError message={error} onRetry={refetch} />
            ) : roster && agents.length > 0 ? (
              <>
                <AgentPulseScene3D
                  agents={agents}
                  states={states}
                  activeRun={runActive || synthesizing}
                  settings={settings}
                  reducedMotion={reducedMotion}
                  active={active}
                  resetSignal={resetSignal}
                />

                {/* Status read-out */}
                <div className="pointer-events-none absolute left-2 top-2 z-20 max-w-[72%]">
                  <OverlayCard>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={cn("h-1.5 w-1.5 shrink-0 rounded-full", runActive ? "animate-pulse bg-[#c6f75a]" : "bg-[#7f93a8]")}
                        aria-hidden="true"
                      />
                      <span className="text-[11.5px] font-medium">{runActive ? (synthesizing ? "Synthesis in progress" : "Run active") : "Standby"}</span>
                      {runActive && (
                        <span className="ml-auto shrink-0 text-[9.5px] text-[#9fb2c3]">
                          {activeCount} working{doneCount > 0 ? ` · ${doneCount} done` : ""}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[9.5px] leading-snug text-[#8fa5b8]">
                      {runActive
                        ? query
                          ? `“${query}”`
                          : "Real events from the AI Brain run."
                        : outcome
                        ? `Last run: ${outcome.title} · ${outcome.ok ? "completed" : "failed"}`
                        : `${agents.length} specialists ready · lights follow real events only`}
                    </p>
                  </OverlayCard>
                </div>

                {/* Link to full AI Universe */}
                <div className="absolute bottom-2 right-2 z-20">
                  <Link
                    href="/visualizations/ai-universe"
                    className="pointer-events-auto inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#060d18]/84 px-2 py-1 text-[9.5px] font-medium text-[#a9bac9] backdrop-blur-md transition-colors hover:border-white/25 hover:text-white"
                    title="Open the AI Intelligence Universe"
                  >
                    AI Universe <ArrowUpRight size={10} />
                  </Link>
                </div>
              </>
            ) : roster ? (
              <MiniError message="No specialists in the roster." onRetry={refetch} />
            ) : null}
          </div>
        )}
      </VizSurface>
    </div>
  );
}

export default MiniAi;
