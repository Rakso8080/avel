"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  Activity, BarChart3, BookOpen, Brain, Briefcase, CalendarDays, Compass, FileText, FlaskConical, Globe2, History, Layers, LayoutGrid, ListMusic, Newspaper, PanelLeftClose, PanelLeftOpen, Pencil, Radio, Settings, Shield, Star, TrendingUp, X,
  type LucideIcon,
} from "lucide-react";
import { AvelMark, Wordmark } from "@/components/ui";
import { cn } from "@/lib/format";
import { Atmosphere } from "@/components/shell/Atmosphere";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  hint?: string;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Discover",
    items: [
      { href: "/", label: "Market Lounge", icon: LayoutGrid, hint: "Your personalised starting point" },
      { href: "/overview", label: "Overview", icon: Compass, hint: "Global market overview" },
      { href: "/markets", label: "Markets", icon: BarChart3, hint: "Indices, equities, FX, crypto and more" },
      { href: "/discover", label: "Discover", icon: TrendingUp, hint: "Scanner, movers and ideas" },
      { href: "/map", label: "Global Map", icon: Globe2, hint: "Exchanges, sessions and trade flows" },
      { href: "/news", label: "News", icon: Newspaper, hint: "Market news with AI context" },
      { href: "/calendar", label: "Calendar", icon: CalendarDays, hint: "Economic calendar" },
      { href: "/playlists", label: "Playlists", icon: ListMusic, hint: "Curated market themes" },
    ],
  },
  {
    label: "Intelligence",
    items: [
      { href: "/research", label: "AI Research", icon: BookOpen, hint: "Multi-agent research reports" },
      { href: "/intelligence", label: "AI Brain", icon: Brain, hint: "Live view of the agent engine" },
      { href: "/terminal", label: "Terminal", icon: Activity, hint: "Pro charting workspace" },
      { href: "/watchlists", label: "Watchlists", icon: Star, hint: "Track your symbols" },
    ],
  },
  {
    label: "Wealth",
    items: [
      { href: "/portfolio", label: "Portfolio", icon: Briefcase, hint: "Holdings, P&L and allocation" },
      { href: "/risk", label: "Risk", icon: Shield, hint: "Exposure, correlation and scenarios" },
      { href: "/reports", label: "Reports", icon: FileText, hint: "Market and portfolio reports" },
    ],
  },
  {
    label: "Trading",
    items: [
      { href: "/strategy", label: "Strategy Lab", icon: FlaskConical, hint: "Build rules-based strategies" },
      { href: "/backtest", label: "Backtest", icon: History, hint: "Historical simulation" },
      { href: "/paper", label: "Paper Trading", icon: Layers, hint: "Simulated order execution" },
      { href: "/live", label: "Live Brokers", icon: Radio, hint: "Read-only broker connections" },
      { href: "/journal", label: "Journal", icon: Pencil, hint: "Trade journal and review" },
    ],
  },
];

function NavLink({ item, active, collapsed, onNavigate }: { item: NavItem; active: boolean; collapsed: boolean; onNavigate?: () => void }) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      title={collapsed ? item.label : item.hint}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group relative flex items-center gap-2.5 rounded-lg px-2.5 py-[7px] text-[13px] font-medium transition-colors",
        collapsed && "justify-center px-0",
        active ? "bg-accent/12 text-ink" : "text-muted hover:bg-surface-2/60 hover:text-ink",
      )}
    >
      {active && <span className="absolute left-0 top-1/2 h-4 w-[2.5px] -translate-y-1/2 rounded-r-full bg-accent" />}
      <Icon size={16} className={cn("shrink-0", active ? "text-accent" : "text-muted group-hover:text-ink")} strokeWidth={active ? 2.1 : 1.8} />
      {!collapsed && <span className="truncate">{item.label}</span>}
    </Link>
  );
}

