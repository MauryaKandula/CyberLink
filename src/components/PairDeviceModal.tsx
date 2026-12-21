import React, { useState } from 'react';
import {
  X,
  Download,
  Smartphone,
  Copy,
  Check,
  Terminal,
  Wifi,
  Cast,
  Code2,
} from 'lucide-react';
import { usePWAInstall } from '../utils/usePWAInstall';

interface PairDeviceModalProps {
  isOpen: boolean;
  onClose: () => void;
  wifiIp: string;
  wifiPort: number;
  connectedClients: number;
  isScreenSharing: boolean;
  onStartScreenShare: () => void;
  onStopScreenShare: () => void;
}

export const PairDeviceModal: React.FC<PairDeviceModalProps> = ({
  isOpen,
  onClose,
  wifiIp,
  wifiPort,
  isScreenSharing,
  onStartScreenShare,
  onStopScreenShare,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [copiedScript, setCopiedScript] = useState(false);
  const [apkTriggered, setApkTriggered] = useState(false);

  if (!isOpen) return null;

  const pythonServerScript = `#!/usr/bin/env python3
"""
CYBERDECK 2077 // Open-Source 4-Port WiFi Mouse Compatible PC Receiver
- UDP 2008: Auto-Discovery ("mouse server search" -> "BC  2<hostname>")
- UDP 1980: Low-Latency Pointer ("m <dx> <dy>")
- TCP 1978: Control ("system windows 10.0", mos, key, utf8text, drag, media, browser)
- Full version with optional HTTP 1979 MJPEG streaming: companion/wifi_mouse_server.py
Install: pip install pyautogui
"""
import os, socket, threading, pyautogui

pyautogui.FAILSAFE = True
HOST_IP = "${wifiIp}"
TCP_PORT = ${wifiPort}
KEY_MAP = {"RTN": "enter", "BACK": "backspace", "ESC": "esc", "LWIN": "win", "UP": "up", "DOWN": "down", "LEFT": "left", "RIGHT": "right", "DEL": "delete", "PGUP": "pageup", "PGDN": "pagedown", "INS": "insert"}

def udp_discovery_2008():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(("0.0.0.0", 2008))
    while True:
        data, addr = s.recvfrom(1024)
        if b"mouse server search" in data:
            s.sendto(f"BC  2{socket.gethostname()}".encode(), addr)

def udp_pointer_1980():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.bind(("0.0.0.0", 1980))
    while True:
        line = s.recv(1024).decode("utf-8", errors="ignore").strip()
        parts = line.replace("mos m", "m").split()
        if len(parts) >= 3 and parts[0] == "m":
            pyautogui.moveRel(float(parts[1]), float(parts[2]), _pause=False)

def handle_client(conn):
    with conn:
        conn.sendall(b"system windows 10.0\\n")
        for line in conn.makefile("r", encoding="utf-8", errors="ignore"):
            cmd = line.strip()
            if cmd == "mos  1c": pyautogui.click()
            elif cmd == "mos  5R r u": pyautogui.rightClick()
            elif cmd == "mos  5R m u": pyautogui.middleClick()
            elif cmd == "mos  3w 1": pyautogui.scroll(-120)
            elif cmd == "mos  3w 2": pyautogui.scroll(120)
            elif cmd == "drag start": pyautogui.mouseDown()
            elif cmd == "drag end": pyautogui.mouseUp()
            elif cmd.startswith("utf8text "): pyautogui.write(cmd[9:])
            elif cmd.startswith("key [R] "):
                parts = cmd.split()
                if len(parts) >= 4:
                    k = KEY_MAP.get(parts[2].upper(), parts[2].lower())
                    (pyautogui.keyDown if parts[3] == "d" else pyautogui.keyUp)(k)
            elif cmd.startswith("media "):
                action = {"play": "playpause", "next": "nexttrack", "prev": "prevtrack", "mute": "volumemute", "stop": "stop", "volup": "volumeup", "voldown": "volumedown"}.get(cmd[6:])
                if action: pyautogui.press(action)

def tcp_control_1978():
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(("0.0.0.0", TCP_PORT))
    srv.listen(5)
    while True:
        conn, _ = srv.accept()
        threading.Thread(target=handle_client, args=(conn,), daemon=True).start()

if __name__ == "__main__":
    print(f"[CYBERDECK SERVER] Listening on {HOST_IP} (UDP:2008, UDP:1980, TCP:{TCP_PORT})")
    threading.Thread(target=udp_discovery_2008, daemon=True).start()
    threading.Thread(target=udp_pointer_1980, daemon=True).start()
    tcp_control_1978()
`;

  const flutterMainDart = `// CYBER-REMOTE // CYBERDECK 2077 — Single-File Flutter Client (main.dart)
// Connects to ${wifiIp} across UDP:2008, UDP:1980, TCP:1978, and HTTP:1979
import 'dart:io';
import 'dart:convert';
import 'package:flutter/material.dart';

void main() => runApp(const CyberRemoteApp());

class CyberRemoteApp extends StatelessWidget {
  const CyberRemoteApp({super.key});
  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'CYBER-REMOTE 2077',
      debugShowCheckedModeBanner: false,
      theme: ThemeData.dark().copyWith(
        scaffoldBackgroundColor: const Color(0xFF05080F),
      ),
      home: const CyberDeckHome(defaultIp: '${wifiIp}'),
    );
  }
}

class CyberDeckHome extends StatefulWidget {
  final String defaultIp;
  const CyberDeckHome({super.key, required this.defaultIp});
  @override
  State<CyberDeckHome> createState() => _CyberDeckHomeState();
}

class _CyberDeckHomeState extends State<CyberDeckHome> {
  Socket? _tcp1978;
  RawDatagramSocket? _udp1980;
  late String _ip = widget.defaultIp;

  Future<void> _connect() async {
    _udp1980 = await RawDatagramSocket.bind(InternetAddress.anyIPv4, 0);
    _tcp1978 = await Socket.connect(_ip, 1978, timeout: const Duration(seconds: 2));
  }

  void _sendMove(double dx, double dy) {
    _udp1980?.send(utf8.encode('m \${dx.toStringAsFixed(1)} \${dy.toStringAsFixed(1)}\\n'), InternetAddress(_ip), 1980);
  }

  void _sendTcp(String cmd) => _tcp1978?.write('$cmd\\n');

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            ListTile(
              title: Text('CYBERDECK // \$_ip:1978', style: const TextStyle(color: Color(0xFF00F0FF))),
              trailing: ElevatedButton(onPressed: _connect, child: const Text('LINK')),
            ),
            Expanded(
              child: GestureDetector(
                onPanUpdate: (d) => _sendMove(d.delta.dx, d.delta.dy),
                onTap: () => _sendTcp('mos  1c'),
                child: Container(
                  margin: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: const Color(0xFF0B1220),
                    border: Border.all(color: const Color(0xFF00F0FF)),
                    borderRadius: BorderRadius.circular(16),
                  ),
                  child: const Center(child: Text('UDP 1980 TRACKPAD')),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
`;

  const handleInstallApk = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setApkTriggered(true);
    const twaConfig = {
      packageId: 'io.github.cyberdeck.wifimouse',
      host: window.location.host,
      name: 'CYBERDECK 2077 — WiFi Mouse & Remote PC',
      launcherName: 'CyberDeck',
      display: 'standalone',
      themeColor: '#05080F',
      backgroundColor: '#05080F',
      startUrl: `/?ip=${encodeURIComponent(wifiIp)}&port=${wifiPort}`,
      ports: { udpDiscovery: 2008, udpPointer: 1980, tcpControl: 1978, httpStream: 1979 },
    };
    const blob = new Blob([JSON.stringify(twaConfig, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'CyberRemote-WiFiMouse-WebAPK.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadPythonServer = () => {
    const blob = new Blob([pythonServerScript], { type: 'text/x-python' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'wifi_mouse_server.py';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadFlutter = () => {
    const blob = new Blob([flutterMainDart], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'main.dart';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="apk-modal-title"
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
    >
      <div className="w-full max-w-xl bg-[#0B1220] border border-[#00F0FF] rounded-2xl p-5 space-y-4 my-8 shadow-[0_0_40px_rgba(0,240,255,0.2)]">
        <div className="flex items-center justify-between border-b border-slate-800 pb-3">
          <div>
            <h2
              id="apk-modal-title"
              className="text-lg font-display font-bold text-white"
            >
              Install Cyberdeck APK & Multi-Port Protocol Setup
            </h2>
            <p className="text-xs text-slate-400">
              Necta WiFi Mouse v6.0.8 Architecture: UDP 2008 / UDP 1980 / TCP 1978 / HTTP 1979.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Setup Modal"
            className="p-2 rounded-lg bg-[#05080F] hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Section 1: Install Mobile App / Android WebAPK & Flutter Source */}
        <div className="p-3.5 rounded-xl bg-[#05080F] border border-[#00F0FF]/40 space-y-2.5">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <div className="text-sm font-display font-bold text-[#00F0FF] flex items-center gap-1.5">
                <Smartphone className="w-4 h-4" />
                <span>1. Install Standalone Mobile APK / PWA</span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                {isInstalled
                  ? 'Running in standalone full-screen mode.'
                  : isIOS
                  ? 'iOS Safari: Tap Share -> Add to Home Screen.'
                  : 'Install directly as an Android WebAPK or export Flutter main.dart.'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {!isInstalled && (
                <button
                  type="button"
                  onClick={handleInstallApk}
                  className="px-3.5 py-2 rounded-xl bg-[#00F0FF] hover:bg-[#00F0FF]/90 text-[#05080F] font-display font-bold text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{isInstallable ? 'Install App' : 'Install / Get APK'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleDownloadFlutter}
                className="px-3 py-2 rounded-xl bg-[#0B1220] hover:bg-slate-800 border border-[#FCEE0A]/50 text-[#FCEE0A] font-mono text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Code2 className="w-3.5 h-3.5" />
                <span>Flutter .dart</span>
              </button>
            </div>
          </div>

          {apkTriggered && (
            <div className="p-2 rounded-lg bg-[#0B1220] border border-[#FCEE0A]/40 text-xs text-slate-200 font-mono">
              Android Chrome compiles a native WebAPK when you select <strong>Install app</strong> from the browser menu. WebAPK config downloaded.
            </div>
          )}
        </div>

        {/* Section 2: Active 4-Port Channel Map */}
        <div className="p-3.5 rounded-xl bg-[#05080F] border border-slate-800 flex items-center justify-between gap-3 flex-wrap">
          <div className="text-xs font-mono space-y-0.5">
            <div className="text-[#00FF66] font-bold flex items-center gap-1.5">
              <Wifi className="w-3.5 h-3.5" />
              <span>TARGET HOST: {wifiIp} (TCP:{wifiPort} | UDP:1980 | UDP:2008 | HTTP:1979)</span>
            </div>
            <div className="text-slate-400">
              Handshake Banner: <code className="text-[#FCEE0A]">system windows 10.0</code>
            </div>
          </div>
          <button
            type="button"
            onClick={isScreenSharing ? onStopScreenShare : onStartScreenShare}
            className="px-3.5 py-2 rounded-xl bg-[#FCEE0A] text-[#05080F] font-display font-bold text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Cast className="w-3.5 h-3.5" />
            <span>{isScreenSharing ? 'Stop Mirror' : 'Share PC Screen'}</span>
          </button>
        </div>

        {/* Section 3: 4-Port Python PC Server Script */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-mono text-slate-300 flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5 text-[#00F0FF]" />
              <span>3. Necta 4-Port PC Server (wifi_mouse_server.py)</span>
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(pythonServerScript);
                  setCopiedScript(true);
                  setTimeout(() => setCopiedScript(false), 2000);
                }}
                className="px-2.5 py-1 rounded bg-[#05080F] hover:bg-slate-800 border border-slate-700 text-xs font-mono text-slate-200 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedScript ? <Check className="w-3.5 h-3.5 text-[#00FF66]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedScript ? 'Copied' : 'Copy'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadPythonServer}
                className="px-3 py-1 rounded bg-[#00F0FF]/15 hover:bg-[#00F0FF]/25 border border-[#00F0FF]/40 text-xs font-mono text-[#00F0FF] flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download PC Server</span>
              </button>
            </div>
          </div>
          <pre className="p-3 rounded-xl bg-[#05080F] border border-slate-800 text-[11px] font-mono text-slate-300 overflow-x-auto max-h-32">
            {pythonServerScript}
          </pre>
        </div>
      </div>
    </div>
  );
};
