// EARTH DOMINION — 지구 데이터 샘플러 + 지역/미니어처 지형 필드 + 지형 메시 생성
// 2차·3차 확대는 전체 지구 텍스처를 확대해 쓰지 않고, 실제 지형/바이옴 데이터를 샘플링해
// 그 지역 전용의 절차적 클레이 지형을 매번 새로 빚는다.
import * as THREE from 'three';
import { makeNoise, mulberry32 } from './noise.js';
import { ringsContain } from './zonegeom.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;
export const srgbToLinear = (c) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
};

export function createEarthSampler(imgs, { fine = true } = {}) {
  const HW = 2048, HH = 1024;
  const hc = document.createElement('canvas'); hc.width = HW; hc.height = HH;
  const hctx = hc.getContext('2d', { willReadFrequently: true });
  hctx.drawImage(imgs.height, 0, 0, HW, HH);
  const hData = hctx.getImageData(0, 0, HW, HH).data;

  const CW = fine ? 2048 : 1024, CH = fine ? 1024 : 512;
  const cc = document.createElement('canvas'); cc.width = CW; cc.height = CH;
  const cctx = cc.getContext('2d', { willReadFrequently: true });
  cctx.drawImage(imgs.color, 0, 0, CW, CH);
  const cData = cctx.getImageData(0, 0, CW, CH).data;

  function sampleInto(lat, lng, out) {
    const la = clamp(lat, -89.9, 89.9);
    let lon = ((lng + 180) % 360 + 360) % 360;
    // 컬러(바이옴) 이중선형
    let fx = (lon / 360) * CW - 0.5, fy = ((90 - la) / 180) * CH - 0.5;
    let x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tx = fx - x0, ty = fy - y0;
    const xa = ((x0 % CW) + CW) % CW, xb = (xa + 1) % CW;
    const ya = clamp(y0, 0, CH - 1), yb = clamp(y0 + 1, 0, CH - 1);
    const i00 = (ya * CW + xa) * 4, i10 = (ya * CW + xb) * 4, i01 = (yb * CW + xa) * 4, i11 = (yb * CW + xb) * 4;
    const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty;
    out.r = cData[i00] * w00 + cData[i10] * w10 + cData[i01] * w01 + cData[i11] * w11;
    out.g = cData[i00 + 1] * w00 + cData[i10 + 1] * w10 + cData[i01 + 1] * w01 + cData[i11 + 1] * w11;
    out.b = cData[i00 + 2] * w00 + cData[i10 + 2] * w10 + cData[i01 + 2] * w01 + cData[i11 + 2] * w11;
    // 해수 점수(연속): 바다 색은 파랑이 빨강보다 훨씬 큼
    out.sea = clamp((out.b - out.r + 10) / 70, 0, 1);
    // 높이(고도) 이중선형
    fx = (lon / 360) * HW - 0.5; fy = ((90 - la) / 180) * HH - 0.5;
    x0 = Math.floor(fx); y0 = Math.floor(fy);
    const ux = fx - x0, uy = fy - y0;
    const hxa = ((x0 % HW) + HW) % HW, hxb = (hxa + 1) % HW;
    const hya = clamp(y0, 0, HH - 1), hyb = clamp(y0 + 1, 0, HH - 1);
    const h00 = hData[(hya * HW + hxa) * 4] * (1 - ux) + hData[(hya * HW + hxb) * 4] * ux;
    const h01 = hData[(hyb * HW + hxa) * 4] * (1 - ux) + hData[(hyb * HW + hxb) * 4] * ux;
    const hv = (h00 * (1 - uy) + h01 * uy) / 255 * 1.05;
    out.elev = clamp((hv - 0.555) / 0.40, 0, 1);
    return out;
  }
  return { sampleInto, CW, CH };
}

const _S = { r: 0, g: 0, b: 0, sea: 0, elev: 0 };

