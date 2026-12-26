"use client";

/**
 * Fixed top navigation with editorial mega menus (desktop) and an accordion
 * drawer (tablet / mobile). Replaces the old sidebar + top bar chrome.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { motion } from "framer-motion";
import {
  ArrowUpRight,
  Bell,
  BookOpen,
  Brain,
  CandlestickChart,
  ChevronDown,
  Ellipsis,
  Headphones,
  House,
  LogOut,
  Menu,
  Minimize2,
  Palette,
  Search,
  Settings,
  Sparkles,
  TerminalSquare,
  User as UserIcon,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useRealtime } from "@/lib/realtime";
import type { Mode, Workspace } from "@/lib/types";
import { cn } from "@/lib/format";
import { AvelMark } from "@/components/ui";

/* ── Navigation model ─────────────────────────────────────────────────────── */

interface NavLink {
  label: string;
  href: string;
  desc?: string;
}

interface NavGroup {
  heading: string;
  links: NavLink[];
}

interface NavFeature {
  title: string;
  desc?: string;
  href?: string;
  hint?: string;
}

interface NavCategory {
  id: string;
  label: string;
  groups: NavGroup[];
  features: NavFeature[];
}

const ASK = (q: string) => `/research?q=${encodeURIComponent(q)}`;

const NAV: NavCategory[] = [
  {
    id: "markets",
    label: "Markets",
    groups: [
      {
        heading: "Markets overview",
        links: [
          { label: "World Monitor (3D)", href: "/world", desc: "Interactive globe: markets, macro, flows" },
          { label: "Visualization Library", href: "/visualizations", desc: "3D views: globe, networks, terrain" },
          { label: "Live Markets", href: "/markets#overview", desc: "Cross-asset snapshot" },
          { label: "Market Dashboards", href: "/overview", desc: "Breadth, movers and sectors" },
          { label: "Market Pulse Heatmap", href: "/markets#pulse", desc: "Global heatmap with filters" },
          { label: "Global Market Map", href: "/map", desc: "Exchanges and regions" },
        ],
      },
      {
        heading: "Regions & indices",
        links: [
          { label: "Global Indices", href: "/markets#indices", desc: "Levels and period returns" },
          { label: "United States", href: "/markets#global", desc: "S&P 500, Nasdaq, Dow, Russell" },
          { label: "Europe", href: "/markets#global", desc: "FTSE, DAX, CAC, Euro Stoxx" },
          { label: "Asia-Pacific", href: "/markets#global", desc: "Nikkei, Hang Seng, ASX, KOSPI" },
          { label: "Emerging Markets", href: "/markets#global", desc: "Bovespa and regional benchmarks" },
          { label: "Market History", href: "/markets#indices", desc: "1W to 1Y performance" },
        ],
      },
      {
        heading: "Macro, rates & FX",
        links: [
          { label: "Fed & Interest Rates", href: "/markets#rates", desc: "Policy rates, yields, curve" },
          { label: "Economic Calendar", href: "/calendar", desc: "Upcoming releases and events" },
          { label: "World Economy", href: "/markets#world", desc: "Inflation, growth, labour" },
          { label: "Forex & Currencies", href: "/markets#fx", desc: "Major pairs and FX strength" },
          { label: "Government Bonds", href: "/markets#rates", desc: "US, German, UK and Japan yields" },
        ],
      },
      {
        heading: "Companies & real assets",
        links: [
          { label: "Companies", href: "/markets#companies", desc: "Large caps and performance" },
          { label: "Sectors", href: "/markets#sectors", desc: "Average move by sector" },
          { label: "Commodities", href: "/markets#commodities", desc: "Gold, silver, oil, gas" },
          { label: "Crypto", href: "/markets#crypto", desc: "Prices, market cap, dominance" },
        ],
      },
    ],
    features: [
      { title: "World Monitor", desc: "A 3D globe of indices, rates, macro and flows", href: "/world" },
      { title: "Visualization Library", desc: "Explore every 3D market view in this build", href: "/visualizations" },
      { title: "Market Pulse", desc: "Heatmap by asset class, sector and region", href: "/markets#pulse" },
    ],
  },
  {
    id: "research",
    label: "Research",
    groups: [
      {
        heading: "Desk",
        links: [
          { label: "Daily Research", href: "/research#daily", desc: "Today's market note" },
          { label: "Research Library", href: "/research#library", desc: "Saved reports and briefs" },
          { label: "AI Research Desk", href: "/research#ai", desc: "Ask the multi-agent engine" },
          { label: "AI Command Center", href: "/intelligence", desc: "12 agents, live orchestration" },
        ],
      },
      {
        heading: "Ask the desk",
        links: [
          { label: "Company Analysis", href: ASK("Compare NVDA and AMD on valuation, growth and momentum"), desc: "Runs a real AI brief" },
          { label: "Macro Research", href: ASK("Macro outlook: growth, inflation and central bank policy"), desc: "Runs a real AI brief" },
          { label: "Central Banks", href: ASK("Central banks: policy rates, inflation and what they mean for markets"), desc: "Runs a real AI brief" },
          { label: "Recession Watch", href: ASK("Recession watch: what do growth, inflation and rates indicators show?"), desc: "Runs a real AI brief" },
          { label: "Earnings Analysis", href: ASK("Earnings analysis: what is driving the largest US companies?"), desc: "Runs a real AI brief" },
          { label: "Market History", href: ASK("Market history: how have major asset classes performed over the past year?"), desc: "Runs a real AI brief" },
        ],
      },
      {
        heading: "Output & more",
        links: [
          { label: "Saved Reports", href: "/research#library", desc: "Your report library" },
          { label: "Reports", href: "/reports", desc: "Generate and export reports" },
          { label: "AI Daily Mix", href: "/#briefing", desc: "Your personal briefing" },
        ],
      },
    ],
    features: [
      { title: "Open the Command Center", desc: "Twelve agents, real tasks and live events", href: "/intelligence" },
      { title: "Saved research", desc: "Every brief is stored in your library", href: "/research#library" },
    ],
  },
  {
    id: "intelligence",
    label: "Intelligence",
    groups: [
      {
        heading: "AI & signals",
        links: [
          { label: "AI Command Center", href: "/intelligence", desc: "Autonomous multi-agent command center" },
          { label: "AI Strategy Lab", href: "/strategy-lab", desc: "Develop, backtest and challenge strategies" },
          { label: "AI Research Desk", href: "/research#ai", desc: "Multi-agent research" },
          { label: "AI Intelligence Universe (3D)", href: "/visualizations/ai-universe", desc: "Watch the real agents work" },
          { label: "Market Scanner", href: "/discover", desc: "Screen by momentum, RSI, volume" },
          { label: "Market Signals", href: "/discover", desc: "Factual screens, not recommendations" },
          { label: "World Monitor (3D)", href: "/world", desc: "Interactive globe of markets and macro" },
          { label: "Global Market Map", href: "/map", desc: "Exchanges, regions, connections" },
          { label: "Market Pulse Heatmap", href: "/markets#pulse", desc: "Movers across asset classes" },
        ],
      },
      {
        heading: "Your inputs",
        links: [
          { label: "AI Daily Mix", href: "/#briefing", desc: "Personal briefing" },
          { label: "Recommended Research", href: "/#recommended", desc: "Explainable suggestions" },
          { label: "Recently Viewed", href: "/#recently-viewed", desc: "Your recent trail" },
          { label: "Market Playlists", href: "/playlists", desc: "Curated themes" },
          { label: "Saved Research", href: "/research#library", desc: "Reports you have kept" },
        ],
      },
    ],
    features: [
      { title: "AI Strategy Lab", desc: "Agent-driven research from hypothesis to out-of-sample test", href: "/strategy-lab" },
      { title: "AI Intelligence Universe", desc: "A 3D view of the real multi-agent engine", href: "/visualizations/ai-universe" },
      { title: "Global heatmap", desc: "Every tracked instrument, one view", href: "/markets#pulse" },
      { title: "Market dashboards", desc: "Breadth, crypto and provenance", href: "/overview" },
    ],
  },
  {
    id: "tools",
    label: "Trading",
    groups: [
      {
        heading: "Charts & execution",
        links: [
          { label: "Trade", href: "/trade", desc: "Search, buy and sell in a few steps" },
          { label: "Advanced Charts", href: "/terminal", desc: "Candles, indicators, drawings" },
          { label: "Paper Trading", href: "/paper", desc: "Simulated orders and stops" },
          { label: "Live Brokers", href: "/live", desc: "Guarded Alpaca connection" },
          { label: "Connections Center", href: "/connections", desc: "Phantom wallet, brokers, accounts" },
          { label: "Strategy Builder", href: "/strategy", desc: "Rules, versions, validation" },
          { label: "AI Strategy Lab", href: "/strategy-lab", desc: "Agent-driven strategy research" },
          { label: "Backtesting", href: "/backtest", desc: "Walk-forward, costs, metrics" },
        ],
      },
      {
        heading: "Portfolio, risk & records",
        links: [
          { label: "Portfolio", href: "/portfolio", desc: "Holdings, performance, allocation" },
          { label: "Portfolio Universe (3D)", href: "/visualizations/portfolio-universe", desc: "Allocation and concentration in 3D" },
          { label: "Risk & Exposure", href: "/risk", desc: "VaR, drawdown, scenarios" },
          { label: "Trading Journal", href: "/journal", desc: "Decisions, images, patterns" },
          { label: "Reports", href: "/reports", desc: "Daily, portfolio, risk, strategy" },
        ],
      },
      {
        heading: "Discover & news",
        links: [
          { label: "Market Scanner", href: "/discover", desc: "Screen the tracked universe" },
          { label: "Watchlists", href: "/watchlists", desc: "Symbols you follow" },
          { label: "Market Playlists", href: "/playlists", desc: "Curated themes" },
          { label: "Headlines", href: "/news", desc: "News with source labels" },
          { label: "Economic Calendar", href: "/calendar", desc: "Upcoming releases" },
        ],
      },
    ],
    features: [
      { title: "Personal Command Center", desc: "Build your own free-form workspace", href: "/workspaces" },
      { title: "Connections Center", desc: "Phantom wallet, brokers, accounts", href: "/connections" },
    ],
  },
  {
    id: "crypto",
    label: "Crypto",
    groups: [
      {
        heading: "Markets",
        links: [
          { label: "Crypto Markets", href: "/markets#crypto", desc: "Prices, market cap, dominance" },
          { label: "Bitcoin chart", href: "/terminal?symbol=BTC", desc: "BTC in the Terminal" },
          { label: "Ethereum chart", href: "/terminal?symbol=ETH", desc: "ETH in the Terminal" },
          { label: "Global Crypto Heatmap", href: "/markets#pulse", desc: "Crypto and cross-asset tiles" },
          { label: "Crypto Market Stats", href: "/overview", desc: "Market cap, 24h volume, dominance" },
        ],
      },
      {
        heading: "Personal crypto",
        links: [
          { label: "Crypto Watch playlist", href: "/playlists", desc: "Follow your crypto themes" },
          { label: "Scan crypto", href: "/discover", desc: "Momentum, volatility and volume" },
          { label: "AI crypto brief", href: ASK("Analyse this cryptocurrency: ETH. Include volatility, dominance and market structure."), desc: "Runs a real AI brief" },
        ],
      },
    ],
    features: [
      { title: "Crypto playlists", desc: "Organise BTC, ETH and majors into themes", href: "/playlists" },
      { title: "Crypto Watch", desc: "Follow the playlist for daily moves", href: "/playlists" },
    ],
  },
  {
    id: "workspaces",
    label: "Workspaces",
    groups: [
      {
        heading: "Command center",
        links: [
          { label: "Personal Command Center", href: "/workspaces", desc: "Free-form canvas, templates, AI builder" },
          { label: "Visualization Library", href: "/visualizations", desc: "Every 3D visualization in this build" },
          { label: "World Monitor (3D)", href: "/world", desc: "The flagship global view" },
          { label: "Connections Center", href: "/connections", desc: "Wallets, brokers and accounts" },
        ],
      },
      {
        heading: "Your space",
        links: [
          { label: "Market Lounge", href: "/", desc: "Your dashboard" },
          { label: "My Watchlists", href: "/watchlists", desc: "Symbols you follow" },
          { label: "Market Playlists", href: "/playlists", desc: "Themes and collections" },
          { label: "Saved Research", href: "/research#library", desc: "Your report library" },
          { label: "My Portfolio", href: "/portfolio", desc: "Holdings and performance" },
          { label: "Trading Journal", href: "/journal", desc: "Notes and decisions" },
        ],
      },
      {
        heading: "Workspace & settings",
        links: [
          { label: "Customise dashboard", href: "/?customise=1", desc: "Widgets, sizes and order" },
          { label: "Environment studio", href: "/appearance", desc: "Backgrounds, glass materials, presets" },
          { label: "Settings & providers", href: "/settings", desc: "Profile, Daily Mix, API keys" },
          { label: "Reports", href: "/reports", desc: "Daily, portfolio, risk, strategy" },
        ],
      },
    ],
    features: [
      { title: "Personal Command Center", desc: "Drag, resize, connect panels and save your own desks", href: "/workspaces" },
      { title: "Focus workspace", desc: "Ctrl/⌘+Shift+F hides navigation and extras. Esc exits.", hint: "Shortcut" },
    ],
  },
];

