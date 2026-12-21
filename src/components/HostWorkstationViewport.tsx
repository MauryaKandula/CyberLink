import React, { useRef } from 'react';
import {
  Terminal,
  FileText,
  FolderOpen,
  Music,
  Activity,
  Volume2,
  VolumeX,
  Play,
  Pause,
  SkipForward,
  Cpu,
  HardDrive,
  ShieldAlert,
  Sparkles,
  Trash2,
  RefreshCw,
  Monitor,
} from 'lucide-react';
import {
  CursorCoords,
  DesktopAppId,
  DESKTOP_WIDTH,
  DESKTOP_HEIGHT,
  mapDirectTouchToDesktop,
  applyRelativeTrackpadDelta,
} from '../utils/mouseEngine';

export interface WorkstationDesktopState {
  activeApp: DesktopAppId;
  volume: number;
  muted: boolean;
  isPlayingAudio: boolean;
  activeTrackIndex: number;
  scrollOffset: number;
  contextMenu: { open: boolean; x: number; y: number };
  screenFrameDataUrl: string | null;
  isScreenSharing: boolean;
  wallpaperMode: 'grid' | 'circuit' | 'obsidian';
}

interface HostWorkstationViewportProps {
  cursor: {
    x: number;
    y: number;
    buttonState: 'none' | 'left' | 'right' | 'middle' | 'drag';
    lastClickType: string | null;
    lastClickAt: number;
  };
  terminalLines: string[];
  editorContent: string;
  desktop: WorkstationDesktopState;
  interactiveMode?: 'host-direct' | 'remote-direct' | 'remote-relative';
  zoom?: number;
  sensitivity?: number;
  remoteClickMode?: 'left' | 'right' | 'double';
  onCursorMove?: (x: number, y: number) => void;
  onCursorClick?: (x: number, y: number, clickType: 'left' | 'right' | 'double') => void;
  onSelectApp?: (app: DesktopAppId) => void;
  onRunQuickTerminalCmd?: (cmd: string) => void;
  onUpdateDesktop?: (partial: Partial<WorkstationDesktopState>) => void;
  compact?: boolean;
}

const SYNTH_TRACKS = [
  { title: '01. Chrome & Acid Rain', artist: 'Kiroshi Synth Corp', bpm: '128 BPM', duration: '03:42' },
  { title: '02. Blackwall Protocol', artist: 'NetWatch Audio', bpm: '136 BPM', duration: '04:15' },
  { title: '03. Pacifica Overdrive', artist: 'Voodoo Sub-Bass', bpm: '140 BPM', duration: '02:58' },
  { title: '04. Night City Ghost', artist: 'Afterlife FM', bpm: '122 BPM', duration: '03:19' },
];

const VAULT_FILES = [
  { name: 'arasaka_subnet_topology.map', size: '14.2 MB', type: 'NETMAP', status: 'DECRYPTED' },
  { name: 'sandevistan_mk5_firmware.bin', size: '8.9 MB', type: 'FIRMWARE', status: 'VERIFIED' },
  { name: 'kiroshi_optics_calib.cfg', size: '412 KB', type: 'CONFIG', status: 'ACTIVE' },
  { name: 'ice_breaker_daemon_v9.sh', size: '1.8 MB', type: 'SCRIPT', status: 'READY' },
  { name: 'blackwall_telemetry_dump.log', size: '64.0 MB', type: 'ARCHIVE', status: 'ENCRYPTED' },
  { name: 'trauma_team_freq_keys.dat', size: '2.1 MB', type: 'KEYRING', status: 'DECRYPTED' },
];

const ICE_PROCESSES = [
  { pid: '1042', name: 'cyberlink-daemon.service', cpu: '4.2%', mem: '312 MB', state: 'ACTIVE' },
  { pid: '1880', name: 'kiroshi-compositor-x11', cpu: '8.7%', mem: '1.4 GB', state: 'ACTIVE' },
  { pid: '2049', name: 'neural-input-bridge', cpu: '1.1%', mem: '94 MB', state: 'REALTIME' },
  { pid: '3110', name: 'blackwall-firewall-ice', cpu: '3.4%', mem: '540 MB', state: 'GUARDING' },
  { pid: '4002', name: 'nightwave-audio-dsp', cpu: '2.0%', mem: '180 MB', state: 'STREAMING' },
  { pid: '5190', name: 'militech-packet-sniffer', cpu: '0.6%', mem: '64 MB', state: 'IDLE' },
  { pid: '6320', name: 'relic-biochip-telemetry', cpu: '6.8%', mem: '2.1 GB', state: 'SYNCING' },
];

