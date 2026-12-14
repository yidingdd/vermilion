// Document view: Obsidian-like reading mode with comment marks, a CodeMirror
// edit mode, ⌘F find, and (in Learn vaults) Answer: slots graded inline, the
// document review and the review-session picker.
import { renderDoc, renderComment } from './markdown.js';
import { autoReattach, textNodes, rangeAt, anchorFromRange, locate, highlight, fullText } from './anchor.js';
import { findSlots, writeSlot, removeGrade, slotKey, isGradeRequest, gradeFirst, GRADE_AGAIN } from './answers.mjs';
import { placeFloat, api, $, h, S, flash, modal, closeModal, fmtTime, composer, dark, onTheme } from './ui.js';
import { threadCard, threadStatus, pendingThreads, renderPanelChrome, keepTyping, panelThreads, isUnread, markSeen } from './threads.js';
import { EditorView, basicSetup } from 'codemirror';
import { keymap } from '@codemirror/view';
import { EditorState, Compartment } from '@codemirror/state';
import { indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { oneDark } from '@codemirror/theme-one-dark';

const D = {
  source: '',
  mode: localStorage.getItem('mode') || 'read', // 'read' | 'edit'
  dirty: false,
  located: new Map(), // threadId -> top offset in doc, or null if orphaned
  slots: [],
  editingSlot: null,
  binding: null,
};

const els = {
  doc: $('#doc'),
  docScroll: $('#doc-scroll'),
  editorHost: $('#doc-editor'),
  threads: $('#threads'),
  floatBtn: $('#float-comment'),
  editBtn: $('#edit-toggle'),
  responder: $('#responder'),
  reviewBox: $('#review-box'),
  reviewBtn: $('#review-doc'),
};

let shell = null; // { ask, openFile, filesHas }
const active = () => S.kind === 'doc' && S.rel;
const learnOn = () => S.learn;

// ---------------------------------------------------------------- open / render

async function open({ source, line, align } = {}) {
  D.source = source;
  D.dirty = false;
  D.editingSlot = null;
  document.body.classList.toggle('mode-edit', D.mode === 'edit');
  els.editBtn.textContent = D.mode === 'edit' ? 'Read' : 'Edit';
  els.editBtn.title = D.mode === 'edit' ? 'Back to reading ⌘E' : 'Edit source ⌘E';
  if (learnOn()) { D.binding = await api.sessions.binding(S.rel); renderResponder(); }
  if (D.mode === 'edit') setEditorContent(D.source);
  renderDocument();
  els.docScroll.scrollTop = 0;
  if (line != null) scrollToLine(line, align);
  renderThreads();
}

async function close() {
  await save();
  findClose();
  els.floatBtn.hidden = true;
}

function resolveRelative(href) {
  const base = S.rel.split('/').slice(0, -1);
  for (const part of decodeURI(href).split('/')) {
    if (part === '..') base.pop();
    else if (part && part !== '.') base.push(part);
  }
  return base.join('/');
}

function renderDocument() {
  if (!active()) return;
  els.doc.innerHTML = renderDoc(D.source);
  // Images and links relative to the note.
  for (const img of els.doc.querySelectorAll('img[src]')) {
    const src = img.getAttribute('src');
    if (!/^[a-z]+:/i.test(src)) img.src = 'file://' + S.vault + '/' + resolveRelative(src);
  }
  for (const a of els.doc.querySelectorAll('a[href]')) {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      const href = a.getAttribute('href');
      if (href.startsWith('#')) {
        els.doc.querySelector(`[id="${CSS.escape(href.slice(1))}"]`)?.scrollIntoView({ behavior: 'smooth' });
      } else if (/^[a-z]+:/i.test(href)) api.openExternal(href);
      else {
        const rel = resolveRelative(href.split('#')[0]);
        if (S.files.includes(rel)) shell.openFile(rel);
      }
    });
  }
  // Heading ids for in-page anchors.
  for (const hd of els.doc.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    hd.id = hd.textContent.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, '-');
  }
  for (const c of els.doc.querySelectorAll('.callout.is-collapsible > .callout-title')) {
    c.addEventListener('click', () => c.parentElement.classList.toggle('is-collapsed'));
  }
  D.editingSlot = null;
  D.slots = [];
  if (learnOn()) decorateAnswers();
  paintMarks();
}

// ---------------------------------------------------------------- Learn: Answer: slots (answer in place, graded inline)
// The grade lives in the Markdown file as a [!claude] callout under the answer
// (main writes it). The app shows that callout in a feedback box. A comment
// thread (kind: 'grade') carries running state + full history for Review.

const gradeThread = (slot) => S.comments.threads.filter((t) => t.kind === 'grade' && t.slot === slotKey(slot)).at(-1);
const slotWrap = (idx) => els.doc.querySelector(`.answer-slot[data-slot="${idx}"]`);
const slotFeedback = (idx) => els.doc.querySelector(`.answer-feedback[data-slot="${idx}"]`);

function decorateAnswers() {
  D.slots = findSlots(D.source);
  const blocks = [...els.doc.children];
  const inRange = (b, s, e) => b.dataset.line != null && Number(b.dataset.line) >= s && Number(b.dataset.line) < e;
  D.slots.forEach((slot, idx) => {
    const mine = blocks.filter((b) => inRange(b, slot.line, slot.end));
    if (!mine.length) return;
    const wrap = h('div', { class: 'answer-slot' + (slot.body ? '' : ' empty'), 'data-slot': idx });
    mine[0].before(wrap);
    wrap.append(...mine);
    wrap.prepend(h('div', { class: 'answer-bar comment-ui' },
      h('button', { onclick: () => editAnswer(idx) }, slot.body ? '✎ Edit' : '✎ Answer')));
    if (!slot.body) mine[0].append(h('span', { class: 'answer-placeholder comment-ui', onclick: () => editAnswer(idx) }, 'Click to answer…'));

    // The grade callout(s) from the file move into the feedback box.
    const body = h('div', { class: 'grade-body' });
    if (slot.grade) {
      for (const c of blocks.filter((b) => inRange(b, slot.grade.start, slot.grade.end))) {
        const content = c.querySelector(':scope > .callout-content');
        if (content) body.append(h('div', { class: 'grade-part' }, ...content.childNodes));
        c.remove();
      }
    }
    wrap.after(h('div', { class: 'answer-feedback' + (slot.grade ? ' has-grade' : ''), 'data-slot': idx },
      h('div', { class: 'grade-head comment-ui' }), body, h('div', { class: 'grade-foot comment-ui' })));
  });
  renderGrades();
}

