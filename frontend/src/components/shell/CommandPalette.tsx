"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpRight, BookOpen, CornerDownLeft, Headphones, Minimize2, NotebookPen, Search, Sparkles } from "lucide-react";
import { api, qs } from "@/lib/api";
import { NAV_GROUPS } from "@/components/shell/Sidebar";
import { cn } from "@/lib/format";

interface Entry {
  id: string;
  section: string;
  label: string;
  hint?: string;
  right?: string;
  icon?: React.ReactNode;
  run: () => void;
}

interface SearchResult {
  symbol: string;
  name: string;
  asset_class: string;
  class_label?: string;
  exchange?: string;
}

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [assets, setAssets] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
      setAssets([]);
      window.setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  const q = query.trim();

  useEffect(() => {
    if (!open) return;
    if (q.length < 1) {
      setAssets([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api<{ results: SearchResult[] }>(`/api/market/search${qs({ q, limit: 8 })}`, { signal: controller.signal })
        .then((res) => setAssets(res.results || []))
        .catch(() => undefined)
        .finally(() => setSearching(false));
    }, 170);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [q, open]);

  const entries = useMemo<Entry[]>(() => {
    const out: Entry[] = [];
    const go = (path: string) => () => {
      onClose();
      router.push(path);
    };
    const lower = q.toLowerCase();

    if (q.length >= 2) {
      out.push({
        id: "ai-query",
        section: "Ask Avel AI",
        label: `Research: “${q}”`,
        hint: "Run the multi-agent research engine on this question",
        icon: <Sparkles size={14} className="text-accent" />,
        run: go(`/research?q=${encodeURIComponent(q)}`),
      });
    }

    const actions: Entry[] = [
      {
        id: "action-note",
        section: "Actions",
        label: "New quick note",
        hint: "Capture an idea in your workspace",
        icon: <NotebookPen size={14} />,
        run: () => {
          onClose();
          window.dispatchEvent(new CustomEvent("avel:quick-note", { detail: q ? { title: q, entityType: "general" } : {} }));
        },
      },
      {
        id: "action-research",
        section: "Actions",
        label: q ? `Start research on “${q}”` : "Open AI Research",
        hint: "Multi-agent analysis with sources",
        icon: <BookOpen size={14} />,
        run: go(q ? `/research?q=${encodeURIComponent(q)}` : "/research"),
      },
      {
        id: "action-focus-workspace",
        section: "Actions",
        label: "Toggle focus workspace",
        hint: "Hide navigation and extras — keep essentials (Ctrl/⌘+Shift+F, Esc to exit)",
        icon: <Minimize2 size={14} />,
        run: () => {
          onClose();
          window.setTimeout(() => window.dispatchEvent(new CustomEvent("avel:toggle-focus")), 0);
        },
      },
      {
        id: "action-focus",
        section: "Actions",
        label: "Toggle Focus Player",
        hint: "Ambient soundscapes for deep work",
        icon: <Headphones size={14} />,
        run: () => {
          onClose();
          window.dispatchEvent(new CustomEvent("avel:focus-player"));
        },
      },
    ];
    out.push(...actions.filter((a) => !lower || a.label.toLowerCase().includes(lower) || (a.hint || "").toLowerCase().includes(lower)));

    const pages: Entry[] = NAV_GROUPS.flatMap((g) =>
      g.items.map((item) => ({
        id: `page-${item.href}`,
        section: "Pages",
        label: item.label,
        hint: g.label,
        icon: <item.icon size={14} />,
        run: go(item.href),
      })),
    );
    pages.push(
      { id: "page-/visualizations", section: "Pages", label: "Visualization Library", hint: "3D market views in this build", icon: <Sparkles size={14} />, run: go("/visualizations") },
      { id: "page-/workspaces", section: "Pages", label: "Personal Command Center", hint: "Build your own workspace", icon: null, run: go("/workspaces") },
      { id: "page-/world", section: "Pages", label: "World Monitor (3D)", hint: "Global macro and markets", icon: null, run: go("/world") },
      { id: "page-/connections", section: "Pages", label: "Connections Center", hint: "Wallets, brokers and accounts", icon: null, run: go("/connections") },
    );
    pages.push({ id: "page-/settings", section: "Pages", label: "Settings", hint: "Preferences and providers", icon: null, run: go("/settings") });
    out.push(...pages.filter((p) => !lower || p.label.toLowerCase().includes(lower) || (p.hint || "").toLowerCase().includes(lower)));

    for (const r of assets) {
      out.push({
        id: `asset-${r.symbol}`,
        section: "Assets",
        label: `${r.symbol} — ${r.name}`,
        hint: `${r.class_label || r.asset_class}${r.exchange ? ` · ${r.exchange}` : ""}`,
        right: "Terminal",
        icon: <ArrowUpRight size={14} className="text-accent" />,
        run: go(`/terminal?symbol=${encodeURIComponent(r.symbol)}`),
      });
    }
    if (searching && assets.length === 0 && q) {
      out.push({ id: "asset-searching", section: "Assets", label: "Searching assets…", run: () => undefined });
    }
    return out;
  }, [q, assets, searching, router, onClose]);

  useEffect(() => {
    setActive(0);
  }, [q, assets.length]);

  useEffect(() => {
    const el = document.getElementById(`cmd-entry-${active}`);
    el?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const runEntry = (entry: Entry | undefined) => {
    if (!entry || entry.id === "asset-searching") return;
    entry.run();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (entries.length ? (i + 1) % entries.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (entries.length ? (i - 1 + entries.length) % entries.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      runEntry(entries[active]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  let lastSection = "";
  let flatIndex = -1;

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[110] flex items-start justify-center bg-black/45 px-4 pt-[11vh] backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
          <motion.div initial={{ opacity: 0, y: -10, scale: 0.985 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.985 }} transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }} className="glass w-full max-w-[620px] overflow-hidden rounded-2xl shadow-glass" role="dialog" aria-modal="true" aria-label="Command palette">
            <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
              <Search size={17} className="shrink-0 text-muted" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={onKeyDown}
                placeholder="Search symbols, pages and actions…"
                className="w-full bg-transparent text-[15px] text-ink outline-none placeholder:text-muted/60"
                aria-label="Command palette search"
                autoComplete="off"
                spellCheck={false}
              />
              <kbd className="hidden rounded border border-line px-1.5 py-0.5 font-mono text-[10px] text-muted sm:block">ESC</kbd>
            </div>

            <div ref={listRef} className="max-h-[52vh] overflow-y-auto px-2 py-2" role="listbox">
              {entries.length === 0 ? (
                <div className="px-4 py-10 text-center text-[13px] text-muted">
                  No matches. Try a symbol (BTC, NVDA), a page name, or type a question to ask the AI engine.
                </div>
              ) : (
                entries.map((entry) => {
                  flatIndex += 1;
                  const idx = flatIndex;
                  const showSection = entry.section !== lastSection;
                  lastSection = entry.section;
                  const disabled = entry.id === "asset-searching";
                  return (
                    <div key={entry.id}>
                      {showSection && <p className="px-2.5 pb-1 pt-2.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-muted/80">{entry.section}</p>}
                      <button
                        id={`cmd-entry-${idx}`}
                        type="button"
                        role="option"
                        aria-selected={active === idx}
                        disabled={disabled}
                        onMouseMove={() => { if (active !== idx && !disabled) setActive(idx); }}
                        onClick={() => runEntry(entry)}
                        className={cn("flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors", active === idx && !disabled ? "bg-accent/12 text-ink" : "text-ink/85", disabled && "opacity-60")}
                      >
                        <span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-md border border-line/80", active === idx ? "border-accent/40 text-accent" : "text-muted")}>{entry.icon}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium leading-snug">{entry.label}</span>
                          {entry.hint && <span className="block truncate text-[11.5px] text-muted">{entry.hint}</span>}
                        </span>
                        {entry.right && <span className="shrink-0 text-[10.5px] uppercase tracking-wider text-muted">{entry.right}</span>}
                        {active === idx && !disabled && <CornerDownLeft size={13} className="shrink-0 text-muted" />}
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex items-center gap-4 border-t border-line px-4 py-2.5 text-[11px] text-muted">
              <span><kbd className="mr-1 rounded border border-line px-1 font-mono text-[10px]">↑↓</kbd> Navigate</span>
              <span><kbd className="mr-1 rounded border border-line px-1 font-mono text-[10px]">↵</kbd> Open</span>
              <span className="ml-auto hidden sm:inline">Avel Command</span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
