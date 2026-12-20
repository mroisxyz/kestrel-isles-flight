// The Kestrel Isles: a seeded island archipelago, its airfield, villages, forests, clouds and the ring course.
import { MeshBuilder } from './gl.js';

export const RUNWAY = { x: 0, z: 0, halfW: 22, halfL: 620, h: 18 };
export const WORLD_HALF = 3600;
const GRID = 180;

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
  const j = (hash(Math.floor(x / 37), Math.floor(z / 37), 9) - 0.5) * 0.08;
  if (h < 1.5) return [0.76 + j, 0.7 + j, 0.5];
  if (h < 9) return [0.86 + j, 0.8 + j, 0.58 + j];
  if (slope < 0.72 && h > 60) return [0.47 + j, 0.45 + j, 0.42 + j];
  if (h > 470) return [0.95, 0.96, 0.98];
  if (h > 330) return [0.55 + j, 0.53 + j, 0.48];
  const meadow = fbm(x / 500, z / 500, 23);
  if (meadow > 0.56 && h < 160) return [0.62 + j, 0.68 + j, 0.3];
  if (h > 170) return [0.25 + j, 0.45 + j, 0.2];
  return [0.33 + j, 0.58 + j, 0.24];
}

export function buildTerrain() {
  const cell = (WORLD_HALF * 2) / GRID;
  const H = [];
  for (let i = 0; i <= GRID; i++) {
    H.push([]);
    for (let k = 0; k <= GRID; k++) H[i].push(terrainHeight(-WORLD_HALF + i * cell, -WORLD_HALF + k * cell));
  }
  const b = new MeshBuilder();
  for (let i = 0; i < GRID; i++)
    for (let k = 0; k < GRID; k++) {
      const x0 = -WORLD_HALF + i * cell, z0 = -WORLD_HALF + k * cell, x1 = x0 + cell, z1 = z0 + cell;
      const p00 = [x0, H[i][k], z0], p10 = [x1, H[i + 1][k], z0], p01 = [x0, H[i][k + 1], z1], p11 = [x1, H[i + 1][k + 1], z1];
      if (Math.max(p00[1], p10[1], p01[1], p11[1]) < -20) continue;
      for (const t of [[p00, p10, p11], [p00, p11, p01]]) {
        const hAvg = (t[0][1] + t[1][1] + t[2][1]) / 3;
        const e1 = [t[1][0] - t[0][0], t[1][1] - t[0][1], t[1][2] - t[0][2]];
        const e2 = [t[2][0] - t[0][0], t[2][1] - t[0][1], t[2][2] - t[0][2]];
        const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        const slope = Math.abs(n[1]) / Math.hypot(...n);
        b.tri(t[0], t[1], t[2], groundColor(hAvg, slope, t[0][0], t[0][2]));
      }
    }
  return b.data;
}

export function buildWater() {
  const b = new MeshBuilder();
  const S = 40000, n = 8, step = (S * 2) / n;
  for (let i = 0; i < n; i++)
    for (let k = 0; k < n; k++) {
      const x0 = -S + i * step, z0 = -S + k * step;
      b.quad([x0, 0, z0], [x0 + step, 0, z0], [x0 + step, 0, z0 + step], [x0, 0, z0 + step], [0.12, 0.38, 0.55]);
    }
  return b.data;
}

