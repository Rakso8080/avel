"use client";

/**
 * AI Workspace Builder dialog. Sends the prompt to the server-side rule-based
 * builder, shows its explanation (template, matched keywords, real limits) and
 * lets the user review the draft before applying it as an editable workspace.
 */
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, Check, Loader2, Sparkles } from "lucide-react";
import { api } from "@/lib/api";
import type { BuilderResponse } from "@/lib/viz/types";
import { cn } from "@/lib/format";
import { TemplateMiniMap } from "./TemplatesModal";
import { DeckModal, DECK_BTN, DECK_BTN_PRIMARY, DECK_INPUT } from "./ui";

const EXAMPLES = [
  "Build a workspace for monitoring global markets.",
  "Create a crypto trading workspace with Bitcoin, Ethereum, liquidity and AI analysis.",
  "Create a portfolio risk workspace.",
];

export function AiBuilderModal({
  open,
  onClose,
  onApply,
}: {
  open: boolean;
  onClose: () => void;
  onApply: (result: BuilderResponse) => void;
}) {
  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BuilderResponse | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 50);
    return () => window.clearTimeout(timer);
  }, [open]);

  const reset = () => {
    setPrompt("");
    setResult(null);
    setError(null);
    setLoading(false);
  };

  const close = () => {
    if (loading) return;
    onClose();
    window.setTimeout(reset, 200);
  };

  const run = async (text?: string) => {
    const p = (text ?? prompt).trim();
    if (p.length < 6) {
      setError("Describe the workspace you want in a few words, for example “crypto trading workspace”.");
      return;
    }
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const res = await api<BuilderResponse>("/api/command-center/build", { method: "POST", body: { prompt: p } });
      setResult(res);
    } catch (err: any) {
      setError(err?.message || "The workspace builder is unavailable. Try again.");
    } finally {
      setLoading(false);
    }
  };

  const apply = () => {
    if (!result) return;
    onApply(result);
    onClose();
    window.setTimeout(reset, 200);
  };

  return (
    <DeckModal
      open={open}
      onClose={close}
      kicker="Personal Command Center"
      title="AI workspace builder"
      width="max-w-2xl"
      bodyClassName="overflow-y-auto"
      footer={
        result ? (
          <>
            <button type="button" onClick={() => setResult(null)} className={cn(DECK_BTN, "mr-auto")}>
              <ArrowLeft size={12} /> Edit prompt
            </button>
            <button type="button" onClick={close} className={DECK_BTN}>
              Cancel
            </button>
            <button type="button" onClick={apply} className={DECK_BTN_PRIMARY}>
              <Check size={13} /> Apply to canvas
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={close} className={DECK_BTN} disabled={loading}>
              Cancel
            </button>
            <button type="button" onClick={() => void run()} className={DECK_BTN_PRIMARY} disabled={loading || prompt.trim().length < 6}>
              {loading ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
              {loading ? "Building draft…" : "Build draft"}
            </button>
          </>
        )
      }
    >
      {!result ? (
        <div className="space-y-3.5">
          <p className="text-[12px] leading-relaxed text-[#a9bac9]">
            Describe your desk in plain words. The builder matches your prompt to a proven template and the supported instrument catalog, lays out the panels and links the ones that follow the active asset. You review and edit the draft before saving.
          </p>
          <div>
            <label htmlFor="ai-workspace-prompt" className="mb-1 block text-[11px] font-medium text-[#a9bac9]">
              What kind of workspace do you want?
            </label>
            <textarea
              id="ai-workspace-prompt"
              ref={inputRef}
              value={prompt}
              onChange={(e) => {
                setPrompt(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  void run();
                }
              }}
              rows={3}
              maxLength={500}
              placeholder="e.g. Create a crypto trading workspace with Bitcoin, Ethereum, liquidity and AI analysis."
              className={cn(DECK_INPUT, "resize-none leading-relaxed")}
            />
            <p className="mt-1 text-[10px] text-[#7f93a8]">Ctrl/⌘ + Enter builds the draft. {prompt.length}/500</p>
          </div>
          <div>
            <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]">Try an example</p>
            <div className="flex flex-wrap gap-1.5">
              {EXAMPLES.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => {
                    setPrompt(ex);
                    setError(null);
                    inputRef.current?.focus();
                  }}
                  className="rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[10.5px] text-[#b9c9d7] transition-colors hover:border-[#8ea9ff]/40 hover:text-white"
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>
          {error && (
            <p role="alert" className="flex items-start gap-2 rounded-lg border border-[#f6607c]/30 bg-[#f6607c]/[0.07] px-3 py-2 text-[11.5px] leading-relaxed text-[#ffc4bf]">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" /> {error}
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#8ea9ff]/25 bg-[#8ea9ff]/[0.05] px-3.5 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#8ea9ff]/35 bg-[#8ea9ff]/10 px-2 py-0.5 text-[10px] font-medium text-[#c7d4ff]">
                <Sparkles size={10} /> {result.explanation.engine}
              </span>
              <span className="text-[10.5px] text-[#8fa5b8]">Template: {result.explanation.template_name}</span>
            </div>
            <p className="mt-2 text-[12.5px] leading-relaxed text-[#e2ebf2]">{result.explanation.summary}</p>
            {(result.explanation.matched_keywords.length > 0 || result.explanation.symbols.length > 0) && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {result.explanation.matched_keywords.map((k) => (
                  <span key={k} className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-[#b9c9d7]">keyword: {k}</span>
                ))}
                {result.explanation.symbols.map((s) => (
                  <span key={s} className="rounded-full border border-[#8ea9ff]/25 bg-[#8ea9ff]/[0.07] px-2 py-0.5 font-mono text-[10px] text-[#c7d4ff]">{s}</span>
                ))}
              </div>
            )}
          </div>

          <div>
            <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#7f93a8]">
              Draft layout · {result.workspace.panels.length} panel{result.workspace.panels.length === 1 ? "" : "s"}
            </p>
            <TemplateMiniMap panels={result.workspace.panels} className="h-[120px]" />
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {result.workspace.panels.map((p) => (
                <li key={p.id} className="rounded-full border border-white/[0.08] bg-white/[0.03] px-2 py-0.5 text-[10px] text-[#a9bac9]">
                  {p.title}
                </li>
              ))}
            </ul>
          </div>

          {result.explanation.notes.length > 0 && (
            <div className="rounded-xl border border-[#ffb066]/25 bg-[#ffb066]/[0.05] px-3.5 py-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#e9c58f]">Good to know</p>
              <ul className="mt-1.5 space-y-1 text-[11.5px] leading-relaxed text-[#d9c7aa]">
                {result.explanation.notes.map((n, i) => (
                  <li key={i} className="flex gap-1.5">
                    <span aria-hidden="true">·</span>
                    <span>{n}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-[10.5px] leading-relaxed text-[#7f93a8]">{result.explanation.source}</p>
        </div>
      )}
    </DeckModal>
  );
}
