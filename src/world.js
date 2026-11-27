// Builds the digital twin scene from the preprocessed open data in /data.
import * as THREE from 'three';
import { makeTextures, makeBanner } from './textures.js';
import { buildTrees, buildGrass, updateVegetation } from './vegetation.js';
import { buildDetails, roofTiles } from './details.js';
import { loadRelief } from './relief.js';

export const SURF = { GRASS: 0, ASPHALT: 1, PAVERS: 2, UNPAVED: 3, WATER: 4, BUILDING: 5, TREE: 6 };
// Direction towards the sun. Chosen to match the shadows baked into the aerial photo (sun in the SSE).
export const SUN_DIR = new THREE.Vector3(0.42, 0.62, 0.66).normalize();

function loadImage(url) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
}

// Adds a world-space detail multiplier to a standard material so the 20 cm/px aerial photo
// stays crisp right in front of the camera. `tint` optionally pulls the colour towards a target.
const COVER_HALF = '800.0', COVER_SIZE = '1600.0';
function withDetail(mat, detail, scale, { strength = 1, tint = null, tintAmount = 0, sat = 1.35, cover = null, tintFloor = 0.35, trench = null, ditch = false } = {}) {
  mat.onBeforeCompile = sh => {
    sh.uniforms.uDetail = { value: detail };
    sh.uniforms.uSat = { value: sat };
    sh.uniforms.uCover = { value: cover };
    sh.uniforms.uTrench = { value: trench };
    sh.uniforms.uTint = { value: new THREE.Color(tint ?? 0xffffff) };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nuniform sampler2D uDetail;\nuniform vec3 uTint;\nuniform float uSat;\nuniform sampler2D uCover;\nuniform sampler2D uTrench;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          ${trench ? `if (texture2D(uTrench, (vWPos.xz + ${COVER_HALF}) / ${COVER_SIZE}).r > 0.5) discard;` : ''}
          float dist = length(vWPos - cameraPosition);
          ${ditch ? `{ float dd = clamp(-vWPos.y, 0.0, 1.5); float l0 = dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.22, 0.34, 0.10) * (0.6 + l0 * 1.4), smoothstep(0.02, 0.3, dd) * 0.8);
            diffuseColor.rgb *= 1.0 - 0.4 * smoothstep(0.55, 1.25, dd); }` : ''}
          float lum = dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15));
          diffuseColor.rgb = max(mix(vec3(lum), diffuseColor.rgb, uSat), 0.0);
          ${cover ? `{
            // the aerial photo is a dull early-spring flight: regrade vegetation to summer using the BGT land cover
            vec4 cov = texture2D(uCover, (vWPos.xz + ${COVER_HALF}) / ${COVER_SIZE});
            float veg = smoothstep(-0.03, 0.05, diffuseColor.g - max(diffuseColor.r, diffuseColor.b));
            vec3 lush = vec3(0.34, 0.50, 0.14) * (0.5 + lum * 1.6);
            diffuseColor.rgb = mix(diffuseColor.rgb, lush, clamp(cov.r * (0.5 + 0.5 * veg), 0.0, 1.0) * 0.88);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.11, 0.17, 0.05) * (0.55 + lum * 2.2), cov.g * 0.6);
          }` : ''}
          diffuseColor.rgb = mix(diffuseColor.rgb, uTint * (${tintFloor.toFixed(2)} + lum * ${(1.65 - tintFloor * 1.4).toFixed(2)}), ${tintAmount.toFixed(3)});
          float fine = texture2D(uDetail, vWPos.xz * ${scale.toFixed(4)}).r * 2.0;
          float coarse = texture2D(uDetail, vWPos.xz * ${(scale * 0.137).toFixed(5)} + 0.37).r * 2.0;
          float fadeFine = 1.0 - smoothstep(18.0, 70.0, dist);
          float fadeCoarse = 1.0 - smoothstep(90.0, 320.0, dist);
          diffuseColor.rgb *= mix(1.0, fine, fadeFine * ${strength.toFixed(3)}) * mix(1.0, coarse, fadeCoarse * ${(strength * 0.6).toFixed(3)});
        }`);
  };
  mat.customProgramCacheKey = () => `detail-${scale}-${strength}-${tintAmount}-${tint}-${!!cover}-${tintFloor}-${!!trench}-${ditch}`;
  return mat;
}

export async function buildWorld(scene, renderer, onProgress, { lowMem = false } = {}) {
  const [manifest, geomBuf] = await Promise.all([
    fetch('data/world.json').then(r => r.json()),
    fetch('data/geom.bin').then(r => r.arrayBuffer()),
  ]);
  onProgress(0.1);
  const W = manifest, half = W.size / 2;
  const tex = makeTextures();
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const mesh = name => { const m = W.meshes[name]; return m ? new Float32Array(geomBuf, m.offset, m.length) : null; };

  // ---------------- sky, sun, fog
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { uSun: { value: SUN_DIR } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      varying vec3 vDir; uniform vec3 uSun;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
      float fbm(vec2 p){ float s = 0.0, a = 0.5; for(int i=0;i<5;i++){ s += a*noise(p); p = p*2.03+7.1; a *= 0.5; } return s; }
      void main(){
        vec3 d = normalize(vDir); float h = max(d.y, 0.0);
        vec3 zen = vec3(0.07, 0.22, 0.60), hor = vec3(0.56, 0.72, 0.92);
        vec3 col = mix(hor, zen, pow(h, 0.5));
        float sd = max(dot(d, uSun), 0.0);
        col += vec3(1.0, 0.82, 0.6) * pow(sd, 10.0) * 0.22;
        vec2 uv = d.xz / (h + 0.14) * 0.9;
        float c = fbm(uv * 1.3 + 3.0), cov = smoothstep(0.60, 0.80, c) * smoothstep(0.015, 0.16, d.y);
        vec3 cloud = mix(vec3(0.72, 0.76, 0.82), vec3(1.0, 0.98, 0.95), smoothstep(0.5, 0.85, c + sd * 0.25));
        col = mix(col, cloud, cov * 0.9);
        col += vec3(1.0, 0.93, 0.8) * pow(sd, 900.0) * 8.0;
        col = mix(vec3(0.52, 0.60, 0.70), col, smoothstep(-0.01, 0.11, d.y));
        gl_FragColor = vec4(col * 1.55, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(20000, 48, 24), skyMat); sky.frustumCulled = false; scene.add(sky);
  // haze ring in exactly the fog colour so distant terrain melts into the sky
  const hazeGeo = new THREE.CylinderGeometry(19000, 19000, 5200, 64, 1, true);
  { const p = hazeGeo.attributes.position, c = new Float32Array(p.count * 4); for (let i = 0; i < p.count; i++) c.set([1, 1, 1, p.getY(i) > 0 ? 0 : 1], i * 4); hazeGeo.setAttribute('color', new THREE.BufferAttribute(c, 4)); hazeGeo.translate(0, 2550, 0); }
  const haze = new THREE.Mesh(hazeGeo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, fog: false, toneMapped: false, side: THREE.BackSide }));
  haze.frustumCulled = false; haze.renderOrder = -1; sky.renderOrder = -2; sky.add(haze);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene(); envScene.add(new THREE.Mesh(sky.geometry, skyMat));
  scene.environment = pmrem.fromScene(envScene, 0, 1, 30000).texture;
  scene.environmentIntensity = 0.3;
  scene.fog = new THREE.FogExp2(0xffffff, 0.00024); // three applies fog after tone mapping / output encoding, so this is the on-screen colour
  scene.fog.color.setRGB(0.74, 0.82, 0.91); haze.material.color.setRGB(0.74, 0.82, 0.91, THREE.SRGBColorSpace);

  const sun = new THREE.DirectionalLight(0xfff1dc, 3.3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(lowMem ? 2048 : 4096, lowMem ? 2048 : 4096);
  const sc = sun.shadow.camera; sc.left = -110; sc.right = 110; sc.top = 110; sc.bottom = -110; sc.near = 1; sc.far = 600;
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.06;
  scene.add(sun, sun.target);
  scene.add(new THREE.HemisphereLight(0xe4ecf7, 0x7a7a60, 0.8));

  // ---------------- aerial photo tiles
  const loader = new THREE.TextureLoader();
  const orthoTex = {};
  let loaded = 0;
  const loadTex = url => loader.loadAsync(url).then(t => {
    if (lowMem && t.image.width > 1024) { // phones: quarter the aerial-photo memory
      const cv = document.createElement('canvas'); cv.width = cv.height = 1024; cv.getContext('2d').drawImage(t.image, 0, 0, 1024, 1024); t.dispose(); t = new THREE.CanvasTexture(cv);
    }
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; onProgress(0.1 + 0.7 * (++loaded / 17)); return t; });
  const jobs = [];
  for (let i = 0; i < W.tiles; i++) for (let j = 0; j < W.tiles; j++) jobs.push(loadTex(`data/ortho/t_${i}_${j}.jpg`).then(t => { orthoTex[`${i}_${j}`] = t; }));
  let farTex; jobs.push(loadTex('data/ortho/far.jpg').then(t => { farTex = t; }));
  const [maskImg, coverImg, reliefImg] = await Promise.all([loadImage('data/mask.png'), loadImage('data/cover.png'), loadImage('data/relief.png'), ...jobs]);
  const relief = loadRelief(W, reliefImg);
  const readGray = (img, div) => {
    const cv = document.createElement('canvas'); cv.width = cv.height = W.maskN;
    const ctx = cv.getContext('2d', { willReadFrequently: true }); ctx.drawImage(img, 0, 0);
    const rgba = ctx.getImageData(0, 0, W.maskN, W.maskN).data, out = new Uint8Array(W.maskN * W.maskN);
    for (let i = 0; i < out.length; i++) out[i] = Math.round(rgba[i * 4] / div);
    return out;
  };
  const mask = readGray(maskImg, 40), cover = readGray(coverImg, 25);
  // R = how lush/green the ground should be, G = forest floor, B = grass height
  const LUSH = [0.5, 0.9, 1.0, 0.12, 0.3, 0.3, 0.3, 0.6, 0.8, 0.6], FOREST = [0, 0, 0, 0, 1, 1, 1, 0, 0, 0.3], GRASS = [0.3, 0.42, 1.0, 0.0, 0.6, 0.35, 0.5, 0.0, 0.5, 0.3];
  const cdata = new Uint8Array(W.maskN * W.maskN * 4);
  for (let i = 0; i < mask.length; i++) {
    const m = mask[i], c = m === 4 ? 2 : Math.min(9, cover[i]), open = m === 0 || m === 6 || m === 4; // ditches are overgrown like the verge
    cdata[i * 4] = open ? LUSH[c] * 255 : 0; cdata[i * 4 + 1] = open ? FOREST[c] * 255 : 0; cdata[i * 4 + 2] = open ? GRASS[c] * 255 : 0; cdata[i * 4 + 3] = 255;
  }
  const coverTex = new THREE.DataTexture(cdata, W.maskN, W.maskN, THREE.RGBAFormat);
  coverTex.magFilter = coverTex.minFilter = THREE.LinearFilter; coverTex.needsUpdate = true;

  // far photo as a frame around the detailed area (so ditches can dip below ground level inside it)
  {
    const fh = W.farSize / 2, e = half - 3, pos = [], uv = [], nor = [];
    for (const [x0, z0, x1, z1] of [[-fh, -fh, fh, -e], [-fh, e, fh, fh], [-fh, -e, -e, e], [e, -e, fh, e]])
      for (const [x, z] of [[x0, z0], [x0, z1], [x1, z1], [x0, z0], [x1, z1], [x1, z0]]) { pos.push(x, -0.35, z); nor.push(0, 1, 0); uv.push((x + fh) / W.farSize, 1 - (z + fh) / W.farSize); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: farTex, roughness: 1 })));
  }
  // endless plain beyond the far photo so the horizon never shows a hard edge
  const plain = new THREE.Mesh(new THREE.CircleGeometry(30000, 48), new THREE.MeshStandardMaterial({ color: 0x5d6b47, roughness: 1 }));
  plain.rotation.x = -Math.PI / 2; plain.position.y = -3; scene.add(plain);

  // uv helper: world xz -> uv inside tile (i,j)
  const tileUV = (x, z, i, j) => [(x + half - i * W.tileSize) / W.tileSize, (-z + half - j * W.tileSize) / W.tileSize];
  const ground = new THREE.Group(); scene.add(ground);
  const roadDefs = {
    asphalt: { detail: tex.asphalt, scale: 0.55, tint: 0x8b8b88, tintAmount: 0.85, floor: 0.7, rough: 0.95, y: 0.02 },
    pavers: { detail: tex.pavers, scale: 0.6, tint: 0x8d7466, tintAmount: 0.35, rough: 0.9, y: 0.02 },
    unpaved: { detail: tex.asphalt, scale: 0.25, tint: 0x9a8a6c, tintAmount: 0.25, rough: 1, y: 0.015 },
    water: { detail: tex.grass, scale: 0.05, tint: 0x1c2620, tintAmount: 0.85, rough: 0.25, y: -1.05 },
  };
  for (let i = 0; i < W.tiles; i++) for (let j = 0; j < W.tiles; j++) {
    const map = orthoTex[`${i}_${j}`];
    // ground tile
    const g = new THREE.PlaneGeometry(W.tileSize, W.tileSize); g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, withDetail(new THREE.MeshStandardMaterial({ map, roughness: 1, metalness: 0 }), tex.grass, 0.45, { strength: 0.75, cover: coverTex, trench: relief.trenchTex }));
    relief.addTile(scene, i, j, withDetail(new THREE.MeshStandardMaterial({ map, roughness: 1, metalness: 0 }), tex.grass, 0.45, { strength: 0.75, cover: coverTex, ditch: true }), tileUV);
    m.position.set(-half + (i + 0.5) * W.tileSize, 0, half - (j + 0.5) * W.tileSize);
    m.receiveShadow = true; ground.add(m);
    // BGT surfaces
    for (const [cls, def] of Object.entries(roadDefs)) {
      const a = mesh(`${cls}_${i}_${j}`); if (!a) continue;
      const n = a.length / 2, pos = new Float32Array(n * 3), uv = new Float32Array(n * 2), nor = new Float32Array(n * 3);
      for (let k = 0; k < n; k++) { const x = a[k * 2], z = a[k * 2 + 1]; pos.set([x, def.y, z], k * 3); uv.set(tileUV(x, z, i, j), k * 2); nor[k * 3 + 1] = 1; }
      const bg = new THREE.BufferGeometry();
      bg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); bg.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); bg.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      const mat = withDetail(new THREE.MeshStandardMaterial({ map, roughness: def.rough, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), def.detail, def.scale, { strength: 0.8, tint: def.tint, tintAmount: def.tintAmount, tintFloor: def.floor ?? 0.35 });
      const rm = new THREE.Mesh(bg, mat); rm.receiveShadow = true; ground.add(rm);
    }
    // roofs, textured straight from the aerial photo
    const r = mesh(`roof_${i}_${j}`);
    if (r) {
      const n = r.length / 3, uv = new Float32Array(n * 2);
      for (let k = 0; k < n; k++) uv.set(tileUV(r[k * 3], r[k * 3 + 2], i, j), k * 2);
      const bg = new THREE.BufferGeometry();
      bg.setAttribute('position', new THREE.BufferAttribute(r.slice(), 3)); bg.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      bg.computeVertexNormals();
      const rm = new THREE.Mesh(bg, roofTiles(new THREE.MeshStandardMaterial({ map, roughness: 0.85, metalness: 0, side: THREE.DoubleSide })));
      rm.castShadow = rm.receiveShadow = true; scene.add(rm);
    }
  }

  // ---------------- walls (brick houses / clad sheds) and windows
  const wall = mesh('wall');
  if (wall) {
    const parts = [[], []];
    for (let k = 0; k < wall.length; k += 27) { const kind = wall[k + 8] > 0.5 ? 1 : 0; for (let q = 0; q < 27; q++) parts[kind].push(wall[k + q]); }
    parts.forEach((p, kind) => {
      if (!p.length) return;
      const arr = new Float32Array(p), ib = new THREE.InterleavedBuffer(arr, 9), bg = new THREE.BufferGeometry();
      bg.setAttribute('position', new THREE.InterleavedBufferAttribute(ib, 3, 0));
      bg.setAttribute('uv', new THREE.InterleavedBufferAttribute(ib, 2, 3));
      bg.setAttribute('color', new THREE.InterleavedBufferAttribute(ib, 3, 5));
      bg.computeVertexNormals();
      const map = kind ? tex.cladding : tex.brick; map.repeat.set(0.5, 0.5);
      const m = new THREE.Mesh(bg, new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: kind ? 0.6 : 0.92, metalness: kind ? 0.25 : 0, side: THREE.DoubleSide }));
      m.castShadow = m.receiveShadow = true; scene.add(m);
    });
  }
  const glass = mesh('glass');
  if (glass) {
    const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.BufferAttribute(glass.slice(), 3)); bg.computeVertexNormals();
    scene.add(new THREE.Mesh(bg, new THREE.MeshPhysicalMaterial({ color: 0x1a2630, roughness: 0.06, metalness: 0.85, envMapIntensity: 2.2, side: THREE.DoubleSide })));
  }
  onProgress(0.85);

  // ---------------- road edge strips, dashes, hedges
  const veg = buildTrees(scene, new Float32Array(geomBuf, W.treeOffset, W.trees * W.treeStride), W.treeStride);
  const grassCam = buildGrass(scene, veg, coverTex, farTex, W, relief.reliefTex);
  const edge = mesh('edge');
  if (edge) {
    const n = edge.length / 4, pos = new Float32Array(n * 3), uv = new Float32Array(n * 2), nor = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) { pos.set([edge[k * 4], 0.03, edge[k * 4 + 1]], k * 3); uv.set([edge[k * 4 + 2], edge[k * 4 + 3]], k * 2); nor[k * 3 + 1] = 1; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: veg.paver, roughness: 0.95, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
    m.receiveShadow = true; scene.add(m);
  }
  const dash = mesh('dash');
  if (dash) {
    const n = dash.length / 2, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
    for (let k = 0; k < n; k++) { pos.set([dash[k * 2], 0.035, dash[k * 2 + 1]], k * 3); nor[k * 3 + 1] = 1; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xd9d9d2, roughness: 0.8, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    m.receiveShadow = true; scene.add(m);
  }
  const hedge = mesh('hedge');
  if (hedge) {
    const ib = new THREE.InterleavedBuffer(hedge.slice(), 5), g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.InterleavedBufferAttribute(ib, 3, 0)); g.setAttribute('uv', new THREE.InterleavedBufferAttribute(ib, 2, 3)); g.computeVertexNormals();
    const hm = tex.leaves.clone(); hm.repeat.set(0.6, 0.6); hm.needsUpdate = true;
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: hm, color: 0x7aa64a, side: THREE.DoubleSide }));
    m.castShadow = m.receiveShadow = true; scene.add(m);
  }

  buildDetails(scene, mesh, W);

  // ---------------- start / finish gantry and checkpoint beacons
  const track = W.track.map(p => new THREE.Vector2(p[0], p[1]));
  const dirAt = i => track[(i + 2) % track.length].clone().sub(track[(i - 2 + track.length) % track.length]).normalize();
  {
    const p = track[0], d = dirAt(0), side = new THREE.Vector2(-d.y, d.x), gantry = new THREE.Group();
    const postMat = new THREE.MeshStandardMaterial({ color: 0x2b2e33, metalness: 0.7, roughness: 0.4 });
    for (const s of [-1, 1]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.25, 5.4, 0.25), postMat); post.position.set(side.x * 4.6 * s, 2.7, side.y * 4.6 * s); post.castShadow = true; gantry.add(post); }
    const banner = new THREE.Mesh(new THREE.BoxGeometry(9.4, 1.15, 0.18), [postMat, postMat, postMat, postMat, new THREE.MeshStandardMaterial({ map: makeBanner('AAN HET BROEK · START / FINISH'), roughness: 0.6 }), new THREE.MeshStandardMaterial({ map: makeBanner('AAN HET BROEK · START / FINISH'), roughness: 0.6 })]);
    banner.position.y = 4.9; banner.rotation.y = Math.atan2(d.x, d.y); banner.castShadow = true; gantry.add(banner);
    gantry.position.set(p.x, 0, p.y); scene.add(gantry);
  }
  const NCP = 8, checkpoints = [];
  const beaconGeo = new THREE.CylinderGeometry(0.09, 0.09, 2.2, 8); beaconGeo.translate(0, 1.1, 0);
  for (let c = 1; c < NCP; c++) {
    const idx = Math.floor(c * track.length / NCP), p = track[idx], d = dirAt(idx), side = new THREE.Vector2(-d.y, d.x);
    const mat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xffa514, emissiveIntensity: 0.4, roughness: 0.4 });
    for (const s of [-1, 1]) { const b = new THREE.Mesh(beaconGeo, mat); b.position.set(p.x + side.x * 3.6 * s, 0, p.y + side.y * 3.6 * s); b.castShadow = true; scene.add(b); }
    checkpoints.push({ idx, mat });
  }

  // ---------------- surface / collision lookup
  const surfaceAt = (x, z) => {
    const px = Math.floor((x + half) / W.maskRes), py = Math.floor((z + half) / W.maskRes);
    if (px < 0 || py < 0 || px >= W.maskN || py >= W.maskN) return SURF.BUILDING; // world edge is solid
    return mask[py * W.maskN + px];
  };
  onProgress(1);
  pmrem.dispose();
  const fwd = new THREE.Vector3();
  const update = (camera, time) => { updateVegetation(time); camera.getWorldDirection(fwd); grassCam.value.set(camera.position.x + fwd.x * 26, 0, camera.position.z + fwd.z * 26); };
  return { update, depthAt: relief.depthAt, sky, manifest: W, track, checkpoints, surfaceAt, sun, roadNames: W.roadNames };
}
