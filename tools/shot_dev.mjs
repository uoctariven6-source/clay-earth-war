// 개발용 스크린샷: node tools/shot_dev.mjs <out> [step] [lat] [lng] [w] [h] [q] [extraJs] [mobile]
import { chromium } from '/workspace/.tools/pw/node_modules/playwright-core/index.mjs';
import { spawn } from 'node:child_process';

const out = process.argv[2] || '/workspace/clay-earth-war-src/preview/shot.png';
const step = process.argv[3] && process.argv[3] !== 'null' ? Number(process.argv[3]) : null;
const lat = process.argv[4] && process.argv[4] !== 'null' ? Number(process.argv[4]) : null;
const lng = process.argv[5] && process.argv[5] !== 'null' ? Number(process.argv[5]) : null;
const w = Number(process.argv[6] || 1440), h = Number(process.argv[7] || 900);
const q = process.argv[8] || 'high';
const extra = process.argv[9] && process.argv[9] !== '-' ? process.argv[9] : '';
const mobile = process.argv[10] === 'mobile';
const base = process.env.BASE || 'http://127.0.0.1:4310';

const EXE = '/workspace/.tools/pw/browsers/chromium_headless_shell-1148/chrome-linux/headless_shell';
let srv = null;
if (!process.env.BASE) {
  srv = spawn(process.execPath, ['server.js'], {
    cwd: '/workspace/clay-earth-war',
    env: { ...process.env, DB_DRIVER: 'neon', DATABASE_URL: process.env.CLAY_NEON_DATABASE_URL || '', PORT: '4310' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  srv.stdout.on('data', (d) => process.stdout.write('[srv] ' + d));
  srv.stderr.on('data', (d) => process.stderr.write('[srv] ' + d));
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(base + '/api/health'); if (r.ok) break; } catch (_) {}
    await new Promise((r) => setTimeout(r, 300));
  }
}
const cleanup = () => { try { if (srv) srv.kill('SIGKILL'); } catch (_) {} };
process.on('exit', cleanup);

const browser = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu-watchdog', '--enable-unsafe-swiftshader', '--disable-gpu-process-crash-limit', '--use-angle=swiftshader', '--ignore-gpu-blocklist'] });
const ctx = await browser.newContext({
  viewport: { width: w, height: h }, deviceScaleFactor: 1,
  ...(mobile ? { isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36' } : {})
});
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
const t0 = Date.now();
await page.goto(`${base}/?q=${q}`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__clayReady === true, null, { timeout: 180000 });
console.log('ready in', Date.now() - t0, 'ms');
if (step !== null) {
  await page.evaluate(([s, la, lo]) => {
    const c = window.__clay;
    c.globe.setAutoRotate(false);
    c.goToStep(s, la, lo);
  }, [step, lat, lng]);
}
if (extra) await page.evaluate(extra);
await page.waitForTimeout(2500);
const st = await page.evaluate(() => ({ ...window.__clay.getState(), frames: window.__clayFrames }));
console.log('state', JSON.stringify({ step: st.step, alt: st.altitude, d: st.distance, lat: st.lat, lng: st.lng, tri: st.triangles, frames: st.frames, trees: st.trees }));
await page.screenshot({ path: out });
console.log('saved', out, 'errors', errors.length, errors.slice(0, 5));
await browser.close();
cleanup();
process.exit(0);
