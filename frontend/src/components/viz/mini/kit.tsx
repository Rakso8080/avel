"use client";

/**
 * Shared stage kit for the compact 3D widgets: calibrated tick rings, soft
 * dust, a polished obsidian floor and pulse particles that travel along real
 * data curves. It keeps one visual language across every compact scene.
 */
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { makeGlowTexture, seededRandom } from "@/components/viz/engine/glow";
import { buildParticleGeometry, createSoftPointsMaterial } from "@/components/viz/engine/particles";
import { CommandDeck } from "@/components/viz/engine/CommandDeck";
import type { VizPalette } from "@/lib/viz/types";

export function useGlowTexture(): THREE.Texture | null {
  const tex = useMemo(() => makeGlowTexture(128), []);
  useEffect(() => () => tex?.dispose(), [tex]);
  return tex;
}

/** Calibrated tick marks around a circle in the XZ plane. */
export function TickRing({
  radius,
  count,
  color,
  opacity,
  y = 0,
  tick = 0.09,
  longEvery = 4,
}: {
  radius: number;
  count: number;
  color: string;
  opacity: number;
  y?: number;
  tick?: number;
  longEvery?: number;
}) {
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
      const long = longEvery > 0 && i % longEvery === 0;
      p.set(Math.cos(a) * radius, y + (long ? tick * 0.22 : 0), Math.sin(a) * radius);
      s.set(long ? 1.7 : 1, long ? 2.4 : 1.1, long ? 1.7 : 1);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [radius, count, y, tick, longEvery]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count]} frustumCulled={false}>
      <boxGeometry args={[0.012, tick, 0.012]} />
      <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} toneMapped={false} />
    </instancedMesh>
  );
}

/** Soft round dust specks — depth dressing, deterministic and quiet. */
export function Dust({
  count = 90,
  seed = 9001,
  radius = 2.6,
  height = 2.8,
  y = 0.4,
  palette,
  size = 0.16,
  opacity = 0.4,
  accentMix = 0.35,
}: {
  count?: number;
  seed?: number;
  radius?: number;
  height?: number;
  y?: number;
  palette: VizPalette;
  size?: number;
  opacity?: number;
  accentMix?: number;
}) {
  const geometry = useMemo(() => {
    const rand = seededRandom(seed);
    const seeds: { p: [number, number, number]; color: string; size: number }[] = [];
    for (let i = 0; i < count; i += 1) {
      const a = rand() * Math.PI * 2;
      const r = radius * 0.45 + rand() * radius * 0.75;
      seeds.push({
        p: [Math.cos(a) * r, y + (rand() - 0.5) * height, Math.sin(a) * r],
        color: rand() > 1 - accentMix ? palette.accent : palette.cool,
        size: 0.4 + rand() * 1.3,
      });
    }
    return buildParticleGeometry(seeds);
  }, [count, seed, radius, height, y, palette.accent, palette.cool, accentMix]);
  const material = useMemo(() => createSoftPointsMaterial(size, opacity), [size, opacity]);
  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );
  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={1} />;
}

