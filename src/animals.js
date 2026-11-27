// Two grey Staffordshire terriers in the garden of Aan het Broek 7, and a herd of cows at number 5.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

// ---------------------------------------------------------------- dogs
function buildDog(coat) {
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const fur = new THREE.MeshStandardMaterial({ color: coat, roughness: 0.75 }), pale = new THREE.MeshStandardMaterial({ color: 0xe9e7e2, roughness: 0.8 }), dark = new THREE.MeshStandardMaterial({ color: 0x1b1b1d, roughness: 0.6 });
  const add = (geo, mat, x, y, z, parent = body) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m; };
  // stocky, deep-chested body (nose along +X)
  const torso = add(new THREE.CapsuleGeometry(0.15, 0.3, 6, 12), fur, 0, 0.36, 0); torso.rotation.z = Math.PI / 2; torso.scale.set(1.05, 1.02, 1.25);
  add(new THREE.SphereGeometry(0.12, 12, 8), pale, 0.2, 0.3, 0).scale.set(0.9, 0.9, 0.8);           // white chest
  const neck = new THREE.Group(); neck.position.set(0.27, 0.45, 0); body.add(neck);
  const nk = add(new THREE.CylinderGeometry(0.1, 0.13, 0.16, 10), fur, -0.02, -0.03, 0, neck); nk.rotation.z = -0.9;                   // thick neck
  add(new THREE.SphereGeometry(0.125, 14, 10), fur, 0.07, 0.07, 0, neck).scale.set(1.0, 0.92, 1.3);                                     // broad, flat skull with wide cheeks
  add(new THREE.BoxGeometry(0.115, 0.1, 0.14), fur, 0.19, 0.03, 0, neck); add(new THREE.BoxGeometry(0.03, 0.035, 0.05), dark, 0.255, 0.055, 0, neck); // short, deep muzzle
  add(new THREE.BoxGeometry(0.1, 0.03, 0.12), pale, 0.19, -0.02, 0, neck);
  for (const s of [-1, 1]) { const ear = add(new THREE.BoxGeometry(0.06, 0.012, 0.055), fur, 0.025, 0.15, s * 0.135, neck); ear.rotation.x = s * 0.9; ear.rotation.z = -0.3; add(new THREE.SphereGeometry(0.015, 6, 4), dark, 0.16, 0.1, s * 0.07, neck); }
  const tail = new THREE.Group(); tail.position.set(-0.3, 0.43, 0); body.add(tail);
  const tm = add(new THREE.CylinderGeometry(0.012, 0.025, 0.22, 6), fur, -0.09, 0.03, 0, tail); tm.rotation.z = 1.15;
  const legs = [];
  for (const [x, z] of [[0.19, 0.11], [0.19, -0.11], [-0.2, 0.095], [-0.2, -0.095]]) {
    const hip = new THREE.Group(); hip.position.set(x, 0.3, z); body.add(hip);
    add(new THREE.CylinderGeometry(0.046, 0.034, 0.3, 7), fur, 0, -0.15, 0, hip); add(new THREE.SphereGeometry(0.035, 7, 5), pale, 0.01, -0.295, 0, hip);
    legs.push(hip);
  }
  g.userData = { body, legs, tail, neck };
  return g;
}

