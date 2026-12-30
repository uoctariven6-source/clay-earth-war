// EARTH DOMINION v2.1.0 — 단위/API/WebSocket 테스트 (격리 스키마 사용, 프로덕션 데이터 미변경)
// 실행: node test/unit.mjs  (CLAY_NEON_DATABASE_URL 필요)
// v2.1.0 검증: 최소 시작 자원 · 무한정 자동 생산 없음 · 실제 왕복 채집(이동→채집→운반→납품) ·
//              느린 건설(45초~8분) · 제작 대기열(30초~3분) · 초기화된 월드
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { reverseGeocode, oceanName, WORLD_TERRITORIES } from '../lib/geo.js';
import { BUILDINGS, EQUIPMENT, RESEARCH, RESOURCES, STICKMAN, STARTER_RESOURCES, loadTerritories, territoryNodes, nodeTrip, NODE_YIELD, NODE_GATHER_SEC } from '../lib/gamedata.js';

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
  try { await fn(); passed++; console.log('  PASS', name); }
  catch (e) { failed++; failures.push(name); console.log('  FAIL', name, '-', e.message); }
}

// ---------------- 1) 정적 데이터 / 지오코딩 ----------------
console.log('[1/4] 데이터·역지오코딩·노드 정의');
await t('역지오코딩: 서울 -> 대한민국 · 동아시아 · 아시아', () => {
  const r = reverseGeocode(37.56, 126.97);
  assert.equal(r.kind, 'land'); assert.equal(r.country.nameKo, '대한민국');
  assert.equal(r.continent.ko, '아시아'); assert.equal(r.subregion.ko, '동아시아');
});
await t('역지오코딩: 카이로/파리/뉴욕/시드니/남극/태평양', () => {
  assert.equal(reverseGeocode(30.04, 31.24).country.nameKo, '이집트');
  assert.equal(reverseGeocode(48.86, 2.35).country.nameKo, '프랑스');
  assert.equal(reverseGeocode(40.71, -74.01).country.iso, 'US');
  assert.equal(reverseGeocode(-33.87, 151.21).continent.ko, '오세아니아');
  assert.equal(reverseGeocode(-80.0, 30.0).continent.ko, '남극');
  assert.equal(reverseGeocode(0, -150).kind, 'ocean');
  assert.equal(reverseGeocode('abc', 10), null);
  assert.equal(oceanName(-70, 0), '남극해');
  assert.equal(WORLD_TERRITORIES.length, 7);
});
await t('자원 9종 전체', () => {
  assert.equal(RESOURCES.length, 9);
  for (const k of ['iron', 'copper', 'coal', 'gold', 'stone', 'wood', 'food', 'oil', 'rare']) assert.ok(RESOURCES.some((r) => r.key === k), k);
});
await t('시작 자원은 극소량 (목재 10 · 석재 5 · 식량 20, 나머지 0)', () => {
  assert.deepEqual(STARTER_RESOURCES, { iron: 0, copper: 0, coal: 0, gold: 0, stone: 5, wood: 10, food: 20, oil: 0, rare: 0 });
});
await t('장비/무기 28종: 개인 13 · 지상 6 · 해상 5 · 항공 4 · 제작 30~180초', () => {
  assert.equal(EQUIPMENT.length, 28);
  const c = (cat) => EQUIPMENT.filter((e) => e.cat === cat).length;
  assert.equal(c('personal'), 13); assert.equal(c('ground'), 6); assert.equal(c('naval'), 5); assert.equal(c('air'), 4);
  assert.equal(EQUIPMENT.filter((e) => e.cat === 'personal' && e.slot === 'weapon').length, 9);
  for (const e of EQUIPMENT) {
    assert.ok(e.ko && e.cost && e.sec >= 30 && e.sec <= 200, `${e.id} sec=${e.sec}`);
  }
  assert.ok(STICKMAN.sec >= 30 && STICKMAN.sec <= 180);
});
await t('건물 19종 (기초 6 · 중급 6 · 고급 7) — 건설 시간 천천히: 기초 45~90초 · 중급 2~4분 · 고급 5~8분', () => {
  assert.equal(BUILDINGS.length, 19);
  const byTier = (t) => BUILDINGS.filter((b) => b.tier === t);
  assert.equal(byTier(1).length, 6); assert.equal(byTier(2).length, 6); assert.equal(byTier(3).length, 7);
  for (const b of byTier(1)) assert.ok(b.sec >= 45 && b.sec <= 90, `${b.id} ${b.sec}`);
  for (const b of byTier(2)) assert.ok(b.sec >= 120 && b.sec <= 240, `${b.id} ${b.sec}`);
  for (const b of byTier(3)) assert.ok(b.sec >= 300 && b.sec <= 480, `${b.id} ${b.sec}`);
});
await t('연구 12종 · 영토 175개(대한민국 수도 좌표)', () => {
  assert.equal(RESEARCH.length, 12);
  const list = loadTerritories();
  assert.equal(list.length, 175);
  const kr = list.find((x) => x.code === 'KR');
  assert.ok(kr && kr.name === '대한민국' && Math.abs(kr.lat - 37.56) < 0.2 && Math.abs(kr.lng - 126.97) < 0.2);
});
await t('영토별 3D 자원 노드: 12개 · 목재/석재/식량/광물 등 배치 · 기지 반경 5~14 유닛 · 왕복 시간 계산', () => {
  const kr = loadTerritories().find((x) => x.code === 'KR');
  const nodes = territoryNodes(kr);
  assert.equal(nodes.length, 12);
  for (const res of ['wood', 'stone', 'food', 'iron', 'copper', 'coal', 'gold', 'oil', 'rare']) assert.ok(nodes.some((n) => n.res === res), res);
  for (const n of nodes) {
    const d = Math.hypot(n.x, n.z);
    assert.ok(d >= 5 && d <= 14, `${n.id} d=${d}`);
    assert.equal(n.amount, NODE_YIELD[n.res]);
    assert.ok(n.gatherSec >= NODE_GATHER_SEC[n.kind] && n.gatherSec <= NODE_GATHER_SEC[n.kind] + 2);
    const trip = nodeTrip(n);
    assert.ok(trip.travel > 0 && trip.total === Math.round((trip.travel * 2 + trip.gather) * 10) / 10);
  }
  // 다른 바이옴은 구성이 달라도 결정적으로 동일한 목록
  const jp = loadTerritories().find((x) => x.code === 'JP');
  assert.deepEqual(territoryNodes(jp), territoryNodes(jp));
  assert.ok(territoryNodes(jp).length === 12);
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

await t('GET /api/health -> v2.1.0, db.connected', async () => {
  const { status, body } = await j('/api/health');
  assert.equal(status, 200); assert.equal(body.ok, true); assert.equal(body.version, '2.1.0'); assert.equal(body.db.connected, true);
});
await t('GET /api/ed/meta: 장비 28 · 건물 19 · 연구 12 · 자원 9 · 노드 정보', async () => {
  const { body } = await j('/api/ed/meta');
  assert.equal(body.equipment.length, 28); assert.equal(body.buildings.length, 19); assert.equal(body.research.length, 12); assert.equal(body.resources.length, 9);
  assert.ok(body.nodeYield && body.nodeYield.wood === 8);
});

// ---------------- 3) 정식 게임 루프 ----------------
console.log('[3/4] v2.1.0 게임 루프 (초기화·왕복 채집·느린 건설·제작 대기열·연구·군대·웹소켓)');
let A = null, B = null;
await t('입장: 빨간 졸라맨 · 대한민국 시작 · 초보자 보호 · 최소 시작 자원 · 노드 12개', async () => {
  const r = (await post('/api/ed/join', { nickname: '승훈' })).body;
  assert.equal(r.ok, true); A = r;
  const st = await stateOf(r.token);
  assert.equal(st.me.nickname, '승훈'); assert.equal(st.me.colorHex, '#dc1f1a'); assert.equal(st.me.protected, true);
  assert.equal(st.me.res.wood, 10); assert.equal(st.me.res.stone, 5); assert.equal(st.me.res.food, 20); assert.equal(st.me.res.iron, 0);
  assert.equal(Object.keys(st.me.res).length, 9); assert.equal(st.territories.length, 175);
  const home = st.territories.find((t) => t.mine); assert.equal(home.code, 'KR'); assert.equal(home.nodes.length, 12);
  assert.equal(st.myUnits.length, 1); assert.equal(st.myUnits[0].kind, 'stickman');
  assert.equal(st.players.length, 1, '월드에는 실제 플레이어 1명만');
  assert.equal(st.territories.filter((t) => t.owner).length, 1, '초기 월드는 비점령(내 영토 1개 외)');
});
await t('재접속: 같은 토큰으로 복구', async () => {
  const r = (await post('/api/ed/join', { nickname: '승훈', token: A.token })).body;
  assert.equal(r.ok, true); assert.equal(r.rejoined, true); assert.equal(r.pid, A.pid);
});
await t('두 번째 플레이어: 다른 색 · 다른 빈 영토 배정', async () => {
  const r = (await post('/api/ed/join', { nickname: '라이벌' })).body;
  assert.equal(r.ok, true); B = r;
  const st = await stateOf(r.token);
  assert.equal(st.me.colorHex, '#2b6bdc');
  const home = st.territories.find((t) => t.mine); assert.notEqual(home.code, 'KR'); assert.equal(st.me.protected, true);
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
  const node = st0.territories.find((t) => t.code === 'KR').nodes.find((n) => n.res === 'wood');
  const g = (await post('/api/ed/gather', { token: A.token, unitId, nodeId: node.id })).body;
  assert.equal(g.ok, true, g.error);
  assert.equal(g.gathering, true); assert.ok(g.trip.total > 10 && g.trip.travel > 0);
  let st = await stateOf(A.token);
  const gu = st.myUnits.find((u) => u.id === unitId).gather;
  assert.ok(gu, 'gather 상태 존재');
  assert.ok(['to_node', 'gather', 'return'].includes(gu.phase), gu.phase);
  assert.equal(gu.nodeId, node.id); assert.equal(gu.res, 'wood'); assert.equal(gu.amount, 8);
  assert.equal(st.myUnits.find((u) => u.id === unitId).role, 'gather');
  // 여러 틱 관찰: 목재 = 10 + 8 × 완료 왕복 횟수 (건물 없음 → 보너스 1배)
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
  const u = st.myUnits.find((x) => x.id === unitId);
  assert.equal(u.gather.phase === 'return' ? u.gather.carried : 0, u.gather.phase === 'return' ? 8 : 0);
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
await t('건설: 자원 차감 후 건설 시작 — 즉시 완공되지 않음 (기초 거주지 = 55초)', async () => {
  // 목재 45 · 석재 22까지 채집
  let r = await gatherUntil(A.token, 'wood', 45);
  await post('/api/ed/gather', { token: A.token, unitId: r.uid, nodeId: null });
  r = await gatherUntil(A.token, 'stone', 22);
  await post('/api/ed/gather', { token: A.token, unitId: r.uid, nodeId: null });
  const st0 = await stateOf(A.token);
  assert.ok(st0.me.res.wood >= 40 && st0.me.res.stone >= 20, JSON.stringify(st0.me.res));
  const b = (await post('/api/ed/build', { token: A.token, tcode: 'KR', type: 'shelter' })).body;
  assert.equal(b.ok, true, b.error);
  assert.equal(b.building.status, 'building');
  assert.equal(b.building.remain, 55, 'base 55s');
  assert.equal(b.building.total, 55);
  assert.ok(b.builder === unitId, '건설 담당 졸라맨 배정 ' + b.builder);
  assert.ok(b.res.wood <= st0.me.res.wood - 40 + 1e-6);
  usleep: {
    await sleep(400);
    const st = await stateOf(A.token);
    const cur = st.buildings.find((x) => x.type === 'shelter');
    assert.equal(cur.status, 'building', 'not instantly completed');
    assert.ok(cur.remain > 0 && cur.remain < 55, 'remain decreasing: ' + cur.remain);
    assert.equal(st.me.protected, true);
  }
  const t0 = Date.now();
  let done = false;
  while (Date.now() - t0 < 20000) { await sleep(300); const st = await stateOf(A.token); const cur = st.buildings.find((x) => x.type === 'shelter'); if (cur && cur.status === 'done') { done = true; break; } }
  assert.ok(done, 'shelter completes after its build time');
  const st = await stateOf(A.token);
  assert.equal(st.me.protected, true, '1 building only → still protected');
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
  // 작업장 비용: 목재 50 · 석재 40 · 철광석 20
  let st = await stateOf(A.token);
  if (st.me.res.wood < 50) { const r = await gatherUntil(A.token, 'wood', 51); st = r.st; await post('/api/ed/gather', { token: A.token, unitId, nodeId: null }); }
  if (st.me.res.stone < 40) { const r = await gatherUntil(A.token, 'stone', 41); st = r.st; await post('/api/ed/gather', { token: A.token, unitId, nodeId: null }); }
  if (st.me.res.iron < 20) { const r = await gatherUntil(A.token, 'iron', 21); st = r.st; await post('/api/ed/gather', { token: A.token, unitId, nodeId: null }); }
  const b = (await post('/api/ed/build', { token: A.token, tcode: 'KR', type: 'workshop' })).body;
  assert.equal(b.ok, true, b.error);
  assert.equal(b.building.remain, 80, 'workshop 80s (기초 45~90초)');
  assert.equal(b.builder, unitId);
  const t0 = Date.now(); let done = false;
  while (Date.now() - t0 < 25000) { await sleep(300); st = await stateOf(A.token); const cur = st.buildings.find((x) => x.type === 'workshop'); if (cur && cur.status === 'done') { done = true; break; } }
  assert.ok(done, 'workshop completes');
  assert.equal(st.me.protected, false);
  assert.ok(st.events.some((e) => /보호가 해제/.test(e.text)));
});
await t('연구: 연구소 필요 확인 후 농업 개량 연구 (60초, 즉시 완료 아님)', async () => {
  let st = await stateOf(A.token);
  const r0 = (await post('/api/ed/research', { token: A.token, tech: 'agri1' })).body;
  assert.equal(r0.ok, false); assert.match(r0.error, /연구소/);
  // 연구소 비용: 목재 60 · 석재 60 · 철광석 40
  const need = { wood: 60, stone: 60, iron: 40 };
  for (const [k, v] of Object.entries(need)) {
    st = await stateOf(A.token);
    if ((st.me.res[k] || 0) < v) { const r = await gatherUntil(A.token, k, v); await post('/api/ed/gather', { token: A.token, unitId, nodeId: null }); }
  }
  const b = (await post('/api/ed/build', { token: A.token, tcode: 'KR', type: 'lab' })).body;
  assert.equal(b.ok, true, b.error); assert.equal(b.building.remain, 180, 'lab 180s (중급 2~4분)');
  const t0 = Date.now(); let done = false;
  while (Date.now() - t0 < 25000) { await sleep(300); st = await stateOf(A.token); const cur = st.buildings.find((x) => x.type === 'lab'); if (cur && cur.status === 'done') { done = true; break; } }
  assert.ok(done, 'lab completes');
  // agri1: 식량 60 · 금 10
  for (const [k, v] of [['food', 60], ['gold', 10]]) {
    st = await stateOf(A.token);
    if ((st.me.res[k] || 0) < v) { const r = await gatherUntil(A.token, k, v); await post('/api/ed/gather', { token: A.token, unitId, nodeId: null }); }
  }
  const r = (await post('/api/ed/research', { token: A.token, tech: 'agri1' })).body;
  assert.equal(r.ok, true, r.error); assert.equal(r.research_queue.remain, 60); assert.ok(r.research_queue.total > 0);
  st = await stateOf(A.token);
  assert.ok(st.me.research_queue, 'research still running right after start');
  let agri = 0;
  for (let i = 0; i < 40; i++) { await sleep(250); st = await stateOf(A.token); if ((st.me.research || {}).agri1 === 1) { agri = 1; break; } }
  assert.equal(agri, 1); assert.equal(st.me.research_queue, null);
});
await t('생산: 졸라맨 훈련 (40초) — 즉시 나오지 않고 유닛 한도·자원 차감', async () => {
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
  assert.ok(two, 'second stickman trained');
});
await t('무기 제작소 없이 돌격소총 제작 불가 → 무기 제작소 건설(160초) → 제작 대기열 검증(돌격소총 45초 + 검과 방패 35초)', async () => {
  let st = await stateOf(A.token);
  const lock = (await post('/api/ed/craft', { token: A.token, item: 'assault_rifle' })).body;
  assert.equal(lock.ok, false); assert.match(lock.error, /무기 제작소/);
  // 무기 제작소: 석재 60 · 철광석 60 · 목재 30
  for (const [k, v] of [['stone', 60], ['iron', 60], ['wood', 30]]) {
    st = await stateOf(A.token);
    if ((st.me.res[k] || 0) < v) { await gatherUntil(A.token, k, v); await post('/api/ed/gather', { token: A.token, unitId, nodeId: null }); }
  }
  const b = (await post('/api/ed/build', { token: A.token, tcode: 'KR', type: 'weaponworks' })).body;
  assert.equal(b.ok, true, b.error); assert.equal(b.building.remain, 160, 'tier2 120~240s');
  const t0 = Date.now(); let ww = false;
  while (Date.now() - t0 < 30000) { await sleep(300); st = await stateOf(A.token); const cur = st.buildings.find((x) => x.type === 'weaponworks'); if (cur && cur.status === 'done') { ww = true; break; } }
  assert.ok(ww, 'weaponworks completes');
  // 재료: 돌격소총 { iron 35, wood 15, copper 10 } + 검과 방패 { iron 20, wood 10 }
  for (const [k, v] of [['iron', 56], ['wood', 26], ['copper', 11]]) {
    st = await stateOf(A.token);
    if ((st.me.res[k] || 0) < v) { await gatherUntil(A.token, k, v); await post('/api/ed/gather', { token: A.token, unitId, nodeId: null }); }
  }
  const c1 = (await post('/api/ed/craft', { token: A.token, item: 'assault_rifle' })).body;
  assert.equal(c1.ok, true, c1.error); assert.equal(c1.crafting.remain, 45); assert.equal(c1.queued, 0);
  const c2 = (await post('/api/ed/craft', { token: A.token, item: 'sword_shield' })).body;
  assert.equal(c2.ok, true, c2.error); assert.equal(c2.queued, 1, 'second item queued behind first');
  st = await stateOf(A.token);
  assert.ok(st.crafting.length >= 1, 'crafting rows present');
  if (st.crafting.length === 2) { assert.equal(st.crafting[0].item, 'assault_rifle'); assert.equal(st.crafting[1].item, 'sword_shield'); assert.ok(st.crafting[0].remain < 45, 'first item in progress'); }
  let got = null;
  for (let i = 0; i < 60; i++) {
    await sleep(250); st = await stateOf(A.token);
    if ((st.me.inventory.assault_rifle || 0) >= 1) { got = st; if ((st.me.inventory.sword_shield || 0) >= 1) break; }
  }
  assert.ok(got, 'assault_rifle crafted');
  assert.equal(got.me.inventory.assault_rifle, 1);
  for (let i = 0; i < 40; i++) { await sleep(250); st = await stateOf(A.token); if ((st.me.inventory.sword_shield || 0) >= 1) break; }
  assert.equal(st.me.inventory.sword_shield, 1, 'queued sword_shield crafted after');
});
await t('졸라맨 장착(돌격소총) → 공격력 상승 · 보관함에서 차감', async () => {
  let st = await stateOf(A.token);
  const u = st.myUnits.find((x) => x.kind === 'stickman' && x.tcode === 'KR');
  const before = u.stats.attack;
  const e = (await post('/api/ed/equip', { token: A.token, unitId: u.id, slot: 'weapon', item: 'assault_rifle' })).body;
  assert.equal(e.ok, true, e.error);
  st = await stateOf(A.token);
  const u2 = st.myUnits.find((x) => x.id === u.id);
  assert.equal(u2.equip.weapon, 'assault_rifle'); assert.ok(u2.stats.attack > before, `${before} -> ${u2.stats.attack}`);
  assert.equal(st.me.inventory.assault_rifle || 0, 0);
});
await t('초보자 보호 중 공격 불가', async () => {
  const stA = await stateOf(A.token);
  const homeB = (await stateOf(B.token)).territories.find((t) => t.mine).code;
  const unit = stA.myUnits.find((u) => u.kind === 'stickman' && u.tcode);
  const r = (await post('/api/ed/move', { token: A.token, kind: 'attack', from: unit.tcode, to: homeB, unitIds: [unit.id] })).body;
  assert.equal(r.ok, false); assert.match(r.error, /보호/);
});
await t('육로 점령: 조선민주주의인민공화국(KP) 파견 → 도착 후 내 영토', async () => {
  const st = await stateOf(A.token);
  const u = st.myUnits.find((x) => x.kind === 'stickman' && x.tcode === 'KR' && x.id !== unitId);
  assert.ok(u, 'unit at KR');
  const r = (await post('/api/ed/move', { token: A.token, kind: 'claim', from: 'KR', to: 'KP', unitIds: [u.id] })).body;
  assert.equal(r.ok, true, r.error); assert.equal(r.route.route, 'land');
  let st2 = null, mine = false;
  for (let i = 0; i < 30; i++) { await sleep(250); st2 = await stateOf(A.token); if (st2.territories.find((t) => t.code === 'KP').mine) { mine = true; break; } }
  assert.ok(mine, 'KP claimed');
  assert.ok(st2.events.some((e) => /점령/.test(e.text)));
});
await t('섬/바다 건너기: 항구·수송선 없이 일본(JP) 점령 불가', async () => {
  const st = await stateOf(A.token);
  const u = st.myUnits.find((x) => x.kind === 'stickman' && x.tcode === 'KR');
  if (!u) return;
  const r = (await post('/api/ed/move', { token: A.token, kind: 'claim', from: 'KR', to: 'JP', unitIds: [u.id] })).body;
  assert.equal(r.ok, false); assert.match(r.error, /항구|수송선|공항/);
});
await t('WebSocket: 두 클라이언트 인증 → 실시간 상태 푸시 · 접속 상태 · 채집 상태 동기화', async () => {
  const open = (token) => new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    const msgs = [];
    const t0 = Date.now();
    let done = false;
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
  const aCount = a.msgs.filter((m) => m.type === 'state').length;
  const homeB = (await stateOf(B.token)).territories.find((t) => t.mine).code;
  await post('/api/ed/build', { token: B.token, tcode: homeB, type: 'shelter' });
  let pushed = false;
  for (let i = 0; i < 50; i++) { await sleep(200); if (a.msgs.filter((m) => m.type === 'state').length > aCount) { pushed = true; break; } }
  assert.ok(pushed, 'A received pushed state after B action');
  a.ws.close(); b.ws.close();
});
await t('정적 자산 제공 (v2.1 클라이언트 모듈 포함)', async () => {
  for (const p of ['/', '/js/app.js', '/js/globe.js', '/js/regionworld.js', '/js/miniworld.js', '/js/models.js', '/js/worldkit.js', '/js/terrainfield.js', '/js/claytextures.js', '/js/labels.js', '/js/noise.js', '/js/vendor/three.module.min.js', '/assets/clay_color.webp', '/data/world_regions.json']) {
    const res = await fetch(BASE + p); assert.equal(res.status, 200, p);
  }
  const html = await (await fetch(BASE + '/')).text();
  assert.ok(html.includes('btnGather') && html.includes('statusBox'));
});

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