// ---------------------------------------------------------------------------
// 지역/미니어처 지형 필드
// mode: 'region' (2차 광역) | 'mini' (3차 초근접)
// 좌표: x = 동쪽(+), z = 남쪽(+), [-halfSize, halfSize]
// ---------------------------------------------------------------------------
export function createTerrainField(sampler, opts) {
  const {
    lat0, lng0, halfLat, halfLng, halfSize, seed = 1, mode = 'region',
    reliefMax = 15, curv = 0, island = false, islandAuto = false, islandRadius = 0.30
  } = opts;
  let islandOn = !!island;
  const dLat = halfLat / halfSize;      // 도/유닛
  const dLng = halfLng / halfSize;
  const noise = makeNoise(seed);
  const rnd = mulberry32(seed * 7919 + 13);

  function toLatLng(x, z) { return [lat0 - z * dLat, lng0 + x * dLng]; }
  function fromLatLng(lat, lng) {
    let dl = lng - lng0; while (dl > 180) dl -= 360; while (dl < -180) dl += 360;
    return [(dl / dLng), (lat0 - lat) / dLat];
  }

  // --- 창(window) 통계: 육지 고도 범위/평균 색/바다 비율 ---
  const stats = { seaFrac: 0, eMin: 0, eMax: 0.1, span: 0.1, landColor: [112, 150, 60], er: 112, eg: 150, eb: 60, A3: 1.25 };
  {
    const N = 26;
    let sea = 0, cnt = 0, eMin = 1, eMax = 0, lr = 0, lg = 0, lb = 0, lc = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = -halfSize + (i + 0.5) / N * 2 * halfSize, z = -halfSize + (j + 0.5) / N * 2 * halfSize;
      const [la, lo] = toLatLng(x, z);
      sampler.sampleInto(la, lo, _S);
      cnt++;
      if (_S.sea > 0.5) { sea++; continue; }
      eMin = Math.min(eMin, _S.elev); eMax = Math.max(eMax, _S.elev);
      lr += _S.r; lg += _S.g; lb += _S.b; lc++;
    }
    stats.seaFrac = sea / cnt;
    if (lc) { stats.landColor = [lr / lc, lg / lc, lb / lc]; stats.er = lr / lc; stats.eg = lg / lc; stats.eb = lb / lc; }
    if (eMin > eMax) { eMin = 0; eMax = 0.05; }
    stats.eMin = eMin; stats.eMax = eMax; stats.span = Math.max(0.012, eMax - eMin);
    stats.A3 = clamp(stats.span * 46, 1.25, 16);
    // 고도 편차가 작은 평지라도 완만한 언덕은 있게
    stats.biomeClass = classifyBiome(stats.landColor, eMax, stats.seaFrac, mode);
    if (islandAuto && stats.seaFrac > 0.86) islandOn = true;
  }

  // --- 3차: 점토 손자국 목록 ---
  const prints = [];
  if (mode === 'mini') {
    const nP = 30;
    for (let i = 0; i < nP; i++) {
      prints.push({
        x: (rnd() * 2 - 1) * halfSize * 0.86, z: (rnd() * 2 - 1) * halfSize * 0.86,
        rx: 0.7 + rnd() * 1.15, rz: 0.5 + rnd() * 0.8, rot: rnd() * Math.PI,
        depth: 0.02 + rnd() * 0.035
      });
    }
  }

  function heightAt(x, z) {
    const lat = lat0 - z * dLat, lng = lng0 + x * dLng;
    sampler.sampleInto(lat, lng, _S);
    const curvY = curv ? curv * (x * x + z * z) : 0;
    if (mode === 'region') {
      const wig = 0.075 * noise.fbm(x * 0.085 + 3.1, z * 0.085 - 1.7, 3) + 0.04 * noise.fbm(x * 0.30 - 5.2, z * 0.30 + 2.4, 2);
      const ls = (0.5 - _S.sea) + wig;
      if (ls > 0) {
        const ramp = smoothstep(0, 0.10, ls);
        const e = _S.elev;
        const mount = Math.pow(e, 1.15);
        const rd = noise.ridged(x * 0.052 + 9.7, z * 0.052 + 4.3, 4);
        const d1 = noise.fbm(x * 0.075 - 2.2, z * 0.075 + 6.1, 4) * (0.30 + 1.4 * e);
        const micro = 0.10 * noise.fbm(x * 0.5, z * 0.5, 2);
        const h = ramp * (0.85 + mount * reliefMax + rd * (0.10 * reliefMax) * smoothstep(0.04, 0.30, e) + d1 + micro);
        return h - curvY;
      }
      const sink = smoothstep(0, 0.22, -ls);
      const h = -0.45 - sink * (3.4 + 0.5 * noise.fbm(x * 0.06, z * 0.06, 2));
      return h - curvY;
    }
    // ---- mini (3차 초근접) ----
    let ls = (0.5 - _S.sea) + 0.14 * noise.fbm(x * 0.13 + 1.3, z * 0.13 - 4.2, 3) + 0.06 * noise.fbm(x * 0.46 + 8.1, z * 0.46 + 3.3, 2);
    if (islandOn) {
      const r = Math.hypot(x, z);
      ls += 1.4 * (1 - smoothstep(islandRadius * 0.35, islandRadius, r));
    }
    if (ls > 0) {
      const ramp = smoothstep(0, 0.18, ls);
      const rel = clamp((_S.elev - stats.eMin) / stats.span, 0, 1);
      const A3 = stats.A3;
      const hills = noise.fbm(x * 0.05 + 0.7, z * 0.05 + 5.5, 4);
      const mid = noise.fbm(x * 0.14 - 3.3, z * 0.14 + 1.9, 3);
      const micro = noise.fbm(x * 0.52 + 4.4, z * 0.52 - 1.1, 2);
      const rdg = noise.ridged(x * 0.11 + 4.4, z * 0.11 - 2.2, 4);
      let hh = 0.95 + Math.pow(rel, 1.15) * A3
        + hills * (0.22 + 0.16 * A3) + mid * (0.085 + 0.03 * A3) + micro * 0.035
        + rdg * rel * (1.6 + 0.22 * A3) * smoothstep(0.15, 0.6, rel);
      // 손자국(눌린 자국 + 살짝 솟은 테두리)
      for (const p of prints) {
        const dx = x - p.x, dz = z - p.z;
        if (dx > 4.5 || dx < -4.5 || dz > 4.5 || dz < -4.5) continue;
        const c = Math.cos(p.rot), s = Math.sin(p.rot);
        const u = (dx * c + dz * s) / p.rx, v = (-dx * s + dz * c) / p.rz;
        const d2 = u * u + v * v;
        if (d2 > 7) continue;
        const dd = Math.sqrt(d2);
        hh += p.depth * (-Math.exp(-d2 * 1.5) + 0.30 * Math.exp(-((dd - 1.3) * (dd - 1.3)) * 5));
      }
      return Math.max(0.02, ramp * hh);
    }
    const sink = smoothstep(0, 0.25, -ls);
    return -0.3 - sink * (2.6 + 0.4 * noise.fbm(x * 0.09, z * 0.09, 2));
  }

  // 지표면 위 높이(해수면 기준): region은 곡률 반영된 지형 위에서 해수면도 함께 휜다
  function waterYAt(x, z) { return curv ? -curv * (x * x + z * z) : 0; }
  function depthAt(x, z) { return Math.max(0, waterYAt(x, z) - heightAt(x, z)); }
  function isWater(x, z) { return heightAt(x, z) < waterYAt(x, z) + 0.015; }
  function hasWater() { return mode === 'mini' ? (stats.seaFrac > 0.02 || islandOn) : stats.seaFrac > 0.02; }

  // --- 색: 실제 바이옴 색(샘플러) + 해안 모래/절벽 바위/설선/점토 얼룩 ---
  function colorAt(x, z, h, gx, gz, out) {
    const lat = lat0 - z * dLat, lng = lng0 + x * dLng;
    sampler.sampleInto(lat, lng, _S);
    const wy = waterYAt(x, z);
    const hAbove = h - wy;
    let r, g, b;
    if (hAbove > 0.004) {
      if (_S.sea > 0.40) { r = stats.er; g = stats.eg; b = stats.eb; }
      else { r = _S.r; g = _S.g; b = _S.b; }
      // 채도/밝기 살짝 보정 (점토 장난감 느낌)
      const lum = (r * 0.3 + g * 0.59 + b * 0.11);
      const sat = mode === 'mini' ? 1.16 : 1.1;
      r = lum + (r - lum) * sat; g = lum + (g - lum) * sat; b = lum + (b - lum) * sat;
      const m = 1 + (mode === 'mini' ? 0.085 : 0.06) * noise.fbm(x * 0.33 + 11, z * 0.33 + 4, 3);
      r *= m; g *= m; b *= m;
      // 해변 모래 (해수면 근처의 얇은 해안선에만)
      const beachHi = mode === 'mini' ? 0.30 : 0.26, beachLo = mode === 'mini' ? 0.07 : 0.04;
      const bw = 1 - smoothstep(beachLo, beachHi, hAbove + 0.035 * noise.fbm(x * 0.6, z * 0.6, 2));
      r = mix(r, 224, bw * 0.9); g = mix(g, 202, bw * 0.9); b = mix(b, 152, bw * 0.9);
      // 급경사 바위
      const sl = Math.hypot(gx, gz);
      const rw = smoothstep(1.15, 2.4, sl) * (mode === 'mini' ? 0.7 : 0.55);
      r = mix(r, 136, rw); g = mix(g, 124, rw); b = mix(b, 112, rw);
      // 고산 설선
      const snowLine = mode === 'mini' ? (0.58 * stats.A3 + 1.0) : (Math.max(5.5, stats.eMax * reliefMax * 0.86));
      const sw = smoothstep(snowLine, snowLine * 1.2, hAbove) * 0.88;
      if (sw > 0) { r = mix(r, 244, sw); g = mix(g, 242, sw); b = mix(b, 236, sw); }
    } else {
      const depth = -hAbove;
      const t = smoothstep(0, mode === 'mini' ? 2.4 : 3.6, depth);
      r = mix(198, 26, t); g = mix(182, 58, t); b = mix(144, 96, t);
    }
    out[0] = clamp(r, 0, 255); out[1] = clamp(g, 0, 255); out[2] = clamp(b, 0, 255);
    return out;
  }

  function biomeAt(x, z) {
    const h = heightAt(x, z);
    const hAbove = h - waterYAt(x, z);
    if (hAbove <= 0.02) return '바다';
    sampler.sampleInto(lat0 - z * dLat, lng0 + x * dLng, _S);
    const r = _S.r, g = _S.g, b = _S.b;
    // 높은 곳
    const elev = _S.elev;
    if (mode === 'mini') {
      if (elev > 0.55 && hAbove > 0.5 * stats.A3) return '설원·고산';
      if (hAbove > 0.72 * stats.A3 && stats.A3 > 3) return '산악';
    }
    if (r > 185 && g > 180 && b > 160) return '설원';
    if (r > 150 && r > b + 60) return '사막';
    if (elev > 0.30) return '산악';
    if (g > r && g > b + 15) return (mode === 'mini' && stats.A3 > 2.2) ? '숲·구릉' : '초원·숲';
    return '황무지';
  }

  // 재질/거리 기반 메타
  const meta = {
    mode, lat0, lng0, halfLat, halfLng, halfSize, seed, curv, island: islandOn,
    stats, toLatLng, fromLatLng, hasWater, biomeClass: stats.biomeClass
  };
  return { ...meta, heightAt, waterYAt, depthAt, isWater, colorAt, biomeAt, stats };
}

