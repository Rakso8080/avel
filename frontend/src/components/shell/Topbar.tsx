"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, BookOpen, Brain, ChevronDown, Headphones, LogOut, Menu, Minimize2, Search, Settings, TerminalSquare, User as UserIcon, Wifi, WifiOff } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useRealtime } from "@/lib/realtime";
import type { Mode, Workspace } from "@/lib/types";
import { cn } from "@/lib/format";

function useClickOutside(onClose: () => void) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [onClose]);
  return ref;
}

const MODES: { id: Mode; label: string; icon: typeof BookOpen; hint: string }[] = [
  { id: "research", label: "Research", icon: BookOpen, hint: "Editorial light mode" },
  { id: "trading", label: "Trading", icon: TerminalSquare, hint: "Focused dark trading mode" },
  { id: "ai", label: "AI", icon: Brain, hint: "Immersive intelligence mode" },
];

export function Topbar({
  onOpenPalette,
  onOpenMobileNav,
  onToggleFocus,
  unread,
  notificationsOpen,
  onToggleNotifications,
}: {
  onOpenPalette: () => void;
  onOpenMobileNav: () => void;
  onToggleFocus: () => void;
  unread: number;
  notificationsOpen: boolean;
  onToggleNotifications: () => void;
}) {
  const router = useRouter();
  const { user, prefs, updatePrefs, logout } = useAuth();
  const { status } = useRealtime();
  const [wsOpen, setWsOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const wsRef = useClickOutside(() => setWsOpen(false));
  const userRef = useClickOutside(() => setUserOpen(false));

  const workspaces: Workspace[] = Array.isArray(prefs.workspaces) ? prefs.workspaces : [];
  const mode: Mode = prefs.mode === "trading" || prefs.mode === "ai" ? prefs.mode : "research";
  const activeWs = workspaces.find((w) => w.id === prefs.active_workspace) || workspaces.find((w) => w.mode === mode) || { id: mode, name: mode === "trading" ? "Trading Desk" : mode === "ai" ? "AI Lab" : "Research Desk", mode, path: "/" };

  const pickWorkspace = (ws: Workspace) => {
    setWsOpen(false);
    updatePrefs({ active_workspace: ws.id, mode: ws.mode } as any).catch(() => undefined);
    if (ws.path && ws.path !== window.location.pathname) router.push(ws.path);
  };

  const setMode = (next: Mode) => {
    const ws = workspaces.find((w) => w.mode === next);
    updatePrefs({ mode: next, ...(ws ? { active_workspace: ws.id } : {}) } as any).catch(() => undefined);
  };

  const initials = (user?.name || user?.email || "K")
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <header className="glass sticky top-0 z-30 flex h-[58px] items-center justify-between gap-3 rounded-none border-x-0 border-t-0 px-3 md:px-5">
      <div className="flex min-w-0 items-center gap-2">
        <button type="button" className="btn-ghost rounded-lg p-2 md:hidden" onClick={onOpenMobileNav} aria-label="Open navigation">
          <Menu size={18} />
        </button>

        {/* Workspace switcher */}
        <div className="relative" ref={wsRef}>
          <button
            type="button"
            onClick={() => setWsOpen((v) => !v)}
            className="flex items-center gap-2 rounded-lg border border-transparent px-2 py-1.5 text-left transition-colors hover:border-line hover:bg-surface/60"
            aria-haspopup="menu"
            aria-expanded={wsOpen}
          >
            <span className="hidden h-6 w-6 place-items-center rounded-md bg-accent/12 text-[10px] font-semibold uppercase text-accent sm:grid">{activeWs.name.slice(0, 1)}</span>
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-medium leading-tight text-ink">{activeWs.name}</span>
              <span className="hidden text-[10px] uppercase tracking-[0.14em] text-muted sm:block">Workspace</span>
            </span>
            <ChevronDown size={14} className="text-muted" />
          </button>
          {wsOpen && (
            <div className="glass absolute left-0 top-[calc(100%+6px)] z-50 w-64 rounded-xl p-1.5 shadow-glass" role="menu">
              {workspaces.map((ws) => (
                <button
                  key={ws.id}
                  type="button"
                  role="menuitem"
                  onClick={() => pickWorkspace(ws)}
                  className={cn("flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors hover:bg-surface-2/70", ws.id === activeWs.id ? "text-ink" : "text-muted hover:text-ink")}
                >
                  <span>
                    <span className="block font-medium">{ws.name}</span>
                    <span className="block text-[11px] text-muted">{ws.path}</span>
                  </span>
                  {ws.id === activeWs.id && <span className="h-1.5 w-1.5 rounded-full bg-accent" />}
                </button>
              ))}
              <div className="mt-1 border-t border-line px-2.5 pb-1 pt-2 text-[11px] leading-snug text-muted">Workspaces change the visual mode and starting page. Your data and open work stay the same.</div>
            </div>
          )}
        </div>

        {/* Mode switch */}
        <div className="hidden items-center gap-0.5 rounded-lg border border-line bg-surface/60 p-0.5 sm:flex" role="group" aria-label="Visual mode">
          {MODES.map((m) => {
            const Icon = m.icon;
            return (
              <button
                key={m.id}
                type="button"
                title={m.hint}
                aria-pressed={mode === m.id}
                onClick={() => setMode(m.id)}
                className={cn("flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] font-medium transition-colors", mode === m.id ? "bg-accent text-white shadow-soft [data-mode=trading]_&:text-canvas" : "text-muted hover:text-ink")}
              >
                <Icon size={13} />
                <span className="hidden xl:inline">{m.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex items-center gap-1.5">
        <span className="mr-1 hidden items-center gap-1.5 text-[11px] text-muted xl:flex" title={status === "online" ? "Realtime WebSocket connected" : status === "polling" ? "WebSocket is blocked here — live events are arriving over HTTP polling" : status === "connecting" ? "Connecting to realtime channel" : "Realtime channel offline — reconnecting"}>
          {status === "online" ? <Wifi size={13} className="text-up" /> : status === "polling" ? <Wifi size={13} className="text-accent" /> : <WifiOff size={13} className={status === "connecting" ? "text-warn" : "text-down"} />}
          {status === "online" ? "Realtime" : status === "polling" ? "Live" : status === "connecting" ? "Connecting" : "Offline"}
        </span>

        <button type="button" onClick={onOpenPalette} className="hidden items-center gap-2 rounded-lg border border-line bg-surface/70 px-2.5 py-1.5 text-[12px] text-muted transition-colors hover:text-ink xl:flex" aria-label="Open command palette">
          <Search size={14} />
          <span>Search symbols, pages, actions</span>
          <kbd className="ml-2 rounded border border-line px-1.5 py-0.5 font-mono text-[10px] text-muted">⌘K</kbd>
        </button>
        <button type="button" onClick={onOpenPalette} className="btn-ghost rounded-lg p-2 xl:hidden" aria-label="Search">
          <Search size={17} />
        </button>

        <button type="button" onClick={onToggleFocus} className="btn-ghost hidden rounded-lg p-2 sm:inline-flex" aria-label="Enter focus workspace" title="Focus workspace — hide navigation and extras (Ctrl/⌘+Shift+F)">
          <Minimize2 size={17} />
        </button>

        <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("avel:focus-player"))} className="btn-ghost rounded-lg p-2" aria-label="Focus Player" title="Focus Player — ambient soundscapes">
          <Headphones size={17} />
        </button>

        <button type="button" onClick={onToggleNotifications} className={cn("btn-ghost relative rounded-lg p-2", notificationsOpen && "bg-surface-2 text-ink")} aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`} title="Notifications">
          <Bell size={17} />
          {unread > 0 && <span className="absolute right-1 top-1 grid min-w-[16px] place-items-center rounded-full bg-down px-1 text-[9.5px] font-semibold leading-4 text-white">{unread > 99 ? "99+" : unread}</span>}
        </button>

        <div className="relative" ref={userRef}>
          <button type="button" onClick={() => setUserOpen((v) => !v)} className="ml-0.5 grid h-8 w-8 place-items-center rounded-full border border-line bg-surface-2 text-[11px] font-semibold text-ink transition-colors hover:border-accent/50" aria-label="Account menu" aria-haspopup="menu" aria-expanded={userOpen}>
            {initials || <UserIcon size={14} />}
          </button>
          {userOpen && (
            <div className="glass absolute right-0 top-[calc(100%+8px)] z-50 w-60 rounded-xl p-1.5 shadow-glass" role="menu">
              <div className="px-2.5 pb-2 pt-2">
                <p className="truncate text-[13px] font-medium text-ink">{user?.name}</p>
                <p className="truncate text-[11.5px] text-muted">{user?.email}</p>
                {user?.email === "demo@avel.local" && <span className="chip mt-2">Demo workspace</span>}
              </div>
              <div className="my-1 border-t border-line" />
              <button type="button" role="menuitem" className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-muted hover:bg-surface-2/70 hover:text-ink" onClick={() => { setUserOpen(false); router.push("/settings"); }}>
                <Settings size={14} /> Settings & providers
              </button>
              <button type="button" role="menuitem" className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-muted hover:bg-surface-2/70 hover:text-ink" onClick={() => { setUserOpen(false); logout(); }}>
                <LogOut size={14} /> Sign out
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
