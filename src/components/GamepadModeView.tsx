import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  Compass,
  Gamepad2,
} from 'lucide-react';
import { cyberAudio } from '../utils/cyberAudio';

interface GamepadModeViewProps {
  onGamepadKey: (keyToken: string, label: string) => void;
}

const PHYSICAL_BUTTON_MAP: Array<{ index: number; token: string; label: string }> = [
  { index: 0, token: 'SPACE', label: 'PAD A' },
  { index: 1, token: 'D', label: 'PAD B' },
  { index: 2, token: 'A', label: 'PAD X' },
  { index: 3, token: 'W', label: 'PAD Y' },
  { index: 4, token: 'E', label: 'PAD L1' },
  { index: 5, token: 'R', label: 'PAD R1' },
  { index: 6, token: 'Q', label: 'PAD L2' },
  { index: 7, token: 'F', label: 'PAD R2' },
  { index: 8, token: 'ESC', label: 'SELECT' },
  { index: 9, token: 'RTN', label: 'START' },
  { index: 12, token: 'UP', label: 'PAD UP' },
  { index: 13, token: 'DOWN', label: 'PAD DOWN' },
  { index: 14, token: 'LEFT', label: 'PAD LEFT' },
  { index: 15, token: 'RIGHT', label: 'PAD RIGHT' },
];

