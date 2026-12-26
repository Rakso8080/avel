"use client";

/**
 * AI Intelligence Universe — 3D scene.
 *
 * The scene is a direct function of REAL research-run state:
 *  - orchestrator core and rings react to run status / synthesis events
 *  - specialists sit on an orbit ring; glow and particles appear only while a
 *    real run marks that agent active (or for a short burst after completion)
 *  - data-source beads on the lower ring brighten only on a real data_ingest
 *  - when no run is active the whole scene settles to standby with no motion
 *    beyond the user's own camera/orbit setting.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import { VizCanvas } from "@/components/viz/engine/VizCanvas";
import { CommandDeck } from "@/components/viz/engine/CommandDeck";
import { ReactorTower } from "@/components/viz/engine/ReactorTower";
import { makeGlowTexture, seededRandom } from "@/components/viz/engine/glow";
import {
  buildStarGeometry,
  createFlowClock,
  createFlowMaterial,
  createSoftPointsMaterial,
  createStarMaterial,
  type FlowClock,
} from "@/components/viz/engine/particles";
import { VIZ_PALETTES, materialProps, motionFactor, qualitySpec } from "@/lib/viz/presets";
import type { VizPalette, VizSettings } from "@/lib/viz/types";
import type { AgentMeta } from "@/lib/types";
import type { AgentRunState, AgentRunStatus, AiRunState, RunStatus } from "./useAiRun";

export type AiUniverseSceneProps = {
  settings: VizSettings;
  reducedMotion: boolean;
  active: boolean;
  resetSignal: number;
  compact: boolean;
  agents: AgentMeta[];
  run: AiRunState;
  selectedAgentId: string | null;
  onSelectAgent: (id: string | null) => void;
};

const AGENT_RING_RADIUS = 2.72;
const AGENT_Y = 0.25;
const SOURCE_RING_RADIUS = 4.2;
const SOURCE_Y = -0.85;
const MAX_PARTICLES_PER_AGENT = 18;
const COMPLETION_BURST_MS = 1800;
const INGEST_FLASH_MS = 1500;
const CAMERA_POSITION: [number, number, number] = [0, 3.5, 8.4];
const CAMERA_TARGET: [number, number, number] = [0, -0.1, 0];

/**
 * Adaptive camera distance: narrow or portrait stages (mobile, square workspace
 * panels) pull the camera back so the whole scene stays in frame. Runs again
 * after a view reset so "Reset view" never crops the composition.
 */
function AspectRig({ resetSignal }: { resetSignal: number }) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const aspect = size.width / Math.max(1, size.height);
      const factor = Math.min(1.75, Math.max(1, 1.08 / Math.max(0.55, aspect)));
      camera.position.set(CAMERA_POSITION[0] * factor, CAMERA_POSITION[1] * factor, CAMERA_POSITION[2] * factor);
      camera.lookAt(CAMERA_TARGET[0], CAMERA_TARGET[1], CAMERA_TARGET[2]);
      camera.updateMatrixWorld();
    });
    return () => cancelAnimationFrame(id);
  }, [camera, size.width, size.height, resetSignal]);
  return null;
}

function agentPosition(index: number, count: number): [number, number, number] {
  // Half-step offset: agents straddle the front centre so the reactor stays visible.
  const angle = -Math.PI / 2 + Math.PI / Math.max(1, count) + (index / Math.max(1, count)) * Math.PI * 2;
  return [Math.cos(angle) * AGENT_RING_RADIUS, AGENT_Y, Math.sin(angle) * AGENT_RING_RADIUS];
}

function stanceColor(stance: string | undefined, palette: VizPalette): string | null {
  switch ((stance || "").toLowerCase()) {
    case "bullish":
      return palette.up;
    case "bearish":
      return palette.down;
    case "cautious":
      return "#ffb056";
    case "mixed":
      return palette.accent2;
    case "neutral":
      return palette.cool;
    case "not_applicable":
      return palette.neutral;
    default:
      return null;
  }
}

