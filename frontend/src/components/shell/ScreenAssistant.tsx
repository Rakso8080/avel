"use client";

/**
 * Screen Intelligence — floating assistant.
 *
 * Reads the structured screen context published through `lib/screen.tsx`
 * (selected asset, timeframe, indicators, country, visualization …) and sends
 * it to POST /api/ai/assistant with the user's question. Every answer comes
 * from the real multi-agent orchestrator; nothing here is simulated. The
 * assistant is read-only: it never places orders or moves funds.
 *
 * External pages can open it with:
 *   window.dispatchEvent(new CustomEvent("avel:assistant", { detail: { prompt, auto } }))
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ArrowUp,
  ArrowUpRight,
  Eye,
  EyeOff,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/format";
import {
  contextChips,
  useScreenContext,
  type ScreenContextState,
} from "@/lib/screen";

/* ── Response shapes (backend/app/routers/ai.py + ai/orchestrator.py) ── */

type AgentFact = { label?: string; value?: string; is_demo?: boolean };
type AgentOut = {
  agent_id?: string;
  name?: string;
  headline?: string;
  stance?: string;
  facts?: AgentFact[];
};
type Report = {
  id?: number;
  title?: string;
  executive_summary?: string;
  summary?: string;
  engine?: string;
  created_at?: string | null;
  generated_at?: string | null;
  confidence?: { level?: string; score?: number };
  agents?: AgentOut[];
  key_risks?: string[];
  warnings?: string[];
  limitations?: string[];
  symbols?: string[];
};
type ContextChip = { key: string; label: string; value: string };
type AssistantResponse = {
  report: Report;
  context_used?: ContextChip[];
  context_summary?: string;
  screen_aware?: boolean;
  note?: string;
};
type Turn =
  | { id: string; role: "user"; text: string; at: number }
  | { id: string; role: "assistant"; query: string; response?: AssistantResponse; error?: string; at: number };

let turnSeq = 0;
const nextId = () => `turn-${Date.now()}-${(turnSeq += 1)}`;

function suggestionsFor(screen: ScreenContextState): string[] {
  const page = screen.page || "";
  let list: string[];
  if (screen.symbol) {
    list = [
      "What do you think about this?",
      "Explain what this chart is showing.",
      "What would invalidate the current setup?",
    ];
  } else if (screen.country) {
    list = [
      `What is happening in ${screen.country}'s economy?`,
      `What are the main risks for ${screen.country} right now?`,
      "How does this compare with the US?",
    ];
  } else if (page === "Markets portal" || page === "Market Lounge") {
    list = ["What changed today?", "What is happening in the global economy?", "Find unusual market activity."];
  } else if (page === "Portfolio" || page === "Risk dashboard") {
    list = ["What risks do I have in my portfolio?", "Explain my allocation."];
  } else if (page === "World Monitor") {
    list = ["What is happening in the global economy?", "Which country looks most at risk right now?", "What changed today?"];
  } else {
    list = ["What changed today?", "What is happening in the global economy?", "What should I investigate next?"];
  }
  return list.slice(0, 3);
}

