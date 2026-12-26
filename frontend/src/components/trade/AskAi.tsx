"use client";

/**
 * AskAi — asset-scoped questions for the existing multi-agent research engine.
 * Answers come from POST /api/ai/assistant with the selected asset as context.
 * The panel never invents content: when the engine is unavailable it shows the error.
 */

import { useRef, useState } from "react";
import Link from "next/link";
import { ArrowUp, Bot, ChevronDown, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import { cn } from "@/lib/format";
import { Badge, Spinner } from "@/components/ui";
import type { TradeMode } from "@/lib/trade";

interface AssistantAgent {
  agent_id?: string;
  name?: string;
  headline?: string;
  stance?: string;
}

interface AssistantReport {
  title?: string;
  executive_summary?: string;
  summary?: string;
  engine?: string;
  confidence?: { level?: string; score?: number } | null;
  agents?: AssistantAgent[];
  key_risks?: string[];
  warnings?: string[];
  limitations?: string[];
}

interface AssistantResponse {
  report?: AssistantReport;
  context_summary?: string;
  screen_aware?: boolean;
  note?: string;
}

interface Turn {
  id: string;
  role: "user" | "assistant";
  query?: string;
  response?: AssistantResponse;
  error?: string;
}

interface AskAiProps {
  symbol: string;
  name?: string;
  side?: "buy" | "sell";
  mode?: TradeMode;
  timeframe?: string;
  /** Plain-text description of the lines the user drew on the chart, if any. */
  linesNote?: string;
  className?: string;
}

const STANCE_TONE: Record<string, "up" | "down" | "warn" | "neutral" | "accent"> = {
  bullish: "up", buy: "up", positive: "up",
  bearish: "down", sell: "down", negative: "down",
  neutral: "neutral", hold: "warn", caution: "warn", cautious: "warn",
};

export function AskAi({ symbol, name, side, mode = "simple", timeframe = "1D", linesNote = "", className = "" }: AskAiProps) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingQuery, setLoadingQuery] = useState("");
  const [open, setOpen] = useState(false);
  const seq = useRef(0);

  const prompts: { label: string; query: string }[] = [
    { label: "What is happening?", query: `What is happening in the ${symbol} market right now? Cover price action, drivers and what to watch next.` },
    { label: "Analyze this asset", query: `Analyze ${symbol}${name ? ` (${name})` : ""}: trend, momentum, valuation and key risks.` },
    { label: "Explain my position", query: `Explain my current position and exposure in ${symbol}. Use my portfolio context if it is available.` },
    { label: "Risks to consider", query: `What risks should I consider before ${side === "sell" ? "selling" : "buying"} ${symbol}?` },
    { label: "Evaluate this trade", query: `Help me evaluate a ${side || "buy"} trade in ${symbol}. What should I check before confirming?` },
    { label: "Order types", query: "Explain the difference between market, limit, stop and stop-limit orders, and when each one makes sense." },
    ...(linesNote
      ? [{ label: "What do my lines mean?", query: `I drew these lines on the chart: ${linesNote} Explain what each line means for ${symbol} now, and what would confirm or break each one. Use the chart data.` }]
      : []),
  ];

  async function ask(text: string) {
    const q = text.trim();
    if (!q || loading) return;
    seq.current += 1;
    const id = `ai-${seq.current}`;
    setTurns((prev) => [...prev, { id: `${id}-u`, role: "user", query: q }]);
    setInput("");
    setLoading(true);
    setLoadingQuery(q);
    try {
      const res = await api<AssistantResponse>("/api/ai/assistant", {
        method: "POST",
        body: {
          query: q,
          context: {
            page: "trade",
            title: `${name || symbol} (${symbol}) · Trade`,
            symbol,
            timeframe,
            note: `User is on the trade page for ${symbol}${side ? ` and is looking at the ${side} ticket` : ""}.${mode === "advanced" ? " Advanced mode." : ""}${linesNote ? ` ${linesNote}` : ""}`,
          },
          depth: "fast",
        },
        timeoutMs: 120000,
      });
      setTurns((prev) => [...prev, { id, role: "assistant", query: q, response: res }]);
      if (!open) setOpen(true);
    } catch (err: unknown) {
      setTurns((prev) => [
        ...prev,
        { id, role: "assistant", query: q, error: err instanceof Error ? err.message : "The assistant could not answer. Check the backend and try again." },
      ]);
      if (!open) setOpen(true);
    } finally {
      setLoading(false);
      setLoadingQuery("");
    }
  }

  return (
    <section className={cn("card overflow-hidden", className)} aria-label={`Ask AI about ${symbol}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left transition-colors hover:bg-surface-2/40"
      >
        <span className="flex min-w-0 items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
            <Sparkles size={15} />
          </span>
          <span className="min-w-0">
            <span className="kicker block">AI research desk</span>
            <span className="mt-0.5 block font-display text-[1.02rem] leading-snug text-ink">Ask about {symbol}</span>
          </span>
        </span>
        <ChevronDown size={16} className={cn("shrink-0 text-muted transition-transform", open && "rotate-180")} />
      </button>

      {(open || turns.length > 0) && (
        <div className="border-t border-line/70 px-5 pb-5 pt-4">
          {!open ? (
            <button type="button" onClick={() => setOpen(true)} className="text-[12px] font-semibold text-accent hover:text-ink">
              Show answer
            </button>
          ) : (
            <>
              {turns.length === 0 ? (
                <div className="mb-4 flex flex-wrap gap-2">
                  {prompts.map((p) => (
                    <button key={p.label} type="button" onClick={() => ask(p.query)} disabled={loading} className="chip !py-1.5 text-[11.5px] transition-colors hover:border-accent/50 hover:text-ink disabled:opacity-40">
                      {p.label}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="mb-4 max-h-[420px] space-y-4 overflow-y-auto pr-1">
                  {turns.map((t) =>
                    t.role === "user" ? (
                      <div key={t.id} className="flex justify-end">
                        <p className="max-w-[88%] rounded-2xl rounded-br-md bg-accent/15 px-3.5 py-2 text-[12.5px] leading-relaxed text-ink">{t.query}</p>
                      </div>
                    ) : (
                      <AssistantTurn key={t.id} turn={t} />
                    ),
                  )}
                  {loading ? (
                    <div className="flex items-center gap-2 text-[12px] text-muted">
                      <Spinner size={13} /> Researching: {loadingQuery.slice(0, 80)}…
                    </div>
                  ) : null}
                </div>
              )}

              {turns.length > 0 ? (
                <div className="mb-2.5 flex flex-wrap gap-1.5">
                  {prompts.slice(0, 4).map((p) => (
                    <button key={p.label} type="button" onClick={() => ask(p.query)} disabled={loading} className="chip !py-1 text-[10.5px] transition-colors hover:text-ink disabled:opacity-40">
                      {p.label}
                    </button>
                  ))}
                </div>
              ) : null}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  ask(input);
                }}
                className="flex items-center gap-2 rounded-full border border-line/80 bg-surface-2/40 py-1.5 pl-4 pr-1.5 transition-colors focus-within:border-accent/55"
              >
                <Bot size={14} className="shrink-0 text-muted" />
                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={`Ask about ${symbol}, your position or this trade…`}
                  className="min-w-0 flex-1 border-0 bg-transparent py-1 text-[12.5px] text-ink outline-none placeholder:text-muted/60"
                  aria-label={`Ask the AI about ${symbol}`}
                />
                <button type="submit" disabled={loading || !input.trim()} className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent text-[#05060c] transition-transform hover:scale-105 disabled:opacity-40" aria-label="Send question">
                  {loading ? <Spinner size={12} /> : <ArrowUp size={14} />}
                </button>
              </form>
              <p className="mt-2.5 text-[11px] leading-relaxed text-muted">
                Answers come from the multi-agent engine and labelled market data. This is research, not advice, and the AI cannot place orders.{" "}
                <Link href="/intelligence" className="font-semibold text-accent underline-offset-2 hover:underline">
                  Open AI Command Center
                </Link>
              </p>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function AssistantTurn({ turn }: { turn: Turn }) {
  if (turn.error) {
    return (
      <div className="rounded-2xl border border-down/30 bg-down/10 px-3.5 py-3 text-[12px] leading-relaxed text-ink">
        {turn.error}
      </div>
    );
  }
  const report = turn.response?.report;
  const lead = report?.executive_summary || report?.summary || "The engine returned no summary for this question.";
  const agents = (report?.agents || []).filter((a) => a && a.headline).slice(0, 3);
  const risks = (report?.key_risks || []).slice(0, 4);
  return (
    <div className="rounded-2xl border border-line/70 bg-surface-2/35 px-4 py-3.5">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Badge tone="accent">{report?.engine ? String(report.engine).replace(/-/g, " ") : "Research engine"}</Badge>
        {report?.confidence?.level ? <Badge tone="neutral">{report.confidence.level} confidence</Badge> : null}
      </div>
      <p className="text-[12.5px] leading-relaxed text-ink">{lead}</p>
      {agents.length > 0 ? (
        <ul className="mt-3 space-y-1.5 border-t border-line/60 pt-3">
          {agents.map((a, i) => (
            <li key={`${a.agent_id || i}`} className="flex items-start gap-2 text-[12px] leading-relaxed">
              {a.stance ? <Badge tone={STANCE_TONE[String(a.stance).toLowerCase()] || "neutral"} className="mt-0.5 shrink-0">{a.stance}</Badge> : null}
              <span className="min-w-0 text-muted">
                <span className="font-semibold text-ink">{a.name || "Agent"}: </span>
                {a.headline}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {risks.length > 0 ? (
        <div className="mt-3 border-t border-line/60 pt-3">
          <p className="kicker mb-1.5">Key risks</p>
          <ul className="list-disc space-y-1 pl-4 text-[12px] leading-relaxed text-muted">
            {risks.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {turn.response?.note ? <p className="mt-2.5 text-[11px] leading-relaxed text-muted">{turn.response.note}</p> : null}
    </div>
  );
}
