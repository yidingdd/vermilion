// Claude's edit arriving while the file is open in the editor with unsaved typing: both survive.
// VER_VAULT=<folder with edit.md>
const P = '.comments/edit.md.json';
module.exports = [
  { name: 'open-edit', js: `await __ver.openFile('edit.md'); __ver.doc.setMode('edit'); return 1;`, wait: 800 },
  { name: 'type-unsaved', js: `const cm=document.querySelector('#doc-editor .cm-content').cmView?.view || null;
    const v = document.querySelector('#doc-editor .cm-editor'); const view = v && (v.cmView?.view);
    // type at the end through CodeMirror's DOM: use the editor API exposed on the element
    const ed = __ver.doc.editorView ? __ver.doc.editorView() : null; if (!ed) return 'no editor';
    ed.dispatch({ changes: { from: ed.state.doc.length, insert: 'MY UNSAVED LINE\\n' } }); return __ver.doc.isDirty();` , wait: 100 },
  { name: 'claude-edit', js: `const d = { version: 1, file: 'edit.md', threads: [{ id: 't1', anchor: { quote: 'The first paragraph stays as it is.' }, status: 'answered', createdAt: new Date().toISOString(),
      messages: [{ id: 'u', role: 'user', text: 'shorter', ts: new Date().toISOString() }, { id: 'c', role: 'claude', text: 'Done.', ts: new Date().toISOString(), edits: [{ find: 'The first paragraph stays as it is.', replace: 'First paragraph.', status: 'proposed' }] }] }] };
    await window.api.write(${JSON.stringify(P)}, JSON.stringify(d)); await new Promise(r=>setTimeout(r,800));
    const r = await window.api.edits.apply('edit.md', 't1', 'c', null); await new Promise(r=>setTimeout(r,600));
    const ed = __ver.doc.editorView(); const disk = await window.api.read('edit.md');
    return [r, ed.state.doc.toString().includes('First paragraph.'), ed.state.doc.toString().includes('MY UNSAVED LINE'), disk.includes('First paragraph.'), disk.includes('MY UNSAVED LINE')];`, wait: 1500 },
  { name: 'undo', js: `const r = await window.api.edits.undo('edit.md', 't1', 'c', 0); await new Promise(r=>setTimeout(r,600));
    const t = __ver.doc.editorView().state.doc.toString(); const disk = await window.api.read('edit.md');
    return [r, t.includes('The first paragraph stays as it is.'), t.includes('MY UNSAVED LINE'), disk.includes('The first paragraph stays as it is.')];`, wait: 1500 },
  { name: 'read-mode-disk', js: `__ver.doc.setMode('read'); await new Promise(r=>setTimeout(r,500)); const r = await window.api.edits.apply('edit.md', 't1', 'c', 0); await new Promise(r=>setTimeout(r,800)); return [r, (await window.api.read('edit.md')).includes('First paragraph.')];`, wait: 1200 },
];
