// Builds the digital-twin dataset for the area around Aan het Broek 7, Heythuysen
// from Dutch open data:
//   - PDOK Luchtfoto (aerial orthophoto, CC-BY 4.0, Beeldmateriaal Nederland)
//   - 3D BAG (LoD2.2 building models, CC-BY 4.0, 3dbag.nl / TU Delft)
//   - BGT (road / water polygons, CC0, Kadaster)
//   - AHN (height model, CC0) -> tree positions and heights
//   - OpenStreetMap (road centre lines, ODbL) -> race circuit
// Usage: node scripts/build-data.mjs
import fs from 'fs';
import path from 'path';
import proj4 from 'proj4';
import sharp from 'sharp';
import earcut from 'earcut';
import { fromArrayBuffer } from 'geotiff';

const ADDRESS = [189279.5, 364179.8];        // RD coords of Aan het Broek 7
const CENTER = [189530, 363980];             // world origin (RD)
const SIZE = 1600;                           // world is SIZE x SIZE metres
const TILES = 4, TILE = SIZE / TILES, TILE_PX = 2048;
const FAR_SIZE = 6400, FAR_PX = 2048;
const MASK_RES = 0.5, MASK_N = SIZE / MASK_RES;
const X0 = CENTER[0] - SIZE / 2, Y0 = CENTER[1] - SIZE / 2, X1 = X0 + SIZE, Y1 = Y0 + SIZE;
// Drive-in openings cut into building walls: 'at' is a point (RD) on the wall, sizes in metres.
const GARAGES = [
  { at: [189250.4, 364144.3], width: 8, height: 3.2, depth: 10, inner: 24 }, // inner: width of the drivable hall behind the door // long shed next to Aan het Broek 7
];
// Pixel coordinates below are positions in a 90 x 90 m, 6 cm/px aerial crop centred on the address point.
const A7 = p => [189279.5 + (p[0] - 750) * 0.06, 364179.8 - (p[1] - 750) * 0.06];   // Aan het Broek 7
const M16 = p => [189313.3 + (p[0] - 750) * 0.06, 363317.2 - (p[1] - 750) * 0.06];  // Mennesweg 16
const A5 = p => [189403.5 + (p[0] - 750) * 0.06, 363837 - (p[1] - 750) * 0.06];        // Aan het Broek 5
const HOUSE_STYLES = [
  // house, link and barn are one building in the 3D BAG: walls further than wallRadius from the marker are the brick barn
  { name: 'Aan het Broek 5', at: A5([715, 790]), radius: 12, wall: [0.94, 0.93, 0.89], frame: [0.9, 0.9, 0.87], door: [0.1, 0.22, 0.16], wallRadius: 11.5, farWall: [0.52, 0.28, 0.21] },
  // from the owner's photo: white painted brick on a red-brown plinth, anthracite frames, white roller shutters, white gutters and pipes, name board
  { name: 'Aan het Broek 7', at: A7([650, 800]), radius: 17, wall: [1.16, 1.15, 1.1], frame: [0.13, 0.14, 0.15], door: [0.14, 0.15, 0.17], doorAt: A7([800, 852]),
    plinth: [0.42, 0.19, 0.14], trim: [0.93, 0.93, 0.9], shutters: true, board: 'HET BROOKHOES' },
  { name: 'Aan het Broek 7 stable', at: A7([380, 1330]), radius: 32, wall: [1.1, 1.09, 1.05], plain: true },
  { name: 'Mennesweg 16', at: M16([790, 760]), radius: 17, wall: [0.8, 0.67, 0.44], frame: [0.2, 0.17, 0.14], door: [0.45, 0.13, 0.1] },
];
// Generic (rule-based) plot boundaries are suppressed inside these boxes and replaced by the surveyed ones.
const CUSTOM_PLOTS = [[A5([120, 1290]), A5([1160, 330])], [A7([40, 1400]), A7([1300, 425])], [M16([340, 1190]), M16([1320, 520])]];
const UA = { 'User-Agent': 'digital-twin-builder/1.0' };
const RAW = 'data/raw', OUT = 'public/data';
fs.mkdirSync(RAW, { recursive: true });
fs.mkdirSync(`${OUT}/ortho`, { recursive: true });

proj4.defs('RD', '+proj=sterea +lat_0=52.15616055555555 +lon_0=5.38763888888889 +k=0.9999079 +x_0=155000 +y_0=463000 +ellps=bessel +towgs84=565.417,50.3319,465.552,-0.398957,0.343988,-1.8774,4.0725 +units=m +no_defs');

async function cached(name, fn) {
  const p = path.join(RAW, name);
  if (fs.existsSync(p) && fs.statSync(p).size > 0) return fs.readFileSync(p);
  const buf = Buffer.from(await fn());
  fs.writeFileSync(p, buf);
  return buf;
}
async function get(url, opts = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(url, { headers: UA, ...opts });
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return await r.arrayBuffer();
    } catch (e) {
      if (attempt >= 4) throw e;
      await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + (a.length > 2 ? a[2] * b[2] : 0);
function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// ---------------------------------------------------------------- 1. aerial photo
console.log('1/6 aerial imagery');
const wms = (x0, y0, x1, y1, px) => `https://service.pdok.nl/hwh/luchtfotorgb/wms/v1_0?service=WMS&version=1.3.0&request=GetMap&layers=Actueel_orthoHR&styles=&crs=EPSG:28992&bbox=${x0},${y0},${x1},${y1}&width=${px}&height=${px}&format=image/jpeg`;
const tileRaw = {}; // "i_j" -> {data,w}  (for colour sampling)
for (let i = 0; i < TILES; i++) for (let j = 0; j < TILES; j++) {
  const buf = await cached(`ortho_${i}_${j}.jpg`, () => get(wms(X0 + i * TILE, Y0 + j * TILE, X0 + (i + 1) * TILE, Y0 + (j + 1) * TILE, TILE_PX)));
  fs.writeFileSync(`${OUT}/ortho/t_${i}_${j}.jpg`, buf);
  const { data, info } = await sharp(buf).resize(512, 512).raw().toBuffer({ resolveWithObject: true });
  tileRaw[`${i}_${j}`] = { data, w: info.width, c: info.channels };
}
const farBuf = await cached('ortho_far.jpg', () => get(wms(CENTER[0] - FAR_SIZE / 2, CENTER[1] - FAR_SIZE / 2, CENTER[0] + FAR_SIZE / 2, CENTER[1] + FAR_SIZE / 2, FAR_PX)));
fs.writeFileSync(`${OUT}/ortho/far.jpg`, farBuf);
function orthoColor(x, y) { // RD -> [r,g,b] 0..1
  const i = Math.min(TILES - 1, Math.max(0, Math.floor((x - X0) / TILE))), j = Math.min(TILES - 1, Math.max(0, Math.floor((y - Y0) / TILE)));
  const t = tileRaw[`${i}_${j}`];
  const px = Math.min(t.w - 1, Math.max(0, Math.floor((x - X0 - i * TILE) / TILE * t.w)));
  const py = Math.min(t.w - 1, Math.max(0, Math.floor((1 - (y - Y0 - j * TILE) / TILE) * t.w)));
  const o = (py * t.w + px) * t.c;
  return [t.data[o] / 255, t.data[o + 1] / 255, t.data[o + 2] / 255];
}

// ---------------------------------------------------------------- geometry sinks
const sinks = {}; // name -> {stride, data:[]}
const sink = (name, stride) => (sinks[name] ??= { stride, data: [] });
const tileOf = (x, y) => [Math.min(TILES - 1, Math.max(0, Math.floor((x - X0) / TILE))), Math.min(TILES - 1, Math.max(0, Math.floor((y - Y0) / TILE)))];

// Clip a triangle (array of points; coords [0],[1] are RD x,y) against the tile grid.
function clipPoly(poly, axis, value, keepGreater) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ia = keepGreater ? a[axis] >= value : a[axis] <= value, ib = keepGreater ? b[axis] >= value : b[axis] <= value;
    if (ia) out.push(a);
    if (ia !== ib) { const t = (value - a[axis]) / (b[axis] - a[axis]); out.push(a.map((v, k) => v + (b[k] - v) * t)); }
  }
  return out;
}
function emitTiled(prefix, tri, write) {
  const xs = tri.map(p => p[0]), ys = tri.map(p => p[1]);
  const [i0, j0] = tileOf(Math.min(...xs), Math.min(...ys)), [i1, j1] = tileOf(Math.max(...xs), Math.max(...ys));
  for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
    let poly = tri;
    if (i0 !== i1 || j0 !== j1) {
      poly = clipPoly(poly, 0, X0 + i * TILE, true); poly = clipPoly(poly, 0, X0 + (i + 1) * TILE, false);
      poly = clipPoly(poly, 1, Y0 + j * TILE, true); poly = clipPoly(poly, 1, Y0 + (j + 1) * TILE, false);
    }
    if (poly.length < 3) continue;
    const s = sink(`${prefix}_${i}_${j}`, write.stride);
    for (let k = 1; k < poly.length - 1; k++) for (const p of [poly[0], poly[k], poly[k + 1]]) write.fn(s.data, p);
  }
}
const inWorld = (x, y, m = 0) => x >= X0 - m && x <= X1 + m && y >= Y0 - m && y <= Y1 + m;

