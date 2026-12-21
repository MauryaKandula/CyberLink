import { execFile } from 'node:child_process';
import os from 'node:os';
import type { HostTelemetry } from '../../../shared/protocol';

interface CpuTotals {
  idle: number;
  total: number;
}

function readCpuTotals(): CpuTotals {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

function queryNvidiaGpu(): Promise<HostTelemetry['gpu']> {
  return new Promise((resolve) => {
    execFile(
      'nvidia-smi',
      [
        '--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu',
        '--format=csv,noheader,nounits',
      ],
      { timeout: 1500, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout) {
          resolve(null);
          return;
        }
        const firstLine = stdout.trim().split(/\r?\n/)[0];
        if (!firstLine) {
          resolve(null);
          return;
        }
        const parts = firstLine.split(',').map((s) => s.trim());
        if (parts.length < 5) {
          resolve(null);
          return;
        }
        const utilPercent = Number(parts[1]);
        const memUsedMb = Number(parts[2]);
        const memTotalMb = Number(parts[3]);
        const tempC = Number(parts[4]);
        if (![utilPercent, memUsedMb, memTotalMb, tempC].every(Number.isFinite)) {
          resolve(null);
          return;
        }
        resolve({
          name: parts[0],
          utilPercent,
          memUsedMb,
          memTotalMb,
          tempC,
        });
      },
    );
  });
}

export class TelemetrySampler {
  private prevCpu: CpuTotals = readCpuTotals();

  async sample(): Promise<HostTelemetry> {
    const cur = readCpuTotals();
    const idleDelta = cur.idle - this.prevCpu.idle;
    const totalDelta = cur.total - this.prevCpu.total;
    this.prevCpu = cur;

    const cpuPercent = totalDelta > 0
      ? Math.max(0, Math.min(100, Math.round(((totalDelta - idleDelta) / totalDelta) * 1000) / 10))
      : 0;

    const totalMb = Math.round(os.totalmem() / (1024 * 1024));
    const freeMb = Math.round(os.freemem() / (1024 * 1024));
    const memUsedMb = Math.max(0, totalMb - freeMb);
    const gpu = await queryNvidiaGpu();

    return {
      cpuPercent,
      memUsedMb,
      memTotalMb: totalMb,
      gpu,
      uptimeSec: Math.floor(os.uptime()),
    };
  }
}
