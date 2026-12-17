import {
  cleanup,
  Clipboard,
  createMotion,
  effect,
  Image,
  keymap,
  Overlay,
  signal,
  Text,
  untracked,
  View,
} from 'nsh';
import type { Component, ViewRef } from 'nsh';
import { colors, overlayGlass } from '../shell/theme';
import { slow } from '../shell/motion';
import { glassStyle, POPOVER_MS, popoverIn, popoverOut } from '../ui-glass';
import bubble from './icons/bubble.svg';
import trash from './icons/trash.svg';
import {
  addAnnotation,
  commentEditor,
  findAnnotation,
  HIGHLIGHT_COLORS,
  removeAnnotation,
  selection,
  toolbar,
  updateAnnotation,
  type ToolbarTarget,
} from './state';
import { strings } from './strings';

/** Electron's toolbar hides 3 s after it opens or was last used (`touch` in
 * `useAnnotationSelection.mjs`). Here the 3 s count from the end of the fade-in, and not while
 * the pointer rests on the toolbar. */
export const AUTO_HIDE_MS = 3000;
const DOUBLE_DELETE_MS = 600;

/** `color` mixed `share` with white, as CSS `color-mix(in srgb, …)`. */
export function mixWithWhite(color: string, share: number): string {
  const value = parseInt(color.slice(1), 16);
  const channel = (shift: number) =>
    Math.round(((value >> shift) & 255) * share + 255 * (1 - share))
      .toString(16)
      .padStart(2, '0');
  return `#${channel(16)}${channel(8)}${channel(0)}`;
}

function ToolbarButton(props: {
  testID: string;
  label: string;
  onPress: () => void;
  children: ReturnType<Component>;
  danger?: () => boolean;
}) {
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      tooltip={<Text>{props.label}</Text>}
      onPress={props.onPress}
      style={{
        width: 34,
        height: 34,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 999,
        backgroundColor: props.danger?.() ? '#d92d20' : 'transparent',
      }}
      hoverStyle={{ backgroundColor: props.danger?.() ? '#b42318' : overlayGlass.hover }}
    >
      {props.children}
    </View>
  );
}

/** Copies a fresh selection or a highlight to the clipboard. */
export function copyTarget(target: ToolbarTarget) {
  void Clipboard.writeText(target.text).catch(() => undefined);
}

function createFrom(target: ToolbarTarget, color: string) {
  const annotation = addAnnotation(target.docId, {
    page: target.page,
    text: target.text,
    color,
    rects: target.rects.map((rect) => ({ ...rect })),
    ...(target.translation
      ? {
          origin: 'translation' as const,
          blockId: target.translation.blockId,
          language: target.translation.language,
        }
      : {}),
  });
  selection.set(null);
  return annotation;
}

/** The floating toolbar over a selection or a highlight: five colours,
 * a comment button and, for a highlight, a delete button that asks twice.
 * A Liquid Glass capsule that fades in from the side of the text it went on
 * and out again while `closing()`, as Electron's `annotation-fade`.
 *
 * Its overlay has no `onPressOutside`: NSH swallows a secondary click outside an overlay that
 * listens for one, so a right click on the page would only close the toolbar. Without it the click
 * reaches the page, whose layer closes the toolbar and opens the glass menu, as in Electron; a
 * press on any page closes it too, and elsewhere the auto-hide does. */
