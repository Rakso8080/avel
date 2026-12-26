// Shared response types mirroring the Avel Trading Pannel API.

export type AssetClass = "index" | "equity" | "crypto" | "forex" | "commodity" | "bond" | "macro";
export type Mode = "research" | "trading" | "ai";
export type DeepPartial<T> = { [P in keyof T]?: T[P] extends object ? DeepPartial<T[P]> : T[P] };

export interface User {
  id: number;
  email: string;
  name: string;
  timezone: string;
  created_at?: string | null;
}

export interface Workspace {
  id: string;
  name: string;
  mode: Mode;
  path: string;
}

export interface LoungeWidget {
  id: string;
  visible: boolean;
  size: "normal" | "wide" | "full";
}

export interface Preferences {
  mode?: Mode;
  reduced_motion?: boolean;
  default_workspace?: string | null;
  default_market?: string;
  personalization?: { accent?: string | null; density?: "comfortable" | "compact" | string; animation?: "full" | "subtle" | "off" | string } & Record<string, any>;
  ai_permissions?: Record<string, boolean>;
  trading_limits?: Record<string, number>;
  favorites?: string[];
  lounge_widgets?: LoungeWidget[];
  terminal?: Record<string, any>;
  notifications?: Record<string, any>;
  music?: Record<string, any>;
  ai?: Record<string, any>;
  risk_limits?: Record<string, number>;
  workspaces?: Workspace[];
  active_workspace?: string;
  recent?: Array<{ id: string; type: string; label: string; sub?: string; href: string; ts: string }>;
  briefing?: Record<string, boolean>;
  [key: string]: any;
}

export interface Quote {
  symbol: string;
  name: string;
  asset_class: AssetClass | string;
  class_label?: string;
  exchange?: string;
  currency?: string;
  unit?: string;
  sector?: string;
  country?: string;
  region?: string;
  price: number | null;
  change: number | null;
  change_pct: number | null;
  prev_close?: number | null;
  open?: number | null;
  day_high?: number | null;
  day_low?: number | null;
  volume?: number | null;
  market_cap?: number | null;
  sparkline?: number[];
  source: string;
  source_label: string;
  is_demo: boolean;
  delayed: boolean;
  freshness: string;
  freshness_label: string;
  as_of: string;
  fetched_at?: string;
  fallback_reason?: string | null;
  note?: string | null;
  extra?: Record<string, any>;
  error?: string;
}

export interface Instrument {
  symbol: string;
  name: string;
  asset_class: AssetClass | string;
  class_label?: string;
  exchange: string;
  currency: string;
  country: string;
  region: string;
  sector: string;
  unit: string;
  description: string;
}

export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface CandleMeta {
  source: string;
  source_label: string;
  is_demo: boolean;
  delayed: boolean;
  freshness: string;
  freshness_label: string;
  resolution: string;
  volume_available: boolean;
  count: number;
  limit?: number;
  first_candle_at?: string | null;
  as_of?: string | null;
  fetched_at?: string;
  fallback_reason?: string | null;
  note?: string;
  unit?: string;
  currency?: string;
  timeframe?: string;
}

export interface CandleResponse {
  symbol: string;
  name: string;
  timeframe: string;
  candles: Candle[];
  meta: CandleMeta;
}

export interface IndicatorResponse {
  symbol: string;
  name: string;
  timeframe: string;
  meta: CandleMeta;
  bars: number;
  ok: boolean;
  reason?: string | null;
  values: Record<string, any> | null;
  series: Record<string, { t: number; v: number }[]> | null;
  support_resistance: { support: number[]; resistance: number[] } | null;
  volume_profile: { bins: { low: number; high: number; volume: number; share_pct: number }[]; poc: number | null } | null;
  engine: string;
  note: string;
}

export interface OverviewData {
  as_of: string;
  groups: Record<string, Quote[]>;
  crypto_global: Record<string, any>;
  sectors: { sector: string; change_pct: number; count: number }[];
  breadth: { advancers: number; decliners: number; unchanged: number; total: number };
  movers: { gainers: Quote[]; losers: Quote[]; most_active: Quote[] };
  data_status: {
    total_assets: number;
    demo_assets: number;
    live_assets: number;
    has_demo: boolean;
    sources: Record<string, number>;
    note: string;
  };
}

