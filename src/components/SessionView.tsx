import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { StatusBar } from '@capacitor/status-bar';
import { ScreenOrientation } from '@capacitor/screen-orientation';
import { KeepAwake } from '@capacitor-community/keep-awake';
import {
  Activity,
  ChevronUp,
  Gamepad2,
  Hand,
  Keyboard,
  Layers,
  Monitor,
  MousePointer2,
  PhoneOff,
  Sliders,
  Volume2,
  Wrench,
  ZoomOut,
} from 'lucide-react';
import {
  STREAM_PROFILES,
  type MonitorInfo,
  type MouseButton,
  type Permission,
  type PowerAction,
  type ShortcutId,
  type StreamProfileId,
} from '../../shared/protocol';
import type { ICyberLinkSession, SessionEvents, SessionState } from '../net/types';
import type { AppSettings } from '../utils/settings';
import { applyTrackpadAcceleration, mapLetterboxedPoint } from '../utils/mouseEngine';
import { playUiFeedback } from '../utils/feedback';
import { StatsHud } from './StatsHud';

const KeyboardOverlay = lazy(() =>
  import('./KeyboardOverlay').then((m) => ({ default: m.KeyboardOverlay }))
);
const ShortcutsMediaOverlay = lazy(() =>
  import('./ShortcutsMediaOverlay').then((m) => ({ default: m.ShortcutsMediaOverlay }))
);
const GamepadOverlay = lazy(() =>
  import('./GamepadOverlay').then((m) => ({ default: m.GamepadOverlay }))
);
const SessionToolsModal = lazy(() =>
  import('./SessionToolsModal').then((m) => ({ default: m.SessionToolsModal }))
);

type InputMode = 'trackpad' | 'direct';
type ActiveOverlay =
  | null
  | 'keyboard'
  | 'shortcuts'
  | 'gamepad'
  | 'monitors'
  | 'profile'
  | 'tools';

interface SessionViewProps {
  session: ICyberLinkSession;
  stream: MediaStream | null;
  sessionState: SessionState;
  settings: AppSettings;
  onUpdateCustomShortcuts: (next: ShortcutId[]) => void;
  onDisconnect: () => void;
}

interface TrackedPointer {
  id: number;
  type: string;
  x: number;
  y: number;
  startX: number;
  startY: number;
  startTime: number;
  penButton?: 'left' | 'right';
  mouseButton?: MouseButton;
}

function mapDomMouseButton(button: number): MouseButton | null {
  switch (button) {
    case 0: return 'left';
    case 1: return 'middle';
    case 2: return 'right';
    case 3: return 'x1';
    case 4: return 'x2';
    default: return null;
  }
}

