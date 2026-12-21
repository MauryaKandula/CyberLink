import React from 'react';
import {
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  Square,
  Globe,
  ArrowLeft,
  ArrowRight,
  RotateCw,
  Home,
  Plus,
  X,
  Music,
  Tv,
  Film,
  Gamepad2,
} from 'lucide-react';
import { cyberAudio } from '../utils/cyberAudio';

interface MediaDeckViewProps {
  volume: number;
  muted: boolean;
  isPlaying: boolean;
  onMediaCommand: (
    cmd: 'play' | 'next' | 'prev' | 'mute' | 'stop' | 'volup' | 'voldown'
  ) => void;
  onBrowserCommand: (
    cmd: 'back' | 'forward' | 'refresh' | 'home' | 'newtab' | 'closetab'
  ) => void;
  onLaunchApp: (appName: string) => void;
}

export const MediaDeckView: React.FC<MediaDeckViewProps> = ({
  volume,
  muted,
  isPlaying,
  onMediaCommand,
  onBrowserCommand,
  onLaunchApp,
}) => {
  const radius = 64;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset =
    circumference - ((muted ? 0 : volume) / 100) * circumference;

  const fireMedia = (
    cmd: 'play' | 'next' | 'prev' | 'mute' | 'stop' | 'volup' | 'voldown'
  ) => {
    cyberAudio.playClickChirp('left');
    onMediaCommand(cmd);
  };

  const fireBrowser = (
    cmd: 'back' | 'forward' | 'refresh' | 'home' | 'newtab' | 'closetab'
  ) => {
    cyberAudio.playClickChirp('key');
    onBrowserCommand(cmd);
  };

  return (
    <div data-testid="media-deck-view" className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
      {/* Left Column: Central Rotary Reactor Dial & Media Transport (6 cols) */}
      <div className="md:col-span-6 bg-[#0B1220] border border-[#00F0FF]/35 rounded-xl p-4 flex flex-col items-center justify-between gap-4">
        <div className="w-full flex items-center justify-between text-xs font-mono">
          <span className="text-[#00F0FF]">04. ROTARY AUDIO REACTOR</span>
          <span className="text-[#FCEE0A] tabular-nums">
            TCP:1978 (media play/vol)
          </span>
        </div>

        {/* SVG Rotary Reactor Dial */}
        <div className="relative flex items-center justify-center my-1">
          <svg className="w-44 h-44 -rotate-90" viewBox="0 0 160 160">
            <circle
              cx="80"
              cy="80"
              r={radius}
              stroke="#121C30"
              strokeWidth="12"
              fill="none"
            />
            <circle
              cx="80"
              cy="80"
              r={radius}
              stroke={muted ? '#FF0055' : '#00F0FF'}
              strokeWidth="12"
              strokeDasharray={circumference}
              strokeDashoffset={strokeDashoffset}
              strokeLinecap="round"
              fill="none"
              className="transition-all duration-150"
            />
          </svg>

          {/* Center Play/Pause & Volume Readout */}
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1">
            <button
              type="button"
              onClick={() => fireMedia('play')}
              aria-label="Play or Pause Media"
              className="w-16 h-16 rounded-full bg-[#05080F] hover:bg-[#00F0FF]/20 border-2 border-[#00F0FF] flex items-center justify-center text-[#00F0FF] shadow-[0_0_20px_rgba(0,240,255,0.25)] cursor-pointer"
            >
              {isPlaying ? <Pause className="w-6 h-6" /> : <Play className="w-6 h-6 ml-0.5" />}
            </button>
            <span className="text-xs font-mono font-bold text-white tabular-nums mt-1">
              {muted ? 'MUTED' : `VOL ${volume}%`}
            </span>
          </div>
        </div>

        {/* Tactile Media Transport Buttons */}
        <div className="w-full grid grid-cols-5 gap-1.5">
          <button
            type="button"
            onClick={() => fireMedia('prev')}
            aria-label="Previous Track"
            className="min-h-[44px] rounded-xl bg-[#05080F] hover:bg-[#00F0FF]/20 border border-slate-800 text-slate-200 flex flex-col items-center justify-center gap-0.5 cursor-pointer"
          >
            <SkipBack className="w-4 h-4 text-[#00F0FF]" />
            <span className="text-[10px] font-mono">PREV</span>
          </button>

          <button
            type="button"
            onClick={() => fireMedia('voldown')}
            aria-label="Volume Down"
            className="min-h-[44px] rounded-xl bg-[#05080F] hover:bg-[#00F0FF]/20 border border-slate-800 text-slate-200 flex flex-col items-center justify-center gap-0.5 cursor-pointer"
          >
            <Volume2 className="w-4 h-4 text-[#FCEE0A]" />
            <span className="text-[10px] font-mono">VOL -</span>
          </button>

          <button
            type="button"
            onClick={() => fireMedia('mute')}
            aria-label="Mute Toggle"
            className={`min-h-[44px] rounded-xl border flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
              muted
                ? 'bg-[#FF0055] text-white border-[#FF0055]'
                : 'bg-[#05080F] text-[#FF0055] border-[#FF0055]/40 hover:bg-[#FF0055]/20'
            }`}
          >
            <VolumeX className="w-4 h-4" />
            <span className="text-[10px] font-mono">MUTE</span>
          </button>

          <button
            type="button"
            onClick={() => fireMedia('volup')}
            aria-label="Volume Up"
            className="min-h-[44px] rounded-xl bg-[#05080F] hover:bg-[#00F0FF]/20 border border-slate-800 text-slate-200 flex flex-col items-center justify-center gap-0.5 cursor-pointer"
          >
            <Volume2 className="w-4 h-4 text-[#00FF66]" />
            <span className="text-[10px] font-mono">VOL +</span>
          </button>

          <button
            type="button"
            onClick={() => fireMedia('next')}
            aria-label="Next Track"
            className="min-h-[44px] rounded-xl bg-[#05080F] hover:bg-[#00F0FF]/20 border border-slate-800 text-slate-200 flex flex-col items-center justify-center gap-0.5 cursor-pointer"
          >
            <SkipForward className="w-4 h-4 text-[#00F0FF]" />
            <span className="text-[10px] font-mono">NEXT</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => fireMedia('stop')}
          className="w-full min-h-[38px] rounded-lg bg-[#05080F] hover:bg-[#FF0055]/20 border border-slate-800 text-xs font-mono text-slate-300 flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Square className="w-3.5 h-3.5 text-[#FF0055]" />
          <span>STOP STREAM (media stop)</span>
        </button>
      </div>

      {/* Right Column: Browser Remote Deck & Quick App Launchers (6 cols) */}
      <div className="md:col-span-6 flex flex-col gap-3.5">
        {/* Browser Control Matrix */}
        <div className="bg-[#0B1220] border border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between text-xs font-mono">
            <span className="text-[#FCEE0A] flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5" />
              <span>BROWSER NAVIGATION MATRIX</span>
            </span>
            <span className="text-slate-400">browser &lt;cmd&gt;</span>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'back', label: 'Back', icon: ArrowLeft },
                { id: 'forward', label: 'Forward', icon: ArrowRight },
                { id: 'refresh', label: 'Refresh', icon: RotateCw },
                { id: 'home', label: 'Home', icon: Home },
                { id: 'newtab', label: 'New Tab', icon: Plus },
                { id: 'closetab', label: 'Close Tab', icon: X },
              ] as const
            ).map((btn) => {
              const Icon = btn.icon;
              return (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => fireBrowser(btn.id)}
                  className="min-h-[44px] rounded-xl bg-[#05080F] hover:bg-[#00F0FF]/15 border border-slate-800 hover:border-[#00F0FF]/40 text-xs font-mono text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <Icon className="w-3.5 h-3.5 text-[#00F0FF]" />
                  <span>{btn.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Quick PC App Launchers */}
        <div className="flex-1 bg-[#0B1220] border border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between text-xs font-mono">
            <span className="text-[#00FF66]">DIRECT PC APP LAUNCHERS</span>
            <span className="text-slate-400">LWIN + utf8text</span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {[
              { name: 'Spotify', icon: Music, color: 'text-[#00FF66] border-[#00FF66]/40' },
              { name: 'YouTube', icon: Tv, color: 'text-[#FF0055] border-[#FF0055]/40' },
              { name: 'VLC Media', icon: Film, color: 'text-[#FCEE0A] border-[#FCEE0A]/40' },
              { name: 'Chrome', icon: Globe, color: 'text-[#00F0FF] border-[#00F0FF]/40' },
              { name: 'Steam Deck', icon: Gamepad2, color: 'text-[#00F0FF] border-[#00F0FF]/40' },
              { name: 'Nightwave', icon: Music, color: 'text-[#FF0055] border-[#FF0055]/40' },
            ].map((app) => {
              const Icon = app.icon;
              return (
                <button
                  key={app.name}
                  type="button"
                  onClick={() => {
                    cyberAudio.playModeSwitchSweep();
                    onLaunchApp(app.name);
                  }}
                  className={`min-h-[44px] px-3 py-2 rounded-xl bg-[#05080F] hover:bg-slate-900 border font-display font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${app.color}`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{app.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