// Head (title, status, buttons) and foot (follow-up box) depend on thread state;
// the grade text itself only changes when the file does.
function renderGrades() {
  const focused = document.activeElement;
  const keep = focused?.closest?.('.answer-feedback') && focused.tagName === 'TEXTAREA'
    ? { slot: focused.closest('.answer-feedback').dataset.slot, value: focused.value } : null;

  D.slots.forEach((slot, idx) => {
    const box = slotFeedback(idx);
    if (!box) return;
    const head = box.querySelector('.grade-head');
    const foot = box.querySelector('.grade-foot');
    const t = gradeThread(slot);
    const busy = t?.status === 'running';
    const followup = busy && !isGradeRequest(t.messages.at(-1));
    box.classList.toggle('is-running', busy);
    box.classList.toggle('is-empty', !slot.grade && !busy && !(t?.status === 'error'));

    const headKids = [];
    if (slot.grade || busy || t?.status === 'error') {
      headKids.push(h('span', { class: 'grade-title' }, 'Claude grade'));
      if (busy) headKids.push(h('span', { class: 'grade-status' }, h('span', { class: 'spinner' }), followup ? ' Answering follow-up…' : ' Grading…'));
      headKids.push(h('span', { class: 'spacer' }));
      if (busy) headKids.push(h('button', { class: 'icon', title: 'Cancel', onclick: () => api.cancel(S.rel) }, 'Cancel'));
      else {
        if (slot.body) headKids.push(h('button', { class: 'icon', title: 'Regrade the current answer', onclick: () => gradeAnswer(idx, { force: true }) }, '↻'));
        if (slot.grade) headKids.push(h('button', { class: 'icon', title: 'Delete this grade from the file', onclick: () => deleteGrade(idx) }, '🗑'));
      }
    }
    head.replaceChildren(...headKids);

    const footKids = [];
    if (t?.status === 'error') footKids.push(h('div', { class: 'error' }, t.error || 'Error', ' ', h('button', { class: 'small', onclick: () => shell.ask([t.id]) }, 'Retry')));
    if (!busy) {
      if (slot.grade) {
        footKids.push(composer({
          placeholder: 'Questions about the grade? Follow up here…', hint: 'Enter to submit · Shift+Enter for newline · the reply goes under the grade',
          onSubmit: (v) => followUp(idx, v),
        }));
      } else if (slot.body && D.editingSlot !== idx && t?.status !== 'error') {
        footKids.push(h('button', { class: 'small', onclick: () => gradeAnswer(idx) }, 'Ask Claude to grade'));
      }
    }
    foot.replaceChildren(...footKids);
  });

  if (keep) {
    const ta = slotFeedback(keep.slot)?.querySelector('textarea');
    if (ta) { ta.value = keep.value; ta.focus(); }
  }
}

function slotAnchor(idx) {
  const slot = D.slots[idx];
  const wrap = slotWrap(idx);
  const blocks = [...wrap.children].filter((b) => !b.classList.contains('comment-ui'));
  if (!blocks.length) return null;
  const r = document.createRange();
  r.setStartBefore(blocks[0]);
  r.setEndAfter(blocks.at(-1));
  const anchor = anchorFromRange(els.doc, r);
  if (anchor) anchor.lines = [slot.line, slot.grade ? slot.grade.end : slot.end];
  return anchor;
}

function editAnswer(idx) {
  const slot = D.slots[idx];
  const wrap = slotWrap(idx);
  if (!slot || !wrap) return;
  if (D.editingSlot != null && D.editingSlot !== idx) { flash('Submit or cancel the answer you are writing first'); return; }
  D.editingSlot = idx;
  renderGrades();
  const ta = h('textarea', { class: 'answer-input', placeholder: 'Write your answer… (Markdown and $math$ supported)' });
  ta.value = slot.body;
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.max(ta.scrollHeight + 2, 80) + 'px'; };
  ta.addEventListener('input', grow);
  const finish = async (keep) => {
    const changed = ta.value.trimEnd() !== slot.body;
    if (!keep && changed && !confirm('Discard these changes?')) return;
    let saved = false;
    if (keep && changed) {
      // Always edit the file as it is on disk now: a grade may have been written meanwhile.
      if (!D.dirty) D.source = await api.read(S.rel);
      const cur = findSlots(D.source);
      const target = cur.find((s) => s.question === slot.question && s.line === slot.line) || cur.find((s) => s.question === slot.question);
      if (!target) { flash('Cannot find this question in the file (was it edited?); the answer was not saved'); return; }
      D.source = writeSlot(D.source, target, ta.value);
      D.dirty = true;
      await save();
      saved = true;
    }
    const scroll = els.docScroll.scrollTop;
    renderDocument();
    els.docScroll.scrollTop = scroll;
    renderThreads();
    // Submitting an answer = asking for a grade, right away.
    if (saved && ta.value.trim()) {
      const i = D.slots.findIndex((s) => s.question === slot.question);
      if (i >= 0) gradeAnswer(i);
    }
  };
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  wrap.classList.add('editing');
  wrap.replaceChildren(h('div', { class: 'answer-editor comment-ui' },
    h('div', { class: 'answer-label' }, 'Answer'),
    ta,
    h('div', { class: 'answer-foot' },
      h('span', { class: 'hint' }, '⌘Enter to submit and grade · Esc to cancel'),
      h('span', { class: 'spacer' }),
      h('button', { onclick: () => finish(false) }, 'Cancel'),
      h('button', { class: 'primary', onclick: () => finish(true) }, 'Submit'))));
  grow();
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}

async function gradeAnswer(idx, { force = false } = {}) {
  const slot = D.slots[idx];
  if (!slot || !slot.body || !slotWrap(idx)) return;
  const anchor = slotAnchor(idx);
  if (!anchor) return;
  const rel = S.rel;
  let id;
  const existing = gradeThread(slot);
  if (existing && existing.status === 'running') return;
  if (existing) {
    id = existing.id;
    const changed = existing.anchor?.quote !== anchor.quote;
    await api.comments.updateAnchor(rel, id, anchor);
    const last = existing.messages.at(-1);
    if (last.role !== 'user' || !isGradeRequest(last)) {
      if (!changed && !force && slot.grade) return;
      await api.comments.reply(rel, id, GRADE_AGAIN);
    }
  } else {
    const data = await api.comments.add(rel, anchor, gradeFirst(slot.label), { kind: 'grade', slot: slotKey(slot), question: slot.question });
    id = data.threads.at(-1).id;
  }
  shell.ask([id]);
}

