const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('setup', {
  open: () => ipcRenderer.invoke('settings:open'),
  save: (form) => ipcRenderer.invoke('settings:save', form),
  close: () => ipcRenderer.invoke('settings:close'),
});
