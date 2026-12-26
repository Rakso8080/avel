"use client";

/**
 * Compact Correlation Web — premium compact scene.
 *
 * Assets become polished glass-collared beads placed by correlation distance.
 * Links exist only for the strongest pairs (|rho| >= 0.55, else top pairs) and
 * are curved flow tubes: positive = up colour, negative = down colour, thicker
 * and brighter with |rho|. Light pulses travel only on the selected asset's
 * links; all other links stay quiet.
 */
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import type { ThreeEvent } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import { VizCanvas } from "@/components/viz/engine/VizCanvas";
import { ResponsiveCamera } from "@/components/viz/engine/ResponsiveCamera";
import {
  createFlowClock,
  createFlowMaterial,
  type FlowClock,
} from "@/components/viz/engine/particles";
import { VIZ_PALETTES, motionFactor } from "@/lib/viz/presets";
import type { CorrelationResponse, VizPalette, VizSettings } from "@/lib/viz/types";
import { classColor, networkStrength } from "@/components/viz/correlation/layout";
import { strongestPairs } from "../miniLayout";
import { CurvePulses, Dust, ObsidianFloor, StageGlow, useGlowTexture, type PulseItem } from "../kit";

export type CorrelationWebSceneProps = {
  symbols: CorrelationResponse["symbols"];
  matrix: (number | null)[][];
  positions: [number, number, number][];
  selected: string | null;
  onSelect: (symbol: string) => void;
  settings: VizSettings;
  reducedMotion: boolean;
  active: boolean;
  resetSignal: number;
};

const FLOOR_Y = -1.85;

type EdgeDatum = {
  key: string;
  curve: THREE.QuadraticBezierCurve3;
  geometry: THREE.TubeGeometry;
  material: THREE.ShaderMaterial;
  color: string;
  abs: number;
  a: string;
  b: string;
};

function AssetNode({
  symbol,
  color,
  position,
  selected,
  showLabel,
  palette,
  glowTex,
  reducedMotion,
  onSelect,
}: {
  symbol: string;
  color: string;
  position: [number, number, number];
  selected: boolean;
  showLabel: boolean;
  palette: VizPalette;
  glowTex: THREE.Texture | null;
  reducedMotion: boolean;
  onSelect: (symbol: string) => void;
}) {
  const groupRef = useRef<THREE.Group>(null);
  const scaleRef = useRef(1);
  const phase = useMemo(() => symbol.charCodeAt(0) * 0.37 + symbol.length, [symbol]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const target = selected ? 1.32 : 1;
    scaleRef.current += (target - scaleRef.current) * (1 - Math.exp(-dt * 10));
    const grp = groupRef.current;
    if (!grp) return;
    grp.scale.setScalar(scaleRef.current);
    const t = state.clock.elapsedTime;
    grp.position.y = reducedMotion ? 0 : Math.sin(t * 0.8 + phase) * 0.018 + (selected ? Math.sin(t * 1.8) * 0.02 : 0);
  });

  return (
    <group position={position}>
      {glowTex && (
        <sprite scale={selected ? [1.05, 1.05, 1] : [0.66, 0.66, 1]}>
          <spriteMaterial
            map={glowTex}
            color={color}
            transparent
            opacity={selected ? 0.5 : 0.26}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </sprite>
      )}
      <group ref={groupRef}>
        <mesh>
          <sphereGeometry args={[0.082, 36, 36]} />
          <meshPhysicalMaterial
            color={color}
            emissive={color}
            emissiveIntensity={selected ? 0.38 : 0.09}
            metalness={0.52}
            roughness={0.17}
            clearcoat={0.95}
            clearcoatRoughness={0.08}
            envMapIntensity={1.5}
          />
        </mesh>
        {/* Glass envelope */}
        <mesh>
          <sphereGeometry args={[0.12, 32, 32]} />
          <meshPhysicalMaterial
            color={color}
            transparent
            opacity={0.075}
            metalness={0.05}
            roughness={0.05}
            clearcoat={1}
            clearcoatRoughness={0.04}
            envMapIntensity={1.7}
            depthWrite={false}
          />
        </mesh>
        {/* Machined collar */}
        <mesh rotation={[Math.PI / 2 + 0.3, 0.2, 0.12]}>
          <torusGeometry args={[0.108, 0.0075, 8, 48]} />
          <meshPhysicalMaterial color="#7e98b3" metalness={0.95} roughness={0.26} envMapIntensity={1.3} />
        </mesh>
        {selected && (
          <mesh rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.155, 0.178, 48]} />
            <meshBasicMaterial color={palette.ink} transparent opacity={0.72} side={THREE.DoubleSide} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </mesh>
        )}
      </group>

      <mesh
        onClick={(e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation();
          onSelect(symbol);
        }}
      >
        <sphereGeometry args={[0.2, 10, 10]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
      </mesh>

      {showLabel && (
        <Html position={[0, 0.27, 0]} center zIndexRange={[8, 0]} style={{ pointerEvents: "none" }}>
          <span
            aria-hidden="true"
            className="whitespace-nowrap rounded-full border px-1.5 py-0.5 font-mono text-[9px] font-medium leading-none tracking-[0.03em] backdrop-blur-sm"
            style={{
              borderColor: selected ? palette.accent : "rgba(255,255,255,0.14)",
              background: selected ? "rgba(8,20,28,0.95)" : "rgba(6,13,24,0.82)",
              color: selected ? "#ffffff" : "#c9d6e2",
              opacity: selected ? 1 : 0.88,
            }}
          >
            {symbol}
          </span>
        </Html>
      )}
    </group>
  );
}

