import React, { useEffect, useRef, useState } from 'react';
import {
  MousePointer,
  ChevronsUpDown,
  ChevronDown,
  ChevronUp,
  Compass,
  Lock,
  Unlock,
  Sparkles,
} from 'lucide-react';
import { applyRelativeTrackpadDelta } from '../utils/mouseEngine';
import { cyberAudio } from '../utils/cyberAudio';

interface ParticlePoint {
  x: number;
  y: number;
  alpha: number;
  radius: number;
  color: string;
}

interface MouseModeViewProps {
  cursor: {
    x: number;
    y: number;
    buttonState: 'none' | 'left' | 'right' | 'middle' | 'drag';
    lastClickType: string | null;
    lastClickAt: number;
  };
  sensitivity: number;
  acceleration: boolean;
  onChangeSensitivity: (val: number) => void;
  onToggleAcceleration: () => void;
  onCursorMove: (
    x: number,
    y: number,
    buttonState?: 'none' | 'left' | 'right' | 'middle' | 'drag',
    rawDelta?: { dx: number; dy: number }
  ) => void;
  onCursorClick: (clickType: 'left' | 'right' | 'middle' | 'double') => void;
  onScroll: (deltaY: number, direction: 'up' | 'down') => void;
  onDragStage: (stage: 'start' | 'move' | 'end', dx?: number, dy?: number) => void;
}