const MODES: { id: Mode; label: string; icon: typeof BookOpen; hint: string }[] = [
  { id: "research", label: "Research", icon: BookOpen, hint: "Editorial light mode" },
  { id: "trading", label: "Trading", icon: TerminalSquare, hint: "Focused dark trading mode" },
  { id: "ai", label: "AI", icon: Brain, hint: "Immersive intelligence mode" },
];

/** Which top-level category owns the current route (for the active indicator). */
const CATEGORY_FOR_ROUTE: Record<string, string> = {
  "/markets": "markets", "/world": "markets", "/visualizations": "markets", "/overview": "markets", "/map": "markets", "/calendar": "markets",
  "/research": "research", "/reports": "research", "/playlists": "research",
  "/intelligence": "intelligence", "/strategy-lab": "intelligence", "/discover": "intelligence",
  "/trade": "tools", "/terminal": "tools", "/paper": "tools", "/live": "tools", "/connections": "tools", "/strategy": "tools", "/backtest": "tools",
  "/portfolio": "tools", "/risk": "tools", "/journal": "tools", "/watchlists": "tools", "/news": "tools",
  "/workspaces": "workspaces", "/settings": "workspaces",
};

function categoryForPath(pathname: string): string | null {
  if (!pathname || pathname === "/") return null;
  const first = `/${pathname.split("/").filter(Boolean)[0] ?? ""}`;
  return CATEGORY_FOR_ROUTE[first] ?? null;
}

