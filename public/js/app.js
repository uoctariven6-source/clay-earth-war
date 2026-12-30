// EARTH DOMINION v2.6.0 — 클라이언트 오케스트레이터
// 4단계 독립 고화질 씬(지구본 → 1차 → 2차 지역 월드 → 3차 미니어처 월드) + 더블 탭 쑥 들어가기 + 축소하기
// + 초기화된 월드(실제 플레이어만) + 왕복 채집(이동→채집→운반→납품) + 느린 건설/제작 대기열
import * as THREE from 'three';
import { createGlobeWorld, latLngToVec3, vec3ToLatLng } from './globe.js';
import { buildRegionWorld, REGION_HALF_DEG } from './regionworld.js';
import { buildMiniWorld } from './miniworld.js';
import { makeSculptNormalTexture, makeMottleTexture } from './claytextures.js';
import { PLAYER_COLORS, makeClayNormalTexture } from './figures.js';
import { easeInOutCubic, easeInCubic, easeOutCubic, easeInOutQuad } from './worldkit.js';
import { RES_KO, RES_COLOR, ACTIVITY_KO } from './labels.js';

const $ = (s) => document.querySelector(s);
const escAttr = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const canvas = $('#globe');
let contextLostCount = 0;
canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); contextLostCount++; window.__ctxLost = contextLostCount; showToastSafe('그래픽 메모리가 부족해 장면을 다시 불러옵니다…', 2500); }, false);
canvas.addEventListener('webglcontextrestored', () => { window.__ctxRestored = (window.__ctxRestored || 0) + 1; recoverAfterContextLoss(); }, false);
// v2.3.0 — 컨텍스트 손실 뒤에는 현재 월드를 새로 빚어 확실히 복구한다(검은 화면 방지)
let recovering = false;
let ctxRecoverTrials = 0;
async function recoverAfterContextLoss() {
  if (recovering || !renderer) return;
  const gl = renderer.getContext();
  if (gl && gl.isContextLost && gl.isContextLost()) return; // 아직 손실 상태 — 복구 이벤트/감시자가 다시 시도한다
  recovering = true;
  try {
    await sleep(120);
    // 컨텍스트 손실 뒤에는 지형 텍스처(클레이 요철/얼룩)가 다시 올라가지 않는 경우가 있어 새로 만든다
    if (textures) {
      const prevTex = textures;
      const maxAniso = renderer.capabilities.getMaxAnisotropy();
      textures = {
        sculptNormal: makeSculptNormalTexture(quality === 'low' ? 256 : 512, 4243, maxAniso),
        mottle: makeMottleTexture(256, 79, maxAniso),
        clayNormal: makeClayNormalTexture(256)
      };
      setTimeout(() => { try { for (const t of Object.values(prevTex)) if (t && t.dispose) t.dispose(); } catch (_) {} }, 400);
    }
    if (activeKind === 'mini' && miniWorld) {
      const a = { lat: miniWorld.anchor.lat, lng: miniWorld.anchor.lng };
      const pose = { focus: { x: miniWorld.rig.focus.x, z: miniWorld.rig.focus.z }, dist: miniWorld.rig.dist, az: miniWorld.rig.az, el: miniWorld.rig.el };
      disposeMini();
      await ensureMini(a);
      if (miniWorld) { miniWorld.rig.setPose(pose); miniWorld.rig.enabled = true; miniWorld.rig.apply(miniWorld.camera); }
    } else if (activeKind === 'region' && regionWorld) {
      const a = { lat: regionWorld.anchor.lat, lng: regionWorld.anchor.lng };
      const pose = { focus: { x: regionWorld.rig.focus.x, z: regionWorld.rig.focus.z }, dist: regionWorld.rig.dist, az: regionWorld.rig.az, el: regionWorld.rig.el };
      disposeRegion();
      await ensureRegion(a);
      if (regionWorld) { regionWorld.rig.setPose(pose); regionWorld.rig.enabled = true; regionWorld.rig.apply(regionWorld.camera); }
    } else if (globe) {
      globe.resize();
      applyAspect(globe.camera);
    }
    renderOnce();
    window.__ctxRecovered = (window.__ctxRecovered || 0) + 1;
  } catch (e) { console.error('[ctx] recover failed', e); }
  finally { recovering = false; }
}
// v2.3.0 — 복구 이벤트를 놓쳐도 스스로 되살아나도록 감시 (검은 화면 방지, 최대 4회)
setInterval(() => {
  if (!renderer || recovering) return;
  const lost = window.__ctxLost || 0, rec = window.__ctxRecovered || 0;
  if (lost > rec && ctxRecoverTrials < 4) { ctxRecoverTrials++; recoverAfterContextLoss(); }
}, 2500);
function showToastSafe(msg, ms) { try { const el = document.querySelector('#toast'); if (el) { el.textContent = msg; el.className = 'toast err'; el.hidden = false; setTimeout(() => { el.hidden = true; }, ms || 2400); } } catch (_) {} }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const STEP_NAMES = ['전체', '1차', '2차', '3차'];
const RES_SHORT = { iron: '철광석', copper: '구리', coal: '석탄', gold: '금', stone: '석재', wood: '목재', food: '식량', oil: '석유', rare: '희귀' };
// v2.2.0 — 왼쪽 위 HUD 재료명과 3D 라벨·카드·토스트가 모두 같은 이름/아이콘을 쓴다
const RES_ICON = {
  iron: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 18l5-12h6l5 12z"/><path d="M8 12h8"/></svg>',
  copper: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/></svg>',
  coal: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 16l3-7 5 3 3-6 3 10z"/><path d="M4 19h16"/></svg>',
  gold: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h10l4 6-9 10L3 11z"/><path d="M3 11h18"/></svg>',
  stone: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 19l2-9 6-5 6 4 2 10z"/><path d="M9 8l1 11M15 5l-2 14"/></svg>',
  wood: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19L18 5"/><path d="M4 14l6-8"/><path d="M10 20l10-11"/></svg>',
  food: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21V9"/><path d="M12 9c0-4 3-6 7-6 0 4-3 6-7 6z"/><path d="M12 12c0-3-2.5-5-6-5 0 3.5 2.5 5 6 5z"/></svg>',
  oil: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3c3 4 5 6.5 5 9.5A5 5 0 017 12.5C7 9.5 9 7 12 3z"/></svg>',
  rare: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.6 5.8L21 10l-4.8 4 1.4 6.2L12 17l-5.6 3.2L7.8 14 3 10l6.4-1.2z"/></svg>'
};
function resIcon(k, cls = 'ric') { return `<i class="${cls}" data-res="${k}">${RES_ICON[k] || ''}</i>`; }
function costChips(cost) {
  const res = gameState && gameState.me ? gameState.me.res : {};
  return Object.entries(cost || {}).map(([k, v]) => {
    const own = Math.floor(res[k] || 0);
    const ok = own >= v;
    return `<span class="cost-chip ${ok ? 'ok' : 'short'}" data-cost="${k}">${resIcon(k)}<span>${RES_SHORT[k] || k}</span><b>${own}/${v}</b></span>`;
  }).join('');
}
const fmtSec = (s) => { s = Math.max(0, Math.ceil(Number(s) || 0)); return s < 60 ? `${s}초` : `${Math.floor(s / 60)}분 ${s % 60}초`; };

let renderer = null;
let quality = 'high';
let globe = null;
let regionWorld = null;
let miniWorld = null;
let earth = null;
let textures = null;
let meta = null;
let gameState = null;
let token = localStorage.getItem('ed_token') || '';
let joined = false;

let activeKind = 'globe';
let stage = 0;
let busy = false;
let lastT = performance.now();
let frameCount = 0;
let renderPaused = false; // 자동화/저사양 환경에서 렌더만 잠시 멈춤 (시뮬레이션·입력은 계속)
let lastPoint = null;          // 마지막으로 선택/진입한 지점 {lat,lng}
let regionAnchor = null;       // 2차 월드 앵커
let miniAnchor = null;         // 3차 월드 앵커
let lastTransition = null;
const transitionsLog = [];

let polys = new Map();         // territory code -> {rings, bbox}
let zoneList = [];             // v2.3.0 — 동일 넓이 구역 200개 원본(경계선·라벨 오버레이용)
let terrInfoCache = new Map();
let ownershipSig = '';
let cardTarget = null;         // {type:'point'|'man', lat,lng, code}
let cardToken = 0;
let selectedManUnitId = null;
let selectedGlobeMan = null;
let placeMode = null;          // v2.2.0 — { mode:'build'|'move', type, buildingId, tcode }
let selBox = null;             // v2.2.0 — 롱프레스 사각형 다중 선택 { id, x0, y0, x1, y1, active, timer, t0 }
let ghostAcc = 0;
let resFilter = null;          // v2.4.0 — 자원 찾기 필터 (null | resource key)
let resFinderOpen = false;
let movePickMode = null;       // v2.5.0 — 지도에서 구역 탭 이동 모드 { unitIds, from, dest, route, error, loading, kind, seq, sending }
let missilePickMode = null;    // v2.6.0 — 미사일 목표 구역 고르기 모드 { baseCode, dest, item, sending }
const FILTER_RES_ORDER = ['coal', 'gold', 'copper', 'oil', 'rare', 'iron', 'stone', 'wood', 'food'];

// UI state
const ui = { sheetTab: null, buildTerr: null, milTarget: null, milFrom: null, milSelected: new Set(), milSelFrom: null, milSearch: '', charUnit: null, resSig: '', sub: { build: '1', craft: 'personal', research: '1', map: 'mine' } };
let toastTimer = null;
let lastStateFetch = 0;
let stateRecvPerf = performance.now();

const params = new URLSearchParams(location.search);
quality = params.get('q') || null;

// ===========================================================================
// 유틸: 좌표/영토
// ===========================================================================
function pointInRing(lng, lat, ring) {
  let inside = false;
  const n = ring.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const xi = ring[i], yi = ring[i + 1], xj = ring[j], yj = ring[j + 1];
    const hit = ((yi > lat) !== (yj > lat)) && (lng < (xj - xi) * (lat - yi) / (yj - yi) + xi);
    if (hit) inside = !inside;
  }
  return inside;
}
let zoneMeta = new Map();    // code -> equal_zones.json 구역 정보(면적·대륙·바이옴 등)
function buildPolyIndex(zonesData) {
  const out = new Map();
  zoneMeta = new Map();
  zoneList = zonesData.zones || [];
  for (const z of zonesData.zones || []) {
    out.set(z.code, { rings: z.rings, bbox: z.bbox, name: z.name });
    zoneMeta.set(z.code, z);
  }
  return out;
}
function fmtArea(km) { return (Math.round(Number(km) || 0)).toLocaleString('ko-KR') + ' km²'; }
function oceanLabel(lat, lng) {
  if (lat < -60) return '남극 · 플레이 구역 아님';
  if (lat > 66) return '북극해 · 바다';
  const L = ((lng + 180) % 360 + 360) % 360 - 180;
  if (L >= -70 && L <= 20) return '대서양 · 바다';
  if (L > 20 && L <= 120) return '인도양 · 바다';
  return '태평양 · 바다';
}
function territoryCodeAt(lat, lng) {
  const L = ((lng + 180) % 360 + 360) % 360 - 180;
  for (const [code, p] of polys) {
    const b = p.bbox;
    if (lat < b[1] || lat > b[3]) continue;
    const inLng = b[0] <= b[2] ? (L >= b[0] && L <= b[2]) : (L >= b[0] || L <= b[2]);
    if (!inLng) continue;
    for (const ring of p.rings) if (pointInRing(L, lat, ring)) return code;
  }
  return null;
}
function nearestTerritory(lat, lng) {
  if (!gameState) return null;
  let best = null, bd = 1e9;
  for (const t of gameState.territories) {
    const d = Math.hypot((t.lat - lat) * 111, (t.lng - lng) * Math.cos(lat * Math.PI / 180) * 111);
    if (d < bd) { bd = d; best = t; }
  }
  return best;
}
function territoryFor(lat, lng) {
  if (!gameState) return null;
  // 영토 중심(수도)과 거의 일치하면 그 영토로 바로 판정(폴리곤 겹침/누락 보정)
  for (const t of gameState.territories) if (Math.abs(t.lat - lat) < 0.006 && Math.abs(t.lng - lng) < 0.006) return t;
  const code = territoryCodeAt(lat, lng);
  const t = (code && gameState.territories.find((x) => x.code === code)) || nearestTerritory(lat, lng);
  return t || null;
}
function insideFn(code) { return (lat, lng) => territoryCodeAt(lat, lng) === code; }
function snapAnchorForMini(lat, lng) {
  const t = territoryFor(lat, lng);
  if (t && (t.buildings.length > 0 || t.units.some((u) => u.mine))) return { lat: t.lat, lng: t.lng, snapped: true, code: t.code };
  return { lat, lng, snapped: false };
}
function ownerForAnchor(anchor) {
  const terr = territoryFor(anchor.lat, anchor.lng);
  if (!terr) return null;
  return { code: terr.code, hex: terr.owner ? terr.owner.colorHex : null, territory: terr };
}

// ===========================================================================
// 게임 클라이언트 (REST + WebSocket)
// ===========================================================================
async function apiGet(path) {
  const res = await fetch(path, { headers: token ? { 'x-ed-token': token } : {} });
  return res.json().catch(() => ({ ok: false, error: '응답 오류' }));
}
async function apiPost(path, body = {}) {
  const res = await fetch(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { 'x-ed-token': token } : {}) },
    body: JSON.stringify({ ...body, token })
  });
  return res.json().catch(() => ({ ok: false, error: '응답 오류' }));
}
async function refreshState() {
  if (!token) return null;
  lastStateFetch = Date.now();
  const st = await apiGet('/api/ed/state');
  if (st && st.ok) applyGameState(st);
  else if (st && st.error === '인증 실패') { token = ''; localStorage.removeItem('ed_token'); joined = false; $('#joinOverlay').hidden = false; }
  return st;
}
let ws = null, wsOpen = false;
function connectWs() {
  if (!token) return;
  if (ws) { try { ws.onclose = null; ws.close(); } catch (_) {} ws = null; }
  wsOpen = false;
  try {
    const url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
    ws = new WebSocket(url);
    ws.onopen = () => { wsOpen = true; ws.send(JSON.stringify({ type: 'auth', token })); };
    ws.onmessage = (ev) => {
      try {
        const m = JSON.parse(ev.data);
        if (m.type === 'state' && m.state && m.state.ok) applyGameState(m.state);
      } catch (_) {}
    };
    ws.onclose = () => { wsOpen = false; if (token) setTimeout(connectWs, 2500); };
    ws.onerror = () => { try { ws.close(); } catch (_) {} };
  } catch (_) {}
}

// ===========================================================================
// 게임 상태 반영
// ===========================================================================
function applyGameState(st) {
  const prevOwnerKey = gameState ? ownerSigOf(activeKind) : '';
  stateRecvPerf = performance.now();
  gameState = st;
  joined = true;
  selectedManUnitId = selectedManUnitId; // 유지
  // 플레이어 칩 / 자원 바
  updateHud();
  // 지구본: 실제 플레이어 인간·항공기만 반영
  if (globe) globe.applyState(st);
  // 영토 소유권 오버레이(지구본) + 깃발
  const sig = st.territories.map((t) => t.code + ':' + (t.owner ? t.owner.colorHex : '')).join(',');
  if (sig !== ownershipSig) {
    ownershipSig = sig;
    drawGlobeOwnership();
    checkOwnerStaleness();
  }
  // 월드에 유닛/건물 반영
  if (regionWorld) regionWorld.applyState(st);
  if (miniWorld) miniWorld.applyState(st);
  // 카드/시트 갱신
  if (cardTarget && !$('#infoCard').hidden) refreshCardTerritory();
  if (cardTarget && cardTarget.type === 'man' && !$('#infoCard').hidden) updateManStatusUi();
  if (ui.sheetTab && !$('#sheet').hidden) {
    const ae = document.activeElement;
    if (!ae || !$('#sheet').contains(ae)) renderSheet();
  }
  syncStageUi();
  if (resFinderOpen || resFilter) renderResFinder();
}
function ownerSigOf(kind) {
  if (kind === 'region' && regionWorld) return regionWorld.ownerHex || '';
  if (kind === 'mini' && miniWorld) return miniWorld.ownerHex || '';
  return '';
}
function checkOwnerStaleness() {
  // v2.3.0 — 소유권 변경은 2차·3차 월드의 다구역 오버레이/점령 색 채움(applyState → refreshOwnership)이
  // 월드를 버리지 않고 실시간으로 반영한다. (연속 이동 중 월드 재생성으로 인한 튐 방지)
}
function ownerAtLatLng(lat, lng) {
  if (!gameState) return null;
  const code = territoryCodeAt(lat, lng);
  if (!code) return null;
  const t = gameState.territories.find((x) => x.code === code);
  return t && t.owner ? { pid: t.owner.pid, colorHex: t.owner.colorHex } : null;
}
function drawGlobeOwnership() {
  if (!globe || !gameState) return;
  const zones = [];
  const flags = [];
  const matches = [];
  for (const t of gameState.territories) {
    const p = polys.get(t.code);
    if (!p) continue;
    const resources = Array.isArray(t.resources) ? t.resources : [];
    zones.push({ code: t.code, rings: p.rings, bbox: p.bbox, owner: t.owner, resources });
    if (t.owner) flags.push({ lat: t.lat, lng: t.lng, hex: t.owner.colorHex });
    if (resFilter && resources.includes(resFilter)) matches.push({ lat: t.lat, lng: t.lng, hot: !!t.mine });
  }
  // v2.2.0 국경 = 플레이어 영향력 외곽선 + v2.4.0 자원 필터 강조(일치 구역 색 채움·밝은 테두리·핀)
  const pickHi = missilePickMode && missilePickMode.dest ? { code: missilePickMode.dest, hex: '#ff5a3c' } : (movePickMode && movePickMode.dest ? { code: movePickMode.dest, hex: '#ffd479' } : null);
  globe.drawOwnership(zones, ownerAtLatLng, resFilter ? { res: resFilter, hex: RES_COLOR[resFilter] || '#ffffff' } : null, pickHi);
  globe.setFlags(flags);
  globe.setResourceMarkers(matches, resFilter ? (RES_COLOR[resFilter] || '#ffffff') : null);
}

// ===========================================================================
// 월드 생성/정리
// ===========================================================================
function disposeRegion() {
  if (regionWorld) { regionWorld.rig.enabled = false; regionWorld.dispose(); regionWorld = null; try { renderer.renderLists.dispose(); } catch (_) {} }
}
function disposeMini() {
  if (miniWorld) { miniWorld.rig.enabled = false; miniWorld.dispose(); miniWorld = null; try { renderer.renderLists.dispose(); } catch (_) {} }
  selectedManUnitId = null;
}
function ownerInfoFor(anchor) {
  const info = ownerForAnchor(anchor);
  if (!info) return { owner: null, code: null, terr: null };
  const owner = info.hex ? { hex: info.hex, inside: insideFn(info.code) } : null;
  return { owner, code: info.code, terr: info.territory };
}
function normAnchor(a) {
  return { lat: clamp(a.lat, -82, 82), lng: ((a.lng + 180) % 360 + 360) % 360 - 180 };
}
async function ensureRegion(anchor) {
  const a = normAnchor(anchor);
  if (regionWorld && Math.abs(regionWorld.anchor.lat - a.lat) < 0.04 && Math.abs(regionWorld.anchor.lng - a.lng) < 0.04) {
    return regionWorld;
  }
  disposeRegion();
  regionWorld = buildRegionWorld({ renderer, quality, anchor: a, earth, textures, zones: zoneList });
  regionAnchor = regionWorld.anchor; // 살아 있는 앵커 객체(리센터링 때 갱신됨)
  if (gameState) regionWorld.applyState(gameState);
  applyAspect(regionWorld.camera);
  regionWorld.rig.enabled = false;
  return regionWorld;
}
async function ensureMini(anchor) {
  const a = normAnchor(anchor);
  if (miniWorld && Math.abs(miniWorld.anchor.lat - a.lat) < 0.01 && Math.abs(miniWorld.anchor.lng - a.lng) < 0.01) {
    return miniWorld;
  }
  disposeMini();
  miniWorld = buildMiniWorld({ renderer, quality, anchor: a, earth, textures, zones: zoneList, onEvent: onMiniEvent });
  miniAnchor = miniWorld.anchor; // 살아 있는 앵커 객체(리센터링 때 갱신됨)
  if (gameState) miniWorld.applyState(gameState);
  applyAspect(miniWorld.camera);
  miniWorld.rig.enabled = false;
  return miniWorld;
}
function applyAspect(cam) {
  const w = canvas.clientWidth || window.innerWidth, h = canvas.clientHeight || window.innerHeight;
  cam.aspect = w / h; cam.updateProjectionMatrix();
}
function onMiniEvent(ev) {
  if (!ev) return;
  if (ev.type === 'rescue') {
    showToast(`💧 수영 체력 소진! ${ev.name}이(가) 해안으로 구조되었습니다. 바다 장거리 이동은 배·항공으로!`, 'err', 3200);
    setTimeout(() => schedulePosSync(true), 120);
  } else if (ev.type === 'swim-start') {
    const now = performance.now();
    if (now - (onMiniEvent._lastSwim || 0) > 9000) {
      onMiniEvent._lastSwim = now;
      showToast('🌊 수영 중 — 수영 체력이 줄어듭니다. 체력이 다하면 해안으로 구조됩니다.', '', 2600);
    }
  } else if (ev.type === 'cancel-gather') {
    if (ev.unitId != null) {
      apiPost('/api/ed/gather', { unitId: ev.unitId, nodeId: null }).then(() => refreshState()).catch(() => {});
    }
  }
}

// ===========================================================================
// 전환 엔진 ("쑥 들어가는" 연출 + 축소하기)
// ===========================================================================
const diveEl = $('#dive');
function centerPoint() { return { x: window.innerWidth / 2, y: window.innerHeight / 2 }; }
function canvasScale(s, ms, origin) {
  if (origin) canvas.style.transformOrigin = origin;
  canvas.style.transition = ms > 0 ? `transform ${ms}ms cubic-bezier(0.3, 0.1, 0.5, 0.9)` : 'none';
  canvas.style.transform = `scale(${s})`;
  if (ms === 0) { void canvas.offsetWidth; }
}
function irisGrow(point, title, sub) {
  window.__diveCount = (window.__diveCount || 0) + 1;
  const p = point || centerPoint();
  diveEl.style.setProperty('--cx', (p.x / window.innerWidth * 100).toFixed(1) + '%');
  diveEl.style.setProperty('--cy', (p.y / window.innerHeight * 100).toFixed(1) + '%');
  $('#diveTitle').textContent = title || '';
  $('#diveSub').textContent = sub || '';
  diveEl.classList.remove('fade');
  diveEl.classList.add('grow');
  return sleep(310);
}
function irisFade() {
  diveEl.classList.remove('grow');
  diveEl.classList.add('fade');
}
function irisCleanup() {
  if (diveEl.classList.contains('fade')) {
    diveEl.classList.remove('fade');
  }
}
let irisTimer = null;
function irisFadeAndCleanup(delay = 600) {
  irisFade();
  clearTimeout(irisTimer);
  irisTimer = setTimeout(() => { diveEl.classList.remove('fade', 'grow'); }, delay);
}
function globeTween(lat, lng, dist, duration, easing) {
  return new Promise((res) => { globe.setView(lat, lng, dist, { animate: true, duration, easing: easing || easeInOutCubic, onDone: res }); });
}
function setStage(n) {
  stage = n;
  syncStageUi();
}
function renderOnce() {
  const w = activeWorld();
  if (w) renderer.render(w.scene, w.camera);
}
function activeWorld() {
  if (activeKind === 'region' && regionWorld) return regionWorld;
  if (activeKind === 'mini' && miniWorld) return miniWorld;
  return globe;
}

