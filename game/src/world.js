// The Kestrel Isles: a seeded island archipelago, its airfield, villages, forests, sailboats, clouds and ring course.
import { MeshBuilder } from './gl.js';

export const RUNWAY = { x: 0, z: 0, halfW: 22, halfL: 620, h: 18 };
export const WORLD_HALF = 3600;
const GRID = 280;

function hash(ix, iz, seed) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function vnoise(x, z, seed) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz, seed), b = hash(ix + 1, iz, seed), c = hash(ix, iz + 1, seed), d = hash(ix + 1, iz + 1, seed);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}

export function fbm(x, z, seed, oct = 5) {
  let s = 0, amp = 0.5, f = 1, norm = 0;
  for (let i = 0; i < oct; i++) {
    s += vnoise(x * f, z * f, seed + i * 17) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2.03;
  }
  return s / norm;
}

const smooth = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Ground height in metres at world (x, z); below 0 is sea floor. */
export function terrainHeight(x, z) {
  const r = Math.hypot(x * 0.85, z) / 2500;
  const mask = 1 - smooth(0.5, 1.05, r);
  let h = (fbm(x / 1100, z / 1100, 7) - 0.36) * 430;
  h += 720 * Math.exp(-((x + 700) ** 2 + (z + 950) ** 2) / 650 ** 2) * (0.55 + 0.6 * fbm(x / 300, z / 300, 3));
  h += 400 * Math.exp(-((x - 1150) ** 2 + (z + 150) ** 2) / 420 ** 2) * (0.6 + 0.5 * fbm(x / 250, z / 250, 5));
  // secondary craggy ridge for sharper silhouette
  h += 190 * Math.exp(-((x + 1450) ** 2 + (z - 350) ** 2) / 480 ** 2) * (0.5 + 0.7 * fbm(x / 210, z / 210, 19));
  h = h * mask - 70 * (1 - mask);
  // a ring of small islets out to sea
  const islet = fbm(x / 420, z / 420, 41);
  if (r > 0.9 && r < 1.5) h = Math.max(h, (islet - 0.62) * 600);
  // the airfield is cut flat
  const dx = Math.max(Math.abs(x - RUNWAY.x) - RUNWAY.halfW - 60, 0);
  const dz = Math.max(Math.abs(z - RUNWAY.z) - RUNWAY.halfL - 90, 0);
  const w = smooth(0, 380, Math.hypot(dx, dz));
  return RUNWAY.h + (h - RUNWAY.h) * w;
}

export function groundHeight(x, z) {
  return Math.max(0, terrainHeight(x, z));
}

export function onRunway(x, z) {
  return Math.abs(x - RUNWAY.x) < RUNWAY.halfW + 4 && Math.abs(z - RUNWAY.z) < RUNWAY.halfL;
}

function groundColor(h, slope, x, z) {
  const j = (hash(Math.floor(x / 29), Math.floor(z / 29), 9) - 0.5) * 0.05;
  if (h < 1.5) return [0.60 + j, 0.54 + j, 0.39];
  if (h < 8.5) return [0.76 + j, 0.69 + j, 0.49 + j];
  if (h > 455 && slope > 0.64) return [0.92, 0.94, 0.98];
  if (h > 495) return [0.90, 0.93, 0.98];
  if (slope < 0.74 && h > 55) return [0.36 + j, 0.35 + j, 0.33 + j];
  if (h > 325) return [0.43 + j, 0.41 + j, 0.38];
  const meadow = fbm(x / 460, z / 460, 23);
  if (meadow > 0.55 && h < 165) return [0.39 + j, 0.46 + j, 0.21];
  if (h > 170) return [0.16 + j, 0.30 + j, 0.14];
  return [0.22 + j, 0.38 + j, 0.17];
}

