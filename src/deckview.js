// Deck view: Slidev-style slides on a scaled canvas, thumbnails, speaker notes,
// comments on text / images / whole slides, a source editor beside the slide,
// present mode and PDF export.
import { parseDeck, slideAtLine, slideTitle } from './deck.mjs';
import { slideHtml } from './layout.js';
import { renderComment } from './markdown.js';
import { autoReattach, anchorFromRange, locate, highlight, fullText } from './anchor.js';
import { placeFloat, ICON, api, $, $$, h, S, flash, composer, dark, onTheme } from './ui.js';
import { threadCard, threadStatus, renderPanelChrome, keepTyping, panelThreads, markSeen } from './threads.js';
import { EditorView, basicSetup } from 'codemirror';
import { keymap } from '@codemirror/view';
import { EditorState, Compartment } from '@codemirror/state';
import { indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { oneDark } from '@codemirror/theme-one-dark';

const K = {
  source: '',
  parsed: { headmatter: {}, slides: [] },
  rendered: [], // per slide { html, notes, layout, unknownLayout }
  texts: [], // per slide { slide: fullText, notes: fullText }
  cur: 0,
  W: 980, H: 551.25,
  located: new Map(), // threadId -> slide index | null
  scope: localStorage.getItem('scope') || 'slide',
  selImg: null, // selected <img> in the main slide
  editorOpen: localStorage.getItem('editorOpen') === '1',
  present: null, // { step, steps }
};

const els = {
  pageNo: $('#page-no'), warn: $('#warn'), thumbs: $('#thumbs'), stage: $('#stage'), stageInner: $('#stage-inner'),
  notes: $('#notes'), threads: $('#threads'), floatBtn: $('#float-comment'), editBtn: $('#edit-toggle'),
  presentRoot: $('#present-root'), presentInner: $('#present-inner'), presentHud: $('#present-hud'), printRoot: $('#print-root'),
};

let shell = null;
const active = () => S.kind === 'slides' && S.rel;
const deckDir = () => S.vault + (S.rel.includes('/') ? '/' + S.rel.split('/').slice(0, -1).join('/') : '');

// ---------------------------------------------------------------- deck rendering

function canvasSize(hm) {
  const W = Number(hm.canvasWidth) || 980;
  let ar = hm.aspectRatio || '16/9';
  if (typeof ar === 'string') {
    const m = /^\s*([\d.]+)\s*[/:]\s*([\d.]+)\s*$/.exec(ar);
    ar = m ? Number(m[1]) / Number(m[2]) : Number(ar) || 16 / 9;
  }
  return { W, H: W / ar };
}

function resolve(src) {
  if (!src || /^(https?:|data:|file:|blob:)/i.test(src)) return src;
  const clean = src.replace(/^\.\//, '');
  const p = clean.startsWith('/') ? `${deckDir()}/public${clean}` : `${deckDir()}/${clean}`;
  return 'file://' + encodeURI(p).replace(/#/g, '%23').replace(/\?/g, '%3F');
}

// Parse HTML inertly (no image loads), then fix up asset paths.
function fragment(html) {
  const t = document.createElement('template');
  t.innerHTML = html;
  for (const img of t.content.querySelectorAll('img')) {
    const raw = img.getAttribute('data-src') ?? img.getAttribute('src') ?? '';
    img.setAttribute('data-src', raw);
    if (!img.classList.contains('layout-img')) img.setAttribute('src', resolve(raw));
    img.setAttribute('draggable', 'false');
  }
  for (const a of t.content.querySelectorAll('a[href]')) a.setAttribute('data-href', a.getAttribute('href'));
  return t.content;
}

function canvasEl(i) {
  const r = K.rendered[i];
  const isDark = String(K.parsed.headmatter.colorSchema || '') === 'dark' || /\bdark\b/.test(K.parsed.slides[i]?.frontmatter.class || '');
  const c = h('div', { class: `slide-canvas${isDark ? ' dark' : ''}`, 'data-slide': i, style: `width:${K.W}px;height:${K.H}px` });
  const content = h('div', { class: 'slide-content' });
  content.append(fragment(r.html));
  c.append(content);
  return c;
}
function notesEl(i, cls) {
  const n = h('div', { class: cls });
  n.append(fragment(K.rendered[i].notes));
  return n;
}

async function open({ source, slide } = {}) {
  const sameFile = K.openRel === S.rel;
  K.openRel = S.rel;
  K.source = source;
  if (!sameFile) K.cur = 0;
  $('#deck-css').textContent = `@import url("${resolve('style.css')}");`;
  els.editBtn.title = 'Edit the Markdown beside the slide ⌘E';
  rerender();
  setEditor(K.editorOpen, { quiet: true });
  if (slide != null) go(slide);
}

async function close() {
  await save();
  if (K.present) stopPresent();
  els.floatBtn.hidden = true;
  K.selImg = null;
  $('#deck-css').textContent = '';
  if (K.hidSidebar) { document.body.classList.remove('hide-sidebar'); K.hidSidebar = false; } // leaving the deck gives the sidebar back
}

function rerender() {
  K.parsed = parseDeck(K.source);
  Object.assign(K, canvasSize(K.parsed.headmatter));
  K.rendered = K.parsed.slides.map((s) => {
    try {
      const r = slideHtml(s, K.parsed, deckDir());
      return { ...r, notes: s.notes ? renderComment(s.notes) : '' };
    } catch (e) {
      return { html: `<div class="slidev-layout default"><pre class="render-error">${String(e.message)}</pre></div>`, notes: '', layout: 'default' };
    }
  });
  K.cur = Math.max(0, Math.min(K.cur, K.parsed.slides.length - 1));
  const unknown = [...new Set(K.rendered.map((r) => r.unknownLayout).filter(Boolean))];
  els.warn.hidden = !unknown.length;
  els.warn.textContent = unknown.length ? `Unsupported layout: ${unknown.join(', ')} (shown as default)` : '';
  buildThumbs();
  computeLocations();
  renderMain();
  renderThumbBadges();
  renderThreads();
}

function buildThumbs() {
  const tw = 196;
  const s = tw / K.W;
  els.thumbs.replaceChildren(...K.parsed.slides.map((sl, i) => {
    const frame = h('div', { class: 'thumb-frame', style: `width:${tw}px;height:${K.H * s}px` });
    const c = canvasEl(i);
    c.style.transform = `scale(${s})`;
    frame.append(c, notesEl(i, 'thumb-notes'));
    return h('div', { class: `thumb${i === K.cur ? ' current' : ''}`, 'data-i': i, onclick: () => go(i) },
      h('div', { class: 'thumb-no' }, String(i + 1)), frame, h('span', { class: 'thumb-badge', hidden: true }));
  }));
  K.texts = $$('.thumb', els.thumbs).map((t) => ({
    slide: fullText($('.slide-content', t)),
    notes: fullText($('.thumb-notes', t)),
  }));
}

function fitStage() {
  if (!active()) return;
  const box = els.stage.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const s = Math.min((box.width - 48) / K.W, (box.height - 40) / K.H);
  const c = $('.slide-canvas', els.stageInner);
  els.stageInner.style.width = `${K.W * s}px`;
  els.stageInner.style.height = `${K.H * s}px`;
  if (c) c.style.transform = `scale(${s})`;
}

function renderMain() {
  const n = K.parsed.slides.length;
  if (!n) { els.stageInner.replaceChildren(); return; }
  els.stageInner.replaceChildren(canvasEl(K.cur));
  fitStage();
  const notes = K.rendered[K.cur].notes;
  els.notes.replaceChildren(notes ? fragment(notes) : h('span', { class: 'muted' }, '(No notes on this slide. Add <!-- notes --> at the end of the slide.)'));
  els.pageNo.textContent = `${K.cur + 1} / ${n}`;
  for (const t of $$('.thumb', els.thumbs)) t.classList.toggle('current', Number(t.dataset.i) === K.cur);
  K.selImg = null;
  els.floatBtn.hidden = true;
  paintMarks();
}

function go(i, { fromEditor = false } = {}) {
  const n = K.parsed.slides.length;
  i = Math.max(0, Math.min(n - 1, i));
  if (i === K.cur && $('.slide-canvas', els.stageInner)) return;
  K.cur = i;
  if (S.draft && S.draft.anchor.slide !== i) S.draft = null;
  renderMain();
  $(`.thumb[data-i="${i}"]`, els.thumbs)?.scrollIntoView({ block: 'nearest' });
  if (K.scope === 'slide') renderThreads();
  if (K.editorOpen && !fromEditor) editorToSlide(i);
}

// ---------------------------------------------------------------- comment anchoring

const mainSlideRoot = () => $('.slide-content', els.stageInner);
const thumbSlideRoot = (i) => $(`.thumb[data-i="${i}"] .slide-content`, els.thumbs);

function findImage(root, a) {
  const imgs = $$('img', root).filter((im) => im.dataset.src === a.src);
  return imgs[a.nth || 0] || imgs[0] || null;
}

function locateOn(i, a, exactOnly = false) {
  if (!K.texts[i]) return false;
  if (a.type === 'image') return !!findImage(thumbSlideRoot(i), a);
  const loc = locate(a.inNotes ? K.texts[i].notes : K.texts[i].slide, a);
  return !!loc && (!exactOnly || loc.how === 'exact');
}

// A comment belongs to its slide. It moves only when the very same text turns up
// on another slide (the slide was moved); otherwise it stays on its slide, and if
// the text there is gone it is marked "Text changed" instead of wandering off.
function computeLocations() {
  K.located = new Map();
  S.orphans = new Set();
  const heal = [];
  const n = K.parsed.slides.length;
  for (const t of S.comments.threads) {
    const a = t.anchor || {};
    if (a.type === 'slide') {
      // Prefer the slide with the same title near the stored index.
      let idx = a.slide < n ? a.slide : null;
      if (a.title && (idx == null || slideTitle(K.parsed.slides[idx]) !== a.title)) {
        const m = K.parsed.slides.findIndex((s) => slideTitle(s) === a.title);
        if (m !== -1) idx = m;
      }
      K.located.set(t.id, idx ?? (n ? n - 1 : null));
      if (idx != null && idx !== a.slide) heal.push({ id: t.id, anchor: { ...a, slide: idx } });
      continue;
    }
    let found = null;
    if (a.slide < n && locateOn(a.slide, a)) found = a.slide;
    else {
      // The slide moved: search the nearest slides first, exact text only.
      const order = [...Array(n).keys()].filter((i) => i !== a.slide).sort((x, y) => Math.abs(x - a.slide) - Math.abs(y - a.slide));
      found = order.find((i) => locateOn(i, a, true)) ?? null;
    }
    if (found == null && n) {
      // The text is gone from its slide: re-attach on the same slide by itself. The most similar
      // sentence there, else the comment becomes a whole-slide comment. Either way it stays on its slide.
      found = Math.min(a.slide ?? 0, n - 1);
      if (a.type === 'text' && K.texts[found]) {
        const full = a.inNotes ? K.texts[found].notes : K.texts[found].slide;
        const loc = autoReattach(full, a, Math.floor(full.length / 2), { fallbackToSpot: false });
        const was = { originalQuote: a.originalQuote ?? a.quote, followed: 'auto' };
        t.anchor = loc
          ? { ...a, slide: found, quote: full.slice(loc[0], loc[1]), prefix: full.slice(Math.max(0, loc[0] - 40), loc[0]), suffix: full.slice(loc[1], loc[1] + 40), ...was }
          : { type: 'slide', slide: found, title: slideTitle(K.parsed.slides[found]), ...was };
        heal.push({ id: t.id, anchor: t.anchor });
      } else S.orphans.add(t.id);
    } else if (found != null && found !== a.slide) {
      heal.push({ id: t.id, anchor: { ...a, slide: found } }); // remember where the slide went
    }
    K.located.set(t.id, found);
  }
  if (heal.length) {
    for (const u of heal) { const t = S.comments.threads.find((x) => x.id === u.id); if (t) t.anchor = u.anchor; }
    api.comments.updateAnchors(S.rel, heal);
  }
}

const visibleThread = (t) => !t.resolved || S.showResolved;

function paintMarks() {
  const root = mainSlideRoot();
  if (!root) return;
  for (const m of $$('mark.cmt', els.stageInner).concat($$('mark.cmt', els.notes))) m.replaceWith(...m.childNodes);
  root.normalize(); els.notes.normalize();
  for (const im of $$('img.cmt-img', root)) im.classList.remove('cmt-img', 'active', ...[...im.classList].filter((c) => c.startsWith('status-')));
  const here = S.comments.threads.filter((t) => visibleThread(t) && K.located.get(t.id) === K.cur);
  const items = here.map((t) => ({ a: t.anchor, id: t.id, cls: `status-${threadStatus(t)}${t.id === S.activeThread ? ' active' : ''}` }));
  if (S.draft) items.push({ a: S.draft.anchor, id: 'draft', cls: 'status-draft' });
  for (const { a, id, cls } of items) {
    if (a.type === 'image') {
      const im = findImage(root, a);
      if (im) { im.classList.add('cmt-img', ...cls.split(' ')); im.dataset.thread = id; }
    } else if (a.type !== 'slide') {
      const r = a.inNotes ? els.notes : root;
      const loc = locate(fullText(r), a);
      if (!loc) continue;
      const marks = highlight(r, loc[0], loc[1], { class: `cmt ${cls}`, 'data-thread': id });
      for (const m of marks) {
        m.addEventListener('click', (e) => { e.stopPropagation(); if (id !== 'draft') focusThread(id); });
      }
      marks.at(-1)?.classList.add('tail'); // state marker goes after the last piece (styles only)
    }
  }
}

function focusThread(id) {
  const changed = S.activeThread !== id;
  S.activeThread = id;
  for (const m of $$('[data-thread]', els.stageInner).concat($$('[data-thread]', els.notes))) m.classList.toggle('active', m.dataset.thread === id);
  document.body.classList.remove('hide-comments'); localStorage.setItem('hideComments', '');
  if (changed) renderThreads(); // the active card expands; the rest stay compact
  $(`.thread[data-id="${id}"]`, els.threads)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function jumpToThread(id) {
  const i = K.located.get(id);
  if (i == null) { flash('Cannot find the text this comment refers to (it has changed)'); return; }
  go(i);
  focusThread(id);
  for (const m of $$(`[data-thread="${id}"]`, els.stageInner).concat($$(`[data-thread="${id}"]`, els.notes))) {
    m.classList.remove('flash'); void m.offsetWidth; m.classList.add('flash');
  }
}

// ---------------------------------------------------------------- selection -> draft

function selectionInfo() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  const root = mainSlideRoot();
  if (root?.contains(r.commonAncestorContainer)) return { range: r, root, inNotes: false };
  if (els.notes.contains(r.commonAncestorContainer)) return { range: r, root: els.notes, inNotes: true };
  return null;
}

function showFloat(rect, label) { placeFloat(els.floatBtn, rect, 'comment', label); }

function selectImage(img) {
  for (const im of $$('img.selected', els.stageInner)) im.classList.remove('selected');
  K.selImg = img;
  if (!img) { els.floatBtn.hidden = true; return; }
  img.classList.add('selected');
  showFloat(img.getBoundingClientRect(), 'Comment on image');
}

function onMouseUp(e) {
  if (K.present || els.floatBtn.contains(e.target)) return;
  if (e.target.closest?.('#comments, #editor-pane, #sidebar, #topbar, .overlay')) return;
  setTimeout(() => {
    const info = selectionInfo();
    if (info) { selectImage(null); const rs = info.range.getClientRects(); showFloat(rs[rs.length - 1] || info.range.getBoundingClientRect(), 'Comment'); return; }
    const img = e.target.closest?.('img');
    if (img && mainSlideRoot()?.contains(img)) {
      const t = img.dataset.thread;
      if (t && t !== 'draft' && !e.altKey) focusThread(t);
      selectImage(img);
      return;
    }
    selectImage(null);
  }, 0);
}

async function snapshotStage() {
  els.floatBtn.hidden = true;
  const c = $('.slide-canvas', els.stageInner);
  if (!c) return null;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const b = c.getBoundingClientRect();
  try { return await api.snapshot(S.rel, { x: b.left, y: b.top, width: b.width, height: b.height }); } catch { return null; }
}

function imgFile(img) {
  const s = img.getAttribute('src') || '';
  if (!s.startsWith('file://')) return null;
  try { return decodeURI(s.slice(7)); } catch { return null; }
}

async function startDraft(kind) {
  els.floatBtn.hidden = true;
  const slide = K.cur;
  let anchor = null;
  if (kind === 'slide') {
    anchor = { type: 'slide', slide, title: slideTitle(K.parsed.slides[slide]) };
  } else if (K.selImg && !selectionInfo()) {
    const img = K.selImg;
    const same = $$('img', mainSlideRoot()).filter((im) => im.dataset.src === img.dataset.src);
    anchor = { type: 'image', slide, src: img.dataset.src, nth: same.indexOf(img), alt: img.getAttribute('alt') || '', file: imgFile(img) };
    selectImage(null);
  } else {
    const info = selectionInfo();
    if (!info) { flash('Select text on the slide, or click an image, first'); return; }
    const a = anchorFromRange(info.root, info.range);
    if (!a) return;
    anchor = { type: 'text', slide, inNotes: info.inNotes, ...a };
    window.getSelection().removeAllRanges();
  }
  // Snapshot before the draft highlight is painted.
  const snapshot = await snapshotStage();
  S.draft = { anchor, snapshot };
  document.body.classList.remove('hide-comments'); localStorage.setItem('hideComments', '');
  paintMarks();
  renderThreads();
  requestAnimationFrame(() => $('.draft textarea', els.threads)?.focus());
}

// ---------------------------------------------------------------- threads panel

function anchorView(a) {
  if (!a) return null;
  if (a.type === 'image') return h('div', { class: 'quote img-quote', title: a.src }, '🖼 ', a.alt || a.src.split('/').pop());
  if (a.type === 'slide') return h('div', { class: 'anchor-view' }, h('div', { class: 'quote slide-quote' }, 'Whole slide', a.title ? ` · ${a.title}` : ''),
    a.originalQuote ? h('div', { class: 'quote-was', title: a.originalQuote }, `The original text is gone; now on the whole slide. Was: ${a.originalQuote.slice(0, 120)}`) : null);
  const q = a.quote || '';
  const quote = h('blockquote', { class: `quote${a.inNotes ? ' in-notes' : ''}`, title: q }, a.inNotes ? h('span', { class: 'tag' }, 'Notes') : null, q.length > 160 ? q.slice(0, 160) + '…' : q);
  if (!a.originalQuote || a.originalQuote === q) return quote;
  return h('div', { class: 'anchor-view' }, quote, h('div', { class: 'quote-was', title: a.originalQuote },
    `${a.followed === 'auto' ? 'The original text is gone; re-attached here automatically.' : 'Text changed since the comment.'} Was: ${a.originalQuote.slice(0, 120)}`));
}

const card = (t) => threadCard(t, { orphan: K.located.get(t.id) == null || S.orphans.has(t.id), anchorView, onClick: (x) => jumpToThread(x.id), ask: shell.ask, collapsed: t.id !== S.activeThread });

function renderThreads() {
  if (!active()) return;
  if (S.activeThread) markSeen(S.activeThread); // before counting To do
  renderPanelChrome();
  for (const b of $$('#scope button')) b.classList.toggle('on', b.dataset.scope === K.scope);
  keepTyping(els.threads, () => {
    const items = [];
    if (S.draft) {
      items.push(h('div', { class: 'thread draft active' },
        h('div', { class: 'thread-head' }, h('span', { class: 'badge draft' }, `New comment · slide ${S.draft.anchor.slide + 1}`)),
        anchorView(S.draft.anchor),
        composer({
          placeholder: 'Write your comment or question…', autofocus: true,
          onSubmit: async (v) => {
            const d = S.draft; S.draft = null;
            const data = await api.comments.add(S.rel, d.anchor, v, { snapshot: d.snapshot });
            if (S.replyMode === 'instant') shell.ask([data.threads.at(-1).id]);
          },
          onCancel: () => { S.draft = null; paintMarks(); renderThreads(); },
        })));
    }
    const all = panelThreads(S.comments.threads);
    if (K.scope === 'slide') {
      all.filter((t) => K.located.get(t.id) === K.cur)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .forEach((t) => items.push(card(t)));
      const elsewhere = all.filter((t) => K.located.get(t.id) !== K.cur).length;
      if (elsewhere) items.push(h('button', { class: 'ghost small more elsewhere', onclick: () => setScope('all') }, `${elsewhere} more on other slides`, h('span', { class: 'arrow' }, '→')));
    } else {
      const groups = new Map();
      for (const t of all) {
        const k = K.located.get(t.id);
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(t);
      }
      const keys = [...groups.keys()].sort((a, b) => (a == null) - (b == null) || a - b);
      for (const k of keys) {
        const title = k == null ? 'Location not found' : `Slide ${k + 1}${slideTitle(K.parsed.slides[k]) ? ' · ' + slideTitle(K.parsed.slides[k]) : ''}`;
        items.push(h('div', { class: `group-head${k === K.cur ? ' current' : ''}`, onclick: () => k != null && go(k) }, title));
        groups.get(k).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).forEach((t) => items.push(card(t)));
      }
    }
    if (!items.length) items.push(h('div', { class: 'empty' }, 'Select text on the slide or click an image, then Comment,', h('br'), 'or use “+ Comment on slide”'));
    els.threads.replaceChildren(...items);
  });
}

function renderThumbBadges() {
  const counts = new Map();
  for (const t of S.comments.threads) {
    if (t.resolved) continue;
    const i = K.located.get(t.id);
    if (i == null) continue;
    const c = counts.get(i) || { n: 0, pending: 0 };
    c.n++;
    if (t.status !== 'answered') c.pending++;
    counts.set(i, c);
  }
  for (const th of $$('.thumb', els.thumbs)) {
    const c = counts.get(Number(th.dataset.i));
    const b = $('.thumb-badge', th);
    b.hidden = !c;
    if (c) { b.innerHTML = `${ICON.comment}<span>${c.n}</span>`; b.classList.toggle('pending', !!c.pending); }
  }
}

function setScope(s) { K.scope = s; localStorage.setItem('scope', s); renderThreads(); }

function commentsChanged() {
  computeLocations();
  paintMarks();
  renderThumbBadges();
  renderThreads();
}

// ---------------------------------------------------------------- source editor

let editor = null;
let saveTimer = null, renderTimer = null, editorDirty = false, suppress = false, lastOwnWrite = 0;
const themeComp = new Compartment();
onTheme((isDark) => { if (editor) editor.dispatch({ effects: themeComp.reconfigure(isDark ? oneDark : []) }); });

function ensureEditor() {
  if (editor) return editor;
  editor = new EditorView({
    parent: $('#deck-editor'),
    state: EditorState.create({
      doc: K.source,
      extensions: [
        basicSetup, keymap.of([indentWithTab]), EditorView.lineWrapping,
        markdown({ base: markdownLanguage, codeLanguages: languages }),
        themeComp.of(dark.matches ? oneDark : []),
        EditorView.updateListener.of((u) => {
          if (u.docChanged && !suppress) {
            K.source = u.state.doc.toString();
            editorDirty = true;
            clearTimeout(saveTimer); saveTimer = setTimeout(save, 700);
            clearTimeout(renderTimer); renderTimer = setTimeout(() => rerender(), 250);
          }
          if (u.selectionSet && !suppress && u.view.hasFocus) {
            const line = u.state.doc.lineAt(u.state.selection.main.head).number - 1;
            const i = slideAtLine(K.parsed, line);
            if (i !== K.cur) go(i, { fromEditor: true });
          }
        }),
      ],
    }),
  });
  return editor;
}
function setEditorContent(text) {
  const ed = ensureEditor();
  if (ed.state.doc.toString() === text) return;
  suppress = true;
  const head = Math.min(ed.state.selection.main.head, text.length);
  ed.dispatch({ changes: { from: 0, to: ed.state.doc.length, insert: text }, selection: { anchor: head } });
  suppress = false;
}
function editorToSlide(i) {
  const s = K.parsed.slides[i];
  if (!s || !editor) return;
  const line = Math.min((s.fmLines ? s.fmLines[0] : s.start) + 1, editor.state.doc.lines);
  const pos = editor.state.doc.line(line).from;
  suppress = true;
  editor.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 40 }) });
  suppress = false;
}
// Claude's edits while this file is open in the editor: change the editor's text (your cursor and
// unsaved typing stay), then save. Returns one boolean per pair, or null when not editing this file.
function editInEditor(rel, pairs) {
  if (!editor || !(K.editorOpen && K.openRel === rel)) return null;
  const results = pairs.map(({ find, replace }) => {
    const text = editor.state.doc.toString();
    const at = text.indexOf(find);
    if (at === -1 || text.indexOf(find, at + 1) !== -1) return false;
    editor.dispatch({ changes: { from: at, to: at + find.length, insert: replace } });
    return true;
  });
  if (results.some(Boolean)) { K.source = editor.state.doc.toString(); editorDirty = true; return save().then(() => results); }
  return results;
}

