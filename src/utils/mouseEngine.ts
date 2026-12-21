export interface CursorCoords {
  x: number;
  y: number;
}

export interface KeyModifiers {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
}

export type DesktopAppId = 'terminal' | 'editor' | 'files' | 'synth' | 'monitor';

export const DESKTOP_WIDTH = 1920;
export const DESKTOP_HEIGHT = 1080;

export interface WifiConnectionTarget {
  ip: string;
  port: number;
  valid: boolean;
  displayAddress: string;
  roomKey: string;
}

/**
 * Parses a Wi-Fi IP address and optional port (e.g. "192.168.1.104", "192.168.1.104:3000", "10.0.0.8:1978")
 * and validates IPv4 / local hostname format for WiFi Mouse connection.
 */
export function parseWifiAddress(
  rawInput: string,
  defaultPort: number = 3000
): WifiConnectionTarget {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    return {
      ip: '',
      port: defaultPort,
      valid: false,
      displayAddress: '',
      roomKey: 'WIFI-DEFAULT',
    };
  }

  let hostPart = trimmed;
  let portPart = defaultPort;

  if (trimmed.includes(':')) {
    const [h, p] = trimmed.split(':');
    hostPart = h.trim();
    const parsedPort = Number(p);
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      return {
        ip: hostPart,
        port: defaultPort,
        valid: false,
        displayAddress: trimmed,
        roomKey: 'INVALID',
      };
    }
    portPart = parsedPort;
  }

  const ipv4Regex = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
  const match = hostPart.match(ipv4Regex);
  let isValidHost = false;

  if (match) {
    const octets = [match[1], match[2], match[3], match[4]].map(Number);
    isValidHost = octets.every((o) => o >= 0 && o <= 255);
  } else if (
    hostPart === 'localhost' ||
    /^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)*$/.test(hostPart)
  ) {
    isValidHost = true;
  }

  const displayAddress = `${hostPart}:${portPart}`;
  const roomKey = `IP-${hostPart.replace(/[^a-zA-Z0-9]/g, '-')}-${portPart}`.toUpperCase();

  return {
    ip: hostPart,
    port: portPart,
    valid: isValidHost,
    displayAddress,
    roomKey,
  };
}

/**
 * Applies relative trackpad movement deltas with optional ballistic acceleration
 * and clamps result to the 1920x1080 virtual desktop bounds.
 */
export function applyRelativeTrackpadDelta(
  currentX: number,
  currentY: number,
  deltaX: number,
  deltaY: number,
  sensitivity: number = 1.5,
  accelerationEnabled: boolean = true
): CursorCoords {
  const safeSens = Math.max(0.2, Math.min(5.0, sensitivity));
  const magnitude = Math.hypot(deltaX, deltaY);

  // Ballistic curve: fast swipes travel further per pixel
  const accelMultiplier = accelerationEnabled
    ? 1 + Math.min(1.8, magnitude * 0.045)
    : 1;

  const nextX = currentX + deltaX * safeSens * accelMultiplier;
  const nextY = currentY + deltaY * safeSens * accelMultiplier;

  return {
    x: Math.round(Math.max(0, Math.min(DESKTOP_WIDTH, nextX))),
    y: Math.round(Math.max(0, Math.min(DESKTOP_HEIGHT, nextY))),
  };
}

/**
 * Maps a direct tap/touch inside the Remote Mode screen container to 1920x1080
 * desktop coordinates, accounting for zoom and pan offsets.
 */
export function mapDirectTouchToDesktop(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
  zoom: number = 1,
  focalCenter: CursorCoords = { x: 960, y: 540 }
): CursorCoords {
  if (rect.width <= 0 || rect.height <= 0) {
    return { x: 960, y: 540 };
  }

  const normX = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  const normY = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));

  if (zoom <= 1) {
    return {
      x: Math.round(normX * DESKTOP_WIDTH),
      y: Math.round(normY * DESKTOP_HEIGHT),
    };
  }

  const visibleWidth = DESKTOP_WIDTH / zoom;
  const visibleHeight = DESKTOP_HEIGHT / zoom;

  const minOriginX = Math.max(
    0,
    Math.min(DESKTOP_WIDTH - visibleWidth, focalCenter.x - visibleWidth / 2)
  );
  const minOriginY = Math.max(
    0,
    Math.min(DESKTOP_HEIGHT - visibleHeight, focalCenter.y - visibleHeight / 2)
  );

  return {
    x: Math.round(
      Math.max(0, Math.min(DESKTOP_WIDTH, minOriginX + normX * visibleWidth))
    ),
    y: Math.round(
      Math.max(0, Math.min(DESKTOP_HEIGHT, minOriginY + normY * visibleHeight))
    ),
  };
}

