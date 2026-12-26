"use client";

/** Mini Global Pulse — compact World Monitor globe (indices 1D move + open sessions). */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import EarthBody from "@/components/earth/EarthBody";
import { useApi } from "@/lib/hooks";
import { useScreenReporter } from "@/lib/screen";
import type { VizPageProps, VizPalette, VizSettings } from "@/lib/viz/types";
import { DataStatusChip, VizSurface, type VizExplainPrompt } from "@/components/viz/engine/VizSurface";
import { VizCanvas } from "@/components/viz/engine/VizCanvas";
import { seededRandom } from "@/components/viz/engine/glow";
import { VIZ_PALETTES, motionFactor } from "@/lib/viz/presets";
import {
  formatPct,
  latLonToVec3,
  type WorldCountry,
  type WorldOverview,
} from "@/components/world/worldData";
import { cn } from "@/lib/format";
import { LegendDots, MiniError, MiniLoading, OverlayCard } from "./miniShared";

/* ── 3D scene pieces ──────────────────────────────────────────────────────── */

function Stars() {
  const geometry = useMemo(() => {
    const rand = seededRandom(4242);
    const count = 220;
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      const u = rand() * 2 - 1;
      const theta = rand() * Math.PI * 2;
      const r = 7 + rand() * 10;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      arr[i * 3] = Math.cos(theta) * s * r;
      arr[i * 3 + 1] = u * r;
      arr[i * 3 + 2] = Math.sin(theta) * s * r;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3));
    return g;
  }, []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <points geometry={geometry} frustumCulled={false}>
      <pointsMaterial color="#bcd2ea" size={0.08} sizeAttenuation transparent opacity={0.55} depthWrite={false} toneMapped={false} />
    </points>
  );
}

function Marker({
  country,
  selected,
  palette,
  onSelect,
}: {
  country: WorldCountry;
  selected: boolean;
  palette: VizPalette;
  onSelect: (code: string) => void;
}) {
  const camera = useThree((s) => s.camera);
  const change = country.index?.change_pct ?? null;
  const open = country.session?.status === "open";
  const pos = useMemo(() => latLonToVec3(country.lat, country.lon, 1.012), [country.lat, country.lon]);
  const quaternion = useMemo(
    () => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...pos).normalize()),
    [pos],
  );
  const color = change === null ? palette.neutral : change > 0 ? palette.up : change < 0 ? palette.down : palette.neutral;
  const mag = Math.min(1, Math.abs(change ?? 0) / 2);
  const core = selected ? 0.026 : 0.014 + 0.012 * mag;

  const facing = () => {
    const world = new THREE.Vector3(...pos);
    const normal = world.clone().normalize();
    return normal.dot(camera.position.clone().sub(world).normalize()) > 0.04;
  };

  return (
    <group>
      <mesh position={pos} renderOrder={4}>
        <sphereGeometry args={[core, 12, 12]} />
        <meshBasicMaterial color={selected ? "#ffffff" : color} transparent opacity={selected ? 0.98 : 0.9} toneMapped={false} />
      </mesh>
      {(selected || open) && (
        <mesh position={pos} quaternion={quaternion} renderOrder={3}>
          <ringGeometry args={[core * 2.1, core * 2.65, 28]} />
          <meshBasicMaterial
            color={selected ? palette.ink : "#ffb056"}
            transparent
            opacity={selected ? 0.9 : 0.8}
            side={THREE.DoubleSide}
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      )}
      <mesh
        position={pos}
        renderOrder={6}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          if (!facing()) return;
          e.stopPropagation();
          onSelect(country.code);
        }}
      >
        <sphereGeometry args={[0.078, 8, 8]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
      </mesh>
    </group>
  );
}

