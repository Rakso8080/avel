"use client";

import Link from "next/link";
import { CalendarClock } from "lucide-react";
import { useApi, useNow } from "@/lib/hooks";
import { cn, fmtDate, relativeTime } from "@/lib/format";
import type { CalendarEvent, MarketStatus } from "@/lib/types";

interface CalendarResponse {
  events: CalendarEvent[];
  next_event: CalendarEvent | null;
}

/** Compact world-clock + session status widget shown in the sidebar. */
export function Atmosphere() {
  const now = useNow(1000);
  const { data: status } = useApi<MarketStatus>("/api/market/status", [], { refreshMs: 60000 });
  const { data: cal } = useApi<CalendarResponse>("/api/calendar?days_ahead=10&days_back=0", []);

  const time = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const date = now.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" });
  const sessions = (status?.sessions || []).slice(0, 6);
  const next = cal?.next_event || null;

  return (
    <div className="rounded-xl border border-line/80 bg-surface/50 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="num text-[15px] font-medium leading-none text-ink">{time}</span>
        <span className="text-[10.5px] uppercase tracking-[0.1em] text-muted">{date}</span>
      </div>
      {sessions.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-x-2.5 gap-y-1" title={status?.summary}>
          {sessions.map((s) => (
            <span key={s.name} className="flex items-center gap-1 text-[10.5px] text-muted">
              <span className={cn("h-1.5 w-1.5 rounded-full", s.status === "open" ? "bg-up" : "bg-muted/50")} />
              {s.name}
            </span>
          ))}
        </div>
      )}
      {next && (
        <Link href="/calendar" className="mt-2.5 flex items-start gap-1.5 border-t border-line/70 pt-2 text-[11px] leading-snug text-muted transition-colors hover:text-ink">
          <CalendarClock size={12} className="mt-0.5 shrink-0 text-accent" />
          <span className="min-w-0">
            <span className="block truncate font-medium text-ink/90">{next.title}</span>
            <span className="block truncate">
              {fmtDate(next.date, { withTime: true })} · {relativeTime(next.date)}
            </span>
          </span>
        </Link>
      )}
    </div>
  );
}
