"use client";

/**
 * Reactor Tower — the orchestrator core for the intelligence scenes.
 *
 * Not a floating sphere: an engineered reactor assembly.
 *  - two-tier plinth with radial heat-sink fins, bolts and a lit service trench
 *  - four containment pylons with machined bands around a glass reaction chamber
 *  - dark metal heart, faceted glass crystal and wire lattice
 *  - three gyroscopic rings (two machined, one light) counter-rotating
 *  - top emitter mast with a volumetric light shaft
 *  - eight surface conduits that tie the base into the deck
 *
 * Tone, activity and flashes come from real events only:
 *  - `stateRef` (Brain): { tone: "idle"|"run"|"synthesis"|"done"|"error", flashAt }
 *  - or explicit `tone`, `live`, `syncing` props (AI Universe, compact widget)
 */
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import type { VizPalette } from "@/lib/viz/types";

export type ReactorState = { tone: string; flashAt: number | null };
type Mut<T> = { current: T };

const SHAFT_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SHAFT_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    float rise = pow(1.0 - vUv.y, 1.7);
    float rim = smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.78, vUv.x);
    float shimmer = 0.82 + 0.18 * sin(vUv.y * 26.0 - uOpacity * 40.0);
    gl_FragColor = vec4(uColor, rise * rim * shimmer * uOpacity);
  }
