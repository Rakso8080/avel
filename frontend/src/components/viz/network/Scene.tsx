"use client";

/**
 * Market Intelligence Network — 3D scene.
 *
 * Everything on screen maps to /api/viz/network data:
 *  - node colour = quote direction (or role colour when no quote exists),
 *  - node geometry = role identity (focus sphere + glass shell, sector hub,
 *    peers, benchmark, currency torus, rates cylinder, macro octahedron),
 *  - node size = role plus the strength of 90-session co-movement,
 *  - links = catalog classification (sector, benchmark, currency, geography,
 *    rates, macro) and computed co-movement where the backend produced it,
 *  - flowing light travels only along focus links and represents relationships,
 *    not measured money flows.
 *
 * The focus orbits, calibrated tick rings, soft dust and starfield are stage
 * dressing: quiet, deterministic and never tied to fake data.
 */
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import { VizCanvas } from "@/components/viz/engine/VizCanvas";
import { CommandDeck } from "@/components/viz/engine/CommandDeck";
import { makeGlowTexture, seededRandom } from "@/components/viz/engine/glow";
import {
  buildParticleGeometry,
  buildStarGeometry,
  createFlowClock,
  createFlowMaterial,
  createSoftPointsMaterial,
  createStarMaterial,
  type FlowClock,
} from "@/components/viz/engine/particles";
import { VIZ_PALETTES, materialProps, motionFactor, qualitySpec } from "@/lib/viz/presets";
import type { NetworkNode, NetworkResponse, VizPalette, VizSettings } from "@/lib/viz/types";
import { layoutNetwork, type LaidOutEdge, type LaidOutNode, type LinkFilter } from "./layout";

export type NetworkSceneProps = {
  view: NetworkResponse;
  settings: VizSettings;
  reducedMotion: boolean;
  active: boolean;
  resetSignal: number;
  compact: boolean;
  linkFilter: LinkFilter;
  selectedId: string;
  hoveredId: string | null;
  onHover: (id: string | null) => void;
  onSelect: (id: string) => void;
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

function nodeColor(node: NetworkNode, palette: VizPalette): string {
  if (node.kind === "sector") return palette.accent2;
  const change = node.quote?.change_pct;
  if (change !== null && change !== undefined && Number.isFinite(change)) {
    if (change > 0.001) return palette.up;
    if (change < -0.001) return palette.down;
    return palette.neutral;
  }
  switch (node.kind) {
    case "focus":
      return palette.ink;
    case "index":
      return palette.cool;
    case "currency":
      return palette.accent;
    case "rates":
      return palette.accent2;
    case "macro":
      return palette.hot;
    case "country":
      return palette.cool;
    default:
      return palette.neutral;
  }
}

/* ── Stage dressing ───────────────────────────────────────────────────────── */

const STAR_TINTS = ["#d7e6ff", "#b7d0ff", "#ffffff", "#ffe8c9"];

function Starfield({ settings, palette, active, reducedMotion }: { settings: VizSettings; palette: VizPalette; active: boolean; reducedMotion: boolean }) {
  const gl = useThree((s) => s.gl);
  const time = useMemo(() => ({ value: 0 }), []);
  const geometry = useMemo(() => {
    const detail = qualitySpec(settings.quality).detail;
    const density = Math.min(1.5, Math.max(0.5, settings.particleDensity));
    const count = Math.round(1300 * detail * density);
    const rand = seededRandom(712367);
    const arr: { p: [number, number, number]; color: string; size: number; phase: number }[] = [];
    for (let i = 0; i < count; i += 1) {
      const u = rand() * 2 - 1;
      const theta = rand() * Math.PI * 2;
      const radius = 15 + rand() * 26;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      arr.push({
        p: [Math.cos(theta) * s * radius, u * radius * 0.82, Math.sin(theta) * s * radius - 6],
        color: rand() > 0.72 ? STAR_TINTS[Math.floor(rand() * STAR_TINTS.length)] : palette.cool,
        size: 1.0 + Math.pow(rand(), 3.0) * 3.0,
        phase: rand() * Math.PI * 2,
      });
    }
    return buildStarGeometry(arr);
  }, [settings.quality, settings.particleDensity, palette.cool]);
  const material = useMemo(() => createStarMaterial(time, Math.min(2, gl.getPixelRatio()), 0.7), [time, gl]);
  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );
  useFrame((_, delta) => {
    if (active && !reducedMotion) time.value += Math.min(delta, 0.05);
  });
  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={-2} />;
}

