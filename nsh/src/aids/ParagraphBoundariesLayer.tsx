import { computed, View } from 'nsh';
import { targetLanguage } from '../languages';
import type { PageGeometry, PageLayerProps } from '../reader/types';
import { colors } from '../shell/theme';
import { compactRect } from '../translation/compaction';
import { pageJob } from '../translation/scheduler';
import { showTranslations } from '../translation/state';
import { withAlpha } from './decorators';
import { pageLayoutOf } from './pageLayouts';
import { layoutVisible } from './display';

/** A paragraph box in page points (top-left origin) and whether it shows a translation. */
interface Boundary {
  key: string;
  box: { x: number; y: number; width: number; height: number };
  translated: boolean;
}

/** The paragraphs of a page, as Electron's reader lays its `.paragraph` blocks: the boxes a Fast
 * or Precise kernel typeset (translated while translations show, else the source's), else the
 * layout paragraphs of the page's translation job, else, for a page nothing translates, its
 * layout read for the boundaries alone (`pageLayoutOf`). */
export function pageBoundaries(page: PageGeometry): Boundary[] {
  const state = pageJob(page.docId, page.index, page.heightPt, targetLanguage()).state();
  const shown = showTranslations();
  const boundaries: Boundary[] = state.paragraphs.map((paragraph) => ({
    key: `p${paragraph.id}`,
    box: paragraph,
    translated: shown && state.translations[paragraph.id] !== undefined,
  }));
  if (!boundaries.length && !state.math?.paragraphs.length)
    for (const paragraph of pageLayoutOf(page.docId, page.index, page.heightPt) ?? [])
      boundaries.push({ key: `p${paragraph.id}`, box: paragraph, translated: false });
  for (const paragraph of state.math?.paragraphs ?? []) {
    const translated = shown && !!state.math?.docId && !!paragraph.translatedBox;
    boundaries.push({
      key: `m${paragraph.id}`,
      box: translated ? paragraph.translatedBox! : paragraph.sourceBox,
      translated,
    });
  }
  return boundaries;
}

/** Electron's Show paragraph boundaries (`.paragraph.outlined`): every paragraph of the page is
 * outlined in the accent at half strength; one still in the original is also washed with
 * it at 6 %. The outlines never take the pointer. Nothing is drawn or read while the setting is off,
 * and no translation is started for it. */
export function ParagraphBoundariesLayer(props: PageLayerProps) {
  const boundaries = computed(() => (layoutVisible() ? pageBoundaries(props.page()) : []));
  return (
    <View
      testID={`paragraph-boundaries-${props.page().index + 1}`}
      style={{
        pointerEvents: 'none',
        position: 'absolute',
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
      }}
    >
      <Each of={boundaries()} key={(boundary) => boundary.key}>
        {(boundary) => {
          const placed = () => compactRect(props.page(), boundary().box);
          const scale = () => props.page().scale;
          return (
            <View
              testID={`paragraph-boundary-${props.page().index + 1}-${boundary().key}`}
              style={{
                position: 'absolute',
                left: boundary().box.x * scale(),
                top: placed().y * scale(),
                width: boundary().box.width * scale(),
                height: placed().height * scale(),
                borderWidth: 1,
                borderRadius: 3,
                borderColor: withAlpha(colors.accent, 0.5),
                backgroundColor: boundary().translated
                  ? 'transparent'
                  : withAlpha(colors.accent, 0.06),
              }}
            />
          );
        }}
      </Each>
    </View>
  );
}
