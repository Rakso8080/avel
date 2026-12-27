# Avel Trading Pannel — Global Market Intelligence

**Live app:** https://rakso8080.github.io/avel/ — this GitHub Pages link opens the app by forwarding to the Railway host. Direct address: https://frontend-production-bf0643e8.up.railway.app — enter the secret key, then sign in. It runs on Railway as two services with a disk for the SQLite database (see *Live deployment* below).

Avel Trading Pannel is a full-stack research and trading workspace: global market data with
source and freshness labels, a multi-agent AI research engine, professional
charting, a Market Lounge, playlists, portfolio and risk analytics, a strategy
lab with backtesting, simulated paper trading, a guarded broker bridge, a trade
journal, reports and notifications.

Three visual modes share one **Atelier ("The Meridian Tide")** design language: Morning
Chalk light mode for Research, Night Tide dark mode for Trading and AI, Fraunces +
Manrope type and three glass levels (see *Atelier design language* below). **Trading**
is the default mode.

| Mode | Mood | Where it shines |
| --- | --- | --- |
| **Research** | Cool mist paper — light grey-blue canvas, ink type, indigo accent, deep-space mastheads | Briefings, reports, news, playlists |
| **Trading** | Deep-space "Aura" — near-black canvas, slate panels, periwinkle accent, warm amber highlight | Overview, terminal, paper trading, risk, live brokers |
| **AI** | The same deep space, one step cooler, with a violet accent | AI Research, AI Command Center and AI Strategy Lab |

## Design language and navigation

The visual direction ("Orbit") translates the design language of OrbitJournal
into a financial intelligence product: a near-black space canvas with soft
nebula light and sparse stars, very large tightly-tracked display headlines,
calm slate panels with hairline edges, white pill primary buttons and one
periwinkle accent. No OrbitJournal assets, text or planner features are copied.

- **Surfaces and type** (`app/globals.css`): Unbounded (700) for display
  headlines and hero numerals, Manrope for interface and body text with
  tabular numerals on figures, Space Mono for small technical labels; fully
  rounded pills for controls; 22px cards on slate `#0A0D17` with a 1px top
  highlight and a deep soft shadow; sparse star-field and nebula backdrop in
  dark modes, quiet cool mist in Research mode. Financial semantics stay in
  tokens: teal-green `--up`, rose `--down`, amber `--warn`, periwinkle `--info`.
- **Liquid glass, three depths** (`.glass`, `.glass-strong`, `.glass-subtle`):
  each layer has a specular top edge, a contact shadow and a `backdrop-filter`
  blur/saturation pair that rises with depth. They are used on floating
  chrome (command palette, mega menu, modal, notifications drawer, mobile
  drawer, Screen Intelligence, toasts), and their tint, blur, saturation and
  edge light follow the active glass material (see *Liquid Glass environments*
  below). A `@supports` fallback makes them almost opaque where backdrop
  filters are missing.
- **Motion system**: shared easing and duration tokens, tactile buttons
  (hover lift, press scale), primary white/ink pills, spring modal, sliding
  navigation mode pill, filled current-section pill in the navigation,
  mega-menu column stagger, staggered dashboard entrance, hover-lift cards,
  animated unread badge, toast slide-out, scroll-driven masthead drift where
  supported, orbital loaders and reduced-motion guards for every new animation.

- **Top navigation with mega menus** (`components/shell/TopNav.tsx`): six
  categories — Markets, Research, Intelligence, Trading, Crypto, Workspaces —
  each opening a grouped mega menu with a featured rail. The category that owns
  the current route shows a filled slate pill, the visual-mode switch has a
  sliding pill indicator, and the mega menu opens in a layered glass panel with
  staggered columns. Below 1024px the navigation becomes a floating glass
  accordion drawer.
- **Notifications and feedback**: the notifications drawer is a floating glass
  panel with unread/earlier grouping, priority icon tiles and accent stripes,
  colour-coded severity, hover actions, staggered entry, animated removal and
  Escape-to-close. Empty and loading states share one orbital emblem/loader
  (`EmptyState`, `LoadingBlock`, `OrbitalLoader` in `components/ui.tsx`).
- **Editorial design system** (`components/editorial.tsx` + `globals.css`):
  `Masthead` (deep-space header with warm amber glow, violet nebula, sparse
  stars, one quiet orbit ring, kicker, meta line, white/ink pill actions and a
  real double sparkline backdrop), `TickerStrip`, `CategoryTabs`, `SectionHead`,
  `EditorialCard`, `AreaSpark`, `Delta`, plus utility classes `.ed-section`,
  `.ed-table`, `.ed-headline`, `.ed-tab`, `.ticker-rail`, `.metric-xl`,
  `.scroll-progress`. Headlines use Unbounded; interface and numbers use
  Manrope with tabular numerals.
- **Markets portal** (`/markets`): masthead, live ticker ribbon, scroll-spy
  category tabs and separate sections for the overview, global markets, world
  economy, indices, FX and currency strength, rates and yield curve,
  commodities, companies and sectors, crypto, the interactive heatmap and the
  latest research. `?class=<section>` deep-links into a section.
- **Research publication** (`/research`, `/research?id=`): dark masthead with
  confidence and data-status chips, editorial daily note, featured research,
  searchable library, AI research desk and long-form report pages with
  executive summary, facts, sources and related research.
- **AI Brain** (`/intelligence`): a more cinematic, immersive stage that still
  animates only from real backend events.
- **Adaptive 3D quality**: `VizCanvas` caps the chosen quality on low-power
  hardware (4 or fewer CPU threads, 4 GB memory or less) and touch devices; an
  explicit Performance setting always wins.
- **World Monitor** (`/world`): a Three.js / React Three Fiber globe built from
  country borders, shaders and data-driven markers and flows (see
  `components/world/`).
- **Screen Intelligence** (`lib/screen.tsx` + `components/shell/ScreenAssistant.tsx`):
  pages publish structured context; the floating assistant sends it to
  `POST /api/ai/assistant`.
- **Connections Center** (`/connections`): read-only Phantom wallet view and the
  honest broker/Revolut overview.

Everything is built around one rule: **never pretend**. Demo data is simulated
and labelled as such, every quote carries its source and freshness, the AI
labels what is fact, calculation, interpretation or hypothesis, and nothing in
Avel Trading Pannel places a real order without explicit, repeated consent.

---

## Quick start (local)

Requirements: **Python 3.11+** and **Node.js 20+**.

