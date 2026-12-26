"use client";

/**
 * Live client for the autonomous agent runtime.
 *
 * State is always read from the backend:
 *  - REST for roster, permissions, runs, tasks, inspector, monitors and memory
 *  - realtime WebSocket (HTTP polling fallback) for `kind: "agent"` events
 *  - short polling fallback while an active run is in flight
 *
 * Nothing here invents activity. Progress labels, 3D pulses and the timeline
 * are driven by persisted run/task rows and real emitted events.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useRealtime, type RealtimeStatus, type WsEvent } from "@/lib/realtime";
import type {
  AgentInspector,
  PermissionsState,
  RosterResponse,
  RunDetail,
  RunSummary,
  AgentMonitorItem,
} from "./types";

function errText(err: unknown): string {
  const e = err as { message?: string };
  return e?.message || "Request failed";
}

export interface StartRunPayload {
  query: string;
  symbols?: string[];
  kind?: "research" | "strategy_lab";
  depth?: "fast" | "standard" | "deep";
  options?: Record<string, any>;
}

export function useAgentRuntime() {
  const { status: transport, subscribe } = useRealtime();
  const rosterState = useApi<RosterResponse>("/api/agents/roster");
  const [permissions, setPermissions] = useState<PermissionsState | null>(null);
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [runsLoaded, setRunsLoaded] = useState(false);
  const [activeRunKey, setActiveRunKey] = useState<string | null>(null);
  const activeRef = useRef<string | null>(null);
  const [run, setRun] = useState<RunDetail | null>(null);
  const [runLoading, setRunLoading] = useState(false);
  const [liveEvents, setLiveEvents] = useState<WsEvent[]>([]);
  const [selectedAgentId, setSelectedAgentId] = useState<string>("orchestrator");
  const [inspector, setInspector] = useState<AgentInspector | null>(null);
  const [inspectorLoading, setInspectorLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const runsTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadRuns = useCallback(async (autoSelect = false) => {
    try {
      const res = await api<{ runs: RunSummary[] }>("/api/agents/runs?limit=24", { timeoutMs: 20000 });
      const list = res.runs || [];
      setRuns(list);
      setRunsLoaded(true);
      if (autoSelect && !activeRef.current) {
        let urlKey: string | null = null;
        try {
          urlKey = new URLSearchParams(window.location.search).get("run");
        } catch {
          urlKey = null;
        }
        // Prefer a research run for the default view: monitor runs are single-check jobs and strategy
        // research runs have their own workspace in the Strategy Lab. URL selection always wins.
        const preferred =
          list.find((r) => r.kind !== "monitor" && r.kind !== "strategy_lab") ||
          list.find((r) => r.kind !== "monitor") ||
          list[0];
        const pick = urlKey || preferred?.run_key || null;
        if (pick) {
          activeRef.current = pick;
          setActiveRunKey(pick);
        }
      }
    } catch {
      setRunsLoaded(true);
    }
  }, []);

  const loadRun = useCallback(async (key?: string | null) => {
    const k = key ?? activeRef.current;
    if (!k) return;
    try {
      const detail = await api<RunDetail>(`/api/agents/runs/${encodeURIComponent(k)}`, { timeoutMs: 25000 });
      if (activeRef.current === k) {
        setRun(detail);
        setError(null);
      }
    } catch (err) {
      if (activeRef.current === k) setError(errText(err));
    }
  }, []);

  const scheduleRefresh = useCallback(
    (delay = 180) => {
      if (refreshTimer.current) return;
      refreshTimer.current = setTimeout(() => {
        refreshTimer.current = null;
        void loadRun();
      }, delay);
    },
    [loadRun],
  );

  const scheduleRunsRefresh = useCallback(
    (delay = 350) => {
      if (runsTimer.current) return;
      runsTimer.current = setTimeout(() => {
        runsTimer.current = null;
        void loadRuns(false);
      }, delay);
    },
    [loadRuns],
  );

  /* Initial load: permissions, runs, optional active run from URL. */
  useEffect(() => {
    void loadRuns(true);
    api<PermissionsState>("/api/agents/permissions", { timeoutMs: 20000 })
      .then((p) => setPermissions(p))
      .catch(() => undefined);
  }, [loadRuns]);

  /* Load the active run whenever its key changes. */
  useEffect(() => {
    if (!activeRunKey) {
      setRun(null);
      return;
    }
    setRunLoading(true);
    let alive = true;
    api<RunDetail>(`/api/agents/runs/${encodeURIComponent(activeRunKey)}`, { timeoutMs: 25000 })
      .then((detail) => {
        if (alive && activeRef.current === activeRunKey) {
          setRun(detail);
          setError(null);
        }
      })
      .catch((err) => {
        if (alive && activeRef.current === activeRunKey) setError(errText(err));
      })
      .finally(() => {
        if (alive) setRunLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [activeRunKey]);

  /* Realtime agent events. */
  useEffect(() => {
    return subscribe((evt) => {
      if (evt.kind !== "agent") return;
      setLiveEvents((prev) => [...prev.slice(-260), evt]);
      const rk = String(evt.payload?.run_key || (evt as any).run_id || "");
      if (rk && activeRef.current === rk) {
        const immediate = ["run_completed", "run_failed", "run_paused", "run_resumed", "run_cancelled", "plan_updated", "orchestrator_synthesis", "task_failed", "retry_requested"].includes(evt.event);
        scheduleRefresh(immediate ? 40 : 200);
      }
      if (["run_created", "run_completed", "run_failed", "run_cancelled", "task_failed", "plan_updated"].includes(evt.event)) {
        scheduleRunsRefresh();
      }
    });
  }, [subscribe, scheduleRefresh, scheduleRunsRefresh]);

  /* Polling fallback (also covers the HTTP polling transport). */
  const runActive = Boolean(run && ["queued", "running", "paused"].includes(run.status));
  useEffect(() => {
    if (!runActive) return;
    const id = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void loadRun();
    }, 1000);
    return () => clearInterval(id);
  }, [runActive, loadRun]);

  useEffect(() => {
    const id = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void loadRuns(false);
    }, 8000);
    return () => clearInterval(id);
  }, [loadRuns]);

  useEffect(
    () => () => {
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      if (runsTimer.current) clearTimeout(runsTimer.current);
    },
    [],
  );

  /* Inspector (reloads when the selected agent or the active run changes). */
  const loadInspector = useCallback(async (agentId?: string) => {
    const id = agentId || "orchestrator";
    setInspectorLoading(true);
    try {
      const data = await api<AgentInspector>(`/api/agents/${encodeURIComponent(id)}`, { timeoutMs: 20000 });
      setInspector(data);
    } catch {
      /* keep the previous inspector */
    } finally {
      setInspectorLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadInspector(selectedAgentId);
  }, [selectedAgentId, run?.run_key, run?.status, runs.length, loadInspector]);

  const runMutation = useCallback(
    async (label: string, path: string, body?: unknown) => {
      setBusy(label);
      try {
        const res = await api<any>(path, { method: "POST", body: body ?? {} });
        setError(null);
        return res;
      } catch (err) {
        setError(errText(err));
        throw err;
      } finally {
        setBusy(null);
      }
    },
    [],
  );

  const selectRun = useCallback((key: string | null) => {
    activeRef.current = key;
    setActiveRunKey(key);
    setLiveEvents([]);
    setRun(null);
    setError(null);
  }, []);

  const refreshRuns = useCallback(() => loadRuns(false), [loadRuns]);
  const refreshRun = useCallback(() => loadRun(), [loadRun]);

  const startRun = useCallback(async (payload: StartRunPayload) => {
    setBusy("run");
    try {
      const res = await api<RunDetail>("/api/agents/runs", { method: "POST", body: payload, timeoutMs: 30000 });
      activeRef.current = res.run_key;
      setActiveRunKey(res.run_key);
      setLiveEvents([]);
      setRun(res);
      setError(null);
      void loadRuns(false);
      return res;
    } catch (err) {
      setError(errText(err));
      throw err;
    } finally {
      setBusy(null);
    }
  }, [loadRuns]);

  const runAction = useCallback(
    async (action: "pause" | "resume" | "cancel" | "retry") => {
      const k = activeRef.current;
      if (!k) return;
      setBusy(action);
      try {
        const res = await api<RunDetail>(`/api/agents/runs/${encodeURIComponent(k)}/${action}`, { method: "POST", timeoutMs: 20000 });
        if (res && res.run_key) setRun(res);
        setError(null);
        void loadRuns(false);
      } catch (err) {
        setError(errText(err));
        throw err;
      } finally {
        setBusy(null);
      }
    },
    [loadRuns],
  );

  const restartTask = useCallback(
    async (taskId: number) => {
      const k = activeRef.current;
      if (!k) return;
      setBusy(`restart-${taskId}`);
      try {
        const res = await api<RunDetail>(`/api/agents/runs/${encodeURIComponent(k)}/tasks/${taskId}/restart`, { method: "POST", timeoutMs: 20000 });
        if (res && res.run_key) setRun(res);
        setError(null);
        void loadRuns(false);
      } catch (err) {
        setError(errText(err));
        throw err;
      } finally {
        setBusy(null);
      }
    },
    [loadRuns],
  );

  const assignTask = useCallback(
    async (agentId: string, instruction: string, symbols?: string[]) => {
      setBusy(`assign-${agentId}`);
      try {
        const res = await api<RunDetail>(`/api/agents/${encodeURIComponent(agentId)}/tasks`, {
          method: "POST",
          body: { instruction, symbols: symbols && symbols.length ? symbols : undefined },
          timeoutMs: 25000,
        });
        activeRef.current = res.run_key;
        setActiveRunKey(res.run_key);
        setLiveEvents([]);
        setRun(res);
        setSelectedAgentId(agentId);
        setError(null);
        void loadRuns(false);
        return res;
      } catch (err) {
        setError(errText(err));
        throw err;
      } finally {
        setBusy(null);
      }
    },
    [loadRuns],
  );

  const updateAgentConfig = useCallback(
    async (agentId: string, patch: Record<string, any>) => {
      setBusy("config");
      try {
        const res = await api<AgentInspector>(`/api/agents/${encodeURIComponent(agentId)}/config`, { method: "PUT", body: patch, timeoutMs: 20000 });
        if (selectedAgentId === agentId) setInspector(res);
        setError(null);
        return res;
      } catch (err) {
        setError(errText(err));
        throw err;
      } finally {
        setBusy(null);
      }
    },
    [selectedAgentId],
  );

  /* Permission controls */
  const updatePermissions = useCallback(async (levels: Record<string, boolean>) => {
    setBusy("permissions");
    try {
      const res = await api<PermissionsState>("/api/agents/permissions", { method: "PUT", body: { levels }, timeoutMs: 20000 });
      setPermissions(res);
      setError(null);
      return res;
    } catch (err) {
      setError(errText(err));
      throw err;
    } finally {
      setBusy(null);
    }
  }, []);

  const updateLimits = useCallback(async (limits: Record<string, number>) => {
    setBusy("limits");
    try {
      const res = await api<PermissionsState>("/api/agents/permissions", { method: "PUT", body: { limits }, timeoutMs: 20000 });
      setPermissions(res);
      setError(null);
      return res;
    } catch (err) {
      setError(errText(err));
      throw err;
    } finally {
      setBusy(null);
    }
  }, []);

  const authorizeLive = useCallback(async (phrase: string, limits: Record<string, number>) => {
    setBusy("authorize");
    try {
      const res = await api<PermissionsState>("/api/agents/permissions/authorize-live", { method: "POST", body: { phrase, limits }, timeoutMs: 20000 });
      setPermissions(res);
      setError(null);
      return res;
    } catch (err) {
      setError(errText(err));
      throw err;
    } finally {
      setBusy(null);
    }
  }, []);

  const revokeLive = useCallback(async () => {
    setBusy("revoke");
    try {
      const res = await api<PermissionsState>("/api/agents/permissions/revoke-live", { method: "POST", timeoutMs: 20000 });
      setPermissions(res);
      setError(null);
      return res;
    } catch (err) {
      setError(errText(err));
      throw err;
    } finally {
      setBusy(null);
    }
  }, []);

  const emergencyStop = useCallback(async (engage: boolean) => {
    setBusy("emergency");
    try {
      const res = await api<PermissionsState>("/api/agents/emergency-stop", { method: "POST", body: { engage }, timeoutMs: 20000 });
      setPermissions(res);
      setError(null);
      return res;
    } catch (err) {
      setError(errText(err));
      throw err;
    } finally {
      setBusy(null);
    }
  }, []);

  const effectivePermissions = permissions || rosterState.data?.permission_state || null;

  const activeRun = useMemo(() => run, [run]);

  return {
    transport: transport as RealtimeStatus,
    roster: rosterState.data,
    rosterLoading: rosterState.loading,
    rosterError: rosterState.error,
    permissions: effectivePermissions,
    runs,
    runsLoaded,
    run: activeRun,
    activeRunKey,
    runLoading,
    liveEvents,
    selectedAgentId,
    setSelectedAgentId,
    inspector,
    inspectorLoading,
    busy,
    error,
    clearError: () => setError(null),
    selectRun,
    startRun,
    runAction,
    restartTask,
    assignTask,
    updateAgentConfig,
    updatePermissions,
    updateLimits,
    authorizeLive,
    revokeLive,
    emergencyStop,
    refreshRuns,
    refreshRun,
    refreshInspector: () => loadInspector(selectedAgentId),
  };
}

export type AgentRuntime = ReturnType<typeof useAgentRuntime>;

/** Shared helper: real persisted agent events -> readable line. */
export function isMonitorRun(run: RunSummary | RunDetail | null | undefined): boolean {
  return Boolean(run && run.kind === "monitor");
}

export type MonitorBus = {
  monitors: AgentMonitorItem[];
  reload: () => void;
};