export function buildTerrain() {
  const cell = (WORLD_HALF * 2) / GRID;
  const H = [];
  for (let i = 0; i <= GRID; i++) {
    H.push([]);
    for (let k = 0; k <= GRID; k++) H[i].push(terrainHeight(-WORLD_HALF + i * cell, -WORLD_HALF + k * cell));
  }
  const N = [];
  for (let i = 0; i <= GRID; i++) {
    N.push([]);
    for (let k = 0; k <= GRID; k++) {
      const hL = H[Math.max(0, i - 1)][k];
      const hR = H[Math.min(GRID, i + 1)][k];
      const hD = H[i][Math.max(0, k - 1)];
      const hU = H[i][Math.min(GRID, k + 1)];
      const nx = hL - hR, ny = cell * 2, nz = hD - hU;
      const l = Math.hypot(nx, ny, nz) || 1;
      N[i].push([nx / l, ny / l, nz / l]);
    }
  }
  const C = [];
  for (let i = 0; i <= GRID; i++) {
    C.push([]);
    const x = -WORLD_HALF + i * cell;
    for (let k = 0; k <= GRID; k++) {
      const z = -WORLD_HALF + k * cell;
      C[i].push(groundColor(H[i][k], N[i][k][1], x, z));
    }
  }
  const b = new MeshBuilder();
  for (let i = 0; i < GRID; i++)
    for (let k = 0; k < GRID; k++) {
      const x0 = -WORLD_HALF + i * cell, z0 = -WORLD_HALF + k * cell, x1 = x0 + cell, z1 = z0 + cell;
      const p00 = [x0, H[i][k], z0], p10 = [x1, H[i + 1][k], z0], p01 = [x0, H[i][k + 1], z1], p11 = [x1, H[i + 1][k + 1], z1];
      if (Math.max(p00[1], p10[1], p01[1], p11[1]) < -18) continue;
      b.triNC(p00, p10, p11, N[i][k], N[i + 1][k], N[i + 1][k + 1], C[i][k], C[i + 1][k], C[i + 1][k + 1]);
      b.triNC(p00, p11, p01, N[i][k], N[i + 1][k + 1], N[i][k + 1], C[i][k], C[i + 1][k + 1], C[i][k + 1]);
    }
  return b.data;
}

/**
 * Encode physical water depth into vertex color for Beer-Lambert absorption & organic shoreline surf:
 *   r = near-shore surf proximity (1.0 right at beach y=0, exponential decay over 11m depth)
 *   g = shallow-shelf turquoise factor (exponential decay over 38m depth)
 *   b = ultra-near beach feathering (1.0 for depth < 0.5m, 0.0 past 4m)
 */
function waterDepthColor(depth) {
  const d = Math.max(0, depth);
  const surf = Math.exp(-d / 10.5);
  const shelf = Math.exp(-d / 38.0);
  const edge = 1 - smooth(-0.4, 3.8, depth);
  return [surf, shelf, edge];
}

export function buildWater() {
  const b = new MeshBuilder();
  const up = [0, 1, 0];
  // fine 140x140 inner grid around the islands for smooth curved coastlines & Beer-Lambert depth
  const inner = 4200, nIn = 140, stepIn = (inner * 2) / nIn;
  const C = [];
  for (let i = 0; i <= nIn; i++) {
    C.push([]);
    const x = -inner + i * stepIn;
    for (let k = 0; k <= nIn; k++) {
      const z = -inner + k * stepIn;
      const d = -terrainHeight(x, z);
      C[i].push(waterDepthColor(d));
    }
  }
  for (let i = 0; i < nIn; i++)
    for (let k = 0; k < nIn; k++) {
      const x0 = -inner + i * stepIn, z0 = -inner + k * stepIn, x1 = x0 + stepIn, z1 = z0 + stepIn;
      b.triNC([x0, 0, z0], [x1, 0, z0], [x1, 0, z1], up, up, up, C[i][k], C[i + 1][k], C[i + 1][k + 1]);
      b.triNC([x0, 0, z0], [x1, 0, z1], [x0, 0, z1], up, up, up, C[i][k], C[i + 1][k + 1], C[i][k + 1]);
    }
  // outer ocean apron extending to the horizon
  const S = 42000, deep = waterDepthColor(180);
  const ring = [
    [-S, -S, S, -inner],
    [-S, inner, S, S],
    [-S, -inner, -inner, inner],
    [inner, -inner, S, inner],
  ];
  for (const [x0, z0, x1, z1] of ring) {
    b.triN([x0, 0, z0], [x1, 0, z0], [x1, 0, z1], up, up, up, deep);
    b.triN([x0, 0, z0], [x1, 0, z1], [x0, 0, z1], up, up, up, deep);
  }
  return b.data;
}

