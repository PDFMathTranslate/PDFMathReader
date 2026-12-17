import { Muted, Row, Section, Toggle } from '../controls';
import { general, setGeneral } from '../general-actions';
import { CompanionSection } from '../sections/CompanionSection';
import { EpubSection } from '../sections/EpubSection';
import { FormulaOcrSection } from '../sections/FormulaOcrSection';
import { RemoteKernelSection } from '../sections/RemoteKernelSection';
import { TocSection } from '../sections/TocSection';
import { TopicSentenceSection } from '../sections/TopicSentenceSection';
import { TranslationCompareSection } from '../sections/TranslationCompareSection';
import { WatermarkSection } from '../sections/WatermarkSection';
import { st } from '../strings';

/** Electron's Experimental › General › Magic zoom for recent documents
 * (`RecentMagicZoomSettings`). */
function RecentMagicZoomRows() {
  return (
    <>
      <Row label={st('recentMagicZoom')}>
        <Toggle
          testID="setting-recent-magic-zoom"
          label={st('recentMagicZoom')}
          checked={general().recentMagicZoomEnabled}
          onChange={(checked) => setGeneral('recentMagicZoomEnabled', checked)}
        />
      </Row>
      <Muted>{st('recentMagicZoomHint')}</Muted>
    </>
  );
}

/** Settings › Experimental Features, grouped as Electron's `ExperimentalSettings` follows the
 * sidebar: General (formula OCR, contents generation and outline topic sentences, watermark
 * removal, remote kernel, companion discovery, EPUB, recents magic zoom, Jev topic sentences) and
 * Translation Behavior
 * (Compare translations). */
export function ExperimentalPage() {
  return (
    <>
      <Section title={st('general')}>
        <FormulaOcrSection />
        <TocSection />
        <WatermarkSection />
        <RemoteKernelSection />
        <CompanionSection />
        <EpubSection />
        <RecentMagicZoomRows />
        <TopicSentenceSection />
      </Section>
      <Section title={st('translationBehavior')}>
        <TranslationCompareSection />
      </Section>
    </>
  );
}
