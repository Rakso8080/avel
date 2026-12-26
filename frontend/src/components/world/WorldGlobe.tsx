"use client";

/**
 * World Monitor — interactive 3D globe (Three.js via React Three Fiber).
 *
 * Every visual is driven by data from GET /api/world/overview:
 *  - the realistic Earth is shader-lit from NASA Blue Marble / Black Marble
 *    imagery with relief, ocean glints, clouds, atmosphere and real UTC sun,
 *  - countries are tinted on the surface by the selected indicator,
 *  - marker colour + size follow the selected indicator,
 *  - open trading sessions get a gold ring,
 *  - flow arcs and particles follow the active flow layer and each flow's strength.
 *
 * Drag to orbit, scroll to zoom, click a marker to select a country. Loaded only
 * on the client (next/dynamic, ssr:false) and paused when off-screen or hidden.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { mesh } from "topojson-client";
import worldTopo from "world-atlas/countries-110m.json";
import EarthBody from "@/components/earth/EarthBody";
import { makeGlowTexture } from "@/components/viz/engine/glow";
import {
  buildParticleGeometry,
  buildStarGeometry,
  createFlowClock,
  createFlowMaterial,
  createSoftPointsMaterial,
  createStarMaterial,
  type FlowClock,
} from "@/components/viz/engine/particles";
import { VizEnvironment } from "@/components/viz/engine/SceneEnvironment";
import {
  GLOBE_OPEN,
  flowColor,
  flowsForLayer,
  indicatorValue,
  latLonToVec3,
  markerColor,
  markerScale,
  nearestAngle,
  spinForLon,
  type IndicatorId,
  type MarkerPalette,
  type WorldCountry,
  type WorldFlow,
} from "./worldData";

export type FlowLayerId = "momentum" | "trade" | "off";

export type WorldGlobeProps = {
  countries: WorldCountry[];
  flows: WorldFlow[];
  indicator: IndicatorId;
  flowLayer: FlowLayerId;
  activeCodes: string[];
  selectedCode: string | null;
  compareCodes: string[];
  hoveredCode: string | null;
  reducedMotion: boolean;
  /** True while the canvas is on screen and the tab is visible. */
  active: boolean;
  resetSignal: number;
  /** Optional appearance overrides from the shared visualisation settings. */
  markerPalette?: MarkerPalette;
  dpr?: [number, number];
  antialias?: boolean;
  rimColor?: string;
  cloudOpacity?: number;
  onSelect: (code: string) => void;
  onHover: (code: string | null, clientX?: number, clientY?: number) => void;
};

const INITIAL_SPIN = -1.05;

/* ── Small deterministic PRNG for the starfield ──────────────────────────── */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ── Starfield: size-varied soft stars with a slow twinkle ───────────────── */

const STAR_TINTS = ["#dfeaff", "#8fb2ff", "#ffffff", "#ffe7d2", "#b9ccff", "#ffd7e4"];

