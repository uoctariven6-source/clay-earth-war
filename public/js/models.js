// EARTH DOMINION — 클레이 미니어처 모델: 인간 장비 · 건물 19종 · 차량/선박/항공기 15종
// 모든 모델은 "인간 키 = 1.0" 단위 공간에서 만든다.
import * as THREE from 'three';

function clayMat(hex, clayNormal, strength = 0.42, extra = {}) {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(hex), roughness: 0.9, metalness: 0,
    normalMap: clayNormal || null, normalScale: new THREE.Vector2(strength, strength), ...extra
  });
}

function makeBuilder(clayNormal) {
  const g = new THREE.Group();
  const mats = new Map();
  const mat = (hex, extra) => {
    const key = hex + (extra ? JSON.stringify(extra) : '');
    if (!mats.has(key)) mats.set(key, clayMat(hex, clayNormal, 0.4, extra));
    return mats.get(key);
  };
  const add = (geo, hex, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, extra) => {
    const m = new THREE.Mesh(geo, mat(hex, extra));
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
    m.castShadow = true; m.receiveShadow = true;
    g.add(m);
    return m;
  };
  const box = (w, h, d, hex, x, y, z, rx = 0, ry = 0, rz = 0, extra) => add(new THREE.BoxGeometry(w, h, d), hex, x, y, z, rx, ry, rz, extra);
  const cyl = (rt, rb, h, hex, x, y, z, rx = 0, ry = 0, rz = 0, seg = 12, extra) => add(new THREE.CylinderGeometry(rt, rb, h, seg), hex, x, y, z, rx, ry, rz, extra);
  const cone = (r, h, hex, x, y, z, seg = 10, rx = 0, ry = 0, rz = 0) => add(new THREE.ConeGeometry(r, h, seg), hex, x, y, z, rx, ry, rz);
  const ball = (r, hex, x, y, z, sx = 1, sy = 1, sz = 1, detail = 2) => { const m = add(new THREE.IcosahedronGeometry(r, detail), hex, x, y, z); m.scale.set(sx, sy, sz); return m; };
  const sph = (r, hex, x, y, z, sx = 1, sy = 1, sz = 1) => { const m = add(new THREE.SphereGeometry(r, 14, 10), hex, x, y, z); m.scale.set(sx, sy, sz); return m; };
  return { g, add, box, cyl, cone, ball, sph, mat };
}

// ---------------------------------------------------------------------------
// 인간 장비 착용 (weapon / armor / helmet / acc)
// ---------------------------------------------------------------------------
const WEAPON_HEX = { body: '#3b4048', wood: '#8a5a34', metal: '#9aa4ad', accent: '#c85a2f', lens: '#7fe0ff' };

export function createGear(equip, clayNormal) {
  const g = new THREE.Group();
  const b = makeBuilder(clayNormal);
  const out = { group: g, leftHand: null };
  const eq = equip || {};
  const w = eq.weapon;
  const mkRifle = (len, opts = {}) => {
    // +Z 앞쪽을 향하는 소총 (손에 쥔 채 살짝 아래로 기울임)
    const r = new THREE.Group();
    const bb = makeBuilder(clayNormal);
    bb.box(0.05, 0.085, len * 0.62, WEAPON_HEX.body, 0, 0.01, len * 0.12);
    bb.box(0.042, 0.042, len * 0.42, WEAPON_HEX.metal, 0, 0.03, len * 0.52);
    bb.box(0.05, 0.12, len * 0.16, WEAPON_HEX.wood, 0, -0.01, -len * 0.30);
    bb.box(0.036, 0.13 + (opts.mag || 0), 0.06, WEAPON_HEX.body, 0, -0.09 - (opts.mag || 0) * 0.25, len * 0.06, opts.mag ? 0.12 : 0);
    if (opts.scope) { bb.cyl(0.026, 0.026, len * 0.26, '#20252b', 0, 0.085, len * 0.1, Math.PI / 2, 0, 0, 8); }
    if (opts.drum) { bb.cyl(0.085, 0.085, 0.07, '#2b3037', 0, -0.085, len * 0.12, Math.PI / 2, 0, 0, 12); }
    if (opts.bipod) { bb.cyl(0.012, 0.012, 0.2, '#20252b', 0.04, -0.06, len * 0.5, 0.5, 0, 0.35, 6); bb.cyl(0.012, 0.012, 0.2, '#20252b', -0.04, -0.06, len * 0.5, 0.5, 0, -0.35, 6); }
    r.add(bb.g);
    return r;
  };
  if (w === 'sword_shield') {
    const sw = new THREE.Group(); const sb = makeBuilder(clayNormal);
    sb.box(0.03, 0.46, 0.075, '#c9d2da', 0, 0.30, 0);
    sb.box(0.11, 0.035, 0.11, '#8a5a34', 0, 0.055, 0);
    sb.box(0.032, 0.09, 0.032, '#6b4424', 0, 0, 0);
    sw.add(sb.g); out.weapon = sw;
    const sh = makeBuilder(clayNormal);
    sh.cyl(0.17, 0.17, 0.035, '#c9a13a', 0, 0, 0, Math.PI / 2, 0, 0, 16);
    sh.cyl(0.05, 0.05, 0.05, '#8f6b22', 0, 0, 0.02, Math.PI / 2, 0, 0, 10);
    out.shield = sh.g;
  } else if (w === 'pistol') {
    const r = new THREE.Group(); const pb = makeBuilder(clayNormal);
    pb.box(0.045, 0.07, 0.19, WEAPON_HEX.body, 0, 0.02, 0.05);
    pb.box(0.04, 0.11, 0.05, WEAPON_HEX.wood, 0, -0.05, -0.03, 0.25);
    r.add(pb.g); out.weapon = r;
  } else if (w === 'assault_rifle') out.weapon = mkRifle(0.52, { mag: 0.05 });
  else if (w === 'battle_rifle') out.weapon = mkRifle(0.62, { scope: true, mag: 0.04 });
  else if (w === 'sniper') out.weapon = mkRifle(0.86, { scope: true, mag: 0.03 });
  else if (w === 'lmg') out.weapon = mkRifle(0.6, { drum: true, bipod: true });
  else if (w === 'hmg') out.weapon = mkRifle(0.72, { drum: true, bipod: true, mag: 0.08 });
  else if (w === 'grenade_launcher') {
    const r = new THREE.Group(); const gb = makeBuilder(clayNormal);
    gb.cyl(0.06, 0.06, 0.44, WEAPON_HEX.body, 0, 0.02, 0.12, Math.PI / 2, 0, 0, 12);
    gb.cyl(0.11, 0.11, 0.09, '#2b3037', 0, -0.06, 0.06, Math.PI / 2, 0, 0, 14);
    gb.box(0.045, 0.11, 0.05, WEAPON_HEX.wood, 0, -0.02, -0.14);
    r.add(gb.g); out.weapon = r;
  } else if (w === 'rocket_launcher') {
    const r = new THREE.Group(); const rb = makeBuilder(clayNormal);
    rb.cyl(0.075, 0.075, 0.78, '#5a6a4a', 0, 0.05, 0.08, Math.PI / 2, 0, 0, 12);
    rb.cyl(0.10, 0.09, 0.12, WEAPON_HEX.accent, 0, 0.05, 0.47, Math.PI / 2, 0, 0, 12);
    rb.cyl(0.085, 0.085, 0.1, WEAPON_HEX.accent, 0, 0.05, -0.31, Math.PI / 2, 0, 0, 12);
    rb.box(0.04, 0.1, 0.05, '#2b3037', 0, -0.05, 0.05);
    r.add(rb.g); out.weapon = r;
  }
  if (eq.armor === 'body_armor') {
    const v = b.sph(1, '#46543f', 0, 0.56, 0, 0.145, 0.19, 0.15);
    v.name = 'armor';
    b.box(0.20, 0.07, 0.22, '#3a4634', 0, 0.66, 0);
    b.box(0.16, 0.05, 0.20, '#3a4634', 0, 0.47, 0);
  }
  if (eq.helmet === 'combat_helmet') {
    const h = new THREE.Mesh(new THREE.SphereGeometry(0.185, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), b.mat('#4d5c44'));
    h.position.set(0, 0.875, 0); h.castShadow = true; b.g.add(h);
    b.cyl(0.195, 0.195, 0.03, '#3d4a36', 0, 0.878, 0.01, 0, 0, 0, 16);
  }
  if (eq.acc === 'radio') {
    b.box(0.1, 0.14, 0.07, '#3b4048', 0, 0.60, -0.15);
    b.cyl(0.01, 0.01, 0.3, '#20252b', 0.035, 0.8, -0.16, 0, 0, 0, 6);
    b.box(0.02, 0.02, 0.02, '#ff5a3c', -0.025, 0.65, -0.185);
  }
  if (eq.acc === 'nvg') {
    b.box(0.17, 0.06, 0.07, '#23282e', 0, 0.885, 0.145);
    b.cyl(0.028, 0.028, 0.05, '#1a1e22', -0.045, 0.878, 0.18, Math.PI / 2, 0, 0, 8);
    b.cyl(0.028, 0.028, 0.05, '#1a1e22', 0.045, 0.878, 0.18, Math.PI / 2, 0, 0, 8);
    b.cyl(0.019, 0.019, 0.02, '#7fe0ff', -0.045, 0.878, 0.202, Math.PI / 2, 0, 0, 8);
    b.cyl(0.019, 0.019, 0.05, '#7fe0ff', 0.045, 0.878, 0.202, Math.PI / 2, 0, 0, 8);
  }
  out.group = b.g;
  return out;
}

