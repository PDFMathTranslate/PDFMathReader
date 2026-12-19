import { Text, View } from 'nsh';
import { goToPageFromSidebar } from '../navigation/history';
import { chrome, colors } from '../shell/theme';
import {
  cancelTocGeneration,
  dismissTocGeneration,
  tocGeneration,
  tocGenerationMessage,
} from './contents';
import { withAlpha } from './decorators';
import type { OutlineTopicSentence } from './outlineTopics';
import { at } from './strings';

/** Contents generation's status above the outline (Electron's `.sidebar-toc-status`): the page
 * being read with a progress bar and Cancel, or the outcome with Dismiss. Nothing while idle. */
export function TocGenerationBanner() {
  const running = () => tocGeneration().status === 'running';
  const percent = () => {
    const state = tocGeneration();
    return state.status === 'running' && state.total
      ? Math.round((100 * state.done) / state.total)
      : 0;
  };
  return (
    <If when={tocGenerationMessage()}>
      {(message) => (
        <View
          testID="toc-generation"
          role="status"
          style={{
            gap: 6,
            marginHorizontal: 12,
            marginBottom: 8,
            paddingHorizontal: 10,
            paddingVertical: 8,
            borderRadius: 8,
            borderCurve: 'continuous',
            backgroundColor: withAlpha(colors.text, 0.05),
          }}
        >
          <Text style={{ fontSize: 12, lineHeight: 16.8, color: colors.secondary }}>
            {message()}
          </Text>
          <If when={running()}>
            <View
              role="progressbar"
              accessibilityValue={{ min: 0, max: 100, now: percent() }}
              style={{
                height: 4,
                overflow: 'hidden',
                borderRadius: 999,
                borderCurve: 'continuous',
                backgroundColor: withAlpha(colors.accent, 0.16),
              }}
            >
              <View
                style={{
                  width: `${percent()}%`,
                  height: 4,
                  borderRadius: 999,
                  borderCurve: 'continuous',
                  backgroundColor: colors.accent,
                }}
              />
            </View>
          </If>
          <Text
            testID="toc-generation-action"
            role="button"
            onPress={() => (running() ? cancelTocGeneration() : dismissTocGeneration())}
            style={{ alignSelf: 'flex-start', fontSize: 12, color: colors.accent }}
          >
            {at(running() ? 'tocCancel' : 'tocDismiss')}
          </Text>
        </View>
      )}
    </If>
  );
}

/** The topic sentences listed under one contents entry (`.sidebar-outline-topic`): two lines
 * at most, the page number beside them; a press goes to the page. */
export function OutlineTopicRows(props: {
  sentences: () => OutlineTopicSentence[];
  depth: () => number;
}) {
  return (
    <Each of={props.sentences()} key={(topic) => topic.id}>
      {(topic) => (
        <View
          role="button"
          accessibilityLabel={topic().sentence}
          onPress={() => goToPageFromSidebar(topic().page - 1)}
          class="flex-row rounded-[6px] corner-squircle"
          hoverStyle={{ backgroundColor: chrome.pressed }}
          style={{
            gap: 8,
            paddingVertical: 4,
            paddingRight: 8,
            paddingLeft: 28 + Math.min(props.depth() + 1, 8) * 12,
          }}
        >
          <Text
            class="flex-1"
            style={{ fontSize: 12, lineHeight: 16.8, color: colors.secondary, numberOfLines: 2 }}
          >
            {topic().sentence}
          </Text>
          <Text style={{ fontSize: 12, lineHeight: 16.8, color: colors.secondary }}>
            {String(topic().page)}
          </Text>
        </View>
      )}
    </Each>
  );
}
