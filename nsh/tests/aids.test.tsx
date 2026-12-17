import { describe, expect, open, test } from 'nsh/test';
import type { PageText } from 'pdf-native';
import { bionicFixationLength, bionicReadingRanges } from '../src/aids/bionic';
import { decorateReadingAids, styleRanges } from '../src/aids/decorators';
import { importantInformationRanges, mergeInformationRects } from '../src/aids/emphasis';
import { fontFamilyList, translationFontFamily } from '../src/aids/fonts';
import { formulaRegions, isFormulaBlock } from '../src/aids/formulaOcr';
import { DEFAULT_READING_AIDS, parseReadingAids } from '../src/aids/options';
import { outlineTopicSentences } from '../src/aids/outlineTopics';
import { pageTextItems } from '../src/aids/pageLines';
import { emphasisBoxes, pageEmphasis } from '../src/aids/pageEmphasis';
import { tfidfStrengths, tfidfTokens } from '../src/aids/tfidf';
import { graphemes, stemEnglish, wordSegments } from '../src/aids/text';
import { matchesWatermark } from '../src/aids/watermark';
import { buildLines, generateToc, numberingDepth, type TocItem } from '../src/aids/toc';
import { firstSentenceLength, topicSentenceLength } from '../src/aids/topic';
import { DEFAULT_PREFERENCES, preferences } from '../src/settings/preferences';

const LONG =
  'Synthetic control methods estimate the effect of an intervention on a single treated unit ' +
  'by comparing it with a weighted combination of untreated units, e.g. states or regions. ' +
  'The weights are chosen so that the synthetic unit matches the treated unit before the ' +
  'intervention on the outcome and its predictors, and inference relies on placebo tests ' +
  'because the number of units is small.';

const withAids = (aids: Partial<typeof DEFAULT_READING_AIDS>) =>
  preferences.set({
    ...DEFAULT_PREFERENCES,
    readingAids: { ...DEFAULT_READING_AIDS, ...aids },
  });

describe('words and stems', () => {
  test('segments words without Intl.Segmenter', () => {
    const words = wordSegments("Don't stop, 合成控制法 works.").filter((s) => s.isWordLike);
    expect(words.map((word) => word.segment)).toEqual([
      "Don't",
      'stop',
      '合成',
      '控制',
      '法',
      'works',
    ]);
    expect(graphemes('e\u0301a')).toEqual(['e\u0301', 'a']);
  });

  test('stems as Porter2', () => {
    expect(stemEnglish('reading')).toBe('read');
    expect(stemEnglish('generalization')).toBe('general');
    expect(stemEnglish('skies')).toBe('sky');
  });
});

describe('bionic reading', () => {
  test('fixed and root lengths, as Electron', () => {
    expect(bionicFixationLength('reading', { mode: 'fixed', fixedLength: 3 })).toBe(3);
    expect(bionicFixationLength('at', { mode: 'fixed', fixedLength: 3 })).toBe(1);
    expect(bionicFixationLength('reading', { mode: 'root', fixedLength: 3 })).toBe(4);
    expect(bionicFixationLength('控制', { mode: 'root', fixedLength: 3 })).toBe(1);
    expect(bionicFixationLength('42', { mode: 'fixed', fixedLength: 3 })).toBe(0);
    expect(bionicReadingRanges('read the paper', { mode: 'off', fixedLength: 3 })).toEqual([]);
    expect(bionicReadingRanges('read the paper', { mode: 'fixed', fixedLength: 2 })).toEqual([
      { start: 0, end: 2 },
      { start: 5, end: 7 },
      { start: 9, end: 11 },
    ]);
  });
});

describe('information emphasis', () => {
  test('longest phrase wins, whole English words only, groups switch off', () => {
    const text = 'However, the results were not statistically significant; first, findings.';
    const found = importantInformationRanges(text).map((r) => text.slice(r.start, r.end));
    expect(found).toEqual([
      'However',
      'results',
      'not statistically significant',
      'first',
      'findings',
    ]);
    const noLogic = importantInformationRanges(text, { logic: false });
    expect(noLogic.some((r) => r.category === 'logic')).toBe(false);
    expect(importantInformationRanges('resultsx unresults')).toEqual([]);
    expect(importantInformationRanges('因此结果显著').map((r) => r.category)).toEqual([
      'logic',
      'results',
      'results',
    ]);
  });

  test('merges touching boxes of one line', () => {
    const merged = mergeInformationRects([
      { x: 0, y: 0, width: 10, height: 10 },
      { x: 10.5, y: 0, width: 10, height: 10 },
      { x: 50, y: 0, width: 10, height: 10 },
    ]);
    expect(merged.map((box) => [box.x, box.width])).toEqual([
      [0, 20.5],
      [50, 10],
    ]);
  });
});

