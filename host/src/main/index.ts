import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  app,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  nativeImage,
  powerSaveBlocker,
  safeStorage,
  screen,
} from 'electron';
import QRCode from 'qrcode';
import {
  LIMITS,
  decodeInput,
  isStreamProfileId,
  requiredPermission,
  validateCtrlClientMsg,
  type CtrlHostMsg,
  type Permission,
  type SignalBody,
  type StreamProfileId,
} from '../../../shared/protocol';
import { LanDiscoveryResponder } from './discovery';
import { FileReceiver } from './files';
import { createInputInjector, type Bounds, type InputInjector } from './input';
import { listHostMonitors, type HostMonitor } from './monitors';
import { executePowerAction, getEnabledPowerActions } from './power';
import { RelayClient } from './relay';
import { SignalingCore, type OwnerApprover, type SignalingSession } from './signaling';
import { FileHostStore, createSafeStorageProtector } from './store';
import { TelemetrySampler } from './telemetry';
import type {
  ActiveSessionInfo,
  ApprovalDecision,
  ApprovalRequest,
  HostSettings,
  LanAddress,
  PublicDevice,
  StreamStatsSnapshot,
} from './types';

// Chromium flags for ultra-low-latency WGC desktop capture & hardware H.264 encoding (NVENC/QSV/AMF)
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('disable-gpu-vsync');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('webrtc-max-cpu-consumption-percentage', '100');
app.commandLine.appendSwitch(
  'enable-features',
  'MediaFoundationD3D11VideoCapture,WebRtcAllowH264Receive,MediaFoundationClearPlayback',
);

app.setAppUserModelId('dev.cyberlink.host');

const ICE_SERVERS = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];

function buildIceServers(settings: HostSettings): Array<{ urls: string[]; username?: string; credential?: string }> {
  const servers: Array<{ urls: string[]; username?: string; credential?: string }> = [...ICE_SERVERS];
  const turnUrl = (settings.turnUrl ?? '').trim();
  if (turnUrl) {
    const entry: { urls: string[]; username?: string; credential?: string } = { urls: [turnUrl] };
    const u = (settings.turnUsername ?? '').trim();
    const c = (settings.turnCredential ?? '').trim();
    if (u) entry.username = u;
    if (c) entry.credential = c;
    servers.push(entry);
  }
  return servers;
}

// 16x16 cyan dot PNG fallback for Tray if icon file is missing
const FALLBACK_TRAY_DATAURL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAWUlEQVR4nGNgGAWjgLSAkZHxP9R8RkZGqBpwACMWIcgGkA0gGzAKBg0gW4AYyMbGxsjIyMjAwMDQ0NDwH6qGjo6O8T9UDR0dHSNYDR0dHSNYDV0dHSOYMQAALj4T8g6T7QAAAABJRU5ErkJggg==';

function getLanAddresses(): LanAddress[] {
  const nets = os.networkInterfaces();
  const out: LanAddress[] = [];
  for (const [name, list] of Object.entries(nets)) {
    if (!list) continue;
    for (const iface of list) {
      if (iface.family !== 'IPv4' || iface.internal) continue;
      if (iface.address.startsWith('169.254.')) continue; // skip APIPA
      const isPrivate =
        iface.address.startsWith('192.168.') ||
        iface.address.startsWith('10.') ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(iface.address);
      out.push({ name, address: iface.address, primary: isPrivate && out.length === 0 });
    }
  }
  if (out.length > 0 && !out.some((x) => x.primary)) {
    out[0].primary = true;
  }
  return out;
}

function resolveWebRoot(): string | null {
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, 'web')]
    : [path.resolve(__dirname, '..', '..', '..', 'dist')];
  for (const p of candidates) {
    if (fs.existsSync(path.join(p, 'index.html'))) return p;
  }
  return null;
}

function resolveTrayIcon(): Electron.NativeImage {
  const candidates = app.isPackaged
    ? [path.join(process.resourcesPath, 'icon.png'), path.join(path.dirname(app.getPath('exe')), 'resources', 'icon.png')]
    : [path.resolve(__dirname, '..', '..', 'build', 'icon.png')];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const img = nativeImage.createFromPath(p);
      if (!img.isEmpty()) return img.resize({ width: 16, height: 16 });
    }
  }
  return nativeImage.createFromDataURL(FALLBACK_TRAY_DATAURL);
}

