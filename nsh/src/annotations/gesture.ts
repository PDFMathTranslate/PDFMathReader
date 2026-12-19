import { signal, Storage, untracked } from 'nsh';
import { UserData } from 'pdf-native';
import { reducedMotion } from '../shell/motion';
import { showToast } from '../shell/Toast';
import { type Annotation, annotations, findAnnotation, removeAnnotation } from './state';
import { strings } from './strings';

/** How long a removed annotation takes to wipe away (Electron's `HIGHLIGHT_DURATION`). */
export const ERASE_MS = 320;
/** The share of `ERASE_MS` the comment marker takes, after the lines. */
export const ERASE_NOTE_MS = 60;
/** How far a dragged annotation leaves its place, in points. */
const DRAG_RADIUS = 14;
/** A press that moved further than this is a drag, not a click. */
const DRAG_SLOP = 4;
/** How far the pointer goes one way before a turn counts towards a shake. */
const SHAKE_LEG = 12;
/** The second press of Delete comes within this. */
const DOUBLE_DELETE_MS = 600;
const NOTICE_MS = 3000;

interface ShakeTrack {
  extreme: number;
  direction: number;
  turns: number;
}

export interface Shake {
  x: ShakeTrack;
  y: ShakeTrack;
  recognized: boolean;
}

export function createShake(x: number, y: number): Shake {
  return {
    x: { extreme: x, direction: 0, turns: 0 },
    y: { extreme: y, direction: 0, turns: 0 },
    recognized: false,
  };
}

/** Follows the pointer to (`x`, `y`): four alternating legs of 12 points along one axis make the
 * two back-and-forth shakes that remove an annotation (Electron's `updateAnnotationShake`). */
export function updateShake(shake: Shake, x: number, y: number): boolean {
  for (const [track, value] of [
    [shake.x, x],
    [shake.y, y],
  ] as const) {
    const delta = value - track.extreme;
    if (!track.direction) {
      if (Math.abs(delta) < SHAKE_LEG) continue;
      track.direction = Math.sign(delta);
      track.extreme = value;
    } else if (delta * track.direction > 0) track.extreme = value;
    else if (Math.abs(delta) >= SHAKE_LEG) {
      track.direction = -track.direction;
      track.extreme = value;
      track.turns += 1;
      if (track.turns >= 3) shake.recognized = true;
    }
  }
  return shake.recognized;
}

/** A dragged annotation on its tether: where it was taken hold of (points in its page's view),
 * how far it is from its place and where it is pulled to. */
export interface Tether {
  id: string;
  anchorX: number;
  anchorY: number;
  x: number;
  y: number;
  tx: number;
  ty: number;
  vx: number;
  vy: number;
  stretch: number;
  tilt: number;
}

/** One step of the tether's spring over `dt` seconds (Electron's `animateMotion`); `held` while
 * the pointer still holds the annotation. Returns `null` once it has settled in its place. */
export function stepTether(from: Tether, dt: number, held: boolean): Tether | null {
  const next = { ...from };
  const gravity = held ? 0 : Math.min(90, Math.hypot(next.x, next.y) * 18);
  next.vx += (360 * (next.tx - next.x) - 30 * next.vx) * dt;
  next.x += next.vx * dt;
  next.vy += (360 * (next.ty - next.y) - 30 * next.vy + gravity) * dt;
  next.y += next.vy * dt;
  const displacement = Math.hypot(next.x, next.y);
  if (displacement > DRAG_RADIUS) {
    const ratio = DRAG_RADIUS / displacement;
    next.x *= ratio;
    next.y *= ratio;
    const outward = (next.vx * next.x + next.vy * next.y) / (DRAG_RADIUS * DRAG_RADIUS);
    if (outward > 0) {
      next.vx -= outward * next.x;
      next.vy -= outward * next.y;
    }
  }
  const speed = Math.hypot(next.vx, next.vy);
  next.stretch = Math.min(0.025, speed / 10000);
  next.tilt = Math.max(-1.2, Math.min(1.2, next.x / 12 + next.vx / 300));
  if (!held && Math.hypot(next.x, next.y) < 0.15 && speed < 1) return null;
  return next;
}

/** How the tether `pull` moves a mark drawn at `box` (points in the page's view): less the
 * further the mark is from where the annotation was taken hold of (Electron's `motionStyle`). */
export function tetherStyle(
  pull: Tether | null | undefined,
  box: { x: number; y: number; width: number; height: number },
) {
  if (!pull) return {};
  const distance = Math.hypot(
    Math.max(box.x - pull.anchorX, 0, pull.anchorX - box.x - box.width),
    Math.max(box.y - pull.anchorY, 0, pull.anchorY - box.y - box.height),
  );
  const weight = Math.exp(-distance / 64);
  const tiltLimit = (Math.atan2(2, Math.max(box.width, box.height, 16)) * 180) / Math.PI;
  const tilt = Math.max(-tiltLimit, Math.min(tiltLimit, pull.tilt)) * weight;
  const within = (value: number, size: number) => Math.max(0, Math.min(size, value));
  return {
    transform: [
      { translateX: pull.x * weight },
      { translateY: pull.y * weight },
      { rotate: `${tilt}deg` },
      { scaleX: 1 + pull.stretch * weight },
      { scaleY: 1 - pull.stretch * weight },
    ],
    transformOrigin: [
      within(pull.anchorX - box.x, box.width),
      within(pull.anchorY - box.y, box.height),
    ],
    zIndex: 2,
  };
}

/** The annotation pressed or made last, which Delete twice removes and ⌘C copies until a press
 * elsewhere on the pages (Electron's `focused`). */