// 인간 메시에 장비 장착 (오른손에 무기, 왼팔에 방패, 몸/머리에 방어구)
export function attachGear(stickman, equip, clayNormal) {
  if (stickman.gear) {
    stickman.gear.group.parent && stickman.gear.group.parent.remove(stickman.gear.group);
    if (stickman.gear.leftHand && stickman.gear.leftHand.parent) stickman.gear.leftHand.parent.remove(stickman.gear.leftHand);
    stickman.gear = null;
  }
  const eq = equip || {};
  if (!eq.weapon && !eq.armor && !eq.helmet && !eq.acc) return;
  const gear = createGear(eq, clayNormal);
  const w = eq.weapon;
  const bodyGear = new THREE.Group();
  // 몸통 부착물(방어구/헬멧/보조)은 몸통 전체(scene geometry는 createGear에서 이미 body 기준 좌표) → body에 붙임
  stickman.body.add(gear.group);
  if (gear.weapon) {
    const hand = new THREE.Group();
    hand.position.set(0, -0.30, 0.03);
    hand.rotation.x = w === 'sword_shield' ? 0.15 : (w === 'pistol' ? 0.05 : 1.15);
    if (w === 'pistol' || w === 'grenade_launcher' || w === 'rocket_launcher') hand.rotation.x = w === 'pistol' ? 0.0 : 0.6;
    hand.add(gear.weapon);
    stickman.armR.add(hand);
    gear.weaponHolder = hand;
  }
  if (gear.shield) {
    gear.shield.position.set(-0.1, -0.22, 0.10);
    gear.shield.rotation.y = Math.PI / 2;
    stickman.armL.add(gear.shield);
    gear.leftHand = gear.shield;
  }
  stickman.gear = gear;
}

