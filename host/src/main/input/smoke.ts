import { setTimeout as sleep } from 'node:timers/promises';
import { createInputInjector } from './index.ts';
import { getWin32CursorPos, getWin32InputStructSize } from './win32Backend.ts';

async function main(): Promise<void> {
  if (!process.argv.includes('--yes')) {
    console.log('Manual cursor smoke test (moves real mouse in a 40px square and back).');
    console.log('Run with: npx tsx host/src/main/input/smoke.ts --yes');
    process.exit(0);
  }

  const injector = createInputInjector({ log: console.warn });
  console.log('available:', injector.available, 'gamepadMode:', injector.gamepadMode);
  console.log('sizeof(INPUT):', getWin32InputStructSize(console.warn));

  if (!injector.available) {
    console.error('InputInjector is not available on this platform.');
    process.exit(1);
  }

  const start = getWin32CursorPos(console.warn);
  console.log('Start cursor pos:', start);

  const steps: Array<[number, number, string]> = [
    [40, 0, 'right'],
    [0, 40, 'down'],
    [-40, 0, 'left'],
    [0, -40, 'up'],
  ];

  let moved = false;
  for (const [dx, dy, label] of steps) {
    injector.relMove(dx, dy);
    await sleep(80);
    const pos = getWin32CursorPos(console.warn);
    console.log(`After ${label} (${dx}, ${dy}):`, pos);
    if (start && pos && (pos.x !== start.x || pos.y !== start.y)) {
      moved = true;
    }
  }

  const end = getWin32CursorPos(console.warn);
  console.log('End cursor pos:', end);
  console.log('Cursor moved during square:', moved);

  if (!moved) {
    console.error('Cursor did not move (possible UIPI / secure desktop / headless session).');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
