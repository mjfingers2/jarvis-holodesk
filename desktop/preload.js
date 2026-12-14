// 화면(웹) 쪽에서 맥 기능을 부탁할 수 있는 좁은 창구 하나만 열어 둔다.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('jarvis', {
  openApp: (app) => ipcRenderer.invoke('jarvis:openApp', String(app)),
  call: (number, video) => ipcRenderer.invoke('jarvis:call', String(number), Boolean(video)),
  openUrl: (url) => ipcRenderer.invoke('jarvis:openUrl', String(url)),
  systemInfo: () => ipcRenderer.invoke('jarvis:systemInfo'),
  ready: () => ipcRenderer.send('jarvis:ready'),
  hide: () => ipcRenderer.send('jarvis:hide'),
  quit: (reason) => ipcRenderer.send('jarvis:quit', String(reason ?? '')),
  setSpeaking: (on) => ipcRenderer.send('jarvis:speaking', Boolean(on)),
  setOverlay: (on) => ipcRenderer.send('jarvis:setOverlay', Boolean(on)),
  setPassthrough: (on) => ipcRenderer.send('jarvis:setPassthrough', Boolean(on)),
  onWake: (handler) => ipcRenderer.on('jarvis:wake', (_event, said) => handler(String(said))),
  onHeard: (handler) => ipcRenderer.on('jarvis:heard', (_event, said) => handler(String(said))),
  onPartial: (handler) => ipcRenderer.on('jarvis:partial', (_event, said) => handler(String(said))),
  onClap: (handler) => ipcRenderer.on('jarvis:clap', () => handler()),
});
