"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createChart, ColorType, CrosshairMode, LineStyle, type IChartApi, type ISeriesApi, type LogicalRange, type UTCTimestamp } from "lightweight-charts";
import { RotateCcw } from "lucide-react";
import type { Candle } from "@/lib/types";
import { cn, fmtNum } from "@/lib/format";

export type DrawingType = "trendline" | "hline" | "fib";
export interface Anchor {
  t: number;
  price: number;
}
export interface Drawing {
  id: string;
  type: DrawingType;
  points: Anchor[];
}
type Tool = DrawingType | null;

export const OVERLAY_CONFIG: { key: string; label: string; color: string; pane?: boolean; dashed?: boolean }[] = [
  { key: "ema20", label: "EMA 20", color: "#d2a45c" },
  { key: "ema50", label: "EMA 50", color: "#7fb2ff" },
  { key: "sma20", label: "SMA 20", color: "#8f7bff" },
  { key: "sma50", label: "SMA 50", color: "#d98b8b" },
  { key: "sma200", label: "SMA 200", color: "#a58cd9" },
  { key: "bb_upper", label: "BB upper", color: "#8c98a3", dashed: true },
  { key: "bb_middle", label: "BB mid", color: "#8c98a3" },
  { key: "bb_lower", label: "BB lower", color: "#8c98a3", dashed: true },
  { key: "vwap", label: "VWAP", color: "#e0a84a" },
  { key: "levels", label: "S/R levels", color: "#9db6c9" },
];

export const PANE_CONFIG: { key: string; label: string }[] = [
  { key: "rsi", label: "RSI 14" },
  { key: "macd", label: "MACD 12,26,9" },
];

const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];

function readPalette() {
  const cs = getComputedStyle(document.documentElement);
  const raw = (name: string, fallback: string) => (cs.getPropertyValue(name).trim() || fallback).split(/\s+/).join(",");
  return {
    accent: raw("--accent", "198,247,90"),
    accent2: raw("--accent-2", "210,164,92"),
    up: raw("--up", "70,170,133"),
    down: raw("--down", "212,98,91"),
    muted: raw("--muted", "139,151,162"),
    line: raw("--line", "32,44,57"),
    ink: raw("--ink", "227,231,228"),
    surface: raw("--surface", "16,23,31"),
    surface2: raw("--surface-2", "22,31,42"),
  };
}
type Palette = ReturnType<typeof readPalette>;
const rgba = (rgb: string, alpha = 1) => `rgba(${rgb},${alpha})`;
const uid = (prefix = "d") => `${prefix}-${Math.random().toString(36).slice(2, 9)}`;

function precisionFor(price: number | null | undefined, assetClass?: string): number {
  if (assetClass === "forex") return 4;
  const v = Math.abs(price ?? 100);
  if (v > 0 && v < 0.01) return 6;
  if (v > 0 && v < 1) return 4;
  return 2;
}

interface ChartBundle {
  main: IChartApi;
  price: ISeriesApi<"Candlestick"> | ISeriesApi<"Area">;
  overlays: Map<string, ISeriesApi<"Line">>;
  paneCharts: Record<string, IChartApi>;
}

export interface PriceChartProps {
  symbol: string;
  candles: Candle[];
  timeframe: string;
  chartType: "candles" | "line";
  overlays: string[];
  panes: string[];
  series: Record<string, { t: number; v: number }[]> | null;
  levels: { support: number[]; resistance: number[] } | null;
  drawings: Drawing[];
  onDrawingsChange: (next: Drawing[]) => void;
  colorsKey: string;
  assetClass?: string;
}

