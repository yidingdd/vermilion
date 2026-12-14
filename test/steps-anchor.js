// Anchors that follow text changes, re-attach, and editing unanswered messages.
// VER_VAULT=<copy of examples + test/fixtures/anchor.md>
const sel = (needle) => `{
  const walker = document.createTreeWalker(document.getElementById('doc'), NodeFilter.SHOW_TEXT);
  let n; while ((n = walker.nextNode())) { const i = n.data.indexOf(${JSON.stringify(needle)}); if (i >= 0) {
    const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${needle.length});
    const s = getSelection(); s.removeAllRanges(); s.addRange(r); break; } } }`;
const post = (needle, q) => `${sel(needle)} __ver.doc.startDraft(); await new Promise(r=>setTimeout(r,250));
  { const ta = document.querySelector('.draft textarea'); ta.value = ${JSON.stringify(q)}; ta.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true})); }
  await new Promise(r=>setTimeout(r,400));`;
const wait = (ms) => `await new Promise(r => setTimeout(r, ${ms}));`;
const T = (i) => `__ver.S.comments.threads[${i}]`;
const markText = (i) => `[...document.querySelectorAll('#doc mark.cmt[data-thread="' + ${T(i)}.id + '"]')].map(m => m.textContent).join('')`;
const sidecar = `JSON.parse(await window.api.read('.comments/anchor.md.json'))`;
module.exports = [
  { name: 'open', js: `await __ver.openFile('anchor.md'); return 1;`, wait: 800 },
  { name: 'comments', js: `
    ${post('It generates a structured tool call.', 'Is this right?')}
    ${post('Select any passage in this document to start.', 'Make it shorter.')}
    ${post('the function', 'Which function?')}
    ${post('This sentence will be deleted entirely from the file soon.', 'Keep this?')}
    ${post('Unanswered question target sentence.', 'Original question')}
    return __ver.S.comments.threads.map(t => t.anchor.quote);` },
  { name: 'change-text', js: `
    const d = ${sidecar};
    const ts = new Date().toISOString();
    d.threads[1].status = 'answered';
    d.threads[1].messages.push({ id: 'c1', role: 'claude', text: 'Shorter.', ts, edits: [{ find: 'Select any passage in this document to start.', replace: 'Pick a sentence to begin.', status: 'applied', appliedAt: ts }] });
    await window.api.write('.comments/anchor.md.json', JSON.stringify(d, null, 2));
    let src = await window.api.read('anchor.md');
    src = src.replace('Select any passage in this document to start.', 'Pick a sentence to begin.')      // applied in Vermilion
             .replace('structured tool call', 'structured function call')                              // one word, elsewhere
             .replace('The model does not execute the function. ', '')                                 // short quote's sentence gone
             .replace('This sentence will be deleted entirely from the file soon.\\n\\n', '');          // whole paragraph gone
    await window.api.write('anchor.md', src);
    return 1;`, wait: 2000 },
  { name: 'after-change', js: `return {
      fuzzy: ${markText(0)}, followedEdit: ${markText(1)}, shortQuote: ${markText(2)} || 'LOST', deleted: ${markText(3)} || 'LOST',
      orphans: [...(__ver.S.orphans || [])].length };` },
  { name: 'anchors-refreshed', js: `const d = ${sidecar}; return d.threads.slice(0, 2).map(t => [t.anchor.quote, t.anchor.originalQuote, t.anchor.followed]);` },
  { name: 'auto-card', js: `const id = ${T(3)}.id; document.querySelector('#threads .thread[data-id="' + id + '"]').click(); ${wait(400)}
    const c = document.querySelector('#threads .thread[data-id="' + id + '"]'); return [c.classList.contains('orphan'), c.querySelector('.quote-was')?.textContent.slice(0, 60), ${T(3)}.anchor.followed, [...document.querySelectorAll('#filter button')].map(b => b.textContent)];` },
  { name: 'reattach', js: `
    const c = document.querySelector('#threads .thread[data-id="' + ${T(3)}.id + '"]');
    c.querySelector('button[title="Point this comment at different text"]').click(); ${wait(300)}
    ${sel('Short phrase')} __ver.doc.startDraft(); ${wait(1200)}
    const t = ${T(3)}; return [t.anchor.quote, t.anchor.originalQuote, t.anchor.followed, ${markText(3)}, __ver.S.reattach || null];` },
  { name: 'edit-pending', js: `
    const id = ${T(4)}.id;
    document.querySelector('#threads .thread[data-id="' + id + '"]').click(); ${wait(400)}
    const card = document.querySelector('#threads .thread[data-id="' + id + '"]');
    card.querySelector('.edit-msg').click(); ${wait(200)}
    const ta = card.querySelector('.msg .composer textarea'); const before = ta.value; ta.value = 'Edited question';
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); ${wait(800)}
    const m = ${T(4)}.messages[0]; return [before, m.text, !!m.editedAt, !!document.querySelector('#threads .thread[data-id="' + id + '"] .edited')];` },
  { name: 'dblclick-edit', js: `
    const id = ${T(4)}.id; const card = document.querySelector('#threads .thread[data-id="' + id + '"]');
    card.querySelector('.msg.user .msg-body').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); ${wait(200)}
    const ta = card.querySelector('.msg .composer textarea'); const v = ta?.value;
    ta?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return v;` },
  { name: 'answered-not-editable', js: `
    const t = ${T(1)};
    document.querySelector('#threads .thread[data-id="' + t.id + '"]').click(); ${wait(400)}
    const shown = !!document.querySelector('#threads .thread[data-id="' + t.id + '"] .edit-msg');
    await window.api.comments.editMessage('anchor.md', t.id, t.messages[0].id, 'sneaky'); ${wait(500)}
    return [shown, ${T(1)}.messages[0].text];` },
];
