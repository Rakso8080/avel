"use client";

/**
 * Agent Pulse — compact 3D view of the real multi-agent research engine.
 *
 * Every visual state comes from real backend events relayed by MiniAi:
 *  - idle: calm steel crystals on a calibrated rail around a dark core
 *  - active: the specialist crystal lights up, its link streams from the core
 *    and light packets travel the link
 *  - done: the crystal settles into its stance colour; its link stays lit
 *  - standby: nothing moves except the slow camera orbit the user enabled
 */
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import { VizCanvas } from "@/components/viz/engine/VizCanvas";
import { ResponsiveCamera } from "@/components/viz/engine/ResponsiveCamera";
import { ReactorTower } from "@/components/viz/engine/ReactorTower";
import {
  createFlowClock,
  createFlowMaterial,
  type FlowClock,
} from "@/components/viz/engine/particles";
import { VIZ_PALETTES, motionFactor } from "@/lib/viz/presets";
import type { AgentMeta } from "@/lib/types";
import type { VizPalette, VizSettings } from "@/lib/viz/types";
import { CurvePulses, Dust, ObsidianFloor, StageGlow, TickRing, useGlowTexture, type PulseItem } from "../kit";

export type RunAgentState = { status: "active" | "done"; stance?: string };

export type AgentPulseSceneProps = {
  agents: AgentMeta[];
  states: Record<string, RunAgentState>;
  activeRun: boolean;
  settings: VizSettings;
  reducedMotion: boolean;
  active: boolean;
  resetSignal: number;
};

const RING_R = 1.78;
const FLOOR_Y = -0.72;
const CORE = new THREE.Vector3(0, -0.04, 0);

function shortName(name: string): string {
  return (name || "").replace(/\s*Analyst$/i, "").trim() || name;
}

function agentHex(agent: AgentMeta | undefined, palette: VizPalette): string {
  const a = agent?.accent;
  return typeof a === "string" && /^#[0-9a-f]{6}$/i.test(a) ? a : palette.accent;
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
    default:
      return palette.neutral;
  }
}

function agentPosition(index: number, count: number): [number, number, number] {
  const angle = -Math.PI / 2 + Math.PI / Math.max(1, count) + (index / Math.max(1, count)) * Math.PI * 2;
  return [Math.cos(angle) * RING_R, 0.16 + Math.sin(index * 1.7 + 0.5) * 0.07, Math.sin(angle) * RING_R];
}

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
      return <tetrahedronGeometry args={[r * 1.32, 0]} />;
    case 4:
      return <octahedronGeometry args={[r * 1.12, 1]} />;
    case 5:
      return <dodecahedronGeometry args={[r * 1.02, 1]} />;
    case 6:
      return <icosahedronGeometry args={[r * 1.12, 0]} />;
    default:
      return <octahedronGeometry args={[r * 1.04, 2]} />;
  }
}