async function followUp(idx, text) {
  const slot = D.slots[idx];
  const anchor = slotAnchor(idx);
  if (!slot || !anchor) return;
  const rel = S.rel;
  const t = gradeThread(slot);
  let id;
  if (t && t.status !== 'running') {
    id = t.id;
    await api.comments.updateAnchor(rel, id, anchor);
    await api.comments.reply(rel, id, text);
  } else if (!t) {
    // A grade that came from the file (e.g. written by another agent): start a thread for the follow-up.
    const data = await api.comments.add(rel, anchor, text, { kind: 'grade', slot: slotKey(slot), question: slot.question });
    id = data.threads.at(-1).id;
  } else return;
  shell.ask([id]);
}

async function deleteGrade(idx) {
  if (!confirm('Delete the grade under this question from the file? (The grading history is kept for Review.)')) return;
  if (!D.dirty) D.source = await api.read(S.rel);
  const slot = findSlots(D.source).find((s) => s.question === D.slots[idx].question);
  if (!slot) return;
  D.source = removeGrade(D.source, slot);
  D.dirty = true;
  await save();
  const scroll = els.docScroll.scrollTop;
  renderDocument();
  els.docScroll.scrollTop = scroll;
}

function scrollToLine(line, align = 'center') {
  const blocks = [...els.doc.querySelectorAll('[data-line]')];
  let best = null;
  for (const b of blocks) {
    const s = Number(b.dataset.line), e = Number(b.dataset.lineEnd);
    if (s <= line && line < e) best = b; // keep innermost
  }
  best = best || blocks.find((b) => Number(b.dataset.line) >= line);
  if (best) {
    best.scrollIntoView({ block: align });
    best.classList.add('flash');
    setTimeout(() => best.classList.remove('flash'), 1200);
  }
}

// ---------------------------------------------------------------- comment marks in the document

function paintMarks() {
  for (const m of els.doc.querySelectorAll('mark.cmt')) m.replaceWith(...m.childNodes);
  els.doc.normalize();
  D.located = new Map();
  const text = fullText(els.doc);
  const visible = S.comments.threads.filter((t) => t.kind !== 'grade' && (!t.resolved || S.showResolved));
  const refresh = [];
  S.orphans = new Set();
  for (const t of visible) {
    const loc = t.anchor ? (locate(text, t.anchor) || followEdits(t, text) || autoReattach(text, t.anchor, offsetOfLine(t.anchor.lines?.[0]))) : null;
    if (!loc) { D.located.set(t.id, null); S.orphans.add(t.id); continue; }
    const fresh = freshAnchor(t.anchor, text, loc);
    if (fresh) refresh.push({ id: t.id, anchor: fresh });
    const marks = highlight(els.doc, loc[0], loc[1], {
      class: `cmt status-${threadStatus(t)}${t.id === S.activeThread ? ' active' : ''}`,
      'data-thread': t.id,
    });
    for (const m of marks) m.addEventListener('click', (e) => { e.stopPropagation(); focusThread(t.id, { scrollDoc: false }); });
    marks.at(-1)?.classList.add('tail'); // state marker goes after the last piece (styles only)
    D.located.set(t.id, marks[0] ? marks[0].getBoundingClientRect().top + els.docScroll.scrollTop - els.docScroll.getBoundingClientRect().top : 0);
  }
  if (S.draft) {
    const loc = locate(text, S.draft.anchor);
    if (loc) highlight(els.doc, loc[0], loc[1], { class: 'cmt status-draft', 'data-thread': 'draft' });
  }
  if (refresh.length) api.comments.updateAnchors(S.rel, refresh);
  paintChanged(text);
}

// Text offset where the source line `line` now renders (the block starting at or before it), or null.
function offsetOfLine(line) {
  if (line == null) return null;
  let el = null;
  for (const b of els.doc.querySelectorAll('[data-line]')) { if (Number(b.dataset.line) <= line) el = b; else break; }
  if (!el) return null;
  let pos = 0;
  for (const n of textNodes(els.doc)) { if (el.contains(n)) return pos; pos += n.data.length; }
  return null;
}

