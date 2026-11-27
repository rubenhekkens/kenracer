import * as THREE from 'three';
import { buildWorld, SUN_DIR, SURF } from './world.js';
import { Car, buildCarMesh } from './car.js';
import { CARS, HELI, ITEMS, topSpeed, unlockHint } from './cars.js';
import { loadCarModel } from './carmodel.js';
import { Heli, buildHeliMesh } from './heli.js';
import { buildDogs, buildCows, buildSheep } from './animals.js';

const $ = id => document.getElementById(id);
const renderer = new THREE.WebGLRenderer({ canvas: $('gl'), antialias: true, powerPreference: 'high-performance' });
const isTouch = matchMedia('(pointer: coarse)').matches || new URLSearchParams(location.search).has('touch'); // add ?touch to the address to force the on-screen controls
if (isTouch) document.body.classList.add('touch');
renderer.setPixelRatio(Math.min(devicePixelRatio, isTouch ? 1.25 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.7;
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.3, 26000);
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });

const world = await buildWorld(scene, renderer, p => { $('bar').firstElementChild.style.width = `${Math.round(p * 100)}%`; }, { lowMem: isTouch });
const { track } = world, NT = track.length, W = world.manifest;
const headingAt = i => { const a = track[(i - 1 + NT) % NT], b = track[(i + 2) % NT]; return Math.atan2(b.y - a.y, b.x - a.x); };
// positions surveyed on the 6 cm aerial crops (pixel -> world), same convention as scripts/build-data.mjs
const rd = (x, y) => ({ x: x - W.center[0], z: -(y - W.center[1]) });
const A7 = (px, py) => rd(189279.5 + (px - 750) * 0.06, 364179.8 - (py - 750) * 0.06);
const A5 = (px, py) => rd(189403.5 + (px - 750) * 0.06, 363837 - (py - 750) * 0.06);
const M16 = (px, py) => rd(189313.3 + (px - 750) * 0.06, 363317.2 - (py - 750) * 0.06);

// ---------------------------------------------------------------- progress (what has been unlocked)
// Each player has a saved profile in this browser: unlocked cars, best laps and the last car used.
const players = JSON.parse(localStorage.getItem('kenracer.players') ?? '{}');
const savePlayers = () => localStorage.setItem('kenracer.players', JSON.stringify(players));
function askName() {
  return new Promise(resolve => {
    const box = $('who'), inp = $('whoName'), names = Object.keys(players);
    $('loading').style.display = 'none'; box.style.display = 'flex';
    $('whoList').innerHTML = names.length ? '<span>or continue as</span>' + names.map(n => `<button data-n="${n.replace(/"/g, '&quot;')}">${n.replace(/</g, '&lt;')} · ${new Set(['p206', ...(players[n].unlocked ?? [])]).size} unlocked</button>`).join('') : '';
    const done = n => { n = n.trim().slice(0, 16); if (!n) { inp.focus(); return; } box.style.display = 'none'; resolve(n); };
    $('whoGo').onclick = () => done(inp.value); inp.onkeydown = e => { if (e.key === 'Enter') done(inp.value); };
    $('whoList').onclick = e => { const b = e.target.closest('button'); if (b) done(b.dataset.n); };
    // reset: wipes every saved player on this device (asks twice)
    const rs = $('whoReset'); rs.style.display = names.length ? '' : 'none';
    rs.onclick = () => { if (rs.dataset.sure) { Object.keys(localStorage).filter(k => k.startsWith('kenracer.')).forEach(k => localStorage.removeItem(k)); location.reload(); } else { rs.dataset.sure = '1'; rs.textContent = 'Tap again to delete all players and progress'; rs.style.opacity = 1; } };
    if (!isTouch) inp.focus();
  });
}
let playerName = localStorage.getItem('kenracer.player');
if (!playerName || !players[playerName]) playerName = await askName();
if (!players[playerName]) {
  players[playerName] = { unlocked: [], best: {}, car: null };
  if (Object.keys(players).length === 1) { // first player on this device: carry over progress saved before names existed
    const me0 = players[playerName]; me0.unlocked = JSON.parse(localStorage.getItem('kenracer.unlocked') ?? '[]'); me0.car = localStorage.getItem('kenracer.car');
    for (const c of CARS) { const b = parseFloat(localStorage.getItem(`kenracer.best.${c.id}`) ?? ''); if (b) me0.best[c.id] = b; }
  }
}
localStorage.setItem('kenracer.player', playerName); savePlayers();
const me = players[playerName];
const progress = {
  ids: new Set(['p206', ...(me.unlocked ?? [])]),
  has(id) { return this.ids.has(id); },
  unlock(id) { if (this.ids.has(id)) return false; this.ids.add(id); me.unlocked = [...this.ids]; savePlayers(); return true; },
};
const fmt = t => t == null ? '—' : `${Math.floor(t / 60)}:${(t % 60).toFixed(3).padStart(6, '0')}`;
const fmtS = t => `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}`;
function flash(text, ms = 1400, color = '#fff') { const m = $('msg'); m.textContent = text; m.style.color = color; m.style.opacity = 1; clearTimeout(flash.t); flash.t = setTimeout(() => { m.style.opacity = 0; }, ms); }
function award(item) {
  if (!progress.unlock(item.id)) return false;
  flash(`UNLOCKED: ${item.name}`, 4200, '#ffd54a'); [660, 880, 1100, 1320].forEach((f, i) => setTimeout(() => audio.beep(f, 0.22), i * 130));
  return true;
}

