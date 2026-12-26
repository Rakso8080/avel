"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { AlertTriangle, Bell, Brain, Check, CheckCheck, FlaskConical, Sparkles, Trash2, X } from "lucide-react";
import type { NotificationFeed } from "@/components/shell/NotificationsPanel";
import type { AppNotification } from "@/lib/types";
import { EmptyState, OrbitalLoader } from "@/components/ui";
import { cn, relativeTime } from "@/lib/format";

type Tone = { tile: string; bar: string; dot: string };

function notificationTone(n: AppNotification): Tone {
  const sev = (n.severity || "").toLowerCase();
  if (sev === "critical" || sev === "high") {
    return { tile: "border-down/35 bg-down/10 text-down", bar: "bg-down", dot: "bg-down" };
  }
  if (sev === "medium" || sev === "warning" || sev === "warn") {
    return { tile: "border-warn/35 bg-warn/10 text-warn", bar: "bg-warn", dot: "bg-warn" };
  }
  return { tile: "border-accent/30 bg-accent/10 text-accent", bar: "bg-accent", dot: "bg-accent" };
}

function notificationIcon(n: AppNotification) {
  const sev = (n.severity || "").toLowerCase();
  const kind = (n.kind || "").toLowerCase();
  if (sev === "critical" || sev === "high") return <AlertTriangle size={15} />;
  if (/ai|research|brief|strategy/.test(kind)) return <Brain size={15} />;
  if (/paper|order|fill|trade|backtest/.test(kind)) return <FlaskConical size={15} />;
  if (/price|alert/.test(kind)) return <Sparkles size={15} />;
  return <Bell size={15} />;
}

function NotificationRow({
  n,
  index,
  onOpen,
  onRead,
  onRemove,
}: {
  n: AppNotification;
  index: number;
  onOpen: (n: AppNotification) => void;
  onRead: (id: number) => void;
  onRemove: (id: number) => void;
}) {
  const tone = notificationTone(n);
  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: 26, transition: { duration: 0.16 } }}
      transition={{ duration: 0.26, delay: Math.min(index * 0.03, 0.18), ease: [0.22, 1, 0.36, 1] }}
      className={cn(
        "group relative overflow-hidden rounded-2xl border transition-colors",
        n.read
          ? "border-transparent hover:border-line/70 hover:bg-surface-2/40"
          : "border-line/80 bg-surface-2/45 shadow-[inset_0_1px_0_rgb(255_255_255/0.05)]",
      )}
    >
      {!n.read && <span aria-hidden="true" className={cn("absolute inset-y-3 left-0 w-[2.5px] rounded-full", tone.bar)} />}
      <div className="flex items-start gap-3 px-3 py-3">
        <span className={cn("mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl border", n.read ? "border-line/70 bg-surface/50 text-muted" : tone.tile)}>
          {notificationIcon(n)}
        </span>
        <div className="min-w-0 flex-1">
          <button type="button" className="block w-full text-left" onClick={() => onOpen(n)}>
            <span className="flex items-start justify-between gap-2">
              <span className={cn("text-[13px] leading-snug", n.read ? "text-muted" : "font-medium text-ink")}>{n.title}</span>
              {!n.read && <span className={cn("mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full", tone.dot)} aria-label="Unread" />}
            </span>
            {n.body && <span className="mt-0.5 line-clamp-3 block text-[12px] leading-relaxed text-muted">{n.body}</span>}
            <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px] text-muted/80">
              <span className="rounded-md border border-line/60 bg-surface/40 px-1.5 py-0.5 text-[9.5px] font-medium uppercase tracking-[0.1em]">
                {n.kind.replace(/_/g, " ")}
              </span>
              <span>{relativeTime(n.created_at)}</span>
              {n.link && n.link !== "/" && <span className="font-medium text-accent">Open →</span>}
            </span>
          </button>
        </div>
        <div className="flex shrink-0 flex-col gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          {!n.read && (
            <button type="button" className="btn-ghost rounded-md p-1" onClick={() => onRead(n.id)} aria-label="Mark as read" title="Mark as read">
              <Check size={13} />
            </button>
          )}
          <button type="button" className="btn-ghost rounded-md p-1" onClick={() => onRemove(n.id)} aria-label="Delete notification" title="Delete">
            <Trash2 size={13} />
          </button>
        </div>
      </div>
    </motion.li>
  );
}

