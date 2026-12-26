# Avel Trading Pannel API reference (summary)

Interactive OpenAPI docs are served by the backend at `/api/docs` and the schema
at `/api/openapi.json`. This page lists the main routes; request/response
shapes follow `frontend/src/lib/types.ts`.

## Conventions

- Base URL: `http://127.0.0.1:8000` (or through the web proxy at `/api`).
- Auth: `Authorization: Bearer <JWT>` for every route except `/api/health` and
  `/api/auth/{register,login,demo}`. Tokens last 7 days.
- Errors: `{"detail": "message"}` with 400/401/403/404/409/422/429/503.
  Provider outages return **503**; unknown fields in bodies are rejected where
  Pydantic models are used.
- JSON everywhere. File exports return binary/CSV/Markdown streams with
  `Content-Disposition`.
- Numbers were computed on the backend; quotes/candles carry `is_demo`,
  `freshness_label`, `source_label`, `as_of`.

## Auth & account

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/auth/register` | `{name, email, password (≥8), timezone?}` → `{token, user, preferences}` |
| POST | `/api/auth/login` | `{email, password}` → `{token, user, preferences}` |
| POST | `/api/auth/demo` | One-click demo workspace session |
| GET | `/api/auth/me` | `{user, preferences}` |
| PATCH | `/api/users/me` | Update `name`, `timezone` |
| PUT | `/api/users/me/preferences` | Deep-merge patch into preferences (mode, favourites, lounge widgets, terminal layout, notifications, music, risk limits, workspaces, …) |
| DELETE | `/api/users/me` | `{confirm: "DELETE"}` — not available for the demo account |

## Market data

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/health` | Service status, provider statuses, DB engine, WS connections |
| GET | `/api/market/timeframes` · `/classes` · `/assets` | Catalog metadata (`asset_class`, `q`, `limit`) |
| GET | `/api/market/search?q=&limit=` | Instruments matching symbol/name/sector/country |
| GET | `/api/market/quotes?symbols=A,B` or `?asset_class=` | `{quotes[], data_status}` |
| GET | `/api/market/quote/{symbol}` | Single quote |
| GET | `/api/market/candles/{symbol}?tf=1D&limit=320` | OHLCV, `tf ∈ {1h,4h,1D,1W}`, `{candles[], meta}` |
| GET | `/api/market/indicators/{symbol}?tf=&limit=&include_series=true` | Deterministic indicator pack: `values`, `series`, `support_resistance`, `volume_profile`, `meta` |
| GET | `/api/market/asset/{symbol}` | `{instrument, quote, profile, fundamentals, fundamentals_note}` |
| GET | `/api/market/overview` | Groups by asset class, breadth, sectors, movers, crypto_global, data_status |
| GET | `/api/market/performance?symbols=A,B` | Cross-asset performance: `{as_of, rows[{symbol, name, asset_class, sector, region, exchange, unit, price, change_pct, returns{1w,1m,3m,6m,1y}, sparkline[≤40 closes], is_demo, source_label, freshness_label}], data_status, note}`. Defaults to 16 portal indices; max 24 symbols |
| GET | `/api/market/fx-strength` | Currency strength from daily FX pair changes: `{rows[{currency, name, avg_change_pct, pairs}], data_status}`, sorted strongest first |
| GET | `/api/market/status` | World clock, session status by region, exchange statuses |
| GET | `/api/market/correlation?symbols=A,B&days=90` | Correlation matrix over daily returns for 2–6 symbols (`days` 30–365) |

## World Monitor

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/world/overview` | 12 countries: index quote + candles (sparkline, 1W/1M returns, realised volatility), FX vs USD, 10Y yield, policy rate, inflation, GDP growth, unemployment, session state, rule-based country analysis. Also computed flows (`is_illustrative: true`, momentum proxies and trade corridors), upcoming events, `data_status`, `methodology`, `note` |
| GET | `/api/world/country/{code}` | One country's detail block + its upcoming events (404 for unknown code) |
| GET | `/api/world/compare?codes=US,DE,JP` | 2–4 countries for a side-by-side comparison (400 if fewer than 2 or more than 4) |

## Visualizations (3D data APIs)

All routes require a bearer token and return `data_status {total, demo, live, label}` where market data is involved.

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/viz/correlation` | `symbols` (2–14, comma separated), `days` (21–180). Pearson correlation of aligned daily returns, previous-window change, per-symbol returns and volatility. Cached 45 s per user |
| GET | `/api/viz/network` | `symbol` (focus asset). Sector, peers, index/currency/country/rates/macro nodes with quote colouring, 90-day co-movement, edges labelled by kind (classification vs computed), evidence and suggested prompts |
| GET | `/api/viz/sectors` | Equal-weight sector returns (1d/1w/1m/3m), breadth, relative strength vs SPX, RRG-style quadrants and sector leaders |
| GET | `/api/viz/terrain` | `universe` (`indices`, `equities`, `crypto`, `forex`, `commodities`, `mixed`) and `days`. Normalised series, cumulative returns, annualised volatility |

