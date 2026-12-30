// EARTH DOMINION — 게임 데이터 (자원·건물·장비/무기·연구·영토)
// 모든 수치는 게임 규칙용 추상화 값입니다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONTINENT_KO } from './geo.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// 9종 자원
// ---------------------------------------------------------------------------
export const RESOURCES = [
  { key: 'iron', ko: '철광석' },
  { key: 'copper', ko: '구리' },
  { key: 'coal', ko: '석탄' },
  { key: 'gold', ko: '금' },
  { key: 'stone', ko: '석재' },
  { key: 'wood', ko: '목재' },
  { key: 'food', ko: '식량' },
  { key: 'oil', ko: '석유' },
  { key: 'rare', ko: '희귀' }
];
export const RESOURCE_KEYS = RESOURCES.map((r) => r.key);
export const RESOURCE_KO = Object.fromEntries(RESOURCES.map((r) => [r.key, r.ko]));

// v2.1.0 — 거의 빈 상태로 시작: 직접 캐서 모아야 한다 (가만히 있어도 차오르지 않음)
export const STARTER_RESOURCES = { iron: 0, copper: 0, coal: 0, gold: 0, stone: 5, wood: 10, food: 20, oil: 0, rare: 0 };
export const BASE_CAP = 2000;
export const WAREHOUSE_CAP = 800;

// 플레이어 색상 팔레트 (첫 번째 = 빨간 졸라맨)
export const PLAYER_PALETTE = [
  { key: 'red', ko: '빨간', hex: '#dc1f1a' },
  { key: 'blue', ko: '파란', hex: '#2b6bdc' },
  { key: 'emerald', ko: '에메랄드', hex: '#1c9f63' },
  { key: 'yellow', ko: '노란', hex: '#d9a514' },
  { key: 'purple', ko: '보라', hex: '#854cd6' },
  { key: 'orange', ko: '주황', hex: '#e2701c' },
  { key: 'teal', ko: '청록', hex: '#1597a3' },
  { key: 'pink', ko: '분홍', hex: '#dd5396' },
  { key: 'lime', ko: '연두', hex: '#7bb42a' },
  { key: 'brown', ko: '갈색', hex: '#8a5a34' },
  { key: 'cyan', ko: '하늘', hex: '#2fa8d8' },
  { key: 'magenta', ko: '자주', hex: '#b03bbd' }
];

// ---------------------------------------------------------------------------
// 바이옴별 기본 생산량 (분당)
// ---------------------------------------------------------------------------
export const BIOMES = {
  plains: { ko: '평원', income: { iron: 0.9, copper: 0.5, coal: 0.5, gold: 0.2, stone: 1.0, wood: 1.4, food: 2.6, oil: 0.2, rare: 0.06 } },
  forest: { ko: '숲', income: { iron: 0.6, copper: 0.3, coal: 0.4, gold: 0.08, stone: 0.7, wood: 3.2, food: 1.8, oil: 0.1, rare: 0.06 } },
  desert: { ko: '사막', income: { iron: 0.9, copper: 0.6, coal: 0.3, gold: 0.7, stone: 1.3, wood: 0.15, food: 0.3, oil: 2.6, rare: 0.18 } },
  mountain: { ko: '산악', income: { iron: 2.6, copper: 1.8, coal: 2.2, gold: 1.1, stone: 2.0, wood: 0.4, food: 0.4, oil: 0.06, rare: 0.6 } },
  tundra: { ko: '설원', income: { iron: 1.0, copper: 0.4, coal: 0.9, gold: 0.3, stone: 1.1, wood: 0.3, food: 0.25, oil: 1.6, rare: 0.35 } },
  island: { ko: '섬', income: { iron: 0.4, copper: 0.3, coal: 0.2, gold: 0.3, stone: 0.9, wood: 1.5, food: 2.2, oil: 0.9, rare: 0.25 } }
};
function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
function seededRand(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

let _territories = null;
let _zoneRaw = null;
export function loadZoneData() {
  if (_zoneRaw) return _zoneRaw;
  _zoneRaw = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../public/data/equal_zones.json'), 'utf8'));
  return _zoneRaw;
}
function pointInRing(lng, lat, ring) {
  let inside = false;
  const n = ring.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const xi = ring[i], yi = ring[i + 1], xj = ring[j], yj = ring[j + 1];
    const hit = ((yi > lat) !== (yj > lat)) && (lng < (xj - xi) * (lat - yi) / (yj - yi) + xi);
    if (hit) inside = !inside;
  }
  return inside;
}
// v2.2.0 — 동일 넓이 구역(Equal-Area Zones): 실제 국가 국경이 아닌 균일 면적 구역 200개
export function loadTerritories() {
  if (_territories) return _territories;
  const raw = loadZoneData();
  const out = [];
  for (const z of raw.zones) {
    // 모든 구역 면적이 거의 같으므로 방어력 기준도 동일하게 산출된다
    const defenseBase = 10 + Math.round(Math.min(20, Math.log10(Math.max(1, (z.areaKm || 600000) / 3000)) * 8));
    out.push({
      code: z.code, zoneNo: z.zoneNo, name: z.name, name_en: z.name_en || z.name,
      continent: z.continent, continentKo: z.continentKo, subregion: z.subregion || '', subregionKo: z.subregionKo || '',
      biome: z.biome, biomeKo: z.biomeKo, lat: z.lat, lng: z.lng,
      areaKm: z.areaKm, income: z.income, defenseBase, isIsland: !!z.isIsland,
      neighbors: z.neighbors || [], equalArea: true
    });
  }
  _territories = out;
  return out;
}
// 위경도 → 구역 코드 (구역 경계 폴리곤 기준, 바다/남극은 null)
export function zoneCodeAt(latIn, lngIn) {
  const lat = Number(latIn), lng0 = Number(lngIn);
  if (!Number.isFinite(lat) || !Number.isFinite(lng0)) return null;
  const L = ((lng0 + 180) % 360 + 360) % 360 - 180;
  for (const z of loadZoneData().zones) {
    const b = z.bbox;
    if (lat < b[1] || lat > b[3]) continue;
    const inLng = b[0] <= b[2] ? (L >= b[0] && L <= b[2]) : (L >= b[0] || L <= b[2]);
    if (!inLng) continue;
    let inside = false;
    for (const ring of z.rings) if (pointInRing(L, lat, ring)) inside = !inside;
    if (inside) return z.code;
  }
  return null;
}
export function zoneAt(latIn, lngIn) {
  const code = zoneCodeAt(latIn, lngIn);
  return code ? loadTerritories().find((t) => t.code === code) || null : null;
}
// 구역 중심 기준 유닛 좌표(1유닛≈2.55km: x=동+, z=남+) → 위경도 (클라이언트와 동일한 척도)
export const UNIT_DEG = 1.1 / 48;
export function unitToLatLng(t, x, z) {
  const cosLat = Math.max(0.25, Math.cos(t.lat * Math.PI / 180));
  return [t.lat - z * UNIT_DEG, t.lng + x * UNIT_DEG / cosLat];
}
export { pointInRing as _zonePointInRing };
export const TERRITORY_MAP = () => new Map(loadTerritories().map((t) => [t.code, t]));