describe('topic sentences', () => {
  test('first sentence of long multi-sentence paragraphs only', () => {
    const end = topicSentenceLength(LONG);
    expect(LONG.slice(0, end).endsWith('e.g. states or regions.')).toBe(true);
    expect(topicSentenceLength('Short paragraph. Two sentences.')).toBe(0);
    expect(topicSentenceLength(LONG.replace(/\. /g, ', '))).toBe(0);
    expect(firstSentenceLength('Values of 3.5 rose. Then fell.')).toBe(19);
  });
});

describe('the translated-paragraph decorator', () => {
  test('keeps the text and styles topic, keywords and bionic starts', () => {
    withAids({
      emphasizeTopicSentences: true,
      emphasizeInformation: true,
      bionicReading: 'fixed',
      bionicFixedLength: 2,
      bionicOriginalOnly: false,
    });
    const runs = decorateReadingAids([{ text: LONG }], { original: LONG });
    expect(runs.map((run) => run.text).join('')).toBe(LONG);
    expect(runs[0].backgroundColor).toContain('rgba(0,122,255,0.1)');
    expect(runs[0].text).toBe('Sy');
    expect(runs[0].fontWeight).toBe(700);
    const underlined = runs.filter((run) => run.textDecorationLine === 'underline');
    expect(underlined.map((run) => run.text).join('|')).toBe('ou|tcome|be|cause');
    const washed = runs
      .filter((run) => run.backgroundColor)
      .map((run) => run.text)
      .join('');
    expect(washed).toBe(LONG.slice(0, topicSentenceLength(LONG)));
  });

  test('does nothing with every aid off, or bionic for original pages only', () => {
    withAids({ bionicReading: 'root' });
    expect(decorateReadingAids([{ text: LONG }], { original: LONG })).toEqual([{ text: LONG }]);
    withAids({ emphasizeTopicSentences: true });
    const lower = 'continues ' + LONG;
    expect(decorateReadingAids([{ text: lower }], { original: lower })).toEqual([{ text: lower }]);
  });

  test('skips small numbered notes, as Electron', () => {
    withAids({ emphasizeTopicSentences: true });
    const note = '12 ' + LONG;
    const small = decorateReadingAids([{ text: note }], {
      original: note,
      fontSizePt: 8,
      bodyFontSizePt: 10,
    });
    expect(small).toEqual([{ text: note }]);
    const body = decorateReadingAids([{ text: note }], {
      original: note,
      fontSizePt: 10,
      bodyFontSizePt: 10,
    });
    expect(body.length).toBe(2);
  });

  test('cuts existing runs without losing their style', () => {
    const runs = styleRanges(
      [{ text: 'abc', color: 'red' }, { text: 'def' }],
      [{ start: 2, end: 4 }],
      () => ({ fontWeight: 700 }),
    );
    expect(runs).toEqual([
      { text: 'ab', color: 'red' },
      { text: 'c', color: 'red', fontWeight: 700 },
      { text: 'd', fontWeight: 700 },
      { text: 'ef' },
    ]);
  });
});

describe('fonts and settings', () => {
  test('Ultra fast font families follow Electron', () => {
    expect(fontFamilyList({ serif: false, font: '', cjkFont: '', language: 'Japanese' })).toBe('');
    expect(
      fontFamilyList({ serif: true, font: 'Charter', cjkFont: '', language: 'Japanese' }),
    ).toBe(
      "'Charter', 'Iowan Old Style', 'Georgia', 'Times New Roman', 'Hiragino Mincho ProN', 'Yu Mincho', 'Noto Serif CJK JP', serif",
    );
    withAids({ ultraFastFont: 'Avenir"' });
    expect(translationFontFamily()).toBe("'Avenir', system-ui, 'PingFang SC', sans-serif");
    withAids({});
    expect(translationFontFamily()).toBe(undefined);
  });

  test('saved settings are checked', () => {
    const parsed = parseReadingAids({
      bionicReading: 'loud',
      bionicFixedLength: 9,
      emphasizeOrdinals: false,
      ultraFastFont: 'Song"ti',
    });
    expect(parsed.bionicReading).toBe('off');
    expect(parsed.bionicFixedLength).toBe(3);
    expect(parsed.emphasizeOrdinals).toBe(false);
    expect(parsed.emphasizeKeyVerbs).toBe(true);
    expect(parsed.ultraFastFont).toBe('Songti');
  });
});

/** A page whose lines are the given strings, 11 pt, 15 pt apart, each glyph 6 pt wide. */
function fakePage(lines: string[]): PageText {
  let text = '';
  const glyphs: number[] = [];
  const textLines: PageText['lines'] = [];
  lines.forEach((line, row) => {
    const start = text.length;
    for (let at = 0; at < line.length; at++) {
      text += line[at];
      if (line[at] === ' ') glyphs.push(0, 0, 0, 0);
      else glyphs.push(72 + at * 6, 72 + row * 15, 6, 11);
    }
    textLines.push({ start, end: text.length, x: 72, y: 72 + row * 15, w: line.length * 6, h: 11 });
    text += '\n';
    glyphs.push(0, 0, 0, 0);
  });
  return { text, glyphs, lines: textLines, turns: 0 };
}

