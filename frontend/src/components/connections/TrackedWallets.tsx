"use client";

/**
 * Tracked public addresses — read-only wallets stored server-side.
 *
 * Only a public address, chain and optional label are saved. Avel has no keys
 * for these addresses and cannot sign or move anything from them. Balances and
 * recent activity are read from public data sources, priced only when a price
 * source exists, and feed the Unified Portfolio.
 */

import { useState } from "react";
import { ExternalLink, Eye, Plus, RefreshCw, Trash2, Wallet } from "lucide-react";
import { Badge, DataBadge, EmptyState, ErrorState } from "@/components/ui";
import { ConfirmButton, Field, InlineError, Notice } from "@/components/trading/shared";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useToast } from "@/lib/toast";
import { fmtNum, fmtPrice, relativeTime } from "@/lib/format";
import { shortAddress } from "@/lib/phantom";

interface TrackedWallet {
  id: number;
  chain: string;
  chain_label: string;
  network: string;
  address: string;
  label: string;
  enabled: boolean;
  explorer_url: string;
  last_synced_at: string | null;
  created_at?: string | null;
}

interface WalletChain {
  id: string;
  label: string;
  network: string;
  native_symbol: string;
  kind: "solana" | "evm";
  explorer: string;
}

interface WalletsResponse {
  wallets: TrackedWallet[];
  chains: WalletChain[];
  max_wallets: number;
  note: string;
}

interface SnapshotAsset {
  symbol: string;
  name: string;
  mint?: string;
  contract?: string;
  quantity: number;
  decimals: number;
  price: number | null;
  price_source: string | null;
  price_is_demo: boolean;
  value: number | null;
}

interface SnapshotTx {
  signature: string;
  slot: number;
  block_time: number | null;
  err: unknown;
  explorer_url: string;
}

interface WalletSnapshot {
  chain: string;
  chain_label: string;
  network: string;
  address: string;
  explorer_url: string;
  rpc_host: string;
  source: string;
  as_of: string;
  native: SnapshotAsset;
  tokens: SnapshotAsset[];
  total_value: number;
  unpriced: string[];
  transactions: SnapshotTx[];
  transaction_note: string;
}

interface WalletView {
  wallet: TrackedWallet;
  snapshot: WalletSnapshot;
}

function usd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtQty(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs === 0) return "0";
  if (abs >= 1000) return fmtNum(value, 2);
  if (abs >= 1) return fmtNum(value, 4);
  if (abs >= 0.0001) return fmtNum(value, 6);
  return value.toExponential(4);
}

function assetKey(a: SnapshotAsset): string {
  return `${a.symbol}:${a.mint ?? a.contract ?? "native"}`;
}

