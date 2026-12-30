// EARTH DOMINION — 서버 (Express + Neon Postgres + WebSocket) v2.6.0
// 1차: 클레이 3D 지구본 + 역지오코딩 + 전쟁 게임 기초(게임·영토·플레이어·액션)
// 2차: 단계별 재구성 씬 + 정식 게임 루프(입장·자원·건물·제작·연구·군대·전투·영토·멀티플레이)
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import express from 'express';
import { WebSocketServer } from 'ws';
import { fileURLToPath } from 'node:url';
import { reverseGeocode, CONTINENT_KO, WORLD_TERRITORIES } from './lib/geo.js';
import { makePool, initDb } from './lib/db.js';
import { createGame } from './lib/game.js';
import { META } from './lib/gamedata.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const VERSION = '2.6.0';
export const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

let pool = null;
let dbReady = false;
let dbError = null;
let game = null;

let connectPromise = null;
export function connectDb() {
  if (dbReady && pool) return Promise.resolve(true);
  if (connectPromise) return connectPromise;
  connectPromise = (async () => {
    try {
      pool = await makePool();
      if (!pool) { dbError = 'DATABASE_URL not set'; return false; }
      await initDb(pool);
      game = createGame(pool);
      await game.seedWorld();
      dbReady = true; dbError = null;
      return true;
    } catch (e) {
      dbError = String(e && e.message || e).slice(0, 300);
      dbReady = false;
      console.error('[db] init failed:', dbError);
      return false;
    } finally { connectPromise = null; }
  })();
  return connectPromise;
}

export function setPoolForTest(p) { pool = p; dbReady = !!p; game = createGame(p); }

async function ensureDb() {
  if (dbReady && pool) return true;
  return connectDb();
}

function tokenOf(req) {
  return (req.body && req.body.token) || req.headers['x-ed-token'] || req.query.token || '';
}

function edRoute(method, routePath, fn, { broadcast = true } = {}) {
  app[method](routePath, async (req, res, next) => {
    try {
      if (!(await ensureDb())) return res.status(503).json({ ok: false, error: 'DB 연결 안 됨' });
      const out = await fn(req);
      if (out && out.ok === false) return res.status(400).json(out);
      res.json(out);
      if (broadcast) scheduleBroadcast();
    } catch (e) { next(e); }
  });
}

// ---------------------------------------------------------------------------
// API (기존 1차 전쟁 게임 기초 — 그대로 유지)
// ---------------------------------------------------------------------------
app.get('/api/health', async (req, res) => {
  let connected = false;
  let latencyMs = null;
  try {
    if (!pool) await connectDb();
    if (pool) {
      const t0 = Date.now();
      await pool.query('SELECT 1');
      latencyMs = Date.now() - t0;
      connected = true;
    }
  } catch (e) {
    connected = false;
    dbError = String(e && e.message || e).slice(0, 300);
  }
  res.json({
    ok: true,
    name: 'clay-earth-war',
    version: VERSION,
    db: { connected, latencyMs, error: connected ? null : dbError },
    time: new Date().toISOString()
  });
});

app.get('/api/geo/reverse', (req, res) => {
  const { lat, lng } = req.query;
  const out = reverseGeocode(lat, lng);
  if (!out) return res.status(400).json({ ok: false, error: 'lat, lng 쿼리가 필요합니다 (lat: -90..90)' });
  res.json({ ok: true, ...out });
});

app.get('/api/war/meta', (req, res) => {
  res.json({
    ok: true,
    continents: Object.entries(CONTINENT_KO).map(([en, ko]) => ({ en, ko })),
    territories: WORLD_TERRITORIES
  });
});

app.get('/api/war/games', async (req, res, next) => {
  try {
    if (!(await ensureDb())) return res.status(503).json({ ok: false, error: 'DB 연결 안 됨' });
    const r = await pool.query(
      `SELECT g.id, g.code, g.name, g.status, g.max_players, g.turn, g.created_at,
              (SELECT COUNT(*)::int FROM war_territories t WHERE t.game_id = g.id) AS territory_count,
              (SELECT COUNT(*)::int FROM war_players p WHERE p.game_id = g.id) AS player_count
       FROM war_games g ORDER BY g.id ASC LIMIT 50`
    );
    res.json({ ok: true, games: r.rows });
  } catch (e) { next(e); }
});