function agentStatus(run: AiRunState, agentId: string): AgentRunStatus {
  return run.agents[agentId]?.status ?? "idle";
}

/* ── Decorative starfield (deterministic, ambient only) ───────────────────── */

function Stars({ count, palette }: { count: number; palette: VizPalette }) {
  const time = useMemo(() => ({ value: 0 }), []);
  const geometry = useMemo(() => {
    const rand = seededRandom(20261225);
    const tints = ["#dfeaff", "#b9d2ff", "#ffffff", "#ffe8c9"];
    const arr: { p: [number, number, number]; color: string; size: number; phase: number }[] = [];
    for (let i = 0; i < count; i += 1) {
      const u = rand() * 2 - 1;
      const theta = rand() * Math.PI * 2;
      const r = 16 + rand() * 22;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      arr.push({
        p: [Math.cos(theta) * s * r, u * r * 0.7 + 1.5, Math.sin(theta) * s * r],
        color: rand() > 0.7 ? tints[Math.floor(rand() * tints.length)] : palette.ink,
        size: 1.0 + Math.pow(rand(), 3.0) * 3.0,
        phase: rand() * Math.PI * 2,
      });
    }
    return buildStarGeometry(arr);
  }, [count, palette.ink]);
  const material = useMemo(() => createStarMaterial(time, 1.6, 0.62), [time]);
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

/* ── Orbit and floor rings (spatial reference) ────────────────────────────── */

function OrbitRings({ palette }: { palette: VizPalette }) {
  return (
    <group>
      {/* Agent orbit */}
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, AGENT_Y, 0]}>
        <torusGeometry args={[AGENT_RING_RADIUS, 0.006, 6, 180]} />
        <meshBasicMaterial color={palette.cool} transparent opacity={0.16} toneMapped={false} />
      </mesh>
      {/* Source ring */}
      <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, SOURCE_Y, 0]}>
        <torusGeometry args={[SOURCE_RING_RADIUS, 0.005, 6, 200]} />
        <meshBasicMaterial color={palette.cool} transparent opacity={0.09} toneMapped={false} />
      </mesh>
      {/* Floor reference rings */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -1.32, 0]}>
        <ringGeometry args={[2.98, 3.0, 140]} />
        <meshBasicMaterial color={palette.cool} transparent opacity={0.1} toneMapped={false} side={THREE.DoubleSide} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -1.32, 0]}>
        <ringGeometry args={[4.62, 4.64, 180]} />
        <meshBasicMaterial color={palette.cool} transparent opacity={0.06} toneMapped={false} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

/* ── Orchestrator ─────────────────────────────────────────────────────────── */

