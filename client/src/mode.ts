/**
 * The Gillott House "bright" look and its light / dark / auto mode.
 *
 * <html data-look="bright"> turns on the bright token layer (design/tokens.css);
 * <html data-mode="light|dark"> picks its half. The mode is a per-device choice
 * (the kitchen wall can sit in Auto while a phone stays Light), kept in
 * localStorage. Auto is dark from AUTO_DARK_FROM until AUTO_DARK_TO, device
 * clock, and is re-checked every minute so the wall changes on its own.
 *
 * This never touches data-theme: the house season stays the server's.
 */

export type Mode = 'auto' | 'light' | 'dark';
export type Shade = 'light' | 'dark';

export const MODES: readonly Mode[] = ['auto', 'light', 'dark'];
export const MODE_KEY = 'burrow-mode';
export const LOOK = 'bright';
/** Auto goes dark at 8 PM … */
export const AUTO_DARK_FROM = 20;
/** … and light again at 6 AM. */
export const AUTO_DARK_TO = 6;
export const MODE_EVENT = 'burrow-mode';

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function store(): Store | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function isMode(value: unknown): value is Mode {
  return typeof value === 'string' && (MODES as readonly string[]).includes(value);
}

/** The device's chosen mode; Auto when nothing (or nothing readable) is kept. */
export function readMode(kept: Store | null = store()): Mode {
  try {
    const raw = kept?.getItem(MODE_KEY);
    return isMode(raw) ? raw : 'auto';
  } catch {
    return 'auto';
  }
}

/** What a mode paints at this hour (0–23). */
export function shadeFor(mode: Mode, hour: number): Shade {
  if (mode === 'light' || mode === 'dark') return mode;
  return hour >= AUTO_DARK_FROM || hour < AUTO_DARK_TO ? 'dark' : 'light';
}

/** The mode after this one, for the wall's one-button switch: Auto → Light → Dark → Auto. */
export function nextMode(mode: Mode): Mode {
  return MODES[(MODES.indexOf(mode) + 1) % MODES.length]!;
}

/** Paint the look and the shade onto <html>. */
export function paintMode(mode: Mode = readMode(), now: Date = new Date(), root: HTMLElement | null = typeof document !== 'undefined' ? document.documentElement : null): Shade {
  const shade = shadeFor(mode, now.getHours());
  if (root) {
    root.dataset.look = LOOK;
    root.dataset.mode = shade;
    root.style.colorScheme = shade;
  }
  return shade;
}

/** Keep a new mode on this device and repaint at once. */
export function setMode(mode: Mode, kept: Store | null = store()): void {
  try {
    kept?.setItem(MODE_KEY, mode);
  } catch {
    // A browser that refuses storage still repaints for this visit.
  }
  paintMode(mode);
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(MODE_EVENT, { detail: mode }));
}

/** Paint now, then once a minute so Auto turns over at 8 PM and 6 AM. Returns a stop. */
export function startMode(): () => void {
  paintMode();
  if (typeof window === 'undefined') return () => {};
  const id = window.setInterval(() => paintMode(), 60_000);
  return () => window.clearInterval(id);
}
