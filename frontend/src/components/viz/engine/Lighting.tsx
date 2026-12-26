"use client";

/** Shared lighting rig. Every scene uses this so appearance presets behave the same everywhere. */
import type { VizLightingId } from "@/lib/viz/types";

type Rim = { color: string; intensity: number; position: [number, number, number]; distance: number };
type Rig = {
  ambient: { color: string; intensity: number };
  key: { color: string; intensity: number; position: [number, number, number] };
  fill: Rim;
  rim: Rim;
  /** Optional third accent light (lime strip for Orbita, pink for night). */
  spark?: Rim;
  hemisphere?: { sky: string; ground: string; intensity: number };
};

const RIGS: Record<VizLightingId, Rig> = {
  cinematic: {
    ambient: { color: "#a9bcff", intensity: 0.36 },
    key: { color: "#e8efff", intensity: 2.2, position: [5, 5.5, 5] },
    fill: { color: "#3b5cff", intensity: 26, position: [-6, -1, -4], distance: 28 },
    rim: { color: "#ff4f87", intensity: 12, position: [2.2, 4.2, -6], distance: 26 },
    spark: { color: "#c6f75a", intensity: 9, position: [5.6, 1.2, -3.2], distance: 20 },
  },
  studio: {
    ambient: { color: "#e8eef5", intensity: 0.95 },
    key: { color: "#ffffff", intensity: 1.9, position: [3.5, 5.5, 4.5] },
    fill: { color: "#dbe6f2", intensity: 12, position: [-5, 1.5, 3], distance: 24 },
    rim: { color: "#a9bcff", intensity: 8, position: [0, 4, -6], distance: 24 },
  },
  daylight: {
    ambient: { color: "#f4f1ea", intensity: 1.15 },
    key: { color: "#fff6e6", intensity: 2.3, position: [5, 6, 4] },
    fill: { color: "#e8eef8", intensity: 10, position: [-4, 2, 4], distance: 26 },
    rim: { color: "#ffffff", intensity: 6, position: [0, 3, -6], distance: 26 },
    hemisphere: { sky: "#eaf1fb", ground: "#7a6f5d", intensity: 0.55 },
  },
  night: {
    ambient: { color: "#7c8fc4", intensity: 0.3 },
    key: { color: "#a9c2ff", intensity: 1.35, position: [4, 3, 4] },
    fill: { color: "#2f58e6", intensity: 24, position: [-5, -1, -3], distance: 24 },
    rim: { color: "#ff4f87", intensity: 16, position: [3, 3, -5], distance: 22 },
    spark: { color: "#c6f75a", intensity: 9, position: [-4.2, 2.4, -2.4], distance: 18 },
  },
};

export function VizLighting({ preset }: { preset: VizLightingId }) {
  const rig = RIGS[preset] ?? RIGS.cinematic;
  return (
    <>
      <ambientLight color={rig.ambient.color} intensity={rig.ambient.intensity} />
      {rig.hemisphere && <hemisphereLight args={[rig.hemisphere.sky, rig.hemisphere.ground, rig.hemisphere.intensity]} />}
      <directionalLight color={rig.key.color} intensity={rig.key.intensity} position={rig.key.position} />
      <pointLight color={rig.fill.color} intensity={rig.fill.intensity} position={rig.fill.position} distance={rig.fill.distance} decay={2} />
      <pointLight color={rig.rim.color} intensity={rig.rim.intensity} position={rig.rim.position} distance={rig.rim.distance} decay={2} />
      {rig.spark && (
        <pointLight color={rig.spark.color} intensity={rig.spark.intensity} position={rig.spark.position} distance={rig.spark.distance} decay={2} />
      )}
    </>
  );
}

/** Point-light intensities above assume the physically-correct decay of three r155+. */
export const LIGHTING_DEFAULTS = RIGS;