function AgentNode({
  agent,
  index,
  count,
  status,
  state,
  palette,
  materialId,
  motion,
  speed,
  glowTex,
  labelVisible,
  selected,
  onSelect,
}: {
  agent: AgentMeta;
  index: number;
  count: number;
  status: AgentRunStatus;
  state?: AgentRunState;
  palette: VizPalette;
  materialId: VizSettings["material"];
  motion: number;
  speed: number;
  glowTex: THREE.Texture | null;
  labelVisible: boolean;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const gl = useThree((s) => s.gl);
  const groupRef = useRef<THREE.Group>(null);
  const matRef = useRef<THREE.MeshPhysicalMaterial>(null);
  const haloRef = useRef<THREE.SpriteMaterial>(null);
  const ringRef = useRef<THREE.Mesh>(null);
  const [hovered, setHovered] = useState(false);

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

  const position = useMemo(() => agentPosition(index, count), [index, count]);
  const mp: any = materialProps(materialId);

  const isActive = status === "active";
  const isDone = status === "done";
  const stance = stanceColor(state?.stance, palette);
  const idleColor = useMemo(() => "#" + new THREE.Color(agent.accent).lerp(new THREE.Color("#1b2735"), 0.42).getHexString(), [agent.accent]);
  const nodeColor = isActive ? agent.accent : isDone ? stance ?? palette.cool : status === "planned" ? palette.neutral : status === "stopped" ? palette.down : idleColor;
  const emissiveColor = isActive ? agent.accent : isDone ? stance ?? palette.cool : status === "planned" ? palette.accent : status === "stopped" ? palette.down : agent.accent;
  const emissiveBase = isActive ? 0.95 : isDone ? 0.36 : status === "planned" ? 0.16 : status === "stopped" ? 0.28 : 0.05;
  const haloScaleBase = isActive ? 1.85 : isDone ? 1.2 : status === "planned" ? 0.85 : status === "stopped" ? 0.7 : 0.55;
  const haloOpacityBase = isActive ? 0.6 : isDone ? 0.36 : status === "planned" ? 0.2 : status === "stopped" ? 0.24 : 0.08;
  const dotColor = isActive ? palette.accent : isDone ? stance ?? palette.cool : status === "planned" ? palette.neutral : status === "stopped" ? palette.down : palette.neutral;

  useEffect(() => {
    if (haloRef.current) haloRef.current.opacity = haloOpacityBase;
    if (matRef.current) matRef.current.emissiveIntensity = emissiveBase;
  }, [haloOpacityBase, emissiveBase]);

  useFrame((frameState, delta) => {
    const dt = Math.min(delta, 0.05);
    const t = frameState.clock.elapsedTime;
    const wave = motion > 0 ? Math.sin(t * 5 * Math.max(0.4, speed) + index * 0.9) : 0;
    const targetScale = (selected ? 1.12 : 1) * (isActive ? 1 + 0.1 * wave * Math.min(1, motion) : 1);
    if (groupRef.current) {
      const cur = groupRef.current.scale.x;
      groupRef.current.scale.setScalar(cur + (targetScale - cur) * Math.min(1, dt * 8));
    }
    if (matRef.current) {
      const targetEm = emissiveBase + (isActive ? 0.26 * wave * Math.min(1, motion) : 0);
      matRef.current.emissiveIntensity += (targetEm - matRef.current.emissiveIntensity) * Math.min(1, dt * 7);
    }
    if (haloRef.current) {
      const targetOp = haloOpacityBase + (isActive ? 0.18 * wave * Math.min(1, motion) : 0) + (selected ? 0.1 : 0);
      haloRef.current.opacity += (targetOp - haloRef.current.opacity) * Math.min(1, dt * 6);
    }
    if (ringRef.current && motion > 0) ringRef.current.rotation.z += dt * motion * speed * (isActive ? 1.1 : 0.4);
  });

  const onOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    gl.domElement.style.cursor = "pointer";
    setHovered(true);
  };
  const onOut = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    gl.domElement.style.cursor = "grab";
    setHovered(false);
  };
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onSelect(agent.id);
  };

  const shape = index % 4;
  const shortName = agent.name.replace(/\s+Analyst$/i, "");

  return (
    <>
      <group ref={groupRef} position={position}>
        <sprite scale={[haloScaleBase * 1.35, haloScaleBase * 1.35, 1]}>
          <spriteMaterial ref={haloRef} map={glowTex} color={isDone ? stance ?? palette.cool : isActive ? agent.accent : status === "stopped" ? palette.down : agent.accent} transparent opacity={haloOpacityBase} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
        </sprite>

        <mesh>
          {shape === 0 && <octahedronGeometry args={[0.27, 0]} />}
          {shape === 1 && <icosahedronGeometry args={[0.25, 0]} />}
          {shape === 2 && <dodecahedronGeometry args={[0.23, 0]} />}
          {shape === 3 && <tetrahedronGeometry args={[0.32, 0]} />}
          <meshPhysicalMaterial
            ref={matRef}
            {...mp}
            color={nodeColor}
            emissive={emissiveColor}
            emissiveIntensity={emissiveBase}
            metalness={Math.max(0.45, Number(mp.metalness ?? 0.5))}
            roughness={Math.min(0.6, Number(mp.roughness ?? 0.4))}
            transparent={Boolean(mp.transparent)}
            opacity={mp.transparent ? 0.86 : 1}
          />
        </mesh>

        {/* Real activity ring: visible only while this agent is active in a real run */}
        {isActive && (
          <mesh ref={ringRef} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.46, 0.012, 8, 48]} />
            <meshBasicMaterial color={agent.accent} transparent opacity={0.72} toneMapped={false} />
          </mesh>
        )}

        {/* Planned / waiting ring from plan_ready */}
        {status === "planned" && (
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.4, 0.008, 6, 44]} />
            <meshBasicMaterial color={palette.accent} transparent opacity={0.34} toneMapped={false} />
          </mesh>
        )}

        {/* Selection ring */}
        {selected && (
          <mesh rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.52, 0.014, 8, 56]} />
            <meshBasicMaterial color={palette.ink} transparent opacity={0.85} toneMapped={false} />
          </mesh>
        )}

        {/* Enlarged invisible hit target */}
        <mesh onPointerOver={onOver} onPointerOut={onOut} onClick={onClick}>
          <sphereGeometry args={[0.46, 12, 12]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
        </mesh>
      </group>

      {labelVisible && (
        <Html position={[position[0], position[1] + 0.56, position[2]]} center distanceFactor={9.5} zIndexRange={[6, 0]} style={{ pointerEvents: "none", userSelect: "none" }}>
          <div
            className="flex -translate-y-1 items-center gap-1.5 whitespace-nowrap rounded-md border border-white/10 bg-[#060d18]/80 px-1.5 py-0.5 text-[10px] font-medium tracking-wide text-[#dfe8ee] backdrop-blur-sm"
            style={{ opacity: status === "idle" && !selected ? 0.74 : 1, boxShadow: selected || hovered ? "0 0 0 1px rgba(255,255,255,0.22)" : undefined }}
            title={`${agent.name} — ${status}`}
          >
            <span style={{ width: 6, height: 6, borderRadius: 99, background: dotColor, display: "inline-block" }} />
            {shortName}
            {isActive && <span className="text-[8.5px] font-semibold uppercase tracking-[0.12em]" style={{ color: palette.accent }}>live</span>}
          </div>
        </Html>
      )}
    </>
  );
}

