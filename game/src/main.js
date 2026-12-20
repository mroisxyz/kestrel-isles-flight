// Kestrel Isles: Ring Rally. Game loop, input, camera, rendering and the screenshot scenes (?shot=start|play|turn|end).
import { createProgram, mat4, Mesh, v3 } from './gl.js';
import { buildClouds, buildCourse, buildMinimap, buildProps, buildRing, buildTerrain, buildWater, RUNWAY, terrainHeight } from './world.js';
import { buildNavLights, buildPlaneMesh, buildPropMesh, Plane } from './plane.js';
import { drawHUD } from './hud.js';
import { SoundBoard } from './audio.js';

const LIT_VS = `#version 300 es
in vec3 aPos; in vec3 aNrm; in vec3 aCol;
uniform mat4 uVP; uniform mat4 uModel;
out vec3 vNrm; out vec3 vCol; out vec3 vWorld;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vWorld = w.xyz; vNrm = mat3(uModel) * aNrm; vCol = aCol;
  gl_Position = uVP * w;
}`;
const LIT_FS = `#version 300 es
precision highp float;
in vec3 vNrm; in vec3 vCol; in vec3 vWorld;
uniform vec3 uSun; uniform vec3 uEye; uniform vec3 uFog; uniform vec3 uTint;
uniform float uFogDen; uniform float uSpec; uniform float uEmit; uniform float uTime; uniform float uWave;
out vec4 outColor;
void main() {
  vec3 n = normalize(vNrm);
  if (uWave > 0.5) {
    n = normalize(vec3(sin(vWorld.x * 0.045 + uTime) * 0.07 + sin(vWorld.z * 0.13 + vWorld.x * 0.05 - uTime * 1.7) * 0.04,
                       1.0, cos(vWorld.z * 0.05 + uTime * 0.8) * 0.07 + sin(vWorld.x * 0.11 - uTime * 1.2) * 0.04));
  }
  vec3 base = vCol * uTint;
  float diff = max(dot(n, uSun), 0.0);
  float sky = 0.5 + 0.5 * n.y;
  vec3 col = base * (0.30 + 0.78 * diff * vec3(1.0, 0.96, 0.88)) + base * sky * vec3(0.12, 0.16, 0.24);
  vec3 v = normalize(uEye - vWorld);
  col += pow(max(dot(reflect(-uSun, n), v), 0.0), 60.0) * uSpec * vec3(1.0, 0.95, 0.85);
  if (uWave > 0.5) col = mix(col, uFog * 0.9, pow(1.0 - max(dot(n, v), 0.0), 4.0) * 0.6);
  col = mix(col, base, uEmit);
  float d = length(uEye - vWorld) * uFogDen;
  float f = 1.0 - exp(-d * d);
  outColor = vec4(mix(col, uFog, clamp(f, 0.0, 1.0)), 1.0);
}`;
const SKY_VS = `#version 300 es
const vec2 P[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
out vec2 vNdc;
void main() { vNdc = P[gl_VertexID]; gl_Position = vec4(P[gl_VertexID], 0.999, 1.0); }`;
const SKY_FS = `#version 300 es
precision highp float;
in vec2 vNdc;
uniform mat4 uInvVP; uniform vec3 uEye; uniform vec3 uSun; uniform vec3 uFog;
out vec4 outColor;
void main() {
  vec4 p = uInvVP * vec4(vNdc, 1.0, 1.0);
  vec3 dir = normalize(p.xyz / p.w - uEye);
  float up = max(dir.y, 0.0);
  vec3 col = mix(uFog, vec3(0.22, 0.45, 0.82), pow(up, 0.55));
  float s = max(dot(dir, uSun), 0.0);
  col += vec3(1.0, 0.9, 0.7) * (pow(s, 900.0) * 3.0 + pow(s, 12.0) * 0.25);
  if (dir.y < 0.0) col = uFog;
  outColor = vec4(col, 1.0);
}`;

const SUN = v3.norm([0.45, 0.62, 0.35]);
const FOG = [0.74, 0.84, 0.93];
const FOV = 60;

const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');

