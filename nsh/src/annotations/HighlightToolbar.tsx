import {
  cleanup,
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
  beginComment,
  commentEditor,
  findAnnotation,
  HIGHLIGHT_COLORS,
  selection,
  toolbar,
  updateAnnotation,
  type ToolbarTarget,
} from './state';
import { eraseAnnotation, focusAnnotation } from './gesture';
import { strings } from './strings';

/** Electron's toolbar hides 3 s after it opens or was last used (`touch` in
 * `useAnnotationSelection.mjs`). Here the 3 s count from the end of the fade-in, and not while
 * the pointer rests on the toolbar. */
export const AUTO_HIDE_MS = 3000;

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

const fieldsOf = (target: ToolbarTarget) => ({
  page: target.page,
  text: target.text,
  rects: target.rects.map((rect) => ({ ...rect })),
  ...(target.translation
    ? {
        origin: 'translation' as const,
        blockId: target.translation.blockId,
        language: target.translation.language,
      }
    : {}),
});

/** The floating toolbar over a selection or a highlight: five colours,
 * a comment button and, for a highlight, a delete button that asks twice and its comment below.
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
      focusAnnotation(addAnnotation(target.docId, { ...fieldsOf(target), color }).id);
      selection.set(null);
      close();
    }
  };
  const comment = () => {
    const target = props.target();
    close();
    if (target.highlightId) commentEditor.set(target.highlightId);
    else beginComment(fieldsOf(target));
  };
  const remove = () => {
    touch();
    const id = props.target().highlightId;
    if (!id) return;
    if (armed()) eraseAnnotation(id);
    else armedFor.set(id);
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
          ...(highlight()?.comment.trim() ? { borderRadius: 22 } : {}),
          padding: 8,
          ...motion.style,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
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
        <If when={highlight()?.comment.trim()}>
          {(comment) => (
            <View
              testID="toolbar-comment"
              accessibilityLabel={strings().comment}
              style={{
                width: 0,
                minWidth: '100%',
                marginTop: 8,
                padding: 8,
                borderTopWidth: 1,
                borderColor: overlayGlass.divider,
              }}
            >
              <Text style={{ fontSize: 13, lineHeight: 19.5, color: overlayGlass.text }}>
                {comment()}
              </Text>
            </View>
          )}
        </If>
      </View>
    </Overlay>
  );
}
