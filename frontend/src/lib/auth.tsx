"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, getToken, setToken } from "@/lib/api";
import type { DeepPartial, Preferences, User } from "@/lib/types";

interface AuthPayload {
  token: string;
  user: User;
  preferences?: Preferences;
}

interface AuthContextValue {
  user: User | null;
  prefs: Preferences;
  token: string | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string, timezone?: string) => Promise<void>;
  demoLogin: () => Promise<void>;
  logout: () => void;
  updatePrefs: (patch: DeepPartial<Preferences>) => Promise<Preferences>;
  setUser: (user: User) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function deepMerge<T extends Record<string, any>>(base: T, patch: Record<string, any>): T {
  const out: Record<string, any> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value && typeof value === "object" && !Array.isArray(value) && out[key] && typeof out[key] === "object" && !Array.isArray(out[key])) {
      out[key] = deepMerge(out[key], value);
    } else {
      out[key] = value;
    }
  }
  return out as T;
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export interface Personalization {
  accent: string | null;
  density: "comfortable" | "compact";
  animation: "full" | "subtle" | "off";
  /** Card surface opacity: 1 = opaque, 0.55 = most see-through. */
  panel_alpha: number;
}

export function hexToRgbTriplet(hex: string): string | null {
  if (!HEX_COLOR_RE.test(hex)) return null;
  return `${parseInt(hex.slice(1, 3), 16)} ${parseInt(hex.slice(3, 5), 16)} ${parseInt(hex.slice(5, 7), 16)}`;
}

export function normalizePersonalization(raw: unknown): Personalization {
  const p = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const accent = typeof p.accent === "string" && HEX_COLOR_RE.test(p.accent) ? p.accent : null;
  const density = p.density === "compact" ? "compact" : "comfortable";
  const animation = p.animation === "subtle" || p.animation === "off" ? p.animation : "full";
  const panel_alpha = typeof p.panel_alpha === "number" && Number.isFinite(p.panel_alpha) ? Math.min(1, Math.max(0.55, p.panel_alpha)) : 1;
  return { accent, density, animation, panel_alpha };
}

/** Apply accent colour, information density and animation intensity on <html>. */
export function applyPersonalization(prefs: Preferences): void {
  if (typeof document === "undefined") return;
  const p = normalizePersonalization(prefs.personalization);
  const root = document.documentElement;
  root.classList.toggle("density-compact", p.density === "compact");
  root.dataset.anim = p.animation;
  const rgb = p.accent ? hexToRgbTriplet(p.accent) : null;
  if (rgb) {
    root.style.setProperty("--accent", rgb);
    root.style.setProperty("--ring", rgb);
  } else {
    root.style.removeProperty("--accent");
    root.style.removeProperty("--ring");
  }
  // When an environment is saved, the Environment Studio owns surface and glass depth.
  const hasEnv = Boolean((prefs as { environment?: { config?: unknown } }).environment?.config);
  if (!hasEnv && p.panel_alpha < 0.995) {
    root.style.setProperty("--panel-alpha", p.panel_alpha.toFixed(2));
    root.dataset.panelGlass = "on";
  } else {
    root.style.removeProperty("--panel-alpha");
    delete root.dataset.panelGlass;
  }
  try {
    window.localStorage.setItem("avel.personalization", JSON.stringify(p));
  } catch {
    /* ignore */
  }
}

function applyMode(prefs: Preferences): void {
  if (typeof document === "undefined") return;
  const mode = prefs.mode === "research" || prefs.mode === "ai" ? prefs.mode : "trading";
  document.documentElement.dataset.mode = mode;
  const reduced = Boolean(prefs.reduced_motion);
  document.documentElement.classList.toggle("reduce-motion", reduced);
  applyPersonalization(prefs);
  try {
    window.localStorage.setItem("avel.mode", mode);
    window.localStorage.setItem("avel.reduced_motion", reduced ? "1" : "0");
  } catch {
    /* ignore */
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const [prefs, setPrefs] = useState<Preferences>({});
  const [token, setTokenState] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const initial = getToken();
    setTokenState(initial);
    let cancelled = false;
    if (!initial) {
      setLoading(false);
      return;
    }
    api<{ user: User; preferences: Preferences }>("/api/auth/me")
      .then((data) => {
        if (cancelled) return;
        setUserState(data.user);
        setPrefs(data.preferences || {});
        applyMode(data.preferences || {});
      })
      .catch(() => {
        if (cancelled) return;
        setToken(null);
        setTokenState(null);
        setUserState(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onUnauthorized = () => {
      if (getToken()) {
        setToken(null);
        setTokenState(null);
        setUserState(null);
      }
    };
    window.addEventListener("avel:unauthorized", onUnauthorized);
    return () => window.removeEventListener("avel:unauthorized", onUnauthorized);
  }, []);

  const accept = useCallback((payload: AuthPayload) => {
    setToken(payload.token);
    setTokenState(payload.token);
    setUserState(payload.user);
    const p = payload.preferences || {};
    setPrefs(p);
    applyMode(p);
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      const data = await api<AuthPayload>("/api/auth/login", { method: "POST", body: { email, password } });
      accept(data);
    },
    [accept],
  );

  const register = useCallback(
    async (name: string, email: string, password: string, timezone?: string) => {
      const tz = timezone || (typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC");
      const data = await api<AuthPayload>("/api/auth/register", { method: "POST", body: { name, email, password, timezone: tz || "UTC" } });
      accept(data);
    },
    [accept],
  );

  const demoLogin = useCallback(async () => {
    const data = await api<AuthPayload>("/api/auth/demo", { method: "POST" });
    accept(data);
  }, [accept]);

  const logout = useCallback(() => {
    setToken(null);
    setTokenState(null);
    setUserState(null);
    setPrefs({});
    applyPersonalization({});
    if (typeof window !== "undefined") window.location.href = "/login";
  }, []);

  const updatePrefs = useCallback(async (patch: DeepPartial<Preferences>) => {
    setPrefs((prev) => {
      const next = deepMerge(prev, patch as Record<string, any>);
      applyMode(next);
      return next;
    });
    const data = await api<{ preferences: Preferences }>("/api/users/me/preferences", { method: "PUT", body: patch });
    const merged = data.preferences || {};
    setPrefs(merged);
    applyMode(merged);
    return merged;
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      prefs,
      token,
      loading,
      login,
      register,
      demoLogin,
      logout,
      updatePrefs,
      setUser: (u: User) => setUserState(u),
    }),
    [user, prefs, token, loading, login, register, demoLogin, logout, updatePrefs],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
