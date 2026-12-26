"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Bell, Brain, CircleUserRound, Eye, FileClock, Headphones, KeyRound, Lock, LogOut, Palette, RefreshCw, RotateCcw, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { normalizePersonalization, useAuth } from "@/lib/auth";
import { useToast } from "@/lib/toast";
import { disablePush, enablePush, fetchPushStatus, hasLocalPushSubscription, isIOS, isStandalone, notificationPermission, pushSupported, removePushDevice, sendTestPush, type PushDevice, type PushStatus } from "@/lib/push";
import { cn, fmtDate, relativeTime } from "@/lib/format";
import type { AuditLogRow, Mode, ProviderRow, ProvidersResponse, User, Workspace } from "@/lib/types";
import { Badge, ErrorState, LoadingBlock, Modal, PageHeader, SectionHeading, Segmented, Spinner, Toggle } from "@/components/ui";

const NAV: { id: string; label: string; icon: typeof Bell }[] = [
  { id: "profile", label: "Profile", icon: CircleUserRound },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "music", label: "Focus Player & music", icon: Headphones },
  { id: "ai", label: "AI preferences", icon: Brain },
  { id: "ai-permissions", label: "AI action permissions", icon: ShieldCheck },
  { id: "briefing", label: "Daily Mix", icon: Sparkles },
  { id: "providers", label: "Providers & keys", icon: KeyRound },
  { id: "audit", label: "Audit log", icon: FileClock },
  { id: "account", label: "Account", icon: ShieldCheck },
];

const DEFAULT_TZ = ["UTC", "Europe/London", "Europe/Berlin", "Europe/Zurich", "Europe/Lisbon", "America/New_York", "America/Chicago", "America/Los_Angeles", "America/Toronto", "America/Sao_Paulo", "Asia/Dubai", "Asia/Kolkata", "Asia/Singapore", "Asia/Hong_Kong", "Asia/Tokyo", "Australia/Sydney"];

function SettingsSection({ id, kicker, title, description, action, children }: { id: string; kicker: string; title: string; description?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section id={id} className="card scroll-mt-24 p-5 sm:p-6">
      <SectionHeading kicker={kicker} title={title} description={description} action={action} />
      {children}
    </section>
  );
}

export default function SettingsPage() {
  const [active, setActive] = useState("profile");

  const goTo = (id: string) => {
    setActive(id);
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    if (typeof window !== "undefined") window.history.replaceState(null, "", `#${id}`);
  };

  useEffect(() => {
    const hash = window.location.hash.replace("#", "");
    if (hash && NAV.some((n) => n.id === hash)) {
      window.setTimeout(() => {
        setActive(hash);
        document.getElementById(hash)?.scrollIntoView({ block: "start" });
      }, 120);
    }
  }, []);

  return (
    <div>
      <PageHeader kicker="Workspace · Settings" title="Settings" description="Your profile, how Avel Trading Pannel looks and behaves, data providers and API keys, audit history and account controls. Keys are stored encrypted on the server and never shown again." />

      <div className="grid gap-5 lg:grid-cols-[228px_minmax(0,1fr)]">
        {/* Section navigation */}
        <nav className="hidden lg:block" aria-label="Settings sections">
          <div className="sticky top-[74px] rounded-xl border border-line bg-surface/60 p-2 backdrop-blur">
            {NAV.map((n) => {
              const Icon = n.icon;
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => goTo(n.id)}
                  className={cn("flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-medium transition-colors", active === n.id ? "bg-accent/12 text-ink" : "text-muted hover:bg-surface-2/60 hover:text-ink")}
                >
                  <Icon size={14} className={active === n.id ? "text-accent" : "text-muted"} />
                  {n.label}
                </button>
              );
            })}
          </div>
        </nav>

        <div className="min-w-0 space-y-5">
          {/* Mobile section chips */}
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 lg:hidden">
            {NAV.map((n) => (
              <button key={n.id} type="button" onClick={() => goTo(n.id)} className={cn("chip shrink-0", active === n.id && "chip-active")}>{n.label}</button>
            ))}
          </div>

          <ProfileSection />
          <AppearanceSection />
          <NotificationsSection />
          <MusicSection />
          <AIPrefsSection />
          <AIPermissionsSection />
          <BriefingSection />
          <ProvidersSection />
          <AuditSection />
          <AccountSection />
        </div>
      </div>
    </div>
  );
}

/* ── Profile ──────────────────────────────────────────────────────── */
function ProfileSection() {
  const { user, setUser } = useAuth();
  const toast = useToast();
  const [name, setName] = useState(user?.name || "");
  const [tz, setTz] = useState(user?.timezone || "UTC");
  const [busy, setBusy] = useState(false);

  const zones = useMemo(() => {
    try {
      const fn = (Intl as any).supportedValuesOf;
      if (typeof fn === "function") {
        const list = fn("timeZone") as string[];
        if (Array.isArray(list) && list.length > 0) return list.includes("UTC") ? list : ["UTC", ...list];
      }
    } catch {
      /* fall through */
    }
    return DEFAULT_TZ;
  }, []);

  useEffect(() => {
    if (!user) return;
    setName(user.name || "");
    setTz(user.timezone || "UTC");
  }, [user]);

  const options = zones.includes(tz) ? zones : [tz, ...zones];

  const save = async () => {
    if (!name.trim()) {
      toast.error("Name cannot be empty.");
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ user: User; preferences: Record<string, any> }>("/api/users/me", { method: "PATCH", body: { name: name.trim(), timezone: tz } });
      setUser(res.user);
      toast.success("Profile updated.");
    } catch (err: any) {
      toast.error(err?.message || "Could not update your profile.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsSection id="profile" kicker="Account" title="Profile" description="Your name and time zone. The time zone drives session clocks and calendar times across Avel Trading Pannel.">
      <div className="grid gap-3.5 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="set-name">Full name</label>
          <input id="set-name" className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="name" />
        </div>
        <div>
          <label className="label" htmlFor="set-email">Email</label>
          <input id="set-email" className="input cursor-not-allowed opacity-70" value={user?.email || ""} readOnly disabled aria-describedby="set-email-hint" />
        </div>
        <div className="sm:col-span-2">
          <label className="label" htmlFor="set-tz">Time zone</label>
          <select id="set-tz" className="select" value={tz} onChange={(e) => setTz(e.target.value)}>
            {options.map((z) => (
              <option key={z} value={z}>{z}</option>
            ))}
          </select>
          <p id="set-email-hint" className="mt-2 text-[11.5px] leading-relaxed text-muted">
            Email addresses cannot be changed in this build. {user?.email === "demo@avel.local" ? "You are signed in to the shared demo workspace — changes here affect the demo account for everyone." : `Member since ${user?.created_at ? fmtDate(user.created_at) : "—"}.`}
          </p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy}>{busy ? "Saving…" : "Save profile"}</button>
        {user?.email === "demo@avel.local" && <Badge tone="warn">Demo workspace</Badge>}
      </div>
    </SettingsSection>
  );
}

/* ── Appearance ───────────────────────────────────────────────────── */
type ModeDef = { id: Mode; label: string; blurb: string; swatches: [string, string, string] };
const MODES: ModeDef[] = [
  { id: "research", label: "Research", blurb: "Cool mist paper desk with ink typography and indigo accents for calm reading and reports.", swatches: ["#EEF1F6", "#3456D1", "#7048F8"] },
  { id: "trading", label: "Trading", blurb: "Deep-space Aura palette: near-black canvas, slate panels and a periwinkle accent for charts, execution and risk.", swatches: ["#04050B", "#8EA9FF", "#FF9E56"] },
  { id: "ai", label: "AI", blurb: "The same deep space, one step cooler, with a violet accent for the multi-agent engine.", swatches: ["#03040A", "#968CFF", "#FF9E56"] },
];

const ACCENT_PRESETS: { label: string; value: string | null; swatch: string }[] = [
  { label: "Mode default", value: null, swatch: "" },
  { label: "Periwinkle", value: "#8EA9FF", swatch: "#8EA9FF" },
  { label: "Violet", value: "#A08FFF", swatch: "#A08FFF" },
  { label: "Rose", value: "#F6607C", swatch: "#F6607C" },
  { label: "Blue", value: "#7A9CFF", swatch: "#7A9CFF" },
  { label: "Amber", value: "#FFB066", swatch: "#FFB066" },
  { label: "Teal", value: "#2DD4BF", swatch: "#2DD4BF" },
];

const DEFAULT_MARKETS: { symbol: string; label: string }[] = [
  { symbol: "SPX", label: "S&P 500 (SPX)" },
  { symbol: "NDX", label: "Nasdaq 100 (NDX)" },
  { symbol: "DJI", label: "Dow Jones Industrial Average (DJI)" },
  { symbol: "AAPL", label: "Apple (AAPL)" },
  { symbol: "NVDA", label: "NVIDIA (NVDA)" },
  { symbol: "MSFT", label: "Microsoft (MSFT)" },
  { symbol: "TSLA", label: "Tesla (TSLA)" },
  { symbol: "BTC", label: "Bitcoin (BTC)" },
  { symbol: "ETH", label: "Ethereum (ETH)" },
  { symbol: "SOL", label: "Solana (SOL)" },
  { symbol: "EURUSD", label: "Euro / US dollar (EURUSD)" },
  { symbol: "XAUUSD", label: "Gold (XAUUSD)" },
  { symbol: "WTI", label: "Crude oil WTI (WTI)" },
  { symbol: "US10Y", label: "US 10-year yield (US10Y)" },
];