/**
 * Processes a keystroke directed at the Cyberpunk Terminal app.
 */
export function processTerminalKeyInput(
  lines: string[],
  key: string,
  modifiers: KeyModifiers = { ctrl: false, alt: false, shift: false, meta: false }
): string[] {
  const safeLines =
    lines.length > 0 ? [...lines] : ['root@nightcity-deck:~# '];
  const lastIndex = safeLines.length - 1;
  const promptPrefix = 'root@nightcity-deck:~# ';
  let currentLine = safeLines[lastIndex];

  if (!currentLine.startsWith(promptPrefix)) {
    currentLine = promptPrefix + currentLine;
  }

  // Handle Ctrl+C or Ctrl+L
  if (modifiers.ctrl && (key.toLowerCase() === 'l' || key === 'CLEAR')) {
    return [promptPrefix];
  }
  if (modifiers.ctrl && key.toLowerCase() === 'c') {
    safeLines[lastIndex] = currentLine + '^C';
    safeLines.push(promptPrefix);
    return safeLines.slice(-40);
  }

  if (key === 'Backspace' || key === 'BACKSPACE') {
    if (currentLine.length > promptPrefix.length) {
      safeLines[lastIndex] = currentLine.slice(0, -1);
    }
    return safeLines;
  }

  if (key === 'Enter' || key === 'ENTER') {
    const rawCommand = currentLine.slice(promptPrefix.length).trim();
    const cmd = rawCommand.toLowerCase();

    if (cmd === 'clear' || cmd === 'cls') {
      return [promptPrefix];
    } else if (cmd === 'help') {
      safeLines.push(
        'AVAILABLE COMMANDS: help | status | scan | matrix | whoami | clear'
      );
    } else if (cmd === 'status') {
      safeLines.push(
        'SYS_STATUS: ONLINE | CPU: 14% | VRAM: 6.4GB/16GB | LINK: 1000Hz LOW-LATENCY'
      );
    } else if (cmd === 'scan') {
      safeLines.push(
        'SCANNING SUBNET 192.168.77.0/24 -> FOUND [HOST-WORKSTATION-01] [SMARTPHONE-DECK]'
      );
    } else if (cmd === 'matrix') {
      safeLines.push(
        '01000011 01011001 01000010 01000101 01010010 01001100 01001001 01001110 01001011'
      );
    } else if (cmd === 'whoami') {
      safeLines.push('netrunner@nightcity-os (UID=0 // PRIVILEGED REMOTE DECK)');
    } else if (rawCommand.length > 0) {
      safeLines.push(`EXEC_OK: "${rawCommand}" -> [0.4ms]`);
    }

    safeLines.push(promptPrefix);
    return safeLines.slice(-40);
  }

  if (key === 'Space' || key === 'SPACE' || key === ' ') {
    safeLines[lastIndex] = currentLine + ' ';
    return safeLines;
  }

  if (key === 'Tab' || key === 'TAB') {
    safeLines[lastIndex] = currentLine + '  ';
    return safeLines;
  }

  // Printable characters or multi-character quick text
  if (key.length === 1 || key.startsWith('TEXT:')) {
    const textToAdd = key.startsWith('TEXT:') ? key.slice(5) : key;
    const charOut =
      modifiers.shift && textToAdd.length === 1
        ? textToAdd.toUpperCase()
        : textToAdd;
    safeLines[lastIndex] = currentLine + charOut;
  }

  return safeLines;
}

/**
 * Processes a keystroke directed at the Neural Notes Editor app.
 */
export function processEditorKeyInput(
  content: string,
  key: string,
  modifiers: KeyModifiers = { ctrl: false, alt: false, shift: false, meta: false }
): string {
  if (modifiers.ctrl && key.toLowerCase() === 'x') {
    return '';
  }

  if (key === 'Backspace' || key === 'BACKSPACE') {
    return content.slice(0, -1);
  }

  if (key === 'Enter' || key === 'ENTER') {
    return content + '\n';
  }

  if (key === 'Tab' || key === 'TAB') {
    return content + '  ';
  }

  if (key === 'Space' || key === 'SPACE' || key === ' ') {
    return content + ' ';
  }

  if (key.startsWith('TEXT:')) {
    return content + key.slice(5);
  }

  if (key.length === 1) {
    return content + (modifiers.shift ? key.toUpperCase() : key);
  }

  return content;
}