describe('original pages', () => {
  const words = LONG.split(' ');
  const lines: string[] = [];
  for (let at = 0; at < words.length; at += 9) lines.push(words.slice(at, at + 9).join(' '));

  test('washes the topic sentence, underlines keywords and emboldens word starts', () => {
    const marks = pageEmphasis(fakePage(lines), {
      topicSentences: true,
      information: {},
      bionic: { mode: 'fixed', fixedLength: 1 },
      tfidf: null,
    });
    expect(marks.washes.length).toBe(4);
    expect(marks.washes[0]).toEqual({ x: 72, y: 72, width: lines[0].length * 6, height: 11 });
    expect(marks.washes[3]).toEqual({ x: 72, y: 117, width: 'regions.'.length * 6, height: 11 });
    expect(marks.underlines.length).toBe(2);
    expect(marks.bold.length).toBe(
      wordSegments(LONG).filter((word) => word.isWordLike && /^\p{L}/u.test(word.segment)).length,
    );
    const boxes = emphasisBoxes(marks.bold.slice(0, 1), 612, 792);
    expect(boxes.map((value) => Math.round(value * 1e5))).toEqual([11765, 9091, 980, 1389, 63]);
  });

  test('splits PDFKit lines into items at wide gaps', () => {
    const page = fakePage(['Introduction', '3']);
    page.lines = [{ start: 0, end: 14, x: 72, y: 72, w: 400, h: 11 }];
    page.glyphs.splice(13 * 4, 4, 400, 72, 6, 11);
    const items = pageTextItems(page);
    expect(items.map((item) => item.text)).toEqual(['Introduction', '3']);
  });
});

describe('contents generation', () => {
  const item = (text: string, y: number, size = 11, x = 72): TocItem => ({
    text,
    x,
    y,
    size,
    width: text.length * size * 0.5,
  });

  test('numbering depths and right-aligned page numbers', () => {
    expect(numberingDepth('2.1 Weights')).toBe(1);
    expect(numberingDepth('第三章 方法')).toBe(0);
    const [line] = buildLines([item('Results', 100), item('12', 100, 11, 500)]);
    expect([line.body, line.printed]).toEqual(['Results', '12']);
  });

  test('headings from fonts, and a printed contents page mapped to physical pages', async () => {
    const body = (y: number) =>
      Array.from({ length: 8 }, (_, row) => item('Body text of the paper goes here', y + row * 15));
    const pages = [
      [item('A Paper', 80, 24), item('1 Introduction', 140, 16), ...body(170)],
      [item('2 Method', 100, 16), ...body(130), item('2.1 Weights', 300, 16), ...body(330)],
      [item('3 Results', 100, 16), ...body(130)],
    ].map((items, index) => buildLines(items, { number: index + 1, width: 612, height: 792 }));
    const headings = await generateToc({
      numPages: 3,
      getPageLines: async (number) => pages[number - 1],
    });
    expect(headings.source).toBe('heuristic');
    expect(headings.items.map((entry) => [entry.id, entry.title, entry.page])).toEqual([
      ['0', '1 Introduction', 1],
      ['1', '2 Method', 2],
      ['1.0', '2.1 Weights', 2],
      ['2', '3 Results', 3],
    ]);

    const contents = buildLines(
      [
        item('Contents', 80, 16),
        item('Introduction .......... 1', 120),
        item('Method .......... 2', 140),
        item('Results .......... 3', 160),
      ],
      { number: 1, width: 612, height: 792 },
    );
    const chapter = (title: string, number: number) =>
      buildLines([item(title, 100, 16), ...body(130)], { number, width: 612, height: 792 });
    const book = [
      contents,
      chapter('Introduction', 2),
      chapter('Method', 3),
      chapter('Results', 4),
    ];
    const printed = await generateToc({
      numPages: 4,
      getPageLines: async (number) => book[number - 1],
    });
    expect(printed.source).toBe('toc-page');
    expect(printed.items.map((entry) => [entry.title, entry.page])).toEqual([
      ['Introduction', 2],
      ['Method', 3],
      ['Results', 4],
    ]);
  });

  test('topic sentences under the sections that hold them', () => {
    const text = LONG.split(' ');
    const lines = [];
    for (let at = 0, row = 0; at < text.length; at += 9, row++)
      lines.push(item(text.slice(at, at + 9).join(' '), 130 + row * 15));
    const page = buildLines([item('1 Introduction', 100, 16), ...lines], {
      number: 1,
      width: 612,
      height: 792,
    });
    const found = outlineTopicSentences(
      [{ id: '0', title: '1 Introduction', page: 1 }],
      new Map([[1, page]]),
    );
    expect(found.get('0')?.map((topic) => topic.sentence)).toEqual([
      LONG.slice(0, topicSentenceLength(LONG)),
    ]);
  });
});

