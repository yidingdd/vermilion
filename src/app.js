// Vermilion renderer shell: folder (vault) + file tree, quick switcher, search,
// recent files, the top bar, and routing each file to the document view or the
// deck view. The comment panel's chrome is shared; each view fills its threads.
import { ICON, api, $, $$, h, esc, S, applyTheme, applySkin, flash, modal, closeModal, listNav, isTyping } from './ui.js';
import { initDocView, docView } from './docview.js';
import { initDeckView, deckView } from './deckview.js';
import { initSeen } from './threads.js';

const views = { doc: docView, slides: deckView };
const view = () => views[S.kind] || null;

const els = {
  tree: $('#tree'),
  vaultName: $('#vault-name'),
  crumb: $('#crumb'),
  kindBtn: $('#view-kind'),
  floatBtn: $('#float-comment'),
};

// ---------------------------------------------------------------- tree

const expanded = new Set(JSON.parse(localStorage.getItem('expanded') || '[]'));
const saveExpanded = () => localStorage.setItem('expanded', JSON.stringify([...expanded]));

function flatten(tree, acc = []) {
  for (const n of tree) n.type === 'dir' ? flatten(n.children, acc) : acc.push(n.rel);
  return acc;
}

async function loadTree() {
  S.tree = await api.tree();
  S.files = flatten(S.tree);
  renderTree();
}

function renderTree() {
  const build = (nodes, depth) => nodes.map((n) => {
    if (n.type === 'dir') {
      const open = expanded.has(n.rel);
      return h('div', { class: 'tree-dir' + (open ? ' open' : '') },
        h('div', {
          class: 'tree-item dir', style: `padding-left:${8 + depth * 14}px`,
          onclick: () => { open ? expanded.delete(n.rel) : expanded.add(n.rel); saveExpanded(); renderTree(); },
          oncontextmenu: (e) => { e.preventDefault(); api.contextMenu(n.rel); },
        }, h('span', { class: 'chev' }, open ? '▾' : '▸'), n.name, h('span', { class: 'ext' }, '/')),
        open ? h('div', {}, build(n.children, depth + 1)) : null);
    }
    return h('div', {
      class: 'tree-item file' + (n.rel === S.rel ? ' active' : ''),
      style: `padding-left:${22 + depth * 14}px`, title: n.rel,
      onclick: () => openFile(n.rel),
      oncontextmenu: (e) => { e.preventDefault(); api.contextMenu(n.rel); },
    }, n.name.replace(/\.md$/i, ''), /\.md$/i.test(n.name) ? h('span', { class: 'ext' }, n.name.slice(-3)) : null);
  });
  els.tree.replaceChildren(...build(S.tree, 0));
}

function revealInTree(rel) {
  const parts = rel.split('/');
  for (let i = 1; i < parts.length; i++) expanded.add(parts.slice(0, i).join('/'));
  saveExpanded();
  renderTree();
  requestAnimationFrame(() => $('.tree-item.active', els.tree)?.scrollIntoView({ block: 'nearest' }));
}

// The sidebar shows the file tree, or the slide thumbnails while a deck is open.
function setSidebar(tab) {
  const deck = S.kind === 'slides';
  const t = deck ? tab || localStorage.getItem('sidebarTab') || 'slides' : 'files';
  if (deck && tab) localStorage.setItem('sidebarTab', tab);
  document.body.classList.toggle('sidebar-files', t === 'files');
  document.body.classList.toggle('sidebar-slides', t === 'slides');
  for (const b of $$('#sidebar-tabs button')) b.classList.toggle('on', b.dataset.tab === t);
  if (t === 'slides') requestAnimationFrame(() => $('.thumb.current')?.scrollIntoView({ block: 'nearest' }));
}

// ---------------------------------------------------------------- open a file