// ---------------------------------------------------------------------------
// 건물 19종
// ---------------------------------------------------------------------------
export const BUILDINGS = [
  // tier 1 — 기초
  { id: 'shelter', ko: '기초 거주지', tier: 1, cost: { wood: 40, stone: 20 }, sec: 55, req: null, def: 0, desc: '졸라맨 수용 한도 +2' },
  { id: 'mine', ko: '광산', tier: 1, cost: { wood: 35, stone: 25 }, sec: 70, req: null, def: 0, desc: '이 영토 광물 채집량 +25%' },
  { id: 'lumber', ko: '목재 생산 시설', tier: 1, cost: { wood: 25, stone: 15 }, sec: 50, req: null, def: 0, desc: '이 영토 목재 채집량 +30%' },
  { id: 'warehouse', ko: '창고', tier: 1, cost: { wood: 45, stone: 35 }, sec: 60, req: null, def: 0, desc: '모든 자원 저장 한도 +250' },
  { id: 'workshop', ko: '작업장', tier: 1, cost: { wood: 50, stone: 40, iron: 20 }, sec: 80, req: null, def: 0, desc: '중급 건물 해금 · 건설 속도 보정' },
  { id: 'farm', ko: '농장', tier: 1, cost: { wood: 30, stone: 10 }, sec: 50, req: null, def: 0, desc: '이 영토 식량 채집량 +35%' },
  // tier 2 — 중급
  { id: 'smelter', ko: '제련소', tier: 2, cost: { stone: 60, iron: 40, coal: 25 }, sec: 150, req: 'workshop', def: 0, desc: '이 영토 철·구리·금 채집량 +30%' },
  { id: 'weaponworks', ko: '무기 제작소', tier: 2, cost: { stone: 60, iron: 60, wood: 30 }, sec: 160, req: 'workshop', def: 0, desc: '개인 무기 제작 해금' },
  { id: 'gearworks', ko: '장비 제작소', tier: 2, cost: { stone: 70, iron: 70, copper: 30 }, sec: 170, req: 'workshop', def: 0, desc: '방어구·보조장비·지상 장비 제작 해금' },
  { id: 'lab', ko: '연구소', tier: 2, cost: { wood: 60, stone: 60, iron: 40 }, sec: 180, req: 'workshop', def: 0, desc: '기술 연구 해금 (T1·T2)' },
  { id: 'barracks', ko: '병영', tier: 2, cost: { wood: 60, stone: 50, iron: 30 }, sec: 135, req: 'workshop', def: 15, desc: '졸라맨 훈련 해금 · 영토 방어 +15' },
  { id: 'repairshop', ko: '정비소', tier: 2, cost: { stone: 50, iron: 60 }, sec: 130, req: 'workshop', def: 10, desc: '영토 방어 +10 · 차량 정비' },
  // tier 3 — 고급
  { id: 'factory', ko: '대형 공장', tier: 3, cost: { stone: 120, iron: 120, coal: 60 }, sec: 330, req: 'lab', def: 0, desc: '모든 채집량 +15% · 중장비 제작 해금' },
  { id: 'milbase', ko: '군사 기지', tier: 3, cost: { stone: 120, iron: 100, wood: 60 }, sec: 360, req: 'lab', def: 40, desc: '영토 방어 +40 · 병력 한도 +3' },
  { id: 'airport', ko: '공항', tier: 3, cost: { stone: 150, iron: 120, oil: 60 }, sec: 420, req: 'lab', def: 10, desc: '항공기 제작 · 항공 이동 가능' },
  { id: 'harbor', ko: '항구', tier: 3, cost: { stone: 120, wood: 100, iron: 40 }, sec: 400, req: 'lab', def: 15, desc: '해상 장비 제작 · 해상 이동 가능' },
  { id: 'radar', ko: '레이더 시설', tier: 3, cost: { stone: 60, iron: 60, coal: 20 }, sec: 300, req: 'lab', def: 25, desc: '영토 방어 +25 · 정찰 범위 확장' },
  { id: 'powerplant', ko: '발전소', tier: 3, cost: { stone: 100, iron: 80, coal: 50 }, sec: 360, req: 'lab', def: 0, desc: '모든 채집량 +25%' },
  { id: 'advlab', ko: '고급 연구 시설', tier: 3, cost: { stone: 150, iron: 120, gold: 50 }, sec: 450, req: 'lab', def: 0, desc: '고급(3차) 연구 해금' },
  // v2.6.0 — 미사일 기지: 단거리·장거리 미사일 제작 및 지구본 발사 해금
  { id: 'missile_base', ko: '미사일 기지', tier: 3, cost: { stone: 130, iron: 120, oil: 50, rare: 10 }, sec: 240, req: 'lab', def: 20, desc: '단거리·장거리 미사일 제작 및 지구본 발사 해금' }
];
export const BUILDING_MAP = Object.fromEntries(BUILDINGS.map((b) => [b.id, b]));

