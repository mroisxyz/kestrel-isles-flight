// Kestrel Isles: Ring Rally — v5 Plan A Photorealism:
// 2048x2048 alpha-tested PCF shadows, 512x512 planar ocean reflections, procedural alpha-cutout foliage atlas,
// Perlin-Worley volumetric cumulus clouds, height-based valley mist, Beer-Lambert ocean & Cook-Torrance GGX PBR.
import { createProgram, mat4, Mesh, UvMesh, v3 } from './gl.js';
import { buildCourse, buildMinimap, buildProps, buildRing, buildTerrain, buildWater, RUNWAY, terrainHeight } from './world.js';
import { buildContrailMesh, buildNavLights, buildPlaneMesh, buildPropDiscMesh, buildPropMesh, Plane } from './plane.js';
import { drawHUD } from './hud.js';
import { SoundBoard } from './audio.js';

const SHADOW_VS = `#version 300 es
in vec3 aPos; in vec3 aNrm; in vec3 aCol; in vec2 aUv;
uniform mat4 uLightVP; uniform mat4 uModel;
out vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = uLightVP * uModel * vec4(aPos, 1.0);
}`;
const SHADOW_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform float uAlphaTest;
uniform sampler2D uFoliageTex;
void main() {
  if (uAlphaTest > 0.5 && texture(uFoliageTex, vUv).a < 0.42) discard;
}`;

const LIT_VS = `#version 300 es
in vec3 aPos; in vec3 aNrm; in vec3 aCol; in vec2 aUv;
uniform mat4 uVP; uniform mat4 uModel; uniform mat4 uLightVP;
out vec3 vNrm; out vec3 vCol; out vec3 vWorld; out vec3 vLocal; out vec4 vLightPos; out vec2 vUv;
void main() {
  vec4 w = uModel * vec4(aPos, 1.0);
  vWorld = w.xyz;
  vLocal = aPos;
  vNrm = mat3(uModel) * aNrm;
  vCol = aCol;
  vUv = aUv;
  vLightPos = uLightVP * vec4(w.xyz + normalize(vNrm) * 2.4, 1.0);
  gl_Position = uVP * w;
}`;

const LIT_FS = `#version 300 es
precision highp float;
in vec3 vNrm; in vec3 vCol; in vec3 vWorld; in vec3 vLocal; in vec4 vLightPos; in vec2 vUv;
uniform vec3 uSun; uniform vec3 uEye; uniform vec3 uFog; uniform vec3 uTint;
uniform float uFogDen; uniform float uSpec; uniform float uEmit; uniform float uTime;
uniform float uMat; uniform float uHdrScale; uniform float uAlpha;
uniform float uClipY; uniform vec2 uRes;
uniform vec3 uPlanePos; uniform float uPlaneGrounded;
uniform sampler2D uShadowMap;
uniform sampler2D uReflMap;
uniform sampler2D uFoliageTex;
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
float ridgedFbm(vec2 p) {
  float s = 0.0, a = 0.52, w = 1.0;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    float n = 1.0 - abs(noise2(p) * 2.0 - 1.0);
    n = n * n * w;
    w = clamp(n * 1.8, 0.0, 1.0);
    s += n * a;
    p = rot * p * 2.12;
    a *= 0.5;
  }
  return s;
}

// 9-tap Vogel-disk PCF soft shadow from 2048x2048 directional depth map
float sampleShadow(vec4 lightPos, vec3 n) {
  vec3 p = lightPos.xyz / lightPos.w * 0.5 + 0.5;
  if (p.x <= 0.01 || p.x >= 0.99 || p.y <= 0.01 || p.y >= 0.99 || p.z >= 1.0 || p.z <= 0.0) return 1.0;
  float ndl = max(dot(n, uSun), 0.0);
  float bias = max(0.0012, 0.0042 * (1.0 - ndl));
  float texel = 1.0 / 2048.0;
  float ang = hash2(gl_FragCoord.xy) * 6.283185;
  float ca = cos(ang), sa = sin(ang);
  mat2 R = mat2(ca, -sa, sa, ca);
  float vis = 0.0;
  for (int i = 0; i < 9; i++) {
    float r = sqrt((float(i) + 0.5) / 9.0) * 1.85;
    float th = float(i) * 2.3999632;
    vec2 off = R * vec2(cos(th), sin(th)) * r * texel;
    float d = texture(uShadowMap, p.xy + off).r;
    vis += (p.z - bias <= d) ? 1.0 : 0.0;
  }
  vis /= 9.0;
  float edge = min(min(p.x, 1.0 - p.x), min(p.y, 1.0 - p.y));
  return mix(1.0, vis, smoothstep(0.01, 0.09, edge));
}

// Projected cloud shadow matching the raymarched cumulus deck (y = 820..1460 m)
float cloudShadow(vec2 worldXZ) {
  float t = 1080.0 / max(uSun.y, 0.2);
  vec2 p = (worldXZ + uSun.xz * t) * 0.00032 + vec2(uTime * 0.0018, uTime * 0.0007);
  float c = fbm2(p);
  float d = smoothstep(0.51, 0.78, c);
  return mix(1.0, 0.48, d);
}

vec3 sunColor() { return vec3(1.26, 0.98, 0.72); }
vec3 skyFillColor() { return vec3(0.28, 0.48, 0.86); }