export function buildDogs(scene, lawns, avoid) {
  const r = rng(42);
  const dogs = [0x7d838c, 0x696f78].map((coat, i) => {
    const mesh = buildDog(coat); mesh.scale.setScalar(1.15); scene.add(mesh);
    const lawn = lawns[i % lawns.length];
    return { mesh, x: lawn.x + (r() - 0.5) * 4, z: lawn.z + (r() - 0.5) * 4, h: r() * 6.28, speed: 0, target: null, wait: r() * 2, phase: r() * 6, sniff: 0 };
  });
  const pick = () => { const l = lawns[Math.floor(r() * lawns.length)], a = r() * 6.283, d = Math.sqrt(r()) * l.r; return { x: l.x + Math.cos(a) * d, z: l.z + Math.sin(a) * d }; };
  const update = (dt, time, car) => {
    dogs.forEach((d, i) => {
      const other = dogs[1 - i];
      if (!d.target) {
        d.wait -= dt;
        if (d.wait <= 0) { // sometimes chase the other dog, sometimes run to meet the car, mostly just tear around
          const toCar = Math.hypot(car.x - d.x, car.z - d.z), near = lawns.some(l => Math.hypot(car.x - l.x, car.z - l.z) < l.r + 6);
          d.target = near && toCar > 5 && r() < 0.6 ? { x: car.x + (r() - 0.5) * 5, z: car.z + (r() - 0.5) * 5, run: 6.5 } : r() < 0.35 ? { x: other.x, z: other.z, run: 6 } : { ...pick(), run: 3 + r() * 3.5 };
          if (!lawns.some(l => Math.hypot(d.target.x - l.x, d.target.z - l.z) < l.r)) d.target = { ...pick(), run: 4 };
        }
      }
      let want = 0;
      if (d.target) {
        let dx = d.target.x - d.x, dz = d.target.z - d.z; const dist = Math.hypot(dx, dz);
        if (dist < 0.6) { d.target = null; d.wait = 0.4 + r() * 2.5; d.sniff = r() < 0.5 ? 1 : 0; }
        else {
          // keep clear of the moving car and of walls
          const cx = d.x - car.x, cz = d.z - car.z, cd = Math.hypot(cx, cz); if (cd < 4 && car.speed > 1) { dx += cx / cd * 8; dz += cz / cd * 8; }
          const want_h = Math.atan2(dz, dx); d.h += Math.atan2(Math.sin(want_h - d.h), Math.cos(want_h - d.h)) * Math.min(1, dt * 7); want = d.target.run;
        }
      }
      d.speed += (want - d.speed) * Math.min(1, dt * 5);
      const nx = d.x + Math.cos(d.h) * d.speed * dt, nz = d.z + Math.sin(d.h) * d.speed * dt;
      if (avoid(nx, nz)) { d.target = null; d.wait = 0.2; d.speed = 0; } else { d.x = nx; d.z = nz; }
      // animation: gallop cycle scaled by speed, wagging tail, sniffing when idle
      d.phase += dt * (4 + d.speed * 3.2);
      const U = d.mesh.userData, amp = Math.min(0.9, d.speed * 0.17), run = d.speed > 0.4;
      U.legs.forEach((leg, k) => { leg.rotation.z = run ? Math.sin(d.phase + (k < 2 ? 0 : Math.PI * 0.8) + (k % 2 ? 0.5 : 0)) * amp : 0; });
      U.body.position.y = run ? Math.abs(Math.sin(d.phase)) * 0.04 * amp : 0; U.body.rotation.z = run ? Math.sin(d.phase) * 0.06 * amp : 0;
      U.tail.rotation.y = Math.sin(time * (run ? 14 : 9) + i) * 0.5; U.neck.rotation.z = !run && d.sniff ? -0.7 + Math.sin(time * 5) * 0.05 : 0;
      d.mesh.position.set(d.x, 0, d.z); d.mesh.rotation.y = -d.h;
    });
  };
  return { dogs, update };
}

// ---------------------------------------------------------------- cows
function cowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'), r = rng(8);
  g.fillStyle = '#f2f0ea'; g.fillRect(0, 0, 256, 256); g.fillStyle = '#17171a';
  for (let i = 0; i < 9; i++) { g.beginPath(); const x = r() * 256, y = r() * 256; for (let k = 0; k < 9; k++) { const a = k / 9 * 6.283, d = 30 + r() * 45; g.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.8); } g.closePath(); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
}
function cowGeometry(grazing) {
  const parts = [], tint = (geo, col) => { const n = geo.attributes.position.count, c = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.set(col, i * 3); geo.setAttribute('color', new THREE.BufferAttribute(c, 3)); return geo; };
  const box = (lx, ly, lz, x, y, z, col = [1, 1, 1], rz = 0) => { const g = new THREE.BoxGeometry(lx, ly, lz, 2, 2, 2); if (rz) g.rotateZ(rz); g.translate(x, y, z); parts.push(tint(g, col)); };
  box(2.05, 0.85, 0.72, 0, 1.12, 0);                                           // barrel
  box(0.5, 0.55, 0.6, 0.95, 1.2, 0);                                           // shoulders
  if (grazing) { box(0.75, 0.3, 0.3, 1.45, 0.75, 0, [1, 1, 1], -0.95); box(0.5, 0.3, 0.34, 1.72, 0.28, 0, [1, 1, 1], -0.25); box(0.14, 0.2, 0.3, 1.94, 0.22, 0, [0.9, 0.62, 0.6]); }
  else { box(0.6, 0.32, 0.3, 1.38, 1.38, 0, [1, 1, 1], 0.5); box(0.52, 0.32, 0.34, 1.72, 1.52, 0, [1, 1, 1], -0.15); box(0.14, 0.2, 0.3, 1.98, 1.44, 0, [0.9, 0.62, 0.6]); }
  for (const [x, z] of [[0.75, 0.24], [0.75, -0.24], [-0.8, 0.24], [-0.8, -0.24]]) { box(0.17, 0.72, 0.17, x, 0.4, z); box(0.19, 0.1, 0.19, x, 0.05, z, [0.12, 0.11, 0.1]); }
  box(0.42, 0.22, 0.4, -0.45, 0.62, 0, [0.95, 0.68, 0.66]);                    // udder
  box(0.06, 0.8, 0.06, -1.06, 1.1, 0, [0.9, 0.9, 0.88], 0.12);                 // tail
  return mergeGeometries(parts);
}
export function buildCows(scene, area, count, free) {
  const r = rng(77), mat = new THREE.MeshStandardMaterial({ map: cowTexture(), vertexColors: true, roughness: 0.85 }), spots = [], obstacles = [];
  for (let tries = 0; spots.length < count && tries < count * 60; tries++) {
    const u = r(), v = r(), x = area.x + area.ux * u * area.len + area.vx * v * area.wid, z = area.z + area.uz * u * area.len + area.vz * v * area.wid;
    if (!free(x, z) || spots.some(s => Math.hypot(s.x - x, s.z - z) < 4.2)) continue;
    spots.push({ x, z, h: r() * 6.283, s: 0.88 + r() * 0.22, grazing: r() < 0.6 });
  }
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), P = new THREE.Vector3(), S = new THREE.Vector3();
  for (const grazing of [true, false]) {
    const list = spots.filter(s => s.grazing === grazing); if (!list.length) continue;
    const im = new THREE.InstancedMesh(cowGeometry(grazing), mat, list.length);
    list.forEach((s, i) => { E.set(0, -s.h, 0); Q.setFromEuler(E); P.set(s.x, 0, s.z); S.setScalar(s.s); im.setMatrixAt(i, M.compose(P, Q, S)); });
    im.castShadow = im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im);
  }
  for (const s of spots) for (const o of [-0.55, 0.55]) obstacles.push({ x: s.x + Math.cos(s.h) * o * s.s, z: s.z + Math.sin(s.h) * o * s.s, r: 0.75 });
  return { count: spots.length, obstacles };
}

