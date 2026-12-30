// Natural Earth 110m 국가 GeoJSON -> 서버/클라이언트 공용 컴팩트 지역 데이터
// 사용: node tools/build_geo.mjs /workspace/clay-earth-war-src/ne_110m_countries.geojson
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const src = process.argv[2] || '/workspace/clay-earth-war-src/ne_110m_countries.geojson';
const dst = path.resolve(__dirname, '../public/data/world_regions.json');
const gj = JSON.parse(fs.readFileSync(src, 'utf8'));

const r2 = (v) => Math.round(v * 100) / 100;
const seen = new Map();
for (const f of gj.features) {
  const p = f.properties;
  if (!p.ADMIN) continue;
  const geom = f.geometry;
  if (!geom) continue;
  const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.type === 'MultiPolygon' ? geom.coordinates : [];
  if (!polys.length) continue;
  const rings = [];
  let minLng = 180, maxLng = -180, minLat = 90, maxLat = -90;
  for (const poly of polys) {
    for (const ring of poly) {
      // 안쪽 구멍(호수 등)은 생략, 외곽 링만 사용
      const pts = [];
      for (const [lng, lat] of ring) {
        pts.push(r2(lng), r2(lat));
        if (lng < minLng) minLng = lng; if (lng > maxLng) maxLng = lng;
        if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
      }
      rings.push(pts);
    }
  }
  const iso = (p.ISO_A2_EH && p.ISO_A2_EH !== '-99') ? p.ISO_A2_EH : (p.ISO_A2 && p.ISO_A2 !== '-99' ? p.ISO_A2 : '');
  const rec = {
    n: p.NAME_KO || p.NAME || p.ADMIN,
    e: p.ADMIN,
    iso,
    c: p.CONTINENT || '',
    s: p.SUBREGION || '',
    b: [r2(minLng), r2(minLat), r2(maxLng), r2(maxLat)],
    r: rings
  };
  // 같은 국가가 여러 피처로 쪼개진 경우(예: 키프로스 북부) 병합
  const key = p.ADMIN;
  if (seen.has(key)) {
    const prev = seen.get(key);
    prev.r.push(...rec.r);
    prev.b = [Math.min(prev.b[0], rec.b[0]), Math.min(prev.b[1], rec.b[1]), Math.max(prev.b[2], rec.b[2]), Math.max(prev.b[3], rec.b[3])];
  } else seen.set(key, rec);
}
const out = { source: 'Natural Earth 1:110m Admin 0 Countries (public domain)', countries: [...seen.values()] };
fs.mkdirSync(path.dirname(dst), { recursive: true });
fs.writeFileSync(dst, JSON.stringify(out));
console.log('countries:', out.countries.length, 'bytes:', fs.statSync(dst).size);
