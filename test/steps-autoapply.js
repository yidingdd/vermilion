// Claude's edits are written into the file as soon as the reply arrives; Undo takes them back.
// VER_VAULT=<folder with edit.md>. Makes one real `claude -p` call (~$0.07).
const C = '__ver.S.comments';
const SENT = 'This sentence is honestly much longer and wordier than it really needs to be for anyone.';
module.exports = [
  { name: 'open', js: `await __ver.openFile('edit.md'); localStorage.setItem('replyMode','instant'); __ver.S.replyMode='instant'; return document.querySelector('#edit-toggle').textContent;`, wait: 800 },
  { name: 'ask', js: `
    const w=document.createTreeWalker(document.getElementById('doc'),NodeFilter.SHOW_TEXT); let n;
    while((n=w.nextNode())){ const i=n.data.indexOf(${JSON.stringify(SENT)}); if(i>=0){ const r=document.createRange(); r.setStart(n,i); r.setEnd(n,i+${SENT.length}); const s=getSelection(); s.removeAllRanges(); s.addRange(r); break; } }
    __ver.doc.startDraft(); await new Promise(r=>setTimeout(r,300));
    const ta=document.querySelector('.draft textarea'); ta.value='Rewrite this sentence to at most eight words.'; ta.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
    return 1;`, until: `const t=${'__ver.S.comments'}.threads[0]; return t && t.status!=='running' && t.status!=='pending' && t.messages.at(-1).role==='claude' && (t.messages.at(-1).edits||[]).every(e=>e.status!=='proposed');`, timeout: 240000 },
  { name: 'applied', js: `const t=${C}.threads[0]; const m=t.messages.at(-1); const src=await window.api.read('edit.md');
    return [t.status, (m.edits||[]).map(e=>e.status), src.includes(${JSON.stringify(SENT)}), [...document.querySelectorAll('.edit .edit-head button')].map(b=>b.textContent)];` },
  { name: 'undo', js: `document.querySelector('.edit .edit-head button').click(); await new Promise(r=>setTimeout(r,1200));
    const m=${C}.threads[0].messages.at(-1); return [m.edits[0].status, (await window.api.read('edit.md')).includes(${JSON.stringify(SENT)}), document.querySelector('.edit .edit-head button')?.textContent];` },
  { name: 'apply-again', js: `document.querySelector('.edit .edit-head button').click(); await new Promise(r=>setTimeout(r,1200));
    const m=${C}.threads[0].messages.at(-1); return [m.edits[0].status, (await window.api.read('edit.md')).includes(${JSON.stringify(SENT)})];` },
  { name: 'deck-button', js: `await __ver.openFile('demo.md'); const b=document.querySelector('#edit-toggle'); const a=b.textContent; __ver.deck.setEditor(true); const o=b.textContent; __ver.deck.setEditor(false); return [a,o,b.textContent];`, wait: 800 },
];