let opening = 0;
async function openFile(rel, { line, align, slide } = {}) {
  const my = ++opening;
  rememberPosition();
  await view()?.close();
  S.draft = null;
  S.activeThread = null;
  S.reattach = null;
  const kind = await api.file.opened(rel);
  const source = await api.read(rel);
  const comments = await api.comments.load(rel);
  if (my !== opening) return;
  S.rel = rel;
  S.kind = kind;
  S.comments = Array.isArray(comments?.threads) ? comments : { ...comments, threads: [] };
  localStorage.setItem('lastFile:' + S.vault, rel);
  initSeen();
  trackRecent(rel);
  document.body.classList.toggle('view-doc', kind === 'doc');
  document.body.classList.toggle('view-deck', kind === 'slides');
  // The tab already names the file; the top bar says where it lives.
  els.crumb.textContent = [S.vault ? S.vault.split('/').pop() : '', ...rel.split('/').slice(0, -1)].filter(Boolean).join(' / ');
  els.crumb.title = S.vault ? `${S.vault}/${rel}` : rel;
  els.kindBtn.textContent = kind === 'slides' ? 'View as document' : 'View as slides';
  document.title = rel.split('/').pop();
  revealInTree(rel);
  setSidebar();
  if (kind === 'slides') await deckView.open({ source, slide });
  else await docView.open({ source, line, align });
  addTab(currentPath());
}

async function toggleKind() {
  if (!S.rel) return;
  await view()?.close();
  await api.file.setKind(S.rel, S.kind === 'slides' ? 'doc' : 'slides');
  await openFile(S.rel);
  flash(S.kind === 'slides' ? 'Showing this file as slides. Comments made in document view stay with the document view.' : 'Showing this file as a document. Comments made on slides stay with the slide view.', 5000);
}

function noFile() {
  S.rel = null; S.kind = null; S.comments = { threads: [] };
  activeTab = null; renderTabs();
  document.body.classList.add('view-doc');
  document.body.classList.remove('view-deck');
  els.crumb.textContent = '';
  setSidebar();
  docView.welcome();
  $('#threads').replaceChildren(h('div', { class: 'empty' }, 'Open a file'));
}

// ---------------------------------------------------------------- tabs
// Open files as tabs, by absolute path, so tabs can come from different folders. Activating a tab in another
// folder goes through main's openPath, which switches the workspace too. Each tab remembers its place.

let tabs = JSON.parse(localStorage.getItem('tabs') || '[]');
let activeTab = null;
const tabPlace = new Map(); // path -> { line } for documents, { slide } for decks
const currentPath = () => (S.vault && S.rel ? `${S.vault}/${S.rel}` : null);
const saveTabs = () => localStorage.setItem('tabs', JSON.stringify(tabs));

function rememberPosition() {
  const p = currentPath();
  if (!p || !S.kind) return;
  tabPlace.set(p, S.kind === 'slides' ? { slide: deckView.state.cur } : { line: docView.position() });
}

function addTab(path) {
  if (!path) return;
  if (!tabs.includes(path)) {
    const at = tabs.indexOf(activeTab);
    tabs.splice(at < 0 ? tabs.length : at + 1, 0, path); // new tabs open next to the current one
    saveTabs();
  }
  activeTab = path;
  renderTabs();
}

async function activateTab(path) {
  if (!path || path === currentPath()) return;
  const place = tabPlace.get(path) || {};
  const prefix = S.vault ? S.vault + '/' : null;
  const rel = prefix && path.startsWith(prefix) ? path.slice(prefix.length) : null;
  if (rel && S.files.includes(rel)) {
    await openFile(rel, { line: place.line, slide: place.slide, align: place.line != null ? 'start' : undefined });
    return;
  }
  rememberPosition();
  const ok = await api.file.openPath(path, place.slide ?? place.line);
  if (!ok) { flash('This file no longer exists: ' + path); closeTab(path, { quiet: true }); }
}

async function closeTab(path = activeTab, { quiet = false } = {}) {
  const i = tabs.indexOf(path);
  if (i < 0) return;
  tabs.splice(i, 1);
  tabPlace.delete(path);
  saveTabs();
  if (path === currentPath() || (quiet && path === activeTab)) {
    const next = tabs[i] || tabs[i - 1];
    if (next) await activateTab(next);
    else { await view()?.close(); noFile(); }
  }
  renderTabs();
}

function cycleTab(step) {
  if (tabs.length < 2) return;
  const i = tabs.indexOf(activeTab);
  activateTab(tabs[(i + step + tabs.length) % tabs.length]);
}

