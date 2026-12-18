import process from 'process';
import { mount, signal, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { errorMessage } from '../src/backend';
import { display, pageFrame, pageGutter, setDisplay, startDisplay } from '../src/aids/display';
import { ParagraphBoundariesLayer } from '../src/aids/ParagraphBoundariesLayer';
import { targetLanguage } from '../src/languages';
import { colors } from '../src/shell/theme';
import { pageJob } from '../src/translation/scheduler';

/** A one-page PDF of `text` in Times-Roman with its widths, as `fonts.rs`'s tests make. */
function timesPdf(text: string): Uint8Array {
  const widths =
    '250 333 408 500 500 833 778 180 333 333 500 564 250 333 250 278 500 500 500 500 500 500 500 500 500 500 278 278 564 564 564 444 921 722 667 667 722 611 556 722 722 333 389 722 611 889 722 722 556 722 667 556 611 722 722 944 722 722 611 333 278 333 469 500 333 444 500 444 500 444 333 500 500 278 278 500 278 778 500 500 500 500 333 389 278 500 444 722 500 500 444 480 200 480 541';
  const content = `BT /F1 18 Tf 72 700 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    `<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 126 /Widths [${widths}] >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(out.length);
    out += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${String(offset).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

const folder = (path: string) => path.split('/').slice(-2, -1)[0];

const shown = signal<string[]>([]);
const done = signal(false);
const boundaries = signal(false);
const push = (...entries: string[]) => shown.update((list) => [...list, ...entries]);

async function probe(): Promise<void> {
  Pdf.configure(process.dataDir, process.cacheDir);
  startDisplay();
  try {
    const original = await Pdf.importBytes('Fonts', timesPdf('Synthetic control methods'));
    const kernel = await Pdf.importTranslatedPage(timesPdf('Translated page text'));
    Pdf.setDocumentFonts([], []);
    const plain = folder(await Pdf.renderPage(original.id, 0, 400));
    const plainKernel = folder(await Pdf.renderPage(kernel.id, 0, 400));
    Pdf.setDocumentFonts(['Georgia', '', '', '', '', ''], []);
    const fonted = folder(await Pdf.renderPage(original.id, 0, 400));
    const thumbnail = folder(await Pdf.renderThumbnail(original.id, 0, 128));
    const kernelSame = folder(await Pdf.renderPage(kernel.id, 0, 400));
    Pdf.setDocumentFonts([`No Such Font ${Date.now()}`, '', '', '', '', ''], ['Georgia']);
    const missing = folder(await Pdf.renderPage(original.id, 0, 400));
    const kernelFonted = folder(await Pdf.renderPage(kernel.id, 0, 400));
    Pdf.setDocumentFonts([], []);
    push(
      `fonts-original:${plain === original.id}:${fonted !== original.id}`,
      `fonts-missing:${missing === original.id}`,
      `fonts-thumbnail:${thumbnail === original.id}`,
      `fonts-kernel:${plainKernel === kernel.id}:${kernelSame === kernel.id}:${kernelFonted !== kernel.id}`,
    );
  } catch (error) {
    push(`fonts-error:${errorMessage(error)}`);
  }
  const gutters = [`${pageGutter()}/${pageFrame()}`];
  setDisplay('reducePadding', true);
  gutters.push(`${pageGutter()}/${pageFrame()}`);
  setDisplay('reducePadding', false);
  push(`padding:${gutters.join(',')}`);
  const accents = [colors.accent];
  setDisplay('accentColor', '#ff2d55');
  accents.push(colors.accent);
  setDisplay('accentColor', 'system');
  push(`accent:${accents.join(',')}:${display().appIcon}`);
  pageJob('aaaaaaaaaaaaaaaa', 0, 792, targetLanguage()).state.set({
    paragraphs: [
      { id: 1, text: 'One', x: 72, y: 100, width: 200, height: 40, fontSize: 10, bold: false },
      { id: 2, text: 'Two', x: 72, y: 160, width: 200, height: 40, fontSize: 10, bold: false },
    ],
    translations: { 1: '一' },
  });
  setDisplay('layoutVisible', true);
  boundaries.set(true);
  done.set(true);
}

void probe();

mount(() => (
  <Window id="main" title="Display" defaultSize={{ width: 640, height: 820 }}>
    <View testID={done() ? 'display-ready' : 'display-running'} style={{ flex: 1, gap: 4 }}>
      <Each of={shown()}>{(line) => <Text>{line()}</Text>}</Each>
      <If when={boundaries()}>
        <View style={{ width: 306, height: 396 }}>
          <ParagraphBoundariesLayer
            page={() => ({
              docId: 'aaaaaaaaaaaaaaaa',
              index: 0,
              widthPt: 612,
              heightPt: 792,
              scale: 0.5,
            })}
          />
        </View>
      </If>
    </View>
  </Window>
));
