// EARTH DOMINION — 실브라우저 E2E (Playwright: 데스크톱 1440×900 + 모바일 390×844)
// 실행: node test/e2e.mjs  (내부에서 서버를 격리 스키마로 직접 띄웁니다)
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
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: DB_URL, DB_DRIVER: 'neon', PGSCHEMA: SCHEMA },
  stdio: ['ignore', 'pipe', 'pipe']
});
let srvLog = '';
srv.stdout.on('data', (d) => { srvLog += d; });
srv.stderr.on('data', (d) => { srvLog += d; });
let up = false;
for (let i = 0; i < 80; i++) { try { const r = await fetch(BASE + '/api/health'); if (r.ok) { up = true; break; } } catch (_) {} await sleep(300); }
if (!up) { console.error('server failed:', srvLog.slice(0, 600)); process.exit(1); }

const browser = await chromium.launch({
  executablePath: EXE, headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu-watchdog', '--enable-unsafe-swiftshader', '--disable-gpu-process-crash-limit', '--use-angle=swiftshader', '--ignore-gpu-blocklist']
});

async function makePage(ctx) {
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message.slice(0, 200)));
  return { page, errors };
}
const state = (page) => page.evaluate(() => window.__clay.getState());
async function waitState(page, pred, timeout = 9000) {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeout) {
    last = await state(page);
    if (pred(last)) return last;
    await sleep(200);
  }
  return last;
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
  await page.waitForFunction(() => window.__clayReady === true, null, { timeout: 180000 });
  console.log('  ready', Date.now() - t0, 'ms');
  await sleep(1500);

  check('로더 숨김', await page.evaluate(() => getComputedStyle(document.querySelector('#loader')).display === 'none' || document.querySelector('#loader').classList.contains('hide')));
  let st = await state(page);
  check('데스크톱 고품질(high) · 768 세그먼트', st.quality === 'high' && st.segments[0] === 768, JSON.stringify({ q: st.quality, seg: st.segments }));
  check('초기 0단계 · 지구본 모드', st.step === 0 && st.mode === 'globe');
  check('텍스처/지오데이터 정상 로드(맨 8명 위치)', st.men[0].city === '서울' && st.men[0].isPlayer === true);
  check('졸라맨 8명 · 색상 8종', st.men.length === 8 && new Set(st.men.map((m) => m.hex)).size === 8, JSON.stringify(st.men.map((m) => m.name)));
  check('나무/비행기 배치', st.trees > 1000 && st.planes === 2, `trees=${st.trees} planes=${st.planes}`);
  check('HUD 상태 v1.0', (await page.textContent('#status')).includes('v1.0'));
  check('줌 단계 버튼 4개', (await page.locator('.steps button').count()) === 4);

  // 자동 회전 끄기
  await page.click('#btnRotate');
  st = await state(page);
  check('자동 회전 토글 OFF', st.autoRotate === false && (await page.getAttribute('#btnRotate', 'aria-pressed')) === 'false');

  // 드래그 회전
  const before = await state(page);
  await page.mouse.move(720, 450);
  await page.mouse.down();
  await page.mouse.move(1000, 450, { steps: 14 });
  await page.mouse.up();
  await sleep(900);
  const afterDrag = await state(page);
  const dLng = Math.abs(((afterDrag.lng - before.lng + 540) % 360) - 180);
  check('드래그로 지구 회전 (경도 이동 > 10°)', dLng > 10, `Δlng=${dLng.toFixed(1)}`);

  // 휠 확대
  const altBefore = (await state(page)).altitude;
  await page.mouse.move(720, 450);
  await page.mouse.wheel(0, -900);
  await sleep(900);
  const altAfter = (await state(page)).altitude;
  check('휠 확대: 고도 감소', altAfter < altBefore - 0.05, `${altBefore.toFixed(2)} -> ${altAfter.toFixed(2)}`);

  // 시점 초기화
  await page.click('#btnReset');
  st = await waitState(page, (s) => s.step === 0 && s.mode === 'globe' && Math.abs(s.lat - 24) < 1.5 && Math.abs(s.lng - 104) < 3);
  check('시점 초기화 -> 0단계 · 아시아', st.step === 0 && Math.abs(st.lat - 24) < 1.5 && Math.abs(st.lng - 104) < 3, JSON.stringify({ step: st.step, lat: st.lat.toFixed(1), lng: st.lng.toFixed(1) }));

  // 단계 버튼: 1차
  await page.click('[data-testid="step-1"]');
  st = await waitState(page, (s) => s.step === 1 && s.mode === 'globe' && Math.abs(s.altitude - 1.05) < 0.4);
  check('1차 버튼 -> 1차 확대 (지구본 모드)', st.step === 1 && st.mode === 'globe' && st.altitude > 0.6, `alt=${st.altitude.toFixed(2)}`);

  // 2차
  await page.click('[data-testid="step-2"]');
  st = await waitState(page, (s) => s.step === 2 && s.mode === 'close' && Math.abs(s.local.R - 0.30) < 0.02 && Math.abs(s.local.el - 52) < 2);
  check('2차 버튼 -> 근접 궤도 · R≈0.30', st.step === 2 && st.mode === 'close' && Math.abs(st.local.R - 0.30) < 0.03, JSON.stringify({ step: st.step, R: st.local.R.toFixed(3) }));

  // 3차
  await page.click('[data-testid="step-3"]');
  st = await waitState(page, (s) => s.step === 3 && s.mode === 'close' && Math.abs(s.local.R - 0.045) < 0.015 && Math.abs(s.local.el - 24) < 2);
  check('3차 버튼 -> 초근접 · R≈0.045', st.step === 3 && st.mode === 'close' && Math.abs(st.local.R - 0.045) < 0.02, JSON.stringify({ step: st.step, R: st.local.R.toFixed(3), el: st.local.el.toFixed(1) }));
  check('3차 near 클리핑 축소', await page.evaluate(() => window.__clay.globe.dom.camera.near < 0.012));

  // 근접 모드 드래그 회전 (az/el)
  const l0 = (await state(page)).local;
  await page.mouse.move(700, 450);
  await page.mouse.down();
  await page.mouse.move(800, 420, { steps: 8 });
  await page.mouse.up();
  await sleep(700);
  const l1 = (await state(page)).local;
  check('근접 모드 드래그: 방위각/고도 회전', Math.abs(l1.az - l0.az) > 5 && Math.abs(l1.el - l0.el) > 1, `az ${l0.az.toFixed(1)}->${l1.az.toFixed(1)} el ${l0.el.toFixed(1)}->${l1.el.toFixed(1)}`);

  // 근접 모드 휠 줌
  await page.mouse.wheel(0, -250);
  await sleep(600);
  const l2 = (await state(page)).local;
  check('근접 모드 휠 확대: R 감소', l2.R < l1.R - 0.002, `${l1.R.toFixed(3)} -> ${l2.R.toFixed(3)}`);

  // 서울 빨간 졸라맨으로 3차 근접 후 탭 선택
  await page.evaluate(() => window.__clay.goToStep(3, 37.56, 126.97));
  await waitState(page, (s) => s.mode === 'close' && Math.abs(s.local.lat - 37.56) < 0.01 && Math.abs(s.local.lng - 126.97) < 0.01 && Math.abs(s.local.R - 0.045) < 0.01 && Math.abs(s.local.el - 24) < 1, 9000);
  await sleep(600);
  await page.mouse.click(720, 450);
  await sleep(600);
  st = await state(page);
  check('탭으로 빨간 졸라맨(p1) 선택', st.selectedMan === 'p1' && (await page.isVisible('#infoCard')));
  const title = await page.textContent('#infoTitle');
  check('정보 카드: 빨간 졸라맨 · 서울', title.includes('빨간 졸라맨') && title.includes('서울'), title);
  check('근접 확대 버튼 노출', await page.isVisible('#btnApproach'));
  await sleep(400);
  const regionText = await page.textContent('#infoCountry');
  check('정보 카드: 역지오코딩 국가 표시(대한민국)', regionText.includes('대한민국'), regionText);

  // 지면 탭 -> 표면 이동(걷기)
  const walkTarget = await page.evaluate(() => {
    const g = window.__clay.globe;
    const m = g.getState().men.find((x) => x.id === 'p1');
    let best = null, bestD = 1e9;
    for (const [x, y] of [[720, 540], [700, 520], [740, 530], [680, 560], [760, 560], [720, 600], [650, 500], [790, 510], [720, 500]]) {
      const h = g.pick(x, y);
      if (h && h.type === 'ground' && g.sampler.isLand(h.lat, h.lng)) {
        const d = Math.hypot(h.lat - m.lat, h.lng - m.lng);
        if (d > 0.004 && d < bestD) { bestD = d; best = { x, y, lat: h.lat, lng: h.lng, d }; }
      }
    }
    return best;
  });
  check('걷기 목적지(육지) 탐색', !!walkTarget);
  let sawWalking = false;
  if (walkTarget) {
    const startLL = (await state(page)).men.find((m) => m.id === 'p1');
    await page.mouse.click(walkTarget.x, walkTarget.y);
    for (let i = 0; i < 60; i++) {
      const s2 = await state(page);
      const m = s2.men.find((x) => x.id === 'p1');
      if (m.walking) { sawWalking = true; break; }
      if (Math.hypot(m.lat - startLL.lat, m.lng - startLL.lng) > 0.002) { sawWalking = true; break; }
      await sleep(120);
    }
    await sleep(1200);
    const endM = (await state(page)).men.find((m) => m.id === 'p1');
    check('지면 탭 -> 졸라맨이 목적지로 표면 이동', sawWalking && Math.hypot(endM.lat - startLL.lat, endM.lng - startLL.lng) > 0.002, `Δ=(${(endM.lat - startLL.lat).toFixed(3)}, ${(endM.lng - startLL.lng).toFixed(3)})`);
  }

  // ---- 큐레이션 스크린샷 (데스크톱) ----
  await page.evaluate(() => { window.__clay.clearSelection(); window.__clay.globe.setAutoRotate(false); });
  await page.evaluate(() => window.__clay.resetView(false));
  await sleep(1500);
  await page.screenshot({ path: path.join(SHOTS, 'earth-dominion-step0.png') });
  console.log('  shot step0');

  await page.evaluate(() => window.__clay.goToStep(1, 24, 104));
  await waitState(page, (s) => s.step === 1 && s.mode === 'globe' && Math.abs(s.lat - 24) < 1 && Math.abs(s.lng - 104) < 2 && s.altitude > 0.8, 9000);
  await sleep(700);
  await page.screenshot({ path: path.join(SHOTS, 'earth-dominion-step1.png') });
  console.log('  shot step1');

  await page.evaluate(() => window.__clay.goToStep(2, 36.2, 127.8));
  await waitState(page, (s) => s.step === 2 && s.mode === 'close' && Math.abs(s.local.lat - 36.2) < 0.01 && Math.abs(s.local.lng - 127.8) < 0.01 && Math.abs(s.local.R - 0.30) < 0.02 && Math.abs(s.local.el - 52) < 1, 9000);
  await sleep(700);
  await page.screenshot({ path: path.join(SHOTS, 'earth-dominion-step2.png') });
  console.log('  shot step2');

  const p1 = (await state(page)).men.find((m) => m.id === 'p1');
  await page.evaluate(([la, lo]) => window.__clay.goToStep(3, la, lo), [p1.lat, p1.lng]);
  await waitState(page, (s) => s.mode === 'close' && s.step === 3 && Math.abs(s.local.lat - p1.lat) < 0.01 && Math.abs(s.local.lng - p1.lng) < 0.01 && Math.abs(s.local.R - 0.045) < 0.01 && Math.abs(s.local.el - 24) < 1, 9000);
  await sleep(900);
  await page.mouse.click(720, 450);
  await sleep(700);
  if (!(await page.isVisible('#infoCard')) || !(await page.textContent('#infoTitle')).includes('졸라맨')) {
    await page.evaluate(() => window.__clay.selectMan('p1'));
    await sleep(700);
  }
  check('큐레이션 3차: 빨간 졸라맨 선택 카드', (await page.textContent('#infoTitle')).includes('빨간 졸라맨'));
  await page.screenshot({ path: path.join(SHOTS, 'earth-dominion-step3.png') });
  console.log('  shot step3');

  // 0단계로 돌아가 전체 지구본 확인
  await page.evaluate(() => { window.__clay.clearSelection(); window.__clay.resetView(false); });
  await sleep(1500);
  const endState = await state(page);
  check('3차 -> 0단계 복귀 정상', endState.step === 0 && endState.mode === 'globe');
  check('데스크톱 콘솔/페이지 오류 0건', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// =====================================================================
// 2) 모바일 390×844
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
  await page.waitForFunction(() => window.__clayReady === true, null, { timeout: 180000 });
  console.log('  ready', Date.now() - t0, 'ms');
  await sleep(1200);

  let st = await state(page);
  check('모바일 자동 저품질(LITE) · 384 세그먼트', st.quality === 'low' && st.segments[0] === 384, JSON.stringify({ q: st.quality, seg: st.segments }));
  check('모바일 가로 오버플로 없음', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1 && document.body.scrollWidth <= window.innerWidth + 1));
  for (const sel of ['[data-testid="step-0"]', '[data-testid="step-1"]', '[data-testid="step-2"]', '[data-testid="step-3"]', '#btnReset', '#btnRotate']) {
    const box = await page.locator(sel).boundingBox();
    check(`모바일 버튼 화면 안에 표시 ${sel}`, !!box && box.x >= -1 && box.x + box.width <= 391 && box.y >= 0 && box.y + box.height <= 845 && box.height >= 34, JSON.stringify(box));
  }

  // 자동 회전 끄고 한 손가락 드래그(터치 대신 포인터 이벤트)로 회전
  await page.tap('#btnRotate');
  await sleep(200);
  const b0 = await state(page);
  await page.mouse.move(195, 420);
  await page.mouse.down();
  await page.mouse.move(315, 420, { steps: 12 });
  await page.mouse.up();
  await sleep(900);
  const b1 = await state(page);
  const dLng = Math.abs(((b1.lng - b0.lng + 540) % 360) - 180);
  check('모바일 드래그 회전', dLng > 8, `Δlng=${dLng.toFixed(1)}`);

  // 단계 버튼 탭: 2차 -> 3차
  await page.evaluate(() => window.__clay.goToStep(2, 36.2, 127.8));
  await sleep(1500);
  await page.tap('[data-testid="step-3"]');
  await sleep(2000);
  st = await state(page);
  check('모바일 3차 버튼 탭 -> 초근접', st.step === 3 && st.mode === 'close' && Math.abs(st.local.R - 0.045) < 0.02, JSON.stringify({ R: st.local.R.toFixed(3), step: st.step }));

  // 서울로 이동 후 중앙 탭 -> 빨간 졸라맨 선택
  await page.evaluate(() => window.__clay.goToStep(3, 37.56, 126.97));
  await sleep(1500);
  await page.tap('#globe', { position: { x: 195, y: 422 } });
  await sleep(700);
  st = await state(page);
  check('모바일 중앙 탭 -> 빨간 졸라맨(p1) 선택', st.selectedMan === 'p1' && (await page.isVisible('#infoCard')));
  const cardBox = await page.locator('#infoCard').boundingBox();
  check('모바일 정보 카드 화면 안 표시', !!cardBox && cardBox.x >= 0 && cardBox.x + cardBox.width <= 391 && cardBox.y >= 0 && cardBox.y + cardBox.height <= 845, JSON.stringify(cardBox));
  await page.screenshot({ path: path.join(SHOTS, 'earth-dominion-mobile.png') });
  console.log('  shot mobile');

  // 0단계 전체 화면 (모바일)
  await page.evaluate(() => { window.__clay.clearSelection(); window.__clay.resetView(false); });
  await sleep(1200);
  await page.screenshot({ path: path.join(SHOTS, 'earth-dominion-mobile-step0.png') });

  check('모바일 콘솔/페이지 오류 0건', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

await browser.close();
srv.kill('SIGKILL');
// 정리: 격리 스키마 삭제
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
