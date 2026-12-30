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
  await initEdDb(pool);
  return gameId;
}

// EARTH DOMINION 정식 월드 스키마 (v2.0.0) — 기존 war_* 테이블은 그대로 유지
let edInited = false;
export async function initEdDb(pool) {
  if (edInited) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ed_players (
      pid TEXT PRIMARY KEY,
      token TEXT UNIQUE NOT NULL,
      nickname TEXT NOT NULL,
      color_idx INTEGER NOT NULL DEFAULT 0,
      color_hex TEXT NOT NULL DEFAULT '#dc1f1a',
      color_ko TEXT NOT NULL DEFAULT '빨간',
      protected BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_tick TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      res JSONB NOT NULL DEFAULT '{}'::jsonb,
      research JSONB NOT NULL DEFAULT '{}'::jsonb,
      research_queue JSONB,
      inventory JSONB NOT NULL DEFAULT '{}'::jsonb,
      stats JSONB NOT NULL DEFAULT '{}'::jsonb,
      home_code TEXT
    );
    CREATE TABLE IF NOT EXISTS ed_territories (
      code TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      name_en TEXT NOT NULL DEFAULT '',
      continent TEXT NOT NULL DEFAULT '',
      continent_ko TEXT NOT NULL DEFAULT '',
      subregion TEXT NOT NULL DEFAULT '',
      subregion_ko TEXT NOT NULL DEFAULT '',
      zone_no INTEGER,
      neighbors JSONB NOT NULL DEFAULT '[]'::jsonb,
      biome TEXT NOT NULL DEFAULT 'plains',
      biome_ko TEXT NOT NULL DEFAULT '',
      lat DOUBLE PRECISION NOT NULL,
      lng DOUBLE PRECISION NOT NULL,
      area_km INTEGER NOT NULL DEFAULT 0,
      income JSONB NOT NULL DEFAULT '{}'::jsonb,
      defense_base INTEGER NOT NULL DEFAULT 10,
      owner_pid TEXT,
      claimed_at TIMESTAMPTZ,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS ed_buildings (
      id SERIAL PRIMARY KEY,
      pid TEXT NOT NULL,
      tcode TEXT NOT NULL,
      type TEXT NOT NULL,
      x REAL NOT NULL DEFAULT 0,
      z REAL NOT NULL DEFAULT 0,
      rot REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'building',
      remain REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS ed_units (
      id SERIAL PRIMARY KEY,
      pid TEXT NOT NULL,
      tcode TEXT,
      kind TEXT NOT NULL DEFAULT 'stickman',
      name TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL DEFAULT 'idle',
      equip JSONB NOT NULL DEFAULT '{}'::jsonb,
      x REAL NOT NULL DEFAULT 0,
      z REAL NOT NULL DEFAULT 0,
      heading REAL NOT NULL DEFAULT 0,
      hp REAL NOT NULL DEFAULT 100,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS ed_crafting (
      id SERIAL PRIMARY KEY,
      pid TEXT NOT NULL,
      tcode TEXT NOT NULL,
      item TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'equip',
      remain REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS ed_movements (
      id SERIAL PRIMARY KEY,
      pid TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'claim',
      route TEXT NOT NULL DEFAULT 'land',
      from_code TEXT NOT NULL,
      to_code TEXT NOT NULL,
      unit_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
      remain REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'moving',
      result JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS ed_events (
      id SERIAL PRIMARY KEY,
      ts TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      pid TEXT,
      tcode TEXT,
      kind TEXT NOT NULL DEFAULT 'info',
      text TEXT NOT NULL,
      data JSONB NOT NULL DEFAULT '{}'::jsonb
    );
    CREATE TABLE IF NOT EXISTS ed_gather (
      unit_id INTEGER PRIMARY KEY,
      pid TEXT NOT NULL,
      tcode TEXT NOT NULL,
      node_id TEXT NOT NULL,
      res TEXT NOT NULL,
      amount REAL NOT NULL DEFAULT 0,
      phase TEXT NOT NULL DEFAULT 'to_node',
      remain REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      t_travel REAL NOT NULL DEFAULT 0,
      t_gather REAL NOT NULL DEFAULT 0,
      x REAL NOT NULL DEFAULT 0,
      z REAL NOT NULL DEFAULT 0,
      trips INTEGER NOT NULL DEFAULT 0,
      carried REAL NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_ed_buildings_pid ON ed_buildings(pid);
    CREATE INDEX IF NOT EXISTS idx_ed_buildings_tcode ON ed_buildings(tcode);
    CREATE INDEX IF NOT EXISTS idx_ed_units_pid ON ed_units(pid);
    CREATE INDEX IF NOT EXISTS idx_ed_units_tcode ON ed_units(tcode);
    CREATE INDEX IF NOT EXISTS idx_ed_events_id ON ed_events(id DESC);
    CREATE INDEX IF NOT EXISTS idx_ed_gather_pid ON ed_gather(pid);
    CREATE TABLE IF NOT EXISTS ed_missiles (
      id SERIAL PRIMARY KEY,
      pid TEXT NOT NULL,
      missile_item TEXT NOT NULL,
      from_code TEXT NOT NULL,
      to_code TEXT NOT NULL,
      from_lat DOUBLE PRECISION,
      from_lng DOUBLE PRECISION,
      to_lat DOUBLE PRECISION,
      to_lng DOUBLE PRECISION,
      dmg INT NOT NULL,
      total DOUBLE PRECISION NOT NULL,
      remain DOUBLE PRECISION NOT NULL,
      status TEXT NOT NULL DEFAULT 'flying',
      result JSONB,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_ed_missiles_status ON ed_missiles(status, id DESC);
  `);
  // v2.1.0 — 건설 담당 인간 (기존 DB에도 무손실 추가)
  await pool.query(`ALTER TABLE ed_buildings ADD COLUMN IF NOT EXISTS builder_unit INTEGER`);
  // v2.2.0 — 동일 넓이 구역(인접 구역·세부 권역·구역 번호) 컬럼 무손실 추가
  await pool.query(`ALTER TABLE ed_territories ADD COLUMN IF NOT EXISTS subregion TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE ed_territories ADD COLUMN IF NOT EXISTS subregion_ko TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE ed_territories ADD COLUMN IF NOT EXISTS zone_no INTEGER`);
  await pool.query(`ALTER TABLE ed_territories ADD COLUMN IF NOT EXISTS neighbors JSONB NOT NULL DEFAULT '[]'::jsonb`);
  await pool.query(`ALTER TABLE ed_players ADD COLUMN IF NOT EXISTS home_code TEXT`);
  // v2.4.1 — 닉네임·비밀번호 계정 (기존 게스트 행 무손실, NULL 허용 컬럼만 추가)
  await pool.query(`ALTER TABLE ed_players ADD COLUMN IF NOT EXISTS auth_name TEXT`);
  await pool.query(`ALTER TABLE ed_players ADD COLUMN IF NOT EXISTS pw_hash TEXT`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS ed_players_auth_name_uq ON ed_players (auth_name) WHERE auth_name IS NOT NULL`);
  edInited = true;
}
