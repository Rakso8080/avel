"use client";

/**
 * Sector Rotation Universe — 3D quadrant arena (React Three Fiber).
 *
 * Every visual maps to real values from GET /api/viz/sectors:
 *   - tower position: x = 1-month relative strength vs the benchmark,
 *     z = momentum change (1M RS minus 1W RS; positive momentum is far/top),
 *   - tower height: equal-weight 1-month sector return (negative returns hang
 *     below the glass zero plane),
 *   - colour: RRG quadrant or 1-day move, depending on the selected mode.
 *
 * The floor, quadrant captions, grid, starfield and glow sprites are restrained
 * stage dressing. Nothing animates unless real data or user interaction drives
 * it: bars grow in once, the selected tower pulses gently while motion is on.
 */
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { Html, RoundedBox } from "@react-three/drei";
import { VizCanvas } from "@/components/viz/engine/VizCanvas";
import { makeGlowTexture, seededRandom } from "@/components/viz/engine/glow";
import { buildStarGeometry, createStarMaterial } from "@/components/viz/engine/particles";
import { VIZ_PALETTES, materialProps, motionFactor, qualitySpec } from "@/lib/viz/presets";
import type { SectorsResponse, VizPalette, VizSettings } from "@/lib/viz/types";
import {
  QUADRANT_INFO,
  TOWER_D,
  TOWER_W,
  X_RANGE,
  Z_RANGE,
  buildSectorLayout,
  quadrantColour,
  sectorColour,
  signedPct,
  type ColourMode,
  type LaidOutSector,
  type QuadrantId,
} from "./layout";

export type SectorRotationSceneProps = {
  data: SectorsResponse;
  settings: VizSettings;
  reducedMotion: boolean;
  active: boolean;
  resetSignal: number;
  compact: boolean;
  colourMode: ColourMode;
  selectedSector: string | null;
  hoveredSector: string | null;
  onHover: (sector: string | null) => void;
  onSelect: (sector: string | null) => void;
};

type SurfaceProps = {
  metalness: number;
  roughness: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  transparent?: boolean;
  opacity?: number;
  envMapIntensity?: number;
};

function surfaceProps(settings: VizSettings): SurfaceProps {
  return materialProps(settings.material) as SurfaceProps;
}

/** Quadrant floor positions. With z = −momentum, positive momentum sits at −z (far/top). */
const QUADRANT_LAYOUT: { q: Exclude<QuadrantId, "Unknown">; x: number; z: number; labelX: number; labelZ: number }[] = [
  { q: "Leading", x: 2.42, z: -1.98, labelX: 2.92, labelZ: -2.78 },
  { q: "Weakening", x: 2.42, z: 1.98, labelX: 2.92, labelZ: 2.78 },
  { q: "Improving", x: -2.42, z: -1.98, labelX: -2.92, labelZ: -2.78 },
  { q: "Lagging", x: -2.42, z: 1.98, labelX: -2.92, labelZ: 2.78 },
];

const LABEL_SHADOW = { textShadow: "0 1px 8px rgba(0,0,0,0.65)" } as const;

/* ── Stage dressing ───────────────────────────────────────────────────────── */

function Starfield({ settings, palette }: { settings: VizSettings; palette: VizPalette }) {
  const time = useMemo(() => ({ value: 0 }), []);
  const geometry = useMemo(() => {
    const detail = qualitySpec(settings.quality).detail;
    const density = Math.min(1.4, Math.max(0.4, settings.particleDensity));
    const count = Math.round(900 * detail * density);
    const rand = seededRandom(492071);
    const tints = ["#dfeaff", "#b9d2ff", "#ffffff", "#ffe8c9"];
    const arr: { p: [number, number, number]; color: string; size: number; phase: number }[] = [];
    for (let i = 0; i < count; i += 1) {
      const u = rand() * 2 - 1;
      const theta = rand() * Math.PI * 2;
      const radius = 18 + rand() * 22;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      arr.push({
        p: [Math.cos(theta) * s * radius, u * radius * 0.62 + 4, Math.sin(theta) * s * radius - 8],
        color: rand() > 0.7 ? tints[Math.floor(rand() * tints.length)] : palette.cool,
        size: 1.0 + Math.pow(rand(), 3.0) * 3.2,
        phase: rand() * Math.PI * 2,
      });
    }
    return buildStarGeometry(arr);
  }, [settings.quality, settings.particleDensity, palette.cool]);
  const material = useMemo(() => createStarMaterial(time, 1.6, 0.68), [time]);
  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );
  useFrame((_, delta) => {
    time.value += Math.min(delta, 0.05);
  });
  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={-2} />;
}

