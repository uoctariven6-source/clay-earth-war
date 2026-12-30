// EARTH DOMINION — 월드 공용 키트: 하늘 돔 · 클레이 바다 · 구름 · 지형 피킹 · 궤도 카메라 리그
import * as THREE from 'three';

export const easeInOutCubic = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
export const easeOutCubic = (k) => 1 - Math.pow(1 - k, 3);
export const easeInCubic = (k) => k * k * k;
export const easeInOutQuad = (k) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2);

// 바람에 흔들리는 나무 셰이더 (InstancedMesh 정점 흔들림)
export function addSway(mat, timeUniform, amp, speed, key) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = timeUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n        {\n          float ph = float(gl_InstanceID) * 1.713;\n          float hh = clamp(position.y, 0.0, 1.2);\n          float sw = sin(uTime * ${speed.toFixed(2)} + ph) * 0.68 + sin(uTime * ${(speed * 2.13).toFixed(2)} + ph * 1.7) * 0.32;\n          transformed.x += sw * ${amp.toFixed(3)} * hh * hh;\n          transformed.z += cos(uTime * ${(speed * 0.83).toFixed(2)} + ph * 1.3) * ${(amp * 0.6).toFixed(3)} * hh * hh;\n        }`);
  };
  mat.customProgramCacheKey = () => 'sway-' + key;
}

// 선택 지점 표식 (십자선 고리 스프라이트)
export function makeMarkerTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 4;
  g.beginPath(); g.arc(64, 64, 34, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = 'rgba(127,182,255,0.95)'; g.lineWidth = 2.5;
  g.beginPath(); g.arc(64, 64, 46, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 3;
  for (const [x1, y1, x2, y2] of [[64, 12, 64, 26], [64, 102, 64, 116], [12, 64, 26, 64], [102, 64, 116, 64]]) {
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
  }
  g.fillStyle = '#ffffff'; g.beginPath(); g.arc(64, 64, 4, 0, Math.PI * 2); g.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------
// 텍스트 라벨 스프라이트 텍스처 (자원 노드 이름 · 상태 · 공사 진행률)
// ---------------------------------------------------------------------------
const _labelCache = new Map();
export function makeLabelTexture(text, { color = '#eef3fb', dot = null, bg = 'rgba(8,12,22,0.82)', border = 'rgba(255,255,255,0.35)', fontSize = 46 } = {}) {
  const key = [text, color, dot, bg, border, fontSize].join('|');
  const hit = _labelCache.get(key);
  if (hit) return hit;
  const mc = document.createElement('canvas');
  const mctx = mc.getContext('2d');
  const font = `700 ${fontSize}px "Noto Sans KR", "Noto Sans CJK KR", "Malgun Gothic", sans-serif`;
  mctx.font = font;
  const tw = Math.ceil(mctx.measureText(text).width);
  const dotW = dot ? fontSize + 10 : 0;
  const pad = Math.round(fontSize * 0.55);
  const w = Math.min(1200, tw + pad * 2 + dotW);
  const h = Math.round(fontSize * 1.9);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  const r = Math.round(h * 0.28);
  g.beginPath();
  g.moveTo(4 + r, 4); g.lineTo(w - 4 - r, 4); g.quadraticCurveTo(w - 4, 4, w - 4, 4 + r);
  g.lineTo(w - 4, h - 4 - r); g.quadraticCurveTo(w - 4, h - 4, w - 4 - r, h - 4);
  g.lineTo(4 + r, h - 4); g.quadraticCurveTo(4, h - 4, 4, h - 4 - r);
  g.lineTo(4, 4 + r); g.quadraticCurveTo(4, 4, 4 + r, 4); g.closePath();
  g.fillStyle = bg; g.fill();
  g.lineWidth = 3; g.strokeStyle = border; g.stroke();
  let tx = pad;
  if (dot) {
    g.beginPath(); g.arc(pad + fontSize * 0.46, h / 2, fontSize * 0.34, 0, Math.PI * 2);
    g.fillStyle = dot; g.fill(); g.lineWidth = 3; g.strokeStyle = 'rgba(255,255,255,0.7)'; g.stroke();
    tx = pad + dotW;
  }
  g.fillStyle = color; g.font = font; g.textBaseline = 'middle'; g.textAlign = 'left';
  g.fillText(text, tx, h / 2 + 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  const out = { tex, aspect: w / h };
  _labelCache.set(key, out);
  return out;
}
export function makeLabelSprite(text, opts = {}, height = 0.5) {
  const { tex, aspect } = makeLabelTexture(text, opts);
  // sizeAttenuation=false → 거리와 관계없이 화면에서 같은 크기(가독성 유지, 가까이서 거대해지지 않음)
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true, depthWrite: false, toneMapped: false, sizeAttenuation: false }));
  sp.scale.set(height * aspect, height, 1);
  sp.renderOrder = 6;
  return sp;
}

// ---------------------------------------------------------------------------
// 하늘 돔 (점토 세상의 푸른 하늘 + 태양)
// ---------------------------------------------------------------------------
export function createSkyDome({ radius = 1200, top = '#3f7bd0', horizon = '#d7e9f6', sunDir, sunColor = '#fff4dc' }) {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTop: { value: new THREE.Color(top) },
      uHorizon: { value: new THREE.Color(horizon) },
      uSunDir: { value: sunDir.clone().normalize() },
      uSunColor: { value: new THREE.Color(sunColor) }
    },
    vertexShader: /* glsl */`
      varying vec3 vWorld;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uSunDir; uniform vec3 uSunColor;
      varying vec3 vWorld;
      void main() {
        vec3 dir = normalize(vWorld - cameraPosition);
        float h = dir.y;
        float t = pow(clamp(h, 0.0, 1.0), 0.55);
        vec3 col = mix(uHorizon, uTop, t);
        col = mix(col, uHorizon * 0.82, clamp(-h * 4.0, 0.0, 1.0));
        float sd = max(dot(dir, uSunDir), 0.0);
        col += uSunColor * (pow(sd, 800.0) * 2.2 + pow(sd, 24.0) * 0.35 + pow(sd, 4.0) * 0.10);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide, depthWrite: false, fog: false
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 16), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  mesh.name = 'sky';
  return mesh;
}