function OrbitRing({ palette, settings, reducedMotion }: { palette: VizPalette; settings: VizSettings; reducedMotion: boolean }) {
  const ref = useRef<THREE.Group>(null);
  const motion = motionFactor(settings, reducedMotion);
  useFrame((_, dt) => {
    if (!ref.current || motion <= 0) return;
    ref.current.rotation.z += Math.min(dt, 0.05) * 0.05 * motion * settings.speed;
  });
  return (
    <group ref={ref} rotation={[1.15, 0.2, 0]}>
      <mesh>
        <torusGeometry args={[1.31, 0.0035, 6, 96]} />
        <meshBasicMaterial color={palette.accent} transparent opacity={0.26} toneMapped={false} />
      </mesh>
      <mesh position={[1.31, 0, 0]}>
        <sphereGeometry args={[0.017, 10, 10]} />
        <meshBasicMaterial color={palette.accent2} toneMapped={false} />
      </mesh>
    </group>
  );
}

function MiniGlobeScene({
  countries,
  selectedCode,
  onSelect,
  settings,
  reducedMotion,
  active,
  resetSignal,
}: {
  countries: WorldCountry[];
  selectedCode: string | null;
  onSelect: (code: string) => void;
  settings: VizSettings;
  reducedMotion: boolean;
  active: boolean;
  resetSignal: number;
}) {
  const palette = VIZ_PALETTES[settings.palette];

  return (
    <VizCanvas
      settings={settings}
      reducedMotion={reducedMotion}
      active={active}
      resetSignal={resetSignal}
      cameraPosition={[0, 0.5, 3.0]}
      fov={38}
      orbit={{
        minDistance: 1.9,
        maxDistance: 4.8,
        minPolarAngle: 0.35,
        maxPolarAngle: 2.55,
        rotateSpeed: 0.55,
        zoomSpeed: 0.6,
        autoRotateSpeed: 0.5,
      }}
    >
      <Stars />
      <group>
        <EarthBody
          compact
          active={active}
          reducedMotion={reducedMotion}
          rimColor={palette.accent}
          cloudOpacity={0.72}
        />
        {countries.map((c) => (
          <Marker key={c.code} country={c} selected={c.code === selectedCode} palette={palette} onSelect={onSelect} />
        ))}
        <OrbitRing palette={palette} settings={settings} reducedMotion={reducedMotion} />
      </group>
    </VizCanvas>
  );
}

/* ── Widget ───────────────────────────────────────────────────────────────── */

