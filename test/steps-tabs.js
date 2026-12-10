// Tabs. VER_VAULT=/tmp/ver-tabs (copy of examples); a second folder /tmp/ver-tabs2 holds other.md and welcome.md.
const T = '__ver.tabs';
const wait = (ms) => `await new Promise(r => setTimeout(r, ${ms}));`;
const labels = `[...document.querySelectorAll('#tabbar .tab')].map(t => (t.classList.contains('active') ? '*' : '') + t.querySelector('.tab-name').textContent)`;
module.exports = [
  { name: 'three-tabs', js: `await __ver.openFile('welcome.md'); await __ver.openFile('demo.md'); __ver.deck.go(2); ${wait(200)} await __ver.openFile('starter.md'); return ${labels};`, wait: 800 },
  { name: 'doc-scrolled', js: `await ${T}.activate('/tmp/ver-tabs/welcome.md'); ${wait(300)} document.querySelector('#doc h2:nth-of-type(2)').scrollIntoView(); ${wait(200)} return [__ver.S.rel, __ver.doc.position()];` },
  { name: 'deck-place-kept', js: `await ${T}.activate('/tmp/ver-tabs/demo.md'); ${wait(300)} return [__ver.S.rel, __ver.deck.state.cur, document.querySelector('#page-no').textContent];` },
  { name: 'doc-place-kept', js: `await ${T}.activate('/tmp/ver-tabs/welcome.md'); ${wait(500)} return [__ver.S.rel, __ver.doc.position()];` },
  { name: 'ctrl-tab', js: `${T}.cycle(1); ${wait(500)} return [__ver.S.rel, ${labels}];` },
  { name: 'cmd-1', js: `document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit1', key: '1', metaKey: true, bubbles: true })); ${wait(500)} return __ver.S.rel;` },
  { name: 'other-folder', js: `await window.api.file.openPath('/tmp/ver-tabs2/other.md'); ${wait(1200)} return [__ver.S.vault, __ver.S.rel, ${labels}];`, wait: 400 },
  { name: 'same-name', js: `await window.api.file.openPath('/tmp/ver-tabs2/welcome.md'); ${wait(1200)} return ${labels};`, wait: 400 },
  { name: 'back-to-first-folder', js: `await ${T}.activate('/tmp/ver-tabs/demo.md'); ${wait(1200)} return [__ver.S.vault, __ver.S.rel, __ver.deck.state.cur];`, wait: 400 },
  { name: 'close-active', js: `await ${T}.close(); ${wait(600)} return [__ver.S.rel, ${labels}];` },
  { name: 'deleted-file', js: `await window.api.write('starter.md', 'x'); return 1;`, wait: 300 },
  { name: 'activate-deleted', js: `return 'skip';` },
  { name: 'persisted', js: `return JSON.parse(localStorage.getItem('tabs'));` },
];