/** Calibrated tick marks around a circular rail — gives the stage a scientific instrument feel. */
function OrbitTicks({
  radius,
  count,
  color,
  opacity,
  y,
  alternating = true,
}: {
  radius: number;
  count: number;
  color: string;
  opacity: number;
  y: number;
  alternating?: boolean;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    for (let i = 0; i < count; i += 1) {
      const a = (i / count) * Math.PI * 2;
      const long = alternating && i % 4 === 0;
      p.set(Math.cos(a) * radius, y, Math.sin(a) * radius);
      s.set(long ? 1.6 : 1, long ? 2.6 : 1.2, long ? 1.6 : 1);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [radius, count, y, alternating]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]} frustumCulled={false} renderOrder={1}>
      <boxGeometry args={[0.011, 0.11, 0.011]} />
      <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} toneMapped={false} />
    </instancedMesh>
  );
}

function StageDressing({
  palette,
  glowTex,
  settings,
  active,
  reducedMotion,
}: {
  palette: VizPalette;
  glowTex: THREE.Texture | null;
  settings: VizSettings;
  active: boolean;
  reducedMotion: boolean;
}) {
  const dustRef = useRef<THREE.Points>(null);
  const time = useMemo(() => ({ value: 0 }), []);
  const dust = useMemo(() => {
    const detail = qualitySpec(settings.quality).detail;
    const rand = seededRandom(4410);
    const count = Math.round(120 * Math.min(1.4, detail) * Math.max(0.4, settings.particleDensity));
    const arr: { p: [number, number, number]; color: string; size: number }[] = [];
    for (let i = 0; i < count; i += 1) {
      const a = rand() * Math.PI * 2;
      const r = 2.4 + rand() * 5.2;
      arr.push({
        p: [Math.cos(a) * r, (rand() - 0.5) * 4.2, Math.sin(a) * r - 0.8],
        color: rand() > 0.6 ? palette.accent : palette.cool,
        size: 0.4 + rand() * 1.3,
      });
    }
    return buildParticleGeometry(arr);
  }, [settings.quality, settings.particleDensity, palette.accent, palette.cool]);
  const dustMat = useMemo(() => createSoftPointsMaterial(0.07, 0.26), []);
  useEffect(
    () => () => {
      dust.dispose();
      dustMat.dispose();
    },
    [dust, dustMat],
  );
  useFrame((_, delta) => {
    if (!active || reducedMotion) return;
    time.value += Math.min(delta, 0.05) * settings.speed;
    if (dustRef.current) dustRef.current.rotation.y = time.value * 0.012;
  });

  return (
    <group>
      {glowTex && (
        <>
          <sprite position={[0, 0.15, -6]} scale={[15, 10, 1]}>
            <spriteMaterial map={glowTex} color={palette.cool} transparent opacity={0.06} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </sprite>
          <sprite position={[0, 0.05, -1.2]} scale={[5.2, 5.2, 1]}>
            <spriteMaterial map={glowTex} color={palette.accent} transparent opacity={0.05} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </sprite>
        </>
      )}
      <points ref={dustRef} geometry={dust} material={dustMat} frustumCulled={false} renderOrder={0} />

      {/* Machined observatory deck: the network is an instrument mounted on a floor, not a floating cloud. */}
      <CommandDeck radius={4.55} y={-1.98} palette={palette} rings={[1.45, 3.15, 4.15]} innerRadius={1.45} tickRadius={4.4} tickCount={96} tickOpacity={0.24} />

      {/* Plinth and gimbal cradle under the focus asset (sits at the world origin). */}
      <group position={[0, -1.98, 0]}>
        <mesh position={[0, 0.08, 0]}>
          <cylinderGeometry args={[1.0, 1.04, 0.15, 64]} />
          <meshPhysicalMaterial color="#0e1526" metalness={0.9} roughness={0.28} clearcoat={0.4} envMapIntensity={1.25} />
        </mesh>
        <mesh position={[0, 0.165, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.93, 0.014, 10, 128]} />
          <meshBasicMaterial color={palette.accent} transparent opacity={0.6} toneMapped={false} />
        </mesh>
        {[0, 1, 2, 3, 4, 5].map((k) => {
          const a = (k / 6) * Math.PI * 2;
          return (
            <mesh key={k} position={[Math.cos(a) * 0.8, 0.235, Math.sin(a) * 0.8]} rotation={[0, -a, 0]}>
              <boxGeometry args={[0.32, 0.14, 0.09]} />
              <meshStandardMaterial color="#1b2740" metalness={0.85} roughness={0.3} envMapIntensity={1.1} />
            </mesh>
          );
        })}
        <mesh position={[0, 0.86, 0]}>
          <cylinderGeometry args={[0.22, 0.38, 1.38, 40]} />
          <meshPhysicalMaterial color="#131c30" metalness={0.92} roughness={0.24} clearcoat={0.35} envMapIntensity={1.3} />
        </mesh>
        <mesh position={[0, 1.52, 0]}>
          <torusGeometry args={[0.42, 0.045, 14, 64]} />
          <meshPhysicalMaterial color="#d5deee" metalness={0.98} roughness={0.16} clearcoat={0.5} envMapIntensity={1.6} />
        </mesh>
        <mesh position={[0, 1.57, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.3, 0.018, 10, 64]} />
          <meshBasicMaterial color={palette.accent} transparent opacity={0.75} toneMapped={false} />
        </mesh>
      </group>

      {/* Inclined orbit rail */}
      <mesh rotation={[Math.PI / 2 + 0.16, 0.2, 0.1]} position={[0, 0.1, 0]}>
        <torusGeometry args={[3.5, 0.005, 6, 200]} />
        <meshBasicMaterial color={palette.accent} transparent opacity={0.11} depthWrite={false} toneMapped={false} />
      </mesh>
    </group>
  );
}

