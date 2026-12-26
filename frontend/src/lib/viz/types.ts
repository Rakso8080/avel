/**
 * Shared contracts for the visualization system:
 *  - VizSettings and viz identity types (visualization engine)
 *  - API response shapes for /api/viz/* and /api/command-center/*
 * Keep this file free of runtime imports so every scene and page can use it.
 */

/* ── Engine types ─────────────────────────────────────────────────────────── */

export type VizCategoryId = "global" | "networks" | "models" | "crypto" | "company" | "ai" | "compact";

export type VizQuality = "high" | "balanced" | "performance";
export type VizLightingId = "cinematic" | "studio" | "daylight" | "night";
export type VizMaterialId = "brushed" | "graphite" | "glass" | "matte";
export type VizPaletteId = "aurora" | "ember" | "emerald" | "mono";
export type VizBackgroundId = "stage" | "deep" | "indigo";
export type VizPresetName = "cinematic" | "ember" | "studio" | "daylight" | "performance" | "still" | "custom";

export type FlagshipVizId =
  | "globe"
  | "capital-flow"
  | "network"
  | "correlation"
  | "sector-rotation"
  | "terrain"
  | "ai-universe"
  | "portfolio-universe";

export type MiniVizId =
  | "mini-globe"
  | "mini-correlation"
  | "mini-allocation"
  | "mini-terrain"
  | "mini-sectors"
  | "mini-ai";

export type VizId = FlagshipVizId | MiniVizId;

/** User-controlled appearance and motion of every 3D visualization. */
export type VizSettings = {
  preset: VizPresetName;
  quality: VizQuality;
  lighting: VizLightingId;
  material: VizMaterialId;
  palette: VizPaletteId;
  background: VizBackgroundId;
  autoRotate: boolean;
  /** 0 = still, 1 = designed default, up to 1.5 = stronger. */
  motion: number;
  /** 0.5 slow … 2 fast. */
  speed: number;
  /** 0.25 sparse … 1.5 dense. */
  particleDensity: number;
  showLabels: boolean;
};

/** Props every visualization Page accepts. `compact` is used for workspace embeds and small previews. */
export type VizPageProps = {
  compact?: boolean;
  initialSymbol?: string;
  onSymbolChange?: (symbol: string) => void;
  className?: string;
  /** Compact allocation views can follow a specific portfolio (default: first portfolio). */
  portfolioId?: number;
};

export type VizPalette = {
  id: VizPaletteId;
  name: string;
  accent: string;
  accent2: string;
  cool: string;
  up: string;
  down: string;
  hot: string;
  neutral: string;
  ink: string;
};

/* ── Visualization data API ───────────────────────────────────────────────── */

export type DataStatusLite = { total: number; demo: number; live: number; label: string };

export type CorrelationSymbol = {
  symbol: string;
  name: string;
  asset_class: string;
  class_label: string;
  sector: string;
  region: string;
  is_demo: boolean;
  source_label: string;
  freshness_label?: string | null;
  as_of?: string | null;
};

export type CorrelationChange = {
  a: string;
  b: string;
  recent: number;
  previous: number;
  delta: number;
  direction: "rose" | "fell" | "flat" | string;
};

export type CorrelationResponse = {
  as_of: string;
  symbols: CorrelationSymbol[];
  matrix: (number | null)[][];
  window_days: number;
  prior_window_days: number;
  changes: CorrelationChange[];
  sources: { symbol: string; source_label: string; is_demo: boolean; as_of?: string | null }[];
  missing: string[];
  method: string;
  data_status: DataStatusLite;
  note: string;
};

export type NetworkNodeKind = "focus" | "sector" | "peer" | "index" | "currency" | "country" | "rates" | "macro" | string;

export type NetworkQuote = {
  price: number | null;
  change_pct: number | null;
  is_demo: boolean;
  source_label?: string | null;
  freshness_label?: string | null;
  as_of?: string | null;
};

export type NetworkNode = {
  id: string;
  label: string;
  kind: NetworkNodeKind;
  symbol?: string | null;
  name?: string;
  detail?: string;
  asset_class?: string;
  sector?: string;
  country?: string;
  group?: string;
  quote?: NetworkQuote | null;
  is_demo?: boolean | null;
  correlation_90d?: number | null;
};

export type NetworkEdge = {
  id: string;
  source: string;
  target: string;
  label: string;
  relation_kind: "classification" | "computed" | string;
  evidence: string;
  correlation?: number | null;
};

export type NetworkResponse = {
  as_of: string;
  focus: {
    symbol: string;
    name: string;
    asset_class: string;
    class_label: string;
    sector: string;
    country: string;
    region: string;
    exchange: string;
    currency: string;
    description?: string;
    quote?: NetworkQuote | null;
  };
  nodes: NetworkNode[];
  edges: NetworkEdge[];
  data_status: DataStatusLite;
  notes: string[];
  suggested_prompts: string[];
  engine: string;
};

export type SectorRow = {
  sector: string;
  etf?: string | null;
  returns: { "1d": number | null; "1w": number | null; "1m": number | null; "3m": number | null };
  relative_strength_1m: number | null;
  relative_strength_1w: number | null;
  momentum_change: number | null;
  quadrant: "Leading" | "Weakening" | "Improving" | "Lagging" | "Unknown" | string;
  breadth_pct: number;
  count: number;
  members: string[];
  leaders: { symbol: string; name: string; change_pct?: number | null; returns: SectorRow["returns"] }[];
};

export type SectorsResponse = {
  as_of: string;
  benchmark: { symbol: string; name: string; returns: SectorRow["returns"]; is_demo?: boolean | null; source_label?: string | null };
  sectors: SectorRow[];
  data_status: DataStatusLite;
  methodology: string[];
  note: string;
};

export type TerrainAsset = {
  symbol: string;
  name: string;
  asset_class: string;
  sector: string;
  unit?: string;
  price: number;
  series: number[];
  returns_pct: number;
  change_1d_pct: number | null;
  volatility_pct: number;
  is_demo: boolean;
  source_label?: string | null;
  freshness_label?: string | null;
  as_of?: string | null;
};

export type TerrainResponse = {
  as_of: string;
  universe: string;
  days: number;
  dates: string[];
  assets: TerrainAsset[];
  data_status: DataStatusLite;
  methodology: string[];
  note: string;
};

/* ── Command Center API ───────────────────────────────────────────────────── */

export type WorkspacePanelType =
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

export type WorkspacePanel = {
  id: string;
  type: WorkspacePanelType | string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  config: Record<string, any>;
  followSymbol?: boolean;
  publishSymbol?: boolean;
  z?: number;
  minimized?: boolean;
};

export type WorkspaceSpec = {
  id: string;
  name: string;
  template: string;
  panels: WorkspacePanel[];
  settings?: Record<string, any>;
  created_at?: string;
  updated_at?: string;
};

export type CommandTemplate = {
  id: string;
  name: string;
  description: string;
  icon?: string;
  panels: WorkspacePanel[];
};

export type TemplatesResponse = {
  templates: CommandTemplate[];
  widgets: string[];
  viz_ids: string[];
  canvas_width: number;
  note: string;
};

export type BuilderResponse = {
  workspace: WorkspaceSpec;
  explanation: {
    engine: string;
    template: string;
    template_name: string;
    matched_keywords: string[];
    symbols: string[];
    summary: string;
    notes: string[];
    source: string;
  };
};

export type SavedWorkspacesResponse = { workspaces: WorkspaceSpec[]; active_id: string | null };
