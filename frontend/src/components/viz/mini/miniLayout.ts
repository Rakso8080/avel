/**
 * Pure layout helpers for compact 3D widgets.
 * Deterministic (no Math.random) so a scene looks the same on every render.
 */

/**
 * Place assets in 3D using correlation distance: d = 1.35 - 0.95 * rho.
 * Strongly correlated assets pull together, negatively correlated assets push
 * apart. A deterministic Fibonacci-sphere start plus 180 stress-descent steps.
 */
export function correlationLayout3D(matrix: (number | null)[][]): [number, number, number][] {
  const n = matrix.length;
  if (n === 0) return [];
  const pos: [number, number, number][] = [];
  for (let i = 0; i < n; i += 1) {
    const t = n === 1 ? 0.5 : i / (n - 1);
    const y = 1 - 2 * t;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const ang = i * 2.399963229728653;
    const jitter = 0.86 + 0.14 * Math.sin(i * 12.9898 + 0.5);
    pos.push([Math.cos(ang) * r * jitter, y * jitter, Math.sin(ang) * r * jitter]);
  }
  if (n === 1) return pos;

  const want = (rho: number | null | undefined): number => {
    if (rho === null || rho === undefined || !Number.isFinite(rho)) return 1.15;
    const clamped = Math.max(-1, Math.min(1, rho));
    return 1.35 - 0.95 * clamped;
  };

  for (let iter = 0; iter < 180; iter += 1) {
    const step = 0.03 * (1 - iter / 240);
    const fx = new Float64Array(n);
    const fy = new Float64Array(n);
    const fz = new Float64Array(n);
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        let dx = pos[j][0] - pos[i][0];
        let dy = pos[j][1] - pos[i][1];
        let dz = pos[j][2] - pos[i][2];
        let dist = Math.hypot(dx, dy, dz);
        if (dist < 1e-4) {
          dx = 0.011 * (i - j) + 0.004;
          dy = 0.008;
          dz = 0.006;
          dist = Math.hypot(dx, dy, dz);
        }
        const diff = ((dist - want(matrix[i]?.[j] ?? null)) / dist) * step;
        const ux = dx * diff;
        const uy = dy * diff;
        const uz = dz * diff;
        fx[i] += ux; fy[i] += uy; fz[i] += uz;
        fx[j] -= ux; fy[j] -= uy; fz[j] -= uz;
      }
    }
    for (let i = 0; i < n; i += 1) {
      // weak pull towards the centre keeps the cloud compact
      fx[i] -= pos[i][0] * step * 0.06;
      fy[i] -= pos[i][1] * step * 0.06;
      fz[i] -= pos[i][2] * step * 0.06;
      pos[i][0] += fx[i];
      pos[i][1] += fy[i];
      pos[i][2] += fz[i];
    }
  }
  const maxAbs = Math.max(...pos.map((p) => Math.hypot(p[0], p[1], p[2])), 0.001);
  const scale = 1.42 / maxAbs;
  return pos.map((p) => [p[0] * scale, p[1] * scale, p[2] * scale]);
}

/** Pair correlations for one symbol, sorted by absolute strength (strongest first). */
export function topCorrelations(
  symbols: string[],
  matrix: (number | null)[][],
  symbol: string,
  limit = 3,
): { symbol: string; rho: number; index: number }[] {
  const idx = symbols.indexOf(symbol);
  if (idx < 0 || !matrix[idx]) return [];
  const out: { symbol: string; rho: number; index: number }[] = [];
  for (let j = 0; j < symbols.length; j += 1) {
    if (j === idx) continue;
    const rho = matrix[idx][j];
    if (rho === null || rho === undefined || !Number.isFinite(rho)) continue;
    out.push({ symbol: symbols[j], rho, index: j });
  }
  out.sort((a, b) => Math.abs(b.rho) - Math.abs(a.rho));
  return out.slice(0, limit);
}

/** Strongest absolute pairs in a matrix. */
export function strongestPairs(
  symbols: string[],
  matrix: (number | null)[][],
  limit = 14,
  threshold = 0,
): { a: string; b: string; rho: number; i: number; j: number }[] {
  const out: { a: string; b: string; rho: number; i: number; j: number }[] = [];
  for (let i = 0; i < symbols.length; i += 1) {
    for (let j = i + 1; j < symbols.length; j += 1) {
      const rho = matrix[i]?.[j];
      if (rho === null || rho === undefined || !Number.isFinite(rho)) continue;
      if (Math.abs(rho) < threshold) continue;
      out.push({ a: symbols[i], b: symbols[j], rho, i, j });
    }
  }
  out.sort((x, y) => Math.abs(y.rho) - Math.abs(x.rho));
  return out.slice(0, limit);
}