/** Forests, villages, the airfield buildings and runway paint. Returns { solid, glow } vertex data. */
export function buildProps() {
  const b = new MeshBuilder();
  const g = new MeshBuilder();
  const R = RUNWAY, y = R.h;
  // runway asphalt, shoulders, paint
  b.quad([-R.halfW - 6, y + 0.08, -R.halfL - 20], [R.halfW + 6, y + 0.08, -R.halfL - 20], [R.halfW + 6, y + 0.08, R.halfL + 20], [-R.halfW - 6, y + 0.08, R.halfL + 20], [0.55, 0.56, 0.5]);
  b.quad([-R.halfW, y + 0.15, -R.halfL], [R.halfW, y + 0.15, -R.halfL], [R.halfW, y + 0.15, R.halfL], [-R.halfW, y + 0.15, R.halfL], [0.2, 0.21, 0.23]);
  const white = [0.95, 0.95, 0.92];
  for (let z = -R.halfL + 90; z < R.halfL - 90; z += 50) b.quad([-0.8, y + 0.2, z], [0.8, y + 0.2, z], [0.8, y + 0.2, z + 28], [-0.8, y + 0.2, z + 28], white);
  for (const end of [-1, 1]) {
    for (let s = -7; s <= 7; s++) {
      if (s === 0) continue;
      const x = s * 2.7, z = end * (R.halfL - 8);
      b.quad([x - 0.9, y + 0.2, z - 22], [x + 0.9, y + 0.2, z - 22], [x + 0.9, y + 0.2, z + 6], [x - 0.9, y + 0.2, z + 6], white);
    }
    // aiming point blocks
    for (const s of [-1, 1]) {
      const z = end * (R.halfL - 150);
      b.quad([s * 9 - 2, y + 0.2, z - 25], [s * 9 + 2, y + 0.2, z - 25], [s * 9 + 2, y + 0.2, z + 25], [s * 9 - 2, y + 0.2, z + 25], white);
    }
  }
  b.quad([-R.halfW, y + 0.2, -R.halfL], [-R.halfW + 0.8, y + 0.2, -R.halfL], [-R.halfW + 0.8, y + 0.2, R.halfL], [-R.halfW, y + 0.2, R.halfL], white);
  b.quad([R.halfW - 0.8, y + 0.2, -R.halfL], [R.halfW, y + 0.2, -R.halfL], [R.halfW, y + 0.2, R.halfL], [R.halfW - 0.8, y + 0.2, R.halfL], white);
  // edge and approach lights
  for (let z = -R.halfL; z <= R.halfL; z += 60) for (const s of [-1, 1]) g.box(s * (R.halfW + 2), y + 0.6, z, 0.9, 0.9, 0.9, [1, 0.85, 0.45]);
  for (let k = 1; k <= 10; k++) for (let s = -2; s <= 2; s++) g.box(s * 4, y + 1, R.halfL + 30 + k * 30, 1.1, 1.1, 1.1, k % 2 ? [1, 1, 0.9] : [1, 0.3, 0.2]);
  for (let s = -3; s <= 3; s++) g.box(s * 6, y + 0.6, R.halfL + 4, 1, 1, 1, [0.3, 1, 0.4]);
  // taxiway, apron, hangars and tower to the west
  b.quad([-R.halfW, y + 0.12, -40], [-130, y + 0.12, -40], [-130, y + 0.12, -10], [-R.halfW, y + 0.12, -10], [0.3, 0.31, 0.32]);
  b.quad([-230, y + 0.12, -160], [-130, y + 0.12, -160], [-130, y + 0.12, 120], [-230, y + 0.12, 120], [0.36, 0.37, 0.38]);
  for (let i = 0; i < 3; i++) {
    const z = -120 + i * 70;
    b.box(-200, y + 9, z, 44, 18, 50, [0.72, 0.74, 0.78]);
    b.taper(-200, y + 21, z, 44, 6, 50, 0.2, [0.62, 0.2, 0.17], 1);
  }
  b.box(-150, y + 14, 90, 9, 28, 9, [0.86, 0.85, 0.8]);
  b.box(-150, y + 31, 90, 14, 6, 14, [0.2, 0.32, 0.42]);
  g.box(-150, y + 35, 90, 2, 2, 2, [1, 0.2, 0.2]);
  // windsock pole
  b.box(-60, y + 5, -300, 0.5, 10, 0.5, [0.9, 0.9, 0.9]);
  b.taper(-60, y + 9.5, -303, 1.8, 1.8, 6, 0.4, [1, 0.45, 0.1], 0.4);
  // villages
  const roofs = [[0.68, 0.22, 0.16], [0.3, 0.36, 0.55], [0.55, 0.34, 0.2], [0.75, 0.6, 0.3]];
  const village = (vx, vz, count, spread, seed) => {
    for (let i = 0; i < count; i++) {
      const x = vx + (hash(i, seed, 3) - 0.5) * spread, z = vz + (hash(i, seed, 4) - 0.5) * spread;
      const h = terrainHeight(x, z);
      if (h < 4 || onRunway(x, z) || Math.abs(x) < 70) continue;
      const w = 8 + hash(i, seed, 5) * 8, d = 8 + hash(i, seed, 6) * 6, ht = 5 + hash(i, seed, 7) * 5;
      b.box(x, h + ht / 2, z, w, ht, d, [0.92, 0.88, 0.8]);
      b.taper(x, h + ht + 2, z, w + 1, 4, d + 1, 0.05, roofs[i % 4], 1);
    }
  };
  village(180, 120, 28, 260, 1);
  village(-700, 1300, 22, 300, 2);
  village(1250, 900, 18, 260, 3);
  village(400, -1300, 14, 240, 4);
  // lighthouse on the south cape
  const lx = 300, lz = 2050, lh = Math.max(terrainHeight(lx, lz), 2);
  b.taper(lx, lh + 15, lz, 7, 30, 7, 0.6, [0.95, 0.95, 0.95], 0.6);
  b.box(lx, lh + 22, lz, 5.2, 4, 5.2, [0.85, 0.15, 0.12]);
  g.box(lx, lh + 32, lz, 4, 3, 4, [1, 0.95, 0.6]);
  // forests
  for (let gx = -2600; gx < 2600; gx += 34)
    for (let gz = -2600; gz < 2600; gz += 34) {
      const x = gx + (hash(gx, gz, 11) - 0.5) * 30, z = gz + (hash(gx, gz, 12) - 0.5) * 30;
      if (fbm(x / 380, z / 380, 31) < 0.53) continue;
      const h = terrainHeight(x, z);
      if (h < 12 || h > 340) continue;
      if (Math.abs(x) < 280 && Math.abs(z) < 900) continue;
      const s = 0.7 + hash(gx, gz, 13) * 0.8;
      const pine = h > 150;
      const col = pine ? [0.12, 0.33 + hash(gx, gz, 14) * 0.08, 0.17] : [0.2 + hash(gx, gz, 14) * 0.1, 0.45, 0.16];
      if (pine) b.cone(x, h - 1, z, 5 * s, 18 * s, col, 5, hash(gx, gz, 15) * 3);
      else b.blob(x, h + 7 * s, z, 6 * s, 6 * s, 6 * s, col);
    }
  return { solid: b.data, glow: g.data };
}

