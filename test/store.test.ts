import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, loadProgress, loadSettings, saveSettings } from '../src/core/store';

afterEach(() => vi.unstubAllGlobals());

it('honours reduced motion on first use and remembers later choices per setting', () => {
  let reduced = false;
  let stored: string | null = null;
  vi.stubGlobal('localStorage', {
    getItem: () => stored,
    setItem: (_key: string, value: string) => { stored = value; },
  });
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: reduced && q === '(prefers-reduced-motion: reduce)' }));
  expect(loadSettings()).toMatchObject({ motionBlur: true, killCam: true });
  reduced = true;
  expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, motionBlur: false, killCam: false });
  stored = JSON.stringify({ killCam: true, pointer: 'touchpad' });
  const settings = loadSettings();
  expect(settings).toMatchObject({ motionBlur: false, killCam: true, pointer: 'touchpad' });
  saveSettings(settings);
  reduced = false;
  expect(loadSettings()).toEqual(settings);
});

it('keeps the reduced-motion defaults if browser storage is blocked', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  vi.stubGlobal('localStorage', { getItem() { throw new Error('Access denied'); } });
  expect(loadSettings()).toMatchObject({ motionBlur: false, killCam: false });
});

it.each([null, 'unreadable', [], 42])('can open the rifle when completed is %j', (completed) => {
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ completed, unlocked: null }) });
  expect(loadProgress()).toEqual({ completed: {}, unlocked: ['m01'] });
});