// ---------------------------------------------------------------------------
// 장비/무기 28종 + 졸라맨
// ---------------------------------------------------------------------------
export const EQUIPMENT = [
  // ---- 개인 장비 13종 ----
  { id: 'sword_shield', ko: '검과 방패', cat: 'personal', slot: 'weapon', attack: 14, range: 1, speed: 1, defense: 8, cost: { iron: 20, wood: 10 }, upkeep: {}, sec: 35, req: 'weaponworks', tech: null, desc: '근접전용 검과 방패' },
  { id: 'pistol', ko: '권총', cat: 'personal', slot: 'weapon', attack: 16, range: 3, speed: 1, defense: 1, cost: { iron: 25, copper: 10 }, upkeep: {}, sec: 35, req: 'weaponworks', tech: null, desc: '가볍고 빠른 초보 무기' },
  { id: 'assault_rifle', ko: '돌격소총', cat: 'personal', slot: 'weapon', attack: 24, range: 5, speed: 1, defense: 1, cost: { iron: 35, wood: 15, copper: 10 }, upkeep: {}, sec: 45, req: 'weaponworks', tech: null, desc: '균형 잡힌 주력 소총' },
  { id: 'battle_rifle', ko: '전투소총', cat: 'personal', slot: 'weapon', attack: 32, range: 7, speed: 1, defense: 2, cost: { iron: 45, wood: 20, copper: 15 }, upkeep: {}, sec: 60, req: 'weaponworks', tech: 'firearms', desc: '사거리가 긴 전투소총' },
  { id: 'sniper', ko: '저격소총', cat: 'personal', slot: 'weapon', attack: 42, range: 12, speed: 1, defense: 1, cost: { iron: 55, wood: 25, copper: 20, gold: 5 }, upkeep: {}, sec: 75, req: 'weaponworks', tech: 'firearms', desc: '최장 사거리 저격소총' },
  { id: 'lmg', ko: '경기관총', cat: 'personal', slot: 'weapon', attack: 38, range: 6, speed: 1, defense: 2, cost: { iron: 60, wood: 20, copper: 15 }, upkeep: {}, sec: 70, req: 'weaponworks', tech: 'firearms', desc: '화력이 좋은 경기관총' },
  { id: 'hmg', ko: '중기관총', cat: 'personal', slot: 'weapon', attack: 52, range: 7, speed: 0.8, defense: 4, cost: { iron: 80, copper: 25, coal: 10 }, upkeep: {}, sec: 80, req: 'weaponworks', tech: 'firearms', desc: '중화력 중기관총' },
  { id: 'grenade_launcher', ko: '유탄 발사기', cat: 'personal', slot: 'weapon', attack: 48, range: 6, speed: 0.9, defense: 2, cost: { iron: 70, copper: 20, coal: 15 }, upkeep: {}, sec: 75, req: 'weaponworks', tech: 'firearms', desc: '곡사 화력 유탄 발사기' },
  { id: 'rocket_launcher', ko: '로켓 발사기', cat: 'personal', slot: 'weapon', attack: 70, range: 9, speed: 0.8, defense: 2, cost: { iron: 90, copper: 30, coal: 20, oil: 10 }, upkeep: {}, sec: 95, req: 'weaponworks', tech: 'firearms', desc: '대(對)장갑 로켓 발사기' },
  { id: 'body_armor', ko: '방탄복', cat: 'personal', slot: 'armor', attack: 0, range: 0, speed: 1, defense: 22, cost: { iron: 30, wood: 5 }, upkeep: {}, sec: 45, req: 'gearworks', tech: null, desc: '방어력 +22' },
  { id: 'combat_helmet', ko: '전투 헬멧', cat: 'personal', slot: 'helmet', attack: 0, range: 0, speed: 1, defense: 12, cost: { iron: 25, coal: 5 }, upkeep: {}, sec: 35, req: 'gearworks', tech: null, desc: '방어력 +12' },
  { id: 'radio', ko: '무전기', cat: 'personal', slot: 'acc', attack: 4, range: 3, speed: 1, defense: 3, cost: { copper: 20, iron: 10 }, upkeep: {}, sec: 35, req: 'gearworks', tech: null, desc: '지휘 보정 (공격 +4, 방어 +3)' },
  { id: 'nvg', ko: '야간투시 장비', cat: 'personal', slot: 'acc', attack: 10, range: 4, speed: 1, defense: 2, cost: { copper: 25, iron: 15, rare: 4 }, upkeep: {}, sec: 50, req: 'gearworks', tech: null, desc: '야간 작전 보정 (공격 +10)' },
  // ---- 지상 장비 6종 ----
  { id: 'tank', ko: '전차', cat: 'ground', attack: 120, range: 9, speed: 6, defense: 70, cost: { iron: 120, copper: 30, coal: 50, oil: 30 }, upkeep: { oil: 0.6, food: 0.2 }, sec: 130, req: 'factory', tech: null, desc: '주력 전차' },
  { id: 'apc', ko: '장갑차', cat: 'ground', attack: 60, range: 6, speed: 14, defense: 45, cost: { iron: 80, copper: 20, oil: 20 }, upkeep: { oil: 0.4 }, sec: 90, req: 'gearworks', tech: null, desc: '빠른 장갑차' },
  { id: 'artillery', ko: '자주포', cat: 'ground', attack: 150, range: 20, speed: 4, defense: 25, cost: { iron: 130, copper: 20, coal: 40 }, upkeep: { oil: 0.5 }, sec: 150, req: 'factory', tech: null, desc: '장거리 자주포' },
  { id: 'engineer_vehicle', ko: '공병 차량', cat: 'ground', attack: 15, range: 2, speed: 12, defense: 30, cost: { iron: 60, wood: 40, oil: 15 }, upkeep: { oil: 0.3 }, sec: 80, req: 'gearworks', tech: null, desc: '건설 보조 차량' },
  { id: 'radar_vehicle', ko: '레이더 차량', cat: 'ground', attack: 5, range: 26, speed: 12, defense: 20, cost: { iron: 50, copper: 30, oil: 10 }, upkeep: { oil: 0.3 }, sec: 75, req: 'gearworks', tech: null, desc: '정찰 레이더 차량' },
  { id: 'transport_truck', ko: '수송 차량', cat: 'ground', attack: 0, range: 1, speed: 18, defense: 18, cost: { iron: 50, wood: 40, oil: 15 }, upkeep: { oil: 0.3 }, sec: 70, req: 'gearworks', tech: null, desc: '물자 수송 차량' },
  // ---- 해상 장비 5종 ----
  { id: 'transport_ship', ko: '수송선', cat: 'naval', attack: 10, range: 2, speed: 16, defense: 30, cost: { wood: 90, iron: 50, oil: 20 }, upkeep: { oil: 0.6 }, sec: 100, req: 'harbor', tech: null, desc: '여러 유닛을 태우고 바다를 건너는 수송선' },
  { id: 'destroyer', ko: '구축함', cat: 'naval', attack: 140, range: 14, speed: 26, defense: 70, cost: { iron: 150, coal: 40, oil: 40 }, upkeep: { oil: 1.0 }, sec: 150, req: 'harbor', tech: 'naval_tech', desc: '주력 구축함' },
  { id: 'carrier', ko: '항공모함', cat: 'naval', attack: 90, range: 30, speed: 14, defense: 110, cost: { iron: 260, coal: 80, oil: 80, rare: 15 }, upkeep: { oil: 1.6 }, sec: 200, req: 'harbor', tech: 'naval_tech', desc: '항공기 운용이 가능한 항공모함' },
  { id: 'submarine', ko: '잠수함', cat: 'naval', attack: 180, range: 16, speed: 18, defense: 55, cost: { iron: 170, copper: 40, oil: 40, rare: 10 }, upkeep: { oil: 1.0 }, sec: 170, req: 'harbor', tech: 'naval_tech', desc: '은밀한 잠수함' },
  { id: 'scout_ship', ko: '정찰선', cat: 'naval', attack: 30, range: 8, speed: 30, defense: 20, cost: { wood: 60, iron: 40, oil: 10 }, upkeep: { oil: 0.4 }, sec: 70, req: 'harbor', tech: null, desc: '빠른 정찰선' },
  // ---- 항공 장비 4종 ----
  { id: 'fighter', ko: '전투기', cat: 'air', attack: 170, range: 14, speed: 60, defense: 40, cost: { iron: 140, copper: 40, oil: 40 }, upkeep: { oil: 0.9 }, sec: 150, req: 'airport', tech: 'aviation', desc: '제공권 전투기' },
  { id: 'transport_plane', ko: '수송기', cat: 'air', attack: 5, range: 2, speed: 45, defense: 35, cost: { iron: 120, copper: 30, oil: 30 }, upkeep: { oil: 0.8 }, sec: 130, req: 'airport', tech: null, desc: '원거리 병력 수송기' },
  { id: 'helicopter', ko: '헬리콥터', cat: 'air', attack: 80, range: 8, speed: 50, defense: 35, cost: { iron: 90, copper: 30, oil: 25 }, upkeep: { oil: 0.6 }, sec: 100, req: 'airport', tech: null, desc: '근접 지원 헬리콥터' },
  { id: 'scout_drone', ko: '정찰 드론', cat: 'air', attack: 10, range: 22, speed: 70, defense: 10, cost: { copper: 30, iron: 20, oil: 10 }, upkeep: { oil: 0.2 }, sec: 60, req: 'airport', tech: null, desc: '정찰 드론' },
  // ---- v2.6.0 미사일 2종 (소모품 — [생산]에서 제작해 p.inventory에 보관, 지구본에서 발사) ----
  { id: 'short_missile', ko: '단거리 미사일', cat: 'missile', rangeKm: 3500, dmg: 95, speedSec: 8, cost: { iron: 55, coal: 20, oil: 25 }, sec: 65, req: 'missile_base', tech: null, desc: '인근·중거리 구역 폭격 (최대 3,500km)' },
  { id: 'long_missile', ko: '장거리 미사일', cat: 'missile', rangeKm: 20000, dmg: 180, speedSec: 14, cost: { iron: 95, copper: 30, coal: 35, oil: 50, rare: 10 }, sec: 110, req: 'missile_base', tech: null, desc: '지구 반대편까지 타격 가능한 대륙간 미사일' }
];
export const EQUIPMENT_MAP = Object.fromEntries(EQUIPMENT.map((e) => [e.id, e]));
export const MISSILES = EQUIPMENT.filter((e) => e.cat === 'missile');
export const MISSILE_MAP = Object.fromEntries(MISSILES.map((m) => [m.id, m]));
// v2.6.0 — [생산] 탭 분류 라벨
export const CRAFT_CATS = [
  { id: 'personal', ko: '개인' }, { id: 'ground', ko: '지상' }, { id: 'naval', ko: '해상' }, { id: 'air', ko: '항공' }, { id: 'missile', ko: '미사일' }
];