export function SessionView({
  session,
  stream,
  sessionState,
  settings,
  onUpdateCustomShortcuts,
  onDisconnect,
}: SessionViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const zoomWrapperRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);

  const [inputMode, setInputMode] = useState<InputMode>('trackpad');
  const [overlay, setOverlay] = useState<ActiveOverlay>(null);
  const [dockVisible, setDockVisible] = useState(true);
  const [showStats, setShowStats] = useState(settings.showStats);
  const [audioMuted, setAudioMuted] = useState(true);
  const [isZoomed, setIsZoomed] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  // Host capabilities from 'hello'
  const [perms, setPerms] = useState<Permission[]>(['view', 'input', 'audio', 'clipboard']);
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [activeMonitor, setActiveMonitor] = useState<string>('');
  const [activeProfile, setActiveProfile] = useState<StreamProfileId>(settings.defaultStreamProfile);
  const [gamepadMode, setGamepadMode] = useState<'keyboard-map' | 'xinput' | 'none'>('keyboard-map');
  const [powerCaps, setPowerCaps] = useState<PowerAction[]>([]);
  const [shortcutsCap, setShortcutsCap] = useState(true);
  const [filesCap, setFilesCap] = useState(false);
  const [maxFileBytes, setMaxFileBytes] = useState(0);
  const [hostClipboard, setHostClipboard] = useState<string | null>(null);
  const [fileProgress, setFileProgress] = useState<SessionEvents['fileProgress'] | null>(null);

  // Hot-path refs (zero React re-renders during pointer moves)
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const inputModeRef = useRef(inputMode);
  inputModeRef.current = inputMode;
  const overlayRef = useRef(overlay);
  overlayRef.current = overlay;

  const pointersRef = useRef<Map<number, TrackedPointer>>(new Map());
  const maxFingersRef = useRef(0);
  const movedBeyondTapRef = useRef(false);
  const dragActiveRef = useRef(false);
  const holdTimerRef = useRef<number | null>(null);
  const threeFingerTimerRef = useRef<number | null>(null);
  const dockHideTimerRef = useRef<number | null>(null);
  const singleTapTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const scrollAccumRef = useRef({ x: 0, y: 0 });
  const edgeSwipeStartYRef = useRef<number | null>(null);

  // Cached rects for zero-reflow pointermove & pinch/pan coordinate mapping
  const videoRectRef = useRef<{ left: number; top: number; width: number; height: number } | null>(null);
  const baseVideoRectRef = useRef<{ left: number; top: number; width: number; height: number } | null>(null);
  const surfaceSizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });
  const refreshCachedRects = () => {
    const v = videoRef.current;
    if (v) {
      const r = v.getBoundingClientRect();
      videoRectRef.current = { left: r.left, top: r.top, width: r.width, height: r.height };
      const tf = transformRef.current;
      if (tf.scale <= 1.01) {
        baseVideoRectRef.current = { left: r.left, top: r.top, width: r.width, height: r.height };
      }
    }
    const s = surfaceRef.current;
    if (s) {
      const sr = s.getBoundingClientRect();
      surfaceSizeRef.current = { width: sr.width, height: sr.height };
    }
  };

  // Pinch-zoom & pan transform state (CSS transform-origin: 0 0)
  const isZoomedRef = useRef(false);
  const transformRef = useRef({ scale: 1, tx: 0, ty: 0 });
  const pinchStartRef = useRef<{ dist: number; midX: number; midY: number; scale: number; tx: number; ty: number } | null>(null);

  const applyTransform = (scale: number, tx: number, ty: number) => {
    const el = zoomWrapperRef.current;
    const clampedScale = Math.max(1, Math.min(4, scale));
    let nextTx = tx;
    let nextTy = ty;
    if (clampedScale <= 1.01) {
      nextTx = 0;
      nextTy = 0;
    } else if (surfaceSizeRef.current.width > 0) {
      const sw = surfaceSizeRef.current.width;
      const sh = surfaceSizeRef.current.height;
      const minX = sw * (1 - clampedScale);
      const minY = sh * (1 - clampedScale);
      nextTx = Math.max(minX, Math.min(0, nextTx));
      nextTy = Math.max(minY, Math.min(0, nextTy));
    }
    transformRef.current = { scale: clampedScale, tx: nextTx, ty: nextTy };
    if (el) {
      el.style.transform = `translate3d(${nextTx}px, ${nextTy}px, 0) scale(${clampedScale})`;
    }
    // Derive transformed video rect mathematically (zero synchronous DOM reflow during pinch/pan!)
    const base = baseVideoRectRef.current;
    if (base) {
      videoRectRef.current = {
        left: nextTx + base.left * clampedScale,
        top: nextTy + base.top * clampedScale,
        width: base.width * clampedScale,
        height: base.height * clampedScale,
      };
    }
    const zoomedNow = clampedScale > 1.02;
    if (zoomedNow !== isZoomedRef.current) {
      isZoomedRef.current = zoomedNow;
      setIsZoomed(zoomedNow);
    }
  };

  const resetZoom = () => {
    applyTransform(1, 0, 0);
  };

  const revealDock = () => {
    setDockVisible(true);
    if (dockHideTimerRef.current) window.clearTimeout(dockHideTimerRef.current);
    dockHideTimerRef.current = window.setTimeout(() => {
      if (!overlayRef.current) setDockVisible(false);
    }, 3000);
  };

  // Auto-hide dock timer
  useEffect(() => {
    revealDock();
    return () => {
      if (dockHideTimerRef.current) window.clearTimeout(dockHideTimerRef.current);
    };
  }, [overlay]);

  // Attach MediaStream to <video> and keep cached rects fresh via ResizeObserver
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.srcObject !== stream) {
      v.srcObject = stream;
    }
    if (stream) {
      v.play().catch(() => {});
    }
    refreshCachedRects();
  }, [stream]);

  useEffect(() => {
    refreshCachedRects();
    const onResize = () => refreshCachedRects();
    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => refreshCachedRects());
      if (surfaceRef.current) ro.observe(surfaceRef.current);
      if (videoRef.current) ro.observe(videoRef.current);
    }
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      ro?.disconnect();
    };
  }, []);

  // Streaming lifecycle: data-streaming, KeepAwake, StatusBar, Orientation, Fullscreen
  useEffect(() => {
    document.documentElement.dataset.streaming = 'true';

    if (Capacitor.isNativePlatform()) {
      StatusBar.hide().catch(() => {});
      ScreenOrientation.unlock().catch(() => {});
    }
    if (settings.keepAwake) {
      KeepAwake.keepAwake().catch(() => {});
    }

    return () => {
      delete document.documentElement.dataset.streaming;
      if (Capacitor.isNativePlatform()) {
        StatusBar.show().catch(() => {});
      }
      KeepAwake.allowSleep().catch(() => {});
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    };
  }, [settings.keepAwake]);

  // Subscribe to session control events
  useEffect(() => {
    const offHello = session.on('hello', (h) => {
      setPerms(h.perms);
      setMonitors(h.monitors);
      setActiveMonitor(h.activeMonitor);
      setActiveProfile(h.profile);
      setGamepadMode(h.caps.gamepad);
      setPowerCaps(h.caps.power);
      setShortcutsCap(h.caps.shortcuts);
      setFilesCap(h.caps.files);
      setMaxFileBytes(h.caps.maxFileBytes);
    });
    const offMon = session.on('monitor', (id) => setActiveMonitor(id));
    const offProf = session.on('profile', (id) => setActiveProfile(id));
    const offClip = session.on('clipboard', (text) => setHostClipboard(text));
    const offFile = session.on('fileProgress', (p) => setFileProgress(p));
    return () => {
      offHello();
      offMon();
      offProf();
      offClip();
      offFile();
    };
  }, [session]);

  // Physical keyboard capture (DeX / Bluetooth / desktop)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (overlayRef.current !== null) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'F12' || (e.ctrlKey && e.shiftKey && e.code === 'KeyI')) return;
      e.preventDefault();
      if (!e.repeat) session.key(e.code, true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (overlayRef.current !== null) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      e.preventDefault();
      session.key(e.code, false);
    };
    const onBlur = () => session.releaseAll();
    const onVis = () => {
      if (document.hidden) session.releaseAll();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVis);
      session.releaseAll();
    };
  }, [session]);

  const unlockAudioAndFullscreen = () => {
    const v = videoRef.current;
    if (v && settingsRef.current.audio && v.muted) {
      v.muted = false;
      v.play().catch(() => {});
      setAudioMuted(false);
    }
    if (!document.fullscreenElement && surfaceRef.current?.requestFullscreen && !Capacitor.isNativePlatform()) {
      // Only request fullscreen on mobile/touch or explicit gesture if not already
      if (window.matchMedia('(pointer: coarse)').matches) {
        surfaceRef.current.requestFullscreen().catch(() => {});
      }
    }
  };

  const mapPoint = (clientX: number, clientY: number) => {
    const v = videoRef.current;
    if (!v) return null;
    if (!videoRectRef.current) {
      refreshCachedRects();
    }
    const rect = videoRectRef.current;
    if (!rect) return null;
    return mapLetterboxedPoint(
      clientX,
      clientY,
      rect,
      v.videoWidth,
      v.videoHeight
    );
  };

  const clearTimers = () => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (threeFingerTimerRef.current) {
      window.clearTimeout(threeFingerTimerRef.current);
      threeFingerTimerRef.current = null;
    }
  };

  const clearPendingTap = () => {
    if (singleTapTimerRef.current) {
      window.clearTimeout(singleTapTimerRef.current);
      singleTapTimerRef.current = null;
    }
    lastTapRef.current = null;
  };

  useEffect(() => {
    return () => {
      clearTimers();
      clearPendingTap();
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    unlockAudioAndFullscreen();
    if (e.target !== surfaceRef.current && e.target !== videoRef.current) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    const now = performance.now();

    // S Pen / Stylus: direct-touch + barrel button
    if (e.pointerType === 'pen') {
      const penButton: 'left' | 'right' = (e.buttons & 2) !== 0 ? 'right' : 'left';
      const pt = mapPoint(e.clientX, e.clientY);
      if (pt) {
        session.absMove(pt.nx, pt.ny);
        session.button(penButton, true);
      }
      pointersRef.current.set(e.pointerId, {
        id: e.pointerId,
        type: 'pen',
        x: e.clientX,
        y: e.clientY,
        startX: e.clientX,
        startY: e.clientY,
        startTime: now,
        penButton,
      });
      return;
    }

    // Physical mouse (Desktop / Samsung DeX): direct absolute move + button
    if (e.pointerType === 'mouse') {
      const mouseButton = mapDomMouseButton(e.button);
      const pt = mapPoint(e.clientX, e.clientY);
      if (pt) session.absMove(pt.nx, pt.ny);
      if (mouseButton) session.button(mouseButton, true);
      pointersRef.current.set(e.pointerId, {
        id: e.pointerId,
        type: 'mouse',
        x: e.clientX,
        y: e.clientY,
        startX: e.clientX,
        startY: e.clientY,
        startTime: now,
        mouseButton: mouseButton ?? undefined,
      });
      return;
    }

    // Bottom edge-swipe detection
    if (e.clientY > window.innerHeight - 48) {
      edgeSwipeStartYRef.current = e.clientY;
    } else {
      edgeSwipeStartYRef.current = null;
    }

    const p: TrackedPointer = {
      id: e.pointerId,
      type: e.pointerType,
      x: e.clientX,
      y: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
      startTime: now,
    };
    pointersRef.current.set(e.pointerId, p);
    const count = pointersRef.current.size;
    if (count > maxFingersRef.current) maxFingersRef.current = count;

    if (count === 1) {
      movedBeyondTapRef.current = false;
      dragActiveRef.current = false;
      scrollAccumRef.current = { x: 0, y: 0 };

      if (inputModeRef.current === 'direct') {
        const pt = mapPoint(e.clientX, e.clientY);
        if (pt) session.absMove(pt.nx, pt.ny);
      }

      holdTimerRef.current = window.setTimeout(() => {
        if (pointersRef.current.size === 1 && !movedBeyondTapRef.current) {
          if (inputModeRef.current === 'trackpad') {
            dragActiveRef.current = true;
            session.button('left', true);
            playUiFeedback('click');
          } else {
            // Direct touch long press = right click
            movedBeyondTapRef.current = true;
            session.click('right');
            playUiFeedback('right');
          }
        }
      }, inputModeRef.current === 'trackpad' ? 280 : 420);
    } else {
      if (holdTimerRef.current) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      if (count === 2) {
        const [a, b] = Array.from(pointersRef.current.values());
        pinchStartRef.current = {
          dist: Math.hypot(b.x - a.x, b.y - a.y),
          midX: (a.x + b.x) / 2,
          midY: (a.y + b.y) / 2,
          ...transformRef.current,
        };
      }
      if (count === 3) {
        threeFingerTimerRef.current = window.setTimeout(() => {
          if (pointersRef.current.size === 3 && !movedBeyondTapRef.current) {
            playUiFeedback('mode');
            revealDock();
          }
        }, 420);
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const tracked = pointersRef.current.get(e.pointerId);

    // S Pen hover (no buttons pressed) or drag, and physical mouse hover/drag
    if (e.pointerType === 'pen' || e.pointerType === 'mouse') {
      const coalesced = e.nativeEvent.getCoalescedEvents?.();
      const last = coalesced && coalesced.length > 0 ? coalesced[coalesced.length - 1] : e.nativeEvent;
      const pt = mapPoint(last.clientX, last.clientY);
      if (pt) session.absMove(pt.nx, pt.ny);
      return;
    }

    if (!tracked) return;

    // Edge-swipe up to reveal dock
    if (edgeSwipeStartYRef.current !== null && edgeSwipeStartYRef.current - e.clientY > 36) {
      edgeSwipeStartYRef.current = null;
      revealDock();
    }

    const coalesced = e.nativeEvent.getCoalescedEvents?.();
    const events = coalesced && coalesced.length > 0 ? coalesced : [e.nativeEvent];

    if (pointersRef.current.size === 1) {
      let totalDx = 0;
      let totalDy = 0;
      for (const ev of events) {
        totalDx += ev.clientX - tracked.x;
        totalDy += ev.clientY - tracked.y;
        tracked.x = ev.clientX;
        tracked.y = ev.clientY;
      }

      if (Math.hypot(tracked.x - tracked.startX, tracked.y - tracked.startY) > 8) {
        movedBeyondTapRef.current = true;
        clearPendingTap();
        if (holdTimerRef.current) {
          window.clearTimeout(holdTimerRef.current);
          holdTimerRef.current = null;
        }
      }

      if (inputModeRef.current === 'trackpad') {
        if (totalDx !== 0 || totalDy !== 0) {
          const { dx, dy } = applyTrackpadAcceleration(
            totalDx,
            totalDy,
            settingsRef.current.trackpadSensitivity,
            settingsRef.current.trackpadAcceleration
          );
          session.relMove(dx, dy);
        }
      } else {
        if (movedBeyondTapRef.current && !dragActiveRef.current) {
          dragActiveRef.current = true;
          session.button('left', true);
        }
        const pt = mapPoint(tracked.x, tracked.y);
        if (pt) session.absMove(pt.nx, pt.ny);
      }
      return;
    }

    if (pointersRef.current.size === 2) {
      const prevX = tracked.x;
      const prevY = tracked.y;
      const last = events[events.length - 1];
      tracked.x = last.clientX;
      tracked.y = last.clientY;

      const [a, b] = Array.from(pointersRef.current.values());
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      const ps = pinchStartRef.current;

      if (ps && Math.abs(dist - ps.dist) > 18) {
        // Pinch zoom + pan
        movedBeyondTapRef.current = true;
        const nextScale = Math.max(1, Math.min(4, ps.scale * (dist / Math.max(1, ps.dist))));
        const ratio = nextScale / ps.scale;
        const nextTx = midX - (ps.midX - ps.tx) * ratio;
        const nextTy = midY - (ps.midY - ps.ty) * ratio;
        applyTransform(nextScale, nextTx, nextTy);
      } else if (inputModeRef.current === 'trackpad') {
        // Two-finger scroll
        const dx = tracked.x - prevX;
        const dy = tracked.y - prevY;
        if (Math.hypot(dx, dy) > 1) movedBeyondTapRef.current = true;
        const sign = settingsRef.current.naturalScrolling ? 1 : -1;
        scrollAccumRef.current.x += dx * 2.5 * sign;
        scrollAccumRef.current.y += dy * 2.5 * sign;
        if (Math.abs(scrollAccumRef.current.x) >= 12 || Math.abs(scrollAccumRef.current.y) >= 12) {
          session.wheel(
            Math.round(scrollAccumRef.current.x),
            Math.round(scrollAccumRef.current.y)
          );
          scrollAccumRef.current = { x: 0, y: 0 };
        }
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const tracked = pointersRef.current.get(e.pointerId);
    if (e.pointerType === 'pen') {
      session.button(tracked?.penButton ?? 'left', false);
      pointersRef.current.delete(e.pointerId);
      return;
    }
    if (e.pointerType === 'mouse') {
      const btn = tracked?.mouseButton ?? mapDomMouseButton(e.button);
      if (btn) session.button(btn, false);
      pointersRef.current.delete(e.pointerId);
      return;
    }

    pointersRef.current.delete(e.pointerId);
    clearTimers();
    clearPendingTap();

    if (dragActiveRef.current) {
      session.button('left', false);
      dragActiveRef.current = false;
    }

    if (pointersRef.current.size === 0) {
      const elapsed = tracked ? performance.now() - tracked.startTime : 999;
      if (!movedBeyondTapRef.current && elapsed < 260) {
        if (maxFingersRef.current === 1) {
          const isRightDoubleTap =
            inputModeRef.current === 'trackpad' &&
            settingsRef.current.doubleTapAction === 'right-click';
          if (isRightDoubleTap && tracked) {
            const now = performance.now();
            const prev = lastTapRef.current;
            if (
              prev &&
              now - prev.time <= 220 &&
              Math.hypot(tracked.x - prev.x, tracked.y - prev.y) <= 28
            ) {
              clearPendingTap();
              session.click('right');
              playUiFeedback('right');
            } else {
              clearPendingTap();
              lastTapRef.current = { time: now, x: tracked.x, y: tracked.y };
              singleTapTimerRef.current = window.setTimeout(() => {
                singleTapTimerRef.current = null;
                lastTapRef.current = null;
                session.click('left');
                playUiFeedback('click');
              }, 150);
            }
          } else {
            if (inputModeRef.current === 'direct' && tracked) {
              const pt = mapPoint(tracked.x, tracked.y);
              if (pt) session.absMove(pt.nx, pt.ny);
            }
            session.click('left');
            playUiFeedback('click');
          }
        } else if (maxFingersRef.current === 2) {
          clearPendingTap();
          session.click('right');
          playUiFeedback('right');
        } else if (maxFingersRef.current === 3) {
          clearPendingTap();
          session.click('middle');
          playUiFeedback('click');
        }
      }
      maxFingersRef.current = 0;
      pinchStartRef.current = null;
      edgeSwipeStartYRef.current = null;
    }
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const tracked = pointersRef.current.get(e.pointerId);
    if (tracked?.type === 'pen') {
      session.button(tracked.penButton ?? 'left', false);
    } else if (tracked?.type === 'mouse' && tracked.mouseButton) {
      session.button(tracked.mouseButton, false);
    }
    pointersRef.current.delete(e.pointerId);
    clearTimers();
    clearPendingTap();
    if (dragActiveRef.current) {
      session.button('left', false);
      dragActiveRef.current = false;
    }
    if (pointersRef.current.size === 0) {
      maxFingersRef.current = 0;
      pinchStartRef.current = null;
      edgeSwipeStartYRef.current = null;
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (overlayRef.current !== null) return;
    const dx = Math.round(-e.deltaX);
    const dy = Math.round(-e.deltaY);
    if (dx !== 0 || dy !== 0) {
      session.wheel(dx, dy);
    }
  };

  const canInput = perms.includes('input');
  const canView = perms.includes('view');

  return (
    <div
      ref={surfaceRef}
      tabIndex={0}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onWheel={handleWheel}
      onContextMenu={(e) => e.preventDefault()}
      style={{ touchAction: 'none' }}
      className="fixed inset-0 bg-[#05070A] overflow-hidden select-none outline-none"
    >
      {/* Zoom/Pan Video Wrapper */}
      <div
        ref={zoomWrapperRef}
        style={{ transformOrigin: '0 0', willChange: 'transform' }}
        className="w-full h-full flex items-center justify-center pointer-events-none"
      >
        <video
          ref={videoRef}
          playsInline
          autoPlay
          muted
          onLoadedMetadata={() => refreshCachedRects()}
          className="w-full h-full object-contain pointer-events-none"
        />
      </div>

      {/* Degraded / Reconnecting banner with instant manual retry */}
      {(sessionState === 'reconnecting' || sessionState === 'degraded') && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="fixed top-3 right-3 z-30 cl-glass rounded-xl px-3 py-1.5 flex items-center gap-2 text-xs font-medium text-[var(--cl-amber)] border border-[rgba(255,176,32,0.35)]"
        >
          <span>
            {sessionState === 'degraded' ? 'Link degraded…' : 'Reconnecting…'}
          </span>
          <button
            type="button"
            onClick={() => {
              playUiFeedback('click');
              session.retryNow();
            }}
            className="cl-btn px-2 py-0.5 rounded-lg bg-[rgba(255,176,32,0.2)] text-[var(--cl-text)] text-[10px] font-mono uppercase tracking-wider"
          >
            Retry
          </button>
        </div>
      )}

      {/* Unmute audio pill if audio is enabled and still muted */}
      {settings.audio && audioMuted && (
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => {
            unlockAudioAndFullscreen();
            playUiFeedback('click');
          }}
          className="cl-btn fixed top-3 right-3 z-30 cl-glass rounded-xl px-3 min-h-[40px] flex items-center gap-2 text-xs font-medium text-[var(--cl-accent)]"
        >
          <Volume2 className="w-4 h-4" />
          <span>Tap for Audio</span>
        </button>
      )}

      {/* Reset Zoom pill */}
      {isZoomed && (
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => {
            playUiFeedback('click');
            resetZoom();
          }}
          className="cl-btn fixed top-14 right-3 z-30 cl-glass rounded-xl px-3 min-h-[40px] flex items-center gap-1.5 text-xs font-medium text-[var(--cl-text)]"
        >
          <ZoomOut className="w-4 h-4 text-[var(--cl-accent)]" />
          <span>Reset Zoom</span>
        </button>
      )}

      {/* Isolated 1 Hz Stats HUD */}
      {showStats && <StatsHud session={session} />}

      {/* Subtle reveal handle when dock is hidden */}
      {!dockVisible && !overlay && (
        <button
          type="button"
          aria-label="Show controls dock"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => {
            playUiFeedback('click');
            revealDock();
          }}
          className="fixed bottom-2 left-1/2 -translate-x-1/2 z-30 px-4 py-1.5 rounded-full bg-white/10 text-white/60 hover:text-white flex items-center gap-1 text-[10px] font-mono uppercase tracking-wider"
        >
          <ChevronUp className="w-3.5 h-3.5" />
          <span>Dock</span>
        </button>
      )}

      {/* Floating Bottom Dock */}
      {dockVisible && !overlay && (
        <div
          className="fixed inset-x-0 bottom-0 z-30 flex justify-center px-3 pb-safe pointer-events-none"
          onPointerDown={(e) => {
            e.stopPropagation();
            revealDock();
          }}
        >
          <div className="pointer-events-auto cl-glass rounded-2xl p-1.5 flex items-center gap-1 overflow-x-auto no-scrollbar max-w-full">
            <DockButton
              icon={inputMode === 'trackpad' ? MousePointer2 : Hand}
              label={inputMode === 'trackpad' ? 'Trackpad' : 'Direct'}
              active
              onClick={() => {
                playUiFeedback('mode');
                setInputMode((m) => (m === 'trackpad' ? 'direct' : 'trackpad'));
              }}
            />
            <DockButton
              icon={Keyboard}
              label="Keys"
              disabled={!canInput}
              onClick={() => {
                playUiFeedback('click');
                setOverlay('keyboard');
              }}
            />
            <DockButton
              icon={Layers}
              label="Deck"
              disabled={!canInput}
              onClick={() => {
                playUiFeedback('click');
                setOverlay('shortcuts');
              }}
            />
            <DockButton
              icon={Gamepad2}
              label={gamepadMode === 'none' ? 'No Pad' : 'Gamepad'}
              disabled={!canInput || gamepadMode === 'none'}
              onClick={() => {
                playUiFeedback('click');
                setOverlay('gamepad');
              }}
            />
            <DockButton
              icon={Monitor}
              label="Display"
              disabled={!canView || monitors.length === 0}
              onClick={() => {
                playUiFeedback('click');
                setOverlay('monitors');
              }}
            />
            <DockButton
              icon={Sliders}
              label={STREAM_PROFILES[activeProfile]?.label ?? 'Quality'}
              disabled={!canView}
              onClick={() => {
                playUiFeedback('click');
                setOverlay('profile');
              }}
            />
            <DockButton
              icon={Wrench}
              label="Tools"
              onClick={() => {
                playUiFeedback('click');
                setOverlay('tools');
              }}
            />
            <DockButton
              icon={Activity}
              label="Stats"
              active={showStats}
              onClick={() => {
                playUiFeedback('click');
                setShowStats((s) => !s);
              }}
            />
            <DockButton
              icon={PhoneOff}
              label="End"
              danger
              onClick={() => {
                playUiFeedback('click');
                setConfirmDisconnect(true);
              }}
            />
          </div>
        </div>
      )}

      {/* Disconnect Confirmation */}
      {confirmDisconnect && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="cl-glass rounded-2xl border border-[var(--cl-border)] p-6 max-w-sm w-full text-center">
            <h3 className="text-base font-semibold text-[var(--cl-text)] mb-1.5">
              Disconnect Session?
            </h3>
            <p className="text-xs text-[var(--cl-text-muted)] mb-5">
              End the remote desktop stream from {session.host.hostName}.
            </p>
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmDisconnect(false)}
                className="cl-btn flex-1 min-h-[44px] rounded-xl cl-card text-sm font-medium text-[var(--cl-text)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  playUiFeedback('power');
                  setConfirmDisconnect(false);
                  onDisconnect();
                }}
                className="cl-btn flex-1 min-h-[44px] rounded-xl bg-[var(--cl-crimson)] text-white text-sm font-semibold"
              >
                Disconnect
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lazy-Loaded Overlays */}
      <Suspense fallback={null}>
        {overlay === 'keyboard' && (
          <KeyboardOverlay session={session} onClose={() => setOverlay(null)} />
        )}
        {overlay === 'shortcuts' && (
          <ShortcutsMediaOverlay
            session={session}
            canInput={canInput}
            canShortcuts={shortcutsCap}
            customShortcuts={settings.customShortcuts}
            onUpdateCustomShortcuts={onUpdateCustomShortcuts}
            onClose={() => setOverlay(null)}
          />
        )}
        {overlay === 'gamepad' && (
          <GamepadOverlay
            session={session}
            gamepadMode={gamepadMode}
            onClose={() => setOverlay(null)}
          />
        )}
        {(overlay === 'monitors' || overlay === 'profile' || overlay === 'tools') && (
          <SessionToolsModal
            session={session}
            section={overlay}
            monitors={monitors}
            activeMonitor={activeMonitor}
            activeProfile={activeProfile}
            perms={perms}
            powerCaps={powerCaps}
            filesSupported={filesCap}
            maxFileBytes={maxFileBytes}
            hostClipboard={hostClipboard}
            fileProgress={fileProgress}
            onClose={() => setOverlay(null)}
          />
        )}
      </Suspense>
    </div>
  );
}

function DockButton({
  icon: Icon,
  label,
  active,
  danger,
  disabled,
  onClick,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  active?: boolean;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`cl-btn shrink-0 flex flex-col items-center justify-center gap-0.5 px-3 min-w-[54px] min-h-[48px] rounded-xl text-[10px] font-medium transition-colors ${
        disabled
          ? 'opacity-35 cursor-not-allowed text-[var(--cl-text-muted)]'
          : danger
            ? 'text-[var(--cl-crimson)] hover:bg-[rgba(255,42,77,0.14)]'
            : active
              ? 'bg-[var(--cl-accent-dim)] text-[var(--cl-accent)]'
              : 'text-[var(--cl-text-muted)] hover:text-[var(--cl-text)]'
      }`}
    >
      <Icon className="w-4 h-4" />
      <span className="truncate max-w-[60px]">{label}</span>
    </button>
  );
}
