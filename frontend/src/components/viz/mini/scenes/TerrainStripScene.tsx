"use client";

/**
 * Terrain Strip — compact market terrain on a machined instrument slab.
 *
 * Height and colour are the cumulative return of every asset over the window.
 * Time runs left to right, assets run front to back. The slab has anodised
 * edges, calibrated ticks and row labels; the selected asset is traced with a
 * bright path, an end beacon and a value label. Hover maps the ray to a real
 * (asset, date) cell and moves a polished marker to that cell.
 */
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import type { ThreeEvent } from "@react-three/fiber";
import { RoundedBox } from "@react-three/drei";
import { VizCanvas } from "@/components/viz/engine/VizCanvas";
import { ResponsiveCamera } from "@/components/viz/engine/ResponsiveCamera";
import { VIZ_PALETTES, fmtSigned, motionFactor } from "@/lib/viz/presets";
import type { TerrainAsset, VizPalette, VizSettings } from "@/lib/viz/types";
import { Dust, ObsidianFloor, PillSprite, StageGlow, useGlowTexture } from "../kit";

export type HoverCell = { a: number; t: number };

export type TerrainStripSceneProps = {
  assets: TerrainAsset[];
  selected: number;
  hover: HoverCell | null;
  onHover: (cell: HoverCell | null) => void;
  onSelect: (index: number) => void;
  settings: VizSettings;
  reducedMotion: boolean;
  active: boolean;
  resetSignal: number;
};

const WIDTH = 4.2;
const DEPTH = 2.4;
const HEIGHT = 0.62;
const BASE_Y = -0.62;
const SLAB_Y = BASE_Y - 0.12;
const FLOOR_Y = -1.02;

type GeoData = { geometry: THREE.BufferGeometry; rows: number; cols: number; maxAbs: number };

function buildTerrainGeometry(assets: TerrainAsset[], palette: VizPalette): GeoData | null {
  if (assets.length === 0) return null;
  const rows = assets.length;
  const cols = Math.min(...assets.map((a) => a.series.length));
  if (cols < 2) return null;
  let maxAbs = 0.5;
  for (const a of assets) {
    for (let t = 0; t < cols; t += 1) maxAbs = Math.max(maxAbs, Math.abs(a.series[t] - 100));
  }
  const positions = new Float32Array(rows * cols * 3);
  const colors = new Float32Array(rows * cols * 3);
  const base = new THREE.Color("#152a40");
  const up = new THREE.Color(palette.up);
  const down = new THREE.Color(palette.down);
  const c = new THREE.Color();
  for (let a = 0; a < rows; a += 1) {
    const series = assets[a].series;
    for (let t = 0; t < cols; t += 1) {
      const idx = (a * cols + t) * 3;
      const ret = series[t] - 100;
      const k = Math.min(1, Math.abs(ret) / maxAbs);
      positions[idx] = (t / (cols - 1) - 0.5) * WIDTH;
      positions[idx + 1] = (ret / maxAbs) * HEIGHT + 0.04;
      positions[idx + 2] = (0.5 - a / Math.max(1, rows - 1)) * DEPTH;
      c.copy(base).lerp(ret >= 0 ? up : down, Math.pow(k, 0.72) * 0.95);
      colors[idx] = c.r;
      colors[idx + 1] = c.g;
      colors[idx + 2] = c.b;
    }
  }
  const indices: number[] = [];
  for (let a = 0; a < rows - 1; a += 1) {
    for (let t = 0; t < cols - 1; t += 1) {
      const i00 = a * cols + t;
      const i01 = a * cols + t + 1;
      const i10 = (a + 1) * cols + t;
      const i11 = (a + 1) * cols + t + 1;
      indices.push(i00, i10, i11, i00, i11, i01);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return { geometry, rows, cols, maxAbs };
}

/** Ticks along the front and back edges of the slab. */
function SlabTicks({ color, opacity }: { color: string; opacity: number }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const count = 22;
  useEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3(1.5, 1.4, 1.5);
    const p = new THREE.Vector3();
    for (let i = 0; i < count; i += 1) {
      const x = -WIDTH / 2 + (i / (count - 1)) * WIDTH;
      p.set(x, SLAB_Y + 0.075, DEPTH / 2 + 0.085);
      m.compose(p, q, s);
      mesh.setMatrixAt(i, m);
      p.set(x, SLAB_Y + 0.075, -DEPTH / 2 - 0.085);
      m.compose(p, q, s);
      mesh.setMatrixAt(i + count, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }, []);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, count * 2]} frustumCulled={false}>
      <boxGeometry args={[0.011, 0.06, 0.011]} />
      <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} toneMapped={false} />
    </instancedMesh>
  );
}

