import React, { useEffect, useRef, useState } from 'react';
import { Gamepad2, Compass, Info, X } from 'lucide-react';
import { GAMEPAD_BUTTONS, type GamepadButton, type GamepadSnapshot } from '../../shared/protocol';
import type { ICyberLinkSession } from '../net/types';
import { triggerHaptic } from '../utils/feedback';

interface GamepadOverlayProps {
  session: ICyberLinkSession;
  gamepadMode: 'keyboard-map' | 'xinput' | 'none';
  onClose: () => void;
}

const BIT_INDEX: Record<GamepadButton, number> = Object.fromEntries(
  GAMEPAD_BUTTONS.map((b, i) => [b, i])
) as Record<GamepadButton, number>;

// W3C Standard Gamepad button index -> GAMEPAD_BUTTONS name
const W3C_BUTTON_MAP: Array<[number, GamepadButton]> = [
  [0, 'a'],
  [1, 'b'],
  [2, 'x'],
  [3, 'y'],
  [4, 'lb'],
  [5, 'rb'],
  [8, 'back'],
  [9, 'start'],
  [10, 'ls'],
  [11, 'rs'],
  [12, 'up'],
  [13, 'down'],
  [14, 'left'],
  [15, 'right'],
  [16, 'guide'],
];

function emptySnapshot(): GamepadSnapshot {
  return { buttons: 0, lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 };
}

