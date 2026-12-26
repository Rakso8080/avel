"use client";

/**
 * EarthBody — a realistic shader-lit Earth shared by the Global Intelligence
 * Globe, World Monitor, Global Capital Flow and the compact Mini Global Pulse.
 *
 * Surface imagery: NASA Blue Marble (day), Black Marble (night lights),
 * elevation (relief) and water mask, plus cloud imagery. All are bundled in
 * /public/textures/earth so the scene works offline.
 *
 * Data layer: country polygons from world-atlas are rasterised into an
 * equirectangular texture coloured by the active World Monitor indicator, so
 * countries on the globe carry the same values as the tables and markers.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { feature } from "topojson-client";
import { geoEquirectangular, geoPath } from "d3-geo";
import worldTopo from "world-atlas/countries-110m.json";
import {
  latLonToVec3,
  markerColor,
  indicatorValue,
  type IndicatorId,
  type MarkerPalette,
  type WorldCountry,
} from "@/components/world/worldData";
import {
  ATMO_INNER_FRAG,
  ATMO_OUTER_FRAG,
  ATMO_VERT,
  CLOUD_FRAG,
  CLOUD_VERT,
  EARTH_FRAG,
  EARTH_VERT,
} from "./earthShaders";

export const GLOBE_R = 1;
const TEX_BASE = "/textures/earth/";

/** Sun direction in geographic coordinates for a given moment (real UTC time). */
export function sunVector(date: Date): THREE.Vector3 {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const dayOfYear = Math.floor((date.getTime() - start) / 86_400_000);
  const decl = -23.44 * Math.cos((2 * Math.PI * (dayOfYear + 10)) / 365);
  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60;
  const subsolarLon = (12 - utcHours) * 15;
  return new THREE.Vector3(...latLonToVec3(decl, subsolarLon, 1));
}

/* ── Country overlay texture ──────────────────────────────────────────────── */

const NAME_BY_CODE: Record<string, string | null> = {
  US: "United States of America",
  CA: "Canada",
  BR: "Brazil",
  GB: "United Kingdom",
  DE: "Germany",
  FR: "France",
  JP: "Japan",
  HK: null, // Hong Kong is not drawn separately in the 110m atlas
  CN: "China",
  IN: "India",
  KR: "South Korea",
  AU: "Australia",
};

type AtlasFeature = { properties?: { name?: string } };
let atlasFeatures: AtlasFeature[] | null = null;

function getAtlasFeatures(): AtlasFeature[] {
  if (atlasFeatures) return atlasFeatures;
  try {
    const topo = worldTopo as unknown as Parameters<typeof feature>[0];
    const objects = (worldTopo as unknown as { objects: Record<string, unknown> }).objects;
    const fc = feature(topo, objects.countries as never) as unknown as { features?: AtlasFeature[] };
    atlasFeatures = fc.features ?? [];
  } catch {
    atlasFeatures = [];
  }
  return atlasFeatures;
}

const OVERLAY_W = 2048;
const OVERLAY_H = 1024;

function hexToRgba(hex: string, alpha: number): string {
  const c = new THREE.Color();
  try {
    c.set(hex);
  } catch {
    return `rgba(140,160,180,${alpha})`;
  }
  return `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${alpha})`;
}

