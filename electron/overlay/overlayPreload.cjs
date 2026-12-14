const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('secretAreaOverlay', {
  onConfig: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('overlay:config', listener);
    return () => ipcRenderer.removeListener('overlay:config', listener);
  },
  onData: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, packet) => callback(packet);
    ipcRenderer.on('overlay:data', listener);
    return () => ipcRenderer.removeListener('overlay:data', listener);
  },
  getInitialState: () => ipcRenderer.invoke('overlay-win:get-initial-state'),
  moveBy: (dx, dy) => ipcRenderer.invoke('overlay-win:request-drag-move', { dx, dy }),
  commitDrag: () => ipcRenderer.invoke('overlay-win:commit-drag'),
});
