"use client";

/**
 * Sector Ring — compact sector rotation instrument.
 *
 * Each sector is a glass-sleeved column: a quartz sleeve over a polished,
 * emitting core bar whose height is the absolute 1-month return, capped with
 * machined collars. Colour is the RRG quadrant versus the S&P 500. Columns
 * stand on steel plinths on an obsidian dial with calibrated ticks. Columns
 * grow in when the data arrives; selecting one raises a floating finial and a
 * label. Nothing else moves on its own.
 */
import { useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { VizCanvas } from "@/components/viz/engine/VizCanvas";
import { ResponsiveCamera } from "@/components/viz/engine/ResponsiveCamera";
import { VIZ_PALETTES, fmtSigned, motionFactor } from "@/lib/viz/presets";
import type { SectorRow, VizPalette, VizSettings } from "@/lib/viz/types";
import { Dust, ObsidianFloor, PillSprite, StageGlow, useGlowTexture } from "../kit";

export type SectorColumnSceneProps = {
  sectors: SectorRow[];
  selected: string | null;
  onSelect: (sector: string) => void;
  settings: VizSettings;
  reducedMotion: boolean;
  active: boolean;
  resetSignal: number;
};

const RING_R = 1.55;
const FLOOR_Y = -0.5;

function quadrantColor(quadrant: string, palette: VizPalette): string {
  switch (quadrant) {
    case "Leading":
      return palette.up;
    case "Weakening":
      return palette.accent2;
    case "Improving":
      return palette.cool;
    case "Lagging":
      return palette.down;
    default:
      return palette.neutral;
  }
}

function SectorColumn({
  sector,
  color,
  height,
  ret,
  isSelected,
  index,
  position,
  palette,
  reducedMotion,
  speed,
  onSelect,
}: {
  sector: SectorRow;
  color: string;
  height: number;
  ret: number | null;
  isSelected: boolean;
  index: number;
  position: [number, number];
  palette: VizPalette;
  reducedMotion: boolean;
  speed: number;
  onSelect: (sector: string) => void;
}) {
  const growRef = useRef<THREE.Group>(null);
  const tipRef = useRef<THREE.Group>(null);
  const ringMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const coreMatRef = useRef<THREE.MeshPhysicalMaterial>(null);
  const progress = useRef(reducedMotion ? 1 : 0);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const delay = index * 0.045;
    if (reducedMotion) progress.current = 1;
    else progress.current = Math.min(1, progress.current + dt / (0.85 + delay));
    const raw = Math.max(0, (progress.current * (0.85 + delay) - delay) / 0.85);
    const t = Math.min(1, raw);
    const eased = 1 - Math.pow(1 - t, 3);
    if (growRef.current) growRef.current.scale.set(1, Math.max(0.03, eased), 1);
    const time = state.clock.elapsedTime;
    if (tipRef.current) {
      tipRef.current.position.y = height + 0.24 + (reducedMotion ? 0 : Math.sin(time * 1.8) * 0.035);
      tipRef.current.rotation.y = reducedMotion ? 0.5 : time * 0.9;
    }
    if (ringMatRef.current) {
      const wave = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(time * 2.2 * speed);
      ringMatRef.current.opacity = isSelected ? 0.62 + 0.3 * wave : 0.34;
    }
    if (coreMatRef.current) {
      const base = isSelected ? 0.62 : 0.3;
      coreMatRef.current.emissiveIntensity = base + (reducedMotion ? 0 : 0.08 * Math.sin(time * 1.5 + index));
    }
  });

  return (
    <group position={[position[0], FLOOR_Y, position[1]]}>
      {/* Steel plinth */}
      <mesh position={[0, 0.035, 0]}>
        <cylinderGeometry args={[0.195, 0.225, 0.07, 36]} />
        <meshPhysicalMaterial color="#152a41" metalness={0.92} roughness={0.27} clearcoat={0.65} envMapIntensity={1.15} />
      </mesh>
      <mesh position={[0, 0.075, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.175, 0.008, 8, 44]} />
        <meshBasicMaterial color={color} transparent opacity={isSelected ? 0.9 : 0.45} toneMapped={false} depthWrite={false} />
      </mesh>
      <mesh position={[0, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.26, 0.285, 44]} />
        <meshBasicMaterial ref={ringMatRef} color={color} transparent opacity={0.36} side={THREE.DoubleSide} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>

      <group ref={growRef} position={[0, 0.075, 0]}>
        {/* Quartz sleeve */}
        <mesh position={[0, height / 2, 0]} renderOrder={3}>
          <cylinderGeometry args={[0.128, 0.14, height, 36, 1, true]} />
          <meshPhysicalMaterial
            color={color}
            transparent
            opacity={0.2}
            roughness={0.06}
            metalness={0.08}
            clearcoat={1}
            clearcoatRoughness={0.05}
            envMapIntensity={1.7}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
        {/* Polished core bar */}
        <mesh position={[0, height / 2, 0]}>
          <boxGeometry args={[0.105, height * 0.93, 0.105]} />
          <meshPhysicalMaterial
            ref={coreMatRef}
            color={color}
            emissive={color}
            emissiveIntensity={isSelected ? 0.62 : 0.3}
            metalness={0.42}
            roughness={0.2}
            clearcoat={0.85}
            clearcoatRoughness={0.12}
            envMapIntensity={1.35}
          />
        </mesh>
        {/* Machined collars */}
        <mesh position={[0, height, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.131, 0.011, 8, 44]} />
          <meshPhysicalMaterial color="#89a3bf" metalness={0.95} roughness={0.24} envMapIntensity={1.35} />
        </mesh>
        <mesh position={[0, 0.012, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.141, 0.012, 8, 44]} />
          <meshPhysicalMaterial color="#5f7c99" metalness={0.95} roughness={0.3} envMapIntensity={1.2} />
        </mesh>
        {/* Glowing cap */}
        <mesh position={[0, height + 0.018, 0]}>
          <cylinderGeometry args={[0.098, 0.098, 0.02, 28]} />
          <meshBasicMaterial color={isSelected ? palette.ink : color} transparent opacity={0.92} toneMapped={false} />
        </mesh>

        {isSelected && (
          <group ref={tipRef} position={[0, height + 0.24, 0]}>
            <mesh>
              <octahedronGeometry args={[0.066, 0]} />
              <meshPhysicalMaterial color={palette.ink} emissive={palette.ink} emissiveIntensity={0.45} metalness={0.65} roughness={0.12} clearcoat={1} clearcoatRoughness={0.05} envMapIntensity={1.6} />
            </mesh>
          </group>
        )}
      </group>

      {/* Generous invisible hit column */}
      <mesh
        position={[0, 0.08 + height / 2, 0]}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(sector.sector);
        }}
      >
        <cylinderGeometry args={[0.22, 0.22, height + 0.2, 12, 1, false]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
      </mesh>

      {isSelected && (
        <PillSprite text={`${sector.sector} ${fmtSigned(ret)}`} color={color} position={[0, height + 0.52, 0]} height={0.17} />
      )}
    </group>
  );
}

