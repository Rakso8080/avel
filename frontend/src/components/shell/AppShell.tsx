"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** Thin neon scroll progress rail. Purely decorative, disabled for reduced motion. */
function ScrollProgress() {
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const doc = document.documentElement;
      const max = doc.scrollHeight - window.innerHeight;
      setProgress(max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0);
    };
    const onScroll = () => {
      if (!raf) raf = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);
  return <div className="scroll-progress" style={{ transform: `scaleX(${progress})` }} aria-hidden="true" />;
}
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { EnvironmentProvider } from "@/lib/environmentProvider";
import { RealtimeProvider } from "@/lib/realtime";
import { cn } from "@/lib/format";
import { RecentTracker } from "@/lib/recent";
import { ScreenContextProvider } from "@/lib/screen";
import { VizSettingsProvider } from "@/lib/viz/prefs";
import { ScreenAssistant } from "@/components/shell/ScreenAssistant";
import { TopNav } from "@/components/shell/TopNav";
import { FocusBar } from "@/components/shell/FocusBar";
import { CommandPalette } from "@/components/shell/CommandPalette";
import { NotificationsDrawer } from "@/components/shell/NotificationsDrawer";
import { useNotificationFeed } from "@/components/shell/NotificationsPanel";
import { FocusPlayer } from "@/components/shell/FocusPlayer";
import { QuickNoteModal, type QuickNoteRequest } from "@/components/shell/QuickNoteModal";
import { AvelMark } from "@/components/ui";
import { RefractionDefs } from "@/components/art/RefractionDefs";

const FOCUS_KEY = "avel.focus";

function BootScreen({ label }: { label: string }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-canvas">
      <div className="animate-pulse-soft"><AvelMark size={44} /></div>
      <p className="text-[12px] uppercase tracking-[0.22em] text-muted">{label}</p>
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [noteReq, setNoteReq] = useState<QuickNoteRequest>({ open: false });
  const [focus, setFocus] = useState(false);
  const focusLoaded = useRef(false);
  const feed = useNotificationFeed();

  useEffect(() => {
    try {
      setFocus(window.localStorage.getItem(FOCUS_KEY) === "1");
    } catch {
      /* ignore */
    }
    focusLoaded.current = true;
  }, []);

  useEffect(() => {
    if (!focusLoaded.current) return;
    try {
      window.localStorage.setItem(FOCUS_KEY, focus ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [focus]);

  useEffect(() => {
    setNotifOpen(false);
  }, [pathname]);

  // Entering focus hides navigation and notifications; close any open drawer.
  useEffect(() => {
    if (focus) {
      setNotifOpen(false);
    }
  }, [focus]);

  const toggleFocus = useCallback(() => setFocus((v) => !v), []);
  const exitFocus = useCallback(() => setFocus(false), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        toggleFocus();
        return;
      }
      if (e.key === "Escape" && focus) {
        const target = e.target as HTMLElement | null;
        const tag = target?.tagName?.toLowerCase();
        const typing = tag === "input" || tag === "textarea" || tag === "select" || Boolean(target?.isContentEditable);
        const dialogOpen = Boolean(document.querySelector('[role="dialog"][aria-modal="true"]'));
        if (!typing && !dialogOpen) setFocus(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focus, toggleFocus]);

  // Command palette (and any other tool) can toggle focus mode through this event.
  useEffect(() => {
    const onToggle = () => setFocus((v) => !v);
    window.addEventListener("avel:toggle-focus", onToggle);
    return () => window.removeEventListener("avel:toggle-focus", onToggle);
  }, []);

  useEffect(() => {
    const onNote = (e: Event) => {
      const detail = (e as CustomEvent).detail || {};
      setNoteReq({ open: true, entityType: detail.entityType, entityId: detail.entityId, title: detail.title });
    };
    window.addEventListener("avel:quick-note", onNote);
    return () => window.removeEventListener("avel:quick-note", onNote);
  }, []);

  return (
    <div className="flex min-h-screen w-full flex-col" data-focus={focus ? "true" : undefined}>
      <RefractionDefs />
      {!focus && <ScrollProgress />}
      {!focus && (
        <TopNav
          onOpenPalette={() => setPaletteOpen(true)}
          onToggleFocus={toggleFocus}
          unread={feed.unread}
          notificationsOpen={notifOpen}
          onToggleNotifications={() => setNotifOpen((v) => !v)}
        />
      )}
      {focus && <FocusBar onExit={exitFocus} />}

      <div className={cn("flex min-w-0 flex-1 flex-col", focus ? "" : "pt-[72px] lg:pt-[86px]")}>
        <main className={cn("mx-auto w-full max-w-[1400px] flex-1 px-4 pb-28 md:px-8", focus ? "pt-20" : "pt-6 md:pt-8")}>
          <div key={pathname} className="page-enter">{children}</div>
        </main>
        {!focus && (
          <footer className="site-footer mx-auto w-full max-w-[1400px] px-4 pb-8 text-[11px] leading-relaxed text-muted md:px-8">
            Avel Trading Pannel is a research and simulation workspace. Data may be delayed, simulated demo data is always labelled, and nothing here is investment advice. Confirm prices with your broker before you trade.
          </footer>
        )}
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
      {!focus && <NotificationsDrawer open={notifOpen} onClose={() => setNotifOpen(false)} feed={feed} />}
      <FocusPlayer />
      {!focus && <ScreenAssistant />}
      <QuickNoteModal request={noteReq} onClose={() => setNoteReq({ open: false })} />
      <RecentTracker />
    </div>
  );
}

/** Auth gate + realtime provider + application chrome for every signed-in page. */
export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !user) router.replace("/login");
  }, [loading, user, router]);

  if (loading) return <BootScreen label="Loading Avel Trading Pannel" />;
  if (!user) return <BootScreen label="Redirecting to sign in" />;

  return (
    <EnvironmentProvider>
      <RealtimeProvider>
        <ScreenContextProvider>
          <VizSettingsProvider>
            <Shell>{children}</Shell>
          </VizSettingsProvider>
        </ScreenContextProvider>
      </RealtimeProvider>
    </EnvironmentProvider>
  );
}
