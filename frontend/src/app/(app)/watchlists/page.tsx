"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Activity, ExternalLink, Pencil, Plus, Star, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { useApi, useQuotes } from "@/lib/hooks";
import { useToast } from "@/lib/toast";
import { cn, fmtPrice, fmtTime } from "@/lib/format";
import type { Instrument, Watchlist } from "@/lib/types";
import { DataBadge, DemoNotice, EmptyState, ErrorState, LoadingBlock, Modal, PageHeader, PriceChange, Spinner, TableWrap } from "@/components/ui";
import { Sparkline } from "@/components/charts";
import { SymbolSearch } from "@/components/wealth/SymbolSearch";

export default function WatchlistsPage() {
  const toast = useToast();
  const { data, loading, error, refetch } = useApi<{ watchlists: Watchlist[] }>("/api/watchlists");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);

  const watchlists = useMemo(() => data?.watchlists || [], [data]);
  const selected = watchlists.find((w) => w.id === selectedId) || null;

  useEffect(() => {
    if (!data) return;
    setSelectedId((prev) => (prev !== null && watchlists.some((w) => w.id === prev) ? prev : watchlists[0]?.id ?? null));
  }, [data, watchlists]);

  const symbols = useMemo(() => (selected ? selected.items.map((i) => i.symbol) : []), [selected]);
  const { quotes, dataStatus, loading: quotesLoading, error: quotesError } = useQuotes(symbols);
  const quotesList = Object.values(quotes);
  const ranked = selected
    ? [...selected.items].sort((a, b) => (quotes[b.symbol]?.change_pct ?? -Infinity) - (quotes[a.symbol]?.change_pct ?? -Infinity))
    : [];
  const best = ranked[0] ? quotes[ranked[0].symbol] : undefined;
  const worst = ranked.length > 1 ? quotes[ranked[ranked.length - 1].symbol] : undefined;

  const createWatchlist = async () => {
    const name = nameDraft.trim();
    if (!name) {
      toast.error("Enter a name for the watchlist.");
      return;
    }
    setBusy(true);
    try {
      const created = await api<Watchlist>("/api/watchlists", { method: "POST", body: { name } });
      toast.success(`Watchlist “${created.name}” created.`);
      setCreateOpen(false);
      setSelectedId(created.id);
      await refetch();
    } catch (err: any) {
      toast.error(err?.message || "Could not create the watchlist.");
    } finally {
      setBusy(false);
    }
  };

  const renameWatchlist = async () => {
    if (!selected) return;
    const name = nameDraft.trim();
    if (!name) {
      toast.error("Enter a name for the watchlist.");
      return;
    }
    setBusy(true);
    try {
      await api<Watchlist>(`/api/watchlists/${selected.id}`, { method: "PATCH", body: { name } });
      toast.success("Watchlist renamed.");
      setRenameOpen(false);
      await refetch();
    } catch (err: any) {
      toast.error(err?.message || "Could not rename the watchlist.");
    } finally {
      setBusy(false);
    }
  };

  const deleteWatchlist = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      await api(`/api/watchlists/${selected.id}`, { method: "DELETE" });
      toast.success(`Deleted “${selected.name}”.`);
      setDeleteOpen(false);
      setSelectedId(null);
      await refetch();
    } catch (err: any) {
      toast.error(err?.message || "Could not delete the watchlist.");
    } finally {
      setBusy(false);
    }
  };

  const addSymbol = async (inst: Instrument) => {
    if (!selected) return;
    setAdding(true);
    try {
      await api<Watchlist>(`/api/watchlists/${selected.id}/items`, { method: "POST", body: { symbol: inst.symbol } });
      toast.success(`${inst.symbol} added to ${selected.name}.`);
      await refetch();
    } catch (err: any) {
      toast.error(err?.message || `Could not add ${inst.symbol}.`);
    } finally {
      setAdding(false);
    }
  };

  const removeSymbol = async (symbol: string) => {
    if (!selected) return;
    try {
      await api<Watchlist>(`/api/watchlists/${selected.id}/items/${encodeURIComponent(symbol)}`, { method: "DELETE" });
      toast.success(`${symbol} removed.`);
      await refetch();
    } catch (err: any) {
      toast.error(err?.message || `Could not remove ${symbol}.`);
    }
  };

  return (
    <div>
      <PageHeader
        kicker="Wealth · Watchlists"
        title="Watchlists"
        description="Focused lists of the instruments you follow. Quotes carry their source and freshness; demo prices are labelled."
        actions={
          <button type="button" className="btn btn-primary" onClick={() => { setNameDraft(""); setCreateOpen(true); }}>
            <Plus size={15} /> New watchlist
          </button>
        }
      />

      {loading && !data ? (
        <LoadingBlock label="Loading watchlists" />
      ) : error && !data ? (
        <ErrorState message={error} onRetry={refetch} />
      ) : watchlists.length === 0 ? (
        <EmptyState
          icon={<Star size={24} />}
          title="No watchlists yet"
          message="Create a watchlist to follow indices, equities, crypto, forex and commodities in one place."
          action={
            <button type="button" className="btn btn-primary" onClick={() => { setNameDraft(""); setCreateOpen(true); }}>
              <Plus size={15} /> Create your first watchlist
            </button>
          }
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[290px_minmax(0,1fr)]">
          {/* Watchlist index */}
          <aside className="card h-fit p-2.5">
            <p className="kicker px-2 pb-2 pt-1.5">Your lists</p>
            <ul className="space-y-1">
              {watchlists.map((w) => {
                const active = w.id === selectedId;
                return (
                  <li key={w.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(w.id)}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2.5 text-left transition-colors",
                        active ? "bg-accent/12 text-ink" : "text-muted hover:bg-surface-2/60 hover:text-ink",
                      )}
                    >
                      <span className="min-w-0">
                        <span className="flex items-center gap-2">
                          <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", active ? "bg-accent" : "bg-line")} />
                          <span className="truncate text-[13px] font-medium">{w.name}</span>
                        </span>
                      </span>
                      <span className="num shrink-0 rounded-full border border-line px-2 py-0.5 text-[10.5px] text-muted">{w.items.length}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="mt-2 border-t border-line/70 px-2 pb-1 pt-2.5 text-[11px] leading-snug text-muted">
              Watchlists are private to your workspace. Alerts on these symbols can be reviewed on the calendar and notifications pages.
            </div>
          </aside>

          {/* Selected watchlist */}
          <section className="min-w-0 space-y-4">
            {selected ? (
              <>
                <div className="card p-4 sm:p-5">
                  <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                    <div className="min-w-0">
                      <p className="kicker">Watchlist</p>
                      <h2 className="mt-1 font-display text-[1.7rem] leading-tight text-ink">{selected.name}</h2>
                      <p className="mt-1 text-[12.5px] text-muted">
                        {selected.items.length} {selected.items.length === 1 ? "instrument" : "instruments"}
                        {selected.items.length > 0 && dataStatus ? (
                          <>
                            {" · "}as of {fmtTime(dataStatus.as_of)}
                            {dataStatus.has_demo ? " · includes demo data" : ""}
                          </>
                        ) : null}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" className="btn btn-sm" onClick={() => { setNameDraft(selected.name); setRenameOpen(true); }}>
                        <Pencil size={13} /> Rename
                      </button>
                      <button type="button" className="btn btn-sm btn-danger" onClick={() => setDeleteOpen(true)}>
                        <Trash2 size={13} /> Delete
                      </button>
                    </div>
                  </div>

                  <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
                    <SymbolSearch className="flex-1" onSelect={(inst) => void addSymbol(inst)} placeholder={`Add a symbol to “${selected.name}” — try BTC, NVDA, SPX…`} ariaLabel="Add symbol to watchlist" />
                    {adding && <span className="flex items-center gap-1.5 text-[12px] text-muted"><Spinner size={13} /> Adding…</span>}
                  </div>

                  {selected.items.length > 0 && (
                    <div className="mt-4 grid grid-cols-2 gap-3 border-t border-line/70 pt-3 sm:grid-cols-4">
                      <MiniStat label="Instruments" value={String(selected.items.length)} />
                      <MiniStat label="With quotes" value={`${quotesList.length}/${selected.items.length}`} />
                      <MiniStat label="Top mover" value={best ? best.symbol : "—"} sub={best ? `${best.change_pct !== null && best.change_pct !== undefined ? `${best.change_pct >= 0 ? "+" : ""}${best.change_pct.toFixed(2)}%` : "—"}` : undefined} tone={best && (best.change_pct ?? 0) >= 0 ? "up" : best ? "down" : undefined} />
                      <MiniStat label="Weakest" value={worst ? worst.symbol : "—"} sub={worst ? `${worst.change_pct !== null && worst.change_pct !== undefined ? `${worst.change_pct >= 0 ? "+" : ""}${worst.change_pct.toFixed(2)}%` : "—"}` : undefined} tone={worst && (worst.change_pct ?? 0) < 0 ? "down" : "up"} />
                    </div>
                  )}
                </div>

                {dataStatus?.has_demo && <DemoNotice>{dataStatus.note || "Some quotes in this watchlist are simulated demo data. They are marked Demo in the source column."}</DemoNotice>}
                {quotesError && <p className="rounded-lg border border-warn/30 bg-warn/5 px-3 py-2 text-[12px] text-muted">Live quotes are temporarily unavailable: {quotesError}. Rows below show cached data or a dash.</p>}

                {selected.items.length === 0 ? (
                  <EmptyState icon={<Activity size={22} />} title="This watchlist is empty" message="Use the search box above to add your first instrument. Quotes refresh automatically every 45 seconds." />
                ) : (
                  <TableWrap>
                    <table className="table-base min-w-[760px]">
                      <thead>
                        <tr>
                          <th>Instrument</th>
                          <th className="text-right">Last price</th>
                          <th className="text-right">Change</th>
                          <th className="text-center">7-day</th>
                          <th>Source</th>
                          <th className="text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selected.items.map((item) => {
                          const q = quotes[item.symbol];
                          const cls = q?.class_label || item.asset_class;
                          return (
                            <tr key={item.id}>
                              <td>
                                <Link href={`/terminal?symbol=${encodeURIComponent(item.symbol)}`} className="group inline-flex flex-col">
                                  <span className="num text-[13px] font-semibold text-ink group-hover:text-accent">{item.symbol}</span>
                                  <span className="text-[11.5px] text-muted">{item.name}</span>
                                </Link>
                                <span className="mt-1 block text-[10.5px] uppercase tracking-[0.12em] text-muted/80">{cls}</span>
                              </td>
                              <td className="num text-right text-[13px] text-ink">
                                {q ? fmtPrice(q.price, q.unit, q.asset_class) : quotesLoading ? "…" : "—"}
                                {q?.currency && q.asset_class !== "forex" && q.unit !== "%" && <span className="ml-1 text-[10px] text-muted">{q.currency}</span>}
                              </td>
                              <td className="text-right">
                                {q ? (
                                  <div className="flex flex-col items-end">
                                    <PriceChange value={q.change_pct} />
                                    {q.change !== null && q.change !== undefined && <span className="num text-[10.5px] text-muted">{q.change >= 0 ? "+" : ""}{q.change.toFixed(q.asset_class === "forex" ? 4 : 2)}</span>}
                                  </div>
                                ) : (
                                  <span className="num text-muted">—</span>
                                )}
                              </td>
                              <td className="text-center">
                                <div className="flex justify-center">{q?.sparkline && q.sparkline.length > 1 ? <Sparkline data={q.sparkline} width={92} height={28} /> : <span className="num text-[11px] text-muted">—</span>}</div>
                              </td>
                              <td>
                                {q ? <DataBadge isDemo={q.is_demo} freshnessLabel={q.freshness_label} sourceLabel={q.source_label} /> : <span className="text-[11px] text-muted">{quotesLoading ? "Loading" : "Unavailable"}</span>}
                              </td>
                              <td>
                                <div className="flex items-center justify-end gap-1">
                                  <Link href={`/terminal?symbol=${encodeURIComponent(item.symbol)}`} className="btn btn-ghost btn-sm" title={`Open ${item.symbol} in Terminal`} aria-label={`Open ${item.symbol} in Terminal`}>
                                    <ExternalLink size={13} />
                                  </Link>
                                  <button type="button" className="btn btn-ghost btn-sm hover:text-down" onClick={() => void removeSymbol(item.symbol)} title={`Remove ${item.symbol}`} aria-label={`Remove ${item.symbol} from ${selected.name}`}>
                                    <Trash2 size={13} />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </TableWrap>
                )}
              </>
            ) : (
              <LoadingBlock label="Loading watchlist" />
            )}
          </section>
        </div>
      )}

      {/* Create modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New watchlist"
        footer={
          <>
            <button type="button" className="btn" onClick={() => setCreateOpen(false)} disabled={busy}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={() => void createWatchlist()} disabled={busy}>{busy ? "Creating…" : "Create watchlist"}</button>
          </>
        }
      >
        <label className="label" htmlFor="wl-create-name">Name</label>
        <input id="wl-create-name" className="input" value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} placeholder="e.g. Macro watch, Crypto majors…" maxLength={120} autoFocus onKeyDown={(e) => { if (e.key === "Enter") void createWatchlist(); }} />
        <p className="mt-2 text-[11.5px] leading-relaxed text-muted">You can add symbols after the list is created. Names can be changed at any time.</p>
      </Modal>

      {/* Rename modal */}
      <Modal
        open={renameOpen}
        onClose={() => setRenameOpen(false)}
        title="Rename watchlist"
        footer={
          <>
            <button type="button" className="btn" onClick={() => setRenameOpen(false)} disabled={busy}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={() => void renameWatchlist()} disabled={busy}>{busy ? "Saving…" : "Save name"}</button>
          </>
        }
      >
        <label className="label" htmlFor="wl-rename-name">Name</label>
        <input id="wl-rename-name" className="input" value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} maxLength={120} autoFocus onKeyDown={(e) => { if (e.key === "Enter") void renameWatchlist(); }} />
      </Modal>

      {/* Delete confirmation */}
      <Modal
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Delete watchlist"
        footer={
          <>
            <button type="button" className="btn" onClick={() => setDeleteOpen(false)} disabled={busy}>Cancel</button>
            <button type="button" className="btn btn-danger" onClick={() => void deleteWatchlist()} disabled={busy}>{busy ? "Deleting…" : "Delete watchlist"}</button>
          </>
        }
      >
        <p className="text-[13px] leading-relaxed text-ink">
          Delete <strong>{selected?.name}</strong> and its {selected?.items.length ?? 0} tracked {selected?.items.length === 1 ? "instrument" : "instruments"}?
        </p>
        <p className="mt-2 text-[12px] leading-relaxed text-muted">Your other lists, portfolios and market data are not affected. This action cannot be undone.</p>
      </Modal>
    </div>
  );
}

function MiniStat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "up" | "down" }) {
  return (
    <div className="min-w-0">
      <p className="kicker truncate">{label}</p>
      <p className="num mt-0.5 truncate text-[15px] font-medium text-ink">{value}</p>
      {sub && <p className={cn("num text-[11px]", tone === "up" ? "up" : tone === "down" ? "down" : "text-muted")}>{sub}</p>}
    </div>
  );
}
