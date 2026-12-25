import {
  SHORTCUTS,
  type GamepadSnapshot,
  type MediaAction,
  type MouseButton,
  type ShortcutId,
} from '../../../../shared/protocol.ts';
import { DEFAULT_GAMEPAD_MAPPING, GamepadMapper } from './gamepadMapper.ts';
import { KEY_MAP, MEDIA_VK } from './keymap.ts';
import type {
  Bounds,
  GamepadMappingEntry,
  InputBackend,
  InputInjector,
  InputRecord,
  KeyboardInputRecord,
  MouseInputRecord,
} from './types.ts';
import { createWin32Backend } from './win32Backend.ts';

export type {
  Bounds,
  GamepadMappingEntry,
  InputBackend,
  InputInjector,
  InputRecord,
  KeyboardInputRecord,
  MouseInputRecord,
};
export { DEFAULT_GAMEPAD_MAPPING, KEY_MAP, MEDIA_VK };

const SM_XVIRTUALSCREEN = 76;
const SM_YVIRTUALSCREEN = 77;
const SM_CXVIRTUALSCREEN = 78;
const SM_CYVIRTUALSCREEN = 79;

const MOUSEEVENTF_MOVE = 0x0001;
const MOUSEEVENTF_LEFTDOWN = 0x0002;
const MOUSEEVENTF_LEFTUP = 0x0004;
const MOUSEEVENTF_RIGHTDOWN = 0x0008;
const MOUSEEVENTF_RIGHTUP = 0x0010;
const MOUSEEVENTF_MIDDLEDOWN = 0x0020;
const MOUSEEVENTF_MIDDLEUP = 0x0040;
const MOUSEEVENTF_XDOWN = 0x0080;
const MOUSEEVENTF_XUP = 0x0100;
const MOUSEEVENTF_WHEEL = 0x0800;
const MOUSEEVENTF_HWHEEL = 0x1000;
const MOUSEEVENTF_VIRTUALDESK = 0x4000;
const MOUSEEVENTF_ABSOLUTE = 0x8000;

const XBUTTON1 = 0x0001;
const XBUTTON2 = 0x0002;

const KEYEVENTF_EXTENDEDKEY = 0x0001;
const KEYEVENTF_KEYUP = 0x0002;
const KEYEVENTF_UNICODE = 0x0004;
const KEYEVENTF_SCANCODE = 0x0008;

const MAX_WHEEL = 2400;
const MAX_REL_MOVE = 32767;

const clampNum = (v: number, lo: number, hi: number): number =>
  Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : 0;

const clampInt = (v: number, lo: number, hi: number): number =>
  Math.round(clampNum(v, lo, hi));

function makeMouseButtonRecord(b: MouseButton, down: boolean): MouseInputRecord {
  let dwFlags: number;
  let mouseData = 0;

  switch (b) {
    case 'left':
      dwFlags = down ? MOUSEEVENTF_LEFTDOWN : MOUSEEVENTF_LEFTUP;
      break;
    case 'right':
      dwFlags = down ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_RIGHTUP;
      break;
    case 'middle':
      dwFlags = down ? MOUSEEVENTF_MIDDLEDOWN : MOUSEEVENTF_MIDDLEUP;
      break;
    case 'x1':
      dwFlags = down ? MOUSEEVENTF_XDOWN : MOUSEEVENTF_XUP;
      mouseData = XBUTTON1;
      break;
    case 'x2':
      dwFlags = down ? MOUSEEVENTF_XDOWN : MOUSEEVENTF_XUP;
      mouseData = XBUTTON2;
      break;
  }

  return { type: 0, dx: 0, dy: 0, mouseData, dwFlags };
}

