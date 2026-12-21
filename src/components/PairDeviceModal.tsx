import React, { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  X,
  Download,
  Smartphone,
  ShieldCheck,
  KeyRound,
  Trash2,
  Cast,
  Gauge,
  AlertTriangle,
  Wifi,
  Globe,
  RefreshCw,
  Copy,
  Check,
  Activity,
  Terminal,
  QrCode,
} from 'lucide-react';
import { usePWAInstall } from '../utils/usePWAInstall';
import {
  ALL_SCOPES,
  PairedDevice,
  PermissionScope,
  STREAM_QUALITY_PROFILES,
  StreamQualityProfile,
  isPrivateLanAddress,
} from '../utils/astraEngine';
import type { ConnectionModeStatus } from '../utils/networkConfig';

interface DiagnosticsResponse {
  timestamp: number;
  serverStatus: string;
  requirePairingAuth: boolean;
  lanBridgeEnabled: boolean;
  corsMode: string;
  iceMode: string;
  turnEnabled: boolean;
  turnTtlSeconds: number;
  stunFallbackActive: boolean;
  activeRooms: number;
  activePairedDevices: number;
  uptimeSeconds: number;
  modes: ConnectionModeStatus[];
}

interface PairDeviceModalProps {
  isOpen: boolean;
  onClose: () => void;
  roomId: string;
  wifiIp: string;
  wifiPort: number;
  connectedClients: number;
  wsRttMs: number | null;
  wsConnected: boolean;
  webrtcConnected: boolean;
  initialPairCode?: string;
  authNotice?: string | null;
  isScreenSharing: boolean;
  onStartScreenShare: () => void;
  onStopScreenShare: () => void;
  qualityProfile: StreamQualityProfile['id'];
  onChangeQualityProfile: (profile: StreamQualityProfile['id']) => void;
  pairedDevices: PairedDevice[];
  onRefreshDevices: () => void;
  onSessionApproved: (token: string, device: PairedDevice) => void;
  onRevokeAll: () => void;
  onRevokeDevice: (deviceId: string) => void;
}

type ModalTab = 'wizard' | 'diagnostics' | 'install';

const WIN_INSTALL_CMD = `.\\companion\\install_windows.ps1 -EnableScreen -RequireToken -ConfigureFirewall`;
const WIN_MANUAL_CMD = `pip install -r companion/requirements.txt && python companion/wifi_mouse_server.py --enable-screen --require-token`;
const ANDROID_CAP_CMD = `npm ci && npm run build && npm install -D @capacitor/cli @capacitor/core @capacitor/android && npx cap add android && npx cap sync android && npx cap open android`;

