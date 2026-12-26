"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, FlaskConical, History, Plus, RotateCcw, Save, ShieldAlert, Trash2, X } from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useToast } from "@/lib/toast";
import { cn, fmtDate, uid } from "@/lib/format";
import { Badge, Card, EmptyState, ErrorState, LoadingBlock, PageHeader, SectionHeading, Segmented, Spinner, Toggle } from "@/components/ui";
import { ConfirmButton, Field, InlineError, Notice, STRATEGY_INDICATORS, STRATEGY_OPS, type IndicatorMeta } from "@/components/trading/shared";
import type { Strategy, StrategyTemplate } from "@/lib/types";

/* ── builder state model ────────────────────────────────────────────── */
interface OperandState {
  kind: "indicator" | "value";
  indicator: string;
  params: Record<string, string>;
  value: string;
}

interface ConditionState {
  id: string;
  left: OperandState;
  op: string;
  right: OperandState;
}

interface RuleState {
  mode: "all" | "any";
  conditions: ConditionState[];
}

interface RiskState {
  stop_loss_pct: string;
  take_profit_pct: string;
  position_pct: string;
  max_holding_bars: string;
}

function indicatorMeta(name: string): IndicatorMeta {
  return STRATEGY_INDICATORS.find((i) => i.name === name) || STRATEGY_INDICATORS[0];
}

function indicatorOperand(name: string, existing?: Record<string, string>): OperandState {
  const meta = indicatorMeta(name);
  const params: Record<string, string> = {};
  for (const p of meta.params) params[p.key] = existing?.[p.key] ?? String(p.def);
  return { kind: "indicator", indicator: meta.name, params, value: "" };
}

function makeCondition(left: OperandState, op: string, right: OperandState): ConditionState {
  return { id: uid("cond"), left, op, right };
}

function newCondition(): ConditionState {
  return makeCondition(indicatorOperand("close"), ">", indicatorOperand("sma"));
}

function defaultRules(): { entry: RuleState; exit: RuleState } {
  return {
    entry: { mode: "all", conditions: [makeCondition(indicatorOperand("close"), "cross_above", indicatorOperand("sma", { period: "50" }))] },
    exit: { mode: "all", conditions: [makeCondition(indicatorOperand("close"), "cross_below", indicatorOperand("sma", { period: "50" }))] },
  };
}

function operandFromDef(raw: any): OperandState {
  if (raw && typeof raw === "object" && "value" in raw) {
    return { kind: "value", indicator: "close", params: {}, value: raw.value !== undefined && raw.value !== null ? String(raw.value) : "" };
  }
  const rawName = raw && typeof raw === "object" && typeof raw.indicator === "string" ? raw.indicator : "close";
  const meta = indicatorMeta(rawName);
  const existing: Record<string, string> = {};
  if (raw && typeof raw === "object" && raw.params && typeof raw.params === "object") {
    for (const [key, val] of Object.entries(raw.params)) existing[key] = String(val);
  }
  return indicatorOperand(meta.name, existing);
}

/** Convert a backend rule (possibly with nested groups) into a flat builder state. */
function ruleToState(rule: any): { state: RuleState; flattened: boolean } {
  let flattened = false;
  const conditions: ConditionState[] = [];
  const mode: "all" | "any" = rule && typeof rule === "object" && "any" in rule ? "any" : "all";
  const rootItems: any[] = rule && typeof rule === "object" && Array.isArray(rule[mode]) ? rule[mode] : [];

  const walk = (items: any[]) => {
    for (const item of items) {
      if (item && typeof item === "object" && ("all" in item || "any" in item)) {
        flattened = true;
        const subKey = "any" in item ? "any" : "all";
        walk(Array.isArray(item[subKey]) ? item[subKey] : []);
      } else if (item && typeof item === "object" && item.left && item.right && item.op) {
        conditions.push({
          id: uid("cond"),
          left: operandFromDef(item.left),
          op: STRATEGY_OPS.some((o) => o.value === item.op) ? item.op : ">",
          right: operandFromDef(item.right),
        });
      }
    }
  };
  walk(rootItems);
  if (conditions.length === 0) conditions.push(newCondition());
  return { state: { mode, conditions }, flattened };
}