// ---------------------------------------------------------------- vehicles
const saved = CARS.find(c => c.id === me.car);
const car = new Car(world.surfaceAt, saved && progress.has(saved.id) ? saved : CARS[0]); car.depthAt = world.depthAt; scene.add(car.mesh);
// helicopter on the lawn behind Mennesweg 16
const pad = M16(1235, 640), heli = new Heli(pad.x, pad.z, -0.6); scene.add(heli.mesh);
{
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#5b5e60'; g.beginPath(); g.arc(128, 128, 126, 0, 7); g.fill(); g.strokeStyle = '#f4f4f0'; g.lineWidth = 9; g.beginPath(); g.arc(128, 128, 112, 0, 7); g.stroke();
  g.fillStyle = '#f4f4f0'; g.font = '700 150px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('H', 128, 138);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.CircleGeometry(6, 40), new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
  m.rotation.x = -Math.PI / 2; m.position.set(pad.x, 0.04, pad.z); m.receiveShadow = true; scene.add(m);
}
// the five hidden cars, parked in the shed with the open door
const parked = [];
{
  const G = W.garages?.[0];
  if (G) {
    const at = (t, s) => ({ x: G.x - G.nx * t + G.dx * s, z: G.z - G.nz * t + G.dz * s }), out = Math.atan2(G.nz, G.nx);
    const slots = { s92: [G.depth - 2.2, -4.2], s90: [G.depth - 2.6, 0], s93: [G.depth - 3.1, 4.4], s91: [G.depth / 2 + 0.6, -9.6], s94: [G.depth / 2 + 0.6, 9.8] };
    for (const spec of CARS.filter(c => c.secret)) {
      const [t, s] = slots[spec.id], p = at(t, s), holder = new THREE.Group(); holder.position.set(p.x, 0, p.z); holder.rotation.y = -out; scene.add(holder);
      let model = buildCarMesh(spec); holder.add(model);
      loadCarModel(spec).then(m => { holder.remove(model); model = m; holder.add(m); }).catch(() => {});
      parked.push({ spec, holder, x: p.x, z: p.z, r: Math.max(1.1, spec.L * 0.4) });
    }
  }
}
// animals
const lawns = [{ ...A7(900, 620), r: 8 }, { ...A7(1010, 1040), r: 9 }, { ...A7(330, 930), r: 8 }];
const dogs = buildDogs(scene, lawns, (x, z) => { const s = world.surfaceAt(x, z); return s === SURF.BUILDING || s === SURF.TREE; });
const meadow = A5(250, 1225), cows = buildCows(scene, { x: meadow.x, z: meadow.z, ux: 1, uz: 0, len: 54, vx: 0, vz: 1, wid: 42 }, 34, (x, z) => world.surfaceAt(x, z) === SURF.GRASS && world.depthAt(x, z) < 0.15);
// sheep in the meadow north of Aan het Broek 7 (on your right when you face the house from the road), beyond the tall hedge
const fold = A7(120, -150), sheep = buildSheep(scene, { x: fold.x, z: fold.z, ux: 1, uz: 0, len: 47, vx: 0, vz: 1, wid: 33 }, 30, (x, z) => world.surfaceAt(x, z) === SURF.GRASS && world.depthAt(x, z) < 0.15);
const refreshObstacles = () => { car.obstacles = [...cows.obstacles, ...sheep.obstacles, ...parked.filter(p => p.holder.visible).map(p => ({ x: p.x, z: p.z, r: p.r }))]; };

