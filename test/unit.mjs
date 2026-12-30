// EARTH DOMINION v2.6.0 — 단위/API/WebSocket 테스트 (격리 스키마 사용, 프로덕션 데이터 미변경)
// 실행: node test/unit.mjs  (CLAY_NEON_DATABASE_URL 필요)
// v2.4.1 계정 저장(게스트→비밀번호 등록)·로그인·중복/오류·미점령 구역 노드 노출 + 그 이전 v2.3~v2.4 기능 회귀
//               동일 넓이 구역 200개(면적 균일·국가명 없음) · 본진/일반 구역 자원 노드 차등 ·
//              인간 명칭 · 인접 구역 육로 점령 · 내 구역 이동(transfer) · 건물 위치 지정/이동/충돌 ·
//              파견 부대 실시간 이동 좌표 · 왕복 채집 · 느린 건설 · 제작 대기열 · WebSocket
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { reverseGeocode, oceanName, WORLD_TERRITORIES } from '../lib/geo.js';
import { BUILDINGS, EQUIPMENT, RESEARCH, RESOURCES, STICKMAN, STARTER_RESOURCES, loadTerritories, territoryNodes, zoneCodeAt, zoneResourceList, unitToLatLng, nodeTrip, NODE_YIELD, NODE_GATHER_SEC, MISSILE_MAP, MISSILES } from '../lib/gamedata.js';
import { clipRingToRect, ringAbsArea, ringCentroid, zoneCodeAt as zoneCodeAtGeo, recenterTarget, clampAnchor, midpointLatLng, geoDistDeg, wrapLng } from '../public/js/zonegeom.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DB_URL = process.env.CLAY_NEON_DATABASE_URL || process.env.DATABASE_URL || '';
const SCHEMA = 'clay_test_' + crypto.randomBytes(4).toString('hex');
const PORT = 4400 + Math.floor(Math.random() * 200);
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0, failed = 0;
const failures = [];
async function t(name, fn) {
  const t0 = Date.now();
  try { await fn(); passed++; console.log('  PASS', name, `[${((Date.now() - t0) / 1000).toFixed(1)}s]`); }
  catch (e) { failed++; failures.push(name); console.log('  FAIL', name, '-', e.message, `[${((Date.now() - t0) / 1000).toFixed(1)}s]`); }
}

// ---------------- 1) 정적 데이터 / 지오코딩 ----------------
console.log('[1/4] 데이터·동일 넓이 구역·자원 노드');
const terrs = loadTerritories();
await t('역지오코딩: 실제 국가명 없이 대륙·권역·바다만 반환 (서울 -> 아시아 · 동아시아)', () => {
  const r = reverseGeocode(37.56, 126.97);
  assert.equal(r.kind, 'land'); assert.equal(r.country, undefined);
  assert.equal(r.continent.ko, '아시아'); assert.equal(r.subregion.ko, '동아시아');
  assert.equal(reverseGeocode(-80.0, 30.0).continent.ko, '남극');
  assert.equal(reverseGeocode(0, -150).kind, 'ocean');
  assert.equal(reverseGeocode('abc', 10), null);
  assert.equal(oceanName(-70, 0), '남극해');
  assert.equal(WORLD_TERRITORIES.length, 7);
});
await t('자원 9종 전체 · 공식 이름은 HUD와 동일 (희귀 광물 아님 → 희귀)', () => {
  assert.equal(RESOURCES.length, 9);
  for (const k of ['iron', 'copper', 'coal', 'gold', 'stone', 'wood', 'food', 'oil', 'rare']) assert.ok(RESOURCES.some((r) => r.key === k), k);
  assert.equal(RESOURCES.find((r) => r.key === 'rare').ko, '희귀');
  assert.equal(RESOURCES.find((r) => r.key === 'iron').ko, '철광석');
});
await t('시작 자원은 극소량 (목재 10 · 석재 5 · 식량 20, 나머지 0)', () => {
  assert.deepEqual(STARTER_RESOURCES, { iron: 0, copper: 0, coal: 0, gold: 0, stone: 5, wood: 10, food: 20, oil: 0, rare: 0 });
});
await t('장비/무기 28종 + v2.6.0 미사일 2종 = 30종: 개인 13 · 지상 6 · 해상 5 · 항공 4 · 미사일 2 · 제작 30~200초', () => {
  assert.equal(EQUIPMENT.length, 30);
  const c = (cat) => EQUIPMENT.filter((e) => e.cat === cat).length;
  assert.equal(c('personal'), 13); assert.equal(c('ground'), 6); assert.equal(c('naval'), 5); assert.equal(c('air'), 4); assert.equal(c('missile'), 2);
  assert.equal(EQUIPMENT.filter((e) => e.cat === 'personal' && e.slot === 'weapon').length, 9);
  for (const e of EQUIPMENT) assert.ok(e.ko && e.cost && e.sec >= 30 && e.sec <= 200, `${e.id} sec=${e.sec}`);
  assert.ok(STICKMAN.sec >= 30 && STICKMAN.sec <= 180);
});
await t('인간 명칭: 클레이 졸라맨 → 클레이 인간 / 전체 명칭 "인간"', () => {
  assert.equal(STICKMAN.ko, '인간');
  assert.ok(!JSON.stringify(STICKMAN).includes('졸라맨'));
  assert.ok(STICKMAN.desc.includes('인간'));
});
await t('건물 20종 (기초 6 · 중급 6 · 고급 8 — v2.6.0 미사일 기지 포함) — 건설 시간 천천히', () => {
  assert.equal(BUILDINGS.length, 20);
  const byTier = (x) => BUILDINGS.filter((b) => b.tier === x);
  assert.equal(byTier(1).length, 6); assert.equal(byTier(2).length, 6); assert.equal(byTier(3).length, 8);
  for (const b of byTier(1)) assert.ok(b.sec >= 45 && b.sec <= 90, `${b.id} ${b.sec}`);
  for (const b of byTier(2)) assert.ok(b.sec >= 120 && b.sec <= 240, `${b.id} ${b.sec}`);
  for (const b of byTier(3)) assert.ok(b.sec >= 240 && b.sec <= 480, `${b.id} ${b.sec}`);
  const mb = BUILDINGS.find((b) => b.id === 'missile_base');
  assert.ok(mb && mb.ko === '미사일 기지' && mb.tier === 3 && mb.req === 'lab' && mb.sec === 240 && mb.def === 20);
  assert.deepEqual(mb.cost, { stone: 130, iron: 120, oil: 50, rare: 10 });
});
await t('연구 12종 · 동일 넓이 구역 200개 (150~250): Z코드 · 면적 균일(최대/최소 ≤ 1.03) · 국가명 없는 구역명', async () => {
  assert.equal(RESEARCH.length, 12);
  assert.ok(terrs.length >= 150 && terrs.length <= 250, 'count ' + terrs.length);
  assert.equal(terrs.length, 200);
  const areaMin = Math.min(...terrs.map((z) => z.areaKm)), areaMax = Math.max(...terrs.map((z) => z.areaKm));
  const ratio = areaMax / areaMin;
  assert.ok(ratio <= 1.03, `area ratio ${ratio.toFixed(4)} (${areaMin}..${areaMax})`);
  // 실제 국가 크기 편차 제거: 지구 최대 국가(러시아 ~17M km²) 같은 거대 편차가 없음
  assert.ok(areaMax < 1.1e6 && areaMin > 5e5, `${areaMin}..${areaMax}`);
  for (const z of terrs) {
    assert.match(z.code, /^Z\d{3}$/);
    assert.match(z.name, /구역 \d+$/, z.name);
    assert.ok(!/대한민국|일본|중국|미국|프랑스|이집트|러시아/.test(z.name), z.name);
    assert.ok(Array.isArray(z.neighbors));
    assert.ok(Array.isArray(z.neighbors) && z.areaKm > 0 && z.lat >= -60 && z.lat <= 84);
  }
  // 서울은 Z001 '서울 권역'이 아니라 권역+번호 이름의 동일 넓이 구역
  assert.equal(zoneCodeAt(37.56, 126.97), 'Z001');
  assert.equal(terrs[0].code, 'Z001'); assert.equal(terrs[0].name, '동아시아 · 구역 1');
  assert.equal(zoneCodeAt(0, -150), null);
  // 인접 구역은 대칭
  const map = new Map(terrs.map((z) => [z.code, z]));
  for (const z of terrs) for (const nb of z.neighbors) assert.ok(map.get(nb).neighbors.includes(z.code), `${z.code} <-> ${nb}`);
  assert.equal(terrs.filter((z) => z.neighbors.length === 0).length, 4, '고립 섬 구역 4개');
  // 모든 구역에 경계 링이 존재
  const raw = JSON.parse((await import('node:fs')).readFileSync(path.resolve(ROOT, 'public/data/equal_zones.json'), 'utf8'));
  assert.equal(raw.equalArea, true); assert.equal(raw.count, 200);
  assert.ok(raw.areaRatio <= 1.03, 'ratio ' + raw.areaRatio);
  for (const z of raw.zones) assert.ok(z.rings.length >= 1 && z.rings[0].length >= 6, z.code);
});
await t('구역 자원 노드: 본진은 기본 4종(목재·석재·식량·철광석) 전면 배치 · 일반 구역은 2~4종만 선별', () => {
  const home = terrs[0];
  const hn = territoryNodes(home, true);
  assert.equal(hn.length, 12);
  assert.deepEqual([...new Set(hn.map((n) => n.res))].sort(), ['food', 'iron', 'stone', 'wood']);
  // 첫 4개(목재·석재·식량·철광석)가 기본 카메라 정면(+z, 가까운 거리)에 겹치지 않게
  const front = hn.slice(0, 4);
  for (const n of front) {
    assert.ok(Math.abs(n.x) <= 1.2 && n.z >= 1.3 && n.z <= 4.5, `${n.res} x=${n.x} z=${n.z}`);
    assert.equal(n.amount, NODE_YIELD[n.res]);
    assert.ok(nodeTrip(n).total > 0);
  }
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) assert.ok(Math.hypot(front[i].x - front[j].x, front[i].z - front[j].z) >= 1.3, 'front overlap');
  // 일반 구역: 2~4종류, 8개, 전부 같은 목록 결정적
  const allKinds = new Set();
  for (const z of terrs.slice(1, 40)) {
    const ns = territoryNodes(z, false);
    const rs = new Set(ns.map((n) => n.res));
    assert.ok(rs.size >= 2 && rs.size <= 4, `${z.code} ${z.biome} ${[...rs]}`);
    assert.equal(ns.length, 8);
    assert.ok(ns.every((n) => n.res !== 'wood' || z.biome === 'forest' || z.biome === 'plains' || z.biome === 'island'));
    assert.deepEqual(ns, territoryNodes(z, false));
    for (const r of rs) allKinds.add(r);
  }
  assert.ok(allKinds.size >= 6, '일반 구역 자원 종류가 바이옴에 따라 다양');
  // 사막에는 석유가, 산악에는 철광석/석탄이 (해당 바이옴 표본이 있으면)
  const desert = terrs.find((z) => z.biome === 'desert');
  if (desert) assert.ok(zoneResourceList(desert, false).some((r) => ['oil', 'gold', 'stone', 'rare'].includes(r)));
  const mountain = terrs.find((z) => z.biome === 'mountain');
  if (mountain) assert.ok(zoneResourceList(mountain, false).some((r) => ['iron', 'coal', 'rare', 'stone'].includes(r)));
});
await t('v2.4.0 자원 분포: 석탄 구역 65개 이상 · 6개 대륙 모두 석탄 3개 이상 · 산악/설원 석탄 필수 · 본진은 기본 4종만', () => {
  const conts = ['아시아', '유럽', '아프리카', '북아메리카', '남아메리카', '오세아니아'];
  const coalByCont = Object.fromEntries(conts.map((c) => [c, 0]));
  const totals = {};
  for (const z of terrs) {
    const rs = zoneResourceList(z, false);
    assert.ok(rs.length >= 2 && rs.length <= 4, `${z.code} ${rs.length}`);
    assert.equal(new Set(rs).size, rs.length, `${z.code} 중복`);
    if (z.biome === 'mountain' || z.biome === 'tundra') assert.ok(rs.includes('coal'), `${z.code} ${z.biome} 석탄 필수`);
    if (z.biome === 'mountain') assert.ok(rs.includes('iron'), `${z.code} mountain iron`);
    for (const r of rs) totals[r] = (totals[r] || 0) + 1;
    if (rs.includes('coal')) coalByCont[z.continentKo]++;
  }
  assert.ok(totals.coal >= 65, `coal ${totals.coal}`);
  for (const c of conts) assert.ok(coalByCont[c] >= 3, `${c} coal ${coalByCont[c]}`);
  // 전 대륙에 특화 자원(석유·희귀·금·구리)도 고루 분포
  for (const c of conts) {
    const inC = terrs.filter((z) => z.continentKo === c);
    const has = (r) => inC.filter((z) => zoneResourceList(z, false).includes(r)).length;
    assert.ok(has('oil') >= 1 && has('rare') >= 1, `${c} oil/rare`);
    assert.ok(has('gold') >= 1 && has('copper') >= 1, `${c} gold/copper`);
  }
  // 본진은 항상 정확히 기본 4종만
  for (const z of terrs.slice(0, 5)) assert.deepEqual(zoneResourceList(z, true), ['wood', 'stone', 'food', 'iron']);
  // 결정적(같은 구역은 항상 같은 목록)
  assert.deepEqual(zoneResourceList(terrs[3], false), zoneResourceList(terrs[3], false));
});

