// Usage: VER_VAULT=/tmp/x [VER_OPEN=/tmp/x/file.md] electron test/smoke.js <steps.js> <outdir>
// Boots the real app, runs renderer-side steps, screenshots after each.
process.env.VER_TEST = '1';
const { app } = require('electron');
const path = require('path');
const fs = require('fs');
fs.rmSync('/tmp/ver-userdata', { recursive: true, force: true });
app.setPath('userData', '/tmp/ver-userdata');
const steps = require(path.resolve(process.argv[2]));
const outDir = process.argv[3] || '/tmp/ver-shots';
fs.mkdirSync(outDir, { recursive: true });
require('../main.js');
app.on('browser-window-created', (_e, win) => {
  const logs = [];
  win.webContents.on('console-message', (e) => logs.push(`[${e.level}] ${e.message}`));
  win.webContents.once('did-finish-load', async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await wait(1200);
    try {
      for (const [i, step] of steps.entries()) {
        const res = await win.webContents.executeJavaScript(`(async () => { ${step.js} })()`);
        await wait(step.wait ?? 600);
        if (step.until) {
          const t0 = Date.now();
          while (Date.now() - t0 < (step.timeout || 180000)) {
            if (await win.webContents.executeJavaScript(`(() => { ${step.until} })()`)) break;
            await wait(1000);
          }
        }
        // Tests must never surface on the user's screen.
        if (win.isVisible() || win.isFullScreen()) console.log(`WINDOW SHOWN at step ${i} ${step.name}: visible=${win.isVisible()} fullscreen=${win.isFullScreen()}`);
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.join(outDir, `${String(i).padStart(2, '0')}-${step.name}.png`), img.toPNG());
        console.log(`step ${i} ${step.name}:`, JSON.stringify(res));
      }
    } catch (e) { console.log('STEP ERROR', e.message); }
    console.log('--- renderer console ---\n' + logs.join('\n'));
    app.exit(0);
  });
});