/* ── Links: agent → orchestrator ──────────────────────────────────────────── */

function LinkTubes({
  agents,
  run,
  curves,
  palette,
}: {
  agents: AgentMeta[];
  run: AiRunState;
  curves: THREE.QuadraticBezierCurve3[];
  palette: VizPalette;
}) {
  const clock: FlowClock = useMemo(() => createFlowClock(), []);
  const tubes = useMemo(
    () =>
      curves.map((c, i) => {
        const agent = agents[i];
        const state = agent ? run.agents[agent.id] : undefined;
        const status = state?.status ?? "idle";
        const stance = stanceColor(state?.stance, palette);
        const active = status === "active";
        const done = status === "done";
        const color = active ? agent?.accent ?? palette.accent : done ? stance ?? palette.cool : status === "planned" ? palette.accent : status === "stopped" ? palette.down : palette.cool;
        const opacity = active ? 0.92 : done ? 0.46 : status === "planned" ? 0.36 : status === "stopped" ? 0.4 : 0.14;
        const geometry = new THREE.TubeGeometry(c, 44, active ? 0.012 : 0.0085, 6, false);
        const material = createFlowMaterial(clock, color, {
          base: opacity * (active ? 0.36 : 0.55),
          pulse: opacity * (active ? 1.3 : 0.5),
          speed: active ? 0.66 : 0.2,
          repeat: active ? 1.5 : 1.0,
        });
        return { id: agent?.id ?? String(i), geometry, material };
      }),
    [agents, run, curves, palette, clock],
  );
  useEffect(
    () => () =>
      tubes.forEach((t) => {
        t.geometry.dispose();
        t.material.dispose();
      }),
    [tubes],
  );
  useFrame((_, delta) => {
    clock.value += Math.min(delta, 0.05);
  });

  return (
    <group>
      {tubes.map((t) => (
        <mesh key={t.id} geometry={t.geometry} material={t.material} frustumCulled={false} renderOrder={4} />
      ))}
    </group>
  );
}

