import React, { useState } from 'react';
import {
  Copy,
  ClipboardPaste,
  Scissors,
  Undo2,
  Redo2,
  CheckSquare,
  Save,
  Search,
  Layers,
  XCircle,
  LayoutGrid,
  MonitorDown,
  AppWindow,
  FolderOpen,
  Activity,
  Camera,
  Gamepad2,
  PlusSquare,
  MinusSquare,
  RefreshCw,
  Maximize2,
  CornerDownLeft,
  ZoomIn,
  ZoomOut,
  Play,
  SkipBack,
  SkipForward,
  Square,
  Volume2,
  Volume1,
  VolumeX,
  SlidersHorizontal,
  ArrowUp,
  ArrowDown,
  X,
} from 'lucide-react';
import {
  MEDIA_ACTIONS,
  SHORTCUTS,
  type MediaAction,
  type ShortcutId,
} from '../../shared/protocol';
import type { ICyberLinkSession } from '../net/types';
import { playUiFeedback } from '../utils/feedback';

interface ShortcutsMediaOverlayProps {
  session: ICyberLinkSession;
  initialTab?: 'shortcuts' | 'media';
  canInput: boolean;
  canShortcuts: boolean;
  customShortcuts: ShortcutId[];
  onUpdateCustomShortcuts: (next: ShortcutId[]) => void;
  onClose: () => void;
}

const SHORTCUT_META: Record<
  ShortcutId,
  { label: string; icon: React.ComponentType<{ className?: string }> }
> = {
  copy: { label: 'Copy', icon: Copy },
  paste: { label: 'Paste', icon: ClipboardPaste },
  cut: { label: 'Cut', icon: Scissors },
  undo: { label: 'Undo', icon: Undo2 },
  redo: { label: 'Redo', icon: Redo2 },
  select_all: { label: 'Select All', icon: CheckSquare },
  save: { label: 'Save', icon: Save },
  find: { label: 'Find', icon: Search },
  alt_tab: { label: 'Alt+Tab', icon: Layers },
  alt_f4: { label: 'Alt+F4', icon: XCircle },
  task_view: { label: 'Task View', icon: LayoutGrid },
  show_desktop: { label: 'Desktop', icon: MonitorDown },
  start_menu: { label: 'Start', icon: AppWindow },
  explorer: { label: 'Explorer', icon: FolderOpen },
  task_manager: { label: 'Task Mgr', icon: Activity },
  snip: { label: 'Snip', icon: Camera },
  game_bar: { label: 'Game Bar', icon: Gamepad2 },
  new_tab: { label: 'New Tab', icon: PlusSquare },
  close_tab: { label: 'Close Tab', icon: MinusSquare },
  refresh: { label: 'Refresh', icon: RefreshCw },
  fullscreen: { label: 'Fullscreen', icon: Maximize2 },
  esc: { label: 'Escape', icon: CornerDownLeft },
  zoom_in: { label: 'Zoom In', icon: ZoomIn },
  zoom_out: { label: 'Zoom Out', icon: ZoomOut },
};

const MEDIA_META: Record<
  MediaAction,
  { label: string; icon: React.ComponentType<{ className?: string }> }
> = {
  play_pause: { label: 'Play / Pause', icon: Play },
  prev: { label: 'Previous', icon: SkipBack },
  next: { label: 'Next', icon: SkipForward },
  stop: { label: 'Stop', icon: Square },
  vol_up: { label: 'Vol +', icon: Volume2 },
  vol_down: { label: 'Vol −', icon: Volume1 },
  mute: { label: 'Mute', icon: VolumeX },
};

