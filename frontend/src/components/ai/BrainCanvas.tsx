"use client";

/**
 * Avel Trading Pannel — AI Brain (React Three Fiber).
 *
 * A live 3D instrument of the research engine. Every state change comes from a
 * REAL backend event delivered through `ref.onEvent(evt)`:
 *  - agents are cut crystals on a calibrated orbit rail around a layered
 *    orchestrator core (metal sphere + glass reaction crystal + armillary rings)
 *  - agent_started: link lights up, a data packet travels from the core to the
 *    specialist, a shock ring opens
 *  - agent_finding: the specialist flashes and a packet returns from the core
 *  - agent_completed: the crystal settles into its stance colour; a packet
 *    travels back to the core
 *  - synthesis_started / orchestrator_synthesis / run_completed: every finished
 *    agent sends a pulse home, the core turns warm and brighter, shock rings
 *    expand; run_failed turns the core red and stops active agents
 *  - contradiction: a warning arc joins the two specialists and fades
 * There are no timers that fake progress. When nothing runs, the scene is calm.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import { VizCanvas } from "@/components/viz/engine/VizCanvas";
import { ResponsiveCamera } from "@/components/viz/engine/ResponsiveCamera";
import { CommandDeck } from "@/components/viz/engine/CommandDeck";
import { ReactorTower } from "@/components/viz/engine/ReactorTower";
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
import { VIZ_PALETTES } from "@/lib/viz/presets";
import type { AgentMeta } from "@/lib/types";
import type { WsEvent } from "@/lib/realtime";
import type { VizPalette, VizSettings } from "@/lib/viz/types";
import { cn } from "@/lib/format";

export interface BrainHandle {
  onEvent: (evt: WsEvent) => void;
  reset: () => void;
}

interface BrainCanvasProps {
  agents: AgentMeta[];
  orchestratorName?: string;
  reducedMotion?: boolean;
  className?: string;
}

type Mut<T> = { current: T };
type AgentStatus = "idle" | "active" | "done" | "stopped";
type Tone = "idle" | "run" | "synthesis" | "done" | "error";

type BrainNode = {
  id: string;
  status: AgentStatus;
  stance?: string;
  activeAt?: number;
  doneAt?: number;
  flashAt?: number;
  findings: number;
};

type PulseEvt = { from: number; to: number; start: number; dur: number; color: string };
type RippleEvt = { anchor: number; start: number; dur: number; maxR: number; color: string };
type ConflictLink = { id: number; a: number; b: number; start: number; dur: number };
type CenterState = { tone: Tone; synthesisAt: number | null; flashAt: number | null };

const PALETTE: VizPalette = VIZ_PALETTES.aurora;
const BRAIN_SETTINGS: VizSettings = {
  preset: "cinematic",
  quality: "high",
  lighting: "cinematic",
  material: "brushed",
  palette: "aurora",
  background: "stage",
  autoRotate: false,
  motion: 1,
  speed: 1,
  particleDensity: 1,
  showLabels: true,
};

const ORCHESTRATOR = -1;
const RING_R = 2.55;
const CORE = new THREE.Vector3(0, 0.34, 0);
const FLOOR_Y = -0.5;
const MAX_PULSES = 28;
const MAX_RIPPLES = 12;

function shortName(name: string): string {
  return (name || "").replace(/\s*Analyst$/i, "").trim() || name;
}

function validHex(value: unknown): string | null {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : null;
}

function stanceColor(stance: string | undefined, palette: VizPalette): string {
  switch ((stance || "").toLowerCase()) {
    case "bullish":
      return palette.up;
    case "bearish":
      return palette.down;
    case "cautious":
      return palette.accent2;
    case "mixed":
      return palette.accent;
    case "neutral":
      return palette.cool;
    case "not_applicable":
      return palette.neutral;
    default:
      return palette.accent;
  }
}

function toneColor(tone: Tone, palette: VizPalette): string {
  switch (tone) {
    case "error":
      return palette.down;
    case "done":
      return palette.up;
    case "synthesis":
      return palette.accent2;
    case "run":
      return palette.accent;
    default:
      return palette.cool;
  }
}

function agentHex(agent: AgentMeta | undefined, palette: VizPalette): string {
  return validHex(agent?.accent) ?? palette.accent;
}

function agentPosition(index: number, count: number): [number, number, number] {
  const angle = -Math.PI / 2 + (index / Math.max(1, count)) * Math.PI * 2;
  return [Math.cos(angle) * RING_R, 0.16 + Math.sin(index * 1.9 + 0.7) * 0.1, Math.sin(angle) * RING_R];
}

/* ── Stage: floor, rail ticks, stars, dust ────────────────────────────────── */

function TickRing({ radius, count, color, opacity, y }: { radius: number; count: number; color: string; opacity: number; y: number }) {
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
      p.set(Math.cos(a) * radius, y, Math.sin(a) * radius);
      s.set(long ? 1.7 : 1, long ? 2.4 : 1.1, long ? 1.7 : 1);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [radius, count, y]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]} frustumCulled={false}>
      <boxGeometry args={[0.012, 0.09, 0.012]} />
      <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} toneMapped={false} />
    </instancedMesh>
  );
}

const SPIRES: { angle: number; height: number; colorKey: "accent" | "cool" | "accent2" }[] = [
  { angle: -166, height: 2.35, colorKey: "cool" },
  { angle: -144, height: 3.45, colorKey: "accent" },
  { angle: -120, height: 2.65, colorKey: "cool" },
  { angle: -99, height: 4.15, colorKey: "accent2" },
  { angle: -80, height: 3.05, colorKey: "accent" },
  { angle: -59, height: 3.85, colorKey: "cool" },
  { angle: -36, height: 2.55, colorKey: "accent2" },
  { angle: -14, height: 2.95, colorKey: "accent" },
];

