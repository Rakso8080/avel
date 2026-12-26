"use client";

/**
 * Avel — AI Command Center (React Three Fiber).
 *
 * An orbital intelligence citadel rendered on the Orbita engine:
 *  - Chief Intelligence Citadel at the centre: machined dais, six hexagonal
 *    pylons, the ReactorTower core, crown spire, beacon and gyroscopic halos.
 *  - Eleven specialist environments on two rings. Each is a distinct designed
 *    micro-structure (market rotunda, candle lattice, ledger obelisk, yield
 *    armillary, headline fins, chain monoliths, rule engine table, time vault,
 *    shield bastion, allocation armillary, execution gate).
 *  - Spatial relationships: machined conduits from the citadel to every
 *    station; packets, ripples and conflict arcs appear only when a REAL
 *    backend event arrives or a persisted run/task is in that state.
 *
 * There are no timers that fake work. Idle stations are calm and dim.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import { VizCanvas } from "@/components/viz/engine/VizCanvas";
import { CommandDeck } from "@/components/viz/engine/CommandDeck";
import { ReactorTower, type ReactorState } from "@/components/viz/engine/ReactorTower";
import { makeGlowTexture, seededRandom } from "@/components/viz/engine/glow";
import { buildStarGeometry, createStarMaterial, type StarSeed } from "@/components/viz/engine/particles";
import { VIZ_PALETTES } from "@/lib/viz/presets";
import type { VizPalette, VizSettings } from "@/lib/viz/types";
import type { WsEvent } from "@/lib/realtime";
import type { AgentMeta, RunDetail, RunStatus } from "./types";

export interface CommandCenterHandle {
  /** Feed one real backend event to the scene. */
  onEvent: (evt: WsEvent) => void;
  /** Return the camera to the overview framing. */
  resetView: () => void;
}

interface CommandCenterCanvasProps {
  agents: AgentMeta[];
  orchestratorName?: string;
  run: RunDetail | null;
  liveEvents: WsEvent[];
  selectedId: string | null;
  focusId: string | null;
  onSelect: (agentId: string) => void;
  reducedMotion?: boolean;
  className?: string;
}

type Mut<T> = { current: T };
type StationStatus = "idle" | "queued" | "active" | "retrying" | "done" | "error" | "paused";
type StationState = { status: StationStatus; taskTitle?: string; taskKey?: string; stance?: string; headline?: string };
type StationStates = Record<string, StationState>;
type PacketFx = { curve: THREE.Curve<THREE.Vector3>; start: number; dur: number; color: string; reverse: boolean };
type RippleFx = { pos: [number, number, number]; start: number; dur: number; color: string; maxR: number };
type FlashFx = { at: number; color: string };
type FxState = {
  packets: PacketFx[];
  ripples: RippleFx[];
  stations: Record<string, FlashFx>;
  links: Record<string, FlashFx>;
  core: { flashAt: number | null; color: string };
};
type ConflictFx = { id: number; a: string; b: string; color: string };

const PALETTE: VizPalette = VIZ_PALETTES.aurora;
const SCENE_SETTINGS: VizSettings = {
  preset: "cinematic", quality: "balanced", lighting: "cinematic", material: "brushed", palette: "aurora", background: "stage",
  autoRotate: false, motion: 1, speed: 1, particleDensity: 1, showLabels: true,
};

/* Two-ring orbital layout (degrees; 0° = +X, 90° = +Z toward the viewer). */
const LAYOUT: Record<string, { angle: number; radius: number }> = {
  market_analyst: { angle: -108, radius: 3.05 },
  technical_analyst: { angle: -36, radius: 3.05 },
  fundamental_analyst: { angle: 36, radius: 3.05 },
  news_analyst: { angle: 108, radius: 3.05 },
  macro_analyst: { angle: 180, radius: 3.05 },
  crypto_analyst: { angle: -60, radius: 5.85 },
  strategy_analyst: { angle: 0, radius: 5.85 },
  backtesting_agent: { angle: 60, radius: 5.85 },
  risk_analyst: { angle: 120, radius: 5.85 },
  portfolio_agent: { angle: 180, radius: 5.85 },
  execution_agent: { angle: 240, radius: 5.85 },
};
const FALLBACK_ANGLES = [-60, 0, 60, 120, 180, 240];

const CHIEF_HUB = new THREE.Vector3(0, 1.12, 0);

function stationPos(id: string, index: number): [number, number, number] {
  const lay = LAYOUT[id];
  if (lay) {
    const a = (lay.angle * Math.PI) / 180;
    return [Math.cos(a) * lay.radius, 0, Math.sin(a) * lay.radius];
  }
  const a = ((FALLBACK_ANGLES[index % FALLBACK_ANGLES.length] || 0) * Math.PI) / 180;
  return [Math.cos(a) * 5.85, 0, Math.sin(a) * 5.85];
}

function makeCurve(from: THREE.Vector3, to: THREE.Vector3): THREE.QuadraticBezierCurve3 {
  const dist = from.distanceTo(to);
  const mid = from.clone().lerp(to, 0.5);
  mid.y = Math.max(from.y, to.y) + Math.max(0.6, dist * 0.24);
  return new THREE.QuadraticBezierCurve3(from.clone(), mid, to.clone());
}

function stanceColor(stance: string | undefined, palette: VizPalette): string {
  switch ((stance || "").toLowerCase()) {
    case "bullish": return palette.up;
    case "bearish": return palette.down;
    case "cautious": return "#f5b83a";
    case "mixed": return palette.accent2;
    case "neutral": return palette.cool;
    default: return palette.accent;
  }
}

function runTone(status: RunStatus | undefined): string {
  switch (status) {
    case "queued":
    case "running": return "run";
    case "completed": return "done";
    case "failed":
    case "cancelled": return "error";
    case "paused": return "idle";
    default: return "idle";
  }
}

function runStatusLabel(run: RunDetail | null): string {
  if (!run) return "standing by";
  switch (run.status) {
    case "queued": return "dispatched";
    case "running": return run.plan?.revision_round ? "revising plan" : "orchestrating";
    case "paused": return "paused";
    case "completed": return "report saved";
    case "failed": return "run failed";
    case "cancelled": return "cancelled";
    default: return run.status;
  }
}

/* Derive every station's visible state from persisted task rows. */
function deriveStates(run: RunDetail | null, agents: AgentMeta[]): StationStates {
  const out: StationStates = {};
  if (!run) {
    for (const a of agents) out[a.id] = { status: "idle" };
    return out;
  }
  const tasks = run.tasks || [];
  for (const a of agents) {
    const mine = tasks.filter((t) => t.agent_id === a.id).sort((x, y) => x.order_index - y.order_index);
    if (!mine.length) {
      out[a.id] = { status: "idle" };
      continue;
    }
    const running = mine.find((t) => t.status === "running" || t.status === "retrying");
    const queued = mine.find((t) => t.status === "queued");
    const latest = mine[mine.length - 1];
    const done = [...mine].reverse().find((t) => t.status === "completed");
    if (running) {
      out[a.id] = {
        status: running.status === "retrying" ? "retrying" : "active",
        taskTitle: running.title, taskKey: running.task_key,
        stance: running.summary?.stance || undefined, headline: running.summary?.headline || undefined,
      };
    } else if (queued) {
      out[a.id] = { status: "queued", taskTitle: queued.title, taskKey: queued.task_key };
    } else if (latest.status === "failed") {
      out[a.id] = { status: "error", taskTitle: latest.title, taskKey: latest.task_key, headline: latest.error || undefined };
    } else if (done) {
      out[a.id] = {
        status: "done", taskTitle: done.title, taskKey: done.task_key,
        stance: done.summary?.stance || undefined, headline: done.summary?.headline || undefined,
      };
    } else {
      out[a.id] = { status: "idle", taskTitle: latest.title, taskKey: latest.task_key };
    }
  }
  return out;
}

function stateLabel(s: StationState): string {
  switch (s.status) {
    case "active": return "Working";
    case "queued": return "Queued";
    case "retrying": return "Retrying";
    case "done": return (s.stance && s.stance !== "not_applicable" ? s.stance : "Done");
    case "error": return "Error";
    case "paused": return "Paused";
    default: return "Idle";
  }
}

/* ── Material presets ─────────────────────────────────────────────────────── */
const METAL = { metalness: 0.95, roughness: 0.25, clearcoat: 0.45, clearcoatRoughness: 0.2, envMapIntensity: 1.35 } as const;
const DARK = { metalness: 0.9, roughness: 0.36, clearcoat: 0.3, clearcoatRoughness: 0.28, envMapIntensity: 1.05 } as const;
const POLISHED = { metalness: 0.98, roughness: 0.14, clearcoat: 0.7, clearcoatRoughness: 0.1, envMapIntensity: 1.65 } as const;
const GLASS = { metalness: 0.2, roughness: 0.1, clearcoat: 0.95, clearcoatRoughness: 0.06, envMapIntensity: 1.7, transparent: true, opacity: 0.5 } as const;

/* ── Rotation helper (only spins when the real station state is active) ───── */
function Rotor({ enabled, speed = 0.5, axis = "y", children, phase = 0 }: { enabled: boolean; speed?: number; axis?: "x" | "y" | "z"; children: React.ReactNode; phase?: number }) {
  const ref = useRef<THREE.Group>(null);
  const angle = useRef(phase);
  useFrame((_, delta) => {
    if (!enabled || !ref.current) return;
    angle.current += Math.min(delta, 0.05) * speed;
    if (axis === "y") ref.current.rotation.y = angle.current;
    else if (axis === "z") ref.current.rotation.z = angle.current;
    else ref.current.rotation.x = angle.current;
  });
  return <group ref={ref}>{children}</group>;
}