### 1. Backend (FastAPI)

```bash
cd backend
python -m venv ../.venv && source ../.venv/bin/activate   # Windows: ..\.venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

On first start Avel Trading Pannel creates `backend/data/avel.db` (SQLite), seeds the
demo workspace and starts the background worker (alerts, paper orders, followed
playlists). API docs: <http://127.0.0.1:8000/api/docs>.

### 2. Frontend (Next.js 15)

```bash
cd frontend
npm install
npm run dev            # custom server on http://0.0.0.0:3000, proxies /api and /ws to :8000
```

Open <http://localhost:3000>. Production build: `npm run build && npm start`.

### 3. Sign in

- **Secret key first:** the login page asks for a secret key before it shows
  the sign-in form. The key is checked by the backend
  (`POST /api/access/verify`); a correct key sets an HttpOnly `avel_gate`
  cookie for 30 days. Login, demo and register calls return 403 without it.
  The key comes from the `ACCESS_KEY` setting in `backend/.env` (or the
  environment); leave it empty to turn the gate off.
- **One click:** “Enter the demo workspace” on the login page.
- **Demo account:** `demo@avel.local` / `avel-demo`
- Or create your own account (email + password, hashed with PBKDF2).

The demo workspace comes with a watchlist, 8 playlists, a portfolio, one paper
account, 3 strategies, sample journal entries and alerts.

### Live deployment (Railway)

The live app runs on Railway as two services in one project, built from this repository:
- **`frontend`** — `frontend/Dockerfile`, the public HTTPS address. It serves the app, the PWA files and `/sw.js`, and proxies `/api` and `/ws` to the backend over Railway's private network.
- **`backend`** — `backend/Dockerfile` with the alert worker. SQLite and the VAPID keys live on the `avel-data` volume at `/app/data`. `backend/entrypoint.py` gives the mounted disk to the non-root `avel` user before uvicorn starts.

Both services follow `main` and deploy on each push. Set `SECRET_KEY`, `ACCESS_KEY`, `DATABASE_URL=sqlite:////app/data/avel.db`, `CORS_ORIGINS`, `VAPID_SUBJECT`, `PORT`, `BACKEND_URL` and `NODE_ENV` in Railway. The database file and `.env` stay out of git. The free trial allows this now; keeping the worker always on after the trial needs the Railway Hobby plan.

---

## What is in the product

**Markets & discovery**
- **Market Lounge** — personalised start page: daily briefing, favourite markets, daily mix, continue-where-you-left-off, playlists, latest research, market pulse and quick actions. Widgets can be reordered, resized (standard / wide / full) and hidden; the layout is saved to your profile.
- **Overview** — market dashboards: breadth and data provenance, major indices with 40-day trends, sectors and movers, commodities, crypto and government bonds.
- **Markets** — the editorial market portal: masthead, ticker ribbon, category tabs and sections for global markets, indices, FX and currency strength, rates and bonds, commodities, companies and sectors, crypto, heatmap and latest desk research.
- **World Monitor (3D)** — `/world`: an interactive Three.js / React Three Fiber globe built with NASA Blue Marble and Black Marble imagery (public domain, in `frontend/public/textures/earth/`): relief-shaded continents, ocean sun glint and ripples, drifting clouds with cloud shadow, night city lights, a real UTC day/night terminator, atmospheric halo, real country borders and a country colour overlay driven by the selected indicator; marker colour and size are driven by nine selectable metrics (1D, 1W, FX, 10Y, inflation, policy rate, GDP growth, unemployment, realised volatility), open-session rings, data-weighted momentum and trade-corridor flow arcs, country briefs with events, side-by-side comparison (table + radar) and an accessible world data table. Falls back to the data view when WebGL is unavailable.
- **Screen Intelligence** — a floating "Ask Avel" assistant (bottom-right) that reads structured screen context (page, asset, timeframe, indicators, country, metric, visualization) through `lib/screen.tsx` and answers through `POST /api/ai/assistant`. It shows the context it used, keeps a session thread and links to the saved full report. It is read-only and never places orders.
- **Connections Center** — `/connections`: Phantom (Solana) public-address view with user-approved SOL sends signed inside Phantom; injected EVM wallet (MetaMask/Brave/Rabby) balances and native/ERC-20 sends signed inside the wallet; tracked read-only public addresses (Solana, Ethereum, Base, Arbitrum, Optimism, Polygon) priced server-side; the broker catalogue from `/api/brokers` (Alpaca, Kraken and Coinbase Advanced Trade adapters; IBKR not implemented) and an honest Revolut note (no public personal trading API, so no connection is offered, only manual tracking). No seed phrases or private keys are ever requested or stored.
- **Unified Portfolio** — a tab in `/portfolio`: combines manual portfolios, connected broker accounts and tracked wallets. Sources stay separate and labelled Verified (live broker/wallet data) or Manual; verified and manual values are shown apart, unpriced holdings are listed without invented values, and totals are nominal USD with no FX conversion.
- **Discover** — rule-based scanner with presets and custom filters (change, RSI, trend, relative volume, volatility, breakout, MACD).
- **Global Map** — live world clock of exchanges and sessions, head country index quotes, commodity regions, trade corridors and upcoming events on a d3-geo world map.
- **News & Calendar** — headlines with rule-based AI context (sentiment, events, impact hypotheses, coverage comparisons) and an economic calendar.
- **Playlists** — themed collections of assets, research, strategies and news topics; follow them, refresh rule-based summaries, see performance snapshots.

