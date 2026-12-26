# Avel Trading Pannel — Architecture

## 1. System at a glance

```
┌────────────────────────────── Browser / Tauri webview ─────────────────────────────┐
│  Next.js 15 App Router (React 19, TypeScript, Tailwind, framer-motion)             │
│                                                                                    │
│  Research mode ─ Trading mode ─ AI mode      (CSS variables on <html data-mode>)   │
│                                                                                    │
│  lib: api.ts (fetch + bearer)  auth.tsx  realtime.tsx  hooks.ts  ambient.ts        │
│  shell: Sidebar · Topbar · CommandPalette · Notifications · FocusPlayer · Notes    │
│  pages: Lounge · Overview · Markets · Discover · Map · News · Calendar ·           │
│         Playlists · Research · Intelligence · Terminal · Watchlists · Portfolio ·  │
│         Risk · Reports · Strategy · Backtest · Paper · Live · Journal · Settings   │
└───────────────┬───────────────────────────────────────────────┬────────────────────┘
                │ HTTPS /api/*  (fetch, JSON, bearer JWT)       │ WSS /ws?token=*  (primary)
                │                                               │ GET /api/events/poll (fallback)
┌───────────────▼───────────────────────────────────────────────▼────────────────────┐
│ frontend/server.mjs — Next.js custom server on :3000                               │
│   /api/*  → http-proxy → BACKEND_URL (:8000)                                       │
│   /ws      → http-proxy upgrade → BACKEND_URL                                      │
└───────────────────────────────────┬────────────────────────────────────────────────┘
                                    │
┌───────────────────────────────────▼────────────────────────────────────────────────┐
│ FastAPI backend (uvicorn, Python 3.12)                                             │
│                                                                                    │
│  routers/      auth · market · ai · providers · features · portfolio · risk ·      │
│                trading · workspace (watchlists/playlists/notes/journal/workspaces) │
│                events (polling fallback)                                           │
│  ws.py         ConnectionManager: per-user sockets + bounded per-user event log    │
│  marketdata/   catalog (92 instruments) · demo generator · CoinGecko · free public │
│                sources (Yahoo, Frankfurter, US Treasury, FRED) · BYOK adapters ·    │
│                MarketService (cache, fallback, health)                             │
│  analytics/    indicators · market_time · portfolio · risk · strategies ·          │
│                backtest · paper · brokers (Alpaca + catalogue)                     │
│  features/     news · calendar · scanner · global_map · alerts · reports ·         │
│                personal_reports                                                    │
│  ai/           agents · orchestrator · specialists · ecosystem runtime · monitoring · permissions · memory · providers │
│                briefing (daily briefing, portfolio analysis, journal insights)     │
│  main.py       lifespan (init_db, seed, background worker), CORS, /api/health, /ws │
└───────────────┬───────────────────────────────────────┬────────────────────────────┘
                │ SQLAlchemy 2                          │ HTTPS (server-side keyless or BYOK)
                 SQLite (default) / PostgreSQL 16          CoinGecko · free public sources · optional Finnhub/FMP/TwelveData
                                                   optional OpenAI/Anthropic/Alpaca
```

## 2. Backend

### 2.1 Request lifecycle

- `main.create_app()` registers routers, CORS, a `ProviderError → 503` handler
  and the `/ws` endpoint. Routers are mounted under `/api`.
- Authentication: `POST /api/auth/{register,login,demo}` returns a JWT. Every
  other route uses the `CurrentUser` dependency (`deps.py`), which validates the
  bearer token and loads the user. WebSocket auth uses `?token=` with the same
  decoder.
- `lifespan` initialises tables, seeds the demo workspace, closes stale
  “running” research rows left by a crash, and starts one background task.

### 2.2 Market data layer

`marketdata/catalog.py` defines 108 instruments across six asset classes plus
macro series, along with exchanges, sessions, commodity regions and trade
corridors. `MarketService` (`marketdata/service.py`) is the single entry point
for quotes, candles, indicators, asset detail, overview, search, correlation and
health.

For each capability the service resolves data in this order:

1. **Provider adapter** if a key is available (per-user BYOK from
   `ProviderContext`, else server setting): CoinGecko for crypto; Finnhub, FMP or
   Twelve Data for other classes when configured.
2. **Free keyless public sources** (`marketdata/public_sources.py`) when
   `FREE_DATA_SOURCES` is true and the instrument has a mapping: Yahoo Finance
   for indices, commodity futures and FX fallback / intraday; Frankfurter (ECB
   reference rates) for major FX pairs; US Treasury daily yield curve for US2Y,
   US10Y and US30Y; FRED for US and euro area macro series. Each source is tried
   in order; an intraday request that a daily source cannot serve (for example
   US yields on 1h) moves to the next source, then to demo. Results are labelled
   `is_demo=False`, `freshness="delayed"` with the source name and a note.
3. **Demo generator** (`marketdata/demo.py`) when no adapter applies or every
   adapter fails, and `ALLOW_DEMO_DATA` is true. Output is deterministic from
   the symbol, weekly/Daily/hourly bars skip weekends for non-crypto, and every
   row is labelled `is_demo=True`, `freshness="demo"` with a `fallback_reason`
   when a provider failed.
4. **Explicit error** (503) when demo data is disabled and no live source works.

Quotes are cached in-process for `QUOTE_CACHE_SECONDS` (40 s) and candles for
`CANDLE_CACHE_SECONDS` (900 s). Raw US Treasury and FRED downloads are cached
for 3600 s under `free:` cache keys. CoinGecko calls are spaced out and back off
on HTTP 429; failures fall back per the rules above. Each quote carries:
`source`, `source_label`, `is_demo`, `delayed`, `freshness`, `freshness_label`,
`as_of`, optional `fallback_reason` and `note`.

`GET /api/market/status` computes session and exchange open/closed state from
`analytics/market_time.py` (IANA time zones, weekend and 2026 holiday rules).

### 2.3 Indicators and analytics

`analytics/indicators.py` implements SMA, EMA, RSI, MACD, Bollinger Bands, ATR,
Stochastic, ADX, OBV, VWAP, volume profile, and pivot-based support/resistance
on the backend. `indicator_pack(candles)` returns both a latest-value map and
aligned series used by the Terminal chart. The frontend never computes
indicator values itself; AI agents receive the same deterministic pack.

Other modules:

- `portfolio.py` — average-cost accounting, realised/unrealised P&L, cash,
  allocation by asset/class/currency, valuation history from candles.
