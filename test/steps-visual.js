// Visual snapshot of every comment state, light + dark, doc + deck. SKIN=obsidian|vermilion picks the theme
// (when the app supports themes). VER_VAULT=<copy of examples + test/fixtures/visual.md>
const SKIN = process.env.SKIN || '';
const sel = (needle) => `{
  const walker = document.createTreeWalker(document.getElementById('doc'), NodeFilter.SHOW_TEXT);
  let n; while ((n = walker.nextNode())) { const i = n.data.indexOf(${JSON.stringify(needle)}); if (i >= 0) {
    const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${needle.length});
    const s = getSelection(); s.removeAllRanges(); s.addRange(r); break; } } }`;
const post = (needle, q) => `${sel(needle)} __ver.doc.startDraft(); await new Promise(r=>setTimeout(r,250));
  { const ta = document.querySelector('.draft textarea'); ta.value = ${JSON.stringify(q)}; ta.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true})); }
  await new Promise(r=>setTimeout(r,350));`;
const skin = SKIN ? `if (__ver.setSkin) await __ver.setSkin(${JSON.stringify(SKIN)});` : '';
const dark = (on) => `document.body.classList.toggle('theme-dark', ${on}); document.body.classList.toggle('theme-light', ${!on}); window.dispatchEvent(new Event('ver-theme-test'));`;
const now = Date.now();
const mutate = `
  const p = '.comments/visual.md.json';
  const d = JSON.parse(await window.api.read(p));
  const T = d.threads; const ts = ${now};
  const claude = (text, extra = {}) => ({ id: 'c' + Math.random().toString(36).slice(2, 8), role: 'claude', text, ts, usage: { cost: 0.04 }, ...extra });
  T[1].status = 'running';
  T[2].status = 'answered'; T[2].messages.push(claude('Here is a tighter version. The edit replaces the sentence.', { edits: [{ find: 'Here the answer came back with a suggested edit to this line.', replace: 'The answer came back with a suggested edit.', status: 'proposed' }] }));
  T[3].status = 'answered'; T[3].messages.push(claude('Done. I shortened it.', { edits: [{ find: 'An applied edit changed this sentence.', replace: 'An applied edit already changed this sentence in the file.', status: 'applied' }] }));
  T[4].status = 'error'; T[4].error = 'claude exited with code 1: network error';
  T[5].status = 'answered'; T[5].resolved = true; T[5].messages.push(claude('Yes: the cache is allocated in fixed-size blocks.'));
  await window.api.write(p, JSON.stringify(d, null, 2));
  return T.map(t => t.status);`;
const freeze = `if (!document.getElementById('freeze')) { const st = document.createElement('style'); st.id = 'freeze'; st.textContent = '*,*::before,*::after{animation:none!important;transition:none!important} .when{visibility:hidden}'; document.head.append(st); }`;
module.exports = [
  { name: 'doc-setup', js: `${freeze} ${skin} await __ver.openFile('visual.md'); return 1;`, wait: 900 },
  { name: 'doc-comments', js: `
    ${post('still pending', 'Is this clear?')}
    ${post('being answered by Claude', 'Why?')}
    ${post('suggested edit to this line', 'Make this shorter.')}
    ${post('already changed this sentence', 'Shorten it.')}
    ${post('the network dropped', 'Explain.')}
    ${post('has been resolved', 'Blocks?')}
    return __ver.S.comments.threads.length;` },
  { name: 'doc-states', js: mutate, wait: 1500 },
  { name: 'doc-light', js: `__ver.S.showResolved = true; ${dark(false)} ${sel('fresh draft')} __ver.doc.startDraft(); await new Promise(r=>setTimeout(r,300)); __ver.doc.renderThreads?.(); document.querySelector('#doc h1').scrollIntoView(); document.querySelector('#threads').scrollTop = 0; return [...document.querySelectorAll('mark.cmt')].map(m => m.className);`, wait: 900 },
  { name: 'doc-callouts-light', js: `document.querySelector('#doc h2').scrollIntoView(); return 1;`, wait: 500 },
  { name: 'doc-dark', js: `${dark(true)} document.querySelector('#doc h1').scrollIntoView(); return 1;`, wait: 900 },
  { name: 'doc-callouts-dark', js: `document.querySelector('#doc h2').scrollIntoView(); return 1;`, wait: 500 },
  { name: 'deck-light', js: `${dark(false)} await __ver.openFile('demo.md'); __ver.deck.go(1); await new Promise(r=>setTimeout(r,300));
    { const root = document.querySelector('#stage-inner .slide-content'); const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let n;
      while ((n = w.nextNode())) { const i = n.data.indexOf('Claude replies'); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 14); getSelection().removeAllRanges(); getSelection().addRange(r); break; } } }
    await __ver.deck.startDraft(); { const ta = document.querySelector('.draft textarea'); ta.value = 'Shorter?'; ta.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true})); }
    await new Promise(r=>setTimeout(r,400)); return 1;`, wait: 900 },
  { name: 'deck-dark', js: `${dark(true)} return 1;`, wait: 900 },
];
