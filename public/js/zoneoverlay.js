// EARTH DOMINION v2.3.0 — 2차·3차 다구역(Multi-Zone) 실시간 오버레이
// 현재 창 안에 들어오는 모든 동일 넓이 구역(Z001~Z200)의 경계선·영향력 외곽선·구역 라벨을 만든다.
//  - 미점령 구역: 은은한 폴리곤 경계선
//  - 점령 구역: 영향력 외곽선(같은 소유자 인접 구역 내부 변은 합쳐서 제거, 바다/타인/빈 구역 변만 선명하게)
//  - 점령 구역의 반투명 색 채움은 지형 정점 색(applyOwnerTint)으로 지형을 따라 입혀진다.
import * as THREE from 'three';
import { makeLabelSprite } from './worldkit.js';
import { clipRingToRect, ringAbsArea, ringCentroid, zoneCodeAt } from './zonegeom.js';

export function buildZoneOverlay({ field, halfSize, mode, zones, owners }) {
  const group = new THREE.Group();
  group.name = 'zone-overlay';
  const region = mode === 'region';
  const half = halfSize + 0.4;
  const lift = region ? 0.22 : 0.055;
  const subStep = region ? 1.8 : 0.45;
  const eps = region ? 0.5 : 0.12;          // 변 양옆 소유자 판정 오프셋(로컬 유닛)
  const labelH = region ? 0.027 : 0.026;
  const ownerOfGeo = (lat, lng) => {
    const c = zoneCodeAt(zones, lat, lng);
    return c ? (owners.get(c) || null) : null;
  };
  const unowned = [];
  const ownedByColor = new Map();
  const labels = [];
  const zonesInWindow = new Set();
  const borderZones = new Set();
  let ownedCount = 0, unownedCount = 0;

  const yAt = (x, z) => Math.max(field.heightAt(x, z), field.waterYAt(x, z)) + lift;
  const pushSeg = (arr, x0, z0, x1, z1) => { arr.push(x0, yAt(x0, z0), z0, x1, yAt(x1, z1), z1); };

  for (const z of zones) {
    const clips = [];
    for (const ring of z.rings || []) {
      const local = new Array(ring.length);
      for (let i = 0; i < ring.length; i += 2) {
        const [x, zz] = field.fromLatLng(ring[i + 1], ring[i]);
        local[i] = x; local[i + 1] = zz;
      }
      const c = clipRingToRect(local, -half, half, -half, half);
      if (c.length >= 6 && ringAbsArea(c) > (region ? 0.6 : 0.008)) clips.push(c);
    }
    if (!clips.length) continue;
    zonesInWindow.add(z.code);
    const own = owners.get(z.code) || null;
    if (own) ownedCount++; else unownedCount++;

    if (own) {
      const arr = ownedByColor.get(own.hex) || [];
      ownedByColor.set(own.hex, arr);
      let drew = 0;
      for (const c of clips) {
        const n = c.length / 2;
        for (let i = 0; i < n; i++) {
          const ax = c[i * 2], az = c[i * 2 + 1], bx = c[((i + 1) % n) * 2], bz = c[((i + 1) % n) * 2 + 1];
          const len = Math.hypot(bx - ax, bz - az);
          if (len < 1e-4) continue;
          const sub = Math.max(1, Math.ceil(len / subStep));
          const nx = -(bz - az) / len, nz = (bx - ax) / len;
          for (let k = 0; k < sub; k++) {
            const mx = ax + (bx - ax) * (k + 0.5) / sub, mz = az + (bz - az) * (k + 0.5) / sub;
            const [latL, lngL] = field.toLatLng(mx + nx * eps, mz + nz * eps);
            const [latR, lngR] = field.toLatLng(mx - nx * eps, mz - nz * eps);
            const oL = ownerOfGeo(latL, lngL), oR = ownerOfGeo(latR, lngR);
            if (oL && oR && oL.pid === own.pid && oR.pid === own.pid) continue; // 같은 소유 내부 변 → 합침
            pushSeg(arr, ax + (bx - ax) * k / sub, az + (bz - az) * k / sub, ax + (bx - ax) * (k + 1) / sub, az + (bz - az) * (k + 1) / sub);
            drew++;
          }
        }
      }
      if (drew) borderZones.add(z.code);
    } else {
      for (const c of clips) {
        const n = c.length / 2;
        for (let i = 0; i < n; i++) {
          const ax = c[i * 2], az = c[i * 2 + 1], bx = c[((i + 1) % n) * 2], bz = c[((i + 1) % n) * 2 + 1];
          const len = Math.hypot(bx - ax, bz - az);
          if (len < 1e-4) continue;
          const sub = Math.max(1, Math.ceil(len / subStep));
          const nx = -(bz - az) / len, nz = (bx - ax) / len;
          for (let k = 0; k < sub; k++) {
            const mx = ax + (bx - ax) * (k + 0.5) / sub, mz = az + (bz - az) * (k + 0.5) / sub;
            // 다른 편에 점령 구역이 있으면 그 구역의 영향력 외곽선이 그리므로 은은한 선은 생략
            const [latL, lngL] = field.toLatLng(mx + nx * eps, mz + nz * eps);
            const [latR, lngR] = field.toLatLng(mx - nx * eps, mz - nz * eps);
            if (ownerOfGeo(latL, lngL) || ownerOfGeo(latR, lngR)) continue;
            pushSeg(unowned, ax + (bx - ax) * k / sub, az + (bz - az) * k / sub, ax + (bx - ax) * (k + 1) / sub, az + (bz - az) * (k + 1) / sub);
          }
        }
      }
    }

    // 구역 라벨 — 구역 중심이 창 안이면 중심에, 중심이 창 밖이면 잘린 조각의 중심에 (과밀 정리는 update에서 화면 거리 기준으로)
    const [cx, cz] = field.fromLatLng(z.lat, z.lng);
    let lx = cx, lz = cz;
    if (Math.abs(cx) > halfSize * 0.78 || Math.abs(cz) > halfSize * 0.78) {
      let best = null, ba = 0;
      for (const c of clips) { const a = ringAbsArea(c); if (a > ba) { ba = a; best = c; } }
      if (best) { const [px, pz] = ringCentroid(best); lx = px; lz = pz; }
    }
    if (Math.abs(lx) < halfSize * 0.94 && Math.abs(lz) < halfSize * 0.94) {
      const text = `구역 ${z.zoneNo != null ? z.zoneNo : String(z.code || '').replace(/^Z0*/, '')}`;
      const sp = makeLabelSprite(text, {
        color: '#f0f5fc', dot: own ? own.hex : null, fontSize: 40,
        bg: 'rgba(8,12,22,0.66)', border: own ? own.hex : 'rgba(255,255,255,0.26)'
      }, labelH);
      sp.position.set(lx, yAt(lx, lz) + (region ? 2.4 : 0.85), lz);
      sp.renderOrder = 5;
      group.add(sp);
      labels.push({ code: z.code, zoneNo: z.zoneNo, text, x: lx, z: lz, sprite: sp, owned: !!own });
    }
  }

  const mkLines = (positions, color, opacity) => {
    if (!positions.length) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
    const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false });
    const seg = new THREE.LineSegments(geo, mat);
    seg.renderOrder = 2; seg.frustumCulled = false;
    group.add(seg);
    return seg;
  };
  mkLines(unowned, '#dbe7f6', region ? 0.40 : 0.46);
  for (const [hex, arr] of ownedByColor) mkLines(arr, hex, 0.98);

  group.userData = { zonesInWindow: [...zonesInWindow], borderZones: [...borderZones], labels, ownedCount, unownedCount, lineLayers: group.children.length - labels.length };
  return group;
}

