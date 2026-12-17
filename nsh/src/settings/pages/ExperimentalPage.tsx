import { Muted, Row, Section, Toggle } from '../controls';
import { general, setGeneral } from '../general-actions';
import { ChatGPTSubscriptionSection } from '../sections/ChatGPTSubscriptionSection';
import { CompanionSection } from '../sections/CompanionSection';
import { FormulaOcrSection } from '../sections/FormulaOcrSection';
import { RemoteKernelSection } from '../sections/RemoteKernelSection';
import { TocSection } from '../sections/TocSection';
import {
  DocumentLanguageRows,
  ParagraphContinuationRows,
} from '../sections/TranslationScopeSection';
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
 * removal, recents magic zoom, Jev topic sentences), Translation Behavior (document language check
 * with the shared Jev token, interrupted paragraphs, Compare translations), Providers (the ChatGPT
 * Subscription account) and Advanced Settings
 * (companion discovery, remote Precise kernel). */
export function ExperimentalPage() {
  return (
    <>
      <Section title={st('general')}>
        <FormulaOcrSection />
        <TocSection />
        <WatermarkSection />
        <RecentMagicZoomRows />
        <TopicSentenceSection />
      </Section>
      <Section title={st('translationBehavior')}>
        <DocumentLanguageRows />
        <ParagraphContinuationRows />
        <TranslationCompareSection />
      </Section>
      <Section title={st('providers')}>
        <ChatGPTSubscriptionSection />
      </Section>
      <Section title={st('advancedCategory')}>
        <CompanionSection />
        <RemoteKernelSection />
      </Section>
    </>
  );
}