## Command Center (workspaces)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/command-center/templates` | 10 workspace templates and the widget types they use |
| POST | `/api/command-center/build` | Rule-based workspace builder (no language model): `{prompt, symbol?}` → template match, panel layout, focus symbol, linked panels and data-gap notes |
| GET/PUT | `/api/command-center/workspaces` | Saved workspaces in `preferences.command_center` (max 20 workspaces, 48 panels each, validation; `minimized`, `followSymbol`, `publishSymbol`, `config` and `settings` persist). Each PUT stores a layout history snapshot (max 10) |
| GET | `/api/command-center/history` | Saved layout snapshots, newest first |
| POST | `/api/command-center/history/{index}/restore` | Restore a saved layout snapshot (reversible; the replaced layout is pushed to history) |

## Discovery & features

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/news?symbol=&category=&limit=` | `{items[], source_meta, categories}` (demo or provider) |
| GET | `/api/calendar?days_ahead=&days_back=` | `{events[], next_event, source_meta, calendar_coverage}` |
| GET | `/api/market/scan/presets` | Scanner presets |
| POST | `/api/market/scan` | Filters: preset, asset_class, min/max change %, rsi, price, relative_volume, volatility, trend, macd, breakout, exclude_demo, sort, limit (max 250). Rows include `sector`, `country`, `region`, `class_label`, `unit` and computed `metrics` |
| GET | `/api/map` | Exchanges, regions, connections, events, data_status |
| GET/POST | `/api/alerts` | List (`{alerts, kinds}`), create `{symbol, kind, threshold, note?}` |
| PATCH/DELETE | `/api/alerts/{id}` | Update enable/threshold/note, delete |
| GET | `/api/notifications` | `{notifications[], unread_count}`; `{id}/read`, `read-all`, `DELETE {id}` |
| GET | `/api/push/status` | Web Push status: `{enabled, public_key, config_error, subscription_count, current_subscription_id, subscriptions[], max_subscriptions}`. Optional header `X-Push-Endpoint-Hash` (SHA-256 hex of the browser endpoint) marks the current device. Endpoints and keys are never returned |
| POST | `/api/push/subscribe` | Save this browser's PushSubscription: `{endpoint, keys: {p256dh, auth}, device_label?, user_agent?}`. Max 10 devices per user; the same endpoint is updated, not duplicated |
| POST | `/api/push/unsubscribe` | Remove this browser by `{endpoint}` |
| DELETE | `/api/push/subscriptions/{id}` | Remove one of your devices |
| POST | `/api/push/test` | Send a test notification to your enabled devices; returns `{ok, message, sent, failed, removed, skipped, errors}` |
| GET/POST | `/api/reports` · `/reports/generate` | Kinds: `daily`, `weekly`, `portfolio`, `risk`, `strategy` (ids as needed) |
| GET/DELETE | `/api/reports/{id}` | Content, export `?format=pdf|csv`, delete |

## AI research

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/ai/research` | `{query, symbols?: [≤6], depth?: fast|standard|deep}` → full report (may take seconds to ~1 min) |
| POST | `/api/ai/assistant` | Screen Intelligence: `{query, context?: {page, title, symbol, symbols, timeframe, indicators, country, countries, indicator, visualization, period, note}, depth?}` → `{report, context_used[], context_summary, screen_aware, note}`. Runs the orchestrator with structured screen context and saves the report to the library |
| GET | `/api/ai/research` | Library of saved reports (summaries) |
| GET/DELETE | `/api/ai/research/{id}` | Full report, delete |
| GET | `/api/ai/research/{id}/export?format=pdf|md|csv|json` | Export |
| GET | `/api/ai/agents` | Agent roster, pipeline, LLM status, suggested prompts, data policy |
| GET | `/api/ai/briefing` | Personalised daily briefing (`briefing.py`) |
| POST | `/api/ai/portfolio/{portfolio_id}` | Rule-based portfolio analysis + risk snapshot + hypothetical changes |
| GET | `/api/ai/usage` | AI usage/cost summary |
| GET | `/api/ai/recommendations` | Rule-based, explainable suggestions `{generated_at, engine, note, items[{id, kind, title, reason, href, symbol, tag}]}` (max 6) from watchlists, playlists, portfolio and saved research |

