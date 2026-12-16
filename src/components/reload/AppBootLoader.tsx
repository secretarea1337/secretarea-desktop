import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { CheckCircle2, Cpu, Globe, ShieldCheck, Sparkles, Wifi } from 'lucide-react';
import {
  playReloadCompleteSound,
  playReloadStageSound,
  playReloadStartSound,
} from './reloadAudio';

export interface AppBootLabels {
  connectingLabel: string;
  syncingLabel: string;
  readyLabel: string;
}

export interface AppBootLoaderProps {
  isOpen: boolean;
  appName?: string;
  signature?: string;
  logoSrc?: string;
  soundEnabled?: boolean;
  soundVolume?: number;
  reducedMotion?: boolean;
  isReady?: boolean;
  onComplete: () => void;
  labels?: Partial<AppBootLabels>;
}

const DEFAULT_BOOT_LABELS: AppBootLabels = {
  connectingLabel: 'Connecting',
  syncingLabel: 'Syncing',
  readyLabel: 'Ready',
};

const ORBIT_STATIONS = [
  {
    id: 'station-tl',
    Icon: Globe,
    posClass: '-translate-x-28 -translate-y-8 sm:-translate-x-40 sm:-translate-y-10',
  },
  {
    id: 'station-tr',
    Icon: Cpu,
    posClass: 'translate-x-28 -translate-y-8 sm:translate-x-40 sm:-translate-y-10',
  },
  {
    id: 'station-bl',
    Icon: Wifi,
    posClass: '-translate-x-28 translate-y-12 sm:-translate-x-40 sm:translate-y-14',
  },
  {
    id: 'station-br',
    Icon: ShieldCheck,
    posClass: 'translate-x-28 translate-y-12 sm:translate-x-40 sm:translate-y-14',
  },
];

/**
 * 60fps requestAnimationFrame quintic ease-in-out progress curve (4% -> 100% over 2220ms).
 */
