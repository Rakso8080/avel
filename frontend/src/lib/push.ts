"use client";

// Web Push helpers for the installed app. The service worker shows the
// notification; this module subscribes the browser, syncs the subscription
// with the backend and manages devices for the signed-in user.

import { API_BASE, ApiError, api, getToken } from "@/lib/api";

export interface PushDevice {
  id: number;
  device_label: string;
  enabled: boolean;
  created_at: string | null;
  last_success_at: string | null;
  last_failure_at: string | null;
  last_error: string;
  failure_count: number;
}

export interface PushStatus {
  enabled: boolean;
  public_key: string | null;
  config_error: string | null;
  subscription_count: number;
  current_subscription_id: number | null;
  subscriptions: PushDevice[];
  max_subscriptions: number;
}

export interface PushResult {
  ok: boolean;
  message: string;
  sent: number;
  failed: number;
  removed: number;
  skipped: string | null;
  errors: string[];
}

export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    typeof Notification !== "undefined"
  );
}

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return Boolean(window.matchMedia?.("(display-mode: standalone)").matches || nav.standalone === true);
}

export function isIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function notificationPermission(): NotificationPermission | "unsupported" {
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.permission;
}

export function deviceLabel(): string {
  if (typeof navigator === "undefined") return "Browser device";
  const ua = navigator.userAgent;
  const os = /iPhone|iPad|iPod/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Mac OS X|Macintosh/.test(ua)
        ? "macOS"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : "Browser";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /CriOS/.test(ua)
      ? "Chrome"
      : /FxiOS/.test(ua)
        ? "Firefox"
        : /Chrome\//.test(ua)
          ? "Chrome"
          : /Firefox\//.test(ua)
            ? "Firefox"
            : /Safari\//.test(ua)
              ? "Safari"
              : "Browser";
  return `${browser} on ${os}`.slice(0, 80);
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function sameKey(existing: ArrayBuffer | null | undefined, wanted: Uint8Array): boolean {
  if (!existing) return false;
  const bytes = new Uint8Array(existing);
  if (bytes.length !== wanted.length) return false;
  for (let i = 0; i < bytes.length; i += 1) if (bytes[i] !== wanted[i]) return false;
  return true;
}

async function endpointHashHex(endpoint: string): Promise<string | null> {
  try {
    if (!globalThis.crypto?.subtle) return null;
    const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return null;
  }
}

async function getRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return null;
  try {
    const existing = await navigator.serviceWorker.getRegistration("/");
    if (existing) return existing;
    // The service worker is registered only by the production build (PwaRegister).
    if (process.env.NODE_ENV !== "production") return null;
    return await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  } catch {
    return null;
  }
}

async function waitForActive(reg: ServiceWorkerRegistration): Promise<void> {
  if (reg.active) return;
  await Promise.race([
    navigator.serviceWorker.ready.then(() => undefined),
    new Promise<void>((_, reject) => window.setTimeout(() => reject(new Error("service worker timeout")), 12000)),
  ]);
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await getRegistration();
  if (!reg) return null;
  try {
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

function subscriptionBody(sub: PushSubscription) {
  const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  return {
    endpoint: json.endpoint || sub.endpoint,
    keys: { p256dh: json.keys?.p256dh || "", auth: json.keys?.auth || "" },
    device_label: deviceLabel(),
    user_agent: typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 300) : "",
  };
}

export async function hasLocalPushSubscription(): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== "granted") return false;
  return (await currentSubscription()) !== null;
}

/** Server push status, including which device record belongs to this browser. */
export async function fetchPushStatus(): Promise<PushStatus> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const sub = await currentSubscription();
  if (sub) {
    const hash = await endpointHashHex(sub.endpoint);
    if (hash) headers["X-Push-Endpoint-Hash"] = hash;
  }
  const response = await fetch(`${API_BASE}/api/push/status`, { headers, cache: "no-store" });
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const data = (await response.json()) as { detail?: unknown };
      if (typeof data.detail === "string") message = data.detail;
    } catch {
      /* keep default */
    }
    throw new ApiError(message, response.status);
  }
  return (await response.json()) as PushStatus;
}

