"use client";

/**
 * Portfolio Universe — 3D scene.
 *
 * Real portfolio data only:
 *  - one thin orbit ring per asset class (from allocation.by_class); radius follows weight
 *  - one body per holding (from holdings), size follows sqrt(portfolio weight), colour by class
 *  - cash as one body on the Cash ring when the backend allocation includes it
 *  - the central core is the portfolio itself (no invented value)
 *
 * Interaction: hover read-out, click to select (body enlarges, ring + beam), click
 * empty space to clear. Everything animates only when motion is allowed.
 */
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import { VizCanvas } from "@/components/viz/engine/VizCanvas";
import { CommandDeck } from "@/components/viz/engine/CommandDeck";
import { makeGlowTexture, seededRandom } from "@/components/viz/engine/glow";
import { buildParticleGeometry, createSoftPointsMaterial } from "@/components/viz/engine/particles";
import { materialProps, motionFactor, qualitySpec } from "@/lib/viz/presets";
import type { VizPalette, VizSettings } from "@/lib/viz/types";
import type { UniverseBody, UniverseModel, UniverseRing } from "./model";

export type PortfolioSceneProps = {
  universe: UniverseModel;
  palette: VizPalette;
  settings: VizSettings;
  reducedMotion: boolean;
  active: boolean;
  compact: boolean;
  resetSignal: number;
  selectedId: string | null;
  hoveredId: string | null;
  onSelect: (id: string | null) => void;
  onHover: (id: string | null) => void;
};

/* ── Camera fit (keeps the whole universe visible in portrait, compact and fullscreen) ── */

function CameraFit({ fitRadius, resetSignal }: { fitRadius: number; resetSignal: number }) {
  const camera = useThree((s) => s.camera);
  const width = useThree((s) => s.size.width);
  const height = useThree((s) => s.size.height);
  useEffect(() => {
    let raf = 0;
    raf = requestAnimationFrame(() => {
      const aspect = Math.max(0.42, width / Math.max(1, height));
      const vFov = ((camera as THREE.PerspectiveCamera).fov * Math.PI) / 180;
      const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
      const half = Math.min(vFov, hFov) / 2;
      const dist = Math.max(6.8, (fitRadius / Math.max(0.05, Math.sin(half))) * 1.02);
      const dir = new THREE.Vector3(0, 0.36, 1).normalize();
      camera.position.copy(dir.multiplyScalar(dist));
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();
    });
    return () => cancelAnimationFrame(raf);
  }, [camera, width, height, fitRadius, resetSignal]);
  return null;
}

/* ── Soft additive glow sprite ─────────────────────────────────────────────── */