/* ── Link that closes menus and handles same-page hash scrolling ──────────── */

function useSmartNavigate(onDone: () => void) {
  return useCallback(
    (href: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
      onDone();
      const hashIdx = href.indexOf("#");
      if (hashIdx === -1) return;
      const base = href.slice(0, hashIdx);
      const id = href.slice(hashIdx + 1);
      const reduced = typeof window !== "undefined" && (window.localStorage.getItem("avel.reduced_motion") === "1" || window.matchMedia("(prefers-reduced-motion: reduce)").matches);
      const samePage = window.location.pathname + window.location.search === (base || "/");
      if (samePage && id) {
        e.preventDefault();
        const target = document.getElementById(id);
        if (target) {
          target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
          window.history.replaceState(null, "", `#${id}`);
        } else {
          window.location.href = href;
        }
      }
    },
    [onDone]
  );
}

function DesktopLink({ link, onDone, className = "" }: { link: NavLink; onDone: () => void; className?: string }) {
  const navigate = useSmartNavigate(onDone);
  return (
    <Link href={link.href} onClick={navigate(link.href)} className={cn("group/link flex items-start justify-between gap-2 rounded-lg px-2.5 py-2 transition-colors hover:bg-surface-2/70", className)}>
      <span className="min-w-0">
        <span className="block text-[13px] font-medium leading-snug text-ink group-hover/link:text-accent">{link.label}</span>
        {link.desc && <span className="mt-0.5 block text-[11px] leading-snug text-muted">{link.desc}</span>}
      </span>
      <ArrowUpRight size={12} className="mt-0.5 shrink-0 text-muted opacity-0 transition-opacity group-hover/link:opacity-100" aria-hidden="true" />
    </Link>
  );
}