// ---------------------------------------------------------------- input
const keys = new Set();
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  if (state === 'select') { if (!e.repeat) { if (e.code === 'ArrowLeft' || e.code === 'KeyA') pickCar(-1); if (e.code === 'ArrowRight' || e.code === 'KeyD') pickCar(1); if (e.code === 'Enter' || e.code === 'Space') startRace(); } audio.start(); return; }
  if (!e.repeat) {
    if (e.code === 'KeyC') camMode = (camMode + 1) % 3; if (e.code === 'KeyM') audio.toggle(); if (e.code === 'KeyV') openGarage();
    if (e.code === 'KeyR' && mode === 'car') resetToTrack(); if (e.code === 'KeyF') toggleHeli();
  }
  keys.add(e.code); audio.start();
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
const input = { throttle: 0, brake: 0, steer: 0, handbrake: false }, idle = { throttle: 0, brake: 0, steer: 0, handbrake: true }, hInput = { fwd: 0, turn: 0, lift: 0 };
function readInput(dt) {
  const k = c => keys.has(c), padIn = navigator.getGamepads?.()[0];
  let th = k('KeyW') || k('ArrowUp') ? 1 : 0, br = k('KeyS') || k('ArrowDown') ? 1 : 0, st = (k('KeyD') || k('ArrowRight') ? 1 : 0) - (k('KeyA') || k('ArrowLeft') ? 1 : 0), hb = k('Space');
  if (padIn) { th = Math.max(th, padIn.buttons[7]?.value ?? 0); br = Math.max(br, padIn.buttons[6]?.value ?? 0); if (Math.abs(padIn.axes[0]) > 0.08) st = padIn.axes[0]; hb ||= padIn.buttons[0]?.pressed; }
  hInput.fwd = th - br; hInput.turn = st; hInput.lift = (k('Space') ? 1 : 0) - (k('ShiftLeft') || k('ShiftRight') || k('KeyX') ? 1 : 0);
  if (padIn) hInput.lift = hInput.lift || ((padIn.buttons[3]?.pressed ? 1 : 0) - (padIn.buttons[1]?.pressed ? 1 : 0));
  if (state === 'countdown' || state === 'select') { th = 0; br = 0; hb = true; if (state === 'select') st = 0; hInput.fwd = hInput.turn = hInput.lift = 0; }
  input.throttle = th; input.brake = br; input.handbrake = hb;
  input.steer += THREE.MathUtils.clamp(st - input.steer, -dt * 5, dt * 5);
}

// ---------------------------------------------------------------- race state
let state = 'countdown', mode = 'car', countdown = 3.2, lapStart = 0, lapTime = 0, lap = 0, lastLap = null, raceClock = 0;
let best = me.best[car.spec.id] ?? null;
let trackIdx = 0, nextCp = 0, wrongWay = 0, camMode = 0, dist0 = 0;
const cps = [...world.checkpoints.map(c => c.idx), 0]; // last "checkpoint" is the finish line
const nextInLadder = () => { const n = CARS[CARS.indexOf(car.spec) + 1]; return car.spec.target && n && !n.secret ? n : null; };
function nearestTrackIdx(full) {
  let bi = trackIdx, bd = Infinity; const range = full ? NT : 40;
  for (let o = -range; o <= range; o++) { const i = (trackIdx + o + NT) % NT, d = (track[i].x - car.x) ** 2 + (track[i].y - car.z) ** 2; if (d < bd) { bd = d; bi = i; } }
  return [bi, Math.sqrt(bd)];
}
function resetToTrack() { const [i] = nearestTrackIdx(true); trackIdx = i; car.place(track[i].x, track[i].y, headingAt(i)); }
function restart() {
  car.place(track[NT - 6].x, track[NT - 6].y, headingAt(NT - 6)); trackIdx = NT - 6; nextCp = cps.length - 1;
  state = 'countdown'; countdown = 3.2; lap = 0; lapTime = 0;
}
function updateRace(dt) {
  raceClock += dt;
  if (state === 'select') return;
  if (state === 'countdown') {
    const before = Math.ceil(countdown); countdown -= dt; const now = Math.ceil(countdown);
    if (now !== before || !$('msg').textContent) { if (now > 0) flash(String(now), 900); audio.beep(now > 0 ? 440 : 880, now > 0 ? 0.12 : 0.4); }
    if (countdown <= 0) { state = 'racing'; flash('GO!', 900, '#7dff7a'); }
    return;
  }
  const [i, dist] = nearestTrackIdx(dist0 > 60); dist0 = dist;
  const delta = ((i - trackIdx + NT * 1.5) % NT) - NT / 2;
  // wrong-way detection: moving backwards along the circuit while near it
  const th = headingAt(i), along = car.vx * Math.cos(th) + car.vz * Math.sin(th);
  wrongWay = along < -3 && dist < 25 ? wrongWay + dt : 0;
  if (wrongWay > 1.5) flash('WRONG WAY', 400, '#ff5a4d');
  // checkpoint passing: did we move forward across the next checkpoint index?
  const cp = cps[nextCp], rel = ((cp - trackIdx + NT) % NT);
  if (delta > 0 && delta < 30 && rel < delta + 1 && rel >= 0 && dist < 22) {
    if (nextCp === cps.length - 1) {
      if (lap > 0) {
        lastLap = raceClock - lapStart;
        const isBest = !best || lastLap < best; if (isBest) { best = lastLap; me.best[car.spec.id] = best; savePlayers(); }
        const next = nextInLadder();
        if (!(next && lastLap <= car.spec.target && award(next))) flash(isBest ? `BEST LAP ${fmt(lastLap)}` : fmt(lastLap), isBest ? 2600 : 2000, isBest ? '#ffd54a' : '#fff');
      }
      lap++; lapStart = raceClock; audio.beep(880, 0.25);
    } else { audio.beep(660, 0.08); }
    nextCp = (nextCp + 1) % cps.length;
  }
  trackIdx = i;
  lapTime = lap > 0 ? raceClock - lapStart : 0;
  world.checkpoints.forEach((c, n) => { c.mat.emissiveIntensity = n === nextCp ? 2.6 + Math.sin(raceClock * 8) : 0.25; c.mat.emissive.setHex(n === nextCp ? 0x3dff6e : 0xffa514); });
}
// things to find while driving around: the hidden cars in the shed and the helicopter
let promptT = 0;
function explore(dt) {
  if (state !== 'racing' || mode !== 'car') return;
  for (const p of parked) if (p.holder.visible && !progress.has(p.spec.id) && Math.hypot(car.x - p.x, car.z - p.z) < p.r + 2.4) award(p.spec);
  const dh = Math.hypot(car.x - heli.x, car.z - heli.z);
  if (dh < 9) { if (!award(HELI) && (promptT -= dt) <= 0) { flash(isTouch ? 'Tap the helicopter button to fly' : 'Press F to fly', 1200, '#9fd8ff'); promptT = 2.5; } }
}
function toggleHeli() {
  if (state !== 'racing') return;
  if (mode === 'car') { if (Math.hypot(car.x - heli.x, car.z - heli.z) < 10) enterHeli(); }
  else if (!heli.landed || heli.speed > 2) flash(isTouch ? 'Land first: hold ▼' : 'Land first: hold Shift', 1500, '#9fd8ff');
  else { // the car is waiting next to wherever you land
    const sx = heli.x - Math.sin(heli.yaw) * 5.5, sz = heli.z + Math.cos(heli.yaw) * 5.5, free = !car.solid(sx, sz);
    car.place(free ? sx : heli.x + Math.sin(heli.yaw) * 5.5, free ? sz : heli.z - Math.cos(heli.yaw) * 5.5, heli.yaw);
    mode = 'car'; trackIdx = nearestTrackIdx(true)[0]; nextCp = cps.length - 1; lap = 0; lapTime = 0; camHeading = car.h; flash('Back in the car', 1200);
  }
}
function enterHeli() { mode = 'heli'; camHeading = heli.yaw; keys.delete('Space'); flash(isTouch ? '▲ up · ▼ down · land and tap the helicopter to get out' : 'Space up · Shift down · F to get out', 3500, '#9fd8ff'); }