- `risk.py` — annualised volatility, historical 1-day 95% VaR, max drawdown
  from the equity curve, HHI concentration, correlation matrix, deterministic
  scenario shocks, position sizing, limits check.
- `strategies.py` — whitelisted rule schema
  (`{all|any: [{left, op, right}]}`, ops `> >= < <= cross_above cross_below`,
  indicators with parameter validation), `validate_definition`, five templates.
- `backtest.py` — bar-by-bar simulation with fees and slippage, stop/target and
  max-holding exits, no look-ahead (`cross_above`/`cross_below` compare the
  previous and current bar), equity curve, drawdown, trades, walk-forward folds.
- `paper.py` — long-only simulated accounts: market and limit orders, previews
  with estimated fill/fees/slippage, stops/targets, risk limits
  (`max_position_pct`, `max_order_value`), halt/resume, background processing of
  pending limits and protective exits.
- `brokers.py` — Alpaca REST adapter for account, orders, preview, submit and
  cancel; a catalogue listing IBKR, Kraken and Coinbase as not implemented.
  Connections are read-only until trading is explicitly enabled with a typed
  phrase; a kill switch blocks submissions; secrets are encrypted at rest.

### 2.4 Features

- `news.py` — Avel Demo Wire (24 synthetic items, labelled demo) with
  rule-based enrichment: sentiment, event extraction, impact hypothesis,
  duplicate grouping, coverage comparison and conflicting-source detection.
  Optional Finnhub company/general news when a key exists.
- `calendar.py` — deterministic demo calendar for coverage regions; optional
  FMP economic calendar.
- `scanner.py` — preset and custom filters evaluated on quotes and indicator
  packs; results include match reasons and metrics.
- `global_map.py` — exchanges with head-index quotes and session status,
  commodity regions, trade corridors and mapped calendar events.
- `alerts.py` — evaluates enabled alerts (`price_above/below`,
  `pct_change_above/below`, `rsi_above/below`, `volume_spike`), re-arms after
  firing, creates notifications and emits realtime events. Demo-sourced alerts
  are marked as simulated in the notification body.
- `reports.py` — daily/weekly market reports assembled from the overview, news
  and calendar; CSV and PDF (reportlab) export. `personal_reports.py` adds
  portfolio, risk and strategy reports.

### 2.5 AI engine

`ai/orchestrator.run_research(db, user, query, symbols, depth)`:

1. Extract symbols from the question/catalog; build an evidence context:
   overview, quotes, candles/depths, indicator packs, rule-based news, calendar,
   crypto global stats, portfolio/risk context.
2. Select specialists by keyword and symbol-class intent (at least the market
   and technical analysts): `market_analyst`, `technical_analyst`,
   `fundamental_analyst`, `news_analyst`, `macro_analyst`, `crypto_analyst`,
   `risk_analyst`, `strategy_analyst`.
3. Run selected agents sequentially (deterministic, pure functions over the
   context) and emit realtime events: `run_started`, `plan_ready`,
   `data_ingest`, `agent_started`, `agent_finding`, `agent_completed`,
   `contradiction`, `synthesis_started`.
4. Synthesise: rule-based narrative, evidence-weighted confidence (level, score,
   factors), bull/bear/neutral scenario hypotheses, key risks, contradictions,
   citations with demo flags, limitations and disclaimer. If an LLM key is
   configured and usable, the narrative sections are rewritten by the model
   from the structured findings; any failure falls back to rule-based synthesis.
   Indicators and prices are never generated by the LLM.
5. Persist `ResearchReport`, emit `orchestrator_synthesis` and `run_completed`
   (or `run_failed`).

Each agent output separates `facts` (with source/as_of/demo flag),
`calculations` (with method), `interpretations`, `hypotheses`, `risks` and
`limitations`.

### 2.5.1 Autonomous agent ecosystem (`/api/agents`)

- **Roster (12 agents):** Chief Intelligence Agent (orchestrator) plus Market
  Intelligence, Technical Analysis, Fundamental Analysis, Macro Intelligence,
  News Intelligence, Crypto Intelligence, Strategy Development, Backtesting,
  Risk Management, Portfolio Intelligence and Trading Execution.
- **Persistent runtime** (`ai/ecosystem.py`): tables `AgentRun`, `AgentTask`,
  `AgentEventLog`, `AgentMemory`, `AgentMonitor`. A run stores its plan (tasks
  with `depends_on` and `parallel_group`), attempts, timeouts, usage, result,
  report/strategy/backtest links. The scheduler executes ready tasks in parallel
  (asyncio), retries transient failures up to the policy, times out stuck work,
  keeps completed outputs when a failed task is restarted, detects conflicts
  between agent stances/claims, asks for extra analysis and can revise the plan
  once (e.g. add `strategy_revision` + `backtest_r2` after weak gates).
  Pause, resume, cancel and retry operate on persisted state.
- **Budgets & routing:** per-user run budget (seconds, tasks, parallelism, LLM
  calls, retries, timeout) and per-agent config (enabled, retries, timeout,
  verbosity, `model_route` = auto/deterministic/provider, max tokens). Model
  routing controls whether an agent may call a configured LLM; calculation
  agents stay deterministic. Provider outage falls back to rule-based output.
- **Events:** every state change is written to `AgentEventLog` and emitted on
  the realtime hub as `kind: "agent"` (run_created, plan_ready, run_started,
  data_ingest, task_started, task_completed, task_failed, task_retry,
  agent_message, conflict_detected, conflict_resolved, plan_updated,
  synthesis_started, orchestrator_synthesis, run_completed, run_failed,
  run_paused, run_resumed, run_cancelled, monitor_checked, monitor_triggered).
  Legacy `kind: "ai"` events are still emitted for the older views.
- **Strategy Lab pipeline** (`POST /api/agents/strategy-lab/develop`):
  opportunity → hypothesis → entry/exit rules → stops and sizing → backtest
  with fees and slippage → in-sample / out-of-sample / walk-forward →
  benchmark → risk challenge and agent conflict checks → overfitting score and
  quality gates → optional one revision round → saved Strategy and report.
  A candidate is always `validation_status: not_validated`; nothing in the
  pipeline can label it profitable or validated. The research detail endpoint
  reattaches equity and trades from the persisted `BacktestRun`.
- **Permissions** (`ai/permissions.py`): research, portfolio_monitor,
  strategy_development and backtesting default on; paper_trading,
  prepare_live_orders and live_execution default off. Live execution needs the
  exact typed phrase (`AUTHORIZE AUTONOMOUS LIVE`) with explicit limits. The
  emergency stop blocks live work at once, revokes authorization and writes an
  audit record. The execution agent prepares draft orders only (`submitted: 0`);
  broker routing stays behind the guarded broker console. Agents cannot change
  their own permissions.
