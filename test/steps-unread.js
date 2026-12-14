// New replies are unread until the card is opened; passages Claude changed get a faint wash until then.
// VER_VAULT=<folder with edit.md and an empty .comments/>
const P = '.comments/edit.md.json';
const thread = (id, quote, extra = {}) => ({ id, anchor: { quote }, status: 'pending', resolved: false, createdAt: new Date().toISOString(), messages: [{ id: id + 'u', role: 'user', text: 'Q', ts: new Date().toISOString() }], ...extra });
module.exports = [
  { name: 'open', js: `await __ver.openFile('edit.md'); await window.api.write(${JSON.stringify(P)}, JSON.stringify({ version: 1, file: 'edit.md', threads: [${JSON.stringify(thread('t1', 'First paragraph.'))}, ${JSON.stringify(thread('t2', 'The last paragraph stays too.'))}] })); return 1;`, wait: 1200 },
  { name: 'answer-arrives', js: `
    const src = (await window.api.read('edit.md')).replace('The first paragraph stays as it is.', 'First paragraph.'); await window.api.write('edit.md', src);
    const d = JSON.parse(await window.api.read(${JSON.stringify(P)})); const ts = new Date().toISOString();
    d.threads[0].status = 'answered'; d.threads[0].messages.push({ id: 'c1', role: 'claude', text: 'Shortened.', ts, edits: [{ find: 'The first paragraph stays as it is.', replace: 'First paragraph.', status: 'applied', appliedAt: ts }] });
    d.threads[1].status = 'answered'; d.threads[1].messages.push({ id: 'c2', role: 'claude', text: 'It is fine.', ts });
    await window.api.write(${JSON.stringify(P)}, JSON.stringify(d)); return 1;`, wait: 1500 },
  { name: 'unread', js: `return [document.querySelectorAll('#threads .thread.unread').length, document.querySelector('#filter [data-filter=todo]').textContent, CSS.highlights.has('claude-changed') ? [...CSS.highlights.get('claude-changed')][0].toString() : null, document.querySelector('#toast').textContent];` },
  { name: 'open-card', js: `document.querySelector('#threads .thread[data-id=t1]').click(); await new Promise(r=>setTimeout(r,500)); return [document.querySelectorAll('#threads .thread.unread').length, CSS.highlights.has('claude-changed'), document.querySelector('#filter [data-filter=todo]').textContent];` },
  { name: 'reopen-file', js: `await __ver.openFile('edit.md'); await new Promise(r=>setTimeout(r,500)); return [...document.querySelectorAll('#threads .thread.unread')].map(c=>c.dataset.id);`, wait: 600 },
];
