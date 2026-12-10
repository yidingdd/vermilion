// electron build/render-icon.js <in.svg> <out.png>: rasterize the icon at 1024x1024.
const { app, BrowserWindow } = require('electron');
const fs = require('fs'); const path = require('path');
const [inp, out] = process.argv.slice(-2);
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1024, height: 1024, show: false, transparent: true, frame: false, useContentSize: true,
    webPreferences: { offscreen: true } });
  const svg = fs.readFileSync(path.resolve(inp), 'utf8');
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(
    `<html><body style="margin:0;background:transparent">${svg}</body></html>`));
  await new Promise((r) => setTimeout(r, 800));
  let img = await win.webContents.capturePage();
  if (img.getSize().width !== 1024) img = img.resize({ width: 1024, height: 1024, quality: 'best' });
  fs.writeFileSync(path.resolve(out), img.toPNG());
  console.log('wrote', out, img.getSize());
  app.exit(0);
});
