// EARTH DOMINION v2.2.0 — 동일 넓이 구역(Equal-Area Zones) 생성기
// 실제 국가 국경(ISO)은 게임 영토로 쓰지 않는다. world_regions.json 의 폴리곤은 "어디가 육지인가" 판정에만 쓰고,
// 지구 육지(남극·공해 제외)를 구면 등면적 격자(람베르트 정적원통 등적도법: lng × sin(lat)) 위에서
// 균등 면적의 구역들로 분할한다.
//   · 큰 육지 연결체: 최원점 표본 시드 + 균등 예산 동시 BFS 성장으로 정확히 같은 픽셀 수(면적)의 연속 구역으로 분할
//   · 남는 조각·작은 섬들: 근접한 조각끼리 묶어(같은 넓이) 다중 섬 구역으로 편성
// 결과: public/data/equal_zones.json (Z001..Z200, 중심·경계 링·인접 구역·대륙/지역명·바이옴·자원)
// 실행: node tools/build_zones.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'public/data/equal_zones.json');
const REGIONS = path.join(ROOT, 'public/data/world_regions.json');

const N_ZONES = 200;
const W = 1440;                       // 경도 격자 (0.25°)
const H = 480;                        // sin(lat) 등면적 격자
const SIN_LO = Math.sin(-60 * Math.PI / 180);
const SIN_HI = Math.sin(84 * Math.PI / 180);
const DY = (SIN_HI - SIN_LO) / H;
const DLNG = 360 / W;
const R_EARTH = 6371.0088;
const PX_AREA_KM2 = R_EARTH * R_EARTH * (DLNG * Math.PI / 180) * DY; // 1픽셀의 구면 넓이(km²)
const SEOUL = { lat: 37.56, lng: 126.97 };
const TOL_PX = 0.75;                  // 경계 단순화 허용 오차(픽셀)

const t0 = Date.now();
const raw = JSON.parse(fs.readFileSync(REGIONS, 'utf8'));
const countries = raw.countries.filter((c) => c.c !== 'Antarctica' && c.c !== 'Seven seas (open ocean)' && c.iso !== 'AQ' && c.iso !== 'TF');

// ---------------------------------------------------------------------------
// 1) 육지 마스크 (등면적 격자). 국가 폴리곤은 "어디가 육지인가"만 판정한다.
// ---------------------------------------------------------------------------
const land = new Uint8Array(W * H);
const colLng = new Float64Array(W);
for (let i = 0; i < W; i++) colLng[i] = -180 + (i + 0.5) * DLNG;
const rowLat = new Float64Array(H);
for (let j = 0; j < H; j++) rowLat[j] = Math.asin(SIN_LO + (j + 0.5) * DY) * 180 / Math.PI;

