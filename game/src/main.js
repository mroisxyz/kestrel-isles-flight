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
uniform float uFogDen; uniform float uSpec; uniform float uEmit; uniform float uTime; uniform float uWave; uniform float uMat; uniform float uHdrScale;
out vec4 outColor;

const float PI = 3.14159265;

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
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 5; i++) {
    s += a * noise2(p);
    p = rot * p * 2.04;
    a *= 0.5;
  }
  return s;
}

// Projected cloud shadow matching the raymarched cumulus layer in SKY_FS
float cloudShadow(vec2 worldXZ) {
  float t = (900.0) / max(uSun.y, 0.2);
  vec2 p = (worldXZ + uSun.xz * t) * 0.00042 + vec2(uTime * 0.0022, uTime * 0.0009);
  float c = fbm2(p);
  float d = smoothstep(0.50, 0.78, c);
  return mix(1.0, 0.44, d);
}

vec3 sunColor() { return vec3(1.18, 1.00, 0.78); }
vec3 skyFillColor() { return vec3(0.30, 0.48, 0.82); }

vec3 skyAt(vec3 dir) {
  float up = max(dir.y, 0.0);
  float s = max(dot(dir, uSun), 0.0);
  vec3 horizon = mix(vec3(0.76, 0.80, 0.86), vec3(1.05, 0.78, 0.52), pow(s, 3.0) * 0.6 + 0.12);
  vec3 col = mix(horizon, vec3(0.08, 0.24, 0.64), pow(up, 0.48));
  col += sunColor() * (pow(s, 900.0) * 4.5 + pow(s, 14.0) * 0.32);
  return col;
}

// Cook-Torrance GGX PBR helpers
float D_GGX(float ndh, float rough) {
  float a = rough * rough;
  float a2 = a * a;
  float denom = ndh * ndh * (a2 - 1.0) + 1.0;
  return a2 / max(PI * denom * denom, 1e-5);
}
float G_SchlickGGX(float ndv, float rough) {
  float k = (rough + 1.0);
  k = (k * k) / 8.0;
  return ndv / max(ndv * (1.0 - k) + k, 1e-5);
}
float G_Smith(float ndv, float ndl, float rough) {
  return G_SchlickGGX(ndv, rough) * G_SchlickGGX(ndl, rough);
}
vec3 F_Schlick(float cosT, vec3 F0) {
  return F0 + (1.0 - F0) * pow(clamp(1.0 - cosT, 0.0, 1.0), 5.0);
}