function fmtClock(iso?: string | null, fallback?: number): string {
  const d = iso ? new Date(iso) : fallback ? new Date(fallback) : null;
  if (!d || Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function stanceDot(stance?: string): string {
  const s = (stance || "").toLowerCase();
  if (s.includes("bull") || s.includes("positive")) return "bg-up";
  if (s.includes("bear") || s.includes("negative")) return "bg-down";
  return "bg-warn";
}

function confidenceText(conf?: { level?: string; score?: number }): string | null {
  if (!conf) return null;
  const level = conf.level ? conf.level.charAt(0).toUpperCase() + conf.level.slice(1) : null;
  const score =
    typeof conf.score === "number"
      ? `${Math.round(conf.score <= 1 ? conf.score * 100 : conf.score)}/100`
      : null;
  if (level && score) return `${level} confidence · ${score}`;
  return level || score;
}

function includesDemo(report: Report): boolean {
  return Boolean(
    Array.isArray(report.agents) &&
      report.agents.some((a) => Array.isArray(a.facts) && a.facts.some((f) => f && f.is_demo)),
  );
}

function iconButton(extra?: string): string {
  return cn(
    "grid h-7 w-7 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2/70 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:opacity-40",
    extra,
  );
}

/* ── Reply card ─────────────────────────────────────────────────────── */

function ReplyCard({
  turn,
  onRetry,
  onClose,
}: {
  turn: Extract<Turn, { role: "assistant" }>;
  onRetry: (q: string) => void;
  onClose: () => void;
}) {
  const [expanded, setExpanded] = useState(false);

  if (turn.error) {
    return (
      <div className="rounded-2xl border border-down/35 bg-down/10 px-3.5 py-3">
        <p className="kicker text-down">Assistant could not answer</p>
        <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink">{turn.error}</p>
        <button
          type="button"
          onClick={() => onRetry(turn.query)}
          className="btn btn-sm mt-2.5"
        >
          <RotateCcw size={12} /> Try again
        </button>
      </div>
    );
  }

  const res = turn.response;
  const report = res?.report;
  if (!report) return null;
  const agents = (report.agents || []).filter((a) => a && a.headline).slice(0, 4);
  const lead = report.executive_summary || report.summary || "";
  const meta = confidenceText(report.confidence);
  const demo = includesDemo(report);
  const used = res?.context_used || [];
  const warnings = (report.warnings || []).slice(0, 2);
  const engine = report.engine === "llm" ? "Model-assisted synthesis" : "Rule-based synthesis";
  const when = fmtClock(report.created_at || report.generated_at, turn.at);

  return (
    <article className="rounded-2xl border border-line/70 bg-surface/75 p-3.5 shadow-soft">
      <div className="flex items-center justify-between gap-2">
        <p className="kicker flex items-center gap-1.5">
          <Sparkles size={11} className="text-accent" /> Screen brief
        </p>
        <span className="shrink-0 text-[10.5px] text-muted">{when}</span>
      </div>

      <h3 className="mt-1.5 font-display text-[17px] font-medium leading-snug tracking-[-0.01em] text-ink">
        {report.title || "Analysis ready"}
      </h3>

      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px] text-muted">
        <span>{engine}</span>
        {meta ? (<><span className="text-line">·</span><span>{meta}</span></>) : null}
        {demo ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-warn/40 bg-warn/10 px-1.5 py-px text-[10px] font-medium text-warn">
            Includes simulated demo data
          </span>
        ) : null}
      </div>

      {lead ? (
        <div className="mt-2.5">
          <p className={cn("text-[12.5px] leading-relaxed text-ink/90", !expanded && "line-clamp-4")}>{lead}</p>
          {lead.length > 240 ? (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="mt-1 text-[11px] font-medium text-accent hover:underline"
            >
              {expanded ? "Show less" : "Show more"}
            </button>
          ) : null}
        </div>
      ) : null}

      {agents.length > 0 ? (
        <ul className="mt-3 space-y-1.5 border-t border-line/60 pt-2.5">
          {agents.map((a, i) => (
            <li key={a.agent_id || i} className="flex items-start gap-2 text-[12px] leading-snug">
              <span className={cn("mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full", stanceDot(a.stance))} aria-hidden="true" />
              <span className="min-w-0">
                <span className="font-medium text-ink">{a.name || "Analyst"}:</span>{" "}
                <span className="text-muted">{a.headline}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {used.length > 0 ? (
        <p className="mt-3 border-t border-line/60 pt-2.5 text-[10.5px] leading-relaxed text-muted">
          <span className="uppercase tracking-[0.12em] text-muted/80">Context used · </span>
          {used.map((c) => `${c.label}: ${c.value}`).join(" · ")}
        </p>
      ) : null}

      {warnings.length > 0 ? (
        <p className="mt-1.5 text-[10.5px] leading-relaxed text-warn">{warnings.join(" ")}</p>
      ) : null}

      {res?.note ? <p className="mt-1.5 text-[10.5px] leading-relaxed text-muted">{res.note}</p> : null}

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {typeof report.id === "number" ? (
          <Link href={`/research?id=${report.id}`} onClick={onClose} className="btn btn-sm">
            Open full report <ArrowUpRight size={12} />
          </Link>
        ) : null}
        <Link href={`/research?q=${encodeURIComponent(turn.query)}`} onClick={onClose} className="btn btn-ghost btn-sm">
          Deep research
        </Link>
      </div>
    </article>
  );
}

/* ── Assistant ──────────────────────────────────────────────────────── */

export function ScreenAssistant() {
  const { prefs } = useAuth();
  const prefersReduced = useReducedMotion();
  const reduced = Boolean(prefs.reduced_motion) || Boolean(prefersReduced);
  const { screen } = useScreenContext();

  const [open, setOpen] = useState(false);
  const [contextOn, setContextOn] = useState(true);
  const [input, setInput] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingQuery, setLoadingQuery] = useState<string | null>(null);

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const threadRef = useRef<HTMLDivElement | null>(null);
  const loadingRef = useRef(false);
  const askRef = useRef<(raw: string) => void>(() => undefined);
  const autoSentRef = useRef<string | null>(null);

  const chips = useMemo(() => contextChips(screen), [screen]);
  const suggestions = useMemo(() => suggestionsFor(screen), [screen]);
  const screenKey = JSON.stringify(screen);

  // Close on Escape unless another modal is open above the assistant.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const modal = document.querySelector('[role="dialog"][aria-modal="true"]');
      if (modal) return;
      setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // Focus the composer when the panel opens.
  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => inputRef.current?.focus(), reduced ? 0 : 90);
    return () => window.clearTimeout(t);
  }, [open, reduced]);

  const autoGrow = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 96)}px`;
  }, []);

  // Reset the textarea height when the input is cleared programmatically.
  useEffect(() => {
    if (!input) autoGrow();
  }, [input, autoGrow]);

  const run = useCallback(
    async (raw: string, pushUser: boolean) => {
      const q = raw.trim();
      if (!q || loadingRef.current) return;
      const context = contextOn ? (JSON.parse(screenKey) as ScreenContextState) : undefined;
      loadingRef.current = true;
      setLoading(true);
      setLoadingQuery(q);
      if (pushUser) {
        setTurns((prev) => [...prev, { id: nextId(), role: "user", text: q, at: Date.now() }]);
        setInput("");
      }
      try {
        const res = await api<AssistantResponse>("/api/ai/assistant", {
          method: "POST",
          body: { query: q, context, depth: "fast" },
          timeoutMs: 120000,
        });
        setTurns((prev) => [...prev, { id: nextId(), role: "assistant", query: q, response: res, at: Date.now() }]);
      } catch (err) {
        setTurns((prev) => [
          ...prev,
          {
            id: nextId(),
            role: "assistant",
            query: q,
            error: err instanceof Error ? err.message : "The assistant could not answer. Check the backend and try again.",
            at: Date.now(),
          },
        ]);
      } finally {
        loadingRef.current = false;
        setLoading(false);
        setLoadingQuery(null);
      }
    },
    [contextOn, screenKey],
  );

  const ask = useCallback((raw: string) => void run(raw, true), [run]);
  askRef.current = ask;

  // Pages can open the assistant through a window event (e.g. World Monitor).
  useEffect(() => {
    const onOpen = (e: Event) => {
      const detail = ((e as CustomEvent).detail || {}) as { prompt?: string; auto?: boolean };
      setOpen(true);
      const prompt = typeof detail.prompt === "string" ? detail.prompt.trim() : "";
      if (!prompt) return;
      if (detail.auto) {
        const key = `${prompt}:${screenKey}`;
        if (autoSentRef.current === key) return;
        autoSentRef.current = key;
        void (async () => {
          // Allow the panel to mount and read the current context before asking.
          await new Promise((r) => window.setTimeout(r, 40));
          askRef.current(prompt);
        })();
      } else {
        setInput(prompt);
      }
    };
    window.addEventListener("avel:assistant", onOpen);
    return () => window.removeEventListener("avel:assistant", onOpen);
  }, [screenKey]);

  // Keep the newest turn in view.
  useEffect(() => {
    if (!open) return;
    const el = threadRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: reduced ? "auto" : "smooth" });
  }, [open, turns, loading, reduced]);

  const submit = () => {
    if (loading || !input.trim()) return;
    ask(input);
  };

  const retry = (q: string) => {
    if (loadingRef.current) return;
    setTurns((prev) => {
      const idx = [...prev].reverse().findIndex((t) => t.role === "assistant" && t.error && t.query === q);
      if (idx < 0) return prev;
      const realIdx = prev.length - 1 - idx;
      return prev.filter((_, i) => i !== realIdx);
    });
    void run(q, false);
  };

  const clear = () => {
    if (loadingRef.current) return;
    setTurns([]);
    autoSentRef.current = null;
  };

  const panelTransition = reduced
    ? { duration: 0 }
    : ({ type: "spring", stiffness: 380, damping: 32, mass: 0.85 } as const);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-end px-4 pb-4 sm:bottom-5 sm:right-5 sm:left-auto sm:px-0 sm:pb-0">
      <div
        className="pointer-events-none flex w-full max-w-[390px] flex-col items-end gap-3 sm:w-auto"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <AnimatePresence mode="wait" initial={false}>
          {open ? (
            <motion.section
              key="panel"
              role="dialog"
              aria-label="Screen Intelligence assistant"
              aria-modal={false}
              initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92, y: 18 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: 12 }}
              transition={panelTransition}
              style={{ transformOrigin: "bottom right", maxHeight: "min(76vh, 660px)" }}
              className="pointer-events-auto flex w-[calc(100vw-2rem)] max-w-[390px] flex-col overflow-hidden rounded-2xl border border-line/70 glass-strong shadow-lift"
            >
              {/* Header */}
              <header className="flex items-start justify-between gap-3 border-b border-line/60 px-4 pb-3 pt-3.5">
                <div className="min-w-0">
                  <p className="kicker flex items-center gap-1.5">
                    <span className="relative flex h-1.5 w-1.5" aria-hidden="true">
                      <span className="absolute inline-flex h-full w-full rounded-full bg-accent opacity-60" />
                      <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-accent" />
                    </span>
                    Screen Intelligence
                  </p>
                  <h2 className="mt-0.5 font-display text-[19px] leading-tight tracking-[-0.01em] text-ink">
                    Ask Avel about this screen
                  </h2>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => setContextOn((v) => !v)}
                    aria-pressed={contextOn}
                    aria-label={contextOn ? "Screen context on. Click to turn off." : "Screen context off. Click to turn on."}
                    title={contextOn ? "Screen context on — the assistant sees this screen's data" : "Screen context off — answers use your question only"}
                    className={iconButton(contextOn ? "text-accent hover:text-accent" : "")}
                  >
                    {contextOn ? <Eye size={14} /> : <EyeOff size={14} />}
                  </button>
                  {turns.length > 0 ? (
                    <button type="button" onClick={clear} aria-label="Clear conversation" title="Clear conversation" className={iconButton()} disabled={loading}>
                      <Trash2 size={13} />
                    </button>
                  ) : null}
                  <Link href="/research" onClick={() => setOpen(false)} aria-label="Open research desk" title="Open research desk" className={iconButton()}>
                    <ArrowUpRight size={14} />
                  </Link>
                  <button type="button" onClick={() => setOpen(false)} aria-label="Close assistant" title="Close (Esc)" className={iconButton()}>
                    <X size={15} />
                  </button>
                </div>
              </header>

              {/* Context chips */}
              <div className="flex flex-wrap items-center gap-1.5 border-b border-line/60 bg-surface-2/35 px-4 py-2.5">
                {contextOn ? (
                  chips.length > 0 ? (
                    chips.map((c) => (
                      <span
                        key={c.key}
                        className="inline-flex max-w-[190px] items-center gap-1 rounded-full border border-line/70 bg-surface/70 px-2 py-[3px] text-[10.5px] text-muted"
                        title={`${c.label}: ${c.value}`}
                      >
                        <span className="text-[9px] font-semibold uppercase tracking-[0.1em] text-muted/80">{c.label}</span>
                        <span className="truncate font-medium text-ink">{c.value}</span>
                      </span>
                    ))
                  ) : (
                    <span className="text-[10.5px] text-muted">No screen context on this page yet.</span>
                  )
                ) : (
                  <span className="text-[10.5px] text-muted">Context off — answers use your question only.</span>
                )}
              </div>

              {/* Thread */}
              <div
                ref={threadRef}
                aria-live="polite"
                className="min-h-0 flex-1 space-y-3.5 overflow-y-auto overscroll-contain px-4 py-4"
              >
                {turns.length === 0 && !loading ? (
                  <div>
                    <p className="text-[12px] leading-relaxed text-muted">
                      {contextOn
                        ? "I can read this screen's structured data — the selected asset, chart, country or view — so you do not have to explain it. Ask a question or start with one of these:"
                        : "Screen context is off. Turn it on so I can read the selected asset, chart or country, or just ask a general market question."}
                    </p>
                    <div className="mt-3 space-y-1.5">
                      {suggestions.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => ask(s)}
                          className="group flex w-full items-center justify-between gap-2 rounded-xl border border-line/70 bg-surface/60 px-3 py-2.5 text-left text-[12.5px] font-medium text-ink transition-colors hover:border-accent/45 hover:bg-surface-2/60"
                        >
                          <span>{s}</span>
                          <ArrowUpRight size={13} className="shrink-0 text-muted opacity-0 transition-opacity group-hover:opacity-100" />
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                {turns.map((t) =>
                  t.role === "user" ? (
                    <div key={t.id} className="ml-auto max-w-[88%]">
                      <p className="rounded-2xl rounded-br-md border border-accent/30 bg-accent/10 px-3 py-2 text-[12.5px] leading-relaxed text-ink">
                        {t.text}
                      </p>
                    </div>
                  ) : (
                    <div key={t.id}>
                      <ReplyCard turn={t} onRetry={retry} onClose={() => setOpen(false)} />
                    </div>
                  ),
                )}

                {loading ? (
                  <div className="rounded-2xl border border-line/70 bg-surface/75 p-3.5" role="status">
                    <div className="flex items-center gap-2">
                      <span className="flex items-center gap-1" aria-hidden="true">
                        {[0, 1, 2].map((i) => (
                          <span
                            key={i}
                            className="h-1.5 w-1.5 rounded-full bg-accent motion-safe:animate-bounce"
                            style={{ animationDelay: `${i * 140}ms`, animationDuration: "1.1s" }}
                          />
                        ))}
                      </span>
                      <span className="text-[11.5px] font-medium text-ink">Running the specialist agents</span>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                      {loadingQuery ? `“${loadingQuery.length > 70 ? `${loadingQuery.slice(0, 70)}…` : loadingQuery}” — ` : ""}
                      using {contextOn && chips.length > 0 ? "your screen context" : "your question only"}. This usually takes a few seconds.
                    </p>
                    <div className="mt-3 space-y-1.5" aria-hidden="true">
                      <div className="skeleton h-2.5 w-2/3 rounded-full" />
                      <div className="skeleton h-2.5 w-full rounded-full" />
                      <div className="skeleton h-2.5 w-4/5 rounded-full" />
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Composer */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  submit();
                }}
                className="border-t border-line/60 bg-surface/55 px-3 pb-3 pt-2.5"
              >
                <div className="flex items-end gap-2">
                  <textarea
                    ref={inputRef}
                    rows={1}
                    value={input}
                    onChange={(e) => {
                      setInput(e.target.value);
                      autoGrow();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        submit();
                      }
                    }}
                    placeholder={
                      screen.symbol
                        ? `Ask about ${screen.symbol} or this chart…`
                        : screen.country
                          ? `Ask about ${screen.country} or the world view…`
                          : "Ask about what you are viewing…"
                    }
                    aria-label="Ask Avel about this screen"
                    disabled={loading}
                    className="input max-h-24 min-h-[38px] flex-1 resize-none py-2 text-[12.5px] leading-relaxed"
                  />
                  <button
                    type="submit"
                    disabled={loading || !input.trim()}
                    aria-label="Send question"
                    className="btn btn-primary h-[38px] w-[38px] shrink-0 rounded-xl p-0"
                  >
                    <ArrowUp size={15} />
                  </button>
                </div>
                <p className="mt-2 flex items-start gap-1.5 text-[10.5px] leading-relaxed text-muted">
                  <ShieldCheck size={12} className="mt-0.5 shrink-0 text-accent" />
                  <span>Read-only analysis. Avel never places orders or moves funds. Enter to send, Shift+Enter for a new line.</span>
                </p>
              </form>
            </motion.section>
          ) : (
            <motion.button
              key="pill"
              type="button"
              onClick={() => setOpen(true)}
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 14, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.96 }}
              transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 30 }}
              whileHover={reduced ? undefined : { y: -2 }}
              whileTap={reduced ? undefined : { scale: 0.97 }}
              aria-label="Open Screen Intelligence assistant"
              className="glass-strong group pointer-events-auto flex items-center gap-2.5 rounded-full border border-line/70 py-2 pl-2 pr-4 text-left shadow-lift transition-colors hover:border-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 max-sm:p-2 max-sm:gap-0"
            >
              <span className="grid h-8 w-8 place-items-center rounded-full bg-accent/15 text-accent transition-colors group-hover:bg-accent/25">
                <Sparkles size={15} />
              </span>
              <span className="flex flex-col leading-none max-sm:hidden">
                <span className="text-[12.5px] font-semibold tracking-[-0.005em] text-ink">Ask Avel</span>
                <span className="mt-1 hidden text-[9px] font-semibold uppercase tracking-[0.16em] text-muted sm:block">
                  Screen Intelligence
                </span>
              </span>
            </motion.button>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

export default ScreenAssistant;
