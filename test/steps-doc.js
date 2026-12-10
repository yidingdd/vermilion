// Document view in a Learn vault (ported from md reader). VER_VAULT=<copy of learn_w_agent with llm_inference + _meta>
const selectText = (needle) => `
  const doc = document.getElementById('doc');
  const walker = document.createTreeWalker(doc, NodeFilter.SHOW_TEXT);
  let n; while ((n = walker.nextNode())) { const i = n.data.indexOf(${JSON.stringify(needle)}); if (i >= 0) {
    const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${needle.length});
    const s = getSelection(); s.removeAllRanges(); s.addRange(r); break; } }
`;
const C = '__ver.S.comments';
module.exports = [
  { name: 'open', js: `await __ver.openFile('llm_inference/misc/block3_paged_attention.md'); return [__ver.S.kind, __ver.S.learn, document.querySelectorAll('.katex').length + ' katex', document.querySelectorAll('.callout').length + ' callouts', getComputedStyle(document.querySelector('#review-doc')).display, getComputedStyle(document.querySelector('#responder')).display];`, wait: 1200 },
  { name: 'draft', js: `${selectText('The gap between 14 and 29 is the subject of this block.')} __ver.doc.startDraft(); return !!document.querySelector('.draft textarea');` },
  { name: 'submit', js: `const ta = document.querySelector('.draft textarea'); ta.value = 'Why does the pessimistic estimate use max_model_len rather than the average? One sentence.'; ta.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true})); await new Promise(r=>setTimeout(r,500)); return [${C}.threads.map(t=>t.status), await window.api.read('.comments/llm_inference/misc/block3_paged_attention.md.json').then(s=>JSON.parse(s).threads.length)];` },
  { name: 'search', js: `__ver.searchModal(); const i=document.querySelector('.modal input'); i.value='prefix caching'; i.dispatchEvent(new Event('input')); return 1;`, wait: 1200 },
  { name: 'switcher', js: `document.querySelector('.overlay').remove(); __ver.quickSwitch(); const i=document.querySelector('.modal input'); i.value='paged'; i.dispatchEvent(new Event('input')); return document.querySelectorAll('.modal .item').length;` },
  { name: 'edit', js: `document.querySelector('.overlay').remove(); __ver.doc.setMode('edit'); return !!document.querySelector('#doc-editor .cm-editor');`, wait: 800 },
  { name: 'back-read', js: `__ver.doc.setMode('read'); return document.querySelectorAll('mark.cmt').length;` },
  { name: 'answer-slots', js: `const f = __ver.S.files.find(f=>/quiz|probe|block0/i.test(f) && f.startsWith('llm_inference')); if (f) await __ver.openFile(f); return [f, __ver.doc.state.slots.length, document.querySelectorAll('.answer-slot').length];`, wait: 1000 },
  { name: 'recent', js: `await __ver.recentModal(); return document.querySelectorAll('.modal .item').length;`, wait: 600 },
];
