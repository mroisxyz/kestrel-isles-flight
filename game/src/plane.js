// The Kestrel K-2 sport plane: sculpted low-poly/smooth hybrid model and arcade flight model.
import { MeshBuilder, v3 } from './gl.js';
import { groundHeight, onRunway, RUNWAY } from './world.js';

export const GEAR_HEIGHT = 1.72;
const STALL = 31;

/** Add a tapered airfoil wing segment extending from x0 to x1 with optional dihedral. */
function addWingSide(b, side, xIn, xOut, yIn, yOut, zLeadIn, zLeadOut, cIn, cOut, tIn, tOut, col, tipCol) {
  const mk = (x, y, zL, c, t) => [
    [x, y + t * 0.15, zL],
    [x, y + t * 0.58, zL - c * 0.30],
    [x, y + t * 0.28, zL - c * 0.72],
    [x, y, zL - c],
    [x, y - t * 0.22, zL - c * 0.65],
    [x, y - t * 0.38, zL - c * 0.28],
  ];
  const xMid = xIn + (xOut - xIn) * 0.86;
  const f = 0.86;
  const yMid = yIn + (yOut - yIn) * f;
  const zMid = zLeadIn + (zLeadOut - zLeadIn) * f;
  const cMid = cIn + (cOut - cIn) * f;
  const tMid = tIn + (tOut - tIn) * f;
  const sec = (r0, r1, clr) => {
    const center = [(r0[0][0] + r1[0][0]) / 2, (r0[1][1] + r0[5][1]) / 2, (r0[0][2] + r0[3][2]) / 2];
    for (let i = 0; i < 6; i++) {
      const j = (i + 1) % 6;
      b.quad(r0[i], r0[j], r1[j], r1[i], clr, center);
    }
  };
  const rIn = mk(side * xIn, yIn, zLeadIn, cIn, tIn);
  const rMid = mk(side * xMid, yMid, zMid, cMid, tMid);
  const rOut = mk(side * xOut, yOut, zLeadOut, cOut, tOut);
  sec(rIn, rMid, col);
  sec(rMid, rOut, tipCol);
  // wingtip cap + upturned sport winglet
  b.quad(rOut[0], rOut[1], rOut[2], rOut[3], tipCol, [side * (xOut - 0.1), yOut, zLeadOut - cOut * 0.5]);
  b.quad(rOut[0], rOut[3], rOut[4], rOut[5], tipCol, [side * (xOut - 0.1), yOut, zLeadOut - cOut * 0.5]);
  const wl = [side * (xOut + 0.14), yOut + 0.62, zLeadOut - cOut * 0.78];
  const wlT = [side * (xOut + 0.14), yOut + 0.62, zLeadOut - cOut * 1.05];
  b.quad(rOut[1], rOut[2], wlT, wl, tipCol, [side * xOut, yOut + 0.3, zLeadOut - cOut * 0.6]);
  b.quad(rOut[2], rOut[3], wlT, wl, tipCol, [side * (xOut + 0.25), yOut + 0.3, zLeadOut - cOut * 0.7]);
  // aileron flap strip
  b.box(side * (xIn + (xOut - xIn) * 0.60), yIn + (yOut - yIn) * 0.55 + 0.03, zLeadIn - cIn * 0.90, (xOut - xIn) * 0.42, 0.06, 0.26, [0.76, 0.78, 0.82]);
}

