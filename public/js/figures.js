// EARTH DOMINION — 클레이 미니어처 (졸라맨 · 나무 · 비행기) 생성기
import * as THREE from 'three';

// 플레이어 색상 팔레트 (기본 플레이어 = 빨강)
export const PLAYER_COLORS = [
  { key: 'red', ko: '빨간', hex: '#dc1f1a' },
  { key: 'blue', ko: '파란', hex: '#2b6bdc' },
  { key: 'emerald', ko: '에메랄드', hex: '#1c9f63' },
  { key: 'yellow', ko: '노란', hex: '#e3b01a' },
  { key: 'purple', ko: '보라', hex: '#854cd6' },
  { key: 'orange', ko: '주황', hex: '#e2701c' },
  { key: 'teal', ko: '청록', hex: '#1597a3' },
  { key: 'pink', ko: '분홍', hex: '#dd5396' }
];

// ---------------- 클레이 노멀(요철) 텍스처: 손으로 빚은 듯한 미세 결 ----------------
export function makeClayNormalTexture(size = 256) {
  const rnd = mulberry(99173);
  const H = new Float32Array(size * size);
  const octaves = [[8, 0.55], [16, 0.28], [32, 0.17]];
  for (const [cells, amp] of octaves) {
    const grid = new Float32Array(cells * cells);
    for (let i = 0; i < grid.length; i++) grid[i] = rnd();
    for (let y = 0; y < size; y++) {
      const gy = (y / size) * cells;
      const y0 = Math.floor(gy), fy = gy - y0;
      const sy = fy * fy * (3 - 2 * fy);
      for (let x = 0; x < size; x++) {
        const gx = (x / size) * cells;
        const x0 = Math.floor(gx), fx = gx - x0;
        const sx = fx * fx * (3 - 2 * fx);
        const x1 = (x0 + 1) % cells, y1 = (y0 + 1) % cells;
        const a = grid[(y0 % cells) * cells + (x0 % cells)];
        const b = grid[(y0 % cells) * cells + x1];
        const c = grid[y1 * cells + (x0 % cells)];
        const d = grid[y1 * cells + x1];
        H[y * size + x] += amp * ((a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy);
      }
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const at = (x, y) => H[((y + size) % size) * size + ((x + size) % size)];
  const strength = 2.2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      let nx = -dx, ny = dy, nz = 1;
      const inv = 1 / Math.hypot(nx, ny, nz);
      nx *= inv; ny *= inv; nz *= inv;
      const i = (y * size + x) * 4;
      img.data[i] = Math.round((nx * 0.5 + 0.5) * 255);
      img.data[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      img.data[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function mulberry(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 여러 지오메트리를 하나로 합침 (비인덱스)
function mergeGeos(parts) {
  const list = [];
  let total = 0;
  for (const { geo, matrix } of parts) {
    const g = (geo.index ? geo.toNonIndexed() : geo.clone());
    if (matrix) g.applyMatrix4(matrix);
    list.push(g);
    total += g.attributes.position.count;
  }
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  let o = 0;
  for (const g of list) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array, o * 2);
    o += n;
    g.dispose();
  }
  // 같은 위치의 꼭짓점 노멀을 평균내 부드러운 클레이 표면으로 만든다
  const acc = new Map();
  const keys = new Array(total);
  for (let i = 0; i < total; i++) {
    const k = Math.round(pos[i * 3] * 2000) + ',' + Math.round(pos[i * 3 + 1] * 2000) + ',' + Math.round(pos[i * 3 + 2] * 2000);
    keys[i] = k;
    let a = acc.get(k);
    if (!a) { a = [0, 0, 0]; acc.set(k, a); }
    a[0] += nor[i * 3]; a[1] += nor[i * 3 + 1]; a[2] += nor[i * 3 + 2];
  }
  for (let i = 0; i < total; i++) {
    const a = acc.get(keys[i]);
    const inv = 1 / (Math.hypot(a[0], a[1], a[2]) || 1);
    nor[i * 3] = a[0] * inv; nor[i * 3 + 1] = a[1] * inv; nor[i * 3 + 2] = a[2] * inv;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

function mat4(pos = [0, 0, 0], rot = [0, 0, 0], scl = [1, 1, 1]) {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2]));
  m.compose(new THREE.Vector3(...pos), q, new THREE.Vector3(...scl));
  return m;
}

function clayMaterial(colorHex, clayNormal, normalStrength = 0.5, roughness = 0.86) {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex),
    roughness,
    metalness: 0,
    normalMap: clayNormal,
    normalScale: new THREE.Vector2(normalStrength, normalStrength)
  });
}

// ---------------- 클레이 졸라맨 ----------------
// 단위 키 1.0 (발바닥 y=0, 정면 +Z). usrScale = H / 1.016
export function createStickman({ colorHex, clayNormal, unitHeight }) {
  const mat = clayMaterial(colorHex, clayNormal, 0.42, 0.84);
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const sphere = (r, ws = 14, hs = 10) => new THREE.SphereGeometry(r, ws, hs);

  const head = new THREE.Mesh(sphere(0.168, 18, 14), mat);
  head.position.set(0, 0.848, 0);
  head.scale.set(1, 1.03, 1);
  body.add(head);

  const torso = new THREE.Mesh(sphere(1, 16, 12), mat);
  torso.position.set(0, 0.56, 0);
  torso.scale.set(0.118, 0.172, 0.125);
  body.add(torso);

  // 팔: 어깨 피벗, 바깥으로 살짝 벌린 기본 자세
  function makeArm(side) {
    const g = new THREE.Group();
    g.position.set(0.105 * side, 0.665, 0);
    g.rotation.z = -0.34 * side;
    const cap = new THREE.Mesh(new THREE.CapsuleGeometry(0.043, 0.19, 4, 8), mat);
    cap.position.set(0, -0.125, 0);
    g.add(cap);
    const hand = new THREE.Mesh(sphere(0.064, 12, 9), mat);
    hand.position.set(0, -0.262, 0);
    g.add(hand);
    body.add(g);
    return g;
  }
  const armL = makeArm(1);
  const armR = makeArm(-1);

  // 다리: 엉덩이 피벗
  function makeLeg(side) {
    const g = new THREE.Group();
    g.position.set(0.06 * side, 0.43, 0);
    const cap = new THREE.Mesh(new THREE.CapsuleGeometry(0.049, 0.24, 4, 8), mat);
    cap.position.set(0, -0.165, 0);
    g.add(cap);
    const foot = new THREE.Mesh(sphere(1, 12, 9), mat);
    foot.position.set(0, -0.368, 0.05);
    foot.scale.set(0.068, 0.05, 0.12);
    g.add(foot);
    body.add(g);
    return g;
  }
  const legL = makeLeg(1);
  const legR = makeLeg(-1);

  root.scale.setScalar(unitHeight / 1.016);

  return { root, body, head, torso, armL, armR, legL, legR, mat, colorHex };
}

// 졸라맨 포즈 애니메이션 (walk: 0..1, phase: 걷기 위상, t: 초, swim: 0..1 수영, work: 0..1 도끼질·곡괭이질·망치질)
export function poseStickman(m, { walk = 0, phase = 0, t = 0, seed = 0, swim = 0, work = 0 }) {
  const s = Math.sin(phase), c = Math.sin(phase + Math.PI);
  const breathe = Math.sin(t * 2.0 + seed * 6.2831);
  const idleSway = Math.sin(t * 1.25 + seed * 4.7);
  m.legL.rotation.x = s * 0.62 * walk;
  m.legR.rotation.x = c * 0.62 * walk;
  m.armL.rotation.x = c * 0.55 * walk + idleSway * 0.05 * (1 - walk);
  m.armR.rotation.x = s * 0.55 * walk - idleSway * 0.05 * (1 - walk);
  m.armL.rotation.z = -0.34 - 0.06 * walk;
  m.armR.rotation.z = 0.34 + 0.06 * walk;
  m.body.position.y = walk * Math.abs(Math.sin(phase)) * 0.034 + (1 - walk) * breathe * 0.006;
  m.body.rotation.x = walk * 0.085 + breathe * 0.012 * (1 - walk);
  m.body.rotation.z = walk * s * 0.035;
  m.head.rotation.x = -walk * 0.05;
  const bs = 1 + (1 - walk) * breathe * 0.022;
  m.torso.scale.set(0.118, 0.172 * bs, 0.125);
  if (work > 0.01) {
    // 채집/건설: 도끼·곡괭이·망치를 두 손으로 들어 올렸다가 내려치는 동작
    const lerp = (a, b, k) => a + (b - a) * k;
    const swing = Math.sin(phase * 2);
    const chop = -1.55 + swing * 0.95;
    m.armR.rotation.x = lerp(m.armR.rotation.x, chop, work);
    m.armL.rotation.x = lerp(m.armL.rotation.x, chop + 0.35, work);
    m.armR.rotation.z = lerp(m.armR.rotation.z, 0.12, work);
    m.armL.rotation.z = lerp(m.armL.rotation.z, -0.12, work);
    m.body.rotation.x = lerp(m.body.rotation.x, 0.16 + Math.max(0, -swing) * 0.14, work);
    m.body.position.y = lerp(m.body.position.y, -Math.abs(swing) * 0.02, work);
    m.legL.rotation.x = lerp(m.legL.rotation.x, 0.18, work);
    m.legR.rotation.x = lerp(m.legR.rotation.x, -0.22, work);
  }
  if (swim > 0.01) {
    // 수영: 팔은 물을 휘젓고 다리는 차며 몸을 수평으로
    const lerp = (a, b, k) => a + (b - a) * k;
    const s1 = Math.sin(phase * 1.5), s2 = Math.cos(phase * 1.5);
    m.armL.rotation.x = lerp(m.armL.rotation.x, s1 * 1.55 - 0.35, swim);
    m.armR.rotation.x = lerp(m.armR.rotation.x, s2 * 1.55 - 0.35, swim);
    m.armL.rotation.z = lerp(m.armL.rotation.z, -0.86, swim);
    m.armR.rotation.z = lerp(m.armR.rotation.z, 0.86, swim);
    m.legL.rotation.x = lerp(m.legL.rotation.x, Math.sin(phase * 2.1) * 0.52, swim);
    m.legR.rotation.x = lerp(m.legR.rotation.x, -Math.sin(phase * 2.1) * 0.52, swim);
    m.body.rotation.x = lerp(m.body.rotation.x, 0.12, swim);
    m.body.position.y = lerp(m.body.position.y, 0.02, swim);
  }
}

// ---------------- 클레이 나무 (인스턴싱용 지오메트리, 단위 키 1.0) ----------------
export function createTreeGeometries() {
  const trunk = new THREE.CylinderGeometry(0.05, 0.085, 0.42, 6, 1);
  trunk.translate(0, 0.21, 0);

  const foliage = mergeGeos([
    { geo: new THREE.IcosahedronGeometry(0.30, 1), matrix: mat4([0, 0.60, 0], [0, 0.3, 0], [1, 0.92, 1]) },
    { geo: new THREE.IcosahedronGeometry(0.215, 1), matrix: mat4([0.12, 0.80, 0.03], [0.3, 0.8, 0], [1, 0.95, 1]) },
    { geo: new THREE.IcosahedronGeometry(0.185, 1), matrix: mat4([-0.11, 0.86, -0.03], [0.5, 0.2, 0.4], [1, 0.95, 1]) },
    { geo: new THREE.IcosahedronGeometry(0.15, 1), matrix: mat4([0.01, 0.95, 0.02], [0, 0, 0], [1, 1, 1]) }
  ]);
  return { trunk, foliage };
}

// ---------------- 클레이 비행기 (정면 +Z, 날개폭 ≈ 1.08 단위) ----------------
export function createAirplane({ bodyHex, wingHex, accentHex, clayNormal }) {
  const g = new THREE.Group();
  const bodyMat = clayMaterial(bodyHex, clayNormal, 0.4, 0.8);
  const wingMat = clayMaterial(wingHex, clayNormal, 0.45, 0.82);
  const accentMat = clayMaterial(accentHex, clayNormal, 0.4, 0.85);

  const blob = (r, ws = 14, hs = 10) => new THREE.SphereGeometry(r, ws, hs);

  // 동체: 캡슐 + 꼬리 테이퍼
  const fuse = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.56, 5, 12), bodyMat);
  fuse.rotation.x = Math.PI / 2;
  fuse.position.set(0, 0, 0.02);
  g.add(fuse);
  const nose = new THREE.Mesh(blob(0.086, 14, 10), bodyMat);
  nose.position.set(0, 0, 0.36);
  g.add(nose);
  const tailCone = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.026, 0.30, 10), bodyMat);
  tailCone.rotation.x = Math.PI / 2;
  tailCone.position.set(0, 0.012, -0.40);
  g.add(tailCone);

  // 주익 (둥근 점토 판)
  const wing = new THREE.Mesh(blob(1, 20, 10), wingMat);
  wing.scale.set(0.56, 0.022, 0.155);
  wing.position.set(0, -0.008, 0.05);
  wing.rotation.y = 0.06;
  g.add(wing);
  // 날개 끝 윙렛
  for (const side of [-1, 1]) {
    const tip = new THREE.Mesh(blob(1, 12, 8), accentMat);
    tip.scale.set(0.02, 0.06, 0.09);
    tip.position.set(0.55 * side, 0.03, 0.03);
    g.add(tip);
  }
  // 꼬리 날개
  const hTail = new THREE.Mesh(blob(1, 16, 8), wingMat);
  hTail.scale.set(0.21, 0.016, 0.085);
  hTail.position.set(0, 0.025, -0.50);
  g.add(hTail);
  const vTail = new THREE.Mesh(blob(1, 14, 8), accentMat);
  vTail.scale.set(0.017, 0.145, 0.095);
  vTail.position.set(0, 0.115, -0.51);
  g.add(vTail);
  // 조종석 캐노피
  const canopy = new THREE.Mesh(blob(1, 12, 8), accentMat);
  canopy.scale.set(0.06, 0.055, 0.13);
  canopy.position.set(0, 0.082, 0.12);
  g.add(canopy);
  // 프로펠러
  const prop = new THREE.Group();
  prop.position.set(0, 0, 0.455);
  const hub = new THREE.Mesh(blob(0.032, 10, 8), accentMat);
  prop.add(hub);
  for (const a of [0, Math.PI / 2]) {
    const blade = new THREE.Mesh(blob(1, 10, 6), accentMat);
    blade.scale.set(0.014, 0.19, 0.028);
    blade.rotation.z = a;
    prop.add(blade);
  }
  g.add(prop);

  return { group: g, prop };
}

export { mulberry };
