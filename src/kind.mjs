// Is a Markdown file a slide deck or a document? Shared by main and renderer.
//
// A deck declares itself in its headmatter (the YAML block at the very top) with
// a Slidev deck key, or with `slides: true`. Everything else is a document.
// The user can override the choice per file (stored by the main process).

const SLIDEV_KEYS = ['layout', 'theme', 'aspectRatio', 'canvasWidth', 'colorSchema', 'transition', 'highlighter', 'drawings', 'mdc', 'themeConfig'];

export function headmatterBlock(src) {
  const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/.exec(src);
  return m ? m[1] : null;
}

export function detectKind(src) {
  const fm = headmatterBlock(src || '');
  if (fm == null) return 'doc';
  const slides = /^slides\s*:\s*(\S+)/m.exec(fm);
  if (slides) return /^(true|yes|on)$/i.test(slides[1]) ? 'slides' : 'doc';
  const keys = new RegExp(`^(${SLIDEV_KEYS.join('|')})\\s*:`, 'm');
  return keys.test(fm) ? 'slides' : 'doc';
}
