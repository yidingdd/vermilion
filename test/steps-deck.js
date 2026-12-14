// Deck view (ported from slide reader). VER_VAULT=/tmp/ver-deck VER_OPEN=/tmp/ver-deck/demo.md
const selectText = (needle, rootSel = '#stage-inner .slide-content') => `
  const root = document.querySelector(${JSON.stringify(rootSel)});
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n; while ((n = walker.nextNode())) { const i = n.data.indexOf(${JSON.stringify(needle)}); if (i >= 0) {
    const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${needle.length});
    const s = getSelection(); s.removeAllRanges(); s.addRange(r); break; } }
`;
const submit = (text) => `const ta = document.querySelector('.draft textarea'); ta.value = ${JSON.stringify(text)}; ta.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true})); await new Promise(r=>setTimeout(r,500));`;
const D = '__ver.deck', K = '__ver.deck.state', C = '__ver.S.comments';
module.exports = [
  { name: 'open', js: `return [__ver.S.kind, ${K}.parsed.slides.length, document.querySelectorAll('.thumb').length, document.querySelector('#page-no').textContent, getComputedStyle(document.querySelector('#thumbs')).display, getComputedStyle(document.querySelector('#review-doc')).display];`, wait: 800 },
  { name: 'slide2-text', js: `${D}.go(1); await new Promise(r=>setTimeout(r,200)); ${selectText('Claude replies in the side panel')} await ${D}.startDraft(); return !!document.querySelector('.draft textarea');` },
  { name: 'slide2-submit', js: `${submit('This sentence is too long. Can it be shorter?')} return ${C}.threads.map(t=>[t.anchor.type,t.anchor.slide,t.status, !!t.snapshot]);` },
  { name: 'slide3-math', js: `${D}.go(2); await new Promise(r=>setTimeout(r,200)); ${selectText('Precision')} await ${D}.startDraft(); ${submit('Should the formula include recall too?')} return document.querySelectorAll('#stage-inner mark.cmt').length;` },
  { name: 'slide4-image', js: `${D}.go(3); await new Promise(r=>setTimeout(r,300)); const img = document.querySelector('#stage-inner img'); ${D}.selectImage(img); await ${D}.startDraft(); ${submit('The timeline labels in the figure are too small')} const t = ${C}.threads.at(-1); return [t.anchor.type, t.anchor.src, t.anchor.file, img.naturalWidth];` },
  { name: 'slide-whole', js: `${D}.go(4); await ${D}.startDraft('slide'); ${submit('This slide has too much information')} return ${C}.threads.length;` },
  { name: 'scope-all', js: `${D}.setScope('all'); return document.querySelectorAll('.group-head').length;` },
  { name: 'thumb-badges', js: `return [...document.querySelectorAll('.thumb-badge')].filter(b=>!b.hidden).map(b=>b.textContent);` },
  { name: 'sidecar', js: `return [await window.api.absPath('demo.md.comments.json'), JSON.parse(await window.api.read('demo.md.comments.json')).threads.length];` },
  { name: 'editor', js: `${D}.setEditor(true); ${D}.go(2); return !!document.querySelector('#deck-editor .cm-editor');`, wait: 900 },
  { name: 'relocate', js: `${D}.setEditor(false); const src = ${K}.source.replace('# What this app does', '# Inserted\\n\\nnew slide\\n\\n---\\n\\n# What this app does'); await window.api.write(__ver.S.rel, src); return 1;`, wait: 1500 },
  { name: 'relocated', js: `return [${K}.parsed.slides.length, ${C}.threads.map(t=>${K}.located.get(t.id)), JSON.parse(await window.api.read('demo.md.comments.json')).threads.map(t=>t.anchor.slide)];` },
  { name: 'text-gone', js: `const src = ${K}.source.replace('Claude replies in the side panel, and writes **edits** into the file when you ask for a change (Undo takes one back)', 'Answers show up on the right'); await window.api.write(__ver.S.rel, src); return 1;`, wait: 1500 },
  { name: 'stays-on-slide', js: `const t = ${C}.threads[0]; return [${K}.located.get(t.id), t.anchor.type, t.anchor.quote, t.anchor.followed, __ver.S.orphans.has(t.id), ${C}.threads.slice(1).map(x=>__ver.S.orphans.has(x.id))];` },
  { name: 'files-tab', js: `document.querySelector('#sidebar-tabs [data-tab=files]').click(); return [getComputedStyle(document.querySelector('#tree')).display, document.querySelectorAll('.tree-item.file').length];` },
  { name: 'slides-tab', js: `document.querySelector('#sidebar-tabs [data-tab=slides]').click(); return getComputedStyle(document.querySelector('#thumbs')).display;` },
  { name: 'present', js: `${D}.go(6); ${D}.startPresent(); return ${K}.present.steps.length;`, wait: 1200 },
  { name: 'present-step', js: `${D}.presentStep(1); ${D}.presentStep(1); return document.querySelectorAll('#present-inner .vc-hidden').length;` },
  { name: 'present-exit', js: `${D}.stopPresent(); return 1;`, wait: 1200 },
];
