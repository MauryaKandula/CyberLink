import { contextBridge, ipcRenderer } from 'electron';
import type { SignalBody, StreamProfileId } from '../../../shared/protocol';
import type { StreamStatsSnapshot } from '../main/types';

export interface CaptureStartPayload {
  sessionId: string;
  sourceId: string;
  profile: StreamProfileId;
  audio: boolean;
  maxWidth?: number;
  maxHeight?: number;
  monitorWidth?: number;
  monitorHeight?: number;
  iceServers: Array<{ urls: string[]; username?: string; credential?: string }>;
}

export interface BenchLoopbackRequest {
  sourceId: string;
  monitorWidth: number;
  monitorHeight: number;
  durationSec?: number;
}

contextBridge.exposeInMainWorld('cyberlinkCapture', {
  onStartSession: (cb: (payload: CaptureStartPayload) => void) => {
    ipcRenderer.on('capture:start', (_e, payload) => cb(payload));
  },
  onEndSession: (cb: (sessionId: string) => void) => {
    ipcRenderer.on('capture:end', (_e, sessionId) => cb(sessionId));
  },
  onSignal: (cb: (sessionId: string, body: SignalBody) => void) => {
    ipcRenderer.on('capture:signal', (_e, sessionId, body) => cb(sessionId, body));
  },
  onSwitchProfile: (cb: (sessionId: string, profile: StreamProfileId) => void) => {
    ipcRenderer.on('capture:profile', (_e, sessionId, profile) => cb(sessionId, profile));
  },
  onSwitchMonitor: (cb: (sessionId: string, sourceId: string, monitorWidth?: number, monitorHeight?: number) => void) => {
    ipcRenderer.on('capture:monitor', (_e, sessionId, sourceId, monitorWidth, monitorHeight) =>
      cb(sessionId, sourceId, monitorWidth, monitorHeight),
    );
  },
  onSendCtrl: (cb: (sessionId: string, json: string) => void) => {
    ipcRenderer.on('capture:sendCtrl', (_e, sessionId, json) => cb(sessionId, json));
  },
  onBenchLoopback: (cb: (req: BenchLoopbackRequest) => void) => {
    ipcRenderer.on('capture:benchLoopback', (_e, req) => cb(req));
  },
  sendBenchResult: (result: unknown) => {
    ipcRenderer.send('capture:benchResult', result);
  },

  sendSignal: (sessionId: string, body: SignalBody) => {
    ipcRenderer.send('capture:signalOut', sessionId, body);
  },
  sendCtrlMsg: (sessionId: string, json: string) => {
    ipcRenderer.send('capture:ctrlIn', sessionId, json);
  },
  sendCtrlOpen: (sessionId: string) => {
    ipcRenderer.send('capture:ctrlOpen', sessionId);
  },
  sendInputFrame: (sessionId: string, buf: ArrayBuffer) => {
    ipcRenderer.send('capture:inputIn', sessionId, buf);
  },
  sendFileText: (sessionId: string, text: string) => {
    ipcRenderer.send('capture:fileTextIn', sessionId, text);
  },
  sendFileBin: (sessionId: string, buf: ArrayBuffer) => {
    ipcRenderer.send('capture:fileBinIn', sessionId, buf);
  },
  sendStats: (sessionId: string, stats: StreamStatsSnapshot) => {
    ipcRenderer.send('capture:stats', sessionId, stats);
  },
  log: (msg: string) => {
    ipcRenderer.send('capture:log', msg);
  },
});