// Label: file name; when two tabs share a name, add the parent folder.
function tabLabel(path) {
  const parts = path.replace(/\.md$/i, '').split('/');
  const name = parts.at(-1);
  const clash = tabs.filter((t) => t !== path && t.replace(/\.md$/i, '').split('/').at(-1) === name).length;
  return clash && parts.length > 1 ? `${parts.at(-2)}/${name}` : name;
}

function renderTabs() {
  const bar = $('#tabbar');
  document.body.classList.toggle('has-tabs', tabs.length > 0);
  bar.replaceChildren(...tabs.map((p) => h('div', {
    class: `tab${p === activeTab ? ' active' : ''}`, title: p, role: 'tab',
    onclick: () => activateTab(p),
    onauxclick: (e) => { if (e.button === 1) { e.preventDefault(); closeTab(p); } },
  },
  h('span', { class: 'tab-name' }, tabLabel(p)),
  S.vault && !p.startsWith(S.vault + '/') ? h('span', { class: 'tab-folder' }, p.split('/').at(-2)) : null,
  h('button', { class: 'tab-close', title: 'Close tab ⌘W', onclick: (e) => { e.stopPropagation(); closeTab(p); } }, '×'))));
  bar.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// ---------------------------------------------------------------- vault

async function initVault(info) {
  const switched = S.vault && info.vault && S.vault !== info.vault;
  S.vault = info.vault;
  if (switched) { const w = $('#sidebar-workspace'); w.classList.remove('pulse'); void w.offsetWidth; w.classList.add('pulse'); }
  S.learn = !!info.learn;
  document.body.classList.toggle('learn', S.learn);
  els.vaultName.textContent = S.vault ? S.vault.split('/').pop() : 'No folder open';
  els.vaultName.title = (S.vault || '') + '\nClick for recent files and folders';
  $('#sidebar-workspace').textContent = S.vault ? S.vault.split('/').pop() : 'No folder open';
  $('#sidebar-workspace').title = (S.vault || '') + '\nClick for recent files and folders';
  $('#vault-css').textContent = S.vault ? await api.snippets() : '';
  await loadTree();
}

async function switchVault(info, { openLast = true } = {}) {
  await view()?.close();
  await initVault(info);
  if (!openLast) return;
  const last = localStorage.getItem('lastFile:' + S.vault);
  const first = S.files.find((f) => /readme|demo|index/i.test(f)) || S.files[0];
  if (last && S.files.includes(last)) await openFile(last);
  else if (first) await openFile(first);
  else noFile();
}

async function chooseVault() {
  const info = await api.vaultChoose();
  if (info && info.vault !== S.vault) await switchVault(info);
}

function trackRecent(rel) {
  const key = 'recent:' + S.vault;
  const r = JSON.parse(localStorage.getItem(key) || '[]').filter((x) => x !== rel);
  r.unshift(rel);
  localStorage.setItem(key, JSON.stringify(r.slice(0, 20)));
}

// ---------------------------------------------------------------- ask Claude

async function ask(ids) {
  const v = view();
  if (!S.rel || !v) return;
  await v.save();
  const rel = S.rel;
  const res = await api.ask(rel, ids, v.where());
  if (res?.error && rel === S.rel) flash(res.error, 5000);
}
const shell = { ask, openFile };

// ---------------------------------------------------------------- modals: quick switcher, search, recent

function fuzzyScore(q, s) {
  q = q.toLowerCase(); s = s.toLowerCase();
  let qi = 0, score = 0, last = -1;
  for (let i = 0; i < s.length && qi < q.length; i++) {
    if (s[i] === q[qi]) { score += last === i - 1 ? 3 : 1; if (i === 0 || '/_- '.includes(s[i - 1])) score += 2; last = i; qi++; }
  }
  return qi === q.length ? score - s.length * 0.01 : -Infinity;
}

function quickSwitch() {
  modal((box) => {
    const input = h('input', { placeholder: 'Go to file…', spellcheck: 'false' });
    const list = h('div', { class: 'list' });
    const nav = listNav(input, list, (it) => { closeModal(); openFile(it.dataset.rel); });
    const recent = JSON.parse(localStorage.getItem('recent:' + S.vault) || '[]').filter((r) => S.files.includes(r));
    const update = () => {
      const q = input.value.trim();
      const ranked = q
        ? S.files.map((f) => [f, fuzzyScore(q, f)]).filter((x) => x[1] > -Infinity).sort((a, b) => b[1] - a[1]).slice(0, 50).map((x) => x[0])
        : [...recent, ...S.files.filter((f) => !recent.includes(f))].slice(0, 50);
      list.replaceChildren(...ranked.map((f) => {
        const parts = f.split('/');
        return h('div', { class: 'item', 'data-rel': f, onclick: () => { closeModal(); openFile(f); } },
          h('span', { class: 'name' }, parts.pop().replace(/\.md$/i, '')),
          h('span', { class: 'path' }, parts.join('/')));
      }));
      nav.reset();
    };
    input.addEventListener('input', update);
    box.append(input, list);
    update();
    input.focus();
  });
}

function searchModal() {
  modal((box) => {
    box.classList.add('wide');
    const input = h('input', { placeholder: 'Search all files…', spellcheck: 'false', value: localStorage.getItem('lastSearch') || '' });
    const list = h('div', { class: 'list' });
    const pick = (it) => { closeModal(); openFile(it.dataset.rel, { line: it.dataset.line ? Number(it.dataset.line) : undefined }); };
    const nav = listNav(input, list, pick);
    let timer = null, seq = 0;
    const update = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const q = input.value;
        localStorage.setItem('lastSearch', q);
        const my = ++seq;
        const res = q.trim().length >= 2 ? await api.search(q) : [];
        if (my !== seq) return;
        const ql = q.trim().toLowerCase();
        // Snippets read as text: Markdown marks dropped, cut at word boundaries, … where cut.
        const plain = (x) => x.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]+/g, '').replace(/^\s*(#+|[-*+>]|\d+\.)\s+/, '').replace(/\s+/g, ' ').trim();
        const mark = (raw) => {
          const s = plain(raw);
          const i = s.toLowerCase().indexOf(ql);
          if (i < 0) return esc(s.length > 180 ? s.slice(0, 180).replace(/\s\S*$/, '') + '…' : s);
          let a = Math.max(0, i - 60); if (a > 0) { const sp = s.indexOf(' ', a); a = sp >= 0 && sp < i ? sp + 1 : a; }
          let b = Math.min(s.length, i + ql.length + 120); if (b < s.length) { const sp = s.lastIndexOf(' ', b); b = sp > i + ql.length ? sp : b; }
          return (a > 0 ? '…' : '') + esc(s.slice(a, i)) + '<b>' + esc(s.slice(i, i + ql.length)) + '</b>' + esc(s.slice(i + ql.length, b)) + (b < s.length ? '…' : '');
        };
        const rows = [];
        for (const r of res) {
          rows.push(h('div', { class: 'group' }, r.rel));
          if (!r.hits.length) rows.push(h('div', { class: 'item', 'data-rel': r.rel, onclick: (e) => pick(e.currentTarget) }, h('span', { class: 'path' }, '(file name match)')));
          for (const hit of r.hits) {
            rows.push(h('div', { class: 'item hit', 'data-rel': r.rel, 'data-line': hit.line, onclick: (e) => pick(e.currentTarget) },
              h('span', { class: 'ln' }, hit.line + 1), h('span', { class: 'snip', html: mark(hit.text.trim()) })));
          }
        }
        if (!rows.length && q.trim().length >= 2) rows.push(h('div', { class: 'empty' }, 'No results'));
        list.replaceChildren(...rows);
        nav.reset();
      }, 150);
    };
    input.addEventListener('input', update);
    box.append(input, list);
    input.focus();
    input.select();
    if (input.value) update();
  });
}