export function createInputInjector(opts?: {
  backend?: InputBackend;
  log?: (...a: unknown[]) => void;
  now?: () => number;
}): InputInjector {
  const log = opts?.log;
  const backend = opts?.backend ?? createWin32Backend(log);
  const available = backend !== null;
  const gamepadMode: 'keyboard-map' | 'xinput' | 'none' = available ? 'keyboard-map' : 'none';

  if (available && backend.hasViGEmBus?.()) {
    log?.('[input] ViGEmBus driver detected (reporting only; using keyboard-map mode)');
  }

  const heldKeys = new Set<string>();
  const heldButtons = new Set<MouseButton>();
  const unknownCodesWarned = new Set<string>();
  const gamepadMapper = new GamepadMapper(opts?.now);
  const getNow = opts?.now ?? (() => Date.now());

  // Cache virtual desktop metrics to avoid 4 FFI calls per absMove
  let cachedMetrics: { vx: number; vy: number; vw: number; vh: number; fetchedAt: number } | null = null;
  function getVirtualMetrics(): { vx: number; vy: number; vw: number; vh: number } {
    const t = getNow();
    if (!cachedMetrics || t - cachedMetrics.fetchedAt > 2000) {
      cachedMetrics = {
        vx: backend!.getSystemMetrics(SM_XVIRTUALSCREEN),
        vy: backend!.getSystemMetrics(SM_YVIRTUALSCREEN),
        vw: backend!.getSystemMetrics(SM_CXVIRTUALSCREEN),
        vh: backend!.getSystemMetrics(SM_CYVIRTUALSCREEN),
        fetchedAt: t,
      };
    }
    return cachedMetrics;
  }

  function buildKeyRecord(code: string, down: boolean): KeyboardInputRecord | null {
    const spec = KEY_MAP[code];
    if (!spec) {
      if (!unknownCodesWarned.has(code)) {
        unknownCodesWarned.add(code);
        log?.(`[input] Ignoring unknown KeyboardEvent.code: ${code}`);
      }
      return null;
    }

    let dwFlags = 0;
    if (spec.scan !== 0) dwFlags |= KEYEVENTF_SCANCODE;
    if (spec.extended) dwFlags |= KEYEVENTF_EXTENDEDKEY;
    if (!down) dwFlags |= KEYEVENTF_KEYUP;

    return {
      type: 1,
      wVk: spec.vk,
      wScan: spec.scan,
      dwFlags,
    };
  }

  return {
    available,
    gamepadMode,

    relMove(dx: number, dy: number): void {
      if (!available) return;
      const ix = clampInt(dx, -MAX_REL_MOVE, MAX_REL_MOVE);
      const iy = clampInt(dy, -MAX_REL_MOVE, MAX_REL_MOVE);
      if (ix === 0 && iy === 0) return;
      backend.sendInputs([
        { type: 0, dx: ix, dy: iy, mouseData: 0, dwFlags: MOUSEEVENTF_MOVE },
      ]);
    },

    absMove(nx: number, ny: number, bounds: Bounds): void {
      if (!available) return;
      if (
        !Number.isFinite(nx) ||
        !Number.isFinite(ny) ||
        !Number.isFinite(bounds.x) ||
        !Number.isFinite(bounds.y) ||
        !Number.isFinite(bounds.width) ||
        !Number.isFinite(bounds.height) ||
        bounds.width <= 0 ||
        bounds.height <= 0
      ) {
        return;
      }

      const cx = clampNum(nx, 0, 1);
      const cy = clampNum(ny, 0, 1);

      const px = bounds.x + cx * Math.max(0, bounds.width - 1);
      const py = bounds.y + cy * Math.max(0, bounds.height - 1);

      const { vx, vy, vw, vh } = getVirtualMetrics();

      const absX = vw > 1 ? clampInt(((px - vx) * 65535) / (vw - 1), 0, 65535) : 0;
      const absY = vh > 1 ? clampInt(((py - vy) * 65535) / (vh - 1), 0, 65535) : 0;

      backend.sendInputs([
        {
          type: 0,
          dx: absX,
          dy: absY,
          mouseData: 0,
          dwFlags: MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
        },
      ]);
    },

    button(b: MouseButton, down: boolean): void {
      if (!available) return;
      if (down) {
        heldButtons.add(b);
      } else {
        heldButtons.delete(b);
      }
      backend.sendInputs([makeMouseButtonRecord(b, down)]);
    },

    wheel(dx: number, dy: number): void {
      if (!available) return;
      const ix = clampInt(dx, -MAX_WHEEL, MAX_WHEEL);
      const iy = clampInt(dy, -MAX_WHEEL, MAX_WHEEL);
      const records: MouseInputRecord[] = [];
      if (iy !== 0) {
        records.push({
          type: 0,
          dx: 0,
          dy: 0,
          mouseData: iy >>> 0,
          dwFlags: MOUSEEVENTF_WHEEL,
        });
      }
      if (ix !== 0) {
        records.push({
          type: 0,
          dx: 0,
          dy: 0,
          mouseData: ix >>> 0,
          dwFlags: MOUSEEVENTF_HWHEEL,
        });
      }
      if (records.length > 0) {
        backend.sendInputs(records);
      }
    },

    key(code: string, down: boolean): void {
      if (!available) return;
      const rec = buildKeyRecord(code, down);
      if (!rec) return;
      if (down) {
        heldKeys.add(code);
      } else {
        heldKeys.delete(code);
      }
      backend.sendInputs([rec]);
    },

    text(s: string): void {
      if (!available || !s) return;
      const records: KeyboardInputRecord[] = [];

      for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (ch === '\r' || ch === '\n') {
          if (ch === '\r' && s[i + 1] === '\n') {
            i++;
          }
          const enterDown = buildKeyRecord('Enter', true);
          const enterUp = buildKeyRecord('Enter', false);
          if (enterDown && enterUp) {
            records.push(enterDown, enterUp);
          }
          continue;
        }

        const codeUnit = s.charCodeAt(i);
        records.push(
          { type: 1, wVk: 0, wScan: codeUnit, dwFlags: KEYEVENTF_UNICODE },
          { type: 1, wVk: 0, wScan: codeUnit, dwFlags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP },
        );
      }

      if (records.length > 0) {
        backend.sendInputs(records);
      }
    },

    media(a: MediaAction): void {
      if (!available) return;
      const vk = MEDIA_VK[a];
      if (!vk) return;
      backend.sendInputs([
        { type: 1, wVk: vk, wScan: 0, dwFlags: 0 },
        { type: 1, wVk: vk, wScan: 0, dwFlags: KEYEVENTF_KEYUP },
      ]);
    },

    shortcut(id: ShortcutId): void {
      if (!available) return;
      const chord: readonly string[] = SHORTCUTS[id];
      if (!chord || chord.length === 0) return;

      const records: KeyboardInputRecord[] = [];
      for (let i = 0; i < chord.length; i++) {
        const downRec = buildKeyRecord(chord[i], true);
        if (downRec) records.push(downRec);
      }
      for (let i = chord.length - 1; i >= 0; i--) {
        const upRec = buildKeyRecord(chord[i], false);
        if (upRec) records.push(upRec);
      }

      if (records.length > 0) {
        backend.sendInputs(records);
      }
    },

    gamepad(s: GamepadSnapshot): void {
      if (!available) return;
      const diff = gamepadMapper.process(s);
      const records: InputRecord[] = [];

      for (const kt of diff.keyTransitions) {
        const rec = buildKeyRecord(kt.code, kt.down);
        if (rec) {
          records.push(rec);
          if (kt.down) heldKeys.add(kt.code);
          else heldKeys.delete(kt.code);
        }
      }

      for (const bt of diff.buttonTransitions) {
        records.push(makeMouseButtonRecord(bt.button, bt.down));
        if (bt.down) heldButtons.add(bt.button);
        else heldButtons.delete(bt.button);
      }

      if (diff.relMove) {
        records.push({
          type: 0,
          dx: diff.relMove.dx,
          dy: diff.relMove.dy,
          mouseData: 0,
          dwFlags: MOUSEEVENTF_MOVE,
        });
      }

      if (records.length > 0) {
        backend.sendInputs(records);
      }
    },

    releaseAll(): void {
      if (!available) return;
      const records: InputRecord[] = [];

      for (const code of heldKeys) {
        const rec = buildKeyRecord(code, false);
        if (rec) records.push(rec);
      }
      heldKeys.clear();

      for (const btn of heldButtons) {
        records.push(makeMouseButtonRecord(btn, false));
      }
      heldButtons.clear();
      gamepadMapper.reset();

      if (records.length > 0) {
        backend.sendInputs(records);
      }
    },

    lockWorkstation(): boolean {
      if (!available) return false;
      return backend.lockWorkStation();
    },

    invalidateMetrics(): void {
      cachedMetrics = null;
    },
  };
}
