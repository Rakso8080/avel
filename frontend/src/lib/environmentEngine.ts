/**
 * Avel Liquid Glass Engine — one shared WebGL2 renderer.
 *
 * Layer 1: the selected environment background (solid, gradient, compressed
 *          wallpaper, animated light field, or cinematic shader scene). It is
 *          rendered into an offscreen texture so the glass can sample it.
 * Layer 2: refractive glass panes drawn at the screen rectangles of page
 *          cards. The pane shader bends (refraction), blurs, tints, shades and
 *          lights the background behind each card, and reacts to the pointer.
 *
 * The DOM text sits above the canvas, so text is never distorted. When WebGL2
 * is missing, too slow or blocked, the provider falls back to CSS glass.
 */

import type { BackgroundConfig, EnvironmentConfig, GlassConfig, AppearanceConfig } from "./environment";
import { PALETTES, ANIMATED_OPTIONS, SCENE_OPTIONS, hexToRgb, glassTintMix } from "./environment";

type Vec3 = [number, number, number];
type Vec2 = [number, number];

export interface EnginePane {
  docX: number;
  docY: number;
  w: number;
  h: number;
  radius: number;
  seed: number;
}

export type PaneProvider = () => EnginePane[];

const MAX_PANES = 72;
const TRANSITION_MS = 700;

/* ── Shader sources ───────────────────────────────────────────────────────── */

const FULLSCREEN_VS = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const NOISE_GLSL = `
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return s;
}
`;

const BG_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform vec2 u_res;
uniform float u_time;
uniform int u_kind;
uniform int u_mode;
uniform float u_speed;
uniform float u_intensity;
uniform vec3 u_c1;
uniform vec3 u_c2;
uniform vec3 u_c3;
uniform vec3 u_c4;
uniform vec4 u_stops;
uniform int u_count;
uniform float u_angle;
uniform int u_hasTex;
uniform float u_aspectImg;
uniform vec4 u_texParams;
uniform vec4 u_imgAdj;
uniform vec3 u_overlay;
uniform float u_overlayA;
uniform vec4 u_adjust;
uniform float u_grain;
uniform vec2 u_pointer;
uniform float u_pointerAmt;
uniform sampler2D u_tex;
${NOISE_GLSL}

vec3 gradientColor(vec2 p) {
  float t;
  if (u_mode == 1) {
    t = clamp(length(p - 0.5) * 1.5 * (0.85 + 0.3 * u_intensity), 0.0, 1.0);
  } else {
    float a = radians(u_angle);
    vec2 dir = vec2(sin(a), cos(a));
    t = clamp(0.5 + dot(p - 0.5, dir), 0.0, 1.0);
  }
  vec3 col = u_c1;
  for (int i = 1; i < 4; i++) {
    if (i >= u_count) break;
    float prev = i == 1 ? u_stops.x : (i == 2 ? u_stops.y : u_stops.z);
    float cur = i == 1 ? u_stops.y : (i == 2 ? u_stops.z : u_stops.w);
    vec3 cc = i == 1 ? u_c2 : (i == 2 ? u_c3 : u_c4);
    float f = clamp((t - prev) / max(cur - prev, 0.0001), 0.0, 1.0);
    col = mix(col, cc, f);
  }
  return col;
}

vec3 imageColor(vec2 p) {
  float sa = u_res.x / max(u_res.y, 1.0);
  float ia = max(u_aspectImg, 0.01);
  vec2 fit = vec2(1.0);
  if (u_mode == 0) {
    if (sa > ia) fit = vec2(sa / ia, 1.0); else fit = vec2(1.0, ia / sa);
  } else {
    if (sa > ia) fit = vec2(1.0, ia / sa); else fit = vec2(sa / ia, 1.0);
  }
  vec2 q = p - 0.5;
  q.x += (u_texParams.x - 0.5) * 0.55;
  q.y += (u_texParams.y - 0.5) * 0.55;
  vec2 uv = q / (fit * max(u_texParams.z, 0.4)) + 0.5;
  float outside = (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) ? 1.0 : 0.0;
  float blur = u_texParams.w * 0.05;
  vec3 c = vec3(0.0);
  if (blur < 0.0008) {
    c = texture(u_tex, clamp(uv, 0.0, 1.0)).rgb;
  } else {
    for (int i = 0; i < 9; i++) {
      float ang = float(i) * 0.6981317;
      float rr = blur * (0.35 + 0.65 * float(i) / 9.0);
      c += texture(u_tex, clamp(uv + vec2(cos(ang), sin(ang)) * rr, 0.0, 1.0)).rgb;
    }
    c /= 9.0;
  }
  c = (c - 0.5) * u_imgAdj.y + 0.5;
  c *= u_imgAdj.x;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, u_imgAdj.z);
  vec3 base = u_c1;
  return mix(base, c, u_imgAdj.w * (1.0 - outside));
}

