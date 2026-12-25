import { PERMISSIONS, type Permission, type StreamProfileId } from '../../../shared/protocol';
import { b64u, utf8 } from '../../../shared/secureChannel';
import type {
  ActiveSessionInfo,
  ApprovalRequest,
  HostIdentity,
  HostSettings,
  LanAddress,
  PairStateSnapshot,
  PublicDevice,
} from '../main/types';

interface HostSnapshot {
  identity: HostIdentity;
  settings: HostSettings;
  devices: PublicDevice[];
  sessions: ActiveSessionInfo[];
  pair: PairStateSnapshot;
  lan: LanAddress[];
  relayStatus: 'disabled' | 'connecting' | 'connected' | 'reconnecting';
  inputInfo: { available: boolean; gamepadMode: string };
  pendingApproval: ApprovalRequest | null;
}

interface HostBridge {
  getSnapshot(): Promise<HostSnapshot>;
  generatePairCode(): Promise<PairStateSnapshot>;
  clearPairCode(): Promise<PairStateSnapshot>;
  makeQrDataUrl(text: string): Promise<string>;
  updateSettings(patch: Partial<HostSettings>): Promise<HostSettings>;
  updateDevice(deviceId: string, patch: Partial<Pick<PublicDevice, 'name' | 'perms' | 'unattended'>>): Promise<PublicDevice | null>;
  revokeDevice(deviceId: string): Promise<boolean>;
  disconnectSession(sessionId: string): Promise<void>;
  disconnectAll(): Promise<void>;
  pickDownloadDir(): Promise<string | null>;
  addFirewallRule(): Promise<{ ok: boolean; message: string }>;
  respondApproval(id: string, approved: boolean, grantUnattended?: boolean): Promise<void>;
  testInput(): Promise<{ available: boolean; gamepadMode: string }>;
  copyText(text: string): Promise<void>;
  onStateUpdate(cb: (snap: HostSnapshot) => void): () => void;
}

declare global {
  interface Window {
    cyberlinkHost: HostBridge;
  }
}

const api = window.cyberlinkHost;
let currentSnap: HostSnapshot | null = null;
let selectedIp = '';
let lastQrKey = '';
let lastPairLinkUrl = '';

// Navigation
document.querySelectorAll<HTMLButtonElement>('.nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab!;
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tab}`));
  });
});

function formatCountdown(expiresAt: number | null): string {
  if (!expiresAt) return 'Inactive';
  const sec = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return sec > 0 ? `Expires in ${m}:${s}` : 'Expired';
}

async function renderPairQr(snap: HostSnapshot): Promise<void> {
  const img = document.getElementById('pairQrImg') as HTMLImageElement;
  const empty = document.getElementById('pairQrEmpty')!;
  const codeEl = document.getElementById('pairCodeText')!;
  const select = document.getElementById('pairIpSelect') as HTMLSelectElement;

  // Populate LAN IP select
  const ips = snap.lan.length > 0 ? snap.lan.map((l) => l.address) : ['127.0.0.1'];
  if (!selectedIp || !ips.includes(selectedIp)) {
    selectedIp = snap.lan.find((l) => l.primary)?.address ?? ips[0];
  }
  select.innerHTML = '';
  for (const ip of ips) {
    const opt = document.createElement('option');
    opt.value = ip;
    opt.textContent = ip;
    opt.selected = ip === selectedIp;
    select.appendChild(opt);
  }

  if (!snap.pair.active || !snap.pair.code) {
    codeEl.textContent = '---- ---- ---- ----';
    img.classList.add('hidden');
    empty.classList.remove('hidden');
    lastQrKey = '';
    lastPairLinkUrl = '';
    return;
  }

  codeEl.textContent = snap.pair.code;
  const relayForQr = snap.settings.internetAccessEnabled && snap.settings.relayUrl ? snap.settings.relayUrl : '';
  const qrKey = `${selectedIp}:${snap.settings.port}:${snap.pair.code}:${relayForQr}`;
  if (qrKey === lastQrKey) return;
  lastQrKey = qrKey;

  const payload: Record<string, string> = {
    u: `ws://${selectedIp}:${snap.settings.port}/signal`,
    c: snap.pair.code,
    n: snap.identity.hostName,
    h: snap.identity.hostId,
  };
  if (relayForQr) {
    payload.r = relayForQr;
  }
  const encoded = b64u(utf8.encode(JSON.stringify(payload)));
  const qrUrl = `http://${selectedIp}:${snap.settings.port}/#pair=${encoded}`;
  lastPairLinkUrl = qrUrl;
  const dataUrl = await api.makeQrDataUrl(qrUrl);
  img.src = dataUrl;
  img.classList.remove('hidden');
  empty.classList.add('hidden');
}

