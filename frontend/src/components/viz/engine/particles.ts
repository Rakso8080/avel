"use client";

/**
 * Shared particle and flow materials for the 3D scenes.
 *
 *  - soft round particles (custom shader instead of square GL points)
 *  - flowing tubes: a gradient "head" travels along TubeGeometry uv.x so every
 *    link, arc or data path reads as a moving connection rather than a static line
 *  - all materials can share one clock uniform, so a scene updates time once
 */
import * as THREE from "three";

export type FlowClock = { value: number };

export function createFlowClock(): FlowClock {
  return { value: 0 };
}

/* ── Soft round particles ─────────────────────────────────────────────────── */

const SOFT_POINTS_VERT = /* glsl */ `
  attribute vec3 aColor;
  attribute float aSize;
  uniform float uSize;
  varying vec3 vColor;
  void main() {
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = uSize * max(aSize, 0.05) * (150.0 / max(0.25, -mv.z));
    gl_Position = projectionMatrix * mv;
  }
`;

const SOFT_POINTS_FRAG = /* glsl */ `
  uniform float uOpacity;
  varying vec3 vColor;
  void main() {
    vec2 p = gl_PointCoord - 0.5;
    float d = length(p);
    float core = smoothstep(0.5, 0.0, d);
    if (core < 0.01) discard;
    float glow = pow(core, 3.0);
    float alpha = (core * 0.32 + glow * 0.9) * uOpacity;
    gl_FragColor = vec4(vColor * (0.82 + glow * 1.5), alpha);
  }
`;

export function createSoftPointsMaterial(size = 0.07, opacity = 0.95): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uSize: { value: size }, uOpacity: { value: opacity } },
    vertexShader: SOFT_POINTS_VERT,
    fragmentShader: SOFT_POINTS_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

export type ParticleSeed = { p: [number, number, number]; color: string; size?: number };

/** Build a geometry with position + aColor + aSize attributes for soft point materials. */
export function buildParticleGeometry(seeds: ParticleSeed[]): THREE.BufferGeometry {
  const pos = new Float32Array(seeds.length * 3);
  const col = new Float32Array(seeds.length * 3);
  const siz = new Float32Array(seeds.length);
  const c = new THREE.Color();
  seeds.forEach((s, i) => {
    pos[i * 3] = s.p[0];
    pos[i * 3 + 1] = s.p[1];
    pos[i * 3 + 2] = s.p[2];
    c.set(s.color);
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
    siz[i] = s.size ?? 1;
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("aColor", new THREE.BufferAttribute(col, 3));
  g.setAttribute("aSize", new THREE.BufferAttribute(siz, 1));
  return g;
}

/* ── Flowing tube shader ──────────────────────────────────────────────────── */

const FLOW_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FLOW_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uSpeed;
  uniform float uBase;
  uniform float uPulse;
  uniform float uOpacity;
  uniform float uRepeat;
  uniform vec3 uColor;
  varying vec2 vUv;
  void main() {
    // uv.x runs along the tube (0 = source, 1 = target)
    float t = fract(vUv.x * uRepeat - uTime * uSpeed);
    float head = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.08, 0.34, t));
    float tail = smoothstep(0.0, 0.06, vUv.x) * (1.0 - smoothstep(0.94, 1.0, vUv.x));
    float alpha = (uBase + uPulse * head) * tail * uOpacity;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(uColor * (0.78 + head * 1.9), alpha);
  }
`;

export type FlowMaterialOptions = {
  base?: number;
  pulse?: number;
  speed?: number;
  opacity?: number;
  repeat?: number;
};

/** Animated tube material. Pass a shared clock so one uniform update animates every link. */
export function createFlowMaterial(clock: FlowClock, color: string, opts: FlowMaterialOptions = {}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: clock as unknown as { value: number },
      uSpeed: { value: opts.speed ?? 0.16 },
      uBase: { value: opts.base ?? 0.16 },
      uPulse: { value: opts.pulse ?? 0.6 },
      uOpacity: { value: opts.opacity ?? 1 },
      uRepeat: { value: opts.repeat ?? 1.4 },
      uColor: { value: new THREE.Color(color) },
    },
    vertexShader: FLOW_VERT,
    fragmentShader: FLOW_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/* ── Round star dust (per-point size + soft glow) ─────────────────────────── */

const STARS_VERT = /* glsl */ `
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aPhase;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uTwinkle;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vColor = aColor;
    float tw = 1.0 - uTwinkle + uTwinkle * (0.72 + 0.28 * sin(uTime * 0.9 + aPhase));
    vAlpha = tw;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uPixelRatio * (1.0 + 0.25 * tw);
    gl_Position = projectionMatrix * mv;
  }
`;

const STARS_FRAG = /* glsl */ `
  uniform float uOpacity;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 p = gl_PointCoord - 0.5;
    float d = length(p);
    float core = smoothstep(0.5, 0.0, d);
    if (core < 0.02) discard;
    float alpha = (pow(core, 2.2) * 0.85 + core * 0.15) * vAlpha * uOpacity;
    // Keep stars below the bloom luminance threshold so they stay crisp points.
    gl_FragColor = vec4(vColor, min(alpha, 0.5));
  }
`;

export type StarSeed = { p: [number, number, number]; color: string; size: number; phase: number };

/** Soft, size-varied starfield material (positions in world units on a far sphere). */
export function createStarMaterial(timeUniform: { value: number }, pixelRatio: number, opacity = 0.9): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: timeUniform as unknown as { value: number },
      uPixelRatio: { value: pixelRatio },
      uTwinkle: { value: 0.35 },
      uOpacity: { value: opacity },
    },
    vertexShader: STARS_VERT,
    fragmentShader: STARS_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

export function buildStarGeometry(stars: StarSeed[]): THREE.BufferGeometry {
  const pos = new Float32Array(stars.length * 3);
  const col = new Float32Array(stars.length * 3);
  const siz = new Float32Array(stars.length);
  const pha = new Float32Array(stars.length);
  const c = new THREE.Color();
  stars.forEach((s, i) => {
    pos[i * 3] = s.p[0];
    pos[i * 3 + 1] = s.p[1];
    pos[i * 3 + 2] = s.p[2];
    c.set(s.color);
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
    siz[i] = s.size;
    pha[i] = s.phase;
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("aColor", new THREE.BufferAttribute(col, 3));
  g.setAttribute("aSize", new THREE.BufferAttribute(siz, 1));
  g.setAttribute("aPhase", new THREE.BufferAttribute(pha, 1));
  return g;
}