// Passages Claude rewrote that you have not looked at yet (the card still has its unread dot):
// a faint wash over the new text, drawn with CSS highlights so the DOM is untouched.
const plainOf = (md) => md.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~]+/g, '').replace(/^\s*(#+|[-*+]|\d+\.)\s+/gm, '');
function paintChanged(text) {
  if (!window.CSS?.highlights) return;
  const ranges = [];
  for (const t of S.comments.threads) {
    if (!isUnread(t)) continue;
    for (const m of t.messages) for (const e of m.edits || []) {
      if (e.status !== 'applied') continue;
      const line = plainOf(e.replace).split('\n').map((x) => x.trim()).sort((a, b) => b.length - a.length)[0];
      if (!line || line.length < 3) continue;
      const at = text.indexOf(line);
      const r = at >= 0 && rangeAt(els.doc, at, at + line.length);
      if (r) ranges.push(r);
    }
  }
  if (ranges.length) CSS.highlights.set('claude-changed', new Highlight(...ranges)); else CSS.highlights.delete('claude-changed');
}

// The commented text was rewritten by a suggested edit applied in Vermilion: we know exactly what it became.
// If the edit replaced text that contained the quote, the comment now covers the replacement; if the edit
// changed part of the quote, the quote carries the same change.
const renderedTextCache = new Map();
function renderedText(md) {
  if (!renderedTextCache.has(md)) {
    const div = document.createElement('div');
    div.innerHTML = renderDoc(md);
    renderedTextCache.set(md, fullText(div));
  }
  return renderedTextCache.get(md);
}
const squash = (x) => x.replace(/\s+/g, ' ').trim();
function followEdits(t, text) {
  const applied = S.comments.threads
    .flatMap((x) => x.messages.flatMap((m) => (m.edits || []).filter((e) => e.status === 'applied')))
    .sort((a, b) => (b.appliedAt || '').localeCompare(a.appliedAt || ''));
  const q = squash(t.anchor.quote);
  for (const e of applied) {
    const f = squash(renderedText(e.find)), r = squash(renderedText(e.replace));
    if (!f || !r) continue;
    const quote = f.includes(q) ? r : q.includes(f) ? q.replace(f, r) : null;
    if (!quote) continue;
    const loc = locate(text, { quote, prefix: t.anchor.prefix, suffix: t.anchor.suffix });
    if (loc) { loc.how = 'edit'; return loc; }
  }
  return null;
}

// Keep the stored anchor in step with the text it was found at, so later edits are measured from the current
// wording, not the original one. The original quote is kept once, the first time the wording changes.
function freshAnchor(old, text, loc) {
  const [s0, e0] = loc;
  const quote = text.slice(s0, e0), prefix = text.slice(Math.max(0, s0 - 40), s0), suffix = text.slice(e0, e0 + 40);
  if (quote === old.quote && prefix === old.prefix && suffix === old.suffix) return null;
  const fresh = { ...old, quote, prefix, suffix };
  if (quote !== old.quote) {
    if (fresh.originalQuote == null) fresh.originalQuote = old.quote;
    fresh.followed = loc.how === 'edit' ? 'edit' : loc.how === 'auto' ? 'auto' : 'fuzzy';
  }
  return fresh;
}

// Re-attach: point an existing comment at newly selected text (a lost comment, or one on the wrong passage).
function beginReattach(id) {
  S.reattach = id;
  S.activeThread = id;
  renderThreads();
  flash('Select the new text, then click “Attach here” (Esc cancels)', 5000);
}
function cancelReattach() {
  if (!S.reattach) return;
  S.reattach = null;
  els.floatBtn.hidden = true;
  renderThreads();
}
async function attachHere(anchor) {
  const t = S.comments.threads.find((x) => x.id === S.reattach);
  S.reattach = null;
  window.getSelection().removeAllRanges();
  if (!t) return;
  const old = t.anchor || {};
  await api.comments.updateAnchor(S.rel, t.id, { ...anchor, originalQuote: old.originalQuote ?? old.quote, followed: 'manual' });
  flash('Comment moved to the selected text');
}

function focusThread(id, { scrollDoc = true } = {}) {
  const changed = S.activeThread !== id;
  S.activeThread = id;
  for (const m of els.doc.querySelectorAll('mark.cmt')) m.classList.toggle('active', m.dataset.thread === id);
  document.body.classList.remove('hide-comments'); localStorage.setItem('hideComments', '');
  if (changed) { renderThreads(); paintChanged(fullText(els.doc)); } // the active card expands; the rest stay compact
  if (scrollDoc) { jumpToThread(id); return; }
  if (alignedMode()) {
    // The active card sits beside its passage; bring the passage into view if it is off screen.
    const m = els.doc.querySelector(`mark.cmt[data-thread="${id}"]`);
    const r = m?.getBoundingClientRect(), v = els.docScroll.getBoundingClientRect();
    if (r && (r.top < v.top || r.bottom > v.bottom)) jumpToThread(id);
  }
}

function clearActive() {
  if (!S.activeThread) return;
  S.activeThread = null;
  for (const m of els.doc.querySelectorAll('mark.cmt.active')) m.classList.remove('active');
  renderThreads();
}

// Jump (not smooth-scroll) to a thread's passage: open any collapsed callout that
// hides it, centre it, and flash it. Falls back to the anchor's line when the
// quote can no longer be found, and scrolls the editor in edit mode.
function jumpToThread(id) {
  const t = S.comments.threads.find((x) => x.id === id);
  const line = t?.anchor?.lines?.[0];
  if (D.mode === 'edit') {
    if (line == null) return;
    const ed = ensureEditor();
    const l = ed.state.doc.line(Math.min(line + 1, ed.state.doc.lines));
    ed.dispatch({ effects: EditorView.scrollIntoView(l.from, { y: 'center' }) });
    return;
  }
  const marks = [...els.doc.querySelectorAll(`mark.cmt[data-thread="${id}"]`)];
  if (!marks.length) { if (line != null) scrollToLine(line); return; }
  for (const m of marks) {
    for (let c = m.closest('.callout.is-collapsed'); c; c = c.parentElement?.closest('.callout.is-collapsed')) c.classList.remove('is-collapsed');
  }
  marks[0].scrollIntoView({ block: 'center' });
  for (const m of marks) { m.classList.remove('flash'); void m.offsetWidth; m.classList.add('flash'); }
  setTimeout(() => marks.forEach((m) => m.classList.remove('flash')), 1200);
}

// ---------------------------------------------------------------- selection -> comment

function currentSelectionRange() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  if (!els.doc.contains(r.commonAncestorContainer)) return null;
  return r;
}

function onMouseUp(e) {
  if (D.mode !== 'read') return;
  if (els.floatBtn.contains(e.target)) return;
  if (e.target.closest?.('.answer-editor')) { els.floatBtn.hidden = true; return; }
  setTimeout(() => {
    const r = currentSelectionRange();
    if (!r) { els.floatBtn.hidden = true; return; }
    const rects = r.getClientRects(); const rect = rects[rects.length - 1] || r.getBoundingClientRect();
    const textRight = Math.max(...[...els.doc.children].map((c) => c.getBoundingClientRect().right).filter(Number.isFinite), 0);
    placeFloat(els.floatBtn, rect, S.reattach ? 'clip' : 'comment', S.reattach ? 'Attach here' : 'Comment', { left: textRight, right: els.docScroll.getBoundingClientRect().right - 14 });
  }, 0);
}

function startDraft() {
  els.floatBtn.hidden = true;
  if (D.mode !== 'read') { flash('Comments need a text selection in reading mode'); return; }
  const r = currentSelectionRange();
  if (!r) { flash('Select some text first'); return; }
  const anchor = anchorFromRange(els.doc, r);
  if (!anchor) return;
  if (S.reattach) { attachHere(anchor); return; }
  window.getSelection().removeAllRanges();
  S.draft = { anchor };
  document.body.classList.remove('hide-comments'); localStorage.setItem('hideComments', '');
  paintMarks();
  renderThreads();
  requestAnimationFrame(() => $('.draft textarea', els.threads)?.focus());
}

// ---------------------------------------------------------------- threads panel

const clip = (q, n = 180) => (q.length > n ? q.slice(0, n) + '…' : q);
const anchorView = (a) => {
  const q = a?.quote || '';
  if (!q) return null;
  const was = a.originalQuote && a.originalQuote !== q
    ? h('div', { class: 'quote-was', title: a.originalQuote }, (a.followed === 'manual' ? 'Moved from: ' : a.followed === 'auto' ? 'The original text is gone; re-attached here automatically. Was: ' : 'Text changed since the comment. Was: ') + clip(a.originalQuote, 120))
    : null;
  return h('div', { class: 'anchor-view' }, h('blockquote', { class: 'quote', title: q }, clip(q)), was);
};

// Panel layout. Reading: cards sit beside their passage in the margin, in document order, and scroll with the
// text (Google Docs style); only the active card is expanded. Editing, or the resolved drawer: a plain list.
const alignedMode = () => D.mode === 'read' && !S.showResolved;

function draftCard() {
  return h('div', { class: 'thread draft active', 'data-id': 'draft' },
    h('div', { class: 'thread-head' }, h('span', { class: 'badge draft' }, 'New comment')),
    anchorView(S.draft.anchor),
    composer({
      placeholder: 'Write your comment or question…', autofocus: true,
      onSubmit: async (v) => {
        const d = S.draft; S.draft = null;
        const data = await api.comments.add(S.rel, d.anchor, v);
        const id = data.threads.at(-1).id;
        S.activeThread = id; // the new thread stays open where the draft was
        if (S.replyMode === 'instant') shell.ask([id]);
      },
      onCancel: () => { S.draft = null; paintMarks(); renderThreads(); },
    }));
}

function renderThreads() {
  if (!active()) return;
  if (S.activeThread) markSeen(S.activeThread); // before counting To do
  renderPanelChrome();
  const aligned = alignedMode();
  keepTyping(els.threads, () => {
    // Learn grades live in the file under their answer; their threads are history for Review only.
    const threads = panelThreads(S.comments.threads.filter((t) => t.kind !== 'grade'));
    threads.sort((a, b) => {
      const la = D.located.get(a.id), lb = D.located.get(b.id);
      if (la == null && lb == null) return a.createdAt.localeCompare(b.createdAt);
      if (la == null) return 1;
      if (lb == null) return -1;
      return la - lb;
    });
    const cards = threads.map((t) => threadCard(t, {
      orphan: D.located.get(t.id) === null, anchorView, ask: shell.ask,
      collapsed: t.id !== S.activeThread,
      onClick: (x) => { if (x.id !== S.activeThread) focusThread(x.id, { scrollDoc: !aligned }); },
      reattach: D.mode === 'read' ? (x) => beginReattach(x.id) : null,
      cancelReattach,
    }));
    if (S.draft && !S.showResolved) cards.unshift(draftCard());
    els.threads.classList.toggle('aligned', aligned);
    if (!cards.length) {
      const msg = S.showResolved ? 'No resolved comments' : S.filter === 'todo' ? 'Nothing to do: no comment is waiting for you' : 'Select text → click “Comment” or press ⌘⇧M';
      els.threads.replaceChildren(h('div', { class: 'empty' }, msg));
    } else if (aligned) {
      els.threads.replaceChildren(h('div', { class: 'track' }, cards));
    } else {
      els.threads.replaceChildren(...cards);
    }
  });
  if (aligned) layoutCards(); else els.threads.querySelector('.thread.active')?.scrollIntoView({ block: 'nearest' });
  if (learnOn()) renderReview();
}

// Where each card wants to be: the top of its first highlight, in the coordinates of the panel's track.
// Cards then stack in order without overlapping; the active card gets its exact spot and the others make room.
const GAP = 8;
let layoutQueued = false;
function layoutCards() {
  const track = els.threads.querySelector('.track');
  if (!track || !alignedMode()) return;
  const cards = [...track.children];
  // The panel is kept scrolled exactly as far as the document, so a card at track y lines up with
  // text at viewport y when y = textViewportTop - panelViewportTop + documentScroll.
  const base = els.threads.getBoundingClientRect().top - els.docScroll.scrollTop;
  let tail = 0;
  const want = cards.map((c) => {
    const m = els.doc.querySelector(`mark.cmt[data-thread="${c.dataset.id}"]`);
    if (!m) return null;
    const y = m.getBoundingClientRect().top - base - 6; // card's top edge just above the line
    tail = Math.max(tail, y);
    return y;
  });
  // Text that can no longer be found: beside the block it used to be in (by its stored line), else at the end.
  want.forEach((y, i) => {
    if (y != null) return;
    const line = S.comments.threads.find((t) => t.id === cards[i].dataset.id)?.anchor?.lines?.[0];
    const blocks = line == null ? [] : [...els.doc.querySelectorAll('[data-line]')].filter((b) => Number(b.dataset.line) <= line);
    const b = blocks.at(-1);
    if (b) want[i] = b.getBoundingClientRect().top - base - 6;
    else { tail += 40; want[i] = tail; }
  });
  const order = cards.map((c, i) => i).sort((a, b) => want[a] - want[b]);
  const hgt = cards.map((c) => c.offsetHeight);
  const top = new Array(cards.length);
  const act = order.findIndex((i) => cards[i].classList.contains('active'));
  const fwd = (from) => { for (let k = from; k < order.length; k++) { const i = order[k], p = order[k - 1]; top[i] = Math.max(want[i], k ? top[p] + hgt[p] + GAP : 0); } };
  if (act < 0) fwd(0);
  else {
    const a = order[act];
    top[a] = Math.max(0, want[a]);
    fwd(act + 1);
    for (let k = act - 1; k >= 0; k--) { const i = order[k], n = order[k + 1]; top[i] = Math.min(want[i], top[n] - hgt[i] - GAP); }
  }
  let bottom = 0;
  order.forEach((i, k) => { cards[i].style.top = top[i] + 'px'; cards[i].style.order = k; bottom = Math.max(bottom, top[i] + hgt[i]); });
  track.style.height = Math.max(bottom + 40, els.docScroll.scrollHeight) + 'px';
  syncPanelScroll();
}
function queueLayout() {
  if (layoutQueued) return;
  layoutQueued = true;
  requestAnimationFrame(() => { layoutQueued = false; layoutCards(); });
}
function syncPanelScroll() {
  if (els.threads.classList.contains('aligned')) els.threads.scrollTop = els.docScroll.scrollTop;
}

function commentsChanged() {
  if (D.mode === 'read') { paintMarks(); if (learnOn()) renderGrades(); }
  renderThreads();
}

// ---------------------------------------------------------------- Learn: review + review session

function renderReview() {
  const d = S.comments;
  const answered = d.threads.filter((t) => t.messages.some((m) => m.role === 'claude')).length;
  els.reviewBtn.disabled = !S.rel || !answered || d.reviewStatus === 'running';
  els.reviewBtn.textContent = d.reviewStatus === 'running' ? 'Reviewing…' : 'Review document';
  const r = (d.reviews || []).at(-1);
  const parts = [];
  if (d.reviewStatus === 'running') parts.push(h('div', { class: 'review-card running' }, h('span', { class: 'spinner' }), ` Reviewing ${answered} threads (resolved ones included)…`));
  if (d.reviewError) parts.push(h('div', { class: 'review-card' }, h('div', { class: 'error' }, 'Review failed: ' + d.reviewError)));
  if (r) {
    const reviewed = d.threads.filter((t) => t.review && t.review.ts === r.ts);
    const count = (v) => reviewed.filter((t) => t.review.verdict === v).length;
    const badResolved = reviewed.filter((t) => t.resolved && t.review.verdict !== 'correct').length;
    const open = localStorage.getItem('reviewOpen') !== '0';
    parts.push(h('div', { class: 'review-card' + (open ? ' open' : '') },
      h('div', { class: 'review-head', onclick: () => { localStorage.setItem('reviewOpen', open ? '0' : '1'); renderReview(); } },
        h('b', {}, 'Review'), h('span', { class: 'when' }, fmtTime(r.ts)),
        h('span', { class: 'counts' }, `✓ ${count('correct')} · ~ ${count('partial')} · ✗ ${count('wrong')}`),
        r.usage ? h('span', { class: 'cost' }, '$' + r.usage.cost.toFixed(2)) : null,
        h('span', { class: 'chev' }, open ? '▾' : '▸')),
      open ? [
        badResolved && !S.showResolved ? h('button', { class: 'small warn', onclick: () => { S.showResolved = true; paintMarks(); renderThreads(); } }, `${badResolved} resolved answers have problems — show`) : null,
        h('div', { class: 'markdown-rendered review-summary', html: renderComment(r.summary) }),
        r.patternsEntry ? h('details', { class: 'patterns' },
          h('summary', {}, r.written ? '✓ Written to expression_patterns.md' : 'Pattern entry (preview)'),
          h('div', { class: 'markdown-rendered', html: renderComment(r.patternsEntry) }),
          r.written ? null : h('button', { class: 'primary small', onclick: async () => {
            try { const f = await api.writePatterns(S.rel, r.id); flash('Written to ' + f); } catch (e) { flash(String(e.message || e)); }
          } }, 'Write to _meta/expression_patterns.md')) : h('div', { class: 'muted' }, 'No pattern worth logging this time'),
      ] : null));
  }
  els.reviewBox.replaceChildren(...parts);
}

async function reviewDoc() {
  if (!active() || !learnOn()) return;
  if (pendingThreads().length && !confirm(`${pendingThreads().length} threads are still pending and the review will not include them. Continue?`)) return;
  const res = await api.review(S.rel);
  if (res?.error) flash(res.error);
}

const fmtTokens = (n) => (n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(n)) + ' tokens';
const ago = (ms) => {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 60) return m <= 1 ? 'just now' : `${m} min ago`;
  const hh = Math.round(m / 60);
  return hh < 48 ? `${hh} h ago` : `${Math.round(hh / 24)} days ago`;
};