async function ascendOne(next, anchor, opts, tapPoint) {
  if (next === 1) {
    // 0 → 1: 지구본 위 지점으로 쑥 들어가 1차 확대
    setBusyLabel('1차 확대');
    await globeTween(anchor.lat, anchor.lng, globe.step1Distance(), opts.via === 'double-tap' ? 640 : 820, easeInOutCubic);
    setStage(1);
    return;
  }
  if (next === 2) {
    if (activeKind === 'globe') {
      // 1 → 2: 지구본으로 쑥 파고들어 → 새 지역 클레이 월드로 재구성
      setBusyLabel('2차 확대 · 쑥 들어가는 중');
      canvasScale(1.16, 420, `${(tapPoint.x / window.innerWidth * 100).toFixed(1)}% ${(tapPoint.y / window.innerHeight * 100).toFixed(1)}%`);
      await globeTween(anchor.lat, anchor.lng, 1.12, 430, easeInCubic);
      await irisGrow(tapPoint, '2차 확대', '지역 클레이 월드를 새로 빚는 중…');
      await nextFrame();
      await ensureRegion(anchor);
      await nextFrame();
      activeKind = 'region';
      disposeMini(); // GPU 메모리 확보: 상세 월드는 한 번에 하나만 유지
      globe.controls.enabled = false;
      regionWorld.rig.enabled = true;
      regionWorld.rig.setPose({ ...regionWorld.INTRO_POSE, focus: { x: 0, z: 0 } });
      regionWorld.rig.apply(regionWorld.camera);
      setStage(2);
      renderOnce();
      await nextFrame();
      canvasScale(1.1, 0); await nextFrame(); canvasScale(1, 880);
      irisFadeAndCleanup(650);
      regionWorld.rig.tweenTo({ ...regionWorld.DEFAULT_POSE, duration: 950, easing: easeOutCubic });
      await sleep(970);
      canvasScale(1, 0); canvas.style.transformOrigin = '50% 50%';
    } else if (activeKind === 'region') {
      regionWorld.rig.tweenTo({ ...regionWorld.DEFAULT_POSE, duration: 650, easing: easeInOutCubic });
      await sleep(670);
    }
    return;
  }
  if (next === 3) {
    if (activeKind === 'region') {
      // 2 → 3: 2차 월드의 탭한 지점으로 쑥 들어가 → 초근접 미니어처 월드 재구성
      setBusyLabel('3차 확대 · 쑥 들어가는 중');
      const [px, pz] = regionWorld.field.fromLatLng(anchor.lat, anchor.lng);
      const fx = clamp(px, -40, 40), fz = clamp(pz, -40, 40);
      canvasScale(1.16, 430, `${(tapPoint.x / window.innerWidth * 100).toFixed(1)}% ${(tapPoint.y / window.innerHeight * 100).toFixed(1)}%`);
      regionWorld.rig.tweenTo({ focus: { x: fx, z: fz }, dist: 13, el: 30, az: regionWorld.rig.az, duration: 430, easing: easeInCubic });
      await sleep(445);
      await irisGrow(tapPoint, '3차 확대', '초근접 클레이 미니어처 월드를 새로 빚는 중…');
      await nextFrame();
      await ensureMini(anchor);
      await nextFrame();
      activeKind = 'mini';
      regionWorld.rig.enabled = false;
      disposeRegion(); // GPU 메모리 확보(모바일 컨텍스트 손실 예방)
      miniWorld.rig.enabled = true;
      miniWorld.rig.setPose({ ...miniWorld.INTRO_POSE, focus: { x: 0, z: 0 } });
      miniWorld.rig.apply(miniWorld.camera);
      setStage(3);
      renderOnce();
      await nextFrame();
      canvasScale(1.1, 0); await nextFrame(); canvasScale(1, 880);
      irisFadeAndCleanup(650);
      miniWorld.rig.tweenTo({ ...miniWorld.DEFAULT_POSE, duration: 950, easing: easeOutCubic });
      await sleep(970);
      canvasScale(1, 0); canvas.style.transformOrigin = '50% 50%';
    }
    return;
  }
}

async function descendOne(next, opts, tapPoint) {
  if (next === 2 && activeKind === 'mini' && miniWorld) {
    setBusyLabel('축소 · 2차 확대');
    canvasScale(1.12, 380);
    miniWorld.rig.tweenTo({ dist: 30, el: 56, duration: 380, easing: easeInCubic });
    await sleep(395);
    await irisGrow(tapPoint, '2차 확대', '지역 월드로 빠져나오는 중…');
    await nextFrame();
    const prevMiniAnchor0 = { lat: miniWorld.anchor.lat, lng: miniWorld.anchor.lng };
    const anchor = regionAnchor && Math.abs(regionAnchor.lat - prevMiniAnchor0.lat) < 4.2 && Math.abs(regionAnchor.lng - prevMiniAnchor0.lng) < 6 ? { lat: regionAnchor.lat, lng: regionAnchor.lng } : prevMiniAnchor0;
    await ensureRegion(anchor);
    await nextFrame();
    activeKind = 'region';
    const prevMiniAnchor = prevMiniAnchor0, prevMiniAz = miniWorld.rig.az;
    disposeMini();
    regionWorld.rig.enabled = true;
    const [px, pz] = regionWorld.field.fromLatLng(prevMiniAnchor.lat, prevMiniAnchor.lng);
    regionWorld.rig.setPose({ focus: { x: clamp(px, -40, 40), z: clamp(pz, -40, 40) }, dist: 22, el: 38, az: prevMiniAz });
    regionWorld.rig.apply(regionWorld.camera);
    setStage(2);
    renderOnce();
    await nextFrame();
    canvasScale(1.08, 0); await nextFrame(); canvasScale(1, 850);
    irisFadeAndCleanup(650);
    regionWorld.rig.tweenTo({ ...regionWorld.DEFAULT_POSE, duration: 850, easing: easeOutCubic });
    await sleep(870);
    canvasScale(1, 0); canvas.style.transformOrigin = '50% 50%';
    return;
  }
  if (next === 1 && activeKind === 'region' && regionWorld) {
    setBusyLabel('축소 · 1차 확대');
    const anchor = { lat: regionWorld.anchor.lat, lng: regionWorld.anchor.lng };
    canvasScale(1.12, 380);
    regionWorld.rig.tweenTo({ dist: 14, el: 44, duration: 380, easing: easeInCubic });
    await sleep(395);
    await irisGrow(tapPoint, '1차 확대', '지구본으로 빠져나오는 중…');
    await nextFrame();
    activeKind = 'globe';
    regionWorld.rig.enabled = false;
    disposeRegion();
    globe.cancelTween();
    globe.controls.enabled = true;
    globe.setView(anchor.lat, anchor.lng, 1.22, { animate: false });
    setStage(1);
    renderOnce();
    await nextFrame();
    canvasScale(1.08, 0); await nextFrame(); canvasScale(1, 850);
    irisFadeAndCleanup(650);
    await globeTween(anchor.lat, anchor.lng, globe.step1Distance(), 820, easeOutCubic);
    canvasScale(1, 0); canvas.style.transformOrigin = '50% 50%';
    return;
  }
  if (next === 0 && activeKind === 'globe') {
    setBusyLabel('전체 지구');
    const c = vec3ToLatLng(globe.camera.position.clone().normalize());
    await globeTween(c.lat, c.lng, globe.fitDistance(), opts.home ? 900 : 750, easeInOutCubic);
    setStage(0);
    return;
  }
  if (next === 0 && activeKind === 'region' && regionWorld) {
    // 2차 → 전체: 먼저 1차로 빠져나온 뒤 전체로
    await descendOne(1, { ...opts, keepBusy: true }, tapPoint);
    await descendOne(0, opts, tapPoint);
    return;
  }
  if (next === 1 && activeKind === 'mini' && miniWorld) {
    await descendOne(2, { ...opts, keepBusy: true }, tapPoint);
    await descendOne(1, opts, tapPoint);
    return;
  }
  if (next === 0 && activeKind === 'mini' && miniWorld) {
    await descendOne(2, { ...opts, keepBusy: true }, tapPoint);
    await descendOne(1, { ...opts, keepBusy: true }, tapPoint);
    await descendOne(0, opts, tapPoint);
    return;
  }
}

function setBusyLabel(t) { $('#status').textContent = `v2.6.0 · ${t}…`; }

async function goToStage(target, opts = {}) {
  if (busy) return false;
  target = clamp(target | 0, 0, 3);
  // v2.5.0 — 이동 구역 고르기 중에는 전체(0)·1차·2차 지도만 오간다 (3차 단일 구역 초근접은 막음)
  if (movePickMode && target >= 3) { showToast('이동할 구역은 전체 지구·1차·2차 지도에서 탭해 주세요.', '', 2000); return false; }
  if (missilePickMode && target >= 3) { showToast('미사일 목표는 전체 지구·1차·2차 지도에서 탭해 주세요.', '', 2000); return false; }
  if (target === stage && !opts.force && !opts.reanchor && !(target === 0 && opts.home)) return true;
  if (opts.via === 'double-tap' && target <= stage) return false;
  if (target > 0 && !token) { showToast('먼저 닉네임으로 입장하세요.', 'err'); $('#joinOverlay').hidden = false; return false; }
  busy = true;
  if (placeMode) exitPlacement();
  clearPendingTap();
  closeSheetSoft();
  cardToken++;
  clearJoystick();
  if (miniWorld) miniWorld.clearInput();
  const t0 = performance.now();
  const from = stage;
  const tapPoint = opts.tapPoint || centerPoint();
  try {
    let anchor = null;
    if (opts.lat != null && opts.lng != null) anchor = { lat: opts.lat, lng: opts.lng };
    const lpValid = lastPoint && Number.isFinite(lastPoint.lat) && Number.isFinite(lastPoint.lng) ? lastPoint : null;
    if (!anchor && target >= 1) anchor = lpValid || miniAnchor || regionAnchor || vec3ToLatLng(globe.camera.position.clone().normalize());
    // v2.2.0 — 더블 탭한 실제 지점(lat,lng)을 중심으로 열린다. 내 구역으로 강제 스냅하지 않는다.
    // (하단 3차 버튼·내 기지로 이동 버튼·지도/인간 탭의 3차 이동은 명시적으로 구역 중심 좌표를 넘긴다.)
    if (opts.lat != null && opts.lng != null) { /* anchor set */ }
    if (target >= 2 && anchor) lastPoint = { lat: anchor.lat, lng: anchor.lng };
    if (opts.reanchor && target === stage) {
      // 같은 단계에서 다른 지점으로 재구성(예: [지도] → 내 영토 3차로 이동)
      closeSheetSoft();
      cardToken++;
      clearSelection();
      if (target === 3) {
        setBusyLabel('3차 재구성 · 이동 중');
        await irisGrow(tapPoint, '3차 확대', '초근접 클레이 월드를 새로 빚는 중…');
        await nextFrame();
        await ensureMini(anchor);
        await nextFrame();
        activeKind = 'mini';
        disposeRegion();
        miniWorld.rig.enabled = true;
        miniWorld.rig.setPose({ ...miniWorld.INTRO_POSE, focus: { x: 0, z: 0 }, az: 8 });
        miniWorld.rig.apply(miniWorld.camera);
        setStage(3);
        renderOnce();
        irisFadeAndCleanup(650);
        miniWorld.rig.tweenTo({ ...miniWorld.DEFAULT_POSE, duration: 900, easing: easeOutCubic });
        await sleep(920);
      } else if (target === 2) {
        await irisGrow(tapPoint, '2차 확대', '지역 클레이 월드를 새로 빚는 중…');
        await nextFrame();
        await ensureRegion(anchor);
        await nextFrame();
        activeKind = 'region';
        disposeMini();
        regionWorld.rig.enabled = true;
        regionWorld.rig.setPose({ ...regionWorld.INTRO_POSE });
        regionWorld.rig.apply(regionWorld.camera);
        setStage(2);
        renderOnce();
        irisFadeAndCleanup(650);
        regionWorld.rig.tweenTo({ ...regionWorld.DEFAULT_POSE, duration: 900, easing: easeOutCubic });
        await sleep(920);
      }
    } else if (target > stage) {
      while (stage < target) await ascendOne(stage + 1, anchor, opts, tapPoint);
    } else {
      while (stage > target) await descendOne(stage - 1, opts, tapPoint);
    }
    lastTransition = { from, to: target, via: opts.via || 'button', ms: Math.round(performance.now() - t0), at: Date.now() };
    transitionsLog.push(lastTransition);
    if (transitionsLog.length > 30) transitionsLog.shift();
  } catch (e) {
    console.error('[transition] failed', e);
    showToast('전환 중 오류: ' + (e && e.message || e), 'err');
  } finally {
    busy = false;
    irisCleanup();
    canvasScale(1, 0); canvas.style.transformOrigin = '50% 50%';
    syncStageUi();
  }
  return true;
}

// ===========================================================================
// 입력: 탭 / 더블 탭
// ===========================================================================
const ptrs = new Map();
let tapInfo = null, lastTap = null, multiTouch = false;
canvas.addEventListener('pointerdown', (e) => {
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ptrs.size === 1) {
    tapInfo = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), moved: false, pointerType: e.pointerType };
    multiTouch = false;
  } else { multiTouch = true; tapInfo = null; if (selBox) { /* 두 손가락 제스처로 전환 */ } }
  // v2.2.0 — 2·3차 월드: 롱프레스(350ms) 또는 Alt/Ctrl+드래그로 사각형 다중 선택
  if (ptrs.size === 1 && (stage === 2 || stage === 3) && !placeMode && token) {
    selBox = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY, active: false, timer: null };
    // PC: Alt/Ctrl+드래그 (우클릭·Shift+드래그는 화면 회전이므로 제외) · 터치/펜: 꾹 누르기(롱프레스 350ms)
    if (e.button === 0 && (e.altKey || e.ctrlKey || e.metaKey)) { beginBoxSelect(e.pointerId, e.clientX, e.clientY); }
    else if (e.button === 0 && !e.shiftKey && e.pointerType !== 'mouse') {
      const sb = selBox;
      sb.timer = setTimeout(() => {
        const cur = ptrs.get(e.pointerId);
        // 누른 채 350ms 이상 그 자리에 머문 경우에만 선택 모드 (그 전에 9px 넘게 움직이면 카메라 드래그)
        if (selBox === sb && cur && Math.hypot(cur.x - sb.x0, cur.y - sb.y0) <= 9) {
          beginBoxSelect(e.pointerId, e.clientX, e.clientY);
          if (selBoxEl) selBoxEl.classList.add('vibrate');
          showToast('선택 모드 — 드래그해서 여러 인간을 선택하세요', '', 1200);
        }
      }, 350);
    }
  }
});
canvas.addEventListener('pointermove', (e) => {
  const p = ptrs.get(e.pointerId);
  if (p) { p.x = e.clientX; p.y = e.clientY; }
  if (tapInfo && tapInfo.id === e.pointerId) {
    const d = Math.hypot(e.clientX - tapInfo.x, e.clientY - tapInfo.y);
    if (d > 9) tapInfo.moved = true;
  }
  if (selBox && selBox.id === e.pointerId) {
    if (selBox.active) { drawSelBox(e.clientX, e.clientY); return; }
    if (Math.hypot(e.clientX - selBox.x0, e.clientY - selBox.y0) > 9) {
      // 드래그 시작 → 롱프레스 선택 취소 (카메라 팬/회전을 막지 않는다)
      if (selBox.timer) clearTimeout(selBox.timer);
      selBox = null;
      clearPendingTap(); lastTap = null;
    }
  }
  // 배치 모드: 포인터를 따라 반투명 고스트/미리보기 갱신
  if (placeMode && stage === 3 && activeKind === 'mini' && !selBox) {
    const now = performance.now();
    if (now - ghostAcc > 70) { ghostAcc = now; updateGhostAt(e.clientX, e.clientY); }
  }
});
function ptrEnd(e) {
  ptrs.delete(e.pointerId);
  if (selBox && selBox.id === e.pointerId) {
    if (selBox.timer) clearTimeout(selBox.timer);
    if (selBox.active) { finishBoxSelect(); tapInfo = null; }
    else { selBox = null; }
  }
  if (tapInfo && tapInfo.id === e.pointerId) {
    const dt = performance.now() - tapInfo.t;
    const dist = Math.hypot(e.clientX - tapInfo.x, e.clientY - tapInfo.y);
    const wasTap = !multiTouch && !tapInfo.moved && dt < 450 && dist < 12 && e.type === 'pointerup';
    const ti = tapInfo; tapInfo = null;
    if (ptrs.size === 0) multiTouch = false;
    if (wasTap) handleTap(ti.x, ti.y);
  }
}
canvas.addEventListener('pointerup', ptrEnd);
canvas.addEventListener('pointercancel', ptrEnd);

let singleTimer = null;
function clearPendingTap() { if (singleTimer) { clearTimeout(singleTimer); singleTimer = null; } }
function handleTap(x, y) {
  if (busy) return;
  // v2.5.0 — 이동 구역 고르기 중에는 더블 탭(확대) 대기 없이 즉시 구역을 고른다
  if (movePickMode || missilePickMode) { clearPendingTap(); lastTap = null; handleSingleTap(x, y); return; }
  const now = performance.now();
  // 느린 프레임(모바일)에서도 두 번째 탭을 놓치지 않도록 0.9초 창
  const isDouble = lastTap && (now - lastTap.t) < 900 && Math.hypot(x - lastTap.x, y - lastTap.y) < 60;
  if (isDouble) { clearPendingTap(); lastTap = null; handleDoubleTap(x, y); return; }
  lastTap = { x, y, t: now };
  if (stage >= 3) { clearPendingTap(); handleSingleTap(x, y); return; } // 3차: 즉시 선택/이동
  // 0~2차: 두 번째 탭(더블 탭)을 놓치지 않도록 카드 열기를 잠시 보류
  clearPendingTap();
  singleTimer = setTimeout(() => { singleTimer = null; lastTap = null; if (!busy) handleSingleTap(x, y); }, 950);
}

function handleDoubleTap(x, y) {
  if (busy || !token) return;
  if (movePickMode || missilePickMode) return;
  if (stage === 0 || stage === 1) {
    const hit = globe.pick(x, y);
    if (!hit) return;
    const p = hit.type === 'man' ? { lat: hit.man.lat, lng: hit.man.lng } : { lat: hit.lat, lng: hit.lng };
    lastPoint = { lat: p.lat, lng: p.lng };
    goToStage(stage + 1, { ...p, tapPoint: { x, y }, via: 'double-tap' });
  } else if (stage === 2) {
    if (!regionWorld) return;
    const hit = regionWorld.pick(x, y);
    if (!hit) return;
    const [lat, lng] = regionWorld.field.toLatLng(hit.x, hit.z);
    lastPoint = { lat, lng };
    goToStage(3, { lat, lng, x: hit.x, z: hit.z, tapPoint: { x, y }, via: 'double-tap' });
  } else if (stage === 3) {
    if (!miniWorld) return;
    const hit = miniWorld.pick(x, y);
    if (hit && hit.type === 'man') selectMiniMan(hit.man);
  }
}

function handleSingleTap(x, y) {
  if (missilePickMode) { handleMissilePickTap(x, y); return; }
  if (movePickMode) { handleMovePickTap(x, y); return; }
  if (stage <= 1) {
    const hit = globe.pick(x, y);
    if (!hit) return;
    if (hit.type === 'man') { selectGlobeMan(hit.man); return; }
    selectPoint(hit.lat, hit.lng, 'globe');
  } else if (stage === 2) {
    if (!regionWorld) return;
    const rm = regionWorld.pickMan ? regionWorld.pickMan(x, y) : null;
    if (rm && rm.isOwn && rm.unitId != null) { selectRegionMan(rm); return; }
    const hit = regionWorld.pick(x, y);
    if (!hit) return;
    regionWorld.setMarker(hit.x, hit.z);
    selectPoint(hit.lat, hit.lng, 'region', hit);
  } else if (stage === 3) {
    if (!miniWorld) return;
    if (placeMode) { handlePlacementTap(x, y); return; }
    const hit = miniWorld.pick(x, y);
    if (!hit) return;
    if (hit.type === 'man') { selectMiniMan(hit.man); return; }
    if (hit.type === 'node') { selectMiniNode(hit.node); return; }
    if (hit.type === 'building') { selectBuildingInfo(hit.building); return; }
    // v2.2.0 — 직접 이동 조종은 조이스틱만 사용한다. 지면 탭은 구역 정보 확인만 수행.
    miniWorld.setMarker(hit.x, hit.z);
    selectPoint(hit.lat, hit.lng, 'mini', hit);
  }
}