function AppearanceSection() {
  const { prefs, updatePrefs } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState<Mode | null>(null);
  const mode: Mode = prefs.mode === "trading" || prefs.mode === "ai" ? prefs.mode : "research";
  const workspaces: Workspace[] = Array.isArray(prefs.workspaces) ? prefs.workspaces : [];
  const reduced = Boolean(prefs.reduced_motion);
  const person = normalizePersonalization(prefs.personalization);
  const [customAccent, setCustomAccent] = useState(person.accent || "#C6F75A");
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const ccRaw = (prefs as any).command_center?.workspaces;
  const ccWorkspaces: { id: string; name: string }[] = Array.isArray(ccRaw)
    ? ccRaw.filter((w: any) => w && typeof w.id === "string").map((w: any) => ({ id: String(w.id), name: String(w.name || "Workspace") }))
    : [];
  const defaultMarket = typeof prefs.default_market === "string" && prefs.default_market ? prefs.default_market : "SPX";
  const defaultWorkspace = typeof prefs.default_workspace === "string" ? prefs.default_workspace : "";

  useEffect(() => {
    if (person.accent) setCustomAccent(person.accent);
  }, [person.accent]);

  const savePersonalization = async (patch: Partial<{ accent: string | null; density: "comfortable" | "compact"; animation: "full" | "subtle" | "off"; panel_alpha: number }>, key: string, okMessage?: string) => {
    if (savingKey) return;
    setSavingKey(key);
    try {
      await updatePrefs({ personalization: { ...person, ...patch } } as any);
      if (okMessage) toast.success(okMessage);
    } catch (err: any) {
      toast.error(err?.message || "Could not save your personalisation.");
    } finally {
      setSavingKey(null);
    }
  };

  const saveDefault = async (patch: Record<string, any>, key: string, okMessage: string) => {
    if (savingKey) return;
    setSavingKey(key);
    try {
      await updatePrefs(patch as any);
      toast.success(okMessage);
    } catch (err: any) {
      toast.error(err?.message || "Could not save your preference.");
    } finally {
      setSavingKey(null);
    }
  };

  const resetPersonalization = async () => {
    if (savingKey) return;
    setSavingKey("reset");
    try {
      await updatePrefs({ personalization: { accent: null, density: "comfortable", animation: "full", panel_alpha: 1 }, default_market: "SPX", default_workspace: null } as any);
      setCustomAccent("#C6F75A");
      toast.success("Personalisation reset to defaults.");
    } catch (err: any) {
      toast.error(err?.message || "Could not reset your personalisation.");
    } finally {
      setSavingKey(null);
    }
  };

  const setMode = async (next: Mode) => {
    if (next === mode || busy) return;
    setBusy(next);
    try {
      const ws = workspaces.find((w) => w.mode === next);
      await updatePrefs({ mode: next, ...(ws ? { active_workspace: ws.id } : {}) } as any);
    } catch (err: any) {
      toast.error(err?.message || "Could not change the visual mode.");
    } finally {
      setBusy(null);
    }
  };

  const setReduced = async (next: boolean) => {
    try {
      await updatePrefs({ reduced_motion: next });
      toast.success(next ? "Reduced motion enabled." : "Reduced motion disabled.");
    } catch (err: any) {
      toast.error(err?.message || "Could not save the motion preference.");
    }
  };

  return (
    <SettingsSection id="appearance" kicker="Look & feel" title="Appearance" description="Three visual modes, accent colour, information density, animation intensity and defaults. Your choices are saved to your profile and shared across web and desktop.">
      <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Visual mode">
        {MODES.map((m) => {
          const selected = mode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => void setMode(m.id)}
              className={cn("rounded-xl border p-3.5 text-left transition-colors", selected ? "border-accent/60 bg-accent/[0.07]" : "border-line hover:bg-surface-2/50")}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="flex -space-x-1" aria-hidden="true">
                  {m.swatches.map((c) => (
                    <span key={c} className="h-4 w-4 rounded-full border border-black/10" style={{ backgroundColor: c }} />
                  ))}
                </span>
                {selected ? <span className="chip chip-active py-0.5 text-[10px]">Active</span> : busy === m.id ? <Spinner size={13} /> : null}
              </span>
              <span className="mt-2.5 block text-[13.5px] font-medium text-ink">{m.label} mode</span>
              <span className="mt-0.5 block text-[11.5px] leading-relaxed text-muted">{m.blurb}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-5 border-t border-line/70 pt-4">
        <Toggle checked={reduced} onChange={(v) => void setReduced(v)} label="Reduce motion" hint="Minimises animations and pauses ambient sound in the Focus Player. Recommended if motion distracts you." />
      </div>

      <div className="mt-5 border-t border-line/70 pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="kicker">Personalisation</p>
          <span className="text-[11px] text-muted">Saved to your profile — applied instantly</span>
        </div>

        <div className="mt-3 grid gap-x-6 gap-y-4 lg:grid-cols-2">
          <div>
            <span className="label">Accent colour</span>
            <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Accent colour">
              {ACCENT_PRESETS.map((a) => {
                const selected = person.accent === a.value;
                return (
                  <button
                    key={a.label}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    title={a.label}
                    onClick={() => void savePersonalization({ accent: a.value }, `accent-${a.label}`)}
                    disabled={savingKey !== null}
                    className={cn(
                      "flex items-center gap-1.5 rounded-lg border px-2 py-1.5 text-[11.5px] transition-colors disabled:opacity-60",
                      selected ? "border-accent/70 bg-accent/[0.08] text-ink" : "border-line text-muted hover:bg-surface-2/50 hover:text-ink",
                    )}
                  >
                    {a.swatch ? (
                      <span className="h-3.5 w-3.5 rounded-full border border-black/10" style={{ backgroundColor: a.swatch }} aria-hidden="true" />
                    ) : (
                      <span className="grid h-3.5 w-3.5 place-items-center rounded-full border border-line text-[8px] font-semibold text-muted" aria-hidden="true">A</span>
                    )}
                    {a.label}
                  </button>
                );
              })}
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <label htmlFor="custom-accent" className="text-[11.5px] text-muted">Custom colour</label>
              <input
                id="custom-accent"
                type="color"
                value={/^#[0-9a-fA-F]{6}$/.test(customAccent) ? customAccent : "#C6F75A"}
                onChange={(e) => setCustomAccent(e.target.value)}
                className="h-7 w-9 cursor-pointer rounded border border-line bg-transparent p-0.5"
                aria-label="Custom accent colour"
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void savePersonalization({ accent: /^#[0-9a-fA-F]{6}$/.test(customAccent) ? customAccent.toUpperCase() : null }, "accent-custom", "Accent colour applied.")}
                disabled={savingKey !== null}
              >
                Apply custom colour
              </button>
            </div>
            <p className="mt-1.5 text-[11px] leading-snug text-muted">Overrides the accent colour of every mode: buttons, links, focus rings and highlights. Choose Mode default to return to each mode&apos;s own colour.</p>
          </div>

          <div className="space-y-3">
            <div>
              <span className="label">Information density</span>
              <Segmented
                value={person.density}
                onChange={(v) => void savePersonalization({ density: v }, "density")}
                options={[
                  { value: "comfortable", label: "Comfortable", title: "Roomier body text and table rows" },
                  { value: "compact", label: "Compact", title: "Smaller body text and tighter table rows" },
                ]}
              />
            </div>
            <div>
              <span className="label">Animation intensity</span>
              <Segmented
                value={person.animation}
                onChange={(v) => void savePersonalization({ animation: v }, "animation")}
                options={[
                  { value: "full", label: "Full", title: "All transitions and motion" },
                  { value: "subtle", label: "Subtle", title: "Shorter transitions" },
                  { value: "off", label: "Off", title: "No transitions or animations" },
                ]}
              />
              <p className="mt-1.5 text-[11px] leading-snug text-muted">Separate from Reduce motion above, which also pauses ambient sound and idle motion in the 3D scenes.</p>
            </div>
            <Link href="/appearance" className="group block rounded-xl border border-line/70 bg-surface/50 px-3.5 py-3 transition-colors hover:border-accent/40 hover:bg-surface-2/50">
              <span className="flex items-center justify-between gap-2 text-[12.5px] font-semibold text-ink">
                <span className="flex items-center gap-2"><Palette size={14} className="text-accent" /> Panel glass, backgrounds and depth</span>
                <span aria-hidden="true" className="text-muted transition-transform group-hover:translate-x-0.5">→</span>
              </span>
              <span className="mt-1 block text-[11px] leading-relaxed text-muted">
                Surface intensity, Liquid Glass materials, wallpapers, animated and 3D backgrounds now live in the Environment Studio. Changes apply live and save to your profile.
              </span>
            </Link>
          </div>

          <div>
            <label className="label" htmlFor="default-market">Default market</label>
            <select
              id="default-market"
              className="select"
              value={DEFAULT_MARKETS.some((m) => m.symbol === defaultMarket) ? defaultMarket : "SPX"}
              onChange={(e) => void saveDefault({ default_market: e.target.value }, "market", "Default market saved.")}
              disabled={savingKey !== null}
            >
              {DEFAULT_MARKETS.map((m) => (
                <option key={m.symbol} value={m.symbol}>{m.label}</option>
              ))}
            </select>
            <p className="mt-1.5 text-[11px] leading-snug text-muted">Used by the Terminal when you open it without a symbol link and have not chosen a default symbol in Terminal settings.</p>
          </div>

          <div>
            <label className="label" htmlFor="default-workspace">Default workspace</label>
            <select
              id="default-workspace"
              className="select"
              value={ccWorkspaces.some((w) => w.id === defaultWorkspace) ? defaultWorkspace : ""}
              onChange={(e) => void saveDefault({ default_workspace: e.target.value || null }, "workspace", "Default workspace saved.")}
              disabled={savingKey !== null}
            >
              <option value="">None</option>
              {ccWorkspaces.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
            <p className="mt-1.5 text-[11px] leading-snug text-muted">
              {ccWorkspaces.length === 0
                ? "You have no saved workspaces yet. Create one in Workspaces, then choose it here."
                : "Saved to your profile. The workspace builder still opens the workspace that was last active in your command center; it does not switch to this preference automatically yet."}
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-sm" onClick={() => void resetPersonalization()} disabled={savingKey !== null}>
            {savingKey === "reset" ? <Spinner size={13} /> : <RotateCcw size={13} />} Reset personalisation
          </button>
          <span className="text-[11px] leading-snug text-muted">Sets accent to mode default, density to comfortable, animation to full, default market to SPX and clears the default workspace. Background and glass material are managed in Environment Studio.</span>
        </div>
      </div>

      <div className="mt-5 border-t border-line/70 pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="kicker">Personalisation shortcuts</p>
          <span className="text-[11px] text-muted">Saved to your profile — shared by web and desktop</span>
        </div>
        <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
          <Link href="/appearance" className="group rounded-xl border border-line/70 bg-surface/50 px-3.5 py-3 transition-colors hover:border-accent/40 hover:bg-surface-2/50">
            <span className="flex items-center justify-between gap-2 text-[13px] font-medium text-ink">
              Environment Studio
              <span aria-hidden="true" className="text-muted transition-transform group-hover:translate-x-0.5">→</span>
            </span>
            <span className="mt-0.5 block text-[11.5px] leading-relaxed text-muted">Backgrounds, uploaded wallpapers, seven Liquid Glass materials, environment presets and workspace-linked setups.</span>
          </Link>
          <Link href="/?customise=1" className="group rounded-xl border border-line/70 bg-surface/50 px-3.5 py-3 transition-colors hover:border-accent/40 hover:bg-surface-2/50">
            <span className="flex items-center justify-between gap-2 text-[13px] font-medium text-ink">
              Customise dashboard widgets
              <span aria-hidden="true" className="text-muted transition-transform group-hover:translate-x-0.5">→</span>
            </span>
            <span className="mt-0.5 block text-[11.5px] leading-relaxed text-muted">Show, hide and resize the Daily Mix, heatmap, recently viewed and other Lounge cards.</span>
          </Link>
          <Link href="/terminal" className="group rounded-xl border border-line/70 bg-surface/50 px-3.5 py-3 transition-colors hover:border-accent/40 hover:bg-surface-2/50">
            <span className="flex items-center justify-between gap-2 text-[13px] font-medium text-ink">
              Chart &amp; terminal defaults
              <span aria-hidden="true" className="text-muted transition-transform group-hover:translate-x-0.5">→</span>
            </span>
            <span className="mt-0.5 block text-[11.5px] leading-relaxed text-muted">Default symbol, timeframe, chart type, overlays, indicator panes and saved drawings.</span>
          </Link>
        </div>
        <p className="mt-3 text-[11.5px] leading-relaxed text-muted">
          Press <kbd className="rounded border border-line px-1 font-mono text-[10px]">Ctrl</kbd> + <kbd className="rounded border border-line px-1 font-mono text-[10px]">Shift</kbd> + <kbd className="rounded border border-line px-1 font-mono text-[10px]">F</kbd> (<kbd className="rounded border border-line px-1 font-mono text-[10px]">⌘</kbd> + <kbd className="rounded border border-line px-1 font-mono text-[10px]">Shift</kbd> + <kbd className="rounded border border-line px-1 font-mono text-[10px]">F</kbd> on macOS) anywhere to enter the Focus workspace. Your recently viewed history is stored in your profile preferences; clear it from the Recently viewed card on your dashboard.
        </p>
      </div>
      <p className="mt-3 text-[11.5px] leading-relaxed text-muted">The sidebar collapse button remembers its state in this browser only. The three workspace presets in the top bar combine a mode with a starting page.</p>
    </SettingsSection>
  );
}

/* ── Notifications ────────────────────────────────────────────────── */
function NotificationsSection() {
  const { prefs, updatePrefs } = useAuth();
  const toast = useToast();
  const notifications = prefs.notifications || {};
  const quiet = notifications.quiet_hours || {};
  const [start, setStart] = useState<string>(typeof quiet.start === "string" ? quiet.start : "22:00");
  const [end, setEnd] = useState<string>(typeof quiet.end === "string" ? quiet.end : "07:00");
  const [busy, setBusy] = useState<string | null>(null);
  const [perm, setPerm] = useState<string>("default");

  useEffect(() => {
    setStart(typeof quiet.start === "string" ? quiet.start : "22:00");
    setEnd(typeof quiet.end === "string" ? quiet.end : "07:00");
  }, [quiet.start, quiet.end]);

  useEffect(() => {
    const read = () => setPerm(typeof Notification !== "undefined" ? Notification.permission : "unsupported");
    read();
  }, []);

  const save = async (patch: Record<string, any>, okMessage: string) => {
    try {
      await updatePrefs({ notifications: { ...notifications, ...patch } } as any);
      toast.success(okMessage);
      return true;
    } catch (err: any) {
      toast.error(err?.message || "Could not save notification settings.");
      return false;
    }
  };

  const toggleDesktop = async (next: boolean) => {
    if (!next) {
      await save({ desktop: false }, "Desktop notifications turned off.");
      return;
    }
    if (typeof Notification === "undefined") {
      toast.error("This browser does not support desktop notifications.");
      return;
    }
    setBusy("desktop");
    try {
      let permission = Notification.permission;
      if (permission === "default") permission = await Notification.requestPermission();
      setPerm(permission);
      if (permission === "granted") {
        await save({ desktop: true }, "Desktop notifications enabled for this browser.");
      } else if (permission === "denied") {
        toast.error("Notifications are blocked. Allow them for this site in your browser settings, then try again.");
      } else {
        toast.info("Permission was not granted, so desktop notifications stay off.");
      }
    } catch {
      toast.error("Could not request permission for desktop notifications.");
    } finally {
      setBusy(null);
    }
  };

  const toggleQuiet = async (next: boolean) => {
    setBusy("quiet-enabled");
    try {
      await save({ quiet_hours: { enabled: next, start, end } }, next ? "Quiet hours enabled." : "Quiet hours disabled.");
    } finally {
      setBusy(null);
    }
  };

  const saveQuiet = async () => {
    const valid = (t: string) => /^\d{2}:\d{2}$/.test(t);
    if (!valid(start) || !valid(end)) {
      toast.error("Quiet hours need a start and end time (HH:MM).");
      return;
    }
    setBusy("quiet-times");
    try {
      await save({ quiet_hours: { enabled: Boolean(quiet.enabled), start, end } }, "Quiet hours saved.");
    } finally {
      setBusy(null);
    }
  };

  const desktopOn = Boolean(notifications.desktop);
  const quietOn = Boolean(quiet.enabled);

  return (
    <SettingsSection id="notifications" kicker="Alerts" title="Notifications" description="Avel Trading Pannel sends notifications over its realtime channel for triggered price and indicator alerts, followed-playlist moves and paper-trading events. The bell in the top bar is always active.">
      <div className="space-y-4">
        <PushNotificationsCard />
        <div className="rounded-xl border border-line bg-surface/50 p-3.5">
          <Toggle
            checked={desktopOn && perm === "granted"}
            onChange={(v) => void toggleDesktop(v)}
            label={busy === "desktop" ? "Requesting permission…" : "Desktop notifications"}
            hint={
              perm === "unsupported"
                ? "This browser does not support the Notification API."
                : perm === "denied"
                  ? "Blocked by the browser for this site. Allow notifications in browser settings to enable them."
                  : "Shows a system notification when a Avel Trading Pannel event arrives while this tab is in the background. Quiet hours are respected."
            }
          />
          <p className="mt-2 text-[11px] text-muted">Browser permission: <span className="font-medium text-ink/80">{perm}</span>{desktopOn && perm !== "granted" ? " — saved preference is on, but the browser has not granted permission." : ""}</p>
        </div>

        <div className="rounded-xl border border-line bg-surface/50 p-3.5">
          <Toggle checked={quietOn} onChange={(v) => void toggleQuiet(v)} label={busy === "quiet-enabled" ? "Saving…" : "Quiet hours"} hint="During quiet hours, desktop system notifications and phone notifications are held back. In-app notifications still appear in the bell inbox." />
          <div className="mt-3 grid grid-cols-2 gap-3 sm:max-w-xs">
            <div>
              <label className="label" htmlFor="quiet-start">Start</label>
              <input id="quiet-start" type="time" className="input num" value={start} onChange={(e) => setStart(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="quiet-end">End</label>
              <input id="quiet-end" type="time" className="input num" value={end} onChange={(e) => setEnd(e.target.value)} />
            </div>
          </div>
          <button type="button" className="btn btn-sm mt-3" onClick={() => void saveQuiet()} disabled={busy !== null}>{busy === "quiet-times" ? "Saving…" : "Save quiet hours"}</button>
          <p className="mt-2 text-[11px] leading-snug text-muted">Times use this device&apos;s local clock. If the end time is earlier than the start, quiet hours wrap past midnight.</p>
        </div>
      </div>
    </SettingsSection>
  );
}

/* ── Phone notifications (Web Push) ───────────────────────────────── */
function errMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function deviceLine(d: PushDevice): string {
  if (!d.enabled) return "Switched off after delivery problems";
  if (d.last_success_at) return `Last delivery ${relativeTime(d.last_success_at)}`;
  return "Ready — no alert delivered yet";
}

function PushNotificationsCard() {
  const toast = useToast();
  const [status, setStatus] = useState<PushStatus | null>(null);
  const [supported, setSupported] = useState(true);
  const [standalone, setStandalone] = useState(false);
  const [ios, setIos] = useState(false);
  const [localSub, setLocalSub] = useState(false);
  const [perm, setPerm] = useState<string>("default");
  const [busy, setBusy] = useState<string | null>(null);
  const [loadError, setLoadError] = useState("");

  const refresh = useCallback(async () => {
    setSupported(pushSupported());
    setStandalone(isStandalone());
    setIos(isIOS());
    setPerm(notificationPermission());
    try {
      setStatus(await fetchPushStatus());
      setLocalSub(await hasLocalPushSubscription());
      setLoadError("");
    } catch (err) {
      setLoadError(errMessage(err, "Could not load phone notification status."));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const currentId = status?.current_subscription_id ?? null;
  const currentDevice = currentId === null ? undefined : status?.subscriptions.find((d) => d.id === currentId);
  const thisDeviceOn = Boolean(currentDevice?.enabled && localSub);
  const serverOff = status !== null && (!status.enabled || !status.public_key);
  const hasEnabledDevice = Boolean(status?.subscriptions.some((d) => d.enabled));

  const toggle = async (next: boolean) => {
    setBusy("toggle");
    try {
      const res = next ? await enablePush() : await disablePush();
      if (res.ok) toast.success(res.message);
      else toast.error(res.message);
    } catch (err) {
      toast.error(errMessage(err, "Could not change phone notifications for this device."));
    } finally {
      setBusy(null);
      await refresh();
    }
  };

  const test = async () => {
    setBusy("test");
    try {
      const res = await sendTestPush();
      if (res.ok) toast.success(res.message);
      else toast.error(res.message);
    } catch (err) {
      toast.error(errMessage(err, "Could not send a test notification."));
    } finally {
      setBusy(null);
      await refresh();
    }
  };

  const remove = async (id: number) => {
    setBusy(`remove-${id}`);
    try {
      if (status?.current_subscription_id === id) {
        const res = await disablePush();
        if (res.ok) toast.success(res.message);
        else toast.error(res.message);
      } else {
        await removePushDevice(id);
        toast.success("Device removed.");
      }
    } catch (err) {
      toast.error(errMessage(err, "Could not remove this device."));
    } finally {
      setBusy(null);
      await refresh();
    }
  };

  const hint = !supported
    ? "This browser does not support Web Push. Use a current version of Chrome, Edge, Firefox or Safari (iOS 16.4 or later, from the Home Screen)."
    : ios && !standalone
      ? "On iPhone and iPad, phone notifications work only in the installed app: tap Share, choose “Add to Home Screen”, then open Avel from the Home Screen."
      : "Sends price alerts and paper-order notifications to this device through Web Push, so they arrive while the app is closed. Quiet hours are respected. Each browser or phone has its own switch.";

  return (
    <div className="rounded-xl border border-line bg-surface/50 p-3.5">
      <Toggle
        checked={thisDeviceOn}
        onChange={(v) => void toggle(v)}
        label={busy === "toggle" ? "Saving…" : "Phone notifications (Web Push)"}
        hint={hint}
      />
      <p className="mt-2 text-[11px] text-muted">
        Browser permission: <span className="font-medium text-ink/80">{perm}</span>
        {status ? ` · ${status.subscription_count} of ${status.max_subscriptions} devices saved` : ""}
        {serverOff ? " · turned off on this server" : ""}
      </p>
      {status?.config_error ? <p className="mt-2 text-[11.5px] leading-snug text-muted">Server key problem: {status.config_error}</p> : null}
      {loadError ? <p className="mt-2 text-[11.5px] leading-snug text-muted">{loadError}</p> : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-sm" onClick={() => void test()} disabled={busy !== null || !supported || serverOff || !hasEnabledDevice}>
          {busy === "test" ? "Sending…" : "Send test notification"}
        </button>
      </div>
      {status && status.subscriptions.length > 0 ? (
        <ul className="mt-3 space-y-1.5">
          {status.subscriptions.map((d) => (
            <li key={d.id} className="flex items-start justify-between gap-3 rounded-lg border border-line/70 bg-surface/40 px-2.5 py-2">
              <div className="min-w-0">
                <p className="truncate text-[12px] font-medium text-ink">
                  {d.device_label}
                  {d.id === status.current_subscription_id ? " (this device)" : ""}
                </p>
                <p className="text-[11px] text-muted">{deviceLine(d)}</p>
                {d.last_error ? <p className="break-words text-[11px] text-muted">{d.last_error}</p> : null}
              </div>
              <button type="button" className="btn btn-sm shrink-0" onClick={() => void remove(d.id)} disabled={busy !== null}>
                {busy === `remove-${d.id}` ? "Removing…" : "Remove"}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-2 text-[11px] leading-snug text-muted">
        The server sends each price alert and paper-order notification from its background worker, so no open tab is needed. Tap a notification to open the related page.
      </p>
    </div>
  );
}

/* ── Focus Player & music ─────────────────────────────────────────── */
const SOUND_LABELS: Record<string, string> = { rain: "Rain", ocean: "Ocean", cafe: "Café", nature: "Nature", focus: "Focus" };

function MusicSection() {
  const { prefs } = useAuth();
  const music = prefs.music || {};
  const sound = typeof music.sound === "string" && SOUND_LABELS[music.sound] ? music.sound : "rain";
  const volume = typeof music.volume === "number" ? Math.round(music.volume * 100) : 35;

  return (
    <SettingsSection id="music" kicker="Sound" title="Focus Player & music" description="The Focus Player sits in the bottom-left corner of every signed-in page. It plays ambient soundscapes for deep work — and it is honest about what it cannot play.">
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-line bg-surface/50 p-4">
          <div className="flex items-center gap-2">
            <Headphones size={15} className="text-accent" />
            <p className="text-[13px] font-medium text-ink">Ambient soundscapes — available</p>
            <Badge tone="up" className="ml-auto">Built in</Badge>
          </div>
          <p className="mt-2 text-[12px] leading-relaxed text-muted">
            Five soundscapes — Rain, Ocean, Café, Nature and Focus — are synthesised locally in your browser with the Web Audio API. No audio files are downloaded and nothing is sent to a server.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11.5px]">
            <span className="chip">Current sound <span className="font-medium text-ink">{SOUND_LABELS[sound]}</span></span>
            <span className="chip">Volume <span className="num font-medium text-ink">{volume}%</span></span>
            <span className="chip">Reduced motion <span className="font-medium text-ink">{prefs.reduced_motion ? "on — playback paused" : "off"}</span></span>
          </div>
          <button type="button" className="btn btn-sm mt-3.5" onClick={() => window.dispatchEvent(new CustomEvent("avel:focus-player"))}>Open Focus Player</button>
          <p className="mt-2 text-[11px] leading-snug text-muted">Sound and volume are saved to your profile when you change them in the player.</p>
        </div>

        <div className="rounded-xl border border-line bg-surface/50 p-4">
          <div className="flex items-center gap-2">
            <Sparkles size={15} className="text-muted" />
            <p className="text-[13px] font-medium text-ink">Spotify playback</p>
            <Badge tone="neutral" className="ml-auto">Not connected</Badge>
          </div>
          <p className="mt-2 text-[12px] leading-relaxed text-muted">
            Spotify integration is <strong className="font-medium text-ink">not enabled in this build</strong>. Avel Trading Pannel does not ask for your Spotify password or store Spotify tokens, and there is no connect button here that would pretend otherwise.
          </p>
          <ul className="mt-2.5 space-y-1.5">
            {[
              "Playing Spotify playlists needs an approved Spotify app plus a Premium account and browser playback permissions.",
              "Avel Trading Pannel Playlists are curated market themes (assets, topics and research) — they are not Spotify playlists.",
              "When a Spotify app is configured and enabled in a future build, the connection will appear here with its scopes and status.",
            ].map((line, i) => (
              <li key={i} className="flex gap-2 text-[11.5px] leading-relaxed text-muted"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-muted" /><span>{line}</span></li>
            ))}
          </ul>
        </div>
      </div>
    </SettingsSection>
  );
}

/* ── AI preferences ───────────────────────────────────────────────── */
const DEPTHS: { value: string; label: string; hint: string }[] = [
  { value: "quick", label: "Quick", hint: "A compact brief: fewer agents and shorter synthesis." },
  { value: "standard", label: "Standard", hint: "Balanced selection of relevant agents with full evidence." },
  { value: "deep", label: "Deep", hint: "Runs every relevant agent with richer scenarios and risks." },
];

function AIPrefsSection() {
  const { prefs, updatePrefs } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const depthPref: unknown = prefs.ai?.default_depth;
  const current = typeof depthPref === "string" && DEPTHS.some((d) => d.value === depthPref) ? depthPref : "standard";
  const info = DEPTHS.find((d) => d.value === current) || DEPTHS[1];

  const change = async (value: string) => {
    setBusy(true);
    try {
      await updatePrefs({ ai: { ...(prefs.ai || {}), default_depth: value } } as any);
      toast.success(`Default research depth set to ${value}.`);
    } catch (err: any) {
      toast.error(err?.message || "Could not save the AI preference.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsSection id="ai" kicker="Intelligence" title="AI preferences" description="How the multi-agent research engine behaves by default. The rule-based engine works without any AI provider key; a connected model only rewrites the narrative from structured, cited findings — it never invents numbers or places orders.">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented value={current} onChange={(v) => void change(v)} options={DEPTHS.map((d) => ({ value: d.value, label: d.label, title: d.hint }))} />
        {busy && <Spinner size={14} />}
        <span className="text-[12px] text-muted">{info.hint}</span>
      </div>
      <p className="mt-3 text-[11.5px] leading-relaxed text-muted">Confidence in research reports measures the quality and agreement of the evidence, not the probability that a trade will succeed. Add an optional OpenAI or Anthropic key under Providers to enable model-written synthesis.</p>
    </SettingsSection>
  );
}

/* ── AI action permissions & context preview ─────────────────────── */
interface AIPermissionInfo {
  key: string;
  label: string;
  group: string;
  detail: string;
  locked?: boolean;
}

interface AIPermissionsResponse {
  permissions: Record<string, boolean>;
  defaults: Record<string, boolean>;
  info: AIPermissionInfo[];
  live_order_note: string;
}

interface AIContextPreviewResponse {
  permissions: Record<string, boolean>;
  context: Record<string, any> | null;
  note: string;
}

function AIPermissionsSection() {
  const toast = useToast();
  const { data, loading, error, refetch } = useApi<AIPermissionsResponse>("/api/ai/permissions");
  const [perms, setPerms] = useState<Record<string, boolean>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [ctxOpen, setCtxOpen] = useState(false);
  const [ctx, setCtx] = useState<AIContextPreviewResponse | null>(null);
  const [ctxLoading, setCtxLoading] = useState(false);
  const [ctxError, setCtxError] = useState<string | null>(null);

  useEffect(() => {
    if (data?.permissions) setPerms(data.permissions);
  }, [data]);

  const toggle = async (key: string, next: boolean) => {
    if (savingKey) return;
    const prev = perms;
    setPerms((p) => ({ ...p, [key]: next }));
    setSavingKey(key);
    try {
      const res = await api<AIPermissionsResponse>("/api/ai/permissions", { method: "PUT", body: { [key]: next } });
      setPerms(res.permissions);
      toast.success(`${next ? "Enabled" : "Disabled"} AI permission: ${key.replace(/_/g, " ")}.`);
    } catch (err: any) {
      setPerms(prev);
      toast.error(err?.message || "Could not save the AI permission.");
    } finally {
      setSavingKey(null);
    }
  };

  const loadContext = async () => {
    setCtxOpen(true);
    setCtxLoading(true);
    setCtxError(null);
    try {
      const res = await api<AIContextPreviewResponse>("/api/ai/context", { timeoutMs: 45000 });
      setCtx(res);
    } catch (err: any) {
      setCtx(null);
      setCtxError(err?.message || "Could not load the AI context.");
    } finally {
      setCtxLoading(false);
    }
  };

  const info = data?.info || [];
  const groups: { group: string; items: AIPermissionInfo[] }[] = [];
  for (const item of info) {
    const g = groups.find((x) => x.group === item.group);
    if (g) g.items.push(item);
    else groups.push({ group: item.group, items: [item] });
  }

  const context = ctx?.context || null;
  const live = context?.live && typeof context.live === "object" ? (context.live as Record<string, any>) : null;
  const liveTotals = live?.totals && typeof live.totals === "object" ? live.totals : null;
  const money = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) ? n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }) : "—";
  };
  const countOf = (v: unknown) => (Array.isArray(v) ? v.length : 0);
  const brokersList = Array.isArray(context?.brokers) ? (context.brokers as any[]) : [];
  const connectedBrokers = brokersList.filter((b) => b && b.connected).length;

  return (
    <SettingsSection
      id="ai-permissions"
      kicker="Intelligence · Permissions"
      title="AI action permissions"
      description="Control exactly what the AI may do with your data and your platform. Reading context powers portfolio-aware answers. Every write action is off by default and needs your explicit permission. Every AI action is recorded in your audit log."
      action={
        <button type="button" className="btn btn-sm" onClick={refetch} disabled={loading}>
          <RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh
        </button>
      }
    >
      {loading && !data ? (
        <LoadingBlock label="Loading AI permissions" />
      ) : error && !data ? (
        <ErrorState message={error} onRetry={refetch} />
      ) : data ? (
        <div className="space-y-4">
          {data.live_order_note && (
            <div className="flex items-start gap-2.5 rounded-xl border border-warn/35 bg-warn/[0.06] px-3.5 py-2.5 text-[12px] leading-relaxed">
              <Lock size={14} className="mt-0.5 shrink-0 text-warn" />
              <div className="min-w-0">
                <p className="font-medium text-ink">Live order submission is locked off</p>
                <p className="mt-0.5 text-muted">{data.live_order_note}</p>
              </div>
            </div>
          )}

          {groups.map((g) => (
            <div key={g.group}>
              <p className="kicker mb-2">{g.group}</p>
              <div className="divide-y divide-line/60 rounded-xl border border-line/70">
                {g.items.map((item) => {
                  const locked = Boolean(item.locked) || item.key === "submit_live_orders";
                  const busy = savingKey === item.key;
                  return (
                    <div key={item.key} className="flex items-start gap-3 px-3.5 py-3">
                      <div className="min-w-0 flex-1">
                        {locked ? (
                          <div className="flex items-start justify-between gap-4">
                            <div className="min-w-0">
                              <span className="flex flex-wrap items-center gap-2 text-[13px] text-ink">
                                {item.label}
                                <Badge tone="warn"><Lock size={10} className="inline" /> Locked off</Badge>
                              </span>
                              <span className="mt-0.5 block text-[11.5px] leading-relaxed text-muted">{item.detail}</span>
                            </div>
                            <span className="mt-0.5 shrink-0 rounded-full border border-line bg-surface-2/60 px-2 py-0.5 text-[10.5px] text-muted">Always off</span>
                          </div>
                        ) : (
                          <Toggle
                            checked={Boolean(perms[item.key])}
                            onChange={(next) => void toggle(item.key, next)}
                            label={item.label}
                            hint={item.detail}
                          />
                        )}
                      </div>
                      <span className="grid w-4 shrink-0 place-items-center pt-0.5" aria-hidden="true">{busy ? <Spinner size={13} /> : null}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          <div className="rounded-xl border border-line bg-surface/50 p-3.5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-ink">Transparency: what the AI can see</p>
                <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted">Preview the exact platform context sent with an AI request. Credentials, seed phrases and private keys are never included. Every AI action is written to the audit log below.</p>
              </div>
              <button type="button" className="btn btn-sm shrink-0" onClick={() => void loadContext()} disabled={ctxLoading}>
                {ctxLoading ? <Spinner size={13} /> : <Eye size={13} />} {ctxLoading ? "Reading context…" : ctxOpen ? "Refresh context preview" : "Show what the AI can see"}
              </button>
            </div>

            {ctxOpen && (
              <div className="mt-3 border-t border-line/70 pt-3" aria-live="polite">
                {ctxLoading && !ctx ? (
                  <LoadingBlock label="Reading your platform context" />
                ) : ctxError ? (
                  <ErrorState message={ctxError} onRetry={() => void loadContext()} />
                ) : ctx ? (
                  context ? (
                    <>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                        <PreviewStat label="Watchlists" value={String(countOf(context.watchlists))} />
                        <PreviewStat label="Manual portfolios" value={String(countOf(context.manual_portfolios))} />
                        <PreviewStat label="Brokers connected" value={`${connectedBrokers} / ${brokersList.length}`} />
                        <PreviewStat label="Tracked wallets" value={String(countOf(context.wallets))} />
                        <PreviewStat label="Unified portfolio" value={liveTotals ? money(liveTotals.total_value) : live?.error ? "Unavailable" : "—"} />
                      </div>
                      <p className="mt-2 text-[11px] leading-snug text-muted">
                        {liveTotals
                          ? `Verified from brokers and wallets ${money(liveTotals.verified_value)}; manual ${money(liveTotals.manual_value)}; sources ok ${liveTotals.sources_ok ?? 0}, with errors ${liveTotals.sources_error ?? 0}; unpriced positions ${liveTotals.unpriced_positions ?? 0}.`
                          : live?.error
                            ? `Unified portfolio read failed: ${String(live.error)}`
                            : "No live unified portfolio read is included in this context."}
                        {context.as_of ? ` Snapshot at ${fmtDate(context.as_of, { withTime: true })}.` : ""}
                      </p>
                      <pre className="mt-3 max-h-72 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-canvas/60 p-3 font-mono text-[11px] leading-relaxed text-ink/90">{String(context.summary_text || "No summary available.")}</pre>
                    </>
                  ) : (
                    <p className="text-[12px] leading-relaxed text-muted">{ctx.note}</p>
                  )
                ) : null}
              </div>
            )}
          </div>

          <p className="text-[11px] leading-snug text-muted">
            Changes apply to the next AI request. Turning off <span className="font-medium text-ink/80">Read my platform data</span> removes watchlists, portfolios, accounts, wallets, journal and workspace from AI context. All AI actions and permission changes are recorded in the audit log.
          </p>
        </div>
      ) : null}
    </SettingsSection>
  );
}

function PreviewStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-line/70 bg-surface/60 px-2.5 py-2">
      <p className="kicker truncate">{label}</p>
      <p className="num mt-1 truncate text-[13px] font-medium text-ink">{value}</p>
    </div>
  );
}

/* ── Daily Mix & briefing ─────────────────────────────────────────── */
const BRIEFING_SOURCES: { key: string; label: string; hint: string }[] = [
  { key: "markets", label: "Market movements & headline breadth", hint: "Index moves, equity breadth and the overall tone of tracked markets." },
  { key: "news", label: "News", hint: "Headlines linked to your watchlists, playlists and holdings." },
  { key: "calendar", label: "Economic calendar events", hint: "High-priority releases and central-bank events coming up." },
  { key: "watchlist", label: "Watchlist, playlist & portfolio updates", hint: "Unusual moves in the symbols, playlists and holdings you follow." },
  { key: "research", label: "Research findings", hint: "Conclusions from your latest saved AI research reports." },
  { key: "risks", label: "Portfolio risks", hint: "Concentration, drawdown and other computed risk flags." },
];

function BriefingSection() {
  const { prefs, updatePrefs } = useAuth();
  const toast = useToast();
  const stored: Record<string, unknown> = prefs.briefing && typeof prefs.briefing === "object" ? prefs.briefing : {};
  const isOn = (key: string) => (typeof stored[key] === "boolean" ? (stored[key] as boolean) : true);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const toggle = async (key: string, next: boolean) => {
    if (busyKey) return;
    setBusyKey(key);
    const current: Record<string, boolean> = {};
    for (const source of BRIEFING_SOURCES) current[source.key] = isOn(source.key);
    try {
      await updatePrefs({ briefing: { ...current, [key]: next } });
      const label = (BRIEFING_SOURCES.find((s) => s.key === key)?.label || key).toLowerCase();
      toast.success(next ? `Daily Mix will include ${label}.` : `Daily Mix will skip ${label}.`);
    } catch (err: any) {
      toast.error(err?.message || "Could not save the briefing preference.");
    } finally {
      setBusyKey(null);
    }
  };

  const enabledCount = BRIEFING_SOURCES.filter((s) => isOn(s.key)).length;

  return (
    <SettingsSection
      id="briefing"
      kicker="Personalisation"
      title="Daily Mix & briefing"
      description="Your Daily Mix briefing picks market moves, news, economic events, watchlist updates, research findings and risks from your own interests. It never optimises for engagement or trading frequency. The summary is rule-based and deterministic; enabling a model only rewrites the narrative."
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="kicker">Sources in your briefing</p>
        <span className="chip">{enabledCount} of {BRIEFING_SOURCES.length} sources on</span>
      </div>
      <div className="divide-y divide-line/60 rounded-xl border border-line/70">
        {BRIEFING_SOURCES.map((source) => (
          <div key={source.key} className="flex items-center gap-3 px-3.5 py-3">
            <div className="min-w-0 flex-1">
              <Toggle checked={isOn(source.key)} onChange={(next) => void toggle(source.key, next)} label={source.label} hint={source.hint} />
            </div>
            <span className="grid w-4 shrink-0 place-items-center" aria-hidden="true">{busyKey === source.key ? <Spinner size={13} /> : null}</span>
          </div>
        ))}
      </div>
      {enabledCount === 0 && (
        <p className="mt-3 rounded-lg border border-warn/35 bg-warn/[0.06] px-3 py-2.5 text-[11.5px] leading-relaxed text-muted">
          All sources are off, so your next Daily Mix will contain no selected items until you turn at least one source back on.
        </p>
      )}
      <p className="mt-3 text-[11.5px] leading-relaxed text-muted">
        The Daily Mix is generated on the server from real quotes, saved research and your own preferences. It does not suggest trades and does not try to make you open the app or trade more often. Changes apply to the next briefing refresh on your dashboard.
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line/70 pt-4 text-[12.5px]">
        <Link href="/?customise=1" className="link font-medium">Arrange widgets on your dashboard</Link>
        <Link href="#ai" className="link font-medium">Set default research depth</Link>
      </div>
    </SettingsSection>
  );
}

/* ── Providers & API keys ─────────────────────────────────────────── */
function ProvidersSection() {
  const toast = useToast();
  const { data, loading, error, refetch } = useApi<ProvidersResponse>("/api/providers");
  const [deleteTarget, setDeleteTarget] = useState<ProviderRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; message: string }>>({});

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const provider = deleteTarget.provider;
      await api(`/api/providers/${provider}/key`, { method: "DELETE" });
      setTestResults((prev) => {
        const next = { ...prev };
        delete next[provider];
        return next;
      });
      toast.success(`${deleteTarget.label} key removed.`);
      setDeleteTarget(null);
      refetch();
    } catch (err: any) {
      toast.error(err?.message || "Could not remove the key.");
    } finally {
      setDeleting(false);
    }
  };

  const usage = data?.usage || {};
  const byProvider: Record<string, { tokens_in?: number; tokens_out?: number; cost_usd?: number; calls?: number }> = usage.by_provider && typeof usage.by_provider === "object" ? usage.by_provider : {};

  return (
    <>
      <section id="providers" className="card scroll-mt-24 p-5 sm:p-6">
        <SectionHeading kicker="Data & models" title="Providers & API keys" description="Free public sources (ECB reference rates, US Treasury yields, FRED macro data and Yahoo Finance indices and commodities) work without a key. Add your own keys for equities, news and AI models. Keys are encrypted at rest, used only on the server, and never returned to the browser — only a short hint is shown." action={<button type="button" className="btn btn-sm" onClick={refetch} disabled={loading}><RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh</button>} />

        {loading && !data ? (
          <LoadingBlock label="Loading providers" />
        ) : error && !data ? (
          <ErrorState message={error} onRetry={refetch} />
        ) : data ? (
          <div className="space-y-6">
            {data.demo_policy && (
              <div className={cn("rounded-lg border px-3.5 py-2.5 text-[11.5px] leading-relaxed", data.demo_policy.allow_demo_data ? "border-warn/30 bg-warn/[0.05] text-muted" : "border-line bg-surface/50 text-muted")}>
                <span className="mr-2 inline-flex align-middle"><Badge tone={data.demo_policy.allow_demo_data ? "warn" : "neutral"}>{data.demo_policy.allow_demo_data ? "Demo fallback enabled" : "Demo fallback disabled"}</Badge></span>
                {data.demo_policy.note}
              </div>
            )}

            <div>
              <p className="kicker mb-3">Market data providers</p>
              <div className="space-y-3">
                {(data.market_data || []).map((row) => (
                  <ProviderCard key={row.provider} row={row} testResult={testResults[row.provider]} onTestResult={(res) => setTestResults((prev) => ({ ...prev, [row.provider]: res }))} onChanged={refetch} onRequestDelete={() => setDeleteTarget(row)} />
                ))}
              </div>
            </div>

            <div>
              <p className="kicker mb-3">AI providers (optional)</p>
              <div className="space-y-3">
                {(data.ai || []).map((row) => (
                  <ProviderCard key={row.provider} row={row} testResult={testResults[row.provider]} onTestResult={(res) => setTestResults((prev) => ({ ...prev, [row.provider]: res }))} onChanged={refetch} onRequestDelete={() => setDeleteTarget(row)} />
                ))}
              </div>
            </div>

            {/* Usage */}
            <div>
              <p className="kicker mb-3">AI usage this month</p>
              <div className="rounded-xl border border-line bg-surface/50 p-4">
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <UsageStat label="Model calls" value={String(usage.calls ?? 0)} />
                  <UsageStat label="Tokens in" value={Number(usage.tokens_in ?? 0).toLocaleString("en-US")} />
                  <UsageStat label="Tokens out" value={Number(usage.tokens_out ?? 0).toLocaleString("en-US")} />
                  <UsageStat label="Estimated cost" value={`$${Number(usage.cost_usd ?? 0).toFixed(4)}`} />
                </div>
                {Object.keys(byProvider).length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line/70 pt-3">
                    {Object.entries(byProvider).map(([name, u]) => (
                      <span key={name} className="chip capitalize">{name} · <span className="num">{u.calls ?? 0}</span> calls · <span className="num">${Number(u.cost_usd ?? 0).toFixed(4)}</span></span>
                    ))}
                  </div>
                )}
                <p className="mt-3 text-[11px] leading-relaxed text-muted">{usage.note || "Usage is tracked per call. Monthly limits apply per provider when a model is configured."} {usage.period_start ? `Period started ${fmtDate(usage.period_start, { withTime: true })}.` : ""}</p>
              </div>
            </div>

            {/* Security notes */}
            <div>
              <p className="kicker mb-2">Security & data policy</p>
              <ul className="space-y-1.5">
                {(data.security_notes || []).map((note, i) => (
                  <li key={i} className="flex gap-2 text-[12px] leading-relaxed text-muted"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent" /><span>{note}</span></li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}
      </section>

      <Modal
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="Remove API key"
        footer={
          <>
            <button type="button" className="btn" onClick={() => setDeleteTarget(null)} disabled={deleting}>Cancel</button>
            <button type="button" className="btn btn-danger" onClick={() => void confirmDelete()} disabled={deleting}>{deleting ? "Removing…" : "Remove key"}</button>
          </>
        }
      >
        <p className="text-[13px] leading-relaxed text-ink">
          Remove your saved {deleteTarget?.label} API key{deleteTarget?.key_hint ? ` (${deleteTarget.key_hint})` : ""}?
        </p>
        <p className="mt-2 text-[12px] leading-relaxed text-muted">Avel Trading Pannel stops using your key immediately. If a server-level environment key exists, that key becomes the fallback; otherwise the provider is marked not configured and demo data is used where the fallback policy allows it.</p>
      </Modal>
    </>
  );
}

function UsageStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="kicker truncate">{label}</p>
      <p className="num mt-1 truncate text-[15px] font-medium text-ink">{value}</p>
    </div>
  );
}

function ProviderCard({
  row,
  testResult,
  onTestResult,
  onChanged,
  onRequestDelete,
}: {
  row: ProviderRow;
  testResult?: { ok: boolean; message: string };
  onTestResult: (res: { ok: boolean; message: string }) => void;
  onChanged: () => void;
  onRequestDelete: () => void;
}) {
  const toast = useToast();
  const [keyDraft, setKeyDraft] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [busy, setBusy] = useState<"save" | "test" | "settings" | null>(null);
  const [model, setModel] = useState<string>(row.model || "");
  const [limitDraft, setLimitDraft] = useState<string>(row.monthly_limit_usd !== null && row.monthly_limit_usd !== undefined ? String(row.monthly_limit_usd) : "");
  const isAI = row.kind === "ai";

  useEffect(() => {
    setModel(row.model || "");
    setLimitDraft(row.monthly_limit_usd !== null && row.monthly_limit_usd !== undefined ? String(row.monthly_limit_usd) : "");
  }, [row.model, row.monthly_limit_usd]);

  const configured = Boolean(row.configured);
  const keylessPublic = !isAI && row.requires_key === false && row.accepts_key === false;
  const sourceLabel = row.source === "user" ? "Your key" : row.source === "environment" ? "Server environment key" : row.source === "public" ? (keylessPublic ? "Free public source" : "Public data (no key)") : row.disabled ? "Disabled" : "No key";
  const models = Array.isArray(row.models) ? row.models : [];
  const modelOptions = model && !models.includes(model) ? [model, ...models] : models;

  const saveKey = async () => {
    const key = keyDraft.trim();
    if (key.length < 8) {
      toast.error("API keys are at least 8 characters long.");
      return;
    }
    setBusy("save");
    try {
      await api(`/api/providers/${row.provider}/key`, { method: "PUT", body: { api_key: key } });
      setKeyDraft("");
      setShowKey(false);
      toast.success(`${row.label} key saved. It is encrypted on the server and will not be shown again.`);
      onChanged();
    } catch (err: any) {
      toast.error(err?.message || "Could not save the key.");
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    setBusy("test");
    try {
      const draft = keyDraft.trim();
      const res = await api<{ ok?: boolean; message?: string; provider: string }>(`/api/providers/${row.provider}/test`, { method: "POST", body: draft ? { api_key: draft } : {}, timeoutMs: 45000 });
      const ok = Boolean(res.ok);
      const message = res.message || (ok ? "Connection succeeded." : "Connection failed.");
      onTestResult({ ok, message });
      if (ok) toast.success(`${row.label}: ${message}`);
      else toast.error(`${row.label}: ${message}`);
      onChanged();
    } catch (err: any) {
      const message = err?.message || "Test request failed.";
      onTestResult({ ok: false, message });
      toast.error(`${row.label}: ${message}`);
    } finally {
      setBusy(null);
    }
  };

  const saveSettings = async () => {
    if (limitDraft.trim() !== "") {
      const lim = Number(limitDraft);
      if (!Number.isFinite(lim) || lim < 0 || lim > 100000) {
        toast.error("Monthly limit must be between 0 and 100,000 USD.");
        return;
      }
    }
    const body: Record<string, any> = {};
    if (model.trim()) body.model = model.trim();
    if (limitDraft.trim() !== "") body.monthly_limit_usd = Number(limitDraft);
    setBusy("settings");
    try {
      await api(`/api/providers/${row.provider}/settings`, { method: "PUT", body });
      toast.success(`${row.label} AI settings saved.`);
      onChanged();
    } catch (err: any) {
      toast.error(err?.message || "Could not save AI settings.");
    } finally {
      setBusy(null);
    }
  };

  const shownTest = testResult || (row.last_test_ok !== null && row.last_test_ok !== undefined && row.last_test_message ? { ok: Boolean(row.last_test_ok), message: String(row.last_test_message) } : null);
  const hasStoredKey = Boolean(row.key_hint) || row.source === "user";
  const statusTone = row.disabled ? "warn" : configured ? "up" : "neutral";
  const statusLabel = row.disabled ? "Disabled" : configured ? "Configured" : "Not configured";

  // Market-data health line
  const healthBits: string[] = [];
  if (!isAI) {
    if (row.status) healthBits.push(`status ${row.status}`);
    if (row.last_latency_ms !== null && row.last_latency_ms !== undefined) healthBits.push(`${row.last_latency_ms} ms`);
    if (row.requests !== undefined && row.requests !== null) healthBits.push(`${row.requests} requests`);
    if (row.consecutive_failures) healthBits.push(`${row.consecutive_failures} consecutive failures`);
    if (row.last_checked) healthBits.push(`checked ${relativeTime(row.last_checked)}`);
  }

  return (
    <div className="rounded-xl border border-line bg-surface/50 p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-[13.5px] font-medium text-ink">{row.label}</p>
            <span className="num text-[10.5px] text-muted">{row.provider}</span>
            <Badge tone={statusTone}>{statusLabel}</Badge>
            {row.source && <Badge tone={row.source === "user" ? "accent" : "neutral"}>{sourceLabel}</Badge>}
            {row.kind === "market_data" && !row.requires_key && <Badge tone="neutral">No key required</Badge>}
          </div>
          {row.capabilities && <p className="mt-1.5 text-[12px] leading-relaxed text-muted">{row.capabilities}</p>}
          <p className="mt-1.5 text-[11.5px] text-muted">
            {row.key_hint ? <>Saved key: <span className="num text-ink/80">{row.key_hint}</span> (hidden)</> : row.source === "environment" ? "Using a key from the server environment." : keylessPublic ? "Free public endpoint, no API key needed. Data is delayed and labelled with this source." : row.source === "public" ? "Public endpoint — add your own key only if you need higher rate limits." : "No key saved."}
          </p>
        </div>
        {row.docs_url && (
          <a href={row.docs_url} target="_blank" rel="noopener noreferrer" className="btn btn-sm shrink-0">Docs ↗</a>
        )}
      </div>

      {healthBits.length > 0 && (
        <p className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
          <span className="kicker">Health</span>
          {healthBits.map((b, i) => (
            <span key={i} className="rounded-md border border-line/80 bg-surface/60 px-1.5 py-0.5">{b}</span>
          ))}
          {row.last_error && <span className="text-warn">Last error: {String(row.last_error).slice(0, 180)}</span>}
        </p>
      )}

      {/* Key form */}
      <div className="mt-3.5 flex flex-col gap-2 border-t border-line/70 pt-3.5 sm:flex-row sm:items-center">
        {!keylessPublic && (
          <div className="relative min-w-0 flex-1">
            <input
              type={showKey ? "text" : "password"}
              className="input num pr-16 text-[12.5px]"
              value={keyDraft}
              onChange={(e) => setKeyDraft(e.target.value)}
              placeholder={hasStoredKey ? "Paste a new key to replace the saved one" : row.requires_key ? `Paste your ${row.label} API key` : "Optional API key (higher rate limits)"}
              autoComplete="off"
              spellCheck={false}
              aria-label={`${row.label} API key`}
              onKeyDown={(e) => { if (e.key === "Enter") void saveKey(); }}
            />
            <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-1.5 py-1 text-[10.5px] font-medium text-muted hover:text-ink" onClick={() => setShowKey((v) => !v)} tabIndex={-1}>
              {showKey ? "Hide" : "Show"}
            </button>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {!keylessPublic && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void saveKey()} disabled={busy !== null || keyDraft.trim().length < 8}>{busy === "save" ? "Saving…" : hasStoredKey ? "Replace key" : "Save key"}</button>
          )}
          <button type="button" className="btn btn-sm" onClick={() => void test()} disabled={busy !== null}>{busy === "test" ? <><Spinner size={12} /> Testing…</> : "Test connection"}</button>
          {hasStoredKey && (
            <button type="button" className="btn btn-ghost btn-sm hover:text-down" onClick={onRequestDelete} disabled={busy !== null} title="Remove saved key" aria-label={`Remove ${row.label} key`}>
              <Trash2 size={13} />
            </button>
          )}
        </div>
      </div>
      <p className="mt-1.5 text-[10.5px] leading-snug text-muted">{keylessPublic ? "Test calls the public endpoint from the server. No API key is used." : "Test uses the typed key if present, otherwise the saved or server key. Keys are sent over the server API only — never stored in this page after saving."}</p>

      {shownTest && (
        <p className={cn("mt-2.5 flex items-start gap-2 rounded-lg border px-3 py-2 text-[12px] leading-relaxed", shownTest.ok ? "border-up/30 bg-up/[0.06] text-ink" : "border-down/30 bg-down/[0.05] text-ink")}>
          <span className={cn("mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full", shownTest.ok ? "bg-up" : "bg-down")} />
          <span>
            <span className="font-medium">{shownTest.ok ? "Connection OK" : "Connection failed"}:</span> {shownTest.message}
            {row.last_tested_at && <span className="ml-1 text-muted">· tested {relativeTime(row.last_tested_at)}</span>}
          </span>
        </p>
      )}

      {/* AI model settings */}
      {isAI && (
        <div className="mt-3.5 grid gap-3 border-t border-line/70 pt-3.5 sm:grid-cols-[1fr_170px_auto] sm:items-end">
          <div>
            <label className="label" htmlFor={`model-${row.provider}`}>Model</label>
            <select id={`model-${row.provider}`} className="select" value={model} onChange={(e) => setModel(e.target.value)}>
              {modelOptions.length === 0 && <option value={model}>{model || "Default model"}</option>}
              {modelOptions.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor={`limit-${row.provider}`}>Monthly limit (USD)</label>
            <input id={`limit-${row.provider}`} type="number" min="0" step="any" className="input num" value={limitDraft} onChange={(e) => setLimitDraft(e.target.value)} placeholder="No limit" />
          </div>
          <button type="button" className="btn btn-sm" onClick={() => void saveSettings()} disabled={busy !== null || !hasStoredKey} title={hasStoredKey ? "Save model and monthly spending limit" : "Save an API key first"}>{busy === "settings" ? "Saving…" : "Save AI settings"}</button>
          <p className="text-[11px] leading-snug text-muted sm:col-span-3">Model and monthly spending limit are stored with your key settings. Saving them requires a saved key for this provider. Leave the limit empty to keep the current value.</p>
        </div>
      )}
    </div>
  );
}

/* ── Audit log ────────────────────────────────────────────────────── */
function AuditSection() {
  const { data, loading, error, refetch } = useApi<{ logs: AuditLogRow[] }>("/api/audit-logs?limit=30");

  const summarize = (detail: Record<string, any> | undefined): string => {
    if (!detail || typeof detail !== "object") return "—";
    const parts = Object.entries(detail).map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`);
    return parts.length ? parts.join(" · ") : "—";
  };

  return (
    <SettingsSection id="audit" kicker="Accountability" title="Audit log" description="A private record of security-relevant actions on your account: sign-ins, provider key changes and tests, portfolio changes and connected-broker actions. Secrets are never written to the log.">
      <div className="mb-3 flex justify-end">
        <button type="button" className="btn btn-sm" onClick={refetch} disabled={loading}><RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh</button>
      </div>
      {loading && !data ? (
        <LoadingBlock label="Loading audit log" />
      ) : error && !data ? (
        <ErrorState message={error} onRetry={refetch} />
      ) : !data || data.logs.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-[12.5px] text-muted">No audit events recorded yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="table-base min-w-[620px]">
            <thead>
              <tr>
                <th>When</th>
                <th>Action</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {data.logs.map((log) => {
                const detail = summarize(log.detail);
                return (
                  <tr key={log.id}>
                    <td className="whitespace-nowrap text-[11.5px] text-muted" title={log.created_at}>{fmtDate(log.created_at, { withTime: true })}</td>
                    <td><span className="num text-[11.5px] text-ink">{log.action}</span></td>
                    <td className="max-w-[360px]"><span className="block truncate text-[11.5px] text-muted" title={detail}>{detail}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2.5 text-[11px] leading-snug text-muted">Showing the latest 30 events. Times are shown in this device&apos;s local time zone.</p>
    </SettingsSection>
  );
}

/* ── Account ──────────────────────────────────────────────────────── */
function AccountSection() {
  const { user, logout } = useAuth();
  const toast = useToast();
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);
  const isDemo = user?.email === "demo@avel.local";

  const removeAccount = async () => {
    if (confirmText.trim().toUpperCase() !== "DELETE") {
      toast.error("Type DELETE to confirm.");
      return;
    }
    setBusy(true);
    try {
      await api("/api/users/me", { method: "DELETE", body: { confirm: confirmText.trim() } });
      toast.success("Account deleted.");
      logout();
    } catch (err: any) {
      toast.error(err?.message || "Could not delete the account.");
      setBusy(false);
    }
  };

  return (
    <SettingsSection id="account" kicker="Session" title="Account" description="Sign out of this browser or permanently remove your account and all data attached to it.">
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-line bg-surface/50 p-4">
          <p className="text-[13px] font-medium text-ink">Session</p>
          <p className="mt-1 text-[12px] leading-relaxed text-muted">
            Signed in as <span className="text-ink/85">{user?.email}</span>. Sessions use a signed token stored in this browser and sent only in the Authorization header. Signing out clears the token from this device.
          </p>
          <button type="button" className="btn mt-3" onClick={() => logout()}>
            <LogOut size={14} /> Sign out
          </button>
        </div>

        <div className="rounded-xl border border-down/25 bg-down/[0.03] p-4">
          <p className="text-[13px] font-medium text-ink">Delete account</p>
          {isDemo ? (
            <p className="mt-1 text-[12px] leading-relaxed text-muted">
              You are in the shared <strong className="font-medium text-ink">demo workspace</strong>, which cannot be deleted. Register your own account from the sign-in page to create and manage personal data.
            </p>
          ) : (
            <>
              <p className="mt-1 text-[12px] leading-relaxed text-muted">
                Permanently removes your profile, preferences, watchlists, playlists, notes, journal, portfolios, transactions, strategies, backtests, paper accounts, reports, research history, alerts, notifications, provider keys and broker connections. This cannot be undone.
              </p>
              <label className="label mt-3" htmlFor="del-confirm">Type DELETE to confirm</label>
              <div className="flex flex-wrap items-center gap-2">
                <input id="del-confirm" className="input num max-w-[180px]" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder="DELETE" autoComplete="off" aria-label="Type DELETE to confirm account deletion" />
                <button type="button" className="btn btn-danger" onClick={() => void removeAccount()} disabled={busy || confirmText.trim().toUpperCase() !== "DELETE"}>{busy ? "Deleting…" : "Delete my account"}</button>
              </div>
            </>
          )}
        </div>
      </div>
    </SettingsSection>
  );
}