export function ShortcutsMediaOverlay({
  session,
  initialTab = 'shortcuts',
  canInput,
  canShortcuts,
  customShortcuts,
  onUpdateCustomShortcuts,
  onClose,
}: ShortcutsMediaOverlayProps) {
  const [tab, setTab] = useState<'shortcuts' | 'media'>(initialTab);
  const [editingDeck, setEditingDeck] = useState(false);

  const allShortcutIds = Object.keys(SHORTCUTS) as ShortcutId[];

  const togglePinned = (id: ShortcutId) => {
    playUiFeedback('click');
    if (customShortcuts.includes(id)) {
      onUpdateCustomShortcuts(customShortcuts.filter((x) => x !== id));
    } else {
      onUpdateCustomShortcuts([...customShortcuts, id]);
    }
  };

  const movePinned = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= customShortcuts.length) return;
    playUiFeedback('click');
    const copy = [...customShortcuts];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    onUpdateCustomShortcuts(copy);
  };

  return (
    <div
      className="fixed inset-x-0 bottom-0 z-40 cl-glass rounded-t-2xl border-t border-[var(--cl-border)] p-4 pb-safe max-h-[75dvh] flex flex-col"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-1.5 p-1 rounded-xl bg-[var(--cl-bg)] border border-[var(--cl-hairline)]">
          <button
            type="button"
            onClick={() => {
              playUiFeedback('click');
              setTab('shortcuts');
            }}
            className={`cl-btn px-3.5 min-h-[38px] rounded-lg text-xs font-semibold ${
              tab === 'shortcuts'
                ? 'bg-[var(--cl-accent)] text-[var(--cl-accent-contrast)]'
                : 'text-[var(--cl-text-muted)]'
            }`}
          >
            Shortcuts
          </button>
          <button
            type="button"
            onClick={() => {
              playUiFeedback('click');
              setTab('media');
            }}
            className={`cl-btn px-3.5 min-h-[38px] rounded-lg text-xs font-semibold ${
              tab === 'media'
                ? 'bg-[var(--cl-accent)] text-[var(--cl-accent-contrast)]'
                : 'text-[var(--cl-text-muted)]'
            }`}
          >
            Media
          </button>
        </div>

        <div className="flex items-center gap-2">
          {tab === 'shortcuts' && canShortcuts && canInput && (
            <button
              type="button"
              onClick={() => {
                playUiFeedback('click');
                setEditingDeck((v) => !v);
              }}
              className={`cl-btn flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg border text-xs font-medium ${
                editingDeck
                  ? 'border-[var(--cl-accent)] bg-[var(--cl-accent-dim)] text-[var(--cl-accent)]'
                  : 'border-[var(--cl-hairline)] bg-[var(--cl-surface-elevated)] text-[var(--cl-text-muted)]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>{editingDeck ? 'Done' : 'Customize'}</span>
            </button>
          )}
          <button
            type="button"
            aria-label="Close"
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

      <div className="overflow-y-auto flex-1 pr-0.5">
        {tab === 'shortcuts' ? (
          !canInput || !canShortcuts ? (
            <div className="py-8 text-center text-sm text-[var(--cl-text-muted)]">
              Shortcuts are unavailable on this host.
            </div>
          ) : editingDeck ? (
            <div className="flex flex-col gap-3">
              <div>
                <p className="cl-label-caps mb-2">Pinned Deck Order</p>
                <div className="flex flex-col gap-1.5">
                  {customShortcuts.map((id, idx) => {
                    const meta = SHORTCUT_META[id];
                    return (
                      <div
                        key={id}
                        className="flex items-center justify-between px-3 py-2 rounded-xl bg-[var(--cl-surface-elevated)] border border-[var(--cl-hairline)]"
                      >
                        <span className="text-xs font-medium text-[var(--cl-text)]">
                          {meta.label}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label="Move up"
                            onClick={() => movePinned(idx, -1)}
                            className="cl-btn w-8 h-8 rounded-lg bg-[var(--cl-bg)] flex items-center justify-center text-[var(--cl-text-muted)]"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label="Move down"
                            onClick={() => movePinned(idx, 1)}
                            className="cl-btn w-8 h-8 rounded-lg bg-[var(--cl-bg)] flex items-center justify-center text-[var(--cl-text-muted)]"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label="Remove"
                            onClick={() => togglePinned(id)}
                            className="cl-btn w-8 h-8 rounded-lg bg-[var(--cl-bg)] flex items-center justify-center text-[var(--cl-crimson)]"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="cl-label-caps mb-2">All Host Shortcuts</p>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {allShortcutIds.map((id) => {
                    const pinned = customShortcuts.includes(id);
                    const meta = SHORTCUT_META[id];
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => togglePinned(id)}
                        className={`cl-btn px-2.5 min-h-[44px] rounded-xl border text-xs font-medium ${
                          pinned
                            ? 'border-[var(--cl-accent)] bg-[var(--cl-accent-dim)] text-[var(--cl-text)]'
                            : 'border-[var(--cl-hairline)] bg-[var(--cl-surface-elevated)] text-[var(--cl-text-muted)]'
                        }`}
                      >
                        {meta.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              {customShortcuts.length > 0 && (
                <div>
                  <p className="cl-label-caps mb-2">Command Deck</p>
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                    {customShortcuts.map((id) => {
                      const meta = SHORTCUT_META[id];
                      if (!meta) return null;
                      const Icon = meta.icon;
                      return (
                        <button
                          key={id}
                          type="button"
                          onClick={() => {
                            playUiFeedback('click');
                            session.shortcut(id);
                          }}
                          className="cl-btn flex flex-col items-center justify-center gap-1.5 p-2.5 min-h-[58px] rounded-xl bg-[var(--cl-surface-elevated)] border border-[var(--cl-border)] text-[var(--cl-text)]"
                        >
                          <Icon className="w-4 h-4 text-[var(--cl-accent)]" />
                          <span className="text-[11px] font-medium truncate max-w-full">
                            {meta.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <p className="cl-label-caps mb-2">All Shortcuts</p>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {allShortcutIds.map((id) => {
                    const meta = SHORTCUT_META[id];
                    const Icon = meta.icon;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          playUiFeedback('click');
                          session.shortcut(id);
                        }}
                        className="cl-btn flex flex-col items-center justify-center gap-1.5 p-2.5 min-h-[54px] rounded-xl bg-[var(--cl-bg)] border border-[var(--cl-hairline)] text-[var(--cl-text-muted)] hover:text-[var(--cl-text)]"
                      >
                        <Icon className="w-4 h-4" />
                        <span className="text-[11px] font-medium truncate max-w-full">
                          {meta.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )
        ) : !canInput ? (
          <div className="py-8 text-center text-sm text-[var(--cl-text-muted)]">
            Media controls require input permission on this host.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {MEDIA_ACTIONS.map((action) => {
              const meta = MEDIA_META[action];
              const Icon = meta.icon;
              return (
                <button
                  key={action}
                  type="button"
                  onClick={() => {
                    playUiFeedback('click');
                    session.media(action);
                  }}
                  className="cl-btn flex flex-col items-center justify-center gap-2 p-4 min-h-[72px] rounded-xl bg-[var(--cl-surface-elevated)] border border-[var(--cl-hairline)] text-[var(--cl-text)]"
                >
                  <Icon className="w-5 h-5 text-[var(--cl-accent)]" />
                  <span className="text-xs font-medium">{meta.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
