const { contextBridge, ipcRenderer } = require('electron');
const ask = name => (...args) => ipcRenderer.invoke(name, ...args);
contextBridge.exposeInMainWorld('host', {
  load: ask('load'), save: ask('save'), tray: ask('tray'), watch: ask('watch'), live: ask('live'),
  notify: ask('notify'), login: ask('login'), quitReady: ask('quit-ready'),
  on: fn => { ipcRenderer.on('event', (_, type, value) => fn(type, value)); },
});
