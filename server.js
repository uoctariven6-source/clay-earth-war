// Clay Earth War — 서버 (Express + Neon Postgres)
// 1차: 클레이 3D 지구본 + 역지오코딩 + 전쟁 게임 기초(게임·영토·플레이어·액션)
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import { fileURLToPath } from 'node:url';
import { reverseGeocode, CONTINENT_KO, WORLD_TERRITORIES } from './lib/geo.js';
import { makePool, initDb } from './lib/db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const VERSION = '1.0.0';
export const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '64kb' }));

let pool = null;
let dbReady = false;
let dbError = null;

export async function connectDb() {
  try {
    pool = await makePool();
    if (!pool) { dbError = 'DATABASE_URL not set'; return false; }
    await initDb(pool);
    dbReady = true; dbError = null;
    return true;
  } catch (e) {
    dbError = String(e && e.message || e).slice(0, 300);
    dbReady = false;
    console.error('[db] init failed:', dbError);
    return false;
  }
}

export function setPoolForTest(p) { pool = p; dbReady = !!p; }

async function ensureDb() {
  if (dbReady && pool) return true;
  return connectDb();
}

// ---------------------------------------------------------------------------
// API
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
      const game = g.rows[0];
      for (const t of WORLD_TERRITORIES) {
        await client.query(
          `INSERT INTO war_territories (game_id, code, name, continent, lat, lng, terrain, income, defense)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [game.id, t.code, t.name, t.continent, t.lat, t.lng, t.terrain, t.income, t.defense]
        );
      }
      await client.query('COMMIT');
      res.status(201).json({ ok: true, game });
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
  const game = g.rows[0];
  const t = await pool.query('SELECT * FROM war_territories WHERE game_id = $1 ORDER BY id ASC', [game.id]);
  const p = await pool.query('SELECT player_code, nickname, faction, color, treasury, created_at FROM war_players WHERE game_id = $1 ORDER BY id ASC', [game.id]);
  const a = await pool.query('SELECT id, player_code, territory_code, action, payload, created_at FROM war_actions WHERE game_id = $1 ORDER BY id DESC LIMIT 20', [game.id]);
  return { game, territories: t.rows, players: p.rows, actions: a.rows };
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

// 정적 파일
app.use(express.static(path.join(__dirname, 'public'), {
  etag: true,
  maxAge: '1h',
  setHeaders(res, filePath) {
    if (filePath.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=86400');
  }
}));

app.use('/api', (req, res) => res.status(404).json({ ok: false, error: 'not found' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('[error]', err && err.message);
  res.status(500).json({ ok: false, error: '서버 오류' });
});

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => console.log(`[clay-earth-war] v${VERSION} listening on :${PORT}`));
  connectDb();
}
