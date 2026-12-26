"use client";

/**
 * Cinematic finishing layer shared by every 3D scene.
 *
 *  - Backdrop: deep procedural environment dome rendered in WebGL, tinted by
 *    the active palette (no external assets, no CSS dependency).
 *  - PostFX: controlled bloom, soft vignette, fine film grain and ACES tone
 *    mapping. Optional shallow depth of field for hero scenes.
 */
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { EffectComposer, Bloom, Vignette, Noise, ToneMapping, DepthOfField } from "@react-three/postprocessing";
import { BlendFunction, ToneMappingMode } from "postprocessing";
import type { VizPalette } from "@/lib/viz/types";

/* ── Environment dome ─────────────────────────────────────────────────────── */

const BACKDROP_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const BACKDROP_FRAG = /* glsl */ `
  uniform vec3 uCool;
  uniform vec3 uAccent;
  uniform vec3 uBase;
  varying vec3 vDir;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  void main() {
    vec3 d = normalize(vDir);
    float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 col = mix(uBase * 0.22, uBase, smoothstep(0.0, 0.60, h));
    // Low haze band at the horizon: kept dark so the stage instruments own the frame.
    float band = exp(-pow((d.y + 0.05) * 3.6, 2.0));
    float facing = smoothstep(-0.78, 0.40, -d.z);
    col += uCool * band * (0.009 + 0.024 * facing);
    // Thin observatory horizon line behind the stage.
    float hair = exp(-pow((d.y + 0.015) * 46.0, 2.0));
    col += mix(uCool, uAccent, 0.3) * hair * 0.075 * facing;
    // Second accent pool (violet / pink) low on one side gives the void direction.
    float side = exp(-pow((d.x + 0.46) * 1.9, 2.0)) * exp(-pow((d.y - 0.08) * 2.6, 2.0));
    col += uAccent * side * 0.014;
    // Faint upper cooling tint so the ceiling is never pure black.
    col += uCool * 0.007 * smoothstep(0.5, 1.0, h);
    // Star field baked onto the dome (lat / long lattice, no animation cost).
    float lon = atan(d.z, d.x) / 6.2831853 + 0.5;
    float lat = asin(clamp(d.y, -1.0, 1.0)) / 3.14159265 + 0.5;
    vec2 g = vec2(lon * 1500.0, lat * 760.0);
    vec2 id = floor(g);
    vec2 f = fract(g) - 0.5;
    float rnd = hash21(id);
    float jitter = length(f + (vec2(hash21(id + 1.3), hash21(id + 2.7)) - 0.5) * 0.5);
    float star = step(0.972, rnd) * smoothstep(0.40, 0.0, jitter);
    float bright = 0.3 + 0.7 * hash21(id + 5.1);
    col += vec3(0.80, 0.88, 1.0) * star * bright * 0.60 * (0.45 + 0.55 * smoothstep(0.15, 0.7, h));
    // Soft accent nebula upper-right, kept very low so data stays dominant.
    float neb = exp(-pow((d.x - 0.35) * 1.8, 2.0)) * exp(-pow((d.y - 0.42) * 2.2, 2.0)) * smoothstep(0.0, 0.6, -d.z);
    col += uAccent * neb * 0.012;
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function Backdrop({ palette, radius = 70 }: { palette: VizPalette; radius?: number }) {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: BACKDROP_VERT,
        fragmentShader: BACKDROP_FRAG,
        uniforms: {
          uCool: { value: new THREE.Color(palette.cool) },
          uAccent: { value: new THREE.Color(palette.accent) },
          uBase: { value: new THREE.Color("#02040c") },
        },
        side: THREE.BackSide,
        depthWrite: false,
        depthTest: false,
        toneMapped: false,
      }),
    [palette.cool, palette.accent],
  );
  useEffect(() => () => material.dispose(), [material]);
  return (
    <mesh material={material} renderOrder={-50} frustumCulled={false} raycast={() => null}>
      <sphereGeometry args={[radius, 32, 20]} />
    </mesh>
  );
}

/* ── Post-processing ──────────────────────────────────────────────────────── */

export type PostFXOptions = {
  bloom?: number;
  threshold?: number;
  radius?: number;
  vignette?: number;
  grain?: number;
  /** Subtle shallow depth of field. Use only on hero scenes. */
  dof?: boolean;
  /** Distance from the camera to the focal plane, in world units. */
  focus?: number;
};

export function PostFX({
  bloom = 0.5,
  threshold = 0.72,
  radius = 0.62,
  vignette = 0.5,
  grain = 0.026,
  dof = false,
  focus = 6,
}: PostFXOptions) {
  const effects = [
    dof ? (
      <DepthOfField key="dof" focusDistance={focus} focalLength={0.022} bokehScale={0.7} />
    ) : null,
    <Bloom key="bloom" mipmapBlur intensity={bloom} luminanceThreshold={threshold} luminanceSmoothing={0.24} radius={radius} />,
    <Vignette key="vig" eskil={false} offset={0.22} darkness={vignette} />,
    <Noise key="grain" premultiply={false} opacity={grain} blendFunction={BlendFunction.OVERLAY} />,
    <ToneMapping key="tm" mode={ToneMappingMode.ACES_FILMIC} />,
  ].filter(Boolean);

  return (
    <EffectComposer multisampling={0} enableNormalPass={false}>
      {effects}
    </EffectComposer>
  );
}

export default PostFX;