function Floor({
  palette,
  benchmark,
  settings,
  compact,
  maxRS,
  maxMom,
}: {
  palette: VizPalette;
  benchmark: string;
  settings: VizSettings;
  compact: boolean;
  maxRS: number;
  maxMom: number;
}) {
  const grid = useMemo(() => {
    const pts: number[] = [];
    const xMax = 4.8;
    const zMin = -4.0;
    const zMax = 4.0;
    const step = 0.8;
    for (let x = -xMax; x <= xMax + 0.001; x += step) pts.push(x, 0, zMin, x, 0, zMax);
    for (let z = zMin; z <= zMax + 0.001; z += step) pts.push(-xMax, 0, z, xMax, 0, z);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, []);

  const axes = useMemo(() => {
    const pts = [-4.8, 0, 0, 4.8, 0, 0, 0, 0, -4.0, 0, 0, 4.0];
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, []);

  useEffect(
    () => () => {
      grid.dispose();
      axes.dispose();
    },
    [grid, axes],
  );

  const showLabels = settings.showLabels;
  const extent = (text: string, position: [number, number, number]) => (
    <Html position={position} center zIndexRange={[4, 0]} style={{ pointerEvents: "none" }}>
      <span className="pointer-events-none num select-none whitespace-nowrap text-[8.5px] text-[#8fa5b8]" style={LABEL_SHADOW} aria-hidden="true">
        {text}
      </span>
    </Html>
  );

  return (
    <group>
      {/* Glass zero plane: translucent so negative-return bars stay readable below it. */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.02, 0]} renderOrder={-4}>
        <planeGeometry args={[10.8, 9.0]} />
        <meshPhysicalMaterial color="#07111f" transparent opacity={0.4} roughness={0.32} metalness={0.35} depthWrite={false} />
      </mesh>

      {/* Quadrant tints (same colours as the colour legend) */}
      {QUADRANT_LAYOUT.map((t) => (
        <mesh key={t.q} rotation={[-Math.PI / 2, 0, 0]} position={[t.x, 0.002, t.z]} renderOrder={-3}>
          <planeGeometry args={[4.5, 3.65]} />
          <meshBasicMaterial
            color={quadrantColour(t.q, palette)}
            transparent
            opacity={0.05}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            side={THREE.DoubleSide}
            toneMapped={false}
          />
        </mesh>
      ))}

      <lineSegments geometry={grid} renderOrder={-2} frustumCulled={false}>
        <lineBasicMaterial color={palette.cool} transparent opacity={0.15} depthWrite={false} toneMapped={false} />
      </lineSegments>
      <lineSegments geometry={axes} renderOrder={-1} frustumCulled={false}>
        <lineBasicMaterial color={palette.accent} transparent opacity={0.38} depthWrite={false} toneMapped={false} />
      </lineSegments>

      {showLabels &&
        QUADRANT_LAYOUT.map((t) => {
          const info = QUADRANT_INFO[t.q];
          return (
            <Html key={`label-${t.q}`} position={[t.labelX, 0.04, t.labelZ]} center zIndexRange={[5, 0]} style={{ pointerEvents: "none" }}>
              <div className="pointer-events-none select-none text-center" style={compact ? { transform: "scale(0.82)" } : undefined} aria-hidden="true">
                <p className="whitespace-nowrap text-[9px] font-semibold uppercase tracking-[0.22em]" style={{ color: quadrantColour(t.q, palette), ...LABEL_SHADOW }}>
                  {info.name}
                </p>
                {!compact && <p className="mt-0.5 whitespace-nowrap text-[8px] tracking-[0.05em] text-[#93a6ba]/85">{info.signs}</p>}
              </div>
            </Html>
          );
        })}

      {showLabels && !compact && (
        <>
          <Html position={[0, 0.04, 4.66]} center zIndexRange={[4, 0]} style={{ pointerEvents: "none" }}>
            <p className="pointer-events-none select-none whitespace-nowrap text-[8.5px] font-medium uppercase tracking-[0.16em] text-[#9fb2c3]" style={LABEL_SHADOW} aria-hidden="true">
              Relative strength vs {benchmark} · 1M →
            </p>
          </Html>
          <Html position={[-5.05, 0.04, 0]} center zIndexRange={[4, 0]} style={{ pointerEvents: "none" }}>
            <p className="pointer-events-none select-none whitespace-nowrap text-[8.5px] font-medium uppercase tracking-[0.16em] text-[#9fb2c3]" style={LABEL_SHADOW} aria-hidden="true">
              Momentum · 1M minus 1W RS (far = +)
            </p>
          </Html>
          {extent(`−${maxRS.toFixed(1)} pp`, [-(X_RANGE + 0.46), 0.04, 4.32])}
          {extent(`+${maxRS.toFixed(1)} pp`, [X_RANGE + 0.46, 0.04, 4.32])}
          {extent(`+${maxMom.toFixed(1)} pp`, [X_RANGE + 0.46, 0.04, -Z_RANGE])}
          {extent(`−${maxMom.toFixed(1)} pp`, [X_RANGE + 0.46, 0.04, Z_RANGE])}
        </>
      )}
    </group>
  );
}

/* ── Sector tower ─────────────────────────────────────────────────────────── */

function SectorTower({
  laid,
  colour,
  palette,
  settings,
  reducedMotion,
  compact,
  selected,
  hovered,
  glowTex,
  onHover,
  onSelect,
}: {
  laid: LaidOutSector;
  colour: string;
  palette: VizPalette;
  settings: VizSettings;
  reducedMotion: boolean;
  compact: boolean;
  selected: boolean;
  hovered: boolean;
  glowTex: THREE.Texture | null;
  onHover: (sector: string | null) => void;
  onSelect: (sector: string | null) => void;
}) {
  const mat = surfaceProps(settings);
  const height = Math.abs(laid.height);
  const direction = laid.height >= 0 ? 1 : -1;
  const capY = direction * (height + 0.026);
  const labelY = direction * (height + 0.36);
  const radius = Math.max(0.012, Math.min(0.05, height * 0.22, TOWER_W * 0.24));
  const detail = qualitySpec(settings.quality).detail;

  const towerRef = useRef<THREE.Group>(null);
  const matRef = useRef<THREE.MeshPhysicalMaterial>(null);
  const glowRef = useRef<THREE.Sprite>(null);
  const pulseRef = useRef<THREE.Mesh>(null);
  const grow = useRef<number>(motionFactor(settings, reducedMotion) > 0 ? 0 : 1);

  const capHex = useMemo(
    () => `#${new THREE.Color(colour).lerp(new THREE.Color(palette.ink), 0.42).getHexString()}`,
    [colour, palette.ink],
  );

  // Replay the grow-in when the real 1-month return changes.
  useEffect(() => {
    grow.current = motionFactor(settings, reducedMotion) > 0 ? 0 : 1;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [laid.height]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const m = motionFactor(settings, reducedMotion);
    const t = state.clock.elapsedTime;
    const wave = m > 0 ? 0.5 + 0.5 * Math.sin(t * 2.2 * settings.speed + laid.x * 0.4) : 0;
    if (m <= 0) grow.current = 1;

    const g = towerRef.current;
    if (g) {
      if (grow.current < 1) grow.current = Math.min(1, grow.current + dt * 1.7 * (0.55 + 0.45 * Math.max(m, 0.6)));
      g.scale.y = grow.current >= 1 ? 1 : 1 - Math.pow(1 - grow.current, 3);
    }
    if (matRef.current) {
      matRef.current.emissiveIntensity = (selected ? 0.42 : hovered ? 0.28 : 0.11) + (selected ? 0.16 * wave : 0);
    }
    if (glowRef.current) {
      const base = selected ? 1.5 : hovered ? 1.22 : 0.95;
      const s = base * (selected ? 1 + 0.13 * wave : 1);
      glowRef.current.scale.set(s, s, 1);
      const gm = glowRef.current.material as THREE.SpriteMaterial;
      gm.opacity = selected ? 0.62 - 0.18 * wave : hovered ? 0.5 : 0.32;
    }
    if (pulseRef.current && selected) {
      const s = 1 + 0.24 * wave;
      pulseRef.current.scale.set(s, s, 1);
      const rm = pulseRef.current.material as THREE.MeshBasicMaterial;
      rm.opacity = 0.66 - 0.3 * wave;
    }
  });

  const labelVisible = selected || hovered || (settings.showLabels && (!compact || laid.labelPriority));
  const return1m = laid.row.returns?.["1m"] ?? null;

  return (
    <group position={[laid.x, 0, laid.z]}>
      {/* Base ring on the zero plane */}
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0.016, 0]} renderOrder={2}>
        <torusGeometry args={[laid.ringRadius, 0.011, 8, 48]} />
        <meshBasicMaterial
          color={colour}
          transparent
          opacity={selected ? 0.88 : hovered ? 0.66 : 0.36}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>

      {/* Selected pulse ring */}
      {selected && (
        <mesh ref={pulseRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.022, 0]} renderOrder={3}>
          <ringGeometry args={[0.4, 0.45, 64]} />
          <meshBasicMaterial
            color={palette.ink}
            transparent
            opacity={0.55}
            side={THREE.DoubleSide}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>
      )}

      {/* Tower: grows from the zero plane. Negative returns hang below it. */}
      <group ref={towerRef}>
        <RoundedBox
          args={[TOWER_W, height, TOWER_D]}
          radius={radius}
          smoothness={Math.round(2 + 1.5 * detail)}
          bevelSegments={2}
          creaseAngle={0.5}
          position={[0, laid.height / 2, 0]}
          renderOrder={1}
        >
          <meshPhysicalMaterial ref={matRef} color={colour} emissive={colour} emissiveIntensity={0.11} {...mat} />
        </RoundedBox>
        <RoundedBox
          args={[TOWER_W + 0.036, 0.048, TOWER_D + 0.036]}
          radius={0.018}
          smoothness={2}
          bevelSegments={1}
          position={[0, capY, 0]}
          renderOrder={2}
        >
          <meshBasicMaterial color={capHex} transparent opacity={selected || hovered ? 0.94 : 0.76} toneMapped={false} />
        </RoundedBox>
      </group>

      {/* Plumb line through the bar when selected / hovered: anchors it to the zero plane. */}
      {(selected || hovered) && (
        <mesh position={[0, laid.height / 2, 0]} renderOrder={3}>
          <cylinderGeometry args={[0.011, 0.011, Math.max(0.9, height + 0.72), 8]} />
          <meshBasicMaterial
            color={palette.ink}
            transparent
            opacity={selected ? 0.34 : 0.2}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>
      )}

      {/* Soft glow at the outer end of the bar */}
      {glowTex && (
        <sprite ref={glowRef} position={[0, capY, 0]} scale={[0.95, 0.95, 1]} renderOrder={4}>
          <spriteMaterial map={glowTex} color={colour} transparent opacity={0.32} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
        </sprite>
      )}

      {/* Generous invisible hit volume (works even while the bar is still growing) */}
      <mesh
        position={[0, laid.height / 2, 0]}
        renderOrder={9}
        onPointerOver={(e) => {
          e.stopPropagation();
          onHover(laid.sector);
        }}
        onPointerOut={(e) => {
          e.stopPropagation();
          onHover(null);
        }}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(laid.sector);
        }}
      >
        <boxGeometry args={[TOWER_W + 0.34, Math.max(0.9, height + 0.5), TOWER_D + 0.34]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
      </mesh>

      {labelVisible && (
        <Html position={[0, labelY, 0]} center zIndexRange={[12, 0]} style={{ pointerEvents: "none" }}>
          <div
            aria-hidden="true"
            className={[
              "pointer-events-none flex select-none items-center gap-1.5 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[9.5px] font-medium leading-none backdrop-blur-sm",
              selected
                ? "border-white/45 bg-[#0a1420]/94 text-white shadow-[0_4px_16px_rgba(0,0,0,0.45)]"
                : hovered
                ? "border-white/30 bg-[#0a1420]/90 text-white"
                : "border-white/10 bg-[#060d18]/74 text-[#cddae6]",
            ].join(" ")}
            style={compact ? { transform: "scale(0.92)" } : undefined}
          >
            <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: colour }} />
            <span>{laid.short}</span>
            {(!compact || selected || hovered) && (
              <span className={`num ${(return1m ?? 0) >= 0 ? "text-[#8ee9c7]" : "text-[#ffb0aa]"}`}>{signedPct(return1m, 1)}</span>
            )}
          </div>
        </Html>
      )}
    </group>
  );
}

