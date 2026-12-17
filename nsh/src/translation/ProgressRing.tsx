import { Canvas, View } from 'nsh';
import { chrome, colors } from '../shell/theme';
import { tr } from './strings';
import { translationPercent } from './scheduler';

/** Electron's toolbar translation ring (`ReaderToolbar.vue`, `.translation-progress`): a track
 * circle and an accent arc filled to the queue's percent, drawn in place of the book icon while
 * pages translate. `size` is the ring's width in points. */
export function TranslationProgressRing(props: { size?: number }) {
  const size = () => props.size ?? 18;
  const percent = () => translationPercent() ?? 0;
  return (
    <View
      testID="translation-progress"
      role="progressbar"
      accessibilityLabel={tr('translationProgress')}
      accessibilityValue={{ min: 0, max: 100, now: percent() }}
      style={{ width: size(), height: size() }}
    >
      <Canvas
        testID={`translation-progress-${percent()}`}
        style={{ width: size(), height: size() }}
        draw={(cx, { width, height }) => {
          const lineWidth = Math.max(2, width / 9);
          const radius = width / 2 - lineWidth / 2 - 0.5;
          cx.lineWidth = lineWidth;
          cx.lineCap = 'round';
          cx.strokeStyle = chrome.border;
          cx.beginPath();
          cx.arc(width / 2, height / 2, radius, 0, Math.PI * 2);
          cx.stroke();
          const fraction = Math.max(0.02, percent() / 100);
          cx.strokeStyle = colors.accent;
          cx.beginPath();
          cx.arc(
            width / 2,
            height / 2,
            radius,
            -Math.PI / 2,
            -Math.PI / 2 + fraction * Math.PI * 2,
          );
          cx.stroke();
        }}
      />
    </View>
  );
}

/** The toolbar button's tooltip while pages translate: "Translating 42%". */
export function translationProgressLabel(): string | null {
  const percent = translationPercent();
  return percent === null ? null : tr('translating', { percent });
}
