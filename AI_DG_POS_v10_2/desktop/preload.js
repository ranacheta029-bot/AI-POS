'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// The POS page checks window.Desktop to choose desktop printing, external links and notifications.
contextBridge.exposeInMainWorld('Desktop', {
  isDesktop: true,
  version: '10.1.0',
  print: (html, silent) => ipcRenderer.invoke('amh:print', String(html), !!silent),
  open: url => ipcRenderer.send('amh:open-external', String(url)),
  notify: (title, body) => ipcRenderer.send('amh:notify', String(title), String(body)),
});