/** Forests, villages, sailboats, airfield buildings and runway markings. Returns { solid, foliage, glow }. */
export function buildProps() {
  const b = new MeshBuilder();
  const f = []; // interleaved 11 floats/vertex: pos(3), nrm(3), col(3), uv(2) for alpha-tested foliage cards
  const g = new MeshBuilder();
  const R = RUNWAY, y = R.h;

  const pushCard = (p0, p1, p2, p3, n0, n1, n2, n3, col, u0, u1, v0 = 0, v1 = 1) => {
    const vtx = (p, n, u, v) => f.push(p[0], p[1], p[2], n[0], n[1], n[2], col[0], col[1], col[2], u, v);
    vtx(p0, n0, u0, v1); vtx(p1, n1, u1, v1); vtx(p2, n2, u1, v0);
    vtx(p0, n0, u0, v1); vtx(p2, n2, u1, v0); vtx(p3, n3, u0, v0);
  };

  // runway gravel shoulders, dark weathered asphalt, centreline & edge lines
  b.quad([-R.halfW - 7, y + 0.08, -R.halfL - 24], [R.halfW + 7, y + 0.08, -R.halfL - 24], [R.halfW + 7, y + 0.08, R.halfL + 24], [-R.halfW - 7, y + 0.08, R.halfL + 24], [0.48, 0.49, 0.43]);
  b.quad([-R.halfW, y + 0.15, -R.halfL], [R.halfW, y + 0.15, -R.halfL], [R.halfW, y + 0.15, R.halfL], [-R.halfW, y + 0.15, R.halfL], [0.16, 0.17, 0.19]);
  const white = [0.95, 0.95, 0.92];
  const rubber = [0.09, 0.09, 0.10];
  // tire rubber touchdown skid marks
  for (const end of [-1, 1]) {
    for (const s of [-1, 1]) {
      const z0 = end * (R.halfL - 95);
      const z1 = end * (R.halfL - 270);
      b.quad([s * 5.2 - 1.6, y + 0.18, Math.min(z0, z1)], [s * 5.2 + 1.6, y + 0.18, Math.min(z0, z1)], [s * 5.2 + 1.6, y + 0.18, Math.max(z0, z1)], [s * 5.2 - 1.6, y + 0.18, Math.max(z0, z1)], rubber);
    }
  }
  for (let z = -R.halfL + 90; z < R.halfL - 90; z += 50) b.quad([-0.85, y + 0.2, z], [0.85, y + 0.2, z], [0.85, y + 0.2, z + 28], [-0.85, y + 0.2, z + 28], white);
  for (const end of [-1, 1]) {
    for (let s = -7; s <= 7; s++) {
      if (s === 0) continue;
      const x = s * 2.7, z = end * (R.halfL - 8);
      b.quad([x - 0.9, y + 0.2, z - 22], [x + 0.9, y + 0.2, z - 22], [x + 0.9, y + 0.2, z + 6], [x - 0.9, y + 0.2, z + 6], white);
    }
    for (const s of [-1, 1]) {
      const z = end * (R.halfL - 150);
      b.quad([s * 9 - 2.4, y + 0.2, z - 26], [s * 9 + 2.4, y + 0.2, z - 26], [s * 9 + 2.4, y + 0.2, z + 26], [s * 9 - 2.4, y + 0.2, z + 26], white);
    }
  }
  b.quad([-R.halfW, y + 0.2, -R.halfL], [-R.halfW + 0.85, y + 0.2, -R.halfL], [-R.halfW + 0.85, y + 0.2, R.halfL], [-R.halfW, y + 0.2, R.halfL], white);
  b.quad([R.halfW - 0.85, y + 0.2, -R.halfL], [R.halfW, y + 0.2, -R.halfL], [R.halfW, y + 0.2, R.halfL], [R.halfW - 0.85, y + 0.2, R.halfL], white);

  // edge, threshold, approach & PAPI glide-slope lights
  for (let z = -R.halfL; z <= R.halfL; z += 55) for (const s of [-1, 1]) g.box(s * (R.halfW + 2.2), y + 0.7, z, 0.9, 0.9, 0.9, [1, 0.85, 0.42]);
  for (let k = 1; k <= 12; k++) for (let s = -2; s <= 2; s++) g.box(s * 4, y + 1.0, R.halfL + 30 + k * 28, 1.1, 1.1, 1.1, k % 2 ? [1, 1, 0.9] : [1, 0.28, 0.18]);
  for (let s = -3; s <= 3; s++) g.box(s * 6, y + 0.6, R.halfL + 4, 1.0, 1.0, 1.0, [0.28, 1, 0.4]);
  // PAPI lights (2 white, 2 red) on west side of aiming point
  for (let p = 0; p < 4; p++) {
    const col = p < 2 ? [1.0, 0.96, 0.85] : [1.0, 0.20, 0.15];
    g.box(-R.halfW - 10 - p * 4.5, y + 1.2, R.halfL - 150, 1.8, 1.2, 1.8, col);
  }

  // taxiway, yellow centrelines, apron, hangars with open doors & control tower
  b.quad([-R.halfW, y + 0.12, -45], [-130, y + 0.12, -45], [-130, y + 0.12, -10], [-R.halfW, y + 0.12, -10], [0.24, 0.25, 0.27]);
  b.quad([-R.halfW, y + 0.18, -28.5], [-130, y + 0.18, -28.5], [-130, y + 0.18, -26.5], [-R.halfW, y + 0.18, -26.5], [0.95, 0.78, 0.18]);
  b.quad([-235, y + 0.12, -165], [-130, y + 0.12, -165], [-130, y + 0.12, 125], [-235, y + 0.12, 125], [0.30, 0.31, 0.33]);
  for (let i = 0; i < 3; i++) {
    const z = -120 + i * 70;
    b.box(-200, y + 9, z, 44, 18, 50, [0.76, 0.78, 0.81]);
    b.box(-177.5, y + 6.5, z, 1.2, 13, 30, [0.14, 0.16, 0.19]); // hangar door recess
    b.taper(-200, y + 21, z, 46, 6.5, 52, 0.18, [0.64, 0.20, 0.16], 1);
  }
  b.box(-150, y + 14, 90, 9.5, 28, 9.5, [0.88, 0.87, 0.82]);
  b.box(-150, y + 29, 90, 15, 2.2, 15, [0.62, 0.64, 0.68]);
  b.box(-150, y + 32.5, 90, 13.5, 5, 13.5, [0.14, 0.28, 0.42]); // cab glass
  b.box(-150, y + 35.8, 90, 16, 1.8, 16, [0.62, 0.64, 0.68]);
  g.box(-150, y + 38.2, 90, 1.8, 2.2, 1.8, [1.0, 0.2, 0.18]);

  // windsock pole
  b.cyl(-60, y + 5, -300, 0.25, 0.18, 10, 8, [0.92, 0.92, 0.92], 'y', true, true);
  b.taper(-60, y + 9.5, -303, 1.8, 1.8, 6, 0.4, [1, 0.45, 0.1], 0.4);

  // villages
  const roofs = [[0.66, 0.22, 0.16], [0.26, 0.34, 0.52], [0.54, 0.34, 0.18], [0.72, 0.56, 0.28]];
  const village = (vx, vz, count, spread, seed) => {
    for (let i = 0; i < count; i++) {
      const x = vx + (hash(i, seed, 3) - 0.5) * spread, z = vz + (hash(i, seed, 4) - 0.5) * spread;
      const h = terrainHeight(x, z);
      if (h < 4 || onRunway(x, z) || Math.abs(x) < 70) continue;
      const w = 8 + hash(i, seed, 5) * 8, d = 8 + hash(i, seed, 6) * 6, ht = 5 + hash(i, seed, 7) * 5;
      b.box(x, h + ht / 2, z, w, ht, d, [0.92, 0.88, 0.80]);
      b.taper(x, h + ht + 2.2, z, w + 1.4, 4.4, d + 1.4, 0.08, roofs[i % 4], 1);
    }
  };
  village(180, 120, 32, 270, 1);
  village(-700, 1300, 24, 300, 2);
  village(1250, 900, 20, 260, 3);
  village(400, -1300, 16, 240, 4);

  // smooth cylindrical striped lighthouse on the south cape
  const lx = 300, lz = 2050, lh = Math.max(terrainHeight(lx, lz), 2);
  b.cyl(lx, lh + 10, lz, 4.2, 3.2, 20, 12, [0.95, 0.95, 0.95], 'y', true, true);
  b.cyl(lx, lh + 21, lz, 3.3, 2.8, 7, 12, [0.88, 0.16, 0.12], 'y', true, true);
  b.cyl(lx, lh + 27, lz, 2.8, 2.5, 6, 12, [0.95, 0.95, 0.95], 'y', true, true);
  b.cyl(lx, lh + 32, lz, 3.4, 3.4, 1.4, 12, [0.22, 0.24, 0.28], 'y', true, true);
  g.cyl(lx, lh + 34.5, lz, 2.1, 2.1, 3.6, 10, [1.0, 0.94, 0.62], 'y', true, true);
  b.cone(lx, lh + 36.2, lz, 3.0, 3.2, [0.85, 0.16, 0.12], 12, 0);

  // coastal sailboats/yachts scattered in the bays
  const boats = [
    [-420, 2250, 0.4], [-180, 1950, -0.7], [560, 2150, 1.1], [150, 2480, 0.2],
    [1380, 1450, 2.1], [-1420, 1120, -1.5], [1620, -350, 0.9], [-980, -2050, 2.7],
    [900, -1900, -0.4], [220, 1780, 1.6],
  ];
  for (const [bx, bz, rot] of boats) {
    if (terrainHeight(bx, bz) > -3) continue;
    const cs = Math.cos(rot), sn = Math.sin(rot);
    const P = (lx2, ly2, lz2) => [bx + lx2 * cs - lz2 * sn, ly2, bz + lx2 * sn + lz2 * cs];
    b.box(bx, 1.2, bz, 5.5, 2.0, 14, [0.95, 0.95, 0.96]);
    b.quad(P(0, 2.2, 0), P(0, 19, 0), P(0, 4.2, -9.5), P(0, 2.2, -9.5), [0.98, 0.97, 0.94], P(1, 7, -3));
    b.quad(P(0, 2.2, 0.8), P(0, 15, 0.8), P(0, 3.6, 6.8), P(0, 2.2, 6.8), [0.94, 0.95, 0.98], P(-1, 7, 3));
  }

  // organic alpha-tested broadleaf & conifer trees (crossed textured foliage cards + grounded trunks)
  const trunkCol = [0.22, 0.15, 0.10];
  for (let gx = -2600; gx < 2600; gx += 30)
    for (let gz = -2600; gz < 2600; gz += 30) {
      const x = gx + (hash(gx, gz, 11) - 0.5) * 24, z = gz + (hash(gx, gz, 12) - 0.5) * 24;
      if (fbm(x / 380, z / 380, 31) < 0.50) continue;
      const h = terrainHeight(x, z);
      if (h < 12.5 || h > 345) continue;
      if (Math.abs(x) < 280 && Math.abs(z) < 900) continue;
      const hDx = Math.abs(terrainHeight(x + 8, z) - terrainHeight(x - 8, z)) / 16;
      const hDz = Math.abs(terrainHeight(x, z + 8) - terrainHeight(x, z - 8)) / 16;
      if (Math.hypot(hDx, hDz) > 0.65) continue;
      const s = 0.78 + hash(gx, gz, 13) * 0.88;
      const rot = hash(gx, gz, 15) * 6.283;
      const pine = h > 110;
      const hue = (hash(gx, gz, 14) - 0.5) * 0.10;
      const warm = (hash(gx, gz, 16) - 0.5) * 0.08;
      // trunk rooted -2.8m into terrain slope so zero trees ever float
      b.cyl(x, h + 1.4 * s, z, 0.72 * s, 0.34 * s, 8.6 * s, 6, trunkCol, 'y', false, true);

      if (pine) {
        // Right half of foliage atlas (u: 0.52..0.98): feathery layered conifer pine
        const col = [0.64 + warm, 0.72 + hue, 0.62 - warm * 0.3];
        const hw = 7.4 * s, ht = 21.5 * s, y0 = h - 0.8 * s, y1 = y0 + ht;
        for (let k = 0; k < 3; k++) {
          const a = rot + (k * Math.PI) / 3;
          const ca = Math.cos(a), sa = Math.sin(a);
          const nL = [-ca * 0.7, 0.55, -sa * 0.7];
          const nR = [ca * 0.7, 0.55, sa * 0.7];
          const nTop = [0, 0.96, 0];
          pushCard(
            [x - ca * hw, y0, z - sa * hw],
            [x + ca * hw, y0, z + sa * hw],
            [x + ca * hw, y1, z + sa * hw],
            [x - ca * hw, y1, z - sa * hw],
            nL, nR, nTop, nTop, col, 0.51, 0.99, 0.02, 0.99,
          );
        }
      } else {
        // Left half of foliage atlas (u: 0.01..0.49): organic clustered broadleaf oak/olive canopy
        const col = [0.62 + warm, 0.70 + hue, 0.52 - warm * 0.35];
        const hw = 7.8 * s, ht = 15.2 * s, y0 = h + 1.2 * s, y1 = y0 + ht;
        // 3 intersecting vertical leafy cards with outward dome normals for 3D spherical lighting
        for (let k = 0; k < 3; k++) {
          const a = rot + (k * Math.PI) / 3;
          const ca = Math.cos(a), sa = Math.sin(a);
          const nBL = [-ca * 0.78, 0.18, -sa * 0.78];
          const nBR = [ca * 0.78, 0.18, sa * 0.78];
          const nTL = [-ca * 0.42, 0.88, -sa * 0.42];
          const nTR = [ca * 0.42, 0.88, sa * 0.42];
          pushCard(
            [x - ca * hw, y0, z - sa * hw],
            [x + ca * hw, y0, z + sa * hw],
            [x + ca * hw, y1, z + sa * hw],
            [x - ca * hw, y1, z - sa * hw],
            nBL, nBR, nTR, nTL, col, 0.01, 0.49, 0.02, 0.98,
          );
        }
        // top horizontal canopy umbrella card so trees also look full & organic from straight above (2-turn.jpg!)
        const cy = y0 + ht * 0.58;
        const cr = hw * 0.82;
        const ca = Math.cos(rot), sa = Math.sin(rot);
        const pt = (lx, lz) => [x + lx * ca - lz * sa, cy, z + lx * sa + lz * ca];
        const nU = [0, 0.98, 0];
        pushCard(pt(-cr, -cr), pt(cr, -cr), pt(cr, cr), pt(-cr, cr), nU, nU, nU, nU, col, 0.03, 0.47, 0.06, 0.78);
      }
    }
  return { solid: b.data, foliage: f, glow: g.data };
}