- **Autonomous monitors** (`ai/monitoring.py`): eight kinds (watchlist_move,
  price, volatility, technical, news, event, portfolio_risk,
  strategy_condition), validated scope/config, frequency 60–86400 s, cooldown,
  daily cap, optional notification. Due monitors run in the background worker;
  each evaluation uses real service data, persists a `monitor` run + task,
  emits events, writes memory and triggers an in-app notification on a hit.
- **Inspector** (`GET /api/agents/{agent_id}`): identity, effective config,
  stats, recent tasks with structured summary, memory entries. Task outputs
  expose facts/calculations/interpretations/risks/limitations only — no private
  chain-of-thought. Memory (`ai/memory.py`) marks rows `verified` only for
  source-stamped observations from non-demo data; AI interpretations stay
  unverified.

### 2.6 Realtime: WebSocket with HTTP polling fallback

`ws.py` keeps a per-user set of WebSockets and a bounded per-user ring buffer
(400 events) with a global sequence counter. `emit(user_id, kind, event,
payload)` assigns the next `seq`, appends it to the log and pushes it to the
user's open sockets. Events never cross users.

`GET /api/events/poll?since=<seq>` returns that user's events with a higher
sequence number plus `last_seq`; calling it without `since` is a cursor
handshake that returns the current sequence without replaying history.

The frontend `RealtimeProvider` connects `wss://…/ws?token=…`. If the socket
fails or closes, it immediately starts polling `/api/events/poll` every 1.5 s
(tracking the sequence across both transports) and keeps retrying the socket
with backoff. When the socket opens again, polling stops. The same event
envelopes feed the AI Brain, research progress and the notification centre, so
the visual brain is still driven only by real backend events on networks that
block WebSockets (some corporate proxies and preview gateways).

### 2.7 Background worker

Every `BACKGROUND_WORKER_SECONDS` (default 25 s) the worker:

1. evaluates alerts and emits `alerts.triggered` + notification events, and
   sends a Web Push to each enabled device of the alert owner;
2. processes paper accounts (limit fills, stop/target exits) and notifies,
   including a Web Push for each paper-order event;
3. evaluates followed playlists for moves ≥ 3% (one notification per symbol
   per day) and notifies.

Quiet hours in user preferences suppress notification pushes and Web Push
(critical severity excepted). Notification rows are always stored.

### 2.7.1 Web Push (`features/push.py`, `routers/push.py`)

