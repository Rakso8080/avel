"use client";

/**
 * Live state of the multi-agent research engine for the AI Intelligence
 * Universe. Every change comes from a real backend event (WebSocket or HTTP
 * polling) or from the awaited POST /api/ai/research response. Nothing is
 * simulated: when no run is active the state stays on standby.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { useRealtime, type WsEvent } from "@/lib/realtime";
import { describeAiEvent, eventTime, type EventTone } from "@/components/ai/events";
import type { AgentsResponse, ResearchReport } from "@/lib/types";

export type RunStatus = "idle" | "running" | "complete" | "failed";
export type AgentRunStatus = "idle" | "planned" | "active" | "done" | "stopped";

export type AgentRunState = {
  status: AgentRunStatus;
  stance?: string;
  headline?: string;
  dataPoints?: number;
  usedDemo?: boolean;
  durationMs?: number;
  startedAt?: number;
  completedAt?: number;
};

export type RunDataInfo = {
  symbols: string[];
  news: number;
  events: number;
  hasDemo: boolean;
  warnings: number;
};

export type RunCompleted = {
  id: number | null;
  title: string;
  confidenceLevel?: string;
  confidenceScore?: number;
  engine?: string;
  stats?: { agents?: number; facts?: number; citations?: number; contradictions?: number };
  durationMs?: number;
};

export type AiRunState = {
  status: RunStatus;
  runId: string | null;
  query: string;
  depth: string;
  agents: Record<string, AgentRunState>;
  plannedIds: string[];
  symbols: string[];
  dataInfo: RunDataInfo | null;
  dataIngestAt: number | null;
  synthesizing: boolean;
  contradictions: number;
  completed: RunCompleted | null;
  failure: string | null;
  startedAt: number | null;
  finishedAt: number | null;
  /** True when a completed run was reconciled from the API response because no realtime events arrived. */
  apiOnly: boolean;
};

export type AiFeedItem = {
  id: number;
  event: string;
  tone: EventTone;
  title: string;
  detail?: string;
  time: string;
  ts: number;
};

function emptyRun(): AiRunState {
  return {
    status: "idle",
    runId: null,
    query: "",
    depth: "standard",
    agents: {},
    plannedIds: [],
    symbols: [],
    dataInfo: null,
    dataIngestAt: null,
    synthesizing: false,
    contradictions: 0,
    completed: null,
    failure: null,
    startedAt: null,
    finishedAt: null,
    apiOnly: false,
  };
}

const SIGNAL_GRACE_MS = 2500;

type FeedEvent = { event: string; payload: Record<string, any>; ts: string; kind?: string; run_id?: string };

