// EARTH DOMINION — 3차 확대: 재구성된 초근접 클레이 미니어처 월드
// 졸라맨 키 = 1.0 단위. 땅바닥 점토 손자국·잔디·모래·바위·언덕·해안 물결, 사람보다 큰 나무,
// 대기권을 지나는 비행기, 멀티 컬러 클레이 졸라맨이 살아 움직인다.
// 조이스틱/지면 탭으로 걷고, 바다에 들어가면 수영하며 생존(스태미나) 게이지가 줄어든다.
import * as THREE from 'three';
import { mulberry32 } from './noise.js';
import { createTerrainField, buildTerrainGeometry, tintGeometryByOwner, smoothstep } from './terrainfield.js';
import {
  createSkyDome, createWater, createClayClouds, pickTerrain, createOrbitRig, addSway, makeMarkerTexture
} from './worldkit.js';
import { createStickman, poseStickman, createTreeGeometries, createAirplane, PLAYER_COLORS } from './figures.js';
import { createBuildingMesh, createVehicle, attachGear } from './models.js';

export const MINI_H = 1.0;
export const MINI_HALF_DEG = 0.55;
const DEG_PER_UNIT = 1.1 / 48;      // 영토 중심 기준 1유닛 ≈ 2.55km
const SWIM_DRAIN = 22;              // 수영 중 스태미나 감소 /초
const STAMINA_REGEN = 30;           // 지상 회복 /초
const WALK_SPEED = 2.1;
const SWIM_SPEED = 1.15;
const RESCUE_STAMINA = 35;