// ===========================================================================
// 선택 / 정보 카드
// ===========================================================================
let infoToken = 0;
function formatLatLng(lat, lng) {
  const ns = lat >= 0 ? 'N' : 'S', ew = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(2)}° ${ns} · ${Math.abs(lng).toFixed(2)}° ${ew}`;
}
function fillRows({ continent = '—', subregion = '—', zoneNo = '—', area = '—', biome = '—' }) {
  $('#infoContinent').textContent = continent;
  $('#infoSubregion').textContent = subregion;
  if ($('#infoZoneNo')) $('#infoZoneNo').textContent = zoneNo;
  if ($('#infoArea')) $('#infoArea').textContent = area;
  $('#infoBiome').textContent = biome;
}
// 구역(동일 넓이 구역) 정보로 정보 카드 행을 채운다 — 실제 국가명은 표시하지 않는다
function fillRowsFromTerritory(terr, biomeText) {
  if (!terr) { fillRows({ continent: '대양', subregion: '—', zoneNo: '—', area: '—', biome: biomeText || '바다' }); return; }
  fillRows({
    continent: terr.continentKo || '—', subregion: terr.subregionKo || '—',
    zoneNo: `${terr.code} (${terr.zoneNo != null ? '구역 ' + terr.zoneNo : terr.code})`,
    area: `${fmtArea(terr.areaKm)} · 동일 넓이`,
    biome: biomeText || terr.biomeKo || '—'
  });
}
async function geocode(lat, lng) {
  const res = await fetch(`/api/geo/reverse?lat=${encodeURIComponent(lat.toFixed(4))}&lng=${encodeURIComponent(lng.toFixed(4))}`);
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'lookup failed');
  return data;
}
function colorDot(hex) { return `<i style="width:9px;height:9px;border-radius:50%;display:inline-block;background:${hex}"></i>`; }

function terrBoxHtml(terr) {
  if (!terr) return '';
  const parts = [];
  const own = terr.owner;
  parts.push(`<div class="terr-row"><span class="k">영토</span><b data-testid="terr-name">${terr.name}</b></div>`);
  parts.push(`<div class="terr-row"><span class="k">구역 번호</span><b data-testid="terr-code">${terr.code}${terr.zoneNo != null ? ' · 구역 ' + terr.zoneNo : ''}</b></div>`);
  parts.push(`<div class="terr-row"><span class="k">구역 면적</span><span data-testid="terr-area">${fmtArea(terr.areaKm)} · 동일 넓이</span></div>`);
  parts.push(`<div class="terr-row"><span class="k">대륙 · 바이옴</span><span data-testid="terr-continent">${terr.continentKo || '—'} · ${terr.biomeKo || '—'}</span></div>`);
  parts.push(own
    ? `<div class="terr-row"><span class="k">소유자</span><span class="terr-owner" data-testid="terr-owner">${colorDot(own.colorHex)} ${own.nickname}${own.protected ? ' <span class="tag ok">보호 중</span>' : ''}</span></div>`
    : `<div class="terr-row"><span class="k">소유자</span><span class="terr-owner" data-testid="terr-owner">없음 (점령 가능)</span></div>`);
  const def = (terr.defenseBase || 0) + terr.buildings.reduce((s, b) => s + (b.status === 'done' ? ({ barracks: 15, milbase: 40, radar: 25, repairshop: 10, airport: 10, harbor: 15 }[b.type] || 0) : 0), 0);
  parts.push(`<div class="terr-row"><span class="k">방어력 · 주둔</span><span>${def} · 유닛 ${terr.units.length}</span></div>`);
  const inc = terr.income || {};
  const nodes = terr.nodes || [];
  if (nodes.length) {
    const agg = {};
    for (const n of nodes) agg[n.res] = (agg[n.res] || 0) + n.amount;
    const top = Object.entries(agg).sort((a, b) => b[1] - a[1]).slice(0, 5);
    parts.push(`<div class="terr-row"><span class="k">채집 자원</span><span class="terr-res" data-testid="terr-res">${top.map(([k, v]) => `<span>${RES_SHORT[k] || k} ${v}/회</span>`).join('')}</span></div>`);
  } else if (Array.isArray(terr.resources) && terr.resources.length) {
    parts.push(`<div class="terr-row"><span class="k">채집 가능 자원</span><span class="terr-res" data-testid="terr-res">${terr.resources.map((k) => `<span>${RES_KO[k] || RES_SHORT[k] || k}</span>`).join('')}</span></div>`);
  } else {
    const top = Object.entries(inc).sort((a, b) => b[1] - a[1]).slice(0, 4);
    parts.push(`<div class="terr-row"><span class="k">주요 자원</span><span class="terr-res" data-testid="terr-res">${top.map(([k, v]) => `<span>${RES_SHORT[k] || k}</span>`).join('')}</span></div>`);
  }
  if (terr.buildings.length) {
    const rows = terr.buildings.slice(0, 6).map((b) => {
      const info = meta ? meta.buildings.find((x) => x.id === b.type) : null;
      const ko = info ? info.ko : b.type;
      if (b.status === 'building') { const pct = Math.round((1 - b.remain / Math.max(0.01, b.total)) * 100); return `<div class="terr-bld"><b>${ko}</b><span>건설 중 ${pct}% · ${fmtSec(b.remain)}</span></div>`; }
      return `<div class="terr-bld"><b>${ko}</b><span>완공</span></div>`;
    }).join('');
    parts.push(`<div class="terr-blds">${rows}${terr.buildings.length > 6 ? `<div class="terr-bld"><span>외 ${terr.buildings.length - 6}개</span></div>` : ''}</div>`);
  }
  return parts.join('');
}

function refreshCardTerritory() {
  if (!cardTarget || ['walk', 'node', 'building', 'multi'].includes(cardTarget.type) || !gameState) return;
  if (cardTarget.type === 'node') return;
  const terr = territoryFor(cardTarget.lat, cardTarget.lng);
  const box = $('#terrBox');
  if (terr) { box.innerHTML = terrBoxHtml(terr); box.hidden = false; cardTarget.code = terr.code; cardTarget.terrName = terr.name; }
  else box.hidden = true;
  syncCardButtons(terr);
  if (terr) {
    const kick = $('#infoKicker').textContent;
    if (kick.includes('선택한')) $('#infoKicker').textContent = (kick.includes('바다')) ? '선택한 바다' : (stage === 0 ? '선택한 영토' : '선택한 영토');
  }
}

function syncCardButtons(terr) {
  const btnApproach = $('#btnApproach'), btnClaim = $('#btnClaim'), btnAttack = $('#btnAttack'), btnGather = $('#btnGather'), btnMoveZone = $('#btnMoveZone');
  const actions = $('#infoActions');
  actions.hidden = false;
  btnGather.hidden = true;
  // v2.5.0 — 2차/3차에서 내 유닛이 1명 이상 선택되어 있으면 '다른 구역으로 이동' 버튼을 보여준다
  const moveIds = movableSelectedIds();
  if (btnMoveZone) btnMoveZone.hidden = !(stage >= 2 && moveIds.length > 0);
  // 확대 버튼
  if (stage < 3) {
    btnApproach.hidden = false;
    btnApproach.textContent = stage === 0 ? '이 지점 1차 확대' : stage === 1 ? '이 지점 2차 재구성 →' : '이 지점 3차 초근접 →';
  } else btnApproach.hidden = true;
  // 점령/공격/이동 버튼 (내 구역이면 공격이 아니라 이동·귀환)
  btnClaim.hidden = true; btnAttack.hidden = true; btnAttack.textContent = '공격 준비';
  if (terr && token && gameState) {
    if (!terr.owner) btnClaim.hidden = false;
    else if (!terr.mine) btnAttack.hidden = false;
    else { btnAttack.hidden = false; btnAttack.textContent = '이동·귀환'; }
  }
  const btnHomeEl = $('#btnHome');
  if (btnHomeEl) btnHomeEl.hidden = !(terr && terr.mine && stage < 3 && token && gameState);
  actions.hidden = btnApproach.hidden && btnClaim.hidden && btnAttack.hidden && btnGather.hidden && (!btnMoveZone || btnMoveZone.hidden) && (!btnHomeEl || btnHomeEl.hidden);
}

// v2.5.0 — 현재 월드(2차/3차)에서 선택된 내 유닛 중 실제로 이동 출발할 수 있는 유닛 ID 목록
function movableSelectedIds() {
  if (!gameState || !token || stage < 2) return [];
  const w = controlWorld();
  if (!w || !w.getSelectedUnits) return [];
  const ids = w.getSelectedUnits().map(Number).filter(Number.isFinite);
  return ids.filter((id) => {
    const u = gameState.myUnits.find((x) => x.id === id);
    if (!u || !u.tcode || u.tcode === '__moving__') return false;
    const t = gameState.territories.find((x) => x.code === u.tcode);
    return !!(t && t.mine);
  });
}

function zoneInfoAt(lat, lng) {
  const code = territoryCodeAt(lat, lng);
  const terr = code && gameState ? gameState.territories.find((x) => x.code === code) : null;
  return terr || null;
}
function selectPoint(lat, lng, kind, hit) {
  const tokenNow = ++infoToken;
  cardTarget = { type: 'point', lat, lng };
  selectedGlobeMan = null;
  if (globe) globe.selectMan(null);
  if (miniWorld) miniWorld.selectNode(null);
  $('#statusBox').hidden = true;
  if (kind === 'globe') globe.setMarker(lat, lng);
  const card = $('#infoCard');
  card.hidden = false;
  $('#infoLatLng').textContent = formatLatLng(lat, lng);
  fillRows({});
  $('#terrBox').hidden = true;
  $('#infoActions').hidden = true;
  const biomes = { region: '지역 월드', mini: '초근접 월드', globe: '지구본' };
  $('#infoFoot').textContent = stage === 0 ? '연속 두 번 터치하면 1차로 쑥 들어가 확대됩니다.' : stage === 1 ? '연속 두 번 터치하면 2차 재구성 월드로 쑥 들어갑니다.' : stage === 2 ? '연속 두 번 터치하면 3차 초근접 월드로 쑥 들어갑니다.' : '인간을 탭해 선택하면 조이스틱으로 조종할 수 있습니다.';
  // 국경·국가 기준이 아닌 동일 넓이 구역 기준으로만 표시
  const terr = zoneInfoAt(lat, lng);
  if (terr) {
    $('#infoKicker').textContent = '선택한 구역';
    $('#infoTitle').textContent = terr.name;
    let biome = terr.biomeKo;
    if (kind === 'region' && regionWorld && hit) biome = regionWorld.field.biomeAt(hit.x, hit.z);
    else if (kind === 'mini' && miniWorld && hit) biome = miniWorld.field.biomeAt(hit.x, hit.z);
    fillRowsFromTerritory(terr, biome);
    refreshCardTerritory();
  } else {
    const label = oceanLabel(lat, lng);
    $('#infoKicker').textContent = '선택한 바다';
    $('#infoTitle').textContent = label;
    fillRows({ continent: '대양', subregion: '—', zoneNo: '—', area: '—', biome: label.includes('남극') ? '얼음' : '바다' });
    syncCardButtons(null);
  }
  if (stage < 3) lastPoint = { lat, lng };
}

function selectGlobeMan(man) {
  infoToken++;
  selectedGlobeMan = man;
  globe.selectMan(man);
  globe.setMarker(null);
  cardTarget = { type: 'man', lat: man.lat, lng: man.lng, unitId: null };
  $('#statusBox').hidden = true;
  $('#infoCard').hidden = false;
  $('#infoKicker').textContent = '인간 (지구본 미니어처)';
  $('#infoTitle').textContent = `${man.name} · ${man.city}`;
  $('#infoLatLng').textContent = formatLatLng(man.lat, man.lng);
  $('#terrBox').hidden = true;
  fillRows({});
  $('#btnApproach').hidden = false;
  $('#btnApproach').textContent = '이 지점 2차 재구성 →';
  $('#btnClaim').hidden = true; $('#btnAttack').hidden = true;
  const mvGlobe = $('#btnMoveZone'); if (mvGlobe) mvGlobe.hidden = true;
  $('#infoActions').hidden = false;
  $('#infoFoot').textContent = '연속 두 번 터치하면 이 주변을 새로 빚은 2차 월드로 들어갑니다.';
  lastPoint = { lat: man.lat, lng: man.lng };
  { const terr = zoneInfoAt(man.lat, man.lng); fillRowsFromTerritory(terr, terr ? terr.biomeKo : '—'); }
}

function selectMiniMan(man) {
  if (!miniWorld) return;
  infoToken++;
  if (!Number.isFinite(man.lat) || !Number.isFinite(man.lng)) {
    const [la, lo] = miniWorld.field.toLatLng(man.x, man.z);
    man.lat = la; man.lng = lo;
  }
  miniWorld.selectMan(man.unitId);
  miniWorld.selectNode(null);
  selectedManUnitId = man.unitId;
  miniWorld.setMarker(null);
  cardTarget = { type: 'man', lat: man.lat, lng: man.lng, unitId: man.unitId };
  const tokenNow = infoToken;
  $('#infoCard').hidden = false;
  const own = man.isOwn;
  $('#infoKicker').textContent = own ? '플레이어 · 클레이 인간' : '다른 플레이어의 인간';
  $('#infoTitle').textContent = `${man.name}`;
  $('#infoLatLng').textContent = formatLatLng(man.lat, man.lng);
  {
    const terr = zoneInfoAt(man.lat, man.lng);
    if (terr) { $('#terrBox').innerHTML = terrBoxHtml(terr); $('#terrBox').hidden = false; }
    else $('#terrBox').hidden = true;
    fillRowsFromTerritory(terr, miniWorld.field.biomeAt(man.x, man.z));
  }
  $('#btnApproach').hidden = true; $('#btnClaim').hidden = true; $('#btnAttack').hidden = true; $('#btnGather').hidden = true;
  const canMoveMini = own && movableSelectedIds().includes(Number(man.unitId));
  const mvMini = $('#btnMoveZone'); if (mvMini) mvMini.hidden = !canMoveMini;
  $('#infoActions').hidden = !canMoveMini;
  $('#infoFoot').textContent = own
    ? '조이스틱으로 걷거나 바다를 수영하세요(체력 소모). 자원 노드를 탭해 그 자원을 채집하도록 지시할 수 있습니다 — 가서 캐고 돌아와야 창고에 적재됩니다.'
    : '다른 플레이어의 인간입니다.';
  if (own) lastPoint = { lat: man.lat, lng: man.lng };
  updateManStatusUi();
  syncJoystickUi();

}

// v2.2.0 — 2차 월드 인간 선택 카드
function selectRegionMan(ent) {
  if (!regionWorld || !gameState) return;
  infoToken++;
  selectedGlobeMan = null;
  if (globe) globe.selectMan(null);
  regionWorld.selectMan(ent.unitId);
  regionWorld.setMarker(null);
  cardTarget = { type: 'man', lat: 0, lng: 0, unitId: ent.unitId, region: true };
  const pl = gameState.players.find((p) => p.pid === ent.pid);
  $('#infoCard').hidden = false;
  $('#infoKicker').textContent = ent.isOwn ? '플레이어 · 클레이 인간' : '다른 플레이어의 인간';
  $('#infoTitle').textContent = `${ent.name || '인간'}`;
  $('#infoLatLng').textContent = '2차 지역 월드';
  const terr = gameState.territories.find((t) => t.code === (ent.tcode || regionWorld.anchorCode || ''));
  if (terr) { $('#terrBox').innerHTML = terrBoxHtml(terr); $('#terrBox').hidden = false; } else $('#terrBox').hidden = true;
  fillRowsFromTerritory(terr, terr ? terr.biomeKo : '—');
  $('#statusBox').hidden = false;
  $('#manStatus').textContent = `플레이어: ${pl ? pl.nickname : '—'}${ent.isOwn ? ' (나)' : ''}${pl && pl.protected ? ' · 🛡️ 보호 중' : ''}`;
  $('#btnApproach').hidden = true; $('#btnClaim').hidden = true; $('#btnAttack').hidden = true; $('#btnGather').hidden = true;
  const bh = $('#btnHome'); if (bh) bh.hidden = true;
  const bm = $('#btnMoveBuilding'); if (bm) bm.hidden = true;
  const canMoveReg = !!ent.isOwn && movableSelectedIds().includes(Number(ent.unitId));
  const mvReg = $('#btnMoveZone'); if (mvReg) mvReg.hidden = !canMoveReg;
  $('#infoActions').hidden = !canMoveReg;
  $('#infoFoot').textContent = ent.isOwn
    ? '가상 조이스틱으로 선택한 인간이 2차 월드 안을 직접 걷습니다. 길게 눌러 드래그하거나 Alt/Ctrl+드래그로 여러 인간을 선택할 수 있습니다. 지면 탭은 구역 정보 확인만 합니다.'
    : '다른 플레이어의 인간입니다.';
  syncJoystickUi();
}

// 인간 정보 카드의 상태 줄 (이동 중 / 채집 중 / 운반 중 / 건설 중)
function updateManStatusUi() {
  const box = $('#statusBox'), el = $('#manStatus');
  if (!cardTarget || cardTarget.type !== 'man' || cardTarget.unitId == null) { box.hidden = true; return; }
  if (cardTarget.region) {
    const re = regionWorld && regionWorld.men.find((m) => m.unitId === cardTarget.unitId);
    if (!re) { box.hidden = true; return; }
    box.hidden = false; el.textContent = re.walking ? '이동 중' : '대기';
    return;
  }
  if (!miniWorld) { box.hidden = true; return; }
  const ent = miniWorld.men.find((m) => m.unitId === cardTarget.unitId);
  if (!ent) { box.hidden = true; return; }
  box.hidden = false;
  let text = '대기';
  if (ent.gatherSim) {
    const g = ent.gatherSim;
    const rk = RES_KO[g.res] || g.res;
    if (g.phase === 'to_node') text = `이동 중 → ${rk} 노드 (${Math.ceil(g.remain)}초)`;
    else if (g.phase === 'gather') text = `채집 중 · ${rk} (남은 ${Math.ceil(g.remain)}초)`;
    else text = `운반 중 · ${rk} (기지까지 ${Math.ceil(g.remain)}초 · 납품 ${g.trips}회)`;
  } else if (ent.job) {
    text = ent.activity === 'build' ? '건설 중 (망치질)' : '건설 부지로 이동 중';
  } else if (ent.activity === 'walking' || ent.walking) {
    text = '이동 중';
  } else if (ent.swimming) {
    text = `수영 중 · 체력 ${Math.round(ent.stamina)}%`;
  }
  el.textContent = text;
}

// 3차 월드: 자원 노드 선택 → 정보 카드 + "이 자원 채집 지시" 버튼
function selectMiniNode(node) {
  if (!miniWorld) return;
  infoToken++;
  miniWorld.selectNode(node.id);
  // 다중 선택 중 노드를 탭하면 선택을 유지한 채 그 노드로 일괄 채집 지시할 수 있게 한다
  if (!miniWorld.getSelectedUnits || miniWorld.getSelectedUnits().length <= 1) { miniWorld.selectMan(null); selectedManUnitId = null; }
  miniWorld.setMarker(null);
  const [la, lo] = miniWorld.field.toLatLng(node.lx, node.lz);
  cardTarget = { type: 'node', node, lat: la, lng: lo };
  const terrNow = zoneInfoAt(la, lo);
  // v2.4.1 — 미점령 구역의 노드도 보이지만 채집은 내 영토에서만 가능
  const mineHere = !!(terrNow && terrNow.mine);
  const ownerNote = mineHere ? '내 구역' : (terrNow && terrNow.owner ? `${terrNow.owner.nickname}${terrNow.owner.protected ? ' · 보호 중' : ''}` : '미점령 — 점령 후 채집 가능');
  $('#infoCard').hidden = false;
  $('#infoKicker').textContent = '채집 자원 노드';
  $('#infoTitle').textContent = `${RES_KO[node.res] || node.res}`;
  $('#infoLatLng').textContent = formatLatLng(la, lo);
  { const terr = terrNow; fillRowsFromTerritory(terr, miniWorld.field.biomeAt(node.lx, node.lz)); }
  const travel = Math.round((Math.hypot(node.x, node.z) / 2.1) * 10) / 10;
  const total = Math.round((travel * 2 + node.gatherSec) * 10) / 10;
  const bonus = node.gatherSec;
  $('#terrBox').innerHTML = `<div class="terr-row"><span class="k">자원</span><b style="color:${RES_COLOR[node.res] || '#fff'}">${RES_KO[node.res] || node.res}</b></div>
    <div class="terr-row"><span class="k">소유</span><span data-testid="node-owner">${ownerNote}</span></div>
    <div class="terr-row"><span class="k">1회 채집량</span><span>${node.amount}</span></div>
    <div class="terr-row"><span class="k">채집 시간</span><span>${bonus}초</span></div>
    <div class="terr-row"><span class="k">왕복 예상</span><span>이동 ${travel}초 × 2 + 채집 ${bonus}초 = ${total}초</span></div>`;
  $('#terrBox').hidden = false;
  $('#statusBox').hidden = true;
  $('#btnApproach').hidden = true; $('#btnClaim').hidden = true; $('#btnAttack').hidden = true;
  const mvNode = $('#btnMoveZone'); if (mvNode) mvNode.hidden = true;
  const btnG = $('#btnGather');
  btnG.hidden = !mineHere;
  const selN = miniWorld.getSelectedUnits ? miniWorld.getSelectedUnits().length : 0;
  btnG.textContent = selN > 1 ? `선택된 인간 ${selN}명 모두 채집 지시` : '이 자원 채집 지시';
  $('#infoActions').hidden = false;
  $('#infoFoot').textContent = mineHere
    ? '지시한 인간이 이 노드까지 걸어가 채집하고, 자원을 들고 기지(창고)로 돌아와 납품해야 창고에 적재됩니다.'
    : '미점령 구역의 자원 노드는 미리 볼 수 있지만, 이 구역을 먼저 점령해야 채집할 수 있습니다.';
  syncJoystickUi();
}

async function assignGatherFromNode() {
  if (!cardTarget || cardTarget.type !== 'node' || !miniWorld || !gameState) return;
  const node = cardTarget.node;
  const tcode = node.tcode || miniWorld.getState().territory;
  if (!tcode) { showToast('채집할 구역이 없습니다.', 'err'); return; }
  const terrNow = gameState.territories.find((t) => t.code === tcode);
  if (!terrNow || !terrNow.mine) { showToast('내 영토에서만 채집할 수 있습니다.', 'err', 2800); return; }
  const stick = gameState.myUnits.filter((u) => u.kind === 'stickman' && u.tcode === tcode);
  if (!stick.length) { showToast('이 구역에 채집을 지시할 인간이 없습니다.', 'err'); return; }
  // v2.2.0 — 다중 선택 상태면 선택된 인간 전원에게 채집 지시
  const selectedIds = miniWorld.getSelectedUnits ? miniWorld.getSelectedUnits() : [];
  let targets = stick.filter((u) => selectedIds.includes(u.id));
  if (!targets.length) targets = [stick.find((u) => !u.gather) || stick[0]];
  let okCount = 0, lastErr = '';
  for (const unit of targets) {
    const r = await apiPost('/api/ed/gather', { unitId: unit.id, nodeId: node.id });
    if (r.ok) okCount++; else lastErr = r.error || '채집 지시 실패';
  }
  if (!okCount) { showToast(lastErr || '채집 지시 실패', 'err'); return; }
  showToast(`⛏️ ${okCount}명 → ${RES_KO[node.res]} 채집 출발 (1회 ${node.amount})`, 'ok', 2600);
  await refreshState();
  if (targets.length === 1) {
    const m = miniWorld && miniWorld.men.find((x) => x.unitId === targets[0].id);
    if (m) selectMiniMan(m);
  } else {
    applyMultiSelection(miniWorld.getSelectedUnits());
  }
}

function clearSelection() {
  infoToken++;
  cardTarget = null;
  selectedGlobeMan = null;
  if (globe) globe.selectMan(null);
  if (miniWorld) { miniWorld.selectMan(null); miniWorld.selectNode(null); miniWorld.setMarker(null); }
  if (regionWorld) { regionWorld.setMarker(null); if (regionWorld.selectMan) regionWorld.selectMan(null); }
  selectedManUnitId = null;
  $('#infoCard').hidden = true;
  $('#statusBox').hidden = true;
  syncJoystickUi();
}

// ===========================================================================
// 카드 버튼
// ===========================================================================
$('#infoClose').addEventListener('click', clearSelection);
$('#btnApproach').addEventListener('click', () => {
  if (!cardTarget) return;
  const r = canvas.getBoundingClientRect();
  goToStage(Math.min(3, stage + 1), { lat: cardTarget.lat, lng: cardTarget.lng, via: 'button', tapPoint: centerPoint() });
});
// v2.5.0 — 2차/3차에서 내 유닛이 선택되어 있으면 그 유닛들로 [군사] 탭 체크를 미리 채운다(출발 구역도 그 유닛들의 구역으로)
function prefillMilFromSelection() {
  if (!gameState) return false;
  const ids = movableSelectedIds();
  if (!ids.length) return false;
  const ownSet = new Set(ownTerritories().map((t) => t.code));
  const units = ids.map((id) => gameState.myUnits.find((u) => u.id === id)).filter((u) => u && ownSet.has(u.tcode));
  if (!units.length) return false;
  const from = units[0].tcode;
  const same = units.filter((u) => u.tcode === from).map((u) => u.id);
  if (!same.length) return false;
  ui.milFrom = from;
  ui.milSelFrom = from;
  ui.milSelected = new Set(same);
  return true;
}

$('#btnClaim').addEventListener('click', () => {
  if (!cardTarget || !cardTarget.code || movePickMode) return;
  prefillMilFromSelection();
  ui.milTarget = cardTarget.code;
  openSheet('military');
});
$('#btnGather').addEventListener('click', () => { assignGatherFromNode(); });
$('#btnAttack').addEventListener('click', () => {
  if (!cardTarget || !cardTarget.code || movePickMode) return;
  prefillMilFromSelection();
  ui.milTarget = cardTarget.code;
  openSheet('military');
});
$('#btnMoveZone').addEventListener('click', () => {
  if (movePickMode) return;
  const ids = movableSelectedIds();
  if (!ids.length) { showToast('이동할 인간을 먼저 선택해 주세요.', 'err', 2200); return; }
  startMovePick(ids);
});

async function claimTerritory(code) {
  if (!gameState) return;
  const target = gameState.territories.find((t) => t.code === code);
  if (!target) { showToast('목표 구역을 찾을 수 없습니다.', 'err'); return; }
  const usable = gameState.myUnits.filter((u) => u.kind === 'stickman' && u.tcode && u.tcode !== '__moving__' && gameState.territories.some((t) => t.code === u.tcode && t.mine));
  if (!usable.length) { showToast('파견할 인간이 없습니다. [생산] 탭에서 인간을 훈련하세요.', 'err'); return; }
  // v2.4.1 — 2차/3차 월드에서 선택해 둔 인간이 있으면 그 선택된 인간들만, 실제로 서 있는 구역에서 파견한다
  const w = controlWorld();
  const selIds = w && w.getSelectedUnits ? w.getSelectedUnits().map(Number) : [];
  const selected = usable.filter((u) => selIds.includes(u.id));
  const toastOk = (r, n) => showToast(`🚩 ${target.mine ? '이동' : '점령'} 파견 완료 — ${r.route.route === 'land' ? '육로' : r.route.route === 'naval' ? '해로' : '항로'} ${r.route.sec}초 후 도착${n > 1 ? ` (${n}명)` : ''}`, 'ok');
  let lastErr = '';
  if (selected.length) {
    const byFrom = new Map();
    for (const u of selected) { if (!byFrom.has(u.tcode)) byFrom.set(u.tcode, []); byFrom.get(u.tcode).push(u.id); }
    let sent = 0;
    for (const [fromCode, ids] of byFrom) {
      const r = await apiPost('/api/ed/move', { kind: 'claim', from: fromCode, to: code, unitIds: ids });
      if (r.ok) { sent++; toastOk(r, ids.length); } else lastErr = r.error || '실패';
    }
    if (sent) { await refreshState(); return; }
    showToast('점령 파견 실패: ' + lastErr, 'err', 3000);
    return;
  }
  // 선택된 인간이 없으면 기존처럼 갈 수 있는 첫 인간 1명만 시도한다
  for (const u of usable) {
    const r = await apiPost('/api/ed/move', { kind: 'claim', from: u.tcode, to: code, unitIds: [u.id] });
    if (r.ok) {
      toastOk(r, 1);
      await refreshState();
      return;
    }
    lastErr = r.error || '실패';
  }
  showToast('점령 파견 실패: ' + lastErr, 'err', 3000);
}

// ===========================================================================
// v2.5.0 — 지도에서 구역 탭 이동 (movePickMode)
//  2차/3차 정보 카드 [다른 구역으로 이동] · [인간] 탭 [이동] · [군사] 탭 [지도에서 고르기]
//  → 상단 배너 + 지구본/2차 지도에서 목적지 구역 탭 → 경로 미리보기 + 출발 확인 바
// ===========================================================================
function routeKoOf(r) { return r === 'land' ? '육로' : r === 'naval' ? '해로' : '항로'; }
function movePickKindKo(kind) { return kind === 'transfer' ? '이동' : kind === 'claim' ? '점령' : '공격'; }

function updateMovePickHighlight() {
  const mp = movePickMode;
  const dest = mp && mp.dest && gameState ? gameState.territories.find((t) => t.code === mp.dest) : null;
  if (globe) globe.setMarker(dest ? dest.lat : null, dest ? dest.lng : null);
  if (regionWorld) {
    if (dest) {
      const [x, z] = regionWorld.field.fromLatLng(dest.lat, dest.lng);
      regionWorld.setMarker(x, z);
    } else regionWorld.setMarker(null);
  }
  drawGlobeOwnership();
}

function renderMovePickUi() {
  const banner = $('#movePickBanner'), bar = $('#movePickBar');
  if (!banner || !bar) return;
  if (!movePickMode) { banner.hidden = true; bar.hidden = true; return; }
  const mp = movePickMode;
  const fromT = gameState ? gameState.territories.find((t) => t.code === mp.from) : null;
  banner.hidden = false;
  $('#movePickText').textContent = `이동할 구역 탭 (유닛 ${mp.unitIds.length}명)`;
  $('#movePickSub').textContent = `출발 ${mp.from}${fromT ? ' · ' + fromT.name : ''}`;
  if (!mp.dest) { bar.hidden = true; return; }
  const dt = gameState ? gameState.territories.find((t) => t.code === mp.dest) : null;
  bar.hidden = false;
  $('#movePickRouteText').textContent = `${mp.from} → ${mp.dest}`;
  $('#movePickNames').textContent = `${fromT ? fromT.name : mp.from} → ${dt ? dt.name : mp.dest}`;
  const detail = $('#movePickDetail');
  detail.classList.remove('ok', 'err');
  if (mp.loading) detail.textContent = '경로 확인 중…';
  else if (mp.error) { detail.textContent = mp.error; detail.classList.add('err'); }
  else if (mp.route) {
    detail.textContent = `${routeKoOf(mp.route.route)} · 거리 ${Math.round(mp.route.dist).toLocaleString('ko-KR')}km · 예상 ${mp.route.sec}초`;
    detail.classList.add('ok');
  } else detail.textContent = '';
  const go = $('#movePickGo');
  if (go) {
    go.textContent = mp.kind === 'claim' ? '점령 출발' : mp.kind === 'attack' ? '공격 출발' : '이동 출발';
    go.disabled = !(mp.route && !mp.error && !mp.loading && !mp.sending && mp.dest && mp.dest !== mp.from);
    go.dataset.kind = mp.kind || '';
  }
}

async function startMovePick(unitIdsIn, { from: fromIn = null } = {}) {
  if (!gameState || !token) { showToast('먼저 닉네임으로 입장하세요.', 'err', 2200); return false; }
  if (busy) { showToast('화면 전환 중입니다. 잠시 후 다시 시도해 주세요.', '', 1800); return false; }
  const ids = [...new Set((unitIdsIn || []).map(Number).filter(Number.isFinite))];
  const ownSet = new Set(ownTerritories().map((t) => t.code));
  let units = ids.map((id) => gameState.myUnits.find((u) => u.id === id)).filter((u) => u && u.tcode && ownSet.has(u.tcode));
  if (fromIn) units = units.filter((u) => u.tcode === fromIn);
  if (!units.length) { showToast('내 구역에 있는 유닛만 이동할 수 있습니다.', 'err', 2600); return false; }
  const from = units[0].tcode;
  const useIds = units.filter((u) => u.tcode === from).map((u) => u.id);
  if (!useIds.length) { showToast('출발 구역에 있는 유닛이 없습니다.', 'err', 2400); return false; }
  if (placeMode) exitPlacement();
  closeSheetSoft();
  clearSelection();
  clearPendingTap();
  movePickMode = { unitIds: useIds, from, dest: null, route: null, error: '', loading: false, kind: null, seq: 0, sending: false };
  resFinderOpen = false;
  renderMovePickUi();
  updateMovePickHighlight();
  renderResFinder();
  if (globe) globe.setAutoRotate(false);
  showToast(`이동할 구역을 탭하세요 — 유닛 ${useIds.length}명 · 출발 ${from}`, '', 2600);
  // 3차(단일 구역 초근접)에 있었다면 전체 지구(0단계)로 부드럽게 빠져나와 가까운·먼 구역을 모두 탭할 수 있게 한다
  if (stage === 3) {
    await goToStage(0, { via: 'button', tapPoint: centerPoint() });
    if (movePickMode) { updateMovePickHighlight(); renderMovePickUi(); }
  }
  return true;
}

function exitMovePick() {
  if (!movePickMode) return;
  movePickMode = null;
  renderMovePickUi();
  updateMovePickHighlight();
  renderResFinder();
}

async function pickMoveDestination(code) {
  if (!movePickMode || !gameState) return;
  const mp = movePickMode;
  const dt = gameState.territories.find((t) => t.code === code);
  if (!dt) return;
  const seq = ++mp.seq;
  mp.dest = code;
  mp.route = null;
  mp.error = '';
  mp.loading = true;
  mp.sending = false;
  mp.kind = dt.mine ? 'transfer' : (!dt.owner ? 'claim' : 'attack');
  if (code === mp.from) {
    mp.loading = false;
    mp.kind = null;
    mp.error = '출발 구역과 같은 구역입니다 — 다른 구역을 탭하세요.';
    renderMovePickUi(); updateMovePickHighlight();
    return;
  }
  if (mp.kind === 'attack') {
    if (dt.owner && dt.owner.protected) {
      mp.loading = false;
      mp.error = `${dt.owner.nickname}님이 초보자 보호 중입니다 — 공격할 수 없습니다.`;
      renderMovePickUi(); updateMovePickHighlight();
      return;
    }
    if (gameState.me && gameState.me.protected) {
      mp.loading = false;
      mp.error = '초보자 보호 중에는 다른 플레이어를 공격할 수 없습니다.';
      renderMovePickUi(); updateMovePickHighlight();
      return;
    }
  }
  renderMovePickUi(); updateMovePickHighlight();
  let r = null;
  try { r = await apiPost('/api/ed/route', { from: mp.from, to: code, unitIds: mp.unitIds }); }
  catch (_) { r = { ok: false, error: '경로 확인 실패 — 연결을 확인해 주세요.' }; }
  if (movePickMode !== mp || mp.seq !== seq) return;
  mp.loading = false;
  if (r && r.ok && r.route) { mp.route = { route: r.route, dist: r.dist, sec: r.sec }; mp.error = ''; }
  else { mp.route = null; mp.error = (r && r.error) || '이 구역으로는 이동할 수 없습니다.'; }
  renderMovePickUi();
}

async function confirmMovePick() {
  if (!movePickMode || !gameState) return;
  const mp = movePickMode;
  if (!mp.dest || mp.loading || mp.sending || mp.error || !mp.route) return;
  const dt = gameState.territories.find((t) => t.code === mp.dest);
  if (!dt) return;
  const kind = dt.mine ? 'transfer' : (!dt.owner ? 'claim' : 'attack');
  mp.sending = true;
  renderMovePickUi();
  let r = null;
  try { r = await apiPost('/api/ed/move', { kind, from: mp.from, to: mp.dest, unitIds: mp.unitIds }); }
  catch (_) { r = { ok: false, error: '이동 요청 실패 — 연결을 확인해 주세요.' }; }
  mp.sending = false;
  if (movePickMode !== mp) return;
  if (!r || !r.ok) {
    showToast((r && r.error) || '이동 실패', 'err', 3200);
    mp.error = (r && r.error) || '이동 실패';
    mp.route = null;
    renderMovePickUi();
    return;
  }
  const n = mp.unitIds.length;
  showToast(`${movePickKindKo(kind)} 출발 — ${mp.from} → ${mp.dest} · ${routeKoOf(r.route.route)} ${r.route.sec}초 후 도착 (${n}명)`, 'ok', 3400);
  exitMovePick();
  await refreshState();
}

function handleMovePickTap(x, y) {
  if (!movePickMode || !gameState) return;
  let lat = null, lng = null;
  if (stage <= 1) {
    if (!globe) return;
    const hit = globe.pick(x, y);
    if (!hit) return;
    if (hit.type === 'man') { lat = hit.man.lat; lng = hit.man.lng; } else { lat = hit.lat; lng = hit.lng; }
  } else if (stage === 2 && regionWorld) {
    const hit = regionWorld.pick(x, y);
    if (!hit) return;
    lat = hit.lat; lng = hit.lng;
  } else { showToast('전체 지구·1차·2차 지도에서 구역을 탭해 주세요.', '', 2000); return; }
  const code = territoryCodeAt(lat, lng);
  const t = code && gameState.territories.find((z) => z.code === code);
  if (!t) { showToast('바다가 아닌 육지 구역을 탭해 주세요.', '', 1800); return; }
  pickMoveDestination(t.code);
}

function setupMovePickUi() {
  const cancel = () => { if (!movePickMode) return; exitMovePick(); showToast('이동을 취소했습니다.', '', 1400); };
  $('#movePickCancel').addEventListener('click', cancel);
  $('#movePickCancelBar').addEventListener('click', cancel);
  $('#movePickGo').addEventListener('click', () => { confirmMovePick(); });
  $('#movePickRepick').addEventListener('click', () => {
    if (!movePickMode) return;
    movePickMode.seq++;
    movePickMode.dest = null; movePickMode.route = null; movePickMode.error = ''; movePickMode.loading = false; movePickMode.kind = null; movePickMode.sending = false;
    renderMovePickUi(); updateMovePickHighlight();
  });
}

// ===========================================================================
// v2.6.0 — 3D 장거리 미사일 발사 (missilePickMode)
//  HUD [미사일 발사] · [군사] 탭 → 상단 배너 + 지구본 목표 구역 탭(빨간 강조) → 사거리·비행시간 → 발사!
// ===========================================================================
function missileDefs() { return (meta && meta.missiles) || []; }
function missileDef(id) { return missileDefs().find((m) => m.id === id) || null; }
function missileInv() { const inv = (gameState && gameState.me && gameState.me.inventory) || {}; return { short_missile: inv.short_missile || 0, long_missile: inv.long_missile || 0 }; }
function missileBaseZones() {
  if (!gameState) return [];
  return gameState.territories.filter((t) => t.mine && (t.buildings || []).some((b) => b.type === 'missile_base' && b.status === 'done'));
}
function updateMissilePickHighlight() {
  const mp = missilePickMode;
  const dest = mp && mp.dest && gameState ? gameState.territories.find((t) => t.code === mp.dest) : null;
  if (globe) globe.setMarker(dest ? dest.lat : null, dest ? dest.lng : null);
  drawGlobeOwnership();
}
function missilePickState() {
  const mp = missilePickMode;
  if (!mp || !gameState) return null;
  const fromT = gameState.territories.find((t) => t.code === mp.baseCode) || null;
  const toT = mp.dest ? (gameState.territories.find((t) => t.code === mp.dest) || null) : null;
  const def = missileDef(mp.item);
  const inv = missileInv();
  const dist = fromT && toT ? distKm(fromT.lat, fromT.lng, toT.lat, toT.lng) : null;
  let error = '';
  if (toT) {
    if (toT.mine) error = '내 구역에는 발사할 수 없습니다';
    else if (toT.owner && toT.owner.protected) error = '상대가 초보자 보호 중이라 발사할 수 없습니다';
    else if (!(inv[mp.item] > 0)) error = `보유한 ${def ? def.ko : '미사일'}가 없습니다 — [생산] 탭에서 제작하세요`;
    else if (def && dist != null && dist > def.rangeKm) {
      const alt = missileDef(mp.item === 'long_missile' ? 'short_missile' : 'long_missile');
      error = mp.item === 'short_missile'
        ? (alt && inv[alt.id] > 0 ? '단거리 미사일 사거리 초과 — 장거리 미사일로 전환하세요' : '단거리 미사일 사거리 초과 — 장거리 미사일을 사용하세요')
        : `${def.ko} 사거리 초과 — 최대 ${def.rangeKm.toLocaleString('ko-KR')}km`;
    }
  }
  const canFire = !!(toT && !error && def && !mp.sending);
  return { fromT, toT, def, inv, dist, error, canFire, flightSec: def ? def.speedSec : null };
}
function renderMissilePickUi() {
  const banner = $('#missileBanner'), bar = $('#missileBar');
  if (!banner || !bar) return;
  if (!missilePickMode) { banner.hidden = true; bar.hidden = true; return; }
  const mp = missilePickMode;
  const inv = missileInv();
  const s = missilePickState();
  banner.hidden = false;
  $('#missileBannerText').textContent = '미사일 목표 구역 탭 (단거리/장거리 선택)';
  $('#missileBannerSub').textContent = `발사 기지 ${mp.baseCode} · 보유 단거리 ${inv.short_missile}발 · 장거리 ${inv.long_missile}발`;
  if (!mp.dest) { bar.hidden = true; return; }
  bar.hidden = false;
  $('#missileTargetText').textContent = s.toT ? `${s.toT.name} (${s.toT.code})` : mp.dest;
  const typesEl = $('#missileTypes');
  if (typesEl) {
    typesEl.innerHTML = missileDefs().map((d) => {
      const own = inv[d.id] || 0;
      return `<button type="button" class="ms-type${d.id === mp.item ? ' active' : ''}" data-ms-item="${d.id}" data-testid="missile-type-${d.id}" ${own > 0 ? '' : 'disabled'}><b>${d.ko} ×${own}</b><span>${d.rangeKm.toLocaleString('ko-KR')}km · 위력 ${d.dmg} · ${d.speedSec}초</span></button>`;
    }).join('');
  }
  const detail = $('#missileDetail');
  detail.classList.remove('ok', 'err');
  if (s.error) { detail.textContent = s.error; detail.classList.add('err'); }
  else if (s.def && s.dist != null && s.toT) {
    detail.textContent = `거리 ${Math.round(s.dist).toLocaleString('ko-KR')}km / 사거리 ${s.def.rangeKm.toLocaleString('ko-KR')}km · ${s.toT.owner ? (s.toT.owner.nickname + ' 구역') : '빈 구역'} · 예상 비행 ${s.flightSec}초`;
    detail.classList.add('ok');
  } else detail.textContent = '';
  const go = $('#missileGo');
  if (go) { go.disabled = !s.canFire; go.textContent = s.def ? `${s.def.ko} 발사!` : '발사!'; }
}
async function startMissilePick() {
  if (!gameState || !token) { showToast('먼저 닉네임으로 입장하세요.', 'err', 2200); return false; }
  if (busy) { showToast('화면 전환 중입니다. 잠시 후 다시 시도해 주세요.', '', 1800); return false; }
  const inv = missileInv();
  const total = inv.short_missile + inv.long_missile;
  if (!total) { showToast('보유한 미사일이 없습니다 — [생산] → 미사일에서 제작하세요.', 'err', 2800); return false; }
  const bases = missileBaseZones();
  if (!bases.length) { showToast('완공된 미사일 기지가 필요합니다 — [건물] → 고급 T3에서 건설하세요.', 'err', 3000); return false; }
  if (placeMode) exitPlacement();
  if (missilePickMode) exitMissilePick();
  closeSheetSoft();
  clearSelection();
  clearPendingTap();
  const item = inv.long_missile > 0 ? 'long_missile' : 'short_missile';
  missilePickMode = { baseCode: bases[0].code, dest: null, item, sending: false };
  resFinderOpen = false;
  renderMissilePickUi();
  updateMissilePickHighlight();
  renderResFinder();
  updateHud();
  if (globe) globe.setAutoRotate(false);
  if (stage === 3 || stage === 2) {
    await goToStage(0, { via: 'button', tapPoint: centerPoint() });
    if (missilePickMode) { renderMissilePickUi(); updateMissilePickHighlight(); }
  }
  showToast('지구본에서 목표 구역을 탭하세요 — 미사일 발사', '', 2400);
  return true;
}
function exitMissilePick() {
  if (!missilePickMode) return;
  missilePickMode = null;
  renderMissilePickUi();
  updateMissilePickHighlight();
  renderResFinder();
  updateHud();
}
function setMissileItem(item) {
  if (!missilePickMode || !missileDef(item)) return;
  if (!(missileInv()[item] > 0)) { showToast('보유한 미사일이 없습니다.', 'err', 1800); return; }
  missilePickMode.item = item;
  renderMissilePickUi();
}
function pickMissileTarget(code) {
  if (!missilePickMode || !gameState) return;
  const t = gameState.territories.find((x) => x.code === code);
  if (!t) return;
  missilePickMode.dest = code;
  renderMissilePickUi();
  updateMissilePickHighlight();
}
async function confirmMissileLaunch() {
  if (!missilePickMode) return;
  const mp = missilePickMode;
  const s = missilePickState();
  if (!s || !s.canFire) return;
  mp.sending = true;
  renderMissilePickUi();
  let r = null;
  try { r = await apiPost('/api/ed/missile/launch', { item: mp.item, fromCode: mp.baseCode, toCode: mp.dest }); }
  catch (_) { r = { ok: false, error: '발사 요청 실패 — 연결을 확인해 주세요.' }; }
  mp.sending = false;
  if (missilePickMode !== mp) return;
  if (!r || !r.ok) {
    showToast((r && r.error) || '발사 실패', 'err', 3200);
    renderMissilePickUi();
    return;
  }
  const destName = s.toT ? s.toT.name : mp.dest;
  showToast(`🚀 ${s.def.ko} 발사! ${destName}까지 ${r.flightSec || s.flightSec}초`, 'ok', 3200);
  exitMissilePick();
  await refreshState();
}
function handleMissilePickTap(x, y) {
  if (!missilePickMode || !gameState) return;
  let lat = null, lng = null;
  if (stage <= 1) {
    if (!globe) return;
    const hit = globe.pick(x, y);
    if (!hit) return;
    if (hit.type === 'man') { lat = hit.man.lat; lng = hit.man.lng; } else { lat = hit.lat; lng = hit.lng; }
  } else if (stage === 2 && regionWorld) {
    const hit = regionWorld.pick(x, y);
    if (!hit) return;
    lat = hit.lat; lng = hit.lng;
  } else { showToast('전체 지구·1차·2차 지도에서 구역을 탭해 주세요.', '', 2000); return; }
  const code = territoryCodeAt(lat, lng);
  const t = code && gameState.territories.find((z) => z.code === code);
  if (!t) { showToast('바다가 아닌 육지 구역을 탭해 주세요.', '', 1800); return; }
  pickMissileTarget(t.code);
}
function setupMissilePickUi() {
  const btn = $('#missileBtn');
  if (btn) btn.addEventListener('click', () => { startMissilePick(); });
  const cancel = () => { if (!missilePickMode) return; exitMissilePick(); showToast('미사일 발사를 취소했습니다.', '', 1400); };
  const c1 = $('#missileCancel'); if (c1) c1.addEventListener('click', cancel);
  const c2 = $('#missileCancelBar'); if (c2) c2.addEventListener('click', cancel);
  const go = $('#missileGo'); if (go) go.addEventListener('click', () => { confirmMissileLaunch(); });
  const rp = $('#missileRepick'); if (rp) rp.addEventListener('click', () => { if (!missilePickMode) return; missilePickMode.dest = null; renderMissilePickUi(); updateMissilePickHighlight(); });
  const ty = $('#missileTypes'); if (ty) ty.addEventListener('click', (e) => { const b = e.target.closest('[data-ms-item]'); if (b) setMissileItem(b.dataset.msItem); });
}

// ===========================================================================
// HUD
// ===========================================================================
function updateHud() {
  if (!gameState) return;
  const me = gameState.me;
  $('#playerChip').hidden = false;
  $('#chipDot').style.background = me.colorHex;
  $('#chipName').textContent = me.nickname;
  $('#chipBadge').hidden = !me.protected;
  // v2.4.1 — 계정 저장(미등록) / 계정(등록 완료) 버튼
  const acctBtn = $('#acctBtn');
  if (acctBtn) {
    acctBtn.hidden = false;
    acctBtn.classList.toggle('saved', !!me.registered);
    acctBtn.dataset.registered = me.registered ? '1' : '0';
    acctBtn.setAttribute('aria-label', me.registered ? '내 계정 (저장 완료)' : '계정 저장');
    const lbl = $('#acctBtnLabel');
    if (lbl) lbl.textContent = me.registered ? '계정' : '계정 저장';
  }
  // 자원 바
  const bar = $('#resBar');
  bar.hidden = false;
  const items = meta.resources.map((r) => {
    const v = Math.floor(me.res[r.key] || 0);
    const pct = Math.max(0, Math.min(100, (v / Math.max(1, me.cap)) * 100));
    const full = v >= me.cap - 0.5;
    const has = v > 0;
    return `<div class="res-chip${full ? ' full' : ''}${has ? ' has' : ' zero'}" data-res="${r.key}" data-testid="res-${r.key}">${resIcon(r.key)}<span class="rname">${RES_SHORT[r.key] || r.ko}</span><b>${v}</b><i class="rbar"><em style="width:${pct.toFixed(1)}%"></em></i></div>`;
  }).join('');
  const now = new Date();
  const kst = now.toLocaleTimeString('ko-KR', { hour12: false, timeZone: 'Asia/Seoul' });
  const online = gameState.players ? gameState.players.filter((p) => gameState.online.includes(p.pid)).length : 0;
  const clock = `<div class="clock" data-testid="game-clock">🕒 ${kst} · 접속 ${Math.max(online, 1)}명</div>`;
  const sig = items + '|' + me.cap;
  if (sig !== ui.resSig) { ui.resSig = sig; bar.innerHTML = items + clock; }
  else { const c = bar.querySelector('.clock'); if (c) c.textContent = `🕒 ${kst} · 접속 ${Math.max(online, 1)}명`; }
  // v2.6.0 — 미사일 발사 HUD 버튼: 미사일을 보유하면 표시 (보유 수 배지)
  const mBtn = $('#missileBtn');
  if (mBtn) {
    const invM = me.inventory || {};
    const nTot = (invM.short_missile || 0) + (invM.long_missile || 0);
    const show = nTot > 0 && !movePickMode && !missilePickMode;
    mBtn.hidden = !show;
    if (show) $('#missileBtnLabel').innerHTML = `미사일 발사 <b data-testid="missile-btn-count">(${nTot})</b>`;
  }
}

function syncStageUi() {
  for (const b of document.querySelectorAll('.steps button')) {
    const on = Number(b.dataset.step) === stage;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  const zo = $('#btnZoomOut');
  zo.disabled = stage === 0 || busy;
  const terr = cardTarget ? territoryFor(cardTarget.lat, cardTarget.lng) : null;
  const where = terr ? terr.name : '';
  if (!busy) $('#status').textContent = `v2.6.0 · ${STEP_NAMES[stage]}${quality === 'low' ? ' · LITE' : ''}${where ? ' · ' + where : ''}`;
  const hints = [
    '드래그 회전 · 휠/핀치 확대 · 지역을 연속 두 번 터치하면 쑥 들어가 1차 확대',
    '한 손가락(좌클릭) 드론 이동 · 두 손가락(우클릭/Shift) 회전 · 핀치/휠 확대 · 연속 두 번 터치 → 2차',
    '한 손가락 드론 이동 · 두 손가락 회전/확대 · 길게 눌러 드래그 다중 선택 · 연속 두 번 터치 → 3차',
    '인간 탭/길게 눌러 박스 선택 → 조이스틱 이동 · 한 손가락 드론 이동 · 두 손가락 회전/확대 · 노드 탭 → 채집 지시'
  ];
  $('#hint').textContent = hints[stage];
  const rot = isAutoRotate();
  $('#btnRotate').setAttribute('aria-pressed', rot ? 'true' : 'false');
  $('#btnRotate').firstChild.textContent = rot ? '자동 회전 ' : '자동 회전 ';
  syncJoystickUi();
  renderResFinder();
}

// ===========================================================================
// v2.4.0 — 자원 찾기: 자원별 구역 필터 · 지구본 강조 · 가까운 구역으로 이동
// ===========================================================================
function filterZones(key) {
  if (!gameState || !key) return [];
  return gameState.territories.filter((t) => Array.isArray(t.resources) && t.resources.includes(key));
}
function distKm(lat1, lng1, lat2, lng2) {
  const R = 6371, toR = Math.PI / 180;
  const dLat = (lat2 - lat1) * toR, dLng = (lng2 - lng1) * toR;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toR) * Math.cos(lat2 * toR) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}
function homeOrCameraRef() {
  const home = gameState ? gameState.territories.find((t) => t.mine) : null;
  if (home) return { lat: home.lat, lng: home.lng, label: '내 구역 기준' };
  if (globe) { const s = globe.getState(); return { lat: s.lat, lng: s.lng, label: '현재 시점 기준' }; }
  return { lat: 0, lng: 0, label: '현재 시점 기준' };
}
function renderResFinder() {
  const root = $('#resFinder');
  if (!root) return;
  root.hidden = !gameState || stage > 1 || !!movePickMode || !!missilePickMode;
  const toggle = $('#rfToggle'), panel = $('#rfPanel');
  toggle.setAttribute('aria-expanded', resFinderOpen ? 'true' : 'false');
  panel.hidden = !resFinderOpen;
  if (resFilter) {
    const cnt = filterZones(resFilter).length;
    $('#rfToggleLabel').textContent = `${RES_SHORT[resFilter] || RES_KO[resFilter] || resFilter} 찾기`;
    const cEl = $('#rfToggleCount'); cEl.hidden = false; cEl.textContent = `${cnt}곳`;
    toggle.style.setProperty('--rfc', RES_COLOR[resFilter] || '#8fc0ff');
    toggle.classList.add('has-filter');
  } else {
    $('#rfToggleLabel').textContent = '자원 찾기';
    const cEl = $('#rfToggleCount'); cEl.hidden = true; cEl.textContent = '';
    toggle.classList.remove('has-filter');
  }
  if (!resFinderOpen) return;
  const countMap = {};
  if (gameState) for (const t of gameState.territories) for (const r of (t.resources || [])) countMap[r] = (countMap[r] || 0) + 1;
  $('#rfChips').innerHTML = FILTER_RES_ORDER.map((k) => {
    const on = resFilter === k;
    return `<button type="button" class="rf-chip${on ? ' active' : ''}" data-rf-res="${k}" data-testid="rf-${k}" aria-pressed="${on ? 'true' : 'false'}" style="--rfc:${RES_COLOR[k] || '#8fc0ff'}">${resIcon(k)}<span>${RES_SHORT[k] || RES_KO[k] || k}</span><b>${countMap[k] || 0}</b></button>`;
  }).join('') + `<button type="button" class="rf-chip rf-clear${resFilter ? '' : ' disabled'}" data-rf-clear="1" data-testid="rf-clear">해제</button>`;
  const out = $('#rfResult');
  if (!resFilter) {
    out.innerHTML = `<p class="rf-empty">자원을 고르면 지구본에서 그 자원이 있는 구역이 강조됩니다.</p>`;
    return;
  }
  const list = filterZones(resFilter);
  const ref = homeOrCameraRef();
  const nearest = list.map((t) => ({ t, d: distKm(ref.lat, ref.lng, t.lat, t.lng) })).sort((a, b) => a.d - b.d).slice(0, 4);
  out.innerHTML = `<div class="rf-count" data-testid="rf-count"><i style="background:${RES_COLOR[resFilter] || '#fff'}"></i><b>${RES_SHORT[resFilter] || resFilter} 구역 ${list.length}개</b><span>${ref.label}</span></div>`
    + nearest.map(({ t, d }) => `<div class="rf-row" data-rf-goto="${t.code}" data-testid="rf-goto-${t.code}"><div class="rf-info"><b>${t.name}</b><span>${t.code} · ${t.biomeKo} · ${Math.round(d).toLocaleString('ko-KR')} km</span></div><button type="button" class="rf-go" data-rf-goto="${t.code}">이동</button></div>`).join('');
}
function setResourceFilter(key) {
  resFilter = key && RES_COLOR[key] ? key : null;
  window.__resFilter = resFilter;
  drawGlobeOwnership();
  renderResFinder();
  if (ui.sheetTab === 'map' && !$('#sheet').hidden) {
    const ae = document.activeElement;
    if (!ae || !$('#sheet').contains(ae)) renderSheet();
  }
}
async function focusResourceZone(code) {
  if (!gameState || busy) return;
  const t = gameState.territories.find((x) => x.code === code);
  if (!t) return;
  resFinderOpen = false;
  renderResFinder();
  if (!(activeKind === 'globe' && stage <= 1)) {
    await goToStage(0, { via: 'button' });
    await sleep(80);
  }
  if (!globe) return;
  globe.setAutoRotate(false);
  const curD = globe.getState().distance || globe.fitDistance();
  const d = Math.min(globe.fitDistance(), Math.max(1.85, curD));
  await globeTween(t.lat, t.lng, d, 750, easeInOutCubic);
  selectPoint(t.lat, t.lng, 'globe');
  syncStageUi();
}
function setupResFinder() {
  const toggle = $('#rfToggle');
  if (!toggle) return;
  toggle.addEventListener('click', () => { resFinderOpen = !resFinderOpen; renderResFinder(); });
  $('#rfClose').addEventListener('click', () => { resFinderOpen = false; renderResFinder(); });
  $('#rfChips').addEventListener('click', (e) => {
    if (e.target.closest('[data-rf-clear]')) { setResourceFilter(null); return; }
    const b = e.target.closest('[data-rf-res]');
    if (b) setResourceFilter(resFilter === b.dataset.rfRes ? null : b.dataset.rfRes);
  });
  $('#rfResult').addEventListener('click', (e) => {
    const g = e.target.closest('[data-rf-goto]');
    if (g) focusResourceZone(g.dataset.rfGoto);
  });
}
function isAutoRotate() {
  if (activeKind === 'globe') return globe && globe.autoRotate;
  if (activeKind === 'region' && regionWorld) return regionWorld.rig.autoRotate;
  if (activeKind === 'mini' && miniWorld) return miniWorld.rig.autoRotate;
  return false;
}
function setAutoRotate(v) {
  if (globe) globe.setAutoRotate(v);
  if (regionWorld) regionWorld.rig.autoRotate = v;
  if (miniWorld) miniWorld.rig.autoRotate = v;
  syncStageUi();
}
function showToast(msg, kind = '', ms = 2400) {
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'toast ' + kind;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

// ===========================================================================
// 조이스틱 · 스태미나
// ===========================================================================
const joyEl = $('#joystick'), joyKnob = $('#joyKnob');
let joyActive = false, joyId = null;
function controlWorld() {
  if (stage === 3 && miniWorld) return miniWorld;
  if (stage === 2 && regionWorld) return regionWorld;
  return null;
}
function syncJoystickUi() {
  const w = controlWorld();
  const sel = w && w.getControl ? w.getControl() : null;
  const show = !!sel && !busy;
  joyEl.hidden = !show;
  if (!show) { if (joyActive) clearJoystick(); $('#staminaWrap').hidden = true; }
  else updateStaminaUi();
}
function joyVec(e) {
  const r = joyEl.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let dx = e.clientX - cx, dy = e.clientY - cy;
  const max = r.width * 0.34;
  const m = Math.hypot(dx, dy);
  if (m > max) { dx = dx / m * max; dy = dy / m * max; }
  return { dx, dy, nx: dx / max, ny: dy / max };
}
joyEl.addEventListener('pointerdown', (e) => {
  if (joyEl.hidden) return;
  const w = controlWorld();
  if (!w) return;
  e.preventDefault(); e.stopPropagation();
  joyActive = true; joyId = e.pointerId;
  try { joyEl.setPointerCapture(e.pointerId); } catch (_) {}
  const v = joyVec(e);
  joyKnob.style.transform = `translate(${v.dx}px, ${v.dy}px)`;
  w.setInput(v.nx, v.ny);
});
joyEl.addEventListener('pointermove', (e) => {
  if (!joyActive || e.pointerId !== joyId) return;
  const w = controlWorld();
  if (!w) return;
  e.preventDefault(); e.stopPropagation();
  const v = joyVec(e);
  joyKnob.style.transform = `translate(${v.dx}px, ${v.dy}px)`;
  w.setInput(v.nx, v.ny);
});
function joyEnd(e) {
  if (!joyActive || e.pointerId !== joyId) return;
  joyActive = false; joyId = null;
  joyKnob.style.transform = 'translate(0px, 0px)';
  const w = controlWorld();
  if (w) w.clearInput();
  schedulePosSync(true);
}
joyEl.addEventListener('pointerup', joyEnd);
joyEl.addEventListener('pointercancel', joyEnd);
joyEl.addEventListener('lostpointercapture', joyEnd);
function clearJoystick() {
  joyActive = false; joyId = null;
  joyKnob.style.transform = 'translate(0px, 0px)';
  const w = controlWorld();
  if (w) w.clearInput();
}
function updateStaminaUi() {
  const wrap = $('#staminaWrap');
  const w = controlWorld();
  if (!w) { wrap.hidden = true; return; }
  const c = w.getControl ? w.getControl() : null;
  if (!c) { wrap.hidden = true; return; }
  if (!c.swimming && c.stamina >= 99) { wrap.hidden = true; return; }
  wrap.hidden = false;
  wrap.classList.toggle('low', c.stamina < 35);
  $('#staminaLabel').textContent = c.swimming ? `수영 체력 ${c.stamina}%` : `체력 회복 ${c.stamina}%`;
  $('#staminaBar').style.width = c.stamina + '%';
}

// 위치 서버 동기화 (조이스틱 이동/걷기) — 2차·3차 월드 공통
let posSyncAcc = 0, posLast = '';
function schedulePosSync(force = false) {
  const w = controlWorld();
  if (!w || !token || !w.selectedUnit) return;
  const srv = w.unitLocalToServer ? w.unitLocalToServer(w.selectedUnit) : null;
  if (!srv) return;
  const key = `${srv.unitId}:${srv.x}:${srv.z}:${srv.heading}`;
  if (!force && key === posLast) return;
  posLast = key;
  apiPost('/api/ed/position', srv).catch(() => {});
}
function positionSyncTick(dt) {
  if (stage < 2) return;
  const w = controlWorld();
  if (!w) return;
  posSyncAcc += dt;
  const c = w.getControl ? w.getControl() : null;
  if (c && (c.walking || c.swimming) && posSyncAcc > 0.7) { posSyncAcc = 0; schedulePosSync(); }
  else if (posSyncAcc > 3) { posSyncAcc = 0; schedulePosSync(); }
}

// ===========================================================================
// 메뉴 시트 (캐릭터 / 건물 / 생산 / 연구 / 군사 / 지도)
// ===========================================================================
const TABS = [
  { id: 'char', ko: '인간' }, { id: 'build', ko: '건물' }, { id: 'craft', ko: '생산' },
  { id: 'research', ko: '연구' }, { id: 'military', ko: '군사' }, { id: 'map', ko: '지도' }
];
function openSheet(tab) {
  if (movePickMode) exitMovePick(); // v2.5.0 — 시트을 열면 지도 구역 고르기 모드는 종료
  if (missilePickMode) exitMissilePick(); // v2.6.0 — 시트를 열면 미사일 목표 고르기 종료
  ui.sheetTab = tab;
  $('#sheet').hidden = false;
  for (const b of document.querySelectorAll('#menuTabs button')) b.classList.toggle('active', b.dataset.tab === tab);
  // 기본 선택값
  const ownTerrs = ownTerritories();
  if (!ui.buildTerr || !ownTerrs.some((t) => t.code === ui.buildTerr)) {
    const cur = lastPoint ? territoryFor(lastPoint.lat, lastPoint.lng) : null;
    ui.buildTerr = cur && cur.mine ? cur.code : (ownTerrs[0] ? ownTerrs[0].code : null);
  }
  if (!ui.milFrom || !ownTerrs.some((t) => t.code === ui.milFrom)) ui.milFrom = ownTerrs[0] ? ownTerrs[0].code : null;
  if (!ui.milTarget) {
    const cur = lastPoint ? territoryFor(lastPoint.lat, lastPoint.lng) : null;
    ui.milTarget = cur && !cur.mine ? cur.code : null;
  }
  renderSheet();
  $('#sheet').scrollTop = 0;
}
function closeSheet() {
  ui.sheetTab = null;
  $('#sheet').hidden = true;
  for (const b of document.querySelectorAll('#menuTabs button')) b.classList.remove('active');
}
function closeSheetSoft() { if (ui.sheetTab) closeSheet(); }
function ownTerritories() {
  if (!gameState) return [];
  return gameState.territories.filter((t) => t.mine);
}
function costHtml(cost) {
  return Object.entries(cost || {}).map(([k, v]) => `${RES_SHORT[k] || k} ${v}`).join(' · ');
}
function subTabs(kind, defs) {
  const cur = ui.sub[kind];
  return `<div class="subtabs" data-sub-kind="${kind}" data-testid="subtabs-${kind}">${defs.map(([id, ko]) => `<button type="button" class="subtab ${cur === id ? 'active' : ''}" data-sub="${kind}" data-sub-val="${id}" data-testid="sub-${kind}-${id}">${ko}</button>`).join('')}</div>`;
}
function canAffordMe(cost) {
  if (!gameState) return false;
  return Object.entries(cost || {}).every(([k, v]) => (gameState.me.res[k] || 0) + 1e-6 >= v);
}
function doneBuildingSet() {
  if (!gameState) return new Set();
  return new Set(gameState.buildings.filter((b) => b.status === 'done').map((b) => b.type));
}
function renderSheet(opts = {}) {
  if (!ui.sheetTab || !gameState) return;
  const tabsEl = $('#sheetTabs');
  tabsEl.innerHTML = TABS.map((t) => `<button type="button" data-stab="${t.id}" class="${t.id === ui.sheetTab ? 'active' : ''}">${t.ko}</button>`).join('');
  const body = $('#sheetBody');
  const fn = { char: renderCharTab, build: renderBuildTab, craft: renderCraftTab, research: renderResearchTab, military: renderMilitaryTab, map: renderMapTab }[ui.sheetTab];
  const prevScroll = body.scrollTop;
  body.innerHTML = fn ? fn() : '';
  body.scrollTop = opts.keepScroll ? prevScroll : 0;
}

function renderCharTab() {
  const st = gameState;
  const units = st.myUnits.filter((u) => u.kind === 'stickman');
  const veh = st.myUnits.filter((u) => u.kind !== 'stickman');
  const terrName = (code) => { const t = st.territories.find((x) => x.code === code); return t ? t.name : (code === '__moving__' ? '이동 중' : code || '—'); };
  const slots = [['weapon', '무기'], ['armor', '방어구'], ['helmet', '헬멧'], ['acc', '보조']];
  const inv = st.me.inventory || {};
  const roleOpts = meta.roles.map((r) => `<option value="${r.key}">${r.ko}</option>`).join('');
  let html = `<div class="grp-title">내 인간 ${units.length}명 · 유닛 한도 ${st.me.unitCap.used}/${st.me.unitCap.cap}</div>`;
  if (!units.length) html += `<div class="empty">아직 인간이 없습니다. [생산] 탭에서 훈련하세요.</div>`;
  for (const u of units) {
    const eq = u.equip || {};
    let eqHtml = '';
    for (const [slot, ko] of slots) {
      const items = meta.equipment.filter((e) => e.cat === 'personal' && e.slot === slot && (inv[e.id] || 0) > 0);
      const opts = `<option value="none">${ko}: 없음</option>` + items.map((e) => `<option value="${e.id}" ${eq[slot] === e.id ? 'selected' : ''}>${e.ko} +${slot === 'weapon' ? '공' + e.attack : '방' + e.defense} (보유 ${inv[e.id]})</option>`).join('');
      eqHtml += `<select class="mini-select" data-act="equip" data-unit="${u.id}" data-slot="${slot}" data-testid="equip-${u.id}-${slot}">${opts}</select>`;
    }
    const uTerr = st.territories.find((t) => t.code === u.tcode);
    const uNodes = uTerr ? (uTerr.nodes || []) : [];
    const gCur = u.gather ? u.gather.nodeId : '';
    const gOpts = `<option value="">채집 안 함</option>` + uNodes.map((n) => `<option value="${n.id}" ${gCur === n.id ? 'selected' : ''}>${RES_KO[n.res] || n.res} (${n.amount}/회)</option>`).join('');
    const gText = u.gather ? ` · ${u.gather.phase === 'to_node' ? '이동 중' : u.gather.phase === 'gather' ? '채집 중' : '운반 중'} (${RES_KO[u.gather.res] || u.gather.res}, 납품 ${u.gather.trips}회)` : '';
    html += `<div class="item-card" data-unit-card="${u.id}">
      <div class="item-head"><span class="item-name">${u.name} <span class="item-sub">#${u.id}</span></span><span class="tag">${terrName(u.tcode)}</span></div>
      <div class="item-stats">공격 ${u.stats.attack} · 방어 ${u.stats.defense} · 사거리 ${u.stats.range} · 역할 ${(meta.roles.find((r) => r.key === u.role) || {}).ko || u.role}${gText}</div>
      <div class="item-actions">
        <select class="mini-select" data-act="role" data-unit="${u.id}" data-testid="role-${u.id}">${roleOpts.replace(`value="${u.role}"`, `value="${u.role}" selected`)}</select>
        <button class="mini-btn primary" data-act="focus-unit" data-unit="${u.id}" data-testid="focus-unit-${u.id}">3차에서 조종</button>
        <button class="mini-btn" data-act="unit-move" data-unit="${u.id}" data-testid="unit-move-${u.id}" ${u.moving || !u.tcode || u.tcode === '__moving__' ? 'disabled' : ''}>이동</button>
      </div>
      <div class="item-actions">
        <select class="mini-select" data-act="gather-node" data-unit="${u.id}" data-testid="gather-${u.id}">${gOpts}</select>
      </div>
      <div class="item-actions">${eqHtml}</div>
    </div>`;
  }
  if (veh.length) {
    html += `<div class="grp-title">차량 · 선박 · 항공기 ${veh.length}기</div><div class="card-grid">`;
    for (const v of veh) {
      const ko = meta.equipment.find((e) => e.id === v.kind)?.ko || v.kind;
      html += `<div class="item-card"><div class="item-head"><span class="item-name">${ko} <span class="item-sub">#${v.id}</span></span><span class="tag">${terrName(v.tcode)}</span></div>
        <div class="item-stats">공격 ${v.stats.attack} · 방어 ${v.stats.defense} · 사거리 ${v.stats.range} · 속도 ${v.stats.speed}</div></div>`;
    }
    html += `</div>`;
  }
  html += `<p class="item-desc" style="margin-top:10px">역할: 채집 + 채집 대상 노드로 왕복(이동→채집→운반→납품) · 건설 + 건설 속도 · 연구 + 연구 속도 · 전투 공격/방어 보정 · 정찰 사거리 보정. 채집은 가서 캐고 기지로 돌아와 납품해야 창고에 적재됩니다.</p>`;
  return html;
}

function renderBuildTab() {
  const st = gameState;
  const own = ownTerritories();
  if (!own.length) return `<div class="empty">소유한 영토가 없습니다.</div>`;
  const sel = ui.buildTerr || own[0].code;
  const terr = st.territories.find((t) => t.code === sel) || own[0];
  const done = doneBuildingSet();
  const blds = st.buildings.filter((b) => b.tcode === terr.code);
  let html = `<div class="bar-line"><span class="item-sub">건설할 구역</span><select class="mini-select" data-act="build-terr" data-testid="build-terr">${own.map((t) => `<option value="${t.code}" ${t.code === terr.code ? 'selected' : ''}>${t.name}</option>`).join('')}</select><span class="tag">${terr.biomeKo}</span></div>`;
  const building = blds.filter((b) => b.status === 'building');
  const doneB = blds.filter((b) => b.status === 'done');
  html += `<div class="grp-title">진행 중 공사 ${building.length} · 완공 ${doneB.length}</div>`;
  if (!blds.length) html += `<div class="empty">아직 건물이 없습니다. 아래에서 첫 건물을 지어보세요.</div>`;
  for (const b of building) {
    const info = meta.buildings.find((x) => x.id === b.type);
    const pct = Math.max(0, Math.min(100, Math.round((1 - b.remain / Math.max(0.01, b.total)) * 100)));
    html += `<div class="list-row" data-bld="${b.type}"><div class="grow"><div class="name">${info ? info.ko : b.type}</div><div class="sub">${info ? info.desc : ''}</div><div class="progress"><i style="width:${pct}%"></i></div></div><span class="tag warn">공사 중 ${pct}% · ${fmtSec(b.remain)}</span></div>`;
  }
  html += subTabs('build', [['1', '기초 T1'], ['2', '중급 T2'], ['3', '고급 T3']]);
  const tier = Number(ui.sub.build) || 1;
  const tiers = [[1, '기초 건물 (45초~1분 30초)'], [2, '중급 건물 (2분~4분 · 작업장 필요)'], [3, '고급 건물 (5분~8분 · 연구소 필요)']];
  for (const [tierN, title] of tiers) {
    if (tierN !== tier) continue;
    html += `<div class="grp-title">${title}</div><div class="card-grid">`;
    for (const b of meta.buildings.filter((x) => x.tier === tierN)) {
      const reqOk = !b.req || done.has(b.req);
      const afford = canAffordMe(b.cost);
      const hasIt = blds.some((x) => x.type === b.id);
      const btn = !reqOk ? `<button class="mini-btn" disabled>${meta.buildings.find((x) => x.id === b.req).ko} 필요</button>`
        : `<button class="mini-btn primary" data-act="build" data-type="${b.id}" data-tcode="${terr.code}" data-testid="build-${b.id}" ${afford ? '' : 'disabled'}>${hasIt ? '추가 건설 · 위치 골라 짓기' : '위치 골라 짓기'}</button>`;
      html += `<div class="item-card ${reqOk ? '' : 'locked'}" data-building="${b.id}">
        <div class="item-head"><span class="item-name">${b.ko}</span><span class="tag">${fmtSec(b.sec)}${b.def ? ` · 방어 +${b.def}` : ''}</span></div>
        <div class="item-desc">${b.desc}</div>
        <div class="item-cost">${costChips(b.cost)}</div>
        <div class="item-actions">${btn}</div>
      </div>`;
    }
    html += `</div>`;
  }
  return html;
}

function renderCraftTab() {
  const st = gameState;
  const inv = st.me.inventory || {};
  const done = doneBuildingSet();
  const tech = st.me.research || {};
  let html = '';
  if (st.crafting.length) {
    st.crafting.forEach((c, ci) => {
      const info = meta.equipment.find((x) => x.id === c.item) || meta.stickman;
      if (ci === 0) {
        const pct = Math.max(0, Math.min(100, Math.round((1 - c.remain / Math.max(0.01, c.total)) * 100)));
        html += `<div class="list-row" data-crafting="${c.item}"><div class="grow"><div class="name">제작 중: ${info.ko}</div><div class="progress"><i style="width:${pct}%"></i></div><div class="sub">${pct}% · 남은 시간 ${fmtSec(c.remain)}</div></div><span class="tag warn">제작 중</span></div>`;
      } else {
        html += `<div class="list-row" data-craft-queue="${c.item}"><div class="grow"><div class="name">대기 ${ci}번째: ${info.ko}</div><div class="sub">앞 품목 완료 후 시작 · 예상 ${fmtSec(c.total)}</div></div><span class="tag">대기</span></div>`;
      }
    });
  } else {
    html += `<div class="empty">생산 대기 중인 품목이 없습니다.</div>`;
  }
  function card(item, cat) {
    const reqBuilding = meta.buildings.find((b) => b.id === item.req);
    const reqOk = item.req === 'shelter' ? true : done.has(item.req);
    const techOk = !item.tech || (tech[item.tech] || 0) > 0;
    const afford = canAffordMe(item.cost);
    const owned = inv[item.id] || 0;
    const stats = item.cat === 'missile'
      ? `사거리 ${item.rangeKm.toLocaleString('ko-KR')}km · 위력 ${item.dmg} · 비행 ${item.speedSec}초`
      : item.cat === 'personal'
      ? (item.slot === 'weapon' ? `공격 ${item.attack} · 사거리 ${item.range}` : `방어 +${item.defense}`)
      : (item.id === 'stickman' ? `기본 인간 · 유닛 한도 ${st.me.unitCap.used}/${st.me.unitCap.cap}` : `공격 ${item.attack} · 사거리 ${item.range} · 방어 ${item.defense} · 속도 ${item.speed}`);
    const lock = !reqOk ? `${reqBuilding ? reqBuilding.ko : item.req} 필요` : !techOk ? `${meta.research.find((r) => r.id === item.tech).ko} 연구 필요` : '';
    const btn = lock ? `<button class="mini-btn" disabled>${lock}</button>`
      : `<button class="mini-btn primary" data-act="craft" data-item="${item.id}" data-testid="craft-${item.id}" ${afford ? '' : 'disabled'}>제작 ${fmtSec(item.sec)}</button>`;
    return `<div class="item-card ${lock ? 'locked' : ''}" data-item="${item.id}">
      <div class="item-head"><span class="item-name">${item.ko}${owned ? ` <span class="item-sub">보유 ${owned}${item.cat === 'missile' ? '발' : ''}</span>` : ''}</span><span class="tag">${stats}</span></div>
      <div class="item-desc">${item.desc}${item.upkeep && Object.keys(item.upkeep).length ? ` · 유지비 ${costHtml(item.upkeep)}/분` : ''}</div>
      <div class="item-cost">${costChips(item.cost)}</div>
      <div class="item-actions">${btn}</div>
    </div>`;
  }
  const curCat = ui.sub.craft || 'personal';
  const craftCats = (meta.craftCats && meta.craftCats.length ? meta.craftCats : [{ id: 'personal', ko: '개인' }, { id: 'ground', ko: '지상' }, { id: 'naval', ko: '해상' }, { id: 'air', ko: '항공' }]).map((c) => [c.id, c.ko]);
  if (!craftCats.some(([id]) => id === 'missile')) craftCats.push(['missile', '미사일']);
  html += subTabs('craft', craftCats);
  if (curCat === 'personal') html += `<div class="grp-title">인간 훈련</div><div class="card-grid">${card(meta.stickman)}</div>`;
  const groups = [['personal', '개인 장비 · 무기 13종 (무기 제작소 / 장비 제작소)'], ['ground', '지상 장비 6종'], ['naval', '해상 장비 5종 (항구)'], ['air', '항공 장비 4종 (공항)'], ['missile', '미사일 2종 (미사일 기지 — 소모품 · 발사는 HUD [미사일 발사])']];
  for (const [cat, title] of groups) {
    if (cat !== curCat) continue;
    html += `<div class="grp-title">${title}</div><div class="card-grid">${meta.equipment.filter((e) => e.cat === cat).map((e) => card(e)).join('')}</div>`;
  }
  html += `<p class="item-desc">제작은 대기열에 최대 5개까지 쌓이며, 앞 품목부터 순서대로 천천히 완성됩니다.</p>`;
  return html;
}

function renderResearchTab() {
  const st = gameState;
  const done = doneBuildingSet();
  const rq = st.me.research_queue;
  const levels = st.me.research || {};
  let html = '';
  if (rq) {
    const info = meta.research.find((r) => r.id === rq.tech);
    const pct = Math.round((1 - rq.remain / rq.total) * 100);
    html += `<div class="list-row"><div class="grow"><div class="name">연구 중: ${info.ko}</div><div class="progress"><i style="width:${pct}%"></i></div><div class="sub">남은 시간 ${Math.ceil(rq.remain)}초</div></div><span class="tag warn">연구 중</span></div>`;
  } else html += `<div class="empty">진행 중인 연구가 없습니다. 연구소를 지으면 기술을 연구할 수 있습니다.</div>`;
  html += subTabs('research', [['1', '기초 T1'], ['2', '중급 T2'], ['3', '고급 T3']]);
  const curTier = Number(ui.sub.research) || 1;
  const tiers = [[1, 'T1 기초 기술 (연구소)'], [2, 'T2 중급 기술 (연구소)'], [3, 'T3 고급 기술 (고급 연구 시설)']];
  for (const [tier, title] of tiers) {
    if (tier !== curTier) continue;
    html += `<div class="grp-title">${title}</div><div class="card-grid">`;
    for (const r of meta.research.filter((x) => x.tier === tier)) {
      const lv = levels[r.id] || 0;
      const need = r.req || (tier >= 3 ? 'advlab' : 'lab');
      const hasB = done.has(need);
      const afford = canAffordMe(r.cost);
      const btn = lv >= 1 ? `<span class="tag ok">완료 Lv.${lv}</span>`
        : !hasB ? `<span class="tag">${meta.buildings.find((b) => b.id === need).ko} 필요</span>`
        : `<button class="mini-btn primary" data-act="research" data-tech="${r.id}" data-testid="research-${r.id}" ${afford && !rq ? '' : 'disabled'}>연구 ${r.sec}초</button>`;
      html += `<div class="item-card ${lv >= 1 || !hasB ? 'locked' : ''}" data-tech="${r.id}">
        <div class="item-head"><span class="item-name">${r.ko}</span><span class="tag">${lv >= 1 ? 'Lv.' + lv : 'T' + r.tier}</span></div>
        <div class="item-desc">${r.desc}</div>
        <div class="item-cost">${costChips(r.cost)}</div>
        <div class="item-actions">${btn}</div>
      </div>`;
    }
    html += `</div>`;
  }
  return html;
}

// ===========================================================================
// v2.5.0 — [군사] 탭: 구역 검색 필터 · 빠른 대상 칩 · 전체 선택/해제 · 지도에서 고르기
// ===========================================================================
function milOptLabel(t, st, onlineSet) {
  const owner = t.owner
    ? (t.owner.nickname + (t.owner.pid === st.me.pid ? ' · 나' : '') + (onlineSet.has(t.owner.pid) ? ' · 온라인' : '') + (t.owner.protected ? ' · 보호 중' : ''))
    : '빈 구역';
  return `${t.name} (${t.code}) — ${owner}${t.biomeKo ? ' · ' + t.biomeKo : ''}`;
}

function milFilterState() {
  const st = gameState;
  const own = ownTerritories();
  const from = ui.milFrom && own.some((t) => t.code === ui.milFrom) ? ui.milFrom : (own[0] ? own[0].code : null);
  const fromT = from ? st.territories.find((t) => t.code === from) : null;
  const units = fromT ? fromT.units.filter((u) => u.mine) : [];
  // v2.4.1 — 체크박스 선택 상태는 ui.milSelected에 보관: 기본은 모두 미체크, 출발 구역이 바뀌면 초기화, 현재 구역의 내 유닛만 유지
  if (!(ui.milSelected instanceof Set)) ui.milSelected = new Set();
  if (ui.milSelFrom !== from) { ui.milSelected.clear(); ui.milSelFrom = from; }
  { const valid = new Set(units.map((u) => u.id)); for (const id of [...ui.milSelected]) if (!valid.has(id)) ui.milSelected.delete(id); }
  const targets = st.territories.filter((t) => t.code !== from);
  const onlineSet = new Set(st.online || []);
  // v2.2.0 — 실제 국가명 대신 "참가 플레이어 기준"으로 대상을 묶는다: 온라인 플레이어 → 내 구역 → 인접 빈 구역 → 그 외
  const onlineAll = targets.filter((t) => t.owner && onlineSet.has(t.owner.pid) && !t.mine);
  const mineAll = targets.filter((t) => t.mine);
  const adjAll = targets.filter((t) => !t.owner && fromT && (fromT.neighbors || []).includes(t.code));
  const used = new Set([...onlineAll, ...mineAll, ...adjAll].map((t) => t.code));
  const restAll = targets.filter((t) => !used.has(t.code));
  // v2.5.0 — 구역 번호·이름·바이옴·자원·플레이어 닉네임으로 즉시 필터 (예: 28, 산악, 석탄, 닉네임)
  const q = (ui.milSearch || '').trim().toLowerCase();
  const words = q ? q.split(/\s+/).filter(Boolean) : [];
  const match = (t) => {
    if (!words.length) return true;
    const res = (t.resources || []).map((k) => `${RES_SHORT[k] || ''} ${RES_KO[k] || ''} ${k}`);
    const hay = [
      t.code, t.name, t.zoneNo != null ? `구역 ${t.zoneNo}` : '', String(t.zoneNo != null ? t.zoneNo : ''),
      t.biomeKo || '', t.continentKo || '', t.owner ? t.owner.nickname : '빈 구역', ...res
    ].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  };
  const onlineT = onlineAll.filter(match), mineT = mineAll.filter(match), adjEmpty = adjAll.filter(match), restT = restAll.filter(match);
  const allOrdered = [...onlineT, ...mineT, ...adjEmpty, ...restT];
  const target = ui.milTarget && allOrdered.some((t) => t.code === ui.milTarget) ? ui.milTarget : (allOrdered[0] ? allOrdered[0].code : null);
  const tt = target ? (st.territories.find((t) => t.code === target) || null) : null;
  return { st, own, from, fromT, units, onlineSet, onlineAll, mineAll, adjAll, onlineT, mineT, adjEmpty, restT, allOrdered, target, tt, q };
}

function milTargetSelectHtml(s) {
  const { st, onlineSet, onlineT, mineT, adjEmpty, restT, target } = s;
  const opt = (t) => `<option value="${t.code}" ${t.code === target ? 'selected' : ''}>${milOptLabel(t, st, onlineSet)}</option>`;
  const og = (label, arr) => arr.length ? `<optgroup label="${label}">${arr.map(opt).join('')}</optgroup>` : '';
  const opts = og('🟢 온라인 참가 플레이어 구역', onlineT) + og('🏠 내 구역 (이동·귀환)', mineT) + og('🚩 인접 빈 구역 (바로 점령)', adjEmpty) + og('그 외 구역', restT);
  return opts || `<option value="">검색 결과 없음</option>`;
}

function milQuickHtml(s) {
  const { adjAll, mineAll, target } = s;
  const chip = (t) => `<button type="button" class="mq-chip${t.code === target ? ' active' : ''}" data-act="mil-quick" data-code="${t.code}" data-testid="mil-quick-${t.code}">${t.code}<span>${t.zoneNo != null ? '구역 ' + t.zoneNo : escAttr(t.name)}</span></button>`;
  let html = '';
  if (adjAll.length) html += `<div class="mq-group"><span class="mq-label">인접 빈 구역</span><div class="mq-chips">${adjAll.slice(0, 4).map(chip).join('')}</div></div>`;
  if (mineAll.length) html += `<div class="mq-group"><span class="mq-label">내 구역</span><div class="mq-chips">${mineAll.slice(0, 4).map(chip).join('')}</div></div>`;
  return html;
}

function milTargetPaneHtml(s) {
  const { tt, units } = s;
  if (!tt) return `<div class="empty" data-testid="mil-no-target">검색 결과가 없습니다. 다른 검색어를 입력해 보세요.</div>`;
  return `<div class="grp-title" data-testid="mil-target-name">${tt.name} <span class="item-sub">${tt.code}${tt.biomeKo ? ' · ' + tt.biomeKo : ''}</span></div>
    <div class="terr-box" style="border-top:0;padding-top:0;margin-top:0">${terrBoxHtml(tt)}</div>
    <div class="item-actions" style="margin-top:8px">
      <button class="mini-btn primary" data-act="mil-go" data-kind="${tt.owner ? 'attack' : 'claim'}" data-testid="mil-go" ${units.length ? '' : 'disabled'}>${tt.owner ? (tt.mine ? '이동' : '공격 파견') : '점령 파견'}</button>
      ${tt.mine ? `<button class="mini-btn" data-act="mil-go" data-kind="transfer" data-testid="mil-transfer">내 영토로 이동</button>` : ''}
      <button class="mini-btn" data-act="mil-route" data-testid="mil-route">경로 확인</button>
    </div>
    <p class="item-sub" id="milRouteInfo" data-testid="mil-route-info">육로: 인접 구역(서로 맞닿은 동일 넓이 구역) · 해로: 항구+수송선/구축함/항모 · 항로: 공항+수송기/전투기/헬기. 섬·비인접 구역은 해로/항로만 가능합니다.</p>`;
}

function renderMilitaryTab() {
  const s = milFilterState();
  const { st, own, from, units, target, tt, q } = s;
  if (!own.length) return `<div class="empty">소유한 영토가 없습니다.</div>`;
  const moving = st.movements.filter((m) => m.status === 'moving');
  const invM = st.me.inventory || {};
  const mShort = invM.short_missile || 0, mLong = invM.long_missile || 0;
  const hasBaseM = st.territories.some((t) => t.mine && (t.buildings || []).some((b) => b.type === 'missile_base' && b.status === 'done'));
  const mBox = (mShort + mLong > 0 || hasBaseM)
    ? `<div class="mil-missile-box" data-testid="mil-missile-box"><div class="mm-row"><span>보유 미사일 · <b>단거리 ${mShort}발 · 장거리 ${mLong}발</b></span><button type="button" class="mini-btn primary" data-act="mil-missile" data-testid="mil-missile" ${mShort + mLong > 0 && hasBaseM ? '' : 'disabled'}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5c3.2 2.3 4.6 6.1 4.6 10.1v3.2l2.4 2.7h-4.2L12 21.5l-2.8-3H5l2.4-2.7v-3.2C7.4 8.6 8.8 4.8 12 2.5z"/></svg>미사일 발사</button></div><div class="item-sub">${hasBaseM ? '지구본에서 목표 구역을 탭해 발사 — 3D 아크 궤적 비행 후 착탄 폭발' : '[건물] → 고급 T3 미사일 기지를 먼저 완공하세요'}</div></div>`
    : '';
  let html = `<div class="mil-note" data-testid="protect-note">🛡️ 초보자 보호: 건물 2개를 완공하기 전까지 다른 플레이어의 공격·피격으로부터 보호됩니다. 내 구역으로의 이동·귀환은 보호 중에도 바로 가능합니다.</div>${mBox}
  <div class="bar-line">
    <span class="item-sub">출발</span><select class="mini-select" data-act="mil-from" data-testid="mil-from">${own.map((t) => `<option value="${t.code}" ${t.code === from ? 'selected' : ''}>${t.name} (인간 ${t.units.filter((u) => u.mine).length})</option>`).join('')}</select>
  </div>
  <div class="mil-search-row">
    <input type="search" class="mini-input mil-search" id="milSearch" data-testid="mil-search" placeholder="구역 번호·이름·바이옴·자원 검색 (예: 28, 산악, 석탄)" value="${escAttr(ui.milSearch || '')}" autocomplete="off" enterkeyhint="search" aria-label="대상 구역 검색" />
    <button type="button" class="mini-btn tiny" id="milSearchClear" data-act="mil-search-clear" data-testid="mil-search-clear" ${q ? '' : 'hidden'}>지우기</button>
  </div>
  <div class="mil-quick" id="milQuick" data-testid="mil-quick">${milQuickHtml(s)}</div>
  <div class="bar-line mil-target-row">
    <span class="item-sub">대상</span>
    <select class="mini-select" id="milTargetSel" data-act="mil-target" data-testid="mil-target">${milTargetSelectHtml(s)}</select>
    <button type="button" class="mini-btn" data-act="mil-pick-map" data-testid="mil-pick-map"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.5l6-2.5 6 2.5 6-2.5v13.5l-6 2.5-6-2.5-6 2.5V6.5z"/><path d="M9 4v13.5M15 6.5V20"/></svg>지도에서 고르기</button>
  </div>`;
  html += `<div class="grp-title mil-unit-head" data-testid="mil-unit-title">
    <span>파견할 유닛 (${units.length}) · 선택 <span id="milSelCount" data-testid="mil-sel-count">${ui.milSelected.size}</span></span>
    <span class="mil-sel-btns">
      <button type="button" class="mini-btn tiny" data-act="mil-select-all" data-testid="mil-select-all" ${units.length ? '' : 'disabled'}>전체 선택</button>
      <button type="button" class="mini-btn tiny" data-act="mil-select-none" data-testid="mil-select-none" ${ui.milSelected.size ? '' : 'disabled'}>선택 해제</button>
    </span>
  </div>`;
  if (!units.length) html += `<div class="empty">이 영토에는 파견할 유닛이 없습니다. 인간은 [생산]에서 훈련하거나 다른 영토에서 보낼 수 있습니다.</div>`;
  else {
    html += `<div class="chk-row" data-testid="mil-units">` + units.map((u) => {
      const ko = u.kind === 'stickman' ? `${u.name}${u.role !== 'idle' ? ' (' + (meta.roles.find((r) => r.key === u.role) || {}).ko + ')' : ''}` : (meta.equipment.find((e) => e.id === u.kind)?.ko || u.kind);
      const atk = u.kind === 'stickman' ? '' : ` 공${meta.equipment.find((e) => e.id === u.kind)?.attack}`;
      const on = ui.milSelected.has(u.id);
      return `<label class="chk"><input type="checkbox" data-act="mil-unit" value="${u.id}" ${on ? 'checked' : ''} />${ko} <span class="item-sub">#${u.id}</span>${atk}</label>`;
    }).join('') + `</div>`;
  }
  html += `<div id="milTargetPane" data-testid="mil-target-pane">${milTargetPaneHtml(s)}</div>`;
  if (moving.length) {
    html += `<div class="grp-title">진행 중인 이동</div>`;
    for (const m of moving) {
      const kindKo = m.kind === 'claim' ? '점령' : m.kind === 'attack' ? '공격' : '이동';
      const routeKo = m.route === 'land' ? '육로' : m.route === 'naval' ? '해로' : '항로';
      html += `<div class="list-row" data-movement="${m.id}"><div class="grow"><div class="name">${kindKo} ${m.fromName} → ${m.toName}</div><div class="sub">${routeKo} · 남은 시간 ${Math.ceil(m.remain)}초 · 유닛 ${(m.unit_ids || []).length}기</div></div><span class="tag warn">이동 중</span></div>`;
    }
  }
  const logs = st.events.filter((e) => ['battle', 'claim', 'move', 'missile'].includes(e.kind)).slice(0, 8);
  html += `<div class="grp-title">전투 · 영토 소식</div>`;
  html += logs.length ? logs.map((e) => `<div class="list-row"><div class="grow sub">${e.text}</div></div>`).join('') : `<div class="empty">아직 전투 기록이 없습니다.</div>`;
  return html;
}

