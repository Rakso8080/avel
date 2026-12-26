"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { syncPushSubscription } from "@/lib/push";
import { useRealtime } from "@/lib/realtime";
import { useToast } from "@/lib/toast";
import type { AppNotification } from "@/lib/types";

function inQuietHours(quiet: { enabled?: boolean; start?: string; end?: string } | undefined): boolean {
  if (!quiet?.enabled || !quiet.start || !quiet.end) return false;
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes();
  const parse = (s: string) => {
    const [h, m] = s.split(":").map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const start = parse(quiet.start);
  const end = parse(quiet.end);
  if (start === end) return false;
  return start < end ? mins >= start && mins < end : mins >= start || mins < end;
}

export interface NotificationFeed {
  items: AppNotification[];
  unread: number;
  loading: boolean;
  refresh: () => Promise<void>;
  markRead: (id: number) => Promise<void>;
  markAllRead: () => Promise<void>;
  remove: (id: number) => Promise<void>;
}

/** Shared notification state: REST + realtime pushes + optional desktop notifications. */
export function useNotificationFeed(): NotificationFeed {
  const { prefs } = useAuth();
  const { subscribe } = useRealtime();
  const toast = useToast();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  const refresh = useCallback(async () => {
    try {
      const data = await api<{ notifications: AppNotification[]; unread_count: number }>("/api/notifications");
      setItems(data.notifications || []);
      setUnread(data.unread_count || 0);
    } catch {
      /* keep last known state */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), 45000);
    return () => window.clearInterval(id);
  }, [refresh]);

  // Keep the phone's Web Push subscription registered with the server.
  useEffect(() => {
    void syncPushSubscription();
  }, []);

  useEffect(() => {
    return subscribe((event) => {
      if (event.kind !== "notification" && event.event !== "alert_triggered" && event.event !== "notification_created") return;
      const payload = event.payload || {};
      const title = String(payload.title || "Avel Trading Pannel notification");
      const body = String(payload.body || payload.message || "");
      void refresh();
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        toast.info(body ? `${title} — ${body}` : title);
      }
      const nPrefs = prefsRef.current.notifications || {};
      if (nPrefs.desktop && !inQuietHours(nPrefs.quiet_hours) && typeof Notification !== "undefined" && Notification.permission === "granted" && typeof document !== "undefined" && document.visibilityState !== "visible") {
        try {
          new Notification(title, { body });
        } catch {
          /* ignore */
        }
      }
    });
  }, [subscribe, refresh, toast]);

  const markRead = useCallback(async (id: number) => {
    setItems((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    setUnread((u) => Math.max(0, u - 1));
    try {
      const res = await api<{ unread_count: number }>(`/api/notifications/${id}/read`, { method: "POST" });
      setUnread(res.unread_count ?? 0);
    } catch {
      void refresh();
    }
  }, [refresh]);

  const markAllRead = useCallback(async () => {
    setItems((prev) => prev.map((n) => ({ ...n, read: true })));
    setUnread(0);
    try {
      await api("/api/notifications/read-all", { method: "POST" });
    } catch {
      void refresh();
    }
  }, [refresh]);

  const remove = useCallback(async (id: number) => {
    const target = items.find((n) => n.id === id);
    setItems((prev) => prev.filter((n) => n.id !== id));
    if (target && !target.read) setUnread((u) => Math.max(0, u - 1));
    try {
      await api(`/api/notifications/${id}`, { method: "DELETE" });
    } catch {
      void refresh();
    }
  }, [items, refresh]);

  return { items, unread, loading, refresh, markRead, markAllRead, remove };
}
