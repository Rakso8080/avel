"use client";

/**
 * Market Terrain — React Three Fiber scene.
 *
 * Rendering only: every shape, colour and marker comes from the real
 * TerrainGrid (see data.ts). Hover/click map a raycast hit's uv back to a real
 * (asset, date) cell; motion follows the shared appearance presets and is
 * limited to the selected-point pulse, a slow dust drift and camera auto-orbit.
 */
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import { materialProps, motionFactor, qualitySpec } from "@/lib/viz/presets";
import type { VizPalette, VizSettings } from "@/lib/viz/types";
import { makeGlowTexture, seededRandom } from "@/components/viz/engine/glow";
import { buildParticleGeometry, createSoftPointsMaterial } from "@/components/viz/engine/particles";
import {
  BASE_Y,
  TERRAIN_D,
  TERRAIN_W,
  formatTerrainDate,
  heightToWorld,
  terrainMovers,
  type TerrainGrid,
  type TerrainPick,
} from "./data";
import {
  buildAssetPathGeometry,
  buildBaseBorderGeometry,
  buildBaseGridGeometry,
  buildSurfaceGeometry,
  buildSurfaceIsoLines,
  disposeGeometry,
  pickPoint,
  rowZ,
  terrainLod,
} from "./geometry";

export type TerrainSceneProps = {
  grid: TerrainGrid;
  palette: VizPalette;
  settings: VizSettings;
  reducedMotion: boolean;
  compact: boolean;
  selectedRow: number | null;
  selectedCol: number | null;
  hover: TerrainPick | null;
  onHover: (pick: TerrainPick | null) => void;
  onSelect: (pick: TerrainPick) => void;
};

/* ── Camera fit: keeps the whole surface readable at any container aspect ── */

function CameraFit({ compact }: { compact: boolean }) {
  const camera = useThree((s) => s.camera);
  const width = useThree((s) => s.size.width);
  const height = useThree((s) => s.size.height);

  useEffect(() => {
    if (!(camera instanceof THREE.PerspectiveCamera)) return;
    const aspect = Math.max(0.55, width / Math.max(1, height));
    const halfFov = THREE.MathUtils.degToRad(camera.fov) / 2;
    const halfWidth = compact ? 3.95 : 4.35;
    const halfHeight = compact ? 2.6 : 2.95;
    const distW = halfWidth / (Math.tan(halfFov) * aspect);
    const distH = halfHeight / Math.tan(halfFov);
    const minD = compact ? 7.0 : 6.4;
    const dist = Math.min(15.0, Math.max(minD, Math.max(distW, distH)));
    const target = new THREE.Vector3(0, -0.12, 0);
    const dir = new THREE.Vector3(0.3, 3.7, 7.8).normalize();
    camera.position.copy(target.clone().add(dir.multiplyScalar(dist)));
    camera.lookAt(target);
    camera.updateProjectionMatrix();
  }, [camera, width, height, compact]);

  return null;
}

/* ── Surface + iso lines + raycast ────────────────────────────────────────── */