// ---------------------------------------------------------------- garage / collection screen
let sel = Math.max(0, ITEMS.findIndex(c => c.id === car.spec.id));
const thumbs = new Map();
const thumbRT = new THREE.WebGLRenderTarget(480, 300), thumbScene = new THREE.Scene(), thumbCam = new THREE.PerspectiveCamera(28, 1.6, 0.1, 80);
thumbScene.add(new THREE.HemisphereLight(0xffffff, 0x777777, 2.2)); { const d = new THREE.DirectionalLight(0xffffff, 3); d.position.set(3, 6, 4); thumbScene.add(d); }
async function makeThumb(item) {
  if (thumbs.has(item.id)) return thumbs.get(item.id);
  const obj = item.heli ? buildHeliMesh() : await loadCarModel(item).catch(() => buildCarMesh(item));
  const size = item.heli ? 8.5 : item.L, mid = item.heli ? -1.4 : 0;
  thumbScene.environment = scene.environment; thumbScene.add(obj);
  thumbCam.position.set(mid + size * 1.25, size * 0.55, size * 1.35); thumbCam.lookAt(mid, (item.heli ? 3 : item.H) * 0.42, 0);
  const prev = new THREE.Color(); renderer.getClearColor(prev); const prevA = renderer.getClearAlpha();
  renderer.setRenderTarget(thumbRT); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(thumbScene, thumbCam);
  const px = new Uint8Array(480 * 300 * 4); renderer.readRenderTargetPixels(thumbRT, 0, 0, 480, 300, px);
  renderer.setRenderTarget(null); renderer.setClearColor(prev, prevA); thumbScene.remove(obj);
  const cv = document.createElement('canvas'); cv.width = 480; cv.height = 300; const ctx = cv.getContext('2d'), img = ctx.createImageData(480, 300);
  for (let y = 0; y < 300; y++) for (let x = 0; x < 480; x++) { const s = ((299 - y) * 480 + x) * 4, d = (y * 480 + x) * 4; for (let k = 0; k < 3; k++) img.data[d + k] = 255 * Math.pow(Math.min(1, px[s + k] / 255 * 0.9), 1 / 2.2); img.data[d + 3] = px[s + 3]; }
  ctx.putImageData(img, 0, 0); const url = cv.toDataURL(); thumbs.set(item.id, url); return url;
}
const statBar = (label, v, text) => `<div class="stat"><span>${label}</span><i><b style="width:${Math.round(Math.min(1, Math.max(0.04, v)) * 100)}%"></b></i><em>${text}</em></div>`;
function drawGrid() {
  $('gCount').textContent = `${ITEMS.filter(c => progress.has(c.id)).length} / ${ITEMS.length}`; $('gWho').textContent = playerName;
  $('gGrid').innerHTML = ITEMS.map((c, i) => { const open = progress.has(c.id);
    return `<button class="tile${open ? '' : ' locked'}${i === sel ? ' on' : ''}" data-i="${i}">${open ? `<img data-id="${c.id}" alt="">` : '<b>?</b>'}<small>${c.no}</small></button>`; }).join('');
  for (const im of $('gGrid').querySelectorAll('img')) makeThumb(ITEMS.find(c => c.id === im.dataset.id)).then(u => { im.src = u; });
}
function showCar() {
  const c = ITEMS[sel], open = progress.has(c.id);
  $('gName').textContent = open ? c.name : '???'; $('gNote').textContent = open ? c.note : unlockHint(c, fmtS);
  $('gStats').innerHTML = !open || c.heli ? '' : statBar('Power', c.kw / 230, `${Math.round(c.kw * 1.36)} hp`) + statBar('Weight', c.mass / 2600, `${c.mass} kg`) + statBar('Top speed', topSpeed(c) / 270, `${Math.round(topSpeed(c))} km/h`)
    + statBar('Grip', (c.grip - 0.8) / 0.3, c.grip.toFixed(2)) + statBar('Off-road', 1 - (c.offroadRoll ?? 1) + 0.12, c.offroadRoll ? (c.offroadRoll < 0.5 ? 'excellent' : 'good') : 'poor');
  const b = me.best[c.id], next = CARS[CARS.indexOf(c) + 1];
  $('gBest').textContent = !open || c.heli ? '' : (b ? `Best lap ${fmt(b)}` : 'No lap set yet') + (c.target && next && !next.secret ? ` · next car at ${fmtS(c.target)}${progress.has(next.id) ? ' ✓' : ''}` : '');
  $('gGo').textContent = c.heli ? 'FLY' : 'RACE'; $('gGo').disabled = !open; $('gGo').style.opacity = open ? 1 : 0.35;
  for (const t of $('gGrid').children) t.classList.toggle('on', +t.dataset.i === sel);
}
function select(i) {
  sel = i; const c = ITEMS[sel];
  if (progress.has(c.id) && !c.heli && car.spec !== c) { car.setSpec(c); parked.forEach(p => { p.holder.visible = p.spec !== c; }); refreshObstacles(); }
  showCar();
}
function pickCar(d) { let i = sel; do { i = (i + d + ITEMS.length) % ITEMS.length; } while (!progress.has(ITEMS[i].id) && i !== sel); select(i); }
function openGarage() {
  mode = 'car'; car.place(track[NT - 6].x, track[NT - 6].y, headingAt(NT - 6)); trackIdx = NT - 6; heli.reset();
  if (ITEMS[sel].heli || !progress.has(ITEMS[sel].id)) sel = ITEMS.indexOf(car.spec);
  state = 'select'; $('garage').style.display = 'flex'; $('msg').style.opacity = 0; drawGrid(); showCar();
}
function startRace() {
  const c = ITEMS[sel]; if (!progress.has(c.id)) return;
  $('garage').style.display = 'none';
  if (c.heli) { state = 'racing'; lap = 0; lapTime = 0; nextCp = cps.length - 1; enterHeli(); return; }
  me.car = car.spec.id; savePlayers(); best = me.best[car.spec.id] ?? null; lastLap = null;
  restart(); camHeading = car.h; updateCamera(0.016, true);
}
$('gGrid').onclick = e => { const t = e.target.closest('.tile'); if (t) select(+t.dataset.i); };
$('gGo').onclick = () => { audio.start(); startRace(); };
$('gSwitch').onclick = () => { localStorage.removeItem('kenracer.player'); location.reload(); };