function PulseNode({
  agent,
  index,
  count,
  state,
  palette,
  glowTex,
  reducedMotion,
  active,
  speed,
}: {
  agent: AgentMeta;
  index: number;
  count: number;
  state?: RunAgentState;
  palette: VizPalette;
  glowTex: THREE.Texture | null;
  reducedMotion: boolean;
  active: boolean;
  speed: number;
}) {
  const groupRef = useRef<THREE.Group>(null);
  const spinRef = useRef<THREE.Group>(null);
  const bodyRef = useRef<THREE.MeshPhysicalMaterial>(null);
  const shellRef = useRef<THREE.MeshPhysicalMaterial>(null);
  const glowMatRef = useRef<THREE.SpriteMaterial>(null);
  const glowRef = useRef<THREE.Sprite>(null);
  const position = useMemo(() => agentPosition(index, count), [index, count]);
  const identity = agentHex(agent, palette);
  const idleTint = useMemo(() => new THREE.Color(identity).lerp(new THREE.Color("#1d3349"), 0.56), [identity]);
  const scratch = useMemo(() => new THREE.Color(), []);
  const scaleRef = useRef(1);
  const r = 0.17;

  const status = state?.status;
  const doneHex = state?.status === "done" ? stanceColor(state.stance, palette) : null;

  useEffect(() => {
    // immediate colour snap when a real event changes status
    const targetHex = status === "active" ? palette.ink : status === "done" ? doneHex ?? palette.cool : identity;
    if (bodyRef.current) {
      if (!status) bodyRef.current.color.copy(idleTint);
      else bodyRef.current.color.set(targetHex);
      if (status === "done" && doneHex) bodyRef.current.emissive.set(doneHex);
      else bodyRef.current.emissive.set(identity);
    }
  }, [status, doneHex, identity, idleTint, palette.ink, palette.cool]);

  useFrame((state3, delta) => {
    if (!active) return;
    const dt = Math.min(delta, 0.05);
    const t = state3.clock.elapsedTime;
    const targetScale = status === "active" ? 1.16 + 0.03 * Math.sin(t * 3.2) : status === "done" ? 1.05 : 0.94;
    scaleRef.current += (targetScale - scaleRef.current) * (1 - Math.exp(-dt * 9));
    const grp = groupRef.current;
    if (grp) {
      grp.scale.setScalar(scaleRef.current);
      grp.position.y = position[1] + (reducedMotion || status !== "active" ? 0 : Math.sin(t * 1.8 + index) * 0.04);
    }
    if (spinRef.current && !reducedMotion) spinRef.current.rotation.y += dt * (status === "active" ? 0.9 : 0.14) * speed;

    const glowHex = status === "active" ? palette.accent : status === "done" ? doneHex ?? palette.neutral : identity;
    if (glowMatRef.current) {
      glowMatRef.current.color.lerp(scratch.set(glowHex), 1 - Math.exp(-dt * 5));
      glowMatRef.current.opacity = status === "active" ? 0.66 : status === "done" ? 0.5 : 0.22;
    }
    if (glowRef.current) glowRef.current.scale.setScalar(status === "active" ? 1.75 : status === "done" ? 1.45 : 1.05);
    if (bodyRef.current) {
      bodyRef.current.emissiveIntensity = status === "active" ? 0.9 : status === "done" ? 0.45 : 0.05;
    }
    if (shellRef.current) {
      shellRef.current.color.lerp(scratch.set(status === "done" ? doneHex ?? identity : identity), 1 - Math.exp(-dt * 5));
      shellRef.current.opacity = status === "active" ? 0.15 : status === "done" ? 0.1 : 0.055;
    }
  });

  return (
    <>
      <group position={[position[0], 0, position[2]]}>
        {/* mount: stem + base pad on the floor */}
        <mesh position={[0, FLOOR_Y + (position[1] - FLOOR_Y) / 2, 0]}>
          <cylinderGeometry args={[0.005, 0.005, position[1] - FLOOR_Y, 6]} />
          <meshBasicMaterial color={identity} transparent opacity={status ? 0.42 : 0.24} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
        </mesh>
        <mesh position={[0, FLOOR_Y + 0.02, 0]}>
          <cylinderGeometry args={[0.1, 0.125, 0.04, 26]} />
          <meshPhysicalMaterial color="#1c3148" metalness={0.92} roughness={0.3} clearcoat={0.6} envMapIntensity={1.1} />
        </mesh>
        <mesh position={[0, FLOOR_Y + 0.045, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.145, 0.17, 32]} />
          <meshBasicMaterial color={identity} transparent opacity={status ? 0.7 : 0.3} side={THREE.DoubleSide} depthWrite={false} toneMapped={false} />
        </mesh>
      </group>

      <group ref={groupRef} position={position}>
        {glowTex && (
          <sprite ref={glowRef} scale={[1.05, 1.05, 1]} renderOrder={2}>
            <spriteMaterial ref={glowMatRef} map={glowTex} color={identity} transparent opacity={0.24} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </sprite>
        )}
        <group ref={spinRef}>
          <mesh renderOrder={3}>
            <AgentShape index={index} r={r} />
            <meshPhysicalMaterial
              ref={bodyRef}
              color={identity}
              emissive={identity}
              emissiveIntensity={0.06}
              metalness={0.5}
              roughness={0.16}
              clearcoat={0.9}
              clearcoatRoughness={0.1}
              flatShading
              envMapIntensity={1.5}
            />
          </mesh>
          <mesh renderOrder={4}>
            <sphereGeometry args={[r * 1.52, 30, 30]} />
            <meshPhysicalMaterial ref={shellRef} color={identity} transparent opacity={0.06} metalness={0.05} roughness={0.05} clearcoat={1} clearcoatRoughness={0.04} envMapIntensity={1.7} depthWrite={false} />
          </mesh>
          <mesh rotation={[Math.PI / 2 + 0.3, 0.2, 0.12]} renderOrder={4}>
            <torusGeometry args={[r * 1.42, 0.007, 8, 56]} />
            <meshPhysicalMaterial color="#7e98b3" metalness={0.95} roughness={0.26} envMapIntensity={1.3} />
          </mesh>
        </group>
      </group>

      {glowTex !== undefined && (
        <Html position={[position[0], position[1] - 0.33, position[2]]} center zIndexRange={[8, 0]} style={{ pointerEvents: "none" }}>
          <div aria-hidden="true" className="flex select-none flex-col items-center gap-0.5 whitespace-nowrap text-center">
            <span
              className="inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9px] font-medium leading-none backdrop-blur-sm"
              style={{
                borderColor: status === "active" ? "rgba(198,247,90,0.6)" : "rgba(255,255,255,0.14)",
                background: status ? "rgba(8,20,28,0.94)" : "rgba(6,13,24,0.8)",
                color: status ? "#ffffff" : "#b9c8d6",
              }}
            >
              <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: status === "active" ? palette.accent : identity }} />
              {shortName(agent.name)}
            </span>
            {status && (
              <span
                className="rounded px-1 py-[1px] text-[8px] font-medium uppercase leading-none tracking-[0.06em]"
                style={{ color: status === "active" ? palette.accent : doneHex ?? palette.cool, backgroundColor: "rgba(4,10,18,0.62)" }}
              >
                {status === "active" ? "working" : state?.stance ?? "done"}
              </span>
            )}
          </div>
        </Html>
      )}
    </>
  );
}