// ---------------------------------------------------------------- 2. buildings (3D BAG)
console.log('2/6 buildings (3D BAG)');
const bagPages = JSON.parse(await cached('bag.json', async () => {
  const pages = [];
  let url = `https://api.3dbag.nl/collections/pand/items?bbox=${X0},${Y0},${X1},${Y1}&limit=100`;
  while (url) {
    const d = JSON.parse(Buffer.from(await get(url)).toString());
    pages.push({ transform: d.metadata.transform, features: d.features });
    url = d.links.find(l => l.rel === 'next')?.href;
    if (!d.features.length) break;
    process.stdout.write(`\r  ${pages.reduce((n, p) => n + p.features.length, 0)} / ${d.numberMatched}`);
  }
  console.log();
  return JSON.stringify(pages);
}));
const houses = [];
const footprints = []; // [{ring:[[x,y]..], h}]
const wallTones = [[0.72, 0.6, 0.42], [0.55, 0.33, 0.25], [0.5, 0.3, 0.22], [0.62, 0.42, 0.32], [0.45, 0.28, 0.22], [0.66, 0.5, 0.4], [0.74, 0.7, 0.62]];
const shedTones = [[0.32, 0.38, 0.33], [0.5, 0.5, 0.48], [0.36, 0.36, 0.38], [0.5, 0.33, 0.26], [0.25, 0.3, 0.27]];
const roofWrite = { stride: 3, fn: (d, p) => d.push(p[0] - CENTER[0], p[2], -(p[1] - CENTER[1])) };
const seen = new Set();
let nBuildings = 0;
for (const page of bagPages) {
  const { scale, translate } = page.transform;
  for (const f of page.features) {
    if (seen.has(f.id)) continue; seen.add(f.id);
    const V = f.vertices.map(v => [v[0] * scale[0] + translate[0], v[1] * scale[1] + translate[1], v[2] * scale[2] + translate[2]]);
    const parent = f.CityObjects[f.id];
    const ground = parent?.attributes?.b3_h_maaiveld;
    for (const obj of Object.values(f.CityObjects)) {
      const g = (obj.geometry || []).find(g => String(g.lod) === '2.2') || (obj.geometry || []).find(g => String(g.lod).startsWith('1.3'));
      if (!g || g.type !== 'Solid') continue;
      const surfaces = g.boundaries[0], semV = g.semantics?.values?.[0], semS = g.semantics?.surfaces;
      const zmin = ground ?? Math.min(...surfaces.flat(2).map(i => V[i][2]));
      // footprint & classification
      let area = 0, zmax = -1e9;
      const groundRings = [];
      surfaces.forEach((surf, si) => {
        for (const i of surf[0]) zmax = Math.max(zmax, V[i][2]);
        if (semS?.[semV?.[si]]?.type === 'GroundSurface') {
          const ring = surf[0].map(i => [V[i][0], V[i][1]]);
          let a = 0; ring.forEach((p, k) => { const q = ring[(k + 1) % ring.length]; a += p[0] * q[1] - q[0] * p[1]; });
          area += Math.abs(a / 2); groundRings.push(ring);
        }
      });
      const height = zmax - zmin;
      const cx = V.reduce((s, v) => s + v[0], 0) / V.length, cy = V.reduce((s, v) => s + v[1], 0) / V.length;
      if (!inWorld(cx, cy, 30)) continue;
      nBuildings++;
      for (const ring of groundRings) footprints.push({ ring, h: height });
      const isHouse = area < 380 && area > 45 && height > 4.5;
      const rnd = Math.abs(Math.sin(cx * 12.9898 + cy * 78.233) * 43758.5453) % 1;
      const style = area > 20 && height > 2.6 ? HOUSE_STYLES.filter(st => Math.hypot(cx - st.at[0], cy - st.at[1]) < st.radius).sort((p, q) => Math.hypot(cx - p.at[0], cy - p.at[1]) - Math.hypot(cx - q.at[0], cy - q.at[1]))[0] : undefined;
      if (style) console.log(`  style '${style.name}' -> building part ${area.toFixed(0)} m2, ${height.toFixed(1)} m high, ${Math.hypot(cx - style.at[0], cy - style.at[1]).toFixed(1)} m from its marker`);
      const tone = style ? style.wall : isHouse ? wallTones[Math.floor(rnd * wallTones.length)] : shedTones[Math.floor(rnd * shedTones.length)];
      const house = (isHouse || style) && !style?.plain ? { walls: [], roofs: [], tone, cx, cy, style } : null; if (house) houses.push(house);
      const kind = isHouse || style ? 0 : 1; // stored in uv2.x so the shader can pick brick vs cladding

      surfaces.forEach((surf, si) => {
        const type = semS?.[semV?.[si]]?.type || 'WallSurface';
        if (type === 'GroundSurface') return;
        const rings = surf.map(r => r.map(i => [V[i][0], V[i][1], V[i][2] - zmin]));
        const outer = rings[0];
        let n = [0, 0, 0];
        outer.forEach((p, k) => { const q = outer[(k + 1) % outer.length]; n[0] += (p[1] - q[1]) * (p[2] + q[2]); n[1] += (p[2] - q[2]) * (p[0] + q[0]); n[2] += (p[0] - q[0]) * (p[1] + q[1]); });
        n = norm(n);
        const ref = Math.abs(n[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
        const u = norm(cross(ref, n)), v = cross(n, u);
        const flat = [], holes = [], pts = [];
        rings.forEach((r, ri) => { if (ri) holes.push(pts.length); for (const p of r) { pts.push(p); flat.push(dot(p, u), dot(p, v)); } });
        if (type !== 'RoofSurface' && Math.abs(n[2]) < 0.1) for (const gdef of GARAGES) {
          const dd = norm([-n[1], n[0], 0]), sOf = p => p[0] * dd[0] + p[1] * dd[1], ss = outer.map(sOf);
          const s0 = Math.min(...ss), s1 = Math.max(...ss), sc = gdef.at[0] * dd[0] + gdef.at[1] * dd[1];
          const off = (gdef.at[0] - outer[0][0]) * n[0] + (gdef.at[1] - outer[0][1]) * n[1], zb = Math.min(...outer.map(p => p[2]));
          if (gdef.done || Math.abs(off) > 1.5 || sc < s0 + 1 || sc > s1 - 1 || zb > 0.6) continue;
          const a = Math.max(s0 + 0.3, sc - gdef.width / 2), b = Math.min(s1 - 0.3, sc + gdef.width / 2), poly2 = outer.map(p => [sOf(p), p[2]]);
          let h = gdef.height; while (h > 1.8 && ![[a, h + 0.25], [b, h + 0.25]].every(q => pointInPoly(q[0], q[1], poly2))) h -= 0.1;
          const o = outer[0], so = sOf(o), P = (sv, z) => [o[0] + dd[0] * (sv - so), o[1] + dd[1] * (sv - so), z];
          holes.push(pts.length); for (const q of [P(a, 0.03), P(b, 0.03), P(b, h), P(a, h)]) { pts.push(q); flat.push(dot(q, u), dot(q, v)); }
          gdef.done = { a, b, h, n, d: dd, P, groundRings };
          console.log(`  garage opening cut: ${(b - a).toFixed(1)} m wide, ${h.toFixed(1)} m high`);
        }
        const idx = earcut(flat, holes, 2);
        if (type === 'RoofSurface') {
          for (let k = 0; k < idx.length; k += 3) emitTiled('roof', [pts[idx[k]], pts[idx[k + 1]], pts[idx[k + 2]]], roofWrite);
          if (house) house.roofs.push(outer);
        } else {
          // wall: uv = (metres along wall, height), colour tint, kind
          const d = norm([-n[1], n[0], 0]);
          const s = sink('wall', 9);
          const sOf = p => p[0] * d[0] + p[1] * d[1];
          const wmx = outer.reduce((t, p) => t + p[0], 0) / outer.length, wmy = outer.reduce((t, p) => t + p[1], 0) / outer.length;
          const farWall = !!style?.wallRadius && Math.hypot(wmx - style.at[0], wmy - style.at[1]) > style.wallRadius, wt = farWall ? style.farWall : tone;
          for (const k of idx) { const p = pts[k]; s.data.push(p[0] - CENTER[0], p[2], -(p[1] - CENTER[1]), sOf(p), p[2], wt[0], wt[1], wt[2], kind); }
          if (house && !farWall && Math.abs(n[2]) < 0.1) house.walls.push({ outer, n, d });
        }
      });
    }
  }
}
console.log(`  ${nBuildings} building parts`);

// ---------------------------------------------------------------- 3. BGT surfaces
console.log('3/6 roads & water (BGT)');
async function bgt(collection) {
  return JSON.parse(await cached(`bgt_${collection}.json`, async () => {
    const feats = [];
    let url = `https://api.pdok.nl/lv/bgt/ogc/v1/collections/${collection}/items?bbox=${X0},${Y0},${X1},${Y1}&bbox-crs=http://www.opengis.net/def/crs/EPSG/0/28992&crs=http://www.opengis.net/def/crs/EPSG/0/28992&limit=1000&f=json`;
    while (url) {
      const d = JSON.parse(Buffer.from(await get(url)).toString());
      feats.push(...d.features);
      url = d.links.find(l => l.rel === 'next')?.href;
    }
    return JSON.stringify(feats);
  }));
}
const wegdeel = await bgt('wegdeel'), waterdeel = await bgt('waterdeel');
const polysOf = f => !f.geometry ? [] : f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
const SURF = { asphalt: 1, pavers: 2, unpaved: 3, water: 4, building: 5, tree: 6 };
const roadStats = {};
const maskLayers = []; // {value, rings}
const flatWrite = { stride: 2, fn: (d, p) => d.push(p[0] - CENTER[0], -(p[1] - CENTER[1])) };
function addSurface(feature, cls) {
  for (const poly of polysOf(feature)) {
    const flat = [], holes = [], pts = [];
    poly.forEach((r, ri) => { if (ri) holes.push(pts.length); for (const p of r.slice(0, -1)) { pts.push(p); flat.push(p[0], p[1]); } });
    const idx = earcut(flat, holes, 2);
    for (let k = 0; k < idx.length; k += 3) {
      const tri = [pts[idx[k]], pts[idx[k + 1]], pts[idx[k + 2]]];
      if (!tri.some(p => inWorld(p[0], p[1]))) continue;
      emitTiled(cls, tri, flatWrite);
    }
    maskLayers.push({ value: SURF[cls], rings: poly });
  }
}
for (const f of wegdeel) {
  const p = f.properties, fv = (p.fysiek_voorkomen || p.fysiekVoorkomen || '').toLowerCase();
  if (p.eind_registratie || p.eindRegistratie) continue;
  roadStats[`${p.functie} / ${fv}`] = (roadStats[`${p.functie} / ${fv}`] || 0) + 1;
  const cls = fv.includes('gesloten') ? 'asphalt' : fv.includes('open') ? 'pavers' : 'unpaved';
  addSurface(f, cls);
}
for (const f of waterdeel) { if (!(f.properties.eind_registratie || f.properties.eindRegistratie)) addSurface(f, 'water'); }
console.log('  ', roadStats, 'water:', waterdeel.length);

// ---------------------------------------------------------------- mask raster
async function rasterize(layers, mult = 40) {
  const px = p => `${((p[0] - X0) / MASK_RES).toFixed(2)},${((Y1 - p[1]) / MASK_RES).toFixed(2)}`;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${MASK_N}" height="${MASK_N}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="black"/>`;
  for (const l of layers) {
    const g = l.value * mult, d = l.rings.map(r => 'M' + r.map(px).join('L') + 'Z').join('');
    svg += `<path fill-rule="evenodd" fill="rgb(${g},${g},${g})" d="${d}"/>`;
  }
  svg += '</svg>';
  const { data } = await sharp(Buffer.from(svg), { limitInputPixels: false }).extractChannel(0).raw().toBuffer({ resolveWithObject: true });
  return data;
}
for (const fp of footprints) maskLayers.push({ value: SURF.building, rings: [fp.ring] });
const mask = Uint8Array.from(await rasterize(maskLayers), v => Math.round(v / 40));

// ---------------------------------------------------------------- 3b. land cover, road edges, hedges, walls
console.log('3b land cover, road edges, hedges, walls (BGT)');
const live = f => !(f.properties.eind_registratie || f.properties.eindRegistratie);
const maskIdx = (x, y) => Math.min(MASK_N - 1, Math.max(0, Math.floor((Y1 - y) / MASK_RES))) * MASK_N + Math.min(MASK_N - 1, Math.max(0, Math.floor((x - X0) / MASK_RES)));
const isRoadPx = (x, y) => { if (!inWorld(x, y)) return false; const v = mask[maskIdx(x, y)]; return v >= 1 && v <= 3; };
// cover classes: 1 pasture, 2 verge / rough grass, 3 arable, 4 deciduous forest, 5 conifer forest, 6 mixed forest, 7 yard, 8 orchard / nursery, 9 shrubs
const coverOf = p => {
  const fv = `${p.fysiek_voorkomen || ''} ${p.plus_fysiek_voorkomen || ''}`.toLowerCase();
  if (fv.includes('naaldbos')) return 5; if (fv.includes('gemengd bos')) return 6;
  if (fv.includes('loofbos') || fv.includes('houtwal') || fv.includes('bosplantsoen')) return 4;
  if (fv.includes('bouwland')) return 3; if (fv.includes('fruitteelt') || fv.includes('boomteelt')) return 8; if (fv.includes('heesters')) return 9;
  if (fv.includes('grasland agrarisch')) return 1; if (fv.includes('gras') || fv.includes('groenvoorziening')) return 2; if (fv.includes('erf')) return 7;
  return 0;
};
const coverLayers = [], coverStats = {}, yardPolys = [], pasturePolys = [];
for (const col of ['begroeidterreindeel', 'onbegroeidterreindeel', 'ondersteunendwegdeel']) for (const f of await bgt(col)) {
  if (!live(f)) continue; const c = coverOf(f.properties); if (!c) continue;
  coverStats[c] = (coverStats[c] || 0) + 1;
  for (const poly of polysOf(f)) { coverLayers.push({ value: c, rings: poly }); if (c === 7) yardPolys.push(poly); if (c === 1) pasturePolys.push(poly); }
}
const cover = Uint8Array.from(await rasterize(coverLayers, 25), v => Math.round(v / 25));
console.log('   cover polygons per class', coverStats);
// concrete edge strips + dashed edge marks along the outer edges of asphalt carriageways
{
  const edgeS = sink('edge', 4), dashS = sink('dash', 2);
  for (const f of wegdeel) {
    const p = f.properties, fv = (p.fysiek_voorkomen || '').toLowerCase();
    if (!live(f) || !String(p.functie).startsWith('rijbaan') || !fv.includes('gesloten')) continue;
    for (const poly of polysOf(f)) for (const ring of poly) {
      let arc = 0;
      for (let i = 0; i < ring.length - 1; i++) {
        const a = ring[i], b = ring[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.05) continue;
        const dx = (b[0] - a[0]) / L, dy = (b[1] - a[1]) / L, mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2; let nx = -dy, ny = dx;
        const r1 = isRoadPx(mx + nx * 0.8, my + ny * 0.8), r2 = isRoadPx(mx - nx * 0.8, my - ny * 0.8);
        if (r1 === r2 || !inWorld(mx, my)) { arc += L; continue; }
        if (r1) { nx = -nx; ny = -ny; } // normal now points away from the road
        const P = (t, o) => [a[0] + dx * t + nx * o - CENTER[0], -(a[1] + dy * t + ny * o - CENTER[1])];
        const q = [[0, -0.12, 0], [L, -0.12, 0], [L, 0.42, 1], [0, 0.42, 1]];
        for (const k of [0, 1, 2, 0, 2, 3]) { const [t, o, v] = q[k]; edgeS.data.push(...P(t, o), arc + t, v); }
        for (let d = Math.ceil(arc / 4) * 4; d < arc + L - 1; d += 4) { const t0 = d - arc, c = [P(t0, -0.5), P(t0 + 1, -0.5), P(t0 + 1, -0.6), P(t0, -0.6)]; for (const k of [0, 1, 2, 0, 2, 3]) dashS.data.push(...c[k]); }
        arc += L;
      }
    }
  }
  // clipped hedges
  const hs = sink('hedge', 5), HH = 1.5; let nh = 0;
  for (const f of await bgt('vegetatieobject_vlak')) {
    if (!live(f)) continue; nh++;
    for (const poly of polysOf(f)) {
      const flat = [], holes = [], pts = [];
      poly.forEach((r, ri) => { if (ri) holes.push(pts.length); for (const p of r.slice(0, -1)) { pts.push(p); flat.push(p[0], p[1]); } });
      for (const k of earcut(flat, holes, 2)) { const p = pts[k]; hs.data.push(p[0] - CENTER[0], HH, -(p[1] - CENTER[1]), p[0], p[1]); }
      for (const r of poly) { let u = 0; for (let i = 0; i < r.length - 1; i++) {
        const a = r[i], b = r[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const q = [[a, 0, u], [b, 0, u + L], [b, HH, u + L], [a, HH, u]];
        for (const k of [0, 1, 2, 0, 2, 3]) { const [p, y, uu] = q[k]; hs.data.push(p[0] - CENTER[0], y, -(p[1] - CENTER[1]), uu, y); }
        u += L;
      } }
    }
  }
  // garden walls
  const ws = sink('wall', 9), WH = 1.1; let nw = 0;
  for (const f of await bgt('scheiding_lijn')) {
    if (!live(f) || f.properties.type !== 'muur' || f.geometry?.type !== 'LineString') continue;
    if (f.geometry.coordinates.every(p => CUSTOM_PLOTS.some(([lo, hi]) => p[0] > lo[0] && p[0] < hi[0] && p[1] > lo[1] && p[1] < hi[1]))) continue; // surveyed by hand instead
    nw++;
    const r = f.geometry.coordinates; let u = 0;
    for (let i = 0; i < r.length - 1; i++) {
      const a = r[i], b = r[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const q = [[a, 0, u], [b, 0, u + L], [b, WH, u + L], [a, WH, u]];
      for (const k of [0, 1, 2, 0, 2, 3]) { const [p, y, uu] = q[k]; ws.data.push(p[0] - CENTER[0], y, -(p[1] - CENTER[1]), uu, y, 0.6, 0.38, 0.3, 0); }
      u += L;
    }
  }
  console.log(`   ${edgeS.data.length / 24} edge segments, ${dashS.data.length / 12} dashes, ${nh} hedges, ${nw} walls`);
}

// ---------------------------------------------------------------- 4. trees from AHN
console.log('4/6 trees (AHN height model)');
async function ahn(cov) {
  const buf = await cached(`${cov}.tif`, () => get(`https://service.pdok.nl/rws/ahn/wcs/v1_0?service=WCS&version=2.0.1&request=GetCoverage&CoverageId=${cov}&format=image/tiff&subset=x(${X0},${X1})&subset=y(${Y0},${Y1})`));
  const tiff = await fromArrayBuffer(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const img = await tiff.getImage();
  const [r] = await img.readRasters();
  return { r, w: img.getWidth(), h: img.getHeight(), bbox: img.getBoundingBox(), nodata: img.getGDALNoData() };
}
const dsm = await ahn('dsm_05m'), dtm = await ahn('dtm_05m');
console.log('  dsm', dsm.w, dsm.h, dsm.bbox, 'nodata', dsm.nodata);
const valid = (v, nd) => Number.isFinite(v) && v !== nd && v > -100 && v < 1000;
// canopy height at 1 m cells
const CN = SIZE, chm = new Float32Array(CN * CN);
let zLo = 1e9, zHi = -1e9;
const sample = (ras, x, y) => {
  const c = Math.floor((x - ras.bbox[0]) / (ras.bbox[2] - ras.bbox[0]) * ras.w), r = Math.floor((ras.bbox[3] - y) / (ras.bbox[3] - ras.bbox[1]) * ras.h);
  if (c < 0 || r < 0 || c >= ras.w || r >= ras.h) return NaN;
  const v = ras.r[r * ras.w + c]; return valid(v, ras.nodata) ? v : NaN;
};
for (let cy = 0; cy < CN; cy++) for (let cx = 0; cx < CN; cx++) {
  let best = 0;
  for (let sy = 0; sy < 2; sy++) for (let sx = 0; sx < 2; sx++) {
    const x = X0 + cx + sx * 0.5 + 0.25, y = Y1 - cy - sy * 0.5 - 0.25;
    const g = sample(dtm, x, y), s = sample(dsm, x, y);
    if (!Number.isNaN(g)) { zLo = Math.min(zLo, g); zHi = Math.max(zHi, g); }
    if (Number.isNaN(g) || Number.isNaN(s)) continue;
    // skip buildings (dilated a little)
    const mx = Math.floor((x - X0) / MASK_RES), my = Math.floor((Y1 - y) / MASK_RES);
    let bld = false;
    for (let oy = -3; oy <= 3 && !bld; oy += 3) for (let ox = -3; ox <= 3; ox += 3) if (mask[Math.min(MASK_N - 1, Math.max(0, my + oy)) * MASK_N + Math.min(MASK_N - 1, Math.max(0, mx + ox))] === SURF.building) { bld = true; break; }
    if (!bld) best = Math.max(best, s - g);
  }
  chm[cy * CN + cx] = best;
}
console.log(`  terrain height range ${zLo.toFixed(1)} .. ${zHi.toFixed(1)} m NAP`);
// Ditches and hollows: how far the real ground (AHN) drops below its ~12 m surroundings, on a 1 m vertex grid.
const RN = SIZE + 1, relief = new Float32Array(RN * RN);
{
  let g = new Float32Array(RN * RN);
  for (let j = 0; j < RN; j++) for (let i = 0; i < RN; i++) {
    let t = 0, c = 0; for (const ox of [-0.25, 0.25]) for (const oy of [-0.25, 0.25]) { const v = sample(dtm, X0 + i + ox, Y1 - j + oy); if (!Number.isNaN(v)) { t += v; c++; } }
    g[j * RN + i] = c ? t / c : NaN;
  }
  for (let pass = 0; pass < 200; pass++) { // fill gaps (water, buildings) from their surroundings
    let left = 0; const nx = g.slice();
    for (let j = 0; j < RN; j++) for (let i = 0; i < RN; i++) { const k = j * RN + i; if (!Number.isNaN(g[k])) continue; let t = 0, c = 0;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= RN || jj >= RN) continue; const v = g[jj * RN + ii]; if (!Number.isNaN(v)) { t += v; c++; } }
      if (c) nx[k] = t / c; else left++; }
    g = nx; if (!left) break;
  }
  const blur = (src, r) => { const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
    for (let j = 0; j < RN; j++) { let acc = 0; for (let i = -r; i <= r; i++) acc += src[j * RN + Math.min(RN - 1, Math.max(0, i))]; for (let i = 0; i < RN; i++) { tmp[j * RN + i] = acc / (2 * r + 1); acc += src[j * RN + Math.min(RN - 1, i + r + 1)] - src[j * RN + Math.max(0, i - r)]; } }
    for (let i = 0; i < RN; i++) { let acc = 0; for (let j = -r; j <= r; j++) acc += tmp[Math.min(RN - 1, Math.max(0, j)) * RN + i]; for (let j = 0; j < RN; j++) { out[j * RN + i] = acc / (2 * r + 1); acc += tmp[Math.min(RN - 1, j + r + 1) * RN + i] - tmp[Math.max(0, j - r) * RN + i]; } }
    return out; };
  const ref = blur(blur(g, 6), 6);
  const mAt = (x, y) => mask[Math.min(MASK_N - 1, Math.max(0, Math.floor((Y1 - y) / MASK_RES))) * MASK_N + Math.min(MASK_N - 1, Math.max(0, Math.floor((x - X0) / MASK_RES)))];
  const hard = (i, j) => { for (const ox of [-0.4, 0.4]) for (const oy of [-0.4, 0.4]) { const m = mAt(X0 + i + ox, Y1 - j + oy); if ((m >= 1 && m <= 3) || m === SURF.building) return true; } return false; };
  const raw = new Float32Array(RN * RN);
  for (let j = 1; j < RN - 1; j++) for (let i = 1; i < RN - 1; i++) {
    const k = j * RN + i, rel = g[k] - ref[k]; let d = rel < -0.2 ? Math.min(1.5, (-rel - 0.08) * 1.15) : 0;
    if (mAt(X0 + i, Y1 - j) === SURF.water) d = Math.max(d, 0.6);
    raw[k] = hard(i, j) ? 0 : d;
  }
  let cells = 0;
  for (let j = 1; j < RN - 1; j++) for (let i = 1; i < RN - 1; i++) {
    let t = 0; for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) t += raw[(j + dj) * RN + i + di];
    const d = hard(i, j) ? 0 : t / 9; relief[j * RN + i] = d < 0.06 ? 0 : d; if (relief[j * RN + i] > 0) cells++;
  }
  console.log(`  relief: ${cells} m2 of ditches and hollows`);
}
// smooth (two box passes)
function box(src) {
  const dst = new Float32Array(src.length);
  for (let y = 1; y < CN - 1; y++) for (let x = 1; x < CN - 1; x++) {
    let s = 0; for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) s += src[(y + oy) * CN + x + ox];
    dst[y * CN + x] = s / 9;
  }
  return dst;
}
const sm = box(box(chm));
const trees = []; // x, z, height, crown radius, kind (0 broadleaf, 1 street tree, 2 conifer, 3 shrub, 4 forest tree)
const taken = new Uint8Array(CN * CN);
const block = (x, y, excl) => { for (let oy = -excl; oy <= excl; oy++) for (let ox = -excl; ox <= excl; ox++) { if (ox * ox + oy * oy > excl * excl) continue; const xx = x + ox, yy = y + oy; if (xx >= 0 && yy >= 0 && xx < CN && yy < CN) taken[yy * CN + xx] = 1; } };
const addTree = (rx, ry, top, rad, kind, solid) => { trees.push(rx - CENTER[0], -(ry - CENTER[1]), top, rad, kind); if (solid) mask[maskIdx(rx, ry)] = SURF.tree; };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const kinds = [0, 0, 0, 0, 0];
// surveyed trees from the BGT (mostly the avenue trees along the lanes), heights from lidar
for (const f of await bgt('vegetatieobject_punt')) {
  if (!live(f) || f.geometry?.type !== 'Point') continue;
  const [rx, ry] = f.geometry.coordinates; if (!inWorld(rx, ry, -3)) continue;
  const m = mask[maskIdx(rx, ry)]; if (m >= 1 && m <= 5) continue;
  const cx = Math.floor(rx - X0), cy = Math.floor(Y1 - ry); let top = 0;
  for (let oy = -3; oy <= 3; oy++) for (let ox = -3; ox <= 3; ox++) { const xx = cx + ox, yy = cy + oy; if (xx >= 0 && yy >= 0 && xx < CN && yy < CN) top = Math.max(top, chm[yy * CN + xx]); }
  if (top < 4) top = 8; top = Math.min(top, 32);
  const rad = clamp(top * 0.3, 2, 6.5);
  block(cx, cy, Math.max(3, Math.round(rad * 0.9))); addTree(rx, ry, top, rad, 1, true); kinds[1]++;
}
const cand = [], low = [];
for (let y = 4; y < CN - 4; y++) for (let x = 4; x < CN - 4; x++) { const h = sm[y * CN + x]; if (h >= 3.2 && h < 45) cand.push([h, x, y]); else if (h >= 1.2) low.push([h, x, y]); }
cand.sort((a, b) => b[0] - a[0]); low.sort((a, b) => b[0] - a[0]);
for (const [h, x, y] of cand) {
  if (taken[y * CN + x]) continue;
  let isMax = true;
  for (let oy = -2; oy <= 2 && isMax; oy++) for (let ox = -2; ox <= 2; ox++) if (sm[(y + oy) * CN + x + ox] > h + 1e-4) { isMax = false; break; }
  if (!isMax) continue;
  const rx = X0 + x + 0.5, ry = Y1 - y - 0.5, mi = maskIdx(rx, ry), cov = cover[mi], forest = cov >= 4 && cov <= 6;
  const top = Math.max(h, chm[y * CN + x]), rad = clamp(top * (forest ? 0.24 : 0.3), 1.4, 6.5);
  block(x, y, forest ? Math.max(2, Math.round(rad * 0.95)) : Math.max(3, Math.round(rad * 1.25)));
  if (mask[mi] >= 1 && mask[mi] <= 3) continue; // never plant a tree on a road
  const rnd = Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1;
  const kind = top < 6 ? 3 : cov === 5 ? 2 : cov === 6 ? (rnd < 0.4 ? 2 : 4) : cov === 4 ? 4 : 0;
  addTree(rx, ry, top, rad, kind, top > 6); kinds[kind]++;
}
// shrubs / garden bushes / undergrowth at forest edges (1.2 - 3.2 m in the lidar)
for (const [h, x, y] of low) {
  if (taken[y * CN + x]) continue;
  const rx = X0 + x + 0.5, ry = Y1 - y - 0.5, mi = maskIdx(rx, ry), cov = cover[mi];
  if (mask[mi] !== 0 || cov === 1 || cov === 3 || cov === 8) continue;
  let isMax = true;
  for (let oy = -1; oy <= 1 && isMax; oy++) for (let ox = -1; ox <= 1; ox++) if (sm[(y + oy) * CN + x + ox] > h + 1e-4) { isMax = false; break; }
  if (!isMax) continue;
  const top = Math.max(h, Math.min(3.4, chm[y * CN + x]));
  block(x, y, 2); addTree(rx, ry, top, clamp(top * 0.65, 0.8, 2), 3, false); kinds[3]++;
}
console.log(`  ${trees.length / 5} trees: ${kinds[1]} surveyed avenue trees, ${kinds[0]} solitary, ${kinds[4]} forest, ${kinds[2]} conifers, ${kinds[3]} shrubs`);

