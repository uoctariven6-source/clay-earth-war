// EARTH DOMINION v2.5.0 — 검증 스크린샷 + 동작 확인 (격리 스키마, 프로덕션 DB 미변경)
// A) 모바일 390×844:
//    [군사] 탭: 기본 미체크 · 전체 선택/선택 해제 · 검색(석탄 / 28) 필터 · 빠른 대상 칩 · 지도에서 고르기(0명 안내)
//    → 스크린샷 downloads/earth-dominion-v2.5-military.png
//    3차로 들어간 뒤 [인간] 탭 [이동] → movePickMode + 전체 지구(0단계)로 빠져나옴 → 구역 탭 → 경로 미리보기(육로)
//    → 스크린샷 downloads/earth-dominion-v2.5-movepick.png → [이동 출발] → 그 유닛 1명만 파견 · 이동 중 상태
// B) 데스크톱(별도 플레이어): 3차에서 인간 선택 → 정보 카드 [다른 구역으로 이동] → movePick + 0단계 ·
//    [군사] 탭 체크 후 [지도에서 고르기] → movePick · 취소
import { chromium } from '/workspace/.tools/pw/node_modules/playwright-core/index.mjs';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';

const ROOT = '/workspace/clay-earth-war';
const EXE = '/workspace/.tools/pw/browsers/chromium_headless_shell-1148/chrome-linux/headless_shell';
const DB_URL = process.env.CLAY_NEON_DATABASE_URL || process.env.DATABASE_URL || '';
const SCHEMA = 'clay_v250_' + crypto.randomBytes(4).toString('hex');
const PORT = 4393;
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail: String(detail).slice(0, 400) }); console.log((ok ? '  PASS ' : '  FAIL ') + name + (detail ? ' — ' + String(detail).slice(0, 240) : '')); };

const srv = spawn(process.execPath, ['server.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: DB_URL, DB_DRIVER: 'neon', PGSCHEMA: SCHEMA, ED_TIME_SCALE: '1' },
  stdio: ['ignore', 'pipe', 'pipe']
});
let srvLog = '';
srv.stdout.on('data', (d) => { srvLog += d; });
srv.stderr.on('data', (d) => { srvLog += d; });
let up = false;
for (let i = 0; i < 120; i++) { try { const r = await fetch(BASE + '/api/health'); if (r.ok && (await r.json()).db.connected) { up = true; break; } } catch (_) {} await sleep(300); }
if (!up) { console.error('server failed', srvLog.slice(0, 800)); process.exit(1); }
const jpost = async (p, body) => (await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })).json();
const jget = async (p) => (await fetch(BASE + p)).json();

const jrA = await jpost('/api/ed/join', { nickname: '승훈' });
if (!jrA.ok) { console.error('join A failed', jrA); process.exit(1); }
const jrB = await jpost('/api/ed/join', { nickname: '라이벌' });
if (!jrB.ok) { console.error('join B failed', jrB); process.exit(1); }
const tokenA = jrA.token, tokenB = jrB.token;