// v2.5.0 — 검색어 입력 중(IME 입력 포함)에는 검색창 DOM을 유지한 채 대상 목록·빠른 칩·대상 정보만 갱신
function refreshMilFilterDom() {
  if (ui.sheetTab !== 'military' || !gameState) return;
  const s = milFilterState();
  const sel = document.getElementById('milTargetSel');
  if (sel) sel.innerHTML = milTargetSelectHtml(s);
  const quick = document.getElementById('milQuick');
  if (quick) quick.innerHTML = milQuickHtml(s);
  const pane = document.getElementById('milTargetPane');
  if (pane) pane.innerHTML = milTargetPaneHtml(s);
  const clr = document.getElementById('milSearchClear');
  if (clr) clr.hidden = !(ui.milSearch || '').trim();
}

function renderMapTab() {
  const st = gameState;
  const own = ownTerritories();
  const me = st.me;
  const cur = ui.sub.map || 'mine';
  let html = subTabs('map', [['mine', `내 구역 ${own.length}`], ['players', `플레이어 ${st.players.length}`]]);
  const rfCounts = {};
  for (const t of st.territories) for (const r of (t.resources || [])) rfCounts[r] = (rfCounts[r] || 0) + 1;
  html += `<div class="grp-title">자원 찾기 · 지구본 강조</div><div class="rf-sheet-chips" data-testid="rf-sheet-chips">` + FILTER_RES_ORDER.map((k) => `<button type="button" class="rf-chip${resFilter === k ? ' active' : ''}" data-rf-sheet="${k}" data-testid="rf-sheet-${k}" style="--rfc:${RES_COLOR[k] || '#8fc0ff'}">${resIcon(k)}<span>${RES_SHORT[k] || k}</span><b>${rfCounts[k] || 0}</b></button>`).join('') + `</div>`;
  if (cur === 'mine') {
    html += `<div class="grp-title">내 구역 ${own.length}개</div>`;
    if (!own.length) html += `<div class="empty">아직 구역이 없습니다.</div>`;
    for (const t of own) {
      html += `<div class="list-row" data-own-terr="${t.code}"><div class="grow"><div class="name">${t.name} <span class="tag">${t.biomeKo}</span></div><div class="sub">${t.code} · ${fmtArea(t.areaKm)} · 동일 넓이 · ${t.continentKo}</div></div>
        <button class="mini-btn primary" data-act="goto-terr" data-code="${t.code}" data-testid="goto-terr-${t.code}">3차로 이동</button></div>`;
    }
    html += `<p class="item-desc" style="margin-top:8px">지구본에서 빈 구역은 은은한 격자로, 내 구역은 내 색상의 국경선(영향력 외곽선)으로 표시됩니다. 구역을 탭해 정보를 확인하고 더블 탭으로 1차→2차→3차로 들어가세요.</p>`;
  } else {
    html += `<div class="grp-title">참가 플레이어 ${st.players.length}명</div>`;
    const sorted = [...st.players].sort((a, b) => (b.territories || 0) - (a.territories || 0));
    sorted.forEach((p, i) => {
      const online = st.online.includes(p.pid);
      html += `<div class="list-row"><div class="grow"><span class="terr-owner">${colorDot(p.colorHex)} <b>#${i + 1} ${p.nickname}</b>${p.pid === me.pid ? ' <span class="tag ok">나</span>' : ''}${p.protected ? ' <span class="tag" title="초보자 보호: 건물 2개 완공 전까지 공격·피격 보호">🛡️ 보호 중</span>' : ''}</span></div><span class="item-sub">구역 ${p.territories} · ${online ? '온라인' : '오프라인'}</span></div>`;
    });
  }
  html += `<div class="grp-title">월드 소식</div>` + st.events.slice(0, 10).map((e) => `<div class="list-row"><div class="grow sub">${e.text}</div></div>`).join('');
  return html;
}