**Intelligence**
- **AI Research** — ask a question; an orchestrator selects specialists (market, technical, fundamental, news, macro, crypto, risk, strategy), gathers provider data, computes indicators deterministically, flags contradictions, and writes a cited report with confidence, scenarios, limitations and export (PDF / Markdown / JSON / CSV).
- **AI Command Center** (`/intelligence`) — a 3D React Three Fiber command installation for the persistent multi-agent runtime: the Chief Intelligence Citadel (machined dais, six hexagonal pylons, ReactorTower core, crown spire, beacon and gyroscopic halos) at the centre, with eleven distinct specialist stations on two orbital rings (market rotunda, candle lattice, ledger obelisk, yield armillary, headline fins, chain monoliths, rule-engine table, time vault, shield bastion, allocation armillary, execution gate). Station state, conduits, data packets, ripples and conflict arcs react **only** to persisted run/task rows and real `kind: "agent"` events. Includes a mission composer, run history, mission timeline, inspector (structured results, errors, stats, controls, config, task history, memory), permissions (granular levels, limits, typed live authorization, emergency stop) and autonomous monitors. The library view `/visualizations/ai-universe` now embeds this same live Command Center (stations, roster, coordinator record, agent inspector and mission history). It is read-only and links to `/intelligence` for starting, pausing or cancelling missions.
- **AI Strategy Lab** (`/strategy-lab`) — the research workspace for the strategy pipeline: brief, instruments, timeframe and risk/cost inputs → hypothesis, entry and exit rules, stops and sizing → backtest with fees and slippage → in-sample, out-of-sample and walk-forward windows → benchmark, risk challenge, overfitting checks and quality gates → optional revision round → saved research candidate and report. Shows an equity and drawdown chart, simulated trades, process timeline, run comparison and a separate paper-account experiment. A candidate is **never** labelled profitable or validated; paper and live stay separate.
- **Terminal** — TradingView-style lightweight-charts candlestick/line chart with EMA/SMA/Bollinger/VWAP overlays, volume, RSI and MACD panes, deterministic support/resistance and volume POC, drawing tools (trendline, horizontal line, Fibonacci retracement), saved layout and per-symbol drawings, watchlist, key levels, symbol news, profile and price alerts.
- **Watchlists** — create, rename, delete, add/remove symbols with live quotes.

**Wealth**
- **Portfolio** — manual portfolios (holdings, average cost, unrealised/realised P&L, allocation donuts, performance history, transaction ledger, optional AI portfolio analysis) plus the Unified Portfolio tab.
- **Risk** — volatility, 1-day 95% VaR, maximum drawdown, concentration (HHI), exposures, correlation heatmap, limits checks, position-size calculator, editable risk limits and scenario analysis.
- **Reports** — daily/weekly market, portfolio, risk and strategy reports with PDF/CSV export.