/* ── TopNav ───────────────────────────────────────────────────────────────── */

export function TopNav({
  onOpenPalette,
  onToggleFocus,
  unread,
  notificationsOpen,
  onToggleNotifications,
}: {
  onOpenPalette: () => void;
  onToggleFocus: () => void;
  unread: number;
  notificationsOpen: boolean;
  onToggleNotifications: () => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, prefs, updatePrefs, logout } = useAuth();
  const { status } = useRealtime();

  const [openId, setOpenId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [accOpen, setAccOpen] = useState<string | null>(null);
  const [userOpen, setUserOpen] = useState(false);

  const navRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const userRef = useRef<HTMLDivElement | null>(null);
  const closeTimer = useRef<number | null>(null);
  const openTimer = useRef<number | null>(null);

  const workspaces: Workspace[] = Array.isArray(prefs.workspaces) ? prefs.workspaces : [];
  const mode: Mode = prefs.mode === "trading" || prefs.mode === "ai" ? prefs.mode : "research";
  const activeWs =
    workspaces.find((w) => w.id === prefs.active_workspace) ||
    workspaces.find((w) => w.mode === mode) || { id: mode, name: mode === "trading" ? "Trading Desk" : mode === "ai" ? "AI Lab" : "Research Desk", mode, path: "/" };

  const closeAll = useCallback(() => {
    setOpenId(null);
    setDrawerOpen(false);
    setUserOpen(false);
  }, []);

  /* Close everything on route change */
  useEffect(() => {
    setOpenId(null);
    setDrawerOpen(false);
    setAccOpen(null);
    setUserOpen(false);
  }, [pathname]);

  /* Clear hover timers on unmount */
  useEffect(
    () => () => {
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
      if (openTimer.current) window.clearTimeout(openTimer.current);
    },
    []
  );

  const cancelClose = useCallback(() => {
    if (closeTimer.current) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);

  const scheduleClose = useCallback(() => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => setOpenId(null), 140);
  }, [cancelClose]);

  const hoverOpen = useCallback((id: string) => {
    if (openTimer.current) window.clearTimeout(openTimer.current);
    openTimer.current = window.setTimeout(() => {
      cancelClose();
      setOpenId(id);
    }, 70);
  }, [cancelClose]);

  const hoverCancelOpen = useCallback(() => {
    if (openTimer.current) {
      window.clearTimeout(openTimer.current);
      openTimer.current = null;
    }
  }, []);

  /* Escape + outside click for the mega menu and the account menu */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenId(null);
        setUserOpen(false);
        setDrawerOpen(false);
      }
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (openId && !panelRef.current?.contains(t) && !navRef.current?.contains(t)) setOpenId(null);
      if (userOpen && !userRef.current?.contains(t)) setUserOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [openId, userOpen]);

  /* Body scroll lock while the mobile drawer is open */
  useEffect(() => {
    if (!drawerOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [drawerOpen]);

  const pickWorkspace = (ws: Workspace) => {
    setUserOpen(false);
    updatePrefs({ active_workspace: ws.id, mode: ws.mode } as any).catch(() => undefined);
    if (ws.path && ws.path !== window.location.pathname) router.push(ws.path);
  };

  const setMode = (next: Mode) => {
    const ws = workspaces.find((w) => w.mode === next);
    updatePrefs({ mode: next, ...(ws ? { active_workspace: ws.id } : {}) } as any).catch(() => undefined);
  };

  const activeCategory = NAV.find((c) => c.id === openId) || null;
  const currentCategory = categoryForPath(pathname);

  const initials = (user?.name || user?.email || "A")
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  const realtimeTitle =
    status === "online"
      ? "Realtime WebSocket connected"
      : status === "polling"
      ? "WebSocket is blocked here — live events are arriving over HTTP polling"
      : status === "connecting"
      ? "Connecting to realtime channel"
      : "Realtime channel offline — reconnecting";

  const doneAndScroll = useSmartNavigate(closeAll);

  return (
    <>
      <header className="app-nav fixed inset-x-0 top-0 z-40 px-3 pt-3 md:px-5" onMouseLeave={scheduleClose}>
        <div className="nav-shell mx-auto flex w-full max-w-[1440px] items-center gap-1.5 md:gap-2">
          {/* Mobile/tablet menu */}
          <button
            type="button"
            className="btn-ghost -ml-1.5 rounded-lg p-2 lg:hidden"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open navigation menu"
            aria-expanded={drawerOpen}
          >
            <Menu size={18} />
          </button>

          <Link href="/" className="nav-pill lg-surface lg-refract flex shrink-0 items-center gap-2.5 rounded-full px-3.5 py-2" data-glass="clear" aria-label="Avel Trading Pannel home" onClick={closeAll}>
            <AvelMark size={25} />
            <span className="flex flex-col justify-center leading-none">
              <span className="font-display text-[13px] font-bold tracking-[0.1em] text-ink">AVEL</span>
              <span className="mt-[3px] hidden whitespace-nowrap text-[6.5px] font-bold uppercase tracking-[0.16em] text-muted sm:block">Trading Pannel</span>
            </span>
          </Link>

          {/* Primary categories */}
          <div ref={navRef} className="nav-pill nav-main lg-surface ml-1 hidden items-center gap-0.5 rounded-full lg:flex xl:gap-1" role="menubar" aria-label="Main navigation" data-glass="clear">
            {NAV.map((cat) => {
              const active = openId === cat.id;
              const current = openId ? active : currentCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  role="menuitem"
                  aria-haspopup="true"
                  aria-expanded={active}
                  aria-controls={`mega-${cat.id}`}
                  aria-current={!openId && currentCategory === cat.id ? "page" : undefined}
                  data-active={current ? "true" : "false"}
                  onClick={() => {
                    hoverCancelOpen();
                    cancelClose();
                    setOpenId((v) => (v === cat.id ? null : cat.id));
                  }}
                  onMouseEnter={() => hoverOpen(cat.id)}
                  onMouseLeave={hoverCancelOpen}
                  className={cn(
                    "nav-link relative flex min-h-[40px] items-center gap-1 rounded-full px-3.5 py-1.5 text-[14px] font-semibold",
                    current ? "text-ink" : "text-muted hover:bg-surface-2/50 hover:text-ink"
                  )}
                >
                  {current && (
                    <motion.span
                      layoutId="nav-active-pill"
                      className="nav-active-indicator"
                      transition={{ type: "spring", stiffness: 520, damping: 38, mass: 0.6 }}
                    />
                  )}
                  {cat.label}
                  <ChevronDown size={12} className={cn("text-muted transition-transform duration-200", active && "rotate-180")} />
                </button>
              );
            })}
          </div>

          <div className="nav-pill nav-actions lg-surface ml-auto flex items-center gap-0.5 rounded-full p-1 sm:gap-1" data-glass="clear">
            {/* Realtime */}
            <span className="mr-0.5 hidden items-center md:flex" title={realtimeTitle}>
              {status === "online" ? (
                <Wifi size={14} className="text-up" aria-label="Realtime online" />
              ) : status === "polling" ? (
                <Wifi size={14} className="text-accent" aria-label="Live over HTTP polling" />
              ) : (
                <WifiOff size={14} className={status === "connecting" ? "text-warn" : "text-down"} aria-label="Realtime offline" />
              )}
            </span>

            {/* Unified trade area */}
            <Link
              href="/trade"
              onClick={closeAll}
              className="btn btn-primary btn-sm ml-1 hidden md:inline-flex"
              aria-label="Open the trade area"
            >
              Trade
            </Link>

            {/* Visual mode switch with a sliding indicator */}
            <div className="hidden items-center gap-0.5 rounded-full border border-line/80 bg-surface/60 p-0.5 shadow-[inset_0_1px_0_rgb(255_255_255/0.05)] sm:flex" role="group" aria-label="Visual mode">
              {MODES.map((m) => {
                const Icon = m.icon;
                const selected = mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    title={m.hint}
                    aria-label={`${m.label} mode`}
                    aria-pressed={selected}
                    onClick={() => setMode(m.id)}
                    className={cn(
                      "relative grid place-items-center rounded-full p-1.5 transition-colors",
                      selected ? (mode === "research" ? "text-white" : "text-canvas") : "text-muted hover:text-ink"
                    )}
                  >
                    {selected && (
                      <motion.span
                        layoutId="nav-mode-pill"
                        className="absolute inset-0 rounded-full bg-accent shadow-soft"
                        transition={{ type: "spring", stiffness: 560, damping: 40, mass: 0.6 }}
                      />
                    )}
                    <Icon size={13} className="relative z-10" />
                  </button>
                );
              })}
            </div>

            {/* Command palette */}
            <button
              type="button"
              onClick={onOpenPalette}
              className="hidden items-center gap-2 rounded-full border border-line/80 bg-surface/60 px-3 py-1.5 text-[12px] font-medium text-muted transition-colors hover:border-accent/40 hover:text-ink 2xl:flex"
              aria-label="Open command palette"
            >
              <Search size={13} />
              <span>Search</span>
              <kbd className="ml-1.5 rounded border border-line px-1.5 py-0.5 font-mono text-[10px] text-muted">⌘K</kbd>
            </button>
            <button type="button" onClick={onOpenPalette} className="btn-ghost rounded-full p-2 2xl:hidden" aria-label="Search symbols, pages and actions">
              <Search size={17} />
            </button>

            <Link
              href="/appearance"
              className="btn-ghost hidden rounded-full p-2 sm:inline-flex"
              aria-label="Environment studio"
              title="Environment studio — backgrounds, glass materials and presets"
            >
              <Palette size={17} />
            </Link>

            <button
              type="button"
              onClick={onToggleFocus}
              className="btn-ghost hidden rounded-full p-2 sm:inline-flex"
              aria-label="Enter focus workspace"
              title="Focus workspace — hide navigation and extras (Ctrl/⌘+Shift+F)"
            >
              <Minimize2 size={17} />
            </button>

            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent("avel:focus-player"))}
              className="btn-ghost hidden rounded-full p-2 sm:inline-flex"
              aria-label="Focus Player"
              title="Focus Player — ambient soundscapes"
            >
              <Headphones size={17} />
            </button>

            <button
              type="button"
              onClick={onToggleNotifications}
              className={cn("btn-ghost relative rounded-full p-2", notificationsOpen && "bg-surface-2 text-ink")}
              aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}
              title="Notifications"
            >
              <Bell size={17} />
              {unread > 0 && (
                <span className="badge-pop absolute right-1 top-1 grid min-w-[16px] place-items-center rounded-full bg-down px-1 text-[9.5px] font-semibold leading-4 text-white shadow-[0_0_0_2px_rgb(var(--canvas))]">
                  {unread > 99 ? "99+" : unread}
                </span>
              )}
            </button>

            {/* Account */}
            <div className="relative" ref={userRef}>
              <button
                type="button"
                onClick={() => setUserOpen((v) => !v)}
                className="ml-0.5 grid h-8 w-8 place-items-center rounded-full border border-line bg-surface-2 text-[11px] font-semibold text-ink transition-colors hover:border-accent/50"
                aria-label="Account menu"
                aria-haspopup="menu"
                aria-expanded={userOpen}
              >
                {initials || <UserIcon size={14} />}
              </button>
              {userOpen && (
                <div className="glass-strong absolute right-0 top-[calc(100%+10px)] z-50 w-72 rounded-xl p-1.5 shadow-glass" role="menu">
                  <div className="px-2.5 pb-2 pt-2">
                    <p className="truncate text-[13px] font-medium text-ink">{user?.name}</p>
                    <p className="truncate text-[11.5px] text-muted">{user?.email}</p>
                    {user?.email === "demo@avel.local" && <span className="chip mt-2">Demo workspace</span>}
                  </div>
                  <div className="my-1 border-t border-line" />
                  <p className="px-2.5 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">Workspaces</p>
                  {workspaces.map((ws) => (
                    <button
                      key={ws.id}
                      type="button"
                      role="menuitem"
                      onClick={() => pickWorkspace(ws)}
                      className={cn(
                        "flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] transition-colors hover:bg-surface-2/70",
                        ws.id === activeWs.id ? "text-ink" : "text-muted hover:text-ink"
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{ws.name}</span>
                        <span className="block truncate text-[10.5px] text-muted">{ws.path}</span>
                      </span>
                      {ws.id === activeWs.id && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />}
                    </button>
                  ))}
                  <div className="my-1 border-t border-line" />
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-muted hover:bg-surface-2/70 hover:text-ink"
                    onClick={() => {
                      setUserOpen(false);
                      router.push("/settings");
                    }}
                  >
                    <Settings size={14} /> Settings &amp; providers
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-muted hover:bg-surface-2/70 hover:text-ink"
                    onClick={() => {
                      setUserOpen(false);
                      logout();
                    }}
                  >
                    <LogOut size={14} /> Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Mega menu panel (desktop) */}
      {activeCategory && (
        <div
          ref={panelRef}
          className="fixed inset-x-0 top-[76px] z-40 hidden px-4 pt-1.5 lg:block xl:px-6"
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
        >
          <div className="mega-panel glass-strong relative mx-auto max-w-[1200px] overflow-hidden rounded-[24px] border border-line/70 p-5 shadow-lift">
            <span aria-hidden="true" className="pointer-events-none absolute inset-x-12 top-0 h-px bg-gradient-to-r from-transparent via-white/55 to-transparent opacity-60" />
            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_236px]">
              <div
                id={`mega-${activeCategory.id}`}
                role="region"
                aria-label={`${activeCategory.label} menu`}
                className="grid gap-x-5 gap-y-5"
                style={{ gridTemplateColumns: `repeat(${Math.min(activeCategory.groups.length, 4)}, minmax(0, 1fr))` }}
              >
                {activeCategory.groups.map((group) => (
                  <div key={group.heading} className="mega-col min-w-0">
                    <p className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">{group.heading}</p>
                    <div className="space-y-0.5">
                      {group.links.map((link) => (
                        <DesktopLink key={`${group.heading}-${link.label}`} link={link} onDone={closeAll} />
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-2 border-t border-line/70 pt-4 lg:border-l lg:border-t-0 lg:pl-5 lg:pt-0">
                <p className="px-1 pb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">Featured</p>
                {activeCategory.features.map((f) =>
                  f.href ? (
                    <DeskFeatureLink key={f.title} feature={f} onDone={closeAll} />
                  ) : (
                    <div key={f.title} className="mega-feature rounded-xl border border-line/70 bg-surface/50 px-3 py-3">
                      <p className="text-[12.5px] font-medium text-ink">{f.title}</p>
                      {f.desc && <p className="mt-1 text-[11px] leading-relaxed text-muted">{f.desc}</p>}
                    </div>
                  )
                )}
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line/60 px-1 pt-3 text-[11px] text-muted">
              <span>
                Signed in as <span className="font-medium text-ink">{activeWs.name}</span> · {mode === "trading" ? "Trading" : mode === "ai" ? "AI" : "Research"} mode
              </span>
              <Link href="/markets" onClick={closeAll} className="inline-flex items-center gap-1 font-medium text-accent hover:underline">
                Open Markets portal
                <ArrowUpRight size={12} />
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Mobile / tablet drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-[60] lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <button type="button" className="absolute inset-0 bg-black/45" aria-label="Close navigation menu" onClick={() => setDrawerOpen(false)} />
          <div className="drawer-panel glass-strong absolute bottom-2 right-2 top-2 flex w-[min(380px,92vw)] flex-col overflow-y-auto rounded-[26px] border border-line/70 p-5 shadow-lift">
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2.5">
                <AvelMark size={24} />
                <span className="flex flex-col leading-none">
                  <span className="font-display text-[13px] font-bold tracking-[0.1em] text-ink">AVEL</span>
                  <span className="mt-[3px] text-[6.5px] font-bold uppercase tracking-[0.16em] text-muted">Trading Pannel</span>
                </span>
              </span>
              <button type="button" className="btn-ghost rounded-full p-2" onClick={() => setDrawerOpen(false)} aria-label="Close navigation menu">
                <X size={18} />
              </button>
            </div>

            <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-line/75 bg-surface-2/40 px-3 py-2">
              <div className="min-w-0">
                <p className="truncate text-[12px] font-medium text-ink">{activeWs.name}</p>
                <p className="text-[10.5px] uppercase tracking-[0.12em] text-muted">Workspace</p>
              </div>
              <div className="flex items-center gap-0.5 rounded-full border border-line/80 bg-surface p-0.5" role="group" aria-label="Visual mode">
                {MODES.map((m) => {
                  const Icon = m.icon;
                  const selected = mode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      title={m.hint}
                      aria-label={`${m.label} mode`}
                      aria-pressed={selected}
                      onClick={() => setMode(m.id)}
                      className={cn(
                        "relative grid place-items-center rounded-full p-1.5 transition-colors",
                        selected ? (mode === "research" ? "text-white" : "text-canvas") : "text-muted hover:text-ink"
                      )}
                    >
                      {selected && (
                        <motion.span
                          layoutId="nav-mode-pill-mobile"
                          className="absolute inset-0 rounded-full bg-accent"
                          transition={{ type: "spring", stiffness: 560, damping: 40, mass: 0.6 }}
                        />
                      )}
                      <Icon size={14} className="relative z-10" />
                    </button>
                  );
                })}
              </div>
            </div>

            <nav className="mt-4 flex-1" aria-label="Mobile navigation">
              {NAV.map((cat) => {
                const open = accOpen === cat.id;
                return (
                  <div key={cat.id} className="border-b border-line/70">
                    <button
                      type="button"
                      className="flex w-full items-center justify-between px-1 py-3.5 text-left text-[14px] font-medium text-ink"
                      onClick={() => setAccOpen((v) => (v === cat.id ? null : cat.id))}
                      aria-expanded={open}
                      aria-controls={`drawer-${cat.id}`}
                    >
                      {cat.label}
                      <ChevronDown size={15} className={cn("text-muted transition-transform duration-200", open && "rotate-180")} />
                    </button>
                    {open && (
                      <div id={`drawer-${cat.id}`} className="space-y-3 pb-4">
                        {cat.groups.map((group) => (
                          <div key={group.heading}>
                            <p className="px-1 pb-1 text-[10px] font-semibold uppercase tracking-[0.15em] text-muted">{group.heading}</p>
                            <div className="space-y-0.5">
                              {group.links.map((link) => (
                                <Link
                                  key={`${cat.id}-${group.heading}-${link.label}`}
                                  href={link.href}
                                  onClick={doneAndScroll(link.href)}
                                  className="block rounded-lg px-2.5 py-2 text-[13px] text-ink transition-colors hover:bg-surface-2/70"
                                >
                                  {link.label}
                                  {link.desc && <span className="mt-0.5 block text-[11px] leading-snug text-muted">{link.desc}</span>}
                                </Link>
                              ))}
                            </div>
                          </div>
                        ))}
                        {cat.features.some((f) => f.href) && (
                          <div className="flex flex-wrap gap-2 px-1 pt-1">
                            {cat.features
                              .filter((f) => f.href)
                              .map((f) => (
                                <Link
                                  key={`feature-${cat.id}-${f.title}`}
                                  href={f.href as string}
                                  onClick={doneAndScroll(f.href as string)}
                                  className="inline-flex items-center gap-1 rounded-full border border-accent/35 bg-accent/[0.07] px-2.5 py-1 text-[11.5px] font-medium text-accent"
                                >
                                  {f.title} <ArrowUpRight size={11} />
                                </Link>
                              ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </nav>

            <div className="mt-4 space-y-1 border-t border-line/70 pt-3">
              <Link href="/settings" onClick={closeAll} className="flex items-center gap-2 rounded-lg px-2 py-2.5 text-[13px] text-muted hover:bg-surface-2/70 hover:text-ink">
                <Settings size={14} /> Settings &amp; providers
              </Link>
              <button type="button" onClick={() => { setDrawerOpen(false); onOpenPalette(); }} className="flex w-full items-center gap-2 rounded-lg px-2 py-2.5 text-left text-[13px] text-muted hover:bg-surface-2/70 hover:text-ink">
                <Search size={14} /> Search symbols, pages, actions
              </button>
              <button type="button" onClick={() => { setDrawerOpen(false); onToggleFocus(); }} className="flex w-full items-center gap-2 rounded-lg px-2 py-2.5 text-left text-[13px] text-muted hover:bg-surface-2/70 hover:text-ink">
                <Minimize2 size={14} /> Focus workspace
              </button>
              <button type="button" onClick={() => { setDrawerOpen(false); logout(); }} className="flex w-full items-center gap-2 rounded-lg px-2 py-2.5 text-left text-[13px] text-muted hover:bg-surface-2/70 hover:text-ink">
                <LogOut size={14} /> Sign out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile bottom dock: 44px targets, safe-area aware, Clear glass. */}
      <MobileDock pathname={pathname || ""} onMore={() => setDrawerOpen(true)} />
    </>
  );
}

const DOCK_LINKS = [
  { href: "/", label: "Home", icon: House, match: (p: string) => p === "/" },
  { href: "/markets", label: "Markets", icon: CandlestickChart, match: (p: string) => p.startsWith("/markets") || p.startsWith("/terminal") || p.startsWith("/trade") || p.startsWith("/watchlists") },
  { href: "/research", label: "Research", icon: BookOpen, match: (p: string) => p.startsWith("/research") || p.startsWith("/reports") || p.startsWith("/news") || p.startsWith("/journal") },
  { href: "/intelligence", label: "AI", icon: Sparkles, match: (p: string) => p.startsWith("/intelligence") || p.startsWith("/visualizations") || p.startsWith("/agents") },
];

function MobileDock({ pathname, onMore }: { pathname: string; onMore: () => void }) {
  return (
    <nav className="mobile-dock lg-surface" data-glass="clear" aria-label="Quick navigation">
      {DOCK_LINKS.map((d) => {
        const Icon = d.icon;
        const active = d.match(pathname);
        return (
          <Link key={d.href} href={d.href} data-active={active ? "true" : "false"} aria-current={active ? "page" : undefined}>
            <Icon size={19} aria-hidden="true" />
            <span>{d.label}</span>
          </Link>
        );
      })}
      <button type="button" onClick={onMore} aria-label="Open full navigation menu">
        <Ellipsis size={19} aria-hidden="true" />
        <span>More</span>
      </button>
    </nav>
  );
}

function DeskFeatureLink({ feature, onDone }: { feature: NavFeature; onDone: () => void }) {
  const navigate = useSmartNavigate(onDone);
  const href = feature.href as string;
  return (
    <Link
      href={href}
      onClick={navigate(href)}
      className="mega-feature group/f block rounded-xl border border-line/70 bg-surface/55 px-3 py-3 transition-all duration-200 hover:-translate-y-0.5 hover:border-accent/40 hover:bg-surface-2/50 hover:shadow-[0_10px_24px_-16px_rgb(0_0_0/0.6)]"
    >
      <span className="flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-medium text-ink group-hover/f:text-accent">{feature.title}</span>
        <ArrowUpRight size={13} className="shrink-0 text-muted transition-transform group-hover/f:-translate-y-0.5 group-hover/f:translate-x-0.5 group-hover/f:text-accent" />
      </span>
      {feature.desc && <span className="mt-1 block text-[11px] leading-relaxed text-muted">{feature.desc}</span>}
    </Link>
  );
}

export default TopNav;