process.on('unhandledRejection', (e) => { console.error('UNHANDLED', e && e.stack || e); process.exit(2); });
process.on('uncaughtException', (e) => { console.error('UNCAUGHT', e && e.stack || e); process.exit(2); });
const browser = await chromium.launch({
  executablePath: EXE, headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu-watchdog', '--enable-unsafe-swiftshader', '--disable-gpu-process-crash-limit', '--use-angle=swiftshader', '--ignore-gpu-blocklist']
});
const allErrors = [];
function wireErrors(page, tag) {
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/VALIDATE_STATUS false/.test(t) && /Program Info Log:\s*$/.test(t)) return;
    allErrors.push(tag + ' console: ' + t.slice(0, 300));
  });
  page.on('pageerror', (e) => allErrors.push(tag + ' pageerror: ' + (e.message || '').slice(0, 300)));
}
async function openPage(ctxOpts, token, tag, quality = 'high') {
  const ctx = await browser.newContext(ctxOpts);
  await ctx.addInitScript((tok) => { try { localStorage.setItem('ed_token', tok); } catch (_) {} }, token);
  const page = await ctx.newPage();
  wireErrors(page, tag);
  await page.goto(`${BASE}/?q=${quality}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__clayReady === true, null, { timeout: 180000 });
  await page.waitForFunction(() => window.__clay && window.__clay.game && window.__clay.game.me, null, { timeout: 60000 });
  await page.evaluate(() => { try { window.__clay.globe().setAutoRotate(false); } catch (_) {} });
  return { ctx, page };
}
const st = (page) => page.evaluate(() => window.__clay.getState());
// 상태 브로드캐스트로 시트가 다시 그려지는 중에도 버튼 클릭이 확실히 전달되도록 DOM click() 사용 (캔버스 탭은 실제 터치)
const jsClick = (page, sel) => page.evaluate((s) => { const el = document.querySelector(s); if (!el) throw new Error('no element ' + s); el.click(); }, sel);
async function waitFor(page, fn, timeout = 90000, arg) {
  try { await page.waitForFunction(fn, arg, { timeout, polling: 120 }); return true; } catch (_) { return false; }
}

const out = {};

// ===========================================================================
// A) 모바일 390×844 — [군사] 탭 검증 + 스크린샷
// ===========================================================================
const MOBILE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36' };
const { ctx: actx, page: apage } = await openPage(MOBILE, tokenA, 'A');
const moveReqs = [];
apage.on('request', (r) => { if (r.url().includes('/api/ed/move') && r.method() === 'POST') { try { moveReqs.push(JSON.parse(r.postData() || '{}')); } catch (_) {} } });
await sleep(400);
const st0 = await st(apage);
const homeA = st0.me ? await apage.evaluate(() => { const g = window.__clay.game; const h = g.territories.find((t) => t.mine); return { code: h.code, lat: h.lat, lng: h.lng, neighbors: h.neighbors, name: h.name }; }) : null;
const unitAId = await apage.evaluate(() => window.__clay.game.myUnits.find((u) => u.kind === 'stickman').id);

await jsClick(apage, '[data-testid="tab-military"]');
await waitFor(apage, () => !document.querySelector('#sheet').hidden && !!document.querySelector('#milSearch'), 8000);
await sleep(300);
out.milInitial = await apage.evaluate(() => ({
  sheetTab: window.__clay.uiState.sheetTab,
  checkboxes: document.querySelectorAll('#sheetBody [data-act="mil-unit"]').length,
  checked: document.querySelectorAll('#sheetBody [data-act="mil-unit"]:checked').length,
  selCount: document.querySelector('#milSelCount')?.textContent,
  hasSearch: !!document.querySelector('#milSearch'), searchValue: document.querySelector('#milSearch')?.value,
  hasSelectAll: !!document.querySelector('[data-testid="mil-select-all"]'), hasSelectNone: !!document.querySelector('[data-testid="mil-select-none"]'),
  hasPickMap: !!document.querySelector('[data-testid="mil-pick-map"]'),
  quickChips: [...document.querySelectorAll('#milQuick .mq-chip')].map((c) => c.textContent.trim()),
  quickLabels: [...document.querySelectorAll('#milQuick .mq-label')].map((c) => c.textContent.trim()),
  options: document.querySelectorAll('#milTargetSel option').length,
  optgroups: [...document.querySelectorAll('#milTargetSel optgroup')].map((g) => g.label)
}));
check('A [군사] 기본: 체크박스 전부 미체크 · 선택 0', out.milInitial.checkboxes >= 1 && out.milInitial.checked === 0 && out.milInitial.selCount === '0', JSON.stringify(out.milInitial));
check('A [군사] 검색창·전체 선택/선택 해제·지도에서 고르기·빠른 대상 칩 존재', out.milInitial.hasSearch && out.milInitial.hasSelectAll && out.milInitial.hasSelectNone && out.milInitial.hasPickMap && out.milInitial.quickChips.length >= 1, out.milInitial.quickChips.join(' | '));
const ownCountA = await apage.evaluate(() => window.__clay.game.territories.filter((t) => t.mine).length);
check('A 빠른 칩: 인접 빈 구역 라벨(내 구역은 2개 이상 소유 시)', out.milInitial.quickLabels.includes('인접 빈 구역') && (ownCountA > 1 ? out.milInitial.quickLabels.includes('내 구역') : out.milInitial.quickLabels.includes('내 구역') === false), out.milInitial.quickLabels.join(', ') + ' own=' + ownCountA);
console.log('· step: military screenshot done');

// 스크린샷: 390×844 [군사] 탭 (검색창 비어 있는 기본 상태)
await apage.screenshot({ path: '/workspace/downloads/earth-dominion-v2.5-military.png' });

// 전체 선택 / 선택 해제
console.log('· step: select all');
await jsClick(apage, '[data-testid="mil-select-all"]');
await sleep(250);
out.selAll = await apage.evaluate(() => ({
  checked: document.querySelectorAll('#sheetBody [data-act="mil-unit"]:checked').length,
  selCount: document.querySelector('#milSelCount')?.textContent,
  noneDisabled: document.querySelector('[data-testid="mil-select-none"]')?.disabled
}));
check('A 전체 선택 → 모든 유닛 체크 · 선택 N', out.selAll.checked === out.milInitial.checkboxes && out.selAll.selCount === String(out.selAll.checked) && out.selAll.noneDisabled === false, JSON.stringify(out.selAll));
await jsClick(apage, '[data-testid="mil-select-none"]');
await sleep(250);
out.selNone = await apage.evaluate(() => ({
  checked: document.querySelectorAll('#sheetBody [data-act="mil-unit"]:checked').length,
  selCount: document.querySelector('#milSelCount')?.textContent
}));
check('A 선택 해제 → 0명', out.selNone.checked === 0 && out.selNone.selCount === '0', JSON.stringify(out.selNone));

// 검색 필터: '석탄' → 자원에 석탄이 있는 구역만 · '28' → Z028 포함
const expectedSearch = (q) => apage.evaluate((qq) => {
  const g = window.__clay.game;
  const from = window.__clay.uiState.milFrom;
  const RES = { iron: '철광석', copper: '구리', coal: '석탄', gold: '금', stone: '석재', wood: '목재', food: '식량', oil: '석유', rare: '희귀' };
  const words = qq.toLowerCase().split(/\s+/).filter(Boolean);
  const match = (t) => {
    if (t.code === from) return false;
    const res = (t.resources || []).map((k) => `${RES[k] || ''} ${k}`);
    const hay = [t.code, t.name, t.zoneNo != null ? `구역 ${t.zoneNo}` : '', String(t.zoneNo != null ? t.zoneNo : ''), t.biomeKo || '', t.continentKo || '', t.owner ? t.owner.nickname : '빈 구역', ...res].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  };
  return { matches: g.territories.filter(match).map((t) => t.code), total: g.territories.length };
}, q);

console.log('· step: search coal');
await apage.fill('#milSearch', '석탄');
await sleep(400);
out.searchCoal = await apage.evaluate(() => ({
  options: [...document.querySelectorAll('#milTargetSel option')].map((o) => o.value),
  first: document.querySelector('#milTargetSel option')?.textContent,
  quickChips: document.querySelectorAll('#milQuick .mq-chip').length,
  inputValue: document.querySelector('#milSearch')?.value,
  clearVisible: !document.querySelector('#milSearchClear')?.hidden
}));
const expCoal = await expectedSearch('석탄');
const coalSet = new Set(expCoal.matches);
out.searchCoal.expectedCount = expCoal.matches.length;
check('A 검색 "석탄" → 석탄 자원 구역만 즉시 필터', out.searchCoal.options.length > 0 && out.searchCoal.options.every((c) => coalSet.has(c)) && out.searchCoal.options.length === expCoal.matches.length,
  `${out.searchCoal.options.length}/${expCoal.matches.length} first=${out.searchCoal.first}`);
check('A 검색 중에도 빠른 칩·지우기 버튼 유지 · 입력값 유지(IME 안전)', out.searchCoal.quickChips >= 1 && out.searchCoal.clearVisible && out.searchCoal.inputValue === '석탄', JSON.stringify({ q: out.searchCoal.quickChips, c: out.searchCoal.clearVisible }));

await apage.fill('#milSearch', '28');
await sleep(400);
out.search28 = await apage.evaluate(() => ({
  options: [...document.querySelectorAll('#milTargetSel option')].map((o) => o.value),
  selected: document.querySelector('#milTargetSel')?.value,
  selectedLabel: document.querySelector('#milTargetSel option:checked')?.textContent,
  targetName: document.querySelector('[data-testid="mil-target-name"]')?.textContent
}));
const exp28 = await expectedSearch('28');
const set28 = new Set(exp28.matches);
check('A 검색 "28" → 구역 28(Z028) 포함 · 매칭 구역만', out.search28.options.includes('Z028') && out.search28.options.every((c) => set28.has(c)) && out.search28.options.length === exp28.matches.length,
  `${out.search28.options.length}/${exp28.matches.length} sel=${out.search28.selected} ${out.search28.selectedLabel}`);

// 검색 지우기
await jsClick(apage, '[data-testid="mil-search-clear"]');
await sleep(300);
out.afterClear = await apage.evaluate(() => ({
  value: document.querySelector('#milSearch')?.value,
  options: document.querySelectorAll('#milTargetSel option').length,
  selCount: document.querySelector('#milSelCount')?.textContent,
  checked: document.querySelectorAll('#sheetBody [data-act="mil-unit"]:checked').length
}));
check('A 검색 지우기 → 전체 대상 목록 복귀 · 선택 상태 유지(미체크)', out.afterClear.value === '' && out.afterClear.options === out.milInitial.options && out.afterClear.checked === 0, JSON.stringify(out.afterClear));

// 지도에서 고르기: 0명 → 안내 토스트
await jsClick(apage, '[data-testid="mil-pick-map"]');
await sleep(350);
out.pickNoUnit = await apage.evaluate(() => ({ toast: document.querySelector('#toast').textContent, toastHidden: document.querySelector('#toast').hidden, movePick: window.__clay.movePick }));
check('A 지도에서 고르기(0명) → "파견할 유닛을 먼저 선택해 주세요." 안내 · 모드 진입 안 함', out.pickNoUnit.toast.includes('파견할 유닛을 먼저 선택해 주세요.') && !out.pickNoUnit.toastHidden && out.pickNoUnit.movePick === null, JSON.stringify(out.pickNoUnit));

// 시트 닫고 3차(내 기지)로 진입
await jsClick(apage, '[data-testid="sheet-close"]');
await sleep(250);
await apage.evaluate((h) => { window.__clay.goToStage(3, h.lat, h.lng, { reanchor: true, noSnap: true, via: 'button' }); }, homeA);
const at3 = await waitFor(apage, () => { const c = window.__clay; return c.stage === 3 && c.world === 'mini' && !c.busy; }, 150000);
const st3 = await st(apage);
check('A 3차(내 기지 미니어처 월드) 진입', at3 && st3.stage === 3 && st3.world === 'mini', JSON.stringify({ stage: st3.stage, world: st3.world, busy: st3.busy }));

// [인간] 탭 → [이동] 버튼 → movePickMode + 전체 지구(0단계)로 빠져나옴
await jsClick(apage, '[data-testid="tab-char"]');
await waitFor(apage, () => !document.querySelector('#sheet').hidden && !!document.querySelector('[data-testid="unit-move-' + window.__clay.game.myUnits.find((u) => u.kind === 'stickman').id + '"]'), 8000);
await sleep(250);
out.charTab = await apage.evaluate((id) => ({
  sheetTab: window.__clay.uiState.sheetTab,
  hasMoveBtn: !!document.querySelector(`[data-testid="unit-move-${id}"]`),
  moveBtnText: document.querySelector(`[data-testid="unit-move-${id}"]`)?.textContent,
  hasFocusBtn: !!document.querySelector(`[data-testid="focus-unit-${id}"]`)
}), unitAId);
check('A [인간] 탭: 각 유닛 카드에 [3차에서 조종] 옆 [이동] 버튼', out.charTab.hasMoveBtn && out.charTab.moveBtnText === '이동' && out.charTab.hasFocusBtn, JSON.stringify(out.charTab));

await jsClick(apage, `[data-testid="unit-move-${unitAId}"]`);
const entered = await waitFor(apage, () => { const c = window.__clay; return !!c.movePick && c.stage === 0 && c.world === 'globe' && !c.busy; }, 150000);
await sleep(300);
out.entered = await apage.evaluate(() => ({
  movePick: window.__clay.movePick,
  stage: window.__clay.stage, world: window.__clay.world,
  sheetOpen: !document.querySelector('#sheet').hidden,
  bannerHidden: document.querySelector('#movePickBanner').hidden,
  bannerText: document.querySelector('#movePickText').textContent,
  bannerSub: document.querySelector('#movePickSub').textContent,
  barHidden: document.querySelector('#movePickBar').hidden,
  resFinderHidden: document.querySelector('#resFinder').hidden,
  bannerBox: (() => { const r = document.querySelector('#movePickBanner').getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }; })()
}));
check('A [이동] → movePickMode 진입 · 시트 닫힘 · 3차 → 전체 지구(0단계)로 자동 전환', entered && out.entered.movePick && out.entered.movePick.from === homeA.code && out.entered.movePick.unitIds.length === 1 && out.entered.movePick.unitIds[0] === unitAId && out.entered.stage === 0 && out.entered.world === 'globe' && !out.entered.sheetOpen, JSON.stringify(out.entered.movePick));
check('A 상단 배너: "이동할 구역 탭 (유닛 1명)" + 출발 구역 + 화면 안', out.entered.bannerHidden === false && out.entered.bannerText === '이동할 구역 탭 (유닛 1명)' && out.entered.bannerSub.includes(homeA.code) && out.entered.bannerBox.x >= 0 && out.entered.bannerBox.right <= 390 && out.entered.bannerBox.bottom <= 844, JSON.stringify({ t: out.entered.bannerText, s: out.entered.bannerSub, b: out.entered.bannerBox }));
check('A 확인 바는 목적지 고르기 전까지 숨김 · 자원 찾기 숨김', out.entered.barHidden === true && out.entered.resFinderHidden === true, JSON.stringify({ bar: out.entered.barHidden, rf: out.entered.resFinderHidden }));

console.log('· step: pick destination');
// 목적지: 내 구역과 인접한 빈 육지 구역 (육로)
const destCode = await apage.evaluate((h) => {
  const g = window.__clay.game;
  const cands = h.neighbors.map((c) => g.territories.find((t) => t.code === c)).filter((t) => t && !t.owner && t.biome !== 'island');
  const pick = cands[0] || h.neighbors.map((c) => g.territories.find((t) => t.code === c)).filter((t) => t && !t.owner)[0];
  return pick ? pick.code : null;
}, homeA);
out.destCode = destCode;
// 지구본을 목적지 중심으로 돌리고 목적지 구역 중심의 화면 좌표를 탭
const tapPos = await apage.evaluate((code) => {
  const c = window.__clay; const g = c.globe();
  const t = c.game.territories.find((x) => x.code === code);
  g.setAutoRotate(false);
  g.setView(t.lat, t.lng, Math.max(2.05, g.fitDistance() * 0.86), { animate: false });
  g.camera.updateMatrixWorld(true);
  const p = g.screenOf(t.lat, t.lng);
  return { x: p.x, y: p.y, z: p.z, lat: t.lat, lng: t.lng, name: t.name };
}, destCode);
await sleep(500);
await apage.touchscreen.tap(tapPos.x, tapPos.y);
const gotDest = await waitFor(apage, (code) => { const m = window.__clay.movePick; return !!m && m.dest === code && !m.loading; }, 30000, destCode);
await sleep(300);
out.picked = await apage.evaluate(() => ({
  movePick: window.__clay.movePick,
  barHidden: document.querySelector('#movePickBar').hidden,
  routeText: document.querySelector('#movePickRouteText').textContent,
  names: document.querySelector('#movePickNames').textContent,
  detail: document.querySelector('#movePickDetail').textContent,
  detailClass: document.querySelector('#movePickDetail').className,
  goLabel: document.querySelector('#movePickGo').textContent,
  goDisabled: document.querySelector('#movePickGo').disabled,
  barBox: (() => { const r = document.querySelector('#movePickBar').getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }; })(),
  toastHidden: document.querySelector('#toast').hidden
}));
out.tapPos = tapPos;
check('A 지구본에서 목적지 구역 탭 → dest 선택 · 경로 미리보기 표시', gotDest && out.picked.movePick.dest === destCode && out.picked.barHidden === false && out.picked.routeText === `${homeA.code} → ${destCode}`, JSON.stringify({ dest: out.picked.movePick && out.picked.movePick.dest, route: out.picked.movePick && out.picked.movePick.route, err: out.picked.movePick && out.picked.movePick.error, detail: out.picked.detail }));
check('A 경로 미리보기: 육로/해로/항로 · 거리 km · 예상 N초', /(육로|해로|항로) · 거리 [\d,]+km · 예상 [\d.]+초/.test(out.picked.detail), out.picked.detail);
check('A 대상 라벨: 빈 구역 → "점령 출발" (버튼 활성)', out.picked.goLabel === '점령 출발' && out.picked.goDisabled === false, out.picked.goLabel + ' disabled=' + out.picked.goDisabled);
check('A 확인 바 390px 화면 안(잘림 없음)', out.picked.barBox.x >= 0 && out.picked.barBox.right <= 390 && out.picked.barBox.bottom <= 844, JSON.stringify(out.picked.barBox));

// 토스트 사라진 뒤 스크린샷
await waitFor(apage, () => document.querySelector('#toast').hidden, 8000);
await sleep(250);
await apage.screenshot({ path: '/workspace/downloads/earth-dominion-v2.5-movepick.png' });
out.shotMovePick = '/workspace/downloads/earth-dominion-v2.5-movepick.png';
out.shotMilitary = '/workspace/downloads/earth-dominion-v2.5-military.png';

console.log('· step: dispatch');
// 출발: 선택된 유닛 1명만 파견 요청 · 이동 중 상태
const beforeReqs = moveReqs.length;
await apage.tap('#movePickGo', { timeout: 8000 }).catch(() => jsClick(apage, '#movePickGo'));
const sent = await waitFor(apage, (id) => { const c = window.__clay; return !c.movePick && c.game.movements.some((m) => m.status === 'moving' && (m.unit_ids || []).includes(id)); }, 30000, unitAId);
await sleep(600);
out.afterGo = await apage.evaluate((id) => {
  const c = window.__clay; const g = c.game;
  const mv = g.movements.find((m) => m.status === 'moving' && (m.unit_ids || []).includes(id));
  const u = g.myUnits.find((x) => x.id === id);
  return {
    movePick: c.movePick, toast: document.querySelector('#toast').textContent, toastHidden: document.querySelector('#toast').hidden,
    bannerHidden: document.querySelector('#movePickBanner').hidden, barHidden: document.querySelector('#movePickBar').hidden,
    movingCount: c.movements().length,
    movDiag: (() => { try { const arr = c.movements(); return { n: arr.length }; } catch (e) { return { err: String(e && e.stack || e).slice(0, 400) }; } })(),
    movement: mv ? { id: mv.id, kind: mv.kind, route: mv.route, from: mv.from_code, to: mv.to_code, unit_ids: mv.unit_ids, status: mv.status, remain: mv.remain, fromLat: mv.fromLat, toLat: mv.toLat, unitDetails: mv.unitDetails && mv.unitDetails.length } : null,
    unitTcode: u ? u.tcode : null
  };
}, unitAId);
out.moveReq = moveReqs.slice(beforeReqs);
check('A [출발] → POST /api/ed/move 에 선택된 유닛 1명(unitIds=[그 유닛])만 전송', out.moveReq.length === 1 && Array.isArray(out.moveReq[0].unitIds) && out.moveReq[0].unitIds.length === 1 && out.moveReq[0].unitIds[0] === unitAId && out.moveReq[0].to === destCode && out.moveReq[0].from === homeA.code, JSON.stringify(out.moveReq));
check('A 파견 후: movePick 종료 · 배너/확인 바 숨김 · 토스트 "점령 출발"', sent && out.afterGo.movePick === null && out.afterGo.bannerHidden && out.afterGo.barHidden && out.afterGo.toast.includes('점령 출발') && out.afterGo.toast.includes(destCode), JSON.stringify({ toast: out.afterGo.toast, mp: out.afterGo.movePick }));
check('A 이동 중 상태: 유닛 tcode=__moving__ · movements[status=moving] · 화면 이동 유닛 ≥ 1', out.afterGo.unitTcode === '__moving__' && out.afterGo.movement && out.afterGo.movement.status === 'moving' && out.afterGo.movement.unit_ids.length === 1 && out.afterGo.movingCount >= 1,
  JSON.stringify({ tcode: out.afterGo.unitTcode, mv: out.afterGo.movement, moving: out.afterGo.movingCount }));

// ===========================================================================
// B) 데스크톱 (라이벌): 3차 인간 선택 → 정보 카드 [다른 구역으로 이동] · [군사] 체크 → [지도에서 고르기]
// ===========================================================================
console.log('· step: open B page');
const { ctx: bctx, page: bpage } = await openPage({ viewport: { width: 1100, height: 760 }, deviceScaleFactor: 1 }, tokenB, 'B', 'low');
await sleep(300);
const stB = await st(bpage);
const homeB = await bpage.evaluate(() => { const h = window.__clay.game.territories.find((t) => t.mine); return { code: h.code, lat: h.lat, lng: h.lng }; });
const unitBId = await bpage.evaluate(() => window.__clay.game.myUnits.find((u) => u.kind === 'stickman').id);
check('B 라이벌 입장 · 내 구역 1개 · 인간 1명', !!homeB.code && unitBId != null, JSON.stringify(homeB));

// [군사] 탭: 체크 후 지도에서 고르기
await jsClick(bpage, '[data-testid="tab-military"]');
await waitFor(bpage, () => !!document.querySelector('#milSearch'), 8000);
await sleep(250);
await jsClick(bpage, '[data-testid="mil-select-all"]');
await sleep(200);
out.bMil = await bpage.evaluate(() => ({ checked: document.querySelectorAll('#sheetBody [data-act="mil-unit"]:checked').length, selCount: document.querySelector('#milSelCount').textContent }));
await jsClick(bpage, '[data-testid="mil-pick-map"]');
const bEntered = await waitFor(bpage, () => { const c = window.__clay; return !!c.movePick && !c.busy && !document.querySelector('#sheet').hidden === false; }, 30000);
await sleep(300);
out.bPickMap = await bpage.evaluate(() => ({ movePick: window.__clay.movePick, stage: window.__clay.stage, sheetOpen: !document.querySelector('#sheet').hidden, bannerText: document.querySelector('#movePickText').textContent }));
check('B [군사] 체크 유닛(1명) → [지도에서 고르기] → 같은 유닛으로 movePickMode · 시트 닫힘', bEntered && out.bPickMap.movePick && out.bPickMap.movePick.unitIds.length === 1 && out.bPickMap.movePick.unitIds[0] === unitBId && out.bPickMap.movePick.from === homeB.code && out.bPickMap.sheetOpen === false, JSON.stringify(out.bPickMap));
// 취소 버튼
await jsClick(bpage, '[data-testid="movepick-cancel"]');
await sleep(250);
out.bCancel = await bpage.evaluate(() => ({ movePick: window.__clay.movePick, bannerHidden: document.querySelector('#movePickBanner').hidden, barHidden: document.querySelector('#movePickBar').hidden }));
check('B 배너 [취소] → movePick 종료 · 배너/바 숨김', out.bCancel.movePick === null && out.bCancel.bannerHidden && out.bCancel.barHidden, JSON.stringify(out.bCancel));

// 3차로 이동해 인간 선택 → 정보 카드 [다른 구역으로 이동]
await bpage.evaluate((h) => { window.__clay.goToStage(3, h.lat, h.lng, { reanchor: true, noSnap: true, via: 'button' }); }, homeB);
const bAt3 = await waitFor(bpage, () => { const c = window.__clay; return c.stage === 3 && c.world === 'mini' && !c.busy; }, 150000);
check('B 3차 진입', bAt3, '');
await bpage.evaluate((id) => { window.__clay.selectMan(id); }, unitBId);
await bpage.waitForFunction(() => !document.querySelector('#infoCard').hidden, null, { timeout: 8000 }).catch(() => {});
await sleep(400);
out.bCard = await bpage.evaluate(() => ({
  kicker: document.querySelector('#infoKicker').textContent,
  actionsHidden: document.querySelector('#infoActions').hidden,
  moveBtnHidden: document.querySelector('#btnMoveZone').hidden,
  moveBtnText: document.querySelector('#btnMoveZone').textContent,
  btnAttackHidden: document.querySelector('#btnAttack').hidden
}));
check('B 3차 인간 선택 정보 카드 → [다른 구역으로 이동] 버튼 노출', bAt3 && out.bCard.actionsHidden === false && out.bCard.moveBtnHidden === false && out.bCard.moveBtnText === '다른 구역으로 이동', JSON.stringify(out.bCard));
await jsClick(bpage, '#btnMoveZone');
const bOut = await waitFor(bpage, () => { const c = window.__clay; return !!c.movePick && c.stage === 0 && c.world === 'globe' && !c.busy; }, 150000);
await sleep(300);
out.bCardMove = await bpage.evaluate(() => ({ movePick: window.__clay.movePick, stage: window.__clay.stage, world: window.__clay.world, bannerText: document.querySelector('#movePickText').textContent }));
check('B [다른 구역으로 이동] → movePickMode · 3차에서 전체 지구로 빠져나옴', bOut && out.bCardMove.movePick && out.bCardMove.movePick.unitIds[0] === unitBId && out.bCardMove.stage === 0 && out.bCardMove.world === 'globe', JSON.stringify(out.bCardMove));

// ---- 오류 확인 ----
out.errors = allErrors;
check('JS 콘솔/페이지 오류 0건', allErrors.length === 0, allErrors.slice(0, 4).join(' | '));

out.results = results;
const failed = results.filter((r) => !r.ok);
console.log('\n결과: ' + results.filter((r) => r.ok).length + ' passed, ' + failed.length + ' failed');
if (failed.length) console.log('FAILED: ' + failed.map((f) => f.name).join(' ; '));
console.log('JSON_OUT ' + JSON.stringify(out));

try { await browser.close(); } catch (_) {}
srv.kill('SIGKILL');
await sleep(200);
try {
  const { Pool, neonConfig } = await import('@neondatabase/serverless');
  const ws = (await import('ws')).default;
  neonConfig.webSocketConstructor = ws.WebSocket || ws;
  const u = new URL(DB_URL); u.searchParams.delete('channel_binding'); u.searchParams.delete('sslmode');
  const pool = new Pool({ connectionString: u.toString() });
  await pool.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await pool.end();
  console.log('정리: 격리 스키마 ' + SCHEMA + ' 삭제');
} catch (e) { console.log('(정리 경고) ' + e.message); }
process.exit(failed.length ? 1 : 0);
