const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('partsmithDesktop', {
  store: {
    dir: () => ipcRenderer.invoke('store:dir'), chooseDir: () => ipcRenderer.invoke('store:chooseDir'),
    read: n => ipcRenderer.invoke('store:read', n), write: (n, t) => ipcRenderer.invoke('store:write', n, t),
    remove: n => ipcRenderer.invoke('store:remove', n), list: () => ipcRenderer.invoke('store:list'),
  },
  claudeCode: {
    check: () => ipcRenderer.invoke('cc:check'),
    ask: req => ipcRenderer.invoke('cc:ask', req),
    cancel: id => ipcRenderer.send('cc:cancel', id),
    saveImage: (name, bytes) => ipcRenderer.invoke('cc:saveImage', name, bytes),
    onText: (id, fn) => { const h = (e, rid, t) => { if (rid === id) fn(t); }; ipcRenderer.on('cc:text', h); return () => ipcRenderer.removeListener('cc:text', h); },
  },
});
