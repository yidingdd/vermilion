// electron build/render-sheet.js <out.png> <label=file.svg>...: icons side by side, large + Dock size.
const { app, BrowserWindow } = require('electron');
const fs = require('fs'); const path = require('path');
const args = process.argv.slice(process.argv.findIndex((a) => a.endsWith('render-sheet.js')) + 1);
const out = args.shift();
// Prefix ids per icon: inline SVGs share one document, so duplicate gradient/filter ids would collide.
const items = args.map((a, i) => {
  const [label, file] = a.split('=');
  const svg = fs.readFileSync(path.resolve(file), 'utf8').replace(/id="([^"]+)"/g, `id="i${i}$1"`).replace(/url\(#([^)]+)\)/g, `url(#i${i}$1)`);
  return { label, svg };
});
const W = 380 * items.length + 40, H = 560;
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: W, height: H, show: false, useContentSize: true, webPreferences: { offscreen: true } });
  const cell = (it) => {
    const big = it.svg.replace(/width="1024" height="1024"/, 'width="340" height="340"');
    const small = it.svg.replace(/width="1024" height="1024"/, 'width="64" height="64"').replace(/id="/g, 'id="s').replace(/url\(#/g, 'url(#s');
    return `<div class="c">${big}<div class="row">${small}<span>${it.label}</span></div></div>`;
  };
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<html><body style="margin:0;padding:20px;background:#ececf1;font:600 26px -apple-system, Helvetica Neue, sans-serif;display:flex;gap:40px">
    <style>.c{width:340px}.row{display:flex;align-items:center;gap:18px;margin-top:22px;background:#2b2b33;border-radius:16px;padding:14px 18px;color:#fff}</style>
    ${items.map(cell).join('')}</body></html>`));
  await new Promise((r) => setTimeout(r, 900));
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.resolve(out), img.toPNG());
  app.exit(0);
});
