const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('partsmithDesktop', {
  claudeCode: {
    check: () => ipcRenderer.invoke('cc:check'),
    ask: req => ipcRenderer.invoke('cc:ask', req),
    cancel: id => ipcRenderer.send('cc:cancel', id),
    saveImage: (name, bytes) => ipcRenderer.invoke('cc:saveImage', name, bytes),
    onText: (id, fn) => { const h = (e, rid, t) => { if (rid === id) fn(t); }; ipcRenderer.on('cc:text', h); return () => ipcRenderer.removeListener('cc:text', h); },
  },
});
