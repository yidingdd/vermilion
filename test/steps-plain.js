// A plain folder (no _meta): generic doc mode, kind toggle. VER_VAULT=/tmp/ver-plain (a copy of examples/)
const selectText = (needle) => `
  const doc = document.getElementById('doc');
  const walker = document.createTreeWalker(doc, NodeFilter.SHOW_TEXT);
  let n; while ((n = walker.nextNode())) { const i = n.data.indexOf(${JSON.stringify(needle)}); if (i >= 0) {
    const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${needle.length});
    const s = getSelection(); s.removeAllRanges(); s.addRange(r); break; } }
`;
module.exports = [
  { name: 'open-welcome', js: `await __ver.openFile('welcome.md'); return [__ver.S.kind, __ver.S.learn, getComputedStyle(document.querySelector('#review-doc')).display, getComputedStyle(document.querySelector('.panel-sub')).display, document.querySelectorAll('.katex').length, document.querySelector('#view-kind').textContent];`, wait: 900 },
  { name: 'comment', js: `${selectText('Select any passage in this document.')} __ver.doc.startDraft(); const ta = document.querySelector('.draft textarea'); ta.value = 'Make this step more specific.'; ta.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true})); await new Promise(r=>setTimeout(r,500)); return __ver.S.comments.threads.map(t=>[t.status, t.anchor.quote]);` },
  { name: 'as-slides', js: `await __ver.toggleKind(); return [__ver.S.kind, __ver.deck.state.parsed.slides.length, __ver.S.comments.threads.length, document.querySelector('#view-kind').textContent];`, wait: 900 },
  { name: 'other-view-hint', js: `return [document.querySelector('#panel-notice').hidden, document.querySelector('#panel-notice').textContent];` },
  { name: 'as-doc', js: `await __ver.toggleKind(); return [__ver.S.kind, __ver.S.comments.threads.length, document.querySelectorAll('mark.cmt').length];`, wait: 900 },
  { name: 'open-demo', js: `await __ver.openFile('demo.md'); return [__ver.S.kind, __ver.deck.state.parsed.slides.length];`, wait: 900 },
  { name: 'back-to-welcome', js: `await __ver.openFile('welcome.md'); return [__ver.S.kind, document.querySelectorAll('mark.cmt').length, getComputedStyle(document.querySelector('#stage')).display];`, wait: 700 },
];
