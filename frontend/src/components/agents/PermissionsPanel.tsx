"use client";

/**
 * Permissions — granular capability switches, live-order limits, explicit
 * live authorization (exact phrase), revocation, emergency stop and audit
 * context. The backend enforces every value; this UI never assumes a grant.
 */
import { useEffect, useState } from "react";
import { AlertOctagon, CheckCircle2, KeyRound, Loader2, Lock, ShieldAlert, ShieldCheck, Unlock } from "lucide-react";
import type { AgentRuntime } from "./useAgentRuntime";

function Toggle({ on, disabled, onChange, label }: { on: boolean; disabled?: boolean; onChange: () => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={`relative h-[20px] w-[36px] shrink-0 rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${on ? "border-[#8ea9ff]/60 bg-[#8ea9ff]/35" : "border-white/15 bg-white/[0.06]"}`}
    >
      <span className={`absolute top-[2px] h-[14px] w-[14px] rounded-full transition-all ${on ? "left-[18px] bg-[#8ea9ff]" : "left-[2px] bg-[#8c9ab8]"}`} />
    </button>
  );
}

export function PermissionsPanel({ runtime }: { runtime: AgentRuntime }) {
  const perms = runtime.permissions;
  const levelInfo = runtime.roster?.level_info || [];
  const [phrase, setPhrase] = useState("");
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [note, setNote] = useState<string | null>(null);
  const [float, setFloat] = useState<string>("");

  useEffect(() => {
    if (perms?.limits) {
      const next: Record<string, number> = {};
      for (const [k, v] of Object.entries(perms.limits)) next[k] = Number(v);
      setLimits(next);
      const lm = (perms.limit_meta || []).find((m) => m.key === "max_notional_usd");
      setFloat(lm ? String(next[lm.key] ?? lm.max) : "");
    }
  }, [perms?.updated_at, perms?.limits]);

  if (!perms) {
    return <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-4 text-[12px] text-[#93a1bf]"><Loader2 size={13} className="animate-spin" /> Loading permission state…</div>;
  }

  const toggleLevel = async (key: string) => {
    if (key === "live_execution") return; // live execution needs the explicit flow below
    const next = { ...perms.levels, [key]: !perms.levels[key] };
    try {
      await runtime.updatePermissions(next);
      setNote(`Permission "${key.replace(/_/g, " ")}" updated and audited.`);
    } catch {
      setNote(null);
    }
  };

  const saveLimits = async () => {
    try {
      const cleaned: Record<string, number> = {};
      for (const [k, v] of Object.entries(limits)) if (Number.isFinite(v)) cleaned[k] = v;
      await runtime.updateLimits(cleaned);
      setNote("Order limits saved and audited.");
    } catch {
      setNote(null);
    }
  };

  const authorize = async () => {
    try {
      const cleaned: Record<string, number> = {};
      for (const [k, v] of Object.entries(limits)) if (Number.isFinite(v)) cleaned[k] = v;
      await runtime.authorizeLive(phrase, cleaned);
      setPhrase("");
      setNote("Live execution authorized within the saved limits. Every live intent is gated and audited.");
    } catch {
      setNote(null);
    }
  };

  const revoke = async () => {
    try {
      await runtime.revokeLive();
      setNote("Live authorization revoked.");
    } catch {
      setNote(null);
    }
  };

  const emergency = async () => {
    try {
      await runtime.emergencyStop(!perms.emergency_stop);
      setNote(!perms.emergency_stop ? "Emergency stop engaged. Live execution is blocked and revoked." : "Emergency stop released. Live execution stays off until you authorize it again.");
    } catch {
      setNote(null);
    }
  };

  const live = perms.live;
  const phraseMatches = phrase.trim() === live.phrase_required;

  return (
    <div className="space-y-3">
      {/* Emergency state banner */}
      {perms.emergency_stop && (
        <div className="flex items-start gap-2 rounded-xl border border-[#f6607c]/45 bg-[#f6607c]/12 p-3">
          <AlertOctagon size={16} className="mt-0.5 shrink-0 text-[#ff7ba6]" />
          <div>
            <p className="text-[12px] font-semibold text-[#ffc2d4]">Emergency stop is engaged</p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-[#e7b4c5]">Live execution and live order preparation are blocked. Resolve the incident before you release it.</p>
          </div>
        </div>
      )}

      {/* Capability levels */}
      <section className="rounded-xl border border-white/8 bg-white/[0.025] p-3">
        <h3 className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#8d9bb8]"><ShieldCheck size={11} />Capability levels</h3>
        <ul className="space-y-2">
          {levelInfo.map((li) => {
            const isLive = li.key === "live_execution";
            const on = Boolean(perms.levels[li.key]);
            const stored = Boolean(perms.stored_levels[li.key]);
            const lockedLive = isLive && !live.authorized;
            return (
              <li key={li.key} className="rounded-lg border border-white/6 bg-black/20 px-2.5 py-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-[12px] font-medium text-[#eef3ff]">
                      {li.label}
                      {isLive && (on ? <Unlock size={11} className="text-[#ff8fae]" /> : <Lock size={11} className="text-[#7c8aa8]" />)}
                    </p>
                    <p className="mt-0.5 text-[10.5px] leading-snug text-[#8a98b5]">{li.detail}</p>
                  </div>
                  {isLive ? (
                    <span className={`shrink-0 rounded-full px-2 py-[2px] text-[9.5px] font-semibold uppercase tracking-[0.08em] ${on ? "border border-[#f6607c]/40 bg-[#f6607c]/12 text-[#ff9dbb]" : "border border-white/12 bg-white/[0.04] text-[#93a1bf]"}`}>{on ? "authorized" : lockedLive ? "locked" : "off"}</span>
                  ) : (
                    <Toggle on={on} disabled={runtime.busy === "permissions"} onChange={() => toggleLevel(li.key)} label={`${li.label}: ${on ? "on" : "off"}`} />
                  )}
                </div>
                {isLive && (
                  <p className="mt-1 text-[10px] text-[#7c8aa8]">
                    Default: off · stored authorization: {stored ? "present" : "none"} · effective: {on ? "within limits only" : "blocked"}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
        <p className="mt-2 text-[10.5px] leading-snug text-[#7c8aa8]">Turning a permission off takes effect immediately. A request for live execution never turns itself on.</p>
      </section>

      {/* Limits */}
      <section className="rounded-xl border border-white/8 bg-white/[0.025] p-3">
        <h3 className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#8d9bb8]"><ShieldAlert size={11} />Order & risk limits</h3>
        <div className="grid grid-cols-2 gap-2">
          {(perms.limit_meta || []).map((lm) => (
            <label key={lm.key} className="text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">
              {lm.label}
              <input
                type="number"
                min={lm.min}
                max={lm.max}
                step={lm.step}
                value={limits[lm.key] ?? lm.min}
                onChange={(e) => setLimits((l) => ({ ...l, [lm.key]: Number(e.target.value) }))}
                className="mt-1 w-full rounded-lg border border-white/12 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-[#eef3ff] focus:border-[#8ea9ff]/50 focus:outline-none"
              />
              <span className="mt-0.5 block text-[9px] lowercase tracking-normal text-[#66738f]">{lm.min}–{lm.max}</span>
            </label>
          ))}
        </div>
        <button type="button" onClick={saveLimits} disabled={runtime.busy === "limits"} className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.05] px-2.5 py-1.5 text-[11px] font-semibold text-[#dce5fa] hover:bg-white/[0.09] disabled:opacity-50">
          {runtime.busy === "limits" ? <Loader2 size={11} className="animate-spin" /> : <ShieldCheck size={11} />} Save limits
        </button>
      </section>

      {/* Live authorization */}
      <section className="rounded-xl border border-[#f6607c]/25 bg-[#f6607c]/[0.04] p-3">
        <h3 className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#ff9dbb]"><KeyRound size={11} />Live execution authorization</h3>
        {live.authorized ? (
          <div className="space-y-2">
            <p className="flex items-start gap-1.5 rounded-lg border border-[#f6607c]/30 bg-[#f6607c]/10 px-2.5 py-2 text-[11px] leading-relaxed text-[#ffd0dd]">
              <Unlock size={12} className="mt-[1px] shrink-0" />
              <span>Live execution is authorized within your limits{live.authorized_at ? ` since ${new Date(live.authorized_at).toLocaleString()}` : ""}. The execution agent can still only prepare orders; the guarded broker console sends them.</span>
            </p>
            <button type="button" onClick={revoke} disabled={runtime.busy === "revoke"} className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.05] px-2.5 py-1.5 text-[11px] font-semibold text-[#ffd0dd] hover:bg-white/[0.09] disabled:opacity-50">
              {runtime.busy === "revoke" ? <Loader2 size={11} className="animate-spin" /> : <Lock size={11} />} Revoke live authorization
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <p className="text-[11px] leading-relaxed text-[#a9b6d2]">Live execution is <span className="font-semibold text-[#ff9dbb]">off by default</span>. To turn it on, type the exact phrase and confirm your limits. The action is recorded in the audit log.</p>
            <p className="rounded-lg border border-white/10 bg-black/30 px-2.5 py-1.5 font-mono text-[11px] tracking-[0.04em] text-[#eef3ff]">{live.phrase_required}</p>
            <input
              value={phrase}
              onChange={(e) => setPhrase(e.target.value)}
              placeholder="Type the exact authorization phrase"
              autoComplete="off"
              spellCheck={false}
              className="w-full rounded-lg border border-white/12 bg-black/30 px-2.5 py-2 font-mono text-[11.5px] text-[#eef3ff] placeholder:text-[#65728f] focus:border-[#f6607c]/55 focus:outline-none"
            />
            <button type="button" onClick={authorize} disabled={!phraseMatches || runtime.busy === "authorize" || perms.emergency_stop} className="inline-flex items-center gap-1.5 rounded-lg bg-[#f6607c] px-3 py-1.5 text-[11.5px] font-semibold text-[#1a0410] hover:bg-[#ff6b99] disabled:cursor-not-allowed disabled:opacity-40">
              {runtime.busy === "authorize" ? <Loader2 size={12} className="animate-spin" /> : <KeyRound size={12} />} Authorize live within limits
            </button>
            <p className="text-[10px] leading-snug text-[#7c8aa8]">{live.reason}</p>
          </div>
        )}
      </section>

      {/* Emergency stop */}
      <section className="rounded-xl border border-white/8 bg-white/[0.025] p-3">
        <h3 className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#8d9bb8]"><AlertOctagon size={11} />Emergency stop</h3>
        <button
          type="button"
          onClick={emergency}
          disabled={runtime.busy === "emergency"}
          className={`inline-flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2.5 text-[12px] font-semibold transition-colors disabled:opacity-50 ${perms.emergency_stop ? "border border-[#40d694]/40 bg-[#40d694]/12 text-[#c7d4ff] hover:bg-[#40d694]/20" : "border border-[#f6607c]/45 bg-[#f6607c]/15 text-[#ffc2d4] hover:bg-[#f6607c]/25"}`}
        >
          {runtime.busy === "emergency" ? <Loader2 size={13} className="animate-spin" /> : perms.emergency_stop ? <CheckCircle2 size={13} /> : <AlertOctagon size={13} />}
          {perms.emergency_stop ? "Release emergency stop" : "Engage emergency stop"}
        </button>
        <p className="mt-1.5 text-[10.5px] leading-snug text-[#7c8aa8]">Emergency stop blocks live execution and preparation at once, revokes live authorization and writes an audit record. Research and backtests are not affected.</p>
      </section>

      {note && <p className="rounded-lg border border-[#40d694]/25 bg-[#40d694]/[0.07] px-2.5 py-2 text-[11px] text-[#c7d4ff]">{note}</p>}
      {runtime.error && <p className="rounded-lg border border-[#f6607c]/30 bg-[#f6607c]/10 px-2.5 py-2 text-[11px] leading-relaxed text-[#ffb3c9]">{runtime.error}</p>}

      <section className="rounded-xl border border-white/8 bg-black/20 p-3">
        <h3 className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#8d9bb8]">Permission rules</h3>
        <ul className="list-disc space-y-1 pl-4 text-[10.5px] leading-relaxed text-[#93a1bf]">
          {(perms.notes || []).map((n, i) => <li key={i}>{n}</li>)}
        </ul>
        {perms.updated_at && <p className="mt-2 text-[10px] text-[#66738f]">Last change: {new Date(perms.updated_at).toLocaleString()}</p>}
      </section>
    </div>
  );
}