/* ── Particles along agent → orchestrator curves, only during real activity ─ */

function FlowParticles({
  agents,
  run,
  curves,
  palette,
  motion,
  speed,
  particleDensity,
}: {
  agents: AgentMeta[];
  run: AiRunState;
  curves: THREE.QuadraticBezierCurve3[];
  palette: VizPalette;
  motion: number;
  speed: number;
  particleDensity: number;
}) {
  const { geometry } = useMemo(() => {
    const total = Math.max(1, agents.length) * MAX_PARTICLES_PER_AGENT;
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(total * 3);
    for (let i = 0; i < total; i += 1) pos[i * 3 + 1] = -999;
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const col = new Float32Array(total * 3);
    g.setAttribute("aColor", new THREE.BufferAttribute(col, 3));
    const sizes = new Float32Array(total);
    for (let i = 0; i < total; i += 1) sizes[i] = 0.7 + ((i * 7) % 5) / 8;
    g.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));
    return { geometry: g };
  }, [agents.length]);
  const material = useMemo(() => createSoftPointsMaterial(0.27, 0.96), []);

  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );

  const lastFlowing = useRef(false);
  const scratch = useMemo(() => new THREE.Color(), []);
  const posAttr = geometry.getAttribute("position") as THREE.BufferAttribute;
  const colAttr = geometry.getAttribute("aColor") as THREE.BufferAttribute;

  useFrame((frameState) => {
    const arr = posAttr.array as Float32Array;
    const carr = colAttr.array as Float32Array;
    const t = frameState.clock.elapsedTime;
    const now = performance.now();
    const sp = Math.max(0.25, speed);
    const baseCount = Math.max(3, Math.min(MAX_PARTICLES_PER_AGENT, Math.round(12 * particleDensity)));
    let anyFlowing = false;

    agents.forEach((agent, ai) => {
      const state = run.agents[agent.id];
      const status = state?.status ?? "idle";
      let flowing = false;
      let count = baseCount;
      if (motion > 0) {
        if (status === "active") {
          flowing = true;
        } else if (status === "done") {
          if (run.synthesizing) {
            flowing = true;
            count = Math.max(2, Math.round(baseCount * 0.55));
          } else if (state?.completedAt && now - state.completedAt < COMPLETION_BURST_MS) {
            flowing = true;
          }
        }
      }
      const base = ai * MAX_PARTICLES_PER_AGENT;
      if (!flowing || !curves[ai]) {
        for (let k = 0; k < MAX_PARTICLES_PER_AGENT; k += 1) arr[(base + k) * 3 + 1] = -999;
        return;
      }
      anyFlowing = true;
      const curve = curves[ai];
      const v0 = curve.v0;
      const v1 = curve.v1;
      const v2 = curve.v2;
      const stance = stanceColor(state?.stance, palette);
      scratch.set(status === "done" ? stance ?? agent.accent : agent.accent);
      for (let k = 0; k < MAX_PARTICLES_PER_AGENT; k += 1) {
        const idx = base + k;
        if (k >= count) {
          arr[idx * 3 + 1] = -999;
          continue;
        }
        const u = ((k / count + t * 0.34 * sp) % 1 + 1) % 1;
        const iu = 1 - u;
        arr[idx * 3] = iu * iu * v0.x + 2 * iu * u * v1.x + u * u * v2.x;
        arr[idx * 3 + 1] = iu * iu * v0.y + 2 * iu * u * v1.y + u * u * v2.y;
        arr[idx * 3 + 2] = iu * iu * v0.z + 2 * iu * u * v1.z + u * u * v2.z;
        carr[idx * 3] = scratch.r;
        carr[idx * 3 + 1] = scratch.g;
        carr[idx * 3 + 2] = scratch.b;
      }
    });

    if (anyFlowing || lastFlowing.current) {
      posAttr.needsUpdate = true;
      colAttr.needsUpdate = true;
      lastFlowing.current = anyFlowing;
    }
  });

  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={6} />;
}