export interface DataStatus {
  as_of: string;
  total: number;
  demo_count: number;
  has_demo: boolean;
  sources: Record<string, number>;
  note: string;
}

export interface WatchlistItem {
  id: number;
  symbol: string;
  name: string;
  asset_class: string;
  added_at?: string;
}

export interface Watchlist {
  id: number;
  name: string;
  items: WatchlistItem[];
  created_at?: string;
}

export interface PlaylistItem {
  id: number;
  kind: "asset" | "research" | "news_topic" | "strategy" | string;
  symbol: string;
  label: string;
  quote?: {
    price: number | null;
    change_pct: number | null;
    is_demo: boolean;
    sparkline?: number[];
    source_label?: string;
    freshness_label?: string;
  } | null;
}

export interface PlaylistPerformance {
  count: number;
  avg_change_pct: number | null;
  series: number[];
  leaders: { symbol: string; name: string; change_pct: number | null; price: number | null; is_demo: boolean }[];
  laggards: { symbol: string; name: string; change_pct: number | null; price: number | null; is_demo: boolean }[];
  has_demo: boolean;
  sparkline_basis?: string;
}

export interface Playlist {
  id: number;
  name: string;
  description: string;
  cover: string;
  followed: boolean;
  ai_summary: string;
  items: PlaylistItem[];
  performance: PlaylistPerformance | null;
  created_at?: string;
  updated_at?: string;
}

export interface AllocRow {
  label: string;
  value: number;
  weight_pct: number;
}

export interface Holding {
  symbol: string;
  name: string;
  asset_class: string;
  quantity: number;
  avg_cost: number;
  last_price: number | null;
  market_value: number;
  cost_basis: number;
  unrealized_pnl: number;
  unrealized_pnl_pct: number | null;
  realized_pnl: number;
  weight_pct: number;
  day_change_pct: number | null;
  is_demo: boolean;
  source?: string;
  freshness?: string;
  price_as_of?: string;
  [key: string]: any;
}

export interface PortfolioTransaction {
  id: number;
  symbol: string;
  side: "buy" | "sell" | string;
  quantity: number;
  price: number;
  fee: number;
  executed_at: string;
  note: string;
}

export interface PortfolioSummary {
  id: number;
  name: string;
  base_currency: string;
  starting_cash: number;
  total_value: number;
  total_pnl: number;
  return_pct: number;
  is_demo?: boolean;
}

export interface PortfolioDetail {
  id: number;
  name: string;
  base_currency: string;
  starting_cash: number;
  cash: number;
  total_value: number;
  total_pnl: number;
  return_pct: number;
  holdings: Holding[];
  totals: {
    market_value: number;
    cost_basis: number;
    unrealized_pnl: number;
    realized_pnl: number;
    total_pnl: number;
    total_value: number;
    cash: number;
    return_pct: number;
    starting_cash: number;
    [key: string]: any;
  };
  allocation: { by_asset: AllocRow[]; by_class: AllocRow[]; by_currency: AllocRow[] };
  performance: { date: string; value: number }[];
  transactions: PortfolioTransaction[];
  quote_meta: { is_demo_assets?: string[]; live_assets?: string[]; sources?: any[]; has_demo?: boolean; as_of?: string; [key: string]: any };
  fees_paid?: number;
  trade_count?: number;
  methodology?: string[];
  is_demo?: boolean;
  [key: string]: any;
}

export interface RiskPortfolio {
  volatility_annualized_pct?: number | null;
  max_drawdown_pct?: number | null;
  var_95_1d_pct?: number | null;
  var_95_1d_value?: number | null;
  concentration?: { hhi?: number; top_weight_pct?: number; top_holding?: string | null; level?: string; [key: string]: any };
  exposure?: { by_asset?: AllocRow[]; by_class?: AllocRow[]; by_currency?: AllocRow[] };
  correlation?: { symbols: string[]; matrix: (number | null)[][]; note?: string };
  limits_check?: { limit: string; value: number | null; limit_value?: number | null; breached: boolean; [key: string]: any }[];
  methodology?: string[];
  data_quality?: Record<string, any>;
  error?: string;
  [key: string]: any;
}

