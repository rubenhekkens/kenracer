// Trees (foliage-card crowns on real trunks + limbs) and camera-following 3D grass.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeVegetationTextures } from './textures.js';

export const KIND = { BROADLEAF: 0, STREET: 1, CONIFER: 2, SHRUB: 3, FOREST: 4 };
const uTime = { value: 0 };

function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// A crown is a cloud of leaf-spray cards inside a unit sphere (the instance matrix stretches it into
// the measured crown ellipsoid). Normals point outwards from the crown centre so the whole crown
// shades like one soft volume; every card is emitted with both windings so both faces light the same.
function crownGeometry(n, shape, seed) {
  const r = rng(seed), pos = [], nor = [], uv = [], col = [], idx = [];
  const p = new THREE.Vector3(), d = new THREE.Vector3(), nrm = new THREE.Vector3(), t = new THREE.Vector3(), b = new THREE.Vector3(), q = new THREE.Vector3(), sn = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    let size;
    if (shape === 'cone') {
      const y = -1 + 2 * Math.pow(r(), 0.75), R = (1 - y) * 0.5 * (0.55 + 0.45 * r()) + 0.04, a = r() * 6.283;
      p.set(Math.cos(a) * R, y, Math.sin(a) * R); d.set(Math.cos(a), 0, Math.sin(a));
      nrm.set(d.x * 0.45 + (r() - 0.5) * 0.5, 0.85, d.z * 0.45 + (r() - 0.5) * 0.5).normalize();
      size = 0.2 + 0.3 * (1 - y) * 0.5 + r() * 0.08; sn.copy(d).multiplyScalar(0.8).add(q.set(0, 0.6, 0)).normalize();
    } else {
      const lo = shape === 'shrub' ? -1 : -0.62, y = lo + (1 - lo) * r(), a = r() * 6.283, ring = Math.sqrt(1 - y * y);
      d.set(Math.cos(a) * ring, y, Math.sin(a) * ring);
      const rad = shape === 'airy' ? 0.35 + 0.65 * Math.sqrt(r()) : 0.55 + 0.45 * Math.sqrt(r());
      p.copy(d).multiplyScalar(rad);
      nrm.set(d.x + (r() - 0.5) * 1.3, d.y + (r() - 0.5) * 1.3, d.z + (r() - 0.5) * 1.3).normalize();
      size = (shape === 'airy' ? 0.3 : 0.36) + r() * 0.24; sn.copy(p).add(q.set(0, 0.4, 0)).normalize();
    }
    t.crossVectors(nrm, Math.abs(nrm.y) > 0.9 ? q.set(1, 0, 0) : q.set(0, 1, 0)).normalize(); b.crossVectors(nrm, t);
    const rot = r() * 6.283, c = Math.cos(rot), s = Math.sin(rot);
    const tx = t.clone().multiplyScalar(c).addScaledVector(b, s), bx = b.clone().multiplyScalar(c).addScaledVector(t, -s);
    const depth = THREE.MathUtils.smoothstep(p.length(), 0.25, 1.0), ao = (0.42 + 0.58 * depth) * (0.72 + 0.28 * (p.y * 0.5 + 0.5)) * (0.9 + r() * 0.2);
    for (let side = 0; side < 2; side++) {
      const base = pos.length / 3;
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        q.copy(p).addScaledVector(tx, u * size).addScaledVector(bx, v * size);
        pos.push(q.x, q.y, q.z); nor.push(sn.x, sn.y, sn.z); uv.push(u * 0.5 + 0.5, v * 0.5 + 0.5); col.push(ao, ao, ao);
      }
      if (side === 0) idx.push(base, base + 1, base + 2, base, base + 2, base + 3); else idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  return g;
}

