// EARTH DOMINION v2.1.0 — 실브라우저 E2E (Playwright: 데스크톱 1440×900 + 모바일 390×844 @DSF2)
// 실행: node test/e2e.mjs  (내부에서 서버를 격리 스키마 + 시간 가속(ED_TIME_SCALE=12)으로 직접 띄웁니다)
// 검증: 초기화(더미 비행기·타인 졸라맨 0) · 전 단계 고해상도(네이티브 픽셀 버퍼·high) ·
//       3차 월드 실제 왕복 채집(이동→채집→운반→납품) · 느린 건설(공사 부지·진행률·건설 담당 졸라맨) ·
//       제작 대기열/남은 시간 · 콘솔 오류 0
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
const T0 = Date.now();
function check(name, cond, detail = '') {
  const el = ((Date.now() - T0) / 1000).toFixed(0) + 's';
  if (cond) { passed++; console.log(`  PASS [${el}]`, name); }
  else { failed++; failures.push(name); console.log(`  FAIL [${el}]`, name, detail ? '— ' + detail : ''); }
}

// ---------------- 서버 ----------------
const srv = spawn(process.execPath, ['server.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: DB_URL, DB_DRIVER: 'neon', PGSCHEMA: SCHEMA, ED_TIME_SCALE: '15' },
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
const state = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__clay.getState())));
const apiState = (page) => page.evaluate(async () => (await fetch('/api/ed/state', { headers: { 'x-ed-token': localStorage.getItem('ed_token') } })).json());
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
// 소프트웨어 렌더 환경에서도 탭 간격이 벌어지지 않도록 렌더만 잠시 멈추고 실제 터치 두 번을 보낸다
async function canvasDoubleTap(page, x, y) {
  await page.evaluate(() => window.__clay.pauseRender());
  await sleep(60);
  await page.touchscreen.tap(x, y);
  await page.touchscreen.tap(x, y);
  await page.evaluate(() => window.__clay.resumeRender());
}
async function canvasTap(page, x, y) {
  await page.evaluate(() => window.__clay.pauseRender());
  await sleep(60);
  await page.touchscreen.tap(x, y);
  await sleep(60);
  await page.evaluate(() => window.__clay.resumeRender());
}
// API로 왕복 채집을 지시해 목표량까지 모은 뒤 채집을 멈추고 화면 상태를 새로 고친다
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
  const t0 = Date.now();
  let st = null, reached = false;
  while (Date.now() - t0 < timeout) {
    await sleep(350);
    st = await apiState(page);
    if ((st.me.res[res] || 0) >= target) { reached = true; break; }
  }
  await page.evaluate(async (u) => {
    const token = localStorage.getItem('ed_token');
    await fetch('/api/ed/gather', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-ed-token': token }, body: JSON.stringify({ unitId: u, nodeId: null }) });
    await window.__clay.refresh();
  }, info.unitId);
  return { ok: reached, value: st && st.me.res[res], unitId: info.unitId };
}
async function ensureRes(page, cost) {
  for (const [k, v] of Object.entries(cost)) {
    const st = await apiState(page);
    const cur = st.me.res[k] || 0;
    if (cur < v) { const r = await gatherTo(page, k, v); if (!r.ok) console.log('  [ensureRes miss]', k, v, JSON.stringify(r)); }
  }
  await page.evaluate(() => window.__clay.refresh());
}
async function waitBuilding(page, type, status, timeout = 40000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const b = await page.evaluate((type) => { const g = window.__clay.game; const tb = g && g.buildings.find((x) => x.type === type); return tb ? { status: tb.status, remain: tb.remain, total: tb.total } : null; }, type);
    if (b && b.status === status) return b;
    await sleep(250);
  }
  return null;
}