function classifyBiome([r, g, b], eMax, seaFrac, mode) {
  if (r > 185 && g > 180 && b > 160) return 'snow';
  if (r > 150 && r > b + 55) return 'desert';
  if (eMax > 0.30) return 'mountain';
  if (g > r * 0.95 && g > b + 15) return 'forest';
  return 'plains';
}

// ---------------------------------------------------------------------------
// 지형 메시 생성 (정점 색 + 클레이 노멀/얼룩 UV)
// ---------------------------------------------------------------------------
export function buildTerrainGeometry(field, N) {
  const n = N + 1;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * n * 3), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * n * 3), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * n * 2), 2));
  const index = new Uint32Array(N * N * 6);
  let k = 0;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const a = j * n + i, b = a + 1, d = a + n, e = d + 1;
      index[k++] = a; index[k++] = d; index[k++] = b;
      index[k++] = b; index[k++] = d; index[k++] = e;
    }
  }
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.userData.heights = new Float32Array(n * n);
  refillTerrainGeometry(geo, field, N);
  return geo;
}

// v2.3.0 — 같은 지형 메시의 정점 좌표/색만 다시 채운다 (새 지오메트리·GPU 버퍼를 만들지 않는다).
// 연속 리센터링 때 큰 버퍼(10만+ 정점)를 새로 할당하지 않아 GPU 메모리 급증/컨텍스트 손실 위험을 줄인다.
export function refillTerrainGeometry(geo, field, N) {
  const n = N + 1;
  const size = field.halfSize * 2;
  const step = size / N;
  const pos = geo.getAttribute('position');
  const col = geo.getAttribute('color');
  const uv = geo.getAttribute('uv');
  const hs = geo.userData.heights && geo.userData.heights.length === n * n ? geo.userData.heights : new Float32Array(n * n);
  geo.userData.heights = hs;
  for (let j = 0; j < n; j++) {
    const z = -field.halfSize + j * step;
    for (let i = 0; i < n; i++) {
      const x = -field.halfSize + i * step;
      const idx = j * n + i;
      const h = field.heightAt(x, z);
      hs[idx] = h;
      pos.array[idx * 3] = x; pos.array[idx * 3 + 1] = h; pos.array[idx * 3 + 2] = z;
      uv.array[idx * 2] = i / N; uv.array[idx * 2 + 1] = 1 - j / N;
    }
  }
  var c = [0, 0, 0];
  for (let j = 0; j < n; j++) {
    const z = -field.halfSize + j * step;
    for (let i = 0; i < n; i++) {
      const x = -field.halfSize + i * step;
      const idx = j * n + i;
      const i0 = Math.max(0, i - 1), i1 = Math.min(N, i + 1);
      const j0 = Math.max(0, j - 1), j1 = Math.min(N, j + 1);
      const gx = (hs[j * n + i1] - hs[j * n + i0]) / ((i1 - i0) * step);
      const gz = (hs[j1 * n + i] - hs[j0 * n + i]) / ((j1 - j0) * step);
      field.colorAt(x, z, hs[idx], gx, gz, c);
      col.array[idx * 3] = srgbToLinear(c[0]); col.array[idx * 3 + 1] = srgbToLinear(c[1]); col.array[idx * 3 + 2] = srgbToLinear(c[2]);
    }
  }
  pos.needsUpdate = true; col.needsUpdate = true; uv.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  return geo;
}