// ---------------------------------------------------------------------------
// 클레이 건물 19종 (바닥 y=0, 크기 ~2.2×2.2, 높이 1.4~2.6)
// ---------------------------------------------------------------------------
export function createBuildingMesh(type, clayNormal) {
  const b = makeBuilder(clayNormal);
  switch (type) {
    case 'shelter':
      b.box(1.25, 0.72, 1.05, '#eadcc4', 0, 0.36, 0);
      b.cone(1.02, 0.62, '#c25b3d', 0, 1.03, 0, 4); b.g.children.at(-1).rotation.y = Math.PI / 4;
      b.box(0.2, 0.34, 0.08, '#7a4a2b', 0.32, 0.17, 0.55);
      b.box(0.16, 0.16, 0.06, '#9fd8ff', -0.32, 0.44, 0.545);
      break;
    case 'mine':
      b.ball(0.72, '#8d8f93', 0, 0.28, -0.15, 1.25, 0.72, 1.0);
      b.box(0.16, 0.78, 0.16, '#7a4a2b', -0.3, 0.39, 0.5); b.box(0.16, 0.78, 0.16, '#7a4a2b', 0.3, 0.39, 0.5);
      b.box(0.86, 0.14, 0.2, '#8a5a34', 0, 0.83, 0.5);
      b.box(0.34, 0.56, 0.12, '#2e3238', 0, 0.3, 0.52);
      b.box(0.5, 0.24, 0.38, '#5b6068', 0.85, 0.14, 0.5);
      b.ball(0.1, '#b5723a', 0.8, 0.3, 0.5); b.ball(0.09, '#c88a4a', 0.95, 0.3, 0.55); b.ball(0.08, '#7d8085', 1.0, 0.28, 0.42);
      break;
    case 'lumber':
      b.box(1.05, 0.62, 0.9, '#c99a6b', -0.2, 0.31, -0.1);
      b.cone(0.86, 0.5, '#7a4a2b', -0.2, 0.87, -0.1, 4); b.g.children.at(-1).rotation.y = Math.PI / 4;
      for (let i = 0; i < 3; i++) b.cyl(0.13, 0.13, 1.0, '#8a5a34', 0.62, 0.13 + (i === 2 ? 0.24 : 0), 0.05 + (i % 2) * 0.3, 0, 0, Math.PI / 2, 10);
      b.cyl(0.3, 0.3, 0.05, '#c9d2da', 0.25, 0.5, 0.42, Math.PI / 2, 0, 0, 16);
      break;
    case 'warehouse':
      b.box(1.65, 0.9, 1.25, '#d9d0c0', 0, 0.45, 0);
      b.box(1.8, 0.16, 1.4, '#6b7c8f', 0, 0.96, 0, 0, 0, 0);
      b.box(0.62, 0.62, 0.08, '#7a4a2b', 0, 0.32, 0.64);
      b.box(0.5, 0.1, 0.04, '#e3b01a', 0, 0.7, 0.63);
      break;
    case 'workshop':
      b.box(1.15, 0.76, 1.0, '#d9c9a8', 0, 0.38, 0);
      b.box(1.28, 0.14, 1.12, '#8a6a4a', 0, 0.82, 0);
      b.cyl(0.14, 0.17, 0.62, '#9a5b3f', 0.36, 1.12, -0.2, 0, 0, 0, 10);
      b.box(0.34, 0.16, 0.2, '#3b4048', -0.3, 0.18, 0.56);
      b.box(0.2, 0.1, 0.14, '#5b6068', -0.3, 0.3, 0.56);
      break;
    case 'farm':
      b.box(1.7, 0.12, 1.4, '#8a5a34', 0, 0.06, 0);
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) b.sph(0.13, '#6fae3f', -0.5 + c * 0.5, 0.2, -0.42 + r * 0.42, 1, 0.9, 1);
      b.cyl(0.3, 0.34, 0.9, '#e3d9c2', 0.95, 0.55, -0.4, 0, 0, 0, 14);
      b.cone(0.36, 0.34, '#b0492f', 0.95, 1.17, -0.4, 12);
      break;
    case 'smelter':
      b.box(1.2, 0.85, 1.05, '#8c8378', 0, 0.43, 0);
      b.box(1.32, 0.14, 1.16, '#6b635a', 0, 0.9, 0);
      b.cyl(0.16, 0.22, 1.0, '#7a7066', 0.34, 1.36, -0.25, 0, 0, 0, 10);
      b.box(0.4, 0.36, 0.06, '#ff9b3d', -0.1, 0.3, 0.53, 0, 0, 0, { emissive: '#ff7a1a', emissiveIntensity: 1.4 });
      b.box(0.5, 0.2, 0.35, '#5b6068', -0.78, 0.1, 0.3);
      break;
    case 'weaponworks':
      b.box(1.2, 0.78, 1.0, '#9aa3ad', 0, 0.39, 0);
      b.box(1.32, 0.14, 1.12, '#5d6b7a', 0, 0.84, 0);
      b.box(0.16, 0.3, 0.5, '#3b4048', 0.25, 1.06, -0.15);
      b.cyl(0.03, 0.03, 0.6, '#c9d2da', -0.25, 1.02, 0.2, 0, 0, 0.5, 6);
      b.cyl(0.03, 0.03, 0.6, '#c9d2da', 0.0, 1.02, 0.2, 0, 0, -0.5, 6);
      b.box(0.34, 0.18, 0.24, '#2b3037', -0.28, 0.14, 0.58);
      break;
    case 'gearworks':
      b.cyl(0.68, 0.7, 0.8, '#b6c0c9', 0, 0.4, 0, 0, 0, 0, 6);
      b.cone(0.76, 0.6, '#6a7785', 0, 1.1, 0, 6);
      b.cyl(0.26, 0.26, 0.1, '#8f9aa6', 0.78, 0.5, 0.3, 0, 0, Math.PI / 2, 12);
      b.cyl(0.14, 0.14, 0.14, '#4e5964', 0.82, 0.5, 0.3, 0, 0, Math.PI / 2, 8);
      b.box(0.3, 0.4, 0.08, '#5b6068', 0, 0.22, 0.68);
      break;
    case 'lab':
      b.box(1.2, 0.74, 1.05, '#e6edf3', 0, 0.37, 0);
      b.sph(0.44, '#6fb1e6', 0, 0.74, 0, 1, 0.75, 1);
      b.cyl(0.04, 0.04, 0.7, '#9aa4ad', 0.42, 1.1, -0.2, 0, 0, 0, 6);
      b.ball(0.07, '#ffd24a', 0.42, 1.47, -0.2);
      b.box(0.3, 0.26, 0.06, '#9fd8ff', -0.3, 0.42, 0.53);
      break;
    case 'barracks':
      b.box(1.8, 0.68, 0.92, '#8f9c7a', 0, 0.34, 0);
      b.box(1.92, 0.14, 1.04, '#5c6b4e', 0, 0.75, 0);
      b.box(0.26, 0.42, 0.08, '#4a5340', 0.45, 0.21, 0.48);
      b.box(0.26, 0.42, 0.08, '#4a5340', -0.1, 0.21, 0.48);
      b.cyl(0.025, 0.025, 1.1, '#c9d2da', -0.82, 1.1, 0.3, 0, 0, 0, 6);
      b.box(0.34, 0.22, 0.02, '#dc1f1a', -0.65, 1.5, 0.3);
      break;
    case 'repairshop':
      b.box(1.5, 0.82, 1.1, '#9d8f7c', 0, 0.41, 0);
      b.box(1.6, 0.14, 1.2, '#6a6155', 0, 0.88, 0);
      b.box(0.62, 0.56, 0.08, '#5b6068', 0.25, 0.29, 0.56);
      b.cyl(0.2, 0.2, 0.1, '#2e3238', -0.42, 0.2, 0.56, Math.PI / 2, 0, 0, 12);
      b.box(0.3, 0.1, 0.3, '#e2701c', -0.42, 0.9, -0.2);
      break;
    case 'factory':
      b.box(1.95, 0.85, 1.35, '#a7a29a', 0, 0.43, 0);
      b.box(0.7, 0.3, 1.35, '#8f958c', -0.6, 0.98, 0); b.box(0.7, 0.3, 1.35, '#8f958c', 0.1, 0.98, 0);
      b.cyl(0.15, 0.19, 1.15, '#7f8a94', 0.72, 1.32, -0.42, 0, 0, 0, 10);
      b.cyl(0.15, 0.19, 0.95, '#7f8a94', 0.72, 1.22, 0.12, 0, 0, 0, 10);
      b.sph(0.2, '#eef2f5', 0.72, 2.02, -0.42, 1.2, 0.8, 1.2); b.sph(0.16, '#eef2f5', 0.86, 2.2, -0.38, 1.1, 0.8, 1.1);
      b.box(0.55, 0.45, 0.06, '#5b6068', -0.4, 0.25, 0.68);
      break;
    case 'milbase':
      b.sph(0.85, '#6f7a63', 0, 0.1, -0.1, 1.15, 0.72, 1.05);
      b.box(0.5, 0.1, 0.1, '#3e4637', 0, 0.5, 0.55);
      for (const [lx, lz] of [[-0.75, 0.45], [0.75, 0.45], [-0.75, -0.55], [0.75, -0.55]]) b.box(0.09, 1.0, 0.09, '#8a5a34', lx, 0.5, lz);
      b.box(0.72, 0.34, 0.72, '#7a6a4d', 0, 1.1, -0.05);
      b.cone(0.56, 0.3, '#5c6b4e', 0, 1.42, -0.05, 4); b.g.children.at(-1).rotation.y = Math.PI / 4;
      for (let i = 0; i < 4; i++) b.sph(0.14, '#c9b48a', -0.9 + 0.6 * i, 0.1, 0.72, 1.4, 0.8, 0.8);
      break;
    case 'airport':
      b.box(2.5, 0.07, 1.15, '#5c636b', 0, 0.035, 0.35);
      for (let i = 0; i < 5; i++) b.box(0.22, 0.015, 0.07, '#eef2f5', -1.0 + i * 0.5, 0.075, 0.35);
      const hang = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.0, 14, 1, false, 0, Math.PI), b.mat('#c9d2db'));
      hang.rotation.set(0, 0, Math.PI / 2); hang.rotation.y = Math.PI / 2; hang.position.set(-0.55, 0.02, -0.62); hang.castShadow = true; b.g.add(hang);
      b.cyl(0.16, 0.2, 0.9, '#e6edf3', 0.86, 0.45, -0.72, 0, 0, 0, 10);
      b.box(0.42, 0.26, 0.42, '#9fd8ff', 0.86, 1.0, -0.72);
      b.box(0.46, 0.08, 0.46, '#6a7785', 0.86, 1.16, -0.72);
      break;
    case 'harbor':
      b.box(2.0, 0.12, 1.1, '#b9a98a', 0, 0.06, 0);
      for (let i = 0; i < 4; i++) b.cyl(0.07, 0.07, 0.36, '#6b4a2b', -0.9 + i * 0.6, 0.14, 0.62, 0, 0, 0, 8);
      b.cyl(0.09, 0.11, 1.5, '#e2701c', 0.55, 0.85, -0.2, 0, 0, 0, 10);
      b.box(0.08, 0.08, 1.15, '#e2701c', 0.55, 1.55, 0.2, 0, 0, 0, 0);
      b.box(0.06, 0.06, 0.06, '#3b4048', 0.55, 1.3, 0.75); b.box(0.04, 0.3, 0.04, '#3b4048', 0.55, 1.45, 0.75);
      b.box(0.38, 0.22, 0.72, '#4a90c9', -0.5, 0.2, -0.25);
      const hull = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.3, 10), b.mat('#3b6fa8'));
      hull.rotation.x = Math.PI / 2; hull.position.set(-0.5, 0.2, 0.26); hull.castShadow = true; b.g.add(hull);
      break;
    case 'radar':
      b.box(0.9, 0.34, 0.9, '#8b96a1', 0, 0.17, 0);
      b.cyl(0.14, 0.2, 1.05, '#b6c0c9', 0, 0.85, 0, 0, 0, 0, 10);
      b.cyl(0.52, 0.16, 0.3, '#d9e2ea', 0, 1.55, 0.12, 1.05, 0, 0, 16);
      b.box(0.14, 0.14, 0.6, '#5d6b7a', 0, 1.5, 0.28, 0.5, 0, 0);
      break;
    case 'powerplant':
      b.cyl(0.42, 0.62, 1.35, '#cfd6dc', -0.45, 0.68, -0.15, 0, 0, 0, 16);
      b.cyl(0.5, 0.5, 0.1, '#9aa4ad', -0.45, 1.4, -0.15, 0, 0, 0, 16);
      b.cyl(0.34, 0.48, 1.0, '#cfd6dc', 0.55, 0.5, -0.35, 0, 0, 0, 16);
      b.box(0.85, 0.55, 0.8, '#8f9aa6', 0.3, 0.28, 0.5);
      b.box(0.3, 0.2, 0.06, '#ffd24a', 0.3, 0.36, 0.91, 0, 0, 0, { emissive: '#ffb31a', emissiveIntensity: 1.2 });
      b.cyl(0.05, 0.05, 0.4, '#e3b01a', 0.72, 1.0, 0.5, 0, 0, 0, 8);
      break;
    case 'missile_base':
      // v2.6.0 — 미사일 기지: 콘크리트 발사대 + 수직 클레이 로켓 + 붉은 경고등
      b.box(2.25, 0.14, 1.7, '#9aa1a8', 0, 0.07, 0);
      b.box(2.0, 0.05, 1.45, '#b9bfc5', 0, 0.16, 0);
      for (let i = 0; i < 4; i++) b.box(0.28, 0.012, 0.12, '#e3b01a', -0.72 + i * 0.48, 0.19, 0.66);
      // 발사대 원형 패드
      b.cyl(0.42, 0.46, 0.1, '#6f767d', -0.28, 0.22, -0.12, 0, 0, 0, 20);
      b.cyl(0.26, 0.3, 0.08, '#3b4048', -0.28, 0.3, -0.12, 0, 0, 0, 16);
      // 수직 클레이 로켓 (하양 몸통 + 빨간 노즈콘 + 핀)
      b.cyl(0.16, 0.18, 0.95, '#ece9e2', -0.28, 0.84, -0.12, 0, 0, 0, 16);
      b.cyl(0.165, 0.165, 0.11, '#c8372a', -0.28, 0.62, -0.12, 0, 0, 0, 16);
      b.cyl(0.165, 0.165, 0.08, '#c8372a', -0.28, 1.08, -0.12, 0, 0, 0, 16);
      b.cone(0.16, 0.38, '#c8372a', -0.28, 1.5, -0.12, 16);
      for (const [fx, fz, ry] of [[-0.46, -0.12, 0], [-0.1, -0.12, 0], [-0.28, 0.06, Math.PI / 2], [-0.28, -0.3, Math.PI / 2]]) {
        const fin = b.box(0.03, 0.26, 0.2, '#5a6470', fx, 0.44, fz); fin.rotation.y = ry;
      }
      // 관제 벙커 · 안테나
      b.box(0.62, 0.42, 0.5, '#7a6a4d', 0.76, 0.4, -0.42);
      b.box(0.66, 0.08, 0.54, '#5c6b4e', 0.76, 0.65, -0.42);
      b.box(0.24, 0.14, 0.04, '#9fd8ff', 0.76, 0.44, -0.16);
      b.cyl(0.018, 0.018, 0.7, '#9aa4ad', 1.0, 1.02, -0.42, 0, 0, 0, 6);
      b.ball(0.045, '#ff3b2f', 1.0, 1.39, -0.42, 1, 1, 1, 1);
      // 사방 붉은 경고등 (자체 발광)
      for (const [lx, lz] of [[-1.0, 0.72], [1.0, 0.72], [-1.0, -0.72], [1.0, -0.72]]) {
        b.cyl(0.05, 0.06, 0.1, '#4a4f55', lx, 0.2, lz, 0, 0, 0, 8);
        b.add(new THREE.IcosahedronGeometry(0.06, 1), '#ff3b2f', lx, 0.29, lz, 0, 0, 0, { emissive: '#ff2a1e', emissiveIntensity: 1.5 });
      }
      break;
    case 'advlab':
      b.box(1.5, 0.3, 1.3, '#d7dee6', 0, 0.15, 0);
      b.sph(0.62, '#7ec8ff', 0, 0.72, 0, 1, 0.88, 1);
      b.cyl(0.7, 0.7, 0.08, '#5d6b7a', 0, 0.42, 0, 0, 0, 0, 20);
      b.cone(0.1, 0.7, '#9aa4ad', 0, 1.5, 0, 8);
      b.ball(0.11, '#ffd24a', 0, 1.9, 0);
      b.cyl(0.14, 0.14, 0.1, '#3b4048', 0.78, 0.5, 0.5, Math.PI / 2, 0, 0, 12);
      break;
    default:
      b.box(1.1, 0.7, 1.0, '#c9c2b5', 0, 0.35, 0);
      b.cone(0.86, 0.5, '#8a6a4a', 0, 0.95, 0, 4);
  }
  b.g.name = 'building-' + type;
  return b.g;
}