/* ── Scene ────────────────────────────────────────────────────────────────── */

function SceneContent({ agents, states, activeRun, settings, reducedMotion, active, resetSignal }: AgentPulseSceneProps) {
  const palette = VIZ_PALETTES[settings.palette];
  const glowTex = useGlowTexture();
  const mf = motionFactor(settings, reducedMotion);
  const clock: FlowClock = useMemo(() => createFlowClock(), []);
  const statesRef = useRef(states);
  statesRef.current = states;
  const activeRunRef = useRef(activeRun);
  activeRunRef.current = activeRun;
  const speed = Math.max(0.3, settings.speed);

  const links = useMemo(() => {
    return agents.map((agent, i) => {
      const start = new THREE.Vector3(...agentPosition(i, agents.length));
      const radial = new THREE.Vector3(start.x, 0, start.z).normalize();
      const control = start.clone().lerp(CORE, 0.5).add(new THREE.Vector3(0, 0.64, 0)).add(radial.multiplyScalar(0.18));
      const curve = new THREE.QuadraticBezierCurve3(start, control, CORE.clone());
      const geometry = new THREE.TubeGeometry(curve, 40, 0.009, 6, false);
      const identity = agentHex(agent, palette);
      const material = createFlowMaterial(clock, identity, { base: 0.05, pulse: 0.16, speed: 0.2, repeat: 1.2 });
      return { id: agent.id, curve, geometry, material, identity };
    });
  }, [agents, palette, clock]);

  useEffect(
    () => () =>
      links.forEach((l) => {
        l.geometry.dispose();
        l.material.dispose();
      }),
    [links],
  );

  const scratch = useMemo(() => new THREE.Color(), []);
  useFrame((_, delta) => {
    if (!active) return;
    const dt = Math.min(delta, 0.05);
    if (mf > 0) clock.value += dt * mf * speed;
    const st = statesRef.current;
    links.forEach((l) => {
      const s = st[l.id];
      const status = s?.status;
      const hex = status === "active" ? l.identity : status === "done" ? stanceColor(s?.stance, palette) : palette.cool;
      const u = l.material.uniforms;
      u.uColor.value.lerp(scratch.set(hex), 1 - Math.exp(-dt * 5));
      const opacity = status === "active" ? 1.2 : status === "done" ? 1.0 : 0.38;
      const base = status === "active" ? 0.2 : status === "done" ? 0.16 : 0.05;
      const pulse = status === "active" ? 1.15 : status === "done" ? 0.8 : 0.16;
      const sp = status === "active" ? 0.52 : status === "done" ? 0.3 : 0.08;
      u.uOpacity.value += (opacity - u.uOpacity.value) * (1 - Math.exp(-dt * 6));
      u.uBase.value += (base - u.uBase.value) * (1 - Math.exp(-dt * 6));
      u.uPulse.value += (pulse - u.uPulse.value) * (1 - Math.exp(-dt * 6));
      u.uSpeed.value = sp;
    });
  });

  const pulses = useMemo<PulseItem[]>(() => {
    const out: PulseItem[] = [];
    links.forEach((l) => {
      const s = states[l.id];
      if (!s) return;
      const activeNow = s.status === "active";
      out.push({
        curve: l.curve,
        color: activeNow ? l.identity : stanceColor(s.stance, palette),
        count: activeNow ? 2 : 1,
        speed: activeNow ? 0.2 : 0.12,
      });
    });
    return out;
  }, [links, states, palette]);

  const anyActive = agents.some((a) => states[a.id]?.status === "active");

  return (
    <>
      <ResponsiveCamera position={[0, 2.75, 5.75]} target={[0, 0.04, 0]} maxScale={1.6} />
      <StageGlow glowTex={glowTex} palette={palette} coolPos={[0, 0.8, -5.0]} coolScale={13} accentPos={[0, 0.4, -4.8]} accentScale={6.2} />
      <Dust count={Math.round(88 * Math.max(0.5, settings.particleDensity))} seed={9091} radius={2.9} height={2.9} y={0.35} palette={palette} size={0.17} opacity={0.42} />

      <ObsidianFloor radius={2.75} y={FLOOR_Y} palette={palette} rings={[1.25, 2.15]} tickRadius={2.45} tickCount={88} />

      {/* Specialist orbit rail */}
      <mesh position={[0, 0.025, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[RING_R, 0.006, 8, 160]} />
        <meshBasicMaterial color={palette.cool} transparent opacity={0.32} depthWrite={false} toneMapped={false} />
      </mesh>
      <TickRing radius={RING_R} count={56} color={palette.cool} opacity={0.28} y={0.08} tick={0.075} />

      {links.map((l) => (
        <mesh key={l.id} geometry={l.geometry} material={l.material} frustumCulled={false} renderOrder={2} />
      ))}
      <CurvePulses items={pulses} size={0.34} opacity={1} active={active} reducedMotion={reducedMotion} speed={speed} />

      <group position={[0, FLOOR_Y + 0.05, 0]}>
        <ReactorTower
          palette={palette}
          scale={0.8}
          tone={activeRun || anyActive ? "run" : "idle"}
          live={activeRun || anyActive}
          speed={speed}
          reducedMotion={reducedMotion}
          active={active}
          glowTex={glowTex}
        />
      </group>

      {agents.map((agent, i) => (
        <PulseNode
          key={agent.id}
          agent={agent}
          index={i}
          count={agents.length}
          state={states[agent.id]}
          palette={palette}
          glowTex={glowTex}
          reducedMotion={reducedMotion}
          active={active}
          speed={speed}
        />
      ))}
    </>
  );
}

export default function AgentPulseScene(props: AgentPulseSceneProps) {
  const { settings, reducedMotion, active, resetSignal } = props;
  return (
    <VizCanvas
      settings={settings}
      reducedMotion={reducedMotion}
      active={active}
      resetSignal={resetSignal}
      cameraPosition={[0, 2.75, 5.75]}
      fov={40}
      near={0.05}
      far={80}
      orbit={{
        target: [0, 0.04, 0],
        minDistance: 3.6,
        maxDistance: 9.5,
        minPolarAngle: 0.35,
        maxPolarAngle: 1.5,
        rotateSpeed: 0.5,
        zoomSpeed: 0.65,
        autoRotateSpeed: 0.42,
        enablePan: false,
      }}
    >
      <SceneContent {...props} />
    </VizCanvas>
  );
}
