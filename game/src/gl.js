// WebGL2 helpers: shader programs, column-major 4x4 matrices, a flat-shaded mesh builder and GPU meshes.

export function createProgram(gl, vsSource, fsSource) {
  const compile = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl.VERTEX_SHADER, vsSource));
  gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fsSource));
  gl.bindAttribLocation(p, 0, 'aPos');
  gl.bindAttribLocation(p, 1, 'aNrm');
  gl.bindAttribLocation(p, 2, 'aCol');
  gl.bindAttribLocation(p, 3, 'aUv');
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const uniforms = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(p, i);
    uniforms[info.name] = gl.getUniformLocation(p, info.name);
  }
  return { program: p, uniforms };
}

// ---- vectors ----
export const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm: (a) => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
  lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
};

// ---- matrices (column-major) ----
export const mat4 = {
  identity() {
    const m = new Float32Array(16);
    m[0] = m[5] = m[10] = m[15] = 1;
    return m;
  },
  perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2);
    const m = new Float32Array(16);
    m[0] = f / aspect;
    m[5] = f;
    m[10] = (far + near) / (near - far);
    m[11] = -1;
    m[14] = (2 * far * near) / (near - far);
    return m;
  },
  ortho(l, r, b, t, n, f) {
    const m = new Float32Array(16);
    m[0] = 2 / (r - l);
    m[5] = 2 / (t - b);
    m[10] = -2 / (f - n);
    m[12] = -(r + l) / (r - l);
    m[13] = -(t + b) / (t - b);
    m[14] = -(f + n) / (f - n);
    m[15] = 1;
    return m;
  },
  lookAt(eye, target, up) {
    const z = v3.norm(v3.sub(eye, target));
    const x = v3.norm(v3.cross(up, z));
    const y = v3.cross(z, x);
    const m = new Float32Array(16);
    m[0] = x[0]; m[4] = x[1]; m[8] = x[2];
    m[1] = y[0]; m[5] = y[1]; m[9] = y[2];
    m[2] = z[0]; m[6] = z[1]; m[10] = z[2];
    m[12] = -v3.dot(x, eye);
    m[13] = -v3.dot(y, eye);
    m[14] = -v3.dot(z, eye);
    m[15] = 1;
    return m;
  },
  mul(a, b) {
    const o = new Float32Array(16);
    for (let c = 0; c < 4; c++)
      for (let r = 0; r < 4; r++) {
        let s = 0;
        for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
        o[c * 4 + r] = s;
      }
    return o;
  },
  /** Model matrix whose columns are the right, up and forward axes, placed at pos. */
  fromBasis(right, up, fwd, pos, s = 1) {
    const m = new Float32Array(16);
    m.set([right[0] * s, right[1] * s, right[2] * s, 0, up[0] * s, up[1] * s, up[2] * s, 0, fwd[0] * s, fwd[1] * s, fwd[2] * s, 0, pos[0], pos[1], pos[2], 1]);
    return m;
  },
  rotZ(a) {
    const m = mat4.identity();
    const c = Math.cos(a), s = Math.sin(a);
    m[0] = c; m[1] = s; m[4] = -s; m[5] = c;
    return m;
  },
  translate(x, y, z) {
    const m = mat4.identity();
    m[12] = x; m[13] = y; m[14] = z;
    return m;
  },
  invert(m) {
    const inv = new Float32Array(16);
    inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
    inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
    inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
    inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
    inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
    inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
    inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
    inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
    inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
    inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
    inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
    inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
    inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
    inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
    inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
    inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];
    let det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
    det = det ? 1 / det : 0;
    for (let i = 0; i < 16; i++) inv[i] *= det;
    return inv;
  },
};