function SelectedPath({
  asset,
  edge,
  cols,
  maxAbs,
  palette,
  reducedMotion,
}: {
  asset: TerrainAsset;
  edge: number;
  cols: number;
  maxAbs: number;
  palette: VizPalette;
  reducedMotion: boolean;
}) {
  const markerRef = useRef<THREE.Group>(null);
  const ringMat = useRef<THREE.MeshBasicMaterial>(null);

  const { geometry, end } = useMemo(() => {
    const pts: THREE.Vector3[] = [];
    for (let t = 0; t < cols; t += 1) {
      const ret = (asset.series[t] ?? 100) - 100;
      pts.push(new THREE.Vector3((t / (cols - 1) - 0.5) * WIDTH, (ret / maxAbs) * HEIGHT + 0.065, (0.5 - edge) * DEPTH));
    }
    const curve = new THREE.CatmullRomCurve3(pts, false, "centripetal");
    const tube = new THREE.TubeGeometry(curve, Math.min(72, Math.max(28, cols * 2)), 0.0085, 6, false);
    return { geometry: tube, end: pts[pts.length - 1] };
  }, [asset, edge, cols, maxAbs]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  useFrame((state) => {
    if (markerRef.current) {
      const t = state.clock.elapsedTime;
      markerRef.current.position.y = reducedMotion ? 0 : Math.sin(t * 1.8) * 0.03;
    }
    if (ringMat.current) {
      const wave = reducedMotion ? 0.5 : 0.5 + 0.5 * Math.sin(state.clock.elapsedTime * 2.2);
      ringMat.current.opacity = 0.5 + 0.3 * wave;
    }
  });

  const positive = asset.returns_pct >= 0;
  const color = positive ? palette.up : palette.down;

  return (
    <>
      <mesh geometry={geometry} renderOrder={5} frustumCulled={false}>
        <meshBasicMaterial color={palette.accent} transparent opacity={0.95} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </mesh>
      <group ref={markerRef} position={end}>
        <mesh>
          <sphereGeometry args={[0.045, 24, 24]} />
          <meshPhysicalMaterial color={palette.ink} emissive={palette.ink} emissiveIntensity={0.4} metalness={0.6} roughness={0.14} clearcoat={1} clearcoatRoughness={0.06} envMapIntensity={1.5} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.03, 0]}>
          <ringGeometry args={[0.065, 0.088, 36]} />
          <meshBasicMaterial ref={ringMat} color={color} transparent opacity={0.7} side={THREE.DoubleSide} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
        </mesh>
        <mesh position={[0, 0.18, 0]}>
          <cylinderGeometry args={[0.003, 0.003, 0.3, 6]} />
          <meshBasicMaterial color={palette.ink} transparent opacity={0.5} depthWrite={false} toneMapped={false} />
        </mesh>
        <PillSprite text={`${asset.symbol} ${fmtSigned(asset.returns_pct)}`} color={color} position={[0, 0.48, 0]} height={0.155} />
      </group>
    </>
  );
}