async function recentModal() {
  const { files, vaults } = await api.recent();
  const home = (p) => p.replace(/^\/Users\/[^/]+/, '~');
  modal((box) => {
    const list = h('div', { class: 'list' });
    const rows = [];
    if (files.length) rows.push(h('div', { class: 'group' }, 'Recent files'));
    for (const p of files) {
      rows.push(h('div', { class: 'item', onclick: async () => { closeModal(); await api.file.openPath(p); } },
        h('span', { class: 'name' }, p.split('/').pop().replace(/\.md$/i, '')), h('span', { class: 'path' }, home(p.split('/').slice(0, -1).join('/')))));
    }
    if (vaults.length) rows.push(h('div', { class: 'group' }, 'Recent folders'));
    for (const v of vaults) {
      rows.push(h('div', { class: 'item' + (v === S.vault ? ' sel' : ''), onclick: async () => { closeModal(); if (v !== S.vault) await switchVault(await api.vaultSet(v)); } },
        h('span', { class: 'name', html: `${ICON.folder}<span>${esc(v.split('/').pop())}</span>` }), h('span', { class: 'path' }, home(v))));
    }
    if (!rows.length) rows.push(h('div', { class: 'empty' }, 'Nothing opened yet'));
    list.append(...rows);
    box.append(h('div', { class: 'modal-title' }, 'Open'), list,
      h('div', { class: 'modal-foot buttons' },
        h('button', { class: 'small', onclick: () => { closeModal(); api.file.openDialog(); } }, 'Open file… ⌘O'),
        h('button', { class: 'small', onclick: () => { closeModal(); chooseVault(); } }, 'Open folder… ⌘⇧O'),
        h('button', { class: 'small', onclick: () => { closeModal(); api.file.newDeck(); } }, 'New deck… ⌘N')));
  });
}

