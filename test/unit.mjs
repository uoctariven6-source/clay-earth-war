// EARTH DOMINION — 단위/API 테스트 (격리 스키마 사용, 프로덕션 데이터 미변경)
// 실행: DATABASE_URL 없이 DB_DRIVER=neon + CLAY_NEON_DATABASE_URL 로 로컬 실행
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { reverseGeocode, oceanName, WORLD_TERRITORIES } from '../lib/geo.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DB_URL = process.env.CLAY_NEON_DATABASE_URL || process.env.DATABASE_URL || '';
const SCHEMA = 'clay_test_' + crypto.randomBytes(4).toString('hex');
const PORT = 4400 + Math.floor(Math.random() * 200);
const BASE = `http://127.0.0.1:${PORT}`;

let passed = 0, failed = 0;
const failures = [];
async function t(name, fn) {
  try { await fn(); passed++; console.log('  PASS', name); }
  catch (e) { failed++; failures.push(name); console.log('  FAIL', name, '-', e.message); }
}

// ---------------- 지오코딩 단위 테스트 ----------------
console.log('[1/3] 역지오코딩');
await t('서울 -> 대한민국 · 동아시아 · 아시아', () => {
  const r = reverseGeocode(37.56, 126.97);
  assert.equal(r.kind, 'land');
  assert.equal(r.country.nameKo, '대한민국');
  assert.equal(r.continent.ko, '아시아');
  assert.equal(r.subregion.ko, '동아시아');
});
await t('카이로 -> 이집트 · 아프리카', () => {
  const r = reverseGeocode(30.04, 31.24);
  assert.equal(r.country.nameKo, '이집트');
  assert.equal(r.continent.ko, '아프리카');
});
await t('파리 -> 프랑스 · 유럽', () => {
  const r = reverseGeocode(48.86, 2.35);
  assert.equal(r.country.nameKo, '프랑스');
  assert.equal(r.continent.ko, '유럽');
});
await t('뉴욕 -> 미국 · 북아메리카', () => {
  const r = reverseGeocode(40.71, -74.01);
  assert.equal(r.country.iso, 'US');
  assert.equal(r.continent.ko, '북아메리카');
});
await t('시드니 -> 오스트레일리아 · 오세아니아', () => {
  const r = reverseGeocode(-33.87, 151.21);
  assert.equal(r.continent.ko, '오세아니아');
});
await t('남극 대륙 -> 남극', () => {
  const r = reverseGeocode(-80.0, 30.0);
  assert.equal(r.kind, 'land');
  assert.equal(r.continent.ko, '남극');
});
await t('태평양 한가운데 -> 바다 · 태평양', () => {
  const r = reverseGeocode(0, -150);
  assert.equal(r.kind, 'ocean');
  assert.equal(r.ocean, '태평양');
  assert.equal(r.country, null);
});
await t('대서양 -> 바다 · 대서양', () => {
  assert.equal(reverseGeocode(30, -40).ocean, '대서양');
  assert.equal(reverseGeocode(-20, -20).ocean, '대서양');
});
await t('인도양 -> 바다 · 인도양', () => {
  assert.equal(reverseGeocode(-10, 75).ocean, '인도양');
});
await t('북극해 -> 바다 · 북극해', () => {
  assert.equal(reverseGeocode(80, 0).ocean, '북극해');
});
await t('경도 정규화 (370 -> 10)', () => {
  const r = reverseGeocode(30.04, 391.24);
  assert.equal(r.country.nameKo, '이집트');
});
await t('잘못된 입력 -> null', () => {
  assert.equal(reverseGeocode('abc', 10), null);
  assert.equal(reverseGeocode(200, 10), null);
});
await t('oceanName 경계값', () => {
  assert.equal(oceanName(-70, 0), '남극해');
  assert.equal(oceanName(70, 0), '북극해');
});
await t('기본 영토 7개 대륙', () => {
  assert.equal(WORLD_TERRITORIES.length, 7);
  assert.ok(WORLD_TERRITORIES.some((t2) => t2.code === 'asia'));
});

// ---------------- 서버 부팅 ----------------
console.log('[2/3] 서버 부팅 (격리 스키마 ' + SCHEMA + ')');
const srv = spawn(process.execPath, ['server.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: DB_URL, DB_DRIVER: 'neon', PGSCHEMA: SCHEMA },
  stdio: ['ignore', 'pipe', 'pipe']
});
let srvLog = '';
srv.stdout.on('data', (d) => { srvLog += d; });
srv.stderr.on('data', (d) => { srvLog += d; });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let up = false;
for (let i = 0; i < 60; i++) {
  try { const r = await fetch(BASE + '/api/health'); if (r.ok) { up = true; break; } } catch (_) {}
  await sleep(300);
}
if (!up) { console.error('server failed to start:', srvLog.slice(0, 800)); process.exit(1); }
const j = async (p, opt) => {
  const res = await fetch(BASE + p, opt);
  let body = null;
  try { body = await res.json(); } catch (_) {}
  return { status: res.status, body };
};
const post = (p, data) => j(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data || {}) });