// ---------------------------------------------------------------------------
// 클레이 바다 (출렁이는 3D 파도 + 해안 포말)
// ---------------------------------------------------------------------------
export function createWater({ field, extent, segments = 150, wavelength = 9, amp = 0.32, speed = 1, deep = '#2a64ae', shallow = '#74b4d8', foam = '#f2f8fb', fogColor = '#cfe3f5', fogNear = 120, fogFar = 340, skyColor = '#8ec4ee', spec = 0.32 }) {
  const half = extent / 2;
  const n = segments + 1;
  const pos = new Float32Array(n * n * 3);
  const depth = new Float32Array(n * n);
  const step = extent / segments;
  const inside = field ? field.halfSize : 0;
  for (let j = 0; j < n; j++) {
    const z = -half + j * step;
    for (let i = 0; i < n; i++) {
      const x = -half + i * step;
      const idx = j * n + i;
      const curvY = field && field.curv ? -field.curv * (x * x + z * z) : 0;
      pos[idx * 3] = x; pos[idx * 3 + 1] = curvY; pos[idx * 3 + 2] = z;
      let d = 6;
      if (field) {
        if (Math.abs(x) <= inside && Math.abs(z) <= inside) d = Math.min(6, field.depthAt(x, z));
        else d = 6;
      }
      depth[idx] = d;
    }
  }
  const index = new Uint32Array(segments * segments * 6);
  let k = 0;
  for (let j = 0; j < segments; j++) for (let i = 0; i < segments; i++) {
    const a = j * n + i, b = a + 1, d = a + n, e = d + 1;
    index[k++] = a; index[k++] = d; index[k++] = b; index[k++] = b; index[k++] = d; index[k++] = e;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aDepth', new THREE.BufferAttribute(depth, 1));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.computeBoundingSphere();

  const sunDir = new THREE.Vector3(-0.48, 0.74, 0.46).normalize();
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uAmp: { value: amp },
      uFreq: { value: 1 / wavelength },
      uSpeed: { value: speed },
      uDeep: { value: new THREE.Color(deep) },
      uShallow: { value: new THREE.Color(shallow) },
      uFoam: { value: new THREE.Color(foam) },
      uSunDir: { value: sunDir },
      uSkyColor: { value: new THREE.Color(skyColor) },
      uFogColor: { value: new THREE.Color(fogColor) },
      uFogNear: { value: fogNear },
      uFogFar: { value: fogFar },
      uSpec: { value: spec }
    },
    vertexShader: /* glsl */`
      attribute float aDepth;
      uniform float uTime; uniform float uAmp; uniform float uFreq; uniform float uSpeed;
      varying float vDepth; varying vec3 vWorld; varying float vH;
      float waveH(vec2 p, float t) {
        vec2 q = p * uFreq;
        t *= uSpeed;
        float h = sin(q.x * 1.0 + q.y * 0.55 + t * 1.1) * 0.55;
        h += sin(q.x * -0.72 + q.y * 1.31 + t * 1.45) * 0.30;
        h += sin(q.x * 1.86 + q.y * -1.12 + t * 2.05) * 0.15;
        h += sin(q.x * 3.1 + q.y * 2.3 - t * 2.6) * 0.06;
        return h;
      }
      void main() {
        vec3 p = position;
        float shore = smoothstep(0.0, 1.3, aDepth);
        float h = waveH(p.xz, uTime);
        p.y += h * uAmp * (0.28 + 0.72 * shore);
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorld = wp.xyz; vDepth = aDepth; vH = h;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform float uAmp; uniform float uFreq; uniform float uSpeed;
      uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uFoam; uniform vec3 uSunDir;
      uniform vec3 uSkyColor; uniform vec3 uFogColor; uniform float uFogNear; uniform float uFogFar; uniform float uSpec;
      varying float vDepth; varying vec3 vWorld; varying float vH;
      float waveH(vec2 p, float t) {
        vec2 q = p * uFreq;
        t *= uSpeed;
        float h = sin(q.x * 1.0 + q.y * 0.55 + t * 1.1) * 0.55;
        h += sin(q.x * -0.72 + q.y * 1.31 + t * 1.45) * 0.30;
        h += sin(q.x * 1.86 + q.y * -1.12 + t * 2.05) * 0.15;
        h += sin(q.x * 3.1 + q.y * 2.3 - t * 2.6) * 0.06;
        return h;
      }
      void main() {
        vec2 p = vWorld.xz;
        float e = 0.05 / uFreq;
        float h0 = waveH(p, uTime);
        float hx = waveH(p + vec2(e, 0.0), uTime);
        float hz = waveH(p + vec2(0.0, e), uTime);
        float kx = -(hx - h0) / e * uAmp * 2.0;
        float kz = -(hz - h0) / e * uAmp * 2.0;
        // 잔물결
        kx += sin(p.x * 0.42 + p.y * 0.31 + uTime * 1.3) * 0.022 + sin(p.x * 0.9 - p.y * 0.7 + uTime * 1.9) * 0.010;
        kz += cos(p.x * 0.35 - p.y * 0.47 + uTime * 1.2) * 0.022 + cos(p.x * 0.8 + p.y * 0.9 + uTime * 1.7) * 0.010;
        vec3 n = normalize(vec3(kx, 1.0, kz));
        vec3 V = normalize(cameraPosition - vWorld);
        vec3 L = normalize(uSunDir);
        float diff = max(dot(n, L), 0.0);
        float amb = 0.52 + 0.22 * n.y;
        vec3 base = mix(uShallow, uDeep, clamp(vDepth / 3.0, 0.0, 1.0));
        vec3 col = base * (amb + diff * 0.62);
        vec3 Hv = normalize(L + V);
        col += vec3(pow(max(dot(n, Hv), 0.0), 64.0) * uSpec);
        float fres = pow(1.0 - max(dot(n, V), 0.0), 3.0);
        col = mix(col, uSkyColor, fres * 0.32);
        float shoreFoam = 1.0 - smoothstep(0.02, 0.40 + 0.12 * sin(uTime * 1.6 + vWorld.x * 1.3 + vWorld.z * 1.1), vDepth);
        float crest = smoothstep(0.70, 1.0, vH) * 0.35;
        float fm = clamp(shoreFoam * 0.92 + crest, 0.0, 1.0);
        col = mix(col, uFoam, fm * (0.5 + 0.5 * diff));
        float dist = length(vWorld - cameraPosition);
        col = mix(col, uFogColor, smoothstep(uFogNear, uFogFar, dist));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'water';
  mesh.frustumCulled = false;
  mesh.userData.setTime = (t) => { mat.uniforms.uTime.value = t; };
  return mesh;
}

// ---------------------------------------------------------------------------
// 떠다니는 클레이 구름
// ---------------------------------------------------------------------------
export function createClayClouds(scene, { count = 6, span = 140, altitude = 46, scale = 7, seed = 5, wind = 0.6 }) {
  const clouds = [];
  const mats = [
    new THREE.MeshStandardMaterial({ color: '#f4f8fc', roughness: 1, metalness: 0, transparent: true, opacity: 0.92 }),
    new THREE.MeshStandardMaterial({ color: '#e3eef8', roughness: 1, metalness: 0, transparent: true, opacity: 0.9 })
  ];
  let a = seed >>> 0;
  const rnd = () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const baseGeo = new THREE.IcosahedronGeometry(1, 2);
  for (let i = 0; i < count; i++) {
    const g = new THREE.Group();
    const puffs = 3 + Math.floor(rnd() * 3);
    for (let j = 0; j < puffs; j++) {
      const m = new THREE.Mesh(baseGeo, mats[j % 2]);
      m.scale.set((1.1 + rnd() * 0.9), (0.48 + rnd() * 0.2), (0.8 + rnd() * 0.5));
      m.position.set((j - puffs / 2) * 1.15 + rnd() * 0.4, rnd() * 0.25, rnd() * 0.5 - 0.25);
      g.add(m);
    }
    g.scale.setScalar(scale * (0.7 + rnd() * 0.6));
    g.position.set((rnd() * 2 - 1) * span, altitude + rnd() * altitude * 0.35, (rnd() * 2 - 1) * span);
    scene.add(g);
    clouds.push({ g, speed: wind * (0.5 + rnd() * 0.8), phase: rnd() * 6.28 });
  }
  return {
    update(dt, t) {
      for (const c of clouds) {
        c.g.position.x += c.speed * dt;
        if (c.g.position.x > span * 1.25) c.g.position.x = -span * 1.25;
        c.g.position.y += Math.sin(t * 0.3 + c.phase) * dt * 0.15;
      }
    },
    dispose() { for (const c of clouds) scene.remove(c.g); baseGeo.dispose(); mats.forEach((m) => m.dispose()); }
  };
}

// ---------------------------------------------------------------------------
// 지형 레이캐스트 (높이 함수와 광선의 교차를 마칭 + 이분법으로)
// ---------------------------------------------------------------------------
const _ray = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
export function pickTerrain(field, camera, clientX, clientY, rect) {
  _ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  _ray.setFromCamera(_ndc, camera);
  const o = _ray.ray.origin, d = _ray.ray.direction;
  const H = field.halfSize;
  // xz 박스 slab
  let t0 = 0, t1 = 1e6;
  for (const axis of ['x', 'z']) {
    const oo = o[axis], dd = d[axis];
    if (Math.abs(dd) < 1e-8) { if (oo < -H || oo > H) return null; continue; }
    let a = (-H - oo) / dd, b = (H - oo) / dd;
    if (a > b) { const tmp = a; a = b; b = tmp; }
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
    if (t0 > t1) return null;
  }
  if (t1 <= 0) return null;
  const steps = 200;
  const dt = (t1 - t0) / steps;
  let prevT = t0;
  let prevF = (o.y + d.y * prevT) - field.heightAt(o.x + d.x * prevT, o.z + d.z * prevT);
  if (prevF <= 0) {
    // 시작점이 이미 지형 아래 (카메라가 지면에 매우 가까울 때)
    const x = o.x + d.x * t0, z = o.z + d.z * t0;
    return { x, z, y: field.heightAt(x, z), water: field.isWater(x, z) };
  }
  for (let i = 1; i <= steps; i++) {
    const t = t0 + dt * i;
    const x = o.x + d.x * t, z = o.z + d.z * t;
    const f = (o.y + d.y * t) - field.heightAt(x, z);
    if (f <= 0) {
      let lo = prevT, hi = t;
      for (let k = 0; k < 24; k++) {
        const mid = (lo + hi) * 0.5;
        const mx = o.x + d.x * mid, mz = o.z + d.z * mid;
        const fm = (o.y + d.y * mid) - field.heightAt(mx, mz);
        if (fm > 0) lo = mid; else hi = mid;
      }
      const tt = (lo + hi) * 0.5;
      const px = o.x + d.x * tt, pz = o.z + d.z * tt;
      return { x: px, z: pz, y: field.heightAt(px, pz), water: field.isWater(px, pz) };
    }
    prevT = t; prevF = f;
  }
  return null;
}

// ---------------------------------------------------------------------------
// 궤도 카메라 리그 (드래그 회전 · 핀치/휠 줌 · 두 손가락/Shift 드래그 팬)
// ---------------------------------------------------------------------------
export function createOrbitRig(canvas, opts) {
  const {
    minDist = 4, maxDist = 140, minEl = 8, maxEl = 82, azSens = 0.24, elSens = 0.16,
    focusY, panLimit = 30, autoSpeed = 4, lift = 0.5,
    // v2.2.0 — 2·3차 월드 조작: 한 손가락(좌클릭) 드래그 = 드론 팬, 두 손가락(우클릭/Shift) = 궤도 회전 + 핀치 줌
    panOneFinger = false
  } = opts;
  const rig = {
    enabled: false, autoRotate: false,
    focus: { x: 0, z: 0 }, dist: 30, az: 180, el: 30,
    tween: null, pointers: new Map(), pinchPrev: 0, centroidPrev: null, anglePrev: 0, panning: false,
    boxBlocked: false, ignored: new Set(), userMoved: false, panOneFinger
  };
  const clampFocus = () => {
    rig.focus.x = Math.max(-panLimit, Math.min(panLimit, rig.focus.x));
    rig.focus.z = Math.max(-panLimit, Math.min(panLimit, rig.focus.z));
  };
  rig.setPose = (p) => {
    if (p.focus) { rig.focus.x = p.focus.x; rig.focus.z = p.focus.z; }
    if (p.dist != null) rig.dist = p.dist;
    if (p.az != null) rig.az = p.az;
    if (p.el != null) rig.el = p.el;
    rig.tween = null;
    clampFocus();
  };
  rig.tweenTo = ({ focus, dist, az, el, duration = 800, easing = easeInOutCubic, onDone }) => {
    const target = {
      x: focus ? focus.x : rig.focus.x, z: focus ? focus.z : rig.focus.z,
      dist: dist != null ? dist : rig.dist, az: az != null ? az : rig.az, el: el != null ? el : rig.el
    };
    if (target.az - rig.az > 180) target.az -= 360;
    if (target.az - rig.az < -180) target.az += 360;
    rig.tween = {
      fx: rig.focus.x, fz: rig.focus.z, d: rig.dist, az: rig.az, el: rig.el,
      tx: Math.max(-panLimit, Math.min(panLimit, target.x)), tz: Math.max(-panLimit, Math.min(panLimit, target.z)), td: target.dist, taz: target.az, tel: target.el,
      t0: performance.now(), duration, easing, onDone
    };
  };
  rig.update = (dt) => {
    if (rig.tween) {
      const tw = rig.tween;
      const k = Math.min(1, (performance.now() - tw.t0) / tw.duration);
      const e = tw.easing(k);
      rig.focus.x = tw.fx + (tw.tx - tw.fx) * e;
      rig.focus.z = tw.fz + (tw.tz - tw.fz) * e;
      rig.dist = tw.d + (tw.td - tw.d) * e;
      rig.az = tw.az + (tw.taz - tw.az) * e;
      rig.el = tw.el + (tw.tel - tw.el) * e;
      if (k >= 1) { const cb = tw.onDone; rig.tween = null; if (cb) cb(); }
    } else if (rig.autoRotate && rig.enabled) {
      rig.az += autoSpeed * dt;
    }
    clampFocus();
  };
  rig.apply = (camera) => {
    const azr = rig.az * Math.PI / 180, elr = rig.el * Math.PI / 180;
    const gy = focusY ? focusY(rig.focus.x, rig.focus.z) : 0;
    const fy = gy + lift;
    camera.position.set(
      rig.focus.x + Math.sin(azr) * Math.cos(elr) * rig.dist,
      fy + Math.sin(elr) * rig.dist,
      rig.focus.z + Math.cos(azr) * Math.cos(elr) * rig.dist
    );
    camera.up.set(0, 1, 0);
    camera.lookAt(rig.focus.x, fy, rig.focus.z);
  };
  rig.panBy = (dx, dy) => {
    const azr = rig.az * Math.PI / 180;
    const rightX = Math.cos(azr), rightZ = -Math.sin(azr);
    const fwdX = -Math.sin(azr), fwdZ = -Math.cos(azr);
    const k = rig.dist * 0.0017;
    rig.focus.x += (-dx * rightX + dy * fwdX) * k;
    rig.focus.z += (-dx * rightZ + dy * fwdZ) * k;
    clampFocus();
    rig.userMoved = true;
    rig.tween = null;
  };
  // v2.3.0 — 수평 회전 부호: 손가락/마우스를 오른쪽으로 움직이면 화면(세계)이 오른쪽으로 회전한다
  rig.orbitBy = (dx, dy) => {
    rig.tween = null;
    rig.az += dx * azSens;
    rig.el = Math.max(minEl, Math.min(maxEl, rig.el + dy * elSens));
    rig.userMoved = true;
  };
  // 롱프레스 박스 선택이 시작되면 해당 포인터의 드래그를 카메라 조작에서 제외
  rig.abortPointer = (id) => {
    rig.ignored.add(id);
    rig.pointers.delete(id);
    if (rig.pointers.size === 0) { rig.pinchPrev = 0; rig.centroidPrev = null; }
  };
  // --- 입력 ---
  function onDown(e) {
    if (!rig.enabled) return;
    if (rig.boxBlocked) return;
    // v2.3.0 — 포인터 캡처: 드래그가 HUD/시트 위에서 끝나도 pointerup 을 놓치지 않는다(카메라가 계속 밀리던 문제)
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    rig.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (rig.pointers.size === 1) rig.panning = null;
    rig.pinchPrev = 0; rig.centroidPrev = null; rig.anglePrev = 0;
  }
  function onMove(e) {
    if (!rig.enabled || rig.ignored.has(e.pointerId)) return;
    const p = rig.pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (rig.boxBlocked) return;
    if (rig.pointers.size === 1) {
      const rotateBtn = (e.buttons & 2) !== 0 || e.shiftKey;
      if (panOneFinger) {
        // 새 방식: 한 손가락/좌클릭 드래그 = 드론 팬, 우클릭/Shift+드래그 = 화면 회전
        if (rotateBtn) rig.orbitBy(dx, dy);
        else if (dx || dy) rig.panBy(dx, dy);
      } else {
        if (rotateBtn) rig.panBy(dx, dy);
        else rig.orbitBy(dx, dy);
      }
    } else if (rig.pointers.size === 2) {
      const [a, b] = [...rig.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      if (panOneFinger) {
        // 두 손가락: 각도 변화 + 평행 이동으로 궤도 회전, 거리 변화로 핀치 줌
        if (rig.pinchPrev && d > 4) {
          rig.tween = null;
          rig.dist = Math.max(minDist, Math.min(maxDist, rig.dist * rig.pinchPrev / d));
          rig.userMoved = true;
        }
        if (rig.centroidPrev) {
          const mdx = cx - rig.centroidPrev.x, mdy = cy - rig.centroidPrev.y;
          let da = ang - rig.anglePrev;
          while (da > Math.PI) da -= Math.PI * 2;
          while (da < -Math.PI) da += Math.PI * 2;
          rig.tween = null;
          // v2.3.0 — 두 손가락을 오른쪽으로 돌리면 오른쪽 회전(손 방향과 같은 부호)
          rig.az += (da * 180 / Math.PI) * 0.9;
          rig.az += mdx * azSens * 0.55;
          rig.el = Math.max(minEl, Math.min(maxEl, rig.el + mdy * elSens * 0.55));
          rig.userMoved = true;
        }
        rig.pinchPrev = d; rig.centroidPrev = { x: cx, y: cy }; rig.anglePrev = ang;
      } else {
        if (rig.pinchPrev && d > 4) {
          rig.tween = null;
          rig.dist = Math.max(minDist, Math.min(maxDist, rig.dist * rig.pinchPrev / d));
        }
        if (rig.centroidPrev) rig.panBy(cx - rig.centroidPrev.x, cy - rig.centroidPrev.y);
        rig.pinchPrev = d; rig.centroidPrev = { x: cx, y: cy };
      }
    }
  }
  function onUp(e) {
    rig.ignored.delete(e.pointerId);
    try { if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId); } catch (_) {}
    rig.pointers.delete(e.pointerId);
    if (rig.pointers.size < 2) { rig.pinchPrev = 0; rig.centroidPrev = null; rig.anglePrev = 0; }
    if (rig.pointers.size === 0) rig.panning = null;
  }
  function onWheel(e) {
    if (!rig.enabled) return;
    e.preventDefault();
    rig.tween = null;
    rig.dist = Math.max(minDist, Math.min(maxDist, rig.dist * Math.exp(e.deltaY * 0.0011)));
    rig.userMoved = true;
  }
  function onCtx(e) { if (rig.enabled) e.preventDefault(); }
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', onCtx);
  rig.dispose = () => {
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onUp);
    canvas.removeEventListener('wheel', onWheel);
    canvas.removeEventListener('contextmenu', onCtx);
  };
  return rig;
}