export interface Strategy {
  id: number;
  name: string;
  description: string;
  definition: Record<string, any>;
  version: number;
  created_at?: string;
  updated_at?: string;
  versions?: { id: number; version: number; definition: Record<string, any>; created_at?: string }[];
}

export interface StrategyTemplate {
  key: string;
  name: string;
  description: string;
  definition: Record<string, any>;
}

export interface BacktestTrade {
  entry_t: number;
  exit_t: number;
  side: string;
  entry_price: number;
  exit_price: number;
  quantity: number;
  pnl: number;
  pnl_pct: number;
  fees?: number;
  bars_held?: number;
  exit_reason?: string;
}

export interface BacktestResult {
  id?: number;
  kind?: string;
  symbol: string;
  timeframe: string;
  metrics: Record<string, any>;
  equity: { t: number; equity: number; drawdown_pct?: number }[];
  trades: BacktestTrade[];
  walk_forward?: { folds: { fold: number; from?: string; to?: string; metrics: Record<string, any>; trades?: any[] }[]; aggregate: Record<string, any>; meta?: Record<string, any> };
  meta?: Record<string, any>;
  strategy_name?: string;
  disclaimer?: string;
  [key: string]: any;
}

export interface PaperSummary {
  equity: number;
  cash: number;
  positions_value: number;
  unrealized_pnl: number;
  realized_pnl: number;
  total_pnl: number;
  return_pct: number;
  starting_cash: number;
  exposure_pct: number;
  simulated: boolean;
}

export interface PaperPosition {
  symbol: string;
  quantity: number;
  avg_price: number;
  last_price?: number | null;
  market_value?: number;
  unrealized_pnl?: number;
  unrealized_pnl_pct?: number | null;
  stop_loss?: number | null;
  take_profit?: number | null;
  realized_pnl?: number;
  is_demo?: boolean;
  price_source?: string;
  [key: string]: any;
}

export interface PaperOrder {
  id: number;
  symbol: string;
  side: string;
  order_type: string;
  quantity: number;
  limit_price?: number | null;
  status: string;
  fill_price?: number | null;
  fee?: number;
  slippage?: number;
  stop_loss?: number | null;
  take_profit?: number | null;
  reason?: string;
  simulated?: boolean;
  created_at?: string;
  filled_at?: string | null;
  [key: string]: any;
}

export interface PaperAccount {
  id: number;
  name: string;
  base_currency: string;
  starting_cash: number;
  cash: number;
  fee_bps: number;
  slippage_bps: number;
  trading_halted: boolean;
  created_at?: string;
}

export interface PaperAccountDetail {
  account: PaperAccount;
  positions: PaperPosition[];
  orders: PaperOrder[];
  summary: PaperSummary;
  risk_limits?: Record<string, number>;
  simulated: boolean;
  [key: string]: any;
}

export interface AgentFact {
  label: string;
  value: string;
  source: string;
  as_of?: string | null;
  is_demo?: boolean;
  url?: string;
}

export interface AgentOutput {
  agent_id: string;
  name: string;
  role: string;
  headline: string;
  stance: string;
  facts: AgentFact[];
  calculations: { label: string; value: string; method: string; is_demo?: boolean }[];
  interpretations: string[];
  risks: string[];
  limitations: string[];
  hypotheses?: string[];
  contradictions?: string[];
  data_points?: number;
  used_demo_data?: boolean;
  error?: string;
}

export interface Citation {
  id: number;
  type: string;
  title: string;
  source: string;
  url?: string;
  published_at?: string | null;
  as_of?: string | null;
  is_demo?: boolean;
}

export interface Confidence {
  level: string;
  score: number;
  methodology: string;
  factors: { factor: string; impact: string; detail: string }[];
}

