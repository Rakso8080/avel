"use client";

/**
 * Phantom wallet helpers (read-only).
 *
 * Uses Phantom's injected provider (`window.phantom.solana`, Wallet
 * Standard-compatible; legacy `window.solana` is accepted only when it reports
 * `isPhantom === true`). Everything here reads public data only: Avel never
 * asks for a seed phrase or private key, and there is no signing code path.
 *
 * On-chain reads use the public Solana mainnet-beta JSON-RPC endpoint. It is
 * rate-limited and unauthenticated; callers must show errors honestly and must
 * never substitute invented balances.
 */

export const SOLANA_RPC_URL = "https://api.mainnet-beta.solana.com";
export const SOLANA_NETWORK_LABEL = "Solana mainnet-beta";
/** SPL Token program (the classic token program used by most wallets). */
export const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const PHANTOM_DOWNLOAD_URL = "https://phantom.app/download";
export const SOLSCAN_BASE = "https://solscan.io";

export interface PhantomPublicKey {
  toString(): string;
  toBase58?(): string;
}

export interface PhantomConnectResult {
  publicKey: PhantomPublicKey;
}

export interface PhantomSignAndSendResult {
  signature: string;
  publicKey?: PhantomPublicKey;
}

/** Minimal surface of the injected Phantom provider that this app uses.
 *
 * `signAndSendTransaction` only ever runs after the user presses an explicit
 * "Sign & send in Phantom" button. Phantom itself shows the approval screen;
 * Avel never sees the seed phrase or private key. The transaction is built in
 * the browser by `lib/walletTx.ts`.
 */
export interface PhantomProvider {
  isPhantom?: boolean;
  publicKey?: PhantomPublicKey | null;
  isConnected?: boolean | null;
  connect(opts?: { onlyIfTrusted?: boolean }): Promise<PhantomConnectResult>;
  disconnect(): Promise<void>;
  signAndSendTransaction?(transaction: unknown, options?: unknown): Promise<PhantomSignAndSendResult>;
  signTransaction?(transaction: unknown, options?: unknown): Promise<unknown>;
  on?(event: string, handler: (...args: any[]) => void): void;
  off?(event: string, handler: (...args: any[]) => void): void;
  removeListener?(event: string, handler: (...args: any[]) => void): void;
}

type PhantomWindow = Window & {
  phantom?: { solana?: PhantomProvider };
  solana?: PhantomProvider & { isPhantom?: boolean };
};

/** Return the injected Phantom provider, or null when Phantom is not present. SSR-safe. */
export function getPhantomProvider(): PhantomProvider | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as PhantomWindow;
  const modern = w.phantom?.solana;
  if (modern && modern.isPhantom !== false && typeof modern.connect === "function") return modern;
  const legacy = w.solana;
  if (legacy && legacy.isPhantom === true && typeof legacy.connect === "function") return legacy;
  return null;
}

/** Remove a provider event listener using whichever API the provider exposes. */
export function removeProviderListener(provider: PhantomProvider, event: string, handler: (...args: any[]) => void): void {
  try {
    if (typeof provider.off === "function") provider.off(event, handler);
    else if (typeof provider.removeListener === "function") provider.removeListener(event, handler);
  } catch {
    /* provider already torn down */
  }
}

export function errorText(err: unknown): string {
  if (err && typeof err === "object" && "message" in err && typeof (err as { message?: unknown }).message === "string") {
    const msg = (err as { message: string }).message.trim();
    if (msg) return msg;
  }
  if (err && typeof err === "object" && "code" in err) {
    const code = (err as { code?: unknown }).code;
    if (code === 4001) return "The request was rejected in the wallet.";
  }
  const text = String(err ?? "").trim();
  return text || "Something went wrong.";
}

/** True when an error is the user declining the request inside their wallet. */
export function isWalletRejection(err: unknown): boolean {
  if (!err) return false;
  const code = typeof err === "object" && "code" in err ? (err as { code?: unknown }).code : undefined;
  const msg = errorText(err).toLowerCase();
  return code === 4001 || msg.includes("user rejected") || msg.includes("rejected the request") || msg.includes("declined") || msg.includes("user denied");
}

/* ── JSON-RPC ───────────────────────────────────────────────────────────── */

let rpcSequence = 0;

interface RpcEnvelope<T> {
  jsonrpc?: string;
  id?: number;
  result?: T;
  error?: { code?: number; message?: string };
}

