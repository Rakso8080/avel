"use client";

/**
 * Allocation Armillary — compact allocation instrument.
 *
 * The portfolio core is a polished dark-metal sphere held by a spindle. Each
 * asset class is a machined arc ring stacked along the spindle: arc length is
 * the class weight, ring thickness grows with weight, colour is the class
 * colour. A full arc = 100%. Select a ring (or use the chips) to raise it.
 */
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import { VizCanvas } from "@/components/viz/engine/VizCanvas";
import { ResponsiveCamera } from "@/components/viz/engine/ResponsiveCamera";
import { motionFactor, VIZ_PALETTES } from "@/lib/viz/presets";
import type { AllocRow } from "@/lib/types";
import type { VizPalette, VizSettings } from "@/lib/viz/types";
import { Dust, ObsidianFloor, StageGlow, useGlowTexture } from "../kit";

export type AllocationArmillarySceneProps = {
  rows: AllocRow[];
  selected: string | null;
  onSelect: (label: string) => void;
  settings: VizSettings;
  reducedMotion: boolean;
  active: boolean;
  resetSignal: number;
};

const RING_R = 1.02;

function allocColor(label: string, palette: VizPalette, index: number): string {
  const l = label.toLowerCase();
  if (l.includes("cash")) return palette.neutral;
  if (l.includes("equit")) return palette.accent;
  if (l.includes("crypto")) return palette.accent2;
  if (l.includes("commodit")) return palette.hot;
  if (l.includes("forex") || l.includes("currenc")) return palette.cool;
  if (l.includes("bond") || l.includes("fixed")) return palette.up;
  if (l.includes("index")) return palette.cool;
  const cycle = [palette.accent, palette.cool, palette.accent2, palette.up, palette.hot, palette.neutral];
  return cycle[index % cycle.length];
}

type BandDatum = {
  label: string;
  weight: number;
  color: string;
  y: number;
  tube: number;
  arc: number;
  segs: number;
};

function AllocationBand({
  band,
  selected,
  palette,
  glowTex,
  onSelect,
}: {
  band: BandDatum;
  selected: boolean;
  palette: VizPalette;
  glowTex: THREE.Texture | null;
  onSelect: (label: string) => void;
}) {
  const highlightRef = useRef<THREE.MeshBasicMaterial>(null);
  const glowMatRef = useRef<THREE.SpriteMaterial>(null);
  const mid = band.arc / 2;
  const midPos: [number, number, number] = [Math.cos(mid) * RING_R, band.y, -Math.sin(mid) * RING_R];
  const endPos: [number, number, number] = [Math.cos(band.arc) * RING_R, band.y, -Math.sin(band.arc) * RING_R];
  const labelPos: [number, number, number] = [Math.cos(mid) * (RING_R + 0.44), band.y, -Math.sin(mid) * (RING_R + 0.44)];

  useFrame((state) => {
    if (highlightRef.current) {
      const wave = 0.5 + 0.5 * Math.sin(state.clock.elapsedTime * 2.2);
      highlightRef.current.opacity = 0.55 + 0.3 * wave;
    }
    if (glowMatRef.current) {
      const wave = 0.5 + 0.5 * Math.sin(state.clock.elapsedTime * 2.2);
      glowMatRef.current.opacity = selected ? 0.34 + 0.18 * wave : 0;
    }
  });

  return (
    <group>
      <group position={[0, band.y, 0]} rotation={[0, 0, 0]}>
        {/* Arc ring */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={3}>
          <torusGeometry args={[RING_R, band.tube, 18, band.segs, band.arc]} />
          <meshPhysicalMaterial
            color={band.color}
            emissive={band.color}
            emissiveIntensity={selected ? 0.36 : 0.1}
            metalness={0.42}
            roughness={0.16}
            clearcoat={0.95}
            clearcoatRoughness={0.08}
            envMapIntensity={1.45}
          />
        </mesh>
        {/* End caps */}
        <mesh position={[RING_R, 0, 0]}>
          <sphereGeometry args={[band.tube * 1.05, 20, 20]} />
          <meshPhysicalMaterial color={band.color} metalness={0.55} roughness={0.18} clearcoat={0.9} envMapIntensity={1.5} />
        </mesh>
        <mesh position={[endPos[0], 0, endPos[2]]}>
          <sphereGeometry args={[band.tube * 1.05, 20, 20]} />
          <meshPhysicalMaterial color={band.color} metalness={0.55} roughness={0.18} clearcoat={0.9} envMapIntensity={1.5} />
        </mesh>
        {/* Invisible fat hit arc */}
        <mesh
          rotation={[-Math.PI / 2, 0, 0]}
          onClick={(e) => {
            e.stopPropagation();
            onSelect(band.label);
          }}
        >
          <torusGeometry args={[RING_R, band.tube + 0.075, 8, Math.max(10, Math.round(band.segs * 0.6)), band.arc]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
        </mesh>
      </group>

      {selected && (
        <>
          {/* Bright outer highlight arc */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, band.y, 0]} renderOrder={4}>
            <torusGeometry args={[RING_R + band.tube + 0.055, 0.0065, 8, band.segs, band.arc]} />
            <meshBasicMaterial ref={highlightRef} color={palette.ink} transparent opacity={0.55} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </mesh>
          <sprite position={midPos} scale={[0.85, 0.85, 1]} renderOrder={2}>
            <spriteMaterial ref={glowMatRef} map={glowTex} color={band.color} transparent opacity={0.4} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </sprite>
        </>
      )}

      <Html position={labelPos} center zIndexRange={[8, 0]} style={{ pointerEvents: "none" }}>
        <span
          aria-hidden="true"
          className="inline-flex select-none items-center gap-1 whitespace-nowrap rounded-full border px-1.5 py-0.5 text-[9px] font-medium leading-none backdrop-blur-sm"
          style={{
            borderColor: selected ? "rgba(255,255,255,0.38)" : "rgba(255,255,255,0.12)",
            background: selected ? "rgba(8,20,28,0.95)" : "rgba(6,13,24,0.78)",
            color: selected ? "#ffffff" : "#c2d0dd",
          }}
        >
          <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: band.color }} />
          {band.label}
          <span className="num opacity-75">{band.weight.toFixed(0)}%</span>
        </span>
      </Html>
    </group>
  );
}