// Main limbs inside the crown (unit crown space, origin = crown centre).
function limbGeometry(seed) {
  const r = rng(seed), parts = [], up = new THREE.Vector3(0, 1, 0), from = new THREE.Vector3(), to = new THREE.Vector3(), dir = new THREE.Vector3();
  const limb = (a, b, r0, r1) => {
    dir.subVectors(b, a); const len = dir.length(), g = new THREE.CylinderGeometry(r1, r0, len, 5, 1, true);
    g.translate(0, len / 2, 0); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir.normalize())); g.translate(a.x, a.y, a.z); parts.push(g);
  };
  limb(from.set(0, -1.05, 0), to.set(0.03, 0.25, 0.02), 0.04, 0.012); // leader
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * 6.283 + r() * 0.6, y0 = -1 + r() * 0.5, reach = 0.5 + r() * 0.28;
    from.set(0, y0, 0); to.set(Math.cos(a) * reach, y0 + 0.45 + r() * 0.5, Math.sin(a) * reach); limb(from, to, 0.022, 0.006);
    const mid = from.clone().lerp(to, 0.55), a2 = a + (r() - 0.5) * 1.6; to.set(mid.x + Math.cos(a2) * 0.3, mid.y + 0.25 + r() * 0.2, mid.z + Math.sin(a2) * 0.3); limb(mid, to, 0.011, 0.004);
  }
  return mergeGeometries(parts);
}

function sway(mat, amount) {
  mat.onBeforeCompile = sh => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          float ph = instanceMatrix[3][0] * 0.21 + instanceMatrix[3][2] * 0.17;
          transformed.x += sin(uTime * 1.3 + ph + position.y * 3.0) * ${amount.toFixed(3)} + sin(uTime * 3.7 + position.z * 9.0 + ph) * ${(amount * 0.4).toFixed(4)};
          transformed.z += cos(uTime * 1.1 + ph * 1.3 + position.x * 3.0) * ${(amount * 0.8).toFixed(4)};
        #endif`);
  };
  mat.customProgramCacheKey = () => `sway-${amount}`;
  return mat;
}

