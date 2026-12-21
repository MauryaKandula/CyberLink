import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('cyberlinkOverlay', {
  onUpdate: (cb: (data: { deviceName: string; count: number }) => void) => {
    ipcRenderer.on('overlay:update', (_e, data) => cb(data));
  },
  disconnectAll: () => {
    ipcRenderer.send('overlay:disconnectAll');
  },
});