export function MiniGlobe({ compact = false, initialSymbol, onSymbolChange, className }: VizPageProps) {
  const { data, loading, error, refetch } = useApi<WorldOverview>("/api/world/overview", [], { refreshMs: 60000 });
  const [selectedCode, setSelectedCode] = useState<string>("US");
  const lastFollowed = useRef<string | null>(null);

  const countries = useMemo(() => data?.countries ?? [], [data]);
  const selected = useMemo(() => countries.find((c) => c.code === selectedCode) ?? null, [countries, selectedCode]);

  // Follow the workspace asset when it maps to a country index (e.g. SPX -> US).
  // Only runs when the incoming symbol changes, so a manual pick is kept on data refresh.
  useEffect(() => {
    if (!data || !initialSymbol || lastFollowed.current === initialSymbol) return;
    const sym = initialSymbol.toUpperCase();
    const hit = data.countries.find((c) => c.code === sym || c.index?.symbol === sym);
    if (hit) {
      lastFollowed.current = initialSymbol;
      setSelectedCode(hit.code);
    }
  }, [data, initialSymbol]);

  const selectCountry = useCallback(
    (code: string) => {
      setSelectedCode(code);
      const c = data?.countries.find((x) => x.code === code);
      if (c?.index?.symbol && onSymbolChange) onSymbolChange(c.index.symbol);
    },
    [data, onSymbolChange],
  );

  const change = selected?.index?.change_pct ?? null;
  const changeColor = change === null ? "#dbe5ed" : change > 0 ? "#b8f24a" : change < 0 ? "#ff5c8f" : "#dbe5ed";

  useScreenReporter(
    "viz-mini-globe",
    useMemo(
      () => ({
        visualization: "Mini Global Pulse (compact globe)",
        country: selected?.name,
        indicator: "Market performance (1D)",
        period: "Latest session",
        layers: ["Index 1D markers", "Open-session ring"],
        data_source: data?.data_status?.label,
      }),
      [selected?.name, data?.data_status?.label],
    ),
  );

  const explainPrompts: VizExplainPrompt[] = useMemo(
    () => [
      {
        label: "Explain what I am seeing",
        prompt: `Explain the Mini Global Pulse globe. The selected country is ${selected ? `${selected.name} (${selected.index?.symbol ?? "no tracked index"})` : "none"}, markers show each country's main index 1-day move, and a gold ring marks an open exchange session. Which moves stand out and why?`,
      },
      {
        label: "Which countries are moving most?",
        prompt: "Using World Monitor country data, which economies show the strongest index moves today and what might explain them? Note when data is demo or unavailable.",
      },
    ],
    [selected],
  );

  const fallback = data ? (
    <div className="grid h-full grid-cols-1 gap-1 overflow-auto p-2.5">
      {data.countries
        .slice()
        .sort((a, b) => Math.abs(b.index?.change_pct ?? -1) - Math.abs(a.index?.change_pct ?? -1))
        .slice(0, 8)
        .map((c) => (
          <button
            key={c.code}
            type="button"
            onClick={() => selectCountry(c.code)}
            className={cn(
              "flex items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-left text-[11px] transition-colors",
              c.code === selectedCode ? "border-[#c6f75a]/50 bg-[#c6f75a]/10 text-white" : "border-white/10 bg-white/[0.03] text-[#dbe5ed] hover:border-white/25",
            )}
          >
            <span className="truncate font-medium">{c.name}</span>
            <span className="num shrink-0 text-[10.5px] text-[#9fb2c3]">{formatPct(c.index?.change_pct)}</span>
          </button>
        ))}
    </div>
  ) : null;

  return (
    <div className={cn(compact ? "h-full min-h-0" : "", className)}>
      <VizSurface
        vizId="mini-globe"
        title="Mini Global Pulse"
        kicker="Compact 3D · World Monitor"
        compact={compact}
        stageClassName={compact ? undefined : "h-[440px] sm:h-[520px]"}
        meta={<DataStatusChip status={data?.data_status} compact />}
        explainPrompts={explainPrompts}
        fallback={fallback}
      >
        {({ settings, reducedMotion, active, resetSignal }) => (
          <div className="relative h-full w-full">
            {loading && !data ? (
              <MiniLoading label="Loading world snapshot…" />
            ) : error && !data ? (
              <MiniError message={error} onRetry={refetch} />
            ) : data && countries.length > 0 ? (
              <>
                <MiniGlobeScene
                  countries={countries}
                  selectedCode={selectedCode}
                  onSelect={selectCountry}
                  settings={settings}
                  reducedMotion={reducedMotion}
                  active={active}
                  resetSignal={resetSignal}
                />
                {selected && (
                  <div className="pointer-events-none absolute left-2 top-2 z-20 max-w-[68%]">
                    <OverlayCard>
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[11.5px] font-medium">{selected.name}</span>
                        {selected.session?.status === "open" && (
                          <span className="shrink-0 rounded-full border border-[#ffb056]/35 px-1.5 text-[9px] leading-4 text-[#ffb056]">Open</span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
                        <span className="num text-[12.5px]" style={{ color: changeColor }}>{formatPct(change)}</span>
                        <span className="text-[9.5px] text-[#8fa5b8]">{selected.index?.symbol ?? "no index"} · 1D</span>
                      </div>
                    </OverlayCard>
                  </div>
                )}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 bg-gradient-to-t from-black/55 to-transparent px-2.5 pb-1.5 pt-5">
                  <LegendDots
                    items={[
                      { color: VIZ_PALETTES[settings.palette].up, label: "Index up" },
                      { color: VIZ_PALETTES[settings.palette].down, label: "Down" },
                      { color: "#ffb056", label: "Session open" },
                    ]}
                  />
                </div>
              </>
            ) : data ? (
              <MiniError message="No country data in this snapshot." onRetry={refetch} />
            ) : null}
          </div>
        )}
      </VizSurface>
    </div>
  );
}

export default MiniGlobe;