/* ── Specialist micro-environments ────────────────────────────────────────── */
function MarketModel({ accent, spin }: { accent: string; spin: boolean }) {
  const heights = [0.42, 0.62, 0.34, 0.74, 0.5];
  return (
    <group>
      {heights.map((h, i) => {
        const x = -0.32 + i * 0.16;
        return (
          <group key={i} position={[x, 0, -0.16]}>
            <mesh position={[0, 0.2 + h / 2, 0]}><boxGeometry args={[0.07, h, 0.07]} /><meshPhysicalMaterial color={i % 2 ? "#c3cee6" : "#16233e"} {...(i % 2 ? POLISHED : METAL)} /></mesh>
            <mesh position={[0, 0.2 + h + 0.025, 0]}><boxGeometry args={[0.085, 0.03, 0.085]} /><meshBasicMaterial color={accent} toneMapped={false} /></mesh>
          </group>
        );
      })}
      <Rotor enabled={spin} speed={0.55}>
        <mesh position={[0, 0.38, 0.04]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.36, 0.016, 10, 64]} /><meshPhysicalMaterial color="#c8d3e8" {...POLISHED} /></mesh>
        <mesh position={[0, 0.46, 0.04]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.27, 0.008, 8, 56]} /><meshBasicMaterial color={accent} transparent opacity={0.65} toneMapped={false} /></mesh>
        <mesh position={[0, 0.54, 0.04]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.17, 0.014, 8, 48]} /><meshPhysicalMaterial color="#3a4d76" {...METAL} /></mesh>
        <mesh position={[0.34, 0.43, 0.04]}><octahedronGeometry args={[0.04, 0]} /><meshBasicMaterial color={accent} toneMapped={false} /></mesh>
      </Rotor>
      <mesh position={[0, 0.62, 0.04]}><octahedronGeometry args={[0.1, 0]} /><meshPhysicalMaterial color={accent} emissive={accent} emissiveIntensity={0.45} flatShading {...GLASS} opacity={0.85} /></mesh>
    </group>
  );
}

function TechnicalModel({ accent, spin }: { accent: string; spin: boolean }) {
  const candles: [number, number, number, number][] = [
    [-0.28, 0.32, 0.05, 0], [-0.14, 0.48, 0.1, 0], [0, 0.24, 0.07, 1], [0.14, 0.58, 0.11, 0], [0.28, 0.4, 0.06, 1],
  ];
  return (
    <group>
      {candles.map(([x, body, wickExtra, hot], i) => (
        <group key={i} position={[x, 0, 0.05]}>
          <mesh position={[0, 0.22 + body / 2, 0]}><boxGeometry args={[0.075, body, 0.075]} /><meshPhysicalMaterial color={hot ? accent : "#b9c6e0"} emissive={hot ? accent : "#000000"} emissiveIntensity={hot ? 0.4 : 0} {...(hot ? GLASS : METAL)} /></mesh>
          <mesh position={[0, 0.22 + (body + wickExtra) / 2, 0]}><cylinderGeometry args={[0.011, 0.011, body + wickExtra, 6]} /><meshPhysicalMaterial color="#d6dff2" {...POLISHED} /></mesh>
        </group>
      ))}
      <Rotor enabled={spin} speed={0.4}>
        <mesh position={[0, 0.2, -0.2]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.4, 0.01, 6, 48, Math.PI]} /><meshBasicMaterial color={accent} transparent opacity={0.55} toneMapped={false} /></mesh>
      </Rotor>
      <mesh position={[0, 0.92, -0.18]}><boxGeometry args={[0.8, 0.035, 0.035]} /><meshPhysicalMaterial color="#cdd8ee" {...POLISHED} /></mesh>
      <mesh position={[0, 0.94, -0.155]}><boxGeometry args={[0.5, 0.012, 0.012]} /><meshBasicMaterial color={accent} toneMapped={false} /></mesh>
    </group>
  );
}

function FundamentalModel({ accent, spin }: { accent: string; spin: boolean }) {
  const slabs = [0.4, 0.34, 0.28, 0.22];
  return (
    <group>
      {slabs.map((r, i) => (
        <group key={i}>
          <mesh position={[0, 0.24 + i * 0.115, 0]}>
            <cylinderGeometry args={[r, r, 0.085, 8]} />
            <meshPhysicalMaterial color={i % 2 ? "#20304e" : "#b9c5dd"} {...(i % 2 ? DARK : i === 0 ? METAL : GLASS)} />
          </mesh>
          <mesh position={[0, 0.29 + i * 0.115, 0]} rotation={[Math.PI / 2, 0, Math.PI / 8]}>
            <torusGeometry args={[r * 0.92, 0.006, 6, 8]} />
            <meshBasicMaterial color={accent} transparent opacity={0.55} toneMapped={false} />
          </mesh>
        </group>
      ))}
      <mesh position={[0, 0.6, -0.24]}><boxGeometry args={[0.14, 0.78, 0.05]} /><meshPhysicalMaterial color="#d0dbf0" {...METAL} /></mesh>
      <mesh position={[0, 0.78, -0.212]}><boxGeometry args={[0.035, 0.56, 0.014]} /><meshBasicMaterial color={accent} toneMapped={false} /></mesh>
      <Rotor enabled={spin} speed={0.45}>
        <mesh position={[0.29, 0.44, 0.12]}><octahedronGeometry args={[0.06, 0]} /><meshBasicMaterial color={accent} toneMapped={false} /></mesh>
      </Rotor>
    </group>
  );
}

function MacroModel({ accent, spin }: { accent: string; spin: boolean }) {
  return (
    <group>
      <mesh position={[-0.3, 0.42, -0.06]}><boxGeometry args={[0.11, 0.5, 0.11]} /><meshPhysicalMaterial color="#152340" {...METAL} /></mesh>
      <mesh position={[0.3, 0.42, -0.06]}><boxGeometry args={[0.11, 0.5, 0.11]} /><meshPhysicalMaterial color="#152340" {...METAL} /></mesh>
      <mesh position={[-0.3, 0.685, -0.06]}><boxGeometry args={[0.13, 0.03, 0.13]} /><meshBasicMaterial color={accent} toneMapped={false} /></mesh>
      <mesh position={[0.3, 0.685, -0.06]}><boxGeometry args={[0.13, 0.03, 0.13]} /><meshBasicMaterial color={accent} toneMapped={false} /></mesh>
      <mesh position={[0, 0.62, 0.02]}><sphereGeometry args={[0.17, 32, 32]} /><meshPhysicalMaterial color={accent} emissive={accent} emissiveIntensity={0.35} flatShading {...GLASS} opacity={0.78} /></mesh>
      <mesh position={[0, 0.62, 0.02]}><sphereGeometry args={[0.085, 24, 24]} /><meshPhysicalMaterial color="#cfdaf0" {...POLISHED} /></mesh>
      <Rotor enabled={spin} speed={0.5} axis="z">
        <mesh position={[0, 0.62, 0.02]} rotation={[1.1, 0, 0.3]}><torusGeometry args={[0.3, 0.013, 10, 64]} /><meshPhysicalMaterial color="#c8d3e8" {...POLISHED} /></mesh>
      </Rotor>
      <Rotor enabled={spin} speed={-0.36} axis="z">
        <mesh position={[0, 0.62, 0.02]} rotation={[0.45, 0.2, 1.15]}><torusGeometry args={[0.4, 0.009, 8, 64]} /><meshPhysicalMaterial color="#5b719e" {...METAL} /></mesh>
      </Rotor>
      <Rotor enabled={spin} speed={0.25} axis="x">
        <mesh position={[0, 0.62, 0.02]} rotation={[0.2, 0, 0.2]}><torusGeometry args={[0.48, 0.006, 6, 64]} /><meshBasicMaterial color={accent} transparent opacity={0.55} toneMapped={false} /></mesh>
      </Rotor>
    </group>
  );
}

function NewsModel({ accent, spin }: { accent: string; spin: boolean }) {
  const fins = [0, 1, 2, 3];
  return (
    <group>
      <mesh position={[0, 0.66, -0.22]}><cylinderGeometry args={[0.028, 0.05, 0.98, 12]} /><meshPhysicalMaterial color="#c9d4ea" {...POLISHED} /></mesh>
      <mesh position={[0, 1.16, -0.22]}><sphereGeometry args={[0.045, 16, 16]} /><meshBasicMaterial color={accent} toneMapped={false} /></mesh>
      {fins.map((i) => {
        const y = 0.36 + i * 0.18;
        const rot = -0.5 + i * 0.22;
        return (
          <group key={i} position={[0, y, -0.08 + i * 0.035]} rotation={[0.18, rot, 0]}>
            <mesh><boxGeometry args={[0.46 - i * 0.04, 0.15, 0.022]} /><meshPhysicalMaterial color={i === 2 ? accent : "#9fb2d6"} emissive={i === 2 ? accent : "#000000"} emissiveIntensity={i === 2 ? 0.3 : 0} {...GLASS} /></mesh>
            <mesh position={[0.2 - i * 0.02, 0.075, 0]}><boxGeometry args={[0.2, 0.012, 0.014]} /><meshBasicMaterial color={accent} transparent opacity={0.7} toneMapped={false} /></mesh>
          </group>
        );
      })}
      <Rotor enabled={spin} speed={0.9}>
        <mesh position={[0, 0.24, 0.06]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.3, 0.012, 8, 48]} /><meshBasicMaterial color={accent} transparent opacity={0.55} toneMapped={false} /></mesh>
      </Rotor>
    </group>
  );
}

function CryptoModel({ accent, spin }: { accent: string; spin: boolean }) {
  const hexes: [number, number, number][] = [
    [0.27, 0, 0.2], [-0.14, 0.23, 0.34], [-0.14, -0.23, 0.28],
  ];
  return (
    <group>
      <Rotor enabled={spin} speed={0.42}>
        {hexes.map(([x, z, h], i) => (
          <group key={i} position={[x, 0, z + 0.04]}>
            <mesh position={[0, 0.2 + h / 2, 0]}><cylinderGeometry args={[0.13, 0.15, h, 6]} /><meshPhysicalMaterial color={i === 1 ? "#1c3550" : "#12283c"} emissive={accent} emissiveIntensity={0.08 + i * 0.05} {...METAL} /></mesh>
            <mesh position={[0, 0.2 + h + 0.015, 0]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.12, 0.007, 6, 6]} /><meshBasicMaterial color={accent} transparent opacity={0.75} toneMapped={false} /></mesh>
          </group>
        ))}
      </Rotor>
      <mesh position={[0, 0.52, 0.02]}><octahedronGeometry args={[0.14, 0]} /><meshPhysicalMaterial color={accent} emissive={accent} emissiveIntensity={0.55} flatShading {...GLASS} opacity={0.85} /></mesh>
      <mesh position={[0, 0.24, 0.02]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.36, 0.008, 6, 6]} /><meshPhysicalMaterial color="#b9c5dd" {...METAL} /></mesh>
    </group>
  );
}

