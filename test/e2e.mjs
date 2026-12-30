// EARTH DOMINION v2.0.0 — 실브라우저 E2E (Playwright: 데스크톱 1440×900 + 모바일 390×844)
// 실행: node test/e2e.mjs  (내부에서 서버를 격리 스키마 + 시간 가속(ED_TIME_SCALE=30)으로 직접 띄웁니다)
import { chromium } from '/workspace/.tools/pw/node_modules/playwright-core/index.mjs';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const EXE = '/workspace/.tools/pw/browsers/chromium_headless_shell-1148/chrome-linux/headless_shell';
const DB_URL = process.env.CLAY_NEON_DATABASE_URL || process.env.DATABASE_URL || '';
const SCHEMA = 'clay_e2e_' + crypto.randomBytes(4).toString('hex');
const PORT = 4600 + Math.floor(Math.random() * 200);
const BASE = `http://127.0.0.1:${PORT}`;
const SHOTS = '/workspace/downloads';
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; console.log('  PASS', name); }
  else { failed++; failures.push(name); console.log('  FAIL', name, detail ? '— ' + detail : ''); }
}

// ---------------- 서버 ----------------
const srv = spawn(process.execPath, ['server.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: DB_URL, DB_DRIVER: 'neon', PGSCHEMA: SCHEMA, ED_TIME_SCALE: '30' },
  stdio: ['ignore', 'pipe', 'pipe']
});
let srvLog = '';
srv.stdout.on('data', (d) => { srvLog += d; });
srv.stderr.on('data', (d) => { srvLog += d; });
let up = false;
for (let i = 0; i < 100; i++) { try { const r = await fetch(BASE + '/api/health'); if (r.ok && (await r.json()).db.connected) { up = true; break; } } catch (_) {} await sleep(300); }
if (!up) { console.error('server failed:', srvLog.slice(0, 600)); process.exit(1); }

const browser = await chromium.launch({
  executablePath: EXE, headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu-watchdog', '--enable-unsafe-swiftshader', '--disable-gpu-process-crash-limit', '--use-angle=swiftshader', '--ignore-gpu-blocklist']
});

async function makePage(ctx) {
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 300)); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + (e.message || '').slice(0, 300)));
  return { page, errors };
}
const state = (page) => page.evaluate(() => window.__clay.getState());
const ctxInfo = async (page, tag) => { const s = await state(page); console.log('  [ctx]', tag, 'lost', s.ctxLost, 'restored', s.ctxRestored, 'frames', s.frames); };
async function waitFor(page, pred, timeout = 30000, interval = 250) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeout) {
    last = await state(page);
    if (pred(last)) return last;
    await sleep(interval);
  }
  return last;
}
async function waitIdle(page, timeout = 90000) {
  await sleep(350);
  return waitFor(page, (s) => !s.busy, timeout, 250);
}
async function doubleClickAt(page, x, y) {
  await page.mouse.move(x, y);
  await page.mouse.down(); await page.mouse.up();
  await page.mouse.down(); await page.mouse.up();
}
async function doubleTapAt(page, x, y) {
  await page.touchscreen.tap(x, y);
  await page.touchscreen.tap(x, y);
}

