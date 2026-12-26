/** Shared types for the autonomous agent ecosystem API (/api/agents/*). */

export type TaskStatus = "queued" | "running" | "retrying" | "completed" | "failed" | "cancelled" | "skipped";
export type RunStatus = "queued" | "running" | "paused" | "cancelled" | "completed" | "failed";
export type Stance = "bullish" | "bearish" | "neutral" | "mixed" | "cautious" | "not_applicable";

export interface AgentMeta {
  id: string;
  name: string;
  short_name?: string;
  role: string;
  data_sources?: string[];
  accent?: string;
  tools: string[];
  system_instructions?: string;
  instructions?: string;
  permission: string;
  station?: string;
  input_schema?: Record<string, any>;
  output_schema?: Record<string, any>;
}

export interface LevelInfo {
  key: string;
  label: string;
  default: boolean;
  detail: string;
  requires_confirmation?: boolean;
}

export interface LimitMeta {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
}

export interface PermissionsState {
  levels: Record<string, boolean>;
  stored_levels: Record<string, boolean>;
  limits: Record<string, number>;
  limit_meta: LimitMeta[];
  live: {
    authorized: boolean;
    authorized_at: string | null;
    reason: string;
    phrase_required: string;
    phrase_hint: string;
  };
  emergency_stop: boolean;
  updated_at?: string | null;
  defaults: Record<string, boolean>;
  notes: string[];
}

export interface Budget {
  max_seconds: number;
  max_tasks: number;
  max_parallel: number;
  max_llm_calls: number;
  max_retries: number;
  timeout_s: number;
}

export interface RosterResponse {
  orchestrator: AgentMeta;
  agents: AgentMeta[];
  pipeline: string[];
  event_types: string[];
  permission_levels: string[];
  permission_state: PermissionsState;
  level_info: LevelInfo[];
  budgets: { user: Budget; defaults: Budget; agent_defaults: Record<string, any> };
  instruments: { group: string; symbols: { symbol: string; name: string; asset_class: string }[] }[];
}

export interface Fact {
  label?: string;
  value?: string;
  source?: string;
  as_of?: string | null;
  is_demo?: boolean;
}

export interface Calculation {
  label?: string;
  value?: string;
  method?: string;
  is_demo?: boolean;
}

export interface AgentOutput {
  agent_id: string;
  name?: string;
  role?: string;
  headline?: string;
  stance?: Stance | string;
  facts?: Fact[];
  calculations?: Calculation[];
  interpretations?: string[];
  risks?: string[];
  limitations?: string[];
  used_demo_data?: boolean;
  data_points?: number;
  strategy_spec?: StrategySpec | null;
  backtest?: BacktestResult | null;
  execution?: ExecutionSummary | null;
  portfolio?: Record<string, any> | null;
  monitor?: { id: number; kind: string; status: string; findings?: string[]; summary?: string; data?: Record<string, any> } | null;
  [key: string]: any;
}

export interface AgentTask {
  id: number;
  task_key: string;
  agent_id: string;
  agent_name: string;
  title: string;
  instruction: string;
  status: TaskStatus;
  depends_on: string[];
  parallel_group: number;
  order_index: number;
  attempts: number;
  max_attempts: number;
  timeout_s?: number;
  duration_ms?: number | null;
  started_at?: string | null;
  finished_at?: string | null;
  created_at?: string | null;
  error?: string | null;
  tokens?: number;
  summary: { headline?: string | null; stance?: string | null; facts?: number; calculations?: number; risks?: number };
  output?: AgentOutput | Record<string, any>;
}

export interface AgentMessage {
  id?: number;
  from: string;
  to: string;
  kind: string;
  summary: string;
  task_key?: string | null;
  ts?: string;
}

export interface RunConflict {
  type?: string;
  detail?: string;
  agents?: string[];
}

export interface RunDecision {
  ts?: string;
  decision: string;
  reason: string;
}

export interface MemoryEntry {
  id: number;
  agent_id: string;
  kind: string;
  title: string;
  headline?: string | null;
  symbols?: string[];
  source: string;
  source_ref?: string;
  as_of?: string | null;
  verified: boolean;
  authority?: string;
  category?: string;
  content?: Record<string, any>;
  importance?: number;
  created_at?: string | null;
}