async function save() {
  clearTimeout(saveTimer);
  if (!editorDirty || !K.openRel) return;
  editorDirty = false;
  lastOwnWrite = Date.now();
  await api.write(K.openRel, K.source);
}
function setEditor(open, { quiet = false } = {}) {
  K.editorOpen = open;
  if (!quiet) localStorage.setItem('editorOpen', open ? '1' : '0');
  document.body.classList.toggle('editor-open', open);
  els.editBtn.classList.toggle('on', open);
  els.editBtn.textContent = open ? 'Read' : 'Edit'; // same button and words as documents
  // Four columns leave the slide tiny: the slide list steps aside while the editor is open.
  if (open && !document.body.classList.contains('hide-sidebar')) { document.body.classList.add('hide-sidebar'); K.hidSidebar = true; }
  if (!open && K.hidSidebar) { document.body.classList.remove('hide-sidebar'); K.hidSidebar = false; }
  if (open) { setEditorContent(K.source); requestAnimationFrame(() => { editorToSlide(K.cur); fitStage(); }); }
  else { save(); requestAnimationFrame(fitStage); }
}

async function externalChange(kind) {
  if (kind !== 'change' && kind !== 'add') return;
  const text = await api.read(S.rel);
  if (text === K.source) return;
  if (editorDirty || Date.now() - lastOwnWrite < 300) return; // our pending edit wins; it is saved shortly
  K.source = text;
  rerender();
  if (K.editorOpen) setEditorContent(text);
}