vec3 animatedColor(vec2 p) {
  float aspect = u_res.x / max(u_res.y, 1.0);
  vec2 q = vec2((p.x - 0.5) * aspect, p.y);
  vec2 qc = vec2((p.x - 0.5) * aspect, p.y - 0.5);
  float t = u_time * (0.25 + u_speed * 1.1);
  vec3 base = u_c4;
  vec3 col = base;
  float I = u_intensity;
  if (u_mode == 0) {
    float n1 = fbm(vec2(q.x * 1.5 + t * 0.16, q.y * 1.1 - t * 0.11) + 3.7);
    float n2 = fbm(vec2(q.x * 2.1 - t * 0.12, q.y * 1.5 + t * 0.15) + 11.3);
    float c1 = 0.5 + 0.5 * sin(q.x * 2.8 + n1 * 5.2 + t * 0.55);
    float c2 = 0.5 + 0.5 * sin(q.x * 4.1 - n2 * 4.6 - t * 0.4 + 1.9);
    float vert = exp(-pow((q.y - (0.74 + 0.12 * (n1 - 0.5))) * 2.1, 2.0));
    float vert2 = exp(-pow((q.y - (0.62 + 0.22 * (n2 - 0.5))) * 2.6, 2.0));
    col += u_c1 * pow(c1, 3.0) * vert * 0.62 * I;
    col += u_c2 * pow(c2, 3.5) * vert2 * 0.5 * I;
    col += u_c3 * c1 * vert * 0.24 * I * (0.5 + 0.5 * n2);
    col += u_c1 * 0.05 * I * (1.0 - q.y);
  } else if (u_mode == 1) {
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      vec2 center = vec2(sin(t * 0.5 + fi * 2.1) * 0.42 * aspect * 0.6, sin(t * 0.37 + fi * 1.7 + 1.3) * 0.3);
      center += u_pointer * 0.06 * (fi + 1.0) * u_pointerAmt;
      float d = length(qc - center);
      float f = exp(-d * d * (3.2 - fi * 0.5));
      vec3 cc = i == 0 ? u_c1 : (i == 1 ? u_c2 : u_c3);
      col += cc * f * (0.42 - fi * 0.07) * I;
    }
    float veil = fbm(q * 1.6 + vec2(t * 0.1, -t * 0.08));
    col *= 0.82 + 0.36 * veil;
  } else if (u_mode == 2) {
    vec2 w = p + 0.08 * vec2(sin(t * 0.4 + p.y * 2.4), cos(t * 0.33 + p.x * 2.8));
    vec3 tl = u_c1;
    vec3 tr = u_c2;
    vec3 bl = u_c3;
    vec3 br = base + u_c1 * 0.12;
    vec3 top = mix(tl, tr, smoothstep(0.1, 0.9, w.x + 0.12 * sin(t * 0.5)));
    vec3 bot = mix(bl, br, smoothstep(0.1, 0.9, w.x - 0.12 * cos(t * 0.4)));
    vec3 g = mix(bot, top, smoothstep(0.05, 0.95, w.y));
    col = mix(base, g, 0.16 + 0.26 * I);
    col += (u_c1 + u_c2) * 0.03 * I;
  } else if (u_mode == 3) {
    for (int i = 0; i < 4; i++) {
      float fi = float(i);
      float y = 0.2 + fi * 0.16 + 0.035 * sin(q.x * 1.3 + t * 0.5 + fi * 1.6);
      float band = exp(-pow((q.y - y) * 26.0, 2.0));
      float glow = exp(-pow((q.y - y) * 5.0, 2.0));
      vec3 cc = i == 0 ? u_c1 : (i == 1 ? u_c2 : (i == 2 ? u_c3 : u_c1));
      col += cc * (band * 0.32 + glow * 0.1) * I * (0.55 + 0.15 * fi);
    }
    col += u_c2 * 0.06 * I * smoothstep(0.3, 1.0, q.y);
  } else {
    col += u_c1 * exp(-dot(qc, qc) * 2.4) * 0.24 * I;
    vec2 gq = qc - vec2(0.18 * aspect, 0.1);
    col += u_c2 * exp(-dot(gq, gq) * 5.0) * 0.12 * I;
    vec2 sp = vec2(q.x, q.y) * 22.0;
    sp.y += t * 0.15;
    float star = 0.0;
    for (int i = 0; i < 2; i++) {
      vec2 cell = floor(sp + float(i) * 0.5);
      vec2 f = fract(sp + float(i) * 0.5) - 0.5;
      float h = hash21(cell + float(i) * 17.0);
      vec2 off = (vec2(fract(h * 13.7), fract(h * 71.3)) - 0.5) * 0.6;
      float d = length(f - off);
      float tw = 0.6 + 0.4 * sin(u_time * (0.6 + u_speed * 2.0) + h * 40.0);
      star += smoothstep(0.085, 0.0, d) * step(0.72, h) * tw * (0.5 + 0.5 * h);
    }
    col += mix(u_c2, u_c3, 0.4) * star * 0.9 * I;
  }
  return col;
}