export const PairDeviceModal: React.FC<PairDeviceModalProps> = ({
  isOpen,
  onClose,
  roomId,
  wifiIp,
  wifiPort,
  wsRttMs,
  wsConnected,
  webrtcConnected,
  initialPairCode = '',
  authNotice = null,
  isScreenSharing,
  onStartScreenShare,
  onStopScreenShare,
  qualityProfile,
  onChangeQualityProfile,
  pairedDevices,
  onRefreshDevices,
  onSessionApproved,
  onRevokeAll,
  onRevokeDevice,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [activeTab, setActiveTab] = useState<ModalTab>('wizard');
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [codeInput, setCodeInput] = useState(initialPairCode);
  const [deviceName, setDeviceName] = useState('Mobile Device');
  const [selectedScopes, setSelectedScopes] = useState<PermissionScope[]>([
    'input',
    'screen',
    'clipboard',
    'files',
  ]);
  const [selectedMode, setSelectedMode] = useState<'local-lan' | 'direct-p2p' | 'turn-relay'>(
    'direct-p2p'
  );
  const [authMessage, setAuthMessage] = useState<string | null>(null);
  const [unattendedConsent, setUnattendedConsent] = useState(false);
  const [diagnostics, setDiagnostics] = useState<DiagnosticsResponse | null>(null);
  const [diagLoading, setDiagLoading] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (initialPairCode) setCodeInput(initialPairCode);
  }, [initialPairCode]);

  const runDiagnostics = useCallback(async () => {
    setDiagLoading(true);
    try {
      const res = await fetch(
        `/api/diagnostics?targetIp=${encodeURIComponent(wifiIp || '')}`
      );
      if (res.ok) {
        const data: DiagnosticsResponse = await res.json();
        setDiagnostics(data);
        const lan = data.modes.find((m) => m.id === 'local-lan');
        const turn = data.modes.find((m) => m.id === 'turn-relay');
        if (lan?.available) setSelectedMode('local-lan');
        else if (turn?.available) setSelectedMode('turn-relay');
        else setSelectedMode('direct-p2p');
      }
    } catch {
      // Non-fatal in offline/PWA mode
    } finally {
      setDiagLoading(false);
    }
  }, [wifiIp]);

  useEffect(() => {
    if (!isOpen) return;
    onRefreshDevices();
    runDiagnostics();
  }, [isOpen, onRefreshDevices, runDiagnostics]);

  useEffect(() => {
    if (!pairingCode) {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    // Use URL fragment (#) so single-use pairing code never hits server access logs / Referer
    const pairUrl = `${window.location.origin}${window.location.pathname}#pair=${encodeURIComponent(
      roomId
    )}&code=${encodeURIComponent(pairingCode)}`;
    QRCode.toDataURL(pairUrl, {
      width: 168,
      margin: 1,
      color: { dark: '#00F0FF', light: '#05080F' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [pairingCode, roomId]);

  if (!isOpen) return null;

  const toggleScope = (scope: PermissionScope) => {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
    );
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setAuthMessage('Clipboard copy blocked by browser; select text manually.');
    }
  };

  const handleGenerateCode = async () => {
    try {
      const res = await fetch('/api/pairing/code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId }),
      });
      const data = await res.json();
      if (data.code) {
        setPairingCode(data.code);
        setCodeInput(data.code);
        setAuthMessage(
          `Single-use code & QR valid for ${Math.round((data.ttlSeconds || 300) / 60)} min.`
        );
      } else {
        setAuthMessage(data.error || 'Could not generate pairing code.');
      }
    } catch {
      setAuthMessage('Backend unreachable for pairing code.');
    }
  };

  const handleApprovePairing = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await fetch('/api/pairing/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomId,
          code: codeInput.trim(),
          deviceName,
          platform: isIOS ? 'iOS Safari' : 'Android / Web PWA',
          scopes: selectedScopes,
          ttlHours: unattendedConsent ? 72 : 24,
        }),
      });
      const data = await res.json();
      if (res.ok && data.token && data.device) {
        onSessionApproved(data.token, data.device);
        setPairingCode(null);
        setQrDataUrl(null);
        setCodeInput('');
        setAuthMessage(`Paired "${data.device.name}" with scoped in-memory token.`);
        onRefreshDevices();
      } else {
        setAuthMessage(data.error || 'Approval rejected.');
      }
    } catch {
      setAuthMessage('Network error approving device.');
    }
  };

  const handleInstallPwa = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setAuthMessage(
      isIOS
        ? 'iOS Safari: Tap Share -> Add to Home Screen.'
        : 'Use your browser menu -> Install app to add CyberLink to your home screen.'
    );
  };

  const navConn = (navigator as Navigator & { connection?: { effectiveType?: string; downlink?: number } }).connection;
  const networkOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  const isLanTarget = isPrivateLanAddress(wifiIp);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pairing-modal-title"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
    >
      <div className="w-full max-w-2xl bg-[#0B111C] border border-[#00F0FF]/35 rounded-2xl p-4 sm:p-5 space-y-4 my-6">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div>
            <h2 id="pairing-modal-title" className="text-lg font-display font-bold text-white">
              Connection Wizard, QR Pairing & Diagnostics
            </h2>
            <p className="text-xs text-slate-400">
              Room {roomId} · Target {wifiIp}:{wifiPort} · Auth required by default.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Setup Modal"
            className="p-2 rounded-lg bg-black/40 hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Auth Notice Banner */}
        {authNotice && (
          <div className="px-3 py-2 rounded-lg bg-[#F5A524]/15 border border-[#F5A524]/40 text-xs font-mono text-[#F5A524] flex items-center gap-2">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>{authNotice}</span>
          </div>
        )}

        {/* Modal Tabs */}
        <div className="grid grid-cols-3 gap-1.5 bg-black/40 p-1 rounded-xl border border-slate-800 text-xs font-mono">
          {(
            [
              { id: 'wizard', label: '1. Pair & QR', icon: QrCode },
              { id: 'diagnostics', label: '2. Diagnostics', icon: Activity },
              { id: 'install', label: '3. Win & Android', icon: Terminal },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`py-2 px-2 rounded-lg flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#00F0FF] text-[#05080F] font-bold'
                    : 'text-slate-300 hover:bg-slate-800/70'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* TAB 1: WIZARD & QR PAIRING */}
        {activeTab === 'wizard' && (
          <div className="space-y-3.5">
            {/* Step 1: 3 Connection Modes */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                diagnostics?.modes || [
                  {
                    id: 'local-lan' as const,
                    label: 'Secure Local Network',
                    available: false,
                    configured: false,
                    statusText: 'Checking...',
                    detail: 'Private Wi-Fi bridge mode.',
                  },
                  {
                    id: 'direct-p2p' as const,
                    label: 'Direct Internet P2P',
                    available: true,
                    configured: true,
                    statusText: 'Ready (STUN)',
                    detail: 'Zero-config Google public STUN.',
                  },
                  {
                    id: 'turn-relay' as const,
                    label: 'Authenticated TURN',
                    available: false,
                    configured: false,
                    statusText: 'Optional (Unset)',
                    detail: 'Graceful degradation when unset.',
                  },
                ]
              ).map((m) => {
                const isSelected = selectedMode === m.id;
                const ModeIcon = m.id === 'local-lan' ? Wifi : m.id === 'direct-p2p' ? Globe : ShieldCheck;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMode(m.id)}
                    className={`p-2.5 rounded-xl border text-left cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[#00F0FF]/12 border-[#00F0FF]/70'
                        : 'bg-black/35 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <ModeIcon className={`w-3.5 h-3.5 ${m.available ? 'text-[#10B981]' : 'text-slate-400'}`} />
                      <span
                        className={`text-[10px] font-mono ${
                          m.available ? 'text-[#10B981]' : 'text-[#F5A524]'
                        }`}
                      >
                        {m.statusText}
                      </span>
                    </div>
                    <div className="text-xs font-display font-bold text-white mt-1.5">
                      {m.label}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5 leading-snug">
                      {m.detail}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Step 2 & 3: QR Code + Scoped Approval */}
            <div className="p-3.5 rounded-xl bg-black/35 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="text-sm font-display font-bold text-[#00F0FF] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" />
                  <span>QR & 6-Digit Ephemeral Pairing</span>
                </div>
                <button
                  type="button"
                  onClick={handleGenerateCode}
                  className="px-3 py-1.5 rounded-lg bg-[#00F0FF] text-[#05080F] font-display font-bold text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Generate Code & QR</span>
                </button>
              </div>

              {pairingCode && (
                <div className="flex flex-col sm:flex-row items-center gap-3 p-3 rounded-xl bg-[#05080F] border border-[#00F0FF]/40">
                  {qrDataUrl && (
                    <img
                      src={qrDataUrl}
                      alt="CyberLink Pairing QR Code"
                      className="w-32 h-32 rounded-lg border border-slate-800 shrink-0"
                    />
                  )}
                  <div className="space-y-1.5 text-center sm:text-left">
                    <div className="text-xs text-slate-400">
                      Scan with your phone camera or enter this one-time code:
                    </div>
                    <div className="font-mono text-2xl font-bold text-[#00F0FF] tracking-[0.28em]">
                      {pairingCode}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">
                      QR uses URL fragment (#) so codes stay out of server logs.
                    </div>
                  </div>
                </div>
              )}

              <form onSubmit={handleApprovePairing} className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={deviceName}
                    onChange={(e) => setDeviceName(e.target.value)}
                    aria-label="Device name"
                    placeholder="Device name (e.g. Samsung S24 Ultra)"
                    className="h-9 px-3 rounded-lg bg-[#05080F] border border-slate-700 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={codeInput}
                    onChange={(e) => setCodeInput(e.target.value)}
                    aria-label="6-digit pairing code"
                    placeholder="6-digit pairing code"
                    className="h-9 px-3 rounded-lg bg-[#05080F] border border-slate-700 text-xs font-mono text-white tabular-nums"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                  {ALL_SCOPES.map((scope) => {
                    const checked = selectedScopes.includes(scope);
                    return (
                      <button
                        key={scope}
                        type="button"
                        onClick={() => toggleScope(scope)}
                        className={`px-2.5 py-1 rounded-md border cursor-pointer ${
                          checked
                            ? 'bg-[#00F0FF]/15 text-[#00F0FF] border-[#00F0FF]/50'
                            : 'bg-[#05080F] text-slate-400 border-slate-800'
                        }`}
                      >
                        {scope}
                      </button>
                    );
                  })}
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={unattendedConsent}
                    onChange={(e) => setUnattendedConsent(e.target.checked)}
                    className="accent-[#F5A524]"
                  />
                  <AlertTriangle className="w-3.5 h-3.5 text-[#F5A524] shrink-0" />
                  <span>Explicit consent for extended 72h session (default 24h).</span>
                </label>

                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="submit"
                    className="px-3.5 py-2 rounded-lg bg-[#10B981] text-[#05080F] font-display font-bold text-xs cursor-pointer"
                  >
                    Approve & Pair Device
                  </button>
                  <button
                    type="button"
                    onClick={onRevokeAll}
                    className="px-3.5 py-2 rounded-lg bg-[#FF3366]/15 hover:bg-[#FF3366]/25 border border-[#FF3366]/40 text-[#FF3366] font-mono text-xs cursor-pointer"
                  >
                    End All Sessions
                  </button>
                </div>
              </form>

              {authMessage && <p className="text-xs font-mono text-[#00F0FF]">{authMessage}</p>}

              {pairedDevices.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-slate-800">
                  {pairedDevices.map((d) => (
                    <div
                      key={d.id}
                      className="flex items-center justify-between gap-2 text-xs font-mono px-2.5 py-1.5 rounded-lg bg-[#05080F] border border-slate-800"
                    >
                      <div className="truncate">
                        <span className={d.revoked ? 'text-slate-500 line-through' : 'text-white'}>
                          {d.name}
                        </span>
                        <span className="text-slate-500 ml-2">{d.scopes.join(', ')}</span>
                      </div>
                      {!d.revoked ? (
                        <button
                          type="button"
                          onClick={() => onRevokeDevice(d.id)}
                          className="text-[#FF3366] hover:underline flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Revoke</span>
                        </button>
                      ) : (
                        <span className="text-slate-500">Revoked</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Stream Quality Profile */}
            <div className="p-3.5 rounded-xl bg-black/35 border border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="text-sm font-display font-bold text-white flex items-center gap-1.5">
                  <Gauge className="w-4 h-4 text-[#F5A524]" />
                  <span>Stream Quality Profile</span>
                </div>
                <button
                  type="button"
                  onClick={isScreenSharing ? onStopScreenShare : onStartScreenShare}
                  className="px-3 py-1.5 rounded-lg bg-[#F5A524] text-[#05080F] font-display font-bold text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Cast className="w-3.5 h-3.5" />
                  <span>{isScreenSharing ? 'Stop Mirror' : 'Start Screen Share'}</span>
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {STREAM_QUALITY_PROFILES.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onChangeQualityProfile(p.id)}
                    className={`p-2 rounded-lg border text-left cursor-pointer ${
                      qualityProfile === p.id
                        ? 'bg-[#00F0FF]/15 border-[#00F0FF] text-[#00F0FF]'
                        : 'bg-[#05080F] border-slate-800 text-slate-300'
                    }`}
                  >
                    <div className="text-xs font-display font-bold">{p.label}</div>
                    <div className="text-[10px] font-mono text-slate-400">
                      {p.height}p · {p.frameRate}Hz
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: CONNECTION DIAGNOSTICS */}
        {activeTab === 'diagnostics' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-sm font-display font-bold text-white">
                Automatic Network & Security Diagnostics
              </div>
              <button
                type="button"
                onClick={runDiagnostics}
                disabled={diagLoading}
                className="px-3 py-1.5 rounded-lg bg-[#05080F] hover:bg-slate-800 border border-slate-700 text-xs font-mono text-[#00F0FF] flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${diagLoading ? 'animate-spin' : ''}`} />
                <span>Re-run</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs font-mono">
              <div className="p-2.5 rounded-lg bg-black/40 border border-slate-800">
                <div className="text-slate-500">Browser Network</div>
                <div className={networkOnline ? 'text-[#10B981]' : 'text-[#FF3366]'}>
                  {networkOnline ? 'Online' : 'Offline'}{' '}
                  {navConn?.effectiveType ? `(${navConn.effectiveType})` : ''}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-black/40 border border-slate-800">
                <div className="text-slate-500">WebSocket Relay</div>
                <div className={wsConnected ? 'text-[#10B981]' : 'text-[#F5A524]'}>
                  {wsConnected ? `Connected (${wsRttMs ?? '—'} ms)` : 'Disconnected'}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-black/40 border border-slate-800">
                <div className="text-slate-500">WebRTC P2P</div>
                <div className={webrtcConnected ? 'text-[#10B981]' : 'text-[#00F0FF]'}>
                  {webrtcConnected ? 'Peer Connected' : typeof RTCPeerConnection !== 'undefined' ? 'Ready (STUN)' : 'Unsupported'}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-black/40 border border-slate-800">
                <div className="text-slate-500">Pairing Auth</div>
                <div className="text-[#10B981]">
                  {diagnostics?.requirePairingAuth === false ? 'Optional' : 'Required (Default)'}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-black/40 border border-slate-800">
                <div className="text-slate-500">CORS Policy</div>
                <div className="text-white">{diagnostics?.corsMode || 'same-origin'}</div>
              </div>
              <div className="p-2.5 rounded-lg bg-black/40 border border-slate-800">
                <div className="text-slate-500">Target Scope</div>
                <div className="text-white">{isLanTarget ? 'Private LAN IP' : 'Non-LAN Host'}</div>
              </div>
            </div>

            {diagnostics && (
              <div className="space-y-2">
                {diagnostics.modes.map((m) => (
                  <div
                    key={m.id}
                    className="p-3 rounded-xl bg-[#05080F] border border-slate-800 flex items-start justify-between gap-3 text-xs"
                  >
                    <div>
                      <div className="font-display font-bold text-white">{m.label}</div>
                      <p className="text-slate-400 mt-0.5">{m.detail}</p>
                    </div>
                    <span
                      className={`font-mono whitespace-nowrap ${
                        m.available ? 'text-[#10B981]' : 'text-[#F5A524]'
                      }`}
                    >
                      {m.statusText}
                    </span>
                  </div>
                ))}
                <div className="text-[11px] font-mono text-slate-500 px-1">
                  ICE mode: {diagnostics.iceMode} · TURN TTL: {diagnostics.turnTtlSeconds}s ·
                  LAN Bridge: {diagnostics.lanBridgeEnabled ? 'enabled' : 'disabled'} · Uptime:{' '}
                  {diagnostics.uptimeSeconds}s
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: WINDOWS COMPANION & ANDROID PACKAGING */}
        {activeTab === 'install' && (
          <div className="space-y-3">
            <div className="p-3.5 rounded-xl bg-black/35 border border-slate-800 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="text-sm font-display font-bold text-white">
                  Windows Companion Setup (Real Desktop Control)
                </div>
                <button
                  type="button"
                  onClick={() => handleCopy('win', WIN_INSTALL_CMD)}
                  className="px-2.5 py-1 rounded-lg bg-[#05080F] border border-slate-700 text-xs font-mono text-[#00F0FF] flex items-center gap-1 cursor-pointer"
                >
                  {copiedKey === 'win' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedKey === 'win' ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <pre className="p-2.5 rounded-lg bg-[#05080F] border border-slate-800 text-[11px] font-mono text-[#00F0FF] overflow-x-auto">
                {WIN_INSTALL_CMD}
              </pre>
              <p className="text-xs text-slate-400">
                Creates <code className="text-slate-200">.venv-companion</code>, installs dependencies,
                adds Private-only Windows Firewall rules (TCP 1978/1979, UDP 1980/2008), enables token
                auth across TCP/UDP/HTTP, and writes{' '}
                <code className="text-slate-200">start_cyberlink_companion.bat</code>.
              </p>
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-slate-500">Manual cross-platform command:</span>
                <button
                  type="button"
                  onClick={() => handleCopy('manual', WIN_MANUAL_CMD)}
                  className="text-[11px] font-mono text-[#00F0FF] hover:underline cursor-pointer"
                >
                  {copiedKey === 'manual' ? 'Copied!' : 'Copy command'}
                </button>
              </div>
              <pre className="p-2 rounded-lg bg-[#05080F] border border-slate-800 text-[10px] font-mono text-slate-300 overflow-x-auto">
                {WIN_MANUAL_CMD}
              </pre>
            </div>

            <div className="p-3.5 rounded-xl bg-black/35 border border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="text-sm font-display font-bold text-white flex items-center gap-1.5">
                  <Smartphone className="w-4 h-4 text-[#10B981]" />
                  <span>Android PWA (Ready) & Capacitor APK Build</span>
                </div>
                {!isInstalled && (
                  <button
                    type="button"
                    onClick={handleInstallPwa}
                    className="px-3 py-1.5 rounded-lg bg-[#00F0FF] text-[#05080F] font-display font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{isInstallable ? 'Install App' : 'Install PWA'}</span>
                  </button>
                )}
              </div>
              <p className="text-xs text-slate-400">
                No prebuilt APK binary is shipped from the web container. Install the PWA immediately
                above, or build a native APK locally using{' '}
                <code className="text-[#00F0FF]">android/capacitor.config.json</code>:
              </p>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => handleCopy('android', ANDROID_CAP_CMD)}
                  className="text-[11px] font-mono text-[#00F0FF] hover:underline cursor-pointer"
                >
                  {copiedKey === 'android' ? 'Copied!' : 'Copy Capacitor build command'}
                </button>
              </div>
              <pre className="p-2 rounded-lg bg-[#05080F] border border-slate-800 text-[10px] font-mono text-slate-300 overflow-x-auto">
                {ANDROID_CAP_CMD}
              </pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
