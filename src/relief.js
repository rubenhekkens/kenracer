// Ditches and hollows. The flat aerial-photo ground is cut away (per 1 m cell) wherever the lidar
// ground model drops below its surroundings, and replaced there by a displaced mesh.
import * as THREE from 'three';

export function loadRelief(W, img) {
  const N = W.reliefN, cv = document.createElement('canvas'); cv.width = cv.height = N;
  const ctx = cv.getContext('2d', { willReadFrequently: true }); ctx.drawImage(img, 0, 0);
  const rgba = ctx.getImageData(0, 0, N, N).data, raw = new Uint8Array(N * N), depth = new Float32Array(N * N);
  for (let i = 0; i < raw.length; i++) { raw[i] = rgba[i * 4]; depth[i] = raw[i] / W.reliefScale; }
  const half = W.size / 2, C = N - 1, cells = new Uint8Array(C * C);
  for (let j = 0; j < C; j++) for (let i = 0; i < C; i++) if (raw[j * N + i] || raw[j * N + i + 1] || raw[(j + 1) * N + i] || raw[(j + 1) * N + i + 1]) cells[j * C + i] = 255;
  const trenchTex = new THREE.DataTexture(cells, C, C, THREE.RedFormat); trenchTex.magFilter = trenchTex.minFilter = THREE.NearestFilter; trenchTex.needsUpdate = true;
  const reliefTex = new THREE.DataTexture(raw, N, N, THREE.RedFormat); reliefTex.magFilter = reliefTex.minFilter = THREE.LinearFilter; reliefTex.needsUpdate = true;
  const at = (i, j) => depth[Math.min(N - 1, Math.max(0, j)) * N + Math.min(N - 1, Math.max(0, i))];
  const depthAt = (x, z) => {
    const fx = x + half, fz = z + half; if (fx < 0 || fz < 0 || fx >= C || fz >= C) return 0;
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
  };
  // displaced mesh for the cut-out cells of one aerial tile (tile j counts from the south)
  const addTile = (scene, ti, tj, material, tileUV) => {
    const per = W.tileSize, i0 = ti * per, j0 = (W.tiles - 1 - tj) * per, index = new Map(), pos = [], uv = [], nor = [], idx = [];
    const vert = (i, j) => {
      const key = j * N + i; let k = index.get(key); if (k !== undefined) return k;
      k = pos.length / 3; index.set(key, k);
      const x = i - half, z = j - half, gx = (at(i + 1, j) - at(i - 1, j)) / 2, gz = (at(i, j + 1) - at(i, j - 1)) / 2, l = Math.hypot(gx, 1, gz);
      pos.push(x, -at(i, j), z); nor.push(gx / l, 1 / l, gz / l); uv.push(...tileUV(x, z, ti, tj)); return k;
    };
    for (let j = j0; j < j0 + per; j++) for (let i = i0; i < i0 + per; i++) {
      if (!cells[j * C + i]) continue;
      const a = vert(i, j), b = vert(i + 1, j), c = vert(i + 1, j + 1), d = vert(i, j + 1); idx.push(a, d, c, a, c, b);
    }
    if (!idx.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    const m = new THREE.Mesh(g, material); m.receiveShadow = true; scene.add(m);
  };
  return { depthAt, trenchTex, reliefTex, addTile };
}