function Stars({ active, reducedMotion }: { active: boolean; reducedMotion: boolean }) {
  const gl = useThree((s) => s.gl);
  const time = useMemo(() => ({ value: 0 }), []);
  const geometry = useMemo(() => {
    const rand = mulberry32(20261225);
    const count = 2200;
    const arr: { p: [number, number, number]; color: string; size: number; phase: number }[] = [];
    for (let i = 0; i < count; i += 1) {
      const u = rand() * 2 - 1;
      const theta = rand() * Math.PI * 2;
      const r = 16 + rand() * 30;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      const bright = Math.pow(rand(), 3.2);
      arr.push({
        p: [Math.cos(theta) * s * r, u * r, Math.sin(theta) * s * r],
        color: STAR_TINTS[Math.floor(rand() * STAR_TINTS.length)],
        size: 1.1 + bright * 3.4,
        phase: rand() * Math.PI * 2,
      });
    }
    // A few brighter navigation stars
    for (let i = 0; i < 70; i += 1) {
      const u = rand() * 2 - 1;
      const theta = rand() * Math.PI * 2;
      const r = 20 + rand() * 22;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      arr.push({
        p: [Math.cos(theta) * s * r, u * r, Math.sin(theta) * s * r],
        color: STAR_TINTS[Math.floor(rand() * 3)],
        size: 4.4 + rand() * 1.8,
        phase: rand() * Math.PI * 2,
      });
    }
    return buildStarGeometry(arr);
  }, []);
  const material = useMemo(() => createStarMaterial(time, Math.min(2, gl.getPixelRatio()), 0.92), [time, gl]);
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

/* ── Country borders from world-atlas (3D line segments on the sphere) ───── */

function segmentsFromMesh(mls: unknown, radius: number): THREE.BufferGeometry {
  const out: number[] = [];
  const lines = ((mls as { coordinates?: number[][][] })?.coordinates ?? []) as number[][][];
  for (const line of lines) {
    let prev: [number, number, number] | null = null;
    let prevLon = 0;
    for (const point of line) {
      const lon = point[0];
      const lat = point[1];
      if (typeof lon !== "number" || typeof lat !== "number") continue;
      const p = latLonToVec3(lat, lon, radius);
      if (prev && Math.abs(lon - prevLon) < 180) {
        out.push(prev[0], prev[1], prev[2], p[0], p[1], p[2]);
      }
      prev = p;
      prevLon = lon;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(out, 3));
  return g;
}

function Borders() {
  const geos = useMemo(() => {
    const topo = worldTopo as unknown as Parameters<typeof mesh>[0];
    const objects = (worldTopo as unknown as { objects: Record<string, never> }).objects;
    const coast = mesh(topo, objects.land);
    const inner = mesh(topo, objects.countries, (a: unknown, b: unknown) => a !== b);
    return { coast: segmentsFromMesh(coast, 1.0042), inner: segmentsFromMesh(inner, 1.0034) };
  }, []);
  useEffect(
    () => () => {
      geos.coast.dispose();
      geos.inner.dispose();
    },
    [geos],
  );
  return (
    <group>
      <lineSegments geometry={geos.inner} renderOrder={5}>
        <lineBasicMaterial color="#9cc0e6" transparent opacity={0.15} depthWrite={false} toneMapped={false} />
      </lineSegments>
      <lineSegments geometry={geos.coast} renderOrder={6}>
        <lineBasicMaterial color="#c4ddf5" transparent opacity={0.42} depthWrite={false} toneMapped={false} />
      </lineSegments>
    </group>
  );
}

/* ── Flow arcs + particles ───────────────────────────────────────────────── */

type ArcDatum = {
  curve: THREE.QuadraticBezierCurve3;
  tube: THREE.TubeGeometry;
  material: THREE.ShaderMaterial;
  color: THREE.Color;
  a: THREE.Vector3;
  b: THREE.Vector3;
  strength: number;
  count: number;
  speed: number;
};

function FlowArcs({ flows, reducedMotion, active, speed = 1 }: { flows: WorldFlow[]; reducedMotion: boolean; active?: boolean; speed?: number }) {
  const clock: FlowClock = useMemo(() => createFlowClock(), []);
  const glowTex = useMemo(() => makeGlowTexture(64), []);
  useEffect(() => () => glowTex?.dispose(), [glowTex]);

  const arcs = useMemo<ArcDatum[]>(() => {
    return flows.map((f) => {
      const a = new THREE.Vector3(...latLonToVec3(f.from.lat, f.from.lon, 1.018));
      const b = new THREE.Vector3(...latLonToVec3(f.to.lat, f.to.lon, 1.018));
      const strength = Math.max(0.1, Math.min(1, f.strength ?? 0.3));
      const mid = a.clone().add(b).normalize();
      const dist = a.distanceTo(b);
      mid.multiplyScalar(1.05 + Math.min(0.55, dist * 0.34) + strength * 0.13);
      const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
      const radius = 0.0034 + 0.0024 * strength;
      const tube = new THREE.TubeGeometry(curve, 56, radius, 6, false);
      const color = new THREE.Color(flowColor(f.kind));
      const material = createFlowMaterial(clock, flowColor(f.kind), {
        base: 0.10 + strength * 0.10,
        pulse: 0.55 + strength * 0.30,
        speed: 0.16 + strength * 0.26,
        repeat: 1.15 + Math.min(0.9, dist * 0.42),
      });
      return { curve, tube, material, color, a, b, strength, count: 2 + Math.round(strength * 4), speed: 0.06 + strength * 0.14 };
    });
  }, [flows, clock]);

  useEffect(
    () => () =>
      arcs.forEach((arc) => {
        arc.tube.dispose();
        arc.material.dispose();
      }),
    [arcs],
  );

  const particles = useMemo(() => {
    const phases: { arc: number; phase: number }[] = [];
    arcs.forEach((arc, idx) => {
      for (let k = 0; k < arc.count; k += 1) phases.push({ arc: idx, phase: (k + 0.5) / arc.count });
    });
    const seeds = phases.map((p) => {
      const arc = arcs[p.arc];
      const pt = arc.curve.getPoint(p.phase);
      return { p: [pt.x, pt.y, pt.z] as [number, number, number], color: `#${arc.color.getHexString()}`, size: 1 };
    });
    const g = buildParticleGeometry(seeds);
    return { geometry: g, phases };
  }, [arcs]);

  const pointsMaterial = useMemo(() => createSoftPointsMaterial(0.105, 0.95), []);
  useEffect(
    () => () => {
      particles.geometry.dispose();
      pointsMaterial.dispose();
    },
    [particles.geometry, pointsMaterial],
  );

  const elapsed = useRef(0);
  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    if (!reducedMotion && active !== false) {
      elapsed.current += dt;
      clock.value += dt * Math.max(0.25, speed);
    }
    if (arcs.length === 0) return;
    const attr = particles.geometry.getAttribute("position") as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const t = elapsed.current;
    particles.phases.forEach((p, i) => {
      const arc = arcs[p.arc];
      const u = reducedMotion ? p.phase : (p.phase + t * arc.speed) % 1;
      const v0 = arc.curve.v0;
      const v1 = arc.curve.v1;
      const v2 = arc.curve.v2;
      const iu = 1 - u;
      arr[i * 3] = iu * iu * v0.x + 2 * iu * u * v1.x + u * u * v2.x;
      arr[i * 3 + 1] = iu * iu * v0.y + 2 * iu * u * v1.y + u * u * v2.y;
      arr[i * 3 + 2] = iu * iu * v0.z + 2 * iu * u * v1.z + u * u * v2.z;
    });
    attr.needsUpdate = true;
  });

  if (arcs.length === 0) return null;
  return (
    <group>
      {arcs.map((arc, i) => (
        <mesh key={i} geometry={arc.tube} material={arc.material} frustumCulled={false} renderOrder={7} />
      ))}
      {glowTex &&
        arcs.map((arc, i) => (
          <group key={`port-${i}`}>
            <sprite position={arc.a} scale={[0.075 + arc.strength * 0.05, 0.075 + arc.strength * 0.05, 1]} renderOrder={8}>
              <spriteMaterial map={glowTex} color={arc.color} transparent opacity={0.55} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
            </sprite>
            <sprite position={arc.b} scale={[0.075 + arc.strength * 0.05, 0.075 + arc.strength * 0.05, 1]} renderOrder={8}>
              <spriteMaterial map={glowTex} color={arc.color} transparent opacity={0.55} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
            </sprite>
          </group>
        ))}
      {particles.phases.length > 0 && (
        <points geometry={particles.geometry} material={pointsMaterial} frustumCulled={false} renderOrder={9} />
      )}
    </group>
  );
}

