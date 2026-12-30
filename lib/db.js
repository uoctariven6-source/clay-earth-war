// Neon Postgres 연결 계층 (프로덕션: pg Pool / 샌드박스·테스트: @neondatabase/serverless WebSocket)
import pg from 'pg';
import { WORLD_TERRITORIES } from './geo.js';

const { Pool } = pg;

export function cleanDbUrl(raw) {
  try {
    const u = new URL(raw);
    u.searchParams.delete('channel_binding');
    u.searchParams.delete('sslmode');
    return u.toString();
  } catch (_) { return raw; }
}

let schemaClient = null;

export async function makePool({ connectionString = process.env.DATABASE_URL, driver = process.env.DB_DRIVER || 'pg', schema = process.env.PGSCHEMA || '' } = {}) {
  if (!connectionString) return null;
  let p;
  if (driver === 'neon') {
    const { Pool: NeonPool, neonConfig } = await import('@neondatabase/serverless');
    const ws = (await import('ws')).default;
    neonConfig.webSocketConstructor = ws.WebSocket || ws;
    p = new NeonPool({ connectionString: cleanDbUrl(connectionString) });
  } else {
    let conn = connectionString;
    let options;
    if (schema) {
      const u = new URL(connectionString);
      u.host = u.host.replace('-pooler', '');
      conn = u.toString();
      options = `-c search_path=${schema},public`;
      const boot = new pg.Client({ connectionString: conn, options, ssl: { rejectUnauthorized: false } });
      await boot.connect();
      await boot.query(`CREATE SCHEMA IF NOT EXISTS "${schema.replace(/"/g, '')}"`);
      await boot.end();
    }
    p = new Pool({ connectionString: conn, options, ssl: { rejectUnauthorized: false }, max: 6, idleTimeoutMillis: 30000, connectionTimeoutMillis: 15000 });
  }
  if (schema) {
    await p.query(`CREATE SCHEMA IF NOT EXISTS "${schema.replace(/"/g, '')}"`);
    schemaClient = await p.connect();
    await schemaClient.query(`SET search_path TO "${schema.replace(/"/g, '')}"`);
    const orig = p.query.bind(p);
    p.query = (...args) => schemaClient.query(...args);
    p._origQuery = orig;
    // 격리 스키마에서는 트랜잭션용 connect()도 같은 전용 커넥션을 쓰게 한다
    p.connect = async () => ({ query: (...args) => schemaClient.query(...args), release: () => {} });
  }
  return p;
}

// 손실 없는 IF NOT EXISTS 마이그레이션만 사용한다.
export async function initDb(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS war_games (
      id SERIAL PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'lobby',
      max_players INTEGER NOT NULL DEFAULT 8,
      turn INTEGER NOT NULL DEFAULT 0,
      settings JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      started_at TIMESTAMPTZ,
      ended_at TIMESTAMPTZ
    );
    CREATE TABLE IF NOT EXISTS war_territories (
      id SERIAL PRIMARY KEY,
      game_id INTEGER NOT NULL REFERENCES war_games(id) ON DELETE CASCADE,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      continent TEXT NOT NULL DEFAULT '',
      lat DOUBLE PRECISION NOT NULL,
      lng DOUBLE PRECISION NOT NULL,
      terrain TEXT NOT NULL DEFAULT 'plain',
      income INTEGER NOT NULL DEFAULT 1,
      defense INTEGER NOT NULL DEFAULT 1,
      owner_code TEXT,
      garrison INTEGER NOT NULL DEFAULT 0,
      control_score INTEGER NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (game_id, code)
    );
    CREATE TABLE IF NOT EXISTS war_players (
      id SERIAL PRIMARY KEY,
      game_id INTEGER NOT NULL REFERENCES war_games(id) ON DELETE CASCADE,
      player_code TEXT NOT NULL,
      nickname TEXT NOT NULL,
      faction TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '#3b82f6',
      treasury INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (game_id, player_code)
    );
    CREATE TABLE IF NOT EXISTS war_actions (
      id SERIAL PRIMARY KEY,
      game_id INTEGER NOT NULL REFERENCES war_games(id) ON DELETE CASCADE,
      player_code TEXT,
      territory_code TEXT,
      action TEXT NOT NULL,
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_war_territories_game ON war_territories(game_id);
    CREATE INDEX IF NOT EXISTS idx_war_actions_game ON war_actions(game_id, id DESC);
  `);

  // 기본 전쟁 게임(세계 대전 · 1차)과 대륙 7개 영토 시드
  const g = await pool.query(
    `INSERT INTO war_games (code, name, status, max_players, settings)
     VALUES ('world', '세계 대전 · 1차', 'lobby', 8, '{"map":"clay-earth","mode":"conquest"}'::jsonb)
     ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`
  );
  const gameId = g.rows[0].id;
  for (const t of WORLD_TERRITORIES) {
    await pool.query(
      `INSERT INTO war_territories (game_id, code, name, continent, lat, lng, terrain, income, defense)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (game_id, code) DO NOTHING`,
      [gameId, t.code, t.name, t.continent, t.lat, t.lng, t.terrain, t.income, t.defense]
    );
  }
  return gameId;
}
