"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ImagePlus, Pencil, Plus, Sparkles, Tag, Trash2, X } from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useToast } from "@/lib/toast";
import { cn, fmtDate, fmtNum } from "@/lib/format";
import { Badge, Card, EmptyState, ErrorState, LoadingBlock, Modal, PageHeader, Spinner, Stat } from "@/components/ui";
import { ConfirmButton, Field, InlineError, Notice, SymbolPicker, signedMoney } from "@/components/trading/shared";
import type { JournalEntry, JournalInsights, Strategy } from "@/lib/types";

interface JournalAttachment {
  name: string;
  mime: string;
  data: string;
  caption: string;
}

type JournalEntryWithAttachments = JournalEntry & { attachments?: JournalAttachment[] };

interface JournalForm {
  title: string;
  body: string;
  symbol: string;
  strategy_id: string;
  side: string;
  entry_price: string;
  exit_price: string;
  quantity: string;
  pnl: string;
  tags: string;
  chart_ref: string;
  attachments: JournalAttachment[];
}

const EMPTY_FORM: JournalForm = {
  title: "",
  body: "",
  symbol: "",
  strategy_id: "",
  side: "",
  entry_price: "",
  exit_price: "",
  quantity: "",
  pnl: "",
  tags: "",
  chart_ref: "",
  attachments: [],
};

/* Attachments are downscaled in the browser and stored with the entry. Limits mirror the backend. */
const MAX_ATTACHMENTS = 3;
const MAX_ATTACHMENT_BYTES = 1_500_000;
const ALLOWED_ATTACHMENT_MIMES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

function dataUrlBytes(dataUrl: string): number {
  const b64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  return Math.floor((b64.length * 3) / 4);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read the file."));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("The file is not an image this browser can read."));
    };
    img.src = url;
  });
}

/** Resize to at most 1400 px on the long side and re-encode as JPEG 0.82 so the result fits the 1.5 MB server limit. */
async function prepareAttachment(file: File): Promise<JournalAttachment> {
  if (!ALLOWED_ATTACHMENT_MIMES.includes(file.type)) throw new Error("Unsupported image type.");
  const cleanName = (file.name || "chart").slice(0, 120);
  const img = await loadImageElement(file);
  const longSide = Math.max(img.naturalWidth, img.naturalHeight);
  // Keep small PNGs exactly as they are (crisp chart screenshots).
  if (file.type === "image/png" && file.size <= 400_000 && longSide <= 1400) {
    const original = await readFileAsDataUrl(file);
    if (dataUrlBytes(original) <= MAX_ATTACHMENT_BYTES) return { name: cleanName, mime: "image/png", data: original, caption: "" };
  }
  const scale = longSide > 1400 ? 1400 / longSide : 1;
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot resize images.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  let quality = 0.82;
  let dataUrl = canvas.toDataURL("image/jpeg", quality);
  while (dataUrlBytes(dataUrl) > MAX_ATTACHMENT_BYTES && quality > 0.4) {
    quality -= 0.12;
    dataUrl = canvas.toDataURL("image/jpeg", quality);
  }
  if (dataUrlBytes(dataUrl) > MAX_ATTACHMENT_BYTES) throw new Error("The image is too large even after compression.");
  const base = cleanName.replace(/\.[^.]+$/, "").slice(0, 112) || "chart";
  return { name: `${base}.jpg`, mime: "image/jpeg", data: dataUrl, caption: "" };
}

/** P&L as shown in the journal: recorded value, or derived the same way the backend does. */
function effectivePnl(e: JournalEntryWithAttachments): { value: number | null; computed: boolean } {
  if (typeof e.pnl === "number" && Number.isFinite(e.pnl)) return { value: e.pnl, computed: false };
  if (typeof e.entry_price === "number" && typeof e.exit_price === "number" && typeof e.quantity === "number" && e.quantity > 0) {
    const v = e.side === "short" ? (e.entry_price - e.exit_price) * e.quantity : (e.exit_price - e.entry_price) * e.quantity;
    return { value: Math.round(v * 100) / 100, computed: true };
  }
  return { value: null, computed: false };
}

function parseTags(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const t = part.trim().slice(0, 40);
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= 12) break;
  }
  return out;
}

function sideLabel(side: string): string {
  if (side === "long") return "Long";
  if (side === "short") return "Short";
  return "";
}

function pnlClass(v: number | null): string {
  if (v === null) return "text-muted";
  return v > 0 ? "up" : v < 0 ? "down" : "text-muted";
}