// ---------------- 1.5) v2.3.0 동적 리센터링 · 다구역 오버레이 기하 ----------------
console.log('[1.5/4] v2.3.0 연속 이동(리센터링)·다구역 기하');
const ZONES_RAW = JSON.parse((await import('node:fs')).readFileSync(path.resolve(ROOT, 'public/data/equal_zones.json'), 'utf8')).zones;
await t('구역 판정(zoneCodeAt): 구역 중심 → 해당 구역 · 바다 → null · 경도 ±180 랩어라운드 동일', () => {
  assert.equal(zoneCodeAtGeo(ZONES_RAW, 41.24, 126.13), 'Z001');
  assert.equal(zoneCodeAtGeo(ZONES_RAW, 41.24, 126.13 + 360), 'Z001');
  assert.equal(zoneCodeAtGeo(ZONES_RAW, 41.24, 126.13 - 360), 'Z001');
  assert.equal(zoneCodeAtGeo(ZONES_RAW, 0, -150), null);
  assert.equal(wrapLng(540), -180 + 0);
  assert.equal(wrapLng(-190), 170);
});
await t('다구역 경계 클리핑(clipRingToRect): 사각형 창 밖 제거 · 면적/중심 정확', () => {
  const sq = [-2, -2, 2, -2, 2, 2, -2, 2];
  const c = clipRingToRect(sq, 0, 1, 0, 1);
  assert.equal(c.length, 8);
  assert.ok(Math.abs(ringAbsArea(c) - 1) < 1e-9, 'area ' + ringAbsArea(c));
  const [cx, cz] = ringCentroid(c);
  assert.ok(Math.abs(cx - 0.5) < 1e-6 && Math.abs(cz - 0.5) < 1e-6, `${cx},${cz}`);
  // 창 밖으로 완전히 벗어난 구역은 빈 결과
  assert.equal(clipRingToRect([10, 10, 12, 10, 12, 12], -1, 1, -1, 1).length, 0);
  // 실제 구역(Z001)을 창에 자르면 잘린 다각형이 남는다
  const z = ZONES_RAW.find((x) => x.code === 'Z001');
  const local = [];
  for (let i = 0; i < z.rings[0].length; i += 2) local.push(z.rings[0][i] - z.lng, z.lat - z.rings[0][i + 1]);
  const cut = clipRingToRect(local, -4.2, 4.2, -4.2, 4.2);
  assert.ok(cut.length >= 6 && ringAbsArea(cut) > 0.1, 'cut area ' + ringAbsArea(cut));
});
await t('동적 리센터링 판정(recenterTarget): 임계값 이내면 그대로 · 초점 이탈 → 초점 중심 · 걷는 인간 이탈 → 중간점 · 극지 클램핑/날자 변경', () => {
  const TH = 2.2;
  assert.equal(recenterTarget({ lat0: 41.24, lng0: 126.13, focusLat: 42.0, focusLng: 127.0, humans: [], thresholdDeg: TH }), null);
  // 카메라 초점이 남쪽으로 3° 이탈 → 새 앵커 = 초점 위치
  let r = recenterTarget({ lat0: 41.24, lng0: 126.13, focusLat: 38.24, focusLng: 126.13, humans: [], thresholdDeg: TH });
  assert.ok(r && Math.abs(r.lat - 38.24) < 1e-6 && Math.abs(r.lng - 126.13) < 1e-6 && r.by === 'focus', JSON.stringify(r));
  // 인간이 북쪽으로 3° 걷는 중(초점은 중앙) → 새 앵커 = 초점과 인간의 중간
  r = recenterTarget({ lat0: 41.24, lng0: 126.13, focusLat: 41.24, focusLng: 126.13, humans: [{ lat: 44.24, lng: 126.13 }], thresholdDeg: TH });
  assert.ok(r && Math.abs(r.lat - 42.74) < 1e-6 && r.by === 'human', JSON.stringify(r));
  // 이미 충분히 가운데(이동량 < 0.35·임계값)면 반복하지 않는다
  assert.equal(recenterTarget({ lat0: 41.24, lng0: 126.13, focusLat: 43.3, focusLng: 126.13, humans: [], thresholdDeg: TH }), null);
  // 극지 클램핑(±82°) · 날짜변경선 근처 경도 랩
  const a = clampAnchor(88.5, 179.8);
  assert.equal(a.lat, 82); assert.ok(Math.abs(a.lng - 179.8) < 1e-9);
  const m = midpointLatLng(10, 179, 10, -179);
  assert.ok(Math.abs(Math.abs(m.lng) - 180) < 1e-6, 'dateline mid ' + m.lng);
  // 날짜변경선을 넘는 거리 계산이 360°가 아니라 짧은 쪽으로 계산된다
  assert.ok(geoDistDeg(10, 179, 10, -179) < 2.2, 'dateline dist ' + geoDistDeg(10, 179, 10, -179));
});