// ===========================================================================
// v2.2.0 — 건물 위치 지정 건설 · 기존 건물 위치 이동 (3차 월드 배치 모드)
// ===========================================================================
function placeEls() { return { bar: $('#placeBar'), text: $('#placeText'), cancel: $('#placeCancel') }; }
function exitPlacement() {
  placeMode = null;
  const { bar } = placeEls();
  if (bar) bar.hidden = true;
  if (miniWorld && miniWorld.setGhost) miniWorld.setGhost(null);
}
async function startPlacement(type, tcode) {
  const own = ownTerritories();
  let terr = own.find((t) => t.code === tcode) || own[0];
  if (!terr) { showToast('건설할 내 구역이 없습니다.', 'err'); return; }
  closeSheet();
  clearSelection();
  if (!(stage === 3 && activeKind === 'mini') || !miniWorld || miniWorld.anchorCode !== terr.code) {
    await goToStage(3, { lat: terr.lat, lng: terr.lng, via: 'button', reanchor: true, noSnap: true, tapPoint: centerPoint() });
  }
  if (!miniWorld) return;
  placeMode = { mode: 'build', type, buildingId: null, tcode: terr.code };
  const { bar, text } = placeEls();
  text.textContent = `${meta.buildings.find((x) => x.id === type).ko} · 원하는 땅을 탭해 배치 (바다·건물·자원과 겹치면 빨간색)`;
  bar.hidden = false;
  const c = miniWorld.localOfUnit ? miniWorld.localOfUnit(0, 0, terr.lat, terr.lng) : { x: 0, z: 0 };
  miniWorld.setGhost({ type, lx: c.x, lz: c.z, ok: false });
}
async function startMovePlacement(buildingId) {
  if (!gameState || !miniWorld) return;
  const terr = gameState.territories.find((t) => t.mine && t.buildings.some((b) => b.id === buildingId));
  if (!terr) { showToast('내 구역의 건물만 옮길 수 있습니다.', 'err'); return; }
  const b = terr.buildings.find((x) => x.id === buildingId);
  placeMode = { mode: 'move', type: b.type, buildingId, tcode: terr.code };
  const { bar, text } = placeEls();
  text.textContent = `${meta.buildings.find((x) => x.id === b.type).ko} 위치 이동 · 새 위치를 탭하세요 (취소 가능)`;
  bar.hidden = false;
  clearSelection();
  const c = miniWorld.localOfUnit ? miniWorld.localOfUnit(b.x, b.z, terr.lat, terr.lng) : { x: 0, z: 0 };
  miniWorld.setGhost({ type: b.type, lx: c.x, lz: c.z, ok: true, move: true });
}
function placementCheck(lx, lz) {
  if (!placeMode || !miniWorld || !gameState) return { ok: false, reason: '배치 모드가 아닙니다' };
  const terr = gameState.territories.find((t) => t.code === placeMode.tcode);
  if (!terr) return { ok: false, reason: '구역을 찾을 수 없습니다' };
  if (miniWorld.field.isWater(lx, lz)) return { ok: false, reason: '바다 위에는 지을 수 없습니다. 다른 건물이나 자원과 겹치지 않는 땅을 골라 주세요' };
  const [la, lo] = miniWorld.field.toLatLng(lx, lz);
  const [ux, uz] = miniWorld.localToUnit(lx, lz, terr.lat, terr.lng);
  if (territoryCodeAt(la, lo) !== terr.code) return { ok: false, reason: '구역 경계 밖입니다. 다른 건물이나 자원과 겹치지 않는 땅을 골라 주세요' };
  if (Math.hypot(ux, uz) > 15.2) return { ok: false, reason: '구역 중심 반경 밖입니다. 다른 건물이나 자원과 겹치지 않는 땅을 골라 주세요' };
  for (const b of terr.buildings || []) {
    if (placeMode.mode === 'move' && b.id === placeMode.buildingId) continue;
    if (Math.hypot((b.x || 0) - ux, (b.z || 0) - uz) < 2.6) return { ok: false, reason: '다른 건물이나 자원과 겹치지 않는 땅을 골라 주세요', ux, uz, la, lo };
  }
  for (const n of terr.nodes || []) {
    if (Math.hypot(n.x - ux, n.z - uz) < 2.4) return { ok: false, reason: '다른 건물이나 자원과 겹치지 않는 땅을 골라 주세요', ux, uz, la, lo };
  }
  return { ok: true, ux: Math.round(ux * 100) / 100, uz: Math.round(uz * 100) / 100, la, lo };
}
function updateGhostAt(x, y) {
  if (!placeMode || !miniWorld || activeKind !== 'mini') return;
  const hit = miniWorld.pickGroundOnly ? miniWorld.pickGroundOnly(x, y) : null;
  if (!hit) return;
  const chk = placementCheck(hit.x, hit.z);
  miniWorld.setGhost({ type: placeMode.type, lx: hit.x, lz: hit.z, ok: chk.ok });
}
async function handlePlacementTap(x, y) {
  if (!placeMode || !miniWorld) return;
  const hit = miniWorld.pickGroundOnly(x, y);
  if (!hit) { showToast('땅을 탭해 주세요.', '', 1600); return; }
  const chk = placementCheck(hit.x, hit.z);
  miniWorld.setGhost({ type: placeMode.type, lx: hit.x, lz: hit.z, ok: chk.ok });
  if (!chk.ok) { showToast(chk.reason || '다른 건물이나 자원과 겹치지 않는 땅을 골라 주세요', 'err', 2600); return; }
  const pm = { ...placeMode };
  if (pm.mode === 'build') {
    const r = await apiPost('/api/ed/build', { tcode: pm.tcode, type: pm.type, x: chk.ux, z: chk.uz });
    if (!r.ok) { showToast(r.error || '건설 실패', 'err', 2800); return; }
    showToast(`🏗️ ${meta.buildings.find((z) => z.id === pm.type).ko} 공사 시작 — ${fmtSec(r.building.remain)}`, 'ok', 2400);
  } else {
    const r = await apiPost('/api/ed/building/move', { id: pm.buildingId, x: chk.ux, z: chk.uz });
    if (!r.ok) { showToast(r.error || '위치 이동 실패', 'err', 2800); return; }
    showToast('건물 위치를 옮겼습니다.', 'ok', 1800);
  }
  exitPlacement();
  await refreshState();
}
function selectBuildingInfo(entry) {
  if (!miniWorld || !gameState) return;
  infoToken++;
  cardTarget = { type: 'building', buildingId: entry.id, lat: entry.b?.lat || 0, lng: entry.b?.lng || 0 };
  const b = entry.b || {};
  const info = meta ? meta.buildings.find((x) => x.id === b.type) : null;
  const tcode = entry.tcode || miniWorld.anchorCode || '';
  cardTarget = { ...cardTarget, tcode };
  $('#infoCard').hidden = false;
  $('#infoKicker').textContent = '건물';
  $('#infoTitle').textContent = info ? info.ko : b.type;
  const terr = gameState.territories.find((t) => t.code === tcode);
  $('#infoLatLng').textContent = terr ? formatLatLng(terr.lat, terr.lng) : `구역 ${tcode}`;
  if (terr) fillRowsFromTerritory(terr, terr.biomeKo);
  $('#terrBox').innerHTML = `<div class="terr-row"><span class="k">상태</span><span>${b.status === 'building' ? `공사 중 ${Math.round((1 - b.remain / Math.max(0.01, b.total)) * 100)}% · ${fmtSec(b.remain)}` : '완공'}</span></div>
    <div class="terr-row"><span class="k">위치</span><span>${'(' + Number(b.x || 0).toFixed(1) + ', ' + Number(b.z || 0).toFixed(1) + ')'}</span></div>`;
  $('#terrBox').hidden = false;
  $('#statusBox').hidden = true;
  $('#btnApproach').hidden = true; $('#btnClaim').hidden = true; $('#btnAttack').hidden = true; $('#btnGather').hidden = true;
  const bh = $('#btnHome'); if (bh) bh.hidden = true;
  const bm = $('#btnMoveBuilding'); if (bm) bm.hidden = false;
  const mvBld = $('#btnMoveZone'); if (mvBld) mvBld.hidden = true;
  $('#infoActions').hidden = false;
  $('#infoFoot').textContent = '건물 위치 이동을 누른 뒤 원하는 땅을 탭하면 건물을 옮길 수 있습니다.';
}
const placeCancelBtn = document.getElementById('placeCancel');
if (placeCancelBtn) placeCancelBtn.addEventListener('click', () => { exitPlacement(); showToast('배치를 취소했습니다.', '', 1400); });
const btnMoveBuildingEl = document.getElementById('btnMoveBuilding');
if (btnMoveBuildingEl) btnMoveBuildingEl.addEventListener('click', () => { if (cardTarget && cardTarget.type === 'building') startMovePlacement(cardTarget.buildingId); });

