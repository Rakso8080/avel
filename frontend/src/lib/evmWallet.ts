"use client";

/**
 * EVM injected wallet helpers (MetaMask, Brave, Rabby and other EIP-1193 wallets).
 *
 * Read paths: eth_requestAccounts, eth_chainId, eth_getBalance, ERC-20 balanceOf.
 * Write path: eth_sendTransaction only — the wallet shows its own confirmation
 * screen and signs; Avel never sees a private key or seed phrase.
 *
 * WalletConnect is not configured (it needs a relay project ID) and swaps,
 * approvals, staking or DeFi interactions are not enabled in this build.
 */

export interface Eip1193Provider {
  isMetaMask?: boolean;
  isRabby?: boolean;
  isBraveWallet?: boolean;
  isCoinbaseWallet?: boolean;
  request(args: { method: string; params?: unknown[] | object }): Promise<unknown>;
  on?(event: string, handler: (...args: any[]) => void): void;
  removeListener?(event: string, handler: (...args: any[]) => void): void;
}

interface EvmWindow extends Window {
  ethereum?: Eip1193Provider;
  providers?: Eip1193Provider[];
}

export interface EvmChain {
  id: string;
  chainId: number;
  chainIdHex: string;
  label: string;
  nativeSymbol: string;
  explorer: string;
  rpcUrl: string;
  /** Whether the explorer has a transaction-history indexer we can link to. */
  supportsAddressHistoryLink: boolean;
}

export interface EvmToken {
  symbol: string;
  name: string;
  address: string;
  decimals: number;
}

export const EVM_CHAINS: EvmChain[] = [
  { id: "ethereum", chainId: 1, chainIdHex: "0x1", label: "Ethereum", nativeSymbol: "ETH", explorer: "https://etherscan.io", rpcUrl: "https://eth.llamarpc.com", supportsAddressHistoryLink: true },
  { id: "base", chainId: 8453, chainIdHex: "0x2105", label: "Base", nativeSymbol: "ETH", explorer: "https://basescan.org", rpcUrl: "https://mainnet.base.org", supportsAddressHistoryLink: true },
  { id: "arbitrum", chainId: 42161, chainIdHex: "0xa4b1", label: "Arbitrum One", nativeSymbol: "ETH", explorer: "https://arbiscan.io", rpcUrl: "https://arb1.arbitrum.io/rpc", supportsAddressHistoryLink: true },
  { id: "optimism", chainId: 10, chainIdHex: "0xa", label: "OP Mainnet", nativeSymbol: "ETH", explorer: "https://optimistic.etherscan.io", rpcUrl: "https://mainnet.optimism.io", supportsAddressHistoryLink: true },
  { id: "polygon", chainId: 137, chainIdHex: "0x89", label: "Polygon PoS", nativeSymbol: "POL", explorer: "https://polygonscan.com", rpcUrl: "https://polygon-rpc.com", supportsAddressHistoryLink: true },
];

