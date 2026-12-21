import React, { useState } from 'react';
import {
  Hand,
  MousePointerClick,
  ZoomIn,
  Keyboard,
  Cast,
} from 'lucide-react';
import {
  HostWorkstationViewport,
  WorkstationDesktopState,
} from './HostWorkstationViewport';
import { CyberKeyboard } from './CyberKeyboard';
import { DesktopAppId, KeyModifiers } from '../utils/mouseEngine';

interface RemoteModeViewProps {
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
  sensitivity: number;
  onCursorMove: (x: number, y: number) => void;
  onCursorClickAt: (x: number, y: number, clickType: 'left' | 'right' | 'double') => void;
  onSelectApp: (app: DesktopAppId) => void;
  onRunQuickTerminalCmd: (cmd: string) => void;
  onUpdateDesktop: (partial: Partial<WorkstationDesktopState>) => void;
  modifiers: KeyModifiers;
  onToggleModifier: (mod: keyof KeyModifiers) => void;
  onKeyPress: (key: string) => void;
  onSendTextStream: (text: string) => void;
  onExecuteShortcut: (combo: string) => void;
  lastKey: string;
  onStartScreenShare: () => void;
  onStopScreenShare: () => void;
}

export const RemoteModeView: React.FC<RemoteModeViewProps> = ({
  cursor,
  terminalLines,
  editorContent,
  desktop,
  sensitivity,
  onCursorMove,
  onCursorClickAt,
  onSelectApp,
  onRunQuickTerminalCmd,
  onUpdateDesktop,
  modifiers,
  onToggleModifier,
  onKeyPress,
  onSendTextStream,
  onExecuteShortcut,
  lastKey,
  onStartScreenShare,
  onStopScreenShare,
}) => {
  const [touchStyle, setTouchStyle] = useState<'remote-direct' | 'remote-relative'>(
    'remote-direct'
  );
  const [clickAction, setClickAction] = useState<'left' | 'right' | 'double'>('left');
  const [zoom, setZoom] = useState<number>(1);
  const [showRemoteKeyboard, setShowRemoteKeyboard] = useState<boolean>(false);

  return (
    <div data-testid="remote-mode-container" className="flex flex-col gap-3">
      {/* Live Computer Screen Viewport Directly on Smartphone */}
      <HostWorkstationViewport
        cursor={cursor}
        terminalLines={terminalLines}
        editorContent={editorContent}
        desktop={desktop}
        interactiveMode={touchStyle}
        zoom={zoom}
        sensitivity={sensitivity}
        remoteClickMode={clickAction}
        onCursorMove={onCursorMove}
        onCursorClick={onCursorClickAt}
        onSelectApp={onSelectApp}
        onRunQuickTerminalCmd={onRunQuickTerminalCmd}
        onUpdateDesktop={onUpdateDesktop}
      />

      {/* Streamlined Single-Card Remote Toolbar */}
      <div className="bg-[#0B0F1A] border border-slate-800 rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() =>
              setTouchStyle((p) =>
                p === 'remote-direct' ? 'remote-relative' : 'remote-direct'
              )
            }
            className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#00F0FF]/15 hover:bg-[#00F0FF]/25 border border-[#00F0FF]/50 text-[#00F0FF] font-display font-bold text-xs flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            {touchStyle === 'remote-direct' ? (
              <>
                <Hand className="w-3.5 h-3.5" />
                <span>Direct Touch</span>
              </>
            ) : (
              <>
                <MousePointerClick className="w-3.5 h-3.5" />
                <span>Trackpad Cursor</span>
              </>
            )}
          </button>

          {/* Click Mode */}
          <div className="flex items-center bg-[#070A12] p-0.5 rounded-lg border border-slate-800">
            {(
              [
                { id: 'left', label: 'Left' },
                { id: 'right', label: 'Right' },
                { id: 'double', label: '2x' },
              ] as const
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => setClickAction(mode.id)}
                className={`min-h-[34px] px-2.5 py-1 rounded-md font-mono text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  clickAction === mode.id
                    ? 'bg-[#FCEE0A] text-[#07090E] font-bold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>

          {/* Zoom */}
          <div className="flex items-center bg-[#070A12] p-0.5 rounded-lg border border-slate-800">
            <ZoomIn className="w-3.5 h-3.5 text-[#00F0FF] ml-2 mr-1" />
            {[1, 1.5, 2].map((z) => (
              <button
                key={z}
                type="button"
                onClick={() => setZoom(z)}
                className={`min-h-[34px] px-2 py-1 rounded-md font-mono text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  zoom === z
                    ? 'bg-[#00F0FF] text-[#07090E] font-bold'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {z.toFixed(1)}x
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowRemoteKeyboard((prev) => !prev)}
            className={`min-h-[40px] px-3 py-1.5 rounded-lg border font-display font-bold text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              showRemoteKeyboard
                ? 'bg-[#00F0FF] text-[#07090E] border-[#00F0FF]'
                : 'bg-[#12192B] text-[#00F0FF] border-[#00F0FF]/40'
            }`}
          >
            <Keyboard className="w-3.5 h-3.5" />
            <span>{showRemoteKeyboard ? 'Hide Keys' : 'Keyboard'}</span>
          </button>

          <button
            type="button"
            onClick={desktop.isScreenSharing ? onStopScreenShare : onStartScreenShare}
            className={`min-h-[40px] px-3 py-1.5 rounded-lg font-display font-bold text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              desktop.isScreenSharing
                ? 'bg-[#FF2A85] text-white'
                : 'bg-[#12192B] hover:bg-[#FCEE0A]/20 border border-[#FCEE0A]/50 text-[#FCEE0A]'
            }`}
          >
            <Cast className="w-3.5 h-3.5" />
            <span>{desktop.isScreenSharing ? 'Stop Mirror' : 'Mirror PC'}</span>
          </button>
        </div>
      </div>

      {showRemoteKeyboard && (
        <CyberKeyboard
          modifiers={modifiers}
          onToggleModifier={onToggleModifier}
          onKeyPress={onKeyPress}
          onSendTextStream={onSendTextStream}
          onExecuteShortcut={onExecuteShortcut}
          lastKey={lastKey}
          compact
        />
      )}
    </div>
  );
};