// 소유자 색상으로 지형 정점 색을 살짝 물들인다 (소유권 표시)
export function tintGeometryByOwner(geo, field, ownerHex, insideFn, alpha = 0.24) {
  const col = geo.getAttribute('color');
  const pos = geo.getAttribute('position');
  const oc = new THREE.Color(ownerHex);
  const n = pos.count;
  const arr = col.array;
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const [lat, lng] = field.toLatLng(x, z);
    if (!insideFn(lat, lng)) continue;
    arr[i * 3] = arr[i * 3] * (1 - alpha) + oc.r * alpha;
    arr[i * 3 + 1] = arr[i * 3 + 1] * (1 - alpha) + oc.g * alpha;
    arr[i * 3 + 2] = arr[i * 3 + 2] * (1 - alpha) + oc.b * alpha;
  }
  col.needsUpdate = true;
}

// v2.3.0 — 다구역 점령 색 채움: 기본 정점 색(baseColors)에서 시작해,
// 창 안의 모든 점령 구역 폴리곤 안에 드는 지형 정점을 소유자 색으로 반투명 혼합한다.
// owners: Map(code → hex|null). 반환값은 색칠된 정점 수.
export function applyOwnerTint(geo, field, baseColors, zones, owners, alpha = 0.13) {
  const col = geo.getAttribute('color');
  const arr = col.array;
  if (baseColors) arr.set(baseColors);
  const owned = [];
  if (zones && owners && owners.size) {
    for (const z of zones) {
      const hex = owners.get(z.code);
      if (hex) owned.push({ rings: z.rings, bbox: z.bbox, color: new THREE.Color(hex) });
    }
  }
  if (!owned.length) { col.needsUpdate = true; return 0; }
  const pos = geo.getAttribute('position');
  const n = pos.count;
  let hit = 0;
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const [lat, lng] = field.toLatLng(x, z);
    const L = ((lng + 180) % 360 + 360) % 360 - 180;
    for (const o of owned) {
      const b = o.bbox;
      const lngOk = b[0] <= b[2] ? (L >= b[0] && L <= b[2]) : (L >= b[0] || L <= b[2]);
      if (lat < b[1] || lat > b[3] || !lngOk) continue;
      if (!ringsContain(o.rings, L, lat)) continue;
      arr[i * 3] = arr[i * 3] * (1 - alpha) + o.color.r * alpha;
      arr[i * 3 + 1] = arr[i * 3 + 1] * (1 - alpha) + o.color.g * alpha;
      arr[i * 3 + 2] = arr[i * 3 + 2] * (1 - alpha) + o.color.b * alpha;
      hit++;
      break;
    }
  }
  col.needsUpdate = true;
  return hit;
}

