"use client";

/**
 * Browser EVM wallet panel — non-custodial integration through the injected
 * EIP-1193 provider (MetaMask, Brave, Rabby and similar wallets).
 *
 * Read paths: public address, chain, native balance and tracked ERC-20 balances.
 * Write path: native or ERC-20 transfers only. The transaction is prepared in
 * the browser, reviewed by the user, then confirmed and signed inside the wallet
 * (eth_sendTransaction). Avel never sees a seed phrase or private key and never
 * signs by itself. Swaps, approvals, staking and DeFi are not enabled here.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  RefreshCw,
  Send,
  ShieldCheck,
  Unplug,
  Wallet,
} from "lucide-react";
import { Badge, ErrorState, Spinner } from "@/components/ui";
import { Field, InlineError, Notice } from "@/components/trading/shared";
import { cn } from "@/lib/format";
import { copyText } from "@/lib/phantom";
import {
  EVM_CHAINS,
  chainFromHex,
  encodeErc20Transfer,
  estimateEvmFee,
  evmErrorText,
  evmProviderName,
  explorerAddressUrl,
  explorerTxUrl,
  formatUnits,
  getErc20Balances,
  getEvmChainId,
  getEvmProvider,
  getNativeBalance,
  isEvmAddress,
  parseUnits,
  requestAccounts,
  sendEvmTransaction,
  shortEvmAddress,
  switchEvmChain,
  tokensForChain,
  waitForEvmReceipt,
  type Eip1193Provider,
  type Erc20Balance,
  type EvmChain,
  type EvmReceiptOutcome,
  type EvmToken,
  type PreparedEvmTx,
} from "@/lib/evmWallet";

const METAMASK_URL = "https://metamask.io/download/";
const ZERO_ADDRESS = /^0x0{40}$/i;

const PREVIEW_ITEMS: { title: string; body: string }[] = [
  { title: "Wallet address", body: "Public address only, shortened with a copy control and an explorer link." },
  { title: "Network", body: "Ethereum, Base, Arbitrum, Optimism or Polygon, read from your wallet." },
  { title: "Native balance", body: "Read directly from your wallet's RPC through the injected provider." },
  { title: "Tracked ERC-20 tokens", body: "Well-known stablecoins and wrapped assets on the selected chain, with zero balances hidden." },
  { title: "Send", body: "Native or ERC-20 transfers only. You review the details, then approve and sign inside your wallet." },
];

interface PreviewView {
  tx: PreparedEvmTx;
  recipient: string;
  amountText: string;
  tokenAddress: string | null;
}

function CopyButton({ onCopy, copied, label }: { onCopy: () => void; copied: boolean; label: string }) {
  return (
    <button
      type="button"
      onClick={onCopy}
      aria-label={label}
      title={copied ? "Copied" : label}
      className={cn(
        "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-line/70 text-muted transition-colors hover:border-accent/50 hover:text-ink",
        copied && "border-up/40 text-up",
      )}
    >
      {copied ? <Check size={12} /> : <Copy size={12} />}
    </button>
  );
}

function gweiText(wei: bigint): string {
  const gwei = Number(wei) / 1e9;
  if (!Number.isFinite(gwei)) return "—";
  return gwei.toLocaleString("en-US", { maximumFractionDigits: 3 });
}

export function EvmWallet() {
  const [checked, setChecked] = useState(false);
  const [provider, setProvider] = useState<Eip1193Provider | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [chainHex, setChainHex] = useState<string>("0x0");
  const [targetChainId, setTargetChainId] = useState<number>(1);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);

  const [native, setNative] = useState<bigint | null>(null);
  const [tokens, setTokens] = useState<Erc20Balance[] | null>(null);
  const [balancesLoading, setBalancesLoading] = useState(false);
  const [balancesError, setBalancesError] = useState<string | null>(null);

  const [sendOpen, setSendOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const addressRef = useRef<string | null>(null);
  addressRef.current = address;
  const chainHexRef = useRef<string>(chainHex);
  chainHexRef.current = chainHex;
  const copyTimerRef = useRef<number | null>(null);

  const currentChain: EvmChain | null = chainFromHex(chainHex);
  const targetChain = EVM_CHAINS.find((c) => c.chainId === targetChainId) ?? EVM_CHAINS[0];
  const supported = currentChain !== null;
  const mismatch = Boolean(address) && (!currentChain || currentChain.chainId !== targetChainId);

  const detect = useCallback(() => {
    const found = getEvmProvider();
    setProvider(found);
    setChecked(true);
  }, []);

  useEffect(() => {
    detect();
  }, [detect]);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    },
    [],
  );

  const loadBalances = useCallback(
    async (addr: string, hex: string) => {
      if (!provider) return;
      const chain = chainFromHex(hex);
      if (!chain) {
        setNative(null);
        setTokens(null);
        setBalancesError(null);
        return;
      }
      setBalancesLoading(true);
      setBalancesError(null);
      const [natRes, tokRes] = await Promise.allSettled([
        getNativeBalance(provider, addr),
        getErc20Balances(provider, chain.chainId, addr),
      ]);
      const errs: string[] = [];
      if (natRes.status === "fulfilled") setNative(natRes.value);
      else {
        setNative(null);
        errs.push(evmErrorText(natRes.reason));
      }
      if (tokRes.status === "fulfilled") setTokens(tokRes.value);
      else {
        setTokens(null);
        errs.push(evmErrorText(tokRes.reason));
      }
      setBalancesError(errs.length > 0 ? errs.join(" ") : null);
      setBalancesLoading(false);
    },
    [provider],
  );

  /* Wallet events: account switch, chain switch, disconnect. */
  useEffect(() => {
    if (!provider) return;
    const onAccountsChanged = (accounts: unknown) => {
      const list = Array.isArray(accounts) ? accounts.map(String).filter(Boolean) : [];
      if (list.length === 0) {
        setAddress(null);
        setNative(null);
        setTokens(null);
        setBalancesError(null);
        setSendOpen(false);
        return;
      }
      setAddress(list[0]);
      void loadBalances(list[0], chainHexRef.current);
    };
    const onChainChanged = (next: unknown) => {
      const hex = String(next ?? "0x0");
      setChainHex(hex);
      const chain = chainFromHex(hex);
      if (chain) setTargetChainId(chain.chainId);
      setSwitchError(null);
      // Clear the previous chain's balances so stale values are never shown under the new network.
      setNative(null);
      setTokens(null);
      const addr = addressRef.current;
      if (addr) void loadBalances(addr, hex);
    };
    provider.on?.("accountsChanged", onAccountsChanged);
    provider.on?.("chainChanged", onChainChanged);
    return () => {
      provider.removeListener?.("accountsChanged", onAccountsChanged);
      provider.removeListener?.("chainChanged", onChainChanged);
    };
    // chainHex is read only inside the handler to reload balances; re-subscribing on each change is not needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider, loadBalances]);

  const connect = async () => {
    if (!provider) return;
    setConnecting(true);
    setConnectError(null);
    try {
      const accounts = await requestAccounts(provider);
      const first = accounts.find(Boolean);
      if (!first) throw new Error("The wallet did not return an account.");
      const hex = await getEvmChainId(provider);
      setAddress(first);
      setChainHex(hex);
      const chain = chainFromHex(hex);
      if (chain) setTargetChainId(chain.chainId);
      await loadBalances(first, hex);
    } catch (err) {
      setConnectError(evmErrorText(err));
    } finally {
      setConnecting(false);
    }
  };

  const disconnect = () => {
    /* EIP-1193 has no revoke call: disconnect is local and forgets the address in this page. */
    setAddress(null);
    setNative(null);
    setTokens(null);
    setBalancesError(null);
    setConnectError(null);
    setSwitchError(null);
    setSendOpen(false);
  };

  const refresh = () => {
    if (address) void loadBalances(address, chainHex);
  };

  const copyAddress = async () => {
    if (!address) return;
    const ok = await copyText(address);
    if (!ok) return;
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopied(false), 1700);
  };

  const switchNetwork = async () => {
    if (!provider || !targetChain) return;
    setSwitching(true);
    setSwitchError(null);
    try {
      await switchEvmChain(provider, targetChain);
      const hex = await getEvmChainId(provider);
      setChainHex(hex);
      const chain = chainFromHex(hex);
      if (chain) setTargetChainId(chain.chainId);
      setNative(null);
      setTokens(null);
      if (address) await loadBalances(address, hex);
    } catch (err) {
      setSwitchError(evmErrorText(err));
    } finally {
      setSwitching(false);
    }
  };

  /* ── Detecting ─────────────────────────────────────────────────────── */
  if (!checked) {
    return (
      <div className="rounded-2xl border border-line/75 bg-surface/70 p-6 sm:p-8" aria-busy="true">
        <div className="skeleton h-3 w-36" />
        <div className="skeleton mt-4 h-7 w-72 max-w-full" />
        <div className="skeleton mt-4 h-3 w-full max-w-xl" />
        <div className="skeleton mt-2 h-3 w-2/3 max-w-md" />
        <p className="mt-5 text-[11.5px] text-muted">Looking for an EVM wallet extension in this browser…</p>
      </div>
    );
  }

  /* ── Absent ────────────────────────────────────────────────────────── */
  if (!provider) {
    return (
      <div className="overflow-hidden rounded-2xl border border-line/75 bg-surface/70">
        <div className="grid gap-0 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
          <div className="min-w-0 p-5 sm:p-7 lg:p-8">
            <p className="kicker flex items-center gap-2">
              <Wallet size={13} className="text-muted" /> Not detected in this browser
            </p>
            <h3 className="ed-headline mt-2.5 text-[1.5rem] sm:text-[1.75rem]">No EVM wallet extension was found</h3>
            <p className="mt-3 max-w-xl text-[13px] leading-relaxed text-muted">
              Avel connects to browser wallets that expose an injected provider (EIP-1193) — MetaMask, Brave Wallet, Rabby and similar extensions. Install one, reload this page, then choose{" "}
              <span className="font-medium text-ink">Connect wallet</span>. Avel never asks for your seed phrase or private keys.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <a href={METAMASK_URL} target="_blank" rel="noopener noreferrer" className="btn btn-primary btn-sm">
                <ExternalLink size={13} /> Get MetaMask
              </a>
              <button type="button" onClick={detect} className="btn btn-sm">
                <RefreshCw size={13} /> Re-check for a wallet
              </button>
            </div>
            <p className="mt-4 max-w-xl text-[11.5px] leading-relaxed text-muted">
              Detection runs only in your browser. WalletConnect is not configured in this build (it needs a relay project ID), so mobile wallets and QR pairing are not offered here.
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
              Non-custodial. Your keys stay in your wallet. Every transfer is signed only after you approve it there.
            </p>
          </div>
        </div>
      </div>
    );
  }

  /* ── Disconnected ──────────────────────────────────────────────────── */
  if (!address) {
    return (
      <div className="rounded-2xl border border-line/75 bg-surface/70 p-5 sm:p-7 lg:p-8">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
          <div className="min-w-0">
            <p className="kicker flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-up" /> {evmProviderName(provider)} detected · Not connected
            </p>
            <h3 className="ed-headline mt-2.5 text-[1.5rem] sm:text-[1.75rem]">Connect your browser wallet</h3>
            <p className="mt-3 max-w-2xl text-[13px] leading-relaxed text-muted">
              Avel asks your wallet for a public address and the current network so it can read your native and tracked ERC-20 balances. You can also prepare a transfer: your wallet shows its own approval screen and signs it. Avel never requests your seed phrase or private keys.
            </p>
            {connectError && (
              <div className="mt-4 flex max-w-xl items-start gap-2 rounded-xl border border-down/25 bg-down/5 px-4 py-3 text-[12.5px] leading-relaxed text-ink" role="alert">
                <AlertTriangle size={14} className="mt-0.5 shrink-0 text-down" />
                <div>
                  <p className="font-medium">The wallet did not connect</p>
                  <p className="mt-0.5 break-words text-muted">{connectError}</p>
                </div>
              </div>
            )}
          </div>
          <div className="flex flex-col gap-2.5 sm:flex-row lg:flex-col lg:items-stretch">
            <button type="button" onClick={() => void connect()} disabled={connecting} className="btn btn-primary btn-sm justify-center disabled:opacity-60">
              <Wallet size={14} className={connecting ? "animate-pulse" : ""} />
              {connecting ? "Waiting for wallet…" : "Connect wallet"}
            </button>
          </div>
        </div>
        <p className="mt-5 flex items-start gap-1.5 border-t border-line/60 pt-4 text-[11.5px] leading-relaxed text-muted">
          <ShieldCheck size={13} className="mt-0.5 shrink-0 text-accent" />
          Non-custodial. No seed phrase, no private keys. Reading is read-only; every transfer needs your approval and signature inside your wallet. Swaps, approvals, staking and DeFi are not enabled.
        </p>
      </div>
    );
  }

  const tokenList = tokens ?? [];
  const nonZero = tokenList.filter((t) => t.balance > 0n);
  const zeroCount = tokenList.filter((t) => !t.error && t.balance === 0n).length;
  const tokenErrors = tokenList.filter((t) => t.error);

  return (
    <div className="overflow-hidden rounded-2xl border border-line/75 bg-surface/70">
      {/* Wallet header */}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 border-b border-line/70 p-5 sm:p-6">
        <div className="min-w-0">
          <p className="kicker flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-up" /> {evmProviderName(provider)} connected · Non-custodial
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="num break-all font-mono text-[13.5px] font-semibold tracking-tight text-ink" title={address}>
              {shortEvmAddress(address, 6, 4)}
            </span>
            <CopyButton onCopy={() => void copyAddress()} copied={copied} label="Copy wallet address" />
            {currentChain ? (
              <Badge tone="neutral">{currentChain.label}</Badge>
            ) : (
              <Badge tone="warn">Unsupported chain (chainId {Number.parseInt(chainHex, 16) || "?"})</Badge>
            )}
            <Badge tone="up">Signing in wallet</Badge>
          </div>
          {explorerAddressUrl(currentChain, address) && currentChain && (
            <a
              href={explorerAddressUrl(currentChain, address) as string}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1.5 inline-flex items-center gap-1 text-[11.5px] font-medium text-accent hover:underline"
            >
              View account on {currentChain.explorer.replace(/^https?:\/\//, "")} <ExternalLink size={11} />
            </a>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSendOpen((v) => !v)}
            disabled={mismatch}
            className={cn("btn btn-sm", sendOpen && "border-accent/50 text-accent")}
            aria-expanded={sendOpen}
            title={mismatch ? "Switch your wallet to the target network before sending" : "Prepare a transfer for approval in your wallet"}
          >
            <Send size={13} /> {sendOpen ? "Hide send" : "Send"}
          </button>
          <button type="button" onClick={refresh} disabled={balancesLoading} className="btn btn-ghost btn-sm disabled:opacity-60" title="Read the latest balances">
            <RefreshCw size={13} className={balancesLoading ? "animate-spin" : ""} /> {balancesLoading ? "Refreshing…" : "Refresh"}
          </button>
          <button type="button" onClick={disconnect} className="btn btn-sm" title="Forget this address in Avel. To revoke the site permission, disconnect in your wallet too.">
            <Unplug size={13} /> Disconnect
          </button>
        </div>
      </div>

      {/* Safety line */}
      <div className="flex flex-wrap items-start gap-x-4 gap-y-1 border-b border-line/60 bg-surface-2/25 px-5 py-3 text-[11.5px] leading-relaxed text-muted sm:px-6">
        <p className="flex items-start gap-1.5">
          <ShieldCheck size={13} className="mt-0.5 shrink-0 text-accent" />
          Non-custodial. Avel never signs by itself: every transfer needs your approval in your wallet.
        </p>
        <p className="text-muted/90">No seed phrase or private keys are requested or stored. Swaps, token approvals, staking and DeFi are not enabled in this build.</p>
      </div>

      {/* Network */}
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 border-b border-line/70 p-5 sm:p-6">
        <div className="min-w-[200px] max-w-xs flex-1">
          <Field label="Target network" htmlFor="evm-target-chain" hint="Transfers are only allowed on the network your wallet is currently connected to.">
            <select
              id="evm-target-chain"
              className="input"
              value={targetChainId}
              onChange={(e) => {
                setTargetChainId(Number(e.target.value));
                setSwitchError(null);
              }}
            >
              {EVM_CHAINS.map((c) => (
                <option key={c.chainId} value={c.chainId}>
                  {c.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {mismatch ? (
            <>
              <Badge tone="warn" title="Your wallet is on a different network than the target network.">
                Wrong network — wallet is on {currentChain ? currentChain.label : `chain ${Number.parseInt(chainHex, 16) || "?"}`}
              </Badge>
              <button type="button" onClick={() => void switchNetwork()} disabled={switching} className="btn btn-sm">
                {switching ? <Spinner size={12} /> : <RefreshCw size={13} />} {switching ? "Waiting for wallet…" : "Switch network in wallet"}
              </button>
            </>
          ) : (
            <Badge tone="up">
              <span className="h-1.5 w-1.5 rounded-full bg-up" /> On {targetChain.label}
            </Badge>
          )}
        </div>
        {mismatch && (
          <div className="w-full">
            <Notice tone="warn" title={`Your wallet is on ${currentChain ? currentChain.label : "an unsupported network"}, but the target network is ${targetChain.label}.`}>
              Balances below belong to the wallet&apos;s current network. Sending stays disabled until your wallet is on {targetChain.label}. Use the button above, or change the network inside your wallet.
            </Notice>
            {switchError && <div className="mt-2"><InlineError message={switchError} /></div>}
          </div>
        )}
      </div>

      {/* Send panel */}
      {sendOpen && currentChain && !mismatch && (
        <EvmSendPanel
          key={`${address}:${currentChain.chainId}`}
          provider={provider}
          address={address}
          chain={currentChain}
          nativeBalance={native}
          tokens={tokens}
          onConfirmed={refresh}
        />
      )}

      {/* Balance error */}
      {balancesError && (
        <div className="border-b border-line/70 p-5 sm:p-6">
          <div className="flex items-start gap-2 rounded-xl border border-down/25 bg-down/5 px-4 py-3 text-[12.5px] leading-relaxed text-ink" role="alert">
            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-down" />
            <div className="min-w-0">
              <p className="font-medium">Some balance data could not be read</p>
              <p className="mt-0.5 break-words text-muted">{balancesError}</p>
            </div>
          </div>
        </div>
      )}

      {/* Unsupported chain */}
      {!supported && (
        <div className="border-b border-line/70 p-5 sm:p-6">
          <ErrorState
            message={`This wallet is on an unsupported network (chainId ${Number.parseInt(chainHex, 16) || "?"}). Balances are not read on unsupported networks. Choose one of the five supported networks and switch in your wallet.`}
          />
        </div>
      )}

      {/* Balances */}
      {supported && currentChain && (
        <>
          <div className="border-b border-line/70 p-5 sm:p-6">
            <p className="kicker">Native balance · {currentChain.nativeSymbol} on {currentChain.label}</p>
            {native === null && balancesLoading ? (
              <div className="mt-3 space-y-2">
                <div className="skeleton h-8 w-44" />
                <div className="skeleton h-3 w-28" />
              </div>
            ) : native === null ? (
              <p className="num mt-2 text-[1.6rem] leading-none text-ink">
                — <span className="text-[12px] font-medium text-muted">balance unavailable</span>
              </p>
            ) : (
              <p className="num mt-2 break-all text-[1.6rem] leading-tight text-ink">
                {formatUnits(native, 18)} <span className="text-[12px] font-medium text-muted">{currentChain.nativeSymbol}</span>
              </p>
            )}
            <p className="mt-2 text-[11.5px] leading-relaxed text-muted">
              Read from your wallet&apos;s RPC through the injected provider. No USD value is shown here — Avel does not invent prices for wallet balances.
            </p>
          </div>

          <div className="border-b border-line/70 p-5 sm:p-6">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <p className="kicker">
                Tracked tokens on {currentChain.label}
                {tokens ? ` · ${nonZero.length} held` : ""}
              </p>
              {zeroCount > 0 && <span className="text-[11px] text-muted">{zeroCount} tracked token{zeroCount === 1 ? "" : "s"} with zero balance hidden</span>}
            </div>
            {tokens === null && balancesLoading ? (
              <div className="space-y-2.5" aria-hidden="true">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="flex items-center justify-between gap-4">
                    <div className="skeleton h-3 w-24" />
                    <div className="skeleton h-3 w-20" />
                  </div>
                ))}
              </div>
            ) : tokens === null ? (
              <p className="text-[12.5px] text-muted">Tracked token balances could not be read. Use Refresh to try again.</p>
            ) : nonZero.length === 0 ? (
              <p className="text-[12.5px] text-muted">
                No tracked {currentChain.label} token balance was found. Only the curated list below is checked; other tokens are not shown.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-line/60">
                <table className="ed-table min-w-[480px]">
                  <thead>
                    <tr>
                      <th>Asset</th>
                      <th>Contract</th>
                      <th className="r">Balance</th>
                      <th className="r">Explorer</th>
                    </tr>
                  </thead>
                  <tbody>
                    {nonZero.map((b) => (
                      <tr key={b.token.address}>
                        <td>
                          <span className="sym">{b.token.symbol}</span>
                          <span className="ml-2 text-[11.5px] text-muted">{b.token.name}</span>
                        </td>
                        <td>
                          <span className="sym" title={b.token.address}>{shortEvmAddress(b.token.address, 6, 4)}</span>
                        </td>
                        <td className="r num">{formatUnits(b.balance, b.token.decimals)}</td>
                        <td className="r">
                          <a
                            href={`${currentChain.explorer}/token/${b.token.address}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11.5px] font-medium text-accent hover:underline"
                          >
                            Token <ExternalLink size={11} />
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {tokenErrors.length > 0 && (
              <p className="mt-2.5 text-[11.5px] leading-relaxed text-warn">
                {tokenErrors.length} token balance{tokenErrors.length === 1 ? "" : "s"} could not be read ({tokenErrors.map((t) => t.token.symbol).join(", ")}). Balances are not guessed.
              </p>
            )}
            <p className="mt-2.5 text-[11.5px] leading-relaxed text-muted">
              Transaction history needs an indexer. Open the address link above to see history in the wallet or the block explorer.
            </p>
          </div>
        </>
      )}

      {/* Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-5 sm:p-6">
        <div className="min-w-0 max-w-2xl">
          <p className="kicker">Honest limits</p>
          <p className="mt-1 text-[12px] leading-relaxed text-muted">
            Sending supports native {currentChain?.nativeSymbol ?? "assets"} and ERC-20 transfers on the five supported networks. Approvals, swaps, staking, DeFi and on-chain trading are not enabled. WalletConnect is not configured. The AI cannot sign wallet transactions or move assets.
          </p>
        </div>
        <a href={METAMASK_URL} target="_blank" rel="noopener noreferrer" className="btn btn-sm">
          <ExternalLink size={13} /> Wallet security guide
        </a>
      </div>
    </div>
  );
}

/* ── Send: browser-prepared transaction, approved and signed in the wallet ── */
function EvmSendPanel({
  provider,
  address,
  chain,
  nativeBalance,
  tokens,
  onConfirmed,
}: {
  provider: Eip1193Provider;
  address: string;
  chain: EvmChain;
  nativeBalance: bigint | null;
  tokens: Erc20Balance[] | null;
  onConfirmed: () => void;
}) {
  const supportedTokens = tokensForChain(chain.chainId);
  const [assetKey, setAssetKey] = useState<string>("native");
  const [dest, setDest] = useState("");
  const [amount, setAmount] = useState("");
  const [preview, setPreview] = useState<PreviewView | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<EvmReceiptOutcome | null>(null);

  /* Any input change invalidates the preview so the user never sends stale details. */
  useEffect(() => {
    setPreview(null);
    setPreviewError(null);
  }, [assetKey, dest, amount, chain.chainId]);

  /* A chain switch inside the wallet replaces the asset list; fall back to native. */
  useEffect(() => {
    setAssetKey("native");
    setOutcome(null);
    setSendError(null);
  }, [chain.chainId]);

  const selectedToken: EvmToken | null =
    assetKey === "native" ? null : supportedTokens.find((t) => t.address.toLowerCase() === assetKey.toLowerCase()) ?? null;
  const assetSymbol = selectedToken ? selectedToken.symbol : chain.nativeSymbol;
  const assetDecimals = selectedToken ? selectedToken.decimals : 18;

  const review = async () => {
    setPreviewError(null);
    setSendError(null);
    setPreview(null);

    const destTrim = dest.trim();
    if (!isEvmAddress(destTrim)) {
      setPreviewError("Enter a valid destination address (0x followed by 40 hexadecimal characters).");
      return;
    }
    if (ZERO_ADDRESS.test(destTrim)) {
      setPreviewError("The zero address (0x000…0) cannot receive funds. Enter another address.");
      return;
    }
    if (destTrim.toLowerCase() === address.toLowerCase()) {
      setPreviewError("The destination is the same as your connected wallet. Enter another address.");
      return;
    }
    if (assetKey !== "native" && !selectedToken) {
      setPreviewError("Choose an asset to send.");
      return;
    }
    const amountBase = parseUnits(amount, assetDecimals);
    if (amountBase === null) {
      setPreviewError(
        assetDecimals === 0
          ? "Enter a whole-number amount greater than 0."
          : `Enter an amount greater than 0 with up to ${assetDecimals} decimal places.`,
      );
      return;
    }

    setPreviewing(true);
    try {
      const valueWei = selectedToken ? 0n : amountBase;
      const callTo = selectedToken ? selectedToken.address : destTrim;
      const data = selectedToken ? encodeErc20Transfer(destTrim, amountBase) : "0x";
      const fee = await estimateEvmFee(provider, {
        from: address,
        to: callTo,
        valueHex: `0x${valueWei.toString(16)}`,
        data,
      });

      if (nativeBalance !== null && nativeBalance < fee.feeWei) {
        throw new Error(
          `Not enough ${chain.nativeSymbol} to pay the estimated network fee (about ${formatUnits(fee.feeWei, 18)} ${chain.nativeSymbol}).`,
        );
      }
      if (selectedToken) {
        const held = tokens?.find((t) => t.token.address.toLowerCase() === selectedToken.address.toLowerCase());
        if (held && held.balance < amountBase) {
          throw new Error(
            `Insufficient ${selectedToken.symbol} balance. You hold ${formatUnits(held.balance, selectedToken.decimals)} ${selectedToken.symbol}.`,
          );
        }
      } else if (nativeBalance !== null && amountBase + fee.feeWei > nativeBalance) {
        throw new Error(
          `Insufficient ${chain.nativeSymbol} balance. You hold ${formatUnits(nativeBalance, 18)} ${chain.nativeSymbol}; the transfer and estimated fee need about ${formatUnits(amountBase + fee.feeWei, 18)} ${chain.nativeSymbol}.`,
        );
      }

      const tx: PreparedEvmTx = {
        chain,
        from: address,
        to: callTo,
        valueWei,
        data,
        assetSymbol,
        assetKind: selectedToken ? "erc20" : "native",
        amountBaseUnits: amountBase,
        amountDecimals: assetDecimals,
        fee,
      };
      setPreview({ tx, recipient: destTrim, amountText: amount.trim(), tokenAddress: selectedToken ? selectedToken.address : null });
    } catch (err) {
      setPreviewError(evmErrorText(err));
    } finally {
      setPreviewing(false);
    }
  };

  const send = async () => {
    if (!preview) return;
    setSending(true);
    setSendError(null);
    setOutcome(null);
    try {
      const hash = await sendEvmTransaction(provider, preview.tx);
      setOutcome({ hash, status: "pending", blockNumber: null, error: null });
      const final = await waitForEvmReceipt(provider, hash);
      setOutcome(final);
      if (final.status === "confirmed") onConfirmed();
    } catch (err) {
      setSendError(evmErrorText(err));
    } finally {
      setSending(false);
    }
  };

  const reset = () => {
    setDest("");
    setAmount("");
    setPreview(null);
    setPreviewError(null);
    setSendError(null);
    setOutcome(null);
  };

  const outcomeTone: "up" | "down" | "warn" = outcome?.status === "confirmed" ? "up" : outcome?.status === "pending" ? "warn" : "down";
  const outcomeLabel = outcome?.status === "confirmed" ? "Confirmed" : outcome?.status === "pending" ? "Pending" : "Failed";
  const txUrl = preview ? explorerTxUrl(preview.tx.chain, outcome?.hash ?? "") : null;

  return (
    <div className="border-b border-line/70 bg-surface-2/15 p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="kicker flex items-center gap-2">
          <Send size={13} className="text-accent" /> Send · approved in your wallet
        </p>
        <span className="num text-[11.5px] text-muted">
          {nativeBalance !== null ? `Available ${formatUnits(nativeBalance, 18)} ${chain.nativeSymbol}` : `${chain.nativeSymbol} balance unavailable`}
        </span>
      </div>
      <p className="mt-1.5 max-w-3xl text-[12px] leading-relaxed text-muted">
        The transfer is prepared in your browser for {chain.label}. Review every field first, then your wallet opens its own approval screen. Nothing is signed or sent unless you approve it there. Only native {chain.nativeSymbol} and the tracked ERC-20 tokens on {chain.label} can be sent here.
      </p>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Asset" htmlFor="evm-send-asset">
          <select id="evm-send-asset" className="input" value={assetKey} onChange={(e) => setAssetKey(e.target.value)} disabled={sending}>
            <option value="native">{chain.nativeSymbol} (native)</option>
            {supportedTokens.map((t) => (
              <option key={t.address} value={t.address}>
                {t.symbol} — {t.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={`Amount (${assetSymbol})`} htmlFor="evm-send-amount" hint={`Up to ${assetDecimals} decimal places.`}>
          <input
            id="evm-send-amount"
            type="text"
            inputMode="decimal"
            className="input num"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="e.g. 0.01"
            autoComplete="off"
            spellCheck={false}
            disabled={sending}
          />
        </Field>
        <Field label="Destination address" htmlFor="evm-send-to" className="sm:col-span-2" hint="Check this address carefully — on-chain transfers cannot be reversed.">
          <input
            id="evm-send-to"
            className="input font-mono text-[12px]"
            value={dest}
            onChange={(e) => setDest(e.target.value)}
            placeholder="0x…"
            autoComplete="off"
            spellCheck={false}
            disabled={sending}
          />
        </Field>
        <div className="flex items-end sm:col-span-2">
          <button type="button" className="btn w-full sm:w-auto" onClick={() => void review()} disabled={previewing || sending || !dest.trim() || !amount.trim()}>
            {previewing ? <Spinner size={13} /> : null}
            {previewing ? "Building preview…" : preview ? "Refresh preview" : "Preview transfer"}
          </button>
        </div>
      </div>

      {previewError && <div className="mt-3"><InlineError message={previewError} /></div>}

      {preview && (
        <div className="mt-4 rounded-xl border border-line bg-surface/70 p-4" aria-live="polite">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12.5px] font-medium text-ink">Transfer preview</p>
            <Badge tone="down">Real funds · {preview.tx.chain.label}</Badge>
          </div>
          <dl className="grid gap-x-6 gap-y-1.5 text-[12px] sm:grid-cols-[170px_minmax(0,1fr)]">
            <dt className="text-muted">Network</dt>
            <dd className="text-ink">{preview.tx.chain.label} (chainId {preview.tx.chain.chainId})</dd>
            <dt className="text-muted">From</dt>
            <dd className="num break-all font-mono text-[11.5px] text-ink">{shortEvmAddress(preview.tx.from, 8, 6)}</dd>
            <dt className="text-muted">{preview.tx.assetKind === "erc20" ? "Recipient" : "To"}</dt>
            <dd className="num break-all font-mono text-[11.5px] text-ink">{preview.recipient}</dd>
            {preview.tokenAddress && (
              <>
                <dt className="text-muted">Token contract</dt>
                <dd className="num break-all font-mono text-[11.5px] text-ink">{preview.tokenAddress}</dd>
              </>
            )}
            <dt className="text-muted">Asset</dt>
            <dd className="text-ink">
              {preview.tx.assetSymbol} ({preview.tx.assetKind === "erc20" ? "ERC-20 token" : "native asset"})
            </dd>
            <dt className="text-muted">Amount</dt>
            <dd className="num text-ink">
              {preview.amountText} {preview.tx.assetSymbol}
            </dd>
            <dt className="text-muted">Estimated network fee</dt>
            <dd className="num text-ink">
              {formatUnits(preview.tx.fee.feeWei, 18)} {preview.tx.chain.nativeSymbol}
              <span className="ml-2 text-[11px] text-muted">
                (gas {preview.tx.fee.gasLimit.toString()} × {gweiText(preview.tx.fee.gasPriceWei)} gwei)
              </span>
            </dd>
          </dl>

          <p className="mt-3 flex items-start gap-2 rounded-lg border border-down/30 bg-down/[0.05] px-3 py-2 text-[11.5px] leading-relaxed text-muted">
            <AlertTriangle size={13} className="mt-0.5 shrink-0 text-down" />
            <span>
              This sends real funds on {preview.tx.chain.label}. The fee is an estimate from your wallet&apos;s RPC; the final fee is set when the transaction is included. Your wallet will ask you to approve and sign — Avel never signs by itself, and on-chain transfers cannot be reversed.
            </span>
          </p>

          {!outcome && (
            <button type="button" className="btn btn-primary mt-3 w-full" onClick={() => void send()} disabled={sending}>
              <Send size={14} /> {sending ? "Waiting for wallet approval…" : "Sign & send in wallet"}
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
        <div
          className={cn(
            "mt-3 rounded-xl border px-3.5 py-3",
            outcome.status === "confirmed" ? "border-up/35 bg-up/[0.05]" : outcome.status === "pending" ? "border-warn/35 bg-warn/[0.06]" : "border-down/35 bg-down/[0.05]",
          )}
          role="status"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12.5px] font-medium text-ink">Transaction {outcomeLabel.toLowerCase()}</p>
            <Badge tone={outcomeTone}>{outcomeLabel}</Badge>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px]">
            <span className="sym break-all" title={outcome.hash}>{shortEvmAddress(outcome.hash, 10, 8)}</span>
            {txUrl && (
              <a href={txUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11.5px] font-medium text-accent hover:underline">
                View on explorer <ExternalLink size={11} />
              </a>
            )}
          </div>
          {outcome.error && <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">{outcome.error}</p>}
          {outcome.status === "confirmed" && (
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">
              Confirmed on {preview?.tx.chain.label ?? chain.label}
              {outcome.blockNumber !== null ? ` in block ${outcome.blockNumber.toLocaleString("en-US")}` : ""}. Balances were refreshed.
            </p>
          )}
          {outcome.status !== "pending" && (
            <button type="button" className="btn btn-sm mt-3" onClick={reset}>
              Prepare another transfer
            </button>
          )}
        </div>
      )}
    </div>
  );
}
