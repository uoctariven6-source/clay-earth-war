// EARTH DOMINION — 0단계(전체 지구) / 1차 확대: 클레이 3D 지구본 (Three.js r169 로컬 번들)
// 1차 확대까지는 기존 지구본을 유지하고, 2차·3차는 각각 전용 재구성 월드(regionworld / miniworld)로 전환한다.
import * as THREE from 'three';
import { mulberry32 } from './noise.js';
import { OrbitControls } from './vendor/OrbitControls.js';
import {
  PLAYER_COLORS, makeClayNormalTexture, createStickman, poseStickman,
  createTreeGeometries, createAirplane
} from './figures.js';
import { addSway, easeInOutCubic, easeInCubic, easeOutCubic, makeMarkerTexture } from './worldkit.js';
import { createEarthSampler } from './terrainfield.js';

export const DISPLACEMENT_SCALE = 0.09;
export const HERO_H = 0.005;
const HOME_LAT = 24, HOME_LON = 104;

export function latLngToVec3(latDeg, lngDeg, r = 1) {
  const lat = THREE.MathUtils.degToRad(latDeg);
  const lon = THREE.MathUtils.degToRad(lngDeg);
  return new THREE.Vector3(
    r * Math.cos(lat) * Math.cos(lon),
    r * Math.sin(lat),
    -r * Math.cos(lat) * Math.sin(lon)
  );
}
export function vec3ToLatLng(v) {
  const r = v.length();
  const lat = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(v.y / r, -1, 1)));
  let lng = THREE.MathUtils.radToDeg(Math.atan2(-v.z, v.x));
  if (lng < -180) lng += 360;
  if (lng > 180) lng -= 360;
  return { lat, lng };
}
function pickQuality(pref) {
  if (pref === 'high' || pref === 'mid' || pref === 'low') return pref;
  // v2.1.0 — 모바일도 데스크톱과 같은 최고 화질로 렌더링 (저화질 자동 강하는 제거)
  return 'high';
}
const SEGMENTS = { high: [768, 384], mid: [576, 288], low: [384, 192] };
const TREE_COUNT = { high: 380, mid: 260, low: 160 };

function makeStarField(scene) {
  const COUNT = 4200;
  const pos = new Float32Array(COUNT * 3), col = new Float32Array(COUNT * 3), size = new Float32Array(COUNT), phase = new Float32Array(COUNT);
  const rnd = mulberry32(20261230);
  const palette = [[1, 1, 1], [0.86, 0.92, 1], [0.72, 0.84, 1], [1, 0.94, 0.82], [0.62, 0.78, 1], [1, 1, 1], [0.95, 0.97, 1]];
  for (let i = 0; i < COUNT; i++) {
    const u = rnd() * 2 - 1, t = rnd() * Math.PI * 2, s = Math.sqrt(1 - u * u), R = 60 + rnd() * 80;
    pos[i * 3] = R * s * Math.cos(t); pos[i * 3 + 1] = R * u; pos[i * 3 + 2] = R * s * Math.sin(t);
    const c = palette[Math.floor(rnd() * palette.length)], b = 0.72 + rnd() * 0.38;
    col[i * 3] = c[0] * b; col[i * 3 + 1] = c[1] * b; col[i * 3 + 2] = c[2] * b;
    const big = rnd();
    size[i] = big > 0.972 ? 6.5 + rnd() * 5.5 : (big > 0.86 ? 3.0 + rnd() * 1.8 : 1.5 + rnd() * 1.4);
    phase[i] = rnd();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) }, uTime: { value: 0 } },
    vertexShader: /* glsl */`
      attribute vec3 aColor; attribute float aSize; attribute float aPhase;
      uniform float uPixelRatio; uniform float uTime;
      varying vec3 vColor; varying float vTw;
      void main() {
        vColor = aColor; vTw = 0.82 + 0.18 * sin(uTime * 1.15 + aPhase * 6.2831);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv; gl_PointSize = aSize * uPixelRatio;
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vColor; varying float vTw;
      void main() {
        vec2 p = gl_PointCoord - 0.5; float r = length(p); float f = smoothstep(0.5, 0.0, r);
        float a = pow(f, 1.7) * vTw; float core = smoothstep(0.22, 0.0, r);
        gl_FragColor = vec4(vColor * (a + core * 0.9 * vTw), a);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  scene.add(points);
  return mat;
}

function makeAtmosphere() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uIn: { value: new THREE.Color(0x6fb4ff) }, uOut: { value: new THREE.Color(0x2f6fe0) }, uSunDir: { value: new THREE.Vector3(0, 0, 1) }, uOpacity: { value: 1 } },
    vertexShader: /* glsl */`
      varying vec3 vWorld;
      void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vWorld = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */`
      uniform vec3 uIn; uniform vec3 uOut; uniform vec3 uSunDir; uniform float uOpacity;
      varying vec3 vWorld;
      void main() {
        vec3 ro = cameraPosition; vec3 rd = normalize(vWorld - ro);
        float t = dot(-ro, rd); vec3 cp = ro + rd * t; float b = length(cp);
        float g = clamp((1.17 - b) / (1.17 - 1.0), 0.0, 1.0);
        float glow = pow(g, 3.2) * uOpacity;
        float lit = 0.72 + 0.28 * clamp(dot(normalize(cp), uSunDir) * 0.5 + 0.5, 0.0, 1.0);
        vec3 col = mix(uOut, uIn, pow(g, 3.0));
        gl_FragColor = vec4(col * glow * lit * 1.35, glow);
      }`,
    side: THREE.BackSide, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1.17, 96, 48), mat);
  mesh.renderOrder = 2;
  return mesh;
}

// ---------------------------------------------------------------------------
// 지구본 미니어처 인간 (실제 접속한 플레이어만 — 가짜 타인·비행기 없음)
// ---------------------------------------------------------------------------
class StickmanEntity {
  constructor(spec, { clayNormal, meshRadius, scene, colorHex, group }) {
    this.spec = spec;
    this.id = spec.id;
    this.color = PLAYER_COLORS[0];
    this.hex = colorHex || '#dc1f1a';
    this.name = spec.name || '인간';
    this.city = spec.city || '';
    this.isPlayer = !!spec.isPlayer;
    this.meshRadius = meshRadius;
    this.mesh = createStickman({ colorHex: this.hex, clayNormal, unitHeight: HERO_H });
    this.lat = spec.lat; this.lng = spec.lng; this.seed = Math.random(); this.phase = Math.random() * 6.28;
    (group || scene).add(this.mesh.root);
    this.place();
  }
  place() {
    const dir = latLngToVec3(this.lat, this.lng, 1).normalize();
    this.dir = dir;
    const r = this.meshRadius(this.lat, this.lng) + 0.00012;
    this.mesh.root.position.copy(dir).multiplyScalar(r);
    const up = dir;
    const east = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), up).normalize();
    const right = new THREE.Vector3().crossVectors(up, east).normalize();
    const m = new THREE.Matrix4().makeBasis(right, up, east);
    this.mesh.root.quaternion.setFromRotationMatrix(m);
  }
  update(dt, time) {
    this.phase += dt * 1.3;
    poseStickman(this.mesh, { walk: 0, phase: this.phase, t: time, seed: this.seed });
  }
}
const AIR_KINDS = new Set(['fighter', 'transport_plane', 'helicopter', 'scout_drone']);