export const STICKMAN = { id: 'stickman', ko: '인간', cat: 'unit', cost: { food: 25, wood: 10 }, sec: 40, req: 'shelter', desc: '기본 클레이 인간 훈련' };
export const CRAFTABLES = Object.fromEntries([...EQUIPMENT.map((e) => [e.id, e]), [STICKMAN.id, STICKMAN]]);

export const UNIT_ROLES = [
  { key: 'idle', ko: '대기' }, { key: 'gather', ko: '채집' }, { key: 'build', ko: '건설' },
  { key: 'scout', ko: '정찰' }, { key: 'combat', ko: '전투' }, { key: 'research', ko: '연구' }
];

// ---------------------------------------------------------------------------
// 연구 12종
// ---------------------------------------------------------------------------
export const RESEARCH = [
  { id: 'agri1', ko: '농업 개량', tier: 1, cost: { food: 60, gold: 10 }, sec: 60, desc: '식량 채집량 +20%' },
  { id: 'forestry1', ko: '벌목 기술', tier: 1, cost: { wood: 60, stone: 20 }, sec: 60, desc: '목재 채집량 +25%' },
  { id: 'mining1', ko: '광산 기술', tier: 1, cost: { stone: 60, iron: 30 }, sec: 70, desc: '광물(철·구리·석탄·금·희귀) 채집량 +20%' },
  { id: 'storage1', ko: '보관 기술', tier: 1, cost: { wood: 80, stone: 60 }, sec: 70, desc: '모든 자원 저장 한도 +400' },
  { id: 'metallurgy', ko: '야금 기술', tier: 2, cost: { iron: 80, coal: 40 }, sec: 120, desc: '철·구리·금 채집량 +25%' },
  { id: 'firearms', ko: '화기 개량', tier: 2, cost: { iron: 80, copper: 40 }, sec: 130, desc: '개인 무기 공격 +20% · 전투소총·저격소총·기관총·유탄·로켓 해금' },
  { id: 'armor_tech', ko: '방어구 개량', tier: 2, cost: { iron: 70, copper: 30 }, sec: 120, desc: '모든 유닛 방어력 +15%' },
  { id: 'logistics', ko: '물류 최적화', tier: 2, cost: { wood: 80, iron: 40 }, sec: 120, desc: '건설·제작 속도 +15%' },
  { id: 'naval_tech', ko: '조선 기술', tier: 2, cost: { wood: 120, iron: 60 }, sec: 150, desc: '해상 이동 +25% · 구축함·잠수함·항모 해금' },
  { id: 'aviation', ko: '항공 기술', tier: 2, cost: { iron: 100, copper: 50, oil: 30 }, sec: 150, desc: '항공 이동 +25% · 전투기 해금' },
  { id: 'adv_weapons', ko: '첨단 무기', tier: 3, cost: { iron: 150, rare: 20, gold: 40 }, sec: 240, desc: '전체 공격력 +25%', req: 'advlab' },
  { id: 'adv_energy', ko: '첨단 에너지', tier: 3, cost: { coal: 120, oil: 80, rare: 15 }, sec: 240, desc: '모든 채집량 +20%', req: 'advlab' }
];
export const RESEARCH_MAP = Object.fromEntries(RESEARCH.map((r) => [r.id, r]));

