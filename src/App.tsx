import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { CyberLinkSession, hostStore, parsePairLink } from './net';
import type {
  ICyberLinkSession,
  PairLink,
  SavedHost,
  SessionError,
  SessionState,
} from './net/types';
import type { ShortcutId } from '../shared/protocol';
import {
  applyUiProfile,
  loadSettings,
  saveSettings,
  type AppSettings,
} from './utils/settings';
import { configureFeedback } from './utils/feedback';
import { OnboardingView } from './components/OnboardingView';
import { DevicesView } from './components/DevicesView';
import { ConnectingView } from './components/ConnectingView';
import { SessionView } from './components/SessionView';

const PairView = lazy(() =>
  import('./components/PairView').then((m) => ({ default: m.PairView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);

type Screen = 'onboarding' | 'devices' | 'pair' | 'connecting' | 'session' | 'settings';

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(() => {
    const s = loadSettings();
    applyUiProfile(s.uiProfile);
    configureFeedback({ haptics: s.haptics, sounds: s.sounds });
    return s;
  });

  const [initialPairLink, setInitialPairLink] = useState<PairLink | null>(() => {
    if (typeof window !== 'undefined' && window.location.hash.includes('pair=')) {
      return parsePairLink(window.location.href);
    }
    return null;
  });

  const [screen, setScreen] = useState<Screen>(() => {
    if (typeof window !== 'undefined' && window.location.hash.includes('pair=')) {
      const parsed = parsePairLink(window.location.href);
      if (parsed) return 'pair';
    }
    return settings.onboardingDone ? 'devices' : 'onboarding';
  });

  const [hosts, setHosts] = useState<SavedHost[]>([]);
  const [hostsLoading, setHostsLoading] = useState(true);

  // Active session state
  const sessionRef = useRef<ICyberLinkSession | null>(null);
  const [activeHost, setActiveHost] = useState<SavedHost | null>(null);
  const [sessionState, setSessionState] = useState<SessionState>('idle');
  const [sessionError, setSessionError] = useState<SessionError | null>(null);
  const [mediaStream, setMediaStream] = useState<MediaStream | null>(null);

  const refreshHosts = useCallback(async () => {
    setHostsLoading(true);
    try {
      const list = await hostStore.list();
      setHosts(list);
    } finally {
      setHostsLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshHosts();
  }, [refreshHosts]);

  // Listen for #pair= hash changes
  useEffect(() => {
    const onHash = () => {
      if (window.location.hash.includes('pair=')) {
        const parsed = parsePairLink(window.location.href);
        if (parsed) {
          setInitialPairLink(parsed);
          setScreen('pair');
        }
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const updateSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    saveSettings(next);
    applyUiProfile(next.uiProfile);
    configureFeedback({ haptics: next.haptics, sounds: next.sounds });
  }, []);

  const handleUpdateCustomShortcuts = useCallback(
    (customShortcuts: ShortcutId[]) => {
      updateSettings({ ...settings, customShortcuts });
    },
    [settings, updateSettings]
  );

  const teardownSession = useCallback(() => {
    if (sessionRef.current) {
      sessionRef.current.disconnect('user');
      sessionRef.current = null;
    }
    setMediaStream(null);
    setSessionError(null);
    setSessionState('idle');
  }, []);

  const startSession = useCallback(
    (host: SavedHost) => {
      teardownSession();
      setActiveHost(host);
      setSessionState('connecting');
      setScreen('connecting');

      const longEdge = Math.max(window.screen.width, window.screen.height);
      const shortEdge = Math.min(window.screen.width, window.screen.height);
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      const sess = new CyberLinkSession(host, {
        profile: settings.defaultStreamProfile,
        audio: settings.audio,
        allowRelay: settings.allowRemoteRelay,
        maxWidth: Math.max(1920, Math.round(longEdge * dpr)),
        maxHeight: Math.max(1080, Math.round(shortEdge * dpr)),
      });
      sessionRef.current = sess;

      let terminalError: SessionError | null = null;

      sess.on('state', (st) => {
        setSessionState(st);
        if (st === 'streaming') {
          setScreen('session');
          hostStore.save({ ...host, lastConnectedAt: Date.now() }).then(refreshHosts).catch(() => {});
        } else if (st === 'ended') {
          if (terminalError !== null) {
            if (sessionRef.current === sess) {
              sessionRef.current = null;
            }
            setMediaStream(null);
            setScreen('connecting');
          } else {
            teardownSession();
            setScreen('devices');
          }
        }
      });

      sess.on('hostUrlUpdated', (nextUrl) => {
        setActiveHost((prev) => (prev && prev.hostId === host.hostId ? { ...prev, url: nextUrl } : prev));
        void refreshHosts();
      });

      sess.on('error', (err) => {
        terminalError = err;
        setSessionError(err);
        setScreen('connecting');
      });

      sess.on('stream', (ms) => {
        setMediaStream(ms);
      });

      sess.connect();
    },
    [refreshHosts, settings.allowRemoteRelay, settings.audio, settings.defaultStreamProfile, teardownSession]
  );

  const handleRemoveHost = useCallback(
    async (hostId: string) => {
      await hostStore.remove(hostId);
      await refreshHosts();
    },
    [refreshHosts]
  );

  const handleUpdateHostEndpoints = useCallback(
    async (host: SavedHost, patch: { url?: string; relayUrl?: string }) => {
      await hostStore.save({
        ...host,
        url: patch.url ? patch.url : host.url,
        relayUrl: patch.relayUrl !== undefined ? (patch.relayUrl || undefined) : host.relayUrl,
      });
      await refreshHosts();
    },
    [refreshHosts]
  );

  if (screen === 'onboarding') {
    return (
      <OnboardingView
        onComplete={() => {
          updateSettings({ ...settings, onboardingDone: true });
          setScreen('devices');
        }}
      />
    );
  }

  if (screen === 'pair') {
    return (
      <Suspense fallback={<div className="cl-shell min-h-[100dvh]" />}>
        <PairView
          initialPairLink={initialPairLink}
          onPaired={async (saved) => {
            setInitialPairLink(null);
            if (window.location.hash.includes('pair=')) {
              history.replaceState(null, '', window.location.pathname + window.location.search);
            }
            await refreshHosts();
            startSession(saved);
          }}
          onCancel={() => {
            setInitialPairLink(null);
            if (window.location.hash.includes('pair=')) {
              history.replaceState(null, '', window.location.pathname + window.location.search);
            }
            setScreen('devices');
          }}
        />
      </Suspense>
    );
  }

  if (screen === 'settings') {
    return (
      <Suspense fallback={<div className="cl-shell min-h-[100dvh]" />}>
        <SettingsView
          settings={settings}
          onChange={updateSettings}
          onBack={() => setScreen('devices')}
        />
      </Suspense>
    );
  }

  if (screen === 'connecting' && activeHost) {
    return (
      <ConnectingView
        host={activeHost}
        state={sessionState}
        error={sessionError}
        onRetry={() => startSession(activeHost)}
        onCancel={() => {
          teardownSession();
          setScreen('devices');
        }}
        onRePair={async () => {
          teardownSession();
          await hostStore.remove(activeHost.hostId);
          await refreshHosts();
          setScreen('pair');
        }}
      />
    );
  }

  if (screen === 'session' && sessionRef.current) {
    return (
      <SessionView
        session={sessionRef.current}
        stream={mediaStream}
        sessionState={sessionState}
        settings={settings}
        onUpdateCustomShortcuts={handleUpdateCustomShortcuts}
        onDisconnect={() => {
          teardownSession();
          setScreen('devices');
        }}
      />
    );
  }

  return (
    <DevicesView
      hosts={hosts}
      loading={hostsLoading}
      onConnect={startSession}
      onUpdateEndpoints={handleUpdateHostEndpoints}
      onRemove={handleRemoveHost}
      onOpenPair={() => {
        setInitialPairLink(null);
        setScreen('pair');
      }}
      onOpenSettings={() => setScreen('settings')}
    />
  );
}
