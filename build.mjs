import * as esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';

const watch = process.argv.includes('--watch');
const out = 'renderer';
const vendor = path.join(out, 'vendor');
fs.mkdirSync(path.join(vendor, 'fonts'), { recursive: true });
fs.copyFileSync('node_modules/katex/dist/katex.min.css', path.join(vendor, 'katex.min.css'));
for (const f of fs.readdirSync('node_modules/katex/dist/fonts')) {
  fs.copyFileSync(path.join('node_modules/katex/dist/fonts', f), path.join(vendor, 'fonts', f));
}
// Code highlighting: the light theme applies everywhere (slides are always light
// canvases); the dark theme only to documents and comments in dark mode.
fs.copyFileSync('node_modules/highlight.js/styles/github.css', path.join(vendor, 'hljs-light.css'));
const scope = (css, prefix) => css.replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/([^{}]+)\{/g, (_m, sel) => sel.split(',').map((s) => `${prefix} ${s.trim()}`).join(',') + '{');
fs.writeFileSync(path.join(vendor, 'hljs-dark.css'),
  scope(fs.readFileSync('node_modules/highlight.js/styles/github-dark.css', 'utf8'), 'body.theme-dark .markdown-rendered'));

const opts = {
  entryPoints: ['src/app.js'],
  bundle: true,
  format: 'iife',
  target: 'chrome130',
  outfile: path.join(out, 'app.js'),
  sourcemap: true,
  logLevel: 'info',
};
if (watch) await (await esbuild.context(opts)).watch();
else await esbuild.build(opts);
