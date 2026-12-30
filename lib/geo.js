// 지구본 역지오코딩: 위도·경도 -> 대륙·지역·국가(한국어)·바다 이름
// 데이터: Natural Earth 1:110m Admin 0 Countries (public domain), public/data/world_regions.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.resolve(__dirname, '../public/data/world_regions.json');

export const CONTINENT_KO = {
  'Asia': '아시아',
  'Europe': '유럽',
  'Africa': '아프리카',
  'North America': '북아메리카',
  'South America': '남아메리카',
  'Oceania': '오세아니아',
  'Antarctica': '남극',
  'Seven seas (open ocean)': '대양'
};

export const SUBREGION_KO = {
  'Eastern Asia': '동아시아',
  'South-Eastern Asia': '동남아시아',
  'Southern Asia': '남아시아',
  'Central Asia': '중앙아시아',
  'Western Asia': '서아시아',
  'Northern Europe': '북유럽',
  'Western Europe': '서유럽',
  'Southern Europe': '남유럽',
  'Eastern Europe': '동유럽',
  'Northern Africa': '북아프리카',
  'Western Africa': '서아프리카',
  'Middle Africa': '중앙아프리카',
  'Eastern Africa': '동아프리카',
  'Southern Africa': '남아프리카',
  'Northern America': '북아메리카 대륙',
  'Central America': '중앙아메리카',
  'Caribbean': '카리브해',
  'South America': '남아메리카 대륙',
  'Australia and New Zealand': '오스트레일리아·뉴질랜드',
  'Melanesia': '멜라네시아',
  'Micronesia': '미크로네시아',
  'Polynesia': '폴리네시아',
  'Antarctica': '남극 대륙'
};

let countries = null;

export function loadGeo() {
  if (countries) return countries;
  const raw = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  countries = raw.countries.map((c) => ({ ...c, nameKo: c.n, nameEn: c.e }));
  return countries;
}

function pointInRing(lng, lat, ring) {
  let inside = false;
  const n = ring.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const xi = ring[i], yi = ring[i + 1];
    const xj = ring[j], yj = ring[j + 1];
    const intersect = ((yi > lat) !== (yj > lat)) && (lng < (xj - xi) * (lat - yi) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

export function oceanName(lat, lng) {
  if (lat < -60) return '남극해';
  if (lat > 66) return '북극해';
  const L = ((lng + 180) % 360 + 360) % 360 - 180;
  if (L >= -70 && L <= 20) return '대서양';
  if (L > 20 && L <= 120) return '인도양';
  return '태평양';
}

export function reverseGeocode(latIn, lngIn) {
  const lat = Number(latIn);
  const lng = Number(lngIn);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90) return null;
  const L = ((lng + 180) % 360 + 360) % 360 - 180;
  const list = loadGeo();
  for (const c of list) {
    const [minLng, minLat, maxLng, maxLat] = c.b;
    if (lat < minLat || lat > maxLat || L < minLng || L > maxLng) continue;
    for (const ring of c.r) {
      if (pointInRing(L, lat, ring)) {
        const continentKo = CONTINENT_KO[c.c] || c.c;
        const subregionKo = SUBREGION_KO[c.s] || c.s;
        return {
          lat: round4(lat), lng: round4(L), kind: 'land',
          country: { nameKo: c.nameKo, nameEn: c.nameEn, iso: c.iso },
          continent: { en: c.c, ko: continentKo },
          subregion: { en: c.s, ko: subregionKo },
          ocean: null,
          label: `${c.nameKo} · ${subregionKo}`,
          region: `${continentKo} / ${subregionKo} / ${c.nameKo}`
        };
      }
    }
  }
  const oc = oceanName(lat, L);
  const continentKo = lat < -60 ? '남극' : (lat > 66 ? '북극' : '대양');
  return {
    lat: round4(lat), lng: round4(L), kind: 'ocean',
    country: null,
    continent: { en: continentKo === '대양' ? 'Oceania' : continentKo, ko: continentKo },
    subregion: null,
    ocean: oc,
    label: `${oc} · 바다`,
    region: `${oc} (바다)`
  };
}

function round4(v) { return Math.round(v * 10000) / 10000; }

// 전쟁 게임 기본 영토(대륙 7개)
export const WORLD_TERRITORIES = [
  { code: 'asia', name: '아시아', continent: '아시아', lat: 34.0, lng: 100.0, terrain: '대륙', income: 7, defense: 5 },
  { code: 'europe', name: '유럽', continent: '유럽', lat: 50.0, lng: 15.0, terrain: '대륙', income: 6, defense: 4 },
  { code: 'africa', name: '아프리카', continent: '아프리카', lat: 5.0, lng: 22.0, terrain: '사막·초원', income: 5, defense: 3 },
  { code: 'north-america', name: '북아메리카', continent: '북아메리카', lat: 45.0, lng: -100.0, terrain: '대륙', income: 6, defense: 4 },
  { code: 'south-america', name: '남아메리카', continent: '남아메리카', lat: -15.0, lng: -60.0, terrain: '밀림·산맥', income: 4, defense: 3 },
  { code: 'oceania', name: '오세아니아', continent: '오세아니아', lat: -25.0, lng: 135.0, terrain: '사막·섬', income: 3, defense: 2 },
  { code: 'antarctica', name: '남극', continent: '남극', lat: -80.0, lng: 30.0, terrain: '얼음', income: 1, defense: 1 }
];