function SceneContent({ rows, selected, onSelect, settings, reducedMotion, active, resetSignal }: AllocationArmillarySceneProps) {
  const palette = VIZ_PALETTES[settings.palette];
  const glowTex = useGlowTexture();
  const mf = motionFactor(settings, reducedMotion);
  const spinRef = useRef<THREE.Group>(null);
  const spin = useRef(0);
  const coreSpin = useRef<THREE.Group>(null);

  const bands = useMemo<BandDatum[]>(() => {
    const positive = rows.filter((r) => Number.isFinite(r.weight_pct) && r.weight_pct > 0);
    const total = positive.reduce((s, r) => s + r.weight_pct, 0);
    if (total <= 0) return [];
    const n = positive.length;
    const gapY = n > 4 ? 0.235 : 0.3;
    return positive.map((r, i) => {
      const share = r.weight_pct / total;
      return {
        label: r.label,
        weight: r.weight_pct,
        color: allocColor(r.label, palette, i),
        y: (i - (n - 1) / 2) * gapY,
        tube: Math.min(0.095, Math.max(0.05, 0.045 + share * 0.075)),
        arc: Math.max(0.07, share * Math.PI * 2 - 0.1),
        segs: Math.max(16, Math.round(84 * share)),
      };
    });
  }, [rows, palette]);

  const minY = bands.length ? Math.min(...bands.map((b) => b.y)) : 0;
  const maxY = bands.length ? Math.max(...bands.map((b) => b.y)) : 0;
  const floorY = Math.min(-1.05, minY - 0.62);

  useFrame((_, delta) => {
    if (!active) return;
    const dt = Math.min(delta, 0.05);
    if (spinRef.current && mf > 0) {
      spin.current += dt * 0.13 * mf * Math.max(0.3, settings.speed);
      spinRef.current.rotation.y = spin.current;
    }
    if (coreSpin.current) {
      coreSpin.current.rotation.y += (reducedMotion ? 0 : dt * (mf > 0 ? 0.4 : 0.1));
      coreSpin.current.rotation.x = 0.35 + Math.sin(performance.now() * 0.0002) * 0.08;
    }
  });

  return (
    <>
      <ResponsiveCamera position={[0, 0.72, 4.2]} target={[0, 0, 0]} maxScale={1.75} />
      <StageGlow glowTex={glowTex} palette={palette} coolPos={[0, 0.6, -4.8]} coolScale={12} accentPos={[0, 0.2, -4.5]} accentScale={5.8} />
      <Dust count={Math.round(72 * Math.max(0.5, settings.particleDensity))} seed={3307} radius={2.3} height={2.6} y={0.2} palette={palette} size={0.16} opacity={0.4} />

      <ObsidianFloor radius={2.25} y={floorY} palette={palette} rings={[1.2, 1.72]} tickRadius={1.95} tickCount={72} />

      {/* Spindle that carries the rings — a machined vertical axis with a finial. */}
      <mesh position={[0, (floorY + maxY + 0.3) / 2, 0]}>
        <cylinderGeometry args={[0.02, 0.02, maxY + 0.3 - floorY, 20]} />
        <meshPhysicalMaterial color="#7b96b3" metalness={0.95} roughness={0.24} clearcoat={0.6} envMapIntensity={1.4} />
      </mesh>
      <mesh position={[0, maxY + 0.34, 0]}>
        <octahedronGeometry args={[0.075, 0]} />
        <meshPhysicalMaterial color={palette.ink} metalness={0.85} roughness={0.14} clearcoat={1} envMapIntensity={1.6} />
      </mesh>
      <mesh position={[0, floorY + 0.07, 0]}>
        <cylinderGeometry args={[0.42, 0.5, 0.12, 48]} />
        <meshPhysicalMaterial color="#14283e" metalness={0.92} roughness={0.26} clearcoat={0.7} envMapIntensity={1.15} />
      </mesh>
      <mesh position={[0, floorY + 0.135, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.36, 0.01, 8, 72]} />
        <meshBasicMaterial color={palette.accent} transparent opacity={0.42} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>

      {/* Portfolio core */}
      <group position={[0, 0, 0]}>
        {glowTex && (
          <sprite scale={[1.7, 1.7, 1]} renderOrder={1}>
            <spriteMaterial map={glowTex} color={palette.cool} transparent opacity={0.2} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </sprite>
        )}
        <mesh>
          <sphereGeometry args={[0.34, 56, 56]} />
          <meshPhysicalMaterial color="#1a3755" metalness={0.86} roughness={0.2} clearcoat={1} clearcoatRoughness={0.08} envMapIntensity={1.35} />
        </mesh>
        <mesh rotation={[0.42, 0, 0.25]}>
          <torusGeometry args={[0.43, 0.0075, 8, 96]} />
          <meshBasicMaterial color={palette.accent} transparent opacity={0.55} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
        </mesh>
        <group ref={coreSpin} rotation={[0.35, 0, 0]}>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.54, 0.0055, 8, 96]} />
            <meshBasicMaterial color={palette.cool} transparent opacity={0.4} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </mesh>
          <mesh position={[0.54, 0, 0]}>
            <sphereGeometry args={[0.028, 14, 14]} />
            <meshBasicMaterial color={palette.accent2} toneMapped={false} />
          </mesh>
        </group>
      </group>

      {/* Allocation rings */}
      <group ref={spinRef}>
        {bands.map((b) => (
          <AllocationBand key={b.label} band={b} selected={b.label === selected} palette={palette} glowTex={glowTex} onSelect={onSelect} />
        ))}
      </group>
    </>
  );
}

export default function AllocationArmillaryScene(props: AllocationArmillarySceneProps) {
  const { settings, reducedMotion, active, resetSignal } = props;
  return (
    <VizCanvas
      settings={settings}
      reducedMotion={reducedMotion}
      active={active}
      resetSignal={resetSignal}
      cameraPosition={[0, 0.72, 4.2]}
      fov={38}
      near={0.05}
      far={80}
      orbit={{
        target: [0, 0, 0],
        minDistance: 2.3,
        maxDistance: 6.4,
        autoRotateSpeed: 0.42,
        rotateSpeed: 0.55,
        zoomSpeed: 0.65,
        enablePan: false,
        minPolarAngle: 0.3,
        maxPolarAngle: 1.52,
      }}
    >
      <SceneContent {...props} />
    </VizCanvas>
  );
}
