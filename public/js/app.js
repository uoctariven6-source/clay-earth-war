// EARTH DOMINION — UI + 지구본/미니어처 연결
import { createGlobe } from './globe.js';

const $ = (s) => document.querySelector(s);
const canvas = $('#globe');
const loader = $('#loader');
const loaderBar = $('#loaderBar');
const loaderSub = $('#loaderSub');
const statusEl = $('#status');
const infoCard = $('#infoCard');
const infoActions = $('#infoActions');
const btnApproach = $('#btnApproach');
const btnReset = $('#btnReset');
const btnRotate = $('#btnRotate');
const stepButtons = [...document.querySelectorAll('.steps button')];
const STEP_NAMES = ['전체', '1차', '2차', '3차'];

const params = new URLSearchParams(location.search);
const quality = params.get('q') || undefined;

let globe = null;
let selectedMan = null;
let infoToken = 0;

function setLoaderProgress(p) {
  const pct = Math.round(Math.max(0, Math.min(1, p)) * 100);
  loaderBar.style.width = pct + '%';
  loaderSub.textContent = pct + '%';
}

function syncRotateButton() {
  const on = !!(globe && globe.autoRotate);
  btnRotate.setAttribute('aria-pressed', on ? 'true' : 'false');
  btnRotate.firstChild.textContent = on ? '자동 회전 켜짐 ' : '자동 회전 꺼짐 ';
}

