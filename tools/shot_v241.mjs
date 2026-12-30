// v2.4.1 검증 스크린샷 + 동작 확인 (격리 스키마, 프로덕션 DB 미변경)
// - 계정 저장 모달(모바일 390×844) · 로그인 탭(입장 화면) · 미점령 석탄 구역 3차 자원 노드
// - UI 회원가입(현재 게스트 유지) → 다른 세션 로그인 → 로그아웃 → 새로 시작 needLogin 자동 전환
// - 군사 파견 체크박스: 기본 미체크 · 선택 유지 · 0명일 때 파견 차단
import { chromium } from '/workspace/.tools/pw/node_modules/playwright-core/index.mjs';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';

const ROOT = '/workspace/clay-earth-war';
const EXE = '/workspace/.tools/pw/browsers/chromium_headless_shell-1148/chrome-linux/headless_shell';
const DB_URL = process.env.CLAY_NEON_DATABASE_URL || process.env.DATABASE_URL || '';
const SCHEMA = 'clay_shot_' + crypto.randomBytes(4).toString('hex');
const PORT = 4391;
const BASE = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const srv = spawn(process.execPath, ['server.js'], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: DB_URL, DB_DRIVER: 'neon', PGSCHEMA: SCHEMA },
  stdio: ['ignore', 'pipe', 'pipe']
});
let srvLog = '';
srv.stdout.on('data', (d) => { srvLog += d; });
srv.stderr.on('data', (d) => { srvLog += d; });
let up = false;
for (let i = 0; i < 100; i++) { try { const r = await fetch(BASE + '/api/health'); if (r.ok && (await r.json()).db.connected) { up = true; break; } } catch (_) {} await sleep(300); }
if (!up) { console.error('server failed', srvLog.slice(0, 500)); process.exit(1); }

const jpost = async (p, body) => (await fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })).json();
const jget = async (p) => (await fetch(BASE + p)).json();

const jr = await jpost('/api/ed/join', { nickname: '승훈' });
if (!jr.ok) { console.error('join failed', jr); process.exit(1); }
const token = jr.token, pid = jr.pid;
const stBefore = await jget('/api/ed/state?token=' + token);

const browser = await chromium.launch({
  executablePath: EXE, headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu-watchdog', '--enable-unsafe-swiftshader', '--disable-gpu-process-crash-limit', '--use-angle=swiftshader', '--ignore-gpu-blocklist']
});
const allErrors = [];
const expectedHttp400 = []; // 의도적 실패 검증(needLogin 가입 차단 · 미점령 노드 채집 거부)의 정상 400 응답
function wireErrors(page, tag) {
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/VALIDATE_STATUS false/.test(t) && /Program Info Log:\s*$/.test(t)) return;
    if (/Failed to load resource: the server responded with a status of 400/.test(t)) { expectedHttp400.push(tag + ': ' + t.slice(0, 120)); return; }
    allErrors.push(tag + ' console: ' + t.slice(0, 300));
  });
  page.on('pageerror', (e) => allErrors.push(tag + ' pageerror: ' + (e.message || '').slice(0, 300)));
}
async function openPage(ctxOpts, { withToken = true, tag = 'page' } = {}) {
  const ctx = await browser.newContext(ctxOpts);
  if (withToken) await ctx.addInitScript((tok) => { try { localStorage.setItem('ed_token', tok); } catch (_) {} }, token);
  const page = await ctx.newPage();
  wireErrors(page, tag);
  await page.goto(`${BASE}/?q=high`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__clayReady === true, null, { timeout: 180000 });
  if (withToken) await page.waitForFunction(() => window.__clay && window.__clay.game && window.__clay.game.me, null, { timeout: 60000 });
  return { ctx, page };
}

const out = {};

// ===========================================================================
// 1) 모바일 390×844 · 인게임 '계정 저장' 모달
// ===========================================================================
const { ctx: mctx, page: mpage } = await openPage({
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36'
}, { tag: 'mobile' });
await mpage.evaluate(() => window.__clay.globe().setAutoRotate(false));