function SurfaceMesh({
  grid,
  palette,
  settings,
  compact,
  onHover,
  onSelect,
}: {
  grid: TerrainGrid;
  palette: VizPalette;
  settings: VizSettings;
  compact: boolean;
  onHover: (pick: TerrainPick | null) => void;
  onSelect: (pick: TerrainPick) => void;
}) {
  const gl = useThree((s) => s.gl);
  const detail = qualitySpec(settings.quality).detail;
  const colsKey = grid.cols;
  const lod = useMemo(() => terrainLod(compact, detail, colsKey), [compact, detail, colsKey]);
  const geometry = useMemo(() => buildSurfaceGeometry(grid, palette, lod), [grid, palette, lod]);
  const lines = useMemo(() => buildSurfaceIsoLines(grid, lod), [grid, lod]);
  const lastHover = useRef<TerrainPick | null>(null);

  useEffect(() => () => disposeGeometry(geometry), [geometry]);
  useEffect(() => () => disposeGeometry(lines), [lines]);
  useEffect(() => {
    const el = gl.domElement;
    return () => {
      el.style.cursor = "grab";
    };
  }, [gl]);

  const pickFromUv = (uv: THREE.Vector2 | undefined): TerrainPick | null => {
    if (!uv) return null;
    const u = Math.min(1, Math.max(0, uv.x));
    const v = Math.min(1, Math.max(0, uv.y));
    return { row: Math.round(v * (grid.rows - 1)), col: Math.round(u * (grid.cols - 1)) };
  };

  const handleMove = (e: ThreeEvent<PointerEvent>) => {
    const pick = pickFromUv(e.uv);
    if (!pick) return;
    if (lastHover.current && lastHover.current.row === pick.row && lastHover.current.col === pick.col) return;
    lastHover.current = pick;
    gl.domElement.style.cursor = "pointer";
    onHover(pick);
  };

  const handleOut = () => {
    lastHover.current = null;
    gl.domElement.style.cursor = "grab";
    onHover(null);
  };

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 6) return;
    const pick = pickFromUv(e.uv);
    if (!pick) return;
    e.stopPropagation();
    onSelect(pick);
  };

  const mat = materialProps(settings.material) as {
    metalness: number;
    roughness: number;
    clearcoat?: number;
    clearcoatRoughness?: number;
    transparent?: boolean;
    opacity?: number;
    envMapIntensity?: number;
  };

  return (
    <group>
      <mesh
        geometry={geometry}
        renderOrder={2}
        onPointerMove={handleMove}
        onPointerOut={handleOut}
        onClick={handleClick}
      >
        <meshPhysicalMaterial
          vertexColors
          {...mat}
          side={THREE.DoubleSide}
          depthWrite={settings.material !== "glass"}
        />
      </mesh>
      <lineSegments geometry={lines} renderOrder={3}>
        <lineBasicMaterial color={palette.ink} transparent opacity={0.13} depthWrite={false} toneMapped={false} />
      </lineSegments>
    </group>
  );
}

/* ── Physical base frame under the terrain ────────────────────────────────── */

function BaseFrame({ palette }: { palette: VizPalette }) {
  const gridGeom = useMemo(() => buildBaseGridGeometry(), []);
  const borderGeom = useMemo(() => buildBaseBorderGeometry(), []);
  useEffect(() => () => disposeGeometry(gridGeom), [gridGeom]);
  useEffect(() => () => disposeGeometry(borderGeom), [borderGeom]);
  return (
    <group>
      <lineSegments geometry={gridGeom} renderOrder={1}>
        <lineBasicMaterial color={palette.neutral} transparent opacity={0.14} depthWrite={false} toneMapped={false} />
      </lineSegments>
      <lineSegments geometry={borderGeom} renderOrder={1}>
        <lineBasicMaterial color={palette.neutral} transparent opacity={0.4} depthWrite={false} toneMapped={false} />
      </lineSegments>
    </group>
  );
}

/* ── Biggest movers: small glow markers at the latest date ────────────────── */

function Movers({ grid, palette }: { grid: TerrainGrid; palette: VizPalette }) {
  const glowTex = useMemo(() => makeGlowTexture(96), []);
  useEffect(() => () => glowTex?.dispose(), [glowTex]);
  const movers = useMemo(() => terrainMovers(grid, 3), [grid]);
  return (
    <group>
      {movers.map((m) => {
        const color = m.returnsPct >= 0 ? palette.up : palette.down;
        const [x, y, z] = pickPoint(grid, m.row, grid.cols - 1, 0.03);
        return (
          <group key={m.symbol} position={[x, y, z]}>
            <mesh renderOrder={5}>
              <sphereGeometry args={[0.036, 16, 16]} />
              <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.75} roughness={0.25} metalness={0.2} />
            </mesh>
            {glowTex && (
              <sprite scale={[0.44, 0.44, 1]} renderOrder={4}>
                <spriteMaterial
                  map={glowTex}
                  color={color}
                  transparent
                  opacity={0.55}
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                  toneMapped={false}
                />
              </sprite>
            )}
          </group>
        );
      })}
    </group>
  );
}

