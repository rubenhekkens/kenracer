// Parametric car model + bicycle-model physics driven by the surface/collision mask.
import * as THREE from 'three';
import { SURF } from './world.js';
import { CARS } from './cars.js';
import { loadCarModel } from './carmodel.js';

const G = 9.81;
const SURFACE = { // grip, rolling drag (N per m/s)
  [SURF.GRASS]: { grip: 0.58, roll: 380, soft: true }, [SURF.ASPHALT]: { grip: 1.0, roll: 28 }, [SURF.PAVERS]: { grip: 0.93, roll: 45 },
  [SURF.UNPAVED]: { grip: 0.72, roll: 190, soft: true }, [SURF.WATER]: { grip: 0.5, roll: 650, soft: true },
};

export function buildCarMesh(s) {
  const car = new THREE.Group(), body = new THREE.Group(); car.add(body);
  const lf = s.wb * 0.46, lr = s.wb - lf, xF = lf + (s.L - s.wb) * 0.47, xR = xF - s.L, W = s.W, H = s.H, hb = s.belt, hh = s.hoodH, gc = s.gc;
  const xCowl = xF - s.hood, xRoofF = xCowl - s.ws, xDeck = xR + s.trunk, xRoofR = xDeck + s.rear, round = s.boxy ? 0.03 : 0.08;
  const paint = new THREE.MeshPhysicalMaterial({ color: s.color, metalness: s.metal ?? 0.22, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.6 });
  const roofMat = s.roof ? new THREE.MeshPhysicalMaterial({ color: s.roof, metalness: 0.2, roughness: 0.4, clearcoat: 0.6 }) : paint;
  const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x0b1116, metalness: 0.9, roughness: 0.05, envMapIntensity: 2.4 });
  const black = new THREE.MeshStandardMaterial({ color: 0x101113, roughness: 0.75, metalness: 0.2 });
  const bright = new THREE.MeshStandardMaterial({ color: 0xc9ccd0, metalness: 1, roughness: 0.2 });
  const poly = pts => { const sh = new THREE.Shape(); pts.forEach((p, i) => i ? sh.lineTo(p[0], p[1]) : sh.moveTo(p[0], p[1])); sh.closePath(); return sh; };
  const extrude = (pts, width, r = round) => { const g = new THREE.ExtrudeGeometry(poly(pts), { depth: width - r * 2, bevelEnabled: true, bevelThickness: r, bevelSize: 0.03, bevelSegments: 3 }); g.translate(0, 0, -(width - r * 2) / 2); return g; };
  const box = (lx, ly, lz, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(lx, ly, lz), mat); m.position.set(x, y, z); body.add(m); return m; };
  // lower body (side profile: x forward, y up)
  body.add(new THREE.Mesh(extrude([[xR + 0.07, gc], [xR, gc + 0.22], [xR + 0.02, hb - 0.05], [xDeck, hb], [xCowl, hb], [xF - (s.boxy ? 0.06 : 0.3), hh], [xF - 0.02, hh - (s.boxy ? 0.04 : 0.16)], [xF, gc + 0.2], [xF - 0.1, gc]], W), paint));
  // greenhouse
  const gw = W - (s.boxy ? 0.1 : 0.2), gr = s.boxy ? 0.03 : 0.1, top = H - 0.035;
  if (s.van) {
    const xB = xRoofF - 1.0;
    body.add(new THREE.Mesh(extrude([[xB, hb], [xB, top], [xRoofF, top], [xCowl - 0.02, hb]], gw, 0.06), glassMat));
    body.add(new THREE.Mesh(extrude([[xR + 0.02, hb - 0.02], [xR + 0.04, H - 0.02], [xB + 0.02, H - 0.02], [xB + 0.02, hb - 0.02]], W - 0.02, 0.06), paint));
  } else body.add(new THREE.Mesh(extrude([[xDeck + 0.02, hb], [xRoofR, top], [xRoofF, top], [xCowl - 0.02, hb]], gw, gr), glassMat));
  body.add(new THREE.Mesh(extrude([[xRoofR - 0.03, H - 0.05], [xRoofR + 0.03, H], [xRoofF - 0.03, H], [xRoofF + 0.04, H - 0.05]], gw - 0.04, gr), roofMat));
  // pillars
  const pillar = (x0, y0, x1, y1, mat, t = 0.075) => { for (const sd of [-1, 1]) { const len = Math.hypot(x1 - x0, y1 - y0), p = box(len, t, 0.04, mat, (x0 + x1) / 2, (y0 + y1) / 2, sd * (gw / 2 + 0.005)); p.rotation.z = Math.atan2(y1 - y0, x1 - x0); } };
  pillar(xCowl, hb, xRoofF, top, paint);
  if (!s.van) { pillar(xDeck, hb, xRoofR, top, paint, 0.1); const xB = (xRoofF + xRoofR) / 2 + 0.12; pillar(xB, hb, xB, top, black, 0.07); }
  if (s.boxy && !s.van) { const xC = xRoofR - (xRoofR - xRoofF) * 0.26; pillar(xC, hb, xC, top, paint, 0.07); }
  // underbody, bumpers, cladding
  box(s.L - 0.25, 0.1, W - 0.06, black, (xF + xR) / 2, gc + 0.03, 0);
  if (s.cladding) box(s.L - 0.1, 0.17, W + 0.03, black, (xF + xR) / 2, gc + 0.12, 0);
  if (s.blackBumpers || s.cladding) { box(0.1, 0.17, W - 0.02, black, xF - 0.01, gc + 0.3, 0); box(0.1, 0.17, W - 0.02, black, xR + 0.02, gc + 0.3, 0); }
  if (s.chrome) { box(0.05, 0.05, W - 0.04, bright, xF + 0.02, gc + 0.22, 0); box(0.05, 0.05, W - 0.04, bright, xR - 0.01, gc + 0.22, 0); }
  // lights, grille, plates, mirrors
  const head = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff3d0, emissiveIntensity: 1.6, roughness: 0.2 });
  const tail = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff1a10, emissiveIntensity: 0.9, roughness: 0.3 });
  for (const sd of [-1, 1]) {
    if (s.roundLights) { const h = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.06, 18), head); h.rotation.z = Math.PI / 2; h.position.set(xF + 0.01, hh - 0.16, sd * W * 0.33); body.add(h); }
    else box(0.07, 0.11, W * 0.23, head, xF - (s.boxy ? 0 : 0.03), hh - 0.14, sd * W * 0.33).rotation.y = -sd * (s.boxy ? 0 : 0.2);
    if (s.tallTail) box(0.06, s.van || s.spare ? 0.3 : 0.42, 0.13, tail, xR + (s.van || s.boxy ? 0.0 : 0.04), s.van || s.spare ? hb - 0.2 : hb + 0.12, sd * (W / 2 - 0.13));
    else box(0.06, 0.12, W * 0.24, tail, xR - 0.005, hb - 0.15, sd * W * 0.31);
    box(0.13, 0.1, 0.2, s.blackBumpers ? black : paint, xCowl - 0.12, hb + 0.07, sd * (W / 2 + 0.09));
  }
  box(0.06, 0.15, W * 0.36, s.chrome ? bright : black, xF + 0.005, hh - 0.2, 0);
  const plateMat = new THREE.MeshStandardMaterial({ color: 0xf2c200, roughness: 0.5 });
  box(0.02, 0.11, 0.5, plateMat, xR - 0.035, gc + 0.38, s.spare ? -0.45 : 0); box(0.02, 0.11, 0.5, plateMat, xF + 0.035, gc + 0.26, 0);
  if (s.spare) { const sp = new THREE.Mesh(new THREE.CylinderGeometry(s.wr * 0.95, s.wr * 0.95, 0.22, 22), new THREE.MeshStandardMaterial({ color: 0x0c0c0d, roughness: 0.9 })); sp.rotation.z = Math.PI / 2; sp.position.set(xR - 0.13, hb + 0.05, 0.12); body.add(sp); }
  // wheels
  const r = s.wr, tyre = new THREE.CylinderGeometry(r, r, 0.21, 26); tyre.rotateX(Math.PI / 2);
  const rim = new THREE.CylinderGeometry(r * 0.64, r * 0.64, 0.22, 12); rim.rotateX(Math.PI / 2);
  const rimMat = new THREE.MeshStandardMaterial({ color: s.spare || s.van ? 0xd8d8d2 : 0xb8bcc2, metalness: s.spare || s.van ? 0.3 : 0.95, roughness: 0.3 });
  const tyreMat = new THREE.MeshStandardMaterial({ color: 0x0c0c0d, roughness: 0.9 }), wheels = [], track = W / 2 - 0.115;
  for (const [x, z] of [[lf, track], [lf, -track], [-lr, track], [-lr, -track]]) {
    const pivot = new THREE.Group(), spin = new THREE.Group(); pivot.position.set(x, r, z); pivot.add(spin);
    spin.add(new THREE.Mesh(tyre, tyreMat), new THREE.Mesh(rim, rimMat));
    for (let k = 0; k < 5; k++) { const sp = new THREE.Mesh(new THREE.BoxGeometry(r * 1.2, 0.045, 0.225), black); sp.rotation.z = k * Math.PI / 5; spin.add(sp); }
    car.add(pivot); wheels.push({ pivot, spin, front: x > 0 });
  }
  car.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  car.userData = { body, wheels, tail };
  return car;
}

