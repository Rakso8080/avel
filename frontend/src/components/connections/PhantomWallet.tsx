"use client";

/**
 * Phantom wallet panel — non-custodial integration.
 *
 * States: detecting → absent (Phantom not installed) → disconnected (provider
 * found, needs approval) → connected (reads public on-chain data from the
 * Solana mainnet-beta RPC). Partial RPC failures degrade per section with an
 * honest warning and Retry; balances are never invented.
 *
 * Sending SOL: the browser builds the transaction, the user reviews network,
 * destination, amount and fee, and Phantom shows its own approval screen and
 * signs. Avel never sees a seed phrase or private key and cannot sign by itself.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Unplug,
  Wallet,
} from "lucide-react";
import { Badge, DataBadge, ErrorState } from "@/components/ui";
import { useApi } from "@/lib/hooks";
import { useScreenReporter } from "@/lib/screen";
import type { Quote } from "@/lib/types";
import { cn, fmtDate, fmtNum, relativeTime } from "@/lib/format";
import {
  parseSolAmount,
  prepareSolTransfer,
  sendPreparedSolTransfer,
  validateSolanaAddress,
  waitForSolanaSignature,
  type PreparedSolTransfer,
  type SolTransferOutcome,
} from "@/lib/walletTx";
import {
  PHANTOM_DOWNLOAD_URL,
  SOLANA_NETWORK_LABEL,
  TOKEN_PROGRAM_ID,
  copyText,
  errorText,
  getPhantomProvider,
  lamportsToSol,
  parseSignatures,
  parseTokenAccounts,
  removeProviderListener,
  rpcCall,
  shortAddress,
  solscanAccountUrl,
  solscanTxUrl,
  type PhantomProvider,
  type RpcBalanceResult,
  type TokenHolding,
  type WalletTx,
} from "@/lib/phantom";

type Phase = "detecting" | "absent" | "disconnected" | "connecting" | "connected";

interface SectionErrors {
  sol?: string;
  tokens?: string;
  txs?: string;
}

function fmtUsd(value: number): string {
  const digits = value > 0 && value < 1 ? 4 : 2;
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

function fmtTokenAmount(amount: number): string {
  if (amount >= 1000) return fmtNum(amount, 2);
  if (amount < 1) return fmtNum(amount, 6);
  return fmtNum(amount, 4);
}

function CopyButton({
  onCopy,
  copied,
  label,
  className = "",
}: {
  onCopy: () => void;
  copied: boolean;
  label: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onCopy}
      aria-label={label}
      title={copied ? "Copied" : label}
      className={cn(
        "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-line/70 text-muted transition-colors hover:border-accent/50 hover:text-ink",
        copied && "border-up/40 text-up",
        className,
      )}
    >
      {copied ? <Check size={12} /> : <Copy size={12} />}
    </button>
  );
}

function InlineWarning({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 text-[11.5px] leading-snug text-warn" role="status">
      <AlertTriangle size={12} className="mt-0.5 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

function SkeletonRows({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2.5" aria-hidden="true">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center justify-between gap-4">
          <div className="skeleton h-3 w-28" />
          <div className="skeleton h-3 w-20" />
        </div>
      ))}
    </div>
  );
}

const PREVIEW_ITEMS: { title: string; body: string }[] = [
  { title: "Wallet address", body: "Public key only, shortened with a copy control." },
  { title: "SOL balance", body: "Native balance read from Solana mainnet-beta through a public RPC." },
  { title: "Token accounts", body: "SPL tokens with a non-zero balance. Tokens without a price source are listed without a dollar value." },
  { title: "Send SOL", body: "You review the network, destination, amount and fee, then approve and sign inside Phantom. Avel never signs by itself." },
  { title: "Recent transactions", body: "The last 10 signatures with success or failure status and Solscan links." },
];

export function PhantomWallet() {
  const [phase, setPhase] = useState<Phase>("detecting");
  const [address, setAddress] = useState<string | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [sendOpen, setSendOpen] = useState(false);

  const [sol, setSol] = useState<number | null>(null);
  const [tokens, setTokens] = useState<TokenHolding[] | null>(null);
  const [txs, setTxs] = useState<WalletTx[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [sectionErrors, setSectionErrors] = useState<SectionErrors>({});
  const [dataError, setDataError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const providerRef = useRef<PhantomProvider | null>(null);
  const requestRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);

  const loadWallet = useCallback(async (addr: string) => {
    const reqId = ++requestRef.current;
    setLoading(true);
    setDataError(null);
    setSectionErrors({});
    const results = await Promise.allSettled([
      rpcCall<RpcBalanceResult>("getBalance", [addr]),
      rpcCall<unknown>("getTokenAccountsByOwner", [addr, { programId: TOKEN_PROGRAM_ID }, { encoding: "jsonParsed" }]),
      rpcCall<unknown>("getSignaturesForAddress", [addr, { limit: 10 }]),
    ]);
    if (reqId !== requestRef.current) return;

    const errs: SectionErrors = {};
    let okCount = 0;
    const [balRes, tokRes, txRes] = results;

    if (balRes.status === "fulfilled") {
      okCount += 1;
      setSol(lamportsToSol(balRes.value?.value ?? 0));
    } else {
      setSol(null);
      errs.sol = errorText(balRes.reason);
    }
    if (tokRes.status === "fulfilled") {
      okCount += 1;
      setTokens(parseTokenAccounts(tokRes.value));
    } else {
      setTokens(null);
      errs.tokens = errorText(tokRes.reason);
    }
    if (txRes.status === "fulfilled") {
      okCount += 1;
      setTxs(parseSignatures(txRes.value));
    } else {
      setTxs(null);
      errs.txs = errorText(txRes.reason);
    }
    setSectionErrors(errs);
    if (okCount === 0) {
      setDataError("The Solana RPC is unreachable right now, so no wallet data could be read. Nothing is shown rather than guessed.");
    }
    setLoading(false);
  }, []);

  /* Detect the provider and attempt a silent, trust-scoped reconnect. */
  useEffect(() => {
    let alive = true;
    const provider = getPhantomProvider();
    providerRef.current = provider;
    if (!provider) {
      setPhase("absent");
      return () => {
        alive = false;
      };
    }

    const applyAddress = (next: string | null) => {
      if (!alive) return;
      if (next) {
        setAddress(next);
        setPhase("connected");
        void loadWallet(next);
      } else {
        requestRef.current += 1;
        setAddress(null);
        setSol(null);
        setTokens(null);
        setTxs(null);
        setSectionErrors({});
        setDataError(null);
        setPhase("disconnected");
      }
    };

    const onDisconnect = () => {
      if (!alive) return;
      requestRef.current += 1;
      setAddress(null);
      setSol(null);
      setTokens(null);
      setTxs(null);
      setSectionErrors({});
      setDataError(null);
      setPhase("disconnected");
    };

    const onAccountChanged = (publicKey: unknown) => {
      if (!alive) return;
      const next = publicKey && typeof (publicKey as { toString?: unknown }).toString === "function" ? String(publicKey) : null;
      if (next) applyAddress(next);
      else onDisconnect();
    };

    provider.on?.("disconnect", onDisconnect);
    provider.on?.("accountChanged", onAccountChanged);

    (async () => {
      try {
        const res = await provider.connect({ onlyIfTrusted: true });
        const pk = res?.publicKey?.toString?.() ?? provider.publicKey?.toString?.() ?? null;
        if (!alive) return;
        if (pk) applyAddress(pk);
        else setPhase("disconnected");
      } catch {
        /* Not trusted yet — expected until the user presses Connect. */
        if (alive) setPhase("disconnected");
      }
    })();

    return () => {
      alive = false;
      removeProviderListener(provider, "disconnect", onDisconnect);
      removeProviderListener(provider, "accountChanged", onAccountChanged);
    };
  }, [loadWallet]);

  /* Clear any pending "copied" timeout on unmount. */
  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    },
    [],
  );

  const connect = async () => {
    const provider = providerRef.current ?? getPhantomProvider();
    if (!provider) {
      setPhase("absent");
      return;
    }
    setConnectError(null);
    setPhase("connecting");
    try {
      const res = await provider.connect();
      const pk = res?.publicKey?.toString?.() ?? provider.publicKey?.toString?.() ?? null;
      if (!pk) throw new Error("Phantom did not return a public key.");
      setAddress(pk);
      setPhase("connected");
      await loadWallet(pk);
    } catch (err) {
      setConnectError(errorText(err));
      setPhase("disconnected");
    }
  };

  const disconnect = async () => {
    const provider = providerRef.current;
    setConnectError(null);
    try {
      await provider?.disconnect?.();
    } catch (err) {
      setConnectError(errorText(err));
    }
    requestRef.current += 1;
    setAddress(null);
    setSol(null);
    setTokens(null);
    setTxs(null);
    setSectionErrors({});
    setDataError(null);
    setPhase("disconnected");
  };

  const refresh = () => {
    if (address) void loadWallet(address);
  };

  const copy = async (key: string, value: string) => {
    const ok = await copyText(value);
    if (!ok) return;
    setCopied(key);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied((cur) => (cur === key ? null : cur)), 1700);
  };

  /* SOL market quote (used only for valuation of SOL; tokens stay unpriced when no source exists). */
  const quoteState = useApi<{ quote: Quote }>(phase === "connected" && address ? "/api/market/quote/SOL" : null, [phase, address], {
    refreshMs: 60000,
  });
  const solQuote = quoteState.data?.quote && !quoteState.data.quote.error ? quoteState.data.quote : null;
  const solPrice = solQuote && typeof solQuote.price === "number" && Number.isFinite(solQuote.price) ? solQuote.price : null;
  const solUsd = sol !== null && solPrice !== null ? sol * solPrice : null;

  const analyzeWithAi = () => {
    if (phase !== "connected") return;
    window.dispatchEvent(
      new CustomEvent("avel:assistant", {
        detail: {
          prompt: "Analyze my Phantom wallet holdings and recent on-chain activity. Use the wallet context.",
          auto: false,
        },
      }),
    );
  };

  /* Screen Intelligence: expose a compact, structured summary (never keys or signatures). */
  const screenPatch = useMemo(() => {
    if (phase !== "connected" || !address) return null;
    const solText = sol !== null ? `${fmtNum(sol, 4)} SOL` : "SOL balance unavailable";
    const tokenText = tokens ? `${tokens.length} token account${tokens.length === 1 ? "" : "s"}` : "token accounts unavailable";
    const txText = txs ? `${txs.length} recent transaction${txs.length === 1 ? "" : "s"}` : "transactions unavailable";
    return {
      visualization: "Phantom wallet (non-custodial)",
      symbols: ["SOL"],
      note: `Wallet ${shortAddress(address)}: ${solText}, ${tokenText}, ${txText}; non-custodial`,
    };
  }, [phase, address, sol, tokens, txs]);
  useScreenReporter("phantom-wallet", screenPatch);

  /* ── Detecting ─────────────────────────────────────────────────────────── */
  if (phase === "detecting") {
    return (
      <div className="rounded-2xl border border-line/75 bg-surface/70 p-6 sm:p-8" aria-busy="true">
        <div className="skeleton h-3 w-36" />
        <div className="skeleton mt-4 h-7 w-72 max-w-full" />
        <div className="skeleton mt-4 h-3 w-full max-w-xl" />
        <div className="skeleton mt-2 h-3 w-2/3 max-w-md" />
        <p className="mt-5 text-[11.5px] text-muted">Looking for the Phantom provider in this browser…</p>
      </div>
    );
  }

  /* ── Absent ────────────────────────────────────────────────────────────── */
  if (phase === "absent") {
    return (
      <div className="overflow-hidden rounded-2xl border border-line/75 bg-surface/70">
        <div className="grid gap-0 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
          <div className="min-w-0 p-5 sm:p-7 lg:p-8">
            <p className="kicker flex items-center gap-2">
              <Wallet size={13} className="text-muted" /> Not detected in this browser
            </p>
            <h3 className="ed-headline mt-2.5 text-[1.5rem] sm:text-[1.75rem]">Phantom was not found in this browser</h3>
            <p className="mt-3 max-w-xl text-[13px] leading-relaxed text-muted">
              Avel connects through Phantom&apos;s injected provider (Wallet Standard-compatible). Install the Phantom browser extension, reload this page, then choose{" "}
              <span className="font-medium text-ink">Connect Phantom</span>. Avel never asks for your seed phrase or private keys.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <a href={PHANTOM_DOWNLOAD_URL} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-sm">
                <ExternalLink size={13} /> Install Phantom
              </a>
              <button type="button" onClick={() => window.location.reload()} className="btn btn-sm">
                <RefreshCw size={13} /> Re-check after install
              </button>
            </div>
            <p className="mt-4 max-w-xl text-[11.5px] leading-relaxed text-muted">
              Detection runs only in your browser. No wallet data is requested from Avel servers, and no fake balances are shown while Phantom is missing.
            </p>
          </div>
          <div className="min-w-0 border-t border-line/70 bg-surface-2/30 p-5 sm:p-7 lg:border-l lg:border-t-0 lg:p-8">
            <p className="kicker">What appears once connected</p>
            <ul className="mt-3">
              {PREVIEW_ITEMS.map((item) => (
                <li key={item.title} className="border-b border-line/55 py-3 last:border-b-0">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-[12.5px] font-medium text-ink">{item.title}</span>
                    <span className="num text-[12px] text-muted">—</span>
                  </div>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-muted">{item.body}</p>
                </li>
              ))}
            </ul>
            <p className="mt-4 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted">
              <ShieldCheck size={13} className="mt-0.5 shrink-0 text-accent" />
              Non-custodial. Your keys stay in Phantom. Balances are read-only; a SOL transfer is signed only after you approve it inside Phantom.
            </p>
          </div>
        </div>
      </div>
    );
  }

  /* ── Disconnected / connecting ─────────────────────────────────────────── */
  if (phase === "disconnected" || phase === "connecting") {
    const connecting = phase === "connecting";
    return (
      <div className="rounded-2xl border border-line/75 bg-surface/70 p-5 sm:p-7 lg:p-8">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
          <div className="min-w-0">
            <p className="kicker flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-up" /> Phantom detected · Not connected
            </p>
            <h3 className="ed-headline mt-2.5 text-[1.5rem] sm:text-[1.75rem]">Connect your Phantom wallet</h3>
            <p className="mt-3 max-w-2xl text-[13px] leading-relaxed text-muted">
              Avel will ask Phantom for your public address so it can read your SOL balance, token accounts and recent transactions from Solana mainnet-beta. You can also prepare a SOL transfer: Phantom shows its own approval screen and signs it. Avel never requests your seed phrase or private keys.
            </p>
            {connectError && (
              <div className="mt-4 flex max-w-xl items-start gap-2 rounded-xl border border-down/25 bg-down/5 px-4 py-3 text-[12.5px] leading-relaxed text-ink" role="alert">
                <AlertTriangle size={14} className="mt-0.5 shrink-0 text-down" />
                <div>
                  <p className="font-medium">Phantom did not connect</p>
                  <p className="mt-0.5 break-words text-muted">{connectError}</p>
                </div>
              </div>
            )}
          </div>
          <div className="flex flex-col gap-2.5 sm:flex-row lg:flex-col lg:items-stretch">
            <button type="button" onClick={connect} disabled={connecting} className="btn btn-primary btn-sm justify-center disabled:opacity-60">
              <Wallet size={14} className={connecting ? "animate-pulse" : ""} />
              {connecting ? "Waiting for Phantom…" : "Connect Phantom"}
            </button>
            <a href="https://phantom.app/" target="_blank" rel="noopener noreferrer" className="btn btn-sm justify-center">
              About Phantom <ExternalLink size={12} />
            </a>
          </div>
        </div>
        <p className="mt-5 flex items-start gap-1.5 border-t border-line/60 pt-4 text-[11.5px] leading-relaxed text-muted">
          <ShieldCheck size={13} className="mt-0.5 shrink-0 text-accent" />
          Non-custodial. No seed phrase, no private keys. Reading is read-only; every transfer needs your approval and signature inside Phantom.
        </p>
      </div>
    );
  }

  /* ── Connected ─────────────────────────────────────────────────────────── */
  const tokenList = tokens ?? [];
  const unpricedCount = tokenList.length;
  const solValued = sol !== null && solPrice !== null;
  const valuedCount = solValued ? 1 : 0;
  const coverageTotal = valuedCount + unpricedCount;
  const coverageValuationNote = !solQuote
    ? "No SOL price quote is available from the connected price sources right now."
    : solQuote.is_demo
      ? "The SOL price comes from a simulated demo quote."
      : `The SOL price comes from ${solQuote.source_label || "a market data provider"} and may be delayed.`;
  const hasAnyData = sol !== null || tokens !== null || txs !== null;

  return (
    <div className="overflow-hidden rounded-2xl border border-line/75 bg-surface/70">
      {/* Wallet header */}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 border-b border-line/70 p-5 sm:p-6">
        <div className="min-w-0">
          <p className="kicker flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-up" /> Phantom connected · Non-custodial
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="num break-all font-mono text-[13.5px] font-semibold tracking-tight text-ink" title={address || undefined}>
              {address ? shortAddress(address, 6, 6) : "—"}
            </span>
            {address && (
              <CopyButton onCopy={() => void copy("addr", address)} copied={copied === "addr"} label="Copy wallet address" />
            )}
            <Badge tone="neutral" title="Avel reads public mainnet-beta data through a public RPC.">
              {SOLANA_NETWORK_LABEL}
            </Badge>
            <Badge tone="up">Signing in Phantom</Badge>
          </div>
          {address && (
            <a
              href={solscanAccountUrl(address)}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1.5 inline-flex items-center gap-1 text-[11.5px] font-medium text-accent hover:underline"
            >
              View account on Solscan <ExternalLink size={11} />
            </a>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" onClick={() => setSendOpen((v) => !v)} className={cn("btn btn-sm", sendOpen && "border-accent/50 text-accent")} aria-expanded={sendOpen} title="Prepare a SOL transfer for approval in Phantom">
            <Send size={13} /> {sendOpen ? "Hide send" : "Send SOL"}
          </button>
          <button type="button" onClick={refresh} disabled={loading} className="btn btn-ghost btn-sm disabled:opacity-60" title="Read the latest on-chain data">
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} /> {loading ? "Refreshing…" : "Refresh"}
          </button>
          <button type="button" onClick={() => void disconnect()} className="btn btn-sm">
            <Unplug size={13} /> Disconnect
          </button>
        </div>
      </div>

      {/* Safety line */}
      <div className="flex flex-wrap items-start gap-x-4 gap-y-1 border-b border-line/60 bg-surface-2/25 px-5 py-3 text-[11.5px] leading-relaxed text-muted sm:px-6">
        <p className="flex items-start gap-1.5">
          <ShieldCheck size={13} className="mt-0.5 shrink-0 text-accent" />
          Non-custodial. Avel never signs by itself: every transfer needs your approval in Phantom.
        </p>
        <p className="text-muted/90">Public on-chain data via a public Solana RPC. No seed phrase or private keys are requested or stored.</p>
      </div>

      {/* Send SOL (user-approved in Phantom) */}
      {sendOpen && address && (
        <SolSendPanel
          provider={providerRef.current}
          address={address}
          sol={sol}
          solPrice={solPrice}
          onSent={() => void loadWallet(address)}
        />
      )}

      {dataError && (
        <div className="border-b border-line/70 p-5 sm:p-6">
          <ErrorState message={dataError} onRetry={refresh} />
        </div>
      )}

      {/* Balance metrics */}
      {!dataError && (
        <div className="grid grid-cols-1 border-b border-line/70 sm:grid-cols-3 sm:divide-x sm:divide-line/60">
          <div className="min-w-0 p-5 sm:p-6">
            <p className="kicker">SOL balance</p>
            {sol === null && loading ? (
              <div className="mt-3 space-y-2">
                <div className="skeleton h-7 w-32" />
                <div className="skeleton h-3 w-24" />
              </div>
            ) : sol === null ? (
              <>
                <p className="num mt-2 text-[1.6rem] leading-none text-ink">—</p>
                {sectionErrors.sol ? <div className="mt-2"><InlineWarning>{sectionErrors.sol}</InlineWarning></div> : <p className="mt-2 text-[11.5px] text-muted">Balance unavailable.</p>}
              </>
            ) : (
              <>
                <p className="num mt-2 text-[1.6rem] leading-none text-ink">
                  {fmtNum(sol, 4)} <span className="text-[12px] font-medium text-muted">SOL</span>
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {solPrice !== null && solUsd !== null ? (
                    <>
                      <span className="num text-[12px] text-ink" title={coverageValuationNote}>
                        ≈ {fmtUsd(solUsd)}
                      </span>
                      {solQuote && (
                        <DataBadge
                          isDemo={solQuote.is_demo}
                          freshnessLabel={solQuote.freshness_label}
                          sourceLabel={solQuote.source_label}
                          title={`SOL quote: ${solQuote.source_label || "provider"}${solQuote.is_demo ? " (simulated demo data)" : " (may be delayed)"}${solQuote.as_of ? ` · as of ${fmtDate(solQuote.as_of, { withTime: true })}` : ""}`}
                        />
                      )}
                    </>
                  ) : (
                    <span className="text-[11.5px] text-muted">
                      {quoteState.loading ? "Loading SOL quote…" : `USD value unavailable — ${quoteState.error ? "quote request failed" : "no price source connected"}.`}
                    </span>
                  )}
                </div>
                {solQuote?.is_demo && <p className="mt-1.5 text-[11px] text-warn">Simulated demo quote — not a real market price.</p>}
              </>
            )}
          </div>

          <div className="min-w-0 border-t border-line/60 p-5 sm:border-t-0 sm:p-6">
            <p className="kicker">Token accounts</p>
            {tokens === null && loading ? (
              <div className="mt-3 space-y-2">
                <div className="skeleton h-7 w-16" />
                <div className="skeleton h-3 w-32" />
              </div>
            ) : tokens === null ? (
              <>
                <p className="num mt-2 text-[1.6rem] leading-none text-ink">—</p>
                {sectionErrors.tokens ? <div className="mt-2"><InlineWarning>{sectionErrors.tokens}</InlineWarning></div> : <p className="mt-2 text-[11.5px] text-muted">Token accounts unavailable.</p>}
              </>
            ) : (
              <>
                <p className="num mt-2 text-[1.6rem] leading-none text-ink">{tokens.length}</p>
                <p className="mt-2 text-[11.5px] leading-relaxed text-muted">SPL token accounts with a non-zero balance.</p>
              </>
            )}
          </div>

          <div className="min-w-0 border-t border-line/60 p-5 sm:border-t-0 sm:p-6">
            <p className="kicker">Recent transactions</p>
            {txs === null && loading ? (
              <div className="mt-3 space-y-2">
                <div className="skeleton h-7 w-16" />
                <div className="skeleton h-3 w-32" />
              </div>
            ) : txs === null ? (
              <>
                <p className="num mt-2 text-[1.6rem] leading-none text-ink">—</p>
                {sectionErrors.txs ? <div className="mt-2"><InlineWarning>{sectionErrors.txs}</InlineWarning></div> : <p className="mt-2 text-[11.5px] text-muted">Transaction history unavailable.</p>}
              </>
            ) : (
              <>
                <p className="num mt-2 text-[1.6rem] leading-none text-ink">{txs.length}</p>
                <p className="mt-2 text-[11.5px] leading-relaxed text-muted">Latest signatures for this address (max 10).</p>
              </>
            )}
          </div>
        </div>
      )}

      {/* Valuation coverage */}
      {!dataError && hasAnyData && (
        <div className="border-b border-line/70 p-5 sm:p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="kicker">Valuation coverage</p>
            <span className="text-[11px] text-muted">By number of assets — not market weight</span>
          </div>
          {coverageTotal === 0 ? (
            <p className="mt-2 text-[12.5px] text-muted">No SOL balance or token accounts were found for this wallet.</p>
          ) : (
            <>
              <div className="mt-3 flex h-2 w-full overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`${valuedCount} valued asset and ${unpricedCount} unpriced token accounts`}>
                {valuedCount > 0 && (
                  <div className="h-full bg-accent" style={{ width: `${(valuedCount / coverageTotal) * 100}%` }} />
                )}
                {unpricedCount > 0 && (
                  <div className="h-full bg-muted/40" style={{ width: `${(unpricedCount / coverageTotal) * 100}%` }} />
                )}
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-accent" /> SOL {solValued ? "— valued with the quote above" : "— no price source"}
                </span>
                {unpricedCount > 0 && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-muted/50" /> {unpricedCount} unpriced token account{unpricedCount === 1 ? "" : "s"}
                  </span>
                )}
              </div>
              <p className="mt-2.5 max-w-3xl text-[11.5px] leading-relaxed text-muted">
                Token USD prices are not available from the connected price sources, so unpriced tokens are listed without valuation. {coverageValuationNote} Avel does not invent prices.
              </p>
            </>
          )}
        </div>
      )}

      {/* Token accounts */}
      {!dataError && (
        <div className="border-b border-line/70 p-5 sm:p-6">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <p className="kicker">Token accounts {tokens ? `· ${tokens.length}` : ""}</p>
            {sectionErrors.tokens && tokens !== null && <InlineWarning>Could not refresh token accounts: {sectionErrors.tokens}</InlineWarning>}
          </div>
          {tokens === null && loading ? (
            <SkeletonRows rows={2} />
          ) : sectionErrors.tokens && tokens === null ? (
            <p className="text-[12.5px] text-muted">Token accounts could not be read from the RPC. Use Refresh to try again.</p>
          ) : tokenList.length === 0 ? (
            <p className="text-[12.5px] text-muted">No SPL token accounts with a non-zero balance.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-line/60">
              <table className="ed-table min-w-[420px]">
                <thead>
                  <tr>
                    <th>Token mint</th>
                    <th className="r">Balance</th>
                    <th className="r">Decimals</th>
                    <th className="r" aria-label="Copy mint address" />
                  </tr>
                </thead>
                <tbody>
                  {tokenList.map((t) => (
                    <tr key={t.mint}>
                      <td>
                        <span className="sym" title={t.mint}>{shortAddress(t.mint, 6, 6)}</span>
                      </td>
                      <td className="r num">{fmtTokenAmount(t.amount)}</td>
                      <td className="r num text-muted">{t.decimals}</td>
                      <td className="r">
                        <CopyButton
                          onCopy={() => void copy(`mint:${t.mint}`, t.mint)}
                          copied={copied === `mint:${t.mint}`}
                          label={`Copy mint address ${t.mint}`}
                          className="ml-auto"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {tokenList.length > 0 && (
            <p className="mt-2.5 text-[11.5px] leading-relaxed text-muted">
              Unpriced token accounts are listed without a dollar value. Only SOL is valued, and only when a quote is available.
            </p>
          )}
        </div>
      )}

      {/* Recent transactions */}
      {!dataError && (
        <div className="border-b border-line/70 p-5 sm:p-6">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <p className="kicker">Recent transactions {txs ? `· ${txs.length}` : ""}</p>
            {sectionErrors.txs && txs !== null && <InlineWarning>Could not refresh transactions: {sectionErrors.txs}</InlineWarning>}
          </div>
          {txs === null && loading ? (
            <SkeletonRows rows={3} />
          ) : sectionErrors.txs && txs === null ? (
            <p className="text-[12.5px] text-muted">Recent transactions could not be read from the RPC. Use Refresh to try again.</p>
          ) : (txs ?? []).length === 0 ? (
            <p className="text-[12.5px] text-muted">No transactions found for this wallet.</p>
          ) : (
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
                  {(txs ?? []).map((tx) => {
                    const failed = tx.err !== null && tx.err !== undefined;
                    const when = tx.blockTime ? new Date(tx.blockTime * 1000) : null;
                    return (
                      <tr key={tx.signature}>
                        <td>
                          <Badge tone={failed ? "down" : "up"}>{failed ? "Failed" : "Success"}</Badge>
                        </td>
                        <td className="whitespace-nowrap text-[12px] text-muted" title={when ? fmtDate(when, { withTime: true }) : "Block time unavailable"}>
                          {when ? relativeTime(when) : "—"}
                        </td>
                        <td>
                          <span className="sym" title={tx.signature}>{shortAddress(tx.signature, 8, 8)}</span>
                        </td>
                        <td className="r">
                          <a
                            href={solscanTxUrl(tx.signature)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11.5px] font-medium text-accent hover:underline"
                          >
                            Solscan <ExternalLink size={11} />
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-5 sm:p-6">
        <div className="min-w-0 max-w-2xl">
          <p className="kicker">AI read-out</p>
          <p className="mt-1 text-[12px] leading-relaxed text-muted">
            The assistant receives only the structured summary reported above (address prefix, SOL balance, token count, transaction count). It cannot sign a wallet transaction, transfer assets or place a broker order.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={analyzeWithAi}
            className="btn btn-primary btn-sm"
            title="Open the floating assistant with a prepared wallet question. You still choose whether to send it."
          >
            <Sparkles size={13} /> Analyze wallet with AI
          </button>
          <Link href="/research" className="btn btn-sm">
            Research desk
          </Link>
        </div>
      </div>
    </div>
  );
}

/* ── Send SOL: browser-built transaction, approved and signed in Phantom ── */
function SolSendPanel({
  provider,
  address,
  sol,
  solPrice,
  onSent,
}: {
  provider: PhantomProvider | null;
  address: string;
  sol: number | null;
  solPrice: number | null;
  onSent: () => void;
}) {
  const [dest, setDest] = useState("");
  const [amount, setAmount] = useState("");
  const [prepared, setPrepared] = useState<PreparedSolTransfer | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<SolTransferOutcome | null>(null);
  const [copiedSig, setCopiedSig] = useState(false);

  /* Any change to the destination or amount invalidates the previous preview. */
  useEffect(() => {
    setPrepared(null);
    setPreviewError(null);
    setSendError(null);
    setOutcome(null);
    setCopiedSig(false);
  }, [dest, amount]);

  const review = async () => {
    setPreviewError(null);
    setSendError(null);
    setOutcome(null);
    setPrepared(null);
    const destError = validateSolanaAddress(dest);
    if (destError) {
      setPreviewError(destError);
      return;
    }
    if (dest.trim() === address) {
      setPreviewError("The destination is the same as your connected wallet. Enter another address.");
      return;
    }
    const parsed = parseSolAmount(amount);
    if (!parsed) {
      setPreviewError("Enter an amount greater than 0 SOL (up to 9 decimal places).");
      return;
    }
    setPreparing(true);
    try {
      const next = await prepareSolTransfer({ from: address, to: dest.trim(), amountSol: parsed.sol });
      if (sol !== null) {
        const balanceLamports = Math.round(sol * 1e9);
        const needed = next.lamports + (next.feeLamports ?? 0);
        const insufficient = next.feeLamports === null ? next.lamports >= balanceLamports : needed > balanceLamports;
        if (insufficient) {
          throw new Error(
            `Insufficient SOL balance. You hold ${fmtNum(sol, 4)} SOL; the transfer${next.feeLamports === null ? "" : " and estimated fee"} need about ${fmtNum(needed / 1e9, 6)} SOL.`,
          );
        }
      }
      setPrepared(next);
    } catch (err) {
      setPreviewError(errorText(err));
    } finally {
      setPreparing(false);
    }
  };

  const send = async () => {
    if (!prepared) return;
    const wallet = provider ?? getPhantomProvider();
    if (!wallet) {
      setSendError("Phantom is not available. Reconnect Phantom and try again.");
      return;
    }
    setSending(true);
    setSendError(null);
    setOutcome(null);
    try {
      const { signature } = await sendPreparedSolTransfer(wallet, prepared);
      setOutcome({ signature, status: "pending", error: null });
      const final = await waitForSolanaSignature(signature, {
        blockhash: prepared.blockhash,
        lastValidBlockHeight: prepared.lastValidBlockHeight,
      });
      setOutcome(final);
      if (final.status === "confirmed") onSent();
    } catch (err) {
      setSendError(errorText(err));
    } finally {
      setSending(false);
    }
  };

  const copySig = async (signature: string) => {
    const ok = await copyText(signature);
    if (ok) {
      setCopiedSig(true);
      window.setTimeout(() => setCopiedSig(false), 1700);
    }
  };

  const feeText = prepared
    ? prepared.feeSol !== null
      ? `${fmtNum(prepared.feeSol, 6)} SOL${solPrice !== null ? ` (≈ ${fmtUsd(prepared.feeSol * solPrice)})` : ""}`
      : "Unavailable from the RPC — Phantom shows the final fee before you approve."
    : "—";
  const amountUsdText =
    prepared && solPrice !== null
      ? `≈ ${fmtUsd(prepared.amountSol * solPrice)} at ${fmtUsd(solPrice)} per SOL`
      : null;
  const outcomeTone: "up" | "down" | "warn" =
    outcome?.status === "confirmed" ? "up" : outcome?.status === "pending" ? "warn" : "down";
  const outcomeLabel =
    outcome?.status === "confirmed"
      ? "Confirmed"
      : outcome?.status === "pending"
        ? "Pending"
        : outcome?.status === "expired"
          ? "Expired"
          : "Failed";

  return (
    <div className="border-b border-line/70 bg-surface-2/15 p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="kicker flex items-center gap-2">
          <Send size={13} className="text-accent" /> Send SOL · approved in Phantom
        </p>
        {sol !== null && <span className="num text-[11.5px] text-muted">Available {fmtNum(sol, 4)} SOL</span>}
      </div>
      <p className="mt-1.5 max-w-3xl text-[12px] leading-relaxed text-muted">
        The transfer is built in your browser against Solana mainnet-beta. Review the details first, then Phantom opens its own approval screen.
        Nothing is signed or sent unless you approve it in Phantom. SPL token transfers are not enabled in this build — send tokens in Phantom.
      </p>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="min-w-0 sm:col-span-2">
          <label className="label" htmlFor="sol-send-to">Destination Solana address</label>
          <input
            id="sol-send-to"
            className="input font-mono text-[12px]"
            value={dest}
            onChange={(e) => setDest(e.target.value)}
            placeholder="Recipient public address (base58)"
            autoComplete="off"
            spellCheck={false}
            disabled={sending}
          />
        </div>
        <div className="min-w-0">
          <label className="label" htmlFor="sol-send-amount">Amount (SOL)</label>
          <input
            id="sol-send-amount"
            type="text"
            inputMode="decimal"
            className="input num"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="e.g. 0.05"
            autoComplete="off"
            spellCheck={false}
            disabled={sending}
          />
        </div>
        <div className="flex items-end">
          <button type="button" className="btn w-full" onClick={() => void review()} disabled={preparing || sending || !dest.trim() || !amount.trim()}>
            {preparing ? "Building preview…" : prepared ? "Refresh preview" : "Review transfer"}
          </button>
        </div>
      </div>

      {previewError && <div className="mt-3"><InlineError message={previewError} /></div>}

      {prepared && (
        <div className={cn("mt-4 rounded-xl border p-4", "border-line bg-surface/70")} aria-live="polite">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12.5px] font-medium text-ink">Transfer preview</p>
            <Badge tone="down">Real funds · mainnet</Badge>
          </div>
          <dl className="grid gap-x-6 gap-y-1.5 text-[12px] sm:grid-cols-[150px_minmax(0,1fr)]">
            <dt className="text-muted">Network</dt>
            <dd className="text-ink">{SOLANA_NETWORK_LABEL} (real SOL)</dd>
            <dt className="text-muted">From</dt>
            <dd className="num break-all font-mono text-[11.5px] text-ink">{shortAddress(prepared.from, 8, 8)}</dd>
            <dt className="text-muted">To</dt>
            <dd className="num break-all font-mono text-[11.5px] text-ink">{prepared.to}</dd>
            <dt className="text-muted">Asset</dt>
            <dd className="text-ink">SOL (Solana native)</dd>
            <dt className="text-muted">Amount</dt>
            <dd className="num text-ink">
              {fmtNum(prepared.amountSol, 6)} SOL
              {amountUsdText && <span className="ml-2 text-[11px] text-muted">{amountUsdText}</span>}
            </dd>
            <dt className="text-muted">Estimated network fee</dt>
            <dd className="num text-ink">{feeText}</dd>
            <dt className="text-muted">Blockhash valid until</dt>
            <dd className="num text-ink">
              block height {prepared.lastValidBlockHeight.toLocaleString("en-US")}
              <span className="ml-2 text-[11px] text-muted">(if you wait too long, build a fresh preview)</span>
            </dd>
          </dl>

          <p className="mt-3 flex items-start gap-2 rounded-lg border border-down/30 bg-down/[0.05] px-3 py-2 text-[11.5px] leading-relaxed text-muted">
            <AlertTriangle size={13} className="mt-0.5 shrink-0 text-down" />
            <span>
              This sends real SOL on Solana mainnet-beta. Phantom will show its own approval screen. Check the destination address carefully — on-chain transfers cannot be reversed.
            </span>
          </p>

          {!outcome && (
            <button
              type="button"
              className="btn btn-primary mt-3 w-full"
              onClick={() => void send()}
              disabled={sending}
            >
              <Send size={14} /> {sending ? "Waiting for Phantom approval…" : "Sign & send in Phantom"}
            </button>
          )}
        </div>
      )}

      {sendError && (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-down/30 bg-down/[0.05] px-3.5 py-2.5 text-[12px] leading-relaxed text-ink" role="alert">
          <AlertTriangle size={14} className="mt-0.5 shrink-0 text-down" />
          <div className="min-w-0">
            <p className="font-medium">Transfer not sent</p>
            <p className="mt-0.5 break-words text-muted">{sendError}</p>
          </div>
        </div>
      )}

      {outcome && (
        <div className={cn("mt-3 rounded-xl border px-3.5 py-3", outcome.status === "confirmed" ? "border-up/35 bg-up/[0.05]" : outcome.status === "pending" ? "border-warn/35 bg-warn/[0.06]" : "border-down/35 bg-down/[0.05]")} role="status">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12.5px] font-medium text-ink">Transaction {outcomeLabel.toLowerCase()}</p>
            <Badge tone={outcomeTone}>{outcomeLabel}</Badge>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px]">
            <span className="sym break-all" title={outcome.signature}>{shortAddress(outcome.signature, 10, 8)}</span>
            <CopyButton onCopy={() => void copySig(outcome.signature)} copied={copiedSig} label="Copy transaction signature" />
            <a href={solscanTxUrl(outcome.signature)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11.5px] font-medium text-accent hover:underline">
              View on Solscan <ExternalLink size={11} />
            </a>
          </div>
          {outcome.error && <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">{outcome.error}</p>}
          {outcome.status === "confirmed" && <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">Confirmed on Solana mainnet-beta. The balance above was refreshed.</p>}
          {outcome.status !== "pending" && (
            <button type="button" className="btn btn-sm mt-3" onClick={() => { setDest(""); setAmount(""); }}>
              Prepare another transfer
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function InlineError({ message }: { message: string }) {
  return (
    <p className="flex items-start gap-1.5 rounded-lg border border-down/30 bg-down/[0.06] px-3 py-2 text-[12px] leading-relaxed text-down" role="alert">
      <AlertTriangle size={13} className="mt-0.5 shrink-0" />
      <span>{message}</span>
    </p>
  );
}