/* ── Axis labels (HTML, non-interactive) ──────────────────────────────────── */

function TerrainLabels({
  grid,
  palette,
  settings,
  compact,
  selectedRow,
}: {
  grid: TerrainGrid;
  palette: VizPalette;
  settings: VizSettings;
  compact: boolean;
  selectedRow: number | null;
}) {
  if (!settings.showLabels) return null;

  const rowIndices: number[] = [];
  const rowStep = compact ? Math.max(1, Math.ceil(grid.rows / 5)) : grid.rows > 11 ? 2 : 1;
  for (let r = 0; r < grid.rows; r += rowStep) rowIndices.push(r);

  const lastCol = grid.cols - 1;
  const dateIndices = compact
    ? Array.from(new Set([0, lastCol]))
    : Array.from(new Set([0, Math.round(lastCol / 3), Math.round((2 * lastCol) / 3), lastCol]));

  return (
    <group>
      {rowIndices.map((r) => {
        const asset = grid.assets[r];
        if (!asset) return null;
        const active = selectedRow === r;
        return (
          <Html
            key={`row-${asset.symbol}`}
            position={[-TERRAIN_W / 2 - 0.12, BASE_Y + 0.06, rowZ(grid, r)]}
            pointerEvents="none"
            zIndexRange={[6, 0]}
            style={{ transform: "translate(-100%, -50%)", whiteSpace: "nowrap" }}
          >
            <span
              className="font-mono tracking-[0.04em]"
              style={{
                fontSize: compact ? 8.5 : 9.5,
                color: active ? palette.accent : "rgba(214,226,236,0.62)",
                fontWeight: active ? 700 : 500,
              }}
            >
              {asset.symbol}
            </span>
          </Html>
        );
      })}
      {dateIndices.map((c, k) => {
        const u = lastCol > 0 ? c / lastCol : 0;
        return (
          <Html
            key={`date-${c}-${k}`}
            position={[(u - 0.5) * TERRAIN_W, BASE_Y + 0.02, TERRAIN_D / 2 + 0.13]}
            pointerEvents="none"
            zIndexRange={[6, 0]}
            style={{ transform: "translate(-50%, 0)", whiteSpace: "nowrap" }}
          >
            <span
              className="font-mono tracking-[0.04em]"
              style={{ fontSize: compact ? 8.5 : 9, color: "rgba(214,226,236,0.52)" }}
            >
              {formatTerrainDate(grid.dates[Math.min(lastCol, Math.max(0, c))])}
            </span>
          </Html>
        );
      })}
    </group>
  );
}

/* ── Selected trajectory, pillar, ring and hover ring ─────────────────────── */