function renderResponder() {
  const b = D.binding;
  if (!b) {
    els.responder.className = 'responder';
    els.responder.replaceChildren(h('span', { class: 'label' }, 'Review with'), h('span', { class: 'val muted' }, 'New session (no history)'), h('span', { class: 'chev' }, '▾'));
    return;
  }
  els.responder.className = 'responder bound' + (b.missing ? ' missing' : '');
  els.responder.replaceChildren(
    h('span', { class: 'label' }, 'Review with · ' + (b.mode === 'continue' ? 'continue' : 'fork')),
    h('span', { class: 'val', title: b.first || '' }, b.missing ? 'The linked session no longer exists' : b.first),
    b.missing ? null : h('span', { class: 'meta' }, fmtTokens(b.tokens)),
    h('span', { class: 'chev' }, '▾'));
}

async function chooseResponder() {
  if (!active() || !learnOn()) return;
  const rel = S.rel;
  const sessions = await api.sessions.list(rel);
  let mode = D.binding?.mode || 'fork';
  modal((box) => {
    box.classList.add('wide');
    const list = h('div', { class: 'list' });
    const pick = async (binding) => {
      closeModal();
      D.binding = await api.sessions.bind(rel, binding);
      renderResponder();
      renderThreads();
    };
    const modeRow = h('div', { class: 'mode-row' },
      ...[['fork', 'fork (recommended)', 'Answers with this session\'s memory without writing back to it'],
        ['continue', 'continue', 'Appends the Q&A to the original session; use only when it is not open in a terminal']].map(([v, label, desc]) =>
        h('label', { class: 'mode-opt' },
          h('input', { type: 'radio', name: 'mode', value: v, checked: mode === v, onchange: () => { mode = v; } }),
          h('b', {}, label), h('span', {}, desc))));
    const cur = D.binding?.sessionId;
    const rows = [
      h('div', { class: 'item' + (!cur ? ' sel' : ''), onclick: () => pick(null) },
        h('span', { class: 'name' }, 'New session (no history)'), h('span', { class: 'path' }, 'Reads progress.md / expression_patterns.md as background · cheapest')),
    ];
    if (sessions.length) rows.push(h('div', { class: 'group' }, 'Sessions for this topic'));
    for (const s of sessions) {
      const fresh = Date.now() - s.mtime < 10 * 60000;
      rows.push(h('div', {
        class: 'item session' + (s.id === cur ? ' sel' : ''),
        onclick: () => {
          if (mode === 'continue' && fresh && !confirm('This session was active in the last 10 minutes and may be open in a terminal. Continuing would fork the two histories. Continue anyway?')) return;
          pick({ sessionId: s.id, cwd: s.cwd, mode });
        },
      },
      h('div', { class: 'srow' },
        h('span', { class: 'name' }, s.first),
        h('span', { class: 'path' }, `${ago(s.mtime)} · ${s.turns} turns · ${fmtTokens(s.tokens)}${s.scope === 'vault' ? ' · vault root' : ''}${fresh ? ' · 🟢 may be open' : ''}`))));
    }
    if (!sessions.length) rows.push(h('div', { class: 'empty' }, 'No saved Claude sessions for this topic yet'));
    list.append(...rows);
    box.append(h('div', { class: 'modal-title' }, 'Which session should review this document?'), modeRow, list,
      h('div', { class: 'modal-foot' }, 'Comment answers always use a new session; this setting does not affect them. The choice is saved per topic folder. A review with history costs about the size of the session.'));
  });
}

