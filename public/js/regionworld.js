// EARTH DOMINION v2.1.0 — 2차 확대: 재구성된 지역 클레이 월드 (광역 전장 스케일)
// 세계 전체 지구 텍스처를 확대해 쓰지 않는다. 진입 지점의 실제 지형/바이옴 데이터를 샘플링해
// 그 지역 전용의 고해상도 3D 클레이 지형을 새로 빚는다.
// 실제 플레이어가 소유·건설·제작한 것만 렌더링한다 (가짜 주민·장식 비행기 없음).
import * as THREE from 'three';
import { mulberry32 } from './noise.js';
import {
  createTerrainField, buildTerrainGeometry, buildSkirtGeometry, tintGeometryByOwner, smoothstep
} from './terrainfield.js';
import {
  createSkyDome, createWater, createClayClouds, pickTerrain, createOrbitRig, addSway, makeMarkerTexture, makeLabelSprite
} from './worldkit.js';
import { createStickman, poseStickman, createTreeGeometries, createAirplane } from './figures.js';
import { createBuildingMesh, createVehicle, attachGear, createResourceNode, createScaffold } from './models.js';

export const REGION_H = 2.6;          // 2차 월드의 인간 키 (월드 크기 120 기준)
export const REGION_HALF_DEG = 4.2;   // 진입 지점 주변 반경(위도 도)
const CURV = 0.0009;
const RELIEF_MAX = 15;
const AIR_KINDS = new Set(['fighter', 'transport_plane', 'helicopter', 'scout_drone']);
const NAVAL_KINDS = new Set(['transport_ship', 'destroyer', 'carrier', 'submarine', 'scout_ship']);

function hashAnchor(lat, lng) {
  let h = Math.imul(Math.round(lat * 100) + 9000, 73856093) ^ Math.imul(Math.round(lng * 100) + 18000, 19349663);
  return (h >>> 0) % 100000 + 1;
}

