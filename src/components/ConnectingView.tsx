import React from 'react';
import { motion } from 'motion/react';
import { AlertTriangle, ArrowLeft, RefreshCw, ShieldAlert, WifiOff } from 'lucide-react';
import type { SavedHost, SessionError, SessionErrorCode, SessionState } from '../net/types';
import { playUiFeedback } from '../utils/feedback';

interface ConnectingViewProps {
  host: SavedHost;
  state: SessionState;
  error: SessionError | null;
  onRetry: () => void;
  onCancel: () => void;
  onRePair: () => void;
}

const STATE_LABELS: Record<SessionState, { title: string; detail: string; step: number }> = {
  idle: { title: 'Preparing Link', detail: 'Initializing session transport…', step: 0 },
  connecting: { title: 'Connecting', detail: 'Opening signaling socket (direct / relay)…', step: 1 },
  authenticating: { title: 'Authenticating', detail: 'Verifying mutual HMAC challenge…', step: 2 },
  'awaiting-approval': { title: 'Awaiting Approval', detail: 'Click Allow on your PC to start streaming…', step: 3 },
  negotiating: { title: 'Negotiating', detail: 'Establishing encrypted WebRTC media & data channels…', step: 4 },
  streaming: { title: 'Connected', detail: 'Stream active.', step: 5 },
  reconnecting: { title: 'Reconnecting', detail: 'Transient drop detected, retrying with backoff…', step: 1 },
  failed: { title: 'Connection Failed', detail: 'Unable to establish session.', step: 0 },
  ended: { title: 'Session Ended', detail: 'The session has closed.', step: 0 },
};

function getErrorGuidance(code: SessionErrorCode, fallback: string): {
  title: string;
  guidance: string;
  suggestRePair?: boolean;
} {
  switch (code) {
    case 'unreachable':
      return {
        title: 'Host Unreachable',
        guidance:
          'Check that your phone and PC are on the same Wi-Fi, CyberLink Host is running, and Windows Firewall allows port 47800.',
      };
    case 'revoked':
      return {
        title: 'Device Revoked',
        guidance: 'This device was removed from the host PC. Re-pair to generate a new trust key.',
        suggestRePair: true,
      };
    case 'auth-failed':
      return {
        title: 'Authentication Failed',
        guidance: 'Mutual HMAC verification failed. Remove and re-pair this PC.',
        suggestRePair: true,
      };
    case 'denied':
      return {
        title: 'Access Denied',
        guidance: 'The connection request was declined on the host PC.',
      };
    case 'timeout':
      return {
        title: 'Connection Timed Out',
        guidance: 'The host did not respond in time. Verify it is awake and reachable.',
      };
    case 'protocol':
      return {
        title: 'Protocol Mismatch',
        guidance: 'Update CyberLink Host and this client to matching versions.',
      };
    case 'webrtc-failed':
      return {
        title: 'Media Negotiation Failed',
        guidance: 'WebRTC ICE/DTLS failed. Check local firewall or relay availability and retry.',
      };
    case 'host-ended':
      return {
        title: 'Session Ended by Host',
        guidance: fallback || 'The host PC closed the remote session.',
      };
  }
}

export function ConnectingView({
  host,
  state,
  error,
  onRetry,
  onCancel,
  onRePair,
}: ConnectingViewProps) {
  const isFailed = state === 'failed' || error !== null;
  const info = STATE_LABELS[state] ?? STATE_LABELS.connecting;
  const errInfo = error ? getErrorGuidance(error.code, error.message) : null;

  return (
    <div className="cl-shell cl-atmosphere min-h-[100dvh] flex flex-col justify-between px-6 py-8 max-w-lg mx-auto">
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => {
            playUiFeedback('click');
            onCancel();
          }}
          className="cl-btn flex items-center gap-2 px-3 min-h-[44px] rounded-xl cl-card text-sm text-[var(--cl-text-muted)] hover:text-[var(--cl-text)]"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Devices</span>
        </button>
        <span className="cl-label-caps font-mono">{host.fingerprint.slice(0, 10)}</span>
      </div>

      <motion.div
        layoutId={`host-card-${host.hostId}`}
        className="cl-card cl-card-active rounded-2xl p-7 my-auto"
      >
        {isFailed && errInfo ? (
          <div className="flex flex-col items-center text-center">
            <div className="w-14 h-14 rounded-2xl bg-[rgba(255,42,77,0.12)] border border-[rgba(255,42,77,0.3)] flex items-center justify-center mb-5">
              {error?.code === 'unreachable' ? (
                <WifiOff className="w-7 h-7 text-[var(--cl-crimson)]" />
              ) : error?.code === 'revoked' || error?.code === 'auth-failed' ? (
                <ShieldAlert className="w-7 h-7 text-[var(--cl-crimson)]" />
              ) : (
                <AlertTriangle className="w-7 h-7 text-[var(--cl-crimson)]" />
              )}
            </div>
            <p className="cl-label-caps text-[var(--cl-crimson)] mb-1">{host.hostName}</p>
            <h2 className="text-xl font-semibold text-[var(--cl-text)] mb-2">
              {errInfo.title}
            </h2>
            <p className="text-sm text-[var(--cl-text-muted)] leading-relaxed mb-6">
              {errInfo.guidance}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 w-full">
              <button
                type="button"
                onClick={() => {
                  playUiFeedback('click');
                  onRetry();
                }}
                className="cl-btn flex-1 min-w-[130px] flex items-center justify-center gap-2 px-5 min-h-[48px] rounded-xl bg-[var(--cl-accent)] text-[var(--cl-accent-contrast)] font-semibold text-sm"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Retry</span>
              </button>
              {errInfo.suggestRePair && (
                <button
                  type="button"
                  onClick={() => {
                    playUiFeedback('click');
                    onRePair();
                  }}
                  className="cl-btn flex-1 min-w-[130px] px-5 min-h-[48px] rounded-xl cl-card text-sm font-semibold text-[var(--cl-text)]"
                >
                  Re-pair PC
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center text-center">
            <div className="relative w-16 h-16 flex items-center justify-center mb-6">
              <div className="cl-decorative-anim cl-pulse-ring absolute inset-0 rounded-full border border-[var(--cl-accent)]" />
              <div className="w-12 h-12 rounded-full bg-[var(--cl-surface-elevated)] border border-[var(--cl-border)] flex items-center justify-center">
                <div className="w-3 h-3 rounded-full bg-[var(--cl-accent)]" />
              </div>
            </div>

            <p className="cl-label-caps mb-1">{host.hostName}</p>
            <h2 className="text-xl font-semibold text-[var(--cl-text)] mb-2">
              {info.title}
            </h2>
            <p className="text-sm text-[var(--cl-text-muted)] mb-6">{info.detail}</p>

            {/* 4-stage progress bar */}
            <div className="grid grid-cols-4 gap-2 w-full max-w-xs mb-6">
              {[1, 2, 3, 4].map((step) => (
                <div
                  key={step}
                  className={`h-1 rounded-full transition-colors ${
                    info.step >= step ? 'bg-[var(--cl-accent)]' : 'bg-white/10'
                  }`}
                />
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                playUiFeedback('click');
                onCancel();
              }}
              className="cl-btn px-5 min-h-[44px] rounded-xl cl-card text-xs font-semibold uppercase tracking-wider text-[var(--cl-text-muted)] hover:text-[var(--cl-text)]"
            >
              Cancel
            </button>
          </div>
        )}
      </motion.div>

      <div className="text-center pb-safe">
        <p className="text-xs text-[var(--cl-text-muted)] font-mono truncate">
          {host.url}
        </p>
      </div>
    </div>
  );
}
