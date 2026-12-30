// EARTH DOMINION v2.6.0 — 3D 장거리 미사일 검증 스크린샷 (격리 스키마 · 프로덕션 DB 미변경)
// 모바일 390×844:
//  1) [생산] → 미사일 탭: 단거리·장거리 미사일 카드/제작 버튼/보유 발수  → downloads/earth-dominion-v2.6-missile-craft.png
//  2) HUD [미사일 발사] → 목표 구역 지정: 빨간 강조 + 발사 바(거리/사거리/비행시간/전환) → downloads/earth-dominion-v2.6-missile-pick.png
//  3) 발사! → 3D 지구본 아크 궤적 + 로켓 + 연기 꼬리 → downloads/earth-dominion-v2.6-missile-flight.png
//  4) 착탄 → 불덩이 + 충격파 고리 폭발 → downloads/earth-dominion-v2.6-missile-impact.png
import { chromium } from '/workspace/.tools/pw/node_modules/playwright-core/index.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import crypto from 'node:crypto';

const ROOT = '/workspace/clay-earth-war';
const EXE = '/workspace/.tools/pw/browsers/chromium_headless_shell-1148/chrome-linux/headless_shell';
const DB_URL = process.env.CLAY_NEON_DATABASE_URL || process.env.DATABASE_URL || '';
const SCHEMA = 'clay_v260_' + crypto.randomBytes(4).toString('hex');
const PORT = 4396;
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

const { Pool, neonConfig } = await import('@neondatabase/serverless');
const ws = (await import('ws')).default;
neonConfig.webSocketConstructor = ws.WebSocket || ws;
const u = new URL(DB_URL); u.searchParams.delete('channel_binding'); u.searchParams.delete('sslmode');
const db = new Pool({ connectionString: u.toString() });
const tbl = (n) => `"${SCHEMA}".${n}`;

const jrA = await jpost('/api/ed/join', { nickname: '승훈' });
if (!jrA.ok) { console.error('join A failed', jrA); process.exit(1); }
const jrB = await jpost('/api/ed/join', { nickname: '라이벌' });
if (!jrB.ok) { console.error('join B failed', jrB); process.exit(1); }
const tokenA = jrA.token, tokenB = jrB.token, pidA = jrA.pid, pidB = jrB.pid;
const stA0 = await jget('/api/ed/state?token=' + tokenA);
const stB0 = await jget('/api/ed/state?token=' + tokenB);
const HOME = stA0.territories.find((t) => t.mine).code;
const homeT = stA0.territories.find((t) => t.code === HOME);
const m2home = stB0.territories.find((t) => t.mine).code;
function havKm(a, b) { const R = 6371, toR = Math.PI / 180; const dLat = (b.lat - a.lat) * toR, dLng = (b.lng - a.lng) * toR; const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLng / 2) ** 2; return 2 * R * Math.asin(Math.min(1, Math.sqrt(h))); }
// 장거리 미사일용: 본진에서 3,500km 초과 ~ 7,000km 이하인 미점령 구역 (높은 아크 궤적이 잘 보이는 거리)
const farCand = stA0.territories.filter((t) => !t.owner && t.code !== HOME && t.code !== m2home)
  .map((t) => ({ t, d: havKm(homeT, t) })).filter((x) => x.d > 3800 && x.d < 7200).sort((a, b) => Math.abs(a.d - 5200) - Math.abs(b.d - 5200));
const NEAR = farCand[0].t.code;
const nearT = stA0.territories.find((t) => t.code === NEAR);
console.log('· target', NEAR, Math.round(havKm(homeT, nearT)) + 'km from', HOME);