// ---------------------------------------------------------------------------
// 클레이 차량/선박/항공기 15종 (앞쪽 = +Z, 크기 ≈ 사람 키 단위)
// ---------------------------------------------------------------------------
export function createVehicle(kind, clayNormal, colorHex = '#5a6a4a') {
  const b = makeBuilder(clayNormal);
  const spinners = [];
  const addWheels = (xs, zs, r = 0.17) => {
    for (const x of xs) for (const z of zs) b.cyl(r, r, 0.14, '#23272c', x, r, z, 0, 0, Math.PI / 2, 12);
  };
  switch (kind) {
    case 'tank':
      b.box(1.9, 0.36, 1.05, '#2f353b', 0, 0.26, 0);
      b.box(1.72, 0.34, 0.9, colorHex, 0, 0.58, 0);
      b.cyl(0.42, 0.46, 0.26, '#5c6a3f', 0, 0.86, -0.05, 0, 0, 0, 16);
      b.cyl(0.06, 0.07, 1.05, '#4a5a38', 0, 0.9, 0.72, Math.PI / 2, 0, 0, 10);
      b.cyl(0.085, 0.085, 0.14, '#3a4630', 0, 0.9, 1.22, Math.PI / 2, 0, 0, 10);
      break;
    case 'apc':
      b.box(1.75, 0.5, 1.02, colorHex, 0, 0.5, 0);
      b.box(1.3, 0.24, 0.9, colorHex, 0, 0.84, -0.05);
      b.cyl(0.2, 0.22, 0.14, '#4a5a38', 0.25, 1.02, 0.05, 0, 0, 0, 12);
      b.cyl(0.035, 0.035, 0.5, '#3a4630', 0.25, 1.04, 0.35, Math.PI / 2, 0, 0, 8);
      addWheels([-0.9, 0.9], [-0.4, 0, 0.4], 0.2);
      break;
    case 'artillery':
      b.box(1.6, 0.38, 0.95, colorHex, 0, 0.48, 0);
      b.box(0.9, 0.3, 0.8, '#5c6a3f', 0, 0.8, -0.15);
      b.cyl(0.075, 0.09, 1.5, '#4a5a38', 0, 1.25, 0.55, 0.85, 0, 0, 10);
      b.cyl(0.11, 0.11, 0.18, '#3a4630', 0, 1.83, 1.16, 0.85, 0, 0, 10);
      addWheels([-0.85, 0.85], [-0.35, 0.35], 0.19);
      break;
    case 'engineer_vehicle':
      b.box(0.85, 0.46, 0.75, '#c9963a', 0, 0.62, 0.6);
      b.box(0.8, 0.16, 0.5, '#3a4048', 0, 0.78, 0.66);
      b.box(1.0, 0.3, 1.15, '#b8842c', 0, 0.45, -0.4);
      b.box(0.12, 0.14, 1.2, '#e2701c', 0.18, 1.1, 0.25, 0.5, 0, 0);
      b.box(0.06, 0.5, 0.06, '#3b4048', 0.18, 0.86, 0.82);
      addWheels([-0.82, 0.82], [-0.7, 0.55], 0.2);
      break;
    case 'radar_vehicle':
      b.box(0.85, 0.46, 0.72, colorHex, 0, 0.6, 0.6);
      b.box(1.0, 0.36, 1.2, '#7d8a6a', 0, 0.52, -0.4);
      b.cyl(0.08, 0.1, 0.4, '#9aa4ad', 0, 0.86, -0.35, 0, 0, 0, 8);
      const dish = b.cyl(0.42, 0.13, 0.26, '#d9e2ea', 0, 1.22, -0.35, 0.95, 0, 0, 16);
      addWheels([-0.82, 0.82], [-0.75, 0.55], 0.2);
      break;
    case 'transport_truck':
      b.box(0.88, 0.62, 0.78, '#cf6a3a', 0, 0.62, 0.62);
      b.box(0.82, 0.16, 0.06, '#9fd8ff', 0, 0.74, 1.02);
      b.box(1.0, 0.24, 1.3, '#8aa06a', 0, 0.5, -0.45);
      b.box(0.94, 0.3, 1.24, '#7a8f5c', 0, 0.72, -0.45);
      addWheels([-0.82, 0.82], [-0.8, 0.6], 0.2);
      break;
    case 'transport_ship':
      b.box(0.95, 0.34, 2.2, colorHex, 0, 0.2, 0);
      const bow = new THREE.Mesh(new THREE.ConeGeometry(0.48, 0.6, 4), b.mat(colorHex)); bow.rotation.x = Math.PI / 2; bow.rotation.z = Math.PI / 4; bow.scale.set(1, 1, 0.55); bow.position.set(0, 0.2, 1.38); bow.castShadow = true; b.g.add(bow);
      b.box(0.7, 0.42, 0.5, '#f0ede6', 0, 0.58, -0.72);
      b.box(0.5, 0.18, 0.42, '#9fd8ff', 0, 0.85, -0.72);
      b.box(0.36, 0.3, 0.62, '#3b82c9', -0.24, 0.52, -0.05); b.box(0.36, 0.3, 0.62, '#e2701c', 0.24, 0.52, 0.05);
      b.box(0.36, 0.3, 0.62, '#2fa36b', -0.22, 0.86, 0.0); b.box(0.36, 0.3, 0.62, '#e3b01a', 0.2, 0.86, -0.08);
      break;
    case 'destroyer':
      b.box(0.9, 0.34, 2.5, '#7b8894', 0, 0.22, 0);
      const dbow = new THREE.Mesh(new THREE.ConeGeometry(0.45, 0.8, 4), b.mat('#7b8894')); dbow.rotation.x = Math.PI / 2; dbow.rotation.z = Math.PI / 4; dbow.scale.set(1, 1, 0.5); dbow.position.set(0, 0.22, 1.62); b.g.add(dbow);
      b.box(0.62, 0.4, 1.0, '#aab6c2', 0, 0.58, -0.25);
      b.box(0.44, 0.34, 0.5, '#c9d2db', 0, 0.94, -0.32);
      b.cyl(0.05, 0.06, 1.0, '#8b96a1', 0, 1.55, -0.45, 0, 0, 0, 8);
      b.cyl(0.26, 0.3, 0.16, '#9aa4ad', 0, 0.5, 0.72, 0, 0, 0, 12);
      b.cyl(0.05, 0.06, 0.86, '#5d6b7a', 0, 0.56, 1.1, Math.PI / 2, 0, 0, 8);
      b.box(0.5, 0.2, 0.4, '#6a7785', 0, 0.46, -1.0);
      break;
    case 'carrier':
      b.box(1.05, 0.22, 2.7, '#8b96a1', 0, 0.32, 0);
      b.box(0.75, 0.14, 2.5, '#a7b2bd', 0, 0.5, 0.02);
      for (let i = 0; i < 4; i++) b.box(0.08, 0.02, 0.32, '#eef2f5', 0, 0.585, -0.9 + i * 0.62);
      b.box(0.36, 0.62, 0.5, '#c9d2db', -0.42, 0.86, -0.55);
      b.box(0.14, 0.3, 0.14, '#5d6b7a', -0.42, 1.32, -0.55);
      b.sph(0.14, '#e2701c', 0.15, 0.68, 0.6, 2.4, 0.5, 1.3);
      b.sph(0.12, '#3b82c9', 0.1, 0.68, -0.2, 2.2, 0.5, 1.2);
      break;
    case 'submarine':
      b.cyl(0.3, 0.3, 1.5, '#3f4a55', 0, 0.3, 0, Math.PI / 2, 0, 0, 16);
      b.sph(0.3, '#3f4a55', 0, 0.3, 0.75, 1, 1, 1.2); b.sph(0.3, '#3f4a55', 0, 0.3, -0.75, 1, 1, 1.2);
      b.box(0.26, 0.32, 0.42, '#4c5866', 0, 0.68, -0.05);
      b.cyl(0.03, 0.03, 0.36, '#8b96a1', 0, 0.98, -0.05, 0, 0, 0, 6);
      b.box(0.7, 0.06, 0.2, '#4c5866', 0, 0.3, -0.95);
      break;
    case 'scout_ship':
      b.box(0.6, 0.26, 1.55, '#d9e2ea', 0, 0.18, 0);
      const sbow = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.6, 4), b.mat('#d9e2ea')); sbow.rotation.x = Math.PI / 2; sbow.rotation.z = Math.PI / 4; sbow.scale.set(1, 1, 0.5); sbow.position.set(0, 0.18, 1.05); b.g.add(sbow);
      b.box(0.42, 0.3, 0.4, '#3b82c9', 0, 0.46, -0.1);
      b.box(0.36, 0.12, 0.06, '#9fd8ff', 0, 0.5, 0.12);
      b.box(0.5, 0.06, 0.06, '#e2701c', 0, 0.36, -0.66);
      break;
    case 'fighter': {
      const fus = b.add(new THREE.CapsuleGeometry(0.16, 1.3, 6, 12), '#8b98a6', 0, 0.42, 0, Math.PI / 2, 0, 0);
      b.cone(0.16, 0.5, '#8b98a6', 0, 0.42, 1.1, 12, Math.PI / 2, 0, 0);
      b.box(2.0, 0.06, 0.5, '#a7b2bd', 0, 0.42, 0.1);
      b.box(0.7, 0.05, 0.32, '#a7b2bd', 0, 0.42, -0.72);
      b.box(0.06, 0.42, 0.4, '#e2701c', 0, 0.66, -0.78);
      b.sph(0.14, '#7fe0ff', 0, 0.56, 0.42, 1, 0.8, 1.6);
      b.cyl(0.12, 0.14, 0.2, '#2b3037', 0, 0.42, -0.86, Math.PI / 2, 0, 0, 10, { emissive: '#ff8a3c', emissiveIntensity: 1.2 });
      break;
    }
    case 'transport_plane': {
      b.add(new THREE.CapsuleGeometry(0.22, 1.9, 6, 12), '#dfe7ee', 0, 0.52, 0, Math.PI / 2, 0, 0);
      b.cone(0.22, 0.5, '#dfe7ee', 0, 0.52, 1.45, 12, Math.PI / 2, 0, 0);
      b.box(2.9, 0.08, 0.55, '#c9d2db', 0, 0.72, 0.1);
      b.box(1.05, 0.06, 0.34, '#c9d2db', 0, 0.86, -1.15);
      b.box(0.07, 0.42, 0.42, '#3b82c9', 0, 1.02, -1.15);
      b.box(0.6, 0.08, 0.26, '#c9d2db', 0, 0.52, -1.3);
      break;
    }
    case 'helicopter': {
      b.sph(0.34, '#5c6a3f', 0, 0.55, 0.15, 1, 1, 1.5);
      b.box(0.14, 0.14, 1.0, '#4a5a38', 0, 0.6, -0.72);
      b.box(0.06, 0.34, 0.2, '#e2701c', 0, 0.82, -1.15);
      b.sph(0.22, '#7fe0ff', 0, 0.6, 0.62, 1, 0.8, 1.0);
      b.cyl(0.05, 0.05, 0.14, '#3b4048', 0, 0.9, 0.15, 0, 0, 0, 8);
      const rotor = new THREE.Group(); rotor.position.set(0, 0.98, 0.15);
      for (let i = 0; i < 2; i++) { const blade = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.025, 0.1), b.mat('#2b3037')); blade.rotation.y = i * Math.PI / 2; blade.castShadow = true; rotor.add(blade); }
      b.g.add(rotor); spinners.push({ obj: rotor, axis: 'y', speed: 22 });
      const tail = new THREE.Group(); tail.position.set(0.06, 0.82, -1.25);
      const tb = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.5, 0.08), b.mat('#2b3037')); tail.add(tb);
      b.g.add(tail); spinners.push({ obj: tail, axis: 'x', speed: 30 });
      for (const [x, z] of [[-0.28, 0.3], [0.28, 0.3], [-0.28, -0.25], [0.28, -0.25]]) b.box(0.04, 0.26, 0.04, '#3b4048', x, 0.2, z);
      break;
    }
    case 'scout_drone': {
      b.sph(0.18, '#3b4048', 0, 0.5, 0, 1.2, 0.6, 1.4);
      for (const [x, z] of [[-0.34, 0.3], [0.34, 0.3], [-0.34, -0.3], [0.34, -0.3]]) {
        b.box(0.05, 0.04, 0.5, '#5d6b7a', x * 0.5, 0.5, z * 0.5, 0, Math.atan2(x, z), 0);
        const r = new THREE.Group(); r.position.set(x, 0.56, z);
        const bl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.02, 0.05), b.mat('#2b3037')); bl.castShadow = true; r.add(bl);
        b.g.add(r); spinners.push({ obj: r, axis: 'y', speed: 40 });
      }
      b.sph(0.08, '#7fe0ff', 0, 0.44, 0.2);
      break;
    }
    default:
      b.box(1.4, 0.4, 0.9, colorHex, 0, 0.3, 0);
  }
  return { group: b.g, spinners };
}

