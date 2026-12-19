import assert from 'node:assert/strict';
import { app } from 'electron';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startReaderTaskBridge } from './reader-task-bridge.mjs';
export async function verifyTranslationPrefetch(window, recents) {
  const events = [];
  const bridge = await startReaderTaskBridge(window, async (path, body, signal) => {
    if (path === '/api/layout')
      return {
        paragraphs: [
          {
            id: 'p' + body.page,
            text: 'Page ' + body.page,
            x: 50,
            y: 80,
            width: 400,
            height: 50,
            fontSize: 16,
          },
        ],
      };
    if (path === '/api/paragraph-continuation') return { combine: false, status: 'fallback' };
    if (path !== '/api/translate-batch') throw Error('Unexpected backend request: ' + path);
    const page = Number(body.items[0].text.split(' ')[1]);
    events.push({ kind: 'start', page });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 900);
      signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          events.push({ kind: 'abort', page });
          reject(new DOMException('Aborted', 'AbortError'));
        },
        { once: true },
      );
    });
    events.push({ kind: 'finish', page });
    return { results: [{ translation: 'Translated ' + page, cached: false }] };
  });
  window.show();
  window.focus();
  const run = (code) => window.webContents.executeJavaScript(code),
    pause = (ms) => new Promise((r) => setTimeout(r, ms));
  async function wait(code) {
    for (let i = 0; i < 180; i++) {
      if (await run(code)) return;
      await pause(50);
    }
    throw Error(
      'Prefetch timeout: ' +
        code +
        ' ' +
        JSON.stringify(await run('window.previewRenderDiagnostics?.()')),
    );
  }
  async function started(accept) {
    for (let i = 0; i < 180; i++) {
      if (events.some((e) => e.kind === 'start' && accept(e.page))) return;
      await pause(50);
    }
    throw Error('Prefetch timeout: ' + JSON.stringify(events));
  }
  async function reload() {
    const loaded = new Promise((resolve) => window.webContents.once('did-finish-load', resolve));
    window.webContents.reload();
    await loaded;
    await wait('window.previewReady');
  }
  const folder = await mkdtemp(join(tmpdir(), 'translation-prefetch-'));
  try {
    const pdf = await PDFDocument.create(),
      font = await pdf.embedFont(StandardFonts.Helvetica);
    for (let n = 1; n <= 24; n++)
      pdf
        .addPage([612, 792])
        .drawText('Page ' + n + ' reading paragraph', { x: 50, y: 700, font, size: 16 });
    const path = join(folder, 'Portrait and landscape.pdf');
    await writeFile(path, await pdf.save());
    await recents.remember(path);
    const id = recents.list()[0].id;
    await wait('window.previewReady');
    const preferences = {
      engine: 'pdf_inspector',
      reduceMotion: true,
      translationMode: 'full',
      automatic: false,
      documentOpenMode: 'manual',
      fit: 'width',
      columns: 1,
      direction: 'vertical',
    };
    window.webContents.send('preferences:changed', preferences);
    await run(`window.previewPreferences.save(${JSON.stringify(preferences)})`);
    assert.equal(
      await run('(async()=> (await window.previewPreferences.load()).documentOpenMode)()'),
      'manual',
    );
    await reload();
    assert.equal(
      await run('(async()=> (await window.previewPreferences.load()).documentOpenMode)()'),
      'manual',
    );
    assert.equal(await run('localStorage.getItem("documentOpenMode")'), 'manual');
    const installMock = () => {
      events.length = 0;
      return bridge.install();
    };
    await installMock();
    // A saved translated view must not override manual opening, even in full-document mode.
    const savedView = {
      page: 5,
      offsetX: 0,
      offsetY: 0.2,
      zoom: 1,
      fit: 'width',
      columns: 1,
      direction: 'vertical',
      sidebar: true,
      showTranslations: true,
    };
    await recents.setView(id, savedView);
    await run(`document.querySelector('[data-recent-id="${id}"]').click();true`);
    await wait(
      'window.previewRenderDiagnostics().totalPages===24&&!window.previewRenderDiagnostics().opening',
    );
    await pause(1200);
    const manual = await run('window.previewRenderDiagnostics()');
    assert.equal(
      manual.readingView.showTranslations,
      false,
      'manual opening overrides saved translated view',
    );
    assert.equal(manual.active, 5, 'manual opening preserves reading position');
    assert.deepEqual(events, [], 'manual opening sends no translation requests');
    await run(
      `(()=>{const r=document.querySelector('.reader');r.scrollTop=r.scrollHeight*.65;r.dispatchEvent(new Event('scroll'));return true;})()`,
    );
    await pause(400);
    assert.deepEqual(events, [], 'scrolling cannot unlock manual opening');
    window.webContents.send('reader:action', 'translation');
    await started(() => true);
    assert.equal(
      await run('window.previewRenderDiagnostics().readingView.showTranslations'),
      true,
      'explicit toggle enables translation',
    );
    window.webContents.send('reader:action', 'close-document');
    await wait('!!document.querySelector(".empty")');
    await run(
      `window.previewPreferences.save({documentOpenMode:'translation',translationMode:'reading'})`,
    );
    await recents.setView(id, { ...savedView, page: 1, offsetY: 0 });
    await reload();
    await installMock();
    await run(`document.querySelector('[data-recent-id="${id}"]').click();true`);
    await started((page) => page === 1);
    await started((page) => page === 2);
    // Scrolling is ignored until the opened page has found its size.
    await wait(
      '(d=>!d.opening&&!d.resizeActive&&!d.fitAdjusting)(window.previewRenderDiagnostics())',
    );
    // Jump while requests are in flight. The task lets them finish, and takes the destination next.
    const beforeJump = events.length;
    await run(
      `(()=>{const r=document.querySelector('.reader');r.scrollTop=r.scrollHeight*.65;r.dispatchEvent(new Event('scroll'));return true;})()`,
    );
    await started((page) => page >= 15);
    const next = events.slice(beforeJump).find((e) => e.kind === 'start');
    assert.ok(next.page >= 15, 'the destination is translated before the pages left behind');
    assert.equal(
      events.some((e) => e.kind === 'abort'),
      false,
      'work already paid for is kept',
    );
    const landed = await run('window.previewRenderDiagnostics()');
    assert.ok(landed.active >= 15);
    assert.equal(landed.translationOrder[0], landed.active);
    await pause(250);
    const settled = await run('window.previewRenderDiagnostics()');
    assert.equal(settled.translationMoving, false);
    assert.ok(settled.translationOrder.includes(settled.active + 1));
    await run(
      `(()=>{const r=document.querySelector('.reader');r.scrollTop=r.scrollHeight*.3;r.dispatchEvent(new Event('scroll'));return true;})()`,
    );
    await pause(300);
    const back = await run('window.previewRenderDiagnostics()');
    assert.equal(back.readingDirection, -1);
    assert.ok(
      back.translationOrder.indexOf(back.active - 1) <
        back.translationOrder.indexOf(back.active + 1),
    );
    await run(`document.querySelector('[aria-label="Translation settings"]').click();true`);
    await wait(`!!document.querySelector('[data-settings-category="translation"]')`);
    assert.equal(
      await run(`document.querySelector('.parallel-settings').getBoundingClientRect().height`),
      0,
      'parallel requests stay out of the first settings page',
    );
    await run(`document.querySelector('[data-settings-category="translation"]').click();true`);
    await wait(`document.querySelector('.parallel-settings').getBoundingClientRect().height>0`);
    await run(`document.querySelector('[aria-label="Close settings"]').click();true`);
    window.webContents.send('reader:action', 'close-document');
    await wait('!!document.querySelector(".empty")');
    await run(`window.previewPreferences.save({translationMode:'reading-ahead'})`);
    await recents.setView(id, { ...savedView, page: 1, offsetY: 0 });
    await reload();
    await installMock();
    await run(`document.querySelector('[data-recent-id="${id}"]').click();true`);
    await wait('window.previewRenderDiagnostics().translationOrder.includes(7)');
    const ahead = await run('window.previewRenderDiagnostics()');
    assert.equal(ahead.translationOrder[0], ahead.active);
    assert.ok(ahead.translationOrder.length < 24, 'lookahead stays bounded');
    await started((page) => page === 7);
    console.log('READING_AHEAD_SIX_PAGES_PASS');
    console.log(
      JSON.stringify({
        manualOpeningOverridesSavedView: true,
        manualOpeningPreservesPosition: true,
        noTranslationBeforeExplicitToggle: true,
        concurrencyOnTranslationPage: true,
        automaticDespiteLegacyDisabledPreference: true,
        nextPagePrepared: true,
        jumpKeepsRunningRequests: true,
        destinationPrioritized: true,
        backwardPrefetch: true,
        events,
      }),
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
    await bridge.close();
    app.quit();
  }
}
