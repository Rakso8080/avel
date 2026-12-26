"use client";

/**
 * Connections Center — one place to review wallets, broker links and account access.
 *
 * Honest by construction: Phantom and browser EVM wallets are real non-custodial
 * integrations (reading public data; transfers are approved and signed inside
 * the wallet). Tracked addresses are read-only public data. Broker rows come
 * straight from GET /api/brokers; Revolut is shown as not available because
 * there is no official public API for personal trading accounts. No fake
 * balances, no fake connections, no simulated orders.
 */

import Link from "next/link";
import {
  ArrowUpRight,
  BookOpen,
  CircleSlash,
  ExternalLink,
  KeyRound,
  Lock,
  Plug,
  ShieldCheck,
  Sparkles,
  Wallet,
} from "lucide-react";
import { Masthead, MastButton, SectionHead, SectionLink } from "@/components/editorial";
import { Badge } from "@/components/ui";
import { PhantomWallet } from "@/components/connections/PhantomWallet";
import { EvmWallet } from "@/components/connections/EvmWallet";
import { TrackedWallets } from "@/components/connections/TrackedWallets";
import { BrokerList, type BrokersResponse } from "@/components/connections/BrokerConnections";
import { useApi } from "@/lib/hooks";
import { useScreenReporter } from "@/lib/screen";

const REVOLUT_ALTERNATIVES: { href: string; kicker: string; title: string; body: string }[] = [
  {
    href: "/journal",
    kicker: "Trading journal",
    title: "Track Revolut holdings in your journal",
    body: "Record what you hold outside Avel as your own notes. Journal entries are personal records, not live broker data.",
  },
  {
    href: "/portfolio",
    kicker: "Portfolio",
    title: "Build a manual portfolio",
    body: "Enter positions yourself to model weights, exposure and risk. Manual inputs stay clearly labelled as manual.",
  },
  {
    href: "/paper",
    kicker: "Paper trading",
    title: "Practise in a simulated account",
    body: "Test order flow and position sizing with simulated money. No real trades leave Avel.",
  },
];

const SAFETY_ITEMS: { title: string; body: string; icon: React.ReactNode }[] = [
  {
    title: "Broker connections start read-only",
    icon: <ShieldCheck size={15} className="shrink-0" />,
    body: "New broker connections start read-only. Order submission is a separate permission that needs a typed confirmation phrase in the broker console, and limits, a daily loss guard and a kill switch constrain live orders.",
  },
  {
    title: "Secrets stay server-side",
    icon: <Lock size={15} className="shrink-0" />,
    body: "Broker and provider API keys are encrypted on the server. They are never returned to the browser, and only a key hint is shown after saving.",
  },
  {
    title: "No seed phrases or private keys",
    icon: <Wallet size={15} className="shrink-0" />,
    body: "Avel never asks for, stores or transmits a wallet seed phrase or private key. Wallet transfers are prepared in your browser and signed only after you approve them inside Phantom or your EVM wallet.",
  },
  {
    title: "AI cannot submit live orders",
    icon: <Sparkles size={15} className="shrink-0" />,
    body: "You choose which read and action permissions the AI has in Settings. It cannot submit live broker orders in this build and cannot sign wallet transactions. Every AI action is recorded in the audit log.",
  },
];

const NEXT_LINKS: { href: string; kicker: string; title: string; body: string }[] = [
  {
    href: "/live",
    kicker: "01 · Broker console",
    title: "Multi-broker trading console",
    body: "Connect Alpaca (paper or live), Kraken or Coinbase Advanced Trade (live only). Order previews, explicit confirmation, money limits and a kill switch.",
  },
  {
    href: "/portfolio",
    kicker: "02 · Unified portfolio",
    title: "One view of every source",
    body: "Combine manual portfolios, connected broker accounts and tracked wallets. Verified and manual values stay clearly separated, in nominal USD.",
  },
  {
    href: "/paper",
    kicker: "03 · Paper trading",
    title: "Simulated accounts",
    body: "Market and limit orders, stops and targets, and risk limits against simulated money — never real.",
  },
  {
    href: "/settings",
    kicker: "04 · Settings",
    title: "Personalization & AI permissions",
    body: "Accent colour, density, animation level, AI action permissions, a context preview and the audit log.",
  },
];