/* ── Marker mesh ─────────────────────────────────────────────────────────── */

function MarkerMesh({
  country,
  indicator,
  value,
  scale,
  selected,
  open,
  compare,
  dimmed,
  reducedMotion,
  markerPalette,
  glowTex,
  pulseClock,
  onSelect,
  onHover,
}: {
  country: WorldCountry;
  indicator: IndicatorId;
  value: number | null;
  scale: number | null;
  selected: boolean;
  open: boolean;
  compare: boolean;
  dimmed: boolean;
  reducedMotion: boolean;
  markerPalette?: MarkerPalette;
  glowTex: THREE.Texture | null;
  pulseClock: { value: number };
  onSelect: (code: string) => void;
  onHover: (code: string | null, clientX?: number, clientY?: number) => void;
}) {
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  const pulseRef = useRef<THREE.Mesh>(null);
  const hitRef = useRef<THREE.Mesh>(null);
  const [isHover, setIsHover] = useState(false);

  /** Markers on the far side of the globe must not react to the pointer (the ocean has no handlers, so R3F would otherwise pass through it). */
  const facingCamera = (): boolean => {
    const mesh = hitRef.current;
    if (!mesh) return false;
    const world = new THREE.Vector3();
    mesh.getWorldPosition(world);
    const normal = world.clone().normalize();
    const toCamera = camera.position.clone().sub(world).normalize();
    return normal.dot(toCamera) > 0.04;
  };

  const { position, quaternion, core } = useMemo(() => {
    const pos = new THREE.Vector3(...latLonToVec3(country.lat, country.lon, 1.012));
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), pos.clone().normalize());
    return {
      position: pos,
      quaternion: q,
      core: value === null ? 0.0105 : 0.013 + 0.03 * (scale ?? 0.3),
    };
  }, [country.lat, country.lon, value, scale]);

  const baseColor = markerColor(indicator, value, markerPalette);
  const color = selected ? "#ffffff" : baseColor;

  useEffect(() => {
    return () => {
      gl.domElement.style.cursor = "grab";
    };
  }, [gl]);

  useFrame(() => {
    if (!selected || reducedMotion || !pulseRef.current) return;
    const t = pulseClock.value;
    const wave = 0.5 + 0.5 * Math.sin(t * 2.1);
    pulseRef.current.scale.setScalar(1 + 0.35 * wave);
    const mat = pulseRef.current.material as THREE.MeshBasicMaterial;
    mat.opacity = 0.5 - 0.28 * wave;
  });

  const glowScale = core * (selected ? 8.5 : isHover ? 7.2 : 4.3);

  return (
    <group>
      {/* soft luminous halo */}
      {!dimmed && glowTex && (
        <sprite position={position} scale={[glowScale, glowScale, 1]} renderOrder={3}>
          <spriteMaterial
            map={glowTex}
            color={baseColor}
            transparent
            opacity={selected ? 0.7 : isHover ? 0.56 : 0.36}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </sprite>
      )}

      {/* core: a small lit bead so it reads as a physical marker on the surface */}
      <mesh position={position} renderOrder={6}>
        <sphereGeometry args={[selected ? core * 1.12 : core, 20, 20]} />
        <meshPhysicalMaterial
          color={color}
          emissive={color}
          emissiveIntensity={selected ? 0.85 : isHover ? 0.6 : 0.38}
          roughness={0.22}
          metalness={0.3}
          clearcoat={0.7}
          clearcoatRoughness={0.2}
          envMapIntensity={1.2}
          transparent
          opacity={dimmed ? 0.22 : 1}
        />
      </mesh>

      {/* soft facing ring */}
      {!dimmed && (
        <mesh position={position} quaternion={quaternion} renderOrder={5}>
          <ringGeometry args={[core * 1.35, core * 1.92, 40]} />
          <meshBasicMaterial
            color={baseColor}
            transparent
            opacity={selected ? 0.85 : isHover ? 0.7 : 0.36}
            side={THREE.DoubleSide}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>
      )}

      {/* selected pulse ring + beacon */}
      {selected && !dimmed && (
        <>
          <mesh ref={pulseRef} position={position} quaternion={quaternion} renderOrder={4}>
            <ringGeometry args={[core * 2.5, core * 2.95, 56]} />
            <meshBasicMaterial
              color={baseColor}
              transparent
              opacity={0.5}
              side={THREE.DoubleSide}
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </mesh>
          <mesh position={position.clone().add(position.clone().normalize().multiplyScalar(0.05))} quaternion={quaternion} renderOrder={4}>
            <cylinderGeometry args={[0.0026, 0.0034, 0.1, 8, 1, true]} />
            <meshBasicMaterial color={baseColor} transparent opacity={0.6} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </mesh>
        </>
      )}

      {/* open trading session ring (static, gold) */}
      {open && !dimmed && !selected && (
        <mesh position={position} quaternion={quaternion} renderOrder={4}>
          <ringGeometry args={[core * 2.5, core * 2.85, 40]} />
          <meshBasicMaterial color={GLOBE_OPEN} transparent opacity={0.82} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} />
        </mesh>
      )}

      {/* compare ring */}
      {compare && !dimmed && !selected && (
        <mesh position={position} quaternion={quaternion} renderOrder={4}>
          <ringGeometry args={[core * 3.1, core * 3.35, 40]} />
          <meshBasicMaterial color="#ffffff" transparent opacity={0.55} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} />
        </mesh>
      )}

      {/* invisible hit target for pointer interaction */}
      {!dimmed && (
        <mesh
          ref={hitRef}
          position={position}
          renderOrder={10}
          onPointerOver={(e: ThreeEvent<PointerEvent>) => {
            if (!facingCamera()) return;
            e.stopPropagation();
            gl.domElement.style.cursor = "pointer";
            setIsHover(true);
            const ne = (e.nativeEvent ?? e) as PointerEvent;
            onHover(country.code, ne.clientX, ne.clientY);
          }}
          onPointerMove={(e: ThreeEvent<PointerEvent>) => {
            if (!facingCamera()) return;
            e.stopPropagation();
            const ne = (e.nativeEvent ?? e) as PointerEvent;
            onHover(country.code, ne.clientX, ne.clientY);
          }}
          onPointerOut={(e: ThreeEvent<PointerEvent>) => {
            e.stopPropagation();
            gl.domElement.style.cursor = "grab";
            setIsHover(false);
            onHover(null);
          }}
          onClick={(e: ThreeEvent<MouseEvent>) => {
            if (!facingCamera()) return;
            e.stopPropagation();
            onSelect(country.code);
          }}
        >
          <sphereGeometry args={[0.062, 10, 10]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
        </mesh>
      )}
    </group>
  );
}

