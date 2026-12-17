import { signal, untracked, type MouseEvent, type ViewRef, type WheelEvent } from 'nsh';
import { canScrollPagesByWheel, scrollPagesByWheel } from '../session';

/** A translated paragraph whose text overflows its box after shrinking to the smallest font:
 * where its box is (`ref`, `size()` in view points) and how it scrolls its text, giving back
 * what it could not use. */
export interface OverflowingParagraph {
  ref: ViewRef;
  size: () => { width: number; height: number };
  scroll: (deltaY: number) => number;
}

const overflowing = new Set<OverflowingParagraph>();
/** The overflowing paragraph under the pointer, whose page rows take the wheel. */
const armed = signal<OverflowingParagraph | null>(null);
let pointer: { x: number; y: number } | null = null;
let probe = 0;

function inside(
  at: { x: number; y: number },
  origin: { x: number; y: number },
  size: { width: number; height: number },
): boolean {
  return (
    at.x >= origin.x &&
    at.y >= origin.y &&
    at.x < origin.x + size.width &&
    at.y < origin.y + size.height
  );
}

/** Finds the overflowing paragraph under the pointer again (it moved, or the pages did). */
function locate(): void {
  const at = pointer;
  const ticket = ++probe;
  if (!at || !overflowing.size || !canScrollPagesByWheel()) {
    if (untracked(armed)) armed.set(null);
    return;
  }
  const candidates = [...overflowing];
  void Promise.all(candidates.map((item) => item.ref.measure().catch(() => undefined))).then(
    (measured) => {
      if (ticket !== probe) return;
      const hit = candidates.find((item, index) => {
        const origin = measured[index]?.pagePosition;
        return !!origin && inside(at, origin, item.size());
      });
      if (untracked(armed) !== (hit ?? null)) armed.set(hit ?? null);
    },
  );
}

/** A paragraph's text started or stopped overflowing; returns its removal. */
export function registerOverflowing(item: OverflowingParagraph): () => void {
  overflowing.add(item);
  locate();
  return () => {
    overflowing.delete(item);
    if (untracked(armed) === item) armed.set(null);
  };
}

/** The page area's mouse moves: where the pointer is. */
export function noteParagraphPointer(event: MouseEvent): void {
  pointer = event.pagePosition;
  if (overflowing.size || untracked(armed)) locate();
}

/** Electron's `.paragraph-text { overflow: auto }` with its scroll bar hidden: a wheel over a
 * translation that overflows its box scrolls the text. What the text cannot use (it reached
 * that end, or the wheel goes across) scrolls the pages, so a wheel is never lost; once the
 * pointer leaves the paragraph the page rows stop listening and the pages scroll natively. */
function wheel(event: WheelEvent): void {
  const item = untracked(armed);
  const factor = event.deltaMode === 'lines' ? 16 : 1;
  const deltaY = event.delta.y * factor;
  const deltaX = event.delta.x * factor;
  const left = item ? item.scroll(deltaY) : deltaY;
  if (left || deltaX) scrollPagesByWheel(left, deltaX);
  pointer = event.pagePosition;
  locate();
}

/** The page rows' wheel listener: set only while the pointer is over an overflowing
 * translation, so other wheels reach the page list untouched. */
export function paragraphRowWheel(): ((event: WheelEvent) => void) | undefined {
  return armed() ? wheel : undefined;
}