export function TrackedWallets() {
  const toast = useToast();
  const walletsState = useApi<WalletsResponse>("/api/wallets", []);
  const chains = walletsState.data?.chains ?? [];
  const wallets = walletsState.data?.wallets ?? [];
  const maxWallets = walletsState.data?.max_wallets ?? 12;

  const [chain, setChain] = useState("ethereum");
  const [address, setAddress] = useState("");
  const [label, setLabel] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const viewState = useApi<WalletView>(selectedId !== null ? `/api/wallets/${selectedId}` : null, [selectedId]);
  const chainValue = chains.some((c) => c.id === chain) ? chain : chains[0]?.id ?? "ethereum";
  const selectedChain = chains.find((c) => c.id === chainValue);
  const atLimit = wallets.length >= maxWallets;

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError(null);
    if (!address.trim()) {
      setAddError("Enter a public wallet address.");
      return;
    }
    setAdding(true);
    try {
      const res = await api<{ wallet: TrackedWallet }>("/api/wallets", {
        method: "POST",
        body: { chain: chainValue, address: address.trim(), label: label.trim() },
      });
      toast.success(`Tracking ${res.wallet.label || shortAddress(res.wallet.address)} on ${res.wallet.chain_label}.`);
      setAddress("");
      setLabel("");
      setSelectedId(res.wallet.id);
      walletsState.refetch();
      window.requestAnimationFrame(() => {
        document.getElementById("tracked-wallet-view")?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    } catch (err: any) {
      setAddError(err?.message || "The address could not be saved.");
    } finally {
      setAdding(false);
    }
  };

  const remove = async (wallet: TrackedWallet) => {
    setActionError(null);
    try {
      await api(`/api/wallets/${wallet.id}`, { method: "DELETE" });
      toast.success("Tracked address removed.");
      if (selectedId === wallet.id) setSelectedId(null);
      walletsState.refetch();
    } catch (err: any) {
      setActionError(err?.message || "The address could not be removed.");
    }
  };

  const refreshAll = () => {
    walletsState.refetch();
    if (selectedId !== null) viewState.refetch();
  };

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-2xl border border-line/75 bg-surface/70">
        {/* Add address */}
        <div className="border-b border-line/70 p-5 sm:p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="kicker flex items-center gap-2">
              <Wallet size={13} className="text-accent" /> Add a public address · read-only
            </p>
            <span className="num text-[11.5px] text-muted">
              {wallets.length} / {maxWallets} saved
            </span>
          </div>
          <p className="mt-1.5 max-w-3xl text-[12px] leading-relaxed text-muted">
            Save a public Solana or EVM address to read its balances and include it in the Unified Portfolio. Avel has no keys for these addresses and cannot sign or move funds from them. Solana addresses are base58; EVM addresses are case-insensitive and stored in lowercase.
          </p>
          <form onSubmit={(e) => void add(e)} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[180px_minmax(0,1fr)_minmax(0,180px)_auto] lg:items-end">
            <Field label="Network" htmlFor="tracked-chain">
              <select id="tracked-chain" className="input" value={chainValue} onChange={(e) => setChain(e.target.value)} disabled={adding || walletsState.loading}>
                {(chains.length > 0 ? chains : [{ id: chainValue, label: "Ethereum", network: "mainnet", native_symbol: "ETH", kind: "evm" as const, explorer: "" }]).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Public address" htmlFor="tracked-address">
              <input
                id="tracked-address"
                className="input font-mono text-[12px]"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder={selectedChain?.kind === "solana" ? "Solana address (base58)" : "0x…"}
                autoComplete="off"
                spellCheck={false}
                disabled={adding || atLimit}
              />
            </Field>
            <Field label="Label (optional)" htmlFor="tracked-label">
              <input
                id="tracked-label"
                className="input"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. Long-term cold wallet"
                maxLength={80}
                autoComplete="off"
                disabled={adding || atLimit}
              />
            </Field>
            <div>
              <button type="submit" className="btn btn-primary w-full lg:w-auto" disabled={adding || atLimit || walletsState.loading}>
                <Plus size={14} /> {adding ? "Adding…" : "Track address"}
              </button>
            </div>
          </form>
          {atLimit && (
            <div className="mt-3">
              <Notice tone="warn">You have reached the limit of {maxWallets} tracked addresses. Remove one before adding another.</Notice>
            </div>
          )}
          {addError && <div className="mt-3"><InlineError message={addError} /></div>}
          {walletsState.data?.note && <p className="mt-3 text-[11.5px] leading-relaxed text-muted">{walletsState.data.note}</p>}
        </div>

        {/* Saved addresses */}
        <div className="p-5 sm:p-6">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <p className="kicker">Saved addresses {wallets.length > 0 ? `· ${wallets.length}` : ""}</p>
            <button type="button" onClick={refreshAll} disabled={walletsState.loading} className="btn btn-ghost btn-sm disabled:opacity-60">
              <RefreshCw size={13} className={walletsState.loading ? "animate-spin" : ""} /> {walletsState.loading ? "Refreshing…" : "Refresh"}
            </button>
          </div>

          {walletsState.error && wallets.length === 0 ? (
            <ErrorState message={`Tracked addresses unavailable: ${walletsState.error}`} onRetry={walletsState.refetch} />
          ) : walletsState.loading && wallets.length === 0 ? (
            <div className="space-y-2.5" aria-hidden="true">
              {[0, 1].map((i) => (
                <div key={i} className="flex items-center justify-between gap-4">
                  <div className="skeleton h-4 w-56" />
                  <div className="skeleton h-4 w-24" />
                </div>
              ))}
            </div>
          ) : wallets.length === 0 ? (
            <EmptyState
              icon={<Wallet size={24} />}
              title="No tracked addresses yet"
              message="Add a public Solana or EVM address above to read its balances and include it in your Unified Portfolio."
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-line/60">
              <table className="ed-table min-w-[620px]">
                <thead>
                  <tr>
                    <th>Address</th>
                    <th>Network</th>
                    <th>Last synced</th>
                    <th className="r">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {wallets.map((w) => (
                    <tr key={w.id} className={selectedId === w.id ? "bg-accent/[0.04]" : undefined}>
                      <td>
                        <div className="flex flex-col gap-0.5">
                          <span className="text-[12.5px] font-medium text-ink">{w.label || "Unlabelled address"}</span>
                          <span className="sym" title={w.address}>{shortAddress(w.address, 8, 6)}</span>
                        </div>
                      </td>
                      <td>
                        <Badge tone="neutral">{w.chain_label}</Badge>
                      </td>
                      <td className="whitespace-nowrap text-[12px] text-muted">
                        {w.last_synced_at ? relativeTime(w.last_synced_at) : "Not synced yet"}
                      </td>
                      <td className="r">
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <button type="button" className="btn btn-sm" onClick={() => setSelectedId(w.id)} disabled={viewState.loading && selectedId === w.id}>
                            <Eye size={13} /> View
                          </button>
                          <a href={w.explorer_url} target="_blank" rel="noopener noreferrer" className="btn btn-ghost btn-sm" title="Open this address in the block explorer">
                            Explorer <ExternalLink size={12} />
                          </a>
                          <ConfirmButton
                            onConfirm={() => remove(w)}
                            confirmLabel="Confirm remove"
                            className="btn btn-ghost btn-sm text-down"
                            title="Remove this tracked address"
                          >
                            <Trash2 size={13} /> Remove
                          </ConfirmButton>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {walletsState.error && wallets.length > 0 && <p className="mt-2 text-[11.5px] text-warn">Could not refresh tracked addresses: {walletsState.error}</p>}
          {actionError && <div className="mt-3"><InlineError message={actionError} /></div>}
        </div>
      </div>

      {/* Live read-only view */}
      {selectedId !== null && (
        <div id="tracked-wallet-view" className="scroll-mt-24">
          {viewState.error ? (
            <div className="rounded-2xl border border-line/75 bg-surface/70 p-5 sm:p-6">
              <ErrorState message={`This address could not be read: ${viewState.error}`} onRetry={viewState.refetch} />
            </div>
          ) : viewState.data && viewState.data.wallet.id === selectedId ? (
            <WalletSnapshotPanel view={viewState.data} loading={viewState.loading} onRefresh={viewState.refetch} onClose={() => setSelectedId(null)} />
          ) : (
            <div className="rounded-2xl border border-line/75 bg-surface/70 p-5 sm:p-6" aria-busy="true">
              <div className="skeleton h-3 w-40" />
              <div className="skeleton mt-3 h-8 w-48" />
              <p className="mt-4 text-[11.5px] text-muted">Reading public on-chain data…</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function WalletSnapshotPanel({
  view,
  loading,
  onRefresh,
  onClose,
}: {
  view: WalletView;
  loading: boolean;
  onRefresh: () => void;
  onClose: () => void;
}) {
  const { wallet, snapshot } = view;
  const assets = [snapshot.native, ...(snapshot.tokens ?? [])].filter(Boolean);
  const txs = snapshot.transactions ?? [];

  return (
    <div className="overflow-hidden rounded-2xl border border-line/75 bg-surface/70">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 border-b border-line/70 p-5 sm:p-6">
        <div className="min-w-0">
          <p className="kicker flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-up" /> Tracked address · Read-only
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="font-display text-[1.2rem] leading-none text-ink">{wallet.label || "Unlabelled address"}</span>
            <Badge tone="neutral">{wallet.chain_label}</Badge>
            <Badge tone="info">{snapshot.network}</Badge>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="num break-all font-mono text-[12px] text-ink" title={wallet.address}>{wallet.address}</span>
            <a href={snapshot.explorer_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11.5px] font-medium text-accent hover:underline">
              Explorer <ExternalLink size={11} />
            </a>
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
            Source: {snapshot.source} · RPC host: {snapshot.rpc_host} · As of {relativeTime(snapshot.as_of)}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button type="button" onClick={onRefresh} disabled={loading} className="btn btn-ghost btn-sm disabled:opacity-60">
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} /> {loading ? "Refreshing…" : "Refresh"}
          </button>
          <button type="button" onClick={onClose} className="btn btn-sm">
            Close
          </button>
        </div>
      </div>

      {/* Total value */}
      <div className="border-b border-line/70 p-5 sm:p-6">
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] sm:items-end">
          <div className="min-w-0">
            <p className="kicker">Tracked value · nominal USD</p>
            <p className="num mt-2 text-[1.8rem] leading-none text-ink">{usd(snapshot.total_value)}</p>
            <p className="mt-2 text-[11.5px] leading-relaxed text-muted">
              No FX conversion. Priced assets use connected market data; stablecoins may be valued at a $1 peg. Unpriced assets are excluded from this total.
            </p>
          </div>
          <div className="min-w-0 rounded-xl border border-line/60 bg-surface-2/25 px-3.5 py-3 text-[11.5px] leading-relaxed text-muted">
            <p className="flex items-start gap-1.5">
              <Wallet size={13} className="mt-0.5 shrink-0 text-accent" />
              <span>
                This is a public address saved for tracking. Avel has no private keys for it, cannot sign for it, and cannot move its assets. It is included in the Unified Portfolio as an on-chain source.
              </span>
            </p>
          </div>
        </div>
        {(snapshot.unpriced?.length ?? 0) > 0 && (
          <div className="mt-3">
            <Notice tone="warn" title="Unpriced assets">
              No price source is available for: {snapshot.unpriced.join(", ")}. They are listed below without a dollar value and are not included in the total.
            </Notice>
          </div>
        )}
      </div>

      {/* Balances */}
      <div className="border-b border-line/70 p-5 sm:p-6">
        <p className="kicker mb-3">Balances · {snapshot.chain_label}</p>
        {assets.length === 0 ? (
          <p className="text-[12.5px] text-muted">No balances were found for this address.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-line/60">
            <table className="ed-table min-w-[620px]">
              <thead>
                <tr>
                  <th>Asset</th>
                  <th className="r">Quantity</th>
                  <th className="r">Price</th>
                  <th>Price source</th>
                  <th className="r">Value (USD)</th>
                </tr>
              </thead>
              <tbody>
                {assets.map((a) => {
                  const priced = a.price !== null && a.price !== undefined && a.value !== null && a.value !== undefined;
                  return (
                    <tr key={assetKey(a)}>
                      <td>
                        <span className="sym">{a.symbol}</span>
                        <span className="ml-2 text-[11.5px] text-muted">{a.name}</span>
                      </td>
                      <td className="r num">{fmtQty(a.quantity)}</td>
                      <td className="r num">{priced ? fmtPrice(a.price) : "—"}</td>
                      <td>
                        {priced ? (
                          <DataBadge
                            isDemo={a.price_is_demo}
                            freshnessLabel={a.price_is_demo ? "Demo data" : a.price_source || "Priced"}
                            sourceLabel={a.price_source || undefined}
                          />
                        ) : (
                          <Badge tone="warn">Unpriced</Badge>
                        )}
                      </td>
                      <td className="r num">{priced ? usd(a.value) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recent transactions */}
      <div className="p-5 sm:p-6">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <p className="kicker">Recent transactions {txs.length > 0 ? `· ${txs.length}` : ""}</p>
          {snapshot.chain === "solana" && <span className="text-[11px] text-muted">Latest signatures for this address</span>}
        </div>
        {txs.length === 0 ? (
          <p className="text-[12.5px] leading-relaxed text-muted">{snapshot.transaction_note || "No recent transactions were returned for this address."}</p>
        ) : (
          <>
            <div className="overflow-x-auto rounded-xl border border-line/60">
              <table className="ed-table min-w-[520px]">
                <thead>
                  <tr>
                    <th>Status</th>
                    <th>Time</th>
                    <th>Signature</th>
                    <th className="r">Explorer</th>
                  </tr>
                </thead>
                <tbody>
                  {txs.map((tx) => {
                    const failed = Boolean(tx.err);
                    const when = tx.block_time ? new Date(tx.block_time * 1000) : null;
                    return (
                      <tr key={tx.signature}>
                        <td>
                          <Badge tone={failed ? "down" : "up"}>{failed ? "Failed" : "Success"}</Badge>
                        </td>
                        <td className="whitespace-nowrap text-[12px] text-muted" title={when ? when.toLocaleString("en-GB") : "Block time unavailable"}>
                          {when ? relativeTime(when) : "—"}
                        </td>
                        <td>
                          <span className="sym" title={tx.signature}>{shortAddress(tx.signature, 8, 8)}</span>
                        </td>
                        <td className="r">
                          <a href={tx.explorer_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11.5px] font-medium text-accent hover:underline">
                            Explorer <ExternalLink size={11} />
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {snapshot.transaction_note && <p className="mt-2.5 text-[11.5px] leading-relaxed text-muted">{snapshot.transaction_note}</p>}
          </>
        )}
      </div>
    </div>
  );
}
