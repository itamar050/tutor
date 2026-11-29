// Renders the app icons from the dog drawing. Run: node tools/icons.js (needs Playwright).
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const dog = html.match(/dog:\{[^`]*`([\s\S]*?)`\}/)[1];

function page(size, pad) {
  const inner = size * (1 - pad * 2);
  return `<body style="margin:0;background:transparent">
  <div style="width:${size}px;height:${size}px;background:#E8F3FA;border-radius:${pad ? 0 : size * 0.22}px;display:flex;align-items:center;justify-content:center">
  <svg viewBox="0 0 200 210" width="${inner}" height="${inner}">${dog}</svg></div></body>`;
}

(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  const out = path.join(__dirname, '..', 'icons');
  for (const [name, size, pad] of [['icon-192.png', 192, 0.08], ['icon-512.png', 512, 0.08], ['icon-maskable-512.png', 512, 0.18]]) {
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(page(size, name.includes('maskable') ? pad : 0.08));
    await p.screenshot({ path: path.join(out, name), omitBackground: true });
  }
  await b.close();
})();
