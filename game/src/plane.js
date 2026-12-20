// The Kestrel K-2 sport plane: its low-poly model and arcade flight model.
import { MeshBuilder, v3 } from './gl.js';
import { groundHeight, onRunway, RUNWAY } from './world.js';

export const GEAR_HEIGHT = 1.7;
const STALL = 31;

/** Model space: +x right wing, +y up, +z nose. */
export function buildPlaneMesh() {
  const b = new MeshBuilder();
  const white = [0.93, 0.93, 0.95], red = [0.86, 0.16, 0.12], dark = [0.12, 0.13, 0.15], glass = [0.16, 0.28, 0.42], navy = [0.12, 0.2, 0.4];
  b.taper(0, 0, 0.6, 1.3, 1.3, 6.2, 0.8, white, 0.9);
  b.taper(0, 0.05, 4.1, 1.15, 1.1, 1.4, 0.8, red, 0.8);
  b.box(0, 0.05, 4.95, 0.7, 0.7, 0.5, dark);
  b.taper(0, 0.1, -3.6, 0.9, 0.85, 3.2, 0.5, white, 0.6);
  b.taper(0, 0.85, 1.4, 1.0, 0.55, 2.0, 0.55, glass, 0.6);
  b.box(0, -0.1, 0.9, 1.34, 0.18, 6.0, red);
  b.box(0, 0.25, 0.9, 1.34, 0.1, 6.0, navy);
  // wings with red tips
  b.box(0, 0.35, 1.0, 11.2, 0.18, 1.7, white);
  b.box(5.2, 0.36, 1.0, 1.0, 0.2, 1.72, red);
  b.box(-5.2, 0.36, 1.0, 1.0, 0.2, 1.72, red);
  b.box(3.0, 0.37, 0.25, 2.4, 0.08, 0.3, [0.75, 0.75, 0.8]);
  b.box(-3.0, 0.37, 0.25, 2.4, 0.08, 0.3, [0.75, 0.75, 0.8]);
  // tail
  b.box(0, 0.25, -4.9, 4.0, 0.12, 1.0, white);
  b.box(1.75, 0.26, -4.9, 0.6, 0.14, 1.02, red);
  b.box(-1.75, 0.26, -4.9, 0.6, 0.14, 1.02, red);
  b.taper(0, 1.15, -4.85, 0.14, 1.9, 1.5, 0.9, red, 0.5);
  // gear
  for (const s of [-1, 1]) {
    b.box(s * 1.2, -0.9, 1.6, 0.14, 1.2, 0.14, dark);
    b.box(s * 1.25, -1.45, 1.6, 0.3, 0.55, 0.55, dark);
  }
  b.box(0, -0.55, -4.3, 0.1, 0.5, 0.1, dark);
  return b.data;
}

export function buildPropMesh() {
  const b = new MeshBuilder();
  b.box(0, 0, 0, 0.18, 2.6, 0.06, [0.15, 0.15, 0.17]);
  b.box(0, 0, 0, 2.6, 0.18, 0.06, [0.15, 0.15, 0.17]);
  b.box(0, 0, -0.05, 0.4, 0.4, 0.3, [0.9, 0.9, 0.92]);
  return b.data;
}

export function buildNavLights() {
  const b = new MeshBuilder();
  b.box(5.75, 0.36, 1.0, 0.18, 0.18, 0.3, [1, 0.15, 0.1]);
  b.box(-5.75, 0.36, 1.0, 0.18, 0.18, 0.3, [0.1, 1, 0.3]);
  b.box(0, 2.1, -5.3, 0.16, 0.16, 0.16, [1, 1, 1]);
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
    // control rotations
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
    // speed
    const drag = (this.flaps ? 0.0026 : 0.0017) * this.speed * this.speed + (this.grounded ? 1.5 + (input.brake ? 14 : 0) : 0);
    const gravity = this.grounded ? 0 : 9.81 * this.fwd[1];
    this.speed = Math.max(0, this.speed + (28 * this.throttle - drag - gravity) * dt);
    const lift = Math.min(1, Math.max(0, (this.speed - 18) / (this.flaps ? 18 : 26)));
    const sink = (1 - lift) * 16 * Math.max(0.2, this.up[1]);
    const vel = v3.add(v3.scale(this.fwd, this.speed), [0, -sink, 0]);
    this.vs = vel[1];
    this.pos = v3.add(this.pos, v3.scale(vel, dt));
    // ground contact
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