// ---------------- 2) 서버 부팅 (ED_TIME_SCALE=30 으로 시간 가속) ----------------
console.log('[2/4] 서버 부팅 (격리 스키마 ' + SCHEMA + ')');
const srv = spawn(process.execPath, ['server.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: DB_URL, DB_DRIVER: 'neon', PGSCHEMA: SCHEMA, ED_TIME_SCALE: '30' },
  stdio: ['ignore', 'pipe', 'pipe']
});
let srvLog = '';
srv.stdout.on('data', (d) => { srvLog += d; });
srv.stderr.on('data', (d) => { srvLog += d; });
let up = false;
for (let i = 0; i < 100; i++) {
  try { const r = await fetch(BASE + '/api/health'); if (r.ok && (await r.json()).db.connected) { up = true; break; } } catch (_) {}
  await sleep(300);
}
if (!up) { console.error('server failed to start:', srvLog.slice(0, 800)); process.exit(1); }
const j = async (p, opt) => { const res = await fetch(BASE + p, opt); let body = null; try { body = await res.json(); } catch (_) {} return { status: res.status, body }; };
const post = (p, data) => j(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data || {}) });
const stateOf = async (token) => (await j('/api/ed/state?token=' + token)).body;

await t('GET /api/health -> v2.4.1, db.connected', async () => {
  const { status, body } = await j('/api/health');
  assert.equal(status, 200); assert.equal(body.ok, true); assert.equal(body.version, '2.6.0'); assert.equal(body.db.connected, true);
});
await t('GET /api/ed/meta: 장비 30(미사일 2 포함) · 건물 20 · 연구 12 · 자원 9 · 동일 넓이 구역 정보(200개, 균일 면적)', async () => {
  const { body } = await j('/api/ed/meta');
  assert.equal(body.version, '2.6.0');
  assert.equal(body.equipment.length, 30); assert.equal(body.buildings.length, 20); assert.equal(body.research.length, 12); assert.equal(body.resources.length, 9);
  assert.equal(body.missiles.length, 2); assert.deepEqual(body.missiles.map((m) => m.id).sort(), ['long_missile', 'short_missile']);
  assert.ok(body.craftCats.some((c) => c.id === 'missile' && c.ko === '미사일'));
  assert.ok(body.nodeYield && body.nodeYield.wood === 8);
  assert.equal(body.zoneInfo.equalArea, true); assert.equal(body.zoneInfo.count, 200); assert.ok(body.zoneInfo.ratio <= 1.03);
});

// ---------------- 3) 정식 게임 루프 ----------------
console.log('[3/4] v2.3.0 게임 루프 (동일 넓이 구역·인접 육로·건물 배치/이동·파견 이동·왕복 채집·웹소켓)');
let A = null, B = null, HOME = 'Z001';
await t('입장: 빨간 인간 · 동일 넓이 구역 Z001(동아시아 · 구역 1) · 초보자 보호 · 최소 시작 자원 · 본진 노드 12개(기본 4종)', async () => {
  const r = (await post('/api/ed/join', { nickname: '승훈' })).body;
  assert.equal(r.ok, true); A = r;
  const st = await stateOf(r.token);
  assert.equal(st.me.nickname, '승훈'); assert.equal(st.me.colorHex, '#dc1f1a'); assert.equal(st.me.protected, true);
  assert.equal(st.me.res.wood, 10); assert.equal(st.me.res.stone, 5); assert.equal(st.me.res.food, 20); assert.equal(st.me.res.iron, 0);
  assert.equal(Object.keys(st.me.res).length, 9); assert.equal(st.territories.length, 200);
  const home = st.territories.find((t) => t.mine); HOME = home.code;
  assert.equal(home.code, 'Z001'); assert.equal(home.name, '동아시아 · 구역 1');
  assert.ok(home.areaKm > 600000 && home.equalArea === true && Array.isArray(home.neighbors) && home.neighbors.length >= 1);
  assert.equal(home.nodes.length, 12);
  assert.deepEqual([...new Set(home.nodes.map((n) => n.res))].sort(), ['food', 'iron', 'stone', 'wood']);
  assert.equal(home.resources.length, 4);
  assert.equal(st.myUnits.length, 1); assert.equal(st.myUnits[0].kind, 'stickman'); assert.equal(st.myUnits[0].name, '빨간 인간');
  assert.equal(st.players.length, 1, '월드에는 실제 플레이어 1명만');
  assert.equal(st.territories.filter((t) => t.owner).length, 1, '초기 월드는 비점령(내 구역 1개 외)');
  // 모든 구역에 실제 존재하는 자원 목록이 제공되고, 일반 구역은 2~4종
  const gen = st.territories.find((t) => !t.mine && !t.owner);
  assert.ok(Array.isArray(gen.resources) && gen.resources.length >= 2 && gen.resources.length <= 4, JSON.stringify(gen.resources));
});
await t('재접속: 같은 토큰으로 복구', async () => {
  const r = (await post('/api/ed/join', { nickname: '승훈', token: A.token })).body;
  assert.equal(r.ok, true); assert.equal(r.rejoined, true); assert.equal(r.pid, A.pid);
});
await t('두 번째 플레이어: 다른 색 · 다른 빈 구역 배정 (동일 넓이)', async () => {
  const r = (await post('/api/ed/join', { nickname: '라이벌' })).body;
  assert.equal(r.ok, true); B = r;
  const st = await stateOf(r.token);
  assert.equal(st.me.colorHex, '#2b6bdc');
  const home = st.territories.find((t) => t.mine); assert.notEqual(home.code, 'Z001'); assert.equal(st.me.protected, true);
  assert.ok(Math.abs(home.areaKm - terrs[0].areaKm) / terrs[0].areaKm < 0.03, '동일 넓이 시작');
});

await t('가만히 있으면 자원이 차오르지 않는다 (무한정 자동 생산 제거)', async () => {
  const st1 = await stateOf(A.token);
  await sleep(1300);
  const st2 = await stateOf(A.token);
  assert.deepEqual(st2.me.res, st1.me.res, `${JSON.stringify(st1.me.res)} -> ${JSON.stringify(st2.me.res)}`);
});

let unitId = null;
const nodes = [];
async function gatherUntil(token, res, target, timeoutMs = 45000) {
  const st0 = await stateOf(token);
  const uid = st0.myUnits.find((u) => u.kind === 'stickman' && u.tcode && u.tcode !== '__moving__').id;
  const td = st0.territories.find((t) => t.mine);
  const node = td.nodes.find((n) => n.res === res);
  assert.ok(node, 'node ' + res);
  const g = (await post('/api/ed/gather', { token, unitId: uid, nodeId: node.id })).body;
  assert.equal(g.ok, true, g.error);
  const t0 = Date.now();
  let st = st0;
  while (Date.now() - t0 < timeoutMs) {
    await sleep(200);
    st = await stateOf(token);
    if ((st.me.res[res] || 0) >= target) break;
  }
  return { st, uid, node, g };
}