export function buildClouds() {
  const b = new MeshBuilder();
  for (let i = 0; i < 46; i++) {
    const a = hash(i, 1, 77) * Math.PI * 2, r = 600 + hash(i, 2, 77) * 4200;
    const cx = Math.cos(a) * r, cz = Math.sin(a) * r, cy = 650 + hash(i, 3, 77) * 350;
    const parts = 3 + Math.floor(hash(i, 4, 77) * 4);
    for (let p = 0; p < parts; p++) {
      const s = 50 + hash(i, p + 10, 77) * 70;
      b.blob(cx + (p - parts / 2) * s * 0.9, cy + hash(i, p + 20, 77) * 25, cz + (hash(i, p + 30, 77) - 0.5) * s, s * 1.3, s * 0.55, s, [1, 1, 1]);
    }
  }
  return b.data;
}

export function buildRing() {
  const b = new MeshBuilder();
  b.torus(20, 2.2, 28, 6, [1, 1, 1]);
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
    const a = rings[i].pos, nb = i + 1 < rings.length ? rings[i + 1].pos : [0, RUNWAY.h, RUNWAY.halfL];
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
      let col = h < 0 ? [30, 80, 120] : h < 9 ? [220, 205, 150] : h > 420 ? [240, 240, 245] : h > 200 ? [95, 120, 80] : [70, 140, 70];
      if (h < 0) col = [20 + h * 0.1, 70 + h * 0.15, 115];
      const o = (py * size + px) * 4;
      img.data[o] = col[0];
      img.data[o + 1] = col[1];
      img.data[o + 2] = col[2];
      img.data[o + 3] = 255;
    }
  ctx.putImageData(img, 0, 0);
  return c;
}