function StrategyModel({ accent, spin }: { accent: string; spin: boolean }) {
  return (
    <group>
      {[[-0.34, -0.2], [0.34, -0.2], [-0.34, 0.23], [0.34, 0.23]].map(([x, z], i) => (
        <mesh key={i} position={[x, 0.28, z]}><boxGeometry args={[0.035, 0.24, 0.035]} /><meshPhysicalMaterial color="#c7d2e8" {...METAL} /></mesh>
      ))}
      <mesh position={[0, 0.42, 0]}><boxGeometry args={[0.8, 0.045, 0.5]} /><meshPhysicalMaterial color="#0f1c34" {...METAL} /></mesh>
      <mesh position={[0, 0.448, 0.04]} rotation={[-Math.PI / 2, 0, 0]}><planeGeometry args={[0.66, 0.34]} /><meshBasicMaterial color={accent} transparent opacity={0.14} toneMapped={false} depthWrite={false} /></mesh>
      <mesh position={[-0.22, 0.72, -0.18]}><boxGeometry args={[0.05, 0.56, 0.05]} /><meshPhysicalMaterial color="#ccd7ec" {...POLISHED} /></mesh>
      <mesh position={[0.22, 0.72, -0.18]}><boxGeometry args={[0.05, 0.56, 0.05]} /><meshPhysicalMaterial color="#ccd7ec" {...POLISHED} /></mesh>
      <mesh position={[0, 1.0, -0.18]}><boxGeometry args={[0.56, 0.055, 0.07]} /><meshPhysicalMaterial color="#d6dff2" {...POLISHED} /></mesh>
      <mesh position={[0, 0.985, -0.14]}><boxGeometry args={[0.42, 0.014, 0.014]} /><meshBasicMaterial color={accent} toneMapped={false} /></mesh>
      <Rotor enabled={spin} speed={0.8}>
        <mesh position={[0, 0.48, 0.16]}><boxGeometry args={[0.16, 0.07, 0.09]} /><meshPhysicalMaterial color={accent} emissive={accent} emissiveIntensity={0.6} {...GLASS} /></mesh>
      </Rotor>
      <mesh position={[0.16, 0.62, 0.02]}><boxGeometry args={[0.12, 0.06, 0.08]} /><meshPhysicalMaterial color="#b9c5dd" {...METAL} /></mesh>
      <mesh position={[-0.14, 0.54, 0.1]} rotation={[0, 0.4, 0]}><boxGeometry args={[0.1, 0.05, 0.07]} /><meshPhysicalMaterial color={accent} emissive={accent} emissiveIntensity={0.35} {...GLASS} /></mesh>
      <mesh position={[0, 0.47, 0.14]}><boxGeometry args={[0.34, 0.012, 0.16]} /><meshBasicMaterial color="#dfe8fa" transparent opacity={0.22} depthWrite={false} toneMapped={false} /></mesh>
    </group>
  );
}

function BacktestModel({ accent, spin }: { accent: string; spin: boolean }) {
  return (
    <group>
      <mesh position={[0, 0.44, 0]}><cylinderGeometry args={[0.3, 0.32, 0.52, 32]} /><meshPhysicalMaterial color="#13223c" {...METAL} /></mesh>
      {[0.25, 0.4, 0.55].map((y, i) => (
        <mesh key={i} position={[0, y, 0]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.31, 0.014, 8, 48]} /><meshPhysicalMaterial color="#cbd6ec" {...POLISHED} /></mesh>
      ))}
      <mesh position={[0, 0.48, 0.31]}><boxGeometry args={[0.022, 0.22, 0.02]} /><meshBasicMaterial color={accent} toneMapped={false} /></mesh>
      <Rotor enabled={spin} speed={0.55}>
        <mesh position={[0, 0.6, 0]} rotation={[0, 0, 0]}><boxGeometry args={[0.03, 0.2, 0.016]} /><meshBasicMaterial color="#f2f6ff" toneMapped={false} /></mesh>
      </Rotor>
      <Rotor enabled={spin} speed={0.32} axis="z">
        <mesh position={[0, 0.42, -0.04]}><torusGeometry args={[0.44, 0.012, 8, 64, Math.PI * 1.25]} /><meshBasicMaterial color={accent} transparent opacity={0.7} toneMapped={false} /></mesh>
      </Rotor>
      <mesh position={[0, 0.42, -0.04]} rotation={[0, 0, -0.6]}><sphereGeometry args={[0.045, 16, 16]} /><meshBasicMaterial color={accent} toneMapped={false} /></mesh>
      <mesh position={[0.26, 0.75, 0.1]}><cylinderGeometry args={[0.055, 0.055, 0.09, 24]} /><meshPhysicalMaterial color="#d5dff3" {...POLISHED} /></mesh>
    </group>
  );
}

function RiskModel({ accent, spin }: { accent: string; spin: boolean }) {
  return (
    <group>
      <mesh position={[0, 0.62, -0.04]} rotation={[-0.26, 0, 0]}><cylinderGeometry args={[0.35, 0.35, 0.055, 6]} /><meshPhysicalMaterial color={accent} emissive={accent} emissiveIntensity={0.22} flatShading {...GLASS} opacity={0.55} /></mesh>
      <mesh position={[0, 0.62, -0.04]} rotation={[-0.26, Math.PI / 2, 0]}><torusGeometry args={[0.34, 0.022, 6, 6]} /><meshPhysicalMaterial color="#cfdaef" {...POLISHED} /></mesh>
      <mesh position={[0, 0.6, 0.03]} rotation={[-0.26, 0, Math.PI / 6]}><cylinderGeometry args={[0.22, 0.22, 0.045, 6]} /><meshPhysicalMaterial color="#1a2a47" {...METAL} /></mesh>
      <mesh position={[0, 0.66, 0.09]} rotation={[-0.26, 0, Math.PI / 6]}><cylinderGeometry args={[0.13, 0.13, 0.04, 6]} /><meshPhysicalMaterial color={accent} emissive={accent} emissiveIntensity={0.5} {...GLASS} /></mesh>
      {[[-0.22, 0.2], [0, 0.3], [0.22, 0.14]].map(([x, h], i) => (
        <group key={i} position={[x, 0, 0.2]}>
          <mesh position={[0, 0.22 + h / 2, 0]}><boxGeometry args={[0.09, h, 0.07]} /><meshPhysicalMaterial color="#172643" {...METAL} /></mesh>
          <mesh position={[0, 0.22 + h + 0.015, 0]}><boxGeometry args={[0.09, 0.025, 0.07]} /><meshBasicMaterial color={i === 1 ? PALETTE.down : accent} toneMapped={false} /></mesh>
        </group>
      ))}
      <Rotor enabled={spin} speed={0.6}>
        <mesh position={[0, 0.48, 0]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.4, 0.008, 6, 48, Math.PI]} /><meshBasicMaterial color={accent} transparent opacity={0.5} toneMapped={false} /></mesh>
      </Rotor>
    </group>
  );
}

function PortfolioModel({ accent, spin }: { accent: string; spin: boolean }) {
  const beads: [number, number][] = [[0.34, 0], [0, 0.4], [-0.3, 0.58], [0.22, 0.72]];
  return (
    <group>
      <mesh position={[0, 0.24, 0]}><coneGeometry args={[0.2, 0.14, 24]} /><meshPhysicalMaterial color="#14233f" {...METAL} /></mesh>
      <mesh position={[0, 0.56, 0.02]}><sphereGeometry args={[0.15, 28, 28]} /><meshPhysicalMaterial color={accent} emissive={accent} emissiveIntensity={0.4} flatShading {...GLASS} opacity={0.82} /></mesh>
      <mesh position={[0, 0.56, 0.02]}><sphereGeometry args={[0.07, 20, 20]} /><meshPhysicalMaterial color="#d2dcf1" {...POLISHED} /></mesh>
      <Rotor enabled={spin} speed={0.45}>
        <mesh position={[0, 0.56, 0]} rotation={[1.15, 0, 0.3]}><torusGeometry args={[0.36, 0.018, 10, 64]} /><meshPhysicalMaterial color="#cbd6ec" {...POLISHED} /></mesh>
        {beads.map(([a, b], i) => (
          <mesh key={i} position={[Math.cos(a) * 0.36, 0.56 + Math.sin(a) * 0.2, Math.sin(a) * 0.3]}><sphereGeometry args={[0.045, 16, 16]} /><meshBasicMaterial color={i === 1 ? "#f5d06f" : accent} toneMapped={false} /></mesh>
        ))}
      </Rotor>
      <Rotor enabled={spin} speed={-0.3} axis="z">
        <mesh position={[0, 0.56, 0]} rotation={[0.5, 0.9, 0.2]}><torusGeometry args={[0.44, 0.011, 8, 64]} /><meshPhysicalMaterial color="#4a5f8d" {...METAL} /></mesh>
      </Rotor>
      <mesh position={[0, 0.92, -0.12]}><boxGeometry args={[0.3, 0.03, 0.03]} /><meshBasicMaterial color={accent} transparent opacity={0.65} toneMapped={false} /></mesh>
    </group>
  );
}

function ExecutionModel({ accent, spin }: { accent: string; spin: boolean }) {
  return (
    <group>
      {[-0.27, 0.27].map((x, i) => (
        <group key={i} position={[x, 0, 0]}>
          <mesh position={[0, 0.5, 0]}><boxGeometry args={[0.11, 0.66, 0.15]} /><meshPhysicalMaterial color="#13213c" {...METAL} /></mesh>
          <mesh position={[0, 0.5, 0.08]}><boxGeometry args={[0.03, 0.48, 0.012]} /><meshBasicMaterial color={accent} transparent opacity={0.75} toneMapped={false} /></mesh>
          <mesh position={[0, 0.16, 0]}><boxGeometry args={[0.16, 0.06, 0.2]} /><meshPhysicalMaterial color="#cbd6ec" {...POLISHED} /></mesh>
        </group>
      ))}
      <mesh position={[0, 0.9, 0]}><boxGeometry args={[0.74, 0.11, 0.2]} /><meshPhysicalMaterial color="#1e2f50" {...METAL} /></mesh>
      <mesh position={[0, 0.875, 0.105]}><boxGeometry args={[0.54, 0.022, 0.014]} /><meshBasicMaterial color={accent} toneMapped={false} /></mesh>
      <mesh position={[0, 1.01, 0]}><boxGeometry args={[0.3, 0.1, 0.13]} /><meshPhysicalMaterial color="#d6dff2" {...POLISHED} /></mesh>
      <Rotor enabled={spin} speed={0.9}>
        <mesh position={[0, 0.52, 0]}><boxGeometry args={[0.4, 0.05, 0.035]} /><meshPhysicalMaterial color={accent} emissive={accent} emissiveIntensity={0.7} {...GLASS} opacity={0.85} /></mesh>
      </Rotor>
      {[0, 1, 2].map((i) => (
        <mesh key={i} position={[0, 0.3 - i * 0.02, 0.2 + i * 0.06]}><boxGeometry args={[0.34 - i * 0.09, 0.022, 0.05]} /><meshPhysicalMaterial color="#aebbd6" {...POLISHED} /></mesh>
      ))}
    </group>
  );
}

