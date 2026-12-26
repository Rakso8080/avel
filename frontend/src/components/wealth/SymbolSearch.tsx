"use client";

import { useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { api, qs } from "@/lib/api";
import type { Instrument } from "@/lib/types";
import { cn } from "@/lib/format";
import { Spinner } from "@/components/ui";

interface SymbolSearchProps {
  onSelect: (instrument: Instrument) => void;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  autoFocus?: boolean;
  ariaLabel?: string;
}

interface SearchResult extends Partial<Instrument> {
  symbol: string;
  name: string;
  asset_class: string;
  class_label?: string;
  exchange?: string;
}

/** Debounced symbol search against the Avel Trading Pannel instrument catalog. */
export function SymbolSearch({ onSelect, placeholder = "Search symbol or name…", className = "", inputClassName = "", autoFocus = false, ariaLabel = "Search symbols" }: SymbolSearchProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const trimmed = query.trim();

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  useEffect(() => {
    if (trimmed.length < 1) {
      setResults([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api<{ results: SearchResult[] }>(`/api/market/search${qs({ q: trimmed, limit: 8 })}`, { signal: controller.signal })
        .then((res) => {
          setResults(res.results || []);
          setActive(0);
          setOpen(true);
        })
        .catch(() => {
          if (!controller.signal.aborted) setResults([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 170);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [trimmed]);

  const pick = (item: SearchResult) => {
    onSelect(item as Instrument);
    setQuery("");
    setResults([]);
    setOpen(false);
  };

  return (
    <div ref={boxRef} className={cn("relative", className)}>
      <div className="relative">
        <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
        <input
          className={cn("input pl-8 pr-8", inputClassName)}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => { if (results.length > 0) setOpen(true); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActive((i) => (results.length ? (i + 1) % results.length : 0));
              setOpen(true);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActive((i) => (results.length ? (i - 1 + results.length) % results.length : 0));
            } else if (e.key === "Enter" && open && results[active]) {
              e.preventDefault();
              pick(results[active]);
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
          placeholder={placeholder}
          aria-label={ariaLabel}
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus}
        />
        {loading && <Spinner size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2" />}
      </div>

      {open && trimmed.length > 0 && (
        <div className="glass absolute left-0 right-0 top-[calc(100%+5px)] z-40 max-h-72 overflow-y-auto rounded-xl p-1.5 shadow-glass">
          {results.length === 0 ? (
            <p className="px-2.5 py-3 text-[12px] text-muted">{loading ? "Searching…" : `No instruments match “${trimmed}”.`}</p>
          ) : (
            results.map((r, idx) => (
              <button
                key={r.symbol}
                type="button"
                onMouseMove={() => setActive(idx)}
                onClick={() => pick(r)}
                className={cn("flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition-colors", idx === active ? "bg-accent/12" : "hover:bg-surface-2/60")}
              >
                <span className="min-w-0">
                  <span className="block truncate text-[13px] font-medium text-ink">
                    <span className="num mr-2 text-accent">{r.symbol}</span>
                    {r.name}
                  </span>
                  <span className="block truncate text-[11px] text-muted">
                    {(r.class_label || r.asset_class || "").toString()} {r.exchange ? `· ${r.exchange}` : ""}
                  </span>
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
