"use client";

/**
 * Market Correlation Universe — 3D scene.
 *
 * Rendering is driven by the correlation matrix only:
 *  - node positions come from the deterministic embedding in ./layout
 *  - node colour = asset class in the active palette
 *  - links exist only for pairs with |rho| >= the selected threshold; each link
 *    is a curved tube with a flowing light head (positive = up colour,
 *    negative = down colour) and soft particles read as co-movement pulses
 *  - selected/hovered nodes grow, pulse and reveal their links
 * The scene is presentation only; data fetching, controls and the accessible
 * tables live in Page.tsx.
 */
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Billboard, Html } from "@react-three/drei";
import { VizCanvas } from "@/components/viz/engine/VizCanvas";
import { makeGlowTexture, seededRandom } from "@/components/viz/engine/glow";
import {
  buildParticleGeometry,
  createFlowClock,
  createFlowMaterial,
  createSoftPointsMaterial,
  type FlowClock,
} from "@/components/viz/engine/particles";
import { VIZ_PALETTES, materialProps, motionFactor, qualitySpec } from "@/lib/viz/presets";
import type { CorrelationSymbol, VizSettings } from "@/lib/viz/types";
import { classColor, hashString, networkStrength, pairsAtOrAbove, type CorrPair, type Vec3 } from "./layout";

export type CorrelationSceneProps = {
  symbols: CorrelationSymbol[];
  matrix: (number | null)[][];
  positions: Record<string, Vec3>;
  threshold: number;
  selected: string | null;
  hovered: string | null;
  settings: VizSettings;
  reducedMotion: boolean;
  active: boolean;
  resetSignal: number;
  compact?: boolean;
  onSelect: (symbol: string | null) => void;
  onHover: (symbol: string | null) => void;
};

type PhysicalProps = {
  metalness: number;
  roughness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  transparent: boolean;
  opacity: number;
  envMapIntensity: number;
};

function physicalProps(materialId: VizSettings["material"]): PhysicalProps {
  const raw = materialProps(materialId) as Record<string, unknown>;
  const num = (key: string, fallback: number) => (typeof raw[key] === "number" ? (raw[key] as number) : fallback);
  return {
    metalness: num("metalness", 0.4),
    roughness: num("roughness", 0.5),
    clearcoat: num("clearcoat", 0),
    clearcoatRoughness: num("clearcoatRoughness", 0.3),
    transparent: raw.transparent === true,
    opacity: num("opacity", 1),
    envMapIntensity: Math.max(1.1, num("envMapIntensity", 1)),
  };
}

/* ── Node ─────────────────────────────────────────────────────────────────── */

type NodeProps = {
  symbol: string;
  name: string;
  color: string;
  position: Vec3;
  selected: boolean;
  hovered: boolean;
  showLabel: boolean;
  compact: boolean;
  material: PhysicalProps;
  glowTex: THREE.Texture | null;
  mf: number;
  speed: number;
  accent: string;
  onSelect: (symbol: string) => void;
  onHover: (symbol: string | null) => void;
};

