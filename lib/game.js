// EARTH DOMINION — 서버 권위 게임 엔진 (v2.0.0)
// 지속형 월드: 입장·자원·건물·제작·연구·군대·이동·전투·영토 점령
import crypto from 'node:crypto';
import {
  RESOURCES, RESOURCE_KEYS, RESOURCE_KO, STARTER_RESOURCES, BASE_CAP, WAREHOUSE_CAP,
  PLAYER_PALETTE, BUILDINGS, BUILDING_MAP, EQUIPMENT, EQUIPMENT_MAP, STICKMAN, CRAFTABLES,
  RESEARCH, RESEARCH_MAP, META, canAfford, payCost, unitStats, unitPower, stickmanStats, loadTerritories,
  territoryNodes, nodeTrip, zoneCodeAt, unitToLatLng, zoneResourceList, MISSILE_MAP
} from './gamedata.js';

const AIR_KINDS = new Set(['fighter', 'transport_plane', 'helicopter', 'scout_drone']);
const NAVAL_KINDS = new Set(['transport_ship', 'destroyer', 'carrier', 'submarine', 'scout_ship']);

const MAX_OFFLINE_SEC = 3 * 86400;

// ---------------------------------------------------------------------------
// v2.4.1 — 닉네임·비밀번호 계정 (Node 내장 crypto.scryptSync, 추가 의존성 없음)
// ---------------------------------------------------------------------------
export function normAuthName(nick) {
  return String(nick || '').trim().toLowerCase();
}

export function hashPassword(pw) {
  const saltHex = crypto.randomBytes(16).toString('hex');
  const derivedHex = crypto.scryptSync(String(pw), saltHex, 64).toString('hex');
  return `${saltHex}:${derivedHex}`;
}