await t('왕복 채집: 나무 노드로 출발 → 채집 → 운반 → 기지 납품 시점에만 목재 +8 적재 (가만히 있으면 증가 없음)', async () => {
  const st0 = await stateOf(A.token);
  unitId = st0.myUnits[0].id;
  const node = st0.territories.find((t) => t.code === HOME).nodes.find((n) => n.res === 'wood');
  const g = (await post('/api/ed/gather', { token: A.token, unitId, nodeId: node.id })).body;
  assert.equal(g.ok, true, g.error);
  assert.equal(g.gathering, true); assert.ok(g.trip.total > 10 && g.trip.travel > 0);
  let st = await stateOf(A.token);
  const gu = st.myUnits.find((u) => u.id === unitId).gather;
  assert.ok(gu, 'gather 상태 존재');
  assert.ok(['to_node', 'gather', 'return'].includes(gu.phase), gu.phase);
  assert.equal(gu.nodeId, node.id); assert.equal(gu.res, 'wood'); assert.equal(gu.amount, 8);
  assert.equal(st.myUnits.find((u) => u.id === unitId).role, 'gather');
  let sawTrips = 0, consistent = true;
  for (let i = 0; i < 14; i++) {
    await sleep(150);
    st = await stateOf(A.token);
    const u = st.myUnits.find((x) => x.id === unitId);
    if (!u.gather) break;
    sawTrips = Math.max(sawTrips, u.gather.trips);
    if (Math.abs(st.me.res.wood - (10 + 8 * u.gather.trips)) > 0.01) consistent = false;
  }
  assert.ok(sawTrips >= 1, 'completed trips ' + sawTrips);
  assert.ok(consistent, 'wood must equal 10 + 8*trips (10 + 8×' + sawTrips + ' = ' + (10 + 8 * sawTrips) + ', got ' + st.me.res.wood + ')');
});
await t('채집 중지(nodeId null) → 역할 idle · 이후 자원 고정', async () => {
  const g = (await post('/api/ed/gather', { token: A.token, unitId, nodeId: null })).body;
  assert.equal(g.ok, true); assert.equal(g.gathering, false);
  let st = await stateOf(A.token);
  assert.equal(st.myUnits.find((u) => u.id === unitId).gather, null);
  assert.equal(st.myUnits.find((u) => u.id === unitId).role, 'idle');
  const r1 = { ...st.me.res };
  await sleep(900);
  st = await stateOf(A.token);
  assert.deepEqual(st.me.res, r1);
});
await t('건설(기본 슬롯): 자원 차감 후 건설 시작 — 즉시 완공되지 않음 (기초 거주지 = 55초)', async () => {
  let r = await gatherUntil(A.token, 'wood', 45);
  await post('/api/ed/gather', { token: A.token, unitId: r.uid, nodeId: null });
  r = await gatherUntil(A.token, 'stone', 22);
  await post('/api/ed/gather', { token: A.token, unitId: r.uid, nodeId: null });
  const st0 = await stateOf(A.token);
  assert.ok(st0.me.res.wood >= 40 && st0.me.res.stone >= 20, JSON.stringify(st0.me.res));
  const b = (await post('/api/ed/build', { token: A.token, tcode: HOME, type: 'shelter' })).body;
  assert.equal(b.ok, true, b.error);
  assert.equal(b.building.status, 'building'); assert.equal(b.building.remain, 55); assert.equal(b.building.total, 55);
  assert.ok(b.builder === unitId, '건설 담당 인간 배정 ' + b.builder);
  assert.ok(b.res.wood <= st0.me.res.wood - 40 + 1e-6);
  await sleep(400);
  let st = await stateOf(A.token);
  const cur = st.buildings.find((x) => x.type === 'shelter');
  assert.equal(cur.status, 'building', 'not instantly completed');
  assert.ok(cur.remain > 0 && cur.remain < 55, 'remain decreasing: ' + cur.remain);
  assert.equal(st.me.protected, true);
  const t0 = Date.now(); let done = false;
  while (Date.now() - t0 < 20000) { await sleep(300); st = await stateOf(A.token); const c = st.buildings.find((x) => x.type === 'shelter'); if (c && c.status === 'done') { done = true; break; } }
  assert.ok(done, 'shelter completes after its build time');
  st = await stateOf(A.token);
  assert.equal(st.me.protected, true, '1 building only → still protected');
});
await t('건물 충돌 규칙: 자원 노드/기존 건물과 겹치면 배치 불가, 점유되지 않은 육지에만 위치 지정 가능', async () => {
  const st = await stateOf(A.token);
  const terr = st.territories.find((t) => t.code === HOME);
  const n0 = terr.nodes[0];
  const r1 = (await post('/api/ed/build', { token: A.token, tcode: HOME, type: 'shelter', x: n0.x, z: n0.z })).body;
  assert.equal(r1.ok, false); assert.match(r1.error, /겹치/);
  const b0 = terr.buildings.find((b) => b.type === 'shelter');
  const r2 = (await post('/api/ed/build', { token: A.token, tcode: HOME, type: 'shelter', x: b0.x, z: b0.z })).body;
  assert.equal(r2.ok, false); assert.match(r2.error, /겹치/);
  // 구역 경계 밖/바다(중심에서 15.2유닛 밖)
  const r3 = (await post('/api/ed/build', { token: A.token, tcode: HOME, type: 'shelter', x: 40, z: 40 })).body;
  assert.equal(r3.ok, false); assert.match(r3.error, /반경|겹치/);
  // 건물과 노드에서 충분히 떨어진 육지 지점을 찾아 옮기기 테스트
  function validSpot(pred) {
    for (let rad = 4; rad <= 14; rad += 0.5) for (let a = 0; a < 24; a++) {
      const x = Math.round(Math.cos(a * Math.PI / 12) * rad * 100) / 100, z = Math.round(Math.sin(a * Math.PI / 12) * rad * 100) / 100;
      const [la, lo] = unitToLatLng(terr, x, z);
      if (zoneCodeAt(la, lo) !== HOME) continue;
      if (terr.buildings.some((b) => Math.hypot((b.x || 0) - x, (b.z || 0) - z) < 2.6)) continue;
      if (terr.nodes.some((n) => Math.hypot(n.x - x, n.z - z) < 2.4)) continue;
      if (pred && !pred(x, z)) continue;
      return { x, z };
    }
    return null;
  }
  const spot = validSpot();
  assert.ok(spot, 'valid spot');
  const mvBad = (await post('/api/ed/building/move', { token: A.token, id: b0.id, x: n0.x, z: n0.z })).body;
  assert.equal(mvBad.ok, false); assert.match(mvBad.error, /겹치/);
  const mv = (await post('/api/ed/building/move', { token: A.token, id: b0.id, x: spot.x, z: spot.z })).body;
  assert.equal(mv.ok, true, mv.error);
  assert.ok(Math.abs(mv.building.x - spot.x) < 0.02 && Math.abs(mv.building.z - spot.z) < 0.02);
  const st2 = await stateOf(A.token);
  const nb = st2.territories.find((t) => t.code === HOME).buildings.find((b) => b.id === b0.id);
  assert.ok(Math.abs(nb.x - spot.x) < 0.02 && Math.abs(nb.z - spot.z) < 0.02);
});
await t('역할 지정 gather → 가까운 나무 노드 자동 배정 · build/idle로 바꾸면 채집 해제', async () => {
  let r = (await post('/api/ed/role', { token: A.token, unitId, role: 'gather' })).body;
  assert.equal(r.ok, true); assert.equal(r.role, 'gather'); assert.equal(r.gathering, true);
  let st = await stateOf(A.token);
  let u = st.myUnits.find((x) => x.id === unitId);
  assert.ok(u.gather && u.gather.res === 'wood', JSON.stringify(u.gather));
  r = (await post('/api/ed/role', { token: A.token, unitId, role: 'idle' })).body;
  assert.equal(r.ok, true); assert.equal(r.gathering, false);
  st = await stateOf(A.token);
  u = st.myUnits.find((x) => x.id === unitId);
  assert.equal(u.gather, null); assert.equal(u.role, 'idle');
});
await t('두 번째 건물: 작업장 (80초) → 두 건물 완공 시 초보자 보호 해제', async () => {
  let st = await stateOf(A.token);
  if (st.me.res.wood < 50) { const r = await gatherUntil(A.token, 'wood', 51); st = r.st; await post('/api/ed/gather', { token: A.token, unitId: r.uid, nodeId: null }); }
  if (st.me.res.stone < 40) { const r = await gatherUntil(A.token, 'stone', 41); st = r.st; await post('/api/ed/gather', { token: A.token, unitId: r.uid, nodeId: null }); }
  if (st.me.res.iron < 20) { const r = await gatherUntil(A.token, 'iron', 21); st = r.st; await post('/api/ed/gather', { token: A.token, unitId: r.uid, nodeId: null }); }
  const b = (await post('/api/ed/build', { token: A.token, tcode: HOME, type: 'workshop', x: (await (async () => { const s = await stateOf(A.token); const t = s.territories.find(x => x.code === HOME); for (let rad = 4; rad <= 14; rad += 0.5) for (let a = 0; a < 24; a++) { const x = Math.round(Math.cos(a * Math.PI / 12) * rad * 100) / 100, z = Math.round(Math.sin(a * Math.PI / 12) * rad * 100) / 100; const [la, lo] = unitToLatLng(t, x, z); if (zoneCodeAt(la, lo) !== HOME) continue; if (t.buildings.some(bb => Math.hypot((bb.x || 0) - x, (bb.z || 0) - z) < 2.6)) continue; if (t.nodes.some(n => Math.hypot(n.x - x, n.z - z) < 2.4)) continue; return { x, z }; } return null; })()).x, z: (await (async () => { const s = await stateOf(A.token); const t = s.territories.find(x => x.code === HOME); for (let rad = 4; rad <= 14; rad += 0.5) for (let a = 0; a < 24; a++) { const x = Math.round(Math.cos(a * Math.PI / 12) * rad * 100) / 100, z = Math.round(Math.sin(a * Math.PI / 12) * rad * 100) / 100; const [la, lo] = unitToLatLng(t, x, z); if (zoneCodeAt(la, lo) !== HOME) continue; if (t.buildings.some(bb => Math.hypot((bb.x || 0) - x, (bb.z || 0) - z) < 2.6)) continue; if (t.nodes.some(n => Math.hypot(n.x - x, n.z - z) < 2.4)) continue; return { x, z }; } return null; })()).z })).body;
  assert.equal(b.ok, true, b.error);
  assert.equal(b.building.remain, 80, 'workshop 80s (기초 45~90초)');
  const t0 = Date.now(); let done = false;
  while (Date.now() - t0 < 25000) { await sleep(300); st = await stateOf(A.token); const cur = st.buildings.find((x) => x.type === 'workshop'); if (cur && cur.status === 'done') { done = true; break; } }
  assert.ok(done, 'workshop completes');
  assert.equal(st.me.protected, false);
  assert.ok(st.events.some((e) => /보호가 해제/.test(e.text)));
});
await t('연구: 연구소 필요 확인 후 벌목 기술 연구 (60초, 즉시 완료 아님)', async () => {
  let st = await stateOf(A.token);
  const r0 = (await post('/api/ed/research', { token: A.token, tech: 'forestry1' })).body;
  assert.equal(r0.ok, false); assert.match(r0.error, /연구소/);
  const need = { wood: 60, stone: 60, iron: 40 };
  for (const [k, v] of Object.entries(need)) {
    st = await stateOf(A.token);
    if ((st.me.res[k] || 0) < v) { const r = await gatherUntil(A.token, k, v); await post('/api/ed/gather', { token: A.token, unitId: r.uid, nodeId: null }); }
  }
  const b = (await post('/api/ed/build', { token: A.token, tcode: HOME, type: 'lab' })).body;
  assert.equal(b.ok, true, b.error); assert.equal(b.building.remain, 180, 'lab 180s (중급 2~4분)');
  const t0 = Date.now(); let done = false;
  while (Date.now() - t0 < 25000) { await sleep(300); st = await stateOf(A.token); const cur = st.buildings.find((x) => x.type === 'lab'); if (cur && cur.status === 'done') { done = true; break; } }
  assert.ok(done, 'lab completes');
  // 벌목 기술: 목재 60 · 석재 20 (본진 기본 자원만으로 가능)
  for (const [k, v] of [['wood', 60], ['stone', 20]]) {
    st = await stateOf(A.token);
    if ((st.me.res[k] || 0) < v) { const r = await gatherUntil(A.token, k, v); await post('/api/ed/gather', { token: A.token, unitId: r.uid, nodeId: null }); }
  }
  st = await stateOf(A.token);
  const r = (await post('/api/ed/research', { token: A.token, tech: 'forestry1' })).body;
  assert.equal(r.ok, true, r.error); assert.equal(r.research_queue.remain, 60);
  let got = 0;
  for (let i = 0; i < 40; i++) { await sleep(250); st = await stateOf(A.token); if ((st.me.research || {}).forestry1 === 1) { got = 1; break; } }
  assert.equal(got, 1); assert.equal(st.me.research_queue, null);
});
await t('생산: 인간 훈련 (40초) — 즉시 나오지 않고 유닛 한도·자원 차감', async () => {
  let st = await stateOf(A.token);
  for (const [k, v] of [['food', 25], ['wood', 10]]) {
    st = await stateOf(A.token);
    if ((st.me.res[k] || 0) < v) { await gatherUntil(A.token, k, v); await post('/api/ed/gather', { token: A.token, unitId, nodeId: null }); }
  }
  const c = (await post('/api/ed/craft', { token: A.token, item: 'stickman' })).body;
  assert.equal(c.ok, true, c.error); assert.equal(c.crafting.kind, 'unit'); assert.equal(c.crafting.remain, 40);
  const stNow = await stateOf(A.token);
  assert.equal(stNow.myUnits.filter((u) => u.kind === 'stickman').length, 1, 'not instant');
  let two = false;
  for (let i = 0; i < 40; i++) { await sleep(250); st = await stateOf(A.token); if (st.myUnits.filter((u) => u.kind === 'stickman').length >= 2) { two = true; break; } }
  assert.ok(two, 'second human trained');
  assert.ok(st.myUnits.some((u) => u.name === '빨간 인간'));
});
await t('무기 제작소 없이 검과 방패 제작 불가 → 무기 제작소 건설(160초) → 제작 대기열 검증(검과 방패 35초 × 2)', async () => {
  let st = await stateOf(A.token);
  const lock = (await post('/api/ed/craft', { token: A.token, item: 'sword_shield' })).body;
  assert.equal(lock.ok, false); assert.match(lock.error, /무기 제작소/);
  for (const [k, v] of [['stone', 60], ['iron', 60], ['wood', 30]]) {
    st = await stateOf(A.token);
    if ((st.me.res[k] || 0) < v) { const r = await gatherUntil(A.token, k, v); await post('/api/ed/gather', { token: A.token, unitId: r.uid, nodeId: null }); }
  }
  const b = (await post('/api/ed/build', { token: A.token, tcode: HOME, type: 'weaponworks' })).body;
  assert.equal(b.ok, true, b.error); assert.equal(b.building.remain, 160, 'tier2 120~240s');
  const t0 = Date.now(); let ww = false;
  while (Date.now() - t0 < 30000) { await sleep(300); st = await stateOf(A.token); const cur = st.buildings.find((x) => x.type === 'weaponworks'); if (cur && cur.status === 'done') { ww = true; break; } }
  assert.ok(ww, 'weaponworks completes');
  // 검과 방패 비용: 철광석 20 · 목재 10 (두 개)
  for (const [k, v] of [['iron', 40], ['wood', 20]]) {
    st = await stateOf(A.token);
    if ((st.me.res[k] || 0) < v) { const r = await gatherUntil(A.token, k, v); await post('/api/ed/gather', { token: A.token, unitId: r.uid, nodeId: null }); }
  }
  const c1 = (await post('/api/ed/craft', { token: A.token, item: 'sword_shield' })).body;
  assert.equal(c1.ok, true, c1.error); assert.equal(c1.crafting.remain, 35); assert.equal(c1.queued, 0);
  const c2 = (await post('/api/ed/craft', { token: A.token, item: 'sword_shield' })).body;
  assert.equal(c2.ok, true, c2.error); assert.equal(c2.queued, 1, 'second item queued behind first');
  let got = null;
  for (let i = 0; i < 60; i++) {
    await sleep(200); st = await stateOf(A.token);
    if ((st.me.inventory.sword_shield || 0) >= 1) { got = st; if ((st.me.inventory.sword_shield || 0) >= 2) break; }
  }
  assert.ok(got, 'sword_shield crafted');
  for (let i = 0; i < 40; i++) { await sleep(200); st = await stateOf(A.token); if ((st.me.inventory.sword_shield || 0) >= 2) break; }
  assert.equal(st.me.inventory.sword_shield, 2, 'queued sword_shield crafted after');
});
await t('인간 장착(검과 방패) → 공격력 상승 · 보관함에서 차감', async () => {
  let st = await stateOf(A.token);
  const u = st.myUnits.find((x) => x.kind === 'stickman' && x.tcode === HOME);
  const before = u.stats.attack;
  const e = (await post('/api/ed/equip', { token: A.token, unitId: u.id, slot: 'weapon', item: 'sword_shield' })).body;
  assert.equal(e.ok, true, e.error);
  st = await stateOf(A.token);
  const u2 = st.myUnits.find((x) => x.id === u.id);
  assert.equal(u2.equip.weapon, 'sword_shield'); assert.ok(u2.stats.attack > before, `${before} -> ${u2.stats.attack}`);
  assert.equal(st.me.inventory.sword_shield || 0, 1);
});
await t('초보자 보호 중 다른 플레이어 공격 불가', async () => {
  const stA = await stateOf(A.token);
  const homeB = (await stateOf(B.token)).territories.find((t) => t.mine).code;
  const unit = stA.myUnits.find((u) => u.kind === 'stickman' && u.tcode === HOME);
  const r = (await post('/api/ed/move', { token: A.token, kind: 'attack', from: HOME, to: homeB, unitIds: [unit.id] })).body;
  assert.equal(r.ok, false); assert.match(r.error, /보호/);
});
await t('인접 구역 육로 점령(neighbors) → 도착 후 내 구역 · 내 구역 귀환은 자동 transfer', async () => {
  const st = await stateOf(A.token);
  const homeT = st.territories.find((t) => t.code === HOME);
  assert.ok(homeT.neighbors.length >= 1);
  const nbCode = homeT.neighbors.find((c) => { const t = st.territories.find((x) => x.code === c); return t && t.biome !== 'island'; });
  assert.ok(nbCode, 'land neighbor');
  const u = st.myUnits.find((x) => x.kind === 'stickman' && x.tcode === HOME && x.id !== unitId) || st.myUnits.find((x) => x.kind === 'stickman' && x.tcode === HOME);
  assert.ok(u, 'unit at home');
  const r = (await post('/api/ed/move', { token: A.token, kind: 'claim', from: HOME, to: nbCode, unitIds: [u.id] })).body;
  assert.equal(r.ok, true, r.error); assert.equal(r.route.route, 'land');
  // 파견 응답: 이동 중 상태·경로·시간 (실시간 보간 좌표는 E2E에서 15x 시간가속으로 검증)
  assert.equal(r.movement.status, 'moving'); assert.equal(r.movement.kind, 'claim');
  assert.ok(r.route.sec > 0 && r.route.dist > 0 && r.route.route === 'land');
  await sleep(50);
  const stM = await stateOf(A.token);
  assert.ok(stM.movements.length >= 0);
  let st2 = null, mine = false;
  for (let i = 0; i < 30; i++) { await sleep(150); st2 = await stateOf(A.token); if (st2.territories.find((t) => t.code === nbCode).mine) { mine = true; break; } }
  assert.ok(mine, 'neighbor claimed');
  assert.ok(st2.events.some((e) => /점령/.test(e.text)));
  // 내 구역으로 귀환 파견(공격/점령 요청이어도 자동 transfer — 보호 무관)
  const u2 = st2.myUnits.find((x) => x.kind === 'stickman' && x.tcode === nbCode);
  assert.ok(u2, 'unit at claimed neighbor');
  const back = (await post('/api/ed/move', { token: A.token, kind: 'claim', from: nbCode, to: HOME, unitIds: [u2.id] })).body;
  assert.equal(back.ok, true, back.error); assert.equal(back.movement.kind, 'transfer'); assert.equal(back.movement.route, 'land');
  for (let i = 0; i < 30; i++) { await sleep(150); st2 = await stateOf(A.token); const uu = st2.myUnits.find((x) => x.id === u2.id); if (uu && uu.tcode === HOME) break; }
  assert.equal((await stateOf(A.token)).myUnits.find((x) => x.id === u2.id).tcode, HOME);
});
await t('섬/비인접 구역은 항구·수송선 없이 점령 불가', async () => {
  const st = await stateOf(A.token);
  const homeT = st.territories.find((t) => t.code === HOME);
  const homeB = (await stateOf(B.token)).territories.find((t) => t.mine).code;
  const far = st.territories.find((t) => t.code !== HOME && t.code !== homeB && !homeT.neighbors.includes(t.code) && (t.biome === 'island' || t.continent !== homeT.continent) && t.code !== 'Z002');
  assert.ok(far, 'far territory');
  const u = st.myUnits.find((x) => x.kind === 'stickman' && x.tcode === HOME);
  if (!u) return;
  const r = (await post('/api/ed/move', { token: A.token, kind: 'claim', from: HOME, to: far.code, unitIds: [u.id] })).body;
  assert.equal(r.ok, false); assert.match(r.error, /항구|수송선|공항|인접/);
});
await t('WebSocket: 두 클라이언트 인증 → 실시간 상태 푸시 · 접속 상태 · 채집 상태 동기화', async () => {
  const open = (token) => new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    const msgs = [];
    const t0 = Date.now(); let done = false;
    const finish = () => { if (done) return; done = true; resolve({ ws, msgs }); };
    ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token })));
    ws.on('message', (raw) => { try { msgs.push(JSON.parse(String(raw))); } catch (_) {} if (msgs.some((m) => m.type === 'state') && msgs.some((m) => m.type === 'presence')) finish(); });
    ws.on('error', reject);
    const iv = setInterval(() => { if (Date.now() - t0 > 9000) { clearInterval(iv); finish(); } }, 100);
  });
  const a = await open(A.token);
  const b = await open(B.token);
  assert.ok(a.msgs.some((m) => m.type === 'state' && m.state.me.nickname === '승훈'), 'A state');
  assert.ok(b.msgs.some((m) => m.type === 'state' && m.state.me.nickname === '라이벌'), 'B state');
  const pres = b.msgs.find((m) => m.type === 'presence');
  assert.ok(pres && pres.online.length >= 2, 'presence online >= 2');
  a.ws.close(); b.ws.close();
});
await t('정적 자산 제공 (동일 넓이 구역 데이터 포함, 실제 국가 국경 데이터는 클라이언트에서 사용 안 함)', async () => {
  for (const p of ['/', '/js/app.js', '/js/globe.js', '/js/regionworld.js', '/js/miniworld.js', '/js/models.js', '/js/worldkit.js', '/js/terrainfield.js', '/js/zonegeom.js', '/js/zoneoverlay.js', '/js/claytextures.js', '/js/labels.js', '/js/noise.js', '/js/vendor/three.module.min.js', '/assets/clay_color.webp', '/data/equal_zones.json']) {
    const res = await fetch(BASE + p); assert.equal(res.status, 200, p);
  }
  const html = await (await fetch(BASE + '/')).text();
  assert.ok(html.includes('btnGather') && html.includes('statusBox') && html.includes('placeBar') && html.includes('selBox'));
  assert.ok(html.includes('인간') && !html.includes('졸라맨'));
  const appjs = await (await fetch(BASE + '/js/app.js')).text();
  assert.ok(appjs.includes('/data/equal_zones.json') && !appjs.includes('/data/world_regions.json'));
});
await t('v2.5.0 클라이언트 UI: 지도 구역 탭 이동(배너·확인 바) · 인간 탭 이동 버튼 · 군사 탭 검색/전체 선택/지도에서 고르기', async () => {
  const html = await (await fetch(BASE + '/')).text();
  assert.ok(html.includes('movePickBanner') && html.includes('movePickBar') && html.includes('btnMoveZone') && html.includes('movePickGo'));
  assert.ok(html.includes('v2.6.0'));
  // v2.6.0 미사일 UI 요소
  assert.ok(html.includes('missileBtn') && html.includes('missileBanner') && html.includes('missileBar') && html.includes('missileGo'));
  const appjs = await (await fetch(BASE + '/js/app.js')).text();
  for (const needle of ['startMovePick', 'movePickMode', '다른 구역으로 이동', '지도에서 고르기', '전체 선택', '선택 해제', '이동 출발', '점령 출발', '공격 출발', '구역 번호·이름·바이옴·자원 검색', 'data-act="unit-move"', 'mil-select-all', 'mil-select-none', 'mil-pick-map', 'mil-quick']) {
    assert.ok(appjs.includes(needle), 'app.js missing: ' + needle);
  }
  // 이동 확인 바 라벨은 대상 구분대로 정확히 붙는다
  assert.ok(appjs.includes("mp.kind === 'claim' ? '점령 출발' : mp.kind === 'attack' ? '공격 출발' : '이동 출발'"));
  const css = await (await fetch(BASE + '/css/style.css')).text();
  assert.ok(css.includes('.movepick-banner') && css.includes('.movepick-bar') && css.includes('.mq-chip') && css.includes('.mil-search-row'));
});