// ---------------------------------------------------------------- 5. race circuit from OSM
console.log('5/6 circuit (OpenStreetMap)');
const ll = (x, y) => proj4('RD', 'WGS84', [x, y]);
const sw = ll(X0 - 200, Y0 - 200), ne = ll(X1 + 200, Y1 + 200);
const osm = JSON.parse(await cached('osm_roads.json', () => get('https://overpass-api.de/api/interpreter', {
  method: 'POST', headers: { ...UA, 'Content-Type': 'application/x-www-form-urlencoded' },
  body: 'data=' + encodeURIComponent(`[out:json][timeout:60];way["highway"](${sw[1]},${sw[0]},${ne[1]},${ne[0]});out body;>;out skel qt;`),
})));
const nodes = new Map();
for (const e of osm.elements) if (e.type === 'node') nodes.set(e.id, proj4('WGS84', 'RD', [e.lon, e.lat]));
const adj = new Map();
const roadNames = [];
for (const e of osm.elements) {
  if (e.type !== 'way') continue;
  if (e.tags.name) roadNames.push({ name: e.tags.name, hw: e.tags.highway, pts: e.nodes.map(n => { const p = nodes.get(n); return [+(p[0] - CENTER[0]).toFixed(1), +(-(p[1] - CENTER[1])).toFixed(1)]; }) });
  if (!['unclassified', 'residential', 'tertiary', 'secondary'].includes(e.tags.highway)) continue;
  for (let i = 0; i < e.nodes.length - 1; i++) {
    const a = e.nodes[i], b = e.nodes[i + 1], pa = nodes.get(a), pb = nodes.get(b), d = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
    (adj.get(a) ?? adj.set(a, []).get(a)).push([b, d]); (adj.get(b) ?? adj.set(b, []).get(b)).push([a, d]);
  }
}
const nearest = (x, y) => { let best, bd = 1e9; for (const id of adj.keys()) { const p = nodes.get(id), d = Math.hypot(p[0] - x, p[1] - y); if (d < bd) { bd = d; best = id; } } return best; };
function route(a, b, banned) {
  const dist = new Map([[a, 0]]), prev = new Map(), q = [[0, a]];
  while (q.length) {
    q.sort((m, n) => m[0] - n[0]); const [d, u] = q.shift();
    if (u === b) break; if (d > dist.get(u)) continue;
    for (const [v, w] of adj.get(u)) { if (banned.has(v) && v !== b) continue; const nd = d + w; if (nd < (dist.get(v) ?? 1e18)) { dist.set(v, nd); prev.set(v, u); q.push([nd, v]); } }
  }
  const out = [b]; while (out[0] !== a) { const p = prev.get(out[0]); if (p === undefined) throw new Error('no route'); out.unshift(p); }
  return out;
}
// waypoints relative to the address: down Aan het Broek, Op Engels, Op de Geer, back north, Aan de Bergen
const wps = [[0, 70], [190, -470], [340, -600], [500, -480], [180, 170]].map(([dx, dy]) => nearest(ADDRESS[0] + dx, ADDRESS[1] + dy));
let loop = [];
const used = new Set();
for (let i = 0; i < wps.length; i++) {
  const seg = route(wps[i], wps[(i + 1) % wps.length], used);
  seg.slice(1, -1).forEach(n => used.add(n)); used.add(seg[0]);
  loop.push(...seg.slice(0, -1));
}
let line = loop.map(id => nodes.get(id));
// resample -> smooth (closed Chaikin) -> resample at 2 m
function resample(pts, step) {
  const out = []; let carry = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    let t = carry; while (t < d) { out.push([a[0] + (b[0] - a[0]) * t / d, a[1] + (b[1] - a[1]) * t / d]); t += step; } carry = t - d;
  }
  return out;
}
line = resample(line, 6);
for (let k = 0; k < 3; k++) line = line.flatMap((a, i) => { const b = line[(i + 1) % line.length]; return [[a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25], [a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75]]; });
line = resample(line, 2);
// OSM centre lines can be a few metres off: snap the circuit onto the real BGT road surface.
{
  const isRoad = (x, y) => { const px = Math.floor((x - X0) / MASK_RES), py = Math.floor((Y1 - y) / MASK_RES); if (px < 0 || py < 0 || px >= MASK_N || py >= MASK_N) return false; const v = mask[py * MASK_N + px]; return v >= 1 && v <= 3; };
  const n = line.length, normals = [], off = new Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    const a = line[(i - 2 + n) % n], b = line[(i + 2) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / l, ny = (b[0] - a[0]) / l;
    normals.push([nx, ny]);
    let best = NaN, start = null;
    for (let s = -9; s <= 9.01; s += 0.25) {
      const r = s <= 9 && isRoad(line[i][0] + nx * s, line[i][1] + ny * s);
      if (r && start === null) start = s;
      if (!r && start !== null) {
        const end = s - 0.25, c = (start + end) / 2, w = end - start;
        if (start > -9 && w >= 2 && w <= 9 && !(Math.abs(best) <= Math.abs(c))) best = c;
        start = null;
      }
    }
    off[i] = best;
  }
  // fill gaps (junctions), then smooth the lateral offsets along the lap
  for (let i = 0; i < n; i++) if (Number.isNaN(off[i])) { let a = 1, b = 1; while (a < n && Number.isNaN(off[(i - a + n) % n])) a++; while (b < n && Number.isNaN(off[(i + b) % n])) b++; const va = off[(i - a + n) % n], vb = off[(i + b) % n]; off[i] = Number.isNaN(va) ? 0 : (va * b + vb * a) / (a + b) + 1e-9; }
  let sm2 = off;
  for (let pass = 0; pass < 2; pass++) sm2 = sm2.map((_, i) => { let s = 0; for (let o = -6; o <= 6; o++) s += sm2[(i + o + n) % n]; return s / 13; });
  line = line.map((p, i) => [p[0] + normals[i][0] * sm2[i], p[1] + normals[i][1] * sm2[i]]);
  line = resample(line, 2);
  const onRoad = line.filter(p => isRoad(p[0], p[1])).length;
  console.log(`  snapped to BGT road: mean shift ${(sm2.reduce((s, v) => s + Math.abs(v), 0) / n).toFixed(2)} m, ${(100 * onRoad / line.length).toFixed(1)}% of centre line on road surface`);
}
// start/finish: closest point to the house
let si = 0, sd = 1e9; line.forEach((p, i) => { const d = Math.hypot(p[0] - ADDRESS[0], p[1] - ADDRESS[1]); if (d < sd) { sd = d; si = i; } });
line = [...line.slice(si), ...line.slice(0, si)];
const trackLen = line.length * 2;
console.log(`  circuit length ${trackLen} m`);