export const GamepadModeView: React.FC<GamepadModeViewProps> = ({
  onGamepadKey,
}) => {
  const [gyroSteering, setGyroSteering] = useState(false);
  const [steeringAngle, setSteeringAngle] = useState(0);
  const [lastButton, setLastButton] = useState('READY');
  const [physicalPadName, setPhysicalPadName] = useState<string | null>(null);
  const pressedRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    const onConnect = (e: GamepadEvent) => setPhysicalPadName(e.gamepad.id);
    const onDisconnect = () => setPhysicalPadName(null);
    window.addEventListener('gamepadconnected', onConnect);
    window.addEventListener('gamepaddisconnected', onDisconnect);

    let raf = 0;
    const poll = () => {
      const pads = navigator.getGamepads ? navigator.getGamepads() : [];
      const active = pads.find((p): p is Gamepad => Boolean(p && p.connected));
      if (active) {
        if (!physicalPadName) setPhysicalPadName(active.id);
        for (const map of PHYSICAL_BUTTON_MAP) {
          const isDown = Boolean(active.buttons[map.index]?.pressed);
          const wasDown = pressedRef.current.has(map.index);
          if (isDown && !wasDown) {
            pressedRef.current.add(map.index);
            setLastButton(map.label);
            onGamepadKey(map.token, map.label);
          } else if (!isDown && wasDown) {
            pressedRef.current.delete(map.index);
          }
        }
      }
      raf = requestAnimationFrame(poll);
    };
    raf = requestAnimationFrame(poll);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('gamepadconnected', onConnect);
      window.removeEventListener('gamepaddisconnected', onDisconnect);
    };
  }, [onGamepadKey, physicalPadName]);

  const pressPad = (keyToken: string, label: string) => {
    cyberAudio.playClickChirp('key');
    setLastButton(label);
    onGamepadKey(keyToken, label);
  };

  return (
    <div
      data-testid="gamepad-mode-view"
      className="obsidian-surface border border-[#00F0FF]/25 rounded-xl p-4 space-y-4"
    >
      <div className="flex items-center justify-between text-xs font-mono text-slate-400">
        <span>
          {physicalPadName
            ? `Controller connected: ${physicalPadName.slice(0, 40)}`
            : 'Virtual gamepad ready · Plug in USB/Bluetooth controller for physical input'}
        </span>
      </div>
      {/* Top Shoulder Bumpers & Analog Triggers (L2, L1, Gyro Steering, R1, R2) */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 items-center">
        <button
          type="button"
          onClick={() => pressPad('Q', 'L2 TRIGGER')}
          className="min-h-[44px] rounded-xl bg-[#05080F] active:bg-[#FCEE0A] active:text-[#05080F] border border-[#FCEE0A]/50 font-display font-bold text-xs text-[#FCEE0A] cursor-pointer"
        >
          L2 Trigger
        </button>
        <button
          type="button"
          onClick={() => pressPad('E', 'L1 BUMPER')}
          className="min-h-[44px] rounded-xl bg-[#05080F] active:bg-[#00F0FF] active:text-[#05080F] border border-[#00F0FF]/50 font-display font-bold text-xs text-[#00F0FF] cursor-pointer"
        >
          L1 Bumper
        </button>

        <button
          type="button"
          onClick={() => {
            cyberAudio.playModeSwitchSweep();
            setGyroSteering((p) => !p);
          }}
          className={`col-span-2 sm:col-span-1 min-h-[44px] rounded-xl border font-mono text-xs flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
            gyroSteering
              ? 'bg-[#00FF66] text-[#05080F] border-[#00FF66] font-bold'
              : 'bg-[#05080F] text-slate-300 border-slate-700'
          }`}
        >
          <Compass className="w-3.5 h-3.5" />
          <span>Gyro Steer: {gyroSteering ? 'ON' : 'OFF'}</span>
        </button>

        <button
          type="button"
          onClick={() => pressPad('R', 'R1 BUMPER')}
          className="min-h-[44px] rounded-xl bg-[#05080F] active:bg-[#00F0FF] active:text-[#05080F] border border-[#00F0FF]/50 font-display font-bold text-xs text-[#00F0FF] cursor-pointer"
        >
          R1 Bumper
        </button>
        <button
          type="button"
          onClick={() => pressPad('F', 'R2 TRIGGER')}
          className="min-h-[44px] rounded-xl bg-[#05080F] active:bg-[#FF0055] active:text-white border border-[#FF0055]/50 font-display font-bold text-xs text-[#FF0055] cursor-pointer"
        >
          R2 Trigger
        </button>
      </div>

      {/* Main Landscape Arcade Controller Deck: 8-Way D-Pad + Center Telemetry + Action Diamond */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center py-2">
        {/* Left Thumb: 8-Way Tactical D-Pad (5 cols) */}
        <div className="md:col-span-5 flex flex-col items-center">
          <div className="text-[11px] font-mono text-slate-400 mb-2">
            8-WAY DIRECTIONAL D-PAD
          </div>
          <div className="grid grid-cols-3 gap-2 w-48 h-48">
            <button
              type="button"
              onClick={() => pressPad('UP', 'D-PAD UP-LEFT')}
              className="rounded-xl bg-[#05080F] hover:bg-slate-900 border border-slate-800 text-xs font-mono text-slate-400 cursor-pointer"
            >
              ↖
            </button>
            <button
              type="button"
              onClick={() => pressPad('UP', 'D-PAD UP')}
              aria-label="D-Pad Up"
              className="rounded-xl bg-[#05080F] active:bg-[#00F0FF] active:text-[#05080F] border border-[#00F0FF]/50 text-[#00F0FF] flex items-center justify-center cursor-pointer"
            >
              <ArrowUp className="w-6 h-6" />
            </button>
            <button
              type="button"
              onClick={() => pressPad('UP', 'D-PAD UP-RIGHT')}
              className="rounded-xl bg-[#05080F] hover:bg-slate-900 border border-slate-800 text-xs font-mono text-slate-400 cursor-pointer"
            >
              ↗
            </button>

            <button
              type="button"
              onClick={() => pressPad('LEFT', 'D-PAD LEFT')}
              aria-label="D-Pad Left"
              className="rounded-xl bg-[#05080F] active:bg-[#00F0FF] active:text-[#05080F] border border-[#00F0FF]/50 text-[#00F0FF] flex items-center justify-center cursor-pointer"
            >
              <ArrowLeft className="w-6 h-6" />
            </button>
            <div className="rounded-xl bg-[#05080F] border border-slate-800 flex items-center justify-center">
              <Gamepad2 className="w-5 h-5 text-slate-600" />
            </div>
            <button
              type="button"
              onClick={() => pressPad('RIGHT', 'D-PAD RIGHT')}
              aria-label="D-Pad Right"
              className="rounded-xl bg-[#05080F] active:bg-[#00F0FF] active:text-[#05080F] border border-[#00F0FF]/50 text-[#00F0FF] flex items-center justify-center cursor-pointer"
            >
              <ArrowRight className="w-6 h-6" />
            </button>

            <button
              type="button"
              onClick={() => pressPad('DOWN', 'D-PAD DOWN-LEFT')}
              className="rounded-xl bg-[#05080F] hover:bg-slate-900 border border-slate-800 text-xs font-mono text-slate-400 cursor-pointer"
            >
              ↙
            </button>
            <button
              type="button"
              onClick={() => pressPad('DOWN', 'D-PAD DOWN')}
              aria-label="D-Pad Down"
              className="rounded-xl bg-[#05080F] active:bg-[#00F0FF] active:text-[#05080F] border border-[#00F0FF]/50 text-[#00F0FF] flex items-center justify-center cursor-pointer"
            >
              <ArrowDown className="w-6 h-6" />
            </button>
            <button
              type="button"
              onClick={() => pressPad('DOWN', 'D-PAD DOWN-RIGHT')}
              className="rounded-xl bg-[#05080F] hover:bg-slate-900 border border-slate-800 text-xs font-mono text-slate-400 cursor-pointer"
            >
              ↘
            </button>
          </div>
        </div>

        {/* Center Column: Select / Start & Steering Axis (2 cols) */}
        <div className="md:col-span-2 flex flex-col items-center justify-center gap-3">
          <div className="px-3 py-1.5 rounded-lg bg-[#05080F] border border-[#00F0FF]/30 text-xs font-mono text-[#00F0FF] text-center tabular-nums">
            INPUT: {lastButton}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => pressPad('ESC', 'SELECT / ESC')}
              className="min-h-[38px] px-3 rounded-lg bg-[#05080F] hover:bg-slate-800 border border-slate-700 text-xs font-mono text-slate-300 cursor-pointer"
            >
              SELECT
            </button>
            <button
              type="button"
              onClick={() => pressPad('RTN', 'START / ENTER')}
              className="min-h-[38px] px-3 rounded-lg bg-[#05080F] hover:bg-slate-800 border border-[#FCEE0A]/50 text-xs font-mono text-[#FCEE0A] font-bold cursor-pointer"
            >
              START
            </button>
          </div>

          {gyroSteering && (
            <div className="w-full space-y-1 text-center">
              <label
                htmlFor="gyro-steer-slider"
                className="block text-[10px] font-mono text-[#00FF66] tabular-nums"
              >
                STEER AXIS: {steeringAngle}°
              </label>
              <input
                id="gyro-steer-slider"
                type="range"
                min={-45}
                max={45}
                value={steeringAngle}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setSteeringAngle(val);
                  if (val < -10) onGamepadKey('LEFT', `STEER ${val}°`);
                  else if (val > 10) onGamepadKey('RIGHT', `STEER +${val}°`);
                }}
                className="w-full accent-[#00FF66]"
              />
            </div>
          )}
        </div>

        {/* Right Thumb: Neon Action Diamond A / B / X / Y (5 cols) */}
        <div className="md:col-span-5 flex flex-col items-center">
          <div className="text-[11px] font-mono text-slate-400 mb-2">
            SANDEVISTAN ACTION DIAMOND
          </div>
          <div className="grid grid-cols-3 gap-2 w-48 h-48">
            <div />
            <button
              type="button"
              onClick={() => pressPad('W', 'Y BUTTON')}
              className="rounded-full bg-[#05080F] active:bg-[#00FF66] active:text-[#05080F] border-2 border-[#00FF66] text-[#00FF66] font-display font-bold text-lg flex items-center justify-center shadow-[0_0_15px_rgba(0,255,102,0.2)] cursor-pointer"
            >
              Y
            </button>
            <div />

            <button
              type="button"
              onClick={() => pressPad('A', 'X BUTTON')}
              className="rounded-full bg-[#05080F] active:bg-[#FCEE0A] active:text-[#05080F] border-2 border-[#FCEE0A] text-[#FCEE0A] font-display font-bold text-lg flex items-center justify-center shadow-[0_0_15px_rgba(252,238,10,0.2)] cursor-pointer"
            >
              X
            </button>
            <div />
            <button
              type="button"
              onClick={() => pressPad('D', 'B BUTTON')}
              className="rounded-full bg-[#05080F] active:bg-[#FF0055] active:text-white border-2 border-[#FF0055] text-[#FF0055] font-display font-bold text-lg flex items-center justify-center shadow-[0_0_15px_rgba(255,0,85,0.2)] cursor-pointer"
            >
              B
            </button>

            <div />
            <button
              type="button"
              onClick={() => pressPad('SPACE', 'A BUTTON')}
              className="rounded-full bg-[#05080F] active:bg-[#00F0FF] active:text-[#05080F] border-2 border-[#00F0FF] text-[#00F0FF] font-display font-bold text-lg flex items-center justify-center shadow-[0_0_15px_rgba(0,240,255,0.25)] cursor-pointer"
            >
              A
            </button>
            <div />
          </div>
        </div>
      </div>
    </div>
  );
};