/* ── Nodes ────────────────────────────────────────────────────────────────── */

function NodeObject({
  laid,
  settings,
  palette,
  glowTex,
  selected,
  hovered,
  compact,
  reducedMotion,
  active,
  onHover,
  onSelect,
}: {
  laid: LaidOutNode;
  settings: VizSettings;
  palette: VizPalette;
  glowTex: THREE.Texture | null;
  selected: boolean;
  hovered: boolean;
  compact: boolean;
  reducedMotion: boolean;
  active: boolean;
  onHover: (id: string | null) => void;
  onSelect: (id: string) => void;
}) {
  const node = laid.node;
  const r = laid.radius;
  const color = nodeColor(node, palette);
  const mat = surfaceProps(settings);
  const focus = node.kind === "focus";
  const emissive = selected ? 0.34 : hovered ? 0.2 : focus ? 0.08 : 0.04;
  const ringRef = useRef<THREE.Mesh>(null);
  const orbitRef = useRef<THREE.Group>(null);
  const spinRef = useRef<THREE.Group>(null);
  const hitRef = useRef<THREE.Mesh>(null);

  const labelVisible = selected || hovered || (settings.showLabels && (!compact || focus));
  const labelY = laid.labelDir === "below" ? -(r + 0.26) : r + 0.23;
  const glowScale = focus ? r * 5.4 : r * 4.0;

  useFrame(({ camera, clock }) => {
    const ring = ringRef.current;
    if (ring) {
      ring.quaternion.copy(camera.quaternion);
      if (selected || hovered) {
        const m = motionFactor(settings, reducedMotion);
        const wave = selected && m > 0 ? 0.5 + 0.5 * Math.sin(clock.elapsedTime * 2.2 * settings.speed) : 0;
        ring.scale.setScalar((selected ? 1 : 0.94) + (selected ? 0.16 * wave : 0));
        const ringMat = ring.material as THREE.MeshBasicMaterial;
        ringMat.opacity = selected ? 0.78 - 0.34 * wave : 0.5;
      }
    }
    const m = motionFactor(settings, reducedMotion);
    if (focus && orbitRef.current && m > 0) {
      orbitRef.current.rotation.y = clock.elapsedTime * 0.2 * m * settings.speed;
      orbitRef.current.rotation.x = 0.24 + Math.sin(clock.elapsedTime * 0.16 * m * settings.speed) * 0.08;
    }
    if (spinRef.current && m > 0 && !focus) {
      spinRef.current.rotation.y += 0.0016 * m * settings.speed;
    }
  });

  const shape = (() => {
    switch (node.kind) {
      case "sector":
        return <icosahedronGeometry args={[r, 0]} />;
      case "index":
        return <icosahedronGeometry args={[r, 1]} />;
      case "currency":
        return <torusGeometry args={[r * 0.86, r * 0.34, 22, 48]} />;
      case "rates":
        return <cylinderGeometry args={[r * 0.82, r * 0.82, r * 2.0, 36]} />;
      case "macro":
        return <octahedronGeometry args={[r * 1.08, 0]} />;
      case "country":
      case "focus":
      case "peer":
      default:
        return <sphereGeometry args={[r, focus ? 64 : 36, focus ? 64 : 36]} />;
    }
  })();

  const flat = node.kind === "macro";
  const shapeRotation: [number, number, number] =
    node.kind === "currency" ? [0.55, 0.35, 0.2] : node.kind === "sector" ? [0.35, 0.5, 0.15] : [0, 0, 0];

  return (
    <>
      {glowTex && (
        <sprite position={laid.position} scale={[glowScale, glowScale, 1]}>
          <spriteMaterial
            map={glowTex}
            color={color}
            transparent
            opacity={selected || hovered ? 0.38 : focus ? 0.2 : 0.1}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </sprite>
      )}

      <group ref={spinRef} position={laid.position}>
        <mesh rotation={shapeRotation} renderOrder={2}>
          {shape}
          <meshPhysicalMaterial
            color={color}
            emissive={color}
            emissiveIntensity={emissive}
            flatShading={flat}
            envMapIntensity={1.15}
            {...mat}
          />
        </mesh>

        {/* Focus: glass shell + inner core read as a precious object rather than a plain ball. */}
        {focus && (
          <>
            <mesh renderOrder={3}>
              <sphereGeometry args={[r * 1.26, 48, 48]} />
              <meshPhysicalMaterial
                color={palette.accent}
                transparent
                opacity={0.14}
                roughness={0.06}
                metalness={0.1}
                clearcoat={1}
                clearcoatRoughness={0.05}
                envMapIntensity={1.6}
                depthWrite={false}
              />
            </mesh>
            <mesh position={[0.12, 0.16, 0.22]} scale={0.42} renderOrder={3}>
              <sphereGeometry args={[r, 24, 24]} />
              <meshBasicMaterial color={palette.accent} transparent opacity={0.55} toneMapped={false} blending={THREE.AdditiveBlending} depthWrite={false} />
            </mesh>
            <mesh rotation={[Math.PI / 2 + 0.1, 0, 0]}>
              <torusGeometry args={[r * 1.42, 0.006, 6, 96]} />
              <meshBasicMaterial color={palette.accent} transparent opacity={0.42} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
            </mesh>
          </>
        )}

        {/* Sector hub: faceted core with a constellation cage. */}
        {node.kind === "sector" && (
          <mesh rotation={[0.35, 0.5, 0.15]}>
            <icosahedronGeometry args={[r * 1.42, 1]} />
            <meshBasicMaterial color={color} wireframe transparent opacity={0.2} depthWrite={false} toneMapped={false} />
          </mesh>
        )}

        {/* Benchmark: fine wire shell so it reads as an index basket. */}
        {node.kind === "index" && (
          <mesh>
            <icosahedronGeometry args={[r * 1.3, 0]} />
            <meshBasicMaterial color={color} wireframe transparent opacity={0.18} depthWrite={false} toneMapped={false} />
          </mesh>
        )}

        {/* Rates: collar rings around the yield cylinder. */}
        {node.kind === "rates" && (
          <>
            {[-0.55, 0.55].map((k) => (
              <mesh key={k} position={[0, k * r, 0]} rotation={[Math.PI / 2, 0, 0]}>
                <torusGeometry args={[r * 0.92, 0.006, 6, 40]} />
                <meshBasicMaterial color={palette.ink} transparent opacity={0.5} depthWrite={false} toneMapped={false} />
              </mesh>
            ))}
          </>
        )}

        {/* Macro: wire octahedron shell. */}
        {node.kind === "macro" && (
          <mesh>
            <octahedronGeometry args={[r * 1.38, 0]} />
            <meshBasicMaterial color={color} wireframe transparent opacity={0.22} depthWrite={false} toneMapped={false} />
          </mesh>
        )}

        {/* Geography: tilted meridian ring. */}
        {node.kind === "country" && (
          <mesh rotation={[0.55, 0.2, 0.32]}>
            <torusGeometry args={[r * 1.3, 0.008, 6, 48]} />
            <meshBasicMaterial color={color} transparent opacity={0.5} depthWrite={false} toneMapped={false} />
          </mesh>
        )}
      </group>

      {/* Focus orbit rings — stage dressing that anchors the centre. */}
      {focus && (
        <group ref={orbitRef} position={laid.position} rotation={[0.24, 0, 0]}>
          <mesh rotation={[Math.PI / 2 + 0.32, 0, 0.22]}>
            <torusGeometry args={[r * 1.62, 0.0065, 6, 128]} />
            <meshBasicMaterial color={palette.accent2} transparent opacity={0.5} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </mesh>
          <mesh rotation={[Math.PI / 2 - 0.48, 0.4, 0]}>
            <torusGeometry args={[r * 2.02, 0.005, 6, 128]} />
            <meshBasicMaterial color={palette.accent} transparent opacity={0.3} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </mesh>
        </group>
      )}

      {(selected || hovered) && (
        <mesh ref={ringRef} position={laid.position} renderOrder={6}>
          <ringGeometry args={[r * 1.68 + 0.05, r * 1.68 + 0.085, 64]} />
          <meshBasicMaterial
            color={selected ? palette.ink : color}
            transparent
            opacity={0.65}
            side={THREE.DoubleSide}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>
      )}

      {/* Generous invisible hit target for pointer interaction. */}
      <mesh
        ref={hitRef}
        position={laid.position}
        renderOrder={8}
        onPointerOver={(e) => {
          e.stopPropagation();
          onHover(node.id);
        }}
        onPointerOut={(e) => {
          e.stopPropagation();
          onHover(null);
        }}
        onClick={(e) => {
          e.stopPropagation();
          onSelect(node.id);
        }}
      >
        <sphereGeometry args={[Math.max(0.25, r * 1.9), 12, 12]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
      </mesh>

      {labelVisible && (
        <Html position={[laid.position[0], laid.position[1] + labelY, laid.position[2]]} center zIndexRange={[10, 0]} style={{ pointerEvents: "none" }}>
          <div
            aria-hidden="true"
            className={[
              "flex select-none items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[9.5px] font-medium leading-none backdrop-blur-sm",
              selected
                ? "border-[#c6f75a]/60 bg-[#0a1420]/92 text-white shadow-[0_4px_16px_rgba(0,0,0,0.45)]"
                : hovered
                ? "border-white/30 bg-[#0a1420]/88 text-white"
                : "border-white/10 bg-[#060d18]/72 text-[#cddae6]",
            ].join(" ")}
            style={compact ? { transform: "scale(0.94)" } : undefined}
          >
            <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: color }} />
            {node.label}
          </div>
        </Html>
      )}
    </>
  );
}

