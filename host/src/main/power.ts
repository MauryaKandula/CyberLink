import { execFile } from 'node:child_process';
import { POWER_ACTIONS, type PowerAction } from '../../../shared/protocol';
import type { HostSettings } from './types';

export function getEnabledPowerActions(settings: HostSettings): PowerAction[] {
  return POWER_ACTIONS.filter((a) => settings.powerActions[a] === true);
}

export interface PowerHandlers {
  lockWorkstation: () => void;
  notifyScheduledShutdown: (action: 'restart' | 'shutdown', onCancel: () => void) => void;
}

export function executePowerAction(
  action: PowerAction,
  settings: HostSettings,
  handlers: PowerHandlers,
): { ok: boolean; reason?: string } {
  if (!settings.powerActions[action]) {
    return { ok: false, reason: `Power action "${action}" is disabled in host settings` };
  }

  switch (action) {
    case 'lock':
      handlers.lockWorkstation();
      return { ok: true };

    case 'sleep':
      execFile('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0'], (err) => {
        if (err) console.error('[power] sleep failed:', err.message);
      });
      return { ok: true };

    case 'restart':
    case 'shutdown': {
      const flag = action === 'restart' ? '/r' : '/s';
      execFile('shutdown.exe', [flag, '/t', '30'], (err) => {
        if (err) console.error(`[power] ${action} failed:`, err.message);
      });
      handlers.notifyScheduledShutdown(action, () => {
        execFile('shutdown.exe', ['/a'], () => { /* ignore if already aborted */ });
      });
      return { ok: true };
    }
  }
}