interface RuntimeSession {
  sig: SignalingSession;
  profile: StreamProfileId;
  monitorId: string;
  monitorBounds: Bounds | null;
  stats: StreamStatsSnapshot | null;
  files: FileReceiver;
}

const isSmokeMode = process.argv.includes('--smoke-capture');
const isBenchMode = process.argv.includes('--bench-loopback');
const isEphemeralTestMode = isSmokeMode || isBenchMode;

async function main(): Promise<void> {
  if (!isEphemeralTestMode && !app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }

  await app.whenReady();

  const userDataArg = isEphemeralTestMode
    ? process.argv.find((a) => a.startsWith('--user-data-dir='))
    : undefined;
  const userDataDir = userDataArg ? userDataArg.slice('--user-data-dir='.length) : app.getPath('userData');
  const store = new FileHostStore(userDataDir, createSafeStorageProtector(safeStorage));
  const inputInjector: InputInjector = createInputInjector({ log: (...a) => console.log(...a) });
  const telemetry = new TelemetrySampler();

  let dashboardWin: BrowserWindow | null = null;
  let captureWin: BrowserWindow | null = null;
  let overlayWin: BrowserWindow | null = null;
  let tray: Tray | null = null;
  let isQuitting = false;
  let powerBlockerId: number | null = null;
  let pendingApproval: { req: ApprovalRequest; resolve: (decision: ApprovalDecision) => void } | null = null;
  let lastClipboardText = '';
  let ignoreNextClipboard = false;

  const runtimeSessions = new Map<string, RuntimeSession>();
  let cachedMonitors: HostMonitor[] = await listHostMonitors();

  function applyKeepAwake(enabled: boolean): void {
    if (enabled && powerBlockerId === null) {
      powerBlockerId = powerSaveBlocker.start('prevent-app-suspension');
    } else if (!enabled && powerBlockerId !== null) {
      if (powerSaveBlocker.isStarted(powerBlockerId)) {
        powerSaveBlocker.stop(powerBlockerId);
      }
      powerBlockerId = null;
    }
  }

  const approver: OwnerApprover = {
    requestApproval(req: ApprovalRequest): Promise<ApprovalDecision> {
      return new Promise((resolve) => {
        if (pendingApproval) {
          pendingApproval.resolve(false);
        }
        pendingApproval = { req, resolve };
        new Notification({
          title: req.kind === 'pair' ? 'CyberLink Pairing Request' : 'CyberLink Connection Request',
          body: `${req.deviceName} (${req.platform}) wants to connect. Open dashboard to allow or trust.`,
        }).show();
        showDashboard();
        if (dashboardWin && !dashboardWin.isDestroyed()) {
          dashboardWin.setAlwaysOnTop(true);
          dashboardWin.focus();
          dashboardWin.setAlwaysOnTop(false);
          dashboardWin.flashFrame(true);
        }
        broadcastSnapshot();
      });
    },
  };

  const signaling = new SignalingCore({
    store,
    approver,
    webRoot: resolveWebRoot(),
    hostVersion: app.getVersion(),
    iceServers: ICE_SERVERS,
    getIceServers: () => buildIceServers(store.getSettings()),
  });

  const discovery = new LanDiscoveryResponder({
    getInfo: () => {
      const id = store.getIdentity();
      return {
        hostId: id.hostId,
        hostName: id.hostName,
        signalPort: signaling.port || store.getSettings().port,
        hostVersion: app.getVersion(),
      };
    },
    log: (...a) => console.log(...a),
  });

  const relay = new RelayClient(signaling, () => store.getIdentity());

  function buildSnapshot() {
    const sessions: ActiveSessionInfo[] = Array.from(runtimeSessions.values(), (rs) => ({
      sessionId: rs.sig.sessionId,
      deviceId: rs.sig.deviceId,
      deviceName: rs.sig.deviceName,
      platform: rs.sig.platform,
      perms: rs.sig.perms,
      transport: rs.sig.transport,
      remoteAddr: rs.sig.remoteAddr,
      startedAt: rs.sig.startedAt,
      profile: rs.profile,
      monitorId: rs.monitorId,
      stats: rs.stats,
    }));

    return {
      identity: store.getIdentity(),
      settings: store.getSettings(),
      devices: store.listDevices(),
      sessions,
      pair: signaling.getPairState(),
      lan: getLanAddresses(),
      relayStatus: relay.status,
      inputInfo: {
        available: inputInjector.available,
        gamepadMode: inputInjector.gamepadMode,
      },
      pendingApproval: pendingApproval?.req ?? null,
    };
  }

  function broadcastDashboardOnly(): void {
    if (dashboardWin && !dashboardWin.isDestroyed() && dashboardWin.isVisible()) {
      dashboardWin.webContents.send('host:stateUpdate', buildSnapshot());
    }
  }

  function broadcastSnapshot(): void {
    broadcastDashboardOnly();
    updateTrayMenu();
    updateOverlayWindow();
  }

  function showDashboard(): void {
    if (!dashboardWin || dashboardWin.isDestroyed()) {
      dashboardWin = new BrowserWindow({
        width: 980,
        height: 680,
        minWidth: 820,
        minHeight: 560,
        backgroundColor: '#05070A',
        title: 'CyberLink Host',
        webPreferences: {
          preload: path.join(__dirname, '..', 'preload', 'dashboard.js'),
          contextIsolation: true,
          nodeIntegration: false,
        },
      });
      dashboardWin.setMenuBarVisibility(false);
      dashboardWin.loadFile(path.join(__dirname, '..', 'dashboard', 'index.html'));
      dashboardWin.on('close', (e) => {
        if (!isQuitting) {
          e.preventDefault();
          dashboardWin?.hide();
        }
      });
    }
    if (dashboardWin.isMinimized()) dashboardWin.restore();
    dashboardWin.show();
    dashboardWin.focus();
  }

  function ensureCaptureWindow(): BrowserWindow {
    if (captureWin && !captureWin.isDestroyed()) return captureWin;
    captureWin = new BrowserWindow({
      show: false,
      width: 320,
      height: 240,
      paintWhenInitiallyHidden: true,
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload', 'capture.js'),
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    captureWin.loadFile(path.join(__dirname, '..', 'capture', 'index.html'));
    return captureWin;
  }

  function updateOverlayWindow(): void {
    const count = runtimeSessions.size;
    if (count === 0) {
      if (overlayWin && !overlayWin.isDestroyed()) {
        overlayWin.close();
      }
      overlayWin = null;
      return;
    }

    const first = runtimeSessions.values().next().value as RuntimeSession;
    const targetDisplay =
      screen.getAllDisplays().find((d) => String(d.id) === first.monitorId) ?? screen.getPrimaryDisplay();

    if (!overlayWin || overlayWin.isDestroyed()) {
      overlayWin = new BrowserWindow({
        width: 380,
        height: 44,
        x: targetDisplay.workArea.x + Math.round((targetDisplay.workArea.width - 380) / 2),
        y: targetDisplay.workArea.y + 12,
        frame: false,
        transparent: true,
        alwaysOnTop: true,
        skipTaskbar: true,
        resizable: false,
        hasShadow: false,
        webPreferences: {
          preload: path.join(__dirname, '..', 'preload', 'overlay.js'),
          contextIsolation: true,
          nodeIntegration: false,
        },
      });
      overlayWin.setAlwaysOnTop(true, 'screen-saver');
      overlayWin.setContentProtection(true);
      overlayWin.loadFile(path.join(__dirname, '..', 'overlay', 'index.html'));
      overlayWin.webContents.once('did-finish-load', () => {
        overlayWin?.webContents.send('overlay:update', {
          deviceName: first.sig.deviceName,
          count,
        });
      });
    } else {
      overlayWin.webContents.send('overlay:update', {
        deviceName: first.sig.deviceName,
        count,
      });
    }
  }

  function updateTrayMenu(): void {
    if (!tray) return;
    const count = runtimeSessions.size;
    const curSettings = store.getSettings();
    const netLabel = curSettings.internetAccessEnabled && curSettings.relayUrl
      ? `LAN + Relay (${relay.status})`
      : 'LAN Only';
    tray.setToolTip(
      count > 0 ? `CyberLink Host — ${count} active session${count > 1 ? 's' : ''}` : `CyberLink Host — Idle (${netLabel})`,
    );
    const menu = Menu.buildFromTemplate([
      { label: 'Show Dashboard', click: () => showDashboard() },
      {
        label: 'Pair New Device',
        click: () => {
          signaling.generatePairCode();
          showDashboard();
        },
      },
      { label: `Active Sessions: ${count}`, enabled: false },
      { label: `Network: ${netLabel}`, enabled: false },
      { label: `Keep Awake: ${curSettings.keepAwake ? 'On' : 'Off'}`, enabled: false },
      { type: 'separator' },
      {
        label: 'Disconnect All (Emergency)',
        enabled: count > 0,
        click: () => disconnectAll('emergency-tray'),
      },
      {
        label: 'Quit CyberLink Host',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(menu);
  }

  function sendCtrl(sessionId: string, msg: CtrlHostMsg): void {
    if (!captureWin || captureWin.isDestroyed()) return;
    captureWin.webContents.send('capture:sendCtrl', sessionId, JSON.stringify(msg));
  }

  function disconnectAll(reason: string): void {
    signaling.kickAll(reason);
    inputInjector.releaseAll();
    broadcastSnapshot();
  }

  // ── Signaling events ──
  signaling.on('sessionOpen', async (sig: SignalingSession) => {
    cachedMonitors = await listHostMonitors();
    const primaryMon = cachedMonitors.find((m) => m.primary) ?? cachedMonitors[0];
    const settings = store.getSettings();
    const rs: RuntimeSession = {
      sig,
      profile: settings.defaultProfile,
      monitorId: primaryMon?.id ?? '0',
      monitorBounds: primaryMon?.physicalBounds ?? null,
      stats: null,
      files: new FileReceiver(
        () => store.getSettings().downloadDir,
        (ack) => sendCtrl(sig.sessionId, ack),
      ),
    };
    runtimeSessions.set(sig.sessionId, rs);

    new Notification({
      title: 'CyberLink Session Started',
      body: `${sig.deviceName} (${sig.platform}) connected.`,
    }).show();

    broadcastSnapshot();
  });

  signaling.on('sessionClose', (sessionId: string, reason: string) => {
    const rs = runtimeSessions.get(sessionId);
    if (rs) {
      rs.files.dispose();
      runtimeSessions.delete(sessionId);
      if (captureWin && !captureWin.isDestroyed()) {
        captureWin.webContents.send('capture:end', sessionId);
      }
      if (runtimeSessions.size === 0) {
        inputInjector.releaseAll();
      }
      new Notification({
        title: 'CyberLink Session Ended',
        body: `${rs.sig.deviceName} disconnected (${reason}).`,
      }).show();
      broadcastSnapshot();
    }
  });

  signaling.on('sessionSignal', async (sessionId: string, body: SignalBody) => {
    const rs = runtimeSessions.get(sessionId);
    if (!rs) return;

    if (body.k === 'start') {
      if (!rs.sig.perms.includes('view')) {
        rs.sig.end('permission-denied');
        return;
      }
      cachedMonitors = await listHostMonitors();
      const mon =
        cachedMonitors.find((m) => m.id === body.monitorId) ??
        cachedMonitors.find((m) => m.primary) ??
        cachedMonitors[0];
      const profile = isStreamProfileId(body.profile) ? body.profile : store.getSettings().defaultProfile;
      rs.profile = profile;
      if (mon) {
        rs.monitorId = mon.id;
        rs.monitorBounds = mon.physicalBounds;
      }
      const wantAudio = Boolean(body.audio) && rs.sig.perms.includes('audio');

      const cap = ensureCaptureWindow();
      const startPayload = {
        sessionId,
        sourceId: mon?.sourceId ?? 'screen:0:0',
        profile,
        audio: wantAudio,
        maxWidth: body.maxWidth,
        maxHeight: body.maxHeight,
        monitorWidth: mon?.physicalBounds.width,
        monitorHeight: mon?.physicalBounds.height,
        iceServers: buildIceServers(store.getSettings()),
      };
      if (cap.webContents.isLoading()) {
        cap.webContents.once('did-finish-load', () => cap.webContents.send('capture:start', startPayload));
      } else {
        cap.webContents.send('capture:start', startPayload);
      }
      broadcastSnapshot();
      return;
    }

    if (body.k === 'bye') {
      rs.sig.end(body.reason ?? 'client-bye');
      return;
    }

    if (captureWin && !captureWin.isDestroyed()) {
      captureWin.webContents.send('capture:signal', sessionId, body);
    }
  });

  signaling.on('pairState', () => broadcastSnapshot());
  signaling.on('devicesChanged', () => broadcastSnapshot());

  // ── Capture IPC ──
  ipcMain.on('capture:signalOut', (_e, sessionId: string, body: SignalBody) => {
    const rs = runtimeSessions.get(sessionId);
    if (!rs) return;
    if (body.k === 'bye') {
      rs.sig.end(body.reason ?? 'capture-failed');
      return;
    }
    rs.sig.sendBody(body);
  });

  ipcMain.on('capture:ctrlOpen', async (_e, sessionId: string) => {
    const rs = runtimeSessions.get(sessionId);
    if (!rs) return;
    cachedMonitors = await listHostMonitors();
    const settings = store.getSettings();
    const monitors = cachedMonitors.map(({ sourceId: _s, physicalBounds: _p, ...info }) => info);
    sendCtrl(sessionId, {
      k: 'hello',
      hostName: store.getIdentity().hostName,
      hostVersion: app.getVersion(),
      os: `${os.type()} ${os.release()}`,
      perms: rs.sig.perms,
      monitors,
      activeMonitor: rs.monitorId,
      profile: rs.profile,
      caps: {
        gamepad: inputInjector.gamepadMode,
        power: rs.sig.perms.includes('power') ? getEnabledPowerActions(settings) : [],
        shortcuts: true,
        files: settings.allowFiles && rs.sig.perms.includes('files'),
        maxFileBytes: LIMITS.maxFileBytes,
      },
    });
  });

  ipcMain.on('capture:inputIn', (_e, sessionId: string, buf: ArrayBuffer) => {
    const rs = runtimeSessions.get(sessionId);
    if (!rs || !rs.sig.perms.includes('input')) return;
    const frame = decodeInput(buf);
    if (!frame) return;
    if (frame.op === 'rel') {
      inputInjector.relMove(frame.dx, frame.dy);
    } else if (frame.op === 'abs') {
      const bounds = rs.monitorBounds ?? cachedMonitors[0]?.physicalBounds;
      if (bounds) inputInjector.absMove(frame.x, frame.y, bounds);
    } else if (frame.op === 'gamepad') {
      inputInjector.gamepad(frame.s);
    }
  });

  ipcMain.on('capture:ctrlIn', async (_e, sessionId: string, rawJson: string) => {
    const rs = runtimeSessions.get(sessionId);
    if (!rs) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return;
    }
    const msg = validateCtrlClientMsg(parsed);
    if (!msg) return;

    const perm: Permission | null = requiredPermission(msg);
    if (perm && !rs.sig.perms.includes(perm)) {
      sendCtrl(sessionId, { k: 'denied', what: msg.k });
      return;
    }

    switch (msg.k) {
      case 'btn':
        inputInjector.button(msg.b, msg.d);
        break;
      case 'key':
        inputInjector.key(msg.code, msg.d);
        break;
      case 'text':
        inputInjector.text(msg.s);
        break;
      case 'wheel':
        inputInjector.wheel(msg.dx, msg.dy);
        break;
      case 'media':
        inputInjector.media(msg.a);
        break;
      case 'shortcut':
        inputInjector.shortcut(msg.id);
        break;
      case 'release_all':
        inputInjector.releaseAll();
        break;
      case 'clip':
        ignoreNextClipboard = true;
        lastClipboardText = msg.text;
        clipboard.writeText(msg.text);
        break;
      case 'monitor': {
        cachedMonitors = await listHostMonitors();
        const mon = cachedMonitors.find((m) => m.id === msg.id);
        if (mon && captureWin && !captureWin.isDestroyed()) {
          rs.monitorId = mon.id;
          rs.monitorBounds = mon.physicalBounds;
          captureWin.webContents.send(
            'capture:monitor',
            sessionId,
            mon.sourceId,
            mon.physicalBounds.width,
            mon.physicalBounds.height,
          );
          sendCtrl(sessionId, { k: 'monitor', id: mon.id });
          broadcastSnapshot();
        }
        break;
      }
      case 'profile':
        rs.profile = msg.id;
        if (captureWin && !captureWin.isDestroyed()) {
          captureWin.webContents.send('capture:profile', sessionId, msg.id);
        }
        sendCtrl(sessionId, { k: 'profile', id: msg.id });
        broadcastSnapshot();
        break;
      case 'power': {
        const res = executePowerAction(msg.a, store.getSettings(), {
          lockWorkstation: () => inputInjector.lockWorkstation(),
          notifyScheduledShutdown: (action, onCancel) => {
            const n = new Notification({
              title: `CyberLink: PC will ${action} in 30s`,
              body: 'Click this notification to cancel.',
            });
            n.on('click', onCancel);
            n.show();
          },
        });
        if (!res.ok) {
          sendCtrl(sessionId, { k: 'denied', what: `power:${msg.a}` });
        }
        break;
      }
      case 'ping':
        sendCtrl(sessionId, { k: 'pong', ts: msg.ts, hostTs: Date.now() });
        break;
    }
  });

  ipcMain.on('capture:fileTextIn', (_e, sessionId: string, text: string) => {
    const rs = runtimeSessions.get(sessionId);
    if (!rs) return;
    if (!store.getSettings().allowFiles || !rs.sig.perms.includes('files')) {
      sendCtrl(sessionId, { k: 'denied', what: 'file' });
      return;
    }
    rs.files.handleText(text);
  });

  ipcMain.on('capture:fileBinIn', (_e, sessionId: string, buf: ArrayBuffer) => {
    const rs = runtimeSessions.get(sessionId);
    if (!rs) return;
    if (!store.getSettings().allowFiles || !rs.sig.perms.includes('files')) return;
    rs.files.handleBinary(new Uint8Array(buf));
  });

  ipcMain.on('capture:stats', (_e, sessionId: string, stats: StreamStatsSnapshot) => {
    const rs = runtimeSessions.get(sessionId);
    if (!rs) return;
    rs.stats = stats;
    // Update dashboard only — avoid rebuilding native Win32 Tray Menu every 2s!
    broadcastDashboardOnly();
  });

  ipcMain.on('capture:log', (_e, msg: string) => {
    console.log(msg);
  });

  ipcMain.on('overlay:disconnectAll', () => disconnectAll('overlay-disconnect'));

  // ── Dashboard IPC ──
  ipcMain.handle('host:getSnapshot', () => buildSnapshot());
  ipcMain.handle('host:generatePairCode', () => {
    const p = signaling.generatePairCode();
    broadcastSnapshot();
    return p;
  });
  ipcMain.handle('host:clearPairCode', () => {
    signaling.clearPairCode();
    return signaling.getPairState();
  });
  ipcMain.handle('host:makeQrDataUrl', (_e, text: string) =>
    QRCode.toDataURL(text, { margin: 1, width: 240, color: { dark: '#05070A', light: '#FFFFFF' } }),
  );
  ipcMain.handle('host:updateSettings', async (_e, patch: Partial<HostSettings>) => {
    const prev = store.getSettings();
    const next = store.updateSettings(patch);
    if (patch.launchAtLogin !== undefined && patch.launchAtLogin !== prev.launchAtLogin) {
      app.setLoginItemSettings({ openAtLogin: next.launchAtLogin });
    }
    if (next.keepAwake !== prev.keepAwake) {
      applyKeepAwake(next.keepAwake);
    }
    if (next.port !== prev.port) {
      await signaling.listen(next.port, '0.0.0.0');
    }
    const effectiveRelay = next.internetAccessEnabled ? next.relayUrl : '';
    const prevEffectiveRelay = prev.internetAccessEnabled ? prev.relayUrl : '';
    if (effectiveRelay !== prevEffectiveRelay) {
      relay.configure(effectiveRelay);
    }
    broadcastSnapshot();
    return next;
  });
  ipcMain.handle('host:updateDevice', (_e, deviceId: string, patch: Partial<Pick<PublicDevice, 'name' | 'perms' | 'unattended'>>) => {
    if (patch.unattended === true) {
      store.updateSettings({ allowUnattended: true });
    }
    const updated = store.updateDevice(deviceId, patch);
    if (updated) {
      for (const rs of runtimeSessions.values()) {
        if (rs.sig.deviceId === deviceId) {
          rs.sig.perms = [...updated.perms];
        }
      }
    }
    broadcastSnapshot();
    return updated;
  });
  ipcMain.handle('host:revokeDevice', (_e, deviceId: string) => {
    const ok = store.revokeDevice(deviceId);
    signaling.kickDevice(deviceId, 'device-revoked');
    broadcastSnapshot();
    return ok;
  });
  ipcMain.handle('host:disconnectSession', (_e, sessionId: string) => {
    signaling.kickSession(sessionId, 'owner-disconnected');
  });
  ipcMain.handle('host:disconnectAll', () => disconnectAll('owner-disconnected'));
  ipcMain.handle('host:pickDownloadDir', async () => {
    if (!dashboardWin) return null;
    const res = await dialog.showOpenDialog(dashboardWin, {
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: store.getSettings().downloadDir,
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    store.updateSettings({ downloadDir: res.filePaths[0] });
    broadcastSnapshot();
    return res.filePaths[0];
  });
  ipcMain.handle('host:addFirewallRule', () => {
    return new Promise<{ ok: boolean; message: string }>((resolve) => {
      const exe = app.getPath('exe').replace(/'/g, "''");
      const psCmd = `Start-Process netsh -ArgumentList 'advfirewall firewall add rule name="CyberLink Host" dir=in action=allow program="${exe}" enable=yes profile=private' -Verb RunAs -Wait`;
      execFile('powershell.exe', ['-NoProfile', '-Command', psCmd], { windowsHide: true }, (err) => {
        if (err) {
          resolve({ ok: false, message: 'UAC prompt cancelled or failed.' });
        } else {
          resolve({ ok: true, message: 'Private network firewall rule added.' });
        }
      });
    });
  });
  ipcMain.handle('host:respondApproval', (_e, id: string, approved: boolean, grantUnattended?: boolean) => {
    if (pendingApproval && pendingApproval.req.id === id) {
      const { resolve } = pendingApproval;
      pendingApproval = null;
      resolve({ approved: Boolean(approved), grantUnattended: Boolean(grantUnattended) });
      broadcastSnapshot();
    }
  });
  ipcMain.handle('host:testInput', () => ({
    available: inputInjector.available,
    gamepadMode: inputInjector.gamepadMode,
  }));
  ipcMain.handle('host:copyText', (_e, text: string) => {
    clipboard.writeText(text);
  });

  // ── Periodic telemetry & clipboard sync ──
  const telemetryTimer = setInterval(async () => {
    if (runtimeSessions.size === 0) return;
    const data = await telemetry.sample();
    for (const [sid] of runtimeSessions) {
      sendCtrl(sid, { k: 'telemetry', data });
    }
  }, 2000);

  const clipboardTimer = setInterval(() => {
    if (runtimeSessions.size === 0) return;
    const txt = clipboard.readText();
    if (txt === lastClipboardText) return;
    lastClipboardText = txt;
    if (ignoreNextClipboard) {
      ignoreNextClipboard = false;
      return;
    }
    for (const [sid, rs] of runtimeSessions) {
      if (rs.sig.perms.includes('clipboard')) {
        sendCtrl(sid, { k: 'clip', text: txt.slice(0, LIMITS.maxClipboardChars) });
      }
    }
  }, 1000);

  // Invalidate cached Win32 display metrics when monitors change resolution/layout
  const onDisplayChanged = () => {
    inputInjector.invalidateMetrics?.();
    void listHostMonitors().then((m) => {
      cachedMonitors = m;
    }).catch(() => {});
  };
  screen.on('display-metrics-changed', onDisplayChanged);
  screen.on('display-added', onDisplayChanged);
  screen.on('display-removed', onDisplayChanged);

  // ── Start server, relay, tray, shortcut, dashboard ──
  const settings = store.getSettings();
  const listenPort = isEphemeralTestMode ? 0 : settings.port;
  const boundPort = await signaling.listen(listenPort, '0.0.0.0');
  console.log(`[cyberlink-host] Signaling listening on 0.0.0.0:${boundPort}`);
  const discPort = isEphemeralTestMode ? 0 : await discovery.start();
  if (discPort > 0) {
    console.log(`[cyberlink-host] LAN discovery listening on UDP 0.0.0.0:${discPort}`);
  }
  applyKeepAwake(isEphemeralTestMode ? false : settings.keepAwake);
  if (!isEphemeralTestMode && settings.internetAccessEnabled && settings.relayUrl) {
    relay.configure(settings.relayUrl);
  }

  if (!isEphemeralTestMode) {
    tray = new Tray(resolveTrayIcon());
    tray.on('double-click', () => showDashboard());
    updateTrayMenu();
    globalShortcut.register('CommandOrControl+Alt+Shift+X', () => {
      disconnectAll('emergency-hotkey');
    });
  }

  ensureCaptureWindow();

  if (isBenchMode) {
    const outArg = process.argv.find((a) => a.startsWith('--bench-out='));
    const outPath = outArg ? outArg.slice('--bench-out='.length) : path.join(os.tmpdir(), 'cyberlink-bench.json');
    const durArg = process.argv.find((a) => a.startsWith('--bench-sec='));
    const durationSec = durArg ? Math.max(3, Math.min(180, Number(durArg.slice('--bench-sec='.length)) || 5)) : 5;
    const gpu = app.getGPUFeatureStatus();
    cachedMonitors = await listHostMonitors();
    const mon = cachedMonitors.find((m) => m.primary) ?? cachedMonitors[0];
    const cap = ensureCaptureWindow();
    ipcMain.once('capture:benchResult', (_e, res) => {
      const payload = JSON.stringify({
        version: app.getVersion(),
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        monitor: mon ? { width: mon.physicalBounds.width, height: mon.physicalBounds.height } : null,
        gpu,
        durationSec,
        data: res,
      }, null, 2);
      try { fs.writeFileSync(outPath, payload, 'utf8'); } catch { /* ignore */ }
      console.log(payload);
      isQuitting = true;
      app.exit(res?.ok ? 0 : 1);
    });
    const req = {
      sourceId: mon?.sourceId ?? 'screen:0:0',
      monitorWidth: mon?.physicalBounds.width ?? 1920,
      monitorHeight: mon?.physicalBounds.height ?? 1080,
      durationSec,
    };
    if (cap.webContents.isLoading()) {
      cap.webContents.once('did-finish-load', () => cap.webContents.send('capture:benchLoopback', req));
    } else {
      cap.webContents.send('capture:benchLoopback', req);
    }
    setTimeout(() => {
      console.error('[bench] Timeout');
      isQuitting = true;
      app.exit(1);
    }, (durationSec * 2 + 25) * 1000);
  } else if (isSmokeMode) {
    // Automated smoke test: acquire desktop stream & create H264 offer, then exit cleanly
    cachedMonitors = await listHostMonitors();
    const mon = cachedMonitors.find((m) => m.primary) ?? cachedMonitors[0];
    const cap = ensureCaptureWindow();
    const smokeId = 'smoke-test-session';
    ipcMain.once('capture:signalOut', (_e, sid, body: SignalBody) => {
      if (sid === smokeId && body.k === 'offer') {
        console.log(`[smoke] Offer generated, H264=${/H264/i.test(body.sdp)}, sdpLen=${body.sdp.length}`);
        cap.webContents.send('capture:end', smokeId);
        setTimeout(() => {
          isQuitting = true;
          app.quit();
        }, 300);
      }
    });
    const payload = {
      sessionId: smokeId,
      sourceId: mon?.sourceId ?? 'screen:0:0',
      profile: 'balanced' as StreamProfileId,
      audio: false,
      monitorWidth: mon?.physicalBounds.width,
      monitorHeight: mon?.physicalBounds.height,
      iceServers: ICE_SERVERS,
    };
    if (cap.webContents.isLoading()) {
      cap.webContents.once('did-finish-load', () => cap.webContents.send('capture:start', payload));
    } else {
      cap.webContents.send('capture:start', payload);
    }
    setTimeout(() => {
      console.error('[smoke] Timeout waiting for capture offer');
      isQuitting = true;
      app.exit(1);
    }, 12_000);
  } else {
    showDashboard();
  }

  app.on('second-instance', () => {
    showDashboard();
  });

  app.on('before-quit', async () => {
    isQuitting = true;
    clearInterval(telemetryTimer);
    clearInterval(clipboardTimer);
    applyKeepAwake(false);
    globalShortcut.unregisterAll();
    inputInjector.releaseAll();
    relay.stop();
    await discovery.close();
    await signaling.close();
  });

  app.on('window-all-closed', () => {
    // Keep alive in system tray on Windows unless quitting
  });
}

main().catch((err) => {
  console.error('[cyberlink-host] Fatal error:', err);
  app.exit(1);
});