function SidebarBody({ collapsed, onToggleCollapsed, onNavigate }: { collapsed: boolean; onToggleCollapsed?: () => void; onNavigate?: () => void }) {
  const pathname = usePathname() || "/";
  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));
  const settingsActive = pathname.startsWith("/settings");

  return (
    <div className="flex h-full flex-col">
      <div className={cn("flex items-center border-b border-line/70 px-3.5 py-3", collapsed ? "justify-center px-0" : "justify-between gap-2")}>
        <Link href="/" className="flex min-w-0 items-center gap-2.5" aria-label="Avel Trading Pannel home" onClick={onNavigate}>
          <AvelMark size={28} />
          {!collapsed && <Wordmark compact />}
        </Link>
        {!collapsed && onToggleCollapsed && (
          <button type="button" className="btn-ghost hidden rounded-md p-1.5 md:inline-flex" onClick={onToggleCollapsed} aria-label="Collapse sidebar" title="Collapse sidebar">
            <PanelLeftClose size={16} />
          </button>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto px-2.5 py-3" aria-label="Main navigation">
        {NAV_GROUPS.map((group) => (
          <div key={group.label} className="mb-4 last:mb-0">
            {!collapsed && <p className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-[0.18em] text-muted/80">{group.label}</p>}
            {collapsed && <div className="mx-auto mb-2 h-px w-6 bg-line/70" />}
            <div className="space-y-0.5">
              {group.items.map((item) => (
                <NavLink key={item.href} item={item} active={isActive(item.href)} collapsed={collapsed} onNavigate={onNavigate} />
              ))}
            </div>
          </div>
        ))}
        <div className="mt-2 border-t border-line/70 pt-3">
          <NavLink item={{ href: "/settings", label: "Settings", icon: Settings, hint: "Preferences, providers and security" }} active={settingsActive} collapsed={collapsed} onNavigate={onNavigate} />
        </div>
      </nav>

      <div className={cn("border-t border-line/70 p-2.5", collapsed && "flex flex-col items-center gap-2")}>
        {collapsed ? (
          <>
            <span className="h-2 w-2 rounded-full bg-accent/70" title="Market Atmosphere" />
            {onToggleCollapsed && (
              <button type="button" className="btn-ghost rounded-md p-1.5" onClick={onToggleCollapsed} aria-label="Expand sidebar" title="Expand sidebar">
                <PanelLeftOpen size={16} />
              </button>
            )}
          </>
        ) : (
          <Atmosphere />
        )}
      </div>
    </div>
  );
}

export function Sidebar({ collapsed, onToggleCollapsed, mobileOpen, onCloseMobile }: { collapsed: boolean; onToggleCollapsed: () => void; mobileOpen: boolean; onCloseMobile: () => void }) {
  return (
    <>
      <aside className={cn("sticky top-0 z-20 hidden h-screen shrink-0 border-r border-line/70 bg-surface/55 backdrop-blur-md transition-[width] duration-300 ease-calm md:block", collapsed ? "w-[68px]" : "w-[248px]")} aria-label="Sidebar">
        <SidebarBody collapsed={collapsed} onToggleCollapsed={onToggleCollapsed} />
      </aside>

      <AnimatePresence>
        {mobileOpen && (
          <motion.div className="fixed inset-0 z-[90] md:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="absolute inset-0 bg-black/45 backdrop-blur-sm" onClick={onCloseMobile} />
            <motion.aside initial={{ x: -280 }} animate={{ x: 0 }} exit={{ x: -280 }} transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }} className="absolute left-0 top-0 h-full w-[264px] border-r border-line bg-surface shadow-lift" aria-label="Mobile navigation">
              <button type="button" className="btn-ghost absolute right-2.5 top-3 z-10 rounded-md p-1.5" onClick={onCloseMobile} aria-label="Close navigation">
                <X size={16} />
              </button>
              <SidebarBody collapsed={false} onNavigate={onCloseMobile} />
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