/* ── Data-source beads + beams ────────────────────────────────────────────── */

function SourceRing({
  agents,
  palette,
  run,
  selectedAgentId,
  labelVisible,
}: {
  agents: AgentMeta[];
  palette: VizPalette;
  run: AiRunState;
  selectedAgentId: string | null;
  labelVisible: boolean;
}) {
  const beadMatRef = useRef<THREE.LineBasicMaterial>(null);
  const beadRefs = useRef<(THREE.Mesh | null)[]>([]);

  const sourceMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const agent of agents) {
      for (const src of agent.data_sources || []) {
        const arr = map.get(src) ?? [];
        if (!arr.includes(agent.id)) arr.push(agent.id);
        map.set(src, arr);
      }
    }
    return map;
  }, [agents]);

  const sources = useMemo(() => {
    const entries = Array.from(sourceMap.entries());
    return entries.map(([label, agentIds], i) => {
      const n = Math.max(1, entries.length);
      const angle = -Math.PI / 2 + (i / n) * Math.PI * 2;
      const pos: [number, number, number] = [Math.cos(angle) * SOURCE_RING_RADIUS, SOURCE_Y, Math.sin(angle) * SOURCE_RING_RADIUS];
      return { label, agentIds, pos };
    });
  }, [sourceMap]);

  const chainGeometry = useMemo(() => {
    const out: number[] = [];
    for (const src of sources) {
      for (const agentId of src.agentIds) {
        const ai = agents.findIndex((a) => a.id === agentId);
        if (ai < 0) continue;
        const ap = agentPosition(ai, agents.length);
        out.push(src.pos[0], src.pos[1], src.pos[2], ap[0], ap[1], ap[2]);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(out, 3));
    return g;
  }, [agents, sources]);

  useEffect(() => () => chainGeometry.dispose(), [chainGeometry]);

  const selectedAgent = selectedAgentId ? agents.find((a) => a.id === selectedAgentId) : null;

  useFrame(() => {
    const flash = run.dataIngestAt ? Math.max(0, 1 - (performance.now() - run.dataIngestAt) / INGEST_FLASH_MS) : 0;
    if (beadMatRef.current) beadMatRef.current.opacity = 0.045 + 0.3 * flash + (run.status === "running" ? 0.015 : 0);
    sources.forEach((src, i) => {
      const mesh = beadRefs.current[i];
      if (!mesh) return;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      const activeLinked = src.agentIds.some((id) => run.agents[id]?.status === "active");
      const selectedLinked = Boolean(selectedAgentId && src.agentIds.includes(selectedAgentId));
      const base = 0.2 + (activeLinked ? 0.7 : 0) + (selectedLinked ? 0.55 : 0);
      const targetEm = base + 2.4 * flash;
      mat.emissiveIntensity += (targetEm - mat.emissiveIntensity) * 0.14;
      const targetScale = 1 + 1.5 * flash + (activeLinked ? 0.35 : 0) + (selectedLinked ? 0.25 : 0);
      const cur = mesh.scale.x;
      mesh.scale.setScalar(cur + (targetScale - cur) * 0.16);
    });
  });

  useEffect(() => {
    return () => {
      beadRefs.current = [];
    };
  }, [sources]);

  return (
    <group>
      <lineSegments geometry={chainGeometry} frustumCulled={false}>
        <lineBasicMaterial ref={beadMatRef} color={palette.cool} transparent opacity={0.05} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </lineSegments>

      {sources.map((src, i) => (
        <mesh
          key={src.label}
          ref={(el) => {
            beadRefs.current[i] = el;
          }}
          position={src.pos}
        >
          <sphereGeometry args={[0.055, 10, 10]} />
          <meshStandardMaterial color={selectedAgent && src.agentIds.includes(selectedAgent.id) ? palette.accent2 : palette.cool} emissive={selectedAgent && src.agentIds.includes(selectedAgent.id) ? palette.accent2 : palette.cool} emissiveIntensity={0.2} roughness={0.4} metalness={0.3} transparent opacity={0.92} />
        </mesh>
      ))}

      {labelVisible &&
        selectedAgent &&
        sources
          .filter((src) => selectedAgent.data_sources.includes(src.label))
          .slice(0, 5)
          .map((src) => (
            <Html key={`src-label-${src.label}`} position={[src.pos[0], src.pos[1] - 0.22, src.pos[2]]} center distanceFactor={10} zIndexRange={[5, 0]} style={{ pointerEvents: "none", userSelect: "none" }}>
              <div className="whitespace-nowrap rounded border border-white/10 bg-[#060d18]/80 px-1.5 py-0.5 text-[9px] font-medium tracking-wide text-[#c9d7e3]">
                {src.label}
              </div>
            </Html>
          ))}
    </group>
  );
}

