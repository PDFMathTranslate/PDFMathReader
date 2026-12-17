import {
  cleanup,
  Clipboard,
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

const AUTO_HIDE_MS = 3000;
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
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: props.danger?.() ? '#d92d20' : 'transparent',
      }}
      hoverStyle={{ backgroundColor: props.danger?.() ? '#d92d20' : 'rgba(0,0,0,0.06)' }}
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
 * a comment button and, for a highlight, a delete button that asks twice. */
export function HighlightToolbar(props: { target: () => ToolbarTarget; anchor: () => ViewRef }) {
  const armedFor = signal<string | null>(null);
  const armed = () => !!props.target().highlightId && armedFor() === props.target().highlightId;
  let lastDeleteKey = 0;
  let hideTimer: number | undefined;
  const highlight = () => findAnnotation(props.target().highlightId);
  const close = () => toolbar.set(null);
  const touch = () => {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(close, AUTO_HIDE_MS);
  };
  touch();
  cleanup(() => clearTimeout(hideTimer));
  effect(() => {
    props.target();
    untracked(touch);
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

  keymap.bind(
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

  return (
    <Overlay
      anchor={props.anchor()}
      placement="bottom"
      align="start"
      offset={10}
      margin={12}
      onPressOutside={close}
      onCancel={close}
    >
      <View
        testID="highlight-toolbar"
        onMouseMove={touch}
        onMouseEnter={touch}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 2,
          padding: 8,
          borderRadius: 20,
          borderWidth: 1,
          borderColor: '#8884',
          backgroundColor: 'rgba(250,250,250,0.64)',
          backdropFilter: 'blur(30px) saturate(1.6)',
          boxShadow: '0 8px 30px #0003',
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
                borderColor: highlight()?.color === color ? '#007aff' : 'rgba(0,0,0,0.12)',
              }}
            />
          </ToolbarButton>
        ))}
        <View style={{ width: 1, height: 22, marginHorizontal: 4, backgroundColor: '#8884' }} />
        <ToolbarButton testID="comment-highlight" label={strings().comment} onPress={comment}>
          <Image src={bubble} style={{ width: 20, height: 20 }} />
        </ToolbarButton>
        <If when={props.target().highlightId}>
          <ToolbarButton
            testID="delete-highlight"
            label={armed() ? strings().confirmDelete : strings().delete}
            onPress={remove}
            danger={armed}
          >
            <If when={armed()} else={<Image src={trash} style={{ width: 20, height: 20 }} />}>
              <Text style={{ color: '#ffffff', fontSize: 17, fontWeight: '700' }}>?</Text>
            </If>
          </ToolbarButton>
        </If>
      </View>
    </Overlay>
  );
}