function StationModel({ agentId, accent, spin }: { agentId: string; accent: string; spin: boolean }) {
  switch (agentId) {
    case "market_analyst": return <MarketModel accent={accent} spin={spin} />;
    case "technical_analyst": return <TechnicalModel accent={accent} spin={spin} />;
    case "fundamental_analyst": return <FundamentalModel accent={accent} spin={spin} />;
    case "macro_analyst": return <MacroModel accent={accent} spin={spin} />;
    case "news_analyst": return <NewsModel accent={accent} spin={spin} />;
    case "crypto_analyst": return <CryptoModel accent={accent} spin={spin} />;
    case "strategy_analyst": return <StrategyModel accent={accent} spin={spin} />;
    case "backtesting_agent": return <BacktestModel accent={accent} spin={spin} />;
    case "risk_analyst": return <RiskModel accent={accent} spin={spin} />;
    case "portfolio_agent": return <PortfolioModel accent={accent} spin={spin} />;
    case "execution_agent": return <ExecutionModel accent={accent} spin={spin} />;
    default: return <CryptoModel accent={accent} spin={spin} />;
  }
}

/* ── Station: plinth, beacons, label, hover/selection ─────────────────────── */
function Station({
  agent, position, state, selected, focused, onSelect, fxRef, glowTex, reducedMotion,
}: {
  agent: AgentMeta;
  position: [number, number, number];
  state: StationState;
  selected: boolean;
  focused: boolean;
  onSelect: (id: string) => void;
  fxRef: Mut<FxState>;
  glowTex: THREE.Texture | null;
  reducedMotion: boolean;
}) {
  const accent = agent.accent || "#8ea9ff";
  const [hovered, setHovered] = useState(false);
  const rootRef = useRef<THREE.Group>(null);
  const beaconMat = useRef<THREE.MeshBasicMaterial>(null);
  const glowMat = useRef<THREE.SpriteMaterial>(null);
  const trimMat = useRef<THREE.MeshBasicMaterial>(null);
  const stripMat = useRef<THREE.MeshBasicMaterial>(null);
  const haloMat = useRef<THREE.MeshBasicMaterial>(null);
  const col = useRef(new THREE.Color(accent));
  const scratch = useMemo(() => new THREE.Color(), []);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const now = performance.now();
    const st = state.status;
    let beacon = 0.36;
    let trim = 0.2;
    let targetHex: string = accent;
    let spin = false;
    if (st === "queued") { beacon = 0.55; trim = 0.34; }
    else if (st === "active") { beacon = 1.0; trim = 0.95; spin = true; targetHex = accent; }
    else if (st === "retrying") { beacon = 0.95; trim = 0.8; spin = true; targetHex = "#f5b83a"; }
    else if (st === "done") { beacon = 0.82; trim = 0.6; targetHex = stanceColor(state.stance, PALETTE); }
    else if (st === "error") { beacon = 1.0; trim = 0.9; targetHex = PALETTE.down; }
    else if (st === "paused") { beacon = 0.4; trim = 0.25; targetHex = "#f5b83a"; }
    const fx = fxRef.current.stations[agent.id];
    let flash = 0;
    if (fx) {
      flash = Math.max(0, 1 - (now - fx.at) / 950);
      if (flash > 0) targetHex = fx.color;
    }
    scratch.set(targetHex);
    col.current.lerp(scratch, 1 - Math.exp(-dt * 5));
    const pulse = 0.76 + 0.24 * Math.sin(now * (st === "retrying" ? 0.012 : 0.0045) + position[0]);
    const energy = Math.min(1.25, (spin ? 0.82 + 0.18 * pulse : beacon * pulse) + flash * 0.7);
    if (beaconMat.current) {
      beaconMat.current.color.copy(col.current);
      beaconMat.current.opacity = Math.min(1, 0.35 + energy * 0.75);
    }
    if (glowMat.current) {
      glowMat.current.color.copy(col.current);
      glowMat.current.opacity = Math.min(0.95, 0.12 + energy * 0.42 + flash * 0.35);
    }
    if (trimMat.current) {
      trimMat.current.color.copy(col.current);
      trimMat.current.opacity = Math.min(1, trim + 0.25 * pulse + flash * 0.45);
    }
    if (stripMat.current) {
      stripMat.current.color.copy(col.current);
      stripMat.current.opacity = Math.min(1, 0.3 + energy * 0.55);
    }
    if (haloMat.current) {
      haloMat.current.color.copy(col.current);
      haloMat.current.opacity = selected ? 0.9 : focused ? 0.7 : hovered ? 0.55 : 0.0;
    }
    if (rootRef.current) {
      const want = selected ? 1.045 : hovered ? 1.025 : 1 + (st === "active" ? 0.012 * Math.sin(now * 0.005) : 0);
      const k = 1 - Math.exp(-dt * 8);
      const s = THREE.MathUtils.lerp(rootRef.current.scale.x, want, k);
      rootRef.current.scale.setScalar(s);
    }
  });

  const statusHex = state.status === "error" ? PALETTE.down : state.status === "retrying" || state.status === "paused" ? "#f5b83a" : state.status === "done" ? stanceColor(state.stance, PALETTE) : state.status === "active" ? accent : state.status === "queued" ? accent : "rgba(200,214,240,0.55)";
  const [labelOpen, setLabelOpen] = useState(false);

  return (
    <group position={position}>
      <group
        ref={rootRef}
        onPointerOver={(e) => { e.stopPropagation(); setHovered(true); setLabelOpen(true); document.body.style.cursor = "pointer"; }}
        onPointerOut={() => { setHovered(false); setLabelOpen(false); document.body.style.cursor = ""; }}
        onClick={(e) => { e.stopPropagation(); onSelect(agent.id); }}
      >
        {/* Octagonal plinth */}
        <mesh position={[0, 0.075, 0]}><cylinderGeometry args={[0.6, 0.67, 0.15, 8]} /><meshPhysicalMaterial color="#0a1222" {...METAL} /></mesh>
        <mesh position={[0, 0.155, 0]}><cylinderGeometry args={[0.5, 0.55, 0.04, 32]} /><meshPhysicalMaterial color="#13213a" {...POLISHED} /></mesh>
        <mesh position={[0, 0.176, 0]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.52, 0.011, 8, 64]} /><meshBasicMaterial ref={trimMat} color={accent} transparent opacity={0.3} depthWrite={false} toneMapped={false} blending={THREE.AdditiveBlending} /></mesh>
        {[0, 1, 2, 3, 4, 5].map((i) => {
          const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
          return (
            <mesh key={i} position={[Math.cos(a) * 0.61, 0.08, Math.sin(a) * 0.61]} rotation={[0, -a, 0]}>
              <boxGeometry args={[0.08, 0.06, 0.14]} /><meshPhysicalMaterial color="#b9c5dd" {...POLISHED} />
            </mesh>
          );
        })}
        {/* Selection halo on the deck */}
        <mesh position={[0, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.78, 0.885, 72]} />
          <meshBasicMaterial ref={haloMat} color={accent} transparent opacity={0} depthWrite={false} toneMapped={false} blending={THREE.AdditiveBlending} side={THREE.DoubleSide} />
        </mesh>
        {/* Status column strip */}
        <mesh position={[0, 0.72, -0.46]}><boxGeometry args={[0.03, 0.74, 0.03]} /><meshBasicMaterial ref={stripMat} color={accent} transparent opacity={0.35} depthWrite={false} toneMapped={false} /></mesh>
        {/* Beacon mast + beacon */}
        <mesh position={[0, 1.22, 0]}><cylinderGeometry args={[0.016, 0.032, 0.36, 10]} /><meshPhysicalMaterial color="#c9d4ea" {...POLISHED} /></mesh>
        <mesh position={[0, 1.44, 0]}><octahedronGeometry args={[0.088, 0]} /><meshBasicMaterial ref={beaconMat} color={accent} transparent opacity={0.85} toneMapped={false} /></mesh>
        {glowTex && (
          <sprite position={[0, 1.44, 0]} scale={[0.85, 0.85, 1]} renderOrder={4}>
            <spriteMaterial ref={glowMat} map={glowTex} color={accent} transparent opacity={0.2} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </sprite>
        )}
        <group position={[0, 0.175, 0]}>
          <StationModel agentId={agent.id} accent={accent} spin={!reducedMotion && (state.status === "active" || state.status === "retrying")} />
        </group>
      </group>

      <Html position={[0, 1.76, 0]} center zIndexRange={[16, 0]} style={{ pointerEvents: "none" }}>
        <button
          type="button"
          aria-label={`Inspect ${agent.name}. Status: ${stateLabel(state)}${state.taskTitle ? `. Task: ${state.taskTitle}` : ""}`}
          onClick={(e) => { e.stopPropagation(); onSelect(agent.id); }}
          style={{ pointerEvents: "auto", borderColor: selected || focused ? accent : "rgba(255,255,255,0.14)" }}
          className="flex min-w-[92px] max-w-[168px] select-none flex-col items-center gap-[2px] rounded-lg border bg-[#04060f]/85 px-2 py-1 text-center backdrop-blur-md transition-colors hover:bg-[#080d1c]/95"
        >
          <span className="flex items-center gap-1.5 whitespace-nowrap text-[10px] font-semibold leading-none tracking-[0.02em] text-[#eef3ff]">
            <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: statusHex, boxShadow: `0 0 8px ${statusHex}` }} />
            {(agent.short_name || agent.name).replace("Intelligence", "").replace("Analysis", "").trim() || agent.name}
          </span>
          <span className="whitespace-nowrap text-[8.5px] font-medium uppercase leading-none tracking-[0.14em]" style={{ color: statusHex }}>
            {stateLabel(state)}
          </span>
          {state.taskTitle && (labelOpen || selected || focused || state.status === "active") && (
            <span className="mt-[2px] line-clamp-1 max-w-[150px] text-[8.5px] leading-tight text-[#97a5c4]">{state.taskTitle}</span>
          )}
        </button>
      </Html>
    </group>
  );
}