// Fast sky + cloud reflection lookup for aircraft clearcoat & ocean fallback
vec3 skyAt(vec3 dir) {
  float up = max(dir.y, 0.0);
  float s = max(dot(dir, uSun), 0.0);
  vec3 horizon = mix(vec3(0.76, 0.78, 0.84), vec3(1.18, 0.78, 0.46), pow(s, 2.5) * 0.65 + 0.14);
  vec3 col = mix(horizon, vec3(0.07, 0.22, 0.64), pow(up, 0.48));
  if (dir.y > 0.04) {
    vec2 uv = (uEye.xz + dir.xz * (1050.0 / dir.y)) * 0.00032 + vec2(uTime * 0.0018, uTime * 0.0007);
    float c = smoothstep(0.52, 0.78, fbm2(uv));
    vec3 cCol = mix(vec3(0.45, 0.52, 0.66), vec3(1.15, 0.96, 0.78), 0.35 + 0.65 * pow(s, 1.5));
    col = mix(col, cCol, c * smoothstep(0.04, 0.22, dir.y) * 0.72);
  }
  col += sunColor() * (pow(s, 900.0) * 5.0 + pow(s, 14.0) * 0.34);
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
  // Planar reflection clip plane: discard submerged geometry when rendering the mirror pass
  if (uClipY > 0.5 && vWorld.y < -1.2) discard;

  vec3 n = normalize(vNrm);
  vec3 v = normalize(uEye - vWorld);
  float dist = length(uEye - vWorld);
  vec3 base = pow(max(vCol * uTint, 0.0), vec3(2.2));
  vec3 col = base;
  float outAlpha = uAlpha;
  int mat = int(uMat + 0.5);

  // Alpha-tested organic tree foliage discard happens early
  vec4 fTex = vec4(1.0);
  if (mat == 6) {
    fTex = texture(uFoliageTex, vUv);
    if (fTex.a < 0.42) discard;
  }

  float cShadow = cloudShadow(vWorld.xz);
  float pcfShadow = (mat == 5 || mat == 7 || uClipY > 0.5) ? 1.0 : sampleShadow(vLightPos, n);
  float sunVis = min(cShadow, pcfShadow);

  // Grounded contact ambient occlusion directly beneath the parked Kestrel K-2 on Runway 36
  float planeAO = 1.0;
  if (uPlaneGrounded > 0.5 && (mat == 4 || mat == 0)) {
    vec2 dp = vWorld.xz - uPlanePos.xz;
    float dFus = length(dp * vec2(0.42, 0.24));
    float dWing = length((dp - vec2(0.0, -0.9)) * vec2(0.18, 0.85));
    float occ = exp(-dFus * dFus * 1.45) * 0.62 + exp(-dWing * dWing * 1.8) * 0.24;
    planeAO = clamp(1.0 - occ * smoothstep(3.5, 0.4, abs(vWorld.y - (uPlanePos.y - 1.72))), 0.34, 1.0);
  }

  if (mat == 0) {
    // Terrain: triplanar ridged granite cliffs, 3-scale photographic biome turf, alpine snow & soft wet shore
    vec2 wp = vWorld.xz * 0.0020;
    vec2 warp = vec2(fbm2(wp + vec2(1.7, 9.2)), fbm2(wp + vec2(8.3, 2.8)));
    float fMacro = fbm2(wp + warp * 0.38);
    float fMid = fbm2(vWorld.xz * 0.024);
    float fTurf = noise2(vWorld.xz * 0.28);

    vec3 wTri = pow(abs(n), vec3(4.0));
    wTri /= max(wTri.x + wTri.y + wTri.z, 1e-4);
    float rXZ = ridgedFbm(vWorld.xz * 0.022);
    float rXY = ridgedFbm(vWorld.xy * 0.026);
    float rZY = ridgedFbm(vWorld.zy * 0.026);
    float crag = rXZ * wTri.y + rXY * wTri.z + rZY * wTri.x;

    float eps = 0.20;
    float hC = fbm2(vWorld.xz * 0.075) + crag * 0.35;
    float dx = (fbm2(vWorld.xz * 0.075 + vec2(eps, 0.0)) + ridgedFbm((vWorld.xz + vec2(eps, 0.0)) * 0.022) * 0.35) - hC;
    float dz = (fbm2(vWorld.xz * 0.075 + vec2(0.0, eps)) + ridgedFbm((vWorld.xz + vec2(0.0, eps)) * 0.022) * 0.35) - hC;
    float microFade = clamp(1.0 - dist / 5800.0, 0.0, 1.0);
    n = normalize(n + vec3(dx, 0.0, dz) * 3.8 * microFade);

    float slope = n.y;
    float rockMask = smoothstep(0.85, 0.58, slope);
    vec3 granite = mix(vec3(0.09, 0.09, 0.095), vec3(0.24, 0.22, 0.20), crag) * (0.85 + 0.30 * fMid);
    vec3 bioCol = base * (0.74 + 0.44 * fMacro + 0.18 * (fMid - 0.5) + 0.10 * (fTurf - 0.5));
    float heather = smoothstep(0.46, 0.78, fMacro) * smoothstep(160.0, 18.0, vWorld.y) * (1.0 - rockMask);
    bioCol = mix(bioCol, bioCol * vec3(1.22, 1.02, 0.70), heather * 0.38);
    base = mix(bioCol, granite, rockMask * smoothstep(14.0, 62.0, vWorld.y));

    float snowLine = vWorld.y + fMacro * 62.0 + crag * 28.0;
    float snowMask = smoothstep(405.0, 485.0, snowLine) * smoothstep(0.50, 0.76, slope);
    vec3 snowCol = mix(vec3(0.76, 0.84, 0.96), vec3(0.95, 0.96, 0.99), smoothstep(0.2, 0.8, crag));
    base = mix(base, snowCol, snowMask);

    // smooth coastal wet-sand transition & damp pebble sheen near waterline
    float wet = smoothstep(4.6, 0.15, vWorld.y);
    float dampFoam = smoothstep(1.1, -0.1, vWorld.y + (fMid - 0.5) * 0.9) * 0.35;
    base = mix(base, base * 0.36, wet);
    base = mix(base, vec3(0.76, 0.82, 0.84), dampFoam);

    float diff = max(dot(n, uSun), 0.0) * sunVis;
    float sky = 0.5 + 0.5 * n.y;
    float ao = mix(0.58, 1.0, smoothstep(0.0, 52.0, vWorld.y + 8.0) * (0.62 + 0.38 * fMacro)) * planeAO;
    vec3 h = normalize(uSun + v);
    float snowGlint = snowMask * 0.65 * pow(max(dot(n, h), 0.0), 84.0) * (0.35 + 1.35 * fTurf);
    float wetSpec = wet * 0.76 * pow(max(dot(n, h), 0.0), 92.0);
    col = base * (0.06 * ao + 1.52 * diff * sunColor() + 0.38 * sky * skyFillColor() * ao)
        + sunColor() * (snowGlint + wetSpec) * sunVis;
  } else if (mat == 1) {
    // Ocean: Planar Reflection of mountains/islands/clouds + Beer-Lambert depth absorption + organic surf
    vec2 p = vWorld.xz;
    float t = uTime;
    float surfProx = clamp(vCol.r, 0.0, 1.0);
    float shelf = clamp(vCol.g, 0.0, 1.0);
    float shoreEdge = clamp(vCol.b, 0.0, 1.0);

    vec2 grad = vec2(0.0);
    float swell = 0.0;
    vec2 dirs[8] = vec2[8](
      vec2(0.031, 0.018), vec2(-0.026, 0.044), vec2(0.058, -0.042), vec2(-0.088, -0.064),
      vec2(0.132, 0.094), vec2(-0.175, 0.128), vec2(0.245, -0.190), vec2(-0.320, -0.260)
    );
    float amps[8] = float[8](0.038, 0.032, 0.026, 0.021, 0.015, 0.012, 0.009, 0.007);
    float spds[8] = float[8](0.95, -1.20, 1.65, -2.05, 2.55, -3.10, 3.80, -4.40);
    for (int i = 0; i < 8; i++) {
      float ph = dot(p, dirs[i]) + t * spds[i];
      float c = cos(ph);
      grad += normalize(dirs[i]) * (c * amps[i]);
      if (i < 3) swell += sin(ph) * amps[i] * 8.0;
    }
    float capX = noise2(p * 0.42 + vec2(t * 0.6, 0.0)) - 0.5;
    float capZ = noise2(p * 0.42 + vec2(0.0, -t * 0.55)) - 0.5;
    grad += vec2(capX, capZ) * 0.030;

    float waveFade = clamp(1.0 - dist / 12000.0, 0.14, 1.0);
    // slightly calmer wave slope right at sheltered shallow coves for cleaner island reflections
    float calm = mix(1.0, 0.58, shoreEdge);
    n = normalize(vec3(grad.x * waveFade * calm, 1.0, grad.y * waveFade * calm));

    // Beer-Lambert depth absorption: deep Atlantic navy -> mid-shelf emerald-teal -> sunlit coastal turquoise
    vec3 deepSea = vec3(0.007, 0.034, 0.086);
    vec3 midShelf = vec3(0.016, 0.135, 0.165);
    vec3 shallowTurq = vec3(0.085, 0.34, 0.32);
    vec3 waterAlbedo = mix(deepSea, midShelf, smoothstep(0.05, 0.72, shelf));
    waterAlbedo = mix(waterAlbedo, shallowTurq, smoothstep(0.25, 0.92, surfProx));

    // Real Planar Reflection sampling (mountains, islands, lighthouse, trees & volumetric clouds!)
    vec2 screenUv = gl_FragCoord.xy / max(uRes, vec2(1.0));
    vec2 distAmt = vec2(0.065, 0.042) * mix(1.0, 0.35, shoreEdge);
    vec2 reflUv = clamp(screenUv + n.xz * distAmt, vec2(0.005), vec2(0.995));
    vec3 planarRefl = texture(uReflMap, reflUv).rgb * 2.0;

    float ndv = max(dot(n, v), 0.001);
    float fres = 0.035 + 0.965 * pow(1.0 - ndv, 4.3);

    // Emerald-turquoise subsurface scattering through sunlit wave crests
    float sss = pow(clamp(dot(v, -uSun + n * 0.55), 0.0, 1.0), 3.2) * (0.55 + 0.35 * clamp(swell, -0.5, 0.8)) * sunVis;
    vec3 sssCol = vec3(0.03, 0.36, 0.34) * sss * 0.58;

    float waterDiff = max(dot(n, uSun), 0.0) * sunVis;
    vec3 deepBody = waterAlbedo * (0.30 + 1.05 * waterDiff * sunColor() + 0.32 * skyFillColor()) + sssCol;
    col = mix(deepBody, planarRefl * mix(0.68, 1.0, cShadow), clamp(fres * 0.88, 0.06, 0.92));

    // Crisp dual-lobe GGX sun-glitter path across the waves
    vec3 h = normalize(uSun + v);
    float ndh = max(dot(n, h), 0.0);
    float specSparkle = D_GGX(ndh, 0.026) * 0.095;
    float specSheen = D_GGX(ndh, 0.15) * 0.085;
    col += sunColor() * (specSparkle + specSheen) * sunVis;

    // Organic domain-warped breaking coastal surf ribbons hugging the beach edge (zero grid zig-zag!)
    float fShore = fbm2(p * 0.038 + vec2(t * 0.06, -t * 0.04));
    float fFine = noise2(p * 0.24 - vec2(t * 0.18, t * 0.12));
    float warpedProx = surfProx + (fShore - 0.5) * 0.24;
    float waveBand1 = smoothstep(0.66, 0.84, warpedProx) * smoothstep(0.96, 0.82, warpedProx)
                    * (0.55 + 0.45 * sin(warpedProx * 28.0 - t * 2.2 + fShore * 5.0));
    float beachWash = smoothstep(0.76, 0.96, warpedProx + (fFine - 0.5) * 0.12);
    float foam = clamp((waveBand1 * 0.65 + beachWash * 0.92) * (0.68 + 0.45 * fFine), 0.0, 1.0);
    vec3 foamCol = vec3(0.92, 0.95, 0.98) * (0.48 + 0.78 * waterDiff);
    col = mix(col, foamCol, foam * 0.86);
  } else if (mat == 2) {
    // Aircraft: model-space Cook-Torrance GGX PBR (clearcoat paint, chrome, tinted glass, locked panel seams)
    float isGlass = smoothstep(0.16, 0.32, vCol.b - vCol.r) * smoothstep(0.42, 0.18, vCol.g);
    float isMetal = smoothstep(0.55, 0.80, vCol.b) * smoothstep(0.12, 0.02, abs(vCol.r - vCol.g));
    float rough = mix(mix(0.22, 0.10, isMetal), 0.05, isGlass);
    float metal = mix(mix(0.12, 0.90, isMetal), 0.04, isGlass);
    float panelX = smoothstep(0.025, 0.055, abs(fract(vLocal.x * 0.85) - 0.5));
    float panelZ = smoothstep(0.020, 0.050, abs(fract(vLocal.z * 0.65) - 0.5));
    float seam = mix(0.91, 1.0, panelX * panelZ);
    base *= mix(seam, 1.0, isGlass);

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

    float Dc = D_GGX(ndh, 0.07);
    float Gc = G_Smith(ndv, ndl, 0.07);
    float Fc = F_Schlick(hdv, vec3(0.04)).r;
    vec3 coat = vec3(Dc * Gc * Fc * 0.42);

    vec3 kD = (vec3(1.0) - F) * (1.0 - metal);
    float planeShadow = mix(0.45, 1.0, sunVis);
    vec3 direct = (kD * base / PI + spec + coat) * sunColor() * ndl * planeShadow;

    vec3 Fenv = F_Schlick(ndv, F0);
    vec3 envRefl = skyAt(reflect(-v, n)) * Fenv * mix(0.48, 1.0, 1.0 - rough);
    vec3 hemi = mix(vec3(0.12, 0.18, 0.14), skyFillColor(), 0.5 + 0.5 * n.y);
    col = direct + kD * base * hemi * 0.90 + envRefl * (0.72 + uSpec * 0.55);
  } else if (mat == 6) {
    // Organic alpha-tested foliage cards: textured leafy albedo + canopy self-AO + warm backlit leaf translucency
    vec3 leafAlbedo = pow(max(fTex.rgb, 0.0), vec3(2.2)) * base;
    // preserve upward dome normal on both sides of crossed foliage cards (never invert Y downward!)
    float sgn = gl_FrontFacing ? 1.0 : -1.0;
    vec3 fn = normalize(vec3(n.x * sgn, abs(n.y) + 0.35, n.z * sgn));
    float wrapDiff = max(0.0, (dot(fn, uSun) + 0.42) / 1.42) * mix(0.45, 1.0, sunVis);
    float backLit = pow(clamp(dot(-v, uSun), 0.0, 1.0), 2.6) * sunVis * 0.48;
    float crownAO = mix(0.62, 1.06, smoothstep(0.05, 0.92, 1.0 - vUv.y));
    float sky = 0.5 + 0.5 * fn.y;
    col = leafAlbedo * (0.10 * crownAO + 1.46 * wrapDiff * sunColor() * crownAO + 0.44 * sky * skyFillColor() * crownAO)
        + leafAlbedo * vec3(1.40, 1.18, 0.42) * backLit;
  } else if (mat == 5) {
    // Emissive rings, beacons & PAPI lights
    float isDarkFrame = smoothstep(0.55, 0.35, max(vCol.r, max(vCol.g, vCol.b)));
    float diff = max(dot(n, uSun), 0.0) * pcfShadow;
    vec3 h = normalize(uSun + v);
    float spec = pow(max(dot(n, h), 0.0), 72.0) * (0.6 + uSpec * 0.9);
    vec3 emitCol = base * (0.35 + 1.15 * diff * sunColor() + uEmit * 2.4) + sunColor() * spec;
    vec3 metalCol = base * (0.14 + 1.3 * diff * sunColor() + 0.35 * skyFillColor()) + sunColor() * spec * 1.2;
    col = mix(emitCol, metalCol, isDarkFrame);
  } else if (mat == 7) {
    // Translucent prop blur disc & gossamer wingtip vortex contrails
    float radial = length(vLocal.xy);
    float isTrail = step(2.0, abs(vLocal.x));
    if (isTrail > 0.5) {
      float fade = clamp(vCol.r, 0.0, 1.0) * smoothstep(0.0, 0.85, vCol.g);
      vec3 trailCol = mix(vec3(0.90, 0.94, 1.0), sunColor(), 0.30);
      col = trailCol * 1.05;
      outAlpha = fade * uAlpha;
    } else {
      float streak = 0.65 + 0.35 * sin(atan(vLocal.y, vLocal.x) * 6.0 + uTime * 35.0);
      float rim = smoothstep(0.25, 0.45, radial) * smoothstep(1.48, 1.25, radial);
      col = base * (0.55 + 0.85 * sunColor()) * streak;
      outAlpha = rim * uAlpha;
    }
  } else {
    // Photographic runway asphalt aggregate, hangars, control tower, villages, sailboats
    float grain = 0.85 + 0.30 * fbm2(vWorld.xz * 0.62);
    base *= grain;
    float diff = max(dot(n, uSun), 0.0) * sunVis;
    float sky = 0.5 + 0.5 * n.y;
    vec3 h = normalize(uSun + v);
    float isRunway = smoothstep(0.26, 0.14, vCol.r) * smoothstep(0.8, 0.98, n.y);
    float ndv = max(dot(n, v), 0.0);
    float sheen = isRunway * pow(1.0 - ndv, 3.0) * 0.35 * pow(max(dot(n, h), 0.0), 24.0);
    float spec = (pow(max(dot(n, h), 0.0), 48.0) * uSpec * 0.85 + sheen) * sunVis * planeAO;
    col = base * (0.09 * planeAO + 1.46 * diff * sunColor() * planeAO + 0.38 * sky * skyFillColor() * planeAO) + sunColor() * spec;
  }

  // Height-based valley mist (soft backlit atmospheric haze settling in coastal bays & mountain valleys)
  float mie = pow(max(dot(-v, uSun), 0.0), 4.0);
  if (mat != 2 && mat != 7) {
    float valleyH = exp(-max(0.0, vWorld.y - 10.0) * 0.0085);
    float mistDist = smoothstep(380.0, 2900.0, dist);
    float mistNoise = 0.62 + 0.38 * fbm2(vWorld.xz * 0.00058 + vec2(uTime * 0.0009, 0.0));
    float mistAmt = clamp(valleyH * mistDist * mistNoise * 0.40, 0.0, 0.46);
    vec3 mistCol = mix(vec3(0.56, 0.68, 0.84), vec3(1.16, 0.84, 0.54), mie * 0.65 + 0.16);
    col = mix(col, mistCol, mistAmt);
  }

  // Height-attenuated aerial perspective matched identically to SKY_FS horizon for zero horizon seam!
  float hFactor = exp(-max(0.0, vWorld.y) * 0.00050);
  float d = dist * uFogDen * (0.56 + 0.62 * hFactor);
  float f = 1.0 - exp(-d * d);
  float sFog = max(dot(-v, uSun), 0.0);
  vec3 fogCol = mix(pow(uFog, vec3(2.2)), vec3(1.22, 0.78, 0.46), pow(sFog, 2.6) * 0.68 + 0.14);
  col = mix(col, fogCol, clamp(f, 0.0, 1.0));

  outColor = vec4(col * uHdrScale, outAlpha);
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
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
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
float worley2(vec2 p) {
  vec2 n = floor(p), f = fract(p);
  float md = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash22(n + g);
      vec2 r = g + o - f;
      md = min(md, dot(r, r));
    }
  }
  return sqrt(md);
}
float hgPhase(float cosT, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(1.0 + g2 - 2.0 * g * cosT, 0.04), 1.5));
}