export function NotificationsDrawer({ open, onClose, feed }: { open: boolean; onClose: () => void; feed: NotificationFeed }) {
  const router = useRouter();
  const { items, unread, loading, markRead, markAllRead, remove } = feed;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const openItem = (n: AppNotification) => {
    if (!n.read) void markRead(n.id);
    if (n.link) {
      onClose();
      router.push(n.link);
    }
  };

  const unreadItems = items.filter((n) => !n.read);
  const earlierItems = items.filter((n) => n.read);

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[95]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
          <div className="absolute inset-0 bg-black/45 backdrop-blur-[3px]" onClick={onClose} />
          <motion.aside
            initial={{ x: 44, opacity: 0, scale: 0.985 }}
            animate={{ x: 0, opacity: 1, scale: 1 }}
            exit={{ x: 44, opacity: 0, scale: 0.985 }}
            transition={{ type: "spring", stiffness: 380, damping: 34, mass: 0.85 }}
            className="glass-strong absolute bottom-2 right-2 top-2 flex w-[420px] max-w-[94vw] flex-col overflow-hidden rounded-[26px] shadow-lift"
            aria-label="Notifications"
          >
            <span aria-hidden="true" className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-white/55 to-transparent opacity-60" />

            <div className="flex items-start justify-between gap-3 px-5 pb-3.5 pt-5">
              <div>
                <p className="kicker flex items-center gap-2">
                  Inbox
                  {unread > 0 && (
                    <span className="rounded-full border border-accent/40 bg-accent/10 px-1.5 py-px text-[9.5px] font-semibold tracking-[0.04em] text-accent">
                      {unread} unread
                    </span>
                  )}
                </p>
                <h2 className="mt-0.5 font-display text-[1.35rem] leading-tight text-ink">Notifications</h2>
              </div>
              <div className="flex items-center gap-1">
                <button type="button" className="btn btn-sm" onClick={() => void markAllRead()} disabled={unread === 0} title="Mark all as read">
                  <CheckCheck size={13} /> Read all
                </button>
                <button type="button" className="btn-ghost rounded-lg p-2" onClick={onClose} aria-label="Close notifications">
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-3 pb-3">
              {loading && items.length === 0 ? (
                <div className="flex items-center justify-center gap-3 py-14 text-[12.5px] text-muted" role="status">
                  <OrbitalLoader /> Loading notifications…
                </div>
              ) : items.length === 0 ? (
                <EmptyState
                  icon={<Bell size={22} />}
                  title="No notifications yet"
                  message="Price alerts, completed AI runs, paper-trading fills and risk warnings will arrive here in real time."
                />
              ) : (
                <div className="space-y-4">
                  {unreadItems.length > 0 && (
                    <section aria-label="Unread notifications">
                      <p className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">New · {unreadItems.length}</p>
                      <ul className="space-y-1.5">
                        <AnimatePresence initial={false}>
                          {unreadItems.map((n, i) => (
                            <NotificationRow
                              key={n.id}
                              n={n}
                              index={i}
                              onOpen={openItem}
                              onRead={(id) => void markRead(id)}
                              onRemove={(id) => void remove(id)}
                            />
                          ))}
                        </AnimatePresence>
                      </ul>
                    </section>
                  )}
                  {earlierItems.length > 0 && (
                    <section aria-label="Earlier notifications">
                      <p className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted">
                        {unreadItems.length > 0 ? `Earlier · ${earlierItems.length}` : `All · ${earlierItems.length}`}
                      </p>
                      <ul className="space-y-1">
                        <AnimatePresence initial={false}>
                          {earlierItems.map((n, i) => (
                            <NotificationRow
                              key={n.id}
                              n={n}
                              index={i}
                              onOpen={openItem}
                              onRead={(id) => void markRead(id)}
                              onRemove={(id) => void remove(id)}
                            />
                          ))}
                        </AnimatePresence>
                      </ul>
                    </section>
                  )}
                </div>
              )}
            </div>

            <div className="border-t border-line/70 bg-surface/25 px-5 py-3 text-[11px] leading-snug text-muted">
              Notifications come from your own alerts, paper-trading engine and AI runs. Alert triggers include a delay while markets are closed.
            </div>
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