function escHtml(v: string): string {
  return v
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderStatus(snap: HostSnapshot): void {
  const activeCount = snap.sessions.length;
  document.getElementById('statusDot')!.classList.toggle('active', activeCount > 0);
  document.getElementById('hostStatusLabel')!.textContent =
    activeCount > 0 ? `${activeCount} active session${activeCount > 1 ? 's' : ''}` : 'Idle';

  document.getElementById('hostNameVal')!.textContent = snap.identity.hostName;
  document.getElementById('hostIdVal')!.textContent = snap.identity.hostId;
  document.getElementById('relayStatusVal')!.textContent = snap.relayStatus;
  document.getElementById('inputStatusVal')!.textContent = snap.inputInfo.available
    ? `Ready (${snap.inputInfo.gamepadMode})`
    : 'Unavailable';
  document.getElementById('activeCount')!.textContent = String(activeCount);
  document.getElementById('devicesCount')!.textContent = String(snap.devices.length);

  // LAN endpoints
  const lanList = document.getElementById('lanList')!;
  lanList.innerHTML = '';
  const addrs = snap.lan.length > 0 ? snap.lan : [{ name: 'Loopback', address: '127.0.0.1', primary: true }];
  for (const l of addrs) {
    const httpUrl = `http://${l.address}:${snap.settings.port}`;
    const row = document.createElement('div');
    row.className = 'lan-item';
    row.innerHTML = `
      <div>
        <div class="lan-url mono">${escHtml(httpUrl)}</div>
        <div class="muted" style="font-size:11px;">${escHtml(l.name)}</div>
      </div>
    `;
    const copyBtn = document.createElement('button');
    copyBtn.className = 'btn btn-ghost btn-sm';
    copyBtn.textContent = 'Copy';
    copyBtn.onclick = () => api.copyText(httpUrl);
    row.appendChild(copyBtn);
    lanList.appendChild(row);
  }

  // Sessions
  const sessionsList = document.getElementById('sessionsList')!;
  sessionsList.innerHTML = '';
  if (snap.sessions.length === 0) {
    sessionsList.innerHTML = '<div class="muted">No active remote sessions.</div>';
  } else {
    for (const s of snap.sessions) {
      const el = document.createElement('div');
      el.className = 'session-item';
      const st = s.stats;
      const encText = st?.encoderImplementation
        ? `${st.encoderImplementation}${st.powerEfficientEncoder ? ' (HW)' : ''}`
        : 'Negotiating...';
      const encMsText = st?.encodeMs != null ? `${st.encodeMs.toFixed(1)} ms` : '—';
      const limText = st?.qualityLimitationReason ?? 'none';
      const resText = st?.width && st?.height ? `${st.width}x${st.height}` : '—';
      const fpsText = st?.fps != null ? `${st.fps} fps` : '—';
      const brText = st?.bitrateKbps != null ? `${st.bitrateKbps} kbps` : '—';

      el.innerHTML = `
        <div class="session-top">
          <div>
            <strong>${escHtml(s.deviceName)}</strong>
            <span class="muted" style="margin-left:8px;">${escHtml(s.platform)} · ${escHtml(s.transport)} · ${escHtml(s.profile.toUpperCase())}</span>
          </div>
        </div>
        <div class="session-stats mono">
          <span>Encoder: ${escHtml(encText)}</span>
          <span>Encode: ${escHtml(encMsText)}</span>
          <span>Limit: ${escHtml(limText)}</span>
          <span>Res: ${escHtml(resText)}</span>
          <span>FPS: ${escHtml(fpsText)}</span>
          <span>Bitrate: ${escHtml(brText)}</span>
        </div>
      `;
      const discBtn = document.createElement('button');
      discBtn.className = 'btn btn-danger btn-sm';
      discBtn.textContent = 'Disconnect';
      discBtn.onclick = () => api.disconnectSession(s.sessionId);
      el.querySelector('.session-top')!.appendChild(discBtn);
      sessionsList.appendChild(el);
    }
  }
}

function renderDevices(snap: HostSnapshot): void {
  const list = document.getElementById('devicesList')!;
  list.innerHTML = '';
  if (snap.devices.length === 0) {
    list.innerHTML = '<div class="card muted">No paired devices yet. Go to Pair Device to connect a phone or browser.</div>';
    return;
  }

  for (const d of snap.devices) {
    const el = document.createElement('div');
    el.className = 'device-item';

    const top = document.createElement('div');
    top.className = 'device-top';
    top.innerHTML = `
      <div>
        <strong>${escHtml(d.name)}</strong>
        <span class="muted" style="margin-left:8px;">${escHtml(d.platform)} · Fingerprint <span class="mono">${escHtml(d.fingerprint)}</span></span>
      </div>
    `;
    const revokeBtn = document.createElement('button');
    revokeBtn.className = 'btn btn-danger btn-sm';
    revokeBtn.textContent = 'Revoke';
    revokeBtn.onclick = () => api.revokeDevice(d.deviceId);
    top.appendChild(revokeBtn);
    el.appendChild(top);

    const permsDiv = document.createElement('div');
    permsDiv.className = 'perm-grid';
    for (const p of PERMISSIONS) {
      const label = document.createElement('label');
      label.className = 'perm-chip';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = d.perms.includes(p);
      cb.onchange = () => {
        const next = cb.checked
          ? Array.from(new Set([...d.perms, p]))
          : d.perms.filter((x) => x !== p);
        api.updateDevice(d.deviceId, { perms: next as Permission[] });
      };
      label.appendChild(cb);
      label.appendChild(document.createTextNode(p));
      permsDiv.appendChild(label);
    }

    const unattLabel = document.createElement('label');
    unattLabel.className = 'perm-chip';
    unattLabel.title = snap.settings.allowUnattended
      ? 'Allow this device to connect without owner prompt'
      : 'Enable "Allow unattended access" in Settings first';
    const unattCb = document.createElement('input');
    unattCb.type = 'checkbox';
    unattCb.checked = d.unattended;
    unattCb.disabled = !snap.settings.allowUnattended;
    unattCb.onchange = () => api.updateDevice(d.deviceId, { unattended: unattCb.checked });
    unattLabel.appendChild(unattCb);
    unattLabel.appendChild(document.createTextNode('unattended'));
    permsDiv.appendChild(unattLabel);

    el.appendChild(permsDiv);
    list.appendChild(el);
  }
}

function renderSettings(snap: HostSnapshot): void {
  const s = snap.settings;
  const activeId = document.activeElement?.id;
  if (activeId !== 'setPort') (document.getElementById('setPort') as HTMLInputElement).value = String(s.port);
  (document.getElementById('setInternetAccess') as HTMLInputElement).checked = Boolean(s.internetAccessEnabled);
  if (activeId !== 'setRelayUrl') (document.getElementById('setRelayUrl') as HTMLInputElement).value = s.relayUrl;
  if (activeId !== 'setTurnUrl') (document.getElementById('setTurnUrl') as HTMLInputElement).value = s.turnUrl ?? '';
  if (activeId !== 'setTurnUser') (document.getElementById('setTurnUser') as HTMLInputElement).value = s.turnUsername ?? '';
  if (activeId !== 'setTurnPass') (document.getElementById('setTurnPass') as HTMLInputElement).value = s.turnCredential ?? '';
  (document.getElementById('setProfile') as HTMLSelectElement).value = s.defaultProfile;
  (document.getElementById('setLaunchAtLogin') as HTMLInputElement).checked = s.launchAtLogin;
  (document.getElementById('setKeepAwake') as HTMLInputElement).checked = Boolean(s.keepAwake);
  (document.getElementById('setUnattended') as HTMLInputElement).checked = s.allowUnattended;
  (document.getElementById('setAllowFiles') as HTMLInputElement).checked = s.allowFiles;
  (document.getElementById('setDownloadDir') as HTMLInputElement).value = s.downloadDir;
  (document.getElementById('powLock') as HTMLInputElement).checked = s.powerActions.lock;
  (document.getElementById('powSleep') as HTMLInputElement).checked = s.powerActions.sleep;
  (document.getElementById('powRestart') as HTMLInputElement).checked = s.powerActions.restart;
  (document.getElementById('powShutdown') as HTMLInputElement).checked = s.powerActions.shutdown;
}

let lastApprovalId = '';
function renderApproval(snap: HostSnapshot): void {
  const modal = document.getElementById('approvalModal')!;
  const req = snap.pendingApproval;
  if (!req) {
    lastApprovalId = '';
    modal.classList.add('hidden');
    return;
  }
  modal.classList.remove('hidden');
  document.getElementById('approvalKind')!.textContent =
    req.kind === 'pair' ? 'PAIRING REQUEST' : 'INCOMING SESSION';
  document.getElementById('approvalTitle')!.textContent =
    req.kind === 'pair' ? `Pair "${req.deviceName}"?` : `Allow "${req.deviceName}" to connect?`;
  document.getElementById('approvalDevice')!.textContent = req.deviceName;
  document.getElementById('approvalPlatform')!.textContent = req.platform;
  document.getElementById('approvalFingerprint')!.textContent = req.fingerprint;
  const wrap = document.getElementById('approveUnattendedWrap')!;
  const cb = document.getElementById('approveUnattended') as HTMLInputElement;
  if (req.kind === 'pair') {
    wrap.classList.remove('hidden');
    if (req.id !== lastApprovalId) {
      cb.checked = false;
      lastApprovalId = req.id;
    }
  } else {
    wrap.classList.add('hidden');
    cb.checked = false;
    lastApprovalId = req.id;
  }
  const sec = Math.max(0, Math.ceil((req.expiresAt - Date.now()) / 1000));
  document.getElementById('approvalCountdown')!.textContent = `${sec}s`;
}

async function applySnapshot(snap: HostSnapshot): Promise<void> {
  currentSnap = snap;
  renderStatus(snap);
  renderDevices(snap);
  renderSettings(snap);
  renderApproval(snap);
  await renderPairQr(snap);
}

// Button bindings
document.getElementById('emergencyBtn')!.addEventListener('click', () => api.disconnectAll());
document.getElementById('regenPairBtn')!.addEventListener('click', () => api.generatePairCode());
document.getElementById('copyPairLinkBtn')!.addEventListener('click', () => {
  if (lastPairLinkUrl) api.copyText(lastPairLinkUrl);
});
document.getElementById('clearPairBtn')!.addEventListener('click', () => api.clearPairCode());
document.getElementById('pairIpSelect')!.addEventListener('change', (e) => {
  selectedIp = (e.target as HTMLSelectElement).value;
  if (currentSnap) renderPairQr(currentSnap);
});

document.getElementById('saveNetBtn')!.addEventListener('click', async () => {
  const port = Number((document.getElementById('setPort') as HTMLInputElement).value);
  const internetAccessEnabled = (document.getElementById('setInternetAccess') as HTMLInputElement).checked;
  const relayUrl = (document.getElementById('setRelayUrl') as HTMLInputElement).value;
  const turnUrl = (document.getElementById('setTurnUrl') as HTMLInputElement).value;
  const turnUsername = (document.getElementById('setTurnUser') as HTMLInputElement).value;
  const turnCredential = (document.getElementById('setTurnPass') as HTMLInputElement).value;
  const defaultProfile = (document.getElementById('setProfile') as HTMLSelectElement).value as StreamProfileId;
  const launchAtLogin = (document.getElementById('setLaunchAtLogin') as HTMLInputElement).checked;
  const keepAwake = (document.getElementById('setKeepAwake') as HTMLInputElement).checked;
  await api.updateSettings({ port, internetAccessEnabled, relayUrl, turnUrl, turnUsername, turnCredential, defaultProfile, launchAtLogin, keepAwake });
});

document.getElementById('setInternetAccess')!.addEventListener('change', (e) => {
  api.updateSettings({ internetAccessEnabled: (e.target as HTMLInputElement).checked });
});
document.getElementById('setKeepAwake')!.addEventListener('change', (e) => {
  api.updateSettings({ keepAwake: (e.target as HTMLInputElement).checked });
});

document.getElementById('setUnattended')!.addEventListener('change', (e) => {
  api.updateSettings({ allowUnattended: (e.target as HTMLInputElement).checked });
});
document.getElementById('setAllowFiles')!.addEventListener('change', (e) => {
  api.updateSettings({ allowFiles: (e.target as HTMLInputElement).checked });
});
document.getElementById('pickDirBtn')!.addEventListener('click', () => api.pickDownloadDir());

const bindPower = (id: string, key: 'lock' | 'sleep' | 'restart' | 'shutdown') => {
  document.getElementById(id)!.addEventListener('change', (e) => {
    if (!currentSnap) return;
    api.updateSettings({
      powerActions: {
        ...currentSnap.settings.powerActions,
        [key]: (e.target as HTMLInputElement).checked,
      },
    });
  });
};
bindPower('powLock', 'lock');
bindPower('powSleep', 'sleep');
bindPower('powRestart', 'restart');
bindPower('powShutdown', 'shutdown');

document.getElementById('firewallBtn')!.addEventListener('click', async () => {
  const res = await api.addFirewallRule();
  document.getElementById('firewallMsg')!.textContent = res.message;
});

document.getElementById('testInputBtn')!.addEventListener('click', async () => {
  const res = await api.testInput();
  document.getElementById('testInputResult')!.textContent =
    `available=${res.available}, gamepadMode=${res.gamepadMode}`;
});

document.getElementById('approveBtn')!.addEventListener('click', () => {
  if (currentSnap?.pendingApproval) {
    const grantUnattended =
      currentSnap.pendingApproval.kind === 'pair' &&
      (document.getElementById('approveUnattended') as HTMLInputElement).checked;
    api.respondApproval(currentSnap.pendingApproval.id, true, grantUnattended);
  }
});
document.getElementById('denyBtn')!.addEventListener('click', () => {
  if (currentSnap?.pendingApproval) api.respondApproval(currentSnap.pendingApproval.id, false, false);
});

setInterval(() => {
  if (!currentSnap) return;
  document.getElementById('pairCountdown')!.textContent = formatCountdown(currentSnap.pair.expiresAt);
  if (currentSnap.pendingApproval) {
    const sec = Math.max(0, Math.ceil((currentSnap.pendingApproval.expiresAt - Date.now()) / 1000));
    document.getElementById('approvalCountdown')!.textContent = `${sec}s`;
  }
}, 1000);

api.onStateUpdate((snap) => {
  void applySnapshot(snap);
});

api.getSnapshot().then((snap) => {
  void applySnapshot(snap);
});