/* ── Machined conduit from the Citadel dais to a station ──────────────────── */
function ConduitMesh({ agentId, position, state, accent, fxRef }: { agentId: string; position: [number, number, number]; state: StationState; accent: string; fxRef: Mut<FxState> }) {
  const geo = useMemo(() => {
    const r = Math.hypot(position[0], position[2]) || 1;
    const ux = position[0] / r;
    const uz = position[2] / r;
    const from = new THREE.Vector3(ux * 2.16, 0.2, uz * 2.16);
    const to = new THREE.Vector3(position[0] - ux * 0.62, 0.19, position[2] - uz * 0.62);
    const dist = from.distanceTo(to);
    const mid = from.clone().lerp(to, 0.5);
    mid.y = 0.24 + Math.min(0.55, dist * 0.045);
    return new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(from, mid, to), 34, 0.032, 8, false);
  }, [position]);
  useEffect(() => () => geo.dispose(), [geo]);
  const flowRef = useRef<THREE.MeshBasicMaterial>(null);
  const colorRef = useRef(new THREE.Color(accent));
  const scratch = useMemo(() => new THREE.Color(), []);
  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const now = performance.now();
    let target = accent;
    let op = 0.07;
    if (state.status === "active" || state.status === "retrying") {
      target = state.status === "retrying" ? "#f5b83a" : accent;
      op = 0.42 + 0.16 * Math.sin(now * 0.006);
    } else if (state.status === "queued") {
      op = 0.13;
    } else if (state.status === "done") {
      target = stanceColor(state.stance, PALETTE);
      op = 0.22;
    } else if (state.status === "error") {
      target = PALETTE.down;
      op = 0.5;
    }
    const fx = fxRef.current.links[agentId];
    if (fx) {
      const f = Math.max(0, 1 - (now - fx.at) / 1400);
      if (f > 0) { target = fx.color; op = Math.max(op, f * 0.9); }
    }
    scratch.set(target);
    colorRef.current.lerp(scratch, 1 - Math.exp(-dt * 6));
    if (flowRef.current) {
      flowRef.current.color.copy(colorRef.current);
      flowRef.current.opacity = THREE.MathUtils.lerp(flowRef.current.opacity, op, 1 - Math.exp(-dt * 7));
    }
  });
  return (
    <group>
      <mesh geometry={geo}><meshPhysicalMaterial color="#1c2a47" metalness={0.95} roughness={0.3} clearcoat={0.4} envMapIntensity={1.15} /></mesh>
      <mesh geometry={geo} scale={[1, 1.0, 1.18]}>
        <meshBasicMaterial ref={flowRef} color={accent} transparent opacity={0.07} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>
    </group>
  );
}

/* ── Citadel: dais + pylons + ReactorTower + crown + halos ────────────────── */
function Citadel({
  coreRef, runStatus, reducedMotion, glowTex, runActive,
}: {
  coreRef: Mut<ReactorState>;
  runStatus: RunStatus | undefined;
  reducedMotion: boolean;
  glowTex: THREE.Texture | null;
  runActive: boolean;
}) {
  const stripMat = useMemo(() => new THREE.MeshBasicMaterial({ color: PALETTE.cool, transparent: true, opacity: 0.4, toneMapped: false, depthWrite: false, blending: THREE.AdditiveBlending }), []);
  const crownMat = useMemo(() => new THREE.MeshBasicMaterial({ color: PALETTE.cool, transparent: true, opacity: 0.8, toneMapped: false }), []);
  const haloA = useRef<THREE.Mesh>(null);
  const haloB = useRef<THREE.Mesh>(null);
  const haloMat = useMemo(() => new THREE.MeshBasicMaterial({ color: PALETTE.cool, transparent: true, opacity: 0.22, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending }), []);
  const haloMat2 = useMemo(() => new THREE.MeshBasicMaterial({ color: PALETTE.accent, transparent: true, opacity: 0.14, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending }), []);
  useEffect(() => () => { stripMat.dispose(); crownMat.dispose(); haloMat.dispose(); haloMat2.dispose(); }, [stripMat, crownMat, haloMat, haloMat2]);
  const col = useRef(new THREE.Color(PALETTE.cool));
  const scratch = useMemo(() => new THREE.Color(), []);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const now = performance.now();
    let target = PALETTE.cool;
    if (runStatus === "queued" || runStatus === "running") target = PALETTE.accent;
    else if (runStatus === "completed") target = PALETTE.up;
    else if (runStatus === "failed" || runStatus === "cancelled") target = PALETTE.down;
    else if (runStatus === "paused") target = "#f5b83a";
    const fx = coreRef.current.flashAt;
    let flash = 0;
    if (fx !== null) { flash = Math.max(0, 1 - (now - fx) / 950); if (flash > 0) target = (coreRef.current as any).lastColor || target; }
    scratch.set(target);
    col.current.lerp(scratch, 1 - Math.exp(-dt * 4));
    const pulse = 0.78 + 0.22 * Math.sin(now * 0.0035);
    stripMat.color.copy(col.current);
    stripMat.opacity = Math.min(1, (runStatus === undefined ? 0.26 : 0.68) * pulse + flash * 0.35);
    crownMat.color.copy(col.current);
    crownMat.opacity = Math.min(1, (runStatus === "completed" ? 0.95 : runActive ? 0.85 * pulse : 0.6) + flash * 0.3);
    if (!reducedMotion) {
      const speed = runActive ? 0.42 : runStatus === "completed" ? 0.16 : 0.07;
      if (haloA.current) { haloA.current.rotation.z += dt * speed * 0.7; haloA.current.rotation.y += dt * speed * 0.35; }
      if (haloB.current) { haloB.current.rotation.z -= dt * speed * 0.5; haloB.current.rotation.y -= dt * speed * 0.22; }
    }
  });

  return (
    <group>
      {/* Dais tiers */}
      <mesh position={[0, 0.065, 0]}><cylinderGeometry args={[2.04, 2.2, 0.13, 64]} /><meshPhysicalMaterial color="#0a1121" {...METAL} /></mesh>
      <mesh position={[0, 0.2, 0]}><cylinderGeometry args={[1.7, 1.86, 0.14, 64]} /><meshPhysicalMaterial color="#11203a" {...METAL} /></mesh>
      <mesh position={[0, 0.325, 0]}><cylinderGeometry args={[1.46, 1.56, 0.11, 64]} /><meshPhysicalMaterial color="#162744" {...DARK} /></mesh>
      <mesh position={[0, 0.135, 0]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[1.98, 0.014, 8, 120]} /><meshPhysicalMaterial color="#cbd6ec" {...POLISHED} /></mesh>
      <mesh position={[0, 0.28, 0]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[1.62, 0.009, 8, 96]} /><meshBasicMaterial color={PALETTE.cool} transparent opacity={0.42} toneMapped={false} /></mesh>
      {/* Radial buttress fins on the dais edge */}
      {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((i) => {
        const a = (i / 12) * Math.PI * 2 + Math.PI / 12;
        return (
          <mesh key={i} position={[Math.cos(a) * 2.03, 0.065, Math.sin(a) * 2.03]} rotation={[0, -a, 0]}>
            <boxGeometry args={[0.24, 0.07, 0.12]} /><meshPhysicalMaterial color="#c3cfe6" {...POLISHED} />
          </mesh>
        );
      })}
      {/* Six hexagonal pylons */}
      {[0, 1, 2, 3, 4, 5].map((i) => {
        const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
        return (
          <group key={i} position={[Math.cos(a) * 1.86, 0.04, Math.sin(a) * 1.86]} rotation={[0, -a, 0]}>
            <mesh position={[0, 0.9, 0]}><cylinderGeometry args={[0.1, 0.19, 1.78, 6]} /><meshPhysicalMaterial color="#1a2a48" {...METAL} /></mesh>
            <mesh position={[0, 1.84, 0]}><cylinderGeometry args={[0.15, 0.12, 0.1, 6]} /><meshPhysicalMaterial color="#cbd6ec" {...POLISHED} /></mesh>
            <mesh position={[-0.125, 0.95, 0]}><boxGeometry args={[0.022, 1.2, 0.045]} /><primitive object={stripMat} attach="material" /></mesh>
            <mesh position={[0, 1.93, 0]}><octahedronGeometry args={[0.065, 0]} /><primitive object={stripMat} attach="material" /></mesh>
            <mesh position={[0, 0.05, 0]}><boxGeometry args={[0.34, 0.1, 0.34]} /><meshPhysicalMaterial color="#0d1830" {...DARK} /></mesh>
          </group>
        );
      })}

      {/* Reactor core (Brain / AI scenes engine component) */}
      <group position={[0, 0.38, 0]}>
        <ReactorTower palette={PALETTE} scale={0.98} stateRef={coreRef} reducedMotion={reducedMotion} active glowTex={glowTex} />
      </group>

      {/* Crown ring, spire and beacon (the tall transmitter of the citadel) */}
      <mesh position={[0, 2.42, 0]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.5, 0.03, 12, 72]} /><meshPhysicalMaterial color="#d3ddf2" {...POLISHED} /></mesh>
      <mesh position={[0, 2.49, 0]} rotation={[Math.PI / 2, 0, 0]}><torusGeometry args={[0.36, 0.012, 8, 60]} /><primitive object={crownMat} attach="material" /></mesh>
      {[0, 1, 2, 3].map((i) => {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        return (
          <mesh key={i} position={[Math.cos(a) * 0.5, 2.3, Math.sin(a) * 0.5]} rotation={[0, -a, 0.5]}>
            <boxGeometry args={[0.05, 0.34, 0.02]} /><meshPhysicalMaterial color="#cbd6ec" {...POLISHED} />
          </mesh>
        );
      })}
      <mesh position={[0, 3.05, 0]}><coneGeometry args={[0.15, 0.95, 6]} /><meshPhysicalMaterial color="#1a2a48" {...METAL} /></mesh>
      <mesh position={[0, 2.62, 0]}><cylinderGeometry args={[0.1, 0.15, 0.14, 6]} /><meshPhysicalMaterial color="#cbd6ec" {...POLISHED} /></mesh>
      <mesh position={[0, 3.56, 0]}><sphereGeometry args={[0.062, 20, 20]} /><primitive object={crownMat} attach="material" /></mesh>
      {glowTex && (
        <sprite position={[0, 3.56, 0]} scale={[1.2, 1.2, 1]} renderOrder={5}>
          <spriteMaterial map={glowTex} color={PALETTE.accent} transparent opacity={runActive ? 0.32 : 0.14} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
        </sprite>
      )}

      {/* Slow gyroscopic halos around the citadel */}
      <mesh ref={haloA} position={[0, 1.7, 0]} rotation={[1.15, 0.2, 0.3]}>
        <torusGeometry args={[2.38, 0.008, 8, 140]} /><primitive object={haloMat} attach="material" />
      </mesh>
      <mesh ref={haloB} position={[0, 1.95, 0]} rotation={[0.55, 0.7, 1.0]}>
        <torusGeometry args={[2.98, 0.006, 8, 150]} /><primitive object={haloMat2} attach="material" />
      </mesh>

    </group>
  );
}

