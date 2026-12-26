"use client";

/**
 * Machined command-deck base used under the 3D instruments.
 * A procedurally textured metal deck (concentric grooves, radial seams, service
 * ticks, palette-lit channels), a brushed outer rim, a skirt wall, a soft
 * under-rim light and calibrated tick marks.
 */
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { VizPalette } from "@/lib/viz/types";
import { makeDeckTextures } from "./textures";

export function CommandDeck({
  radius,
  y,
  palette,
  rings = [],
  tickRadius,
  tickCount = 72,
  tickColor,
  tickOpacity = 0.28,
  skirt = true,
  innerRadius = 0,
}: {
  radius: number;
  y: number;
  palette: VizPalette;
  rings?: number[];
  tickRadius?: number;
  tickCount?: number;
  tickColor?: string;
  tickOpacity?: number;
  skirt?: boolean;
  innerRadius?: number;
}) {
  const tex = useMemo(() => makeDeckTextures({ accent: palette.accent, cool: palette.cool }, 1024), [palette.accent, palette.cool]);
  useEffect(() => () => tex?.dispose(), [tex]);

  const ticksRef = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    const mesh = ticksRef.current;
    if (!mesh || tickRadius === undefined) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    for (let i = 0; i < tickCount; i += 1) {
      const a = (i / tickCount) * Math.PI * 2;
      const long = i % 4 === 0;
      p.set(Math.cos(a) * tickRadius, y + 0.055, Math.sin(a) * tickRadius);
      s.set(long ? 1.7 : 1, long ? 2.5 : 1.1, long ? 1.7 : 1);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, [tickRadius, tickCount, y]);

  const rimTube = Math.max(0.016, radius * 0.0085);
  return (
    <group>
      {/* Main deck: textured satin metal disc */}
      <mesh position={[0, y, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        {innerRadius > 0 ? <ringGeometry args={[innerRadius, radius, 128]} /> : <circleGeometry args={[radius, 128]} />}
        <meshPhysicalMaterial
          map={tex?.map ?? null}
          bumpMap={tex?.bump ?? null}
          bumpScale={0.03}
          color={tex ? "#aeb9d2" : "#05080f"}
          metalness={0.74}
          roughness={0.4}
          clearcoat={0.4}
          clearcoatRoughness={0.3}
          envMapIntensity={0.8}
        />
      </mesh>

      {/* Skirt wall under the deck edge */}
      {skirt && (
        <mesh position={[0, y - 0.065, 0]}>
          <cylinderGeometry args={[radius * 0.998, radius * 0.9, 0.13, 128, 1, true]} />
          <meshPhysicalMaterial color="#05080f" metalness={0.9} roughness={0.35} envMapIntensity={0.7} side={THREE.DoubleSide} />
        </mesh>
      )}

      {/* Machined outer rim */}
      <mesh position={[0, y + 0.006, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[radius, rimTube, 14, 192]} />
        <meshPhysicalMaterial color="#cdd7ec" metalness={0.97} roughness={0.18} clearcoat={0.6} envMapIntensity={1.6} />
      </mesh>

      {/* Light line under the rim */}
      <mesh position={[0, y - 0.028, 0]} rotation={[Math.PI / 2, 0, 0]}>
        <torusGeometry args={[radius * 1.002, rimTube * 0.42, 8, 192]} />
        <meshBasicMaterial color={palette.accent} transparent opacity={0.4} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>

      {/* Raised inner bezel */}
      <mesh position={[0, y + 0.008, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[radius * 0.855, radius * 0.875, 128]} />
        <meshPhysicalMaterial color="#1a2440" metalness={0.95} roughness={0.24} envMapIntensity={1.3} side={THREE.DoubleSide} />
      </mesh>

      {/* Guideline rings */}
      {rings.map((r) => (
        <mesh key={r} position={[0, y + 0.01, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[r, 0.0045, 6, 128]} />
          <meshBasicMaterial color={palette.cool} transparent opacity={0.2} depthWrite={false} toneMapped={false} />
        </mesh>
      ))}

      {/* Calibrated rim ticks */}
      {tickRadius !== undefined && (
        <instancedMesh ref={ticksRef} args={[undefined, undefined, tickCount]} frustumCulled={false}>
          <boxGeometry args={[0.014, 0.1, 0.014]} />
          <meshBasicMaterial color={tickColor ?? palette.cool} transparent opacity={tickOpacity} depthWrite={false} toneMapped={false} />
        </instancedMesh>
      )}
    </group>
  );
}

export default CommandDeck;
