import { expect, open, test } from 'nsh/test';
import { samplePdf } from './sample-pdf';

const ORIGIN = 'http://127.0.0.1:5199';
const BACKEND = JSON.stringify({ origin: ORIGIN, token: 't'.repeat(48) });
const PARAGRAPH = { text: 'Body', width: 300, height: 40, fontSize: 12, bold: false };

test('paragraph boundaries outline a page that nothing translates', async () => {
  let translations = 0;
  const app = await open('../App.tsx', {
    storage: {
      backend: BACKEND,
      preferences: JSON.stringify({
        documentOpenMode: 'manual',
        display: { layoutVisible: true },
      }),
    },
    network: {
      [`POST ${ORIGIN}/api/documents`]: () => ({ status: 201, body: { id: 'doc0123456789abc' } }),
      [`POST ${ORIGIN}/api/layout`]: {
        body: {
          paragraphs: [
            { id: 1, x: 72, y: 80, ...PARAGRAPH },
            { id: 2, x: 72, y: 140, ...PARAGRAPH },
          ],
        },
      },
      [`POST ${ORIGIN}/api/translate`]: () => {
        translations++;
        return { body: { translation: 'x' } };
      },
      [`POST ${ORIGIN}/*`]: { body: {} },
      [`GET ${ORIGIN}/*`]: { body: {} },
    } as never,
    width: 1280,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
  });
  app.onPick(() => [
    { name: 'paper.pdf', type: 'application/pdf', data: samplePdf([['Body text.']]) },
  ]);
  await app.waitFor('id:library');
  await app.keyboard.press('mod+o');
  await app.waitFor('id:page-1');
  await app.waitFor('id:paragraph-boundary-1-p2', { timeout: 5000 });
  expect(app.count('id:paragraph-boundary-1-p1')).toBe(1);
  expect(app.accessibility('id:translation-toggle')!.pressed).toBe('false');
  expect(translations).toBe(0);
});