export class Car {
  constructor(surfaceAt, spec = CARS[0]) {
    this.surfaceAt = surfaceAt; this.obstacles = []; this.depthAt = () => 0; this.gy = 0; this.tiltX = 0; this.tiltZ = 0;
    this.mesh = new THREE.Group(); this.mesh.rotation.order = 'YXZ';
    this.x = 0; this.z = 0; this.h = 0; this.vx = 0; this.vz = 0; this.w = 0;
    this.steer = 0; this.roll = 0; this.pitch = 0; this.wheelRot = 0; this.surface = SURF.ASPHALT; this.slip = 0; this.hit = 0; this.throttle = 0;
    this.setSpec(spec);
  }
  setSpec(s) {
    this.spec = s;
    if (this.model) { this.mesh.remove(this.model); this.model.traverse(o => { if (o.isMesh) { o.geometry.dispose(); (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose()); } }); }
    this.model = buildCarMesh(s); this.mesh.add(this.model); this.wheelR = s.wr;
    if (s.file) loadCarModel(s).then(m => {           // swap in the exported model once it has loaded
      if (this.spec !== s) return;
      this.mesh.remove(this.model); this.model = m; this.mesh.add(m); this.wheelR = m.userData.wheelR;
    }).catch(e => console.warn('car model failed, keeping the simple body:', s.file, e));
    const lf = s.wb * 0.46, xF = lf + (s.L - s.wb) * 0.47;
    this.p = { lf, lr: s.wb - lf, xF, xR: xF - s.L, halfW: s.W / 2, track: s.W / 2 - 0.115, mass: s.mass, inertia: s.mass * (s.L * s.L + s.W * s.W) / 12 * 0.95,
      power: s.kw * 1000 * 0.9, maxForce: Math.min(s.mass * G * 0.72, s.kw * 62), cd: s.cd, grip: s.grip, cgH: s.H * 0.38 };
  }
  place(x, z, h) { Object.assign(this, { x, z, h, vx: 0, vz: 0, w: 0, steer: 0 }); }
  get speed() { return Math.hypot(this.vx, this.vz); }
  get forwardSpeed() { return this.vx * Math.cos(this.h) + this.vz * Math.sin(this.h); }
  solid(x, z) {
    const s = this.surfaceAt(x, z); if (s === SURF.BUILDING || s === SURF.TREE) return true;
    for (const o of this.obstacles) if ((x - o.x) ** 2 + (z - o.z) ** 2 < o.r * o.r) return true; // parked cars, cows
    return false;
  }