const glCanvas = document.getElementById('view');
const hudCanvas = document.getElementById('hud');
const status = document.getElementById('status');
const gl = glCanvas.getContext('webgl2', { antialias: true, preserveDrawingBuffer: !!SHOT });
const hud = hudCanvas.getContext('2d');
if (!gl) throw new Error('WebGL2 is required');

const lit = createProgram(gl, LIT_VS, LIT_FS);
const skyProg = createProgram(gl, SKY_VS, SKY_FS);
const skyVao = gl.createVertexArray();
const props = buildProps();
const meshes = {
  terrain: new Mesh(gl, buildTerrain()),
  water: new Mesh(gl, buildWater()),
  props: new Mesh(gl, props.solid),
  glow: new Mesh(gl, props.glow),
  clouds: new Mesh(gl, buildClouds()),
  ring: new Mesh(gl, buildRing()),
  plane: new Mesh(gl, buildPlaneMesh()),
  prop: new Mesh(gl, buildPropMesh()),
  nav: new Mesh(gl, buildNavLights()),
};
const minimapImage = buildMinimap(256);
const rings = buildCourse();
const plane = new Plane();
const sound = new SoundBoard();

const START_POS = [-600, 330, 2750];
const game = {
  screen: 'title', view: 'chase', time: 0, nextRing: 0, flash: 0, flashText: '', result: null,
  best: Number(localStorage.getItem('kestrel-best') || 0), clock: 0, cam: null, outOfBounds: false,
};

function resetGame() {
  plane.reset(START_POS, v3.sub(rings[0].pos, START_POS));
  plane.fwd = v3.norm([plane.fwd[0], 0, plane.fwd[2]]);
  plane.orthonormalize();
  game.time = 0;
  game.nextRing = 0;
  game.flash = 0;
  game.result = null;
  game.cam = null;
  game.prevSide = null;
}