function SceneContent({
  symbols,
  matrix,
  positions,
  selected,
  onSelect,
  settings,
  reducedMotion,
  active,
  resetSignal,
}: CorrelationWebSceneProps) {
  const palette = VIZ_PALETTES[settings.palette];
  const glowTex = useGlowTexture();
  const mf = motionFactor(settings, reducedMotion);
  const clock: FlowClock = useMemo(() => createFlowClock(), []);
  const symList = useMemo(() => symbols.map((s) => s.symbol), [symbols]);

  const edges = useMemo<EdgeDatum[]>(() => {
    if (symbols.length < 2 || matrix.length !== symbols.length) return [];
    // Show the |rho| >= 0.55 set only when it carries enough structure; otherwise show the strongest pairs.
    const strong = strongestPairs(symList, matrix, 26, 0.55);
    const chosen = strong.length >= 6 ? strong : strongestPairs(symList, matrix, 12, 0);
    const out: EdgeDatum[] = [];
    for (const p of chosen) {
      const a = positions[p.i];
      const b = positions[p.j];
      if (!a || !b) continue;
      const abs = Math.abs(p.rho);
      const va = new THREE.Vector3(a[0], a[1], a[2]);
      const vb = new THREE.Vector3(b[0], b[1], b[2]);
      const mid = va.clone().add(vb).multiplyScalar(0.5);
      const radial = mid.lengthSq() > 1e-5 ? mid.clone().normalize() : new THREE.Vector3(0, 1, 0);
      const control = mid.clone().add(radial.multiplyScalar(0.3)).add(new THREE.Vector3(0, 0.22, 0));
      const curve = new THREE.QuadraticBezierCurve3(va, control, vb);
      const color = p.rho >= 0 ? palette.up : palette.down;
      const geometry = new THREE.TubeGeometry(curve, 30, 0.0072 + 0.014 * abs, 6, false);
      const material = createFlowMaterial(clock, color, {
        base: 0.5,
        pulse: 1.05,
        speed: 0.16 + 0.2 * abs,
        repeat: 1.15 + abs,
      });
      out.push({ key: `${p.a}|${p.b}`, curve, geometry, material, color, abs, a: p.a, b: p.b });
    }
    return out;
  }, [symbols.length, matrix, symList, positions, palette.up, palette.down, clock]);

  useEffect(
    () => () =>
      edges.forEach((e) => {
        e.geometry.dispose();
        e.material.dispose();
      }),
    [edges],
  );

  // Pulse packets travel only on the selected asset's links.
  const pulses = useMemo<PulseItem[]>(() => {
    const density = Math.max(0.3, settings.particleDensity);
    const focus = selected;
    return edges
      .filter((e) => focus !== null && (e.a === focus || e.b === focus))
      .map((e) => ({
        curve: e.curve,
        color: e.color,
        count: Math.min(3, Math.max(1, Math.round((1 + e.abs * 1.8) * density))),
        speed: 0.08 + e.abs * 0.11,
      }));
  }, [edges, selected, settings.particleDensity]);

  useFrame((_, delta) => {
    if (active && mf > 0) clock.value += Math.min(delta, 0.05) * mf * Math.max(0.3, settings.speed);
  });

  const strength = useMemo(() => networkStrength(symList, matrix), [symList, matrix]);
  const labelled = useMemo(() => {
    if (!settings.showLabels) return new Set<string>();
    if (symList.length <= 8) return new Set(symList);
    const ranked = [...symList].sort((a, b) => (strength[b] ?? 0) - (strength[a] ?? 0));
    const set = new Set(ranked.slice(0, 6));
    if (selected) set.add(selected);
    return set;
  }, [settings.showLabels, symList, strength, selected]);

  return (
    <>
      <ResponsiveCamera position={[0.4, 1.12, 4.65]} target={[0, -0.14, 0]} maxScale={1.8} />
      <StageGlow glowTex={glowTex} palette={palette} coolPos={[0.3, 0.6, -5.0]} coolScale={13} accentPos={[0, 0.3, -4.8]} accentScale={6.0} />
      <Dust count={Math.round(96 * Math.max(0.5, settings.particleDensity))} seed={5521} radius={2.5} height={3.0} y={0.1} palette={palette} size={0.17} opacity={0.42} />

      <ObsidianFloor radius={2.55} y={FLOOR_Y} palette={palette} rings={[1.25, 1.95]} minimal />

      {/* A faint spatial cage gives the cloud clear depth without clutter. */}
      <group rotation={[0.16, 0.3, 0]}>
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[2.0, 0.0045, 6, 160]} />
          <meshBasicMaterial color={palette.cool} transparent opacity={0.14} depthWrite={false} toneMapped={false} />
        </mesh>
      </group>

      {edges.map((e) => {
        const incident = selected !== null && (e.a === selected || e.b === selected);
        const opacity = selected ? (incident ? 0.88 + e.abs * 0.45 : 0.12) : 0.58 + e.abs * 0.5;
        e.material.uniforms.uOpacity.value = opacity;
        return <mesh key={e.key} geometry={e.geometry} material={e.material} frustumCulled={false} renderOrder={3} />;
      })}
      <CurvePulses items={pulses} size={0.32} opacity={1} active={active} reducedMotion={reducedMotion} speed={Math.max(0.3, settings.speed)} />

      {symbols.map((s, i) => {
        const pos = positions[i];
        if (!pos) return null;
        const isSelected = s.symbol === selected;
        return (
          <AssetNode
            key={s.symbol}
            symbol={s.symbol}
            color={classColor(s.asset_class, palette)}
            position={pos}
            selected={isSelected}
            showLabel={labelled.has(s.symbol) || isSelected}
            palette={palette}
            glowTex={glowTex}
            reducedMotion={reducedMotion}
            onSelect={onSelect}
          />
        );
      })}
    </>
  );
}

export default function CorrelationWebScene(props: CorrelationWebSceneProps) {
  const { settings, reducedMotion, active, resetSignal } = props;
  return (
    <VizCanvas
      settings={settings}
      reducedMotion={reducedMotion}
      active={active}
      resetSignal={resetSignal}
      cameraPosition={[0.4, 1.12, 4.65]}
      fov={40}
      near={0.05}
      far={80}
      orbit={{
        target: [0, -0.14, 0],
        minDistance: 2.7,
        maxDistance: 7.6,
        autoRotateSpeed: 0.5,
        rotateSpeed: 0.55,
        zoomSpeed: 0.65,
        enablePan: false,
        minPolarAngle: 0.35,
        maxPolarAngle: 1.5,
      }}
    >
      <SceneContent {...props} />
    </VizCanvas>
  );
}
