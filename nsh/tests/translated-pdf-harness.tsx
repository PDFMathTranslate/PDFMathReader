import process from 'process';
import { Image, mount, resource, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { samplePdf } from './sample-pdf';

/** A generated paper and the translated PDF `Pdf.writeTranslatedPdf` makes of it with stub
 * Ultra-fast paragraph translations, both drawn at 0.6 scale side by side. Entry of
 * `translated-pdf.test.tsx`. */
const LINES = [
  'Synthetic control methods for comparative case studies',
  '',
  ...Array.from(
    { length: 30 },
    (_, index) => `Line ${index + 1} of the body text describes the data and the estimation.`,
  ),
];

/** The top of line `index` (from 0) in points from the page's top: 12 pt text on 16 pt lines,
 * the first baseline at 724 (`samplePdf` moves down a line before each). */
const lineTop = (index: number) => 792 - 724 + index * 16 - 11;

const STUB = [
  {
    x: 72,
    y: lineTop(0),
    width: 380,
    height: 14,
    size: 12,
    bold: true,
    align: 'left',
    text: '比较案例研究的合成控制方法',
  },
  {
    x: 72,
    y: lineTop(2),
    width: 400,
    height: 16 * 6 - 2,
    size: 12,
    bold: false,
    align: 'left',
    text: '正文第一段：本节描述数据与估计方法。合成控制法以对照单位的加权组合来匹配处理单位，权重由处理前的特征决定。Translated paragraphs keep their box; a long one shrinks until it fits.',
  },
  {
    x: 72,
    y: lineTop(9),
    width: 400,
    height: 16 * 3 - 2,
    size: 12,
    bold: false,
    align: 'center',
    text: '居中的段落翻译。Centered paragraph translation.',
  },
];

const made = resource(async () => {
  Pdf.configure(process.dataDir, process.cacheDir);
  const original = await Pdf.importBytes('paper.pdf', samplePdf([LINES, ['Page two']]));
  const path = await Pdf.writeTranslatedPdf(original.id, 'paper.pdf', [
    { paragraphs: STUB },
    { paragraphs: [] },
  ]);
  const translated = await Pdf.importOpenedPath(path);
  const [before, after] = await Promise.all([
    Pdf.renderPage(original.id, 0, 612 * 2),
    Pdf.renderPage(translated.id, 0, 612 * 2),
  ]);
  return { path, pages: translated.pages.length, before, after };
});

const SCALE = 0.6;

function Harness() {
  return (
    <View class="flex-1 bg-neutral-200 p-4 gap-2">
      <If when={made()} else={<Text testID="status">{String(made.error() ?? 'Loading')}</Text>}>
        {(result) => (
          <View class="gap-2">
            <Text testID="status">{`${result().pages} pages: ${result().path.split('/').pop()}`}</Text>
            <View class="flex-row gap-4">
              {[result().before, result().after].map((src, index) => (
                <Image
                  testID={index ? 'translated-page' : 'original-page'}
                  src={src}
                  style={{ width: 612 * SCALE, height: 792 * SCALE, backgroundColor: '#ffffff' }}
                />
              ))}
            </View>
          </View>
        )}
      </If>
    </View>
  );
}

mount(() => (
  <Window id="main" title="Translated PDF" defaultSize={{ width: 820, height: 560 }}>
    {Harness}
  </Window>
));