export interface AgentEventItem {
  id: number;
  agent_id?: string | null;
  event: string;
  payload: Record<string, any>;
  ts?: string | null;
}

export interface RunPlanTask {
  task_key: string;
  agent_id: string;
  title: string;
  depends_on: string[];
  parallel_group: number;
}

export interface StrategySpec {
  name: string;
  template_key: string;
  template_name: string;
  description?: string;
  hypothesis: string;
  why_interesting?: string;
  instruments: string[];
  test_instrument: string;
  timeframe: string;
  entry_rules: string[];
  exit_rules: string[];
  definition?: Record<string, any>;
  stop_loss_pct: number;
  take_profit_pct?: number;
  position_pct: number;
  risk_per_trade_pct?: number;
  sizing_rule?: string;
  risk_constraints?: Record<string, number>;
  allow_short?: boolean;
  revision_round?: number;
  validation_status: string;
  research_only?: boolean;
  status_note?: string;
}

export interface BacktestMetrics {
  final_equity?: number;
  net_return_pct?: number | null;
  max_drawdown_pct?: number | null;
  sharpe_ratio?: number | null;
  sortino_ratio?: number | null;
  trade_count?: number;
  win_rate_pct?: number | null;
  profit_factor?: number | null;
  exposure_pct?: number | null;
  cagr_pct?: number | null;
  volatility_pct?: number | null;
  bars?: number;
  share_pct?: number;
  [key: string]: any;
}

export interface BacktestResult {
  symbol?: string;
  name?: string;
  timeframe?: string;
  strategy_name?: string;
  template_key?: string;
  initial_capital?: number;
  costs?: { fee_bps: number; slippage_bps: number; note?: string };
  metrics?: {
    full?: BacktestMetrics;
    in_sample?: BacktestMetrics;
    out_of_sample?: BacktestMetrics;
    walk_forward?: BacktestMetrics;
    benchmark?: { label?: string; full_return_pct?: number; in_sample_return_pct?: number; out_of_sample_return_pct?: number } & Record<string, any>;
  };
  equity?: { t?: string; equity?: number; drawdown_pct?: number }[];
  trades?: BacktestTrade[];
  period?: { from?: string; to?: string; bars?: number; timeframe?: string };
  data_source?: string;
  is_demo?: boolean;
  weaknesses?: { code?: string; label?: string; detail?: string; severity?: string }[] | string[];
  overfitting?: { score?: number; level?: string; factors?: any[] } & Record<string, any>;
  quality_gates?: { passed?: boolean; gates?: { code: string; label: string; passed: boolean; detail: string }[]; passed_count?: number; total?: number } & Record<string, any>;
  validation_status?: string;
  research_only?: boolean;
  disclaimer?: string;
  backtest_run_id?: number;
  [key: string]: any;
}

export interface BacktestTrade {
  entry_t?: string;
  exit_t?: string;
  side?: string;
  entry_price?: number;
  exit_price?: number;
  pnl?: number;
  pnl_pct?: number;
  bars_held?: number;
  exit_reason?: string;
}

export interface ExecutionSummary {
  gate?: { allowed: boolean; code: string; reason: string; live?: boolean };
  permissions?: Record<string, boolean>;
  emergency_stop?: boolean;
  orders_prepared?: Record<string, any>[];
  submitted: number;
  mode: string;
}

export interface StrategyResearch {
  status?: string;
  research_only?: boolean;
  verdict_label: string;
  validation_status: string;
  profitable_claim?: null | string;
  strategy_id?: number | null;
  backtest_run_id?: number | null;
  spec: StrategySpec;
  backtest: BacktestResult | null;
  risk_challenge?: { headline?: string; risks?: string[]; stance?: string } | null;
  revision_round?: number;
  quality_gates?: BacktestResult["quality_gates"];
  overfitting?: BacktestResult["overfitting"];
  disclaimer?: string;
  strategy?: { id: number; name: string; description?: string; definition?: Record<string, any>; version?: number; created_at?: string | null } | null;
  [key: string]: any;
}