// ---------------------------------------------------------------- present mode

function clickTargets(root) {
  const steps = [];
  for (const el of $$('v-click, [v-click], v-clicks, v-after, [v-after]', root)) {
    if (el.tagName === 'V-CLICKS') {
      const list = el.querySelector('ul, ol');
      const kids = list ? [...list.children] : [...el.children];
      kids.forEach((k) => steps.push([k]));
    } else if (el.tagName === 'V-AFTER' || el.hasAttribute('v-after')) {
      if (steps.length) steps.at(-1).push(el); else steps.push([el]);
    } else steps.push([el]);
  }
  return steps;
}

function fitPresent() {
  const c = $('.slide-canvas', els.presentInner);
  if (!c) return;
  const s = Math.min(window.innerWidth / K.W, window.innerHeight / K.H);
  els.presentInner.style.width = `${K.W * s}px`;
  els.presentInner.style.height = `${K.H * s}px`;
  c.style.transform = `scale(${s})`;
}

function renderPresent() {
  const p = K.present;
  els.presentInner.replaceChildren(canvasEl(K.cur));
  p.steps = clickTargets(els.presentInner);
  if (p.step === 'end') p.step = p.steps.length;
  renderPresentStep();
  fitPresent();
}
function renderPresentStep() {
  const p = K.present;
  if (!p) return;
  p.steps.forEach((g, k) => g.forEach((el) => el.classList.toggle('vc-hidden', k >= p.step)));
  els.presentHud.textContent = `${K.cur + 1} / ${K.parsed.slides.length}${p.steps.length ? `  ·  ${p.step}/${p.steps.length}` : ''}`;
}