// ===========================================================================
// v2.2.0 — 롱프레스(약 350ms) + 드래그 사각형 다중 선택 / Alt·Ctrl+드래그
// ===========================================================================
const selBoxEl = $('#selBox');
function activeSelectWorld() { return activeKind === 'mini' ? miniWorld : activeKind === 'region' ? regionWorld : null; }
function drawSelBox(x, y) {
  if (!selBox || !selBoxEl) return;
  selBox.x1 = x; selBox.y1 = y;
  const l = Math.min(selBox.x0, x), t = Math.min(selBox.y0, y), w = Math.abs(x - selBox.x0), h = Math.abs(y - selBox.y0);
  selBoxEl.hidden = false;
  selBoxEl.style.left = l + 'px'; selBoxEl.style.top = t + 'px'; selBoxEl.style.width = w + 'px'; selBoxEl.style.height = h + 'px';
}
function beginBoxSelect(id, x, y) {
  if (!selBox) return;
  selBox.active = true;
  selBox.x0 = x; selBox.y0 = y; selBox.x1 = x; selBox.y1 = y;
  const w = activeSelectWorld();
  if (w && w.rig && w.rig.abortPointer) w.rig.abortPointer(id);
  dragSelRect = null;
  drawSelBox(x, y);
}
function finishBoxSelect() {
  if (!selBox) return;
  const sb = { ...selBox };
  selBox = null;
  if (selBoxEl) selBoxEl.hidden = true;
  const w = activeSelectWorld();
  if (!w || !sb.active) return;
  const x0 = Math.min(sb.x0, sb.x1), x1 = Math.max(sb.x0, sb.x1), y0 = Math.min(sb.y0, sb.y1), y1 = Math.max(sb.y0, sb.y1);
  if (x1 - x0 < 6 && y1 - y0 < 6) return;
  const ids = w.selectInRect ? w.selectInRect(x0, y0, x1, y1) : [];
  if (!ids.length) { showToast('선택된 내 인간이 없습니다.', '', 1600); return; }
  applyMultiSelection(ids);
}
let dragSelRect = null;
function applyMultiSelection(ids) {
  infoToken++;
  cardTarget = { type: 'multi', ids };
  $('#infoCard').hidden = false;
  $('#infoKicker').textContent = '다중 선택';
  $('#infoTitle').textContent = `선택된 인간 ${ids.length}명`;
  $('#infoLatLng').textContent = '—';
  fillRows({});
  $('#terrBox').hidden = true; $('#statusBox').hidden = true;
  $('#btnApproach').hidden = true; $('#btnClaim').hidden = true; $('#btnAttack').hidden = true; $('#btnGather').hidden = true;
  const bhM = $('#btnHome'); if (bhM) bhM.hidden = true;
  const canMoveMulti = movableSelectedIds().length > 0;
  const mvMulti = $('#btnMoveZone'); if (mvMulti) mvMulti.hidden = !canMoveMulti;
  $('#infoActions').hidden = !canMoveMulti;
  $('#infoFoot').textContent = '조이스틱으로 선택한 인간들이 모두 함께 걷습니다. 자원 노드를 탭해 채집 지시하면 선택된 인간들이 모두 투입됩니다. 다른 구역으로 보내려면 [다른 구역으로 이동]을 누르세요.';
  syncJoystickUi();
}