// ---------------------------------------------------------------- camera
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3(), tmp = new THREE.Vector3();
let camHeading = 0, shake = 0, orbit = 2.2;
function updateCamera(dt, snap) {
  const S = car.spec, flying = mode === 'heli', fx = flying ? heli.x : car.x, fz = flying ? heli.z : car.z;
  const speed = flying ? heli.speed : car.speed, h = flying ? heli.yaw : car.h, f = new THREE.Vector3(Math.cos(h), 0, Math.sin(h));
  if (state === 'select') { // slow orbit around the selected vehicle in the collection screen
    const onHeli = ITEMS[sel].heli, ox = onHeli ? heli.x : car.x, oz = onHeli ? heli.z : car.z, d = onHeli ? 17 : 6.2 + S.L * 1.05;
    orbit += dt * 0.5; const oa = onHeli ? orbit * 0.7 : car.h - Math.PI / 2 + Math.sin(orbit) * 1.15; // sweep the open side of the lane, away from the roadside trees
    camera.position.set(ox + Math.cos(oa) * d, onHeli ? 4.5 : 1.3 + S.H * 0.6, oz + Math.sin(oa) * d); camLook.set(ox, onHeli ? -2.5 : -0.9, oz); // look low so it sits above the panel
    camera.fov = 42; camPos.copy(camera.position);
  } else if (flying) {
    camHeading += Math.atan2(Math.sin(h - camHeading), Math.cos(h - camHeading)) * Math.min(1, dt * (snap ? 1e3 : 3.5));
    const back = camMode === 2 ? 46 : camMode === 1 ? 9 : 17, up = camMode === 2 ? 30 : camMode === 1 ? 3.2 : 6.5;
    tmp.set(fx - Math.cos(camHeading) * back, heli.y + up, fz - Math.sin(camHeading) * back);
    camPos.lerp(tmp, snap ? 1 : Math.min(1, dt * 6)); camera.position.copy(camPos); camLook.set(fx, heli.y + 1.8, fz).addScaledVector(f, 5);
    camera.fov = 58 + Math.min(10, speed * 0.15);
  } else if (camMode === 1) { // bonnet cam
    camera.position.set(car.x, S.H * 0.79 + car.gy, car.z).addScaledVector(f, 0.3); camLook.set(car.x, S.H * 0.7 + car.gy, car.z).addScaledVector(f, 30);
    camera.fov = 72 + Math.min(14, speed * 0.2);
  } else {
    // chase: follow the direction of travel a little (shows off slides) with a soft spring
    const travel = speed > 4 ? Math.atan2(car.vz, car.vx) : car.h;
    let target = car.h + THREE.MathUtils.clamp(Math.atan2(Math.sin(travel - car.h), Math.cos(travel - car.h)), -0.5, 0.5) * 0.5;
    if (car.forwardSpeed < -2) target = car.h;
    camHeading += Math.atan2(Math.sin(target - camHeading), Math.cos(target - camHeading)) * Math.min(1, dt * (snap ? 1e3 : 5.5));
    const back = camMode === 2 ? 26 : 4.3 + S.L * 0.55 + speed * 0.035, up = camMode === 2 ? 14 : 1.25 + S.H * 0.7;
    tmp.set(car.x - Math.cos(camHeading) * back, up, car.z - Math.sin(camHeading) * back);
    camPos.lerp(tmp, snap ? 1 : Math.min(1, dt * 9));
    camera.position.copy(camPos); camLook.set(car.x, 1.1, car.z).addScaledVector(f, 3);
    camera.fov = (camMode === 2 ? 50 : 60) + Math.min(16, speed * 0.24);
  }
  shake = flying ? 0 : Math.max(car.hit, (car.surface === SURF.GRASS ? 0.25 : 0) * Math.min(1, speed / 20));
  if (shake > 0.01) { camera.position.x += (Math.random() - 0.5) * shake * 0.12; camera.position.y += (Math.random() - 0.5) * shake * 0.12; }
  camera.lookAt(camLook); camera.updateProjectionMatrix(); world.sky.position.copy(camera.position);
  // the shadow frustum follows the vehicle
  world.sun.target.position.set(fx, 0, fz).addScaledVector(f, flying ? 0 : 35);
  world.sun.position.copy(world.sun.target.position).addScaledVector(SUN_DIR, 300);
}