/** Model space: +x right wing, +y up, +z nose. */
export function buildPlaneMesh() {
  const b = new MeshBuilder();
  const pearl = [0.95, 0.95, 0.97];
  const red = [0.88, 0.16, 0.12];
  const navy = [0.10, 0.18, 0.36];
  const dark = [0.12, 0.13, 0.16];
  const chrome = [0.76, 0.80, 0.86];
  const glass = [0.10, 0.20, 0.32];

  // Sculpted 10-sided tapered fuselage (tail cone -> cabin -> nose -> cowling)
  b.cyl(0, 0.14, -4.15, 0.22, 0.58, 2.5, 10, pearl, 'z', true, true);
  b.cyl(0, 0.06, -1.65, 0.58, 0.76, 2.5, 10, pearl, 'z', false, true);
  b.cyl(0, 0.02, 0.95, 0.76, 0.74, 2.7, 10, pearl, 'z', false, true);
  b.cyl(0, 0.02, 3.05, 0.74, 0.62, 1.5, 10, red, 'z', false, true);
  b.cyl(0, 0.02, 4.25, 0.62, 0.44, 0.95, 10, red, 'z', true, true);
  // engine cooling intake & chin scoop
  b.box(0, -0.32, 4.18, 0.56, 0.24, 0.72, dark);
  b.box(0, 0.02, 4.74, 0.48, 0.30, 0.10, dark);
  // exhaust stubs
  for (const s of [-1, 1]) {
    b.box(s * 0.52, -0.26, 3.35, 0.14, 0.12, 0.45, chrome);
    b.box(s * 0.56, -0.26, 3.05, 0.12, 0.10, 0.24, dark);
  }
  // sleek racing cheatlines along fuselage sides
  for (const s of [-1, 1]) {
    b.box(s * 0.74, -0.06, 0.4, 0.06, 0.16, 4.8, red);
    b.box(s * 0.74, 0.14, 0.3, 0.06, 0.08, 4.6, navy);
    b.box(s * 0.54, 0.02, -2.55, 0.05, 0.11, 2.4, red);
  }

  // Sleek multi-segment tinted bubble canopy, metallic frame bow & cockpit interior silhouette
  b.box(0, 0.50, 1.38, 0.62, 0.16, 0.42, dark); // instrument glareshield
  b.cyl(0, 0.68, 0.52, 0.22, 0.20, 0.36, 8, [0.16, 0.17, 0.20], 'y', true, true); // pilot helmet/headrest
  b.cyl(0, 0.70, 0.75, 0.42, 0.56, 1.7, 10, glass, 'z', true, true);
  b.cyl(0, 0.66, 1.82, 0.56, 0.24, 0.9, 10, glass, 'z', true, true);
  b.cyl(0, 0.68, -0.25, 0.34, 0.42, 0.9, 10, glass, 'z', true, true);
  b.box(0, 0.76, 1.25, 0.98, 0.12, 0.10, navy);

  // Main tapered airfoil wings with slight dihedral and winglets
  addWingSide(b, 1, 0.55, 5.9, 0.16, 0.44, 1.85, 1.32, 1.95, 1.05, 0.30, 0.14, pearl, red);
  addWingSide(b, -1, 0.55, 5.9, 0.16, 0.44, 1.85, 1.32, 1.95, 1.05, 0.30, 0.14, pearl, red);
  // Subtle wing-root fairings & navy trim stripes
  for (const s of [-1, 1]) {
    b.box(s * 0.85, 0.20, 0.95, 0.65, 0.26, 2.0, pearl);
    b.box(s * 3.2, 0.39, 1.02, 1.4, 0.05, 0.18, navy);
    // wing struts for sport-plane character
    b.quad(
      [s * 0.62, -0.45, 1.1], [s * 0.72, -0.45, 1.0],
      [s * 2.95, 0.26, 0.98], [s * 2.85, 0.26, 1.08],
      chrome, [s * 1.8, -0.2, 1.05],
    );
  }

  // Tapered horizontal stabilizer & elevators
  addWingSide(b, 1, 0.20, 2.30, 0.24, 0.28, -4.32, -4.62, 1.10, 0.66, 0.14, 0.08, pearl, red);
  addWingSide(b, -1, 0.20, 2.30, 0.24, 0.28, -4.32, -4.62, 1.10, 0.66, 0.14, 0.08, pearl, red);

  // Swept vertical fin, dorsal fillet & rudder trim tab
  b.taper(0, 1.18, -4.65, 0.16, 1.85, 1.65, 0.68, red, 0.56);
  b.taper(0, 0.52, -3.55, 0.18, 0.55, 1.35, 0.4, navy, 0.4);
  b.box(0, 1.98, -4.92, 0.18, 0.24, 0.85, pearl);
  b.box(0, 1.05, -5.45, 0.09, 1.35, 0.22, pearl);

  // Main landing gear struts with aerodynamic wheel pants/spats
  for (const s of [-1, 1]) {
    b.box(s * 1.22, -0.78, 1.50, 0.13, 1.10, 0.22, chrome);
    b.cyl(s * 1.30, -1.36, 1.48, 0.18, 0.24, 0.65, 8, pearl, 'z', true, true);
    b.cyl(s * 1.30, -1.36, 1.90, 0.24, 0.10, 0.36, 8, red, 'z', true, true);
    b.box(s * 1.30, -1.52, 1.54, 0.24, 0.38, 0.46, dark);
  }
  // tailwheel
  b.box(0, -0.34, -4.75, 0.08, 0.50, 0.12, chrome);
  b.box(0, -0.58, -4.85, 0.14, 0.24, 0.24, dark);
  return b.data;
}

