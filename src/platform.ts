import type { PlayerMode } from './types';

const memoryStore = new Map<string, string>();

export function setTouchGamepadForMode(
  _mode: PlayerMode | 'title',
  _lookCallback: (dx: number, dy: number) => void
): void {
  // Custom iPad/touch UI (src/touch.ts) handles virtual joystick, driving pedals,
  // swipe-to-look, and contextual buttons; keep generic overlay hidden to avoid overlap.
  window.pillowfort?.gamepad?.setControls(null);
}

export function saveLocalSafe(key: string, value: string): void {
  memoryStore.set(key, value);
  try {
    window.localStorage?.setItem(key, value);
  } catch {
    // Sandboxed iframe fallback uses memoryStore silently.
  }
}

export function loadLocalSafe(key: string): string | null {
  try {
    const val = window.localStorage?.getItem(key);
    if (val !== null && val !== undefined) return val;
  } catch {
    // Fallback below
  }
  return memoryStore.get(key) ?? null;
}