// ---------------------------------------------------------------- audio (synthesised engine)
const audio = {
  ctx: null, muted: false,
  start() {
    if (this.ctx) return;
    const ctx = this.ctx = new AudioContext(), master = this.master = ctx.createGain(); master.gain.value = 0.22; master.connect(ctx.destination);
    const filter = this.filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 600; filter.connect(master);
    this.oscs = [1, 2, 0.5].map((mult, i) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = i === 2 ? 'square' : 'sawtooth'; g.gain.value = [0.5, 0.22, 0.3][i]; o.connect(g).connect(filter); o.start(); return { o, mult }; });
    const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), d = buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource(); noise.buffer = buf; noise.loop = true;
    const nf = ctx.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = 900; this.noiseGain = ctx.createGain(); this.noiseGain.gain.value = 0;
    noise.connect(nf).connect(this.noiseGain).connect(master); noise.start();
  },
  toggle() { this.muted = !this.muted; if (this.master) this.master.gain.value = this.muted ? 0 : 0.22; },
  update(rpm, throttle, tyre) {
    if (!this.ctx) return; const t = this.ctx.currentTime, f = 38 + rpm * 150;
    for (const { o, mult } of this.oscs) o.frequency.setTargetAtTime(f * mult, t, 0.04);
    this.filter.frequency.setTargetAtTime(500 + rpm * 1600 + throttle * 1400, t, 0.05);
    this.noiseGain.gain.setTargetAtTime(tyre, t, 0.08);
  },
  beep(freq, dur) {
    if (!this.ctx || this.muted) return; const o = this.ctx.createOscillator(), g = this.ctx.createGain(), t = this.ctx.currentTime;
    o.frequency.value = freq; g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); o.connect(g).connect(this.ctx.destination); o.start(); o.stop(t + dur);
  },
};
const GEAR_TOP = [0, 14, 24, 35, 47, 60, 80]; // m/s
function gearInfo(v) { let g = 1; while (g < 6 && v > GEAR_TOP[g] * 0.93) g++; return { gear: g, rpm: THREE.MathUtils.clamp((v - GEAR_TOP[g - 1] * 0.55) / (GEAR_TOP[g] - GEAR_TOP[g - 1] * 0.55), 0.08, 1) }; }

