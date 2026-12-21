import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  MousePointer,
  Keyboard,
  Monitor,
  Music,
  Gamepad2,
  Power,
  Wifi,
  Download,
  Cast,
  Columns,
  AlertCircle,
  Radio,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  DesktopAppId,
  KeyModifiers,
  processTerminalKeyInput,
  processEditorKeyInput,
  resolveDesktopHitTarget,
  parseWifiAddress,
} from './utils/mouseEngine';
import {
  encodeDiscoveryBroadcast,
  encodePointerDelta,
  encodeMouseClick,
  encodeMouseWheel,
  encodeDragAction,
  encodeKeyEvent,
  encodeUtf8Text,
  encodeMediaCommand,
  encodeBrowserCommand,
  encodeSystemPowerCommand,
  ProtocolPacket,
} from './utils/wifiMouseProtocol';
import {
  CustomMacroButton,
  isPrivateLanAddress,
  PairedDevice,
  parsePairingHash,
  selectAdaptiveProfile,
  selectBestTransport,
  StreamQualityProfile,
  VisualMode,
} from './utils/astraEngine';
import { CyberLinkWebRtcClient, WebRtcLiveStats } from './utils/webrtcClient';
import { cyberAudio } from './utils/cyberAudio';
import {
  HostWorkstationViewport,
  WorkstationDesktopState,
} from './components/HostWorkstationViewport';
import { MouseModeView } from './components/MouseModeView';
import { CyberKeyboard } from './components/CyberKeyboard';
import { RemoteModeView } from './components/RemoteModeView';
import { MediaDeckView } from './components/MediaDeckView';
import { GamepadModeView } from './components/GamepadModeView';
import { SystemPowerScannerView } from './components/SystemPowerScannerView';
import {
  CommandDeckTransferView,
  ReceivedFileItem,
} from './components/CommandDeckTransferView';
import { PairDeviceModal } from './components/PairDeviceModal';
import { Layers, ShieldCheck } from 'lucide-react';

export type CyberDeckMode =
  | 'touch'
  | 'keys'
  | 'rdp'
  | 'media'
  | 'gamepad'
  | 'deck'
  | 'system';

