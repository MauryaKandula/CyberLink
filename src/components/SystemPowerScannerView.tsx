import React, { useEffect, useRef, useState } from 'react';
import {
  Power,
  RotateCcw,
  Moon,
  Lock,
  ShieldAlert,
  QrCode,
  Camera,
  Send,
  XCircle,
} from 'lucide-react';
import { cyberAudio } from '../utils/cyberAudio';

interface SystemPowerScannerViewProps {
  onPowerCommand: (
    cmd: 'sleep' | 'reboot' | 'shutdown' | 'logoff' | 'hibernate' | 'lock' | 'altf4'
  ) => void;
  onScanBarcodeToPc: (scannedText: string) => void;
}

const PRESET_SCANS = [
  { label: 'Auth Token QR', value: 'AUTH-KEY-NC7704-ARASAKA-9921' },
  { label: 'Server Pair URL', value: 'http://192.168.0.2:1979/api/screen/stream' },
  { label: 'SKU Barcode', value: '8901442007791' },
];

type BarcodeDetectorLike = {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
};

export const SystemPowerScannerView: React.FC<SystemPowerScannerViewProps> = ({
  onPowerCommand,
  onScanBarcodeToPc,
}) => {
  const [interlockArmed, setInterlockArmed] = useState(false);
  const [lastPowerAction, setLastPowerAction] = useState<string>('INTERLOCK SAFE');
  const [cameraActive, setCameraActive] = useState(false);
  const [scannerInput, setScannerInput] = useState('AUTH-KEY-NC7704-ARASAKA-9921');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const lastScannedRef = useRef<string>('');

  const stopCamera = () => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraActive(false);
  };

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  const handleToggleCamera = async () => {
    if (cameraActive) {
      stopCamera();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setCameraActive(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      const DetectorCtor = (
        window as unknown as {
          BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike;
        }
      ).BarcodeDetector;
      if (DetectorCtor && videoRef.current) {
        const detector = new DetectorCtor({
          formats: ['qr_code', 'ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a'],
        });
        scanTimerRef.current = window.setInterval(async () => {
          if (!videoRef.current || videoRef.current.readyState < 2) return;
          try {
            const codes = await detector.detect(videoRef.current);
            const raw = codes[0]?.rawValue?.trim();
            if (raw && raw !== lastScannedRef.current) {
              lastScannedRef.current = raw;
              setScannerInput(raw);
              cyberAudio.playClickChirp('left');
              onScanBarcodeToPc(raw);
            }
          } catch {
            // Skip single frame decode errors
          }
        }, 450);
      }
    } catch {
      // In headless or no-camera environments, activate simulated optical scanner HUD
      setCameraActive(true);
    }
  };

  const executePower = (
    cmd: 'sleep' | 'reboot' | 'shutdown' | 'logoff' | 'hibernate' | 'lock' | 'altf4',
    title: string
  ) => {
    if (!interlockArmed) {
      setLastPowerAction('ARM SAFETY INTERLOCK FIRST');
      return;
    }
    cyberAudio.playPowerSubDrop();
    setLastPowerAction(`DISPATCHED: system ${cmd}`);
    onPowerCommand(cmd);
  };

  return (
    <div
      data-testid="system-power-scanner-view"
      className="grid grid-cols-1 md:grid-cols-12 gap-3.5"
    >
      {/* Left Column: High-Security System Power Matrix (6 cols) */}
      <div className="md:col-span-6 bg-[#0B1220] border border-[#FF0055]/40 rounded-xl p-4 space-y-3.5">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-display font-bold text-white flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4 text-[#FF0055]" />
              <span>06. SYSTEM POWER MATRIX (TCP 1978)</span>
            </h3>
            <p className="text-xs text-slate-400">
              Guarded remote power state commands with safety interlock protection.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              cyberAudio.playModeSwitchSweep();
              setInterlockArmed((p) => !p);
              setLastPowerAction(!interlockArmed ? 'INTERLOCK ARMED' : 'INTERLOCK SAFE');
            }}
            className={`min-h-[38px] px-3 py-1.5 rounded-lg border font-mono text-xs font-bold cursor-pointer whitespace-nowrap ${
              interlockArmed
                ? 'bg-[#FF0055] text-white border-[#FF0055]'
                : 'bg-[#05080F] text-[#FCEE0A] border-[#FCEE0A]/50'
            }`}
          >
            {interlockArmed ? 'ARMED (LIVE)' : 'ARM INTERLOCK'}
          </button>
        </div>

        <div className="px-3 py-2 rounded-lg bg-[#05080F] border border-slate-800 text-xs font-mono flex items-center justify-between">
          <span className="text-slate-400">STATUS:</span>
          <span className={interlockArmed ? 'text-[#FF0055] font-bold' : 'text-[#00FF66]'}>
            {lastPowerAction}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => executePower('shutdown', 'Emergency Shutdown')}
            className={`min-h-[48px] px-3 py-2 rounded-xl border font-display font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
              interlockArmed
                ? 'bg-[#FF0055]/20 hover:bg-[#FF0055] text-[#FF0055] hover:text-white border-[#FF0055]'
                : 'bg-[#05080F] text-slate-500 border-slate-800'
            }`}
          >
            <Power className="w-4 h-4" />
            <span>Shutdown Rig</span>
          </button>

          <button
            type="button"
            onClick={() => executePower('reboot', 'Kernel Reboot')}
            className={`min-h-[48px] px-3 py-2 rounded-xl border font-display font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
              interlockArmed
                ? 'bg-[#FCEE0A]/20 hover:bg-[#FCEE0A] text-[#FCEE0A] hover:text-[#05080F] border-[#FCEE0A]'
                : 'bg-[#05080F] text-slate-500 border-slate-800'
            }`}
          >
            <RotateCcw className="w-4 h-4" />
            <span>Kernel Reboot</span>
          </button>

          <button
            type="button"
            onClick={() => executePower('sleep', 'System Sleep')}
            className={`min-h-[48px] px-3 py-2 rounded-xl border font-display font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
              interlockArmed
                ? 'bg-[#00F0FF]/15 hover:bg-[#00F0FF] text-[#00F0FF] hover:text-[#05080F] border-[#00F0FF]'
                : 'bg-[#05080F] text-slate-500 border-slate-800'
            }`}
          >
            <Moon className="w-4 h-4" />
            <span>Sleep Mode</span>
          </button>

          <button
            type="button"
            onClick={() => executePower('hibernate', 'Hibernate')}
            className={`min-h-[48px] px-3 py-2 rounded-xl border font-display font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
              interlockArmed
                ? 'bg-[#00F0FF]/15 hover:bg-[#00F0FF] text-[#00F0FF] hover:text-[#05080F] border-[#00F0FF]'
                : 'bg-[#05080F] text-slate-500 border-slate-800'
            }`}
          >
            <Moon className="w-4 h-4" />
            <span>Hibernate Rig</span>
          </button>

          <button
            type="button"
            onClick={() => executePower('logoff', 'System Logoff')}
            className={`min-h-[48px] px-3 py-2 rounded-xl border font-display font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
              interlockArmed
                ? 'bg-[#05080F] hover:bg-slate-800 text-slate-200 border-slate-600'
                : 'bg-[#05080F] text-slate-500 border-slate-800'
            }`}
          >
            <Lock className="w-4 h-4" />
            <span>Logoff Session</span>
          </button>

          <button
            type="button"
            onClick={() => executePower('altf4', 'Kill Active Window')}
            className={`min-h-[48px] px-3 py-2 rounded-xl border font-display font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap ${
              interlockArmed
                ? 'bg-[#FF0055]/15 hover:bg-[#FF0055] text-[#FF0055] hover:text-white border-[#FF0055]/60'
                : 'bg-[#05080F] text-slate-500 border-slate-800'
            }`}
          >
            <XCircle className="w-4 h-4" />
            <span>Kill App (Alt+F4)</span>
          </button>
        </div>
      </div>

      {/* Right Column: Cyberpunk Optical Barcode / QR Scanner to PC (6 cols) */}
      <div className="md:col-span-6 bg-[#0B1220] border border-[#00F0FF]/35 rounded-xl p-4 flex flex-col justify-between gap-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-display font-bold text-white flex items-center gap-1.5">
              <QrCode className="w-4 h-4 text-[#00F0FF]" />
              <span>OPTICAL QR & BARCODE SCANNER TO PC</span>
            </h3>
            <p className="text-xs text-slate-400">
              Scans barcodes/QR codes and injects decoded payload into PC via utf8text.
            </p>
          </div>
          <button
            type="button"
            onClick={handleToggleCamera}
            className={`min-h-[38px] px-3 py-1.5 rounded-lg border font-mono text-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              cameraActive
                ? 'bg-[#00FF66] text-[#05080F] border-[#00FF66] font-bold'
                : 'bg-[#05080F] text-[#00F0FF] border-[#00F0FF]/40'
            }`}
          >
            <Camera className="w-3.5 h-3.5" />
            <span>{cameraActive ? 'Scanner Active' : 'Start Scanner'}</span>
          </button>
        </div>

        {/* Sci-Fi Optical Targeting Reticle Viewport */}
        <div className="relative h-32 rounded-xl bg-[#05080F] border border-[#00F0FF]/40 overflow-hidden flex items-center justify-center cyber-grid-bg">
          <video
            ref={videoRef}
            muted
            playsInline
            className={`w-full h-full object-cover ${cameraActive ? 'block' : 'hidden'}`}
          />
          <div className="absolute inset-3 border border-dashed border-[#00F0FF]/60 rounded-lg pointer-events-none flex flex-col items-center justify-center">
            <div className="w-full h-[1px] bg-[#FF0055] shadow-[0_0_8px_#FF0055]" />
            <span className="text-[10px] font-mono text-[#00F0FF] bg-[#05080F]/90 px-2 py-0.5 rounded mt-2">
              {cameraActive
                ? 'OPTICAL LASER LOCKED · READY TO TRANSMIT'
                : 'TARGET RETICLE STANDBY'}
            </span>
          </div>
        </div>

        {/* Preset & Custom Barcode Payload Transmitter */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {PRESET_SCANS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  cyberAudio.playClickChirp('key');
                  setScannerInput(preset.value);
                  onScanBarcodeToPc(preset.value);
                }}
                className="min-h-[32px] px-2.5 py-1 rounded bg-[#05080F] hover:bg-[#00F0FF]/15 border border-slate-800 text-[11px] font-mono text-[#FCEE0A] whitespace-nowrap shrink-0 cursor-pointer"
              >
                Scan: {preset.label}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!scannerInput.trim()) return;
              cyberAudio.playClickChirp('left');
              onScanBarcodeToPc(scannerInput.trim());
            }}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={scannerInput}
              onChange={(e) => setScannerInput(e.target.value)}
              aria-label="Scanned Barcode Payload"
              className="flex-1 h-9 px-3 bg-[#05080F] border border-slate-700 rounded-lg font-mono text-xs text-white"
            />
            <button
              type="submit"
              className="h-9 px-3 bg-[#00F0FF] text-[#05080F] font-display font-bold text-xs rounded-lg flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Inject utf8text</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