function Glow({ color, opacity, scale, position = [0, 0, 0] }: { color: string; opacity: number; scale: number; position?: [number, number, number] }) {
  const texture = useMemo(() => makeGlowTexture(128), []);
  const material = useMemo(() => {
    const m = new THREE.SpriteMaterial({
      map: texture ?? undefined,
      color: new THREE.Color(color),
      transparent: true,
      opacity,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    return m;
  }, [texture, color, opacity]);
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => () => texture?.dispose(), [texture]);
  if (!texture) return null;
  return <sprite position={position} scale={[scale, scale, 1]} material={material} renderOrder={2} />;
}

/* ── Central core ──────────────────────────────────────────────────────────── */

function Core({ palette, settings, reducedMotion, compact }: { palette: VizPalette; settings: VizSettings; reducedMotion: boolean; compact: boolean }) {
  const spinRef = useRef<THREE.Group>(null);
  const mf = motionFactor(settings, reducedMotion);
  const detail = qualitySpec(settings.quality).detail >= 1.2 ? 2 : 1;
  const mat = materialProps(settings.material);
  useFrame((_, delta) => {
    if (spinRef.current && mf > 0) spinRef.current.rotation.y += Math.min(delta, 0.05) * 0.18 * mf * settings.speed;
  });
  const coreR = compact ? 0.28 : 0.33;
  return (
    <group>
      <Glow color={palette.accent} opacity={0.5} scale={compact ? 1.9 : 2.2} />
      <group ref={spinRef}>
        <mesh>
          <icosahedronGeometry args={[coreR, detail]} />
          <meshPhysicalMaterial color={palette.accent} emissive={palette.accent} emissiveIntensity={0.5} metalness={0.5} roughness={0.32} {...mat} />
        </mesh>
        <mesh rotation={[0.4, 0.2, 0.6]}>
          <icosahedronGeometry args={[coreR * 1.5, 1]} />
          <meshBasicMaterial color={palette.accent} wireframe transparent opacity={0.15} toneMapped={false} depthWrite={false} />
        </mesh>
      </group>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <torusGeometry args={[compact ? 0.5 : 0.6, 0.005, 8, 96]} />
        <meshBasicMaterial color={palette.accent} transparent opacity={0.4} toneMapped={false} depthWrite={false} />
      </mesh>
    </group>
  );
}

/* ── Asset-class orbit ring with label ─────────────────────────────────────── */

function OrbitRing({ ring, showLabel, compact }: { ring: UniverseRing; showLabel: boolean; compact: boolean }) {
  const labelPos: [number, number, number] = [
    Math.cos(ring.labelAngle) * ring.radius,
    0.03,
    Math.sin(ring.labelAngle) * ring.radius,
  ];
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[Math.max(0.05, ring.radius - 0.007), ring.radius + 0.007, 128]} />
        <meshBasicMaterial color={ring.color} transparent opacity={0.26} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} />
      </mesh>
      {showLabel && !compact && (
        <Html position={labelPos} center zIndexRange={[10, 0]} style={{ pointerEvents: "none" }}>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-white/[0.08] bg-[#060d18]/70 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-[0.12em] text-[#dfe8ee] backdrop-blur-sm">
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: ring.color }} aria-hidden="true" />
            {ring.label}
            <span className="font-sans text-[9px] font-medium normal-case tracking-normal text-[#93a6ba]">{ring.weightPct.toFixed(1)}%</span>
          </span>
        </Html>
      )}
    </group>
  );
}

/* ── Holding / cash body ───────────────────────────────────────────────────── */