// ---------------------------------------------------------------- 5b. house, garden and roadside details
console.log('5b house details, garden boundaries, signs');
const signs = [], garageInfo = [];
{
  const det = sink('detail', 6), glassS = sink('glass', 3), hedgeS = sink('hedge', 5), fenceS = sink('fence', 5);
  const W3 = p => [p[0] - CENTER[0], p[2], -(p[1] - CENTER[1])];
  const quadD = (p0, p1, p2, p3, col) => { for (const p of [p0, p1, p2, p0, p2, p3]) det.data.push(...W3(p), ...col); };
  const boxD = (cx, cy, z0, ux, uy, a, b, h, col) => {
    const vx = -uy, vy = ux, P = (i, j, k) => [cx + ux * a * i + vx * b * j, cy + uy * a * i + vy * b * j, z0 + (k ? h : 0)];
    for (const q of [[[-1, -1, 0], [1, -1, 0], [1, -1, 1], [-1, -1, 1]], [[1, -1, 0], [1, 1, 0], [1, 1, 1], [1, -1, 1]], [[1, 1, 0], [-1, 1, 0], [-1, 1, 1], [1, 1, 1]], [[-1, 1, 0], [-1, -1, 0], [-1, -1, 1], [-1, 1, 1]], [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]]) quadD(...q.map(v => P(...v)), col);
  };
  const roadDist = (x, y, nx, ny, max) => { for (let t = 0.5; t <= max; t += 0.5) if (isRoadPx(x + nx * t, y + ny * t)) return t; return 1e6; };
  const hash = (a, b) => Math.abs(Math.sin(a * 12.9898 + b * 78.233) * 43758.5453) % 1;
  const THREE_clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const classAt = (x, y) => { if (!inWorld(x, y)) return { m: 5, c: 0 }; const i = maskIdx(x, y); return { m: mask[i], c: cover[i] }; };
  const STONE = [0.62, 0.6, 0.56], ZINC = [0.4, 0.42, 0.44], WOOD = [0.4, 0.31, 0.22], GREEN = [0.09, 0.15, 0.11];

  // ---- houses: windows with frames and sills, a front door facing the road, gutters, downpipes, chimney
  const FRAMES = [[0.9, 0.9, 0.87], [0.9, 0.9, 0.87], [0.13, 0.14, 0.15], [0.3, 0.2, 0.14]];
  const DOORS = [[0.45, 0.13, 0.1], [0.1, 0.22, 0.16], [0.14, 0.15, 0.17], [0.85, 0.85, 0.82], [0.12, 0.2, 0.36]];
  for (const hs of houses) {
    hs.W = hs.walls.map(w => {
      const sOf = p => p[0] * w.d[0] + p[1] * w.d[1], poly = w.outer.map(p => [sOf(p), p[2]]), ss = poly.map(p => p[0]);
      const s0 = Math.min(...ss), s1 = Math.max(...ss), zb = Math.min(...poly.map(p => p[1])), o = w.outer[0], so = sOf(o);
      const P = (sv, z, off) => [o[0] + w.d[0] * (sv - so) + w.n[0] * off, o[1] + w.d[1] * (sv - so) + w.n[1] * off, z];
      const mid = P((s0 + s1) / 2, 0, 0);
      return { ...w, poly, s0, s1, L: s1 - s0, zb, P, rd: roadDist(mid[0], mid[1], w.n[0], w.n[1], 70) };
    }).filter(w => w.zb < 0.6 && w.L >= 2.6);
  }
  for (const st of HOUSE_STYLES) {
    if (!st.doorAt) continue; let best = null;
    for (const hs of houses) if (hs.style === st) for (const w of hs.W) {
      const off = Math.abs((st.doorAt[0] - w.outer[0][0]) * w.n[0] + (st.doorAt[1] - w.outer[0][1]) * w.n[1]), sv = st.doorAt[0] * w.d[0] + st.doorAt[1] * w.d[1];
      if (off < 4 && sv > w.s0 + 0.7 && sv < w.s1 - 0.7 && (!best || off < best.off)) best = { off, hs, w, sv };
    }
    st.doorPick = best; console.log('   ' + st.name + ': door ' + (best ? 'placed ' + best.off.toFixed(1) + ' m from surveyed point' : 'NOT placed (no wall near point)'));
  }
  for (const hs of houses) {
    const st = hs.style, walls = hs.W;
    const frame = st?.frame ?? FRAMES[Math.floor(hash(hs.cx, 1) * FRAMES.length)], doorCol = st?.door ?? DOORS[Math.floor(hash(hs.cy, 2) * DOORS.length)];
    const pick = st?.doorAt ? (st.doorPick?.hs === hs ? st.doorPick : null) : null;
    const doorWall = st?.doorAt ? pick?.w : (st && houses.some(o => o.style === st && o !== hs && o.doorDone)) ? null : walls.filter(w => w.L >= 3).sort((a, b) => (a.rd - b.rd) || (b.L - a.L))[0];
    if (doorWall) hs.doorDone = true;
    if (st?.board && !st.boardDone) {
      const bw = walls.filter(w => w.L >= 5).sort((a, b) => a.rd - b.rd)[0];
      if (bw) { st.boardDone = true; const p = bw.P((bw.s0 + bw.s1) / 2 + 0.8, 0, 0.07);
        signs.push({ type: 'board', kind: 'wood', text: st.board, x: +(p[0] - CENTER[0]).toFixed(2), z: +(-(p[1] - CENTER[1])).toFixed(2), y: 3.2, nx: +bw.n[0].toFixed(3), nz: +(-bw.n[1]).toFixed(3), w: 2.4, h: 0.27, tilt: 0.06 }); }
    }
    for (const w of walls) {
      const count = Math.max(1, Math.floor((w.L - 0.6) / 2.7)), doorSlot = w === doorWall && !pick ? Math.floor(count / 2) : -1, doorS = w === doorWall && pick ? pick.sv : null;
      const inside = (a, b, z0, z1, m) => [[a - m, z0 - m], [b + m, z0 - m], [b + m, z1 + m], [a - m, z1 + m]].every(q => pointInPoly(q[0], q[1], w.poly));
      const rect = (a, b, z0, z1, off, col) => quadD(w.P(a, z0, off), w.P(b, z0, off), w.P(b, z1, off), w.P(a, z1, off), col);
      if (st?.plinth) rect(w.s0, w.s1, 0, 0.5, 0.02, st.plinth);
      const pane = (a, b, z0, z1, off) => { const g = [w.P(a, z0, off), w.P(b, z0, off), w.P(b, z1, off), w.P(a, z1, off)]; for (const k of [0, 1, 2, 0, 2, 3]) glassS.data.push(...W3(g[k])); };
      const door = mid => {
        rect(mid - 0.56, mid + 0.56, 0.0, 2.22, 0.035, frame); rect(mid - 0.47, mid + 0.47, 0.08, 2.13, 0.05, doorCol);
        pane(mid - 0.25, mid + 0.25, 1.45, 1.95, 0.06);
        const sp = w.P(mid, 0, 0.3); boxD(sp[0], sp[1], 0, w.d[0], w.d[1], 0.75, 0.3, 0.1, STONE);
        const hd = w.P(mid + 0.36, 0, 0.07); boxD(hd[0], hd[1], 1.05, w.d[0], w.d[1], 0.06, 0.02, 0.03, [0.75, 0.75, 0.72]);
        const cp = w.P(mid, 0, 0.45); boxD(cp[0], cp[1], 2.32, w.d[0], w.d[1], 0.85, 0.45, 0.06, frame); // small canopy
      };
      if (doorS !== null) door(doorS);
      for (const [row, za, zt] of [[0, 0.85, 2.25], [1, 3.65, 4.85]]) for (let c = 0; c < count; c++) {
        const mid = w.s0 + w.L * (c + 0.5) / count;
        if (row === 0 && doorS !== null && Math.abs(mid - doorS) < 1.4) continue;
        if (row === 0 && c === doorSlot && inside(mid - 0.5, mid + 0.5, 0.3, 2.15, 0.15)) { door(mid); continue; }
        const a = mid - 0.6, b = mid + 0.6;
        if (!inside(a, b, za, zt, 0.3)) continue;
        pane(a, b, za, zt, 0.04);
        if (st?.shutters && row === 0 && hash(Math.round(mid * 10), 31) < 0.45) rect(a, b, za, zt, 0.046, [0.93, 0.93, 0.9]); // closed roller shutter
        rect(a - 0.07, b + 0.07, zt, zt + 0.07, 0.05, frame); rect(a - 0.07, b + 0.07, za - 0.07, za, 0.05, frame); rect(a - 0.07, a, za, zt, 0.05, frame); rect(b, b + 0.07, za, zt, 0.05, frame);
        rect(mid - 0.025, mid + 0.025, za, zt, 0.05, frame); if (row === 0) rect(a, b, zt - 0.38, zt - 0.33, 0.05, frame);
        const sl = w.P(mid, 0, 0.05); boxD(sl[0], sl[1], za - 0.13, w.d[0], w.d[1], 0.72, 0.07, 0.06, STONE);
      }
    }
    let zTop = -1e9, ridge = null;
    for (const r of hs.roofs) for (const p of r) zTop = Math.max(zTop, p[2]);
    for (const r of hs.roofs) {
      const zs = r.map(p => p[2]), zmin = Math.min(...zs), zmax = Math.max(...zs); if (zmax - zmin < 0.5) continue;
      const cxr = r.reduce((t, p) => t + p[0], 0) / r.length, cyr = r.reduce((t, p) => t + p[1], 0) / r.length;
      r.forEach((a, i) => {
        const b = r[(i + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 1.5) return;
        const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
        if (Math.abs(a[2] - zmin) < 0.08 && Math.abs(b[2] - zmin) < 0.08) {
          let nx = -uy, ny = ux; const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2; if ((mx - cxr) * nx + (my - cyr) * ny < 0) { nx = -nx; ny = -ny; }
          boxD(mx + nx * 0.07, my + ny * 0.07, zmin - 0.11, ux, uy, L / 2, 0.07, 0.11, hs.style?.trim ?? ZINC);
          if (zmin > 1.5) boxD(a[0] + ux * 0.25 + nx * 0.05, a[1] + uy * 0.25 + ny * 0.05, 0, ux, uy, 0.035, 0.035, zmin - 0.1, hs.style?.trim ?? ZINC);
        }
        if (Math.abs(a[2] - zTop) < 0.06 && Math.abs(b[2] - zTop) < 0.06 && (!ridge || L > ridge.L)) ridge = { a, b, L, ux, uy };
      });
    }
    if (ridge && zTop > 4) {
      const t = 0.24 + hash(hs.cx, hs.cy) * 0.12, x = ridge.a[0] + (ridge.b[0] - ridge.a[0]) * t, y = ridge.a[1] + (ridge.b[1] - ridge.a[1]) * t;
      boxD(x, y, zTop - 0.8, ridge.ux, ridge.uy, 0.3, 0.3, 1.55, hs.tone.map(c => c * 0.8)); boxD(x, y, zTop + 0.75, ridge.ux, ridge.uy, 0.36, 0.36, 0.07, STONE);
    }
  }

  // ---- garden and field boundaries (rule-based along the real BGT plot outlines; gaps at driveways and buildings)
  const hp = (p, z, u, v) => hedgeS.data.push(p[0] - CENTER[0], z, -(p[1] - CENTER[1]), u, v);
  const hedgeSeg = (a, b, nx, ny, H, T) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), a1 = [a[0] - nx * T, a[1] - ny * T], b1 = [b[0] - nx * T, b[1] - ny * T];
    const face = (p, q, u0, u1) => { hp(p, 0, u0, 0); hp(q, 0, u1, 0); hp(q, H, u1, H); hp(p, 0, u0, 0); hp(q, H, u1, H); hp(p, H, u0, H); };
    face(a, b, 0, L); face(a1, b1, 0, L); face(a, a1, 0, T); face(b, b1, 0, T);
    hp(a, H, 0, 0); hp(b, H, L, 0); hp(b1, H, L, T); hp(a, H, 0, 0); hp(b1, H, L, T); hp(a1, H, 0, T);
  };
  const posts = (a, b, spacing, r, h, col, cap) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(L / spacing)), ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
    for (let i = 0; i <= n; i++) { const x = a[0] + (b[0] - a[0]) * i / n, y = a[1] + (b[1] - a[1]) * i / n; boxD(x, y, 0, ux, uy, r, r, h, col); if (cap) boxD(x, y, h, ux, uy, r * 1.5, r * 1.5, 0.03, cap); }
    return { L, ux, uy };
  };
  const bar = (a, b, z, half, h, col) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]); boxD((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, z, (b[0] - a[0]) / L, (b[1] - a[1]) / L, L / 2, half, h, col); };
  const chainSeg = (a, b, H) => {
    const { L } = posts(a, b, 2.5, 0.028, H + 0.06, GREEN); bar(a, b, H, 0.018, 0.035, GREEN);
    const f = (p, z, u) => fenceS.data.push(p[0] - CENTER[0], z, -(p[1] - CENTER[1]), u, z * 2);
    f(a, 0.04, 0); f(b, 0.04, L * 2); f(b, H, L * 2); f(a, 0.04, 0); f(b, H, L * 2); f(a, H, 0);
  };
  const railSeg = (a, b) => { posts(a, b, 2.2, 0.05, 1.08, WOOD); bar(a, b, 0.48, 0.02, 0.09, WOOD); bar(a, b, 0.88, 0.02, 0.09, WOOD); };
  const wireSeg = (a, b) => { posts(a, b, 3.5, 0.045, 1.12, WOOD); for (const z of [0.42, 0.74, 1.04]) bar(a, b, z, 0.006, 0.012, [0.25, 0.25, 0.26]); };
  const stats = { hedge: 0, chain: 0, rail: 0, wire: 0 };
  const boundary = (polys, own, each) => polys.forEach((poly, pi) => { for (const ring of poly) for (let i = 0; i < ring.length - 1; i++) {
    const a = ring[i], b = ring[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.8) continue;
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2; let nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L;
    const in1 = classAt(mx + nx * 0.6, my + ny * 0.6).c === own, in2 = classAt(mx - nx * 0.6, my - ny * 0.6).c === own;
    if (in1 === in2 || !inWorld(mx, my, -2)) continue; if (in1) { nx = -nx; ny = -ny; }
    const out = classAt(mx + nx * 0.9, my + ny * 0.9); if (out.m !== 0 && out.m !== 6) continue; // road (driveway gap), water or building
    if (CUSTOM_PLOTS.some(([lo, hi]) => mx > lo[0] && mx < hi[0] && my > lo[1] && my < hi[1])) continue; // surveyed plots are built by hand below
    if (GARAGES.some(gd => gd.done && Math.hypot(mx - gd.at[0], my - gd.at[1]) < gd.width / 2 + 3 + L / 2)) continue; // keep garage entrances clear
    each(a, b, L, mx, my, nx, ny, pi, out);
  } });
  boundary(yardPolys, 7, (a, b, L, mx, my, nx, ny, pi) => {
    const front = roadDist(mx, my, nx, ny, 10) < 1e5, r = hash(pi, front ? 3 : 5);
    const style = front ? (r < 0.5 ? 'hedge' : r < 0.8 ? 'chain' : 'rail') : (r < 0.35 ? 'chain' : r < 0.6 ? 'rail' : r < 0.78 ? 'hedge' : null);
    if (!style) return; stats[style] += L;
    if (style === 'hedge') hedgeSeg(a, b, nx, ny, front ? 0.9 + hash(pi, 7) * 0.7 : 1.7, 0.7); else if (style === 'chain') chainSeg(a, b, 1.2); else railSeg(a, b);
  });
  boundary(pasturePolys, 1, (a, b, L, mx, my, nx, ny) => { if (L < 2 || roadDist(mx, my, nx, ny, 8) > 1e5) return; stats.wire += L; wireSeg(a, b); });
  console.log('   boundaries (m):', Object.fromEntries(Object.entries(stats).map(([k, v]) => [k, Math.round(v)])));

  const push = (type, p, o) => { if (inWorld(p[0], p[1], -4)) signs.push({ type, x: +(p[0] - CENTER[0]).toFixed(2), z: +(-(p[1] - CENTER[1])).toFixed(2), ...o }); };
  // ---- surveyed plots
  {
    const BLACK = [0.07, 0.08, 0.08];
    const meshFence = (pts, H) => { for (let i = 0; i < pts.length - 1; i++) { const a = pts[i], b = pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(L / 2.5));
      for (let k = 0; k <= n; k++) boxD(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, 0, (b[0] - a[0]) / L, (b[1] - a[1]) / L, 0.022, 0.022, H + 0.05, BLACK);
      bar(a, b, H - 0.03, 0.014, 0.03, BLACK); bar(a, b, 0.06, 0.012, 0.025, BLACK);
      const f = (p, z, u) => fenceS.data.push(p[0] - CENTER[0], z, -(p[1] - CENTER[1]), u, z * 5);
      f(a, 0.06, 0); f(b, 0.06, L * 5); f(b, H, L * 5); f(a, 0.06, 0); f(b, H, L * 5); f(a, H, 0); } };
    const hedgeLine = (pts, H, T) => { for (let i = 0; i < pts.length - 1; i++) { const a = pts[i], b = pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]); hedgeSeg(a, b, -(b[1] - a[1]) / L, (b[0] - a[0]) / L, H, T); } };
    // low clipped hedge blocks along a line, on the side given by (sx, sy)
    const blocks = (a, b, sx, sy, len, gap, H, T, inset) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L; let nx = -uy, ny = ux; if (nx * sx + ny * sy < 0) { nx = -nx; ny = -ny; }
      for (let t = 1.2; t + len < L - 0.8; t += len + gap) hedgeSeg([a[0] + ux * t + nx * inset, a[1] + uy * t + ny * inset], [a[0] + ux * (t + len) + nx * inset, a[1] + uy * (t + len) + ny * inset], -nx, -ny, H, T); };
    const pillars = (a, b, count, H) => { for (let k = 0; k < count; k++) { const t = (k + 0.5) / count, x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t; hedgeSeg([x - 0.45, y - 0.45], [x + 0.45, y - 0.45], 0, -1, H, 0.9); } };

    // Aan het Broek 7: low black mesh fence set back behind the verge, returning along the drive to an (open) gate
    const nF = [A7([958, 440]), A7([1090, 800])], sF = [A7([1120, 862]), A7([1272, 1215])], gN = A7([995, 795]), gS = A7([1015, 880]);
    meshFence([nF[0], nF[1], gN], 1.0); meshFence([gS, sF[0], sF[1], A7([880, 1390])], 1.0);
    // gate: white brick pillars with a lantern, black wrought-iron leaves standing open
    const WHITE = [0.93, 0.92, 0.88];
    for (const [hinge, tip] of [[gN, A7([953, 803])], [gS, A7([973, 890])]]) {
      boxD(hinge[0], hinge[1], 0, 1, 0, 0.3, 0.3, 1.85, WHITE); boxD(hinge[0], hinge[1], 1.85, 1, 0, 0.36, 0.36, 0.08, WHITE);
      boxD(hinge[0], hinge[1], 1.93, 1, 0, 0.03, 0.03, 0.22, BLACK); boxD(hinge[0], hinge[1], 2.15, 1, 0, 0.11, 0.11, 0.26, [1.0, 0.93, 0.72]); boxD(hinge[0], hinge[1], 2.41, 1, 0, 0.15, 0.15, 0.04, BLACK); boxD(hinge[0], hinge[1], 2.45, 1, 0, 0.05, 0.05, 0.1, BLACK);
      const L = Math.hypot(tip[0] - hinge[0], tip[1] - hinge[1]), ux = (tip[0] - hinge[0]) / L, uy = (tip[1] - hinge[1]) / L, a0 = [hinge[0] + ux * 0.32, hinge[1] + uy * 0.32];
      bar(a0, tip, 0.14, 0.014, 0.04, BLACK); bar(a0, tip, 1.12, 0.014, 0.04, BLACK);
      for (let k = 0; k <= 12; k++) { const t = k / 12; boxD(a0[0] + (tip[0] - a0[0]) * t, a0[1] + (tip[1] - a0[1]) * t, 0.14, ux, uy, 0.011, 0.011, 1.12 + 0.16 * Math.sin(t * Math.PI), BLACK); }
    }
    { // number plate on the north pillar, facing the road; rabbit figure with name sign on the front lawn
      const dx = nF[1][0] - gN[0], dy = nF[1][1] - gN[1], l = Math.hypot(dx, dy), ex = dx / l, ey = dy / l;
      push('board', [gN[0] + ex * 0.31, gN[1] + ey * 0.31], { kind: 'number', text: '7', y: 1.35, nx: +ex.toFixed(3), nz: +(-ey).toFixed(3), w: 0.22, h: 0.16, tilt: 0 });
      push('board', A7([905, 715]), { kind: 'rabbit', text: 'KWIN', y: 0.55, nx: 0.9, nz: -0.44, w: 0.85, h: 1.1, tilt: 0 });
    }
    blocks(nF[0], nF[1], -1, 0, 4, 2.2, 0.6, 0.9, 1.3); blocks(sF[0], sF[1], -1, 0, 4, 2.2, 0.6, 0.9, 1.3);
    hedgeLine([A7([962, 432]), A7([600, 625]), A7([335, 705]), A7([60, 800])], 2.0, 1.0);          // tall hedge on the north boundary
    hedgeLine([A7([850, 822]), A7([990, 792])], 0.6, 0.8); hedgeLine([A7([882, 942]), A7([1118, 864])], 0.6, 0.8);              // low hedges along the drive
    pillars(A7([862, 818]), A7([985, 793]), 4, 2.6); pillars(A7([888, 938]), A7([1008, 902]), 4, 2.6); // beech columns along the drive
    push('street', A7([1150, 792]), { blades: [{ text: '7', dx: -0.95, dz: 0.3 }] });
    // Aan het Broek 5: open frontage with a loose shrub border, post-and-wire fence to the pasture on the south side,
    // tall hedge on the far side of the farm lane to the north
    {
      const shrubs = (a, b, step, seed) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]); for (let t = 1, k = 0; t < L - 1; t += step, k++) {
        const j = hash(k, seed) - 0.5, x = a[0] + (b[0] - a[0]) * t / L + j * 1.2, y = a[1] + (b[1] - a[1]) * t / L + (hash(k, seed + 1) - 0.5) * 1.2;
        if (classAt(x, y).m === 0) addTree(x, y, 1.3 + hash(k, seed + 2) * 0.8, 1.1 + hash(k, seed + 3) * 0.5, 3, false); } };
      shrubs(A5([905, 370]), A5([1125, 1075]), 2.6, 11); shrubs(A5([732, 945]), A5([770, 1140]), 2.4, 17);
      const sb = [A5([200, 1270]), A5([770, 1160]), A5([1140, 1085])]; wireSeg(sb[0], sb[1]); wireSeg(sb[1], sb[2]);
      hedgeLine([A5([0, 300]), A5([870, 212])], 2.2, 1.5);
      push('street', A5([905, 338]), { blades: [{ text: '5', dx: -0.99, dz: 0.1 }] });
    }
    // Christmas-tree plantation north of Mennesweg 16 (traced from the aerial photo): spruces in rows, younger on the
    // road side and taller towards the back, inside a post-and-wire fence.
    {
      const plot = [[189284.5, 363371], [189359, 363387.5], [189366.5, 363335], [189290, 363334]];
      const inPlot = (x, y) => pointInPoly(x, y, plot);
      for (let k = trees.length - 5; k >= 0; k -= 5) { const x = trees[k] + CENTER[0], y = CENTER[1] - trees[k + 1]; if (inPlot(x, y)) trees.splice(k, 5); } // replace what lidar found here
      for (let y = 363330; y < 363392; y += 0.5) for (let x = 189280; x < 189370; x += 0.5) if (inPlot(x, y) && mask[maskIdx(x, y)] === SURF.tree) mask[maskIdx(x, y)] = 0;
      const rl = Math.hypot(0.19, 1), rx = 0.19 / rl, ry = -1 / rl, px = -ry, py = rx; let planted = 0; // rows run parallel to the road
      for (let u = -60; u <= 100; u += 2.0) for (let v = -80; v <= 80; v += 1.8) {
        const j1 = hash(u * 7.3, v * 3.1) - 0.5, j2 = hash(u * 2.9, v * 5.7) - 0.5, x = 189325 + px * u + rx * v + j1 * 0.35, y = 363360 + py * u + ry * v + j2 * 0.35;
        if (!inPlot(x, y) || !pointInPoly(x + 1.2, y, plot) || !pointInPoly(x - 1.2, y, plot) || !pointInPoly(x, y + 1.2, plot) || !pointInPoly(x, y - 1.2, plot)) continue;
        const back = THREE_clamp((x - 189300) / 45, 0, 1), gapChance = 0.06 + back * 0.12; if (hash(u * 1.7 + 3, v * 9.1) < gapChance) continue;
        const h = 2.3 + back * 2.2 + hash(u * 4.1, v * 6.3) * 1.5;
        addTree(x, y, h, h * 0.27, 2, false); planted++;
      }
      for (let i = 0; i < 4; i++) wireSeg(plot[i], plot[(i + 1) % 4]);
      console.log('   Christmas-tree field: ' + planted + ' spruces');
    }
    // Mennesweg 16: open frontage with the oval drive; hedge along the southern boundary
    hedgeLine([M16([590, 1095]), M16([640, 1172])], 1.2, 0.8); hedgeLine([M16([640, 1172]), M16([1300, 872])], 1.8, 0.9);
  }

  // ---- signs: street names at junctions, speed-zone signs where the OSM limit changes, mailboxes with house numbers
  const arms = new Map(), segs = [];
  for (const e of osm.elements) {
    if (e.type !== 'way' || !['unclassified', 'residential', 'tertiary', 'secondary'].includes(e.tags.highway)) continue;
    for (let i = 0; i < e.nodes.length - 1; i++) {
      const a = e.nodes[i], b = e.nodes[i + 1]; segs.push([nodes.get(a), nodes.get(b)]);
      for (const [u, v] of [[a, b], [b, a]]) (arms.get(u) ?? arms.set(u, []).get(u)).push({ to: v, name: e.tags.name || '', ms: e.tags.maxspeed || '' });
    }
  }
  const offRoad = (p, dx, dy, extra) => { let k = 0; while (k < 10 && isRoadPx(p[0] + dx * k, p[1] + dy * k)) k += 0.25; return [p[0] + dx * (k + extra), p[1] + dy * (k + extra)]; };
  for (const [id, list] of arms) {
    const P0 = nodes.get(id), dirs = list.map(a => { const q = nodes.get(a.to), l = Math.hypot(q[0] - P0[0], q[1] - P0[1]) || 1; return { ...a, dx: (q[0] - P0[0]) / l, dy: (q[1] - P0[1]) / l, ang: Math.atan2(q[1] - P0[1], q[0] - P0[0]) }; }).sort((a, b) => a.ang - b.ang);
    const names = [...new Set(dirs.map(d => d.name).filter(Boolean))];
    if (dirs.length >= 3 && names.length >= 2) {
      let pair = [dirs[0], dirs[1]];
      for (let i = 0; i < dirs.length; i++) { const a = dirs[i], b = dirs[(i + 1) % dirs.length]; if (a.name !== b.name && a.name && b.name) { pair = [a, b]; break; } }
      let bx = pair[0].dx + pair[1].dx, by = pair[0].dy + pair[1].dy; const bl = Math.hypot(bx, by); if (bl < 0.2) { bx = -pair[0].dy; by = pair[0].dx; } else { bx /= bl; by /= bl; }
      const pos = offRoad([P0[0] + bx * 4, P0[1] + by * 4], bx, by, 1.0);
      push('street', pos, { blades: names.map(nm => { const d = dirs.find(q => q.name === nm); return { text: nm, dx: +d.dx.toFixed(3), dz: +(-d.dy).toFixed(3) }; }) });
    }
    const speeds = new Set(dirs.map(d => d.ms).filter(Boolean));
    if (speeds.size >= 2) for (const d of dirs) {
      if (!d.ms || !dirs.some(o => o.ms && o.ms !== d.ms)) continue;
      const pos = offRoad([P0[0] + d.dx * 9, P0[1] + d.dy * 9], d.dy, -d.dx, 1.1);
      push('speed', pos, { text: d.ms, nx: +(-d.dx).toFixed(3), nz: +d.dy.toFixed(3) });
    }
  }
  const seen = new Set();
  for (const f of await bgt('pand_nummeraanduiding')) {
    if (!live(f) || f.geometry?.type !== 'Point') continue;
    const text = String(f.properties.tekst ?? f.properties.nummeraanduidingtekst ?? '').trim(); if (!text) continue;
    const [lx, ly] = f.geometry.coordinates; let best = null, bd = 90;
    for (const [a, b] of segs) { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.min(1, Math.max(0, ((lx - a[0]) * dx + (ly - a[1]) * dy) / (dx * dx + dy * dy || 1))), qx = a[0] + dx * t, qy = a[1] + dy * t, d = Math.hypot(lx - qx, ly - qy); if (d < bd) { bd = d; const l = Math.hypot(dx, dy) || 1; best = { qx, qy, tx: dx / l, ty: dy / l }; } }
    if (!best || bd < 4) continue;
    const key = text + '@' + Math.round(best.qx / 12) + '_' + Math.round(best.qy / 12); if (seen.has(key)) continue; seen.add(key);
    const ux = (lx - best.qx) / bd, uy = (ly - best.qy) / bd, edge = offRoad([best.qx, best.qy], ux, uy, 0);
    let pos = [edge[0] + ux * 1.0 + best.tx * 2.6, edge[1] + uy * 1.0 + best.ty * 2.6], side = 1;
    if (classAt(pos[0], pos[1]).m !== 0) { pos = [edge[0] + ux * 1.0 - best.tx * 2.6, edge[1] + uy * 1.0 - best.ty * 2.6]; side = -1; }
    if (classAt(pos[0], pos[1]).m !== 0) continue;
    push('mailbox', pos, { text, nx: +(-ux).toFixed(3), nz: +uy.toFixed(3) });
    const rp = [edge[0] + ux * 0.7 - best.tx * 2.6 * side, edge[1] + uy * 0.7 - best.ty * 2.6 * side];
    if (classAt(rp[0], rp[1]).m === 0) { boxD(rp[0], rp[1], 0, ux, uy, 0.045, 0.045, 0.85, [0.93, 0.93, 0.9]); boxD(rp[0], rp[1], 0.52, ux, uy, 0.05, 0.05, 0.14, [0.8, 0.1, 0.08]); }
  }
  // ---- drive-in garages: concrete floor, door frame, apron, and a gap in the collision mask
  for (const gdef of GARAGES) {
    const G = gdef.done; if (!G) { console.log('   WARNING: no wall found for garage at', gdef.at); continue; }
    const CONCRETE = [0.5, 0.5, 0.48], DARK = [0.2, 0.21, 0.22], mid = (G.a + G.b) / 2, half = (G.b - G.a) / 2;
    for (const ring of G.groundRings) { const flat = ring.flat(); for (const k of earcut(flat, [], 2)) det.data.push(ring[k][0] - CENTER[0], 0.04, -(ring[k][1] - CENTER[1]), ...CONCRETE); }
    for (const sv of [G.a - 0.1, G.b + 0.1]) { const p = G.P(sv, 0); boxD(p[0], p[1], 0, G.d[0], G.d[1], 0.1, 0.14, G.h, DARK); }
    const lt = G.P(mid, 0); boxD(lt[0], lt[1], G.h, G.d[0], G.d[1], half + 0.2, 0.14, 0.22, DARK);
    boxD(lt[0] + G.n[0] * 1.6, lt[1] + G.n[1] * 1.6, 0, G.d[0], G.d[1], half, 1.6, 0.035, CONCRETE);
    let dmax = 0; while (dmax < 60 && mask[maskIdx(lt[0] - G.n[0] * (dmax + 0.5), lt[1] - G.n[1] * (dmax + 0.5))] === SURF.building) dmax += 0.25;
    const depth = Math.min(gdef.depth, dmax - 1); let carved = 0;
    const innerHalf = Math.max(half, (gdef.inner ?? 0) / 2);
    for (let sv = mid - innerHalf; sv <= mid + innerHalf; sv += 0.2) for (let t = -3.2; t <= depth; t += 0.2) {
      const door = sv >= G.a + 0.3 && sv <= G.b - 0.3; if (!door && t < 1.2) continue; // the front wall stays solid beside the door
      const p = G.P(sv, 0), i = maskIdx(p[0] - G.n[0] * t, p[1] - G.n[1] * t);
      if (t < 0.3 ? (mask[i] === 0 || mask[i] === SURF.building) : mask[i] === SURF.building) { mask[i] = SURF.pavers; carved++; }
    }
    garageInfo.push({ x: +(lt[0] - CENTER[0]).toFixed(2), z: +(-(lt[1] - CENTER[1])).toFixed(2), nx: +G.n[0].toFixed(4), nz: +(-G.n[1]).toFixed(4), dx: +G.d[0].toFixed(4), dz: +(-G.d[1]).toFixed(4), depth: +depth.toFixed(2), width: +(G.b - G.a).toFixed(2), inner: innerHalf * 2 });
    console.log(`   garage: building is ${dmax.toFixed(1)} m deep here, parking bay ${(G.b - G.a).toFixed(1)} x ${depth.toFixed(1)} m`);
  }
  const cnt = {}; for (const g of signs) cnt[g.type] = (cnt[g.type] || 0) + 1;
  console.log('   signs:', cnt, '| detail triangles:', det.data.length / 18, '| houses:', houses.length);
}