// ---------------------------------------------------------------------------
// v2.1.0 — 3D 자원 노드 (나무·숲 / 광맥 / 채석장 / 농지 / 유정)
// 단위 키 1.0 공간. 라벨은 월드 쪽에서 별도로 붙인다.
// ---------------------------------------------------------------------------
export function createResourceNode(res, kind, clayNormal) {
  const b = makeBuilder(clayNormal);
  switch (kind) {
    case 'tree': {
      const spots = [[-0.35, 0.0, 1.0], [0.38, 0.1, 0.86], [0.02, -0.34, 0.72]];
      for (const [x, z, s] of spots) {
        b.cyl(0.075 * s, 0.11 * s, 0.72 * s, '#7a4a2b', x, 0.36 * s, z, 0, 0, 0, 8);
        b.ball(0.34 * s, '#3f8f47', x, 0.98 * s, z, 1, 0.95, 1);
        b.ball(0.24 * s, '#4aa253', x + 0.1 * s, 1.26 * s, z + 0.04 * s, 1, 0.95, 1);
        b.ball(0.17 * s, '#56b25c', x - 0.06 * s, 1.46 * s, z, 1, 1, 1);
      }
      // 베어낸 통나무 더미
      b.cyl(0.105, 0.105, 0.62, '#8a5a34', 0.55, 0.1, 0.5, 0, 0, Math.PI / 2, 10);
      b.cyl(0.105, 0.105, 0.62, '#9c6a3e', 0.55, 0.28, 0.5, 0, 0, Math.PI / 2, 10);
      b.cyl(0.105, 0.105, 0.5, '#a87546', 0.2, 0.42, 0.52, 0, 0.35, Math.PI / 2, 10);
      break;
    }
    case 'quarry': {
      b.box(1.05, 0.28, 0.92, '#b9b3a6', 0, 0.14, 0);
      b.box(0.72, 0.26, 0.7, '#a7a195', -0.1, 0.41, 0.02);
      b.box(0.5, 0.24, 0.5, '#c4beb2', 0.08, 0.66, -0.02);
      b.box(0.44, 0.2, 0.4, '#9c978c', 0.5, 0.1, 0.52);
      b.box(0.38, 0.18, 0.34, '#a9a397', -0.55, 0.09, 0.4);
      break;
    }
    case 'farm': {
      b.box(1.15, 0.09, 0.95, '#6b4a2e', 0, 0.045, 0);
      for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) {
        const x = -0.42 + c * 0.28, z = -0.3 + r * 0.3;
        b.cone(0.075, 0.3, r % 2 ? '#8cc04a' : '#a6cf55', x, 0.21, z, 6);
      }
      b.sph(0.15, '#d8b56a', 0.62, 0.15, 0.45, 1, 0.9, 1);
      b.sph(0.12, '#c9a456', 0.78, 0.13, 0.38, 1, 0.9, 1);
      break;
    }
    case 'oilwell': {
      b.box(0.95, 0.16, 0.95, '#5b6068', 0, 0.08, 0);
      for (const [lx, lz] of [[-0.34, -0.34], [0.34, -0.34], [-0.34, 0.34], [0.34, 0.34]]) b.box(0.07, 1.35, 0.07, '#3b4048', lx, 0.72, lz);
      b.box(0.86, 0.07, 0.07, '#3b4048', 0, 1.38, -0.34); b.box(0.86, 0.07, 0.07, '#3b4048', 0, 1.38, 0.34);
      b.box(0.08, 0.08, 0.9, '#3b4048', -0.34, 1.38, 0); b.box(0.08, 0.08, 0.9, '#3b4048', 0.34, 1.38, 0);
      b.box(0.3, 0.07, 0.92, '#c85a2f', 0, 1.46, 0.1, 0.16, 0, 0);
      b.box(0.1, 0.2, 0.1, '#2b3037', 0, 1.56, 0.54);
      b.cyl(0.16, 0.16, 0.42, '#2f353b', 0.62, 0.21, 0.5, 0, 0, 0, 12);
      b.cyl(0.17, 0.17, 0.06, '#e3b01a', 0.62, 0.34, 0.5, 0, 0, 0, 12);
      break;
    }
    default: {
      // v2.4.1 — 석탄 광맥은 돌·바위와 또렷이 구분되는 검은 광택 탄피 + 밝은 하이라이트 + 광산 램프
      if (res === 'coal') {
        b.ball(0.62, '#767b83', 0, 0.34, 0, 1.3, 0.86, 1.08);
        b.ball(0.38, '#676c74', -0.48, 0.2, 0.3, 1.1, 0.8, 1.0);
        b.ball(0.34, '#84898f', 0.5, 0.18, -0.25, 1.05, 0.8, 1.0);
        const coalMat = { roughness: 0.24, metalness: 0.25, emissive: new THREE.Color('#0b0e14') };
        const spots = [[-0.24, 0.66, 0.3], [0.28, 0.62, -0.1], [0.02, 0.76, -0.34], [0.36, 0.46, 0.32], [-0.42, 0.42, -0.26], [0.02, 0.5, 0.42]];
        for (let i = 0; i < spots.length; i++) {
          const [x, y, z] = spots[i];
          const s = (0.95 + (i % 3) * 0.18) * 1.62;
          b.add(new THREE.ConeGeometry(0.115 * s, 0.34 * s, 5), i % 2 ? '#0f1218' : '#1c2129', x, y, z, (i - 2) * 0.24, i * 0.8, (i % 2 ? 1 : -1) * 0.2, coalMat);
        }
        // 반짝이는 밝은 광택면 (멀리서도 석탄 광맥이 눈에 띄게)
        const glint = { roughness: 0.18, metalness: 0.35, emissive: new THREE.Color('#3e5870') };
        b.add(new THREE.ConeGeometry(0.07, 0.2, 4), '#a9c0d6', 0.16, 0.9, 0.1, 0.22, 0.5, 0.1, glint);
        b.add(new THREE.ConeGeometry(0.06, 0.17, 4), '#a9c0d6', -0.22, 0.84, -0.1, -0.22, 1.1, -0.15, glint);
        // 광산 표식 말뚝 + 작은 호박색 램프
        b.cyl(0.12, 0.12, 0.34, '#8a5a34', 0.72, 0.17, 0.48, 0, 0, 0, 8);
        b.box(0.17, 0.17, 0.17, '#ffcf4a', 0.72, 0.43, 0.48, 0, 0.4, 0, { roughness: 0.45, metalness: 0.05, emissive: new THREE.Color('#8a6408') });
        break;
      }
      // 광맥(ore): 바위 + 자원 색 결정
      const ORE_HEX = { iron: '#9a5b3c', copper: '#d07a35', coal: '#14171d', gold: '#e8bf2a', rare: '#a45cf0' };
      const hex = ORE_HEX[res] || '#9a5b3c';
      b.ball(0.62, '#8d8f93', 0, 0.34, 0, 1.3, 0.86, 1.08);
      b.ball(0.38, '#7d8085', -0.48, 0.2, 0.3, 1.1, 0.8, 1.0);
      b.ball(0.34, '#979a9e', 0.5, 0.18, -0.25, 1.05, 0.8, 1.0);
      const spots = [[-0.22, 0.62, 0.28], [0.26, 0.58, -0.1], [0.02, 0.68, -0.32], [0.34, 0.42, 0.3], [-0.38, 0.38, -0.24]];
      for (let i = 0; i < spots.length; i++) {
        const [x, y, z] = spots[i];
        const s = 0.75 + (i % 3) * 0.14;
        b.cone(0.1 * s, 0.3 * s, hex, x, y, z, 5, (i - 2) * 0.24, i * 0.8, (i % 2 ? 1 : -1) * 0.2);
      }
      b.cyl(0.12, 0.12, 0.34, '#8a5a34', 0.72, 0.17, 0.48, 0, 0, 0, 8);
      break;
    }
  }
  b.g.name = 'node-' + kind + '-' + res;
  return b.g;
}