function BodyMesh({
  body,
  settings,
  reducedMotion,
  compact,
  selected,
  hovered,
  labelVisible,
  onSelect,
  onHover,
}: {
  body: UniverseBody;
  settings: VizSettings;
  reducedMotion: boolean;
  compact: boolean;
  selected: boolean;
  hovered: boolean;
  labelVisible: boolean;
  onSelect: (id: string | null) => void;
  onHover: (id: string | null) => void;
}) {
  const gl = useThree((s) => s.gl);
  const sphereRef = useRef<THREE.Mesh>(null);
  const ringRef = useRef<THREE.Mesh>(null);
  const mf = motionFactor(settings, reducedMotion);
  const mat = materialProps(settings.material);
  const segments = compact ? 18 : 26;

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const t = state.clock.elapsedTime;
    if (sphereRef.current) {
      const bob = mf > 0 ? Math.sin(t * (0.85 + settings.speed * 0.4) + body.phase) * 0.026 * mf : 0;
      sphereRef.current.position.y = bob;
      const targetScale = selected ? 1.24 : hovered ? 1.12 : 1;
      const cur = sphereRef.current.scale.x;
      const next = cur + (targetScale - cur) * Math.min(1, dt * 10);
      sphereRef.current.scale.setScalar(next);
    }
    if (ringRef.current) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 1.8 * Math.max(0.5, settings.speed));
      const active = selected || hovered;
      const matRing = ringRef.current.material as THREE.MeshBasicMaterial;
      matRing.opacity = selected ? 0.62 + 0.26 * pulse : hovered ? 0.55 : 0;
      ringRef.current.scale.setScalar(1 + (selected && mf > 0 ? 0.1 * pulse * Math.min(1, mf + 0.3) : 0));
      ringRef.current.visible = active;
    }
  });

  useEffect(
    () => () => {
      try {
        gl.domElement.style.cursor = "grab";
      } catch {
        /* ignore */
      }
    },
    [gl],
  );

  const setCursor = (value: string) => {
    try {
      gl.domElement.style.cursor = value;
    } catch {
      /* ignore */
    }
  };

  const baseGlow = 0.14 + Math.min(0.2, body.weightPct * 0.004);
  const glowOpacity = selected ? 0.5 : hovered ? 0.38 : baseGlow;
  const glowScale = body.size * (selected ? 6.6 : hovered ? 5.4 : 4.4);

  return (
    <group position={[body.x, body.y, body.z]}>
      <Glow color={body.color} opacity={glowOpacity} scale={glowScale} />

      <mesh
        ref={sphereRef}
        onPointerOver={(e: ThreeEvent<PointerEvent>) => {
          e.stopPropagation();
          setCursor("pointer");
          onHover(body.id);
        }}
        onPointerOut={(e: ThreeEvent<PointerEvent>) => {
          e.stopPropagation();
          setCursor("grab");
          onHover(null);
        }}
        onClick={(e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation();
          onSelect(body.id);
        }}
      >
        <sphereGeometry args={[body.size, segments, segments]} />
        <meshPhysicalMaterial
          color={body.color}
          emissive={body.color}
          emissiveIntensity={selected ? 0.6 : hovered ? 0.38 : 0.1}
          metalness={0.55}
          roughness={0.32}
          {...mat}
        />
      </mesh>

      {/* Selection / hover ring */}
      <mesh ref={ringRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.01, 0]} visible={false} renderOrder={1}>
        <ringGeometry args={[body.size * 1.55, body.size * 1.74, 44]} />
        <meshBasicMaterial color={body.color} transparent opacity={0} side={THREE.DoubleSide} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>

      {/* Light beam for the selected body */}
      {selected && (
        <>
          <mesh position={[0, 0.85, 0]} renderOrder={1}>
            <cylinderGeometry args={[0.008, 0.008, 1.7, 8]} />
            <meshBasicMaterial color={body.color} transparent opacity={0.42} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 1.7, 0]} renderOrder={1}>
            <ringGeometry args={[0.055, 0.095, 28]} />
            <meshBasicMaterial color={body.color} transparent opacity={0.72} side={THREE.DoubleSide} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </mesh>
        </>
      )}

      {labelVisible && (
        <Html position={[0, body.size + 0.21, 0]} center zIndexRange={[18, 0]} style={{ pointerEvents: "none" }}>
          <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-white/10 bg-[#060d18]/75 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold tracking-wide text-[#edf3f7] backdrop-blur-sm">
            {body.symbol}
            <span className="font-sans text-[9px] font-medium text-[#93a6ba]">{body.weightPct.toFixed(1)}%</span>
          </span>
        </Html>
      )}
    </group>
  );
}

/* ── Restrained star dust ──────────────────────────────────────────────────── */

function Dust({ settings, palette, compact }: { settings: VizSettings; palette: VizPalette; compact: boolean }) {
  const detail = qualitySpec(settings.quality).detail;
  const count = Math.max(20, Math.round((compact ? 72 : 132) * detail * settings.particleDensity));
  const seeds = useMemo(() => {
    const rand = seededRandom(90210);
    const out: { p: [number, number, number]; color: string; size: number }[] = [];
    for (let i = 0; i < count; i += 1) {
      const r = 2.6 + rand() * 4.8;
      const a = rand() * Math.PI * 2;
      out.push({
        p: [Math.cos(a) * r, (rand() - 0.5) * 3.4, Math.sin(a) * r],
        color: rand() > 0.65 ? palette.cool : palette.ink,
        size: 0.4 + rand() * 1.4,
      });
    }
    return out;
  }, [count, palette.cool, palette.ink]);
  const geometry = useMemo(() => buildParticleGeometry(seeds), [seeds]);
  const material = useMemo(() => createSoftPointsMaterial(0.08, 0.36), []);
  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );
  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={-1} />;
}

/* ── Scene ─────────────────────────────────────────────────────────────────── */