`GET /api/ai/briefing` respects the user's `preferences.briefing` flags
(`markets`, `news`, `calendar`, `watchlist`, `research`, `risks`; all default
true). Disabled sources are skipped and the summary line no longer claims them.

## Agent ecosystem (`/api/agents`)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/agents/roster` | 12-agent roster, orchestrator, instruments, level metadata, budgets, permission state |
| GET/PUT | `/api/agents/permissions` | Read / update `{levels?, limits?}`. Live execution cannot be enabled here; audited |
| POST | `/api/agents/permissions/authorize-live` | `{phrase: "AUTHORIZE AUTONOMOUS LIVE", limits?}` → explicit live authorization within limits |
| POST | `/api/agents/permissions/revoke-live` | Revoke live authorization |
| POST | `/api/agents/emergency-stop` | `{engage: true|false}` blocks live execution/preparation, revokes live, audits |
| GET | `/api/agents/observability` | Runs, tasks, memory, monitors, permission flags, provider health, model routing |
| GET | `/api/agents/memory` · DELETE `/api/agents/memory/{id}` | Memory entries (`?q=&agent_id=&limit=`) and delete |
| GET | `/api/agents/monitors/kinds` · GET/POST `/api/agents/monitors` | Monitor kinds / list / create `{name?, kind, scope?, config?, frequency_seconds?, cooldown_seconds?, max_runs_per_day?, notify?, enabled?}` |
| PUT/DELETE | `/api/agents/monitors/{id}` | Update / delete a monitor |
| POST | `/api/agents/monitors/{id}/run` · `/api/agents/monitors/run-due` | Evaluate now against real data / evaluate due monitors |
| POST | `/api/agents/strategy-lab/develop` | `{prompt, symbols[], timeframe, risk:{stop_loss_pct, position_pct}, initial_capital, fee_bps, slippage_bps, depth}` → persisted run (`201`) |
| GET | `/api/agents/strategy-lab` · `/api/agents/strategy-lab/compare?runs=k1,k2` · `/api/agents/strategy-lab/{run_key}` | History / side-by-side comparison / full detail with `strategy_research` + equity & trades |
| POST/GET | `/api/agents/runs` · GET `/api/agents/runs/{run_key}` · `/{run_key}/events` | Create `{query, symbols?, kind: research|strategy_lab, depth, options?}`, list, detail, event log |
| POST | `/api/agents/runs/{run_key}/pause|resume|cancel|retry` · `/tasks/{task_id}/restart` | Run controls and failed-task restart |
| GET/PUT | `/api/agents/budget` | Run budget |
| GET | `/api/agents/{agent_id}` · PUT `/{agent_id}/config` · POST `/{agent_id}/tasks` | Inspector, per-agent config (`retries`, `timeout_s`, `verbosity`, `model_route`, `max_tokens`, `enabled`), assign a task `{instruction, symbols?}` |

Realtime events for runs and monitors are emitted with `kind: "agent"` and
persisted in `AgentEventLog`. Strategy-lab outputs carry `validation_status:
not_validated`; the execution agent only prepares drafts (`submitted: 0`).

## Workspace