export default function ConnectionsPage() {
  useScreenReporter("connections", { visualization: "Connections Center" });

  /* One request shared by the masthead summary and the broker section. */
  const brokersState = useApi<BrokersResponse>("/api/brokers", [], { refreshMs: 60000 });
  const brokers = brokersState.data?.brokers ?? [];
  const connectedCount = brokers.filter((b) => b.status === "connected" && b.connection?.connected).length;
  const adapterCount = brokers.filter((b) => b.implemented).length;

  const meta = (
    <>
      <span className="inline-flex items-center gap-1.5">
        <span className="h-1.5 w-1.5 rounded-full bg-accent" /> Wallets sign in your wallet
      </span>
      <span className="hidden sm:inline">·</span>
      <span>Secrets never reach the browser</span>
      <span className="hidden sm:inline">·</span>
      <span>
        {brokersState.data
          ? `${adapterCount} broker adapter${adapterCount === 1 ? "" : "s"} available · ${connectedCount} broker${connectedCount === 1 ? "" : "s"} connected`
          : brokersState.error
            ? "Broker availability unavailable"
            : "Checking broker availability…"}
      </span>
    </>
  );

  return (
    <div className="mx-auto max-w-[1240px] space-y-10 pb-4">
      <Masthead
        kicker="Connections · Wallets, brokers & account access"
        meta={meta}
        title="Connections"
        subtitle="Connect a browser wallet, track a public address, or link a broker. Avel reads only what you authorise, labels every source, keeps broker API secrets on the server, and never asks for a seed phrase or private key."
        actions={
          <>
            <MastButton href="/trade" primary>
              <Sparkles size={13} /> Trade
            </MastButton>
            <MastButton href="/live">
              <Plug size={13} /> Broker console
            </MastButton>
            <MastButton href="/paper">
              <BookOpen size={13} /> Paper trading
            </MastButton>
            <MastButton href="/settings">
              <KeyRound size={13} /> Providers &amp; keys
            </MastButton>
          </>
        }
      />

      {/* ── 01 · Wallets ────────────────────────────────────────────────── */}
      <section id="wallets" className="ed-section scroll-mt-24">
        <SectionHead
          index="01"
          kicker="Wallets"
          title="Wallets & tracked addresses"
          description="Non-custodial wallet access: Avel reads public data, prepares transfers in your browser, and your wallet signs only after you approve. Tracked addresses are read-only public data for the Unified Portfolio."
        />

        <div className="mb-6 grid gap-2.5 rounded-2xl border border-line/70 bg-surface/60 px-4 py-3.5 text-[11.5px] leading-relaxed text-muted sm:grid-cols-3 sm:gap-5">
          <p>
            <span className="font-medium text-ink">Supported sends:</span> native SOL in Phantom; native and tracked ERC-20 tokens in an injected EVM wallet. SPL token sends are not enabled here — send them in Phantom.
          </p>
          <p>
            <span className="font-medium text-ink">Not enabled:</span> swaps, token approvals, staking, DeFi and on-chain trading. WalletConnect is not configured in this build (it needs a relay project ID).
          </p>
          <p>
            <span className="font-medium text-ink">Never shared:</span> seed phrases or private keys. Signing happens inside Phantom or your EVM wallet, not on Avel servers.
          </p>
        </div>

        <div id="phantom" className="scroll-mt-24 space-y-4">
          <p className="kicker flex items-center gap-2">
            <span className="ed-index">a</span> Phantom · Solana mainnet-beta
          </p>
          <PhantomWallet />
        </div>

        <div id="evm-wallet" className="mt-8 scroll-mt-24 space-y-4">
          <p className="kicker flex items-center gap-2">
            <span className="ed-index">b</span> Browser EVM wallet · Ethereum, Base, Arbitrum, Optimism, Polygon
          </p>
          <EvmWallet />
        </div>

        <div id="tracked-wallets" className="mt-8 scroll-mt-24 space-y-4">
          <p className="kicker flex items-center gap-2">
            <span className="ed-index">c</span> Tracked public addresses · read-only
          </p>
          <TrackedWallets />
        </div>
      </section>

      {/* ── 02 · Brokers ────────────────────────────────────────────────── */}
      <section id="brokers" className="ed-section scroll-mt-24">
        <SectionHead
          index="02"
          kicker="Broker connections"
          title="Brokers & trading access"
          description="Only providers with an implemented, documented adapter are connectable: Alpaca (paper or live), Kraken and Coinbase Advanced Trade (live only). Everything else is shown as it is: not available in this build, with no implied capability."
          action={<SectionLink href="/live">Open broker console</SectionLink>}
        />
        <BrokerList
          brokers={brokers}
          liveTradingNote={brokersState.data?.live_trading_note ?? null}
          loading={brokersState.loading}
          error={brokersState.error}
          onRetry={brokersState.refetch}
        />
      </section>

      {/* ── 03 · Revolut ────────────────────────────────────────────────── */}
      <section id="revolut" className="ed-section scroll-mt-24">
        <SectionHead
          index="03"
          kicker="Not available"
          title="Revolut"
          description="Why there is no connect button — and honest ways to keep track of Revolut holdings."
        />
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
          <div className="min-w-0 rounded-2xl border border-line/75 bg-surface/70 p-5 sm:p-6">
            <Badge tone="warn">
              <CircleSlash size={11} /> Not available — no official personal trading API
            </Badge>
            <p className="mt-3.5 max-w-2xl text-[13px] leading-relaxed text-ink">
              Revolut does not publish a public API for personal investment or trading accounts. Avel cannot connect a personal Revolut account, read its balances or place Revolut trades.
            </p>
            <p className="mt-2.5 max-w-2xl text-[12.5px] leading-relaxed text-muted">
              Avel will not show Revolut as connected when it is not, and it will not simulate a Revolut balance. A Revolut adapter can be added only where Revolut offers an official API for an eligible business or account type. Until then, Revolut stays an unavailable provider — not a hidden mock-up.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
              <a href="https://www.revolut.com/" target="_blank" rel="noopener noreferrer" className="btn btn-sm">
                <ExternalLink size={13} /> Open Revolut
              </a>
              <span className="text-[11.5px] leading-relaxed text-muted">
                Opens Revolut&apos;s website in a new tab. Avel is not affiliated with Revolut; trade there in your own account.
              </span>
            </div>
          </div>

          <div className="min-w-0 rounded-2xl border border-line/75 bg-surface/70 p-5 sm:p-6">
            <p className="kicker">Honest alternatives</p>
            <ul className="mt-1.5">
              {REVOLUT_ALTERNATIVES.map((alt, i) => (
                <li key={alt.href} className="border-b border-line/55 last:border-b-0">
                  <Link href={alt.href} className="group flex items-start justify-between gap-3 py-3.5">
                    <span className="min-w-0">
                      <span className="kicker block">
                        {String(i + 1).padStart(2, "0")} · {alt.kicker}
                      </span>
                      <span className="mt-1 block font-display text-[1.02rem] leading-snug text-ink transition-colors group-hover:text-accent">
                        {alt.title}
                      </span>
                      <span className="mt-1 block text-[11.5px] leading-relaxed text-muted">{alt.body}</span>
                    </span>
                    <ArrowUpRight
                      size={14}
                      className="mt-1 shrink-0 text-muted transition-all group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-accent"
                    />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* ── 04 · Safety & permissions ───────────────────────────────────── */}
      <section id="safety" className="ed-section scroll-mt-24">
        <SectionHead
          index="04"
          kicker="Safety & permissions"
          title="Read-only by default. Revocable at any moment."
          description="Connections follow least privilege: Avel reads only what you authorise, keeps broker secrets on the server, and signing always stays inside your own wallet."
        />
        <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2 xl:grid-cols-4">
          {SAFETY_ITEMS.map((item) => (
            <div key={item.title} className="min-w-0 border-t border-line/70 pt-3.5">
              <div className="flex items-center gap-2 text-accent">
                {item.icon}
                <p className="kicker text-ink">{item.title}</p>
              </div>
              <p className="mt-2 text-[12px] leading-relaxed text-muted">{item.body}</p>
            </div>
          ))}
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line/75 bg-surface/70 px-5 py-4">
          <div className="flex min-w-0 items-start gap-2.5">
            <ShieldCheck size={16} className="mt-0.5 shrink-0 text-accent" />
            <p className="max-w-2xl text-[12.5px] leading-relaxed text-ink">
              Need to stop or remove access?{" "}
              <span className="text-muted">
                Revoking a broker connection deletes the stored credentials, and the kill switch blocks all broker order submission. Wallet access ends when you disconnect inside Phantom or your wallet. For tracked addresses, remove the address here.
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/live" className="btn btn-sm">
              <CircleSlash size={13} /> Kill switch
            </Link>
            <Link href="/settings#ai-permissions" className="btn btn-sm">
              <Sparkles size={13} /> AI permissions
            </Link>
            <Link href="/settings" className="btn btn-sm">
              <KeyRound size={13} /> Providers &amp; audit log
            </Link>
          </div>
        </div>
      </section>

      {/* ── How connections work ────────────────────────────────────────── */}
      <section className="border-t border-line/70 pt-5" aria-label="How connections work">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <p className="kicker">How connections work</p>
          <span className="text-[11px] text-muted">Four places to go next</span>
        </div>
        <div className="mt-2 grid gap-x-6 sm:grid-cols-2 xl:grid-cols-4">
          {NEXT_LINKS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="group flex items-start justify-between gap-3 border-b border-line/55 py-4 transition-colors xl:border-b-0 xl:border-r xl:border-line/55 xl:pr-5 xl:last:border-r-0"
            >
              <span className="min-w-0">
                <span className="kicker block">{item.kicker}</span>
                <span className="mt-1 block font-display text-[1.05rem] leading-snug text-ink transition-colors group-hover:text-accent">
                  {item.title}
                </span>
                <span className="mt-1 block text-[11.5px] leading-relaxed text-muted">{item.body}</span>
              </span>
              <ArrowUpRight
                size={14}
                className="mt-1 shrink-0 text-muted transition-all group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-accent"
              />
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