export const MouseModeView: React.FC<MouseModeViewProps> = ({
  cursor,
  sensitivity,
  acceleration,
  onChangeSensitivity,
  onToggleAcceleration,
  onCursorMove,
  onCursorClick,
  onScroll,
  onDragStage,
}) => {
  const [dragLocked, setDragLocked] = useState(false);
  const [naturalScroll, setNaturalScroll] = useState(false);
  const [airMouseActive, setAirMouseActive] = useState(false);
  const [gyroTilt, setGyroTilt] = useState<{ pitch: number; roll: number }>({
    pitch: 0,
    roll: 0,
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const particlesRef = useRef<ParticlePoint[]>([]);
  const animFrameRef = useRef<number | null>(null);

  const pointerStateRef = useRef<{
    isDown: boolean;
    lastX: number;
    lastY: number;
    totalDist: number;
    downTime: number;
  }>({
    isDown: false,
    lastX: 0,
    lastY: 0,
    totalDist: 0,
    downTime: 0,
  });

  const scrollTrackRef = useRef<{ isDown: boolean; lastY: number }>({
    isDown: false,
    lastY: 0,
  });

  // Render decaying Cyan/Yellow laser particle trail on the trackpad canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const renderLoop = () => {
      if (canvas.width !== canvas.clientWidth || canvas.height !== canvas.clientHeight) {
        canvas.width = canvas.clientWidth || 600;
        canvas.height = canvas.clientHeight || 280;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      const remaining: ParticlePoint[] = [];
      for (const pt of particlesRef.current) {
        if (pt.alpha > 0.03) {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, pt.radius, 0, Math.PI * 2);
          ctx.fillStyle =
            pt.color === 'yellow'
              ? `rgba(252, 238, 10, ${pt.alpha})`
              : `rgba(0, 240, 255, ${pt.alpha})`;
          ctx.shadowColor = pt.color === 'yellow' ? '#FCEE0A' : '#00F0FF';
          ctx.shadowBlur = 10;
          ctx.fill();
          remaining.push({
            ...pt,
            alpha: pt.alpha * 0.88,
            radius: Math.max(1.5, pt.radius * 0.96),
          });
        }
      }
      particlesRef.current = remaining;

      if (remaining.length > 0) {
        animFrameRef.current = requestAnimationFrame(renderLoop);
      } else {
        animFrameRef.current = null;
      }
    };

    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, []);

  const spawnParticle = (x: number, y: number, color: 'cyan' | 'yellow' = 'cyan') => {
    particlesRef.current.push({
      x,
      y,
      alpha: 0.95,
      radius: color === 'yellow' ? 7 : 5,
      color,
    });
    if (!animFrameRef.current && canvasRef.current) {
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');
      const tick = () => {
        if (!ctx) return;
        if (canvas.width !== canvas.clientWidth || canvas.height !== canvas.clientHeight) {
          canvas.width = canvas.clientWidth || 600;
          canvas.height = canvas.clientHeight || 280;
        }
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const next: ParticlePoint[] = [];
        for (const pt of particlesRef.current) {
          if (pt.alpha > 0.04) {
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, pt.radius, 0, Math.PI * 2);
            ctx.fillStyle =
              pt.color === 'yellow'
                ? `rgba(252, 238, 10, ${pt.alpha})`
                : `rgba(0, 240, 255, ${pt.alpha})`;
            ctx.fill();
            next.push({
              ...pt,
              alpha: pt.alpha * 0.86,
              radius: Math.max(1.5, pt.radius * 0.95),
            });
          }
        }
        particlesRef.current = next;
        if (next.length > 0) {
          animFrameRef.current = requestAnimationFrame(tick);
        } else {
          animFrameRef.current = null;
        }
      };
      animFrameRef.current = requestAnimationFrame(tick);
    }
  };

  // DeviceOrientation IMU Listener for Air Mouse Mode
  useEffect(() => {
    if (!airMouseActive) return;
    const handleOrientation = (e: DeviceOrientationEvent) => {
      const roll = Math.max(-45, Math.min(45, e.gamma || 0));
      const pitch = Math.max(-45, Math.min(45, (e.beta || 0) - 35));
      setGyroTilt({ pitch: Math.round(pitch), roll: Math.round(roll) });
      if (Math.abs(roll) > 3 || Math.abs(pitch) > 3) {
        const dx = roll * 0.35;
        const dy = pitch * 0.35;
        const next = applyRelativeTrackpadDelta(
          cursor.x,
          cursor.y,
          dx,
          dy,
          sensitivity,
          false
        );
        onCursorMove(next.x, next.y, 'none', { dx, dy });
      }
    };
    window.addEventListener('deviceorientation', handleOrientation);
    return () => window.removeEventListener('deviceorientation', handleOrientation);
  }, [airMouseActive, cursor.x, cursor.y, onCursorMove, sensitivity]);

  const handleTrackpadPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    spawnParticle(e.clientX - rect.left, e.clientY - rect.top, 'yellow');

    pointerStateRef.current = {
      isDown: true,
      lastX: e.clientX,
      lastY: e.clientY,
      totalDist: 0,
      downTime: Date.now(),
    };
  };

  const handleTrackpadPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerStateRef.current.isDown) return;
    const rect = e.currentTarget.getBoundingClientRect();
    spawnParticle(
      e.clientX - rect.left,
      e.clientY - rect.top,
      dragLocked ? 'yellow' : 'cyan'
    );

    const dx = e.clientX - pointerStateRef.current.lastX;
    const dy = e.clientY - pointerStateRef.current.lastY;
    pointerStateRef.current.lastX = e.clientX;
    pointerStateRef.current.lastY = e.clientY;
    pointerStateRef.current.totalDist += Math.hypot(dx, dy);

    const next = applyRelativeTrackpadDelta(
      cursor.x,
      cursor.y,
      dx * 2.1,
      dy * 2.1,
      sensitivity,
      acceleration
    );

    if (dragLocked) {
      onDragStage('move', dx * sensitivity, dy * sensitivity);
    }
    onCursorMove(next.x, next.y, dragLocked ? 'drag' : 'none', {
      dx: dx * sensitivity,
      dy: dy * sensitivity,
    });
  };

  const handleTrackpadPointerUp = () => {
    if (!pointerStateRef.current.isDown) return;
    const elapsed = Date.now() - pointerStateRef.current.downTime;
    const dist = pointerStateRef.current.totalDist;
    pointerStateRef.current.isDown = false;

    if (elapsed < 260 && dist < 8) {
      cyberAudio.playClickChirp('left');
      onCursorClick('left');
    }
  };

  const handleScrollStripDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    scrollTrackRef.current = { isDown: true, lastY: e.clientY };
  };

  const handleScrollStripMove = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (!scrollTrackRef.current.isDown) return;
    const rawDy = e.clientY - scrollTrackRef.current.lastY;
    if (Math.abs(rawDy) >= 5) {
      const effectiveDy = naturalScroll ? -rawDy : rawDy;
      cyberAudio.triggerHaptic(6);
      onScroll(
        Math.round(effectiveDy * 1.5),
        effectiveDy > 0 ? 'down' : 'up'
      );
      scrollTrackRef.current.lastY = e.clientY;
    }
  };

  const handleScrollStripUp = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    scrollTrackRef.current.isDown = false;
  };

  const toggleDragLock = () => {
    const next = !dragLocked;
    setDragLocked(next);
    cyberAudio.playClickChirp('right');
    onDragStage(next ? 'start' : 'end');
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Top Multi-Touch & Air Mouse Control Strip */}
      <div className="bg-[#0B1220] border border-[#00F0FF]/25 rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => {
              cyberAudio.playClickChirp('left');
              onCursorClick('left');
            }}
            className="min-h-[36px] px-2.5 py-1 rounded-lg bg-[#05080F] hover:bg-[#00F0FF]/15 border border-[#00F0FF]/40 font-mono text-xs text-[#00F0FF] cursor-pointer whitespace-nowrap"
          >
            1F Tap: L-Click
          </button>
          <button
            type="button"
            onClick={() => {
              cyberAudio.playClickChirp('right');
              onCursorClick('right');
            }}
            className="min-h-[36px] px-2.5 py-1 rounded-lg bg-[#05080F] hover:bg-[#FF0055]/15 border border-[#FF0055]/40 font-mono text-xs text-[#FF0055] cursor-pointer whitespace-nowrap"
          >
            2F Tap: R-Click
          </button>
          <button
            type="button"
            onClick={() => {
              cyberAudio.playClickChirp('key');
              onCursorClick('middle');
            }}
            className="min-h-[36px] px-2.5 py-1 rounded-lg bg-[#05080F] hover:bg-[#FCEE0A]/15 border border-[#FCEE0A]/40 font-mono text-xs text-[#FCEE0A] cursor-pointer whitespace-nowrap"
          >
            3F Tap: M-Click
          </button>
          <button
            type="button"
            onClick={toggleDragLock}
            className={`min-h-[36px] px-2.5 py-1 rounded-lg border font-mono text-xs flex items-center gap-1 cursor-pointer whitespace-nowrap ${
              dragLocked
                ? 'bg-[#FCEE0A] text-[#05080F] border-[#FCEE0A] font-bold'
                : 'bg-[#05080F] text-slate-300 border-slate-700 hover:border-[#FCEE0A]/50'
            }`}
          >
            {dragLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
            <span>{dragLocked ? 'Drag: LOCKED' : 'Drag Hold'}</span>
          </button>
        </div>

        {/* Air Mouse Gyro IMU & DPI Controls */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => {
              cyberAudio.playModeSwitchSweep();
              setAirMouseActive((p) => !p);
            }}
            className={`min-h-[36px] px-3 py-1 rounded-lg border font-mono text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              airMouseActive
                ? 'bg-[#00FF66]/20 border-[#00FF66] text-[#00FF66] font-bold'
                : 'bg-[#05080F] border-slate-700 text-slate-300 hover:text-white'
            }`}
          >
            <Compass className="w-3.5 h-3.5" />
            <span>Air Mouse IMU: {airMouseActive ? 'ON' : 'OFF'}</span>
          </button>

          {(
            [
              { label: '0.8x', value: 0.8 },
              { label: '1.6x', value: 1.6 },
              { label: '2.8x', value: 2.8 },
            ] as const
          ).map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => onChangeSensitivity(preset.value)}
              className={`min-h-[36px] px-2.5 py-1 rounded-lg font-mono text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                Math.abs(sensitivity - preset.value) < 0.1
                  ? 'bg-[#00F0FF] text-[#05080F] font-bold'
                  : 'bg-[#05080F] text-slate-300 hover:text-white border border-slate-800'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {/* Optional Air Mouse Gyroscope Tilt Deck when Air Mouse is enabled */}
      {airMouseActive && (
        <div className="bg-[#0B1220] border border-[#00FF66]/40 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs font-mono">
            <div className="text-[#00FF66] font-bold flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              <span>GYROSCOPE IMU AIR MOUSE ACTIVE (UDP 1980 STREAMING)</span>
            </div>
            <div className="text-slate-400 text-[11px]">
              Tilt your phone or tap the directional gyro nudges to steer the remote pointer.
            </div>
          </div>
          <div className="flex items-center gap-1.5 font-mono text-xs">
            {(
              [
                { label: 'Tilt Left', dx: -35, dy: 0 },
                { label: 'Tilt Up', dx: 0, dy: -35 },
                { label: 'Tilt Down', dx: 0, dy: 35 },
                { label: 'Tilt Right', dx: 35, dy: 0 },
              ] as const
            ).map((nudge) => (
              <button
                key={nudge.label}
                type="button"
                onClick={() => {
                  const next = applyRelativeTrackpadDelta(
                    cursor.x,
                    cursor.y,
                    nudge.dx,
                    nudge.dy,
                    sensitivity,
                    false
                  );
                  setGyroTilt({ pitch: nudge.dy, roll: nudge.dx });
                  onCursorMove(next.x, next.y, 'none', {
                    dx: nudge.dx,
                    dy: nudge.dy,
                  });
                }}
                className="min-h-[34px] px-2.5 py-1 rounded bg-[#05080F] hover:bg-[#00FF66]/20 border border-[#00FF66]/40 text-[#00FF66] cursor-pointer whitespace-nowrap"
              >
                {nudge.label}
              </button>
            ))}
            <span className="text-slate-400 pl-1 tabular-nums">
              YAW:{gyroTilt.roll}° PITCH:{gyroTilt.pitch}°
            </span>
          </div>
        </div>
      )}

      {/* Glowing Glass Trackpad with Laser Particle Trail Canvas + Right Edge Scrollbar */}
      <div className="grid grid-cols-12 gap-2">
        <div
          data-testid="cyber-trackpad"
          onPointerDown={handleTrackpadPointerDown}
          onPointerMove={handleTrackpadPointerMove}
          onPointerUp={handleTrackpadPointerUp}
          onDoubleClick={() => {
            cyberAudio.playClickChirp('left');
            onCursorClick('double');
          }}
          className="col-span-10 sm:col-span-11 relative h-64 sm:h-72 rounded-xl bg-[#05080F] border border-[#00F0FF]/45 cyber-trackpad-grid overflow-hidden select-none touch-none cursor-crosshair shadow-[inset_0_0_45px_rgba(0,240,255,0.08)] flex flex-col justify-between p-3.5"
        >
          {/* Laser Particle Trail Canvas */}
          <canvas
            ref={canvasRef}
            className="absolute inset-0 w-full h-full pointer-events-none z-20"
          />

          <div className="flex items-center justify-between gap-2 pointer-events-none z-10 text-[11px] font-mono">
            <span className="text-[#00F0FF] whitespace-nowrap">
              01. TRACKPAD · UDP:1980
            </span>
            <span
              data-testid="trackpad-coords-readout"
              className="text-[#FCEE0A] tabular-nums whitespace-nowrap"
            >
              X:{cursor.x} Y:{cursor.y}
            </span>
          </div>

          <div className="pointer-events-none flex flex-col items-center justify-center opacity-35 z-10">
            <div className="w-16 h-16 rounded-full border border-dashed border-[#00F0FF]/60 flex items-center justify-center">
              <MousePointer className="w-5 h-5 text-[#00F0FF]" />
            </div>
            <span className="text-[11px] font-mono text-slate-300 mt-1.5 text-center">
              1F Glide: Move · 1F Tap: mos 1c · 2F Tap: Right Click · Double-Tap: Open
            </span>
          </div>

          <div className="flex items-center justify-between pointer-events-none z-10 text-[11px] font-mono text-slate-400">
            <span>
              PACKET:{' '}
              <strong className="text-[#00FF66]">
                {cursor.lastClickType === 'right'
                  ? 'mos 5R r d/u'
                  : cursor.lastClickType === 'middle'
                  ? 'mos 5R m d/u'
                  : 'mos 1c / m dx dy'}
              </strong>
            </span>
            <span className="tabular-nums">
              SENS {sensitivity.toFixed(1)}x · {acceleration ? 'BALLISTIC' : 'LINEAR'}
            </span>
          </div>
        </div>

        {/* Right-Edge Neon Scroll Strip (mos 3w 1 / mos 3w 2) */}
        <div
          data-testid="cyber-scroll-strip"
          onPointerDown={handleScrollStripDown}
          onPointerMove={handleScrollStripMove}
          onPointerUp={handleScrollStripUp}
          className="col-span-2 sm:col-span-1 h-64 sm:h-72 rounded-xl bg-[#0B1220] border border-[#FCEE0A]/40 flex flex-col items-center justify-between py-2 select-none touch-none cursor-ns-resize"
        >
          <button
            type="button"
            onClick={() => {
              cyberAudio.triggerHaptic(8);
              onScroll(-40, 'up');
            }}
            aria-label="Scroll Up"
            className="w-full py-1.5 flex items-center justify-center text-[#FCEE0A] hover:text-white cursor-pointer"
          >
            <ChevronUp className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setNaturalScroll((p) => !p)}
            title="Toggle Natural Scroll Direction"
            className="flex flex-col items-center gap-1 text-[#FCEE0A]/80 hover:text-[#FCEE0A] cursor-pointer"
          >
            <ChevronsUpDown className="w-4 h-4" />
            <span className="text-[9px] font-mono tracking-widest [writing-mode:vertical-rl]">
              {naturalScroll ? 'NAT SCROLL' : 'STD SCROLL'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              cyberAudio.triggerHaptic(8);
              onScroll(40, 'down');
            }}
            aria-label="Scroll Down"
            className="w-full py-1.5 flex items-center justify-center text-[#FCEE0A] hover:text-white cursor-pointer"
          >
            <ChevronDown className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Physical Cyberdeck Tri-Button Bar */}
      <div className="grid grid-cols-5 gap-2">
        <button
          type="button"
          onClick={() => {
            cyberAudio.playClickChirp('left');
            onCursorClick('left');
          }}
          className="col-span-2 min-h-[52px] rounded-xl bg-[#00F0FF]/15 hover:bg-[#00F0FF]/25 active:bg-[#00F0FF] active:text-[#05080F] border border-[#00F0FF] font-display font-bold text-sm text-[#00F0FF] transition-all flex items-center justify-center cursor-pointer whitespace-nowrap shadow-[0_0_15px_rgba(0,240,255,0.12)]"
        >
          Left Click
        </button>

        <button
          type="button"
          onClick={() => {
            cyberAudio.playClickChirp('key');
            onCursorClick('middle');
          }}
          className="col-span-1 min-h-[52px] rounded-xl bg-[#0B1220] hover:bg-[#FCEE0A]/20 active:bg-[#FCEE0A] active:text-[#05080F] border border-[#FCEE0A]/50 font-display font-semibold text-xs text-[#FCEE0A] transition-all flex items-center justify-center cursor-pointer whitespace-nowrap"
        >
          Scroll Click
        </button>

        <button
          type="button"
          onClick={() => {
            cyberAudio.playClickChirp('right');
            onCursorClick('right');
          }}
          className="col-span-2 min-h-[52px] rounded-xl bg-[#FF0055]/15 hover:bg-[#FF0055]/25 active:bg-[#FF0055] active:text-white border border-[#FF0055] font-display font-bold text-sm text-[#FF0055] transition-all flex items-center justify-center cursor-pointer whitespace-nowrap shadow-[0_0_15px_rgba(255,0,85,0.12)]"
        >
          Right Click
        </button>
      </div>
    </div>
  );
};
