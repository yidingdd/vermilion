// Comment panel: aligned margin, compact cards, To-do filter, resolved drawer, scroll sync.
// VER_VAULT=<copy of examples + test/fixtures/visual.md + long.md (visual.md followed by filler and a final paragraph)>
const sel = (needle) => `{
  const walker = document.createTreeWalker(document.getElementById('doc'), NodeFilter.SHOW_TEXT);
  let n; while ((n = walker.nextNode())) { const i = n.data.indexOf(${JSON.stringify(needle)}); if (i >= 0) {
    const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${needle.length});
    const s = getSelection(); s.removeAllRanges(); s.addRange(r); break; } } }`;
const post = (needle, q) => `${sel(needle)} __ver.doc.startDraft(); await new Promise(r=>setTimeout(r,250));
  { const ta = document.querySelector('.draft textarea'); ta.value = ${JSON.stringify(q)}; ta.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true})); }
  await new Promise(r=>setTimeout(r,400));`;
const wait = (ms) => `await new Promise(r => setTimeout(r, ${ms}));`;
// For every card: how far its top sits from its highlight's top (px), and whether it is collapsed.
const geometry = `[...document.querySelectorAll('#threads .thread')].map(c => {
  const m = document.querySelector('#doc mark.cmt[data-thread="' + c.dataset.id + '"]');
  return [c.dataset.id.slice(0, 4), m ? Math.round(c.getBoundingClientRect().top - m.getBoundingClientRect().top) : null, c.classList.contains('collapsed') ? 'c' : 'open'];
})`;
const mutate = `
  const p = '.comments/long.md.json';
  const d = JSON.parse(await window.api.read(p));
  const T = d.threads; const ts = Date.now();
  const claude = (text, extra = {}) => ({ id: 'c' + Math.random().toString(36).slice(2, 8), role: 'claude', text, ts, usage: { cost: 0.04 }, ...extra });
  T[1].status = 'answered'; T[1].messages.push(claude('A long answer. '.repeat(30)));
  T[1].messages.push({ id: 'u2', role: 'user', text: 'And then?', ts }); T[1].messages.push(claude('Then this.'));
  T[2].status = 'answered'; T[2].messages.push(claude('Here is a tighter version.', { edits: [{ find: 'suggested edit to this line', replace: 'edit', status: 'proposed' }] }));
  T[3].status = 'answered'; T[3].resolved = true; T[3].messages.push(claude('Yes.'));
  T[4].status = 'error'; T[4].error = 'network error';
  await window.api.write(p, JSON.stringify(d, null, 2));
  return T.length;`;
module.exports = [
  { name: 'open', js: `await __ver.openFile('long.md'); return 1;`, wait: 900 },
  { name: 'comments', js: `
    ${post('still pending', 'Is this clear?')}
    ${post('being answered by Claude', 'Why?')}
    ${post('suggested edit to this line', 'Shorter.')}
    ${post('has been resolved', 'Blocks?')}
    ${post('the network dropped', 'Explain.')}
    ${post('The very last paragraph', 'Is the ending clear?')}
    __ver.S.activeThread = null; __ver.doc.renderThreads(); return __ver.S.comments.threads.length;` },
  { name: 'states', js: mutate, wait: 1500 },
  { name: 'top-aligned', js: `document.getElementById('doc-scroll').scrollTop = 0; ${wait(400)} return [document.querySelector('#threads').className, ${geometry}];` },
  { name: 'activate-long', js: `document.querySelectorAll('#threads .thread')[1].click(); ${wait(500)} return ${geometry};` },
  { name: 'click-text-collapses', js: `document.querySelector('#doc h2').click(); ${wait(400)} return ${geometry};` },
  { name: 'scroll-sync', js: `const d = document.getElementById('doc-scroll'); d.scrollTop = d.scrollHeight; ${wait(500)} return [d.scrollTop, document.getElementById('threads').scrollTop, ${geometry}.filter(g => g[1] != null && Math.abs(g[1]) < 400)];` },
  { name: 'todo-filter', js: `document.getElementById('doc-scroll').scrollTop = 0; document.querySelector('#filter [data-filter=todo]').click(); ${wait(400)} return [[...document.querySelectorAll('#filter button')].map(b => b.textContent), document.querySelectorAll('#threads .thread').length, [...document.querySelectorAll('#threads .badge')].map(b => b.textContent)];` },
  { name: 'all-filter', js: `document.querySelector('#filter [data-filter=all]').click(); ${wait(300)} return document.querySelectorAll('#threads .thread').length;` },
  { name: 'resolved-drawer', js: `document.getElementById('toggle-resolved').click(); ${wait(400)} return [document.getElementById('toggle-resolved').textContent, document.querySelector('#threads').className, document.querySelectorAll('#threads .thread').length, getComputedStyle(document.getElementById('filter')).display];` },
  { name: 'back-to-open', js: `document.getElementById('toggle-resolved').click(); ${wait(400)} return [document.getElementById('toggle-resolved').textContent, document.querySelectorAll('#threads .thread').length];` },
  { name: 'draft-in-place', js: `document.getElementById('doc-scroll').scrollTop = 0; ${wait(200)} ${sel('fresh draft')} __ver.doc.startDraft(); ${wait(500)} const c = document.querySelector('#threads .thread.draft'), m = document.querySelector('#doc mark.cmt[data-thread=draft]'); return Math.round(c.getBoundingClientRect().top - m.getBoundingClientRect().top);` },
  { name: 'edit-mode-list', js: `document.querySelector('.draft textarea').dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true})); __ver.doc.setMode('edit'); ${wait(600)} return document.querySelector('#threads').className;`, wait: 600 },
  { name: 'back-to-read', js: `__ver.doc.setMode('read'); ${wait(600)} return document.querySelector('#threads').className;`, wait: 600 },
];
