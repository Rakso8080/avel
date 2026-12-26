"use client";

/**
 * Local image-based lighting for PBR materials.
 *
 * The environment map is rendered once from Lightformer panels (no network
 * requests) and follows the active lighting preset, so metallic and glass
 * surfaces pick up real reflections and highlights in every scene.
 *
 * Orbita direction: obsidian space with a cool blue orbital key, violet rim,
 * a lime strip and a hot-pink kicker so chrome reads as cinematic instead of
 * flat grey.
 */
import { Environment, Lightformer } from "@react-three/drei";
import type { VizLightingId } from "@/lib/viz/types";

type EnvConfig = {
  bg: string;
  key: [string, number];
  fill: [string, number];
  rim: [string, number];
  top: [string, number];
  kick?: [string, number];
  ring?: [string, number];
};

const CONFIG: Record<VizLightingId, EnvConfig> = {
  cinematic: {
    bg: "#03040b",
    key: ["#e2eaff", 5.2],
    fill: ["#355dff", 3.0],
    rim: ["#8f7bff", 3.0],
    top: ["#c6f75a", 0.7],
    kick: ["#ff4f87", 2.4],
    ring: ["#4f86ff", 2.2],
  },
  studio: { bg: "#141b2a", key: ["#ffffff", 6.2], fill: ["#dbe6f2", 3.4], rim: ["#a9bcff", 2.8], top: ["#e8eef5", 1.8] },
  daylight: { bg: "#32465c", key: ["#fff1dc", 6.4], fill: ["#dce8ff", 3.6], rim: ["#ffffff", 2.4], top: ["#eaf1fb", 2.6] },
  night: {
    bg: "#02030a",
    key: ["#a9c2ff", 3.2],
    fill: ["#2a4fd0", 2.6],
    rim: ["#ff4f87", 3.6],
    top: ["#5b8cff", 0.6],
    kick: ["#c6f75a", 1.4],
  },
};

export function VizEnvironment({ preset }: { preset: VizLightingId }) {
  const c = CONFIG[preset] ?? CONFIG.cinematic;
  return (
    <Environment resolution={128} frames={1} background={false}>
      <color attach="background" args={[c.bg]} />
      <Lightformer form="rect" intensity={c.key[1]} color={c.key[0]} position={[5, 4, 4]} scale={[7, 4, 1]} target={[0, 0, 0]} />
      <Lightformer form="rect" intensity={c.fill[1]} color={c.fill[0]} position={[-6, -1, 2]} scale={[8, 5, 1]} target={[0, 0, 0]} />
      <Lightformer form="ring" intensity={c.rim[1]} color={c.rim[0]} position={[0, 3, -6]} scale={3.6} target={[0, 0, 0]} />
      <Lightformer form="circle" intensity={c.top[1]} color={c.top[0]} position={[0, 6, 0]} scale={4.4} rotation={[Math.PI / 2, 0, 0]} />
      {c.kick && (
        <Lightformer form="rect" intensity={c.kick[1]} color={c.kick[0]} position={[6, 1.2, -3]} scale={[1.2, 6, 1]} target={[0, 0, 0]} />
      )}
      {c.ring && (
        <Lightformer form="ring" intensity={c.ring[1]} color={c.ring[0]} position={[-3, 2.4, 5]} scale={2.8} target={[0, 0, 0]} />
      )}
    </Environment>
  );
}

export default VizEnvironment;
