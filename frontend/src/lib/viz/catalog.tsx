"use client";

/**
 * Visualization catalog and lazy host.
 *
 * Every flagship visualization lives in components/viz/<id>/Page.tsx and gets the
 * same default-export contract: (props: VizPageProps) => JSX. Compact 3D widgets
 * live in components/viz/mini/MiniPages.tsx and are keyed by their vizId.
 * Pages are loaded on demand, so the library and workspaces only download the
 * scenes they actually open.
 */
import { useEffect, useState, type ComponentType } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import type { FlagshipVizId, MiniVizId, VizCategoryId, VizId, VizPageProps } from "./types";

export type VizGlyph = "globe" | "flow" | "network" | "correlation" | "sectors" | "terrain" | "ai" | "portfolio" | "orb" | "ring" | "strip" | "pulse";

export type VizDefinition = {
  id: VizId;
  title: string;
  category: VizCategoryId;
  size: "flagship" | "compact";
  tagline: string;
  description: string;
  dataNeeds: string;
  tags: string[];
  accent: string;
  glyph: VizGlyph;
  href: string;
};

export const VIZ_CATEGORIES: { id: VizCategoryId | "all"; label: string; hint: string }[] = [
  { id: "all", label: "All visualizations", hint: "Every 3D view in this build" },
  { id: "global", label: "Global Intelligence", hint: "Planet-scale macro, markets and flows" },
  { id: "networks", label: "Financial Networks", hint: "Relationships, correlation and rotation" },
  { id: "models", label: "Market Models", hint: "Analytical 3D surfaces" },
  { id: "company", label: "Company & Portfolio", hint: "Allocation and holdings" },
  { id: "ai", label: "AI", hint: "The live research engine" },
  { id: "compact", label: "Compact 3D", hint: "Small views for dashboards and workspaces" },
];

