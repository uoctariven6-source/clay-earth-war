// EARTH DOMINION v2.0.0 — 단위/API/WebSocket 테스트 (격리 스키마 사용, 프로덕션 데이터 미변경)
// 실행: node test/unit.mjs  (CLAY_NEON_DATABASE_URL 필요)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { reverseGeocode, oceanName, WORLD_TERRITORIES } from '../lib/geo.js';
import { BUILDINGS, EQUIPMENT, RESEARCH, RESOURCES, loadTerritories } from '../lib/gamedata.js';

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
console.log('[1/4] 데이터·역지오코딩');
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
await t('장비/무기 28종: 개인 13 · 지상 6 · 해상 5 · 항공 4', () => {
  assert.equal(EQUIPMENT.length, 28);
  const c = (cat) => EQUIPMENT.filter((e) => e.cat === cat).length;
  assert.equal(c('personal'), 13); assert.equal(c('ground'), 6); assert.equal(c('naval'), 5); assert.equal(c('air'), 4);
  const personal = EQUIPMENT.filter((e) => e.cat === 'personal');
  assert.equal(personal.filter((e) => e.slot === 'weapon').length, 9);
  assert.equal(personal.filter((e) => e.slot === 'armor').length, 1);
  assert.equal(personal.filter((e) => e.slot === 'helmet').length, 1);
  assert.equal(personal.filter((e) => e.slot === 'acc').length, 2);
  for (const e of EQUIPMENT) {
    assert.ok(e.ko && e.attack != null && e.range != null && e.speed != null && e.defense != null, e.id);
    assert.ok(e.cost && Object.keys(e.cost).length > 0 && e.sec > 0 && e.req, e.id);
  }
});
await t('건물 19종 (기초 6 · 중급 6 · 고급 7)', () => {
  assert.equal(BUILDINGS.length, 19);
  assert.equal(BUILDINGS.filter((b) => b.tier === 1).length, 6);
  assert.equal(BUILDINGS.filter((b) => b.tier === 2).length, 6);
  assert.equal(BUILDINGS.filter((b) => b.tier === 3).length, 7);
  for (const b of BUILDINGS) assert.ok(b.ko && b.cost && b.sec > 0 && b.desc, b.id);
});
await t('연구 12종 · 영토 목록(175개, 대한민국 수도 좌표)', () => {
  assert.equal(RESEARCH.length, 12);
  const list = loadTerritories();
  assert.equal(list.length, 175);
  const kr = list.find((x) => x.code === 'KR');
  assert.ok(kr); assert.equal(kr.name, '대한민국'); assert.ok(Math.abs(kr.lat - 37.56) < 0.2 && Math.abs(kr.lng - 126.97) < 0.2);
  assert.ok(list.some((x) => x.biome === 'desert') && list.some((x) => x.biome === 'mountain') && list.some((x) => x.biome === 'island'));
});

