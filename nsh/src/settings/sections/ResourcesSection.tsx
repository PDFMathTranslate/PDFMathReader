import { localize } from '../../i18n/localize';
import { Muted, Row, Section, Toggle } from '../controls';
import { preferences, setPreference } from '../preferences';

const zh = {
  resources: '资源',
  reduceResourceUsage: '降低资源占用',
  reduceResourceUsageHint: '窗口最小化或应用非前台时暂停绘制并释放页面位图；全文翻译继续执行。',
  reduceBackgroundFrameRate: '后台时降低渲染帧率',
};

const en: typeof zh = {
  resources: 'Resources',
  reduceResourceUsage: 'Reduce resource usage',
  reduceResourceUsageHint:
    'Pause background rendering and release page bitmaps when minimized or inactive. Full-document translation continues.',
  reduceBackgroundFrameRate: 'Reduce rendering frame rate in background',
};

/** This module's words in the interface language. */
const table = localize('settings/sections/ResourcesSection', zh, en);

const text = (key: keyof typeof zh) => table()[key];

/** Electron's Settings › Performance › Resources (`PerformanceResources`): Reduce resource usage
 * with its hint, and Reduce rendering frame rate in background. */
export function ResourcesSection() {
  return (
    <Section title={text('resources')}>
      <Row label={text('reduceResourceUsage')}>
        <Toggle
          testID="setting-reduce-resource-usage"
          label={text('reduceResourceUsage')}
          checked={preferences().reduceResourceUsage}
          onChange={(checked) => setPreference('reduceResourceUsage', checked)}
        />
      </Row>
      <Muted>{text('reduceResourceUsageHint')}</Muted>
      <Row label={text('reduceBackgroundFrameRate')}>
        <Toggle
          testID="setting-reduce-background-frame-rate"
          label={text('reduceBackgroundFrameRate')}
          checked={preferences().reduceBackgroundFrameRate}
          onChange={(checked) => setPreference('reduceBackgroundFrameRate', checked)}
        />
      </Row>
    </Section>
  );
}
