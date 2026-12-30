// EARTH DOMINION v2.1.0 — 3차 확대: 재구성된 초근접 클레이 미니어처 월드
// 인간 키 = 1.0 단위. 땅바닥 점토 손자국·잔디·모래·바위·언덕·해안 물결,
// 실제로 채집 가능한 3D 자원 노드(나무·광맥·채석장·농지·유정)와
// 실제 플레이어의 인간·건물·차량·선박·항공기만 렌더링한다 (가짜 주민·장식 비행기 없음).
// 인간은 자원 노드까지 걸어가 채집하고(도끼질/곡괭이질) 자원을 들고 기지로 돌아와 납품한다.
import * as THREE from 'three';
import { mulberry32 } from './noise.js';
import { createTerrainField, buildTerrainGeometry, tintGeometryByOwner, smoothstep } from './terrainfield.js';
import {
  createSkyDome, createWater, createClayClouds, pickTerrain, createOrbitRig, addSway, makeMarkerTexture, makeLabelSprite, makeLabelTexture
} from './worldkit.js';
import { createStickman, poseStickman, createTreeGeometries, createAirplane } from './figures.js';
import { createBuildingMesh, createVehicle, attachGear, createResourceNode, createScaffold, createTool, createCarry } from './models.js';
import { RES_KO, RES_COLOR, AIR_KINDS, NAVAL_KINDS, ACTIVITY_KO } from './labels.js';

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
const lerp = (a, b, k) => a + (b - a) * k;
function fmtSec(s) {
  s = Math.max(0, Math.ceil(s));
  if (s < 60) return `${s}초`;
  return `${Math.floor(s / 60)}분 ${s % 60}초`;
}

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
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const N = quality === 'low' ? 192 : quality === 'mid' ? 256 : 320;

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
  const shadows = quality !== 'low';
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

  // --- 나무 (숲 구간의 지형 장식) ---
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
      if (Math.hypot(x, z) < 2.6) continue;
      const y = field.heightAt(x, z);
      if (y - field.waterYAt(x, z) < 0.6) continue;
      field.colorAt(x, z, y, 0, 0, c);
      if (!(c[1] > c[0] * 0.98 && c[1] > c[2] + 12)) continue;
      const h = (2.2 + rnd() * 1.7) * H;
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

  // --- 구름 (하늘 장식, 비행기 아님) ---
  const clouds = createClayClouds(scene, { count: 4, span: 34, altitude: maxH + 12, scale: 2.7, seed, wind: 0.5 });

  // --- 선택 링 (반지름 0.40H) ---
  const selRing = new THREE.Mesh(
    new THREE.RingGeometry(0.34, 0.40, 40),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false, toneMapped: false })
  );
  selRing.rotation.x = -Math.PI / 2;
  selRing.visible = false;
  selRing.renderOrder = 3;
  scene.add(selRing);
  // v2.2.0 — 다중 선택 링 풀 (selRing = 첫 번째 링)
  const selRings = [selRing];
  for (let i = 1; i < 8; i++) {
    const r = new THREE.Mesh(
      new THREE.RingGeometry(0.34, 0.40, 40),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false, toneMapped: false })
    );
    r.rotation.x = -Math.PI / 2; r.visible = false; r.renderOrder = 3; scene.add(r); selRings.push(r);
  }
  const ghostGroup = new THREE.Group(); scene.add(ghostGroup);
  let ghostState = null;
  const movingGroup = new THREE.Group(); scene.add(movingGroup);
  let movingEnts = [];

  const nodeRing = new THREE.Mesh(
    new THREE.RingGeometry(0.72, 0.84, 44),
    new THREE.MeshBasicMaterial({ color: 0xffd24a, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false, toneMapped: false })
  );
  nodeRing.rotation.x = -Math.PI / 2;
  nodeRing.visible = false;
  nodeRing.renderOrder = 3;
  scene.add(nodeRing);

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
    focusY: (x, z) => Math.max(field.heightAt(x, z), field.waterYAt(x, z)) + 0.45, panLimit: 14, autoSpeed: 3.5, lift: 0.0,
    panOneFinger: true
  });
  const DEFAULT_POSE = { focus: { x: 0, z: 0 }, dist: 9.2, az: 0, el: 18 };
  const INTRO_POSE = { focus: { x: 0, z: 0 }, dist: 30, az: 8, el: 56 };
  rig.setPose(DEFAULT_POSE);

  // --- 그룹 ---
  const menGroup = new THREE.Group(); scene.add(menGroup);
  const bldGroup = new THREE.Group(); scene.add(bldGroup);
  const vehGroup = new THREE.Group(); scene.add(vehGroup);
  const nodeGroup = new THREE.Group(); scene.add(nodeGroup);
  const airGroup = new THREE.Group(); scene.add(airGroup);
  const spinners = [];
  const men = [];              // 인간 엔티티 (실제 유닛만)
  const entByUnit = new Map();
  const bldEntries = new Map();
  const nodes = [];            // 채집 가능한 3D 자원 노드
  const airPlanes = [];        // 실제로 제작된 항공기만
  let selectedUnitId = null;
  const selectedUnits = new Set();
  let selectedNodeId = null;
  let buildingsBuilt = 0, vehiclesBuilt = 0;
  let currentTerritory = null;
  let stateTimeScale = 1;
  let nodeSig = '', vehSig = '';

  // ===========================================================================
  // 3D 자원 노드
  // ===========================================================================
  function clearGroup(g, disposeGeo = true, disposeMat = false) {
    for (let i = g.children.length - 1; i >= 0; i--) {
      const ch = g.children[i];
      if (disposeGeo) ch.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (disposeMat && o.material && o.material.isSpriteMaterial !== true && o.material.userData && o.material.userData._own) o.material.dispose(); });
      g.remove(ch);
    }
  }
  function nearestLandLocal(x, z, maxR = 5, need = 0.28) {
    if (!field.isWater(x, z) && field.heightAt(x, z) - field.waterYAt(x, z) > need) return { x, z };
    let best = null, bd = 1e9;
    for (let r = 0.25; r <= maxR; r += 0.25) {
      for (let a = 0; a < 16; a++) {
        const ax = x + Math.cos(a * Math.PI / 8) * r, az = z + Math.sin(a * Math.PI / 8) * r;
        if (Math.abs(ax) > lim || Math.abs(az) > lim) continue;
        if (field.isWater(ax, az)) continue;
        const h = field.heightAt(ax, az) - field.waterYAt(ax, az);
        if (h <= need) continue;
        const penalty = (need - h) + r * 0.02;
        if (penalty < bd) { bd = penalty; best = { x: ax, z: az, r }; }
        break;
      }
      if (best && best.r <= r) break;
    }
    if (best) return { x: best.x, z: best.z };
    return { x: 0, z: 0 };
  }
  function buildNodes(terr) {
    clearGroup(nodeGroup);
    nodes.length = 0;
    selectedNodeId = null;
    nodeRing.visible = false;
    if (!terr) return;
    const tlat = terr.lat, tlng = terr.lng;
    const list = terr.nodes || [];
    for (const n of list) {
      const [lx, lz] = localOfUnit(tlat, tlng, n.x, n.z);
      // v2.2.0 — 현재 3차 창(앵커 주변) 밖의 구역 자원은 이 창에 그리지 않는다 (다른 구역은 그 구역 중심으로 이동해 확인)
      if (Math.abs(lx) > halfSize * 0.93 || Math.abs(lz) > halfSize * 0.93) continue;
      const p = nearestLandLocal(clamp(lx, -lim, lim), clamp(lz, -lim, lim), 5, 0.28);
      const y = Math.max(field.heightAt(p.x, p.z), field.waterYAt(p.x, p.z));
      const g = createResourceNode(n.res, n.kind, textures.clayNormal);
      g.position.set(p.x, y - 0.3 + 0.28, p.z);
      g.rotation.y = (n.idx * 1.3) % 6.28;
      g.scale.setScalar(H * 0.92);
      g.traverse((o) => { if (o.isMesh) { o.castShadow = shadows; o.receiveShadow = shadows; } });
      nodeGroup.add(g);
      const label = makeLabelSprite(`${RES_KO[n.res] || n.res}`, { color: '#eef3fb', dot: RES_COLOR[n.res] || '#fff', fontSize: 46 }, 0.028);
      label.position.set(p.x, y + 1.95 + (n.idx % 3) * 0.14, p.z);
      nodeGroup.add(label);
      nodes.push({ ...n, lx: p.x, lz: p.z, y, group: g, label, labelText: `${RES_KO[n.res] || n.res}` });
    }
  }
  function pickNode(clientX, clientY) {
    let best = null, bestD = Infinity;
    const camPos = camera.position;
    for (const n of nodes) {
      const base = new THREE.Vector3(n.lx, n.y, n.lz);
      const top = base.clone(); top.y += 1.5;
      const pb = projectToScreen(base), pt = projectToScreen(top);
      if (pb.z > 1 || pt.z > 1) continue;
      if (camPos.distanceTo(base) > 34) continue;
      const hPx = Math.hypot(pt.x - pb.x, pt.y - pb.y);
      const cx = pb.x, cy = (pb.y + pt.y) / 2;
      const rx = Math.max(24, hPx * 0.55 + 14), ry = Math.max(28, hPx * 0.62 + 10);
      const d = Math.hypot((clientX - cx) / rx, (clientY - cy) / ry);
      if (d <= 1 && d < bestD) { best = n; bestD = d; }
    }
    return best;
  }
  function selectNode(nodeId) {
    selectedNodeId = nodeId != null ? nodeId : null;
    const n = nodes.find((x) => x.id === selectedNodeId);
    if (!n) { selectedNodeId = null; nodeRing.visible = false; return null; }
    nodeRing.position.set(n.lx, n.y + 0.04, n.lz);
    nodeRing.visible = true;
    return n;
  }

  // ===========================================================================
  // 인간 엔티티 (실제 유닛만)
  // ===========================================================================
  function makeEntity({ unitId, pid, colorHex, name, equip, role, serverX, serverZ, isOwn, heading, stamina, territory: terrInfo }) {
    const mesh = createStickman({ colorHex, clayNormal: textures.clayNormal, unitHeight: H });
    mesh.root.rotation.order = 'YXZ';
    if (equip) attachGear(mesh, equip, textures.clayNormal);
    const [lx, lz] = localOfUnit(terrInfo.lat, terrInfo.lng, serverX || 0, serverZ || 0);
    const ent = {
      unitId, pid, colorHex, name, role, equip: equip || {}, isOwn: !!isOwn, mesh,
      x: clamp(lx, -lim, lim), z: clamp(lz, -lim, lim), serverLX: clamp(lx, -lim, lim), serverLZ: clamp(lz, -lim, lim),
      localMoveAt: 0, movingKind: 'land', movingName: '',
      y: 0, heading: heading != null ? heading : rnd() * Math.PI * 2, headingTarget: null,
      phase: rnd() * 6.28, seed: rnd(), walking: false, swimming: false, swimBlend: 0, walkBlend: 0, workBlend: 0,
      stamina: stamina != null ? stamina : 100, target: null, hasInput: false, inputDx: 0, inputDy: 0,
      rescued: 0, moving: false, activity: 'idle', activityDot: null,
      gatherSim: null, gatherKey: '', job: null, jobKey: '', returnHome: null,
      tools: {}, toolShown: null, carryMeshes: {}, carryShown: null, label: null, labelText: '', labelDot: '',
      tlat: terrInfo.lat, tlng: terrInfo.lng
    };
    mesh.root.position.set(ent.x, field.heightAt(ent.x, ent.z), ent.z);
    mesh.root.rotation.y = ent.heading;
    menGroup.add(mesh.root);
    men.push(ent);
    entByUnit.set(unitId, ent);
    return ent;
  }
  function removeEntity(ent) {
    menGroup.remove(ent.mesh.root);
    ent.mesh.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    if (ent.label && ent.label.parent) ent.label.parent.remove(ent.label);
    // 도구·운반 메시는 ent.mesh 자식이므로 함께 제거됨
    entByUnit.delete(ent.unitId);
  }
  function setLabel(ent, text, dot) {
    if (ent.labelText === text && ent.labelDot === (dot || '')) return;
    ent.labelText = text; ent.labelDot = dot || '';
    if (ent.label && ent.label.parent) ent.label.parent.remove(ent.label);
    ent.label = null;
    if (!text) return;
    ent.label = makeLabelSprite(text, { color: '#ffffff', dot: dot || null, fontSize: 46, bg: 'rgba(8,12,22,0.86)' }, 0.022);
    scene.add(ent.label);
  }
  function showTool(ent, kind) {
    if (ent.toolShown === kind) return;
    if (ent.toolShown && ent.tools[ent.toolShown]) ent.tools[ent.toolShown].visible = false;
    ent.toolShown = kind || null;
    if (!kind) return;
    if (!ent.tools[kind]) {
      const t = createTool(kind, textures.clayNormal);
      t.position.set(0, -0.30, 0.04);
      t.rotation.set(Math.PI, Math.PI, 0);
      t.scale.setScalar(0.95);
      t.traverse((o) => { if (o.isMesh) o.castShadow = shadows; });
      ent.mesh.armR.add(t);
      ent.tools[kind] = t;
    }
    ent.tools[kind].visible = true;
  }
  function showCarry(ent, res) {
    if (ent.carryShown === res) return;
    if (ent.carryShown && ent.carryMeshes[ent.carryShown]) ent.carryMeshes[ent.carryShown].visible = false;
    ent.carryShown = res || null;
    if (!res) return;
    if (!ent.carryMeshes[res]) {
      const c = createCarry(res, textures.clayNormal);
      c.position.set(0, 0.70, -0.2);
      c.rotation.set(0.25, 0, 0);
      c.scale.setScalar(1.0);
      c.traverse((o) => { if (o.isMesh) o.castShadow = shadows; });
      ent.mesh.body.add(c);
      ent.carryMeshes[res] = c;
    }
    ent.carryMeshes[res].visible = true;
  }

  // ===========================================================================
  // 건물(공사 부지·진행률 포함)
  // ===========================================================================
  function makeProgressSprite() {
    const c = document.createElement('canvas'); c.width = 320; c.height = 104;
    const ctx = c.getContext('2d');
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true, depthWrite: false, toneMapped: false, sizeAttenuation: false }));
    sprite.scale.set(0.24, 0.078, 1);
    sprite.renderOrder = 7;
    return { canvas: c, ctx, tex, sprite, lastDraw: 0, lastText: '' };
  }
  function drawProgress(ps, pct, remainSec) {
    const text = `${Math.round(pct * 100)}% · ${fmtSec(remainSec)}`;
    if (ps.lastText === text) return;
    ps.lastText = text;
    const g = ps.ctx, w = ps.canvas.width, h = ps.canvas.height;
    g.clearRect(0, 0, w, h);
    const r = 16;
    g.beginPath();
    g.moveTo(6 + r, 6); g.lineTo(w - 6 - r, 6); g.quadraticCurveTo(w - 6, 6, w - 6, 6 + r);
    g.lineTo(w - 6, h - 6 - r); g.quadraticCurveTo(w - 6, h - 6, w - 6 - r, h - 6);
    g.lineTo(6 + r, h - 6); g.quadraticCurveTo(6, h - 6, 6, h - 6 - r);
    g.lineTo(6, 6 + r); g.quadraticCurveTo(6, 6, 6 + r, 6); g.closePath();
    g.fillStyle = 'rgba(8,12,22,0.86)'; g.fill();
    g.lineWidth = 3; g.strokeStyle = 'rgba(255,210,74,0.8)'; g.stroke();
    g.fillStyle = '#ffd24a'; g.font = '700 30px "Noto Sans KR", "Noto Sans CJK KR", sans-serif';
    g.textBaseline = 'middle'; g.textAlign = 'left';
    g.fillText('🏗 공사 중', 20, 30);
    g.fillStyle = '#eef3fb'; g.textAlign = 'right';
    g.fillText(text, w - 20, 30);
    // 진행 바
    g.fillStyle = 'rgba(255,255,255,0.16)'; g.fillRect(20, 60, w - 40, 16);
    g.fillStyle = '#ffd24a'; g.fillRect(20, 60, (w - 40) * clamp(pct, 0, 1), 16);
    ps.tex.needsUpdate = true;
  }
  function createBuildingEntry(b, terr) {
    const tlat = terr.lat, tlng = terr.lng;
    const [lx, lz] = localOfUnit(tlat, tlng, b.x, b.z);
    if (Math.abs(lx) > halfSize * 0.95 || Math.abs(lz) > halfSize * 0.95) return null;
    const y = Math.max(field.heightAt(lx, lz), field.waterYAt(lx, lz));
    const entry = { id: b.id, type: b.type, status: b.status, b, remain: b.remain, total: b.total, builderUnit: b.builderUnit, lx, lz, y, rot: b.rot || 0, group: null, site: null, ghost: null, ps: null, solid: null };
    if (b.status === 'building') {
      const site = createScaffold(textures.clayNormal);
      site.position.set(lx, y - 0.02, lz);
      site.rotation.y = entry.rot;
      site.scale.setScalar(0.96);
      site.traverse((o) => { if (o.isMesh) { o.castShadow = shadows; o.receiveShadow = shadows; } });
      bldGroup.add(site);
      const ghost = createBuildingMesh(b.type, textures.clayNormal);
      ghost.position.set(lx, y - 0.05, lz);
      ghost.rotation.y = entry.rot;
      ghost.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.5; o.castShadow = false; o.receiveShadow = shadows; } });
      bldGroup.add(ghost);
      const ps = makeProgressSprite();
      ps.sprite.position.set(lx, y + 2.75, lz);
      bldGroup.add(ps.sprite);
      entry.site = site; entry.ghost = ghost; entry.ps = ps;
      const pct = clamp(1 - b.remain / Math.max(0.01, b.total), 0, 1);
      ghost.scale.setScalar(lerp(0.34, 1.0, pct));
      drawProgress(ps, pct, b.remain);
    } else {
      const g = createBuildingMesh(b.type, textures.clayNormal);
      g.position.set(lx, y - 0.06, lz);
      g.rotation.y = entry.rot;
      g.scale.setScalar(1.0);
      g.traverse((o) => { if (o.isMesh) { o.castShadow = shadows; o.receiveShadow = shadows; } });
      bldGroup.add(g);
      entry.solid = g;
    }
    bldEntries.set(b.id, entry);
    return entry;
  }
  function removeBuildingEntry(entry) {
    for (const o of [entry.site, entry.ghost, entry.solid]) {
      if (o) { bldGroup.remove(o); o.traverse((c) => { if (c.geometry) c.geometry.dispose(); }); }
    }
    if (entry.ps) { bldGroup.remove(entry.ps.sprite); entry.ps.tex.dispose(); entry.ps.sprite.material.dispose(); }
    bldEntries.delete(entry.id);
  }
  function updateBuildingEntry(entry, b) {
    entry.b = b; entry.remain = b.remain; entry.total = b.total; entry.builderUnit = b.builderUnit;
    if (entry.status === 'building' && entry.ghost) {
      const pct = clamp(1 - entry.remain / Math.max(0.01, entry.total), 0, 1);
      entry.ghost.scale.setScalar(lerp(0.34, 1.0, pct));
      entry.ghost.traverse((o) => { if (o.isMesh && o.material) o.material.opacity = 0.42 + 0.42 * pct; });
      drawProgress(entry.ps, pct, entry.remain);
    }
  }

  // ===========================================================================
  // 상태 반영 (증분 업데이트)
  // ===========================================================================
  function applyState(state, terrIn) {
    if (!state || !state.ok) return;
    stateTimeScale = Number(state.timeScale) || 1;
    let terr = terrIn || null;
    if (!terr) {
      let best = null, bd = 1e9;
      for (const t of state.territories) {
        const d = Math.hypot((t.lat - lat0) * 111, (t.lng - lng0) * Math.cos(lat0 * Math.PI / 180) * 111);
        if (d < bd) { bd = d; best = t; }
      }
      terr = best;
    }
    const terrChanged = !currentTerritory || !terr || currentTerritory.code !== terr.code || currentTerritory.owner?.pid !== terr.owner?.pid;
    currentTerritory = terr;
    if (!terr) {
      for (let i = men.length - 1; i >= 0; i--) { removeEntity(men[i]); men.splice(i, 1); }
      for (const e of [...bldEntries.values()]) removeBuildingEntry(e);
      buildNodes(null); clearGroup(vehGroup); clearGroup(airGroup); airPlanes.length = 0;
      buildingsBuilt = 0; vehiclesBuilt = 0;
      return;
    }
    const tlat = terr.lat, tlng = terr.lng;

    // --- 자원 노드 ---
    const nids = (terr.nodes || []).map((n) => n.id).join(',');
    const nsig = terr.code + '|' + nids;
    if (nsig !== nodeSig) { nodeSig = nsig; buildNodes(terr); }

    // --- 건물 ---
    const seenB = new Set();
    for (const b of terr.buildings || []) {
      seenB.add(b.id);
      const ex = bldEntries.get(b.id);
      if (!ex || ex.status !== b.status || ex.type !== b.type) {
        if (ex) removeBuildingEntry(ex);
        const ne = createBuildingEntry(b, terr);
        if (!ne) { seenB.delete(b.id); continue; }
      } else updateBuildingEntry(ex, b);
    }
    for (const e of [...bldEntries.values()]) if (!seenB.has(e.id)) removeBuildingEntry(e);
    buildingsBuilt = bldEntries.size;

    // --- 인간 엔티티 ---
    const seenU = new Set();
    const builderJobs = new Map();
    for (const e of bldEntries.values()) if (e.status === 'building' && e.builderUnit != null) builderJobs.set(e.builderUnit, e);
    for (const u of terr.units || []) {
      if (u.kind !== 'stickman') continue;
      seenU.add(u.id);
      const loadoutChanged = (ent) => JSON.stringify(ent.equip || {}) !== JSON.stringify(u.equip || {}) || ent.colorHex !== u.colorHex;
      let ent = entByUnit.get(u.id);
      // v2.2.0 — 현재 3차 창 밖(먼 곳)의 구역에 있는 인간은 이 창에 그리지 않는다
      {
        const [qx, qz] = localOfUnit(tlat, tlng, u.x || 0, u.z || 0);
        if (Math.abs(qx) > halfSize * 0.95 || Math.abs(qz) > halfSize * 0.95) {
          if (ent) { const ix = men.indexOf(ent); if (ix >= 0) men.splice(ix, 1); removeEntity(ent); entByUnit.delete(u.id); }
          seenU.delete(u.id);
          continue;
        }
      }
      if (ent && loadoutChanged(ent)) { removeEntity(ent); men.splice(men.indexOf(ent), 1); entByUnit.delete(u.id); ent = null; }
      if (ent && terrChanged) { const ix = men.indexOf(ent); if (ix >= 0) men.splice(ix, 1); entByUnit.delete(u.id); ent = null; }
      if (!ent) {
        ent = makeEntity({ unitId: u.id, pid: u.pid, colorHex: u.colorHex, name: u.name, equip: u.mine ? u.equip : (u.equip || null), role: u.role, serverX: u.x || 0, serverZ: u.z || 0, isOwn: u.mine, heading: u.heading, territory: terr });
      }
      if (u.mine && !ent.isOwn) ent.isOwn = true;
      ent.role = u.role;
      ent.name = u.name;
      // 서버 위치(유닛 좌표) — v2.2.0: 최근 로컬 이동(조이스틱)이 있으면 오래된 서버 좌표로 덮어쓰지 않는다
      const [slx, slz] = localOfUnit(tlat, tlng, u.x || 0, u.z || 0);
      ent.serverLX = clamp(slx, -lim, lim); ent.serverLZ = clamp(slz, -lim, lim);
      if (u.mine) {
        if (!ent.localMoveAt && !ent.gatherSim && !ent.job) { /* 첫 생성 위치 유지 */ }
        else if (performance.now() - ent.localMoveAt > 2500 && !ent.hasInput && !ent.target && !ent.gatherSim && !ent.job) { ent.x = ent.serverLX; ent.z = ent.serverLZ; }
      }
      // 왕복 채집 시뮬레이션 (서버 스냅샷을 받아 로컬에서 보간)
      if (u.gather) {
        const g = u.gather;
        const key = `${g.nodeId}|${g.phase}|${g.trips}|${g.remain}|${g.t_gather}|${g.t_travel}`;
        if (key !== ent.gatherKey) {
          ent.gatherKey = key;
          const n = nodes.find((x) => x.id === g.nodeId);
          let nodeLocal;
          if (n) nodeLocal = { x: n.lx, z: n.lz };
          else {
            const [nx, nz] = localOfUnit(tlat, tlng, g.x, g.z);
            const p = nearestLandLocal(clamp(nx, -lim, lim), clamp(nz, -lim, lim), 5, 0.28);
            nodeLocal = { x: p.x, z: p.z };
          }
          const [bx, bz] = localOfUnit(tlat, tlng, 0, 0);
          const prev = ent.gatherSim;
          ent.gatherSim = {
            nodeId: g.nodeId, res: g.res, amount: g.amount, phase: g.phase, remain: Math.max(0, g.remain), total: g.total,
            t_travel: Math.max(0.1, g.t_travel), t_gather: Math.max(0.1, g.t_gather), trips: g.trips,
            nodeLocal, baseLocal: { x: clamp(bx, -lim, lim), z: clamp(bz, -lim, lim) },
            // 직전 스냅샷과 같은 사이클이면 위상을 유지하며 이어서 진행
            sameCycle: prev && prev.nodeId === g.nodeId && prev.trips === g.trips
          };
          if (prev && ent.gatherSim.sameCycle) {
            // 남은 시간이 서버 값보다 크게 줄었다면(이미 진행) 최신 서버 값 사용
            ent.gatherSim.remain = Math.max(0, g.remain);
          }
          ent.job = null; ent.jobKey = '';
        }
      } else if (ent.gatherSim) {
        ent.gatherSim = null; ent.gatherKey = '';
        ent.returnHome = null; // v2.2.0 — 작업이 끝나도 강제로 기지로 돌아오지 않는다
      }
      // 건설 담당
      const job = !u.gather && builderJobs.get(u.id);
      if (job) {
        const jk = job.id + ':' + job.lx.toFixed(2) + ':' + job.lz.toFixed(2);
        if (ent.jobKey !== jk) { ent.jobKey = jk; ent.job = { buildingId: job.id, x: job.lx, z: job.lz }; }
      } else if (ent.job) { ent.job = null; ent.jobKey = ''; ent.returnHome = null; }
    }
    for (let i = men.length - 1; i >= 0; i--) {
      const m = men[i];
      if (!seenU.has(m.unitId)) { removeEntity(m); men.splice(i, 1); }
    }

    // --- 차량·선박·항공기 (실제로 제작된 것만) ---
    const vehUnits = (terr.units || []).filter((u) => u.kind !== 'stickman');
    const vsig = terr.code + '|' + vehUnits.map((u) => [u.id, u.kind, u.colorHex].join(',')).join(';');
    if (vsig !== vehSig) {
      vehSig = vsig;
      clearGroup(vehGroup);
      clearGroup(airGroup);
      airPlanes.length = 0;
      spinners.length = 0;
      vehiclesBuilt = 0;
      const [cx, cz] = localOfUnit(tlat, tlng, 0, 0);
      for (const u of vehUnits) {
        if (AIR_KINDS.has(u.kind)) {
          if (airPlanes.length >= 4) continue;
          const { group, prop } = createAirplane({ bodyHex: '#e6edf3', wingHex: u.colorHex || '#cf4a2b', accentHex: '#3b4048', clayNormal: textures.clayNormal });
          group.scale.setScalar((6.2 * H) / 1.12);
          airGroup.add(group);
          airPlanes.push({ group, prop, cx, cz, radius: 12 + airPlanes.length * 3, alt: maxH + 3.4 + airPlanes.length * 1.8, theta: airPlanes.length * 2.1, speed: 0.3 + airPlanes.length * 0.05, phaseOff: airPlanes.length * 1.3 });
          vehiclesBuilt++;
        } else if (NAVAL_KINDS.has(u.kind)) {
          let wx = null, wz = null;
          for (let r = 1.5; r <= 14 && wx == null; r += 1.2) {
            for (let a = 0; a < 16; a++) {
              const ax = cx + Math.cos(a * Math.PI / 8) * r, az = cz + Math.sin(a * Math.PI / 8) * r;
              if (Math.abs(ax) < lim && Math.abs(az) < lim && field.isWater(ax, az) && field.depthAt(ax, az) > 0.15) { wx = ax; wz = az; break; }
            }
          }
          if (wx == null) { wx = cx; wz = cz; }
          const v = createVehicle(u.kind, textures.clayNormal, u.colorHex);
          v.group.position.set(wx, Math.max(field.heightAt(wx, wz), field.waterYAt(wx, wz)) + 0.06, wz);
          v.group.scale.setScalar(0.95);
          v.group.rotation.y = (u.id * 1.3) % 6.28;
          v.group.traverse((o) => { if (o.isMesh) { o.castShadow = shadows; o.receiveShadow = shadows; } });
          vehGroup.add(v.group);
          for (const sp of v.spinners) spinners.push(sp);
          vehiclesBuilt++;
        } else {
          const [lx, lz] = localOfUnit(tlat, tlng, u.x || 0, u.z || 0);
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
    }

    if (selectedUnitId != null && !men.some((m) => m.unitId === selectedUnitId)) { selectedUnitId = null; selRing.visible = false; }
    for (const id of [...selectedUnits]) if (!men.some((m) => m.unitId === id && m.isOwn)) selectedUnits.delete(id);
    if (selectedUnitId == null || !selectedUnits.has(selectedUnitId)) selectedUnitId = [...selectedUnits][0] ?? null;
  }

  // --- 선택 / 조종 (v2.2.0 — 단일/다중 선택 공통, 이동은 조이스틱만) ---
  function ownSelected() { return men.find((m) => m.unitId === selectedUnitId && m.isOwn) || null; }
  function ownSelectedEnts() { return men.filter((m) => m.isOwn && selectedUnits.has(m.unitId)); }
  function selectMan(unitId) {
    selectedUnits.clear();
    selectedUnitId = unitId != null ? unitId : null;
    const ent = men.find((m) => m.unitId === selectedUnitId && !m.deco);
    if (!ent) { selectedUnitId = null; selRing.visible = false; return null; }
    if (ent.isOwn) selectedUnits.add(ent.unitId);
    // 선택 변경 시 이전 선택의 입력 해제
    for (const m of men) if (m.isOwn && !selectedUnits.has(m.unitId)) { m.hasInput = false; m.inputDx = 0; m.inputDy = 0; }
    selRing.visible = true;
    return ent;
  }
  function setSelection(ids) {
    selectedUnits.clear();
    for (const id of ids) { const e = men.find((m) => m.unitId === id && m.isOwn); if (e) selectedUnits.add(id); }
    selectedUnitId = [...selectedUnits][0] ?? null;
    for (const m of men) if (m.isOwn && !selectedUnits.has(m.unitId)) { m.hasInput = false; m.inputDx = 0; m.inputDy = 0; }
    return [...selectedUnits];
  }
  function selectInRect(x0, y0, x1, y1) {
    const ids = [];
    for (const m of men) {
      if (!m.isOwn) continue;
      const scr = projectToScreen(new THREE.Vector3(m.x, m.y + 0.5, m.z));
      if (scr.z > 1) continue;
      if (scr.x >= x0 && scr.x <= x1 && scr.y >= y0 && scr.y <= y1) ids.push(m.unitId);
    }
    return setSelection(ids);
  }
  function cancelWork(ent) {
    if (!ent) return;
    if (ent.gatherSim || ent.job) {
      ent.gatherSim = null; ent.gatherKey = ''; ent.job = null; ent.jobKey = '';
      if (onEvent) onEvent({ type: 'cancel-gather', unitId: ent.unitId });
    }
  }
  function setInput(dx, dy) {
    const ents = ownSelectedEnts();
    if (!ents.length) return false;
    const mag = Math.hypot(dx, dy);
    if (mag > 1) { dx /= mag; dy /= mag; }
    for (const ent of ents) {
      if (mag > 0.05) cancelWork(ent);
      ent.hasInput = mag > 0.05;
      ent.inputDx = dx; ent.inputDy = dy;
      if (ent.hasInput) { ent.target = null; ent.localMoveAt = performance.now(); }
    }
    return true;
  }
  function clearInput() {
    for (const ent of ownSelectedEnts()) { ent.hasInput = false; ent.inputDx = 0; ent.inputDy = 0; }
  }
  function walkTo(x, z) {
    const ents = ownSelectedEnts();
    if (!ents.length) return { ok: false, error: 'no-selection' };
    for (const ent of ents) {
      cancelWork(ent);
      ent.target = { x: clamp(x, -lim, lim), z: clamp(z, -lim, lim) };
      ent.hasInput = false; ent.inputDx = 0; ent.inputDy = 0; ent.localMoveAt = performance.now();
    }
    return { ok: true, water: field.isWater(clamp(x, -lim, lim), clamp(z, -lim, lim)) };
  }
  function stopMove() { for (const ent of ownSelectedEnts()) { ent.target = null; ent.hasInput = false; ent.inputDx = 0; ent.inputDy = 0; } }

  // v2.2.0 — 건물 위치 지정 배치: 반투명 고스트 + 적합(초록)/부적합(빨강) 링
  function clearGhost() {
    for (let i = ghostGroup.children.length - 1; i >= 0; i--) {
      const ch = ghostGroup.children[i];
      ch.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose && o.material.dispose(); });
      ghostGroup.remove(ch);
    }
  }
  function setGhost(g) {
    ghostState = g || null;
    clearGhost();
    if (!g) return;
    const y = Math.max(field.heightAt(g.lx, g.lz), field.waterYAt(g.lx, g.lz));
    const mesh = createBuildingMesh(g.type, textures.clayNormal);
    mesh.position.set(g.lx, y - 0.05, g.lz);
    mesh.scale.setScalar(0.62);
    mesh.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.62; o.material.color = new THREE.Color(g.ok ? '#5be08a' : '#ff5a52'); o.castShadow = false; } });
    ghostGroup.add(mesh);
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.1, 1.28, 44), new THREE.MeshBasicMaterial({ color: g.ok ? 0x5be08a : 0xff5a52, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(g.lx, y + 0.05, g.lz); ring.renderOrder = 4;
    ghostGroup.add(ring);
  }
  function pickGroundOnly(clientX, clientY) {
    const rect = renderer.domElement.getBoundingClientRect();
    const hit = pickTerrain(field, camera, clientX, clientY, rect);
    if (!hit) return null;
    const [lat, lng] = field.toLatLng(hit.x, hit.z);
    return { type: 'ground', ...hit, lat, lng };
  }
  function localToUnit(lx, lz, tlat, tlng) { return localBackToUnit(tlat, tlng, lx, lz); }
  function localOfUnitPub(ux, uz, tlat, tlng) { return localOfUnit(tlat, tlng, ux, uz); }

  function rescue(ent) {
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
    if (!best) {
      for (let i = 0; i < 200 && !best; i++) {
        const a = rnd() * Math.PI * 2, r = 1 + Math.sqrt(rnd()) * 8;
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (field.heightAt(x, z) - field.waterYAt(x, z) > 0.4) best = { x, z };
      }
    }
    if (!best) best = { x: 0, z: 0 };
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
  function pickBuilding(clientX, clientY) {
    let best = null, bestD = 1e9;
    for (const e of bldEntries.values()) {
      const base = new THREE.Vector3(e.lx, e.y, e.lz);
      const top = base.clone(); top.y += 1.7;
      const pb = projectToScreen(base), pt = projectToScreen(top);
      if (pb.z > 1 || pt.z > 1) continue;
      if (camera.position.distanceTo(base) > 34) continue;
      const hPx = Math.hypot(pt.x - pb.x, pt.y - pb.y);
      const cx = pb.x, cy = (pb.y + pt.y) / 2;
      const rx = Math.max(18, hPx * 0.45 + 12), ry = Math.max(18, hPx * 0.62 + 10);
      const d = Math.hypot((clientX - cx) / rx, (clientY - cy) / ry);
      if (d <= 1 && d < bestD) { best = e; bestD = d; }
    }
    return best;
  }
  function pick(clientX, clientY) {
    const man = pickMan(clientX, clientY);
    if (man) return { type: 'man', man };
    const node = pickNode(clientX, clientY);
    if (node) return { type: 'node', node };
    const bld = pickBuilding(clientX, clientY);
    if (bld) return { type: 'building', building: { id: bld.id, type: bld.type, status: bld.status, remain: bld.remain, total: bld.total, b: bld.b } };
    const rect = renderer.domElement.getBoundingClientRect();
    const hit = pickTerrain(field, camera, clientX, clientY, rect);
    if (!hit) return null;
    const [lat, lng] = field.toLatLng(hit.x, hit.z);
    return { type: 'ground', ...hit, lat, lng };
  }

  // --- 업데이트 ---
  const tmpStatus = new Map();
  function update(dt, time) {
    timeUniform.value = time;
    rig.update(dt);
    rig.apply(camera);
    if (water) water.userData.setTime(time);
    const ts = stateTimeScale;

    // 공사 중 건물: 남은 시간을 로컬에서 이어 흘려 진행률을 부드럽게
    for (const e of bldEntries.values()) {
      if (e.status !== 'building' || !e.ps) continue;
      if (e.remain > 0) e.remain = Math.max(0, e.remain - dt * ts);
      const pct = clamp(1 - e.remain / Math.max(0.01, e.total), 0, 1);
      if (e.ghost) {
        e.ghost.scale.setScalar(lerp(0.34, 1.0, pct));
      }
      drawProgress(e.ps, pct, e.remain);
    }

    for (const ent of men) {
      let moving = false, working = false, carryRes = null;
      let px = ent.x, pz = ent.z;
      let act = 'idle';
      if (ent.gatherSim) {
        const g = ent.gatherSim;
        g.remain -= dt * ts;
        let guard = 0;
        while (g.remain <= 0 && guard++ < 16) {
          if (g.phase === 'to_node') { g.phase = 'gather'; g.remain += g.t_gather; }
          else if (g.phase === 'gather') { g.phase = 'return'; g.remain += g.t_travel; }
          else { g.phase = 'to_node'; g.remain += g.t_travel; g.trips += 1; }
        }
        const base = g.baseLocal, node = g.nodeLocal;
        const dxn = node.x - base.x, dzn = node.z - base.z, dn = Math.hypot(dxn, dzn) || 0.0001;
        if (g.phase === 'to_node') {
          const k = clamp(1 - g.remain / g.t_travel, 0, 1);
          px = base.x + dxn * k; pz = base.z + dzn * k;
          moving = k < 0.97; act = moving ? 'to_node' : 'to_node';
          ent.headingTarget = Math.atan2(dxn, dzn);
        } else if (g.phase === 'gather') {
          px = node.x; pz = node.z; working = true; act = 'gather';
          ent.headingTarget = Math.atan2(-dxn, -dzn); // 자원을 향해 (기지 쪽에서 바라보는 방향)
        } else {
          const k = clamp(1 - g.remain / g.t_travel, 0, 1);
          px = node.x - dxn * k; pz = node.z - dzn * k;
          moving = k < 0.97; carryRes = g.res; act = 'return';
          ent.headingTarget = Math.atan2(-dxn, -dzn);
        }
      } else if (ent.job) {
        const dx = ent.job.x - ent.x, dz = ent.job.z - ent.z, d = Math.hypot(dx, dz);
        if (d > 0.22) {
          const sp = Math.min(WALK_SPEED * dt, d);
          ent.x += dx / d * sp; ent.z += dz / d * sp;
          moving = true; act = 'walking'; ent.headingTarget = Math.atan2(dx, dz);
        } else { working = true; act = 'build'; ent.headingTarget = Math.atan2(dx, dz); }
        px = ent.x; pz = ent.z;
      } else if (ent.isOwn) {
        let dirX = 0, dirZ = 0;
        if (ent.returnHome) {
          const dxh = ent.returnHome.x - ent.x, dzh = ent.returnHome.z - ent.z, dh = Math.hypot(dxh, dzh);
          if (dh < 0.18 || ent.hasInput || ent.target) ent.returnHome = null;
          else { dirX = dxh / dh; dirZ = dzh / dh; ent.headingTarget = Math.atan2(dirX, dirZ); }
        }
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
        if (ent.target) ent.returnHome = null;
        const dl = Math.hypot(dirX, dirZ);
        if (dl > 0.01) {
          dirX /= dl; dirZ /= dl; moving = true; act = 'walking';
          if (ent.hasInput || ent.target) ent.localMoveAt = performance.now();
          const inWater = field.isWater(ent.x, ent.z);
          const speed = inWater ? SWIM_SPEED : WALK_SPEED;
          ent.x = clamp(ent.x + dirX * speed * dt, -lim, lim);
          ent.z = clamp(ent.z + dirZ * speed * dt, -lim, lim);
          ent.headingTarget = Math.atan2(dirX, dirZ);
        }
        if (!ent.hasInput && !ent.target && !ent.swimming) {
          // 작업이 끝난 뒤에는 서버 위치(기지)로 부드럽게 복귀
          const dxs = ent.serverLX - ent.x, dzs = ent.serverLZ - ent.z;
          if (Math.hypot(dxs, dzs) > 0.05) {
            // 서버 좌표와 다르면(수동 조종으로 이동한 경우) 그대로 둔다 — setPosition이 갱신됨
            ent.x = ent.x; ent.z = ent.z;
          }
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
        px = ent.x; pz = ent.z;
      } else {
        // 다른 플레이어의 인간: 서버 위치 또는 채집 위상 위치
        px = ent.serverLX; pz = ent.serverLZ;
        if (!ent.job && !ent.gatherSim) { ent.x = px; ent.z = pz; }
      }
      // 위치 반영
      if (ent.gatherSim || ent.job) { ent.x = px; ent.z = pz; }
      else if (!ent.isOwn) { ent.x = px; ent.z = pz; }

      const h = field.heightAt(ent.x, ent.z), wy = field.waterYAt(ent.x, ent.z);
      const swimT = ent.swimming ? 1 : 0;
      ent.swimBlend += (swimT - ent.swimBlend) * Math.min(1, dt * 8);
      ent.walkBlend += ((moving ? 1 : 0) - ent.walkBlend) * Math.min(1, dt * 9);
      ent.workBlend += ((working ? 1 : 0) - ent.workBlend) * Math.min(1, dt * 10);
      if (moving) ent.phase += dt * (ent.swimming ? 6.8 : 10.5);
      else if (working) ent.phase += dt * 6.0;
      else ent.phase += dt * 1.3;
      if (ent.headingTarget != null && (moving || working)) {
        let d = ent.headingTarget - ent.heading;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        ent.heading += d * Math.min(1, dt * 11);
      }
      const floatY = ent.swimming ? Math.max(h, wy - 0.42 + Math.sin(time * 3 + ent.seed * 6) * 0.03) : h;
      ent.y = floatY; ent.walking = moving || false; ent.activity = act; ent.moving = moving;
      ent.mesh.root.position.set(ent.x, floatY, ent.z);
      ent.mesh.root.rotation.set(-1.12 * ent.swimBlend, ent.heading, 0);
      poseStickman(ent.mesh, { walk: ent.walkBlend, phase: ent.phase, t: time, seed: ent.seed, swim: ent.swimBlend, work: ent.workBlend });

      // 도구 · 운반 자원 · 상태 라벨
      if (working && ent.gatherSim) {
        const g = ent.gatherSim;
        const n = nodes.find((x) => x.id === g.nodeId);
        const tool = !n ? 'pickaxe' : n.kind === 'tree' ? 'axe' : n.kind === 'farm' ? 'hoe' : n.kind === 'oilwell' ? 'wrench' : 'pickaxe';
        showTool(ent, tool);
      } else if (working && ent.job) {
        showTool(ent, 'hammer');
      } else showTool(ent, null);
      showCarry(ent, carryRes);
      // 상태 라벨
      let labelText = '', dot = null;
      if (ent.gatherSim) {
        const g = ent.gatherSim;
        if (g.phase === 'to_node') { labelText = `${ACTIVITY_KO.to_node} · ${RES_KO[g.res] || g.res}`; dot = RES_COLOR[g.res]; }
        else if (g.phase === 'gather') { labelText = `${ACTIVITY_KO.gather} · ${RES_KO[g.res] || g.res}`; dot = RES_COLOR[g.res]; }
        else { labelText = `${ACTIVITY_KO.return} · ${RES_KO[g.res] || g.res}`; dot = RES_COLOR[g.res]; }
      } else if (ent.job) {
        labelText = working ? ACTIVITY_KO.build : ACTIVITY_KO.walking; dot = '#ffd24a';
      } else if (ent.isOwn && moving) {
        labelText = '이동 중'; dot = '#8fc0ff';
      }
      setLabel(ent, labelText, dot);
      if (ent.label) ent.label.position.set(ent.x, floatY + 1.5 + Math.sin(time * 2 + ent.seed * 5) * 0.02, ent.z);
    }

    // v2.2.0 — 카메라 자동 추적 제거: 선택하거나 걸어가도 시점은 사용자가 둔 자리에 그대로 머문다.
    // (시점 이동은 사용자의 한 손가락 드론 이동·두 손가락 회전/줌·'시점 초기화' 버튼으로만)
    // 다중 선택 링
    const selEnts = ownSelectedEnts();
    for (let i = 0; i < selRings.length; i++) {
      const r = selRings[i];
      const e = selEnts[i];
      if (e) {
        r.visible = true;
        r.position.set(e.x, Math.max(field.heightAt(e.x, e.z), field.waterYAt(e.x, e.z)) + 0.035, e.z);
        r.scale.setScalar(1 + Math.sin(time * 4) * 0.05);
      } else r.visible = false;
    }
    // 배치 고스트 링 맥동
    if (ghostState) {
      const ring = ghostGroup.children[1];
      if (ring) ring.scale.setScalar(1 + Math.sin(time * 5) * 0.05);
    }
    // 파견 부대(이동 중 인간·선박·항공기) 걷기/이동 모션
    for (const m of movingEnts) {
      if (!m.visible) continue;
      m.phase += dt * (m.route === 'land' ? 10.5 : 4.5);
      if (m.kind === 'stickman') poseStickman(m.mesh, { walk: 1, phase: m.phase, t: time, seed: m.seed });
      else if (m.prop) m.prop.rotation.z += dt * 36;
    }
    if (selectedNodeId != null) {
      const n = nodes.find((x) => x.id === selectedNodeId);
      if (n) { nodeRing.visible = true; nodeRing.scale.setScalar(1 + Math.sin(time * 4) * 0.05); } else nodeRing.visible = false;
    }
    // 실제로 제작된 항공기만 선회
    for (const p of airPlanes) {
      p.theta += dt * p.speed;
      const cx = p.cx + Math.cos(p.theta) * p.radius, cz = p.cz + Math.sin(p.theta) * p.radius;
      const tx = -Math.sin(p.theta), tz = Math.cos(p.theta);
      p.group.position.set(cx, p.alt + Math.sin(time * 0.6 + p.phaseOff) * 0.25, cz);
      p.group.rotation.set(0, Math.atan2(tx, tz), 0);
      p.group.rotateZ(0.2 + Math.sin(time * 0.7 + p.phaseOff) * 0.06);
      p.prop.rotation.z += dt * 30;
    }
    // 먼 노드 라벨은 숨겨 화면을 가리지 않게
    for (const n of nodes) {
      const dcam = Math.hypot(camera.position.x - n.lx, camera.position.z - n.lz);
      n.label.visible = dcam < 26;
    }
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
    return { unitId: sel.unitId, stamina: Math.round(sel.stamina), maxStamina: 100, swimming: sel.swimming, walking: sel.walking, rescued: sel.rescued, inWater: field.isWater(sel.x, sel.z), x: Math.round(sel.x * 100) / 100, z: Math.round(sel.z * 100) / 100, activity: sel.activity, gathering: !!sel.gatherSim, job: !!sel.job };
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
      buildings: buildingsBuilt, vehicles: vehiclesBuilt, planes: airPlanes.length, clouds: 4,
      villagers: 0,
      nodes: nodes.map((n) => {
        const scr = projectToScreen(new THREE.Vector3(n.lx, n.y + 0.5, n.lz));
        return { id: n.id, res: n.res, kind: n.kind, kindKo: n.kindKo, labelText: n.labelText, amount: n.amount, gatherSec: n.gatherSec, x: Math.round(n.x * 100) / 100, z: Math.round(n.z * 100) / 100, lx: Math.round(n.lx * 100) / 100, lz: Math.round(n.lz * 100) / 100, screen: { x: Math.round(scr.x), y: Math.round(scr.y) }, selected: n.id === selectedNodeId };
      }),
      sites: [...bldEntries.values()].filter((e) => e.status === 'building').map((e) => ({ id: e.id, type: e.type, remain: Math.round(e.remain * 10) / 10, total: e.total, pct: Math.round(clamp(1 - e.remain / Math.max(0.01, e.total), 0, 1) * 100), x: Math.round(e.lx * 100) / 100, z: Math.round(e.lz * 100) / 100 })),
      buildingsList: [...bldEntries.values()].map((e) => { const scr = projectToScreen(new THREE.Vector3(e.lx, e.y + 0.6, e.lz)); return { id: e.id, type: e.type, status: e.status, remain: Math.round(e.remain * 10) / 10, total: e.total, pct: Math.round(clamp(1 - e.remain / Math.max(0.01, e.total), 0, 1) * 100), x: Math.round(e.lx * 100) / 100, z: Math.round(e.lz * 100) / 100, screen: { x: Math.round(scr.x), y: Math.round(scr.y) } }; }),
      territory: currentTerritory ? currentTerritory.code : null,
      owner: currentTerritory && currentTerritory.owner ? currentTerritory.owner.pid : null,
      men: men.map((m) => {
        const scr = projectToScreen(new THREE.Vector3(m.x, m.y + 0.5, m.z));
        return {
          unitId: m.unitId != null ? m.unitId : null, pid: m.pid || null, name: m.name, colorHex: m.colorHex, mine: m.isOwn, deco: false,
          role: m.role, activity: m.activity, activityKo: (ACTIVITY_KO[m.activity] || '대기'),
          label: m.labelText || '',
          gather: m.gatherSim ? { nodeId: m.gatherSim.nodeId, res: m.gatherSim.res, phase: m.gatherSim.phase, remain: Math.round(m.gatherSim.remain * 10) / 10, trips: m.gatherSim.trips, carrying: m.gatherSim.phase === 'return' ? m.gatherSim.res : null } : null,
          building: m.job ? m.job.buildingId : null,
          tool: m.toolShown || null,
          x: Math.round(m.x * 100) / 100, z: Math.round(m.z * 100) / 100, y: Math.round(m.y * 100) / 100,
          lat: field.toLatLng(m.x, m.z)[0], lng: field.toLatLng(m.x, m.z)[1],
          walking: m.walking, swimming: m.swimming, screen: { x: Math.round(scr.x), y: Math.round(scr.y) }
        };
      }),
      selectedUnit: selectedUnitId,
      selectedUnits: [...selectedUnits],
      movingUnits: movingEnts.filter((m) => m.visible).length,
      ghost: ghostState ? { type: ghostState.type, x: Math.round(ghostState.lx * 100) / 100, z: Math.round(ghostState.lz * 100) / 100, ok: !!ghostState.ok } : null,
      selectedNode: selectedNodeId,
      timeScale: stateTimeScale,
      control: sel ? {
        unitId: sel.unitId, stamina: Math.round(sel.stamina), maxStamina: 100, swimming: sel.swimming, walking: sel.walking,
        rescued: sel.rescued, inWater: field.isWater(sel.x, sel.z), x: Math.round(sel.x * 100) / 100, z: Math.round(sel.z * 100) / 100,
        activity: sel.activity, gathering: !!sel.gatherSim
      } : null,
      camera: { dist: Math.round(rig.dist * 100) / 100, az: Math.round(rig.az * 10) / 10, el: Math.round(rig.el * 10) / 10, fx: Math.round(rig.focus.x * 100) / 100, fz: Math.round(rig.focus.z * 100) / 100 },
      probe: { water: hasWater ? probeCached('water') : null, land: probeCached('land') },
      canvas: { w: Math.round(rect.width), h: Math.round(rect.height) },
      custom: true,
      usesGlobalGlobeTexture: false
    };
  }

  // v2.2.0 — 파견 부대(이동 중) 표시: 현재 미니 월드 범위 안에 들어오는 지점에 실제 걷는 인간/배/비행기
  function setMovingUnits(list) {
    const want = new Map();
    for (const mu of list || []) {
      const [lx, lz] = field.fromLatLng(mu.lat, mu.lng);
      if (Math.abs(lx) > lim * 1.02 || Math.abs(lz) > lim * 1.02) continue;
      want.set(mu.key, { mu, lx: clamp(lx, -lim, lim), lz: clamp(lz, -lim, lim) });
    }
    // 제거된 것 정리
    for (let i = movingEnts.length - 1; i >= 0; i--) {
      const m = movingEnts[i];
      if (!want.has(m.key)) { movingGroup.remove(m.root); m.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); movingEnts.splice(i, 1); }
    }
    for (const [key, { mu, lx, lz }] of want) {
      let m = movingEnts.find((x) => x.key === key);
      if (!m) {
        let root, mesh = null, prop = null;
        if (mu.route === 'naval') { const v = createVehicle(mu.kind || 'transport_ship', textures.clayNormal, mu.colorHex || '#dc1f1a'); root = v.group; root.scale.setScalar(0.9); prop = null; }
        else if (mu.route === 'air') { const a = createAirplane({ bodyHex: '#e6edf3', wingHex: mu.colorHex || '#dc1f1a', accentHex: '#3b4048', clayNormal: textures.clayNormal }); root = a.group; root.scale.setScalar(5.2 / 1.12); prop = a.prop; }
        else { mesh = createStickman({ colorHex: mu.colorHex || '#dc1f1a', clayNormal: textures.clayNormal, unitHeight: H }); mesh.root.rotation.order = 'YXZ'; root = mesh.root; root.traverse((o) => { if (o.isMesh) o.castShadow = shadows; }); }
        movingGroup.add(root);
        m = { key, root, mesh, prop, phase: rnd() * 6.28, seed: rnd(), visible: false, route: mu.route, kind: mu.kind };
        movingEnts.push(m);
      }
      m.visible = true;
      m.route = mu.route; m.kind = mu.kind;
      const y = Math.max(field.heightAt(lx, lz), field.waterYAt(lx, lz));
      m.root.position.set(lx, y + (mu.route === 'air' ? 3.2 : mu.route === 'naval' ? 0.08 : 0), lz);
      // 진행 방향(대권 방향을 로컬로)
      const [fx, fz] = field.fromLatLng(mu.fromLat, mu.fromLng), [tx, tz] = field.fromLatLng(mu.toLat, mu.toLng);
      const ang = Math.atan2(tx - fx, tz - fz);
      m.root.rotation.y = ang;
    }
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
    kind: 'mini', scene, camera, rig, field, terrain, water, selRing, nodeRing, marker, men, nodes, trees,
    H, halfSize, anchor: { lat: lat0, lng: lng0 },
    DEFAULT_POSE, INTRO_POSE,
    setMarker, pick, pickMan, pickNode, pickBuilding, pickGroundOnly, selectMan, selectNode, setSelection, selectInRect, getSelectedUnits: () => [...selectedUnits], setInput, clearInput, walkTo, stopMove, getControl,
    setGhost, localToUnit, localOfUnit: localOfUnitPub, setMovingUnits,
    update, getState, applyState, unitLocalToServer, dispose,
    get planes() { return airPlanes; },
    get selectedUnit() { return selectedUnitId; },
    get selectedNodeId() { return selectedNodeId; }
  };
}