export function GamepadOverlay({ session, gamepadMode, onClose }: GamepadOverlayProps) {
  const snapRef = useRef<GamepadSnapshot>(emptySnapshot());
  const [physicalName, setPhysicalName] = useState<string | null>(null);
  const [gyroEnabled, setGyroEnabled] = useState(false);
  const [gyroSens, setGyroSens] = useState(1.5);
  const [showLegend, setShowLegend] = useState(gamepadMode === 'keyboard-map');
  const lastSentRef = useRef<string>('');

  const sendIfChanged = (s: GamepadSnapshot) => {
    const sig = `${s.buttons}:${s.lx}:${s.ly}:${s.rx}:${s.ry}:${s.lt}:${s.rt}`;
    if (sig !== lastSentRef.current) {
      lastSentRef.current = sig;
      session.gamepad(s);
    }
  };

  // Physical gamepad polling loop (overrides virtual when connected)
  useEffect(() => {
    let raf = 0;
    let activePhysical = false;

    const poll = () => {
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      const pad = Array.from(pads).find((p) => p && p.connected);
      if (pad) {
        if (!activePhysical) {
          activePhysical = true;
          setPhysicalName(pad.id);
        }
        let buttons = 0;
        for (const [w3cIdx, name] of W3C_BUTTON_MAP) {
          if (pad.buttons[w3cIdx]?.pressed) {
            buttons |= 1 << BIT_INDEX[name];
          }
        }
        const deadzone = (v: number) => (Math.abs(v) < 0.08 ? 0 : Math.round(Math.max(-1, Math.min(1, v)) * 32767));
        const s: GamepadSnapshot = {
          buttons,
          lx: deadzone(pad.axes[0] ?? 0),
          ly: deadzone(pad.axes[1] ?? 0),
          rx: deadzone(pad.axes[2] ?? 0),
          ry: deadzone(pad.axes[3] ?? 0),
          lt: Math.round((pad.buttons[6]?.value ?? 0) * 255),
          rt: Math.round((pad.buttons[7]?.value ?? 0) * 255),
        };
        sendIfChanged(s);
      } else if (activePhysical) {
        activePhysical = false;
        setPhysicalName(null);
      }
      raf = requestAnimationFrame(poll);
    };

    raf = requestAnimationFrame(poll);
    return () => {
      cancelAnimationFrame(raf);
      session.gamepad(emptySnapshot());
    };
  }, [session]);

  // Optional Gyro Aim -> relMove
  useEffect(() => {
    if (!gyroEnabled) return;
    let lastBeta: number | null = null;
    let lastGamma: number | null = null;

    const onOrient = (e: DeviceOrientationEvent) => {
      if (e.beta == null || e.gamma == null) return;
      if (lastBeta != null && lastGamma != null) {
        let dGamma = e.gamma - lastGamma;
        const dBeta = e.beta - lastBeta;
        if (Math.abs(dGamma) > 90) dGamma = 0;
        const dx = dGamma * gyroSens * 8;
        const dy = -dBeta * gyroSens * 8;
        if (Math.hypot(dx, dy) > 0.3) {
          session.relMove(dx, dy);
        }
      }
      lastBeta = e.beta;
      lastGamma = e.gamma;
    };

    window.addEventListener('deviceorientation', onOrient);
    return () => window.removeEventListener('deviceorientation', onOrient);
  }, [gyroEnabled, gyroSens, session]);

  const toggleGyro = async () => {
    if (gyroEnabled) {
      setGyroEnabled(false);
      return;
    }
    const devOrient = DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof devOrient?.requestPermission === 'function') {
      try {
        const res = await devOrient.requestPermission();
        if (res !== 'granted') return;
      } catch {
        return;
      }
    }
    setGyroEnabled(true);
  };

  const setVirtualButton = (btn: GamepadButton, down: boolean) => {
    if (down) triggerHaptic('light');
    const bit = 1 << BIT_INDEX[btn];
    snapRef.current.buttons = down
      ? snapRef.current.buttons | bit
      : snapRef.current.buttons & ~bit;
    sendIfChanged({ ...snapRef.current });
  };

  const setTrigger = (side: 'lt' | 'rt', down: boolean) => {
    if (down) triggerHaptic('light');
    snapRef.current[side] = down ? 255 : 0;
    sendIfChanged({ ...snapRef.current });
  };

  const setStick = (side: 'left' | 'right', nx: number, ny: number) => {
    const ix = Math.round(Math.max(-1, Math.min(1, nx)) * 32767);
    const iy = Math.round(Math.max(-1, Math.min(1, ny)) * 32767);
    if (side === 'left') {
      snapRef.current.lx = ix;
      snapRef.current.ly = iy;
    } else {
      snapRef.current.rx = ix;
      snapRef.current.ry = iy;
    }
    sendIfChanged({ ...snapRef.current });
  };

  if (gamepadMode === 'none') {
    return (
      <div
        className="fixed inset-x-0 bottom-0 z-40 cl-glass rounded-t-2xl border-t border-[var(--cl-border)] p-5 pb-safe"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-3">
          <span className="cl-label-caps">Gamepad</span>
          <button
            type="button"
            onClick={onClose}
            className="cl-btn w-10 h-10 rounded-lg bg-[var(--cl-surface-elevated)] flex items-center justify-center text-[var(--cl-text-muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-sm text-[var(--cl-text-muted)]">
          Gamepad input is unavailable on this host.
        </p>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-40 flex flex-col justify-between pointer-events-none p-3 sm:p-5 pb-safe"
      style={{ touchAction: 'none' }}
    >
      {/* Top Bar */}
      <div
        className="pointer-events-auto flex flex-wrap items-center justify-between gap-2 cl-glass rounded-xl px-3 py-2"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2">
          <Gamepad2 className="w-4 h-4 text-[var(--cl-accent)]" />
          <span className="text-xs font-semibold text-[var(--cl-text)]">
            {physicalName ? `Controller: ${physicalName.slice(0, 22)}` : 'Virtual Gamepad'}
          </span>
          <span className="px-2 py-0.5 rounded bg-[var(--cl-surface-elevated)] text-[10px] font-mono uppercase text-[var(--cl-text-muted)]">
            {gamepadMode}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleGyro}
            className={`cl-btn flex items-center gap-1.5 px-2.5 min-h-[36px] rounded-lg border text-xs ${
              gyroEnabled
                ? 'border-[var(--cl-accent)] bg-[var(--cl-accent-dim)] text-[var(--cl-accent)]'
                : 'border-[var(--cl-hairline)] bg-[var(--cl-surface-elevated)] text-[var(--cl-text-muted)]'
            }`}
          >
            <Compass className="w-3.5 h-3.5" />
            <span>Gyro</span>
          </button>
          {gyroEnabled && (
            <input
              type="range"
              min={0.5}
              max={4}
              step={0.25}
              value={gyroSens}
              onChange={(e) => setGyroSens(Number(e.target.value))}
              aria-label="Gyro sensitivity"
              className="w-16 accent-[var(--cl-accent)]"
            />
          )}
          <button
            type="button"
            aria-label="Mapping legend"
            onClick={() => setShowLegend((v) => !v)}
            className="cl-btn w-9 h-9 rounded-lg bg-[var(--cl-surface-elevated)] border border-[var(--cl-hairline)] flex items-center justify-center text-[var(--cl-text-muted)]"
          >
            <Info className="w-4 h-4" />
          </button>
          <button
            type="button"
            aria-label="Close gamepad"
            onClick={onClose}
            className="cl-btn w-9 h-9 rounded-lg bg-[var(--cl-surface-elevated)] border border-[var(--cl-hairline)] flex items-center justify-center text-[var(--cl-text-muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {showLegend && gamepadMode === 'keyboard-map' && (
        <div
          className="pointer-events-auto self-center cl-glass rounded-xl px-3.5 py-2 text-[11px] font-mono text-[var(--cl-text-muted)]"
          onPointerDown={(e) => e.stopPropagation()}
        >
          Host keyboard-map: L-Stick = WASD · R-Stick = Mouse · LT/RT = Right/Left Click · A = Space · B = C/Esc · X = R · Y = F
        </div>
      )}

      {/* Virtual Controls */}
      <div
        className="pointer-events-auto flex items-end justify-between gap-2 mt-auto"
        onPointerDown={(e) => e.stopPropagation()}
      >
        {/* Left Cluster: LT/LB + D-Pad + Left Stick */}
        <div className="flex flex-col items-center gap-2.5">
          <div className="flex items-center gap-2">
            <PadButton label="LT" onState={(d) => setTrigger('lt', d)} wide />
            <PadButton label="LB" onState={(d) => setVirtualButton('lb', d)} wide />
          </div>
          <div className="flex items-center gap-3">
            <div className="grid grid-cols-3 gap-1 w-28 h-28">
              <div />
              <PadButton label="▲" onState={(d) => setVirtualButton('up', d)} />
              <div />
              <PadButton label="◀" onState={(d) => setVirtualButton('left', d)} />
              <div />
              <PadButton label="▶" onState={(d) => setVirtualButton('right', d)} />
              <div />
              <PadButton label="▼" onState={(d) => setVirtualButton('down', d)} />
              <div />
            </div>
            <ThumbStick label="L" onMove={(x, y) => setStick('left', x, y)} />
          </div>
        </div>

        {/* Center Meta Buttons */}
        <div className="flex items-center gap-2 pb-2">
          <PadButton label="BACK" onState={(d) => setVirtualButton('back', d)} small />
          <PadButton label="GUIDE" onState={(d) => setVirtualButton('guide', d)} small />
          <PadButton label="START" onState={(d) => setVirtualButton('start', d)} small />
        </div>

        {/* Right Cluster: RB/RT + Right Stick + ABXY */}
        <div className="flex flex-col items-center gap-2.5">
          <div className="flex items-center gap-2">
            <PadButton label="RB" onState={(d) => setVirtualButton('rb', d)} wide />
            <PadButton label="RT" onState={(d) => setTrigger('rt', d)} wide />
          </div>
          <div className="flex items-center gap-3">
            <ThumbStick label="R" onMove={(x, y) => setStick('right', x, y)} />
            <div className="grid grid-cols-3 gap-1 w-28 h-28">
              <div />
              <PadButton label="Y" onState={(d) => setVirtualButton('y', d)} accent />
              <div />
              <PadButton label="X" onState={(d) => setVirtualButton('x', d)} accent />
              <div />
              <PadButton label="B" onState={(d) => setVirtualButton('b', d)} accent />
              <div />
              <PadButton label="A" onState={(d) => setVirtualButton('a', d)} accent />
              <div />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function PadButton({
  label,
  onState,
  wide,
  small,
  accent,
}: {
  label: string;
  onState: (down: boolean) => void;
  wide?: boolean;
  small?: boolean;
  accent?: boolean;
}) {
  const [pressed, setPressed] = useState(false);
  return (
    <button
      type="button"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        setPressed(true);
        onState(true);
      }}
      onPointerUp={() => {
        setPressed(false);
        onState(false);
      }}
      onPointerCancel={() => {
        setPressed(false);
        onState(false);
      }}
      className={`select-none rounded-xl border font-mono font-semibold flex items-center justify-center transition-colors ${
        wide ? 'px-5 min-h-[42px] text-xs' : small ? 'px-2.5 min-h-[36px] text-[10px]' : 'w-full h-full text-xs'
      } ${
        pressed
          ? 'bg-[var(--cl-accent)] text-[var(--cl-accent-contrast)] border-[var(--cl-accent)]'
          : accent
            ? 'bg-[var(--cl-surface-elevated)]/90 border-[var(--cl-border)] text-[var(--cl-accent)]'
            : 'bg-[var(--cl-surface-elevated)]/85 border-[var(--cl-hairline)] text-[var(--cl-text)]'
      }`}
    >
      {label}
    </button>
  );
}

