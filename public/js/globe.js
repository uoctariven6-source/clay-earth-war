// EARTH DOMINION — 클레이 3D 지구본 + 미니어처 세계 (Three.js r169 로컬 번들)
import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import {
  PLAYER_COLORS, makeClayNormalTexture, createStickman, poseStickman,
  createTreeGeometries, createAirplane, mulberry
} from './figures.js';

export const DISPLACEMENT_SCALE = 0.09;
export const HERO_H = 0.005;           // 졸라맨 키 (지구 반지름 = 1) — 극소형 미니어처
const WALK_SPEED = 0.036;               // rad/s (지표 위 이동 속도)
const MIN_ALT = 0.026;                  // 지구본 모드 최저 고도
const CLOSE_ENTER_ALT = 0.30;           // 이 고도 아래로 내려오면 근접(로컬 궤도) 모드
const CLOSE_EXIT_R = 0.75;              // 근접 모드에서 이 거리 이상 멀어지면 지구본 모드
const CLOSE_R_MIN = 0.020;
const CLOSE_MIN_ALT = 0.008;            // 근접 모드 카메라 최저 고도
const STEP2 = { R: 0.30, el: 52 };      // 2차 확대: 지역을 넓게 (위선·지평선 보임)
const STEP3 = { R: 0.045, el: 24 };     // 3차 확대: 졸라맨 근접 (약 160px)
const HOME_LAT = 24;
const HOME_LON = 104;

// (위도, 경도) -> 구면 좌표(반지름 r). SphereGeometry 등장방형 UV와 정확히 일치.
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
  const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  const small = Math.min(window.innerWidth, window.innerHeight) < 760;
  if (coarse || small) return 'low';
  if (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2) return 'mid';
  return 'high';
}

const SEGMENTS = { high: [768, 384], mid: [576, 288], low: [384, 192] };
const TREE_COUNT = { high: 1500, mid: 1000, low: 520 };