// ---------------------------------------------------------------- editor

let editor = null;
let saveTimer = null;
let suppressDirty = false;
let lastOwnWrite = 0;
const themeComp = new Compartment();
onTheme((isDark) => { if (editor) editor.dispatch({ effects: themeComp.reconfigure(isDark ? oneDark : []) }); });

function ensureEditor() {
  if (editor) return editor;
  editor = new EditorView({
    parent: els.editorHost,
    state: EditorState.create({
      doc: D.source,
      extensions: [
        basicSetup,
        keymap.of([indentWithTab]),
        markdown({ base: markdownLanguage, codeLanguages: languages }),
        EditorView.lineWrapping,
        themeComp.of(dark.matches ? oneDark : []),
        EditorView.updateListener.of((u) => {
          if (!u.docChanged || suppressDirty) return;
          D.source = u.state.doc.toString();
          D.dirty = true;
          clearTimeout(saveTimer);
          saveTimer = setTimeout(save, 1000);
        }),
      ],
    }),
  });
  return editor;
}

function setEditorContent(text) {
  const ed = ensureEditor();
  suppressDirty = true;
  ed.dispatch({ changes: { from: 0, to: ed.state.doc.length, insert: text } });
  suppressDirty = false;
  D.dirty = false;
}

// Claude's edits while this file is open in the editor: change the editor's text (your cursor and
// unsaved typing stay), then save. Returns one boolean per pair, or null when not editing this file.
function editInEditor(rel, pairs) {
  if (!editor || !(S.rel === rel && D.mode === 'edit')) return null;
  const results = pairs.map(({ find, replace }) => {
    const text = editor.state.doc.toString();
    const at = text.indexOf(find);
    if (at === -1 || text.indexOf(find, at + 1) !== -1) return false;
    editor.dispatch({ changes: { from: at, to: at + find.length, insert: replace } });
    return true;
  });
  if (results.some(Boolean)) { D.source = editor.state.doc.toString(); D.dirty = true; return save().then(() => results); }
  return results;
}

