import { Canvas, View } from 'nsh';
import { colors } from '../shell/theme';
import { tr } from './strings';
import { translationCacheOnly, translationPercent } from './scheduler';

/** Electron's toolbar translation ring (`ReaderToolbar.vue`, `.translation-progress`): a track
 * circle (18% accent) and an accent arc filled to the queue's percent, drawn in place of the
 * book icon while pages translate; the arc is grey while only the cache is read
 * (`.cache-reading`). Radius 9 and stroke 2.2 of a 24-unit box. `size` is the ring's width in
 * points. */
export function TranslationProgressRing(props: { size?: number }) {
  const size = () => props.size ?? 18;
  const percent = () => translationPercent() ?? 0;
  const cacheOnly = () => translationCacheOnly();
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
          const lineWidth = (width * 2.2) / 24;
          const radius = (width * 9) / 24;
          cx.lineWidth = lineWidth;
          cx.lineCap = 'round';
          cx.globalAlpha = 0.18;
          cx.strokeStyle = colors.accent;
          cx.beginPath();
          cx.arc(width / 2, height / 2, radius, 0, Math.PI * 2);
          cx.stroke();
          cx.globalAlpha = 1;
          const fraction = Math.max(0.02, percent() / 100);
          cx.strokeStyle = cacheOnly() ? colors.secondary : colors.accent;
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
