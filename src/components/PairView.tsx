import React, { useEffect, useRef, useState, useCallback } from 'react';
import { ArrowLeft, Camera, KeyRound, Link2, Loader2, QrCode, X } from 'lucide-react';
import { hostStore, pairWithHost, parsePairLink } from '../net';
import type { PairLink, SavedHost } from '../net/types';
import { formatPairCode, normalizeHostSignalUrl } from '../utils/mouseEngine';
import { playUiFeedback } from '../utils/feedback';

interface PairViewProps {
  initialPairLink?: PairLink | null;
  onPaired: (host: SavedHost) => void;
  onCancel: () => void;
}

type PairTab = 'scan' | 'manual';

export function PairView({ initialPairLink, onPaired, onCancel }: PairViewProps) {
  const canUseCamera = typeof window !== 'undefined' && window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;
  const [tab, setTab] = useState<PairTab>(canUseCamera && !initialPairLink ? 'scan' : 'manual');

  const [hostInput, setHostInput] = useState(initialPairLink?.url ?? '');
  const [codeInput, setCodeInput] = useState(
    initialPairLink?.pairCode ? formatPairCode(initialPairLink.pairCode) : ''
  );
  const [linkPaste, setLinkPaste] = useState('');
  const [pastedRelay, setPastedRelay] = useState<{ relayUrl?: string; hostId?: string } | null>(
    initialPairLink?.relayUrl ? { relayUrl: initialPairLink.relayUrl, hostId: initialPairLink.hostId } : null
  );
  const [pairing, setPairing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cancelledRef = useRef(false);

  const runPair = useCallback(
    async (link: PairLink) => {
      if (pairing) return;
      cancelledRef.current = false;
      setError(null);
      setPairing(true);
      try {
        const deviceName = await hostStore.getDeviceName();
        const saved = await pairWithHost({
          url: link.url,
          pairCode: link.pairCode.replace(/[^a-zA-Z0-9]/g, ''),
          deviceName,
          platform: navigator.platform || 'web',
          relayUrl: link.relayUrl,
          hostIdForRelay: link.hostId,
        });
        if (cancelledRef.current) return;
        await hostStore.save(saved);
        playUiFeedback('mode');
        onPaired(saved);
      } catch (err) {
        if (cancelledRef.current) return;
        const msg = err instanceof Error ? err.message : 'Pairing failed. Check code and network.';
        setError(msg);
        setPairing(false);
      }
    },
    [onPaired, pairing]
  );

  // If opened via #pair=... deep link, start pairing immediately
  useEffect(() => {
    if (initialPairLink) {
      runPair(initialPairLink);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Camera QR scanner (~10 fps)
  useEffect(() => {
    if (tab !== 'scan' || !canUseCamera || pairing) return;

    let stream: MediaStream | null = null;
    let timer: number | null = null;
    let stopped = false;

    const startCamera = async () => {
      setCameraError(null);
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (stopped) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play().catch(() => {});

        const BarcodeDetectorCtor = (
          window as unknown as {
            BarcodeDetector?: new (opts: { formats: string[] }) => {
              detect: (src: ImageBitmapSource) => Promise<Array<{ rawValue: string }>>;
            };
          }
        ).BarcodeDetector;
        const detector = BarcodeDetectorCtor
          ? new BarcodeDetectorCtor({ formats: ['qr_code'] })
          : null;
        let jsQrFn: typeof import('jsqr')['default'] | null = null;
        let scanInFlight = false;

        timer = window.setInterval(async () => {
          if (stopped || scanInFlight || !videoRef.current || videoRef.current.readyState < 2) return;
          scanInFlight = true;
          const v = videoRef.current;
          try {
            let raw: string | null = null;
            if (detector) {
              const codes = await detector.detect(v);
              if (codes.length > 0 && codes[0].rawValue) raw = codes[0].rawValue;
            } else {
              if (!jsQrFn) {
                jsQrFn = (await import('jsqr')).default;
              }
              const canvas = canvasRef.current;
              if (!canvas) return;
              const w = Math.min(640, v.videoWidth || 640);
              const h = Math.round((w / (v.videoWidth || 640)) * (v.videoHeight || 480));
              if (canvas.width !== w) canvas.width = w;
              if (canvas.height !== h) canvas.height = h;
              const ctx = canvas.getContext('2d', { willReadFrequently: true });
              if (!ctx) return;
              ctx.drawImage(v, 0, 0, w, h);
              const img = ctx.getImageData(0, 0, w, h);
              const decoded = jsQrFn(img.data, w, h, { inversionAttempts: 'dontInvert' });
              if (decoded?.data) raw = decoded.data;
            }

            if (raw) {
              const parsed = parsePairLink(raw);
              if (parsed) {
                stopped = true;
                if (timer) clearInterval(timer);
                stream?.getTracks().forEach((t) => t.stop());
                playUiFeedback('click');
                runPair(parsed);
              }
            }
          } catch {
            // Ignore per-frame decode errors
          } finally {
            scanInFlight = false;
          }
        }, 100);
      } catch (err) {
        setCameraError(
          err instanceof Error ? err.message : 'Camera permission denied or unavailable.'
        );
      }
    };

    startCamera();

    return () => {
      stopped = true;
      if (timer) clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [tab, canUseCamera, pairing, runPair]);

  const handlePasteLinkChange = (val: string) => {
    setLinkPaste(val);
    const parsed = parsePairLink(val.trim());
    if (parsed) {
      setHostInput(parsed.url);
      setCodeInput(formatPairCode(parsed.pairCode));
      setPastedRelay(parsed.relayUrl ? { relayUrl: parsed.relayUrl, hostId: parsed.hostId } : null);
      setError(null);
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    playUiFeedback('click');
    const cleanCode = codeInput.replace(/[^a-zA-Z0-9]/g, '');
    if (cleanCode.length < 16) {
      setError('Enter the full 16-character pairing code.');
      return;
    }
    const url = normalizeHostSignalUrl(hostInput);
    if (!url) {
      setError('Enter the host PC IP address or signaling URL.');
      return;
    }
    runPair({
      url,
      pairCode: cleanCode,
      ...(pastedRelay?.relayUrl ? { relayUrl: pastedRelay.relayUrl } : {}),
      ...(pastedRelay?.hostId ? { hostId: pastedRelay.hostId } : {}),
    });
  };

  return (
    <div className="cl-shell cl-atmosphere min-h-[100dvh] flex flex-col max-w-lg mx-auto px-4 sm:px-6 py-6">
      <header className="flex items-center justify-between mb-6">
        <button
          type="button"
          onClick={() => {
            playUiFeedback('click');
            cancelledRef.current = true;
            onCancel();
          }}
          className="cl-btn flex items-center gap-2 px-3 min-h-[44px] rounded-xl cl-card text-sm text-[var(--cl-text-muted)] hover:text-[var(--cl-text)]"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back</span>
        </button>
        <span className="cl-label-caps">Pair New PC</span>
        <div className="w-16" />
      </header>

      {pairing ? (
        <div className="cl-card cl-card-active rounded-2xl p-8 my-auto text-center flex flex-col items-center">
          <div className="w-14 h-14 rounded-2xl bg-[var(--cl-surface-elevated)] border border-[var(--cl-border)] flex items-center justify-center mb-5">
            <Loader2 className="w-7 h-7 text-[var(--cl-accent)] animate-spin" />
          </div>
          <h2 className="text-lg font-semibold text-[var(--cl-text)] mb-2">
            Waiting for approval on your PC…
          </h2>
          <p className="text-sm text-[var(--cl-text-muted)] mb-6">
            Confirm the pairing prompt in CyberLink Host on your computer to finish exchanging keys.
          </p>
          <button
            type="button"
            onClick={() => {
              playUiFeedback('click');
              cancelledRef.current = true;
              setPairing(false);
            }}
            className="cl-btn flex items-center gap-2 px-5 min-h-[44px] rounded-xl cl-card text-xs font-semibold uppercase tracking-wider text-[var(--cl-text-muted)] hover:text-[var(--cl-text)]"
          >
            <X className="w-4 h-4" />
            <span>Cancel</span>
          </button>
        </div>
      ) : (
        <div className="flex-1 flex flex-col gap-5 pb-safe">
          {canUseCamera && (
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl cl-card">
              <button
                type="button"
                onClick={() => {
                  playUiFeedback('click');
                  setTab('scan');
                }}
                className={`cl-btn flex items-center justify-center gap-2 min-h-[44px] rounded-lg text-sm font-medium ${
                  tab === 'scan'
                    ? 'bg-[var(--cl-accent)] text-[var(--cl-accent-contrast)]'
                    : 'text-[var(--cl-text-muted)]'
                }`}
              >
                <QrCode className="w-4 h-4" />
                <span>Scan QR</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  playUiFeedback('click');
                  setTab('manual');
                }}
                className={`cl-btn flex items-center justify-center gap-2 min-h-[44px] rounded-lg text-sm font-medium ${
                  tab === 'manual'
                    ? 'bg-[var(--cl-accent)] text-[var(--cl-accent-contrast)]'
                    : 'text-[var(--cl-text-muted)]'
                }`}
              >
                <KeyRound className="w-4 h-4" />
                <span>Enter Code</span>
              </button>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-[rgba(255,42,77,0.35)] bg-[rgba(255,42,77,0.1)] px-4 py-3 text-sm text-[var(--cl-crimson)]">
              {error}
            </div>
          )}

          {tab === 'scan' && canUseCamera ? (
            <div className="cl-card rounded-2xl overflow-hidden flex flex-col">
              <div className="relative aspect-[4/3] bg-black flex items-center justify-center">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />
                <canvas ref={canvasRef} className="hidden" />
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="w-52 h-52 rounded-2xl border-2 border-[var(--cl-accent)] shadow-[0_0_0_9999px_rgba(5,7,10,0.55)]" />
                </div>
                {cameraError && (
                  <div className="absolute inset-0 bg-[#05070A]/90 flex flex-col items-center justify-center p-6 text-center">
                    <Camera className="w-8 h-8 text-[var(--cl-amber)] mb-3" />
                    <p className="text-sm text-[var(--cl-text)] mb-1">Camera unavailable</p>
                    <p className="text-xs text-[var(--cl-text-muted)] mb-4">{cameraError}</p>
                    <button
                      type="button"
                      onClick={() => setTab('manual')}
                      className="cl-btn px-4 min-h-[44px] rounded-xl bg-[var(--cl-accent)] text-[var(--cl-accent-contrast)] text-xs font-semibold"
                    >
                      Enter Code Manually
                    </button>
                  </div>
                )}
              </div>
              <div className="p-4 text-center text-xs text-[var(--cl-text-muted)]">
                Point your camera at the QR code shown in CyberLink Host on your PC.
              </div>
            </div>
          ) : (
            <form onSubmit={handleManualSubmit} className="cl-card rounded-2xl p-5 flex flex-col gap-4">
              {!canUseCamera && (
                <p className="text-xs text-[var(--cl-amber)]">
                  Camera QR scanning requires a secure (HTTPS) context. Paste the pairing link or enter the host IP and code below.
                </p>
              )}

              <div>
                <label className="cl-label-caps block mb-1.5" htmlFor="pair-link-paste">
                  Paste Pairing Link (Optional)
                </label>
                <div className="relative">
                  <Link2 className="w-4 h-4 text-[var(--cl-text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="pair-link-paste"
                    type="text"
                    value={linkPaste}
                    onChange={(e) => handlePasteLinkChange(e.target.value)}
                    placeholder="https://…/#pair=…"
                    className="w-full min-h-[46px] pl-10 pr-3 rounded-xl bg-[var(--cl-bg)] border border-[var(--cl-hairline)] text-sm text-[var(--cl-text)] placeholder:text-[var(--cl-text-muted)]/50"
                  />
                </div>
              </div>

              <div className="h-px bg-[var(--cl-hairline)]" />

              <div>
                <label className="cl-label-caps block mb-1.5" htmlFor="host-ip">
                  Host IP or Signal URL
                </label>
                <input
                  id="host-ip"
                  type="text"
                  value={hostInput}
                  onChange={(e) => setHostInput(e.target.value)}
                  placeholder="192.168.1.20"
                  autoCapitalize="none"
                  autoCorrect="off"
                  className="w-full min-h-[46px] px-3.5 rounded-xl bg-[var(--cl-bg)] border border-[var(--cl-hairline)] text-sm font-mono text-[var(--cl-text)] placeholder:text-[var(--cl-text-muted)]/50"
                />
              </div>

              <div>
                <label className="cl-label-caps block mb-1.5" htmlFor="pair-code">
                  16-Character Pairing Code
                </label>
                <input
                  id="pair-code"
                  type="text"
                  value={codeInput}
                  onChange={(e) => setCodeInput(formatPairCode(e.target.value))}
                  placeholder="XXXX-XXXX-XXXX-XXXX"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                  className="w-full min-h-[48px] px-3.5 rounded-xl bg-[var(--cl-bg)] border border-[var(--cl-hairline)] text-base font-mono tracking-widest text-[var(--cl-text)] placeholder:text-[var(--cl-text-muted)]/50"
                />
              </div>

              <button
                type="submit"
                className="cl-btn mt-2 w-full min-h-[48px] rounded-xl bg-[var(--cl-accent)] text-[var(--cl-accent-contrast)] font-semibold text-sm"
              >
                Pair with Host
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