async function save() {
  clearTimeout(saveTimer);
  if (!S.rel || !D.dirty) return;
  D.dirty = false;
  lastOwnWrite = Date.now();
  await api.write(S.rel, D.source);
}

function setMode(mode) {
  // Keep the reader's place: map the top visible block's source line across modes.
  let line = null;
  if (D.mode === 'read' && mode === 'edit') {
    const top = els.docScroll.getBoundingClientRect().top;
    const b = [...els.doc.querySelectorAll('[data-line]')].find((x) => x.getBoundingClientRect().bottom > top + 10);
    line = b ? Number(b.dataset.line) : 0;
  } else if (D.mode === 'edit' && mode === 'read' && editor) {
    const pos = editor.lineBlockAtHeight(editor.scrollDOM.scrollTop).from;
    line = editor.state.doc.lineAt(pos).number - 1;
  }
  D.mode = mode;
  localStorage.setItem('mode', mode);
  queueMicrotask(renderThreads);
  document.body.classList.toggle('mode-edit', mode === 'edit');
  els.editBtn.textContent = mode === 'edit' ? 'Read' : 'Edit';
  els.editBtn.title = mode === 'edit' ? 'Back to reading ⌘E' : 'Edit source ⌘E';
  els.floatBtn.hidden = true;
  if (mode === 'edit') {
    const ed = ensureEditor();
    if (ed.state.doc.toString() !== D.source) setEditorContent(D.source);
    requestAnimationFrame(() => {
      if (line != null) {
        const l = ed.state.doc.line(Math.min(line + 1, ed.state.doc.lines));
        ed.dispatch({ effects: EditorView.scrollIntoView(l.from, { y: 'start' }) });
      }
      ed.focus();
    });
  } else {
    save();
    renderDocument();
    if (line != null) requestAnimationFrame(() => {
      const b = [...els.doc.querySelectorAll('[data-line]')].find((x) => Number(x.dataset.line) >= line);
      if (b) els.docScroll.scrollTop += b.getBoundingClientRect().top - els.docScroll.getBoundingClientRect().top - 10;
    });
    renderThreads();
  }
}

// The file changed on disk.
async function externalChange(kind) {
  if (kind === 'unlink') { flash('The current file was deleted'); return; }
  if (kind !== 'change' || Date.now() - lastOwnWrite < 1500) return;
  const text = await api.read(S.rel);
  if (text === D.source) return;
  if (D.editingSlot != null) { if (!D.dirty) D.source = text; return; } // rendered when the answer editor closes
  if (D.dirty) { flash('The file changed on disk, but you have unsaved changes; saving will overwrite the external changes'); return; }
  const scroll = els.docScroll.scrollTop;
  D.source = text;
  if (D.mode === 'edit') setEditorContent(text);
  else { renderDocument(); els.docScroll.scrollTop = scroll; renderThreads(); }
  // Claude's own edits announce themselves; don't cover that notice with "Reloaded".
  const claudeJustEdited = S.comments.threads.some((t) => t.messages.some((m) => (m.edits || []).some((e) => e.appliedAt && Date.now() - Date.parse(e.appliedAt) < 8000)));
  if (!claudeJustEdited && !S.comments.threads.some((t) => t.kind === 'grade' && t.status === 'running')) flash('Reloaded (changed on disk)');
}

// ---------------------------------------------------------------- find in document (⌘F, reading mode)
// Edit mode keeps CodeMirror's own ⌘F search panel. Reading mode uses the CSS
// Custom Highlight API, so the rendered DOM is never modified (comment marks and
// answer slots stay intact).

const find = { bar: null, input: null, count: null, ranges: [], idx: -1, timer: null };

function findTextNodes(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest('.katex-mathml, script, style') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  return nodes;
}