// ---------------------------------------------------------------- 6. write output
console.log('6/6 writing');
const manifest = { center: CENTER, address: [ADDRESS[0] - CENTER[0], -(ADDRESS[1] - CENTER[1])], size: SIZE, tiles: TILES, tileSize: TILE, farSize: FAR_SIZE, maskRes: MASK_RES, maskN: MASK_N, meshes: {}, trees: trees.length / 5, treeStride: 5, reliefN: RN, reliefScale: 150,
  track: line.map(p => [+(p[0] - CENTER[0]).toFixed(2), +(-(p[1] - CENTER[1])).toFixed(2)]), roadNames, signs, garages: garageInfo };
const chunks = []; let offset = 0;
for (const [name, s] of Object.entries(sinks)) {
  const arr = new Float32Array(s.data);
  manifest.meshes[name] = { offset, length: arr.length, stride: s.stride };
  chunks.push(Buffer.from(arr.buffer)); offset += arr.byteLength;
}
manifest.treeOffset = offset;
chunks.push(Buffer.from(new Float32Array(trees).buffer));
fs.writeFileSync(`${OUT}/geom.bin`, Buffer.concat(chunks));
fs.writeFileSync(`${OUT}/world.json`, JSON.stringify(manifest));
await sharp(Buffer.from(Uint8Array.from(mask, v => v * 40)), { raw: { width: MASK_N, height: MASK_N, channels: 1 } }).png().toFile(`${OUT}/mask.png`);
await sharp(Buffer.from(Uint8Array.from(cover, v => v * 25)), { raw: { width: MASK_N, height: MASK_N, channels: 1 } }).png().toFile(`${OUT}/cover.png`);
await sharp(Buffer.from(Uint8Array.from(relief, v => Math.min(255, Math.round(v * 150)))), { raw: { width: RN, height: RN, channels: 1 } }).png().toFile(`${OUT}/relief.png`);
// debug overview
const dbg = Buffer.alloc(MASK_N * MASK_N * 3);
const pal = [[60, 110, 50], [70, 70, 75], [150, 110, 90], [170, 150, 110], [40, 90, 200], [200, 60, 50], [20, 60, 20]];
mask.forEach((v, i) => { dbg[i * 3] = pal[v][0]; dbg[i * 3 + 1] = pal[v][1]; dbg[i * 3 + 2] = pal[v][2]; });
for (const p of line) { const px = Math.floor((p[0] - X0) / MASK_RES), py = Math.floor((Y1 - p[1]) / MASK_RES); for (let o = -2; o <= 2; o++) for (let q = -2; q <= 2; q++) { const i = ((py + o) * MASK_N + px + q) * 3; dbg[i] = 255; dbg[i + 1] = 255; dbg[i + 2] = 0; } }
for (let k = 0; k < trees.length; k += 5) { const px = Math.floor((trees[k] + SIZE / 2) / MASK_RES), py = Math.floor((trees[k + 1] + SIZE / 2) / MASK_RES); for (let o = -1; o <= 1; o++) for (let q = -1; q <= 1; q++) { const i = ((py + o) * MASK_N + px + q) * 3; if (i >= 0 && i < dbg.length - 3) { dbg[i] = 10; dbg[i + 1] = 60; dbg[i + 2] = 15; } } }
await sharp(dbg, { raw: { width: MASK_N, height: MASK_N, channels: 3 } }).resize(1600, 1600).png().toFile(`${RAW}/debug.png`);
console.log('done:', Object.keys(manifest.meshes).length, 'meshes,', (offset / 1e6).toFixed(1), 'MB geometry');