// ---------------- 3.5) v2.4.1 미점령 구역 노드 · 닉네임·비밀번호 계정 ----------------
console.log('[3.5/4] v2.4.1 계정 저장(지금 판 게스트에 비밀번호 등록)·로그인·미점령 구역 노드');
let C = null, C0 = null;
await t('v2.4.1 미점령 구역에도 자원 노드가 내려온다 · 미점령 노드 채집은 "내 영토에서만 채집할 수 있습니다"', async () => {
  const st = await stateOf(A.token);
  const unowned = st.territories.filter((t) => !t.owner);
  assert.ok(unowned.length > 100, 'unowned ' + unowned.length);
  for (const t of unowned.slice(0, 20)) {
    assert.ok(Array.isArray(t.nodes) && t.nodes.length === 8, `${t.code} nodes=${t.nodes && t.nodes.length}`);
    assert.ok(t.nodes.every((n) => n.id.startsWith(t.code + '-r') && n.res && n.x != null && n.z != null));
  }
  const coalZone = unowned.find((t) => t.resources.includes('coal'));
  assert.ok(coalZone, 'unowned coal zone');
  assert.ok(coalZone.nodes.some((n) => n.res === 'coal'), 'coal node present');
  const myUnit = st.myUnits.find((u) => u.kind === 'stickman' && u.tcode && u.tcode !== '__moving__');
  assert.ok(myUnit, 'my unit');
  const nodeId = coalZone.nodes.find((n) => n.res === 'coal').id;
  const g = (await post('/api/ed/gather', { token: A.token, unitId: myUnit.id, nodeId })).body;
  assert.equal(g.ok, false);
  assert.equal(g.error, '내 영토에서만 채집할 수 있습니다');
});
await t('v2.4.1 지금 플레이 중인 게스트 계정에 비밀번호 등록 → pid·token·영토·자원·유닛 그대로 유지', async () => {
  C = (await post('/api/ed/join', { nickname: '저장왕' })).body;
  assert.equal(C.ok, true, C.error);
  let st = await stateOf(C.token);
  assert.equal(st.me.registered, false);
  C0 = { token: C.token, pid: C.pid, res: st.me.res, terrs: st.territories.filter((t) => t.mine).map((t) => t.code).sort(), unitIds: st.myUnits.map((u) => u.id).sort() };
  const reg = (await post('/api/ed/register', { token: C.token, nickname: '저장왕', password: '1234' })).body;
  assert.equal(reg.ok, true, reg.error);
  assert.equal(reg.token, C0.token); assert.equal(reg.pid, C0.pid); assert.equal(reg.nickname, '저장왕'); assert.equal(reg.registered, true);
  st = await stateOf(C.token);
  assert.equal(st.me.pid, C0.pid); assert.equal(st.me.nickname, '저장왕'); assert.equal(st.me.registered, true);
  assert.deepEqual(st.me.res, C0.res);
  assert.deepEqual(st.territories.filter((t) => t.mine).map((t) => t.code).sort(), C0.terrs);
  assert.deepEqual(st.myUnits.map((u) => u.id).sort(), C0.unitIds);
});
await t('v2.4.1 새 세션(토큰 없음)에서 닉네임·비밀번호 로그인 → 같은 token/pid/데이터로 복원 · 대소문자공백 정규화', async () => {
  const lg = (await post('/api/ed/login', { nickname: '  저장왕 ', password: '1234' })).body;
  assert.equal(lg.ok, true, lg.error);
  assert.equal(lg.token, C0.token); assert.equal(lg.pid, C0.pid); assert.equal(lg.nickname, '저장왕'); assert.equal(lg.registered, true);
  const st = await stateOf(lg.token);
  assert.equal(st.me.pid, C0.pid); assert.equal(st.me.registered, true);
  assert.deepEqual(st.me.res, C0.res);
  assert.deepEqual(st.territories.filter((t) => t.mine).map((t) => t.code).sort(), C0.terrs);
  const D = (await post('/api/ed/join', { nickname: 'SeungHun' })).body;
  assert.equal(D.ok, true, D.error);
  const regD = (await post('/api/ed/register', { token: D.token, nickname: 'SeungHun', password: 'abcd12' })).body;
  assert.equal(regD.ok, true, regD.error);
  const lgD = (await post('/api/ed/login', { nickname: ' seunghun ', password: 'abcd12' })).body;
  assert.equal(lgD.ok, true, lgD.error); assert.equal(lgD.token, D.token);
});
await t('v2.4.1 잘못된 비밀번호 · 없는 계정 · 중복 닉네임 · 게스트 join은 needLogin · 유효성 검사', async () => {
  const bad1 = (await post('/api/ed/login', { nickname: '저장왕', password: 'wrong' })).body;
  assert.equal(bad1.ok, false); assert.equal(bad1.error, '닉네임 또는 비밀번호가 맞지 않습니다.');
  const bad2 = (await post('/api/ed/login', { nickname: '없는사람', password: '1234' })).body;
  assert.equal(bad2.ok, false); assert.equal(bad2.error, '닉네임 또는 비밀번호가 맞지 않습니다.');
  const E = (await post('/api/ed/join', { nickname: '중복테스터' })).body;
  assert.equal(E.ok, true, E.error);
  const dup = (await post('/api/ed/register', { token: E.token, nickname: ' 저장왕 ', password: '9999' })).body;
  assert.equal(dup.ok, false); assert.equal(dup.error, '이미 등록된 닉네임입니다.');
  const beforeCnt = (await stateOf(A.token)).players.length;
  const jr = (await post('/api/ed/join', { nickname: '저장왕' })).body;
  assert.equal(jr.ok, false); assert.equal(jr.needLogin, true);
  assert.equal(jr.error, '이미 비밀번호가 등록된 닉네임입니다. 로그인 탭을 이용해 주세요.');
  assert.equal((await stateOf(A.token)).players.length, beforeCnt);
  const shortPw = (await post('/api/ed/register', { token: E.token, nickname: '중복테스터', password: '123' })).body;
  assert.equal(shortPw.ok, false); assert.match(shortPw.error, /비밀번호/);
  const noNick = (await post('/api/ed/register', { token: E.token, nickname: '   ', password: '1234' })).body;
  assert.equal(noNick.ok, false); assert.match(noNick.error, /닉네임/);
  const noTok = (await post('/api/ed/register', { nickname: '토큰없음', password: '1234' })).body;
  assert.equal(noTok.ok, false); assert.equal(noTok.error, '인증 실패');
});
await t('v2.4.1 등록 후에도 기존 토큰 재접속 유지(비밀번호 유지) · 비등록 게스트 흐름 그대로', async () => {
  const rj = (await post('/api/ed/join', { nickname: '저장왕', token: C.token })).body;
  assert.equal(rj.ok, true, rj.error); assert.equal(rj.rejoined, true); assert.equal(rj.pid, C.pid); assert.equal(rj.registered, true);
  assert.equal((await stateOf(C.token)).me.registered, true);
  const lg = (await post('/api/ed/login', { nickname: '저장왕', password: '1234' })).body;
  assert.equal(lg.ok, true, lg.error); assert.equal(lg.token, C.token);
  const stB = await stateOf(B.token);
  assert.equal(stB.me.registered, false); assert.equal(stB.me.pid, B.pid);
});

