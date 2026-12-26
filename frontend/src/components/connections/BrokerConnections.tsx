"use client";

/**
 * Broker connection list for the Connections Center.
 *
 * Presentational: the page fetches GET /api/brokers once (also used for the
 * masthead summary) and passes the state in. Rows are rendered exactly as the
 * API describes them — a provider without an adapter is never shown as
 * connectable, and a connection is never implied when none exists.
 */

import Link from "next/link";
import { ArrowUpRight, ExternalLink, RefreshCw, ShieldCheck } from "lucide-react";
import { Badge, ErrorState } from "@/components/ui";

export interface BrokerConnection {
  broker: string;
  connected: boolean;
  environment: string;
  read_only: boolean;
  trading_enabled: boolean;
  kill_switch: boolean;
  last_connected_at?: string | null;
  last_status?: string;
  created_at?: string | null;
  required_confirmation_to_enable?: string;
}

export interface BrokerRow {
  name: string;
  label: string;
  implemented: boolean;
  requires_key?: boolean;
  environments?: string[];
  capabilities?: string[];
  docs_url?: string;
  note?: string;
  connection: BrokerConnection | null;
  status: string;
}

export interface BrokersResponse {
  brokers: BrokerRow[];
  live_trading_note?: string;
}

function BrokerRowView({ row }: { row: BrokerRow }) {
  const conn = row.connection;
  const connected = row.status === "connected" && Boolean(conn?.connected);
  const canSubmit = Boolean(conn && conn.trading_enabled && !conn.read_only && !conn.kill_switch);
  const connectable = row.implemented;

  return (
    <div className="grid gap-4 p-5 sm:p-6 md:grid-cols-[minmax(0,1fr)_264px]">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-display text-[1.25rem] leading-none text-ink">{row.label}</h3>
          {row.implemented ? <Badge tone="info">Adapter implemented</Badge> : <Badge tone="warn">No adapter in this build</Badge>}
        </div>
        {row.note && <p className="mt-2.5 max-w-2xl text-[12.5px] leading-relaxed text-muted">{row.note}</p>}
        {row.capabilities && row.capabilities.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-[11.5px] leading-snug text-muted">
            {row.capabilities.map((cap) => (
              <li key={cap} className="flex items-start gap-1.5">
                <span className="mt-[5px] h-1 w-1 shrink-0 rounded-full bg-muted/60" />
                <span>{cap}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
          {row.environments && row.environments.length > 0 && (
            <span>
              Environments: {row.environments.join(", ")}
              {row.implemented ? "" : " (planned)"}
            </span>
          )}
          {row.docs_url && (
            <a
              href={row.docs_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
            >
              Provider API documentation <ExternalLink size={11} />
            </a>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2.5 md:border-l md:border-line/60 md:pl-5">
        {connectable ? (
          conn ? (
            <>
              <div className="flex flex-wrap gap-1.5">
                <Badge tone={connected ? "up" : "neutral"}>
                  <span className={`h-1.5 w-1.5 rounded-full ${connected ? "bg-up" : "bg-muted"}`} />
                  {connected ? "Connected" : "Connection disabled"}
                </Badge>
                <Badge tone={conn.environment === "live" ? "warn" : "info"}>
                  {conn.environment === "live" ? "Live · real money" : conn.environment === "paper" ? "Paper account" : conn.environment}
                </Badge>
                <Badge tone={canSubmit ? "warn" : "neutral"}>{canSubmit ? "Order submission enabled" : "Read-only"}</Badge>
                {conn.kill_switch && <Badge tone="down">Kill switch engaged</Badge>}
              </div>
              {conn.last_status && <p className="text-[11.5px] text-muted">Last status: {conn.last_status}</p>}
              <p className="text-[11.5px] leading-relaxed text-muted">
                Orders still need an explicit preview and confirmation. Manage permissions, the kill switch and orders in the broker console.
              </p>
              <Link href={`/live?broker=${row.name}`} className="btn btn-sm w-fit">
                Manage in broker console <ArrowUpRight size={13} />
              </Link>
            </>
          ) : (
            <>
              <Badge tone="neutral">Not connected</Badge>
              <p className="text-[11.5px] leading-relaxed text-muted">
                Connect with your own {row.label} API keys in the broker console. New connections start read-only; order submission needs a typed confirmation and your account must be eligible.
                {row.environments && row.environments.length === 1 && row.environments[0] === "live"
                  ? " This adapter supports live accounts only (real money)."
                  : ""}
              </p>
              <Link href={`/live?broker=${row.name}`} className="btn btn-primary btn-sm w-fit">
                Connect {row.label} <ArrowUpRight size={13} />
              </Link>
            </>
          )
        ) : (
          <>
            <Badge tone="warn">Not available</Badge>
            <p className="text-[11.5px] leading-relaxed text-muted">
              No adapter is built for {row.label} in this version. Avel cannot connect it yet and does not show it as connected.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

export function BrokerList({
  brokers,
  liveTradingNote,
  loading,
  error,
  onRetry,
}: {
  brokers: BrokerRow[];
  liveTradingNote: string | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  if (error && brokers.length === 0) {
    return <ErrorState message={`Broker connections unavailable: ${error}`} onRetry={onRetry} />;
  }
  if (loading && brokers.length === 0) {
    return (
      <div className="overflow-hidden rounded-2xl border border-line/75 bg-surface/70" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className={`grid gap-4 p-5 sm:p-6 md:grid-cols-[minmax(0,1fr)_264px] ${i > 0 ? "border-t border-line/60" : ""}`}>
            <div className="space-y-2.5">
              <div className="skeleton h-5 w-40" />
              <div className="skeleton h-3 w-full max-w-xl" />
              <div className="skeleton h-3 w-2/3 max-w-md" />
            </div>
            <div className="space-y-2.5 md:border-l md:border-line/60 md:pl-5">
              <div className="skeleton h-5 w-24" />
              <div className="skeleton h-3 w-full" />
            </div>
          </div>
        ))}
        <p className="px-5 pb-4 text-[11.5px] text-muted" role="status">
          Loading broker availability…
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-2xl border border-line/75 bg-surface/70">
        <div className="divide-y divide-line/60">
          {brokers.map((row) => (
            <BrokerRowView key={row.name} row={row} />
          ))}
        </div>
      </div>
      {error && <p className="text-[11.5px] text-warn">Could not refresh broker availability: {error}</p>}
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-line/70 bg-surface-2/25 px-4 py-3.5">
        <p className="flex max-w-3xl items-start gap-2 text-[12px] leading-relaxed text-muted">
          <ShieldCheck size={14} className="mt-0.5 shrink-0 text-accent" />
          <span>
            {liveTradingNote ||
              "Live trading is optional and disabled by default. AI analysis never authorises or submits orders. Every live order needs explicit user confirmation."}
          </span>
        </p>
        <button type="button" onClick={onRetry} disabled={loading} className="btn btn-ghost btn-sm disabled:opacity-60">
          <RefreshCw size={13} className={loading ? "animate-spin" : ""} /> {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>
    </div>
  );
}