const TOKENS: Record<string, EvmToken[]> = {
  ethereum: [
    { symbol: "USDC", name: "USD Coin", address: "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", decimals: 6 },
    { symbol: "USDT", name: "Tether USD", address: "0xdac17f958d2ee523a2206206994597c13d831ec7", decimals: 6 },
    { symbol: "DAI", name: "Dai Stablecoin", address: "0x6b175474e89094c44da98b954eedeac495271d0f", decimals: 18 },
    { symbol: "WETH", name: "Wrapped Ether", address: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2", decimals: 18 },
    { symbol: "WBTC", name: "Wrapped Bitcoin", address: "0x2260fac5e5542a773aa44fbcfedf7c193bc2c599", decimals: 8 },
  ],
  base: [
    { symbol: "USDC", name: "USD Coin", address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", decimals: 6 },
    { symbol: "WETH", name: "Wrapped Ether", address: "0x4200000000000000000000000000000000000006", decimals: 18 },
    { symbol: "DAI", name: "Dai Stablecoin", address: "0x50c5725949a6f0c72e6c4a641f24049a917db0cb", decimals: 18 },
  ],
  arbitrum: [
    { symbol: "USDC", name: "USD Coin", address: "0xaf88d065e77c8cc2239327c5edb3a432268e5831", decimals: 6 },
    { symbol: "USDT", name: "Tether USD", address: "0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9", decimals: 6 },
    { symbol: "WETH", name: "Wrapped Ether", address: "0x82af49447d8a07e3bd95bd0d56f35241523fbab1", decimals: 18 },
    { symbol: "WBTC", name: "Wrapped Bitcoin", address: "0x2f2a2543b76a4166549f7aab2e75bef0aefc5b0f", decimals: 8 },
  ],
  optimism: [
    { symbol: "USDC", name: "USD Coin", address: "0x0b2c639c533813f4aa9d7837caf62653d097ff85", decimals: 6 },
    { symbol: "USDT", name: "Tether USD", address: "0x94b008aa00579c1307b0ef2c499ad98a8ce58e58", decimals: 6 },
    { symbol: "WETH", name: "Wrapped Ether", address: "0x4200000000000000000000000000000000000006", decimals: 18 },
  ],
  polygon: [
    { symbol: "USDC", name: "USD Coin", address: "0x3c499c542cef5e3811e1192ce70d8cc03d5c3359", decimals: 6 },
    { symbol: "USDT", name: "Tether USD", address: "0xc2132d05d31c914a87c6611c10748aeb04b58e8f", decimals: 6 },
    { symbol: "WETH", name: "Wrapped Ether", address: "0x7ceb23fd6bc0add59e62ac25578270cff1b9f619", decimals: 18 },
  ],
};

export function tokensForChain(chainId: number): EvmToken[] {
  const chain = EVM_CHAINS.find((c) => c.chainId === chainId);
  return chain ? TOKENS[chain.id] ?? [] : [];
}

export function getEvmProvider(): Eip1193Provider | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as EvmWindow;
  if (w.ethereum && typeof w.ethereum.request === "function") return w.ethereum;
  if (Array.isArray(w.providers)) {
    const found = w.providers.find((p) => p && typeof p.request === "function");
    if (found) return found;
  }
  return null;
}

/** Best-effort label for the injected wallet. */
export function evmProviderName(provider: Eip1193Provider | null): string {
  if (!provider) return "EVM wallet";
  if (provider.isMetaMask) return "MetaMask";
  if (provider.isRabby) return "Rabby";
  if (provider.isBraveWallet) return "Brave Wallet";
  if (provider.isCoinbaseWallet) return "Coinbase Wallet";
  return "Injected EVM wallet";
}

export function chainFromHex(chainIdHex: string | null | undefined): EvmChain | null {
  if (!chainIdHex) return null;
  let parsed: number;
  try {
    parsed = Number.parseInt(chainIdHex, 16);
  } catch {
    return null;
  }
  return EVM_CHAINS.find((c) => c.chainId === parsed) ?? null;
}

export function chainById(chainId: number): EvmChain | null {
  return EVM_CHAINS.find((c) => c.chainId === chainId) ?? null;
}

export function isEvmAddress(address: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test((address || "").trim());
}

export function shortEvmAddress(address: string, head = 6, tail = 4): string {
  const a = (address || "").trim();
  if (a.length <= head + tail + 1) return a;
  return `${a.slice(0, head)}…${a.slice(-tail)}`;
}

export function evmErrorText(err: unknown): string {
  if (err && typeof err === "object") {
    const e = err as { code?: number | string; message?: string; data?: { message?: string } };
    if (e.code === 4001) return "You declined the request in your wallet. Nothing was sent.";
    const message = (e.data?.message || e.message || "").trim();
    if (message) return message;
  }
  const text = String(err ?? "").trim();
  return text || "The wallet request failed.";
}

export function isEvmRejection(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: number | string; message?: string };
  const msg = (e.message || "").toLowerCase();
  return e.code === 4001 || e.code === "ACTION_REJECTED" || msg.includes("user rejected") || msg.includes("user denied");
}