function findRun({ keepIdx = false } = {}) {
  const q = find.input.value.toLowerCase();
  find.ranges = [];
  if (q) {
    const nodes = findTextNodes(els.doc);
    const starts = [];
    let text = '';
    for (const n of nodes) { starts.push(text.length); text += n.data; }
    const lower = text.toLowerCase();
    const at = (off) => { // global offset -> [node, offset]
      let lo = 0, hi = nodes.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= off) lo = mid; else hi = mid - 1; }
      return [nodes[lo], off - starts[lo]];
    };
    for (let i = lower.indexOf(q); i >= 0 && find.ranges.length < 2000; i = lower.indexOf(q, i + q.length)) {
      const r = new Range();
      const [sn, so] = at(i);
      const [en, eo] = at(i + q.length - 1);
      r.setStart(sn, so);
      r.setEnd(en, eo + 1);
      find.ranges.push(r);
    }
  }
  if (!keepIdx || find.idx >= find.ranges.length) find.idx = find.ranges.length ? 0 : -1;
  findPaint(!keepIdx);
}

function findPaint(scroll = true) {
  CSS.highlights.delete('find');
  CSS.highlights.delete('find-current');
  if (find.ranges.length) CSS.highlights.set('find', new Highlight(...find.ranges));
  const cur = find.ranges[find.idx];
  if (cur) CSS.highlights.set('find-current', new Highlight(cur));
  find.count.textContent = find.input.value ? (find.ranges.length ? `${find.idx + 1}/${find.ranges.length}` : 'No results') : '';
  if (cur && scroll) {
    const box = els.docScroll.getBoundingClientRect();
    const r = cur.getBoundingClientRect();
    if (r.top < box.top + 40 || r.bottom > box.bottom - 40) els.docScroll.scrollTop += r.top - box.top - box.height / 2;
  }
}

function findStep(d) {
  if (!find.ranges.length) return;
  find.idx = (find.idx + d + find.ranges.length) % find.ranges.length;
  findPaint();
}

function findClose() {
  if (!find.bar) return;
  find.bar.hidden = true;
  find.ranges = [];
  CSS.highlights.delete('find');
  CSS.highlights.delete('find-current');
}

function findOpen() {
  if (!find.bar) {
    find.input = h('input', { placeholder: 'Find in document…', spellcheck: 'false' });
    find.count = h('span', { class: 'find-count' });
    find.bar = h('div', { class: 'find-bar' },
      find.input, find.count,
      h('button', { class: 'ghost small', title: 'Previous ⇧↵', onclick: () => findStep(-1) }, '↑'),
      h('button', { class: 'ghost small', title: 'Next ↵', onclick: () => findStep(1) }, '↓'),
      h('button', { class: 'ghost small', title: 'Close Esc', onclick: findClose }, '✕'));
    $('#center').append(find.bar);
    find.input.addEventListener('input', () => { clearTimeout(find.timer); find.timer = setTimeout(() => findRun(), 80); });
    find.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); findClose(); }
    });
    // Re-run when the document re-renders (file switch, grade written, comment marks repainted).
    new MutationObserver(() => {
      if (find.bar.hidden || !find.input.value) return;
      clearTimeout(find.timer);
      find.timer = setTimeout(() => findRun({ keepIdx: true }), 120);
    }).observe(els.doc, { childList: true, subtree: true, characterData: true });
  }
  find.bar.hidden = false;
  const sel = String(getSelection() || '').trim();
  if (sel && !sel.includes('\n') && sel.length < 200) find.input.value = sel;
  find.input.focus();
  find.input.select();
  findRun();
}

// ---------------------------------------------------------------- wiring

export function initDocView(sh) {
  shell = sh;
  document.addEventListener('mouseup', (e) => { if (active()) onMouseUp(e); });
  els.docScroll.addEventListener('scroll', () => { els.floatBtn.hidden = true; syncPanelScroll(); });
  // Aligned panel: wheel over the panel scrolls the document (the panel follows); past the end of the
  // document, the panel scrolls on its own so stacked cards stay reachable.
  els.threads.addEventListener('wheel', (e) => {
    if (!els.threads.classList.contains('aligned') || e.target.closest('textarea, .diff')) return;
    const d = els.docScroll, atEnd = d.scrollTop + d.clientHeight >= d.scrollHeight - 1;
    if (e.deltaY > 0 && atEnd) return;
    e.preventDefault();
    d.scrollTop += e.deltaY;
  }, { passive: false });
  // Re-stack when cards or the document change size (expanding a card, images loading, window resize).
  const ro = new ResizeObserver(() => { if (active()) queueLayout(); });
  ro.observe(els.doc);
  ro.observe(els.threads);
  new MutationObserver(() => {
    for (const c of els.threads.querySelectorAll('.track > .thread')) ro.observe(c);
  }).observe(els.threads, { childList: true, subtree: false });
  // Clicking plain text (not a highlight, not a selection) collapses the active card.
  els.doc.addEventListener('click', (e) => {
    if (!alignedMode() || e.target.closest('mark.cmt, a, .answer-slot, input, textarea, button')) return;
    if (!window.getSelection().isCollapsed) return;
    clearActive();
  });
  els.reviewBtn.addEventListener('click', reviewDoc);
  els.responder.addEventListener('click', chooseResponder);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.reattach && active()) cancelReattach(); });
  document.addEventListener('keydown', (e) => {
    if (!active() || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'f') return;
    if (D.mode !== 'read' || $('.overlay')) return; // edit mode: CodeMirror handles ⌘F
    e.preventDefault();
    findOpen();
  });
  window.addEventListener('beforeunload', () => { if (D.dirty && S.kind === 'doc') api.write(S.rel, D.source); });
}

// The source line at the top of the view (reading or editing), to come back to the same place later.
function position() {
  if (D.mode === 'edit' && editor) {
    const pos = editor.lineBlockAtHeight(editor.scrollDOM.scrollTop).from;
    return editor.state.doc.lineAt(pos).number - 1;
  }
  const top = els.docScroll.getBoundingClientRect().top;
  const b = [...els.doc.querySelectorAll('[data-line]')].find((x) => x.getBoundingClientRect().bottom > top + 10);
  return b ? Number(b.dataset.line) : 0;
}

export const docView = {
  state: D, position,
  open, close, save, renderThreads, commentsChanged, externalChange, startDraft, paintMarks, editInEditor,
  editorView: () => editor, isDirty: () => D.dirty, // tests
  setMode, chooseResponder, renderResponder,
  toggleEdit: () => setMode(D.mode === 'edit' ? 'read' : 'edit'),
  where: () => ({}),
  welcome() {
    els.doc.innerHTML = '<div class="welcome"><h2>Vermilion</h2><p>Pick a file on the left, or press ⌘P to jump to one.</p></div>';
  },
};