function hashAnchor(lat, lng) {
  let h = Math.imul(Math.round(lat * 1000) + 900000, 73856093) ^ Math.imul(Math.round(lng * 1000) + 1800000, 19349663);
  return (h >>> 0) % 100000 + 1;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function buildMiniWorld({ renderer, quality = 'high', anchor, territory = null, earth, textures, owner = null, onEvent = null }) {
  const H = MINI_H;
  const halfSize = 24;
  const lat0 = anchor.lat, lng0 = anchor.lng;
  const seed = hashAnchor(lat0, lng0);
  // 창 크기 적응: 바다가 조금이라도 보이도록(수영·해안 체험) 0.55°→0.7°→0.85° 중 바다 비율이 알맞은 가장 넓은 창 선택
  let halfLat = MINI_HALF_DEG;
  let field = null;
  const cosLat = Math.max(0.28, Math.cos(lat0 * Math.PI / 180));
  for (const cand of [MINI_HALF_DEG, 0.70, 0.85]) {
    const f = createTerrainField(earth.sampler, { lat0, lng0, halfLat: cand, halfLng: cand / cosLat, halfSize, seed, mode: 'mini', islandAuto: true, islandRadius: 0.30 });
    if (f.stats.seaFrac >= 0.06 && f.stats.seaFrac <= 0.62) { halfLat = cand; field = f; }
  }
  if (!field) { halfLat = MINI_HALF_DEG; field = createTerrainField(earth.sampler, { lat0, lng0, halfLat, halfLng: halfLat / cosLat, halfSize, seed, mode: 'mini', islandAuto: true, islandRadius: 0.30 }); }
  const halfLng = halfLat / cosLat;
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const N = quality === 'high' ? 288 : quality === 'mid' ? 224 : 148;

  const scene = new THREE.Scene();
  const skyColor = new THREE.Color('#d6e8f6');
  scene.fog = new THREE.Fog(skyColor, 46, 180);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.06, 900);

  // --- 하늘 / 조명 ---
  const sunDir = new THREE.Vector3(-0.48, 0.74, 0.46).normalize();
  scene.add(createSkyDome({ radius: 420, top: '#3c76cf', horizon: '#dcecf8', sunDir }));
  const hemi = new THREE.HemisphereLight(0xdcebff, 0x6c7a58, 0.72);
  const sun = new THREE.DirectionalLight(0xfff6e6, 2.05);
  sun.position.copy(sunDir).multiplyScalar(46);
  sun.target.position.set(0, 0, 0);
  scene.add(hemi, sun, sun.target);
  scene.add(new THREE.AmbientLight(0xcfe0ff, 0.13));
  const shadows = quality === 'high';
  if (shadows) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    const sc = sun.shadow.camera;
    sc.left = -15; sc.right = 15; sc.top = 15; sc.bottom = -15; sc.near = 1; sc.far = 120;
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.02;
  }

  // --- 텍스처 ---
  const mottle = textures.mottle.clone(); mottle.repeat.set(13, 13); mottle.anisotropy = maxAniso; mottle.needsUpdate = true;
  const sculpt = textures.sculptNormal.clone(); sculpt.repeat.set(11, 11); sculpt.anisotropy = maxAniso; sculpt.needsUpdate = true;

  // --- 지형 ---
  const terrainGeo = buildTerrainGeometry(field, N);
  if (owner && owner.hex && owner.inside) tintGeometryByOwner(terrainGeo, field, owner.hex, owner.inside, 0.07);
  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true, map: mottle, normalMap: sculpt, normalScale: new THREE.Vector2(1.15, 1.15), roughness: 0.94, metalness: 0
  });
  const terrain = new THREE.Mesh(terrainGeo, terrainMat);
  terrain.receiveShadow = shadows; terrain.castShadow = false; terrain.name = 'terrain-mini';
  scene.add(terrain);
  let maxH = 0;
  { const pa = terrainGeo.getAttribute('position'); for (let i = 0; i < pa.count; i += 5) maxH = Math.max(maxH, pa.getY(i)); }
  maxH = Math.max(maxH, 1.5);

  // --- 바다 ---
  const hasWater = field.hasWater();
  let water = null;
  if (hasWater) {
    water = createWater({
      field, extent: 70, segments: quality === 'high' ? 150 : 96, wavelength: 2.5, amp: 0.075, speed: 1.2,
      fogColor: '#d6e8f6', fogNear: 120, fogFar: 400, skyColor: '#8cc3ee', spec: 1.0
    });
    scene.add(water);
  }

  const rnd = mulberry32(seed + 31);
  const timeUniform = { value: 0 };
  const lim = halfSize * 0.88;
  const toLocal = (lat, lng) => field.fromLatLng(lat, lng);
  function unitGeo(tlat, tlng, ux, uz) {
    return [tlat - uz * DEG_PER_UNIT, tlng + ux * DEG_PER_UNIT / Math.max(0.25, Math.cos(tlat * Math.PI / 180))];
  }
  function localOfUnit(tlat, tlng, ux, uz) {
    const [la, lo] = unitGeo(tlat, tlng, ux, uz);
    return toLocal(la, lo);
  }
  function localBackToUnit(tlat, tlng, x, z) {
    const [la, lo] = field.toLatLng(x, z);
    const uz = (tlat - la) / DEG_PER_UNIT;
    const ux = (lo - tlng) * Math.cos(tlat * Math.PI / 180) / DEG_PER_UNIT;
    return [ux, uz];
  }

  // --- 나무 (대폭 축소, 숲 구간에만) ---
  let trees = { count: 0 };
  {
    const geos = createTreeGeometries();
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#7a4a2b', roughness: 0.92, normalMap: textures.clayNormal, normalScale: new THREE.Vector2(0.45, 0.45) });
    const foliageMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, normalMap: textures.clayNormal, normalScale: new THREE.Vector2(0.55, 0.55) });
    addSway(trunkMat, timeUniform, 0.05, 1.1, 'mt');
    addSway(foliageMat, timeUniform, 0.085, 1.5, 'mf');
    const count = quality === 'high' ? 84 : quality === 'mid' ? 64 : 44;
    const trunk = new THREE.InstancedMesh(geos.trunk, trunkMat, count);
    const foliage = new THREE.InstancedMesh(geos.foliage, foliageMat, count);
    const dummy = new THREE.Object3D(); const up = new THREE.Vector3(0, 1, 0); const col = new THREE.Color();
    const c = [0, 0, 0];
    let placed = 0, tries = 0;
    const clusters = [];
    for (let i = 0; i < 90 && clusters.length < 10; i++) {
      const x = (rnd() * 2 - 1) * halfSize * 0.82, z = (rnd() * 2 - 1) * halfSize * 0.82;
      if (Math.hypot(x, z) < 2.8) continue;
      const h = field.heightAt(x, z);
      if (h - field.waterYAt(x, z) < 0.55) continue;
      field.colorAt(x, z, h, 0, 0, c);
      if (!(c[1] > c[0] * 0.98 && c[1] > c[2] + 12)) continue;
      clusters.push({ x, z, n: 5 + Math.floor(rnd() * 7), rad: 1.6 + rnd() * 3.2 });
    }
    while (placed < count && tries++ < 2600 && clusters.length) {
      const cl = clusters[Math.floor(rnd() * clusters.length)];
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * cl.rad;
      const x = cl.x + Math.cos(a) * r, z = cl.z + Math.sin(a) * r;
      if (Math.abs(x) > lim || Math.abs(z) > lim) continue;
      if (Math.hypot(x, z) < 2.6) continue; // 중앙(내 캐릭터·건물) 시야 확보
      const y = field.heightAt(x, z);
      if (y - field.waterYAt(x, z) < 0.6) continue;
      field.colorAt(x, z, y, 0, 0, c);
      if (!(c[1] > c[0] * 0.98 && c[1] > c[2] + 12)) continue;
      const h = (2.2 + rnd() * 1.7) * H;   // 2.2H ~ 3.9H — 사람보다 큰 클레이 나무
      dummy.position.set(x, y - 0.05, z);
      dummy.quaternion.setFromUnitVectors(up, up);
      dummy.rotation.y = rnd() * Math.PI * 2;
      const w = 0.82 + rnd() * 0.3;
      dummy.scale.set(h * w, h, h * w);
      dummy.updateMatrix();
      trunk.setMatrixAt(placed, dummy.matrix);
      foliage.setMatrixAt(placed, dummy.matrix);
      col.setHSL(0.27 + rnd() * 0.075, 0.42 + rnd() * 0.10, 0.40 + rnd() * 0.10, THREE.SRGBColorSpace);
      foliage.setColorAt(placed, col);
      placed++;
    }
    trunk.count = placed; foliage.count = placed;
    trunk.instanceMatrix.needsUpdate = true; foliage.instanceMatrix.needsUpdate = true;
    if (foliage.instanceColor) foliage.instanceColor.needsUpdate = true;
    trunk.castShadow = foliage.castShadow = shadows;
    trunk.frustumCulled = false; foliage.frustumCulled = false;
    trunk.visible = placed > 0; foliage.visible = placed > 0;
    scene.add(trunk, foliage);
    trees = { count: placed };
  }

  // --- 바위 (점토 돌멩이) ---
  let rockCount = 0;
  {
    const count = quality === 'high' ? 74 : quality === 'mid' ? 56 : 36;
    const geo = new THREE.IcosahedronGeometry(1, 1);
    const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95, normalMap: textures.clayNormal, normalScale: new THREE.Vector2(0.6, 0.6) });
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    const dummy = new THREE.Object3D(); const col = new THREE.Color();
    let placed = 0, tries = 0;
    while (placed < count && tries++ < 1200) {
      const x = (rnd() * 2 - 1) * halfSize * 0.86, z = (rnd() * 2 - 1) * halfSize * 0.86;
      if (Math.hypot(x, z) < 1.8) continue;
      const y = field.heightAt(x, z);
      if (y - field.waterYAt(x, z) < 0.12) continue;
      const s = 0.14 + rnd() * 0.34;
      dummy.position.set(x, y + s * 0.22, z);
      dummy.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
      dummy.scale.set(s * (0.9 + rnd() * 0.6), s * (0.55 + rnd() * 0.4), s * (0.9 + rnd() * 0.6));
      dummy.updateMatrix();
      mesh.setMatrixAt(placed, dummy.matrix);
      const l = 0.74 + rnd() * 0.12;
      col.setHSL(0.09 + rnd() * 0.05, 0.08 + rnd() * 0.1, l, THREE.SRGBColorSpace);
      mesh.setColorAt(placed, col);
      placed++;
    }
    mesh.count = placed;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = shadows; mesh.receiveShadow = shadows;
    mesh.frustumCulled = false;
    scene.add(mesh);
    rockCount = placed;
  }

  // --- 잔디 (점토 풀잎) ---
  let grassCount = 0;
  {
    const count = quality === 'high' ? 560 : quality === 'mid' ? 400 : 240;
    const geo = new THREE.ConeGeometry(0.055, 0.19, 5);
    geo.translate(0, 0.095, 0);
    const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, normalMap: textures.clayNormal, normalScale: new THREE.Vector2(0.3, 0.3) });
    addSway(mat, timeUniform, 0.10, 2.2, 'gr');
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    const dummy = new THREE.Object3D(); const col = new THREE.Color();
    const c = [0, 0, 0];
    let placed = 0, tries = 0;
    while (placed < count && tries++ < 4200) {
      const x = (rnd() * 2 - 1) * halfSize * 0.86, z = (rnd() * 2 - 1) * halfSize * 0.86;
      const y = field.heightAt(x, z);
      if (y - field.waterYAt(x, z) < 0.5) continue;
      field.colorAt(x, z, y, 0, 0, c);
      if (!(c[1] > c[0] * 0.98 && c[1] > c[2] + 12)) continue;
      const s = 0.7 + rnd() * 0.9;
      dummy.position.set(x, y - 0.02, z);
      dummy.rotation.set((rnd() - 0.5) * 0.35, rnd() * 6.28, (rnd() - 0.5) * 0.35);
      dummy.scale.set(s, s * (0.8 + rnd() * 0.6), s);
      dummy.updateMatrix();
      mesh.setMatrixAt(placed, dummy.matrix);
      col.setHSL(0.25 + rnd() * 0.07, 0.42 + rnd() * 0.10, 0.44 + rnd() * 0.12, THREE.SRGBColorSpace);
      mesh.setColorAt(placed, col);
      placed++;
    }
    mesh.count = placed;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    scene.add(mesh);
    grassCount = placed;
  }

  // --- 구름 & 비행기 (사람보다 훨씬 큼: 날개폭 6.2H) ---
  const clouds = createClayClouds(scene, { count: 4, span: 34, altitude: maxH + 12, scale: 2.7, seed, wind: 0.5 });
  const planes = [];
  {
    const defs = [
      { bodyHex: '#eee7d6', wingHex: '#cf4a2b', accentHex: '#8e2a22', radius: 17, alt: maxH + 3.4, speed: 0.085, theta: Math.PI / 2, cz: 4 },
      { bodyHex: '#d9e5f1', wingHex: '#2f6bdc', accentHex: '#1d3d8c', radius: 20, alt: maxH + 5.4, speed: 0.065, theta: Math.PI / 2 + 0.8, cz: 4 }
    ];
    for (const d of defs) {
      const { group, prop } = createAirplane({ bodyHex: d.bodyHex, wingHex: d.wingHex, accentHex: d.accentHex, clayNormal: textures.clayNormal });
      group.scale.setScalar((6.2 * H) / 1.12);
      scene.add(group);
      planes.push({ ...d, group, prop, phaseOff: rnd() * 6.28 });
    }
  }
  function updatePlanes(dt, time) {
    for (const p of planes) {
      p.theta += dt * p.speed;
      const cx = Math.cos(p.theta) * p.radius, cz = (p.cz || 0) + Math.sin(p.theta) * p.radius;
      const tx = -Math.sin(p.theta), tz = Math.cos(p.theta);
      p.group.position.set(cx, p.alt + Math.sin(time * 0.6 + p.phaseOff) * 0.25, cz);
      p.group.rotation.set(0, Math.atan2(tx, tz), 0);
      p.group.rotateZ(0.2 + Math.sin(time * 0.7 + p.phaseOff) * 0.06);
      p.prop.rotation.z += dt * 30;
    }
  }

  // --- 선택 링 (작고 슬림하게: 반지름 0.40H, 두께 0.06H) ---
  const selRing = new THREE.Mesh(
    new THREE.RingGeometry(0.34, 0.40, 40),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false, toneMapped: false })
  );
  selRing.rotation.x = -Math.PI / 2;
  selRing.visible = false;
  selRing.renderOrder = 3;
  scene.add(selRing);

  const marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeMarkerTexture(), transparent: true, depthTest: true, depthWrite: false, toneMapped: false }));
  marker.scale.setScalar(1.1);
  marker.visible = false;
  scene.add(marker);
  function setMarker(x, z) {
    if (x == null) { marker.visible = false; return; }
    marker.position.set(x, Math.max(field.heightAt(x, z), field.waterYAt(x, z)) + 0.5, z);
    marker.visible = true;
  }

  // --- 카메라 리그 ---
  const rig = createOrbitRig(renderer.domElement, {
    minDist: 3.8, maxDist: 15, minEl: 6, maxEl: 78, azSens: 0.26, elSens: 0.17,
    focusY: (x, z) => Math.max(field.heightAt(x, z), field.waterYAt(x, z)) + 0.45, panLimit: 14, autoSpeed: 3.5, lift: 0.0
  });
  const DEFAULT_POSE = { focus: { x: 0, z: 0 }, dist: 7.6, az: 0, el: 15 };
  const INTRO_POSE = { focus: { x: 0, z: 0 }, dist: 30, az: 8, el: 56 };
  rig.setPose(DEFAULT_POSE);

  // --- 졸라맨 엔티티 ---
  const menGroup = new THREE.Group(); scene.add(menGroup);
  const bldGroup = new THREE.Group(); scene.add(bldGroup);
  const vehGroup = new THREE.Group(); scene.add(vehGroup);
  const spinners = [];
  const men = [];
  let selectedUnitId = null;
  let buildingsBuilt = 0, vehiclesBuilt = 0;

  function makeEntity({ unitId, pid, colorHex, name, equip, role, x, z, isOwn, deco, heading, stamina }) {
    const mesh = createStickman({ colorHex, clayNormal: textures.clayNormal, unitHeight: H });
    mesh.root.rotation.order = 'YXZ';
    if (equip) attachGear(mesh, equip, textures.clayNormal);
    const ent = {
      unitId, pid, colorHex, name, role, equip: equip || {}, isOwn: !!isOwn, deco: !!deco, mesh,
      x, z, y: 0, heading: heading != null ? heading : rnd() * Math.PI * 2, headingTarget: null,
      phase: rnd() * 6.28, seed: rnd(), walking: false, swimming: false, swimBlend: 0, walkBlend: 0,
      stamina: stamina != null ? stamina : 100, target: null, hasInput: false, inputDx: 0, inputDy: 0,
      rescued: 0, moving: false
    };
    mesh.root.position.set(x, field.heightAt(x, z), z);
    mesh.root.rotation.y = ent.heading;
    menGroup.add(mesh.root);
    men.push(ent);
    return ent;
  }
  function removeEntity(ent) {
    menGroup.remove(ent.mesh.root);
    ent.mesh.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  }

  function findLandSpot(minR, maxR, need = 0.6) {
    for (let i = 0; i < 300; i++) {
      const a = rnd() * Math.PI * 2, r = minR + Math.sqrt(rnd()) * (maxR - minR);
      const x = clamp(Math.cos(a) * r, -lim, lim), z = clamp(Math.sin(a) * r, -lim, lim);
      const y = field.heightAt(x, z) - field.waterYAt(x, z);
      if (y > need) return { x, z, y };
    }
    return null;
  }

  // 장식 주민 — 멀티 컬러 졸라맨으로 마을이 항상 살아 있게
  function ensureVillagers() {
    const target = 8;
    let i = 0, guard = 0;
    while (men.length < target && guard++ < 80) {
      const spot = findLandSpot(1.6, 8.5, 0.55);
      if (!spot) break;
      // 다른 졸라맨과 너무 붙지 않게
      if (men.some((m) => Math.hypot(m.x - spot.x, m.z - spot.z) < 0.9)) { guard++; continue; }
      const pal = PLAYER_COLORS[(i * 3 + 2) % PLAYER_COLORS.length];
      makeEntity({ colorHex: pal.hex, name: `${pal.ko} 졸라맨`, x: spot.x, z: spot.z, deco: true });
      i++;
    }
  }

  // --- 동적 상태(유닛/건물/차량) 반영 ---
  let currentTerritory = null;
  let lastSig = '';
  function clearGroup(g, disposeGeo = true) {
    for (let i = g.children.length - 1; i >= 0; i--) {
      const ch = g.children[i];
      if (disposeGeo) ch.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); // 재질(프로그램)은 캐시 유지 — 재컴파일로 인한 렉/컨텍스트 손실 방지
      g.remove(ch);
    }
  }
  let ownAnchorTerritory = territory;
  function applyState(state, terrIn) {
    if (!state || !state.ok) return;
    let terr = terrIn || null;
    if (!terr) {
      let best = null, bd = 1e9;
      for (const t of state.territories) {
        const d = Math.hypot((t.lat - lat0) * 111, (t.lng - lng0) * Math.cos(lat0 * Math.PI / 180) * 111);
        if (d < bd) { bd = d; best = t; }
      }
      terr = best;
    }
    currentTerritory = terr;
    ownAnchorTerritory = terr;
    const sig = terr ? JSON.stringify([terr.code, terr.owner && terr.owner.pid, terr.buildings.map((b) => [b.id, b.type, b.status]), terr.units.map((u) => [u.id, u.kind, u.mine, u.colorHex, u.role, u.mine ? u.equip : 0])]) : '';
    if (sig === lastSig) return;
    lastSig = sig;
    // 기존 엔티티 제거(내 졸라맨은 위치/체력 보존)
    const keep = new Map();
    for (const m of men) { if (m.isOwn && !m.deco && m.unitId != null) keep.set(m.unitId, m); }
    for (let i = men.length - 1; i >= 0; i--) { removeEntity(men[i]); men.splice(i, 1); }
    clearGroup(bldGroup); clearGroup(vehGroup);
    spinners.length = 0;
    buildingsBuilt = 0; vehiclesBuilt = 0;
    if (!terr) { ensureVillagers(); return; }
    const tlat = terr.lat, tlng = terr.lng;
    // 건물
    for (const b of terr.buildings) {
      const g = createBuildingMesh(b.type, textures.clayNormal);
      const [lx, lz] = localOfUnit(tlat, tlng, b.x, b.z);
      g.position.set(lx, field.heightAt(lx, lz) - 0.08, lz);
      g.rotation.y = b.rot || 0;
      const building = b.status === 'building';
      g.scale.setScalar(building ? 0.6 : 1.0);
      g.traverse((o) => { if (o.isMesh) { o.castShadow = shadows; o.receiveShadow = shadows; if (building) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.68; } } });
      bldGroup.add(g);
      buildingsBuilt++;
    }
    // 유닛
    for (const u of terr.units || []) {
      const [lx, lz] = localOfUnit(tlat, tlng, u.x || 0, u.z || 0);
      if (u.kind === 'stickman') {
        const prev = u.mine ? keep.get(u.id) : null;
        if (!prev && (Math.abs(lx) > lim || Math.abs(lz) > lim)) continue;
        keep.delete(u.id);
        if (prev) { removeEntity(prev); const ix = men.indexOf(prev); if (ix >= 0) men.splice(ix, 1); }
        const ent = makeEntity({
          unitId: u.id, pid: u.pid, colorHex: u.colorHex, name: u.name, equip: u.mine ? u.equip : null, role: u.role,
          x: prev ? prev.x : lx, z: prev ? prev.z : lz, isOwn: u.mine, heading: prev ? prev.heading : undefined, stamina: prev ? prev.stamina : 100
        });
        if (prev) { ent.hasInput = prev.hasInput; ent.inputDx = prev.inputDx; ent.inputDy = prev.inputDy; ent.target = prev.target; ent.swimming = prev.swimming; ent.rescued = prev.rescued; }
      } else {
        if (Math.abs(lx) > lim || Math.abs(lz) > lim) continue;
        const v = createVehicle(u.kind, textures.clayNormal, u.colorHex);
        v.group.position.set(lx, Math.max(field.heightAt(lx, lz), field.waterYAt(lx, lz)) - 0.02, lz);
        v.group.scale.setScalar(1.0);
        v.group.rotation.y = (u.id * 1.3) % 6.28;
        v.group.traverse((o) => { if (o.isMesh) { o.castShadow = shadows; o.receiveShadow = shadows; } });
        vehGroup.add(v.group);
        for (const sp of v.spinners) spinners.push(sp);
        vehiclesBuilt++;
      }
    }
    // 남은 keep 중 사라진 유닛(다른 영토로 이동·전투 상실)은 정리
    for (const stale of keep.values()) { removeEntity(stale); const ix = men.indexOf(stale); if (ix >= 0) men.splice(ix, 1); }
    ensureVillagers();
    if (selectedUnitId != null && !men.some((m) => m.unitId === selectedUnitId)) { selectedUnitId = null; selRing.visible = false; }
  }

  // --- 선택 / 조종 ---
  function ownSelected() { return men.find((m) => m.unitId === selectedUnitId && m.isOwn) || null; }
  function selectMan(unitId) {
    selectedUnitId = unitId != null ? unitId : null;
    const ent = men.find((m) => m.unitId === selectedUnitId);
    if (!ent) { selectedUnitId = null; selRing.visible = false; return null; }
    selRing.visible = true;
    return ent;
  }
  function setInput(dx, dy) {
    const ent = ownSelected();
    if (!ent) return false;
    const mag = Math.hypot(dx, dy);
    if (mag > 1) { dx /= mag; dy /= mag; }
    ent.hasInput = mag > 0.05;
    ent.inputDx = dx; ent.inputDy = dy;
    if (ent.hasInput) ent.target = null;
    return true;
  }
  function clearInput() {
    const ent = ownSelected();
    if (ent) { ent.hasInput = false; ent.inputDx = 0; ent.inputDy = 0; }
  }
  function walkTo(x, z) {
    const ent = ownSelected();
    if (!ent) return { ok: false, error: 'no-selection' };
    ent.target = { x: clamp(x, -lim, lim), z: clamp(z, -lim, lim) };
    ent.hasInput = false; ent.inputDx = 0; ent.inputDy = 0;
    return { ok: true, water: field.isWater(ent.target.x, ent.target.z) };
  }
  function stopMove() { const ent = ownSelected(); if (ent) { ent.target = null; ent.hasInput = false; ent.inputDx = 0; ent.inputDy = 0; } }

  function rescue(ent) {
    // 해안 안전 지점(육지) 탐색
    let best = null;
    const step = 0.3;
    for (let r = step; r < 12 && !best; r += step) {
      const n = Math.max(8, Math.floor(r * 6));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const x = ent.x + Math.cos(a) * r, z = ent.z + Math.sin(a) * r;
        if (Math.abs(x) > lim || Math.abs(z) > lim) continue;
        const h = field.heightAt(x, z) - field.waterYAt(x, z);
        if (h > 0.18) { best = { x, z }; break; }
      }
    }
    if (!best) { best = findLandSpot(0, 6, 0.4) || { x: 0, z: 0 }; }
    ent.x = best.x; ent.z = best.z; ent.stamina = RESCUE_STAMINA; ent.target = null; ent.hasInput = false;
    ent.swimming = false; ent.rescued++;
    if (onEvent) onEvent({ type: 'rescue', name: ent.name, unitId: ent.unitId, stamina: ent.stamina });
  }

  // --- 피킹 ---
  function projectToScreen(world) {
    const v = world.clone().project(camera);
    const rect = renderer.domElement.getBoundingClientRect();
    return { x: rect.left + (v.x * 0.5 + 0.5) * rect.width, y: rect.top + (-v.y * 0.5 + 0.5) * rect.height, z: v.z };
  }
  function pickMan(clientX, clientY) {
    let best = null, bestD = Infinity;
    const camPos = camera.position;
    for (const m of men) {
      const feet = m.mesh.root.position.clone();
      const head = feet.clone(); head.y += H * 1.0;
      const pf = projectToScreen(feet), ph = projectToScreen(head);
      if (pf.z > 1 || ph.z > 1) continue;
      if (camPos.distanceTo(feet) > 32) continue;
      const hPx = Math.hypot(ph.x - pf.x, ph.y - pf.y);
      if (hPx < 4) continue;
      const cx = (pf.x + ph.x) / 2, cy = (pf.y + ph.y) / 2;
      const rx = Math.max(11, hPx * 0.24 + 5);
      const ry = Math.max(15, hPx * 0.56 + 5);
      const nd = Math.hypot((clientX - cx) / rx, (clientY - cy) / ry);
      if (nd <= 1 && nd < bestD) { best = m; bestD = nd; }
    }
    return best;
  }
  function pick(clientX, clientY) {
    const man = pickMan(clientX, clientY);
    if (man) return { type: 'man', man };
    const rect = renderer.domElement.getBoundingClientRect();
    const hit = pickTerrain(field, camera, clientX, clientY, rect);
    if (!hit) return null;
    const [lat, lng] = field.toLatLng(hit.x, hit.z);
    return { type: 'ground', ...hit, lat, lng };
  }

  // --- 업데이트 ---
  function update(dt, time) {
    timeUniform.value = time;
    rig.update(dt);
    rig.apply(camera);
    if (water) water.userData.setTime(time);
    for (const ent of men) {
      let moving = false;
      if (ent.isOwn && !ent.deco) {
        let dirX = 0, dirZ = 0;
        if (ent.hasInput && (Math.abs(ent.inputDx) > 0.02 || Math.abs(ent.inputDy) > 0.02)) {
          const azr = rig.az * Math.PI / 180;
          const rightX = Math.cos(azr), rightZ = -Math.sin(azr);
          const fwdX = -Math.sin(azr), fwdZ = -Math.cos(azr);
          dirX = rightX * ent.inputDx + fwdX * (-ent.inputDy);
          dirZ = rightZ * ent.inputDx + fwdZ * (-ent.inputDy);
        } else if (ent.target) {
          const dx = ent.target.x - ent.x, dz = ent.target.z - ent.z;
          const d = Math.hypot(dx, dz);
          if (d < 0.1) ent.target = null; else { dirX = dx / d; dirZ = dz / d; }
        }
        const dl = Math.hypot(dirX, dirZ);
        if (dl > 0.01) {
          dirX /= dl; dirZ /= dl; moving = true;
          const inWater = field.isWater(ent.x, ent.z);
          const speed = inWater ? SWIM_SPEED : WALK_SPEED;
          ent.x = clamp(ent.x + dirX * speed * dt, -lim, lim);
          ent.z = clamp(ent.z + dirZ * speed * dt, -lim, lim);
          ent.headingTarget = Math.atan2(dirX, dirZ);
        }
        const hNow = field.heightAt(ent.x, ent.z), wyNow = field.waterYAt(ent.x, ent.z);
        const wasSwim = ent.swimming;
        ent.swimming = hNow < wyNow + 0.02;
        if (ent.swimming) {
          ent.stamina = Math.max(0, ent.stamina - SWIM_DRAIN * dt);
          if (ent.stamina <= 0) rescue(ent);
        } else {
          ent.stamina = Math.min(100, ent.stamina + STAMINA_REGEN * dt);
        }
        if (!wasSwim && ent.swimming && onEvent) onEvent({ type: 'swim-start', unitId: ent.unitId });
      }
      // 자세/위치
      const h = field.heightAt(ent.x, ent.z), wy = field.waterYAt(ent.x, ent.z);
      const swimT = ent.swimming ? 1 : 0;
      ent.swimBlend += (swimT - ent.swimBlend) * Math.min(1, dt * 8);
      ent.walkBlend += ((moving ? 1 : 0) - ent.walkBlend) * Math.min(1, dt * 9);
      if (moving) ent.phase += dt * (ent.swimming ? 6.8 : 10.5); else ent.phase += dt * 1.3;
      if (ent.headingTarget != null && moving) {
        let d = ent.headingTarget - ent.heading;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        ent.heading += d * Math.min(1, dt * 11);
      }
      const floatY = ent.swimming ? Math.max(h, wy - 0.42 + Math.sin(time * 3 + ent.seed * 6) * 0.03) : h;
      ent.y = floatY; ent.walking = moving;
      ent.mesh.root.position.set(ent.x, floatY, ent.z);
      ent.mesh.root.rotation.set(-1.12 * ent.swimBlend, ent.heading, 0);
      poseStickman(ent.mesh, { walk: ent.walkBlend, phase: ent.phase, t: time, seed: ent.seed, swim: ent.swimBlend });
    }
    // 선택한 내 졸라맨이 멀어지면 카메라가 부드럽게 따라간다
    {
      const selF = men.find((m) => m.unitId === selectedUnitId && m.isOwn && !m.deco);
      if (selF && (selF.hasInput || selF.target) && !rig.tween) {
        const dxf = selF.x - rig.focus.x, dzf = selF.z - rig.focus.z;
        if (Math.hypot(dxf, dzf) > 2.2) {
          const k = Math.min(1, dt * 3.2);
          rig.focus.x = clamp(rig.focus.x + dxf * k, -14, 14);
          rig.focus.z = clamp(rig.focus.z + dzf * k, -14, 14);
        }
      }
    }
    // 선택 링: 발밑에 작고 슬림하게
    const sel = men.find((m) => m.unitId === selectedUnitId);
    if (sel) {
      selRing.visible = true;
      selRing.position.set(sel.x, Math.max(field.heightAt(sel.x, sel.z), field.waterYAt(sel.x, sel.z)) + 0.035, sel.z);
      selRing.scale.setScalar(1 + Math.sin(time * 4) * 0.05);
    } else selRing.visible = false;
    updatePlanes(dt, time);
    clouds.update(dt, time);
    for (const sp of spinners) sp.obj.rotation[sp.axis] += dt * sp.speed;
  }

  // --- 화면 위 샘플 지점(테스트/힌트용) ---
  let probeCache = { t: 0, water: undefined, land: undefined };
  function probeCached(kind) {
    const now = performance.now();
    if (now - probeCache.t > 500) probeCache = { t: now, water: undefined, land: undefined };
    if (probeCache[kind] === undefined) probeCache[kind] = probe(kind);
    return probeCache[kind];
  }
  function getControl() {
    const sel = ownSelected();
    if (!sel) return null;
    return { unitId: sel.unitId, stamina: Math.round(sel.stamina), maxStamina: 100, swimming: sel.swimming, walking: sel.walking, rescued: sel.rescued, inWater: field.isWater(sel.x, sel.z), x: Math.round(sel.x * 100) / 100, z: Math.round(sel.z * 100) / 100 };
  }
  function probe(kind) {
    const rect = renderer.domElement.getBoundingClientRect();
    const sel = men.find((m) => m.unitId === selectedUnitId) || men.find((m) => m.isOwn) || null;
    let best = null;
    const scan = kind === 'water' ? [[0.5, 0.45], [0.42, 0.45], [0.58, 0.45], [0.36, 0.5], [0.64, 0.5], [0.5, 0.35], [0.42, 0.35], [0.58, 0.35]] : [[0.5, 0.5], [0.42, 0.5], [0.58, 0.5], [0.36, 0.46], [0.64, 0.46], [0.5, 0.4], [0.42, 0.58], [0.58, 0.58], [0.5, 0.62]];
    for (const [fx, fy] of scan) {
      const x = rect.left + rect.width * fx, y = rect.top + rect.height * fy;
      const hit = pickTerrain(field, camera, x, y, rect);
      if (!hit) continue;
      const distSel = sel ? Math.hypot(hit.x - sel.x, hit.z - sel.z) : (kind === 'land' ? 3 : 99);
      if (kind === 'water' && hit.water) return { x: Math.round(x), y: Math.round(y), wx: hit.x, wz: hit.z, dist: distSel };
      if (kind === 'land' && !hit.water && distSel > 1.4 && distSel < 5) { if (!best || Math.abs(distSel - 2.6) < Math.abs(best.dist - 2.6)) best = { x: Math.round(x), y: Math.round(y), wx: hit.x, wz: hit.z, dist: distSel }; }
    }
    return best;
  }

  function getState() {
    const rect = renderer.domElement.getBoundingClientRect();
    const sel = ownSelected();
    return {
      anchor: { lat: lat0, lng: lng0 },
      H, gridN: N, vertices: (N + 1) * (N + 1),
      seaFraction: Math.round(field.stats.seaFrac * 100) / 100,
      biome: field.biomeClass, island: field.island,
      water: hasWater,
      trees: trees.count, rocks: rockCount, grass: grassCount,
      buildings: buildingsBuilt, vehicles: vehiclesBuilt, planes: planes.length, clouds: 4,
      villagers: men.filter((m) => m.deco).length,
      territory: currentTerritory ? currentTerritory.code : null,
      owner: currentTerritory && currentTerritory.owner ? currentTerritory.owner.pid : null,
      men: men.map((m) => {
        const scr = projectToScreen(new THREE.Vector3(m.x, m.y + 0.5, m.z));
        return {
          unitId: m.unitId != null ? m.unitId : null, pid: m.pid || null, name: m.name, colorHex: m.colorHex, mine: m.isOwn, deco: m.deco,
          x: Math.round(m.x * 100) / 100, z: Math.round(m.z * 100) / 100, y: Math.round(m.y * 100) / 100,
          lat: field.toLatLng(m.x, m.z)[0], lng: field.toLatLng(m.x, m.z)[1],
          walking: m.walking, swimming: m.swimming, screen: { x: Math.round(scr.x), y: Math.round(scr.y) }
        };
      }),
      selectedUnit: selectedUnitId,
      control: sel ? {
        unitId: sel.unitId, stamina: Math.round(sel.stamina), maxStamina: 100, swimming: sel.swimming, walking: sel.walking,
        rescued: sel.rescued, inWater: field.isWater(sel.x, sel.z), x: Math.round(sel.x * 100) / 100, z: Math.round(sel.z * 100) / 100
      } : null,
      camera: { dist: Math.round(rig.dist * 100) / 100, az: Math.round(rig.az * 10) / 10, el: Math.round(rig.el * 10) / 10, fx: Math.round(rig.focus.x * 100) / 100, fz: Math.round(rig.focus.z * 100) / 100 },
      probe: { water: hasWater ? probeCached('water') : null, land: probeCached('land') },
      canvas: { w: Math.round(rect.width), h: Math.round(rect.height) },
      custom: true,
      usesGlobalGlobeTexture: false
    };
  }

  function unitLocalToServer(unitId) {
    const m = men.find((x) => x.unitId === unitId);
    if (!m || !currentTerritory) return null;
    const [ux, uz] = localBackToUnit(currentTerritory.lat, currentTerritory.lng, m.x, m.z);
    return { unitId, x: Math.round(ux * 100) / 100, z: Math.round(uz * 100) / 100, heading: Math.round(m.heading * 100) / 100 };
  }

  function dispose() {
    rig.dispose();
    scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) { if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose()); else o.material.dispose(); }
    });
    clouds.dispose();
    mottle.dispose(); sculpt.dispose();
  }

  return {
    kind: 'mini', scene, camera, rig, field, terrain, water, selRing, marker, men, planes, trees,
    H, halfSize, anchor: { lat: lat0, lng: lng0 },
    DEFAULT_POSE, INTRO_POSE,
    setMarker, pick, pickMan, selectMan, setInput, clearInput, walkTo, stopMove, getControl,
    update, getState, applyState, unitLocalToServer, dispose, ensureVillagers,
    get selectedUnit() { return selectedUnitId; }
  };
}