/* ── Edges + relationship particles ───────────────────────────────────────── */

type EdgeDatum = {
  id: string;
  geometry: THREE.TubeGeometry;
  material: THREE.ShaderMaterial;
  curve: THREE.QuadraticBezierCurve3;
  color: string;
  baseOpacity: number;
  kind: LaidOutEdge["kind"];
  touchesFocus: boolean;
  source: string;
  target: string;
  corrAbs: number | null;
};

function EdgeLayer({
  laidEdges,
  palette,
  settings,
  reducedMotion,
  active,
  compact,
  linkFilter,
  emphasisId,
}: {
  laidEdges: LaidOutEdge[];
  palette: VizPalette;
  settings: VizSettings;
  reducedMotion: boolean;
  active: boolean;
  compact: boolean;
  linkFilter: LinkFilter;
  emphasisId: string;
}) {
  const q = qualitySpec(settings.quality);
  const detail = Math.max(0.65, q.detail);
  const clock: FlowClock = useMemo(() => createFlowClock(), []);

  const data = useMemo<EdgeDatum[]>(() => {
    const out: EdgeDatum[] = [];
    for (const le of laidEdges) {
      const corr = le.correlation;
      const hasCorr = corr !== null && Math.abs(corr) >= 0.02;
      if (linkFilter === "comovement" && !hasCorr) continue;

      let color = palette.cool;
      let radius = 0.0088;
      let baseOpacity = 0.5;
      let corrAbs: number | null = null;

      if (hasCorr && linkFilter !== "classification") {
        const abs = Math.min(1, Math.abs(corr as number));
        corrAbs = abs;
        color = (corr as number) >= 0 ? palette.accent : palette.down;
        radius = 0.008 + 0.014 * abs;
        baseOpacity = 0.55 + 0.45 * abs;
      } else if (le.kind === "focus-sector") {
        radius = 0.0125;
        baseOpacity = 0.82;
      } else if (le.kind === "peer-sector") {
        baseOpacity = 0.42;
      } else if (le.kind === "focus-peer") {
        baseOpacity = 0.56;
      } else {
        baseOpacity = 0.46;
      }

      const a = new THREE.Vector3(le.a[0], le.a[1], le.a[2]);
      const b = new THREE.Vector3(le.b[0], le.b[1], le.b[2]);
      const mid = a.clone().add(b).multiplyScalar(0.5);
      const outward = mid.lengthSq() > 0.0001 ? mid.clone().normalize() : new THREE.Vector3(0, 1, 0);
      const lift = le.touchesFocus ? 0.36 : 0.26;
      const control = mid.clone().add(outward.multiplyScalar(lift)).add(new THREE.Vector3(0, le.touchesFocus ? 0.1 : 0.02, 0));
      const curve = new THREE.QuadraticBezierCurve3(a, control, b);
      const geometry = new THREE.TubeGeometry(curve, Math.round((compact ? 24 : 36) * detail), radius, 6, false);
      const strength = corrAbs ?? 0.35;
      const material = createFlowMaterial(clock, color, {
        base: baseOpacity * 0.72,
        pulse: baseOpacity * 1.45,
        speed: le.touchesFocus ? 0.22 + strength * 0.24 : 0.12 + strength * 0.1,
        repeat: 1.3 + strength,
      });
      out.push({
        id: le.edge.id,
        geometry,
        material,
        curve,
        color,
        baseOpacity,
        kind: le.kind,
        touchesFocus: le.touchesFocus,
        source: le.edge.source,
        target: le.edge.target,
        corrAbs,
      });
    }
    return out;
  }, [laidEdges, palette, linkFilter, compact, detail, clock]);

  useEffect(
    () => () =>
      data.forEach((d) => {
        d.geometry.dispose();
        d.material.dispose();
      }),
    [data],
  );

  // Particles: only along focus links, only while motion is on.
  const particleItems = useMemo(() => {
    const density = Math.max(0.25, settings.particleDensity);
    return data
      .filter((d) => d.touchesFocus)
      .map((d) => {
        const strength = d.corrAbs ?? 0.35;
        const count = Math.min(6, Math.max(2, Math.round((1.6 + strength * 2.4) * density * (compact ? 0.8 : 1) * Math.min(1.3, detail))));
        return { curve: d.curve, color: d.color, count, speed: 0.07 + 0.11 * strength };
      });
  }, [data, settings.particleDensity, compact, detail]);

  const focus = emphasisId === "focus" || !emphasisId;

  return (
    <group>
      {data.map((d) => {
        const incident = focus || d.source === emphasisId || d.target === emphasisId;
        const opacity = Math.max(0.1, Math.min(1.25, d.baseOpacity * (incident ? (focus ? 1 : 1.25) : 0.42)));
        d.material.uniforms.uOpacity.value = opacity;
        return <mesh key={d.id} geometry={d.geometry} material={d.material} renderOrder={4} frustumCulled={false} />;
      })}
      <FlowParticles items={particleItems} settings={settings} reducedMotion={reducedMotion} active={active} compact={compact} />
    </group>
  );
}