Browser subscriptions are saved through `POST /api/push/subscribe` (the
installed app calls it after the user turns on **Phone notifications (Web
Push)** in Settings → Notifications, or on app load when the server has no
record for the browser's existing subscription) and stored in
`push_subscriptions` per user and device. VAPID keys come from
`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` when set; otherwise a P-256 pair is
generated on first use and kept in `app_settings`. If the server key changes,
the Settings switch replaces the browser subscription. Delivery uses
`pywebpush` with the base64url DER private key, a JSON payload `{title, body,
url, tag, kind, severity}` and a 1-hour TTL by default; the worker applies
quiet hours with the user's `timezone` before it calls delivery. The service worker
(`frontend/public/sw.js`) shows the notification and opens `url` on tap. A push
service response of HTTP 404 or 410 deletes the subscription; other failures
increment `failure_count`, and 8 in a row switch the device off. The server's
worker sends while no app tab is open; if the server is stopped, no push is
sent until it runs again.

### 2.8 Data model (SQLAlchemy 2)

`User`, `Watchlist(+Item)`, `Playlist(+Item)`, `Portfolio`, `Transaction`,
`Note`, `Alert`, `Notification`, `JournalEntry`, `Strategy(+Version)`,
`BacktestRun`, `PaperAccount(+Position, +Order)`, `ResearchReport`,
`GeneratedReport`, `ProviderCredential`, `PushSubscription`, `AppSetting`,
`BrokerConnection` (now also
`day_start_equity` / `day_start_date` for daily-loss limits), `WalletAccount`
(tracked public addresses, unique per user + chain + address), `LiveOrder`
(local live-broker order log with idempotent client order IDs), `AIUsage`,
`AuditLog`. JSON columns hold structured payloads (preferences, strategy
definitions, report bodies, backtest results, usage counters). Tables are
created on startup (`init_db`); Alembic migrations are a recommended next step.

### 2.9 Configuration and security

- Settings via `pydantic-settings` (`config.py`), `.env` or environment.
- `security.py`: PBKDF2-HMAC password hashing, JWT HS256 (7-day expiry),
  Fernet encryption whose key is derived from `SECRET_KEY` for provider and
  broker secrets.
- Provider context (`provider_context.py`) merges per-user decrypted keys with
  server keys and respects server-wide/provider-level disable switches.
- **Secret-key gate:** `ACCESS_KEY` (set in `backend/.env` or the
  environment; empty disables) guards the login page. `GET /api/access/status` and
  `POST /api/access/verify` live in `routers/auth.py`; a correct key sets an
  HttpOnly, SameSite=Lax `avel_gate` cookie (30 days) whose value is an
  HMAC-SHA256 of the access key with `SECRET_KEY`. `require_access` is a
  dependency on `/api/auth/login`, `/api/auth/register` and `/api/auth/demo`,
  so those endpoints return 403 until the gate is unlocked. The login page
  (`app/login/page.tsx`) shows the secret-key step before the sign-in form on
  any browser without a valid cookie. `tests/conftest.py` sets `ACCESS_KEY=""`
  so the existing API tests can sign in directly.
- Auth endpoints have an in-process rate limit; sensitive actions write
  `AuditLog` rows (key saves/deletes/tests, broker connects/permissions/orders).

## 3. Frontend

### 3.1 App shell and routing

- `src/app/layout.tsx` loads fonts (Unbounded, Manrope, Space Mono) and places
  their CSS variables on `<html>` so theme tokens such as
  `--font-display` resolve in every mode; wraps the app in `AuthProvider` +
  `ToastProvider` and applies the saved visual mode before first paint (a tiny
  inline bootstrap script).
- `src/app/(app)/layout.tsx` renders `AppShell`, which gates on auth, mounts
  `RealtimeProvider`, the fixed top navigation (`TopNav.tsx`: six mega-menu
  categories, mode switch, realtime status, search, focus, notification and
  account menus, mobile accordion drawer), command palette, notification
  drawer, Focus Player, quick-note modal, `RecentTracker` and the routed page.
  `Topbar.tsx` and `Sidebar.tsx` are kept only as unused legacy components.
- `src/app/login/page.tsx` is the public auth page (sign in, create account,
  demo workspace).

### 3.2 Design system

**Atelier ("The Meridian Tide")** is the design language. `globals.css`
defines one token set with three `[data-mode]` levels: `--canvas`,
`--surface`, `--surface-2`, `--ink`, `--muted`, `--line`, `--accent`,
`--accent-2`, `--on-accent`, `--up`, `--down`, `--warn`, `--info`, plus glass
tint/rim/shadow tokens (`--glass-*`, `--blur-clear` 12px, `--blur-regular`
20px), radii, motion and type-scale variables (`--text-display`,
`--text-lead`, `--text-body`). **Research** (light, "Morning Chalk") uses
canvas `242 237 227`, ink `22 35 45`, muted `81 96 107`, Iris accent
`52 80 214`; **Trading** and **AI** (dark, "Night Tide") share canvas
`5 11 20`, ink `236 243 246`, muted `159 180 194`, Iris accent `140 158 255`.
Tailwind maps the tokens to semantic names (`bg-surface`, `text-ink`,
`border-line`, `text-up`, …) so every page works in all three modes. Two type
families only: **Fraunces** for display (registered as `--font-unbounded` so
the existing `font-display` Tailwind alias keeps working) and **Manrope** for
interface and numbers; body text is 16px/1.6. `app/atelier.css`, imported
after `globals.css`, implements the painted art layer (`.art-scene`), three
glass levels (`.lg-surface[data-glass=clear|regular|solid]`, plus legacy
`.glass`/`.glass-strong`/`.glass-subtle`), the floating pill navigation and
mobile dock, the Solid `.card`, buttons/inputs/chips, studio controls, an
editorial sweep (`.ed-masthead` becomes a theme-aware Regular glass panel) and
the **type floor** — unlayered escaped Tailwind selectors that raise legacy
`text-[9px]`…`text-[13.5px]` utilities to 12/13/14px while new surfaces use
the fluid tokens. Controls are pills with 44px targets on touch, display type
is Fraunces, interface Manrope with tabular numerals, and the UI keeps
`.metric-xl`, `.page-enter` and `.scroll-progress` (motion guarded). Shared
components (`components/ui.tsx`, `components/charts.tsx`) provide page headers,
cards, badges (including `DataBadge`), modal, tabs, segmented controls,
toggles, empty/error/loading states, sparkline, interactive SVG line chart,
donut and correlation colours.

`components/editorial.tsx` adds the editorial portal layer used by Markets,
Research, AI Brain, Overview, News, Calendar and the Lounge header: `Masthead`
(dark cinematic band with real sparkline backdrop), `MastButton`, `TickerStrip`,
`CategoryTabs`, `SectionHead`, `SectionLink`, `EditorialCard`, `AreaSpark` and
`Delta`. Its base CSS lives in `globals.css` (`.ed-masthead`, `.ed-title`,
`.ed-section`, `.ed-headline`, `.ed-table`, `.ed-tab`, `.ticker-rail`,
`.mega-panel`, `.drawer-panel`, `.app-nav`, `.cosmic-stage`); `atelier.css`
overrides the masthead, tabs, table, ticker and nav rules and retints
masthead children (`MastButton` now uses theme tokens) so they stay readable
on the light glass panel. `components/shell/TopNav.tsx` renders the pill
groups and the `< 1024px` bottom dock; `components/art/ArtScene.tsx` serves
the painted environment with `<picture>`; `components/art/RefractionDefs.tsx`
provides the optional Chromium-only SVG displacement filter.

### 3.2.1 World Monitor, Screen Intelligence and Connections

- **World Monitor** (`app/(app)/world/page.tsx`, `components/world/`): the page
  polls `GET /api/world/overview` every 60 s and lazy-loads `WorldGlobe`
  (`next/dynamic`, `ssr: false`). The globe uses Three.js 0.188 with
  `@react-three/fiber` 9 and `@react-three/drei` 10.
- **Realistic Earth module** (`components/earth/`, shared by the World Monitor,
  the Globe and Capital Flow visualizations, Mini Globe and Overview embeds):
  NASA Blue Marble (day), Black Marble (night lights), topology (relief
  normals), water mask and cloud textures in `frontend/public/textures/earth/`
  (public-domain NASA imagery, taken from the three-globe examples).
  `EarthBody.tsx` loads them once (cached), draws a custom-shader sphere with
  relief shading, ocean specular and ripples, city lights on the night side,
  a UTC day/night terminator (`sunVector`), drifting clouds with cloud shadow,
  a 2048×1024 canvas overlay that colours countries by the active indicator
  (`world-atlas` polygons), a Fresnel inner atmosphere and a soft outer halo.
  Borders from `world-atlas` remain 3D line segments. Markers are coloured and
  sized by the selected metric; momentum and trade-corridor arcs are curved
  tubes with a custom flow shader and soft particles weighted by
  `flow.strength`. If textures cannot load, a physical sphere is shown.
- **Shared 3D engine** (`components/viz/engine/`): the `Backdrop` shader in
  `PostFX.tsx` and the default stage CSS (`lib/viz/presets.ts`) use the obsidian
  orbital look: near-black base, faint horizon line and low haze instead of a
  saturated blue dome. `VizCanvas` adds a local
  image-based lighting environment (`SceneEnvironment.tsx`, drei `Environment`
  with lightformers per lighting preset, no network) so PBR materials in every
  scene get reflections; `particles.ts` holds the shared flow-tube and round
  particle shaders and the twinkling starfield material. Network and
  Correlation scenes use curved flow tubes and soft particles. The Network
  scene mounts its focus asset on a `CommandDeck` with a machined plinth and
  gimbal collar; AI Universe links and stations react only to persisted runs
  and realtime agent events. Compact scenes
  share `mini/kit.tsx` (calibrated tick rings, a satin obsidian floor, soft
  dust, pulse particles on real data curves, canvas-texture pill labels) and
  `engine/ResponsiveCamera.tsx` pulls the camera back on portrait canvases so
  the whole instrument stays in frame. The compact scenes are purpose-built
  instruments: Correlation Web (glass-collared beads, flow links, pulses only
  on the selected asset's links), Allocation Armillary (arc rings whose length
  and thickness are class weights around a spindle core), Sector Ring
  (glass-sleeved columns on steel plinths), Agent Pulse (event-driven
  crystals and links identical in rules to AI Universe) and Terrain Strip (a
  relief surface on a machined slab with a traced selected path).
  `components/ai/BrainCanvas.tsx` is a React Three Fiber scene with the same
  event-driven rules as AI Universe: `ref.onEvent(evt)` lights a specialist,
  sends a packet along its curve, opens a shock ring or draws a contradiction
  arc; it never fakes progress.
  The intelligence scenes share `engine/ReactorTower.tsx` (a two-tier plinth
  with heat-sink fins, containment pylons, a glass reaction chamber, three
  gyroscopic rings and a volumetric emitter shaft) and
  `engine/CommandDeck.tsx` (a chrome-and-obsidian deck painted from procedural
  PBR textures in `engine/textures.ts`). The Orbita art direction lives in
  `engine/SceneEnvironment.tsx` (obsidian environment with blue fill, violet
  ring, lime top, hot-pink kick and blue ring lightformers),
  `engine/Lighting.tsx` (cinematic / night rigs with blue fill and pink rim) and
  `engine/PostFX.tsx`: a WebGL backdrop dome with a blue horizon band, accent
  pool and a crisp baked star lattice, plus controlled bloom, optional shallow
  depth of field, soft vignette, fine film grain and ACES tone mapping. The
  Earth shader (`earthShaders.ts`) adds the Orbita colour grade — electric-blue
  oceans, saturated warm/green land, stronger night blues, a stronger terminator
  and a blue rim with a warm outer halo. World Monitor places a flag-chip tape of
  the top movers over the globe stage. Brain adds a mirror-abyss disc, two
  orbital halo rings, eight dark glass data monoliths with activity-driven light
  strips, and an overhead halo gantry carried by four posts; AI Universe and
  Agent Pulse seat each specialist on a hex landing pad. Rendering pauses
  when the tab is hidden or the canvas is off screen, DPR is capped and reduced
  motion draws static arcs without idle spin.
  A WebGL check falls back to the country and table views. Backend:
  `routers/world.py` builds the snapshot from the market-data service, catalog
  macro series, clearly-labelled simulated demo references and the calendar.
  Momentum flows are computed proxies from 1-week index return gaps; trade
  corridors are reference links weighted by linked benchmark moves. Neither is
  presented as measured capital-flow data.
- **Screen Intelligence** (`lib/screen.tsx`,
  `components/shell/ScreenAssistant.tsx`): `ScreenContextProvider` wraps the
  shell and merges patches published with `useScreenReporter(owner, patch)`.
  The terminal publishes symbol, timeframe, active indicators and chart type;
  the World Monitor publishes country, compare list, metric and visualization;
  other pages fall back to a path-based page label. The floating assistant sends
  `{query, context}` to `POST /api/ai/assistant`, which appends a structured
  context block to the question, resolves symbols against the catalog, runs the
  existing orchestrator and returns the saved report plus `context_used`.
  World Monitor buttons open the assistant through a window
  `avel:assistant` CustomEvent (`{prompt, auto}`). Pages can also read the
  context through `useScreenContext()`.
- **Connections Center** (`app/(app)/connections/page.tsx`,
  `components/connections/`, `lib/phantom.ts`, `lib/walletTx.ts`,
  `lib/evmWallet.ts`): `PhantomWallet` talks only to the injected Phantom
  provider (`window.phantom.solana`) and public Solana mainnet JSON-RPC. It
  reads balances, SPL token accounts and recent signatures, and its Send SOL
  panel builds a real legacy transaction with `@solana/web3.js`, shows network,
  destination, amount, blockhash and fee (from `getFeeForMessage` when
  available), then asks Phantom to `signAndSendTransaction` and polls
  confirmation. `EvmWallet` uses an injected EIP-1193 provider
  (MetaMask/Brave/Rabby) for balances, tracked ERC-20 reads, chain switching and
  native/ERC-20 sends via `eth_sendTransaction` with a gas estimate and receipt
  polling. `TrackedWallets` manages read-only public addresses through
  `/api/wallets` and shows the server-priced snapshot. No component accepts or
  stores a private key or seed phrase. The broker list renders the real
  `GET /api/brokers` rows (Alpaca, Kraken, Coinbase adapters; IBKR and Revolut
  not implemented). Revolut is described honestly as having no public personal
  trading API, with manual-tracking alternatives instead of a fake connection.
- **Live broker console** (`app/(app)/live/page.tsx`, backend
  `routers/brokers.py`, `analytics/brokers.py`): one generic UI over
  `/api/brokers/{broker}/…` for connect, permissions (typed phrase), kill switch,
  account/positions/orders, preview with checks, submit with confirmation and
  idempotent client order ID, replace (Alpaca), cancel, cancel-all, local order
  log and trading-limits editor. Adapters: Alpaca (paper + live, REST v2),
  Kraken (live only, HMAC-SHA512 signed REST), Coinbase Advanced Trade (live
  only, ES256 CDP JWT on the traded /api/v3/brokerage path). Order statuses are
  normalized; fees are shown as indicative only. Daily-loss limits use the
  broker day-start equity stored on the connection.
- **Unified portfolio** (`components/portfolio/UnifiedPortfolio.tsx`,
  `analytics/unified_portfolio.py`): aggregates manual portfolios (existing
  detail computation), broker accounts + positions and tracked wallet snapshots.
  Each source keeps its own status, environment, sync time and errors; values
  are nominal USD without FX conversion and verified vs manual totals are
  reported separately.
- **Unified trade layer** (`analytics/trade_hub.py`, `routers/trade.py`,
  `app/(app)/trade/`, `components/trade/`, `lib/trade.ts`): provider-agnostic
  capability matrix. Each catalog instrument gets a market group, a demo flag
  (equity, crypto, index, forex, commodity, bond; macro is research-only), a
  broker list (Alpaca for US-listed NYSE/NASDAQ equities; Kraken and Coinbase
  for crypto) and unavailable flags for ETFs, futures and options. Endpoints:
  `GET /api/trade/assets`, `GET /api/trade/sources`, `GET /api/trade/funding`,
  `POST /api/trade/preview` and `POST /api/trade/orders`,
  `GET /api/trade/history`, `GET /api/trade/history/{kind}/{id}` and
  `POST /api/trade/history/{kind}/{id}/cancel`. Demo orders use the paper engine
  with `PaperOrder.client_order_id` for idempotent replay and a 12 s duplicate
  guard; broker orders call the existing `broker_api.submit_broker_order`
  (permissions, limits, confirmation, provider status). The preview returns
  server-side quantity, fees, total, funds check, safety checks and the
  provider account snapshot. History merges demo orders, broker orders and
  manual portfolio ledger rows, each with its real status. `TradeTicket`
  implements the form → review → result flow with amount presets, Sell all,
  advanced order options and an AI draft step; `prepare_trade` in
  `routers/ai_actions.py` only returns a draft and needs `prepare_orders`.
- **Market read and chart-line review** (`analytics/trade_signals.py`,
  `components/trade/MarketRead.tsx`, `components/trade/ChartLineReview.tsx`):
  `GET /api/trade/assets/{symbol}/read?tf=1D|1h|4h|1W` fetches 260 candles and
  returns `market_read` (weighted votes from price vs SMA 20/50/200, EMA 20/50,
  50-period slope, DI direction and MACD histogram; a strong ADX with matching
  DI and price on the same side of SMA 50 resolves a mixed stack into a trend;
  bias, cautions and ATR/pivot reference levels) and `strategy_signals` (six
  deterministic rules: trend following, MA stack, 20-bar breakout, pullback,
  mean reversion, MACD momentum, each with stance and reference levels).
  `POST /api/trade/chart-review` takes the user's drawings (`hline`,
  `trendline`, `fib`; at most 24) and returns one plain-language read per line:
  position vs the last price, distance, role, trend interaction, the close that
  would break or confirm it, and the Fibonacci levels. In Advanced mode the
  asset page persists drawings per symbol + timeframe in `localStorage`
  (`avel.trade.drawings.v1.*`), feeds them to `PriceChart`, and passes a text
  summary to `AskAi` as `linesNote` so the research engine sees the lines too.
  Nothing is predicted; outputs carry the not-investment-advice disclaimer.