function presentStep(d) {
  const p = K.present;
  if (!p) return;
  if (d > 0) {
    if (p.step < p.steps.length) { p.step++; renderPresentStep(); return; }
    if (K.cur < K.parsed.slides.length - 1) { K.cur++; p.step = 0; renderPresent(); }
  } else {
    if (p.step > 0) { p.step--; renderPresentStep(); return; }
    if (K.cur > 0) { K.cur--; p.step = 'end'; renderPresent(); }
  }
}

function startPresent() {
  if (!active() || !K.parsed.slides.length) return;
  K.present = { step: 0, steps: [] };
  els.presentRoot.hidden = false;
  document.body.classList.add('presenting');
  api.fullscreen(true);
  renderPresent();
  setTimeout(fitPresent, 400);
}
function stopPresent() {
  if (!K.present) return;
  K.present = null;
  els.presentRoot.hidden = true;
  document.body.classList.remove('presenting');
  api.fullscreen(false);
  renderMain();
  if (K.scope === 'slide') renderThreads();
}

// ---------------------------------------------------------------- PDF export

async function exportPdf() {
  if (!active()) return;
  const pages = K.parsed.slides.map((_, i) => h('div', { class: 'print-page', style: `width:${K.W}px;height:${K.H}px` }, canvasEl(i)));
  els.printRoot.replaceChildren(...pages);
  const style = h('style', { id: 'print-size' }, `@page { size: ${K.W}px ${K.H}px; margin: 0; }`);
  document.head.append(style);
  document.body.classList.add('printing');
  try {
    await Promise.all($$('img', els.printRoot).map((im) => (im.complete ? null : new Promise((r) => { im.onload = im.onerror = r; }))));
    const out = await api.pdf(S.rel, { width: K.W, height: K.H });
    if (out) flash('Exported ' + out.split('/').pop());
  } catch (e) { flash('Export failed: ' + e.message); }
  finally {
    document.body.classList.remove('printing');
    style.remove();
    els.printRoot.replaceChildren();
  }
}