// ---------------------------------------------------------------- sheep
function sheepGeometry(grazing) {
  const parts = [], tint = (geo, col) => { const g = geo.index ? geo.toNonIndexed() : geo; const n = g.attributes.position.count, c = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.set(col, i * 3); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.deleteAttribute('uv'); return g; };
  const WOOL = [0.93, 0.91, 0.84], FACE = [0.16, 0.14, 0.13];
  const blob = (r, sx, sy, sz, x, y, z, col) => { const g = new THREE.IcosahedronGeometry(r, 1); g.scale(sx, sy, sz); g.translate(x, y, z); parts.push(tint(g, col)); };
  const box = (lx, ly, lz, x, y, z, col, rz = 0) => { const g = new THREE.BoxGeometry(lx, ly, lz); if (rz) g.rotateZ(rz); g.translate(x, y, z); parts.push(tint(g, col)); };
  blob(0.36, 1.45, 1.0, 1.0, 0, 0.62, 0, WOOL); blob(0.26, 1.0, 1.0, 1.0, 0.36, 0.7, 0, WOOL); blob(0.27, 1.0, 1.0, 1.0, -0.36, 0.66, 0, WOOL); // woolly body
  if (grazing) { box(0.3, 0.14, 0.15, 0.62, 0.42, 0, FACE, -0.9); box(0.24, 0.15, 0.16, 0.76, 0.2, 0, FACE, -0.3); }
  else { box(0.26, 0.14, 0.15, 0.6, 0.86, 0, FACE, 0.6); box(0.24, 0.15, 0.16, 0.76, 0.98, 0, FACE, -0.2); for (const s of [-1, 1]) box(0.05, 0.04, 0.1, 0.68, 1.05, s * 0.11, FACE); }
  for (const [x, z] of [[0.3, 0.13], [0.3, -0.13], [-0.32, 0.13], [-0.32, -0.13]]) box(0.07, 0.42, 0.07, x, 0.21, z, FACE);
  box(0.08, 0.18, 0.08, -0.56, 0.62, 0, WOOL, 0.3);
  return mergeGeometries(parts);
}
export function buildSheep(scene, area, count, free) {
  const r = rng(131), mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }), spots = [], obstacles = [];
  // sheep bunch together: scatter them around a few loose groups
  const groups = Array.from({ length: 4 }, () => ({ u: 0.15 + r() * 0.7, v: 0.15 + r() * 0.7 }));
  for (let tries = 0; spots.length < count && tries < count * 80; tries++) {
    const gq = groups[Math.floor(r() * groups.length)], u = gq.u + (r() + r() - 1) * 0.22, v = gq.v + (r() + r() - 1) * 0.3;
    if (u < 0 || u > 1 || v < 0 || v > 1) continue;
    const x = area.x + area.ux * u * area.len + area.vx * v * area.wid, z = area.z + area.uz * u * area.len + area.vz * v * area.wid;
    if (!free(x, z) || spots.some(s => Math.hypot(s.x - x, s.z - z) < 1.9)) continue;
    spots.push({ x, z, h: r() * 6.283, s: r() < 0.22 ? 0.55 + r() * 0.1 : 0.9 + r() * 0.2, grazing: r() < 0.65 }); // a few lambs
  }
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), P = new THREE.Vector3(), S = new THREE.Vector3();
  for (const grazing of [true, false]) {
    const list = spots.filter(s => s.grazing === grazing); if (!list.length) continue;
    const im = new THREE.InstancedMesh(sheepGeometry(grazing), mat, list.length);
    list.forEach((s, i) => { E.set(0, -s.h, 0); Q.setFromEuler(E); P.set(s.x, 0, s.z); S.setScalar(s.s); im.setMatrixAt(i, M.compose(P, Q, S)); });
    im.castShadow = im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im);
  }
  for (const s of spots) obstacles.push({ x: s.x, z: s.z, r: 0.55 * s.s });
  return { count: spots.length, obstacles };
}
