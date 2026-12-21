import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SHORTCUTS } from '../../../../shared/protocol.ts';
import {
  createInputInjector,
  DEFAULT_GAMEPAD_MAPPING,
  KEY_MAP,
  type InputBackend,
  type InputRecord,
} from './index.ts';
import { EXPECTED_INPUT_SIZE_X64, getWin32InputStructSize } from './win32Backend.ts';

interface RecordedCall {
  inputs: InputRecord[];
}

function createRecordingBackend(metrics?: Record<number, number>): {
  backend: InputBackend;
  calls: RecordedCall[];
  locked: () => number;
} {
  const calls: RecordedCall[] = [];
  let lockCount = 0;
  const defaultMetrics: Record<number, number> = {
    76: 0, // SM_XVIRTUALSCREEN
    77: 0, // SM_YVIRTUALSCREEN
    78: 1920, // SM_CXVIRTUALSCREEN
    79: 1080, // SM_CYVIRTUALSCREEN
    ...metrics,
  };

  return {
    calls,
    locked: () => lockCount,
    backend: {
      sendInputs(inputs: readonly InputRecord[]): number {
        calls.push({ inputs: [...inputs] });
        return inputs.length;
      },
      getSystemMetrics(index: number): number {
        return defaultMetrics[index] ?? 0;
      },
      lockWorkStation(): boolean {
        lockCount++;
        return true;
      },
      hasViGEmBus(): boolean {
        return false;
      },
    },
  };
}

describe('Win32 INPUT struct layout', () => {
  it('has sizeof(INPUT) === 40 on Windows x64', () => {
    if (process.platform !== 'win32' || process.arch !== 'x64') return;
    const size = getWin32InputStructSize();
    assert.equal(size, EXPECTED_INPUT_SIZE_X64);
  });
});

describe('absMove normalization', () => {
  it('normalizes coordinates across negative virtual-desktop origins', () => {
    // Two 1920x1080 monitors: left at x=-1920, right at x=0 => virtual width 3840
    const { backend, calls } = createRecordingBackend({
      76: -1920,
      77: -100,
      78: 3840,
      79: 1180,
    });
    const inj = createInputInjector({ backend });

    // Left monitor top-left (nx=0, ny=0) -> px=-1920, py=-100 -> abs (0, 0)
    inj.absMove(0, 0, { x: -1920, y: -100, width: 1920, height: 1080 });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].inputs[0].type, 0);
    if (calls[0].inputs[0].type === 0) {
      assert.equal(calls[0].inputs[0].dx, 0);
      assert.equal(calls[0].inputs[0].dy, 0);
      assert.equal(calls[0].inputs[0].dwFlags, 0x0001 | 0x8000 | 0x4000);
    }

    // Right monitor bottom-right (nx=1, ny=1) -> px=1919, py=1079 -> abs (65535, 65535)
    inj.absMove(1, 1, { x: 0, y: 0, width: 1920, height: 1080 });
    assert.equal(calls.length, 2);
    if (calls[1].inputs[0].type === 0) {
      assert.equal(calls[1].inputs[0].dx, 65535);
      assert.equal(calls[1].inputs[0].dy, 65535);
    }

    // Clamps out-of-range nx/ny
    inj.absMove(1.5, -0.5, { x: 0, y: 0, width: 1920, height: 1080 });
    if (calls[2].inputs[0].type === 0) {
      assert.equal(calls[2].inputs[0].dx, 65535);
      assert.equal(calls[2].inputs[0].dy, Math.round(((0 - -100) * 65535) / (1180 - 1)));
    }
  });
});

describe('keyboard, shortcuts, and releaseAll', () => {
  it('presses shortcut chord in order and releases in reverse order in one batch', () => {
    const { backend, calls } = createRecordingBackend();
    const inj = createInputInjector({ backend });

    inj.shortcut('task_manager');
    assert.equal(calls.length, 1);
    const chord = SHORTCUTS.task_manager; // ['ControlLeft', 'ShiftLeft', 'Escape']
    assert.equal(calls[0].inputs.length, chord.length * 2);

    const expectedOrder = [
      { code: chord[0], down: true },
      { code: chord[1], down: true },
      { code: chord[2], down: true },
      { code: chord[2], down: false },
      { code: chord[1], down: false },
      { code: chord[0], down: false },
    ];

    calls[0].inputs.forEach((rec, idx) => {
      assert.equal(rec.type, 1);
      if (rec.type === 1) {
        const exp = expectedOrder[idx];
        assert.equal(rec.wVk, KEY_MAP[exp.code].vk);
        assert.equal(rec.wScan, KEY_MAP[exp.code].scan);
        const isUp = (rec.dwFlags & 0x0002) !== 0;
        assert.equal(isUp, !exp.down);
      }
    });
  });

  it('uses KEYEVENTF_EXTENDEDKEY for extended keys and logs unknown codes once', () => {
    const { backend, calls } = createRecordingBackend();
    const logs: string[] = [];
    const inj = createInputInjector({ backend, log: (...a) => logs.push(String(a[0])) });

    inj.key('ArrowRight', true);
    assert.equal(calls.length, 1);
    if (calls[0].inputs[0].type === 1) {
      assert.notEqual(calls[0].inputs[0].dwFlags & 0x0001, 0); // KEYEVENTF_EXTENDEDKEY
      assert.notEqual(calls[0].inputs[0].dwFlags & 0x0008, 0); // KEYEVENTF_SCANCODE
    }

    inj.key('UnknownWeirdKey', true);
    inj.key('UnknownWeirdKey', false);
    assert.equal(calls.length, 1);
    assert.equal(logs.length, 1);
  });

  it('releaseAll releases all held keys and mouse buttons in one batch', () => {
    const { backend, calls } = createRecordingBackend();
    const inj = createInputInjector({ backend });

    inj.key('KeyW', true);
    inj.key('ShiftLeft', true);
    inj.button('left', true);
    inj.button('x1', true);
    inj.key('ShiftLeft', false); // released before releaseAll

    inj.releaseAll();
    const releaseCall = calls[calls.length - 1];
    assert.equal(releaseCall.inputs.length, 3); // KeyW up, left up, x1 up

    const keyUps = releaseCall.inputs.filter((r) => r.type === 1);
    const btnUps = releaseCall.inputs.filter((r) => r.type === 0);
    assert.equal(keyUps.length, 1);
    assert.equal(btnUps.length, 2);
    if (keyUps[0].type === 1) {
      assert.equal(keyUps[0].wVk, KEY_MAP.KeyW.vk);
      assert.notEqual(keyUps[0].dwFlags & 0x0002, 0);
    }

    // Calling releaseAll again is a no-op
    const countBefore = calls.length;
    inj.releaseAll();
    assert.equal(calls.length, countBefore);
  });
});

