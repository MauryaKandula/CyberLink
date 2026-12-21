import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Monitor, QrCode, Sliders, ArrowRight, Check } from 'lucide-react';
import { playUiFeedback } from '../utils/feedback';

interface OnboardingViewProps {
  onComplete: () => void;
}

const SLIDES = [
  {
    step: '01 / HOST',
    title: 'Install CyberLink Host on your PC',
    body: 'Run the lightweight CyberLink Host on Windows for hardware-accelerated desktop capture, system audio, and low-latency input injection.',
    icon: Monitor,
  },
  {
    step: '02 / PAIR',
    title: 'Scan the QR code',
    body: 'Pair once over local Wi-Fi or relay using a one-time 80-bit pairing secret. Every session is mutually authenticated with HMAC-sealed signaling.',
    icon: QrCode,
  },
  {
    step: '03 / CONTROL',
    title: "You're in control",
    body: '120 Hz precision trackpad, direct touch, S Pen hover, full keyboard chords, virtual & physical gamepad, media deck, and clipboard sync.',
    icon: Sliders,
  },
] as const;

export function OnboardingView({ onComplete }: OnboardingViewProps) {
  const [index, setIndex] = useState(0);
  const slide = SLIDES[index];
  const Icon = slide.icon;
  const isLast = index === SLIDES.length - 1;

  const handleNext = () => {
    playUiFeedback('click');
    if (isLast) {
      onComplete();
    } else {
      setIndex((i) => i + 1);
    }
  };

  return (
    <div className="cl-shell cl-atmosphere min-h-[100dvh] flex flex-col justify-between px-6 py-8 max-w-lg mx-auto">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-2.5 h-2.5 rounded-full bg-[var(--cl-accent)]" />
          <span className="font-semibold tracking-tight text-sm text-[var(--cl-text)]">
            CYBERLINK
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            playUiFeedback('click');
            onComplete();
          }}
          className="cl-btn px-3 py-2 min-h-[44px] text-xs font-medium tracking-wider uppercase text-[var(--cl-text-muted)] hover:text-[var(--cl-text)]"
        >
          Skip
        </button>
      </div>

      <div className="my-auto py-8">
        <AnimatePresence mode="wait">
          <motion.div
            key={index}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ type: 'spring', stiffness: 360, damping: 30 }}
            className="cl-card rounded-2xl p-7"
          >
            <div className="w-12 h-12 rounded-xl bg-[var(--cl-surface-elevated)] border border-[var(--cl-hairline)] flex items-center justify-center mb-6">
              <Icon className="w-6 h-6 text-[var(--cl-accent)]" />
            </div>
            <p className="cl-label-caps mb-2">{slide.step}</p>
            <h1 className="text-2xl font-semibold tracking-tight text-[var(--cl-text)] mb-3">
              {slide.title}
            </h1>
            <p className="text-sm leading-relaxed text-[var(--cl-text-muted)]">
              {slide.body}
            </p>
          </motion.div>
        </AnimatePresence>
      </div>

      <div className="flex items-center justify-between gap-4 pb-safe">
        <div className="flex items-center gap-2">
          {SLIDES.map((s, i) => (
            <button
              key={s.step}
              type="button"
              aria-label={`Step ${i + 1}`}
              onClick={() => {
                playUiFeedback('click');
                setIndex(i);
              }}
              className={`h-1.5 rounded-full transition-all ${
                i === index
                  ? 'w-7 bg-[var(--cl-accent)]'
                  : 'w-2 bg-white/15 hover:bg-white/30'
              }`}
            />
          ))}
        </div>

        <button
          type="button"
          onClick={handleNext}
          className="cl-btn flex items-center gap-2 px-6 min-h-[48px] rounded-xl bg-[var(--cl-accent)] text-[var(--cl-accent-contrast)] font-semibold text-sm"
        >
          {isLast ? (
            <>
              <span>Get Started</span>
              <Check className="w-4 h-4" />
            </>
          ) : (
            <>
              <span>Continue</span>
              <ArrowRight className="w-4 h-4" />
            </>
          )}
        </button>
      </div>
    </div>
  );
}