export default function JournalPage() {
  const toast = useToast();
  const [reload, setReload] = useState(0);
  const entriesState = useApi<{ entries: JournalEntryWithAttachments[]; count: number }>("/api/journal", [reload]);
  const strategiesState = useApi<{ strategies: Strategy[] }>("/api/strategies");
  const entries = entriesState.data?.entries || [];
  const strategies = strategiesState.data?.strategies || [];
  const strategyName = (id: number | null | undefined): string | null => {
    if (id === null || id === undefined) return null;
    return strategies.find((s) => s.id === id)?.name || `Strategy #${id}`;
  };

  // filters
  const [search, setSearch] = useState("");
  const [symbolFilter, setSymbolFilter] = useState("all");
  const [tagFilter, setTagFilter] = useState<string | null>(null);

  // editor
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<JournalEntryWithAttachments | null>(null);
  const [form, setForm] = useState<JournalForm>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [lightbox, setLightbox] = useState<{ entryTitle: string; attachment: JournalAttachment; index: number; total: number } | null>(null);

  // insights
  const [insights, setInsights] = useState<JournalInsights | null>(null);
  const [insightsError, setInsightsError] = useState<string | null>(null);
  const [insightsBusy, setInsightsBusy] = useState(false);

  useEffect(() => {
    if (symbolFilter !== "all" && !entries.some((e) => e.symbol === symbolFilter)) setSymbolFilter("all");
    if (tagFilter && !entries.some((e) => e.tags.includes(tagFilter))) setTagFilter(null);
  }, [entries, symbolFilter, tagFilter]);

  const symbols = useMemo(() => Array.from(new Set(entries.map((e) => e.symbol).filter(Boolean))).sort(), [entries]);
  const tags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of entries) for (const t of e.tags || []) counts.set(t, (counts.get(t) || 0) + 1);
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [entries]);

  const stats = useMemo(() => {
    const pnls: number[] = [];
    let withBody = 0;
    for (const e of entries) {
      if ((e.body || "").trim()) withBody += 1;
      const p = effectivePnl(e).value;
      if (p !== null) pnls.push(p);
    }
    const wins = pnls.filter((p) => p > 0);
    const losses = pnls.filter((p) => p < 0);
    const grossProfit = wins.reduce((a, b) => a + b, 0);
    const grossLoss = Math.abs(losses.reduce((a, b) => a + b, 0));
    const closed = pnls.length;
    return {
      entries: entries.length,
      closed,
      wins: wins.length,
      losses: losses.length,
      winRate: closed > 0 ? (wins.length / closed) * 100 : null,
      totalPnl: closed > 0 ? pnls.reduce((a, b) => a + b, 0) : null,
      avgWin: wins.length > 0 ? grossProfit / wins.length : null,
      avgLoss: losses.length > 0 ? -grossLoss / losses.length : null,
      profitFactor: grossLoss > 0 ? grossProfit / grossLoss : null,
      withBody,
    };
  }, [entries]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      if (symbolFilter !== "all" && e.symbol !== symbolFilter) return false;
      if (tagFilter && !(e.tags || []).includes(tagFilter)) return false;
      if (q) {
        const imageText = (e.attachments || []).map((a) => `${a.name} ${a.caption}`).join(" ");
        const hay = `${e.title} ${e.body} ${e.symbol} ${(e.tags || []).join(" ")} ${imageText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [entries, search, symbolFilter, tagFilter]);

  /* ── editor handlers ──────────────────────────────────────────────── */
  const openCreate = () => {
    setEditing(null);
    setForm({ ...EMPTY_FORM, attachments: [] });
    setFormError(null);
    setEditorOpen(true);
  };

  const openEdit = (e: JournalEntryWithAttachments) => {
    setEditing(e);
    setForm({
      title: e.title || "",
      body: e.body || "",
      symbol: e.symbol || "",
      strategy_id: e.strategy_id !== null && e.strategy_id !== undefined ? String(e.strategy_id) : "",
      side: e.side || "",
      entry_price: typeof e.entry_price === "number" ? String(e.entry_price) : "",
      exit_price: typeof e.exit_price === "number" ? String(e.exit_price) : "",
      quantity: typeof e.quantity === "number" ? String(e.quantity) : "",
      pnl: typeof e.pnl === "number" ? String(e.pnl) : "",
      tags: (e.tags || []).join(", "),
      chart_ref: e.chart_ref || "",
      attachments: (e.attachments || []).map((a) => ({ name: a.name, mime: a.mime, data: a.data, caption: a.caption || "" })),
    });
    setFormError(null);
    setEditorOpen(true);
  };

  const closeEditor = () => {
    if (saving) return;
    setEditorOpen(false);
  };

  const setField = (key: keyof JournalForm, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setFormError(null);
  };

  /* ── attachment handlers ──────────────────────────────────────────── */
  const onPickFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    const room = MAX_ATTACHMENTS - form.attachments.length;
    if (room <= 0) {
      toast.error(`You can attach up to ${MAX_ATTACHMENTS} images per entry.`);
      return;
    }
    if (files.length > room) toast.error(`Only ${room} more image${room === 1 ? "" : "s"} can be attached — the limit is ${MAX_ATTACHMENTS} per entry.`);
    setAttaching(true);
    const added: JournalAttachment[] = [];
    let skipped = 0;
    for (const file of files.slice(0, room)) {
      try {
        added.push(await prepareAttachment(file));
      } catch {
        skipped += 1;
      }
    }
    if (added.length > 0) setForm((prev) => ({ ...prev, attachments: [...prev.attachments, ...added].slice(0, MAX_ATTACHMENTS) }));
    if (skipped > 0) toast.error(`${skipped} image${skipped === 1 ? " was" : "s were"} skipped. Use PNG, JPEG, WebP or GIF images that fit within 1.5 MB.`);
    setAttaching(false);
  };

  const removeAttachment = (index: number) => {
    setForm((prev) => ({ ...prev, attachments: prev.attachments.filter((_, i) => i !== index) }));
  };

  const setAttachmentCaption = (index: number, caption: string) => {
    setForm((prev) => ({ ...prev, attachments: prev.attachments.map((a, i) => (i === index ? { ...a, caption: caption.slice(0, 160) } : a)) }));
  };

  const attachmentPayload = () => form.attachments.map((a) => ({ name: a.name, mime: a.mime, data: a.data, caption: a.caption.trim().slice(0, 160) }));

  const autoPnl = useMemo(() => {
    const entry = Number(form.entry_price);
    const exit = Number(form.exit_price);
    const qty = Number(form.quantity);
    if (form.entry_price.trim() === "" || form.exit_price.trim() === "" || form.quantity.trim() === "") return null;
    if (!Number.isFinite(entry) || !Number.isFinite(exit) || !Number.isFinite(qty) || entry <= 0 || exit <= 0 || qty <= 0) return null;
    return Math.round((form.side === "short" ? entry - exit : exit - entry) * qty * 100) / 100;
  }, [form.entry_price, form.exit_price, form.quantity, form.side]);

  const parseNumberField = (raw: string, label: string, opts: { positive?: boolean } = {}): { ok: true; value: number | null } | { ok: false; error: string } => {
    if (raw.trim() === "") return { ok: true, value: null };
    const n = Number(raw);
    if (!Number.isFinite(n)) return { ok: false, error: `${label} must be a number.` };
    if (opts.positive && n <= 0) return { ok: false, error: `${label} must be greater than zero.` };
    return { ok: true, value: n };
  };

  const saveEntry = async () => {
    setFormError(null);
    const title = form.title.trim();
    if (!title) {
      setFormError("Give the entry a title — for example the idea you were testing.");
      return;
    }
    const symbol = form.symbol.trim().toUpperCase();
    const entryPrice = parseNumberField(form.entry_price, "Entry price", { positive: true });
    if (!entryPrice.ok) return setFormError(entryPrice.error);
    const exitPrice = parseNumberField(form.exit_price, "Exit price", { positive: true });
    if (!exitPrice.ok) return setFormError(exitPrice.error);
    const quantity = parseNumberField(form.quantity, "Quantity", { positive: true });
    if (!quantity.ok) return setFormError(quantity.error);
    const pnl = parseNumberField(form.pnl, "P&L");
    if (!pnl.ok) return setFormError(pnl.error);

    const tagList = parseTags(form.tags);
    const strategyId = form.strategy_id ? Number(form.strategy_id) : null;
    const side = form.side === "long" || form.side === "short" ? form.side : "";

    setSaving(true);
    try {
      if (!editing) {
        const body = {
          title,
          body: form.body,
          symbol,
          strategy_id: strategyId,
          side,
          entry_price: entryPrice.value,
          exit_price: exitPrice.value,
          quantity: quantity.value,
          pnl: pnl.value,
          tags: tagList,
          chart_ref: form.chart_ref.trim(),
          attachments: attachmentPayload(),
        };
        const created = await api<JournalEntryWithAttachments>("/api/journal", { method: "POST", body });
        setEditorOpen(false);
        setReload((r) => r + 1);
        toast.success(`Journal entry “${created.title}” saved.`);
      } else {
        // Backend limitation: PATCH ignores null numeric fields and strategy_id = null.
        // If the user removes a strategy link, re-create the entry first (no data loss) and delete the old one.
        const unlinkingStrategy = editing.strategy_id !== null && editing.strategy_id !== undefined && strategyId === null;
        if (unlinkingStrategy) {
          const body = {
            title,
            body: form.body,
            symbol,
            strategy_id: null,
            side,
            entry_price: entryPrice.value,
            exit_price: exitPrice.value,
            quantity: quantity.value,
            pnl: pnl.value !== null ? pnl.value : exitPrice.value !== null && entryPrice.value !== null && quantity.value !== null ? Math.round((side === "short" ? entryPrice.value - exitPrice.value : exitPrice.value - entryPrice.value) * quantity.value * 100) / 100 : null,
            tags: tagList,
            chart_ref: form.chart_ref.trim(),
            attachments: attachmentPayload(),
          };
          const created = await api<JournalEntryWithAttachments>("/api/journal", { method: "POST", body });
          try {
            await api(`/api/journal/${editing.id}`, { method: "DELETE" });
          } catch {
            // If the delete fails, remove the new duplicate and keep the original entry.
            try {
              await api(`/api/journal/${created.id}`, { method: "DELETE" });
            } catch {
              /* ignore */
            }
            throw new Error("Could not remove the strategy link. The original entry was kept.");
          }
          setEditorOpen(false);
          setReload((r) => r + 1);
          toast.success("Entry saved without the strategy link. It was re-created because the API cannot unlink a strategy in place.");
        } else {
          const body: Record<string, any> = {
            title,
            body: form.body,
            symbol,
            side,
            tags: tagList,
            chart_ref: form.chart_ref.trim(),
            attachments: attachmentPayload(),
          };
          if (strategyId !== null) body.strategy_id = strategyId;
          if (entryPrice.value !== null) body.entry_price = entryPrice.value;
          if (exitPrice.value !== null) body.exit_price = exitPrice.value;
          if (quantity.value !== null) body.quantity = quantity.value;
          if (pnl.value !== null) body.pnl = pnl.value;
          const updated = await api<JournalEntryWithAttachments>(`/api/journal/${editing.id}`, { method: "PATCH", body });
          setEditorOpen(false);
          setReload((r) => r + 1);
          toast.success(`Journal entry “${updated.title}” updated.`);
        }
      }
    } catch (err: any) {
      setFormError(err?.message || "Could not save the journal entry.");
    } finally {
      setSaving(false);
    }
  };

  const deleteEntry = async (e: JournalEntryWithAttachments) => {
    try {
      await api(`/api/journal/${e.id}`, { method: "DELETE" });
      setReload((r) => r + 1);
      toast.success(`Entry “${e.title}” deleted.`);
    } catch (err: any) {
      toast.error(err?.message || "Could not delete the entry.");
    }
  };

  const generateInsights = async () => {
    setInsightsError(null);
    setInsightsBusy(true);
    try {
      const res = await api<JournalInsights>("/api/journal/insights", { method: "POST" });
      setInsights(res);
    } catch (err: any) {
      setInsightsError(err?.message || "Could not generate journal insights.");
    } finally {
      setInsightsBusy(false);
    }
  };

  const hasFilters = search.trim() !== "" || symbolFilter !== "all" || tagFilter !== null;

  return (
    <div>
      <PageHeader
        kicker="Trade Journal"
        title="Write it down. Read yourself."
        description="Record the thesis, the risk and the outcome of each trade — linked to symbols and strategies. Avel Trading Pannel summarises patterns in what you wrote; it does not diagnose you or tell you what to trade."
        actions={
          <>
            <button type="button" className="btn" onClick={() => void generateInsights()} disabled={insightsBusy}>
              {insightsBusy ? <Spinner size={13} /> : <Sparkles size={14} />} {insightsBusy ? "Reviewing…" : "Generate insights"}
            </button>
            <button type="button" className="btn btn-primary" onClick={openCreate}>
              <Plus size={14} /> New entry
            </button>
          </>
        }
      />

      {entriesState.error && !entriesState.data && <ErrorState message={entriesState.error} onRetry={entriesState.refetch} className="mb-6" />}

      {/* Stats */}
      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Card className="p-4">
          <Stat label="Entries" value={String(stats.entries)} sub={`${stats.withBody} include written notes`} />
        </Card>
        <Card className="p-4">
          <Stat label="Closed trades with P&L" value={String(stats.closed)} sub={stats.winRate === null ? "No results recorded yet" : `${stats.wins} wins · ${stats.losses} losses · ${fmtNum(stats.winRate, 1)}% win rate`} />
        </Card>
        <Card className="p-4">
          <Stat label="Total P&L (recorded)" value={signedMoney(stats.totalPnl)} tone={stats.totalPnl === null ? undefined : stats.totalPnl > 0 ? "up" : stats.totalPnl < 0 ? "down" : undefined} sub="Descriptive only — not annualised" />
        </Card>
        <Card className="p-4">
          <Stat label="Average win / loss" value={stats.avgWin === null && stats.avgLoss === null ? "—" : `${signedMoney(stats.avgWin)} / ${signedMoney(stats.avgLoss)}`} sub="Mean of recorded results" />
        </Card>
        <Card className="p-4">
          <Stat label="Profit factor" value={stats.profitFactor === null ? "—" : fmtNum(stats.profitFactor, 2)} sub={stats.profitFactor === null ? "Needs wins and losses" : "Gross profit ÷ gross loss"} />
        </Card>
      </div>

      {insightsError && <InlineError message={insightsError} className="mb-4" />}

      {insights && (
        <Card className="mb-5 border-accent/30 p-5">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="kicker mb-1">Journal review · {insights.engine || "rule-based synthesis"}</p>
              <h2 className="font-display text-[1.35rem] leading-tight text-ink">What your journal shows</h2>
              <p className="mt-1 text-[11.5px] text-muted">Generated {fmtDate(insights.generated_at, { withTime: true })} from {insights.stats?.entries ?? entries.length} entr{(insights.stats?.entries ?? entries.length) === 1 ? "y" : "ies"} you wrote.</p>
            </div>
            <button type="button" className="btn-ghost rounded-md p-1.5" onClick={() => setInsights(null)} aria-label="Dismiss insights">
              <X size={15} />
            </button>
          </div>
          <ul className="space-y-2">
            {(insights.observations || []).map((obs, i) => (
              <li key={i} className="flex items-start gap-2.5 rounded-lg border border-line/70 bg-surface-2/30 px-3 py-2.5 text-[13px] leading-relaxed text-ink">
                <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                <span>{obs}</span>
              </li>
            ))}
          </ul>
          {insights.stats && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Badge tone="neutral">Closed trades {insights.stats.closed_trades ?? "—"}</Badge>
              <Badge tone="neutral">Win rate {typeof insights.stats.win_rate_pct === "number" ? `${fmtNum(insights.stats.win_rate_pct, 1)}%` : "—"}</Badge>
              <Badge tone="neutral">Expectancy per trade {typeof insights.stats.expectancy_per_trade === "number" ? signedMoney(insights.stats.expectancy_per_trade) : "—"}</Badge>
              <Badge tone="neutral">Profit factor {typeof insights.stats.profit_factor === "number" ? fmtNum(insights.stats.profit_factor, 2) : "—"}</Badge>
            </div>
          )}
          <p className="mt-3 rounded-lg border border-warn/25 bg-warn/[0.05] px-3 py-2 text-[11.5px] leading-relaxed text-muted">{insights.disclaimer}</p>
        </Card>
      )}

      {/* Filters */}
      {entries.length > 0 && (
        <div className="mb-4 flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <input
              className="input max-w-[260px]"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search titles, notes, tags…"
              aria-label="Search journal entries"
            />
            <select className="select w-auto" value={symbolFilter} onChange={(e) => setSymbolFilter(e.target.value)} aria-label="Filter by symbol">
              <option value="all">All symbols</option>
              {symbols.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            {hasFilters && (
              <button type="button" className="btn btn-sm" onClick={() => { setSearch(""); setSymbolFilter("all"); setTagFilter(null); }}>
                Clear filters
              </button>
            )}
            <span className="ml-auto text-[11.5px] text-muted">Showing {filtered.length} of {entries.length} entries</span>
          </div>
          {tags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 flex items-center gap-1 text-[10.5px] uppercase tracking-[0.14em] text-muted"><Tag size={11} /> Tags</span>
              <button type="button" className={cn("chip", tagFilter === null && "chip-active")} onClick={() => setTagFilter(null)}>
                All
              </button>
              {tags.map(([t, count]) => (
                <button key={t} type="button" className={cn("chip", tagFilter === t && "chip-active")} onClick={() => setTagFilter(tagFilter === t ? null : t)}>
                  {t} <span className="text-[10px] opacity-70">×{count}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Entries */}
      {entriesState.loading && !entriesState.data ? (
        <LoadingBlock label="Loading your journal" className="py-20" />
      ) : entries.length === 0 ? (
        <Card className="p-6">
          <EmptyState
            icon={<Pencil size={24} />}
            title="Your journal is empty"
            message="Write your first entry: what you traded or are watching, why, what would prove you wrong, and how it ended. Entries with a thesis and a review are the most useful for learning."
            action={
              <button type="button" className="btn btn-primary" onClick={openCreate}>
                <Plus size={14} /> Write your first entry
              </button>
            }
          />
        </Card>
      ) : filtered.length === 0 ? (
        <EmptyState title="No entries match these filters" message="Try a different search, symbol or tag." action={<button type="button" className="btn btn-sm" onClick={() => { setSearch(""); setSymbolFilter("all"); setTagFilter(null); }}>Clear filters</button>} />
      ) : (
        <div className="space-y-3">
          {filtered.map((e) => {
            const pnlInfo = effectivePnl(e);
            const stratName = strategyName(e.strategy_id);
            const pnlValue = pnlInfo.value;
            const pricesLine = [
              typeof e.entry_price === "number" ? `Entry ${fmtNum(e.entry_price, 4)}` : null,
              typeof e.exit_price === "number" ? `Exit ${fmtNum(e.exit_price, 4)}` : null,
              typeof e.quantity === "number" ? `Qty ${fmtNum(e.quantity, e.quantity % 1 === 0 ? 0 : 6)}` : null,
            ].filter(Boolean) as string[];
            return (
              <Card key={e.id} className="p-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-muted">{fmtDate(e.created_at, { withTime: true })}</span>
                      {e.symbol && (
                        <Link href={`/terminal?symbol=${encodeURIComponent(e.symbol)}`} className="num rounded-full border border-accent/35 bg-accent/[0.08] px-2 py-0.5 text-[10.5px] font-semibold text-accent hover:bg-accent/[0.14]">
                          {e.symbol}
                        </Link>
                      )}
                      {e.side && <Badge tone={e.side === "short" ? "down" : "accent"}>{sideLabel(e.side)}</Badge>}
                      {stratName && (
                        <Link href={e.strategy_id ? `/backtest?strategy=${e.strategy_id}` : "/strategy"} className="chip max-w-[240px] truncate hover:text-ink">
                          {stratName}
                        </Link>
                      )}
                      {e.updated_at && e.updated_at !== e.created_at && <span className="text-[10.5px] text-muted/80">edited {fmtDate(e.updated_at)}</span>}
                    </div>
                    <h2 className="font-display text-[1.3rem] leading-snug text-ink">{e.title}</h2>
                    {e.body && <p className="mt-2 whitespace-pre-wrap text-[13.5px] leading-relaxed text-ink/85">{e.body}</p>}
                    {pricesLine.length > 0 && <p className="num mt-2.5 text-[11.5px] text-muted">{pricesLine.join(" · ")}</p>}
                    {e.chart_ref && <p className="mt-1 truncate text-[11px] text-muted">Chart reference: <span className="num">{e.chart_ref}</span></p>}
                    {(e.attachments || []).length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {(e.attachments || []).map((a, i) => (
                          <button
                            key={`${a.name}-${i}`}
                            type="button"
                            onClick={() => setLightbox({ entryTitle: e.title, attachment: a, index: i, total: (e.attachments || []).length })}
                            className="group relative h-20 w-28 overflow-hidden rounded-lg border border-line bg-surface-2 text-left"
                            title={a.caption || `Open ${a.name}`}
                            aria-label={`Open image ${i + 1} of ${(e.attachments || []).length}: ${a.caption || a.name}`}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={a.data} alt={a.caption || a.name} className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.05]" />
                            {a.caption && <span className="absolute inset-x-0 bottom-0 truncate bg-black/60 px-1.5 py-0.5 text-[9.5px] leading-snug text-white">{a.caption}</span>}
                          </button>
                        ))}
                      </div>
                    )}
                    {(e.tags || []).length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        {e.tags.map((t) => (
                          <button key={t} type="button" className={cn("chip", tagFilter === t && "chip-active")} onClick={() => setTagFilter(tagFilter === t ? null : t)}>
                            {t}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-col items-start gap-2.5 sm:items-end">
                    {pnlValue !== null ? (
                      <div className="text-left sm:text-right">
                        <p className={cn("num text-[1.15rem] font-medium leading-tight", pnlClass(pnlValue))}>{signedMoney(pnlValue)}</p>
                        <p className="text-[10.5px] text-muted">{pnlInfo.computed ? "P&L derived from prices" : "Recorded P&L"}</p>
                      </div>
                    ) : (
                      <Badge tone="neutral">Open / no P&L</Badge>
                    )}
                    <div className="flex items-center gap-1.5">
                      <button type="button" className="btn btn-sm" onClick={() => openEdit(e)}>
                        <Pencil size={12} /> Edit
                      </button>
                      <ConfirmButton className="btn btn-sm btn-ghost" confirmLabel="Delete entry?" onConfirm={() => deleteEntry(e)} title="Delete this journal entry">
                        <Trash2 size={12} /> Delete
                      </ConfirmButton>
                    </div>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Notice tone="neutral" className="mt-5">
        Your journal is private to your account. It is a personal record and a reflection tool — not investment advice, and not a psychological or medical assessment. Descriptive statistics from small samples are unreliable.
      </Notice>

      {/* Editor modal */}
      <Modal
        open={editorOpen}
        onClose={closeEditor}
        title={editing ? "Edit journal entry" : "New journal entry"}
        width="max-w-2xl"
        footer={
          <>
            <button type="button" className="btn" onClick={closeEditor} disabled={saving}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={() => void saveEntry()} disabled={saving}>
              {saving ? <Spinner size={13} /> : null} {saving ? "Saving…" : editing ? "Save changes" : "Save entry"}
            </button>
          </>
        }
      >
        <div className="space-y-3.5">
          <Field label="Title" htmlFor="j-title" hint="What was the idea or trade? 1–200 characters.">
            <input id="j-title" className="input" value={form.title} onChange={(e) => setField("title", e.target.value)} placeholder="e.g. NVDA breakout — chased the open, stop too tight" maxLength={200} autoFocus />
          </Field>

          <Field label="Notes" htmlFor="j-body" hint="Thesis, entry trigger, risk, how you felt, what you would repeat or change.">
            <textarea id="j-body" className="textarea min-h-[130px]" value={form.body} onChange={(e) => setField("body", e.target.value)} placeholder="Write the thesis and the review in your own words…" maxLength={20000} />
          </Field>

          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Symbol (optional)" htmlFor="j-symbol" hint="A catalog symbol, or leave empty.">
              <SymbolPicker inputId="j-symbol" value={form.symbol} onChange={(s) => setField("symbol", s)} allowEmpty placeholder="e.g. AAPL" />
            </Field>
            <Field label="Strategy (optional)" htmlFor="j-strategy" hint={editing && editing.strategy_id ? "Unlinking a strategy re-saves the entry as a new record (the API cannot unlink in place)." : "Link the entry to one of your saved strategies."}>
              <select id="j-strategy" className="select" value={form.strategy_id} onChange={(e) => setField("strategy_id", e.target.value)}>
                <option value="">No strategy (unlinked)</option>
                {strategies.map((s) => (
                  <option key={s.id} value={String(s.id)}>
                    {s.name} (v{s.version})
                  </option>
                ))}
                {form.strategy_id && !strategies.some((s) => String(s.id) === form.strategy_id) && (
                  <option value={form.strategy_id}>Strategy #{form.strategy_id} (not in your list)</option>
                )}
              </select>
            </Field>
            <Field label="Direction" htmlFor="j-side">
              <select id="j-side" className="select" value={form.side} onChange={(e) => setField("side", e.target.value)}>
                <option value="">Not specified</option>
                <option value="long">Long</option>
                <option value="short">Short</option>
              </select>
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Field label="Entry price" htmlFor="j-entry">
              <input id="j-entry" type="number" inputMode="decimal" min={0} step="any" className="input num" value={form.entry_price} onChange={(e) => setField("entry_price", e.target.value)} placeholder="—" />
            </Field>
            <Field label="Exit price" htmlFor="j-exit">
              <input id="j-exit" type="number" inputMode="decimal" min={0} step="any" className="input num" value={form.exit_price} onChange={(e) => setField("exit_price", e.target.value)} placeholder="—" />
            </Field>
            <Field label="Quantity" htmlFor="j-qty">
              <input id="j-qty" type="number" inputMode="decimal" min={0} step="any" className="input num" value={form.quantity} onChange={(e) => setField("quantity", e.target.value)} placeholder="—" />
            </Field>
            <Field label="P&L ($)" htmlFor="j-pnl">
              <input id="j-pnl" type="number" inputMode="decimal" step="any" className="input num" value={form.pnl} onChange={(e) => setField("pnl", e.target.value)} placeholder={!editing && autoPnl !== null ? autoPnl.toFixed(2) : "—"} />
            </Field>
          </div>
          {!editing && form.pnl.trim() === "" && autoPnl !== null && (
            <p className="text-[11.5px] leading-snug text-muted">P&amp;L will be derived on save as <span className={cn("num font-medium", pnlClass(autoPnl))}>{signedMoney(autoPnl)}</span> from entry, exit and quantity{form.side === "short" ? " (short)" : form.side === "long" ? " (long)" : " (treated as long unless direction is short)"}.</p>
          )}
          {editing && (
            <p className="text-[11.5px] leading-snug text-muted">Leave a numeric field empty to keep its current value. The API cannot clear a recorded number — create a new entry if you need to remove one. P&amp;L is not recalculated automatically on edit; enter it if you want it updated.</p>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Tags" htmlFor="j-tags" hint="Comma-separated, up to 12 tags (e.g. breakout, fomo, earnings).">
              <input id="j-tags" className="input" value={form.tags} onChange={(e) => setField("tags", e.target.value)} placeholder="thesis, breakout, risk" />
            </Field>
            <Field label="Chart reference (optional)" htmlFor="j-chart" hint="A symbol, timeframe or note that points to the chart you reviewed.">
              <input id="j-chart" className="input" value={form.chart_ref} onChange={(e) => setField("chart_ref", e.target.value)} placeholder="e.g. NVDA 4h — 2026-11-20" maxLength={200} />
            </Field>
          </div>

          <div className="rounded-xl border border-line/70 bg-surface-2/30 p-3">
            <div className="flex flex-wrap items-start justify-between gap-2.5">
              <div className="min-w-0">
                <p className="text-[12.5px] font-medium text-ink">Charts &amp; screenshots</p>
                <p className="mt-0.5 text-[11px] leading-snug text-muted">Up to 3 images, 1.5 MB each. Images are stored with your journal entry.</p>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={attaching || form.attachments.length >= MAX_ATTACHMENTS}
              >
                {attaching ? <Spinner size={12} /> : <ImagePlus size={13} />} {attaching ? "Preparing…" : "Attach chart or screenshot"}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                multiple
                className="hidden"
                aria-label="Attach chart or screenshot"
                onChange={(e) => {
                  void onPickFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </div>
            {form.attachments.length > 0 && (
              <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
                {form.attachments.map((a, i) => (
                  <div key={`${a.name}-${i}`} className="overflow-hidden rounded-lg border border-line bg-surface">
                    <div className="relative">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={a.data} alt={a.caption || a.name} className="h-24 w-full object-cover" />
                      <button
                        type="button"
                        onClick={() => removeAttachment(i)}
                        className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full border border-white/20 bg-black/60 text-white transition-colors hover:bg-down"
                        aria-label={`Remove ${a.name}`}
                        title="Remove image"
                      >
                        <X size={12} />
                      </button>
                    </div>
                    <div className="space-y-1.5 p-2">
                      <p className="truncate text-[10.5px] text-muted" title={a.name}>{a.name}</p>
                      <input
                        className="input !px-2 !py-1 !text-[11px]"
                        value={a.caption}
                        onChange={(e) => setAttachmentCaption(i, e.target.value)}
                        placeholder="Caption (optional)"
                        maxLength={160}
                        aria-label={`Caption for ${a.name}`}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
            {form.attachments.length > 0 && (
              <p className="mt-2 text-[10.5px] text-muted">{form.attachments.length} of {MAX_ATTACHMENTS} images attached · larger images are resized in your browser before upload.</p>
            )}
          </div>

          {parseTags(form.tags).length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10.5px] uppercase tracking-[0.14em] text-muted">Tags</span>
              {parseTags(form.tags).map((t) => (
                <span key={t} className="chip">{t}</span>
              ))}
            </div>
          )}

          {formError && <InlineError message={formError} />}
          <p className="text-[11px] leading-snug text-muted">Entries are saved to your private workspace. This is a personal record for review — not investment advice.</p>
        </div>
      </Modal>

      {/* Attachment lightbox */}
      <Modal
        open={lightbox !== null}
        onClose={() => setLightbox(null)}
        title={
          lightbox
            ? `${lightbox.entryTitle} — image ${lightbox.index + 1} of ${lightbox.total}${lightbox.attachment.caption ? `: ${lightbox.attachment.caption}` : ""}`
            : "Attachment"
        }
        width="max-w-4xl"
      >
        {lightbox && (
          <div className="space-y-3">
            <div className="flex max-h-[70vh] items-center justify-center overflow-hidden rounded-xl border border-line bg-black/40">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={lightbox.attachment.data} alt={lightbox.attachment.caption || lightbox.attachment.name} className="max-h-[70vh] w-auto max-w-full object-contain" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-muted">
              <span className="min-w-0 truncate">{lightbox.attachment.name}{lightbox.attachment.caption ? ` — ${lightbox.attachment.caption}` : ""}</span>
              <a href={lightbox.attachment.data} download={lightbox.attachment.name} className="link shrink-0">Download image</a>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