// 지형 바깥 넓은 지역(먼 대륙/바다 너머)을 잇는 촘촘하지 않은 스커트 메시 (안쪽 사각형은 비움)
export function buildSkirtGeometry(field, inner, outer, N = 56) {
  const n = N + 1;
  const pos = new Float32Array(n * n * 3);
  const col = new Float32Array(n * n * 3);
  const uv = new Float32Array(n * n * 2);
  const step = (outer * 2) / N;
  for (let j = 0; j < n; j++) {
    const z = -outer + j * step;
    for (let i = 0; i < n; i++) {
      const x = -outer + i * step;
      const idx = j * n + i;
      pos[idx * 3] = x; pos[idx * 3 + 1] = 0; pos[idx * 3 + 2] = z;
      uv[idx * 2] = (x + outer) / (outer * 2); uv[idx * 2 + 1] = 1 - (z + outer) / (outer * 2);
    }
  }
  const idxs = [];
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const cx = -outer + (i + 0.5) * step, cz = -outer + (j + 0.5) * step;
      if (Math.abs(cx) < inner && Math.abs(cz) < inner) continue;
      const a = j * n + i, b = a + 1, d = a + n, e = d + 1;
      idxs.push(a, d, b, b, d, e);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idxs);
  geo.userData.inner = inner; geo.userData.outer = outer; geo.userData.N = N;
  refillSkirtGeometry(geo, field);
  return geo;
}

