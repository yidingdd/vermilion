const { contextBridge, ipcRenderer } = require('electron');

const invoke = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);
const on = (ch) => (fn) => {
  const h = (_e, payload) => fn(payload);
  ipcRenderer.on(ch, h);
  return () => ipcRenderer.removeListener(ch, h);
};

contextBridge.exposeInMainWorld('api', {
  info: invoke('app:info'),
  startFile: invoke('app:startFile'),
  vaultChoose: invoke('vault:choose'),
  vaultSet: invoke('vault:set'),
  recent: invoke('recent:list'),
  file: {
    openDialog: invoke('file:openDialog'),
    openPath: invoke('file:openPath'),
    newDeck: invoke('file:newDeck'),
    opened: invoke('file:opened'),
    kind: invoke('file:kind'),
    setKind: invoke('file:setKind'),
  },
  tree: invoke('fs:tree'),
  read: invoke('fs:read'),
  write: invoke('fs:write'),
  claudeStatus: invoke('claude:status'),
  search: invoke('fs:search'),
  absPath: invoke('fs:abs'),
  contextMenu: invoke('fs:contextMenu'),
  snippets: invoke('fs:snippets'),
  comments: {
    load: invoke('comments:load'),
    add: invoke('comments:add'),
    reply: invoke('comments:reply'),
    resolve: invoke('comments:resolve'),
    remove: invoke('comments:delete'),
    removeMessage: invoke('comments:deleteMessage'),
    updateAnchor: invoke('comments:updateAnchor'),
    updateAnchors: invoke('comments:updateAnchors'),
    editMessage: invoke('comments:editMessage'),
  },
  edits: {
    apply: invoke('edits:apply'),
    undo: invoke('edits:undo'),
    reject: invoke('edits:reject'),
    reopen: invoke('edits:reopen'),
  },
  sessions: {
    list: invoke('sessions:list'),
    binding: invoke('sessions:binding'),
    bind: invoke('sessions:bind'),
  },
  ask: invoke('claude:ask'),
  review: invoke('claude:review'),
  writePatterns: invoke('claude:writePatterns'),
  cancel: invoke('claude:cancel'),
  snapshot: invoke('snapshot:save'),
  pdf: invoke('app:pdf'),
  fullscreen: invoke('app:fullscreen'),
  reveal: invoke('shell:reveal'),
  openExternal: invoke('shell:open'),
  onFsChanged: on('fs:changed'),
  onCommentsChanged: on('comments:changed'),
  onMenu: on('menu'),
  onOpen: on('app:open'),
  onSkin: on('app:skin'),
});