function FlowParticles({
  items,
  settings,
  reducedMotion,
  active,
  compact,
}: {
  items: { curve: THREE.QuadraticBezierCurve3; color: string; count: number; speed: number }[];
  settings: VizSettings;
  reducedMotion: boolean;
  active: boolean;
  compact: boolean;
}) {
  const motion = motionFactor(settings, reducedMotion);

  const phases = useMemo(() => {
    const arr: { item: number; phase: number; jitter: number; size: number }[] = [];
    items.forEach((item, idx) => {
      for (let k = 0; k < item.count; k += 1) {
        arr.push({ item: idx, phase: (k + 0.5) / item.count, jitter: 0.85 + ((k * 37) % 23) / 100, size: 0.75 + ((k * 13) % 7) / 10 });
      }
    });
    return arr;
  }, [items]);

  const geometry = useMemo(() => {
    const seeds = phases.map((p) => {
      const item = items[p.item];
      const pt = item.curve.getPoint(p.phase);
      return { p: [pt.x, pt.y, pt.z] as [number, number, number], color: item.color, size: p.size };
    });
    return buildParticleGeometry(seeds);
  }, [phases, items]);

  const material = useMemo(() => createSoftPointsMaterial(compact ? 0.38 : 0.35, 1), [compact]);
  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );

  const elapsed = useRef(0);
  useFrame((_, delta) => {
    if (motion <= 0 || phases.length === 0 || !active) return;
    elapsed.current += Math.min(delta, 0.05) * motion * settings.speed;
    const attr = geometry.getAttribute("position") as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const t = elapsed.current;
    const tmp = new THREE.Vector3();
    for (let i = 0; i < phases.length; i += 1) {
      const p = phases[i];
      const item = items[p.item];
      let u = (p.phase + t * item.speed * p.jitter) % 1;
      if (u < 0) u += 1;
      item.curve.getPoint(u, tmp);
      arr[i * 3] = tmp.x;
      arr[i * 3 + 1] = tmp.y;
      arr[i * 3 + 2] = tmp.z;
    }
    attr.needsUpdate = true;
  });

  if (phases.length === 0) return null;
  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={6} />;
}

