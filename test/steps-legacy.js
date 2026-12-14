// Old flat comment files next to a document: imported, not treated as a deck, never crash.
// VER_VAULT=<folder with legacy.md + legacy.md.comments.json (flat array) and broken.md + .comments/broken.md.json (bad JSON)>
module.exports = [
  { name: 'legacy-opens', js: `await __ver.openFile('legacy.md'); return [__ver.S.kind, __ver.S.comments.threads.length, __ver.S.comments.threads.map(t=>[t.resolved,t.status,t.messages.length]), document.querySelector('#panel-notice').textContent, document.querySelectorAll('#doc h1').length];`, wait: 900 },
  { name: 'resolved-drawer', js: `document.getElementById('toggle-resolved').click(); await new Promise(r=>setTimeout(r,400)); return document.querySelectorAll('#threads .thread').length;` },
  { name: 'broken-opens', js: `document.getElementById('toggle-resolved').click(); await __ver.openFile('broken.md'); return [__ver.S.kind, __ver.S.comments.threads.length, document.querySelector('#panel-notice').textContent, document.querySelectorAll('#doc h1').length];`, wait: 900 },
];