- **Trade → journal link** (`components/trade/SaveToJournal.tsx`,
  `lib/trade.ts`): the result screen and the Activity detail dialog post a draft
  `/api/journal` entry built from the server record (facts, reference,
  idempotency key, `Entry/Exit` price, review prompts). The lookup key is
  `chart_ref = trade:{kind}:{id}`, which prevents duplicates on a second save.
- **Personalisation and AI permissions** (`lib/auth.tsx`,
  `app/layout.tsx`, `app/(app)/settings/page.tsx`, `routers/ai_actions.py`,
  `ai/user_context.py`): accent/density/animation/default-market preferences are
  applied through CSS variables and classes before first paint. AI action
  permissions are stored in `preferences.ai_permissions`; the context snapshot
  is injected into the orchestrator only when `read_context` is enabled, and
  `submit_live_orders` is always false on the server.

The CSS `reduce-motion` class (preference) and `prefers-reduced-motion` disable
transitions; the AI Brain renders a static constellation and the Focus Player
stops when reduced motion is on.

### 3.3 State and data access

- `lib/api.ts` — typed `api<T>()` wrapper with bearer token, timeout, abort,
  JSON error extraction, 401 event dispatch, `downloadFile()` for protected
  exports, `wsUrl()`.
- `lib/auth.tsx` — session bootstrap from `/api/auth/me`, login/register/demo,
  preference updates persisted via `PUT /api/users/me/preferences` with
  optimistic merge, mode/reduced-motion application.
