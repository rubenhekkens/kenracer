// Procedural, tileable detail textures (no external assets needed).
import * as THREE from 'three';

function hash(x, y, s) { const n = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return n - Math.floor(n); }
function vnoise(x, y, period, seed) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const w = v => ((v % period) + period) % period;
  const a = hash(w(xi), w(yi), seed), b = hash(w(xi + 1), w(yi), seed), c = hash(w(xi), w(yi + 1), seed), d = hash(w(xi + 1), w(yi + 1), seed);
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, y, period, seed, oct = 4) {
  let s = 0, a = 0.5, p = period;
  for (let i = 0; i < oct; i++) { s += a * vnoise(x * p, y * p, p, seed + i); a *= 0.5; p *= 2; }
  return s / (1 - Math.pow(0.5, oct));
}
function make(size, fn, { srgb = false, repeat = true } = {}) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d'), img = ctx.createImageData(size, size), d = img.data;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const v = fn(x / size, y / size, x, y), o = (y * size + x) * 4;
    if (typeof v === 'number') { d[o] = d[o + 1] = d[o + 2] = v * 255; } else { d[o] = v[0] * 255; d[o + 1] = v[1] * 255; d[o + 2] = v[2] * 255; }
    d[o + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  return t;
}

// All "detail" textures are multipliers centred on 0.5 (shader multiplies by 2).
export function makeTextures() {
  const grass = make(512, (u, v, x, y) => {
    const blades = fbm(u * 3, v * 14, 16, 1, 3), clumps = fbm(u, v, 6, 9, 3), speck = hash(x, y, 3);
    return THREE.MathUtils.clamp(0.5 + (blades - 0.5) * 0.55 + (clumps - 0.5) * 0.35 + (speck - 0.5) * 0.22, 0, 1);
  });
  const asphalt = make(512, (u, v, x, y) => {
    const grain = hash(x, y, 5), stones = hash(Math.floor(x / 2), Math.floor(y / 2), 8), patch = fbm(u, v, 4, 12, 3);
    return THREE.MathUtils.clamp(0.5 + (grain - 0.5) * 0.3 + (stones > 0.9 ? 0.16 : stones < 0.1 ? -0.14 : 0) + (patch - 0.5) * 0.18, 0, 1);
  });
  const pavers = make(512, (u, v, x, y) => { // herringbone-ish clinker, 8 bricks per tile
    const bw = 64, bh = 32, row = Math.floor(y / bh), xo = (x + (row % 2) * bw / 2) % bw, yo = y % bh;
    const joint = xo < 3 || yo < 3 ? -0.22 : 0, id = hash(Math.floor((x + (row % 2) * bw / 2) / bw) % 8, row % 16, 21);
    return THREE.MathUtils.clamp(0.52 + joint + (id - 0.5) * 0.22 + (hash(x, y, 2) - 0.5) * 0.12, 0, 1);
  });
  const brick = make(512, (u, v, x, y) => { // 2 m x 2 m of running-bond brickwork
    const bw = 54.6, bh = 17.07, row = Math.floor(y / bh), xs = x + (row % 2) * bw / 2, xo = xs % bw, yo = y % bh;
    if (xo < 2 || yo < 2) return [0.7, 0.68, 0.64];
    const id = hash(Math.floor(xs / bw) % 9, row % 30, 33), n = (hash(x, y, 4) - 0.5) * 0.1, k = 0.86 + (id - 0.5) * 0.17 + n;
    return [THREE.MathUtils.clamp(k, 0, 1), THREE.MathUtils.clamp(k * (0.96 + id * 0.06), 0, 1), THREE.MathUtils.clamp(k * 0.97, 0, 1)];
  }, { srgb: true });
  const cladding = make(256, (u, v, x, y) => { // corrugated sheet, ribs every ~20 cm
    const rib = Math.sin(u * Math.PI * 2 * 10), stain = fbm(u, v, 3, 44, 3);
    const k = 0.8 + rib * 0.1 + (stain - 0.5) * 0.25 - (v > 0.93 ? 0.1 : 0);
    return [k, k, k].map(c => THREE.MathUtils.clamp(c, 0, 1));
  }, { srgb: true });
  const leaves = make(256, (u, v, x, y) => {
    const a = fbm(u, v, 10, 51, 4), b = hash(x, y, 6);
    const k = THREE.MathUtils.clamp(0.74 + (a - 0.5) * 1.1 + (b - 0.5) * 0.3, 0.3, 1);
    return [k * 0.95, k, k * 0.85];
  }, { srgb: true });
  const bark = make(128, (u, v, x, y) => { const k = 0.5 + (fbm(u * 6, v, 4, 71, 3) - 0.5) * 0.8; return [k, k * 0.92, k * 0.85]; }, { srgb: true });
  return { grass, asphalt, pavers, brick, cladding, leaves, bark };
}

// Checkered banner for the start/finish gantry.
export function makeBanner(text) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#111'; g.fillRect(0, 0, 1024, 128);
  for (let i = 0; i < 64; i++) for (let j = 0; j < 2; j++) { g.fillStyle = (i + j) % 2 ? '#fff' : '#111'; g.fillRect(i * 16, j * 16, 16, 16); g.fillRect(i * 16, 96 + j * 16, 16, 16); }
  g.fillStyle = '#fff'; g.font = 'bold 52px Segoe UI, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 512, 66);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

