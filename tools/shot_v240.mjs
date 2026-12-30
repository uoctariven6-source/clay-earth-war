// v2.4.0 자원 찾기 스크린샷 + 동작 확인 (격리 스키마, 프로덕션 DB 미변경)
import { chromium } from '/workspace/.tools/pw/node_modules/playwright-core/index.mjs';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';

const ROOT = '/workspace/clay-earth-war';
const EXE = '/workspace/.tools/pw/browsers/chromium_headless_shell-1148/chrome-linux/headless_shell';
const DB_URL = process.env.CLAY_NEON_DATABASE_URL || process.env.DATABASE_URL || '';
const SCHEMA = 'clay_shot_' + crypto.randomBytes(4).toString('hex');
const PORT = 4390;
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

const jr = await (await fetch(BASE + '/api/ed/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nickname: '승훈' }) })).json();
if (!jr.ok) { console.error('join failed', jr); process.exit(1); }
const token = jr.token;

const browser = await chromium.launch({
  executablePath: EXE, headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu-watchdog', '--enable-unsafe-swiftshader', '--disable-gpu-process-crash-limit', '--use-angle=swiftshader', '--ignore-gpu-blocklist']
});
const allErrors = [];

async function openPage(ctxOpts) {
  const ctx = await browser.newContext(ctxOpts);
  await ctx.addInitScript((tok) => { try { localStorage.setItem('ed_token', tok); } catch (_) {} }, token);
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
  await page.evaluate(() => window.__clay.globe().setAutoRotate(false));
  return page;
}

// 1) 데스크톱
const dpage = await openPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const coalInfo = await dpage.evaluate(async () => {
  const c = window.__clay;
  const g = c.globe();
  g.setView(12, 75, g.fitDistance(), { animate: false });
  c.openResourceFinder(true);
  c.setResourceFilter('coal');
  await new Promise((r) => setTimeout(r, 600));
  const st = c.getState();
  const res = document.querySelector('[data-testid="rf-count"]');
  return { filter: st.resourceFilter, countText: res ? res.textContent : null, zones: c.game.territories.filter((t) => t.resources.includes('coal')).length };
});
await dpage.waitForTimeout(2200);
await dpage.screenshot({ path: '/workspace/downloads/earth-dominion-v2.4-filter-coal.png' });
console.log('desktop', JSON.stringify(coalInfo));

// 2) 모바일
const mpage = await openPage({
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36'
});
const mInfo = await mpage.evaluate(async () => {
  const c = window.__clay;
  const g = c.globe();
  g.setView(12, 75, g.fitDistance(), { animate: false });
  c.openResourceFinder(true);
  c.setResourceFilter('coal');
  await new Promise((r) => setTimeout(r, 500));
  const box = (sel) => { const el = document.querySelector(sel); if (!el || el.hidden) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), bottom: Math.round(r.bottom), right: Math.round(r.right) }; };
  return { toggle: box('#rfToggle'), panel: box('#rfPanel'), tabs: box('.menu-tabs'), chips: document.querySelectorAll('#rfChips .rf-chip').length, countText: (document.querySelector('[data-testid="rf-count"]') || {}).textContent };
});
await mpage.waitForTimeout(1800);
await mpage.screenshot({ path: '/workspace/downloads/earth-dominion-v2.4-mobile.png' });
console.log('mobile', JSON.stringify(mInfo));

// 3) 이동 버튼 → 카메라 회전 + 정보 카드 + 해제 복원 확인 (모바일 페이지에서)
const moveCheck = await mpage.evaluate(async () => {
  const c = window.__clay;
  const first = document.querySelector('#rfResult [data-rf-goto]');
  const code = first ? first.dataset.rfGoto : null;
  if (code) await c.focusResourceZone(code);
  await new Promise((r) => setTimeout(r, 300));
  const st = c.getState();
  const cardVisible = !document.querySelector('#infoCard').hidden;
  const title = document.querySelector('#infoTitle').textContent;
  const before = JSON.stringify(st.card);
  c.setResourceFilter(null);
  await new Promise((r) => setTimeout(r, 300));
  const st2 = c.getState();
  return { code, cardVisible, title, card: before, filterAfterClear: st2.resourceFilter, stage: st.stage, lat: Math.round(st.lat * 100) / 100, lng: Math.round(st.lng * 100) / 100 };
});
console.log('moveCheck', JSON.stringify(moveCheck));
await mpage.screenshot({ path: '/workspace/downloads/earth-dominion-v2.4-moved.png' });

console.log('errors', allErrors.length, allErrors.slice(0, 6));

await browser.close();
srv.kill('SIGKILL');
// 격리 스키마 정리
try {
  const { Pool, neonConfig } = await import('/workspace/clay-earth-war/node_modules/@neondatabase/serverless/index.mjs').catch(() => import('@neondatabase/serverless'));
  const ws = (await import('/workspace/clay-earth-war/node_modules/ws/wrapper.mjs')).default;
  neonConfig.webSocketConstructor = ws.WebSocket || ws;
  const u = new URL(DB_URL); u.searchParams.delete('channel_binding'); u.searchParams.delete('sslmode');
  const pool = new Pool({ connectionString: u.toString() });
  await pool.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
  await pool.end();
  console.log('schema dropped', SCHEMA);
} catch (e) { console.log('drop skip', e.message); }
process.exit(0);