out.hud = await mpage.evaluate(() => {
  const box = (sel) => { const el = document.querySelector(sel); if (!el || el.hidden) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
  const b = box('.brand'), chip = box('#playerChip'), acct = box('#acctBtn'), status = box('#status');
  return { vw: innerWidth, brand: b, chip, acct, status, acctLabel: document.querySelector('#acctBtnLabel').textContent, acctRegistered: document.querySelector('#acctBtn').dataset.registered,
    overlapBrandChip: b && chip ? b.right > chip.x : null, overlapChipAcct: chip && acct ? chip.right > acct.x : null, acctClipped: acct ? acct.right > innerWidth : null };
});

await mpage.click('#acctBtn');
await mpage.waitForFunction(() => document.querySelector('#acctOverlay').hidden === false, null, { timeout: 5000 });
await sleep(350);
out.registerModal = await mpage.evaluate(() => {
  const box = (sel) => { const el = document.querySelector(sel); if (!el || el.hidden) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
  const ob = box('.acct-box');
  return {
    title: document.querySelector('#acctTitle').textContent,
    desc: document.querySelector('#acctRegisterPane .acct-desc').textContent,
    prefilledName: document.querySelector('#acctName').value,
    pwType: document.querySelector('#acctPw').type, pw2Type: document.querySelector('#acctPw2').type,
    paneHidden: document.querySelector('#acctRegisterPane').hidden, doneHidden: document.querySelector('#acctDonePane').hidden,
    box: ob, vw: innerWidth, vh: innerHeight, clipped: ob ? (ob.x < 0 || ob.y < 0 || ob.right > innerWidth || ob.bottom > innerHeight) : null,
    saveLabel: document.querySelector('#acctSaveBtn').textContent
  };
});
await mpage.screenshot({ path: '/workspace/downloads/earth-dominion-v2.4.1-register.png' });

// 모달에서 실제로 비밀번호 등록 → pid/token/영토/자원 그대로인지 확인
await mpage.fill('#acctPw', '1234');
await mpage.fill('#acctPw2', '1234');
await mpage.click('#acctSaveBtn');
await mpage.waitForFunction(() => document.querySelector('#acctDonePane').hidden === false, null, { timeout: 15000 });
await sleep(400);
out.afterRegister = await mpage.evaluate(() => ({
  doneName: document.querySelector('#acctDoneName').textContent,
  statusBadge: document.querySelector('.acct-status-badge').textContent.trim(),
  acctLabel: document.querySelector('#acctBtnLabel').textContent,
  acctSaved: document.querySelector('#acctBtn').classList.contains('saved'),
  meRegistered: window.__clay.game.me.registered, pid: window.__clay.game.me.pid
}));
const stAfter = await jget('/api/ed/state?token=' + token);
out.preserved = {
  tokenSame: stAfter.me.pid === pid && (await jget('/api/ed/state?token=' + token)).ok,
  pidSame: stAfter.me.pid === pid,
  registered: stAfter.me.registered,
  resSame: JSON.stringify(stAfter.me.res) === JSON.stringify(stBefore.me.res),
  terrSame: JSON.stringify(stAfter.territories.filter((t) => t.mine).map((t) => t.code).sort()) === JSON.stringify(stBefore.territories.filter((t) => t.mine).map((t) => t.code).sort()),
  unitsSame: JSON.stringify(stAfter.myUnits.map((u) => u.id).sort()) === JSON.stringify(stBefore.myUnits.map((u) => u.id).sort()),
  nickname: stAfter.me.nickname
};
// 모달 닫기
await mpage.click('#acctClose');
await mpage.waitForFunction(() => document.querySelector('#acctOverlay').hidden === true);
await mctx.close();

// ===========================================================================
// 2) 입장 화면 '로그인' 탭 · 다른 세션에서 UI 로그인 · 로그아웃 · needLogin 자동 전환
// ===========================================================================
const { ctx: lctx, page: lpage } = await openPage({
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36'
}, { withToken: false, tag: 'login' });
out.joinOverlayVisible = await lpage.evaluate(() => document.querySelector('#joinOverlay').hidden === false);
await lpage.click('#joinTabLogin');
await lpage.waitForFunction(() => document.querySelector('#joinLoginPane').hidden === false);
await sleep(300);
out.loginTab = await lpage.evaluate(() => ({
  tab: window.__clay.joinTab(),
  newPaneHidden: document.querySelector('#joinNewPane').hidden, loginPaneHidden: document.querySelector('#joinLoginPane').hidden,
  selected: document.querySelector('#joinTabLogin').getAttribute('aria-selected')
}));
await lpage.screenshot({ path: '/workspace/downloads/earth-dominion-v2.4.1-login.png' });

// UI 로그인 → 같은 계정 복원
await lpage.fill('#loginName', '승훈');
await lpage.fill('#loginPw', '1234');
await lpage.click('#loginBtn');
await lpage.waitForFunction(() => document.querySelector('#joinOverlay').hidden === true && window.__clay && window.__clay.game && window.__clay.game.me, null, { timeout: 20000 });
await sleep(500);
out.uiLogin = await lpage.evaluate((origPid) => ({
  joined: window.__clay.joined, pid: window.__clay.game.me.pid, pidSame: window.__clay.game.me.pid === origPid,
  registered: window.__clay.game.me.registered, nickname: window.__clay.game.me.nickname,
  storedToken: localStorage.getItem('ed_token')
}), pid);
out.uiLogin.tokenSame = out.uiLogin.storedToken === token;
out.uiLogin.resSame = await lpage.evaluate(() => JSON.stringify(window.__clay.game.me.res)) === JSON.stringify(stBefore.me.res);

// 로그아웃 (모달 → 확인)
await lpage.click('#acctBtn');
await lpage.waitForFunction(() => document.querySelector('#acctOverlay').hidden === false);
await lpage.click('#acctLogoutBtn');
await lpage.waitForFunction(() => document.querySelector('#acctConfirm').hidden === false);
await lpage.click('#acctLogoutYes');
await lpage.waitForFunction(() => document.querySelector('#joinOverlay').hidden === false);
await sleep(300);
out.logout = await lpage.evaluate(() => ({
  joinVisible: document.querySelector('#joinOverlay').hidden === false,
  tab: window.__clay.joinTab(),
  loginName: document.querySelector('#loginName').value,
  tokenCleared: localStorage.getItem('ed_token') == null,
  gameStateNull: window.__clay.game == null
}));

// '새로 시작'에서 등록된 닉네임 → needLogin → 로그인 탭 자동 전환
await lpage.click('#joinTabNew');
await lpage.waitForFunction(() => document.querySelector('#joinNewPane').hidden === false);
await lpage.fill('#joinName', '승훈');
await lpage.click('#joinBtn');
await lpage.waitForFunction(() => window.__clay.joinTab() === 'login', null, { timeout: 10000 });
await sleep(200);
out.needLogin = await lpage.evaluate(() => ({
  tab: window.__clay.joinTab(),
  loginNamePrefilled: document.querySelector('#loginName').value,
  err: document.querySelector('#joinErr').textContent,
  loginPaneVisible: document.querySelector('#joinLoginPane').hidden === false
}));
await lctx.close();

// ===========================================================================
// 3) 데스크톱: 군사 탭 파견 체크박스(기본 미체크·유지·0명 차단) + 미점령 석탄 구역 3차 노드
// ===========================================================================
const { ctx: dctx, page: dpage } = await openPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }, { tag: 'desktop' });
await dpage.evaluate(() => window.__clay.globe().setAutoRotate(false));

