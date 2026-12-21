import React, { useEffect, useState, useRef } from 'react';
import {
  Activity,
  ClipboardCopy,
  ClipboardPaste,
  Download,
  FileUp,
  Layers,
  Plus,
  RefreshCw,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  CustomMacroButton,
  DEFAULT_COMMAND_DECK,
  formatBytes,
  sanitizeFilename,
  validateMacroButton,
} from '../utils/astraEngine';
import { WebRtcLiveStats } from '../utils/webrtcClient';
import { cyberAudio } from '../utils/cyberAudio';

export interface ReceivedFileItem {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  dataBase64: string;
  senderName: string;
  sentAt: number;
}

interface HostTelemetry {
  hostname: string;
  platform: string;
  release: string;
  arch: string;
  nodeVersion: string;
  cpuCount: number;
  cpuModel: string;
  loadAvg: number[];
  memory: {
    totalBytes: number;
    usedBytes: number;
    freeBytes: number;
    usedPercent: number;
  };
  uptimeSeconds: number;
  lanBridgeEnabled: boolean;
  gpuTelemetryAvailable: boolean;
  gpuNote: string;
}

interface CommandDeckTransferViewProps {
  wsRttMs: number | null;
  transportLabel: string;
  webrtcStats: WebRtcLiveStats | null;
  syncedClipboard: string;
  receivedFiles: ReceivedFileItem[];
  onPushClipboard: (text: string) => void;
  onSendFile: (file: { name: string; mimeType: string; dataBase64: string }) => void;
  onExecuteMacro: (macro: CustomMacroButton) => void;
}

const MACRO_STORAGE_KEY = 'cyberlink_command_deck_v1';