export function useAiRun() {
  const { subscribe } = useRealtime();
  const [run, setRun] = useState<AiRunState>(emptyRun);
  const [feed, setFeed] = useState<AiFeedItem[]>([]);

  const stateRef = useRef<AiRunState>(run);
  const feedIdRef = useRef(0);
  const seenEventsRef = useRef(0);
  const mountedRef = useRef(true);
  const lastFinishedRunRef = useRef<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const commit = useCallback((updater: (prev: AiRunState) => AiRunState) => {
    const next = updater(stateRef.current);
    stateRef.current = next;
    setRun(next);
  }, []);

  const pushFeed = useCallback((evt: FeedEvent) => {
    const line = describeAiEvent(evt);
    feedIdRef.current += 1;
    const ts = evt.ts ? Date.parse(evt.ts) : Date.now();
    const item: AiFeedItem = {
      id: feedIdRef.current,
      event: line.event,
      tone: line.tone,
      title: line.title,
      detail: line.detail,
      time: eventTime(evt.ts),
      ts: Number.isFinite(ts) ? ts : Date.now(),
    };
    setFeed((prev) => [...prev.slice(-23), item]);
  }, []);

  const beginSession = useCallback(
    (runId: string | null, query: string, depth: string) => {
      feedIdRef.current = 0;
      seenEventsRef.current = 0;
      setFeed([]);
      commit(() => ({
        ...emptyRun(),
        status: "running",
        runId,
        query,
        depth,
        startedAt: Date.now(),
      }));
    },
    [commit],
  );

  /** Apply one real backend AI event to the current run. */
  const applyEvent = useCallback(
    (evt: WsEvent) => {
      const p = evt.payload || {};
      seenEventsRef.current += 1;
      pushFeed(evt);
      const now = Date.now();
      switch (evt.event) {
        case "run_started":
          commit((prev) => ({
            ...prev,
            status: prev.status === "running" ? "running" : prev.status,
            query: p.query ? String(p.query) : prev.query,
            depth: p.depth ? String(p.depth) : prev.depth,
            startedAt: prev.startedAt ?? now,
          }));
          break;
        case "plan_ready": {
          const plannedIds: string[] = Array.isArray(p.agents)
            ? p.agents
                .map((a: unknown) => {
                  if (typeof a === "string") return a;
                  if (a && typeof a === "object" && "id" in a) return String((a as { id: unknown }).id);
                  return "";
                })
                .filter(Boolean)
            : [];
          const symbols = Array.isArray(p.symbols) ? p.symbols.map(String) : [];
          commit((prev) => {
            const nextAgents: Record<string, AgentRunState> = { ...prev.agents };
            for (const id of plannedIds) {
              const existing = nextAgents[id];
              if (!existing || existing.status === "idle") nextAgents[id] = { status: "planned", startedAt: existing?.startedAt };
            }
            return { ...prev, plannedIds, symbols, agents: nextAgents };
          });
          break;
        }
        case "data_ingest":
          commit((prev) => ({
            ...prev,
            dataIngestAt: now,
            dataInfo: {
              symbols: Array.isArray(p.symbols) ? p.symbols.map(String) : [],
              news: Number(p.news_count || 0),
              events: Number(p.events_count || 0),
              hasDemo: Boolean(p.has_demo),
              warnings: Array.isArray(p.warnings) ? p.warnings.length : 0,
            },
          }));
          break;
        case "agent_started": {
          const id = p.agent_id ? String(p.agent_id) : "";
          if (!id) break;
          commit((prev) => ({
            ...prev,
            agents: {
              ...prev.agents,
              [id]: { status: "active", startedAt: now, stance: undefined, headline: undefined, completedAt: undefined },
            },
            plannedIds: prev.plannedIds.includes(id) ? prev.plannedIds : [...prev.plannedIds, id],
          }));
          break;
        }
        case "agent_finding": {
          const id = p.agent_id ? String(p.agent_id) : "";
          if (!id) break;
          commit((prev) => {
            const existing = prev.agents[id] || { status: "active" as const, startedAt: now };
            return {
              ...prev,
              agents: {
                ...prev.agents,
                [id]: {
                  ...existing,
                  status: existing.status === "done" ? "done" : "active",
                  headline: String(p.headline || existing.headline || ""),
                  stance: String(p.stance || existing.stance || ""),
                  usedDemo: Boolean(p.used_demo_data),
                },
              },
            };
          });
          break;
        }
        case "agent_completed": {
          const id = p.agent_id ? String(p.agent_id) : "";
          if (!id) break;
          commit((prev) => {
            const existing = prev.agents[id] || { status: "done" as const, startedAt: now };
            return {
              ...prev,
              agents: {
                ...prev.agents,
                [id]: {
                  ...existing,
                  status: "done",
                  stance: String(p.stance || existing.stance || "neutral"),
                  dataPoints: Number(p.data_points ?? existing.dataPoints ?? 0),
                  usedDemo: Boolean(p.used_demo_data),
                  durationMs: typeof p.duration_ms === "number" ? p.duration_ms : existing.durationMs,
                  completedAt: now,
                },
              },
            };
          });
          break;
        }
        case "contradiction":
          commit((prev) => ({ ...prev, contradictions: prev.contradictions + 1 }));
          break;
        case "synthesis_started":
        case "orchestrator_synthesis":
          commit((prev) => ({ ...prev, synthesizing: true }));
          break;
        case "run_completed": {
          lastFinishedRunRef.current = evt.run_id || stateRef.current.runId || lastFinishedRunRef.current;
          const reportId = Number(p.report_id);
          const stats =
            p.stats && typeof p.stats === "object"
              ? {
                  agents: Number((p.stats as any).agents ?? 0),
                  facts: Number((p.stats as any).facts ?? 0),
                  citations: Number((p.stats as any).citations ?? 0),
                  contradictions: Number((p.stats as any).contradictions ?? 0),
                }
              : undefined;
          const completed: RunCompleted = {
            id: Number.isFinite(reportId) && reportId > 0 ? reportId : null,
            title: String(p.title || "Research report"),
            confidenceLevel: p.confidence_level ? String(p.confidence_level) : undefined,
            confidenceScore: typeof p.confidence_score === "number" ? p.confidence_score : undefined,
            engine: p.engine ? String(p.engine) : undefined,
            stats,
            durationMs: typeof p.duration_ms === "number" ? p.duration_ms : undefined,
          };
          commit((prev) => {
            const nextAgents: Record<string, AgentRunState> = {};
            for (const [id, st] of Object.entries(prev.agents)) {
              nextAgents[id] = st.status === "active" ? { ...st, status: "done", completedAt: st.completedAt ?? now } : st;
            }
            return {
              ...prev,
              status: "complete",
              runId: prev.runId || evt.run_id || null,
              agents: nextAgents,
              synthesizing: false,
              completed,
              failure: null,
              contradictions: stats?.contradictions ?? prev.contradictions,
              finishedAt: now,
            };
          });
          break;
        }
        case "run_failed": {
          lastFinishedRunRef.current = evt.run_id || stateRef.current.runId || lastFinishedRunRef.current;
          const message = String(p.error || "Research run failed.");
          commit((prev) => {
            const nextAgents: Record<string, AgentRunState> = {};
            for (const [id, st] of Object.entries(prev.agents)) {
              nextAgents[id] = st.status === "active" ? { ...st, status: "stopped" } : st;
            }
            return { ...prev, status: "failed", failure: message, synthesizing: false, agents: nextAgents, finishedAt: now };
          });
          break;
        }
        default:
          break;
      }
    },
    [commit, pushFeed],
  );

  /* ── Realtime subscription: the only source of live activity ───────── */
  const handleEvent = useCallback(
    (evt: WsEvent) => {
      if (evt.kind !== "ai") return;
      const rid = evt.run_id || null;
      const p = evt.payload || {};
      const cur = stateRef.current;

      if (cur.status === "running") {
        if (cur.runId && rid && rid !== cur.runId) return; // a different run than the one on screen
        if (!cur.runId && rid) {
          // Ignore late frames from the previous finished run while our new run is being set up.
          if (lastFinishedRunRef.current && rid === lastFinishedRunRef.current) return;
          commit((prev) => ({ ...prev, runId: rid }));
        }
        applyEvent(evt);
        return;
      }

      // Not running: adopt a run started elsewhere in this account, or our own run
      // whose state was reconciled before the socket delivered run_started.
      if (evt.event === "run_started") {
        if (rid && rid === cur.runId && cur.status === "complete" && cur.finishedAt && Date.now() - cur.finishedAt < SIGNAL_GRACE_MS) return;
        beginSession(rid, String(p.query || ""), String(p.depth || "standard"));
        applyEvent(evt);
      }
      // Every other event outside a run window is stale and ignored.
    },
    [applyEvent, beginSession, commit],
  );

  useEffect(() => subscribe(handleEvent), [subscribe, handleEvent]);

  /* ── Start a real research run ─────────────────────────────────────── */
  const startRun = useCallback(
    async (rawQuery: string, depth: "fast" | "standard" = "standard") => {
      const q = rawQuery.trim().slice(0, 400);
      if (q.length < 3) return;
      if (stateRef.current.status === "running") return;

      feedIdRef.current = 0;
      seenEventsRef.current = 0;
      setFeed([]);
      commit(() => ({ ...emptyRun(), status: "running", query: q, depth, startedAt: Date.now() }));

      try {
        const report = await api<ResearchReport>("/api/ai/research", {
          method: "POST",
          body: { query: q, depth },
          timeoutMs: 240000,
        });
        if (!mountedRef.current) return;
        const cur = stateRef.current;
        if (cur.status === "failed") return; // a realtime run_failed already handled this run
        const reportId = Number(report.id);
        const already = cur.completed;
        if (already && already.id === reportId) return; // realtime delivered the same completion

        // The realtime channel did not deliver run_completed (for example it was offline).
        // Trust the real API result, say so, and do not invent earlier stages.
        const apiAgents: Record<string, AgentRunState> = {};
        for (const a of report.agents || []) {
          const id = a?.agent_id;
          if (!id) continue;
          apiAgents[id] = {
            status: "done",
            stance: a.stance || "neutral",
            headline: a.headline || undefined,
            dataPoints: typeof a.data_points === "number" ? a.data_points : a.facts?.length ?? 0,
            usedDemo: Boolean(a.used_demo_data),
            completedAt: Date.now(),
          };
        }
        const facts = (report.agents || []).reduce((acc, a) => acc + (a.facts?.length || 0), 0);
        const completed: RunCompleted = {
          id: Number.isFinite(reportId) && reportId > 0 ? reportId : null,
          title: report.title || "Research report",
          confidenceLevel: report.confidence?.level,
          confidenceScore: report.confidence?.score,
          engine: report.engine,
          stats: {
            agents: report.agents?.length ?? 0,
            facts,
            citations: report.citations?.length ?? 0,
            contradictions: report.contradictions?.length ?? 0,
          },
          durationMs: cur.startedAt ? Date.now() - cur.startedAt : undefined,
        };
        const apiOnly = seenEventsRef.current === 0;
        lastFinishedRunRef.current = cur.runId || report.run_id || lastFinishedRunRef.current;
        commit((prev) => ({
          ...prev,
          status: "complete",
          runId: prev.runId || report.run_id || null,
          completed,
          failure: null,
          synthesizing: false,
          finishedAt: Date.now(),
          apiOnly: prev.apiOnly || apiOnly,
          agents: { ...prev.agents, ...apiAgents },
          plannedIds: prev.plannedIds.length ? prev.plannedIds : Object.keys(apiAgents),
          symbols: prev.symbols.length ? prev.symbols : report.symbols || [],
        }));
        if (!already) {
          const completionEvent: WsEvent = {
            kind: "ai",
            event: "run_completed",
            ts: new Date().toISOString(),
            run_id: report.run_id,
            payload: {
              report_id: reportId,
              title: report.title,
              engine: report.engine,
              confidence_level: report.confidence?.level,
              confidence_score: report.confidence?.score,
              stats: completed.stats,
              duration_ms: completed.durationMs,
            },
          };
          pushFeed(completionEvent);
        }
      } catch (err: any) {
        if (!mountedRef.current) return;
        if (stateRef.current.status === "failed") return;
        const message = err?.message || "Research run failed. Check that the backend is running and try again.";
        commit((prev) => {
          const nextAgents: Record<string, AgentRunState> = {};
          for (const [id, st] of Object.entries(prev.agents)) {
            nextAgents[id] = st.status === "active" ? { ...st, status: "stopped" } : st;
          }
          return {
            ...prev,
            status: "failed",
            failure: message,
            synthesizing: false,
            agents: nextAgents,
            finishedAt: Date.now(),
          };
        });
        pushFeed({ kind: "ai", event: "run_failed", ts: new Date().toISOString(), payload: { error: message } });
      }
    },
    [commit, pushFeed],
  );

  return { run, feed, startRun };
}

export type AiRunApi = ReturnType<typeof useAiRun>;
export type { AgentsResponse };
