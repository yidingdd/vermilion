// electron test/imgdiff.js <dirA> <dirB>: per-file count and bounding box of pixels that differ.
const { app, nativeImage } = require('electron');
const fs = require('fs'); const path = require('path');
const [A, B] = process.argv.slice(-2);
app.whenReady().then(() => {
  for (const f of fs.readdirSync(A).filter((x) => x.endsWith('.png')).sort()) {
    if (!fs.existsSync(path.join(B, f))) { console.log(f, 'missing'); continue; }
    const a = nativeImage.createFromPath(path.join(A, f)), b = nativeImage.createFromPath(path.join(B, f));
    const { width: w, height: hgt } = a.getSize();
    const pa = a.toBitmap(), pb = b.toBitmap();
    let n = 0, x0 = w, y0 = hgt, x1 = -1, y1 = -1;
    for (let y = 0; y < hgt; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (Math.abs(pa[i] - pb[i]) > 24 || Math.abs(pa[i + 1] - pb[i + 1]) > 24 || Math.abs(pa[i + 2] - pb[i + 2]) > 24) {
        n++; if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
      }
    }
    console.log(f.padEnd(28), 'changed_px=' + n, n ? `bbox=${x0},${y0}-${x1},${y1} (of ${w}x${hgt})` : '');
  }
  app.exit(0);
});