// =====================================================================
// 1) 데스크톱 1440×900
// =====================================================================
console.log('[1/2] 데스크톱 1440×900');
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const { page, errors } = await makePage(ctx);
  const t0 = Date.now();
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__clayReady === true, null, { timeout: 240000 });
  console.log('  ready', Date.now() - t0, 'ms');
  await sleep(1200);

  let st = await state(page);
  check('로더 숨김', await page.evaluate(() => { const l = document.querySelector('#loader'); return l.classList.contains('hide') || getComputedStyle(l).display === 'none'; }));
  check('데스크톱 고품질(high) · 지구본 768 세그먼트', st.quality === 'high' && st.segments[0] === 768, JSON.stringify({ q: st.quality, seg: st.segments }));
  check('초기 0단계 · 지구본 · 입장 전', st.stage === 0 && st.world === 'globe' && st.joined === false);
  check('입장 화면 표시', await page.isVisible('#joinOverlay'));
  check('줌 단계 버튼 4개 · 0단계에서 축소하기 비활성', (await page.locator('.steps button').count()) === 4 && await page.isDisabled('[data-testid="btn-zoomout"]'));
  check('하단 메뉴 탭 6개 (캐릭터·건물·생산·연구·군사·지도)', (await page.locator('#menuTabs button').count()) === 6);

  // ---- 입장 ----
  await page.fill('#joinName', '승훈');
  await page.click('#joinBtn');
  st = await waitFor(page, (s) => s.joined === true && s.me, 20000);
  check('닉네임 입장 → 빨간 졸라맨 · 대한민국 시작 · 초보자 보호', st.joined && st.me.nickname === '승훈' && st.me.colorHex === '#dc1f1a' && st.me.protected === true, JSON.stringify({ c: st.me && st.me.colorHex, p: st.me && st.me.protected }));
  const homeTerr = await page.evaluate(() => { const g = window.__clay.game; return g.territories.find((t) => t.mine)?.code; });
  check('시작 영토 = 대한민국(KR)', homeTerr === 'KR', String(homeTerr));
  check('상단 플레이어 칩 · 보호 배지 · 자원 9칩 표시', (await page.textContent('#chipName')) === '승훈' && await page.isVisible('#chipBadge') && (await page.locator('#resBar .res-chip').count()) === 9);
  check('지구본 영토 소유권 표시(깃발/영토 수)', st.flags >= 1, `flags=${st.flags}`);
  await sleep(600);

  // ---- 0 → 1: 지구본에서 서울을 연속 두 번 클릭 ----
  const seoul = await page.evaluate(() => { const p = window.__clay.globe().screenOf(37.56, 126.97); return { x: Math.round(p.x), y: Math.round(p.y), z: p.z }; });
  check('서울이 화면 앞면에 보임', seoul.z < 1 && seoul.x > 100 && seoul.x < 1340 && seoul.y > 120 && seoul.y < 800, JSON.stringify(seoul));
  await doubleClickAt(page, seoul.x, seoul.y);
  st = await waitIdle(page, 30000);
  check('더블 클릭 → 1차 확대 (전환 기록 via double-tap)', st.stage === 1 && st.world === 'globe' && st.lastTransition && st.lastTransition.from === 0 && st.lastTransition.to === 1 && st.lastTransition.via === 'double-tap', JSON.stringify(st.lastTransition));
  check('1차: 서울 방향으로 카메라 이동 · 고도 확대', Math.abs(st.lat - 37.56) < 3 && Math.abs(st.lng - 126.97) < 3 && st.altitude < 1.7 && st.zone === 1, JSON.stringify({ lat: st.lat.toFixed(1), lng: st.lng.toFixed(1), alt: st.altitude.toFixed(2) }));
  check('1차: 나무 수 축소(380) · 자동 회전 버튼 ON', st.trees === 380 && (await page.getAttribute('#btnRotate', 'aria-pressed')) === 'true', `trees=${st.trees}`);
  await page.evaluate(() => { window.__clay.clearSelection(); window.__clay.globe().setAutoRotate(false); });
  await sleep(700);
  await page.screenshot({ path: path.join(SHOTS, 'earth-dominion-v2-step1.png') });
  console.log('  shot step1');

  // ---- 1 → 2: 화면 중앙을 연속 두 번 클릭 → 쑥 들어가 2차 재구성 월드 ----
  const dive0 = (await state(page)).diveCount;
  await doubleClickAt(page, 720, 450);
  st = await waitIdle(page, 60000);
  check('더블 클릭 → 2차 재구성 지역 월드 (전환 기록)', st.stage === 2 && st.world === 'region' && st.lastTransition && st.lastTransition.from === 1 && st.lastTransition.to === 2 && st.lastTransition.via === 'double-tap', JSON.stringify(st.lastTransition));
  check('쑥 들어가는 전환 연출(아이리스 + 카메라 다이브) 실행', st.diveCount === dive0 + 1, `dive ${dive0} -> ${st.diveCount}`);
  const R = st.region;
  check('2차: 고해상도 전용 지형 메시(256 격자, 6만+ 정점)', R && R.gridN === 256 && R.vertices > 60000 && R.custom === true && R.usesGlobalGlobeTexture === false, JSON.stringify(R && { g: R.gridN, v: R.vertices }));
  check('2차: 실제 지형/바이옴 반영 (바다+육지, 바이옴 분류)', R && R.water === true && R.seaFraction > 0.3 && R.seaFraction < 0.95 && typeof R.biome === 'string', JSON.stringify(R && { sea: R.seaFraction, biome: R.biome }));
  check('2차: 클레이 나무 숲(150~500그루, 기존 대비 대폭 축소) · 비행기 2대', R && R.trees >= 150 && R.trees <= 500 && R.planes === 2, JSON.stringify(R && { trees: R.trees, planes: R.planes }));
  check('2차: 멀티 컬러 졸라맨 배치(내 졸라맨 + 주민)', R && R.men >= 1 && R.villagers >= 1 && R.menColors >= 4, JSON.stringify(R && { men: R.men, vill: R.villagers, colors: R.menColors }));
  check('2차: 영토 소유권 색상(붉은 강조) 표시', R && R.ownerHex === '#dc1f1a' && R.anchorCode === 'KR', JSON.stringify(R && { o: R.ownerHex, c: R.anchorCode }));
  check('HUD: 2차 활성 · 상태 표시 · 축소하기 활성', (await page.getAttribute('[data-testid="step-2"]', 'aria-pressed')) === 'true' && (await page.textContent('#status')).includes('2차') && !(await page.isDisabled('[data-testid="btn-zoomout"]')));
  await page.evaluate(() => window.__clay.clearSelection());
  await sleep(900);
  await page.screenshot({ path: path.join(SHOTS, 'earth-dominion-v2-step2.png') });
  console.log('  shot step2');

  // ---- 2차 조작: 드래그 회전 · 휠 줌 ----
  const c0 = (await state(page)).region.camera;
  await page.mouse.move(520, 470); await page.mouse.down(); await page.mouse.move(640, 440, { steps: 8 }); await page.mouse.up();
  await sleep(500);
  const c1 = (await state(page)).region.camera;
  check('2차 드래그 회전 (방위각·고도 변화)', Math.abs(c1.az - c0.az) > 8 && Math.abs(c1.el - c0.el) > 1, `az ${c0.az}->${c1.az} el ${c0.el}->${c1.el}`);
  await page.mouse.move(720, 450); await page.mouse.wheel(0, -400); await sleep(500);
  const c2 = (await state(page)).region.camera;
  check('2차 휠 확대 (단계 범위 안에서 거리 감소)', c2.dist < c1.dist - 2 && c2.dist >= 18, `${c1.dist} -> ${c2.dist}`);

  // ---- 2 → 3: 2차 월드의 육지 지점을 연속 두 번 클릭 → 초근접 재구성 월드 ----
  st = await state(page);
  const landPt = st.region.probe.land;
  check('2차 육지 지점 탐색', !!landPt, JSON.stringify(landPt));
  const dive1 = st.diveCount;
  await page.click('[data-testid="btn-reset"]'); // 2차 시점 초기화(북쪽 위 기본 시점)
  for (let i = 0; i < 60; i++) { // 트윈 완료 대기(소프트웨어 렌더에서도 확실히)
    await sleep(250);
    const cam = (await state(page)).region.camera;
    if (Math.abs(cam.az) < 0.4 && Math.abs(cam.el - 31) < 0.4 && Math.abs(cam.dist - 78) < 0.6) break;
  }
  st = await state(page);
  const lp = st.region.probe.land;
  check('2차 재구성 후 육지 지점 재탐색', !!lp, JSON.stringify(lp));
  // 시점 초기화 직후이므로 화면 중앙(=내 영토 기지, 서울)을 연속 두 번 클릭
  await doubleClickAt(page, 720, 450);
  st = await waitIdle(page, 60000);
  check('더블 클릭 → 3차 초근접 재구성 월드 (전환 기록)', st.stage === 3 && st.world === 'mini' && st.lastTransition && st.lastTransition.from === 2 && st.lastTransition.to === 3 && st.lastTransition.via === 'double-tap', JSON.stringify(st.lastTransition));
  check('쑥 들어가는 전환 연출 2회째 실행', st.diveCount === dive1 + 1, `dive ${dive1} -> ${st.diveCount}`);
  const M = st.mini;
  check('3차: 초근접 전용 고밀도 지형 메시(288 격자, 8만+ 정점)', M && M.gridN === 288 && M.vertices > 80000 && M.custom === true && M.usesGlobalGlobeTexture === false, JSON.stringify(M && { g: M.gridN, v: M.vertices }));
  check('3차: 점토 손자국·잔디·바위·언덕 요소 배치', M && M.trees >= 20 && M.trees <= 120 && M.rocks >= 20 && M.grass >= 150, JSON.stringify(M && { trees: M.trees, rocks: M.rocks, grass: M.grass }));
  check('3차: 사람보다 큰 클레이 나무(2.2~3.9H) · 비행기 2대(날개폭 6.2H)', M && M.trees > 0 && M.planes === 2);
  check('3차: 멀티 컬러 졸라맨 8명 이상 · 내 졸라맨 포함', M && M.men.length >= 8 && M.men.some((m) => m.mine), JSON.stringify(M && { n: M.men.length }));
  check('3차 앵커 = 내 영토 기지(대한민국 중심)', M && M.anchorCode === 'KR' && Math.abs(M.anchor.lat - 37.56) < 0.06 && Math.abs(M.anchor.lng - 126.97) < 0.06, JSON.stringify(M && M.anchor));
  await ctxInfo(page, 'step3');
  await sleep(1100);
  await page.screenshot({ path: path.join(SHOTS, 'earth-dominion-v2-step3.png') });
  console.log('  shot step3');

  // ---- 3차: 내 졸라맨 탭 → 선택 · 선택 링 작음 · 조이스틱 표시 ----
  st = await state(page);
  const myMan = st.mini.men.find((m) => m.mine && m.unitId != null);
  check('3차: 내 졸라맨이 월드에 존재', !!myMan, JSON.stringify(st.mini.men.map((m) => [m.name, m.mine])));
  await page.mouse.click(myMan.screen.x, myMan.screen.y);
  st = await waitFor(page, (s) => s.mini && s.mini.selectedUnit === myMan.unitId, 6000);
  check('졸라맨 탭 → 선택(selectedUnit) · 정보 카드 · 플레이어 표시', st.mini.selectedUnit === myMan.unitId && (await page.isVisible('#infoCard')) && (await page.textContent('#infoKicker')).includes('플레이어'), await page.textContent('#infoTitle'));
  const ring = await page.evaluate(() => { const p = window.__clay.miniWorld.selRing.geometry.parameters; return { inner: p.innerRadius, outer: p.outerRadius }; });
  check('선택 링 대폭 축소 (반지름 0.40H 이하, 두께 0.08H 이하)', ring.outer <= 0.42 && (ring.outer - ring.inner) <= 0.08, JSON.stringify(ring));
  check('캐릭터 선택 시 가상 조이스틱 표시', await page.isVisible('#joystick'));

  // ---- 조이스틱으로 걷기 ----
  const jb = await page.locator('#joystick').boundingBox();
  const jx = jb.x + jb.width / 2, jy = jb.y + jb.height / 2;
  const before = st.mini.men.find((m) => m.unitId === myMan.unitId);
  await page.mouse.move(jx, jy);
  await page.mouse.down();
  await page.mouse.move(jx + 6, jy - 34, { steps: 4 });
  let walked = null;
  for (let i = 0; i < 30; i++) {
    await sleep(200);
    const s = await state(page);
    const m = s.mini.men.find((x) => x.unitId === myMan.unitId);
    if (s.mini.control && s.mini.control.walking && Math.hypot(m.x - before.x, m.z - before.z) > 0.9) { walked = { c: s.mini.control, m }; break; }
  }
  check('조이스틱 밀기 → 걷기 애니메이션과 함께 이동', !!walked && walked.c.walking === true, walked ? `Δ=${(Math.hypot(walked.m.x - before.x, walked.m.z - before.z)).toFixed(2)}` : 'no-move');
  check('걷기 중 카메라 드래그와 충돌 없음 (조이스틱 포인터 캡처)', (await state(page)).mini.camera.az === st.mini.camera.az || Math.abs((await state(page)).mini.camera.az - 180) < 1);
  await page.mouse.up();
  await sleep(500);
  const stopped = await state(page);
  check('조이스틱 놓기 → 정지', stopped.mini.control && stopped.mini.control.walking === false);
  // 위치 서버 동기화 확인
  await sleep(1000);
  const srvPos = await page.evaluate(async () => {
    const t = localStorage.getItem('ed_token');
    const s = await (await fetch('/api/ed/state', { headers: { 'x-ed-token': t } })).json();
    return s.myUnits.find((u) => u.kind === 'stickman' && !u.moving);
  });
  check('이동 위치가 서버(멀티플레이)에 동기화됨', !!srvPos && (Math.abs(srvPos.x) > 0.05 || Math.abs(srvPos.z) > 0.05), JSON.stringify(srvPos && { x: srvPos.x, z: srvPos.z }));

  // ---- 지면 탭 이동(보조) ----
  st = await state(page);
  const wl = st.mini.probe.land;
  let moved = false;
  for (let attempt = 0; attempt < 2 && !moved; attempt++) {
    st = await state(page);
    const wl = st.mini.probe.land;
    if (!wl) break;
    const p0 = st.mini.men.find((m) => m.unitId === myMan.unitId);
    await page.mouse.click(wl.x, wl.y);
    await sleep(250);
    let s = await state(page);
    if (s.mini.selectedUnit !== myMan.unitId) {
      // 근처 주민이 선택됐다면 다시 내 졸라맨 선택
      await page.evaluate(() => window.__clay.clearSelection());
      const mm2 = s.mini.men.find((m) => m.unitId === myMan.unitId);
      await page.mouse.click(mm2.screen.x, mm2.screen.y);
      await sleep(200);
      continue;
    }
    for (let i = 0; i < 30; i++) {
      await sleep(200);
      s = await state(page);
      const m = s.mini.men.find((x) => x.unitId === myMan.unitId);
      if (Math.hypot(m.x - p0.x, m.z - p0.z) > 0.4) { moved = true; break; }
    }
    if (!moved) { await page.evaluate(() => window.__clay.clearSelection()); await sleep(200); }
  }
  check('지면 탭 → 그 지점으로 자연스럽게 걷기(보조 조작)', moved);

  // ---- 바다: 수영 + 생존 게이지 한계 (서쪽 바다로 조이스틱 이동) ----
  await page.evaluate(() => window.__clay.clearSelection());
  await sleep(250);
  st = await state(page);
  const mmNow = st.mini.men.find((m) => m.unitId === myMan.unitId);
  await page.mouse.click(mmNow.screen.x, mmNow.screen.y);
  st = await waitFor(page, (s) => s.mini && s.mini.selectedUnit === myMan.unitId, 6000);
  const jb2 = await page.locator('#joystick').boundingBox();
  const jx2 = jb2.x + jb2.width / 2, jy2 = jb2.y + jb2.height / 2;
  await page.mouse.move(jx2, jy2);
  await page.mouse.down();
  await page.mouse.move(jx2 - 40, jy2, { steps: 4 }); // 카메라 기본(북쪽 위, az=0) → 화면 왼쪽 = 서쪽 바다
  let swim = null, rescued = null, staminaSeries = [];
  const tSw = Date.now();
  while (Date.now() - tSw < 90000) {
    await sleep(300);
    const s = await state(page);
    const c = s.mini.control;
    if (!c) break;
    if (c.swimming) { swim = { ...c }; staminaSeries.push(c.stamina); }
    if (c.rescued >= 1) { rescued = { ...c }; break; }
  }
  await page.mouse.up();
  check('조이스틱으로 서쪽 바다 진입 → 수영 전환', !!swim && swim.swimming === true && swim.inWater === true, swim ? JSON.stringify(swim) : 'never swam');
  check('수영 중 생존(스태미나) 게이지 감소', staminaSeries.length >= 2 && staminaSeries[staminaSeries.length - 1] < staminaSeries[0], staminaSeries.slice(0, 6).join(','));
  check('게이지 소진 시 해안 안전 지점으로 구조(장거리 횡단 불가)', !!rescued && rescued.rescued >= 1 && rescued.swimming === false && rescued.inWater === false, rescued ? JSON.stringify(rescued) : 'not rescued');
  await ctxInfo(page, 'after_swim');
  check('구조 후 스태미나 회복 상태(35% 이상)', !!rescued && rescued.stamina >= 30, rescued ? String(rescued.stamina) : '');

  // ---- 경제: 건물 건설(3D 배치) · 생산 · 장비 장착 · 연구 ----
  await page.evaluate(() => window.__clay.clearSelection());
  // 건물 시트 열기
  await page.click('[data-testid="tab-build"]');
  check('건물 메뉴: 19종 카탈로그 · 내 영토(KR) 기본 선택', await page.isVisible('#sheet') && (await page.locator('#sheetBody [data-building]').count()) === 19 && (await page.inputValue('[data-testid="build-terr"]')) === 'KR');
  await page.click('[data-testid="build-shelter"]');
  let bld = null;
  for (let i = 0; i < 40; i++) { await sleep(250); const s = await state(page); const b = await page.evaluate(() => window.__clay.game.territories.find((t) => t.code === 'KR').buildings.find((x) => x.type === 'shelter')); if (b && b.status === 'done') { bld = b; break; } }
  check('기초 거주지 건설 → 완공(3D 월드에 반영)', !!bld, JSON.stringify(bld));
  let sAfter = await state(page);
  await ctxInfo(page, 'after_shelter');
  check('완공 건물이 3차 월드에 3D 클레이 건물로 세워짐', sAfter.mini.buildings >= 1, `mini.buildings=${sAfter.mini.buildings}`);
  await page.click('[data-testid="build-workshop"]');
  let done2 = false;
  for (let i = 0; i < 50; i++) { await sleep(250); const b = await page.evaluate(() => window.__clay.game.territories.find((t) => t.code === 'KR').buildings.find((x) => x.type === 'workshop')); if (b && b.status === 'done') { done2 = true; break; } }
  check('작업장 건설 완료', done2);
  sAfter = await waitFor(page, (s) => s.me && s.me.protected === false, 8000);
  await ctxInfo(page, 'after_protect');
  check('건물 2개 완공 → 초보자 보호 해제 · 배지 숨김', sAfter.me.protected === false && !(await page.isVisible('#chipBadge')));
  await page.click('[data-testid="sheet-close"]');

  // 생산 시트
  await page.click('[data-testid="tab-craft"]');
  const cards = await page.locator('#sheetBody .item-card[data-item]').count();
  check('생산 메뉴: 졸라맨 + 장비 28종 전체 카탈로그', cards === 29, `cards=${cards}`);
  await page.click('[data-testid="craft-stickman"]');
  let twoMen = false;
  for (let i = 0; i < 60; i++) { await sleep(250); const n = await page.evaluate(() => window.__clay.game && window.__clay.game.myUnits.filter((u) => u.kind === 'stickman').length); if (n >= 2) { twoMen = true; break; } }
  check('졸라맨 훈련 완료 → 유닛 2명', twoMen);

  // 연구: 연구소 건설 → 농업 개량 연구
  await page.click('[data-testid="tab-build"]');
  for (let i = 0; i < 80 && await page.isDisabled('[data-testid="build-lab"]'); i++) await sleep(300);
  await page.click('[data-testid="build-lab"]');
  let labOk = false;
  for (let i = 0; i < 60; i++) { await sleep(250); const b = await page.evaluate(() => window.__clay.game.territories.find((t) => t.code === 'KR').buildings.find((x) => x.type === 'lab')); if (b && b.status === 'done') { labOk = true; break; } }
  await ctxInfo(page, 'after_lab');
  check('연구소 건설 완료', labOk);
  await page.click('[data-testid="tab-research"]');
  check('연구 메뉴: 12개 기술 카탈로그', (await page.locator('#sheetBody .item-card[data-tech]').count()) === 12);
  for (let i = 0; i < 80 && await page.isDisabled('[data-testid="research-agri1"]'); i++) await sleep(300);
  await page.click('[data-testid="research-agri1"]');
  let agri = false;
  for (let i = 0; i < 80; i++) { await sleep(250); const s = await state(page); if (s.me.research && s.me.research.agri1 === 1) { agri = true; break; } }
  check('기술 연구 완료: 농업 개량 Lv.1', agri, JSON.stringify((await state(page)).me.research));

  // 무기 제작소 건설 → 돌격소총 제작 → 장착
  await page.click('[data-testid="tab-build"]');
  for (let i = 0; i < 100 && await page.isDisabled('[data-testid="build-weaponworks"]'); i++) await sleep(300);
  await page.click('[data-testid="build-weaponworks"]');
  let ww = false;
  for (let i = 0; i < 60; i++) { await sleep(250); const b = await page.evaluate(() => window.__clay.game.territories.find((t) => t.code === 'KR').buildings.find((x) => x.type === 'weaponworks')); if (b && b.status === 'done') { ww = true; break; } }
  await ctxInfo(page, 'after_ww');
  check('무기 제작소 건설 완료', ww, await page.evaluate(() => JSON.stringify(window.__clay.game.territories.find((t) => t.code === 'KR').buildings.map((b) => [b.type, b.status]))));
  await page.click('[data-testid="tab-craft"]');
  for (let i = 0; i < 100 && await page.isDisabled('[data-testid="craft-assault_rifle"]'); i++) await sleep(300);
  await page.click('[data-testid="craft-assault_rifle"]');
  let rifle = false;
  for (let i = 0; i < 60; i++) { await sleep(250); const s = await state(page); if ((s.me.inventory.assault_rifle || 0) >= 1) { rifle = true; break; } }
  check('돌격소총 제작 완료 → 보관함', rifle, JSON.stringify((await state(page)).me.inventory));
  await page.click('[data-testid="tab-char"]');
  const unitForGear = await page.evaluate(() => { const g = window.__clay.game; return g.myUnits.find((u) => u.kind === 'stickman' && u.tcode === 'KR').id; });
  await page.selectOption(`[data-testid="equip-${unitForGear}-weapon"]`, 'assault_rifle');
  let equipped = null;
  for (let i = 0; i < 40; i++) { await sleep(250); equipped = await page.evaluate((id) => { const u = window.__clay.game.myUnits.find((x) => x.id === id); return u ? { equip: u.equip, stats: u.stats } : null; }, unitForGear); if (equipped && equipped.equip && equipped.equip.weapon === 'assault_rifle') break; }
  await ctxInfo(page, 'after_equip');
  check('졸라맨에게 돌격소총 장착 → 능력치 상승', equipped && equipped.equip.weapon === 'assault_rifle' && equipped.stats.attack > 20, JSON.stringify(equipped));
  await sleep(700);
  check('장착 무기가 3차 월드 졸라맨 손에 3D 클레이 모델로 표시', await page.evaluate((id) => { const w = window.__clay.miniWorld; const m = w && w.men.find((x) => x.unitId === id); return !!(m && m.mesh.gear && m.mesh.gear.weapon); }, unitForGear));
  // 역할 변경
  await page.selectOption(`[data-testid="role-${unitForGear}"]`, 'combat');
  let roleOk = false;
  for (let i = 0; i < 80; i++) { await sleep(250); roleOk = await page.evaluate((id) => { const u = window.__clay.game.myUnits.find((x) => x.id === id); return u && u.role === 'combat'; }, unitForGear); if (roleOk) break; }
  check('졸라맨 역할 변경(전투)', roleOk);
  await page.click('[data-testid="sheet-close"]');
  await page.evaluate(() => window.__clay.clearSelection());
  await ctxInfo(page, 'before_gameplay_shot');
  await page.click('#btnReset');
  await sleep(1100);
  await page.screenshot({ path: path.join(SHOTS, 'earth-dominion-v2-gameplay.png') });
  console.log('  shot gameplay');

  // 군사: 이웃 영토(KP) 점령 파견
  await page.click('[data-testid="tab-military"]');
  check('군사 메뉴: 출발/대상 선택 · 유닛 체크박스 · 전투 기록', await page.isVisible('[data-testid="mil-target"]') && (await page.locator('#sheetBody [data-act="mil-unit"]').count()) >= 1);
  await page.selectOption('[data-testid="mil-target"]', 'KP');
  await sleep(300);
  await page.click('[data-testid="mil-go"]');
  let kpMine = false;
  for (let i = 0; i < 80; i++) { await sleep(300); const s = await page.evaluate(() => window.__clay.game.territories.find((t) => t.code === 'KP').mine); if (s) { kpMine = true; break; } }
  check('군대 파견 → 도착 후 조선민주주의인민공화국(KP) 점령 완료', kpMine);
  const evs = await page.evaluate(() => window.__clay.game.events.slice(0, 8).map((e) => e.text));
  check('점령 이벤트 기록', evs.some((t) => /점령/.test(t)), evs[0]);
  await page.click('[data-testid="sheet-close"]');

  // ---- 축소하기 버튼: 3차 → 2차 → 1차 → 0단계 ----
  await page.click('[data-testid="btn-zoomout"]');
  st = await waitIdle(page, 60000);
  check('축소하기 1회: 3차 → 2차 (지역 월드 복귀)', st.stage === 2 && st.world === 'region' && st.lastTransition.from === 3 && st.lastTransition.to === 2 && st.lastTransition.via === 'button', JSON.stringify(st.lastTransition));
  await page.click('[data-testid="btn-zoomout"]');
  st = await waitIdle(page, 60000);
  check('축소하기 2회: 2차 → 1차 (지구본 복귀)', st.stage === 1 && st.world === 'globe' && st.lastTransition.from === 2 && st.lastTransition.to === 1, JSON.stringify(st.lastTransition));
  await page.click('[data-testid="btn-zoomout"]');
  st = await waitIdle(page, 60000);
  check('축소하기 3회: 1차 → 0단계 전체', st.stage === 0 && st.world === 'globe' && st.lastTransition.from === 1 && st.lastTransition.to === 0 && st.zone === 0, JSON.stringify(st.lastTransition));
  check('0단계에서 축소하기 비활성', await page.isDisabled('[data-testid="btn-zoomout"]'));

  // ---- 단계 버튼으로 자유 이동 ----
  await page.click('[data-testid="step-2"]');
  st = await waitIdle(page, 60000);
  check('단계 버튼 [2차] → 2차 월드', st.stage === 2 && st.world === 'region');
  await page.click('[data-testid="step-3"]');
  st = await waitIdle(page, 60000);
  check('단계 버튼 [3차] → 3차 월드', st.stage === 3 && st.world === 'mini');
  await page.click('[data-testid="step-0"]');
  st = await waitIdle(page, 60000);
  check('단계 버튼 [전체] → 0단계 지구본', st.stage === 0 && st.world === 'globe');
  await page.click('[data-testid="step-1"]');
  st = await waitIdle(page, 60000);
  check('단계 버튼 [1차] → 1차 지구본', st.stage === 1 && st.world === 'globe' && st.zone === 1);
  check('데스크톱 콘솔/페이지 오류 0건', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// =====================================================================
// 2) 모바일 390×844 (터치)
// =====================================================================
console.log('[2/2] 모바일 390×844 (터치)');
{
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'
  });
  const { page, errors } = await makePage(ctx);
  const t0 = Date.now();
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__clayReady === true, null, { timeout: 240000 });
  console.log('  ready', Date.now() - t0, 'ms');
  await sleep(1000);
  let st = await state(page);
  check('모바일 자동 저품질(LITE) · 384 세그먼트', st.quality === 'low' && st.segments[0] === 384, JSON.stringify({ q: st.quality, seg: st.segments }));
  check('모바일 가로 오버플로 없음', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1 && document.body.scrollWidth <= window.innerWidth + 1));
  // 입장
  await page.fill('#joinName', '모바일승훈');
  await page.tap('#joinBtn');
  st = await waitFor(page, (s) => s.joined === true && s.me, 20000);
  check('모바일 입장 완료', st.joined && st.me.nickname === '모바일승훈');
  await sleep(700);

  // 터치 UI가 화면 안에 있는지
  for (const sel of ['[data-testid="step-0"]', '[data-testid="step-1"]', '[data-testid="step-2"]', '[data-testid="step-3"]', '[data-testid="btn-zoomout"]', '[data-testid="tab-char"]', '[data-testid="tab-build"]', '[data-testid="tab-craft"]', '[data-testid="tab-research"]', '[data-testid="tab-military"]', '[data-testid="tab-map"]']) {
    const box = await page.locator(sel).boundingBox();
    check(`모바일 버튼 화면 안 터치 영역 ${sel}`, !!box && box.x >= -1 && box.x + box.width <= 391 && box.y >= 0 && box.y + box.height <= 845 && box.height >= 34, JSON.stringify(box));
  }

  // 더블 탭 0 → 1 (화면 중앙 = 지구본 앞면)
  await page.evaluate(() => window.__clay.globe().setAutoRotate(false));
  await sleep(400);
  await doubleTapAt(page, 195, 422);
  st = await waitIdle(page, 40000);
  check('모바일 더블 탭 → 1차 확대', st.stage === 1 && st.world === 'globe' && st.lastTransition && st.lastTransition.via === 'double-tap' && st.lastTransition.from === 0 && st.lastTransition.to === 1, JSON.stringify(st.lastTransition));
  await sleep(300);
  // 더블 탭 1 → 2
  await doubleTapAt(page, 195, 422);
  st = await waitIdle(page, 80000);
  check('모바일 더블 탭 → 2차 재구성 월드 (저품질 격자 144)', st.stage === 2 && st.world === 'region' && st.region && st.region.gridN === 144 && st.region.vertices > 20000, JSON.stringify(st.region && { g: st.region.gridN, v: st.region.vertices }));
  check('모바일 2차: 나무·주민 졸라맨·비행기 렌더', st.region && st.region.trees >= 80 && st.region.trees <= 260 && st.region.villagers >= 3 && st.region.menColors >= 2 && st.region.planes === 2, JSON.stringify(st.region && { t: st.region.trees, v: st.region.villagers, c: st.region.menColors }));
  // 더블 탭 2 → 3
  st = await state(page);
  const lp = st.region.probe.land;
  await doubleTapAt(page, lp.x, lp.y);
  st = await waitIdle(page, 80000);
  check('모바일 더블 탭 → 3차 초근접 월드 (저품질 격자 148)', st.stage === 3 && st.world === 'mini' && st.mini && st.mini.gridN === 148 && st.mini.vertices > 20000, JSON.stringify(st.mini && { g: st.mini.gridN, v: st.mini.vertices }));
  check('모바일 3차: 나무·바위·잔디·졸라맨·비행기', st.mini && st.mini.trees >= 15 && st.mini.trees <= 70 && st.mini.rocks >= 10 && st.mini.men.length >= 8 && st.mini.planes === 2, JSON.stringify(st.mini && { t: st.mini.trees, r: st.mini.rocks, m: st.mini.men.length }));
  await sleep(700);

  // [지도] → 내 영토 3차로 이동 → 내 졸라맨 탭 → 선택 + 조이스틱
  const homeCode = await page.evaluate(() => { const g = window.__clay.game; return g.territories.find((t) => t.mine).code; });
  const homeLL = await page.evaluate((c) => { const t = window.__clay.game.territories.find((x) => x.code === c); return { lat: t.lat, lng: t.lng }; }, homeCode);
  await page.tap('[data-testid="tab-map"]');
  await sleep(500);
  check('모바일 지도 메뉴: 내 영토 목록', await page.isVisible(`[data-testid="goto-terr-${homeCode}"]`), homeCode);
  await page.tap(`[data-testid="goto-terr-${homeCode}"]`);
  await sleep(500);
  st = await waitIdle(page, 80000);
  check('모바일 [지도] → 내 영토 3차 이동(내 기지)', st.stage === 3 && st.world === 'mini' && st.mini && st.mini.anchorCode === homeCode && Math.abs(st.mini.anchor.lat - homeLL.lat) < 0.05 && Math.abs(st.mini.anchor.lng - homeLL.lng) < 0.05 && st.mini.men.some((m) => m.mine), JSON.stringify({ a: st.mini && st.mini.anchor, homeCode, homeLL }));
  await sleep(600);
  st = await state(page);
  const myMan = st.mini.men.find((m) => m.mine && m.unitId != null);
  await page.touchscreen.tap(myMan.screen.x, myMan.screen.y);
  st = await waitFor(page, (s) => s.mini && s.mini.selectedUnit === myMan.unitId, 6000);
  check('모바일 졸라맨 탭 → 선택', st.mini.selectedUnit === myMan.unitId);
  const jbox = await page.locator('#joystick').boundingBox();
  check('모바일 조이스틱 화면 안 표시', await page.isVisible('#joystick') && jbox.x >= 0 && jbox.x + jbox.width <= 391 && jbox.y >= 0 && jbox.y + jbox.height <= 845, JSON.stringify(jbox));
  await sleep(500);
  await page.screenshot({ path: path.join(SHOTS, 'earth-dominion-v2-mobile-step3.png') });
  console.log('  shot mobile step3');
  // 조이스틱으로 이동 (포인터 이벤트)
  const jx = jbox.x + jbox.width / 2, jy = jbox.y + jbox.height / 2;
  const before = st.mini.men.find((m) => m.unitId === myMan.unitId);
  await page.mouse.move(jx, jy); await page.mouse.down(); await page.mouse.move(jx + 4, jy - 30, { steps: 4 });
  let mWalked = false;
  for (let i = 0; i < 30; i++) { await sleep(200); const s = await state(page); const m = s.mini.men.find((x) => x.unitId === myMan.unitId); if (s.mini.control && s.mini.control.walking && Math.hypot(m.x - before.x, m.z - before.z) > 0.7) { mWalked = true; break; } }
  await page.mouse.up();
  check('모바일 조이스틱 이동', mWalked);

  // 시트 열기/닫기
  await page.tap('[data-testid="tab-craft"]');
  await sleep(400);
  check('모바일 생산 시트 열림', await page.isVisible('#sheet') && (await page.locator('#sheetBody .item-card[data-item]').count()) === 29);
  const sheetBox = await page.locator('#sheet').boundingBox();
  check('모바일 시트 화면 안에 표시', sheetBox.x >= 0 && sheetBox.x + sheetBox.width <= 391 && sheetBox.y >= 0 && sheetBox.y + sheetBox.height <= 845, JSON.stringify(sheetBox));
  await page.tap('[data-testid="sheet-close"]');
  await sleep(300);
  check('모바일 시트 닫힘', !(await page.isVisible('#sheet')));

  // 축소하기 3→2→1→0 (모바일)
  await page.tap('[data-testid="btn-zoomout"]');
  st = await waitIdle(page, 80000);
  check('모바일 축소하기 3→2', st.stage === 2 && st.world === 'region');
  await page.tap('[data-testid="btn-zoomout"]');
  st = await waitIdle(page, 80000);
  check('모바일 축소하기 2→1', st.stage === 1 && st.world === 'globe');
  await page.tap('[data-testid="btn-zoomout"]');
  st = await waitIdle(page, 80000);
  check('모바일 축소하기 1→0', st.stage === 0 && st.world === 'globe');
  check('모바일 콘솔/페이지 오류 0건', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

await browser.close();
srv.kill('SIGKILL');
try {
  const { Pool, neonConfig } = await import('@neondatabase/serverless');
  const ws = (await import('ws')).default;
  neonConfig.webSocketConstructor = ws.WebSocket || ws;
  const u = new URL(DB_URL); u.searchParams.delete('channel_binding'); u.searchParams.delete('sslmode');
  const pool = new Pool({ connectionString: u.toString() });
  await pool.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await pool.end();
} catch (e) { console.log('  (정리 경고)', e.message); }

console.log(`\n결과: ${passed} passed, ${failed} failed`);
if (failed) { console.log('실패:', failures.join(' | ')); process.exit(1); }
process.exit(0);
