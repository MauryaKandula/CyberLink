import React, { useEffect, useRef, useState } from 'react';
import { Keyboard, X } from 'lucide-react';
import type { ICyberLinkSession } from '../net/types';
import { playUiFeedback } from '../utils/feedback';

interface KeyboardOverlayProps {
  session: ICyberLinkSession;
  onClose: () => void;
}

const MODIFIERS = [
  { id: 'ctrl', label: 'Ctrl', code: 'ControlLeft' },
  { id: 'alt', label: 'Alt', code: 'AltLeft' },
  { id: 'shift', label: 'Shift', code: 'ShiftLeft' },
  { id: 'win', label: 'Win', code: 'MetaLeft' },
] as const;

const SPECIAL_KEYS = [
  { label: 'Esc', code: 'Escape' },
  { label: 'Tab', code: 'Tab' },
  { label: 'Del', code: 'Delete' },
  { label: 'PrtSc', code: 'PrintScreen' },
  { label: '←', code: 'ArrowLeft' },
  { label: '↑', code: 'ArrowUp' },
  { label: '↓', code: 'ArrowDown' },
  { label: '→', code: 'ArrowRight' },
  { label: 'Home', code: 'Home' },
  { label: 'End', code: 'End' },
  { label: 'PgUp', code: 'PageUp' },
  { label: 'PgDn', code: 'PageDown' },
] as const;

const F_KEYS = Array.from({ length: 12 }, (_, i) => ({
  label: `F${i + 1}`,
  code: `F${i + 1}`,
}));

export function KeyboardOverlay({ session, onClose }: KeyboardOverlayProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [activeMods, setActiveMods] = useState<string[]>([]);
  const [showFn, setShowFn] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 60);
    return () => {
      window.clearTimeout(t);
      session.releaseAll();
    };
  }, [session]);

  const releaseStickyMods = () => {
    if (activeMods.length === 0) return;
    for (const code of activeMods) {
      session.key(code, false);
    }
    setActiveMods([]);
  };

  const toggleModifier = (code: string) => {
    playUiFeedback('key');
    setActiveMods((prev) => {
      const exists = prev.includes(code);
      session.key(code, !exists);
      return exists ? prev.filter((c) => c !== code) : [...prev, code];
    });
    inputRef.current?.focus();
  };

  const handleSpecialKey = (code: string) => {
    playUiFeedback('key');
    session.tapKey(code);
    releaseStickyMods();
    inputRef.current?.focus();
  };

  const handleInput = (e: React.FormEvent<HTMLInputElement>) => {
    const val = e.currentTarget.value;
    if (!val) return;
    e.currentTarget.value = '';
    playUiFeedback('key');
    if (activeMods.length > 0 && val.length === 1 && /^[a-zA-Z0-9]$/.test(val)) {
      const code = /^[0-9]$/.test(val) ? `Digit${val}` : `Key${val.toUpperCase()}`;
      session.tapKey(code);
      releaseStickyMods();
    } else {
      session.text(val);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      e.preventDefault();
      playUiFeedback('key');
      session.tapKey('Backspace');
      releaseStickyMods();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      playUiFeedback('key');
      session.tapKey('Enter');
      releaseStickyMods();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      playUiFeedback('key');
      session.tapKey('Tab');
      releaseStickyMods();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      playUiFeedback('key');
      session.tapKey('Escape');
      releaseStickyMods();
    } else if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      playUiFeedback('key');
      session.tapKey(e.key);
      releaseStickyMods();
    }
  };

  return (
    <div
      className="fixed inset-x-0 bottom-0 z-40 cl-glass rounded-t-2xl border-t border-[var(--cl-border)] p-3 pb-safe"
      onPointerDown={(e) => e.stopPropagation()}
    >
      {/* Hidden input to drive OS soft keyboard */}
      <input
        ref={inputRef}
        type="text"
        autoCapitalize="none"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        aria-label="Remote keyboard input"
        onInput={handleInput}
        onKeyDown={handleKeyDown}
        className="sr-only"
      />

      <div className="flex items-center justify-between gap-2 mb-2.5">
        <button
          type="button"
          onClick={() => {
            playUiFeedback('click');
            inputRef.current?.focus();
          }}
          className="cl-btn flex items-center gap-2 px-3 min-h-[40px] rounded-lg bg-[var(--cl-surface-elevated)] border border-[var(--cl-hairline)] text-xs font-medium text-[var(--cl-text)]"
        >
          <Keyboard className="w-4 h-4 text-[var(--cl-accent)]" />
          <span>Show OS Keyboard</span>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              playUiFeedback('click');
              setShowFn((v) => !v);
            }}
            className={`cl-btn px-3 min-h-[40px] rounded-lg border text-xs font-mono ${
              showFn
                ? 'border-[var(--cl-accent)] bg-[var(--cl-accent-dim)] text-[var(--cl-accent)]'
                : 'border-[var(--cl-hairline)] bg-[var(--cl-surface-elevated)] text-[var(--cl-text-muted)]'
            }`}
          >
            F1–F12
          </button>
          <button
            type="button"
            aria-label="Close keyboard"
            onClick={() => {
              playUiFeedback('click');
              onClose();
            }}
            className="cl-btn w-10 h-10 rounded-lg bg-[var(--cl-surface-elevated)] border border-[var(--cl-hairline)] flex items-center justify-center text-[var(--cl-text-muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Sticky Modifiers */}
      <div className="grid grid-cols-4 gap-1.5 mb-2">
        {MODIFIERS.map((m) => {
          const active = activeMods.includes(m.code);
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => toggleModifier(m.code)}
              className={`cl-btn min-h-[44px] rounded-lg border text-xs font-semibold tracking-wide ${
                active
                  ? 'border-[var(--cl-accent)] bg-[var(--cl-accent)] text-[var(--cl-accent-contrast)]'
                  : 'border-[var(--cl-hairline)] bg-[var(--cl-surface-elevated)] text-[var(--cl-text)]'
              }`}
            >
              {m.label}
            </button>
          );
        })}
      </div>

      {/* Special Keys */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
        {SPECIAL_KEYS.map((k) => (
          <button
            key={k.code}
            type="button"
            onClick={() => handleSpecialKey(k.code)}
            className="cl-btn shrink-0 px-3 min-h-[44px] rounded-lg bg-[var(--cl-surface-elevated)] border border-[var(--cl-hairline)] text-xs font-mono text-[var(--cl-text)]"
          >
            {k.label}
          </button>
        ))}
      </div>

      {/* F1-F12 Row */}
      {showFn && (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1.5">
          {F_KEYS.map((k) => (
            <button
              key={k.code}
              type="button"
              onClick={() => handleSpecialKey(k.code)}
              className="cl-btn shrink-0 px-3 min-h-[44px] rounded-lg bg-[var(--cl-surface-elevated)] border border-[var(--cl-hairline)] text-xs font-mono text-[var(--cl-text)]"
            >
              {k.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
