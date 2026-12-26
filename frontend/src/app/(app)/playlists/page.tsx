"use client";

import { Suspense, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowUpRight, BookOpen, FlaskConical, Hash, ListMusic, Pencil, Plus, RefreshCw, Star, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useToast } from "@/lib/toast";
import type { Playlist, PlaylistItem, ResearchSummary, Strategy } from "@/lib/types";
import { PageHeader, Card, Badge, DataBadge, PriceChange, Toggle, Modal, EmptyState, ErrorState, LoadingBlock, Spinner } from "@/components/ui";
import { LineChart, Sparkline } from "@/components/charts";
import { AssetSearch } from "@/components/discovery/shared";
import { cn, fmtDate, fmtPrice, relativeTime } from "@/lib/format";

/* Decorative cover treatments — fixed brand colours, independent of the active visual mode. */
const COVERS: { id: string; label: string; gradient: string }[] = [
  { id: "pine", label: "Pine", gradient: "linear-gradient(135deg, #173A2D 0%, #2F6B55 55%, #6FA58F 100%)" },
  { id: "indigo", label: "Indigo", gradient: "linear-gradient(135deg, #1F2A52 0%, #3F5498 55%, #8796D6 100%)" },
  { id: "amber", label: "Amber", gradient: "linear-gradient(135deg, #6B4415 0%, #B9803A 55%, #E3BC7C 100%)" },
  { id: "copper", label: "Copper", gradient: "linear-gradient(135deg, #5A2E1C 0%, #A45E3B 55%, #D99E7C 100%)" },
  { id: "sand", label: "Sand", gradient: "linear-gradient(135deg, #6F6249 0%, #AE9B78 55%, #DCCDB0 100%)" },
  { id: "crimson", label: "Crimson", gradient: "linear-gradient(135deg, #511D1B 0%, #9A3B36 55%, #D4837D 100%)" },
  { id: "slate", label: "Slate", gradient: "linear-gradient(135deg, #242E38 0%, #4A5A6A 55%, #8C9BA8 100%)" },
  { id: "teal", label: "Teal", gradient: "linear-gradient(135deg, #0F3A3D 0%, #25777C 55%, #6FB4B7 100%)" },
  { id: "plum", label: "Plum", gradient: "linear-gradient(135deg, #32203F 0%, #664382 55%, #A186BB 100%)" },
  { id: "olive", label: "Olive", gradient: "linear-gradient(135deg, #383A1F 0%, #6B6E3A 55%, #A9AB72 100%)" },
];

const coverOf = (id: string) => COVERS.find((c) => c.id === id) || COVERS[0];

const KIND_META: Record<string, { label: string; icon: typeof Hash; hint: string }> = {
  asset: { label: "Asset", icon: ArrowUpRight, hint: "Tracked instrument with live, delayed or demo quote." },
  news_topic: { label: "News topic", icon: Hash, hint: "A theme to follow in the news feed." },
  research: { label: "Research", icon: BookOpen, hint: "A saved AI research report." },
  strategy: { label: "Strategy", icon: FlaskConical, hint: "A saved strategy from the Strategy Lab." },
};

interface PlaylistDraft {
  name: string;
  description: string;
  cover: string;
  followed: boolean;
}