/** A glass data monolith on the command skyline. Its light strip pulses faster in a live run. */
function DataSpire({
  position,
  height,
  color,
  time,
  centerRef,
  index,
}: {
  position: [number, number, number];
  height: number;
  color: string;
  time: { value: number };
  centerRef: Mut<CenterState>;
  index: number;
}) {
  const stripRef = useRef<THREE.MeshBasicMaterial>(null);
  const capRef = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(() => {
    const live = centerRef.current.tone !== "idle";
    const pulse = 0.72 + 0.28 * Math.sin(time.value * (1.1 + index * 0.12) + index * 1.7);
    if (stripRef.current) stripRef.current.opacity = (live ? 0.85 : 0.42) * pulse;
    if (capRef.current) capRef.current.opacity = live ? 0.95 : 0.6;
  });
  const rotY = Math.atan2(-position[0], -position[2]);
  return (
    <group position={position} rotation={[0, rotY, 0]}>
      <mesh position={[0, 0.06, 0]}>
        <cylinderGeometry args={[0.17, 0.27, 0.12, 8]} />
        <meshPhysicalMaterial color="#080d1a" metalness={0.94} roughness={0.26} clearcoat={0.5} envMapIntensity={0.9} />
      </mesh>
      <mesh position={[0, 0.12 + height / 2, 0]}>
        <boxGeometry args={[0.17, height, 0.54]} />
        <meshPhysicalMaterial color="#070d1c" metalness={0.9} roughness={0.3} clearcoat={0.85} clearcoatRoughness={0.14} envMapIntensity={0.85} transparent opacity={0.93} />
      </mesh>
      <mesh position={[0, 0.12 + height / 2, 0.282]}>
        <boxGeometry args={[0.035, height * 0.78, 0.018]} />
        <meshBasicMaterial ref={stripRef} color={color} transparent opacity={0.6} toneMapped={false} blending={THREE.AdditiveBlending} depthWrite={false} />
      </mesh>
      {[0.24, 0.5, 0.76].map((f) => (
        <mesh key={f} position={[-0.062, 0.12 + height * f, 0.286]}>
          <boxGeometry args={[0.04, 0.018, 0.018]} />
          <meshBasicMaterial color={color} transparent opacity={0.38} toneMapped={false} />
        </mesh>
      ))}
      <mesh position={[0.088, 0.12 + height / 2, 0]}>
        <boxGeometry args={[0.012, height * 0.62, 0.03]} />
        <meshBasicMaterial color={color} transparent opacity={0.34} toneMapped={false} blending={THREE.AdditiveBlending} depthWrite={false} />
      </mesh>
      <mesh position={[0, 0.12 + height + 0.035, 0]}>
        <boxGeometry args={[0.23, 0.05, 0.6]} />
        <meshPhysicalMaterial color="#b9c5dd" metalness={0.97} roughness={0.19} clearcoat={0.65} envMapIntensity={1.1} />
      </mesh>
      <mesh position={[0, 0.12 + height + 0.075, 0]}>
        <sphereGeometry args={[0.036, 12, 12]} />
        <meshBasicMaterial ref={capRef} color={color} toneMapped={false} />
      </mesh>
    </group>
  );
}