vec3 sceneColor(vec2 p) {
  float aspect = u_res.x / max(u_res.y, 1.0);
  vec2 qc = vec2((p.x - 0.5) * aspect, p.y - 0.5);
  vec2 q = vec2((p.x - 0.5) * aspect, p.y);
  float t = u_time * (0.2 + u_speed * 1.2);
  vec3 base = u_c4;
  vec3 col = base;
  float I = u_intensity;
  vec2 par = u_pointer * u_pointerAmt;
  if (u_mode == 0) {
    float horizon = 0.56;
    vec2 sp = vec2((p.x - 0.5) * aspect, p.y - horizon);
    col = base + u_c3 * 0.10 * I * smoothstep(0.15, 1.0, p.y) * 0.7;
    col += u_c1 * exp(-abs(sp.y) * 30.0) * 0.22 * I;
    col += u_c2 * exp(-abs(sp.y + 0.02) * 80.0) * 0.16 * I;
    if (sp.y < 0.0) {
      float d = -sp.y + 0.035;
      float persp = 1.0 / d;
      vec2 wv = vec2(sp.x * persp * 0.16, persp * 0.09 + t * 0.35);
      float n1 = fbm(wv * 1.3 + par * 0.3);
      float n2 = fbm(wv * 2.6 - vec2(t * 0.2, 0.0) + 4.0);
      float fade = smoothstep(0.0, 0.05, -sp.y);
      vec3 water = base * (0.75 + 0.35 * smoothstep(0.38, 0.0, -sp.y));
      water += u_c3 * 0.10 * I * (n1 - 0.35) * fade;
      float glint = pow(max(n2 - 0.48, 0.0) * 2.4, 3.0);
      water += u_c1 * glint * 0.55 * I * fade;
      water += u_c2 * pow(max(n1 - 0.55, 0.0) * 2.0, 2.0) * 0.35 * I * fade;
      col = mix(col, water, fade);
    }
  } else if (u_mode == 1) {
    col = base + u_c3 * 0.06 * I * (0.5 + 0.5 * p.y);
    vec2 gq = qc - vec2(0.12 * aspect, 0.12);
    col += u_c1 * 0.07 * I * exp(-dot(gq, gq) * 2.0);
    for (int i = 0; i < 5; i++) {
      float fi = float(i);
      vec2 c = vec2(
        sin(t * (0.35 + fi * 0.07) + fi * 2.3) * 0.32 * aspect + (fi - 2.0) * 0.11 * aspect,
        0.12 * sin(t * 0.45 + fi * 1.9) + (fi - 2.0) * 0.085
      );
      c += par * (0.03 + fi * 0.012);
      float r = 0.11 + 0.055 * fract(fi * 0.37 + 0.21);
      vec2 d = qc - c;
      float dist = length(d);
      if (dist < r) {
        float z = sqrt(max(1.0 - (dist * dist) / (r * r), 0.0));
        vec2 n2 = d / r;
        vec3 inside = mix(u_c1, u_c2, clamp(0.5 + n2.x * 0.9 + 0.25 * n2.y, 0.0, 1.0));
        inside = mix(base, inside, 0.34 + 0.2 * z);
        inside += u_c3 * 0.10 * I * z;
        float rim = pow(1.0 - z, 2.6);
        inside += mix(u_c1, vec3(1.0), 0.55) * rim * 0.55 * (0.55 + 0.45 * I);
        vec2 lightDir = normalize(vec2(-0.45, 0.55) + par * 0.25);
        float spec = pow(max(dot(n2, lightDir), 0.0), 26.0);
        inside += vec3(1.0) * spec * 0.75;
        inside += u_c2 * pow(max(-n2.y, 0.0), 3.0) * 0.3 * (1.0 - z * 0.5);
        float aa = smoothstep(r, r - 0.006, dist);
        col = mix(col, inside, aa * 0.92);
      }
    }
  } else if (u_mode == 2) {
    vec2 sp = vec2(q.x, p.y) * 26.0;
    float star = 0.0;
    for (int i = 0; i < 2; i++) {
      vec2 cell = floor(sp + float(i) * 0.5);
      vec2 f = fract(sp + float(i) * 0.5) - 0.5;
      float h = hash21(cell + float(i) * 23.0);
      float d = length(f - (vec2(fract(h * 17.1), fract(h * 91.7)) - 0.5) * 0.5);
      star += smoothstep(0.07, 0.0, d) * step(0.8, h) * (0.5 + 0.5 * sin(u_time * 0.5 + h * 30.0));
    }
    col = base + mix(u_c2, u_c3, 0.5) * star * 0.55 * I;
    col += u_c3 * 0.07 * I * smoothstep(0.15, 0.95, p.y + par.y * 0.1);
    vec2 pc = vec2(-0.28 * aspect, -0.92) + par * 0.05;
    float R = 0.98;
    vec2 pd = qc - pc;
    float plen = length(pd);
    float limb = plen - R;
    vec2 rc = qc - (pc + vec2(0.0, R - 0.02));
    float tilt = -0.28;
    vec2 rr = vec2(rc.x * cos(tilt) - rc.y * sin(tilt), rc.x * sin(tilt) + rc.y * cos(tilt));
    float ringD = length(vec2(rr.x, rr.y / 0.22));
    float ring = smoothstep(0.035, 0.0, abs(ringD - (1.05 + 0.03 * sin(t * 0.3))));
    float ringGap = 0.55 + 0.45 * sin(ringD * 180.0 + t * 0.6);
    vec3 ringCol = mix(u_c1, u_c2, smoothstep(0.9, 1.14, ringD));
    float back = smoothstep(-0.02, 0.06, rr.y);
    col += ringCol * ring * ringGap * 0.6 * I * back * 0.55;
    if (limb < 0.0) {
      vec3 planet = base * 0.65 + u_c3 * 0.08 * I * (0.4 + 0.6 * smoothstep(-0.9, 0.0, limb));
      float band = 0.5 + 0.5 * sin(limb * 42.0 + pd.x * 9.0 + t * 0.2);
      planet += u_c1 * 0.06 * I * band * (0.3 + 0.7 * smoothstep(-0.7, 0.0, limb));
      col = mix(col, planet, smoothstep(0.02, -0.02, limb));
    }
    col += mix(u_c1, u_c2, 0.4) * exp(-abs(limb) * 46.0) * 0.5 * I;
    col += mix(u_c1, vec3(1.0), 0.4) * ring * ringGap * 0.7 * I * (1.0 - back) * smoothstep(0.0, 0.04, rr.y + 0.02);
  } else if (u_mode == 3) {
    col = base + u_c3 * 0.05 * I * smoothstep(0.0, 1.0, p.y);
    for (int i = 0; i < 6; i++) {
      float fi = float(i);
      float y = 0.12 + fi * 0.14 + 0.022 * sin(t * 0.4 + fi * 1.3 + par.y * 0.6);
      float d = p.y - y + 0.005 * sin(q.x * 2.2 + t * 0.3 + fi);
      float line = exp(-pow(d * 95.0, 2.0));
      float fill = smoothstep(0.0, 0.16, -d) * smoothstep(0.5, 0.1, -d);
      vec3 cc = (i == 0 || i == 3) ? u_c1 : ((i == 1 || i == 4) ? u_c2 : u_c3);
      col += cc * (line * 0.5 + fill * 0.10) * I * (0.55 + 0.1 * fi);
    }
    col += u_c1 * 0.08 * I * exp(-dot(qc, qc) * 2.2);
  } else {
    vec2 nq = vec2(q.x, p.y - 0.5) + par * 0.04;
    float n1 = fbm(nq * 1.7 + vec2(t * 0.08, -t * 0.05));
    float n2 = fbm(nq * 2.6 + n1 * 1.6 + vec2(7.3 + t * 0.04, 2.1));
    float n3 = fbm(nq * 4.2 - n2 * 1.2 + 13.7);
    col = base;
    col += u_c1 * pow(max(n1, 0.0), 2.2) * 0.68 * I;
    col += u_c2 * pow(max(n2, 0.0), 2.6) * 0.5 * I;
    col += u_c3 * pow(max(n3 * n1 * 2.0, 0.0), 1.8) * 0.4 * I;
    vec2 sp = vec2(q.x, p.y) * 24.0;
    float star = 0.0;
    for (int i = 0; i < 2; i++) {
      vec2 cell = floor(sp + float(i) * 0.5);
      vec2 f = fract(sp + float(i) * 0.5) - 0.5;
      float h = hash21(cell + float(i) * 11.0);
      float d = length(f - (vec2(fract(h * 19.3), fract(h * 87.1)) - 0.5) * 0.55);
      star += smoothstep(0.075, 0.0, d) * step(0.78, h);
    }
    col += vec3(0.85, 0.9, 1.0) * star * 0.7 * (0.4 + 0.6 * I);
  }
  return col;
}

void main() {
  vec2 p = vUv;
  vec3 col;
  if (u_kind == 1) col = gradientColor(p);
  else if (u_kind == 2) col = u_hasTex == 1 ? imageColor(p) : u_c1;
  else if (u_kind == 3) col = animatedColor(p);
  else if (u_kind == 4) col = sceneColor(p);
  else col = u_c1;

  if (u_kind == 2) col = mix(col, u_overlay, u_overlayA);

  col *= u_adjust.x;
  col = (col - 0.5) * u_adjust.y + 0.5;
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, u_adjust.z);

  vec2 vc = (vUv - 0.5) * vec2(1.0 + (u_res.x / max(u_res.y, 1.0) - 1.0) * 0.35, 1.0);
  float vig = smoothstep(0.32, 0.92, length(vc));
  col *= 1.0 - vig * u_adjust.w * 0.78;

  float g = hash21(gl_FragCoord.xy + floor(u_time * 12.0) * 1.7);
  col += (g - 0.5) * u_grain;

  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

const BLIT_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D u_tex;
uniform sampler2D u_texB;
uniform float u_mix;
void main() {
  vec3 a = texture(u_tex, vUv).rgb;
  if (u_mix <= 0.0001) {
    outColor = vec4(a, 1.0);
    return;
  }
  vec3 b = texture(u_texB, vUv).rgb;
  outColor = vec4(mix(a, b, u_mix), 1.0);
}`;

const BLUR_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D u_tex;
uniform vec2 u_texel;
uniform float u_radius;
void main() {
  vec3 c = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float ang = float(i) * 0.785398;
    float rr = (0.35 + 0.65 * float(i + 1) / 8.0) * u_radius;
    c += texture(u_tex, vUv + vec2(cos(ang), sin(ang)) * u_texel * rr).rgb;
  }
  outColor = vec4(c / 8.0, 1.0);
}`;