export const focusedAnnotation = signal<string | null>(null);
/** The annotation being dragged, or settling back. */
export const tether = signal<Tether | null>(null);

/** A removed annotation while its marks wipe away. */
export interface Erasing {
  docId: string;
  annotation: Annotation;
  tether: Tether | null;
}
export const erasing = signal<readonly Erasing[]>([]);

/** Removes annotation `id` at once and wipes its marks away over 320 ms, its last line first
 * (Electron's `remove` and `beginErase`). */
export function eraseAnnotation(id: string): void {
  const annotation = untracked(() => findAnnotation(id));
  const { docId } = untracked(annotations);
  if (!annotation || !docId) return;
  const pulled = untracked(tether);
  if (!untracked(reducedMotion)) {
    const entry = { docId, annotation, tether: pulled?.id === id ? pulled : null };
    erasing.update((entries) => [...entries, entry]);
    setTimeout(
      () => erasing.update((entries) => entries.filter((each) => each !== entry)),
      ERASE_MS,
    );
  }
  if (pulled?.id === id) release();
  if (untracked(focusedAnnotation) === id) focusedAnnotation.set(null);
  removeAnnotation(id);
}

const HINT_KEY = 'annotationDeleteHint';
let hinted: boolean | null = null;

/** Says once how annotations are deleted, unless this app or Electron has said it before. */
export async function hintDelete(): Promise<void> {
  if (hinted) return;
  const known = hinted === false;
  hinted = true;
  if (!known) {
    const own = await Storage.getItem(HINT_KEY).catch(() => null);
    const shared = await UserData.read('annotations/annotation-settings.json').catch(() => null);
    let told = own !== null;
    try {
      told ||= !!(JSON.parse(shared ?? '{}') as { deleteHintShown?: unknown }).deleteHintShown;
    } catch {}
    if (told) return;
  }
  void Storage.setItem(HINT_KEY, '1').catch(() => undefined);
  showToast(strings().deleteHint, NOTICE_MS);
}

let lastDelete = 0;

/** Delete or Backspace: the second press within 600 ms removes the focused annotation. */
export function pressDelete(): void {
  void hintDelete();
  const id = untracked(focusedAnnotation);
  if (!id) return;
  const now = Date.now();
  if (now - lastDelete < DOUBLE_DELETE_MS) {
    lastDelete = 0;
    eraseAnnotation(id);
  } else lastDelete = now;
}

/** Gives annotation `id` the focus. */
export function focusAnnotation(id: string | null): void {
  if (untracked(focusedAnnotation) !== id) lastDelete = 0;
  focusedAnnotation.set(id);
}

let held: { id: string; x: number; y: number; shake: Shake; dragged: boolean } | null = null;
let frame = 0;
let last = 0;

function release(): void {
  if (frame) cancelAnimationFrame(frame);
  frame = 0;
  tether.set(null);
}

function animate(now: number): void {
  frame = 0;
  const current = untracked(tether);
  if (!current) return;
  const dt = Math.min((now - (last || now)) / 1000, 1 / 60);
  last = now;
  const next = stepTether(current, dt, held !== null);
  tether.set(next);
  if (next) frame = requestAnimationFrame(animate);
}

function start(): void {
  if (frame) return;
  last = 0;
  frame = requestAnimationFrame(animate);
}

/** Whether the pointer holds an annotation. */
export const holdingAnnotation = () => held !== null;

/** The pointer took hold of annotation `id` at `anchor` in its page's view, at (`x`, `y`) in the
 * window. */
export function holdAnnotation(
  id: string,
  anchor: { x: number; y: number },
  x: number,
  y: number,
): void {
  focusAnnotation(id);
  void hintDelete();
  release();
  held = { id, x, y, shake: createShake(x, y), dragged: false };
  tether.set({
    id,
    anchorX: anchor.x,
    anchorY: anchor.y,
    x: 0,
    y: 0,
    tx: 0,
    ty: 0,
    vx: 0,
    vy: 0,
    stretch: 0,
    tilt: 0,
  });
}

/** The pointer holding an annotation moved to (`x`, `y`) in the window: the annotation follows
 * on its tether, 14 points at most. */
export function dragAnnotation(x: number, y: number): void {
  if (!held) return;
  const dx = x - held.x;
  const dy = y - held.y;
  held.dragged ||= Math.hypot(dx, dy) > DRAG_SLOP;
  updateShake(held.shake, x, y);
  const current = untracked(tether);
  if (!current) return;
  const distance = Math.hypot(dx, dy);
  const scale = distance ? (DRAG_RADIUS * Math.tanh(distance / 32)) / distance : 0;
  const target = { tx: dx * scale, ty: dy * scale };
  if (untracked(reducedMotion)) tether.set({ ...current, ...target, x: target.tx, y: target.ty });
  else {
    tether.set({ ...current, ...target });
    start();
  }
}

/** The pointer let the annotation go: one shaken twice is removed, any other springs back.
 * Returns whether the press was a click. */
export function dropAnnotation(cancelled = false): boolean {
  const gesture = held;
  held = null;
  if (!gesture) return false;
  if (!cancelled && gesture.shake.recognized) {
    eraseAnnotation(gesture.id);
    return false;
  }
  const current = untracked(tether);
  if (current && !gesture.dragged) release();
  else if (current && untracked(reducedMotion)) release();
  else if (current) {
    tether.set({ ...current, tx: 0, ty: 0, vy: current.vy + 24 });
    start();
  }
  return !cancelled && !gesture.dragged;
}