export function PriceChart({ symbol, candles, timeframe, chartType, overlays, panes, series, levels, drawings, onDrawingsChange, colorsKey, assetClass }: PriceChartProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const mainRef = useRef<HTMLDivElement | null>(null);
  const rsiRef = useRef<HTMLDivElement | null>(null);
  const macdRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bundleRef = useRef<ChartBundle | null>(null);
  const paletteRef = useRef<Palette | null>(null);
  const [tool, setTool] = useState<Tool>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const pendingRef = useRef<Anchor[]>([]);
  const hoverRef = useRef<Anchor | null>(null);
  const drawingsRef = useRef(drawings);
  drawingsRef.current = drawings;
  const toolRef = useRef<Tool>(tool);
  toolRef.current = tool;
  const precision = precisionFor(candles.length ? candles[candles.length - 1].c : null, assetClass);
  const hasRsi = panes.includes("rsi");
  const hasMacd = panes.includes("macd");
  const overlaysKey = overlays.join(",");
  const panesKey = panes.join(",");
  const seriesKey = useMemo(() => Object.keys(series || {}).join(","), [series]);

  /* ── Build charts ─────────────────────────────────────────────────── */
  useEffect(() => {
    const mainEl = mainRef.current;
    if (!mainEl || candles.length === 0) return;
    setRenderError(null);
    const pal = readPalette();
    paletteRef.current = pal;
    const bars = [...candles].sort((a, b) => a.t - b.t);
    const intraday = timeframe === "1h" || timeframe === "4h";

    const baseOptions = (withTimeAxis: boolean, interactive: boolean): any => ({
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: rgba(pal.muted),
        fontFamily: "var(--font-mono), ui-monospace, monospace",
        fontSize: 10,
      },
      grid: { vertLines: { color: rgba(pal.line, 0.45) }, horzLines: { color: rgba(pal.line, 0.45) } },
      rightPriceScale: { borderColor: rgba(pal.line, 0.8), minimumWidth: 68, scaleMargins: { top: 0.08, bottom: 0.08 } },
      leftPriceScale: { visible: false },
      timeScale: {
        borderColor: rgba(pal.line, 0.8),
        borderVisible: withTimeAxis,
        visible: withTimeAxis,
        timeVisible: intraday,
        secondsVisible: false,
        rightOffset: 4,
        minBarSpacing: 0.4,
        fixLeftEdge: false,
        lockVisibleTimeRangeOnResize: true,
      },
      crosshair: {
        mode: interactive ? CrosshairMode.Normal : CrosshairMode.Hidden,
        vertLine: { color: rgba(pal.muted, 0.55), style: LineStyle.Dashed, labelBackgroundColor: rgba(pal.surface2) },
        horzLine: { color: rgba(pal.muted, 0.55), style: LineStyle.Dashed, labelBackgroundColor: rgba(pal.surface2) },
      },
      handleScroll: interactive ? { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: false } : false,
      handleScale: interactive ? { axisPressedMouseMove: { time: true, price: false }, mouseWheel: true, pinch: true } : false,
      localization: { priceFormatter: (p: number) => fmtNum(p, precision) },
    });

    const charts: IChartApi[] = [];
    const paneCharts: Record<string, IChartApi> = {};
    let price: ISeriesApi<"Candlestick"> | ISeriesApi<"Area"> | null = null;

    try {
      const main = createChart(mainEl, baseOptions(true, true));
      charts.push(main);

      const priceFormat = { type: "price" as const, precision, minMove: 1 / 10 ** precision };
      if (chartType === "candles") {
        const s = main.addCandlestickSeries({
          upColor: rgba(pal.up),
          downColor: rgba(pal.down),
          wickUpColor: rgba(pal.up),
          wickDownColor: rgba(pal.down),
          borderVisible: false,
          priceFormat,
        });
        s.setData(bars.map((b) => ({ time: b.t as UTCTimestamp, open: b.o, high: b.h, low: b.l, close: b.c })));
        price = s;
      } else {
        const s = main.addAreaSeries({
          lineColor: rgba(pal.accent),
          topColor: rgba(pal.accent, 0.24),
          bottomColor: rgba(pal.accent, 0),
          lineWidth: 2,
          priceFormat,
          crosshairMarkerBorderColor: rgba(pal.surface),
        });
        s.setData(bars.map((b) => ({ time: b.t as UTCTimestamp, value: b.c })));
        price = s;
      }

      // Volume overlay
      const hasVolume = bars.some((b) => b.v > 0);
      if (hasVolume) {
        const vol = main.addHistogramSeries({
          priceScaleId: "",
          priceFormat: { type: "volume" },
          lastValueVisible: false,
          priceLineVisible: false,
        });
        vol.priceScale().applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
        vol.setData(
          bars.map((b) => ({
            time: b.t as UTCTimestamp,
            value: b.v,
            color: b.c >= b.o ? rgba(pal.up, 0.32) : rgba(pal.down, 0.32),
          })),
        );
      }

      // Indicator overlays on the main chart
      const overlayMap = new Map<string, ISeriesApi<"Line">>();
      if (series) {
        for (const cfg of OVERLAY_CONFIG) {
          if (!overlays.includes(cfg.key) || cfg.key === "levels") continue;
          const points = series[cfg.key];
          if (!points || points.length < 2) continue;
          const line = main.addLineSeries({
            color: cfg.color,
            lineWidth: cfg.dashed ? 1 : 2,
            lineStyle: cfg.dashed ? LineStyle.Dashed : LineStyle.Solid,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
            priceFormat,
          });
          line.setData(points.map((p) => ({ time: p.t as UTCTimestamp, value: p.v })));
          overlayMap.set(cfg.key, line);
        }
      }

      // Deterministic support / resistance price lines from the indicator pack
      if (overlays.includes("levels") && levels) {
        for (const s of (levels.support || []).slice(-2)) {
          price.createPriceLine({ price: s, color: rgba(pal.up, 0.75), lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "S" });
        }
        for (const r of (levels.resistance || []).slice(-2)) {
          price.createPriceLine({ price: r, color: rgba(pal.down, 0.75), lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "R" });
        }
      }

      // RSI pane
      if (hasRsi && series && rsiRef.current && (series.rsi14 || []).length > 1) {
        const c = createChart(rsiRef.current, baseOptions(false, false));
        charts.push(c);
        paneCharts.rsi = c;
        c.applyOptions({ rightPriceScale: { borderColor: rgba(pal.line, 0.8), minimumWidth: 68, scaleMargins: { top: 0.16, bottom: 0.16 } }, timeScale: { visible: false, rightOffset: 4 }, crosshair: { mode: CrosshairMode.Normal } });
        const line = c.addLineSeries({ color: "#a58cd9", lineWidth: 2, priceLineVisible: false, lastValueVisible: true, priceFormat: { type: "price", precision: 1, minMove: 0.1 } });
        line.setData(series.rsi14.map((p) => ({ time: p.t as UTCTimestamp, value: p.v })));
        line.createPriceLine({ price: 70, color: rgba(pal.down, 0.7), lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "70" });
        line.createPriceLine({ price: 30, color: rgba(pal.up, 0.7), lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "30" });
        line.createPriceLine({ price: 50, color: rgba(pal.muted, 0.45), lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false, title: "" });
        c.timeScale().setVisibleLogicalRange({ from: bars.length - 90, to: bars.length + 3 });
      }

      // MACD pane
      if (hasMacd && series && macdRef.current && (series.macd || []).length > 1) {
        const c = createChart(macdRef.current, baseOptions(false, false));
        charts.push(c);
        paneCharts.macd = c;
        c.applyOptions({ rightPriceScale: { borderColor: rgba(pal.line, 0.8), minimumWidth: 68, scaleMargins: { top: 0.14, bottom: 0.14 } }, timeScale: { visible: false, rightOffset: 4 } });
        const hist = c.addHistogramSeries({ priceFormat: { type: "price", precision, minMove: 1 / 10 ** precision }, priceLineVisible: false, lastValueVisible: false });
        hist.setData((series.macd_hist || []).map((p) => ({ time: p.t as UTCTimestamp, value: p.v, color: p.v >= 0 ? rgba(pal.up, 0.6) : rgba(pal.down, 0.6) })));
        const macdLine = c.addLineSeries({ color: "#7fb2ff", lineWidth: 2, priceLineVisible: false, lastValueVisible: false, priceFormat: { type: "price", precision, minMove: 1 / 10 ** precision } });
        macdLine.setData((series.macd || []).map((p) => ({ time: p.t as UTCTimestamp, value: p.v })));
        const signalLine = c.addLineSeries({ color: "#d2a45c", lineWidth: 2, priceLineVisible: false, lastValueVisible: false, priceFormat: { type: "price", precision, minMove: 1 / 10 ** precision } });
        signalLine.setData((series.macd_signal || []).map((p) => ({ time: p.t as UTCTimestamp, value: p.v })));
      }

      if (!price) throw new Error("Price series could not be created");
      bundleRef.current = { main, price, overlays: overlayMap, paneCharts };

      // Keep every pane aligned to the main chart's visible logical range
      const allCharts = [main, ...Object.values(paneCharts)];
      let syncing = false;
      const sync = (source: IChartApi, range: LogicalRange | null) => {
        if (!range || syncing) return;
        syncing = true;
        for (const other of allCharts) {
          if (other === source) continue;
          try {
            other.timeScale().setVisibleLogicalRange(range);
          } catch {
            /* ignore */
          }
        }
        requestAnimationFrame(() => {
          syncing = false;
        });
      };
      allCharts.forEach((c) => c.timeScale().subscribeVisibleLogicalRangeChange((range) => sync(c, range)));

      // Show a recent window by default (about 140 bars) instead of every bar squeezed in
      const initialFrom = Math.max(0, bars.length - 140);
      main.timeScale().setVisibleLogicalRange({ from: initialFrom, to: bars.length + 4 });
      for (const c of Object.values(paneCharts)) c.timeScale().setVisibleLogicalRange({ from: initialFrom, to: bars.length + 4 });
    } catch (err: any) {
      setRenderError(err?.message || "The chart could not be rendered in this browser.");
    }

    return () => {
      bundleRef.current = null;
      for (const c of charts) {
        try {
          c.remove();
        } catch {
          /* ignore */
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candles, timeframe, chartType, overlaysKey, panesKey, seriesKey, colorsKey, precision, symbol]);

  // Reset in-progress drawings when the instrument or timeframe changes
  useEffect(() => {
    pendingRef.current = [];
    hoverRef.current = null;
    setTool(null);
  }, [symbol, timeframe]);

  /* ── Drawing canvas ───────────────────────────────────────────────── */
  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    const bundle = bundleRef.current;
    const pal = paletteRef.current;
    if (!canvas || !wrap || !bundle || !pal) return;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    if (w < 10 || h < 10) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const timeScale = bundle.main.timeScale();
    const xOf = (t: number): number | null => {
      const x = timeScale.timeToCoordinate(t as UTCTimestamp);
      return x === null || x === undefined || !Number.isFinite(x) ? null : x;
    };
    const yOf = (price: number): number | null => {
      const y = bundle.price.priceToCoordinate(price);
      return y === null || y === undefined || !Number.isFinite(y) ? null : y;
    };
    const label = (text: string, x: number, y: number, bg: string, fg: string) => {
      ctx.font = '600 10px var(--font-mono), ui-monospace, monospace';
      const tw = ctx.measureText(text).width;
      const padX = 5;
      const bw = tw + padX * 2;
      const bh = 17;
      const bx = Math.min(Math.max(2, x), w - bw - 2);
      const by = Math.min(Math.max(2, y - bh / 2), h - bh - 2);
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(bx, by, bw, bh, 4) : ctx.rect(bx, by, bw, bh);
      ctx.fill();
      ctx.fillStyle = fg;
      ctx.textBaseline = "middle";
      ctx.fillText(text, bx + padX, by + bh / 2 + 0.5);
    };

    const drawOne = (d: Drawing, preview = false) => {
      const pts = d.points;
      if (!pts.length) return;
      ctx.save();
      ctx.globalAlpha = preview ? 0.75 : 1;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([]);

      if (d.type === "hline") {
        const y = yOf(pts[0].price);
        if (y === null) {
          ctx.restore();
          return;
        }
        ctx.strokeStyle = rgba(pal.accent2, 0.95);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
        label(`HL ${fmtNum(pts[0].price, precision)}`, w - 110, y, rgba(pal.accent2), `rgb(${pal.surface})`);
      } else if (d.type === "trendline") {
        if (pts.length < 2) {
          ctx.restore();
          return;
        }
        const x1 = xOf(pts[0].t);
        const y1 = yOf(pts[0].price);
        const x2 = xOf(pts[1].t);
        const y2 = yOf(pts[1].price);
        if (x1 === null || y1 === null || x2 === null || y2 === null) {
          ctx.restore();
          return;
        }
        ctx.strokeStyle = rgba(pal.accent, 0.95);
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.fillStyle = rgba(pal.accent);
        for (const [px, py] of [[x1, y1], [x2, y2]]) {
          ctx.beginPath();
          ctx.arc(px, py, 3, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (d.type === "fib") {
        if (pts.length < 2) {
          ctx.restore();
          return;
        }
        const x1 = xOf(pts[0].t);
        const x2 = xOf(pts[1].t);
        if (x1 === null || x2 === null) {
          ctx.restore();
          return;
        }
        const left = Math.max(0, Math.min(x1, x2));
        const right = Math.min(w, Math.max(x1, x2));
        const base = Math.min(pts[0].price, pts[1].price);
        const span = Math.abs(pts[1].price - pts[0].price);
        if (span <= 0) {
          ctx.restore();
          return;
        }
        // Shaded band between the two anchors
        const yTop = yOf(Math.max(pts[0].price, pts[1].price));
        const yBot = yOf(base);
        if (yTop !== null && yBot !== null) {
          ctx.fillStyle = rgba(pal.accent, 0.05);
          ctx.fillRect(left, yTop, right - left, yBot - yTop);
        }
        for (let i = 0; i < FIB_LEVELS.length; i += 1) {
          const level = FIB_LEVELS[i];
          const price = base + span * level;
          const y = yOf(price);
          if (y === null) continue;
          ctx.strokeStyle = i === 0 || i === FIB_LEVELS.length - 1 ? rgba(pal.accent, 0.9) : rgba(pal.accent, 0.55);
          ctx.setLineDash(i === 0 || i === FIB_LEVELS.length - 1 ? [] : [4, 3]);
          ctx.beginPath();
          ctx.moveTo(left, y);
          ctx.lineTo(right, y);
          ctx.stroke();
          ctx.setLineDash([]);
          label(`${(level * 100).toFixed(1)}%  ${fmtNum(price, precision)}`, right + 6, y, rgba(pal.surface2, 0.92), `rgb(${pal.ink})`);
        }
      }
      ctx.restore();
    };

    const committed = drawingsRef.current || [];
    for (const d of committed) drawOne(d, false);

    const pending = pendingRef.current;
    if (pending.length === 1) {
      const anchor = hoverRef.current;
      if (anchor) {
        const previewType = toolRef.current;
        if (previewType === "trendline" || previewType === "fib") drawOne({ id: "preview", type: previewType, points: [pending[0], anchor] }, true);
      }
    }
  }, [precision]);

  useEffect(() => {
    let raf = 0;
    const loop = () => {
      draw();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [draw, colorsKey]);

  const eventToAnchor = (e: React.PointerEvent<HTMLCanvasElement>): Anchor | null => {
    const wrap = wrapRef.current;
    const bundle = bundleRef.current;
    if (!wrap || !bundle) return null;
    const rect = wrap.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const rawTime = bundle.main.timeScale().coordinateToTime(x);
    const price = bundle.price.coordinateToPrice(y);
    if (rawTime === null || price === null || price === undefined || typeof rawTime !== "number" || !Number.isFinite(price)) return null;
    return { t: Math.round(rawTime), price: Math.round(price * 1e6) / 1e6 };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!tool) return;
    e.preventDefault();
    const anchor = eventToAnchor(e);
    if (!anchor) return;
    if (tool === "hline") {
      onDrawingsChange([...(drawings || []), { id: uid(), type: "hline", points: [anchor] }]);
      pendingRef.current = [];
      setTool(null);
      return;
    }
    const next = [...pendingRef.current, anchor];
    if (next.length >= 2) {
      onDrawingsChange([...(drawings || []), { id: uid(), type: tool, points: [next[0], next[1]] }]);
      pendingRef.current = [];
      setTool(null);
    } else {
      pendingRef.current = next;
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!tool) return;
    hoverRef.current = eventToAnchor(e);
  };

  useEffect(() => {
    if (!tool) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        pendingRef.current = [];
        setTool(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tool]);

  const pickTool = (next: Tool) => {
    pendingRef.current = [];
    setTool((cur) => (cur === next ? null : next));
  };

  const activeOverlays = OVERLAY_CONFIG.filter((c) => overlays.includes(c.key) && (c.key === "levels" || (series && (series[c.key] || []).length > 1)));

  return (
    <div>
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-h-[22px] flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-muted">
          {activeOverlays.map((c) => (
            <span key={c.key} className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-3 rounded-full" style={{ background: c.color }} />
              {c.label}
            </span>
          ))}
          {chartType === "candles" && <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-up" /> Volume</span>}
        </div>
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Drawing tools">
          <span className="mr-1 hidden text-[10px] uppercase tracking-[0.14em] text-muted/80 sm:inline">Draw</span>
          {([
            { id: null, label: "Cursor" },
            { id: "trendline", label: "Trendline" },
            { id: "hline", label: "H-line" },
            { id: "fib", label: "Fib" },
          ] as { id: Tool; label: string }[]).map((t) => (
            <button
              key={t.label}
              type="button"
              onClick={() => pickTool(t.id)}
              aria-pressed={tool === t.id}
              className={cn("rounded-md border px-2 py-1 text-[11px] font-medium transition-colors", tool === t.id ? "border-accent/50 bg-accent/12 text-accent" : "border-line/80 bg-surface/50 text-muted hover:text-ink")}
            >
              {t.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => { pendingRef.current = []; setTool(null); onDrawingsChange([]); }}
            disabled={drawings.length === 0}
            className="inline-flex items-center gap-1 rounded-md border border-line/80 bg-surface/50 px-2 py-1 text-[11px] font-medium text-muted transition-colors hover:text-down disabled:opacity-40"
            title="Clear all drawings on this chart"
          >
            <RotateCcw size={11} /> Clear{drawings.length ? ` (${drawings.length})` : ""}
          </button>
        </div>
      </div>

      {tool && (
        <p className="mb-2 rounded-lg border border-accent/25 bg-accent/[0.06] px-3 py-1.5 text-[11.5px] leading-snug text-ink/85">
          {tool === "hline" && "Click a price level to place a horizontal line."}
          {tool === "trendline" && (pendingRef.current.length === 0 ? "Click the first anchor point of the trendline." : "Click the second anchor point. Press Esc to cancel.")}
          {tool === "fib" && (pendingRef.current.length === 0 ? "Click the first anchor point of the Fibonacci retracement." : "Click the second anchor point. Press Esc to cancel.")}
          <span className="ml-2 text-muted">Drawings are saved to this symbol and timeframe in your layout.</span>
        </p>
      )}

      {renderError ? (
        <div className="flex h-[320px] flex-col items-center justify-center gap-2 rounded-xl border border-down/25 bg-down/5 px-4 text-center text-[13px] text-muted">
          <p className="text-ink">Chart unavailable</p>
          <p>{renderError}</p>
        </div>
      ) : (
        <>
          <div ref={wrapRef} className="relative touch-none overflow-hidden rounded-xl">
            <div ref={mainRef} className="h-[400px] w-full md:h-[480px]" aria-label={`${symbol} ${timeframe} price chart`} />
            <canvas
              ref={canvasRef}
              className={cn("absolute inset-0 z-10 h-full w-full", tool ? "cursor-crosshair" : "pointer-events-none")}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerLeave={() => { hoverRef.current = null; }}
            />
          </div>

          {hasRsi && (series?.rsi14?.length || 0) > 1 && (
            <div className="relative mt-1.5 overflow-hidden rounded-xl border border-line/60 bg-surface/25">
              <span className="pointer-events-none absolute left-2.5 top-2 z-10 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">RSI 14 · 70 / 30</span>
              <div ref={rsiRef} className="h-[124px] w-full" aria-hidden="true" />
            </div>
          )}
          {hasMacd && (series?.macd?.length || 0) > 1 && (
            <div className="relative mt-1.5 overflow-hidden rounded-xl border border-line/60 bg-surface/25">
              <span className="pointer-events-none absolute left-2.5 top-2 z-10 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">MACD 12,26,9</span>
              <div ref={macdRef} className="h-[124px] w-full" aria-hidden="true" />
            </div>
          )}
        </>
      )}
    </div>
  );
}