/** 3-blade sport propeller with sleek chrome spinner cone. */
export function buildPropMesh() {
  const b = new MeshBuilder();
  const blade = [0.11, 0.11, 0.13];
  const tip = [0.95, 0.78, 0.18];
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI * 2) / 3;
    const ca = Math.cos(a), sa = Math.sin(a);
    const p = (r, t) => [ca * r - sa * t, sa * r + ca * t, 0];
    b.quad(p(0.18, -0.09), p(0.18, 0.09), p(1.22, 0.065), p(1.22, -0.065), blade, [ca * 0.7, sa * 0.7, -0.1]);
    b.quad(p(1.22, -0.065), p(1.22, 0.065), p(1.42, 0.045), p(1.42, -0.045), tip, [ca * 1.3, sa * 1.3, -0.1]);
  }
  b.cyl(0, 0, 0.22, 0.32, 0.04, 0.58, 12, [0.92, 0.94, 0.97], 'z', true, true);
  return b.data;
}

export function buildNavLights() {
  const b = new MeshBuilder();
  b.box(5.96, 0.44, 0.85, 0.20, 0.18, 0.32, [1.0, 0.16, 0.10]);
  b.box(-5.96, 0.44, 0.85, 0.20, 0.18, 0.32, [0.12, 1.0, 0.32]);
  b.box(0, 2.12, -5.22, 0.18, 0.18, 0.18, [1.0, 1.0, 0.96]);
  return b.data;
}

/** Translucent motion-blurred propeller disc (drawn with alpha blending in main.js). */
export function buildPropDiscMesh() {
  const b = new MeshBuilder();
  const seg = 28;
  const n = [0, 0, 1];
  const inner = [0.15, 0.15, 0.18];
  const mid = [0.22, 0.22, 0.26];
  const tip = [0.96, 0.80, 0.22];
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    const p = (c, s, r) => [c * r, s * r, 0];
    b.triNC(p(c0, s0, 0.28), p(c1, s1, 0.28), p(c1, s1, 1.24), n, n, n, inner, inner, mid);
    b.triNC(p(c0, s0, 0.28), p(c1, s1, 1.24), p(c0, s0, 1.24), n, n, n, inner, mid, mid);
    b.triNC(p(c0, s0, 1.24), p(c1, s1, 1.24), p(c1, s1, 1.44), n, n, n, mid, mid, tip);
    b.triNC(p(c0, s0, 1.24), p(c1, s1, 1.44), p(c0, s0, 1.44), n, n, n, mid, tip, tip);
  }
  return b.data;
}

/** Delicate wispy wingtip vortex contrail ribbons trailing behind the red winglets. */
export function buildContrailMesh() {
  const b = new MeshBuilder();
  const up = [0, 1, 0];
  const len = 24;
  const segs = 12;
  for (const s of [-1, 1]) {
    const x0 = s * 6.02, y0 = 1.04, z0 = 0.25;
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs, t1 = (i + 1) / segs;
      const w0 = 0.045 + t0 * 0.16, w1 = 0.045 + t1 * 0.16;
      const zA = z0 - t0 * len, zB = z0 - t1 * len;
      const a0 = Math.pow(1 - t0, 1.9), a1 = Math.pow(1 - t1, 1.9);
      // r = lengthwise fade, g = 1 at core / 0 at ribbon edge for gossamer soft falloff
      const cA0 = [a0, 1.0, 0], cA1 = [a1, 1.0, 0];
      const eA0 = [a0, 0.0, 0], eA1 = [a1, 0.0, 0];
      // left half & right half from center core so edges feather to 0 alpha
      b.triNC([x0, y0, zA], [x0 + w0, y0, zA], [x0 + w1, y0, zB], up, up, up, cA0, eA0, eA1);
      b.triNC([x0, y0, zA], [x0 + w1, y0, zB], [x0, y0, zB], up, up, up, cA0, eA1, cA1);
      b.triNC([x0 - w0, y0, zA], [x0, y0, zA], [x0, y0, zB], up, up, up, eA0, cA0, cA1);
      b.triNC([x0 - w0, y0, zA], [x0, y0, zB], [x0 - w1, y0, zB], up, up, up, eA0, cA1, eA1);
    }
  }
  return b.data;
}

function rotPair(a, b, ang) {
  const c = Math.cos(ang), s = Math.sin(ang);
  return [v3.add(v3.scale(a, c), v3.scale(b, s)), v3.sub(v3.scale(b, c), v3.scale(a, s))];
}