export interface ResearchReport {
  id: number;
  run_id?: string;
  query: string;
  title: string;
  generated_at?: string;
  engine: string;
  engine_note?: string;
  depth?: string;
  llm_used?: boolean;
  executive_summary: string;
  symbols: string[];
  asset_snapshot: any[];
  agents: AgentOutput[];
  scenarios: { bullish: string[]; bearish: string[]; neutral: string[] };
  scenarios_note?: string;
  key_risks: string[];
  contradictions: { type: string; agents?: string[]; detail: string }[];
  confidence: Confidence;
  data_freshness: {
    sources: { label: string; kind: string; is_demo: boolean; freshness: string; count: number; latest_as_of?: string | null }[];
    demo_assets: string[];
    live_assets: string[];
    latest_data_at?: string | null;
    caveats: string[];
    has_demo?: boolean;
  };
  citations: Citation[];
  limitations: string[];
  warnings?: string[];
  disclaimer: string;
  evidence_legend?: Record<string, string>;
  saved?: boolean;
  created_at?: string | null;
  [key: string]: any;
}

export interface ResearchSummary {
  id: number;
  title: string;
  query: string;
  symbols: string[];
  engine: string;
  confidence?: string | null;
  created_at?: string | null;
}

export interface AgentMeta {
  id: string;
  name: string;
  role: string;
  data_sources: string[];
  accent: string;
}

export interface AgentsResponse {
  orchestrator: { id: string; name: string; role: string };
  agents: AgentMeta[];
  pipeline: string[];
  llm: { configured: boolean; provider: string | null; label: string | null; model: string | null; note: string };
  suggested_prompts: { category: string; text: string }[];
  data_policy: string[];
}

export interface BriefingItem {
  id: string;
  kind: string;
  title: string;
  detail: string;
  why_selected: string;
  link: string;
  external?: boolean;
  symbol?: string | null;
  is_demo?: boolean;
  data?: Record<string, any>;
}

export interface Briefing {
  generated_at: string;
  date?: string;
  engine: string;
  headline: string;
  summary: string;
  tone: string;
  items: BriefingItem[];
  market_pulse: {
    indices?: Partial<Quote>[];
    crypto?: Partial<Quote>[];
    forex?: Partial<Quote>[];
    breadth?: OverviewData["breadth"];
    crypto_global?: Record<string, any>;
  };
  interest_count?: number;
  portfolio_summary?: { id: number; name: string; total_value: number; total_pnl: number; return_pct: number } | null;
  data_status?: Partial<OverviewData["data_status"]>;
  sources?: { label: string; is_demo: boolean; freshness?: string }[];
  warnings?: string[];
  disclaimer: string;
}

export interface PortfolioAIAnalysis {
  portfolio_id: number;
  portfolio_name: string;
  generated_at: string;
  engine: string;
  summary: string;
  facts: { label: string; value: string }[];
  observations: string[];
  risks: string[];
  hypothetical_changes: { change: string; modelled_effect: string }[];
  risk: RiskPortfolio;
  data_quality: { demo_assets: string[]; live_assets: string[]; has_demo: boolean; note: string };
  limitations: string[];
  disclaimer: string;
}

export interface NewsSentiment {
  label: string;
  score: number;
}

export interface NewsItem {
  id: string;
  title: string;
  summary: string;
  url: string;
  source: string;
  published_at: string;
  category: string;
  symbols: string[];
  is_demo: boolean;
  data_note?: string;
  ai: {
    engine?: string;
    interpretation?: boolean;
    sentiment?: NewsSentiment;
    events?: string[];
    impact_hypothesis?: string;
    duplicate_group?: string | null;
    source_comparison?: string;
    conflicting_sources?: string[];
  };
}

export interface CalendarEvent {
  id: string;
  title: string;
  country: string;
  currency?: string;
  category: string;
  importance: "high" | "medium" | "low" | string;
  date: string;
  actual?: number | string | null;
  forecast?: number | string | null;
  previous?: number | string | null;
  unit?: string;
  source?: string;
  source_label?: string;
  is_demo: boolean;
  note?: string;
}

export interface Alert {
  id: number;
  symbol: string;
  name?: string;
  kind: string;
  threshold: number;
  description?: string;
  note: string;
  enabled: boolean;
  armed: boolean;
  triggered_at?: string | null;
  created_at?: string;
}

export interface AppNotification {
  id: number;
  title: string;
  body: string;
  kind: string;
  severity: string;
  link: string;
  read: boolean;
  created_at: string;
}