export function buildRegionWorld({ renderer, quality = 'high', anchor, earth, textures, owner = null }) {
  const H = REGION_H;
  const halfSize = 60;
  const lat0 = anchor.lat, lng0 = anchor.lng;
  const halfLat = REGION_HALF_DEG;
  const halfLng = Math.min(30, halfLat / Math.max(0.28, Math.cos(lat0 * Math.PI / 180)));
  const seed = hashAnchor(lat0, lng0);
  const field = createTerrainField(earth.sampler, {
    lat0, lng0, halfLat, halfLng, halfSize, seed, mode: 'region', reliefMax: RELIEF_MAX, curv: CURV
  });
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const N = quality === 'low' ? 160 : quality === 'mid' ? 208 : 288;

  const scene = new THREE.Scene();
  const skyColor = new THREE.Color('#cfe3f5');
  scene.fog = new THREE.Fog(skyColor, 120, 340);
  const camera = new THREE.PerspectiveCamera(42, 1, 0.5, 2600);

  // --- 하늘 ---
  const sunDir = new THREE.Vector3(-0.48, 0.74, 0.46).normalize();
  scene.add(createSkyDome({ radius: 900, top: '#3a72cc', horizon: '#dcebf7', sunDir }));

  // --- 조명 ---
  const hemi = new THREE.HemisphereLight(0xdcebff, 0x6c7a58, 0.72);
  const sun = new THREE.DirectionalLight(0xfff6e6, 2.05);
  sun.position.copy(sunDir).multiplyScalar(160);
  sun.target.position.set(0, 0, 0);
  scene.add(hemi, sun, sun.target);
  scene.add(new THREE.AmbientLight(0xcfe0ff, 0.13));
  const shadows = quality !== 'low';
  if (shadows) {
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    const sc = sun.shadow.camera;
    sc.left = -82; sc.right = 82; sc.top = 82; sc.bottom = -82; sc.near = 20; sc.far = 340;
    sun.shadow.bias = -0.0006;
  }

  // --- 텍스처 (클레이 요철/얼룩) ---
  const mottle = textures.mottle.clone(); mottle.repeat.set(18, 18); mottle.anisotropy = maxAniso; mottle.needsUpdate = true;
  const sculpt = textures.sculptNormal.clone(); sculpt.repeat.set(15, 15); sculpt.anisotropy = maxAniso; sculpt.needsUpdate = true;
  const sculptSkirt = textures.sculptNormal.clone(); sculptSkirt.repeat.set(40, 40); sculptSkirt.anisotropy = maxAniso; sculptSkirt.needsUpdate = true;

  // --- 지형 ---
  const terrainGeo = buildTerrainGeometry(field, N);
  if (owner && owner.hex && owner.inside) tintGeometryByOwner(terrainGeo, field, owner.hex, owner.inside, 0.13);
  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true, map: mottle, normalMap: sculpt, normalScale: new THREE.Vector2(1.0, 1.0),
    roughness: 0.95, metalness: 0
  });
  const terrain = new THREE.Mesh(terrainGeo, terrainMat);
  terrain.receiveShadow = shadows; terrain.name = 'terrain-region';
  scene.add(terrain);

  const skirtGeo = buildSkirtGeometry(field, halfSize, 170, 56);
  const skirtMat = new THREE.MeshStandardMaterial({
    vertexColors: true, map: mottle, normalMap: sculptSkirt, normalScale: new THREE.Vector2(0.8, 0.8),
    roughness: 0.96, metalness: 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1
  });
  const skirt = new THREE.Mesh(skirtGeo, skirtMat);
  skirt.name = 'terrain-region-skirt';
  scene.add(skirt);

  // 높이 범위
  let maxH = 0;
  { const pa = terrainGeo.getAttribute('position'); for (let i = 0; i < pa.count; i += 7) maxH = Math.max(maxH, pa.getY(i)); }
  maxH = Math.max(maxH, 2);

  // --- 바다 ---
  const hasWater = field.hasWater();
  let water = null;
  if (hasWater) {
    water = createWater({
      field, extent: 420, segments: quality === 'high' ? 130 : 90, wavelength: 16, amp: 0.32, speed: 0.8,
      fogColor: '#cfe3f5', fogNear: 130, fogFar: 340
    });
    scene.add(water);
  }

  // --- 그룹 ---
  const menGroup = new THREE.Group(); scene.add(menGroup);
  const bldGroup = new THREE.Group(); scene.add(bldGroup);
  const vehGroup = new THREE.Group(); scene.add(vehGroup);
  const nodeGroup = new THREE.Group(); scene.add(nodeGroup);
  const men = [];
  let buildingsBuilt = 0, vehiclesBuilt = 0, nodesBuilt = 0;
  let planes = [];
  const spinners = [];

  // 유닛 좌표(영토 중심 기준 H=1 단위) ↔ 위경도
  const DEG_PER_UNIT = 1.1 / 48; // 3차 미니 월드 1유닛 ≈ 2.55km
  function unitGeo(tlat, tlng, ux, uz) {
    return [tlat - uz * DEG_PER_UNIT, tlng + ux * DEG_PER_UNIT / Math.max(0.25, Math.cos(tlat * Math.PI / 180))];
  }
  function localOfGeo(lat, lng) { return field.fromLatLng(lat, lng); }
  function localOfUnit(tlat, tlng, ux, uz) {
    const [la, lo] = unitGeo(tlat, tlng, ux, uz);
    return localOfGeo(la, lo);
  }
  const rnd = mulberry32(seed + 77);

  function addStickman({ colorHex, equip, x, z, name, unitId = null, pid = null, isOwn = false, role = 'idle', work = 0, heading, prev = null, restore = false }) {
    const mesh = createStickman({ colorHex, clayNormal: textures.clayNormal, unitHeight: H });
    if (equip) attachGear(mesh, equip, textures.clayNormal);
    let ex = x, ez = z;
    if (restore && prev && isOwn) { ex = prev.x; ez = prev.z; }
    const y = Math.max(field.heightAt(ex, ez), field.waterYAt(ex, ez));
    mesh.root.position.set(ex, y, ez);
    mesh.root.rotation.y = heading != null ? heading : rnd() * Math.PI * 2;
    menGroup.add(mesh.root);
    const ent = { mesh, x: ex, z: ez, serverLX: x, serverLZ: z, name, unitId, pid, isOwn, role, colorHex, equip: equip || {}, seed: rnd(), phase: rnd() * 6.28, work,
      hasInput: restore && prev ? prev.hasInput : false, inputDx: restore && prev ? prev.inputDx : 0, inputDy: restore && prev ? prev.inputDy : 0,
      target: restore && prev ? prev.target : null, walking: false, walkBlend: 0, heading: heading != null ? heading : 0, headingTarget: null,
      localMoveAt: restore && prev ? prev.localMoveAt : 0, tlat: lat0, tlng: lng0 };
    men.push(ent);
    if (!isOwn) { ent.x = x; ent.z = z; }
    return ent;
  }

  // --- 나무 (실제 지형 위 장식용 수목 — 캐릭터/건물/선박/항공기가 아님) ---
  const timeUniform = { value: 0 };
  let trees = { count: 0, trunk: null, foliage: null };
  {
    const geos = createTreeGeometries();
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#7a4a2b', roughness: 0.92, normalMap: textures.clayNormal, normalScale: new THREE.Vector2(0.4, 0.4) });
    const foliageMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, normalMap: textures.clayNormal, normalScale: new THREE.Vector2(0.55, 0.55) });
    addSway(trunkMat, timeUniform, 0.028, 1.05, 'rt');
    addSway(foliageMat, timeUniform, 0.05, 1.4, 'rf');
    const count = quality === 'low' ? 220 : quality === 'mid' ? 300 : 400;
    const trunk = new THREE.InstancedMesh(geos.trunk, trunkMat, count);
    const foliage = new THREE.InstancedMesh(geos.foliage, foliageMat, count);
    const dummy = new THREE.Object3D();
    const up = new THREE.Vector3(0, 1, 0);
    const col = new THREE.Color();
    const c = [0, 0, 0];
    let placed = 0, tries = 0;
    const clusters = [];
    for (let i = 0; i < 140 && clusters.length < 12; i++) {
      const a = rnd() * Math.PI * 2, r = 10 + rnd() * 26;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const h = field.heightAt(x, z) - field.waterYAt(x, z);
      if (h < 1.5) continue;
      field.colorAt(x, z, field.heightAt(x, z), 0, 0, c);
      if (!(c[1] > c[0] * 1.04 && c[1] > c[2] + 20)) continue;
      clusters.push({ x, z, n: 4 + Math.floor(rnd() * 5), rad: 3.5 + rnd() * 4.5 });
    }
    for (let i = 0; i < 120 && clusters.length < 34; i++) {
      const x = (rnd() * 2 - 1) * halfSize * 0.82, z = (rnd() * 2 - 1) * halfSize * 0.82;
      const h = field.heightAt(x, z) - field.waterYAt(x, z);
      if (h < 1.2) continue;
      field.colorAt(x, z, field.heightAt(x, z), 0, 0, c);
      const green = c[1] > c[0] * 1.04 && c[1] > c[2] + 20;
      if (!green) continue;
      clusters.push({ x, z, n: 4 + Math.floor(rnd() * 6), rad: 4 + rnd() * 5.5 });
    }
    while (placed < count && tries++ < 5200) {
      const cl = clusters[Math.floor(rnd() * clusters.length)];
      if (!cl) break;
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * cl.rad;
      const x = cl.x + Math.cos(a) * r, z = cl.z + Math.sin(a) * r;
      if (Math.abs(x) > halfSize * 0.9 || Math.abs(z) > halfSize * 0.9) continue;
      if (Math.hypot(x, z) < 11) continue;
      const y = field.heightAt(x, z);
      const hAbove = y - field.waterYAt(x, z);
      if (hAbove < 1.5) continue;
      field.colorAt(x, z, y, 0, 0, c);
      if (!(c[1] > c[0] * 1.04 && c[1] > c[2] + 20)) continue;
      const h = (2.1 + rnd() * 1.9) * H;
      dummy.position.set(x, y - 0.08, z);
      dummy.quaternion.setFromUnitVectors(up, up);
      dummy.rotation.y = rnd() * Math.PI * 2;
      const w = 0.82 + rnd() * 0.3;
      dummy.scale.set(h * w, h, h * w);
      dummy.updateMatrix();
      trunk.setMatrixAt(placed, dummy.matrix);
      foliage.setMatrixAt(placed, dummy.matrix);
      col.setHSL(0.27 + rnd() * 0.07, 0.42 + rnd() * 0.10, 0.40 + rnd() * 0.10, THREE.SRGBColorSpace);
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
    trees = { count: placed, trunk, foliage };
  }

  // --- 구름 ---
  const clouds = createClayClouds(scene, { count: 6, span: 130, altitude: maxH + 44, scale: 9, seed, wind: 1.1 });

  // --- 선택 표식 & 마커 ---
  const marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeMarkerTexture(), transparent: true, depthTest: true, depthWrite: false, toneMapped: false }));
  marker.scale.setScalar(5.2);
  marker.visible = false;
  scene.add(marker);
  // v2.2.0 — 2차 월드 개체 선택 링(다중 선택 풀) + 파견 부대 이동 그룹
  const selRings = [];
  for (let i = 0; i < 8; i++) {
    const r = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.06, 40), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
    r.rotation.x = -Math.PI / 2; r.visible = false; r.renderOrder = 3; scene.add(r); selRings.push(r);
  }
  const selRing = selRings[0];
  const movingGroup = new THREE.Group(); scene.add(movingGroup);
  let movingEnts = [];
  let selectedUnitId = null;
  const selectedUnits = new Set();

  // --- 카메라 리그 ---
  const rig = createOrbitRig(renderer.domElement, {
    minDist: 18, maxDist: 135, minEl: 12, maxEl: 80, azSens: 0.2, elSens: 0.14,
    focusY: (x, z) => field.heightAt(x, z), panLimit: 40, autoSpeed: 2.2, lift: 2.2,
    panOneFinger: true
  });
  const DEFAULT_POSE = { focus: { x: 0, z: 0 }, dist: 78, az: 0, el: 31 };
  const INTRO_POSE = { focus: { x: 0, z: 0 }, dist: 150, az: 16, el: 64 };
  rig.setPose(DEFAULT_POSE);

  // --- 동적 상태 반영 (실제 소유 영토의 건물·유닛·노드·항공기만) ---
  let currentTerritory = null;
  let lastSig = '';
  function clearGroup(g) {
    for (let i = g.children.length - 1; i >= 0; i--) {
      const ch = g.children[i];
      ch.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) { if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose()); else o.material.dispose(); } });
      g.remove(ch);
    }
  }
  function addLabel(text, color, x, y, z, height, dot) {
    const sp = makeLabelSprite(text, { color: '#eef3fb', dot, fontSize: 44 }, height);
    sp.position.set(x, y, z);
    scene.add(sp);
    return sp;
  }
  function applyState(state) {
    if (!state || !state.ok) return;
    // 앵커 최근접 영토 (소유 정보 표시용)
    let anchorTerr = state.territories.find((t) => t._containsAnchor) || null;
    if (!anchorTerr) {
      let best = null, bd = 1e9;
      for (const t of state.territories) {
        const d = Math.hypot((t.lat - lat0) * 111, (t.lng - lng0) * Math.cos(lat0 * Math.PI / 180) * 111);
        if (d < bd) { bd = d; best = t; }
      }
      anchorTerr = best;
    }
    currentTerritory = anchorTerr;
    // 창 안에 들어오는 소유 영토만 렌더링
    const inWin = [];
    for (const t of state.territories) {
      if (!t.owner) continue;
      const [cx, cz] = field.fromLatLng(t.lat, t.lng);
      if (Math.abs(cx) > halfSize * 1.12 || Math.abs(cz) > halfSize * 1.12) continue;
      inWin.push({ t, cx, cz });
    }
    const sigParts = [anchorTerr ? anchorTerr.code : ''];
    for (const { t, cx, cz } of inWin) {
      sigParts.push([t.code, t.owner.pid,
        t.buildings.map((b) => [b.id, b.type, b.status, Math.ceil(b.remain / 5)]).join(';'),
        (t.units || []).map((u) => [u.id, u.kind, u.mine, u.colorHex, u.role, Math.round((u.x || 0) * 8), Math.round((u.z || 0) * 8), u.gather ? [u.gather.phase, u.gather.res, u.gather.trips].join(',') : ''].join(',')).join(';'),
        (t.nodes || []).length].join('|'));
    }
    const sig = sigParts.join('||');
    if (sig === lastSig) return;
    lastSig = sig;

    // v2.2.0 — 리빌드 중에도 내 인간의 로컬 이동 상태(조이스틱·위치)를 보존
    const prevStates = new Map();
    for (const m of men) if (m.unitId != null) prevStates.set(m.unitId, { x: m.x, z: m.z, hasInput: m.hasInput, inputDx: m.inputDx, inputDy: m.inputDy, target: m.target, localMoveAt: m.localMoveAt, tlat: m.tlat, tlng: m.tlng });
    // 기존 동적 엔티티 제거
    for (let i = men.length - 1; i >= 0; i--) {
      menGroup.remove(men[i].mesh.root);
      men[i].mesh.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
      men.splice(i, 1);
    }
    clearGroup(bldGroup); clearGroup(vehGroup); clearGroup(nodeGroup);
    for (const p of planes) scene.remove(p.group);
    planes = [];
    spinners.length = 0;
    buildingsBuilt = 0; vehiclesBuilt = 0; nodesBuilt = 0;

    for (const { t, cx, cz } of inWin) {
      const tlat = t.lat, tlng = t.lng;
      // 건물 (공사 중이면 부지·비계 + 반투명 골조)
      for (const b of t.buildings || []) {
        const [lx, lz] = localOfUnit(tlat, tlng, b.x, b.z);
        const by = field.heightAt(lx, lz);
        const g = createBuildingMesh(b.type, textures.clayNormal);
        g.position.set(lx, by - 0.1, lz);
        g.rotation.y = b.rot || 0;
        const building = b.status === 'building';
        g.scale.setScalar(building ? H * 0.62 : H);
        if (building) {
          g.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.55; } });
          const sc = createScaffold(textures.clayNormal);
          sc.position.set(lx, by - 0.08, lz);
          sc.rotation.y = b.rot || 0;
          sc.scale.setScalar(H * 0.8);
          sc.traverse((o) => { if (o.isMesh) { o.castShadow = shadows; o.receiveShadow = shadows; } });
          bldGroup.add(sc);
        }
        g.traverse((o) => { if (o.isMesh) { o.castShadow = shadows; o.receiveShadow = shadows; } });
        bldGroup.add(g);
        buildingsBuilt++;
      }
      // 자원 노드
      let ni = 0;
      for (const n of t.nodes || []) {
        const [lx, lz] = localOfUnit(tlat, tlng, n.x, n.z);
        let nx = lx, nz = lz;
        if (field.isWater(nx, nz)) {
          // 물 위면 조금 안쪽/주변 육지로 옮겨 배치
          let found = false;
          for (let r = 0.4; r <= 3.2 && !found; r += 0.4) {
            for (let a = 0; a < 8; a++) {
              const ax = lx + Math.cos(a * Math.PI / 4 + ni) * r, az = lz + Math.sin(a * Math.PI / 4 + ni) * r;
              if (!field.isWater(ax, az) && field.heightAt(ax, az) - field.waterYAt(ax, az) > 0.25) { nx = ax; nz = az; found = true; break; }
            }
          }
        }
        const ng = createResourceNode(n.res, n.kind, textures.clayNormal);
        ng.position.set(nx, Math.max(field.heightAt(nx, nz), field.waterYAt(nx, nz)) - 0.05, nz);
        ng.rotation.y = (ni * 1.7 + n.idx) % 6.28;
        ng.scale.setScalar(H * 0.5);
        ng.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
        nodeGroup.add(ng);
        nodesBuilt++;
        ni++;
      }
      // 유닛
      for (const u of t.units || []) {
        if (u.kind === 'stickman') {
          let ux = u.x || 0, uz = u.z || 0;
          let work = 0;
          if (u.gather && (u.gather.phase === 'gather' || u.gather.phase === 'return')) { ux = u.gather.x; uz = u.gather.z; work = u.gather.phase === 'gather' ? 1 : 0; }
          const [lx, lz] = localOfUnit(tlat, tlng, ux, uz);
          if (Math.abs(lx) > halfSize * 1.05 || Math.abs(lz) > halfSize * 1.05) continue;
          const pv = prevStates.get(u.id);
          const restore = !!(pv && u.mine && pv.tlat === tlat && pv.tlng === tlng);
          const ent = addStickman({ colorHex: u.colorHex, equip: u.mine ? u.equip : (u.equip || null), x: lx, z: lz, name: u.name, unitId: u.id, pid: u.pid, isOwn: u.mine, role: u.role, work, heading: u.heading, prev: pv, restore });
          ent.tlat = tlat; ent.tlng = tlng;
          if (u.mine && restore && performance.now() - (pv.localMoveAt || 0) < 2500) { /* 최근 로컬 이동 우선 */ }
          else if (u.mine && !restore) { ent.x = lx; ent.z = lz; }
        } else if (AIR_KINDS.has(u.kind)) {
          // 실제로 제작된 항공기만 영토 위를 선회
          if (planes.length >= 4) continue;
          const { group, prop } = createAirplane({ bodyHex: '#e6edf3', wingHex: u.colorHex || '#cf4a2b', accentHex: '#3b4048', clayNormal: textures.clayNormal });
          group.scale.setScalar((5.4 * H) / 1.12);
          scene.add(group);
          planes.push({ group, prop, cx, cz, radius: 11 + planes.length * 2.5, alt: Math.max(field.heightAt(cx, cz), 0) + 15 + planes.length * 2, theta: planes.length * 2.1, speed: 0.32 + planes.length * 0.05, phaseOff: planes.length * 1.7 });
          vehiclesBuilt++;
        } else if (NAVAL_KINDS.has(u.kind)) {
          // 실제로 만든 선박만 가장 가까운 바다에 띄운다
          let wx = null, wz = null;
          for (let r = 2; r <= 14 && wx == null; r += 1.5) {
            for (let a = 0; a < 16; a++) {
              const ax = cx + Math.cos(a * Math.PI / 8) * r, az = cz + Math.sin(a * Math.PI / 8) * r;
              if (Math.abs(ax) < halfSize && Math.abs(az) < halfSize && field.isWater(ax, az) && field.depthAt(ax, az) > 0.1) { wx = ax; wz = az; break; }
            }
          }
          if (wx == null) { wx = cx; wz = cz; }
          const v = createVehicle(u.kind, textures.clayNormal, u.colorHex);
          v.group.position.set(wx, Math.max(field.heightAt(wx, wz), field.waterYAt(wx, wz)) - 0.05, wz);
          v.group.scale.setScalar(H * 0.92);
          v.group.rotation.y = (u.id * 1.7) % 6.28;
          v.group.traverse((o) => { if (o.isMesh) { o.castShadow = shadows; o.receiveShadow = shadows; } });
          vehGroup.add(v.group);
          for (const sp of v.spinners) spinners.push(sp);
          vehiclesBuilt++;
        } else {
          const [lx, lz] = localOfUnit(tlat, tlng, u.x || 0, u.z || 0);
          if (Math.abs(lx) > halfSize * 1.05 || Math.abs(lz) > halfSize * 1.05) continue;
          const v = createVehicle(u.kind, textures.clayNormal, u.colorHex);
          v.group.position.set(lx, field.heightAt(lx, lz) - 0.05, lz);
          v.group.scale.setScalar(H * 0.92);
          v.group.rotation.y = (u.id * 1.7) % 6.28;
          v.group.traverse((o) => { if (o.isMesh) { o.castShadow = shadows; o.receiveShadow = shadows; } });
          vehGroup.add(v.group);
          for (const sp of v.spinners) spinners.push(sp);
          vehiclesBuilt++;
        }
      }
    }
  }

  // --- 마커 ---
  function setMarker(x, z) {
    if (x == null) { marker.visible = false; return; }
    marker.position.set(x, field.heightAt(x, z) + 2.5, z);
    marker.visible = true;
  }

  // --- 피킹 ---
  // v2.2.0 — 2차 월드에서도 개별 인간 탭 선택
  function pickMan(clientX, clientY) {
    let best = null, bestD = 1e9;
    const rect = rectProbe();
    for (const m of men) {
      if (m.unitId == null || !m.isOwn) continue;
      const base = m.mesh.root.position.clone();
      const top = base.clone(); top.y += H * 1.15;
      const pb = base.clone().project(camera), pt = top.clone().project(camera);
      if (pb.z > 1 || pt.z > 1) continue;
      const sx = rect.left + (pb.x * 0.5 + 0.5) * rect.width, syB = rect.top + (-pb.y * 0.5 + 0.5) * rect.height, syT = rect.top + (-pt.y * 0.5 + 0.5) * rect.height;
      const hPx = Math.hypot(sx - sx, syT - syB);
      const cx = sx, cy = (syB + syT) / 2;
      const rx = Math.max(16, hPx * 0.55 + 10), ry = Math.max(18, hPx * 0.75 + 8);
      const d = Math.hypot((clientX - cx) / rx, (clientY - cy) / ry);
      if (d <= 1 && d < bestD) { best = m; bestD = d; }
    }
    return best;
  }
  function pick(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    const hit = pickTerrain(field, camera, clientX, clientY, rect);
    if (!hit) return null;
    const [lat, lng] = field.toLatLng(hit.x, hit.z);
    return { ...hit, lat, lng };
  }

  // --- 상태 ---
  const rectProbe = () => renderer.domElement.getBoundingClientRect();
  let probeCache = { t: 0, water: undefined, land: undefined };
  function probeCached(kind) {
    const now = performance.now();
    if (now - probeCache.t > 500) probeCache = { t: now, water: undefined, land: undefined };
    if (probeCache[kind] === undefined) probeCache[kind] = probe(kind);
    return probeCache[kind];
  }
  function probe(kind) {
    const rect = rectProbe();
    for (const fy of [0.5, 0.44, 0.56, 0.38, 0.62]) for (const fx of [0.5, 0.44, 0.56, 0.38, 0.62]) {
      const x = rect.left + rect.width * fx, y = rect.top + rect.height * fy;
      const h = pick(x, y);
      if (!h) continue;
      if (kind === 'water' && h.water) return { x: Math.round(x), y: Math.round(y), wx: h.x, wz: h.z };
      if (kind === 'land' && !h.water && h.y - field.waterYAt(h.x, h.z) > 0.35) return { x: Math.round(x), y: Math.round(y), wx: h.x, wz: h.z };
    }
    return null;
  }

  function updatePlanes(dt, time) {
    for (const p of planes) {
      p.theta += dt * p.speed;
      const x = p.cx + Math.cos(p.theta) * p.radius, z = p.cz + Math.sin(p.theta) * p.radius;
      const tx = -Math.sin(p.theta), tz = Math.cos(p.theta);
      p.group.position.set(x, p.alt + Math.sin(time * 0.5 + p.phaseOff) * 0.6, z);
      p.group.rotation.set(0, Math.atan2(tx, tz), 0);
      p.group.rotateZ(0.18 + Math.sin(time * 0.6 + p.phaseOff) * 0.06);
      p.prop.rotation.z += dt * 38;
    }
  }

  function update(dt, time) {
    timeUniform.value = time;
    rig.update(dt);
    rig.apply(camera);
    if (water) water.userData.setTime(time);
    const RSPEED = 4.2;
    for (const m of men) {
      let moving = false;
      if (m.isOwn) {
        let dirX = 0, dirZ = 0;
        if (m.hasInput && (Math.abs(m.inputDx) > 0.02 || Math.abs(m.inputDy) > 0.02)) {
          const azr = rig.az * Math.PI / 180;
          const rightX = Math.cos(azr), rightZ = -Math.sin(azr);
          const fwdX = -Math.sin(azr), fwdZ = -Math.cos(azr);
          dirX = rightX * m.inputDx + fwdX * (-m.inputDy);
          dirZ = rightZ * m.inputDx + fwdZ * (-m.inputDy);
        } else if (m.target) {
          const dx = m.target.x - m.x, dz = m.target.z - m.z, d = Math.hypot(dx, dz);
          if (d < 0.2) m.target = null; else { dirX = dx / d; dirZ = dz / d; }
        }
        const dl = Math.hypot(dirX, dirZ);
        if (dl > 0.01) {
          dirX /= dl; dirZ /= dl; moving = true;
          if (m.hasInput || m.target) m.localMoveAt = performance.now();
          const lim2 = halfSize * 0.96;
          m.x = Math.max(-lim2, Math.min(lim2, m.x + dirX * RSPEED * dt));
          m.z = Math.max(-lim2, Math.min(lim2, m.z + dirZ * RSPEED * dt));
          m.headingTarget = Math.atan2(dirX, dirZ);
          m.work = 0;
        }
        // 서버 좌표는 최근 로컬 이동이 없을 때만 반영 (오래된 상태로 튕김 방지)
        if (!moving && performance.now() - (m.localMoveAt || 0) > 3000 && !m.hasInput && !m.target) {
          const ddx = m.serverLX - m.x, ddz = m.serverLZ - m.z;
          if (Math.hypot(ddx, ddz) > 0.5 && Math.hypot(ddx, ddz) < 20) { m.x += ddx * Math.min(1, dt * 3); m.z += ddz * Math.min(1, dt * 3); }
        }
      }
      m.walking = moving;
      m.walkBlend += ((moving ? 1 : 0) - m.walkBlend) * Math.min(1, dt * 9);
      if (moving) m.phase += dt * 10.0;
      else m.phase += dt * 1.3;
      if (m.headingTarget != null && moving) {
        let d = m.headingTarget - m.heading;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        m.heading += d * Math.min(1, dt * 11);
      }
      const y = Math.max(field.heightAt(m.x, m.z), field.waterYAt(m.x, m.z));
      m.mesh.root.position.set(m.x, y, m.z);
      m.mesh.root.rotation.y = m.heading;
      poseStickman(m.mesh, { walk: m.walkBlend, phase: m.phase, t: time, seed: m.seed, work: m.work * (1 - m.walkBlend) });
    }
    // 선택 링
    const selEnts = men.filter((m) => m.isOwn && m.unitId != null && selectedUnits.has(m.unitId));
    for (let i = 0; i < selRings.length; i++) {
      const r = selRings[i], e = selEnts[i];
      if (e) { r.visible = true; r.position.set(e.x, Math.max(field.heightAt(e.x, e.z), field.waterYAt(e.x, e.z)) + 0.12, e.z); r.scale.setScalar(1 + Math.sin(time * 4) * 0.05); }
      else r.visible = false;
    }
    // 파견 부대 이동 모션
    for (const mu of movingEnts) {
      if (!mu.visible) continue;
      mu.phase += dt * (mu.route === 'land' ? 10.5 : 4.5);
      if (mu.mesh) poseStickman(mu.mesh, { walk: 1, phase: mu.phase, t: time, seed: mu.seed });
      if (mu.prop) mu.prop.rotation.z += dt * 34;
    }
    updatePlanes(dt, time);
    clouds.update(dt, time);
    for (const sp of spinners) sp.obj.rotation[sp.axis] += dt * sp.speed;
  }

  // --- v2.2.0: 2차 월드 개체 선택 · 조이스틱 이동 ---
  function selectMan(unitId) {
    selectedUnits.clear();
    selectedUnitId = unitId != null ? unitId : null;
    const ent = men.find((m) => m.unitId === selectedUnitId && m.isOwn);
    if (!ent) { selectedUnitId = null; for (const r of selRings) r.visible = false; return null; }
    selectedUnits.add(ent.unitId);
    for (const m of men) if (m.isOwn && !selectedUnits.has(m.unitId)) { m.hasInput = false; m.inputDx = 0; m.inputDy = 0; }
    return ent;
  }
  function setSelection(ids) {
    selectedUnits.clear();
    for (const id of ids) if (men.some((m) => m.unitId === id && m.isOwn)) selectedUnits.add(id);
    selectedUnitId = [...selectedUnits][0] ?? null;
    for (const m of men) if (m.isOwn && !selectedUnits.has(m.unitId)) { m.hasInput = false; m.inputDx = 0; m.inputDy = 0; }
    return [...selectedUnits];
  }
  function selectInRect(x0, y0, x1, y1) {
    const rect = rectProbe();
    const ids = [];
    for (const m of men) {
      if (!m.isOwn || m.unitId == null) continue;
      const feet = m.mesh.root.position.clone();
      const p = feet.clone().project(camera);
      if (p.z > 1) continue;
      const sx = rect.left + (p.x * 0.5 + 0.5) * rect.width, sy = rect.top + (-p.y * 0.5 + 0.5) * rect.height;
      if (sx >= x0 - 8 && sx <= x1 + 8 && sy >= y0 - 26 && sy <= y1 + 14) ids.push(m.unitId);
    }
    return setSelection(ids);
  }
  function getSelectedUnits() { return [...selectedUnits]; }
  function ownSelectedEnt() { return men.find((m) => m.isOwn && m.unitId === selectedUnitId) || null; }
  function setInput(dx, dy) {
    const ents = men.filter((m) => m.isOwn && m.unitId != null && selectedUnits.has(m.unitId));
    if (!ents.length) return false;
    const mag = Math.hypot(dx, dy);
    if (mag > 1) { dx /= mag; dy /= mag; }
    for (const m of ents) { m.hasInput = mag > 0.05; m.inputDx = dx; m.inputDy = dy; if (m.hasInput) { m.target = null; m.localMoveAt = performance.now(); } }
    return true;
  }
  function clearInput() { for (const m of men) if (m.isOwn) { m.hasInput = false; m.inputDx = 0; m.inputDy = 0; } }
  function walkTo(x, z) {
    const ents = men.filter((m) => m.isOwn && m.unitId != null && selectedUnits.has(m.unitId));
    if (!ents.length) return { ok: false, error: 'no-selection' };
    const lim2 = halfSize * 0.96;
    for (const m of ents) { m.target = { x: Math.max(-lim2, Math.min(lim2, x)), z: Math.max(-lim2, Math.min(lim2, z)) }; m.hasInput = false; m.localMoveAt = performance.now(); }
    return { ok: true, water: field.isWater(x, z) };
  }
  function getControl() {
    const e = ownSelectedEnt();
    if (!e) return null;
    return { unitId: srvUnitId(e.unitId), stamina: 100, maxStamina: 100, swimming: false, walking: e.walking, rescued: 0, inWater: false, x: Math.round(e.x * 100) / 100, z: Math.round(e.z * 100) / 100, activity: e.walking ? 'walking' : 'idle', gathering: false, selectedCount: selectedUnits.size };
  }
  function srvUnitId(id) { return id; }
  function localToUnit(lx, lz, tlat, tlng) {
    const [lat, lng] = field.toLatLng(lx, lz);
    const uz = (tlat - lat) / DEG_PER_UNIT;
    const ux = (lng - tlng) * Math.cos(tlat * Math.PI / 180) / DEG_PER_UNIT;
    return [ux, uz];
  }
  function localOfUnitPub(ux, uz, tlat, tlng) { return localOfUnit(tlat, tlng, ux, uz); }
  function unitLocalToServer(unitId) {
    const m = men.find((x) => x.unitId === unitId && x.isOwn);
    if (!m) return null;
    const [ux, uz] = localToUnit(m.x, m.z, m.tlat || lat0, m.tlng || lng0);
    return { unitId, x: Math.round(ux * 100) / 100, z: Math.round(uz * 100) / 100, heading: Math.round(m.heading * 100) / 100 };
  }
  function setMovingUnits(list) {
    const want = new Map();
    for (const mu of list || []) {
      const [lx, lz] = field.fromLatLng(mu.lat, mu.lng);
      if (Math.abs(lx) > halfSize * 1.04 || Math.abs(lz) > halfSize * 1.04) continue;
      want.set(mu.key, { mu, lx, lz });
    }
    for (let i = movingEnts.length - 1; i >= 0; i--) {
      const m = movingEnts[i];
      if (!want.has(m.key)) { movingGroup.remove(m.root); m.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); movingEnts.splice(i, 1); }
    }
    for (const [key, { mu, lx, lz }] of want) {
      let m = movingEnts.find((x) => x.key === key);
      if (!m) {
        let root, mesh = null, prop = null;
        if (mu.route === 'naval') { const v = createVehicle(mu.kind || 'transport_ship', textures.clayNormal, mu.colorHex || '#dc1f1a'); root = v.group; root.scale.setScalar(H * 0.92); }
        else if (mu.route === 'air') { const a = createAirplane({ bodyHex: '#e6edf3', wingHex: mu.colorHex || '#dc1f1a', accentHex: '#3b4048', clayNormal: textures.clayNormal }); root = a.group; root.scale.setScalar((5.4 * H) / 1.12); prop = a.prop; }
        else { mesh = createStickman({ colorHex: mu.colorHex || '#dc1f1a', clayNormal: textures.clayNormal, unitHeight: H }); root = mesh.root; root.traverse((o) => { if (o.isMesh) { o.castShadow = shadows; } }); }
        movingGroup.add(root);
        m = { key, root, mesh, prop, phase: rnd() * 6.28, seed: rnd(), visible: false, route: mu.route };
        movingEnts.push(m);
      }
      m.visible = true; m.route = mu.route;
      const y = Math.max(field.heightAt(lx, lz), field.waterYAt(lx, lz));
      m.root.position.set(lx, y + (mu.route === 'air' ? 18 : mu.route === 'naval' ? 0.1 : 0), lz);
      const [fx, fz] = field.fromLatLng(mu.fromLat, mu.fromLng), [tx, tz] = field.fromLatLng(mu.toLat, mu.toLng);
      m.root.rotation.y = Math.atan2(tx - fx, tz - fz);
    }
  }

  function getState() {
    return {
      anchor: { lat: lat0, lng: lng0 },
      gridN: N, vertices: (N + 1) * (N + 1),
      seaFraction: Math.round(field.stats.seaFrac * 100) / 100,
      biome: field.biomeClass,
      water: hasWater,
      trees: trees.count,
      men: men.length,
      villagers: 0,
      menColors: [...new Set(men.map((m) => m.colorHex))].length,
      buildings: buildingsBuilt,
      vehicles: vehiclesBuilt,
      nodes: nodesBuilt,
      planes: planes.length,
      territory: currentTerritory ? currentTerritory.code : null,
      selectedUnit: selectedUnitId,
      selectedUnits: [...selectedUnits],
      movingUnits: movingEnts.filter((m) => m.visible).length,
      menList: men.map((m) => { const p = m.mesh.root.position.clone(); p.y += H * 0.5; const pr = p.project(camera); const rect = renderer.domElement.getBoundingClientRect(); return { unitId: m.unitId, mine: m.isOwn, x: Math.round(m.x * 100) / 100, z: Math.round(m.z * 100) / 100, screen: { x: Math.round(rect.left + (pr.x * 0.5 + 0.5) * rect.width), y: Math.round(rect.top + (-pr.y * 0.5 + 0.5) * rect.height) } }; }),
      owner: currentTerritory && currentTerritory.owner ? currentTerritory.owner.pid : null,
      camera: { dist: Math.round(rig.dist * 10) / 10, az: Math.round(rig.az * 10) / 10, el: Math.round(rig.el * 10) / 10, fx: Math.round(rig.focus.x * 10) / 10, fz: Math.round(rig.focus.z * 10) / 10 },
      probe: {
        water: hasWater ? probeCached('water') : null,
        land: probeCached('land')
      },
      custom: true,
      usesGlobalGlobeTexture: false
    };
  }

  function setOwnerTint(ownerHex, insideFn) {
    if (!ownerHex || !insideFn) return;
    tintGeometryByOwner(terrainGeo, field, ownerHex, insideFn, 0.13);
  }

  function dispose() {
    rig.dispose();
    scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) { if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose()); else o.material.dispose(); }
    });
    clouds.dispose();
    mottle.dispose(); sculpt.dispose(); sculptSkirt.dispose();
  }

  return {
    kind: 'region', scene, camera, rig, field, terrain, water, marker, men, trees, sky: null, selRing, selRings,
    H, halfSize, anchor: { lat: lat0, lng: lng0 },
    DEFAULT_POSE, INTRO_POSE,
    setMarker, pick, pickMan, update, getState, applyState, setOwnerTint, dispose,
    selectMan, setSelection, selectInRect, getSelectedUnits, setInput, clearInput, walkTo, getControl, localToUnit, localOfUnit: localOfUnitPub, unitLocalToServer, setMovingUnits,
    get planes() { return planes; },
    get selectedUnit() { return selectedUnitId; }
  };
}