/* ── Scene ───────────────────────────────────────────────────────────────── */

function Scene(props: WorldGlobeProps) {
  const {
    countries,
    flows,
    indicator,
    flowLayer,
    activeCodes,
    selectedCode,
    reducedMotion,
    hoveredCode,
    resetSignal,
    compareCodes,
    markerPalette,
    rimColor = "#4f86ff",
    cloudOpacity = 0.9,
    active = true,
    onSelect,
    onHover,
  } = props;
  const spinRef = useRef<THREE.Group>(null);
  const controlsRef = useRef<any>(null);
  const spin = useRef(INITIAL_SPIN);
  const target = useRef<number | null>(null);
  const interacting = useRef(false);
  const lastInteract = useRef(0);
  const pulseClock = useRef({ value: 0 });
  const glowTex = useMemo(() => makeGlowTexture(128), []);
  useEffect(() => () => glowTex?.dispose(), [glowTex]);

  const activeSet = useMemo(() => new Set(activeCodes), [activeCodes]);
  const values = useMemo(() => countries.map((c) => indicatorValue(c, indicator)), [countries, indicator]);
  const valueByCode = useMemo(() => {
    const map: Record<string, number | null> = {};
    countries.forEach((c, i) => {
      map[c.code] = values[i];
    });
    return map;
  }, [countries, values]);

  const visibleFlows = useMemo(() => flowsForLayer(flows, flowLayer), [flows, flowLayer]);
  const selected = useMemo(() => countries.find((c) => c.code === selectedCode) ?? null, [countries, selectedCode]);

  // Aim the globe so the selected country faces the camera (shortest rotation).
  useEffect(() => {
    target.current = selected ? nearestAngle(spinForLon(selected.lon), spin.current) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.code]);

  // Reset view: snap spin back to the initial angle and reset the camera.
  useEffect(() => {
    if (resetSignal === 0) return;
    spin.current = INITIAL_SPIN;
    if (spinRef.current) spinRef.current.rotation.y = INITIAL_SPIN;
    controlsRef.current?.reset?.();
    lastInteract.current = performance.now();
    target.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetSignal]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    pulseClock.current.value += dt;
    const g = spinRef.current;
    if (!g) return;
    if (target.current !== null) {
      spin.current += (target.current - spin.current) * (1 - Math.exp(-dt * 3));
      if (Math.abs(target.current - spin.current) < 0.0008) {
        spin.current = target.current;
        target.current = null;
      }
    } else if (!reducedMotion && active && !interacting.current && !hoveredCode && performance.now() - lastInteract.current > 2600) {
      spin.current += dt * 0.032;
    }
    g.rotation.y = spin.current;
  });

  return (
    <>
      <Stars active={active} reducedMotion={reducedMotion} />
      <VizEnvironment preset="cinematic" />
      <ambientLight intensity={0.38} color="#9fb8ff" />
      <directionalLight position={[4, 2.5, 4]} intensity={1.7} color="#e8f0ff" />
      <pointLight position={[-4, -1.5, -3]} intensity={18} distance={14} color="#2f5cff" />
      <pointLight position={[3.4, -1.8, 2.2]} intensity={7} distance={10} color="#ff4f87" />
      <pointLight position={[-2.5, 2.2, 2.6]} intensity={4} distance={9} color="#c6f75a" />

      <group ref={spinRef} rotation={[0, INITIAL_SPIN, 0]}>
        <EarthBody
          active={active}
          reducedMotion={reducedMotion}
          countries={countries}
          indicator={indicator}
          markerPalette={markerPalette}
          showOverlay
          rimColor={rimColor}
          cloudOpacity={cloudOpacity}
        />
        <Borders />
        <FlowArcs flows={visibleFlows} reducedMotion={reducedMotion} active={active} />
        {countries.map((c) => {
          const value = valueByCode[c.code] ?? null;
          return (
            <MarkerMesh
              key={c.code}
              country={c}
              indicator={indicator}
              value={value}
              scale={markerScale(values, value)}
              selected={c.code === selectedCode}
              open={Boolean(c.session && c.session.status === "open")}
              compare={compareCodes.includes(c.code)}
              dimmed={!activeSet.has(c.code)}
              reducedMotion={reducedMotion}
              markerPalette={markerPalette}
              glowTex={glowTex}
              pulseClock={pulseClock.current}
              onSelect={onSelect}
              onHover={onHover}
            />
          );
        })}
      </group>

      <OrbitControls
        ref={controlsRef}
        makeDefault
        enablePan={false}
        enableDamping
        dampingFactor={0.075}
        rotateSpeed={0.55}
        zoomSpeed={0.65}
        minDistance={2.15}
        maxDistance={5.4}
        minPolarAngle={0.35}
        maxPolarAngle={2.55}
        target={[0, 0, 0]}
        onStart={() => {
          interacting.current = true;
        }}
        onEnd={() => {
          interacting.current = false;
          lastInteract.current = performance.now();
        }}
      />
    </>
  );
}

/* ── Canvas wrapper ──────────────────────────────────────────────────────── */

export default function WorldGlobe(props: WorldGlobeProps) {
  return (
    <div className="h-full w-full" style={{ cursor: "grab" }}>
      <Canvas
        frameloop={props.active ? "always" : "never"}
        dpr={props.dpr ?? [1, 1.8]}
        gl={{ antialias: props.antialias ?? true, alpha: true, powerPreference: "high-performance" }}
        camera={{ fov: 36, near: 0.1, far: 140, position: [0, 0.42, 3.95] }}
        onCreated={({ gl }) => {
          gl.setClearColor(0x000000, 0);
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = 1.08;
          gl.domElement.style.cursor = "grab";
          gl.domElement.style.touchAction = "pan-y";
        }}
      >
        <Scene {...props} />
      </Canvas>
    </div>
  );
}
