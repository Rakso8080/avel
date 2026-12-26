"use client";

import { useEffect, useRef, useState } from "react";
import { Clock3, Search, X } from "lucide-react";
import { api, qs } from "@/lib/api";
import { useApi, useNow } from "@/lib/hooks";
import { cn } from "@/lib/format";
import type { MarketStatus } from "@/lib/types";
import { Badge, DataBadge } from "@/components/ui";

export const CLASS_LABELS: Record<string, string> = {
  index: "Indices",
  equity: "Equities",
  crypto: "Crypto",
  forex: "Forex",
  commodity: "Commodities",
  bond: "Government bonds",
  macro: "Macro",
};

export const SCAN_CLASSES = ["index", "equity", "crypto", "forex", "commodity"] as const;

export interface SearchHit {
  symbol: string;
  name: string;
  asset_class: string;
  class_label?: string;
  exchange?: string;
}

export function useDebouncedValue<T>(value: T, delayMs = 180): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(id);
  }, [value, delayMs]);
  return debounced;
}

/** Compact world-clock strip: local time, open sessions and a one-line market summary. */
export function SessionStrip({ className = "" }: { className?: string }) {
  const now = useNow(1000);
  const { data, error } = useApi<MarketStatus>("/api/market/status", [], { refreshMs: 60000 });
  const time = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const date = now.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" });

  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-line/80 bg-surface/60 px-3.5 py-2.5", className)}>
      <span className="flex items-center gap-2 text-[12px] text-ink">
        <Clock3 size={13} className="text-accent" />
        <span className="num font-medium">{time}</span>
        <span className="text-muted">{date}</span>
      </span>
      {error && !data && <span className="text-[11.5px] text-muted">Session status unavailable.</span>}
      {data && (
        <>
          <span className="hidden h-4 w-px bg-line sm:block" />
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {data.sessions.map((s) => (
              <span key={s.name} className="flex items-center gap-1.5 text-[11.5px] text-muted" title={`${s.name}: ${s.status} · ${s.open_local}–${s.close_local} local · next change in ${s.minutes_to_change} min`}>
                <span className={cn("h-1.5 w-1.5 rounded-full", s.status === "open" ? "bg-up" : "bg-muted/50")} />
                <span className={s.status === "open" ? "text-ink" : ""}>{s.name}</span>
              </span>
            ))}
          </span>
          <span className="ml-auto flex items-center gap-2 text-[11.5px] text-muted">
            <Badge tone={data.open_sessions > 0 ? "up" : "neutral"}>{data.open_sessions} open</Badge>
            <span className="hidden max-w-[420px] truncate xl:inline" title={data.summary}>{data.summary}</span>
          </span>
        </>
      )}
    </div>
  );
}

/** Badge showing a quote's data provenance. Always shown for demo quotes. */
export function QuoteSourceBadge({ quote, className = "", compact = false }: { quote?: { is_demo?: boolean; freshness_label?: string; source_label?: string } | null; className?: string; compact?: boolean }) {
  if (!quote) return null;
  const demo = Boolean(quote.is_demo);
  if (compact && !demo) return null;
  return (
    <DataBadge
      isDemo={demo}
      freshnessLabel={demo ? quote.freshness_label || "Demo data" : quote.freshness_label || "Delayed"}
      sourceLabel={quote.source_label}
      className={className}
      title={demo ? `${quote.source_label || "Demo source"} — simulated demo data, not real market data` : `${quote.source_label || "Market provider"} — ${quote.freshness_label || "may be delayed"}`}
    />
  );
}

/** Symbol search input with a debounced dropdown backed by /api/market/search. */
export function AssetSearch({
  onSelect,
  placeholder = "Search symbol or name…",
  className = "",
  clearOnSelect = true,
  autoFocus = false,
  ariaLabel = "Search assets",
}: {
  onSelect: (hit: SearchHit) => void;
  placeholder?: string;
  className?: string;
  clearOnSelect?: boolean;
  autoFocus?: boolean;
  ariaLabel?: string;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchHit[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const debounced = useDebouncedValue(q.trim(), 170);

  useEffect(() => {
    if (!debounced) {
      setResults([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    api<{ results: SearchHit[] }>(`/api/market/search${qs({ q: debounced, limit: 8 })}`)
      .then((res) => {
        if (cancelled) return;
        setResults(res.results || []);
        setActive(0);
        setOpen(true);
      })
      .catch(() => {
        if (!cancelled) setResults([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debounced]);

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  const pick = (hit: SearchHit) => {
    onSelect(hit);
    if (clearOnSelect) setQ("");
    setResults([]);
    setOpen(false);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (results.length) setActive((i) => (i + 1) % results.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (results.length) setActive((i) => (i - 1 + results.length) % results.length);
    } else if (e.key === "Enter") {
      if (open && results[active]) {
        e.preventDefault();
        pick(results[active]);
      }
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  const showEmpty = open && !loading && results.length === 0 && debounced.length > 0;

  return (
    <div ref={boxRef} className={cn("relative", className)}>
      <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          if (e.target.value.trim()) setOpen(true);
        }}
        onFocus={() => {
          if (q.trim()) setOpen(true);
        }}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        className="input pl-9 pr-8"
        aria-label={ariaLabel}
        autoFocus={autoFocus}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        autoComplete="off"
        spellCheck={false}
      />
      {q && (
        <button
          type="button"
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted hover:text-ink"
          onClick={() => {
            setQ("");
            setResults([]);
            setOpen(false);
          }}
          aria-label="Clear search"
        >
          <X size={13} />
        </button>
      )}
      {open && (loading || results.length > 0 || showEmpty) && (
        <div className="glass absolute left-0 top-[calc(100%+6px)] z-40 max-h-80 w-full min-w-[270px] overflow-y-auto rounded-xl p-1.5 shadow-glass" role="listbox">
          {loading && results.length === 0 && <p className="px-2.5 py-2.5 text-[12.5px] text-muted">Searching…</p>}
          {showEmpty && <p className="px-2.5 py-2.5 text-[12.5px] text-muted">No assets found for “{q.trim()}”.</p>}
          {results.map((hit, i) => (
            <button
              key={hit.symbol}
              type="button"
              role="option"
              aria-selected={active === i}
              onMouseMove={() => setActive(i)}
              onClick={() => pick(hit)}
              className={cn("flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition-colors", active === i ? "bg-accent/12" : "hover:bg-surface-2/60")}
            >
              <span className="min-w-0">
                <span className="num block text-[12.5px] font-semibold text-ink">{hit.symbol}</span>
                <span className="block truncate text-[11.5px] text-muted">{hit.name}</span>
              </span>
              <span className="shrink-0 text-[10.5px] uppercase tracking-wider text-muted">{hit.class_label || CLASS_LABELS[hit.asset_class] || hit.asset_class}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
