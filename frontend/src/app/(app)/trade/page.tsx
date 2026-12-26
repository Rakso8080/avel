"use client";

/**
 * /trade — the unified, simple trading area.
 *
 * Explore every tracked market, see what is tradable where (demo, broker or
 * view only), open an asset page to buy or sell in a few steps, review your
 * transaction history, and see honest funding options.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Banknote,
  ChevronRight,
  Info,
  Landmark,
  Plug,
  Search,
  ShieldCheck,
  Sparkles,
  Wallet,
  X,
} from "lucide-react";
import { Masthead, MastButton } from "@/components/editorial";
import { Badge, EmptyState, ErrorState, LoadingBlock, Segmented } from "@/components/ui";
import { ActivityPanel } from "@/components/trade/ActivityPanel";
import { useApi, useQuotes } from "@/lib/hooks";
import { cn, fmtPct, fmtPrice } from "@/lib/format";
import {
  fmtMoney,
  loadTradeMode,
  saveTradeMode,
  type AssetsResponse,
  type FundingResponse,
  type SourcesResponse,
  type TradeAsset,
  type TradeMode,
} from "@/lib/trade";
import { useScreenReporter } from "@/lib/screen";

const CLASS_ORDER: Record<string, number> = { equity: 0, crypto: 1, index: 2, forex: 3, commodity: 4, bond: 5 };

type Availability = "all" | "demo-only" | "broker" | "view";

function availabilityOf(a: TradeAsset): Exclude<Availability, "all"> {
  if (a.view_only) return "view";
  if (a.brokers.length > 0) return "broker";
  return "demo-only";
}

export default function TradePage() {
  useScreenReporter("trade", { title: "Trade", visualization: "Unified trade area" });
  const assetsState = useApi<AssetsResponse>("/api/trade/assets", [], { refreshMs: 60000 });
  const sourcesState = useApi<SourcesResponse>("/api/trade/sources", [], { refreshMs: 30000 });
  const fundingState = useApi<FundingResponse>("/api/trade/funding", [], { refreshMs: 60000 });

  const [mode, setMode] = useState<TradeMode>("simple");
  useEffect(() => {
    setMode(loadTradeMode());
  }, []);
  const changeMode = (next: TradeMode) => {
    setMode(next);
    saveTradeMode(next);
  };

  const [query, setQuery] = useState("");
  const [market, setMarket] = useState("all");
  const [availability, setAvailability] = useState<Availability>("all");
  const [groupNote, setGroupNote] = useState<string | null>(null);
  const [activityKey, setActivityKey] = useState(0);

  const assets = assetsState.data?.assets || [];
  const markets = assetsState.data?.markets || [];
  const providers = assetsState.data?.providers || [];
  const sources = sourcesState.data?.sources || [];
  const demoSource = sources.find((s) => s.kind === "demo" && s.trading_enabled);
  const connectedBrokers = sources.filter((s) => s.kind === "broker" && s.connected);
  const activeBrokers = connectedBrokers.filter((s) => s.trading_enabled);

  const counts = useMemo(() => {
    const out = { all: assets.length, "demo-only": 0, broker: 0, view: 0 };
    for (const a of assets) out[availabilityOf(a)] += 1;
    return out;
  }, [assets]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const group = markets.find((m) => m.id === market);
    const rows = assets.filter((a) => {
      if (availability !== "all" && availabilityOf(a) !== availability) return false;
      if (group && group.classes.length > 0 && !group.classes.includes(a.asset_class)) return false;
      if (group && group.classes.length === 0) return false;
      if (q && !(a.symbol.toLowerCase().includes(q) || a.name.toLowerCase().includes(q) || (a.sector || "").toLowerCase().includes(q))) return false;
      return true;
    });
    return rows.sort((a, b) => {
      const order = (CLASS_ORDER[a.asset_class] ?? 9) - (CLASS_ORDER[b.asset_class] ?? 9);
      return order !== 0 ? order : a.symbol.localeCompare(b.symbol);
    });
  }, [assets, markets, market, availability, query]);

  const visibleSymbols = useMemo(() => filtered.map((a) => a.symbol), [filtered]);
  const { quotes } = useQuotes(visibleSymbols, 45000);

  const selectMarket = (id: string, available: boolean, note?: string) => {
    if (!available) {
      setGroupNote(note || "This market group has no adapter or instruments in this build.");
      return;
    }
    setGroupNote(null);
    setMarket((cur) => (cur === id ? "all" : id));
  };

  const meta = (
    <>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-1.5 w-1.5 rounded-full bg-up" />
        {sourcesState.data ? (
          <>
            {demoSource ? `${demoSource.label} · ${demoSource.currency} ${demoSource.cash?.toLocaleString("en-US", { maximumFractionDigits: 0 }) ?? ""} simulated` : "No demo account"}
            {" · "}
            {activeBrokers.length > 0 ? `${activeBrokers.length} broker${activeBrokers.length === 1 ? "" : "s"} trading` : connectedBrokers.length > 0 ? "Broker read-only" : "No broker connected"}
          </>
        ) : (
          "Checking accounts…"
        )}
      </span>
      <span className="hidden sm:inline">·</span>
      <span>Real orders need your explicit confirmation</span>
    </>
  );

  return (
    <div className="mx-auto max-w-[1240px] space-y-10 pb-4">
      <Masthead
        kicker="Trade · Buy and sell in a few steps"
        meta={meta}
        title="Trade"
        subtitle="One place for stocks, crypto, indices, forex, commodities and rates. Start in a simulated demo account, or connect your own broker when you want real orders. Every price, fee and status comes from the server or the provider."
        actions={
          <>
            <MastButton href="/connections" primary>
              <Plug size={13} /> Connections
            </MastButton>
            <MastButton href="/portfolio">
              <Wallet size={13} /> Portfolio
            </MastButton>
            <MastButton href="/paper">
              <ShieldCheck size={13} /> Paper trading
            </MastButton>
          </>
        }
      />

      {/* How it works */}
      <section className="grid gap-3 sm:grid-cols-3" aria-label="How trading works here">
        <div className="card-quiet flex items-start gap-3 p-4">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-warn/15 text-warn"><Sparkles size={15} /></span>
          <div className="min-w-0">
            <p className="text-[12.5px] font-semibold text-ink">Demo trading</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted">Simulated cash and simulated fills. No real money, no real orders. A good first step.</p>
          </div>
        </div>
        <div className="card-quiet flex items-start gap-3 p-4">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent/15 text-accent"><Landmark size={15} /></span>
          <div className="min-w-0">
            <p className="text-[12.5px] font-semibold text-ink">Your own brokers</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted">Alpaca (paper or live, US-listed stocks), Kraken and Coinbase (live spot crypto). Trading stays off until you enable it.</p>
          </div>
        </div>
        <div className="card-quiet flex items-start gap-3 p-4">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-up/15 text-up"><Wallet size={15} /></span>
          <div className="min-w-0">
            <p className="text-[12.5px] font-semibold text-ink">Wallets</p>
            <p className="mt-1 text-[11.5px] leading-relaxed text-muted">Phantom and browser EVM wallets read public balances. Sends are signed inside your wallet, never here.</p>
          </div>
        </div>
      </section>

      {/* ── 01 · Explore ─────────────────────────────────────────────── */}
      <section id="explore" className="ed-section">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="kicker flex items-center gap-2"><span className="ed-index">01</span> Explore markets</p>
            <h2 className="mt-1.5 font-display text-[1.5rem] leading-tight tracking-[-0.035em] text-ink">Choose an asset</h2>
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden text-[11px] text-muted sm:inline">Mode</span>
            <Segmented
              options={[
                { value: "simple", label: "Simple", title: "Search, buy, sell, basic chart" },
                { value: "advanced", label: "Advanced", title: "Order types, charts, positions, order history" },
              ]}
              value={mode}
              onChange={changeMode}
              size="sm"
            />
          </div>
        </div>

        <div className="card overflow-hidden">
          <div className="space-y-3.5 border-b border-line/70 p-4 sm:p-5">
            <div className="flex flex-wrap items-center gap-2.5">
              <label className="relative min-w-[220px] flex-1">
                <span className="sr-only">Search assets</span>
                <Search size={15} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search by name or symbol, for example Apple, BTC, Gold…"
                  className="input !rounded-full !py-2.5 !pl-10 !pr-9"
                />
                {query ? (
                  <button type="button" onClick={() => setQuery("")} aria-label="Clear search" className="absolute right-3 top-1/2 -translate-y-1/2 text-muted hover:text-ink">
                    <X size={14} />
                  </button>
                ) : null}
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                <Segmented
                  options={[
                    { value: "all", label: `All ${counts.all}` },
                    { value: "broker", label: `Brokers ${counts.broker}`, title: "Can be routed to a connected broker (Alpaca, Kraken or Coinbase)" },
                    { value: "demo-only", label: `Demo only ${counts["demo-only"]}`, title: "Tradable in a simulated demo account only" },
                    { value: "view", label: `View only ${counts.view}`, title: "Research only; no adapter can trade this asset" },
                  ]}
                  value={availability}
                  onChange={(v) => setAvailability(v as Availability)}
                  size="sm"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => { setMarket("all"); setGroupNote(null); }}
                className={cn("chip !py-1.5 text-[11.5px] transition-colors", market === "all" && "chip-active")}
              >
                All markets
              </button>
              {markets.map((m) => {
                const active = market === m.id && m.available;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => selectMarket(m.id, m.available, m.note)}
                    title={m.available ? m.label : m.note}
                    className={cn(
                      "chip !py-1.5 text-[11.5px] transition-colors",
                      active && "chip-active",
                      !m.available && "cursor-help opacity-55",
                    )}
                  >
                    {m.label}
                    {!m.available ? <span className="text-[10px] font-semibold uppercase tracking-wide">· none</span> : null}
                  </button>
                );
              })}
            </div>

            {groupNote ? (
              <div className="flex items-start gap-2.5 rounded-2xl border border-line/70 bg-surface-2/40 px-3.5 py-3 text-[12px] leading-relaxed text-muted">
                <Info size={14} className="mt-0.5 shrink-0 text-accent" />
                <span>{groupNote}</span>
              </div>
            ) : null}
          </div>

          {assetsState.error ? (
            <div className="p-5"><ErrorState message={assetsState.error} onRetry={assetsState.refetch} /></div>
          ) : assetsState.loading && assets.length === 0 ? (
            <div className="p-5"><LoadingBlock label="Loading markets" /></div>
          ) : filtered.length === 0 ? (
            <div className="p-5">
              <EmptyState
                title="No assets match"
                message="Try another search, market or availability filter."
                icon={<Search size={18} />}
                action={
                  <button type="button" onClick={() => { setQuery(""); setMarket("all"); setAvailability("all"); }} className="btn btn-sm">
                    Clear filters
                  </button>
                }
              />
            </div>
          ) : (
            <>
              <div className="hidden items-center gap-3 border-b border-line/60 px-5 py-2 text-[10px] font-bold uppercase tracking-[0.14em] text-muted md:flex">
                <span className="w-9 shrink-0" />
                <span className="min-w-0 flex-1">Asset</span>
                <span className="w-[150px] shrink-0">Where it can trade</span>
                {mode === "advanced" ? <span className="w-[110px] shrink-0">Exchange</span> : null}
                <span className="w-[110px] shrink-0 text-right">Price</span>
                <span className="w-[76px] shrink-0 text-right">24h</span>
                <span className="w-4 shrink-0" />
              </div>
              <ul className="divide-y divide-line/50">
                {filtered.map((a) => {
                  const q = quotes[a.symbol];
                  const avail = availabilityOf(a);
                  return (
                    <li key={a.symbol}>
                      <Link
                        href={`/trade/${encodeURIComponent(a.symbol)}`}
                        className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-2/50 sm:px-5"
                      >
                        <span className={cn(
                          "grid h-9 w-9 shrink-0 place-items-center rounded-full font-display text-[12px] font-bold",
                          a.asset_class === "crypto" ? "bg-accent/15 text-accent" : a.asset_class === "equity" ? "bg-surface-2 text-ink" : "bg-warn/12 text-warn",
                        )}>
                          {a.symbol.slice(0, 1)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <span className="text-[13px] font-semibold text-ink">{a.symbol}</span>
                            <span className="hidden rounded-full border border-line/70 px-1.5 py-px text-[9.5px] font-semibold uppercase tracking-wide text-muted sm:inline">{a.class_label}</span>
                          </span>
                          <span className="mt-0.5 block truncate text-[11.5px] text-muted">{a.name}</span>
                        </span>

                        <span className="hidden w-[150px] shrink-0 flex-wrap items-center gap-1 md:flex">
                          {a.demo ? <Badge tone="demo">Demo</Badge> : null}
                          {a.brokers.map((b) => (
                            <Badge
                              key={b.broker}
                              tone={b.state === "trading_enabled" ? (b.live_money ? "down" : "accent") : b.state === "not_connected" ? "neutral" : "warn"}
                              title={b.note}
                            >
                              {b.label}{b.state === "trading_enabled" ? (b.environment === "live" ? " · live" : " · paper") : b.state === "not_connected" ? " · off" : b.state === "read_only" ? " · read-only" : " · halted"}
                            </Badge>
                          ))}
                          {avail === "view" ? <Badge tone="neutral">View only</Badge> : null}
                          {avail === "demo-only" ? <Badge tone="neutral" title={a.reason || "No live broker routes this asset"}>{a.asset_class === "equity" ? "No live broker" : "Demo only"}</Badge> : null}
                        </span>

                        {mode === "advanced" ? (
                          <span className="hidden w-[110px] shrink-0 truncate text-[11px] text-muted lg:block">
                            {a.exchange}
                            <span className="block text-[10px]">{a.currency}</span>
                          </span>
                        ) : null}

                        <span className="w-[96px] shrink-0 text-right sm:w-[110px]">
                          <span className="num block text-[13px] font-semibold text-ink">
                            {q && q.price !== null && q.price !== undefined ? fmtPrice(q.price, q.unit, a.asset_class) : "—"}
                          </span>
                          <span className={cn(
                            "num block text-[11px] font-semibold",
                            q?.change_pct === null || q?.change_pct === undefined ? "text-muted" : q.change_pct >= 0 ? "text-up" : "text-down",
                          )}>
                            {q && q.change_pct !== null && q.change_pct !== undefined ? fmtPct(q.change_pct, 2, true) : "—"}
                          </span>
                        </span>
                        <ChevronRight size={15} className="w-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-ink" />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          <p className="border-t border-line/60 px-4 py-3 text-[11px] leading-relaxed text-muted sm:px-5">
            {assetsState.data?.note || "Tradability comes from implemented adapters only."}
            {" "}Indices, forex, commodities and yields are demo-only: they can be practised in a simulated account, never sent to a real venue.
          </p>
        </div>
      </section>

      {/* ── 02 · Activity ────────────────────────────────────────────── */}
      <ActivityPanel mode={mode} refreshKey={activityKey} />

      {/* ── 03 · Accounts & funding ──────────────────────────────────── */}
      <section id="funding" className="ed-section">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="kicker flex items-center gap-2"><span className="ed-index">03</span> Accounts & funding</p>
            <h2 className="mt-1.5 font-display text-[1.5rem] leading-tight tracking-[-0.035em] text-ink">Where the money comes from</h2>
            <p className="mt-1.5 max-w-2xl text-[12.5px] leading-relaxed text-muted">
              Only methods an adapter really supports are shown as available in Avel. Deposits and withdrawals at brokers happen in the provider&apos;s own app — Avel cannot move your money.
            </p>
          </div>
          <Link href="/connections" className="btn btn-sm">
            <Plug size={13} /> Open connections
          </Link>
        </div>

        {fundingState.error ? (
          <ErrorState message={fundingState.error} onRetry={fundingState.refetch} />
        ) : fundingState.loading && !fundingState.data ? (
          <LoadingBlock label="Loading funding options" />
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {(fundingState.data?.sources || []).map((f) => (
              <div key={f.id} className="card flex min-w-0 flex-col p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface-2 text-ink">
                      {f.kind === "demo" ? <Sparkles size={15} className="text-warn" /> : f.kind === "wallet" ? <Wallet size={15} className="text-up" /> : <Banknote size={15} className="text-accent" />}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold text-ink">{f.label}</p>
                      <p className="text-[11px] text-muted">
                        {f.kind === "demo" ? "Simulated" : f.connected ? `Connected${f.environment ? ` · ${f.environment}` : ""}` : "Not connected"}
                        {f.kind === "broker" && f.live_money ? " · live money" : ""}
                      </p>
                    </div>
                  </div>
                  <Badge tone={f.kind === "demo" ? "demo" : f.connected ? (f.live_money ? "down" : "accent") : "neutral"}>
                    {f.kind === "demo" ? "Demo" : f.connected ? (f.live_money ? "Live" : "Connected") : "Not connected"}
                  </Badge>
                </div>

                <div className="mt-4 space-y-3">
                  {f.methods.map((m) => (
                    <div key={m.name} className="rounded-2xl border border-line/70 bg-surface-2/30 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[12.5px] font-semibold text-ink">{m.name}</p>
                        <Badge tone={m.supported_in_app ? "up" : "neutral"}>{m.supported_in_app ? "In Avel" : "In provider"}</Badge>
                      </div>
                      <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">{m.how}</p>
                      <dl className="mt-2.5 grid grid-cols-1 gap-1 text-[11px] text-muted">
                        <div className="flex justify-between gap-3"><dt>Fees</dt><dd className="text-right text-ink/80">{m.fees}</dd></div>
                        <div className="flex justify-between gap-3"><dt>Time</dt><dd className="text-right text-ink/80">{m.processing_time}</dd></div>
                        <div className="flex justify-between gap-3"><dt>Verification</dt><dd className="text-right text-ink/80">{m.verification}</dd></div>
                      </dl>
                    </div>
                  ))}
                </div>

                {f.accounts && f.accounts.length > 0 ? (
                  <div className="mt-3 space-y-1.5">
                    {f.accounts.map((acc) => (
                      <div key={acc.id} className="flex items-center justify-between gap-3 text-[11.5px]">
                        <span className="min-w-0 truncate text-muted">{acc.label}</span>
                        <span className="num shrink-0 whitespace-nowrap font-semibold text-ink">{fmtMoney(acc.cash, acc.currency)}</span>
                      </div>
                    ))}
                  </div>
                ) : null}
                <p className="mt-auto pt-4 text-[11px] leading-relaxed text-muted">{f.note}</p>
              </div>
            ))}
          </div>
        )}
        {fundingState.data?.note ? <p className="mt-3 text-[11px] leading-relaxed text-muted">{fundingState.data.note}</p> : null}
      </section>

      {/* Providers strip */}
      <section className="border-t border-line/70 pt-5" aria-label="Providers">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="kicker">Providers in this build</p>
          <button type="button" onClick={() => setActivityKey((k) => k + 1)} className="text-[11px] font-semibold text-muted transition-colors hover:text-ink">
            Refresh accounts
          </button>
        </div>
        <div className="mt-2.5 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {providers.map((p) => (
            <div key={p.id} className="min-w-0 border-b border-line/55 pb-4 xl:border-b-0 xl:border-r xl:border-line/55 xl:pb-0 xl:pr-4 xl:last:border-r-0">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[12.5px] font-semibold text-ink">{p.label}</p>
                <Badge tone={!p.implemented ? "neutral" : p.connected ? (p.live_money ? "down" : "accent") : p.kind === "demo" ? "demo" : "neutral"}>
                  {!p.implemented ? "Not available" : p.connected ? (p.live_money ? "Live" : "Connected") : p.kind === "demo" ? "Demo" : "Not connected"}
                </Badge>
              </div>
              <p className="mt-1 text-[11px] text-muted">
                {p.asset_classes.length > 0 ? p.asset_classes.map((c) => (c === "equity" ? "US stocks" : c === "crypto" ? "Spot crypto" : c)).join(", ") : "No adapter"}
                {p.order_types.length > 0 ? ` · ${p.order_types.join(", ")}` : ""}
              </p>
              <p className="mt-1.5 line-clamp-3 text-[11px] leading-relaxed text-muted">{p.note}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
