import { expect, open, test } from 'nsh/test';
import { storedZip } from './aids-epub';

/** A two-chapter book with a style sheet, a table and links: one to a heading of chapter two,
 * one to the web. */
function styledEpub(): Uint8Array {
  return storedZip([
    ['mimetype', 'application/epub+zip'],
    [
      'META-INF/container.xml',
      '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>',
    ],
    [
      'OEBPS/content.opf',
      `<package><metadata><dc:title>Styled</dc:title></metadata><manifest>
<item id="c1" href="one.xhtml" media-type="application/xhtml+xml"/>
<item id="c2" href="two.xhtml" media-type="application/xhtml+xml"/>
<item id="css" href="style.css" media-type="text/css"/></manifest>
<spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
    ],
    ['OEBPS/style.css', 'p { text-indent: 1.5em } .gone { display: none }'],
    [
      'OEBPS/one.xhtml',
      `<html><head><link rel="stylesheet" href="style.css"/></head><body><h1>Chapter One</h1>
<p>See <a href="two.xhtml#results">the results</a> or <a href="https://example.com/">the web</a>.</p>
<p class="gone">Hidden words</p>
<table border="1"><tr><th>State</th><th>Weight</th></tr><tr><td>Colorado</td><td>0.164</td></tr></table>
</body></html>`,
    ],
    [
      'OEBPS/two.xhtml',
      `<html><body><h1>Chapter Two</h1>${'<p>Filler text for the second chapter.</p>'.repeat(30)}
<h2 id="results">Results</h2><p>The synthetic unit follows the treated one.</p></body></html>`,
    ],
  ]);
}

test("an EPUB's style sheet, table and links come through: the in-book link goes to its heading", async () => {
  const app = await open('../App.tsx', {
    storage: { preferences: JSON.stringify({ documentOpenMode: 'original' }) },
    width: 1280,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
  });
  app.onPick(() => [{ name: 'Styled.epub', type: 'application/epub+zip', data: styledEpub() }]);
  await app.keyboard.press('mod+o');
  await app.waitFor('id:page-1', { timeout: 30000 });
  await app.waitFor('text:Page 1 of 3', { timeout: 10000 });
  await app.waitFor('label:https://example.com/', { timeout: 10000 });
  await app.press('label:Follow PDF reference');
  await app.waitFor('text:Page 3 of 3', { timeout: 5000 });
  await app.waitFor('text:Styled.epub');
  expect(app.texts().some((text) => /Styled\.pdf|Styled\.epub\.pdf/.test(text))).toBe(false);
  await app.keyboard.press('mod+w');
  await app.waitFor('id:recent', { timeout: 5000 });
  await app.waitFor('label:Open Styled.epub');
  await app.press('id:recent-view-list');
  await app.waitFor('text:Styled.epub');
});
