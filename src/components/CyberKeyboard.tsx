import React, { useState } from 'react';
import {
  Send,
  CornerDownLeft,
  Delete,
  Space,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Mic,
  Hash,
  Keyboard as KeyboardIcon,
} from 'lucide-react';
import { KeyModifiers } from '../utils/mouseEngine';
import { cyberAudio } from '../utils/cyberAudio';

interface CyberKeyboardProps {
  modifiers: KeyModifiers;
  onToggleModifier: (mod: keyof KeyModifiers) => void;
  onKeyPress: (key: string) => void;
  onSendTextStream: (text: string) => void;
  onExecuteShortcut: (combo: string) => void;
  lastKey: string;
  compact?: boolean;
}

const KEY_ROWS = [
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';'],
  ['z', 'x', 'c', 'v', 'b', 'n', 'm', ',', '.', '/'],
];

const FUNCTION_KEYS = [
  'F1',
  'F2',
  'F3',
  'F4',
  'F5',
  'F6',
  'F7',
  'F8',
  'F9',
  'F10',
  'F11',
  'F12',
];

const QUICK_MACROS = [
  { id: 'CTRL+C', label: 'Copy (Ctrl+C)', color: 'text-[#00F0FF] border-[#00F0FF]/40' },
  { id: 'CTRL+V', label: 'Paste (Ctrl+V)', color: 'text-[#00F0FF] border-[#00F0FF]/40' },
  { id: 'CTRL+Z', label: 'Undo (Ctrl+Z)', color: 'text-slate-200 border-slate-700' },
  { id: 'CTRL+A', label: 'Select All', color: 'text-slate-200 border-slate-700' },
  { id: 'WIN+D', label: 'Desktop (Win+D)', color: 'text-[#FCEE0A] border-[#FCEE0A]/40' },
  { id: 'ALT+TAB', label: 'Switch (Alt+Tab)', color: 'text-[#FCEE0A] border-[#FCEE0A]/40' },
  { id: 'TASK_MGR', label: 'Task Mgr', color: 'text-[#00FF66] border-[#00FF66]/40' },
  { id: 'WIN+L', label: 'Lock Rig', color: 'text-[#FF0055] border-[#FF0055]/40' },
  { id: 'SNIP', label: 'Snip Screen', color: 'text-[#00F0FF] border-[#00F0FF]/40' },
  { id: 'ALT+F4', label: 'Kill (Alt+F4)', color: 'text-[#FF0055] border-[#FF0055]/40' },
];

