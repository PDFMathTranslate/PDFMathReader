import { type JSX, signal, untracked, View } from 'nsh';

/** Electron's `scrub-input.mjs` defaults: a wheel detent is 40 points, a line 16, wheels flush
 * every 32 ms, at most 8 detents at a time. */
const WHEEL_DETENT = 40;
const WHEEL_THROTTLE_MS = 32;
const MAX_DETENTS = 8;

/** A field that Alt-drag and Alt-wheel scrub, as Electron's `createScrubInput`: dragging sideways
 * with Option held sets `deltaToValue(start, dx / pixelsPerStep)` once a frame and commits on
 * release; Option + wheel adds whole 40-point detents (8 at most per 32 ms) with
 * `deltaToValue(value, detents)`, up the wheel for more. Other presses, wheels and keys reach the
 * field. While Option is held over it, a layer with the resize cursor takes the drag. */
export function ScrubField(props: {
  read: () => number;
  write: (value: number) => void;
  deltaToValue: (value: number, delta: number) => number;
  min: number;
  max: number;
  pixelsPerStep: number;
  onCommit?: () => void;
  testID?: string;
  children: JSX.Element;
}) {
  const altHeld = signal(false);
  const dragging = signal(false);
  const clamp = (value: number) => Math.min(props.max, Math.max(props.min, value));
  let start = { x: 0, value: 0 };
  let pendingX: number | null = null;
  let frame = 0;
  const flushDrag = () => {
    frame = 0;
    if (pendingX === null) return;
    const delta = pendingX - start.x;
    pendingX = null;
    props.write(clamp(props.deltaToValue(start.value, delta / props.pixelsPerStep)));
  };
  const finishDrag = () => {
    if (!untracked(dragging)) return;
    if (frame) cancelAnimationFrame(frame);
    flushDrag();
    dragging.set(false);
    props.onCommit?.();
  };
  let remainder = 0;
  let wheelTimer: ReturnType<typeof setTimeout> | undefined;
  const flushWheel = () => {
    wheelTimer = undefined;
    const whole =
      remainder >= 0 ? Math.floor(remainder / WHEEL_DETENT) : Math.ceil(remainder / WHEEL_DETENT);
    const detents = Math.max(-MAX_DETENTS, Math.min(MAX_DETENTS, whole));
    remainder -= detents * WHEEL_DETENT;
    if (detents) {
      props.write(clamp(props.deltaToValue(clamp(props.read()), detents)));
      props.onCommit?.();
    }
    if (Math.abs(remainder) >= WHEEL_DETENT) wheelTimer = setTimeout(flushWheel, WHEEL_THROTTLE_MS);
  };
  return (
    <View
      testID={props.testID}
      onMouseMove={(event) => altHeld.set(event.modifiers.alt)}
      onMouseLeave={() => altHeld.set(false)}
      onWheel={(event) => {
        altHeld.set(event.modifiers.alt);
        if (!event.modifiers.alt) return;
        const vertical = Math.abs(event.delta.y) >= Math.abs(event.delta.x);
        const pixels =
          (vertical ? event.delta.y : event.delta.x) * (event.deltaMode === 'lines' ? 16 : 1);
        remainder -= pixels;
        wheelTimer ??= setTimeout(flushWheel, WHEEL_THROTTLE_MS);
      }}
    >
      {props.children}
      <If when={altHeld() || dragging()}>
        <View
          testID={props.testID ? `${props.testID}-layer` : undefined}
          class="absolute"
          style={{ left: 0, right: 0, top: 0, bottom: 0, cursor: 'ew-resize' }}
          onStartShouldSetResponder={(event) => event.modifiers.alt}
          onResponderGrant={(event) => {
            start = { x: event.pageX, value: clamp(props.read()) };
            pendingX = null;
            dragging.set(true);
            return true;
          }}
          onResponderMove={(event) => {
            pendingX = event.pageX;
            if (!frame) frame = requestAnimationFrame(flushDrag);
          }}
          onResponderRelease={finishDrag}
          onResponderTerminate={finishDrag}
        />
      </If>
    </View>
  );
}