| Method | Path | Notes |
| --- | --- | --- |
| GET/POST | `/api/watchlists` | List / create `{name, symbols?}` |
| PATCH/DELETE | `/api/watchlists/{id}` | Rename, delete |
| POST/DELETE | `/api/watchlists/{id}/items` · `/items/{symbol}` | Add `{symbol}` / remove |
| GET/POST | `/api/playlists` | List (with quotes, summary, performance) / create `{name, description, cover, followed, items?}` |
| PATCH/DELETE | `/api/playlists/{id}` | Update metadata / delete |
| POST/DELETE | `/api/playlists/{id}/items` · `/items/{item_id}` | Add `{kind: asset|research|news_topic|strategy, symbol, label?}` / remove |
| POST | `/api/playlists/{id}/refresh-summary` | Recompute the rule-based summary |
| GET/POST/PATCH/DELETE | `/api/notes` · `/notes/{id}` | Quick notes (`entity_type`, `entity_id`) |
| GET/POST/PATCH/DELETE | `/api/journal` · `/journal/{id}` | Trade journal entries. Optional `attachments`: up to 3 images `[{name, mime, data (data URL), caption}]`, mimes `image/png|jpeg|webp|gif`, max 1.5 MB decoded each; every response returns `attachments` |
| POST | `/api/journal/insights` | Rule-based pattern summary |
| GET/PUT | `/api/workspaces` | Custom workspaces `{id, name, mode, path}` and `active_workspace` |

## Portfolio & risk

| Method | Path | Notes |
| --- | --- | --- |
| GET/POST | `/api/portfolios` | List summaries / create `{name, base_currency?, starting_cash?}` |
| GET/PATCH/DELETE | `/api/portfolios/{id}` | Detail (holdings, allocation, performance, transactions, quote_meta), rename, delete |
| POST/DELETE | `/api/portfolios/{id}/transactions` · `/transactions/{tx_id}` | Add `{symbol, side, quantity, price, fee?, executed_at?, note?}`, delete |
| POST | `/api/risk/position-size` | Account size, risk %, entry, stop → size, risk amount, warnings |
| GET/PUT | `/api/risk/limits` | User risk limits (`max_position_pct`, `max_order_value`, `max_daily_loss_pct`, `max_portfolio_drawdown_pct`, `max_concentration_pct`) |
| GET | `/api/risk/portfolio/{portfolio_id}` | Volatility, VaR, drawdown, concentration, exposures, correlation, limits check |
| GET | `/api/risk/scenarios/presets` | Scenario shocks |
| POST | `/api/risk/scenario` | Apply market/asset-class shocks to a portfolio |