// ---------------------------------------------------------------------------
// 메인: 지구본 월드 생성
// ---------------------------------------------------------------------------
export async function createGlobeWorld(renderer, { quality, onProgress } = {}) {
  const q = pickQuality(quality);
  const canvas = renderer.domElement;
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x02030a);
  const camera = new THREE.PerspectiveCamera(38, 1, 0.03, 320);

  // --- 텍스처 로드 ---
  const files = [['color', '/assets/clay_color.webp'], ['height', '/assets/clay_height.png'], ['normal', '/assets/clay_normal.webp']];
  const imgs = {}; const loaded = {};
  let done = 0;
  await Promise.all(files.map(async ([key, url]) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error('texture load failed: ' + url + ' ' + res.status);
    const total = Number(res.headers.get('content-length')) || 0;
    const reader = res.body.getReader(); const chunks = []; let got = 0;
    for (;;) {
      const { done: d, value } = await reader.read();
      if (d) break;
      chunks.push(value); got += value.byteLength;
      if (onProgress) onProgress(Math.min(0.9, ((done + got) / 6000000) * 0.5 + 0.05 * Object.keys(loaded).length));
    }
    done += total || got;
    const blob = new Blob(chunks);
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image(); img.decoding = 'async'; img.src = objectUrl;
    await img.decode();
    imgs[key] = img;
    const tex = new THREE.Texture(img);
    tex.needsUpdate = true;
    tex.wrapS = THREE.RepeatWrapping; tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = Math.max(4, maxAniso);
    tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    if (key === 'color') tex.colorSpace = THREE.SRGBColorSpace;
    loaded[key] = tex;
    if (onProgress) onProgress(0.25 + 0.55 * (Object.keys(loaded).length / files.length));
  }));

  // 지형 샘플러 (2차·3차 재구성 월드와 공유)
  const sampler = createEarthSampler(imgs, { fine: q !== 'low' });
  const _so = { r: 0, g: 0, b: 0, sea: 0, elev: 0 };
  sampler.field = (lat, lng) => { sampler.sampleInto(lat, lng, _so); return 0.50 + _so.elev * 0.40; };
  sampler.isGreen = (lat, lng) => { sampler.sampleInto(lat, lng, _so); return _so.g > _so.r * 1.04 && _so.g > _so.b * 1.35 && _so.g > 70 && _so.sea < 0.5; };

  const timeUniform = { value: 0 };
  const closeUniform = { value: 0 };
  const [segX, segY] = SEGMENTS[q];
  const field = (lat, lng) => sampler.field(lat, lng);
  const meshRadius = (lat, lng) => {
    const lo = ((lng + 180) % 360 + 360) % 360;
    const u = (lo / 360) * segX;
    const v = ((90 - Math.max(-89.9, Math.min(89.9, lat))) / 180) * segY;
    const i0 = Math.min(segX - 1, Math.max(0, Math.floor(u)));
    const j0 = Math.min(segY - 1, Math.max(0, Math.floor(v)));
    const fu = u - i0, fv = v - j0;
    const h = (i, j) => field(90 - (j / segY) * 180, -180 + (i / segX) * 360);
    const h00 = h(i0, j0), h10 = h(i0 + 1, j0), h01 = h(i0, j0 + 1), h11 = h(i0 + 1, j0 + 1);
    const hh = (h00 * (1 - fu) + h10 * fu) * (1 - fv) + (h01 * (1 - fu) + h11 * fu) * fv;
    return 1 + hh * DISPLACEMENT_SCALE;
  };

  // --- 소유권 오버레이 캔버스 (영토 소유자 색상 표시) ---
  const OW = q === 'low' ? 2048 : 4096, OH = OW / 2;
  const owCanvas = document.createElement('canvas'); owCanvas.width = OW; owCanvas.height = OH;
  const owCtx = owCanvas.getContext('2d');
  owCtx.clearRect(0, 0, OW, OH);
  const ownerTex = new THREE.CanvasTexture(owCanvas);
  ownerTex.colorSpace = THREE.SRGBColorSpace;
  ownerTex.wrapS = THREE.RepeatWrapping; ownerTex.wrapT = THREE.ClampToEdgeWrapping;
  ownerTex.anisotropy = Math.max(4, maxAniso);
  ownerTex.minFilter = THREE.LinearMipmapLinearFilter; ownerTex.magFilter = THREE.LinearFilter;
  ownerTex.generateMipmaps = true;
  ownerTex.needsUpdate = true;

  const sphereGeo = new THREE.SphereGeometry(1, segX, segY);
  const globeMat = new THREE.MeshStandardMaterial({
    map: loaded.color, normalMap: loaded.normal, normalScale: new THREE.Vector2(1.22, 1.22),
    displacementMap: loaded.height, displacementScale: DISPLACEMENT_SCALE, displacementBias: 0,
    roughness: 0.93, metalness: 0, envMapIntensity: 0
  });
  globeMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeUniform;
    shader.uniforms.uClose = closeUniform;
    shader.uniforms.uHeightTex = { value: loaded.height };
    shader.uniforms.uOwnerTex = { value: ownerTex };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uClose;\nuniform sampler2D uHeightTex;\nuniform sampler2D uOwnerTex;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          vec4 ow = texture2D(uOwnerTex, vMapUv);
          diffuseColor.rgb = mix(diffuseColor.rgb, ow.rgb * 1.15, clamp(ow.a * 1.3, 0.0, 0.82));
          vec2 guv = vMapUv * vec2(1500.0, 750.0);
          float gg = sin(guv.x * 1.1 + guv.y * 0.7) * sin(guv.y * 1.9 - guv.x * 0.4) + 0.5 * sin(guv.x * 3.3 + 0.8);
          diffuseColor.rgb *= 1.0 + gg * 0.16 * uClose;
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float seaMaskW = 1.0 - smoothstep(0.30, 0.40, texture2D(uHeightTex, vMapUv).x * 1.05);
        roughnessFactor = mix(roughnessFactor, 0.44, seaMaskW);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec2 wuv = vMapUv * vec2(520.0, 280.0);
          float tt = uTime;
          float w1 = sin(wuv.x * 1.0 + wuv.y * 2.3 + tt * 1.6);
          float w2 = sin(wuv.x * -2.1 + wuv.y * 3.7 + tt * 2.3);
          float w3 = sin(wuv.x * 4.7 + wuv.y * -3.3 + tt * 3.2);
          float w4 = sin(wuv.x * 9.3 + wuv.y * 5.1 - tt * 4.0);
          vec3 nudge = vec3((w1 + 0.55 * w3 + 0.35 * w4) * 0.085, (w2 + 0.55 * w3 + 0.3 * w4) * 0.085, 0.0) * seaMaskW;
          normal = normalize(normal + nudge);
        }
        {
          vec2 duv = vMapUv * vec2(2300.0, 1150.0);
          float d1 = sin(duv.x + sin(duv.y * 1.7) * 0.8);
          float d2 = sin(duv.y * 2.3 + duv.x * 0.9);
          float d3 = sin((duv.x + duv.y) * 3.7);
          float d4 = sin((duv.x - duv.y) * 6.1);
          vec3 dn = vec3(d1 * 0.6 + d3 * 0.3 + d4 * 0.16, d2 * 0.6 + d3 * 0.28 - d4 * 0.16, 0.0) * 1.9 * uClose;
          normal = normalize(normal + dn);
        }`);
  };
  globeMat.customProgramCacheKey = () => 'clay-globe-waves-v3';
  const globe = new THREE.Mesh(sphereGeo, globeMat);
  globe.name = 'clay-globe';
  scene.add(globe);

  const atmo = makeAtmosphere();
  scene.add(atmo);
  const starMat = makeStarField(scene);

  // --- 조명 ---
  const keyLight = new THREE.DirectionalLight(0xfff1dc, 3.35);
  const fillLight = new THREE.DirectionalLight(0x9cc4ff, 0.62);
  const rimLight = new THREE.DirectionalLight(0xa9ccff, 0.5);
  const ambient = new THREE.AmbientLight(0xc6d8ff, 0.17);
  const hemi = new THREE.HemisphereLight(0xdcebff, 0x16233c, 0.34);
  scene.add(keyLight, fillLight, rimLight, ambient, hemi);
  const keyOff = new THREE.Vector3(-0.78, 0.62, 0.52).normalize().multiplyScalar(9);
  const fillOff = new THREE.Vector3(0.85, -0.35, 0.45).normalize().multiplyScalar(9);
  const rimOff = new THREE.Vector3(0.35, 0.55, -0.9).normalize().multiplyScalar(9);

  // --- 실존 플레이어 미니어처 (초기에는 0명 — 입장 시 내 인간 1명만 등장) ---
  const clayNormal = makeClayNormalTexture(256);
  const menGroup = new THREE.Group(); scene.add(menGroup);
  const men = [];
  let playerSig = '';
  function setPlayers(state) {
    const players = (state && state.players) || [];
    const terrs = (state && state.territories) || [];
    const list = [];
    for (const p of players) {
      const owned = terrs.filter((t) => t.owner && t.owner.pid === p.pid);
      if (!owned.length) continue;
      const spot = owned.find((t) => t.buildings && t.buildings.length > 0) || owned[0];
      list.push({ pid: p.pid, hex: p.colorHex || '#dc1f1a', name: p.nickname, lat: spot.lat, lng: spot.lng, city: spot.name, isPlayer: !!(state.me && state.me.pid === p.pid) });
    }
    const sig = list.map((x) => [x.pid, x.hex, x.name, x.lat, x.lng, x.city].join(':')).join('|');
    if (sig === playerSig) return;
    playerSig = sig;
    for (const m of men) { menGroup.remove(m.mesh.root); m.mesh.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); }
    men.length = 0;
    for (const p of list) men.push(new StickmanEntity({ id: p.pid, lat: p.lat, lng: p.lng, city: p.city, name: p.name, isPlayer: p.isPlayer }, { clayNormal, meshRadius, scene, colorHex: p.hex, group: menGroup }));
  }

  // 나무 (수 대폭 축소 — 숲 구간에만 듬성듬성)
  const trees = (() => {
    const count = TREE_COUNT[q];
    const geos = createTreeGeometries();
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#7a4a2b', roughness: 0.92, normalMap: clayNormal, normalScale: new THREE.Vector2(0.45, 0.45) });
    const foliageMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, normalMap: clayNormal, normalScale: new THREE.Vector2(0.55, 0.55) });
    addSway(trunkMat, timeUniform, 0.03, 1.15, 'gt');
    addSway(foliageMat, timeUniform, 0.05, 1.55, 'gf');
    const trunk = new THREE.InstancedMesh(geos.trunk, trunkMat, count);
    const foliage = new THREE.InstancedMesh(geos.foliage, foliageMat, count);
    const rnd = mulberry32(44117);
    const dummy = new THREE.Object3D(); const up = new THREE.Vector3(0, 1, 0); const col = new THREE.Color();
    const cleared = (lat, lng) => men.some((m) => Math.hypot((lat - m.lat) * Math.cos(m.lat * Math.PI / 180), lng - m.lng) < 3.2);
    const clusters = [];
    // 동아시아 클러스터 몇 개 + 전 세계 초록 육지
    for (let i = 0; i < 4; i++) clusters.push({ lat: 31 + rnd() * 12, lng: 114 + rnd() * 24, rad: 1.4 + rnd() * 1.4 });
    let guard = 0;
    const wantClusters = Math.ceil(count / 7);
    while (clusters.length < wantClusters && guard++ < 6000) {
      const lat = Math.asin(rnd() * 2 - 1) * 180 / Math.PI;
      const lng = rnd() * 360 - 180;
      if (Math.abs(lat) > 68) continue;
      if (!sampler.isGreen(lat, lng)) continue;
      if (sampler.field(lat, lng) > 0.60) continue;
      clusters.push({ lat, lng, rad: 1.5 + rnd() * 2.2 });
    }
    let i = 0;
    for (const c of clusters) {
      if (i >= count) break;
      let made = 0, tries = 0;
      const n = 6 + Math.floor(rnd() * 4);
      while (made < n && i < count && tries++ < n * 8) {
        const ang = rnd() * Math.PI * 2, rad = Math.sqrt(rnd()) * c.rad;
        const lat = c.lat + Math.sin(ang) * rad;
        const lng = c.lng + Math.cos(ang) * rad / Math.max(0.25, Math.cos(c.lat * Math.PI / 180));
        if (lat > 82 || lat < -70) continue;
        if (!sampler.isGreen(lat, lng)) continue;
        if (cleared(lat, lng)) continue;
        const alt = sampler.field(lat, lng);
        if (alt > 0.62) continue;
        const dir = latLngToVec3(lat, lng, 1).normalize();
        const r = 1 + alt * DISPLACEMENT_SCALE - 0.0004;
        const h = (2.3 + rnd() * 1.9) * HERO_H;
        dummy.position.copy(dir).multiplyScalar(r);
        dummy.quaternion.setFromUnitVectors(up, dir);
        dummy.rotateY(rnd() * Math.PI * 2);
        const w = 0.85 + rnd() * 0.35;
        dummy.scale.set(h * w, h, h * w);
        dummy.updateMatrix();
        trunk.setMatrixAt(i, dummy.matrix);
        foliage.setMatrixAt(i, dummy.matrix);
        col.setHSL(0.27 + rnd() * 0.07, 0.42 + rnd() * 0.10, 0.36 + rnd() * 0.10, THREE.SRGBColorSpace);
        foliage.setColorAt(i, col);
        i++; made++;
      }
    }
    trunk.count = i; foliage.count = i;
    trunk.instanceMatrix.needsUpdate = true; foliage.instanceMatrix.needsUpdate = true;
    if (foliage.instanceColor) foliage.instanceColor.needsUpdate = true;
    trunk.frustumCulled = false; foliage.frustumCulled = false;
    trunk.visible = false; foliage.visible = false;
    scene.add(trunk, foliage);
    return { trunk, foliage, count: i };
  })();

  // 비행기: 실제로 공항에서 항공기를 제작한 플레이어가 있을 때만 그 영토 위를 난다 (기본 0대)
  let planes = [];
  let planeSig = '';
  function setPlanes(state) {
    const list = [];
    for (const t of (state && state.territories) || []) {
      for (const u of t.units || []) if (AIR_KINDS.has(u.kind)) list.push({ key: u.id + ':' + t.code, lat: t.lat, lng: t.lng, hex: u.colorHex || '#cf4a2b' });
    }
    list.sort((a, b) => (a.key < b.key ? -1 : 1));
    const capped = list.slice(0, 4);
    const sig = capped.map((x) => x.key + ':' + x.hex).join('|');
    if (sig === planeSig) return;
    planeSig = sig;
    for (const p of planes) scene.remove(p.group);
    planes = [];
    const rnd = mulberry32(777);
    capped.forEach((it, i) => {
      const center = latLngToVec3(it.lat, it.lng, 1).normalize();
      const other = latLngToVec3(Math.max(-80, Math.min(80, it.lat + 18)), it.lng + 35, 1).normalize();
      const accentHex = '#' + new THREE.Color(it.hex).multiplyScalar(0.55).getHexString();
      const { group, prop } = createAirplane({ bodyHex: '#eee7d6', wingHex: it.hex, accentHex, clayNormal });
      group.scale.setScalar(0.0324 / 1.12);
      scene.add(group);
      const n = new THREE.Vector3().crossVectors(center, other).normalize();
      const e1 = center.clone().addScaledVector(n, -center.dot(n)).normalize();
      const e2 = new THREE.Vector3().crossVectors(n, e1).normalize();
      planes.push({ group, prop, n, e1, e2, theta: rnd() * 6.28, phaseOff: rnd() * 6.28, alt: 1.098 + i * 0.006, speed: 0.016 });
    });
  }
  function updateAirplanes(dt, time) {
    const pos = new THREE.Vector3(), fwd = new THREE.Vector3(), up = new THREE.Vector3(), right = new THREE.Vector3();
    const m = new THREE.Matrix4();
    for (const p of planes) {
      p.theta += dt * p.speed;
      const c = Math.cos(p.theta), s = Math.sin(p.theta);
      pos.copy(p.e1).multiplyScalar(c).addScaledVector(p.e2, s).normalize();
      const dir = pos.clone();
      fwd.copy(p.e1).multiplyScalar(-s).addScaledVector(p.e2, c).normalize();
      up.copy(dir);
      right.crossVectors(up, fwd).normalize();
      m.makeBasis(right, up, fwd);
      p.group.quaternion.setFromRotationMatrix(m);
      p.group.rotateZ(0.16 + Math.sin(time * 0.6 + p.phaseOff) * 0.05);
      p.group.position.copy(dir).multiplyScalar(p.alt + Math.sin(time * 0.5 + p.phaseOff) * 0.0015);
      p.prop.rotation.z += dt * 42;
    }
  }

  // --- 선택 표식/작은 링 ---
  const marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeMarkerTexture(), transparent: true, depthTest: true, depthWrite: false, toneMapped: false }));
  marker.scale.setScalar(0.095); marker.visible = false; scene.add(marker);
  const selRing = new THREE.Mesh(
    new THREE.RingGeometry(0.0022, 0.0028, 36),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false, toneMapped: false })
  );
  selRing.visible = false; selRing.renderOrder = 3; scene.add(selRing);

  // --- 영토 깃발 (소유 영토 중심 표시) ---
  const flagGroup = new THREE.Group(); scene.add(flagGroup);
  // --- v2.4.0 자원 찾기 표식(선택한 자원이 있는 구역 중심에 색상 핀) ---
  const resGroup = new THREE.Group(); scene.add(resGroup);
  const resPinTex = (() => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    const g = c.getContext('2d');
    g.beginPath(); g.arc(32, 32, 26, 0, Math.PI * 2); g.fillStyle = '#ffffff'; g.fill();
    g.lineWidth = 7; g.strokeStyle = 'rgba(4,8,16,0.85)'; g.stroke();
    g.beginPath(); g.arc(32, 32, 9, 0, Math.PI * 2); g.fillStyle = 'rgba(4,8,16,0.55)'; g.fill();
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  let resPinMats = [];
  function setResourceMarkers(points, hex) {
    for (let i = resGroup.children.length - 1; i >= 0; i--) {
      const ch = resGroup.children[i];
      resGroup.remove(ch);
    }
    for (const m of resPinMats) { try { m.dispose(); } catch (_) {} }
    resPinMats = [];
    if (!points || !points.length || !hex) return 0;
    // 어두운 원석 색도 잘 보이도록 핀은 살짝 밝게
    const pc = new THREE.Color(hex);
    const hsl = {}; pc.getHSL(hsl);
    pc.setHSL(hsl.h, Math.min(1, hsl.s * 1.1 + 0.12), Math.min(0.82, hsl.l + 0.28));
    for (const p of points) {
      const mat = new THREE.SpriteMaterial({ map: resPinTex, color: pc, transparent: true, depthTest: true, depthWrite: false, toneMapped: false, opacity: 0.96 });
      resPinMats.push(mat);
      const sp = new THREE.Sprite(mat);
      sp.position.copy(latLngToVec3(p.lat, p.lng, meshRadius(p.lat, p.lng) + 0.007));
      sp.scale.setScalar(p.hot ? 0.052 : 0.04);
      sp.renderOrder = 4;
      sp.userData.baseScale = sp.scale.x;
      resGroup.add(sp);
    }
    return resGroup.children.length;
  }

  // --- 컨트롤 ---
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = 0.07; controls.rotateSpeed = 0.55; controls.zoomSpeed = 0.75;
  controls.enablePan = false; controls.minDistance = 1.55; controls.maxDistance = 12;
  controls.autoRotate = true; controls.autoRotateSpeed = 0.34;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE };

  function fitDistance() {
    const vHalf = THREE.MathUtils.degToRad(camera.fov / 2);
    const hHalf = Math.atan(Math.tan(vHalf) * camera.aspect);
    const fit = camera.aspect < 0.8 ? 0.9 : 0.86;
    const ang = Math.min(vHalf, hHalf) * fit;
    return (1 / Math.sin(ang)) * 1.02;
  }
  function step1Distance() { return Math.max(fitDistance() * 0.60, 1.95); }
  function currentLatLng() { return vec3ToLatLng(camera.position.clone().normalize()); }

  let tween = null;
  function setView(latDeg, lonDeg, distance, { animate = true, duration = 700, easing = easeInOutCubic, onDone } = {}) {
    const d = distance ?? fitDistance();
    const to = latLngToVec3(latDeg, lonDeg, d);
    if (!animate) {
      camera.position.copy(to);
      controls.target.set(0, 0, 0);
      controls.update();
      tween = null;
      if (onDone) onDone();
      return;
    }
    controls.enabled = false;
    tween = { fromPos: camera.position.clone(), toPos: to, start: performance.now(), duration, easing, onDone };
  }
  function cancelTween() { if (tween) { tween = null; controls.enabled = true; } }

  // 초기 카메라
  let zone = 0;
  let lastZone = 0;
  let onZoneCb = null;
  function resize() {
    const w = canvas.clientWidth || window.innerWidth, h = canvas.clientHeight || window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    controls.maxDistance = fitDistance() * 1.4;
  }

  resize();
  camera.position.copy(latLngToVec3(HOME_LAT, HOME_LON, fitDistance()));
  controls.target.set(0, 0, 0);
  controls.update();

  // --- 레이캐스트 ---
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  function raycastGlobe(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const o = raycaster.ray.origin, d = raycaster.ray.direction;
    const b = o.dot(d), c = o.dot(o) - 1.12 * 1.12;
    const disc = b * b - c;
    if (disc < 0) return null;
    let t0 = -b - Math.sqrt(disc); const t1 = -b;
    if (t1 <= 0) return null;
    if (t0 < 0) t0 = 0;
    const p = new THREE.Vector3();
    const fAt = (t) => { p.copy(o).addScaledVector(d, t); const ll = vec3ToLatLng(p); return p.length() - meshRadius(ll.lat, ll.lng); };
    if (fAt(t0) <= 0) { const ll = vec3ToLatLng(p); return latLngToVec3(ll.lat, ll.lng, meshRadius(ll.lat, ll.lng)); }
    if (fAt(t1) > 0) return null;
    let lo = t0, hi = t1;
    for (let i = 0; i < 32; i++) { const mid = (lo + hi) * 0.5; if (fAt(mid) > 0) lo = mid; else hi = mid; }
    p.copy(o).addScaledVector(d, (lo + hi) * 0.5);
    return p.clone();
  }
  const _v = new THREE.Vector3(), _v2 = new THREE.Vector3();
  function projectToScreen(world) {
    _v.copy(world).project(camera);
    const rect = canvas.getBoundingClientRect();
    return { x: rect.left + (_v.x * 0.5 + 0.5) * rect.width, y: rect.top + (-_v.y * 0.5 + 0.5) * rect.height, z: _v.z };
  }
  function pickMan(clientX, clientY) {
    let best = null, bestD = Infinity;
    for (const man of men) {
      const camDir = _v2.copy(camera.position).normalize();
      if (man.dir.dot(camDir) < -0.02) continue;
      const feet = man.mesh.root.position.clone();
      const head = feet.clone().addScaledVector(man.dir, HERO_H * 1.02);
      const pf = projectToScreen(feet), ph = projectToScreen(head);
      if (pf.z > 1 || ph.z > 1) continue;
      const hPx = Math.hypot(ph.x - pf.x, ph.y - pf.y);
      if (hPx < 4) continue;
      const cx = (pf.x + ph.x) / 2, cy = (pf.y + ph.y) / 2;
      const rx = Math.max(12, hPx * 0.24 + 6), ry = Math.max(16, hPx * 0.58 + 6);
      const nd = Math.hypot((clientX - cx) / rx, (clientY - cy) / ry);
      if (nd <= 1 && nd < bestD) { best = man; bestD = nd; }
    }
    return best;
  }
  function pick(clientX, clientY) {
    const man = pickMan(clientX, clientY);
    if (man) return { type: 'man', man };
    const p = raycastGlobe(clientX, clientY);
    if (!p) return null;
    const ll = vec3ToLatLng(p);
    return { type: 'ground', lat: ll.lat, lng: ll.lng };
  }
  function setMarker(lat, lng) {
    if (lat == null) { marker.visible = false; return; }
    const r = meshRadius(lat, lng) + 0.005;
    marker.position.copy(latLngToVec3(lat, lng, r));
    marker.visible = true;
  }
  function selectMan(man) {
    selectedMan = man || null;
    if (selectedMan) { autoRotateOn = false; controls.autoRotate = false; selRing.visible = true; } else selRing.visible = false;
  }
  function clearSelection() { selectMan(null); setMarker(null); }
  let selectedMan = null;
  let autoRotateOn = true;

  // --- 소유권/국경 오버레이 그리기 (v2.2.0) ---
  // 빈 구역은 아주 은은한 구역 격자로만, 점령 구역은 플레이어 색으로 채우고
  // "같은 플레이어가 소유한 인접 구역 사이 내부 선은 합쳐" 영향력 외곽선만 선명한 국경선으로 그린다.
  // v2.5.0 — pick: 지도에서 구역 탭 이동(movePickMode) 목적지 구역을 금색으로 채우고 밝은 테두리로 강조
  function drawOwnership(zones, ownerAt, resFilter = null, pick = null) {
    owCtx.clearRect(0, 0, OW, OH);
    const filterRes = resFilter && resFilter.res ? resFilter.res : null;
    const rawHex = resFilter && resFilter.hex ? resFilter.hex : '#ffffff';
    // 어두운 자원 색(예: 석탄 #565d68)도 지구본에서 선명하게 보이도록 테두리·핀은 밝게 보정
    const brighten = (hex, amt) => {
      const c = new THREE.Color(hex);
      const hsl = {}; c.getHSL(hsl);
      c.setHSL(hsl.h, Math.min(1, hsl.s * 1.1 + 0.12), Math.min(0.88, hsl.l + amt));
      return '#' + c.getHexString();
    };
    const filterHex = brighten(rawHex, 0.30);
    const filterFill = brighten(rawHex, 0.12);
    const matches = (z) => !!filterRes && Array.isArray(z.resources) && z.resources.includes(filterRes);
    const P = (lng, lat) => [((lng + 180) / 360) * OW, ((90 - lat) / 180) * OH];
    const trace = (ring) => {
      owCtx.beginPath();
      for (let i = 0; i + 1 < ring.length; i += 2) {
        const [x, y] = P(ring[i], ring[i + 1]);
        if (i === 0) owCtx.moveTo(x, y); else owCtx.lineTo(x, y);
      }
      owCtx.closePath();
    };
    // 1) 전체 구역 은은한 격자(빈 구역/경계 안내) — 자원 필터 중에는 더 은은하게
    owCtx.lineWidth = Math.max(1, OW / 2400);
    owCtx.strokeStyle = filterRes ? 'rgba(255,255,255,0.03)' : 'rgba(255,255,255,0.09)';
    for (const z of zones) for (const ring of z.rings) { trace(ring); owCtx.stroke(); }
    // 2) 점령 구역 색상 채우기 (필터 중에는 살짝 흐리게)
    for (const z of zones) {
      if (!z.owner || !z.owner.colorHex) continue;
      owCtx.fillStyle = z.owner.colorHex;
      owCtx.globalAlpha = filterRes ? 0.26 : 0.58;
      owCtx.beginPath();
      for (const ring of z.rings) {
        for (let i = 0; i + 1 < ring.length; i += 2) {
          const [x, y] = P(ring[i], ring[i + 1]);
          if (i === 0) owCtx.moveTo(x, y); else owCtx.lineTo(x, y);
        }
        owCtx.closePath();
      }
      owCtx.fill('evenodd');
    }
    owCtx.globalAlpha = 1;
    // 3) 영향력 외곽선(국경): 한쪽은 이 플레이어 소유, 다른 쪽은 다른 소유자/빈 구역/바다인 변만 선명하게
    if (typeof ownerAt === 'function') {
      owCtx.lineCap = 'round';
      const delta = 0.16;
      for (const z of zones) {
        if (!z.owner || !z.owner.colorHex) continue;
        const pid = z.owner.pid;
        owCtx.strokeStyle = z.owner.colorHex;
        owCtx.lineWidth = Math.max(2.2, OW / 1100);
        owCtx.globalAlpha = filterRes ? 0.5 : 0.98;
        owCtx.beginPath();
        for (const ring of z.rings) {
          const n = ring.length;
          for (let i = 0; i + 3 < n; i += 2) {
            const lng1 = ring[i], lat1 = ring[i + 1], lng2 = ring[i + 2], lat2 = ring[i + 3];
            const dx = lng2 - lng1, dy = lat2 - lat1;
            const len = Math.hypot(dx, dy) || 1e-6;
            const nx = -dy / len, ny = dx / len;
            const cos = Math.max(0.2, Math.cos(((lat1 + lat2) / 2) * Math.PI / 180));
            const mlng = (lng1 + lng2) / 2, mlat = (lat1 + lat2) / 2;
            const o1 = ownerAt(mlat + ny * delta, mlng + nx * delta / cos);
            const o2 = ownerAt(mlat - ny * delta, mlng - nx * delta / cos);
            const a = !!(o1 && o1.pid === pid), b = !!(o2 && o2.pid === pid);
            if (a === b) continue; // 같은 소유자 내부 변(합침) 또는 무관
            const [x1, y1] = P(lng1, lat1), [x2, y2] = P(lng2, lat2);
            owCtx.moveTo(x1, y1); owCtx.lineTo(x2, y2);
          }
        }
        owCtx.stroke();
      }
      owCtx.globalAlpha = 1;
    }
    // 4) v2.4.0 자원 필터: 일치 구역을 자원 색으로 채우고 밝은 테두리로 강조
    if (filterRes) {
      const hit = zones.filter(matches);
      for (const z of hit) {
        owCtx.fillStyle = filterFill;
        owCtx.globalAlpha = 0.6;
        owCtx.beginPath();
        for (const ring of z.rings) {
          for (let i = 0; i + 1 < ring.length; i += 2) {
            const [x, y] = P(ring[i], ring[i + 1]);
            if (i === 0) owCtx.moveTo(x, y); else owCtx.lineTo(x, y);
          }
          owCtx.closePath();
        }
        owCtx.fill('evenodd');
      }
      owCtx.globalAlpha = 1;
      owCtx.lineJoin = 'round';
      // 어두운 테두리(대비) + 자원 색 밝은 테두리 이중 스트로크 — 지형과 무관하게 선명하게
      for (const pass of [{ w: Math.max(6, OW / 430), c: 'rgba(5,9,17,0.88)', a: 0.9 }, { w: Math.max(3, OW / 800), c: filterHex, a: 1 }]) {
        owCtx.lineWidth = pass.w;
        owCtx.strokeStyle = pass.c;
        owCtx.globalAlpha = pass.a;
        for (const z of hit) for (const ring of z.rings) { trace(ring); owCtx.stroke(); }
      }
      owCtx.globalAlpha = 1;
    }
    // 5) v2.5.0 목적지 구역 강조(이동 지도 고르기)
    if (pick && pick.code) {
      const pz = zones.find((z) => z.code === pick.code);
      if (pz) {
        const phex = pick.hex || '#ffd479';
        owCtx.fillStyle = phex;
        owCtx.globalAlpha = 0.32;
        owCtx.beginPath();
        for (const ring of pz.rings) {
          for (let i = 0; i + 1 < ring.length; i += 2) {
            const [x, y] = P(ring[i], ring[i + 1]);
            if (i === 0) owCtx.moveTo(x, y); else owCtx.lineTo(x, y);
          }
          owCtx.closePath();
        }
        owCtx.fill('evenodd');
        owCtx.globalAlpha = 1;
        owCtx.lineJoin = 'round';
        for (const pass of [{ w: Math.max(6, OW / 430), c: 'rgba(5,9,17,0.9)', a: 0.9 }, { w: Math.max(3, OW / 800), c: phex, a: 1 }]) {
          owCtx.lineWidth = pass.w;
          owCtx.strokeStyle = pass.c;
          owCtx.globalAlpha = pass.a;
          for (const ring of pz.rings) { trace(ring); owCtx.stroke(); }
        }
        owCtx.globalAlpha = 1;
      }
    }
    ownerTex.needsUpdate = true;
  }

  // v2.2.0 — 파견 부대 실시간 이동 표시 (지구 표면을 따라 걷는 미니어처 + 대권 경로 점선)
  const movingGroup = new THREE.Group(); scene.add(movingGroup);
  const movingMap = new Map(); // key -> { root, mesh, phase, seed, kind, hex, line? }
  let movingLines = new Map(); // movementId -> line
  function setMovingUnits(list) {
    const seen = new Set();
    for (const mu of list || []) {
      seen.add(mu.key);
      let m = movingMap.get(mu.key);
      if (!m) {
        const mesh = createStickman({ colorHex: mu.colorHex || '#dc1f1a', clayNormal, unitHeight: HERO_H * 3.2 });
        movingGroup.add(mesh.root);
        m = { root: mesh.root, mesh, phase: Math.random() * 6.28, seed: Math.random() };
        movingMap.set(mu.key, m);
      }
      const dir = latLngToVec3(mu.lat, mu.lng, 1).normalize();
      const r = meshRadius(mu.lat, mu.lng) + HERO_H * 1.4;
      m.root.position.copy(dir).multiplyScalar(r);
      const up = dir;
      const east = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), up).normalize();
      const right = new THREE.Vector3().crossVectors(up, east).normalize();
      m.root.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, east));
    }
    for (const [key, m] of [...movingMap]) {
      if (!seen.has(key)) { movingGroup.remove(m.root); m.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); movingMap.delete(key); }
    }
    // 대권 경로선(이동 단위)
    const liveIds = new Set();
    for (const mu of list || []) liveIds.add(mu.movementId);
    for (const [mid, ln] of [...movingLines]) if (!liveIds.has(mid)) { movingGroup.remove(ln); ln.geometry.dispose(); movingLines.delete(mid); }
    for (const mu of list || []) {
      if (movingLines.has(mu.movementId)) continue;
      const pts = [];
      const N = 28;
      const la1 = mu.fromLat * Math.PI / 180, lo1 = mu.fromLng * Math.PI / 180, la2 = mu.toLat * Math.PI / 180, lo2 = mu.toLng * Math.PI / 180;
      const v1 = new THREE.Vector3(Math.cos(la1) * Math.cos(lo1), Math.sin(la1), Math.cos(la1) * Math.sin(lo1));
      const v2 = new THREE.Vector3(Math.cos(la2) * Math.cos(lo2), Math.sin(la2), Math.cos(la2) * Math.sin(lo2));
      const omega = Math.acos(Math.max(-1, Math.min(1, v1.dot(v2)))) || 1e-4;
      for (let i = 0; i <= N; i++) {
        const t = i / N;
        const a = Math.sin((1 - t) * omega) / Math.sin(omega), b = Math.sin(t * omega) / Math.sin(omega);
        const p = v1.clone().multiplyScalar(a).add(v2.clone().multiplyScalar(b)).normalize().multiplyScalar(1.028);
        pts.push(p);
      }
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const mat = new THREE.LineDashedMaterial({ color: new THREE.Color(mu.colorHex || '#ffffff'), dashSize: 0.012, gapSize: 0.008, transparent: true, opacity: 0.86, depthWrite: false });
      const line = new THREE.Line(geo, mat);
      line.computeLineDistances();
      movingGroup.add(line);
      movingLines.set(mu.movementId, line);
    }
  }

  // =====================================================================
  // v2.6.0 — 3D 장거리 미사일: 아크 궤적 · 연기 꼬리 · 로켓 · 착탄 폭발
  //   updateMissiles(missiles, serverNowMs, timeScale) 로 상태를 넣으면
  //   매 프레임 update() 안에서 animateMissiles() 가 비행·폭발을 그린다.
  // =====================================================================
  const missileGroup = new THREE.Group(); scene.add(missileGroup);
  const missileState = { list: [], sig: '', serverNowMs: 0, recvPerf: 0, ts: 1 };
  const missileActive = new Map();  // id -> { m, arc, rocket, tubeGroup }
  const missileImpacts = new Map(); // id -> { group, fire, core, ring, ring2, startAge }
  const impactShown = new Set();

  const TRAIL_MAX = 320;
  const trailGeo = new THREE.BufferGeometry();
  const trailPos = new Float32Array(TRAIL_MAX * 3), trailSize = new Float32Array(TRAIL_MAX), trailAlpha = new Float32Array(TRAIL_MAX), trailCol = new Float32Array(TRAIL_MAX * 3);
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
  trailGeo.setAttribute('aSize', new THREE.BufferAttribute(trailSize, 1));
  trailGeo.setAttribute('aAlpha', new THREE.BufferAttribute(trailAlpha, 1));
  trailGeo.setAttribute('aColor', new THREE.BufferAttribute(trailCol, 3));
  trailGeo.setDrawRange(0, 0);
  const trailMat = new THREE.ShaderMaterial({
    uniforms: { uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) }, uScale: { value: 1226 } },
    vertexShader: /* glsl */`
      attribute float aSize; attribute float aAlpha; attribute vec3 aColor;
      uniform float uPixelRatio; uniform float uScale;
      varying float vA; varying vec3 vC;
      void main() {
        vA = aAlpha; vC = aColor;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = aSize * uScale * uPixelRatio / max(0.6, -mv.z);
      }`,
    fragmentShader: /* glsl */`
      varying float vA; varying vec3 vC;
      void main() {
        vec2 p = gl_PointCoord - 0.5; float r = length(p);
        float f = smoothstep(0.5, 0.05, r);
        gl_FragColor = vec4(vC, f * vA);
      }`,
    transparent: true, depthWrite: false, toneMapped: false
  });
  const trailPoints = new THREE.Points(trailGeo, trailMat);
  trailPoints.frustumCulled = false; trailPoints.renderOrder = 6;
  missileGroup.add(trailPoints);

  function missileArc(fromLat, fromLng, toLat, toLng) {
    const a = latLngToVec3(fromLat, fromLng, 1).normalize();
    const b = latLngToVec3(toLat, toLng, 1).normalize();
    const omega = Math.acos(Math.max(-1, Math.min(1, a.dot(b))));
    const peak = 0.13 + 0.62 * (omega / Math.PI);
    // 지형 최고 높이(meshRadius 최대 1.09)보다 항상 위를 지나도록 고정 기준 반지름 사용
    const baseR = 1.10;
    const point = (t, out) => {
      const tt = Math.max(0, Math.min(1, t));
      let dir;
      if (omega < 1e-4) dir = a.clone();
      else {
        const s = Math.sin(omega);
        const ka = Math.sin((1 - tt) * omega) / s, kb = Math.sin(tt * omega) / s;
        dir = a.clone().multiplyScalar(ka).add(b.clone().multiplyScalar(kb)).normalize();
      }
      const r = baseR + Math.sin(Math.PI * tt) * peak;
      return (out || new THREE.Vector3()).copy(dir).multiplyScalar(r);
    };
    const pts = [];
    const N = 44;
    for (let i = 0; i <= N; i++) pts.push(point(i / N));
    return { point, pts, omega, peak, baseR };
  }

  function makeRocketMesh() {
    const g = new THREE.Group();
    const matBody = new THREE.MeshStandardMaterial({ color: 0xf0ede6, roughness: 0.7, metalness: 0.05, normalMap: clayNormal, normalScale: new THREE.Vector2(0.3, 0.3) });
    const matRed = new THREE.MeshStandardMaterial({ color: 0xc8372a, roughness: 0.75, metalness: 0.05 });
    const matDark = new THREE.MeshStandardMaterial({ color: 0x4b5560, roughness: 0.8 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.019, 0.085, 12), matBody); g.add(body);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.0175, 0.0175, 0.014, 12), matRed); band.position.y = 0.016; g.add(band);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.0165, 0.04, 12), matRed); nose.position.y = 0.062; g.add(nose);
    for (let i = 0; i < 4; i++) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.03, 0.026), matDark);
      const a = i * Math.PI / 2 + Math.PI / 4;
      fin.position.set(Math.cos(a) * 0.022, -0.038, Math.sin(a) * 0.022); fin.rotation.y = -a;
      g.add(fin);
    }
    const flame = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.085, 10), new THREE.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    flame.position.y = -0.095; flame.rotation.x = Math.PI; flame.name = 'flame';
    g.add(flame);
    return g;
  }

  function disposeMissileObj(obj) {
    if (!obj) return;
    obj.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material.dispose) o.material.dispose(); });
    missileGroup.remove(obj);
  }

  function addFlyingMissile(m) {
    if (m.fromLat == null || m.toLat == null) return;
    const arc = missileArc(m.fromLat, m.fromLng, m.toLat, m.toLng);
    const curve = new THREE.CatmullRomCurve3(arc.pts);
    const tubeGroup = new THREE.Group();
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 56, 0.0085, 6, false), new THREE.MeshBasicMaterial({ color: 0xfff4cf, transparent: true, opacity: 0.98, depthWrite: false, toneMapped: false }));
    const glow = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.022, 5, false), new THREE.MeshBasicMaterial({ color: 0xff8a2a, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    tube.renderOrder = 5; glow.renderOrder = 4;
    tubeGroup.add(glow, tube);
    missileGroup.add(tubeGroup);
    const rocket = makeRocketMesh(); rocket.scale.setScalar(1.35); rocket.visible = false; missileGroup.add(rocket);
    missileActive.set(m.id, { m, arc, rocket, tubeGroup });
  }

  function addImpact(m) {
    const dir = latLngToVec3(m.toLat, m.toLng, 1).normalize();
    // 지형 최고 높이(1.09) 위에 폭발을 배치한다 (산악·고원에서 지형에 묻히지 않도록)
    const surfR = 1.095;
    const pos = dir.clone().multiplyScalar(surfR + 0.012);
    const g = new THREE.Group(); g.position.copy(pos);
    // 로컬 +Z = 표면 법선(지구 바깥). 로컬 +Y 는 표면 접선 방향
    g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    const fire = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), new THREE.MeshBasicMaterial({ color: 0xff7a1e, transparent: true, opacity: 0.98, depthWrite: false, toneMapped: false }));
    const core = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xfff3c4, transparent: true, opacity: 1, depthWrite: false, toneMapped: false }));
    // 위로 솟는 화염 기둥(법선 방향 = 로컬 +Z)
    const plume = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.0, 14, 1, true), new THREE.MeshBasicMaterial({ color: 0xffa63a, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    plume.rotation.x = Math.PI / 2; plume.position.z = 0.45;
    // 지표면 충격파 고리 (법선에 수직 = XY 평면)
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.58, 1.0, 48), new THREE.MeshBasicMaterial({ color: 0xffe08a, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
    ring.position.z = 0.004;
    const ring2 = new THREE.Mesh(new THREE.RingGeometry(0.8, 1.0, 48), new THREE.MeshBasicMaterial({ color: 0xff5a3c, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
    ring2.position.z = 0.008;
    g.add(fire, core, plume, ring, ring2);
    g.renderOrder = 7;
    missileGroup.add(g);
    const age0 = ((missileState.serverNowMs - m.impactTs) / 1000) + ((performance.now() - missileState.recvPerf) / 1000);
    missileImpacts.set(m.id, { group: g, fire, core, plume, ring, ring2, age0, dir, surfR });
    impactShown.add(m.id);
  }

  function updateMissiles(list, serverNowMs, timeScale) {
    if (missileFxPaused) return; // 캡처용 고정 중에는 상태 동기화도 멈춘다
    const arr = Array.isArray(list) ? list : [];
    const sig = arr.map((m) => `${m.id}:${m.status}:${m.impactTs || 0}`).join('|');
    if (sig === missileState.sig && missileState.recvPerf) return;
    const prevSig = missileState.sig;
    missileState.list = arr;
    missileState.sig = sig;
    missileState.serverNowMs = Number.isFinite(serverNowMs) ? serverNowMs : Date.now();
    missileState.recvPerf = performance.now();
    missileState.ts = Number.isFinite(timeScale) && timeScale > 0 ? timeScale : 1;
    // 비행 중 목록 동기화
    const flying = new Set(arr.filter((m) => m.status === 'flying').map((m) => m.id));
    for (const [id, a] of [...missileActive]) {
      if (!flying.has(id)) { disposeMissileObj(a.tubeGroup); disposeMissileObj(a.rocket); missileActive.delete(id); }
    }
    for (const m of arr) {
      if (m.status !== 'flying') continue;
      const cur = missileActive.get(m.id);
      if (cur) cur.m = m; else addFlyingMissile(m);
    }
    // 사라진 착탄 기록 정리
    const liveIds = new Set(arr.map((m) => m.id));
    for (const id of [...impactShown]) if (!liveIds.has(id)) impactShown.delete(id);
    for (const [id, imp] of [...missileImpacts]) {
      if (!liveIds.has(id)) { disposeMissileObj(imp.group); missileImpacts.delete(id); }
    }
  }

  let missileFxPaused = false; // 자동화 캡처용: 폭발/비행을 한 프레임 상태로 얼려 둔다
  function setMissileFxPaused(v) { missileFxPaused = !!v; }

  function animateMissiles() {
    if (!missileState.recvPerf) { trailGeo.setDrawRange(0, 0); return; }
    if (missileFxPaused) return;
    const nowPerf = performance.now();
    trailMat.uniforms.uScale.value = (canvas.clientHeight || window.innerHeight) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    const realAge = (nowPerf - missileState.recvPerf) / 1000;
    const ts = missileState.ts;
    let tp = 0;
    for (const [id, a] of missileActive) {
      const m = a.m;
      const total = Math.max(0.01, Number(m.total) || 8);
      const remainNow = Number(m.remain) - realAge * ts;
      const p = Math.max(0, Math.min(1, 1 - remainNow / total));
      const pos = a.arc.point(p);
      const p2 = a.arc.point(Math.min(1, p + 0.012));
      const back = a.arc.point(Math.max(0, p - 0.012));
      const tan = p2.clone().sub(back);
      if (tan.lengthSq() < 1e-12) tan.copy(pos); // 극단값 보호
      tan.normalize();
      a.rocket.visible = p < 0.995;
      a.rocket.position.copy(pos);
      a.rocket.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), tan);
      const flame = a.rocket.getObjectByName('flame');
      if (flame) { const s = 0.85 + 0.3 * Math.sin(nowPerf / 45); flame.scale.set(1, s, 1); }
      // 연기 꼬리 (로켓 뒤쪽으로 점점 옅어지며 퍼지는 흰/주황 점)
      const TRAIL_N = 22;
      for (let i = 0; i < TRAIL_N && tp < TRAIL_MAX; i++) {
        const pp = p - i * 0.014;
        if (pp <= 0.002) break;
        const q = a.arc.point(pp);
        const k = i / TRAIL_N;
        trailPos[tp * 3] = q.x; trailPos[tp * 3 + 1] = q.y; trailPos[tp * 3 + 2] = q.z;
        trailSize[tp] = 0.036 + 0.12 * Math.pow(k, 0.8);
        trailAlpha[tp] = 0.92 * Math.pow(1 - k, 1.25);
        trailCol[tp * 3] = 1.0; trailCol[tp * 3 + 1] = 0.90 - 0.42 * k; trailCol[tp * 3 + 2] = 0.72 - 0.50 * k;
        tp++;
      }
    }
    trailGeo.setDrawRange(0, tp);
    if (tp > 0) {
      trailGeo.attributes.position.needsUpdate = true;
      trailGeo.attributes.aSize.needsUpdate = true;
      trailGeo.attributes.aAlpha.needsUpdate = true;
      trailGeo.attributes.aColor.needsUpdate = true;
    }
    // 착탄 폭발: 버섯 불덩이 + 충격파 고리 (약 4초간 확장 후 소멸)
    for (const m of missileState.list) {
      if (m.status !== 'done' || !m.impactTs || m.toLat == null) continue;
      if (impactShown.has(m.id) && !missileImpacts.has(m.id)) continue; // 이미 끝난 폭발
      const age = (missileState.serverNowMs - m.impactTs) / 1000 + realAge;
      if (age < -0.15) continue;
      if (!missileImpacts.has(m.id)) {
        if (age > 8.2) continue;
        addImpact(m);
      }
      const imp = missileImpacts.get(m.id);
      const k = Math.max(0, Math.min(1, age / 8.0));
      const eo = 1 - Math.pow(1 - k, 2.6);
      const fade = Math.pow(1 - k, 1.25);
      // k 0~0.62: 뜨거운 불덩이 유지 → 이후 빠르게 식으며 소멸
      const hold = Math.max(0, Math.min(1, (1 - k) / 0.38));
      const fs = 0.03 + 0.14 * eo;               // 최대 반지름 ≈ 0.17 (지구본 반경 1 대비 뚜렷한 폭발)
      imp.fire.scale.setScalar(fs);
      imp.fire.material.opacity = 0.99 * hold;
      imp.fire.material.color.setRGB(1, 0.36 + 0.55 * Math.pow(1 - k, 1.2), 0.05 + 0.5 * Math.pow(1 - k, 2.5));
      imp.core.scale.setScalar(fs * 0.55 * Math.max(0.05, 1 - 0.9 * k));
      imp.core.material.opacity = Math.max(0, 0.98 * Math.min(1, (1 - k) / 0.3));
      // 화염 기둥: 밑면 반지름 0.62·높이 1 기본 지오메트리를 실제 크기(반지름 ~0.03, 높이 ~0.06→0.19)로 축소
      const pRad = 0.035 + 0.05 * eo, pHei = 0.08 + 0.2 * eo;
      imp.plume.scale.set(pRad / 0.62, pHei, pRad / 0.62);
      imp.plume.position.z = pHei * 0.45;
      imp.plume.material.opacity = 0.95 * hold;
      const rs = 0.04 + 0.27 * eo;
      imp.ring.scale.setScalar(rs);
      imp.ring.material.opacity = 0.98 * Math.min(1, (1 - k) / 0.42);
      imp.ring2.scale.setScalar(rs * 0.62);
      imp.ring2.material.opacity = 0.95 * Math.max(0, Math.min(1, (1 - k * 1.25) / 0.4));
      // 불덩이는 지표면 위로 솟구친다
      imp.group.position.copy(imp.dir).multiplyScalar(imp.surfR + 0.012 + 0.05 * eo);
      if (age > 8.0) {
        disposeMissileObj(imp.group);
        missileImpacts.delete(m.id);
      }
    }
  }

  function missileDebug() {
    return { active: missileActive.size, impacts: missileImpacts.size, trail: trailGeo.drawRange.count, state: missileState.list.map((m) => ({ id: m.id, status: m.status, remain: m.remain, total: m.total })) };
  }

  function setFlags(flags) {
    for (let i = flagGroup.children.length - 1; i >= 0; i--) {
      const ch = flagGroup.children[i];
      if (ch.geometry) ch.geometry.dispose();
      if (ch.material) ch.material.dispose();
      flagGroup.remove(ch);
    }
    for (const f of flags) {
      const g = new THREE.Group();
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.0009, 0.0009, 0.022, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      pole.position.y = 0.011;
      const flag = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.007, 0.0012), new THREE.MeshBasicMaterial({ color: f.hex }));
      flag.position.set(0.0062, 0.018, 0);
      g.add(pole, flag);
      const pos = latLngToVec3(f.lat, f.lng, meshRadius(f.lat, f.lng) + 0.001);
      g.position.copy(pos);
      const up = pos.clone().normalize();
      g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
      g.rotateY(0.6);
      flagGroup.add(g);
    }
    flagGroup.visible = zone >= 1;
  }

  function update(dt, time) {
    timeUniform.value = time;
    if (resGroup.children.length) {
      const pulse = 1 + Math.sin(time * 4.2) * 0.12;
      for (const sp of resGroup.children) sp.scale.setScalar(sp.userData.baseScale * pulse);
    }
    if (tween) {
      const k = Math.min(1, (performance.now() - tween.start) / tween.duration);
      const e = tween.easing(k);
      const a = new THREE.Spherical().setFromVector3(tween.fromPos);
      const b = new THREE.Spherical().setFromVector3(tween.toPos);
      let dTheta = b.theta - a.theta;
      while (dTheta > Math.PI) dTheta -= Math.PI * 2;
      while (dTheta < -Math.PI) dTheta += Math.PI * 2;
      const s = new THREE.Spherical(a.radius + (b.radius - a.radius) * e, a.phi + (b.phi - a.phi) * e, a.theta + dTheta * e);
      camera.position.setFromSpherical(s);
      controls.target.set(0, 0, 0);
      camera.lookAt(0, 0, 0);
      if (k >= 1) { const cb = tween.onDone; tween = null; controls.enabled = true; controls.update(); if (cb) cb(); }
    } else {
      controls.update();
    }
    // 거리 적응 카메라 설정
    const d = camera.position.length();
    const llc = vec3ToLatLng(_v.copy(camera.position).normalize());
    const sr = 1 + field(llc.lat, llc.lng) * DISPLACEMENT_SCALE;
    let alt = d - sr;
    if (alt < 0.45) { camera.position.setLength(sr + 0.45); alt = 0.45; }
    const tFar = THREE.MathUtils.clamp(alt / 1.1, 0, 1);
    controls.rotateSpeed = 0.052 + 0.5 * Math.pow(tFar, 1.35);
    controls.zoomSpeed = 0.48 + 0.32 * tFar;
    controls.autoRotateSpeed = 0.06 + 0.3 * tFar;
    const near = THREE.MathUtils.clamp(alt * 0.35, 0.004, 0.07);
    if (Math.abs(camera.near - near) > near * 0.06) { camera.near = near; camera.updateProjectionMatrix(); }
    const atmoOp = THREE.MathUtils.smoothstep(alt, 0.10, 0.5);
    atmo.material.uniforms.uOpacity.value = atmoOp;
    atmo.visible = atmoOp > 0.01;
    globeMat.normalScale.setScalar(1.1 + 0.3 * (1 - tFar));
    closeUniform.value = 1 - THREE.MathUtils.smoothstep(alt, 0.06, 0.85);
    // 구역(0: 전체 / 1: 1차) 판정
    const fit = fitDistance();
    zone = d >= fit * 0.82 ? 0 : 1;
    trees.trunk.visible = zone >= 1; trees.foliage.visible = zone >= 1;
    flagGroup.visible = zone >= 1;
    if (zone !== lastZone) { lastZone = zone; if (onZoneCb) onZoneCb(zone); }

    // 조명 (카메라 기준)
    const camQ = camera.quaternion;
    keyLight.position.copy(camera.position).add(_v2.copy(keyOff).applyQuaternion(camQ));
    fillLight.position.copy(camera.position).add(_v2.copy(fillOff).applyQuaternion(camQ));
    rimLight.position.copy(camera.position).add(_v2.copy(rimOff).applyQuaternion(camQ));
    keyLight.target.position.set(0, 0, 0); keyLight.target.updateMatrixWorld();
    fillLight.target.position.set(0, 0, 0); fillLight.target.updateMatrixWorld();
    rimLight.target.position.set(0, 0, 0); rimLight.target.updateMatrixWorld();
    atmo.material.uniforms.uSunDir.value.setFromMatrixPosition(keyLight.matrixWorld).normalize();

    for (const man of men) man.update(dt, time);
    for (const m of movingMap.values()) {
      m.phase += dt * 1.5;
      poseStickman(m.mesh, { walk: 1, phase: m.phase, t: time, seed: m.seed });
    }
    updateAirplanes(planes, dt, time);
    animateMissiles();
    if (selectedMan) {
      const r = meshRadius(selectedMan.lat, selectedMan.lng) + 0.001;
      selRing.position.copy(selectedMan.dir).multiplyScalar(r);
      selRing.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), selectedMan.dir);
      selRing.scale.setScalar(1 + Math.sin(time * 4) * 0.07);
    }
    starMat.uniforms.uTime.value = time;
  }

  function screenOf(lat, lng) {
    const p = latLngToVec3(lat, lng, meshRadius(lat, lng));
    return projectToScreen(p);
  }

  function getState() {
    const sph = new THREE.Spherical().setFromVector3(camera.position);
    const ll = currentLatLng();
    const sr = 1 + field(ll.lat, ll.lng) * DISPLACEMENT_SCALE;
    return {
      zone, distance: sph.radius, altitude: sph.radius - sr, lat: ll.lat, lng: ll.lng,
      autoRotate: controls.autoRotate, segments: [segX, segY],
      trees: trees.count, planes: planes.length, flags: flagGroup.children.length,
      men: men.map((m) => ({ id: m.id, name: m.name, color: m.color.ko, hex: m.hex, lat: m.lat, lng: m.lng, city: m.city, isPlayer: m.isPlayer })),
      selectedMan: selectedMan ? selectedMan.id : null,
      movingUnits: movingMap.size,
      missileFx: missileDebug()
    };
  }

  return {
    kind: 'globe', quality: q, scene, camera, controls, globe, men, trees, marker, selRing, sampler,
    textures: { imgs, loaded },
    fitDistance, step1Distance, setView, cancelTween, update, pick, setMarker, selectMan, clearSelection,
    drawOwnership, setFlags, setMovingUnits, setResourceMarkers, screenOf, getState, resize, updateMissiles, missileDebug, setMissileFxPaused,
    applyState(state) { setPlayers(state); setPlanes(state); },
    get planes() { return planes; },
    get zone() { return zone; },
    set onZone(cb) { onZoneCb = cb; },
    get autoRotate() { return controls.autoRotate; },
    setAutoRotate(v) { autoRotateOn = !!v; controls.autoRotate = !!v; },
    get tweening() { return !!tween; }
  };
}