`;

function wordHex(word: string, palette: VizPalette): string {
  switch (word) {
    case "run":
    case "running":
      return palette.accent;
    case "synthesis":
    case "syncing":
      return palette.accent2;
    case "done":
    case "complete":
      return palette.up;
    case "error":
    case "failed":
      return palette.down;
    default:
      return palette.cool;
  }
}

export function ReactorTower({
  palette,
  scale = 1,
  speed = 1,
  reducedMotion = false,
  active = true,
  stateRef,
  tone = "idle",
  live = false,
  syncing = false,
  glowTex = null,
}: {
  palette: VizPalette;
  scale?: number;
  speed?: number;
  reducedMotion?: boolean;
  active?: boolean;
  stateRef?: Mut<ReactorState>;
  tone?: string;
  live?: boolean;
  syncing?: boolean;
  glowTex?: THREE.Texture | null;
}) {
  const crystalRef = useRef<THREE.MeshPhysicalMaterial>(null);
  const heartRef = useRef<THREE.MeshPhysicalMaterial>(null);
  const latticeRef = useRef<THREE.MeshBasicMaterial>(null);
  const trenchRef = useRef<THREE.MeshBasicMaterial>(null);
  const bandRef = useRef<THREE.MeshBasicMaterial>(null);
  const columnRef = useRef<THREE.MeshBasicMaterial>(null);
  const ringBRef = useRef<THREE.MeshBasicMaterial>(null);
  const ringCRef = useRef<THREE.MeshBasicMaterial>(null);
  const notchRef = useRef<THREE.MeshBasicMaterial>(null);
  const beadRef = useRef<THREE.MeshBasicMaterial>(null);
  const groundRef = useRef<THREE.MeshBasicMaterial>(null);
  const glowMatRef = useRef<THREE.SpriteMaterial>(null);
  const glowRef = useRef<THREE.Sprite>(null);
  const shaftMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: SHAFT_VERT,
        fragmentShader: SHAFT_FRAG,
        uniforms: { uColor: { value: new THREE.Color(palette.cool) }, uOpacity: { value: 0.12 } },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    [palette.cool],
  );
  useEffect(() => () => shaftMat.dispose(), [shaftMat]);

  const spinRef = useRef<THREE.Group>(null);
  const gyroARef = useRef<THREE.Group>(null);
  const gyroBRef = useRef<THREE.Group>(null);
  const gyroCRef = useRef<THREE.Group>(null);
  const finsRef = useRef<THREE.InstancedMesh>(null);
  const toneColor = useMemo(() => new THREE.Color(palette.cool), [palette.cool]);
  const scratch = useMemo(() => new THREE.Color(), []);

  const FIN_COUNT = 28;
  useEffect(() => {
    const mesh = finsRef.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < FIN_COUNT; i += 1) {
      const a = (i / FIN_COUNT) * Math.PI * 2;
      e.set(0, -a, 0);
      q.setFromEuler(e);
      p.set(Math.cos(a) * 0.78, 0.055, Math.sin(a) * 0.78);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, []);

  /* surface conduits: eight curved metal pipes from plinth to deck */
  const conduitGeo = useMemo(() => {
    const geos: THREE.TubeGeometry[] = [];
    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const from = new THREE.Vector3(Math.cos(a) * 0.84, 0.07, Math.sin(a) * 0.84);
      const to = new THREE.Vector3(Math.cos(a) * 1.5, 0.012, Math.sin(a) * 1.5);
      const mid = from.clone().lerp(to, 0.5);
      mid.y += 0.11;
      geos.push(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(from, mid, to), 18, 0.016, 6, false));
    }
    return geos;
  }, []);
  useEffect(() => () => conduitGeo.forEach((g) => g.dispose()), [conduitGeo]);

  useFrame((_, delta) => {
    if (!active) return;
    const dt = Math.min(delta, 0.05);
    const now = performance.now();
    let word = tone;
    let isLive = live;
    let isSync = syncing;
    let flash = 0;
    if (stateRef) {
      word = stateRef.current.tone;
      isLive = word === "run" || word === "synthesis";
      isSync = word === "synthesis";
      const fa = stateRef.current.flashAt;
      if (fa !== null) flash = Math.max(0, 1 - (now - fa) / 900);
    }
    const flashSoft = flash * flash;
    const wave = isSync ? 0.5 + 0.5 * Math.sin(now * 0.006) : 0;
    const target = scratch.set(wordHex(word, palette));
    toneColor.lerp(target, 1 - Math.exp(-dt * 4));
    const k = reducedMotion ? 0 : dt * Math.max(0.25, speed);

    if (spinRef.current) spinRef.current.rotation.y += k * (isSync ? 1.25 : isLive ? 0.55 : 0.14);
    if (gyroARef.current) gyroARef.current.rotation.z += k * (isSync ? 0.85 : 0.3);
    if (gyroBRef.current) gyroBRef.current.rotation.z -= k * (isSync ? 0.6 : 0.2);
    if (gyroCRef.current) gyroCRef.current.rotation.y += k * 0.12;

    if (crystalRef.current) {
      crystalRef.current.color.lerp(toneColor, 1 - Math.exp(-dt * 4));
      crystalRef.current.emissive.copy(toneColor);
      crystalRef.current.emissiveIntensity = (word === "idle" ? 0.13 : isSync ? 0.8 : 0.48) + flashSoft * 1.5 + wave * 0.4;
      crystalRef.current.opacity = 0.48 + flashSoft * 0.2;
    }
    if (heartRef.current) {
      heartRef.current.emissive.copy(toneColor);
      heartRef.current.emissiveIntensity = (word === "idle" ? 0.1 : 0.6) + flashSoft * 2.1 + wave * 0.5;
    }
    if (latticeRef.current) {
      latticeRef.current.color.lerp(toneColor, 1 - Math.exp(-dt * 3));
      latticeRef.current.opacity = (word === "idle" ? 0.2 : isSync ? 0.68 : 0.44) + flashSoft * 0.3;
    }
    const line = (mat: THREE.MeshBasicMaterial | null, idle: number, hot: number) => {
      if (!mat) return;
      mat.color.lerp(toneColor, 1 - Math.exp(-dt * 3));
      mat.opacity = (word === "idle" ? idle : hot) + flashSoft * 0.25 + wave * 0.18;
    };
    line(trenchRef.current, 0.24, 0.82);
    line(bandRef.current, 0.11, 0.52);
    line(columnRef.current, 0.13, 0.55);
    line(ringBRef.current, 0.16, 0.5);
    line(ringCRef.current, 0.12, 0.34);
    line(groundRef.current, 0.045, 0.13);
    if (notchRef.current) notchRef.current.color.lerp(scratch.set(isLive ? palette.accent2 : palette.accent), 1 - Math.exp(-dt * 3));
    if (beadRef.current) beadRef.current.color.lerp(toneColor, 1 - Math.exp(-dt * 4));
    shaftMat.uniforms.uColor.value.copy(toneColor);
    const shaftTarget = (word === "idle" ? 0.11 : isSync ? 0.72 : 0.42) + flashSoft * 0.5 + wave * 0.22;
    shaftMat.uniforms.uOpacity.value += (shaftTarget - shaftMat.uniforms.uOpacity.value) * (1 - Math.exp(-dt * 5));
    if (glowRef.current && glowMatRef.current) {
      glowMatRef.current.color.lerp(toneColor, 1 - Math.exp(-dt * 4));
      const sc = word === "idle" ? 1.15 : 1.55;
      glowRef.current.scale.setScalar(sc + flashSoft * 0.6 + wave * 0.2);
      glowMatRef.current.opacity = (word === "idle" ? 0.09 : 0.2) + flashSoft * 0.2 + wave * 0.08;
    }
  });

  const metal = { metalness: 0.95, roughness: 0.26, clearcoat: 0.4, clearcoatRoughness: 0.22, envMapIntensity: 1.3 } as const;
  const polished = { metalness: 0.98, roughness: 0.14, clearcoat: 0.7, clearcoatRoughness: 0.1, envMapIntensity: 1.6 } as const;

  return (
    <group scale={scale}>
      {/* Floor spill ring */}
      <mesh position={[0, 0.014, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={1}>
        <ringGeometry args={[0.62, 0.98, 72]} />
        <meshBasicMaterial ref={groundRef} color={palette.cool} transparent opacity={0.12} side={THREE.DoubleSide} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>

      {/* Plinth tier 1 + fins + tier 2 */}
      <mesh position={[0, 0.03, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.9, 0.95, 0.06, 64]} />
        <meshPhysicalMaterial color="#0a1020" {...metal} />
      </mesh>
      <instancedMesh ref={finsRef} args={[undefined, undefined, FIN_COUNT]} frustumCulled={false}>
        <boxGeometry args={[0.13, 0.12, 0.045]} />
        <meshPhysicalMaterial color="#33446b" {...polished} />
      </instancedMesh>
      <mesh position={[0, 0.1, 0]}>
        <cylinderGeometry args={[0.66, 0.72, 0.08, 56]} />
        <meshPhysicalMaterial color="#0e1830" {...metal} />
      </mesh>
      {/* Lit service trench */}
      <mesh position={[0, 0.068, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.715, 0.011, 8, 96]} />
        <meshBasicMaterial ref={trenchRef} color={palette.cool} transparent opacity={0.3} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>

      {/* Containment pylons */}
      {[0, 1, 2, 3].map((i) => {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        return (
          <group key={i} position={[Math.cos(a) * 0.46, 0, Math.sin(a) * 0.46]} rotation={[0, -a, 0]}>
            <mesh position={[0, 0.17, 0]}>
              <boxGeometry args={[0.11, 0.08, 0.11]} />
              <meshPhysicalMaterial color="#12203a" {...metal} />
            </mesh>
            <mesh position={[0, 0.68, 0]}>
              <boxGeometry args={[0.05, 1.02, 0.05]} />
              <meshPhysicalMaterial color="#52689a" {...polished} />
            </mesh>
            <mesh position={[0, 1.21, 0]}>
              <boxGeometry args={[0.09, 0.055, 0.09]} />
              <meshPhysicalMaterial color="#16243f" {...metal} />
            </mesh>
            <mesh position={[0, 0.68, -0.032]}>
              <boxGeometry args={[0.012, 0.82, 0.012]} />
              <meshBasicMaterial color={palette.cool} transparent opacity={0.3} depthWrite={false} toneMapped={false} />
            </mesh>
          </group>
        );
      })}

      {/* Containment bands */}
      {[0.44, 1.0].map((yy) => (
        <group key={yy}>
          <mesh position={[0, yy, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.46, 0.017, 10, 72]} />
            <meshPhysicalMaterial color="#b6c3e2" {...polished} />
          </mesh>
          <mesh position={[0, yy + 0.024, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.47, 0.0045, 6, 72]} />
            <meshBasicMaterial ref={yy === 0.44 ? bandRef : undefined} color={palette.cool} transparent opacity={0.22} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </mesh>
        </group>
      ))}

      {/* Reaction chamber */}
      <group position={[0, 0.78, 0]}>
        {glowTex && (
          <sprite ref={glowRef} scale={[1.8, 1.8, 1]} renderOrder={2}>
            <spriteMaterial ref={glowMatRef} map={glowTex} color={palette.cool} transparent opacity={0.24} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </sprite>
        )}
        {/* energy column */}
        <mesh renderOrder={2}>
          <cylinderGeometry args={[0.045, 0.045, 1.2, 12, 1, true]} />
          <meshBasicMaterial ref={columnRef} color={palette.cool} transparent opacity={0.22} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
        </mesh>
        {/* metal heart */}
        <mesh renderOrder={2}>
          <sphereGeometry args={[0.19, 40, 40]} />
          <meshPhysicalMaterial ref={heartRef} color="#080e1c" emissive={palette.cool} emissiveIntensity={0.18} metalness={0.9} roughness={0.18} clearcoat={1} clearcoatRoughness={0.08} envMapIntensity={1.5} />
        </mesh>
        {/* glass reaction crystal */}
        <mesh ref={spinRef} renderOrder={3}>
          <icosahedronGeometry args={[0.34, 1]} />
          <meshPhysicalMaterial
            ref={crystalRef}
            color={palette.cool}
            emissive={palette.cool}
            emissiveIntensity={0.22}
            flatShading
            transparent
            opacity={0.5}
            metalness={0.25}
            roughness={0.08}
            clearcoat={1}
            clearcoatRoughness={0.04}
            envMapIntensity={1.8}
            depthWrite={false}
          />
        </mesh>
        {/* lattice cage */}
        <mesh renderOrder={3}>
          <icosahedronGeometry args={[0.47, 0]} />
          <meshBasicMaterial ref={latticeRef} color={palette.cool} wireframe transparent opacity={0.28} depthWrite={false} toneMapped={false} />
        </mesh>

        {/* Gyro ring A — machined with keyed notches */}
        <group ref={gyroARef} rotation={[0.52, 0, 0.36]}>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.58, 0.02, 12, 96]} />
            <meshPhysicalMaterial color="#c4d0ea" {...polished} />
          </mesh>
          {[0, 1, 2].map((i) => {
            const a = (i / 3) * Math.PI * 2;
            return (
              <mesh key={i} position={[Math.cos(a) * 0.58, 0, Math.sin(a) * 0.58]}>
                <boxGeometry args={[0.06, 0.034, 0.03]} />
                <meshBasicMaterial ref={i === 0 ? notchRef : undefined} color={palette.accent} toneMapped={false} />
              </mesh>
            );
          })}
        </group>

        {/* Gyro ring B — machined + thin light line */}
        <group ref={gyroBRef} rotation={[-0.6, 0, -0.48]}>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.72, 0.012, 10, 96]} />
            <meshPhysicalMaterial color="#35476f" {...metal} />
          </mesh>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.74, 0.004, 6, 96]} />
            <meshBasicMaterial ref={ringBRef} color={palette.cool} transparent opacity={0.24} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </mesh>
        </group>

        {/* Gyro ring C — faint outer light ring */}
        <group ref={gyroCRef} rotation={[0.24, 0, -0.12]}>
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.88, 0.0045, 6, 110]} />
            <meshBasicMaterial ref={ringCRef} color={palette.cool} transparent opacity={0.16} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </mesh>
        </group>
      </group>

      {/* Emitter mast + volumetric shaft */}
      <mesh position={[0, 1.42, 0]}>
        <cylinderGeometry args={[0.055, 0.095, 0.26, 24]} />
        <meshPhysicalMaterial color="#556a99" {...polished} />
      </mesh>
      <mesh position={[0, 1.56, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[0.1, 0.018, 10, 40]} />
        <meshPhysicalMaterial color="#dde5f6" {...polished} />
      </mesh>
      <mesh position={[0, 1.63, 0]}>
        <sphereGeometry args={[0.042, 20, 20]} />
        <meshBasicMaterial ref={beadRef} color={palette.cool} toneMapped={false} />
      </mesh>
      <mesh position={[0, 2.9, 0]} material={shaftMat} renderOrder={5} frustumCulled={false}>
        <cylinderGeometry args={[0.36, 0.05, 2.6, 28, 1, true]} />
      </mesh>

      {/* Surface conduits */}
      {conduitGeo.map((g, i) => (
        <mesh key={i} geometry={g}>
          <meshPhysicalMaterial color="#223154" metalness={0.95} roughness={0.3} clearcoat={0.4} envMapIntensity={1.15} />
        </mesh>
      ))}
    </group>
  );
}

export default ReactorTower;