/** Accumulates flat-shaded triangles as interleaved position, normal and colour (9 floats a vertex). */
export class MeshBuilder {
  constructor() {
    this.data = [];
  }
  /** One triangle; when `center` is given the normal is turned to face away from it. */
  tri(a, b, c, col, center = null) {
    let n = v3.norm(v3.cross(v3.sub(b, a), v3.sub(c, a)));
    if (center) {
      const mid = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3];
      if (v3.dot(n, v3.sub(mid, center)) < 0) n = v3.scale(n, -1);
    } else if (n[1] < 0) n = v3.scale(n, -1);
    for (const p of [a, b, c]) this.data.push(p[0], p[1], p[2], n[0], n[1], n[2], col[0], col[1], col[2]);
  }
  quad(a, b, c, d, col, center = null) {
    this.tri(a, b, c, col, center);
    this.tri(a, c, d, col, center);
  }
  box(cx, cy, cz, sx, sy, sz, col) {
    const x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy - sy / 2, y1 = cy + sy / 2, z0 = cz - sz / 2, z1 = cz + sz / 2;
    const c = [cx, cy, cz];
    const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    const faces = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [3, 2, 6, 7], [0, 3, 7, 4], [1, 2, 6, 5]];
    for (const f of faces) this.quad(p[f[0]], p[f[1]], p[f[2]], p[f[3]], col, c);
  }
  /** A tapered box: bottom face sx by sz, top face scaled by `top`, for fuselages and roofs. */
  taper(cx, cy, cz, sx, sy, sz, top, col, topZ = 1) {
    const x0 = sx / 2, z0 = sz / 2, x1 = (sx * top) / 2, z1 = (sz * topZ) / 2, y0 = cy - sy / 2, y1 = cy + sy / 2;
    const c = [cx, cy, cz];
    const p = [[cx - x0, y0, cz - z0], [cx + x0, y0, cz - z0], [cx + x1, y1, cz - z1], [cx - x1, y1, cz - z1], [cx - x0, y0, cz + z0], [cx + x0, y0, cz + z0], [cx + x1, y1, cz + z1], [cx - x1, y1, cz + z1]];
    const faces = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [3, 2, 6, 7], [0, 3, 7, 4], [1, 2, 6, 5]];
    for (const f of faces) this.quad(p[f[0]], p[f[1]], p[f[2]], p[f[3]], col, c);
  }
  cone(cx, cy, cz, r, h, col, sides = 6, rot = 0) {
    const top = [cx, cy + h, cz];
    const c = [cx, cy + h * 0.3, cz];
    for (let i = 0; i < sides; i++) {
      const a0 = rot + (i / sides) * Math.PI * 2, a1 = rot + ((i + 1) / sides) * Math.PI * 2;
      const p0 = [cx + Math.cos(a0) * r, cy, cz + Math.sin(a0) * r];
      const p1 = [cx + Math.cos(a1) * r, cy, cz + Math.sin(a1) * r];
      this.tri(p0, p1, top, col, c);
    }
  }
  /** A low-poly ellipsoid (an octahedron split once), for clouds and bushes. */
  blob(cx, cy, cz, sx, sy, sz, col) {
    const c = [cx, cy, cz];
    const P = (x, y, z) => {
      const l = Math.hypot(x, y, z);
      return [cx + (x / l) * sx, cy + (y / l) * sy, cz + (z / l) * sz];
    };
    const ax = [[1, 0, 0], [-1, 0, 0]], ay = [[0, 1, 0], [0, -1, 0]], az = [[0, 0, 1], [0, 0, -1]];
    for (const a of ax) for (const b of ay) for (const d of az) {
      const m1 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      const m2 = [(b[0] + d[0]) / 2, (b[1] + d[1]) / 2, (b[2] + d[2]) / 2];
      const m3 = [(a[0] + d[0]) / 2, (a[1] + d[1]) / 2, (a[2] + d[2]) / 2];
      const A = P(...a), B = P(...b), D = P(...d), M1 = P(...m1), M2 = P(...m2), M3 = P(...m3);
      this.tri(A, M1, M3, col, c);
      this.tri(M1, B, M2, col, c);
      this.tri(M3, M2, D, col, c);
      this.tri(M1, M2, M3, col, c);
    }
  }
  /** A torus in the XY plane (its axis along Z), for the target rings. */
  torus(R, r, seg, sides, col) {
    const pt = (i, j) => {
      const u = (i / seg) * Math.PI * 2, w = (j / sides) * Math.PI * 2;
      return [(R + r * Math.cos(w)) * Math.cos(u), (R + r * Math.cos(w)) * Math.sin(u), r * Math.sin(w)];
    };
    for (let i = 0; i < seg; i++)
      for (let j = 0; j < sides; j++) {
        const u = ((i + 0.5) / seg) * Math.PI * 2;
        const c = [R * Math.cos(u), R * Math.sin(u), 0];
        this.quad(pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1), col, c);
      }
  }
  /** A smooth-shaded or flat-shaded tapered cylinder/frustum along axis ('z' or 'y'). */
  cyl(cx, cy, cz, r0, r1, len, sides, col, axis = 'z', cap = true, smooth = true) {
    const h = len / 2;
    const ring = (t, r) => {
      const pts = [];
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        if (axis === 'y') pts.push([cx + ca * r, cy + t, cz + sa * r]);
        else pts.push([cx + ca * r, cy + sa * r, cz + t]);
      }
      return pts;
    };
    const nrm = (a) => {
      const ca = Math.cos(a), sa = Math.sin(a);
      const slope = (r0 - r1) / (len || 1);
      if (axis === 'y') return v3.norm([ca, slope, sa]);
      return v3.norm([ca, sa, slope]);
    };
    const p0 = ring(-h, r0), p1 = ring(h, r1);
    const pushV = (p, n) => this.data.push(p[0], p[1], p[2], n[0], n[1], n[2], col[0], col[1], col[2]);
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      if (smooth) {
        const n0 = nrm((i / sides) * Math.PI * 2), n1 = nrm((j / sides) * Math.PI * 2);
        pushV(p0[i], n0); pushV(p0[j], n1); pushV(p1[j], n1);
        pushV(p0[i], n0); pushV(p1[j], n1); pushV(p1[i], n0);
      } else {
        this.quad(p0[i], p0[j], p1[j], p1[i], col, [cx, cy, cz]);
      }
    }
    if (cap) {
      const c0 = axis === 'y' ? [cx, cy - h, cz] : [cx, cy, cz - h];
      const c1 = axis === 'y' ? [cx, cy + h, cz] : [cx, cy, cz + h];
      const n0 = axis === 'y' ? [0, -1, 0] : [0, 0, -1];
      const n1 = axis === 'y' ? [0, 1, 0] : [0, 0, 1];
      if (r0 > 0.001) {
        for (let i = 0; i < sides; i++) {
          const j = (i + 1) % sides;
          pushV(c0, n0); pushV(p0[j], n0); pushV(p0[i], n0);
        }
      }
      if (r1 > 0.001) {
        for (let i = 0; i < sides; i++) {
          const j = (i + 1) % sides;
          pushV(c1, n1); pushV(p1[i], n1); pushV(p1[j], n1);
        }
      }
    }
  }
  /** A smooth triangle pushing vertex normals directly. */
  triN(a, b, c, na, nb, nc, col) {
    this.data.push(
      a[0], a[1], a[2], na[0], na[1], na[2], col[0], col[1], col[2],
      b[0], b[1], b[2], nb[0], nb[1], nb[2], col[0], col[1], col[2],
      c[0], c[1], c[2], nc[0], nc[1], nc[2], col[0], col[1], col[2],
    );
  }
  /** A smooth triangle with per-vertex colors for seamless gradients. */
  triNC(a, b, c, na, nb, nc, ca, cb, cc) {
    this.data.push(
      a[0], a[1], a[2], na[0], na[1], na[2], ca[0], ca[1], ca[2],
      b[0], b[1], b[2], nb[0], nb[1], nb[2], cb[0], cb[1], cb[2],
      c[0], c[1], c[2], nc[0], nc[1], nc[2], cc[0], cc[1], cc[2],
    );
  }
}

/** A static GPU mesh drawn as plain triangles (9 floats/vertex). */
export class Mesh {
  constructor(gl, data) {
    this.count = data.length / 9;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data instanceof Float32Array ? data : new Float32Array(data), gl.STATIC_DRAW);
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 36, i * 12);
    }
    gl.bindVertexArray(null);
  }
  draw(gl) {
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, this.count);
  }
}

/** A static GPU mesh with UVs for alpha-tested foliage cards (11 floats/vertex: pos, nrm, col, uv). */
export class UvMesh {
  constructor(gl, data) {
    this.count = data.length / 11;
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data instanceof Float32Array ? data : new Float32Array(data), gl.STATIC_DRAW);
    for (let i = 0; i < 3; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 44, i * 12);
    }
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.FLOAT, false, 44, 36);
    gl.bindVertexArray(null);
  }
  draw(gl) {
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, this.count);
  }
}
