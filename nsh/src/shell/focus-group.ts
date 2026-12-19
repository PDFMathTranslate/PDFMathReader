import { keymap, signal, type ViewRef } from 'nsh';

/** How many focused controls hold the arrow keys now; while any does, the reader leaves the
 * arrows to it, as a focused element of Electron's takes them before the page scrolls. */
export const arrowKeysHeld = signal(0);

/** Holds the arrow keys for a focused control; the returned function lets them go. */
export function holdArrowKeys(): () => void {
  arrowKeysHeld.update((count) => count + 1);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    arrowKeysHeld.update((count) => count - 1);
  };
}

/** Where a key moves the focus from row `index` of `count`, or `null` to leave it. */
type Move = (index: number, count: number) => number | null;

/** Electron's `sidebarKeyboard`: ↑ and ↓ to the row above or below, stopping at the ends. */
export const VERTICAL_STOP: Record<string, Move> = {
  up: (index) => index - 1,
  down: (index) => index + 1,
};

/** Electron's `navKey` of the settings categories: ↑ and ↓ wrapping round, Home and End. */
export const VERTICAL_WRAP: Record<string, Move> = {
  up: (index, count) => (index + count - 1) % count,
  down: (index, count) => (index + 1) % count,
  home: () => 0,
  end: (_index, count) => count - 1,
};

/** Electron's `keySelect` of the window tabs: ← and → wrapping round. */
export const HORIZONTAL_WRAP: Record<string, Move> = {
  left: (index, count) => (index + count - 1) % count,
  right: (index, count) => (index + 1) % count,
};

/** Electron's `moveMode` of the search modes: ← and → wrapping round, Home and End. */
export const HORIZONTAL_WRAP_ENDS: Record<string, Move> = {
  ...HORIZONTAL_WRAP,
  home: () => 0,
  end: (_index, count) => count - 1,
};

/** Electron's `keyboard` of the kernel modes: every arrow, wrapping round, Home and End. */
export const ALL_WRAP: Record<string, Move> = { ...VERTICAL_WRAP, ...HORIZONTAL_WRAP };

/** A row of controls the keyboard moves through, as Electron's per-view key handlers do: while one
 * has the focus, the `moves` keys press the target row (when `press` is given) and move the focus
 * there. A row not mounted yet takes the focus when it mounts. */
export function createFocusGroup(moves: Record<string, Move> = VERTICAL_STOP) {
  const rows = new Map<number, ViewRef>();
  let pending: number | null = null;
  return {
    /** Registers row `index`'s view. */
    register(index: number, node: ViewRef) {
      rows.set(index, node);
      if (pending === index) {
        pending = null;
        queueMicrotask(() => node.focus());
      }
    },
    /** Forgets row `index`'s view as its row unmounts. */
    release(index: number, node: ViewRef | undefined) {
      if (node && rows.get(index) === node) rows.delete(index);
    },
    /** Focuses row `index`, once it mounts if it has not yet. */
    focus(index: number) {
      const node = rows.get(index);
      if (node) node.focus();
      else pending = index;
    },
    /** The row's focus handlers: `count` rows in all, `press` what a press on row `target` does. */
    focusHandlers(index: () => number, count: () => number, press?: (target: number) => void) {
      let unbind: (() => void) | undefined;
      const move = (to: Move) => {
        const total = count();
        const target = to(index(), total);
        if (target === null || target < 0 || target >= total || target === index()) return;
        press?.(target);
        const node = rows.get(target);
        if (node) node.focus();
        else pending = target;
      };
      return {
        onFocus: () => {
          unbind?.();
          const release = holdArrowKeys();
          const unbindKeys = keymap.bind(
            Object.fromEntries(Object.entries(moves).map(([key, to]) => [key, () => move(to)])),
            { when: 'always' },
          );
          unbind = () => {
            unbindKeys();
            release();
          };
        },
        onBlur: () => {
          unbind?.();
          unbind = undefined;
        },
      };
    },
  };
}