/* ── Create / edit form ─────────────────────────────────────────────── */
function PlaylistForm({ initial, submitLabel, busy, onSubmit, onCancel }: { initial: PlaylistDraft; submitLabel: string; busy: boolean; onSubmit: (draft: PlaylistDraft) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState<PlaylistDraft>(initial);
  const [error, setError] = useState<string | null>(null);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim()) {
      setError("Give the playlist a name.");
      return;
    }
    setError(null);
    onSubmit({ ...draft, name: draft.name.trim(), description: draft.description.trim() });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label className="label" htmlFor="playlist-name">Name</label>
        <input id="playlist-name" className="input" value={draft.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} maxLength={120} placeholder="e.g. Rate-sensitive growth" autoFocus />
      </div>
      <div>
        <label className="label" htmlFor="playlist-desc">Description</label>
        <textarea id="playlist-desc" className="textarea min-h-[80px]" value={draft.description} onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))} maxLength={600} placeholder="What theme does this playlist express?" />
      </div>
      <div>
        <span className="label">Cover</span>
        <div className="grid grid-cols-5 gap-2">
          {COVERS.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setDraft((d) => ({ ...d, cover: c.id }))}
              title={c.label}
              aria-label={`Cover: ${c.label}`}
              aria-pressed={draft.cover === c.id}
              className={cn("h-9 rounded-lg transition-all", draft.cover === c.id ? "scale-[1.03] border-2 border-ink shadow-soft" : "border-2 border-transparent opacity-80 hover:opacity-100")}
              style={{ background: c.gradient }}
            />
          ))}
        </div>
        <p className="mt-1.5 text-[11px] text-muted">Selected cover: {coverOf(draft.cover).label}. Covers are decorative only.</p>
      </div>
      <div className="rounded-lg border border-line/70 px-3 py-2.5">
        <Toggle checked={draft.followed} onChange={(v) => setDraft((d) => ({ ...d, followed: v }))} label="Follow this playlist" hint="Get a notification when a member asset moves 3% or more in a day." />
      </div>
      {error && <p className="rounded-lg border border-down/30 bg-down/[0.06] px-3 py-2 text-[12.5px] text-down" role="alert">{error}</p>}
      <div className="flex items-center justify-end gap-2 border-t border-line pt-3.5">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy && <Spinner size={13} />}
          {busy ? "Saving…" : submitLabel}
        </button>
      </div>
    </form>
  );
}

/* ── Add item control ───────────────────────────────────────────────── */
const ADD_KINDS: { id: "asset" | "news_topic" | "research" | "strategy"; label: string }[] = [
  { id: "asset", label: "Asset" },
  { id: "news_topic", label: "News topic" },
  { id: "research", label: "Research" },
  { id: "strategy", label: "Strategy" },
];