export const VIZ_CATALOG: VizDefinition[] = [
  {
    id: "globe",
    title: "Global Intelligence Globe",
    category: "global",
    size: "flagship",
    tagline: "A realistic 3D Earth for markets, macro and trading sessions",
    description:
      "Twelve economies on one rotatable globe. Marker colour and size follow the selected indicator; gold rings show open sessions; the day/night terminator follows real UTC time. Select a country for its index, yields, macro readings and rule-based brief.",
    dataNeeds: "Country indices, FX, 10Y yields, policy rates, inflation, GDP, unemployment and live sessions. Live from free public sources and connected providers where available, otherwise clearly labelled demo data.",
    tags: ["Indices", "Macro", "Rates", "FX", "Sessions"],
    accent: "#5fb8e6",
    glyph: "globe",
    href: "/visualizations/globe",
  },
  {
    id: "capital-flow",
    title: "Global Capital Flow",
    category: "global",
    size: "flagship",
    tagline: "Curved corridors and particles for computed momentum and trade references",
    description:
      "Animated great-circle paths across the planet. Momentum arcs are a computed proxy from index return gaps; trade corridors are reference routes whose intensity follows linked benchmarks. Every arc states its basis, and nothing is presented as measured capital.",
    dataNeeds: "Computed momentum proxies (1-week index return gaps) and reference trade corridors linked to commodity benchmarks. Clearly labelled as illustrative, not measured flows.",
    tags: ["Flows", "Trade", "Commodities", "FX"],
    accent: "#ffb056",
    glyph: "flow",
    href: "/visualizations/capital-flow",
  },
  {
    id: "network",
    title: "Market Intelligence Network",
    category: "networks",
    size: "flagship",
    tagline: "Explore the ecosystem around any tracked asset",
    description:
      "Select an asset and see its sector, peers, regional benchmark, trading currency, domicile, rates and macro readings as a 3D network. Edges carry catalog evidence and computed 90-day co-movement. Classification, never causation.",
    dataNeeds: "Instrument catalog metadata (sector, country, currency, benchmark) plus quotes and 90-day Pearson co-movement from daily candles.",
    tags: ["Equities", "Sector", "Rates", "Correlation"],
    accent: "#8ea9ff",
    glyph: "network",
    href: "/visualizations/network",
  },
  {
    id: "correlation",
    title: "Market Correlation Universe",
    category: "networks",
    size: "flagship",
    tagline: "A 3D map of how assets move together",
    description:
      "Assets sit in 3D space by correlation distance: close assets move together, distant ones do not. Edges show strong positive and negative relationships, and the panel flags the largest correlation changes between the latest window and the one before it.",
    dataNeeds: "Aligned daily candles for 3 to 14 assets; Pearson correlation over a selectable 30, 90 or 180-session window and the prior window for change detection.",
    tags: ["Cross-asset", "Correlation", "Risk", "Regimes"],
    accent: "#8fb7ff",
    glyph: "correlation",
    href: "/visualizations/correlation",
  },
  {
    id: "sector-rotation",
    title: "Sector Rotation Universe",
    category: "networks",
    size: "flagship",
    tagline: "Relative strength, momentum and breadth across equity sectors",
    description:
      "Sectors are placed by relative strength versus the S&P 500 and its change against the prior week (RRG-style quadrants). Bar height shows the 1-month return, colour shows either the rotation quadrant or the day's move, and each sector drills into its leaders.",
    dataNeeds: "Equal-weight sector returns, breadth and leaders computed from catalog equity daily candles; benchmark SPX returns for relative strength.",
    tags: ["Sectors", "Momentum", "Breadth", "Rotation"],
    accent: "#f2a45c",
    glyph: "sectors",
    href: "/visualizations/sector-rotation",
  },
  {
    id: "terrain",
    title: "Market Terrain",
    category: "models",
    size: "flagship",
    tagline: "A sculpted 3D surface of performance and volatility",
    description:
      "Time runs left to right, assets run front to back, and height shows cumulative return or realised volatility. Colour always shows total return. Rotate, zoom and inspect any peak or drawdown, and switch universe and height mode.",
    dataNeeds: "Daily candles for indices, US large caps, crypto, FX, commodities or a mixed cross-asset set; normalised paths, total return and annualised realised volatility.",
    tags: ["Indices", "Crypto", "FX", "Volatility"],
    accent: "#7dd6a8",
    glyph: "terrain",
    href: "/visualizations/terrain",
  },
  {
    id: "ai-universe",
    title: "AI Command Center — Live Agent Ecosystem",
    category: "ai",
    size: "flagship",
    tagline: "The Chief and eleven specialists working in one 3D command environment",
    description:
      "Twelve agent stations on two orbital rings around the Chief citadel. Conduits, data packets, ripples and conflict arcs fire only from persisted tasks and realtime agent events of real missions. Select any station to load its structured record, tools and recent tasks.",
    dataNeeds: "Persisted runs, tasks and events from /api/agents plus realtime agent events (WebSocket with HTTP polling fallback). No simulated agent activity.",
    tags: ["Agents", "Realtime", "Strategy", "Orchestrator"],
    accent: "#8ea9ff",
    glyph: "ai",
    href: "/visualizations/ai-universe",
  },
  {
    id: "portfolio-universe",
    title: "Portfolio Universe",
    category: "company",
    size: "flagship",
    tagline: "Allocation, performance and concentration in 3D",
    description:
      "Each holding becomes a body positioned by asset class and weighted by market value in your portfolio. Select a holding to see its weight, P&L and day move. Empty until you record transactions, because the view uses your real tracked portfolio.",
    dataNeeds: "Your portfolios and holdings from /api/portfolios with live or demo-labelled quotes. No fake balances or positions.",
    tags: ["Portfolio", "Allocation", "Risk", "P&L"],
    accent: "#e8b06a",
    glyph: "portfolio",
    href: "/visualizations/portfolio-universe",
  },
  {
    id: "mini-globe",
    title: "Mini Global Pulse",
    category: "compact",
    size: "compact",
    tagline: "A small rotating Earth with the day's market markers",
    description: "A compact globe for dashboards and workspaces. Markers show each country's index move; drag to spin it. Same data as World Monitor.",
    dataNeeds: "World Monitor country snapshot (indices, FX, sessions).",
    tags: ["Compact", "World", "Markets"],
    accent: "#5fb8e6",
    glyph: "orb",
    href: "/visualizations/mini-globe",
  },
  {
    id: "mini-correlation",
    title: "Compact Correlation Web",
    category: "compact",
    size: "compact",
    tagline: "A small 3D correlation cluster for crypto or cross-asset sets",
    description: "A compact force-free correlation web for small embeds. Nodes sit by correlation distance; strong links glow.",
    dataNeeds: "Correlation universe for the selected small set of assets.",
    tags: ["Compact", "Correlation", "Crypto"],
    accent: "#8fb7ff",
    glyph: "correlation",
    href: "/visualizations/mini-correlation",
  },
  {
    id: "mini-allocation",
    title: "Allocation Orb",
    category: "compact",
    size: "compact",
    tagline: "Portfolio allocation as a compact 3D sphere",
    description: "Your portfolio's asset-class allocation as coloured bands on a rotating sphere, with the largest weights labelled.",
    dataNeeds: "The selected portfolio's allocation and market values from /api/portfolios.",
    tags: ["Compact", "Portfolio", "Allocation"],
    accent: "#e8b06a",
    glyph: "orb",
    href: "/visualizations/mini-allocation",
  },
  {
    id: "mini-terrain",
    title: "Terrain Strip",
    category: "compact",
    size: "compact",
    tagline: "A small market terrain for a workspace tile",
    description: "A compact 3D surface of index or crypto returns. Same data as Market Terrain with lighter geometry.",
    dataNeeds: "Terrain universe (indices, crypto or mixed) from daily candles.",
    tags: ["Compact", "Terrain", "Volatility"],
    accent: "#7dd6a8",
    glyph: "strip",
    href: "/visualizations/mini-terrain",
  },
  {
    id: "mini-sectors",
    title: "Sector Ring",
    category: "compact",
    size: "compact",
    tagline: "Sector rotation as a ring of 3D pillars",
    description: "Sector 1-month returns and day moves as a ring of pillars coloured by quadrant. Same data as Sector Rotation Universe.",
    dataNeeds: "Computed sector returns and quadrants from /api/viz/sectors.",
    tags: ["Compact", "Sectors", "Momentum"],
    accent: "#f2a45c",
    glyph: "ring",
    href: "/visualizations/mini-sectors",
  },
  {
    id: "mini-ai",
    title: "Agent Pulse",
    category: "compact",
    size: "compact",
    tagline: "A small 3D status view of the AI agents",
    description: "Eight specialist nodes ring the orchestrator. Nodes brighten only while a real run is active and that agent reports in.",
    dataNeeds: "Live agent roster and realtime research-run events. Shows standby when no run is active.",
    tags: ["Compact", "AI", "Realtime"],
    accent: "#91a7ff",
    glyph: "pulse",
    href: "/visualizations/mini-ai",
  },
];

