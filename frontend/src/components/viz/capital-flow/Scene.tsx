"use client";

/**
 * Global Capital Flow — 3D scene.
 *
 * A shader-lit Earth with real geography (world-atlas borders, day/night
 * terminator from real UTC time) and one arc per flow in the payload:
 *  - tube + moving particle packets, count/speed driven by flow strength and the
 *    user's motion/particle settings,
 *  - colour per flow kind from the active palette,
 *  - selecting an arc rotates the globe so its midpoint faces the camera,
 *  - no motion is animated when motion = 0 or reduced motion is on.
 *
 * All flows are illustrative proxies or reference corridors from
 * /api/world/overview. The scene never presents them as measured capital flows.
 */
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { mesh } from "topojson-client";
import worldTopo from "world-atlas/countries-110m.json";
import EarthBody from "@/components/earth/EarthBody";
import { VizCanvas } from "@/components/viz/engine/VizCanvas";
import { glowSpriteMaterial, seededRandom } from "@/components/viz/engine/glow";
import {
  buildParticleGeometry,
  createFlowClock,
  createFlowMaterial,
  createSoftPointsMaterial,
  type FlowClock,
} from "@/components/viz/engine/particles";
import { VIZ_PALETTES, materialProps, motionFactor, qualitySpec } from "@/lib/viz/presets";
import type { VizPalette, VizSettings } from "@/lib/viz/types";
import { latLonToVec3, nearestAngle, spinForLon } from "@/components/world/worldData";
import { clampStrength, flowMidpoint, kindColor, routeEnds, type KeyedFlow } from "./flowModel";

export type FlowSceneProps = {
  flows: KeyedFlow[];
  selectedKey: string | null;
  hoveredKey: string | null;
  settings: VizSettings;
  reducedMotion: boolean;
  active: boolean;
  resetSignal: number;
  compact: boolean;
  onSelect: (key: string | null) => void;
  onHover: (key: string | null) => void;
};

const GLOBE_R = 1;
const INITIAL_SPIN = -1.75;

type MatProps = {
  metalness?: number;
  roughness?: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  transparent?: boolean;
  opacity?: number;
  envMapIntensity?: number;
};

/* ── Sun position (geographic frame) ─────────────────────────────────────── */

function sunVector(date: Date): THREE.Vector3 {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const dayOfYear = Math.floor((date.getTime() - start) / 86_400_000);
  const decl = -23.44 * Math.cos((2 * Math.PI * (dayOfYear + 10)) / 365);
  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60;
  const subsolarLon = (12 - utcHours) * 15;
  return new THREE.Vector3(...latLonToVec3(decl, subsolarLon, 1));
}

/* ── Shaders ─────────────────────────────────────────────────────────────── */