function buildOverlayTexture(
  countries: WorldCountry[],
  indicator: IndicatorId,
  palette: MarkerPalette | undefined,
): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const features = getAtlasFeatures();
  if (features.length === 0) return null;
  const canvas = document.createElement("canvas");
  canvas.width = OVERLAY_W;
  canvas.height = OVERLAY_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, OVERLAY_W, OVERLAY_H);
  const projection = geoEquirectangular()
    .scale(OVERLAY_W / (2 * Math.PI))
    .translate([OVERLAY_W / 2, OVERLAY_H / 2]);
  const path = geoPath(projection, ctx);
  const byName = new Map<string, WorldCountry>();
  for (const c of countries) {
    const name = NAME_BY_CODE[c.code];
    if (name) byName.set(name, c);
  }
  for (const f of features) {
    const name = f.properties?.name;
    if (!name) continue;
    const country = byName.get(name);
    if (!country) continue;
    const value = indicatorValue(country, indicator);
    const color = markerColor(indicator, value, palette);
    ctx.beginPath();
    path(f as never);
    ctx.fillStyle = hexToRgba(color, value === null ? 0.2 : 0.56);
    ctx.fill();
    if (value !== null) {
      ctx.strokeStyle = hexToRgba(color, 0.92);
      ctx.lineWidth = 1.7;
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/* ── Texture loading ──────────────────────────────────────────────────────── */

type EarthTextures = {
  day: THREE.Texture;
  night: THREE.Texture;
  topo: THREE.Texture;
  water: THREE.Texture;
  clouds: THREE.Texture;
};

const TEX_FILES: Record<keyof EarthTextures, string> = {
  day: "earth-blue-marble.jpg",
  night: "earth-night.jpg",
  topo: "earth-topology.png",
  water: "earth-water.png",
  clouds: "earth-clouds.jpg",
};

/** Cache across the app so the mini globe and capital flow reuse loaded maps. */
let cachedTextures: EarthTextures | null = null;
let pendingLoad: Promise<EarthTextures | null> | null = null;

function loadEarthTextures(): Promise<EarthTextures | null> {
  if (cachedTextures) return Promise.resolve(cachedTextures);
  if (pendingLoad) return pendingLoad;
  pendingLoad = new Promise((resolve) => {
    const loader = new THREE.TextureLoader();
    const keys = Object.keys(TEX_FILES) as (keyof EarthTextures)[];
    const out: Partial<EarthTextures> = {};
    let left = keys.length;
    let failed = false;
    keys.forEach((key) => {
      loader.load(
        TEX_BASE + TEX_FILES[key],
        (tex) => {
          tex.colorSpace = THREE.NoColorSpace;
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.ClampToEdgeWrapping;
          tex.anisotropy = 8;
          tex.generateMipmaps = true;
          tex.minFilter = THREE.LinearMipmapLinearFilter;
          out[key] = tex;
          left -= 1;
          if (left === 0) {
            if (failed) resolve(null);
            else {
              cachedTextures = out as EarthTextures;
              resolve(cachedTextures);
            }
          }
        },
        undefined,
        () => {
          failed = true;
          left -= 1;
          if (left === 0) resolve(null);
        },
      );
    });
  });
  return pendingLoad;
}

const TRANSPARENT_TEX = (() => {
  const data = new Uint8Array([0, 0, 0, 0]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
})();

/* ── Component ────────────────────────────────────────────────────────────── */

export type EarthBodyProps = {
  /** `compact` uses fewer segments and slightly softer detail for small widgets. */
  compact?: boolean;
  active?: boolean;
  reducedMotion?: boolean;
  speed?: number;
  /** World Monitor countries + indicator draw the country colour layer on the globe. */
  countries?: WorldCountry[];
  indicator?: IndicatorId;
  markerPalette?: MarkerPalette;
  showOverlay?: boolean;
  cloudOpacity?: number;
  /** Cool rim colour (defaults to aurora blue). */
  rimColor?: string;
  /** Clouds sit on a slightly larger sphere; set false for the lightest embed. */
  clouds?: boolean;
};

export function EarthBody({
  compact = false,
  active = true,
  reducedMotion = false,
  speed = 1,
  countries,
  indicator,
  markerPalette,
  showOverlay = false,
  cloudOpacity = 0.9,
  rimColor = "#4f86ff",
  clouds = true,
}: EarthBodyProps) {
  const [tex, setTex] = useState<EarthTextures | null>(cachedTextures);
  const earthRef = useRef<THREE.Mesh>(null);
  const cloudRef = useRef<THREE.Mesh>(null);
  const sunGeo = useRef<THREE.Vector3>(sunVector(new Date()));
  const sunWorld = useMemo(() => new THREE.Vector3(0, 0.3, 1), []);
  const tmpQ = useMemo(() => new THREE.Quaternion(), []);
  const timeRef = useRef(0);
  const cloudRot = useRef(0);

  useEffect(() => {
    if (tex) return;
    let alive = true;
    loadEarthTextures().then((t) => {
      if (alive && t) setTex(t);
    });
    return () => {
      alive = false;
    };
  }, [tex]);

  useEffect(() => {
    const id = window.setInterval(() => {
      sunGeo.current.copy(sunVector(new Date()));
    }, 60_000);
    return () => window.clearInterval(id);
  }, []);

  /* Country overlay texture, rebuilt when the indicator, palette or data changes. */
  const palKey = `${markerPalette?.up ?? ""}|${markerPalette?.down ?? ""}|${markerPalette?.level ?? ""}|${markerPalette?.hot ?? ""}|${markerPalette?.neutral ?? ""}`;
  const overlay = useMemo(() => {
    if (!showOverlay || !countries || countries.length === 0 || !indicator) return null;
    return buildOverlayTexture(countries, indicator, markerPalette);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showOverlay, countries, indicator, palKey]);
  useEffect(() => () => overlay?.dispose(), [overlay]);

  const earthU = useMemo(() => {
    if (!tex) return null;
    return {
      uDay: { value: tex.day },
      uNight: { value: tex.night },
      uTopo: { value: tex.topo },
      uWater: { value: tex.water },
      uClouds: { value: tex.clouds },
      uOverlay: { value: overlay ?? TRANSPARENT_TEX },
      uSun: { value: sunGeo.current },
      uSunW: { value: sunWorld },
      uRim: { value: new THREE.Color(rimColor) },
      uTime: { value: 0 },
      uCloudShift: { value: new THREE.Vector2(-0.0024, 0.0016) },
      uHasOverlay: { value: overlay ? 1 : 0 },
      uOverlayStrength: { value: 0.92 },
      uCloudShadow: { value: 0.42 },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tex, overlay, rimColor]);

  const cloudU = useMemo(() => {
    if (!tex) return null;
    return {
      uClouds: { value: tex.clouds },
      uSun: { value: sunGeo.current },
      uOpacity: { value: cloudOpacity },
      uTime: { value: 0 },
    };
  }, [tex, cloudOpacity]);

  const innerAtmoU = useMemo(
    () => ({
      uSun: { value: sunGeo.current },
      uColor: { value: new THREE.Color(rimColor) },
      uOpacity: { value: 0.95 },
    }),
    [rimColor],
  );

  const outerAtmoU = useMemo(
    () => ({
      uColor: { value: new THREE.Color("#3a82ff") },
      uWarm: { value: new THREE.Color("#ff7a5c") },
      uSunW: { value: sunWorld },
      uPower: { value: 2.8 },
    }),
    [sunWorld],
  );

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const mesh = earthRef.current;
    if (mesh) {
      mesh.getWorldQuaternion(tmpQ);
      sunWorld.copy(sunGeo.current).applyQuaternion(tmpQ);
    }
    if (active && !reducedMotion) {
      timeRef.current += dt * Math.max(0.2, speed);
      if (cloudRef.current) {
        cloudRot.current += dt * 0.006 * Math.max(0.2, speed);
        cloudRef.current.rotation.y = cloudRot.current;
      }
    }
    const t = timeRef.current;
    if (earthU) {
      earthU.uTime.value = t;
      earthU.uCloudShift.value.set(-0.0024 - cloudRot.current / (Math.PI * 2), 0.0016);
    }
    if (cloudU) cloudU.uTime.value = t;
  });

  const earthSeg = compact ? 72 : 128;
  const cloudSeg = compact ? 48 : 88;

  if (!tex) {
    // Texture loading state: a calm physical sphere, replaced by the shader Earth in a moment.
    return (
      <mesh>
        <sphereGeometry args={[GLOBE_R, compact ? 40 : 56, compact ? 40 : 56]} />
        <meshPhysicalMaterial color="#0a1e34" roughness={0.55} metalness={0.15} emissive="#061526" emissiveIntensity={0.45} clearcoat={0.4} />
      </mesh>
    );
  }

  return (
    <group>
      <mesh ref={earthRef} renderOrder={0}>
        <sphereGeometry args={[GLOBE_R, earthSeg, earthSeg]} />
        {earthU && <shaderMaterial uniforms={earthU} vertexShader={EARTH_VERT} fragmentShader={EARTH_FRAG} toneMapped={false} />}
      </mesh>

      {/* Surface-level scattering rim */}
      <mesh scale={1.0035} renderOrder={1}>
        <sphereGeometry args={[GLOBE_R, 64, 64]} />
        <shaderMaterial
          uniforms={innerAtmoU}
          vertexShader={ATMO_VERT}
          fragmentShader={ATMO_INNER_FRAG}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>

      {/* Clouds */}
      {clouds && cloudU && (
        <mesh ref={cloudRef} scale={1.009} renderOrder={2}>
          <sphereGeometry args={[GLOBE_R, cloudSeg, cloudSeg]} />
          <shaderMaterial
            uniforms={cloudU}
            vertexShader={CLOUD_VERT}
            fragmentShader={CLOUD_FRAG}
            transparent
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      )}

      {/* Outer atmosphere halo */}
      <mesh scale={compact ? 1.075 : 1.085} renderOrder={3}>
        <sphereGeometry args={[GLOBE_R, 64, 64]} />
        <shaderMaterial
          uniforms={outerAtmoU}
          vertexShader={ATMO_VERT}
          fragmentShader={ATMO_OUTER_FRAG}
          transparent
          depthWrite={false}
          side={THREE.BackSide}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
    </group>
  );
}

export default EarthBody;