// ---------------------------------------------------------------- wiring

export function initDeckView(sh) {
  shell = sh;
  new ResizeObserver(() => { fitStage(); if (K.present) fitPresent(); }).observe(els.stage);
  window.addEventListener('resize', () => K.present && fitPresent());
  document.addEventListener('mouseup', (e) => { if (active()) onMouseUp(e); });
  els.presentRoot.addEventListener('click', (e) => presentStep(e.clientX < window.innerWidth / 4 ? -1 : 1));
  for (const b of $$('#scope button')) b.addEventListener('click', () => setScope(b.dataset.scope));
  $('#comment-slide').addEventListener('click', () => startDraft('slide'));
  $('#export-pdf').addEventListener('click', exportPdf);
  $('#present').addEventListener('click', startPresent);

  document.addEventListener('keydown', (e) => {
    if (!active()) return;
    if (K.present) {
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); presentStep(1); }
      else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) { e.preventDefault(); presentStep(-1); }
      else if (e.key === 'Escape') stopPresent();
      return;
    }
    if (e.key === 'Escape') { if (K.selImg && !$('.overlay')) selectImage(null); return; }
    if (e.target.closest?.('textarea, input, .cm-editor, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey || $('.overlay')) return;
    if (['ArrowRight', 'ArrowDown', 'PageDown'].includes(e.key)) { e.preventDefault(); go(K.cur + 1); }
    else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); go(K.cur - 1); }
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(K.parsed.slides.length - 1);
  });

  // Links inside slides open externally (or jump to a slide number); never navigate the app.
  document.addEventListener('click', (e) => {
    if (!active()) return;
    const a = e.target.closest?.('a[href]');
    if (!a || !a.closest('.slide-canvas, #notes, .msg-body')) return;
    e.preventDefault();
    const href = a.getAttribute('href');
    if (/^https?:/i.test(href)) api.openExternal(href);
    else if (/^#?\d+$/.test(href)) go(Number(href.replace('#', '')) - 1);
  });
}

export const deckView = {
  state: K,
  open, close, save, renderThreads, commentsChanged, externalChange, paintMarks, editInEditor,
  go, startDraft, selectImage, setScope, setEditor, startPresent, stopPresent, presentStep, exportPdf, rerender, fitStage,
  toggleEdit: () => setEditor(!K.editorOpen),
  togglePresent: () => (K.present ? stopPresent() : startPresent()),
  // Where each thread currently is (slide index), sent with "ask" so Claude sees the right slide.
  where: () => Object.fromEntries([...K.located].filter(([, v]) => v != null)),
};