export class Plane {
  constructor() {
    this.reset([0, 300, 2600], [0, 0, -1]);
  }
  reset(pos, fwd, speed = 62) {
    this.pos = pos.slice();
    this.fwd = v3.norm(fwd);
    this.up = [0, 1, 0];
    this.orthonormalize();
    this.speed = speed;
    this.throttle = 0.65;
    this.vs = 0;
    this.grounded = false;
    this.prop = 0;
    this.stall = false;
    this.flaps = false;
  }
  orthonormalize() {
    this.fwd = v3.norm(this.fwd);
    this.up = v3.norm(v3.sub(this.up, v3.scale(this.fwd, v3.dot(this.up, this.fwd))));
    this.right = v3.cross(this.up, this.fwd);
  }
  get altitude() {
    return this.pos[1];
  }
  get agl() {
    return this.pos[1] - GEAR_HEIGHT - groundHeight(this.pos[0], this.pos[2]);
  }
  get heading() {
    return ((Math.atan2(this.fwd[0], -this.fwd[2]) * 180) / Math.PI + 360) % 360;
  }
  get pitch() {
    return (Math.asin(Math.max(-1, Math.min(1, this.fwd[1]))) * 180) / Math.PI;
  }
  get roll() {
    return (Math.atan2(-this.right[1], this.up[1]) * 180) / Math.PI;
  }
  /**
   * Advance by dt seconds. input: pitch, roll, yaw in -1..1, throttle change, brake.
   * Returns 'crash', 'stopped' or null.
   */
  update(dt, input) {
    this.throttle = Math.min(1, Math.max(0, this.throttle + input.throttle * dt * 0.6));
    this.prop += dt * (20 + this.throttle * 60);
    const authority = Math.min(1, this.speed / 45);
    let pitchRate = input.pitch * 1.25 * authority;
    const rollRate = input.roll * 2.3 * authority;
    let yawRate = input.yaw * 0.45 * authority - this.right[1] * 0.85 * authority;
    this.stall = !this.grounded && this.speed < STALL;
    if (this.stall) pitchRate -= 0.6 * (1 - this.speed / STALL) + 0.25;
    if (this.grounded) {
      yawRate = input.yaw * 0.6 + input.roll * 0.4;
      pitchRate = this.speed > 36 ? Math.max(0, input.pitch) * 0.8 : 0;
    }
    [this.fwd, this.up] = rotPair(this.fwd, this.up, pitchRate * dt);
    if (!this.grounded) [this.up, this.right] = rotPair(this.up, this.right, rollRate * dt);
    this.right = v3.cross(this.up, this.fwd);
    [this.fwd, this.right] = rotPair(this.fwd, this.right, yawRate * dt);
    this.orthonormalize();
    const drag = (this.flaps ? 0.0026 : 0.0017) * this.speed * this.speed + (this.grounded ? 1.5 + (input.brake ? 14 : 0) : 0);
    const gravity = this.grounded ? 0 : 9.81 * this.fwd[1];
    this.speed = Math.max(0, this.speed + (28 * this.throttle - drag - gravity) * dt);
    const lift = Math.min(1, Math.max(0, (this.speed - 18) / (this.flaps ? 18 : 26)));
    const sink = (1 - lift) * 16 * Math.max(0.2, this.up[1]);
    const vel = v3.add(v3.scale(this.fwd, this.speed), [0, -sink, 0]);
    this.vs = vel[1];
    this.pos = v3.add(this.pos, v3.scale(vel, dt));
    const g = groundHeight(this.pos[0], this.pos[2]);
    if (this.pos[1] - GEAR_HEIGHT <= g) {
      const firm = g >= RUNWAY.h - 1 && onRunway(this.pos[0], this.pos[2]);
      const gentle = this.vs > -5 && this.fwd[1] > -0.14 && Math.abs(this.right[1]) < 0.26 && this.speed < 78;
      if (!firm && !(this.grounded && this.speed < 8 && g > 1)) {
        if (!(gentle && g > 1 && this.speed < 40)) return 'crash';
      }
      if (!this.grounded && !gentle) return 'crash';
      if (!this.grounded) this.touchdownVs = this.vs;
      this.grounded = true;
      this.pos[1] = g + GEAR_HEIGHT;
      this.fwd = v3.norm([this.fwd[0], Math.max(0, this.fwd[1]), this.fwd[2]]);
      this.up = [0, 1, 0];
      this.orthonormalize();
      if (this.speed < 2.5 && this.throttle < 0.15) return 'stopped';
    } else if (this.grounded && this.pos[1] - GEAR_HEIGHT > g + 0.5) {
      this.grounded = false;
    }
    if (this.grounded && this.pos[1] - GEAR_HEIGHT > g + 0.01 && this.fwd[1] <= 0) this.pos[1] = g + GEAR_HEIGHT;
    return null;
  }
}