function fillCountry(rings) {
  let minLat = 90, maxLat = -90;
  for (const r of rings) for (let k = 1; k < r.length; k += 2) { if (r[k] < minLat) minLat = r[k]; if (r[k] > maxLat) maxLat = r[k]; }
  let j0 = Math.ceil((Math.sin(Math.max(-60, minLat) * Math.PI / 180) - SIN_LO) / DY - 0.5);
  let j1 = Math.floor((Math.sin(Math.min(84, maxLat) * Math.PI / 180) - SIN_LO) / DY - 0.5);
  j0 = Math.max(0, j0); j1 = Math.min(H - 1, j1);
  for (let j = j0; j <= j1; j++) {
    const lat = rowLat[j];
    const xs = [];
    for (const r of rings) {
      const n = r.length;
      for (let k = 0; k < n; k += 2) {
        const x1 = r[k], y1 = r[k + 1];
        const k2 = (k + 2) % n;
        const x2 = r[k2], y2 = r[k2 + 1];
        if ((y1 > lat) !== (y2 > lat)) xs.push(x1 + (lat - y1) * (x2 - x1) / (y2 - y1));
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    for (let p = 0; p + 1 < xs.length; p += 2) {
      let i0 = Math.ceil((xs[p] + 180) / DLNG - 0.5);
      let i1 = Math.floor((xs[p + 1] + 180) / DLNG - 0.5);
      i0 = Math.max(0, i0); i1 = Math.min(W - 1, i1);
      for (let i = i0; i <= i1; i++) land[j * W + i] = 1;
    }
  }
}
for (const c of countries) fillCountry(c.r);

const landIdx = [];
const gridToP = new Int32Array(W * H).fill(-1);
for (let k = 0; k < W * H; k++) if (land[k]) { gridToP[k] = landIdx.length; landIdx.push(k); }
const M = landIdx.length;
const target = Math.round(M / N_ZONES);
const pxI = new Int16Array(M), pxJ = new Int16Array(M);
for (let p = 0; p < M; p++) { const k = landIdx[p]; const i = k % W; pxI[p] = i; pxJ[p] = (k - i) / W; }

// 4-이웃 육지 픽셀 인덱스 (경도 방향은 지구본이므로 감쌈)
function landNeighbors(p) {
  const i = pxI[p], j = pxJ[p], k = landIdx[p], out = [];
  const add = (kk) => { const q = gridToP[kk]; if (q >= 0) out.push(q); };
  if (i > 0) add(k - 1); else add(k + W - 1);
  if (i < W - 1) add(k + 1); else add(k - W + 1);
  if (j < H - 1) add(k + W);
  if (j > 0) add(k - W);
  return out;
}
const pxVec = new Float64Array(M * 3);
for (let p = 0; p < M; p++) {
  const lat = rowLat[pxJ[p]] * Math.PI / 180, lng = colLng[pxI[p]] * Math.PI / 180;
  pxVec[p * 3] = Math.cos(lat) * Math.cos(lng);
  pxVec[p * 3 + 1] = Math.sin(lat);
  pxVec[p * 3 + 2] = Math.cos(lat) * Math.sin(lng);
}
function nearestLandPixel(lat, lng) {
  let best = 0, bd = 1e9;
  for (let p = 0; p < M; p++) {
    const la = rowLat[pxJ[p]], lo = colLng[pxI[p]];
    const d = Math.hypot((la - lat) * 111, (lo - lng) * Math.cos(lat * Math.PI / 180) * 111);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}
const seoulPx = nearestLandPixel(SEOUL.lat, SEOUL.lng);
console.log(`[zones] grid ${W}x${H} · land pixels ${M} · pixel ${PX_AREA_KM2.toFixed(1)} km² · target ${target} px/zone (${(target * PX_AREA_KM2 / 1000).toFixed(0)}k km²) · total land ${(M * PX_AREA_KM2 / 1e6).toFixed(1)}M km²`);

// ---------------------------------------------------------------------------
// 2) 육지 연결 요소
// ---------------------------------------------------------------------------
const compId = new Int32Array(M).fill(-1);
const compPixels = [];
const compSize = [];
const compZone = [];
{
  const stack = [];
  for (let p = 0; p < M; p++) {
    if (compId[p] >= 0) continue;
    const id = compSize.length;
    compPixels.push([]); compSize.push(0);
    compId[p] = id; stack.push(p);
    while (stack.length) {
      const q = stack.pop();
      compSize[id]++; compPixels[id].push(q);
      for (const np of landNeighbors(q)) if (compId[np] < 0) { compId[np] = id; stack.push(np); }
    }
  }
}
const orderComp = compSize.map((s, i) => i).sort((a, b) => compSize[b] - compSize[a]);
console.log('[zones] components', compSize.length, '· sizes', compSize.slice(0, 8).join(',') + '…');

// ---------------------------------------------------------------------------
// 3) 큰 육지: 균등 예산 동시 BFS 성장 (연속·정확히 같은 픽셀 수)
//    남는 조각(remainder)과 작은 섬들은 나중에 근접 끼리 묶어 같은 넓이로 편성한다.
// ---------------------------------------------------------------------------
const zoneOf = new Int16Array(M).fill(-1);       // pixel -> global zone id (임시 0..)
const zonePixelsList = [];                        // global zone id -> [pixel...]
const orphanChunks = [];                          // { pixels:[], size, vec:[x,y,z], comp }
let fullZones = 0;

function farthestSeeds(pixels, k) {
  if (k <= 0) return [];
  const step = Math.max(1, Math.floor(pixels.length / 24000));
  const cand = [];
  for (let i = 0; i < pixels.length; i += step) cand.push(pixels[i]);
  const seeds = [pixels[Math.floor(pixels.length / 2)]];
  // 첫 시드는 서울에 가장 가까운 픽셀(있으면)로: 서울 권역이 경계에 걸치지 않도록
  if (pixels.includes(seoulPx)) seeds[0] = seoulPx;
  const minD = new Float64Array(cand.length).fill(2);
  for (let s = 1; s < k; s++) {
    const sp = seeds[seeds.length - 1];
    const sx = pxVec[sp * 3], sy = pxVec[sp * 3 + 1], sz = pxVec[sp * 3 + 2];
    let bestC = 0, bestD = -1;
    for (let c = 0; c < cand.length; c++) {
      const p = cand[c];
      const d = 2 - 2 * (pxVec[p * 3] * sx + pxVec[p * 3 + 1] * sy + pxVec[p * 3 + 2] * sz);
      if (d < minD[c]) minD[c] = d;
      if (minD[c] > bestD) { bestD = minD[c]; bestC = c; }
    }
    seeds.push(cand[bestC]);
  }
  return seeds;
}

// 구면 최근접(가중): argmax(dot(p, seed_s) + b_s) — 시드가 고르게 퍼져 있어 면적이 균등해진다
function sphereAssign(pix, seeds, bias) {
  const K = seeds.length;
  const sx = new Float64Array(K), sy = new Float64Array(K), sz = new Float64Array(K);
  for (let s = 0; s < K; s++) { const p = seeds[s]; sx[s] = pxVec[p * 3]; sy[s] = pxVec[p * 3 + 1]; sz[s] = pxVec[p * 3 + 2]; }
  const K2 = K * 2;
  for (const p of pix) {
    const vx = pxVec[p * 3], vy = pxVec[p * 3 + 1], vz = pxVec[p * 3 + 2];
    let bi = 0, bs = -1e9;
    for (let s = 0; s < K; s++) {
      const sc = vx * sx[s] + vy * sy[s] + vz * sz[s] + bias[s];
      if (sc > bs) { bs = sc; bi = s; }
    }
    zoneOwnerLocal[p] = bi;
  }
}

// 멀티소스 Dijkstra: 컴포넌트 안에서 각 픽셀을 가장 가까운 시드(구역)에 배정
function dijkstraAssign(pix, seeds, cid, bias) {
  // dist/owner 는 전역 배열 (컴포넌트 픽셀만 초기화)
  for (const p of pix) { dijkDist[p] = Infinity; }
  // 이진 힙
  const heapP = [], heapD = [];
  const push = (p, d) => {
    let i = heapP.length; heapP.push(p); heapD.push(d);
    while (i > 0) { const par = (i - 1) >> 1; if (heapD[par] <= d) break; heapP[i] = heapP[par]; heapD[i] = heapD[par]; i = par; }
    heapP[i] = p; heapD[i] = d;
  };
  const pop = () => {
    const topP = heapP[0], topD = heapD[0];
    const lp = heapP.pop(), ld = heapD.pop();
    if (heapP.length) {
      let i = 0; const n = heapP.length;
      for (;;) {
        let c = i * 2 + 1; if (c >= n) break;
        if (c + 1 < n && heapD[c + 1] < heapD[c]) c++;
        if (heapD[c] >= ld) break;
        heapP[i] = heapP[c]; heapD[i] = heapD[c]; i = c;
      }
      heapP[i] = lp; heapD[i] = ld;
    }
    return [topP, topD];
  };
  for (let s = 0; s < seeds.length; s++) { const b0 = bias ? -bias[s] : 0; dijkDist[seeds[s]] = b0; zoneOwnerLocal[seeds[s]] = s; push(seeds[s], b0); }
  const dLngRad = DLNG * Math.PI / 180;
  while (heapP.length) {
    const [p, d] = pop();
    if (d > dijkDist[p] + 1e-15) continue;
    const i = pxI[p], j = pxJ[p], o = zoneOwnerLocal[p];
    const latR = rowLatRad[j];
    for (const np of landNeighbors(p)) {
      if (compId[np] !== cid) continue;
      const nj = pxJ[np];
      const w = (nj === j) ? (Math.cos(latR) * dLngRad) : Math.abs(rowLatRad[nj] - latR);
      const nd = d + w;
      if (nd < dijkDist[np] - 1e-12) { dijkDist[np] = nd; zoneOwnerLocal[np] = o; push(np, nd); }
    }
  }
}

// 경계 픽셀 이동으로 각 구역 픽셀 수를 정확히 cap 에 맞춘다 (연결성 유지, 초과→부족 구역으로 연쇄 이동)
function rebalanceComponent(pix, chunks, cid) {
  const K = chunks.length;
  const lists = chunks.map(() => []);
  for (const p of pix) lists[zoneOwnerLocal[p]].push(p);
  const cnt = lists.map((l) => l.length);
  const capArr = chunks.map((c) => c.cap);
  const posInList = new Map();
  for (let s = 0; s < K; s++) for (let i = 0; i < lists[s].length; i++) posInList.set(lists[s][i], i);
  const adj = Array.from({ length: K }, () => new Set());
  for (const p of pix) {
    const s = zoneOwnerLocal[p];
    for (const np of landNeighbors(p)) {
      if (compId[np] !== cid) continue;
      const t = zoneOwnerLocal[np];
      if (t !== s) { adj[s].add(t); adj[t].add(s); }
    }
  }
  function connectedWithout(s, removed) {
    const list = lists[s];
    if (list.length <= 2) return true;
    let start = -1;
    for (const q of list) if (q !== removed) { start = q; break; }
    if (start < 0) return true;
    const stack = [start];
    const seen = new Set([start]);
    const need = list.length - 1;
    while (stack.length) {
      const q = stack.pop();
      for (const np of landNeighbors(q)) {
        if (np === removed) continue;
        if (zoneOwnerLocal[np] === s && !seen.has(np)) {
          seen.add(np); stack.push(np);
          if (seen.size === need) return true;
        }
      }
    }
    return seen.size >= need;
  }
  function findMovable(s, t) {
    const list = lists[s];
    let bestP = -1, bestD = -1;
    const tried = [];
    for (const p of list) {
      let touch = false;
      for (const np of landNeighbors(p)) {
        if (compId[np] === cid && zoneOwnerLocal[np] === t) { touch = true; break; }
      }
      if (touch) tried.push(p);
    }
    tried.sort((a, b) => dijkDist[b] - dijkDist[a]);
    for (const p of tried) {
      if (connectedWithout(s, p)) { bestP = p; bestD = dijkDist[p]; break; }
    }
    return bestP;
  }
  function movePixel(s, t, p) {
    zoneOwnerLocal[p] = t;
    const list = lists[s];
    const ix = posInList.get(p);
    const last = list.pop();
    if (last !== p) { list[ix] = last; posInList.set(last, ix); }
    posInList.delete(p);
    posInList.set(p, lists[t].length);
    lists[t].push(p);
    cnt[s]--; cnt[t]++;
    for (const np of landNeighbors(p)) {
      if (compId[np] !== cid) continue;
      const u = zoneOwnerLocal[np];
      if (u !== t) { adj[t].add(u); adj[u].add(t); }
    }
  }
  let moves = 0;
  const MAXM = 80000;
  let outer = 0;
  while (moves < MAXM && outer++ < 120000) {
    let D = -1, dmax = 0;
    for (let s = 0; s < K; s++) if (cnt[s] < capArr[s] && capArr[s] - cnt[s] > dmax) { dmax = capArr[s] - cnt[s]; D = s; }
    if (D < 0) break;
    const blocked = new Set();
    let progressed = false;
    for (let attempt = 0; attempt < 200; attempt++) {
      // 구역 인접 그래프 BFS: blocked 를 피해 가장 가까운 초과 구역 A
      const prev = new Int32Array(K).fill(-2);
      prev[D] = -1;
      const q = [D];
      let head = 0, A = -1;
      while (head < q.length) {
        const u = q[head++];
        if (u !== D && cnt[u] > capArr[u]) { A = u; break; }
        for (const v of adj[u]) {
          if (prev[v] === -2 && !blocked.has(u + '>' + v)) { prev[v] = u; q.push(v); }
        }
      }
      if (A < 0) break;
      const path = [];
      for (let u = A; u !== -1; u = prev[u]) path.push(u); // A … D
      let failEdge = null;
      for (let i = 0; i < path.length - 1; i++) {
        const s = path[i], t = path[i + 1];
        const p = findMovable(s, t);
        if (p < 0) {
          if (process.env.ZDBG && outer < 3 && moves < 3) {
            let touchN = 0; for (const pp of lists[s]) for (const np of landNeighbors(pp)) { if (compId[np] === cid && zoneOwnerLocal[np] === t) { touchN++; break; } }
            console.log('   [dbg fail]', s, '->', t, 'cnt', cnt[s], 'cap', capArr[s], 'listlen', lists[s].length, 'touch', touchN, 'pathlen', path.length);
          }
          failEdge = s + '>' + t; break;
        }
        movePixel(s, t, p); moves++; progressed = true;
      }
      if (!failEdge) break;
      blocked.add(failEdge);
    }
    if (!progressed) break;
  }
  let residual = 0;
  for (let s = 0; s < K; s++) residual += Math.max(0, cnt[s] - capArr[s]);
  return { cnt, lists, residual, moves };
}

const dijkDist = new Float64Array(M);
const zoneOwnerLocal = new Int16Array(M).fill(-1);
const rowLatRad = new Float64Array(H);
for (let j = 0; j < H; j++) rowLatRad[j] = rowLat[j] * Math.PI / 180;

for (const cid of orderComp) {
  const pix = compPixels[cid];
  const S = pix.length;
  if (S < target) {
    orphanChunks.push(makeChunk(pix, cid));
    continue;
  }
  const nFull = Math.floor(S / target);
  const R = S - nFull * target;
  const chunks = [];
  for (let i = 0; i < nFull; i++) chunks.push({ cap: target });
  if (R > 0) chunks.push({ cap: R });
  const seeds = farthestSeeds(pix, chunks.length);
  const K = chunks.length;
  if (process.env.ZDBG) {
    // 시드 분포 진단
    let minPair = 1e9; const nn = new Array(K).fill(1e9);
    for (let i = 0; i < K; i++) for (let j = i + 1; j < K; j++) {
      const a = seeds[i], b = seeds[j];
      const d = Math.sqrt(2 - 2 * (pxVec[a*3]*pxVec[b*3] + pxVec[a*3+1]*pxVec[b*3+1] + pxVec[a*3+2]*pxVec[b*3+2]));
      if (d < nn[i]) nn[i] = d; if (d < nn[j]) nn[j] = d;
      if (d < minPair) minPair = d;
    }
    console.log('   [dbg seeds] comp', cid, 'K', K, 'minPairDeg', (minPair*180/Math.PI).toFixed(2), 'nnDeg min', (Math.min(...nn)*180/Math.PI).toFixed(2), 'max', (Math.max(...nn)*180/Math.PI).toFixed(2), 'at', JSON.stringify(seeds.slice(0,6).map(p=>[+rowLat[pxJ[p]].toFixed(1), +colLng[pxI[p]].toFixed(1)])));
    dijkstraAssign(pix, seeds, cid, null);
    const c2 = new Int32Array(K); for (const p of pix) c2[zoneOwnerLocal[p]]++;
    const ord = [...c2].map((c, i) => [c, i]).sort((x, y) => x[0] - y[0]);
    console.log('   [dbg voronoi] smallest', ord.slice(0, 5).map(([c, i]) => c + '@' + rowLat[pxJ[seeds[i]]].toFixed(1) + ',' + colLng[pxI[seeds[i]]].toFixed(1)).join(' '), '| largest', ord.slice(-5).map(([c, i]) => c + '@' + rowLat[pxJ[seeds[i]]].toFixed(1) + ',' + colLng[pxI[seeds[i]]].toFixed(1)).join(' '));
  }
  const caps = chunks.map((c) => c.cap);
  const bias = new Float64Array(K);
  let cnt = null, maxDev = 1e9, iters = 0;
  const MAXSTEP = 0.0013;
  for (let it = 0; it < 1400; it++) {
    iters = it;
    sphereAssign(pix, seeds, bias);
    cnt = new Int32Array(K);
    for (const p of pix) cnt[zoneOwnerLocal[p]]++;
    maxDev = 0;
    for (let s = 0; s < K; s++) maxDev = Math.max(maxDev, Math.abs(caps[s] - cnt[s]));
    if (it % 200 === 0 || it === 1399) console.log(`   [zones] comp ${cid} iter ${it}: maxDev ${maxDev}px (${(maxDev / target * 100).toFixed(1)}%)`);
    if (maxDev <= 1) break;
    let sumB = 0;
    for (let s = 0; s < K; s++) {
      const dev = caps[s] - cnt[s];
      const gain = Math.abs(dev) < 30 ? 0.9e-6 : 3.6e-6;
      const step = Math.max(-MAXSTEP, Math.min(MAXSTEP, gain * dev));
      bias[s] += step; sumB += bias[s];
    }
    const meanB = sumB / K;
    for (let s = 0; s < K; s++) bias[s] -= meanB;
  }
  // 최종 배정으로 전역 구역 id 부여
  const lists = chunks.map(() => []);
  for (const p of pix) lists[zoneOwnerLocal[p]].push(p);
  for (let s = 0; s < nFull; s++) {
    const gid = fullZones + s;
    zonePixelsList[gid] = lists[s];
    for (const p of lists[s]) zoneOf[p] = gid;
  }
  fullZones += nFull;
  if (R > 0) {
    const remPx = lists[nFull];
    for (const p of remPx) zoneOf[p] = -2; // 임시 표식
    orphanChunks.push(makeChunk(remPx, cid));
  }
  console.log(`[zones] comp ${cid}: ${S}px → ${nFull} zones${R ? ' + remainder ' + R + 'px' : ''} (iters ${iters}, maxDev ${maxDev}px, counts ${Math.min(...cnt)}..${Math.max(...cnt)})`);
}

function makeChunk(pixels, cid) {
  let sx = 0, sy = 0, sz = 0;
  for (const p of pixels) { sx += pxVec[p * 3]; sy += pxVec[p * 3 + 1]; sz += pxVec[p * 3 + 2]; }
  const n = Math.hypot(sx, sy, sz) || 1;
  return { pixels, size: pixels.length, vec: [sx / n, sy / n, sz / n], comp: cid, anchorP: null };
}

// ---------------------------------------------------------------------------
// 4) 남는 조각·작은 섬들 → 근접한 것끼리 묶어 같은 넓이의 구역(다중 섬 구역)으로 편성
// ---------------------------------------------------------------------------
const orphanZoneCount = N_ZONES - fullZones;
const orphanMass = orphanChunks.reduce((s, c) => s + c.size, 0);
const perOrphan = orphanMass / orphanZoneCount;
console.log(`[zones] orphan mass ${orphanMass}px in ${orphanChunks.length} chunks → ${orphanZoneCount} zones (target ${perOrphan.toFixed(1)}px)`);
for (const ch of orphanChunks) ch.anchorP = ch.pixels[Math.floor(ch.pixels.length / 2)];
// 청크 대표 방향: 가장 큰 청크 기준 위치(픽셀 평균 vec)
const bins = Array.from({ length: orphanZoneCount }, () => ({ chunks: [], load: 0, vec: [0, 0, 0], gid: -1 }));
{
  const bySize = [...orphanChunks].sort((a, b) => b.size - a.size);
  // K개 빈: 가장 큰 청크 K개를 시드로(서로 떨어진 것 우선: 최원점 표본)
  const first = bySize[0];
  const seedChunks = [first];
  const distTo = (ch, sc) => 2 - 2 * (ch.vec[0] * sc.vec[0] + ch.vec[1] * sc.vec[1] + ch.vec[2] * sc.vec[2]);
  while (seedChunks.length < orphanZoneCount) {
    let best = null, bd = -1;
    for (const ch of bySize) {
      if (seedChunks.includes(ch)) continue;
      let md = 1e9;
      for (const sc of seedChunks) md = Math.min(md, distTo(ch, sc));
      // 거리 우선 + 크기 가중
      const score = md * Math.log2(ch.size + 2);
      if (score > bd) { bd = score; best = ch; }
    }
    seedChunks.push(best);
  }
  seedChunks.forEach((ch, i) => { bins[i].chunks.push(ch); bins[i].load += ch.size; });
  const vecOf = (bin) => {
    let sx = 0, sy = 0, sz = 0;
    for (const ch of bin.chunks) { sx += ch.vec[0] * ch.size; sy += ch.vec[1] * ch.size; sz += ch.vec[2] * ch.size; }
    const n = Math.hypot(sx, sy, sz) || 1;
    return [sx / n, sy / n, sz / n];
  };
  for (const b of bins) b.vec = vecOf(b);
  // 나머지 청크: 가까운 빈에 배정 (용량 perOrphan*1.04 이하 우선)
  const cap = perOrphan * 1.04 + 4;
  const rest = bySize.filter((ch) => !seedChunks.includes(ch));
  // 큰 것부터 3패스로 재배치
  for (let pass = 0; pass < 4; pass++) {
    for (const ch of rest) {
      // 제거
      let curBin = -1;
      for (let i = 0; i < bins.length; i++) { const ix = bins[i].chunks.indexOf(ch); if (ix >= 0) { bins[i].chunks.splice(ix, 1); bins[i].load -= ch.size; curBin = i; break; } }
      let best = -1, bc = 1e9;
      for (let i = 0; i < bins.length; i++) {
        if (i === curBin) continue;
        const b = bins[i];
        const d = 2 - 2 * (ch.vec[0] * b.vec[0] + ch.vec[1] * b.vec[1] + ch.vec[2] * b.vec[2]);
        const over = b.load + ch.size > cap ? 12 : 0;
        const loadPen = pass >= 2 ? Math.pow((b.load + ch.size - perOrphan) / perOrphan, 2) * 0.08 : 0;
        const cost = d + over + loadPen;
        if (cost < bc) { bc = cost; best = i; }
      }
      if (best < 0) best = curBin;
      bins[best].chunks.push(ch); bins[best].load += ch.size;
    }
    for (const b of bins) b.vec = vecOf(b);
  }
  // 균형 보정: 가장 무거운 빈 ↔ 가장 가벼운 빈 (작은 청크 이동/교환)
  for (let iter = 0; iter < 400; iter++) {
    let hi = 0, lo = 0;
    for (let i = 1; i < bins.length; i++) { if (bins[i].load > bins[hi].load) hi = i; if (bins[i].load < bins[lo].load) lo = i; }
    if (bins[hi].load - bins[lo].load <= 6) break;
    const hb = bins[hi], lb = bins[lo];
    // 1) 작은 청크 하나를 가벼운 빈으로 이동해서 차이가 줄면 실행
    let moved = false;
    const smalls = [...hb.chunks].sort((a, b) => a.size - b.size);
    for (const ch of smalls) {
      const diff = hb.load - lb.load;
      const nd = Math.abs((hb.load - ch.size) - (lb.load + ch.size));
      if (ch.size < diff && nd < diff - 4) {
        hb.chunks.splice(hb.chunks.indexOf(ch), 1); hb.load -= ch.size;
        lb.chunks.push(ch); lb.load += ch.size;
        moved = true; break;
      }
    }
    if (moved) continue;
    // 2) 교환: h의 a 와 l의 b 를 맞바꿔 차이가 줄면 실행
    let swapped = false;
    const targetDiff = (hb.load - lb.load) / 2;
    for (const a of [...hb.chunks].sort((x, y) => x.size - y.size)) {
      for (const b of [...lb.chunks].sort((x, y) => y.size - x.size)) {
        const d = a.size - b.size;
        if (d <= 0) continue;
        const nd = Math.abs((hb.load - d) - (lb.load + d));
        if (nd < hb.load - lb.load - 4) {
          hb.chunks.splice(hb.chunks.indexOf(a), 1); hb.chunks.push(b);
          lb.chunks.splice(lb.chunks.indexOf(b), 1); lb.chunks.push(a);
          hb.load -= d; lb.load += d; swapped = true; break;
        }
      }
      if (swapped) break;
    }
    if (swapped) continue;
    break;
  }
  bins.forEach((b, i) => { b.gid = fullZones + i; zonePixelsList[b.gid] = []; for (const ch of b.chunks) for (const p of ch.pixels) zoneOf[p] = b.gid; });
  console.log('[zones] orphan bin loads:', bins.map((b) => b.load).join(','), '· chunks', bins.map((b) => b.chunks.length).join(','));
}

// 최종 zonePixelsList 정리 (orphan 포함)
const totalZones = fullZones + orphanZoneCount;
const zonePixels = Array.from({ length: totalZones }, () => []);
for (let p = 0; p < M; p++) zonePixels[zoneOf[p]].push(p);

// ---------------------------------------------------------------------------
// 5) 인접 구역·연결요소·지역명·바이옴
// ---------------------------------------------------------------------------
const neighborSets = Array.from({ length: totalZones }, () => new Set());
for (let p = 0; p < M; p++) {
  const z = zoneOf[p];
  for (const np of landNeighbors(p)) {
    const z2 = zoneOf[np];
    if (z2 !== z) { neighborSets[z].add(z2); neighborSets[z2].add(z); }
  }
}

function regionOf(lat, lng) {
  if (lng >= -170 && lng <= -50 && lat >= 7) {
    const sub = lat >= 55 ? '북서부' : lat >= 30 ? (lng < -95 ? '서부' : '동부') : '중앙아메리카';
    return { continent: 'North America', continentKo: '북아메리카', subregion: 'North America', subregionKo: sub };
  }
  if (lng >= -85 && lng <= -30 && lat >= -58 && lat < 13) {
    const sub = lat >= -15 ? '북부' : lat >= -35 ? '중부' : '남부';
    return { continent: 'South America', continentKo: '남아메리카', subregion: 'South America', subregionKo: sub };
  }
  if (lng >= -20 && lng <= 52 && lat >= -36 && lat < 37) {
    const sub = lat >= 20 ? '북아프리카' : lat >= -5 ? '중앙아프리카' : lng >= 30 ? '동아프리카' : '남아프리카';
    return { continent: 'Africa', continentKo: '아프리카', subregion: 'Africa', subregionKo: sub };
  }
  if (lng >= -25 && lng <= 40 && lat >= 36 && lat < 72 && !(lng > 30 && lat < 40)) {
    const sub = lat >= 55 ? '북유럽' : (lng >= -10 && lng <= 20 ? '서유럽' : '동유럽');
    return { continent: 'Europe', continentKo: '유럽', subregion: 'Europe', subregionKo: sub };
  }
  if (lng >= 40 && lng <= 180 && lat >= -12 && lat < 80) {
    let sub;
    if (lat < 22) sub = lng < 100 ? '남아시아' : '동남아시아';
    else if (lng < 75) sub = '서아시아';
    else if (lng < 100) sub = '중앙아시아';
    else sub = '동아시아';
    return { continent: 'Asia', continentKo: '아시아', subregion: 'Asia', subregionKo: sub };
  }
  const sub = lat < -10 ? '오세아니아' : '태평양';
  return { continent: 'Oceania', continentKo: '오세아니아', subregion: 'Oceania', subregionKo: sub };
}
function biomeOf(lat, lng, region, isIsland) {
  if (isIsland) return 'island';
  const al = Math.abs(lat);
  if (al >= 58) return 'tundra';
  const inBox = (la0, la1, lo0, lo1) => lat >= la0 && lat <= la1 && lng >= lo0 && lng <= lo1;
  if (inBox(15, 33, -17, 58) || inBox(-33, -18, 112, 145) || inBox(-28, -18, -72, -68) || inBox(24, 37, -115, -100) || inBox(35, 48, 50, 70)) return 'desert';
  if (inBox(27, 42, 72, 104) || inBox(-22, 6, -79, -65) || inBox(33, 60, -124, -104) || inBox(44, 48, 5, 16)) return 'mountain';
  if (al < 25 && ((lng > -80 && lng < -45) || (lng > 95 && lng < 155))) return 'forest';
  if (al < 58 && al >= 45 && lat > 0 && (region.continent === 'Europe' || (region.continent === 'Asia' && lng >= 20 && lng < 140))) return 'forest';
  return 'plains';
}
const BIOMES = {
  plains: { ko: '평원', income: { iron: 0.9, copper: 0.5, coal: 0.5, gold: 0.2, stone: 1.0, wood: 1.4, food: 2.6, oil: 0.2, rare: 0.06 } },
  forest: { ko: '숲', income: { iron: 0.6, copper: 0.3, coal: 0.4, gold: 0.08, stone: 0.7, wood: 3.2, food: 1.8, oil: 0.1, rare: 0.06 } },
  desert: { ko: '사막', income: { iron: 0.9, copper: 0.6, coal: 0.3, gold: 0.7, stone: 1.3, wood: 0.15, food: 0.3, oil: 2.6, rare: 0.18 } },
  mountain: { ko: '산악', income: { iron: 2.6, copper: 1.8, coal: 2.2, gold: 1.1, stone: 2.0, wood: 0.4, food: 0.4, oil: 0.06, rare: 0.6 } },
  tundra: { ko: '설원', income: { iron: 1.0, copper: 0.4, coal: 0.9, gold: 0.3, stone: 1.1, wood: 0.3, food: 0.25, oil: 1.6, rare: 0.35 } },
  island: { ko: '섬', income: { iron: 0.4, copper: 0.3, coal: 0.2, gold: 0.3, stone: 0.9, wood: 1.5, food: 2.2, oil: 0.9, rare: 0.25 } }
};
const RES_KEYS = ['iron', 'copper', 'coal', 'gold', 'stone', 'wood', 'food', 'oil', 'rare'];
function hashStr(s) { let h = 2166136261 >>> 0; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h >>> 0; }
function seededRand(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// 구역별 연결 요소
const zoneCompInfo = [];
for (let z = 0; z < totalZones; z++) {
  const px = zonePixels[z];
  const comps = new Map(); // compId -> count
  for (const p of px) comps.set(compId[p], (comps.get(compId[p]) || 0) + 1);
  let big = -1, bigN = 0;
  for (const [c, n] of comps) if (n > bigN) { bigN = n; big = c; }
  zoneCompInfo.push({ n: px.length, areaKm: Math.round(px.length * PX_AREA_KM2), bigComp: big, bigN, comps: comps.size, isIsland: bigN < px.length * 0.6 });
}

const infos = [];
for (let z = 0; z < totalZones; z++) {
  const px = zonePixels[z];
  const votes = new Map();
  let sx = 0, sy = 0, sz = 0;
  for (const p of px) {
    const r = regionOf(rowLat[pxJ[p]], colLng[pxI[p]]);
    const key = r.subregionKo + '|' + r.continent + '|' + r.continentKo;
    votes.set(key, (votes.get(key) || 0) + 1);
    sx += pxVec[p * 3]; sy += pxVec[p * 3 + 1]; sz += pxVec[p * 3 + 2];
  }
  let topKey = '', topN = 0;
  for (const [k, v] of votes) if (v > topN) { topN = v; topKey = k; }
  const [subKo, continent, continentKo] = topKey.split('|');
  const nrm = Math.hypot(sx, sy, sz) || 1;
  infos.push({
    z, ...zoneCompInfo[z], subKo, continent, continentKo,
    sLat: Math.asin(sy / nrm) * 180 / Math.PI, sLng: Math.atan2(sz, sx) * 180 / Math.PI
  });
}

// ---------------------------------------------------------------------------
// 6) 코드 부여: 서울 권역 = Z001, 나머지는 대륙 순 → 세부 권역 → 경도 순
// ---------------------------------------------------------------------------
const seoulZone = zoneOf[seoulPx];
const CONT_ORDER = ['아시아', '유럽', '아프리카', '북아메리카', '남아메리카', '오세아니아'];
const order = infos.filter((x) => x.z !== seoulZone).sort((a, b) => {
  const ca = CONT_ORDER.indexOf(a.continentKo), cb = CONT_ORDER.indexOf(b.continentKo);
  if (ca !== cb) return ca - cb;
  if (a.subKo !== b.subKo) return a.subKo.localeCompare(b.subKo, 'ko');
  return a.sLng - b.sLng || a.sLat - b.sLat;
});
const ordered = [infos.find((x) => x.z === seoulZone), ...order];
ordered.forEach((inf, idx) => { inf.code = 'Z' + String(idx + 1).padStart(3, '0'); inf.zoneNo = idx + 1; });

// ---------------------------------------------------------------------------
// 7) 경계 폴리곤 추출 (픽셀 에지 → 링 → 단순화)
// ---------------------------------------------------------------------------
const sameZone = (i, j, z) => i >= 0 && i < W && j >= 0 && j < H && zoneOf[gridToP[j * W + i]] === z && gridToP[j * W + i] >= 0;
const edgesByZone = Array.from({ length: totalZones }, () => []);
const VW = W + 1;
for (let p = 0; p < M; p++) {
  const z = zoneOf[p], i = pxI[p], j = pxJ[p];
  // CCW (내부가 왼쪽): 남쪽 에지 동쪽, 동쪽 에지 북쪽, 북쪽 에지 서쪽, 서쪽 에지 남쪽.
  // 날짜변경선(±180)은 랩하지 않고 경계로 닫는다(지구본 텍스처가 랩되므로 시각적으로 이어짐).
  if (!sameZone(i, j - 1, z)) edgesByZone[z].push([j * VW + i, j * VW + i + 1]);
  if (!sameZone(i + 1, j, z)) edgesByZone[z].push([j * VW + i + 1, (j + 1) * VW + i + 1]);
  if (!sameZone(i, j + 1, z)) edgesByZone[z].push([(j + 1) * VW + i + 1, (j + 1) * VW + i]);
  if (!sameZone(i - 1, j, z)) edgesByZone[z].push([(j + 1) * VW + i, j * VW + i]);
}
function cornerInfo(v) { const ic = v % VW; const jc = (v - ic) / VW; return { ic, jc }; }
function cornerLngLat(v) {
  const { ic, jc } = cornerInfo(v);
  const lng = -180 + ic * DLNG;
  let s = SIN_LO + jc * DY; s = Math.max(-1, Math.min(1, s));
  return [lng, Math.asin(s) * 180 / Math.PI];
}
function rdpOpen(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = 1; keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    if (b - a < 2) continue;
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy || 1e-12;
    let md = 0, mi = -1;
    for (let k = a + 1; k < b; k++) {
      const [px, py] = pts[k];
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
      const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      if (d > md) { md = d; mi = k; }
    }
    if (md > tol) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
function simplifyClosed(pts, tolPx) {
  if (pts.length <= 4) return pts;
  let a = 0, b = 0, md = -1;
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
    const d = (pts[i][0] - pts[j][0]) ** 2 + (pts[i][1] - pts[j][1]) ** 2;
    if (d > md) { md = d; a = i; b = j; }
  }
  const chain1 = [], chain2 = [];
  for (let i = a; ; i = (i + 1) % pts.length) { chain1.push(pts[i]); if (i === b) break; }
  for (let i = b; ; i = (i + 1) % pts.length) { chain2.push(pts[i]); if (i === a) break; }
  const s1 = rdpOpen(chain1, tolPx), s2 = rdpOpen(chain2, tolPx);
  s1.pop(); s2.pop();
  return [...s1, ...s2];
}
function ringAreaPx(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length]; a += x1 * y2 - x2 * y1; }
  return Math.abs(a) / 2;
}
const zoneRings = Array.from({ length: totalZones }, () => []);
let totalPts = 0;
for (let z = 0; z < totalZones; z++) {
  const edges = edgesByZone[z];
  if (!edges.length) continue;
  const outMap = new Map();
  for (const [a, b] of edges) { if (!outMap.has(a)) outMap.set(a, []); outMap.get(a).push(b); }
  const used = new Set();
  const key = (a, b) => a + '>' + b;
  for (const [a0, b0] of edges) {
    if (used.has(key(a0, b0))) continue;
    const loop = [a0];
    used.add(key(a0, b0));
    let cur = b0, prev = a0, guard = 0;
    while (cur !== a0 && guard++ < 200000) {
      loop.push(cur);
      const outs = outMap.get(cur) || [];
      const cands = outs.filter((nb) => !used.has(key(cur, nb)));
      if (!cands.length) break;
      let nxt = cands[0];
      if (cands.length > 1) {
        const { ic: pi, jc: pj } = cornerInfo(prev), { ic: ci, jc: cj } = cornerInfo(cur);
        const inDx = ci - pi, inDy = cj - pj;
        let bestTurn = -1e9;
        for (const nb of cands) {
          const { ic: ni, jc: nj } = cornerInfo(nb);
          const outDx = ni - ci, outDy = nj - cj;
          const cross = inDx * outDy - inDy * outDx;
          const turn = -cross;
          if (turn > bestTurn) { bestTurn = turn; nxt = nb; }
        }
      }
      used.add(key(cur, nxt));
      prev = cur; cur = nxt;
    }
    if (loop.length < 4) continue;
    const pts = loop.map(cornerInfo).map(({ ic, jc }) => [ic, jc]);
    if (ringAreaPx(pts) < 1) continue;
    const simp = simplifyClosed(pts, TOL_PX);
    if (simp.length < 3) continue;
    const flat = [];
    for (const [ic, jc] of simp) {
      const [lng, lat] = cornerLngLat(jc * VW + ic);
      flat.push(Math.round(lng * 100) / 100, Math.round(lat * 100) / 100);
    }
    zoneRings[z].push(flat);
    totalPts += flat.length / 2;
  }
}

// ---------------------------------------------------------------------------
// 8) 구역 중심(권역 중심): 가장 큰 연결 요소 안의 최대 내접 픽셀
// ---------------------------------------------------------------------------
function gradeCenter(z, bigComp) {
  const px = zonePixels[z].filter((p) => compId[p] === bigComp);
  const set = new Set(px);
  const dist = new Map();
  const q = [];
  for (const p of px) {
    const nbs = landNeighbors(p);
    if (nbs.length < 4 || nbs.some((np) => !set.has(np))) { dist.set(p, 0); q.push(p); }
  }
  if (!q.length) { dist.set(px[0], 0); q.push(px[0]); }
  let head = 0, best = q[0], bestD = 0;
  while (head < q.length) {
    const p = q[head++]; const d = dist.get(p);
    if (d > bestD) { bestD = d; best = p; }
    for (const np of landNeighbors(p)) {
      if (set.has(np) && !dist.has(np)) { dist.set(np, d + 1); q.push(np); }
    }
  }
  return { p: best, d: bestD };
}

// ---------------------------------------------------------------------------
// 9) 최종 구역 데이터 구성
// ---------------------------------------------------------------------------
const zones = [];
for (const inf of ordered) {
  const z = inf.z;
  const rings = zoneRings[z];
  if (!rings.length) { console.warn('[zones] empty rings for', inf.code); continue; }
  let minLng = 999, minLat = 999, maxLng = -999, maxLat = -999;
  for (const r of rings) for (let i = 0; i + 1 < r.length; i += 2) {
    if (r[i] < minLng) minLng = r[i]; if (r[i] > maxLng) maxLng = r[i];
    if (r[i + 1] < minLat) minLat = r[i + 1]; if (r[i + 1] > maxLat) maxLat = r[i + 1];
  }
  const cc = gradeCenter(z, inf.bigComp);
  const lat = Math.round(rowLat[pxJ[cc.p]] * 100) / 100;
  const lng = Math.round(colLng[pxI[cc.p]] * 100) / 100;
  const region = regionOf(lat, lng);
  const isSeoul = z === seoulZone;
  const subKo = inf.subKo || region.subregionKo;
  const name = `${subKo} · 구역 ${inf.zoneNo}`;
  const biome = biomeOf(lat, lng, region, inf.isIsland);
  const rnd = seededRand(hashStr(inf.code) ^ 0x9e3779b9);
  const base = BIOMES[biome].income;
  const income = {};
  for (const k of RES_KEYS) income[k] = Math.round(base[k] * (0.9 + rnd() * 0.2) * 5 * 100) / 100;
  const neighbors = [...neighborSets[z]].map((zz) => ordered.find((o) => o.z === zz).code).sort();
  zones.push({
    code: inf.code, zoneNo: inf.zoneNo, name, name_en: `${region.subregion} Zone ${inf.zoneNo}`,
    continent: region.continent, continentKo: inf.continentKo || region.continentKo,
    subregion: region.subregion, subregionKo: subKo,
    biome, biomeKo: BIOMES[biome].ko, lat, lng,
    areaKm: inf.areaKm, landPixels: inf.n,
    isIsland: inf.isIsland, neighbors, income,
    bbox: [Math.round(minLng * 100) / 100, Math.round(minLat * 100) / 100, Math.round(maxLng * 100) / 100, Math.round(maxLat * 100) / 100],
    rings
  });
}

const areas = zones.map((z) => z.areaKm);
const minA = Math.min(...areas), maxA = Math.max(...areas);
const counts = zones.map((z) => z.landPixels);
const out = {
  type: 'equal-area-zones', version: '2.2.0',
  description: '지구 육지(남극·공해 제외)를 국경과 무관하게 동일 넓이로 분할한 균일 구역. 모든 구역의 면적이 거의 동일하며 이름은 대륙·권역 + 구역 번호로만 표시합니다.',
  equalArea: true, count: zones.length,
  grid: { W, H, pixelDegLng: DLNG, areaKm2PerPixel: Math.round(PX_AREA_KM2 * 10) / 10 },
  targetAreaKm: Math.round(target * PX_AREA_KM2),
  areaMinKm: minA, areaMaxKm: maxA, areaRatio: Math.round((maxA / minA) * 10000) / 10000,
  generatedAt: new Date().toISOString(),
  zones
};
fs.writeFileSync(OUT, JSON.stringify(out));
const bytes = fs.statSync(OUT).size;
console.log(`[zones] wrote ${OUT} · ${zones.length} zones · pts ${totalPts} · ${(bytes / 1024).toFixed(0)} KB`);
console.log(`[zones] area min ${minA} max ${maxA} ratio ${out.areaRatio} · pixels ${Math.min(...counts)}..${Math.max(...counts)} (target ${target})`);
const z1 = zones.find((z) => z.code === 'Z001');
console.log('[zones] seoul zone:', z1.name, z1.lat, z1.lng, 'area', z1.areaKm, 'neighbors', z1.neighbors.join(','));
const islandN = zones.filter((z) => z.isIsland).length;
const noNb = zones.filter((z) => !z.neighbors.length);
const biomeCnt = {}; for (const z of zones) biomeCnt[z.biome] = (biomeCnt[z.biome] || 0) + 1;
console.log(`[zones] island ${islandN} · no-neighbor zones ${noNb.length}${noNb.length ? ' (' + noNb.map((z) => z.code + ' ' + z.name).join(', ') + ')' : ''} · biomes`, JSON.stringify(biomeCnt), '· done in', ((Date.now() - t0) / 1000).toFixed(1) + 's');