// 건설 부지: 받침 판 + 말뚝 + 비계 골조
export function createScaffold(clayNormal) {
  const b = makeBuilder(clayNormal);
  b.box(2.3, 0.09, 2.3, '#9c7b55', 0, 0.045, 0);
  b.box(2.05, 0.03, 2.05, '#b08c62', 0, 0.1, 0);
  for (const [lx, lz] of [[-0.98, -0.98], [0.98, -0.98], [-0.98, 0.98], [0.98, 0.98]]) {
    b.cyl(0.055, 0.065, 1.18, '#8a5a34', lx, 0.6, lz, 0, 0, 0, 8);
    b.sph(0.075, '#e3b01a', lx, 1.22, lz);
  }
  for (const y of [0.62, 1.14]) {
    b.box(2.0, 0.055, 0.055, '#a87546', 0, y, -0.98); b.box(2.0, 0.055, 0.055, '#a87546', 0, y, 0.98);
    b.box(0.055, 0.055, 2.0, '#a87546', -0.98, y, 0); b.box(0.055, 0.055, 2.0, '#a87546', 0.98, y, 0);
  }
  // 사다리
  b.box(0.05, 1.1, 0.05, '#7a4a2b', -0.88, 0.62, 1.08, 0.28, 0, 0);
  b.box(0.05, 1.1, 0.05, '#7a4a2b', -0.58, 0.62, 1.08, 0.28, 0, 0);
  for (let i = 0; i < 4; i++) b.box(0.34, 0.04, 0.04, '#7a4a2b', -0.73, 0.24 + i * 0.27, 1.02 + i * 0.075, 0.28, 0, 0);
  b.g.name = 'scaffold';
  return b.g;
}