describe('TF-IDF', () => {
  test('ranks rare frequent terms in three bands once the corpus is large enough', () => {
    expect(tfidfTokens('A synthetic-control, x2').map((token) => token.term)).toEqual([
      'synthetic',
      'control',
      'x2',
    ]);
    const counts = new Map([
      ['synthetic', 9],
      ['control', 6],
      ['the', 20],
      ['placebo', 3],
    ]);
    const frequency = (term: string) => ({ the: 9, synthetic: 0, control: 1, placebo: 0 })[term];
    expect(tfidfStrengths(counts, { documents: 2, frequency }).size).toBe(0);
    const strengths = tfidfStrengths(counts, { documents: 9, frequency });
    expect([...strengths]).toEqual([
      ['synthetic', 1],
      ['control', 0.7],
    ]);
  });
});

describe('the original-page layer and generated contents', () => {
  test('draws washes, underlines and a bold overlay; lists generated headings', async () => {
    const app = await open('./aids-harness.tsx', { width: 540, height: 760, platform: 'macos' });
    await app.waitFor('id:aids-ready', { timeout: 30000 });
    await app.waitUntil(() => app.count('id:aids-bold-2') === 1, { timeout: 30000 });
    expect(app.count('id:aids-topic-wash') >= 2).toBe(true);
    expect(app.count('id:aids-keyword-line') >= 4).toBe(true);
    const entries = app.texts().filter((text) => /^\d\|\d\|/.test(text));
    expect(entries).toEqual([
      '0|0|1 Introduction',
      '0|1|2 Method',
      '1|1|2.1 Weights',
      '0|2|3 Results',
      '0|2|4 Conclusion',
    ]);
  });
});

describe('formula OCR regions', () => {
  test('only formula paragraphs, on the page shown', () => {
    const box = { x: 10, y: 20, width: 100, height: 20 };
    const moved = { x: 12, y: 30, width: 100, height: 20 };
    const blocks = [
      { id: 'a', sourceBox: box, translatedBox: moved, layoutLabel: 'isolate_formula' },
      { id: 'b', sourceBox: box, isFormula: true },
      { id: 'c', sourceBox: box, layoutLabel: 'text' },
      { id: 'd', sourceBox: { ...box, width: 0 }, isFormula: true },
    ];
    expect(isFormulaBlock(blocks[0])).toBe(true);
    expect(formulaRegions(blocks, false).map((r) => [r.id, r.box.y, r.translated])).toEqual([
      ['a', 20, false],
      ['b', 20, false],
    ]);
    expect(formulaRegions(blocks, true).map((r) => [r.id, r.box.y, r.translated])).toEqual([
      ['a', 30, true],
      ['b', 20, false],
    ]);
  });
});

describe('watermark paragraphs', () => {
  test('drops paragraphs that only hold watermark runs, as Electron', () => {
    const runs = ['CONFIDENTIAL', 'Draft  Copy'];
    expect(matchesWatermark('confidential', runs)).toBe(true);
    expect(matchesWatermark('Draft Copy', runs)).toBe(true);
    expect(matchesWatermark('DENTIAL Dra', runs)).toBe(true);
    expect(matchesWatermark('Co', runs)).toBe(false);
    expect(matchesWatermark('A confidential memo was leaked', runs)).toBe(false);
    expect(matchesWatermark('CONFIDENTIAL', [])).toBe(false);
  });
});

describe('watermark removal and formula crops', () => {
  test('serves pages without the stamp and crops regions to PNG', async () => {
    const app = await open('./aids-tools-harness.tsx', {
      width: 520,
      height: 420,
      platform: 'macos',
    });
    await app.waitFor('id:tools-ready', { timeout: 60000 });
    const texts = app.texts();
    expect(texts.includes('stamp-before:true')).toBe(true);
    expect(texts.includes('stamp-after:false')).toBe(true);
    expect(texts.includes('body-after:true')).toBe(true);
    expect(texts.includes('render-differs:true')).toBe(true);
    expect(texts.includes('runs:CONFIDENTIAL:0')).toBe(true);
    expect(texts.includes('kept:Synthetic control methods')).toBe(true);
    expect(texts.filter((text) => text.startsWith('png:'))).toEqual(['png:true:256x76']);
    await app.press('id:formula-ocr-f1');
    await app.waitFor('id:formula-result-f1', { timeout: 20000 });
    expect(app.texts().some((text) => text.includes('Formula OCR is not ready'))).toBe(true);
  });
});
