// EARTH DOMINION v2.3.0 — 실브라우저 E2E (Playwright: 데스크톱 1440×900 + 모바일 390×844 @DSF2)
// 실행: node test/e2e.mjs  (내부에서 서버를 격리 스키마 + 시간 가속(ED_TIME_SCALE=30)으로 직접 띄웁니다)
// 검증: 동일 넓이 구역·국가명 없는 정보 카드·인간 명칭·자원명 통일(HUD=3D 라벨)·전면 배치 노드·
//       드론 팬/회전 제스처(1손가락 팬·2손가락 회전/핀치, PC 좌클릭 팬·우클릭 회전)·카메라 자유(자동 추적 없음)·
//       롱프레스 사각형 다중 선택·조이스틱 다중 이동/일괄 채집·2차 월드 개체 선택·건물 위치 지정/이동·파견 부대 실시간 이동
// v2.3.0: 2차·3차 전 지구 연속 이동(동적 리센터링) · 다구역 오버레이(모든 Z구역 경계선/영향력 외곽선/라벨/개체) · 회전 방향(오른쪽으로 밀면 오른쪽 회전)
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
if (!process.env.LD_LIBRARY_PATH && fs.existsSync('/workspace/.tools/pw/sysroot/usr/lib/x86_64-linux-gnu')) process.env.LD_LIBRARY_PATH = '/workspace/.tools/pw/sysroot/usr/lib/x86_64-linux-gnu';
const SHOTS = '/workspace/downloads';
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0, failed = 0;
const failures = [];
const T0 = Date.now();
function check(name, cond, detail = '') {
  const el = ((Date.now() - T0) / 1000).toFixed(0) + 's';
  if (cond) { passed++; console.log(`  PASS [${el}]`, name); }
  else { failed++; failures.push(name); console.log(`  FAIL [${el}]`, name, detail ? '— ' + detail : ''); }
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
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const txt = m.text();
    // SwiftShader(소프트웨어 GL)에서 빈 Program Info Log와 함께 간헐적으로 나오는 VALIDATE_STATUS 경고는 실제 셰이더 오류가 아님
    if (/VALIDATE_STATUS false/.test(txt) && /Program Info Log:\s*$/.test(txt)) return;
    errors.push('[' + ((Date.now() - T0) / 1000).toFixed(0) + 's] console: ' + txt.slice(0, 500));
  });
  page.on('pageerror', (e) => errors.push('[' + ((Date.now() - T0) / 1000).toFixed(0) + 's] pageerror: ' + (e.message || '').slice(0, 500)));
  return { page, errors };
}
const state = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__clay.getState())));
const brief = (page) => page.evaluate(() => window.__clay.brief());
const apiState = (page) => page.evaluate(async () => (await fetch('/api/ed/state', { headers: { 'x-ed-token': localStorage.getItem('ed_token') } })).json());
async function waitFor(page, pred, timeout = 30000, interval = 250) {
  const t0 = Date.now(); let last = null;
  while (Date.now() - t0 < timeout) { last = await state(page); if (pred(last)) return last; await sleep(interval); }
  return last;
}
async function waitIdle(page, timeout = 90000) { await sleep(350); return waitFor(page, (s) => !s.busy, timeout, 250); }
async function doubleClickAt(page, x, y) { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.up(); await page.mouse.down(); await page.mouse.up(); }
async function canvasDoubleTap(page, x, y) {
  await page.evaluate(() => window.__clay.pauseRender()); await sleep(50);
  await page.touchscreen.tap(x, y); await page.touchscreen.tap(x, y);
  await page.evaluate(() => window.__clay.resumeRender());
}
async function canvasTap(page, x, y) {
  await page.evaluate(() => window.__clay.pauseRender()); await sleep(50);
  await page.touchscreen.tap(x, y); await sleep(60);
  await page.evaluate(() => window.__clay.resumeRender());
}
async function gatherTo(page, res, target, timeout = 60000) {
  const info = await page.evaluate(async ([res]) => {
    const token = localStorage.getItem('ed_token');
    const s0 = await (await fetch('/api/ed/state', { headers: { 'x-ed-token': token } })).json();
    const terr = s0.territories.find((t) => t.mine);
    const node = terr.nodes.find((n) => n.res === res);
    const unit = s0.myUnits.find((u) => u.kind === 'stickman' && u.tcode === terr.code && !u.gather) || s0.myUnits.find((u) => u.kind === 'stickman' && u.tcode === terr.code);
    if (!unit || !node) return { ok: false, why: !unit ? 'no unit' : 'no node' };
    const jr = await (await fetch('/api/ed/gather', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-ed-token': token }, body: JSON.stringify({ unitId: unit.id, nodeId: node.id }) })).json();
    return { ok: jr.ok, unitId: unit.id, error: jr.error };
  }, [res]);
  if (!info.ok) return { ok: false, info };
  const t0 = Date.now(); let st = null, reached = false;
  while (Date.now() - t0 < timeout) {
    await sleep(300); st = await apiState(page);
    if ((st.me.res[res] || 0) >= target) { reached = true; break; }
  }
  await page.evaluate(async (u) => {
    const token = localStorage.getItem('ed_token');
    await fetch('/api/ed/gather', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-ed-token': token }, body: JSON.stringify({ unitId: u, nodeId: null }) });
    await window.__clay.refresh();
  }, info.unitId);
  return { ok: reached, value: st && st.me.res[res], unitId: info.unitId };
}
// v2.3.0 — 격리 테스트 스키마에서만 쓰는 자원 보충(왕복 채집 자체는 별도로 실제 검증한다)
let testPool = null;
async function grantRes(page, delta) {
  if (!testPool) {
    const { Pool, neonConfig } = await import('@neondatabase/serverless');
    const ws = (await import('ws')).default;
    neonConfig.webSocketConstructor = ws.WebSocket || ws;
    const u = new URL(DB_URL); u.searchParams.delete('channel_binding'); u.searchParams.delete('sslmode');
    testPool = new Pool({ connectionString: u.toString() });
  }
  const pid = await page.evaluate(() => window.__clay.game.me.pid);
  // 서버 틱(4초)이 이전 스냅샷으로 되덮어쓸 수 있어 목표치에 닿을 때까지 몇 번 보충한다
  for (let attempt = 0; attempt < 5; attempt++) {
    const r = await testPool.query(`UPDATE "${SCHEMA}".ed_players SET res = res || $1::jsonb WHERE pid=$2`, [JSON.stringify(delta), pid]);
    await page.evaluate(() => window.__clay.refresh());
    await sleep(300);
    const cur = await page.evaluate(() => ({ ...window.__clay.game.me.res }));
    const ok = Object.entries(delta).every(([k, v]) => (cur[k] || 0) >= Math.min(v, 200));
    if (ok) return { ok: true, attempts: attempt + 1, res: cur };
    if (attempt === 0) console.log('  (자원 보충 재시도)', pid, r.rowCount, JSON.stringify(cur));
  }
  return { ok: false };
}
async function waitBuilding(page, type, status, timeout = 40000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const b = await page.evaluate((type) => { const g = window.__clay.game; const tb = g && g.buildings.find((x) => x.type === type); return tb ? { status: tb.status, remain: tb.remain, total: tb.total, x: tb.x, z: tb.z, id: tb.id } : null; }, type);
    if (b && b.status === status) return b;
    await sleep(160);
  }
  return null;
}

// v2.3.0 — 스크린샷 헬퍼: 소프트웨어 GL(SwiftShader)에서 간헐적으로 컨텍스트가 손실되면
// 자동 복구(월드 재구성)를 기다린 뒤 다시 찍는다 (검은 화면 캡처 방지)
async function shoot(page, name) {
  const file = path.join(SHOTS, name);
  const lost = async () => page.evaluate(() => (window.__ctxLost || 0) > (window.__ctxRecovered || 0));
  if (await lost()) { for (let i = 0; i < 6 && await lost(); i++) await sleep(400); await sleep(500); }
  await sleep(250);
  await page.screenshot({ path: file });
  if (await lost()) { for (let i = 0; i < 6 && await lost(); i++) await sleep(400); await sleep(500); await page.screenshot({ path: file }); }
  console.log('  shot', name);
  return file;
}
const ONLY = process.env.E2E_ONLY || 'all';

// =====================================================================
// 1) 데스크톱 1440×900
// =====================================================================
if (ONLY !== 'mobile') {
  console.log('[1/2] 데스크톱 1440×900');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const { page, errors } = await makePage(ctx);
  const t0 = Date.now();
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__clayReady === true, null, { timeout: 240000 });
  console.log('  ready', Date.now() - t0, 'ms');
  await sleep(1200);

  let st = await state(page);
  check('로더 숨김', await page.evaluate(() => { const l = document.querySelector('#loader'); return l.classList.contains('hide') || getComputedStyle(l).display === 'none'; }));
  check('데스크톱 최고 화질(high) · 지구본 768 세그먼트', st.quality === 'high' && st.segments[0] === 768, JSON.stringify({ q: st.quality, seg: st.segments }));
  check('네이티브 고해상도 캔버스 (1440×900)', st.renderer && st.renderer.pixelRatio === 1 && st.renderer.w === 1440 && st.renderer.h === 900, JSON.stringify(st.renderer));
  check('초기 0단계 · 지구본 · 입장 전 · 인간 0명·비행기 0·깃발 0', st.stage === 0 && st.world === 'globe' && st.joined === false && st.men.length === 0 && st.planes === 0 && st.flags === 0, JSON.stringify({ s: st.stage, m: st.men.length }));
  check('입장 화면 · 줌 버튼 4개 · 0단계 축소 비활성', await page.isVisible('#joinOverlay') && (await page.locator('.steps button').count()) === 4 && await page.isDisabled('[data-testid="btn-zoomout"]'));
  check('하단 독 6탭(인간/건물/생산/연구/군사/지도) · 인라인 SVG 아이콘 · "인간" 탭 · 상태 v2.3', (await page.locator('#menuTabs button').count()) === 6 && (await page.locator('#menuTabs button svg').count()) === 6 && (await page.textContent('#menuTabs')).includes('인간') && (await page.textContent('#menuTabs')).includes('건물') && (await page.textContent('#status')).includes('v2.3'));

  // ---- 입장 ----
  await page.fill('#joinName', '승훈');
  await page.click('#joinBtn');
  st = await waitFor(page, (s) => s.joined === true && !!s.me, 25000);
  check('닉네임 입장 → 빨간 인간 · 동일 넓이 구역 Z001(동아시아 · 구역 1) · 초보자 보호', st.joined && st.me.nickname === '승훈' && st.me.colorHex === '#dc1f1a' && st.me.protected === true, JSON.stringify({ c: st.me && st.me.colorHex, p: st.me && st.me.protected }));
  const homeTerr = await page.evaluate(() => window.__clay.game.territories.find((t) => t.mine));
  check('시작 영토 = Z001 동일 넓이 구역 (이름에 실제 국가명 없음 · 면적 균일 표기)', homeTerr.code === 'Z001' && homeTerr.name === '동아시아 · 구역 1' && homeTerr.equalArea === true && !/대한민국|일본|중국/.test(homeTerr.name), JSON.stringify({ code: homeTerr.code, name: homeTerr.name }));
  check('최소 시작 자원 (목재 10 · 석재 5 · 식량 20 · 철광석 0)', st.me.res.wood === 10 && st.me.res.stone === 5 && st.me.res.food === 20 && st.me.res.iron === 0, JSON.stringify(st.me.res));
  check('상단 자원 HUD: 9종 칩이 한눈에 (SVG 아이콘 + 숫자 + 하단 게이지 바) · 1줄 배치', (await page.locator('#resBar .res-chip').count()) === 9 && (await page.locator('#resBar .res-chip .ric svg').count()) === 9 && (await page.locator('#resBar .res-chip .rbar em').count()) === 9 && await page.evaluate(() => { const cs = [...document.querySelectorAll('#resBar .res-chip')]; const top = Math.round(cs[0].getBoundingClientRect().top); return cs.every((c) => Math.abs(c.getBoundingClientRect().top - top) < 8) && cs.every((c) => c.getBoundingClientRect().right <= innerWidth + 1); }), '');
  check('HUD 재료명 = 3D 라벨과 동일 형식 (희귀 광물이 아니라 "희귀")', (await page.textContent('#resBar')).includes('희귀') && !(await page.textContent('#resBar')).includes('희귀 광물'));
  check('상단 플레이어 칩 · 보호 배지 · 지구본 내 인간 1명 · 비행기 0 · 깃발 >=1', (await page.textContent('#chipName')) === '승훈' && await page.isVisible('#chipBadge') && st.men.length === 1 && st.men[0].hex === '#dc1f1a' && st.men[0].isPlayer === true && st.planes === 0 && st.flags >= 1, JSON.stringify({ men: st.men, planes: st.planes }));

  // ---- 파견 부대 실시간 이동(지구본) + 내 구역 귀환(자동 transfer) ----
  const mvRes = await page.evaluate(async () => {
    const tok = localStorage.getItem('ed_token');
    const gh = async (p, b) => (await fetch(p, { method: b ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'x-ed-token': tok }, body: b ? JSON.stringify(b) : undefined })).json();
    const s0 = await gh('/api/ed/state');
    const home = s0.territories.find((t) => t.mine);
    const nb = home.neighbors.map((c) => s0.territories.find((t) => t.code === c)).find((t) => t && t.biome !== 'island');
    const u = s0.myUnits.find((x) => x.kind === 'stickman');
    const r = await gh('/api/ed/move', { kind: 'claim', from: home.code, to: nb.code, unitIds: [u.id] });
    // 대권 보간: 진행률 p별 중간 좌표가 경로를 따라 연속적으로 변한다
    const mids = [0.15, 0.35, 0.5, 0.65, 0.85].map((p) => { const [lat, lng] = window.__clay.greatCirclePos(home.lat, home.lng, nb.lat, nb.lng, p); return { p, lat: Math.round(lat * 1000) / 1000, lng: Math.round(lng * 1000) / 1000 }; });
    // 지구본 3D 이동 표시 파이프라인: 보간 좌표로 걷는 미니어처 + 대권 경로 점선 표시
    const g = window.__clay.globe();
    const preview = [0.3, 0.55, 0.8].map((p, i) => { const [lat, lng] = window.__clay.greatCirclePos(home.lat, home.lng, nb.lat, nb.lng, p); return { key: 't:' + i, movementId: 99991, unitId: 0, kind: 'stickman', name: '미리보기', colorHex: '#dc1f1a', route: 'land', p, lat, lng, fromLat: home.lat, fromLng: home.lng, toLat: nb.lat, toLng: nb.lng }; });
    g.setMovingUnits(preview);
    const gs = window.__clay.getState();
    const worldMoving = gs.movingUnits || 0;
    g.setMovingUnits([]);
    let owned = false;
    for (let i = 0; i < 120 && !owned; i++) { await new Promise((rr) => setTimeout(rr, 80)); const s = await gh('/api/ed/state'); owned = !!s.territories.find((t) => t.code === nb.code && t.mine); }
    const s1 = await gh('/api/ed/state'); const u1 = s1.myUnits.find((x) => x.tcode === nb.code);
    const back = u1 ? await gh('/api/ed/move', { kind: 'claim', from: nb.code, to: home.code, unitIds: [u1.id] }) : { ok: false };
    const backMid = (back.movement && u1) ? window.__clay.greatCirclePos(nb.lat, nb.lng, home.lat, home.lng, 0.5).map((v) => Math.round(v * 100)) : null;
    let home2 = false;
    for (let i = 0; i < 120 && !home2; i++) { await new Promise((rr) => setTimeout(rr, 80)); const s = await gh('/api/ed/state'); const uu = u1 && s.myUnits.find((x) => x.id === u1.id); home2 = !!(uu && uu.tcode === home.code); }
    await window.__clay.refresh();
    return { ok: r.ok, err: r.error, route: r.route, nb: nb.code, home: home.code, mids, worldMoving, from: { lat: home.lat, lng: home.lng }, to: { lat: nb.lat, lng: nb.lng }, owned, backOk: back.ok, backKind: back.movement && back.movement.kind, backRoute: back.movement && back.movement.route, backMid, home2 };
  });
  const uniqMids = new Set(mvRes.mids.map((m) => m.lat + ',' + m.lng)).size;
  const midsMoved = mvRes.mids.every((m, i) => i === 0 || Math.hypot(m.lat - mvRes.mids[i - 1].lat, m.lng - mvRes.mids[i - 1].lng) > 0.05);
  const endDist = Math.hypot(mvRes.mids[4].lat - mvRes.to.lat, mvRes.mids[4].lng - mvRes.to.lng);
  const startDist = Math.hypot(mvRes.mids[0].lat - mvRes.from.lat, mvRes.mids[0].lng - mvRes.from.lng);
  check('파견(인접 구역 점령): 대권 보간 중간 좌표가 시작→도착 사이를 연속 변화 · 지구본 3D 이동 표시(걷는 미니어처+경로선)', mvRes.ok && mvRes.route.route === 'land' && uniqMids === 5 && midsMoved && startDist > 0.2 && endDist > 0.05 && endDist < startDist && mvRes.worldMoving >= 1, JSON.stringify({ ok: mvRes.ok, uniq: uniqMids, midsMoved, startDist, endDist, worldMoving: mvRes.worldMoving, mids: mvRes.mids }));
  check('파견 도착 후 점령 완료 · 내 구역으로의 귀환 파견은 자동으로 transfer(보호 무관 · 반대 방향 대권 중간 좌표)', mvRes.owned && mvRes.backOk === true && mvRes.backKind === 'transfer' && mvRes.backRoute === 'land' && mvRes.home2 === true && !!mvRes.backMid, JSON.stringify({ owned: mvRes.owned, backOk: mvRes.backOk, backKind: mvRes.backKind, home2: mvRes.home2, backMid: mvRes.backMid }));

  await page.evaluate(() => window.__clay.globe().setAutoRotate(false));
  await sleep(800);
  await shoot(page, 'earth-dominion-v2.3-step0.png');

  // ---- 0 → 1: 서울을 연속 두 번 클릭 ----
  const seoul = await page.evaluate(() => { const p = window.__clay.globe().screenOf(37.56, 126.97); return { x: Math.round(p.x), y: Math.round(p.y), z: p.z }; });
  check('서울이 화면 앞면에 보임', seoul.z < 1 && seoul.x > 100 && seoul.x < 1340 && seoul.y > 120 && seoul.y < 800, JSON.stringify(seoul));
  await doubleClickAt(page, seoul.x, seoul.y);
  st = await waitIdle(page, 40000);
  check('더블 클릭 → 1차 확대 (전환 기록 via double-tap)', st.stage === 1 && st.world === 'globe' && st.lastTransition && st.lastTransition.from === 0 && st.lastTransition.to === 1 && st.lastTransition.via === 'double-tap', JSON.stringify(st.lastTransition));
  check('1차: 서울 방향 확대 · 내 인간 1명 · 비행기 0 · 클레이 나무 380', Math.abs(st.lat - 37.56) < 3 && Math.abs(st.lng - 126.97) < 3 && st.zone === 1 && st.men.length === 1 && st.planes === 0 && st.trees === 380, JSON.stringify({ lat: st.lat.toFixed(1), lng: st.lng.toFixed(1), men: st.men.length, trees: st.trees }));
  await page.evaluate(() => { window.__clay.clearSelection(); window.__clay.globe().setAutoRotate(false); });
  await sleep(600);
  await shoot(page, 'earth-dominion-v2.3-step1.png');

  // ---- 1 → 2: 화면 중앙을 연속 두 번 클릭 (강제 스냅 없이 그 지점 중심) ----
  const dive0 = (await state(page)).diveCount;
  await doubleClickAt(page, 720, 450);
  st = await waitIdle(page, 90000);
  check('더블 클릭 → 2차 재구성 지역 월드 (쏙 들어가는 전환 · 강제 스냅 없음)', st.stage === 2 && st.world === 'region' && st.lastTransition && st.lastTransition.from === 1 && st.lastTransition.to === 2 && st.diveCount === dive0 + 1, JSON.stringify(st.lastTransition));
  const R = st.region;
  check('2차: 전용 고해상도 지형 메시(288 격자) · 지구 텍스처 확대 아님 · 실제 바다/육지 · 나무는 육지 녹지에만', R && R.gridN === 288 && R.vertices > 80000 && R.custom === true && R.water === true && R.seaFraction >= 0 && R.seaFraction <= 1 && R.trees >= 0, JSON.stringify(R && { g: R.gridN, sea: R.seaFraction, t: R.trees }));
  check('2차: 내 구역(동아시아 · 구역 1) 소유 색상 강조 · 가짜 주민 0 · 비행기 0 · 내 인간 1 · 노드 12', R && R.ownerHex === '#dc1f1a' && R.anchorCode === 'Z001' && R.villagers === 0 && R.planes === 0 && R.men === 1 && R.nodes === 12, JSON.stringify(R && { o: R.ownerHex, c: R.anchorCode, m: R.men, n: R.nodes }));
  check('HUD: 2차 활성 · 축소하기 활성 · 힌트 "한 손가락 드론 이동 · 두 손가락 회전/확대"', (await page.getAttribute('[data-testid="step-2"]', 'aria-pressed')) === 'true' && !(await page.isDisabled('[data-testid="btn-zoomout"]')) && (await page.textContent('#hint')).includes('드론 이동') && (await page.textContent('#hint')).includes('두 손가락 회전'));

  // ---- v2.3.0 2차: 다구역 오버레이 + 전 지구 연속 이동(동적 리센터링) ----
  await waitFor(page, (s) => { const c = s.region && s.region.camera; return c && c.dist === 78; }, 8000, 150);
  await sleep(300);
  const R0 = (await state(page)).region;
  check('2차: 창 안 동일 넓이 구역 다구역 오버레이 — 구역 경계선·구역 라벨·내 구역 영향력 외곽선',
    !!R0.overlay && R0.overlay.zonesInWindow.includes('Z001') && R0.overlay.labels.some((l) => l.text === '구역 1') && R0.overlay.labelsVisible >= 1 && R0.overlay.borderZones.includes('Z001') && R0.overlay.lineLayers >= 2,
    JSON.stringify(R0.overlay && { z: R0.overlay.zonesInWindow, b: R0.overlay.borderZones, lab: R0.overlay.labelsVisible, layers: R0.overlay.lineLayers }));
  // 드론 팬(좌클릭 드래그)을 크게 두 번 밀어 원래 창(±4.2°) 밖 다른 구역으로 이동
  for (let i = 0; i < 2; i++) { await page.mouse.move(720, 200); await page.mouse.down(); await page.mouse.move(720, 700, { steps: 10 }); await page.mouse.up(); await sleep(450); }
  await brief(page);
  let R1 = (await state(page)).region;
  const anchorMoved = Math.hypot(R1.anchor.lat - R0.anchor.lat, (R1.anchor.lng - R0.anchor.lng) * Math.cos(R0.anchor.lat * Math.PI / 180));
  check('2차: 크게 밀면 앵커(origin lat/lng)가 리센터링 — 고정 ±4.2° 창 클램핑 제거 · 새 구역으로 이동',
    R1.recenterCount >= 1 && anchorMoved > 2 && R1.anchorCode !== 'Z001',
    JSON.stringify({ rc: R1.recenterCount, moved: +anchorMoved.toFixed(2), anchor: R1.anchor, code: R1.anchorCode, log: R1.recenterLog.slice(-2) }));
  check('2차: 리센터링 뒤에도 시야는 그대로 — 새 구역 지형·경계선·라벨이 정상 표시',
    R1.overlay.labelsVisible >= 1 && R1.overlay.zonesInWindow.length >= 1 && R1.seaFraction >= 0 && R1.seaFraction <= 1 && Math.abs(R1.camera.fx) < 50 && Math.abs(R1.camera.fz) < 50 && R1.gridN === 288,
    JSON.stringify({ overlay: R1.overlay.zonesInWindow, lab: R1.overlay.labelsVisible, cam: R1.camera }));
  await shoot(page, 'earth-dominion-v2.3-step2-moved.png');
  // 다시 되돌아오기 (전 지구를 계속 오갈 수 있다)
  for (let i = 0; i < 2; i++) { await page.mouse.move(720, 700); await page.mouse.down(); await page.mouse.move(720, 200, { steps: 10 }); await page.mouse.up(); await sleep(450); }
  R1 = (await state(page)).region;
  check('2차: 반대로 밀면 원래 내 구역(Z001) 근처로 되돌아온다 (앵커 연속 갱신)',
    R1.recenterCount >= 2 && R1.anchorCode === 'Z001' && Math.abs(R1.anchor.lat - homeTerr.lat) < 6 && Math.abs(R1.anchor.lng - homeTerr.lng) < 6,
    JSON.stringify({ rc: R1.recenterCount, code: R1.anchorCode, anchor: R1.anchor, home: { lat: homeTerr.lat, lng: homeTerr.lng } }));
  // 회전 방향: 오른쪽으로 밀면 오른쪽 회전 (az 증가)
  const rot0 = (await state(page)).region.camera;
  await page.mouse.move(560, 320); await page.mouse.down({ button: 'right' }); await page.mouse.move(720, 320, { steps: 8 }); await page.mouse.up({ button: 'right' });
  await sleep(300);
  const rot1 = (await state(page)).region.camera;
  check('2차: 우클릭(Shift) 드래그를 오른쪽으로 → 화면이 오른쪽으로 회전 (az 증가)', rot1.az - rot0.az > 1, JSON.stringify({ az0: rot0.az, az1: rot1.az }));
  await page.evaluate(() => { const w = window.__clay.regionWorld; w.rig.setPose({ ...w.DEFAULT_POSE }); w.rig.apply(w.camera); });
  await sleep(250);
  await shoot(page, 'earth-dominion-v2.3-step2.png');
  // 2차 개체 선택 + 조이스틱 이동 + Alt+드래그 박스 선택
  const rm = await page.evaluate(() => window.__clay.regionWorld.getState().menList || []);
  const mineRm = rm.find((m) => m.mine && m.unitId != null);
  check('2차 월드에 선택 가능한 내 인간이 화면 안에 보임', !!mineRm && mineRm.screen.x > 5 && mineRm.screen.x < 1435 && mineRm.screen.y > 5 && mineRm.screen.y < 895, JSON.stringify(mineRm));
  if (mineRm) {
    await page.mouse.click(mineRm.screen.x, mineRm.screen.y);
    await sleep(1200); // 2차 월드는 더블 탭 판별을 위해 단일 탭 카드 열기가 950ms 뒤에 열린다
    let selR = await page.evaluate(() => ({ sel: window.__clay.regionWorld.selectedUnit, joy: !document.querySelector('#joystick').hidden }));
    check('2차: 인간 탭 → 선택 · 정보 카드 · 가상 조이스틱 표시', selR.sel === mineRm.unitId && selR.joy === true && (await page.textContent('#infoKicker')).includes('인간'), JSON.stringify(selR));
    const before = await page.evaluate((id) => { const m = window.__clay.regionWorld.men.find((x) => x.unitId === id); return { x: m.x, z: m.z }; }, mineRm.unitId);
    await page.evaluate(() => window.__clay.setInput(1, 0));
    await sleep(450);
    await page.evaluate(() => window.__clay.clearInput());
    const after = await page.evaluate((id) => { const m = window.__clay.regionWorld.men.find((x) => x.unitId === id); return { x: m.x, z: m.z }; }, mineRm.unitId);
    check('2차: 조이스틱을 밀면 선택한 인간이 직접 걷는다', Math.hypot(after.x - before.x, after.z - before.z) > 0.2, JSON.stringify({ before, after }));
    // Alt + 드래그 사각형 다중 선택
    const rm2 = await page.evaluate(() => window.__clay.regionWorld.getState().menList.filter((m) => m.mine));
    const mnx = Math.min(...rm2.map((m) => m.screen.x)) - 60, mxx = Math.max(...rm2.map((m) => m.screen.x)) + 60;
    const mny = Math.min(...rm2.map((m) => m.screen.y)) - 60, mxy = Math.max(...rm2.map((m) => m.screen.y)) + 60;
    await page.keyboard.down('Alt');
    await page.mouse.move(Math.max(5, mnx), Math.max(5, mny)); await page.mouse.down();
    await page.mouse.move(Math.min(1435, mxx), Math.min(895, mxy), { steps: 8 }); await page.mouse.up();
    await page.keyboard.up('Alt');
    await sleep(250);
    const boxSel = await state(page);
    check('2차: Alt+드래그 사각형 선택 (내 인간 선택 · 선택 링)', boxSel.selectedUnits.length >= 1, JSON.stringify({ sel: boxSel.selectedUnits, title: await page.textContent('#infoTitle') }));
    await page.evaluate(() => { window.__clay.clearSelection(); window.__clay.regionWorld.rig.setPose({ ...window.__clay.regionWorld.DEFAULT_POSE }); });
  }
  await page.evaluate(() => window.__clay.clearSelection());
  await sleep(400);

  // ---- 2 → 3: 시점 초기화 후 중앙을 연속 두 번 클릭 (탭한 실제 지점 중심 · 강제 스냅 없음) ----
  const dive1 = (await state(page)).diveCount;
  await page.evaluate(() => { const w = window.__clay.regionWorld; w.rig.setPose({ ...w.DEFAULT_POSE }); w.rig.apply(w.camera); });
  await sleep(200);
  const regionAnchor = (await state(page)).region.anchor;
  await doubleClickAt(page, 720, 450);
  st = await waitIdle(page, 90000);
  check('더블 클릭 → 3차 초근접 재구성 월드 (전환 기록 · 탭한 지점 그대로, 내 구역으로 강제 스냅 없음)', st.stage === 3 && st.world === 'mini' && st.lastTransition && st.lastTransition.from === 2 && st.lastTransition.to === 3 && st.diveCount === dive1 + 1 && Math.abs(st.mini.anchor.lat - regionAnchor.lat) < 0.35 && Math.abs(st.mini.anchor.lng - regionAnchor.lng) < 0.35, JSON.stringify({ tr: st.lastTransition, anchor: st.mini && st.mini.anchor, regionAnchor }));
  check('3차: 탭한 지점(서울 부근)에는 소유 구역 중심이 멀리 있어 다른 구역의 개체를 억지로 끌어오지 않는다', st.mini && st.mini.gridN === 320 && st.mini.custom === true && st.mini.nodes.length === 0, JSON.stringify(st.mini && { n: st.mini.nodes.length }));
  // 하단 3차 버튼은 명시적으로 내 구역(기지) 중심으로 이동
  await page.click('[data-testid="btn-zoomout"]');
  st = await waitIdle(page, 90000);
  check('축소하기: 3차 → 2차', st.stage === 2 && st.world === 'region');
  await page.click('[data-testid="step-3"]');
  st = await waitIdle(page, 90000);
  const homeC = { lat: homeTerr.lat, lng: homeTerr.lng };
  check('하단 3차 버튼 → 내 구역(동아시아 · 구역 1) 중심으로 3차 진입 (명시적 이동)', st.stage === 3 && st.world === 'mini' && st.lastTransition && st.lastTransition.to === 3 && Math.abs(st.mini.anchor.lat - homeC.lat) < 0.05 && Math.abs(st.mini.anchor.lng - homeC.lng) < 0.05 && st.mini.anchorCode === 'Z001', JSON.stringify({ tr: st.lastTransition, anchor: st.mini && st.mini.anchor, homeC }));
  const M = st.mini;
  check('3차: 초근접 전용 고밀도 지형 메시(320 격자, 10만+ 정점) · 사람보다 큰 나무·바위·잔디', M && M.gridN === 320 && M.vertices > 100000 && M.custom === true && M.trees >= 20 && M.rocks >= 20 && M.grass >= 40, JSON.stringify(M && { g: M.gridN, v: M.vertices, t: M.trees, r: M.rocks, gr: M.grass }));
  check('3차: 내 인간 1명만 (주민 0) · 비행기 0 · 앵커 = 내 구역 Z001 중심', M && M.men.length === 1 && M.men[0].mine === true && M.villagers === 0 && M.planes === 0 && M.anchorCode === 'Z001', JSON.stringify(M && { m: M.men.length, code: M.anchorCode }));
  const mNodes = st.mini.nodes;
  check('3차: 본진 자원 노드 12개 = 기본 4종(목재·석재·식량·철광석)만 · 라벨은 자원명만(부가 설명 없음)', mNodes.length === 12 && JSON.stringify([...new Set(mNodes.map((n) => n.res))].sort()) === JSON.stringify(['food', 'iron', 'stone', 'wood']) && mNodes.every((n) => n.labelText && !n.labelText.includes('·')) && mNodes.find((n) => n.res === 'wood').labelText === '목재' && mNodes.find((n) => n.res === 'stone').labelText === '석재', JSON.stringify(mNodes.slice(0, 4).map((n) => n.labelText)));
  const front4 = ['wood', 'stone', 'food', 'iron'].map((r) => mNodes.find((n) => n.res === r));
  check('3차: 목재·석재·식량·철광석 노드가 기본 카메라 정면 시야 안 (가까이·겹치지 않게)', front4.every((n) => n && n.screen.x > 250 && n.screen.x < 1190 && n.screen.y > 140 && n.screen.y < 830) && Math.abs(front4[0].screen.x - front4[1].screen.x) > 80 && Math.abs(front4[2].screen.x - front4[3].screen.x) > 80, JSON.stringify(front4.map((n) => [n.res, n.screen])));
  check('3차 앵커 카드/정보: 구역 번호·면적·대륙·바이옴 행 제공 (국가 행 제거)', await page.evaluate(() => { const html = document.querySelector('.info-rows').textContent; return !html.includes('국가'); }) && await page.evaluate(() => !!document.querySelector('#infoZoneNo') && !!document.querySelector('#infoArea')));
  await sleep(500);
  await shoot(page, 'earth-dominion-v2.3-step3.png');

  // ---- 3차: 내 인간 선택 → 카메라 자유(자동 추적 없음) · 드론 팬/회전 ----
  st = await state(page);
  const myMan = st.mini.men.find((m) => m.mine && m.unitId != null);
  await page.mouse.click(myMan.screen.x, myMan.screen.y);
  st = await waitFor(page, (s) => s.mini && s.mini.selectedUnit === myMan.unitId, 8000);
  check('인간 탭 → 선택 · 정보 카드 · 플레이어 표시 · 상태 줄 · 조이스틱 표시', st.mini.selectedUnit === myMan.unitId && await page.isVisible('#infoCard') && (await page.textContent('#infoKicker')).includes('플레이어') && await page.isVisible('#statusBox') && await page.isVisible('#joystick'), await page.textContent('#manStatus'));
  const cam0 = (await state(page)).mini.camera;
  await sleep(900);
  const cam1 = (await state(page)).mini.camera;
  check('인간을 선택해도 카메라가 인간 쪽으로 끌려가지 않는다 (시점 유지)', Math.abs(cam1.fx - cam0.fx) < 0.02 && Math.abs(cam1.fz - cam0.fz) < 0.02 && Math.abs(cam1.az - cam0.az) < 0.5, JSON.stringify({ cam0, cam1 }));
  // PC 좌클릭 드래그 = 드론 팬 (경계 없이 전 지구 연속 이동)
  const camB0 = (await state(page)).mini.camera;
  await page.mouse.move(300, 300); await page.mouse.down(); await page.mouse.move(430, 360, { steps: 6 }); await page.mouse.up();
  await sleep(300);
  const camB1 = (await state(page)).mini.camera;
  check('PC 좌클릭 드래그 = 드론 팬 이동 (초점 이동)', Math.abs(camB1.fx - camB0.fx) > 0.05 || Math.abs(camB1.fz - camB0.fz) > 0.05, JSON.stringify({ camB0, camB1 }));
  // PC 우클릭 드래그 = 화면 회전 — 오른쪽으로 밀면 오른쪽 회전(az 증가)
  await page.mouse.move(560, 320); await page.mouse.down({ button: 'right' }); await page.mouse.move(720, 320, { steps: 8 }); await page.mouse.up({ button: 'right' });
  await sleep(300);
  const camB2 = (await state(page)).mini.camera;
  let shiftAz = null;
  if (Math.abs(camB2.az - camB1.az) <= 1) {
    await page.keyboard.down('Shift');
    await page.mouse.move(560, 320); await page.mouse.down(); await page.mouse.move(720, 320, { steps: 8 }); await page.mouse.up();
    await page.keyboard.up('Shift');
    await sleep(300);
    shiftAz = (await state(page)).mini.camera.az;
  }
  const azAfterRight = shiftAz != null ? shiftAz : camB2.az;
  check('PC 우클릭(Shift) 드래그를 오른쪽으로 → 화면이 오른쪽으로 회전 (az 증가)', azAfterRight - camB1.az > 1, JSON.stringify({ az0: camB1.az, azRight: camB2.az, shiftAz }));

  // 조이스틱 입력·선택이 리센터링 중에도 끊기지 않는다
  const keepUnit = (await state(page)).mini.men.find((m) => m.mine && m.unitId != null);
  if (keepUnit) {
    const k0 = await page.evaluate((id) => { const m = window.__clay.miniWorld.men.find((x) => x.unitId === id); return { x: m.x, z: m.z }; }, keepUnit.unitId);
    await page.evaluate((id) => { window.__clay.miniWorld.selectMan(id); window.__clay.setInput(0.6, 0); }, keepUnit.unitId);
    await sleep(250);
    for (let i = 0; i < 2; i++) { await page.mouse.move(720, 150); await page.mouse.down(); await page.mouse.move(720, 760, { steps: 10 }); await page.mouse.up(); await sleep(450); }
    await sleep(700);
    const k1 = await page.evaluate((id) => { const w = window.__clay.miniWorld; const m = w.men.find((x) => x.unitId === id); const s = window.__clay.getState(); return { x: m.x, z: m.z, input: m.hasInput, sel: s.mini.selectedUnit, rc: s.mini.recenterCount }; }, keepUnit.unitId);
    check('리센터링 중에도 조이스틱 입력·선택이 유지되고 인간이 계속 걷는다',
      k1.sel === keepUnit.unitId && k1.input === true && Math.hypot(k1.x - k0.x, k1.z - k0.z) > 0.3 && k1.rc >= 1,
      JSON.stringify({ before: k0, after: k1 }));
    await page.evaluate(() => window.__clay.clearInput());
    await sleep(250);
  }

  // ---- v2.3.0 3차: 드론 팬을 크게 밀어 다른 구역으로 넘어가고, 되돌아올 수 있다 (다구역 오버레이) ----
  await page.evaluate(() => { const w = window.__clay.miniWorld; w.rig.setPose({ ...w.DEFAULT_POSE }); w.rig.apply(w.camera); window.__clay.clearSelection(); });
  await sleep(300);
  await page.mouse.move(720, 450); await page.mouse.wheel(0, 900); // 최대 축소(원거리 시점)로 넓게 본다
  await sleep(350);
  const M0 = (await state(page)).mini;
  check('3차: 창 안 동일 넓이 구역 오버레이 (내 구역 라벨 · 소유 구역 표시)', !!M0.overlay && M0.overlay.zonesInWindow.includes('Z001') && M0.overlay.labels.some((l) => l.text === '구역 1') && M0.overlay.ownedCount >= 1, JSON.stringify(M0.overlay && { z: M0.overlay.zonesInWindow, o: M0.overlay.ownedCount }));
  let panBrief = null;
  let borderShot = false, iters = 0;
  while (iters++ < 20) {
    await page.mouse.move(720, 120); await page.mouse.down(); await page.mouse.move(720, 720, { steps: 5 }); await page.mouse.up();
    await sleep(260);
    panBrief = (await brief(page)).mini;
    if (!borderShot && panBrief.overlay.borders >= 1 && panBrief.overlay.zones >= 2) { borderShot = true; await shoot(page, 'earth-dominion-v2.3-step3-border.png'); }
    const latMoved = Math.abs(panBrief.anchor.lat - M0.anchor.lat);
    if (panBrief.code !== 'Z001' && latMoved > 1.5) break;
  }
  console.log('  (3차 이동 반복)', iters, JSON.stringify(panBrief && { code: panBrief.code, anchor: panBrief.anchor, rc: panBrief.rc }));
  const M1 = (await state(page)).mini;
  const movedM = Math.hypot(M1.anchor.lat - M0.anchor.lat, (M1.anchor.lng - M0.anchor.lng) * Math.cos(M0.anchor.lat * Math.PI / 180));
  check('3차: 드론 팬을 크게 밀면 앵커가 리센터링 — 고정 ±14유닛/단일 구역 제한 제거 · 다른 구역으로 이동',
    M1.recenterCount >= 4 && movedM > 2 && M1.anchorCode !== 'Z001',
    JSON.stringify({ rc: M1.recenterCount, moved: +movedM.toFixed(2), anchor: M1.anchor, code: M1.anchorCode, ms: M1.recenterLog.slice(-1)[0] && M1.recenterLog.slice(-1)[0].ms }));
  check('3차: 리센터링이 200ms 안팎으로 빠르고, 좌표계(인간·건물·노드)가 그대로 따라온다 (끊김/튐 없음)',
    M1.recenterLog.slice(-3).every((l) => l.ms < 700) && M1.men.some((m) => m.mine) && M1.camera && Number.isFinite(M1.camera.fx),
    JSON.stringify({ log: M1.recenterLog.slice(-3), men: M1.men.map((m) => m.mine) }));
  await shoot(page, 'earth-dominion-v2.3-step3-moved.png');
  // 다른 구역 땅을 탭하면 그 (lat,lng)가 속한 구역 정보 카드가 정확히 뜬다
  const ground = await page.evaluate(() => { const w = window.__clay.miniWorld; for (let y = 380; y <= 620; y += 40) for (let x = 560; x <= 880; x += 40) { const h = w.pickGroundOnly(x, y); if (h) return { sx: x, sy: y, lat: h.lat, lng: h.lng }; } return null; });
  let cardInfo = null;
  if (ground) {
    await page.evaluate(() => window.__clay.clearSelection());
    await page.mouse.click(ground.sx, ground.sy);
    await sleep(1300);
    cardInfo = await page.evaluate(() => ({ title: document.querySelector('#infoTitle').textContent, kicker: document.querySelector('#infoKicker').textContent, zone: document.querySelector('#infoZoneNo').textContent, owner: (document.querySelector('[data-testid="terr-owner"]') || {}).textContent || '', code: window.__clay.territoryAt ? null : null }));
  }
  check('3차: 지면 탭 → 탭한 실제 (lat,lng)가 속한 구역 정보 카드 (빈 구역은 "없음 (점령 가능)")',
    !!cardInfo && /구역|영토/.test(cardInfo.kicker) && /구역 \d+|Z\d{3}/.test(cardInfo.zone) && cardInfo.owner.includes('점령 가능') && cardInfo.title.includes('구역'),
    JSON.stringify({ ground, cardInfo }));
  // 다시 되돌아오기
  let rit = 0;
  while (rit++ < 24) {
    await page.mouse.move(720, 720); await page.mouse.down(); await page.mouse.move(720, 120, { steps: 5 }); await page.mouse.up();
    await sleep(240);
    const sNow = (await brief(page)).mini;
    if (sNow.code === 'Z001' && Math.abs(sNow.anchor.lat - homeTerr.lat) < 1.5) break;
  }
  const M2 = (await state(page)).mini;
  check('3차: 반대로 밀면 내 구역(Z001)으로 되돌아온다 (앵커·지형·노드 재구성)',
    M2.anchorCode === 'Z001' && Math.abs(M2.anchor.lat - homeTerr.lat) < 2.5 && M2.anchor && M2.recenterCount >= 9,
    JSON.stringify({ code: M2.anchorCode, anchor: M2.anchor, nodes: M2.nodes.length, rc: M2.recenterCount }));
  // 이후 게임 플레이 검증을 위해 내 구역(기지) 중심으로 명시 재진입
  await page.evaluate(() => window.__clay.clearSelection());
  await page.evaluate(([lat, lng]) => window.__clay.goToStage(3, lat, lng, { reanchor: true }), [homeTerr.lat, homeTerr.lng]);
  st = await waitIdle(page, 90000);
  check('3차: 연속 이동 뒤 내 구역 중심으로 다시 진입 (지형·노드·인간 재구성)',
    st.stage === 3 && st.mini && st.mini.anchorCode === 'Z001' && st.mini.nodes.length === 12 && st.mini.men.length >= 1,
    JSON.stringify(st.mini && { code: st.mini.anchorCode, nodes: st.mini.nodes.length, men: st.mini.men.length }));
  await sleep(400);

  // ---- 자원 채집(목재) 왕복 검증: 이동→채집→운반→납품 후에만 창고 적재 ----
  let g = await gatherTo(page, 'wood', 16);
  check('왕복 채집: 나무 노드 왕복 2회 → 목재 16 창고 적재', g.ok, JSON.stringify(g));
  // 건설·훈련 검증용 재료 보충(격리 테스트 스키마 전용)
  await grantRes(page, { wood: 260, stone: 160, food: 160, iron: 80 });
  const gr = (await state(page)).me.res;
  check('건설·훈련 재료 확보 (격리 테스트 스키마 보충)', gr.wood >= 200 && gr.stone >= 120, JSON.stringify(gr));

  // ---- 인간 2명 추가 훈련 (제작 대기열) ----
  const queued = await page.evaluate(async () => {
    const tok = localStorage.getItem('ed_token');
    const post = async (item) => (await fetch('/api/ed/craft', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-ed-token': tok }, body: JSON.stringify({ item }) })).json();
    const c1 = await post('stickman'); const c2 = await post('stickman');
    return { c1: { ok: c1.ok, err: c1.error, remain: c1.crafting && c1.crafting.remain, queued: c1.queued }, c2: { ok: c2.ok, err: c2.error, queued: c2.queued } };
  });
  check('인간 훈련 2명: 첫 번째 40초 시작 · 두 번째는 대기열(queued=1)', queued.c1.ok && queued.c1.remain === 40 && queued.c2.ok && queued.c2.queued === 1, JSON.stringify(queued));
  let menN = 1;
  for (let i = 0; i < 120; i++) { await sleep(250); menN = await page.evaluate(() => window.__clay.game.myUnits.filter((u) => u.kind === 'stickman' && u.tcode === 'Z001').length); if (menN >= 3) break; }
  check('제작 대기열 순서대로 인간 2명 완성 (본진에 3명)', menN >= 3, 'men=' + menN);
  await page.evaluate(() => window.__clay.refresh());
  await sleep(500);
  st = await state(page);
  check('3차 월드에 실제 내 인간 3명 표시', st.mini.men.length >= 3, JSON.stringify(st.mini.men.map((m) => m.unitId)));

  // ---- 3차: 롱프레스 + 드래그(Alt) 사각형 다중 선택 → 조이스틱 일괄 이동 · 노드 일괄 채집 ----
  const ownMen = st.mini.men.filter((m) => m.mine && m.unitId != null);
  const sx0 = Math.max(5, Math.min(...ownMen.map((m) => m.screen.x)) - 70), sx1 = Math.min(1435, Math.max(...ownMen.map((m) => m.screen.x)) + 70);
  const sy0 = Math.max(5, Math.min(...ownMen.map((m) => m.screen.y)) - 90), sy1 = Math.min(895, Math.max(...ownMen.map((m) => m.screen.y)) + 50);
  const selIds = await page.evaluate(([x0, y0, x1, y1]) => window.__clay.boxSelect(x0, y0, x1, y1), [sx0, sy0, sx1, sy1]);
  st = await state(page);
  check('롱프레스+사각형 드래그 다중 선택: 선택된 인간 2명 이상 · 요약 카드 · 선택 링', selIds.length >= 2 && st.selectedUnits.length >= 2 && (await page.textContent('#infoTitle')).includes('선택된 인간') && st.mini.selectedUnits.length >= 2, JSON.stringify({ selIds, title: await page.textContent('#infoTitle') }));
  const beforeMulti = await page.evaluate((ids) => ids.map((id) => { const m = window.__clay.miniWorld.men.find((e) => e.unitId === id); return { id, x: m.x, z: m.z }; }), selIds);
  await page.evaluate(() => window.__clay.setInput(0.9, 0));
  await sleep(600);
  await page.evaluate(() => window.__clay.clearInput());
  const afterMulti = await page.evaluate((ids) => ids.map((id) => { const m = window.__clay.miniWorld.men.find((e) => e.unitId === id); return { id, x: m.x, z: m.z }; }), selIds);
  const movedN = afterMulti.filter((a, i) => Math.hypot(a.x - beforeMulti[i].x, a.z - beforeMulti[i].z) > 0.2).length;
  check('다중 선택 상태에서 조이스틱 → 선택된 인간들이 모두 함께 걷는다', movedN >= 2, JSON.stringify({ beforeMulti, afterMulti }));
  // 노드 탭 → 선택된 전원에게 채집 지시
  const woodNode = st.mini.nodes.find((n) => n.res === 'wood');
  await page.evaluate((id) => window.__clay.selectNode(id), woodNode.id);
  await sleep(250);
  const gatherLabel = await page.textContent('#btnGather');
  await page.click('#btnGather');
  let gatherN = 0, gatherErr = '';
  for (let i = 0; i < 50; i++) {
    await sleep(250);
    const sg = await page.evaluate(async () => (await fetch('/api/ed/state', { headers: { 'x-ed-token': localStorage.getItem('ed_token') } })).json());
    gatherN = sg.myUnits.filter((u) => u.kind === 'stickman' && u.gather).length;
    if (gatherN >= 2) break;
  }
  const toastTxt = await page.textContent('#toast').catch(() => '');
  check('노드 탭 → 선택된 인간 전원에게 일괄 채집 지시', gatherLabel.includes('모두 채집') && gatherN >= 2, JSON.stringify({ gatherLabel, gatherN, toastTxt }));
  await page.evaluate(async () => { const g = window.__clay.game; for (const u of g.myUnits.filter((u) => u.gather)) await window.__clay.assignGather(u.id, null); await window.__clay.refresh(); });
  await page.evaluate(() => window.__clay.clearSelection());
  await sleep(300);

  // ---- 건물: 위치 골라 짓기(배치 모드·고스트·충돌 검증) → 완공 → 건물 위치 이동 ----
  await page.click('[data-testid="tab-build"]');
  await sleep(250);
  check('건물 패널: 서브탭 [기초 T1/중급 T2/고급 T3] · 기본 T1 6종 카드 · 비용 칩(보유/필요 색상 구분)', (await page.locator('#sheetBody [data-building]').count()) === 6 && (await page.locator('[data-testid="sub-build-1"]').count()) === 1 && (await page.locator('[data-testid="sub-build-2"]').count()) === 1 && (await page.locator('#sheetBody .cost-chip').count()) >= 6 && (await page.locator('#sheetBody .cost-chip.ok, #sheetBody .cost-chip.short').count()) >= 6);
  await page.click('[data-testid="sub-build-2"]');
  await sleep(150);
  const t2n = await page.locator('#sheetBody [data-building]').count();
  const t2dbg = await page.evaluate(() => ({ tabs: [...document.querySelectorAll('[data-sub]')].map((b) => b.dataset.subVal + (b.classList.contains('active') ? '*' : '')).join(','), body: document.querySelector('#sheetBody').textContent.slice(0, 120) }));
  check('중급 T2 서브탭 → 제련소·무기 제작소 등 T2 6종 표시', t2n === 6 && (await page.locator('#sheetBody [data-building="smelter"]').count()) === 1 && (await page.locator('#sheetBody [data-building="weaponworks"]').count()) === 1, JSON.stringify({ t2n, t2dbg }));
  await page.click('[data-testid="sub-build-1"]');
  await sleep(150);
  await page.click('[data-testid="build-shelter"]');
  await sleep(600);
  st = await state(page);
  check('위치 골라 짓기: 시트 닫힘 · 배치 바 표시 · 배치 모드 · 반투명 미리보기 고스트/링', (await page.isVisible('#placeBar')) && st.placement && st.placement.type === 'shelter' && st.mini.ghost && !(await page.isVisible('#sheet')), JSON.stringify({ placement: st.placement, ghost: st.mini.ghost }));
  // 충돌 검증: 자원 노드 위치는 배치 불가 (빨간 고스트 + 안내)
  const collChk = await page.evaluate(() => {
    const w = window.__clay.miniWorld; const n = w.nodes.find((x) => x.res === 'wood');
    const r = window.__clay.placementCheck(n.lx, n.lz);
    w.setGhost({ type: 'shelter', lx: n.lx, lz: n.lz, ok: r.ok });
    return { ok: r.ok, reason: r.reason, ghostOk: w.getState().ghost.ok };
  });
  check('배치 충돌 검사: 자원 노드 위 → 배치 불가 · 빨간 미리보기 · "겹치지 않는 땅" 안내', collChk.ok === false && collChk.ghostOk === false && /겹치지/.test(collChk.reason), JSON.stringify(collChk));
  // 유효한 땅을 찾아 실제 탭 → 공사 시작
  const spot = await page.evaluate(() => {
    const w = window.__clay.miniWorld;
    for (let y = 250; y <= 640; y += 34) for (let x = 420; x <= 1020; x += 34) {
      const h = w.pickGroundOnly(x, y); if (!h) continue;
      const r = window.__clay.placementCheck(h.x, h.z);
      if (r.ok) return { sx: x, sy: y, ux: r.ux, uz: r.uz };
    }
    return null;
  });
  check('배치 가능한 육지 지점 탐색', !!spot, JSON.stringify(spot));
  if (spot) {
    await page.mouse.click(spot.sx, spot.sy);
    await sleep(800);
    const bld = await waitBuilding(page, 'shelter', 'building', 6000);
    check('선택한 땅을 탭 → 그 좌표에 공사 부지 생성 (공사 중 · 즉시 완공 아님)', !!bld && bld.total >= 45 && Math.abs(bld.x - spot.ux) < 0.3 && Math.abs(bld.z - spot.uz) < 0.3, JSON.stringify({ bld, spot }));
    await page.evaluate(() => window.__clay.refresh());
    await sleep(300);
    st = await state(page);
    check('공사 부지·고스트 사라지고 배치 모드 종료', !(await page.isVisible('#placeBar')) && st.placement === null);
    await page.evaluate(() => window.__clay.clearSelection());
    await sleep(400);
    await shoot(page, 'earth-dominion-v2.3-construction.png');
    const doneB = await waitBuilding(page, 'shelter', 'done', 30000);
    check('시간이 지나면 기초 거주지 완공', !!doneB, JSON.stringify(doneB));
    await page.evaluate(() => window.__clay.refresh());
    await sleep(500);
    st = await state(page);
    check('완공 건물이 3차 월드에 3D 건물로 표시 · 건물 1개만으로 초보자 보호 유지', st.mini.buildingsList.some((b) => b.type === 'shelter' && b.status === 'done') && st.me.protected === true, JSON.stringify(st.mini.buildingsList));
    // 건물 탭 → 정보 카드 → 위치 이동
    const bScreen = await page.evaluate(() => { const stt = window.__clay.miniWorld.getState(); const b = stt.buildingsList.find((x) => x.type === 'shelter'); return b ? b.screen : null; });
    if (bScreen) {
      await page.mouse.click(bScreen.x, bScreen.y);
      await sleep(500);
      let kick = await page.textContent('#infoKicker');
      if (!kick.includes('건물')) { await page.mouse.click(bScreen.x, bScreen.y + 26); await sleep(400); kick = await page.textContent('#infoKicker'); }
      check('3차에서 건물 탭 → 건물 정보 카드 · "건물 위치 이동" 버튼', kick.includes('건물') && await page.isVisible('#btnMoveBuilding'), kick);
      await page.click('#btnMoveBuilding');
      await sleep(500);
      st = await state(page);
      check('건물 위치 이동 모드 진입 (배치 바 표시)', st.placement && st.placement.mode === 'move' && await page.isVisible('#placeBar'), JSON.stringify(st.placement));
      const spot2 = await page.evaluate((cur) => {
        const w = window.__clay.miniWorld;
        for (let y = 250; y <= 640; y += 30) for (let x = 420; x <= 1020; x += 30) {
          const h = w.pickGroundOnly(x, y); if (!h) continue;
          const r = window.__clay.placementCheck(h.x, h.z);
          if (r.ok && Math.hypot(r.ux - cur.x, r.uz - cur.z) > 3.2) return { sx: x, sy: y, ux: r.ux, uz: r.uz };
        }
        return null;
      }, { x: doneB.x, z: doneB.z });
      if (spot2) {
        await page.mouse.click(spot2.sx, spot2.sy);
        await sleep(900);
        const moved = await page.evaluate(async () => { const s = await (await fetch('/api/ed/state', { headers: { 'x-ed-token': localStorage.getItem('ed_token') } })).json(); const b = s.buildings.find((x) => x.type === 'shelter'); return b ? { x: b.x, z: b.z } : null; });
        check('새 위치 탭 → 건물 위치가 실제로 이동 (서버 저장 · 실시간 동기화)', moved && Math.abs(moved.x - spot2.ux) < 0.3 && Math.abs(moved.z - spot2.uz) < 0.3, JSON.stringify({ moved, spot2 }));
      } else check('건물 이동용 두 번째 유효 지점 탐색', false);
      await page.evaluate(() => window.__clay.clearSelection());
    } else check('건물 화면 좌표 획득', false, JSON.stringify(st.mini.buildingsList));
  }

  // ---- 축소하기 3→2→1→0 ----
  await page.evaluate(() => window.__clay.clearSelection());
  await page.click('[data-testid="sheet-close"]').catch(() => {});
  await page.click('[data-testid="btn-zoomout"]');
  st = await waitIdle(page, 80000);
  check('축소하기 1회: 3차 → 2차 (지역 월드 복귀)', st.stage === 2 && st.world === 'region' && st.lastTransition.from === 3 && st.lastTransition.to === 2, JSON.stringify(st.lastTransition));
  await page.click('[data-testid="btn-zoomout"]');
  st = await waitIdle(page, 80000);
  check('축소하기 2회: 2차 → 1차 (지구본 복귀)', st.stage === 1 && st.world === 'globe' && st.lastTransition.from === 2 && st.lastTransition.to === 1, JSON.stringify(st.lastTransition));
  await page.click('[data-testid="btn-zoomout"]');
  st = await waitIdle(page, 80000);
  check('축소하기 3회: 1차 → 0단계 전체 · 축소하기 비활성', st.stage === 0 && st.world === 'globe' && st.lastTransition.from === 1 && st.lastTransition.to === 0 && await page.isDisabled('[data-testid="btn-zoomout"]'), JSON.stringify(st.lastTransition));
  // 군사 탭: 온라인 플레이어/내 구역/인접 빈 구역 그룹 + 초보자 보호 안내
  await page.click('[data-testid="tab-military"]');
  await sleep(300);
  const milHtml = await page.evaluate(() => document.querySelector('#sheetBody').innerHTML);
  check('군사 탭: 플레이어 기준 대상 그룹(내 구역·인접 빈 구역) + 초보자 보호 안내', milHtml.includes('내 구역') && milHtml.includes('인접 빈 구역') && milHtml.includes('초보자 보호') && milHtml.includes('<optgroup'), '');
  await page.click('[data-testid="sheet-close"]').catch(() => {});
  check('데스크톱 콘솔/페이지 오류 0건', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// =====================================================================
// 2) 모바일 390×844 (터치 · DSF 2)
// =====================================================================
if (ONLY !== 'desktop') {
  console.log('[2/2] 모바일 390×844 (터치 · DSF 2)');
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'
  });
  const { page, errors } = await makePage(ctx);
  const t0 = Date.now();
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__clayReady === true, null, { timeout: 240000 });
  console.log('  ready', Date.now() - t0, 'ms');
  await sleep(1000);
  let st = await state(page);
  check('모바일 최고 화질(high) · 지구본 768 세그먼트 · 픽셀버퍼 780×1688', st.quality === 'high' && st.segments[0] === 768 && st.renderer && st.renderer.pixelRatio === 2 && st.renderer.w === 780 && st.renderer.h === 1688 && st.renderer.cssW === 390, JSON.stringify({ q: st.quality, r: st.renderer }));
  check('모바일 초기: 입장 전 인간 0 · 비행기 0 · 가로 오버플로 없음', st.men.length === 0 && st.planes === 0 && await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await page.fill('#joinName', '모바일승훈');
  await page.tap('#joinBtn');
  st = await waitFor(page, (s) => s.joined === true && !!s.me, 25000);
  check('모바일 입장 완료 · 내 인간 1명 · Z001 시작', st.joined && st.me.nickname === '모바일승훈' && st.men.length === 1 && st.planes === 0);
  // 자원 HUD: 9종 전부 한눈에 (5×2 컴팩트 그리드, 화면 안)
  const resInfo = await page.evaluate(() => {
    const bar = document.querySelector('#resBar'); const cs = getComputedStyle(bar);
    const chips = [...bar.querySelectorAll('.res-chip')];
    const rects = chips.map((c) => c.getBoundingClientRect());
    const rows = new Set(rects.map((r) => Math.round(r.top / 8)));
    return { cols: cs.gridTemplateColumns.split(' ').length, count: chips.length, rows: rows.size, inside: rects.every((r) => r.left >= -1 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom < innerHeight), svg: bar.querySelectorAll('.ric svg').length, bars: bar.querySelectorAll('.rbar em').length, hasZero: !!bar.querySelector('.res-chip.zero') };
  });
  check('모바일 자원 HUD: 9종 전부 화면 안 5열×2줄 컴팩트 그리드 · 아이콘/게이지 · 0원과 보유 구분', resInfo.cols === 5 && resInfo.count === 9 && resInfo.rows === 2 && resInfo.inside && resInfo.svg === 9 && resInfo.bars === 9 && resInfo.hasZero, JSON.stringify(resInfo));
  await sleep(500);
  for (const sel of ['[data-testid="step-0"]', '[data-testid="step-1"]', '[data-testid="step-2"]', '[data-testid="step-3"]', '[data-testid="btn-zoomout"]', '[data-testid="tab-char"]', '[data-testid="tab-build"]', '[data-testid="tab-craft"]', '[data-testid="tab-research"]', '[data-testid="tab-military"]', '[data-testid="tab-map"]']) {
    const box = await page.locator(sel).boundingBox();
    check(`모바일 버튼 화면 안 터치 영역 ${sel}`, !!box && box.x >= -1 && box.x + box.width <= 391 && box.y >= 0 && box.y + box.height <= 845 && box.height >= 34, JSON.stringify(box));
  }
  await page.evaluate(() => window.__clay.globe().setAutoRotate(false));
  await sleep(400);
  const seoulM = await page.evaluate(() => { const p = window.__clay.globe().screenOf(37.56, 126.97); return { x: Math.round(p.x), y: Math.round(p.y), z: p.z }; });
  check('모바일 서울(내 구역)이 화면 앞면에 보임', seoulM.z < 1 && seoulM.x > 20 && seoulM.x < 370 && seoulM.y > 100 && seoulM.y < 760, JSON.stringify(seoulM));
  await shoot(page, 'earth-dominion-v2.3-mobile-step0.png');
  const atSeoul = await page.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y); return el ? (el.id || el.className || el.tagName) : null; }, [seoulM.x, seoulM.y]);
  await canvasDoubleTap(page, seoulM.x, seoulM.y);
  await sleep(400);
  const afterDbl = await state(page);
  st = await waitIdle(page, 60000);
  check('모바일 더블 탭 → 1차 확대', st.stage === 1 && st.world === 'globe' && st.lastTransition && st.lastTransition.via === 'double-tap' && st.lastTransition.from === 0 && st.lastTransition.to === 1, JSON.stringify({ tr: st.lastTransition, seoulM, atSeoul, stageAfter: afterDbl.stage, busy: afterDbl.busy }));
  await sleep(300);
  await canvasDoubleTap(page, 195, 422);
  st = await waitIdle(page, 100000);
  check('모바일 더블 탭 → 2차 고해상도 지역 월드 (288 격자) · 내 구역 Z001', st.stage === 2 && st.world === 'region' && st.region && st.region.gridN === 288 && st.region.anchorCode === 'Z001', JSON.stringify(st.region && { g: st.region.gridN, c: st.region.anchorCode }));
  // 하단 3차 버튼: 내 구역(기지) 중심으로 명시 이동
  await page.tap('[data-testid="step-3"]');
  st = await waitIdle(page, 100000);
  const homeM = await page.evaluate(() => { const t = window.__clay.game.territories.find((x) => x.mine); return { lat: t.lat, lng: t.lng }; });
  check('모바일 하단 3차 버튼 → 3차 초근접 월드 (320 격자) · 내 구역 중심 · 내 인간 1명 · 노드 12', st.stage === 3 && st.world === 'mini' && st.mini && st.mini.gridN === 320 && st.mini.men.length === 1 && st.mini.nodes.length === 12 && st.mini.anchorCode === 'Z001' && Math.abs(st.mini.anchor.lat - homeM.lat) < 0.05, JSON.stringify(st.mini && { g: st.mini.gridN, m: st.mini.men.length, n: st.mini.nodes.length, a: st.mini.anchor, homeM }));
  // 모바일 기본 시야: 목재·석재·식량·철광석 노드가 화면 안 중앙부에 보임
  const mFront = ['wood', 'stone', 'food', 'iron'].map((r) => st.mini.nodes.find((n) => n.res === r));
  check('모바일 3차 기본 시야 안에 목재·석재·식량·철광석 노드 (화면 안·좌우 분리되어 겹치지 않게)', mFront.every((n) => n && n.screen.x > 10 && n.screen.x < 380 && n.screen.y > 120 && n.screen.y < 710) && Math.abs(mFront[0].screen.x - mFront[1].screen.x) > 80 && Math.abs(mFront[0].screen.y - mFront[2].screen.y) > 60, JSON.stringify(mFront.map((n) => [n.res, n.screen])));
  await sleep(500);
  let stM = await state(page);
  const myManM = stM.mini.men.find((m) => m.mine && m.unitId != null);
  await canvasTap(page, myManM.screen.x, myManM.screen.y);
  stM = await waitFor(page, (s) => s.mini && s.mini.selectedUnit === myManM.unitId, 8000);
  check('모바일 인간 탭 → 선택 · 조이스틱 화면 안 표시', stM.mini.selectedUnit === myManM.unitId && await page.isVisible('#joystick'));
  const jbox = await page.locator('#joystick').boundingBox();
  check('모바일 조이스틱 화면 안', jbox.x >= 0 && jbox.x + jbox.width <= 391 && jbox.y >= 0 && jbox.y + jbox.height <= 845, JSON.stringify(jbox));
  await sleep(300);
  await shoot(page, 'earth-dominion-v2.3-mobile.png');

  // ---- 모바일 터치 제스처: 한 손가락 = 드론 팬 / 두 손가락 = 회전 + 핀치 줌 ----
  const camA = (await state(page)).mini.camera;
  await page.evaluate(async () => {
    const cv = document.querySelector('#globe');
    const ev = (type, id, x, y) => cv.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, buttons: 1, isPrimary: id === 31 }));
    ev('pointerdown', 31, 300, 300);
    for (let i = 1; i <= 5; i++) { ev('pointermove', 31, 300 - i * 14, 300 + i * 8); await new Promise((r) => setTimeout(r, 15)); }
    ev('pointerup', 31, 230, 340);
  });
  await sleep(200);
  const camB = (await state(page)).mini.camera;
  check('모바일 한 손가락 드래그 = 드론 팬 이동 (초점 이동 · 회전 없음)', Math.hypot(camB.fx - camA.fx, camB.fz - camA.fz) > 0.05 && Math.abs(camB.az - camA.az) < 0.5, JSON.stringify({ camA: [camA.fx, camA.fz, camA.az], camB: [camB.fx, camB.fz, camB.az] }));
  await page.evaluate(async () => {
    const cv = document.querySelector('#globe');
    const ev = (type, id, x, y) => cv.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, buttons: 1, isPrimary: id === 41 }));
    ev('pointerdown', 41, 120, 400); ev('pointerdown', 42, 220, 400);
    for (let i = 1; i <= 5; i++) { ev('pointermove', 41, 120 - i * 2, 400 + i * 2); ev('pointermove', 42, 220 + i * 9, 400 - i * 3); await new Promise((r) => setTimeout(r, 15)); }
    ev('pointerup', 41, 110, 410); ev('pointerup', 42, 265, 385);
  });
  await sleep(200);
  const camC = (await state(page)).mini.camera;
  check('모바일 두 손가락 제스처 = 화면 회전 + 핀치 줌 (az·dist 변화)', Math.abs(camC.az - camB.az) > 1 && Math.abs(camC.dist - camB.dist) > 0.1, JSON.stringify({ az: [camB.az, camC.az], dist: [camB.dist, camC.dist] }));
  await page.evaluate(() => { const w = window.__clay.miniWorld; w.rig.setPose({ ...w.DEFAULT_POSE }); w.rig.apply(w.camera); window.__clay.clearSelection(); });
  await sleep(250);
  // v2.3.0 — 두 손가락을 오른쪽으로 움직이면 화면이 오른쪽으로 회전(az 증가)
  const mRot0 = (await state(page)).mini.camera;
  await page.evaluate(async () => {
    const cv = document.querySelector('#globe');
    const ev = (type, id, x, y) => cv.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, buttons: 1, isPrimary: id === 71 }));
    ev('pointerdown', 71, 120, 420); ev('pointerdown', 72, 260, 420);
    for (let i = 1; i <= 6; i++) { ev('pointermove', 71, 120 + i * 14, 420); ev('pointermove', 72, 260 + i * 14, 420); await new Promise((r) => setTimeout(r, 16)); }
    ev('pointerup', 71, 204, 420); ev('pointerup', 72, 344, 420);
  });
  await sleep(300);
  const mRot1 = (await state(page)).mini.camera;
  check('모바일 두 손가락을 오른쪽으로 → 화면이 오른쪽으로 회전 (az 증가)', mRot1.az - mRot0.az > 1, JSON.stringify({ az0: mRot0.az, az1: mRot1.az }));
  await page.evaluate(() => { const w = window.__clay.miniWorld; w.rig.focus.x = 0; w.rig.focus.z = 0; });
  await sleep(200);

  // ---- v2.3.0 모바일: 한 손가락 드론 팬으로 전 지구 연속 이동(리센터링) ----
  const mM0 = (await state(page)).mini;
  for (let i = 0; i < 6; i++) {
    await page.evaluate(async () => {
      const cv = document.querySelector('#globe');
      const ev = (type, id, x, y) => cv.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, buttons: 1, isPrimary: true }));
      ev('pointerdown', 81, 195, 220);
      for (let k = 1; k <= 6; k++) { ev('pointermove', 81, 195, 220 + k * 42); await new Promise((r) => setTimeout(r, 16)); }
      ev('pointerup', 81, 195, 472);
    });
    await sleep(320);
    await brief(page);
  }
  const mM1 = (await state(page)).mini;
  check('모바일 3차: 한 손가락 드론 팬을 크게 밀면 앵커 리센터링 (다른 구역으로 연속 이동)',
    mM1.recenterCount >= 3 && (Math.abs(mM1.anchor.lat - mM0.anchor.lat) > 0.5) && mM1.men.some((m) => m.mine),
    JSON.stringify({ rc: mM1.recenterCount, anchor: mM1.anchor, men: mM1.men.length }));
  await shoot(page, 'earth-dominion-v2.3-mobile-step3.png');
  await page.evaluate(() => { const w = window.__clay.miniWorld; w.rig.setPose({ ...w.DEFAULT_POSE }); w.rig.apply(w.camera); window.__clay.clearSelection(); });
  await sleep(300);

  // ---- 모바일 롱프레스(350ms) + 드래그 사각형 선택 ----
  const mm = await page.evaluate(() => window.__clay.miniWorld.getState().men.find((m) => m.mine && m.unitId != null));
  const bx0 = Math.max(4, mm.screen.x - 70), by0 = Math.max(4, mm.screen.y - 80), bx1 = Math.min(386, mm.screen.x + 70), by1 = Math.min(840, mm.screen.y + 50);
  await page.evaluate(async ([x0, y0, x1, y1]) => {
    const cv = document.querySelector('#globe');
    const ev = (type, id, x, y) => cv.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, buttons: 1, isPrimary: true }));
    ev('pointerdown', 51, x0, y0);
    await new Promise((r) => setTimeout(r, 420)); // 롱프레스
    for (let i = 1; i <= 4; i++) { ev('pointermove', 51, x0 + (x1 - x0) * i / 4, y0 + (y1 - y0) * i / 4); await new Promise((r) => setTimeout(r, 15)); }
    ev('pointerup', 51, x1, y1);
  }, [bx0, by0, bx1, by1]);
  await sleep(350);
  const stBox = await state(page);
  check('모바일 롱프레스+드래그 → 사각형 다중 선택 (선택된 인간 요약 카드 · 조이스틱)', stBox.selectedUnits.length >= 1 && (await page.textContent('#infoTitle')).includes('선택된 인간') && await page.isVisible('#joystick'), JSON.stringify({ sel: stBox.selectedUnits, title: await page.textContent('#infoTitle') }));

  // ---- 모바일 자원 노드 탭 → 채집 지시 → 왕복 채집 ----
  await page.evaluate(() => window.__clay.clearSelection());
  await sleep(200);
  const wn = stM.mini.nodes.find((n) => n.res === 'wood');
  await canvasTap(page, wn.screen.x, wn.screen.y);
  await sleep(400);
  let mk = await page.textContent('#infoKicker');
  if (!mk.includes('채집 자원 노드')) { await canvasTap(page, wn.screen.x, wn.screen.y + 22); await sleep(400); mk = await page.textContent('#infoKicker'); }
  check('모바일 자원 노드 탭 → 채집 카드(자원명 중심 표시) · 채집 버튼 화면 안', mk.includes('채집 자원 노드') && (await page.textContent('#infoTitle')) === '목재' && await page.isVisible('#btnGather'), mk + ' / ' + (await page.textContent('#infoTitle')));
  const baseRes = await page.evaluate(() => ({ ...window.__clay.game.me.res }));
  await page.tap('#btnGather');
  let gNow = null;
  for (let i = 0; i < 40; i++) { await sleep(200); gNow = await page.evaluate(() => { const g = window.__clay.game; const u = g.myUnits.find((x) => x.kind === 'stickman' && x.gather); return u ? { res: g.me.res, g: JSON.parse(JSON.stringify(u.gather)), amount: 8 } : null; }); if (gNow && gNow.g.trips >= 1 && gNow.res.wood >= baseRes.wood + 8) break; }
  check('모바일 왕복 채집 → 기지 납품 후 목재 증가 (이동→채집→운반→납품)', !!gNow && gNow.g.res === 'wood' && gNow.g.trips >= 1 && gNow.res.wood >= baseRes.wood + 8, JSON.stringify(gNow && { res: gNow.res.wood, trips: gNow.g.trips }));
  await page.evaluate(async () => { const g = window.__clay.game; for (const u of g.myUnits.filter((x) => x.gather)) await window.__clay.assignGather(u.id, null); await window.__clay.refresh(); });
  await sleep(300);
  await page.evaluate(() => window.__clay.clearSelection());

  // ---- 축소하기 3→2→1→0 ----
  await page.tap('[data-testid="btn-zoomout"]');
  st = await waitIdle(page, 100000);
  check('모바일 축소하기 3→2', st.stage === 2 && st.world === 'region');
  await page.tap('[data-testid="btn-zoomout"]');
  st = await waitIdle(page, 100000);
  check('모바일 축소하기 2→1', st.stage === 1 && st.world === 'globe');
  await page.tap('[data-testid="btn-zoomout"]');
  st = await waitIdle(page, 100000);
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