function CorrNode({
  symbol,
  name,
  color,
  position,
  selected,
  hovered,
  showLabel,
  compact,
  material,
  glowTex,
  mf,
  speed,
  accent,
  onSelect,
  onHover,
}: NodeProps) {
  const group = useRef<THREE.Group>(null);
  const ring = useRef<THREE.Mesh>(null);
  const ringMat = useRef<THREE.MeshBasicMaterial>(null);
  const spinRef = useRef<THREE.Group>(null);
  const scaleRef = useRef(1);
  const [px, py, pz] = position;
  const phase = useMemo(() => ((hashString(symbol) % 1000) / 1000) * Math.PI * 2, [symbol]);
  const radius = compact ? 0.13 : 0.155;
  const segments = compact ? 22 : 44;

  useFrame((state, delta) => {
    const grp = group.current;
    if (!grp) return;
    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime * speed;
    grp.position.y = py + (mf > 0 ? Math.sin(t * 0.65 + phase) * 0.035 * Math.min(1.5, mf) : 0);
    const target = selected ? 1.24 : hovered ? 1.13 : 1;
    if (mf > 0) {
      scaleRef.current += (target - scaleRef.current) * (1 - Math.exp(-dt * 10));
      grp.scale.setScalar(scaleRef.current);
    } else {
      scaleRef.current = target;
      grp.scale.setScalar(target);
    }
    if (spinRef.current && mf > 0) spinRef.current.rotation.y += dt * 0.22 * mf * speed;
    if (selected && ring.current && ringMat.current) {
      if (mf > 0) {
        const wave = 0.5 + 0.5 * Math.sin(t * 2.2);
        ring.current.scale.setScalar(1 + 0.28 * wave);
        ringMat.current.opacity = 0.62 - 0.3 * wave;
      } else {
        ring.current.scale.setScalar(1.06);
        ringMat.current.opacity = 0.5;
      }
    }
  });

  const labelStyle: React.CSSProperties = {
    pointerEvents: "none",
    borderColor: selected ? accent : hovered ? "rgba(255,255,255,0.4)" : "rgba(255,255,255,0.14)",
    color: selected || hovered ? "#ffffff" : "#c9d6e2",
    background: selected ? "rgba(8,20,28,0.95)" : "rgba(6,13,24,0.84)",
  };

  return (
    <group ref={group} position={[px, py, pz]}>
      {glowTex && (
        <sprite scale={selected ? [1.15, 1.15, 1] : hovered ? [0.95, 0.95, 1] : [0.58, 0.58, 1]}>
          <spriteMaterial
            map={glowTex}
            color={color}
            transparent
            opacity={selected ? 0.5 : hovered ? 0.42 : 0.24}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </sprite>
      )}

      <group ref={spinRef}>
        {/* Polished core */}
        <mesh>
          <sphereGeometry args={[radius, segments, segments]} />
          <meshPhysicalMaterial
            color={color}
            emissive={color}
            emissiveIntensity={selected ? 0.32 : hovered ? 0.22 : 0.09}
            metalness={Math.max(0.35, material.metalness)}
            roughness={Math.min(0.42, material.roughness)}
            clearcoat={Math.max(0.65, material.clearcoat)}
            clearcoatRoughness={Math.min(0.2, material.clearcoatRoughness)}
            transparent={material.transparent}
            opacity={material.opacity}
            envMapIntensity={material.envMapIntensity}
          />
        </mesh>
        {/* Thin equatorial collar: reads as a calibrated asset bead */}
        <mesh rotation={[Math.PI / 2 + 0.28, 0, 0]}>
          <torusGeometry args={[radius * 1.28, compact ? 0.006 : 0.007, 6, 48]} />
          <meshBasicMaterial color={color} transparent opacity={selected || hovered ? 0.7 : 0.32} depthWrite={false} toneMapped={false} blending={THREE.AdditiveBlending} />
        </mesh>
        {/* Glass atmosphere */}
        <mesh>
          <sphereGeometry args={[radius * 1.1, 24, 24]} />
          <meshPhysicalMaterial color={color} transparent opacity={0.1} roughness={0.06} metalness={0.05} clearcoat={1} clearcoatRoughness={0.04} envMapIntensity={1.5} depthWrite={false} />
        </mesh>
      </group>

      {selected && (
        <Billboard>
          <mesh ref={ring}>
            <ringGeometry args={[radius * 1.78, radius * 1.98, 48]} />
            <meshBasicMaterial
              ref={ringMat}
              color={color}
              transparent
              opacity={0.5}
              side={THREE.DoubleSide}
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </mesh>
        </Billboard>
      )}

      {/* Larger invisible hit target for pointer interaction */}
      <mesh
        onPointerOver={(e: ThreeEvent<PointerEvent>) => {
          e.stopPropagation();
          onHover(symbol);
        }}
        onPointerMove={(e: ThreeEvent<PointerEvent>) => {
          e.stopPropagation();
          onHover(symbol);
        }}
        onPointerOut={(e: ThreeEvent<PointerEvent>) => {
          e.stopPropagation();
          onHover(null);
        }}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation();
          onSelect(symbol);
        }}
      >
        <sphereGeometry args={[compact ? 0.24 : 0.27, 12, 12]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
      </mesh>

      {showLabel && (
        <Html
          position={[0, radius * 1.95 + 0.1, 0]}
          center
          pointerEvents="none"
          zIndexRange={[8, 0]}
          style={{ pointerEvents: "none" }}
        >
          <span
            title={name}
            className="whitespace-nowrap rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none tracking-[0.04em] backdrop-blur-sm"
            style={labelStyle}
          >
            {symbol}
          </span>
        </Html>
      )}
    </group>
  );
}