function SceneContent({ sectors, selected, onSelect, settings, reducedMotion, active, resetSignal }: SectorColumnSceneProps) {
  const palette = VIZ_PALETTES[settings.palette];
  const glowTex = useGlowTexture();
  const mf = motionFactor(settings, reducedMotion);
  const n = sectors.length;
  const maxAbs = useMemo(() => Math.max(0.5, ...sectors.map((s) => Math.abs(s.returns["1m"] ?? 0))), [sectors]);

  const columns = useMemo(
    () =>
      sectors.map((s, i) => {
        const theta = Math.PI / 2 + (i / Math.max(1, n)) * Math.PI * 2;
        const ret = s.returns["1m"];
        const height = ret === null ? 0.18 : 0.22 + (Math.abs(ret) / maxAbs) * 1.05;
        return {
          sector: s,
          theta,
          x: Math.cos(theta) * RING_R,
          z: Math.sin(theta) * RING_R,
          ret,
          height,
          color: quadrantColor(s.quadrant, palette),
        };
      }),
    [sectors, n, maxAbs, palette],
  );

  const selectedCol = columns.find((c) => c.sector.sector === selected) ?? null;

  return (
    <>
      <ResponsiveCamera position={[0, 2.55, 5.05]} target={[0, 0.12, 0]} maxScale={1.65} />
      <StageGlow glowTex={glowTex} palette={palette} coolPos={[0, 0.8, -5.2]} coolScale={13.5} accentPos={[0, 0.4, -5.0]} accentScale={6.4} />
      <Dust count={Math.round(84 * Math.max(0.5, settings.particleDensity))} seed={7741} radius={2.7} height={2.8} y={0.3} palette={palette} size={0.17} opacity={0.4} />

      <ObsidianFloor radius={2.95} y={FLOOR_Y} palette={palette} rings={[RING_R - 0.46, RING_R + 0.5]} tickRadius={RING_R + 0.6} tickCount={96} />

      {/* Quadrant cross on the dial */}
      {[Math.PI / 4, -Math.PI / 4].map((rot) => (
        <mesh key={rot} rotation={[-Math.PI / 2, 0, rot]} position={[0, FLOOR_Y + 0.01, 0]}>
          <planeGeometry args={[0.012, RING_R * 2 + 1.05]} />
          <meshBasicMaterial color={palette.neutral} transparent opacity={0.16} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} />
        </mesh>
      ))}

      {/* Central compass hub */}
      <mesh position={[0, FLOOR_Y + 0.026, 0]}>
        <cylinderGeometry args={[0.34, 0.4, 0.05, 48]} />
        <meshPhysicalMaterial color="#152a41" metalness={0.92} roughness={0.26} clearcoat={0.65} envMapIntensity={1.15} />
      </mesh>
      {[0.2, 0.295].map((r) => (
        <mesh key={r} position={[0, FLOOR_Y + 0.052, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[r, 0.006, 6, 64]} />
          <meshBasicMaterial color={palette.accent} transparent opacity={r === 0.295 ? 0.34 : 0.2} depthWrite={false} toneMapped={false} />
        </mesh>
      ))}
      <mesh position={[0, FLOOR_Y + 0.075, 0]}>
        <sphereGeometry args={[0.075, 24, 24]} />
        <meshPhysicalMaterial color={selectedCol?.color ?? palette.accent} emissive={selectedCol?.color ?? palette.accent} emissiveIntensity={0.28} metalness={0.6} roughness={0.16} clearcoat={1} envMapIntensity={1.5} />
      </mesh>

      {columns.map((c, i) => (
        <SectorColumn
          key={c.sector.sector}
          sector={c.sector}
          color={c.color}
          height={c.height}
          ret={c.ret}
          isSelected={c.sector.sector === selected}
          index={i}
          position={[c.x, c.z]}
          palette={palette}
          reducedMotion={reducedMotion}
          speed={Math.max(0.3, settings.speed) * Math.max(0.3, mf)}
          onSelect={onSelect}
        />
      ))}
    </>
  );
}

export default function SectorColumnScene(props: SectorColumnSceneProps) {
  const { settings, reducedMotion, active, resetSignal } = props;
  return (
    <VizCanvas
      settings={settings}
      reducedMotion={reducedMotion}
      active={active}
      resetSignal={resetSignal}
      cameraPosition={[0, 2.55, 5.05]}
      fov={38}
      near={0.05}
      far={80}
      orbit={{
        target: [0, 0.12, 0],
        minDistance: 3.2,
        maxDistance: 8,
        minPolarAngle: 0.35,
        maxPolarAngle: 1.45,
        rotateSpeed: 0.55,
        zoomSpeed: 0.65,
        autoRotateSpeed: 0.5,
        enablePan: false,
      }}
    >
      <SceneContent {...props} />
    </VizCanvas>
  );
}