/* ── Scene contents + canvas wrapper ──────────────────────────────────────── */

function SceneContents(props: SectorRotationSceneProps) {
  const { data, settings, reducedMotion, compact, colourMode, selectedSector, hoveredSector, onHover, onSelect } = props;
  const palette = VIZ_PALETTES[settings.palette];
  const layout = useMemo(() => buildSectorLayout(data.sectors), [data.sectors]);
  const glowTex = useMemo(() => makeGlowTexture(128), []);
  useEffect(() => () => glowTex?.dispose(), [glowTex]);

  useEffect(() => {
    document.body.style.cursor = hoveredSector ? "pointer" : "";
    return () => {
      document.body.style.cursor = "";
    };
  }, [hoveredSector]);

  const activeSelected = selectedSector && layout.bySector[selectedSector] ? selectedSector : null;

  return (
    <>
      <Starfield settings={settings} palette={palette} />
      {glowTex && (
        <sprite position={[0, 0.4, -6.6]} scale={[18, 10, 1]}>
          <spriteMaterial map={glowTex} color={palette.cool} transparent opacity={0.12} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
        </sprite>
      )}
      <Floor palette={palette} benchmark={data.benchmark.symbol} settings={settings} compact={compact} maxRS={layout.maxRS} maxMom={layout.maxMom} />
      {layout.items.map((laid) => (
        <SectorTower
          key={laid.sector}
          laid={laid}
          colour={sectorColour(laid.row, colourMode, palette)}
          palette={palette}
          settings={settings}
          reducedMotion={reducedMotion}
          compact={compact}
          selected={laid.sector === activeSelected}
          hovered={laid.sector === hoveredSector}
          glowTex={glowTex}
          onHover={onHover}
          onSelect={onSelect}
        />
      ))}
    </>
  );
}

export default function SectorRotationScene(props: SectorRotationSceneProps) {
  const { settings, reducedMotion, active, resetSignal, compact } = props;
  const cameraPosition: [number, number, number] = compact ? [0.2, 7.3, 10.9] : [0.3, 6.2, 9.4];
  return (
    <VizCanvas
      settings={settings}
      reducedMotion={reducedMotion}
      active={active}
      resetSignal={resetSignal}
      cameraPosition={cameraPosition}
      fov={37}
      near={0.1}
      far={220}
      orbit={{
        minDistance: compact ? 8.2 : 6.4,
        maxDistance: 22,
        rotateSpeed: 0.55,
        zoomSpeed: 0.65,
        enablePan: false,
        minPolarAngle: 0.32,
        maxPolarAngle: 1.46,
        autoRotateSpeed: 0.32,
        target: [0, 0, 0],
      }}
      onPointerMissed={() => props.onSelect(null)}
    >
      <SceneContents {...props} />
    </VizCanvas>
  );
}