void main() {
  vec3 n = normalize(vNrm);
  vec3 v = normalize(uEye - vWorld);
  float dist = length(uEye - vWorld);
  vec3 base = pow(max(vCol * uTint, 0.0), vec3(2.2));
  vec3 col = base;
  int mat = int(uMat + 0.5);
  float cShadow = cloudShadow(vWorld.xz);

  if (mat == 0) {
    // Photographic terrain: domain-warped FBM micro-bump, granite crags, alpine snow sparkle, wet shore
    vec2 wp = vWorld.xz * 0.0022;
    vec2 warp = vec2(fbm2(wp + vec2(1.7, 9.2)), fbm2(wp + vec2(8.3, 2.8)));
    float fLow = fbm2(wp + warp * 0.35);
    float fHi = fbm2(vWorld.xz * 0.032);
    float fMicro = noise2(vWorld.xz * 0.25);

    float eps = 0.22;
    float hC = fbm2(vWorld.xz * 0.065);
    float dx = fbm2(vWorld.xz * 0.065 + vec2(eps, 0.0)) - hC;
    float dz = fbm2(vWorld.xz * 0.065 + vec2(0.0, eps)) - hC;
    float microFade = clamp(1.0 - dist / 5200.0, 0.0, 1.0);
    n = normalize(n + vec3(dx, 0.0, dz) * 3.4 * microFade);

    float slope = n.y;
    float rockMask = smoothstep(0.84, 0.60, slope);
    float crag = 0.80 + 0.28 * fHi + 0.12 * sin(vWorld.y * 0.07 + fLow * 16.0 + warp.x * 4.0);
    vec3 granite = vec3(0.15, 0.145, 0.138) * crag;
    vec3 bioCol = base * (0.76 + 0.44 * fLow + 0.16 * (fHi - 0.5));
    // richer olive/golden grass mottling on lowland meadows
    float grassMottle = smoothstep(0.45, 0.78, fLow) * smoothstep(140.0, 20.0, vWorld.y) * (1.0 - rockMask);
    bioCol = mix(bioCol, bioCol * vec3(1.16, 1.04, 0.76), grassMottle * 0.35);
    base = mix(bioCol, granite, rockMask * smoothstep(18.0, 68.0, vWorld.y));

    float snowMask = smoothstep(405.0, 485.0, vWorld.y + fLow * 58.0) * smoothstep(0.54, 0.78, slope);
    base = mix(base, vec3(0.88, 0.91, 0.97), snowMask);

    float wet = smoothstep(4.2, 0.3, vWorld.y);
    base = mix(base, base * 0.42, wet);

    float diff = max(dot(n, uSun), 0.0) * cShadow;
    float sky = 0.5 + 0.5 * n.y;
    float ao = mix(0.62, 1.0, smoothstep(0.0, 50.0, vWorld.y + 8.0) * (0.65 + 0.35 * fLow));
    vec3 h = normalize(uSun + v);
    float snowGlint = snowMask * 0.52 * pow(max(dot(n, h), 0.0), 72.0) * (0.4 + 1.2 * fMicro);
    float wetSpec = wet * 0.65 * pow(max(dot(n, h), 0.0), 80.0);
    col = base * (0.07 * ao + 1.48 * diff * sunColor() + 0.38 * sky * skyFillColor() * ao)
        + sunColor() * (snowGlint + wetSpec) * cShadow;
  } else if (mat == 1) {
    // Photorealistic ocean: 6-octave directional waves, Fresnel sky reflection, subsurface scattering, surf
    vec2 p = vWorld.xz;
    float t = uTime;
    float w1 = sin(dot(p, vec2(0.038, 0.022)) + t * 1.10);
    float w2 = sin(dot(p, vec2(-0.029, 0.054)) - t * 1.38);
    float w3 = sin(dot(p, vec2(0.082, -0.068)) + t * 2.05);
    float w4 = sin(dot(p, vec2(-0.132, -0.104)) - t * 2.68);
    float w5 = sin(dot(p, vec2(0.215, 0.175)) + t * 3.40);
    float w6 = fbm2(p * 0.085 + vec2(t * 0.22, -t * 0.16)) - 0.5;
    vec2 grad = vec2(
      w1 * 0.042 - w2 * 0.028 + w3 * 0.026 - w4 * 0.020 + w5 * 0.015 + w6 * 0.075,
      w1 * 0.024 + w2 * 0.050 - w3 * 0.022 - w4 * 0.018 + w5 * 0.012 + w6 * 0.068
    );
    float waveFade = clamp(1.0 - dist / 11000.0, 0.16, 1.0);
    n = normalize(vec3(grad.x * waveFade, 1.0, grad.y * waveFade));

    float ndv = max(dot(n, v), 0.0);
    float fres = 0.03 + 0.97 * pow(1.0 - ndv, 4.5);
    vec3 rDir = reflect(-v, n);
    rDir.y = max(rDir.y, 0.02);
    vec3 refl = skyAt(normalize(rDir));

    // shallow coastal turquoise & frothy animated shoreline surf
    float foamHint = smoothstep(0.28, 0.62, vCol.r);
    float foamNoise = fbm2(p * 0.075 + vec2(t * 0.20, -t * 0.14));
    float surf = smoothstep(0.30, 0.72, foamHint + (foamNoise - 0.5) * 0.38);

    // subsurface scattering: emerald-turquoise glow through sunlit wave crests
    float sss = pow(clamp(dot(v, -uSun + n * 0.6), 0.0, 1.0), 3.0) * cShadow;
    vec3 sssCol = vec3(0.06, 0.48, 0.44) * sss * 0.85;

    float waterDiff = max(dot(n, uSun), 0.0) * cShadow;
    vec3 deepBody = base * (0.28 + 0.95 * waterDiff * sunColor() + 0.28 * skyFillColor()) + sssCol;
    col = mix(deepBody, refl * mix(0.65, 1.0, cShadow), fres * 0.82);

    // dual-lobe GGX-inspired sun glitter path
    vec3 h = normalize(uSun + v);
    float ndh = max(dot(n, h), 0.0);
    float specTight = D_GGX(ndh, 0.035) * 0.095;
    float specBroad = D_GGX(ndh, 0.18) * 0.08;
    col += sunColor() * (specTight + specBroad) * cShadow;

    // crisp white coastal surf & subtle distant wave caps
    float whitecap = smoothstep(0.68, 0.88, w6 + 0.5 + w1 * 0.12) * 0.28 * waveFade;
    col = mix(col, vec3(0.90, 0.94, 0.96) * (0.48 + 0.72 * waterDiff), clamp(surf * 0.78 + whitecap, 0.0, 1.0));
  } else if (mat == 2) {
    // Aircraft: Cook-Torrance GGX PBR (clearcoat aviation paint, metallic chrome & dark tinted glass)
    float isGlass = smoothstep(0.18, 0.35, vCol.b - vCol.r) * smoothstep(0.45, 0.18, vCol.g);
    float isMetal = smoothstep(0.55, 0.80, vCol.b) * smoothstep(0.12, 0.02, abs(vCol.r - vCol.g));
    float rough = mix(mix(0.24, 0.12, isMetal), 0.06, isGlass);
    float metal = mix(mix(0.10, 0.88, isMetal), 0.05, isGlass);
    float panel = 0.96 + 0.04 * step(0.05, fract(vWorld.x * 1.6)) * step(0.05, fract(vWorld.z * 0.9));
    base *= panel;

    vec3 F0 = mix(vec3(0.04), base, metal);
    vec3 h = normalize(uSun + v);
    float ndv = max(dot(n, v), 0.001);
    float ndl = max(dot(n, uSun), 0.0);
    float ndh = max(dot(n, h), 0.0);
    float hdv = max(dot(h, v), 0.0);

    float D = D_GGX(ndh, rough);
    float G = G_Smith(ndv, ndl, rough);
    vec3 F = F_Schlick(hdv, F0);
    vec3 spec = (D * G * F) / max(4.0 * ndv * ndl, 0.001);

    // clearcoat gloss lobe on painted airframe
    float Dc = D_GGX(ndh, 0.08);
    float Gc = G_Smith(ndv, ndl, 0.08);
    float Fc = F_Schlick(hdv, vec3(0.04)).r;
    vec3 coat = vec3(Dc * Gc * Fc * 0.35);

    vec3 kD = (vec3(1.0) - F) * (1.0 - metal);
    vec3 direct = (kD * base / PI + spec + coat) * sunColor() * ndl * mix(0.68, 1.0, cShadow);

    // hemisphere sky/ground IBL reflection
    vec3 Fenv = F_Schlick(ndv, F0);
    vec3 envRefl = skyAt(reflect(-v, n)) * Fenv * mix(0.45, 1.0, 1.0 - rough);
    vec3 hemi = mix(vec3(0.14, 0.20, 0.14), skyFillColor(), 0.5 + 0.5 * n.y);
    col = direct + kD * base * hemi * 0.85 + envRefl * (0.65 + uSpec * 0.55);
  } else if (mat == 5) {
    // Emissive rings, beacons & PAPI lights (drives HDR bloom!)
    float diff = max(dot(n, uSun), 0.0);
    vec3 h = normalize(uSun + v);
    float spec = pow(max(dot(n, h), 0.0), 64.0) * uSpec * 1.1;
    col = base * (0.35 + 1.2 * diff * sunColor() + uEmit * 2.2) + sunColor() * spec;
  } else {
    // Photographic runway asphalt aggregate, hangars, villages, lighthouse, sailboats, trees
    float grain = 0.86 + 0.28 * fbm2(vWorld.xz * 0.55);
    base *= grain;
    float diff = max(dot(n, uSun), 0.0) * cShadow;
    float sky = 0.5 + 0.5 * n.y;
    vec3 h = normalize(uSun + v);
    float spec = pow(max(dot(n, h), 0.0), 42.0) * uSpec * 0.85 * cShadow;
    col = base * (0.10 + 1.44 * diff * sunColor() + 0.36 * sky * skyFillColor()) + sunColor() * spec;
  }

  // Height-attenuated aerial perspective with golden-hour Mie in-scattering
  float hFactor = exp(-max(0.0, vWorld.y) * 0.00052);
  float d = dist * uFogDen * (0.58 + 0.60 * hFactor);
  float f = 1.0 - exp(-d * d);
  float mie = pow(max(dot(-v, uSun), 0.0), 5.0);
  vec3 fogCol = mix(pow(uFog, vec3(2.2)), vec3(1.08, 0.78, 0.50), mie * 0.55);
  col = mix(col, fogCol, clamp(f, 0.0, 1.0));

  outColor = vec4(col * uHdrScale, 1.0);
}`;
const SKY_VS = `#version 300 es
const vec2 P[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
out vec2 vNdc;
void main() { vNdc = P[gl_VertexID]; gl_Position = vec4(P[gl_VertexID], 0.999, 1.0); }`;
const SKY_FS = `#version 300 es
precision highp float;
in vec2 vNdc;
uniform mat4 uInvVP; uniform vec3 uEye; uniform vec3 uSun; uniform vec3 uFog; uniform float uTime; uniform float uHdrScale;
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
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 5; i++) { s += a * noise2(p); p = rot * p * 2.04; a *= 0.5; }
  return s;
}

