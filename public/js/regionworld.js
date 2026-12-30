// EARTH DOMINION — 2차 확대: 재구성된 지역 클레이 월드 (광역 전장 스케일)
// 세계 전체 지구 텍스처를 확대해 쓰지 않는다. 진입 지점의 실제 지형/바이옴 데이터를 샘플링해
// 그 지역 전용의 고해상도 3D 클레이 지형을 새로 빚는다.
import * as THREE from 'three';
import { mulberry32 } from './noise.js';
import {
  createTerrainField, buildTerrainGeometry, buildSkirtGeometry, tintGeometryByOwner, smoothstep
} from './terrainfield.js';
import {
  createSkyDome, createWater, createClayClouds, pickTerrain, createOrbitRig, addSway, makeMarkerTexture
} from './worldkit.js';
import { createStickman, poseStickman, createTreeGeometries, createAirplane, PLAYER_COLORS } from './figures.js';
import { createBuildingMesh, createVehicle, attachGear } from './models.js';

export const REGION_H = 2.6;          // 2차 월드의 졸라맨 키 (월드 크기 120 기준)
export const REGION_HALF_DEG = 4.2;   // 진입 지점 주변 반경(위도 도)
const CURV = 0.0009;
const RELIEF_MAX = 15;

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
  const N = quality === 'high' ? 256 : quality === 'mid' ? 192 : 144;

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
  const shadows = quality === 'high';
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

  // --- 졸라맨(유닛) & 마을 사람 ---
  const menGroup = new THREE.Group(); scene.add(menGroup);
  const bldGroup = new THREE.Group(); scene.add(bldGroup);
  const vehGroup = new THREE.Group(); scene.add(vehGroup);
  const men = [];
  let buildingsBuilt = 0, vehiclesBuilt = 0;

  // 유닛 좌표(영토 중심 기준 H=1 단위) ↔ 위경도
  const DEG_PER_UNIT = 1.1 / 48; // 3차 미니 월드 1유닛 ≈ 2.55km
  function unitGeo(tlat, tlng, ux, uz) {
    return [tlat - uz * DEG_PER_UNIT, tlng + ux * DEG_PER_UNIT / Math.max(0.25, Math.cos(tlat * Math.PI / 180))];
  }
  function localOfGeo(lat, lng) { return field.fromLatLng(lat, lng); }

  const rnd = mulberry32(seed + 77);
  function findLandSpot(minR, maxR, cx = 0, cz = 0, needAbove = 1.2) {
    for (let i = 0; i < 260; i++) {
      const a = rnd() * Math.PI * 2, r = minR + Math.sqrt(rnd()) * (maxR - minR);
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      const h = field.heightAt(x, z) - field.waterYAt(x, z);
      if (h > needAbove && Math.abs(x) < halfSize * 0.88 && Math.abs(z) < halfSize * 0.88) return { x, z, h };
    }
    return null;
  }
  function addStickman({ colorHex, equip, x, z, name, unitId = null, pid = null, isOwn = false, role = 'idle', deco = false }) {
    const mesh = createStickman({ colorHex, clayNormal: textures.clayNormal, unitHeight: H });
    if (equip) attachGear(mesh, equip, textures.clayNormal);
    const y = Math.max(field.heightAt(x, z), field.waterYAt(x, z));
    mesh.root.position.set(x, y, z);
    mesh.root.rotation.y = rnd() * Math.PI * 2;
    menGroup.add(mesh.root);
    const ent = { mesh, x, z, name, unitId, pid, isOwn, role, deco, colorHex, equip: equip || {}, seed: rnd(), phase: rnd() * 6.28 };
    men.push(ent);
    return ent;
  }

  // 장식 주민(멀티 컬러 클레이 졸라맨) — 항상 8명 내외로 마을이 살아 있게
  function ensureVillagers() {
    const target = 8;
    let i = 0;
    let guard = 0;
    while (men.length < target && guard++ < 60) {
      const spot = findLandSpot(6, 42, 0, 0, 1.4);
      if (!spot) break;
      const pal = PLAYER_COLORS[(i * 3 + 1) % PLAYER_COLORS.length];
      addStickman({ colorHex: pal.hex, x: spot.x, z: spot.z, name: `${pal.ko} 졸라맨`, deco: true });
      i++;
    }
  }

  // --- 나무 (개수 대폭 축소: 20~30% 수준, 숲 구간에만 듬성듬성) ---
  const timeUniform = { value: 0 };
  let trees = { count: 0, trunk: null, foliage: null };
  {
    const [gx, gy] = [N, N];
    const geos = createTreeGeometries();
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#7a4a2b', roughness: 0.92, normalMap: textures.clayNormal, normalScale: new THREE.Vector2(0.4, 0.4) });
    const foliageMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, normalMap: textures.clayNormal, normalScale: new THREE.Vector2(0.55, 0.55) });
    addSway(trunkMat, timeUniform, 0.028, 1.05, 'rt');
    addSway(foliageMat, timeUniform, 0.05, 1.4, 'rf');
    const count = quality === 'high' ? 360 : quality === 'mid' ? 270 : 190;
    const trunk = new THREE.InstancedMesh(geos.trunk, trunkMat, count);
    const foliage = new THREE.InstancedMesh(geos.foliage, foliageMat, count);
    const dummy = new THREE.Object3D();
    const up = new THREE.Vector3(0, 1, 0);
    const col = new THREE.Color();
    const c = [0, 0, 0];
    let placed = 0, tries = 0;
    // 숲 클러스터: 초록색(숲/초원) 육지에만 듬성듬성
    const clusters = [];
    // 중앙(플레이어가 바라보는 곳) 주변 숲 군락 먼저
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
      if (Math.hypot(x, z) < 11) continue; // 중앙(건물/내 캐릭터) 근처는 비움
      const y = field.heightAt(x, z);
      const hAbove = y - field.waterYAt(x, z);
      if (hAbove < 1.5) continue;
      field.colorAt(x, z, y, 0, 0, c);
      if (!(c[1] > c[0] * 1.04 && c[1] > c[2] + 20)) continue; // 초록 지대만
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

  // --- 비행기 2대 (천천히 궤도 비행, 날개폭 6.5H) ---
  const planes = [];
  {
    const defs = [
      { bodyHex: '#eee7d6', wingHex: '#cf4a2b', accentHex: '#8e2a22', radius: 50, alt: maxH + 14, speed: 0.05, theta: 1.5 },
      { bodyHex: '#d9e5f1', wingHex: '#2f6bdc', accentHex: '#1d3d8c', radius: 42, alt: maxH + 20, speed: 0.04, theta: 2.55 }
    ];
    for (const d of defs) {
      const { group, prop } = createAirplane({ bodyHex: d.bodyHex, wingHex: d.wingHex, accentHex: d.accentHex, clayNormal: textures.clayNormal });
      group.scale.setScalar((5.4 * H) / 1.12);
      scene.add(group);
      planes.push({ ...d, group, prop, phaseOff: rnd() * 6.28 });
    }
  }
  function updatePlanes(dt, time) {
    for (const p of planes) {
      p.theta += dt * p.speed;
      const cx = Math.cos(p.theta) * p.radius, cz = Math.sin(p.theta) * p.radius;
      const tx = -Math.sin(p.theta), tz = Math.cos(p.theta);
      p.group.position.set(cx, p.alt + Math.sin(time * 0.5 + p.phaseOff) * 0.6, cz);
      p.group.rotation.set(0, Math.atan2(tx, tz), 0);
      p.group.rotateZ(0.18 + Math.sin(time * 0.6 + p.phaseOff) * 0.06);
      p.prop.rotation.z += dt * 38;
    }
  }

  // --- 구름 ---
  const clouds = createClayClouds(scene, { count: 6, span: 130, altitude: maxH + 44, scale: 9, seed, wind: 1.1 });

  // --- 선택 표식 & 마커 ---
  const marker = new THREE.Sprite(new THREE.SpriteMaterial({ map: makeMarkerTexture(), transparent: true, depthTest: true, depthWrite: false, toneMapped: false }));
  marker.scale.setScalar(5.2);
  marker.visible = false;
  scene.add(marker);

  // --- 카메라 리그 ---
  const rig = createOrbitRig(renderer.domElement, {
    minDist: 18, maxDist: 135, minEl: 12, maxEl: 80, azSens: 0.2, elSens: 0.14,
    focusY: (x, z) => field.heightAt(x, z), panLimit: 40, autoSpeed: 2.2, lift: 2.2
  });
  const DEFAULT_POSE = { focus: { x: 0, z: 0 }, dist: 78, az: 0, el: 31 };
  const INTRO_POSE = { focus: { x: 0, z: 0 }, dist: 150, az: 16, el: 64 };
  rig.setPose(DEFAULT_POSE);

  // --- 동적 상태 반영 (유닛/건물/차량) ---
  let currentTerritory = null;
  let lastSig = '';
  function clearGroup(g) {
    for (let i = g.children.length - 1; i >= 0; i--) {
      const ch = g.children[i];
      ch.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) { if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose()); else o.material.dispose(); } });
      g.remove(ch);
    }
  }
  function applyState(state) {
    if (!state || !state.ok) return;
    // 앵커를 포함하는 내 영토(또는 가장 가까운 영토) 찾기
    let terr = state.territories.find((t) => t._containsAnchor) || null;
    if (!terr) {
      // 위경도 최근접
      let best = null, bd = 1e9;
      for (const t of state.territories) {
        const d = Math.hypot((t.lat - lat0) * 111, (t.lng - lng0) * Math.cos(lat0 * Math.PI / 180) * 111);
        if (d < bd) { bd = d; best = t; }
      }
      terr = best;
    }
    currentTerritory = terr;
    const sig = terr ? JSON.stringify([terr.code, terr.owner && terr.owner.pid, terr.buildings.map((b) => [b.id, b.type, b.status, Math.round(b.remain)]), terr.units.map((u) => [u.id, u.kind, u.mine, u.colorHex])]) : '';
    if (sig === lastSig) return;
    lastSig = sig;
    // 기존 동적 엔티티 제거 (장식 주민 제외)
    for (let i = men.length - 1; i >= 0; i--) {
      if (men[i].deco) continue;
      menGroup.remove(men[i].mesh.root);
      men.splice(i, 1);
    }
    clearGroup(bldGroup); clearGroup(vehGroup);
    buildingsBuilt = 0; vehiclesBuilt = 0;
    if (!terr) { ensureVillagers(); return; }
    const tlat = terr.lat, tlng = terr.lng;
    // 건물
    for (const b of terr.buildings) {
      if (!b.mine && !terr.owner) continue;
      const g = createBuildingMesh(b.type, textures.clayNormal);
      const [la, lo] = unitGeo(tlat, tlng, b.x, b.z);
      const [lx, lz] = localOfGeo(la, lo);
      g.position.set(lx, field.heightAt(lx, lz) - 0.1, lz);
      g.rotation.y = b.rot || 0;
      const s = H;
      const building = b.status === 'building';
      g.scale.setScalar(building ? s * 0.55 : s);
      if (building) g.traverse((o) => o.material && (o.material.transparent = true, o.material.opacity = 0.72));
      bldGroup.add(g);
      buildingsBuilt++;
    }
    // 유닛
    for (const u of terr.units) {
      const [la, lo] = unitGeo(tlat, tlng, u.x || 0, u.z || 0);
      const [lx, lz] = localOfGeo(la, lo);
      if (Math.abs(lx) > halfSize * 1.05 || Math.abs(lz) > halfSize * 1.05) continue;
      if (u.kind === 'stickman') {
        addStickman({ colorHex: u.colorHex, equip: u.equip, x: lx, z: lz, name: u.name, unitId: u.id, pid: u.pid, isOwn: u.mine });
      } else {
        const v = createVehicle(u.kind, textures.clayNormal, u.colorHex);
        v.group.position.set(lx, field.heightAt(lx, lz) - 0.05, lz);
        v.group.scale.setScalar(H * 0.92);
        v.group.rotation.y = (u.id * 1.7) % 6.28;
        vehGroup.add(v.group);
        vehiclesBuilt++;
      }
    }
    ensureVillagers();
  }

  // --- 마커 ---
  function setMarker(x, z) {
    if (x == null) { marker.visible = false; return; }
    marker.position.set(x, field.heightAt(x, z) + 2.5, z);
    marker.visible = true;
  }

  // --- 피킹 ---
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

  function update(dt, time) {
    timeUniform.value = time;
    rig.update(dt);
    rig.apply(camera);
    if (water) water.userData.setTime(time);
    for (const m of men) poseStickman(m.mesh, { walk: 0, phase: m.phase + time * 0.8, t: time, seed: m.seed });
    updatePlanes(dt, time);
    clouds.update(dt, time);
  }

  function getState() {
    return {
      anchor: { lat: lat0, lng: lng0 },
      gridN: N, vertices: (N + 1) * (N + 1),
      seaFraction: Math.round(field.stats.seaFrac * 100) / 100,
      biome: field.biomeClass,
      water: hasWater,
      trees: trees.count,
      men: men.filter((m) => !m.deco).length,
      villagers: men.filter((m) => m.deco).length,
      menColors: [...new Set(men.map((m) => m.colorHex))].length,
      buildings: buildingsBuilt,
      vehicles: vehiclesBuilt,
      planes: planes.length,
      territory: currentTerritory ? currentTerritory.code : null,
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
    kind: 'region', scene, camera, rig, field, terrain, water, marker, men, planes, trees, sky: null,
    H, halfSize, anchor: { lat: lat0, lng: lng0 },
    DEFAULT_POSE, INTRO_POSE,
    setMarker, pick, update, getState, applyState, setOwnerTint, dispose, ensureVillagers
  };
}
