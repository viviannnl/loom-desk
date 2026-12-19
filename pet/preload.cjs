const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('loom', {
  onState: f => ipcRenderer.on('state', (_e, s) => f(s)),
  onSet: f => ipcRenderer.on('set', (_e, s) => f(s)),
  onTouch: f => ipcRenderer.on('touch', (_e, s) => f(s)),
  solid: on => ipcRenderer.send('solid', !!on),
  report: o => ipcRenderer.send('report', o),
});
