"use client";

/**
 * Autonomous monitors — create, edit, enable/disable, run now and delete rules
 * that the backend evaluates on real market data (quotes, candles, news,
 * calendar, portfolio, saved strategies) with frequency, cooldown and daily
 * run limits. Results link to the persisted monitor run.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Activity, Bell, BellOff, ChevronDown, Clock, Loader2, Play, Plus, RefreshCw, Trash2 } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { AgentRuntime } from "./useAgentRuntime";
import type { AgentMonitorItem, MonitorKind, MonitorsResponse } from "./types";

const TECH_CONDITIONS = ["rsi_oversold", "rsi_overbought", "close_above_sma50", "close_below_sma50"];

function errText(err: unknown): string {
  if (err instanceof ApiError || (err as any)?.message) return (err as any).message;
  return "Request failed";
}

function lastResultText(m: AgentMonitorItem): { text: string; triggered: boolean } {
  const r = m.last_result || {};
  const status = String(r.status || "");
  const findings = Array.isArray(r.findings) ? r.findings : [];
  return {
    text: r.summary || findings[0] || (status ? `${status.replace(/_/g, " ")} · no finding` : "Not evaluated yet"),
    triggered: status === "triggered",
  };
}

export function MonitorsPanel({ runtime }: { runtime: AgentRuntime }) {
  const [monitors, setMonitors] = useState<AgentMonitorItem[]>([]);
  const [kinds, setKinds] = useState<MonitorKind[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [watchlists, setWatchlists] = useState<{ id: number; name: string }[]>([]);
  const [strategies, setStrategies] = useState<{ id: number; name: string }[]>([]);

  const [kind, setKind] = useState("price");
  const [name, setName] = useState("");
  const [symbol, setSymbol] = useState("NVDA");
  const [direction, setDirection] = useState("above");
  const [price, setPrice] = useState("");
  const [atr, setAtr] = useState("3.0");
  const [condition, setCondition] = useState("rsi_oversold");
  const [keyword, setKeyword] = useState("");
  const [threshold, setThreshold] = useState("1.5");
  const [watchlistId, setWatchlistId] = useState("");
  const [country, setCountry] = useState("");
  const [daysAhead, setDaysAhead] = useState("2");
  const [minImportance, setMinImportance] = useState("high");
  const [maxPosition, setMaxPosition] = useState("30");
  const [maxLoss, setMaxLoss] = useState("5");
  const [strategyId, setStrategyId] = useState("");
  const [frequency, setFrequency] = useState("300");
  const [cooldown, setCooldown] = useState("1800");
  const [maxRuns, setMaxRuns] = useState("48");
  const [notify, setNotify] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await api<MonitorsResponse>("/api/agents/monitors", { timeoutMs: 20000 });
      setMonitors(res.monitors || []);
      setKinds(res.kinds || []);
      setError(null);
    } catch (err) {
      setError(errText(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    api<{ items?: any[]; watchlists?: any[] }>("/api/watchlists", { timeoutMs: 15000 })
      .then((r) => {
        const list = Array.isArray(r) ? (r as any) : r.watchlists || r.items || [];
        setWatchlists(list.filter((w: any) => w && w.id).map((w: any) => ({ id: Number(w.id), name: String(w.name || `Watchlist ${w.id}`) })));
      })
      .catch(() => undefined);
    api<any>("/api/strategies", { timeoutMs: 15000 })
      .then((r) => {
        const list = Array.isArray(r) ? r : r.strategies || r.items || [];
        setStrategies(list.filter((s: any) => s && s.id).map((s: any) => ({ id: Number(s.id), name: String(s.name || `Strategy ${s.id}`) })));
      })
      .catch(() => undefined);
  }, [load]);

  /* Keep the expanded monitor's latest result in sync when runs finish. */
  useEffect(() => {
    if (!runtime.liveEvents.length) return;
    const last = runtime.liveEvents[runtime.liveEvents.length - 1];
    if (["monitor_triggered", "run_completed", "run_failed"].includes(last.event)) {
      const k = String(last.payload?.run_key || "");
      if (k.startsWith("mon") || last.event === "monitor_triggered") void load();
    }
  }, [runtime.liveEvents, load]);

  const activeKind = useMemo(() => kinds.find((k) => k.id === kind), [kinds, kind]);
  const symbolGroups = runtime.roster?.instruments || [];
  const allSymbols = useMemo(() => symbolGroups.flatMap((g) => g.symbols.map((s) => s.symbol)), [symbolGroups]);
  const needsSymbol = ["price", "volatility", "technical", "news"].includes(kind);

  const resetForm = (nextKind?: string) => {
    const k = nextKind || kind;
    setEditingId(null);
    setName("");
    setSymbol("");
    setDirection("above");
    setPrice("");
    setAtr("3.0");
    setCondition("rsi_oversold");
    setKeyword("");
    setThreshold("1.5");
    setWatchlistId(watchlists[0] ? String(watchlists[0].id) : "");
    setCountry("");
    setDaysAhead("2");
    setMinImportance("high");
    setMaxPosition("30");
    setMaxLoss("5");
    setStrategyId(strategies[0] ? String(strategies[0].id) : "");
    setFrequency(k === "watchlist_move" ? "300" : "300");
    setCooldown("1800");
    setMaxRuns("48");
    setNotify(true);
    if (!needsSymbol || k === "price") setSymbol(allSymbols.includes("NVDA") ? "NVDA" : allSymbols[0] || "NVDA");
  };

  const openCreate = () => {
    setEditingId(null);
    resetForm(kind);
    setFormOpen(true);
    setNote(null);
  };

  const openEdit = (m: AgentMonitorItem) => {
    setEditingId(m.id);
    setKind(m.kind);
    setName(m.name);
    setSymbol(String(m.scope?.symbol || ""));
    setDirection(String(m.config?.direction || "above"));
    setPrice(m.config?.price !== undefined ? String(m.config.price) : "");
    setAtr(m.config?.atr_pct_above !== undefined ? String(m.config.atr_pct_above) : "3.0");
    setCondition(String(m.config?.condition || "rsi_oversold"));
    setKeyword(String(m.config?.keyword || ""));
    setThreshold(m.config?.threshold_pct !== undefined ? String(m.config.threshold_pct) : "1.5");
    setWatchlistId(m.scope?.watchlist_id ? String(m.scope.watchlist_id) : "");
    setCountry(String(m.config?.country || ""));
    setDaysAhead(m.config?.days_ahead !== undefined ? String(m.config.days_ahead) : "2");
    setMinImportance(String(m.config?.min_importance || "high"));
    setMaxPosition(m.config?.max_position_pct !== undefined ? String(m.config.max_position_pct) : "30");
    setMaxLoss(m.config?.max_loss_pct !== undefined ? String(m.config.max_loss_pct) : "5");
    setStrategyId(m.scope?.strategy_id ? String(m.scope.strategy_id) : "");
    setFrequency(String(m.frequency_seconds ?? 300));
    setCooldown(String(m.cooldown_seconds ?? 1800));
    setMaxRuns(String(m.max_runs_per_day ?? 48));
    setNotify(Boolean(m.notify));
    setFormOpen(true);
    setNote(null);
  };

  const buildPayload = () => {
    const scope: Record<string, any> = {};
    const config: Record<string, any> = {};
    if (needsSymbol) scope.symbol = (symbol || "").toUpperCase();
    if (kind === "price") { config.direction = direction; config.price = Number(price); }
    if (kind === "volatility") config.atr_pct_above = Number(atr);
    if (kind === "technical") config.condition = condition;
    if (kind === "news") config.keyword = keyword;
    if (kind === "watchlist_move") { config.threshold_pct = Number(threshold); scope.watchlist_id = watchlistId ? Number(watchlistId) : null; }
    if (kind === "event") { config.country = country; config.days_ahead = Number(daysAhead); config.min_importance = minImportance; }
    if (kind === "portfolio_risk") { config.max_position_pct = Number(maxPosition); config.max_loss_pct = Number(maxLoss); }
    if (kind === "strategy_condition") scope.strategy_id = strategyId ? Number(strategyId) : null;
    return {
      name: name.trim() || undefined,
      kind, scope, config,
      frequency_seconds: Number(frequency),
      cooldown_seconds: Number(cooldown),
      max_runs_per_day: Number(maxRuns),
      notify,
    };
  };

  const save = async () => {
    setBusy("save");
    setNote(null);
    try {
      const payload = buildPayload();
      if (editingId) await api(`/api/agents/monitors/${editingId}`, { method: "PUT", body: payload });
      else await api("/api/agents/monitors", { method: "POST", body: payload });
      await load();
      setFormOpen(false);
      setNote(editingId ? "Monitor updated." : "Monitor created. It will be evaluated on its schedule with real market data.");
      setEditingId(null);
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(null);
    }
  };

  const toggleEnabled = async (m: AgentMonitorItem) => {
    setBusy(`toggle-${m.id}`);
    try {
      await api(`/api/agents/monitors/${m.id}`, { method: "PUT", body: { kind: m.kind, enabled: !m.enabled, notify: m.notify } });
      await load();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(null);
    }
  };

  const toggleNotify = async (m: AgentMonitorItem) => {
    setBusy(`notify-${m.id}`);
    try {
      await api(`/api/agents/monitors/${m.id}`, { method: "PUT", body: { kind: m.kind, notify: !m.notify, enabled: m.enabled } });
      await load();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(null);
    }
  };

  const remove = async (m: AgentMonitorItem) => {
    if (typeof window !== "undefined" && !window.confirm(`Delete monitor "${m.name}"?`)) return;
    setBusy(`del-${m.id}`);
    try {
      await api(`/api/agents/monitors/${m.id}`, { method: "DELETE" });
      setMonitors((prev) => prev.filter((x) => x.id !== m.id));
      setNote("Monitor deleted.");
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(null);
    }
  };

  const runNow = async (m: AgentMonitorItem) => {
    setBusy(`run-${m.id}`);
    setNote(null);
    setExpanded(m.id);
    try {
      const res = await api<any>(`/api/agents/monitors/${m.id}/run`, { method: "POST", body: {}, timeoutMs: 40000 });
      await load();
      setNote(res?.triggered ? `Monitor triggered: ${res.summary || "condition met"}` : `Checked: ${res?.summary || "condition not met"}`);
      runtime.refreshRuns();
      if (res?.run_key) runtime.refreshRun();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(null);
    }
  };

  const runDue = async () => {
    setBusy("due");
    setNote(null);
    try {
      const res = await api<{ evaluated: number }>("/api/agents/monitors/run-due", { method: "POST", body: {} });
      await load();
      setNote(`${res?.evaluated ?? 0} due monitor(s) evaluated.`);
      runtime.refreshRuns();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-white/10 bg-gradient-to-br from-white/[0.06] to-transparent p-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-1.5 text-[13.5px] font-semibold text-[#f2f5ff]"><Activity size={14} className="text-[#8ea9ff]" />Autonomous monitors</h2>
            <p className="mt-1 text-[11px] leading-relaxed text-[#93a1bf]">Rules run in the background on real quotes, candles, indicators, news, calendar, your portfolio and saved strategies. Triggers create a real monitor run and notification.</p>
          </div>
          <button type="button" onClick={() => void load()} className="btn-ghost shrink-0 rounded-lg p-1.5" aria-label="Refresh monitors" title="Refresh"><RefreshCw size={13} className={loading ? "animate-spin" : ""} /></button>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <button type="button" onClick={openCreate} className="inline-flex items-center gap-1.5 rounded-lg bg-[#8ea9ff] px-2.5 py-1.5 text-[11.5px] font-semibold text-[#05060c] hover:bg-[#a8bcff]"><Plus size={12} /> New monitor</button>
          <button type="button" onClick={runDue} disabled={busy === "due"} className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.05] px-2.5 py-1.5 text-[11.5px] font-medium text-[#dce5fa] hover:bg-white/[0.09] disabled:opacity-50">
            {busy === "due" ? <Loader2 size={11} className="animate-spin" /> : <Clock size={11} />} Run due now
          </button>
        </div>
      </div>

      {note && <p className="rounded-lg border border-[#40d694]/25 bg-[#40d694]/[0.07] px-2.5 py-2 text-[11px] leading-relaxed text-[#c9f29c]">{note}</p>}
      {error && <p className="rounded-lg border border-[#f6607c]/30 bg-[#f6607c]/10 px-2.5 py-2 text-[11px] leading-relaxed text-[#ffb3c9]">{error}</p>}

      {/* Create / edit form */}
      {formOpen && (
        <section className="rounded-xl border border-[#8ea9ff]/25 bg-[#8ea9ff]/[0.04] p-3">
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#c7d4ff]">{editingId ? "Edit monitor" : "New monitor"}</h3>
          <div className="space-y-2">
            <label className="block text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Monitor type
              <select value={kind} onChange={(e) => { const k = e.target.value; setKind(k); if (!["price", "volatility", "technical", "news"].includes(k)) setSymbol(""); else if (!symbol) setSymbol(allSymbols[0] || "NVDA"); if (k === "strategy_condition" && !strategyId && strategies[0]) setStrategyId(String(strategies[0].id)); }} className="mt-1 w-full rounded-lg border border-white/12 bg-[#111626] px-2 py-1.5 text-[12px] text-[#eef3ff] focus:border-[#8ea9ff]/50 focus:outline-none">
                {(kinds.length ? kinds : [{ id: kind, name: kind, detail: "" } as MonitorKind]).map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
              </select>
            </label>
            {activeKind?.detail && <p className="text-[10.5px] leading-snug text-[#8a98b5]">{activeKind.detail}</p>}
            <label className="block text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Name (optional)
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={140} placeholder={activeKind?.name || "Monitor name"} className="mt-1 w-full rounded-lg border border-white/12 bg-black/30 px-2.5 py-1.5 text-[12px] text-[#eef3ff] placeholder:text-[#65728f] focus:border-[#8ea9ff]/50 focus:outline-none" />
            </label>

            {needsSymbol && (
              <label className="block text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Instrument
                <select value={symbol} onChange={(e) => setSymbol(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-[#111626] px-2 py-1.5 text-[12px] text-[#eef3ff] focus:border-[#8ea9ff]/50 focus:outline-none">
                  <option value="">Select symbol…</option>
                  {symbolGroups.map((g) => (
                    <optgroup key={g.group} label={g.group}>{g.symbols.map((s) => <option key={s.symbol} value={s.symbol}>{s.symbol} · {s.name}</option>)}</optgroup>
                  ))}
                </select>
              </label>
            )}
            {kind === "price" && (
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Direction
                  <select value={direction} onChange={(e) => setDirection(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-[#111626] px-2 py-1.5 text-[12px] text-[#eef3ff]"><option value="above">Crosses above</option><option value="below">Crosses below</option></select>
                </label>
                <label className="text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Price level
                  <input type="number" step="any" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="e.g. 150" className="mt-1 w-full rounded-lg border border-white/12 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-[#eef3ff] placeholder:text-[#65728f]" />
                </label>
              </div>
            )}
            {kind === "volatility" && (
              <label className="block text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">ATR(14) % of price above
                <input type="number" step="0.1" min={0.05} max={50} value={atr} onChange={(e) => setAtr(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-black/30 px-2.5 py-1.5 font-mono text-[12px] text-[#eef3ff]" />
              </label>
            )}
            {kind === "technical" && (
              <label className="block text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Condition on the latest closed bar
                <select value={condition} onChange={(e) => setCondition(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-[#111626] px-2 py-1.5 text-[12px] text-[#eef3ff]">
                  {TECH_CONDITIONS.map((c) => <option key={c} value={c}>{c.replace(/_/g, " ")}</option>)}
                </select>
              </label>
            )}
            {kind === "news" && (
              <label className="block text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Keyword filter (optional)
                <input value={keyword} onChange={(e) => setKeyword(e.target.value)} maxLength={80} placeholder="e.g. earnings, AI, tariffs" className="mt-1 w-full rounded-lg border border-white/12 bg-black/30 px-2.5 py-1.5 text-[12px] text-[#eef3ff] placeholder:text-[#65728f]" />
              </label>
            )}
            {kind === "watchlist_move" && (
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Watchlist
                  <select value={watchlistId} onChange={(e) => setWatchlistId(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-[#111626] px-2 py-1.5 text-[12px] text-[#eef3ff]">
                    <option value="">All watchlists</option>
                    {watchlists.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                  </select>
                </label>
                <label className="text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Move threshold %
                  <input type="number" step="0.1" min={0.1} max={50} value={threshold} onChange={(e) => setThreshold(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-[#eef3ff]" />
                </label>
              </div>
            )}
            {kind === "event" && (
              <div className="grid grid-cols-3 gap-2">
                <label className="text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Country (opt.)
                  <input value={country} onChange={(e) => setCountry(e.target.value)} placeholder="US" className="mt-1 w-full rounded-lg border border-white/12 bg-black/30 px-2 py-1.5 text-[12px] text-[#eef3ff]" />
                </label>
                <label className="text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Days ahead
                  <input type="number" min={1} max={14} value={daysAhead} onChange={(e) => setDaysAhead(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-[#eef3ff]" />
                </label>
                <label className="text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Importance
                  <select value={minImportance} onChange={(e) => setMinImportance(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-[#111626] px-2 py-1.5 text-[12px] text-[#eef3ff]"><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select>
                </label>
              </div>
            )}
            {kind === "portfolio_risk" && (
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Max position %
                  <input type="number" min={1} max={100} value={maxPosition} onChange={(e) => setMaxPosition(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-[#eef3ff]" />
                </label>
                <label className="text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Max unrealised loss %
                  <input type="number" min={0.1} max={100} step="0.1" value={maxLoss} onChange={(e) => setMaxLoss(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-[#eef3ff]" />
                </label>
              </div>
            )}
            {kind === "strategy_condition" && (
              <label className="block text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Saved strategy
                <select value={strategyId} onChange={(e) => setStrategyId(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-[#111626] px-2 py-1.5 text-[12px] text-[#eef3ff]">
                  <option value="">{strategies.length ? "Select a strategy…" : "No saved strategies yet"}</option>
                  {strategies.map((s) => <option key={s.id} value={s.id}>{s.name} (#{s.id})</option>)}
                </select>
              </label>
            )}

            <div className="grid grid-cols-3 gap-2 border-t border-white/8 pt-2">
              <label className="text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Frequency (s)
                <input type="number" min={60} max={86400} value={frequency} onChange={(e) => setFrequency(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-[#eef3ff]" />
              </label>
              <label className="text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Cooldown (s)
                <input type="number" min={0} max={86400} value={cooldown} onChange={(e) => setCooldown(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-[#eef3ff]" />
              </label>
              <label className="text-[10px] font-medium uppercase tracking-[0.1em] text-[#8391ae]">Max runs / day
                <input type="number" min={1} max={288} value={maxRuns} onChange={(e) => setMaxRuns(e.target.value)} className="mt-1 w-full rounded-lg border border-white/12 bg-black/30 px-2 py-1.5 font-mono text-[12px] text-[#eef3ff]" />
              </label>
            </div>
            <label className="flex items-center gap-2 text-[11.5px] text-[#c5d0e8]">
              <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} className="accent-[#8ea9ff]" /> Send an in-app notification when this monitor triggers
            </label>
            <div className="flex items-center gap-2 pt-1">
              <button type="button" onClick={save} disabled={busy === "save"} className="inline-flex items-center gap-1.5 rounded-lg bg-[#8ea9ff] px-3 py-1.5 text-[11.5px] font-semibold text-[#05060c] hover:bg-[#a8bcff] disabled:opacity-50">{busy === "save" ? <Loader2 size={12} className="animate-spin" /> : null}{editingId ? "Save monitor" : "Create monitor"}</button>
              <button type="button" onClick={() => { setFormOpen(false); setEditingId(null); }} className="rounded-lg border border-white/12 px-3 py-1.5 text-[11.5px] font-medium text-[#a9b6d2] hover:bg-white/[0.06]">Cancel</button>
            </div>
          </div>
        </section>
      )}

      {loading && !monitors.length && <p className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-[12px] text-[#93a1bf]"><Loader2 size={13} className="animate-spin" /> Loading monitors…</p>}
      {!loading && !monitors.length && !formOpen && (
        <div className="rounded-xl border border-dashed border-white/12 bg-black/20 p-4 text-center">
          <p className="text-[12px] font-medium text-[#dce5fa]">No monitors yet</p>
          <p className="mx-auto mt-1 max-w-[300px] text-[11px] leading-relaxed text-[#8a98b5]">Create a price alert, watchlist move, volatility, technical, news, event-risk, portfolio-risk or strategy-condition monitor. Each evaluation uses real data and respects its cooldown and daily limit.</p>
        </div>
      )}

      {monitors.map((m) => {
        const res = lastResultText(m);
        const open = expanded === m.id;
        return (
          <article key={m.id} className={`rounded-xl border p-3 ${m.enabled ? "border-white/10 bg-white/[0.03]" : "border-white/6 bg-white/[0.015] opacity-80"}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-[12.5px] font-semibold text-[#eef3ff]">{m.name}</p>
                <p className="mt-0.5 text-[10px] text-[#7c8aa8]">
                  {m.kind_name} · agent <span className="font-mono">{m.agent_id}</span>
                  {m.scope?.symbol ? ` · ${m.scope.symbol}` : ""}{m.scope?.strategy_id ? ` · strategy #${m.scope.strategy_id}` : ""}
                </p>
              </div>
              <button type="button" role="switch" aria-checked={m.enabled} aria-label={`${m.name}: ${m.enabled ? "enabled" : "disabled"}`} disabled={busy === `toggle-${m.id}`} onClick={() => toggleEnabled(m)} className={`relative h-[20px] w-[36px] shrink-0 rounded-full border transition-colors disabled:opacity-50 ${m.enabled ? "border-[#8ea9ff]/60 bg-[#8ea9ff]/35" : "border-white/15 bg-white/[0.06]"}`}>
                <span className={`absolute top-[2px] h-[14px] w-[14px] rounded-full transition-all ${m.enabled ? "left-[18px] bg-[#8ea9ff]" : "left-[2px] bg-[#8c9ab8]"}`} />
              </button>
            </div>

            <div className="mt-2 rounded-lg border border-white/6 bg-black/25 px-2.5 py-1.5">
              <p className="text-[11px] leading-snug text-[#c7d2eb]">{res.text}</p>
              <p className="mt-0.5 text-[9.5px] text-[#7c8aa8]">
                {m.last_run_at ? `Last checked ${new Date(m.last_run_at).toLocaleString()}` : "Not evaluated yet"} · {m.run_count} checks · {m.trigger_count} triggers
                {(m.last_result as any)?.has_demo ? " · includes demo data" : ""}
              </p>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <button type="button" onClick={() => runNow(m)} disabled={busy === `run-${m.id}`} className="inline-flex items-center gap-1 rounded-lg border border-[#8ea9ff]/35 bg-[#8ea9ff]/10 px-2 py-1 text-[10.5px] font-semibold text-[#c7d4ff] hover:bg-[#8ea9ff]/20 disabled:opacity-50">
                {busy === `run-${m.id}` ? <Loader2 size={10} className="animate-spin" /> : <Play size={10} />} Run now
              </button>
              <button type="button" onClick={() => openEdit(m)} className="rounded-lg border border-white/12 px-2 py-1 text-[10.5px] font-medium text-[#c5d0e8] hover:bg-white/[0.06]">Edit</button>
              <button type="button" onClick={() => toggleNotify(m)} disabled={busy === `notify-${m.id}`} aria-pressed={m.notify} title={m.notify ? "Notifications on" : "Notifications off"} className="inline-flex items-center gap-1 rounded-lg border border-white/12 px-2 py-1 text-[10.5px] font-medium text-[#c5d0e8] hover:bg-white/[0.06]">
                {m.notify ? <Bell size={10} /> : <BellOff size={10} />} {m.notify ? "Notify on" : "Notify off"}
              </button>
              <button type="button" onClick={() => setExpanded(open ? null : m.id)} aria-expanded={open} className="inline-flex items-center gap-1 rounded-lg border border-white/12 px-2 py-1 text-[10.5px] font-medium text-[#c5d0e8] hover:bg-white/[0.06]"><ChevronDown size={11} className={open ? "rotate-180 transition-transform" : "transition-transform"} /> Details</button>
              <button type="button" onClick={() => remove(m)} disabled={busy === `del-${m.id}`} aria-label={`Delete monitor ${m.name}`} className="ml-auto rounded-lg border border-white/10 p-1.5 text-[#8a98b5] hover:border-[#f6607c]/40 hover:text-[#ff9dbb] disabled:opacity-50"><Trash2 size={11} /></button>
            </div>

            {open && (
              <div className="mt-2 space-y-1 border-t border-white/8 pt-2 text-[10.5px] leading-relaxed text-[#93a1bf]">
                <p>Schedule: every {m.frequency_seconds}s · cooldown {m.cooldown_seconds}s · max {m.max_runs_per_day} runs/day</p>
                <p>Scope: <span className="font-mono text-[#c5d0e8]">{JSON.stringify(m.scope || {})}</span></p>
                <p>Condition: <span className="font-mono text-[#c5d0e8]">{JSON.stringify(m.config || {})}</span></p>
                {m.last_triggered_at && <p>Last triggered: {new Date(m.last_triggered_at).toLocaleString()}</p>}
                {Array.isArray(m.last_result?.findings) && m.last_result!.findings!.length > 0 && (
                  <ul className="list-disc space-y-0.5 pl-4 text-[#c7d2eb]">{m.last_result!.findings!.slice(0, 5).map((f, i) => <li key={i}>{f}</li>)}</ul>
                )}
                {m.last_result?.run_key && (
                  <Link href={`/intelligence?run=${encodeURIComponent(m.last_result.run_key)}`} className="inline-flex items-center gap-1 font-medium text-[#8ea9ff] hover:underline">Open monitor run {m.last_result.run_key} →</Link>
                )}
              </div>
            )}
          </article>
        );
      })}

      <p className="rounded-lg border border-white/8 bg-black/20 px-2.5 py-2 text-[10.5px] leading-snug text-[#7c8aa8]">
        Resource limits: minimum interval 60 s, maximum 86,400 s, at most 288 runs per day per monitor, cooldown between triggers. The background worker checks due monitors about every 45 s. Monitors never place orders or change permissions.
      </p>
    </div>
  );
}