// --- 군사 탭 체크박스 ---
await dpage.evaluate(() => window.__clay.openSheet('military'));
await sleep(400);
out.military0 = await dpage.evaluate(() => {
  const cbs = [...document.querySelectorAll('#sheetBody [data-act="mil-unit"]')];
  return {
    sheetOpen: !document.querySelector('#sheet').hidden, tab: window.__clay.getState().sheet.tab,
    checkboxes: cbs.length, checkedCount: cbs.filter((c) => c.checked).length,
    selCount: (document.getElementById('milSelCount') || {}).textContent,
    labels: cbs.map((c) => c.parentElement.textContent.trim()),
    movementsBefore: (window.__clay.game.movements || []).length
  };
});
// 0명 선택 상태에서 파견 시도 → 토스트로 안내 + 이동 생성 없음
await dpage.click('#sheetBody [data-testid="mil-go"]');
await sleep(500);
out.militaryNoSelect = await dpage.evaluate(() => ({
  toast: document.querySelector('#toast').hidden ? null : document.querySelector('#toast').textContent,
  movementsAfter: (window.__clay.game.movements || []).length
}));
// 1명 체크 → 대상 변경(재렌더) → 체크 유지 확인
const milCheck = await dpage.evaluate(() => {
  const cb = document.querySelector('#sheetBody [data-act="mil-unit"]');
  if (!cb) return null;
  cb.click();
  const sel = document.querySelector('#sheetBody [data-act="mil-target"]');
  const opts = [...sel.options].map((o) => o.value);
  sel.value = opts[1] || opts[0];
  sel.dispatchEvent(new Event('change', { bubbles: true }));
  return { clicked: cb.value, value: sel.value };
});
await sleep(500);
out.militaryAfterTargetChange = await dpage.evaluate((clickedId) => {
  const cbs = [...document.querySelectorAll('#sheetBody [data-act="mil-unit"]')];
  const cb = cbs.find((c) => c.value === String(clickedId));
  return { checkboxes: cbs.length, checked: cbs.filter((c) => c.checked).map((c) => c.value), stillChecked: cb ? cb.checked : null, selCount: (document.getElementById('milSelCount') || {}).textContent };
}, milCheck ? milCheck.clicked : null);
await dpage.evaluate(() => window.__clay.closeSheet());
await sleep(200);