/* ── Scene contents ───────────────────────────────────────────────────────── */

const GUIDE_RINGS: { rotation: [number, number, number] }[] = [
  { rotation: [Math.PI / 2, 0, 0] },
  { rotation: [0, 0, 0] },
  { rotation: [Math.PI / 2, 0.72, 0.24] },
];

type EdgeDatum = {
  key: string;
  curve: THREE.QuadraticBezierCurve3;
  geometry: THREE.TubeGeometry;
  material: THREE.ShaderMaterial;
  color: string;
  abs: number;
  opacity: number;
  a: string;
  b: string;
};

function CorrTicks({ radius, count, color, opacity, rotation }: { radius: number; count: number; color: string; opacity: number; rotation: [number, number, number] }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    for (let i = 0; i < count; i += 1) {
      const a = (i / count) * Math.PI * 2;
      const long = i % 4 === 0;
      p.set(Math.cos(a) * radius, Math.sin(a) * radius, 0);
      s.set(long ? 1.7 : 1, long ? 2.6 : 1.2, long ? 1.7 : 1);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [radius, count]);
  return (
    <group rotation={rotation}>
      <instancedMesh ref={ref} args={[undefined, undefined, count]} frustumCulled={false}>
        <boxGeometry args={[0.012, 0.1, 0.012]} />
        <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} toneMapped={false} />
      </instancedMesh>
    </group>
  );
}

