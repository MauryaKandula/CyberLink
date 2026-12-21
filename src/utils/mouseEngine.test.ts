import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyRelativeTrackpadDelta,
  mapDirectTouchToDesktop,
  processTerminalKeyInput,
  processEditorKeyInput,
  resolveDesktopHitTarget,
  parseWifiAddress,
  DESKTOP_WIDTH,
  DESKTOP_HEIGHT,
} from './mouseEngine';
import {
  encodeDiscoveryBroadcast,
  parseDiscoveryResponse,
  encodePointerDelta,
  encodeMouseClick,
  encodeMouseWheel,
  encodeDragAction,
  encodeKeyEvent,
  encodeUtf8Text,
  encodeMediaCommand,
  encodeBrowserCommand,
  encodeSystemPowerCommand,
} from './wifiMouseProtocol';

test('wifiMouseProtocol encodes and parses Necta classes4.dex UDP/TCP packets accurately', () => {
  assert.equal(encodeDiscoveryBroadcast(), 'mouse server search');

  const discovered = parseDiscoveryResponse('BC  2DESKTOP-MK', '192.168.0.2');
  assert.ok(discovered);
  assert.equal(discovered.version, 2);
  assert.equal(discovered.hostname, 'DESKTOP-MK');
  assert.equal(discovered.ip, '192.168.0.2');

  assert.equal(encodePointerDelta(1.5, -2.5), 'm 1.5 -2.5\n');
  assert.equal(encodePointerDelta(1.5, -2.5, true), 'mos m 1.5 -2.5\n');

  assert.deepEqual(encodeMouseClick('left', 'click'), ['mos  1c\n']);
  assert.deepEqual(encodeMouseClick('right', 'click'), [
    'mos  5R r d\n',
    'mos  5R r u\n',
  ]);
  assert.deepEqual(encodeMouseClick('middle', 'down'), ['mos  5R m d\n']);

  assert.equal(encodeMouseWheel('down'), 'mos  3w 1\n');
  assert.equal(encodeMouseWheel('up'), 'mos  3w 2\n');

  assert.equal(encodeDragAction('start'), 'drag start\n');
  assert.equal(encodeDragAction('move', 4.2, -3.1), 'drag 4.2 -3.1\n');
  assert.equal(encodeDragAction('end'), 'drag end\n');

  assert.deepEqual(encodeKeyEvent('Enter', 'tap'), [
    'key [R] RTN d\n',
    'key [R] RTN u\n',
  ]);
  assert.equal(encodeUtf8Text('Cyberpunk 2077'), 'utf8text Cyberpunk 2077\n');
  assert.equal(encodeMediaCommand('play'), 'media play\n');
  assert.equal(encodeBrowserCommand('newtab'), 'browser newtab\n');
  assert.equal(encodeSystemPowerCommand('shutdown'), 'system shutdown\n');
});

test('parseWifiAddress validates IPv4 addresses, ports, and room keys', () => {
  const validLan = parseWifiAddress('192.168.0.2', 1978);
  assert.equal(validLan.valid, true);
  assert.equal(validLan.ip, '192.168.0.2');
  assert.equal(validLan.port, 1978);
  assert.equal(validLan.displayAddress, '192.168.0.2:1978');

  const withCustomPort = parseWifiAddress('10.0.0.25:1978');
  assert.equal(withCustomPort.valid, true);
  assert.equal(withCustomPort.ip, '10.0.0.25');
  assert.equal(withCustomPort.port, 1978);

  const invalidOctet = parseWifiAddress('999.168.1.1');
  assert.equal(invalidOctet.valid, false);

  const emptyInput = parseWifiAddress('   ');
  assert.equal(emptyInput.valid, false);
});

test('applyRelativeTrackpadDelta moves cursor and clamps within 1920x1080 bounds', () => {
  const moved = applyRelativeTrackpadDelta(960, 540, 20, -15, 1.5, false);
  assert.equal(moved.x, 990);
  assert.equal(moved.y, 518);

  const clampedMax = applyRelativeTrackpadDelta(1900, 1070, 500, 500, 2.0, true);
  assert.equal(clampedMax.x, DESKTOP_WIDTH);
  assert.equal(clampedMax.y, DESKTOP_HEIGHT);

  const clampedMin = applyRelativeTrackpadDelta(10, 10, -500, -500, 2.0, true);
  assert.equal(clampedMin.x, 0);
  assert.equal(clampedMin.y, 0);
});

test('mapDirectTouchToDesktop maps 1x and zoomed touch coordinates accurately', () => {
  const rect = { left: 100, top: 50, width: 960, height: 540 };
  const center = mapDirectTouchToDesktop(580, 320, rect, 1);
  assert.equal(center.x, 960);
  assert.equal(center.y, 540);

  const topLeft = mapDirectTouchToDesktop(100, 50, rect, 1);
  assert.equal(topLeft.x, 0);
  assert.equal(topLeft.y, 0);

  const zoomedTopLeft = mapDirectTouchToDesktop(100, 50, rect, 2, { x: 960, y: 540 });
  assert.equal(zoomedTopLeft.x, 480);
  assert.equal(zoomedTopLeft.y, 270);
});

test('processTerminalKeyInput handles typing, Backspace, and Enter commands', () => {
  let lines = ['root@nightcity-deck:~# '];
  lines = processTerminalKeyInput(lines, 'h');
  lines = processTerminalKeyInput(lines, 'e');
  lines = processTerminalKeyInput(lines, 'l');
  lines = processTerminalKeyInput(lines, 'p');
  assert.equal(lines[lines.length - 1], 'root@nightcity-deck:~# help');

  lines = processTerminalKeyInput(lines, 'Backspace');
  assert.equal(lines[lines.length - 1], 'root@nightcity-deck:~# hel');

  lines = processTerminalKeyInput(lines, 'p');
  lines = processTerminalKeyInput(lines, 'Enter');
  assert.ok(lines.some((l) => l.includes('AVAILABLE COMMANDS:')));
  assert.equal(lines[lines.length - 1], 'root@nightcity-deck:~# ');
});

test('processEditorKeyInput updates document text and handles Backspace/Enter', () => {
  let doc = 'CYBER';
  doc = processEditorKeyInput(doc, 'TEXT:LINK');
  assert.equal(doc, 'CYBERLINK');
  doc = processEditorKeyInput(doc, 'Backspace');
  assert.equal(doc, 'CYBERLIN');
  doc = processEditorKeyInput(doc, 'Enter');
  assert.equal(doc, 'CYBERLIN\n');
});

test('resolveDesktopHitTarget detects desktop icons, taskbar, and terminal actions', () => {
  const dockHit = resolveDesktopHitTarget(80, 260, 'terminal');
  assert.equal(dockHit.action, 'switch-app');
  assert.equal(dockHit.targetApp, 'editor');

  const audioHit = resolveDesktopHitTarget(1650, 200, 'terminal');
  assert.equal(audioHit.action, 'toggle-audio');
});