// ---------------------------------------------------------------------------
// v2.1.0 — 실제 왕복 채집: 영토별 3D 자원 노드 (서버·클라이언트 동일 정의)
// 노드 좌표는 영토 중심 기준 유닛 좌표(x=동, z=남, 1유닛≈2.55km / 미니월드 1로컬단위)
// ---------------------------------------------------------------------------
export const NODE_YIELD = { wood: 8, stone: 6, food: 6, iron: 5, copper: 4, coal: 5, gold: 3, oil: 4, rare: 2 };
export const NODE_KIND = { wood: 'tree', stone: 'quarry', food: 'farm', oil: 'oilwell', iron: 'ore', copper: 'ore', coal: 'ore', gold: 'ore', rare: 'ore' };
export const NODE_KIND_KO = { tree: '나무·숲', quarry: '채석장', farm: '농지', oilwell: '유정', ore: '광맥' };
export const NODE_GATHER_SEC = { tree: 9, quarry: 10, farm: 8, oilwell: 12, ore: 11 };
export const NODE_WALK_SPEED = 2.1; // 미니월드 걷기 속도와 동일 (유닛 좌표/초)
const NODE_BASE = ['wood', 'stone', 'food', 'iron', 'copper', 'coal', 'gold', 'oil', 'rare'];
const NODE_BIOME_EXTRA = {
  plains: ['wood', 'food', 'iron'],
  forest: ['wood', 'wood', 'food'],
  desert: ['oil', 'oil', 'stone'],
  mountain: ['iron', 'stone', 'coal'],
  tundra: ['coal', 'oil', 'rare'],
  island: ['wood', 'food', 'copper']
};
const _nodeCache = new Map();
// v2.2.0 — 3차 진입 기본 카메라 정면(+z = 카메라 쪽) 시야 안쪽에 기본 자원을 가까이 배치
export const NODE_FRONT = { wood: [-0.72, 1.5], stone: [0.72, 1.5], food: [-0.72, 2.9], iron: [0.72, 2.9] };
// 일반(비본진) 구역: 바이옴별로 2~4종류의 자원만 선별적으로 존재 (전부 있지 않음)
const ZONE_RES_BY_BIOME = {
  plains: ['iron', 'food', 'wood', 'stone'],
  forest: ['wood', 'food', 'stone'],
  desert: ['oil', 'gold', 'stone', 'rare'],
  mountain: ['iron', 'coal', 'rare', 'stone'],
  tundra: ['oil', 'coal', 'rare'],
  island: ['wood', 'food', 'copper', 'oil']
};
// v2.4.0 — 바이옴 필수 자원: 산악은 석탄·철광석을, 설원은 석탄을 항상 포함한다(석탄이 산악·설원 어디에도 보이지 않던 문제 해결)
const ZONE_ALWAYS_BY_BIOME = {
  mountain: ['iron', 'coal'],
  tundra: ['coal']
};
// v2.4.0 — 전 대륙 분포 보강: 일반 바이옴에도 특화 자원(석탄·구리·금·석유)을 일부 구역에만 자연스럽게 분포 (최대 4종 유지)
const ZONE_SPECIALTY_BY_BIOME = {
  plains: [['coal', 0.24], ['copper', 0.24], ['oil', 0.12], ['gold', 0.12]],
  forest: [['coal', 0.24], ['copper', 0.24], ['oil', 0.12], ['gold', 0.14]],
  desert: [['coal', 0.36], ['copper', 0.24], ['rare', 0.10]],
  island: [['coal', 0.12], ['gold', 0.20]],
  mountain: [['gold', 0.22], ['copper', 0.18]],
  tundra: [['gold', 0.16], ['copper', 0.16]]
};
// 본진(플레이어가 처음 시작한 구역): 초반 정착용 기본 기초 자원(목재·석재·식량·철광석)만 넉넉히
const HOME_RES = ['wood', 'stone', 'food', 'iron', 'wood', 'stone', 'food', 'iron', 'wood', 'stone', 'food', 'iron'];
export function zoneResourceList(t, isHome = false) {
  if (isHome) return ['wood', 'stone', 'food', 'iron'];
  const biome = BIOMES[t && t.biome] ? t.biome : 'plains';
  const pool = ZONE_RES_BY_BIOME[biome] || ZONE_RES_BY_BIOME.plains;
  const rnd = seededRand(hashStr((t && t.code ? t.code : '') + '|res') ^ 0x2f6e2b1);
  const keep = 2 + Math.floor(rnd() * Math.min(3, pool.length - 1)); // 2..min(4,pool)
  const arr = pool.slice();
  for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  const picked = arr.slice(0, Math.min(arr.length, keep));
  // 필수 자원은 개수와 무관하게 항상 포함 (자리가 없으면 마지막 선택을 대체)
  for (const r of ZONE_ALWAYS_BY_BIOME[biome] || []) {
    if (picked.includes(r)) continue;
    if (picked.length >= 4) picked[picked.length - 1] = r; else picked.push(r);
  }
  // 특화 자원 — 일부 구역에만, 4종을 넘지 않게
  for (const [res, p] of ZONE_SPECIALTY_BY_BIOME[biome] || []) {
    const roll = rnd();
    if (roll < p && !picked.includes(res) && picked.length < 4) picked.push(res);
  }
  // 표시 순서는 자원 키 순서(철광석·구리·석탄·금·석재·목재·식량·석유·희귀)로 통일
  return picked.sort((a, b) => RESOURCE_KEYS.indexOf(a) - RESOURCE_KEYS.indexOf(b));
}
export function territoryNodes(t, isHome = false) {
  if (!t || !t.code) return [];
  const home = !!isHome;
  const key = t.code + '|' + (t.biome || 'plains') + (home ? '|home' : '|gen');
  if (_nodeCache.has(key)) return _nodeCache.get(key);
  const biome = BIOMES[t.biome] ? t.biome : 'plains';
  const rnd = seededRand(hashStr(key) ^ 0x51ed270b);
  let list;
  if (home) list = HOME_RES.slice();
  else {
    const kinds = zoneResourceList(t, false);
    list = [];
    const n = 8; // 일반 구역: 8개 노드 (2~4종류에 분배)
    for (let i = 0; i < n; i++) list.push(kinds[i % kinds.length]);
  }
  const nodes = [];
  const placed = [];
  const far = (x, z, d) => { for (const q of placed) if (Math.hypot(q.x - x, q.z - z) < d) return false; return true; };
  // 본진 첫 4개(목재·석재·식량·철광석)를 정면 시야에 한눈에
  let frontDone = {};
  for (let i = 0; i < list.length; i++) {
    const res = list[i];
    const kind = NODE_KIND[res];
    let x, z;
    if (home && NODE_FRONT[res] && !frontDone[res]) {
      frontDone[res] = true;
      x = NODE_FRONT[res][0] + (rnd() - 0.5) * 0.16;
      z = NODE_FRONT[res][1] + (rnd() - 0.5) * 0.16;
    } else {
      let ok = false;
      for (let tryI = 0; tryI < 16; tryI++) {
        const ang = i * 2.39996 + tryI * 0.55 + (rnd() - 0.5) * 0.35;
        const rad = (home ? 5.8 : 4.6) + (((i * 5 + tryI * 3) % 12) / 11) * (home ? 4.7 : 4.4) + (rnd() - 0.5) * 0.4;
        x = Math.cos(ang) * rad; z = Math.sin(ang) * rad;
        if (far(x, z, 2.6)) { ok = true; break; }
      }
      if (!ok) { const ang = i * 2.39996; x = Math.cos(ang) * 8.6; z = Math.sin(ang) * 8.6; }
    }
    x = Math.round(x * 100) / 100; z = Math.round(z * 100) / 100;
    placed.push({ x, z });
    const gatherSec = NODE_GATHER_SEC[kind] + ((res === 'rare' || res === 'gold') ? 2 : 0);
    nodes.push({
      id: `${t.code}-r${i}`, idx: i, res, kind, kindKo: NODE_KIND_KO[kind],
      x, z, amount: NODE_YIELD[res], gatherSec
    });
  }
  _nodeCache.set(key, nodes);
  return nodes;
}
export function nodeTrip(node) {
  const travel = Math.max(1.5, Math.round((Math.hypot(node.x, node.z) / NODE_WALK_SPEED) * 10) / 10);
  const gather = node.gatherSec;
  return { travel, gather, total: Math.round((travel * 2 + gather) * 10) / 10 };
}


