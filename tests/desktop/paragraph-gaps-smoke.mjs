import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app } from 'electron';
import { PDFDocument, PDFName, rgb } from 'pdf-lib';

export async function verifyParagraphGaps(window, recents) {
  const run = (code) => window.webContents.executeJavaScript(code);
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function wait(code) {
    for (let n = 0; n < 300; n++) {
      if (await run(`Boolean(${code})`)) return;
      await pause(65);
    }
    const geometry = await run(`[...document.querySelectorAll('.page')].map(p => ({
      page: p.dataset.page, height: p.clientHeight,
      blocks: [...p.querySelectorAll('.reading-paragraph')].map(el => [el.dataset.blockId, el.innerText])
    }))`);
    throw Error('Timed out waiting for ' + code + ' ' + JSON.stringify(geometry));
  }

  const folder = await mkdtemp(join(tmpdir(), 'paragraph-gaps-'));
  try {
    const file = join(folder, 'Portrait and landscape.pdf');
    const pdf = await PDFDocument.create();
    for (let n = 1; n <= 4; n++) {
      const page = pdf.addPage([612, 792]);
      const lines = Array.from({ length: 8 }, (_, i) => 'Section ' + n + ', line ' + (i + 1));
      const label = 'Anchor paragraph on page ' + n;
      lines.forEach((line, i) => page.drawText(line, { x: 50, y: 690 - 16 * i, size: 12 }));
      page.drawText(label, { x: 50, y: 505, size: 12 });
      if (n === 3)
        page.drawRectangle({ x: 50, y: 75, width: 280, height: 400, color: rgb(0, 0, 0) });
    }
    const link = pdf.context.register(
      pdf.context.obj({
        Type: 'Annot',
        Subtype: 'Link',
        Rect: [50, 503, 190, 516],
        Dest: [pdf.getPage(0).ref, 'Fit'],
      }),
    );
    pdf.getPage(2).node.set(PDFName.of('Annots'), pdf.context.obj([link]));
    await writeFile(file, await pdf.save());
    await wait('window.previewReady===true');
    await run('window.previewCredentials.save("local-smoke-placeholder")');
    await recents.remember(file);
    const id = recents.list().find((r) => recents.path(r.id) === file).id;
    await recents.setView(id, {
      page: 1,
      offsetX: 0,
      offsetY: 0,
      zoom: 1,
      fit: 'manual',
      direction: 'vertical',
      columns: 1,
      sidebar: false,
      showTranslations: true,
    });
    window.setContentSize(820, 480);
    const preferences = {
      automatic: true,
      translationMode: 'full',
      engine: 'pdf_inspector',
      interactionMode: 'reading',
      optimizeParagraphGaps: true,
      reduceMotion: true,
      restoreDocuments: false,
      reuseTranslations: false,
      translationServices: { pdf_inspector: { id: 'openai', values: {} } },
    };
    window.webContents.send('preferences:changed', preferences);
    await run(`window.previewPreferences.save(${JSON.stringify(preferences)})`);
    await new Promise((resolve) => {
      window.webContents.once('did-finish-load', resolve);
      window.webContents.reload();
    });
    await wait('window.previewReady===true');
    await wait(`!!document.querySelector('[data-recent-id="${id}"]')`);
    await run(`document.querySelector('[data-recent-id="${id}"]').click()`);
    const page = (n) => `document.querySelector('.page[data-page="${n}"]')`;
    const block = (n, index) => `${page(n)}?.querySelectorAll('.reading-paragraph')[${index}]`;
    const top = (element) =>
      `${element}.getBoundingClientRect().top - document.querySelector('.reader').getBoundingClientRect().top`;
    await wait(
      `${block(1, 1)} && ${block(2, 0)} && ${page(1)}.clientHeight < 240 && ${page(2)}.clientHeight < 240`,
    );
    const seam = await run(
      `${top(block(2, 0))} - (${top(block(1, 1))} + ${block(1, 1)}.clientHeight)`,
    );
    assert.ok(seam >= 0 && seam < 34, 'adjacent page paragraphs are ' + seam + ' pixels apart');

    await wait(`${block(3, 1)} && ${page(3)}.clientHeight < 600`);
    await run(`document.querySelector('.reader').scrollTop += ${top(block(3, 1))} - 3`);
    await pause(300);
    const before = await run(top(block(3, 1)));
    assert.ok(Math.abs(before - 3) <= 2, 'anchor is at top of viewport');
    const source = `[...(${page(3)}?.querySelectorAll('.textLayer span') || [])].find(el => el.textContent === 'Anchor paragraph on page 3')`;
    await run("document.querySelector('.translation-toggle').click()");
    await wait(
      `!window.previewRenderDiagnostics().readingView.showTranslations && ${source} && ${page(3)}.clientHeight < 680`,
    );
    await pause(400);
    const original = await run(top(source));
    const linkElement = `${page(3)}?.querySelector('.reading-links a')`;
    await wait(linkElement);
    assert.ok(Math.abs((await run(top(linkElement))) - original) < 5, 'link stays over its text');
    assert.ok(
      Math.abs(original - before) < 6,
      'source anchor moved by ' + (original - before) + ' px',
    );
    assert.ok(await run(`${page(3)}.clientHeight > 400`), 'the figure retains its full height');
    await wait(`(() => {
      const canvas = ${page(3)}.querySelector('canvas'), rect = canvas.getBoundingClientRect();
      if (!canvas.height || !rect.height) return false;
      const text = ${source}.getBoundingClientRect();
      const x = (text.left + 50 - rect.left) * canvas.width / rect.width;
      const y = (text.top + 70 - rect.top) * canvas.height / rect.height;
      const [red, , , alpha] = canvas.getContext('2d').getImageData(x, y, 1, 1).data;
      return alpha === 255 && red < 32;
    })()`);
    window.webContents.send('reader:action', 'translation');
    await wait(`${block(3, 1)} && ${page(3)}.clientHeight < 600`);
    await pause(400);
    const after = await run(top(block(3, 1)));
    assert.ok(
      Math.abs(after - before) <= 2,
      'round trip moved paragraph by ' + (after - before) + ' px',
    );
    window.webContents.send('preferences:changed', { optimizeParagraphGaps: false });
    await wait(`${page(3)}?.clientHeight === 792`);
    console.log(JSON.stringify({ seam, before, original, after }));
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
  app.exit(0);
}