/** Command-deck stage disc (procedural machined metal, lit rim, calibrated ticks). */
export function ObsidianFloor({
  radius,
  y,
  palette,
  rings = [],
  tickRadius,
  tickCount = 72,
  tickColor,
  tickOpacity = 0.28,
  minimal = false,
}: {
  radius: number;
  y: number;
  palette: VizPalette;
  rings?: number[];
  tickRadius?: number;
  tickCount?: number;
  tickColor?: string;
  tickOpacity?: number;
  /** Quiet dark base without the machined deck (for scenes with their own slab or cloud). */
  minimal?: boolean;
}) {
  if (minimal) {
    return (
      <group>
        <mesh position={[0, y, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[radius, 96]} />
          <meshPhysicalMaterial color="#050c15" metalness={0.5} roughness={0.6} clearcoat={0.1} envMapIntensity={0.25} />
        </mesh>
        {rings.map((r) => (
          <mesh key={r} position={[0, y + 0.01, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[r, 0.0045, 6, 128]} />
            <meshBasicMaterial color={palette.cool} transparent opacity={0.18} depthWrite={false} toneMapped={false} />
          </mesh>
        ))}
      </group>
    );
  }
  return (
    <CommandDeck
      radius={radius}
      y={y}
      palette={palette}
      rings={rings}
      tickRadius={tickRadius}
      tickCount={tickCount}
      tickColor={tickColor}
      tickOpacity={tickOpacity}
    />
  );
}

export type PulseItem = {
  curve: THREE.QuadraticBezierCurve3;
  color: string;
  count: number;
  speed: number;
};

/** Soft light packets that travel along the given curves. Rebuilds when the items change. */
export function CurvePulses({
  items,
  size = 0.32,
  opacity = 1,
  active = true,
  reducedMotion = false,
  speed = 1,
}: {
  items: PulseItem[];
  size?: number;
  opacity?: number;
  active?: boolean;
  reducedMotion?: boolean;
  speed?: number;
}) {
  const phases = useMemo(() => {
    const arr: { item: number; phase: number; jitter: number; size: number }[] = [];
    items.forEach((item, idx) => {
      for (let k = 0; k < item.count; k += 1) {
        arr.push({ item: idx, phase: (k + 0.5) / item.count, jitter: 0.86 + ((k * 37) % 23) / 100, size: 0.8 + ((k * 13) % 7) / 10 });
      }
    });
    return arr;
  }, [items]);

  const geometry = useMemo(() => {
    const seeds: { p: [number, number, number]; color: string; size: number }[] = [];
    phases.forEach((p) => {
      const item = items[p.item];
      if (!item) return;
      const pt = item.curve.getPoint(p.phase);
      seeds.push({ p: [pt.x, pt.y, pt.z], color: item.color, size: p.size });
    });
    return buildParticleGeometry(seeds);
  }, [phases, items]);
  const material = useMemo(() => createSoftPointsMaterial(size, opacity), [size, opacity]);
  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );

  const elapsed = useRef(0);
  useFrame((_, delta) => {
    if (!active || reducedMotion || phases.length === 0) return;
    elapsed.current += Math.min(delta, 0.05) * speed;
    const attr = geometry.getAttribute("position") as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    const tmp = new THREE.Vector3();
    for (let i = 0; i < phases.length; i += 1) {
      const p = phases[i];
      const item = items[p.item];
      if (!item) continue;
      let u = (p.phase + elapsed.current * item.speed * p.jitter) % 1;
      if (u < 0) u += 1;
      item.curve.getPoint(u, tmp);
      arr[i * 3] = tmp.x;
      arr[i * 3 + 1] = tmp.y;
      arr[i * 3 + 2] = tmp.z;
    }
    attr.needsUpdate = true;
  });

  if (phases.length === 0) return null;
  return <points geometry={geometry} material={material} frustumCulled={false} renderOrder={6} />;
}

/** Crisp in-scene pill label drawn on a canvas texture (always faces the camera). */
export function makePillTexture(text: string, color: string): { texture: THREE.CanvasTexture; aspect: number } | null {
  if (typeof document === "undefined") return null;
  try {
    const probe = document.createElement("canvas").getContext("2d");
    if (!probe) return null;
    const fontSize = 26;
    const padX = 20;
    const dot = 9;
    const gap = 9;
    const h = 54;
    const font = `600 ${fontSize}px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif`;
    probe.font = font;
    const textW = Math.ceil(probe.measureText(text).width);
    const w = Math.ceil(padX * 2 + dot + gap + textW);
    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = w * scale;
    canvas.height = h * scale;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.scale(scale, scale);
    const r = (h - 4) / 2;
    const x0 = 2;
    const y0 = 2;
    const rw = w - 4;
    const rh = h - 4;
    ctx.beginPath();
    ctx.moveTo(x0 + r, y0);
    ctx.arcTo(x0 + rw, y0, x0 + rw, y0 + rh, r);
    ctx.arcTo(x0 + rw, y0 + rh, x0, y0 + rh, r);
    ctx.arcTo(x0, y0 + rh, x0, y0, r);
    ctx.arcTo(x0, y0, x0 + rw, y0, r);
    ctx.closePath();
    ctx.fillStyle = "rgba(6,15,26,0.9)";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "rgba(255,255,255,0.34)";
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(padX + dot / 2, h / 2, dot / 2, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.font = font;
    ctx.fillStyle = "#f3f8fc";
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    ctx.fillText(text, padX + dot + gap, h / 2 + 1);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    texture.needsUpdate = true;
    return { texture, aspect: w / h };
  } catch {
    return null;
  }
}

export function PillSprite({
  text,
  color,
  position,
  height = 0.17,
  opacity = 1,
}: {
  text: string;
  color: string;
  position: [number, number, number];
  height?: number;
  opacity?: number;
}) {
  const data = useMemo(() => makePillTexture(text, color), [text, color]);
  useEffect(() => () => data?.texture.dispose(), [data]);
  if (!data) return null;
  return (
    <sprite position={position} scale={[height * data.aspect, height, 1]} renderOrder={9}>
      <spriteMaterial map={data.texture} transparent opacity={opacity} depthWrite={false} depthTest={false} toneMapped={false} />
    </sprite>
  );
}

/** Thin two-tone nebula glow behind a compact stage. */
export function StageGlow({
  glowTex,
  palette,
  coolPos = [0, 0.7, -5.0],
  coolScale = 13,
  accentPos = [0, 0.5, -4.8],
  accentScale = 6.2,
}: {
  glowTex: THREE.Texture | null;
  palette: VizPalette;
  coolPos?: [number, number, number];
  coolScale?: number;
  accentPos?: [number, number, number];
  accentScale?: number;
}) {
  if (!glowTex) return null;
  return (
    <>
      <sprite position={coolPos} scale={[coolScale, coolScale * 0.72, 1]} renderOrder={-4}>
        <spriteMaterial map={glowTex} color={palette.cool} transparent opacity={0.11} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </sprite>
      <sprite position={accentPos} scale={[accentScale, accentScale, 1]} renderOrder={-4}>
        <spriteMaterial map={glowTex} color={palette.accent} transparent opacity={0.075} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </sprite>
    </>
  );
}