// 격리 스키마 준비: A = 미사일 기지 완공 + 미사일 보유 + 자원 · B = 보호 해제 + 인접 구역(NEAR) 소유 + 유닛 4기
await db.query(`INSERT INTO ${tbl('ed_buildings')} (pid, tcode, type, x, z, rot, status, remain, total) VALUES ($1,$2,'missile_base',3.6,-3.6,0,'done',0,240)`, [pidA, HOME]);
// 서버 주기 틱(tickAll)이 옛 행을 뒤늦게 되쓰는 경쟁을 피하려고: 적용 → 상태 1회 조회(틱 직렬화) → 다시 적용
const SEED_RES = JSON.stringify({ iron: 420, copper: 160, coal: 180, gold: 60, stone: 300, wood: 300, food: 260, oil: 140, rare: 60 });
const SEED_INV = JSON.stringify({ short_missile: 2, long_missile: 1 });
const seedA = () => db.query(`UPDATE ${tbl('ed_players')} SET res=$2, inventory=$3 WHERE pid=$1`, [pidA, SEED_RES, SEED_INV]);
await seedA();
await jget('/api/ed/state?token=' + tokenA);
await seedA();
{
  const chk = await jget('/api/ed/state?token=' + tokenA);
  if ((chk.me.inventory.short_missile || 0) < 2) { await seedA(); await jget('/api/ed/state?token=' + tokenA); }
}
await db.query(`UPDATE ${tbl('ed_territories')} SET owner_pid=NULL WHERE code=$1`, [m2home]);
await db.query(`UPDATE ${tbl('ed_territories')} SET owner_pid=$2, claimed_at=NOW() WHERE code=$1`, [NEAR, pidB]);
await db.query(`UPDATE ${tbl('ed_players')} SET protected=FALSE WHERE pid=$1`, [pidB]);
// B 구역에 완공 건물 2개 → 서버 틱(tickInner)의 초보자 보호 해제 규칙과 일관 (보호 플래그 되돌림 경쟁 방지)
await db.query(`INSERT INTO ${tbl('ed_buildings')} (pid, tcode, type, x, z, rot, status, remain, total) VALUES ($1,$2,'shelter',-3.5,-3.5,0,'done',0,55), ($1,$2,'warehouse',3.5,3.5,0,'done',0,60)`, [pidB, NEAR]);
await db.query(`UPDATE ${tbl('ed_units')} SET tcode=$1 WHERE pid=$2`, [NEAR, pidB]);
for (let i = 0; i < 3; i++) await db.query(`INSERT INTO ${tbl('ed_units')} (pid, tcode, kind, name, role, equip, x, z) VALUES ($1,$2,'stickman','표적 인간','idle','{}'::jsonb,$3,0)`, [pidB, NEAR, -1.2 + i * 0.5]);

process.on('unhandledRejection', (e) => { console.error('UNHANDLED', e && e.stack || e); process.exit(2); });
process.on('uncaughtException', (e) => { console.error('UNCAUGHT', e && e.stack || e); process.exit(2); });

const browser = await chromium.launch({
  executablePath: EXE, headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu-watchdog', '--enable-unsafe-swiftshader', '--disable-gpu-process-crash-limit', '--use-angle=swiftshader', '--ignore-gpu-blocklist']
});
const allErrors = [];
const MOBILE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36' };
const ctx = await browser.newContext(MOBILE);
await ctx.addInitScript((tok) => { try { localStorage.setItem('ed_token', tok); } catch (_) {} }, tokenA);
const page = await ctx.newPage();
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  const t = m.text();
  if (/VALIDATE_STATUS false/.test(t) && /Program Info Log:\s*$/.test(t)) return;
  allErrors.push('console: ' + t.slice(0, 300));
});
page.on('pageerror', (e) => allErrors.push('pageerror: ' + (e.message || '').slice(0, 300)));
await page.goto(`${BASE}/?q=high`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__clayReady === true, null, { timeout: 180000 });
await page.waitForFunction(() => window.__clay && window.__clay.game && window.__clay.game.me, null, { timeout: 60000 });
await page.evaluate(() => { try { window.__clay.globe().setAutoRotate(false); } catch (_) {} });
await sleep(600);
const st = () => page.evaluate(() => window.__clay.getState());
const jsClick = (sel) => page.evaluate((s) => { const el = document.querySelector(s); if (!el) throw new Error('no element ' + s); el.click(); }, sel);
async function waitFor(fn, timeout = 30000, arg) { try { await page.waitForFunction(fn, arg, { timeout, polling: 100 }); return true; } catch (_) { return false; } }