/* ── Scene contents (inside VizCanvas) ────────────────────────────────────── */

function SceneContents({
  agents,
  run,
  selectedAgentId,
  onSelectAgent,
  palette,
  settings,
  motion,
  speed,
  particleDensity,
  qualityDetail,
  starCount,
  glowTex,
  labelAll,
  compact,
}: {
  agents: AgentMeta[];
  run: AiRunState;
  selectedAgentId: string | null;
  onSelectAgent: (id: string) => void;
  palette: VizPalette;
  settings: VizSettings;
  motion: number;
  speed: number;
  particleDensity: number;
  qualityDetail: number;
  starCount: number;
  glowTex: THREE.Texture | null;
  labelAll: boolean;
  compact: boolean;
}) {
  const curves = useMemo(() => {
    return agents.map((_, i) => {
      const p = new THREE.Vector3(...agentPosition(i, agents.length));
      const to = new THREE.Vector3(p.x, 0, p.z).normalize().multiplyScalar(1.16);
      to.y = AGENT_Y;
      const mid = p.clone().lerp(to, 0.5);
      mid.y += 0.55;
      return new THREE.QuadraticBezierCurve3(p, mid, to);
    });
  }, [agents]);

  const orchestratorLabel = settings.showLabels && (!compact || run.status === "running");
  const size = useThree((s) => s.size);
  const aspect = size.width / Math.max(1, size.height);
  // Keep the full ring in frame for square/portrait embeds; wide stages use 1:1 scale.
  const fitScale = compact ? Math.min(0.72, Math.max(0.44, 0.72 * aspect)) : Math.min(1, Math.max(0.55, aspect / 1.34));

  return (
    <group scale={fitScale}>
      <Stars count={starCount} palette={palette} />
      <OrbitRings palette={palette} />

      <CommandDeck
        radius={3.95}
        y={SOURCE_Y + 0.23}
        palette={palette}
        rings={[1.55, 2.72, 3.5]}
        tickRadius={3.66}
        tickCount={96}
        tickOpacity={0.3}
        innerRadius={0.82}
      />
      {/* Landing pads and light stems that seat each specialist above the deck */}
      {agents.map((agent, i) => {
        const [x, , z] = agentPosition(i, agents.length);
        const identity = /^#[0-9a-f]{6}$/i.test(agent.accent || "") ? (agent.accent as string) : palette.accent;
        const topY = SOURCE_Y + 0.23;
        return (
          <group key={`pad-${agent.id}`} position={[x, 0, z]}>
            <mesh position={[0, topY + 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[0.24, 0.275, 44]} />
              <meshBasicMaterial color={identity} transparent opacity={0.45} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} />
            </mesh>
            <mesh position={[0, topY + 0.035, 0]}>
              <cylinderGeometry args={[0.19, 0.225, 0.06, 6]} />
              <meshPhysicalMaterial color="#20364f" metalness={0.94} roughness={0.3} clearcoat={0.5} envMapIntensity={1.15} flatShading />
            </mesh>
            <mesh position={[0, topY + 0.085, 0]}>
              <cylinderGeometry args={[0.12, 0.145, 0.045, 20]} />
              <meshPhysicalMaterial color="#5d7c9c" metalness={0.96} roughness={0.22} clearcoat={0.6} envMapIntensity={1.3} />
            </mesh>
            <mesh position={[0, (topY + 0.12 + AGENT_Y - 0.28) / 2 + 0.06, 0]}>
              <cylinderGeometry args={[0.008, 0.012, Math.max(0.1, AGENT_Y - 0.28 - topY - 0.1), 8]} />
              <meshBasicMaterial color={identity} transparent opacity={0.34} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
            </mesh>
          </group>
        );
      })}

      <group position={[0, SOURCE_Y + 0.2, 0]}>
        <ReactorTower
          palette={palette}
          scale={1.15}
          speed={speed}
          reducedMotion={motion <= 0}
          active
          tone={run.status === "failed" ? "error" : run.status === "complete" ? "done" : run.status === "running" ? "run" : "idle"}
          live={run.status === "running"}
          syncing={run.synthesizing}
          glowTex={glowTex}
        />
      </group>

      <LinkTubes agents={agents} run={run} curves={curves} palette={palette} />
      <FlowParticles agents={agents} run={run} curves={curves} palette={palette} motion={motion} speed={speed} particleDensity={particleDensity} />

      {agents.map((agent, i) => {
        const status = agentStatus(run, agent.id);
        const selected = selectedAgentId === agent.id;
        return (
          <AgentNode
            key={agent.id}
            agent={agent}
            index={i}
            count={agents.length}
            status={status}
            state={run.agents[agent.id]}
            palette={palette}
            materialId={settings.material}
            motion={motion}
            speed={speed}
            glowTex={glowTex}
            labelVisible={settings.showLabels && (labelAll || selected || status === "active")}
            selected={selected}
            onSelect={onSelectAgent}
          />
        );
      })}

      <SourceRing
        agents={agents}
        palette={palette}
        run={run}
        selectedAgentId={selectedAgentId}
        labelVisible={settings.showLabels && !compact}
      />
    </group>
  );
}