// ---------------------------------------------------------------------------
// 별밤 배경
// ---------------------------------------------------------------------------
function makeStarField(scene) {
  const COUNT = 4200;
  const pos = new Float32Array(COUNT * 3);
  const col = new Float32Array(COUNT * 3);
  const size = new Float32Array(COUNT);
  const phase = new Float32Array(COUNT);
  const rnd = mulberry(20261230);
  const palette = [
    [1.0, 1.0, 1.0], [0.86, 0.92, 1.0], [0.72, 0.84, 1.0],
    [1.0, 0.94, 0.82], [0.62, 0.78, 1.0], [1.0, 1.0, 1.0], [0.95, 0.97, 1.0]
  ];
  for (let i = 0; i < COUNT; i++) {
    const u = rnd() * 2 - 1;
    const t = rnd() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    const R = 60 + rnd() * 80;
    pos[i * 3] = R * s * Math.cos(t);
    pos[i * 3 + 1] = R * u;
    pos[i * 3 + 2] = R * s * Math.sin(t);
    const c = palette[Math.floor(rnd() * palette.length)];
    const b = 0.72 + rnd() * 0.38;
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
        vColor = aColor;
        vTw = 0.82 + 0.18 * sin(uTime * 1.15 + aPhase * 6.2831);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = aSize * uPixelRatio;
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vColor; varying float vTw;
      void main() {
        vec2 p = gl_PointCoord - 0.5;
        float r = length(p);
        float f = smoothstep(0.5, 0.0, r);
        float a = pow(f, 1.7) * vTw;
        float core = smoothstep(0.22, 0.0, r);
        gl_FragColor = vec4(vColor * (a + core * 0.9 * vTw), a);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  scene.add(points);
  return mat;
}

// ---------------------------------------------------------------------------
// 대기권 프레넬 글로우
// ---------------------------------------------------------------------------
function makeAtmosphere() {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uIn: { value: new THREE.Color(0x6fb4ff) },
      uOut: { value: new THREE.Color(0x2f6fe0) },
      uSunDir: { value: new THREE.Vector3(0, 0, 1) },
      uOpacity: { value: 1 }
    },
    vertexShader: /* glsl */`
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uIn; uniform vec3 uOut; uniform vec3 uSunDir; uniform float uOpacity;
      varying vec3 vWorld;
      void main() {
        vec3 ro = cameraPosition;
        vec3 rd = normalize(vWorld - ro);
        float t = dot(-ro, rd);
        vec3 cp = ro + rd * t;
        float b = length(cp);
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

function makeMarkerTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(255,255,255,0.95)';
  g.lineWidth = 4;
  g.beginPath(); g.arc(64, 64, 34, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = 'rgba(127,182,255,0.95)';
  g.lineWidth = 2.5;
  g.beginPath(); g.arc(64, 64, 46, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.9)';
  g.lineWidth = 3;
  for (const [x1, y1, x2, y2] of [[64, 12, 64, 26], [64, 102, 64, 116], [12, 64, 26, 64], [102, 64, 116, 64]]) {
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
  }
  g.fillStyle = '#ffffff';
  g.beginPath(); g.arc(64, 64, 4, 0, Math.PI * 2); g.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------
// 높이/색 샘플러 (지표 높이, 육지·초록 판별)
// ---------------------------------------------------------------------------
function makeSampler(imgH, imgC) {
  const HW = 2048, HH = 1024;
  const hc = document.createElement('canvas'); hc.width = HW; hc.height = HH;
  const hctx = hc.getContext('2d', { willReadFrequently: true });
  hctx.drawImage(imgH, 0, 0, HW, HH);
  const hData = hctx.getImageData(0, 0, HW, HH).data;

  const CW = 512, CH = 256;
  const cc = document.createElement('canvas'); cc.width = CW; cc.height = CH;
  const cctx = cc.getContext('2d', { willReadFrequently: true });
  cctx.drawImage(imgC, 0, 0, CW, CH);
  const cData = cctx.getImageData(0, 0, CW, CH).data;

  function idx(lat, lng, W, H) {
    const lo = ((lng + 180) % 360 + 360) % 360;
    const la = Math.max(-89.99, Math.min(89.99, lat));
    const x = Math.min(W - 1, Math.max(0, Math.floor((lo / 360) * W)));
    const y = Math.min(H - 1, Math.max(0, Math.floor(((90 - la) / 180) * H)));
    return y * W + x;
  }
  function field(lat, lng) {
    const i = idx(lat, lng, HW, HH) * 4;
    return (hData[i] / 255) * 1.05;
  }
  function surfaceRadius(lat, lng) {
    return 1 + field(lat, lng) * DISPLACEMENT_SCALE;
  }
  function rgb(lat, lng) {
    const i = idx(lat, lng, CW, CH) * 4;
    return [cData[i], cData[i + 1], cData[i + 2]];
  }
  function isLand(lat, lng) { return field(lat, lng) > 0.375; }
  function isGreen(lat, lng) {
    const [r, g, b] = rgb(lat, lng);
    return g > r * 1.04 && g > b * 1.35 && g > 70;
  }
  return { field, surfaceRadius, rgb, isLand, isGreen };
}

// ---------------------------------------------------------------------------
// 졸라맨 엔티티
// ---------------------------------------------------------------------------
const MAN_SPECS = [
  { id: 'p1', color: 0, lat: 37.56, lng: 126.97, city: '서울', isPlayer: true },
  { id: 'p2', color: 1, lat: 35.18, lng: 129.07, city: '부산' },
  { id: 'p3', color: 2, lat: 35.68, lng: 139.69, city: '도쿄' },
  { id: 'p4', color: 3, lat: 31.23, lng: 121.47, city: '상하이' },
  { id: 'p5', color: 4, lat: 39.90, lng: 116.40, city: '베이징' },
  { id: 'p6', color: 5, lat: 28.61, lng: 77.21, city: '델리' },
  { id: 'p7', color: 6, lat: 30.04, lng: 31.24, city: '카이로' },
  { id: 'p8', color: 7, lat: 48.86, lng: 2.35, city: '파리' }
];

class StickmanEntity {
  constructor(spec, { clayNormal, sampler, scene, meshRadius }) {
    this.spec = spec;
    this.id = spec.id;
    this.color = PLAYER_COLORS[spec.color];
    this.name = `${this.color.ko} 졸라맨`;
    this.city = spec.city;
    this.isPlayer = !!spec.isPlayer;
    this.sampler = sampler;
    this.meshRadius = meshRadius || ((la, lo) => sampler.surfaceRadius(la, lo));
    this.mesh = createStickman({ colorHex: this.color.hex, clayNormal, unitHeight: HERO_H });
    this.dir = new THREE.Vector3(1, 0, 0);
    this.forward = new THREE.Vector3(0, 0, 1);
    this.walk = null;
    this.walkBlend = 0;
    this.phase = Math.random() * 6.28;
    this.seed = Math.random();
    this.lat = spec.lat; this.lng = spec.lng;
    scene.add(this.mesh.root);
    // 초기: 동쪽을 바라보게
    const d = latLngToVec3(spec.lat, spec.lng, 1).normalize();
    const east = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), d).normalize();
    this.place(d, east);
  }
  place(dir, forward) {
    this.dir.copy(dir).normalize();
    const ll = vec3ToLatLng(this.dir);
    this.lat = ll.lat; this.lng = ll.lng;
    const r = this.meshRadius(ll.lat, ll.lng) + 0.00012;
    this.mesh.root.position.copy(this.dir).multiplyScalar(r);
    const up = this.dir;
    const f = forward.clone().addScaledVector(up, -forward.dot(up));
    if (f.lengthSq() < 1e-8) f.crossVectors(up, new THREE.Vector3(1, 0, 0));
    f.normalize();
    const right = new THREE.Vector3().crossVectors(up, f).normalize();
    const m = new THREE.Matrix4().makeBasis(right, up, f);
    this.mesh.root.quaternion.setFromRotationMatrix(m);
    this.forward.copy(f);
  }
  walkTo(lat, lng) {
    const to = latLngToVec3(lat, lng, 1).normalize();
    const from = this.dir.clone();
    const omega = from.angleTo(to);
    if (omega < 0.0009) return false;
    this.walk = { from, to, omega, t: 0, duration: Math.max(0.45, omega / WALK_SPEED) };
    return true;
  }
  update(dt, time) {
    if (this.walk) {
      const w = this.walk;
      w.t += dt;
      const f = Math.min(1, w.t / w.duration);
      const sinO = Math.sin(w.omega);
      const a = Math.sin((1 - f) * w.omega) / sinO;
      const b = Math.sin(f * w.omega) / sinO;
      const dir = new THREE.Vector3().addScaledVector(w.from, a).addScaledVector(w.to, b).normalize();
      const planeN = new THREE.Vector3().crossVectors(w.from, w.to).normalize();
      const tan = new THREE.Vector3().crossVectors(planeN, dir);
      if (tan.dot(w.to) < 0) tan.negate();
      this.place(dir, tan);
      this.phase += dt * 9.6;
      if (f >= 1) this.walk = null;
    } else {
      this.phase += dt * 1.5;
    }
    const target = this.walk ? 1 : 0;
    this.walkBlend += (target - this.walkBlend) * Math.min(1, dt * 7);
    poseStickman(this.mesh, { walk: this.walkBlend, phase: this.phase, t: time, seed: this.seed });
  }
  get walking() { return !!this.walk; }
}

// ---------------------------------------------------------------------------
// 나무 (InstancedMesh + 바람 흔들림 셰이더)
// ---------------------------------------------------------------------------
function addSway(mat, timeUniform, amp, speed, key) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          float ph = float(gl_InstanceID) * 1.713;
          float hh = clamp(position.y, 0.0, 1.2);
          float sw = sin(uTime * ${speed.toFixed(2)} + ph) * 0.68 + sin(uTime * ${(speed * 2.13).toFixed(2)} + ph * 1.7) * 0.32;
          transformed.x += sw * ${amp.toFixed(3)} * hh * hh;
          transformed.z += cos(uTime * ${(speed * 0.83).toFixed(2)} + ph * 1.3) * ${(amp * 0.6).toFixed(3)} * hh * hh;
        }`);
  };
  mat.customProgramCacheKey = () => 'sway-' + key;
}