export interface GeneratedReport {
  id: number;
  kind: string;
  title: string;
  period: string;
  created_at?: string | null;
  content: {
    title?: string;
    period?: string;
    generated_at?: string;
    engine?: string;
    sections?: { heading: string; body?: string; bullets?: string[] }[];
    movers?: { gainers?: Partial<Quote>[]; losers?: Partial<Quote>[] };
    news?: any[];
    upcoming_events?: any[];
    data_status?: Record<string, any>;
    limitations?: string[];
    disclaimer?: string;
    [key: string]: any;
  };
}

export interface JournalEntry {
  id: number;
  title: string;
  body: string;
  symbol: string;
  strategy_id: number | null;
  side: string;
  entry_price: number | null;
  exit_price: number | null;
  quantity: number | null;
  pnl: number | null;
  tags: string[];
  chart_ref: string;
  created_at: string;
  updated_at?: string;
}

export interface JournalInsights {
  generated_at: string;
  engine: string;
  stats: Record<string, any>;
  observations: string[];
  disclaimer: string;
}

export interface Note {
  id: number;
  title: string;
  body: string;
  entity_type: string;
  entity_id: string;
  created_at: string;
  updated_at?: string;
}

export interface ProviderRow {
  provider: string;
  label: string;
  kind: "market_data" | "ai" | string;
  configured: boolean;
  disabled?: boolean;
  requires_key: boolean;
  accepts_key?: boolean;
  status?: string;
  source?: string | null;
  key_hint?: string;
  docs_url?: string;
  capabilities?: string;
  models?: string[];
  model?: string;
  monthly_limit_usd?: number | null;
  last_ok?: string | null;
  last_error?: string | null;
  last_latency_ms?: number | null;
  last_checked?: string | null;
  consecutive_failures?: number;
  requests?: number;
  last_tested_at?: string | null;
  last_test_ok?: boolean | null;
  last_test_message?: string;
  [key: string]: any;
}

export interface ProvidersResponse {
  market_data: ProviderRow[];
  ai: ProviderRow[];
  usage: Record<string, any>;
  demo_policy: { allow_demo_data: boolean; note: string };
  security_notes: string[];
}

export interface BrokerInfo {
  name: string;
  label: string;
  implemented: boolean;
  requires_key?: boolean;
  environments?: string[];
  connected?: boolean;
  read_only?: boolean;
  trading_enabled?: boolean;
  kill_switch?: boolean;
  environment?: string;
  last_status?: string;
  note?: string;
  docs_url?: string;
  [key: string]: any;
}

export interface AuditLogRow {
  id: number;
  action: string;
  detail: Record<string, any>;
  created_at: string;
}

export interface MarketStatus {
  as_of: string;
  local_time: string;
  local_time_seconds: string;
  local_date: string;
  local_weekday: string;
  user_timezone: string;
  sessions: { name: string; region: string; status: "open" | "closed" | string; local_time: string; open_local: string; close_local: string; next_change: string; next_change_local: string; next_status: string; minutes_to_change: number; is_holiday?: boolean }[];
  exchanges: { code: string; name: string; city: string; country: string; region: string; index?: string; status: string; local_time: string; open_local: string; close_local: string; [key: string]: any }[];
  open_sessions: number;
  summary: string;
  calendar_coverage: string;
  upcoming_sessions?: { name: string; action: string; at: string; minutes: number }[];
}

export interface MapExchange {
  code: string;
  name: string;
  city: string;
  country: string;
  region: string;
  lat: number;
  lon: number;
  index?: string;
  index_name?: string;
  quote?: { price: number | null; change_pct: number | null; is_demo: boolean; source: string; freshness: string } | null;
  status: string;
  local_time: string;
  open_local: string;
  close_local: string;
  [key: string]: any;
}

export interface MapData {
  as_of: string;
  exchanges: MapExchange[];
  regions: { id: string; name: string; commodity: string; lat: number; lon: number; assets: string[]; note: string; quotes?: any[] }[];
  connections: { from: [number, number]; to: [number, number]; label: string; kind: string }[];
  events: { id?: string; title: string; country: string; date: string; importance: string; lat?: number; lon?: number; is_demo?: boolean }[];
  calendar_coverage?: string;
  [key: string]: any;
}
