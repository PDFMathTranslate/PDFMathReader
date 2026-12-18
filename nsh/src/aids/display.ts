import { colorScheme, computed, effect, signal, untracked } from 'nsh';
import { AppShell } from 'pdf-native';
import { preferences, setPreference, systemDisplay } from '../settings/preferences';
import { setAccentSource } from '../shell/theme';
import { DARK_APP_ICON, type DisplayPreferences } from './display-options';
import './documentFonts';

/** Appearance and window settings now (`display-options.ts`). */
export const display = computed(() => preferences().display);

/** Changes one display setting and saves the preferences. */
export function setDisplay<K extends keyof DisplayPreferences>(
  key: K,
  value: DisplayPreferences[K],
): void {
  setPreference('display', { ...untracked(preferences).display, [key]: value });
}

/** The system accent colour as last read, `null` before or where there is none. */
export const systemAccentColor = signal<string | null>(null);

/** Reads the system accent colour again (Electron follows `systemPreferences`' accent): at
 * startup, when the settings show Appearance and when a window takes the focus. */
export function refreshSystemAccentColor(): void {
  try {
    const color = AppShell.systemAccentColor();
    if (color !== untracked(systemAccentColor)) systemAccentColor.set(color);
  } catch {
    /* hosts without the extension keep the default blue */
  }
}

/** Reads System Settings › Accessibility › Display again (Reduce transparency, Increase
 * contrast), which Electron's media queries follow live: at startup and when a window takes the
 * focus; `followSystemAccessibility` takes in each change as macOS reports it. */
export function refreshSystemAccessibility(): void {
  try {
    const [reduceTransparency = false, increaseContrast = false] =
      AppShell.systemDisplayAccessibility();
    const last = untracked(systemDisplay);
    if (
      last.reduceTransparency !== reduceTransparency ||
      last.increaseContrast !== increaseContrast
    )
      systemDisplay.set({ reduceTransparency, increaseContrast });
  } catch {
    /* hosts without the extension follow the app's own setting */
  }
}

/** Takes in each change of Reduce transparency and Increase contrast as macOS reports it, for as
 * long as the app runs (`AppShell.nextSystemDisplayAccessibility`, which observes
 * `NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification`). */
async function followSystemAccessibility(): Promise<void> {
  for (;;) {
    let next: boolean[];
    try {
      next = await AppShell.nextSystemDisplayAccessibility();
    } catch {
      return;
    }
    const [reduceTransparency = false, increaseContrast = false] = next;
    const last = untracked(systemDisplay);
    if (
      last.reduceTransparency !== reduceTransparency ||
      last.increaseContrast !== increaseContrast
    )
      systemDisplay.set({ reduceTransparency, increaseContrast });
  }
}

/** Takes in each change of the system accent colour as macOS reports it, for as long as the app
 * runs (`AppShell.nextSystemAccentColor`, which observes the change natively). */
async function followSystemAccentColor(): Promise<void> {
  for (;;) {
    let color: string | null;
    try {
      color = await AppShell.nextSystemAccentColor();
    } catch {
      return;
    }
    if (color !== untracked(systemAccentColor)) systemAccentColor.set(color);
  }
}

/** The accent the chosen colour stands for: a swatch, or the system's (Electron's
 * `appearance.mjs`); `null` keeps the theme's light or dark blue. */
export function chosenAccentColor(): string | null {
  const chosen = display().accentColor;
  return chosen === 'system' ? systemAccentColor() : chosen;
}

/** Electron's Reduce padding: no gutters between pages or around them. */
export const reducePadding = computed(() => display().reducePadding);
/** The space between pages and around them, in view points: Electron's 24, 0 with Reduce
 * padding. */
export const pageGutter = () => (reducePadding() ? 0 : 24);
/** The frame around each page, in view points: Electron's 2, 0 with Reduce padding. */
export const pageFrame = () => (reducePadding() ? 0 : 2);
/** Space above the first page under the toolbar: Electron keeps at least 12 points there even
 * with Reduce padding (`.vertical-immersive .reader { padding-top: max(12px, gutter) }`). */
export const pageTopInset = () => Math.max(12, pageGutter());

/** Show paragraph boundaries. */
export const layoutVisible = computed(() => display().layoutVisible);

/** Open documents in their own windows rather than in tabs. */
export const opensWindows = computed(() => display().windowMode === 'window');

let started = false;

/** Starts following the display settings: the theme's accent, and the Dock icon, the moon icon
 * in Dark Mode and the chosen one in Light Mode, the chosen one also saved as the app bundle's
 * icon for while the app is closed (Electron's `app-icon.mjs`). Call once at startup. */
export function startDisplay(): void {
  if (started) return;
  started = true;
  setAccentSource(chosenAccentColor);
  refreshSystemAccentColor();
  void followSystemAccentColor();
  refreshSystemAccessibility();
  void followSystemAccessibility();
  effect(() => {
    const chosen = display().appIcon;
    const shown = colorScheme() === 'dark' ? DARK_APP_ICON : chosen;
    AppShell.applyIcon(shown, chosen).catch(() => {});
  });
}
