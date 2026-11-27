// House / garden / roadside details: coloured trim geometry, chain-link fences, signs, roof tiles.
import * as THREE from 'three';

// Adds a procedural roof-tile relief to roofs that are textured from the aerial photo, so they hold
// up when you drive right past: courses run up the slope, columns along the eaves.
export function roofTiles(mat) {
  mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRPos;\nvarying vec3 vRNor;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvRPos = transformed;\nvRNor = normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vRPos;\nvarying vec3 vRNor;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          vec3 N = normalize(vRNor); if (N.y < 0.0) N = -N;
          float sl = length(N.xz), fade = 1.0 - smoothstep(30.0, 120.0, length(vRPos - cameraPosition));
          float lum = dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15));
          diffuseColor.rgb = max(mix(vec3(lum), diffuseColor.rgb, 1.3), 0.0);
          if (sl > 0.2) {
            vec2 h = N.xz / sl;
            float t = dot(vRPos.xz, vec2(-h.y, h.x)), course = vRPos.y / (0.30 * sl), row = floor(course), cf = fract(course);
            float colf = fract(t / 0.24 + 0.5 * mod(row, 2.0));
            float shade = (0.70 + 0.30 * smoothstep(0.0, 0.4, cf)) * (0.88 + 0.12 * smoothstep(0.0, 0.14, colf)) * (0.96 + 0.08 * sin(colf * 6.283));
            diffuseColor.rgb *= mix(1.0, shade * 1.14, fade);
          } else {
            float g = fract(sin(dot(floor(vRPos.xz * 14.0), vec2(127.1, 311.7))) * 43758.5453);
            diffuseColor.rgb *= mix(1.0, 0.88 + 0.24 * g, fade);
          }
        }`);
  };
  mat.customProgramCacheKey = () => 'roof-tiles';
  return mat;
}

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
const streetTex = text => canvasTex(512, 104, (g, w, h) => {
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.fillStyle = '#17479e'; g.beginPath(); g.roundRect(5, 5, w - 10, h - 10, 10); g.fill();
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  let size = 54; g.font = `600 ${size}px "Segoe UI", Arial, sans-serif`;
  while (g.measureText(text).width > w - 44 && size > 22) { size -= 2; g.font = `600 ${size}px "Segoe UI", Arial, sans-serif`; }
  g.fillText(text, w / 2, h / 2 + 3);
});
const numberTex = text => canvasTex(128, 96, (g, w, h) => {
  g.fillStyle = '#f4f4ef'; g.fillRect(0, 0, w, h); g.strokeStyle = '#222'; g.lineWidth = 5; g.strokeRect(3, 3, w - 6, h - 6);
  g.fillStyle = '#111'; g.textAlign = 'center'; g.textBaseline = 'middle';
  let size = 62; g.font = `700 ${size}px "Segoe UI", Arial, sans-serif`;
  while (g.measureText(text).width > w - 24 && size > 20) { size -= 2; g.font = `700 ${size}px "Segoe UI", Arial, sans-serif`; }
  g.fillText(text, w / 2, h / 2 + 4);
});
const speedTex = text => canvasTex(192, 256, (g, w, h) => {
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.strokeStyle = '#111'; g.lineWidth = 6; g.strokeRect(3, 3, w - 6, h - 6);
  g.fillStyle = '#d0171b'; g.beginPath(); g.arc(w / 2, 100, 78, 0, 6.3); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.arc(w / 2, 100, 58, 0, 6.3); g.fill();
  g.fillStyle = '#111'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 70px Arial, sans-serif'; g.fillText(text, w / 2, 104);
  g.font = '700 44px Arial, sans-serif'; g.fillText('ZONE', w / 2, 218);
});

export function buildDetails(scene, mesh, W) {
  // ---- window frames, sills, doors, gutters, chimneys, fence posts and rails (vertex-coloured boxes)
  const det = mesh('detail');
  if (det) {
    const ib = new THREE.InterleavedBuffer(det.slice(), 6), g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.InterleavedBufferAttribute(ib, 3, 0)); g.setAttribute('color', new THREE.InterleavedBufferAttribute(ib, 3, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.05, side: THREE.DoubleSide }));
    m.castShadow = m.receiveShadow = true; scene.add(m);
  }
  // ---- chain-link fence panels
  const fence = mesh('fence');
  if (fence) {
    const tex = canvasTex(64, 64, (g, w) => {
      g.clearRect(0, 0, w, w); g.strokeStyle = 'rgba(38,58,46,0.95)'; g.lineWidth = 2.2;
      for (let i = -w; i < w * 2; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + w, w); g.stroke(); g.beginPath(); g.moveTo(i + w, 0); g.lineTo(i, w); g.stroke(); }
    });
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    const ib = new THREE.InterleavedBuffer(fence.slice(), 5), g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.InterleavedBufferAttribute(ib, 3, 0)); g.setAttribute('uv', new THREE.InterleavedBufferAttribute(ib, 2, 3)); g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    m.renderOrder = 2; scene.add(m);
  }
  // ---- signs
  const metal = new THREE.MeshStandardMaterial({ color: 0x9a9da1, metalness: 0.8, roughness: 0.4 });
  const postGeo = new THREE.CylinderGeometry(0.035, 0.035, 1, 10); postGeo.translate(0, 0.5, 0);
  const bladeGeo = new THREE.BoxGeometry(0.98, 0.2, 0.025), cache = new Map();
  const texFor = (kind, text, make) => { const k = kind + text; if (!cache.has(k)) cache.set(k, make(text)); return cache.get(k); };
  // flat boards: house name board, number plates, garden figures
  const boardTex = (kind, text) => kind === 'wood' ? canvasTex(1024, 140, (g, w, h) => {
    // a weathered oak plank: warm base, wavy grain, a couple of knots, darker routed edge
    let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const base = g.createLinearGradient(0, 0, 0, h); base.addColorStop(0, '#9a6a36'); base.addColorStop(0.5, '#8a5a2b'); base.addColorStop(1, '#774a22'); g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {
      const y0 = rnd() * h, amp = 1 + rnd() * 4, len = 60 + rnd() * 200, ph = rnd() * 6.3, dark = rnd() < 0.6;
      g.strokeStyle = dark ? `rgba(58,34,14,${0.12 + rnd() * 0.22})` : `rgba(214,168,108,${0.08 + rnd() * 0.14})`; g.lineWidth = 0.6 + rnd() * 1.6;
      g.beginPath(); for (let x = -10; x <= w + 10; x += 12) { const y = y0 + Math.sin(x / len + ph) * amp + Math.sin(x / 37 + ph * 2) * 0.6; x < 0 ? g.moveTo(x, y) : g.lineTo(x, y); } g.stroke();
    }
    for (const [kx, ky, kr] of [[150, 42, 13], [820, 100, 10], [505, 22, 7]]) { for (let r = kr; r > 1; r -= 2.2) { g.strokeStyle = `rgba(52,29,11,${0.5 - r / kr * 0.35})`; g.lineWidth = 1.4; g.beginPath(); g.ellipse(kx, ky, r * 1.9, r, 0.1, 0, 6.3); g.stroke(); } g.fillStyle = 'rgba(40,22,9,.75)'; g.beginPath(); g.ellipse(kx, ky, 4, 2.4, 0.1, 0, 6.3); g.fill(); }
    g.strokeStyle = 'rgba(40,23,10,.85)'; g.lineWidth = 9; g.strokeRect(4.5, 4.5, w - 9, h - 9); g.strokeStyle = 'rgba(222,178,120,.35)'; g.lineWidth = 2; g.strokeRect(11, 11, w - 22, h - 22);
    for (const x of [26, w - 26]) { g.fillStyle = '#2a2622'; g.beginPath(); g.arc(x, h / 2, 6, 0, 6.3); g.fill(); g.fillStyle = 'rgba(255,255,255,.25)'; g.beginPath(); g.arc(x - 1.5, h / 2 - 1.5, 2, 0, 6.3); g.fill(); } // screw heads
    // letters: cream paint in a routed groove, so they stand out from a distance
    const label = text.split('').join(' '); g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 92px Georgia, "Times New Roman", serif'; g.letterSpacing = '6px';
    g.fillStyle = 'rgba(30,16,6,.9)'; g.fillText(label, w / 2 + 3, h / 2 + 8, w - 110);
    g.lineJoin = 'round'; g.strokeStyle = 'rgba(38,21,8,.95)'; g.lineWidth = 7; g.strokeText(label, w / 2, h / 2 + 4, w - 110);
    g.fillStyle = '#f6ecd2'; g.fillText(label, w / 2, h / 2 + 4, w - 110);
  }) : kind === 'rabbit' ? canvasTex(512, 660, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.lineJoin = 'round';
    g.save(); g.translate(150, 300); g.rotate(-0.5); g.fillStyle = '#6d6f72'; g.fillRect(-9, -40, 18, 330); g.restore();           // sign post
    g.save(); g.translate(105, 250); g.rotate(-0.42); g.fillStyle = '#d8d8d6'; g.strokeStyle = '#3a3a3a'; g.lineWidth = 6; g.fillRect(-95, -34, 190, 68); g.strokeRect(-95, -34, 190, 68);
    g.fillStyle = '#222'; g.font = '700 50px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 0, 3); g.restore();
    g.fillStyle = '#f1f1ee'; g.strokeStyle = '#3a3a3a'; g.lineWidth = 7;
    for (const ex of [292, 352]) { g.beginPath(); g.ellipse(ex, 120, 24, 105, 0, 0, 6.3); g.fill(); g.stroke(); }                 // ears
    g.beginPath(); g.ellipse(322, 290, 92, 78, 0, 0, 6.3); g.fill(); g.stroke();                                                 // head
    g.beginPath(); g.ellipse(322, 480, 86, 125, 0, 0, 6.3); g.fill(); g.stroke();                                                // body
    g.fillStyle = '#8f9498'; g.beginPath(); g.roundRect(252, 410, 140, 190, 30); g.fill(); g.stroke();                             // dungarees
    g.fillStyle = '#f1f1ee'; g.beginPath(); g.ellipse(232, 430, 58, 22, -0.5, 0, 6.3); g.fill(); g.stroke();                      // arm holding the sign
    g.beginPath(); g.ellipse(290, 618, 44, 22, 0, 0, 6.3); g.fill(); g.stroke(); g.beginPath(); g.ellipse(368, 618, 44, 22, 0, 0, 6.3); g.fill(); g.stroke();
    g.fillStyle = '#222'; for (const ex of [292, 352]) { g.beginPath(); g.arc(ex, 280, 7, 0, 6.3); g.fill(); } g.beginPath(); g.arc(322, 306, 5, 0, 6.3); g.fill();
  }) : numberTex(text);
  for (const s of W.signs) {
    if (s.type !== 'board') continue;
    const mat = new THREE.MeshStandardMaterial({ map: texFor('bd' + s.kind, s.text, t => boardTex(s.kind, t)), roughness: 0.75, side: THREE.DoubleSide, alphaTest: s.kind === 'rabbit' ? 0.5 : 0 });
    let m;
    if (s.kind === 'wood') { // a real plank with thickness, a little larger than the surveyed size so it reads from the road
      const edge = new THREE.MeshStandardMaterial({ color: 0x6b4420, roughness: 0.85 }); mat.roughness = 0.8;
      m = new THREE.Mesh(new THREE.BoxGeometry(s.w * 1.25, s.h * 1.5, 0.05), [edge, edge, edge, edge, mat, edge]); m.receiveShadow = true;
    } else m = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.h), mat);
    m.position.set(s.x + (s.kind === 'wood' ? s.nx * 0.02 : 0), s.y, s.z + (s.kind === 'wood' ? s.nz * 0.02 : 0)); m.rotation.order = 'YXZ'; m.rotation.y = Math.atan2(s.nx, s.nz); m.rotation.z = s.tilt || 0; m.castShadow = true; scene.add(m);
  }
  const boxes = W.signs.filter(s => s.type === 'mailbox');
  for (const s of W.signs) {
    if (s.type === 'street') {
      const grp = new THREE.Group(); grp.position.set(s.x, 0, s.z);
      const post = new THREE.Mesh(postGeo, metal); post.scale.y = 2.75; grp.add(post);
      s.blades.forEach((b, i) => {
        const face = new THREE.MeshStandardMaterial({ map: texFor('st', b.text, streetTex), roughness: 0.55 });
        const blade = new THREE.Mesh(bladeGeo, [metal, metal, metal, metal, face, face]);
        blade.position.set(b.dx * 0.53, 2.6 - i * 0.23, b.dz * 0.53); blade.rotation.y = -Math.atan2(b.dz, b.dx); grp.add(blade);
      });
      grp.traverse(o => { if (o.isMesh) o.castShadow = true; }); scene.add(grp);
    } else if (s.type === 'speed') {
      const grp = new THREE.Group(); grp.position.set(s.x, 0, s.z); grp.rotation.y = Math.atan2(s.nx, s.nz);
      const post = new THREE.Mesh(postGeo, metal); post.scale.y = 2.3; grp.add(post);
      const face = new THREE.MeshStandardMaterial({ map: texFor('sp', s.text, speedTex), roughness: 0.55 });
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.8, 0.02), [metal, metal, metal, metal, face, metal]); plate.position.set(0, 1.95, 0.045); grp.add(plate);
      grp.traverse(o => { if (o.isMesh) o.castShadow = true; }); scene.add(grp);
    }
  }
  if (boxes.length) {
    const post = new THREE.BoxGeometry(0.07, 1.0, 0.07); post.translate(0, 0.5, 0);
    const box = new THREE.BoxGeometry(0.3, 0.24, 0.42); box.translate(0, 1.12, 0);
    const posts = new THREE.InstancedMesh(post, new THREE.MeshStandardMaterial({ color: 0x4a4038, roughness: 0.9 }), boxes.length);
    const bodies = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.4 }), boxes.length);
    const plateGeo = new THREE.PlaneGeometry(0.17, 0.125), M = new THREE.Matrix4(), C = new THREE.Color();
    const palette = [0x1f3b2a, 0x2a2d31, 0x8a1f1c, 0xd8d8d2, 0x1f2f55];
    boxes.forEach((s, i) => {
      const rot = Math.atan2(s.nx, s.nz); M.makeRotationY(rot).setPosition(s.x, 0, s.z);
      posts.setMatrixAt(i, M); bodies.setMatrixAt(i, M); bodies.setColorAt(i, C.setHex(palette[i % palette.length]));
      const plate = new THREE.Mesh(plateGeo, new THREE.MeshStandardMaterial({ map: texFor('nr', s.text, numberTex), roughness: 0.6 }));
      plate.position.set(s.x + s.nx * 0.213, 1.12, s.z + s.nz * 0.213); plate.rotation.y = rot; scene.add(plate);
    });
    for (const im of [posts, bodies]) { im.castShadow = true; im.computeBoundingSphere(); scene.add(im); }
  }
}