/** POST a JSON-RPC 2.0 request to the public Solana RPC. Throws a readable Error on failure. */
export async function rpcCall<T>(method: string, params: unknown[], timeoutMs = 15000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let res: Response;
    try {
      res = await fetch(SOLANA_RPC_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcSequence, method, params }),
        signal: controller.signal,
      });
    } catch (err: any) {
      if (err?.name === "AbortError") throw new Error("The Solana RPC request timed out. Try again.");
      throw new Error("Could not reach the Solana RPC. Check your connection and try again.");
    }
    if (!res.ok) {
      let detail = "";
      try {
        const text = await res.text();
        if (text && text.length <= 160) detail = ` — ${text}`;
      } catch {
        /* ignore body read errors */
      }
      throw new Error(`Solana RPC returned HTTP ${res.status}${detail}`);
    }
    let json: RpcEnvelope<T>;
    try {
      json = (await res.json()) as RpcEnvelope<T>;
    } catch {
      throw new Error("Solana RPC returned an unreadable response.");
    }
    if (json.error) {
      const code = json.error.code ? ` (${json.error.code})` : "";
      throw new Error(`${json.error.message || "Solana RPC error"}${code}`);
    }
    if (json.result === undefined) throw new Error("Solana RPC returned no result.");
    return json.result;
  } finally {
    clearTimeout(timer);
  }
}

/* ── Pure parsing helpers ───────────────────────────────────────────────── */

export interface RpcBalanceResult {
  context?: { slot?: number };
  value?: number | string;
}

/** Lamports (1 SOL = 1,000,000,000 lamports) to SOL. Returns 0 for invalid input. */
export function lamportsToSol(lamports: bigint | number | string | null | undefined): number {
  if (lamports === null || lamports === undefined) return 0;
  try {
    const n = typeof lamports === "bigint" ? Number(lamports) : Number(lamports);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n / 1e9;
  } catch {
    return 0;
  }
}

/** Shorten a public address: "7xKX…9Qm2". */
export function shortAddress(address: string, head = 4, tail = 4): string {
  const a = (address || "").trim();
  if (!a) return "";
  if (a.length <= head + tail + 1) return a;
  return `${a.slice(0, head)}…${a.slice(-tail)}`;
}

export function solscanTxUrl(signature: string): string {
  return `${SOLSCAN_BASE}/tx/${encodeURIComponent(signature)}`;
}

export function solscanAccountUrl(address: string): string {
  return `${SOLSCAN_BASE}/account/${encodeURIComponent(address)}`;
}

export interface TokenHolding {
  mint: string;
  /** UI amount (already adjusted for decimals). Always > 0. */
  amount: number;
  decimals: number;
}

/**
 * Parse `getTokenAccountsByOwner` (jsonParsed) into non-zero holdings,
 * aggregated per mint and sorted by amount, largest first.
 */
export function parseTokenAccounts(result: unknown): TokenHolding[] {
  const rows = Array.isArray((result as { value?: unknown } | null)?.value) ? ((result as { value: unknown[] }).value as unknown[]) : [];
  const totals = new Map<string, TokenHolding>();
  for (const row of rows) {
    const info = (row as any)?.account?.data?.parsed?.info;
    const tokenAmount = info?.tokenAmount;
    const mint = info?.mint;
    if (typeof mint !== "string" || !tokenAmount) continue;
    const decimals = Number(tokenAmount.decimals ?? 0) || 0;
    let amount = Number(tokenAmount.uiAmount);
    if (!Number.isFinite(amount)) {
      const raw = Number(tokenAmount.amount ?? 0);
      amount = Number.isFinite(raw) ? raw / 10 ** decimals : 0;
    }
    if (!Number.isFinite(amount) || amount <= 0) continue;
    const existing = totals.get(mint);
    if (existing) existing.amount += amount;
    else totals.set(mint, { mint, amount, decimals });
  }
  return Array.from(totals.values()).sort((a, b) => b.amount - a.amount);
}

export interface WalletTx {
  signature: string;
  slot: number;
  /** Unix seconds, or null when the RPC has no block time for the signature. */
  blockTime: number | null;
  /** Null when the transaction succeeded; otherwise the RPC error object. */
  err: unknown;
}

/** Parse `getSignaturesForAddress` rows. */
export function parseSignatures(result: unknown): WalletTx[] {
  const rows = Array.isArray(result) ? (result as unknown[]) : [];
  const out: WalletTx[] = [];
  for (const row of rows) {
    const r = row as { signature?: unknown; slot?: unknown; blockTime?: unknown; err?: unknown };
    if (typeof r?.signature !== "string" || !r.signature) continue;
    out.push({
      signature: r.signature,
      slot: Number.isFinite(Number(r.slot)) ? Number(r.slot) : 0,
      blockTime: typeof r.blockTime === "number" && Number.isFinite(r.blockTime) ? r.blockTime : null,
      err: r.err ?? null,
    });
  }
  return out;
}

/** Copy text to the clipboard with a legacy fallback. Returns success. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to legacy path */
  }
  try {
    if (typeof document === "undefined") return false;
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "0";
    ta.style.left = "0";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
