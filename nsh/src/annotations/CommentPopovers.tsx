import { createMotion, effect, keymap, Overlay, signal, Text, untracked, View } from 'nsh';
import type { ViewRef } from 'nsh';
import { Input } from 'nsh/base';
import { uiLanguage } from '../shell/strings';
import { colors, overlayGlass } from '../shell/theme';
import { glassStyle, popoverIn, popoverOut } from '../ui-glass';
import {
  commentDrafts,
  commentEditor,
  commentReader,
  findAnnotation,
  setCommentDraft,
  updateAnnotation,
  type Annotation,
} from './state';
import { strings } from './strings';

/** A comment popover's glass panel, read in JSX so that it follows the appearance. */
const panelStyle = () => ({ ...glassStyle('popover'), width: 280, padding: 12, gap: 10 });

type Side = 'top' | 'bottom' | 'left' | 'right';

/** Fades a popover in from the side of its anchor it went on, and out while `closing()`. */
function popoverMotion(closing: () => boolean, initial: Side) {
  const side = signal<Side>(initial);
  const motion = createMotion({ initial: { opacity: 0 } });
  effect(() => {
    const spec = closing() ? popoverOut(side()) : popoverIn(side());
    untracked(() => void motion.play(spec));
  });
  return { side, style: motion.style };
}

function PanelButton(props: {
  testID: string;
  label: string;
  primary?: boolean;
  onPress: () => void;
}) {
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      style={{
        paddingHorizontal: 12,
        paddingVertical: 5,
        borderRadius: 8,
        backgroundColor: props.primary ? colors.accent : overlayGlass.hover,
      }}
    >
      <Text style={{ fontSize: 13, color: props.primary ? '#ffffff' : overlayGlass.text }}>
        {props.label}
      </Text>
    </View>
  );
}

/** Edits a highlight's comment: Save or ⌘Enter keeps it, Close or Escape
 * leaves it; what is typed is kept as a draft, across launches, until then. */
export function CommentEditor(props: {
  annotation: () => Annotation;
  anchor: () => ViewRef;
  closing: () => boolean;
}) {
  const id = props.annotation().id;
  const draft = signal(commentDrafts.get(id) ?? props.annotation().comment);
  const close = () => commentEditor.set(null);
  const save = () => {
    if (!findAnnotation(id)) return close();
    updateAnnotation(id, { comment: draft().trim() });
    setCommentDraft(id, null);
    close();
  };
  const motion = popoverMotion(props.closing, 'bottom');
  effect(() => {
    if (props.closing()) return;
    return keymap.bind('mod+enter', save, { when: 'always' });
  });
  return (
    <Overlay
      anchor={props.anchor()}
      placement="bottom"
      align="start"
      offset={10}
      margin={12}
      closing={props.closing()}
      onPosition={(event) => motion.side.set(event.placement)}
      onCancel={close}
      onPressOutside={close}
    >
      <View testID="comment-editor" style={{ ...panelStyle(), ...motion.style }}>
        <Text style={{ fontSize: 12, color: overlayGlass.secondary, numberOfLines: 2 }}>
          {props.annotation().text}
        </Text>
        <Input
          testID="comment-input"
          multiline
          autoFocus
          value={draft()}
          placeholder={strings().placeholder}
          onChange={(event) => {
            draft.set(event.value);
            setCommentDraft(id, event.value === findAnnotation(id)?.comment ? null : event.value);
          }}
          style={{
            minHeight: 110,
            padding: 8,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: overlayGlass.fieldBorder,
            backgroundColor: overlayGlass.field,
            fontSize: 13,
            color: overlayGlass.text,
          }}
        />
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>
          <PanelButton testID="comment-close" label={strings().close} onPress={close} />
          <PanelButton testID="comment-save" label={strings().save} primary onPress={save} />
        </View>
      </View>
    </Overlay>
  );
}

/** Shows a highlight's comment (or its quote) and when it was last changed. */
export function CommentReader(props: {
  annotation: () => Annotation;
  anchor: () => ViewRef;
  closing: () => boolean;
}) {
  const close = () => commentReader.set(null);
  const date = () => {
    const annotation = props.annotation();
    if (annotation.dateUnknown && !annotation.modifiedAt) return strings().browser.unknownDate;
    return new Date(annotation.modifiedAt || annotation.createdAt).toLocaleString(
      uiLanguage() === 'en' ? 'en-US' : uiLanguage(),
      { dateStyle: 'medium', timeStyle: 'short' },
    );
  };
  const motion = popoverMotion(props.closing, 'left');
  return (
    <Overlay
      anchor={props.anchor()}
      placement="left"
      align="start"
      offset={8}
      margin={12}
      closing={props.closing()}
      onPosition={(event) => motion.side.set(event.placement)}
      onCancel={close}
      onPressOutside={close}
    >
      <View testID="comment-reader" style={{ ...panelStyle(), ...motion.style }}>
        <Text style={{ fontSize: 13, fontWeight: '600', color: overlayGlass.text }}>
          {strings().originalHighlight}
        </Text>
        <Text style={{ fontSize: 13, color: overlayGlass.text }}>
          {props.annotation().comment.trim() || props.annotation().text}
        </Text>
        <Text style={{ fontSize: 11, color: overlayGlass.secondary }}>{date()}</Text>
      </View>
    </Overlay>
  );
}