// 채집·건설 도구 (손에 쥐는 도구: +Y가 머리 쪽)
export function createTool(kind, clayNormal) {
  const b = makeBuilder(clayNormal);
  const handle = (h = 0.58) => b.cyl(0.026, 0.03, h, '#8a5a34', 0, h / 2, 0, 0, 0, 0, 8);
  if (kind === 'axe') {
    handle(0.6);
    b.box(0.05, 0.2, 0.24, '#c3ccd4', 0, 0.55, 0.08);
    b.box(0.06, 0.07, 0.1, '#8b96a1', 0, 0.62, -0.02);
  } else if (kind === 'pickaxe') {
    handle(0.6);
    b.box(0.56, 0.075, 0.085, '#9aa4ad', 0, 0.6, 0);
    b.cone(0.06, 0.14, '#c3ccd4', -0.34, 0.6, 0, 5, 0, 0, Math.PI / 2);
    b.cone(0.06, 0.14, '#c3ccd4', 0.34, 0.6, 0, 5, 0, 0, -Math.PI / 2);
  } else if (kind === 'hoe') {
    handle(0.58);
    b.box(0.05, 0.05, 0.24, '#9aa4ad', 0, 0.56, 0.11);
    b.box(0.14, 0.04, 0.16, '#b8c2cc', 0, 0.5, 0.2);
  } else if (kind === 'wrench') {
    handle(0.5);
    b.box(0.2, 0.12, 0.08, '#9aa4ad', 0, 0.54, 0);
    b.box(0.06, 0.1, 0.1, '#7d8791', 0, 0.56, 0.04);
  } else {
    // hammer
    handle(0.5);
    b.box(0.12, 0.14, 0.3, '#8b96a1', 0, 0.52, 0.05);
    b.box(0.13, 0.05, 0.06, '#c3ccd4', 0, 0.52, 0.2);
  }
  b.g.name = 'tool-' + kind;
  return b.g;
}

