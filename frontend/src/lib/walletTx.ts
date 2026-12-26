"use client";

/**
 * Solana transaction construction and confirmation (non-custodial).
 *
 * The browser builds a real legacy Solana transaction with @solana/web3.js.
 * The user's wallet (Phantom) shows its own approval screen and signs it; Avel
 * never sees the seed phrase or private key and never signs by itself.
 *
 * Only native SOL transfers are enabled in this build. SPL token transfers
 * need associated-token-account handling and are left to the wallet app.
 */

import {
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
} from "@solana/web3.js";
import { SOLANA_RPC_URL, isWalletRejection, type PhantomProvider } from "@/lib/phantom";

export const SOLANA_CONNECTION = new Connection(SOLANA_RPC_URL, "confirmed");

export interface PreparedSolTransfer {
  transaction: Transaction;
  from: string;
  to: string;
  lamports: number;
  amountSol: number;
  feeLamports: number | null;
  feeSol: number | null;
  blockhash: string;
  lastValidBlockHeight: number;
  preparedAt: number;
}

export interface SolTransferOutcome {
  signature: string;
  status: "confirmed" | "failed" | "pending" | "expired";
  error: string | null;
}

/** Return an error message for an invalid Solana address, or null when it is valid. */
export function validateSolanaAddress(address: string): string | null {
  const value = (address || "").trim();
  if (!value) return "Enter the destination Solana address.";
  try {
    // PublicKey throws for invalid base58 or a decoded length other than 32 bytes.
    new PublicKey(value);
    return null;
  } catch {
    return "This is not a valid Solana address (base58, 32 bytes).";
  }
}

/** Parse a positive decimal amount into lamports. Returns null when invalid. */
export function parseSolAmount(input: string): { sol: number; lamports: number } | null {
  const text = (input || "").trim();
  if (!text) return null;
  if (!/^\d*\.?\d+$/.test(text)) return null;
  const sol = Number(text);
  if (!Number.isFinite(sol) || sol <= 0) return null;
  const lamports = Math.round(sol * LAMPORTS_PER_SOL);
  if (!Number.isSafeInteger(lamports) || lamports < 1) return null;
  return { sol, lamports };
}

export function lamportsToSolNumber(lamports: number): number {
  return lamports / LAMPORTS_PER_SOL;
}

/**
 * Build a SOL transfer and load a fresh blockhash. The fee is read from the
 * cluster with getFeeForMessage; when that fails the fee stays null and the UI
 * shows "unavailable" instead of guessing.
 */
export async function prepareSolTransfer(input: {
  from: string;
  to: string;
  amountSol: number;
}): Promise<PreparedSolTransfer> {
  const fromKey = new PublicKey(input.from);
  const toKey = new PublicKey(input.to);
  const lamports = Math.round(input.amountSol * LAMPORTS_PER_SOL);
  if (!Number.isSafeInteger(lamports) || lamports < 1) {
    throw new Error("Enter an amount greater than 0 SOL.");
  }
  const transaction = new Transaction().add(
    SystemProgram.transfer({ fromPubkey: fromKey, toPubkey: toKey, lamports }),
  );
  const { blockhash, lastValidBlockHeight } = await SOLANA_CONNECTION.getLatestBlockhash("confirmed");
  transaction.recentBlockhash = blockhash;
  transaction.feePayer = fromKey;

  let feeLamports: number | null = null;
  try {
    // compileMessage() returns the legacy Message; the RPC accepts its serialised bytes.
    const message = transaction.compileMessage();
    const feeResult = await (SOLANA_CONNECTION as unknown as {
      getFeeForMessage: (msg: unknown, commitment?: string) => Promise<{ value: number | null }>;
    }).getFeeForMessage(message, "confirmed");
    const value = feeResult?.value;
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) feeLamports = value;
  } catch {
    feeLamports = null;
  }

  return {
    transaction,
    from: fromKey.toBase58(),
    to: toKey.toBase58(),
    lamports,
    amountSol: lamports / LAMPORTS_PER_SOL,
    feeLamports,
    feeSol: feeLamports !== null ? feeLamports / LAMPORTS_PER_SOL : null,
    blockhash,
    lastValidBlockHeight,
    preparedAt: Date.now(),
  };
}

/**
 * Ask the wallet to approve, sign and broadcast the prepared transaction.
 * Phantom shows its own confirmation screen; a user rejection throws a clear error.
 */
export async function sendPreparedSolTransfer(
  provider: PhantomProvider,
  prepared: PreparedSolTransfer,
): Promise<{ signature: string }> {
  if (typeof provider.signAndSendTransaction !== "function") {
    throw new Error("This wallet provider does not expose signAndSendTransaction. Update Phantom and try again.");
  }
  try {
    const result = await provider.signAndSendTransaction(prepared.transaction);
    const signature = result?.signature ? String(result.signature) : "";
    if (!signature) throw new Error("Phantom did not return a transaction signature.");
    return { signature };
  } catch (err) {
    if (isWalletRejection(err)) throw new Error("You declined the request in Phantom. Nothing was sent.");
    throw err;
  }
}

/** Poll the cluster until the signature is confirmed/finalised, fails, or the blockhash expires. */
export async function waitForSolanaSignature(
  signature: string,
  options: { blockhash?: string; lastValidBlockHeight?: number; timeoutMs?: number } = {},
): Promise<SolTransferOutcome> {
  const timeoutMs = options.timeoutMs ?? 90000;
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await SOLANA_CONNECTION.getSignatureStatuses([signature], { searchTransactionHistory: true });
      const status = res?.value?.[0] ?? null;
      if (status) {
        if (status.err) {
          return { signature, status: "failed", error: `The transaction failed on-chain (${JSON.stringify(status.err)}).` };
        }
        if (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized") {
          return { signature, status: "confirmed", error: null };
        }
      }
      if (options.lastValidBlockHeight !== undefined) {
        try {
          const height = await SOLANA_CONNECTION.getBlockHeight("confirmed");
          if (height > options.lastValidBlockHeight) {
            return { signature, status: "expired", error: "The blockhash expired before the transaction was confirmed. It may still land later — check Solscan before retrying." };
          }
        } catch {
          /* height check is best-effort */
        }
      }
    } catch {
      /* transient RPC error: keep polling */
    }
    await new Promise((resolve) => setTimeout(resolve, 1800));
  }
  return {
    signature,
    status: "pending",
    error: "Confirmation is taking longer than expected. The transaction was broadcast; check Solscan for its final status.",
  };
}