export interface DesktopHitResult {
  action:
    | 'switch-app'
    | 'toggle-audio'
    | 'next-track'
    | 'toggle-mute'
    | 'clear-terminal'
    | 'run-quick-cmd'
    | 'wallpaper-cycle'
    | 'none';
  targetApp?: DesktopAppId;
  command?: string;
  label: string;
}

/**
 * Determines which interactive region on the 1920x1080 Cyberpunk Host Desktop
 * is hit when the wireless cursor clicks at (x, y).
 */
export function resolveDesktopHitTarget(
  x: number,
  y: number,
  currentApp: DesktopAppId
): DesktopHitResult {
  // Left Desktop Dock Icons (x: 20..180)
  if (x >= 20 && x <= 190) {
    if (y >= 90 && y <= 200) {
      return { action: 'switch-app', targetApp: 'terminal', label: 'CyberShell Terminal' };
    }
    if (y >= 220 && y <= 330) {
      return { action: 'switch-app', targetApp: 'editor', label: 'Neural Notes Editor' };
    }
    if (y >= 350 && y <= 460) {
      return { action: 'switch-app', targetApp: 'files', label: 'Data Vault Explorer' };
    }
    if (y >= 480 && y <= 590) {
      return { action: 'switch-app', targetApp: 'synth', label: 'Nightwave Synth Deck' };
    }
    if (y >= 610 && y <= 720) {
      return { action: 'switch-app', targetApp: 'monitor', label: 'ICE System Monitor' };
    }
  }

  // Bottom Taskbar App Switcher (y: 1000..1080)
  if (y >= 1000 && y <= 1080) {
    if (x >= 240 && x < 460) {
      return { action: 'switch-app', targetApp: 'terminal', label: 'Taskbar: Terminal' };
    }
    if (x >= 460 && x < 680) {
      return { action: 'switch-app', targetApp: 'editor', label: 'Taskbar: Neural Notes' };
    }
    if (x >= 680 && x < 900) {
      return { action: 'switch-app', targetApp: 'files', label: 'Taskbar: Data Vault' };
    }
    if (x >= 900 && x < 1120) {
      return { action: 'switch-app', targetApp: 'synth', label: 'Taskbar: Nightwave' };
    }
    if (x >= 1120 && x < 1340) {
      return { action: 'switch-app', targetApp: 'monitor', label: 'Taskbar: ICE Monitor' };
    }
    if (x >= 1650 && x <= 1900) {
      return { action: 'toggle-mute', label: 'Taskbar: Audio Mute Toggle' };
    }
  }

  // Top Window Tab Bar inside main desktop window (y: 90..165, x: 240..1500)
  if (y >= 90 && y <= 165) {
    if (x >= 240 && x < 480) {
      return { action: 'switch-app', targetApp: 'terminal', label: 'Window Tab: Terminal' };
    }
    if (x >= 480 && x < 720) {
      return { action: 'switch-app', targetApp: 'editor', label: 'Window Tab: Editor' };
    }
    if (x >= 720 && x < 960) {
      return { action: 'switch-app', targetApp: 'files', label: 'Window Tab: Files' };
    }
    if (x >= 960 && x < 1200) {
      return { action: 'switch-app', targetApp: 'synth', label: 'Window Tab: Synth' };
    }
    if (x >= 1200 && x < 1450) {
      return { action: 'switch-app', targetApp: 'monitor', label: 'Window Tab: Monitor' };
    }
  }

  // Right-side Quick Widget Panel on Desktop (x: 1520..1890)
  if (x >= 1520 && x <= 1890) {
    if (y >= 90 && y <= 360) {
      return { action: 'toggle-audio', label: 'Nightwave Play/Pause' };
    }
    if (y >= 380 && y <= 520) {
      return { action: 'next-track', label: 'Skip Synth Track' };
    }
    if (y >= 540 && y <= 720) {
      return { action: 'wallpaper-cycle', label: 'Cycle Desktop Grid Theme' };
    }
  }

  // Context-specific hits inside the active window (x: 240..1500, y: 170..960)
  if (currentApp === 'terminal' && x >= 240 && x <= 1500 && y >= 820 && y <= 950) {
    if (x < 550) return { action: 'run-quick-cmd', command: 'status', label: 'Run: status' };
    if (x < 850) return { action: 'run-quick-cmd', command: 'scan', label: 'Run: scan' };
    if (x < 1150) return { action: 'run-quick-cmd', command: 'matrix', label: 'Run: matrix' };
    return { action: 'clear-terminal', label: 'Clear Terminal' };
  }

  return { action: 'none', label: `Workstation Canvas (${x}, ${y})` };
}
