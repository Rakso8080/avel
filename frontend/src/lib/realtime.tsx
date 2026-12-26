"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, wsUrl } from "@/lib/api";
import { useAuth } from "@/lib/auth";

export interface WsEvent {
  kind: string;
  event: string;
  payload: Record<string, any>;
  ts: string;
  run_id?: string;
  seq?: number;
  [key: string]: any;
}

type Listener = (event: WsEvent) => void;
export type RealtimeStatus = "connecting" | "online" | "polling" | "offline";

interface RealtimeValue {
  status: RealtimeStatus;
  subscribe: (listener: Listener) => () => void;
}

const RealtimeContext = createContext<RealtimeValue | null>(null);

const POLL_INTERVAL_MS = 1500;

/**
 * Realtime channel: WebSocket first, automatic HTTP polling fallback.
 *
 * Some networks and preview proxies block WebSocket upgrades. When the socket
 * cannot connect (or drops), the provider polls GET /api/events/poll and feeds
 * the exact same event envelopes to subscribers, so AI Brain runs, research
 * progress and notifications still work. The socket keeps retrying in the
 * background and takes over again when it opens.
 */
export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const { token } = useAuth();
  const [status, setStatus] = useState<RealtimeStatus>("connecting");
  const listeners = useRef<Set<Listener>>(new Set());

  useEffect(() => {
    if (!token) return;
    let stopped = false;
    let retries = 0;
    let socket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let polling = false;
    let pollInFlight = false;
    let lastSeq: number | null = null;

    const dispatch = (evt: WsEvent) => {
      if (typeof evt?.seq === "number") {
        lastSeq = lastSeq === null ? evt.seq : Math.max(lastSeq, evt.seq);
      }
      listeners.current.forEach((fn) => {
        try {
          fn(evt);
        } catch {
          /* listener errors must not break the channel */
        }
      });
    };

    const pollOnce = async () => {
      if (stopped || pollInFlight) return;
      pollInFlight = true;
      try {
        const path = lastSeq === null ? "/api/events/poll" : `/api/events/poll?since=${lastSeq}`;
        const res = await api<{ events: WsEvent[]; last_seq: number }>(path, { timeoutMs: 8000 });
        if (stopped) return;
        if (typeof res.last_seq === "number") {
          lastSeq = lastSeq === null ? res.last_seq : Math.max(lastSeq, res.last_seq);
        }
        for (const evt of res.events || []) dispatch(evt);
      } catch {
        /* keep polling; the next tick retries */
      } finally {
        pollInFlight = false;
      }
    };

    const startPolling = () => {
      if (polling || stopped) return;
      polling = true;
      setStatus("polling");
      void pollOnce();
      pollTimer = setInterval(() => {
        if (typeof document !== "undefined" && document.hidden) return;
        void pollOnce();
      }, POLL_INTERVAL_MS);
    };

    const stopPolling = () => {
      polling = false;
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    };

    const connect = () => {
      if (stopped) return;
      if (!polling) setStatus("connecting");
      try {
        socket = new WebSocket(wsUrl(token));
      } catch {
        startPolling();
        return;
      }
      socket.onopen = () => {
        if (stopped) return;
        retries = 0;
        stopPolling();
        setStatus("online");
      };
      socket.onmessage = (event) => {
        try {
          dispatch(JSON.parse(event.data) as WsEvent);
        } catch {
          /* ignore malformed frames */
        }
      };
      socket.onclose = () => {
        if (stopped) return;
        startPolling();
        retries = Math.min(retries + 1, 5);
        retryTimer = setTimeout(connect, Math.min(20000, 1500 * 2 ** retries));
      };
      socket.onerror = () => {
        try {
          socket?.close();
        } catch {
          /* ignore */
        }
      };
    };

    connect();
    const ping = setInterval(() => {
      if (socket && socket.readyState === WebSocket.OPEN) {
        try {
          socket.send("ping");
        } catch {
          /* ignore */
        }
      }
    }, 25000);

    return () => {
      stopped = true;
      clearInterval(ping);
      if (retryTimer) clearTimeout(retryTimer);
      if (pollTimer) clearInterval(pollTimer);
      try {
        socket?.close();
      } catch {
        /* ignore */
      }
    };
  }, [token]);

  const subscribe = useCallback((listener: Listener) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);

  const value = useMemo(() => ({ status, subscribe }), [status, subscribe]);
  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime(): RealtimeValue {
  const ctx = useContext(RealtimeContext);
  if (!ctx) return { status: "offline", subscribe: () => () => undefined };
  return ctx;
}
