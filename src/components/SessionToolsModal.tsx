import React, { useState } from 'react';
import {
  Clipboard,
  Copy,
  FileUp,
  Monitor,
  Power,
  Send,
  Sliders,
  X,
} from 'lucide-react';
import {
  STREAM_PROFILES,
  type MonitorInfo,
  type Permission,
  type PowerAction,
  type StreamProfileId,
} from '../../shared/protocol';
import type { ICyberLinkSession, SessionEvents } from '../net/types';
import { playUiFeedback } from '../utils/feedback';

interface SessionToolsModalProps {
  session: ICyberLinkSession;
  section: 'monitors' | 'profile' | 'tools';
  monitors: MonitorInfo[];
  activeMonitor: string;
  activeProfile: StreamProfileId;
  perms: Permission[];
  powerCaps: PowerAction[];
  filesSupported: boolean;
  maxFileBytes: number;
  hostClipboard: string | null;
  fileProgress: SessionEvents['fileProgress'] | null;
  onClose: () => void;
}

export function SessionToolsModal({
  session,
  section,
  monitors,
  activeMonitor,
  activeProfile,
  perms,
  powerCaps,
  filesSupported,
  maxFileBytes,
  hostClipboard,
  fileProgress,
  onClose,
}: SessionToolsModalProps) {
  const [pasteText, setPasteText] = useState('');
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [confirmPower, setConfirmPower] = useState<PowerAction | null>(null);
  const [copiedHostClip, setCopiedHostClip] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  const canView = perms.includes('view');
  const canClipboard = perms.includes('clipboard');
  const canFiles = filesSupported && perms.includes('files');
  const allowedPower = perms.includes('power') ? powerCaps : [];

  const handleSendLocalClipboard = async () => {
    playUiFeedback('click');
    if (navigator.clipboard?.readText) {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          session.setClipboard(text);
          return;
        }
      } catch {
        // Fallback to manual paste dialog
      }
    }
    setShowPasteBox(true);
  };

  const handleCopyHostClip = async () => {
    if (!hostClipboard) return;
    playUiFeedback('click');
    try {
      await navigator.clipboard?.writeText(hostClipboard);
      setCopiedHostClip(true);
      setTimeout(() => setCopiedHostClip(false), 1500);
    } catch {
      // Ignore
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileError(null);
    if (maxFileBytes > 0 && file.size > maxFileBytes) {
      setFileError(`File exceeds host limit (${Math.round(maxFileBytes / (1024 * 1024))} MB).`);
      return;
    }
    try {
      await session.sendFile(file);
    } catch (err) {
      setFileError(err instanceof Error ? err.message : 'File transfer failed.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 bg-black/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="cl-glass w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border border-[var(--cl-border)] p-5 pb-safe max-h-[80dvh] overflow-y-auto"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <span className="cl-label-caps">
            {section === 'monitors'
              ? 'Display Monitor'
              : section === 'profile'
                ? 'Stream Quality'
                : 'Session Tools'}
          </span>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="cl-btn w-10 h-10 rounded-lg bg-[var(--cl-surface-elevated)] flex items-center justify-center text-[var(--cl-text-muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {section === 'monitors' && (
          <div className="flex flex-col gap-2">
            {!canView || monitors.length === 0 ? (
              <p className="text-sm text-[var(--cl-text-muted)]">
                Monitor switching is unavailable on this host.
              </p>
            ) : (
              monitors.map((m) => {
                const active = m.id === activeMonitor;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      playUiFeedback('click');
                      session.setMonitor(m.id);
                      onClose();
                    }}
                    className={`cl-btn flex items-center justify-between p-3.5 min-h-[52px] rounded-xl border text-left ${
                      active
                        ? 'border-[var(--cl-accent)] bg-[var(--cl-accent-dim)]'
                        : 'border-[var(--cl-hairline)] bg-[var(--cl-surface-elevated)]'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <Monitor className="w-4 h-4 text-[var(--cl-accent)]" />
                      <div>
                        <div className="text-sm font-medium text-[var(--cl-text)]">
                          {m.name} {m.primary ? '(Primary)' : ''}
                        </div>
                        <div className="text-xs font-mono text-[var(--cl-text-muted)]">
                          {m.width}×{m.height} · {m.scale}x
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        )}

        {section === 'profile' && (
          <div className="flex flex-col gap-2">
            {(Object.keys(STREAM_PROFILES) as StreamProfileId[]).map((id) => {
              const p = STREAM_PROFILES[id];
              const active = id === activeProfile;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    playUiFeedback('mode');
                    session.setProfile(id);
                    onClose();
                  }}
                  className={`cl-btn flex items-center justify-between p-3.5 min-h-[52px] rounded-xl border text-left ${
                    active
                      ? 'border-[var(--cl-accent)] bg-[var(--cl-accent-dim)]'
                      : 'border-[var(--cl-hairline)] bg-[var(--cl-surface-elevated)]'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Sliders className="w-4 h-4 text-[var(--cl-accent)]" />
                    <div>
                      <div className="text-sm font-semibold text-[var(--cl-text)]">
                        {p.label}
                      </div>
                      <div className="text-xs font-mono text-[var(--cl-text-muted)]">
                        Up to {p.maxHeight}p · {p.fps} fps · {Math.round(p.maxBitrateKbps / 1000)} Mbps
                      </div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {section === 'tools' && (
          <div className="flex flex-col gap-5">
            {/* Clipboard */}
            <div>
              <p className="cl-label-caps mb-2">Clipboard</p>
              {!canClipboard ? (
                <p className="text-xs text-[var(--cl-text-muted)]">
                  Clipboard sync unavailable on this host.
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={handleSendLocalClipboard}
                    className="cl-btn flex items-center justify-center gap-2 w-full min-h-[44px] rounded-xl bg-[var(--cl-surface-elevated)] border border-[var(--cl-hairline)] text-xs font-semibold text-[var(--cl-text)]"
                  >
                    <Clipboard className="w-4 h-4 text-[var(--cl-accent)]" />
                    <span>Send Local Clipboard to PC</span>
                  </button>

                  {showPasteBox && (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={pasteText}
                        onChange={(e) => setPasteText(e.target.value)}
                        placeholder="Paste text to send…"
                        className="flex-1 min-h-[42px] px-3 rounded-xl bg-[var(--cl-bg)] border border-[var(--cl-hairline)] text-xs text-[var(--cl-text)]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (pasteText) session.setClipboard(pasteText);
                          setPasteText('');
                          setShowPasteBox(false);
                        }}
                        className="cl-btn px-3 min-h-[42px] rounded-xl bg-[var(--cl-accent)] text-[var(--cl-accent-contrast)]"
                      >
                        <Send className="w-4 h-4" />
                      </button>
                    </div>
                  )}

                  {hostClipboard !== null && (
                    <div className="rounded-xl bg-[var(--cl-bg)] border border-[var(--cl-hairline)] p-3 flex items-center justify-between gap-2">
                      <p className="text-xs font-mono text-[var(--cl-text-muted)] truncate">
                        {hostClipboard}
                      </p>
                      <button
                        type="button"
                        onClick={handleCopyHostClip}
                        className="cl-btn shrink-0 flex items-center gap-1 px-2.5 min-h-[34px] rounded-lg bg-[var(--cl-surface-elevated)] text-xs text-[var(--cl-accent)]"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>{copiedHostClip ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* File Transfer */}
            {canFiles && (
              <div>
                <p className="cl-label-caps mb-2">Send File to PC</p>
                <label className="cl-btn flex items-center justify-center gap-2 w-full min-h-[44px] rounded-xl bg-[var(--cl-surface-elevated)] border border-[var(--cl-hairline)] text-xs font-semibold text-[var(--cl-text)] cursor-pointer">
                  <FileUp className="w-4 h-4 text-[var(--cl-accent)]" />
                  <span>Choose File</span>
                  <input type="file" onChange={handleFileChange} className="hidden" />
                </label>
                {fileProgress && (
                  <div className="mt-2 rounded-xl bg-[var(--cl-bg)] border border-[var(--cl-hairline)] p-2.5">
                    <div className="flex justify-between text-xs font-mono mb-1">
                      <span className="truncate">{fileProgress.name}</span>
                      <span>
                        {fileProgress.done
                          ? 'Done'
                          : `${Math.round((fileProgress.sent / Math.max(1, fileProgress.total)) * 100)}%`}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-[var(--cl-accent)]"
                        style={{
                          width: `${Math.min(100, Math.round((fileProgress.sent / Math.max(1, fileProgress.total)) * 100))}%`,
                        }}
                      />
                    </div>
                  </div>
                )}
                {fileError && (
                  <p className="mt-1.5 text-xs text-[var(--cl-crimson)]">{fileError}</p>
                )}
              </div>
            )}

            {/* Power Menu */}
            {allowedPower.length > 0 && (
              <div>
                <p className="cl-label-caps mb-2">Host Power</p>
                {confirmPower ? (
                  <div className="rounded-xl border border-[rgba(255,42,77,0.35)] bg-[rgba(255,42,77,0.1)] p-3 flex items-center justify-between gap-2">
                    <span className="text-xs text-[var(--cl-text)]">
                      Confirm <strong className="uppercase">{confirmPower}</strong> on PC?
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          playUiFeedback('power');
                          session.power(confirmPower);
                          setConfirmPower(null);
                          onClose();
                        }}
                        className="cl-btn px-3 min-h-[36px] rounded-lg bg-[var(--cl-crimson)] text-white text-xs font-semibold"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmPower(null)}
                        className="cl-btn px-3 min-h-[36px] rounded-lg bg-[var(--cl-surface-elevated)] text-xs text-[var(--cl-text-muted)]"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    {allowedPower.map((act) => (
                      <button
                        key={act}
                        type="button"
                        onClick={() => {
                          playUiFeedback('click');
                          setConfirmPower(act);
                        }}
                        className="cl-btn flex items-center justify-center gap-2 min-h-[44px] rounded-xl bg-[var(--cl-surface-elevated)] border border-[var(--cl-hairline)] text-xs font-semibold uppercase text-[var(--cl-text)] hover:border-[var(--cl-crimson)]"
                      >
                        <Power className="w-3.5 h-3.5 text-[var(--cl-crimson)]" />
                        <span>{act}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
