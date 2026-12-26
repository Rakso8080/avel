/**
 * Market Terrain — geometry builders (Three.js, no React).
 *
 * World layout: x = time (left → right), z = asset row (front → back), y = height.
 * The surface mesh carries uv = (time 0..1, asset 0..1), so raycast hits map
 * directly back to a real (asset, date) cell.
 */
import * as THREE from "three";
import type { VizPalette } from "@/lib/viz/types";
import {
  BASE_Y,
  TERRAIN_D,
  TERRAIN_W,
  heightToWorld,
  sampleGrid,
  type TerrainGrid,
} from "./data";

export type TerrainLod = { colsGeo: number; rowSub: number };

export type TerrainGeoOptions = { colsGeo: number; rowSub: number };

/** Geometry density from the quality preset and whether the view is compact. */
export function terrainLod(compact: boolean, detail: number, dataCols: number): TerrainGeoOptions {
  const colsCap = compact ? 44 : detail >= 1.4 ? 84 : detail >= 0.95 ? 70 : 46;
  const colsGeo = Math.min(Math.max(8, dataCols - 1), colsCap);
  const rowSub = compact ? 2 : detail >= 1.4 ? 5 : detail >= 0.95 ? 4 : 2;
  return { colsGeo, rowSub };
}

/* ── Colour ramp ──────────────────────────────────────────────────────────── */

const rampCache = new Map<string, { zero: THREE.Color; up: THREE.Color; down: THREE.Color }>();

function rampFor(palette: VizPalette) {
  let entry = rampCache.get(palette.id);
  if (!entry) {
    entry = {
      zero: new THREE.Color(palette.neutral).multiplyScalar(0.4),
      up: new THREE.Color(palette.up),
      down: new THREE.Color(palette.down),
    };
    rampCache.set(palette.id, entry);
  }
  return entry;
}

/** Diverging colour for a cumulative return: palette.down ← dark neutral → palette.up. */
export function colorForReturn(ret: number, absMax: number, palette: VizPalette): [number, number, number] {
  const ramp = rampFor(palette);
  const t = Math.max(-1, Math.min(1, (Number.isFinite(ret) ? ret : 0) / Math.max(absMax, 0.5)));
  const mag = Math.pow(Math.abs(t), 0.72);
  const target = t >= 0 ? ramp.up : ramp.down;
  const r = ramp.zero.r + (target.r - ramp.zero.r) * mag;
  const g = ramp.zero.g + (target.g - ramp.zero.g) * mag;
  const b = ramp.zero.b + (target.b - ramp.zero.b) * mag;
  return [Math.min(1, Math.max(0, r)), Math.min(1, Math.max(0, g)), Math.min(1, Math.max(0, b))];
}