export function useSmoothReloadProgress(
  isActive: boolean,
  durationMs = 2220,
  reducedMotion = false
): number {
  const [progress, setProgress] = useState(4);

  useEffect(() => {
    if (!isActive) {
      setProgress(4);
      return;
    }
    if (reducedMotion) {
      setProgress(100);
      return;
    }

    let rafId = 0;
    let startTime = 0;
    let lastInt = 4;
    setProgress(4);

    const step = (now: number) => {
      if (!startTime) startTime = now;
      const elapsed = now - startTime;
      const t = Math.max(0, Math.min(1, elapsed / durationMs));
      const eased =
        t < 0.5 ? 16 * Math.pow(t, 5) : 1 - Math.pow(-2 * t + 2, 5) / 2;
      const next = Math.round(4 + eased * 96);
      if (next !== lastInt) {
        lastInt = next;
        setProgress(next);
      }
      if (t < 1) {
        rafId = window.requestAnimationFrame(step);
      }
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [isActive, durationMs, reducedMotion]);

  return progress;
}

export interface AppleSignatureMarkProps {
  text?: string;
  reducedMotion?: boolean;
}

/**
 * Apple-style calligraphic SVG signature reveal using a left-to-right clipPath,
 * luminous gradient outline fading over 1.75s, ink fill, and curved underline path.
 */
export function AppleSignatureMark({
  text = 'Internet For EveryOne',
  reducedMotion = false,
}: AppleSignatureMarkProps) {
  const prefersReduced = useReducedMotion();
  const effectiveReduced = Boolean(reducedMotion || prefersReduced);
  const rawUid = useId();
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, '');
  const strokeGradId = `sa-sig-stroke-${uid}`;
  const fillGradId = `sa-sig-fill-${uid}`;
  const clipId = `sa-sig-clip-${uid}`;

  return (
    <div className="relative w-full max-w-[660px] mx-auto px-2">
      <svg
        viewBox="0 0 760 156"
        className="w-full h-auto overflow-visible text-slate-900 dark:text-slate-50"
        role="img"
        aria-label={text}
      >
        <defs>
          <linearGradient id={strokeGradId} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#2563EB" />
            <stop offset="50%" stopColor="#0EA5E9" />
            <stop offset="100%" stopColor="#2563EB" />
          </linearGradient>

          <linearGradient id={fillGradId} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="currentColor" />
            <stop offset="56%" stopColor="currentColor" />
            <stop offset="100%" stopColor="#2563EB" />
          </linearGradient>

          <clipPath id={clipId}>
            <motion.rect
              x="0"
              y="0"
              width="760"
              height="156"
              style={{ transformOrigin: '0px 78px' }}
              initial={effectiveReduced ? { scaleX: 1 } : { scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={
                effectiveReduced
                  ? { duration: 0 }
                  : { duration: 1.55, delay: 0.16, ease: [0.19, 1, 0.22, 1] }
              }
            />
          </clipPath>
        </defs>

        <g clipPath={`url(#${clipId})`}>
          {/* Luminous gradient stroke outline fading 0.8 -> 0.2 over 1.75s */}
          <motion.text
            x="380"
            y="94"
            textAnchor="middle"
            fill="none"
            stroke={`url(#${strokeGradId})`}
            strokeWidth="1.5"
            style={{
              fontFamily: "'Great Vibes', 'Brush Script MT', cursive",
              fontSize: '76px',
              letterSpacing: '0.015em',
            }}
            initial={effectiveReduced ? { opacity: 0.2 } : { opacity: 0.8 }}
            animate={{ opacity: 0.2 }}
            transition={
              effectiveReduced
                ? { duration: 0 }
                : { duration: 1.75, ease: [0.22, 1, 0.36, 1] }
            }
          >
            {text}
          </motion.text>

          {/* Main ink fill gradient */}
          <text
            x="380"
            y="94"
            textAnchor="middle"
            fill={`url(#${fillGradId})`}
            style={{
              fontFamily: "'Great Vibes', 'Brush Script MT', cursive",
              fontSize: '76px',
              letterSpacing: '0.015em',
            }}
          >
            {text}
          </text>
        </g>

        {/* Curved calligraphic underline stroke */}
        <motion.path
          d="M 142 124 C 248 106, 472 138, 618 112"
          fill="none"
          stroke={`url(#${strokeGradId})`}
          strokeWidth="2.8"
          strokeLinecap="round"
          initial={effectiveReduced ? { pathLength: 1 } : { pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={
            effectiveReduced
              ? { duration: 0 }
              : { duration: 0.85, delay: 0.9, ease: [0.19, 1, 0.22, 1] }
          }
        />
      </svg>
    </div>
  );
}

export function AppBootLoader({
  isOpen,
  appName = 'SecretArea',
  signature = 'Internet For EveryOne',
  logoSrc = './img/logo01.png',
  soundEnabled = true,
  soundVolume = 0.7,
  reducedMotion = false,
  isReady = true,
  onComplete,
  labels,
}: AppBootLoaderProps) {
  const prefersReduced = useReducedMotion();
  const effectiveReduced = Boolean(reducedMotion || prefersReduced);

  const mergedLabels = useMemo<AppBootLabels>(
    () => ({ ...DEFAULT_BOOT_LABELS, ...(labels || {}) }),
    [labels]
  );

  const [activeStage, setActiveStage] = useState<0 | 1 | 2>(0);
  const [minElapsed, setMinElapsed] = useState(false);
  const [logoError, setLogoError] = useState(false);

  const soundRef = useRef({ enabled: soundEnabled, volume: soundVolume });
  soundRef.current = { enabled: soundEnabled, volume: soundVolume };
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const activeProgress = useSmoothReloadProgress(isOpen, 2220, effectiveReduced);

  // Timeline: 0ms Stage 0 Connecting -> 780ms Stage 1 Syncing -> 1680ms Stage 2 Ready -> 2400ms Complete
  useEffect(() => {
    if (!isOpen) {
      setActiveStage(0);
      setMinElapsed(false);
      return;
    }

    setActiveStage(0);
    setMinElapsed(false);
    playReloadStartSound(soundRef.current);

    if (effectiveReduced) {
      setActiveStage(2);
      playReloadCompleteSound(soundRef.current);
      const fastDone = window.setTimeout(() => {
        setMinElapsed(true);
      }, 320);
      return () => window.clearTimeout(fastDone);
    }

    const stage1Timer = window.setTimeout(() => {
      setActiveStage(1);
      playReloadStageSound(soundRef.current);
    }, 780);

    const stage2Timer = window.setTimeout(() => {
      setActiveStage(2);
      playReloadCompleteSound(soundRef.current);
    }, 1680);

    const doneTimer = window.setTimeout(() => {
      setMinElapsed(true);
    }, 2400);

    return () => {
      window.clearTimeout(stage1Timer);
      window.clearTimeout(stage2Timer);
      window.clearTimeout(doneTimer);
    };
  }, [isOpen, effectiveReduced]);

  // Dismiss only once minimum timeline has elapsed AND host app is ready (with 5.5s failsafe cap)
  useEffect(() => {
    if (!isOpen) return;
    if (minElapsed && isReady) {
      onCompleteRef.current();
      return;
    }
    const failsafeTimer = window.setTimeout(() => {
      onCompleteRef.current();
    }, 5500);
    return () => window.clearTimeout(failsafeTimer);
  }, [isOpen, minElapsed, isReady]);

  const stageLabel =
    activeStage === 0
      ? mergedLabels.connectingLabel
      : activeStage === 1
      ? mergedLabels.syncingLabel
      : mergedLabels.readyLabel;

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="sa-app-boot-loader"
          role="dialog"
          aria-modal="true"
          aria-label={`${appName} — ${signature}`}
          initial={effectiveReduced ? { opacity: 1 } : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={
            effectiveReduced
              ? { opacity: 0 }
              : { opacity: 0, filter: 'blur(6px)' }
          }
          transition={{ duration: 0.45, ease: [0.19, 1, 0.22, 1] }}
          className="fixed inset-0 z-[120] min-h-[100dvh] w-full overflow-hidden bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 flex flex-col justify-between select-none"
        >
          {/* Soft radial spotlight layer behind everything */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_72%_58%_at_50%_46%,rgba(37,99,235,0.11),transparent_70%)] dark:bg-[radial-gradient(ellipse_72%_58%_at_50%_46%,rgba(59,130,246,0.22),transparent_70%)]"
          />

          <div aria-hidden="true" className="h-4 shrink-0" />

          {/* Centered Focal Stack */}
          <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-6 py-8">
            {/* Dual Rotating Orbital Rings + 4 Floating Icon Stations + Center Brand Card */}
            <div className="relative flex items-center justify-center w-64 h-40 sm:w-80 sm:h-44 mb-5">
              {/* Outer ring (-360deg, 40s linear) */}
              <motion.div
                aria-hidden="true"
                animate={effectiveReduced ? undefined : { rotate: -360 }}
                transition={
                  effectiveReduced
                    ? undefined
                    : { duration: 40, repeat: Infinity, ease: 'linear' }
                }
                className="pointer-events-none absolute w-44 h-44 sm:w-52 sm:h-52 rounded-full border border-slate-300/60 dark:border-slate-700/50"
              />

              {/* Inner ring (360deg, 28s linear) */}
              <motion.div
                aria-hidden="true"
                animate={effectiveReduced ? undefined : { rotate: 360 }}
                transition={
                  effectiveReduced
                    ? undefined
                    : { duration: 28, repeat: Infinity, ease: 'linear' }
                }
                className="pointer-events-none absolute w-32 h-32 sm:w-40 sm:h-40 rounded-full border border-dashed border-blue-500/25 dark:border-blue-400/25"
              />

              {/* 4 Orbiting Icon Badges */}
              {ORBIT_STATIONS.map(({ id, Icon, posClass }, idx) => {
                const isLit = idx <= activeStage + 1;
                return (
                  <div key={id} className={`absolute ${posClass}`}>
                    <motion.div
                      animate={{
                        y: effectiveReduced ? 0 : [0, idx % 2 === 0 ? -4 : 4, 0],
                        opacity: isLit ? 1 : 0.45,
                        scale: isLit ? 1 : 0.92,
                      }}
                      transition={{
                        y: effectiveReduced
                          ? { duration: 0 }
                          : {
                              duration: 3.6 + idx * 0.4,
                              repeat: Infinity,
                              ease: 'easeInOut',
                            },
                        opacity: { duration: 0.35 },
                        scale: { duration: 0.35 },
                      }}
                      className={`w-10 h-10 sm:w-11 sm:h-11 rounded-2xl border border-slate-200/90 dark:border-slate-700/80 bg-white/95 dark:bg-slate-900/95 shadow-sm flex items-center justify-center transition-colors duration-300 ${
                        isLit
                          ? 'text-blue-600 dark:text-blue-400'
                          : 'text-slate-400'
                      }`}
                    >
                      <Icon className="w-4 h-4 sm:w-5 sm:h-5" aria-hidden="true" />
                    </motion.div>
                  </div>
                );
              })}

              {/* Center Brand Card */}
              <div className="relative z-10 px-4 py-3 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 shadow-lg overflow-hidden flex items-center justify-center">
                {!logoError ? (
                  <img
                    src={logoSrc}
                    alt={appName}
                    decoding="async"
                    loading="eager"
                    referrerPolicy="no-referrer"
                    onError={() => setLogoError(true)}
                    className="relative z-10 h-9 sm:h-11 w-auto object-contain"
                  />
                ) : (
                  <Sparkles
                    className="relative z-10 h-9 sm:h-11 w-9 sm:w-11 text-blue-600 dark:text-blue-400"
                    aria-hidden="true"
                  />
                )}

                {/* Diagonal glass sheen sweep */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-white/75 dark:via-blue-300/25 to-transparent animate-boot-sheen"
                />
              </div>
            </div>

            {/* Apple-Style Calligraphic SVG Signature Reveal */}
            <AppleSignatureMark
              text={signature}
              reducedMotion={effectiveReduced}
            />

            {/* 3-Stage Crossfade Status + Monospace Tabular Percentage */}
            <div
              aria-live="polite"
              className="mt-4 mb-2.5 flex items-center justify-center gap-2 text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300 min-h-[22px]"
            >
              <AnimatePresence mode="wait">
                <motion.span
                  key={activeStage}
                  initial={effectiveReduced ? false : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={effectiveReduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  transition={{ duration: 0.2, ease: [0.19, 1, 0.22, 1] }}
                  className="inline-flex items-center gap-1.5"
                >
                  {activeStage === 2 && (
                    <CheckCircle2
                      className="w-4 h-4 text-emerald-500 dark:text-emerald-400 shrink-0"
                      aria-hidden="true"
                    />
                  )}
                  <span>{stageLabel}</span>
                </motion.span>
              </AnimatePresence>

              <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">
                ·
              </span>

              <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                {activeProgress}%
              </span>
            </div>

            {/* Smooth 60fps Quintic Progress Bar */}
            <div className="w-64 sm:w-72 h-1.5 rounded-full bg-slate-200/90 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full w-full rounded-full origin-left will-change-transform bg-gradient-to-r from-blue-600 via-sky-500 to-blue-600 dark:from-blue-500 dark:via-sky-400 dark:to-blue-500"
                style={{ transform: `scaleX(${activeProgress / 100})` }}
              />
            </div>
          </main>

          <div aria-hidden="true" className="h-4 shrink-0" />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