// ---------------- 2) 서버 부팅 (ED_TIME_SCALE=40 으로 시간 가속) ----------------
console.log('[2/4] 서버 부팅 (격리 스키마 ' + SCHEMA + ')');
const srv = spawn(process.execPath, ['server.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: DB_URL, DB_DRIVER: 'neon', PGSCHEMA: SCHEMA, ED_TIME_SCALE: '40' },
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

await t('GET /api/health -> v2.0.0, db.connected', async () => {
  const { status, body } = await j('/api/health');
  assert.equal(status, 200); assert.equal(body.ok, true); assert.equal(body.version, '2.0.0'); assert.equal(body.db.connected, true);
});
await t('GET /api/ed/meta: 장비 28 · 건물 19 · 연구 12 · 자원 9', async () => {
  const { body } = await j('/api/ed/meta');
  assert.equal(body.equipment.length, 28); assert.equal(body.buildings.length, 19); assert.equal(body.research.length, 12); assert.equal(body.resources.length, 9);
});
await t('기존 war API 유지: /api/war/meta · /api/war/games(world)', async () => {
  const m = await j('/api/war/meta'); assert.equal(m.body.territories.length, 7);
  const g = await j('/api/war/games'); assert.ok(g.body.games.find((x) => x.code === 'world'));
});

// ---------------- 3) 정식 게임 루프 ----------------
console.log('[3/4] 정식 게임 루프 (입장·영토·자원·건물·제작·연구·군대·전투·멀티플레이)');
let A = null, B = null;
await t('입장: 닉네임 → 빨간 졸라맨, 대한민국 시작, 초보자 보호, 자원 9종 지급', async () => {
  const r = (await post('/api/ed/join', { nickname: '승훈' })).body;
  assert.equal(r.ok, true); A = r;
  const st = await stateOf(r.token);
  assert.equal(st.me.nickname, '승훈'); assert.equal(st.me.colorHex, '#dc1f1a'); assert.equal(st.me.protected, true);
  assert.ok(st.me.res.iron >= 120 && st.me.res.iron < 135, 'starter iron'); assert.equal(Object.keys(st.me.res).length, 9); assert.equal(st.territories.length, 175);
  const home = st.territories.find((t) => t.mine); assert.equal(home.code, 'KR');
  assert.equal(st.myUnits.length, 1); assert.equal(st.myUnits[0].kind, 'stickman');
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
await t('초보자 보호 중 공격 불가', async () => {
  const stA = await stateOf(A.token);
  const homeB = (await stateOf(B.token)).territories.find((t) => t.mine).code;
  const unit = stA.myUnits[0];
  const r = (await post('/api/ed/move', { token: A.token, kind: 'attack', from: 'KR', to: homeB, unitIds: [unit.id] })).body;
  assert.equal(r.ok, false); assert.match(r.error, /보호/);
});
await t('건설 1: 작업장 (자원 차감, 건설 시간)', async () => {
  const r = (await post('/api/ed/build', { token: A.token, tcode: 'KR', type: 'workshop' })).body;
  assert.equal(r.ok, true); assert.ok(r.building.remain > 0);
  assert.ok(r.res.wood < 300, 'wood deducted');
});
await t('건설 잠금: 연구소 없이 고급 건물(대형 공장) 불가', async () => {
  const r = (await post('/api/ed/build', { token: A.token, tcode: 'KR', type: 'factory' })).body;
  assert.equal(r.ok, false); assert.match(r.error, /연구소/);
});
await sleep(700);
await t('건설 완료(시간 경과) → 작업장 완공', async () => {
  const st = await stateOf(A.token);
  const w = st.buildings.find((b) => b.type === 'workshop'); assert.equal(w.status, 'done');
});
await t('건설 2: 연구소 → 두 건물 완공 시 초보자 보호 해제', async () => {
  const r = (await post('/api/ed/build', { token: A.token, tcode: 'KR', type: 'lab' })).body;
  assert.equal(r.ok, true, r.error);
  await sleep(700);
  const st = await stateOf(A.token);
  assert.equal(st.buildings.find((b) => b.type === 'lab').status, 'done');
  assert.equal(st.me.protected, false);
  assert.ok(st.events.some((e) => /보호가 해제/.test(e.text)));
});
await t('연구: 연구소 필요 확인 후 농업 개량 연구 완료', async () => {
  const st0 = await stateOf(A.token);
  assert.ok(st0.me.res.food >= 60);
  const r = (await post('/api/ed/research', { token: A.token, tech: 'agri1' })).body;
  assert.equal(r.ok, true, r.error); assert.ok(r.research_queue.remain > 0);
  await sleep(700);
  const st = await stateOf(A.token);
  assert.equal(st.me.research.agri1, 1); assert.equal(st.me.research_queue, null);
});
await t('생산: 졸라맨 훈련 → 유닛 증가', async () => {
  const r = (await post('/api/ed/craft', { token: A.token, item: 'stickman' })).body;
  assert.equal(r.ok, true, r.error); assert.equal(r.crafting.kind, 'unit');
  await sleep(500);
  const st = await stateOf(A.token);
  assert.equal(st.myUnits.filter((u) => u.kind === 'stickman').length, 2);
});
await t('생산 잠금: 무기 제작소 없이 돌격소총 제작 불가', async () => {
  const r = (await post('/api/ed/craft', { token: A.token, item: 'assault_rifle' })).body;
  assert.equal(r.ok, false); assert.match(r.error, /무기 제작소/);
});
await t('무기 제작 → 보관함 → 졸라맨 장착(능력치 상승)', async () => {
  // 자원 보충을 위해 잠시 대기(가속 틱)
  let st = await stateOf(A.token);
  for (let i = 0; i < 30 && (st.me.res.iron < 80 || st.me.res.stone < 60 || st.me.res.wood < 30); i++) { await sleep(300); st = await stateOf(A.token); }
  const b = (await post('/api/ed/build', { token: A.token, tcode: 'KR', type: 'weaponworks' })).body;
  assert.equal(b.ok, true, b.error);
  await sleep(700);
  st = await stateOf(A.token);
  for (let i = 0; i < 40 && (st.me.res.iron < 35 || st.me.res.wood < 15 || st.me.res.copper < 10); i++) { await sleep(300); st = await stateOf(A.token); }
  const c = (await post('/api/ed/craft', { token: A.token, item: 'assault_rifle' })).body;
  assert.equal(c.ok, true, c.error);
  await sleep(500);
  st = await stateOf(A.token);
  assert.equal(st.me.inventory.assault_rifle, 1);
  const u = st.myUnits.find((x) => x.kind === 'stickman' && x.tcode === 'KR');
  const before = u.stats.attack;
  const e = (await post('/api/ed/equip', { token: A.token, unitId: u.id, slot: 'weapon', item: 'assault_rifle' })).body;
  assert.equal(e.ok, true, e.error);
  st = await stateOf(A.token);
  const u2 = st.myUnits.find((x) => x.id === u.id);
  assert.equal(u2.equip.weapon, 'assault_rifle'); assert.ok(u2.stats.attack > before, `${before} -> ${u2.stats.attack}`);
  assert.equal(st.me.inventory.assault_rifle || 0, 0);
});
await t('역할 지정: 채집/전투 등', async () => {
  const st = await stateOf(A.token);
  const u = st.myUnits.find((x) => x.kind === 'stickman' && x.tcode === 'KR');
  const r = (await post('/api/ed/role', { token: A.token, unitId: u.id, role: 'gather' })).body;
  assert.equal(r.ok, true); assert.equal(r.role, 'gather');
});
await t('육로 점령: 조선민주주의인민공화국(KP) 파견 → 도착 후 내 영토', async () => {
  const st = await stateOf(A.token);
  const u = st.myUnits.find((x) => x.kind === 'stickman' && x.tcode === 'KR');
  const r = (await post('/api/ed/move', { token: A.token, kind: 'claim', from: 'KR', to: 'KP', unitIds: [u.id] })).body;
  assert.equal(r.ok, true, r.error); assert.equal(r.route.route, 'land');
  await sleep(900);
  const st2 = await stateOf(A.token);
  assert.ok(st2.territories.find((t) => t.code === 'KP').mine);
  assert.ok(st2.events.some((e) => /점령/.test(e.text)));
});
await t('섬/바다 건너기: 항구·수송선 없이 일본(JP) 점령 불가', async () => {
  const st = await stateOf(A.token);
  const u = st.myUnits.find((x) => x.kind === 'stickman' && x.tcode === 'KR');
  if (!u) return; // 이동 중이면 생략 방지용
  const r = (await post('/api/ed/move', { token: A.token, kind: 'claim', from: 'KR', to: 'JP', unitIds: [u.id] })).body;
  assert.equal(r.ok, false); assert.match(r.error, /항구|수송선|공항/);
});
await t('보호 중 상대 공격 차단 + 비보호 상대 공격은 전투 판정', async () => {
  const stA = await stateOf(A.token);
  const homeB = (await stateOf(B.token)).territories.find((t) => t.mine);
  const u = stA.myUnits.find((x) => x.kind === 'stickman' && x.tcode === 'KR') || stA.myUnits[0];
  // B는 아직 보호 중
  let r = (await post('/api/ed/move', { token: A.token, kind: 'attack', from: u.tcode === '__moving__' ? 'KR' : u.tcode, to: homeB.code, unitIds: [u.id] })).body;
  assert.equal(r.ok, false); assert.match(r.error, /보호/);
  // B가 건물 2개를 지어 보호 해제
  for (const type of ['shelter', 'shelter']) { await post('/api/ed/build', { token: B.token, tcode: homeB.code, type }); await sleep(350); }
  await sleep(600);
  const stB = await stateOf(B.token);
  assert.equal(stB.me.protected, false);
  // A가 공격 파견 (KP→B 영토는 다른 대륙이면 불가할 수 있으니 KR에서)
  const from = stA.territories.find((t) => t.mine && t.code === 'KR') ? 'KR' : 'KP';
  const unit = (await stateOf(A.token)).myUnits.find((x) => x.kind === 'stickman' && x.tcode === from);
  if (unit) {
    const mv = (await post('/api/ed/move', { token: A.token, kind: 'attack', from, to: homeB.code, unitIds: [unit.id] })).body;
    if (mv.ok) {
      await sleep(1400);
      const stB2 = await stateOf(B.token);
      assert.ok(stB2.events.some((e) => e.kind === 'battle'), 'battle event recorded');
      const stA2 = await stateOf(A.token);
      const done = stA2.movements.find((m) => m.status === 'done');
      assert.ok(done === undefined || done.result, 'movement resolved');
    } else {
      // 다른 대륙/거리 초과라면 경로 오류가 정상
      assert.match(mv.error, /대륙|거리|항구|공항|경로/);
    }
  }
});
await t('오프라인 자원 생산: 시간이 지나면 자원이 늘어난다(저장 한도 적용)', async () => {
  const st1 = await stateOf(A.token);
  await sleep(900);
  const st2 = await stateOf(A.token);
  const sum = (r) => Object.values(r).reduce((a, b) => a + b, 0);
  assert.ok(sum(st2.me.res) > sum(st1.me.res), `${sum(st1.me.res)} -> ${sum(st2.me.res)}`);
  assert.ok(Object.values(st2.me.res).every((v) => v <= st2.me.cap + 0.01));
});
await t('WebSocket: 두 클라이언트 인증 → 실시간 상태 푸시 · 접속 상태', async () => {
  const open = (token) => new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    const msgs = [];
    const t0 = Date.now();
    let done = false;
    const finish = () => { if (done) return; done = true; resolve({ ws, msgs }); };
    ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token })));
    ws.on('message', (raw) => {
      try { msgs.push(JSON.parse(String(raw))); } catch (_) {}
      if (msgs.some((m) => m.type === 'state') && msgs.some((m) => m.type === 'presence')) finish();
    });
    ws.on('error', reject);
    const iv = setInterval(() => { if (Date.now() - t0 > 8000) { clearInterval(iv); finish(); } }, 100);
  });
  const a = await open(A.token);
  const b = await open(B.token);
  assert.ok(a.msgs.some((m) => m.type === 'state' && m.state.me.nickname === '승훈'), 'A got state: ' + JSON.stringify(a.msgs.map((m) => m.type)));
  assert.ok(b.msgs.some((m) => m.type === 'state' && m.state.me.nickname === '라이벌'), 'B got state: ' + JSON.stringify(b.msgs.map((m) => m.type)));
  const pres = b.msgs.find((m) => m.type === 'presence');
  assert.ok(pres && pres.online.length >= 2, 'presence online >= 2: ' + JSON.stringify(b.msgs.map((m) => m.type)));
  // B가 건물 건설 → A도 상태 푸시로 받는다
  const aCount = a.msgs.filter((m) => m.type === 'state').length;
  const homeB = (await stateOf(B.token)).territories.find((t) => t.mine).code;
  await post('/api/ed/build', { token: B.token, tcode: homeB, type: 'lumber' });
  let pushed = false;
  for (let i = 0; i < 40; i++) { await sleep(200); if (a.msgs.filter((m) => m.type === 'state').length > aCount) { pushed = true; break; } }
  assert.ok(pushed, 'A received pushed state after B action');
  a.ws.close(); b.ws.close();
});
await t('정적 자산 제공 (v2 클라이언트 모듈 포함)', async () => {
  for (const p of ['/', '/js/app.js', '/js/globe.js', '/js/regionworld.js', '/js/miniworld.js', '/js/models.js', '/js/worldkit.js', '/js/terrainfield.js', '/js/claytextures.js', '/js/noise.js', '/js/vendor/three.module.min.js', '/assets/clay_color.webp', '/data/world_regions.json']) {
    const res = await fetch(BASE + p); assert.equal(res.status, 200, p);
  }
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