function Highlight({
  grid,
  palette,
  settings,
  reducedMotion,
  selectedRow,
  selectedCol,
  hover,
}: {
  grid: TerrainGrid;
  palette: VizPalette;
  settings: VizSettings;
  reducedMotion: boolean;
  selectedRow: number | null;
  selectedCol: number | null;
  hover: TerrainPick | null;
}) {
  const motion = motionFactor(settings, reducedMotion);
  const glowTex = useMemo(() => makeGlowTexture(128), []);
  useEffect(() => () => glowTex?.dispose(), [glowTex]);

  const hasSel = selectedRow !== null && selectedCol !== null;
  const selRow = hasSel ? Math.max(0, Math.min(grid.rows - 1, selectedRow as number)) : null;
  const selCol = hasSel ? Math.max(0, Math.min(grid.cols - 1, selectedCol as number)) : null;

  const pathGeometry = useMemo(() => (selRow !== null ? buildAssetPathGeometry(grid, selRow) : null), [grid, selRow]);
  useEffect(() => () => disposeGeometry(pathGeometry), [pathGeometry]);

  const hoverPick = hover
    ? {
        row: Math.max(0, Math.min(grid.rows - 1, hover.row)),
        col: Math.max(0, Math.min(grid.cols - 1, hover.col)),
      }
    : null;
  const hoverIsSame = Boolean(hoverPick && selRow !== null && hoverPick.row === selRow && hoverPick.col === selCol);

  const ringRef = useRef<THREE.Mesh>(null);
  const ringMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const glowMatRef = useRef<THREE.SpriteMaterial>(null);

  useFrame((state) => {
    if (!ringRef.current || !ringMatRef.current || !glowMatRef.current) return;
    if (motion <= 0) {
      ringRef.current.scale.setScalar(1);
      ringMatRef.current.opacity = 0.7;
      glowMatRef.current.opacity = 0.58;
      return;
    }
    const t = state.clock.elapsedTime * Math.max(0.35, settings.speed) * (0.55 + 0.45 * motion);
    const wave = 0.5 + 0.5 * Math.sin(t * 2.1);
    ringRef.current.scale.setScalar(1 + 0.3 * wave);
    ringMatRef.current.opacity = 0.8 - 0.34 * wave;
    glowMatRef.current.opacity = 0.52 + 0.24 * wave;
  });

  const selPoint = selRow !== null && selCol !== null ? pickPoint(grid, selRow, selCol, 0) : null;
  const selPillar = selPoint ? Math.max(0.03, selPoint[1] - BASE_Y) : 0;
  const hoverPoint = hoverPick ? pickPoint(grid, hoverPick.row, hoverPick.col, 0) : null;
  const hoverPillar = hoverPoint ? Math.max(0.03, hoverPoint[1] - BASE_Y) : 0;

  return (
    <group>
      {/* trajectory of the selected asset, lifted slightly above the surface */}
      {pathGeometry && (
        <mesh geometry={pathGeometry} renderOrder={5}>
          <meshBasicMaterial color={palette.accent} transparent opacity={0.92} toneMapped={false} depthWrite={false} />
        </mesh>
      )}

      {/* selected point: pillar + pulse ring + core + glow */}
      {selPoint && selRow !== null && selCol !== null && (
        <group>
          <mesh position={[selPoint[0], BASE_Y + selPillar / 2, selPoint[2]]} renderOrder={4}>
            <cylinderGeometry args={[0.007, 0.007, selPillar, 6]} />
            <meshBasicMaterial color={palette.accent} transparent opacity={0.45} depthWrite={false} toneMapped={false} />
          </mesh>
          <mesh ref={ringRef} position={[selPoint[0], selPoint[1] + 0.06, selPoint[2]]} rotation={[Math.PI / 2, 0, 0]} renderOrder={6}>
            <torusGeometry args={[0.15, 0.013, 8, 44]} />
            <meshBasicMaterial ref={ringMatRef} color={palette.accent} transparent opacity={0.72} depthWrite={false} toneMapped={false} />
          </mesh>
          <mesh position={[selPoint[0], selPoint[1] + 0.025, selPoint[2]]} renderOrder={7}>
            <sphereGeometry args={[0.058, 18, 18]} />
            <meshPhysicalMaterial color={palette.ink} emissive={palette.accent} emissiveIntensity={0.85} roughness={0.22} metalness={0.35} />
          </mesh>
          {glowTex && (
            <sprite position={[selPoint[0], selPoint[1] + 0.045, selPoint[2]]} scale={[0.95, 0.95, 1]} renderOrder={5}>
              <spriteMaterial
                ref={glowMatRef}
                map={glowTex}
                color={palette.accent}
                transparent
                opacity={0.58}
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                toneMapped={false}
              />
            </sprite>
          )}
        </group>
      )}

      {/* hovered cell: thin pillar + small ring (hidden when it is the selected cell) */}
      {hoverPoint && hoverPick && !hoverIsSame && (
        <group>
          <mesh position={[hoverPoint[0], BASE_Y + hoverPillar / 2, hoverPoint[2]]} renderOrder={4}>
            <cylinderGeometry args={[0.004, 0.004, hoverPillar, 5]} />
            <meshBasicMaterial color={palette.ink} transparent opacity={0.18} depthWrite={false} toneMapped={false} />
          </mesh>
          <mesh position={[hoverPoint[0], hoverPoint[1] + 0.035, hoverPoint[2]]} rotation={[Math.PI / 2, 0, 0]} renderOrder={6}>
            <torusGeometry args={[0.075, 0.008, 6, 28]} />
            <meshBasicMaterial color={palette.ink} transparent opacity={0.55} depthWrite={false} toneMapped={false} />
          </mesh>
        </group>
      )}
    </group>
  );
}

