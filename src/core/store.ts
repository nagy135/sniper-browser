import type { Progress, Settings } from './types';

export const DEFAULT_SETTINGS: Settings = {
  quality: 'high', difficulty: 'marksman', pointer: 'mouse', sensitivity: 1, touchpadSensitivity: 1.4, scopedSensitivity: 1, invertY: false, fov: 60, masterVolume: 0.8, effectsVolume: 1,
  ambienceVolume: 0.8, radioVolume: 0.9, holdToAim: true, toggleCrouch: true, subtitles: true, motionBlur: true, filmGrain: true, killCam: true, blood: true, showFps: false,
};

const SETTINGS_KEY = 'cold-bore.settings';
const PROGRESS_KEY = 'cold-bore.progress';

function read<T extends object>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return { ...structuredClone(fallback), ...(JSON.parse(raw) as Partial<T>) };
  } catch {
    /* private mode or corrupt data */
  }
  return structuredClone(fallback);
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable: progress lasts for the session */
  }
}

export function loadSettings(): Settings {
  // Start without camera sweeps or blur when requested by the OS. An explicit
  // choice in Settings still takes precedence, independently for each option.
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  return read(SETTINGS_KEY, reduce ? { ...DEFAULT_SETTINGS, motionBlur: false, killCam: false } : DEFAULT_SETTINGS);
}

export const saveSettings = (s: Settings): void => write(SETTINGS_KEY, s);
export function loadProgress(): Progress {
  const progress = read<Progress>(PROGRESS_KEY, { completed: {}, unlocked: ['m01'] });
  const { completed } = progress;
  if (!completed || typeof completed !== 'object' || Array.isArray(completed)) progress.completed = {};
  if (!Array.isArray(progress.unlocked)) progress.unlocked = ['m01'];
  return progress;
}
export const saveProgress = (p: Progress): void => write(PROGRESS_KEY, p);
