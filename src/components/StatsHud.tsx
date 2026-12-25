import React, { useEffect, useState } from 'react';
import { resolveConnectionBadge } from '../net/discovery';
import type { HostTelemetry, ICyberLinkSession, LiveStats } from '../net/types';

interface StatsHudProps {
  session: ICyberLinkSession;
}

/**
 * Isolated 1 Hz Stats & Host Telemetry HUD.
 * Subscribes directly to session 'stats' and 'telemetry' events so the
 * surrounding video/input surface never re-renders.
 */
export function StatsHud({ session }: StatsHudProps) {
  const [stats, setStats] = useState<LiveStats | null>(() => session.getLastStats());
  const [telemetry, setTelemetry] = useState<HostTelemetry | null>(null);

  useEffect(() => {
    const offStats = session.on('stats', (s) => setStats(s));
    const offTel = session.on('telemetry', (t) => setTelemetry(t));
    return () => {
      offStats();
      offTel();
    };
  }, [session]);

  if (!stats && !telemetry) {
    return (
      <div className="pointer-events-none fixed top-3 left-3 z-30 cl-glass rounded-xl px-3 py-1.5 text-[11px] font-mono text-[var(--cl-text-muted)]">
        Collecting stream stats…
      </div>
    );
  }

  const rtt = stats?.rttMs != null ? `${Math.round(stats.rttMs)}ms` : '—';
  const inputRtt = stats?.inputRttMs != null ? `${Math.round(stats.inputRttMs)}ms` : '—';
  const fps = stats?.fps != null ? `${Math.round(stats.fps)}` : '—';
  const bitrate =
    stats?.bitrateKbps != null
      ? stats.bitrateKbps >= 1000
        ? `${(stats.bitrateKbps / 1000).toFixed(1)}M`
        : `${Math.round(stats.bitrateKbps)}k`
      : '—';
  const res =
    stats?.width && stats?.height ? `${stats.width}×${stats.height}` : '—';
  const loss =
    stats?.packetLossPct != null ? `${stats.packetLossPct.toFixed(1)}%` : '0%';
  const jbuf = stats?.jitterBufferMs != null ? `${Math.round(stats.jitterBufferMs)}ms` : '—';
  const dec = stats?.decodeMs != null ? `${stats.decodeMs.toFixed(1)}ms` : '—';

  return (
    <div className="pointer-events-none fixed top-3 left-3 z-30 cl-glass rounded-xl px-3 py-2 text-[11px] font-mono leading-tight max-w-[calc(100vw-24px)]">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[var(--cl-text)]">
        <span className="text-[var(--cl-accent)] font-semibold">
          {fps} fps
        </span>
        <span>{res}</span>
        <span>{bitrate}bps</span>
        <span>RTT {rtt}</span>
        <span>IN {inputRtt}</span>
        <span className="uppercase text-[var(--cl-emerald)] font-semibold">
          {resolveConnectionBadge('streaming', stats?.path ?? 'direct', stats?.candidateType ?? null)}
        </span>
        {stats?.codec && (
          <span className="flex items-center gap-1 text-[var(--cl-text-muted)]">
            {stats.codec}
            {stats.decoderImpl ? ` (${stats.decoderImpl})` : ''}
            {stats.powerEfficientDecoder && (
              <span className="px-1 py-0.2 rounded bg-[rgba(16,185,129,0.2)] text-[var(--cl-emerald)] font-semibold text-[10px]">
                HW
              </span>
            )}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] text-[var(--cl-text-muted)] mt-1">
        <span>Loss {loss}</span>
        <span>JBuf {jbuf}</span>
        <span>Dec {dec}</span>
        {stats?.encoderImpl && (
          <span>
            Enc {stats.encoderImpl}
            {stats.powerEfficientEncoder ? ' (HW)' : ''}
            {stats.encodeMs != null ? ` ${stats.encodeMs.toFixed(1)}ms` : ''}
          </span>
        )}
        {stats?.qualityLimitationReason && stats.qualityLimitationReason !== 'none' && (
          <span className="text-[var(--cl-amber)]">Lim {stats.qualityLimitationReason}</span>
        )}
        {telemetry && (
          <>
            <span>CPU {Math.round(telemetry.cpuPercent)}%</span>
            <span>
              RAM {Math.round(telemetry.memUsedMb / 1024)}/{Math.round(telemetry.memTotalMb / 1024)}G
            </span>
            {telemetry.gpu && (
              <span>
                GPU {Math.round(telemetry.gpu.utilPercent)}% {Math.round(telemetry.gpu.tempC)}°C
              </span>
            )}
          </>
        )}
      </div>
    </div>
  );
}