/**
 * Best-effort sync on app load: when this browser holds a push subscription
 * and the server has no record for it yet (database reset, another server),
 * register it. Existing records are left alone so failure history and the
 * device switch stay as the server set them.
 */
export async function syncPushSubscription(): Promise<void> {
  try {
    if (!pushSupported() || Notification.permission !== "granted") return;
    const sub = await currentSubscription();
    if (!sub) return;
    const status = await fetchPushStatus();
    if (!status.enabled || !status.public_key || status.current_subscription_id !== null) return;
    await api("/api/push/subscribe", { method: "POST", body: JSON.stringify(subscriptionBody(sub)) });
  } catch {
    /* best effort: the Notifications settings card shows any real problem */
  }
}

export async function enablePush(): Promise<PushResult> {
  const fail = (message: string): PushResult => ({ ok: false, message, sent: 0, failed: 0, removed: 0, skipped: null, errors: [] });
  if (!pushSupported()) {
    return fail("This browser does not support Web Push notifications.");
  }
  if (!window.isSecureContext) {
    return fail("Phone notifications need a secure (HTTPS) connection.");
  }
  let permission: NotificationPermission = Notification.permission;
  if (permission === "default") permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return fail(
      permission === "denied"
        ? "Notifications are blocked. Allow them for this site in your browser settings, then try again."
        : "Permission was not granted, so phone notifications stay off.",
    );
  }
  const status = await fetchPushStatus();
  if (!status.enabled || !status.public_key) {
    return fail(status.config_error || "Phone notifications are turned off on this server.");
  }
  const reg = await getRegistration();
  if (!reg) return fail("The service worker is not available. Open the installed app and try again.");
  try {
    await waitForActive(reg);
  } catch {
    return fail("The service worker is not active yet. Reload the app and try again.");
  }
  const key = urlBase64ToUint8Array(status.public_key);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options?.applicationServerKey as ArrayBuffer | null, key)) {
    // The server VAPID key changed: replace the old browser subscription.
    try {
      await sub.unsubscribe();
    } catch {
      /* subscribing again below still creates a fresh subscription or reports the error */
    }
    sub = null;
  }
  if (!sub) {
    try {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key as BufferSource,
      });
    } catch (err: any) {
      return fail(err?.message || "The browser did not accept the push subscription.");
    }
  }
  try {
    await api("/api/push/subscribe", { method: "POST", body: JSON.stringify(subscriptionBody(sub)) });
  } catch (err: any) {
    return fail(err?.message || "The browser subscribed, but the server did not save this device.");
  }
  return { ok: true, message: "Phone notifications enabled on this device.", sent: 0, failed: 0, removed: 0, skipped: null, errors: [] };
}

export async function disablePush(): Promise<PushResult> {
  try {
    const sub = await currentSubscription();
    if (sub) {
      const endpoint = sub.endpoint;
      try {
        await sub.unsubscribe();
      } catch {
        /* the server record is removed below even when the browser call fails */
      }
      await api("/api/push/unsubscribe", { method: "POST", body: JSON.stringify({ endpoint }) });
    }
    return { ok: true, message: "Phone notifications turned off for this device.", sent: 0, failed: 0, removed: 0, skipped: null, errors: [] };
  } catch (err: any) {
    return { ok: false, message: err?.message || "Could not turn off phone notifications for this device.", sent: 0, failed: 0, removed: 0, skipped: null, errors: [] };
  }
}

export async function removePushDevice(id: number): Promise<void> {
  await api(`/api/push/subscriptions/${id}`, { method: "DELETE" });
}

export async function sendTestPush(): Promise<PushResult> {
  return api<PushResult>("/api/push/test", { method: "POST" });
}