function AddItemForm({ playlistId, onAdded }: { playlistId: number; onAdded: () => void }) {
  const toast = useToast();
  const [kind, setKind] = useState<"asset" | "news_topic" | "research" | "strategy">("asset");
  const [topicKey, setTopicKey] = useState("");
  const [topicLabel, setTopicLabel] = useState("");
  const [researchId, setResearchId] = useState("");
  const [strategyId, setStrategyId] = useState("");
  const [busy, setBusy] = useState(false);

  const { data: researchData, loading: researchLoading } = useApi<{ reports: ResearchSummary[] }>("/api/ai/research", [], { enabled: kind === "research" });
  const { data: strategyData, loading: strategyLoading } = useApi<{ strategies: Strategy[] }>("/api/strategies", [], { enabled: kind === "strategy" });
  const reports = researchData?.reports || [];
  const strategies = strategyData?.strategies || [];

  const add = async (payload: { kind: string; symbol: string; label?: string }): Promise<boolean> => {
    setBusy(true);
    try {
      await api(`/api/playlists/${playlistId}/items`, { method: "POST", body: payload });
      toast.success(payload.kind === "asset" ? `${payload.symbol} added to the playlist.` : "Item added to the playlist.");
      onAdded();
      return true;
    } catch (err: any) {
      toast.error(err?.message || "Could not add the item.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-dashed border-line bg-surface-2/25 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="kicker">Add to playlist</p>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Type of item to add">
          {ADD_KINDS.map((k) => (
            <button key={k.id} type="button" onClick={() => setKind(k.id)} className={cn("chip transition-colors", kind === k.id ? "chip-active" : "hover:text-ink")} aria-pressed={kind === k.id}>
              {k.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-2.5">
        {kind === "asset" && (
          <>
            <AssetSearch placeholder="Search a stock, fund, crypto, commodity or index to add…" onSelect={(hit) => void add({ kind: "asset", symbol: hit.symbol, label: hit.name })} ariaLabel="Add asset to playlist" />
            <p className="mt-1.5 text-[11px] text-muted">Selecting a result adds it immediately. Demo-labelled assets stay labelled inside the playlist.</p>
          </>
        )}

        {kind === "news_topic" && (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <label className="block flex-1">
              <span className="label">Topic key</span>
              <input className="input py-1.5 text-[12.5px]" value={topicKey} onChange={(e) => setTopicKey(e.target.value)} placeholder="e.g. ai_capex" maxLength={64} />
            </label>
            <label className="block flex-1">
              <span className="label">Display label (optional)</span>
              <input className="input py-1.5 text-[12.5px]" value={topicLabel} onChange={(e) => setTopicLabel(e.target.value)} placeholder="AI capital expenditure" maxLength={120} />
            </label>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy || !topicKey.trim()}
              onClick={async () => {
                const ok = await add({ kind: "news_topic", symbol: topicKey.trim(), label: topicLabel.trim() });
                if (ok) {
                  setTopicKey("");
                  setTopicLabel("");
                }
              }}
            >
              {busy ? <Spinner size={12} /> : <Plus size={12} />} Add topic
            </button>
          </div>
        )}

        {kind === "research" && (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <label className="block flex-1">
              <span className="label">Saved research report</span>
              <select className="select py-1.5 text-[12.5px]" value={researchId} onChange={(e) => setResearchId(e.target.value)} disabled={researchLoading || reports.length === 0}>
                <option value="">{researchLoading ? "Loading reports…" : reports.length === 0 ? "No saved research yet" : "Choose a report…"}</option>
                {reports.map((r) => (
                  <option key={r.id} value={String(r.id)}>{r.title}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy || !researchId}
              onClick={async () => {
                const rep = reports.find((r) => String(r.id) === researchId);
                const ok = await add({ kind: "research", symbol: researchId, label: rep?.title || "" });
                if (ok) setResearchId("");
              }}
            >
              {busy ? <Spinner size={12} /> : <Plus size={12} />} Add research
            </button>
          </div>
        )}

        {kind === "strategy" && (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <label className="block flex-1">
              <span className="label">Saved strategy</span>
              <select className="select py-1.5 text-[12.5px]" value={strategyId} onChange={(e) => setStrategyId(e.target.value)} disabled={strategyLoading || strategies.length === 0}>
                <option value="">{strategyLoading ? "Loading strategies…" : strategies.length === 0 ? "No saved strategies yet" : "Choose a strategy…"}</option>
                {strategies.map((s) => (
                  <option key={s.id} value={String(s.id)}>{s.name}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy || !strategyId}
              onClick={async () => {
                const st = strategies.find((s) => String(s.id) === strategyId);
                const ok = await add({ kind: "strategy", symbol: strategyId, label: st?.name || "" });
                if (ok) setStrategyId("");
              }}
            >
              {busy ? <Spinner size={12} /> : <Plus size={12} />} Add strategy
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Item row ───────────────────────────────────────────────────────── */
function ItemRow({ item, removing, onRemove }: { item: PlaylistItem; removing: boolean; onRemove: (itemId: number) => void }) {
  const meta = KIND_META[item.kind] || KIND_META.asset;
  const Icon = meta.icon;
  const q = item.quote;
  const href = item.kind === "asset" ? `/terminal?symbol=${encodeURIComponent(item.symbol)}` : item.kind === "research" ? "/research" : item.kind === "strategy" ? "/strategy" : item.kind === "news_topic" ? "/news" : undefined;

  return (
    <li className="flex items-center gap-3 py-3">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line/70 bg-surface-2/50 text-muted">
        {item.kind === "asset" ? <span className="num text-[10px] font-semibold text-ink/80">{item.symbol.slice(0, 4)}</span> : <Icon size={15} />}
      </span>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {item.kind === "asset" ? (
            <Link href={`/terminal?symbol=${encodeURIComponent(item.symbol)}`} className="num text-[13px] font-semibold text-ink transition-colors hover:text-accent">{item.symbol}</Link>
          ) : (
            <span className="truncate text-[13px] font-medium text-ink">{item.label || item.symbol}</span>
          )}
          <Badge tone="neutral">{meta.label}</Badge>
          {item.kind === "asset" && q && <DataBadge isDemo={q.is_demo} freshnessLabel={q.is_demo ? q.freshness_label || "Demo data" : q.freshness_label || "Delayed"} sourceLabel={q.source_label} />}
        </div>
        <p className="mt-0.5 truncate text-[11.5px] text-muted">
          {item.kind === "asset" ? item.label : item.kind === "news_topic" ? `News topic · ${item.symbol}` : meta.hint}
        </p>
      </div>

      {item.kind === "asset" && q && (
        <div className="hidden shrink-0 text-right sm:block">
          <span className="num block text-[13px] text-ink">{fmtPrice(q.price)}</span>
          <PriceChange value={q.change_pct} className="block text-[11.5px]" />
        </div>
      )}
      {item.kind === "asset" && q?.sparkline && q.sparkline.length > 1 && <Sparkline data={q.sparkline} width={64} height={22} className="hidden md:block" />}

      <div className="flex shrink-0 items-center gap-0.5">
        {href && (
          <Link href={href} className="btn-ghost rounded-md p-1.5" title={item.kind === "asset" ? `Open ${item.symbol} in Terminal` : `Open ${meta.label.toLowerCase()}`} aria-label={item.kind === "asset" ? `Open ${item.symbol} in Terminal` : `Open ${meta.label.toLowerCase()}`}>
            <ArrowUpRight size={14} />
          </Link>
        )}
        <button type="button" className="btn-ghost rounded-md p-1.5 hover:text-down" onClick={() => onRemove(item.id)} disabled={removing} title="Remove from playlist" aria-label={`Remove ${item.label || item.symbol} from playlist`}>
          {removing ? <Spinner size={13} /> : <Trash2 size={14} />}
        </button>
      </div>
    </li>
  );
}

/* ── Main content ───────────────────────────────────────────────────── */
function PlaylistsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const toast = useToast();
  const { data, loading, error, refetch } = useApi<{ playlists: Playlist[] }>("/api/playlists", []);
  const playlists = data?.playlists || [];

  const openParam = searchParams.get("open");
  const selected = playlists.find((p) => String(p.id) === openParam) || playlists[0] || null;

  const [createOpen, setCreateOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Playlist | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const select = (id: number) => {
    router.replace(`/playlists?open=${id}`, { scroll: false });
  };

  const createPlaylist = async (draft: PlaylistDraft) => {
    setSaving(true);
    try {
      const res = await api<Playlist>("/api/playlists", { method: "POST", body: draft });
      toast.success("Playlist created.");
      setCreateOpen(false);
      refetch();
      router.replace(`/playlists?open=${res.id}`, { scroll: false });
    } catch (err: any) {
      toast.error(err?.message || "Could not create the playlist.");
    } finally {
      setSaving(false);
    }
  };

  const editPlaylist = async (draft: PlaylistDraft) => {
    if (!selected) return;
    setSaving(true);
    try {
      await api<Playlist>(`/api/playlists/${selected.id}`, { method: "PATCH", body: draft });
      toast.success("Playlist updated.");
      setEditOpen(false);
      refetch();
    } catch (err: any) {
      toast.error(err?.message || "Could not update the playlist.");
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await api(`/api/playlists/${deleteTarget.id}`, { method: "DELETE" });
      toast.success(`“${deleteTarget.name}” deleted.`);
      setDeleteTarget(null);
      refetch();
      router.replace("/playlists", { scroll: false });
    } catch (err: any) {
      toast.error(err?.message || "Could not delete the playlist.");
    } finally {
      setSaving(false);
    }
  };

  const toggleFollow = async () => {
    if (!selected) return;
    setBusyAction("follow");
    const next = !selected.followed;
    try {
      await api<Playlist>(`/api/playlists/${selected.id}`, { method: "PATCH", body: { followed: next } });
      toast.success(next ? "Following playlist. You will be notified when a member asset moves 3% or more in a day." : "Playlist unfollowed.");
      refetch();
    } catch (err: any) {
      toast.error(err?.message || "Could not change the follow state.");
    } finally {
      setBusyAction(null);
    }
  };

  const refreshSummary = async () => {
    if (!selected) return;
    setBusyAction("summary");
    try {
      await api<Playlist>(`/api/playlists/${selected.id}/refresh-summary`, { method: "POST" });
      toast.success("Summary refreshed from the latest quotes.");
      refetch();
    } catch (err: any) {
      toast.error(err?.message || "Could not refresh the summary.");
    } finally {
      setBusyAction(null);
    }
  };

  const removeItem = async (itemId: number) => {
    if (!selected) return;
    setBusyAction(`item-${itemId}`);
    try {
      await api(`/api/playlists/${selected.id}/items/${itemId}`, { method: "DELETE" });
      toast.success("Item removed from the playlist.");
      refetch();
    } catch (err: any) {
      toast.error(err?.message || "Could not remove the item.");
    } finally {
      setBusyAction(null);
    }
  };

  const cover = selected ? coverOf(selected.cover) : COVERS[0];
  const perf = selected?.performance || null;
  const series = perf?.series || [];
  const seriesData = series.map((v, i) => ({ x: i, y: v }));
  const totalItems = playlists.reduce((acc, p) => acc + p.items.length, 0);
  const followedCount = playlists.filter((p) => p.followed).length;

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Market playlists"
        title="Curated market themes"
        description="Bundles of assets, news topics, research and strategies you can follow. Follow a playlist to get notified when one of its assets makes a large daily move. Summaries are rule-based and never recommendations."
        actions={
          <>
            <button type="button" className="btn btn-sm" onClick={refetch} disabled={loading} aria-label="Refresh playlists">
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setCreateOpen(true)}>
              <Plus size={14} /> New playlist
            </button>
          </>
        }
      />

      {loading && !data && <LoadingBlock label="Loading playlists" />}
      {error && !data && <ErrorState message={`Could not load playlists: ${error}`} onRetry={refetch} />}

      {data && playlists.length === 0 && (
        <EmptyState
          icon={<ListMusic size={24} />}
          title="No playlists yet"
          message="Create a playlist to group assets around a theme — for example rate-sensitive growth, energy or digital assets — and follow it for daily move notifications."
          action={<button type="button" className="btn btn-primary btn-sm" onClick={() => setCreateOpen(true)}><Plus size={14} /> Create your first playlist</button>}
        />
      )}

      {data && playlists.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted">
            <span><span className="num font-medium text-ink">{playlists.length}</span> playlist{playlists.length === 1 ? "" : "s"}</span>
            <span><span className="num">{totalItems}</span> items in total</span>
            <span><span className="num">{followedCount}</span> followed</span>
            <span className="ml-auto hidden sm:inline">Followed playlists generate at most one alert per asset per day when it moves ≥ 3%.</span>
          </div>

          <div className="grid items-start gap-5 lg:grid-cols-[312px_minmax(0,1fr)]">
            {/* Playlist index */}
            <div className="space-y-2.5 lg:sticky lg:top-[74px] lg:max-h-[calc(100vh-96px)] lg:overflow-y-auto lg:pr-1">
              {playlists.map((pl) => {
                const isSel = selected?.id === pl.id;
                const c = coverOf(pl.cover);
                return (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => select(pl.id)}
                    aria-current={isSel ? "true" : undefined}
                    className={cn("block w-full overflow-hidden rounded-xl border bg-surface text-left transition-all duration-200", isSel ? "border-accent/60 shadow-lift" : "border-line hover:-translate-y-0.5 hover:border-accent/30 hover:shadow-soft")}
                  >
                    <div className="h-1.5 w-full" style={{ background: c.gradient }} />
                    <div className="p-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-display text-[1.05rem] leading-snug text-ink">{pl.name}</p>
                        {pl.followed && <Star size={13} className="mt-1 shrink-0 fill-current text-accent-2" aria-label="Followed" />}
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-muted">{pl.description || "No description yet."}</p>
                      <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
                        <span>{pl.items.length} item{pl.items.length === 1 ? "" : "s"}</span>
                        {pl.performance && pl.performance.count > 0 && pl.performance.avg_change_pct !== null && (
                          <>
                            <span className="text-muted/50">·</span>
                            <PriceChange value={pl.performance.avg_change_pct} className="text-[11px]" />
                            <span>avg 1D</span>
                            {pl.performance.has_demo && <DataBadge isDemo freshnessLabel="Includes demo" />}
                          </>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Detail */}
            {selected && (
              <div key={selected.id} className="min-w-0 animate-fade-up space-y-4">
                {/* Cover header */}
                <Card className="overflow-hidden">
                  <div className="relative px-5 pb-5 pt-5 md:px-6 md:pb-6 md:pt-6" style={{ background: cover.gradient }}>
                    <div
                      className="pointer-events-none absolute inset-0 opacity-70"
                      style={{ backgroundImage: "radial-gradient(circle at 86% 14%, rgba(255,255,255,0.32), transparent 42%), radial-gradient(circle at 6% 96%, rgba(0,0,0,0.28), transparent 52%)" }}
                      aria-hidden="true"
                    />
                    <div className="relative flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
                      <div className="min-w-0 max-w-2xl text-white">
                        <p className="text-[10.5px] font-semibold uppercase tracking-[0.2em] text-white/75">Playlist · {cover.label}</p>
                        <h2 className="mt-1.5 font-display text-[1.9rem] leading-[1.08] tracking-[-0.01em] drop-shadow-sm md:text-[2.15rem]">{selected.name}</h2>
                        <p className="mt-2 text-[13px] leading-relaxed text-white/85">{selected.description || "No description yet. Use Edit to explain the theme behind this playlist."}</p>
                        <div className="mt-3.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="rounded-full border border-white/20 bg-black/20 px-2.5 py-1 text-white/90 backdrop-blur">{selected.items.length} item{selected.items.length === 1 ? "" : "s"}</span>
                          <span className="rounded-full border border-white/20 bg-black/20 px-2.5 py-1 text-white/90 backdrop-blur">{selected.followed ? "Following" : "Not followed"}</span>
                          {selected.updated_at && <span className="rounded-full border border-white/20 bg-black/20 px-2.5 py-1 text-white/90 backdrop-blur">Updated {relativeTime(selected.updated_at)}</span>}
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void toggleFollow()}
                          disabled={busyAction !== null}
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium text-white backdrop-blur transition-colors disabled:opacity-60",
                            selected.followed ? "border-white/35 bg-white/25 hover:bg-white/30" : "border-white/25 bg-black/20 hover:bg-black/30",
                          )}
                        >
                          {busyAction === "follow" ? <Spinner size={13} className="text-white" /> : <Star size={13} className={selected.followed ? "fill-current" : ""} />}
                          {selected.followed ? "Following" : "Follow"}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditOpen(true)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-black/20 px-3 py-2 text-xs font-medium text-white backdrop-blur transition-colors hover:bg-black/30"
                        >
                          <Pencil size={13} /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(selected)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-black/20 px-3 py-2 text-xs font-medium text-white backdrop-blur transition-colors hover:bg-black/30"
                          aria-label={`Delete ${selected.name}`}
                        >
                          <Trash2 size={13} /> Delete
                        </button>
                      </div>
                    </div>
                  </div>
                </Card>

                {/* Summary + performance */}
                <div className="grid gap-4 xl:grid-cols-12">
                  <Card className="p-5 xl:col-span-7">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="kicker">Avel Trading Pannel summary</p>
                        <h3 className="mt-0.5 font-display text-[1.2rem] leading-tight text-ink">What this playlist holds</h3>
                      </div>
                      <button type="button" className="btn btn-sm shrink-0" onClick={() => void refreshSummary()} disabled={busyAction !== null} title="Regenerate the summary from current quotes and items">
                        {busyAction === "summary" ? <Spinner size={13} /> : <RefreshCw size={13} />} Refresh
                      </button>
                    </div>
                    <p className="mt-3 whitespace-pre-line text-[13.5px] leading-relaxed text-ink/85">{selected.ai_summary || "No summary yet. Refresh to generate one from the current member items and quotes."}</p>
                    <p className="mt-3 border-t border-line/60 pt-2.5 text-[11px] leading-relaxed text-muted">
                      Rule-based summary generated from member items and available quotes. Not a recommendation or forecast. Quotes shown here are not a continuous index.
                    </p>
                  </Card>

                  <Card className="p-5 xl:col-span-5">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="kicker">Performance snapshot</p>
                        <h3 className="mt-0.5 font-display text-[1.2rem] leading-tight text-ink">Average daily move</h3>
                      </div>
                      {perf && perf.has_demo && <DataBadge isDemo freshnessLabel="Includes demo data" />}
                    </div>

                    {perf && perf.count > 0 ? (
                      <>
                        <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
                          <div>
                            <PriceChange value={perf.avg_change_pct} className="text-[2rem] leading-none" />
                            <p className="mt-1 text-[11.5px] text-muted">Equal-weighted 1-day change across {perf.count} priced asset{perf.count === 1 ? "" : "s"}</p>
                          </div>
                          <div className="text-right text-[11.5px] leading-relaxed">
                            {(perf.leaders || []).length > 0 && (
                              <p className="text-muted">Leaders: {perf.leaders.map((l, i) => (
                                <span key={l.symbol}>
                                  {i > 0 ? ", " : ""}
                                  <Link href={`/terminal?symbol=${encodeURIComponent(l.symbol)}`} className="num font-medium text-ink hover:text-accent">{l.symbol}</Link>
                                  <span className={cn("num ml-1", (l.change_pct ?? 0) >= 0 ? "up" : "down")}>{l.change_pct !== null && l.change_pct !== undefined ? `${l.change_pct > 0 ? "+" : ""}${Number(l.change_pct).toFixed(2)}%` : "—"}</span>
                                </span>
                              ))}
                            </p>
                            )}
                            {(perf.laggards || []).length > 0 && (
                              <p className="text-muted">Laggards: {perf.laggards.map((l, i) => (
                                <span key={l.symbol}>
                                  {i > 0 ? ", " : ""}
                                  <Link href={`/terminal?symbol=${encodeURIComponent(l.symbol)}`} className="num font-medium text-ink hover:text-accent">{l.symbol}</Link>
                                  <span className={cn("num ml-1", (l.change_pct ?? 0) >= 0 ? "up" : "down")}>{l.change_pct !== null && l.change_pct !== undefined ? `${l.change_pct > 0 ? "+" : ""}${Number(l.change_pct).toFixed(2)}%` : "—"}</span>
                                </span>
                              ))}
                            </p>
                            )}
                          </div>
                        </div>

                        {seriesData.length >= 2 && (
                          <div className="mt-4">
                            <p className="kicker mb-1">Average normalised 7-day path (start = 100)</p>
                            <LineChart
                              data={seriesData}
                              height={150}
                              showYAxis={false}
                              formatValue={(v) => v.toFixed(2)}
                              formatX={(x) => {
                                const i = Number(x);
                                if (i === 0) return "7d start";
                                if (i === seriesData.length - 1) return "now";
                                return `${seriesData.length - 1 - i}d ago`;
                              }}
                            />
                          </div>
                        )}
                        <p className="mt-2.5 text-[11px] leading-relaxed text-muted">{perf.sparkline_basis || "Average normalised 7-day sparkline of assets with sparkline data (start = 100)."}</p>
                      </>
                    ) : (
                      <p className="mt-3 text-[12.5px] leading-relaxed text-muted">None of the assets in this playlist have a priced quote right now, so there is no performance snapshot to show.</p>
                    )}
                  </Card>
                </div>

                {/* Items */}
                <Card className="p-5">
                  <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <p className="kicker">Contents</p>
                      <h3 className="mt-0.5 font-display text-[1.25rem] leading-tight text-ink">Holdings &amp; references</h3>
                      <p className="mt-1 text-[12px] text-muted">Assets, news topics, research and strategies grouped under this theme.</p>
                    </div>
                  </div>

                  <AddItemForm key={selected.id} playlistId={selected.id} onAdded={refetch} />

                  {selected.items.length === 0 ? (
                    <p className="mt-4 rounded-xl border border-dashed border-line px-4 py-6 text-center text-[12.5px] text-muted">This playlist is empty. Add an asset above, or attach a news topic, research report or strategy.</p>
                  ) : (
                    <ul className="mt-3 divide-y divide-line/60">
                      {selected.items.map((item) => (
                        <ItemRow key={item.id} item={item} removing={busyAction === `item-${item.id}`} onRemove={(id) => void removeItem(id)} />
                      ))}
                    </ul>
                  )}

                  <p className="mt-3 text-[11px] leading-relaxed text-muted">
                    Assets with an amber badge carry simulated demo quotes. News topics link to the news feed; research and strategy items link to their workspaces. A playlist is a watch collection, not a portfolio or a recommendation.
                  </p>
                </Card>

                <p className="text-[11px] leading-relaxed text-muted">Created {fmtDate(selected.created_at)}{selected.updated_at ? ` · last updated ${fmtDate(selected.updated_at, { withTime: true })}` : ""}. Followed playlists are evaluated by the background worker and notify you at most once per asset per day for moves of 3% or more.</p>
              </div>
            )}
          </div>
        </>
      )}

      {/* Create modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="New playlist">
        {createOpen && <PlaylistForm initial={{ name: "", description: "", cover: "pine", followed: false }} submitLabel="Create playlist" busy={saving} onSubmit={(d) => void createPlaylist(d)} onCancel={() => setCreateOpen(false)} />}
      </Modal>

      {/* Edit modal */}
      <Modal open={editOpen} onClose={() => setEditOpen(false)} title={selected ? `Edit “${selected.name}”` : "Edit playlist"}>
        {editOpen && selected && (
          <PlaylistForm
            initial={{ name: selected.name, description: selected.description || "", cover: coverOf(selected.cover).id, followed: selected.followed }}
            submitLabel="Save changes"
            busy={saving}
            onSubmit={(d) => void editPlaylist(d)}
            onCancel={() => setEditOpen(false)}
          />
        )}
      </Modal>

      {/* Delete confirmation */}
      <Modal
        open={deleteTarget !== null}
        onClose={() => { if (!saving) setDeleteTarget(null); }}
        title="Delete playlist?"
        footer={
          <>
            <button type="button" className="btn" onClick={() => setDeleteTarget(null)} disabled={saving}>Cancel</button>
            <button type="button" className="btn btn-danger" onClick={() => void confirmDelete()} disabled={saving}>{saving ? "Deleting…" : "Delete playlist"}</button>
          </>
        }
      >
        <p className="text-[13px] leading-relaxed text-ink">
          Delete <span className="font-medium">“{deleteTarget?.name}”</span> and its {deleteTarget?.items.length ?? 0} item{deleteTarget?.items.length === 1 ? "" : "s"}?
        </p>
        <p className="mt-2 text-[12.5px] leading-relaxed text-muted">The underlying assets, research reports and strategies are not deleted — only this playlist and its grouping.</p>
      </Modal>
    </div>
  );
}

export default function PlaylistsPage() {
  return (
    <Suspense fallback={<LoadingBlock label="Loading playlists" />}>
      <PlaylistsContent />
    </Suspense>
  );
}