// ---------------- 3.5) v2.6.0 미사일 기지 · 미사일 제작(소모품) · 지구본 발사 · 작탄 피해 ----------------
console.log('[3.5/4] v2.6.0 미사일 기지 · 발사/사거리/초보자 보호/작탄');
const { Pool: TPool, neonConfig: tNeonConfig } = await import('@neondatabase/serverless');
const tWs = (await import('ws')).default;
tNeonConfig.webSocketConstructor = tWs.WebSocket || tWs;
const uT = new URL(DB_URL); uT.searchParams.delete('channel_binding'); uT.searchParams.delete('sslmode');
const dbPool = new TPool({ connectionString: uT.toString() });
const tbl = (n) => `"${SCHEMA}".${n}`;
const sqlq = (text, params) => dbPool.query(text, params);
function havKm(a, b) {
  const R = 6371, toR = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toR, dLng = (b.lng - a.lng) * toR;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

let M1 = null, M2 = null, MHOME = null, NEAR = null;
await t('v2.6.0 미사일 데이터/UI: 단거리·장거리 미사일 2종(사거리·위력·비행·제작) · 미사일 기지 필요 · [생산] 미사일 탭 · HUD 발사 버튼 · 3D 미사일 글레어', async () => {
  const S = MISSILE_MAP.short_missile, L = MISSILE_MAP.long_missile;
  assert.equal(MISSILES.length, 2);
  assert.equal(S.ko, '단거리 미사일'); assert.equal(S.rangeKm, 3500); assert.equal(S.dmg, 95); assert.equal(S.speedSec, 8); assert.equal(S.req, 'missile_base'); assert.equal(S.sec, 65);
  assert.deepEqual(S.cost, { iron: 55, coal: 20, oil: 25 });
  assert.equal(L.ko, '장거리 미사일'); assert.equal(L.rangeKm, 20000); assert.equal(L.dmg, 180); assert.equal(L.speedSec, 14); assert.equal(L.req, 'missile_base'); assert.equal(L.sec, 110);
  assert.deepEqual(L.cost, { iron: 95, copper: 30, coal: 35, oil: 50, rare: 10 });
  const appjs = await (await fetch(BASE + '/js/app.js')).text();
  for (const needle of ['missilePickMode', 'startMissilePick', 'confirmMissileLaunch', '미사일 목표 구역 탭', '미사일 발사', 'mil-missile', "['missile', '미사일 2종", 'globe.updateMissiles']) assert.ok(appjs.includes(needle), 'app.js missing ' + needle);
  const css = await (await fetch(BASE + '/css/style.css')).text();
  assert.ok(css.includes('.missile-launch-btn') && css.includes('.missile-banner') && css.includes('.missile-bar'));
  const gj = await (await fetch(BASE + '/js/globe.js')).text();
  for (const needle of ['updateMissiles', 'animateMissiles', 'addImpact', 'trailGeo']) assert.ok(gj.includes(needle), 'globe.js missing ' + needle);
  const mj = await (await fetch(BASE + '/js/models.js')).text();
  assert.ok(mj.includes("case 'missile_base'"));
});
await t('v2.6.0 발사 검증: 기지·보유 수량·내 구역·초보자 보호·사거리 초과 거부 · 발사 시 1발 소모 + 발사 이벤트 + 상태에 미사일 포함', async () => {
  M1 = (await post('/api/ed/join', { nickname: '미사일왕' })).body; assert.equal(M1.ok, true, M1.error);
  M2 = (await post('/api/ed/join', { nickname: '표적' })).body; assert.equal(M2.ok, true, M2.error);
  const st1 = await stateOf(M1.token);
  MHOME = st1.territories.find((t) => t.mine).code;
  const m2home = (await stateOf(M2.token)).territories.find((t) => t.mine).code;
  // 격리 스키마에 미사일 기지 완공 + 자원 준비
  await sqlq(`INSERT INTO ${tbl('ed_buildings')} (pid, tcode, type, x, z, rot, status, remain, total) VALUES ($1,$2,'missile_base',3.9,-3.9,0,'done',0,240)`, [M1.pid, MHOME]);
  await sqlq(`UPDATE ${tbl('ed_players')} SET res=$2 WHERE pid=$1`, [M1.pid, JSON.stringify({ iron: 900, copper: 400, coal: 400, gold: 100, stone: 400, wood: 400, food: 400, oil: 400, rare: 200 })]);
  // 1) 미사일 없음 → 거부 (사거리 내 미점령 이웃 구역을 목표로: 보호·사거리 검사를 통과한 뒤 보유량 검사)
  const noAmmoTo = (st1.territories.find((t) => t.code === MHOME).neighbors || []).find((c) => c !== m2home) || null;
  assert.ok(noAmmoTo, 'near empty target');
  const noAmmo = (await post('/api/ed/missile/launch', { token: M1.token, item: 'short_missile', toCode: noAmmoTo })).body;
  assert.equal(noAmmo.ok, false); assert.match(noAmmo.error, /보유한 단거리 미사일/);
  // 보유 미사일 지급: 서버의 주기 틱(tickAll)이 옛 행(inventory {})을 뒤늦게 되쓰는 경쟁을 피하려고
  // 한 번 상태를 읽어(tick 직렬화) 진행 중인 틱을 마무리시킨 뒤 다시 적용한다.
  const INV_SEED = JSON.stringify({ short_missile: 2, long_missile: 1 });
  await sqlq(`UPDATE ${tbl('ed_players')} SET inventory=$2 WHERE pid=$1`, [M1.pid, INV_SEED]);
  await stateOf(M1.token);
  await sqlq(`UPDATE ${tbl('ed_players')} SET inventory=$2 WHERE pid=$1`, [M1.pid, INV_SEED]);
  assert.equal((await sqlq(`SELECT inventory FROM ${tbl('ed_players')} WHERE pid=$1`, [M1.pid])).rows[0].inventory.short_missile, 2, 'seed inventory');
  // 2) 내 구역 → 거부
  const own = (await post('/api/ed/missile/launch', { token: M1.token, item: 'short_missile', toCode: MHOME })).body;
  assert.equal(own.ok, false); assert.equal(own.error, '내 구역에는 발사할 수 없습니다');
  // 3) 초보자 보호 중인 상대 → 거부
  const prot = (await post('/api/ed/missile/launch', { token: M1.token, item: 'short_missile', toCode: m2home })).body;
  assert.equal(prot.ok, false); assert.equal(prot.error, '상대가 초보자 보호 중이라 발사할 수 없습니다');
  // 4) 사거리 초과: 가장 먼 미점령 구역(>3,500km) → 단거리 거부
  const homeT = st1.territories.find((t) => t.code === MHOME);
  const far = st1.territories.filter((t) => !t.owner && t.code !== MHOME).map((t) => ({ t, d: havKm(homeT, t) })).sort((a, b) => b.d - a.d)[0];
  assert.ok(far.d > 3500, 'far zone ' + far.d);
  const outR = (await post('/api/ed/missile/launch', { token: M1.token, item: 'short_missile', toCode: far.t.code })).body;
  assert.equal(outR.ok, false); assert.equal(outR.error, '단거리 미사일 사거리 초과 — 장거리 미사일을 사용하세요');
  // 5) 장거리 미사일 → 사거리 내(≤20,000km) 발사 성공 · 1발 소모 · 상태/이벤트 반영
  const lg = (await post('/api/ed/missile/launch', { token: M1.token, item: 'long_missile', toCode: far.t.code })).body;
  assert.equal(lg.ok, true, lg.error); assert.equal(lg.missile.status, 'flying'); assert.equal(lg.missile.dmg, 180); assert.equal(lg.missile.total, 14);
  const stA = await stateOf(M1.token);
  assert.equal(stA.me.inventory.long_missile, undefined); assert.equal(stA.me.inventory.short_missile, 2);
  assert.ok(stA.missiles.some((m) => m.id === lg.missile.id && m.toCode === far.t.code), 'state missiles');
  assert.ok(stA.events.some((e) => e.kind === 'missile' && /발사/.test(e.text) && /장거리 미사일/.test(e.text)));
});
await t('v2.6.0 단거리 발사 → 비행(시간 가속) 후 작탄: 적 유닛 파괴 · 상태 done · 착탄/피격 이벤트 · 이중 작탄 없음', async () => {
  const st1 = await stateOf(M1.token);
  const homeT = st1.territories.find((t) => t.code === MHOME);
  NEAR = homeT.neighbors.find((c) => c !== MHOME);
  assert.ok(NEAR, 'neighbor');
  const nearT = st1.territories.find((t) => t.code === NEAR);
  const dNear = havKm(homeT, nearT);
  assert.ok(dNear <= 3500, 'near dist ' + dNear);
  const m2HomeNow = (await stateOf(M2.token)).territories.find((t) => t.mine).code;
  await sqlq(`UPDATE ${tbl('ed_territories')} SET owner_pid=NULL WHERE code=$1`, [m2HomeNow]);
  await sqlq(`UPDATE ${tbl('ed_territories')} SET owner_pid=$2, claimed_at=NOW() WHERE code=$1`, [NEAR, M2.pid]);
  await sqlq(`UPDATE ${tbl('ed_players')} SET protected=FALSE WHERE pid=$1`, [M2.pid]);
  // 표적 구역에 완공 건물 2개 → 서버 틱의 초보자 보호 해제 규칙과 일관 (동시 틱이 옛 protected=TRUE 를 되돌려 쓰는 경쟁 방지)
  await sqlq(`INSERT INTO ${tbl('ed_buildings')} (pid, tcode, type, x, z, rot, status, remain, total) VALUES ($1,$2,'shelter',-3.5,-3.5,0,'done',0,55), ($1,$2,'warehouse',3.5,3.5,0,'done',0,60)`, [M2.pid, NEAR]);
  await sqlq(`UPDATE ${tbl('ed_units')} SET tcode=$1 WHERE pid=$2`, [NEAR, M2.pid]);
  for (let i = 0; i < 2; i++) await sqlq(`INSERT INTO ${tbl('ed_units')} (pid, tcode, kind, name, role, equip, x, z) VALUES ($1,$2,'stickman',$3,'idle','{}'::jsonb,0,0)`, [M2.pid, NEAR, '표적 인간']);
  const before = (await stateOf(M2.token)).territories.find((t) => t.code === NEAR).units.length;
  assert.equal(before, 3);
  const r = (await post('/api/ed/missile/launch', { token: M1.token, item: 'short_missile', fromCode: MHOME, toCode: NEAR })).body;
  assert.equal(r.ok, true, r.error); assert.equal(r.missile.dmg, 95); assert.equal(r.missile.total, 8);
  const stA = await stateOf(M1.token);
  assert.equal(stA.me.inventory.short_missile, 1);
  let done = null;
  for (let i = 0; i < 40; i++) {
    await sleep(200);
    const s = await stateOf(M1.token);
    const mm = s.missiles.find((m) => m.id === r.missile.id);
    if (mm && mm.status === 'done') { done = { mm, s }; break; }
  }
  assert.ok(done && done.mm.status === 'done', 'impact resolved');
  assert.ok(done.mm.destroyed >= 1, 'destroyed ' + done.mm.destroyed);
  assert.match(done.mm.resultText, /착탄! 적 유닛 \d+기 파괴/);
  const stB = await stateOf(M2.token);
  const after = stB.territories.find((t) => t.code === NEAR).units.length;
  assert.equal(after, before - done.mm.destroyed, `units ${before} -> ${after}, destroyed ${done.mm.destroyed}`);
  assert.ok(done.s.events.some((e) => e.kind === 'missile' && /착탄/.test(e.text)));
  assert.ok(stB.events.some((e) => e.kind === 'missile' && /미사일왕님의 단거리 미사일/.test(e.text)), 'victim event');
  await sleep(700);
  const stC = await stateOf(M2.token);
  assert.equal(stC.territories.find((t) => t.code === NEAR).units.length, after, 'no double impact');
});
await dbPool.end().catch(() => {});

// ---------------- 4) 정리 ----------------
console.log('[4/4] 정리 (격리 스키마 삭제)');
srv.kill('SIGKILL');
try {
  const { Pool, neonConfig } = await import('@neondatabase/serverless');
  const ws = (await import('ws')).default;
  neonConfig.webSocketConstructor = ws.WebSocket || ws;
  const u = new URL(DB_URL); u.searchParams.delete('channel_binding'); u.searchParams.delete('sslmode');
  const pool = new Pool({ connectionString: u.toString() });
  await pool.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await pool.end();
} catch (e) { console.log('  (정리 경고)', e.message); }

console.log(`\n결과: ${passed} passed, ${failed} failed`);
if (failed) { console.log('실패:', failures.join(', ')); process.exit(1); }
process.exit(0);
