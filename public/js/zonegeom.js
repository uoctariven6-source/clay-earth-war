// EARTH DOMINION v2.3.0 — 2차·3차 다구역 오버레이 / 연속 리센터링 공용 순수 지오메트리
// (three.js 에 의존하지 않아 Node 단위 테스트에서 그대로 검증할 수 있다)
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function wrapLng(lng) {
  return ((lng + 180) % 360 + 360) % 360 - 180;
}

export function pointInRing(lng, lat, ring) {
  let inside = false;
  const n = ring.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const xi = ring[i], yi = ring[i + 1], xj = ring[j], yj = ring[j + 1];
    if (((yi > lat) !== (yj > lat)) && (lng < (xj - xi) * (lat - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

// 한 구역의 여러 링(해안/호수 등 even-odd) 안에 있는지
export function ringsContain(rings, lng, lat) {
  let inside = false;
  for (const r of rings) if (pointInRing(lng, lat, r)) inside = !inside;
  return inside;
}

// zones: [{ code, rings, bbox:[minLng,minLat,maxLng,maxLat] }] — 좌표가 속한 동일 넓이 구역 코드 (바다/빈 곳은 null)
export function zoneCodeAt(zones, lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !zones) return null;
  const L = wrapLng(lng);
  for (const z of zones) {
    const b = z.bbox;
    if (!b) continue;
    const lngOk = b[0] <= b[2] ? (L >= b[0] && L <= b[2]) : (L >= b[0] || L <= b[2]);
    if (lat < b[1] || lat > b[3] || !lngOk) continue;
    if (ringsContain(z.rings, L, lat)) return z.code;
  }
  return null;
}

// 사각형 창으로 폴리곤(플랫 [x,z,x,z...]) 자르기 — Sutherland–Hodgman
export function clipRingToRect(ring, xmin, xmax, zmin, zmax) {
  let pts = [];
  for (let i = 0; i + 1 < ring.length; i += 2) pts.push([ring[i], ring[i + 1]]);
  if (pts.length < 3) return [];
  for (const [inside, cut] of [
    [(p) => p[0] >= xmin, (a, b) => { const t = (xmin - a[0]) / (b[0] - a[0]); return [xmin, a[1] + (b[1] - a[1]) * t]; }],
    [(p) => p[0] <= xmax, (a, b) => { const t = (xmax - a[0]) / (b[0] - a[0]); return [xmax, a[1] + (b[1] - a[1]) * t]; }],
    [(p) => p[1] >= zmin, (a, b) => { const t = (zmin - a[1]) / (b[1] - a[1]); return [a[0] + (b[0] - a[0]) * t, zmin]; }],
    [(p) => p[1] <= zmax, (a, b) => { const t = (zmax - a[1]) / (b[1] - a[1]); return [a[0] + (b[0] - a[0]) * t, zmax]; }]
  ]) {
    if (!pts.length) break;
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const ia = inside(a), ib = inside(b);
      if (ia && ib) out.push(b);
      else if (ia && !ib) out.push(cut(a, b));
      else if (!ia && ib) { out.push(cut(a, b)); out.push(b); }
    }
    pts = out;
  }
  const flat = new Array(pts.length * 2);
  for (let i = 0; i < pts.length; i++) { flat[i * 2] = pts[i][0]; flat[i * 2 + 1] = pts[i][1]; }
  return flat;
}

export function ringSignedArea(flat) {
  let s = 0;
  const n = flat.length;
  for (let i = 0; i < n; i += 2) { const j = (i + 2) % n; s += flat[i] * flat[j + 1] - flat[j] * flat[i + 1]; }
  return s / 2;
}
export function ringAbsArea(flat) { return Math.abs(ringSignedArea(flat)); }

export function ringCentroid(flat) {
  let a = 0, cx = 0, cz = 0;
  const n = flat.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    const cross = flat[i] * flat[j + 1] - flat[j] * flat[i + 1];
    a += cross; cx += (flat[i] + flat[j]) * cross; cz += (flat[i + 1] + flat[j + 1]) * cross;
  }
  if (Math.abs(a) < 1e-9) {
    let sx = 0, sz = 0; const m = Math.max(1, n / 2);
    for (let i = 0; i < n; i += 2) { sx += flat[i]; sz += flat[i + 1]; }
    return [sx / m, sz / m];
  }
  return [cx / (3 * a), cz / (3 * a)];
}

// 위경도(도) 기준 대략 거리 — 리센터링 임계값 판정용
export function geoDistDeg(lat1, lng1, lat2, lng2) {
  let dl = lng2 - lng1;
  while (dl > 180) dl -= 360;
  while (dl < -180) dl += 360;
  const cos = Math.cos(((lat1 + lat2) / 2) * Math.PI / 180);
  return Math.hypot(lat2 - lat1, dl * cos);
}

export function midpointLatLng(lat1, lng1, lat2, lng2) {
  let dl = lng2 - lng1;
  while (dl > 180) dl -= 360;
  while (dl < -180) dl += 360;
  return { lat: (lat1 + lat2) / 2, lng: wrapLng(lng1 + dl / 2) };
}

// 극지방 안전 클램핑(±82°) + 경도 ±180° 랩어라운드
export function clampAnchor(lat, lng) {
  return { lat: clamp(lat, -82, 82), lng: wrapLng(lng) };
}

// 동적 리센터링 판정:
//  - 카메라 초점이 현재 앵커에서 thresholdDeg 넘게 벗어나면 → 새 앵커 = 초점 위치
//  - 조종 중인 인간이 앵커에서 thresholdDeg 넘게 벗어나면 → 새 앵커 = 초점과 인간의 중간
//  - 이미 가운데라면(이동량 < 0.35·임계값) 반복 리센터링하지 않는다
export function recenterTarget({ lat0, lng0, focusLat, focusLng, humans = [], thresholdDeg }) {
  const fd = geoDistDeg(lat0, lng0, focusLat, focusLng);
  let hMax = 0, hFar = null;
  for (const h of humans) {
    const d = geoDistDeg(lat0, lng0, h.lat, h.lng);
    if (d > hMax) { hMax = d; hFar = h; }
  }
  if (fd <= thresholdDeg && hMax <= thresholdDeg) return null;
  let target;
  if (fd > thresholdDeg && fd >= hMax) target = { lat: focusLat, lng: focusLng, by: 'focus' };
  else target = { ...midpointLatLng(focusLat, focusLng, hFar.lat, hFar.lng), by: fd > thresholdDeg ? 'both' : 'human' };
  const a = clampAnchor(target.lat, target.lng);
  if (geoDistDeg(lat0, lng0, a.lat, a.lng) < thresholdDeg * 0.35) return null;
  return { lat: a.lat, lng: a.lng, by: target.by, focusD: fd, humanD: hMax };
}