function SceneContent({
  symbols,
  matrix,
  positions,
  threshold,
  selected,
  hovered,
  settings,
  reducedMotion,
  active,
  compact = false,
  onSelect,
  onHover,
}: CorrelationSceneProps) {
  const palette = VIZ_PALETTES[settings.palette];
  const mf = motionFactor(settings, reducedMotion);
  const gl = useThree((s) => s.gl);
  const material = useMemo(() => physicalProps(settings.material), [settings.material]);
  const glowTex = useMemo(() => makeGlowTexture(128), []);
  const clock: FlowClock = useMemo(() => createFlowClock(), []);
  const q = qualitySpec(settings.quality);
  const detail = Math.max(0.65, q.detail);

  useEffect(() => () => glowTex?.dispose(), [glowTex]);

  useEffect(() => {
    gl.domElement.style.cursor = hovered ? "pointer" : "";
    return () => {
      gl.domElement.style.cursor = "";
    };
  }, [hovered, gl]);

  const names = useMemo(() => symbols.map((s) => s.symbol), [symbols]);
  const pairs = useMemo(() => pairsAtOrAbove(names, matrix, threshold), [names, matrix, threshold]);
  const strength = useMemo(() => networkStrength(names, matrix), [names, matrix]);
  const focus = hovered ?? selected;

  const edges = useMemo<EdgeDatum[]>(() => {
    const out: EdgeDatum[] = [];
    for (const p of pairs as CorrPair[]) {
      const a = positions[p.a];
      const b = positions[p.b];
      if (!a || !b) continue;
      const abs = Math.abs(p.rho);
      const incident = focus !== null && (p.a === focus || p.b === focus);
      let opacity: number;
      if (focus !== null) opacity = incident ? 0.74 + abs * 0.44 : 0.12;
      else opacity = 0.46 + abs * 0.54;
      const va = new THREE.Vector3(a[0], a[1], a[2]);
      const vb = new THREE.Vector3(b[0], b[1], b[2]);
      const mid = va.clone().add(vb).multiplyScalar(0.5);
      const radial = mid.lengthSq() > 1e-6 ? mid.clone().normalize() : new THREE.Vector3(0, 1, 0);
      // Arcs bow outward from the cloud centre so links have clear depth and never sit as flat lines.
      const control = mid.clone().add(radial.multiplyScalar(0.35 + va.distanceTo(vb) * 0.16));
      const curve = new THREE.QuadraticBezierCurve3(va, control, vb);
      const radius = (0.0075 + abs * 0.016) * (incident ? 1.2 : 1);
      const geometry = new THREE.TubeGeometry(curve, Math.round((compact ? 20 : 32) * detail), radius, 6, false);
      const color = p.rho >= 0 ? palette.up : palette.down;
      const mat = createFlowMaterial(clock, color, {
        base: opacity * 0.62,
        pulse: opacity * 1.3,
        speed: 0.14 + abs * 0.22,
        repeat: 1.15 + abs,
      });
      out.push({ key: `${p.a}|${p.b}`, curve, geometry, material: mat, color, abs, opacity, a: p.a, b: p.b });
    }
    return out;
  }, [pairs, positions, focus, palette.up, palette.down, compact, detail, clock]);

  useEffect(
    () => () =>
      edges.forEach((e) => {
        e.geometry.dispose();
        e.material.dispose();
      }),
    [edges],
  );

  /* Pulses travel only along links that touch the focused asset (or the six strongest links when nothing is focused). */
  const pulseItems = useMemo(() => {
    const density = Math.max(0.3, settings.particleDensity);
    const byStrength = edges.slice().sort((a, b) => b.abs - a.abs);
    const chosen = focus !== null ? edges.filter((e) => e.a === focus || e.b === focus) : byStrength.slice(0, 6);
    return chosen.map((e) => ({
      curve: e.curve,
      color: e.color,
      count: Math.min(4, Math.max(1, Math.round((1.2 + e.abs * 2.2) * density * (compact ? 0.75 : 1)))),
      speed: 0.08 + e.abs * 0.12,
    }));
  }, [edges, focus, settings.particleDensity, compact]);

  const pulseGeom = useMemo(() => {
    const seeds: { p: [number, number, number]; color: string; size: number }[] = [];
    pulseItems.forEach((item) => {
      for (let k = 0; k < item.count; k += 1) {
        const u = (k + 0.5) / item.count;
        const pt = item.curve.getPoint(u);
        seeds.push({ p: [pt.x, pt.y, pt.z], color: item.color, size: 0.8 + ((k * 7) % 5) / 8 });
      }
    });
    return buildParticleGeometry(seeds);
  }, [pulseItems]);
  const pulseMat = useMemo(() => createSoftPointsMaterial(compact ? 0.4 : 0.34, 1), [compact]);
  useEffect(
    () => () => {
      pulseGeom.dispose();
      pulseMat.dispose();
    },
    [pulseGeom, pulseMat],
  );
  const elapsed = useRef(0);
  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    if (active && mf > 0) {
      elapsed.current += dt * mf * settings.speed;
      clock.value += dt * Math.max(0.3, settings.speed);
    }
    if (pulseItems.length === 0) return;
    const attr = pulseGeom.getAttribute("position") as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const tmp = new THREE.Vector3();
    let i = 0;
    pulseItems.forEach((item) => {
      for (let k = 0; k < item.count; k += 1) {
        const base = (k + 0.5) / item.count;
        const u = mf > 0 ? (base + elapsed.current * item.speed) % 1 : base;
        item.curve.getPoint(u, tmp);
        arr[i * 3] = tmp.x;
        arr[i * 3 + 1] = tmp.y;
        arr[i * 3 + 2] = tmp.z;
        i += 1;
      }
    });
    attr.needsUpdate = true;
  });

  /* Quiet depth dust + nebula glows in the stage background. */
  const dust = useMemo(() => {
    const rand = seededRandom(5521);
    const count = Math.round((compact ? 60 : 130) * Math.min(1.4, detail) * Math.max(0.4, settings.particleDensity));
    const seeds: { p: [number, number, number]; color: string; size: number }[] = [];
    for (let i = 0; i < count; i += 1) {
      const a = rand() * Math.PI * 2;
      const r = 2.8 + rand() * 6.4;
      seeds.push({
        p: [Math.cos(a) * r, (rand() - 0.5) * 5.2, Math.sin(a) * r - 1],
        color: rand() > 0.6 ? palette.accent : palette.cool,
        size: 0.35 + rand() * 1.2,
      });
    }
    return buildParticleGeometry(seeds);
  }, [compact, detail, settings.particleDensity, palette.accent, palette.cool]);
  const dustMat = useMemo(() => createSoftPointsMaterial(0.07, 0.2), []);
  const dustRef = useRef<THREE.Points>(null);
  useEffect(
    () => () => {
      dust.dispose();
      dustMat.dispose();
    },
    [dust, dustMat],
  );
  useFrame((_, delta) => {
    if (dustRef.current && active && mf > 0) dustRef.current.rotation.y += Math.min(delta, 0.05) * 0.01 * mf * settings.speed;
  });

  const labeled = useMemo(() => {
    if (!settings.showLabels) return new Set<string>();
    if (!compact) return new Set(names);
    const ranked = [...names].sort((a, b) => (strength[b] ?? 0) - (strength[a] ?? 0));
    return new Set(ranked.slice(0, 4));
  }, [settings.showLabels, compact, names, strength]);

  return (
    <>
      {glowTex && (
        <>
          <sprite position={[0.4, 0.4, -6.5]} scale={[17, 12, 1]}>
            <spriteMaterial map={glowTex} color={palette.cool} transparent opacity={0.12} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </sprite>
          <sprite position={[-0.6, -0.4, -2.5]} scale={[7, 6, 1]}>
            <spriteMaterial map={glowTex} color={palette.accent} transparent opacity={0.07} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </sprite>
        </>
      )}
      <points ref={dustRef} geometry={dust} material={dustMat} frustumCulled={false} renderOrder={-1} />

      {/* Spatial reference rings with calibrated ticks so depth reads clearly. */}
      <group>
        {GUIDE_RINGS.map((ring, i) => (
          <mesh key={i} rotation={ring.rotation}>
            <torusGeometry args={[3.35, 0.005, 6, 160]} />
            <meshBasicMaterial color={palette.neutral} transparent opacity={0.15} depthWrite={false} toneMapped={false} />
          </mesh>
        ))}
        <CorrTicks radius={3.35} count={72} color={palette.cool} opacity={0.24} rotation={[0, 0, 0]} />
        <CorrTicks radius={3.05} count={48} color={palette.cool} opacity={0.12} rotation={[Math.PI / 2, 0, 0]} />
      </group>

      {/* Correlation links: curved flow tubes */}
      <group>
        {edges.map((e) => (
          <mesh key={e.key} geometry={e.geometry} material={e.material} renderOrder={3} frustumCulled={false} />
        ))}
        {pulseItems.length > 0 && <points geometry={pulseGeom} material={pulseMat} frustumCulled={false} renderOrder={5} />}
      </group>

      {/* Asset nodes */}
      <group>
        {symbols.map((s) => {
          const pos = positions[s.symbol];
          if (!pos) return null;
          const isSelected = selected === s.symbol;
          const isHovered = hovered === s.symbol;
          const showLabel = labeled.has(s.symbol) || isSelected || isHovered;
          return (
            <CorrNode
              key={s.symbol}
              symbol={s.symbol}
              name={s.name}
              color={classColor(s.asset_class, palette)}
              position={pos}
              selected={isSelected}
              hovered={isHovered}
              showLabel={settings.showLabels && showLabel}
              compact={compact}
              material={material}
              glowTex={glowTex}
              mf={mf}
              speed={settings.speed}
              accent={palette.accent}
              onSelect={(sym) => onSelect(sym)}
              onHover={onHover}
            />
          );
        })}
      </group>
    </>
  );
}

/* ── Canvas wrapper ───────────────────────────────────────────────────────── */

export default function CorrelationScene(props: CorrelationSceneProps) {
  const { settings, reducedMotion, active, resetSignal } = props;
  return (
    <VizCanvas
      settings={settings}
      reducedMotion={reducedMotion}
      active={active}
      resetSignal={resetSignal}
      cameraPosition={[0.5, 2.0, 9.5]}
      fov={40}
      near={0.1}
      far={60}
      orbit={{
        minDistance: 4.4,
        maxDistance: 16,
        enablePan: false,
        rotateSpeed: 0.62,
        zoomSpeed: 0.72,
        autoRotateSpeed: 0.48,
      }}
    >
      <SceneContent {...props} />
    </VizCanvas>
  );
}