const EARTH_VERT = /* glsl */ `
  varying vec3 vNormalL;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  varying vec2 vUv;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vNormalL = normalize(normal);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const EARTH_FRAG = /* glsl */ `
  uniform vec3 uSun;
  uniform vec3 uNight;
  uniform vec3 uDay;
  uniform vec3 uRim;
  uniform vec3 uSpec;
  varying vec3 vNormalL;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  varying vec2 vUv;
  void main() {
    vec3 nl = normalize(vNormalL);
    vec3 nw = normalize(vNormalW);
    vec3 v = normalize(vViewDir);
    vec3 sunDir = normalize(uSun);
    float sun = dot(nl, sunDir);
    float day = smoothstep(-0.18, 0.38, sun);
    vec3 base = mix(uNight, uDay, day);
    // faint latitudinal banding gives the ocean depth without a texture download
    float band = sin(vUv.y * 54.0) * 0.5 + 0.5;
    base += vec3(0.010, 0.020, 0.030) * (band - 0.5);
    // warm scatter along the terminator
    float term = smoothstep(-0.06, 0.12, sun) * (1.0 - smoothstep(0.12, 0.40, sun));
    base += vec3(0.22, 0.10, 0.035) * term * 0.32;
    // subtle ocean glint on the day side
    vec3 r = reflect(-sunDir, nl);
    float spec = pow(max(dot(r, v), 0.0), 36.0) * day;
    base += uSpec * spec * 0.2;
    float fres = pow(1.0 - max(dot(nw, v), 0.0), 3.0);
    vec3 col = base + uRim * fres * (0.20 + 0.34 * day);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const ATMO_VERT = /* glsl */ `
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const ATMO_FRAG = /* glsl */ `
  uniform vec3 uColor;
  varying vec3 vNormalW;
  varying vec3 vViewDir;
  void main() {
    float rim = pow(1.0 - abs(dot(normalize(vNormalW), normalize(vViewDir))), 2.5);
    gl_FragColor = vec4(uColor * rim, rim * 0.9);
  }
`;

/* ── Starfield (static, deterministic) ───────────────────────────────────── */

function Stars({ count }: { count: number }) {
  const geometry = useMemo(() => {
    const rand = seededRandom(20261225);
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      const u = rand() * 2 - 1;
      const theta = rand() * Math.PI * 2;
      const r = 16 + rand() * 26;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      arr[i * 3] = Math.cos(theta) * s * r;
      arr[i * 3 + 1] = u * r;
      arr[i * 3 + 2] = Math.sin(theta) * s * r;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3));
    return g;
  }, [count]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <points geometry={geometry} frustumCulled={false}>
      <pointsMaterial color="#bcd2ea" size={0.08} sizeAttenuation transparent opacity={0.64} depthWrite={false} toneMapped={false} />
    </points>
  );
}

/* ── Graticule + country borders ─────────────────────────────────────────── */

function Graticule({ color }: { color: string }) {
  const geometry = useMemo(() => {
    const out: number[] = [];
    const pushLine = (pts: [number, number, number][]) => {
      for (let i = 1; i < pts.length; i += 1) {
        out.push(pts[i - 1][0], pts[i - 1][1], pts[i - 1][2], pts[i][0], pts[i][1], pts[i][2]);
      }
    };
    for (let lat = -60; lat <= 60; lat += 30) {
      const line: [number, number, number][] = [];
      for (let lon = -180; lon <= 180; lon += 6) line.push(latLonToVec3(lat, lon, 1.0015));
      pushLine(line);
    }
    for (let lon = -180; lon < 180; lon += 30) {
      const line: [number, number, number][] = [];
      for (let lat = -84; lat <= 84; lat += 6) line.push(latLonToVec3(lat, lon, 1.0015));
      pushLine(line);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(out, 3));
    return g;
  }, []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  return (
    <lineSegments geometry={geometry} renderOrder={2}>
      <lineBasicMaterial color={color} transparent opacity={0.07} depthWrite={false} toneMapped={false} />
    </lineSegments>
  );
}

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

function Borders({ color }: { color: string }) {
  const geos = useMemo(() => {
    const topo = worldTopo as unknown as Parameters<typeof mesh>[0];
    const objects = (worldTopo as unknown as { objects: Record<string, never> }).objects;
    const coast = mesh(topo, objects.land);
    const inner = mesh(topo, objects.countries, (a: unknown, b: unknown) => a !== b);
    return { coast: segmentsFromMesh(coast, 1.004), inner: segmentsFromMesh(inner, 1.003) };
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
      <lineSegments geometry={geos.inner} renderOrder={2}>
        <lineBasicMaterial color={color} transparent opacity={0.14} depthWrite={false} toneMapped={false} />
      </lineSegments>
      <lineSegments geometry={geos.coast} renderOrder={2}>
        <lineBasicMaterial color={color} transparent opacity={0.32} depthWrite={false} toneMapped={false} />
      </lineSegments>
    </group>
  );
}

/* ── Endpoint marker (physical material follows the shared material preset) ─ */

function Endpoint({
  position,
  color,
  size,
  mat,
}: {
  position: [number, number, number];
  color: string;
  size: number;
  mat: MatProps;
}) {
  const spriteMat = useMemo(() => glowSpriteMaterial(color, 0.62), [color]);
  useEffect(
    () => () => {
      if (spriteMat) {
        const map = spriteMat.map;
        spriteMat.dispose();
        map?.dispose();
      }
    },
    [spriteMat],
  );
  return (
    <group position={position}>
      <mesh renderOrder={6}>
        <sphereGeometry args={[size, 16, 16]} />
        <meshPhysicalMaterial color={color} emissive={color} emissiveIntensity={0.45} {...mat} />
      </mesh>
      {spriteMat && <sprite material={spriteMat} scale={[size * 7, size * 7, 1]} renderOrder={5} />}
    </group>
  );
}

/* ── 3D hub labels (canvas text sprites; toggled by settings.showLabels) ──── */

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, h / 2, w / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function makeLabelTexture(text: string, color: string): { texture: THREE.CanvasTexture; aspect: number } | null {
  if (typeof document === "undefined") return null;
  const clean = text.trim().slice(0, 34);
  if (!clean) return null;
  const fontSize = 30;
  const padX = 16;
  const height = 50;
  const font = `600 ${fontSize}px Inter, system-ui, -apple-system, "Segoe UI", sans-serif`;
  const measure = document.createElement("canvas").getContext("2d");
  if (!measure) return null;
  measure.font = font;
  const width = Math.max(56, Math.ceil(measure.measureText(clean).width) + padX * 2);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, width, height);
  roundedRect(ctx, 1.5, 1.5, width - 3, height - 3, (height - 3) / 2);
  ctx.fillStyle = "rgba(5, 11, 20, 0.82)";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
  ctx.stroke();
  ctx.font = font;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillStyle = color;
  ctx.fillText(clean, padX, height / 2 + 1);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return { texture, aspect: width / height };
}

function FlowLabel({ text, position, color }: { text: string; position: [number, number, number]; color: string }) {
  const label = useMemo(() => makeLabelTexture(text, color), [text, color]);
  useEffect(
    () => () => {
      label?.texture.dispose();
    },
    [label],
  );
  if (!label) return null;
  const h = 0.09;
  return (
    <sprite position={position} scale={[h * label.aspect, h, 1]} renderOrder={7}>
      <spriteMaterial map={label.texture} transparent opacity={0.96} depthWrite={false} toneMapped={false} />
    </sprite>
  );
}

/* ── Flow arcs, particles and hit targets ────────────────────────────────── */

type ArcDatum = {
  key: string;
  curve: THREE.QuadraticBezierCurve3;
  tube: THREE.TubeGeometry;
  hit: THREE.TubeGeometry;
  flow: THREE.ShaderMaterial;
  strength: number;
  color: THREE.Color;
  hex: string;
  particleCount: number;
  speed: number;
};

function FlowArcs({
  flows,
  selectedKey,
  hoveredKey,
  palette,
  detail,
  particleDensity,
  speed,
  motion,
  compact,
  onSelect,
  onHover,
}: {
  flows: KeyedFlow[];
  selectedKey: string | null;
  hoveredKey: string | null;
  palette: VizPalette;
  detail: number;
  particleDensity: number;
  speed: number;
  motion: number;
  compact: boolean;
  onSelect: (key: string | null) => void;
  onHover: (key: string | null) => void;
}) {
  const gl = useThree((s) => s.gl);
  const camera = useThree((s) => s.camera);
  const clock: FlowClock = useMemo(() => createFlowClock(), []);

  /** Ignore hit targets on the far side of the globe (they are hidden by the Earth but still intersect the ray). */
  const facingCamera = (point: THREE.Vector3): boolean => {
    if (point.lengthSq() < 1e-6) return false;
    const toCamera = camera.position.clone().sub(point).normalize();
    return point.clone().normalize().dot(toCamera) > -0.02;
  };

  const arcs = useMemo<ArcDatum[]>(() => {
    const tubular = detail >= 1.4 ? 56 : detail >= 0.9 ? 44 : 32;
    return flows.map((f) => {
      const a = new THREE.Vector3(...latLonToVec3(f.from.lat, f.from.lon, 1.016));
      const b = new THREE.Vector3(...latLonToVec3(f.to.lat, f.to.lon, 1.016));
      const strength = clampStrength(f.strength);
      const mid = a.clone().add(b).normalize();
      const dist = a.distanceTo(b);
      mid.multiplyScalar(1.09 + Math.min(0.5, dist * 0.3) + strength * 0.16);
      const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
      const radius = 0.0026 + 0.0022 * strength;
      const tube = new THREE.TubeGeometry(curve, tubular, radius, 5, false);
      const hit = new THREE.TubeGeometry(curve, Math.max(20, Math.round(tubular * 0.6)), 0.045, 4, false);
      const count = Math.max(
        1,
        Math.round((2 + strength * 4) * particleDensity * (detail >= 1.4 ? 1.25 : detail >= 0.9 ? 1 : 0.7)),
      );
      const hex = kindColor(f.kind, palette);
      const flow = createFlowMaterial(clock, hex, {
        base: 0.1,
        pulse: 1.0,
        speed: 0.3 + strength * 0.38,
        repeat: 1.25 + strength * 0.8,
      });
      return {
        key: f.key,
        curve,
        tube,
        hit,
        flow,
        strength,
        color: new THREE.Color(hex),
        hex,
        particleCount: count,
        speed: 0.055 + strength * 0.13,
      };
    });
  }, [flows, palette, detail, particleDensity, clock]);

  useEffect(
    () => () => {
      arcs.forEach((arc) => {
        arc.tube.dispose();
        arc.hit.dispose();
        arc.flow.dispose();
      });
    },
    [arcs],
  );

  const particles = useMemo(() => {
    const items: { arc: number; phase: number }[] = [];
    arcs.forEach((arc, idx) => {
      for (let k = 0; k < arc.particleCount; k += 1) items.push({ arc: idx, phase: (k + 0.5) / arc.particleCount });
    });
    const seeds = items.map((p, i) => {
      const arc = arcs[p.arc];
      const pt = arc.curve.getPoint(p.phase);
      return {
        p: [pt.x, pt.y, pt.z] as [number, number, number],
        color: arc.hex,
        size: 0.6 + ((i * 7) % 5) / 8,
      };
    });
    const geometry = buildParticleGeometry(seeds);
    return { items, geometry };
  }, [arcs]);
  const particleMat = useMemo(() => createSoftPointsMaterial(compact ? 0.13 : 0.105, 0.96), [compact]);

  useEffect(
    () => () => {
      particles.geometry.dispose();
      particleMat.dispose();
    },
    [particles, particleMat],
  );

  const elapsed = useRef(0);
  useEffect(() => {
    elapsed.current = 0;
  }, [arcs]);

  const selectedTubeRef = useRef<THREE.Mesh | null>(null);
  const hoveredRef = useRef<string | null>(hoveredKey);
  hoveredRef.current = hoveredKey;
  const hoverArc = (key: string | null) => {
    hoveredRef.current = key;
    onHover(key);
  };

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    clock.value += dt * Math.max(0.3, speed);
    if (motion > 0 && particles.items.length > 0) {
      elapsed.current += dt * speed * motion;
      const attr = particles.geometry.getAttribute("position") as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const t = elapsed.current;
      particles.items.forEach((p, i) => {
        const arc = arcs[p.arc];
        if (!arc) return;
        const u = (((p.phase + t * arc.speed) % 1) + 1) % 1;
        const iu = 1 - u;
        const v0 = arc.curve.v0;
        const v1 = arc.curve.v1;
        const v2 = arc.curve.v2;
        arr[i * 3] = iu * iu * v0.x + 2 * iu * u * v1.x + u * u * v2.x;
        arr[i * 3 + 1] = iu * iu * v0.y + 2 * iu * u * v1.y + u * u * v2.y;
        arr[i * 3 + 2] = iu * iu * v0.z + 2 * iu * u * v1.z + u * u * v2.z;
      });
      attr.needsUpdate = true;
    }
    const mesh = selectedTubeRef.current;
    if (mesh) {
      const material = mesh.material as THREE.MeshBasicMaterial;
      if (motion > 0) {
        const wave = 0.5 + 0.5 * Math.sin(state.clock.elapsedTime * 2.2);
        material.opacity = 0.72 + 0.24 * wave;
      } else {
        material.opacity = 0.92;
      }
    }
  });

  useEffect(
    () => () => {
      gl.domElement.style.cursor = "grab";
    },
    [gl],
  );

  return (
    <group>
      {arcs.map((arc) => {
        const isSel = arc.key === selectedKey;
        const isHover = arc.key === hoveredKey;
        const dim = selectedKey !== null && !isSel;
        const opacity = isSel ? 0.92 : isHover ? 0.72 : dim ? 0.1 + arc.strength * 0.08 : 0.2 + arc.strength * 0.3;
        arc.flow.uniforms.uOpacity.value = isSel ? 1.2 : isHover ? 0.95 : dim ? 0.22 : 0.5 + arc.strength * 0.42;
        return (
          <group key={arc.key}>
            <mesh
              ref={isSel ? (node) => { selectedTubeRef.current = node; } : undefined}
              geometry={arc.tube}
              renderOrder={4}
              frustumCulled={false}
            >
              <meshBasicMaterial
                color={arc.color}
                transparent
                opacity={opacity}
                blending={THREE.AdditiveBlending}
                depthWrite={false}
                toneMapped={false}
              />
            </mesh>
            {/* Travelling light head along the arc curve */}
            <mesh geometry={arc.tube} material={arc.flow} renderOrder={5} frustumCulled={false} />
            <mesh
              geometry={arc.hit}
              renderOrder={6}
              frustumCulled={false}
              onPointerOver={(e) => {
                if (!facingCamera(e.point)) return;
                e.stopPropagation();
                gl.domElement.style.cursor = "pointer";
                hoverArc(arc.key);
              }}
              onPointerOut={(e) => {
                e.stopPropagation();
                gl.domElement.style.cursor = "grab";
                if (hoveredRef.current === arc.key) hoverArc(null);
              }}
              onClick={(e) => {
                if (!facingCamera(e.point)) return;
                e.stopPropagation();
                onSelect(arc.key);
              }}
            >
              <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
            </mesh>
          </group>
        );
      })}
      {particles.items.length > 0 && (
        <points geometry={particles.geometry} material={particleMat} frustumCulled={false} renderOrder={6} />
      )}
    </group>
  );
}

/* ── Scene contents ──────────────────────────────────────────────────────── */

function SceneContent({
  flows,
  selectedKey,
  hoveredKey,
  settings,
  reducedMotion,
  active,
  compact,
  resetSignal,
  onSelect,
  onHover,
}: FlowSceneProps) {
  const mf = motionFactor(settings, reducedMotion);
  const palette = VIZ_PALETTES[settings.palette];
  const q = qualitySpec(settings.quality);
  const spinRef = useRef<THREE.Group>(null);
  const spin = useRef(INITIAL_SPIN);
  const target = useRef<number | null>(null);

  const selected = useMemo(() => flows.find((f) => f.key === selectedKey) ?? null, [flows, selectedKey]);

  // Aim the globe so the selected flow's midpoint faces the camera (shortest rotation).
  useEffect(() => {
    if (!selected) {
      target.current = null;
      return;
    }
    const mid = flowMidpoint(selected);
    target.current = nearestAngle(spinForLon(mid.lon), spin.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.key]);

  // Reset view: back to the starting orientation.
  useEffect(() => {
    if (resetSignal === 0) return;
    spin.current = INITIAL_SPIN;
    target.current = null;
    if (spinRef.current) spinRef.current.rotation.y = INITIAL_SPIN;
  }, [resetSignal]);

  useFrame((_, delta) => {
    const g = spinRef.current;
    if (!g || target.current === null) return;
    if (mf === 0) {
      spin.current = target.current;
      target.current = null;
    } else {
      const dt = Math.min(delta, 0.05);
      spin.current += (target.current - spin.current) * (1 - Math.exp(-dt * 3.0));
      if (Math.abs(target.current - spin.current) < 0.0008) {
        spin.current = target.current;
        target.current = null;
      }
    }
    g.rotation.y = spin.current;
  });

  const starCount = Math.round(
    Math.min(2400, Math.max(500, (compact ? 900 : 1600) * q.detail * (0.7 + 0.3 * settings.particleDensity))),
  );

  const mat = useMemo(() => materialProps(settings.material) as MatProps, [settings.material]);

  const markerFlows = useMemo(() => {
    const list = flows.filter((f) => f.key === selectedKey || (settings.showLabels && clampStrength(f.strength) >= 0.6));
    return Array.from(new Map(list.map((f) => [f.key, f])).values());
  }, [flows, selectedKey, settings.showLabels]);

  return (
    <>
      <Stars count={starCount} />
      <group ref={spinRef} rotation={[0, INITIAL_SPIN, 0]}>
        <EarthBody
          active={active}
          reducedMotion={reducedMotion}
          rimColor={palette.accent}
          cloudOpacity={0.8}
        />
        <Graticule color={palette.cool} />
        <Borders color={palette.cool} />
        <FlowArcs
          flows={flows}
          selectedKey={selectedKey}
          hoveredKey={hoveredKey}
          palette={palette}
          detail={q.detail}
          particleDensity={settings.particleDensity}
          speed={settings.speed}
          motion={mf}
          compact={compact}
          onSelect={onSelect}
          onHover={onHover}
        />
        {markerFlows.map((f) => {
          const color = kindColor(f.kind, palette);
          const isSel = f.key === selectedKey;
          const fromPos = latLonToVec3(f.from.lat, f.from.lon, 1.02);
          const toPos = latLonToVec3(f.to.lat, f.to.lon, 1.02);
          const ends = isSel && settings.showLabels && !compact ? routeEnds(f) : null;
          return (
            <group key={f.key}>
              <Endpoint position={fromPos} color={color} size={isSel ? 0.017 : 0.011} mat={mat} />
              <Endpoint position={toPos} color={color} size={isSel ? 0.021 : 0.013} mat={mat} />
              {ends && (
                <>
                  <FlowLabel text={ends.from} position={latLonToVec3(f.from.lat, f.from.lon, 1.1)} color={color} />
                  <FlowLabel text={ends.to} position={latLonToVec3(f.to.lat, f.to.lon, 1.1)} color={color} />
                </>
              )}
            </group>
          );
        })}
      </group>
    </>
  );
}

/* ── Public scene wrapper ────────────────────────────────────────────────── */

export default function FlowScene(props: FlowSceneProps) {
  return (
    <VizCanvas
      settings={props.settings}
      reducedMotion={props.reducedMotion}
      active={props.active}
      resetSignal={props.resetSignal}
      cameraPosition={[0, 0.55, 3.85]}
      fov={36}
      near={0.1}
      far={160}
      orbit={{
        enablePan: false,
        minDistance: 2.1,
        maxDistance: 5.4,
        minPolarAngle: 0.35,
        maxPolarAngle: 2.55,
        rotateSpeed: 0.55,
        zoomSpeed: 0.65,
        autoRotateSpeed: 0.32,
      }}
      onPointerMissed={() => props.onSelect(null)}
    >
      <SceneContent {...props} />
    </VizCanvas>
  );
}
