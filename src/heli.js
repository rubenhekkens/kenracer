// A small helicopter: procedural model and a forgiving arcade flight model.
import * as THREE from 'three';

export function buildHeliMesh() {
  const g = new THREE.Group(), body = new THREE.Group(); g.add(body);
  const red = new THREE.MeshPhysicalMaterial({ color: 0xc8201c, metalness: 0.3, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08 });
  const white = new THREE.MeshPhysicalMaterial({ color: 0xf1f0ea, metalness: 0.2, roughness: 0.35, clearcoat: 0.8 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0c1319, metalness: 0.9, roughness: 0.05, envMapIntensity: 2.4 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.6, metalness: 0.5 });
  const add = (geo, mat, x, y, z, parent = body) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };
  // cabin (nose along +X), bubble canopy, engine cowl
  const cabin = add(new THREE.SphereGeometry(1, 28, 18), red, 0, 1.55, 0); cabin.scale.set(2.0, 1.0, 0.95);
  const canopy = add(new THREE.SphereGeometry(1, 28, 18), glass, 0.75, 1.62, 0); canopy.scale.set(1.3, 0.86, 0.9);
  const cowl = add(new THREE.SphereGeometry(1, 20, 14), white, -0.75, 2.2, 0); cowl.scale.set(1.25, 0.42, 0.62);
  const stripe = add(new THREE.BoxGeometry(2.6, 0.16, 1.93), white, -0.35, 1.35, 0);
  // tail boom, fin, stabiliser
  const boom = add(new THREE.CylinderGeometry(0.13, 0.3, 4.2, 12), red, -3.7, 1.85, 0); boom.rotation.z = Math.PI / 2 - 0.05;
  const fin = add(new THREE.BoxGeometry(0.9, 1.3, 0.08), red, -5.65, 2.35, 0); fin.rotation.z = -0.45;
  add(new THREE.BoxGeometry(0.5, 0.05, 1.5), white, -4.9, 1.95, 0);
  // skids
  for (const s of [-1, 1]) {
    const skid = add(new THREE.CylinderGeometry(0.05, 0.05, 3.4, 8), dark, 0.1, 0.07, s * 1.05); skid.rotation.z = Math.PI / 2;
    for (const x of [-0.75, 0.85]) { const strut = add(new THREE.CylinderGeometry(0.04, 0.04, 0.95, 6), dark, x, 0.5, s * 0.88); strut.rotation.x = -s * 0.38; }
  }
  // main rotor
  add(new THREE.CylinderGeometry(0.09, 0.11, 0.55, 10), dark, -0.3, 2.75, 0);
  const rotor = new THREE.Group(); rotor.position.set(-0.3, 3.05, 0); body.add(rotor);
  for (let k = 0; k < 2; k++) { const b = new THREE.Mesh(new THREE.BoxGeometry(9.6, 0.04, 0.3), dark); b.rotation.y = k * Math.PI / 2; rotor.add(b); }
  const disc = new THREE.Mesh(new THREE.CircleGeometry(4.8, 40), new THREE.MeshBasicMaterial({ color: 0x20242a, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
  disc.rotation.x = -Math.PI / 2; rotor.add(disc);
  const tail = new THREE.Group(); tail.position.set(-5.75, 2.5, 0.16); body.add(tail);
  tail.add(new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.16, 0.03), dark), (() => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.5, 0.03), dark); return m; })());
  g.traverse(o => { if (o.isMesh && o !== disc) { o.castShadow = true; o.receiveShadow = true; } });
  g.userData = { body, rotor, tail, disc };
  return g;
}

export class Heli {
  constructor(x, z, yaw) {
    this.mesh = buildHeliMesh(); this.mesh.rotation.order = 'YXZ';
    this.home = { x, z, yaw }; this.spin = 0; this.rotorSpeed = 0; this.pitch = 0; this.roll = 0;
    this.reset();
  }
  reset() { Object.assign(this, { x: this.home.x, z: this.home.z, y: 0, yaw: this.home.yaw, vx: 0, vz: 0, vy: 0 }); this.sync(0); }
  get speed() { return Math.hypot(this.vx, this.vz); }
  get landed() { return this.y < 0.05; }

  // input: fwd -1..1, turn -1..1, lift -1..1; `active` false = engine off (parked)
  step(dt, input, active, limit) {
    const target = active ? 1 : 0; this.rotorSpeed += (target - this.rotorSpeed) * Math.min(1, dt * 0.9);
    if (active) {
      this.yaw += input.turn * 1.5 * dt;
      const fx = Math.cos(this.yaw), fz = Math.sin(this.yaw), airborne = !this.landed;
      this.vy += ((input.lift > 0 ? 9 : input.lift < 0 ? -10 : 0) - this.vy * 1.6) * dt;
      if (airborne) {
        // thrust along the nose, and the velocity gradually swings round to where the nose points
        this.vx += fx * input.fwd * 15 * dt; this.vz += fz * input.fwd * 15 * dt;
        const sp = this.speed, along = this.vx * fx + this.vz * fz, k = Math.min(1, dt * 1.8);
        this.vx += (fx * along - this.vx) * k; this.vz += (fz * along - this.vz) * k;
        const drag = Math.exp(-0.3 * dt); this.vx *= drag; this.vz *= drag;
        if (sp > 62) { this.vx *= 62 / sp; this.vz *= 62 / sp; }
      } else { this.vx = 0; this.vz = 0; }
      this.x += this.vx * dt; this.z += this.vz * dt; this.y += this.vy * dt;
      if (this.y <= 0) { this.y = 0; if (this.vy < 0) this.vy = 0; }
      if (this.y > 400) { this.y = 400; this.vy = Math.min(0, this.vy); }
      this.x = THREE.MathUtils.clamp(this.x, -limit, limit); this.z = THREE.MathUtils.clamp(this.z, -limit, limit);
      const tp = airborne ? -input.fwd * 0.22 : 0, tr = airborne ? input.turn * Math.min(0.4, 0.12 + this.speed * 0.012) : 0;
      this.pitch += (tp - this.pitch) * Math.min(1, dt * 3); this.roll += (tr - this.roll) * Math.min(1, dt * 3);
    }
    this.sync(dt);
  }
  sync(dt) {
    const U = this.mesh.userData; this.spin += dt * this.rotorSpeed * 38;
    U.rotor.rotation.y = this.spin; U.tail.rotation.z = this.spin * 2.3; U.disc.material.opacity = this.rotorSpeed * 0.16;
    this.mesh.position.set(this.x, this.y, this.z); this.mesh.rotation.y = -this.yaw; this.mesh.rotation.z = this.pitch; this.mesh.rotation.x = this.roll;
  }
}
