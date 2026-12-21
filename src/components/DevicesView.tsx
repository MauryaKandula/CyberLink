import React, { useState } from 'react';
import { motion } from 'motion/react';
import {
  Monitor,
  Plus,
  Settings,
  Trash2,
  ArrowUpRight,
  Download,
  ShieldCheck,
  Clock,
} from 'lucide-react';
import type { SavedHost } from '../net/types';
import { playUiFeedback } from '../utils/feedback';
import { usePWAInstall } from '../utils/usePWAInstall';

interface DevicesViewProps {
  hosts: SavedHost[];
  loading: boolean;
  onConnect: (host: SavedHost) => void;
  onRemove: (hostId: string) => void;
  onOpenPair: () => void;
  onOpenSettings: () => void;
}

function formatRelativeTime(ts?: number): string {
  if (!ts) return 'Never connected';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

export function DevicesView({
  hosts,
  loading,
  onConnect,
  onRemove,
  onOpenPair,
  onOpenSettings,
}: DevicesViewProps) {
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const { isInstallable, isInstalled, install } = usePWAInstall();

  return (
    <div className="cl-shell cl-atmosphere min-h-[100dvh] flex flex-col max-w-3xl mx-auto px-4 sm:px-6 py-6">
      {/* Top Bar */}
      <header className="flex items-center justify-between gap-3 mb-8">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl cl-card flex items-center justify-center">
            <div className="w-2.5 h-2.5 rounded-full bg-[var(--cl-accent)]" />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-[var(--cl-text)]">
              CyberLink
            </h1>
            <p className="cl-label-caps">Paired Workstations</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isInstallable && !isInstalled && (
            <button
              type="button"
              onClick={() => {
                playUiFeedback('click');
                install();
              }}
              className="cl-btn flex items-center gap-1.5 px-3 min-h-[44px] rounded-xl cl-card text-xs font-medium text-[var(--cl-text)]"
            >
              <Download className="w-4 h-4 text-[var(--cl-accent)]" />
              <span className="hidden sm:inline">Install</span>
            </button>
          )}
          <button
            type="button"
            aria-label="Settings"
            onClick={() => {
              playUiFeedback('click');
              onOpenSettings();
            }}
            className="cl-btn w-11 h-11 rounded-xl cl-card flex items-center justify-center text-[var(--cl-text-muted)] hover:text-[var(--cl-text)]"
          >
            <Settings className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => {
              playUiFeedback('click');
              onOpenPair();
            }}
            className="cl-btn flex items-center gap-2 px-4 min-h-[44px] rounded-xl bg-[var(--cl-accent)] text-[var(--cl-accent-contrast)] font-semibold text-sm"
          >
            <Plus className="w-4 h-4" />
            <span>Pair PC</span>
          </button>
        </div>
      </header>

      {/* Host List */}
      <main className="flex-1 flex flex-col gap-3 pb-safe">
        {loading ? (
          <div className="cl-card rounded-2xl p-8 text-center text-sm text-[var(--cl-text-muted)]">
            Loading paired hosts…
          </div>
        ) : hosts.length === 0 ? (
          <div className="cl-card rounded-2xl p-8 sm:p-10 my-auto text-center flex flex-col items-center">
            <div className="w-14 h-14 rounded-2xl bg-[var(--cl-surface-elevated)] border border-[var(--cl-hairline)] flex items-center justify-center mb-5">
              <Monitor className="w-7 h-7 text-[var(--cl-accent)]" />
            </div>
            <h2 className="text-lg font-semibold text-[var(--cl-text)] mb-2">
              No paired PCs yet
            </h2>
            <p className="text-sm text-[var(--cl-text-muted)] max-w-sm mb-6">
              Open CyberLink Host on your Windows PC and scan its QR code or enter the pairing code to establish a trusted link.
            </p>
            <button
              type="button"
              onClick={() => {
                playUiFeedback('click');
                onOpenPair();
              }}
              className="cl-btn flex items-center gap-2 px-5 min-h-[48px] rounded-xl bg-[var(--cl-accent)] text-[var(--cl-accent-contrast)] font-semibold text-sm"
            >
              <Plus className="w-4 h-4" />
              <span>Pair new PC</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3">
            {hosts.map((host) => {
              const isConfirming = confirmRemoveId === host.hostId;
              return (
                <motion.div
                  key={host.hostId}
                  layoutId={`host-card-${host.hostId}`}
                  className="cl-card rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div className="w-11 h-11 rounded-xl bg-[var(--cl-surface-elevated)] border border-[var(--cl-hairline)] flex items-center justify-center shrink-0">
                      <Monitor className="w-5 h-5 text-[var(--cl-accent)]" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h2 className="text-base font-semibold text-[var(--cl-text)] truncate">
                          {host.hostName}
                        </h2>
                        <ShieldCheck
                          className="w-4 h-4 text-[var(--cl-emerald)] shrink-0"
                          aria-label="Authenticated pair"
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs text-[var(--cl-text-muted)]">
                        <span className="font-mono truncate max-w-[180px]" title={host.fingerprint}>
                          FP {host.fingerprint.slice(0, 12)}
                        </span>
                        <span className="flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {formatRelativeTime(host.lastConnectedAt)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 sm:shrink-0">
                    {isConfirming ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            playUiFeedback('power');
                            setConfirmRemoveId(null);
                            onRemove(host.hostId);
                          }}
                          className="cl-btn px-3.5 min-h-[44px] rounded-xl bg-[var(--cl-crimson)] text-white text-xs font-semibold"
                        >
                          Confirm Remove
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            playUiFeedback('click');
                            setConfirmRemoveId(null);
                          }}
                          className="cl-btn px-3 min-h-[44px] rounded-xl cl-card text-xs font-medium text-[var(--cl-text-muted)]"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          aria-label={`Remove ${host.hostName}`}
                          onClick={() => {
                            playUiFeedback('click');
                            setConfirmRemoveId(host.hostId);
                          }}
                          className="cl-btn w-11 h-11 rounded-xl cl-card flex items-center justify-center text-[var(--cl-text-muted)] hover:text-[var(--cl-crimson)]"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            playUiFeedback('mode');
                            onConnect(host);
                          }}
                          className="cl-btn flex-1 sm:flex-initial flex items-center justify-center gap-2 px-5 min-h-[44px] rounded-xl bg-[var(--cl-accent)] text-[var(--cl-accent-contrast)] font-semibold text-sm"
                        >
                          <span>Connect</span>
                          <ArrowUpRight className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </motion.div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