export const META = {
  resources: RESOURCES,
  biomes: Object.fromEntries(Object.entries(BIOMES).map(([k, v]) => [k, v.ko])),
  buildings: BUILDINGS,
  equipment: EQUIPMENT,
  missiles: MISSILES,
  craftCats: CRAFT_CATS,
  stickman: STICKMAN,
  research: RESEARCH,
  roles: UNIT_ROLES,
  palette: PLAYER_PALETTE,
  baseCap: BASE_CAP,
  warehouseCap: WAREHOUSE_CAP,
  starter: STARTER_RESOURCES,
  nodeYield: NODE_YIELD,
  nodeKindKo: NODE_KIND_KO,
  nodeGatherSec: NODE_GATHER_SEC,
  nodeWalkSpeed: NODE_WALK_SPEED,
  zoneInfo: (() => { const d = loadZoneData(); return { equalArea: true, count: d.count, areaKm: d.targetAreaKm || 0, areaMinKm: d.areaMinKm, areaMaxKm: d.areaMaxKm, ratio: d.areaRatio, codePrefix: 'Z' }; })()
};

// ---------------------------------------------------------------------------
// 유틸: 비용 검사/차감, 능력치 계산
// ---------------------------------------------------------------------------
export function canAfford(res, cost) {
  for (const [k, v] of Object.entries(cost || {})) if ((res[k] || 0) + 1e-6 < v) return false;
  return true;
}
export function payCost(res, cost) {
  for (const [k, v] of Object.entries(cost || {})) res[k] = Math.max(0, (res[k] || 0) - v);
}
export function addRes(res, delta) {
  for (const k of RESOURCE_KEYS) res[k] = Math.max(0, (res[k] || 0) + (delta[k] || 0));
}