function buildTrees(scene, sampler, clayNormal, timeUniform, count) {
  const geos = createTreeGeometries();
  const trunkMat = new THREE.MeshStandardMaterial({ color: new THREE.Color('#7a4a2b'), roughness: 0.92, metalness: 0, normalMap: clayNormal, normalScale: new THREE.Vector2(0.45, 0.45) });
  const foliageMat = new THREE.MeshStandardMaterial({ color: new THREE.Color('#ffffff'), roughness: 0.9, metalness: 0, normalMap: clayNormal, normalScale: new THREE.Vector2(0.55, 0.55) });
  addSway(trunkMat, timeUniform, 0.035, 1.15, 't');
  addSway(foliageMat, timeUniform, 0.06, 1.55, 'f');
  const trunk = new THREE.InstancedMesh(geos.trunk, trunkMat, count);
  const foliage = new THREE.InstancedMesh(geos.foliage, foliageMat, count);
  trunk.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  foliage.instanceMatrix.setUsage(THREE.StaticDrawUsage);

  const rnd = mulberry(44117);
  const dummy = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  const col = new THREE.Color();
  const cleared = (lat, lng) => MAN_SPECS.some((m) => {
    const dl = Math.hypot((lat - m.lat) * Math.cos(m.lat * Math.PI / 180), lng - m.lng);
    return dl < 2.6; // 졸라맨 주변은 숲을 비워 둔다(근접 시 캐릭터가 가리지 않게)
  });
  const clusters = [];
  // 활성 지역(한국·일본·중국 동부)에 숲 클러스터
  for (let i = 0; i < 18; i++) {
    clusters.push({ lat: 30 + rnd() * 14, lng: 112 + rnd() * 32, n: 32, rad: 1.1 + rnd() * 1.6 });
  }
  // 전 세계 초록 육지 클러스터
  let guard = 0;
  const globalClusters = Math.ceil(count / 30);
  while (clusters.length < 18 + globalClusters && guard++ < 6000) {
    const lat = Math.asin(rnd() * 2 - 1) * 180 / Math.PI;
    const lng = rnd() * 360 - 180;
    if (Math.abs(lat) > 68) continue;
    if (!sampler.isLand(lat, lng) || !sampler.isGreen(lat, lng)) continue;
    if (sampler.field(lat, lng) > 0.60) continue; // 고산 제외
    clusters.push({ lat, lng, n: 30, rad: 1.2 + rnd() * 2.2 });
  }

  let i = 0;
  for (const c of clusters) {
    if (i >= count) break;
    let made = 0, tries = 0;
    while (made < c.n && i < count && tries++ < c.n * 8) {
      const ang = rnd() * Math.PI * 2;
      const rad = Math.sqrt(rnd()) * c.rad;
      const lat = c.lat + Math.sin(ang) * rad;
      const lng = c.lng + Math.cos(ang) * rad / Math.max(0.25, Math.cos(c.lat * Math.PI / 180));
      if (lat > 82 || lat < -70) continue;
      if (!sampler.isLand(lat, lng) || !sampler.isGreen(lat, lng)) continue;
      if (cleared(lat, lng)) continue;
      const alt = sampler.field(lat, lng);
      if (alt > 0.62) continue;
      const dir = latLngToVec3(lat, lng, 1).normalize();
      const r = 1 + alt * DISPLACEMENT_SCALE - 0.0004;
      const h = (2.5 + rnd() * 2.0) * HERO_H;  // 2.5H ~ 4.5H
      dummy.position.copy(dir).multiplyScalar(r);
      dummy.quaternion.setFromUnitVectors(up, dir);
      dummy.rotateY(rnd() * Math.PI * 2);
      const w = 0.85 + rnd() * 0.35;
      dummy.scale.set(h * w, h, h * w);
      dummy.updateMatrix();
      trunk.setMatrixAt(i, dummy.matrix);
      foliage.setMatrixAt(i, dummy.matrix);
      col.setHSL(0.265 + rnd() * 0.07, 0.46 + rnd() * 0.14, 0.22 + rnd() * 0.10, THREE.SRGBColorSpace);
      foliage.setColorAt(i, col);
      i++; made++;
    }
  }
  trunk.count = i; foliage.count = i;
  trunk.instanceMatrix.needsUpdate = true;
  foliage.instanceMatrix.needsUpdate = true;
  if (foliage.instanceColor) foliage.instanceColor.needsUpdate = true;
  trunk.frustumCulled = false; foliage.frustumCulled = false;
  scene.add(trunk, foliage);
  return { trunk, foliage, count: i };
}