export function buildTrees(scene, T, stride) {
  const tex = makeVegetationTextures();
  const leafMat = sway(new THREE.MeshLambertMaterial({ map: tex.leafCard, alphaTest: 0.42, vertexColors: true }), 0.02);
  const needleMat = sway(new THREE.MeshLambertMaterial({ map: tex.needleCard, alphaTest: 0.3, vertexColors: true }), 0.01);
  const barkMat = new THREE.MeshLambertMaterial({ map: tex.bark });
  tex.bark.repeat.set(2, 3);
  const trunkGeo = new THREE.CylinderGeometry(0.62, 1, 1, 8, 1, true); trunkGeo.translate(0, 0.5, 0);
  // flare at the root
  { const p = trunkGeo.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) < 0.01) p.setXYZ(i, p.getX(i) * 1.45, 0, p.getZ(i) * 1.45); }
  const limbs = limbGeometry(11);
  const geos = {
    [KIND.BROADLEAF]: { crown: crownGeometry(110, 'round', 1), mat: leafMat, limbs: true },
    [KIND.STREET]: { crown: crownGeometry(95, 'airy', 2), mat: leafMat, limbs: true },
    [KIND.FOREST]: { crown: crownGeometry(48, 'round', 3), mat: leafMat, limbs: true },
    [KIND.CONIFER]: { crown: crownGeometry(64, 'cone', 4), mat: needleMat, limbs: false },
    [KIND.SHRUB]: { crown: crownGeometry(26, 'shrub', 5), mat: leafMat, limbs: false },
  };
  const CELL = 200, groups = new Map();
  for (let k = 0; k < T.length; k += stride) {
    const key = `${Math.floor(T[k] / CELL)}_${Math.floor(T[k + 1] / CELL)}_${T[k + 4]}`;
    (groups.get(key) ?? groups.set(key, []).get(key)).push(k);
  }
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3(), C = new THREE.Color(), E = new THREE.Euler();
  const rnd = k => { const n = Math.sin(k * 91.17 + 3.1) * 43758.5453; return n - Math.floor(n); };
  for (const [key, list] of groups) {
    const kind = +key.split('_')[2], def = geos[kind], woody = kind !== KIND.SHRUB;
    const crowns = new THREE.InstancedMesh(def.crown, def.mat, list.length);
    const trunks = woody ? new THREE.InstancedMesh(trunkGeo, barkMat, list.length) : null;
    const limbsM = def.limbs ? new THREE.InstancedMesh(limbs, barkMat, list.length) : null;
    list.forEach((k, n) => {
      const x = T[k], z = T[k + 1], h = T[k + 2], r = T[k + 3], a = rnd(k), b = rnd(k + 1), c = rnd(k + 2);
      let crownH, rr = r, cy, tr;
      if (kind === KIND.SHRUB) { crownH = h * 0.55; cy = h * 0.5; tr = 0; rr = r * (0.9 + a * 0.3); C.setHSL(0.24 + a * 0.08, 0.42 + b * 0.15, 0.27 + c * 0.1); }
      else if (kind === KIND.CONIFER) { crownH = h * 0.44; cy = h - crownH; rr = r * 0.85; tr = 0.05 + h * 0.009; C.setHSL(0.31 + a * 0.05, 0.36, 0.2 + b * 0.07); }
      else if (kind === KIND.FOREST) { crownH = h * 0.24; cy = h - crownH; rr = r * 1.15; tr = 0.05 + h * 0.008; C.setHSL(0.25 + a * 0.07, 0.46 + b * 0.14, 0.27 + c * 0.1); }
      else if (kind === KIND.STREET) { crownH = h * 0.33; cy = h - crownH; tr = 0.1 + h * 0.013; C.setHSL(0.22 + a * 0.05, 0.5 + b * 0.12, 0.36 + c * 0.1); }
      else { crownH = h * 0.36; cy = h - crownH; tr = 0.08 + h * 0.012; C.setHSL(0.25 + a * 0.06, 0.46 + b * 0.14, 0.28 + c * 0.1); }
      E.set((b - 0.5) * 0.12, a * 6.283, (c - 0.5) * 0.12); Q.setFromEuler(E);
      P.set(x, cy, z); S.set(rr * (0.92 + b * 0.16), crownH, rr * (0.92 + c * 0.16));
      crowns.setMatrixAt(n, M.compose(P, Q, S)); crowns.setColorAt(n, C);
      if (limbsM) { limbsM.setMatrixAt(n, M); limbsM.setColorAt(n, kind === KIND.STREET ? C.setRGB(0.8, 0.79, 0.7) : C.setRGB(0.3, 0.26, 0.22)); }
      if (trunks) {
        E.set(0, a * 6.283, 0); Q.setFromEuler(E); P.set(x, 0, z); S.set(tr, Math.max(0.5, cy - crownH * (kind === KIND.CONIFER ? 0.85 : 0.98)), tr);
        trunks.setMatrixAt(n, M.compose(P, Q, S));
        trunks.setColorAt(n, kind === KIND.STREET ? C.setRGB(0.86 + a * 0.1, 0.85 + a * 0.1, 0.76) : kind === KIND.CONIFER ? C.setRGB(0.36, 0.27, 0.2) : C.setRGB(0.3 + a * 0.1, 0.27 + a * 0.08, 0.22));
      }
    });
    for (const im of [crowns, trunks, limbsM]) { if (!im) continue; im.castShadow = true; im.receiveShadow = true; im.computeBoundingSphere(); im.computeBoundingBox(); scene.add(im); }
  }
  return tex;
}