// --- 미점령 석탄 구역 3차 ---
const coalTarget = await dpage.evaluate(() => {
  const st = window.__clay.game;
  const home = st.territories.find((t) => t.mine);
  const d2 = (a, b) => { const dlat = a.lat - b.lat; const dlng = ((a.lng - b.lng + 540) % 360) - 180; return dlat * dlat + dlng * dlng; };
  const zones = st.territories.filter((t) => !t.owner && t.resources.includes('coal') && (t.nodes || []).some((n) => n.res === 'coal'));
  // 나무가 드문 산악·설원 구역을 우선(석탄 광맥이 가림 없이 잘 보이도록), 그 안에서 본진과 가까운 순
  const clear = zones.filter((t) => t.biome === 'mountain' || t.biome === 'tundra');
  const pool = clear.length ? clear : zones;
  pool.sort((a, b) => d2(a, home) - d2(b, home));
  const t = pool[0];
  return t ? { code: t.code, name: t.name, lat: t.lat, lng: t.lng, biome: t.biome, coalNodes: t.nodes.filter((n) => n.res === 'coal').map((n) => n.id) } : null;
});
out.coalTarget = coalTarget;
if (coalTarget) {
  await dpage.evaluate(([lat, lng]) => window.__clay.goToStage(3, lat, lng, { reanchor: true }), [coalTarget.lat, coalTarget.lng]);
  for (let i = 0; i < 120; i++) {
    await sleep(500);
    const ok = await dpage.evaluate((code) => { const c = window.__clay; const st = c.getState(); return !c.busy && st.stage === 3 && st.mini && st.mini.anchorCode === code; }, coalTarget.code);
    if (ok) break;
  }
  await dpage.evaluate(() => { try { window.__clay.clearSelection(); } catch (_) {} });
  await sleep(300);
  // 카메라를 석탄 노드 앞으로 직접 이동시켜 3D 광맥 + '석탄' 라벨을 화면 중앙에 담는다
  out.coalPose = await dpage.evaluate(() => {
    const c = window.__clay;
    const mw = c.miniWorld;
    const coal = (mw.nodes || []).filter((n) => n.res === 'coal').sort((a, b) => (Math.abs(a.lx) + Math.abs(a.lz)) - (Math.abs(b.lx) + Math.abs(b.lz)))[0];
    if (!coal) return null;
    mw.rig.setPose({ focus: { x: coal.lx, z: coal.lz }, dist: 5.6, az: 40, el: 26 });
    mw.rig.apply(mw.camera);
    return { id: coal.id, lx: coal.lx, lz: coal.lz, focus: { ...mw.rig.focus }, dist: mw.rig.dist, az: mw.rig.az, el: mw.rig.el };
  });
  await sleep(1100);
  out.coalPoseAfter = await dpage.evaluate(() => {
    const mw = window.__clay.miniWorld;
    return { focus: { ...mw.rig.focus }, dist: mw.rig.dist, az: mw.rig.az, el: mw.rig.el, tween: !!mw.rig.tween };
  });
  out.coalMini = await dpage.evaluate((code) => {
    const c = window.__clay;
    const st = c.getState();
    // 미니 월드 노드 목록(내부 스냅샷)에서 석탄 노드 개수·라벨 확인
    const mw = c.miniWorld;
    const nodeList = mw && mw.getState ? mw.getState().nodes : [];
    const coalNodes = (mw && mw.nodes ? mw.nodes : []).filter((n) => n.res === 'coal');
    return {
      stage: st.stage, world: st.world, anchorCode: st.mini && st.mini.anchorCode, anchor: st.mini && st.mini.anchor,
      overlayNodes: nodeList, coalNodeCount: coalNodes.length,
      coalLabels: coalNodes.slice(0, 4).map((n) => ({ id: n.id, tcode: n.tcode, label: n.labelText })),
      firstCoalId: coalNodes[0] ? coalNodes[0].id : null,
      owner: (c.game.territories.find((t) => t.code === code) || {}).owner || null
    };
  }, coalTarget.code);
  await dpage.screenshot({ path: '/workspace/downloads/earth-dominion-v2.4.1-coal-3d.png' });

  // 미점령 노드 탭 → 정보 카드: 소유 표시 '미점령 — 점령 후 채집 가능' + 채집 버튼 숨김
  if (out.coalMini.firstCoalId) {
    out.coalNodeTap = await dpage.evaluate((nodeId) => {
      const c = window.__clay;
      c.selectNode(nodeId);
      return {
        title: document.querySelector('#infoTitle').textContent,
        ownerNote: (document.querySelector('[data-testid="node-owner"]') || {}).textContent,
        gatherHidden: document.querySelector('#btnGather').hidden,
        foot: document.querySelector('#infoFoot').textContent
      };
    }, out.coalMini.firstCoalId);
    // 서버도 미점령 구역 노드 채집을 거절하는지 (직접 API)
    out.coalGatherApi = await dpage.evaluate(async (nodeId) => {
      const tok = localStorage.getItem('ed_token');
      const u = window.__clay.game.myUnits.find((x) => x.kind === 'stickman' && x.tcode && x.tcode !== '__moving__');
      const r = await (await fetch('/api/ed/gather', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-ed-token': tok }, body: JSON.stringify({ unitId: u.id, nodeId }) })).json();
      return { ok: r.ok, error: r.error };
    }, out.coalMini.firstCoalId);
  }
}
await dctx.close();

out.consoleErrors = allErrors;
out.expectedHttp400 = expectedHttp400;
console.log('RESULT ' + JSON.stringify(out, null, 1));

await browser.close();
srv.kill('SIGKILL');
try {
  const { Pool, neonConfig } = await import('/workspace/clay-earth-war/node_modules/@neondatabase/serverless/index.mjs');
  const ws = (await import('/workspace/clay-earth-war/node_modules/ws/wrapper.mjs')).default;
  neonConfig.webSocketConstructor = ws.WebSocket || ws;
  const u = new URL(DB_URL); u.searchParams.delete('channel_binding'); u.searchParams.delete('sslmode');
  const pool = new Pool({ connectionString: u.toString() });
  await pool.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await pool.end();
  console.log('schema dropped', SCHEMA);
} catch (e) { console.log('drop skip', e.message); }
process.exit(allErrors.length ? 2 : 0);