export function buildClouds() {
  const b = new MeshBuilder();
  for (let i = 0; i < 62; i++) {
    const a = hash(i, 1, 77) * Math.PI * 2, r = 550 + hash(i, 2, 77) * 4800;
    const cx = Math.cos(a) * r, cz = Math.sin(a) * r, cy = 620 + hash(i, 3, 77) * 460;
    const parts = 4 + Math.floor(hash(i, 4, 77) * 5);
    for (let p = 0; p < parts; p++) {
      const s = 55 + hash(i, p + 10, 77) * 80;
      const lift = (1 - Math.abs(p - parts / 2) / (parts * 0.6)) * 28;
      b.blob(
        cx + (p - parts / 2) * s * 0.78,
        cy + lift + hash(i, p + 20, 77) * 20,
        cz + (hash(i, p + 30, 77) - 0.5) * s * 0.9,
        s * 1.35, s * 0.58, s * 1.05, [0.98, 0.98, 1.0],
      );
    }
  }
  return b.data;
}

export function buildRing() {
  const b = new MeshBuilder();
  // inner glowing energy torus
  b.torus(19.6, 1.55, 40, 10, [1.0, 0.96, 0.86]);
  // 4 sleek structural air-race pylon fins at cardinal points
  const fin = [0.22, 0.24, 0.28];
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    b.box(ca * 21.8, sa * 21.8, 0, Math.abs(ca) > 0.5 ? 3.2 : 1.8, Math.abs(sa) > 0.5 ? 3.2 : 1.8, 4.2, fin);
  }
  return b.data;
}

