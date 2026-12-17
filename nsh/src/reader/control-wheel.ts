import { type MouseEvent, signal, type WheelEvent } from 'nsh';

type Pinch = (event: {
  position: { x: number; y: number };
  delta: number;
  phase: 'start' | 'move' | 'end';
}) => void;

/** Electron's Control + wheel zoom (`reader-pinch.mjs` `pinchWheel`): each wheel event scales the
 * zoom by e^(-deltaY · 0.01), a line counted as 16 points, about the point under the pointer, and
 * the zoom is laid out 160 ms after the last one, as a touchpad pinch is: the events go to the
 * reader's `pinch`.
 *
 * A wheel listener around the page list only observes its scrolls, and one inside it takes every
 * wheel; so the page rows listen (`rowWheel()`) only while Control is held, which the page area's
 * `onMouseMove` (`noteModifiers`) hears, a modifier pressed over a resting pointer included. A
 * wheel without Control that still reaches them hands the next ones back to the list. */
export function createControlWheel(pinch: () => Pinch | null) {
  const held = signal(false);
  let origin = { x: 0, y: 0 };
  const noteModifiers = (event: MouseEvent) => {
    held.set(!!event.modifiers.control);
    origin = {
      x: event.pagePosition.x - event.position.x,
      y: event.pagePosition.y - event.position.y,
    };
  };
  const wheel = (event: WheelEvent) => {
    if (!event.modifiers.control) {
      held.set(false);
      return;
    }
    const delta = event.delta.y * (event.deltaMode === 'lines' ? 16 : 1);
    if (!delta) return;
    pinch()?.({
      position: { x: event.pagePosition.x - origin.x, y: event.pagePosition.y - origin.y },
      delta: Math.exp(-delta * 0.01) - 1,
      phase: 'move',
    });
  };
  return { noteModifiers, rowWheel: () => (held() ? wheel : undefined) };
}
