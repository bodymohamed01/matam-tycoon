import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--hide-scrollbars'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
page.on('pageerror', e => console.log('[pageerror]', e.message));
await page.goto('http://127.0.0.1:8765/', { waitUntil: 'networkidle2' });
await page.waitForFunction('window.__ready === true', { timeout: 45000 });
const money = () => page.evaluate(() => document.getElementById('dinars').textContent);
const states = () => page.evaluate(() => window.__game.actors.map(a => a.state + (a.dish ? ':' + a.dish.n : '')));
console.log('start', await money(), JSON.stringify(await states()));
await new Promise(r => setTimeout(r, 2000));
const scr = await page.evaluate(() => {
  const g = window.__game, cam = window.__camera;
  const a = g.actors.find(x => x.state === 'waiting');
  if (!a) return null;
  const p = a.obj.position.clone(); p.y += 1.0;
  p.project(cam);
  return { x: (p.x * 0.5 + 0.5) * window.innerWidth, y: (-p.y * 0.5 + 0.5) * window.innerHeight };
});
console.log('click at', JSON.stringify(scr));
if (scr) { await page.mouse.click(scr.x, scr.y); }
await new Promise(r => setTimeout(r, 1200));
console.log('after tap', await money(), JSON.stringify(await states()));
await new Promise(r => setTimeout(r, 12000));
console.log('after wait', await money(), JSON.stringify(await states()));
await page.screenshot({ path: '/downloads/game4.png' });
await browser.close();