// 운반 중인 자원 덩어리 (등에 지고 오는 3D 자원)
export function createCarry(res, clayNormal) {
  const b = makeBuilder(clayNormal);
  if (res === 'wood') {
    b.cyl(0.075, 0.075, 0.52, '#8a5a34', 0, 0.06, 0, 0, 0, Math.PI / 2, 10);
    b.cyl(0.075, 0.075, 0.52, '#9c6a3e', 0, 0.06, 0.15, 0, 0, Math.PI / 2, 10);
    b.cyl(0.07, 0.07, 0.46, '#a87546', 0, 0.19, 0.07, 0, 0, Math.PI / 2, 10);
  } else if (res === 'stone') {
    b.box(0.34, 0.24, 0.28, '#b9b3a6', 0, 0.12, 0);
    b.box(0.22, 0.16, 0.2, '#a7a195', 0.14, 0.28, 0.02);
  } else if (res === 'food') {
    b.sph(0.17, '#d8b56a', 0, 0.16, 0, 1, 1.05, 1);
    b.cone(0.1, 0.14, '#8cc04a', 0, 0.34, 0, 6);
  } else if (res === 'oil') {
    b.cyl(0.13, 0.13, 0.32, '#2f353b', 0, 0.16, 0, 0, 0, 0, 12);
    b.cyl(0.14, 0.14, 0.05, '#e3b01a', 0, 0.25, 0, 0, 0, 0, 12);
  } else {
    const ORE_HEX = { iron: '#9a5b3c', copper: '#d07a35', coal: '#14171d', gold: '#e8bf2a', rare: '#a45cf0' };
    b.ball(0.17, ORE_HEX[res] || '#9a5b3c', 0, 0.16, 0, 1.15, 0.9, 1.05);
    b.ball(0.11, '#8d8f93', 0.12, 0.28, 0.04, 1, 0.9, 1);
  }
  b.g.name = 'carry-' + res;
  return b.g;
}

export { makeBuilder };