float cloudDensity(vec3 p) {
  float h = clamp((p.y - 680.0) / 500.0, 0.0, 1.0);
  float profile = smoothstep(0.0, 0.22, h) * smoothstep(1.0, 0.45, h);
  vec2 uv = p.xz * 0.00042 + vec2(uTime * 0.0022, uTime * 0.0009);
  float base = fbm2(uv);
  float detail = fbm2(uv * 3.2 + vec2(h * 1.4, -h * 0.9));
  float cov = smoothstep(0.49, 0.78, base - (1.0 - detail) * 0.16);
  return cov * profile;
}

void main() {
  vec4 p = uInvVP * vec4(vNdc, 1.0, 1.0);
  vec3 dir = normalize(p.xyz / p.w - uEye);
  float up = max(dir.y, 0.0);
  float s = max(dot(dir, uSun), 0.0);

  // Rayleigh sky gradient + golden-hour horizon scattering
  vec3 fogLin = pow(uFog, vec3(2.2));
  vec3 horizon = mix(fogLin, vec3(1.12, 0.78, 0.50), pow(s, 3.0) * 0.62 + 0.14);
  vec3 zenith = vec3(0.08, 0.24, 0.66);
  vec3 col = mix(horizon, zenith, pow(up, 0.45));

  // Mie halo + crisp HDR solar disc
  col += vec3(1.15, 0.84, 0.55) * (pow(s, 14.0) * 0.42 + pow(s, 160.0) * 0.95);
  col += vec3(1.4, 1.25, 1.05) * smoothstep(0.99935, 0.99972, s) * 8.0;

  // High-altitude wispy cirrus
  if (dir.y > 0.03) {
    vec2 uv = dir.xz / (dir.y + 0.16) * 1.25 + vec2(uTime * 0.004, 0.0);
    float c1 = fbm2(uv * vec2(1.7, 0.55));
    float c2 = fbm2(uv * 3.1 + vec2(4.2, 1.7));
    float cirrus = smoothstep(0.55, 0.88, c1 * 0.7 + c2 * 0.35) * smoothstep(0.03, 0.24, dir.y) * smoothstep(0.96, 0.35, dir.y);
    vec3 cirrusCol = mix(vec3(0.95, 0.94, 0.97), vec3(1.2, 0.90, 0.65), pow(s, 2.0) * 0.7);
    col = mix(col, cirrusCol, cirrus * 0.34);
  }

  // 14-step raymarched volumetric cumulus cloud layer (y = 680..1180 m)
  if (dir.y > 0.025) {
    float tMin = max(0.0, (680.0 - uEye.y) / dir.y);
    float tMax = (1180.0 - uEye.y) / dir.y;
    if (tMax > tMin && tMin < 18000.0) {
      tMax = min(tMax, tMin + 4200.0);
      float dt = (tMax - tMin) / 14.0;
      float jitter = hash2(gl_FragCoord.xy) * dt;
      // Henyey-Greenstein forward scattering (golden silver-lining)
      float g = 0.62;
      float hg = (1.0 - g * g) / (4.0 * 3.14159265 * pow(max(1.0 + g * g - 2.0 * g * s, 0.05), 1.5));
      vec3 sunCol = vec3(1.28, 1.04, 0.78);
      vec3 ambTop = vec3(0.75, 0.82, 0.94);
      vec3 ambBot = vec3(0.28, 0.36, 0.52);

      float T = 1.0;
      vec3 sum = vec3(0.0);
      for (int i = 0; i < 14; i++) {
        float t = tMin + (float(i) + 0.5) * dt + jitter * 0.35;
        vec3 pos = uEye + dir * t;
        float dens = cloudDensity(pos);
        if (dens > 0.004) {
          float hNorm = clamp((pos.y - 680.0) / 500.0, 0.0, 1.0);
          float dSun = cloudDensity(pos + uSun * 150.0);
          float lightT = exp(-dSun * 2.8);
          vec3 light = sunCol * (0.28 + 1.35 * lightT) + sunCol * hg * 0.85 * lightT + mix(ambBot, ambTop, hNorm);
          float alpha = 1.0 - exp(-dens * dt * 0.0055);
          sum += T * light * alpha;
          T *= (1.0 - alpha);
          if (T < 0.04) break;
        }
      }
      // blend clouds smoothly into horizon haze
      float distFade = exp(-tMin * 0.00010);
      vec3 cloudOut = mix(col, sum + col * T, distFade);
      col = cloudOut;
    }
  }

  if (dir.y < 0.0) col = mix(horizon, vec3(0.04, 0.12, 0.22), clamp(-dir.y * 5.0, 0.0, 1.0));
  outColor = vec4(col * uHdrScale, 1.0);
}`;

const POST_VS = `#version 300 es
const vec2 P[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
out vec2 vUv;
void main() { vUv = P[gl_VertexID] * 0.5 + 0.5; gl_Position = vec4(P[gl_VertexID], 0.0, 1.0); }`;

const POST_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uScene;
uniform vec2 uTexel;
uniform float uInvHdrScale;
out vec4 outColor;

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
vec3 fetchLin(vec2 uv) {
  return texture(uScene, clamp(uv, vec2(0.0), vec2(1.0))).rgb * uInvHdrScale;
}
vec3 bloomSample(vec2 uv, float thresh) {
  vec3 c = fetchLin(uv);
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return c * smoothstep(thresh, thresh + 0.65, lum);
}

void main() {
  vec3 center = fetchLin(vUv);

  // Subtle unsharp mask for razor-sharp terrain ridges, aircraft edges & markings
  vec3 blurS = (
    fetchLin(vUv + vec2(uTexel.x, 0.0)) +
    fetchLin(vUv - vec2(uTexel.x, 0.0)) +
    fetchLin(vUv + vec2(0.0, uTexel.y)) +
    fetchLin(vUv - vec2(0.0, uTexel.y))
  ) * 0.25;
  vec3 col = max(center + (center - blurS) * 0.22, 0.0);

  // Dual-radius HDR bloom (tight 9-tap + wide 12-tap ring)
  vec3 bloom = vec3(0.0);
  vec2 r1 = uTexel * 3.5;
  bloom += bloomSample(vUv, 1.05) * 0.22;
  bloom += bloomSample(vUv + vec2(r1.x, 0.0), 1.05) * 0.11;
  bloom += bloomSample(vUv - vec2(r1.x, 0.0), 1.05) * 0.11;
  bloom += bloomSample(vUv + vec2(0.0, r1.y), 1.05) * 0.11;
  bloom += bloomSample(vUv - vec2(0.0, r1.y), 1.05) * 0.11;
  bloom += bloomSample(vUv + r1, 1.05) * 0.085;
  bloom += bloomSample(vUv - r1, 1.05) * 0.085;
  bloom += bloomSample(vUv + vec2(r1.x, -r1.y), 1.05) * 0.085;
  bloom += bloomSample(vUv + vec2(-r1.x, r1.y), 1.05) * 0.085;

  vec2 r2 = uTexel * 11.0;
  vec3 wide = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.78539816;
    wide += bloomSample(vUv + vec2(cos(a), sin(a)) * r2, 1.15);
  }
  col += bloom * 0.18 + (wide * 0.125) * 0.14;

  // ACES filmic tone mapping, gentle contrast & subtle vignette
  col = aces(col * 1.02);
  vec2 vc = vUv - 0.5;
  col *= 1.0 - dot(vc, vc) * 0.22;
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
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
const postProg = createProgram(gl, POST_VS, POST_FS);
const skyVao = gl.createVertexArray();
const hasFloatRT = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
let hdrRT = null;
function ensureHdrTarget(w, h) {
  if (hdrRT && hdrRT.w === w && hdrRT.h === h) return hdrRT;
  if (hdrRT) {
    gl.deleteFramebuffer(hdrRT.fb);
    gl.deleteTexture(hdrRT.tex);
    gl.deleteRenderbuffer(hdrRT.rb);
  }
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const rb = gl.createRenderbuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
  let hdrScale = 1.0;
  if (hasFloatRT) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  }
  if (!hasFloatRT || gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    hdrScale = 0.5;
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  hdrRT = { fb, tex, rb, w, h, hdrScale };
  return hdrRT;
}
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

  const rt = ensureHdrTarget(glCanvas.width, glCanvas.height);
  gl.bindFramebuffer(gl.FRAMEBUFFER, rt.fb);
  gl.viewport(0, 0, rt.w, rt.h);
  gl.clearColor(...FOG, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.disable(gl.CULL_FACE);
  // sky + volumetric raymarched cumulus clouds (linear HDR)
  gl.disable(gl.DEPTH_TEST);
  gl.useProgram(skyProg.program);
  gl.uniformMatrix4fv(skyProg.uniforms.uInvVP, false, mat4.invert(vp));
  gl.uniform3fv(skyProg.uniforms.uEye, cam.eye);
  gl.uniform3fv(skyProg.uniforms.uSun, SUN);
  gl.uniform3fv(skyProg.uniforms.uFog, FOG);
  gl.uniform1f(skyProg.uniforms.uTime, game.clock);
  gl.uniform1f(skyProg.uniforms.uHdrScale, rt.hdrScale);
  gl.bindVertexArray(skyVao);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.enable(gl.DEPTH_TEST);

  const U = lit.uniforms;
  gl.useProgram(lit.program);
  gl.uniformMatrix4fv(U.uVP, false, vp);
  gl.uniform3fv(U.uSun, SUN);
  gl.uniform3fv(U.uEye, cam.eye);
  gl.uniform3fv(U.uFog, FOG);
  gl.uniform1f(U.uFogDen, 0.00015);
  gl.uniform1f(U.uTime, game.clock);
  gl.uniform1f(U.uHdrScale, rt.hdrScale);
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
  draw(meshes.props, I, { spec: 0.12, mat: 4 });
  draw(meshes.glow, I, { emit: 1.35, mat: 5 });
  // (low-poly meshes.clouds replaced by volumetric raymarched clouds in SKY_FS)
  rings.forEach((r, i) => {
    if (i < game.nextRing || game.screen === 'title') return;
    const right = v3.cross([0, 1, 0], r.normal);
    const pulse = i === game.nextRing ? 1 + Math.sin(game.clock * 5) * 0.04 : 1;
    const tint = i === game.nextRing ? [1, 0.56, 0.12] : [1, 0.85, 0.30];
    draw(meshes.ring, mat4.fromBasis(right, [0, 1, 0], r.normal, r.pos, pulse), { tint, emit: i === game.nextRing ? 0.72 : 0.28, spec: 0.8, mat: 5 });
  });
  if (game.view !== 'cockpit' || game.screen === 'title') {
    const pm = mat4.fromBasis(plane.right, plane.up, plane.fwd, plane.pos);
    draw(meshes.plane, pm, { spec: 0.75, mat: 2 });
    draw(meshes.prop, mat4.mul(pm, mat4.mul(mat4.translate(0, 0.02, 4.86), mat4.rotZ(plane.prop))), { spec: 0.92, mat: 2 });
    draw(meshes.nav, pm, { emit: 1.5, mat: 5 });
  }

  // Pass 2: HDR Bloom + Unsharp Mask + ACES Filmic Tone Mapping + Vignette + sRGB
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, glCanvas.width, glCanvas.height);
  gl.disable(gl.DEPTH_TEST);
  gl.useProgram(postProg.program);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, rt.tex);
  gl.uniform1i(postProg.uniforms.uScene, 0);
  gl.uniform2f(postProg.uniforms.uTexel, 1 / rt.w, 1 / rt.h);
  gl.uniform1f(postProg.uniforms.uInvHdrScale, 1 / rt.hdrScale);
  gl.bindVertexArray(skyVao);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.enable(gl.DEPTH_TEST);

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