// 시트 이벤트
$('#sheetTabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-stab]');
  if (!b) return;
  ui.sheetTab = b.dataset.stab;
  for (const x of document.querySelectorAll('#menuTabs button')) x.classList.toggle('active', x.dataset.tab === ui.sheetTab);
  renderSheet();
});
$('#sheetClose').addEventListener('click', closeSheet);
$('#sheetBody').addEventListener('change', async (e) => {
  const t = e.target;
  const act = t.dataset && t.dataset.act;
  if (!act) return;
  if (act === 'role') {
    const r = await apiPost('/api/ed/role', { unitId: Number(t.dataset.unit), role: t.value });
    if (!r.ok) showToast(r.error, 'err'); else { showToast(r.value === 'gather' ? '채집 역할 — 가까운 나무 노드로 출발합니다.' : '역할을 변경했습니다.', 'ok', 1600); await refreshState(); renderSheet(); }
  } else if (act === 'gather-node') {
    const uid = Number(t.dataset.unit);
    const r = await apiPost('/api/ed/gather', { unitId: uid, nodeId: t.value || null });
    if (!r.ok) showToast(r.error || '채집 지시 실패', 'err');
    else if (t.value) showToast(`⛏️ 채집 지시 — 왕복 ${r.trip.total}초 · 1회 ${r.node.amount}`, 'ok', 2000);
    else showToast('채집을 중단했습니다.', '', 1500);
    await refreshState(); renderSheet();
  } else if (act === 'equip') {
    const r = await apiPost('/api/ed/equip', { unitId: Number(t.dataset.unit), slot: t.dataset.slot, item: t.value });
    if (!r.ok) showToast(r.error, 'err'); else { showToast('장비를 변경했습니다.', 'ok', 1200); await refreshState(); }
  } else if (act === 'build-terr') {
    ui.buildTerr = t.value; renderSheet();
  } else if (act === 'mil-from') {
    ui.milFrom = t.value; ui.milSelected = new Set(); ui.milSelFrom = t.value; renderSheet();
  } else if (act === 'mil-target') {
    ui.milTarget = t.value; renderSheet({ keepScroll: true });
  } else if (act === 'mil-unit') {
    // v2.4.1 — 체크박스 변경을 ui.milSelected에 반영 (재렌더? 없이 선택 인원만 갱신)
    const id = Number(t.value);
    if (!(ui.milSelected instanceof Set)) ui.milSelected = new Set();
    if (t.checked) ui.milSelected.add(id); else ui.milSelected.delete(id);
    const c = document.getElementById('milSelCount');
    if (c) c.textContent = String(ui.milSelected.size);
  }
});
// v2.5.0 — [군사] 탭 대상 구역 검색: 입력 즉시 필터 (검색창 입력 DOM은 유지해 IME·포커스가 끊기지 않는다)
$('#sheetBody').addEventListener('input', (e) => {
  const t = e.target;
  if (!t || t.id !== 'milSearch') return;
  ui.milSearch = t.value || '';
  refreshMilFilterDom();
});
$('#sheetBody').addEventListener('click', async (e) => {
  const sb = e.target.closest('[data-sub]');
  if (sb) { ui.sub[sb.dataset.sub] = sb.dataset.subVal; renderSheet(); return; }
  const rfs = e.target.closest('[data-rf-sheet]');
  if (rfs) { const k = rfs.dataset.rfSheet; closeSheet(); resFinderOpen = true; setResourceFilter(resFilter === k ? null : k); return; }
  const b = e.target.closest('[data-act]');
  if (!b || b.tagName === 'SELECT') return;
  const act = b.dataset.act;
  if (act === 'build') {
    // v2.2.0 — 위치를 골라 짓기: 3차 월드 배치 모드로 들어간다
    await startPlacement(b.dataset.type, b.dataset.tcode);
  } else if (act === 'craft') {
    b.disabled = true;
    const r = await apiPost('/api/ed/craft', { item: b.dataset.item });
    if (!r.ok) showToast(r.error || '제작 실패', 'err', 3000);
    else { const ko = (meta.equipment.find((x) => x.id === b.dataset.item) || meta.stickman).ko; showToast(`🔨 ${ko} 제작 대기열 등록 — ${r.queued ? '대기 ' + r.queued + '번째 · ' : ''}${fmtSec(r.crafting.remain)}`, 'ok', 2400); }
    await refreshState();
    renderSheet();
  } else if (act === 'research') {
    b.disabled = true;
    const r = await apiPost('/api/ed/research', { tech: b.dataset.tech });
    if (!r.ok) showToast(r.error || '연구 실패', 'err', 3000);
    else showToast(`📚 ${meta.research.find((x) => x.id === b.dataset.tech).ko} 연구 시작 (${fmtSec(r.research_queue.remain)})`, 'ok');
    await refreshState();
    renderSheet();
  } else if (act === 'focus-unit') {
    const id = Number(b.dataset.unit);
    const u = gameState.myUnits.find((x) => x.id === id);
    if (!u) return;
    const t = gameState.territories.find((x) => x.code === u.tcode);
    if (!t) { showToast('이동 중인 유닛은 위치를 찾을 수 없습니다.', 'err'); return; }
    closeSheet();
    await goToStage(3, { lat: t.lat, lng: t.lng, via: 'button', reanchor: true, noSnap: true, tapPoint: centerPoint() });
    if (miniWorld) {
      const m = miniWorld.men.find((x) => x.unitId === id);
      if (m) selectMiniMan(m);
    }
  } else if (act === 'goto-terr') {
    const t = gameState.territories.find((x) => x.code === b.dataset.code);
    if (!t) return;
    closeSheet();
    await goToStage(3, { lat: t.lat, lng: t.lng, via: 'button', reanchor: true, noSnap: true, tapPoint: centerPoint() });
    if (miniWorld) {
      const own = miniWorld.men.find((m) => m.isOwn && m.unitId != null);
      if (own) selectMiniMan(own);
    }
  } else if (act === 'unit-move') {
    // v2.5.0 — [인간] 탭 유닛 카드 [이동]: 그 유닛 하나로 지도 구역 고르기 모드 시작
    const id = Number(b.dataset.unit);
    const u = gameState && gameState.myUnits.find((x) => x.id === id);
    if (!u) return;
    if (!u.tcode || u.tcode === '__moving__') { showToast('이동 중인 유닛은 출발할 수 없습니다.', 'err', 2200); return; }
    const ut = gameState.territories.find((x) => x.code === u.tcode);
    if (!ut || !ut.mine) { showToast('내 구역에 있는 유닛만 이동할 수 있습니다.', 'err', 2200); return; }
    await startMovePick([id]);
  } else if (act === 'mil-missile') {
    // v2.6.0 — [군사] 탭 [미사일 발사]: 지도(지구본)에서 목표 구역 탭 → 발사
    await startMissilePick();
  } else if (act === 'mil-pick-map') {
    // v2.5.0 — [군사] 탭 [지도에서 고르기]: 체크된 유닛(없으면 안내)으로 지도 구역 고르기 모드 시작
    const fromSel = ui.milFrom || (ownTerritories()[0] && ownTerritories()[0].code);
    const checkedIds = [...document.querySelectorAll('#sheetBody [data-act="mil-unit"]:checked')].map((x) => Number(x.value));
    ui.milSelected = new Set(checkedIds);
    if (!checkedIds.length) { showToast('파견할 유닛을 먼저 선택해 주세요.', 'err', 2400); return; }
    await startMovePick(checkedIds, { from: fromSel });
  } else if (act === 'mil-select-all') {
    if (!(ui.milSelected instanceof Set)) ui.milSelected = new Set();
    for (const c of document.querySelectorAll('#sheetBody [data-act="mil-unit"]')) ui.milSelected.add(Number(c.value));
    renderSheet({ keepScroll: true });
  } else if (act === 'mil-select-none') {
    ui.milSelected = new Set();
    renderSheet({ keepScroll: true });
  } else if (act === 'mil-quick') {
    ui.milTarget = b.dataset.code;
    renderSheet({ keepScroll: true });
  } else if (act === 'mil-search-clear') {
    ui.milSearch = '';
    renderSheet({ keepScroll: true });
  } else if (act === 'mil-go' || act === 'mil-route') {
    const kind = b.dataset.kind;
    const from = ui.milFrom || (ownTerritories()[0] && ownTerritories()[0].code);
    const targetSel = $('#sheetBody [data-act="mil-target"]');
    const to = (targetSel && targetSel.value) || ui.milTarget;
    if (!to) { showToast('대상 구역을 먼저 선택해 주세요.', 'err', 2200); return; }
    ui.milTarget = to;
    // v2.4.1 — 체크된 유닛만 파견한다. 아무것도 체크되지 않았으면 전체를 보내지 않고 안내만 한다
    const unitIds = [...document.querySelectorAll('#sheetBody [data-act="mil-unit"]:checked')].map((x) => Number(x.value));
    ui.milSelected = new Set(unitIds);
    if (!unitIds.length) {
      const msg = '파견할 유닛을 먼저 선택해 주세요.';
      if (act === 'mil-route') { const el = $('#milRouteInfo'); if (el) el.textContent = '❌ ' + msg; }
      else showToast(msg, 'err', 2400);
      return;
    }
    if (act === 'mil-route') {
      const r = await apiPost('/api/ed/route', { from, to, unitIds });
      const el = $('#milRouteInfo');
      if (el) el.textContent = r.ok ? `✅ ${r.route === 'land' ? '육로' : r.route === 'naval' ? '해로' : '항로'} · 거리 ${r.dist}km · 예상 ${r.sec}초` : `❌ ${r.error}`;
      return;
    }
    const r = await apiPost('/api/ed/move', { kind, from, to, unitIds });
    if (!r.ok) showToast(r.error || '이동 실패', 'err', 3200);
    else {
      const ko = kind === 'claim' ? '점령' : kind === 'attack' ? '공격' : '이동';
      showToast(`🚩 ${ko} 파견 완료 — ${r.route.route === 'land' ? '육로' : r.route.route === 'naval' ? '해로' : '항로'} ${r.route.sec}초 후 도착 (${unitIds.length}명)`, 'ok', 3000);
      ui.milSelected = new Set();
    }
    await refreshState();
    renderSheet();
  }
});

// ===========================================================================
// 하단 버튼 / 키보드
// ===========================================================================
for (const b of document.querySelectorAll('.steps button')) {
  b.addEventListener('click', () => {
    const n = Number(b.dataset.step);
    if (n === 0 && stage === 0) { clearSelection(); goToStage(0, { home: true, via: 'button' }); return; }
    if (n === 3 && stage < 3) {
      // 하단 3차 버튼: 내 구역(기지) 중심으로 명시 이동
      const own = ownTerritories();
      if (own.length) { goToStage(3, { lat: own[0].lat, lng: own[0].lng, via: 'button', tapPoint: centerPoint() }); return; }
    }
    goToStage(n, { via: 'button' });
  });
}
const btnHomeEl = document.getElementById('btnHome');
if (btnHomeEl) btnHomeEl.addEventListener('click', async () => {
  if (!gameState) return;
  let terr = cardTarget ? territoryFor(cardTarget.lat, cardTarget.lng) : null;
  if (!terr || !terr.mine) terr = ownTerritories()[0];
  if (!terr) return;
  clearSelection();
  await goToStage(3, { lat: terr.lat, lng: terr.lng, via: 'button', reanchor: true, noSnap: true, tapPoint: centerPoint() });
});
$('#btnZoomOut').addEventListener('click', () => {
  if (stage <= 0 || busy) return;
  goToStage(stage - 1, { via: 'button', tapPoint: centerPoint() });
});
$('#btnReset').addEventListener('click', () => {
  clearSelection();
  if (stage <= 1) { globe.setView(24, 104, globe.fitDistance(), { animate: true, duration: 750 }); }
  else if (stage === 2 && regionWorld) regionWorld.rig.tweenTo({ ...regionWorld.DEFAULT_POSE, duration: 600 });
  else if (stage === 3 && miniWorld) miniWorld.rig.tweenTo({ ...miniWorld.DEFAULT_POSE, duration: 600 });
});
$('#btnRotate').addEventListener('click', () => setAutoRotate(!isAutoRotate()));
for (const b of document.querySelectorAll('#menuTabs button')) {
  b.addEventListener('click', () => {
    if (ui.sheetTab === b.dataset.tab) closeSheet();
    else openSheet(b.dataset.tab);
  });
}
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { if (missilePickMode) exitMissilePick(); else if (movePickMode) exitMovePick(); else if (ui.sheetTab) closeSheet(); else clearSelection(); }
  else if (e.key === ' ') { e.preventDefault(); setAutoRotate(!isAutoRotate()); }
  else if (e.key >= '0' && e.key <= '3') goToStage(Number(e.key), { via: 'button' });
  else if (e.key === '-' || e.key === 'Backspace') { if (stage > 0) goToStage(stage - 1, { via: 'button' }); }
});

// 상단 지구본 구역 변경 (휠/핀치로 0↔1 이동) → 단계 동기화
function onGlobeZone(z) {
  if (activeKind !== 'globe' || busy) return;
  if ((stage === 0 && z === 1) || (stage === 1 && z === 0)) {
    stage = z;
    syncStageUi();
  }
}

// ===========================================================================
// 부트
// ===========================================================================
function setLoaderProgress(p) {
  const pct = Math.round(clamp(p, 0, 1) * 100);
  $('#loaderBar').style.width = pct + '%';
  $('#loaderSub').textContent = pct + '%';
}

function sizeRenderer() {
  if (!renderer) return;
  const w = canvas.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || window.innerHeight;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false);
}