describe('text unicode surrogate handling', () => {
  it('emits KEYEVENTF_UNICODE for BMP + surrogate pairs and Enter for newlines', () => {
    const { backend, calls } = createRecordingBackend();
    const inj = createInputInjector({ backend });

    inj.text('A😀\nB');
    assert.equal(calls.length, 1);

    // 'A' (2) + high surrogate 0xD83D (2) + low surrogate 0xDE00 (2) + Enter (2) + 'B' (2) = 10 records
    const recs = calls[0].inputs;
    assert.equal(recs.length, 10);

    // Check surrogate pair code units
    if (recs[2].type === 1 && recs[4].type === 1) {
      assert.equal(recs[2].wScan, 0xd83d);
      assert.equal(recs[2].dwFlags, 0x0004);
      assert.equal(recs[4].wScan, 0xde00);
      assert.equal(recs[4].dwFlags, 0x0004);
    }

    // Check newline -> Enter scancode
    if (recs[6].type === 1) {
      assert.equal(recs[6].wVk, KEY_MAP.Enter.vk);
      assert.equal(recs[6].wScan, KEY_MAP.Enter.scan);
      assert.equal(recs[6].dwFlags & 0x0004, 0);
    }
  });
});

describe('gamepad mapping, deadzone, hysteresis, and diffing', () => {
  it('exports DEFAULT_GAMEPAD_MAPPING for UI display', () => {
    assert.ok(DEFAULT_GAMEPAD_MAPPING.length >= 10);
  });

  it('applies deadzone 0.35 with hysteresis and diffs successive snapshots', () => {
    let nowMs = 1000;
    const { backend, calls } = createRecordingBackend();
    const inj = createInputInjector({ backend, now: () => nowMs });

    // Below deadzone (0.30 < 0.35) -> no key injection
    inj.gamepad({ buttons: 0, lx: Math.round(0.30 * 32767), ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 });
    assert.equal(calls.length, 0);

    // Above deadzone (0.40 >= 0.35) -> KeyD down
    nowMs += 16;
    inj.gamepad({ buttons: 0, lx: Math.round(0.40 * 32767), ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].inputs.length, 1);
    if (calls[0].inputs[0].type === 1) {
      assert.equal(calls[0].inputs[0].wVk, KEY_MAP.KeyD.vk);
      assert.equal(calls[0].inputs[0].dwFlags & 0x0002, 0);
    }

    // Inside hysteresis band (0.30 > 0.25) -> stays held, no new events
    nowMs += 16;
    inj.gamepad({ buttons: 0, lx: Math.round(0.30 * 32767), ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 });
    assert.equal(calls.length, 1);

    // Below release threshold (0.10 <= 0.25) + press A (bit 0) + RT (left click) -> KeyD up, Space down, left mouse down
    nowMs += 16;
    inj.gamepad({ buttons: 1, lx: Math.round(0.10 * 32767), ly: 0, rx: 0, ry: 0, lt: 0, rt: 200 });
    assert.equal(calls.length, 2);
    assert.equal(calls[1].inputs.length, 3);

    // Right stick movement scales with elapsed time and caps
    nowMs += 50;
    inj.gamepad({ buttons: 1, lx: 0, ly: 0, rx: 32767, ry: 0, lt: 0, rt: 200 });
    assert.equal(calls.length, 3);
    assert.equal(calls[2].inputs.length, 1);
    if (calls[2].inputs[0].type === 0) {
      assert.ok(calls[2].inputs[0].dx > 0 && calls[2].inputs[0].dx <= 60);
    }

    // releaseAll clears held gamepad keys/buttons
    inj.releaseAll();
    assert.equal(calls[calls.length - 1].inputs.length, 2); // Space up + left mouse up
  });
});

describe('media, wheel, and lockWorkstation', () => {
  it('batches wheel dx/dy and injects media + lockWorkstation', () => {
    const { backend, calls, locked } = createRecordingBackend();
    const inj = createInputInjector({ backend });

    assert.equal(inj.available, true);
    assert.equal(inj.gamepadMode, 'keyboard-map');

    inj.wheel(120, -120);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].inputs.length, 2);

    inj.media('play_pause');
    assert.equal(calls.length, 2);
    assert.equal(calls[1].inputs.length, 2);

    assert.equal(inj.lockWorkstation(), true);
    assert.equal(locked(), 1);
  });
});
