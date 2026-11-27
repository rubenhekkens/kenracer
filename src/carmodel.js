// Loads an exported one-piece car model (GLB), fits it to the car's real size, and cuts the four
// wheels out of the mesh so they can spin and steer on their own.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const loader = new GLTFLoader(), cache = new Map();
const loadGLB = file => { if (!cache.has(file)) cache.set(file, loader.loadAsync(`models/${encodeURIComponent(file)}`)); return cache.get(file); };

export async function loadCarModel(spec) {
  const gltf = await loadGLB(spec.file);
  let src = null; gltf.scene.updateMatrixWorld(true); gltf.scene.traverse(o => { if (o.isMesh && !src) src = o; });
  const g0 = src.geometry.index ? src.geometry.toNonIndexed() : src.geometry.clone(); g0.applyMatrix4(src.matrixWorld);
  const P0 = g0.attributes.position, N0 = g0.attributes.normal, UV = g0.attributes.uv, n = P0.count;
  // model frame: x across, y up, z along. Car frame: X forward, Y up, Z right.
  g0.computeBoundingBox(); const bb = g0.boundingBox, front = spec.front ?? 1;
  const sL = spec.L / (bb.max.z - bb.min.z), sW = spec.uniform ? spec.L / (bb.max.z - bb.min.z) : spec.W / (bb.max.x - bb.min.x), zMid = (bb.max.z + bb.min.z) / 2, xMid = (bb.max.x + bb.min.x) / 2;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = front * (P0.getZ(i) - zMid) * sL; pos[i * 3 + 1] = (P0.getY(i) - bb.min.y) * sL; pos[i * 3 + 2] = -front * (P0.getX(i) - xMid) * sW;
    if (N0) { nor[i * 3] = front * N0.getZ(i); nor[i * 3 + 1] = N0.getY(i); nor[i * 3 + 2] = -front * N0.getX(i); }
  }
  // --- find the axles: the lowest points of the mesh are the tyre contact patches
  const low = []; let lowZ = 0; for (let i = 0; i < n; i++) if (pos[i * 3 + 1] < 0.035) { low.push(pos[i * 3]); lowZ = Math.max(lowZ, Math.abs(pos[i * 3 + 2])); }
  const halfBody = (bb.max.x - bb.min.x) * sW / 2, halfW = low.length ? Math.min(halfBody, lowZ + 0.04) : halfBody; // outer face of the tyres (bodies can be wider: mirrors, awnings)
  low.sort((a, b) => a - b);
  let gap = 0, cut = 0; for (let i = 1; i < low.length; i++) if (low[i] - low[i - 1] > gap) { gap = low[i] - low[i - 1]; cut = i; }
  const mean = a => a.reduce((s, v) => s + v, 0) / (a.length || 1);
  let xr = mean(low.slice(0, cut)), xf = mean(low.slice(cut));
  if (gap < 0.6 || !low.length) { xf = spec.wb / 2; xr = -spec.wb / 2; }
  // --- wheel radius: best-fitting circle through the outer-side vertices around each axle
  const outer = []; for (let i = 0; i < n; i++) if (Math.abs(pos[i * 3 + 2]) > halfW - 0.3 && pos[i * 3 + 1] < spec.wr * 3) outer.push(i);
  const fit = xc0 => { let best = { score: -1, r: spec.wr, xc: xc0 };
    for (let dx = -0.06; dx <= 0.061; dx += 0.02) for (let r = spec.wr * 0.78; r <= spec.wr * 1.3; r += 0.005) {
      let score = 0; for (const i of outer) { const d = Math.hypot(pos[i * 3] - xc0 - dx, pos[i * 3 + 1] - r); if (Math.abs(d - r) < 0.012) score++; }
      if (score > best.score) best = { score, r, xc: xc0 + dx };
    } return best; };
  const ff = fit(xf), fr = fit(xr), R = (ff.r + fr.r) / 2; xf = ff.xc; xr = fr.xc;
  // --- split triangles: a triangle belongs to a wheel if it lies inside that wheel's cylinder
  const zin = halfW - 0.34, wheelsDef = [[xf, 1], [xf, -1], [xr, 1], [xr, -1]].map(([x, side]) => ({ x, side, idx: [] })), bodyIdx = [];
  const inWheel = (i, w) => pos[i * 3 + 2] * w.side > zin && Math.hypot(pos[i * 3] - w.x, pos[i * 3 + 1] - R) < R + 0.014;
  for (let t = 0; t < n; t += 3) { const w = wheelsDef.find(w => inWheel(t, w) && inWheel(t + 1, w) && inWheel(t + 2, w)); (w ? w.idx : bodyIdx).push(t, t + 1, t + 2); }
  const subset = (idx, cx = 0, cy = 0, cz = 0) => {
    const p = new Float32Array(idx.length * 3), nn = new Float32Array(idx.length * 3), uv = new Float32Array(idx.length * 2);
    idx.forEach((i, k) => { p[k * 3] = pos[i * 3] - cx; p[k * 3 + 1] = pos[i * 3 + 1] - cy; p[k * 3 + 2] = pos[i * 3 + 2] - cz; nn.set(nor.subarray(i * 3, i * 3 + 3), k * 3); if (UV) { uv[k * 2] = UV.getX(i); uv[k * 2 + 1] = UV.getY(i); } });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    if (N0) g.setAttribute('normal', new THREE.BufferAttribute(nn, 3)); else g.computeVertexNormals();
    return g;
  };
  const map = src.material.map ?? null; if (map) map.anisotropy = 8;
  const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.38, metalness: 0.25, envMapIntensity: 1.3 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x08090a, roughness: 0.95, side: THREE.DoubleSide });
  const tyreMat = new THREE.MeshStandardMaterial({ color: 0x111213, roughness: 0.88, side: THREE.DoubleSide });
  // keep the axle midpoint where the physics expects it
  const lf = spec.wb * 0.46, shift = (lf - (spec.wb - lf)) / 2 - (xf + xr) / 2;
  const car = new THREE.Group(), body = new THREE.Group(); car.add(body);
  const bodyMesh = new THREE.Mesh(subset(bodyIdx), mat); bodyMesh.position.x = shift; body.add(bodyMesh);
  // cover-up panels for flaws in an export (e.g. a duplicated number plate): a flat patch in the surrounding body colour,
  // laid just over the rear surface. spec.patches: [{ y, z, w, h }] in metres (height, sideways offset, width, height).
  for (const pt of spec.patches ?? []) {
    let xr = Infinity, cx = Infinity, ci = -1;
    for (const i of bodyIdx) {
      const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2]; if (x > 0) continue;
      if (Math.abs(z - pt.z) < pt.w / 2 && Math.abs(y - pt.y) < pt.h / 2 && x < xr) xr = x;
      if (Math.abs(z - pt.z) < 0.2 && y > pt.y + pt.h / 2 + 0.03 && y < pt.y + pt.h / 2 + 0.11 && x < cx) { cx = x; ci = i; }
    }
    if (xr === Infinity) continue;
    const col = new THREE.Color(0xdcdcd8);
    if (map?.image && UV && ci >= 0) { // take the paint colour from the texture just above the patch
      const cv = document.createElement('canvas'); cv.width = cv.height = 8; const ctx = cv.getContext('2d', { willReadFrequently: true }), im = map.image;
      ctx.drawImage(im, THREE.MathUtils.clamp(UV.getX(ci) * im.width - 4, 0, im.width - 8), THREE.MathUtils.clamp((map.flipY ? 1 - UV.getY(ci) : UV.getY(ci)) * im.height - 4, 0, im.height - 8), 8, 8, 0, 0, 8, 8);
      const d = ctx.getImageData(0, 0, 8, 8).data; let r = 0, g = 0, b = 0; for (let k = 0; k < d.length; k += 4) { r += d[k]; g += d[k + 1]; b += d[k + 2]; }
      col.setRGB(r / 64 / 255, g / 64 / 255, b / 64 / 255, THREE.SRGBColorSpace);
    }
    const pm = new THREE.Mesh(new THREE.PlaneGeometry(pt.w, pt.h), new THREE.MeshStandardMaterial({ color: col, roughness: 0.38, metalness: 0.25, envMapIntensity: 1.3 }));
    pm.rotation.y = -Math.PI / 2; pm.position.set(xr - 0.006 + shift, pt.y, pt.z); body.add(pm);
  }
  const wheels = [];
  for (const w of wheelsDef) {
    if (w.idx.length < 30) continue; // nothing usable found for this wheel: it stays part of the body
    // The cut-out wheel is only a loose shell of outer faces. Keep just its rim face (the textured wheel design) and
    // put it on a solid generated tyre with a dished hub behind it, so the wheel is closed from every angle.
    const zs = w.idx.map(i => pos[i * 3 + 2] * w.side).sort((p, q) => p - q), zOut = zs[Math.floor(zs.length * 0.985)];
    const width = THREE.MathUtils.clamp(R * 0.62, 0.17, 0.32), dish = 0.13, cz = w.side * (zOut - width / 2);
    const rimIdx = []; for (let t = 0; t < w.idx.length; t += 3) { const tri = [w.idx[t], w.idx[t + 1], w.idx[t + 2]];
      if (tri.every(i => Math.hypot(pos[i * 3] - w.x, pos[i * 3 + 1] - R) < R * 0.78 && pos[i * 3 + 2] * w.side > zOut - dish + 0.01)) rimIdx.push(...tri); }
    const pivot = new THREE.Group(), spin = new THREE.Group(); pivot.position.set(w.x + shift, R, cz); pivot.add(spin);
    const prof = [[0, -dish], [R * 0.78, -dish], [R * 0.78, -0.012], [R * 0.9, 0], [R * 0.985, -0.03], [R, -0.06], [R, -width + 0.06], [R * 0.985, -width + 0.03], [R * 0.9, -width], [0, -width]].map(p => new THREE.Vector2(p[0], p[1]));
    const tyre = new THREE.LatheGeometry(prof, 32); tyre.rotateX(w.side * Math.PI / 2); tyre.translate(0, 0, w.side * width / 2);
    spin.add(new THREE.Mesh(tyre, tyreMat));
    if (rimIdx.length) spin.add(new THREE.Mesh(subset(rimIdx, w.x, R, cz), mat));
    // dark wheel-arch liner where the wheel was cut out of the body
    const liner = new THREE.Mesh(new THREE.CircleGeometry(R * 1.12, 20), dark); liner.position.set(w.x + shift, R, w.side * (zin + 0.01)); body.add(liner);
    car.add(pivot); wheels.push({ pivot, spin, front: w.x === xf });
  }
  car.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  car.userData = { body, wheels, tail: { emissiveIntensity: 0 }, wheelR: R, info: { xf, xr, R, wheelTris: wheelsDef.map(w => w.idx.length / 3), bodyTris: bodyIdx.length / 3, gap } };
  return car;
}
