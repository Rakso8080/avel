# Avel Trading Pannel Desktop (Tauri 2)

This folder is a Tauri 2 shell around the Avel Trading Pannel web app.

> **Status:** scaffold only. The authoring environment had no Rust toolchain or
> platform webview libraries, so this shell was **not compiled or run**. The
> configuration follows the Tauri 2 schema; treat the first `npm run dev` on
> your machine as the real test.

## Prerequisites

- Rust (stable) and Cargo: <https://rustup.rs>
- Node.js 20+
- Tauri system dependencies for your OS (WebView2 on Windows, `webkit2gtk` on
  Linux, Xcode command line tools on macOS): see the Tauri 2 guide.
- The Avel Trading Pannel backend running locally on `127.0.0.1:8000`.

## Develop (loads the Next.js dev server)

```bash
# terminal 1 — API
cd backend && uvicorn app.main:app --host 127.0.0.1 --port 8000

# terminal 2 — desktop shell (starts the Next.js dev server automatically)
cd desktop
npm install
npm run dev
```

The window opens `http://localhost:3000`; `/api` and `/ws` are proxied to the
backend by `frontend/server.mjs`, so authentication, realtime events and file
exports work the same as in the browser.

## Package a release build

```bash
cd frontend && npm run build:desktop   # static export into frontend/out (API base http://127.0.0.1:8000)
cd ../desktop && npm run build         # tauri build (runs the same export via beforeBuildCommand)
```

The packaged app loads the static export from `frontend/out` and calls the
backend at `http://127.0.0.1:8000` (CORS already allows `tauri://localhost` and
`http://tauri.localhost`).

### Notes

- `icons/` holds PNG icons only. To create `.icns`/`.ico` for macOS/Windows
  installers, run `npx tauri icon src-tauri/icons/icon.png` (it regenerates the
  full set) and add the generated files to `bundle.icon`.
- The CSP in `tauri.conf.json` allows the local API, the local WebSocket and
  CoinGecko (public crypto data is fetched server-side by the API, not by the
  webview, so this is only a safety net).
- A packaged desktop build expects the API to be reachable on localhost. For a
  hosted API, rebuild the frontend with
  `NEXT_PUBLIC_API_BASE=https://your-api.example.com` and
  `NEXT_PUBLIC_WS_BASE=wss://your-api.example.com`, then widen `connect-src`.