- `lib/hooks.ts` — `useApi` (cancel + optional polling + refetch), `useQuotes`
  (batch quotes with 45 s polling), `useNow`.
- `lib/realtime.tsx` — WebSocket + polling fallback, subscription API.
- `lib/types.ts` — shared response/domain types mirroring the API.
- `lib/ambient.ts` — Web Audio procedural soundscapes for the Focus Player.
- `lib/format.ts` — number, price, percent, compact, volume, date and relative
  time formatting.

### 3.4 Terminal and AI Brain

- `components/terminal/PriceChart.tsx` wraps lightweight-charts 4.2: candles or
  area, volume histogram, EMA/SMA/Bollinger/VWAP line overlays, S/R price lines,
  synchronized RSI and MACD panes, and a transparent canvas overlay for user
  drawings. Drawings are anchored to `(time, price)` and stored per
  `symbol:timeframe` in `prefs.terminal.drawings`. Colors are read from CSS
  variables on creation and the chart is rebuilt when the mode changes.
- `components/agents/CommandCenterCanvas.tsx` is the R3F command center used
  by `/intelligence`: a Chief Intelligence Citadel (tiered dais, twelve
  buttress fins, six hexagonal pylons, `ReactorTower` core scaled into the
  citadel, crown ring, spire, beacon, gyroscopic halos) and eleven distinct
  specialist station models on two orbital rings. Each station has an octagonal
  plinth with accent trim, collision-free screen-projected label, status beacon
  and selection halo; machined conduits link every station to the dais. Station
  states derive from persisted `run.tasks`; packets, ripples, conduit flow and
  conflict arcs fire from real `kind: "agent"` events (deduplicated per run).
  A camera director frames overview, orchestrator and selected-station views
  and settles on distance so slow GPUs still reach the exact framing.
- `components/agents/useAgentRuntime.ts` owns REST + WebSocket state for the
  roster, permissions, runs, active run (1 s fallback polling while active),
  inspector, run controls, task restart/assign, config, permissions and
  monitors. `InspectorPanel`, `PermissionsPanel`, `MonitorsPanel` and
  `MissionTimeline` render the right rail and timeline; `/strategy-lab` reuses
  `MissionTimeline` for the process view.
- `components/viz/ai-universe/Page.tsx` is the library's AI view. It now
  renders `CommandCenterCanvas` with `useAgentRuntime` (persisted runs + realtime
  `kind: "agent"` events), a 12-agent roster, coordinator summary, selected
  agent record (`/api/agents/inspector`) and mission history. It is read-only
  and links to `/intelligence` for control. The legacy `BrainCanvas`,
  `ai-universe/Scene` and `useAiRun` modules remain in the repository but are
  no longer imported by the page.

### 3.4.1 Lounge panels, focus workspace and recent history

- `components/lounge/LoungePanels.tsx` — `MarketHeatmapPanel` (POST
  `/api/market/scan`, client-side filters, right-click menu), `RecentlyViewedPanel`
  (`prefs.recent`) and `RecommendedPanel` (`GET /api/ai/recommendations` with
  visible reasons). Wired into the Lounge widgets (`app/(app)/page.tsx`), which
  merge new widgets into saved layouts by id.
- `lib/recent.tsx` — `RecentTracker` watches the route, debounces, maps the
  location to a readable entry and saves the newest 14 items to `prefs.recent`.
- `components/shell/AppShell.tsx`, `Topbar.tsx`, `FocusBar.tsx` — focus workspace
  (`Ctrl/⌘+Shift+F`, `Esc` to exit, persisted in `localStorage` `avel.focus`)
  hides navigation and chrome and shows a floating glass bar with the user's
  clock and favourite quotes. `components/shell/ContextMenu.tsx` is a reusable
  glass context menu.