export function verifyPassword(pw, stored) {
  try {
    if (typeof stored !== 'string' || !stored.includes(':')) return false;
    const [saltHex, hex] = stored.split(':');
    if (!saltHex || !hex) return false;
    const expected = Buffer.from(hex, 'hex');
    if (!expected.length) return false;
    const actual = crypto.scryptSync(String(pw), saltHex, 64);
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch (_) { return false; }
}

function haversine(a, b) {
  const R = 6371;
  const toRad = (d) => d * Math.PI / 180;
  const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function createGame(pool, { timeScale = Number(process.env.ED_TIME_SCALE) || 1 } = {}) {
  const T = () => timeScale;
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const round2 = (v) => Math.round(v * 100) / 100;

  async function q(sql, params) { return pool.query(sql, params); }

  const hostingOnline = new Set();
  // 같은 플레이어에 대한 동시 요청 직렬화 (중복 지급/이중 차감 방지)
  const locks = new Map();
  function withLock(key, fn) {
    const prev = locks.get(key) || Promise.resolve();
    const next = prev.then(fn, fn);
    locks.set(key, next.catch(() => {}));
    return next;
  }

  // -------------------------------------------------------------------------
  // 월드 초기화 (영토 시드: 존재하지 않는 코드만 INSERT — 기존 소유권 유지)
  // -------------------------------------------------------------------------
  async function seedWorld() {
    const list = loadTerritories();
    const codes = list.map((t) => t.code);
    // v2.2.0 — 새 동일 넓이 구역 시드로 교체: 미점령 상태의 옛 국가 영토 행은 정리
    await q(`DELETE FROM ed_territories WHERE owner_pid IS NULL AND NOT (code = ANY($1::text[]))`, [codes]);
    const existing = new Set((await q('SELECT code FROM ed_territories')).rows.map((r) => r.code));
    for (const t of list) {
      if (existing.has(t.code)) continue;
      await q(
        `INSERT INTO ed_territories (code, name, name_en, continent, continent_ko, subregion, subregion_ko, zone_no, biome, biome_ko, lat, lng, area_km, income, defense_base, neighbors)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, name_en = EXCLUDED.name_en, continent = EXCLUDED.continent, continent_ko = EXCLUDED.continent_ko,
           subregion = EXCLUDED.subregion, subregion_ko = EXCLUDED.subregion_ko, zone_no = EXCLUDED.zone_no,
           biome = EXCLUDED.biome, biome_ko = EXCLUDED.biome_ko, lat = EXCLUDED.lat, lng = EXCLUDED.lng, area_km = EXCLUDED.area_km,
           income = EXCLUDED.income, defense_base = EXCLUDED.defense_base, neighbors = EXCLUDED.neighbors
         WHERE ed_territories.owner_pid IS NULL`,
        [t.code, t.name, t.name_en, t.continent, t.continentKo, t.subregion, t.subregionKo, t.zoneNo, t.biome, t.biomeKo, t.lat, t.lng, t.areaKm, JSON.stringify(t.income), t.defenseBase, JSON.stringify(t.neighbors || [])]
      );
    }
  }

  async function event(pid, kind, text, { tcode = null, data = {} } = {}) {
    await q('INSERT INTO ed_events (pid, tcode, kind, text, data) VALUES ($1,$2,$3,$4,$5)', [pid, tcode, kind, text.slice(0, 400), JSON.stringify(data)]);
  }

  // -------------------------------------------------------------------------
  // 입장 / 플레이어
  // -------------------------------------------------------------------------
  async function join(nicknameIn, tokenIn) {
    const nickname = String(nicknameIn || '').trim().slice(0, 16) || '인간';
    if (tokenIn) {
      const r = await q('SELECT * FROM ed_players WHERE token=$1', [String(tokenIn)]);
      if (r.rows.length) {
        await q('UPDATE ed_players SET last_seen = NOW(), nickname = $2 WHERE pid = $1', [r.rows[0].pid, nickname]);
        await tick(r.rows[0].pid);
        return { ok: true, token: r.rows[0].token, pid: r.rows[0].pid, rejoined: true, registered: Boolean(r.rows[0].pw_hash) };
      }
    }
    // v2.4.1 — 이미 비밀번호가 등록된 닉네임으로는 새 게스트를 만들지 않고 로그인으로 안내한다
    const reg = await q('SELECT 1 FROM ed_players WHERE auth_name=$1 AND pw_hash IS NOT NULL LIMIT 1', [normAuthName(nickname)]);
    if (reg.rows.length) {
      return { ok: false, error: '이미 비밀번호가 등록된 닉네임입니다. 로그인 탭을 이용해 주세요.', needLogin: true };
    }
    const cnt = Number((await q('SELECT COUNT(*)::int AS c FROM ed_players')).rows[0].c);
    const ci = cnt % PLAYER_PALETTE.length;
    const pal = PLAYER_PALETTE[ci];
    const pid = 'p-' + crypto.randomBytes(4).toString('hex');
    const token = crypto.randomBytes(16).toString('hex');

    // 초기 정착: 비어 있는 동일 넓이 구역 1개 (서울 권역 Z001 우선, 이미 점령됐으면 무작위 빈 구역)
    // 모든 구역의 면적이 같으므로 어느 구역에서 시작하든 정확히 동일한 넓이의 영토로 출발한다.
    const HOME_ZONE = 'Z001';
    let home = null;
    const unowned = await q(`SELECT code, name, lat, lng FROM ed_territories WHERE owner_pid IS NULL`);
    if (unowned.rows.length) {
      home = unowned.rows.find((r) => r.code === HOME_ZONE) || unowned.rows[Math.floor(Math.random() * unowned.rows.length)];
    } else {
      const land = await q(`SELECT code, name, lat, lng FROM ed_territories WHERE biome <> 'island'`);
      home = land.rows[Math.floor(Math.random() * land.rows.length)];
    }
    const res = { ...STARTER_RESOURCES };
    await q(
      `INSERT INTO ed_players (pid, token, nickname, color_idx, color_hex, color_ko, protected, res, stats, home_code)
       VALUES ($1,$2,$3,$4,$5,$6,TRUE,$7,$8,$9)`,
      [pid, token, nickname, ci, pal.hex, pal.ko, JSON.stringify(res), JSON.stringify({ battlesWon: 0, battlesLost: 0, claimed: 0, built: 0, crafted: 0, joinedAt: new Date().toISOString() }), home && unowned.rows.length ? home.code : null]
    );
    if (home && unowned.rows.length) {
      await q(`UPDATE ed_territories SET owner_pid=$1, claimed_at=NOW(), updated_at=NOW() WHERE code=$2 AND owner_pid IS NULL`, [pid, home.code]);
    }
    const tcode = home ? home.code : null;
    const name = `${pal.ko} 인간`;
    await q(`INSERT INTO ed_units (pid, tcode, kind, name, role, equip, x, z) VALUES ($1,$2,'stickman',$3,'idle','{}'::jsonb,0,0)`, [pid, tcode, name]);
    await event(pid, 'join', `${nickname}님이 ${home ? home.name : '육지'}에서 첫 인간으로 시작했습니다.`, { tcode });
    return { ok: true, token, pid, rejoined: false, home: tcode };
  }

  // -------------------------------------------------------------------------
  // v2.4.1 — 닉네임·비밀번호 계정 저장 / 로그인
  // -------------------------------------------------------------------------
  // 지금 플레이 중인 게스트 행에 그대로 비밀번호를 붙인다 (pid·token·영토·유닛·건물·자원 불변)
  async function register(tokenIn, { nickname: nickIn, password: pwIn } = {}) {
    const pr = await playerByToken(tokenIn);
    if (!pr) return { ok: false, error: '인증 실패' };
    const nickname = String(nickIn || '').trim();
    const password = String(pwIn == null ? '' : pwIn);
    if (nickname.length < 1 || nickname.length > 16) return { ok: false, error: '닉네임은 1~16자로 입력해 주세요.' };
    if (password.length < 4 || password.length > 64) return { ok: false, error: '비밀번호는 4~64자로 입력해 주세요.' };
    const authName = normAuthName(nickname);
    const taken = await q('SELECT pid FROM ed_players WHERE auth_name=$1 AND pid<>$2 LIMIT 1', [authName, pr.pid]);
    if (taken.rows.length) return { ok: false, error: '이미 등록된 닉네임입니다.' };
    let row;
    try {
      const r = await q(
        `UPDATE ed_players SET nickname=$2, auth_name=$3, pw_hash=$4, last_seen=NOW() WHERE pid=$1 RETURNING token, pid, nickname`,
        [pr.pid, nickname, authName, hashPassword(password)]
      );
      row = r.rows[0];
    } catch (e) {
      if (e && e.code === '23505') return { ok: false, error: '이미 등록된 닉네임입니다.' };
      throw e;
    }
    if (!row) return { ok: false, error: '인증 실패' };
    await event(pr.pid, 'account', `${nickname} 계정에 비밀번호가 등록되었습니다.`, {});
    return { ok: true, token: row.token, pid: row.pid, nickname: row.nickname, registered: true };
  }

  async function login({ nickname: nickIn, password: pwIn } = {}) {
    const authName = normAuthName(nickIn);
    const password = String(pwIn == null ? '' : pwIn);
    const bad = { ok: false, error: '닉네임 또는 비밀번호가 맞지 않습니다.' };
    if (!authName || !password) return bad;
    const r = await q('SELECT * FROM ed_players WHERE auth_name=$1 AND pw_hash IS NOT NULL LIMIT 1', [authName]);
    if (!r.rows.length) return bad;
    const row = r.rows[0];
    if (!verifyPassword(password, row.pw_hash)) return bad;
    await q('UPDATE ed_players SET last_seen=NOW() WHERE pid=$1', [row.pid]);
    await tick(row.pid);
    return { ok: true, token: row.token, pid: row.pid, nickname: row.nickname, registered: true };
  }

  async function playerByToken(token) {
    if (!token) return null;
    const r = await q('SELECT * FROM ed_players WHERE token=$1', [String(token)]);
    return r.rows[0] || null;
  }

  function ensureRes(res) {
    const out = {};
    for (const k of RESOURCE_KEYS) out[k] = num(res && res[k]);
    return out;
  }

  // -------------------------------------------------------------------------
  // 시간 경과 시뮬레이션 (오프라인 정산 포함)
  // -------------------------------------------------------------------------
  function tick(pid) { return withLock('p:' + pid, () => tickInner(pid)); }
  async function tickInner(pid) {
    // v2.6.0 — 플레이어 행과 건물·제작·이동·채집 조회(모두 pid 만 필요)를 한 번에 병렬로 (Neon 왕복 절감)
    const [prR, bldsR, craftsR, movesR, gatherR] = await Promise.all([
      q('SELECT * FROM ed_players WHERE pid=$1', [pid]),
      q('SELECT * FROM ed_buildings WHERE pid=$1', [pid]),
      q('SELECT * FROM ed_crafting WHERE pid=$1 ORDER BY id ASC', [pid]),
      q(`SELECT * FROM ed_movements WHERE status='moving' AND (pid=$1 OR to_code IN (SELECT code FROM ed_territories WHERE owner_pid=$1)) ORDER BY id ASC`, [pid]),
      q('SELECT * FROM ed_gather WHERE pid=$1 ORDER BY unit_id', [pid])
    ]);
    const pr = prR.rows[0];
    if (!pr) return null;
    const nowMs = Date.now();
    const elapsedRaw = Math.max(0, (nowMs - new Date(pr.last_tick).getTime()) / 1000);
    const elapsed = Math.min(MAX_OFFLINE_SEC, elapsedRaw) * T();
    if (elapsed < 0.05) return pr;

    const res = ensureRes(pr.res);
    const research = { ...(pr.research || {}) };
    const inventory = { ...(pr.inventory || {}) };
    const stats = { ...(pr.stats || {}) };
    let rq = pr.research_queue || null;
    let protectedNow = !!pr.protected;
    const events = [];
    const blds = bldsR.rows, crafts = craftsR.rows, moves = movesR.rows, gatherRows = gatherR.rows;

    // 1) 건물 완공
    for (const b of blds) {
      if (b.status !== 'building') continue;
      const remain = num(b.remain) - elapsed;
      if (remain <= 0) {
        await q(`UPDATE ed_buildings SET status='done', remain=0 WHERE id=$1`, [b.id]);
        b.status = 'done'; b.remain = 0;
        stats.built = (stats.built || 0) + 1;
        events.push(['build', `${BUILDING_MAP[b.type] ? BUILDING_MAP[b.type].ko : b.type} 완공!`, b.tcode]);
      } else {
        await q(`UPDATE ed_buildings SET remain=$2 WHERE id=$1`, [b.id, remain]);
        b.remain = remain;
      }
    }
    // 초보자 보호 해제: 완공된 건물 2개 이상
    const doneBlds = blds.filter((b) => b.status === 'done');
    if (protectedNow && doneBlds.length >= 2) {
      protectedNow = false;
      events.push(['protect', '🛡️ 초보자 보호가 해제되었습니다. 이제 다른 영토를 공격할 수 있습니다.', null]);
    }

    // 2) 연구 완료
    if (rq && rq.tech) {
      const remain = num(rq.remain) - elapsed;
      if (remain <= 0) {
        research[rq.tech] = (research[rq.tech] || 0) + 1;
        events.push(['research', `연구 완료: ${RESEARCH_MAP[rq.tech] ? RESEARCH_MAP[rq.tech].ko : rq.tech} (Lv.${research[rq.tech]})`, null]);
        rq = null;
      } else rq = { ...rq, remain };
    }

    // 3) 제작 완료 — 대기열(앞선 품목부터 순차 진행, 남은 시간이 다음 품목으로 이월)
    let craftLeft = elapsed;
    for (const c of crafts) {
      if (craftLeft <= 0) break;
      const remain = num(c.remain) - craftLeft;
      if (remain <= 0) {
        craftLeft = -remain;
        await q('DELETE FROM ed_crafting WHERE id=$1', [c.id]);
        if (c.kind === 'equip') {
          inventory[c.item] = (inventory[c.item] || 0) + 1;
          events.push(['craft', `${EQUIPMENT_MAP[c.item] ? EQUIPMENT_MAP[c.item].ko : c.item} 제작 완료!`, c.tcode]);
        } else {
          stats.crafted = (stats.crafted || 0) + 1;
          const ko = c.item === 'stickman' ? '인간' : (EQUIPMENT_MAP[c.item] ? EQUIPMENT_MAP[c.item].ko : c.item);
          const nm = c.item === 'stickman' ? `${pr.color_ko} 인간` : ko;
          // 건물 주변에 자연스럽게 배치
          const cnt = Number((await q('SELECT COUNT(*)::int AS c FROM ed_units WHERE pid=$1 AND tcode=$2', [pid, c.tcode])).rows[0].c);
          const ang = (cnt * 2.399) % (Math.PI * 2);
          const rad = 1.0 + (cnt % 5) * 0.55;
          const ux = round2(Math.cos(ang) * rad), uz = round2(Math.sin(ang) * rad);
          const ins = await q(
            `INSERT INTO ed_units (pid, tcode, kind, name, role, equip, x, z, heading) VALUES ($1,$2,$3,$4,'idle','{}'::jsonb,$5,$6,0) RETURNING id`,
            [pid, c.tcode, c.item, nm, ux, uz]
          );
          events.push(['craft', `${ko} 생산 완료!`, c.tcode, { unitId: ins.rows[0].id }]);
        }
      } else {
        await q('UPDATE ed_crafting SET remain=$2 WHERE id=$1', [c.id, remain]);
        craftLeft = 0;
      }
    }

    // 4) 이동/전투 도착 처리 (내 이동 + 내 영토로 향한 남의 이동)
    for (const m of moves) {
      const remain = num(m.remain) - elapsed;
      if (remain <= 0) {
        await resolveMovement(m, events);
      } else {
        await q('UPDATE ed_movements SET remain=$2 WHERE id=$1', [m.id, remain]);
      }
    }

    // 5) 실제 왕복 채집 사이클 (이동 → 채집 → 운반 → 기지 납품).
    //    가만히 있어도 자원이 차오르지 않는다: 왕복을 완료해 창고에 납품해야만 적재된다.
    const warehouses = blds.filter((b) => b.status === 'done' && b.type === 'warehouse').length;
    const cap = BASE_CAP + WAREHOUSE_CAP * warehouses + 400 * (research.storage1 || 0);
    if (gatherRows.length) {
      const unitRows = (await q(`SELECT id, tcode FROM ed_units WHERE pid=$1 AND kind='stickman'`, [pid])).rows;
      const unitTcode = new Map(unitRows.map((u) => [u.id, u.tcode]));
      const doneByT = new Map();
      for (const b of blds) if (b.status === 'done') { if (!doneByT.has(b.tcode)) doneByT.set(b.tcode, new Set()); doneByT.get(b.tcode).add(b.type); }
      for (const g of gatherRows) {
        if (unitTcode.get(g.unit_id) !== g.tcode) { await q('DELETE FROM ed_gather WHERE unit_id=$1', [g.unit_id]); continue; }
        const tt = num(g.t_travel), tg = num(g.t_gather), amt = num(g.amount);
        let remain = num(g.remain), phase = g.phase, trips = num(g.trips);
        let left = elapsed, delivered = 0, guard = 0;
        while (left > 0 && guard++ < 50000) {
          if (left < remain) { remain -= left; left = 0; break; }
          left -= remain;
          if (phase === 'to_node') { phase = 'gather'; remain = tg; }
          else if (phase === 'gather') { phase = 'return'; remain = tt; }
          else { delivered += amt; trips += 1; phase = 'to_node'; remain = tt; }
        }
        if (delivered > 0) {
          // 건물·연구 보너스는 납품 시점의 영토 기준으로 적용
          const set = doneByT.get(g.tcode) || new Set();
          let mul = (set.has('factory') ? 1.15 : 1) * (set.has('powerplant') ? 1.25 : 1) * (1 + 0.2 * (research.adv_energy || 0));
          const r = g.res;
          if (['iron', 'copper', 'coal', 'gold', 'rare'].includes(r)) { if (set.has('mine')) mul *= 1.25; mul *= 1 + 0.2 * (research.mining1 || 0); }
          if (['iron', 'copper', 'gold'].includes(r)) { if (set.has('smelter')) mul *= 1.3; mul *= 1 + 0.25 * (research.metallurgy || 0); }
          if (r === 'wood') { if (set.has('lumber')) mul *= 1.3; mul *= 1 + 0.25 * (research.forestry1 || 0); }
          if (r === 'food') { if (set.has('farm')) mul *= 1.35; mul *= 1 + 0.2 * (research.agri1 || 0); }
          const before = res[r] || 0;
          res[r] = Math.round(Math.min(cap, Math.max(0, before + delivered * mul)) * 100) / 100;
          if (num(g.trips) === 0 || Math.floor(trips / 10) > Math.floor(num(g.trips) / 10)) {
            events.push(['gather', `${RESOURCE_KO[r] || r} ${Math.round(delivered * mul)} 창고 납품 — ${g.tcode} (왕복 ${trips}회)`, g.tcode]);
          }
        }
        await q('UPDATE ed_gather SET phase=$2, remain=$3, trips=$4, carried=$5, updated_at=NOW() WHERE unit_id=$1',
          [g.unit_id, phase, Math.round(remain * 1000) / 1000, trips, phase === 'return' ? amt : 0]);
      }
    }

    await q(
      `UPDATE ed_players SET res=$2, research=$3, research_queue=$4, inventory=$5, protected=$6, stats=$7, last_tick=NOW() WHERE pid=$1`,
      [pid, JSON.stringify(res), JSON.stringify(research), rq ? JSON.stringify(rq) : null, JSON.stringify(inventory), protectedNow, JSON.stringify(stats)]
    );
    for (const [kind, text, tcode, data] of events) await event(pid, kind, text, { tcode, data: data || {} });
    return { ...pr, res, research, research_queue: rq, inventory, protected: protectedNow, stats };
  }

  // -------------------------------------------------------------------------
  // 전투/점령 판정
  // -------------------------------------------------------------------------
  async function resolveMovement(m, events) {
    const units = (await q('SELECT * FROM ed_units WHERE id = ANY($1::int[])', [m.unit_ids])).rows;
    const alive = units.filter((u) => u.pid === m.pid);
    const toT = (await q('SELECT * FROM ed_territories WHERE code=$1', [m.to_code])).rows[0];
    const fromT = (await q('SELECT * FROM ed_territories WHERE code=$1', [m.from_code])).rows[0];
    const attacker = (await q('SELECT * FROM ed_players WHERE pid=$1', [m.pid])).rows[0];
    const ids = alive.map((u) => u.id);
    const back = async () => { if (ids.length) await q(`UPDATE ed_units SET tcode=$2 WHERE id = ANY($1::int[])`, [ids, m.from_code]); };
    let result = { winner: null, text: '' };

    if (m.kind === 'transfer') {
      if (ids.length) await q(`UPDATE ed_units SET tcode=$2 WHERE id = ANY($1::int[])`, [ids, m.to_code]);
      result = { winner: m.pid, text: `${toT.name}로 병력을 이동했습니다.` };
      await event(m.pid, 'move', `🚚 병력 ${ids.length}기가 ${toT.name}(으)로 이동했습니다.`, { tcode: m.to_code });
    } else if (m.kind === 'claim') {
      if (toT && !toT.owner_pid) {
        await q('UPDATE ed_territories SET owner_pid=$1, claimed_at=NOW(), updated_at=NOW() WHERE code=$2', [m.pid, m.to_code]);
        if (ids.length) await q(`UPDATE ed_units SET tcode=$2, x=0, z=0 WHERE id = ANY($1::int[])`, [ids, m.to_code]);
        result = { winner: m.pid, text: `${toT.name} 영토를 점령했습니다!` };
        await event(m.pid, 'claim', `🚩 ${attacker.nickname}님이 ${toT.name} 영토를 점령했습니다!`, { tcode: m.to_code, data: { pid: m.pid } });
      } else if (toT && toT.owner_pid === m.pid) {
        await back();
        result = { winner: null, text: '이미 내 영토입니다.' };
      } else {
        // 그 사이 다른 플레이어가 점령 → 공격으로 전환
        m.kind = 'attack';
        return resolveMovement(m, events);
      }
    } else if (m.kind === 'attack') {
      if (!toT || !toT.owner_pid) {
        // 비어버린 영토 → 점령
        m.kind = 'claim';
        return resolveMovement(m, events);
      }
      if (toT.owner_pid === m.pid) {
        await back();
        result = { winner: null, text: '이미 내 영토입니다.' };
      } else {
        const defender = (await q('SELECT * FROM ed_players WHERE pid=$1', [toT.owner_pid])).rows[0];
        if (defender && defender.protected) {
          await back();
          result = { winner: defender.pid, text: `${defender.nickname}님이 초보자 보호 중이라 공격이 무산되었습니다.`, blocked: true };
          await event(m.pid, 'battle', `🛡️ ${toT.name} 공격 실패 — 상대가 초보자 보호 중입니다.`, { tcode: m.to_code });
        } else {
          // 방어 측 전력
          const defUnits = (await q(`SELECT * FROM ed_units WHERE tcode=$1 AND pid=$2`, [m.to_code, toT.owner_pid])).rows;
          const defResearch = defender ? (defender.research || {}) : {};
          const defBlds = (await q(`SELECT type FROM ed_buildings WHERE tcode=$1 AND status='done'`, [m.to_code])).rows;
          let defPower = num(toT.defense_base || 10);
          for (const b of defBlds) defPower += (BUILDING_MAP[b.type] && BUILDING_MAP[b.type].def) || 0;
          for (const u of defUnits) defPower += unitPower(u, defResearch);
          defPower *= 1.15;
          if (defender && defender.protected) defPower *= 3;
          // 공격 측 전력
          const atkResearch = attacker.research || {};
          let atkPower = 0;
          for (const u of alive) atkPower += unitPower(u, atkResearch);
          const roll = 0.92 + Math.random() * 0.16;
          const atkEff = atkPower * roll, defEff = defPower;
          const win = atkEff > defEff;
          if (win) {
            const ratio = Math.min(1, (atkEff - defEff) / Math.max(1, atkEff));
            // 방어 병력 소멸
            if (defUnits.length) await q(`DELETE FROM ed_units WHERE id = ANY($1::int[])`, [defUnits.map((u) => u.id)]);
            // 점령: 건물도 함께 넘어감
            await q('UPDATE ed_buildings SET pid=$1 WHERE tcode=$2', [m.pid, m.to_code]);
            await q('UPDATE ed_territories SET owner_pid=$1, claimed_at=NOW(), updated_at=NOW() WHERE code=$2', [m.pid, m.to_code]);
            // 생존자: 약 45% + 우세 비율만큼
            const survivors = alive.filter(() => Math.random() < 0.45 + ratio * 0.45);
            const dead = alive.filter((u) => !survivors.includes(u));
            if (dead.length) await q(`DELETE FROM ed_units WHERE id = ANY($1::int[])`, [dead.map((u) => u.id)]);
            if (survivors.length) await q(`UPDATE ed_units SET tcode=$2, x=0, z=0 WHERE id = ANY($1::int[])`, [survivors.map((u) => u.id), m.to_code]);
            const txt = `⚔️ ${attacker.nickname}님이 ${toT.name}을(를) 점령했습니다! (공격 ${Math.round(atkEff)} vs 방어 ${Math.round(defEff)}, 생존 ${survivors.length}/${alive.length})`;
            await event(m.pid, 'battle', txt, { tcode: m.to_code });
            if (defender) await event(defender.pid, 'battle', `⚔️ ${attacker.nickname}님에게 ${toT.name} 영토를 빼앗겼습니다.`, { tcode: m.to_code });
            result = { winner: m.pid, atkPower: Math.round(atkEff), defPower: Math.round(defEff), survivors: survivors.length, lost: dead.length, captured: true };
            // 전투 승리 시 보호 해제
            await q(`UPDATE ed_players SET protected=FALSE WHERE pid=$1 AND protected=TRUE`, [m.pid]);
          } else {
            const survivors = alive.filter(() => Math.random() < 0.25);
            const dead = alive.filter((u) => !survivors.includes(u));
            if (dead.length) await q(`DELETE FROM ed_units WHERE id = ANY($1::int[])`, [dead.map((u) => u.id)]);
            if (survivors.length) await q(`UPDATE ed_units SET tcode=$2 WHERE id = ANY($1::int[])`, [survivors.map((u) => u.id), m.from_code]);
            const txt = `🛡️ ${toT.name} 방어 성공! (${defender ? defender.nickname : '수비대'} 방어 ${Math.round(defEff)} vs 공격 ${Math.round(atkEff)})`;
            await event(m.pid, 'battle', `⚔️ ${toT.name} 공격 실패… 수비대에 막혔습니다. (공격 ${Math.round(atkEff)} vs 방어 ${Math.round(defEff)})`, { tcode: m.to_code });
            if (defender) await event(defender.pid, 'battle', txt, { tcode: m.to_code });
            result = { winner: toT.owner_pid, atkPower: Math.round(atkEff), defPower: Math.round(defEff), survivors: survivors.length, lost: dead.length, captured: false };
          }
        }
      }
    }
    await q(`UPDATE ed_movements SET status='done', remain=0, kind=$2, result=$3 WHERE id=$1`, [m.id, m.kind, JSON.stringify(result)]);
  }

  // -------------------------------------------------------------------------
  // 경로/사거리 판정
  // -------------------------------------------------------------------------
  async function routeInfo(pid, fromCode, toCode, unitRows, pr) {
    const fromT = (await q('SELECT * FROM ed_territories WHERE code=$1', [fromCode])).rows[0];
    const toT = (await q('SELECT * FROM ed_territories WHERE code=$1', [toCode])).rows[0];
    if (!fromT || !toT) return { ok: false, error: '영토를 찾을 수 없습니다' };
    const dist = haversine(fromT, toT);
    const research = pr.research || {};
    const fromBlds = new Set((await q(`SELECT type FROM ed_buildings WHERE pid=$1 AND status='done'`, [pid])).rows.map((r) => r.type));
    const kinds = unitRows.map((u) => u.kind);
    const landUnits = unitRows.filter((u) => u.kind === 'stickman' || (EQUIPMENT_MAP[u.kind] && EQUIPMENT_MAP[u.kind].cat === 'ground'));
    const navalUnits = unitRows.filter((u) => EQUIPMENT_MAP[u.kind] && EQUIPMENT_MAP[u.kind].cat === 'naval');
    const airUnits = unitRows.filter((u) => EQUIPMENT_MAP[u.kind] && EQUIPMENT_MAP[u.kind].cat === 'air');
    const hasNavalUnit = navalUnits.length > 0;
    const hasAirUnit = airUnits.length > 0;
    const nbs = Array.isArray(fromT.neighbors) ? fromT.neighbors : [];
    const adjacent = nbs.includes(toCode);
    const toIsland = toT.biome === 'island';
    // 1) 육로: v2.2.0 — 인접 구역(neighbors) + 섬 아님 + 항공/해상 유닛 없음
    if (adjacent && !toIsland && airUnits.length === 0 && navalUnits.length === 0) {
      const sec = Math.max(6, Math.min(40, dist / 120)) / (1 + 0.15 * (research.logistics || 0));
      return { ok: true, route: 'land', dist: Math.round(dist), sec: round2(sec) };
    }
    // 2) 해로: 항구 + 해상 유닛, 수송력 확인
    if (hasNavalUnit && fromBlds.has('harbor')) {
      const capMap = { transport_ship: 6, destroyer: 2, submarine: 1, carrier: 10, scout_ship: 0 };
      const cap = navalUnits.reduce((s, u) => s + (capMap[u.kind] || 0), 0);
      if (landUnits.length <= cap) {
        const sec = Math.max(12, Math.min(90, dist / 45)) / (1 + 0.25 * (research.naval_tech || 0));
        return { ok: true, route: 'naval', dist: Math.round(dist), sec: round2(sec) };
      }
      return { ok: false, error: `수송선 적재 한도(${cap})를 초과했습니다. 수송선·구축함·항모를 더 보내세요.` };
    }
    // 3) 항공: 공항 + 항공 유닛
    if (hasAirUnit && fromBlds.has('airport')) {
      const capMap = { transport_plane: 6, fighter: 1, helicopter: 2, scout_drone: 0 };
      const cap = airUnits.reduce((s, u) => s + (capMap[u.kind] || 0), 0);
      if (landUnits.length <= cap) {
        const sec = Math.max(8, Math.min(50, dist / 240)) / (1 + 0.25 * (research.aviation || 0));
        return { ok: true, route: 'air', dist: Math.round(dist), sec: round2(sec) };
      }
      return { ok: false, error: `수송기 적재 한도(${cap})를 초과했습니다.` };
    }
    const why = toIsland ? '섬 구역' : '인접 구역이 아님';
    return { ok: false, error: `${why}: 항구+수송선(해로) 또는 공항+수송기(항로)가 필요합니다.` };
  }

  // -------------------------------------------------------------------------
  // 플레이어 액션
  // -------------------------------------------------------------------------
  // v2.2.0 — 건물 배치 검증: 구역 안쪽 + 육지(구역 폴리곤 내부) + 건물 2.6유닛·자원 노드 2.4유닛 이상 간격
  async function homesSet() { return new Set((await q('SELECT home_code FROM ed_players WHERE home_code IS NOT NULL')).rows.map((r) => r.home_code)); }
  function spotError(terr, x, z, buildings, ignoreId, isHome = false) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return '좌표가 올바르지 않습니다';
    if (Math.hypot(x, z) > 15.2) return '구역 중심 반경 밖에는 배치할 수 없습니다';
    const [lat, lng] = unitToLatLng(terr, x, z);
    if (zoneCodeAt(lat, lng) !== terr.code) return '다른 건물이나 자원과 겹치지 않는 땅을 골라 주세요 (구역 경계 밖·바다 불가)';
    for (const b of buildings) {
      if (ignoreId && b.id === ignoreId) continue;
      if (Math.hypot(num(b.x) - x, num(b.z) - z) < 2.6) return '다른 건물이나 자원과 겹치지 않는 땅을 골라 주세요';
    }
    for (const n of territoryNodes(terr, isHome)) {
      if (Math.hypot(n.x - x, n.z - z) < 2.4) return '다른 건물이나 자원과 겹치지 않는 땅을 골라 주세요';
    }
    return null;
  }

  async function build(token, { tcode, type, x: xIn, z: zIn }) {
    const pr = await playerByToken(token); if (!pr) return { ok: false, error: '인증 실패' };
    await tickInner(pr.pid);
    const p = (await q('SELECT * FROM ed_players WHERE pid=$1', [pr.pid])).rows[0];
    const b = BUILDING_MAP[type];
    if (!b) return { ok: false, error: '알 수 없는 건물' };
    const terr = (await q('SELECT * FROM ed_territories WHERE code=$1', [tcode])).rows[0];
    if (!terr || terr.owner_pid !== pr.pid) return { ok: false, error: '내 영토에서만 건설할 수 있습니다' };
    const done = new Set((await q(`SELECT type FROM ed_buildings WHERE pid=$1 AND status='done'`, [pr.pid])).rows.map((r) => r.type));
    if (b.req && !done.has(b.req)) return { ok: false, error: `${BUILDING_MAP[b.req].ko}이(가) 먼저 필요합니다` };
    if (b.id === 'advlab' && !done.has('lab')) return { ok: false, error: '연구소가 먼저 필요합니다' };
    // 건물 배치: v2.2.0 — 사용자가 고른 좌표(x,z) 우선. 없으면 충돌을 피해 기본 슬롯 자동 배치
    const allBlds = (await q('SELECT id, x, z FROM ed_buildings WHERE tcode=$1', [tcode])).rows;
    const isHome = (await homesSet()).has(tcode);
    let x = null, z = null, rot = 0;
    if (xIn != null || zIn != null) {
      const nx = num(xIn), nz = num(zIn);
      const err = spotError(terr, nx, nz, allBlds, null, isHome);
      if (err) return { ok: false, error: err };
      x = round2(nx); z = round2(nz);
      rot = round2(Math.atan2(-x, -z));
    } else {
      for (let k = 0; k < 96; k++) {
        const cnt0 = allBlds.length + k;
        const ang = (cnt0 * 2.399) % (Math.PI * 2);
        const rad = 2.9 + Math.floor(cnt0 / 6) * 1.15 + (cnt0 % 2) * 0.55;
        const cx = round2(Math.cos(ang) * rad), cz = round2(Math.sin(ang) * rad);
        if (!spotError(terr, cx, cz, allBlds, null, isHome)) { x = cx; z = cz; rot = round2(ang + Math.PI); break; }
      }
      if (x == null) return { ok: false, error: '건물을 배치할 공간이 부족합니다' };
    }
    const res = ensureRes(p.res);
    if (!canAfford(res, b.cost)) return { ok: false, error: '자원이 부족합니다' };
    payCost(res, b.cost);
    const research = p.research || {};
    const buildUnits = Number((await q(`SELECT COUNT(*)::int AS c FROM ed_units WHERE pid=$1 AND tcode=$2 AND kind='stickman' AND role='build'`, [pr.pid, tcode])).rows[0].c);
    const speed = 1 + 0.02 * Math.min(5, buildUnits) + 0.1 * (research.logistics || 0);
    const total = round2(b.sec / speed);
    // 건설 담당 인간: 건설 역할 우선, 없으면 채집·공사 중이 아닌 내 인간
    const atTerr = (await q(`SELECT * FROM ed_units WHERE pid=$1 AND tcode=$2 AND kind='stickman' ORDER BY id`, [pr.pid, tcode])).rows;
    const gatheringIds = new Set((await q('SELECT unit_id FROM ed_gather WHERE pid=$1', [pr.pid])).rows.map((r) => r.unit_id));
    const busyBuilders = new Set((await q(`SELECT builder_unit FROM ed_buildings WHERE pid=$1 AND status='building' AND builder_unit IS NOT NULL`, [pr.pid])).rows.map((r) => r.builder_unit));
    const builder = atTerr.find((u) => u.role === 'build' && !gatheringIds.has(u.id) && !busyBuilders.has(u.id))
      || atTerr.find((u) => !gatheringIds.has(u.id) && !busyBuilders.has(u.id)) || null;
    const ins = await q(
      `INSERT INTO ed_buildings (pid, tcode, type, x, z, rot, status, remain, total, builder_unit) VALUES ($1,$2,$3,$4,$5,$6,'building',$7,$7,$8) RETURNING *`,
      [pr.pid, tcode, type, x, z, rot, total, builder ? builder.id : null]
    );
    await q('UPDATE ed_players SET res=$2 WHERE pid=$1', [pr.pid, JSON.stringify(res)]);
    await event(pr.pid, 'build', `${b.ko} 건설 시작 (${total}초)${builder ? ' — ' + builder.name + ' 투입' : ''}`, { tcode });
    return { ok: true, building: ins.rows[0], res, builder: builder ? builder.id : null };
  }

  async function craft(token, { item, tcode }) {
    const pr = await playerByToken(token); if (!pr) return { ok: false, error: '인증 실패' };
    await tickInner(pr.pid);
    const p = (await q('SELECT * FROM ed_players WHERE pid=$1', [pr.pid])).rows[0];
    const c = CRAFTABLES[item];
    if (!c) return { ok: false, error: '알 수 없는 제작 품목' };
    const research = p.research || {};
    if (c.tech && !(research[c.tech] > 0)) return { ok: false, error: `기술 필요: ${RESEARCH_MAP[c.tech].ko}` };
    // 필요 건물이 완공된 내 영토 찾기
    const rows = (await q(
      `SELECT b.tcode FROM ed_buildings b JOIN ed_territories t ON t.code=b.tcode
       WHERE b.pid=$1 AND b.status='done' AND b.type=$2 AND t.owner_pid=$1 ${tcode ? 'AND b.tcode=$3' : ''} ORDER BY b.tcode`,
      tcode ? [pr.pid, c.req, tcode] : [pr.pid, c.req]
    )).rows;
    let place = rows.length ? rows[0].tcode : null;
    if (!place && item === 'stickman') {
      // 인간은 기초 거주지 없이도 내 영토에서 훈련 가능
      const own = tcode
        ? (await q('SELECT code FROM ed_territories WHERE code=$1 AND owner_pid=$2', [tcode, pr.pid])).rows[0]
        : (await q('SELECT code FROM ed_territories WHERE owner_pid=$1 ORDER BY code LIMIT 1', [pr.pid])).rows[0];
      if (own) place = own.code;
    }
    if (!place) return { ok: false, error: `${BUILDING_MAP[c.req] ? BUILDING_MAP[c.req].ko : c.req} 완공된 영토가 필요합니다` };
    const active = (await q(`SELECT * FROM ed_crafting WHERE pid=$1 ORDER BY id`, [pr.pid])).rows;
    if (active.length >= 5) return { ok: false, error: '제작 대기열이 가득 찼습니다 (최대 5개)' };
    // 유닛 한도 (대기 중인 유닛 제작도 포함)
    if (c.cat === 'unit' || item === 'stickman') {
      const uc = await unitCap(pr.pid);
      const queued = Number((await q(`SELECT COUNT(*)::int AS c FROM ed_crafting WHERE pid=$1 AND kind='unit'`, [pr.pid])).rows[0].c);
      if (uc.used + queued >= uc.cap) return { ok: false, error: `유닛 한도 초과 (${uc.used + queued}/${uc.cap}) — 거주지·병영·군사 기지를 건설하세요` };
    }
    const res = ensureRes(p.res);
    if (!canAfford(res, c.cost)) return { ok: false, error: '자원이 부족합니다' };
    payCost(res, c.cost);
    const speed = 1 + 0.1 * (research.logistics || 0);
    const total = round2(c.sec / speed);
    // v2.6.0 — 미사일(cat 'missile')은 소모품: 제작 완료 시 p.inventory에 1발 적재 (유닛 생성 아님)
    const kind = c.cat === 'missile' ? 'equip' : (item === 'stickman' || c.cat !== 'personal' ? 'unit' : 'equip');
    const ins = await q(`INSERT INTO ed_crafting (pid, tcode, item, kind, remain, total) VALUES ($1,$2,$3,$4,$5,$5) RETURNING *`, [pr.pid, place, item, kind, total]);
    await q('UPDATE ed_players SET res=$2 WHERE pid=$1', [pr.pid, JSON.stringify(res)]);
    const pos = active.length + 1;
    await event(pr.pid, 'craft', `${c.ko} 제작 대기열 등록 (${pos}번째 · ${total}초)`, { tcode: place });
    return { ok: true, crafting: ins.rows[0], res, queued: active.length };
  }

  async function unitCap(pid) {
    const done = (await q(`SELECT type FROM ed_buildings WHERE pid=$1 AND status='done'`, [pid])).rows;
    const cnt = (t) => done.filter((r) => r.type === t).length;
    const cap = 4 + cnt('shelter') * 2 + cnt('barracks') * 3 + cnt('milbase') * 3;
    const used = Number((await q(`SELECT COUNT(*)::int AS c FROM ed_units WHERE pid=$1`, [pid])).rows[0].c);
    return { cap, used };
  }

  async function research(token, { tech }) {
    const pr = await playerByToken(token); if (!pr) return { ok: false, error: '인증 실패' };
    await tickInner(pr.pid);
    const p = (await q('SELECT * FROM ed_players WHERE pid=$1', [pr.pid])).rows[0];
    const r = RESEARCH_MAP[tech];
    if (!r) return { ok: false, error: '알 수 없는 연구' };
    if (p.research_queue) return { ok: false, error: '이미 연구 중입니다' };
    const cur = (p.research || {})[tech] || 0;
    if (cur >= 1) return { ok: false, error: '이미 완료한 연구입니다' };
    const done = new Set((await q(`SELECT type FROM ed_buildings WHERE pid=$1 AND status='done'`, [pr.pid])).rows.map((x) => x.type));
    const need = r.req || (r.tier >= 3 ? 'advlab' : 'lab');
    if (!done.has(need)) return { ok: false, error: `${BUILDING_MAP[need].ko}이(가) 필요합니다` };
    const res = ensureRes(p.res);
    if (!canAfford(res, r.cost)) return { ok: false, error: '자원이 부족합니다' };
    payCost(res, r.cost);
    const researchUnits = Number((await q(`SELECT COUNT(*)::int AS c FROM ed_units WHERE pid=$1 AND kind='stickman' AND role='research' AND tcode IS NOT NULL AND tcode <> '__moving__'`, [pr.pid])).rows[0].c);
    const speed = 1 + 0.1 * Math.min(5, researchUnits) + 0.15 * ((p.research || {}).logistics || 0);
    const total = round2(r.sec / speed);
    const rq = { tech, target: cur + 1, remain: total, total };
    await q('UPDATE ed_players SET res=$2, research_queue=$3 WHERE pid=$1', [pr.pid, JSON.stringify(res), JSON.stringify(rq)]);
    await event(pr.pid, 'research', `${r.ko} 연구 시작 (${total}초)`);
    return { ok: true, research_queue: rq, res };
  }

  // -------------------------------------------------------------------------
  // 실제 왕복 채집 지시 (nodeId 없으면 채집 해제)
  // -------------------------------------------------------------------------
  async function assignGatherRow(pr, u, terr, node) {
    const trip = nodeTrip(node);
    await q(
      `INSERT INTO ed_gather (unit_id, pid, tcode, node_id, res, amount, phase, remain, total, t_travel, t_gather, x, z, trips, carried)
       VALUES ($1,$2,$3,$4,$5,$6,'to_node',$7,$7,$8,$9,$10,$11,0,0)
       ON CONFLICT (unit_id) DO UPDATE SET tcode=EXCLUDED.tcode, node_id=EXCLUDED.node_id, res=EXCLUDED.res, amount=EXCLUDED.amount,
         phase='to_node', remain=EXCLUDED.remain, total=EXCLUDED.total, t_travel=EXCLUDED.t_travel, t_gather=EXCLUDED.t_gather,
         x=EXCLUDED.x, z=EXCLUDED.z, trips=0, carried=0, updated_at=NOW()`,
      [u.id, pr.pid, terr.code, node.id, node.res, node.amount, trip.travel, trip.travel, trip.gather, node.x, node.z]
    );
    await q(`UPDATE ed_units SET role='gather' WHERE id=$1`, [u.id]);
    // 건설 중인 건물의 담당이었다면 해제 (채집이 우선)
    await q(`UPDATE ed_buildings SET builder_unit=NULL WHERE pid=$1 AND builder_unit=$2 AND status='building'`, [pr.pid, u.id]);
    return { ...node, ...trip };
  }

  async function gather(token, { unitId, nodeId }) {
    const pr = await playerByToken(token); if (!pr) return { ok: false, error: '인증 실패' };
    await tickInner(pr.pid);
    const u = (await q('SELECT * FROM ed_units WHERE id=$1 AND pid=$2', [Number(unitId), pr.pid])).rows[0];
    if (!u) return { ok: false, error: '유닛을 찾을 수 없습니다' };
    if (u.kind !== 'stickman') return { ok: false, error: '인간만 채집할 수 있습니다' };
    if (!nodeId) {
      await q('DELETE FROM ed_gather WHERE unit_id=$1', [u.id]);
      if (u.role === 'gather') await q(`UPDATE ed_units SET role='idle' WHERE id=$1`, [u.id]);
      return { ok: true, unitId: u.id, gathering: false };
    }
    if (!u.tcode || u.tcode === '__moving__') return { ok: false, error: '이동 중인 인간은 채집할 수 없습니다' };
    const terr = (await q('SELECT * FROM ed_territories WHERE code=$1', [u.tcode])).rows[0];
    if (!terr || terr.owner_pid !== pr.pid) return { ok: false, error: '내 영토에서만 채집할 수 있습니다' };
    const isHome = (await homesSet()).has(terr.code);
    const nodes = territoryNodes(terr, isHome);
    let node = nodes.find((n) => n.id === String(nodeId) || String(n.idx) === String(nodeId));
    if (!node) {
      // v2.4.1 — 다른 구역(미점령·타인 구역) 노드로 채집 지시하면 명확히 안내
      const m = /^(Z\d{3})-r\d+$/.exec(String(nodeId));
      const other = m ? (await q('SELECT owner_pid FROM ed_territories WHERE code=$1', [m[1]])).rows[0] : null;
      if (other && other.owner_pid !== pr.pid) return { ok: false, error: '내 영토에서만 채집할 수 있습니다' };
      return { ok: false, error: '채집 대상 자원 노드를 찾을 수 없습니다' };
    }
    const info = await assignGatherRow(pr, u, terr, node);
    await event(pr.pid, 'gather', `${u.name}이(가) ${RESOURCE_KO[node.res]} ${node.kindKo}(으)로 출발 — 왕복 ${info.total}초 · 1회 ${node.amount}`, { tcode: terr.code });
    return { ok: true, unitId: u.id, gathering: true, node: { id: node.id, res: node.res, kind: node.kind, x: node.x, z: node.z, amount: node.amount, gatherSec: node.gatherSec }, trip: { travel: info.travel, gather: info.gather, total: info.total } };
  }

  async function setRole(token, { unitId, role }) {
    const pr = await playerByToken(token); if (!pr) return { ok: false, error: '인증 실패' };
    await tickInner(pr.pid);
    const r = ['idle', 'gather', 'build', 'scout', 'combat', 'research'].includes(role) ? role : 'idle';
    const u = (await q('SELECT * FROM ed_units WHERE id=$1 AND pid=$2', [Number(unitId), pr.pid])).rows[0];
    if (!u) return { ok: false, error: '유닛을 찾을 수 없습니다' };
    if (u.kind !== 'stickman') return { ok: false, error: '인간만 역할을 지정할 수 있습니다' };
    if (r === 'gather') {
      const has = (await q('SELECT 1 FROM ed_gather WHERE unit_id=$1', [u.id])).rows.length > 0;
      if (!has && u.tcode && u.tcode !== '__moving__') {
        const terr = (await q('SELECT * FROM ed_territories WHERE code=$1', [u.tcode])).rows[0];
        if (terr && terr.owner_pid === pr.pid) {
          const nodes = territoryNodes(terr, (await homesSet()).has(terr.code));
          const node = nodes.find((n) => n.res === 'wood') || nodes[0];
          await assignGatherRow(pr, u, terr, node);
          await event(pr.pid, 'gather', `${u.name}이(가) ${RESOURCE_KO[node.res]} ${node.kindKo}(으)로 출발`, { tcode: terr.code });
        }
      } else {
        await q(`UPDATE ed_units SET role='gather' WHERE id=$1`, [u.id]);
      }
    } else if (r !== 'gather') {
      await q('DELETE FROM ed_gather WHERE unit_id=$1', [u.id]);
      await q('UPDATE ed_units SET role=$2 WHERE id=$1', [u.id, r]);
      return { ok: true, unitId: u.id, role: r, gathering: false };
    }
    const g = (await q('SELECT unit_id FROM ed_gather WHERE unit_id=$1', [u.id])).rows[0];
    return { ok: true, unitId: u.id, role: r, gathering: !!g };
  }

  async function equip(token, { unitId, slot, item }) {
    const pr = await playerByToken(token); if (!pr) return { ok: false, error: '인증 실패' };
    await tickInner(pr.pid);
    const p = (await q('SELECT * FROM ed_players WHERE pid=$1', [pr.pid])).rows[0];
    const u = (await q('SELECT * FROM ed_units WHERE id=$1 AND pid=$2', [Number(unitId), pr.pid])).rows[0];
    if (!u) return { ok: false, error: '유닛을 찾을 수 없습니다' };
    if (u.kind !== 'stickman') return { ok: false, error: '인간만 장비를 착용할 수 있습니다' };
    const inv = { ...(p.inventory || {}) };
    const eqp = { ...(u.equip || {}) };
    if (!item || item === 'none') {
      if (eqp[slot]) { inv[eqp[slot]] = (inv[eqp[slot]] || 0) + 1; delete eqp[slot]; }
    } else {
      const it = EQUIPMENT_MAP[item];
      if (!it || it.cat !== 'personal' || it.slot !== slot) return { ok: false, error: '이 슬롯에 맞지 않는 장비입니다' };
      if (!((inv[item] || 0) > 0)) return { ok: false, error: '보유한 장비가 없습니다 — 먼저 제작하세요' };
      inv[item] -= 1; if (inv[item] <= 0) delete inv[item];
      if (eqp[slot]) inv[eqp[slot]] = (inv[eqp[slot]] || 0) + 1;
      eqp[slot] = item;
    }
    await q('UPDATE ed_units SET equip=$2 WHERE id=$1', [u.id, JSON.stringify(eqp)]);
    await q('UPDATE ed_players SET inventory=$2 WHERE pid=$1', [pr.pid, JSON.stringify(inv)]);
    return { ok: true, equip: eqp, inventory: inv };
  }

  async function move(token, { kind = 'claim', from, to, unitIds }) {
    const pr = await playerByToken(token); if (!pr) return { ok: false, error: '인증 실패' };
    await tickInner(pr.pid);
    const p = (await q('SELECT * FROM ed_players WHERE pid=$1', [pr.pid])).rows[0];
    const fromT = (await q('SELECT * FROM ed_territories WHERE code=$1', [from])).rows[0];
    const toT = (await q('SELECT * FROM ed_territories WHERE code=$1', [to])).rows[0];
    if (!fromT || fromT.owner_pid !== pr.pid) return { ok: false, error: '출발지는 내 영토여야 합니다' };
    if (!toT) return { ok: false, error: '목표 영토를 찾을 수 없습니다' };
    if (from === to) return { ok: false, error: '같은 영토입니다' };
    const ids = Array.isArray(unitIds) ? unitIds.map(Number).filter(Number.isFinite) : [];
    if (!ids.length) return { ok: false, error: '보낼 유닛을 선택하세요' };
    const units = (await q('SELECT * FROM ed_units WHERE id = ANY($1::int[])', [ids])).rows;
    if (units.length !== ids.length) return { ok: false, error: '유닛을 찾을 수 없습니다' };
    for (const u of units) {
      if (u.pid !== pr.pid) return { ok: false, error: '내 유닛만 보낼 수 있습니다' };
      if (u.tcode !== from) return { ok: false, error: '출발 영토에 없는 유닛이 포함되어 있습니다' };
    }
    if (kind === 'attack' || kind === 'claim') {
      // 내 구역으로 파견(귀환 포함)이면 공격/점령이 아니라 자동으로 내 구역 이동(transfer)으로 처리
      if (toT.owner_pid === pr.pid) kind = 'transfer';
      else if (!toT.owner_pid) kind = 'claim';
      else {
        kind = 'attack';
        if (p.protected) return { ok: false, error: '초보자 보호 중에는 다른 플레이어를 공격할 수 없습니다' };
      }
    } else if (kind === 'transfer') {
      if (toT.owner_pid !== pr.pid) return { ok: false, error: '내 영토로만 이동할 수 있습니다' };
    }
    // 초보자 보호 중인 상대 공격 차단
    if (kind === 'attack' && toT.owner_pid) {
      const def = (await q('SELECT protected, nickname FROM ed_players WHERE pid=$1', [toT.owner_pid])).rows[0];
      if (def && def.protected) return { ok: false, error: `${def.nickname}님이 초보자 보호 중입니다 — 공격할 수 없습니다` };
    }
    const route = await routeInfo(pr.pid, from, to, units, p);
    if (!route.ok) return { ok: false, error: route.error };
    const ins = await q(
      `INSERT INTO ed_movements (pid, kind, route, from_code, to_code, unit_ids, remain, total, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$7,'moving') RETURNING *`,
      [pr.pid, kind, route.route, from, to, JSON.stringify(ids), route.sec]
    );
    await q(`UPDATE ed_units SET tcode='__moving__' WHERE id = ANY($1::int[])`, [ids]);
    const label = kind === 'claim' ? '점령' : kind === 'attack' ? '공격' : '이동';
    await event(pr.pid, 'move', `🚩 ${toT.name} ${label} 파견 — ${units.length}기, ${route.route === 'land' ? '육로' : route.route === 'naval' ? '해로' : '항로'}, ${route.sec}초`, { tcode: to });
    return { ok: true, movement: ins.rows[0], route };
  }

  // v2.2.0 — 기존 건물 위치 이동 (내 구역 안, 육지, 건물 2.6·노드 2.4 간격 유지)
  async function moveBuilding(token, { id, x, z }) {
    const pr = await playerByToken(token); if (!pr) return { ok: false, error: '인증 실패' };
    await tickInner(pr.pid);
    const b = (await q('SELECT * FROM ed_buildings WHERE id=$1 AND pid=$2', [Number(id), pr.pid])).rows[0];
    if (!b) return { ok: false, error: '건물을 찾을 수 없습니다' };
    if (x == null || z == null) return { ok: false, error: '이동할 위치가 필요합니다' };
    const terr = (await q('SELECT * FROM ed_territories WHERE code=$1', [b.tcode])).rows[0];
    if (!terr || terr.owner_pid !== pr.pid) return { ok: false, error: '내 구역의 건물만 옮길 수 있습니다' };
    const allBlds = (await q('SELECT id, x, z FROM ed_buildings WHERE tcode=$1', [b.tcode])).rows;
    const isHome = (await homesSet()).has(b.tcode);
    const nx = num(x), nz = num(z);
    const err = spotError(terr, nx, nz, allBlds, b.id, isHome);
    if (err) return { ok: false, error: err };
    const r = await q('UPDATE ed_buildings SET x=$2, z=$3, rot=$4 WHERE id=$1 RETURNING *', [b.id, round2(nx), round2(nz), round2(Math.atan2(-nx, -nz))]);
    const ko = BUILDING_MAP[b.type] ? BUILDING_MAP[b.type].ko : b.type;
    await event(pr.pid, 'build', `${ko} 위치를 옮겼습니다.`, { tcode: b.tcode, data: { buildingId: b.id, x: r.rows[0].x, z: r.rows[0].z } });
    return { ok: true, building: { ...r.rows[0], builderUnit: r.rows[0].builder_unit != null ? r.rows[0].builder_unit : null } };
  }

  async function setPosition(token, { unitId, x, z, heading }) {
    const pr = await playerByToken(token); if (!pr) return { ok: false, error: '인증 실패' };
    const u = (await q('SELECT * FROM ed_units WHERE id=$1 AND pid=$2', [Number(unitId), pr.pid])).rows[0];
    if (!u || u.kind !== 'stickman') return { ok: false, error: '유닛을 찾을 수 없습니다' };
    const nx = Math.max(-40, Math.min(40, num(x))), nz = Math.max(-40, Math.min(40, num(z)));
    await q('UPDATE ed_units SET x=$2, z=$3, heading=$4 WHERE id=$1', [u.id, nx, nz, num(heading)]);
    return { ok: true };
  }

  // -------------------------------------------------------------------------
  // v2.6.0 — 3D 장거리 미사일: 발사 · 비행(벽시계 기준) · 착탄 피해 판정
  // -------------------------------------------------------------------------
  let missileBusy = null;
  // 비행 중 미사일을 벽시계 경과로 전진시키고, 도달한 미사일은 피해를 적용한다.
  // 동시 호출(방송·상태 조회·틱)은 하나의 약속으로 합쳐 이중 착탄을 막는다.
  function tickMissiles() {
    if (missileBusy) return missileBusy;
    missileBusy = (async () => {
      try {
        const rows = (await q(`SELECT * FROM ed_missiles WHERE status='flying' ORDER BY id ASC`)).rows;
        const now = Date.now();
        for (const m of rows) {
          const born = new Date(m.created_at).getTime();
          const elapsed = Math.max(0, (now - born) / 1000) * T();
          const remain = num(m.total) - elapsed;
          if (remain <= 0) await resolveMissile(m);
          else await q('UPDATE ed_missiles SET remain=$2 WHERE id=$1', [m.id, remain]);
        }
      } catch (_) { /* DB 미연결 등은 무시 */ }
      finally { missileBusy = null; }
    })();
    return missileBusy;
  }

  async function resolveMissile(m) {
    // 먼저 status를 선점한 호출만 피해를 적용한다 (동시 틱 이중 적용 방지)
    const claim = await q(`UPDATE ed_missiles SET status='done', remain=0 WHERE id=$1 AND status='flying' RETURNING id`, [m.id]);
    if (!claim.rows.length) return;
    const def = MISSILE_MAP[m.missile_item] || { ko: m.missile_item };
    const ko = def.ko;
    const toT = (await q('SELECT * FROM ed_territories WHERE code=$1', [m.to_code])).rows[0];
    const attacker = (await q('SELECT pid, nickname FROM ed_players WHERE pid=$1', [m.pid])).rows[0];
    const atkName = attacker ? attacker.nickname : '?';
    const tName = toT ? toT.name : m.to_code;
    const destroyedIds = [];
    let defenseWear = 0, defPid = null;
    if (toT && toT.owner_pid) {
      defPid = toT.owner_pid;
      const defender = (await q('SELECT pid, nickname, research FROM ed_players WHERE pid=$1', [defPid])).rows[0];
      const defUnits = (await q('SELECT * FROM ed_units WHERE tcode=$1 AND pid=$2', [m.to_code, defPid])).rows;
      const research = (defender && defender.research) || {};
      // 약한 유닛부터: 위력(dmg)이 감당하는 만큼 파괴하되 최소 floor(dmg/65)기(최대 보유 수)는 확실히 파괴
      const ranked = defUnits.map((u) => ({ u, cost: Math.max(20, unitPower(u, research)) })).sort((a, b) => a.cost - b.cost);
      let budget = num(m.dmg);
      const minKills = Math.min(ranked.length, Math.max(1, Math.floor(num(m.dmg) / 65)));
      for (const r of ranked) {
        if (destroyedIds.length < minKills || r.cost <= budget) { destroyedIds.push(r.u.id); budget -= r.cost; }
        else break;
      }
      if (destroyedIds.length) await q('DELETE FROM ed_units WHERE id = ANY($1::int[])', [destroyedIds]);
      else defenseWear = 15; // 방어 유닛이 없으면 영토 방어 시설 손상으로 기록
    }
    const n = destroyedIds.length;
    let text;
    if (n > 0) text = `💥 ${tName}에 ${ko} 착탄! 적 유닛 ${n}기 파괴`;
    else if (defPid) text = `💥 ${tName}에 ${ko} 착탄! 방어 시설 손상 (방어력 -${defenseWear})`;
    else text = `💥 ${tName}에 ${ko} 착탄! 빈 구역 피격`;
    const result = { impactTs: Date.now(), destroyed: n, destroyedIds, targetCode: m.to_code, targetName: tName, attackerPid: m.pid, attackerName: atkName, defenderPid: defPid, defenseWear, text };
    await q('UPDATE ed_missiles SET result=$2, remain=0 WHERE id=$1', [m.id, JSON.stringify(result)]);
    await event(m.pid, 'missile', text, { tcode: m.to_code, data: { missileId: m.id, destroyed: n } });
    if (defPid) await event(defPid, 'missile', `💥 ${atkName}님의 ${ko}가 ${tName}에 착탄했습니다 — ${n > 0 ? `유닛 ${n}기 피해` : '방어 시설 손상'}`, { tcode: m.to_code, data: { missileId: m.id } });
  }

  async function launchMissile(token, { item, fromCode, toCode } = {}) {
    const pr = await playerByToken(token);
    if (!pr) return { ok: false, error: '인증 실패' };
    await tickInner(pr.pid);
    const p = (await q('SELECT * FROM ed_players WHERE pid=$1', [pr.pid])).rows[0];
    const def = MISSILE_MAP[item];
    if (!def) return { ok: false, error: '알 수 없는 미사일' };
    const toT = (await q('SELECT * FROM ed_territories WHERE code=$1', [toCode])).rows[0];
    if (!toT) return { ok: false, error: '목표 구역을 찾을 수 없습니다' };
    if (toT.owner_pid === pr.pid) return { ok: false, error: '내 구역에는 발사할 수 없습니다' };
    if (toT.owner_pid) {
      const dv = (await q('SELECT protected FROM ed_players WHERE pid=$1', [toT.owner_pid])).rows[0];
      if (dv && dv.protected) return { ok: false, error: '상대가 초보자 보호 중이라 발사할 수 없습니다' };
    }
    let fromT = null;
    if (fromCode) {
      fromT = (await q('SELECT * FROM ed_territories WHERE code=$1', [fromCode])).rows[0];
      if (!fromT || fromT.owner_pid !== pr.pid) return { ok: false, error: '출발지는 내 영토여야 합니다' };
      const hasBase = (await q(`SELECT 1 FROM ed_buildings WHERE pid=$1 AND tcode=$2 AND type='missile_base' AND status='done' LIMIT 1`, [pr.pid, fromCode])).rows.length > 0;
      if (!hasBase) return { ok: false, error: '이 구역에는 완공된 미사일 기지가 없습니다' };
    } else {
      fromT = (await q(
        `SELECT t.* FROM ed_territories t JOIN ed_buildings b ON b.tcode = t.code
         WHERE b.pid=$1 AND b.type='missile_base' AND b.status='done' AND t.owner_pid=$1 ORDER BY b.id LIMIT 1`, [pr.pid]
      )).rows[0];
      if (!fromT) return { ok: false, error: '미사일 기지를 먼저 건설하세요 (고급 T3)' };
    }
    if (fromT.code === toT.code) return { ok: false, error: '내 구역에는 발사할 수 없습니다' };
    const dist = haversine(fromT, toT);
    if (dist > def.rangeKm) {
      return { ok: false, error: item === 'short_missile' ? '단거리 미사일 사거리 초과 — 장거리 미사일을 사용하세요' : `${def.ko} 사거리 초과 — 최대 ${def.rangeKm.toLocaleString('ko-KR')}km` };
    }
    const inv = { ...(p.inventory || {}) };
    if (!((inv[item] || 0) >= 1)) return { ok: false, error: `보유한 ${def.ko}가 없습니다 — [생산] 탭에서 제작하세요` };
    inv[item] -= 1; if (inv[item] <= 0) delete inv[item];
    await q('UPDATE ed_players SET inventory=$2 WHERE pid=$1', [pr.pid, JSON.stringify(inv)]);
    const ins = await q(
      `INSERT INTO ed_missiles (pid, missile_item, from_code, to_code, from_lat, from_lng, to_lat, to_lng, dmg, total, remain, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,'flying') RETURNING *`,
      [pr.pid, item, fromT.code, toT.code, fromT.lat, fromT.lng, toT.lat, toT.lng, def.dmg, def.speedSec]
    );
    const row = ins.rows[0];
    await event(pr.pid, 'missile', `🚀 ${p.nickname}님이 ${fromT.name} → ${toT.name}으로 ${def.ko} 발사!`, { tcode: toT.code, data: { missileId: row.id } });
    return {
      ok: true, inventory: inv, dist: Math.round(dist), flightSec: def.speedSec,
      missile: { id: row.id, item, itemKo: def.ko, dmg: def.dmg, fromCode: fromT.code, toCode: toT.code, fromName: fromT.name, toName: toT.name, fromLat: fromT.lat, fromLng: fromT.lng, toLat: toT.lat, toLng: toT.lng, total: def.speedSec, remain: def.speedSec, status: 'flying', pid: pr.pid, nickname: p.nickname }
    };
  }

  // -------------------------------------------------------------------------
  // 상태 조회 (전체 월드 스냅샷)
  // -------------------------------------------------------------------------
  async function getState(token) {
    const pr = await playerByToken(token);
    if (!pr) return { ok: false, error: '인증 실패' };
    // v2.6.0 — tick 이 돌려준 최신 플레이어 상태를 그대로 사용 (재조회 왕복 제거)
    const p = (await tick(pr.pid)) || (await q('SELECT * FROM ed_players WHERE pid=$1', [pr.pid])).rows[0];
    // 독립 조회는 병렬로 (Neon 왕복 지연 최소화 — 방송·폴링 응답 속도)
    const [playersR, terrsR, buildingsR, unitsR, craftingR, gathersR, movementsR, eventsR, missilesR] = await Promise.all([
      q(`SELECT pid, nickname, color_idx, color_hex, color_ko, protected, last_seen, home_code FROM ed_players ORDER BY created_at ASC`),
      q('SELECT code, name, name_en, continent, continent_ko, subregion, subregion_ko, zone_no, biome, biome_ko, lat, lng, area_km, income, defense_base, neighbors, owner_pid, claimed_at FROM ed_territories ORDER BY code'),
      q('SELECT id, pid, tcode, type, x, z, rot, status, remain, total, builder_unit FROM ed_buildings ORDER BY id'),
      q('SELECT id, pid, tcode, kind, name, role, equip, x, z, heading FROM ed_units ORDER BY id'),
      q('SELECT id, tcode, item, kind, remain, total FROM ed_crafting WHERE pid=$1 ORDER BY id', [pr.pid]),
      q('SELECT * FROM ed_gather ORDER BY unit_id'),
      q(`SELECT * FROM ed_movements WHERE status='moving' ORDER BY id`), // v2.3.0 — 2차·3차 다구역 창에서 지나가는 모든 파견 부대를 표시하기 위해 진행 중 이동 전체
      q('SELECT id, ts, pid, tcode, kind, text FROM ed_events ORDER BY id DESC LIMIT 40'),
      // v2.6.0 — 비행 중 미사일 전체 + 최근 10초 내 착탄(폭발 연출용). tickMissiles 와 다른 조회를 병렬로 겹친다
      tickMissiles().then(() => q(`SELECT * FROM ed_missiles WHERE status='flying' OR (status='done' AND result IS NOT NULL AND (result->>'impactTs')::bigint > $1) ORDER BY id DESC LIMIT 20`, [Date.now() - 10000])),
      q('UPDATE ed_players SET last_seen=NOW() WHERE pid=$1', [pr.pid])
    ]);
    const players = playersR.rows;
    const terrs = terrsR.rows;
    const buildings = buildingsR.rows;
    const units = unitsR.rows;
    const crafting = craftingR.rows;
    const gathers = gathersR.rows;
    const movements = movementsR.rows;
    const events = eventsR.rows;
    const missileRows = missilesR.rows;
    const homeCodes = new Set(players.filter((x) => x.home_code).map((x) => x.home_code));
    const gatherByUnit = new Map(gathers.map((g) => [g.unit_id, {
      nodeId: g.node_id, res: g.res, amount: g.amount, phase: g.phase, remain: g.remain, total: g.total,
      t_travel: g.t_travel, t_gather: g.t_gather, x: g.x, z: g.z, trips: g.trips, carried: g.carried
    }]));
    const research = p.research || {};
    const res = ensureRes(p.res);
    const doneBlds = buildings.filter((b) => b.pid === pr.pid && b.status === 'done');
    const warehouses = doneBlds.filter((b) => b.type === 'warehouse').length;
    const cap = BASE_CAP + WAREHOUSE_CAP * warehouses + 400 * (research.storage1 || 0);
    const uc = await unitCap(pr.pid);
    const playerMap = new Map(players.map((x) => [x.pid, x]));
    const terrByOwner = {};
    for (const t of terrs) if (t.owner_pid) terrByOwner[t.owner_pid] = (terrByOwner[t.owner_pid] || 0) + 1;

    const terrByCode = new Map(terrs.map((t) => [t.code, t]));
    const unitById = new Map(units.map((u) => [u.id, u]));
    const moveNow = Date.now();
    return {
      ok: true,
      now: new Date().toISOString(),
      nowMs: moveNow,
      timeScale,
      me: {
        pid: p.pid, nickname: p.nickname, colorIdx: p.color_idx, colorHex: p.color_hex, colorKo: p.color_ko,
        protected: !!p.protected, registered: Boolean(p.pw_hash), res, cap, research, research_queue: p.research_queue, inventory: p.inventory || {},
        stats: p.stats || {}, unitCap: uc
      },
      players: players.map((x) => ({ pid: x.pid, nickname: x.nickname, colorHex: x.color_hex, colorKo: x.color_ko, protected: !!x.protected, lastSeen: x.last_seen, territories: terrByOwner[x.pid] || 0 })),
      territories: terrs.map((t) => {
        const own = t.owner_pid ? playerMap.get(t.owner_pid) : null;
        return {
          code: t.code, zoneNo: t.zone_no, name: t.name, nameEn: t.name_en, continent: t.continent, continentKo: t.continent_ko,
          subregion: t.subregion || '', subregionKo: t.subregion_ko || '', biome: t.biome, biomeKo: t.biome_ko,
          lat: t.lat, lng: t.lng, areaKm: t.area_km, income: t.income, defenseBase: t.defense_base,
          neighbors: Array.isArray(t.neighbors) ? t.neighbors : [], equalArea: true,
          owner: t.owner_pid ? { pid: t.owner_pid, nickname: own ? own.nickname : '?', colorHex: own ? own.color_hex : '#888', colorKo: own ? own.color_ko : '', protected: own ? !!own.protected : false } : null,
          mine: t.owner_pid === p.pid,
          buildings: buildings.filter((b) => b.tcode === t.code).map((b) => ({ id: b.id, type: b.type, status: b.status, remain: b.remain, total: b.total, x: b.x, z: b.z, rot: b.rot, mine: b.pid === p.pid, builderUnit: b.builder_unit != null ? b.builder_unit : null })),
          // v2.4.1 — 미점령 구역도 3차 월드에서 자원 노드·라벨이 보이도록 모든 구역의 노드를 내려준다 (채집은 서버가 소유권 검사)
          nodes: territoryNodes(t, homeCodes.has(t.code)),
          resources: zoneResourceList(t, homeCodes.has(t.code)),
          units: units.filter((u) => u.tcode === t.code).map((u) => ({ id: u.id, pid: u.pid, kind: u.kind, name: u.name, role: u.role, mine: u.pid === p.pid, x: u.x, z: u.z, equip: u.pid === p.pid ? u.equip : null, gather: gatherByUnit.get(u.id) || null, colorHex: (playerMap.get(u.pid) || {}).color_hex || '#888' }))
        };
      }),
      myUnits: units.filter((u) => u.pid === p.pid).map((u) => ({ ...u, stats: unitStats(u, research), moving: u.tcode === '__moving__', gather: gatherByUnit.get(u.id) || null })),
      buildings: buildings.filter((b) => b.pid === pr.pid).map((b) => ({ ...b, builderUnit: b.builder_unit != null ? b.builder_unit : null })),
      crafting,
      movements: movements.map((m) => {
        const f = terrByCode.get(m.from_code), tt = terrByCode.get(m.to_code);
        const ids = Array.isArray(m.unit_ids) ? m.unit_ids : [];
        const total = num(m.total), remain = num(m.remain);
        return {
          ...m, toName: (tt || {}).name, fromName: (f || {}).name,
          fromLat: f ? f.lat : null, fromLng: f ? f.lng : null, toLat: tt ? tt.lat : null, toLng: tt ? tt.lng : null,
          progress: total > 0 ? Math.max(0, Math.min(1, 1 - remain / total)) : 0,
          unitDetails: ids.map((id) => { const u = unitById.get(id); return u ? { id: u.id, kind: u.kind, name: u.name, colorHex: (playerMap.get(u.pid) || {}).color_hex || '#888' } : null; }).filter(Boolean)
        };
      }),
      missiles: missileRows.map((m) => {
        const f = terrByCode.get(m.from_code), tt = terrByCode.get(m.to_code);
        const res = m.result || {};
        return {
          id: m.id, item: m.missile_item, itemKo: (MISSILE_MAP[m.missile_item] || {}).ko || m.missile_item, dmg: m.dmg,
          pid: m.pid, nickname: (playerMap.get(m.pid) || {}).nickname || '?',
          fromCode: m.from_code, toCode: m.to_code, fromName: f ? f.name : m.from_code, toName: tt ? tt.name : m.to_code,
          fromLat: m.from_lat != null ? m.from_lat : (f ? f.lat : null), fromLng: m.from_lng != null ? m.from_lng : (f ? f.lng : null),
          toLat: m.to_lat != null ? m.to_lat : (tt ? tt.lat : null), toLng: m.to_lng != null ? m.to_lng : (tt ? tt.lng : null),
          total: num(m.total), remain: m.status === 'flying' ? Math.max(0, num(m.remain)) : 0, status: m.status,
          launchedAt: m.created_at ? new Date(m.created_at).getTime() : null,
          impactTs: res.impactTs || null, destroyed: res.destroyed || 0, resultText: res.text || ''
        };
      }),
      events,
      online: [...hostingOnline]
    };
  }

  async function tickAll() {
    try {
      await tickMissiles();
      const rows = (await q(`SELECT pid FROM ed_players WHERE last_seen > NOW() - INTERVAL '30 minutes' OR protected = TRUE`)).rows;
      for (const r of rows) await tick(r.pid);
    } catch (e) { /* DB 미연결 등은 무시 */ }
  }

  const locked = (fn) => async (token, body) => {
    const pr = await playerByToken(token);
    if (!pr) return { ok: false, error: '인증 실패' };
    return withLock('p:' + pr.pid, () => fn(token, body));
  };
  return {
    seedWorld, join, register, login, tick, tickAll, getState,
    build: locked(build), craft: locked(craft), research: locked(research), setRole: locked(setRole),
    equip: locked(equip), move: locked(move), moveBuilding: locked(moveBuilding), setPosition: locked(setPosition), gather: locked(gather),
    launchMissile: locked(launchMissile), tickMissiles,
    get timeScale() { return T(); },
    routeInfo, playerByToken, unitCap, _online: hostingOnline
  };
}

export { META, RESOURCES, RESOURCE_KEYS, RESOURCE_KO, BUILDINGS, EQUIPMENT, RESEARCH };
