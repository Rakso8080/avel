/**
 * GLSL for the realistic Earth: day/night surface with relief relief shading,
 * ocean specular + ripples, city lights, cloud shadow, data country overlay,
 * clouds and two-layer atmosphere scattering.
 */

export const EARTH_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNl;
  varying vec3 vNw;
  varying vec3 vVw;
  void main() {
    vUv = uv;
    vNl = normalize(normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vNw = normalize(mat3(modelMatrix) * normal);
    vVw = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

export const EARTH_FRAG = /* glsl */ `
  uniform sampler2D uDay;
  uniform sampler2D uNight;
  uniform sampler2D uTopo;
  uniform sampler2D uWater;
  uniform sampler2D uClouds;
  uniform sampler2D uOverlay;
  uniform vec3 uSun;
  uniform vec3 uSunW;
  uniform vec3 uRim;
  uniform float uTime;
  uniform vec2 uCloudShift;
  uniform float uHasOverlay;
  uniform float uOverlayStrength;
  uniform float uCloudShadow;
  varying vec2 vUv;
  varying vec3 vNl;
  varying vec3 vNw;
  varying vec3 vVw;

  void main() {
    vec3 nL = normalize(vNl);
    vec3 nW = normalize(vNw);
    vec3 vW = normalize(vVw);
    vec3 sunL = normalize(uSun);
    vec3 sunW = normalize(uSunW);

    float sunN = dot(nL, sunL);
    float light = clamp(sunN, 0.0, 1.0);
    float dayMix = smoothstep(-0.12, 0.30, sunN);
    float nightMix = 1.0 - smoothstep(-0.22, 0.06, sunN);

    vec3 dayCol = texture2D(uDay, vUv).rgb;
    dayCol = pow(dayCol, vec3(1.05, 1.03, 1.01));

    float topo = texture2D(uTopo, vUv).r;
    float water = texture2D(uWater, vUv).r;
    float land = 1.0 - water;

    // Orbita colour grade: electric royal-blue oceans and vivid warm/green land.
    // Keeps the real NASA texture detail but pushes it into a cinematic globe.
    float dayLuma = dot(dayCol, vec3(0.30, 0.55, 0.15));
    vec3 landCol = mix(vec3(dayLuma), dayCol, 1.46) * vec3(1.22, 1.07, 0.82);
    vec3 oceanDeep = vec3(0.006, 0.045, 0.32);
    vec3 oceanLit = vec3(0.022, 0.30, 1.0);
    vec3 oceanCol = mix(oceanDeep, oceanLit, clamp(light * 0.72 + dayLuma * 0.95, 0.0, 1.0));
    dayCol = mix(oceanCol + dayCol * 0.16, landCol, land);

    // Relief: perturb the normal from the elevation gradient on land.
    vec2 texel = vec2(1.0 / 2048.0, 1.0 / 1024.0);
    float hE = texture2D(uTopo, vUv + vec2(texel.x * 1.6, 0.0)).r;
    float hN = texture2D(uTopo, vUv + vec2(0.0, texel.y * 1.6)).r;
    vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), nW) + vec3(0.0001, 0.0, 0.0));
    vec3 north = normalize(cross(nW, east));
    vec3 bumpW = normalize(nW + (east * (topo - hE) + north * (topo - hN)) * 3.0 * land);

    // Gentle animated ripple normals on open water (affects specular only).
    vec2 ripple = vec2(
      sin(vUv.x * 260.0 + uTime * 0.45 + vUv.y * 110.0) + 0.45 * sin(vUv.x * 470.0 - uTime * 0.32 + vUv.y * 60.0),
      cos(vUv.y * 190.0 - uTime * 0.38 + vUv.x * 90.0) + 0.45 * cos(vUv.y * 380.0 + uTime * 0.28 + vUv.x * 50.0)
    ) * 0.012;
    vec3 specNormal = normalize(bumpW + (east * ripple.x + north * ripple.y) * water);

    // Sun colour warms towards the terminator.
    vec3 sunCol = mix(vec3(1.0, 0.55, 0.30), vec3(1.0, 0.97, 0.92), smoothstep(0.0, 0.34, sunN));
    vec3 lit = dayCol * (0.045 + light * 1.16) * sunCol;

    // Cloud shadow on the sunlit surface.
    float cShade = texture2D(uClouds, vUv + uCloudShift + vec2(-0.0024, 0.0016)).r;
    lit *= 1.0 - smoothstep(0.12, 0.78, cShade) * uCloudShadow * (0.35 + 0.65 * dayMix);

    // Moonlit blue oceans and continents on the dark side.
    vec3 col = lit + dayCol * vec3(0.08, 0.17, 0.40) * nightMix * 0.72;

    // City lights (Black Marble) only on the dark side.
    vec3 nightTex = texture2D(uNight, vUv).rgb;
    float lights = smoothstep(0.08, 0.52, nightTex.r) * (0.72 + 0.28 * smoothstep(0.16, 0.5, nightTex.g));
    col += vec3(1.0, 0.68, 0.36) * lights * nightMix * 2.6 * (1.0 - water * 0.85);

    // Ocean specular glint + sky fresnel.
    vec3 h = normalize(sunW + vW);
    float nh = max(dot(specNormal, h), 0.0);
    float spec = pow(nh, 190.0) * 0.85 + pow(nh, 30.0) * 0.05;
    float specMask = water * smoothstep(0.0, 0.22, sunN);
    col += vec3(1.0, 0.92, 0.80) * spec * specMask;
    float fres = pow(1.0 - max(dot(nW, vW), 0.0), 4.0);
    col += vec3(0.20, 0.50, 1.0) * fres * (0.24 + 0.76 * water) * (0.14 + 0.72 * dayMix) * 0.95;

    // Terminator warmth.
    float term = smoothstep(-0.09, 0.05, sunN) * (1.0 - smoothstep(0.05, 0.30, sunN));
    col += vec3(1.0, 0.42, 0.16) * term * 0.30;

    // Data layer: countries tinted by the selected indicator (drawn on an equirectangular canvas).
    if (uHasOverlay > 0.5) {
      vec4 ov = texture2D(uOverlay, vUv);
      float oa = clamp(ov.a * uOverlayStrength, 0.0, 1.0);
      if (oa > 0.002) {
        float grey = dot(dayCol, vec3(0.30, 0.55, 0.15));
        vec3 base = vec3(grey) * vec3(0.86, 0.93, 1.02) * (0.05 + light * 0.98) * sunCol;
        vec3 tinted = base * 0.62 + dayCol * 0.18 + ov.rgb * (0.24 + 0.34 * dayMix);
        col = mix(col, tinted, oa * 0.80);
        col += ov.rgb * oa * nightMix * 0.18;
      }
    }

    // Surface-level atmosphere rim.
    float rim = pow(1.0 - max(dot(nW, vW), 0.0), 3.0);
    col += uRim * rim * (0.16 + 0.95 * smoothstep(-0.30, 0.42, sunN));

    gl_FragColor = vec4(col, 1.0);
  }
`;

export const CLOUD_VERT = EARTH_VERT;

export const CLOUD_FRAG = /* glsl */ `
  uniform sampler2D uClouds;
  uniform vec3 uSun;
  uniform float uOpacity;
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vNl;
  varying vec3 vNw;
  varying vec3 vVw;
  void main() {
    float c = texture2D(uClouds, vUv).r;
    float alpha = smoothstep(0.20, 0.86, c) * uOpacity;
    if (alpha < 0.004) discard;
    float sunN = dot(normalize(vNl), normalize(uSun));
    float lit = smoothstep(-0.22, 0.30, sunN);
    float term = smoothstep(-0.10, 0.05, sunN) * (1.0 - smoothstep(0.05, 0.34, sunN));
    vec3 col = mix(vec3(0.09, 0.14, 0.25), vec3(1.0, 0.985, 0.96), lit);
    col = mix(col, vec3(1.0, 0.60, 0.36), term * 0.72);
    float rim = pow(1.0 - max(dot(normalize(vNw), normalize(vVw)), 0.0), 3.0);
    col += vec3(0.5, 0.72, 1.0) * rim * 0.32 * lit;
    gl_FragColor = vec4(col, alpha * (0.06 + 0.94 * lit));
  }
`;

export const ATMO_VERT = /* glsl */ `
  varying vec3 vNl;
  varying vec3 vNw;
  varying vec3 vVw;
  void main() {
    vNl = normalize(normal);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vNw = normalize(mat3(modelMatrix) * normal);
    vVw = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

/** Inner front-side scattering rim just above the surface. */
export const ATMO_INNER_FRAG = /* glsl */ `
  uniform vec3 uSun;
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec3 vNl;
  varying vec3 vNw;
  varying vec3 vVw;
  void main() {
    vec3 n = normalize(vNw);
    vec3 v = normalize(vVw);
    float fres = pow(clamp(1.0 - max(dot(n, v), 0.0), 0.0, 1.0), 3.8);
    float sunN = dot(normalize(vNl), normalize(uSun));
    float day = smoothstep(-0.30, 0.35, sunN);
    vec3 col = uColor * (0.35 + 0.85 * day);
    gl_FragColor = vec4(col, fres * (0.12 + 0.85 * day) * uOpacity);
  }
`;

/** Outer back-side halo around the planet. */
export const ATMO_OUTER_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uWarm;
  uniform vec3 uSunW;
  uniform float uPower;
  varying vec3 vNw;
  varying vec3 vVw;
  void main() {
    vec3 n = normalize(vNw);
    vec3 v = normalize(vVw);
    float edge = clamp(1.0 - abs(dot(n, v)), 0.0, 1.0);
    // A soft band hugging the planet limb: zero at the shell silhouette (no hard ring)
    float band = smoothstep(1.0, 0.74, edge) * smoothstep(0.06, 0.40, edge);
    float rim = pow(edge, uPower);
    float wide = pow(edge, 1.25);
    float day = smoothstep(-0.75, 0.6, dot(n, normalize(uSunW)));
    vec3 col = mix(uColor, uWarm, 0.20 * (1.0 - day));
    float a = (rim * 0.9 + wide * 0.12) * band * (0.32 + 0.68 * day);
    gl_FragColor = vec4(col * (0.55 + 0.95 * day), a);
  }
`;
