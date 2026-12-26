"use client";

import { useId, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/format";

const PALETTE = ["#C6F75A", "#FFB056", "#5B8CFF", "#FF4F87", "#8F7BFF", "#2DD4BF", "#FF7A59", "#93A6BA", "#E6ECFA", "#F2D16B"];

/* ── Sparkline ─────────────────────────────────────────────────────── */
export function Sparkline({ data, width = 84, height = 26, className = "", strokeWidth = 1.5, tone }: { data?: number[] | null; width?: number; height?: number; className?: string; strokeWidth?: number; tone?: "up" | "down" | "accent" | "muted" }) {
  const points = (data || []).filter((v) => typeof v === "number" && Number.isFinite(v));
  if (points.length < 2) return <span className={cn("num text-[11px] text-muted", className)}>—</span>;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const coords = points.map((v, i) => [(i / (points.length - 1)) * (width - 2) + 1, height - 2 - ((v - min) / span) * (height - 4)]);
  const path = coords.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const up = points[points.length - 1] >= points[0];
  const color = tone === "accent" ? "rgb(var(--accent))" : tone === "muted" ? "rgb(var(--muted))" : tone === "up" ? "rgb(var(--up))" : tone === "down" ? "rgb(var(--down))" : up ? "rgb(var(--up))" : "rgb(var(--down))";
  const gradientId = useId().replace(/:/g, "");
  const area = `${path} L${width - 1},${height} L1,${height} Z`;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className={cn("shrink-0 overflow-visible", className)} aria-hidden="true">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradientId})`} />
      <path d={path} fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/* ── Line chart (SVG, interactive) ─────────────────────────────────── */
export interface LinePoint {
  x: string | number;
  y: number;
}

export function LineChart({
  data,
  height = 240,
  color = "rgb(var(--accent))",
  fill = true,
  className = "",
  formatValue,
  formatX,
  showYAxis = true,
  yTicks = 4,
}: {
  data: LinePoint[];
  height?: number;
  color?: string;
  fill?: boolean;
  className?: string;
  formatValue?: (v: number) => string;
  formatX?: (x: string | number) => string;
  showYAxis?: boolean;
  yTicks?: number;
}) {
  const gradientId = useId().replace(/:/g, "");
  const pts = useMemo(() => data.filter((d) => Number.isFinite(d.y)), [data]);
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);
  const W = 640;
  const H = height;
  const padL = 6;
  const padR = showYAxis ? 52 : 6;
  const padT = 10;
  const padB = 22;

  if (pts.length < 2) {
    return <div className={cn("flex items-center justify-center rounded-xl border border-dashed border-line text-[12px] text-muted", className)} style={{ height }}>Not enough data to draw a chart</div>;
  }

  const ys = pts.map((p) => p.y);
  let min = Math.min(...ys);
  let max = Math.max(...ys);
  if (min === max) {
    min -= Math.abs(min) * 0.05 || 1;
    max += Math.abs(max) * 0.05 || 1;
  }
  const pad = (max - min) * 0.08;
  min -= pad;
  max += pad;
  const span = max - min;
  const xAt = (i: number) => padL + (i / (pts.length - 1)) * (W - padL - padR);
  const yAt = (y: number) => padT + (1 - (y - min) / span) * (H - padT - padB);
  const path = pts.map((p, i) => `${i === 0 ? "M" : "L"}${xAt(i).toFixed(2)},${yAt(p.y).toFixed(2)}`).join(" ");
  const area = `${path} L${xAt(pts.length - 1).toFixed(2)},${H - padB} L${padL},${H - padB} Z`;
  const fmtVal = formatValue || ((v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 2 }));
  const fmtXVal = formatX || ((x: string | number) => String(x));
  const ticks = Array.from({ length: yTicks }, (_, i) => min + (span * (i + 0.5)) / yTicks);

  const onMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const rel = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const chartX = padL + rel * (W - padL - padR) * (rect.width / rect.width);
    // convert from pixel to index using the viewBox x scale
    const vbX = padL + ((e.clientX - rect.left) / rect.width) * W;
    const t = (vbX - padL) / (W - padL - padR);
    const idx = Math.round(Math.min(1, Math.max(0, t)) * (pts.length - 1));
    void chartX;
    setHover(idx);
  };

  const active = hover !== null ? pts[Math.min(hover, pts.length - 1)] : null;
  const activeIdx = hover !== null ? Math.min(hover, pts.length - 1) : null;

  return (
    <div ref={ref} className={cn("relative w-full select-none", className)} style={{ height }} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-full w-full overflow-visible" role="img" aria-label="Line chart">
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.22" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={padL} x2={W - padR} y1={yAt(t)} y2={yAt(t)} stroke="rgb(var(--line))" strokeOpacity="0.55" strokeDasharray="2 4" strokeWidth="0.8" />
            {showYAxis && (
              <text x={W - padR + 6} y={yAt(t) + 3} fontSize="9.5" fill="rgb(var(--muted))" fontFamily="var(--font-mono)">
                {fmtVal(t)}
              </text>
            )}
          </g>
        ))}
        {fill && <path d={area} fill={`url(#${gradientId})`} />}
        <path d={path} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        <text x={padL} y={H - 6} fontSize="9.5" fill="rgb(var(--muted))" fontFamily="var(--font-mono)">{fmtXVal(pts[0].x)}</text>
        <text x={W - padR} y={H - 6} fontSize="9.5" fill="rgb(var(--muted))" textAnchor="end" fontFamily="var(--font-mono)">{fmtXVal(pts[pts.length - 1].x)}</text>
        {activeIdx !== null && active && (
          <g>
            <line x1={xAt(activeIdx)} x2={xAt(activeIdx)} y1={padT} y2={H - padB} stroke="rgb(var(--muted))" strokeOpacity="0.5" strokeWidth="0.8" strokeDasharray="3 3" />
            <circle cx={xAt(activeIdx)} cy={yAt(active.y)} r="3.4" fill={color} stroke="rgb(var(--surface))" strokeWidth="1.5" />
          </g>
        )}
      </svg>
      {active && activeIdx !== null && (
        <div
          className="glass pointer-events-none absolute top-2 z-10 rounded-lg px-2.5 py-1.5 text-[11px] leading-tight"
          style={{ left: hover !== null && hover / Math.max(1, pts.length - 1) > 0.62 ? undefined : "12%", right: hover !== null && hover / Math.max(1, pts.length - 1) > 0.62 ? "16%" : undefined }}
        >
          <div className="num font-medium text-ink">{fmtVal(active.y)}</div>
          <div className="mt-0.5 text-muted">{fmtXVal(active.x)}</div>
        </div>
      )}
    </div>
  );
}