const PANE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec4 a_rect;
layout(location = 1) in float a_radius;
layout(location = 2) in vec4 a_geo;
layout(location = 3) in vec4 a_tint;
layout(location = 4) in vec4 a_extra;
uniform vec2 u_view;
out vec2 v_px;
out vec4 v_rect;
out float v_radius;
out vec4 v_geo;
out vec4 v_tint;
out vec4 v_extra;
void main() {
  float cx = float(gl_VertexID & 1);
  float cy = float((gl_VertexID >> 1) & 1);
  vec2 px = a_rect.xy + vec2(cx, cy) * a_rect.zw;
  v_px = px;
  v_rect = a_rect;
  v_radius = a_radius;
  v_geo = a_geo;
  v_tint = a_tint;
  v_extra = a_extra;
  gl_Position = vec4(px.x / u_view.x * 2.0 - 1.0, 1.0 - px.y / u_view.y * 2.0, 0.0, 1.0);
}`;

const PANE_FS = `#version 300 es
precision highp float;
in vec2 v_px;
in vec4 v_rect;
in float v_radius;
in vec4 v_geo;
in vec4 v_tint;
in vec4 v_extra;
out vec4 outColor;
uniform sampler2D u_bg;
uniform vec2 u_view;
uniform vec2 u_pointer;
uniform float u_time;
uniform int u_lowq;
uniform float u_ratio;

float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

// u_bg carries a full mip chain, so wide diffusion uses real mip levels and a
// small smooth disc instead of sparse far taps (which would ghost the scene).
vec3 sampleBgLod(vec2 cssPx, float lod) {
  vec2 uv = vec2(cssPx.x / u_view.x, 1.0 - cssPx.y / u_view.y);
  return textureLod(u_bg, clamp(uv, vec2(0.0), vec2(1.0)), lod).rgb;
}