async function boot() {
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    // v2.1.0 — 네이티브 고해상도 백버퍼(캔버스 실제 픽셀 크기)로 선명하게 렌더링 (모바일 포함)
    sizeRenderer();
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    meta = await (await fetch('/api/ed/meta')).json();
    const zonesData = await (await fetch('/data/equal_zones.json')).json();
    polys = buildPolyIndex(zonesData);

    globe = await createGlobeWorld(renderer, { quality, onProgress: setLoaderProgress });
    quality = globe.quality || 'high';
    globe.onZone = onGlobeZone;
    onProgressDone();
    applyAspect(globe.camera);

    // 샘플러와 클레이 텍스처
    const sampler = globe.sampler;
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    textures = {
      sculptNormal: makeSculptNormalTexture(quality === 'low' ? 256 : 512, 4242, maxAniso),
      mottle: makeMottleTexture(256, 77, maxAniso),
      clayNormal: makeClayNormalTexture(256)
    };
    earth = { sampler };

    // 입장 상태 복원 시도
    if (token) {
      const st = await apiGet('/api/ed/state');
      if (st && st.ok) { joined = true; $('#joinOverlay').hidden = true; applyGameState(st); connectWs(); }
      else { token = ''; localStorage.removeItem('ed_token'); }
    }
    if (!joined) $('#joinOverlay').hidden = false;

    setupJoinUi();
    setupAccountUi();
    setupResFinder();
    setupMovePickUi();
    setupMissilePickUi();
    syncStageUi();
    requestAnimationFrame(frame);
    window.__clay = makeTestApi();
    window.__clayReady = true;
  } catch (e) {
    console.error('[earth-dominion] init failed', e);
    const loader = $('#loader');
    loader.classList.add('error');
    loader.querySelector('.loader-title').textContent = '지구본을 불러오지 못했습니다: ' + (e && e.message || e);
  }
}
function onProgressDone() {
  setLoaderProgress(1);
  const loader = $('#loader');
  loader.classList.add('hide');
  setTimeout(() => { loader.style.display = 'none'; }, 600);
}

// ===========================================================================
// v2.4.1 — 입장 화면 (새로 시작 / 로그인) · 계정 저장 모달
// ===========================================================================
let joinTab = 'new';
function setJoinTab(tab, { keepErr = false } = {}) {
  joinTab = tab === 'login' ? 'login' : 'new';
  const isLogin = joinTab === 'login';
  $('#joinTabNew').classList.toggle('active', !isLogin);
  $('#joinTabLogin').classList.toggle('active', isLogin);
  $('#joinTabNew').setAttribute('aria-selected', String(!isLogin));
  $('#joinTabLogin').setAttribute('aria-selected', String(isLogin));
  $('#joinNewPane').hidden = isLogin;
  $('#joinLoginPane').hidden = !isLogin;
  if (!keepErr) $('#joinErr').textContent = '';
}
function showJoinOverlay(tab = 'new') {
  $('#joinOverlay').hidden = false;
  setJoinTab(tab);
  if (tab === 'login') setTimeout(() => { const n = $('#loginName'); if (n && !n.value) { try { n.focus(); } catch (_) {} } }, 60);
}

function setupJoinUi() {
  const btn = $('#joinBtn'), input = $('#joinName'), err = $('#joinErr');
  if (gameState && gameState.me) input.value = gameState.me.nickname || '';
  $('#joinTabNew').addEventListener('click', () => setJoinTab('new'));
  $('#joinTabLogin').addEventListener('click', () => setJoinTab('login'));

  const doJoin = async () => {
    const nickname = (input.value || '').trim();
    if (nickname.length < 1) { err.textContent = '닉네임을 입력하세요.'; return; }
    btn.disabled = true; err.textContent = '';
    try {
      const r = await apiPost('/api/ed/join', { nickname, token: token || undefined });
      if (!r.ok) {
        if (r.needLogin) {
          // v2.4.1 — 이미 비밀번호가 등록된 닉네임: 로그인 탭으로 자동 전환 + 닉네임 미리 채움
          $('#loginName').value = nickname;
          $('#loginPw').value = '';
          setJoinTab('login');
          err.textContent = r.error || '이미 비밀번호가 등록된 닉네임입니다. 로그인 탭을 이용해 주세요.';
          setTimeout(() => { try { $('#loginPw').focus(); } catch (_) {} }, 60);
        } else err.textContent = r.error || '입장 실패';
        btn.disabled = false; return;
      }
      token = r.token;
      localStorage.setItem('ed_token', token);
      $('#joinOverlay').hidden = true;
      await refreshState();
      connectWs();
      showToast(`🎉 ${nickname}님, ${r.rejoined ? '다시 접속했습니다' : '입장 완료! 시작 영토가 배정되었습니다.'}`, 'ok', 2800);
    } catch (e) { err.textContent = '입장 중 오류가 발생했습니다.'; }
    btn.disabled = false;
  };
  btn.addEventListener('click', doJoin);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') doJoin(); });

  // v2.4.1 — 로그인 탭: 닉네임 + 비밀번호로 다른 기기에서 하던 게임 이어하기
  const loginBtn = $('#loginBtn'), loginName = $('#loginName'), loginPw = $('#loginPw');
  const doLogin = async () => {
    const nickname = (loginName.value || '').trim();
    const password = loginPw.value || '';
    if (nickname.length < 1) { err.textContent = '닉네임을 입력하세요.'; return; }
    if (password.length < 1) { err.textContent = '비밀번호를 입력하세요.'; return; }
    loginBtn.disabled = true; err.textContent = '';
    try {
      const r = await apiPost('/api/ed/login', { nickname, password });
      if (!r.ok) { err.textContent = r.error || '로그인 실패'; loginBtn.disabled = false; return; }
      token = r.token;
      localStorage.setItem('ed_token', token);
      loginPw.value = '';
      $('#joinOverlay').hidden = true;
      connectWs();
      await refreshState();
      showToast(`🎉 ${r.nickname || nickname}님, 하던 게임을 이어서 시작합니다.`, 'ok', 2800);
    } catch (e) { err.textContent = '로그인 중 오류가 발생했습니다.'; }
    loginBtn.disabled = false;
  };
  loginBtn.addEventListener('click', doLogin);
  loginPw.addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
  loginName.addEventListener('keydown', (e) => { if (e.key === 'Enter') loginPw.focus(); });
}

// v2.4.1 — 계정 저장 / 내 계정 모달 (지금 판 계정 그대로 비밀번호 등록 · 로그아웃)
let acctSaving = false;
function acctRender() {
  const me = gameState && gameState.me;
  if (!me) return;
  const reg = !!me.registered;
  $('#acctRegisterPane').hidden = reg;
  $('#acctDonePane').hidden = !reg;
  $('#acctConfirm').hidden = true;
  $('#acctLogoutBtn').hidden = false;
  $('#acctKicker').textContent = reg ? '내 계정' : '계정 저장';
  $('#acctTitle').textContent = reg ? '계정 저장 완료' : '지금 판 계정에 저장';
  $('#acctDoneName').textContent = me.nickname || '—';
  if (!reg) {
    $('#acctName').value = me.nickname || '';
    $('#acctPw').value = ''; $('#acctPw2').value = '';
    $('#acctErr').textContent = '';
  }
  $('#acctDoneErr').textContent = '';
}
function openAcctModal() {
  if (!gameState || !gameState.me) return;
  acctRender();
  $('#acctOverlay').hidden = false;
}
function closeAcctModal() { const el = $('#acctOverlay'); if (el) el.hidden = true; }

async function acctSave() {
  const me = gameState && gameState.me;
  if (!me || acctSaving) return;
  const err = $('#acctErr');
  const nickname = ($('#acctName').value || '').trim();
  const pw = $('#acctPw').value || '', pw2 = $('#acctPw2').value || '';
  if (nickname.length < 1 || nickname.length > 16) { err.textContent = '닉네임은 1~16자로 입력해 주세요.'; return; }
  if (pw.length < 4 || pw.length > 64) { err.textContent = '비밀번호는 4~64자로 입력해 주세요.'; return; }
  if (pw !== pw2) { err.textContent = '비밀번호가 서로 맞지 않습니다.'; return; }
  const btn = $('#acctSaveBtn');
  acctSaving = true; btn.disabled = true; err.textContent = '';
  try {
    const r = await apiPost('/api/ed/register', { nickname, password: pw });
    if (!r.ok) { err.textContent = r.error || '저장 실패'; return; }
    await refreshState();
    $('#acctPw').value = ''; $('#acctPw2').value = '';
    acctRender();
    showToast('계정 저장 완료 — 이제 다른 기기에서도 로그인할 수 있어요.', 'ok', 3000);
  } catch (e) { err.textContent = '저장 중 오류가 발생했습니다.'; }
  finally { acctSaving = false; btn.disabled = false; }
}

function acctLogout() {
  const nick = gameState && gameState.me ? gameState.me.nickname : '';
  localStorage.removeItem('ed_token');
  token = '';
  joined = false;
  if (ws) { try { ws.onclose = null; ws.close(); } catch (_) {} ws = null; }
  wsOpen = false;
  gameState = null;
  closeAcctModal();
  const ab = $('#acctBtn'); if (ab) ab.hidden = true;
  $('#playerChip').hidden = true;
  $('#resBar').hidden = true;
  $('#infoCard').hidden = true;
  try { closeSheetSoft(); } catch (_) {}
  showJoinOverlay('login');
  $('#loginName').value = nick || '';
  $('#loginPw').value = '';
}

function setupAccountUi() {
  const ab = $('#acctBtn');
  if (!ab) return;
  ab.addEventListener('click', openAcctModal);
  $('#acctClose').addEventListener('click', closeAcctModal);
  $('#acctOverlay').addEventListener('click', (e) => { if (e.target === $('#acctOverlay')) closeAcctModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#acctOverlay').hidden) closeAcctModal(); });
  $('#acctSaveBtn').addEventListener('click', acctSave);
  $('#acctPw2').addEventListener('keydown', (e) => { if (e.key === 'Enter') acctSave(); });
  $('#acctLogoutBtn').addEventListener('click', () => { $('#acctLogoutBtn').hidden = true; $('#acctConfirm').hidden = false; });
  $('#acctLogoutCancel').addEventListener('click', () => { $('#acctConfirm').hidden = true; $('#acctLogoutBtn').hidden = false; });
  $('#acctLogoutYes').addEventListener('click', acctLogout);
}

window.addEventListener('resize', () => {
  sizeRenderer();
  if (globe) { globe.resize(); applyAspect(globe.camera); }
  if (regionWorld) applyAspect(regionWorld.camera);
  if (miniWorld) applyAspect(miniWorld.camera);
});

// ===========================================================================
// 렌더 루프
// ===========================================================================
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.14, (now - lastT) / 1000);
  lastT = now;
  const time = now / 1000;
  let w = activeWorld();
  if (w) {
    w.update(dt, time);
    if (!renderPaused) renderer.render(w.scene, w.camera);
  }
  frameCount++;
  window.__clayFrames = frameCount;
  // v2.2.0 — 파견 부대 실시간 이동 위치 보간 → 현재 월드(지구본/2차/3차)에 걷는 모습·경로 표시
  if (w && w.setMovingUnits && frameCount % 2 === 0) { try { w.setMovingUnits(computeMovingUnits()); } catch (_) {} }
  // v2.6.0 — 3D 미사일 아크·로켓·연기 꼬리·착탄 폭발 (지구본 단계에서 매 프레임 갱신)
  if (globe && gameState && stage <= 1 && activeKind === 'globe') { try { globe.updateMissiles(gameState.missiles || [], gameState.nowMs, gameState.timeScale || 1); } catch (_) {} }
  if (stage >= 2 && frameCount % 5 === 0) updateStaminaUi();
  if (stage === 3 && frameCount % 15 === 0 && cardTarget && cardTarget.type === 'man') updateManStatusUi();
  if (stage >= 2) positionSyncTick(dt);
  // 3차 월드에서 서버 상태가 오면 건설 진행률·채집 위상을 보정하기 위해 주기적으로 카드 갱신
  if (stage === 3 && frameCount % 30 === 0 && cardTarget && cardTarget.type === 'node' && miniWorld) {
    // no-op (card stays)
  }
}
setInterval(() => { if (token && !wsOpen && Date.now() - lastStateFetch > 2500) refreshState(); }, 3000);

// ===========================================================================
// v2.2.0 — 파견 부대 실시간 이동(대권 보간) 계산
// ===========================================================================
function latLngToUnit(lat, lng) {
  const la = lat * Math.PI / 180, lo = lng * Math.PI / 180;
  return [Math.cos(la) * Math.cos(lo), Math.sin(la), Math.cos(la) * Math.sin(lo)];
}
function unitToLatLng(v) {
  const n = Math.hypot(v[0], v[1], v[2]) || 1;
  return [Math.asin(Math.max(-1, Math.min(1, v[1] / n))) * 180 / Math.PI, Math.atan2(v[2], v[0]) * 180 / Math.PI];
}
function greatCirclePos(lat1, lng1, lat2, lng2, p) {
  const a = latLngToUnit(lat1, lng1), b = latLngToUnit(lat2, lng2);
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  dot = Math.max(-1, Math.min(1, dot));
  const w = Math.acos(dot);
  let v;
  if (w < 1e-6) v = b;
  else {
    const s = Math.sin(w);
    const ka = Math.sin((1 - p) * w) / s, kb = Math.sin(p * w) / s;
    v = [a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb];
  }
  return unitToLatLng(v);
}
function computeMovingUnits() {
  if (!gameState || !Array.isArray(gameState.movements)) return [];
  const ts = gameState.timeScale || 1;
  const elapsedReal = (performance.now() - stateRecvPerf) / 1000;
  const out = [];
  for (const m of gameState.movements) {
    if (m.status !== 'moving' || m.fromLat == null || m.toLat == null) continue;
    const total = Number(m.total) || 1;
    const remainNow = Number(m.remain) - elapsedReal * ts;
    const p = Math.max(0, Math.min(1, 1 - remainNow / total));
    const [lat, lng] = greatCirclePos(m.fromLat, m.fromLng, m.toLat, m.toLng, p);
    const units = (m.unitDetails && m.unitDetails.length) ? m.unitDetails : [{ id: 0, kind: 'stickman', name: '파견대', colorHex: '#dc1f1a' }];
    for (const u of units) {
      out.push({ key: `${m.id}:${u.id}`, movementId: m.id, unitId: u.id, kind: u.kind, name: u.name, colorHex: u.colorHex, route: m.route, moveKind: m.kind,
        p, lat, lng, fromLat: m.fromLat, fromLng: m.fromLng, toLat: m.toLat, toLng: m.toLng, pid: m.pid, isMine: gameState.me && m.pid === gameState.me.pid });
    }
  }
  return out;
}

// ===========================================================================
// 테스트/자동화 API
// ===========================================================================
function makeTestApi() {
  return {
    version: '2.6.0',
    // v2.3.0 — E2E/자동화용 경량 상태(전체 상태 직렬화 없이 리센터링·오버레이만 확인)
    brief: () => ({
      stage, busy, world: activeKind, ctxLost: window.__ctxLost || 0, ctxRecovered: window.__ctxRecovered || 0,
      region: regionWorld ? { anchor: { lat: regionWorld.anchor.lat, lng: regionWorld.anchor.lng }, code: regionWorld.anchorCode, rc: regionWorld.recenterCount, cam: { fx: regionWorld.rig.focus.x, fz: regionWorld.rig.focus.z, az: regionWorld.rig.az, dist: regionWorld.rig.dist }, overlay: { zones: regionWorld.getState().overlay.zonesInWindow.length, labels: regionWorld.getState().overlay.labelsVisible, borders: regionWorld.getState().overlay.borderZones.length }, men: regionWorld.men.length, nodes: regionWorld.getState().nodes } : null,
      mini: miniWorld ? { anchor: { lat: miniWorld.anchor.lat, lng: miniWorld.anchor.lng }, code: miniWorld.anchorCode, rc: miniWorld.recenterCount, cam: { fx: miniWorld.rig.focus.x, fz: miniWorld.rig.focus.z, az: miniWorld.rig.az, dist: miniWorld.rig.dist }, overlay: { zones: miniWorld.getState().overlay.zonesInWindow.length, labels: miniWorld.getState().overlay.labelsVisible, borders: miniWorld.getState().overlay.borderZones.length }, men: miniWorld.men.length, nodes: miniWorld.getState().nodes.length } : null
    }),
    gpu: () => ({ memory: renderer ? { ...renderer.info.memory } : null, programs: renderer && renderer.info.programs ? renderer.info.programs.length : 0, ctxLost: window.__ctxLost || 0, ctxRestored: window.__ctxRestored || 0, render: renderer ? { ...renderer.info.render } : null }),
    pauseRender: () => { renderPaused = true; },
    resumeRender: () => { renderPaused = false; },
    get transitions() { return transitionsLog; },
    get lastTransition() { return lastTransition; },
    get busy() { return busy; },
    get stage() { return stage; },
    get world() { return activeKind; },
    globe: () => globe,
    get regionWorld() { return regionWorld; },
    get miniWorld() { return miniWorld; },
    get game() { return gameState; },
    goToStage: (n, lat, lng, opts = {}) => goToStage(n, { lat, lng, via: opts.via || 'api', tapPoint: opts.tapPoint || centerPoint(), ...opts }),
    doubleTap: (x, y) => handleDoubleTap(x, y),
    singleTap: (x, y) => handleSingleTap(x, y),
    selectMiniMan: (unitId) => { const m = miniWorld && miniWorld.men.find((e) => e.unitId === unitId); if (m) { miniWorld.selectMan(unitId); selectMiniMan(m); } },
    selectMan: (id) => { if (miniWorld) { miniWorld.selectMan(id); const m = miniWorld.men.find((e) => e.unitId === id); if (m) selectMiniMan(m); } },
    selectNode: (id) => { if (miniWorld) { const n = miniWorld.nodes.find((e) => e.id === id); if (n) selectMiniNode(n); } },
    assignGather: (unitId, nodeId) => apiPost('/api/ed/gather', { unitId, nodeId }),
    selectPoint: (lat, lng, kind) => selectPoint(lat, lng, kind || 'globe'),
    walkTo: (x, z) => miniWorld && miniWorld.walkTo(x, z),
    setInput: (dx, dy) => { const w = controlWorld(); return w && w.setInput ? w.setInput(dx, dy) : false; },
    clearInput: () => { const w = controlWorld(); if (w && w.clearInput) w.clearInput(); },
    clearSelection,
    refresh: refreshState,
    // v2.4.1 — 계정 저장/로그인 화면 자동화용
    joinTab: () => joinTab,
    setJoinTab: (t) => setJoinTab(t),
    openAccount: () => openAcctModal(),
    closeAccount: () => closeAcctModal(),
    setResourceFilter: (k) => setResourceFilter(k),
    openResourceFinder: (v = true) => { resFinderOpen = !!v; renderResFinder(); },
    focusResourceZone: (code) => focusResourceZone(code),
    get resourceFilter() { return resFilter; },
    claim: claimTerritory,
    openSheet, closeSheet,
    // v2.5.0 — 지도 구역 탭 이동 자동화용
    startMovePick: (ids, opts) => startMovePick(ids, opts || {}),
    // v2.6.0 — 미사일 발사 자동화용
    startMissilePick: () => startMissilePick(),
    pickMissileTarget: (code) => pickMissileTarget(code),
    setMissileItem: (item) => setMissileItem(item),
    confirmMissileLaunch: () => confirmMissileLaunch(),
    exitMissilePick: () => exitMissilePick(),
    missileDebug: () => (globe && globe.missileDebug ? globe.missileDebug() : null),
    pauseMissileFx: (v = true) => { try { if (globe && globe.setMissileFxPaused) globe.setMissileFxPaused(v); } catch (_) {} },
    pickMoveDest: (code) => pickMoveDestination(code),
    confirmMovePick: () => confirmMovePick(),
    exitMovePick: () => exitMovePick(),
    get movePick() { return movePickMode ? { from: movePickMode.from, dest: movePickMode.dest, unitIds: [...movePickMode.unitIds], kind: movePickMode.kind, route: movePickMode.route && { ...movePickMode.route }, error: movePickMode.error, loading: movePickMode.loading } : null; },
    get uiState() { return { sheetTab: ui.sheetTab, milFrom: ui.milFrom, milTarget: ui.milTarget, milSelected: [...ui.milSelected], milSearch: ui.milSearch || '' }; },
    territoryAt: (lat, lng) => { const t = territoryFor(lat, lng); return t ? { code: t.code, units: t.units.length, mineUnits: t.units.filter((u) => u.mine).length, blds: t.buildings.length, lat: t.lat, lng: t.lng } : null; },
    snapAt: (lat, lng) => snapAnchorForMini(lat, lng),
    snapshot() { return this.getState(); },
    movements: () => computeMovingUnits(),
    greatCirclePos,
    placementCheck: (lx, lz) => placementCheck(lx, lz),
    exitPlacement: () => exitPlacement(),
    applyMultiSelection: (ids) => applyMultiSelection(ids),
    boxSelect: (x0, y0, x1, y1) => { const w = activeSelectWorld(); if (!w || !w.selectInRect) return []; const ids = w.selectInRect(x0, y0, x1, y1); if (ids.length) applyMultiSelection(ids); return ids; },
    placement: () => (placeMode ? { ...placeMode } : null),
    startPlacement,
    getState() {
      const g = globe ? globe.getState() : {};
      const st = {
        version: '2.6.0', stage, world: activeKind, busy, joined, quality,
        lastTransition, frames: window.__clayFrames || 0, diveCount: window.__diveCount || 0, ctxLost: window.__ctxLost || 0, ctxRestored: window.__ctxRestored || 0,
        anchor: activeKind === 'region' ? regionAnchor : activeKind === 'mini' ? miniAnchor : lastPoint,
        me: gameState ? {
          pid: gameState.me.pid, nickname: gameState.me.nickname, colorHex: gameState.me.colorHex, protected: gameState.me.protected,
          registered: !!gameState.me.registered,
          res: gameState.me.res, cap: gameState.me.cap, inventory: gameState.me.inventory, research: gameState.me.research,
          research_queue: gameState.me.research_queue, unitCap: gameState.me.unitCap, stats: gameState.me.stats
        } : null,
        online: gameState ? gameState.online.length : 0,
        triangles: renderer ? renderer.info.render.triangles : 0,
        autoRotate: isAutoRotate(),
        renderer: renderer ? { pixelRatio: renderer.getPixelRatio(), w: renderer.domElement.width, h: renderer.domElement.height, cssW: renderer.domElement.clientWidth, cssH: renderer.domElement.clientHeight } : null,
        card: { visible: !$('#infoCard').hidden, title: $('#infoTitle').textContent, kicker: $('#infoKicker').textContent, terr: $('#terrName') ? ($('#terrName').textContent || '') : '', biome: $('#infoBiome').textContent },
        sheet: { open: !$('#sheet').hidden, tab: ui.sheetTab },
        resourceFilter: resFilter, resFinderOpen,
        movePick: movePickMode ? {
          active: true, from: movePickMode.from, dest: movePickMode.dest, unitIds: [...movePickMode.unitIds], kind: movePickMode.kind,
          route: movePickMode.route ? { ...movePickMode.route } : null, error: movePickMode.error, loading: !!movePickMode.loading,
          detail: ($('#movePickDetail') || {}).textContent || '', goLabel: ($('#movePickGo') || {}).textContent || '', goDisabled: $('#movePickGo') ? !!$('#movePickGo').disabled : null
        } : null,
        mil: { from: ui.milFrom, target: ui.milTarget, selected: [...ui.milSelected], search: ui.milSearch || '' },
        missilePick: missilePickMode ? (() => { const ms = missilePickState(); return { active: true, baseCode: missilePickMode.baseCode, dest: missilePickMode.dest, item: missilePickMode.item, dist: ms.dist != null ? Math.round(ms.dist) : null, flightSec: ms.flightSec, error: ms.error, canFire: ms.canFire, detail: ($('#missileDetail') || {}).textContent || '', goLabel: ($('#missileGo') || {}).textContent || '', goDisabled: $('#missileGo') ? !!$('#missileGo').disabled : null, banner: ($('#missileBannerText') || {}).textContent || '' }; })() : null,
        missiles: gameState && gameState.missiles ? gameState.missiles.map((m) => ({ id: m.id, status: m.status, item: m.item, toCode: m.toCode, remain: m.remain, destroyed: m.destroyed, resultText: m.resultText })) : [],
        missileGfx: globe && globe.missileDebug ? globe.missileDebug() : null,
        placement: placeMode ? { ...placeMode } : null,
        movingUnits: (() => { try { return computeMovingUnits().length; } catch (_) { return 0; } })(),
        selectedUnits: (() => { const w = activeSelectWorld(); return w && w.getSelectedUnits ? w.getSelectedUnits() : []; })(),
        region: regionWorld ? { ...regionWorld.getState(), ownerHex: regionWorld.ownerHex, anchorCode: regionWorld.anchorCode } : null,
        mini: miniWorld ? { ...miniWorld.getState(), ownerHex: miniWorld.ownerHex, anchorCode: miniWorld.anchorCode } : null
      };
      if (activeKind === 'globe' || stage <= 1) Object.assign(st, g);
      return st;
    }
  };
}

boot();