export const CommandDeckTransferView: React.FC<CommandDeckTransferViewProps> = ({
  wsRttMs,
  transportLabel,
  webrtcStats,
  syncedClipboard,
  receivedFiles,
  onPushClipboard,
  onSendFile,
  onExecuteMacro,
}) => {
  const [macros, setMacros] = useState<CustomMacroButton[]>(() => {
    try {
      const raw = localStorage.getItem(MACRO_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // Fallback to defaults
    }
    return DEFAULT_COMMAND_DECK;
  });

  const [addingMacro, setAddingMacro] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newType, setNewType] = useState<CustomMacroButton['commandType']>('shortcut');
  const [newPayload, setNewPayload] = useState('');
  const [newAccent, setNewAccent] = useState<CustomMacroButton['accent']>('cyan');

  const [clipInput, setClipInput] = useState('');
  const [clipNotice, setClipNotice] = useState('');
  const [fileNotice, setFileNotice] = useState('');
  const [telemetry, setTelemetry] = useState<HostTelemetry | null>(null);
  const [telemetryError, setTelemetryError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(MACRO_STORAGE_KEY, JSON.stringify(macros));
    } catch {
      // Ignore quota errors
    }
  }, [macros]);

  useEffect(() => {
    if (syncedClipboard) {
      setClipInput(syncedClipboard);
      setClipNotice('Updated from connected device.');
    }
  }, [syncedClipboard]);

  const loadTelemetry = async () => {
    try {
      const res = await fetch('/api/system/telemetry');
      if (!res.ok) throw new Error('Telemetry request failed');
      const data = await res.json();
      setTelemetry(data);
      setTelemetryError(null);
    } catch {
      setTelemetryError('Host telemetry unavailable right now.');
    }
  };

  useEffect(() => {
    loadTelemetry();
  }, []);

  const handleAddMacro = (e: React.FormEvent) => {
    e.preventDefault();
    const created = validateMacroButton({
      label: newLabel,
      commandType: newType,
      payload: newPayload,
      accent: newAccent,
    });
    if (!created) return;
    cyberAudio.playClickChirp('key');
    setMacros((prev) => [...prev, created]);
    setNewLabel('');
    setNewPayload('');
    setAddingMacro(false);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setFileNotice('File exceeds the 2 MB room transfer limit.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      onSendFile({
        name: sanitizeFilename(file.name),
        mimeType: file.type || 'application/octet-stream',
        dataBase64: base64,
      });
      setFileNotice(`Sent ${file.name} (${formatBytes(file.size)}).`);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const accentClasses: Record<CustomMacroButton['accent'], string> = {
    cyan: 'border-[#00F0FF]/40 text-[#00F0FF] hover:bg-[#00F0FF]/10',
    amber: 'border-[#F5A524]/40 text-[#F5A524] hover:bg-[#F5A524]/10',
    crimson: 'border-[#FF3366]/40 text-[#FF3366] hover:bg-[#FF3366]/10',
    emerald: 'border-[#10B981]/40 text-[#10B981] hover:bg-[#10B981]/10',
  };

  return (
    <div data-testid="command-deck-view" className="space-y-4">
      {/* Custom Command Deck (Stream Deck-style) */}
      <div className="obsidian-surface border rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h3 className="text-sm font-display font-bold text-white flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-[#00F0FF]" />
              <span>Custom Command Deck</span>
            </h3>
            <p className="text-xs text-slate-400">
              Saved locally in your browser. Click any tile to dispatch its command.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setAddingMacro((p) => !p)}
            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#00F0FF] text-[#05080F] font-display font-bold text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{addingMacro ? 'Cancel' : 'Add Tile'}</span>
          </button>
        </div>

        {addingMacro && (
          <form
            onSubmit={handleAddMacro}
            className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-3 rounded-lg bg-black/40 border border-slate-800"
          >
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="Button label"
              aria-label="Macro label"
              className="sm:col-span-3 h-9 px-3 rounded-lg bg-[#05080F] border border-slate-700 text-xs text-white"
            />
            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value as CustomMacroButton['commandType'])}
              aria-label="Macro command type"
              className="sm:col-span-2 h-9 px-2 rounded-lg bg-[#05080F] border border-slate-700 text-xs text-white"
            >
              <option value="shortcut">Shortcut</option>
              <option value="text">Text</option>
              <option value="media">Media</option>
              <option value="browser">Browser</option>
            </select>
            <input
              type="text"
              value={newPayload}
              onChange={(e) => setNewPayload(e.target.value)}
              placeholder="e.g. CTRL+C or play"
              aria-label="Macro payload"
              className="sm:col-span-3 h-9 px-3 rounded-lg bg-[#05080F] border border-slate-700 text-xs font-mono text-white"
            />
            <select
              value={newAccent}
              onChange={(e) => setNewAccent(e.target.value as CustomMacroButton['accent'])}
              aria-label="Macro accent color"
              className="sm:col-span-2 h-9 px-2 rounded-lg bg-[#05080F] border border-slate-700 text-xs text-white"
            >
              <option value="cyan">Cyan</option>
              <option value="emerald">Green</option>
              <option value="amber">Amber</option>
              <option value="crimson">Crimson</option>
            </select>
            <button
              type="submit"
              className="sm:col-span-2 h-9 rounded-lg bg-[#10B981] text-[#05080F] font-display font-bold text-xs cursor-pointer"
            >
              Save Tile
            </button>
          </form>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {macros.map((macro) => (
            <div key={macro.id} className="relative group">
              <button
                type="button"
                onClick={() => {
                  cyberAudio.playClickChirp('key');
                  onExecuteMacro(macro);
                }}
                className={`w-full min-h-[60px] px-3 py-2 rounded-xl bg-black/35 border text-left transition-colors cursor-pointer flex flex-col justify-between ${accentClasses[macro.accent]}`}
              >
                <div className="flex items-center justify-between gap-1 w-full">
                  <Zap className="w-3.5 h-3.5 shrink-0" />
                  <span className="text-[10px] font-mono text-slate-400">
                    {macro.commandType}
                  </span>
                </div>
                <span className="text-xs font-display font-semibold truncate text-white">
                  {macro.label}
                </span>
              </button>
              <button
                type="button"
                aria-label={`Delete ${macro.label}`}
                onClick={() => setMacros((prev) => prev.filter((m) => m.id !== macro.id))}
                className="absolute top-1.5 right-1.5 p-1 rounded bg-black/80 text-slate-400 hover:text-[#FF3366] opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Authorized Clipboard Sync & File Transfer */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        <div className="obsidian-surface border rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-display font-bold text-white">Clipboard Sync</h3>
            <span className="text-[11px] font-mono text-slate-400">Scope: clipboard</span>
          </div>
          <textarea
            value={clipInput}
            onChange={(e) => setClipInput(e.target.value)}
            rows={3}
            placeholder="Paste text to sync with paired devices..."
            aria-label="Clipboard sync text"
            className="w-full p-2.5 rounded-lg bg-black/40 border border-slate-800 text-xs font-mono text-slate-100 focus:border-[#00F0FF] focus:outline-none"
          />
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => {
                if (!clipInput) return;
                onPushClipboard(clipInput);
                setClipNotice('Synced to room.');
              }}
              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#00F0FF] text-[#05080F] font-display font-bold text-xs flex items-center gap-1.5 cursor-pointer"
            >
              <ClipboardCopy className="w-3.5 h-3.5" />
              <span>Push Clipboard</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  const text = await navigator.clipboard.readText();
                  setClipInput(text);
                  setClipNotice('Read from local clipboard.');
                } catch {
                  setClipNotice('Browser clipboard read blocked; paste manually.');
                }
              }}
              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-black/40 border border-slate-700 text-xs font-mono text-slate-200 flex items-center gap-1.5 cursor-pointer"
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              <span>Paste Local</span>
            </button>
          </div>
          {clipNotice && <p className="text-[11px] text-slate-400 font-mono">{clipNotice}</p>}
        </div>

        <div className="obsidian-surface border rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-display font-bold text-white">File Transfer</h3>
            <span className="text-[11px] font-mono text-slate-400">Max 2 MB · In-Memory</span>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-black/40 hover:bg-[#00F0FF]/10 border border-dashed border-[#00F0FF]/40 text-xs font-mono text-[#00F0FF] flex items-center justify-center gap-2 cursor-pointer"
          >
            <FileUp className="w-4 h-4" />
            <span>Select File to Send to Room</span>
          </button>
          {fileNotice && <p className="text-[11px] text-slate-400 font-mono">{fileNotice}</p>}
          <div className="space-y-1.5 max-h-28 overflow-y-auto">
            {receivedFiles.length === 0 ? (
              <p className="text-xs text-slate-500">No files received in this session yet.</p>
            ) : (
              receivedFiles.map((f) => (
                <div
                  key={f.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-black/35 border border-slate-800 text-xs font-mono"
                >
                  <span className="truncate text-slate-200">{f.name}</span>
                  <span className="text-slate-400 shrink-0">{formatBytes(f.size)}</span>
                  <a
                    href={`data:${encodeURIComponent(f.mimeType)};base64,${f.dataBase64}`}
                    download={f.name}
                    className="text-[#00F0FF] flex items-center gap-1 shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Save</span>
                  </a>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Real Host & Connection Telemetry (No Fabricated Benchmarks) */}
      <div className="obsidian-surface border rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-sm font-display font-bold text-white flex items-center gap-1.5">
            <Activity className="w-4 h-4 text-[#10B981]" />
            <span>Measured System & Link Telemetry</span>
          </h3>
          <button
            type="button"
            onClick={loadTelemetry}
            className="px-2.5 py-1 rounded-lg bg-black/40 border border-slate-700 text-xs font-mono text-slate-300 flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Refresh</span>
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
          <div>
            <div className="text-slate-400">Active Transport</div>
            <div className="text-[#00F0FF] font-semibold mt-0.5">{transportLabel}</div>
          </div>
          <div>
            <div className="text-slate-400">Measured WS RTT</div>
            <div className="text-white font-semibold mt-0.5">
              {wsRttMs !== null ? `${wsRttMs} ms` : 'Measuring...'}
            </div>
          </div>
          <div>
            <div className="text-slate-400">WebRTC Stream</div>
            <div className="text-white font-semibold mt-0.5">
              {webrtcStats?.fps !== null && webrtcStats?.fps !== undefined
                ? `${webrtcStats.width}×${webrtcStats.height} @ ${webrtcStats.fps} fps`
                : 'No peer stream'}
            </div>
          </div>
          <div>
            <div className="text-slate-400">Host RAM Used</div>
            <div className="text-white font-semibold mt-0.5">
              {telemetry ? `${telemetry.memory.usedPercent}%` : '—'}
            </div>
          </div>
        </div>

        {telemetry && (
          <div className="pt-2 border-t border-slate-800/80 text-[11px] font-mono text-slate-400 flex flex-wrap gap-x-3 gap-y-1">
            <span>Host: {telemetry.hostname}</span>
            <span>·</span>
            <span>
              OS: {telemetry.platform} {telemetry.release} ({telemetry.arch})
            </span>
            <span>·</span>
            <span>CPUs: {telemetry.cpuCount}</span>
            <span>·</span>
            <span>Load: {telemetry.loadAvg.join(' / ')}</span>
            <span>·</span>
            <span>LAN Bridge: {telemetry.lanBridgeEnabled ? 'Enabled' : 'Disabled'}</span>
          </div>
        )}
        {telemetry && !telemetry.gpuTelemetryAvailable && (
          <p className="text-[11px] text-slate-500">{telemetry.gpuNote}</p>
        )}
        {telemetryError && <p className="text-xs text-[#FF3366]">{telemetryError}</p>}
      </div>
    </div>
  );
};
