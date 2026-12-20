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
uniform float uFogDen; uniform float uSpec; uniform float uEmit; uniform float uTime; uniform float uWave; uniform float uMat;
out vec4 outColor;

float hash2(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash2(i);
  float b = hash2(i + vec2(1.0, 0.0));
  float c = hash2(i + vec2(0.0, 1.0));
  float d = hash2(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm2(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * noise2(p);
    p *= 2.07;
    a *= 0.5;
  }
  return s;
}
vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
vec3 sunColor() { return vec3(1.0, 0.90, 0.74); }
vec3 skyFillColor() { return vec3(0.32, 0.50, 0.78); }

vec3 skyAt(vec3 dir) {
  float up = max(dir.y, 0.0);
  vec3 horizon = mix(vec3(0.78, 0.80, 0.84), vec3(1.0, 0.82, 0.62), pow(max(dot(dir, uSun), 0.0), 3.0) * 0.55);
  vec3 col = mix(horizon, vec3(0.14, 0.34, 0.72), pow(up, 0.52));
  float s = max(dot(dir, uSun), 0.0);
  col += sunColor() * (pow(s, 900.0) * 3.5 + pow(s, 14.0) * 0.35);
  return col;
}

void main() {
  vec3 n = normalize(vNrm);
  vec3 v = normalize(uEye - vWorld);
  float dist = length(uEye - vWorld);
  vec3 base = pow(max(vCol * uTint, 0.0), vec3(2.2)); // linearize vertex color
  vec3 col = base;
  int mat = int(uMat + 0.5);

  if (mat == 0) {
    // Terrain: micro-normal perturbation, rock strata, snow sparkle, meadow variation, wet shore
    float fLow = fbm2(vWorld.xz * 0.0045);
    float fHi = fbm2(vWorld.xz * 0.045);
    float fMicro = noise2(vWorld.xz * 0.22);
    float dx = (noise2(vWorld.xz * 0.08 + vec2(0.15, 0.0)) - noise2(vWorld.xz * 0.08 - vec2(0.15, 0.0)));
    float dz = (noise2(vWorld.xz * 0.08 + vec2(0.0, 0.15)) - noise2(vWorld.xz * 0.08 - vec2(0.0, 0.15)));
    float microFade = clamp(1.0 - dist / 4500.0, 0.0, 1.0);
    n = normalize(n + vec3(dx, 0.0, dz) * 1.1 * microFade);

    float slope = n.y;
    float rockMask = smoothstep(0.84, 0.62, slope);
    float strata = 0.90 + 0.08 * sin(vWorld.y * 0.09 + fLow * 14.0 + fHi * 2.5) + 0.18 * (fHi - 0.5);
    vec3 rockCol = vec3(0.19, 0.18, 0.17) * strata;
    base = mix(base * (0.78 + 0.42 * fLow + 0.14 * (fHi - 0.5)), rockCol, rockMask * smoothstep(25.0, 75.0, vWorld.y));

    // high-altitude crisp snow & sparkle
    float snowMask = smoothstep(415.0, 490.0, vWorld.y + fLow * 55.0) * smoothstep(0.55, 0.78, slope);
    base = mix(base, vec3(0.86, 0.90, 0.96), snowMask);

    // wet shoreline darkening near sea level
    float wet = smoothstep(3.8, 0.3, vWorld.y);
    base = mix(base, base * 0.48, wet);

    float diff = max(dot(n, uSun), 0.0);
    float sky = 0.5 + 0.5 * n.y;
    float ao = mix(0.68, 1.0, smoothstep(0.0, 45.0, vWorld.y + 8.0) * (0.65 + 0.35 * fLow));
    vec3 h = normalize(uSun + v);
    float specAmt = snowMask * 0.42 * pow(max(dot(n, h), 0.0), 48.0) * (0.6 + 0.8 * fMicro)
                  + wet * 0.55 * pow(max(dot(n, h), 0.0), 64.0);
    col = base * (0.10 * ao + 1.42 * diff * sunColor() + 0.34 * sky * skyFillColor() * ao)
        + sunColor() * specAmt;
  } else if (mat == 1) {
    // Ocean: multi-octave animated wave normals, Fresnel reflection, dual sun glitter, shallow surf
    vec2 p = vWorld.xz;
    float t = uTime;
    float w1 = sin(dot(p, vec2(0.042, 0.025)) + t * 1.15);
    float w2 = sin(dot(p, vec2(-0.031, 0.058)) - t * 1.42);
    float w3 = sin(dot(p, vec2(0.088, -0.072)) + t * 2.10);
    float w4 = sin(dot(p, vec2(-0.140, -0.110)) - t * 2.75);
    float w5 = noise2(p * 0.16 + vec2(t * 0.35, -t * 0.22)) - 0.5;
    vec2 grad = vec2(
      w1 * 0.045 - w2 * 0.030 + w3 * 0.028 - w4 * 0.022 + w5 * 0.055,
      w1 * 0.026 + w2 * 0.052 - w3 * 0.024 - w4 * 0.018 + w5 * 0.048
    );
    float waveFade = clamp(1.0 - dist / 9000.0, 0.18, 1.0);
    n = normalize(vec3(grad.x * waveFade, 1.0, grad.y * waveFade));

    float ndv = max(dot(n, v), 0.0);
    float fres = 0.04 + 0.96 * pow(1.0 - ndv, 4.2);
    vec3 rDir = reflect(-v, n);
    rDir.y = max(rDir.y, 0.02);
    vec3 refl = skyAt(normalize(rDir));

    // shallow coastal turquoise & animated white surf crests derived from vertex color
    float foamHint = smoothstep(0.32, 0.62, vCol.r);
    float foamNoise = noise2(p * 0.09 + vec2(t * 0.25, -t * 0.18));
    float surf = smoothstep(0.32, 0.72, foamHint + (foamNoise - 0.5) * 0.35);

    vec3 deepBody = base * (0.35 + 0.95 * max(dot(n, uSun), 0.0) * sunColor() + 0.25 * skyFillColor());
    col = mix(deepBody, refl, fres * 0.78);
    // dual sun glitter path (tight sparkle + broad golden sheen)
    vec3 h = normalize(uSun + v);
    float nh = max(dot(n, h), 0.0);
    col += sunColor() * (pow(nh, 340.0) * 4.2 + pow(nh, 28.0) * 0.26);
    col = mix(col, vec3(0.88, 0.93, 0.95) * (0.55 + 0.65 * max(dot(n, uSun), 0.0)), surf * 0.72);
  } else if (mat == 2) {
    // Aircraft: glossy clearcoat paint, metallic sheen, Fresnel sky/ground bounce, subtle panel detail
    float panel = 0.95 + 0.05 * step(0.06, fract(vWorld.x * 1.4)) * step(0.06, fract(vWorld.z * 0.8));
    base *= panel;
    float diff = max(dot(n, uSun), 0.0);
    float ndv = max(dot(n, v), 0.0);
    float fres = 0.04 + 0.96 * pow(1.0 - ndv, 4.0);
    float sky = 0.5 + 0.5 * n.y;
    vec3 h = normalize(uSun + v);
    float specSharp = pow(max(dot(n, h), 0.0), 96.0) * (0.55 + uSpec * 0.9);
    float specBroad = pow(max(dot(n, h), 0.0), 16.0) * 0.14;
    vec3 bounce = mix(vec3(0.18, 0.26, 0.18), skyFillColor(), sky);
    vec3 rim = skyAt(reflect(-v, n)) * fres * (0.28 + 0.22 * uSpec);
    col = base * (0.14 + 1.45 * diff * sunColor() + 0.42 * bounce) + sunColor() * (specSharp + specBroad) + rim;
  } else if (mat == 3) {
    // Volumetric-style clouds: bright sunlit tops, warm backlit rim, soft cool undersides
    float diff = max(dot(n, uSun), 0.0);
    float back = pow(max(dot(-v, uSun), 0.0), 3.0);
    float top = smoothstep(-0.55, 0.75, n.y);
    vec3 shadowCol = vec3(0.46, 0.54, 0.68);
    vec3 litCol = vec3(1.0, 0.96, 0.90);
    col = mix(shadowCol, litCol, clamp(0.42 + top * 0.48 + diff * 0.35, 0.0, 1.0));
    col += sunColor() * back * 0.42;
  } else if (mat == 5) {
    // Emissive rings & beacons
    float diff = max(dot(n, uSun), 0.0);
    vec3 h = normalize(uSun + v);
    float spec = pow(max(dot(n, h), 0.0), 64.0) * uSpec * 0.9;
    col = base * (0.35 + 1.1 * diff * sunColor() + uEmit * 1.45) + sunColor() * spec;
  } else {
    // Props, runway, hangars, villages, trees
    float tex = 0.88 + 0.24 * noise2(vWorld.xz * 0.35);
    base *= tex;
    float diff = max(dot(n, uSun), 0.0);
    float sky = 0.5 + 0.5 * n.y;
    vec3 h = normalize(uSun + v);
    float spec = pow(max(dot(n, h), 0.0), 40.0) * uSpec * 0.6;
    col = base * (0.14 + 1.38 * diff * sunColor() + 0.36 * sky * skyFillColor()) + sunColor() * spec;
  }

  // Height-attenuated aerial perspective with golden-hour Mie in-scattering
  float hFactor = exp(-max(0.0, vWorld.y) * 0.00055);
  float d = dist * uFogDen * (0.62 + 0.58 * hFactor);
  float f = 1.0 - exp(-d * d);
  float mie = pow(max(dot(-v, uSun), 0.0), 6.0);
  vec3 fogCol = mix(pow(uFog, vec3(2.2)), vec3(1.0, 0.78, 0.52), mie * 0.52);
  col = mix(col, fogCol, clamp(f, 0.0, 1.0));

  col = aces(col);
  col = pow(col, vec3(1.0 / 2.2));
  outColor = vec4(col, 1.0);
}`;
const SKY_VS = `#version 300 es
const vec2 P[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
out vec2 vNdc;
void main() { vNdc = P[gl_VertexID]; gl_Position = vec4(P[gl_VertexID], 0.999, 1.0); }`;
const SKY_FS = `#version 300 es
precision highp float;
in vec2 vNdc;
uniform mat4 uInvVP; uniform vec3 uEye; uniform vec3 uSun; uniform vec3 uFog; uniform float uTime;
out vec4 outColor;

float hash2(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x),
    mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float fbm2(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * noise2(p); p *= 2.05; a *= 0.5; }
  return s;
}
vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec4 p = uInvVP * vec4(vNdc, 1.0, 1.0);
  vec3 dir = normalize(p.xyz / p.w - uEye);
  float up = max(dir.y, 0.0);
  float s = max(dot(dir, uSun), 0.0);

  // Rayleigh sky gradient + warm golden-hour horizon scattering
  vec3 fogLin = pow(uFog, vec3(2.2));
  vec3 horizon = mix(fogLin, vec3(1.0, 0.78, 0.52), pow(s, 3.0) * 0.58 + 0.16);
  vec3 zenith = vec3(0.09, 0.26, 0.64);
  vec3 col = mix(horizon, zenith, pow(up, 0.46));

  // Subtle high-altitude cirrus streaks in upper sky dome
  if (dir.y > 0.03) {
    vec2 uv = dir.xz / (dir.y + 0.16) * 1.15 + vec2(uTime * 0.004, 0.0);
    float c1 = fbm2(uv * vec2(1.6, 0.55));
    float c2 = fbm2(uv * 3.1 + vec2(4.2, 1.7));
    float cirrus = smoothstep(0.54, 0.86, c1 * 0.7 + c2 * 0.35) * smoothstep(0.03, 0.22, dir.y) * smoothstep(0.95, 0.35, dir.y);
    vec3 cirrusCol = mix(vec3(0.95, 0.94, 0.96), vec3(1.0, 0.86, 0.66), pow(s, 2.0) * 0.7);
    col = mix(col, cirrusCol, cirrus * 0.38);
  }

  // Mie halo + crisp solar disc
  col += vec3(1.0, 0.84, 0.60) * (pow(s, 14.0) * 0.40 + pow(s, 160.0) * 0.85);
  col += vec3(1.0, 0.95, 0.84) * smoothstep(0.99935, 0.99972, s) * 6.5;
  if (dir.y < 0.0) col = mix(horizon, vec3(0.04, 0.12, 0.22), clamp(-dir.y * 5.0, 0.0, 1.0));

  col = aces(col);
  col = pow(col, vec3(1.0 / 2.2));
  outColor = vec4(col, 1.0);
}`;

const SUN = v3.norm([0.55, 0.34, 0.42]);
const FOG = [0.76, 0.82, 0.89];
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
  gl.uniform1f(skyProg.uniforms.uTime, game.clock);
  gl.bindVertexArray(skyVao);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.enable(gl.DEPTH_TEST);

  const U = lit.uniforms;
  gl.useProgram(lit.program);
  gl.uniformMatrix4fv(U.uVP, false, vp);
  gl.uniform3fv(U.uSun, SUN);
  gl.uniform3fv(U.uEye, cam.eye);
  gl.uniform3fv(U.uFog, FOG);
  gl.uniform1f(U.uFogDen, 0.00016);
  gl.uniform1f(U.uTime, game.clock);
  const draw = (mesh, model, { tint = [1, 1, 1], spec = 0, emit = 0, wave = 0, mat = 4 } = {}) => {
    gl.uniformMatrix4fv(U.uModel, false, model);
    gl.uniform3fv(U.uTint, tint);
    gl.uniform1f(U.uSpec, spec);
    gl.uniform1f(U.uEmit, emit);
    gl.uniform1f(U.uWave, wave);
    gl.uniform1f(U.uMat, mat);
    mesh.draw(gl);
  };
  const I = mat4.identity();
  draw(meshes.terrain, I, { mat: 0 });
  draw(meshes.water, I, { spec: 1.5, wave: 1, mat: 1 });
  draw(meshes.props, I, { spec: 0.08, mat: 4 });
  draw(meshes.glow, I, { emit: 1.0, mat: 5 });
  draw(meshes.clouds, I, { mat: 3 });
  rings.forEach((r, i) => {
    if (i < game.nextRing || game.screen === 'title') return;
    const right = v3.cross([0, 1, 0], r.normal);
    const pulse = i === game.nextRing ? 1 + Math.sin(game.clock * 5) * 0.04 : 1;
    const tint = i === game.nextRing ? [1, 0.56, 0.12] : [1, 0.85, 0.30];
    draw(meshes.ring, mat4.fromBasis(right, [0, 1, 0], r.normal, r.pos, pulse), { tint, emit: i === game.nextRing ? 0.65 : 0.25, spec: 0.75, mat: 5 });
  });
  if (game.view !== 'cockpit' || game.screen === 'title') {
    const pm = mat4.fromBasis(plane.right, plane.up, plane.fwd, plane.pos);
    draw(meshes.plane, pm, { spec: 0.68, mat: 2 });
    draw(meshes.prop, mat4.mul(pm, mat4.mul(mat4.translate(0, 0.02, 4.86), mat4.rotZ(plane.prop))), { spec: 0.9, mat: 2 });
    draw(meshes.nav, pm, { emit: 1.2, mat: 5 });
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
