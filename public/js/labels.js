// EARTH DOMINION v2.1.0 — 공용 라벨 상수 (자원 이름·색상, 유닛 분류)
export const RES_KO = {
  iron: '철광석', copper: '구리', coal: '석탄', gold: '금', stone: '석재',
  wood: '목재', food: '식량', oil: '석유', rare: '희귀 광물'
};
export const RES_COLOR = {
  iron: '#c0744a', copper: '#e28a3c', coal: '#565d68', gold: '#f2c531', stone: '#c9c3b6',
  wood: '#6fbf52', food: '#e8c55a', oil: '#8a93a0', rare: '#b06cf5'
};
export const AIR_KINDS = new Set(['fighter', 'transport_plane', 'helicopter', 'scout_drone']);
export const NAVAL_KINDS = new Set(['transport_ship', 'destroyer', 'carrier', 'submarine', 'scout_ship']);
export const ACTIVITY_KO = {
  idle: '대기', to_node: '이동 중', gather: '채집 중', return: '운반 중', build: '건설 중', walking: '이동 중'
};