// ---------------------------------------------------------------- HUD
const map = $('map'), mctx = map.getContext('2d');
const bounds = track.reduce((b, p) => ({ x0: Math.min(b.x0, p.x), x1: Math.max(b.x1, p.x), y0: Math.min(b.y0, p.y), y1: Math.max(b.y1, p.y) }), { x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9 });
const ms = Math.min((map.width - 50) / (bounds.x1 - bounds.x0), (map.height - 50) / (bounds.y1 - bounds.y0));
const mp = (x, z) => [(x - (bounds.x0 + bounds.x1) / 2) * ms + map.width / 2, (z - (bounds.y0 + bounds.y1) / 2) * ms + map.height / 2];
function drawMap() {
  mctx.clearRect(0, 0, map.width, map.height); mctx.lineJoin = 'round';
  mctx.beginPath(); track.forEach((p, i) => { const [x, y] = mp(p.x, p.y); i ? mctx.lineTo(x, y) : mctx.moveTo(x, y); }); mctx.closePath();
  mctx.strokeStyle = 'rgba(0,0,0,.6)'; mctx.lineWidth = 11; mctx.stroke(); mctx.strokeStyle = '#f4f4f4'; mctx.lineWidth = 5; mctx.stroke();
  const [sx, sy] = mp(track[0].x, track[0].y); mctx.fillStyle = '#111'; mctx.fillRect(sx - 9, sy - 3, 18, 6); mctx.fillStyle = '#fff'; mctx.fillRect(sx - 9, sy - 3, 6, 6); mctx.fillRect(sx + 3, sy - 3, 6, 6);
  const cp = cps[nextCp], [qx, qy] = mp(track[cp].x, track[cp].y); mctx.fillStyle = '#3dff6e'; mctx.beginPath(); mctx.arc(qx, qy, 6, 0, 7); mctx.fill();
  const flying = mode === 'heli', [cx, cy] = mp(flying ? heli.x : car.x, flying ? heli.z : car.z);
  mctx.save(); mctx.translate(THREE.MathUtils.clamp(cx, 8, map.width - 8), THREE.MathUtils.clamp(cy, 8, map.height - 8)); mctx.rotate(flying ? heli.yaw : car.h); mctx.fillStyle = flying ? '#3aa0ff' : '#e3182f'; mctx.strokeStyle = '#fff'; mctx.lineWidth = 2;
  mctx.beginPath(); mctx.moveTo(12, 0); mctx.lineTo(-8, 7); mctx.lineTo(-8, -7); mctx.closePath(); mctx.fill(); mctx.stroke(); mctx.restore();
}
let roadTimer = 0;
function nearestRoad(x, z) {
  let bestN = null, bd = 18 * 18;
  for (const r of world.roadNames) for (let i = 0; i < r.pts.length - 1; i++) {
    const [ax, ay] = r.pts[i], [bx, by] = r.pts[i + 1], dx = bx - ax, dy = by - ay, t = THREE.MathUtils.clamp(((x - ax) * dx + (z - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    const d = (ax + dx * t - x) ** 2 + (ay + dy * t - z) ** 2; if (d < bd) { bd = d; bestN = r.name; }
  }
  return bestN;
}
function updateHud(dt) {
  const flying = mode === 'heli';
  if (flying) { $('kmh').textContent = Math.round(heli.speed * 3.6); $('gear').textContent = `${Math.round(heli.y)} m`; audio.update(0.12 + heli.rotorSpeed * 0.2 + Math.abs(heli.vy) * 0.02, 0.5, heli.rotorSpeed * 0.2); }
  else {
    const fs = car.forwardSpeed, g = gearInfo(Math.abs(fs));
    $('kmh').textContent = Math.round(car.speed * 3.6); $('gear').textContent = fs < -0.5 ? 'R' : car.speed < 0.3 ? 'N' : g.gear;
    const tyre = Math.min(0.5, Math.max(0, car.slip - 0.12) * 1.2 * Math.min(1, car.speed / 10)) + (car.surface === SURF.GRASS ? Math.min(0.25, car.speed / 80) : 0);
    audio.update(g.rpm, input.throttle, tyre);
  }
  $('lap').textContent = flying ? 'Flying' : fmt(lapTime); $('last').textContent = `Last ${fmt(lastLap)}`; $('best').textContent = `Best ${fmt(best)}`; $('lapn').textContent = lap ? `Lap ${lap}` : 'Out lap';
  const next = nextInLadder(); $('target').textContent = next ? (progress.has(next.id) ? `Target ${fmtS(car.spec.target)} ✓` : `Target ${fmtS(car.spec.target)} unlocks car ${next.no}`) : '';
  if ((roadTimer -= dt) <= 0) { roadTimer = 0.4; const n = flying && heli.y > 30 ? null : nearestRoad(flying ? heli.x : car.x, flying ? heli.z : car.z); $('road').textContent = n ?? ''; $('road').style.display = n ? '' : 'none'; }
  drawMap();
  if (isTouch) { // on-screen controls follow what you are driving
    $('touch').style.display = state === 'select' ? 'none' : 'block';
    $('tDown').style.display = flying ? '' : 'none'; $('tUp').textContent = flying ? '▲' : 'P';
    $('tHeli').style.display = flying || Math.hypot(car.x - heli.x, car.z - heli.z) < 10 ? '' : 'none'; $('tReset').style.display = flying ? 'none' : '';
  }
}
// ---------------------------------------------------------------- touch controls: held buttons act as keys
for (const [id, code] of [['tLeft', 'KeyA'], ['tRight', 'KeyD'], ['tGas', 'KeyW'], ['tBrake', 'KeyS'], ['tUp', 'Space'], ['tDown', 'ShiftLeft']]) {
  const el = $(id), on = e => { e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ } keys.add(code); el.classList.add('on'); audio.start(); }, off = e => { e.preventDefault(); keys.delete(code); el.classList.remove('on'); };
  el.addEventListener('pointerdown', on); for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(ev, off);
}
for (const [id, fn] of [['tCam', () => { camMode = (camMode + 1) % 3; }], ['tReset', () => { if (mode === 'car') resetToTrack(); }], ['tMenu', () => openGarage()], ['tHeli', () => toggleHeli()]])
  $(id).addEventListener('pointerdown', e => { e.preventDefault(); audio.start(); if (state !== 'select') fn(); });
addEventListener('contextmenu', e => { if (isTouch) e.preventDefault(); });

// ---------------------------------------------------------------- main loop
parked.forEach(p => { p.holder.visible = p.spec !== car.spec; }); refreshObstacles();
openGarage(); camHeading = car.h; updateCamera(0.016, true);
renderer.compile(scene, camera);
$('loading').style.opacity = 0; setTimeout(() => $('loading').remove(), 700);
let stuckT = 0, clock = 0;
function tick(dt) {
  clock += dt; readInput(dt);
  if (mode === 'heli') { car.step(dt, idle); heli.step(dt, hInput, true, W.farSize / 2 - 250); }
  else { car.step(dt, input); heli.step(dt, hInput, false, 0); updateRace(dt); explore(dt); }
  dogs.update(dt, clock, mode === 'heli' ? heli : car);
  // wedged against a tree or wall with the throttle open: remind the player of the reset key
  stuckT = mode === 'car' && state === 'racing' && input.throttle > 0.5 && car.speed < 1.2 ? stuckT + dt : 0;
  if (stuckT > 2.5) { flash('Stuck? Press R', 900, '#ffd54a'); stuckT = 1.5; }
}
window.__game = { car, heli, world, camera, scene, renderer, input, keys, parked, dogs, cows, sheep, progress, ITEMS, CARS, pad, get state() { return state; }, get mode() { return mode; }, get lap() { return lap; }, get lastLap() { return lastLap; }, get nextCp() { return nextCp; },
  tick, resetToTrack, pickCar, select, startRace, openGarage, toggleHeli, updateCamera, unlockAll(save = false) { ITEMS.forEach(c => save ? progress.unlock(c.id) : progress.ids.add(c.id)); drawGrid(); showCar(); } }; // unlockAll() lasts until reload; unlockAll(true) is saved // handy for debugging in the console
// adaptive resolution: drop to 1x pixels on slower GPUs
let fpsFrames = 0, fpsTime = 0, lowRuns = 0;
function adapt(dt) {
  fpsFrames++; fpsTime += dt;
  if (fpsTime < 3) return;
  const fps = fpsFrames / fpsTime; fpsFrames = 0; fpsTime = 0;
  lowRuns = fps < 27 ? lowRuns + 1 : 0;
  if (lowRuns >= 2 && renderer.getPixelRatio() > 1) { renderer.setPixelRatio(1); lowRuns = 0; }
}
let last = performance.now();
renderer.setAnimationLoop(now => {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  tick(dt); updateCamera(dt); updateHud(dt); world.update(camera, now / 1000); adapt(dt);
  renderer.render(scene, camera);
});