/* Projects the citadel spire into screen space so the Chief label stays anchored. */
function ChiefLabelAnchor({ targetRef }: { targetRef: React.RefObject<HTMLDivElement | null> }) {
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    const el = targetRef.current;
    if (!el) return;
    v.set(0, 3.18, 0).project(camera);
    if (v.z > 1 || v.z < -1) { el.style.opacity = "0"; return; }
    const x = (v.x * 0.5 + 0.5) * size.width;
    const y = (-v.y * 0.5 + 0.5) * size.height;
    el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    el.style.opacity = "1";
  });
  return null;
}

/* ── FX renderers: packets, ripples, conflict arcs ────────────────────────── */
function PacketField({ fxRef }: { fxRef: Mut<FxState> }) {
  const COUNT = 26;
  const meshes = useRef<(THREE.Mesh | null)[]>([]);
  const mats = useRef<(THREE.MeshBasicMaterial | null)[]>([]);
  const scratch = useMemo(() => new THREE.Color(), []);
  useFrame((_, delta) => {
    const now = performance.now();
    const list = fxRef.current.packets;
    for (let i = 0; i < COUNT; i += 1) {
      const mesh = meshes.current[i];
      const mat = mats.current[i];
      if (!mesh || !mat) continue;
      const p = list[i];
      if (!p) { mesh.visible = false; continue; }
      const t = (now - p.start) / p.dur;
      if (t < 0 || t > 1.15) { mesh.visible = false; continue; }
      const u = Math.min(1, Math.max(0, t));
      const pos = p.curve.getPoint(p.reverse ? 1 - u : u);
      mesh.position.copy(pos);
      mesh.visible = true;
      mesh.rotation.y += Math.min(delta, 0.05) * 5.5;
      mesh.rotation.x += Math.min(delta, 0.05) * 3.0;
      const env = Math.sin(Math.PI * u);
      mesh.scale.setScalar(0.75 + env * 0.7);
      scratch.set(p.color);
      mat.color.copy(scratch);
      mat.opacity = Math.min(1, 0.45 + env * 0.65);
    }
  });
  return (
    <group>
      {Array.from({ length: COUNT }).map((_, i) => (
        <mesh key={i} ref={(m) => { meshes.current[i] = m; }} visible={false} frustumCulled={false} renderOrder={6}>
          <octahedronGeometry args={[0.062, 0]} />
          <meshBasicMaterial ref={(m) => { mats.current[i] = m; }} color="#ffffff" transparent opacity={0.95} toneMapped={false} depthWrite={false} blending={THREE.AdditiveBlending} />
        </mesh>
      ))}
    </group>
  );
}

function RippleField({ fxRef }: { fxRef: Mut<FxState> }) {
  const COUNT = 12;
  const meshes = useRef<(THREE.Mesh | null)[]>([]);
  const mats = useRef<(THREE.MeshBasicMaterial | null)[]>([]);
  const scratch = useMemo(() => new THREE.Color(), []);
  useFrame(() => {
    const now = performance.now();
    const list = fxRef.current.ripples;
    for (let i = 0; i < COUNT; i += 1) {
      const mesh = meshes.current[i];
      const mat = mats.current[i];
      if (!mesh || !mat) continue;
      const r = list[i];
      if (!r) { mesh.visible = false; continue; }
      const t = (now - r.start) / r.dur;
      if (t < 0 || t > 1) { mesh.visible = false; continue; }
      mesh.visible = true;
      mesh.position.set(r.pos[0], r.pos[1] + 0.02, r.pos[2]);
      const s = 0.25 + (r.maxR - 0.25) * (1 - Math.pow(1 - t, 2));
      mesh.scale.set(s, s, 1);
      scratch.set(r.color);
      mat.color.copy(scratch);
      mat.opacity = Math.max(0, (1 - t) * 0.85);
    }
  });
  return (
    <group>
      {Array.from({ length: COUNT }).map((_, i) => (
        <mesh key={i} ref={(m) => { meshes.current[i] = m; }} visible={false} rotation={[-Math.PI / 2, 0, 0]} renderOrder={3}>
          <ringGeometry args={[0.9, 1.0, 72]} />
          <meshBasicMaterial ref={(m) => { mats.current[i] = m; }} color="#ffffff" transparent opacity={0} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} blending={THREE.AdditiveBlending} />
        </mesh>
      ))}
    </group>
  );
}

function ConflictArcs({ conflicts, hubs }: { conflicts: ConflictFx[]; hubs: Record<string, THREE.Vector3> }) {
  return (
    <group>
      {conflicts.map((c) => {
        const a = hubs[c.a];
        const b = hubs[c.b];
        if (!a || !b) return null;
        return <ConflictArc key={c.id} from={a} to={b} color={c.color} />;
      })}
    </group>
  );
}

function ConflictArc({ from, to, color }: { from: THREE.Vector3; to: THREE.Vector3; color: string }) {
  const geo = useMemo(() => {
    const start = from.clone(); start.y += 0.35;
    const end = to.clone(); end.y += 0.35;
    const dist = start.distanceTo(end);
    const mid = start.clone().lerp(end, 0.5);
    mid.y += 1.0 + dist * 0.28;
    return new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(start, mid, end), 54, 0.02, 6, false);
  }, [from, to]);
  useEffect(() => () => geo.dispose(), [geo]);
  const mat = useRef<THREE.MeshBasicMaterial>(null);
  useFrame(() => {
    if (mat.current) mat.current.opacity = 0.42 + 0.34 * Math.sin(performance.now() * 0.008);
  });
  return (
    <mesh geometry={geo} renderOrder={5}>
      <meshBasicMaterial ref={mat} color={color} transparent opacity={0.6} depthWrite={false} toneMapped={false} blending={THREE.AdditiveBlending} />
    </mesh>
  );
}

/* ── Camera director ──────────────────────────────────────────────────────── */
function CameraRig({ focusId, resetSignal, hubFor }: { focusId: string | null; resetSignal: number; hubFor: (id: string) => THREE.Vector3 | null }) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const controls = useThree((s) => s.controls) as any;
  const size = useThree((s) => s.size);
  const anim = useRef<{ pos: THREE.Vector3; tgt: THREE.Vector3; active: boolean; until: number }>({ pos: new THREE.Vector3(), tgt: new THREE.Vector3(), active: false, until: 0 });
  const first = useRef(true);

  useEffect(() => {
    const aspect = size.width / Math.max(1, size.height);
    const fit = aspect < 0.95 ? Math.min(2.1, 1.32 / aspect) : aspect < 1.35 ? 1.18 : 1;
    let pos: [number, number, number] = [0, 6.2 * fit, 12.5 * fit];
    let tgt: [number, number, number] = [0, 0.72, 0];
    if (focusId === "orchestrator") {
      pos = [0, 3.7, 6.4 * fit];
      tgt = [0, 1.6, 0];
    } else if (focusId) {
      const h = hubFor(focusId);
      if (h) {
        const r = Math.hypot(h.x, h.z) || 1;
        const ox = h.x / r;
        const oz = h.z / r;
        const back = 3.7 * fit;
        pos = [h.x + ox * back, 2.55 + 0.25 * fit, h.z + oz * back];
        tgt = [h.x, 0.62, h.z];
      }
    }
    anim.current = { pos: new THREE.Vector3(...pos), tgt: new THREE.Vector3(...tgt), active: true, until: performance.now() + (first.current ? 10 : 3200) };
    if (first.current) {
      camera.position.set(pos[0], pos[1], pos[2]);
      if (controls) {
        controls.target.set(tgt[0], tgt[1], tgt[2]);
        controls.update();
      } else {
        camera.lookAt(tgt[0], tgt[1], tgt[2]);
      }
      anim.current.active = false;
      first.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId, resetSignal, size.width, size.height, camera, controls]);

  useEffect(() => {
    if (!controls) return;
    const cancel = () => { anim.current.active = false; };
    controls.addEventListener("start", cancel);
    return () => controls.removeEventListener("start", cancel);
  }, [controls]);

  useFrame((_, delta) => {
    if (!anim.current.active || !controls) return;
    const dt = Math.min(delta, 0.05);
    const k = 1 - Math.exp(-dt * 3.8);
    camera.position.lerp(anim.current.pos, k);
    controls.target.lerp(anim.current.tgt, k);
    controls.update();
    /* Settle on distance so slow GPUs still reach the exact framing. */
    const settled = camera.position.distanceTo(anim.current.pos) < 0.04 && controls.target.distanceTo(anim.current.tgt) < 0.04;
    if (settled || performance.now() > anim.current.until) anim.current.active = false;
  });
  return null;
}

