// Slide -> HTML for the built-in Slidev-like layouts.
import { splitSlots } from './deck.mjs';
import { renderSlideMd, escapeHtml } from './markdown.js';

export const LAYOUTS = [
  'default', 'cover', 'intro', 'center', 'section', 'statement', 'fact', 'quote', 'end', 'full', 'none',
  'two-cols', 'two-cols-header', 'image', 'image-left', 'image-right',
];

const cssUrl = (u) => `url("${String(u).replace(/"/g, '%22')}")`;

// Resolve a Slidev asset path against the deck: `/x.png` -> <deck>/public/x.png,
// `x.png` -> <deck>/x.png; URLs pass through.
export function resolveAsset(src, deckDir) {
  if (!src || /^(https?:|data:|file:|blob:)/i.test(src)) return src;
  const clean = src.replace(/^\.\//, '');
  const p = clean.startsWith('/') ? `${deckDir}/public${clean}` : `${deckDir}/${clean}`;
  return 'file://' + encodeURI(p).replace(/#/g, '%23').replace(/\?/g, '%3F');
}

function backgroundStyle(fm, deckDir) {
  const bg = fm.background;
  if (!bg) return '';
  if (/^(#|rgb|hsl|linear-gradient|radial-gradient)/i.test(bg)) return `background:${bg};`;
  return `background-image:${cssUrl(resolveAsset(bg, deckDir))};background-size:cover;background-position:center;`;
}

// Returns { html, layout, unknownLayout }.
export function slideHtml(slide, deck, deckDir) {
  const fm = slide.frontmatter || {};
  let layout = fm.layout || (slide.index === 0 ? 'cover' : 'default');
  const unknownLayout = !LAYOUTS.includes(layout) ? layout : null;
  if (unknownLayout) layout = 'default';
  const slots = splitSlots(slide.body, slide.start);
  const r = (name) => (slots[name] ? renderSlideMd(slots[name].src, slots[name].start) : '');
  const cls = ['slidev-layout', layout, fm.class || ''].filter(Boolean).join(' ');
  let style = backgroundStyle(fm, deckDir);
  const fit = fm.backgroundSize === "contain" ? " contain" : "";
  const img = (side) => `<div class="layout-image ${side}${fit}"><img class="layout-img" src="${escapeHtml(resolveAsset(fm.image || '', deckDir))}" data-src="${escapeHtml(fm.image || '')}" alt="${escapeHtml(fm.alt || '')}"></div>`;

  let inner;
  switch (layout) {
    case 'two-cols':
      inner = `<div class="col col-left">${r('default')}${r('left')}</div><div class="col col-right">${r('right')}</div>`;
      break;
    case 'two-cols-header':
      inner = `<div class="header">${r('default')}</div><div class="cols"><div class="col col-left">${r('left')}</div><div class="col col-right">${r('right')}</div></div>`;
      break;
    case 'image-right':
      inner = `<div class="content">${r('default')}</div>${img('right')}`;
      break;
    case 'image-left':
      inner = `${img('left')}<div class="content">${r('default')}</div>`;
      break;
    case 'image':
      if (fm.image) style += `background-image:${cssUrl(resolveAsset(fm.image, deckDir))};background-size:${fm.backgroundSize || 'cover'};background-position:center;background-repeat:no-repeat;`;
      inner = r('default');
      break;
    default:
      inner = r('default') + Object.keys(slots).filter((n) => n !== 'default').map((n) => `<div class="slot slot-${n}">${r(n)}</div>`).join('');
  }
  const html = `<div class="${escapeHtml(cls)}" style="${escapeHtml(style)}">${inner}</div>`;
  return { html, layout, unknownLayout };
}

export function notesHtml(slide, renderer) {
  return slide.notes ? renderer(slide.notes) : '';
}