// ---- input ----
const keys = new Set();
const mouse = { drag: false, x: 0, y: 0, ox: 0, oy: 0 };
let wheel = 0;
addEventListener('keydown', (e) => {
  keys.add(e.code);
  sound.start();
  if (e.code === 'Enter' && game.screen === 'title') begin();
  if (e.code === 'KeyR' && game.screen !== 'title') begin();
  if (e.code === 'KeyC') game.view = game.view === 'chase' ? 'cockpit' : 'chase';
  if (e.code === 'KeyF') plane.flaps = !plane.flaps;
  if (e.code === 'Escape') game.screen = 'title';
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
hudCanvas.addEventListener('mousedown', (e) => {
  sound.start();
  if (game.screen === 'title' && e.button === 0) return begin();
  if (e.button === 2) Object.assign(mouse, { drag: true, ox: e.clientX, oy: e.clientY, x: e.clientX, y: e.clientY });
});
addEventListener('mouseup', () => (mouse.drag = false));
addEventListener('mousemove', (e) => {
  mouse.x = e.clientX;
  mouse.y = e.clientY;
});
hudCanvas.addEventListener('contextmenu', (e) => e.preventDefault());
hudCanvas.addEventListener('wheel', (e) => {
  wheel += Math.sign(e.deltaY) * -0.05;
  e.preventDefault();
}, { passive: false });

function begin() {
  resetGame();
  game.screen = 'play';
  status.textContent = 'Flying. Next ring 1 of 8.';
}

function readInput() {
  const k = (c) => (keys.has(c) ? 1 : 0);
  const inp = {
    pitch: k('KeyS') + k('ArrowDown') - k('KeyW') - k('ArrowUp'),
    roll: k('KeyD') + k('ArrowRight') - k('KeyA') - k('ArrowLeft'),
    yaw: k('KeyE') - k('KeyQ'),
    throttle: k('ShiftLeft') + k('ShiftRight') + k('Equal') - k('ControlLeft') - k('ControlRight') - k('Minus'),
    brake: keys.has('KeyB') || keys.has('Space'),
  };
  if (mouse.drag) {
    inp.pitch = Math.max(-1, Math.min(1, inp.pitch + (mouse.y - mouse.oy) / 150));
    inp.roll = Math.max(-1, Math.min(1, inp.roll + (mouse.x - mouse.ox) / 150));
  }
  if (wheel) {
    plane.throttle = Math.min(1, Math.max(0, plane.throttle + wheel));
    wheel = 0;
  }
  return inp;
}

// ---- simulation ----
function ringCheck() {
  if (game.nextRing >= rings.length) return;
  const r = rings[game.nextRing];
  const d = v3.sub(plane.pos, r.pos);
  const side = v3.dot(d, r.normal);
  if (game.prevSide != null && game.prevSide < 0 && side >= 0) {
    const lateral = v3.len(v3.sub(d, v3.scale(r.normal, side)));
    if (lateral < 20) {
      game.nextRing++;
      game.flash = 1.6;
      game.flashText = game.nextRing === rings.length ? 'ALL RINGS! LAND ON RUNWAY 36' : `RING ${game.nextRing} / ${rings.length}`;
      sound.ring();
      status.textContent = game.flashText;
      game.prevSide = null;
      return;
    }
  }
  game.prevSide = side;
}

function finish(ok, why) {
  game.screen = 'over';
  const ringsPts = game.nextRing * 500;
  let lines, score, title, sub;
  if (ok) {
    const vs = Math.abs(plane.touchdownVs ?? 0);
    const landing = Math.round(Math.max(0, 1500 - vs * 300));
    const centre = Math.round(Math.max(0, 500 - Math.abs(plane.pos[0]) * 25));
    const timeBonus = game.nextRing === rings.length ? Math.round(Math.max(0, 2400 - game.time * 6)) : 0;
    score = ringsPts + landing + centre + timeBonus;
    title = vs < 1.5 ? 'BUTTER LANDING!' : 'TOUCHDOWN!';
    sub = `Runway 36, Kestrel Field`;
    lines = [['Rings', `${game.nextRing} / ${rings.length}  +${ringsPts}`], ['Sink rate', `${Math.round(vs * 196.85)} fpm  +${landing}`], ['Centreline', `${Math.abs(plane.pos[0]).toFixed(1)} m  +${centre}`], ['Time', `${Math.floor(game.time / 60)}:${String(Math.floor(game.time % 60)).padStart(2, '0')}  +${timeBonus}`]];
  } else {
    score = ringsPts;
    title = 'CRASHED';
    sub = why;
    lines = [['Rings', `${game.nextRing} / ${rings.length}  +${ringsPts}`], ['Time', `${Math.floor(game.time / 60)}:${String(Math.floor(game.time % 60)).padStart(2, '0')}`]];
    sound.crash();
  }
  game.result = { ok, title, sub, lines, score };
  if (score > game.best && !SHOT) {
    game.best = score;
    localStorage.setItem('kestrel-best', String(score));
  }
  status.textContent = `${title} Score ${score}.`;
}

function step(dt) {
  game.clock += dt;
  game.flash = Math.max(0, game.flash - dt);
  if (game.screen === 'title') {
    // attract mode: a gentle orbit over the isles
    const a = game.clock * 0.05;
    plane.pos = [Math.cos(a) * 1500, 380, Math.sin(a) * 1500 + 300];
    plane.fwd = [-Math.sin(a), 0, Math.cos(a)];
    plane.up = [0.25, 1, 0];
    plane.orthonormalize();
    plane.speed = 60;
    plane.prop += dt * 50;
    return;
  }
  if (game.screen !== 'play') return;
  game.time += dt;
  const wasGrounded = plane.grounded;
  const ev = plane.update(dt, readInput());
  if (!wasGrounded && plane.grounded) sound.touchdown();
  game.outOfBounds = Math.hypot(plane.pos[0], plane.pos[2]) > 5200;
  if (ev === 'crash') return finish(false, plane.pos[1] < 3 && terrainHeight(plane.pos[0], plane.pos[2]) < 0 ? 'Ditched in the sea' : 'Hit the ground too hard');
  if (ev === 'stopped') return finish(true);
  if (plane.pos[1] > 3000) plane.pos[1] = 3000;
  ringCheck();
}

// ---- rendering ----
function cameraFor(view) {
  if (view === 'cockpit') {
    const eye = v3.add(v3.add(plane.pos, v3.scale(plane.up, 1.35)), v3.scale(plane.fwd, 1.0));
    return { eye, target: v3.add(eye, plane.fwd), up: plane.up };
  }
  const flatUp = v3.norm(v3.lerp([0, 1, 0], plane.up, 0.35));
  const eye = v3.add(v3.add(plane.pos, v3.scale(plane.fwd, -24)), v3.scale(flatUp, 7));
  const target = v3.add(v3.add(plane.pos, v3.scale(plane.fwd, 30)), v3.scale(flatUp, 2));
  return { eye, target, up: flatUp };
}

function project(vp, p, w, h) {
  const x = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12];
  const y = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13];
  const ww = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
  return [((x / ww) * 0.5 + 0.5) * w, (1 - ((y / ww) * 0.5 + 0.5)) * h, ww > 0];
}