// 졸라맨 능력치 (장비 + 역할 + 연구 반영)
export function stickmanStats(unit, research = {}) {
  const eq = unit.equip || {};
  let attack = 6, defense = 4, range = 1, speed = 1;
  for (const slot of ['weapon', 'armor', 'helmet', 'acc']) {
    const item = eq[slot] && EQUIPMENT_MAP[eq[slot]];
    if (!item) continue;
    attack += item.attack || 0; defense += item.defense || 0;
    range = Math.max(range, item.range || 0);
    speed = Math.min(speed, item.speed || 1);
  }
  if (unit.role === 'combat') { attack += 8; defense += 6; }
  if (unit.role === 'scout') { range += 3; }
  attack *= 1 + 0.2 * (research.firearms || 0) + 0.25 * (research.adv_weapons || 0);
  defense *= (1 + 0.15 * (research.armor_tech || 0)) * (unit.role === 'combat' ? 1.1 : 1);
  return { attack: Math.round(attack * 10) / 10, defense: Math.round(defense * 10) / 10, range, speed };
}
export function unitStats(unit, research = {}) {
  if (unit.kind === 'stickman') return { ...stickmanStats(unit, research), ko: '졸라맨', cat: 'personal' };
  const item = EQUIPMENT_MAP[unit.kind];
  if (!item) return { attack: 0, defense: 0, range: 0, speed: 1, ko: unit.kind, cat: 'ground' };
  const atkMul = 1 + 0.25 * (research.adv_weapons || 0);
  const defMul = 1 + 0.15 * (research.armor_tech || 0);
  return { attack: Math.round(item.attack * atkMul), defense: Math.round(item.defense * defMul), range: item.range, speed: item.speed, ko: item.ko, cat: item.cat };
}
export function unitPower(unit, research = {}) {
  const s = unitStats(unit, research);
  return s.attack + s.defense * 0.45 + s.range * 0.6;
}