- `globals.css` — `.glass`, `.glass-strong`, `rise-in`/`.stagger`, `hover-lift`,
  `press`; reduced-motion rules neutralise them.
- Backend: `routers/discovery.py` (`GET /api/ai/recommendations`, rule-based and
  explainable), `briefing.py` honours `preferences.briefing` source flags, scan
  rows carry `sector/country/region/unit/class_label`, and journal entries store
  up to three validated image attachments (`JournalEntry.attachments`, added to
  existing databases by the lightweight migration in `database.py`).

### 3.4.2 Visualization engine, library and workspaces

- `lib/viz/types.ts` holds the engine contracts, API response shapes and
  command-center types; `lib/viz/presets.ts` defines 4 palettes, 4 lightings,
  4 materials, 3 backgrounds and 6 appearance presets; `lib/viz/prefs.tsx`
  (`VizSettingsProvider`) stores settings and favourites in `localStorage` and
  syncs them to `preferences.viz_settings` / `preferences.viz_favorites` (650 ms
  debounce).
- `lib/viz/catalog.tsx` is the single registry: 14 views (8 flagship, 6
  compact), categories, the honest roadmap, lazy component loaders and
  `VizHost` (loading skeleton, error retry, compact flag).
- `components/viz/engine/`: `VizSurface` (stage, header, status chip, Ask AI
  menu, favourite, customise drawer, reset, fullscreen through a portal so it
  always covers the viewport, WebGL fallback, error boundary, visibility-aware
  `active`, narrow-container handling for compact panels), `VizCanvas` (quality
  DPR/AA, shared OrbitControls, lighting and reset signal, frameloop pauses
  when inactive), `VizCustomize` (simple presets plus advanced camera, material,
  lighting, colour, quality, motion, particle and label controls, and a Data
  section describing per-view controls) and `Lighting`.
- Scenes live in their own folders (`globe`, `capital-flow`, `network`,
  `correlation`, `sector-rotation`, `terrain`, `ai-universe`,
  `portfolio-universe`, `mini`), each split into Page (data, controls, AI
  context) and Scene/layout/model modules (pure geometry and 3D rendering).
  `components/viz/embed/VizEmbed.tsx` places compact views on existing pages
  (Portfolio, Overview); workspace panels reuse `VizHost`.
- Data: `routers/visualizations.py` (`/api/viz/correlation`, `/network`,
  `/sectors`, `/terrain`) computes everything from the platform data layer and
  returns `data_status`. AI Universe listens to real WebSocket events from
  research runs (idle = standby, no simulated activity).
- `components/workspace/`: `WorkspaceBuilder` (state, persistence, toolbar,
  templates, AI builder, palette), `WorkspaceCanvas` (1240 px scaled free-form
  canvas with pointer drag/resize, 8 px snapping, alignment guides, stack
  layout below 720 px), `PanelView`, `PanelSettings`, `PaletteDrawer`,
  `TemplatesModal`, `AiBuilderModal`, `widgets.tsx` (watchlist, chart, quote,
  news, AI brief, portfolio, risk, sessions, scratchpad, 3D visualization) and
  `ui.tsx`. Backend: `routers/command_center.py` stores workspaces in
  `user.preferences["command_center"]`; the builder is deterministic keyword
  matching, labelled as rule-based in the UI.
- `lib/screen.tsx` gained `layers`, `filters`, `widgets`, `data_source` for
  Screen Intelligence context chips; `components/motion.tsx` adds
  `AnimatedNumber`, `Reveal` and `Pressable`.

### 3.5 Focus Player

`lib/ambient.ts` synthesises rain, ocean, café, nature and focus soundscapes
locally (noise buffers, filters, slow LFOs, occasional chirps/clinks) and ramps
the master gain smoothly. The player sits bottom-left, minimises to a pill and
persists sound/volume in preferences. Spotify is explicitly shown as not
connected / not enabled.

### 3.6 Liquid Glass environment system

- **Files:** `lib/environment.ts` (types, 7 glass materials, 10 environment
  presets, the two painted `ARTWORKS`, palette, animated, scene, gradient and
  solid option tables, normalisers, `glassCssVars` and `applyEnvironmentDom`),
  `lib/environmentEngine.ts` (`LiquidGlassEngine`, one WebGL2 context),
  `lib/environmentPanes.ts` (`PaneTracker`), `lib/environmentProvider.tsx`
  (`EnvironmentProvider` and `useEnvironment`),
  `components/environment/EnvironmentStudio.tsx`,
  `app/(app)/appearance/page.tsx`, `components/art/ArtScene.tsx` (painted
  `<picture>` layer), `components/art/RefractionDefs.tsx` (SVG displacement
  filter) and `public/art/*` (AVIF/WebP exports, see `public/art/README.md`).
  `AppShell` mounts the provider inside `AuthProvider` and renders
  `RefractionDefs`; `layout.tsx` imports Fraunces + Manrope, preloads
  `/art/tide-night-1280.avif` and uses theme-matched `themeColor`.
- **Painted scenes (default):** `background.type = "art"` with
  `background.art.artwork = "tide_night" | "tide_light"`. No WebGL context is
  created; `ArtScene` renders a fixed `<picture>` (portrait mobile crop below
  768px, 800/1280/1920 wide desktop sources, AVIF first with WebP fallback)
  plus a veil: horizontal in landscape, vertical on mobile so the top hero text
  sits in a calm quiet zone. `engineMode` becomes `"art"` and
  `html[data-lg-engine="art"]` hides the WebGL canvas. Presets `tide_night`
  (dark) and `tide_light` (light) are the defaults and use the single Iris
  accent; selecting one in the studio, or switching artwork, follows the
  painting's theme (Tide Light → Research, Tide Night → Trading) and resets
  the glass/appearance to that preset. The studio's Painted scene panel shows
  both artworks with live previews; background adjustments are hidden for art.