// Nubis-inspired Perlin-Worley cumulus cloud density (y = 820..1460 m)
float cloudDensity(vec3 p) {
  float h = clamp((p.y - 820.0) / 640.0, 0.0, 1.0);
  float profile = smoothstep(0.0, 0.14, h) * smoothstep(1.0, 0.32, h);
  if (profile < 0.001) return 0.0;
  vec2 uv = p.xz * 0.00032 + vec2(uTime * 0.0018, uTime * 0.0007);
  float weather = fbm2(uv);
  float billow = 1.0 - worley2(uv * 2.5 + vec2(h * 0.45, -h * 0.32));
  float erode = 1.0 - worley2(uv * 5.8 - vec2(h * 1.1, h * 0.85));
  float shape = weather * 0.70 + billow * 0.36 - (1.0 - erode) * 0.24 * (0.4 + 0.6 * h);
  float cov = smoothstep(0.50, 0.76, shape);
  return cov * profile;
}

void main() {
  vec4 p = uInvVP * vec4(vNdc, 1.0, 1.0);
  vec3 dir = normalize(p.xyz / p.w - uEye);
  float up = max(dir.y, 0.0);
  float s = max(dot(dir, uSun), 0.0);

  // Rayleigh sky gradient + rich late-afternoon golden-hour horizon scattering
  vec3 fogLin = pow(uFog, vec3(2.2));
  vec3 horizon = mix(fogLin, vec3(1.22, 0.78, 0.46), pow(s, 2.6) * 0.68 + 0.14);
  vec3 zenith = vec3(0.055, 0.205, 0.64);
  vec3 col = mix(horizon, zenith, pow(up, 0.44));

  // Mie halo + crisp HDR solar disc
  col += vec3(1.25, 0.86, 0.52) * (pow(s, 12.0) * 0.44 + pow(s, 140.0) * 1.15);
  col += vec3(1.6, 1.38, 1.08) * smoothstep(0.99925, 0.99970, s) * 9.5;

  // High-altitude wispy cirrus
  if (dir.y > 0.03) {
    vec2 uv = dir.xz / (dir.y + 0.16) * 1.3 + vec2(uTime * 0.004, 0.0);
    float c1 = fbm2(uv * vec2(1.8, 0.52));
    float c2 = fbm2(uv * 3.4 + vec2(4.2, 1.7));
    float cirrus = smoothstep(0.56, 0.88, c1 * 0.7 + c2 * 0.35) * smoothstep(0.03, 0.24, dir.y) * smoothstep(0.96, 0.35, dir.y);
    vec3 cirrusCol = mix(vec3(0.96, 0.95, 0.98), vec3(1.30, 0.92, 0.62), pow(s, 2.0) * 0.75);
    col = mix(col, cirrusCol, cirrus * 0.32);
  }

  // 24-step raymarched Perlin-Worley cumulus clouds with smooth horizon elevation melt (zero hard line!)
  float elevFade = smoothstep(0.012, 0.13, dir.y);
  if (elevFade > 0.001) {
    float tMin = max(0.0, (820.0 - uEye.y) / dir.y);
    float tMax = (1460.0 - uEye.y) / dir.y;
    if (tMax > tMin && tMin < 22000.0) {
      tMax = min(tMax, tMin + 4800.0);
      float dt = (tMax - tMin) / 24.0;
      float jitter = hash2(gl_FragCoord.xy) * dt;
      float phase = mix(hgPhase(s, 0.72), hgPhase(s, -0.25), 0.25);
      vec3 sunCol = vec3(1.44, 1.06, 0.72);
      vec3 ambTop = vec3(0.76, 0.84, 0.98);
      vec3 ambBot = vec3(0.20, 0.29, 0.48);

      float T = 1.0;
      vec3 sum = vec3(0.0);
      for (int i = 0; i < 24; i++) {
        float t = tMin + (float(i) + 0.5) * dt + jitter * 0.45;
        vec3 pos = uEye + dir * t;
        float dens = cloudDensity(pos);
        if (dens > 0.004) {
          float hNorm = clamp((pos.y - 820.0) / 640.0, 0.0, 1.0);
          float dSun = cloudDensity(pos + uSun * 95.0)
                     + cloudDensity(pos + uSun * 220.0) * 1.15
                     + cloudDensity(pos + uSun * 420.0) * 1.35;
          float beer = exp(-dSun * 1.72);
          float powder = 1.0 - 0.65 * exp(-dSun * 3.9);
          float energy = mix(beer, beer * powder * 2.05, 0.48);
          vec3 direct = sunCol * energy * (0.85 + 2.4 * phase);
          vec3 ambient = mix(ambBot, ambTop, smoothstep(0.05, 0.90, hNorm)) * (0.52 + 0.48 * beer);
          float alpha = 1.0 - exp(-dens * dt * 0.0078);
          sum += T * (direct + ambient) * alpha;
          T *= (1.0 - alpha);
          if (T < 0.025) break;
        }
      }
      float distFade = exp(-tMin * 0.000135) * elevFade;
      col = mix(col, sum + col * T, distFade);
    }
  }

  if (dir.y < 0.0) col = horizon;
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
uniform vec2 uSunUv;
uniform float uSunVis;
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

  // Unsharp mask (0.26) for razor-sharp terrain ridges, aircraft edges & foliage detail
  vec3 blurS = (
    fetchLin(vUv + vec2(uTexel.x, 0.0)) +
    fetchLin(vUv - vec2(uTexel.x, 0.0)) +
    fetchLin(vUv + vec2(0.0, uTexel.y)) +
    fetchLin(vUv - vec2(0.0, uTexel.y))
  ) * 0.25;
  vec3 col = max(center + (center - blurS) * 0.26, 0.0);

  // Smooth concentric 2-ring Gaussian bloom (zero discrete dot artifacts)
  vec3 bloom = bloomSample(vUv, 1.08) * 0.20;
  vec2 r1 = uTexel * 1.6;
  vec2 r2 = uTexel * 3.8;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.78539816;
    vec2 dir = vec2(cos(a), sin(a));
    bloom += bloomSample(vUv + dir * r1, 1.08) * 0.065;
    bloom += bloomSample(vUv + dir * r2, 1.15) * 0.035;
  }
  col += bloom * 0.32;

  // 12-sample radial volumetric god-rays (upper sky region only)
  if (uSunVis > 0.08) {
    float skyMask = smoothstep(0.38, 0.72, vUv.y);
    if (skyMask > 0.01) {
      vec2 delta = (uSunUv - vUv) * (0.38 / 12.0);
      vec2 tc = vUv;
      vec3 shafts = vec3(0.0);
      float decay = 1.0;
      for (int i = 0; i < 12; i++) {
        tc += delta;
        vec3 s = fetchLin(tc);
        float lum = dot(s, vec3(0.2126, 0.7152, 0.0722));
        shafts += s * smoothstep(1.75, 3.4, lum) * decay;
        decay *= 0.87;
      }
      col += shafts * (0.016 * uSunVis * skyMask) * vec3(1.15, 0.92, 0.65);
    }
  }

  // ACES filmic tone mapping, warm-highlight / cool-shadow cinema grade & vignette
  col = aces(col * 1.03);
  col = mix(col * vec3(0.97, 0.99, 1.03), col * vec3(1.03, 1.00, 0.96), smoothstep(0.15, 0.85, dot(col, vec3(0.3, 0.6, 0.1))));
  vec2 vc = vUv - 0.5;
  col *= 1.0 - dot(vc, vc) * 0.20;
  col = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  outColor = vec4(col, 1.0);
}`;

/** Deterministic 512x256 RGBA foliage atlas: left = clustered broadleaf oak canopy, right = feathery alpine conifer pine. */
function buildFoliageTexture(gl) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d');
  let seed = 918273645;
  const rnd = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // --- Left half (0..256): organic broadleaf canopy with woody twigs + hundreds of dappled leaves ---
  ctx.strokeStyle = 'rgba(54,38,24,0.95)';
  ctx.lineCap = 'round';
  const branches = [
    [128, 250, 128, 130, 8], [128, 175, 86, 124, 5], [128, 168, 170, 120, 5],
    [128, 140, 102, 82, 4], [128, 136, 158, 78, 4], [86, 124, 58, 96, 3], [170, 120, 198, 94, 3],
  ];
  for (const [x0, y0, x1, y1, lw] of branches) {
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
  const lobes = [
    [128, 102, 74, 56], [82, 122, 54, 44], [174, 120, 54, 44],
    [104, 72, 48, 40], [154, 74, 48, 38], [128, 146, 62, 34],
  ];
  for (let pass = 0; pass < 3; pass++) {
    const count = pass === 0 ? 220 : pass === 1 ? 260 : 180;
    for (let i = 0; i < count; i++) {
      const [cx, cy, rx, ry] = lobes[Math.floor(rnd() * lobes.length)];
      const a = rnd() * Math.PI * 2;
      const rr = Math.pow(rnd(), 0.62);
      const lx = cx + Math.cos(a) * rx * rr;
      const ly = cy + Math.sin(a) * ry * rr;
      if (lx < 10 || lx > 246 || ly < 8 || ly > 218) continue;
      const lift = 1 - Math.min(1, Math.max(0, (ly - 30) / 170));
      const r = Math.round((pass === 0 ? 24 : pass === 1 ? 42 : 76) + lift * 28 + rnd() * 14);
      const g = Math.round((pass === 0 ? 50 : pass === 1 ? 88 : 124) + lift * 36 + rnd() * 16);
      const b = Math.round((pass === 0 ? 18 : pass === 1 ? 26 : 36) + lift * 12 + rnd() * 8);
      ctx.fillStyle = `rgba(${r},${g},${b},${pass === 2 ? 0.92 : 0.96})`;
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(rnd() * Math.PI);
      const lw = 5 + rnd() * 7.5;
      const lh = 3.2 + rnd() * 4.5;
      ctx.beginPath();
      ctx.ellipse(0, 0, lw, lh, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // --- Right half (256..512): feathery alpine conifer pine with layered drooping boughs ---
  ctx.strokeStyle = 'rgba(50,34,22,0.96)';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(384, 252);
  ctx.lineTo(384, 34);
  ctx.stroke();

  const tiers = 13;
  for (let ti = 0; ti < tiers; ti++) {
    const f = ti / (tiers - 1); // 0 = top spire, 1 = broad bottom boughs
    const ty = 22 + f * 204;
    const span = 12 + Math.pow(f, 0.85) * 96;
    const sprays = Math.round(14 + f * 34);
    for (let j = 0; j < sprays; j++) {
      const side = (rnd() * 2 - 1);
      const bx = 384 + side * span * Math.pow(rnd(), 0.72);
      const droop = Math.abs(bx - 384) * 0.22;
      const by = ty + droop + (rnd() - 0.5) * 14;
      if (bx < 264 || bx > 504 || by < 8 || by > 246) continue;
      const outer = Math.min(1, Math.abs(bx - 384) / Math.max(span, 1));
      const topSun = 1 - f * 0.55;
      const r = Math.round(18 + (outer * 22 + topSun * 16) + rnd() * 10);
      const g = Math.round(44 + (outer * 42 + topSun * 28) + rnd() * 14);
      const b = Math.round(22 + (outer * 18 + topSun * 10) + rnd() * 8);
      ctx.fillStyle = `rgba(${r},${g},${b},0.95)`;
      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(side * (0.35 + rnd() * 0.45) + (rnd() - 0.5) * 0.4);
      const nl = 7 + rnd() * 9;
      const nw = 2.6 + rnd() * 3.0;
      ctx.beginPath();
      ctx.ellipse(0, 0, nl, nw, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // Anti-fringe RGB bleed into transparent pixels so WebGL mipmaps never produce dark black edges!
  const imgData = ctx.getImageData(0, 0, 512, 256);
  const px = imgData.data;
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3];
    if (a < 250) {
      // blend RGB smoothly toward natural foliage olive/spruce so mipmap filtering has zero black halo
      const k = a / 255;
      const isPine = ((i >> 2) & 511) >= 256;
      const bgR = isPine ? 28 : 42;
      const bgG = isPine ? 58 : 78;
      const bgB = isPine ? 26 : 26;
      px[i] = Math.round(px[i] * k + bgR * (1 - k));
      px[i + 1] = Math.round(px[i + 1] * k + bgG * (1 - k));
      px[i + 2] = Math.round(px[i + 2] * k + bgB * (1 - k));
    }
  }
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 512, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.generateMipmap(gl.TEXTURE_2D);
  return tex;
}

const SUN = v3.norm([0.62, 0.29, -0.73]);
const FOG = [0.75, 0.81, 0.89];
const FOV = 60;

const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');

const glCanvas = document.getElementById('view');
const hudCanvas = document.getElementById('hud');
const status = document.getElementById('status');
const gl = glCanvas.getContext('webgl2', { antialias: true, preserveDrawingBuffer: !!SHOT });
const hud = hudCanvas.getContext('2d');
if (!gl) throw new Error('WebGL2 is required');

const shadowProg = createProgram(gl, SHADOW_VS, SHADOW_FS);
const lit = createProgram(gl, LIT_VS, LIT_FS);
const skyProg = createProgram(gl, SKY_VS, SKY_FS);
const postProg = createProgram(gl, POST_VS, POST_FS);
const skyVao = gl.createVertexArray();
const foliageTex = buildFoliageTexture(gl);

// 2048x2048 directional shadow depth map
const SHADOW_SIZE = 2048;
const shadowTex = gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D, shadowTex);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SHADOW_SIZE, SHADOW_SIZE, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
const shadowFB = gl.createFramebuffer();
gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFB);
gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
gl.drawBuffers([gl.NONE]);
gl.readBuffer(gl.NONE);
gl.bindFramebuffer(gl.FRAMEBUFFER, null);

// 512x512 planar reflection FBO (mirrors mountains, islands, lighthouse, trees & volumetric clouds on water!)
const REFL_SIZE = 512;
const reflTex = gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D, reflTex);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, REFL_SIZE, REFL_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
const reflRB = gl.createRenderbuffer();
gl.bindRenderbuffer(gl.RENDERBUFFER, reflRB);
gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, REFL_SIZE, REFL_SIZE);
const reflFB = gl.createFramebuffer();
gl.bindFramebuffer(gl.FRAMEBUFFER, reflFB);
gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, reflTex, 0);
gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, reflRB);
gl.bindFramebuffer(gl.FRAMEBUFFER, null);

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
  foliage: new UvMesh(gl, props.foliage),
  glow: new Mesh(gl, props.glow),
  ring: new Mesh(gl, buildRing()),
  plane: new Mesh(gl, buildPlaneMesh()),
  prop: new Mesh(gl, buildPropMesh()),
  propDisc: new Mesh(gl, buildPropDiscMesh()),
  contrail: new Mesh(gl, buildContrailMesh()),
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

const FLIP_Y = mat4.identity();
FLIP_Y[5] = -1;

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
  const proj = mat4.perspective((FOV * Math.PI) / 180, w / h, 0.8, 45000);
  const view = mat4.lookAt(cam.eye, cam.target, cam.up);
  const vp = mat4.mul(proj, view);
  const I = mat4.identity();
  const pm = mat4.fromBasis(plane.right, plane.up, plane.fwd, plane.pos);
  const propModel = mat4.mul(pm, mat4.mul(mat4.translate(0, 0.02, 4.86), mat4.rotZ(plane.prop)));

  // Default attribute 3 (aUv) for non-UV meshes
  gl.vertexAttrib2f(3, 0, 0);

  // Bind foliage texture once on unit 3
  gl.activeTexture(gl.TEXTURE3);
  gl.bindTexture(gl.TEXTURE_2D, foliageTex);

  // ---- Pass 0: 2048x2048 alpha-tested directional shadow map ----
  const shadowExtent = plane.grounded ? 360 : 880;
  const snap = (shadowExtent * 2) / SHADOW_SIZE;
  const focus = [
    Math.round(plane.pos[0] / snap) * snap,
    Math.round(Math.min(plane.pos[1], 180) / snap) * snap,
    Math.round(plane.pos[2] / snap) * snap,
  ];
  const lightEye = v3.add(focus, v3.scale(SUN, 1400));
  const lightVP = mat4.mul(
    mat4.ortho(-shadowExtent, shadowExtent, -shadowExtent, shadowExtent, 50, 3400),
    mat4.lookAt(lightEye, focus, [0, 1, 0]),
  );
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFB);
  gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
  gl.enable(gl.DEPTH_TEST);
  gl.depthMask(true);
  gl.disable(gl.BLEND);
  gl.disable(gl.CULL_FACE);
  gl.enable(gl.POLYGON_OFFSET_FILL);
  gl.polygonOffset(2.5, 4.0);
  gl.clear(gl.DEPTH_BUFFER_BIT);
  gl.useProgram(shadowProg.program);
  gl.uniformMatrix4fv(shadowProg.uniforms.uLightVP, false, lightVP);
  gl.uniform1i(shadowProg.uniforms.uFoliageTex, 3);
  const drawShadow = (mesh, model, alphaTest = 0) => {
    gl.uniformMatrix4fv(shadowProg.uniforms.uModel, false, model);
    gl.uniform1f(shadowProg.uniforms.uAlphaTest, alphaTest);
    mesh.draw(gl);
  };
  drawShadow(meshes.terrain, I, 0);
  drawShadow(meshes.props, I, 0);
  drawShadow(meshes.foliage, I, 1);
  if (game.view !== 'cockpit' || game.screen === 'title') {
    drawShadow(meshes.plane, pm, 0);
    drawShadow(meshes.prop, propModel, 0);
  }
  gl.disable(gl.POLYGON_OFFSET_FILL);

  // Shared helper to draw scene meshes into either the planar reflection FBO or main HDR FBO
  const U = lit.uniforms;
  const drawLit = (mesh, model, { tint = [1, 1, 1], spec = 0, emit = 0, mat = 4, alpha = 1 } = {}) => {
    gl.uniformMatrix4fv(U.uModel, false, model);
    gl.uniform3fv(U.uTint, tint);
    gl.uniform1f(U.uSpec, spec);
    gl.uniform1f(U.uEmit, emit);
    gl.uniform1f(U.uMat, mat);
    gl.uniform1f(U.uAlpha, alpha);
    mesh.draw(gl);
  };

  // ---- Pass 0.5: 512x512 Planar Reflection Pass (mirrors world & volumetric clouds across y=0) ----
  const reflVP = mat4.mul(vp, FLIP_Y);
  const reflEye = [cam.eye[0], -cam.eye[1], cam.eye[2]];
  gl.bindFramebuffer(gl.FRAMEBUFFER, reflFB);
  gl.viewport(0, 0, REFL_SIZE, REFL_SIZE);
  gl.clearColor(...FOG, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.disable(gl.DEPTH_TEST);
  gl.useProgram(skyProg.program);
  gl.uniformMatrix4fv(skyProg.uniforms.uInvVP, false, mat4.invert(reflVP));
  gl.uniform3fv(skyProg.uniforms.uEye, reflEye);
  gl.uniform3fv(skyProg.uniforms.uSun, SUN);
  gl.uniform3fv(skyProg.uniforms.uFog, FOG);
  gl.uniform1f(skyProg.uniforms.uTime, game.clock);
  gl.uniform1f(skyProg.uniforms.uHdrScale, 0.5);
  gl.bindVertexArray(skyVao);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.enable(gl.DEPTH_TEST);

  gl.useProgram(lit.program);
  gl.uniformMatrix4fv(U.uVP, false, reflVP);
  gl.uniformMatrix4fv(U.uLightVP, false, lightVP);
  gl.uniform3fv(U.uSun, SUN);
  gl.uniform3fv(U.uEye, reflEye);
  gl.uniform3fv(U.uFog, FOG);
  gl.uniform1f(U.uFogDen, 0.000145);
  gl.uniform1f(U.uTime, game.clock);
  gl.uniform1f(U.uHdrScale, 0.5);
  gl.uniform1f(U.uClipY, 1.0);
  gl.uniform2f(U.uRes, REFL_SIZE, REFL_SIZE);
  gl.uniform3fv(U.uPlanePos, plane.pos);
  gl.uniform1f(U.uPlaneGrounded, 0.0);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, shadowTex);
  gl.uniform1i(U.uShadowMap, 1);
  gl.uniform1i(U.uFoliageTex, 3);
  drawLit(meshes.terrain, I, { mat: 0 });
  drawLit(meshes.props, I, { spec: 0.12, mat: 4 });
  drawLit(meshes.foliage, I, { mat: 6 });
  drawLit(meshes.glow, I, { emit: 1.45, mat: 5 });
  rings.forEach((r, i) => {
    if (i < game.nextRing || game.screen === 'title') return;
    const right = v3.cross([0, 1, 0], r.normal);
    const pulse = i === game.nextRing ? 1 + Math.sin(game.clock * 5) * 0.035 : 1;
    const tint = i === game.nextRing ? [1.0, 0.56, 0.14] : [1.0, 0.85, 0.30];
    drawLit(meshes.ring, mat4.fromBasis(right, [0, 1, 0], r.normal, r.pos, pulse), { tint, emit: i === game.nextRing ? 0.78 : 0.30, spec: 0.85, mat: 5 });
  });
  if (game.view !== 'cockpit' || game.screen === 'title') {
    drawLit(meshes.plane, pm, { spec: 0.82, mat: 2 });
  }

  // ---- Pass 1: Linear HDR Main Scene ----
  const rt = ensureHdrTarget(glCanvas.width, glCanvas.height);
  gl.bindFramebuffer(gl.FRAMEBUFFER, rt.fb);
  gl.viewport(0, 0, rt.w, rt.h);
  gl.clearColor(...FOG, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.disable(gl.CULL_FACE);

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

  gl.useProgram(lit.program);
  gl.uniformMatrix4fv(U.uVP, false, vp);
  gl.uniformMatrix4fv(U.uLightVP, false, lightVP);
  gl.uniform3fv(U.uSun, SUN);
  gl.uniform3fv(U.uEye, cam.eye);
  gl.uniform3fv(U.uFog, FOG);
  gl.uniform1f(U.uFogDen, 0.000145);
  gl.uniform1f(U.uTime, game.clock);
  gl.uniform1f(U.uHdrScale, rt.hdrScale);
  gl.uniform1f(U.uClipY, 0.0);
  gl.uniform2f(U.uRes, rt.w, rt.h);
  gl.uniform3fv(U.uPlanePos, plane.pos);
  gl.uniform1f(U.uPlaneGrounded, plane.grounded ? 1.0 : 0.0);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, shadowTex);
  gl.uniform1i(U.uShadowMap, 1);
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D, reflTex);
  gl.uniform1i(U.uReflMap, 2);
  gl.uniform1i(U.uFoliageTex, 3);

  drawLit(meshes.terrain, I, { mat: 0 });
  drawLit(meshes.water, I, { spec: 1.5, mat: 1 });
  drawLit(meshes.props, I, { spec: 0.14, mat: 4 });
  drawLit(meshes.foliage, I, { mat: 6 });
  drawLit(meshes.glow, I, { emit: 1.45, mat: 5 });
  rings.forEach((r, i) => {
    if (i < game.nextRing || game.screen === 'title') return;
    const right = v3.cross([0, 1, 0], r.normal);
    const pulse = i === game.nextRing ? 1 + Math.sin(game.clock * 5) * 0.035 : 1;
    const tint = i === game.nextRing ? [1.0, 0.56, 0.14] : [1.0, 0.85, 0.30];
    drawLit(meshes.ring, mat4.fromBasis(right, [0, 1, 0], r.normal, r.pos, pulse), { tint, emit: i === game.nextRing ? 0.78 : 0.30, spec: 0.85, mat: 5 });
  });
  if (game.view !== 'cockpit' || game.screen === 'title') {
    drawLit(meshes.plane, pm, { spec: 0.82, mat: 2 });
    drawLit(meshes.prop, propModel, { spec: 0.94, mat: 2 });
    drawLit(meshes.nav, pm, { emit: 1.6, mat: 5 });
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    if (plane.speed > 5 || plane.throttle > 0.1) {
      drawLit(meshes.propDisc, mat4.mul(pm, mat4.translate(0, 0.02, 4.84)), { mat: 7, alpha: Math.min(0.42, 0.16 + plane.throttle * 0.28) });
    }
    if (!plane.grounded && plane.speed > 44) {
      const trailAlpha = Math.min(0.22, ((plane.speed - 44) / 30) * 0.20);
      drawLit(meshes.contrail, pm, { mat: 7, alpha: trailAlpha });
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  // ---- Pass 2: HDR Bloom + Radial Volumetric God-Rays + Unsharp Mask + ACES + Cinema Grade ----
  const sunWorld = v3.add(cam.eye, v3.scale(SUN, 10000));
  const [sx, sy, sAhead] = project(vp, sunWorld, 1, 1);
  const camDir = v3.norm(v3.sub(cam.target, cam.eye));
  const sunVis = sAhead ? Math.max(0, v3.dot(camDir, SUN)) : 0;

  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, glCanvas.width, glCanvas.height);
  gl.disable(gl.DEPTH_TEST);
  gl.useProgram(postProg.program);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, rt.tex);
  gl.uniform1i(postProg.uniforms.uScene, 0);
  gl.uniform2f(postProg.uniforms.uTexel, 1 / rt.w, 1 / rt.h);
  gl.uniform1f(postProg.uniforms.uInvHdrScale, 1 / rt.hdrScale);
  gl.uniform2f(postProg.uniforms.uSunUv, sx, 1 - sy);
  gl.uniform1f(postProg.uniforms.uSunVis, sunVis);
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
    plane.reset([1.6, RUNWAY.h + 1.72, -120], [0, 0, -1], 0);
    plane.grounded = true;
    plane.throttle = 0;
    plane.touchdownVs = -0.9;
    plane.flaps = true;
    finish(true);
    game.cam = { eye: [-17.5, RUNWAY.h + 7.4, -101], target: [2.2, RUNWAY.h + 6.3, -124], up: [0, 1, 0] };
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
