"use client";

import { useMemo } from "react";
import { geoGraticule10, geoInterpolate, geoNaturalEarth1, geoPath, type GeoProjection } from "d3-geo";
import { feature } from "topojson-client";
import countries from "world-atlas/countries-110m.json";
import type { MapData } from "@/lib/types";

export type MapSelection = { type: "exchange" | "region" | "event"; id: string } | null;

const W = 960;
const H = 500;

const world = feature(countries as any, (countries as any).objects.countries) as any;

const CONNECTION_COLORS: Record<string, string> = {
  energy: "rgb(var(--accent-2))",
  metals: "rgb(var(--info))",
  agriculture: "rgb(var(--up))",
};

export interface MapLayers {
  exchanges: boolean;
  regions: boolean;
  connections: boolean;
  events: boolean;
}

function project(projection: GeoProjection, lat: number, lon: number): [number, number] | null {
  const p = projection([lon, lat]);
  return p ? [p[0], p[1]] : null;
}

function arcPoints(lat1: number, lon1: number, lat2: number, lon2: number): [number, number][] {
  const interp = geoInterpolate([lon1, lat1], [lon2, lat2]);
  const pts: [number, number][] = [];
  for (let i = 0; i <= 28; i += 1) pts.push(interp(i / 28) as [number, number]);
  return pts;
}