// v2.3.0 — 스커트 메시 정점만 다시 채운다 (새 지오메트리 할당 없음)
export function refillSkirtGeometry(geo, field) {
  const inner = geo.userData.inner, outer = geo.userData.outer, N = geo.userData.N;
  const n = N + 1;
  const step = (outer * 2) / N;
  const pos = geo.getAttribute('position');
  const col = geo.getAttribute('color');
  const uv = geo.getAttribute('uv');
  if (!pos) return geo;
  for (let j = 0; j < n; j++) {
    const z = -outer + j * step;
    for (let i = 0; i < n; i++) {
      const x = -outer + i * step;
      const idx = j * n + i;
      pos.array[idx * 3] = x; pos.array[idx * 3 + 1] = field.heightAt(x, z); pos.array[idx * 3 + 2] = z;
      uv.array[idx * 2] = (x + outer) / (outer * 2); uv.array[idx * 2 + 1] = 1 - (z + outer) / (outer * 2);
    }
  }
  const c = [0, 0, 0];
  for (let j = 0; j < n; j++) {
    const z = -outer + j * step;
    for (let i = 0; i < n; i++) {
      const x = -outer + i * step;
      const idx = j * n + i;
      const i0 = Math.max(0, i - 1), i1 = Math.min(N, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(N, j + 1);
      const gx = (field.heightAt(-outer + i1 * step, z) - field.heightAt(-outer + i0 * step, z)) / ((i1 - i0) * step);
      const gz = (field.heightAt(x, -outer + j1 * step) - field.heightAt(x, -outer + j0 * step)) / ((j1 - j0) * step);
      field.colorAt(x, z, pos.array[idx * 3 + 1], gx, gz, c);
      col.array[idx * 3] = srgbToLinear(c[0]); col.array[idx * 3 + 1] = srgbToLinear(c[1]); col.array[idx * 3 + 2] = srgbToLinear(c[2]);
    }
  }
  pos.needsUpdate = true; col.needsUpdate = true; uv.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}