function BrainStage({
  agents,
  palette,
  glowTex,
  reducedMotion,
  active,
  centerRef,
}: {
  agents: AgentMeta[];
  palette: VizPalette;
  glowTex: THREE.Texture | null;
  reducedMotion: boolean;
  active: boolean;
  centerRef: Mut<CenterState>;
}) {
  const time = useMemo(() => ({ value: 0 }), []);
  const orbitRef = useRef<THREE.Group>(null);
  const stars = useMemo(() => {
    const rand = seededRandom(87211);
    const tints = ["#dfeaff", "#b9d2ff", "#ffffff", "#ffe8c9"];
    const arr: { p: [number, number, number]; color: string; size: number; phase: number }[] = [];
    for (let i = 0; i < 1100; i += 1) {
      const u = rand() * 2 - 1;
      const theta = rand() * Math.PI * 2;
      const r = 16 + rand() * 24;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      arr.push({
        p: [Math.cos(theta) * s * r, u * r * 0.75 + 2, Math.sin(theta) * s * r - 4],
        color: rand() > 0.7 ? tints[Math.floor(rand() * tints.length)] : palette.cool,
        size: 1.0 + Math.pow(rand(), 3) * 3.0,
        phase: rand() * Math.PI * 2,
      });
    }
    return buildStarGeometry(arr);
  }, [palette.cool]);
  const starMat = useMemo(() => createStarMaterial(time, 1.6, 0.62), [time]);

  const dust = useMemo(() => {
    const rand = seededRandom(6021);
    const seeds: { p: [number, number, number]; color: string; size: number }[] = [];
    for (let i = 0; i < 120; i += 1) {
      const a = rand() * Math.PI * 2;
      const r = 2.2 + rand() * 4.8;
      seeds.push({
        p: [Math.cos(a) * r, -0.1 + (rand() - 0.5) * 3.0, Math.sin(a) * r],
        color: rand() > 0.6 ? palette.accent : palette.cool,
        size: 0.4 + rand() * 1.3,
      });
    }
    return buildParticleGeometry(seeds);
  }, [palette.accent, palette.cool]);
  const dustMat = useMemo(() => createSoftPointsMaterial(0.075, 0.24), []);

  useEffect(
    () => () => {
      stars.dispose();
      starMat.dispose();
      dust.dispose();
      dustMat.dispose();
    },
    [stars, starMat, dust, dustMat],
  );
  useFrame((_, delta) => {
    if (!active) return;
    const dt = Math.min(delta, 0.05);
    time.value += dt;
    if (orbitRef.current && !reducedMotion) orbitRef.current.rotation.y += dt * 0.07;
  });

  return (
    <group>
      <points geometry={stars} material={starMat} frustumCulled={false} renderOrder={-3} />
      <points geometry={dust} material={dustMat} frustumCulled={false} renderOrder={0} />

      {glowTex && (
        <>
          <sprite position={[0, 1.6, -9]} scale={[28, 16, 1]} renderOrder={-4}>
            <spriteMaterial map={glowTex} color={palette.cool} transparent opacity={0.17} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </sprite>
          <sprite position={[0, 0.8, -9.5]} scale={[13, 9, 1]} renderOrder={-4}>
            <spriteMaterial map={glowTex} color={palette.accent} transparent opacity={0.10} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </sprite>
          <sprite position={[6.2, 0.6, -7.5]} scale={[11, 8, 1]} renderOrder={-4}>
            <spriteMaterial map={glowTex} color={palette.accent2} transparent opacity={0.10} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </sprite>
        </>
      )}

      {/* Mirror abyss: a polished obsidian disc under the deck for deep reflections. */}
      <mesh position={[0, FLOOR_Y - 0.08, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={-1}>
        <circleGeometry args={[7.6, 96]} />
        <meshPhysicalMaterial color="#02040a" metalness={0.92} roughness={0.17} clearcoat={1} clearcoatRoughness={0.07} envMapIntensity={1.9} />
      </mesh>

      {/* Orbital halo rings framing the compute core. */}
      <group ref={orbitRef}>
        <mesh rotation={[Math.PI / 2 + 0.19, 0, 0.12]}>
          <torusGeometry args={[4.55, 0.007, 8, 200]} />
          <meshBasicMaterial color={palette.cool} transparent opacity={0.24} depthWrite={false} toneMapped={false} />
        </mesh>
        <mesh position={[0, 0.5, 0]} rotation={[Math.PI / 2 + 0.1, 0.35, 0]}>
          <torusGeometry args={[4.35, 0.005, 8, 180, Math.PI * 1.2]} />
          <meshBasicMaterial color={palette.accent} transparent opacity={0.2} depthWrite={false} toneMapped={false} />
        </mesh>
      </group>

      {/* Command skyline: glass data monoliths on the back arc. */}
      <group>
        {SPIRES.map((sp, i) => {
          const a = (sp.angle * Math.PI) / 180;
          return (
            <DataSpire
              key={sp.angle}
              index={i}
              position={[Math.cos(a) * 5.15, FLOOR_Y, Math.sin(a) * 5.15]}
              height={sp.height}
              color={palette[sp.colorKey]}
              time={time}
              centerRef={centerRef}
            />
          );
        })}
      </group>

      {/* Machined command deck: procedural metal, lit rim, calibrated ticks. */}
      <CommandDeck radius={3.55} y={FLOOR_Y} palette={palette} rings={[1.45, 2.2, 3.1]} tickRadius={3.26} tickCount={96} tickOpacity={0.32} />

      {/* Specialist orbit rail + ticks */}
      <mesh position={[0, 0.02, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[RING_R, 0.0065, 8, 180]} />
        <meshBasicMaterial color={palette.cool} transparent opacity={0.34} depthWrite={false} toneMapped={false} />
      </mesh>
      <TickRing radius={RING_R} count={64} color={palette.cool} opacity={0.3} y={0.075} />

      {/* Museum mounts: thin light stems from the floor to each crystal + base ring */}
      {agents.map((agent, i) => {
        const [x, y, z] = agentPosition(i, agents.length);
        const len = y - FLOOR_Y;
        return (
          <group key={agent.id} position={[x, 0, z]}>
            <mesh position={[0, FLOOR_Y + len / 2, 0]}>
              <cylinderGeometry args={[0.0055, 0.0055, len, 6]} />
              <meshBasicMaterial color={agentHex(agent, palette)} transparent opacity={0.34} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
            </mesh>
            {/* stepped hex landing pad, glow ring and polished crystal collar */}
            <mesh position={[0, FLOOR_Y + 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[0.19, 0.22, 40]} />
              <meshBasicMaterial color={agentHex(agent, palette)} transparent opacity={0.5} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} />
            </mesh>
            <mesh position={[0, FLOOR_Y + 0.038, 0]}>
              <cylinderGeometry args={[0.155, 0.185, 0.07, 6]} />
              <meshPhysicalMaterial color="#0c1324" metalness={0.94} roughness={0.3} clearcoat={0.5} envMapIntensity={1.15} flatShading />
            </mesh>
            <mesh position={[0, FLOOR_Y + 0.09, 0]}>
              <cylinderGeometry args={[0.095, 0.115, 0.045, 20]} />
              <meshPhysicalMaterial color="#53658f" metalness={0.96} roughness={0.22} clearcoat={0.6} envMapIntensity={1.3} />
            </mesh>
            <mesh position={[0, FLOOR_Y + 0.125, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.1, 0.014, 8, 28]} />
              <meshPhysicalMaterial color="#cfd9f0" metalness={0.96} roughness={0.2} envMapIntensity={1.3} />
            </mesh>
          </group>
        );
      })}

      {/* Overhead gantry: machined halo ring carried by four slim posts */}
      <mesh position={[0, 1.62, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[3.3, 0.03, 12, 180]} />
        <meshPhysicalMaterial color="#9aa9cc" metalness={0.96} roughness={0.24} clearcoat={0.5} envMapIntensity={1.35} />
      </mesh>
      <mesh position={[0, 1.6, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[3.24, 0.006, 6, 180]} />
        <meshBasicMaterial color={palette.cool} transparent opacity={0.34} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh position={[0, 1.585, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[3.16, 0.004, 6, 180, Math.PI * 1.1]} />
        <meshBasicMaterial color={palette.accent} transparent opacity={0.5} depthWrite={false} toneMapped={false} />
      </mesh>
      {[0, 1, 2, 3].map((i) => {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 8;
        const px = Math.cos(a) * 3.3;
        const pz = Math.sin(a) * 3.3;
        const h = 1.62 - FLOOR_Y;
        return (
          <group key={i} position={[px, 0, pz]}>
            <mesh position={[0, FLOOR_Y + h / 2, 0]}>
              <cylinderGeometry args={[0.028, 0.04, h, 12]} />
              <meshPhysicalMaterial color="#101a30" metalness={0.95} roughness={0.28} clearcoat={0.4} envMapIntensity={1.2} />
            </mesh>
            <mesh position={[0, FLOOR_Y + 0.04, 0]}>
              <cylinderGeometry args={[0.075, 0.1, 0.08, 16]} />
              <meshPhysicalMaterial color="#0a1120" metalness={0.94} roughness={0.3} envMapIntensity={1.1} />
            </mesh>
            <mesh position={[0, 0.95, 0]}>
              <torusGeometry args={[0.05, 0.012, 8, 20]} />
              <meshPhysicalMaterial color="#c9d4ee" metalness={0.96} roughness={0.2} envMapIntensity={1.4} />
            </mesh>
            <mesh position={[0, 1.62, 0]}>
              <boxGeometry args={[0.11, 0.075, 0.14]} />
              <meshPhysicalMaterial color="#2c3c60" metalness={0.96} roughness={0.22} clearcoat={0.5} envMapIntensity={1.4} />
            </mesh>
            <mesh position={[0, 1.665, 0]}>
              <sphereGeometry args={[0.032, 12, 12]} />
              <meshBasicMaterial color={i % 2 === 0 ? palette.accent2 : palette.accent} toneMapped={false} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

/* ── Orchestrator core ────────────────────────────────────────────────────── */

/* ── Agent crystals ───────────────────────────────────────────────────────── */

function AgentShape({ index, r }: { index: number; r: number }) {
  switch (index % 8) {
    case 0:
      return <octahedronGeometry args={[r * 1.15, 0]} />;
    case 1:
      return <dodecahedronGeometry args={[r * 1.02, 0]} />;
    case 2:
      return <icosahedronGeometry args={[r * 1.08, 1]} />;
    case 3:
      return <tetrahedronGeometry args={[r * 1.35, 0]} />;
    case 4:
      return <octahedronGeometry args={[r * 1.12, 1]} />;
    case 5:
      return <dodecahedronGeometry args={[r * 1.02, 1]} />;
    case 6:
      return <icosahedronGeometry args={[r * 1.08, 0]} />;
    default:
      return <octahedronGeometry args={[r * 1.02, 2]} />;
  }
}

function AgentCrystal({
  agent,
  index,
  count,
  nodesRef,
  plannedRef,
  palette,
  glowTex,
  reducedMotion,
  active,
}: {
  agent: AgentMeta;
  index: number;
  count: number;
  nodesRef: Mut<BrainNode[]>;
  plannedRef: Mut<Set<string> | null>;
  palette: VizPalette;
  glowTex: THREE.Texture | null;
  reducedMotion: boolean;
  active: boolean;
}) {
  const groupRef = useRef<THREE.Group>(null);
  const spinRef = useRef<THREE.Group>(null);
  const bodyRef = useRef<THREE.MeshPhysicalMaterial>(null);
  const shellRef = useRef<THREE.MeshPhysicalMaterial>(null);
  const collarRef = useRef<THREE.MeshBasicMaterial>(null);
  const glowMatRef = useRef<THREE.SpriteMaterial>(null);
  const glowRef = useRef<THREE.Sprite>(null);
  const ringRef = useRef<THREE.Mesh>(null);
  const position = useMemo(() => agentPosition(index, count), [index, count]);
  const identity = agentHex(agent, palette);
  const scratch = useMemo(() => new THREE.Color(), []);
  const scratchEm = useMemo(() => new THREE.Color(), []);
  const idleTint = useMemo(() => new THREE.Color(identity).lerp(new THREE.Color("#0a1020"), 0.56), [identity]);
  const scaleRef = useRef(1);
  const r = 0.215;

  useFrame((state, delta) => {
    if (!active) return;
    const dt = Math.min(delta, 0.05);
    const now = performance.now();
    const node = nodesRef.current[index];
    const status = node?.status ?? "idle";
    const plannedSet = plannedRef.current;
    const planned = plannedSet !== null && plannedSet.has(agent.id);
    const dim = plannedSet !== null && !planned && status === "idle";
    const flash = node?.flashAt ? Math.max(0, 1 - (now - node.flashAt) / 800) : 0;
    const t = state.clock.elapsedTime;

    let targetHex: string;
    if (status === "active") targetHex = palette.ink;
    else if (status === "done") targetHex = stanceColor(node?.stance, palette);
    else if (status === "stopped") targetHex = palette.down;
    else if (planned) targetHex = identity;
    else targetHex = identity;
    const target = scratch.set(targetHex);
    const emissiveTarget = status === "done" ? scratchEm.set(stanceColor(node?.stance, palette)) : scratchEm.set(status === "active" ? identity : identity);

    if (bodyRef.current) {
      if (status === "idle" && !planned) bodyRef.current.color.lerp(idleTint, 1 - Math.exp(-dt * 5));
      else bodyRef.current.color.lerp(target, 1 - Math.exp(-dt * 6));
      bodyRef.current.emissive.lerp(emissiveTarget, 1 - Math.exp(-dt * 6));
      const base = status === "active" ? 0.95 : status === "done" ? 0.5 : planned ? 0.24 : 0.06;
      bodyRef.current.emissiveIntensity = (base + flash * 1.5) * (dim ? 0.35 : 1);
      bodyRef.current.opacity = dim ? 0.45 : 1;
      bodyRef.current.transparent = dim;
    }
    if (shellRef.current) {
      shellRef.current.color.lerp(target, 1 - Math.exp(-dt * 5));
      shellRef.current.opacity = (status === "active" ? 0.16 : status === "done" ? 0.1 : dim ? 0.02 : 0.055) + flash * 0.12;
    }
    if (collarRef.current) {
      const c = status === "done" ? stanceColor(node?.stance, palette) : identity;
      collarRef.current.color.lerp(scratch.set(c), 1 - Math.exp(-dt * 5));
      collarRef.current.opacity = dim ? 0.14 : status === "active" ? 0.95 : status === "done" ? 0.78 : planned ? 0.6 : 0.34;
    }
    if (glowRef.current && glowMatRef.current) {
      const c = status === "done" ? stanceColor(node?.stance, palette) : status === "active" ? palette.accent : planned ? identity : palette.cool;
      glowMatRef.current.color.lerp(scratch.set(c), 1 - Math.exp(-dt * 5));
      const base = status === "active" ? 1.05 : status === "done" ? 0.86 : planned ? 0.62 : 0.4;
      glowMatRef.current.opacity = (dim ? 0.1 : base * 0.62) + flash * 0.25;
      glowRef.current.scale.setScalar((status === "active" ? 1.9 : 1.45) + flash * 0.6);
    }
    if (ringRef.current) {
      const mat = ringRef.current.material as THREE.MeshBasicMaterial;
      mat.color.lerp(scratch.set(status === "done" ? stanceColor(node?.stance, palette) : identity), 1 - Math.exp(-dt * 5));
      mat.opacity = dim ? 0.16 : status === "active" ? 0.95 : status === "done" ? 0.7 : planned ? 0.55 : 0.32;
    }

    const targetScale = status === "active" ? 1.14 + 0.03 * Math.sin(t * 3.2) : status === "done" ? 1.04 : planned ? 1.03 : 1;
    if (reducedMotion) {
      scaleRef.current = targetScale;
    } else {
      scaleRef.current += (targetScale - scaleRef.current) * (1 - Math.exp(-dt * 9));
      if (spinRef.current) spinRef.current.rotation.y += dt * (status === "active" ? 0.9 : 0.16);
    }
    if (groupRef.current) {
      const float = reducedMotion ? 0 : status === "active" ? Math.sin(t * 1.7 + index) * 0.045 : Math.sin(t * 0.8 + index * 1.3) * 0.018;
      groupRef.current.position.y = position[1] + float;
      groupRef.current.scale.setScalar(scaleRef.current);
    }
  });

  return (
    <group ref={groupRef} position={position}>
      <sprite ref={glowRef} scale={[1.45, 1.45, 1]} renderOrder={2}>
        <spriteMaterial ref={glowMatRef} map={glowTex} color={identity} transparent opacity={0.3} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </sprite>

      <group ref={spinRef}>
        <mesh renderOrder={3}>
          <AgentShape index={index} r={r} />
          <meshPhysicalMaterial
            ref={bodyRef}
            color={identity}
            emissive={identity}
            emissiveIntensity={0.1}
            metalness={0.5}
            roughness={0.16}
            clearcoat={0.9}
            clearcoatRoughness={0.1}
            flatShading
            envMapIntensity={1.5}
          />
        </mesh>
        {/* Glass envelope */}
        <mesh renderOrder={4}>
          <sphereGeometry args={[r * 1.52, 32, 32]} />
          <meshPhysicalMaterial
            ref={shellRef}
            color={identity}
            transparent
            opacity={0.06}
            metalness={0.05}
            roughness={0.05}
            clearcoat={1}
            clearcoatRoughness={0.04}
            envMapIntensity={1.7}
            depthWrite={false}
          />
        </mesh>
        {/* Metal collar */}
        <mesh rotation={[Math.PI / 2 + 0.32, 0.2, 0.15]} renderOrder={4}>
          <torusGeometry args={[r * 1.42, 0.0085, 8, 64]} />
          <meshPhysicalMaterial color="#c9d4ee" metalness={0.95} roughness={0.26} envMapIntensity={1.3} />
        </mesh>
      </group>

      <mesh ref={ringRef} rotation={[Math.PI / 2, 0, 0]} renderOrder={3}>
        <ringGeometry args={[0.29, 0.325, 40]} />
        <meshBasicMaterial color={identity} transparent opacity={0.4} side={THREE.DoubleSide} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>
    </group>
  );
}

/* ── Links (flow tubes) ───────────────────────────────────────────────────── */

type LinkDatum = {
  geometry: THREE.TubeGeometry;
  material: THREE.ShaderMaterial;
  curve: THREE.QuadraticBezierCurve3;
  identity: string;
};

function BrainLinks({
  agents,
  nodesRef,
  plannedRef,
  palette,
  reducedMotion,
  active,
}: {
  agents: AgentMeta[];
  nodesRef: Mut<BrainNode[]>;
  plannedRef: Mut<Set<string> | null>;
  palette: VizPalette;
  reducedMotion: boolean;
  active: boolean;
}) {
  const clock: FlowClock = useMemo(() => createFlowClock(), []);
  const data = useMemo<LinkDatum[]>(() => {
    return agents.map((agent, i) => {
      const count = agents.length;
      const start = new THREE.Vector3(...agentPosition(i, count));
      const radial = new THREE.Vector3(start.x, 0, start.z).normalize();
      const end = CORE.clone();
      const control = start.clone().lerp(end, 0.5).add(new THREE.Vector3(0, 0.82, 0)).add(radial.multiplyScalar(0.22));
      const curve = new THREE.QuadraticBezierCurve3(start, control, end);
      const geometry = new THREE.TubeGeometry(curve, 44, 0.0085, 6, false);
      const identity = agentHex(agent, palette);
      const material = createFlowMaterial(clock, identity, { base: 0.06, pulse: 0.14, speed: 0.1, repeat: 1.0 });
      return { geometry, material, curve, identity };
    });
  }, [agents, palette, clock]);

  useEffect(
    () => () =>
      data.forEach((d) => {
        d.geometry.dispose();
        d.material.dispose();
      }),
    [data],
  );

  const scratch = useMemo(() => new THREE.Color(), []);
  useFrame((_, delta) => {
    if (!active) return;
    const dt = Math.min(delta, 0.05);
    if (!reducedMotion) clock.value += dt;
    const nodes = nodesRef.current;
    const plannedSet = plannedRef.current;
    data.forEach((d, i) => {
      const agent = agents[i];
      const node = nodes[i];
      const status = node?.status ?? "idle";
      const planned = plannedSet !== null && plannedSet?.has(agent.id);
      const dim = plannedSet !== null && !planned && status === "idle";
      let hex: string;
      if (status === "active") hex = d.identity;
      else if (status === "done") hex = stanceColor(node?.stance, palette);
      else if (status === "stopped") hex = palette.down;
      else if (planned) hex = palette.accent;
      else hex = palette.cool;
      const target = scratch.set(hex);
      const u = d.material.uniforms;
      u.uColor.value.lerp(target, 1 - Math.exp(-dt * 5));
      const opacity = status === "active" ? 1.25 : status === "done" ? 1.05 : planned ? 0.9 : status === "stopped" ? 0.55 : dim ? 0.18 : 0.52;
      const base = status === "active" ? 0.2 : status === "done" ? 0.15 : planned ? 0.13 : 0.075;
      const pulse = status === "active" ? 1.2 : status === "done" ? 0.88 : planned ? 0.48 : 0.24;
      const speed = status === "active" ? 0.52 : status === "done" ? 0.3 : planned ? 0.16 : 0.09;
      u.uOpacity.value += (opacity - u.uOpacity.value) * (1 - Math.exp(-dt * 6));
      u.uBase.value += (base - u.uBase.value) * (1 - Math.exp(-dt * 6));
      u.uPulse.value += (pulse - u.uPulse.value) * (1 - Math.exp(-dt * 6));
      u.uSpeed.value = speed;
    });
  });

  return (
    <group>
      {data.map((d, i) => (
        <mesh key={agents[i]?.id ?? i} geometry={d.geometry} material={d.material} frustumCulled={false} renderOrder={2} />
      ))}
    </group>
  );
}

/* ── Event packets: real pulses travelling along the curves ──────────────── */

function BrainPulses({
  agents,
  links,
  pulsesRef,
  palette,
}: {
  agents: AgentMeta[];
  links: { curve: THREE.QuadraticBezierCurve3 }[];
  pulsesRef: Mut<PulseEvt[]>;
  palette: VizPalette;
}) {
  const TRIPLETS = MAX_PULSES * 3;
  const seeds = useMemo(
    () =>
      Array.from({ length: TRIPLETS }, (_, k) => ({
        p: [0, -999, 0] as [number, number, number],
        color: palette.accent,
        size: k % 3 === 0 ? 1.35 : k % 3 === 1 ? 0.85 : 0.45,
      })),
    [palette.accent],
  );
  const geometry = useMemo(() => buildParticleGeometry(seeds), [seeds]);
  const material = useMemo(() => createSoftPointsMaterial(0.3, 1), []);
  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );
  const tmp = useMemo(() => new THREE.Vector3(), []);
  const color = useMemo(() => new THREE.Color(), []);

  useFrame(() => {
    const now = performance.now();
    const pulses = pulsesRef.current;
    // drop finished pulses
    while (pulses.length > 0 && pulses[0].start + pulses[0].dur < now) pulses.shift();
    const activePulses = pulses.length > MAX_PULSES ? pulses.slice(pulses.length - MAX_PULSES) : pulses;

    const pos = geometry.getAttribute("position") as THREE.BufferAttribute;
    const col = geometry.getAttribute("aColor") as THREE.BufferAttribute;
    const pa = pos.array as Float32Array;
    const ca = col.array as Float32Array;
    for (let i = 0; i < TRIPLETS; i += 1) pa[i * 3 + 1] = -999;

    activePulses.forEach((p, pi) => {
      const u = (now - p.start) / Math.max(1, p.dur);
      if (u < 0 || u > 1) return;
      const agentIdx = p.from === ORCHESTRATOR ? p.to : p.from;
      const link = links[agentIdx];
      if (!link || agentIdx < 0 || agentIdx >= agents.length) return;
      color.set(p.color);
      const headU = p.from === ORCHESTRATOR ? 1 - u : u;
      for (let k = 0; k < 3; k += 1) {
        const idx = pi * 3 + k;
        if (idx >= TRIPLETS) break;
        const t = Math.max(0, Math.min(1, headU + (p.from === ORCHESTRATOR ? k * 0.045 : -k * 0.045)));
        link.curve.getPoint(t, tmp);
        pa[idx * 3] = tmp.x;
        pa[idx * 3 + 1] = tmp.y;
        pa[idx * 3 + 2] = tmp.z;
        ca[idx * 3] = color.r;
        ca[idx * 3 + 1] = color.g;
        ca[idx * 3 + 2] = color.b;
      }
    });
    pos.needsUpdate = true;
    col.needsUpdate = true;
  });

  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={7} />;
}

/* ── Shock rings from real events ─────────────────────────────────────────── */

function BrainRipples({
  agents,
  ripplesRef,
}: {
  agents: AgentMeta[];
  ripplesRef: Mut<RippleEvt[]>;
}) {
  const meshRefs = useRef<(THREE.Mesh | null)[]>([]);
  useFrame(({ camera }) => {
    const now = performance.now();
    const ripples = ripplesRef.current;
    for (let i = ripples.length - 1; i >= 0; i -= 1) {
      if (ripples[i].start + ripples[i].dur < now) ripples.splice(i, 1);
    }
    const active = ripples.slice(0, MAX_RIPPLES);
    for (let i = 0; i < MAX_RIPPLES; i += 1) {
      const mesh = meshRefs.current[i];
      if (!mesh) continue;
      const r = active[i];
      if (!r) {
        mesh.visible = false;
        continue;
      }
      const p = Math.min(1, (now - r.start) / r.dur);
      const anchor = r.anchor === ORCHESTRATOR ? CORE : new THREE.Vector3(...agentPosition(r.anchor, agents.length));
      mesh.visible = true;
      mesh.position.copy(anchor);
      mesh.quaternion.copy(camera.quaternion);
      const s = 0.12 + (1 - Math.pow(1 - p, 2)) * r.maxR;
      mesh.scale.setScalar(s);
      const mat = mesh.material as THREE.MeshBasicMaterial;
      mat.color.set(r.color);
      mat.opacity = Math.pow(1 - p, 1.6) * 0.85;
    }
  });
  return (
    <group>
      {Array.from({ length: MAX_RIPPLES }, (_, i) => (
        <mesh
          key={i}
          visible={false}
          renderOrder={6}
          ref={(node) => {
            meshRefs.current[i] = node;
          }}
        >
          <ringGeometry args={[0.9, 1.0, 56]} />
          <meshBasicMaterial color={PALETTE.accent} transparent opacity={0} side={THREE.DoubleSide} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

/* ── Contradiction arcs (warn colour, fade out) ───────────────────────────── */

function ConflictArc({ conflict, agents, palette }: { conflict: ConflictLink; agents: AgentMeta[]; palette: VizPalette }) {
  const color = palette.accent2;
  const clock: FlowClock = useMemo(() => createFlowClock(), []);
  const material = useMemo(() => createFlowMaterial(clock, palette.hot, { base: 0.3, pulse: 1.1, speed: 0.55, repeat: 1.6 }), [clock, palette.hot]);
  const geometry = useMemo(() => {
    const count = agents.length;
    const start = new THREE.Vector3(...agentPosition(conflict.a, count)).add(new THREE.Vector3(0, 0.06, 0));
    const end = new THREE.Vector3(...agentPosition(conflict.b, count)).add(new THREE.Vector3(0, 0.06, 0));
    const mid = start.clone().lerp(end, 0.5);
    const radial = mid.clone().setY(0).normalize();
    const control = mid.add(new THREE.Vector3(0, 0.7, 0)).add(radial.multiplyScalar(0.45));
    return new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(start, control, end), 44, 0.014, 6, false);
  }, [conflict.a, conflict.b, agents.length]);
  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );
  useFrame((_, delta) => {
    clock.value += Math.min(delta, 0.05);
    const now = performance.now();
    const remaining = conflict.start + conflict.dur - now;
    const fade = Math.max(0, Math.min(1, remaining / 1400));
    material.uniforms.uOpacity.value = 0.35 + fade * 0.85;
  });
  return <mesh geometry={geometry} material={material} renderOrder={5} frustumCulled={false} />;
}

/* ── Labels ───────────────────────────────────────────────────────────────── */

function labelStatus(node: BrainNode | undefined, plannedSet: Set<string> | null, agentId: string): { text: string; tone: "idle" | "run" | "done" | "warn" } | null {
  if (!node) return null;
  if (node.status === "active") return { text: node.findings > 0 ? `working · ${node.findings} finding${node.findings === 1 ? "" : "s"}` : "working", tone: "run" };
  if (node.status === "done") return { text: `${node.stance || "neutral"} · ${node.findings} finding${node.findings === 1 ? "" : "s"}`, tone: "done" };
  if (node.status === "stopped") return { text: "stopped", tone: "warn" };
  if (plannedSet?.has(agentId)) return { text: "queued", tone: "run" };
  return null;
}

/* ── Scene ────────────────────────────────────────────────────────────────── */

function BrainScene({
  agents,
  orchestratorName,
  palette,
  reducedMotion,
  nodesRef,
  plannedRef,
  centerRef,
  pulsesRef,
  ripplesRef,
  conflicts,
  version,
  active,
}: {
  agents: AgentMeta[];
  orchestratorName: string;
  palette: VizPalette;
  reducedMotion: boolean;
  nodesRef: Mut<BrainNode[]>;
  plannedRef: Mut<Set<string> | null>;
  centerRef: Mut<CenterState>;
  pulsesRef: Mut<PulseEvt[]>;
  ripplesRef: Mut<RippleEvt[]>;
  conflicts: ConflictLink[];
  version: number;
  active: boolean;
}) {
  const glowTex = useMemo(() => makeGlowTexture(128), []);
  useEffect(() => () => glowTex?.dispose(), [glowTex]);

  const links = useMemo(() => {
    const out: { curve: THREE.QuadraticBezierCurve3 }[] = [];
    for (let i = 0; i < agents.length; i += 1) {
      const start = new THREE.Vector3(...agentPosition(i, agents.length));
      const radial = new THREE.Vector3(start.x, 0, start.z).normalize();
      const end = CORE.clone();
      const control = start.clone().lerp(end, 0.5).add(new THREE.Vector3(0, 0.82, 0)).add(radial.multiplyScalar(0.22));
      out.push({ curve: new THREE.QuadraticBezierCurve3(start, control, end) });
    }
    return out;
  }, [agents.length]);

  // `version` is read so labels re-render whenever a real event changes state.
  void version;
  const nodes = nodesRef.current;
  const plannedSet = plannedRef.current;
  const center = centerRef.current;
  const tone = center.tone;
  const coreLabel =
    tone === "synthesis"
      ? "writing synthesis"
      : tone === "run"
      ? "coordinating agents"
      : tone === "done"
      ? "run complete"
      : tone === "error"
      ? "run stopped"
      : "standing by";

  return (
    <>
      <ResponsiveCamera position={[0, 3.2, 8.2]} target={[0, 0.02, 0]} threshold={1.25} maxScale={1.6} />
      <BrainStage agents={agents} palette={palette} glowTex={glowTex} reducedMotion={reducedMotion} active={active} centerRef={centerRef} />
      <group position={[0, FLOOR_Y + 0.06, 0]}>
        <ReactorTower palette={palette} stateRef={centerRef} glowTex={glowTex} reducedMotion={reducedMotion} active={active} />
      </group>

      <BrainLinks agents={agents} nodesRef={nodesRef} plannedRef={plannedRef} palette={palette} reducedMotion={reducedMotion} active={active} />
      <BrainPulses agents={agents} links={links} pulsesRef={pulsesRef} palette={palette} />
      <BrainRipples agents={agents} ripplesRef={ripplesRef} />
      {conflicts.map((c) => (
        <ConflictArc key={c.id} conflict={c} agents={agents} palette={palette} />
      ))}

      {agents.map((agent, i) => {
        const node = nodes[i];
        const st = labelStatus(node, plannedSet, agent.id);
        const dim = plannedSet !== null && !plannedSet.has(agent.id) && (!node || node.status === "idle");
        const identity = agentHex(agent, palette);
        const [x, y, z] = agentPosition(i, agents.length);
        const statusColor = st?.tone === "run" ? palette.accent : st?.tone === "done" ? stanceColor(node?.stance, palette) : st?.tone === "warn" ? palette.down : palette.cool;
        return (
          <group key={`${agent.id}-label`}>
            <AgentCrystal
              agent={agent}
              index={i}
              count={agents.length}
              nodesRef={nodesRef}
              plannedRef={plannedRef}
              palette={palette}
              glowTex={glowTex}
              reducedMotion={reducedMotion}
              active={active}
            />
            <Html position={[x, y - 0.36, z]} center zIndexRange={[10, 0]} style={{ pointerEvents: "none" }}>
              <div
                aria-hidden="true"
                className="flex select-none flex-col items-center gap-0.5 whitespace-nowrap text-center"
                style={{ opacity: dim ? 0.38 : 1, transition: "opacity 240ms ease" }}
              >
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium leading-none backdrop-blur-sm",
                    st?.tone === "run"
                      ? "border-[#c6f75a]/70 bg-[#05070f]/92 text-white shadow-[0_6px_22px_rgba(0,0,0,0.6)]"
                      : st?.tone === "done"
                      ? "border-white/25 bg-[#05070f]/90 text-white"
                      : "border-white/12 bg-[#04060f]/80 text-[#c8d3e8]",
                  )}
                >
                  <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: st?.tone === "done" ? statusColor : identity }} />
                  {shortName(agent.name)}
                </span>
                {st && (
                  <span
                    className="rounded px-1 py-[1px] text-[8.5px] font-medium leading-none tracking-[0.04em] backdrop-blur-sm"
                    style={{ color: statusColor, backgroundColor: "rgba(2,4,10,0.68)" }}
                  >
                    {st.text}
                  </span>
                )}
              </div>
            </Html>
          </group>
        );
      })}

      {/* Core label */}
      <Html position={[0, CORE.y - 0.92, 0]} center zIndexRange={[10, 0]} style={{ pointerEvents: "none" }}>
        <div aria-hidden="true" className="flex select-none flex-col items-center gap-0.5 whitespace-nowrap text-center">
          <span className="rounded-full border border-white/15 bg-[#04060f]/82 px-2 py-0.5 text-[10px] font-medium leading-none text-[#e8eefc] backdrop-blur-sm">
            {orchestratorName}
          </span>
          <span
            className="rounded px-1 py-[1px] text-[8.5px] font-medium uppercase leading-none tracking-[0.14em] backdrop-blur-sm"
            style={{ color: toneColor(tone, palette), backgroundColor: "rgba(2,4,10,0.68)" }}
          >
            {coreLabel}
          </span>
        </div>
      </Html>
    </>
  );
}

/* ── Public component ─────────────────────────────────────────────────────── */

const BrainCanvas = forwardRef<BrainHandle, BrainCanvasProps>(function BrainCanvas(
  { agents, orchestratorName = "Central Orchestrator", reducedMotion = false, className = "" },
  ref,
) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const nodesRef = useRef<BrainNode[]>([]);
  const plannedRef = useRef<Set<string> | null>(null);
  const centerRef = useRef<CenterState>({ tone: "idle", synthesisAt: null, flashAt: null });
  const pulsesRef = useRef<PulseEvt[]>([]);
  const ripplesRef = useRef<RippleEvt[]>([]);
  const agentsRef = useRef(agents);
  const reducedRef = useRef(reducedMotion);
  const lastFindingPulse = useRef<Record<string, number>>({});
  const conflictTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const conflictId = useRef(0);
  const [conflicts, setConflicts] = useState<ConflictLink[]>([]);
  const [version, setVersion] = useState(0);
  const [resetSignal, setResetSignal] = useState(0);
  const [inView, setInView] = useState(true);
  const [docVisible, setDocVisible] = useState(true);
  const palette = PALETTE;

  agentsRef.current = agents;
  reducedRef.current = reducedMotion;

  const bump = useCallback(() => setVersion((v) => v + 1), []);

  const syncNodes = useCallback(() => {
    const prev = new Map(nodesRef.current.map((n) => [n.id, n]));
    nodesRef.current = agentsRef.current.map((a) => prev.get(a.id) ?? { id: a.id, status: "idle" as AgentStatus, findings: 0 });
  }, []);

  useEffect(() => {
    syncNodes();
    bump();
  }, [agents, syncNodes, bump]);

  const addPulse = useCallback((from: number, to: number, now: number, dur: number, color: string, delay = 0) => {
    if (reducedRef.current) return;
    pulsesRef.current.push({ from, to, start: now + delay, dur, color });
    if (pulsesRef.current.length > 40) pulsesRef.current.splice(0, pulsesRef.current.length - 40);
  }, []);

  const addRipple = useCallback((anchor: number, now: number, maxR: number, color: string, dur = 700, delay = 0) => {
    if (reducedRef.current) return;
    ripplesRef.current.push({ anchor, start: now + delay, dur, maxR, color });
    if (ripplesRef.current.length > 24) ripplesRef.current.splice(0, ripplesRef.current.length - 24);
  }, []);

  const handleEvent = useCallback(
    (evt: WsEvent) => {
      const p = (evt.payload || {}) as Record<string, any>;
      const now = performance.now();
      const nodes = nodesRef.current;
      const agentsList = agentsRef.current;
      const idxOfId = (agentId?: string) => nodes.findIndex((n) => n.id === agentId);
      const idxOfName = (name?: string) => {
        const target = String(name || "").trim().toLowerCase();
        if (!target) return -1;
        return agentsList.findIndex((a) => (a.name || "").toLowerCase() === target || shortName(a.name || "").toLowerCase() === target);
      };
      const center = centerRef.current;

      switch (evt.event) {
        case "run_started": {
          plannedRef.current = null;
          center.tone = "run";
          center.synthesisAt = null;
          center.flashAt = now;
          addRipple(ORCHESTRATOR, now, 1.05, palette.accent, 760);
          break;
        }
        case "plan_ready": {
          if (Array.isArray(p.agents)) {
            const set = new Set<string>();
            for (const a of p.agents as any[]) {
              const id = typeof a === "string" ? a : a?.id;
              if (id && idxOfId(id) >= 0) set.add(id);
            }
            if (set.size > 0) plannedRef.current = set;
          }
          center.tone = "run";
          break;
        }
        case "data_ingest": {
          center.flashAt = now;
          addRipple(ORCHESTRATOR, now, 1.25, palette.cool, 860);
          break;
        }
        case "agent_started": {
          const i = idxOfId(p.agent_id);
          if (i >= 0) {
            const node = nodes[i];
            node.status = "active";
            node.stance = undefined;
            node.activeAt = now;
            node.flashAt = now;
            addPulse(ORCHESTRATOR, i, now, 660, agentHex(agentsList[i], palette));
            addRipple(i, now, 0.55, palette.accent, 580);
          }
          center.tone = "run";
          break;
        }
        case "agent_finding": {
          const i = idxOfId(p.agent_id);
          if (i >= 0) {
            const node = nodes[i];
            node.findings += 1;
            node.flashAt = now;
            const last = lastFindingPulse.current[String(p.agent_id)] || 0;
            if (now - last > 320) {
              lastFindingPulse.current[String(p.agent_id)] = now;
              const c = p.stance ? stanceColor(String(p.stance), palette) : agentHex(agentsList[i], palette);
              addPulse(ORCHESTRATOR, i, now, 380, c);
              addRipple(i, now, 0.3, c, 400);
            }
          }
          break;
        }
        case "agent_completed": {
          const i = idxOfId(p.agent_id);
          if (i >= 0) {
            const node = nodes[i];
            const wasActive = node.status === "active";
            node.status = "done";
            node.stance = String(p.stance || "neutral");
            node.doneAt = now;
            node.flashAt = now;
            const c = stanceColor(node.stance, palette);
            addRipple(i, now, 0.72, c, 680);
            if (wasActive) addPulse(i, ORCHESTRATOR, now, 560, c, 40);
            else addPulse(ORCHESTRATOR, i, now, 480, agentHex(agentsList[i], palette));
          }
          break;
        }
        case "contradiction": {
          const names: string[] = Array.isArray(p.agents) ? p.agents.map((n: any) => String(n)) : [];
          const idxs = names.map((n) => idxOfName(n)).filter((i) => i >= 0);
          if (idxs.length >= 2) {
            const created: ConflictLink[] = [];
            for (let k = 1; k < idxs.length; k += 1) {
              const a = idxs[0];
              const b = idxs[k];
              if (a === b) continue;
              conflictId.current += 1;
              const link: ConflictLink = { id: conflictId.current, a, b, start: now, dur: 9000 };
              created.push(link);
              addRipple(a, now, 0.55, palette.hot, 760);
              addRipple(b, now, 0.55, palette.hot, 760);
            }
            if (created.length > 0) {
              setConflicts((prev) => [...prev.slice(-3), ...created]);
              const ids = new Set(created.map((c) => c.id));
              const timer = setTimeout(() => {
                setConflicts((prev) => prev.filter((c) => !ids.has(c.id)));
              }, 9000);
              conflictTimers.current.push(timer);
            }
          } else if (idxs.length === 1) {
            addRipple(idxs[0], now, 0.7, palette.hot, 900);
            addPulse(ORCHESTRATOR, idxs[0], now, 560, palette.hot);
          } else {
            addRipple(ORCHESTRATOR, now, 1.3, palette.hot, 900);
          }
          break;
        }
        case "synthesis_started": {
          center.tone = "synthesis";
          center.synthesisAt = now;
          for (let i = 0; i < nodes.length; i += 1) {
            if (nodes[i].status === "done") {
              addPulse(i, ORCHESTRATOR, now, 820, stanceColor(nodes[i].stance, palette), 80 + i * 70);
            }
          }
          break;
        }
        case "orchestrator_synthesis": {
          center.flashAt = now;
          addRipple(ORCHESTRATOR, now, 1.55, palette.up, 980);
          break;
        }
        case "run_completed": {
          center.tone = "done";
          center.flashAt = now;
          addRipple(ORCHESTRATOR, now, 1.85, palette.up, 1180);
          addRipple(ORCHESTRATOR, now, 1.2, palette.accent, 900, 120);
          break;
        }
        case "run_failed": {
          center.tone = "error";
          center.flashAt = now;
          for (let i = 0; i < nodes.length; i += 1) {
            if (nodes[i].status === "active") nodes[i].status = "stopped";
          }
          addRipple(ORCHESTRATOR, now, 1.2, palette.down, 900);
          break;
        }
        default:
          break;
      }
      bump();
    },
    [addPulse, addRipple, bump, palette],
  );

  const reset = useCallback(() => {
    syncNodes();
    plannedRef.current = null;
    pulsesRef.current = [];
    ripplesRef.current = [];
    lastFindingPulse.current = {};
    conflictTimers.current.forEach((t) => clearTimeout(t));
    conflictTimers.current = [];
    setConflicts([]);
    centerRef.current = { tone: "idle", synthesisAt: null, flashAt: null };
    setResetSignal((v) => v + 1);
    bump();
  }, [syncNodes, bump]);

  useImperativeHandle(ref, () => ({ onEvent: handleEvent, reset }), [handleEvent, reset]);

  /* Pause the frame loop when the stage is off screen or the tab is hidden. */
  useEffect(() => {
    const wrap = wrapRef.current;
    let io: IntersectionObserver | null = null;
    if (wrap && typeof IntersectionObserver !== "undefined") {
      io = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          setInView(entry ? entry.isIntersecting : true);
        },
        { threshold: 0.04 },
      );
      io.observe(wrap);
    }
    const onVis = () => setDocVisible(document.visibilityState !== "hidden");
    onVis();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      io?.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      conflictTimers.current.forEach((t) => clearTimeout(t));
      conflictTimers.current = [];
    };
  }, []);

  const active = inView && docVisible;

  return (
    <div
      ref={wrapRef}
      className={cn("relative h-full w-full select-none overflow-hidden", className)}
      onDoubleClick={() => setResetSignal((v) => v + 1)}
      role="img"
      aria-label="3D visualisation of the AI research engine: eight specialist crystals orbit an orchestrator core. Links, packets and colours change only when real backend research events arrive. Drag to orbit, scroll to zoom, double-click to reset the view."
    >
      <VizCanvas
        settings={BRAIN_SETTINGS}
        reducedMotion={reducedMotion}
        active={active}
        resetSignal={resetSignal}
        cameraPosition={[0, 3.2, 8.2]}
        fov={38}
        near={0.1}
        far={120}
        orbit={{
          minDistance: 5,
          maxDistance: 13,
          minPolarAngle: 0.35,
          maxPolarAngle: 1.45,
          target: [0, 0.12, 0],
          rotateSpeed: 0.55,
          zoomSpeed: 0.6,
          enablePan: false,
        }}
      >
        <BrainScene
          agents={agents}
          orchestratorName={orchestratorName}
          palette={palette}
          reducedMotion={reducedMotion}
          nodesRef={nodesRef}
          plannedRef={plannedRef}
          centerRef={centerRef}
          pulsesRef={pulsesRef}
          ripplesRef={ripplesRef}
          conflicts={conflicts}
          version={version}
          active={active}
        />
      </VizCanvas>
    </div>
  );
});

export default BrainCanvas;