/* ── Donut ─────────────────────────────────────────────────────────── */
export function Donut({ segments, size = 168, thickness = 16, centerLabel, centerValue, className = "" }: { segments: { label: string; value: number; color?: string }[]; size?: number; thickness?: number; centerLabel?: string; centerValue?: string; className?: string }) {
  const rows = segments.filter((s) => s.value > 0);
  const total = rows.reduce((acc, s) => acc + s.value, 0);
  const radius = (size - thickness) / 2;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  return (
    <div className={cn("flex items-center gap-5", className)}>
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden="true">
          <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="rgb(var(--surface-2))" strokeWidth={thickness} />
          {total > 0 &&
            rows.map((s, i) => {
              const frac = s.value / total;
              const dash = Math.max(0, frac * circumference - 2);
              const el = (
                <circle
                  key={s.label}
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={s.color || PALETTE[i % PALETTE.length]}
                  strokeWidth={thickness}
                  strokeLinecap="butt"
                  strokeDasharray={`${dash} ${circumference - dash}`}
                  strokeDashoffset={-offset}
                />
              );
              offset += frac * circumference;
              return el;
            })}
        </svg>
        {(centerValue || centerLabel) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
            {centerValue && <span className="num text-[15px] font-medium leading-tight text-ink">{centerValue}</span>}
            {centerLabel && <span className="mt-0.5 text-[10px] uppercase tracking-wider text-muted">{centerLabel}</span>}
          </div>
        )}
      </div>
      <ul className="min-w-0 flex-1 space-y-1.5">
        {rows.slice(0, 8).map((s, i) => (
          <li key={s.label} className="flex items-center justify-between gap-3 text-[12px]">
            <span className="flex min-w-0 items-center gap-2">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: s.color || PALETTE[i % PALETTE.length] }} />
              <span className="truncate text-muted">{s.label}</span>
            </span>
            <span className="num shrink-0 text-ink">{total > 0 ? `${((s.value / total) * 100).toFixed(1)}%` : "—"}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ── Correlation / heat cell colour helper ─────────────────────────── */
export function corrColor(value: number | null | undefined): string {
  if (value === null || value === undefined) return "rgb(var(--surface-2))";
  const v = Math.max(-1, Math.min(1, value));
  if (v >= 0) return `rgba(198, 247, 90, ${0.12 + v * 0.6})`;
  return `rgba(208, 92, 85, ${0.12 + Math.abs(v) * 0.6})`;
}

export { PALETTE };