/* ── Restrained background dust (decorative, deterministic) ───────────────── */

function Dust({
  settings,
  reducedMotion,
  palette,
}: {
  settings: VizSettings;
  reducedMotion: boolean;
  palette: VizPalette;
}) {
  const detail = qualitySpec(settings.quality).detail;
  const count = Math.round(Math.min(240, Math.max(24, 80 * settings.particleDensity * detail)));
  const seeds = useMemo(() => {
    const rand = seededRandom(4242);
    const out: { p: [number, number, number]; color: string; size: number }[] = [];
    for (let i = 0; i < count; i += 1) {
      out.push({
        p: [(rand() - 0.5) * 17, 0.15 + rand() * 4.4, (rand() - 0.5) * 13],
        color: rand() > 0.7 ? palette.accent : rand() > 0.4 ? palette.cool : palette.neutral,
        size: 0.4 + rand() * 1.5,
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count, palette.accent, palette.cool, palette.neutral]);
  const geometry = useMemo(() => buildParticleGeometry(seeds), [seeds]);
  const material = useMemo(() => createSoftPointsMaterial(0.085, 0.34), []);
  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );

  const ref = useRef<THREE.Points>(null);
  const drift = motionFactor(settings, reducedMotion) * settings.speed;
  useFrame((_, delta) => {
    if (!ref.current || drift <= 0) return;
    ref.current.rotation.y += Math.min(delta, 0.05) * 0.011 * drift;
  });

  return <points ref={ref} geometry={geometry} material={material} frustumCulled={false} renderOrder={0} />;
}

/* ── Scene root ───────────────────────────────────────────────────────────── */

export default function TerrainScene({
  grid,
  palette,
  settings,
  reducedMotion,
  compact,
  selectedRow,
  selectedCol,
  hover,
  onHover,
  onSelect,
}: TerrainSceneProps) {
  return (
    <>
      <CameraFit compact={compact} />
      <Dust settings={settings} reducedMotion={reducedMotion} palette={palette} />
      <SurfaceMesh grid={grid} palette={palette} settings={settings} compact={compact} onHover={onHover} onSelect={onSelect} />
      <BaseFrame palette={palette} />
      <Movers grid={grid} palette={palette} />
      <Highlight
        grid={grid}
        palette={palette}
        settings={settings}
        reducedMotion={reducedMotion}
        selectedRow={selectedRow}
        selectedCol={selectedCol}
        hover={hover}
      />
      <TerrainLabels grid={grid} palette={palette} settings={settings} compact={compact} selectedRow={selectedRow} />
    </>
  );
}

/** Point in world space for a cell (used by tests or overlays if needed). */
export function terrainWorldPoint(grid: TerrainGrid, row: number, col: number): [number, number, number] {
  return pickPoint(grid, row, col, 0);
}

/** Keep heightToWorld referenced for tree-shaking clarity of the module's API. */
export const terrainHeightToWorld = heightToWorld;