/* ── Scene assembly ───────────────────────────────────────────────────────── */
function Backdrop({ coreRef, agents, positions, states, selectedId, focusId, onSelect, fxRef, conflicts, hubs, reducedMotion, glowTex, run, runKey }: {
  coreRef: Mut<ReactorState>;
  agents: AgentMeta[];
  positions: Record<string, [number, number, number]>;
  states: StationStates;
  selectedId: string | null;
  focusId: string | null;
  onSelect: (id: string) => void;
  fxRef: Mut<FxState>;
  conflicts: ConflictFx[];
  hubs: Record<string, THREE.Vector3>;
  reducedMotion: boolean;
  glowTex: THREE.Texture | null;
  run: RunDetail | null;
  runKey: string | null;
}) {
  const time = useMemo(() => ({ value: 0 }), []);
  const runActive = Boolean(run && (run.status === "running" || run.status === "queued"));
  const runStatus = run?.status;

  const stars = useMemo(() => {
    const rand = seededRandom(49217);
    const tints = ["#dfeaff", "#b9d2ff", "#ffffff", "#ffe8c9"];
    const arr: StarSeed[] = [];
    for (let i = 0; i < 900; i += 1) {
      const u = rand() * 2 - 1;
      const theta = rand() * Math.PI * 2;
      const r = 20 + rand() * 26;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      arr.push({
        p: [Math.cos(theta) * s * r, u * r * 0.72 + 3, Math.sin(theta) * s * r - 5],
        color: rand() > 0.7 ? tints[Math.floor(rand() * tints.length)] : PALETTE.cool,
        size: 1.0 + Math.pow(rand(), 3) * 2.8,
        phase: rand() * Math.PI * 2,
      });
    }
    return buildStarGeometry(arr);
  }, []);
  const starMat = useMemo(() => createStarMaterial(time, 1.6, 0.55), [time]);
  useEffect(() => () => { stars.dispose(); starMat.dispose(); }, [stars, starMat]);

  useFrame((_, delta) => {
    time.value += Math.min(delta, 0.05);
  });

  return (
    <>
      <fogExp2 attach="fog" args={["#03040c", 0.013]} />
      <points geometry={stars} material={starMat} frustumCulled={false} renderOrder={-3} />

      {/* Deep obsidian mirror under the deck */}
      <mesh position={[0, -0.1, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={-1}>
        <circleGeometry args={[10.8, 96]} />
        <meshPhysicalMaterial color="#02040a" metalness={0.94} roughness={0.16} clearcoat={1} clearcoatRoughness={0.06} envMapIntensity={1.9} />
      </mesh>

      <CommandDeck radius={9.35} y={0} palette={PALETTE} rings={[2.28, 4.45, 7.3]} tickRadius={9.05} tickCount={104} tickOpacity={0.26} innerRadius={2.28} />
      {/* Ring lanes for the two orbital tiers */}
      {[3.05, 5.85].map((r) => (
        <mesh key={r} position={[0, 0.016, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[r - 0.012, r + 0.012, 180]} />
          <meshBasicMaterial color={PALETTE.cool} transparent opacity={0.24} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} />
        </mesh>
      ))}
      {/* Floor spokes between the ring lanes */}
      {agents.map((a) => {
        const p = positions[a.id];
        if (!p) return null;
        const angle = Math.atan2(p[2], p[0]);
        return (
          <mesh key={a.id} position={[Math.cos(angle) * 4.45, 0.016, Math.sin(angle) * 4.45]} rotation={[0, -angle, 0]}>
            <boxGeometry args={[2.55, 0.01, 0.03]} />
            <meshBasicMaterial color={PALETTE.cool} transparent opacity={0.16} depthWrite={false} toneMapped={false} />
          </mesh>
        );
      })}

      <Citadel coreRef={coreRef} runStatus={runStatus} reducedMotion={reducedMotion} glowTex={glowTex} runActive={runActive} />

      {/* Conduits + stations */}
      {agents.map((a) => {
        const p = positions[a.id];
        if (!p) return null;
        const st = states[a.id] || { status: "idle" as StationStatus };
        return (
          <group key={a.id}>
            <ConduitMesh agentId={a.id} position={p} state={st} accent={a.accent || "#8ea9ff"} fxRef={fxRef} />
            <Station
              agent={a}
              position={p}
              state={st}
              selected={selectedId === a.id}
              focused={focusId === a.id}
              onSelect={onSelect}
              fxRef={fxRef}
              glowTex={glowTex}
              reducedMotion={reducedMotion}
            />
          </group>
        );
      })}

      <ConflictArcs conflicts={conflicts} hubs={hubs} />
      <PacketField fxRef={fxRef} />
      <RippleField fxRef={fxRef} />
      <group visible={false}>{runKey ? 1 : 0}</group>
    </>
  );
}

/* ── Overlay for the reset signal (CameraRig must react to it) ────────────── */
function CameraDirector({ focusId, resetSignal, hubs }: { focusId: string | null; resetSignal: number; hubs: Record<string, THREE.Vector3> }) {
  return <CameraRig focusId={focusId} resetSignal={resetSignal} hubFor={(id) => (id === "orchestrator" ? new THREE.Vector3(0, 1.5, 0) : hubs[id] || null)} />;
}

/* ── Public component ─────────────────────────────────────────────────────── */
const CommandCenterCanvas = forwardRef<CommandCenterHandle, CommandCenterCanvasProps>(function CommandCenterCanvas(
  { agents, orchestratorName = "Chief Intelligence Agent", run, liveEvents, selectedId, focusId, onSelect, reducedMotion = false, className },
  ref,
) {
  const [resetSignal, setResetSignal] = useState(0);
  const [inView, setInView] = useState(true);
  const [docVisible, setDocVisible] = useState(true);
  const wrapRef = useRef<HTMLDivElement>(null);

  const runKey = run?.run_key || null;
  const stations = useMemo(() => deriveStates(run, agents), [run, agents]);
  const positions = useMemo(() => {
    const map: Record<string, [number, number, number]> = {};
    agents.forEach((a, i) => { map[a.id] = stationPos(a.id, i); });
    return map;
  }, [agents]);
  const hubs = useMemo(() => {
    const map: Record<string, THREE.Vector3> = { orchestrator: CHIEF_HUB.clone() };
    for (const [id, p] of Object.entries(positions)) map[id] = new THREE.Vector3(p[0], 0.64, p[2]);
    return map;
  }, [positions]);
  const curves = useMemo(() => {
    const chiefTo: Record<string, THREE.QuadraticBezierCurve3> = {};
    for (const [id, hub] of Object.entries(hubs)) {
      if (id === "orchestrator") continue;
      chiefTo[id] = makeCurve(CHIEF_HUB, hub);
    }
    return { chiefTo };
  }, [hubs]);

  const accentOf = useCallback((id: string) => agents.find((a) => a.id === id)?.accent || "#8ea9ff", [agents]);
  const resolveId = useCallback((raw: string | undefined) => {
    const v = String(raw || "").trim().toLowerCase();
    if (!v) return "";
    if (v === "orchestrator" || v === "chief intelligence agent") return "orchestrator";
    const hit = agents.find((a) => a.id === v || a.name.toLowerCase() === v || (a.short_name || "").toLowerCase() === v || a.name.toLowerCase().replace(/ agent$/, "") === v);
    return hit ? hit.id : "";
  }, [agents]);

  const glowTex = useMemo(() => makeGlowTexture(128), []);
  useEffect(() => () => { try { glowTex?.dispose(); } catch { /* ignore */ } }, [glowTex]);

  const coreRef = useRef<ReactorState>({ tone: "idle", flashAt: null });
  const fxRef = useRef<FxState>({ packets: [], ripples: [], stations: {}, links: {}, core: { flashAt: null, color: PALETTE.accent } });
  const [conflicts, setConflicts] = useState<ConflictFx[]>([]);
  const conflictSeq = useRef(0);
  const conflictTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const processed = useRef(0);

  /* Core tone follows the real run status when a run is loaded or refreshed. */
  useEffect(() => {
    coreRef.current.tone = runTone(run?.status);
    if (run?.status && run.status !== "running" && run.status !== "queued") (coreRef.current as any).lastColor = run.status === "completed" ? PALETTE.up : run.status === "failed" || run.status === "cancelled" ? PALETTE.down : run.status === "paused" ? "#f5b83a" : PALETTE.cool;
  }, [run?.status]);

  /* Reset visual effects and conflict arcs when switching runs. */
  useEffect(() => {
    fxRef.current.packets.length = 0;
    fxRef.current.ripples.length = 0;
    fxRef.current.stations = {};
    fxRef.current.links = {};
    conflictTimers.current.forEach((t) => clearTimeout(t));
    conflictTimers.current = [];
    setConflicts([]);
    processed.current = liveEvents.length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runKey]);

  useEffect(() => {
    const wrap = wrapRef.current;
    let io: IntersectionObserver | null = null;
    if (wrap && typeof IntersectionObserver !== "undefined") {
      io = new IntersectionObserver((entries) => setInView(entries[0] ? entries[0].isIntersecting : true), { threshold: 0.03 });
      io.observe(wrap);
    }
    const onVis = () => setDocVisible(document.visibilityState !== "hidden");
    onVis();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      io?.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      conflictTimers.current.forEach((t) => clearTimeout(t));
    };
  }, []);

  const pushPacket = useCallback((curve: THREE.Curve<THREE.Vector3>, reverse: boolean, dur: number, color: string, delay = 0) => {
    const list = fxRef.current.packets;
    list.push({ curve, reverse, dur, color, start: performance.now() + delay });
    if (list.length > 26) list.splice(0, list.length - 26);
  }, []);

  const pushRipple = useCallback((pos: [number, number, number] | THREE.Vector3, maxR: number, color: string, dur = 800, delay = 0) => {
    const p: [number, number, number] = Array.isArray(pos) ? pos : [pos.x, pos.y, pos.z];
    const list = fxRef.current.ripples;
    list.push({ pos: p, start: performance.now() + delay, dur, color, maxR });
    if (list.length > 12) list.splice(0, list.length - 12);
  }, []);

  const flashStation = useCallback((id: string, color: string) => {
    fxRef.current.stations[id] = { at: performance.now(), color };
    fxRef.current.links[id] = { at: performance.now(), color };
  }, []);

  const addConflict = useCallback((a: string, b: string, color: string) => {
    if (!a || !b || a === b) return;
    conflictSeq.current += 1;
    const id = conflictSeq.current;
    setConflicts((prev) => [...prev.slice(-2), { id, a, b, color }]);
    const timer = setTimeout(() => setConflicts((prev) => prev.filter((c) => c.id !== id)), 12000);
    conflictTimers.current.push(timer);
  }, []);

  const flashCore = useCallback((color: string, tone?: string) => {
    const now = performance.now();
    fxRef.current.core = { flashAt: now, color };
    coreRef.current.flashAt = now;
    (coreRef.current as any).lastColor = color;
    if (tone) coreRef.current.tone = tone;
  }, []);

  const handleEvent = useCallback((evt: WsEvent) => {
    const p = (evt.payload || {}) as Record<string, any>;
    const now = performance.now();
    const agentId = resolveId(String(p.agent_id || (evt as any).agent_id || ""));
    const stationPosOf = (id: string): [number, number, number] => (id === "orchestrator" ? [0, 0.4, 0] : positions[id] || [0, 0, 0]);
    const hubOf = (id: string): THREE.Vector3 => (id === "orchestrator" ? CHIEF_HUB : hubs[id] || CHIEF_HUB);
    const eventColor = (fallback: string) => (p.stance ? stanceColor(String(p.stance), PALETTE) : fallback);

    switch (evt.event) {
      case "run_created":
      case "plan_ready": {
        flashCore(PALETTE.accent, "run");
        const tasks: any[] = Array.isArray(p.tasks) ? p.tasks : [];
        const ids = Array.from(new Set(tasks.map((t) => resolveId(String(t.agent_id || ""))).filter(Boolean))) as string[];
        ids.slice(0, 8).forEach((id, i) => {
          const c = curves.chiefTo[id];
          if (c) pushPacket(c, false, 900, accentOf(id), 80 + i * 70);
        });
        pushRipple([0, 0.4, 0], 2.4, PALETTE.accent, 950);
        break;
      }
      case "data_ingest":
      case "memory_retrieved": {
        flashCore(PALETTE.cool, "run");
        pushRipple([0, 0.4, 0], 4.4, PALETTE.cool, 1100);
        break;
      }
      case "task_started": {
        if (agentId && curves.chiefTo[agentId]) {
          const c = curves.chiefTo[agentId];
          pushPacket(c, false, 900, accentOf(agentId));
          pushRipple(stationPosOf(agentId), 0.95, accentOf(agentId), 760);
          flashStation(agentId, accentOf(agentId));
        }
        break;
      }
      case "task_retry": {
        if (agentId) {
          flashStation(agentId, "#f5b83a");
          const c = curves.chiefTo[agentId];
          if (c) pushPacket(c, true, 850, "#f5b83a");
          pushRipple(stationPosOf(agentId), 1.1, "#f5b83a", 800);
        }
        break;
      }
      case "task_completed": {
        if (agentId) {
          const c = eventColor(accentOf(agentId));
          flashStation(agentId, c);
          const curve = curves.chiefTo[agentId];
          if (curve) pushPacket(curve, true, 780, c, 60);
          pushRipple(stationPosOf(agentId), 0.85, c, 760);
        }
        break;
      }
      case "task_failed": {
        if (agentId) {
          flashStation(agentId, PALETTE.down);
          const curve = curves.chiefTo[agentId];
          if (curve) pushPacket(curve, true, 800, PALETTE.down);
          pushRipple(stationPosOf(agentId), 1.05, PALETTE.down, 860);
        }
        break;
      }
      case "task_cancelled": {
        if (agentId) flashStation(agentId, "#f5b83a");
        break;
      }
      case "agent_message": {
        const msg = (p.message || p) as Record<string, any>;
        if (msg.kind === "conflict") break; // conflict_detected draws the arc
        const from = resolveId(String(msg.from || ""));
        const to = resolveId(String(msg.to || ""));
        if (from && to && from !== to) {
          const curve = makeCurve(hubOf(from), hubOf(to));
          const col = msg.kind === "error" ? PALETTE.down : from === "orchestrator" ? accentOf(to) : accentOf(from);
          pushPacket(curve, false, 820, col);
          const targetPos = to === "orchestrator" ? ([0, 0.4, 0] as [number, number, number]) : stationPosOf(to);
          pushRipple(targetPos, to === "orchestrator" ? 1.6 : 0.6, col, 700);
        }
        break;
      }
      case "conflict_detected": {
        const names: string[] = Array.isArray(p.agents) ? p.agents.map((x: any) => String(x)) : [];
        const ids = names.map((n) => resolveId(n)).filter(Boolean);
        if (ids.length >= 2) {
          for (let k = 1; k < ids.length; k += 1) {
            addConflict(ids[0], ids[k], PALETTE.accent2);
            pushRipple(stationPosOf(ids[0]), 0.9, PALETTE.accent2, 850);
            pushRipple(stationPosOf(ids[k]), 0.9, PALETTE.accent2, 850);
          }
        } else if (ids.length === 1) {
          pushRipple(stationPosOf(ids[0]), 1.0, PALETTE.accent2, 900);
        } else {
          pushRipple([0, 0.4, 0], 2.6, PALETTE.accent2, 1000);
        }
        break;
      }
      case "plan_updated": {
        flashCore(PALETTE.accent2, "run");
        pushRipple([0, 0.4, 0], 3.4, PALETTE.accent2, 1100);
        const added: any[] = Array.isArray(p.added_tasks) ? p.added_tasks : [];
        added.forEach((t, i) => {
          const id = resolveId(String(t.agent_id || ""));
          const c = curves.chiefTo[id];
          if (c) pushPacket(c, false, 950, PALETTE.accent2, 180 + i * 160);
        });
        break;
      }
      case "run_paused":
      case "pause_requested": {
        flashCore("#f5b83a");
        pushRipple([0, 0.4, 0], 2.2, "#f5b83a", 900);
        break;
      }
      case "run_resumed":
      case "resume_requested":
      case "run_started": {
        flashCore(PALETTE.accent, "run");
        pushRipple([0, 0.4, 0], 2.8, PALETTE.accent, 950);
        break;
      }
      case "synthesis_started": {
        flashCore(PALETTE.accent2, "synthesis");
        for (const [id, st] of Object.entries(stations)) {
          if (st.status === "done") {
            const c = curves.chiefTo[id];
            if (c) pushPacket(c, true, 950, stanceColor(st.stance, PALETTE), 80);
          }
        }
        break;
      }
      case "orchestrator_synthesis": {
        flashCore(PALETTE.up, "done");
        pushRipple([0, 0.4, 0], 4.6, PALETTE.up, 1200);
        break;
      }
      case "run_completed": {
        flashCore(PALETTE.up, "done");
        pushRipple([0, 0.4, 0], 5.4, PALETTE.up, 1350);
        pushRipple([0, 0.4, 0], 3.4, PALETTE.accent, 1100, 140);
        break;
      }
      case "run_failed": {
        flashCore(PALETTE.down, "error");
        pushRipple([0, 0.4, 0], 3.6, PALETTE.down, 1050);
        break;
      }
      case "run_cancelled": {
        flashCore("#f5b83a", "idle");
        pushRipple([0, 0.4, 0], 2.6, "#f5b83a", 900);
        break;
      }
      case "monitor_triggered": {
        const kindAgent: Record<string, string> = {
          watchlist_move: "market_analyst", price: "market_analyst", volatility: "technical_analyst", technical: "technical_analyst",
          news: "news_analyst", event: "macro_analyst", portfolio_risk: "portfolio_agent", strategy_condition: "strategy_analyst",
        };
        const target = resolveId(String(p.agent_id || "")) || kindAgent[String(p.kind || "")] || "market_analyst";
        if (target) {
          flashStation(target, accentOf(target));
          const c = curves.chiefTo[target];
          if (c) pushPacket(c, false, 900, accentOf(target));
          pushRipple(stationPosOf(target), 1.1, accentOf(target), 900);
        }
        flashCore(PALETTE.accent, "run");
        break;
      }
      default:
        break;
    }
    void now;
  }, [accentOf, addConflict, curves, flashCore, flashStation, hubs, positions, pushPacket, pushRipple, resolveId, stations]);

  /* Process newly arrived real events for the active run only. */
  useEffect(() => {
    if (processed.current > liveEvents.length) processed.current = 0;
    const start = processed.current;
    for (let i = start; i < liveEvents.length; i += 1) {
      const evt = liveEvents[i];
      const rk = String(evt.payload?.run_key || (evt as any).run_id || "");
      if (runKey && rk === runKey) handleEvent(evt);
    }
    processed.current = liveEvents.length;
  }, [liveEvents, runKey, handleEvent]);

  useImperativeHandle(ref, () => ({
    onEvent: handleEvent,
    resetView: () => setResetSignal((v) => v + 1),
  }), [handleEvent]);

  const active = inView && docVisible;
  const chiefRef = useRef<HTMLDivElement>(null);

  /* Chief label content (rendered as a projected overlay, never faked). */
  const chiefLabel = useMemo(() => {
    if (!run) return { state: "standing by", title: undefined as string | undefined, color: "rgba(190,210,255,0.85)" };
    if (run.status === "running" || run.status === "queued") {
      const inFlight = (run.tasks || []).filter((t) => t.status === "running" || t.status === "retrying").length;
      const queued = (run.tasks || []).filter((t) => t.status === "queued").length;
      const revising = Boolean(run.plan?.revision_round);
      return { state: revising ? "revising plan" : runStatusLabel(run), title: `${inFlight} working · ${queued} queued${revising ? ` · revision ${run.plan?.revision_round}` : ""}`, color: PALETTE.accent };
    }
    if (run.status === "completed") return { state: "report saved", title: run.report_id ? `Report #${run.report_id} written` : undefined, color: PALETTE.up };
    if (run.status === "failed") return { state: "run failed", title: run.error ? String(run.error).slice(0, 70) : undefined, color: PALETTE.down };
    if (run.status === "cancelled") return { state: "cancelled", title: "Completed work kept", color: "#f5b83a" };
    if (run.status === "paused") return { state: "paused", title: "Awaiting resume", color: "#f5b83a" };
    return { state: runStatusLabel(run), title: undefined as string | undefined, color: "rgba(190,210,255,0.85)" };
  }, [run]);

  return (
    <div
      ref={wrapRef}
      className={className ?? "relative h-full w-full select-none overflow-hidden"}
      role="img"
      aria-label="3D AI Command Center. The Chief Intelligence Citadel sits at the centre with eleven specialist stations on two orbital rings. Stations, beams and data packets change only with real backend events. Drag to orbit, scroll to zoom, click a station to inspect it."
    >
      <VizCanvas
        settings={SCENE_SETTINGS}
        reducedMotion={reducedMotion}
        active={active}
        resetSignal={resetSignal}
        cameraPosition={[0, 6.2, 12.5]}
        fov={40}
        near={0.1}
        far={160}
        fx={{ bloom: 0.5, threshold: 0.72, radius: 0.62, vignette: 0.6, grain: 0.02 }}
        orbit={{
          minDistance: 3.2,
          maxDistance: 21,
          minPolarAngle: 0.22,
          maxPolarAngle: 1.44,
          target: [0, 0.72, 0],
          rotateSpeed: 0.5,
          zoomSpeed: 0.65,
          enablePan: false,
        }}
      >
        <Backdrop
          coreRef={coreRef}
          agents={agents}
          positions={positions}
          states={stations}
          selectedId={selectedId}
          focusId={focusId}
          onSelect={onSelect}
          fxRef={fxRef}
          conflicts={conflicts}
          hubs={hubs}
          reducedMotion={reducedMotion}
          glowTex={glowTex}
          run={run}
          runKey={runKey}
        />
        <CameraDirector focusId={focusId} resetSignal={resetSignal} hubs={hubs} />
        <ChiefLabelAnchor targetRef={chiefRef} />
      </VizCanvas>

      {/* Chief Intelligence Agent label anchored above the citadel spire */}
      <div ref={chiefRef} className="pointer-events-none absolute left-0 top-0 z-[19] opacity-0 transition-opacity duration-300 will-change-transform">
        <div className="flex -translate-x-1/2 -translate-y-1/2 select-none flex-col items-center gap-0.5 whitespace-nowrap text-center">
          <span className="rounded-full border bg-[#04060f]/90 px-2.5 py-[3px] text-[10.5px] font-semibold leading-none text-[#f0f4ff] shadow-[0_4px_18px_rgba(0,0,0,0.6)] backdrop-blur-md" style={{ borderColor: `${chiefLabel.color}66` }}>
            {orchestratorName}
          </span>
          <span className="rounded px-1.5 py-[2px] text-[8.5px] font-semibold uppercase leading-none tracking-[0.16em] backdrop-blur-sm" style={{ color: chiefLabel.color, backgroundColor: "rgba(2,4,10,0.78)" }}>
            {chiefLabel.state}
          </span>
          {chiefLabel.title && (
            <span className="max-w-[190px] truncate rounded bg-[#04060f]/75 px-1.5 py-[2px] text-[8.5px] leading-tight text-[#9eacd0] backdrop-blur-sm">{chiefLabel.title}</span>
          )}
        </div>
      </div>
    </div>
  );
});

export default CommandCenterCanvas;