**Trading & simulation**
- **Trade** (`/trade`) — one unified trade area on top of a provider-agnostic layer (`analytics/trade_hub.py`, `/api/trade/*`). It lists 80 assets (US-listed equities, crypto, indices, FX, commodities, rates) with an availability filter: Brokers (34: 24 US-listed equities for Alpaca + 10 crypto for Kraken/Coinbase), Demo only (46), View only. ETFs, futures and options have no adapter and are marked "none". Asset page `/trade/[symbol]` shows price, chart, key facts and a Buy/Sell ticket with amount presets ($100–$1,000, "Use max", "Sell all"), server-side preview (quantity, fees, total or proceeds), review step with safety checks, confirmation and the real order status. Simple and Advanced modes switch the chart (area chart vs candlestick terminal with overlays and drawing tools) and order options (market and limit in demo; Alpaca adds stop and stop_limit). Toasts, empty/error states and the ticket keep the selected source in `localStorage`. Demo orders go to the paper engine with an idempotency key and duplicate protection; broker orders reuse the guarded `/api/brokers` route. Activity panel (`/trade#activity`) merges demo orders, broker orders (provider status, refresh, cancel where supported) and manual portfolio records with filters and a detail dialog. Funding section shows only what each provider really supports (demo starting balance and wallet on-chain sends in Avel; deposits and withdrawals in the provider's own app).
- **Market read and strategy checks** (`/trade/[symbol]`, `analytics/trade_signals.py`, `GET /api/trade/assets/{symbol}/read`): for the selected timeframe, a deterministic rule-based read classifies the chart as **uptrend**, **downtrend** or **range / mixed**, gives a plain bias (Buy bias, Sell / avoid bias, Wait for a clear trend), a strength from ADX, reasons, cautions and reference levels (nearest support and resistance, invalidation). Six strategy rules are evaluated on the latest candles with a stance and reference levels: trend following (EMA 20/50 + ADX), moving-average stack (SMA 20/50/200), 20-bar breakout with volume, pullback in trend, mean reversion (Bollinger + RSI) and MACD momentum. Everything is computed from the same candles the chart shows (labelled demo data where applicable) and labelled as research, not advice.
- **Chart lines review** (Advanced mode, `POST /api/trade/chart-review`, `ChartLineReview.tsx`): drawn Trendlines, H-lines and Fibonacci ranges are saved per symbol and timeframe in this browser. The desk explains each line in plain words: whether it sits above or below the last price, support or resistance, the distance in percent, how it interacts with the current trend, what close would break it or confirm it, and the Fibonacci levels. The drawn lines are also described to the AI research panel ("What do my lines mean?").
- **Save to journal** (`SaveToJournal.tsx`, `lib/trade.ts`): any demo or broker order in the result screen or the Activity detail dialog can be copied into the Trading Journal as a draft entry with the trade facts, reference, idempotency key and review questions (what went right / wrong / differently). The trade reference (`trade:demo:4`) is stored in `chart_ref`, so saving twice never creates a duplicate entry. Manual records are not copied. The journal review then works from the trade entries you saved.
- **AI trade preparation** — the research panel on the trade page and AI action `prepare_trade` prepare a draft (asset, account, funds, fees, estimated quantity) and show it in the review step; nothing is submitted until the user confirms. Drafts need the `prepare_orders` AI permission; AI can never submit live orders.
- **Strategy Builder** (`/strategy`) — visual rule builder (indicators, operators, all/any groups), risk settings, templates, versions, server-side validation.
- **Backtest** — fees, slippage, no look-ahead, equity/drawdown curves, trade list, walk-forward folds, saved run history.
- **Paper Trading** — simulated accounts with cash, positions, market/limit orders, previews, stops/targets, risk-limit enforcement, halt/resume and a background processor.
- **Live Brokers** — three adapters: Alpaca (paper + live), Kraken (live only) and Coinbase Advanced Trade (live only). Connections are **read-only by default**; order submission needs a typed confirmation phrase (`ENABLE TRADING` / `ENABLE LIVE TRADING`), an order preview against server-side limits (max order value, position %, exposure %, daily loss, orders per minute), explicit confirmation and idempotent client order IDs with duplicate protection. Includes replace (Alpaca), cancel, cancel-all, a local order log and a kill switch. IBKR and Revolut are listed as not available.
- **Journal** — trade journal with stats, tags, strategy links and rule-based insights.

**Cross-cutting**
- Command palette (`Ctrl/⌘ K`) for pages, assets, actions and questions; quick notes; notification centre with realtime pushes and quiet hours; Focus Player with procedural ambient soundscapes (Web Audio); Settings with profile, personalized appearance (accent, density, animation intensity, default market and workspace), notifications, providers/API keys (encrypted BYOK), AI action permissions with a context preview, usage and audit log.

**3D visualization engine, library and custom workspaces**
- **Visualization Library** (`/visualizations`): discover, search, filter by category, favourite and open 3D visualizations. Flagship views: Global Intelligence Globe, Global Capital Flow, Market Intelligence Network (machined observatory deck with focus plinth), Market Correlation Universe, Sector Rotation Universe, Market Terrain, AI Command Center — Live Agent Ecosystem (12 live stations) and Portfolio Universe. Compact views: Mini Global Pulse, Compact Correlation Web, Allocation Orb, Terrain Strip, Sector Ring and Agent Pulse. Opening a compact view follows the same route (`/visualizations/<id>`).
- **Shared engine**: every scene runs inside `VizSurface` (dark stage, data-status chip, Ask AI menu built from structured context, favourite, customise drawer, reset view, fullscreen, WebGL fallback, error boundary, visibility-aware rendering) and `VizCanvas` (quality DPR and anti-aliasing, shared orbit controls, lighting presets, pauses when off-screen and in background tabs). The Orbita finishing layer is shared by every scene: an obsidian IBL environment with blue fill, violet ring, lime top and hot-pink kick lights, a WebGL backdrop dome with a baked star lattice, blue horizon band and accent nebula, controlled bloom, soft depth of field, vignette, film grain and ACES tone mapping. Palettes are "Orbita" (neon lime, hot pink, electric blue, violet), "Ember", "Tidal" and "Glacier"; backgrounds are Orbital blue, Obsidian and Violet void. Presets cover camera, material, lighting, palette, background, quality, motion, speed, particle density and labels. Settings and favourites persist to `localStorage` and `preferences.viz_settings` / `viz_favorites`.
- **AI-aware**: every visualization reports its view, layers, filters, selection and data source to Screen Intelligence and offers "Explain what I am seeing", "Find the most important changes" and "Create a report from this view". The AI uses the structured data, not screenshots.
- **Compact 3D in existing pages**: Allocation Orb on Portfolio, Global Pulse globe and Terrain Strip on Overview, plus compact 3D panels in workspaces.
- **Workspaces** (`/workspaces`): a free-form command center on a 1240 px canvas — drag panels by the header, resize from edges or corner, snap to an 8 px grid with alignment guides, stack layout for narrow screens, minimise / maximise / duplicate / remove, panel settings, widgets next to 3D visualizations, shared active asset with per-panel follow/publish links, multiple workspaces, autosave to `preferences.command_center`, 15 templates (Global Market Command Center, Professional Trading Terminal, Swing Trading, Long-Term Investing, Crypto Intelligence, Forex Trading, Macro Research, Portfolio Manager, Options Trading, Technical Analysis, Fundamental Research, AI Strategy Lab, Macro Intelligence, News Intelligence, Custom Workspace), and a rule-based AI workspace builder (no language model) whose draft you review before applying. Layout, active asset, notes, panel settings and minimised panels are saved.
- **Catalog roadmap**: the library page lists planned visualizations (volatility surface, liquidity landscape, economic cycle model, historical market universe, crypto network, wallet flows, DeFi, supply chain, company digital twin, AI market impact map, AI scenario builder) with the data feed each one needs. They are not implemented and no placeholder scenes are shown.

---

## Experience and personalisation

- **Market Lounge** (home) is a personal dashboard of movable, resizable widgets:
  AI Daily Mix briefing, Your Markets, Playlist Mix, Continue, Recently Viewed,
  Playlists, Latest Research, Recommended Research, Market Pulse, the Global
  Heatmap and Quick Actions. Use **Customise** (or `/?customise=1`) to show,
  hide, resize and reorder them; the layout is saved to your profile.
- **AI Daily Mix** picks market moves, news, economic events, watchlist updates,
  research and risks from the sources you enable in *Settings → Daily Mix*.
  Every item states why it was selected. It never optimises for engagement or
  trading frequency.
- **Global heatmap** (`/api/market/scan`): interactive tiles coloured by daily
  change, filterable by asset class, sector, region and gainers/losers, and
  sortable by move, volume, volatility or relative volume. Click opens the
  terminal; right-click gives Terminal, Research, Quick note and Copy symbol.
- **Recently Viewed** records charts, reports, strategies and pages you open
  (stored in `preferences.recent`, max 14, clearable from the widget).
- **Recommended Research** explains every suggestion with a visible reason
  (rule-based over favourites, watchlists, playlists, portfolio and saved
  reports).
- **Focus workspace** (`Ctrl/⌘+Shift+F`, or the focus button in the top bar)
  hides navigation, top bar, footer, notifications and widgets, keeps the page,
  and shows a floating glass bar with the local clock, your favourite quotes and
  an **Exit focus** button (`Esc`).
- **AI Command Center** (`/intelligence` and `/visualizations/ai-universe`) is
  a 3D R3F installation: drag to orbit, scroll to zoom, click a station to
  focus the camera and open its inspector, and use Overview to return to the
  wide shot. It animates only from persisted tasks and real agent events;
  reduced motion calms the motion.
- **Liquid Glass environments** — *Appearance* (`/appearance`, also the
  palette icon in the top bar and Settings → Appearance). Backgrounds:
  **Painted scenes** are the default — *Tide Night* (dark) and *Tide Light*
  (light), the Meridian Tide: a brass armillary sphere rising from a painted
  tide, exported as static AVIF/WebP images (desktop 1920/1280/800 plus a
  portrait mobile crop), so they cost no GPU work. Also solid
  colour, custom linear or radial gradient with multiple stops, uploaded
  wallpaper (JPG/PNG/WebP; position, scale, blur, brightness, contrast,
  saturation, opacity and overlay colour), five animated ambient shaders
  (Aurora, Liquid Flow, Mesh Drift, Tide, Stardust) and five cinematic shader
  scenes (Glass Orbs, Obsidian Pool, Orbital Rings, Strata, Deep Field). Glass
  materials: Clear Crystal, Frosted, Liquid, Dark Optical, Smoked, Soft Pearl
  and High-Transparency, each tunable for transparency, refraction, blur,
  reflection, edge light, thickness, tint and liquid motion. Interface:
  light/dark, accent, surface intensity, contrast, borders, shadows, density
  and animation. Ten presets (Tide Night, Tide Light, Obsidian, Arctic,
  Pearl, Midnight, Aurora, Carbon, Crystal, Custom) change background, glass,
  accent and lighting together; Tide Night and Tide Light carry the one Iris
  accent and pair with the dark and light themes. Saved environments can be named, applied, renamed, duplicated,
  deleted, linked to a workspace (they apply when you switch to that
  workspace) and reset. All edits preview live, persist to
  `preferences.environment` (`config` and `saved[]`) and are cached in
  `localStorage` for first paint. Wallpapers are compressed in the browser
  (JPEG, max 1920 px) and stored on the profile (`/api/users/me/wallpaper`).
  Uploading a wallpaper or choosing an animated or scene background adapts
  the theme and glass for readability; choosing a painted scene follows the
  painting's light or dark theme. The default art environments need no WebGL.
  Shader glass (animated, scene, wallpaper) needs WebGL2; without it the app
  shows a static gradient from the same palette with CSS glass cards.
- **Atelier design language** — *The Meridian Tide* redesign. Two type
  families only: Fraunces for display, Manrope for interface and numbers.
  Body text is 16px; labels, meta and dense copy use a compact scale with an
  app-wide floor of 12px for legacy tiny utilities. Light mode is Morning
  Chalk (pale `242 237 227` canvas, deep `22 35 45` ink) and dark mode is
  Night Tide (deep `5 11 20` canvas, soft `236 243 246` ink); one Iris accent
  (`52 80 214` light, `140 158 255` dark) runs through trading, research and
  AI modes. Three glass levels: Clear (12px blur — navigation pills, chips,
  inputs), Regular (20px blur — mastheads, featured panels, the ticker bar)
  and Solid (85–95% opaque cards). Chrome is a floating pill bar (brand, main
  navigation, actions) with a sliding active indicator and the editorial mega
  menus; below 1024px a bottom dock (Home, Markets, Research, AI, More) with
  44px targets and safe-area padding replaces the main links. All of this
  lives in `app/atelier.css`, imported after `app/globals.css`. Keyboard
  focus rings, `prefers-reduced-motion`, `prefers-reduced-transparency`,
  `prefers-contrast: more` and no-`backdrop-filter` fallbacks are built in.
- **3D stage identity** — every library scene shares the darker obsidian
  orbital stage and backdrop; the Market Intelligence Network is mounted on a
  machined CommandDeck with a focus plinth and gimbal collar instead of a
  floating cloud of nodes.
- **World Monitor** (`/world`): drag to orbit, scroll to zoom, pick any of nine
  metrics, switch flow layers (momentum, trade corridors, off) or filter by
  region. Selecting a country turns the globe to it and opens its brief; add up
  to four countries to compare. Momentum flows are a computed proxy from 1-week
  index return gaps and trade corridors are reference links weighted by linked
  benchmark moves — neither is measured capital-flow data.
- **Screen Intelligence**: press **Ask Avel** (or use "Ask AI about …" on World
  Monitor) to ask about the current screen without explaining which asset,
  chart or country you mean. The answer shows which context was used and is
  saved to your research library.
- **Connections Center** (`/connections`): connect Phantom (read-only balances,
  tokens, transactions and SOL sends that you approve and sign inside Phantom),
  connect an injected EVM wallet (balances, ERC-20 reads, network switching, and
  native or ERC-20 sends that you approve in your wallet), and add tracked
  public addresses for server-side read-only pricing. Avel never asks for or
  stores seed phrases or private keys. Swaps, staking, DeFi, SPL token sends
  and WalletConnect are not enabled in this build.
- **Appearance personalisation** (Settings → Appearance): accent colour
  (presets or custom), information density (comfortable/compact), animation
  intensity (full/subtle/off) and a default terminal market. These apply
  immediately, persist to your profile and are re-applied before first paint.
  Sound and notification preferences stay in their own sections.
- **AI action permissions** (Settings → AI action permissions): granular
  toggles for reading platform context, creating watchlists, adding symbols,
  creating alerts, editing workspace templates, preparing draft orders and
  submitting paper orders. `submit_live_orders` is locked off by the server.
  Every AI action is audit-logged, and a preview shows exactly what context the
  assistant can read.
- **Journal** entries accept up to 3 chart or screenshot images (1.5 MB each,
  resized in the browser, stored with the entry, shown as thumbnails with a
  lightbox).
- **Motion and glass**: page fade-ups, hover lifts, a refined glass surface for
  floating controls, menus and overlays. `Reduce motion` in Settings and the
  system `prefers-reduced-motion` setting disable animations and hover
transforms.

## Data policy

Avel Trading Pannel uses a tiered market data layer (`backend/app/marketdata/`):

| Source | Status in this build |
| --- | --- |
| **CoinGecko public API** | Real, keyless, live crypto quotes and candles. Tight rate limits apply; on failure Avel Trading Pannel falls back to **labelled demo data** with the reason shown. |
| **Yahoo Finance chart endpoint** | Real, keyless, unofficial and delayed. Index and commodity futures quotes and OHLC history (1h, 4h, 1D, 1W), USD/CNH quotes and FX intraday history. On by default; may be rate-limited. |
| **Frankfurter (ECB reference rates)** | Real, keyless. Daily ECB reference FX rates for nine major pairs: quotes and 1D / 1W history. Published on working days only. |
| **US Treasury yield curve** | Real, keyless. Daily par yields for US 2Y, 10Y and 30Y: quotes and 1D / 1W history. |
| **FRED (St. Louis Fed)** | Real, keyless. US CPI and core CPI (year-over-year), effective federal funds rate, unemployment, GDP growth and nonfarm payrolls, plus euro area HICP and the ECB deposit facility rate. |
| **Demo generator** | Deterministic simulated data for instruments without a live source (equities, non-US government yields, UK/Japan/China macro series, equity fundamentals) and as the fallback when a live source fails. Always flagged `is_demo` / “Demo data”. It is never presented as real. |
| **Finnhub, FMP, Twelve Data** (BYOK) | Adapters are implemented and can be enabled with keys in Settings or environment. They could not be verified against live accounts in the authoring environment. |
| **News / calendar** | Avel Demo Wire (24 synthetic items) and a synthetic demo calendar; optional Finnhub/FMP feeds when keys exist. |

**AI:** the twelve agents of the ecosystem (Chief Intelligence Agent plus eleven
specialists) and the synthesiser are deterministic, rule-based code over
retrieved data. An optional LLM (OpenAI or Anthropic, BYOK) only rewrites the
final narrative from structured findings — it cannot fetch prices, invent
indicator values or place orders. Without a key the report says “rule-based
synthesis”. Confidence measures **evidence quality**, not the probability of a
gain. Strategy research is a research candidate only: it is never labelled
profitable or validated. Memory rows are marked verified only for
source-stamped, non-demo observations; AI interpretations never become
authoritative facts.

---

## Configuration

Copy `.env.example` to `backend/.env` (or use `docker compose`). Key settings:

| Variable | Purpose |
| --- | --- |
| `SECRET_KEY` | Signs JWTs and derives the Fernet key that encrypts stored provider keys. **Change it for anything beyond local use.** |
| `ACCESS_KEY` | Secret key required on the login page before sign-in (set it in `backend/.env`). Leave empty to disable the gate. |
| `DATABASE_URL` | `sqlite:///...` by default; PostgreSQL via `postgresql+psycopg://...`. |
| `CORS_ORIGINS` | Comma-separated browser origins. |
| `ALLOW_DEMO_DATA` | Allow labelled demo fallback (`true` by default). |
| `FREE_DATA_SOURCES` | Use the free keyless public sources (Yahoo Finance, Frankfurter/ECB, US Treasury, FRED) for indices, commodities, FX, US yields and macro (`true` by default). Set to `false` to use labelled demo data for those instruments. |
| `WEB_PUSH_ENABLED` | Send phone notifications (Web Push) for price and paper-order alerts (`true` by default). |
| `VAPID_SUBJECT` | Contact address (`mailto:` or `https:`) sent with Web Push VAPID claims. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Optional own VAPID key pair (private key = base64url DER, PKCS#8). When empty, a pair is generated on first use and stored in the database (`app_settings`). Keep the pair stable: a new pair invalidates existing browser subscriptions, so turn phone notifications on again on each device. |
| `FINNHUB_API_KEY`, `FMP_API_KEY`, `TWELVE_DATA_API_KEY`, `COINGECKO_API_KEY` | Optional server-side market data keys. |
| `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` | Optional LLM narrative synthesis. |
| `ALPACA_PAPER` | Default Alpaca environment flag (users choose paper/live when connecting). |
| `SOLANA_RPC_URL` | Public Solana RPC used for tracked Solana wallets (default `https://api.mainnet-beta.solana.com`). |
| `EVM_RPC_URLS` | Optional comma-separated overrides (`ethereum=…,base=…`) for tracked EVM wallet reads; public RPC defaults are used otherwise. |

Frontend env (optional, `frontend/.env.local`): `NEXT_PUBLIC_API_BASE`,
`NEXT_PUBLIC_WS_BASE` when the API is not served through the built-in proxy.
The custom `frontend/server.mjs` proxies `/api` and `/ws` to
`BACKEND_URL` (default `http://127.0.0.1:8000`).

Provider keys saved in Settings are encrypted at rest, never returned to the
browser (only a short hint), and can be tested and removed.

### Phone notifications (Web Push)

The installed app can receive price-alert and paper-order notifications while
it is closed. Open Settings → Notifications, turn on **Phone notifications (Web
Push)** and allow notifications for the site. **Send test notification** checks
the device, and the device list shows saved browsers and phones with their last
delivery; each can be removed. Web Push needs a secure context (HTTPS or
`localhost`) and the production build, which registers the service worker
(`public/sw.js`). On iPhone and iPad, notifications work only after the app is
added to the Home Screen and opened from there (iOS 16.4 or later).

The backend sends pushes from the background worker for every triggered price
alert and paper-order event (`backend/app/features/push.py`). Quiet hours
suppress phone notifications. A subscription that the push service reports as
gone (HTTP 404 or 410) is deleted; after 8 failed deliveries in a row a device
is switched off. The API is in `docs/API.md`, and each user can save up to 10
devices.

---

## Tests & checks

```bash
cd backend && .venv/bin/python -m pytest tests -q          # 176 tests (175 passed + 1 flaky rate-limit test; passes alone)
cd backend && ../.venv/bin/python tests/api_smoke.py     # full route smoke script (needs the API running)
cd frontend && npx tsc --noEmit                          # clean
cd frontend && npm run build                             # 32 routes, production build OK
```

Backend tests cover the portfolio/risk engine, trading engine (strategies,
backtests, paper engine, brokers catalogue), market features (news, calendar,
scanner, map, alerts, reports, AI agents), the realtime event log/polling
fallback, `tests/test_public_data.py` (the free keyless sources Yahoo Finance,
Frankfurter, US Treasury and FRED through mocked HTTP: quotes, candles,
inflation transforms, demo fallback labels, health and provider API rules), and
`tests/test_live_platform.py`: broker adapters with mocked HTTP
transports (Alpaca/Kraken/Coinbase order mapping and signing helpers), the
guarded live-broker API with a fake Alpaca adapter (permissions, preview,
confirmation, limits, idempotency, duplicate protection, replace, cancel-all),
`tests/test_environment.py` (wallpaper upload validation, size limit, stored
media type and deletion), `tests/test_trade_experience.py` (the `/api/trade` capabilities matrix, Alpaca
US-listing rule, demo preview/submit/replay/invalid orders, unified history and
detail, funding rows, AI trade drafts and permissions), `tests/test_trade_signals.py`
(uptrend / downtrend / range classification on synthetic series, the six-strategy
library and its reference levels, chart-line review of H-lines, trendlines and
Fibonacci ranges, invalid or empty drawings, and both new API endpoints),
wallet validation and valuation, the unified portfolio, AI permissions/context
actions and workspace layout history, plus `tests/test_agent_ecosystem.py`:
the 12-agent roster, autonomous monitors, granular permissions with the live
authorization guard and emergency stop, conflict detection, plan revision,
transient retries, failed-task restart, pause/resume/cancel, missing data,
provider outage, the execution-draft boundary, monitor CRUD and real-data
evaluation, and the strategy lab API workflow (candidate never validated).

What was **not** executed in the authoring environment:
- Dockerfiles and `docker-compose.yml` (no Docker daemon available there).
- The Tauri desktop shell (no Rust toolchain or webview libraries).
- Live calls to Finnhub, FMP, Twelve Data, OpenAI, Anthropic, Alpaca, Kraken
  and Coinbase Advanced Trade (no keys were available; error paths were
  exercised, e.g. Alpaca rejects invalid keys with the real broker error).
  Broker order flows were tested only against mocked HTTP transports and a fake
  adapter, never against a real brokerage account.
- Real wallet signing: no Phantom or EVM browser extension or funded wallet was
  available. SOL/EVM transaction preparation and send calls were compiled and
  type-checked, but not signed or broadcast on-chain. Tracked-wallet RPC reads
  were exercised against public addresses only where network access allowed.
- PostgreSQL mode was not run here; SQLite is the exercised default.

---

## Docker (self-hosting)

```bash
cp .env.example .env        # set a strong SECRET_KEY (and POSTGRES_PASSWORD)
docker compose up --build   # web on :3000, API on :8000, PostgreSQL 16
```

The backend image runs as a non-root user with a healthcheck; the frontend
image builds Next.js and serves it through `server.mjs`. These files follow
standard patterns but were not run in the authoring VM.

---

## Desktop app (Tauri 2)

`desktop/` is a Tauri 2 shell around Avel Trading Pannel. See [`desktop/README.md`](desktop/README.md).
The scaffold is complete (config, capabilities, icons, CSP), but it was **not
compiled** in the authoring environment. The static export path
(`npm run build:desktop` in `frontend/`) exists for packaging.

---

## Project structure

```
backend/
  app/
    main.py            FastAPI app, lifespan, background worker, WebSocket
    ws.py              Realtime hub: WebSocket push + per-user event log for polling
    config.py security.py deps.py database.py models.py seed.py
    routers/           auth, market, ai, agents, providers, features, portfolio, risk, trading, workspace, events
    marketdata/        catalog, demo generator, CoinGecko, BYOK HTTP providers, service
    analytics/         indicators, market_time, portfolio, risk, strategies, backtest, paper, brokers
    features/          news, calendar, scanner, global_map, alerts, reports, personal_reports
    ai/                agents, orchestrator, specialists, ecosystem (runtime), monitoring, permissions, memory, synthesis, providers (LLM), briefing
  tests/               pytest suites + api_smoke.py
frontend/
  server.mjs           Next.js custom server + /api and /ws proxy
  src/app/             (app) pages + login, layout, globals (incl. /visualizations, /visualizations/[slug], /workspaces)
  src/components/      ui, charts, shell, terminal/PriceChart, agents (CommandCenterCanvas, InspectorPanel, PermissionsPanel, MonitorsPanel, MissionTimeline, useAgentRuntime), ai/BrainCanvas, viz (engine, globe, network, correlation, terrain, sector-rotation, capital-flow, ai-universe, portfolio-universe, mini, embed), workspace, feature helpers
  src/lib/             api, auth, realtime, hooks, screen, types, format, ambient, toast, viz (types, presets, prefs, catalog)
desktop/               Tauri 2 shell (package.json, src-tauri/)
docs/                  ARCHITECTURE.md, API.md
docker-compose.yml     Postgres + API + web
.env.example
```

More detail: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and
[`docs/API.md`](docs/API.md).

---

## Security model (summary)

- JWT bearer tokens (HS256, 7-day expiry); PBKDF2 password hashing; auth rate
  limiting; API docs enabled at `/api/docs`.
- Provider secrets encrypted with Fernet derived from `SECRET_KEY`; API
  responses expose only a key hint; audit log records key and broker events.
- Live broker trading is read-only by default. Order submission requires
  enabling trading with a typed confirmation phrase (`ENABLE TRADING` for paper,
  `ENABLE LIVE TRADING` for live), passes backend risk limits and preview
  checks, needs a separate `confirm` flag, uses an idempotent client order ID
  with duplicate protection, and can be stopped instantly with the kill switch
  or cancel-all. Secrets are never returned after save.
- The AI engine never invents prices, indicators, news or sources. AI actions
  (watchlists, alerts, workspace templates, draft orders, paper orders) each
  need an explicit permission toggle and write audit-log rows. Live order
  submission is always rejected for AI (`submit_live_orders` is locked off).
- Wallet transactions are built in the browser and signed only inside the
  user's wallet (Phantom `signAndSendTransaction` or injected EVM
  `eth_sendTransaction`). Avel stores only public addresses when you choose to
  track them; never seed phrases or private keys.
- The web app keeps the token in `localStorage` and sends it as a bearer header.
  Choose your deployment origin carefully and set a strong `SECRET_KEY`.

---

## Known limits and roadmap

**Honest gaps in this build**
- **Unified trade area:** live order routing exists only for Alpaca (US-listed
  NYSE/NASDAQ equities, paper or live), Kraken and Coinbase Advanced Trade
  (spot crypto). Indices, FX, commodities and rates are demo-only; non-US
  equities cannot be routed to Alpaca. There are no ETF, futures or options
  instruments or adapters. No in-app fiat on-ramp or withdrawal exists:
  funding and withdrawals happen in the provider's own app, and only demo
  starting balances and wallet on-chain sends are in-app. No real broker
  credentials were available, so broker order flows from `/trade` were tested
  only with a fake adapter in pytest; **live trading was not verified against a
  real provider**. Revolut offers no public API for personal investment
  accounts, and IBKR needs a local Client Portal Gateway that is not built.
- **Market read, strategy checks and chart-line review** are deterministic rules over the candle series the chart already shows (labelled demo data where applicable). They classify the current chart, describe setups and give reference levels; they do not forecast prices, learn from your trades, or give personal investment advice, and the UI says so. "Save to journal" copies one trade's facts into a manual draft entry; orders are not auto-imported into the journal.
- **Liquid Glass rendering limits:** refraction, blur, tint, rim light and
  pointer highlights on cards are WebGL2 fragment-shader output only while an
  animated, scene or wallpaper environment with shader glass is active. The
  default painted scenes are static images with CSS `backdrop-filter` glass
  (Clear 12px / Regular 20px / Solid) and no shader refraction; menus,
  dialogs and other floating chrome use the same CSS glass. A small SVG
  displacement filter (`components/art/RefractionDefs.tsx`) adds edge
  refraction to a few Clear glass controls, gated to Chromium and to
  `backdrop-filter` support; other browsers get plain frosted glass. The
  painted art was generated for this project (see `public/art/README.md`) and
  ships as pre-encoded AVIF with WebP fallbacks. Animated and scene backgrounds are 2D procedural fragment
  shaders (no Three.js, WebGPU or ray tracing): the scenes use depth cues such
  as perspective rings, parallax ripples and occlusion, not geometry. Without
  WebGL2 the fallback is a static gradient (animation and scene motion are not
  reproduced) with CSS blur. The engine caps device pixel ratio at 1.6, draws
  at most 72 panes, throttles to 30 fps "lite" mode with a reduced blur path
  on small, coarse-pointer or low-core/low-memory devices, stops rendering
  when idle and honours reduced motion. Visual checks ran in headless
  Chromium with software WebGL at 1350×950 and a 390 px mobile viewport; frame
  rate on real GPUs and real phones was not measured, and the wallpaper upload
  tests used app screenshots as test images, not photographs.
- **Spotify** playback and playlist import are **not implemented**. The Focus
  Player offers local procedural ambient soundscapes and Settings shows the
  honest “Spotify not connected / not enabled” state.
- **Live brokers:** Alpaca (paper + live), Kraken and Coinbase Advanced Trade
  (both live only in this build) are implemented. IBKR and Revolut appear as
  unavailable. No valid broker keys were available, so live order placement,
  balances and cancel-all were exercised only with mocked transports and a fake
  adapter; real-account verification is still needed.
- **Market data providers:** CoinGecko (crypto) is live. Free public sources
  cover indices and commodity futures (Yahoo Finance), major FX pairs
  (Frankfurter/ECB, with Yahoo Finance for USD/CNH and intraday), US Treasury
  yields (US Treasury daily yield curve) and US / euro area macro readings
  (FRED). These free endpoints are reference or unofficial feeds: delayed, no
  SLA, and they can be rate-limited. Each failure falls back to labelled demo
  data with the reason shown. Equities, non-US government yields (DE10Y, UK10Y,
  JP10Y), UK / Japan / China macro series, equity fundamentals, news and the
  calendar remain labelled demo data unless a BYOK provider key is added.
  Intraday (1h, 4h) candles for US yields, FRED macro series and ECB reference
  FX are not available, so those timeframes show labelled demo candles. USD/CNH
  daily history is not available, so its candles are demo-labelled while its
  quote is live. Finnhub, FMP and Twelve Data adapters are untested without
  keys.
- **Wallets:** Phantom supports public reads and user-approved SOL transfers
  (SPL token sends are not enabled in this build — use Phantom itself).
  Injected EVM wallets (MetaMask/Brave/Rabby) support balances, ERC-20 reads,
  network switching and native/ERC-20 sends. WalletConnect is not configured
  (it needs a relay project ID); swaps, staking, approvals and DeFi are not
  enabled; EVM transaction history needs an indexer, so the UI links to the
  explorer instead. No wallet extension was available in the development
  environment, so no transaction was signed or broadcast there.
- **Tracked wallets** are read-only public addresses priced through public RPCs
  and the market-data layer (CoinGecko for crypto; stablecoins at a $1 peg).
  Unknown tokens are listed as unpriced. Live RPC availability of each public
  endpoint was not verified for every chain.
- **Revolut** offers no public API for personal investment accounts, so Avel
  does not connect to Revolut and never claims to. IBKR has no adapter in this
  build and appears as unavailable in the broker catalogue.
- **Unified portfolio** totals are nominal USD with no FX conversion. Manual
  portfolios and broker/wallet valuations are shown separately; values are not
  netted across currencies.
- **Default workspace** is saved as a preference, but the workspace builder
  still opens your last active workspace; the Settings hint says so.
- **Visualizations and workspaces:** the eight flagship and six compact views read the platform's own data layer. Non-crypto quotes and many macro series are labelled demo data, and correlations over demo series are close to zero by construction because the demo generator produces independent price paths (live crypto series do show the expected high correlations). There are no options-chain, order-book depth, on-chain indexer, fundamentals, DeFi or supply-chain feeds, so the planned views appear only in the library roadmap, not as scenes. Globe capital-flow arcs and network edges marked computed or reference are not measured flows. Portfolio positions, template availability and AI activity reflect real backend data only. The "AI builder" matches keywords to templates and symbols deterministically, not with a language model, and says so in the dialog. Edge resize and drag were exercised with a mouse emulator; touch devices use the stack layout.
- **World Monitor** readings use the free public sources where they exist:
  index, FX and commodity quotes, US 10Y yield, and US / euro area inflation,
  policy rates, GDP growth and unemployment. Readings without a free source
  (UK, Japan and China inflation and China GDP growth, non-US 10Y yields, and
  the demo references for countries without a catalog series) stay labelled
  demo data or simulated demo references. Globe flows are computed proxies,
  not measured capital flows. WebGL is required for the 3D globe; without it the
  page falls back to the country and table views.
- **Screen Intelligence** sends structured screen context, not screenshots. It
  runs the existing multi-agent orchestrator (rule-based synthesis unless an
  OpenAI/Anthropic key is configured) and saves each answer to the research
  library; it cannot trade, sign or transfer.
- **Paper trading** is long-only; close orders are always allowed.
- **Realtime** uses an in-process hub. On networks that block WebSocket upgrades
  (including some preview proxies), the client automatically falls back to
  short-interval HTTP polling of the same event log. Multi-instance deployments
  would need a shared bus (e.g. Redis).
- **Redis** is not wired; caching and rate-limit state are in-process.
- **Market data persistence:** candles are fetched on demand and cached in
  memory; there is no TimescaleDB/OHLC archive. `docker-compose.yml` runs plain
  PostgreSQL for application data.
- **Alerts and paper triggers** are evaluated by the background worker on its
  interval (default 25 s) while the backend is running; nothing fires while it
  is stopped.
- **Scheduled reports / email delivery** are not included; reports are
  generated on demand and exported as PDF/CSV.
- **Screener, backtest and risk models** are deterministic educational
  implementations, not validated investment models.

**Natural next steps**
- Verify BYOK providers (Finnhub, FMP, Twelve Data, OpenAI, Anthropic, Alpaca)
  with real keys and add contract tests; add more live data sources.
- Wire Redis (or another broker) for multi-instance realtime and shared cache.
- Add a time-series store for candles and factor/fundamentals history.
- Spotify OAuth + Web Playback SDK integration for the Focus Player.
- Verify Alpaca, Kraken and Coinbase with real accounts (including cancel-all
  and replace); add an IBKR adapter with the same guardrails.
- Verify wallet signing in Phantom and MetaMask on mainnet with small amounts;
  add SPL token transfers, a WalletConnect relay project ID and an EVM history
  indexer.
- Wire the saved default workspace into the workspace builder.
- Compile and sign the Tauri desktop app in CI; add Alembic migrations;
  container image CI.

---

Avel Trading Pannel is a research and simulation workspace. Nothing in it is investment
advice. Demo data is simulated and labelled. Confirm prices with your broker
before you trade.