export function WorldMap({
  data,
  selection,
  onSelect,
  layers,
  reducedMotion,
}: {
  data: MapData;
  selection: MapSelection;
  onSelect: (sel: MapSelection) => void;
  layers: MapLayers;
  reducedMotion: boolean;
}) {
  const { projection, countryPaths, graticulePath, arcPaths, dots } = useMemo(() => {
    const proj = geoNaturalEarth1().fitExtent(
      [
        [8, 8],
        [W - 8, H - 8],
      ],
      world,
    );
    const pathGen = geoPath(proj);
    const paths = (world.features as any[]).map((f) => pathGen(f)).filter(Boolean) as string[];
    const grat = pathGen(geoGraticule10()) || "";
    const arcs = (data.connections || []).map((c, idx) => {
      const [lat1, lon1] = c.from;
      const [lat2, lon2] = c.to;
      const coords = arcPoints(lat1, lon1, lat2, lon2);
      const line = { type: "LineString", coordinates: coords } as any;
      const d = pathGen(line) || "";
      const mid = coords[Math.floor(coords.length / 2)];
      const midPt = project(proj, mid[1], mid[0]);
      return { id: `${idx}-${c.label}`, d, label: c.label, kind: c.kind, mid: midPt };
    });
    const markers = {
      exchanges: (data.exchanges || [])
        .map((e) => ({ ...e, pt: project(proj, e.lat, e.lon) }))
        .filter((e) => e.pt),
      regions: (data.regions || [])
        .map((r) => ({ ...r, pt: project(proj, r.lat, r.lon) }))
        .filter((r) => r.pt),
      events: (data.events || [])
        .filter((ev) => typeof ev.lat === "number" && typeof ev.lon === "number" && ev.id)
        .map((ev) => ({ ...ev, pt: project(proj, ev.lat as number, ev.lon as number) }))
        .filter((ev) => ev.pt),
    };
    return { projection: proj, countryPaths: paths, graticulePath: grat, arcPaths: arcs, dots: markers };
  }, [data]);

  void projection;

  const toggle = (type: "exchange" | "region" | "event", id: string | undefined) => {
    if (!id) return;
    if (selection && selection.type === type && selection.id === id) onSelect(null);
    else onSelect({ type, id });
  };

  const keyActivate = (fn: () => void) => (e: React.KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fn();
    }
  };

  return (
    <div className="relative w-full overflow-hidden rounded-xl border border-line bg-surface/50">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label="World map with exchanges, commodity regions, trade corridors and economic events">
        <rect x="0" y="0" width={W} height={H} fill="transparent" onClick={() => onSelect(null)} />
        <path d={graticulePath} fill="none" stroke="rgb(var(--line))" strokeOpacity="0.35" strokeWidth="0.5" pointerEvents="none" />

        <g pointerEvents="none">
          {countryPaths.map((d, i) => (
            <path key={i} d={d} fill="rgb(var(--surface-2))" stroke="rgb(var(--line))" strokeWidth="0.55" vectorEffect="non-scaling-stroke" />
          ))}
        </g>

        {/* Trade corridors (editorial reference links) */}
        {layers.connections && (
          <g pointerEvents="none">
            {arcPaths.map((arc) => (
              <g key={arc.id}>
                <path d={arc.d} fill="none" stroke={CONNECTION_COLORS[arc.kind] || "rgb(var(--muted))"} strokeOpacity="0.55" strokeWidth="1.25" strokeDasharray="4 4" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                {arc.mid && (
                  <text x={arc.mid[0]} y={arc.mid[1] - 4} textAnchor="middle" fontSize="8.5" fill="rgb(var(--muted))" style={{ fontFamily: "var(--font-inter)" }}>
                    {arc.label.split(" ")[0]}
                  </text>
                )}
                <title>{`${arc.label} — illustrative corridor, not a live flow measurement`}</title>
              </g>
            ))}
          </g>
        )}

        {/* Commodity regions (diamonds) */}
        {layers.regions &&
          dots.regions.map((r) => {
            const [x, y] = r.pt as [number, number];
            const isSel = selection?.type === "region" && selection.id === r.id;
            const size = isSel ? 6.5 : 5;
            return (
              <g
                key={r.id}
                role="button"
                tabIndex={0}
                aria-label={`Commodity region: ${r.name}, ${r.commodity}`}
                className="cursor-pointer outline-none"
                onClick={(e) => {
                  e.stopPropagation();
                  toggle("region", r.id);
                }}
                onKeyDown={keyActivate(() => toggle("region", r.id))}
              >
                {isSel && <circle cx={x} cy={y} r={13} fill="none" stroke="rgb(var(--accent-2))" strokeWidth="1.4" />}
                <rect x={x - size} y={y - size} width={size * 2} height={size * 2} transform={`rotate(45 ${x} ${y})`} fill="rgb(var(--accent-2))" fillOpacity={isSel ? 1 : 0.88} stroke="rgb(var(--surface))" strokeWidth="1.4" />
                <title>{`${r.name} — ${r.commodity}`}</title>
              </g>
            );
          })}

        {/* Economic events (small amber dots) */}
        {layers.events &&
          dots.events.map((ev) => {
            const [x, y] = ev.pt as [number, number];
            const isSel = selection?.type === "event" && selection.id === ev.id;
            return (
              <g
                key={ev.id}
                role="button"
                tabIndex={0}
                aria-label={`Economic event: ${ev.title}, ${ev.country}`}
                className="cursor-pointer outline-none"
                onClick={(e) => {
                  e.stopPropagation();
                  toggle("event", ev.id);
                }}
                onKeyDown={keyActivate(() => toggle("event", ev.id))}
              >
                {isSel && <circle cx={x} cy={y} r={9} fill="none" stroke="rgb(var(--warn))" strokeWidth="1.4" />}
                <circle cx={x} cy={y} r={isSel ? 4 : 2.8} fill="rgb(var(--warn))" fillOpacity={ev.importance === "high" ? 0.95 : 0.7} stroke="rgb(var(--surface))" strokeWidth="1" />
                <title>{`${ev.title} — ${ev.country}${ev.is_demo ? " (demo calendar entry)" : ""}`}</title>
              </g>
            );
          })}

        {/* Exchanges: circles, accent when open */}
        {layers.exchanges &&
          dots.exchanges.map((ex) => {
            const [x, y] = ex.pt as [number, number];
            const open = ex.status === "open";
            const isSel = selection?.type === "exchange" && selection.id === ex.code;
            return (
              <g
                key={ex.code}
                role="button"
                tabIndex={0}
                aria-label={`Exchange: ${ex.name}, ${ex.city} — ${open ? "open" : "closed"}`}
                className="cursor-pointer outline-none"
                onClick={(e) => {
                  e.stopPropagation();
                  toggle("exchange", ex.code);
                }}
                onKeyDown={keyActivate(() => toggle("exchange", ex.code))}
              >
                {open && !reducedMotion && <circle cx={x} cy={y} r={isSel ? 11 : 9} fill="rgb(var(--accent))" fillOpacity="0.16" className="animate-pulse-soft" />}
                {isSel && <circle cx={x} cy={y} r={12} fill="none" stroke="rgb(var(--accent))" strokeWidth="1.6" />}
                <circle cx={x} cy={y} r={isSel ? 6 : 4.6} fill={open ? "rgb(var(--accent))" : "rgb(var(--muted))"} stroke="rgb(var(--surface))" strokeWidth="1.6" />
                {open && <circle cx={x} cy={y} r={1.6} fill="rgb(var(--surface))" />}
                <circle cx={x} cy={y} r={14} fill="transparent" />
                <title>{`${ex.name} · ${ex.city} — ${open ? "Open" : "Closed"}`}</title>
              </g>
            );
          })}
      </svg>
    </div>
  );
}