void main() {
  vec2 halfSize = v_rect.zw * 0.5;
  vec2 center = v_rect.xy + halfSize;
  vec2 p = v_px - center;
  float r = min(v_radius, min(halfSize.x, halfSize.y));
  float inset = 0.75;
  float d = sdRoundBox(p, halfSize - inset, max(r - inset, 0.0));
  float aa = 1.0 - smoothstep(-1.0, 0.5, d);
  if (aa <= 0.001) discard;

  // Outward SDF normal (only non-zero near an edge or corner).
  vec2 q2 = abs(p) - (halfSize - r);
  vec2 nn = max(q2, 0.0) * sign(p);
  float nl = length(nn);
  vec2 n = nl > 0.0001 ? nn / nl : vec2(0.0);

  float refr = v_geo.x;
  float reflection = v_geo.z;
  float edge = v_geo.w;
  float thick = v_extra.x;
  float animAmp = v_extra.y;
  float seed = v_extra.w;
  float t = u_time;

  // Lens bend: stronger near the rim, gentle dome across the pane, slow liquid wobble.
  float edgeW = 24.0 + thick * 44.0;
  float edgeK = smoothstep(-edgeW, 0.0, d);
  float lens = edgeK * edgeK * refr * (9.0 + 26.0 * thick);
  vec2 dome = (p / halfSize) * refr * 5.5;
  vec2 wobble = vec2(
    sin(t * 0.55 + p.y * 0.022 + seed * 9.0),
    cos(t * 0.47 + p.x * 0.019 + seed * 5.0)
  ) * animAmp * 2.8;
  vec2 samplePx = v_px - n * lens + dome + wobble;

  // Blur: direct level-0 sample for crystal-clear glass; otherwise mip diffusion
  // (true wide blur, no ghosting) softened by a small golden-angle disc.
  float blurRad = v_geo.y;
  vec3 col;
  if (blurRad < 1.0) {
    col = sampleBgLod(samplePx, 0.0);
  } else {
    int taps = u_lowq == 1 ? 5 : 9;
    float bufBlur = blurRad * u_ratio;
    float lod = clamp(log2(max(bufBlur * 0.42, 1.0)), 0.0, 6.5);
    float w0 = 0.3;
    col = sampleBgLod(samplePx, lod) * w0;
    float rw = (1.0 - w0) / float(taps);
    float rr = blurRad * 0.4;
    for (int i = 0; i < 9; i++) {
      if (i >= taps) break;
      float an = float(i) * 2.399963 + seed * 6.283;
      float rad = rr * sqrt((float(i) + 0.5) / float(taps));
      col += sampleBgLod(samplePx + vec2(cos(an), sin(an)) * rad, lod) * rw;
    }
  }

  // Optical colour treatment.
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(luma), col, 1.12 + 0.28 * reflection);
  col *= 1.035;
  col = mix(col, v_tint.rgb, v_tint.a);

  // Thickness: inner edge shade, deeper at the bottom edge.
  float innerShade = smoothstep(-(5.0 + 16.0 * thick), 0.0, d) * thick;
  col *= 1.0 - innerShade * (0.10 + 0.16 * max(n.y, 0.0));

  // Pointer-driven rim light (single light source at the pointer).
  vec2 lp = (u_pointer - center) / max(halfSize, vec2(1.0));
  vec2 ldir = lp / max(length(lp), 0.0001);
  float facing = 0.4 + 0.6 * max(dot(n, ldir), 0.0);
  float rimLine = smoothstep(-2.4, -0.2, d);
  float rimSoft = smoothstep(-edgeW * 0.5, 0.0, d) * 0.32;
  vec3 rimCol = mix(vec3(1.0), v_tint.rgb + vec3(0.3), 0.22);
  col += rimCol * rimLine * edge * facing * (0.35 + 0.65 * reflection) * 0.78;
  col += rimCol * rimSoft * edge * facing * (0.3 + 0.7 * reflection) * 0.42;

  // Specular top edge.
  vec2 pn = p / max(halfSize, vec2(1.0));
  float topEdge = smoothstep(-2.0, -0.35, d) * smoothstep(0.25, 0.95, -pn.y) * smoothstep(0.25, 0.95, abs(pn.x));
  col += vec3(1.0) * topEdge * (0.18 + 0.42 * edge * reflection);

  // Moving specular sweep following the pointer and the liquid motion.
  float sweepPos = ldir.x * 0.45 + 0.1 + 0.1 * sin(t * 0.5 + seed * 5.0) * (0.4 + animAmp) + 0.25 * ldir.y;
  float proj = pn.x * 0.62 + pn.y * 0.38;
  float band = exp(-pow((proj - sweepPos) / 0.17, 2.0));
  col += vec3(1.0) * band * (0.03 + reflection * 0.085) * (0.4 + 0.6 * edgeK);

  // Soft sheen from the pointer position.
  vec2 dp = (u_pointer - v_px) / (0.9 * min(u_view.x, u_view.y));
  col += vec3(1.0) * exp(-dot(dp, dp) * 2.4) * 0.045 * reflection;

  outColor = vec4(clamp(col, 0.0, 1.0) * aa, aa);
}`;

/* ── Compiled background parameters ───────────────────────────────────────── */

interface BgParams {
  kind: number;
  mode: number;
  speed: number;
  intensity: number;
  c1: Vec3;
  c2: Vec3;
  c3: Vec3;
  c4: Vec3;
  stops: [number, number, number, number];
  count: number;
  angle: number;
  imgAspect: number;
  posX: number;
  posY: number;
  scale: number;
  texBlur: number;
  fit: number;
  imgBrightness: number;
  imgContrast: number;
  imgSaturation: number;
  imgOpacity: number;
  overlay: Vec3;
  overlayA: number;
  bright: number;
  contrast: number;
  saturation: number;
  vignette: number;
  grain: number;
  bgBlur: number;
  animated: boolean;
}

function v3(hex: string): Vec3 {
  const [r, g, b] = hexToRgb(hex);
  return [r / 255, g / 255, b / 255];
}

function paletteVecs(id: keyof typeof PALETTES, base: string, out: { c1: Vec3; c2: Vec3; c3: Vec3; c4: Vec3 }): void {
  const p = PALETTES[id] || PALETTES.arctic;
  out.c1 = v3(p.colors[0]);
  out.c2 = v3(p.colors[1]);
  out.c3 = v3(p.colors[2]);
  out.c4 = v3(base);
}

export function buildBgParams(bg: BackgroundConfig, imageAspect: number): BgParams {
  const out: BgParams = {
    kind: 0, mode: 0, speed: 0, intensity: 1,
    c1: v3(bg.color), c2: v3(bg.color), c3: v3(bg.color), c4: v3(bg.color),
    stops: [0, 0.5, 1, 1], count: 1, angle: 0,
    imgAspect: imageAspect || 1, posX: 0.5, posY: 0.5, scale: 1, texBlur: 0, fit: 0,
    imgBrightness: 1, imgContrast: 1, imgSaturation: 1, imgOpacity: 1,
    overlay: v3(bg.image.overlay), overlayA: bg.image.overlayOpacity,
    bright: 1, contrast: 1, saturation: 1, vignette: 0, grain: 0, bgBlur: 0, animated: false,
  };
  const adj = bg.adjust;
  out.bright = adj.brightness;
  out.contrast = adj.contrast;
  out.saturation = adj.saturation;
  out.vignette = adj.vignette;
  out.grain = adj.grain;
  out.bgBlur = adj.blur;

  if (bg.type === "gradient") {
    out.kind = 1;
    out.mode = bg.gradient.kind === "radial" ? 1 : 0;
    out.angle = bg.gradient.angle;
    const stops = [...bg.gradient.stops].sort((a, b) => a.position - b.position).slice(0, 4);
    out.count = Math.max(2, stops.length);
    const cols = stops.map((s) => v3(s.color));
    while (cols.length < 4) cols.push(cols[cols.length - 1]);
    out.c1 = cols[0]; out.c2 = cols[1]; out.c3 = cols[2]; out.c4 = cols[3];
    const pos = stops.map((s) => s.position / 100);
    while (pos.length < 4) pos.push(1);
    out.stops = [pos[0], pos[1], pos[2], pos[3]];
    out.intensity = 0.5;
  } else if (bg.type === "image") {
    out.kind = 2;
    out.mode = bg.image.fit === "contain" ? 1 : 0;
    out.c1 = v3(bg.color);
    out.imgAspect = imageAspect || 1;
    out.posX = bg.image.positionX / 100;
    out.posY = bg.image.positionY / 100;
    out.scale = bg.image.scale;
    out.texBlur = bg.image.blur;
    out.imgBrightness = bg.image.brightness;
    out.imgContrast = bg.image.contrast;
    out.imgSaturation = bg.image.saturation;
    out.imgOpacity = bg.image.opacity;
  } else if (bg.type === "animated") {
    out.kind = 3;
    out.mode = Math.max(0, ANIMATED_OPTIONS.findIndex((a) => a.id === bg.animated.kind));
    out.speed = bg.animated.speed;
    out.intensity = bg.animated.intensity;
    out.animated = true;
    paletteVecs(bg.animated.palette, bg.color, out);
  } else if (bg.type === "scene") {
    out.kind = 4;
    out.mode = Math.max(0, SCENE_OPTIONS.findIndex((s) => s.id === bg.scene.kind));
    out.speed = bg.scene.speed;
    out.intensity = bg.scene.intensity;
    out.animated = true;
    paletteVecs(bg.scene.palette, bg.color, out);
  } else {
    out.kind = 0;
    out.c1 = v3(bg.color);
  }
  return out;
}

interface Target {
  fbo: WebGLFramebuffer;
  tex: WebGLTexture;
  w: number;
  h: number;
}

interface ProgramInfo {
  program: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    console.warn("[glass] shader compile failed:", gl.getShaderInfoLog(sh));
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function createProgram(gl: WebGL2RenderingContext, vsSource: string, fsSource: string, uniforms: string[]): ProgramInfo | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
  if (!vs || !fs) return null;
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn("[glass] program link failed:", gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  const u: Record<string, WebGLUniformLocation | null> = {};
  for (const name of uniforms) u[name] = gl.getUniformLocation(program, name);
  return { program, u };
}

function u1f(gl: WebGL2RenderingContext, loc: WebGLUniformLocation | null, v: number) { if (loc) gl.uniform1f(loc, v); }
function u1i(gl: WebGL2RenderingContext, loc: WebGLUniformLocation | null, v: number) { if (loc) gl.uniform1i(loc, v); }
function u2f(gl: WebGL2RenderingContext, loc: WebGLUniformLocation | null, x: number, y: number) { if (loc) gl.uniform2f(loc, x, y); }
function u3f(gl: WebGL2RenderingContext, loc: WebGLUniformLocation | null, v: Vec3) { if (loc) gl.uniform3f(loc, v[0], v[1], v[2]); }
function u4f(gl: WebGL2RenderingContext, loc: WebGLUniformLocation | null, a: number, b: number, c: number, d: number) { if (loc) gl.uniform4f(loc, a, b, c, d); }

/* ── Engine ───────────────────────────────────────────────────────────────── */

export interface EngineOptions {
  onContextLost?: () => void;
}

export class LiquidGlassEngine {
  readonly lowQuality: boolean;
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private opts: EngineOptions;
  private destroyed = false;
  private raf = 0;
  private lastDraw = 0;
  private t0 = performance.now();
  private timeOffset = 0;

  private bgProg: ProgramInfo;
  private blitProg: ProgramInfo;
  private blurProg: ProgramInfo;
  private paneProg: ProgramInfo;

  private emptyVao: WebGLVertexArrayObject | null = null;
  private paneVao: WebGLVertexArrayObject | null = null;
  private paneBuf: WebGLBuffer | null = null;
  private dummyTex: WebGLTexture | null = null;
  private paneData = new Float32Array(MAX_PANES * 4 * 17);
  private paneVertexCount = 0;

  private cur: Target | null = null;
  private prev: Target | null = null;
  private mixT: Target | null = null;
  private blurT: Target | null = null;

  private imageTex: Array<WebGLTexture | null> = [null, null];
  private imageValid: [boolean, boolean] = [false, false];
  private imageAspect: [number, number] = [1, 1];
  private activeSlot = 0;

  private cssW = 1;
  private cssH = 1;
  private bufW = 1;
  private bufH = 1;

  private currentParams: BgParams | null = null;
  private prevParams: BgParams | null = null;
  private prevSlot = 0;
  private prevRendered = false;
  private transitionStart = 0;
  private transitioning = false;

  private glass: GlassConfig | null = null;
  private appearance: AppearanceConfig | null = null;
  private motion = 1;
  private pointer: Vec2 = [0.5, 0.4];
  private pointerNorm: Vec2 = [0, 0.2];
  private dirty = true;
  private bgDirty = true;
  private shown: Target | null = null;
  private getPanes: PaneProvider;

  constructor(canvas: HTMLCanvasElement, getPanes: PaneProvider, opts: EngineOptions = {}) {
    this.canvas = canvas;
    this.getPanes = getPanes;
    this.opts = opts;
    const nav = navigator as Navigator & { deviceMemory?: number };
    const cores = nav.hardwareConcurrency || 8;
    const mem = nav.deviceMemory || 8;
    const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
    const small = Math.min(window.screen.width || 1400, window.screen.height || 900) < 720;
    this.lowQuality = coarse || small || cores <= 4 || mem <= 4;

    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
      preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error("WebGL2 is not available");
    this.gl = gl;

    const bgProg = createProgram(gl, FULLSCREEN_VS, BG_FS, [
      "u_res", "u_time", "u_kind", "u_mode", "u_speed", "u_intensity", "u_c1", "u_c2", "u_c3", "u_c4",
      "u_stops", "u_count", "u_angle", "u_hasTex", "u_aspectImg", "u_texParams", "u_imgAdj",
      "u_overlay", "u_overlayA", "u_adjust", "u_grain", "u_pointer", "u_pointerAmt", "u_tex",
    ]);
    const blitProg = createProgram(gl, FULLSCREEN_VS, BLIT_FS, ["u_tex", "u_texB", "u_mix"]);
    const blurProg = createProgram(gl, FULLSCREEN_VS, BLUR_FS, ["u_tex", "u_texel", "u_radius"]);
    const paneProg = createProgram(gl, PANE_VS, PANE_FS, ["u_view", "u_bg", "u_pointer", "u_time", "u_lowq", "u_ratio"]);
    if (!bgProg || !blitProg || !blurProg || !paneProg) throw new Error("Shader setup failed");
    this.bgProg = bgProg;
    this.blitProg = blitProg;
    this.blurProg = blurProg;
    this.paneProg = paneProg;

    this.emptyVao = gl.createVertexArray();
    this.paneVao = gl.createVertexArray();
    this.paneBuf = gl.createBuffer();
    this.dummyTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.dummyTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindVertexArray(this.paneVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.paneBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.paneData.byteLength, gl.DYNAMIC_DRAW);
    const stride = 17 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, stride, 0);
    gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, stride, 16);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 20);
    gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, stride, 36);
    gl.vertexAttribDivisor(3, 1);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 4, gl.FLOAT, false, stride, 52);
    gl.vertexAttribDivisor(4, 1);
    gl.bindVertexArray(null);

    canvas.addEventListener("webglcontextlost", this.onLost, false);
    this.resize();
  }

  private onLost = (e: Event) => {
    e.preventDefault();
    this.opts.onContextLost?.();
  };

  /* ── Public API ── */

  setGlass(glass: GlassConfig, appearance: AppearanceConfig): void {
    this.glass = glass;
    this.appearance = appearance;
    this.markDirty();
  }

  /** 0 = static, 0.5 = subtle, 1 = full. */
  setMotion(motion: number): void {
    this.motion = Math.min(1, Math.max(0, motion));
    this.markDirty();
  }

  setPointer(x: number, y: number): void {
    this.pointer = [x, y];
    this.pointerNorm = [
      Math.max(-1, Math.min(1, (x / this.cssW) * 2 - 1)),
      Math.max(-1, Math.min(1, 1 - (y / this.cssH) * 2)),
    ];
    this.markDirty();
  }

  setBackground(config: EnvironmentConfig, imageAspect?: number): void {
    const slot = this.activeSlot;
    const valid = this.imageValid[slot];
    const next = buildBgParams(config.background, valid ? this.imageAspect[slot] : imageAspect || 1);
    next.animated = next.kind === 3 || next.kind === 4;
    const now = performance.now();
    const midFade = this.transitioning && this.prevParams && now < this.transitionStart + TRANSITION_MS;
    if (this.currentParams) {
      if (midFade) {
        // Keep the original snapshot so dragging a slider crossfades smoothly, never jumping.
        this.transitionStart = Math.max(this.transitionStart, now - 180);
      } else {
        this.prevParams = this.currentParams;
        this.prevSlot = this.currentSlot;
        this.prevRendered = false;
        this.transitioning = true;
        this.transitionStart = now;
      }
    }
    this.currentParams = next;
    this.currentSlot = slot;
    this.currentHasTex = valid;
    this.bgDirty = true;
    this.markDirty();
  }

  private currentSlot = 0;
  private currentHasTex = false;

  setImage(img: HTMLImageElement | null): void {
    const gl = this.gl;
    const next = 1 - this.activeSlot;
    if (!img) {
      this.activeSlot = next;
      this.imageValid[next] = false;
      this.markDirty();
      return;
    }
    const maxSize = Math.min(2560, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number || 2048);
    let source: TexImageSource = img;
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;
    if (w > maxSize || h > maxSize) {
      const scale = maxSize / Math.max(w, h);
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(w * scale));
      c.height = Math.max(1, Math.round(h * scale));
      const ctx = c.getContext("2d");
      if (ctx) {
        ctx.drawImage(img, 0, 0, c.width, c.height);
        source = c;
        w = c.width;
        h = c.height;
      }
    }
    let tex = this.imageTex[next];
    if (!tex) {
      tex = gl.createTexture();
      this.imageTex[next] = tex;
    }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    } catch (err) {
      console.warn("[glass] wallpaper upload failed", err);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      this.imageValid[next] = false;
      this.markDirty();
      return;
    }
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.imageValid[next] = true;
    this.imageAspect[next] = w / Math.max(1, h);
    this.activeSlot = next;
    this.markDirty();
  }

  notify(): void {
    this.markDirty();
  }

  markDirty(): void {
    this.dirty = true;
    this.kick();
  }

  resize(): void {
    if (this.destroyed) return;
    const w = Math.max(1, window.innerWidth || 1);
    const h = Math.max(1, window.innerHeight || 1);
    const dpr = this.lowQuality ? 1 : Math.min(window.devicePixelRatio || 1, 1.6);
    const gl = this.gl;
    const maxTex = (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) || 2048;
    let bw = Math.round(w * dpr);
    let bh = Math.round(h * dpr);
    const cap = Math.min(maxTex, 2880);
    if (bw > cap || bh > cap) {
      const k = Math.min(cap / bw, cap / bh);
      bw = Math.max(1, Math.round(bw * k));
      bh = Math.max(1, Math.round(bh * k));
    }
    if (w === this.cssW && h === this.cssH && bw === this.bufW && bh === this.bufH && this.cur) return;
    this.cssW = w;
    this.cssH = h;
    this.bufW = bw;
    this.bufH = bh;
    this.canvas.width = bw;
    this.canvas.height = bh;
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.rebuildTargets();
    this.bgDirty = true;
    this.markDirty();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.canvas.removeEventListener("webglcontextlost", this.onLost);
    const gl = this.gl;
    try {
      for (const t of [this.cur, this.prev, this.mixT, this.blurT]) if (t) this.deleteTarget(t);
      for (const tex of this.imageTex) if (tex) gl.deleteTexture(tex);
      if (this.dummyTex) gl.deleteTexture(this.dummyTex);
      if (this.paneBuf) gl.deleteBuffer(this.paneBuf);
      if (this.paneVao) gl.deleteVertexArray(this.paneVao);
      if (this.emptyVao) gl.deleteVertexArray(this.emptyVao);
      for (const p of [this.bgProg, this.blitProg, this.blurProg, this.paneProg]) gl.deleteProgram(p.program);
      const lose = gl.getExtension("WEBGL_lose_context");
      lose?.loseContext();
    } catch {
      /* ignore cleanup errors on a lost context */
    }
  }

  /* ── Targets & rendering ── */

  private makeTarget(w: number, h: number): Target | null {
    const gl = this.gl;
    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    if (!tex || !fbo) return null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { fbo, tex, w, h };
  }

  private deleteTarget(t: Target): void {
    this.gl.deleteFramebuffer(t.fbo);
    this.gl.deleteTexture(t.tex);
  }

  private rebuildTargets(): void {
    for (const t of [this.cur, this.prev, this.mixT, this.blurT]) if (t) this.deleteTarget(t);
    this.cur = this.makeTarget(this.bufW, this.bufH);
    this.prev = this.makeTarget(this.bufW, this.bufH);
    this.mixT = this.makeTarget(this.bufW, this.bufH);
    this.blurT = this.makeTarget(this.bufW, this.bufH);
    this.shown = null;
  }

  private kick(): void {
    if (this.raf || this.destroyed) return;
    this.raf = requestAnimationFrame(this.tick);
  }

  private tick = (now: number) => {
    this.raf = 0;
    if (this.destroyed) return;
    const gl = this.gl;
    if (gl.isContextLost()) return;
    const transActive = this.transitioning && now < this.transitionStart + TRANSITION_MS;
    const continuous = this.isContinuous();
    if (this.lowQuality && !this.dirty && !transActive && this.lastDraw && now - this.lastDraw < 30) {
      if (continuous) this.kick();
      return;
    }
    this.draw(now);
    this.lastDraw = now;
    if (continuous || (this.transitioning && now < this.transitionStart + TRANSITION_MS)) this.kick();
  };

  private isContinuous(): boolean {
    if (this.motion <= 0.001) return false;
    const bg = this.currentParams;
    if (bg && bg.animated && bg.speed > 0.001 && (bg.kind === 3 || bg.kind === 4)) return true;
    if (this.glass && this.glass.animation > 0.01) return true;
    return false;
  }

  private renderBgTo(params: BgParams, hasTex: boolean, target: Target, now: number): void {
    const gl = this.gl;
    const p = this.bgProg;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, target.w, target.h);
    gl.disable(gl.BLEND);
    gl.useProgram(p.program);
    gl.bindVertexArray(this.emptyVao);
    const time = this.motion <= 0.001 ? 14.0 : ((now - this.t0) / 1000 + this.timeOffset) * 1.0;
    const speed = this.motion <= 0.001 ? 0 : params.speed * (0.5 + 0.5 * this.motion);
    u2f(gl, p.u.u_res, target.w, target.h);
    u1f(gl, p.u.u_time, time);
    u1i(gl, p.u.u_kind, params.kind);
    u1i(gl, p.u.u_mode, params.mode);
    u1f(gl, p.u.u_speed, speed);
    u1f(gl, p.u.u_intensity, params.intensity);
    u3f(gl, p.u.u_c1, params.c1);
    u3f(gl, p.u.u_c2, params.c2);
    u3f(gl, p.u.u_c3, params.c3);
    u3f(gl, p.u.u_c4, params.c4);
    if (p.u.u_stops) gl.uniform4f(p.u.u_stops, params.stops[0], params.stops[1], params.stops[2], params.stops[3]);
    u1i(gl, p.u.u_count, params.count);
    u1f(gl, p.u.u_angle, params.angle);
    u1i(gl, p.u.u_hasTex, hasTex ? 1 : 0);
    u1f(gl, p.u.u_aspectImg, params.imgAspect);
    if (p.u.u_texParams) gl.uniform4f(p.u.u_texParams, params.posX, params.posY, params.scale, params.texBlur);
    if (p.u.u_imgAdj) gl.uniform4f(p.u.u_imgAdj, params.imgBrightness, params.imgContrast, params.imgSaturation, params.imgOpacity);
    u3f(gl, p.u.u_overlay, params.overlay);
    u1f(gl, p.u.u_overlayA, params.overlayA);
    if (p.u.u_adjust) gl.uniform4f(p.u.u_adjust, params.bright, params.contrast, params.saturation, params.vignette);
    u1f(gl, p.u.u_grain, params.grain);
    const par = this.motion <= 0.001 ? 0 : Math.min(1, this.motion);
    u2f(gl, p.u.u_pointer, this.pointerNorm[0] * par, this.pointerNorm[1] * par);
    u1f(gl, p.u.u_pointerAmt, par);

    gl.activeTexture(gl.TEXTURE0);
    // Never bind the render target's own texture: that would form a feedback loop.
    let bgSource: WebGLTexture | null = this.dummyTex;
    if (params.kind === 2) {
      const slot = target === this.prev ? this.prevSlot : this.currentSlot;
      const tex = this.imageTex[slot];
      if (tex && this.imageValid[slot]) bgSource = tex;
    }
    gl.bindTexture(gl.TEXTURE_2D, bgSource);
    u1i(gl, p.u.u_tex, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private blit(srcTex: WebGLTexture, mixTex: WebGLTexture | null, mix: number, target: Target | null, radius = 0): void {
    const gl = this.gl;
    const prog = target && radius > 0 ? this.blurProg : this.blitProg;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
    gl.viewport(0, 0, target ? target.w : this.bufW, target ? target.h : this.bufH);
    gl.disable(gl.BLEND);
    gl.useProgram(prog.program);
    gl.bindVertexArray(this.emptyVao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, srcTex);
    u1i(gl, prog.u.u_tex, 0);
    if (prog === this.blurProg) {
      u2f(gl, prog.u.u_texel, 1 / Math.max(1, this.bufW), 1 / Math.max(1, this.bufH));
      u1f(gl, prog.u.u_radius, radius);
    } else {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, mixTex);
      u1i(gl, prog.u.u_texB, 1);
      u1f(gl, prog.u.u_mix, mixTex ? mix : 0);
      gl.activeTexture(gl.TEXTURE0);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  private draw(now: number): void {
    const gl = this.gl;
    if (!this.cur || !this.bgProg || !this.currentParams) return;
    this.dirty = false;

    // 1. Background pass.
    const transT = this.transitioning ? Math.min(1, Math.max(0, (now - this.transitionStart) / TRANSITION_MS)) : 1;
    const continuous = this.isContinuous();
    let shown = this.shown;
    if (this.bgDirty || continuous || (this.transitioning && transT < 1)) {
      this.renderBgTo(this.currentParams, this.currentHasTex, this.cur, now);
      if (this.transitioning && this.prevParams && this.prev) {
        if (!this.prevRendered) {
          this.renderBgTo(this.prevParams, this.imageValid[this.prevSlot], this.prev, now);
          this.prevRendered = true;
        }
        const ease = transT * transT * (3 - 2 * transT);
        if (this.mixT) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, this.mixT.fbo);
          gl.viewport(0, 0, this.mixT.w, this.mixT.h);
          gl.disable(gl.BLEND);
          gl.useProgram(this.blitProg.program);
          gl.bindVertexArray(this.emptyVao);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, this.prev.tex);
          u1i(gl, this.blitProg.u.u_tex, 0);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, this.cur.tex);
          u1i(gl, this.blitProg.u.u_texB, 1);
          u1f(gl, this.blitProg.u.u_mix, ease);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
          gl.bindVertexArray(null);
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.activeTexture(gl.TEXTURE0);
          shown = this.mixT;
        }
      } else {
        shown = this.cur;
      }
      if (transT >= 1) {
        this.transitioning = false;
        this.prevParams = null;
        this.prevRendered = false;
      }
      // Optional full-background blur.
      if (this.currentParams.bgBlur > 0.01 && shown && this.blurT) {
        this.blit(shown.tex, null, 0, this.blurT, this.currentParams.bgBlur * 0.045 * this.bufH);
        shown = this.blurT;
      }
      this.shown = shown;
      this.bgDirty = false;
    }
    if (!shown) return;

    // Build the mip chain once per background frame so glass blur is smooth.
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, shown.tex);
    gl.generateMipmap(gl.TEXTURE_2D);

    // 2. Present the background on the canvas.
    this.blit(shown.tex, null, 0, null);

    // 3. Glass panes.
    this.drawPanes(shown.tex, now);
  }

  private drawPanes(bgTex: WebGLTexture, now: number): void {
    const gl = this.gl;
    const glass = this.glass;
    const app = this.appearance;
    if (!glass || !app) return;
    const panes = this.getPanes();
    if (!panes.length) return;

    const sx = window.scrollX || 0;
    const sy = window.scrollY || 0;
    const time = ((now - this.t0) / 1000) * 1.0;
    const wobble = this.motion <= 0.001 ? 0 : glass.animation * (0.45 + 0.55 * this.motion) * (this.lowQuality ? 0.6 : 1);
    const tint = hexToRgb(glass.tint);
    const tintMix = glassTintMix(glass, app);
    const blurPx = glass.blur < 0.02 ? 0 : 1.5 + glass.blur * 46;
    let n = 0;
    const data = this.paneData;
    for (const pane of panes) {
      if (n >= MAX_PANES) break;
      const x = pane.docX - sx;
      const y = pane.docY - sy;
      if (x + pane.w < 0 || y + pane.h < 0 || x > this.cssW || y > this.cssH) continue;
      if (pane.w < 12 || pane.h < 12) continue;
      const o = n * 17;
      data[o] = x;
      data[o + 1] = y;
      data[o + 2] = pane.w;
      data[o + 3] = pane.h;
      data[o + 4] = pane.radius;
      data[o + 5] = glass.refraction;
      data[o + 6] = blurPx;
      data[o + 7] = glass.reflection;
      data[o + 8] = glass.edge;
      data[o + 9] = tint[0] / 255;
      data[o + 10] = tint[1] / 255;
      data[o + 11] = tint[2] / 255;
      data[o + 12] = tintMix;
      data[o + 13] = glass.thickness;
      data[o + 14] = wobble;
      data[o + 15] = 1; // sheen
      data[o + 16] = pane.seed;
      n++;
    }
    if (!n) return;

    gl.bindVertexArray(this.paneVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.paneBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data.subarray(0, n * 17));
    gl.useProgram(this.paneProg.program);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.viewport(0, 0, this.bufW, this.bufH);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, bgTex);
    u1i(gl, this.paneProg.u.u_bg, 0);
    u2f(gl, this.paneProg.u.u_view, this.cssW, this.cssH);
    u2f(gl, this.paneProg.u.u_pointer, this.pointer[0], this.pointer[1]);
    u1f(gl, this.paneProg.u.u_time, time);
    u1i(gl, this.paneProg.u.u_lowq, this.lowQuality ? 1 : 0);
    u1f(gl, this.paneProg.u.u_ratio, this.bufW / Math.max(1, this.cssW));
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }
}
