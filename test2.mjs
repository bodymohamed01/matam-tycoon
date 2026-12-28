import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--hide-scrollbars'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
page.on('pageerror', e => console.log('[pageerror]', e.message));
await page.goto('http://127.0.0.1:8765/', { waitUntil: 'networkidle2' });
await page.waitForFunction('window.__ready === true', { timeout: 45000 });
const dump = () => page.evaluate(() => ({
  dinars: document.getElementById('dinars').textContent,
  served: window.__game.state.served,
  waiter: window.__game.waiterRef().state,
  actors: window.__game.actors.map(a => a.state + '/' + (a.wait||0).toFixed(1))
}));
for (let i = 0; i < 9; i++) {
  await new Promise(r => setTimeout(r, 4000));
  console.log((i + 1) * 4 + 's', JSON.stringify(await dump()));
}
await browser.close();