export const HostWorkstationViewport: React.FC<HostWorkstationViewportProps> = ({
  cursor,
  terminalLines,
  editorContent,
  desktop,
  interactiveMode = 'host-direct',
  zoom = 1,
  sensitivity = 1.6,
  remoteClickMode = 'left',
  onCursorMove,
  onCursorClick,
  onSelectApp,
  onRunQuickTerminalCmd,
  onUpdateDesktop,
  compact = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const pointerDownRef = useRef<{
    active: boolean;
    lastX: number;
    lastY: number;
    moved: boolean;
  }>({ active: false, lastX: 0, lastY: 0, moved: false });

  const cursorPercentX = (cursor.x / DESKTOP_WIDTH) * 100;
  const cursorPercentY = (cursor.y / DESKTOP_HEIGHT) * 100;

  // Calculate zoom transform origin based on cursor position
  const zoomOriginX = Math.max(10, Math.min(90, cursorPercentX));
  const zoomOriginY = Math.max(10, Math.min(90, cursorPercentY));

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!containerRef.current) return;
    pointerDownRef.current = {
      active: true,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: false,
    };

    if (interactiveMode === 'remote-direct' || interactiveMode === 'host-direct') {
      const rect = containerRef.current.getBoundingClientRect();
      const mapped = mapDirectTouchToDesktop(e.clientX, e.clientY, rect, zoom, cursor);
      onCursorMove?.(mapped.x, mapped.y);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!containerRef.current) return;

    if (interactiveMode === 'remote-relative') {
      if (!pointerDownRef.current.active) return;
      const dx = e.clientX - pointerDownRef.current.lastX;
      const dy = e.clientY - pointerDownRef.current.lastY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
        pointerDownRef.current.moved = true;
      }
      pointerDownRef.current.lastX = e.clientX;
      pointerDownRef.current.lastY = e.clientY;

      const next = applyRelativeTrackpadDelta(
        cursor.x,
        cursor.y,
        dx * 2.2,
        dy * 2.2,
        sensitivity,
        true
      );
      onCursorMove?.(next.x, next.y);
      return;
    }

    // Direct mode: update cursor on hover/drag
    const rect = containerRef.current.getBoundingClientRect();
    const mapped = mapDirectTouchToDesktop(e.clientX, e.clientY, rect, zoom, cursor);
    onCursorMove?.(mapped.x, mapped.y);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!containerRef.current) return;
    const wasMoved = pointerDownRef.current.moved;
    pointerDownRef.current.active = false;

    if (interactiveMode === 'remote-relative') {
      // Tap without dragging in relative mode triggers click at current cursor
      if (!wasMoved) {
        onCursorClick?.(cursor.x, cursor.y, remoteClickMode);
      }
      return;
    }

    const rect = containerRef.current.getBoundingClientRect();
    const mapped = mapDirectTouchToDesktop(e.clientX, e.clientY, rect, zoom, cursor);
    const clickType =
      e.button === 2 ? 'right' : interactiveMode === 'remote-direct' ? remoteClickMode : 'left';
    onCursorClick?.(mapped.x, mapped.y, clickType);
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const mapped = mapDirectTouchToDesktop(e.clientX, e.clientY, rect, zoom, cursor);
    onCursorClick?.(mapped.x, mapped.y, 'right');
  };

  const currentTrack = SYNTH_TRACKS[desktop.activeTrackIndex % SYNTH_TRACKS.length];

  return (
    <div
      ref={containerRef}
      data-testid="host-workstation-viewport"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onContextMenu={handleContextMenu}
      className="relative w-full aspect-video bg-[#060911] border border-[#00F0FF]/30 rounded-lg overflow-hidden select-none touch-none cursor-crosshair shadow-[0_0_30px_rgba(0,240,255,0.08)]"
    >
      {/* Zoomable inner canvas */}
      <div
        className="w-full h-full relative transition-transform duration-150 ease-out"
        style={{
          transform: `scale(${zoom})`,
          transformOrigin: `${zoomOriginX}% ${zoomOriginY}%`,
        }}
      >
        {/* If Real Browser Screen Share is active, render streamed video frame */}
        {desktop.isScreenSharing && desktop.screenFrameDataUrl ? (
          <div className="absolute inset-0 bg-black flex items-center justify-center">
            <img
              src={desktop.screenFrameDataUrl}
              alt="Live Shared Computer Screen"
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain pointer-events-none"
            />
            <div className="absolute top-2 left-2 px-2 py-0.5 bg-[#07090E]/90 border border-[#00F0FF]/40 rounded text-[10px] font-mono text-[#00F0FF]">
              LIVE DISPLAY STREAM · 1920x1080
            </div>
          </div>
        ) : (
          /* Built-in Interactive Cyberpunk Workstation OS */
          <div
            className={`w-full h-full flex flex-col justify-between relative ${
              desktop.wallpaperMode === 'grid'
                ? 'cyber-grid-bg bg-[#070B14]'
                : desktop.wallpaperMode === 'circuit'
                ? 'cyber-trackpad-grid bg-[#090812]'
                : 'bg-[#05070B]'
            }`}
          >
            {/* Workstation Top OS Status Bar */}
            <div className="h-7 sm:h-8 px-3 bg-[#0B101B]/95 border-b border-[#00F0FF]/25 flex items-center justify-between text-[10px] sm:text-xs font-mono">
              <div className="flex items-center gap-2 text-[#00F0FF]">
                <Monitor className="w-3.5 h-3.5 shrink-0" />
                <span className="font-semibold tracking-wider whitespace-nowrap">
                  NIGHTCITY_OS v9.4
                </span>
                <span className="text-slate-500 hidden sm:inline">·</span>
                <span className="text-slate-400 hidden sm:inline whitespace-nowrap">
                  ACTIVE: {desktop.activeApp.toUpperCase()}
                </span>
              </div>
              <div className="flex items-center gap-3 text-slate-300 tabular-nums">
                <span className="text-[#FCEE0A] whitespace-nowrap">
                  PTR {cursor.x}, {cursor.y}
                </span>
                <span className="text-slate-600">|</span>
                <span className="text-[#00F0FF] whitespace-nowrap">
                  VOL {desktop.muted ? 'MUTE' : `${desktop.volume}%`}
                </span>
              </div>
            </div>

            {/* Main Desktop Workspace Area */}
            <div className="flex-1 grid grid-cols-12 gap-2 p-2 sm:p-3 overflow-hidden min-h-0">
              {/* Left Desktop Dock Icons (2 cols) */}
              <div className="col-span-2 flex flex-col gap-1.5 sm:gap-2">
                {(
                  [
                    { id: 'terminal', label: 'CyberShell', icon: Terminal, color: 'text-[#00F0FF]' },
                    { id: 'editor', label: 'NeuralNotes', icon: FileText, color: 'text-[#FCEE0A]' },
                    { id: 'files', label: 'DataVault', icon: FolderOpen, color: 'text-[#00F0FF]' },
                    { id: 'synth', label: 'Nightwave', icon: Music, color: 'text-[#FF2A85]' },
                    { id: 'monitor', label: 'ICEMonitor', icon: Activity, color: 'text-emerald-400' },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const isActive = desktop.activeApp === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectApp?.(item.id);
                      }}
                      className={`group flex flex-col items-center justify-center p-1.5 sm:p-2 rounded border transition-all text-center ${
                        isActive
                          ? 'bg-[#00F0FF]/15 border-[#00F0FF] text-white shadow-[0_0_12px_rgba(0,240,255,0.2)]'
                          : 'bg-[#0D1322]/80 border-slate-800/80 text-slate-400 hover:border-[#00F0FF]/40 hover:text-slate-200'
                      }`}
                    >
                      <Icon className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${item.color}`} />
                      <span className="text-[9px] sm:text-[10px] font-mono mt-0.5 truncate max-w-full">
                        {item.label}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Center Active Workstation Window (7 cols) */}
              <div className="col-span-7 flex flex-col bg-[#0B0F1A]/95 border border-[#00F0FF]/35 rounded overflow-hidden min-h-0 shadow-lg">
                {/* Window Title & Tab Strip */}
                <div className="h-7 sm:h-8 px-2.5 bg-[#101726] border-b border-[#00F0FF]/25 flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                    {(
                      [
                        { id: 'terminal', title: 'TERMINAL' },
                        { id: 'editor', title: 'NOTES.TXT' },
                        { id: 'files', title: 'VAULT' },
                        { id: 'synth', title: 'SYNTH' },
                        { id: 'monitor', title: 'ICE_MON' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectApp?.(tab.id);
                        }}
                        className={`px-2 py-0.5 text-[9px] sm:text-[10px] font-mono rounded transition-colors whitespace-nowrap shrink-0 ${
                          desktop.activeApp === tab.id
                            ? 'bg-[#00F0FF] text-[#07090E] font-bold'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {tab.title}
                      </button>
                    ))}
                  </div>
                  <span className="text-[9px] font-mono text-[#00F0FF]/70 hidden sm:inline whitespace-nowrap">
                    PID:4092 · TTY1
                  </span>
                </div>

                {/* Window Content Body */}
                <div className="flex-1 p-2 sm:p-3 overflow-y-auto min-h-0 font-mono text-[10px] sm:text-xs">
                  {desktop.activeApp === 'terminal' && (
                    <div className="flex flex-col justify-between h-full gap-2">
                      <div
                        data-testid="host-terminal-output"
                        className="space-y-1 text-[#00F0FF] leading-relaxed overflow-y-auto"
                      >
                        {terminalLines.map((line, idx) => {
                          const isLast = idx === terminalLines.length - 1;
                          return (
                            <div
                              key={idx}
                              className={`break-all ${
                                line.startsWith('SYS_') || line.startsWith('AVAILABLE')
                                  ? 'text-[#FCEE0A]'
                                  : line.startsWith('EXEC_OK')
                                  ? 'text-emerald-400'
                                  : 'text-[#00F0FF]'
                              }`}
                            >
                              {line}
                              {isLast && (
                                <span className="inline-block w-2 h-3.5 ml-0.5 align-middle bg-[#FCEE0A] animate-pulse" />
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Interactive Terminal Quick Commands */}
                      <div className="pt-2 border-t border-slate-800/90 flex items-center gap-1.5 flex-wrap shrink-0">
                        <span className="text-[9px] text-slate-400 mr-1">EXEC:</span>
                        {(['status', 'scan', 'matrix', 'clear'] as const).map((cmd) => (
                          <button
                            key={cmd}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRunQuickTerminalCmd?.(cmd);
                            }}
                            className="px-2 py-0.5 bg-[#131C2E] hover:bg-[#00F0FF]/20 border border-[#00F0FF]/30 rounded text-[9px] sm:text-[10px] text-[#00F0FF] transition-colors whitespace-nowrap"
                          >
                            {cmd}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {desktop.activeApp === 'editor' && (
                    <div className="h-full flex flex-col justify-between">
                      <div
                        data-testid="host-editor-output"
                        className="whitespace-pre-wrap break-words text-slate-200 leading-relaxed"
                      >
                        {editorContent}
                        <span className="inline-block w-2 h-3.5 ml-0.5 align-middle bg-[#00F0FF] animate-pulse" />
                      </div>
                      <div className="pt-2 border-t border-slate-800 flex items-center justify-between text-[9px] text-slate-400">
                        <span>UTF-8 · NEURAL BUFFER ACTIVE</span>
                        <span>CHARS: {editorContent.length}</span>
                      </div>
                    </div>
                  )}

                  {desktop.activeApp === 'files' && (
                    <div className="space-y-1">
                      <div className="text-[10px] text-[#FCEE0A] pb-1 border-b border-slate-800 flex items-center justify-between">
                        <span>DIR: /home/netrunner/vault</span>
                        <span>{VAULT_FILES.length} OBJECTS</span>
                      </div>
                      {VAULT_FILES.map((file) => (
                        <div
                          key={file.name}
                          onClick={(e) => {
                            e.stopPropagation();
                            onRunQuickTerminalCmd?.(`open ${file.name}`);
                            onSelectApp?.('terminal');
                          }}
                          className="flex items-center justify-between py-1 px-2 rounded bg-[#111827]/70 hover:bg-[#00F0FF]/15 border border-transparent hover:border-[#00F0FF]/30 transition-colors"
                        >
                          <span className="text-slate-200 truncate">{file.name}</span>
                          <div className="flex items-center gap-2 shrink-0 text-[9px]">
                            <span className="text-slate-400 tabular-nums">{file.size}</span>
                            <span className="text-[#00F0FF]">{file.status}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {desktop.activeApp === 'synth' && (
                    <div className="space-y-2">
                      <div className="p-2 rounded bg-[#12192B] border border-[#FF2A85]/40 flex items-center justify-between">
                        <div>
                          <div className="text-[10px] text-[#FF2A85]">NOW STREAMING</div>
                          <div className="text-xs font-bold text-white">{currentTrack.title}</div>
                          <div className="text-[10px] text-slate-400">
                            {currentTrack.artist} · {currentTrack.bpm}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onUpdateDesktop?.({ isPlayingAudio: !desktop.isPlayingAudio });
                            }}
                            className="p-1.5 rounded bg-[#FF2A85] text-white"
                            aria-label="Toggle Workstation Synth Playback"
                          >
                            {desktop.isPlayingAudio ? (
                              <Pause className="w-3.5 h-3.5" />
                            ) : (
                              <Play className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onUpdateDesktop?.({
                                activeTrackIndex: (desktop.activeTrackIndex + 1) % SYNTH_TRACKS.length,
                              });
                            }}
                            className="p-1.5 rounded bg-slate-800 text-[#00F0FF] hover:bg-slate-700"
                            aria-label="Next Workstation Synth Track"
                          >
                            <SkipForward className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="space-y-1">
                        {SYNTH_TRACKS.map((t, i) => (
                          <div
                            key={t.title}
                            onClick={(e) => {
                              e.stopPropagation();
                              onUpdateDesktop?.({ activeTrackIndex: i, isPlayingAudio: true });
                            }}
                            className={`flex items-center justify-between px-2 py-1 rounded text-[10px] ${
                              i === desktop.activeTrackIndex % SYNTH_TRACKS.length
                                ? 'bg-[#FF2A85]/20 text-white border border-[#FF2A85]/40'
                                : 'text-slate-400 hover:bg-slate-800/60'
                            }`}
                          >
                            <span className="truncate">{t.title}</span>
                            <span className="tabular-nums">{t.duration}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {desktop.activeApp === 'monitor' && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[9px] text-emerald-400 pb-1 border-b border-slate-800">
                        <span>ACTIVE DAEMONS (SCROLL OFFSET: {desktop.scrollOffset}px)</span>
                        <span>LOAD: 0.42</span>
                      </div>
                      {ICE_PROCESSES.map((proc) => (
                        <div
                          key={proc.pid}
                          className="flex items-center justify-between py-1 px-1.5 rounded bg-[#101726] text-[10px] tabular-nums"
                        >
                          <span className="text-slate-400 w-10">{proc.pid}</span>
                          <span className="text-slate-200 flex-1 truncate">{proc.name}</span>
                          <span className="text-[#00F0FF] w-12 text-right">{proc.cpu}</span>
                          <span className="text-[#FCEE0A] w-14 text-right">{proc.mem}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Right Quick Telemetry & Media Side Panel (3 cols) */}
              <div className="col-span-3 flex flex-col gap-2 min-h-0">
                {/* Synth Mini Card */}
                <div className="p-2 rounded bg-[#0D1322]/90 border border-[#FF2A85]/30 flex flex-col justify-between gap-1.5">
                  <div className="flex items-center justify-between text-[9px] font-mono text-[#FF2A85]">
                    <span>NIGHTWAVE DSP</span>
                    <span>{desktop.isPlayingAudio ? 'LIVE' : 'PAUSED'}</span>
                  </div>
                  <div className="text-[10px] font-semibold text-white truncate">
                    {currentTrack.title}
                  </div>
                  <div className="flex items-center gap-1 pt-0.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateDesktop?.({ isPlayingAudio: !desktop.isPlayingAudio });
                      }}
                      className="flex-1 py-1 px-1.5 rounded bg-[#FF2A85]/20 hover:bg-[#FF2A85]/30 border border-[#FF2A85]/40 text-[9px] font-mono text-white text-center whitespace-nowrap"
                    >
                      {desktop.isPlayingAudio ? 'PAUSE' : 'PLAY'}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateDesktop?.({
                          activeTrackIndex: (desktop.activeTrackIndex + 1) % SYNTH_TRACKS.length,
                        });
                      }}
                      className="py-1 px-2 rounded bg-slate-800 hover:bg-slate-700 text-[9px] font-mono text-[#00F0FF] whitespace-nowrap"
                    >
                      NEXT
                    </button>
                  </div>
                </div>

                {/* System Resource Telemetry */}
                <div className="flex-1 p-2 rounded bg-[#0D1322]/90 border border-slate-800 flex flex-col justify-between text-[9px] sm:text-[10px] font-mono tabular-nums">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-slate-400">
                      <span className="flex items-center gap-1">
                        <Cpu className="w-3 h-3 text-[#00F0FF]" /> CPU CORE
                      </span>
                      <span className="text-[#00F0FF]">24.8%</span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-900 rounded overflow-hidden">
                      <div className="h-full w-1/4 bg-[#00F0FF]" />
                    </div>

                    <div className="flex items-center justify-between text-slate-400 pt-1">
                      <span className="flex items-center gap-1">
                        <HardDrive className="w-3 h-3 text-[#FCEE0A]" /> VRAM
                      </span>
                      <span className="text-[#FCEE0A]">6.4 / 16 GB</span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-900 rounded overflow-hidden">
                      <div className="h-full w-2/5 bg-[#FCEE0A]" />
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const modes: Array<'grid' | 'circuit' | 'obsidian'> = [
                        'grid',
                        'circuit',
                        'obsidian',
                      ];
                      const next =
                        modes[(modes.indexOf(desktop.wallpaperMode) + 1) % modes.length];
                      onUpdateDesktop?.({ wallpaperMode: next });
                    }}
                    className="w-full py-1 px-2 rounded bg-[#131C2E] hover:bg-[#00F0FF]/15 border border-[#00F0FF]/30 text-[#00F0FF] text-[9px] flex items-center justify-center gap-1 whitespace-nowrap"
                  >
                    <Sparkles className="w-3 h-3" /> GRID: {desktop.wallpaperMode.toUpperCase()}
                  </button>
                </div>
              </div>
            </div>

            {/* Bottom Workstation Taskbar */}
            <div className="h-7 sm:h-8 px-3 bg-[#090D16]/95 border-t border-[#00F0FF]/25 flex items-center justify-between text-[9px] sm:text-[10px] font-mono">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 bg-[#FCEE0A] text-[#07090E] font-bold rounded-sm">
                  NC//DECK
                </span>
                <span className="text-slate-400 truncate hidden sm:inline">
                  INPUT: {cursor.lastClickType ? `${cursor.lastClickType.toUpperCase()} CLICK` : 'TRACKING'}
                </span>
              </div>
              <div className="flex items-center gap-3 text-slate-300 tabular-nums">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUpdateDesktop?.({ muted: !desktop.muted });
                  }}
                  className="flex items-center gap-1 text-[#00F0FF] hover:underline"
                >
                  {desktop.muted ? (
                    <VolumeX className="w-3 h-3 text-[#FF2A85]" />
                  ) : (
                    <Volume2 className="w-3 h-3" />
                  )}
                  <span>{desktop.muted ? 'MUTED' : `${desktop.volume}%`}</span>
                </button>
                <span>1000Hz SYNC</span>
              </div>
            </div>

            {/* Right-Click Cyberpunk Context Menu on Host Screen */}
            {desktop.contextMenu.open && (
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  left: `${Math.max(4, Math.min(54, (desktop.contextMenu.x / DESKTOP_WIDTH) * 100 + 2))}%`,
                  top: `${Math.max(8, Math.min(38, (desktop.contextMenu.y / DESKTOP_HEIGHT) * 100 + 2))}%`,
                }}
                className="absolute z-30 w-44 bg-[#0B101D]/95 border border-[#00F0FF] rounded shadow-[0_0_20px_rgba(0,240,255,0.25)] p-1 text-[10px] font-mono"
              >
                <div className="px-2 py-1 text-[9px] text-[#FCEE0A] border-b border-slate-800">
                  CONTEXT · ({desktop.contextMenu.x}, {desktop.contextMenu.y})
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onRunQuickTerminalCmd?.('status');
                    onSelectApp?.('terminal');
                    onUpdateDesktop?.({ contextMenu: { open: false, x: 0, y: 0 } });
                  }}
                  className="w-full text-left px-2 py-1 text-slate-200 hover:bg-[#00F0FF]/20 hover:text-[#00F0FF] flex items-center gap-1.5 rounded-sm"
                >
                  <ShieldAlert className="w-3 h-3 text-[#00F0FF]" /> Run System Diagnostic
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSelectApp?.('editor');
                    onUpdateDesktop?.({ contextMenu: { open: false, x: 0, y: 0 } });
                  }}
                  className="w-full text-left px-2 py-1 text-slate-200 hover:bg-[#00F0FF]/20 hover:text-[#00F0FF] flex items-center gap-1.5 rounded-sm"
                >
                  <FileText className="w-3 h-3 text-[#FCEE0A]" /> Open Neural Notes
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onRunQuickTerminalCmd?.('clear');
                    onUpdateDesktop?.({ contextMenu: { open: false, x: 0, y: 0 } });
                  }}
                  className="w-full text-left px-2 py-1 text-slate-200 hover:bg-[#00F0FF]/20 hover:text-[#00F0FF] flex items-center gap-1.5 rounded-sm"
                >
                  <Trash2 className="w-3 h-3 text-[#FF2A85]" /> Purge Terminal Buffer
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onUpdateDesktop?.({ contextMenu: { open: false, x: 0, y: 0 } });
                  }}
                  className="w-full text-left px-2 py-1 text-slate-400 hover:bg-slate-800 flex items-center gap-1.5 rounded-sm"
                >
                  <RefreshCw className="w-3 h-3" /> Dismiss Menu
                </button>
              </div>
            )}
          </div>
        )}

        {/* Hardware Wireless Mouse Cursor Overlay */}
        <div
          data-testid="remote-cursor-reticle"
          style={{
            left: `${cursorPercentX}%`,
            top: `${cursorPercentY}%`,
          }}
          className="absolute z-40 pointer-events-none -translate-x-1/2 -translate-y-1/2 transition-[left,top] duration-75 ease-out"
        >
          {/* Outer target ring */}
          <div
            className={`relative flex items-center justify-center transition-transform duration-100 ${
              cursor.buttonState !== 'none' ? 'scale-125' : 'scale-100'
            }`}
          >
            <div className="w-6 h-6 rounded-full border border-[#00F0FF] bg-[#00F0FF]/10 shadow-[0_0_12px_#00F0FF]" />
            {/* Precision center pointer */}
            <div className="absolute w-2 h-2 rounded-full bg-[#FCEE0A] shadow-[0_0_8px_#FCEE0A]" />
            {/* Crosshair ticks */}
            <div className="absolute w-8 h-[1px] bg-[#00F0FF]/70" />
            <div className="absolute h-8 w-[1px] bg-[#00F0FF]/70" />
          </div>
          {!compact && !desktop.contextMenu.open && (
            <div className="mt-1 px-1.5 py-0.5 rounded bg-[#07090E]/90 border border-[#00F0FF]/50 text-[9px] font-mono text-[#00F0FF] whitespace-nowrap tabular-nums">
              {cursor.x},{cursor.y}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