// Grass that follows the camera: a fixed pool of tufts wraps around in world space (each tuft keeps
// its world position), and the vertex shader looks up the land-cover map to decide how tall it is
// (tall on verges, short in pasture, none on roads / fields / yards) and the aerial photo for its tint.
export function buildGrass(scene, tex, coverTex, farTex, W, reliefTex) {
  const SPAN = 90, N = 210, sp = SPAN / N, r = rng(99);
  const pos = new Float32Array(N * N * 16 * 3), uv = new Float32Array(N * N * 16 * 2), base = new Float32Array(N * N * 16 * 3), nor = new Float32Array(N * N * 16 * 3), idx = new Uint32Array(N * N * 24);
  let v = 0, ii = 0;
  for (let gx = 0; gx < N; gx++) for (let gz = 0; gz < N; gz++) {
    const bx = (gx + r()) * sp, bz = (gz + r()) * sp, seed = r(), a0 = r() * Math.PI, w = 0.26 + r() * 0.16;
    for (let qd = 0; qd < 2; qd++) {
      const a = a0 + qd * Math.PI / 2 + (r() - 0.5) * 0.5, cx = Math.cos(a) * w, cz = Math.sin(a) * w;
      for (let side = 0; side < 2; side++) {
        const b0 = v;
        for (const [u, y] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
          pos.set([(u * 2 - 1) * cx, y, (u * 2 - 1) * cz], v * 3); uv.set([u, y], v * 2); base.set([bx, bz, seed], v * 3); nor.set([0, 1, 0], v * 3); v++;
        }
        if (side === 0) idx.set([b0, b0 + 1, b0 + 2, b0, b0 + 2, b0 + 3], ii); else idx.set([b0, b0 + 2, b0 + 1, b0, b0 + 3, b0 + 2], ii);
        ii += 6;
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aBase', new THREE.BufferAttribute(base, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1));
  const uCam = { value: new THREE.Vector3() };
  const mat = new THREE.MeshLambertMaterial({ map: tex.grassCard, alphaTest: 0.4 });
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, { uTime, uCam, uCover: { value: coverTex }, uFar: { value: farTex }, uRelief: { value: reliefTex } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
      attribute vec3 aBase; uniform vec3 uCam; uniform sampler2D uCover; uniform sampler2D uFar; uniform sampler2D uRelief; uniform float uTime; varying vec3 vTint;`)
      .replace('#include <begin_vertex>', `
        vec2 wp = uCam.xz + mod(aBase.xy - uCam.xz, ${SPAN.toFixed(1)}) - ${(SPAN / 2).toFixed(1)};
        vec4 cov = texture2D(uCover, (wp + ${(W.size / 2).toFixed(1)}) / ${W.size.toFixed(1)});
        float gd = length(wp - uCam.xz);
        float gh = cov.b * (1.0 - smoothstep(${(SPAN * 0.33).toFixed(1)}, ${(SPAN * 0.48).toFixed(1)}, gd)) * (0.5 + 1.0 * aBase.z);
        vec3 transformed = vec3(position.x * (0.55 + gh), position.y * gh * 0.52, position.z * (0.55 + gh));
        float sw = sin(uTime * 1.7 + wp.x * 0.35 + wp.y * 0.27) * 0.07 + sin(uTime * 3.3 + wp.x * 1.3 + wp.y) * 0.025;
        transformed.xz += vec2(sw, sw * 0.6) * position.y * gh + wp;
        transformed.y -= texture2D(uRelief, (wp + ${(W.size / 2 + 0.5).toFixed(1)}) / ${W.reliefN.toFixed(1)}).r * ${(255 / W.reliefScale).toFixed(4)};
        if (gh < 0.05) transformed = vec3(wp.x, -5.0, wp.y);
        vec3 fc = texture2D(uFar, vec2((wp.x + ${(W.farSize / 2).toFixed(1)}) / ${W.farSize.toFixed(1)}, 1.0 - (wp.y + ${(W.farSize / 2).toFixed(1)}) / ${W.farSize.toFixed(1)})).rgb;
        float fl = dot(fc, vec3(0.3, 0.55, 0.15));
        vec3 lush = vec3(0.34, 0.50, 0.14) * (0.5 + fl * 1.6);
        vTint = mix(fc * 1.25, lush, clamp(cov.r * 0.85 + 0.15, 0.0, 1.0)) * (0.5 + 0.75 * position.y) * (0.85 + 0.3 * aBase.z);`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vTint;')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= vTint * 1.45;');
  };
  const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.receiveShadow = true; scene.add(mesh);
  return uCam;
}

export function updateVegetation(time) { uTime.value = time; }