export interface RunDetail {
  run_key: string;
  kind: string;
  query: string;
  status: RunStatus;
  depth?: string;
  created_at?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  duration_ms?: number | null;
  error?: string | null;
  report_id?: number | null;
  strategy_id?: number | null;
  backtest_run_id?: number | null;
  pause_requested?: boolean;
  cancel_requested?: boolean;
  attempts?: number;
  retries?: number;
  usage?: { tokens_in: number; tokens_out: number; cost_usd: number; llm_calls: number };
  plan?: {
    intent?: string;
    kind?: string;
    sector?: string | null;
    symbols?: string[];
    focus?: string[];
    groups?: number[];
    budget?: Budget;
    revision_round?: number;
    tasks?: RunPlanTask[];
  };
  budget?: Budget;
  messages?: AgentMessage[];
  conflicts?: RunConflict[];
  decisions?: RunDecision[];
  memory_used?: MemoryEntry[];
  counts?: Record<string, number>;
  result_summary?: {
    title?: string | null;
    engine?: string | null;
    confidence?: { level?: string; score?: number; methodology?: string; factors?: { factor: string; impact: string; detail: string }[] } | string | null;
    warnings?: string[] | null;
    strategy_research?: StrategyResearch | null;
    stats?: { agents?: number; tasks?: number; facts?: number; citations?: number; contradictions?: number; retries?: number; messages?: number } | null;
  } | null;
  tasks?: AgentTask[];
  events?: AgentEventItem[];
  report?: Record<string, any> | null;
  strategy_research?: StrategyResearch | null;
}

export interface RunSummary {
  run_key: string;
  kind: string;
  query: string;
  status: RunStatus;
  created_at?: string | null;
  finished_at?: string | null;
  duration_ms?: number | null;
  report_id?: number | null;
  strategy_id?: number | null;
  backtest_run_id?: number | null;
  error?: string | null;
  result_summary?: RunDetail["result_summary"];
}

export interface MonitorsResponse {
  monitors: AgentMonitorItem[];
  kinds: MonitorKind[];
}

export interface MonitorKind {
  id: string;
  name: string;
  agent_id: string;
  detail: string;
  scope: string[];
  config: Record<string, any>;
}

export interface AgentMonitorItem {
  id: number;
  name: string;
  kind: string;
  kind_name: string;
  agent_id: string;
  scope: Record<string, any>;
  config: Record<string, any>;
  frequency_seconds: number;
  notify: boolean;
  enabled: boolean;
  cooldown_seconds: number;
  max_runs_per_day: number;
  last_run_at?: string | null;
  last_triggered_at?: string | null;
  last_result?: { status?: string; summary?: string; findings?: string[]; run_key?: string; checked_at?: string; has_demo?: boolean } | null;
  run_count: number;
  trigger_count: number;
  created_at?: string | null;
}

export interface AgentInspector {
  agent: AgentMeta & { id: string };
  config: Record<string, any>;
  permission_state: any;
  stats: {
    tasks_total: number;
    completed: number;
    failed: number;
    success_rate_pct: number;
    avg_duration_ms: number | null;
    retries: number;
    tokens: number;
    llm_cost_usd: number;
    last_active_at?: string | null;
  };
  recent_tasks: {
    task_id: number;
    run_key: string;
    task_key: string;
    title: string;
    status: TaskStatus;
    attempts: number;
    max_attempts: number;
    duration_ms?: number | null;
    error?: string | null;
    started_at?: string | null;
    finished_at?: string | null;
    headline?: string | null;
    stance?: string | null;
    facts: number;
    calculations: number;
    risks: number;
    data_sources?: string[];
  }[];
  memory: MemoryEntry[];
  error?: string | null;
}

export interface Observability {
  runs: { total: number; completed: number; failed: number; cancelled: number; active: string[] };
  tasks: { total: number; completed: number; failed: number; retries: number; avg_duration_ms: number | null };
  memory: { entries: number };
  monitors: { total: number; enabled: number; triggers: number };
  permissions: { emergency_stop: boolean; live_execution: boolean; live_authorized: boolean };
  provider_health: { name?: string; provider?: string; status?: string; ok?: boolean; detail?: string; [key: string]: any }[];
  runtime: { model_routing: string; retry_policy: string; timeout_policy: string };
  generated_at: string;
}
