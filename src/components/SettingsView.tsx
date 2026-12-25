import React from 'react';
import { ArrowLeft, Shield } from 'lucide-react';
import { STREAM_PROFILES, type StreamProfileId } from '../../shared/protocol';
import type { AppSettings, UiProfile } from '../utils/settings';
import { playUiFeedback } from '../utils/feedback';

interface SettingsViewProps {
  settings: AppSettings;
  onChange: (next: AppSettings) => void;
  onBack: () => void;
}

const UI_PROFILES: Array<{ id: UiProfile; label: string; desc: string }> = [
  { id: 'stealth', label: 'STEALTH', desc: 'Minimal graphite, crisp hairlines (default)' },
  { id: 'overdrive', label: 'OVERDRIVE', desc: 'Atmospheric gradients & subtle glows' },
  { id: 'ghost', label: 'GHOST', desc: 'Zero blur, zero shadows, peak 120 Hz battery' },
];

export function SettingsView({ settings, onChange, onBack }: SettingsViewProps) {
  const update = <K extends keyof AppSettings>(key: K, val: AppSettings[K]) => {
    playUiFeedback('click');
    onChange({ ...settings, [key]: val });
  };

  return (
    <div className="cl-shell cl-atmosphere min-h-[100dvh] flex flex-col max-w-2xl mx-auto px-4 sm:px-6 py-6">
      <header className="flex items-center justify-between mb-6">
        <button
          type="button"
          onClick={() => {
            playUiFeedback('click');
            onBack();
          }}
          className="cl-btn flex items-center gap-2 px-3 min-h-[44px] rounded-xl cl-card text-sm text-[var(--cl-text-muted)] hover:text-[var(--cl-text)]"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back</span>
        </button>
        <span className="cl-label-caps">Settings</span>
        <div className="w-16" />
      </header>

      <div className="flex flex-col gap-5 pb-safe">
        {/* Interface Profile */}
        <section className="cl-card rounded-2xl p-5">
          <h2 className="cl-label-caps mb-3">Interface Profile</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {UI_PROFILES.map((p) => {
              const active = settings.uiProfile === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => update('uiProfile', p.id)}
                  className={`cl-btn text-left p-3.5 rounded-xl border transition-colors ${
                    active
                      ? 'border-[var(--cl-accent)] bg-[var(--cl-accent-dim)]'
                      : 'border-[var(--cl-hairline)] bg-[var(--cl-bg)]'
                  }`}
                >
                  <div className="text-xs font-semibold tracking-wider text-[var(--cl-text)]">
                    {p.label}
                  </div>
                  <div className="text-xs text-[var(--cl-text-muted)] mt-1 leading-snug">
                    {p.desc}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Stream & Audio */}
        <section className="cl-card rounded-2xl p-5 flex flex-col gap-4">
          <h2 className="cl-label-caps">Stream & Audio</h2>

          <div>
            <label className="text-sm font-medium text-[var(--cl-text)] block mb-2">
              Default Stream Profile
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {(Object.keys(STREAM_PROFILES) as StreamProfileId[]).map((id) => {
                const prof = STREAM_PROFILES[id];
                const active = settings.defaultStreamProfile === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => update('defaultStreamProfile', id)}
                    className={`cl-btn px-3 py-2.5 min-h-[44px] rounded-xl border text-left ${
                      active
                        ? 'border-[var(--cl-accent)] bg-[var(--cl-accent-dim)]'
                        : 'border-[var(--cl-hairline)] bg-[var(--cl-bg)]'
                    }`}
                  >
                    <div className="text-xs font-semibold text-[var(--cl-text)]">{prof.label}</div>
                    <div className="text-[11px] font-mono text-[var(--cl-text-muted)]">
                      {prof.maxHeight}p · {prof.fps}fps
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <ToggleRow
            label="Allow Mobile Data / Relay Fallback"
            description="Automatically use a configured relay URL when direct home Wi-Fi is unreachable"
            checked={settings.allowRemoteRelay}
            onChange={(v) => update('allowRemoteRelay', v)}
          />
          <ToggleRow
            label="Host System Audio"
            description="Stream Opus system audio from the host PC"
            checked={settings.audio}
            onChange={(v) => update('audio', v)}
          />
          <ToggleRow
            label="Show Stats HUD by Default"
            description="Display compact RTT, fps, bitrate & decoder badge during sessions"
            checked={settings.showStats}
            onChange={(v) => update('showStats', v)}
          />
          <ToggleRow
            label="Keep Screen Awake"
            description="Prevent display sleep while streaming"
            checked={settings.keepAwake}
            onChange={(v) => update('keepAwake', v)}
          />
        </section>

        {/* Input & Feedback */}
        <section className="cl-card rounded-2xl p-5 flex flex-col gap-4">
          <h2 className="cl-label-caps">Trackpad & Feedback</h2>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-sm font-medium text-[var(--cl-text)]">
                Trackpad Sensitivity
              </span>
              <span className="text-xs font-mono text-[var(--cl-accent)]">
                {settings.trackpadSensitivity.toFixed(1)}×
              </span>
            </div>
            <input
              type="range"
              min={0.4}
              max={4.0}
              step={0.1}
              value={settings.trackpadSensitivity}
              onChange={(e) =>
                onChange({ ...settings, trackpadSensitivity: Number(e.target.value) })
              }
              className="w-full accent-[var(--cl-accent)] h-10"
            />
          </div>

          <ToggleRow
            label="Ballistic Acceleration"
            description="Boost cursor travel on fast swipes"
            checked={settings.trackpadAcceleration}
            onChange={(v) => update('trackpadAcceleration', v)}
          />
          <div>
            <div className="text-sm font-medium text-[var(--cl-text)] mb-1">
              Trackpad Double-Tap Action
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => update('doubleTapAction', 'double-click')}
                className={`cl-btn px-3 py-2.5 min-h-[44px] rounded-xl border text-left ${
                  settings.doubleTapAction === 'double-click'
                    ? 'border-[var(--cl-accent)] bg-[var(--cl-accent-dim)]'
                    : 'border-[var(--cl-hairline)] bg-[var(--cl-bg)]'
                }`}
              >
                <div className="text-xs font-semibold text-[var(--cl-text)]">Double-Click</div>
                <div className="text-[11px] text-[var(--cl-text-muted)]">Zero tap delay (default)</div>
              </button>
              <button
                type="button"
                onClick={() => update('doubleTapAction', 'right-click')}
                className={`cl-btn px-3 py-2.5 min-h-[44px] rounded-xl border text-left ${
                  settings.doubleTapAction === 'right-click'
                    ? 'border-[var(--cl-accent)] bg-[var(--cl-accent-dim)]'
                    : 'border-[var(--cl-hairline)] bg-[var(--cl-bg)]'
                }`}
              >
                <div className="text-xs font-semibold text-[var(--cl-text)]">Right-Click</div>
                <div className="text-[11px] text-[var(--cl-text-muted)]">2-tap opens context menu</div>
              </button>
            </div>
          </div>

          <ToggleRow
            label="Natural Scrolling"
            description="Invert two-finger scroll direction"
            checked={settings.naturalScrolling}
            onChange={(v) => update('naturalScrolling', v)}
          />
          <ToggleRow
            label="Haptic Feedback"
            description="Subtle tactile pulse on clicks, mode switches, and gamepad"
            checked={settings.haptics}
            onChange={(v) => update('haptics', v)}
          />
          <ToggleRow
            label="UI Sounds"
            description="Restrained synthesized tactile clicks (off by default)"
            checked={settings.sounds}
            onChange={(v) => update('sounds', v)}
          />
        </section>

        {/* About & Privacy */}
        <section className="cl-card rounded-2xl p-5 flex items-start gap-3.5">
          <Shield className="w-5 h-5 text-[var(--cl-emerald)] shrink-0 mt-0.5" />
          <div className="text-xs text-[var(--cl-text-muted)] leading-relaxed">
            <div className="text-sm font-semibold text-[var(--cl-text)] mb-1">
              CyberLink Client v1.2.0
            </div>
            <p className="mb-1.5">
              Device keys are stored locally. Pairing uses a one-time 80-bit secret, and all WebRTC SDP/ICE signaling is sealed with mutual HMAC authentication.
            </p>
            <p>No analytics, telemetry, or credentials leave your devices.</p>
          </div>
        </section>
      </div>
    </div>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex items-center justify-between gap-4 text-left min-h-[44px] py-1"
    >
      <div>
        <div className="text-sm font-medium text-[var(--cl-text)]">{label}</div>
        <div className="text-xs text-[var(--cl-text-muted)]">{description}</div>
      </div>
      <div
        className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 ${
          checked ? 'bg-[var(--cl-accent)]' : 'bg-white/15'
        }`}
      >
        <div
          className={`w-5 h-5 rounded-full bg-[#05070A] transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </div>
    </button>
  );
}
