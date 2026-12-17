import process from 'process';
import { mount, resource, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { FormulaRegionView } from '../src/aids/FormulaOcrLayer';
import { matchesWatermark } from '../src/aids/watermark';
import { stampedPdf } from './aids-pdf';

/** Watermark removal and formula OCR on a stamped page, read through `pdf-native`; the results
 * are shown as texts for `aids.test.tsx`. The formula region's button is pressed by the test;
 * without the local model it reports that OCR is not ready. */
const probe = resource(async () => {
  Pdf.configure(process.dataDir, process.cacheDir);
  const info = await Pdf.importBytes(`stamped-${Date.now()}.pdf`, stampedPdf());
  Pdf.setWatermarkRemoval(false);
  const before = await Pdf.pageText(info.id, 1);
  const plain = await Pdf.renderPage(info.id, 1, 612);
  Pdf.setWatermarkRemoval(true);
  const after = await Pdf.pageText(info.id, 1);
  const clean = await Pdf.renderPage(info.id, 1, 612);
  const runs = await Pdf.watermarkTexts(info.id, 1);
  const kept = ['CONFIDENTIAL', 'Synthetic control methods'].filter(
    (text) => !matchesWatermark(text, runs),
  );
  const png = await Pdf.renderRegionPng(info.id, 1, 250, 330, 80, 20);
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  Pdf.setWatermarkRemoval(false);
  const runsOff = await Pdf.watermarkTexts(info.id, 1);
  return {
    id: info.id,
    lines: [
      `stamp-before:${before.text.includes('CONFIDENTIAL')}`,
      `stamp-after:${after.text.includes('CONFIDENTIAL')}`,
      `body-after:${after.text.includes('Synthetic control')}`,
      `render-differs:${plain !== clean}`,
      `runs:${runs.join('|')}:${runsOff.length}`,
      `kept:${kept.join('|')}`,
      `png:${png[1] === 0x50 && png[2] === 0x4e}:${view.getUint32(16)}x${view.getUint32(20)}`,
    ],
  };
});

function Harness() {
  return (
    <If when={probe()} else={<Text>{String(probe.error() ?? 'Loading')}</Text>}>
      {(result) => (
        <View testID="tools-ready" style={{ flex: 1, padding: 20 }}>
          <Each of={result().lines}>{(line) => <Text>{line()}</Text>}</Each>
          <View style={{ width: 400, height: 200 }}>
            <FormulaRegionView
              region={() => ({
                id: 'f1',
                box: { x: 40, y: 40, width: 120, height: 30 },
                translated: false,
              })}
              scale={() => 1}
              source={() => ({ id: result().id, index: 0 })}
            />
          </View>
        </View>
      )}
    </If>
  );
}

mount(() => (
  <Window id="main" title="Document tools" defaultSize={{ width: 520, height: 420 }}>
    <Harness />
  </Window>
));