export const VIZ_BY_ID: Record<VizId, VizDefinition> = Object.fromEntries(VIZ_CATALOG.map((v) => [v.id, v])) as Record<VizId, VizDefinition>;

export function vizHref(id: VizId): string {
  return VIZ_BY_ID[id]?.href ?? `/visualizations/${id}`;
}

export const VIZ_ROADMAP: { title: string; category: string; needs: string }[] = [
  { title: "Volatility Surface", category: "Market Models", needs: "Options chain provider (strikes, expiries, implied volatility). No options feed is connected." },
  { title: "Liquidity Landscape", category: "Market Models", needs: "Venue order-book depth feed. Consolidated venue liquidity is not available in this build." },
  { title: "Economic Cycle Model", category: "Market Models", needs: "Long-run macroeconomic history with revisions. Current macro series are demo-labelled." },
  { title: "Historical Market Universe", category: "Market Models", needs: "Multi-decade price and macro history. The demo generator keeps a short history." },
  { title: "Crypto Network Universe", category: "Crypto & On-chain", needs: "Blockchain indexer for transaction and smart-contract activity." },
  { title: "Wallet Flow Network", category: "Crypto & On-chain", needs: "Blockchain indexer for public wallet transfers. Anonymous owners are never labelled." },
  { title: "DeFi Ecosystem", category: "Crypto & On-chain", needs: "DeFi protocol TVL and volume feed." },
  { title: "Supply Chain Intelligence", category: "Financial Networks", needs: "Supplier and customer relationship dataset. Catalog metadata does not include it." },
  { title: "Company Digital Twin", category: "Company & Portfolio", needs: "Segment revenue, cost, debt and cash-flow fundamentals feed." },
  { title: "AI Market Impact Map", category: "AI", needs: "Event-to-asset impact pipeline. Screen Intelligence covers linked explanations today." },
  { title: "AI Scenario Builder", category: "AI", needs: "Scenario model with factor sensitivities. Risk scenarios on /risk use deterministic factor shocks." },
];

/* ── Lazy loading ─────────────────────────────────────────────────────────── */

type LoadedPage = ComponentType<VizPageProps & { vizId?: MiniVizId }>;