app.post('/api/war/games', async (req, res, next) => {
  try {
    if (!(await ensureDb())) return res.status(503).json({ ok: false, error: 'DB 연결 안 됨' });
    const name = String(req.body && req.body.name || '').trim().slice(0, 60) || '이름 없는 전쟁';
    const maxPlayers = Math.min(16, Math.max(2, Number(req.body && req.body.maxPlayers) || 8));
    const code = 'g-' + crypto.randomBytes(4).toString('hex');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const g = await client.query(
        `INSERT INTO war_games (code, name, status, max_players, settings)
         VALUES ($1, $2, 'lobby', $3, '{"map":"clay-earth","mode":"conquest"}'::jsonb) RETURNING *`,
        [code, name, maxPlayers]
      );
      const gameRow = g.rows[0];
      for (const t of WORLD_TERRITORIES) {
        await client.query(
          `INSERT INTO war_territories (game_id, code, name, continent, lat, lng, terrain, income, defense)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [gameRow.id, t.code, t.name, t.continent, t.lat, t.lng, t.terrain, t.income, t.defense]
        );
      }
      await client.query('COMMIT');
      res.status(201).json({ ok: true, game: gameRow });
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  } catch (e) { next(e); }
});

async function loadGame(code) {
  const g = await pool.query('SELECT * FROM war_games WHERE code = $1', [code]);
  if (!g.rows.length) return null;
  const gameRow = g.rows[0];
  const t = await pool.query('SELECT * FROM war_territories WHERE game_id = $1 ORDER BY id ASC', [gameRow.id]);
  const p = await pool.query('SELECT player_code, nickname, faction, color, treasury, created_at FROM war_players WHERE game_id = $1 ORDER BY id ASC', [gameRow.id]);
  const a = await pool.query('SELECT id, player_code, territory_code, action, payload, created_at FROM war_actions WHERE game_id = $1 ORDER BY id DESC LIMIT 20', [gameRow.id]);
  return { game: gameRow, territories: t.rows, players: p.rows, actions: a.rows };
}

app.get('/api/war/games/:code', async (req, res, next) => {
  try {
    if (!(await ensureDb())) return res.status(503).json({ ok: false, error: 'DB 연결 안 됨' });
    const data = await loadGame(String(req.params.code).slice(0, 32));
    if (!data) return res.status(404).json({ ok: false, error: '게임을 찾을 수 없습니다' });
    res.json({ ok: true, ...data });
  } catch (e) { next(e); }
});

app.post('/api/war/games/:code/players', async (req, res, next) => {
  try {
    if (!(await ensureDb())) return res.status(503).json({ ok: false, error: 'DB 연결 안 됨' });
    const data = await loadGame(String(req.params.code).slice(0, 32));
    if (!data) return res.status(404).json({ ok: false, error: '게임을 찾을 수 없습니다' });
    const nickname = String(req.body && req.body.nickname || '').trim().slice(0, 20);
    if (!nickname) return res.status(400).json({ ok: false, error: '닉네임을 입력하세요' });
    if (data.players.length >= data.game.max_players) return res.status(409).json({ ok: false, error: '정원이 가득 찼습니다' });
    const colors = ['#3b82f6', '#ef4444', '#22c55e', '#eab308', '#a855f7', '#f97316', '#14b8a6', '#ec4899'];
    const playerCode = 'p-' + crypto.randomBytes(4).toString('hex');
    const r = await pool.query(
      `INSERT INTO war_players (game_id, player_code, nickname, faction, color, treasury)
       VALUES ($1, $2, $3, $4, $5, 100) RETURNING player_code, nickname, faction, color, treasury, created_at`,
      [data.game.id, playerCode, nickname, String(req.body.faction || '').slice(0, 20), colors[data.players.length % colors.length]]
    );
    await pool.query(
      `INSERT INTO war_actions (game_id, player_code, action, payload) VALUES ($1, $2, 'join', $3)`,
      [data.game.id, playerCode, JSON.stringify({ nickname })]
    );
    res.status(201).json({ ok: true, player: r.rows[0] });
  } catch (e) { next(e); }
});

app.post('/api/war/games/:code/territories/:tcode/claim', async (req, res, next) => {
  try {
    if (!(await ensureDb())) return res.status(503).json({ ok: false, error: 'DB 연결 안 됨' });
    const data = await loadGame(String(req.params.code).slice(0, 32));
    if (!data) return res.status(404).json({ ok: false, error: '게임을 찾을 수 없습니다' });
    const playerCode = String(req.body && req.body.playerCode || '');
    const player = data.players.find((p) => p.player_code === playerCode);
    if (!player) return res.status(403).json({ ok: false, error: '게임에 참가한 플레이어만 영토를 점령할 수 있습니다' });
    const terr = data.territories.find((t) => t.code === req.params.tcode);
    if (!terr) return res.status(404).json({ ok: false, error: '영토를 찾을 수 없습니다' });
    if (terr.owner_code) return res.status(409).json({ ok: false, error: '이미 점령된 영토입니다' });
    const r = await pool.query(
      `UPDATE war_territories SET owner_code = $1, garrison = 1, control_score = control_score + 1, updated_at = NOW()
       WHERE id = $2 AND owner_code IS NULL RETURNING *`,
      [playerCode, terr.id]
    );
    if (!r.rows.length) return res.status(409).json({ ok: false, error: '이미 점령된 영토입니다' });
    await pool.query(
      `INSERT INTO war_actions (game_id, player_code, territory_code, action, payload) VALUES ($1, $2, $3, 'claim', $4)`,
      [data.game.id, playerCode, terr.code, JSON.stringify({ nickname: player.nickname })]
    );
    res.json({ ok: true, territory: r.rows[0] });
  } catch (e) { next(e); }
});

// ---------------------------------------------------------------------------
// API — EARTH DOMINION 정식 월드 (v2.0.0)
// ---------------------------------------------------------------------------
app.get('/api/ed/meta', (req, res) => res.json({ ok: true, version: VERSION, ...META }));

edRoute('post', '/api/ed/join', (req) => game.join(req.body && req.body.nickname, req.body && req.body.token));
// v2.4.1 — 닉네임·비밀번호 계정 저장(현재 세션에 비밀번호 부여) · 로그인(다른 기기 이어하기)
edRoute('post', '/api/ed/register', (req) => game.register(tokenOf(req), req.body || {}));
edRoute('post', '/api/ed/login', (req) => game.login(req.body || {}));
edRoute('get', '/api/ed/state', (req) => game.getState(tokenOf(req)), { broadcast: false });
edRoute('post', '/api/ed/build', (req) => game.build(tokenOf(req), req.body || {}));
edRoute('post', '/api/ed/craft', (req) => game.craft(tokenOf(req), req.body || {}));
edRoute('post', '/api/ed/research', (req) => game.research(tokenOf(req), req.body || {}));
edRoute('post', '/api/ed/role', (req) => game.setRole(tokenOf(req), req.body || {}));
edRoute('post', '/api/ed/equip', (req) => game.equip(tokenOf(req), req.body || {}));
edRoute('post', '/api/ed/move', (req) => game.move(tokenOf(req), req.body || {}));
edRoute('post', '/api/ed/position', (req) => game.setPosition(tokenOf(req), req.body || {}));
edRoute('post', '/api/ed/building/move', (req) => game.moveBuilding(tokenOf(req), req.body || {}));
edRoute('post', '/api/ed/gather', (req) => game.gather(tokenOf(req), req.body || {}));
// v2.6.0 — 3D 장거리 미사일 발사 (미사일 기지 완공 + 보유 미사일 소모 · 사거리·초보자 보호 검사)
// 발사 직후 비행이 끝나는 시각에 맞춰 tickMissiles + 방송을 예약해, 착탄 폭발이 정시에 모든 클라이언트에 보이게 한다.
app.post('/api/ed/missile/launch', async (req, res, next) => {
  try {
    if (!(await ensureDb())) return res.status(503).json({ ok: false, error: 'DB 연결 안 됨' });
    const out = await game.launchMissile(tokenOf(req), req.body || {});
    if (out && out.ok === false) return res.status(400).json(out);
    res.json(out);
    scheduleBroadcast();
    if (out && out.ok && out.flightSec) {
      const ts = Number(game.timeScale) || 1;
      const ms = Math.max(40, Math.round((out.flightSec * 1000) / ts) + 60);
      setTimeout(async () => {
        try { if (dbReady && game) { await game.tickMissiles(); scheduleBroadcast(0); } } catch (_) {}
      }, ms);
    }
  } catch (e) { next(e); }
});
app.post('/api/ed/route', async (req, res, next) => {
  try {
    if (!(await ensureDb())) return res.status(503).json({ ok: false, error: 'DB 연결 안 됨' });
    const pr = await game.playerByToken(tokenOf(req));
    if (!pr) return res.status(400).json({ ok: false, error: '인증 실패' });
    const { from, to } = req.body || {};
    const unitIds = (req.body && req.body.unitIds) || [];
    const units = unitIds.length ? (await pool.query('SELECT * FROM ed_units WHERE id = ANY($1::int[])', [unitIds])).rows : (await pool.query(`SELECT * FROM ed_units WHERE pid=$1 AND tcode=$2`, [pr.pid, from])).rows;
    const route = await game.routeInfo(pr.pid, from, to, units, pr);
    res.json({ ok: true, ...route });
  } catch (e) { next(e); }
});

// ---------------------------------------------------------------------------
// 정적 파일
// ---------------------------------------------------------------------------
app.use(express.static(path.join(__dirname, 'public'), {
  etag: true,
  maxAge: '1h',
  setHeaders(res, filePath) {
    if (filePath.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=86400');
    else if (/\.(html|js|css)$/i.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
  }
}));

app.use('/api', (req, res) => res.status(404).json({ ok: false, error: 'not found' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('[error]', err && err.message);
  res.status(500).json({ ok: false, error: '서버 오류' });
});

// ---------------------------------------------------------------------------
// HTTP + WebSocket 서버 (실시간 멀티플레이 동기화)
// ---------------------------------------------------------------------------
export const server = http.createServer(app);
const sockets = new Map(); // ws -> { pid, token }
let broadcastTimer = null;
let broadcasting = false;
let lastBroadcast = 0;

export function scheduleBroadcast(delay = 120) {
  if (broadcastTimer) return;
  broadcastTimer = setTimeout(() => { broadcastTimer = null; doBroadcast(); }, delay);
}

async function doBroadcast() {
  if (broadcasting || !dbReady || !game) return;
  broadcasting = true;
  try {
    for (const [ws, info] of sockets) {
      if (!info.token || ws.readyState !== 1) continue;
      const st = await game.getState(info.token);
      if (st && st.ok) ws.send(JSON.stringify({ type: 'state', state: st }));
    }
    lastBroadcast = Date.now();
  } catch (e) { /* ignore */ }
  broadcasting = false;
}

// v2.4.1 — 200개 구역의 자원 노드까지 상태에 포함되어 페이로드가 커졌으므로 WebSocket 메시지 압축을 켠다
const wss = new WebSocketServer({ server, path: '/ws', perMessageDeflate: { threshold: 1024, zlibDeflateOptions: { level: 6 } } });
wss.on('connection', (ws) => {
  sockets.set(ws, { pid: null, token: null });
  ws.on('message', async (raw) => {
    try {
      const msg = JSON.parse(String(raw).slice(0, 4096));
      if (msg.type === 'auth' && msg.token && game && dbReady) {
        const pr = await game.playerByToken(msg.token);
        if (pr) {
          sockets.set(ws, { pid: pr.pid, token: msg.token });
          game._online.add(pr.pid);
          const st = await game.getState(msg.token);
          if (st && st.ok) ws.send(JSON.stringify({ type: 'state', state: st }));
          ws.send(JSON.stringify({ type: 'presence', online: [...game._online] }));
          scheduleBroadcast(80);
        } else {
          ws.send(JSON.stringify({ type: 'auth_fail' }));
        }
      } else if (msg.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', t: Date.now() }));
      }
    } catch (_) { /* ignore */ }
  });
  ws.on('close', () => {
    const info = sockets.get(ws);
    sockets.delete(ws);
    if (info && info.pid && game) {
      const still = [...sockets.values()].some((x) => x.pid === info.pid);
      if (!still) game._online.delete(info.pid);
      scheduleBroadcast(80);
    }
  });
});

export function onlinePids() { return game ? [...game._online] : []; }

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const PORT = Number(process.env.PORT) || 3000;
  server.listen(PORT, '0.0.0.0', () => console.log(`[clay-earth-war] v${VERSION} listening on :${PORT}`));
  connectDb().then(() => {
    if (dbReady) console.log('[clay-earth-war] DB ready · world seeded');
  });
  // 서버 틱: 오프라인 플레이어도 시간에 따라 자원·건설·연구·이동이 진행된다
  setInterval(async () => {
    if (!dbReady || !game) return;
    await game.tickAll();
    if (sockets.size) await doBroadcast();
  }, 4000);
}
