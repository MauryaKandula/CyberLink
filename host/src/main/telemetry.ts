import { execFile } from 'node:child_process';
import os from 'node:os';
import type { HostTelemetry } from '../../../shared/protocol';

interface CpuTotals {
  idle: number;
  total: number;
}

const NVIDIA_POLL_INTERVAL_MS = 5_000;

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

export class TelemetrySampler {
  private prevCpu: CpuTotals = readCpuTotals();
  private nvidiaUnavailable = false;
  private nvidiaInFlight = false;
  private lastNvidiaPollAt = 0;
  private cachedGpu: HostTelemetry['gpu'] = null;
  private consecutiveNvidiaFailures = 0;

  private queryNvidiaGpu(): Promise<HostTelemetry['gpu']> {
    if (this.nvidiaUnavailable) return Promise.resolve(null);
    const now = Date.now();
    if (this.nvidiaInFlight || (this.lastNvidiaPollAt > 0 && now - this.lastNvidiaPollAt < NVIDIA_POLL_INTERVAL_MS)) {
      return Promise.resolve(this.cachedGpu);
    }

    this.nvidiaInFlight = true;
    this.lastNvidiaPollAt = now;

    return new Promise((resolve) => {
      execFile(
        'nvidia-smi',
        [
          '--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu',
          '--format=csv,noheader,nounits',
        ],
        { timeout: 1500, windowsHide: true },
        (err, stdout) => {
          this.nvidiaInFlight = false;
          if (err) {
            const code = (err as NodeJS.ErrnoException).code;
            if (code === 'ENOENT') {
              // Non-NVIDIA system (e.g. Intel Arc / AMD): stop spawning forever.
              this.nvidiaUnavailable = true;
              this.cachedGpu = null;
            } else {
              this.consecutiveNvidiaFailures += 1;
              if (this.consecutiveNvidiaFailures >= 3) {
                this.cachedGpu = null;
              }
            }
            resolve(this.cachedGpu);
            return;
          }
          this.consecutiveNvidiaFailures = 0;
          if (!stdout) {
            resolve(this.cachedGpu);
            return;
          }
          const firstLine = stdout.trim().split(/\r?\n/)[0];
          if (!firstLine) {
            resolve(this.cachedGpu);
            return;
          }
          const parts = firstLine.split(',').map((s) => s.trim());
          if (parts.length < 5) {
            resolve(this.cachedGpu);
            return;
          }
          const utilPercent = Number(parts[1]);
          const memUsedMb = Number(parts[2]);
          const memTotalMb = Number(parts[3]);
          const tempC = Number(parts[4]);
          if (![utilPercent, memUsedMb, memTotalMb, tempC].every(Number.isFinite)) {
            resolve(this.cachedGpu);
            return;
          }
          this.cachedGpu = {
            name: parts[0],
            utilPercent,
            memUsedMb,
            memTotalMb,
            tempC,
          };
          resolve(this.cachedGpu);
        },
      );
    });
  }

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
    const gpu = await this.queryNvidiaGpu();

    return {
      cpuPercent,
      memUsedMb,
      memTotalMb: totalMb,
      gpu,
      uptimeSec: Math.floor(os.uptime()),
    };
  }
}