// ---------------------------------------------------------------- alpha-tested vegetation cards
function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
// Draws on a canvas, then fills fully transparent texels with `fill` so mipmaps don't get dark fringes.
function alphaTexture(size, draw, fill) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d'); draw(g, size);
  const src = g.getImageData(0, 0, size, size).data, out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4, o = ((size - 1 - y) * size + x) * 4, a = src[i + 3];
    if (a < 8) { out[o] = fill[0]; out[o + 1] = fill[1]; out[o + 2] = fill[2]; out[o + 3] = 0; }
    else { out[o] = src[i]; out[o + 1] = src[i + 1]; out[o + 2] = src[i + 2]; out[o + 3] = a; }
  }
  const t = new THREE.DataTexture(out, size, size, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}
export function makeVegetationTextures() {
  // a spray of leaves on a twig; near-white greens so the instance colour sets the species tone
  const leafCard = alphaTexture(256, (g, s) => {
    const r = rng(7);
    g.strokeStyle = '#4a3b2a'; g.lineWidth = 2.2;
    for (let k = 0; k < 7; k++) { g.beginPath(); g.moveTo(s / 2, s / 2); g.lineTo(s / 2 + (r() - 0.5) * s * 0.85, s / 2 + (r() - 0.5) * s * 0.85); g.stroke(); }
    for (let i = 0; i < 520; i++) {
      const a = r() * 6.283, d = Math.pow(r(), 0.62) * s * 0.47, x = s / 2 + Math.cos(a) * d, y = s / 2 + Math.sin(a) * d;
      const l = 48 + r() * 42 - (i < 170 ? 22 : 0), h = 78 + r() * 34;
      g.fillStyle = `hsl(${h},${38 + r() * 22}%,${l}%)`;
      g.save(); g.translate(x, y); g.rotate(r() * 6.283); g.beginPath(); g.ellipse(0, 0, 6 + r() * 5.5, 2.8 + r() * 2.6, 0, 0, 6.283); g.fill(); g.restore();
    }
  }, [120, 150, 80]);
  // conifer bough: needles along drooping twigs
  const needleCard = alphaTexture(256, (g, s) => {
    const r = rng(19);
    for (let k = 0; k < 16; k++) {
      const a = r() * 6.283, len = s * (0.25 + r() * 0.22), cx = s / 2, cy = s / 2;
      for (let t = 0; t < 1; t += 0.035) {
        const x = cx + Math.cos(a) * len * t, y = cy + Math.sin(a) * len * t;
        g.strokeStyle = `hsl(${95 + r() * 30},${30 + r() * 20}%,${40 + r() * 38}%)`; g.lineWidth = 1.6;
        for (const sgn of [-1, 1]) { g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a + sgn * 1.1) * 13, y + Math.sin(a + sgn * 1.1) * 13); g.stroke(); }
      }
    }
  }, [70, 100, 60]);
  // tuft of grass blades growing from the bottom edge
  const grassCard = alphaTexture(128, (g, s) => {
    const r = rng(3);
    for (let i = 0; i < 46; i++) {
      const x = 8 + r() * (s - 16), h = s * (0.35 + r() * 0.62), lean = (r() - 0.5) * 30, w = 2.2 + r() * 2.4;
      const grd = g.createLinearGradient(0, s, 0, s - h); const l = 62 + r() * 28;
      grd.addColorStop(0, `hsl(${80 + r() * 20},35%,${l - 26}%)`); grd.addColorStop(1, `hsl(${70 + r() * 25},${30 + r() * 20}%,${l}%)`);
      g.fillStyle = grd; g.beginPath(); g.moveTo(x - w, s); g.quadraticCurveTo(x + lean * 0.3, s - h * 0.6, x + lean, s - h); g.quadraticCurveTo(x + lean * 0.4 + w, s - h * 0.5, x + w, s); g.closePath(); g.fill();
    }
  }, [150, 170, 100]);
  // pale, mottled bark (tinted dark for oaks, left pale for the plane trees along the lanes)
  const bark = make(256, (u, v) => {
    const patch = fbm(u * 2, v, 8, 61, 4), furrow = fbm(u * 8, v * 0.6, 12, 67, 3);
    const k = 0.76 + THREE.MathUtils.smoothstep(patch, 0.5, 0.6) * 0.16 - THREE.MathUtils.smoothstep(0.46 - patch, 0.0, 0.1) * 0.14 + (furrow - 0.5) * 0.22;
    return [k, k * 0.98, k * 0.9].map(c => THREE.MathUtils.clamp(c, 0, 1));
  }, { srgb: true });
  // concrete grass-paver strip along the asphalt edge: u = metres along the road, v = across
  const paver = (() => {
    const c = document.createElement('canvas'); c.width = 256; c.height = 128; const g = c.getContext('2d'), r = rng(5);
    g.fillStyle = '#a9a79f'; g.fillRect(0, 0, 256, 128);
    for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(${r() < 0.5 ? '70,70,66' : '205,203,196'},${0.12 + r() * 0.2})`; g.fillRect(r() * 256, r() * 128, 2, 2); }
    for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) { g.fillStyle = `hsl(${78 + r() * 20},${30 + r() * 15}%,${24 + r() * 10}%)`; g.beginPath(); g.roundRect(i * 64 + 14, j * 58 + 20, 36, 30, 7); g.fill(); }
    g.fillStyle = 'rgba(60,60,55,0.5)'; for (let i = 0; i < 4; i++) g.fillRect(i * 64, 0, 2, 128);
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
  })();
  return { leafCard, needleCard, grassCard, bark, paver };
}