  step(dt, input) {
    const P = this.p, S = this.spec, speed = this.speed, wb = P.lf + P.lr;
    // steering: slower and smaller at speed
    const maxSteer = Math.min(0.6, 0.03 + wb * 15 / Math.max(speed * speed, 1)), target = input.steer * maxSteer;
    this.steer += THREE.MathUtils.clamp(target - this.steer, -dt * 2.6, dt * 2.6);
    this.throttle = input.throttle;
    const N = 6, sdt = dt / N; let ax = 0, ay = 0;
    const ditch = this.depthAt(this.x, this.z); // sinking into a ditch costs grip and speed
    for (let n = 0; n < N; n++) {
      const cs = Math.cos(this.h), sn = Math.sin(this.h);
      let vf = this.vx * cs + this.vz * sn, vl = -this.vx * sn + this.vz * cs;
      // average surface under the four wheels
      let grip = 0, roll = 0, off = 0;
      for (const [lx, lz] of [[P.lf, P.track], [P.lf, -P.track], [-P.lr, P.track], [-P.lr, -P.track]]) {
        const s = this.surfaceAt(this.x + cs * lx - sn * lz, this.z + sn * lx + cs * lz), d = SURFACE[s] ?? SURFACE[SURF.GRASS];
        grip += (d.grip + (d.soft ? S.offroadGrip ?? 0 : 0)) / 4; roll += d.roll * (d.soft ? S.offroadRoll ?? 1 : 1) / 4; if (s === SURF.GRASS || s === SURF.WATER) off++;
      }
      this.surface = off >= 2 ? SURF.GRASS : this.surfaceAt(this.x, this.z);
      roll += ditch * 1100 * (S.offroadRoll ?? 1); grip *= (1 - Math.min(0.3, ditch * 0.3)) * P.grip;
      // longitudinal
      let F = 0;
      if (input.throttle > 0) F += input.throttle * Math.min(P.maxForce, P.power / Math.max(Math.abs(vf), 1));
      if (input.brake > 0) { if (vf > 0.6) F -= input.brake * P.mass * G * 1.05; else F -= input.brake * (vf > -9 ? P.maxForce * 0.5 : 0); }
      if (input.handbrake) F -= Math.sign(vf) * P.mass * G * 0.45;
      if (S.vmax && vf > S.vmax) F = Math.min(F, 0); // speed-limited vehicles
      F = THREE.MathUtils.clamp(F, -P.mass * G * grip * 1.1, P.mass * G * grip * 0.95);
      F -= P.cd * vf * Math.abs(vf) + roll * vf + Math.sign(vf) * P.mass * 0.1;
      const along = F / P.mass;
      // lateral (tyre slip model), kinematic blend at walking pace for stability
      let lat = 0;
      const rearGrip = grip * (input.handbrake ? 0.35 : 1) * (S.rwd ? 1 - 0.22 * input.throttle * Math.min(1, P.maxForce / (P.mass * 5)) : 1);
      if (Math.abs(vf) > 3) {
        const sf = Math.atan2(vl + this.w * P.lf, Math.abs(vf)) - this.steer * Math.sign(vf), sr = Math.atan2(vl - this.w * P.lr, Math.abs(vf));
        const wF = P.mass * G * (P.lr / wb) - along * P.mass * P.cgH / wb, wR = P.mass * G * (P.lf / wb) + along * P.mass * P.cgH / wb;
        const Ff = THREE.MathUtils.clamp(-9.5 * sf, -1.12 * grip, 1.12 * grip) * wF, Fr = THREE.MathUtils.clamp(-10.5 * sr, -1.16 * rearGrip, 1.16 * rearGrip) * wR;
        lat = (Ff * Math.cos(this.steer) + Fr) / P.mass;
        this.slip = Math.max(Math.abs(sf), Math.abs(sr));
        this.w += (Ff * Math.cos(this.steer) * P.lf - Fr * P.lr) / P.inertia * sdt;
        vl += (lat - vf * this.w) * sdt; vf += (along + vl * this.w) * sdt;
      } else {
        vf += along * sdt; vl *= Math.exp(-12 * sdt);
        this.w = vf * Math.tan(this.steer) / wb; this.slip = 0;
        if (!input.throttle && !input.brake && Math.abs(vf) < 0.25) vf = 0;
      }
      ax = along; ay = lat;
      this.h += this.w * sdt;
      const c2 = Math.cos(this.h), s2 = Math.sin(this.h);
      this.vx = vf * c2 - vl * s2; this.vz = vf * s2 + vl * c2;
      this.x += this.vx * sdt; this.z += this.vz * sdt;
      this.collide();
    }
    // visuals
    const U = this.model.userData, lean = S.H / 1.43; // tall cars roll more
    this.wheelRot += this.forwardSpeed * dt / this.wheelR;
    this.roll += (THREE.MathUtils.clamp(ay * 0.011 * lean, -0.13, 0.13) - this.roll) * Math.min(1, dt * 7);
    this.pitch += (THREE.MathUtils.clamp(-ax * 0.006 * lean, -0.06, 0.06) - this.pitch) * Math.min(1, dt * 6);
    this.hit = Math.max(0, this.hit - dt * 3);
    const m = this.mesh, rough = this.surface === SURF.GRASS ? Math.min(1, speed / 25) : this.surface === SURF.UNPAVED ? Math.min(0.4, speed / 60) : 0;
    const cs = Math.cos(this.h), sn = Math.sin(this.h), dAt = (lx, lz) => this.depthAt(this.x + cs * lx - sn * lz, this.z + sn * lx + cs * lz);
    const fl = dAt(P.lf, -P.track), fr = dAt(P.lf, P.track), rl = dAt(-P.lr, -P.track), rr = dAt(-P.lr, P.track), k = Math.min(1, dt * 12);
    this.gy += (-(fl + fr + rl + rr) / 4 - this.gy) * k;
    this.tiltZ += (-Math.atan((fl + fr - rl - rr) / 2 / wb) - this.tiltZ) * k; this.tiltX += (Math.atan((fr + rr - fl - rl) / 2 / (P.track * 2)) - this.tiltX) * k;
    m.rotation.x = this.tiltX; m.rotation.z = this.tiltZ;
    m.position.set(this.x, this.gy + Math.sin(performance.now() * 0.045) * 0.018 * rough, this.z); m.rotation.y = -this.h;
    U.body.rotation.x = this.roll; U.body.rotation.z = this.pitch + Math.sin(performance.now() * 0.06) * 0.006 * rough;
    for (const wh of U.wheels) { wh.spin.rotation.z = -this.wheelRot; if (wh.front) wh.pivot.rotation.y = -this.steer; }
    U.tail.emissiveIntensity = input.brake > 0 ? 3.2 : 0.9;
  }