function syncStepButtons(step) {
  for (const b of stepButtons) {
    const on = Number(b.dataset.step) === step;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  if (globe) {
    const st = globe.getState();
    statusEl.textContent = `v1.0 · ${STEP_NAMES[step]}${st.quality === 'low' ? ' · LITE' : ''}`;
  }
}

function formatLatLng(lat, lng) {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(2)}° ${ns} · ${Math.abs(lng).toFixed(2)}° ${ew}`;
}

function fillRows({ continent = '—', subregion = '—', country = '—' }) {
  $('#infoContinent').textContent = continent;
  $('#infoSubregion').textContent = subregion;
  $('#infoCountry').textContent = country;
}

async function geocode(lat, lng) {
  const res = await fetch(`/api/geo/reverse?lat=${encodeURIComponent(lat.toFixed(4))}&lng=${encodeURIComponent(lng.toFixed(4))}`);
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'lookup failed');
  return data;
}

// 지면(대륙/바다) 선택 → 위경도·지역 표시
async function selectPoint(lat, lng) {
  const token = ++infoToken;
  globe.setMarker(lat, lng);
  infoCard.hidden = false;
  infoActions.hidden = true;
  $('#infoKicker').textContent = '선택한 지점';
  $('#infoTitle').textContent = '확인 중…';
  $('#infoLatLng').textContent = formatLatLng(lat, lng);
  fillRows({});
  $('#infoFoot').textContent = '이 지점은 전쟁 게임의 영토 후보로 기록됩니다.';
  try {
    const data = await geocode(lat, lng);
    if (token !== infoToken) return;
    $('#infoTitle').textContent = data.label;
    $('#infoLatLng').textContent = formatLatLng(data.lat, data.lng);
    fillRows({
      continent: data.continent ? data.continent.ko : '—',
      subregion: data.subregion ? data.subregion.ko : (data.ocean ? '바다' : '—'),
      country: data.country ? data.country.nameKo : '—'
    });
    $('#infoKicker').textContent = data.kind === 'ocean' ? '선택한 바다' : '선택한 육지';
  } catch (e) {
    if (token !== infoToken) return;
    $('#infoTitle').textContent = '지역 정보를 불러오지 못했습니다';
  }
}

// 졸라맨 선택
async function selectMan(man, { zoom = false } = {}) {
  const token = ++infoToken;
  selectedMan = man;
  globe.selectMan(man);
  globe.setMarker(null);
  syncRotateButton();
  if (zoom) globe.goToStep(3, man.lat, man.lng);
  infoCard.hidden = false;
  infoActions.hidden = false;
  $('#infoKicker').textContent = man.spec.isPlayer ? '플레이어 · 기본 클레이 졸라맨' : '클레이 졸라맨 (다른 플레이어)';
  $('#infoTitle').textContent = `${man.name} · ${man.city}`;
  $('#infoLatLng').textContent = formatLatLng(man.lat, man.lng);
  fillRows({ continent: '확인 중…', subregion: '—', country: '—' });
  $('#infoFoot').textContent = '3차 근접에서 지면을 탭하면 그 지점으로 아장아장 걸어갑니다.';
  try {
    const data = await geocode(man.lat, man.lng);
    if (token !== infoToken) return;
    fillRows({
      continent: data.continent ? data.continent.ko : '—',
      subregion: data.subregion ? data.subregion.ko : '—',
      country: data.country ? data.country.nameKo : '—'
    });
  } catch (_) { /* 무시 */ }
}

async function orderWalk(man, lat, lng) {
  const token = ++infoToken;
  const ok = globe.walkSelected(lat, lng);
  globe.setMarker(lat, lng);
  infoCard.hidden = false;
  infoActions.hidden = false;
  $('#infoKicker').textContent = '이동 명령';
  $('#infoTitle').textContent = ok ? `${man.name} 이동 중…` : `${man.name} 제자리`;
  $('#infoLatLng').textContent = formatLatLng(lat, lng);
  fillRows({});
  $('#infoFoot').textContent = '탭한 지점을 향해 지표면을 따라 걸어갑니다.';
  try {
    const data = await geocode(lat, lng);
    if (token !== infoToken) return;
    $('#infoTitle').textContent = ok ? `${man.name} → ${data.label}` : `${man.name} 제자리`;
    fillRows({
      continent: data.continent ? data.continent.ko : '—',
      subregion: data.subregion ? data.subregion.ko : (data.ocean ? '바다 (못 걸어감)' : '—'),
      country: data.country ? data.country.nameKo : '—'
    });
  } catch (_) { /* 무시 */ }
}

function clearSelection() {
  infoToken++;
  selectedMan = null;
  infoCard.hidden = true;
  infoActions.hidden = true;
  if (globe) globe.clearSelection();
}

function bindPointerPick() {
  let down = null;
  canvas.addEventListener('pointerdown', (e) => {
    down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!down || down.id !== e.pointerId) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    const dt = performance.now() - down.t;
    down = null;
    if (moved > 7 || dt > 600) return;
    const hit = globe && globe.pick(e.clientX, e.clientY);
    if (!hit) return;
    if (hit.type === 'man') { selectMan(hit.man); return; }
    if (selectedMan && globe.step >= 2) { orderWalk(selectedMan, hit.lat, hit.lng); return; }
    selectPoint(hit.lat, hit.lng);
  });
  canvas.addEventListener('pointercancel', () => { down = null; });
}

for (const b of stepButtons) {
  b.addEventListener('click', () => {
    const n = Number(b.dataset.step);
    if (selectedMan && n >= 2) globe.goToStep(n, selectedMan.lat, selectedMan.lng);
    else globe.goToStep(n);
  });
}

btnApproach.addEventListener('click', () => {
  if (selectedMan) globe.goToStep(3, selectedMan.lat, selectedMan.lng);
});
btnReset.addEventListener('click', () => {
  clearSelection();
  globe.resetView(true);
});
btnRotate.addEventListener('click', () => {
  globe.setAutoRotate(!globe.autoRotate);
  syncRotateButton();
});
$('#infoClose').addEventListener('click', clearSelection);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') clearSelection();
  else if (e.key === 'r' || e.key === 'R') { clearSelection(); globe && globe.resetView(true); }
  else if (e.key === ' ') { e.preventDefault(); globe && globe.setAutoRotate(!globe.autoRotate); syncRotateButton(); }
  else if (e.key >= '0' && e.key <= '3' && globe) {
    const n = Number(e.key);
    if (selectedMan && n >= 2) globe.goToStep(n, selectedMan.lat, selectedMan.lng); else globe.goToStep(n);
  }
});

(async function boot() {
  try {
    globe = await createGlobe(canvas, { quality, onProgress: setLoaderProgress, onStepChange: syncStepButtons });
    setLoaderProgress(1);
    loader.classList.add('hide');
    setTimeout(() => { loader.style.display = 'none'; }, 600);
    bindPointerPick();
    syncRotateButton();
    syncStepButtons(globe.step);
    window.__clay = {
      globe,
      selectPoint,
      selectMan: (id, opts) => { const m = globe.men.find((x) => x.id === id); if (m) selectMan(m, opts); },
      orderWalk,
      clearSelection,
      goToStep: (n, lat, lng) => globe.goToStep(n, lat, lng, { animate: false }),
      setView: (lat, lon, dist, opts) => globe.setView(lat, lon, dist, opts),
      resetView: (a) => globe.resetView(a !== false),
      getState: () => globe.getState(),
      version: '1.0.0'
    };
    window.__clayReady = true;
  } catch (e) {
    console.error('[earth-dominion] init failed', e);
    loader.classList.add('error');
    loader.querySelector('.loader-title').textContent = '지구본을 불러오지 못했습니다: ' + (e && e.message || e);
  }
})();