export function explorerAddressUrl(chain: EvmChain | null, address: string): string | null {
  if (!chain || !address) return null;
  return `${chain.explorer}/address/${address}`;
}

export function explorerTxUrl(chain: EvmChain | null, hash: string): string | null {
  if (!chain || !hash) return null;
  return `${chain.explorer}/tx/${hash}`;
}

/* ── unit helpers (BigInt-safe) ─────────────────────────────────────────── */

export function formatUnits(value: bigint, decimals: number): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = abs % base;
  if (decimals === 0 || frac === 0n) return `${negative ? "-" : ""}${whole.toString()}`;
  const fracText = frac.toString().padStart(decimals, "0").replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole.toString()}${fracText ? `.${fracText.slice(0, 8)}` : ""}`;
}

/** Parse a positive decimal input to base units. Returns null when invalid. */
export function parseUnits(input: string, decimals: number): bigint | null {
  const text = (input || "").trim();
  if (!/^\d*\.?\d+$/.test(text)) return null;
  const [wholePart, fracPartRaw = ""] = text.split(".");
  if (fracPartRaw.length > decimals) return null;
  const frac = fracPartRaw.padEnd(decimals, "0");
  try {
    const value = BigInt((wholePart || "0") + (decimals > 0 ? frac : ""));
    return value > 0n ? value : null;
  } catch {
    return null;
  }
}

export function hexToBigInt(hex: unknown): bigint {
  try {
    const text = String(hex ?? "0x0");
    return text === "" ? 0n : BigInt(text);
  } catch {
    return 0n;
  }
}

/* ── read helpers ───────────────────────────────────────────────────────── */

export async function requestAccounts(provider: Eip1193Provider): Promise<string[]> {
  const res = await provider.request({ method: "eth_requestAccounts" });
  return Array.isArray(res) ? res.map(String) : [];
}

export async function getEvmChainId(provider: Eip1193Provider): Promise<string> {
  const res = await provider.request({ method: "eth_chainId" });
  return String(res ?? "0x0");
}

export async function getNativeBalance(provider: Eip1193Provider, address: string): Promise<bigint> {
  const res = await provider.request({ method: "eth_getBalance", params: [address, "latest"] });
  return hexToBigInt(res);
}

export interface Erc20Balance {
  token: EvmToken;
  balance: bigint;
  error?: string;
}

export async function getErc20Balances(provider: Eip1193Provider, chainId: number, address: string): Promise<Erc20Balance[]> {
  const tokens = tokensForChain(chainId);
  const owner = address.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  const out: Erc20Balance[] = [];
  for (const token of tokens) {
    try {
      const data = `0x70a08231${owner}`;
      const res = await provider.request({ method: "eth_call", params: [{ to: token.address, data }, "latest"] });
      out.push({ token, balance: hexToBigInt(res) });
    } catch (err) {
      out.push({ token, balance: 0n, error: evmErrorText(err) });
    }
  }
  return out;
}

/* ── chain switching ────────────────────────────────────────────────────── */

/**
 * Ask the wallet to switch to the target chain. If the wallet does not know the
 * chain (error 4902) it is offered once with wallet_addEthereumChain.
 * Returns "switched" | "added" | "rejected"; other errors are thrown.
 */
export async function switchEvmChain(provider: Eip1193Provider, chain: EvmChain): Promise<"switched" | "added"> {
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: chain.chainIdHex }] });
    return "switched";
  } catch (err) {
    const code = err && typeof err === "object" ? (err as { code?: number }).code : undefined;
    if (code === 4902) {
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: chain.chainIdHex,
            chainName: chain.label,
            nativeCurrency: { name: chain.nativeSymbol, symbol: chain.nativeSymbol, decimals: 18 },
            rpcUrls: [chain.rpcUrl],
            blockExplorerUrls: [chain.explorer],
          },
        ],
      });
      return "added";
    }
    throw err;
  }
}

/* ── send helpers ───────────────────────────────────────────────────────── */

export interface EvmFeeEstimate {
  gasPriceWei: bigint;
  gasLimit: bigint;
  feeWei: bigint;
}

export interface PreparedEvmTx {
  chain: EvmChain;
  from: string;
  to: string;
  /** Native value in wei (0n for ERC-20 transfers). */
  valueWei: bigint;
  /** Hex data (0x for native transfers, ERC-20 transfer calldata otherwise). */
  data: string;
  assetSymbol: string;
  assetKind: "native" | "erc20";
  amountBaseUnits: bigint;
  amountDecimals: number;
  fee: EvmFeeEstimate;
}

export function encodeErc20Transfer(to: string, amount: bigint): string {
  const recipient = to.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  const amountHex = amount.toString(16).padStart(64, "0");
  return `0xa9059cbb${recipient}${amountHex}`;
}

/** Estimate fee = gas limit × gas price from the wallet's RPC. Labelled as an estimate in the UI. */
export async function estimateEvmFee(
  provider: Eip1193Provider,
  tx: { from: string; to: string; valueHex: string; data: string },
): Promise<EvmFeeEstimate> {
  const [gasPriceRes, gasLimitRes] = await Promise.all([
    provider.request({ method: "eth_gasPrice" }),
    provider.request({ method: "eth_estimateGas", params: [tx] }),
  ]);
  const gasPriceWei = hexToBigInt(gasPriceRes);
  const gasLimit = hexToBigInt(gasLimitRes);
  if (gasPriceWei <= 0n || gasLimit <= 0n) throw new Error("The wallet did not return a usable gas estimate.");
  return { gasPriceWei, gasLimit, feeWei: gasPriceWei * gasLimit };
}

/**
 * Ask the wallet to confirm, sign and broadcast the transaction. The wallet
 * shows its own review screen; user rejection is reported clearly.
 */
export async function sendEvmTransaction(provider: Eip1193Provider, tx: PreparedEvmTx): Promise<string> {
  try {
    const res = await provider.request({
      method: "eth_sendTransaction",
      params: [
        {
          from: tx.from,
          to: tx.to,
          value: `0x${tx.valueWei.toString(16)}`,
          data: tx.data,
        },
      ],
    });
    const hash = String(res ?? "");
    if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new Error("The wallet did not return a transaction hash.");
    return hash;
  } catch (err) {
    if (isEvmRejection(err)) throw new Error("You declined the request in your wallet. Nothing was sent.");
    throw err;
  }
}

export interface EvmReceiptOutcome {
  hash: string;
  status: "confirmed" | "failed" | "pending";
  blockNumber: number | null;
  error: string | null;
}

export async function waitForEvmReceipt(provider: Eip1193Provider, hash: string, timeoutMs = 90000): Promise<EvmReceiptOutcome> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const receipt = (await provider.request({ method: "eth_getTransactionReceipt", params: [hash] })) as
        | { status?: string; blockNumber?: string }
        | null;
      if (receipt) {
        const ok = String(receipt.status ?? "") === "0x1";
        return {
          hash,
          status: ok ? "confirmed" : "failed",
          blockNumber: receipt.blockNumber ? Number.parseInt(receipt.blockNumber, 16) : null,
          error: ok ? null : "The transaction was included but reverted on-chain.",
        };
      }
    } catch {
      /* transient provider error: keep polling */
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return { hash, status: "pending", blockNumber: null, error: "The transaction is still pending in the mempool. Check the explorer for its final status." };
}

export function weiToNativeNumber(wei: bigint, decimals = 18): number {
  return Number(formatUnits(wei, decimals));
}