function render() {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const w = innerWidth, h = innerHeight;
  for (const c of [glCanvas, hudCanvas]) {
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
  }
  const want = cameraFor(game.screen === 'play' || game.screen === 'over' ? game.view : 'chase');
  if (lockCam) {
    // a screenshot scene holds its own camera
  } else if (!game.cam || SHOT || game.view === 'cockpit') game.cam = want;
  else {
    const k = 0.12;
    game.cam = { eye: v3.lerp(game.cam.eye, want.eye, k), target: v3.lerp(game.cam.target, want.target, 0.3), up: v3.norm(v3.lerp(game.cam.up, want.up, k)) };
  }
  const cam = game.cam;
  const proj = mat4.perspective((FOV * Math.PI) / 180, w / h, 0.5, 14000);
  const view = mat4.lookAt(cam.eye, cam.target, cam.up);
  const vp = mat4.mul(proj, view);

  gl.viewport(0, 0, glCanvas.width, glCanvas.height);
  gl.clearColor(...FOG, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.disable(gl.CULL_FACE);
  // sky
  gl.disable(gl.DEPTH_TEST);
  gl.useProgram(skyProg.program);
  gl.uniformMatrix4fv(skyProg.uniforms.uInvVP, false, mat4.invert(vp));
  gl.uniform3fv(skyProg.uniforms.uEye, cam.eye);
  gl.uniform3fv(skyProg.uniforms.uSun, SUN);
  gl.uniform3fv(skyProg.uniforms.uFog, FOG);
  gl.bindVertexArray(skyVao);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.enable(gl.DEPTH_TEST);

  const U = lit.uniforms;
  gl.useProgram(lit.program);
  gl.uniformMatrix4fv(U.uVP, false, vp);
  gl.uniform3fv(U.uSun, SUN);
  gl.uniform3fv(U.uEye, cam.eye);
  gl.uniform3fv(U.uFog, FOG);
  gl.uniform1f(U.uFogDen, 0.00017);
  gl.uniform1f(U.uTime, game.clock);
  const draw = (mesh, model, { tint = [1, 1, 1], spec = 0, emit = 0, wave = 0 } = {}) => {
    gl.uniformMatrix4fv(U.uModel, false, model);
    gl.uniform3fv(U.uTint, tint);
    gl.uniform1f(U.uSpec, spec);
    gl.uniform1f(U.uEmit, emit);
    gl.uniform1f(U.uWave, wave);
    mesh.draw(gl);
  };
  const I = mat4.identity();
  draw(meshes.terrain, I);
  draw(meshes.water, I, { spec: 1.4, wave: 1 });
  draw(meshes.props, I, { spec: 0.05 });
  draw(meshes.glow, I, { emit: 0.85 });
  draw(meshes.clouds, I, { emit: 0.45 });
  rings.forEach((r, i) => {
    if (i < game.nextRing || game.screen === 'title') return;
    const right = v3.cross([0, 1, 0], r.normal);
    const pulse = i === game.nextRing ? 1 + Math.sin(game.clock * 5) * 0.04 : 1;
    const tint = i === game.nextRing ? [1, 0.55, 0.12] : [1, 0.85, 0.3];
    draw(meshes.ring, mat4.fromBasis(right, [0, 1, 0], r.normal, r.pos, pulse), { tint, emit: i === game.nextRing ? 0.55 : 0.25, spec: 0.6 });
  });
  if (game.view !== 'cockpit' || game.screen === 'title') {
    const pm = mat4.fromBasis(plane.right, plane.up, plane.fwd, plane.pos);
    draw(meshes.plane, pm, { spec: 0.5 });
    draw(meshes.prop, mat4.mul(pm, mat4.mul(mat4.translate(0, 0.05, 5.25), mat4.rotZ(plane.prop))));
    draw(meshes.nav, pm, { emit: 1 });
  }

  // HUD
  hud.setTransform(dpr, 0, 0, dpr, 0, 0);
  let guide = null, nextDist = 0;
  const tgt = game.nextRing < rings.length ? rings[game.nextRing].pos : [RUNWAY.x, RUNWAY.h, RUNWAY.halfL - 150];
  nextDist = v3.len(v3.sub(tgt, plane.pos));
  if (game.screen === 'play') guide = project(vp, tgt, w, h);
  drawHUD(hud, w, h, {
    screen: game.screen, view: game.view, fov: FOV, pitch: plane.pitch, roll: plane.roll, heading: plane.heading,
    speed: plane.speed, altitude: plane.altitude, agl: plane.agl, vs: plane.vs, throttle: plane.throttle, flaps: plane.flaps,
    grounded: plane.grounded, stall: plane.stall, plane, rings, nextRing: game.nextRing, nextDist, time: game.time,
    guide, flash: game.flash, flashText: game.flashText, result: game.result, best: game.best,
    blink: Math.floor(game.clock * 3) % 2 === 0, shot: !!SHOT, outOfBounds: game.outOfBounds,
  }, minimapImage);
}

// ---- screenshot scenes: fixed states played through the same rules and renderer ----
function placeAlong(from, to, t, speed, bank = 0) {
  const pos = v3.lerp(from, to, t);
  plane.reset(pos, v3.sub(to, from), speed);
  if (bank) {
    const c = Math.cos(bank), s = Math.sin(bank);
    const up = v3.add(v3.scale(plane.up, c), v3.scale(plane.right, s));
    plane.up = up;
    plane.orthonormalize();
  }
}

function stageShot(name) {
  resetGame();
  game.clock = 3.2;
  if (name === 'start') {
    game.screen = 'title';
    plane.reset([-260, 260, 1450], [0.55, 0, -0.8], 60);
    plane.up = [0.3, 1, 0];
    plane.orthonormalize();
    plane.prop = 1.1;
    game.cam = { eye: [-290, 262, 1478], target: [-215, 255, 1415], up: [0, 1, 0] };
    return true;
  }
  game.screen = 'play';
  if (name === 'play') {
    game.nextRing = 7;
    game.time = 214;
    placeAlong([0, 205, 3150], rings[7].pos, 0.4, 57);
    plane.throttle = 0.42;
    plane.flaps = true;
    for (let i = 0; i < 30; i++) plane.update(1 / 60, { pitch: 0, roll: 0, yaw: 0, throttle: 0, brake: false });
  } else if (name === 'turn') {
    game.nextRing = 3;
    game.time = 96;
    placeAlong(rings[2].pos, rings[3].pos, 0.35, 66, 0.42);
    plane.throttle = 0.8;
    plane.prop = 2.3;
  } else if (name === 'end') {
    game.nextRing = 8;
    game.time = 241;
    plane.reset([1.6, RUNWAY.h + 1.7, -120], [0, 0, -1], 0);
    plane.grounded = true;
    plane.throttle = 0;
    plane.touchdownVs = -0.9;
    plane.flaps = true;
    finish(true);
    game.cam = { eye: [-28, RUNWAY.h + 12, -95], target: [2, RUNWAY.h + 2, -135], up: [0, 1, 0] };
    return true;
  }
  return false;
}

let last = performance.now();
let acc = 0;
let lockCam = false;
lockCam = SHOT ? stageShot(SHOT) : false;
function frame(now) {
  if (!SHOT) {
    acc += Math.min(0.1, (now - last) / 1000);
    last = now;
    while (acc >= 1 / 120) {
      step(1 / 120);
      acc -= 1 / 120;
    }
    sound.update(plane.throttle, plane.speed, game.screen === 'play');
  }
  render();
  if (SHOT) document.title = 'ready';
  else requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