// ---------------------------------------------------------------------------
// 비행기 (천천히 궤도 비행)
// ---------------------------------------------------------------------------
function buildAirplanes(scene, clayNormal) {
  const rnd = mulberry(777);
  const defs = [
    { bodyHex: '#eee7d6', wingHex: '#cf4a2b', accentHex: '#8e2a22', span: 0.0324, speed: 0.020, alt: 1.100, viaA: latLngToVec3(37.56, 126.97, 1).normalize(), viaB: latLngToVec3(-33.87, 151.21, 1).normalize(), phase: 0.25 },
    { bodyHex: '#d9e5f1', wingHex: '#2f6bdc', accentHex: '#1d3d8c', span: 0.030, speed: 0.016, alt: 1.089, viaA: latLngToVec3(30.04, 31.24, 1).normalize(), viaB: latLngToVec3(48.86, 2.35, 1).normalize(), phase: 2.2 }
  ];
  const planes = [];
  for (const d of defs) {
    const { group, prop } = createAirplane({ bodyHex: d.bodyHex, wingHex: d.wingHex, accentHex: d.accentHex, clayNormal });
    group.scale.setScalar(d.span / 1.12);
    scene.add(group);
    const n = new THREE.Vector3().crossVectors(d.viaA, d.viaB).normalize();
    const e1 = d.viaA.clone().addScaledVector(n, -d.viaA.dot(n)).normalize();
    const e2 = new THREE.Vector3().crossVectors(n, e1).normalize();
    planes.push({ ...d, group, prop, n, e1, e2, theta: d.phase, phaseOff: rnd() * 6.28 });
  }
  return planes;
}

