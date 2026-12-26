"use client";

// Recent-activity tracking for the "Recently viewed" Lounge widget.
// Visits are stored in the user's server-side preferences (`recent`) so the
// history follows the account across web and desktop. Nothing is tracked until
// the user is signed in, and only in-app routes are recorded.

import { useEffect, useRef } from "react";
import { useAuth } from "@/lib/auth";
import type { Preferences } from "@/lib/types";

export interface RecentItem {
  id: string;
  type: "chart" | "research" | "strategy" | "news" | "playlist" | "page";
  label: string;
  sub?: string;
  href: string;
  ts: string;
}

const MAX_RECENT = 14;
const DEBOUNCE_MS = 500;
const POLL_MS = 400;

function clip(text: string, max = 48): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

const PAGE_LABELS: { prefix: string; label: string; type: RecentItem["type"]; sub: string }[] = [
  { prefix: "/strategy", label: "Strategy Lab", type: "strategy", sub: "Build & validate" },
  { prefix: "/backtest", label: "Backtest", type: "strategy", sub: "Historical simulation" },
  { prefix: "/playlists", label: "Playlists", type: "playlist", sub: "Themed collections" },
  { prefix: "/news", label: "News", type: "news", sub: "Market headlines" },
  { prefix: "/calendar", label: "Calendar", type: "page", sub: "Economic events" },
  { prefix: "/discover", label: "Discover", type: "page", sub: "Opportunity scanner" },
  { prefix: "/intelligence", label: "AI Brain", type: "research", sub: "Live agent activity" },
  { prefix: "/overview", label: "Overview", type: "page", sub: "Global markets" },
  { prefix: "/markets", label: "Markets", type: "page", sub: "All instruments" },
  { prefix: "/portfolio", label: "Portfolio", type: "page", sub: "Holdings & performance" },
  { prefix: "/paper", label: "Paper trading", type: "page", sub: "Simulated orders" },
  { prefix: "/watchlists", label: "Watchlists", type: "page", sub: "Tracked symbols" },
  { prefix: "/map", label: "Global map", type: "page", sub: "Exchanges & sessions" },
  { prefix: "/risk", label: "Risk", type: "page", sub: "Limits & scenarios" },
  { prefix: "/reports", label: "Reports", type: "page", sub: "Saved briefings" },
  { prefix: "/journal", label: "Journal", type: "page", sub: "Decisions & reviews" },
  { prefix: "/live", label: "Live brokers", type: "page", sub: "Guarded connections" },
];

/**
 * Map the current app location to a readable recent-activity entry.
 * Returns null for routes that should not be recorded (home, settings, sign-in).
 */
export function describeLocation(pathname: string, search: URLSearchParams, prefs: Preferences): Omit<RecentItem, "ts"> | null {
  void prefs; // reserved for future personalisation (e.g. custom workspace names)
  const path = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  if (!path || path === "/" || path === "/settings" || path.startsWith("/login")) return null;

  if (path === "/terminal") {
    const symbol = (search.get("symbol") || "").trim().toUpperCase();
    if (symbol) {
      return { id: `chart:${symbol}`, type: "chart", label: `Chart · ${symbol}`, sub: "Terminal", href: `/terminal?symbol=${encodeURIComponent(symbol)}` };
    }
    const tf = (search.get("tf") || "").trim();
    const href = tf ? `/terminal?tf=${encodeURIComponent(tf)}` : "/terminal";
    return { id: `chart:terminal${tf ? `:${tf}` : ""}`, type: "chart", label: "Terminal", sub: "Charts & indicators", href };
  }

  if (path === "/research") {
    const id = search.get("id");
    if (id) {
      return { id: `research:id:${id}`, type: "research", label: "Research report", sub: "AI Research", href: `/research?id=${encodeURIComponent(id)}` };
    }
    const q = (search.get("q") || "").trim();
    if (q) {
      return { id: `research:q:${q}`, type: "research", label: `Research · “${clip(q)}”`, sub: "AI Research", href: `/research?q=${encodeURIComponent(q)}` };
    }
    return { id: "research:home", type: "research", label: "AI Research", sub: "Ask the research desk", href: "/research" };
  }

  for (const page of PAGE_LABELS) {
    if (path === page.prefix || path.startsWith(`${page.prefix}/`)) {
      return { id: `${page.type}:${path}`, type: page.type, label: page.label, sub: page.sub, href: path };
    }
  }

  // Any other in-app workspace route: keep it with a readable fallback label.
  const fallback = path.replace(/^\//, "").split("/")[0].replace(/[-_]/g, " ");
  if (!fallback) return null;
  const label = fallback.charAt(0).toUpperCase() + fallback.slice(1);
  return { id: `page:${path}`, type: "page", label, sub: "Workspace", href: path };
}

/**
 * Headless component that records route visits into `prefs.recent`.
 * Mount once inside the signed-in app shell. Renders nothing.
 */
export function RecentTracker() {
  const { prefs, updatePrefs } = useAuth();
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const updateRef = useRef(updatePrefs);
  updateRef.current = updatePrefs;
  const lastHrefRef = useRef<string | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const currentHref = () => `${window.location.pathname}${window.location.search}`;

    const record = (href: string) => {
      const url = new URL(href, window.location.origin);
      const search = new URLSearchParams(url.search);
      const entry = describeLocation(url.pathname, search, prefsRef.current);
      if (!entry) return;
      const existing: RecentItem[] = Array.isArray(prefsRef.current.recent) ? (prefsRef.current.recent as RecentItem[]) : [];
      if (existing.length > 0 && existing[0]?.href === entry.href) return;
      const next: RecentItem[] = [{ ...entry, ts: new Date().toISOString() }, ...existing.filter((item) => item && item.href !== entry.href)].slice(0, MAX_RECENT);
      // Optimistically remember the write so quick successive visits compare against the new head.
      prefsRef.current = { ...prefsRef.current, recent: next };
      updateRef.current({ recent: next } as any).catch(() => undefined);
    };

    const schedule = (href: string) => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        if (document.visibilityState === "hidden") return;
        record(href);
      }, DEBOUNCE_MS);
    };

    const check = () => {
      const href = currentHref();
      if (href === lastHrefRef.current) return;
      lastHrefRef.current = href;
      schedule(href);
    };

    // Initial visit (after auth has loaded, prefs are available).
    check();
    // Next.js updates history without a reliable DOM event for every navigation;
    // a lightweight location poll catches query-only changes too (e.g. symbol switches).
    const id = window.setInterval(check, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  return null;
}

/** Pure helper for callers that want to add an entry manually (e.g. opening a report). */
export function mergeRecent(existing: RecentItem[] | undefined, entry: Omit<RecentItem, "ts">): RecentItem[] {
  const list = Array.isArray(existing) ? existing : [];
  const item: RecentItem = { ...entry, ts: new Date().toISOString() };
  return [item, ...list.filter((x) => x && x.href !== entry.href)].slice(0, MAX_RECENT);
}
