// v2.2.0 프로덕션 초기화: ed_* 테이블만 비우고 동일 넓이 구역 200개(Z001~Z200) 시드로 교체한다. war_* 는 건드리지 않는다.
// 사용: CLAY_NEON_DATABASE_URL=... node tools/reset_prod_v220.mjs
import { Pool, neonConfig } from '@neondatabase/serverless';
import ws from 'ws';
import { loadTerritories } from '../lib/gamedata.js';

neonConfig.webSocketConstructor = ws.WebSocket || ws;
const raw = process.env.CLAY_NEON_DATABASE_URL || process.env.DATABASE_URL;
if (!raw) { console.error('CLAY_NEON_DATABASE_URL 없음'); process.exit(1); }
const u = new URL(raw); u.searchParams.delete('channel_binding'); u.searchParams.delete('sslmode');
const pool = new Pool({ connectionString: u.toString() });
const q = (text, params) => pool.query(text, params);

const warBefore = {};
for (const t of ['war_games', 'war_territories']) {
  try { warBefore[t] = (await q(`SELECT COUNT(*)::int AS c FROM ${t}`)).rows[0].c; } catch (_) { warBefore[t] = null; }
}

const edTables = (await q(`SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name LIKE 'ed\\_%' ORDER BY table_name`)).rows.map((r) => r.table_name);
console.log('ed tables:', edTables.join(', '));
if (edTables.length) await q(`TRUNCATE ${edTables.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`);

const list = loadTerritories();
let ok = 0, bad = 0;
for (const t of list) {
  if (!/^Z\d{3}$/.test(t.code) || !t.name || !t.lat) { bad++; continue; }
  await q(
    `INSERT INTO ed_territories (code, name, name_en, continent, continent_ko, subregion, subregion_ko, zone_no, biome, biome_ko, lat, lng, area_km, income, defense_base, neighbors)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [t.code, t.name, t.name_en, t.continent, t.continentKo, t.subregion, t.subregionKo, t.zoneNo, t.biome, t.biomeKo, t.lat, t.lng, t.areaKm, JSON.stringify(t.income), t.defenseBase, JSON.stringify(t.neighbors || [])]
  );
  ok++;
}
const terr = (await q('SELECT COUNT(*)::int AS c, COUNT(owner_pid)::int AS owned, MIN(area_km) AS min_a, MAX(area_km) AS max_a FROM ed_territories')).rows[0];
const players = (await q('SELECT COUNT(*)::int AS c FROM ed_players')).rows[0].c;
const units = (await q('SELECT COUNT(*)::int AS c FROM ed_units')).rows[0].c;
const warAfter = {};
for (const t of ['war_games', 'war_territories']) {
  try { warAfter[t] = (await q(`SELECT COUNT(*)::int AS c FROM ${t}`)).rows[0].c; } catch (_) { warAfter[t] = null; }
}
console.log('inserted', ok, 'bad', bad);
console.log('territories', JSON.stringify(terr), 'players', players, 'units', units);
console.log('war before', JSON.stringify(warBefore), 'after', JSON.stringify(warAfter));
await pool.end();
if (ok !== 200 || players !== 0 || terr.owned !== 0) process.exit(1);
