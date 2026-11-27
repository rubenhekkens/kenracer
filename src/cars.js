// The collection. Cars 01-10 form a ladder: beating `target` (lap time in seconds) in one car unlocks
// the next. Targets come from scripts/lap-estimate.mjs: 1:20 for the fastest ladder car, the rest scaled by pace,
// then eased for the early cars: +25% for car 01, shrinking step by step to +0% for car 09.
// Cars 90-94 are hidden in the shed with the open door at Aan het Broek 7 and unlock when found.
// Each car uses an exported GLB from public/models (front: 1 if the nose points along +Z, -1 if along -Z);
// if the file is missing the simple parametric body is used instead.
//   L/W/H/wb in metres; hood / ws / rear / trunk / belt / hoodH / gc shape the fallback body; wr: wheel radius
export const CARS = [
  { no: '01', id: 'p206', file: '01_206.glb', name: 'Peugeot 206', note: 'Light, eager hatchback', target: 115, color: 0x0b0b0d, L: 3.84, W: 1.65, H: 1.43, wb: 2.44,
    hood: 0.85, ws: 0.75, rear: 0.5, trunk: 0.14, belt: 0.88, hoodH: 0.78, gc: 0.15, wr: 0.29, mass: 1020, kw: 80, cd: 0.36, grip: 1.0 },
  { no: '02', id: 'p607', file: '02_607.glb', name: 'Peugeot 607', note: 'Big, soft, fast saloon', target: 103, color: 0x0b0b0d, L: 4.87, W: 1.83, H: 1.46, wb: 2.80,
    hood: 1.15, ws: 0.9, rear: 0.8, trunk: 0.85, belt: 0.92, hoodH: 0.82, gc: 0.15, wr: 0.32, mass: 1620, kw: 152, cd: 0.4, grip: 0.97 },
  { no: '03', id: 'a4b9', file: '03_audi.glb', name: 'Audi A4 (B9)', note: 'Quick and planted', target: 93, color: 0xb9bdc2, metal: 0.85, L: 4.73, W: 1.84, H: 1.43, wb: 2.82,
    hood: 1.15, ws: 0.9, rear: 0.85, trunk: 0.72, belt: 0.93, hoodH: 0.82, gc: 0.14, wr: 0.33, mass: 1500, kw: 185, cd: 0.36, grip: 1.07 },
  { no: '04', id: 'mini', file: '04_mini.glb', name: 'Mini (classic)', note: 'Tiny, featherweight, go-kart steering', target: 113, color: 0xf2f1ea, L: 3.05, W: 1.41, H: 1.35, wb: 2.04,
    hood: 0.62, ws: 0.36, rear: 0.3, trunk: 0.24, belt: 0.82, hoodH: 0.74, gc: 0.13, wr: 0.25, roundLights: true, chrome: true, mass: 660, kw: 46, cd: 0.42, grip: 1.02 },
  { no: '05', id: 'nemo', file: '05_nemo.glb', patches: [{ y: 0.85, z: 0, w: 0.66, h: 0.21 }] /* covers a second number plate in the export */, name: 'Citroën Nemo', note: 'Small van: tall, slow, tips into corners', target: 118, color: 0xf0f0ec, L: 3.86, W: 1.72, H: 1.72, wb: 2.51,
    hood: 0.62, ws: 0.62, rear: 0.06, trunk: 0.02, belt: 1.04, hoodH: 0.96, gc: 0.16, wr: 0.3, van: true, tallTail: true, blackBumpers: true, mass: 1160, kw: 55, cd: 0.62, grip: 0.9 },
  { no: '06', id: 'def110', file: '06_defender.glb', name: 'Land Rover Defender 110', note: 'Slow on tarmac, shrugs off grass and ditches', target: 113, color: 0x4d7257, roof: 0xe9e7df, L: 4.6, W: 1.79, H: 2.03, wb: 2.79,
    hood: 1.08, ws: 0.14, rear: 0.03, trunk: 0.02, belt: 1.22, hoodH: 1.17, gc: 0.3, wr: 0.4, boxy: true, roundLights: true, tallTail: true, blackBumpers: true, spare: true,
    mass: 2050, kw: 90, cd: 0.95, grip: 0.86, offroadRoll: 0.35, offroadGrip: 0.22 },
  { no: '07', id: 'v60cc', file: '07_v60.glb', name: 'Volvo V60 Cross Country', note: 'Raised estate, all-wheel drive', target: 86, color: 0x8a8d86, metal: 0.6, L: 4.78, W: 1.85, H: 1.5, wb: 2.87,
    hood: 1.15, ws: 0.88, rear: 0.5, trunk: 0.08, belt: 0.99, hoodH: 0.88, gc: 0.21, wr: 0.35, cladding: true, tallTail: true, mass: 1810, kw: 184, cd: 0.42, grip: 1.03, offroadRoll: 0.65, offroadGrip: 0.1 },
  { no: '08', id: 'sciro', file: '08_scirocco.glb', name: 'Volkswagen Scirocco', note: 'Low, wide coupé', target: 84, color: 0x0b0b0d, L: 4.26, W: 1.81, H: 1.4, wb: 2.58,
    hood: 1.0, ws: 0.88, rear: 0.62, trunk: 0.14, belt: 0.94, hoodH: 0.8, gc: 0.13, wr: 0.33, mass: 1360, kw: 155, cd: 0.38, grip: 1.08 },
  { no: '09', id: 'e46', file: '09_bmw 3.glb', name: 'BMW 3-series coupé (E46)', note: 'Rear-wheel drive: the tail steps out on throttle', target: 81, color: 0x1d3466, metal: 0.6, L: 4.49, W: 1.76, H: 1.37, wb: 2.73,
    hood: 1.18, ws: 0.88, rear: 0.9, trunk: 0.66, belt: 0.88, hoodH: 0.78, gc: 0.13, wr: 0.32, mass: 1460, kw: 170, cd: 0.37, grip: 1.04, rwd: true },
  { no: '10', id: 'v850', file: '10_volvo850.glb', name: 'Volvo 850 saloon', note: 'The brick: square, stable, strong', color: 0x6e1418, L: 4.66, W: 1.76, H: 1.42, wb: 2.66,
    hood: 1.12, ws: 0.62, rear: 0.45, trunk: 0.95, belt: 0.92, hoodH: 0.84, gc: 0.15, wr: 0.31, boxy: true, tallTail: true, blackBumpers: true, mass: 1420, kw: 142, cd: 0.44, grip: 0.98 },
  // ---- hidden cars
  { no: '90', id: 's90', file: '90_bmw mayda.glb', secret: true, name: 'BMW 1-series (Mayda)', note: 'Compact, rear-wheel drive and lively', color: 0xb9bdc2, metal: 0.8, L: 4.33, W: 1.77, H: 1.42, wb: 2.69,
    hood: 1.1, ws: 0.8, rear: 0.5, trunk: 0.14, belt: 0.9, hoodH: 0.8, gc: 0.14, wr: 0.32, mass: 1400, kw: 130, cd: 0.38, grip: 1.03, rwd: true },
  { no: '91', id: 's91', file: '91_unimog.glb', secret: true, uniform: true, name: 'Unimog', note: 'Huge, slow and unstoppable off-road', color: 0x3f5d3a, L: 5.1, W: 2.55, H: 2.9, wb: 3.0,
    hood: 1.2, ws: 0.2, rear: 0.05, trunk: 0.05, belt: 1.75, hoodH: 1.6, gc: 0.45, wr: 0.56, boxy: true, van: true, blackBumpers: true, mass: 5200, kw: 150, cd: 1.7, grip: 0.84, offroadRoll: 0.2, offroadGrip: 0.3 },
  { no: '92', id: 's92', file: '92_rocks.glb', secret: true, uniform: true, name: 'Rocks', note: 'Tiny electric cube, limited to 45 km/h', color: 0x5d6a70, L: 2.41, W: 1.54, H: 1.47, wb: 1.73,
    hood: 0.3, ws: 0.4, rear: 0.4, trunk: 0.3, belt: 0.85, hoodH: 0.8, gc: 0.14, wr: 0.25, boxy: true, mass: 480, kw: 9, cd: 0.5, grip: 0.95, vmax: 12.5 },
  { no: '93', id: 's93', file: '93_ioniq5.glb', secret: true, name: 'Hyundai Ioniq 5', note: 'Electric: instant shove off the line', color: 0xbfc4c0, metal: 0.7, L: 4.64, W: 1.89, H: 1.61, wb: 3.0,
    hood: 1.0, ws: 0.9, rear: 0.6, trunk: 0.15, belt: 1.02, hoodH: 0.9, gc: 0.16, wr: 0.36, mass: 2020, kw: 225, cd: 0.4, grip: 1.05, electric: true },
  { no: '94', id: 's94', file: '94_citroen ice cream.glb', secret: true, uniform: true, name: 'Citroën ice-cream van', note: 'Very slow. Very popular.', color: 0xf0e6c8, L: 4.3, W: 2.97, H: 2.5, wb: 2.5,
    hood: 0.5, ws: 0.3, rear: 0.05, trunk: 0.05, belt: 1.3, hoodH: 1.2, gc: 0.2, wr: 0.33, boxy: true, van: true, mass: 1750, kw: 38, cd: 1.2, grip: 0.85 },
];
export const HELI = { no: 'H', id: 'heli', name: 'Helicopter', note: 'Fly over the whole map. Land and press F to get back in the car.', heli: true };
export const ITEMS = [...CARS, HELI];
// top speed where power = drag (km/h), for the garage screen
export const topSpeed = c => c.vmax ? c.vmax * 3.6 : Math.cbrt(c.kw * 1000 * 0.9 / c.cd) * 3.6;
// what has to be done to unlock an entry
export function unlockHint(item, fmt) {
  if (item.heli || item.secret) return 'Hidden somewhere on the map';
  const i = CARS.indexOf(item); if (i <= 0) return '';
  const prev = CARS[i - 1]; return `Lap under ${fmt(prev.target)} in the ${prev.name}`;
}