/** The rally course: eight gates around the isles ending on final approach to runway 36. */
export function buildCourse() {
  const pts = [
    [-1150, 320, 1250], [-1600, 400, -150], [-1050, 620, -1500], [250, 470, -1850],
    [1350, 380, -950], [1650, 300, 450], [950, 230, 1750], [0, 150, 2350],
  ];
  const rings = pts.map((p) => ({ pos: [p[0], Math.max(p[1], terrainHeight(p[0], p[2]) + 100), p[2]], normal: [0, 0, -1] }));
  for (let i = 0; i < rings.length; i++) {
    const nb = i + 1 < rings.length ? rings[i + 1].pos : [0, RUNWAY.h, RUNWAY.halfL];
    const prev = i > 0 ? rings[i - 1].pos : [-600, 320, 2700];
    let d = [nb[0] - prev[0], 0, nb[2] - prev[2]];
    if (i === rings.length - 1) d = [0, 0, -1];
    const l = Math.hypot(d[0], d[2]);
    rings[i].normal = [d[0] / l, 0, d[2] / l];
  }
  return rings;
}

/** A north-up map of the isles for the HUD, `size` pixels square. */
export function buildMinimap(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let py = 0; py < size; py++)
    for (let px = 0; px < size; px++) {
      const x = (px / size - 0.5) * WORLD_HALF * 2, z = (py / size - 0.5) * WORLD_HALF * 2;
      const h = terrainHeight(x, z);
      let col = h < 0 ? [22, 72, 110] : h < 9 ? [220, 202, 148] : h > 420 ? [242, 244, 248] : h > 200 ? [88, 114, 72] : [64, 134, 64];
      if (h < 0 && h > -16) col = [38, 132, 142];
      else if (h < 0) col = [18, 62 + Math.max(-45, h) * 0.4, 108];
      const o = (py * size + px) * 4;
      img.data[o] = col[0];
      img.data[o + 1] = col[1];
      img.data[o + 2] = col[2];
      img.data[o + 3] = 255;
    }
  ctx.putImageData(img, 0, 0);
  return c;
}