// =====================================================================
// 1) 데스크톱 1440×900
// =====================================================================
const ONLY = process.env.E2E_ONLY || 'all'; // 'desktop' | 'mobile' | 'all' (기본 all)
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
  check('네이티브 고해상도 캔버스 (pixelRatio 1 · 1440×900 백버퍼, 300×150 아님)', st.renderer && st.renderer.pixelRatio === 1 && st.renderer.w === 1440 && st.renderer.h === 900, JSON.stringify(st.renderer));
  check('초기 0단계 · 지구본 · 입장 전', st.stage === 0 && st.world === 'globe' && st.joined === false);
  check('완전 초기화: 입장 전 지구본에 졸라맨 0명 · 비행기 0대 · 깃발 0', Array.isArray(st.men) && st.men.length === 0 && st.planes === 0 && st.flags === 0, JSON.stringify({ men: st.men && st.men.length, planes: st.planes, flags: st.flags }));
  check('입장 화면 표시', await page.isVisible('#joinOverlay'));
  check('줌 단계 버튼 4개 · 0단계에서 축소하기 비활성', (await page.locator('.steps button').count()) === 4 && await page.isDisabled('[data-testid="btn-zoomout"]'));
  check('하단 메뉴 탭 6개 · 상태 표기 v2.1', (await page.locator('#menuTabs button').count()) === 6 && (await page.textContent('#status')).includes('v2.1'));

  // ---- 입장 ----
  await page.click('#joinName');
  await page.fill('#joinName', '승훈');
  await page.click('#joinBtn');
  st = await waitFor(page, (s) => s.joined === true && !!s.me, 25000);
  check('닉네임 입장 → 빨간 졸라맨 · 대한민국 시작 · 초보자 보호', st.joined && st.me.nickname === '승훈' && st.me.colorHex === '#dc1f1a' && st.me.protected === true, JSON.stringify({ c: st.me && st.me.colorHex, p: st.me && st.me.protected }));
  const homeTerr = await page.evaluate(() => window.__clay.game.territories.find((t) => t.mine)?.code);
  check('시작 영토 = 대한민국(KR)', homeTerr === 'KR', String(homeTerr));
  check('최소 시작 자원 (목재 10 · 석재 5 · 식량 20 · 철광석 0)', st.me.res.wood === 10 && st.me.res.stone === 5 && st.me.res.food === 20 && st.me.res.iron === 0, JSON.stringify(st.me.res));
  check('상단 플레이어 칩 · 보호 배지 · 자원 9칩 표시', (await page.textContent('#chipName')) === '승훈' && await page.isVisible('#chipBadge') && (await page.locator('#resBar .res-chip').count()) === 9);
  check('지구본에 실제 내 졸라맨 1명만 (다른 색 가짜 졸라맨 0 · 비행기 0)', st.men.length === 1 && st.men[0].hex === '#dc1f1a' && st.men[0].isPlayer === true && st.planes === 0 && st.flags >= 1, JSON.stringify({ men: st.men, planes: st.planes }));
  await page.evaluate(() => window.__clay.globe().setAutoRotate(false));
  await sleep(800);
  await page.screenshot({ path: path.join(SHOTS, 'earth-dominion-v2.1-step0.png') });
  console.log('  shot step0');

  // ---- 0 → 1: 서울을 연속 두 번 클릭 ----
  const seoul = await page.evaluate(() => { const p = window.__clay.globe().screenOf(37.56, 126.97); return { x: Math.round(p.x), y: Math.round(p.y), z: p.z }; });
  check('서울이 화면 앞면에 보임', seoul.z < 1 && seoul.x > 100 && seoul.x < 1340 && seoul.y > 120 && seoul.y < 800, JSON.stringify(seoul));
  await doubleClickAt(page, seoul.x, seoul.y);
  st = await waitIdle(page, 40000);
  check('더블 클릭 → 1차 확대 (전환 기록 via double-tap)', st.stage === 1 && st.world === 'globe' && st.lastTransition && st.lastTransition.from === 0 && st.lastTransition.to === 1 && st.lastTransition.via === 'double-tap', JSON.stringify(st.lastTransition));
  check('1차: 서울 방향 확대 · 내 졸라맨 1명 · 비행기 0대', Math.abs(st.lat - 37.56) < 3 && Math.abs(st.lng - 126.97) < 3 && st.zone === 1 && st.men.length === 1 && st.planes === 0, JSON.stringify({ lat: st.lat.toFixed(1), lng: st.lng.toFixed(1), alt: st.altitude.toFixed(2), men: st.men.length, planes: st.planes }));
  check('1차: 클레이 나무 380그루 · 자동 회전 버튼 상태 반영', st.trees === 380 && (await page.getAttribute('#btnRotate', 'aria-pressed')) === 'false', `trees=${st.trees} rot=${await page.getAttribute('#btnRotate', 'aria-pressed')}`);
  await page.evaluate(() => { window.__clay.clearSelection(); window.__clay.globe().setAutoRotate(false); });
  await sleep(600);
  await page.screenshot({ path: path.join(SHOTS, 'earth-dominion-v2.1-step1.png') });
  console.log('  shot step1');

  // ---- 1 → 2: 화면 중앙을 연속 두 번 클릭 ----
  const dive0 = (await state(page)).diveCount;
  await doubleClickAt(page, 720, 450);
  st = await waitIdle(page, 90000);
  check('더블 클릭 → 2차 재구성 지역 월드 (쑥 들어가는 전환)', st.stage === 2 && st.world === 'region' && st.lastTransition && st.lastTransition.from === 1 && st.lastTransition.to === 2 && st.diveCount === dive0 + 1, JSON.stringify(st.lastTransition));
  const R = st.region;
  check('2차: 전용 고해상도 지형 메시(288 격자, 8만+ 정점) · 지구 텍스처 확대 아님', R && R.gridN === 288 && R.vertices > 80000 && R.custom === true && R.usesGlobalGlobeTexture === false, JSON.stringify(R && { g: R.gridN, v: R.vertices }));
  check('2차: 실제 지형/바이옴 반영 (바다+육지) · 클레이 숲', R && R.water === true && R.seaFraction > 0.2 && R.seaFraction < 0.95 && R.trees >= 150 && R.trees <= 600, JSON.stringify(R && { sea: R.seaFraction, trees: R.trees }));
  check('2차 완전 초기화: 가짜 주민 0명 · 장식 비행기 0대 · 실제 내 유닛 1명 · 내 자원 노드 12개', R && R.villagers === 0 && R.planes === 0 && R.men === 1 && R.nodes === 12, JSON.stringify(R && { vill: R.villagers, planes: R.planes, men: R.men, nodes: R.nodes }));
  check('2차: 영토 소유권 색상(붉은 강조) 표시', R && R.ownerHex === '#dc1f1a' && R.anchorCode === 'KR', JSON.stringify(R && { o: R.ownerHex, c: R.anchorCode }));
  check('HUD: 2차 활성 · 축소하기 활성', (await page.getAttribute('[data-testid="step-2"]', 'aria-pressed')) === 'true' && !(await page.isDisabled('[data-testid="btn-zoomout"]')));
  await page.evaluate(() => window.__clay.clearSelection());
  await sleep(800);
  await page.screenshot({ path: path.join(SHOTS, 'earth-dominion-v2.1-step2.png') });
  console.log('  shot step2');

  // ---- 2 → 3: 시점 초기화 후 중앙(내 영토 기지)을 연속 두 번 클릭 ----
  const dive1 = (await state(page)).diveCount;
  await page.evaluate(() => { const w = window.__clay.regionWorld; w.rig.setPose({ ...w.DEFAULT_POSE }); w.rig.apply(w.camera); });
  await sleep(200);
  await doubleClickAt(page, 720, 450);
  st = await waitIdle(page, 90000);
  check('더블 클릭 → 3차 초근접 재구성 월드 (전환 기록)', st.stage === 3 && st.world === 'mini' && st.lastTransition && st.lastTransition.from === 2 && st.lastTransition.to === 3 && st.diveCount === dive1 + 1, JSON.stringify(st.lastTransition));
  const M = st.mini;
  check('3차: 초근접 전용 고밀도 지형 메시(320 격자, 10만+ 정점)', M && M.gridN === 320 && M.vertices > 100000 && M.custom === true && M.usesGlobalGlobeTexture === false, JSON.stringify(M && { g: M.gridN, v: M.vertices }));
  check('3차: 사람보다 큰 클레이 나무·바위·잔디·구름 배치', M && M.trees >= 20 && M.rocks >= 20 && M.grass >= 150, JSON.stringify(M && { t: M.trees, r: M.rocks, g: M.grass }));
  check('3차 완전 초기화: 내 졸라맨 1명만 (주민 0) · 비행기 0대 (공항·항공기 제작 전)', M && M.men.length === 1 && M.men[0].mine === true && M.villagers === 0 && M.planes === 0, JSON.stringify(M && { men: M.men.length, vill: M.villagers, planes: M.planes }));
  check('3차: 실제 채집 가능한 3D 자원 노드 12개 (나무·광맥·채석장·농지·유정)', M && M.nodes.length === 12 && ['wood', 'stone', 'food', 'iron', 'copper', 'coal', 'gold', 'oil', 'rare'].every((r) => M.nodes.some((n) => n.res === r)), JSON.stringify(M && M.nodes.map((n) => n.res)));
  check('3차 앵커 = 내 영토 기지(대한민국 중심)', M && M.anchorCode === 'KR' && Math.abs(M.anchor.lat - 37.56) < 0.06 && Math.abs(M.anchor.lng - 126.97) < 0.06, JSON.stringify(M && M.anchor));
  await ctxInfo(page, 'step3');
  await sleep(800);
  await page.screenshot({ path: path.join(SHOTS, 'earth-dominion-v2.1-step3.png') });
  console.log('  shot step3');

  // ---- 3차: 내 졸라맨 선택 → 조이스틱 · 작은 선택 링 ----
  st = await state(page);
  const myMan = st.mini.men.find((m) => m.mine && m.unitId != null);
  await page.mouse.click(myMan.screen.x, myMan.screen.y);
  st = await waitFor(page, (s) => s.mini && s.mini.selectedUnit === myMan.unitId, 8000);
  check('졸라맨 탭 → 선택 · 정보 카드 · 플레이어 표시 · 상태 줄(대기)', st.mini.selectedUnit === myMan.unitId && await page.isVisible('#infoCard') && (await page.textContent('#infoKicker')).includes('플레이어') && await page.isVisible('#statusBox'), await page.textContent('#manStatus'));
  const ring = await page.evaluate(() => { const p = window.__clay.miniWorld.selRing.geometry.parameters; return { inner: p.innerRadius, outer: p.outerRadius }; });
  check('선택 링 축소 유지 (반지름 0.40H 이하·두께 0.08H 이하) · 조이스틱 표시', ring.outer <= 0.42 && (ring.outer - ring.inner) <= 0.08 && await page.isVisible('#joystick'), JSON.stringify(ring));

  // ---- 3차: 자원 노드 탭 → 정보 카드 → "이 자원 채집 지시" ----
  await page.evaluate(() => window.__clay.clearSelection());
  await sleep(300);
  const vp = { w: 1440, h: 900 };
  let targetNode = await page.evaluate(() => {
    const ns = window.__clay.miniWorld.nodes.map((n) => ({ id: n.id, res: n.res, x: n.lx, z: n.lz })).filter((n) => n.res === 'wood' || n.res === 'stone' || n.res === 'food');
    // 화면 안(상단 자원바·우측 카드·하단 HUD 피해서)에 보이는 노드 찾기
    const w = window.__clay.miniWorld;
    const out = [];
    for (const n of window.__clay.getState().mini.nodes) {
      if (n.screen.x > 120 && n.screen.x < 1040 && n.screen.y > 150 && n.screen.y < 660) out.push({ id: n.id, res: n.res, x: n.screen.x, y: n.screen.y });
    }
    return out[0] || null;
  });
  if (!targetNode) {
    // 화면 밖이면 카메라를 나무 노드로 이동(테스트 보조) 후 그 좌표를 실제 클릭
    await page.evaluate(() => {
      const w = window.__clay.miniWorld; const n = w.nodes.find((x) => x.res === 'wood');
      w.rig.setPose({ focus: { x: n.lx, z: n.lz }, dist: 9.2, az: 0, el: 18 }); w.rig.tween = null; w.rig.apply(w.camera);
    });
    await sleep(400);
    targetNode = await page.evaluate(() => { const n = window.__clay.getState().mini.nodes.find((x) => x.res === 'wood'); return { id: n.id, res: n.res, x: n.screen.x, y: n.screen.y }; });
  }
  await page.mouse.click(targetNode.x, targetNode.y);
  await sleep(500);
  let cardKicker = await page.textContent('#infoKicker');
  let nodePicked = cardKicker.includes('채집 자원 노드');
  if (!nodePicked) {
    // 라벨/다른 요소에 걸렸으면 노드 화면 좌표를 조금 아래로(받침 모델 위치) 다시 시도
    await page.mouse.click(targetNode.x, targetNode.y + 26); await sleep(400);
    cardKicker = await page.textContent('#infoKicker'); nodePicked = cardKicker.includes('채집 자원 노드');
  }
  check('자원 노드 탭 → 채집 자원 노드 정보 카드 · 1회 채집량/채집 시간/왕복 예상 표시 · 채집 버튼', nodePicked && await page.isVisible('#btnGather') && (await page.textContent('#terrBox')).includes('1회 채집량'), cardKicker + ' / ' + (await page.textContent('#infoTitle')));
  const baseRes = (await page.evaluate(() => window.__clay.game.me.res));
  await page.click('#btnGather');
  let assigned = null;
  for (let i = 0; i < 30; i++) { await sleep(200); const u = await page.evaluate(() => { const g = window.__clay.game; const x = g.myUnits.find((x) => x.kind === 'stickman'); return x ? JSON.parse(JSON.stringify(x)) : null; }); if (u && u.gather) { assigned = u; break; } }
  const gres = assigned && assigned.gather.res;
  const gnode = await page.evaluate((nid) => { const n = window.__clay.miniWorld.nodes.find((x) => x.id === nid); return n ? { res: n.res, kind: n.kind, amount: n.amount } : null; }, assigned && assigned.gather.nodeId);
  const expTool = gnode && (gnode.kind === 'tree' ? 'axe' : gnode.kind === 'farm' ? 'hoe' : gnode.kind === 'oilwell' ? 'wrench' : 'pickaxe');
  check('채집 지시 → 졸라맨 역할 gather · 노드 배정', !!assigned && assigned.role === 'gather' && assigned.gather.amount > 0, JSON.stringify(assigned && assigned.gather));

  // ---- 왕복 채집 루프 검증 (렌더만 잠시 멈춰 시뮬레이션을 실시간으로 샘플링) ----
  await page.evaluate(() => window.__clay.pauseRender());
  await sleep(80);
  await page.evaluate(() => {
    window.__actLog = [];
    clearInterval(window.__actTimer);
    window.__actTimer = setInterval(() => {
      const s = window.__clay.getState();
      const m = s.mini && s.mini.men.find((x) => x.mine);
      if (m) window.__actLog.push({ a: m.activity, label: m.label, tool: m.tool, carrying: m.gather && m.gather.carrying, res: m.gather && m.gather.res, phase: m.gather && m.gather.phase, x: m.x, z: m.z, trips: m.gather && m.gather.trips });
    }, 60);
  });
  const tG = Date.now();
  let tripsNow = 0;
  while (Date.now() - tG < 20000) {
    await sleep(300);
    await page.evaluate(() => window.__clay.refresh());
    const u = await page.evaluate(() => { const x = window.__clay.game.myUnits.find((u) => u.kind === 'stickman' && u.tcode === 'KR'); return x && x.gather ? { trips: x.gather.trips } : null; });
    if (u) tripsNow = u.trips;
    if (tripsNow >= 2) break;
  }
  await page.evaluate(() => { clearInterval(window.__actTimer); window.__clay.resumeRender(); });
  const actLog = await page.evaluate(() => window.__actLog);
  st = await state(page);
  // 채집 중 스크린샷 (도끼/곡괭이/괭이질 장면)
  let shotGather = false;
  for (let i = 0; i < 60; i++) {
    st = await state(page);
    const m = st.mini.men.find((x) => x.mine);
    if (m && m.activity === 'gather') {
      await page.screenshot({ path: path.join(SHOTS, 'earth-dominion-v2.1-gathering.png') });
      shotGather = true; console.log('  shot gathering');
      break;
    }
    await sleep(150);
  }
  const acts = new Set(actLog.map((x) => x.a));
  const sawToNode = actLog.some((x) => x.a === 'to_node' && /이동 중/.test(x.label || ''));
  const sawGather = actLog.some((x) => x.a === 'gather' && x.tool === expTool && /채집 중/.test(x.label || ''));
  const sawReturn = actLog.some((x) => x.a === 'return' && x.carrying === gres && /운반 중/.test(x.label || ''));
  const movedOnPath = (() => { const pts = actLog.filter((x) => x.a === 'to_node'); if (pts.length < 2) return false; return Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].z - pts[0].z) > 0.05; })();
  check('채집 1단계: 자원 노드까지 3D 지면을 걸어서 이동 (상태: 이동 중)', sawToNode && movedOnPath, [...acts].join(','));
  check(`채집 2단계: 노드 도착 후 채집 모션 (상태: 채집 중 · 도구 ${expTool} · ${gres})`, sawGather, JSON.stringify(actLog.find((x) => x.a === 'gather')));
  check(`채집 3단계: 자원(${gres})을 들고 기지로 복귀 (상태: 운반 중 · carrying ${gres})`, sawReturn, JSON.stringify(actLog.find((x) => x.a === 'return')));
  // 자원과 왕복 횟수는 반드시 같은 스냅샷에서 함께 읽는다 (별도 조회는 그 사이 상태 푸시로 어긋남)
  const snap = await page.evaluate(() => { const g = window.__clay.game; const u = g.myUnits.find((u) => u.kind === 'stickman' && u.tcode === 'KR'); return { res: { ...g.me.res }, gather: u && u.gather ? JSON.parse(JSON.stringify(u.gather)) : null }; });
  const mg = st.mini.men.find((x) => x.mine);
  const amt = gnode ? gnode.amount : assigned.gather.amount;
  const expectRes = Math.round((baseRes[gres] + amt * (snap.gather ? snap.gather.trips : 0)) * 100) / 100;
  check(`납품 후에만 자원 적재: ${gres} = ${baseRes[gres]} + ${amt} × 완료 왕복 횟수 (≥2회 왕복)`, !!snap.gather && snap.gather.trips >= 2 && Math.abs(snap.res[gres] - expectRes) < 0.02, JSON.stringify({ res: gres, got: snap.res[gres], expect: expectRes, trips: snap.gather && snap.gather.trips }));
  check('운반 중 표시(carrying) 확인', sawReturn || (mg && mg.gather && mg.gather.carrying === gres));
  await ctxInfo(page, 'after_gather');

  // 채집 중지 → 자원 고정
  await page.evaluate(async (u) => { await window.__clay.assignGather(u, null); await window.__clay.refresh(); }, assigned.id);
  await sleep(600);
  st = await state(page);
  const afterStop = st.me.res;
  await sleep(1400);
  st = await state(page);
  check('채집 중지 → 역할 idle · 가만히 있으면 자원 증가 없음', st.me.res.wood === afterStop.wood && st.me.res.food === afterStop.food && st.me.res.stone === afterStop.stone, JSON.stringify({ before: afterStop, after: st.me.res }));

  // ---- 느린 건설: 기초 거주지 (55초) — 공사 부지·진행률·담당 졸라맨 ----
  let r = await gatherTo(page, 'wood', 45);
  check('석재·목재 모으기(왕복 채집): 목재 45 도달', r.ok, JSON.stringify(r));
  r = await gatherTo(page, 'stone', 22);
  check('석재 22 도달', r.ok, JSON.stringify(r));
  await page.evaluate(() => window.__clay.refresh());
  await page.click('[data-testid="tab-build"]');
  check('건물 메뉴: 19종 카탈로그 · 내 영토(KR) 기본 선택', await page.isVisible('#sheet') && (await page.locator('#sheetBody [data-building]').count()) === 19 && (await page.inputValue('[data-testid="build-terr"]')) === 'KR');
  check('건물 카드에 긴 건설 시간 표시 (기초 거주지 55초)', (await page.textContent('[data-testid="build-shelter"]').then(() => page.locator('#sheetBody [data-building="shelter"]').textContent())).includes('55초'));
  await page.click('[data-testid="build-shelter"]');
  let site = null;
  for (let i = 0; i < 40; i++) { await sleep(250); st = await state(page); if (st.mini.sites.length >= 1) { site = st.mini.sites[0]; break; } }
  check('건설 시작 = 즉시 완공 아님: 공사 중 상태(반투명 골조 + 비계 부지) · 진행률 100% 미만', !!site && site.type === 'shelter' && site.total >= 45 && site.pct < 100, JSON.stringify(site));
  const bldRow = await page.evaluate(() => window.__clay.game.buildings.find((b) => b.type === 'shelter'));
  check('서버 건설 시간 55초 · 남은 시간 표시', !!bldRow && bldRow.status === 'building' && bldRow.total >= 45 && bldRow.remain > 0, JSON.stringify(bldRow && { r: bldRow.remain, t: bldRow.total }));
  // 스크린샷·시야 확보를 위해 시트/정보 카드를 닫는다 (공사는 계속 진행)
  try { await page.click('[data-testid="sheet-close"]', { timeout: 3000 }); } catch (_) {}
  await page.evaluate(() => window.__clay.clearSelection());
  // 공사 부지가 잘 보이도록 카메라를 기지 쪽 기본 시점으로 (시점 초기화 버튼과 같은 동작)
  await page.evaluate(() => { const w = window.__clay.miniWorld; if (w) { w.rig.setPose({ focus: { x: 0.9, z: 0 }, dist: 6.8, az: 0, el: 22 }); w.rig.apply(w.camera); } });
  // 공사 중 3D 진행률·담당 졸라맨을 화면 안에서 빠르게 표본 수집
  let bMan = null, sawProgress = null, shotConstruction = false;
  const tC = Date.now();
  while (Date.now() - tC < 9000) {
    const s = await page.evaluate(() => { const w = window.__clay.miniWorld; if (!w) return null; const ms = w.getState(); const m = ms.men.find((x) => x.mine); return { site: ms.sites[0] || null, act: m ? m.activity : null, bld: m ? m.building : null, label: m ? m.label : '' }; });
    if (s) {
      if (s.bld != null && (s.act === 'build' || s.act === 'walking')) bMan = s;
      if (!s.site) { if (sawProgress) break; }
      else if (s.site.pct > 0 && s.site.pct < 100) {
        if (!sawProgress) sawProgress = s.site;
        if (!shotConstruction && s.site.pct >= 15) {
          await page.screenshot({ path: path.join(SHOTS, 'earth-dominion-v2.1-construction.png') });
          shotConstruction = true; console.log('  shot construction');
        }
      }
    }
    if (sawProgress && bMan && shotConstruction) break;
    await sleep(60);
  }
  check('건설 담당 졸라맨이 공사 부지로 이동해 망치질 (건설 중)', !!bMan, JSON.stringify(bMan));
  check('공사 중 3D 진행률(%)이 0보다 크고 100 미만', !!sawProgress && sawProgress.pct > 0 && sawProgress.pct < 100, JSON.stringify(sawProgress));
  st = await waitBuilding(page, 'shelter', 'done', 30000);
  check('시간이 지나면 기초 거주지 완공 (완공 후 3D 건물로 표시)', !!st, JSON.stringify(st));
  await page.evaluate(() => window.__clay.refresh());
  await sleep(500);
  st = await state(page);
  check('완공 건물이 3차 월드에 3D 클레이 건물로 세워짐', st.mini.buildingsList.some((b) => b.type === 'shelter' && b.status === 'done') && st.mini.sites.length === 0, JSON.stringify(st.mini.buildingsList));
  check('건물 1개만으로는 초보자 보호 유지', (await page.evaluate(() => window.__clay.game.me.protected)) === true);

  // ---- 두 번째 건물: 작업장(80초) → 두 건물 완공 시 보호 해제 ----
  await ensureRes(page, { wood: 50, stone: 40, iron: 20 });
  await page.evaluate(() => window.__clay.refresh());
  await sleep(300);
  if (!(await page.isVisible('#sheet')) || !(await page.isVisible('[data-testid="build-workshop"]'))) {
    if (!(await page.isVisible('#sheet'))) await page.click('[data-testid="tab-build"]');
    else { await page.click('[data-testid="tab-craft"]'); await page.click('[data-testid="tab-build"]'); }
  }
  for (let i = 0; i < 20 && await page.isDisabled('[data-testid="build-workshop"]'); i++) await sleep(300);
  await page.click('[data-testid="build-workshop"]');
  st = await waitBuilding(page, 'workshop', 'building', 6000);
  check('작업장 건설 시작 (80초 · 즉시 완공 아님)', !!st && st.total >= 60 && st.remain > 0, JSON.stringify(st));
  st = await waitBuilding(page, 'workshop', 'done', 35000);
  check('작업장 건설 완료', !!st);
  st = await waitFor(page, (s) => s.me && s.me.protected === false, 10000);
  check('건물 2개 완공 → 초보자 보호 해제 · 배지 숨김', st.me.protected === false && !(await page.isVisible('#chipBadge')));
  await page.click('[data-testid="sheet-close"]');

  // ---- 제작 대기열: 졸라맨 훈련 2명 (40초씩, 두 번째는 대기열) ----
  await ensureRes(page, { food: 50, wood: 20 });
  await page.evaluate(() => window.__clay.refresh());
  await sleep(200);
  await page.click('[data-testid="tab-craft"]');
  check('생산 메뉴: 졸라맨 + 장비 28종 전체 카탈로그 · 제작 시간 표시(40초)', (await page.locator('#sheetBody .item-card[data-item]').count()) === 29 && (await page.textContent('[data-testid="craft-stickman"]')).includes('40초'), await page.textContent('[data-testid="craft-stickman"]'));
  // 두 품목을 연달아 대기열에 넣는다 (두 번째는 첫 품목이 끝나면 시작)
  const queued = await page.evaluate(async () => {
    const token = localStorage.getItem('ed_token');
    const post = async (item) => (await fetch('/api/ed/craft', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-ed-token': token }, body: JSON.stringify({ item }) })).json();
    const c1 = await post('stickman');
    const c2 = await post('stickman');
    return { c1: { ok: c1.ok, err: c1.error, remain: c1.crafting && c1.crafting.remain, queued: c1.queued }, c2: { ok: c2.ok, err: c2.error, remain: c2.crafting && c2.crafting.remain, queued: c2.queued } };
  });
  check('첫 번째 졸라맨 제작 시작 (40초 · 남은 시간 표시)', queued.c1.ok && queued.c1.remain === 40 && queued.c1.queued === 0, JSON.stringify(queued.c1));
  check('제작 큐: 두 번째 품목은 대기열에 쌓임 (queued = 1)', queued.c2.ok && queued.c2.queued === 1, JSON.stringify(queued.c2));
  await page.evaluate(() => window.__clay.refresh());
  let qRows = await page.evaluate(() => window.__clay.game.crafting);
  check('서버 제작 대기열 2줄: 첫 품목 진행 중(남은 시간 < 전체) · 두 번째는 전체 시간 그대로 대기', qRows.length === 2 && qRows[0].remain < qRows[0].total && qRows[1].remain === qRows[1].total && qRows[1].total === 40, JSON.stringify(qRows));
  // 시트가 열려 있으면 다른 탭을 거쳐 생산 탭으로 다시 렌더 (같은 탭 클릭은 닫힘이므로)
  if (!(await page.locator('#sheetBody [data-craft-queue]').count())) {
    if (await page.isVisible('#sheet')) { await page.click('[data-testid="tab-build"]'); }
    await page.click('[data-testid="tab-craft"]');
  }
  await sleep(150);
  const queueUi = await page.locator('#sheetBody [data-craft-queue]').count();
  const sheetTxt = await page.textContent('#sheetBody');
  check('생산 시트에 "제작 중"(남은 시간) + "대기 1번째" 큐 표시', queueUi >= 1 && sheetTxt.includes('대기 1번째') && sheetTxt.includes('남은 시간'), sheetTxt.slice(0, 120));
  let menN = 0;
  for (let i = 0; i < 120; i++) { await sleep(300); menN = await page.evaluate(() => window.__clay.game.myUnits.filter((u) => u.kind === 'stickman').length); if (menN >= 3) break; }
  check('대기열 순서대로 졸라맨 2명 훈련 완료 (유닛 3명)', menN >= 3, 'men=' + menN);
  st = await state(page);
  check('최종 점검: 3차 월드에 가짜 비행기 0 · 가짜 주민 0', st.mini.planes === 0 && st.mini.villagers === 0);
  check('3차 월드에 실제로 지은 거주지·작업장 + 졸라맨 3명만 표시', st.mini.men.length >= 3 && st.mini.buildingsList.filter((b) => b.status === 'done').length >= 2, JSON.stringify(st.mini && { men: st.mini.men.length, b: st.mini.buildingsList.map((b) => b.type + ':' + b.status) }));
  await page.click('[data-testid="sheet-close"]');

  // ---- 축소하기 3→2→1→0 ----
  await page.click('[data-testid="btn-zoomout"]');
  st = await waitIdle(page, 80000);
  check('축소하기 1회: 3차 → 2차 (지역 월드 복귀)', st.stage === 2 && st.world === 'region' && st.lastTransition.from === 3 && st.lastTransition.to === 2, JSON.stringify(st.lastTransition));
  await page.click('[data-testid="btn-zoomout"]');
  st = await waitIdle(page, 80000);
  check('축소하기 2회: 2차 → 1차 (지구본 복귀)', st.stage === 1 && st.world === 'globe' && st.lastTransition.from === 2 && st.lastTransition.to === 1, JSON.stringify(st.lastTransition));
  await page.click('[data-testid="btn-zoomout"]');
  st = await waitIdle(page, 80000);
  check('축소하기 3회: 1차 → 0단계 전체 · 축소하기 비활성', st.stage === 0 && st.world === 'globe' && st.lastTransition.from === 1 && st.lastTransition.to === 0 && await page.isDisabled('[data-testid="btn-zoomout"]'), JSON.stringify(st.lastTransition));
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
  check('모바일도 최고 화질(high) · 지구본 768 세그먼트 (LITE 강하 제거)', st.quality === 'high' && st.segments[0] === 768, JSON.stringify({ q: st.quality, seg: st.segments }));
  check('모바일 네이티브 고해상도: pixelRatio 2 · 백버퍼 780×1688 (선명)', st.renderer && st.renderer.pixelRatio === 2 && st.renderer.w === 780 && st.renderer.h === 1688 && st.renderer.cssW === 390, JSON.stringify(st.renderer));
  check('모바일 초기화: 입장 전 졸라맨 0 · 비행기 0', st.men.length === 0 && st.planes === 0);
  check('모바일 가로 오버플로 없음', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1 && document.body.scrollWidth <= window.innerWidth + 1));
  await page.fill('#joinName', '모바일승훈');
  await page.tap('#joinBtn');
  st = await waitFor(page, (s) => s.joined === true && !!s.me, 25000);
  check('모바일 입장 완료 · 내 졸라맨 1명만', st.joined && st.me.nickname === '모바일승훈' && st.men.length === 1 && st.planes === 0);
  await sleep(600);
  for (const sel of ['[data-testid="step-0"]', '[data-testid="step-1"]', '[data-testid="step-2"]', '[data-testid="step-3"]', '[data-testid="btn-zoomout"]', '[data-testid="tab-char"]', '[data-testid="tab-build"]', '[data-testid="tab-craft"]', '[data-testid="tab-research"]', '[data-testid="tab-military"]', '[data-testid="tab-map"]']) {
    const box = await page.locator(sel).boundingBox();
    check(`모바일 버튼 화면 안 터치 영역 ${sel}`, !!box && box.x >= -1 && box.x + box.width <= 391 && box.y >= 0 && box.y + box.height <= 845 && box.height >= 34, JSON.stringify(box));
  }
  await page.evaluate(() => window.__clay.globe().setAutoRotate(false));
  await sleep(400);
  const seoulM = await page.evaluate(() => { const p = window.__clay.globe().screenOf(37.56, 126.97); return { x: Math.round(p.x), y: Math.round(p.y), z: p.z }; });
  check('모바일 서울(내 영토)이 화면 앞면에 보임', seoulM.z < 1 && seoulM.x > 20 && seoulM.x < 370 && seoulM.y > 100 && seoulM.y < 760, JSON.stringify(seoulM));
  await canvasDoubleTap(page, seoulM.x, seoulM.y);
  st = await waitIdle(page, 60000);
  check('모바일 더블 탭 → 1차 확대', st.stage === 1 && st.world === 'globe' && st.lastTransition && st.lastTransition.via === 'double-tap' && st.lastTransition.from === 0 && st.lastTransition.to === 1, JSON.stringify(st.lastTransition));
  await sleep(300);
  await canvasDoubleTap(page, 195, 422);
  st = await waitIdle(page, 100000);
  check('모바일 더블 탭 → 2차 고해상도 지역 월드 (288 격자)', st.stage === 2 && st.world === 'region' && st.region && st.region.gridN === 288 && st.region.vertices > 80000, JSON.stringify(st.region && { g: st.region.gridN, v: st.region.vertices }));
  check('모바일 2차: 가짜 주민 0 · 가짜 비행기 0 · 내 유닛 1 · 노드 12 · 숲', st.region && st.region.villagers === 0 && st.region.planes === 0 && st.region.men === 1 && st.region.nodes === 12 && st.region.trees >= 300, JSON.stringify(st.region && { v: st.region.villagers, p: st.region.planes, m: st.region.men, n: st.region.nodes, t: st.region.trees }));
  st = await state(page);
  const lp = st.region.probe.land;
  check('모바일 2차 육지 지점 탐색', !!lp, JSON.stringify(lp));
  await canvasDoubleTap(page, lp.x, lp.y);
  st = await waitIdle(page, 100000);
  check('모바일 더블 탭 → 3차 초근접 월드 (320 격자)', st.stage === 3 && st.world === 'mini' && st.mini && st.mini.gridN === 320 && st.mini.vertices > 100000, JSON.stringify(st.mini && { g: st.mini.gridN, v: st.mini.vertices }));
  check('모바일 3차: 내 졸라맨 1명만 · 주민 0 · 비행기 0 · 노드 12 · 나무/바위/잔디', st.mini && st.mini.men.length === 1 && st.mini.men[0].mine && st.mini.villagers === 0 && st.mini.planes === 0 && st.mini.nodes.length === 12 && st.mini.trees >= 20 && st.mini.rocks >= 20 && st.mini.grass >= 150, JSON.stringify(st.mini && { m: st.mini.men.length, n: st.mini.nodes.length, t: st.mini.trees }));
  await sleep(700);
  st = await state(page);
  const myMan = st.mini.men.find((m) => m.mine && m.unitId != null);
  await canvasTap(page, myMan.screen.x, myMan.screen.y);
  st = await waitFor(page, (s) => s.mini && s.mini.selectedUnit === myMan.unitId, 8000);
  check('모바일 졸라맨 탭 → 선택 · 조이스틱 화면 안 표시', st.mini.selectedUnit === myMan.unitId && await page.isVisible('#joystick'));
  const jbox = await page.locator('#joystick').boundingBox();
  check('모바일 조이스틱 화면 안', jbox.x >= 0 && jbox.x + jbox.width <= 391 && jbox.y >= 0 && jbox.y + jbox.height <= 845, JSON.stringify(jbox));
  await sleep(400);
  await page.screenshot({ path: path.join(SHOTS, 'earth-dominion-v2.1-mobile.png') });
  console.log('  shot mobile step3');

  // ---- 모바일 자원 노드 탭 → 채집 지시 → 왕복 채집 ----
  await page.evaluate(() => window.__clay.clearSelection());
  await sleep(300);
  // 화면 안에 보이는 노드가 없으면 카메라를 노드로 이동(테스트 보조) 후 실제 터치
  let visNode = await page.evaluate(() => {
    const ns = window.__clay.getState().mini.nodes.filter((n) => n.screen.x > 30 && n.screen.x < 360 && n.screen.y > 150 && n.screen.y < 560);
    return ns.length ? { id: ns[0].id, res: ns[0].res, x: ns[0].screen.x, y: ns[0].screen.y } : null;
  });
  if (!visNode) {
    await page.evaluate(() => {
      const w = window.__clay.miniWorld; const n = w.nodes.find((x) => x.res === 'wood');
      w.rig.setPose({ focus: { x: n.lx, z: n.lz }, dist: 9.2, az: 0, el: 18 }); w.rig.tween = null; w.rig.apply(w.camera);
    });
    await sleep(400);
    visNode = await page.evaluate(() => { const n = window.__clay.getState().mini.nodes.find((x) => x.res === 'wood'); return { id: n.id, res: n.res, x: n.screen.x, y: n.screen.y }; });
  }
  await canvasTap(page, visNode.x, visNode.y);
  await sleep(500);
  let mk = await page.textContent('#infoKicker');
  let mPicked = mk.includes('채집 자원 노드');
  if (!mPicked) { await canvasTap(page, visNode.x, visNode.y + 24); await sleep(400); mk = await page.textContent('#infoKicker'); mPicked = mk.includes('채집 자원 노드'); }
  const gb = await page.locator('#btnGather').boundingBox();
  check('모바일 자원 노드 탭 → 노드 카드 · 채집 버튼 화면 안', mPicked && await page.isVisible('#btnGather') && gb && gb.x >= 0 && gb.x + gb.width <= 391 && gb.y + gb.height <= 845, mk + ' / ' + JSON.stringify(gb));
  const baseResM = await page.evaluate(() => ({ ...window.__clay.game.me.res }));
  await page.tap('#btnGather');
  let mAssigned = null;
  for (let i = 0; i < 30; i++) { await sleep(250); mAssigned = await page.evaluate(() => { const u = window.__clay.game.myUnits.find((x) => x.kind === 'stickman'); return u && u.gather ? JSON.parse(JSON.stringify(u)) : null; }); if (mAssigned) break; }
  check('모바일 채집 지시 → 역할 gather·노드 배정·정보 카드에 상태 표시', !!mAssigned && mAssigned.role === 'gather' && await page.isVisible('#statusBox'), JSON.stringify(mAssigned && mAssigned.gather));
  const gInfo = await page.evaluate((nid) => { const n = window.__clay.miniWorld.nodes.find((x) => x.id === nid); return n ? { res: n.res, kind: n.kind, amount: n.amount } : null; }, mAssigned && mAssigned.gather.nodeId);
  const gresM = gInfo ? gInfo.res : 'wood';
  const targetM = baseResM[gresM] + (gInfo ? gInfo.amount : 8);
  let mShot = false;
  for (let i = 0; i < 150; i++) {
    await sleep(200);
    st = await state(page);
    const m = st.mini.men.find((x) => x.mine);
    if (!mShot && m && (m.activity === 'gather' || m.activity === 'return')) {
      await page.screenshot({ path: path.join(SHOTS, 'earth-dominion-v2.1-mobile-gathering.png') });
      mShot = true; console.log('  shot mobile gathering');
    }
    if (m && m.gather && m.gather.trips >= 1 && st.me.res[gresM] >= targetM - 0.01) break;
  }
  const mNow = await page.evaluate(() => { const g = window.__clay.game; const u = g.myUnits.find((x) => x.kind === 'stickman' && x.tcode === 'KR'); return { res: g.me.res, g: u ? JSON.parse(JSON.stringify(u.gather)) : null }; });
  const expectM = gInfo ? Math.round((baseResM[gresM] + gInfo.amount * (mNow.g ? mNow.g.trips : 0)) * 100) / 100 : targetM;
  check(`모바일 왕복 채집 → 기지 납품 후 자원 증가 (${gresM} = ${baseResM[gresM]} + ${gInfo ? gInfo.amount : 8} × 왕복)`, !!mNow.g && mNow.g.trips >= 1 && Math.abs(mNow.res[gresM] - expectM) < 0.02, JSON.stringify({ res: mNow.res[gresM], expect: expectM, trips: mNow.g && mNow.g.trips }));
  const statusTxt = await page.textContent('#manStatus');
  check('모바일 정보 카드 상태 줄 표시 (이동 중/채집 중/운반 중)', /이동 중|채집 중|운반 중/.test(statusTxt), statusTxt);
  await page.evaluate(async (u) => { await window.__clay.assignGather(u, null); await window.__clay.refresh(); }, mAssigned.id);
  await sleep(400);
  await page.tap('[data-testid="sheet-close"]').catch(() => {});
  await page.evaluate(() => window.__clay.clearSelection());

  // ---- 축소하기 3→2→1→0 (모바일) ----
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
