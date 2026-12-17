import { navText } from '../../navigation/strings';
import { Muted, Row, Section, SettingsSlider, SubOption, Toggle } from '../controls';
import { preferences, setPreference } from '../preferences';

/** Electron's General › Restore documents on startup (`data-setting="restore-documents"`). */
export function RestoreDocumentsRow() {
  return (
    <Row label={navText('restoreDocuments')} divided>
      <Toggle
        testID="restore-documents"
        label={navText('restoreDocuments')}
        checked={preferences().restoreDocuments}
        onChange={(checked) => setPreference('restoreDocuments', checked)}
      />
    </Row>
  );
}

/** Electron's General › Interaction › Auto-hide header (`data-setting="auto-hide-header"`). */
export function AutoHideHeaderRow() {
  return (
    <Row label={navText('autoHideHeader')} divided>
      <Toggle
        testID="auto-hide-header"
        label={navText('autoHideHeader')}
        checked={preferences().autoHideHeader}
        onChange={(checked) => setPreference('autoHideHeader', checked)}
      />
    </Row>
  );
}

/** Electron's `SmoothScrollingSettings.vue`: Force smooth scrolling, its hint, and Only for mouse
 * while it is on. */
export function SmoothScrollingRows() {
  return (
    <>
      <Row label={navText('forceSmoothScrolling')}>
        <Toggle
          testID="force-smooth-scrolling"
          label={navText('forceSmoothScrolling')}
          checked={preferences().forceSmoothScrolling}
          onChange={(checked) => setPreference('forceSmoothScrolling', checked)}
        />
      </Row>
      <SubOption>
        <Muted>{navText('forceSmoothScrollingHint')}</Muted>
        <If when={preferences().forceSmoothScrolling}>
          <Row label={navText('smoothScrollingMouseOnly')}>
            <Toggle
              testID="smooth-scrolling-mouse-only"
              label={navText('smoothScrollingMouseOnly')}
              checked={preferences().smoothScrollingMouseOnly}
              onChange={(checked) => setPreference('smoothScrollingMouseOnly', checked)}
            />
          </Row>
        </If>
      </SubOption>
    </>
  );
}

/** The navigation rows together: Force smooth scrolling (with Only for mouse), Auto-hide header
 * and Restore documents on startup. */
export function ReadingBehaviorRows() {
  return (
    <>
      <SmoothScrollingRows />
      <AutoHideHeaderRow />
      <RestoreDocumentsRow />
    </>
  );
}

/** Electron's General › Document processing rows: Default page crop with its horizontal and
 * vertical shares (0–50 %), the sliders dimmed and inert while the crop is off. */
export function DocumentProcessingRows() {
  const percent = (value: number) => `${Math.round(value)}%`;
  return (
    <>
      <Row label={navText('defaultPageCrop')}>
        <Toggle
          testID="default-page-crop"
          label={navText('defaultPageCrop')}
          checked={preferences().defaultPageCropEnabled}
          onChange={(checked) => setPreference('defaultPageCropEnabled', checked)}
        />
      </Row>
      <SubOption>
        <Muted>{navText('defaultPageCropHint')}</Muted>
        <SettingsSlider
          testID="default-page-crop-x"
          label={navText('cropHorizontal')}
          value={Math.round(preferences().defaultPageCropX * 100)}
          min={0}
          max={50}
          format={percent}
          disabled={!preferences().defaultPageCropEnabled}
          onChange={(value) => setPreference('defaultPageCropX', value / 100)}
        />
        <SettingsSlider
          testID="default-page-crop-y"
          label={navText('cropVertical')}
          value={Math.round(preferences().defaultPageCropY * 100)}
          min={0}
          max={50}
          format={percent}
          disabled={!preferences().defaultPageCropEnabled}
          onChange={(value) => setPreference('defaultPageCropY', value / 100)}
        />
      </SubOption>
    </>
  );
}

/** The reader navigation settings, as a section of their own; `RestoreDocumentsRow` alone fits
 * into Electron's General section beside Auto-hide header. */
export function NavigationSection() {
  return (
    <Section title={navText('navigation')}>
      <ReadingBehaviorRows />
    </Section>
  );
}
