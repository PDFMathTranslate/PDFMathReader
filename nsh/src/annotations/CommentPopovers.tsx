import { keymap, Overlay, signal, Text, View } from 'nsh';
import type { ViewRef } from 'nsh';
import { Input } from 'nsh/base';
import { uiLanguage } from '../shell/strings';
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

const panelStyle = {
  width: 280,
  padding: 12,
  gap: 10,
  borderRadius: 14,
  borderWidth: 1,
  borderColor: '#8884',
  backgroundColor: 'rgba(250,250,250,0.92)',
  backdropFilter: 'blur(30px) saturate(1.6)',
  boxShadow: '0 8px 30px #0003',
} as const;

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
        backgroundColor: props.primary ? '#007aff' : 'rgba(0,0,0,0.06)',
      }}
    >
      <Text style={{ fontSize: 13, color: props.primary ? '#ffffff' : '#1d1d1f' }}>
        {props.label}
      </Text>
    </View>
  );
}

/** Edits a highlight's comment: Save or ⌘Enter keeps it, Close or Escape
 * leaves it; what is typed is kept as a draft, across launches, until then. */
export function CommentEditor(props: { annotation: () => Annotation; anchor: () => ViewRef }) {
  const id = props.annotation().id;
  const draft = signal(commentDrafts.get(id) ?? props.annotation().comment);
  const close = () => commentEditor.set(null);
  const save = () => {
    if (!findAnnotation(id)) return close();
    updateAnnotation(id, { comment: draft().trim() });
    setCommentDraft(id, null);
    close();
  };
  keymap.bind('mod+enter', save, { when: 'always' });
  return (
    <Overlay
      anchor={props.anchor()}
      placement="bottom"
      align="start"
      offset={10}
      margin={12}
      onCancel={close}
      onPressOutside={close}
    >
      <View testID="comment-editor" style={panelStyle}>
        <Text style={{ fontSize: 12, color: '#6e6e73', numberOfLines: 2 }}>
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
            borderColor: 'rgba(0,0,0,0.14)',
            backgroundColor: '#ffffff',
            fontSize: 13,
            color: '#1d1d1f',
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
export function CommentReader(props: { annotation: () => Annotation; anchor: () => ViewRef }) {
  const close = () => commentReader.set(null);
  const date = () =>
    new Date(props.annotation().modifiedAt).toLocaleString(
      uiLanguage() === 'zh' ? 'zh-CN' : 'en-US',
      { dateStyle: 'medium', timeStyle: 'short' },
    );
  return (
    <Overlay
      anchor={props.anchor()}
      placement="left"
      align="start"
      offset={8}
      margin={12}
      onCancel={close}
      onPressOutside={close}
    >
      <View testID="comment-reader" style={panelStyle}>
        <Text style={{ fontSize: 13, fontWeight: '600', color: '#1d1d1f' }}>
          {strings().originalHighlight}
        </Text>
        <Text style={{ fontSize: 13, color: '#1d1d1f' }}>
          {props.annotation().comment.trim() || props.annotation().text}
        </Text>
        <Text style={{ fontSize: 11, color: '#6e6e73' }}>{date()}</Text>
      </View>
    </Overlay>
  );
}