function numberOrNull(raw: string): number | null {
  if (raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function operandToDef(op: OperandState): Record<string, any> {
  if (op.kind === "value") return { value: numberOrNull(op.value) };
  const meta = indicatorMeta(op.indicator);
  if (meta.params.length === 0) return { indicator: meta.name };
  const params: Record<string, number | null> = {};
  for (const p of meta.params) {
    const n = numberOrNull(op.params[p.key] ?? "");
    params[p.key] = n === null ? null : p.type === "int" ? Math.round(n) : n;
  }
  return { indicator: meta.name, params };
}

function ruleToDef(rule: RuleState): Record<string, any> {
  return { [rule.mode]: rule.conditions.map((c) => ({ left: operandToDef(c.left), op: c.op, right: operandToDef(c.right) })) };
}

function riskSummary(def: Record<string, any> | undefined): string {
  const r = def && typeof def === "object" && def.risk && typeof def.risk === "object" ? def.risk : {};
  const parts = [
    Number(r.stop_loss_pct) > 0 ? `stop ${r.stop_loss_pct}%` : "no stop",
    Number(r.take_profit_pct) > 0 ? `target ${r.take_profit_pct}%` : "no target",
    `size ${r.position_pct ?? 100}%`,
    Number(r.max_holding_bars) > 0 ? `max ${r.max_holding_bars} bars` : "no time stop",
  ];
  return `${parts.join(" · ")}${def?.allow_short ? " · long & short" : " · long only"}`;
}

interface ValidateResponse {
  valid: boolean;
  errors: string[];
  normalized: Record<string, any> | null;
}

/* ── rule editor components ─────────────────────────────────────────── */
function OperandEditor({ value, onChange, label }: { value: OperandState; onChange: (next: OperandState) => void; label: string }) {
  const meta = indicatorMeta(value.indicator);
  const setKind = (kind: "indicator" | "value") => {
    if (kind === value.kind) return;
    if (kind === "value") {
      onChange({ kind: "value", indicator: value.indicator, params: value.params, value: value.value || "30" });
    } else {
      onChange(indicatorOperand(value.indicator, value.params));
    }
  };
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 rounded-lg border border-line/80 bg-surface-2/40 p-1.5" role="group" aria-label={label}>
      <select aria-label={`${label} type`} className="select w-auto py-1.5 text-[12px]" value={value.kind} onChange={(e) => setKind(e.target.value as "indicator" | "value")}>
        <option value="indicator">Indicator</option>
        <option value="value">Number</option>
      </select>
      {value.kind === "indicator" ? (
        <>
          <select aria-label={`${label} indicator`} className="select w-auto max-w-[210px] py-1.5 text-[12px]" value={meta.name} onChange={(e) => onChange(indicatorOperand(e.target.value, value.params))}>
            {STRATEGY_INDICATORS.map((i) => (
              <option key={i.name} value={i.name}>
                {i.label}
              </option>
            ))}
          </select>
          {meta.params.map((p) => (
            <label key={p.key} className="flex items-center gap-1 text-[11px] text-muted">
              <span>{p.label}</span>
              <input
                aria-label={`${meta.label} ${p.label}`}
                type="number"
                inputMode="decimal"
                className="input w-[70px] px-2 py-1.5 text-[12px]"
                value={value.params[p.key] ?? ""}
                min={p.min}
                max={p.max}
                step={p.step}
                placeholder={String(p.def)}
                onChange={(e) => onChange({ ...value, params: { ...value.params, [p.key]: e.target.value } })}
              />
            </label>
          ))}
        </>
      ) : (
        <input
          aria-label={`${label} number`}
          type="number"
          inputMode="decimal"
          step="any"
          className="input w-28 px-2 py-1.5 text-[12px]"
          value={value.value}
          placeholder="0"
          onChange={(e) => onChange({ ...value, value: e.target.value })}
        />
      )}
    </div>
  );
}

function RuleEditor({ title, subtitle, state, onChange, tone }: { title: string; subtitle: string; state: RuleState; onChange: (next: RuleState) => void; tone: "entry" | "exit" }) {
  const update = (patch: Partial<RuleState>) => onChange({ ...state, ...patch });
  const updateCond = (id: string, patch: Partial<ConditionState>) => update({ conditions: state.conditions.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  const removeCond = (id: string) => update({ conditions: state.conditions.filter((c) => c.id !== id) });
  return (
    <section className="rounded-xl border border-line bg-surface/70 p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span className={cn("mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg border text-[11px] font-semibold", tone === "entry" ? "border-up/35 bg-up/10 text-up" : "border-warn/35 bg-warn/10 text-warn")}>
            {tone === "entry" ? "IN" : "OUT"}
          </span>
          <div>
            <h3 className="font-display text-[1.1rem] leading-tight text-ink">{title}</h3>
            <p className="mt-0.5 text-[12px] leading-snug text-muted">{subtitle}</p>
          </div>
        </div>
        <Segmented
          size="sm"
          value={state.mode}
          onChange={(mode) => update({ mode })}
          options={[
            { value: "all", label: "Match all" },
            { value: "any", label: "Match any" },
          ]}
        />
      </div>

      <div className="space-y-2">
        {state.conditions.map((c) => (
          <div key={c.id} className="flex flex-col gap-2 xl:flex-row xl:items-start">
            <OperandEditor value={c.left} onChange={(left) => updateCond(c.id, { left })} label="Left operand" />
            <select aria-label="Comparison operator" className="select w-full py-2 text-[12.5px] xl:w-[172px]" value={c.op} onChange={(e) => updateCond(c.id, { op: e.target.value })}>
              {STRATEGY_OPS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <OperandEditor value={c.right} onChange={(right) => updateCond(c.id, { right })} label="Right operand" />
            <button type="button" className="btn-ghost shrink-0 self-end rounded-lg p-2 xl:self-center" onClick={() => removeCond(c.id)} aria-label="Remove condition" title="Remove condition" disabled={state.conditions.length <= 1}>
              <X size={15} />
            </button>
          </div>
        ))}
        {state.conditions.length === 0 && <p className="rounded-lg border border-dashed border-line px-3 py-3 text-[12px] text-muted">No conditions yet. Add at least one condition.</p>}
      </div>

      <button type="button" className="btn btn-sm mt-3" onClick={() => update({ conditions: [...state.conditions, newCondition()] })}>
        <Plus size={13} /> Add condition
      </button>
    </section>
  );
}

/* ── page ───────────────────────────────────────────────────────────── */
export default function StrategyLabPage() {
  const toast = useToast();
  const [reload, setReload] = useState(0);
  const listState = useApi<{ strategies: Strategy[] }>("/api/strategies", [reload]);
  const templateState = useApi<{ templates: StrategyTemplate[] }>("/api/strategies/templates");

  const initial = defaultRules();
  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [entry, setEntry] = useState<RuleState>(initial.entry);
  const [exit, setExit] = useState<RuleState>(initial.exit);
  const [risk, setRisk] = useState<RiskState>({ stop_loss_pct: "5", take_profit_pct: "0", position_pct: "100", max_holding_bars: "0" });
  const [allowShort, setAllowShort] = useState(false);
  const [versions, setVersions] = useState<NonNullable<Strategy["versions"]>>([]);
  const [flattened, setFlattened] = useState(false);
  const [validation, setValidation] = useState<ValidateResponse | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [validating, setValidating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadingId, setLoadingId] = useState<number | null>(null);
  const builderRef = useRef<HTMLDivElement | null>(null);

  const strategies = listState.data?.strategies || [];
  const templates = templateState.data?.templates || [];

  const definition = useMemo<Record<string, any>>(
    () => ({
      ...(name.trim() ? { name: name.trim() } : {}),
      entry: ruleToDef(entry),
      exit: ruleToDef(exit),
      risk: {
        stop_loss_pct: numberOrNull(risk.stop_loss_pct),
        take_profit_pct: numberOrNull(risk.take_profit_pct),
        position_pct: numberOrNull(risk.position_pct),
        max_holding_bars: numberOrNull(risk.max_holding_bars),
      },
      allow_short: allowShort,
    }),
    [name, entry, exit, risk, allowShort],
  );

  const scrollToBuilder = () => {
    window.setTimeout(() => builderRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 30);
  };

  const clearValidation = () => {
    setValidation(null);
    setFormError(null);
  };

  const applyDefinition = (def: any, meta?: { name?: string; description?: string }) => {
    const d = def && typeof def === "object" ? def : {};
    const entryParsed = ruleToState(d.entry);
    const exitParsed = ruleToState(d.exit);
    setEntry(entryParsed.state);
    setExit(exitParsed.state);
    const r = d.risk && typeof d.risk === "object" ? d.risk : {};
    setRisk({
      stop_loss_pct: String(r.stop_loss_pct ?? 5),
      take_profit_pct: String(r.take_profit_pct ?? 0),
      position_pct: String(r.position_pct ?? 100),
      max_holding_bars: String(r.max_holding_bars ?? 0),
    });
    setAllowShort(Boolean(d.allow_short));
    setFlattened(entryParsed.flattened || exitParsed.flattened);
    if (meta?.name !== undefined) setName(meta.name);
    if (meta?.description !== undefined) setDescription(meta.description);
  };

  const resetForm = () => {
    const d = defaultRules();
    setEditingId(null);
    setName("");
    setDescription("");
    setEntry(d.entry);
    setExit(d.exit);
    setRisk({ stop_loss_pct: "5", take_profit_pct: "0", position_pct: "100", max_holding_bars: "0" });
    setAllowShort(false);
    setVersions([]);
    setFlattened(false);
    setValidation(null);
    setFormError(null);
  };

  const useTemplate = (tpl: StrategyTemplate) => {
    clearValidation();
    setEditingId(null);
    setVersions([]);
    applyDefinition(tpl.definition, { name: tpl.definition?.name || tpl.name, description: tpl.description || "" });
    toast.info(`Template “${tpl.name}” loaded into the builder. Adjust it, then save as your own strategy.`);
    scrollToBuilder();
  };

  const editStrategy = async (s: Strategy) => {
    clearValidation();
    setLoadingId(s.id);
    try {
      const detail = await api<Strategy>(`/api/strategies/${s.id}`);
      setEditingId(detail.id);
      applyDefinition(detail.definition, { name: detail.name, description: detail.description || "" });
      setVersions(detail.versions || []);
      scrollToBuilder();
    } catch (err: any) {
      toast.error(err?.message || "Could not load the strategy.");
    } finally {
      setLoadingId(null);
    }
  };

  const loadVersion = (version: number, def: Record<string, any>) => {
    clearValidation();
    applyDefinition(def, { name, description });
    toast.info(`Version ${version} loaded into the editor. Save to create a new version.`);
  };

  const validate = async () => {
    setFormError(null);
    setValidating(true);
    try {
      const res = await api<ValidateResponse>("/api/strategies/validate", { method: "POST", body: { definition } });
      setValidation(res);
    } catch (err: any) {
      setFormError(err?.message || "Validation request failed.");
    } finally {
      setValidating(false);
    }
  };

  const save = async () => {
    setFormError(null);
    const cleanName = name.trim();
    if (!cleanName) {
      setFormError("Give the strategy a name before saving.");
      return;
    }
    if (cleanName.length > 140) {
      setFormError("Strategy name must be 140 characters or fewer.");
      return;
    }
    setSaving(true);
    try {
      const wasEditing = editingId !== null;
      const body = { name: cleanName, description: description.trim(), definition };
      const saved = wasEditing
        ? await api<Strategy>(`/api/strategies/${editingId}`, { method: "PUT", body })
        : await api<Strategy>("/api/strategies", { method: "POST", body });
      setEditingId(saved.id);
      applyDefinition(saved.definition, { name: saved.name, description: saved.description || "" });
      setValidation({ valid: true, errors: [], normalized: saved.definition });
      setFormError(null);
      setReload((r) => r + 1);
      try {
        const detail = await api<Strategy>(`/api/strategies/${saved.id}`);
        setVersions(detail.versions || []);
      } catch {
        setVersions([]);
      }
      toast.success(wasEditing ? `“${saved.name}” saved as version ${saved.version}.` : `Strategy “${saved.name}” created.`);
    } catch (err: any) {
      setFormError(err?.message || "Could not save the strategy.");
      setValidation({ valid: false, errors: [err?.message || "Save failed."], normalized: null });
    } finally {
      setSaving(false);
    }
  };

  const deleteStrategy = async (s: Strategy) => {
    try {
      await api(`/api/strategies/${s.id}`, { method: "DELETE" });
      if (editingId === s.id) resetForm();
      setReload((r) => r + 1);
      toast.success(`Strategy “${s.name}” deleted.`);
    } catch (err: any) {
      toast.error(err?.message || "Could not delete the strategy.");
    }
  };

  return (
    <div>
      <PageHeader
        kicker="Strategy Lab"
        title="Rules you can inspect."
        description="Build a strategy from validated, declarative conditions — no code is executed. Test it in the backtest engine with explicit fees, slippage and risk settings. Strategies are for research and simulation only, not investment advice."
        actions={
          <>
            <button type="button" className="btn" onClick={() => { resetForm(); scrollToBuilder(); }}>
              <Plus size={14} /> New strategy
            </button>
            <Link href="/backtest" className="btn btn-primary">
              <FlaskConical size={14} /> Open backtest lab
            </Link>
          </>
        }
      />

      <Notice tone="info" className="mb-6">
        Every condition is checked against the Avel Trading Pannel rule schema on the server before it can be saved or backtested. Allowed indicators: {STRATEGY_INDICATORS.length}, allowed operators: {STRATEGY_OPS.length}. Short selling is off unless you enable it. Nothing here predicts future returns.
      </Notice>

      {/* Templates */}
      <section className="mb-8">
        <SectionHeading kicker="Templates" title="Start from a proven structure" description="Load a template into the builder, change the parameters or the rules, then save it as your own strategy." />
        {templateState.loading && !templateState.data ? (
          <LoadingBlock label="Loading templates" />
        ) : templateState.error ? (
          <ErrorState message={templateState.error} onRetry={templateState.refetch} />
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {templates.map((tpl) => (
              <Card key={tpl.key} className="flex flex-col p-4">
                <div className="mb-1.5 flex items-start justify-between gap-2">
                  <h3 className="font-display text-[1.05rem] leading-snug text-ink">{tpl.name}</h3>
                  <Badge tone="accent" className="shrink-0">{tpl.key}</Badge>
                </div>
                <p className="mb-3 flex-1 text-[12.5px] leading-relaxed text-muted">{tpl.description}</p>
                <p className="mb-3 text-[11px] leading-snug text-muted/90">{riskSummary(tpl.definition)}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => useTemplate(tpl)}>
                    Use template
                  </button>
                  <Link href={`/backtest?template=${encodeURIComponent(tpl.key)}`} className="btn btn-sm">
                    Backtest <ArrowRight size={12} />
                  </Link>
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_330px]">
        {/* Builder */}
        <div ref={builderRef} className="min-w-0 scroll-mt-20">
          <Card className="p-5">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="kicker mb-1">{editingId ? `Editing strategy #${editingId}` : "New strategy"}</p>
                <h2 className="font-display text-[1.5rem] leading-tight text-ink">{editingId ? name || "Untitled strategy" : "Strategy builder"}</h2>
              </div>
              {editingId !== null && (
                <button type="button" className="btn btn-sm" onClick={resetForm}>
                  <RotateCcw size={13} /> Start a new one
                </button>
              )}
            </div>

            {flattened && (
              <Notice tone="warn" className="mb-4" title="Nested rule groups were flattened">
                This definition contained nested rule groups. The builder edits one flat group (match all / match any), so the nested structure was flattened for editing. Check the conditions before you save — saving will create a new version with the flat rules.
              </Notice>
            )}

            <div className="mb-4 grid gap-3 md:grid-cols-2">
              <Field label="Strategy name" htmlFor="strategy-name">
                <input id="strategy-name" className="input" value={name} onChange={(e) => { setName(e.target.value); clearValidation(); }} placeholder="e.g. 50-day trend with RSI filter" maxLength={140} />
              </Field>
              <Field label="Description (optional)" htmlFor="strategy-description">
                <input id="strategy-description" className="input" value={description} onChange={(e) => { setDescription(e.target.value); clearValidation(); }} placeholder="Thesis, market and timeframe this is designed for" maxLength={300} />
              </Field>
            </div>

            <div className="space-y-3">
              <RuleEditor tone="entry" title="Entry rule" subtitle="When all/any of these conditions are true at a bar close, the engine queues an entry at the next bar’s open." state={entry} onChange={(next) => { setEntry(next); clearValidation(); }} />
              <RuleEditor tone="exit" title="Exit rule" subtitle="When a position is open and all/any of these conditions are true, the engine queues an exit at the next bar’s open. Stops, targets and the time stop also close positions." state={exit} onChange={(next) => { setExit(next); clearValidation(); }} />
            </div>

            <section className="mt-4 rounded-xl border border-line bg-surface/70 p-4">
              <div className="mb-3">
                <h3 className="font-display text-[1.1rem] leading-tight text-ink">Risk settings</h3>
                <p className="mt-0.5 text-[12px] leading-snug text-muted">Applied per trade by the backtest engine. Use 0 to disable a stop, target or time stop.</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <Field label="Stop-loss (%)" htmlFor="risk-stop" hint="Below entry for longs; 0 disables. Must be under 99.">
                  <input id="risk-stop" type="number" inputMode="decimal" min={0} max={99} step="0.5" className="input num" value={risk.stop_loss_pct} onChange={(e) => { setRisk({ ...risk, stop_loss_pct: e.target.value }); clearValidation(); }} />
                </Field>
                <Field label="Take-profit (%)" htmlFor="risk-target" hint="Above entry for longs; 0 disables.">
                  <input id="risk-target" type="number" inputMode="decimal" min={0} step="0.5" className="input num" value={risk.take_profit_pct} onChange={(e) => { setRisk({ ...risk, take_profit_pct: e.target.value }); clearValidation(); }} />
                </Field>
                <Field label="Position size (% of equity)" htmlFor="risk-size" hint="Between 1 and 100. One position at a time.">
                  <input id="risk-size" type="number" inputMode="decimal" min={1} max={100} step="1" className="input num" value={risk.position_pct} onChange={(e) => { setRisk({ ...risk, position_pct: e.target.value }); clearValidation(); }} />
                </Field>
                <Field label="Max holding (bars)" htmlFor="risk-hold" hint="Integer 0–5000. 0 means no time stop.">
                  <input id="risk-hold" type="number" inputMode="numeric" min={0} max={5000} step="1" className="input num" value={risk.max_holding_bars} onChange={(e) => { setRisk({ ...risk, max_holding_bars: e.target.value }); clearValidation(); }} />
                </Field>
              </div>
              <div className="mt-4 rounded-lg border border-line/70 bg-surface-2/40 px-3 py-2.5">
                <Toggle checked={allowShort} onChange={(next) => { setAllowShort(next); clearValidation(); }} label="Allow short selling" hint="When enabled, the exit rule also opens short positions after a long exit signal. Shorts are riskier and losses can grow quickly." />
              </div>
            </section>

            {formError && <InlineError message={formError} className="mt-4" />}

            {validation && (
              <div className={cn("mt-4 rounded-xl border px-3.5 py-3 text-[12.5px] leading-relaxed", validation.valid ? "border-up/30 bg-up/[0.06]" : "border-down/30 bg-down/[0.06]")} role="status">
                {validation.valid ? (
                  <p className="flex items-start gap-2 text-ink">
                    <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-up" />
                    <span>The rule engine accepts this definition. Save it to reuse it in backtests.</span>
                  </p>
                ) : (
                  <div>
                    <p className="flex items-center gap-2 font-medium text-ink">
                      <ShieldAlert size={15} className="shrink-0 text-down" /> The rule engine rejected this definition
                    </p>
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-down">
                      {validation.errors.map((err, i) => (
                        <li key={i}>{err}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-line pt-4">
              <button type="button" className="btn" onClick={() => void validate()} disabled={validating || saving}>
                {validating ? <Spinner size={13} /> : <CheckCircle2 size={14} />} Validate definition
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={saving || validating}>
                {saving ? <Spinner size={13} /> : <Save size={14} />} {editingId ? "Save new version" : "Save strategy"}
              </button>
              <span className="ml-auto text-[11.5px] text-muted">Validation and storage happen on the server. No strategy code runs in your browser.</span>
            </div>
          </Card>
        </div>

        {/* Side column */}
        <aside className="min-w-0 space-y-4">
          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="font-display text-[1.15rem] leading-tight text-ink">Saved strategies</h3>
              <Badge tone="neutral">{strategies.length}</Badge>
            </div>
            {listState.loading && !listState.data ? (
              <LoadingBlock label="Loading" className="py-6" />
            ) : listState.error ? (
              <ErrorState message={listState.error} onRetry={listState.refetch} className="py-6" />
            ) : strategies.length === 0 ? (
              <EmptyState icon={<FlaskConical size={20} />} title="No saved strategies" message="Load a template or build one from scratch, then save it here." />
            ) : (
              <ul className="space-y-2">
                {strategies.map((s) => (
                  <li key={s.id} className={cn("rounded-xl border p-3 transition-colors", editingId === s.id ? "border-accent/45 bg-accent/[0.05]" : "border-line/80 bg-surface-2/30")}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-ink">{s.name}</p>
                        <p className="mt-0.5 text-[10.5px] text-muted">
                          v{s.version} · updated {fmtDate(s.updated_at || s.created_at)}
                        </p>
                      </div>
                      <Badge tone={s.definition?.allow_short ? "warn" : "neutral"} className="shrink-0">{s.definition?.allow_short ? "Long & short" : "Long only"}</Badge>
                    </div>
                    {s.description && <p className="mt-1.5 line-clamp-2 text-[11.5px] leading-snug text-muted">{s.description}</p>}
                    <p className="mt-1.5 text-[11px] leading-snug text-muted/90">{riskSummary(s.definition)}</p>
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      <button type="button" className="btn btn-sm" onClick={() => void editStrategy(s)} disabled={loadingId === s.id}>
                        {loadingId === s.id ? <Spinner size={12} /> : null} Edit
                      </button>
                      <Link href={`/backtest?strategy=${s.id}`} className="btn btn-sm">
                        Backtest
                      </Link>
                      <span className="ml-auto">
                        <ConfirmButton onConfirm={() => deleteStrategy(s)} confirmLabel="Delete strategy?" title="Delete this strategy and its version history">
                          <Trash2 size={13} /> Delete
                        </ConfirmButton>
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {editingId !== null && versions.length > 0 && (
            <Card className="p-4">
              <div className="mb-3 flex items-center gap-2">
                <History size={15} className="text-accent" />
                <h3 className="font-display text-[1.15rem] leading-tight text-ink">Version history</h3>
              </div>
              <ul className="space-y-1.5">
                {[...versions].sort((a, b) => b.version - a.version).map((v) => (
                  <li key={v.version} className="flex items-center justify-between gap-2 rounded-lg border border-line/70 bg-surface-2/30 px-2.5 py-2">
                    <span>
                      <span className="num block text-[12px] font-medium text-ink">v{v.version}</span>
                      <span className="block text-[10.5px] text-muted">{fmtDate(v.created_at, { withTime: true })}</span>
                    </span>
                    <button type="button" className="btn btn-sm" onClick={() => loadVersion(v.version, v.definition)}>
                      Load into editor
                    </button>
                  </li>
                ))}
              </ul>
              <p className="mt-2.5 text-[11px] leading-snug text-muted">Loading an older version does not change it. Saving creates a new version on top of the history.</p>
            </Card>
          )}

          <Card className="p-4">
            <h3 className="mb-2 font-display text-[1.15rem] leading-tight text-ink">How the engine reads a strategy</h3>
            <ul className="space-y-2 text-[12px] leading-relaxed text-muted">
              <li>• Signals are evaluated on the close of a bar and executed at the open of the next bar — no look-ahead.</li>
              <li>• Slippage is applied to every fill (buys fill above, sells below); fees are charged on entry and exit notional.</li>
              <li>• Stops and targets are checked intrabar with each bar’s high and low. If both sit inside one bar, the stop-loss is assumed to trigger first.</li>
              <li>• A gap through a stop fills at the bar’s open, not at the stop price. Any open position is liquidated at the last bar’s close.</li>
              <li>• Backtests are hypothetical. Past performance does not guarantee future results.</li>
            </ul>
            <Link href="/backtest" className="btn btn-sm mt-3 w-full">
              Test in the backtest lab <ArrowRight size={12} />
            </Link>
          </Card>
        </aside>
      </div>
    </div>
  );
}
