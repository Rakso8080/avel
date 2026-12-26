"use client";

// Floating glass control for the distraction-reduced Focus workspace.
// Shows only essentials: local time, a few favourite quotes, current mode and an exit control.

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useQuotes } from "@/lib/hooks";
import { cn, fmtPct, fmtPrice, trendClass } from "@/lib/format";

function resolvedTimeZone(tz?: string): string {
  const candidate = tz || (typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC") || "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: candidate }).format(new Date());
    return candidate;
  } catch {
    return "UTC";
  }
}

function shortZoneLabel(tz: string, date: Date): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(date);
    const name = parts.find((p) => p.type === "timeZoneName")?.value || "";
    if (name && name.length <= 7) return name;
  } catch {
    /* ignore */
  }
  return tz.split("/").pop()?.replace(/_/g, " ") || tz;
}

function useClock(intervalMs = 15000) {
  // Tick at a fixed cadence; minute precision is enough for a calm focus bar.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function FocusBar({ onExit }: { onExit: () => void }) {
  const { user, prefs } = useAuth();
  const now = useClock(15000);
  const tz = resolvedTimeZone(user?.timezone);
  const favorites = (Array.isArray(prefs.favorites) ? prefs.favorites : []).slice(0, 3).map((s) => String(s).toUpperCase());
  const { quotes } = useQuotes(favorites, 30000);
  const mode = prefs.mode === "trading" || prefs.mode === "ai" ? prefs.mode : "research";
  const modeLabel = mode === "trading" ? "Trading" : mode === "ai" ? "AI" : "Research";
  const list = favorites.map((s) => quotes[s]).filter((q) => q && !q.error && q.price !== null).slice(0, 3);

  let clock = "--:--";
  let zone = tz.split("/").pop()?.replace(/_/g, " ") || tz;
  if (now) {
    try {
      clock = now.toLocaleTimeString([], { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false });
    } catch {
      clock = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
    }
    zone = shortZoneLabel(tz, now);
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-40 flex justify-center px-3">
      <div
        className="glass-strong pointer-events-auto flex max-w-[calc(100vw-1.5rem)] items-center gap-3 rounded-full py-1.5 pl-4 pr-1.5 sm:gap-4"
        role="toolbar"
        aria-label="Focus workspace controls"
      >
        <span className="flex shrink-0 items-baseline gap-1.5" title={`Local time in ${tz}`}>
          <span className="num text-[13.5px] font-semibold leading-none text-ink">{clock}</span>
          <span className="hidden text-[10px] font-medium uppercase tracking-[0.12em] text-muted sm:inline">{zone}</span>
        </span>

        {list.length > 0 && (
          <>
            <span className="hidden h-4 w-px bg-line md:block" aria-hidden="true" />
            <span className="hidden items-center gap-3 md:flex" aria-label="Favourite markets">
              {list.map((q) => (
                <span key={q.symbol} className="flex items-center gap-1.5 whitespace-nowrap text-[12px]" title={`${q.name}${q.is_demo ? " · Demo data" : ""} · ${q.source_label || q.source}`}>
                  <span className="num font-medium text-ink">{q.symbol}</span>
                  {q.is_demo && <span className="h-1.5 w-1.5 rounded-full bg-warn" title="Demo data" aria-label="Demo data" />}
                  <span className="num text-muted">{fmtPrice(q.price, q.unit, q.asset_class)}</span>
                  <span className={cn("num text-[11.5px]", trendClass(q.change_pct))}>{fmtPct(q.change_pct)}</span>
                </span>
              ))}
            </span>
          </>
        )}

        <span className="hidden h-4 w-px bg-line sm:block" aria-hidden="true" />
        <span className="hidden shrink-0 items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted sm:flex" title="Current visual mode">
          <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
          {modeLabel}
        </span>

        <button
          type="button"
          onClick={onExit}
          className="press flex shrink-0 items-center gap-1.5 rounded-full border border-line/80 bg-surface/70 px-2.5 py-1.5 text-[11.5px] font-medium text-ink transition-colors hover:border-accent/50 hover:bg-surface-2"
          aria-label="Exit focus workspace"
          title="Exit focus workspace (Esc)"
        >
          <X size={13} />
          <span className="hidden sm:inline">Exit focus</span>
          <kbd className="ml-0.5 hidden rounded border border-line px-1 font-mono text-[9.5px] text-muted lg:inline">Esc</kbd>
        </button>
      </div>
    </div>
  );
}

export default FocusBar;