/** CSS colour string for the same ramp (used by small legends). */
export function colorForReturnCss(ret: number, absMax: number, palette: VizPalette): string {
  const [r, g, b] = colorForReturn(ret, absMax, palette);
  return `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;
}

/* ── Surface ──────────────────────────────────────────────────────────────── */

export function buildSurfaceGeometry(grid: TerrainGrid, palette: VizPalette, opts: TerrainGeoOptions): THREE.BufferGeometry {
  const colsGeo = Math.max(2, opts.colsGeo);
  const rowsGeo = Math.max(1, (grid.rows - 1) * opts.rowSub);
  const vx = colsGeo + 1;
  const vz = rowsGeo + 1;
  const count = vx * vz;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const indices: number[] = [];

  for (let j = 0; j < vz; j += 1) {
    const v = j / rowsGeo;
    for (let i = 0; i < vx; i += 1) {
      const u = i / colsGeo;
      const idx = j * vx + i;
      const h = sampleGrid(grid.height, u, v);
      const r = sampleGrid(grid.ret, u, v);
      const y = heightToWorld(h, grid);
      positions[idx * 3] = (u - 0.5) * TERRAIN_W;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = (0.5 - v) * TERRAIN_D;
      const [cr, cg, cb] = colorForReturn(r, grid.retAbsMax, palette);
      colors[idx * 3] = cr;
      colors[idx * 3 + 1] = cg;
      colors[idx * 3 + 2] = cb;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
    }
  }

  for (let j = 0; j < rowsGeo; j += 1) {
    for (let i = 0; i < colsGeo; i += 1) {
      const a = j * vx + i;
      const b = a + 1;
      const c = a + vx;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/* ── Iso lines that follow the surface (asset rows + time slices) ─────────── */

export function buildSurfaceIsoLines(grid: TerrainGrid, opts: TerrainGeoOptions): THREE.BufferGeometry {
  const colsGeo = Math.max(2, opts.colsGeo);
  const positions: number[] = [];

  // One line per asset row, running through time.
  for (let a = 0; a < grid.rows; a += 1) {
    const v = grid.rows > 1 ? a / (grid.rows - 1) : 0;
    let prev: [number, number, number] | null = null;
    for (let i = 0; i <= colsGeo; i += 1) {
      const u = i / colsGeo;
      const p: [number, number, number] = [
        (u - 0.5) * TERRAIN_W,
        heightToWorld(sampleGrid(grid.height, u, v), grid) + 0.004,
        (0.5 - v) * TERRAIN_D,
      ];
      if (prev) positions.push(prev[0], prev[1], prev[2], p[0], p[1], p[2]);
      prev = p;
    }
  }

  // Time slices across all assets.
  const slices = 10;
  const steps = Math.max(10, grid.rows * 2);
  for (let k = 1; k < slices; k += 1) {
    const u = k / slices;
    let prev: [number, number, number] | null = null;
    for (let s = 0; s <= steps; s += 1) {
      const v = s / steps;
      const p: [number, number, number] = [
        (u - 0.5) * TERRAIN_W,
        heightToWorld(sampleGrid(grid.height, u, v), grid) + 0.004,
        (0.5 - v) * TERRAIN_D,
      ];
      if (prev) positions.push(prev[0], prev[1], prev[2], p[0], p[1], p[2]);
      prev = p;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeBoundingSphere();
  return geometry;
}

/* ── Base frame ───────────────────────────────────────────────────────────── */

export function buildBaseGridGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const xSteps = 8;
  const zSteps = 6;
  for (let i = 0; i <= xSteps; i += 1) {
    const x = -TERRAIN_W / 2 + (i / xSteps) * TERRAIN_W;
    positions.push(x, BASE_Y, -TERRAIN_D / 2, x, BASE_Y, TERRAIN_D / 2);
  }
  for (let j = 0; j <= zSteps; j += 1) {
    const z = -TERRAIN_D / 2 + (j / zSteps) * TERRAIN_D;
    positions.push(-TERRAIN_W / 2, BASE_Y, z, TERRAIN_W / 2, BASE_Y, z);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

export function buildBaseBorderGeometry(): THREE.BufferGeometry {
  const y = BASE_Y + 0.002;
  const hw = TERRAIN_W / 2 + 0.06;
  const hd = TERRAIN_D / 2 + 0.06;
  const positions = [
    -hw, y, -hd, hw, y, -hd,
    hw, y, -hd, hw, y, hd,
    hw, y, hd, -hw, y, hd,
    -hw, y, hd, -hw, y, -hd,
    // corner ticks rising a little, so the base reads as a physical plinth
    -hw, BASE_Y, -hd, -hw, BASE_Y + 0.12, -hd,
    hw, BASE_Y, -hd, hw, BASE_Y + 0.12, -hd,
    hw, BASE_Y, hd, hw, BASE_Y + 0.12, hd,
    -hw, BASE_Y, hd, -hw, BASE_Y + 0.12, hd,
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

/* ── Selected asset trajectory ────────────────────────────────────────────── */

export function buildAssetPathGeometry(grid: TerrainGrid, row: number): THREE.BufferGeometry {
  const safeRow = Math.max(0, Math.min(grid.rows - 1, row));
  const v = grid.rows > 1 ? safeRow / (grid.rows - 1) : 0;
  const steps = Math.min(96, Math.max(28, grid.cols - 1));
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < steps; i += 1) {
    const u = i / (steps - 1);
    pts.push(
      new THREE.Vector3(
        (u - 0.5) * TERRAIN_W,
        heightToWorld(sampleGrid(grid.height, u, v), grid) + 0.024,
        (0.5 - v) * TERRAIN_D,
      ),
    );
  }
  const curve = new THREE.CatmullRomCurve3(pts, false, "centripetal");
  return new THREE.TubeGeometry(curve, steps, 0.015, 5, false);
}

/* ── Point helpers ────────────────────────────────────────────────────────── */

/** World position of a real (asset row, date col) cell. */
export function pickPoint(grid: TerrainGrid, row: number, col: number, lift = 0): [number, number, number] {
  const r = Math.max(0, Math.min(grid.rows - 1, row));
  const c = Math.max(0, Math.min(grid.cols - 1, col));
  const u = grid.cols > 1 ? c / (grid.cols - 1) : 0;
  const v = grid.rows > 1 ? r / (grid.rows - 1) : 0;
  return [(u - 0.5) * TERRAIN_W, heightToWorld(grid.height[r][c], grid) + lift, (0.5 - v) * TERRAIN_D];
}

/** Row z coordinate on the terrain. */
export function rowZ(grid: TerrainGrid, row: number): number {
  const v = grid.rows > 1 ? Math.max(0, Math.min(grid.rows - 1, row)) / (grid.rows - 1) : 0;
  return (0.5 - v) * TERRAIN_D;
}

export function disposeGeometry(geometry: THREE.BufferGeometry | null | undefined): void {
  try {
    geometry?.dispose();
  } catch {
    /* ignore */
  }
}
