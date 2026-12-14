// Small DOM helpers and widgets shared by the shell and both views.

export const api = window.api;
export const $ = (sel, el = document) => el.querySelector(sel);
export const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
export const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
};
// Monochrome line icons (currentColor), so card actions don't look like emoji stickers.
const svg = (d) => `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
export const ICON = {
  check: svg('<path d="M3.5 8.5l3 3 6-7"/>'),
  trash: svg('<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/>'),
  clip: svg('<path d="M10.5 5.5l-4.6 4.6a1.4 1.4 0 002 2l5-5a2.8 2.8 0 00-4-4l-5 5a4.2 4.2 0 006 6l4-4"/>'),
  comment: svg('<path d="M3 3.5h10a1 1 0 011 1v6a1 1 0 01-1 1H7l-3 2.5v-2.5H3a1 1 0 01-1-1v-6a1 1 0 011-1z"/>'),
  folder: svg('<path d="M2 4.5a1 1 0 011-1h3l1.5 1.5H13a1 1 0 011 1v5.5a1 1 0 01-1 1H3a1 1 0 01-1-1z"/>'),
};

// The floating button by a selection: an icon and a word, placed just above the selection's end (not over the text below it).
// With a margin ({ left, right } of the free strip beside the text), it sits there at the selection's line instead.
export function placeFloat(btn, rect, icon, label, margin = null) {
  btn.innerHTML = `${ICON[icon]}<span>${label}</span>`;
  btn.hidden = false;
  const w = btn.offsetWidth || 110, hgt = btn.offsetHeight || 28;
  btn.classList.remove('icon-only'); btn.title = '';
  if (margin) {
    const room = margin.right - margin.left;
    if (room < w + 16 && room >= 40) { btn.classList.add('icon-only'); btn.title = label; } // a narrow margin still fits the icon
    if (room >= (btn.classList.contains('icon-only') ? 40 : w + 16)) {
      btn.style.top = `${Math.max(50, rect.top + rect.height / 2 - btn.offsetHeight / 2)}px`;
      btn.style.left = `${margin.left + 8}px`;
      return;
    }
  }
  const above = rect.top - hgt - 8;
  btn.style.top = `${above > 50 ? above : Math.min(rect.bottom + 8, window.innerHeight - hgt - 8)}px`;
  btn.style.left = `${Math.max(8, Math.min(rect.right - w / 2, window.innerWidth - w - 8))}px`;
}
export const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// Shared app state. The shell owns vault/file fields; views add their own.
export const S = {
  vault: null,
  learn: false, // vault has _meta/: Learn with Agent features on
  tree: [],
  files: [],
  rel: null,
  kind: null, // 'doc' | 'slides'
  comments: { threads: [] },
  replyMode: localStorage.getItem('replyMode') || 'later',
  showResolved: false, // panel shows the resolved drawer instead of open threads
  filter: localStorage.getItem('commentFilter') || 'all', // 'all' | 'todo'
  activeThread: null,
  draft: null,
};

// ---------------------------------------------------------------- theme

export const dark = window.matchMedia('(prefers-color-scheme: dark)');
const themeListeners = [];
export const onTheme = (fn) => themeListeners.push(fn);
export function applyTheme() {
  document.body.classList.toggle('theme-dark', dark.matches);
  document.body.classList.toggle('theme-light', !dark.matches);
  for (const fn of themeListeners) fn(dark.matches);
}
dark.addEventListener('change', applyTheme);

// Colour theme ("skin"): vermilion (default) or obsidian (the original look). Independent of light/dark.
export function applySkin(skin) {
  const s = skin === 'obsidian' ? 'obsidian' : 'vermilion';
  document.body.classList.toggle('skin-vermilion', s === 'vermilion');
  document.body.classList.toggle('skin-obsidian', s === 'obsidian');
}

// ---------------------------------------------------------------- toast, modal

let flashTimer = null;
export function flash(msg, ms = 3500) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => (t.hidden = true), ms);
}

export function modal(build) {
  closeModal();
  const box = h('div', { class: 'modal' });
  const overlay = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === overlay) closeModal(); } }, box);
  document.body.append(overlay);
  build(box);
}
export function closeModal() { $('.overlay')?.remove(); }

// Arrow-key navigation over `.item` rows of a list, driven from an input.
export function listNav(input, list, onPick) {
  let idx = 0;
  const items = () => [...list.children].filter((c) => c.classList.contains('item'));
  const sel = (i) => { const it = items(); if (!it.length) return; idx = (i + it.length) % it.length; it.forEach((x, j) => x.classList.toggle('sel', j === idx)); it[idx].scrollIntoView({ block: 'nearest' }); };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel(idx + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel(idx - 1); }
    else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); const it = items()[idx]; if (it) onPick(it); }
    else if (e.key === 'Escape') closeModal();
  });
  return { reset: () => sel(0) };
}

// ---------------------------------------------------------------- misc

export function fmtTime(ts) {
  const d = new Date(ts);
  const same = new Date().toDateString() === d.toDateString();
  const t = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return same ? t : d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + t;
}

export const isTyping = (t) => t && t.closest?.('textarea, input, .cm-editor, [contenteditable]');

// Comment box: Enter submits, Shift+Enter newline, Esc cancels.
export function composer({ placeholder, onSubmit, onCancel, autofocus, hint, value }) {
  const ta = h('textarea', { rows: 2, placeholder });
  if (value) { ta.value = value; requestAnimationFrame(() => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 300) + 'px'; }); }
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 300) + 'px'; };
  ta.addEventListener('input', grow);
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      const v = ta.value.trim();
      if (!v) return;
      // Clear before submitting: the submit re-renders the panel, and the re-render
      // restores whatever the focused textarea still holds.
      ta.value = '';
      grow();
      Promise.resolve(onSubmit(v)).catch((err) => {
        if (ta.isConnected) { ta.value = v; grow(); }
        flash('Submit failed: ' + (err?.message || err));
      });
    } else if (e.key === 'Escape') {
      onCancel?.();
    }
  });
  if (autofocus) requestAnimationFrame(() => ta.focus());
  return h('div', { class: 'composer' }, ta, h('div', { class: 'composer-foot' },
    h('span', { class: 'hint' }, hint || ['Enter to submit · Shift+Enter for newline', onCancel ? ' · Esc to cancel' : '',
      S.replyMode === 'instant' ? ' · answered on submit' : ' · left pending on submit'].join(''))));
}