export const CyberKeyboard: React.FC<CyberKeyboardProps> = ({
  modifiers,
  onToggleModifier,
  onKeyPress,
  onSendTextStream,
  onExecuteShortcut,
  lastKey,
  compact = false,
}) => {
  const [quickText, setQuickText] = useState('');
  const [capsLock, setCapsLock] = useState(false);
  const [showNumpad, setShowNumpad] = useState(false);
  const [listeningVoice, setListeningVoice] = useState(false);

  const handleQuickSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickText.trim()) return;
    cyberAudio.playClickChirp('key');
    onSendTextStream(quickText);
    setQuickText('');
  };

  const handleVoiceInput = () => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;

    if (!SpeechRec) {
      // Fallback simulated voice dictation phrase if browser speech API unavailable
      const sample = 'status';
      setQuickText(sample);
      onSendTextStream(sample);
      return;
    }

    try {
      setListeningVoice(true);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const recognition = new (SpeechRec as any)();
      recognition.lang = 'en-US';
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      recognition.onresult = (event: any) => {
        const transcript = event.results?.[0]?.[0]?.transcript || '';
        if (transcript) {
          setQuickText(transcript);
          onSendTextStream(transcript);
        }
        setListeningVoice(false);
      };
      recognition.onerror = () => setListeningVoice(false);
      recognition.onend = () => setListeningVoice(false);
      recognition.start();
    } catch {
      setListeningVoice(false);
    }
  };

  const triggerKey = (k: string) => {
    cyberAudio.playClickChirp('key');
    onKeyPress(k);
  };

  return (
    <div
      data-testid="cyber-keyboard-deck"
      className="bg-[#0B1220] border border-[#00F0FF]/35 rounded-xl p-3 space-y-2.5 shadow-[0_0_25px_rgba(0,240,255,0.06)]"
    >
      {/* Direct utf8text Injector Bar + Voice Dictation + Numpad Switch */}
      <form onSubmit={handleQuickSubmit} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
        <div className="relative flex-1 min-w-[180px]">
          <input
            type="text"
            value={quickText}
            onChange={(e) => setQuickText(e.target.value)}
            placeholder="utf8text injector: Type text or command (status, matrix)..."
            aria-label="Stream text to host PC"
            className="w-full h-10 pl-3 pr-24 bg-[#05080F] border border-slate-700 focus:border-[#00F0FF] rounded-lg text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none"
          />
          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] font-mono text-[#00F0FF] pointer-events-none tabular-nums">
            {lastKey || 'READY'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleVoiceInput}
            aria-label="Voice Dictation to PC"
            className={`h-10 px-3 rounded-lg border font-mono text-xs flex items-center gap-1 cursor-pointer whitespace-nowrap ${
              listeningVoice
                ? 'bg-[#FF0055] text-white border-[#FF0055]'
                : 'bg-[#05080F] text-[#00F0FF] border-[#00F0FF]/40 hover:bg-[#00F0FF]/15'
            }`}
          >
            <Mic className="w-3.5 h-3.5" />
            <span>{listeningVoice ? 'Listening' : 'Voice'}</span>
          </button>

          <button
            type="submit"
            className="h-10 px-3.5 bg-[#00F0FF] hover:bg-[#00F0FF]/90 text-[#05080F] font-display font-bold text-xs rounded-lg flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send Text</span>
          </button>

          <button
            type="button"
            onClick={() => setShowNumpad((p) => !p)}
            className={`h-10 px-3 rounded-lg border font-mono text-xs flex items-center gap-1 cursor-pointer whitespace-nowrap ${
              showNumpad
                ? 'bg-[#FCEE0A] text-[#05080F] border-[#FCEE0A] font-bold'
                : 'bg-[#05080F] text-[#FCEE0A] border-[#FCEE0A]/40'
            }`}
          >
            {showNumpad ? <KeyboardIcon className="w-3.5 h-3.5" /> : <Hash className="w-3.5 h-3.5" />}
            <span>{showNumpad ? 'QWERTY' : 'Numpad'}</span>
          </button>
        </div>
      </form>

      {/* Quick-Fire 1-Touch Macro Strip */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
        {QUICK_MACROS.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => {
              cyberAudio.playClickChirp('key');
              onExecuteShortcut(m.id);
            }}
            className={`min-h-[34px] px-2.5 py-1 rounded-lg bg-[#05080F] hover:bg-slate-900 border text-[11px] font-mono whitespace-nowrap shrink-0 cursor-pointer ${m.color}`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {/* Dedicated F1–F12 Function Strip */}
      {!compact && (
        <div className="grid grid-cols-6 sm:grid-cols-12 gap-1">
          {FUNCTION_KEYS.map((fnKey) => (
            <button
              key={fnKey}
              type="button"
              onClick={() => triggerKey(fnKey)}
              className="min-h-[32px] rounded bg-[#05080F] hover:bg-[#00F0FF]/20 border border-slate-800 text-[10px] font-mono text-slate-300 hover:text-[#00F0FF] cursor-pointer"
            >
              {fnKey}
            </button>
          ))}
        </div>
      )}

      {/* Modifier & System Row (ESC, TAB, CAPS, CTRL, ALT, SHIFT, WIN, DEL, PRTSCN) */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
        <button
          type="button"
          onClick={() => triggerKey('Escape')}
          className="min-h-[36px] px-2.5 rounded bg-[#05080F] hover:bg-[#FF0055]/20 border border-[#FF0055]/50 text-[11px] font-mono text-[#FF0055] font-bold whitespace-nowrap shrink-0 cursor-pointer"
        >
          ESC
        </button>
        <button
          type="button"
          onClick={() => triggerKey('Tab')}
          className="min-h-[36px] px-2.5 rounded bg-[#05080F] hover:bg-slate-800 border border-slate-700 text-[11px] font-mono text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
        >
          TAB
        </button>
        <button
          type="button"
          onClick={() => {
            cyberAudio.playClickChirp('key');
            setCapsLock((p) => !p);
          }}
          className={`min-h-[36px] px-2.5 rounded border text-[11px] font-mono font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
            capsLock
              ? 'bg-[#FCEE0A] text-[#05080F] border-[#FCEE0A]'
              : 'bg-[#05080F] text-slate-300 border-slate-700'
          }`}
        >
          CAPS
        </button>

        {(
          [
            { id: 'ctrl', label: 'CTRL' },
            { id: 'alt', label: 'ALT' },
            { id: 'shift', label: 'SHIFT' },
            { id: 'meta', label: 'WIN' },
          ] as const
        ).map((mod) => {
          const active = modifiers[mod.id];
          return (
            <button
              key={mod.id}
              type="button"
              onClick={() => {
                cyberAudio.playClickChirp('key');
                onToggleModifier(mod.id);
              }}
              className={`min-h-[36px] px-2.5 rounded border text-[11px] font-mono font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-[#00F0FF] text-[#05080F] border-[#00F0FF]'
                  : 'bg-[#05080F] text-slate-300 border-slate-700 hover:border-[#00F0FF]/40'
              }`}
            >
              {mod.label}
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => triggerKey('DELETE')}
          className="min-h-[36px] px-2.5 rounded bg-[#05080F] hover:bg-slate-800 border border-slate-700 text-[11px] font-mono text-slate-300 whitespace-nowrap shrink-0 cursor-pointer"
        >
          DEL
        </button>
        <button
          type="button"
          onClick={() => triggerKey('PRTSCN')}
          className="min-h-[36px] px-2.5 rounded bg-[#05080F] hover:bg-slate-800 border border-slate-700 text-[11px] font-mono text-slate-300 whitespace-nowrap shrink-0 cursor-pointer"
        >
          PRTSCN
        </button>
      </div>

      {/* Main Key Matrix OR Navigation + Numpad Cluster */}
      {showNumpad ? (
        <div className="grid grid-cols-12 gap-2 pt-1">
          {/* Navigation Island (6 cols) */}
          <div className="col-span-6 grid grid-cols-3 gap-1.5">
            {['INS', 'HOME', 'PGUP', 'DEL', 'END', 'PGDN'].map((navKey) => (
              <button
                key={navKey}
                type="button"
                onClick={() => triggerKey(navKey)}
                className="min-h-[42px] rounded-lg bg-[#05080F] hover:bg-[#00F0FF]/20 border border-slate-800 text-xs font-mono text-[#00F0FF] cursor-pointer"
              >
                {navKey}
              </button>
            ))}
          </div>

          {/* Numpad Cluster (6 cols) */}
          <div className="col-span-6 grid grid-cols-4 gap-1.5">
            {['7', '8', '9', '/', '4', '5', '6', '*', '1', '2', '3', '-', '0', '.', 'Enter', '+'].map(
              (numKey) => (
                <button
                  key={numKey}
                  type="button"
                  onClick={() => triggerKey(numKey)}
                  className="min-h-[40px] rounded-lg bg-[#05080F] hover:bg-[#FCEE0A]/20 border border-slate-800 text-xs font-mono text-white cursor-pointer"
                >
                  {numKey === 'Enter' ? 'ENT' : numKey}
                </button>
              )
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          {KEY_ROWS.map((row, rIdx) => (
            <div key={rIdx} className="grid grid-cols-10 gap-1 sm:gap-1.5">
              {row.map((char) => {
                const isUpper = modifiers.shift || capsLock;
                const displayChar = isUpper ? char.toUpperCase() : char;
                return (
                  <button
                    key={char}
                    type="button"
                    onClick={() => triggerKey(displayChar)}
                    className={`${
                      compact ? 'min-h-[38px]' : 'min-h-[42px]'
                    } rounded bg-[#05080F] hover:bg-[#00F0FF]/20 active:bg-[#00F0FF] active:text-[#05080F] border border-slate-800 hover:border-[#00F0FF]/50 font-mono text-xs sm:text-sm font-medium text-slate-100 transition-colors flex items-center justify-center cursor-pointer`}
                  >
                    {displayChar}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {/* Bottom Spacebar, Backspace, Enter & Arrow Cluster Row */}
      <div className="grid grid-cols-12 gap-1 sm:gap-1.5 pt-0.5">
        <button
          type="button"
          onClick={() => triggerKey('Backspace')}
          aria-label="Backspace"
          className="col-span-2 min-h-[42px] rounded bg-[#05080F] hover:bg-[#FF0055]/20 border border-[#FF0055]/40 text-[#FF0055] font-mono text-xs flex items-center justify-center gap-1 cursor-pointer"
        >
          <Delete className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">BACK</span>
        </button>

        <button
          type="button"
          onClick={() => triggerKey(' ')}
          aria-label="Spacebar"
          className="col-span-5 min-h-[42px] rounded bg-[#05080F] hover:bg-[#00F0FF]/20 border border-[#00F0FF]/35 text-[#00F0FF] font-mono text-xs flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Space className="w-4 h-4" />
          <span>SPACEBAR</span>
        </button>

        <button
          type="button"
          onClick={() => triggerKey('Enter')}
          aria-label="Enter Key"
          className="col-span-2 min-h-[42px] rounded bg-[#FCEE0A]/15 hover:bg-[#FCEE0A]/30 border border-[#FCEE0A]/50 text-[#FCEE0A] font-mono text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
        >
          <CornerDownLeft className="w-3.5 h-3.5" />
          <span>RTN</span>
        </button>

        <div className="col-span-3 grid grid-cols-4 gap-1">
          <button
            type="button"
            onClick={() => triggerKey('ArrowLeft')}
            aria-label="Arrow Left"
            className="min-h-[42px] rounded bg-[#05080F] hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center justify-center cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => triggerKey('ArrowUp')}
            aria-label="Arrow Up"
            className="min-h-[42px] rounded bg-[#05080F] hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center justify-center cursor-pointer"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => triggerKey('ArrowDown')}
            aria-label="Arrow Down"
            className="min-h-[42px] rounded bg-[#05080F] hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center justify-center cursor-pointer"
          >
            <ArrowDown className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => triggerKey('ArrowRight')}
            aria-label="Arrow Right"
            className="min-h-[42px] rounded bg-[#05080F] hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center justify-center cursor-pointer"
          >
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
