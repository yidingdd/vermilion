// node build/pack.mjs: build the renderer, then package dist/Vermilion-darwin-<arch>/Vermilion.app
import { execSync } from 'node:child_process';
import { packager } from '@electron/packager';

execSync('node build.mjs', { stdio: 'inherit' });
const paths = await packager({
  dir: '.',
  name: 'Vermilion',
  executableName: 'Vermilion',
  appBundleId: 'app.vermilion.reader',
  appCategoryType: 'public.app-category.productivity',
  platform: 'darwin',
  arch: process.arch,
  icon: 'build/icon.icns',
  out: 'dist',
  overwrite: true,
  asar: true,
  prune: true,
  ignore: [/^\/(dist|test|build|bin)(\/|$)/, /^\/build\.mjs$/, /\.map$/, /^\/\.claude/],
  extendInfo: {
    // Lets Finder offer Vermilion under "Open With" for Markdown files (without taking over the default app).
    CFBundleDocumentTypes: [{
      CFBundleTypeName: 'Markdown document',
      CFBundleTypeRole: 'Editor',
      LSHandlerRank: 'Alternate',
      LSItemContentTypes: ['net.daringfireball.markdown', 'public.plain-text'],
      CFBundleTypeExtensions: ['md', 'markdown'],
    }],
  },
});
console.log('Packaged:', paths.join(', '));