## Trading, paper & brokers

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/strategies/templates` · `/strategies` | Templates, saved strategies |
| POST | `/api/strategies/validate` | Validate a definition without saving |
| POST/PUT/DELETE | `/api/strategies` · `/{id}` | Create / update (new version) / delete |
| POST/GET/DELETE | `/api/backtests` · `/{id}` | Run (strategy_id or definition, symbol, timeframe, limit, capital, fees, slippage, walk_forward), list, fetch, delete |
| GET/POST | `/api/paper/accounts` | List / create simulated account |
| GET/DELETE | `/api/paper/accounts/{id}` | Detail (summary, positions, orders, limits) / delete |
| POST | `/api/paper/accounts/{id}/orders/preview` · `/orders` | Preview `{symbol, side, quantity, order_type, limit_price?, stop_loss?, take_profit?}` / submit |
| DELETE | `/api/paper/accounts/{id}/orders/{order_id}` | Cancel pending order |
| PATCH | `/api/paper/accounts/{id}/positions/{symbol}` | Change stop/target |
| POST | `/api/paper/accounts/{id}/positions/{symbol}/close` | Close position |
| POST | `/api/paper/accounts/{id}/process` · `/halt` · `/resume` | Manual processing, trading halt/resume |
| GET | `/api/brokers` | Broker catalogue (Alpaca, Kraken, Coinbase implemented; IBKR, Revolut not), connection state, trading limits, live-trading note |
| PUT/DELETE | `/api/brokers/{broker}/connect` · `/api/brokers/{broker}` | Connect (starts read-only) with `{environment, api_key, api_secret}` / disconnect. `broker` ∈ `alpaca`, `kraken`, `coinbase`; Kraken and Coinbase accept only `environment=live` |
| POST | `/api/brokers/{broker}/permissions` | Enable/revoke trading: `{trading_enabled, confirm}`. Enabling needs the exact typed phrase (`ENABLE TRADING` for paper, `ENABLE LIVE TRADING` for live, `required_confirmation_to_enable` in the connection row) |
| POST | `/api/brokers/{broker}/kill-switch` | Engage/release kill switch `{engage}` |
| GET | `/api/brokers/{broker}/account` · `/positions` · `/orders` · `/orders/{id}` · `/order-log` | Normalized account, positions (with price source), open/recent orders, one order, local order log |
| POST | `/api/brokers/{broker}/orders/preview` | Validate `{symbol, side, quantity, order_type, limit_price?, stop_price?, time_in_force?}` against connection, permissions, kill switch, limits, buying power / position size, exposure, daily loss and rate limit. Returns checks, estimate with reference quote and indicative fee, warnings |
| POST | `/api/brokers/{broker}/orders` | Submit after preview: same body + `confirm: true` + optional `client_order_id`. Idempotent replay for the same ID; 12 s duplicate-order protection; requires trading enabled and kill switch off |
| PATCH | `/api/brokers/{broker}/orders/{id}` | Replace `{quantity?, limit_price?, stop_price?, time_in_force?, confirm: true}` (Alpaca only; `supports_replace`) |
| POST | `/api/brokers/{broker}/orders/{id}/cancel` · `/orders/cancel-all` | Cancel one order / cancel all open orders |
| GET/PUT | `/api/trading/limits` | Per-user live-broker limits: `max_order_value`, `max_position_pct`, `max_exposure_pct`, `max_daily_loss`, `max_orders_per_minute` (range checked; defaults returned) |

### Wallets, unified portfolio & AI permissions

| Method | Path | Notes |
| --- | --- | --- |
| GET/POST | `/api/wallets` | List tracked public addresses + supported chains / add `{chain, address, label?}` (chains: solana, ethereum, base, arbitrum, optimism, polygon; max 12; duplicates 409; EVM addresses stored lowercase) |
| GET/DELETE | `/api/wallets/{id}` | Live read-only valuation (native balance, known tokens, prices with source/peg/demo flags, Solana transactions, unpriced list) / remove |
| GET | `/api/unified-portfolio?include=manual,brokers,wallets` | Combined view: totals (verified vs manual, cash, invested, unrealised P&L), allocation by asset class/currency/source, positions, by-symbol, sources with status/error, cash, unpriced items, notes and methods. Nominal USD, no FX conversion |
| GET/PUT | `/api/ai/permissions` | AI action permissions per user, defaults, metadata and live-order note. `submit_live_orders` is always false; setting it true returns 400 |
| GET | `/api/ai/context` | Context snapshot the assistant may read when `read_context` is on (watchlists, portfolios, brokers, wallets, journal, alerts, workspace, research, preferences, live unified totals) + `summary_text` |
| POST | `/api/ai/actions` | Audit-logged AI actions (`create_watchlist`, `add_watchlist_symbols`, `create_alert`, `prepare_order`, `submit_paper_order`, `apply_workspace_template`, `submit_live_order` → always 403). Each needs its permission toggle |

## Providers & settings

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/providers` | Market data + AI providers, usage, demo policy, security notes (no secrets). Market rows include `accepts_key`; free public sources (`yahoo`, `frankfurter`, `us_treasury`, `fred`) report `requires_key: false` and `accepts_key: false` |
| PUT/DELETE | `/api/providers/{name}/key` · `/{name}/key` | Save/replace (encrypted) / remove key. Returns 400 for free public sources, which take no key |
| PUT | `/api/providers/{name}/settings` | AI model / monthly limit and provider options |
| POST | `/api/providers/{name}/test` | Live connection test using saved or supplied key |
| GET | `/api/audit-logs` | Recent security-relevant actions |

## Realtime

### WebSocket `GET /ws?token=<JWT>` (upgrade)

Server → client envelopes:

```json
{ "kind": "ai", "event": "agent_completed", "ts": "2026-12-25T12:00:00+00:00",
  "payload": { "agent_id": "technical_analyst", "...": "..." }, "run_id": "…", "seq": 42 }
```

- `kind: "ai"` events (with `run_id`): `run_started`, `plan_ready`,
  `data_ingest`, `agent_started`, `agent_finding`, `agent_completed`,
  `contradiction`, `synthesis_started`, `orchestrator_synthesis`,
  `run_completed`, `run_failed`.
- `kind: "notification"` events (alert, paper trade, playlist follow).
- `kind: "alerts"`, event `triggered`.
- `kind: "system"` events: `connected`, `pong` (client may send `ping`).

### Polling fallback `GET /api/events/poll?since=<seq>`

Same envelopes as the WebSocket, per authenticated user. Omit `since` for a
cursor handshake: `{"events": [], "last_seq": N, "transport": "poll"}`. Later
calls with `since=N` return events with a higher `seq` and the new `last_seq`.
The frontend switches to this automatically when a WebSocket cannot connect.