- **Rendering pipeline (WebGL2 for non-art backgrounds; no Three.js, WebGPU
  or ray tracing):** one fixed canvas (`.lg-stage`, `z-index: -2`) sits below
  the DOM and is only active for solid, gradient, wallpaper, animated and
  scene backgrounds. Every frame
  renders the background into an FBO with a fragment shader selected by
  background type: solid, linear or radial gradient, image (texture upload,
  9-tap blur, overlay, position and scale), or one of five animated shaders
  (Aurora, Flow, Mesh, Tide, Stardust) and five scene shaders (Glass Orbs,
  Obsidian Pool, Orbital Rings, Strata, Nebula). A finishing pass applies
  brightness, contrast, saturation, global blur, vignette and grain
  (`.lg-bg-css-vignette` is only the fallback counterpart). Background changes
  crossfade over 700 ms by mixing the previous and current target textures. A
  mip chain is generated on the composite; **pane pass:** `PaneTracker` marks
  `.card` elements outside dialogs and clipped containers with `.lg-pane` and
  measures their document-space rectangles and radii (at most 72 panes per
  frame). A second fragment shader draws each pane as a rounded-rectangle SDF:
  lens-like refraction from the SDF gradient (strongest at the rim), analytic
  blur from the mip chain (`textureLod`), tint that thickens at the edges, top
  rim light, diagonal specular band and a pointer-following highlight, plus
  optional time-based liquid wobble. Panes are painted under transparent
  `.card.lg-pane` elements, so DOM text is never distorted.
- **CSS material layer:** the provider derives `--lg-tint`, `--lg-tint-a`,
  `--lg-blur`, `--lg-reflection`, `--lg-edge`, `--lg-thickness`, `--lg-anim`,
  `--lg-sat`, `--lg-shadow`, `--lg-surface`, `--lg-border-a` and the pointer
  position `--lg-mx/--lg-my` from the same glass model and writes them to
  `<html>`. The Atelier glass levels in `atelier.css` use theme tokens:
  **Clear** (`.lg-surface[data-glass="clear"]`, `.glass`, `.glass-subtle`:
  12px blur, thin tint — nav pills, chips, inputs, badges), **Regular**
  (`.lg-surface[data-glass="regular"]`, `.glass-strong`, `.ed-masthead`:
  20px blur, denser tint — the home ticker strip, research desks strip,
  mastheads, mega menus, studio preview card) and **Solid** (default `.card`:
  85–95% opaque surface with hairline border, no backdrop blur). Clear and
  Regular draw a gradient rim with a double `background-clip` and an inner
  specular highlight; `@supports not (backdrop-filter)` raises opacity,
  `prefers-reduced-transparency` drops blur, and `prefers-contrast: more`
  strengthens borders. Cards that are tracked as panes while WebGL runs keep
  the shader layer. The grouped `.glass` rule intentionally sets no
  `position`, so `fixed` and `absolute` utility classes on floating chrome
  keep working.
- **SVG refraction (progressive):** `RefractionDefs` injects one
  `<filter id="lg-refract-edge">` (`feTurbulence` + `feDisplacementMap`) and,
  only in Chromium (User-Agent Client Hints brand check, `backdrop-filter`
  support, no reduced-transparency preference), sets
  `html[data-refract="on"]`. Under that attribute `.lg-refract` Clear glass
  controls (the brand pill) add `url(#lg-refract-edge)` to their
  `backdrop-filter`. Other engines never see the filter and keep plain frosted
  glass. It is deliberately limited to a few small chrome elements; the
  earlier project-wide refraction on cards remains WebGL-only.
- **Persistence:** the environment is stored in user preferences
  (`preferences.environment = { config, saved[] }` through
  `PUT /api/users/me/preferences`, debounced 500 ms). Wallpaper bytes live in
  the `user_wallpapers` table behind `GET/PUT/DELETE /api/users/me/wallpaper`
  (JPG/PNG/WebP magic-byte check, 4 MB decoded limit, audit-logged, removed
  with the account). `localStorage["avel.environment.v1"]` caches the config
  for instant first paint. Theme mode, accent, density and animation stay in
  `prefs.mode`, `prefs.personalization` and `prefs.reduced_motion`;
  `applyPersonalization` skips the legacy `panel_alpha` once an environment
  config exists. Saved environments store their workspace link in
  `saved[].workspaceId`.
- **Adaptation and lifecycle:** uploads are compressed in the browser to JPEG
  (max 1920 px). Wallpaper luminance below 0.36 forces dark mode with dark
  glass and above 0.66 forces light mode with light glass; switching to an
  animated or scene background from light mode forces dark mode. Changing
  `prefs.mode` from TopNav or Settings applies the matching preset (research →
  tide_light, trading → tide_night, ai → tide_night) unless the studio made
  the change; the studio's artwork switch sets the matching mode itself. Changing `prefs.active_workspace` applies the saved environment
  linked to that workspace. The engine is created lazily, resizes with the
  viewport, stops its loop when idle or hidden, re-renders on pointer moves,
  caps device pixel ratio at 1.6, and switches to its "lite" profile (pixel
  ratio 1, 30 fps cap, reduced blur path and wobble) on coarse pointers, small
  screens, or devices reporting 4 or fewer cores / 4 GB or less memory.
  Reduced motion (`prefs.reduced_motion`, `prefers-reduced-motion` or
  animation "off") freezes shader time and CSS animation; background edits
  still render once. A lost WebGL2 context triggers the CSS fallback.
- **Fallback:** when a WebGL2 context cannot be created, `engineMode` becomes
  `"css"`: the canvas is hidden, `.card` elements keep the CSS glass, and
  `.lg-bg-css` paints the palette-derived static gradient (or the wallpaper
  image) with overlay and vignette. Animated and scene motion is not
  reproduced in this mode. Painted scenes never need this path: they are
  `<picture>` images and work with CSS glass in every browser.

## 4. Deployment topology

- **Local:** uvicorn on :8000 + `node server.mjs` on :3000 (proxies /api and
  /ws). CORS is only needed for direct API access (e.g. Tauri).
- **Docker Compose:** `db` (PostgreSQL 16 with healthcheck), `backend`
  (non-root Python image, healthcheck, `DATABASE_URL=postgresql+psycopg://…`),
  `frontend` (multi-stage Node 20 image serving the production build via
  `server.mjs` with `BACKEND_URL=http://backend:8000`). Not executed in the
  authoring VM.
- **Railway (live):** one Railway project with `frontend` (root `/frontend`,
  public HTTPS domain on port 3000; serves PWA files from `public/` and proxies
  `/api` and `/ws` to `backend.railway.internal:8000`) and `backend` (root
  `/backend`, volume `avel-data` mounted at `/app/data` for SQLite and VAPID
  keys, alert worker in-process). Both deploy from `main`. `backend/entrypoint.py`
  fixes volume ownership and drops root before uvicorn starts.
- **Desktop:** Tauri 2 shell (`desktop/`) loading the Next.js dev server in
  development or a static export (`TAURI_BUILD=1`) in release, with the API at
  `http://127.0.0.1:8000`. Scaffold only; not compiled in the authoring VM.