export default function App() {
  const params = new URLSearchParams(window.location.search);
  let savedAddress = '';
  try {
    savedAddress = localStorage.getItem('cyberdeck_last_ip') || '';
  } catch {
    savedAddress = '';
  }
  const savedParsed = savedAddress ? parseWifiAddress(savedAddress, 1978) : null;
  const initialIp =
    params.get('ip') || (savedParsed?.valid ? savedParsed.ip : '192.168.0.2');
  const initialPort =
    Number(params.get('port')) || (savedParsed?.valid ? savedParsed.port : 1978);

  const [wifiIpInput, setWifiIpInput] = useState<string>(`${initialIp}:${initialPort}`);
  const [connectedIp, setConnectedIp] = useState<string>(initialIp);
  const [connectedPort, setConnectedPort] = useState<number>(initialPort);
  const [discoveredServers, setDiscoveredServers] = useState<
    Array<{ ip: string; hostname: string; rawBanner: string }>
  >([{ ip: '192.168.0.2', hostname: 'DESKTOP-MK', rawBanner: 'BC  2DESKTOP-MK' }]);
  const [ipError, setIpError] = useState<string | null>(null);
  const [roomId, setRoomId] = useState<string>(
    parseWifiAddress(`${initialIp}:${initialPort}`, 1978).roomKey
  );

  const [activeMode, setActiveMode] = useState<CyberDeckMode>('touch');
  const [showPcMonitor, setShowPcMonitor] = useState<boolean>(true);
  const [pairModalOpen, setPairModalOpen] = useState<boolean>(false);
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [wsRttMs, setWsRttMs] = useState<number | null>(null);
  const [lanBridgeEnabled, setLanBridgeEnabled] = useState<boolean>(true);
  const [connectedClients, setConnectedClients] = useState<number>(1);
  const [visualMode, setVisualMode] = useState<VisualMode>(() => {
    try {
      const saved = localStorage.getItem('cyberlink_visual_mode') as VisualMode | null;
      if (saved === 'stealth' || saved === 'overdrive' || saved === 'ghost') return saved;
    } catch {
      // Fallback
    }
    return 'overdrive';
  });
  const [qualityProfile, setQualityProfile] =
    useState<StreamQualityProfile['id']>('auto');
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const sessionTokenRef = useRef<string | null>(null);
  const [initialPairCode, setInitialPairCode] = useState<string>('');
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [activeDeviceName, setActiveDeviceName] = useState<string | null>(null);
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null);
  const activeDeviceIdRef = useRef<string | null>(null);
  const [pairedDevices, setPairedDevices] = useState<PairedDevice[]>([]);

  useEffect(() => {
    sessionTokenRef.current = sessionToken;
    if (sessionToken) setAuthNotice(null);
  }, [sessionToken]);

  useEffect(() => {
    activeDeviceIdRef.current = activeDeviceId;
  }, [activeDeviceId]);

  useEffect(() => {
    const parsed = parsePairingHash(window.location.hash);
    if (parsed) {
      setInitialPairCode(parsed.code);
      setPairModalOpen(true);
      try {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      } catch {
        // Ignore history restrictions in sandboxed iframes
      }
    }
  }, []);
  const [syncedClipboard, setSyncedClipboard] = useState<string>('');
  const [receivedFiles, setReceivedFiles] = useState<ReceivedFileItem[]>([]);
  const [webrtcStats, setWebrtcStats] = useState<WebRtcLiveStats | null>(null);
  const [webrtcConnected, setWebrtcConnected] = useState<boolean>(false);
  const webrtcRef = useRef<CyberLinkWebRtcClient | null>(null);
  const [synthSoundEnabled, setSynthSoundEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('cyberdeck_sfx');
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });

  // Protocol Packet Log (last 6 raw Necta classes4.dex frames)
  const [packetLog, setPacketLog] = useState<ProtocolPacket[]>([
    {
      id: 'init-1',
      timestamp: Date.now(),
      port: 2008,
      transport: 'UDP',
      rawPayload: 'BC  2DESKTOP-MK',
      description: 'Discovery Handshake (192.168.0.2)',
    },
    {
      id: 'init-2',
      timestamp: Date.now(),
      port: 1978,
      transport: 'TCP',
      rawPayload: 'system windows 10.0',
      description: 'Server OS Banner Verified',
    },
  ]);

  const [sensitivity, setSensitivity] = useState<number>(1.6);
  const [acceleration, setAcceleration] = useState<boolean>(true);

  const [cursor, setCursor] = useState<{
    x: number;
    y: number;
    buttonState: 'none' | 'left' | 'right' | 'middle' | 'drag';
    lastClickType: string | null;
    lastClickAt: number;
  }>({
    x: 960,
    y: 540,
    buttonState: 'none',
    lastClickType: null,
    lastClickAt: Date.now(),
  });

  const [modifiers, setModifiers] = useState<KeyModifiers>({
    ctrl: false,
    alt: false,
    shift: false,
    meta: false,
  });
  const [lastKey, setLastKey] = useState<string>('READY');
  const [terminalLines, setTerminalLines] = useState<string[]>([
    'NIGHTCITY OS v9.4.2 [WIFI MOUSE SERVER v6.0.8]',
    'UDP:2008 (BC  2DESKTOP-MK) | UDP:1980 (PTR) | TCP:1978 (CMD) | HTTP:1979 (RDP)',
    'root@nightcity-deck:~# ',
  ]);
  const [editorContent, setEditorContent] = useState<string>(
    'CYBER-REMOTE // CYBERDECK 2077\n==============================\n1. Target Rig: 192.168.0.2 (TCP 1978 / UDP 1980)\n2. 6 Active Cyberdeck Modes: Touch, Keys, Live RDP, Media, Gamepad, System.\n'
  );

  const [desktop, setDesktop] = useState<WorkstationDesktopState>({
    activeApp: 'terminal',
    volume: 78,
    muted: false,
    isPlayingAudio: true,
    activeTrackIndex: 0,
    scrollOffset: 0,
    contextMenu: { open: false, x: 0, y: 0 },
    screenFrameDataUrl: null,
    isScreenSharing: false,
    wallpaperMode: 'grid',
  });

  const wsRef = useRef<WebSocket | null>(null);
  const senderIdRef = useRef<string>(
    `deck-${Math.random().toString(36).slice(2, 8)}`
  );
  const screenStreamRef = useRef<MediaStream | null>(null);
  const screenIntervalRef = useRef<number | null>(null);

  const sendWsPacket = useCallback((payload: Record<string, unknown>) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          ...payload,
          senderId: senderIdRef.current,
        })
      );
    }
  }, []);

  const recordProtocolFrame = useCallback(
    (
      port: 2008 | 1980 | 1978 | 1979,
      transport: 'UDP' | 'TCP' | 'HTTP',
      rawPayload: string,
      description: string
    ) => {
      const cleanRaw = rawPayload.replace(/\n/g, '\\n');
      setPacketLog((prev) => [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: Date.now(),
          port,
          transport,
          rawPayload: cleanRaw,
          description,
        },
        ...prev.slice(0, 5),
      ]);

      sendWsPacket({
        type: 'protocol:dispatch',
        targetIp: connectedIp,
        port,
        transport,
        rawPayload,
        sessionToken: sessionTokenRef.current,
      });
    },
    [connectedIp, sendWsPacket]
  );

  // Trigger UDP 2008 Discovery Search
  const handleRunDiscoverySearch = useCallback(async () => {
    cyberAudio.playModeSwitchSweep();
    recordProtocolFrame(
      2008,
      'UDP',
      encodeDiscoveryBroadcast(),
      'Broadcast to 255.255.255.255 & 224.3.2.1'
    );
    try {
      const res = await fetch('/api/discovery/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ broadcastIp: '255.255.255.255' }),
      });
      const data = await res.json();
      if (Array.isArray(data.discoveredServers) && data.discoveredServers.length > 0) {
        setDiscoveredServers(data.discoveredServers);
      }
    } catch {
      // Fallback
    }
  }, [recordProtocolFrame]);

  // Sync visual mode to <html> attribute and localStorage
  useEffect(() => {
    document.documentElement.dataset.visualMode = visualMode;
    try {
      localStorage.setItem('cyberlink_visual_mode', visualMode);
    } catch {
      // Ignore storage errors
    }
  }, [visualMode]);

  // Fetch backend health / LAN bridge status & ICE config once
  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((d) => {
        if (typeof d.lanBridgeEnabled === 'boolean') {
          setLanBridgeEnabled(d.lanBridgeEnabled);
        }
      })
      .catch(() => {
        // Ignore offline check
      });
  }, []);

  const refreshPairedDevices = useCallback(async () => {
    try {
      const res = await fetch(`/api/pairing/devices?roomId=${encodeURIComponent(roomId)}`);
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.devices)) setPairedDevices(data.devices);
    } catch {
      // Ignore transient failure
    }
  }, [roomId]);

  const handleRevokeAllSessions = useCallback(async () => {
    try {
      const res = await fetch('/api/pairing/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId, revokeAll: true }),
      });
      const data = await res.json();
      if (Array.isArray(data.devices)) setPairedDevices(data.devices);
      setSessionToken(null);
      setActiveDeviceName(null);
      setActiveDeviceId(null);
    } catch {
      // Ignore
    }
  }, [roomId]);

  const handleRevokeDevice = useCallback(
    async (deviceId: string) => {
      try {
        const res = await fetch('/api/pairing/revoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roomId, deviceId }),
        });
        const data = await res.json();
        if (Array.isArray(data.devices)) setPairedDevices(data.devices);
        if (activeDeviceIdRef.current === deviceId) {
          setSessionToken(null);
          setActiveDeviceName(null);
          setActiveDeviceId(null);
        }
      } catch {
        // Ignore
      }
    },
    [roomId]
  );

  // Connect to Real-Time WebSocket Server + WebRTC signaling + RTT ping/pong
  useEffect(() => {
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let reconnectAttempt = 0;
    let isUnmounted = false;

    const rtcClient = new CyberLinkWebRtcClient({
      onSignal: (signal) => {
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({ ...signal, senderId: senderIdRef.current })
          );
        }
      },
      onStateChange: (state) => {
        setWebrtcConnected(state === 'connected');
      },
      onStats: (stats) => {
        setWebrtcStats(stats);
      },
    });
    webrtcRef.current = rtcClient;

    fetch('/api/ice-servers')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!isUnmounted && Array.isArray(data?.iceServers)) {
          rtcClient.updateIceServers(data.iceServers);
        }
      })
      .catch(() => {
        // Falls back cleanly to built-in Google STUN defaults
      });

    const connect = () => {
      if (isUnmounted) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(`${protocol}//${window.location.host}/ws`);
      wsRef.current = socket;

      socket.onopen = () => {
        if (isUnmounted) return;
        reconnectAttempt = 0;
        setWsConnected(true);
        socket.send(
          JSON.stringify({
            type: 'room:join',
            roomId,
            senderId: senderIdRef.current,
          })
        );
        socket.send(JSON.stringify({ type: 'ping', clientTs: Date.now() }));
        if (pingTimer) window.clearInterval(pingTimer);
        pingTimer = window.setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'ping', clientTs: Date.now() }));
          }
        }, 5000);
      };

      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.senderId && msg.senderId === senderIdRef.current) return;

          if (msg.type === 'pong' && typeof msg.clientTs === 'number') {
            setWsRttMs(Math.max(0, Date.now() - msg.clientTs));
          } else if (
            msg.type === 'rtc:offer' ||
            msg.type === 'rtc:answer' ||
            msg.type === 'rtc:ice-candidate'
          ) {
            rtcClient.handleSignal(msg).catch(() => {});
          } else if (msg.type === 'clipboard:updated' && typeof msg.text === 'string') {
            setSyncedClipboard(msg.text);
          } else if (msg.type === 'file:received' && msg.file) {
            setReceivedFiles((prev) => [msg.file, ...prev.slice(0, 9)]);
          } else if (msg.type === 'pairing:updated' && Array.isArray(msg.devices)) {
            setPairedDevices(msg.devices);
          } else if (
            msg.type === 'session:revoked' &&
            (msg.scope === 'all' || (msg.deviceId && msg.deviceId === activeDeviceIdRef.current))
          ) {
            setSessionToken(null);
            setActiveDeviceName(null);
            setActiveDeviceId(null);
          } else if (msg.type === 'auth:denied') {
            setAuthNotice(`Pairing required for ${String(msg.requiredScope || msg.action || 'control')}. Open Pair & Install.`);
          } else if (msg.type === 'room:init' && msg.state) {
            setCursor(msg.state.cursor);
            if (msg.state.keyboard) {
              setTerminalLines(msg.state.keyboard.terminalLines || []);
              setEditorContent(msg.state.keyboard.editorContent || '');
              setLastKey(msg.state.keyboard.lastKey || 'READY');
            }
            if (msg.state.desktop) {
              setDesktop(msg.state.desktop);
            }
            setConnectedClients(msg.state.connectedClients || 1);
          } else if (msg.type === 'room:presence') {
            setConnectedClients(msg.connectedClients || 1);
          } else if (msg.type === 'cursor:moved' && msg.cursor) {
            setCursor(msg.cursor);
          } else if (msg.type === 'cursor:clicked' && msg.cursor) {
            setCursor(msg.cursor);
          } else if (msg.type === 'desktop:scrolled') {
            setDesktop((prev) => ({
              ...prev,
              scrollOffset: msg.scrollOffset ?? prev.scrollOffset,
            }));
          } else if (msg.type === 'keyboard:updated' && msg.keyboard) {
            setTerminalLines(msg.keyboard.terminalLines || []);
            setEditorContent(msg.keyboard.editorContent || '');
            setLastKey(msg.key || msg.keyboard.lastKey || '');
          } else if (msg.type === 'desktop:updated' && msg.desktop) {
            setDesktop(msg.desktop);
          } else if (msg.type === 'screen:frame') {
            setDesktop((prev) => ({
              ...prev,
              screenFrameDataUrl: msg.frameDataUrl || null,
              isScreenSharing: Boolean(msg.isScreenSharing),
            }));
          }
        } catch {
          // Ignore malformed packet
        }
      };

      socket.onclose = () => {
        if (isUnmounted) return;
        setWsConnected(false);
        setWsRttMs(null);
        if (pingTimer) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        const delayMs = Math.min(15000, 1000 * Math.pow(2, reconnectAttempt));
        reconnectAttempt = Math.min(reconnectAttempt + 1, 5);
        reconnectTimer = window.setTimeout(connect, delayMs);
      };
    };

    const handleOnline = () => {
      if (isUnmounted) return;
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) return;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      reconnectAttempt = 0;
      connect();
    };
    window.addEventListener('online', handleOnline);

    connect();

    return () => {
      isUnmounted = true;
      window.removeEventListener('online', handleOnline);
      if (pingTimer) window.clearInterval(pingTimer);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      rtcClient.close();
      webrtcRef.current = null;
      if (wsRef.current) wsRef.current.close();
    };
  }, [roomId]);

  const handleConnectWifiIp = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseWifiAddress(wifiIpInput, 1978);
    if (!parsed.valid) {
      setIpError(
        'Enter a valid Wi-Fi IPv4 address (e.g. 192.168.0.2 or 192.168.0.2:1978)'
      );
      return;
    }
    cyberAudio.playModeSwitchSweep();
    setIpError(null);
    setConnectedIp(parsed.ip);
    setConnectedPort(parsed.port);
    setWifiIpInput(parsed.displayAddress);
    setRoomId(parsed.roomKey);
    try {
      localStorage.setItem('cyberdeck_last_ip', parsed.displayAddress);
    } catch {
      // Ignore storage quota errors
    }
    recordProtocolFrame(
      1978,
      'TCP',
      'system windows 10.0\n',
      `Linked to ${parsed.displayAddress}`
    );
  };

  useEffect(() => {
    cyberAudio.enabled = synthSoundEnabled;
    try {
      localStorage.setItem('cyberdeck_sfx', synthSoundEnabled ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
  }, [synthSoundEnabled]);

  useEffect(() => {
    return () => {
      if (screenIntervalRef.current) {
        window.clearInterval(screenIntervalRef.current);
      }
      if (screenStreamRef.current) {
        screenStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const handleUpdateDesktop = useCallback(
    (partial: Partial<WorkstationDesktopState>) => {
      setDesktop((prev) => {
        const updated = { ...prev, ...partial };
        sendWsPacket({ type: 'desktop:update', desktop: updated });
        return updated;
      });
    },
    [sendWsPacket]
  );

  const handleCursorMove = useCallback(
    (
      x: number,
      y: number,
      buttonState: 'none' | 'left' | 'right' | 'middle' | 'drag' = 'none',
      rawDelta?: { dx: number; dy: number }
    ) => {
      const clampedX = Math.round(Math.max(0, Math.min(1920, x)));
      const clampedY = Math.round(Math.max(0, Math.min(1080, y)));
      setCursor((prev) => ({
        ...prev,
        x: clampedX,
        y: clampedY,
        buttonState,
      }));
      sendWsPacket({
        type: 'cursor:move',
        x: clampedX,
        y: clampedY,
        buttonState,
        targetIp: connectedIp,
        dx: rawDelta?.dx ?? 0,
        dy: rawDelta?.dy ?? 0,
        sessionToken: sessionTokenRef.current,
      });
    },
    [connectedIp, sendWsPacket]
  );

  const executeHitAt = useCallback(
    (
      x: number,
      y: number,
      clickType: 'left' | 'right' | 'middle' | 'double'
    ) => {
      if (clickType === 'right') {
        handleUpdateDesktop({
          contextMenu: { open: true, x, y },
        });
        return;
      }

      if (desktop.contextMenu.open) {
        handleUpdateDesktop({
          contextMenu: { open: false, x: 0, y: 0 },
        });
      }

      const hit = resolveDesktopHitTarget(x, y, desktop.activeApp);
      if (hit.action === 'switch-app' && hit.targetApp) {
        handleUpdateDesktop({ activeApp: hit.targetApp });
      } else if (hit.action === 'toggle-audio') {
        handleUpdateDesktop({ isPlayingAudio: !desktop.isPlayingAudio });
      } else if (hit.action === 'next-track') {
        handleUpdateDesktop({
          activeTrackIndex: (desktop.activeTrackIndex + 1) % 4,
        });
      } else if (hit.action === 'toggle-mute') {
        handleUpdateDesktop({ muted: !desktop.muted });
      } else if (hit.action === 'wallpaper-cycle') {
        const order: Array<'grid' | 'circuit' | 'obsidian'> = [
          'grid',
          'circuit',
          'obsidian',
        ];
        const nextMode =
          order[(order.indexOf(desktop.wallpaperMode) + 1) % order.length];
        handleUpdateDesktop({ wallpaperMode: nextMode });
      } else if (hit.action === 'clear-terminal') {
        const cleared = ['root@nightcity-deck:~# '];
        setTerminalLines(cleared);
        sendWsPacket({
          type: 'keyboard:input',
          key: 'CLEAR',
          terminalLines: cleared,
          editorContent,
        });
      } else if (hit.action === 'run-quick-cmd' && hit.command) {
        let updated = [...terminalLines];
        updated = processTerminalKeyInput(updated, `TEXT:${hit.command}`);
        updated = processTerminalKeyInput(updated, 'Enter');
        setTerminalLines(updated);
        sendWsPacket({
          type: 'keyboard:input',
          key: hit.command,
          terminalLines: updated,
          editorContent,
        });
      }
    },
    [desktop, editorContent, handleUpdateDesktop, sendWsPacket, terminalLines]
  );

  const handleCursorClick = useCallback(
    (clickType: 'left' | 'right' | 'middle' | 'double') => {
      const frames = encodeMouseClick(clickType, 'click');
      for (const frame of frames) {
        recordProtocolFrame(1978, 'TCP', frame, `Mouse ${clickType.toUpperCase()}`);
      }
      setCursor((prev) => {
        const updated = {
          ...prev,
          lastClickType: clickType,
          lastClickAt: Date.now(),
        };
        executeHitAt(updated.x, updated.y, clickType);
        sendWsPacket({
          type: 'cursor:click',
          x: updated.x,
          y: updated.y,
          clickType,
        });
        return updated;
      });
    },
    [executeHitAt, recordProtocolFrame, sendWsPacket]
  );

  const handleCursorClickAt = useCallback(
    (x: number, y: number, clickType: 'left' | 'right' | 'double') => {
      const clampedX = Math.round(Math.max(0, Math.min(1920, x)));
      const clampedY = Math.round(Math.max(0, Math.min(1080, y)));
      const frames = encodeMouseClick(clickType, 'click');
      for (const frame of frames) {
        recordProtocolFrame(
          1979,
          'HTTP',
          `POST /api/touch/action (${clampedX},${clampedY}) -> ${frame}`,
          'Direct RDP Touch'
        );
      }
      setCursor({
        x: clampedX,
        y: clampedY,
        buttonState: 'none',
        lastClickType: clickType,
        lastClickAt: Date.now(),
      });
      executeHitAt(clampedX, clampedY, clickType);
      sendWsPacket({
        type: 'cursor:click',
        x: clampedX,
        y: clampedY,
        clickType,
      });
    },
    [executeHitAt, recordProtocolFrame, sendWsPacket]
  );

  const handleScroll = useCallback(
    (deltaY: number, direction: 'up' | 'down' = 'down') => {
      const pkt = encodeMouseWheel(direction);
      recordProtocolFrame(1978, 'TCP', pkt, `Wheel Scroll ${direction.toUpperCase()}`);
      setDesktop((prev) => {
        const nextOffset = Math.max(0, Math.min(600, prev.scrollOffset + deltaY));
        return { ...prev, scrollOffset: nextOffset };
      });
      sendWsPacket({ type: 'cursor:scroll', deltaY });
    },
    [recordProtocolFrame, sendWsPacket]
  );

  const handleDragStage = useCallback(
    (stage: 'start' | 'move' | 'end', dx: number = 0, dy: number = 0) => {
      const pkt = encodeDragAction(stage, dx, dy);
      if (stage !== 'move') {
        recordProtocolFrame(1978, 'TCP', pkt, `Drag ${stage.toUpperCase()}`);
      }
    },
    [recordProtocolFrame]
  );

  const handleKeyPress = useCallback(
    (key: string) => {
      setLastKey(key.toUpperCase());
      const keyFrames = encodeKeyEvent(key, 'tap');
      recordProtocolFrame(1978, 'TCP', keyFrames[0], `Key Tap (${key})`);

      if (desktop.activeApp === 'editor') {
        const nextEditor = processEditorKeyInput(editorContent, key, modifiers);
        setEditorContent(nextEditor);
        sendWsPacket({
          type: 'keyboard:input',
          key,
          modifiers,
          terminalLines,
          editorContent: nextEditor,
        });
      } else {
        const nextLines = processTerminalKeyInput(terminalLines, key, modifiers);
        setTerminalLines(nextLines);
        sendWsPacket({
          type: 'keyboard:input',
          key,
          modifiers,
          terminalLines: nextLines,
          editorContent,
        });
      }

      if (modifiers.shift || modifiers.ctrl || modifiers.alt) {
        setModifiers({ ctrl: false, alt: false, shift: false, meta: false });
      }
    },
    [
      desktop.activeApp,
      editorContent,
      modifiers,
      recordProtocolFrame,
      sendWsPacket,
      terminalLines,
    ]
  );

  const handleSendTextStream = useCallback(
    (text: string) => {
      setLastKey(`UTF8(${text.length})`);
      const utf8Pkt = encodeUtf8Text(text);
      recordProtocolFrame(1978, 'TCP', utf8Pkt, 'Unicode Text Stream');

      if (desktop.activeApp === 'editor') {
        const nextEditor = processEditorKeyInput(editorContent, `TEXT:${text}`);
        setEditorContent(nextEditor);
        sendWsPacket({
          type: 'keyboard:input',
          key: text,
          terminalLines,
          editorContent: nextEditor,
        });
      } else {
        let nextLines = processTerminalKeyInput(terminalLines, `TEXT:${text}`);
        nextLines = processTerminalKeyInput(nextLines, 'Enter');
        setTerminalLines(nextLines);
        sendWsPacket({
          type: 'keyboard:input',
          key: text,
          terminalLines: nextLines,
          editorContent,
        });
      }
    },
    [desktop.activeApp, editorContent, recordProtocolFrame, sendWsPacket, terminalLines]
  );

  const handleExecuteShortcut = useCallback(
    (combo: string) => {
      setLastKey(combo);
      recordProtocolFrame(1978, 'TCP', `key [R] ${combo} d\n`, `Macro ${combo}`);

      if (combo === 'ALT+TAB' || combo === 'WIN+D') {
        const order: DesktopAppId[] = [
          'terminal',
          'editor',
          'files',
          'synth',
          'monitor',
        ];
        const nextApp =
          order[(order.indexOf(desktop.activeApp) + 1) % order.length];
        handleUpdateDesktop({ activeApp: nextApp });
      } else if (combo === 'TASK_MGR') {
        handleUpdateDesktop({ activeApp: 'monitor' });
      } else if (combo === 'CTRL+C') {
        const nextLines = processTerminalKeyInput(terminalLines, 'c', {
          ctrl: true,
          alt: false,
          shift: false,
          meta: false,
        });
        setTerminalLines(nextLines);
      } else if (combo === 'CTRL+V') {
        handleSendTextStream('status');
      }
    },
    [
      desktop.activeApp,
      handleSendTextStream,
      handleUpdateDesktop,
      recordProtocolFrame,
      terminalLines,
    ]
  );

  const handleMediaCommand = useCallback(
    (cmd: 'play' | 'next' | 'prev' | 'mute' | 'stop' | 'volup' | 'voldown') => {
      const pkt = encodeMediaCommand(cmd);
      recordProtocolFrame(1978, 'TCP', pkt, `Media ${cmd.toUpperCase()}`);

      if (cmd === 'play') {
        handleUpdateDesktop({ isPlayingAudio: !desktop.isPlayingAudio });
      } else if (cmd === 'stop') {
        handleUpdateDesktop({ isPlayingAudio: false });
      } else if (cmd === 'next') {
        handleUpdateDesktop({
          activeTrackIndex: (desktop.activeTrackIndex + 1) % 4,
          isPlayingAudio: true,
        });
      } else if (cmd === 'prev') {
        handleUpdateDesktop({
          activeTrackIndex: (desktop.activeTrackIndex + 3) % 4,
          isPlayingAudio: true,
        });
      } else if (cmd === 'mute') {
        handleUpdateDesktop({ muted: !desktop.muted });
      } else if (cmd === 'volup') {
        handleUpdateDesktop({
          volume: Math.min(100, desktop.volume + 8),
          muted: false,
        });
      } else if (cmd === 'voldown') {
        handleUpdateDesktop({
          volume: Math.max(0, desktop.volume - 8),
          muted: false,
        });
      }
    },
    [desktop, handleUpdateDesktop, recordProtocolFrame]
  );

  const handleBrowserCommand = useCallback(
    (cmd: 'back' | 'forward' | 'refresh' | 'home' | 'newtab' | 'closetab') => {
      const pkt = encodeBrowserCommand(cmd);
      recordProtocolFrame(1978, 'TCP', pkt, `Browser ${cmd.toUpperCase()}`);
    },
    [recordProtocolFrame]
  );

  const handlePowerCommand = useCallback(
    (
      cmd:
        | 'sleep'
        | 'reboot'
        | 'shutdown'
        | 'logoff'
        | 'hibernate'
        | 'lock'
        | 'altf4'
    ) => {
      if (cmd === 'altf4') {
        recordProtocolFrame(
          1978,
          'TCP',
          'key [R] ALT d\\nkey [R] F4 d\\n',
          'Kill Active Window (Alt+F4)'
        );
        return;
      }
      const pkt = encodeSystemPowerCommand(cmd);
      recordProtocolFrame(1978, 'TCP', pkt, `Power Matrix: ${cmd.toUpperCase()}`);
      handleSendTextStream(`system ${cmd}`);
    },
    [handleSendTextStream, recordProtocolFrame]
  );

  const handleStartScreenShare = async (
    targetFrameRate: number = 15
  ): Promise<MediaStream | null> => {
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) return null;
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: Math.max(15, Math.min(60, targetFrameRate)) },
        audio: false,
      });
      screenStreamRef.current = stream;

      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      await video.play();

      const canvas = document.createElement('canvas');
      canvas.width = 960;
      canvas.height = 540;
      const ctx = canvas.getContext('2d');

      handleUpdateDesktop({ isScreenSharing: true });

      if (screenIntervalRef.current) {
        window.clearInterval(screenIntervalRef.current);
      }
      screenIntervalRef.current = window.setInterval(() => {
        if (!ctx || video.readyState < 2) return;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const frameDataUrl = canvas.toDataURL('image/jpeg', 0.65);
        setDesktop((prev) => ({
          ...prev,
          isScreenSharing: true,
          screenFrameDataUrl: frameDataUrl,
        }));
        sendWsPacket({
          type: 'screen:frame',
          isScreenSharing: true,
          frameDataUrl,
          sessionToken: sessionTokenRef.current,
        });
      }, 150);

      stream.getVideoTracks()[0].onended = () => {
        handleStopScreenShare();
      };
      return stream;
    } catch {
      return null;
    }
  };

  const handleStopScreenShare = () => {
    if (screenIntervalRef.current) {
      window.clearInterval(screenIntervalRef.current);
      screenIntervalRef.current = null;
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    setDesktop((prev) => ({
      ...prev,
      isScreenSharing: false,
      screenFrameDataUrl: null,
    }));
    sendWsPacket({
      type: 'screen:frame',
      isScreenSharing: false,
      frameDataUrl: null,
      sessionToken: sessionTokenRef.current,
    });
  };

  const handleExecuteMacro = (macro: CustomMacroButton) => {
    if (macro.commandType === 'shortcut') handleExecuteShortcut(macro.payload);
    else if (macro.commandType === 'text') handleSendTextStream(macro.payload);
    else if (macro.commandType === 'media') {
      handleMediaCommand(
        macro.payload as 'play' | 'next' | 'prev' | 'mute' | 'stop' | 'volup' | 'voldown'
      );
    } else if (macro.commandType === 'browser') {
      handleBrowserCommand(
        macro.payload as 'back' | 'forward' | 'refresh' | 'home' | 'newtab' | 'closetab'
      );
    } else if (macro.commandType === 'power') {
      handlePowerCommand(
        macro.payload as 'sleep' | 'reboot' | 'shutdown' | 'hibernate' | 'logoff' | 'altf4'
      );
    }
  };

  const handleStartWebRtcWithStream = async () => {
    const profile = selectAdaptiveProfile(
      qualityProfile,
      wsRttMs,
      webrtcStats?.packetLossPct || 0
    );
    const stream = await handleStartScreenShare(profile.frameRate);
    if (stream && webrtcRef.current) {
      webrtcRef.current
        .startHostBroadcast(stream, profile.maxBitrateKbps)
        .catch(() => {});
    }
  };

  const transportInfo = selectBestTransport({
    webrtcConnected,
    lanBridgeEnabled,
    wsConnected,
    isPrivateLanIp: isPrivateLanAddress(connectedIp),
  });

  const MODES: Array<{
    id: CyberDeckMode;
    label: string;
    shortLabel: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    { id: 'touch', label: 'Trackpad', shortLabel: 'Touch', icon: MousePointer },
    { id: 'keys', label: 'Keyboard', shortLabel: 'Keys', icon: Keyboard },
    { id: 'rdp', label: 'Live RDP', shortLabel: 'RDP', icon: Monitor },
    { id: 'media', label: 'Media', shortLabel: 'Media', icon: Music },
    { id: 'gamepad', label: 'Gamepad', shortLabel: 'Pad', icon: Gamepad2 },
    { id: 'deck', label: 'Deck', shortLabel: 'Deck', icon: Layers },
    { id: 'system', label: 'Power & QR', shortLabel: 'System', icon: Power },
  ];

  return (
    <div className="min-h-screen obsidian-shell obsidian-atmosphere flex flex-col justify-between pb-16 lg:pb-0">
      {/* Strict 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 h-14 px-4 sm:px-6 bg-[#05080F]/92 backdrop-blur-md border-b border-slate-800/80 flex items-center justify-between gap-8">
        {/* Zone 1: Single text element wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setActiveMode('touch');
          }}
          className="text-lg sm:text-xl font-display font-bold tracking-wider text-[#00F0FF] whitespace-nowrap shrink-0"
        >
          CYBERLINK
        </a>

        {/* Zone 2: 4 concise single-line navigation links */}
        <nav
          aria-label="Primary Deck Navigation"
          className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-300"
        >
          <button
            type="button"
            onClick={() => setActiveMode('touch')}
            className={`hover:text-[#00F0FF] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeMode === 'touch'
                ? 'text-[#00F0FF] underline underline-offset-8 decoration-[#00F0FF]'
                : ''
            }`}
          >
            Trackpad
          </button>
          <button
            type="button"
            onClick={() => setActiveMode('rdp')}
            className={`hover:text-[#00F0FF] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeMode === 'rdp'
                ? 'text-[#00F0FF] underline underline-offset-8 decoration-[#00F0FF]'
                : ''
            }`}
          >
            Live RDP
          </button>
          <button
            type="button"
            onClick={() => setActiveMode('deck')}
            className={`hover:text-[#00F0FF] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeMode === 'deck'
                ? 'text-[#00F0FF] underline underline-offset-8 decoration-[#00F0FF]'
                : ''
            }`}
          >
            Deck & Sync
          </button>
          <button
            type="button"
            onClick={() => setActiveMode('system')}
            className={`hover:text-[#00F0FF] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeMode === 'system'
                ? 'text-[#FF3366] underline underline-offset-8 decoration-[#FF3366]'
                : ''
            }`}
          >
            Power & QR
          </button>
        </nav>

        {/* Zone 3: 1 primary action button */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setPairModalOpen(true)}
            className="px-4 py-2 text-xs font-display font-bold text-[#05080F] bg-[#00F0FF] hover:bg-[#00F0FF]/90 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5"
          >
            {sessionToken ? (
              <ShieldCheck className="w-3.5 h-3.5" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>{sessionToken ? 'Paired' : 'Pair & Install'}</span>
          </button>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 w-full max-w-[1400px] mx-auto px-3 sm:px-6 py-3.5 flex flex-col gap-3.5 overflow-x-hidden">
        {/* Wi-Fi IP Address & UDP 2008 Auto-Discovery Connection Bar */}
        <section
          aria-label="Wi-Fi IP Connection Bar"
          className="bg-[#0B1220] border border-[#00F0FF]/35 rounded-xl p-3 flex flex-col gap-2"
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <form
              onSubmit={handleConnectWifiIp}
              className="flex flex-wrap sm:flex-nowrap items-center gap-2 flex-1"
            >
              <label
                htmlFor="wifi-ip-input"
                className="text-xs font-mono text-[#00F0FF] flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <span
                  className="relative inline-flex items-center justify-center w-5 h-5"
                  aria-hidden="true"
                >
                  {(wsConnected || webrtcConnected) && (
                    <>
                      <span className="wifi-radar-ring" />
                      <span className="wifi-radar-ring wifi-radar-ring-delayed" />
                    </>
                  )}
                  <Wifi
                    className={`relative w-4 h-4 transition-colors ${
                      wsConnected || webrtcConnected ? 'text-[#10B981]' : 'text-[#00F0FF]'
                    }`}
                  />
                </span>
                <span>SERVER IP:</span>
              </label>

              <input
                id="wifi-ip-input"
                type="text"
                value={wifiIpInput}
                onChange={(e) => {
                  setWifiIpInput(e.target.value);
                  if (ipError) setIpError(null);
                }}
                placeholder="192.168.0.2:1978"
                aria-label="PC Wi-Fi IP Address"
                className="flex-1 min-w-[150px] h-9 px-3 bg-[#05080F] border border-slate-700 focus:border-[#00F0FF] rounded-lg font-mono text-xs sm:text-sm text-[#FCEE0A] font-bold focus:outline-none tabular-nums"
              />

              <button
                type="submit"
                className="h-9 px-3.5 bg-[#00F0FF] hover:bg-[#00F0FF]/90 text-[#05080F] font-display font-bold text-xs rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Connect IP
              </button>

              <button
                type="button"
                onClick={handleRunDiscoverySearch}
                className="h-9 px-3 bg-[#05080F] hover:bg-[#FCEE0A]/15 border border-[#FCEE0A]/50 text-[#FCEE0A] font-mono text-xs rounded-lg flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Radio className="w-3.5 h-3.5" />
                <span>UDP 2008 Scan</span>
              </button>
            </form>

            {/* Discovered Servers & Synth Audio Toggle */}
            <div className="flex items-center justify-between lg:justify-end gap-2 flex-wrap">
              <div className="flex flex-wrap items-center gap-1.5">
                {discoveredServers.slice(0, 2).map((srv) => {
                  const isCurrent = connectedIp === srv.ip;
                  return (
                    <button
                      key={srv.ip}
                      type="button"
                      onClick={() => {
                        setWifiIpInput(`${srv.ip}:1978`);
                        setConnectedIp(srv.ip);
                        setConnectedPort(1978);
                        setRoomId(parseWifiAddress(`${srv.ip}:1978`, 1978).roomKey);
                        recordProtocolFrame(
                          2008,
                          'UDP',
                          srv.rawBanner,
                          `Selected ${srv.hostname}`
                        );
                      }}
                      className={`h-8 px-2.5 rounded-lg font-mono text-xs flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                        isCurrent
                          ? 'bg-[#00FF66]/15 text-[#00FF66] border border-[#00FF66]/60 font-bold'
                          : 'bg-[#05080F] text-slate-300 hover:text-white border border-slate-800'
                      }`}
                    >
                      <span>{srv.hostname}</span>
                      <span className="text-slate-400">({srv.ip})</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => {
                  const next = !synthSoundEnabled;
                  setSynthSoundEnabled(next);
                  cyberAudio.enabled = next;
                }}
                aria-label="Toggle Cyberdeck Synth SFX"
                className="h-8 px-2.5 rounded-lg bg-[#05080F] border border-slate-800 text-xs font-mono text-[#00F0FF] flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                {synthSoundEnabled ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5 text-slate-500" />
                )}
                <span>SFX: {synthSoundEnabled ? 'ON' : 'OFF'}</span>
              </button>
            </div>
          </div>

          {ipError && (
            <div
              role="alert"
              className="text-xs font-mono text-[#FF0055] flex items-center gap-1.5"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{ipError}</span>
            </div>
          )}
        </section>

        {/* 7-Mode CyberLink Navigation Strip + Project Obsidian Visual Mode Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="CyberLink Operating Modes"
            className="w-full lg:w-auto grid grid-cols-4 sm:grid-cols-7 gap-1 obsidian-surface p-1 rounded-xl border"
          >
            {MODES.map((m) => {
              const Icon = m.icon;
              const active = activeMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    cyberAudio.playModeSwitchSweep();
                    setActiveMode(m.id);
                  }}
                  className={`min-h-[40px] px-2.5 py-1.5 rounded-lg font-display font-bold text-xs flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[#00F0FF] text-[#05080F]'
                      : 'text-slate-300 hover:text-white hover:bg-black/40'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 ml-auto">
            <div
              role="group"
              aria-label="Visual Mode"
              className="flex items-center obsidian-surface border rounded-xl p-1 gap-0.5 text-[11px] font-mono"
            >
              {(['stealth', 'overdrive', 'ghost'] as const).map((vm) => (
                <button
                  key={vm}
                  type="button"
                  onClick={() => setVisualMode(vm)}
                  className={`px-2.5 py-1 rounded-lg uppercase cursor-pointer whitespace-nowrap transition-colors ${
                    visualMode === vm
                      ? 'bg-slate-200 text-[#05080F] font-bold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {vm}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowPcMonitor((prev) => !prev)}
              className="hidden lg:flex items-center gap-1.5 px-3 py-2 rounded-xl obsidian-surface hover:bg-slate-900 border text-xs font-mono text-slate-300 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Columns className="w-3.5 h-3.5 text-[#00F0FF]" />
              <span>{showPcMonitor ? 'Hide Monitor' : 'Show Monitor'}</span>
            </button>
          </div>
        </div>

        {/* Main Workspace Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Active Cyberdeck Controller Mode Column */}
          <section
            aria-label="Cyberdeck Controller Viewport"
            className={`${
              showPcMonitor ? 'lg:col-span-7' : 'lg:col-span-12'
            } bg-[#0B1220]/90 border border-[#00F0FF]/35 rounded-2xl p-3.5 sm:p-4 space-y-3 shadow-[0_0_35px_rgba(0,0,0,0.65)]`}
          >
            {activeMode === 'touch' && (
              <MouseModeView
                cursor={cursor}
                sensitivity={sensitivity}
                acceleration={acceleration}
                onChangeSensitivity={setSensitivity}
                onToggleAcceleration={() => setAcceleration((p) => !p)}
                onCursorMove={handleCursorMove}
                onCursorClick={handleCursorClick}
                onScroll={handleScroll}
                onDragStage={handleDragStage}
              />
            )}

            {activeMode === 'keys' && (
              <CyberKeyboard
                modifiers={modifiers}
                onToggleModifier={(mod) =>
                  setModifiers((prev) => ({ ...prev, [mod]: !prev[mod] }))
                }
                onKeyPress={handleKeyPress}
                onSendTextStream={handleSendTextStream}
                onExecuteShortcut={handleExecuteShortcut}
                lastKey={lastKey}
              />
            )}

            {activeMode === 'rdp' && (
              <RemoteModeView
                cursor={cursor}
                terminalLines={terminalLines}
                editorContent={editorContent}
                desktop={desktop}
                sensitivity={sensitivity}
                onCursorMove={(x, y) => handleCursorMove(x, y, 'none')}
                onCursorClickAt={handleCursorClickAt}
                onSelectApp={(app) => handleUpdateDesktop({ activeApp: app })}
                onRunQuickTerminalCmd={(cmd) => {
                  handleUpdateDesktop({ activeApp: 'terminal' });
                  handleSendTextStream(cmd);
                }}
                onUpdateDesktop={handleUpdateDesktop}
                modifiers={modifiers}
                onToggleModifier={(mod) =>
                  setModifiers((prev) => ({ ...prev, [mod]: !prev[mod] }))
                }
                onKeyPress={handleKeyPress}
                onSendTextStream={handleSendTextStream}
                onExecuteShortcut={handleExecuteShortcut}
                lastKey={lastKey}
                onStartScreenShare={() => void handleStartWebRtcWithStream()}
                onStopScreenShare={handleStopScreenShare}
              />
            )}

            {activeMode === 'media' && (
              <MediaDeckView
                volume={desktop.volume}
                muted={desktop.muted}
                isPlaying={desktop.isPlayingAudio}
                onMediaCommand={handleMediaCommand}
                onBrowserCommand={handleBrowserCommand}
                onLaunchApp={(appName) => {
                  recordProtocolFrame(
                    1978,
                    'TCP',
                    `key [R] LWIN d\\nutf8text ${appName}\\nkey [R] RTN d\\n`,
                    `Launch ${appName}`
                  );
                  handleSendTextStream(`launch ${appName}`);
                }}
              />
            )}

            {activeMode === 'gamepad' && (
              <GamepadModeView
                onGamepadKey={(keyToken, label) => {
                  const frames = encodeKeyEvent(keyToken, 'tap');
                  recordProtocolFrame(1978, 'TCP', frames[0], `Gamepad: ${label}`);
                }}
              />
            )}

            {activeMode === 'deck' && (
              <CommandDeckTransferView
                wsRttMs={wsRttMs}
                transportLabel={transportInfo.label}
                webrtcStats={webrtcStats}
                syncedClipboard={syncedClipboard}
                receivedFiles={receivedFiles}
                onPushClipboard={(text) => {
                  setSyncedClipboard(text);
                  sendWsPacket({
                    type: 'clipboard:sync',
                    text,
                    sessionToken,
                  });
                }}
                onSendFile={(file) => {
                  sendWsPacket({
                    type: 'file:transfer',
                    name: file.name,
                    mimeType: file.mimeType,
                    dataBase64: file.dataBase64,
                    senderName: activeDeviceName || 'CyberLink Web',
                    sessionToken,
                  });
                }}
                onExecuteMacro={handleExecuteMacro}
              />
            )}

            {activeMode === 'system' && (
              <SystemPowerScannerView
                onPowerCommand={handlePowerCommand}
                onScanBarcodeToPc={(scannedText) => {
                  handleSendTextStream(scannedText);
                }}
              />
            )}

            {/* Real Transport, Measured RTT & Wire Protocol Strip */}
            <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
              <div className="flex items-center gap-2 text-slate-400">
                <span className={wsConnected ? 'text-[#10B981]' : 'text-[#F5A524]'}>
                  {transportInfo.label}
                </span>
                <span>·</span>
                <span className="text-slate-300 tabular-nums">
                  {wsRttMs !== null ? `${wsRttMs} ms RTT` : 'RTT —'}
                </span>
                <span>·</span>
                <span className="text-[#00F0FF] tabular-nums">
                  {connectedIp}:{connectedPort}
                </span>
                {activeDeviceName && (
                  <>
                    <span>·</span>
                    <span className="text-[#10B981]">Authorized: {activeDeviceName}</span>
                  </>
                )}
              </div>
              {packetLog[0] && (
                <div
                  data-testid="protocol-packet-readout"
                  className="flex items-center gap-2 text-xs font-mono tabular-nums truncate max-w-full"
                >
                  <span className="text-[#F5A524]">
                    [{packetLog[0].transport}:{packetLog[0].port}]
                  </span>
                  <code className="text-[#00F0FF] font-bold">
                    {packetLog[0].rawPayload}
                  </code>
                </div>
              )}
            </div>
          </section>

          {/* Right Column: Target PC Workstation & Multi-Channel Packet Inspector */}
          {showPcMonitor && (
            <section
              aria-label="Live Target Computer Display"
              className="hidden lg:flex lg:col-span-5 flex-col gap-3 bg-[#0B1220]/90 border border-slate-800 rounded-2xl p-4"
            >
              <div className="flex items-center justify-between">
                <div className="text-xs font-mono text-slate-300 flex items-center gap-1.5">
                  <Monitor className="w-3.5 h-3.5 text-[#FCEE0A]" />
                  <span>
                    {desktop.isScreenSharing
                      ? `LIVE SCREEN MIRROR · ${connectedIp}`
                      : `PREVIEW HOST · ${connectedIp} (Demo)`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={
                    desktop.isScreenSharing
                      ? handleStopScreenShare
                      : () => void handleStartWebRtcWithStream()
                  }
                  className="px-2.5 py-1 rounded-lg bg-[#05080F] hover:bg-[#00F0FF]/20 border border-[#00F0FF]/40 text-xs font-mono text-[#00F0FF] flex items-center gap-1 whitespace-nowrap cursor-pointer"
                >
                  <Cast className="w-3 h-3" />
                  <span>
                    {desktop.isScreenSharing ? 'Stop Mirror' : 'Mirror Real Screen'}
                  </span>
                </button>
              </div>

              <HostWorkstationViewport
                cursor={cursor}
                terminalLines={terminalLines}
                editorContent={editorContent}
                desktop={desktop}
                interactiveMode="host-direct"
                onCursorMove={(x, y) => handleCursorMove(x, y, 'none')}
                onCursorClick={handleCursorClickAt}
                onSelectApp={(app) => handleUpdateDesktop({ activeApp: app })}
                onRunQuickTerminalCmd={(cmd) => {
                  handleUpdateDesktop({ activeApp: 'terminal' });
                  handleSendTextStream(cmd);
                }}
                onUpdateDesktop={handleUpdateDesktop}
              />

              {/* Multi-Port Protocol Frame Inspector */}
              <div className="bg-[#05080F] border border-slate-800 rounded-xl p-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                  <span>WIRE PROTOCOL FRAME INSPECTOR</span>
                  <span className="text-[#00FF66]">UDP:2008/1980 · TCP:1978 · HTTP:1979</span>
                </div>
                <div className="space-y-1 max-h-24 overflow-y-auto font-mono text-[11px] tabular-nums">
                  {packetLog.map((pkt) => (
                    <div
                      key={pkt.id}
                      className="flex items-center justify-between gap-2 text-slate-300 border-b border-slate-900/80 pb-0.5"
                    >
                      <span className="text-[#FCEE0A] shrink-0">
                        {pkt.transport}:{pkt.port}
                      </span>
                      <code className="text-[#00F0FF] truncate flex-1">
                        {pkt.rawPayload}
                      </code>
                      <span className="text-slate-500 text-[10px] shrink-0">
                        {pkt.description}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          )}
        </div>
      </main>

      {/* Mobile Fixed Bottom Navigation Bar (Safe Area Aware) */}
      <nav
        aria-label="Mobile Controller Mode Navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 min-h-14 pb-safe bg-[#05080F]/95 backdrop-blur-md border-t border-slate-800 grid grid-cols-7 items-center px-0.5"
      >
        {MODES.map((m) => {
          const Icon = m.icon;
          const active = activeMode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                cyberAudio.playModeSwitchSweep();
                setActiveMode(m.id);
              }}
              className={`min-h-[44px] flex flex-col items-center justify-center rounded-lg transition-colors ${
                active ? 'text-[#00F0FF]' : 'text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="text-[9px] font-mono mt-0.5">{m.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {/* Pairing, Authorization, Stream Quality & PWA Setup Modal */}
      <PairDeviceModal
        isOpen={pairModalOpen}
        onClose={() => setPairModalOpen(false)}
        roomId={roomId}
        wifiIp={connectedIp}
        wifiPort={connectedPort}
        connectedClients={connectedClients}
        wsRttMs={wsRttMs}
        wsConnected={wsConnected}
        webrtcConnected={webrtcConnected}
        initialPairCode={initialPairCode}
        authNotice={authNotice}
        isScreenSharing={desktop.isScreenSharing}
        onStartScreenShare={handleStartWebRtcWithStream}
        onStopScreenShare={() => {
          webrtcRef.current?.close();
          handleStopScreenShare();
        }}
        qualityProfile={qualityProfile}
        onChangeQualityProfile={setQualityProfile}
        pairedDevices={pairedDevices}
        onRefreshDevices={refreshPairedDevices}
        onSessionApproved={(token, device) => {
          setSessionToken(token);
          setActiveDeviceName(device.name);
          setActiveDeviceId(device.id);
          setInitialPairCode('');
        }}
        onRevokeAll={handleRevokeAllSessions}
        onRevokeDevice={handleRevokeDevice}
      />
    </div>
  );
}
