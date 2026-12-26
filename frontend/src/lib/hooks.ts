"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, qs } from "@/lib/api";
import type { DataStatus, Quote } from "@/lib/types";

interface ApiState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  refetch: () => void;
}

/** GET hook with cancellation, optional polling and manual refetch. */
export function useApi<T = unknown>(path: string | null, deps: unknown[] = [], options: { refreshMs?: number; enabled?: boolean } = {}): ApiState<T> {
  const { refreshMs, enabled = true } = options;
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(path) && enabled);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const pathRef = useRef(path);
  pathRef.current = path;

  useEffect(() => {
    if (!path || !enabled) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    api<T>(path, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((err: any) => {
        if (controller.signal.aborted || err?.name === "AbortError") return;
        setError(err?.message || "Request failed");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, enabled, tick, ...deps]);

  useEffect(() => {
    if (!refreshMs || !path || !enabled) return;
    const id = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      api<T>(pathRef.current as string)
        .then((result) => setData(result))
        .catch(() => undefined);
    }, refreshMs);
    return () => clearInterval(id);
  }, [refreshMs, path, enabled]);

  const refetch = useCallback(() => setTick((t) => t + 1), []);
  return { data, loading, error, refetch };
}

interface QuotesState {
  quotes: Record<string, Quote>;
  list: Quote[];
  loading: boolean;
  error: string | null;
  dataStatus: DataStatus | null;
  refetch: () => void;
}

/** Batch quotes hook with optional polling. */
export function useQuotes(symbols: string[], refreshMs = 45000): QuotesState {
  const key = Array.from(new Set(symbols.map((s) => s.toUpperCase()).filter(Boolean))).sort().join(",");
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [dataStatus, setDataStatus] = useState<DataStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!key) {
      setQuotes({});
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    api<{ quotes: Quote[]; data_status: DataStatus }>(`/api/market/quotes${qs({ symbols: key })}`, { signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return;
        const map: Record<string, Quote> = {};
        for (const q of res.quotes || []) {
          if (q.symbol && !q.error) map[q.symbol] = q;
        }
        setQuotes(map);
        setDataStatus(res.data_status || null);
        setError(null);
      })
      .catch((err: any) => {
        if (controller.signal.aborted || err?.name === "AbortError") return;
        setError(err?.message || "Quotes unavailable");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [key, tick]);

  useEffect(() => {
    if (!key || !refreshMs) return;
    const id = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      api<{ quotes: Quote[]; data_status: DataStatus }>(`/api/market/quotes${qs({ symbols: key })}`)
        .then((res) => {
          const map: Record<string, Quote> = {};
          for (const q of res.quotes || []) if (q.symbol && !q.error) map[q.symbol] = q;
          setQuotes(map);
          setDataStatus(res.data_status || null);
        })
        .catch(() => undefined);
    }, refreshMs);
    return () => clearInterval(id);
  }, [key, refreshMs]);

  const refetch = useCallback(() => setTick((t) => t + 1), []);
  return { quotes, list: Object.values(quotes), loading, error, dataStatus, refetch };
}

/** Local clock hook. */
export function useNow(intervalMs = 1000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