// 1) HUD 미사일 발사 버튼 (보유 3발)
const hud0 = await page.evaluate(() => { const b = document.querySelector('#missileBtn'); return b && !b.hidden ? b.textContent.trim() : null; });
check('HUD [미사일 발사 (3)] 버튼 표시', hud0 && /미사일 발사/.test(hud0) && /3/.test(hud0), hud0);

// 2) [생산] → 미사일 탭 스크린샷
await jsClick('[data-testid="tab-craft"]');
await waitFor(() => !document.querySelector('#sheet').hidden && !!document.querySelector('[data-testid="sub-craft-missile"]'), 8000);
await sleep(250);
await jsClick('[data-testid="sub-craft-missile"]');
await sleep(500);
const craft = await page.evaluate(() => ({
  cards: [...document.querySelectorAll('#sheetBody .item-card[data-item]')].map((c) => ({ id: c.dataset.item, text: c.textContent.replace(/\s+/g, ' ').trim().slice(0, 200), btnDisabled: c.querySelector('button')?.disabled, btnText: c.querySelector('button')?.textContent })),
  subtabs: [...document.querySelectorAll('#sheetBody .subtab')].map((b) => b.textContent.trim())
}));
check('생산 → 미사일 탭: 단거리·장거리 미사일 2종 카드 + 보유 2발/1발 + 제작 버튼 활성', craft.cards.length === 2 && craft.cards.some((c) => c.id === 'short_missile' && /보유 2발/.test(c.text) && !c.btnDisabled && /사거리 3,500km/.test(c.text)) && craft.cards.some((c) => c.id === 'long_missile' && /보유 1발/.test(c.text) && !c.btnDisabled && /사거리 20,000km/.test(c.text)), JSON.stringify(craft.cards));
await page.screenshot({ path: '/workspace/downloads/earth-dominion-v2.6-missile-craft.png' });
console.log('· shot craft');

// 3) 제작 버튼 → 단거리 미사일 1발 대기열 등록
await jsClick('[data-testid="craft-short_missile"]');
await waitFor(() => document.querySelector('[data-crafting]')?.textContent?.includes('단거리 미사일'), 20000);
await sleep(250);
const craftRow = await page.evaluate(() => ({ row: document.querySelector('[data-crafting]')?.textContent?.replace(/\s+/g, ' ').trim() || null, toast: document.querySelector('#toast')?.textContent || '' }));
check('단거리 미사일 제작 대기열 등록 (65초)', /단거리 미사일/.test(craftRow.row || '') && /제작 중/.test(craftRow.row || '') && /65초|1분/.test(craftRow.row || ''), JSON.stringify(craftRow));
await jsClick('[data-testid="sheet-close"]');
await sleep(300);