/* ── Scene contents + canvas wrapper ──────────────────────────────────────── */

function SceneContents(props: NetworkSceneProps) {
  const { view, settings, compact, linkFilter, selectedId, hoveredId, reducedMotion, active, onHover, onSelect } = props;
  const palette = VIZ_PALETTES[settings.palette];
  const layout = useMemo(() => layoutNetwork(view.nodes, view.edges), [view]);
  const glowTex = useMemo(() => makeGlowTexture(128), []);
  useEffect(() => () => glowTex?.dispose(), [glowTex]);

  const effectiveSelected = layout.nodes.some((n) => n.node.id === selectedId) ? selectedId : "focus";

  useEffect(() => {
    document.body.style.cursor = hoveredId ? "pointer" : "";
    return () => {
      document.body.style.cursor = "";
    };
  }, [hoveredId]);

  return (
    <>
      <Starfield settings={settings} palette={palette} active={active} reducedMotion={reducedMotion} />
      <StageDressing palette={palette} glowTex={glowTex} settings={settings} active={active} reducedMotion={reducedMotion} />
      <EdgeLayer
        laidEdges={layout.edges}
        palette={palette}
        settings={settings}
        reducedMotion={reducedMotion}
        active={active}
        compact={compact}
        linkFilter={linkFilter}
        emphasisId={hoveredId ?? effectiveSelected}
      />
      {layout.nodes.map((laid) => (
        <NodeObject
          key={laid.node.id}
          laid={laid}
          settings={settings}
          palette={palette}
          glowTex={glowTex}
          selected={laid.node.id === effectiveSelected}
          hovered={laid.node.id === hoveredId}
          compact={compact}
          reducedMotion={reducedMotion}
          active={active}
          onHover={onHover}
          onSelect={onSelect}
        />
      ))}
    </>
  );
}

export default function NetworkScene(props: NetworkSceneProps) {
  const { settings, reducedMotion, active, resetSignal, compact, onSelect } = props;
  const cameraPosition: [number, number, number] = compact ? [0.1, 1.7, 11.4] : [0.15, 1.5, 8.9];
  return (
    <VizCanvas
      settings={settings}
      reducedMotion={reducedMotion}
      active={active}
      resetSignal={resetSignal}
      cameraPosition={cameraPosition}
      fov={40}
      near={0.1}
      far={180}
      orbit={{
        minDistance: compact ? 6.5 : 4.6,
        maxDistance: 19,
        rotateSpeed: 0.55,
        zoomSpeed: 0.65,
        enablePan: false,
        minPolarAngle: 0.25,
        maxPolarAngle: Math.PI - 0.25,
        autoRotateSpeed: 0.38,
      }}
      onPointerMissed={() => onSelect("focus")}
    >
      <SceneContents {...props} />
    </VizCanvas>
  );
}

/** Exported for the page's legend/table colour mapping so DOM and 3D never disagree. */
export { nodeColor };
