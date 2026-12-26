"use client";

/**
 * Screen context bridge.
 *
 * Pages publish structured context (selected asset, chart timeframe,
 * indicators, country, visualization …) through `useScreenReporter`. The
 * floating Screen Intelligence assistant reads the merged context and sends it
 * to POST /api/ai/assistant so questions like "what do you think about this?"
 * resolve to what the user is actually looking at. No screenshots are used.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";

export type ScreenContextState = {
  page?: string;
  title?: string;
  symbol?: string;
  symbols?: string[];
  timeframe?: string;
  indicators?: string[];
  country?: string;
  countries?: string[];
  indicator?: string;
  visualization?: string;
  period?: string;
  layers?: string[];
  filters?: string[];
  widgets?: string[];
  data_source?: string;
  note?: string;
};

export type ScreenPatch = Partial<ScreenContextState>;

const PAGE_NAMES: Record<string, string> = {
  "/": "Market Lounge",
  "/markets": "Markets portal",
  "/research": "Research",
  "/intelligence": "AI Brain",
  "/world": "World Monitor",
  "/visualizations": "Visualization Library",
  "/workspaces": "Personal Command Center",
  "/overview": "Market dashboards",
  "/map": "Global Market Map",
  "/news": "Headlines",
  "/calendar": "Economic calendar",
  "/terminal": "Trading terminal",
  "/portfolio": "Portfolio",
  "/risk": "Risk dashboard",
  "/live": "Live brokers",
  "/connections": "Connections Center",
  "/paper": "Paper trading",
  "/strategy": "Strategy lab",
  "/backtest": "Backtesting",
  "/watchlists": "Watchlists",
  "/playlists": "Market playlists",
  "/reports": "Reports",
  "/discover": "Market scanner",
  "/journal": "Trading journal",
  "/settings": "Settings",
};

function pageLabel(pathname: string | null): string {
  const path = pathname || "/";
  if (PAGE_NAMES[path]) return PAGE_NAMES[path];
  const first = path.replace(/^\//, "").split("/")[0];
  return first ? first.replace(/-/g, " ").replace(/\b\w/g, (m) => m.toUpperCase()) : "Avel";
}

type Store = {
  screen: ScreenContextState;
  setPatch: (owner: string, patch: ScreenPatch | null) => void;
};

const ScreenContext = createContext<Store | null>(null);

export function ScreenContextProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [patches, setPatches] = useState<Record<string, ScreenPatch>>({});

  const setPatch = useCallback((owner: string, patch: ScreenPatch | null) => {
    setPatches((prev) => {
      if (patch === null) {
        if (!(owner in prev)) return prev;
        const next = { ...prev };
        delete next[owner];
        return next;
      }
      const existing = prev[owner];
      if (existing && JSON.stringify(existing) === JSON.stringify(patch)) return prev;
      return { ...prev, [owner]: patch };
    });
  }, []);

  const screen = useMemo<ScreenContextState>(() => {
    let merged: ScreenContextState = { page: pageLabel(pathname) };
    for (const patch of Object.values(patches)) {
      for (const [key, value] of Object.entries(patch)) {
        if (value !== undefined && value !== null && value !== "" && !(Array.isArray(value) && value.length === 0)) {
          (merged as Record<string, unknown>)[key] = value;
        }
      }
    }
    return merged;
  }, [patches, pathname]);

  const value = useMemo(() => ({ screen, setPatch }), [screen, setPatch]);
  return <ScreenContext.Provider value={value}>{children}</ScreenContext.Provider>;
}

/** Read the merged screen context. Safe to call outside the provider (returns a page-only fallback). */
export function useScreenContext(): Store {
  const store = useContext(ScreenContext);
  const pathname = usePathname();
  return useMemo(
    () =>
      store ?? {
        screen: { page: pageLabel(pathname) },
        setPatch: () => undefined,
      },
    [store, pathname],
  );
}

/**
 * Publish a structured patch for this screen. The patch is registered while the
 * component is mounted and removed on unmount. Pass `null` to publish nothing.
 */
export function useScreenReporter(owner: string, patch: ScreenPatch | null): void {
  const { setPatch } = useScreenContext();
  const serialised = JSON.stringify(patch ?? null);
  useEffect(() => {
    const parsed = serialised === "null" ? null : (JSON.parse(serialised) as ScreenPatch);
    setPatch(owner, parsed);
    return () => setPatch(owner, null);
  }, [owner, serialised, setPatch]);
}

/** Short human-readable list of context chips for the assistant header. */
export function contextChips(screen: ScreenContextState): { key: string; label: string; value: string }[] {
  const chips: { key: string; label: string; value: string }[] = [];
  const add = (key: string, label: string, value: unknown) => {
    if (value === undefined || value === null || value === "") return;
    if (Array.isArray(value) && value.length === 0) return;
    chips.push({ key, label, value: Array.isArray(value) ? value.join(", ") : String(value) });
  };
  add("page", "Screen", screen.page);
  add("symbol", "Asset", screen.symbol);
  if (!screen.symbol) add("symbols", "Assets", screen.symbols);
  add("timeframe", "Timeframe", screen.timeframe);
  add("indicators", "Indicators", screen.indicators);
  add("country", "Country", screen.country);
  if (!screen.country) add("countries", "Comparing", screen.countries);
  add("indicator", "Metric", screen.indicator);
  add("visualization", "View", screen.visualization);
  add("period", "Period", screen.period);
  add("layers", "Layers", screen.layers);
  add("filters", "Filters", screen.filters);
  add("widgets", "Workspace panels", screen.widgets);
  add("data_source", "Data label", screen.data_source);
  return chips;
}