// ---------------------------------------------------------------- wiring

function renderReplyMode() {
  for (const b of $$('#reply-mode button')) b.classList.toggle('on', b.dataset.mode === S.replyMode);
}
for (const b of $$('#reply-mode button')) {
  b.addEventListener('click', () => { S.replyMode = b.dataset.mode; localStorage.setItem('replyMode', S.replyMode); renderReplyMode(); view()?.renderThreads(); });
}
for (const b of $$('#sidebar-tabs button')) b.addEventListener('click', () => setSidebar(b.dataset.tab));

const togglePanel = () => {
  const hidden = document.body.classList.toggle('hide-comments');
  localStorage.setItem('hideComments', hidden ? '1' : '');
  requestAnimationFrame(() => deckView.fitStage());
};
if (localStorage.getItem('hideComments')) document.body.classList.add('hide-comments');
const toggleSidebar = () => { document.body.classList.toggle('hide-sidebar'); requestAnimationFrame(() => deckView.fitStage()); };

els.vaultName.addEventListener('click', recentModal);
$('#sidebar-workspace').addEventListener('click', recentModal);
els.crumb.addEventListener('contextmenu', (e) => { if (S.rel) { e.preventDefault(); api.contextMenu(S.rel); } });
els.kindBtn.addEventListener('click', toggleKind);
$('#open-switcher').addEventListener('click', quickSwitch);
$('#open-search').addEventListener('click', searchModal);
$('#toggle-panel').innerHTML = ICON.comment;
$('#toggle-panel').addEventListener('click', togglePanel);
$('#hide-panel').addEventListener('click', togglePanel);
$('#edit-toggle').addEventListener('click', () => view()?.toggleEdit());
$('#ask-all').addEventListener('click', () => ask(null));
$('#toggle-resolved').addEventListener('click', () => {
  S.showResolved = !S.showResolved;
  S.activeThread = null;
  if (S.kind === 'slides') deckView.commentsChanged(); else { docView.paintMarks(); docView.renderThreads(); }
});
$('#filter').addEventListener('click', (e) => {
  const f = e.target.closest('button')?.dataset.filter;
  if (!f) return;
  S.filter = f; localStorage.setItem('commentFilter', f);
  view()?.renderThreads();
});
els.floatBtn.addEventListener('mousedown', (e) => e.preventDefault());
els.floatBtn.addEventListener('click', () => view()?.startDraft());