/* ── Public scene wrapper ─────────────────────────────────────────────────── */

export default function AiUniverseScene({
  settings,
  reducedMotion,
  active,
  resetSignal,
  compact,
  agents,
  run,
  selectedAgentId,
  onSelectAgent,
}: AiUniverseSceneProps) {
  const palette = VIZ_PALETTES[settings.palette];
  const motion = motionFactor(settings, reducedMotion);
  const detail = qualitySpec(settings.quality).detail;
  const starCount = Math.max(180, Math.round(720 * detail));
  const glowTex = useMemo(() => makeGlowTexture(128), []);
  useEffect(() => () => glowTex?.dispose(), [glowTex]);

  return (
    <VizCanvas
      settings={settings}
      reducedMotion={reducedMotion}
      active={active}
      resetSignal={resetSignal}
      cameraPosition={CAMERA_POSITION}
      fov={40}
      near={0.1}
      far={140}
      orbit={{
        minDistance: 4.8,
        maxDistance: 18,
        minPolarAngle: 0.3,
        maxPolarAngle: 1.48,
        rotateSpeed: 0.55,
        zoomSpeed: 0.65,
        target: CAMERA_TARGET,
        autoRotateSpeed: 0.32,
      }}
      onPointerMissed={() => onSelectAgent(null)}
    >
      <AspectRig resetSignal={resetSignal} />
      <SceneContents
        agents={agents}
        run={run}
        selectedAgentId={selectedAgentId}
        onSelectAgent={(id) => onSelectAgent(id)}
        palette={palette}
        settings={settings}
        motion={motion}
        speed={settings.speed}
        particleDensity={settings.particleDensity}
        qualityDetail={detail}
        starCount={starCount}
        glowTex={glowTex}
        labelAll={!compact}
        compact={compact}
      />
    </VizCanvas>
  );
}