// 4) HUD [미사일 발사] 클릭 → 목표 구역 고르기 모드 (배너 + 지구본)
await jsClick('#missileBtn');
await waitFor(() => window.__clay.getState().missilePick && window.__clay.getState().missilePick.active, 8000);
// 카메라를 발사 기지→목표 중간으로
await page.evaluate(({ la, lo }) => { const g = window.__clay.globe(); g.setView(la, lo, g.fitDistance() * 0.98, { animate: false }); }, { la: (homeT.lat + nearT.lat) / 2, lo: (homeT.lng + nearT.lng) / 2 });
await sleep(500);
const pick0 = await st();
check('HUD [미사일 발사] → missilePickMode: 상단 배너 + 자동회전 해제', pick0.missilePick && pick0.missilePick.active && pick0.missilePick.banner === '미사일 목표 구역 탭 (단거리/장거리 선택)' && pick0.autoRotate === false, JSON.stringify(pick0.missilePick));
// 내 구역 탭 → 거부
await page.evaluate((code) => window.__clay.pickMissileTarget(code), HOME);
await sleep(300);
const ownPick = (await st()).missilePick;
check('내 구역 목표: 빨간 강조 + "내 구역에는 발사할 수 없습니다" + 발사 버튼 비활성', ownPick && ownPick.dest === HOME && ownPick.error === '내 구역에는 발사할 수 없습니다' && ownPick.goDisabled === true, JSON.stringify(ownPick));
// 적 구역(NEAR) 탭 → 거리/사거리/비행시간 + 발사 가능
await page.evaluate((code) => window.__clay.pickMissileTarget(code), NEAR);
await sleep(400);
const pick1 = await st();
const pickUi = await page.evaluate(() => ({ bannerHidden: document.querySelector('#missileBanner').hidden, barHidden: document.querySelector('#missileBar').hidden, types: [...document.querySelectorAll('.ms-type')].map((b) => b.textContent.replace(/\s+/g, ' ').trim()), activeType: document.querySelector('.ms-type.active')?.dataset.msItem, detail: document.querySelector('#missileDetail').textContent, go: document.querySelector('#missileGo').textContent, goDisabled: document.querySelector('#missileGo').disabled }));
check('적 구역 목표: 단거리/장거리 선택기(장거리 기본) · 거리·비행시간 표시 · 발사! 활성', pick1.missilePick.canFire === true && pickUi.barHidden === false && pickUi.activeType === 'long_missile' && pickUi.types.length === 2 && /km \/ 사거리 20,000km/.test(pickUi.detail) && /비행 14초/.test(pickUi.detail) && pickUi.goDisabled === false, JSON.stringify(pickUi));
// 단거리로 전환 → 비행 8초
await page.evaluate(() => window.__clay.setMissileItem('short_missile'));
await sleep(300);
const pick2 = await page.evaluate(() => ({ activeType: document.querySelector('.ms-type.active')?.dataset.msItem, go: document.querySelector('#missileGo').textContent, goDisabled: document.querySelector('#missileGo').disabled, detail: document.querySelector('#missileDetail').textContent }));
check('단거리 전환(사거리 3,500km 초과): "단거리 미사일 사거리 초과 — 장거리 미사일로 전환하세요" · 발사 버튼 비활성', pick2.activeType === 'short_missile' && /단거리 미사일 사거리 초과 — 장거리 미사일로 전환하세요/.test(pick2.detail) && pick2.goDisabled === true, JSON.stringify(pick2));
await page.evaluate(() => window.__clay.setMissileItem('long_missile'));
await sleep(300);
const pick3 = await page.evaluate(() => ({ activeType: document.querySelector('.ms-type.active')?.dataset.msItem, go: document.querySelector('#missileGo').textContent, goDisabled: document.querySelector('#missileGo').disabled, detail: document.querySelector('#missileDetail').textContent }));
check('장거리 유지: "장거리 미사일 발사!" · 거리/사거리/비행 14초 · 발사 가능', pick3.activeType === 'long_missile' && /장거리 미사일 발사!/.test(pick3.go) && pick3.goDisabled === false && /사거리 20,000km/.test(pick3.detail), JSON.stringify(pick3));
await page.screenshot({ path: '/workspace/downloads/earth-dominion-v2.6-missile-pick.png' });
console.log('· shot pick');