  collide() {
    const cs = Math.cos(this.h), sn = Math.sin(this.h), P = this.p, xs = [P.xR, P.xR / 2, 0, P.xF / 2, P.xF], zs = [-P.halfW, -P.halfW / 2, 0, P.halfW / 2, P.halfW];
    for (let pass = 0; pass < 6; pass++) {
      let nx = 0, nz = 0, hits = 0;
      for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
        if (i > 0 && i < 4 && j > 0 && j < 4) continue; // perimeter only
        const lx = xs[i], lz = zs[j], px = this.x + cs * lx - sn * lz, pz = this.z + sn * lx + cs * lz;
        if (!this.solid(px, pz)) continue;
        hits++;
        // push direction: towards free space around the contact point
        for (let a = 0; a < 8; a++) { const dx = Math.cos(a * Math.PI / 4), dz = Math.sin(a * Math.PI / 4); for (const r of [0.75, 1.5]) if (!this.solid(px + dx * r, pz + dz * r)) { nx += dx; nz += dz; } }
        nx += (this.x - px) * 0.6; nz += (this.z - pz) * 0.6;
      }
      if (!hits) return;
      const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
      this.x += nx * 0.12; this.z += nz * 0.12;
      const vn = this.vx * nx + this.vz * nz;
      if (vn < 0) {
        this.hit = Math.min(1, Math.max(this.hit, -vn / 12));
        this.vx -= 1.25 * vn * nx; this.vz -= 1.25 * vn * nz;
        this.vx *= 0.9; this.vz *= 0.9; this.w *= 0.6;
      }
    }
  }
}