// "Claude changed N passages": edits that became applied in this update.
const appliedKeys = (c) => new Set((c?.threads || []).flatMap((t) => t.messages.flatMap((m) => (m.edits || []).map((e, i) => (e.status === 'applied' ? `${t.id}/${m.id}/${i}` : null)))).filter(Boolean));
api.onCommentsChanged(({ rel, data }) => {
  if (rel !== S.rel) return;
  const before = appliedKeys(S.comments);
  const added = [...appliedKeys(data)].filter((k) => !before.has(k)).length;
  if (added && data.threads.some((t) => t.messages.at(-1)?.role === 'claude' && Date.now() - Date.parse(t.messages.at(-1).ts) < 15000)) {
    flash(`Claude changed ${added} passage${added > 1 ? 's' : ''} in the file. Open the card with the dot to see it or Undo.`, 6000);
  }
  S.comments = { ...(Array.isArray(data?.threads) ? data : { ...data, threads: [] }), otherView: S.comments?.otherView, notice: data?.notice ?? S.comments?.notice };
  view()?.commentsChanged();
});

let treeTimer = null;
api.onFsChanged(({ kind, rel }) => {
  if (kind !== 'change') { clearTimeout(treeTimer); treeTimer = setTimeout(loadTree, 300); }
  if (rel === S.rel) view()?.externalChange(kind);
});

api.onOpen(async ({ vault, rel, line, slide }) => {
  if (vault !== S.vault) await switchVault(await api.info(), { openLast: false });
  else await loadTree();
  if (S.files.includes(rel)) await openFile(rel, { line, slide, align: line != null ? 'start' : undefined });
  else flash('Cannot open: ' + rel);
});

api.onMenu((cmd) => {
  ({
    openFile: () => api.file.openDialog(),
    chooseVault,
    recent: recentModal,
    newDeck: () => api.file.newDeck(),
    quickSwitch,
    search: searchModal,
    save: () => view()?.save(),
    pdf: () => (S.kind === 'slides' ? deckView.exportPdf() : flash('PDF export is for slides')),
    reveal: () => S.rel && api.reveal(S.rel),
    toggleEdit: () => view()?.toggleEdit(),
    present: () => (S.kind === 'slides' ? deckView.togglePresent() : flash('Present is for slides; use “View as slides” to show this file as a deck')),
    fullscreenLeft: () => deckView.stopPresent(),
    toggleKind,
    toggleComments: togglePanel,
    toggleSidebar,
    commentSelection: () => view()?.startDraft(),
    commentSlide: () => S.kind === 'slides' && deckView.startDraft('slide'),
    askAll: () => ask(null),
    closeTab: () => closeTab(),
    nextTab: () => cycleTab(1),
    prevTab: () => cycleTab(-1),
  })[cmd]?.();
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('.overlay')) closeModal();
  if (!e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.shiftKey && (e.code === 'BracketRight' || e.code === 'BracketLeft')) { e.preventDefault(); cycleTab(e.code === 'BracketRight' ? 1 : -1); }
  else if (!e.shiftKey && /^Digit[1-9]$/.test(e.code)) {
    const n = Number(e.code.slice(5));
    const target = n === 9 ? tabs.at(-1) : tabs[n - 1]; // ⌘9 = last tab, as in browsers
    if (target) { e.preventDefault(); activateTab(target); }
  }
});

// ---------------------------------------------------------------- boot

initDocView(shell);
initDeckView(shell);
applyTheme();
renderReplyMode();
api.onSkin(applySkin);
(async () => {
  const info = await api.info();
  applySkin(info.skin);
  const start = await api.startFile();
  await initVault(info);
  if (start && start.vault === S.vault && S.files.includes(start.rel)) {
    await openFile(start.rel, { line: start.line, slide: start.slide, align: start.line != null ? 'start' : undefined });
  } else {
    await switchVault(info);
  }
})();

// Test/debug hooks (used by test/smoke.js).
// Main process asks here before writing Claude's edits, so an open editor is never overwritten.
document.addEventListener('ver:toggleKind', () => toggleKind());
api.claudeStatus?.().then((ok) => { S.noClaude = !ok; view()?.renderThreads(); });
window.__editInEditor = async (rel, pairs) => (await docView.editInEditor(rel, pairs)) ?? (await deckView.editInEditor(rel, pairs)) ?? null;
window.__ver = { S, openFile, toggleKind, quickSwitch, searchModal, recentModal, ask, doc: docView, deck: deckView, setSkin: applySkin, tabs: { list: () => [...tabs], active: () => activeTab, activate: activateTab, close: closeTab, cycle: cycleTab } };