await t('GET /api/health -> ok, v1.0.0, db.connected', async () => {
  const { status, body } = await j('/api/health');
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.name, 'clay-earth-war');
  assert.equal(body.version, '1.0.0');
  assert.equal(body.db.connected, true);
});
await t('GET /api/geo/reverse?lat&lng (서울)', async () => {
  const { status, body } = await j('/api/geo/reverse?lat=37.56&lng=126.97');
  assert.equal(status, 200);
  assert.equal(body.label, '대한민국 · 동아시아');
  assert.equal(body.continent.ko, '아시아');
});
await t('GET /api/geo/reverse 잘못된 값 -> 400', async () => {
  const { status } = await j('/api/geo/reverse?lat=abc&lng=1');
  assert.equal(status, 400);
});
await t('GET /api/war/meta', async () => {
  const { status, body } = await j('/api/war/meta');
  assert.equal(status, 200);
  assert.equal(body.territories.length, 7);
  assert.ok(body.continents.some((c) => c.ko === '아시아'));
});
await t('GET /api/war/games: 시드 게임 world 포함', async () => {
  const { status, body } = await j('/api/war/games');
  assert.equal(status, 200);
  const world = body.games.find((g) => g.code === 'world');
  assert.ok(world, 'world game seeded');
  assert.equal(world.territory_count, 7);
});
await t('GET /api/war/games/world: 영토 7개 + 대륙명', async () => {
  const { status, body } = await j('/api/war/games/world');
  assert.equal(status, 200);
  assert.equal(body.territories.length, 7);
  assert.ok(body.territories.some((t2) => t2.name === '아시아'));
  assert.equal(body.game.status, 'lobby');
});
let newGame = null;
await t('POST /api/war/games: 새 게임 생성(영토 자동 시드)', async () => {
  const { status, body } = await post('/api/war/games', { name: '테스트 전쟁', maxPlayers: 4 });
  assert.equal(status, 201);
  assert.ok(/^g-[0-9a-f]{8}$/.test(body.game.code));
  newGame = body.game;
  const g = await j(`/api/war/games/${newGame.code}`);
  assert.equal(g.body.territories.length, 7);
  assert.equal(g.body.game.max_players, 4);
});
let player = null;
await t('POST players: 참가 + 기본 색상 부여', async () => {
  const { status, body } = await post(`/api/war/games/${newGame.code}/players`, { nickname: '승훈' });
  assert.equal(status, 201);
  assert.equal(body.player.nickname, '승훈');
  assert.equal(body.player.color, '#3b82f6');
  player = body.player;
});
await t('POST claim: 영토 점령 성공', async () => {
  const { status, body } = await post(`/api/war/games/${newGame.code}/territories/asia/claim`, { playerCode: player.player_code });
  assert.equal(status, 200);
  assert.equal(body.territory.owner_code, player.player_code);
  assert.equal(body.territory.garrison, 1);
});
await t('POST claim: 이미 점령된 영토 -> 409', async () => {
  const { status } = await post(`/api/war/games/${newGame.code}/territories/asia/claim`, { playerCode: player.player_code });
  assert.equal(status, 409);
});
await t('POST claim: 미참가 플레이어 -> 403', async () => {
  const { status } = await post(`/api/war/games/${newGame.code}/territories/europe/claim`, { playerCode: 'p-unknown' });
  assert.equal(status, 403);
});
await t('POST players: 닉네임 없음 -> 400', async () => {
  const { status } = await post(`/api/war/games/${newGame.code}/players`, { nickname: '  ' });
  assert.equal(status, 400);
});
await t('GET 알 수 없는 API -> 404 JSON', async () => {
  const { status, body } = await j('/api/nope');
  assert.equal(status, 404);
  assert.equal(body.ok, false);
});
await t('정적 자산 제공 (index, three 번들, 텍스처 3종, 지오 데이터)', async () => {
  for (const p of ['/', '/js/globe.js', '/js/figures.js', '/js/vendor/three.module.min.js', '/js/vendor/OrbitControls.js',
    '/assets/clay_color.webp', '/assets/clay_height.png', '/assets/clay_normal.webp', '/data/world_regions.json']) {
    const res = await fetch(BASE + p, { method: 'GET' });
    assert.equal(res.status, 200, p);
  }
});

// ---------------- 정리 ----------------
console.log('[3/3] 정리 (격리 스키마 삭제)');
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