export function HighlightToolbar(props: {
  target: () => ToolbarTarget;
  anchor: () => ViewRef;
  closing: () => boolean;
}) {
  const armedFor = signal<string | null>(null);
  const armed = () => !!props.target().highlightId && armedFor() === props.target().highlightId;
  let lastDeleteKey = 0;
  let hideTimer: number | undefined;
  let hovered = false;
  let opened = false;
  const highlight = () => findAnnotation(props.target().highlightId);
  const close = () => toolbar.set(null);
  const touch = () => {
    clearTimeout(hideTimer);
    if (hovered) return;
    hideTimer = setTimeout(close, AUTO_HIDE_MS + (opened ? 0 : slow(POPOVER_MS)));
  };
  cleanup(() => clearTimeout(hideTimer));
  effect(() => {
    props.target();
    untracked(touch);
    opened = true;
  });

  const pick = (color: string) => {
    touch();
    const target = props.target();
    if (target.highlightId) {
      updateAnnotation(target.highlightId, { color });
    } else {
      createFrom(target, color);
      close();
    }
  };
  const comment = () => {
    const target = props.target();
    const id = target.highlightId ?? createFrom(target, HIGHLIGHT_COLORS[0]).id;
    close();
    commentEditor.set(id);
  };
  const remove = () => {
    touch();
    const id = props.target().highlightId;
    if (!id) return;
    if (armed()) removeAnnotation(id);
    else armedFor.set(id);
  };
  const deleteKey = () => {
    touch();
    const id = props.target().highlightId;
    if (!id) return;
    const now = Date.now();
    if (now - lastDeleteKey <= DOUBLE_DELETE_MS) {
      removeAnnotation(id);
    } else {
      lastDeleteKey = now;
      armedFor.set(id);
    }
  };

  const side = signal<'top' | 'bottom' | 'left' | 'right'>('bottom');
  const motion = createMotion({ initial: { opacity: 0 } });
  effect(() => {
    const placement = side();
    const spec = props.closing() ? popoverOut(placement) : popoverIn(placement);
    untracked(() => void motion.play(spec));
  });

  effect(() => {
    if (props.closing()) return;
    return keymap.bind(
      {
        ...Object.fromEntries(
          HIGHLIGHT_COLORS.map((color, index) => [String(index + 1), () => pick(color)]),
        ),
        '6': comment,
        'mod+c': () => {
          touch();
          copyTarget(props.target());
        },
        backspace: deleteKey,
        delete: deleteKey,
      },
      { when: 'notEditing' },
    );
  });

  return (
    <Overlay
      anchor={props.anchor()}
      placement="bottom"
      align="start"
      offset={10}
      margin={12}
      closing={props.closing()}
      onPosition={(event) => side.set(event.placement)}
      onCancel={close}
    >
      <View
        testID="highlight-toolbar"
        onMouseEnter={() => {
          hovered = true;
          touch();
        }}
        onMouseLeave={() => {
          hovered = false;
          touch();
        }}
        style={{
          ...glassStyle('palette'),
          flexDirection: 'row',
          alignItems: 'center',
          gap: 2,
          padding: 8,
          ...motion.style,
        }}
      >
        {HIGHLIGHT_COLORS.map((color, index) => (
          <ToolbarButton
            testID={`swatch-${index + 1}`}
            label={strings().colors[index]}
            onPress={() => pick(color)}
          >
            <View
              style={{
                width: 20,
                height: 20,
                borderRadius: 10,
                backgroundColor: mixWithWhite(color, 0.42),
                borderWidth: highlight()?.color === color ? 2 : 1,
                borderColor: highlight()?.color === color ? colors.accent : overlayGlass.divider,
              }}
            />
          </ToolbarButton>
        ))}
        <View
          style={{
            width: 1,
            height: 20,
            marginHorizontal: 4,
            backgroundColor: overlayGlass.divider,
          }}
        />
        <ToolbarButton testID="comment-highlight" label={strings().comment} onPress={comment}>
          <Image src={bubble} style={{ width: 20, height: 20, tintColor: overlayGlass.text }} />
        </ToolbarButton>
        <If when={props.target().highlightId}>
          <ToolbarButton
            testID="delete-highlight"
            label={armed() ? strings().confirmDelete : strings().delete}
            onPress={remove}
            danger={armed}
          >
            <If
              when={armed()}
              else={
                <Image
                  src={trash}
                  style={{ width: 20, height: 20, tintColor: overlayGlass.text }}
                />
              }
            >
              <Text style={{ color: '#ffffff', fontSize: 17, fontWeight: '700' }}>?</Text>
            </If>
          </ToolbarButton>
        </If>
      </View>
    </Overlay>
  );
}