function updateAirplanes(planes, dt, time) {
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

const easeInOut = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

// ---------------------------------------------------------------------------
// 메인
// ---------------------------------------------------------------------------
export async function createGlobe(canvas, { quality, onProgress, onStepChange } = {}) {
  const q = pickQuality(quality);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x02030a);
  const camera = new THREE.PerspectiveCamera(38, 1, 0.03, 320);

  // --- 텍스처 로드 ---
  const files = [
    ['color', '/assets/clay_color.webp'],
    ['height', '/assets/clay_height.png'],
    ['normal', '/assets/clay_normal.webp']
  ];
  const loaded = {};
  const imgs = {};
  let done = 0;
  await Promise.all(files.map(async ([key, url]) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error('texture load failed: ' + url + ' ' + res.status);
    const total = Number(res.headers.get('content-length')) || 0;
    const reader = res.body.getReader();
    const chunks = [];
    let got = 0;
    for (;;) {
      const { done: d, value } = await reader.read();
      if (d) break;
      chunks.push(value); got += value.byteLength;
      if (onProgress) onProgress(Math.min(0.9, ((done + got) / 6000000) * 0.5 + 0.05 * Object.keys(loaded).length));
    }
    done += total || got;
    const blob = new Blob(chunks);
    const objectUrl = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = 'async';
    img.src = objectUrl;
    await img.decode();
    imgs[key] = img;
    const tex = new THREE.Texture(img);
    tex.needsUpdate = true;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = Math.max(4, maxAniso);
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    if (key === 'color') tex.colorSpace = THREE.SRGBColorSpace;
    loaded[key] = tex;
    if (onProgress) onProgress(0.25 + 0.55 * (Object.keys(loaded).length / files.length));
  }));

  const sampler = makeSampler(imgs.height, imgs.color);
  const timeUniform = { value: 0 };
  const closeUniform = { value: 0 };

  // --- 지구본 (바다 파도 + 근접 LOD 셰이더 주입) ---
  const [segX, segY] = SEGMENTS[q];
  // 변위된 실제 메시 정점 격자를 쌍선형 보간한 표면 반지름 (졸라맨 발을 메시 표면에 정확히 밀착)
  const meshRadius = (lat, lng) => {
    const lo = ((lng + 180) % 360 + 360) % 360;
    const u = (lo / 360) * segX;
    const v = ((90 - Math.max(-89.9, Math.min(89.9, lat))) / 180) * segY;
    const i0 = Math.min(segX - 1, Math.max(0, Math.floor(u)));
    const j0 = Math.min(segY - 1, Math.max(0, Math.floor(v)));
    const fu = u - i0, fv = v - j0;
    const h = (i, j) => sampler.field(90 - (j / segY) * 180, -180 + (i / segX) * 360);
    const h00 = h(i0, j0), h10 = h(i0 + 1, j0), h01 = h(i0, j0 + 1), h11 = h(i0 + 1, j0 + 1);
    const hh = (h00 * (1 - fu) + h10 * fu) * (1 - fv) + (h01 * (1 - fu) + h11 * fu) * fv;
    return 1 + hh * DISPLACEMENT_SCALE;
  };

  const sphereGeo = new THREE.SphereGeometry(1, segX, segY);
  const globeMat = new THREE.MeshStandardMaterial({
    map: loaded.color,
    normalMap: loaded.normal,
    normalScale: new THREE.Vector2(1.22, 1.22),
    displacementMap: loaded.height,
    displacementScale: DISPLACEMENT_SCALE,
    displacementBias: 0,
    roughness: 0.93,
    metalness: 0.0,
    envMapIntensity: 0.0
  });
  globeMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeUniform;
    shader.uniforms.uClose = closeUniform;
    shader.uniforms.uHeightTex = { value: loaded.height };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uClose;\nuniform sampler2D uHeightTex;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          // 근접 확대 LOD: 알베도에 미세한 점토 반죽 얼룩 추가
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
          // 근접 확대 LOD: 손으로 빚은 듯한 점토 표면 요철(노멀)
          vec2 duv = vMapUv * vec2(2300.0, 1150.0);
          float d1 = sin(duv.x + sin(duv.y * 1.7) * 0.8);
          float d2 = sin(duv.y * 2.3 + duv.x * 0.9);
          float d3 = sin((duv.x + duv.y) * 3.7);
          float d4 = sin((duv.x - duv.y) * 6.1);
          vec3 dn = vec3(d1 * 0.6 + d3 * 0.3 + d4 * 0.16, d2 * 0.6 + d3 * 0.28 - d4 * 0.16, 0.0) * 1.9 * uClose;
          normal = normalize(normal + dn);
        }`);
  };
  globeMat.customProgramCacheKey = () => 'clay-globe-waves-v2';
  const globe = new THREE.Mesh(sphereGeo, globeMat);
  globe.name = 'clay-globe';
  scene.add(globe);

  // --- 대기 글로우 / 별 ---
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
  // 근접 모드에서 해가 지평선 위에 떠 있는 듯한 고정 태양 방향
  const closeSunDir = new THREE.Vector3(-0.55, 0.42, 0.72).normalize();

  // --- 미니어처: 졸라맨 · 나무 · 비행기 ---
  const clayNormal = makeClayNormalTexture(256);
  const men = MAN_SPECS.map((spec) => new StickmanEntity(spec, { clayNormal, sampler, scene, meshRadius }));
  const trees = buildTrees(scene, sampler, clayNormal, timeUniform, TREE_COUNT[q]);
  const planes = buildAirplanes(scene, clayNormal);

  // --- 선택 표시 ---
  const marker = new THREE.Sprite(new THREE.SpriteMaterial({
    map: makeMarkerTexture(), transparent: true, depthTest: true, depthWrite: false, toneMapped: false
  }));
  marker.scale.setScalar(0.095);
  marker.visible = false;
  scene.add(marker);

  const selRing = new THREE.Mesh(
    new THREE.RingGeometry(0.0058, 0.0074, 48),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false, toneMapped: false })
  );
  selRing.visible = false;
  selRing.renderOrder = 3;
  scene.add(selRing);

  // --- 컨트롤 (지구본 궤도 / 근접 로컬 궤도 하이브리드) ---
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.rotateSpeed = 0.55;
  controls.zoomSpeed = 0.75;
  controls.enablePan = false;
  controls.minDistance = 1.0;
  controls.maxDistance = 12;
  controls.autoRotate = true;
  controls.autoRotateSpeed = 0.34;
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE };

  let autoRotateOn = true;

  // 근접(로컬 궤도) 모드 상태
  const local = {
    active: false,
    lat: HOME_LAT, lng: HOME_LON,
    R: 1, el: 90, az: 0,
    tween: null
  };

  function fitDistance() {
    const vHalf = THREE.MathUtils.degToRad(camera.fov / 2);
    const hHalf = Math.atan(Math.tan(vHalf) * camera.aspect);
    const fit = camera.aspect < 0.8 ? 0.9 : 0.86;
    const ang = Math.min(vHalf, hHalf) * fit;
    return (1 / Math.sin(ang)) * 1.02;
  }
  function currentLatLng() {
    return vec3ToLatLng(camera.position.clone().normalize());
  }
  function subLatLng() {
    if (local.active) return { lat: local.lat, lng: local.lng };
    return currentLatLng();
  }

  function applyCloseCamera() {
    const n = latLngToVec3(local.lat, local.lng, 1).normalize();
    const east = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), n).normalize();
    const north = new THREE.Vector3().crossVectors(n, east).normalize();
    const el = THREE.MathUtils.degToRad(local.el);
    const az = THREE.MathUtils.degToRad(local.az);
    const dir = new THREE.Vector3()
      .addScaledVector(n, Math.sin(el))
      .addScaledVector(east, Math.cos(el) * Math.cos(az))
      .addScaledVector(north, Math.cos(el) * Math.sin(az));
    const base = latLngToVec3(local.lat, local.lng, meshRadius(local.lat, local.lng));
    camera.position.copy(base).addScaledVector(dir, local.R);
    const lift = THREE.MathUtils.clamp(local.R * 0.09, 0.0012, 0.004);
    const target = new THREE.Vector3().copy(base).addScaledVector(n, lift);
    camera.up.copy(n);
    camera.lookAt(target);
  }

  function enterClose(lat, lng) {
    const base = latLngToVec3(lat, lng, meshRadius(lat, lng));
    local.active = true;
    local.lat = lat; local.lng = lng;
    local.R = Math.max(CLOSE_R_MIN * 1.1, camera.position.distanceTo(base));
    local.el = 90; local.az = 0;
    local.tween = null;
    controls.enabled = false;
    applyCloseCamera();
  }
  function exitClose() {
    if (!local.active) return;
    local.active = false;
    local.tween = null;
    controls.enabled = true;
    camera.up.set(0, 1, 0);
    controls.target.set(0, 0, 0);
    controls.update();
  }
  function closeTweenTo(R, el, { duration = 750 } = {}) {
    const dAz = 0; // 방위각은 유지
    local.tween = {
      fromR: local.R, toR: R, fromEl: local.el, toEl: el, fromAz: local.az, toAz: local.az + dAz,
      start: performance.now(), duration
    };
  }

  function stepDistance(step, lat, lng) {
    const fit = fitDistance();
    if (step <= 0) return fit;
    if (step === 1) return Math.max(fit * 0.60, 1.95);
    return sampler.surfaceRadius(lat, lng) + 0.42;
  }

  let currentStep = 0;
  let selectedMan = null;
  function notifyStep() { if (onStepChange) onStepChange(currentStep); }

  // --- 지구본 모드 카메라 이동(구면 보간) ---
  let tween = null;
  function setView(latDeg, lonDeg, distance, { animate = true, duration = 700, onDone } = {}) {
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
    tween = {
      fromPos: camera.position.clone(), toPos: to,
      start: performance.now(), duration, onDone
    };
  }

  function goToStep(step, lat, lng, opts = {}) {
    const cur = local.active ? { lat: local.lat, lng: local.lng } : currentLatLng();
    const la = lat != null ? lat : cur.lat;
    const lo = lng != null ? lng : cur.lng;
    const animate = opts.animate !== false;
    const duration = opts.duration || 750;
    if (step >= 2) {
      const target = step === 2 ? STEP2 : STEP3;
      const beginClose = () => {
        if (!local.active) enterClose(la, lo);
        else { local.lat = la; local.lng = lo; }
        if (animate) closeTweenTo(target.R, target.el, { duration });
        else { local.R = target.R; local.el = target.el; local.tween = null; applyCloseCamera(); }
      };
      if (!local.active) {
        // 먼저 대상 상공으로 안전하게 내려간 뒤 근접 궤도로 진입
        setView(la, lo, sampler.surfaceRadius(la, lo) + 0.42, { animate, duration: 600, onDone: beginClose });
      } else {
        const dSubj = Math.hypot((local.lat - la) * Math.cos(la * Math.PI / 180), local.lng - lo);
        if (dSubj > 0.5) {
          exitClose();
          setView(la, lo, sampler.surfaceRadius(la, lo) + 0.42, { animate: true, duration: 600, onDone: beginClose });
        } else {
          local.lat = la; local.lng = lo;
          if (animate) closeTweenTo(target.R, target.el, { duration });
          else { local.R = target.R; local.el = target.el; local.tween = null; applyCloseCamera(); }
        }
      }
    } else {
      exitClose();
      const dist = stepDistance(step, la, lo);
      setView(la, lo, dist, { animate, duration });
    }
    currentStep = step;
    notifyStep();
  }

  function resetView(animate = true) {
    clearSelection();
    goToStep(0, HOME_LAT, HOME_LON, { animate });
  }

  function clearSelection() { selectMan(null); setMarker(null); }

  // --- 근접 모드 포인터/휠 조작 ---
  const pointers = new Map();
  let pinchPrev = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (!local.active) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    pinchPrev = null;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!local.active || !pointers.has(e.pointerId)) return;
    const p = pointers.get(e.pointerId);
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (pointers.size === 1) {
      local.tween = null;
      local.az -= dx * 0.28;   // 도/px: 근접일수록 천천히 돌도록 완만하게
      local.el = THREE.MathUtils.clamp(local.el + dy * 0.18, 6, 88);
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchPrev && d > 4) {
        local.tween = null;
        local.R = THREE.MathUtils.clamp(local.R * pinchPrev / d, CLOSE_R_MIN, 1.0);
        if (local.R > CLOSE_EXIT_R) exitClose();
      }
      pinchPrev = d;
    }
  });
  const endPtr = (e) => { pointers.delete(e.pointerId); pinchPrev = null; };
  canvas.addEventListener('pointerup', endPtr);
  canvas.addEventListener('pointercancel', endPtr);
  canvas.addEventListener('wheel', (e) => {
    if (!local.active) return;
    e.preventDefault();
    local.tween = null;
    local.R = THREE.MathUtils.clamp(local.R * Math.exp(e.deltaY * 0.0011), CLOSE_R_MIN, 1.0);
    if (local.R > CLOSE_EXIT_R) exitClose();
  }, { passive: false });

  // 초기 카메라: 아시아 방면 · 0단계
  camera.position.copy(latLngToVec3(HOME_LAT, HOME_LON, 3.6));
  controls.target.set(0, 0, 0);

  function resize() {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    controls.maxDistance = fitDistance() * 1.4;
  }
  resize();
  window.addEventListener('resize', resize);
  camera.position.copy(latLngToVec3(HOME_LAT, HOME_LON, fitDistance()));
  controls.update();

  // --- 레이캐스트/선택 ---
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  // 변위(displacementMap)는 GPU 정점 셰이더에서 적용되므로 CPU 메시 레이캐스트는 실제 표면과 어긋난다.
  // 대신 광선을 따라 실제 높이(meshRadius)와의 교차점을 이분법으로 찾는다(원거리·초근접 모두 정확).
  function raycastGlobe(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const o = raycaster.ray.origin, d = raycaster.ray.direction;
    const b = o.dot(d);
    const c = o.dot(o) - 1.12 * 1.12;
    const disc = b * b - c;
    if (disc < 0) return null;
    let t0 = -b - Math.sqrt(disc);
    const t1 = -b; // 최근접점
    if (t1 <= 0) return null;
    if (t0 < 0) t0 = 0;
    const p = new THREE.Vector3();
    const fAt = (t) => {
      p.copy(o).addScaledVector(d, t);
      const ll = vec3ToLatLng(p);
      return p.length() - meshRadius(ll.lat, ll.lng);
    };
    if (fAt(t0) <= 0) { // 시작점이 이미 표면 아래(일반적으론 없음)
      const ll = vec3ToLatLng(p); return latLngToVec3(ll.lat, ll.lng, meshRadius(ll.lat, ll.lng));
    }
    if (fAt(t1) > 0) return null; // 하늘을 향한 광선
    let lo = t0, hi = t1;
    for (let i = 0; i < 32; i++) {
      const mid = (lo + hi) * 0.5;
      if (fAt(mid) > 0) lo = mid; else hi = mid;
    }
    p.copy(o).addScaledVector(d, (lo + hi) * 0.5);
    return p.clone();
  }
  const _v = new THREE.Vector3(), _v2 = new THREE.Vector3();
  function projectToScreen(world) {
    _v.copy(world).project(camera);
    const rect = canvas.getBoundingClientRect();
    return {
      x: rect.left + (_v.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-_v.y * 0.5 + 0.5) * rect.height,
      z: _v.z
    };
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
      const cx = (pf.x + ph.x) / 2, cy = (pf.y + ph.y) / 2;
      // 졸라맨 몸통에 맞는 타원형 터치 판정(가로는 좁게, 세로는 키에 비례)
      const rx = Math.max(14, hPx * 0.22 + 8);
      const ry = Math.max(18, hPx * 0.58 + 8);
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
    if (selectedMan) {
      autoRotateOn = false;
      controls.autoRotate = false;
      selRing.visible = true;
    } else {
      selRing.visible = false;
    }
  }

  function walkSelected(lat, lng) {
    if (!selectedMan) return false;
    if (!sampler.isLand(lat, lng)) return false; // 바다로는 걸어가지 않음
    return selectedMan.walkTo(lat, lng);
  }

  function getState() {
    const sph = new THREE.Spherical().setFromVector3(camera.position);
    const ll = currentLatLng();
    const sr = sampler.surfaceRadius(ll.lat, ll.lng);
    let alt;
    if (local.active) {
      const base = latLngToVec3(local.lat, local.lng, meshRadius(local.lat, local.lng));
      alt = camera.position.distanceTo(base) * Math.sin(THREE.MathUtils.degToRad(local.el));
    } else {
      alt = sph.radius - sr;
    }
    return {
      step: currentStep,
      mode: local.active ? 'close' : 'globe',
      distance: sph.radius,
      altitude: alt,
      local: { lat: local.lat, lng: local.lng, R: local.R, el: local.el, az: local.az },
      lat: ll.lat, lng: ll.lng,
      autoRotate: local.active ? autoRotateOn : controls.autoRotate,
      quality: q,
      segments: [segX, segY],
      triangles: renderer.info.render.triangles,
      men: men.map((m) => ({ id: m.id, name: m.name, color: m.color.ko, hex: m.color.hex, lat: m.lat, lng: m.lng, city: m.city, walking: m.walking, isPlayer: m.isPlayer })),
      selectedMan: selectedMan ? selectedMan.id : null,
      trees: trees.count,
      planes: planes.length
    };
  }

  // --- 렌더 루프 ---
  let lastT = performance.now();
  const camQ = new THREE.Quaternion();
  let frameCount = 0;
  let lastClassified = -1;
  const _e1 = new THREE.Vector3(), _e2 = new THREE.Vector3(), _e3 = new THREE.Vector3();

  function frame(now) {
    const dt = Math.min(0.1, (now - lastT) / 1000);
    lastT = now;
    const time = now / 1000;
    timeUniform.value = time;

    if (local.active) {
      // ---- 근접 로컬 궤도 모드 ----
      if (local.tween) {
        const tw = local.tween;
        const k = Math.min(1, (now - tw.start) / tw.duration);
        const e = easeInOut(k);
        local.R = tw.fromR + (tw.toR - tw.fromR) * e;
        local.el = tw.fromEl + (tw.toEl - tw.fromEl) * e;
        local.az = tw.fromAz + (tw.toAz - tw.fromAz) * e;
        if (k >= 1) local.tween = null;
      } else if (autoRotateOn) {
        local.az += dt * 7.0; // 천천히 제자리 회전
      }
      const minEl = THREE.MathUtils.radToDeg(Math.asin(Math.min(0.999, CLOSE_MIN_ALT / local.R)));
      if (local.el < minEl) local.el = minEl;
      if (local.el > 88) local.el = 88;
      applyCloseCamera();
    } else {
      if (tween) {
        const k = Math.min(1, (now - tween.start) / tween.duration);
        const e = easeInOut(k);
        const a = new THREE.Spherical().setFromVector3(tween.fromPos);
        const b = new THREE.Spherical().setFromVector3(tween.toPos);
        let dTheta = b.theta - a.theta;
        while (dTheta > Math.PI) dTheta -= Math.PI * 2;
        while (dTheta < -Math.PI) dTheta += Math.PI * 2;
        const s = new THREE.Spherical(
          a.radius + (b.radius - a.radius) * e,
          a.phi + (b.phi - a.phi) * e,
          a.theta + dTheta * e
        );
        camera.position.setFromSpherical(s);
        controls.target.set(0, 0, 0);
        if (k >= 1) { const cb = tween.onDone; tween = null; if (cb) cb(); }
      }
      if (!local.active) controls.update();
    }

    if (!local.active) {
      // ---- 거리 적응형 지구본 카메라 설정 ----
      const d = camera.position.length();
      const llc = vec3ToLatLng(_e1.copy(camera.position).normalize());
      const sr = sampler.surfaceRadius(llc.lat, llc.lng);
      let alt = d - sr;
      if (alt < MIN_ALT) {
        camera.position.setLength(sr + MIN_ALT);
        alt = MIN_ALT;
      }
      const tFar = THREE.MathUtils.clamp(alt / 1.1, 0, 1);
      controls.rotateSpeed = 0.052 + 0.5 * Math.pow(tFar, 1.35);
      controls.zoomSpeed = 0.48 + 0.32 * tFar;
      controls.autoRotateSpeed = 0.06 + 0.3 * tFar;
      const near = THREE.MathUtils.clamp(alt * 0.35, 0.004, 0.07);
      if (Math.abs(camera.near - near) > near * 0.06) {
        camera.near = near;
        camera.updateProjectionMatrix();
      }
      const atmoOp = THREE.MathUtils.smoothstep(alt, 0.10, 0.5);
      atmo.material.uniforms.uOpacity.value = atmoOp;
      atmo.visible = atmoOp > 0.01;
      globeMat.normalScale.setScalar(1.1 + 0.3 * (1 - tFar));
      closeUniform.value = 1 - THREE.MathUtils.smoothstep(alt, 0.06, 0.85);

      // 줌 단계 자동 판정 (지구본 모드)
      const fit = fitDistance();
      let cls;
      if (d >= fit * 0.82) cls = 0;
      else if (alt > 0.55) cls = 1;
      else if (alt > 0.07) cls = 2;
      else cls = 3;

      // 충분히 가까워지면 근접 로컬 궤도 모드로 자연 전환 (같은 시점에서 이어짐)
      if (alt < CLOSE_ENTER_ALT && !tween) {
        enterClose(llc.lat, llc.lng);
      }
      if (cls !== lastClassified) {
        lastClassified = cls;
        trees.trunk.visible = cls !== 0;
        trees.foliage.visible = cls !== 0;
        if (!local.active && cls !== currentStep) { currentStep = cls; notifyStep(); }
      }
    } else {
      // 근접 모드: 세부 설정 + 단계 판정
      const camLL = currentLatLng();
      const srCam = sampler.surfaceRadius(camLL.lat, camLL.lng);
      const alt = THREE.MathUtils.clamp(camera.position.length() - srCam, 0.001, 10);
      const R = local.R;
      const tNear = THREE.MathUtils.clamp(R / 0.6, 0, 1);
      const near = THREE.MathUtils.clamp(Math.min(alt * 0.4, R * 0.25), 0.002, 0.05);
      if (Math.abs(camera.near - near) > near * 0.08) {
        camera.near = near;
        camera.updateProjectionMatrix();
      }
      closeUniform.value = THREE.MathUtils.clamp(1.35 - R * 3.2, 0, 1);
      globeMat.normalScale.setScalar(1.35 + 0.25 * (1 - tNear));
      // 근접 모드에서는 대기 글로우 숨김(카메라가 대기권 안쪽)
      atmo.visible = false;
      const cls = R > 0.16 ? 2 : 3;
      if (cls !== lastClassified) {
        lastClassified = cls;
        trees.trunk.visible = true;
        trees.foliage.visible = true;
        if (cls !== currentStep) { currentStep = cls; notifyStep(); }
      }
    }

    // --- 조명 ---
    camQ.copy(camera.quaternion);
    // 어떤 모드에서도 카메라 기준 좌상단 키 라이트(입체 점토 요철이 잘 보이도록)
    keyLight.position.copy(camera.position).add(_e2.copy(keyOff).applyQuaternion(camQ));
    fillLight.position.copy(camera.position).add(_e2.copy(fillOff).applyQuaternion(camQ));
    rimLight.position.copy(camera.position).add(_e2.copy(rimOff).applyQuaternion(camQ));
    keyLight.target.position.set(0, 0, 0); keyLight.target.updateMatrixWorld();
    fillLight.target.position.set(0, 0, 0); fillLight.target.updateMatrixWorld();
    rimLight.target.position.set(0, 0, 0); rimLight.target.updateMatrixWorld();
    atmo.material.uniforms.uSunDir.value.setFromMatrixPosition(keyLight.matrixWorld).normalize();

    // --- 미니어처 업데이트 ---
    for (const man of men) man.update(dt, time);
    updateAirplanes(planes, dt, time);
    if (selectedMan) {
      const r = meshRadius(selectedMan.lat, selectedMan.lng) + 0.0012;
      selRing.position.copy(selectedMan.dir).multiplyScalar(r);
      _e3.set(0, 0, 1);
      selRing.quaternion.setFromUnitVectors(_e3, selectedMan.dir);
      selRing.scale.setScalar(1 + Math.sin(time * 4) * 0.07);
    }
    starMat.uniforms.uTime.value = time;
    renderer.render(scene, camera);
    frameCount++;
    window.__clayFrames = frameCount;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return {
    dom: { canvas, renderer, scene, camera, controls, globe, marker, selRing },
    sampler, men, meshRadius,
    setView, goToStep, resetView, pick, setMarker, selectMan, walkSelected, clearSelection, getState,
    get step() { return currentStep; },
    get selectedMan() { return selectedMan; },
    get autoRotate() { return local.active ? autoRotateOn : controls.autoRotate; },
    setAutoRotate(v) { autoRotateOn = !!v; controls.autoRotate = !!v; },
    latLngToVec3
  };
}