// 5) 발사! → 3D 아크·로켓·연기 꼬리
await page.evaluate(() => window.__clay.confirmMissileLaunch());
// 착탄 감시자: 폭발(impacts>=1)이 처음 잡히는 순간 스냅샷을 남기고 장면을 얼려 캡처 지연에도 폭발이 지나가지 않게 한다
await page.evaluate(() => {
  window.__impactSnap = null;
  if (window.__watch) clearInterval(window.__watch);
  window.__watch = setInterval(() => {
    try {
      const d = window.__clay.missileDebug && window.__clay.missileDebug();
      if (d && d.impacts >= 1 && !window.__impactSnap) {
        const g = window.__clay.game; const mm = (g.missiles || []).find((x) => x.impactTs);
        window.__impactSnap = { gfx: { impacts: d.impacts, active: d.active }, ms: (window.__clay.getState().missiles || []), age: mm ? Date.now() - mm.impactTs : null };
        window.__clay.pauseMissileFx(true);
        clearInterval(window.__watch); window.__watch = null;
      }
    } catch (_) {}
  }, 40);
});
await waitFor(() => { const s = window.__clay.getState(); const d = window.__clay.missileDebug(); return s.missilePick === null && s.missiles.some((m) => m.status === 'flying') && d.active === 1 && d.trail > 0; }, 25000);
await sleep(2600);
const flight = await st();
const gfx1 = flight.missileGfx || await page.evaluate(() => window.__clay.missileDebug());
check('발사! → missilePickMode 종료 · 비행 중 미사일(장거리·비행 14초) · 3D 아크/로켓/연기 꼬리 렌더', flight.missilePick === null && flight.missiles.some((m) => m.status === 'flying' && m.item === 'long_missile' && m.toCode === NEAR && m.remain > 0 && m.remain < 14) && gfx1.active === 1 && gfx1.trail > 0, JSON.stringify({ ms: flight.missiles, gfx: gfx1 }));
await page.screenshot({ path: '/workspace/downloads/earth-dominion-v2.6-missile-flight.png' });
console.log('· shot flight');
const hud1 = await page.evaluate(() => { const b = document.querySelector('#missileBtn'); return { hidden: b.hidden, text: b.textContent.trim() }; });
check('발사 후 HUD 버튼: 남은 미사일 수 반영 (단거리 2 + 장거리 0 = 2)', !hud1.hidden && /2/.test(hud1.text), JSON.stringify(hud1));

// 6) 착탄 폭발 장면 (감시자가 폭발을 얼려 둔 상태에서 뷰포트가 그 폭발을 그릴 때까지 기다려 CDP 로 캡처)
const reachedImpact = await waitFor(() => !!window.__impactSnap, 60000);
await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
if (reachedImpact) {
  const cdp = await ctx.newCDPSession(page);
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 390, height: 844, scale: 2 } });
  fs.writeFileSync('/workspace/downloads/earth-dominion-v2.6-missile-impact.png', Buffer.from(shot.data, 'base64'));
  await cdp.detach().catch(() => {});
}
console.log('· shot impact');
await page.evaluate(() => window.__clay.pauseMissileFx(false));
const snap = await page.evaluate(() => window.__impactSnap || null);
check('착탄: 상태 done · 폭발(불덩이+충격파) 렌더 · 결과 텍스트', !!snap && snap.gfx.impacts >= 1 && snap.ms.some((m) => m.status === 'done' && m.toCode === NEAR && m.destroyed >= 1 && /착탄/.test(m.resultText || '')), JSON.stringify(snap));

// 7) [군사] 탭 미사일 상자
await sleep(1200);
await jsClick('[data-testid="tab-military"]');
await waitFor(() => !document.querySelector('#sheet').hidden && !!document.querySelector('[data-testid="mil-missile-box"]'), 8000);
await sleep(300);
const mil = await page.evaluate(() => ({ box: document.querySelector('[data-testid="mil-missile-box"]')?.textContent.replace(/\s+/g, ' ').trim(), btn: document.querySelector('[data-testid="mil-missile"]')?.disabled, logs: [...document.querySelectorAll('#sheetBody .list-row .sub')].map((e) => e.textContent).filter((t) => /미사일|착탄|발사/.test(t)).slice(0, 4) }));
check('[군사] 탭: 보유 미사일 상자 + 미사일 발사 버튼 + 발사/착탄 전투 소식', !!mil.box && mil.btn === false && mil.logs.some((t) => /발사|착탄/.test(t)), JSON.stringify(mil));

check('콘솔/페이지 오류 없음', allErrors.length === 0, allErrors.join(' | '));

// 정리
await browser.close();
srv.kill('SIGKILL');
try { await db.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`); await db.end(); } catch (e) { console.log('(cleanup warn)', e.message); }
const failed = results.filter((r) => !r.ok);
console.log(`\n결과: ${results.length - failed.length} passed, ${failed.length} failed`);
if (failed.length) { console.log('FAILED:', failed.map((f) => f.name).join(' / ')); process.exit(1); }
process.exit(0);
