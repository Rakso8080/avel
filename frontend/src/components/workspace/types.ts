/**
 * Personal Command Center — local types and constants for workspace widgets.
 * Server contracts (WorkspaceSpec, WorkspacePanel, …) live in lib/viz/types.ts.
 */
import type { WorkspacePanel } from "@/lib/viz/types";

export type LayoutMode = "freeform" | "stack";

export type WidgetType =
  | "watchlist"
  | "chart"
  | "quote"
  | "news"
  | "ai-brief"
  | "portfolio"
  | "risk"
  | "sessions"
  | "notes"
  | "viz";

export type WidgetMeta = {
  type: WidgetType;
  label: string;
  description: string;
  defaultW: number;
  defaultH: number;
  minW: number;
  minH: number;
  /** Can follow the workspace active asset. */
  followable: boolean;
  /** Can publish asset selections to the workspace. */
  publishable: boolean;
};

export const WIDGET_META: Record<WidgetType, WidgetMeta> = {
  watchlist: {
    type: "watchlist",
    label: "Watchlist",
    description: "Symbols with quotes. Click a row to set the workspace asset.",
    defaultW: 292, defaultH: 360, minW: 220, minH: 160,
    followable: false, publishable: true,
  },
  chart: {
    type: "chart",
    label: "Chart",
    description: "Candles for one asset with 1h, 4h, 1D and 1W timeframes.",
    defaultW: 520, defaultH: 360, minW: 260, minH: 220,
    followable: true, publishable: false,
  },
  quote: {
    type: "quote",
    label: "Quote",
    description: "Price, day range, source and freshness for one asset.",
    defaultW: 300, defaultH: 230, minW: 220, minH: 170,
    followable: true, publishable: false,
  },
  news: {
    type: "news",
    label: "Headlines",
    description: "Latest headlines for the active asset or the whole market.",
    defaultW: 320, defaultH: 340, minW: 220, minH: 170,
    followable: true, publishable: false,
  },
  "ai-brief": {
    type: "ai-brief",
    label: "AI brief",
    description: "Ask Screen Intelligence and open your latest saved research.",
    defaultW: 320, defaultH: 300, minW: 230, minH: 180,
    followable: true, publishable: false,
  },
  portfolio: {
    type: "portfolio",
    label: "Portfolio",
    description: "Holdings, value and weights from your tracked portfolio.",
    defaultW: 420, defaultH: 340, minW: 240, minH: 190,
    followable: false, publishable: true,
  },
  risk: {
    type: "risk",
    label: "Risk summary",
    description: "Volatility, drawdown, VaR and concentration for your portfolio.",
    defaultW: 420, defaultH: 260, minW: 240, minH: 160,
    followable: false, publishable: false,
  },
  sessions: {
    type: "sessions",
    label: "Market sessions",
    description: "Open and closed exchanges with local times.",
    defaultW: 300, defaultH: 220, minW: 220, minH: 150,
    followable: false, publishable: false,
  },
  notes: {
    type: "notes",
    label: "Scratchpad",
    description: "Trade plan and notes, saved with the workspace.",
    defaultW: 300, defaultH: 200, minW: 200, minH: 140,
    followable: false, publishable: false,
  },
  viz: {
    type: "viz",
    label: "Visualization",
    description: "An embedded 3D visualization from the library.",
    defaultW: 560, defaultH: 440, minW: 260, minH: 310,
    followable: true, publishable: true,
  },
};

export const WIDGET_ORDER: WidgetType[] = [
  "watchlist",
  "chart",
  "quote",
  "news",
  "ai-brief",
  "portfolio",
  "risk",
  "sessions",
  "notes",
];

export const GRID = 8;
export const CANVAS_WIDTH = 1240;
export const HEADER_H = 40;
export const MIN_CANVAS_HEIGHT = 760;
export const NARROW_BREAKPOINT = 720;

export const CHART_TIMEFRAMES = ["1h", "4h", "1D", "1W"] as const;
export type ChartTimeframe = (typeof CHART_TIMEFRAMES)[number];

export const DEFAULT_WATCHLIST_SYMBOLS = ["NVDA", "AAPL", "MSFT", "SPX", "BTC", "EURUSD"];

/** Viz ids that follow / highlight the workspace active asset. */
export const SYMBOL_FOLLOW_VIZ = new Set(["network", "correlation", "mini-globe", "mini-correlation"]);

export type AssetOption = { symbol: string; name: string; asset_class?: string };

export type GuideLines = { v: number[]; h: number[] };
export type Rect = { x: number; y: number; w: number; h: number };
export type ResizeMode = "move" | "e" | "s" | "se";

export function panelVizId(panel: WorkspacePanel): string | null {
  return panel.type === "viz" && typeof panel.config?.vizId === "string" ? panel.config.vizId : null;
}
