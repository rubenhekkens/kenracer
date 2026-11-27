// Estimates each car's ideal lap (point mass on the racing line with the game's grip / power / drag numbers)
// and scales the unlock targets so the fastest ladder car gets FASTEST seconds.
import fs from 'fs';
import { CARS } from '../src/cars.js';
const FASTEST = Number(process.argv[2] ?? 80), G = 9.81;
const T = JSON.parse(fs.readFileSync('public/data/world.json')).track, n = T.length, ds = 2;
const kappa = T.map((_, i) => { const a = T[(i - 4 + n) % n], b = T[i], c = T[(i + 4) % n];
  const A = Math.hypot(b[0] - a[0], b[1] - a[1]), B = Math.hypot(c[0] - b[0], c[1] - b[1]), C = Math.hypot(c[0] - a[0], c[1] - a[1]);
  const area = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2; return 4 * area / (A * B * C || 1); });
function lap(c) {
  const mu = 1.1 * c.grip, power = c.kw * 1000 * 0.9, maxF = Math.min(c.mass * G * 0.72, c.kw * 62), top = c.vmax ?? 99;
  const vc = kappa.map(k => Math.min(top, Math.sqrt(mu * G / Math.max(k, 1e-4))));
  const acc = v => (Math.min(maxF, power / Math.max(v, 1), c.mass * G * c.grip * 0.95) - c.cd * v * v - 28 * v - c.mass * 0.1) / c.mass;
  const v = vc.slice();
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; v[j] = Math.min(v[j], Math.sqrt(Math.max(0.1, v[i] * v[i] + 2 * acc(v[i]) * ds))); }
    for (let i = n - 1; i >= 0; i--) { const j = (i + 1) % n; v[i] = Math.min(v[i], Math.sqrt(v[j] * v[j] + 2 * 1.0 * G * c.grip * ds)); }
  }
  return v.reduce((t, s) => t + ds / s, 0);
}
const ladder = CARS.filter(c => !c.secret), ideal = new Map(CARS.map(c => [c.id, lap(c)]));
const withTarget = ladder.slice(0, -1), fastest = Math.min(...withTarget.map(c => ideal.get(c.id))), k = FASTEST / fastest;
for (const c of CARS) { const t = ideal.get(c.id), tg = Math.round(t * k); console.log(c.no, c.name.padEnd(28), 'ideal', t.toFixed(1).padStart(6), ladder.includes(c) && c !== ladder.at(-1) ? `-> target ${Math.floor(tg / 60)}:${String(tg % 60).padStart(2, '0')} (${tg} s)   was ${c.target}` : ''); }
console.log('scale factor', k.toFixed(3));