export default function PortfolioScene({
  universe,
  palette,
  settings,
  reducedMotion,
  active,
  compact,
  resetSignal,
  selectedId,
  hoveredId,
  onSelect,
  onHover,
}: PortfolioSceneProps) {
  const labelIds = useMemo(() => {
    const ids = new Set<string>();
    if (selectedId) ids.add(selectedId);
    if (hoveredId) ids.add(hoveredId);
    if (settings.showLabels) {
      // While a body is selected only its label shows (the scene stays uncluttered).
      // With nothing selected, label the largest weights so the universe is readable.
      if (!selectedId) {
        const ranked = universe.bodies.slice().sort((a, b) => b.weightPct - a.weightPct);
        (compact ? ranked.slice(0, 3) : ranked.slice(0, 4)).forEach((b) => ids.add(b.id));
      }
    }
    return ids;
  }, [universe, selectedId, hoveredId, settings.showLabels, compact]);

  // Fit the camera to the real reach of the rings and bodies (not a fixed guess),
  // so small portfolios fill the stage and larger ones still stay in frame.
  const fitRadius = useMemo(() => {
    const reach = Math.max(
      1.1,
      ...universe.rings.map((r) => r.radius),
      ...universe.bodies.map((b) => Math.hypot(b.x, b.z)),
    );
    return reach + (compact ? 0.8 : 0.6);
  }, [universe, compact]);

  return (
    <VizCanvas
      settings={settings}
      reducedMotion={reducedMotion}
      active={active}
      resetSignal={resetSignal}
      cameraPosition={[0, 2.8, 8.6]}
      fov={40}
      near={0.1}
      far={90}
      orbit={{
        minDistance: 3.2,
        maxDistance: 26,
        maxPolarAngle: Math.PI * 0.9,
        minPolarAngle: 0.12,
        rotateSpeed: 0.55,
        zoomSpeed: 0.65,
        autoRotateSpeed: 0.42,
      }}
      onPointerMissed={() => onSelect(null)}
    >
      <CameraFit fitRadius={fitRadius} resetSignal={resetSignal} />
      <Dust settings={settings} palette={palette} compact={compact} />
      {/* Observatory deck: a machined base under the asset orbits with a graduated spindle */}
      <CommandDeck
        radius={Math.min(9, fitRadius + 0.55)}
        y={-1.65}
        palette={palette}
        rings={[fitRadius * 0.52, fitRadius * 0.82]}
        tickRadius={Math.min(8.6, fitRadius + 0.28)}
        tickCount={96}
        tickOpacity={0.26}
      />
      <mesh position={[0, -0.86, 0]}>
        <cylinderGeometry args={[0.05, 0.11, 1.58, 20]} />
        <meshPhysicalMaterial color="#4d6b8a" metalness={0.96} roughness={0.22} clearcoat={0.5} envMapIntensity={1.35} />
      </mesh>
      {[-0.35, -0.85, -1.28].map((yy, i) => (
        <mesh key={yy} position={[0, yy, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.16 - i * 0.025, 0.016, 8, 32]} />
          <meshPhysicalMaterial color="#8eaac6" metalness={0.96} roughness={0.2} envMapIntensity={1.4} />
        </mesh>
      ))}
      <mesh position={[0, -1.55, 0]}>
        <cylinderGeometry args={[0.36, 0.46, 0.16, 40]} />
        <meshPhysicalMaterial color="#17304a" metalness={0.94} roughness={0.28} clearcoat={0.5} envMapIntensity={1.2} />
      </mesh>
      <mesh position={[0, -1.46, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.33, 0.008, 6, 56]} />
        <meshBasicMaterial color={palette.accent} transparent opacity={0.34} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>
      <Core palette={palette} settings={settings} reducedMotion={reducedMotion} compact={compact} />
      {universe.rings.map((ring) => (
        <OrbitRing key={ring.key} ring={ring} showLabel={settings.showLabels && !selectedId} compact={compact} />
      ))}
      {universe.bodies.map((body) => (
        <BodyMesh
          key={body.id}
          body={body}
          settings={settings}
          reducedMotion={reducedMotion}
          compact={compact}
          selected={selectedId === body.id}
          hovered={hoveredId === body.id}
          labelVisible={labelIds.has(body.id)}
          onSelect={onSelect}
          onHover={onHover}
        />
      ))}
    </VizCanvas>
  );
}