function SceneContent({ assets, selected, hover, onHover, onSelect, settings, reducedMotion, active, resetSignal }: TerrainStripSceneProps) {
  const palette = VIZ_PALETTES[settings.palette];
  const glowTex = useGlowTexture();
  const mf = motionFactor(settings, reducedMotion);
  const geo = useMemo(
    () => buildTerrainGeometry(assets, palette),
    // palette colours are the only fields used from the palette object
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [assets, palette.up, palette.down],
  );
  useEffect(() => () => geo?.geometry.dispose(), [geo]);

  const hoverPoint = useMemo(() => {
    if (!geo || !hover) return null;
    const asset = assets[hover.a];
    if (!asset) return null;
    const t = Math.max(0, Math.min(geo.cols - 1, hover.t));
    const ret = asset.series[t] - 100;
    return {
      position: [
        (t / (geo.cols - 1) - 0.5) * WIDTH,
        (ret / geo.maxAbs) * HEIGHT + 0.055,
        (0.5 - hover.a / Math.max(1, geo.rows - 1)) * DEPTH,
      ] as [number, number, number],
    };
  }, [geo, hover, assets]);

  const handleMove = (e: ThreeEvent<PointerEvent>) => {
    if (!geo) return;
    const p = e.point;
    const t = Math.max(0, Math.min(geo.cols - 1, Math.round((p.x / WIDTH + 0.5) * (geo.cols - 1))));
    const a = Math.max(0, Math.min(geo.rows - 1, Math.round((0.5 - p.z / DEPTH) * (geo.rows - 1))));
    onHover({ a, t });
  };

  const selectedAsset = assets[selected] ?? assets[0] ?? null;

  return (
    <>
      <ResponsiveCamera position={[0, 2.0, 4.85]} target={[0, -0.1, 0]} maxScale={1.9} />
      <StageGlow glowTex={glowTex} palette={palette} coolPos={[0, 0.9, -5.6]} coolScale={14.5} accentPos={[0, 0.5, -5.4]} accentScale={7.0} />
      <Dust count={Math.round(70 * Math.max(0.5, settings.particleDensity))} seed={4242} radius={3.2} height={2.7} y={0.4} palette={palette} size={0.17} opacity={0.4} />

      {/* Obsidian stage under the slab */}
      <ObsidianFloor radius={3.5} y={FLOOR_Y} palette={palette} rings={[2.7, 3.08]} minimal />

      {/* Machined instrument slab */}
      <RoundedBox args={[5.06, 0.17, 3.12]} radius={0.05} smoothness={4} position={[0, SLAB_Y, 0]}>
        <meshPhysicalMaterial color="#0d1c2d" metalness={0.88} roughness={0.28} clearcoat={0.7} clearcoatRoughness={0.2} envMapIntensity={1.05} />
      </RoundedBox>
      {/* Anodised edge strips */}
      {([
        [0, SLAB_Y + 0.088, DEPTH / 2 + 0.06, WIDTH + 0.12, 0.014],
        [0, SLAB_Y + 0.088, -DEPTH / 2 - 0.06, WIDTH + 0.12, 0.014],
      ] as [number, number, number, number, number][]).map(([x, y, z, w, h], i) => (
        <mesh key={i} position={[x, y, z]}>
          <boxGeometry args={[w, h, h]} />
          <meshBasicMaterial color={palette.cool} transparent opacity={0.32} depthWrite={false} toneMapped={false} />
        </mesh>
      ))}
      {([
        [WIDTH / 2 + 0.06, SLAB_Y + 0.088, 0],
        [-WIDTH / 2 - 0.06, SLAB_Y + 0.088, 0],
      ] as [number, number, number][]).map(([x, y, z], i) => (
        <mesh key={`s${i}`} position={[x, y, z]}>
          <boxGeometry args={[0.014, 0.014, DEPTH + 0.12]} />
          <meshBasicMaterial color={palette.cool} transparent opacity={0.22} depthWrite={false} toneMapped={false} />
        </mesh>
      ))}
      <SlabTicks color={palette.cool} opacity={0.34} />

      {geo && (
        <>
          <mesh
            geometry={geo.geometry}
            receiveShadow
            onPointerMove={handleMove}
            onPointerOut={() => onHover(null)}
            onClick={(e: ThreeEvent<MouseEvent>) => {
              e.stopPropagation();
              if (!hover) return;
              onSelect(hover.a);
            }}
          >
            <meshPhysicalMaterial
              vertexColors
              side={THREE.DoubleSide}
              metalness={0.4}
              roughness={0.24}
              clearcoat={0.85}
              clearcoatRoughness={0.15}
              envMapIntensity={1.25}
            />
          </mesh>
          {/* Fine survey lines */}
          <mesh geometry={geo.geometry} raycast={() => null} renderOrder={2}>
            <meshBasicMaterial color={palette.ink} wireframe transparent opacity={0.055} depthWrite={false} toneMapped={false} />
          </mesh>
        </>
      )}

      {/* Zero-return reference hairline on the slab top */}
      <mesh position={[0, 0.052, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[WIDTH, 0.005]} />
        <meshBasicMaterial color={palette.ink} transparent opacity={0.1} depthWrite={false} toneMapped={false} />
      </mesh>

      {geo && selectedAsset && (
        <SelectedPath
          asset={selectedAsset}
          edge={Math.min(selected, geo.rows - 1) / Math.max(1, geo.rows - 1)}
          cols={geo.cols}
          maxAbs={geo.maxAbs}
          palette={palette}
          reducedMotion={reducedMotion}
        />
      )}

      {/* Hover marker */}
      {hoverPoint && (
        <group position={hoverPoint.position}>
          {glowTex && (
            <sprite scale={[0.55, 0.55, 1]} renderOrder={5}>
              <spriteMaterial map={glowTex} color={palette.ink} transparent opacity={0.4} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
            </sprite>
          )}
          <mesh renderOrder={6}>
            <sphereGeometry args={[0.042, 20, 20]} />
            <meshPhysicalMaterial color={palette.ink} emissive={palette.ink} emissiveIntensity={0.4} metalness={0.6} roughness={0.14} clearcoat={1} envMapIntensity={1.5} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.028, 0]} renderOrder={5}>
            <ringGeometry args={[0.06, 0.082, 32]} />
            <meshBasicMaterial color={palette.accent} transparent opacity={0.7} side={THREE.DoubleSide} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
          </mesh>
        </group>
      )}
    </>
  );
}

export default function TerrainStripScene(props: TerrainStripSceneProps) {
  const { settings, reducedMotion, active, resetSignal } = props;
  return (
    <VizCanvas
      settings={settings}
      reducedMotion={reducedMotion}
      active={active}
      resetSignal={resetSignal}
      cameraPosition={[0, 2.0, 4.85]}
      fov={38}
      near={0.05}
      far={80}
      orbit={{
        target: [0, -0.1, 0],
        minDistance: 2.9,
        maxDistance: 11,
        minPolarAngle: 0.3,
        maxPolarAngle: 1.42,
        rotateSpeed: 0.55,
        zoomSpeed: 0.65,
        autoRotateSpeed: 0.45,
        enablePan: false,
      }}
    >
      <SceneContent {...props} />
    </VizCanvas>
  );
}
