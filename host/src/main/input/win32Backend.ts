import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { InputBackend, InputRecord } from './types.ts';

export const EXPECTED_INPUT_SIZE_X64 = 40;

interface Win32Bindings {
  inputSize: number;
  sendInputs: (inputs: readonly InputRecord[]) => number;
  getSystemMetrics: (index: number) => number;
  lockWorkStation: () => boolean;
  getCursorPos: () => { x: number; y: number } | null;
}

let cachedBindings: Win32Bindings | null | undefined;

function loadKoffi(): typeof import('koffi') {
  if (typeof require === 'function') {
    return require('koffi');
  }
  const hostPkg = path.join(process.cwd(), 'host', 'package.json');
  const basePkg = fs.existsSync(hostPkg) ? hostPkg : path.join(process.cwd(), 'package.json');
  const req = createRequire(pathToFileURL(basePkg).href);
  return req('koffi');
}

function initWin32Bindings(log?: (...a: unknown[]) => void): Win32Bindings | null {
  if (cachedBindings !== undefined) return cachedBindings;
  if (process.platform !== 'win32') {
    cachedBindings = null;
    return null;
  }

  try {
    const koffi = loadKoffi();

    const MOUSEINPUT = koffi.struct('CYBERLINK_MOUSEINPUT', {
      dx: 'long',
      dy: 'long',
      mouseData: 'uint32',
      dwFlags: 'uint32',
      time: 'uint32',
      dwExtraInfo: 'uintptr_t',
    });

    const KEYBDINPUT = koffi.struct('CYBERLINK_KEYBDINPUT', {
      wVk: 'uint16',
      wScan: 'uint16',
      dwFlags: 'uint32',
      time: 'uint32',
      dwExtraInfo: 'uintptr_t',
    });

    const HARDWAREINPUT = koffi.struct('CYBERLINK_HARDWAREINPUT', {
      uMsg: 'uint32',
      wParamL: 'uint16',
      wParamH: 'uint16',
    });

    const INPUT_UNION = koffi.union('CYBERLINK_INPUT_UNION', {
      mi: MOUSEINPUT,
      ki: KEYBDINPUT,
      hi: HARDWAREINPUT,
    });

    const INPUT = koffi.struct('CYBERLINK_INPUT', {
      type: 'uint32',
      u: INPUT_UNION,
    });

    const POINT = koffi.struct('CYBERLINK_POINT', {
      x: 'long',
      y: 'long',
    });

    const inputSize = koffi.sizeof(INPUT);
    if (process.arch === 'x64' && inputSize !== EXPECTED_INPUT_SIZE_X64) {
      throw new Error(`Unexpected sizeof(INPUT) on x64: ${inputSize} (expected ${EXPECTED_INPUT_SIZE_X64})`);
    }

    const user32 = koffi.load('user32.dll');
    const SendInput = user32.func('uint32 SendInput(uint32 cInputs, CYBERLINK_INPUT *pInputs, int32 cbSize)');
    const GetSystemMetrics = user32.func('int32 GetSystemMetrics(int32 nIndex)');
    const LockWorkStation = user32.func('bool LockWorkStation()');
    const GetCursorPos = user32.func('bool GetCursorPos(_Out_ CYBERLINK_POINT *lpPoint)');

    // Reusable single-event buffers for 240Hz SendInput hot path (zero GC churn)
    const singleMouseBuf = [{
      type: 0,
      u: {
        mi: { dx: 0, dy: 0, mouseData: 0, dwFlags: 0, time: 0, dwExtraInfo: 0 },
      },
    }];
    const singleKeyBuf = [{
      type: 1,
      u: {
        ki: { wVk: 0, wScan: 0, dwFlags: 0, time: 0, dwExtraInfo: 0 },
      },
    }];

    cachedBindings = {
      inputSize,
      sendInputs(inputs: readonly InputRecord[]): number {
        const len = inputs.length;
        if (len === 0) return 0;
        if (len === 1) {
          const r = inputs[0];
          if (r.type === 0) {
            const mi = singleMouseBuf[0].u.mi;
            mi.dx = r.dx | 0;
            mi.dy = r.dy | 0;
            mi.mouseData = r.mouseData >>> 0;
            mi.dwFlags = r.dwFlags >>> 0;
            mi.time = (r.time ?? 0) >>> 0;
            mi.dwExtraInfo = r.dwExtraInfo ?? 0;
            return SendInput(1, singleMouseBuf, inputSize);
          }
          const ki = singleKeyBuf[0].u.ki;
          ki.wVk = r.wVk & 0xffff;
          ki.wScan = r.wScan & 0xffff;
          ki.dwFlags = r.dwFlags >>> 0;
          ki.time = (r.time ?? 0) >>> 0;
          ki.dwExtraInfo = r.dwExtraInfo ?? 0;
          return SendInput(1, singleKeyBuf, inputSize);
        }
        const nativeInputs = inputs.map((r) => {
          if (r.type === 0) {
            return {
              type: 0,
              u: {
                mi: {
                  dx: r.dx | 0,
                  dy: r.dy | 0,
                  mouseData: r.mouseData >>> 0,
                  dwFlags: r.dwFlags >>> 0,
                  time: (r.time ?? 0) >>> 0,
                  dwExtraInfo: r.dwExtraInfo ?? 0,
                },
              },
            };
          }
          return {
            type: 1,
            u: {
              ki: {
                wVk: r.wVk & 0xffff,
                wScan: r.wScan & 0xffff,
                dwFlags: r.dwFlags >>> 0,
                time: (r.time ?? 0) >>> 0,
                dwExtraInfo: r.dwExtraInfo ?? 0,
              },
            },
          };
        });
        return SendInput(len, nativeInputs, inputSize);
      },
      getSystemMetrics(index: number): number {
        return GetSystemMetrics(index | 0);
      },
      lockWorkStation(): boolean {
        return Boolean(LockWorkStation());
      },
      getCursorPos(): { x: number; y: number } | null {
        const pt = { x: 0, y: 0 };
        return GetCursorPos(pt) ? { x: pt.x, y: pt.y } : null;
      },
    };
    return cachedBindings;
  } catch (err) {
    log?.('[input] Failed to initialize Win32 koffi backend:', err);
    cachedBindings = null;
    return null;
  }
}

export function detectViGEmBus(): boolean {
  if (process.platform !== 'win32') return false;
  const sysRoot = process.env.SystemRoot || 'C:\\Windows';
  const driverPath = path.join(sysRoot, 'System32', 'drivers', 'ViGEmBus.sys');
  try {
    return fs.existsSync(driverPath);
  } catch {
    return false;
  }
}

export function getWin32InputStructSize(log?: (...a: unknown[]) => void): number | null {
  return initWin32Bindings(log)?.inputSize ?? null;
}

export function getWin32CursorPos(log?: (...a: unknown[]) => void): { x: number; y: number } | null {
  return initWin32Bindings(log)?.getCursorPos() ?? null;
}

export function createWin32Backend(log?: (...a: unknown[]) => void): InputBackend | null {
  const bindings = initWin32Bindings(log);
  if (!bindings) return null;

  return {
    sendInputs: bindings.sendInputs,
    getSystemMetrics: bindings.getSystemMetrics,
    lockWorkStation: bindings.lockWorkStation,
    hasViGEmBus: detectViGEmBus,
  };
}
