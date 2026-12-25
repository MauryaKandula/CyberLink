import { contextBridge, ipcRenderer } from 'electron';
import type { HostSettings, PublicDevice } from '../main/types';

contextBridge.exposeInMainWorld('cyberlinkHost', {
  getSnapshot: () => ipcRenderer.invoke('host:getSnapshot'),
  generatePairCode: () => ipcRenderer.invoke('host:generatePairCode'),
  clearPairCode: () => ipcRenderer.invoke('host:clearPairCode'),
  makeQrDataUrl: (text: string) => ipcRenderer.invoke('host:makeQrDataUrl', text),
  updateSettings: (patch: Partial<HostSettings>) => ipcRenderer.invoke('host:updateSettings', patch),
  updateDevice: (deviceId: string, patch: Partial<Pick<PublicDevice, 'name' | 'perms' | 'unattended'>>) =>
    ipcRenderer.invoke('host:updateDevice', deviceId, patch),
  revokeDevice: (deviceId: string) => ipcRenderer.invoke('host:revokeDevice', deviceId),
  disconnectSession: (sessionId: string) => ipcRenderer.invoke('host:disconnectSession', sessionId),
  disconnectAll: () => ipcRenderer.invoke('host:disconnectAll'),
  pickDownloadDir: () => ipcRenderer.invoke('host:pickDownloadDir'),
  addFirewallRule: () => ipcRenderer.invoke('host:addFirewallRule'),
  respondApproval: (id: string, approved: boolean, grantUnattended?: boolean) =>
    ipcRenderer.invoke('host:respondApproval', id, approved, grantUnattended),
  testInput: () => ipcRenderer.invoke('host:testInput'),
  copyText: (text: string) => ipcRenderer.invoke('host:copyText', text),
  onStateUpdate: (cb: (snap: unknown) => void) => {
    const fn = (_e: unknown, snap: unknown) => cb(snap);
    ipcRenderer.on('host:stateUpdate', fn);
    return () => ipcRenderer.removeListener('host:stateUpdate', fn);
  },
});