function ThumbStick({
  label,
  onMove,
}: {
  label: string;
  onMove: (nx: number, ny: number) => void;
}) {
  const baseRef = useRef<HTMLDivElement | null>(null);
  const knobRef = useRef<HTMLDivElement | null>(null);
  const activeId = useRef<number | null>(null);

  const updateFromPointer = (clientX: number, clientY: number) => {
    const el = baseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width / 2 - 14;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR && dist > 0) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    if (knobRef.current) {
      knobRef.current.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    }
    onMove(dx / maxR, dy / maxR);
  };

  const reset = () => {
    activeId.current = null;
    if (knobRef.current) {
      knobRef.current.style.transform = 'translate3d(0px, 0px, 0)';
    }
    onMove(0, 0);
  };

  return (
    <div
      ref={baseRef}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        activeId.current = e.pointerId;
        updateFromPointer(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (activeId.current !== e.pointerId) return;
        updateFromPointer(e.clientX, e.clientY);
      }}
      onPointerUp={(e) => {
        if (activeId.current === e.pointerId) reset();
      }}
      onPointerCancel={reset}
      className="relative w-24 h-24 rounded-full bg-[var(--cl-surface)]/80 border border-[var(--cl-border)] flex items-center justify-center select-none"
    >
      <div
        ref={knobRef}
        className="w-10 h-10 rounded-full bg-[var(--cl-surface-elevated)] border border-[var(--cl-accent)] flex items-center justify-center text-[10px] font-mono text-[var(--cl-accent)] will-change-transform"
      >
        {label}
      </div>
    </div>
  );
}