const LOADERS: Record<FlagshipVizId, () => Promise<{ default: ComponentType<VizPageProps> }>> = {
  globe: () => import("@/components/viz/globe/Page"),
  "capital-flow": () => import("@/components/viz/capital-flow/Page"),
  network: () => import("@/components/viz/network/Page"),
  correlation: () => import("@/components/viz/correlation/Page"),
  "sector-rotation": () => import("@/components/viz/sector-rotation/Page"),
  terrain: () => import("@/components/viz/terrain/Page"),
  "ai-universe": () => import("@/components/viz/ai-universe/Page"),
  "portfolio-universe": () => import("@/components/viz/portfolio-universe/Page"),
};

const MINI_IDS: MiniVizId[] = ["mini-globe", "mini-correlation", "mini-allocation", "mini-terrain", "mini-sectors", "mini-ai"];

const resolved = new Map<VizId, Promise<LoadedPage>>();

export function resolveVizComponent(id: VizId): Promise<LoadedPage> {
  const hit = resolved.get(id);
  if (hit) return hit;
  let promise: Promise<LoadedPage>;
  if ((MINI_IDS as string[]).includes(id)) {
    promise = import("@/components/viz/mini/MiniPages").then((mod) => {
      const Mini = mod.default as ComponentType<VizPageProps & { vizId: MiniVizId }>;
      const Wrapped: LoadedPage = (props) => <Mini {...props} vizId={id as MiniVizId} />;
      return Wrapped;
    });
  } else {
    const loader = LOADERS[id as FlagshipVizId];
    if (!loader) {
      return Promise.reject(new Error(`Unknown visualization: ${id}`));
    }
    promise = loader().then((mod) => mod.default as LoadedPage);
  }
  resolved.set(id, promise);
  return promise;
}

export function VizHost({
  vizId,
  compact,
  initialSymbol,
  onSymbolChange,
  className,
  portfolioId,
}: {
  vizId: VizId;
  compact?: boolean;
  initialSymbol?: string;
  onSymbolChange?: (symbol: string) => void;
  className?: string;
  portfolioId?: number;
}) {
  const [Comp, setComp] = useState<LoadedPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setError(null);
    setComp(null);
    resolved.delete(vizId);
    resolveVizComponent(vizId)
      .then((c) => {
        if (alive) setComp(() => c);
      })
      .catch((err: any) => {
        if (alive) setError(err?.message || "Could not load this visualization.");
      });
    return () => {
      alive = false;
    };
  }, [vizId, attempt]);

  if (error) {
    const def = VIZ_BY_ID[vizId];
    return (
      <div className={compact ? "flex h-full min-h-[180px] flex-col items-center justify-center gap-2 rounded-2xl border border-white/10 bg-[#070d17] p-4 text-center text-[#dbe5ed]" : "flex min-h-[420px] flex-col items-center justify-center gap-3 rounded-[22px] border border-line bg-surface p-8 text-center"}>
        <AlertTriangle size={20} className="text-warn" />
        <p className="text-[13px] font-medium">{def?.title ?? "Visualization"} could not load</p>
        <p className="max-w-sm text-[12px] leading-relaxed opacity-70">The scene file did not load. Check your connection and try again.</p>
        <button type="button" onClick={() => setAttempt((n) => n + 1)} className="inline-flex items-center gap-1.5 rounded-lg border border-current/30 px-3 py-1.5 text-[12px] font-medium">
          <RefreshCw size={12} /> Try again
        </button>
      </div>
    );
  }

  if (!Comp) {
    const def = VIZ_BY_ID[vizId];
    return (
      <div
        className={
          compact
            ? "relative flex h-full min-h-[200px] items-center justify-center overflow-hidden rounded-[16px] border border-white/10 bg-[#070d17]"
            : "relative flex h-[520px] items-center justify-center overflow-hidden rounded-[22px] border border-white/10 bg-[#070d17] sm:h-[600px]"
        }
        role="status"
        aria-live="polite"
      >
        <div className="pointer-events-none absolute inset-0 opacity-40" style={{ background: `radial-gradient(60% 55% at 50% 42%, ${def?.accent ?? "#5fb8e6"}33, transparent 70%)` }} />
        <div className="relative flex flex-col items-center gap-3">
          <span className="h-16 w-16 animate-pulse rounded-full border border-white/15" style={{ background: `radial-gradient(circle at 35% 28%, ${def?.accent ?? "#5fb8e6"}, #0a1626 70%)` }} />
          <p className="text-[10.5px] uppercase tracking-[0.2em] text-white/45">Preparing {def?.title ?? "visualization"}…</p>
        </div>
      </div>
    );
  }

  return <Comp compact={compact} initialSymbol={initialSymbol} onSymbolChange={onSymbolChange} className={className} portfolioId={portfolioId} />;
}

export default VizHost;