export function disposeZoneOverlay(group) {
  if (!group) return;
  group.traverse((o) => {
    if (o.geometry && !o.isSprite) o.geometry.dispose(); // Sprite 지오메트리는 three 내부 공유 버퍼
    if (o.material) o.material.dispose(); // 라벨 텍스처는 전역 캐시(_labelCache)이므로 지도(map)는 건드리지 않는다
  });
  if (group.parent) group.parent.remove(group);
  group.clear();
}

// 화면 좌표 기준 라벨 정리(과밀 제거) — 카메라가 바라보는 초점에 가까운 라벨부터 유지
const _v = new THREE.Vector3();
export function declutterZoneLabels(group, camera, rect, focusX, focusZ) {
  if (!group) return 0;
  const labels = group.userData.labels || [];
  if (!labels.length) return 0;
  const sorted = labels.slice().sort((a, b) => Math.hypot(a.x - focusX, a.z - focusZ) - Math.hypot(b.x - focusX, b.z - focusZ));
  const keep = [];
  for (const l of sorted) {
    _v.copy(l.sprite.position).project(camera);
    const sx = (0.5 + _v.x * 0.5) * rect.width, sy = (0.5 - _v.y * 0.5) * rect.height;
    let vis = _v.z < 1 && sx > 24 && sx < rect.width - 24 && sy > 24 && sy < rect.height - 24;
    if (vis) for (const k of keep) if (Math.hypot(k.sx - sx, k.sy - sy) < 132) { vis = false; break; }
    l.sprite.visible = vis;
    if (vis) keep.push({ sx, sy });
  }
  return keep.length;
}
