import assert from 'node:assert/strict';
import { startMockTranslation } from './mock-translation.mjs';
export async function verifyCacheProgress(window) {
  const run = (code) => window.webContents.executeJavaScript(code),
    pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const mock = await startMockTranslation(async () => {
    await pause(1200);
    return 'Mock translated paragraph';
  });
  async function wait(code) {
    for (let i = 0; i < 400; i++) {
      if (await run(code)) return;
      await pause(50);
    }
    throw Error('Cache progress timeout: ' + code);
  }
  async function openSample() {
    await wait(
      `!![...document.querySelectorAll('button')].find(b=>b.textContent==='Try a sample document')`,
    );
    await run(
      `(()=>{window.progressObservations=[];window.progressTimer=setInterval(()=>{const page=document.querySelector('.page-translation-progress'),ring=document.querySelector('.translation-progress');if(page&&ring)window.progressObservations.push({pageNeutral:page.classList.contains('cache-reading'),ringNeutral:ring.classList.contains('cache-reading')});},20);[...document.querySelectorAll('button')].find(b=>b.textContent==='Try a sample document').click();})()`,
    );
    await wait(
      `!!document.querySelector('.paragraph[aria-label*="Mock translated"]')&&!document.querySelector('.translation-progress')`,
    );
    return run('clearInterval(window.progressTimer);window.progressObservations');
  }
  await run(`window.previewCredentials.save('desktop-smoke-key')`);
  await run(
    `window.previewServiceCredentials.save({engine:'pdf_inspector',service:'openai',values:{...${JSON.stringify(mock.values)},api_key:'desktop-'+'smoke-key'}})`,
  );
  await pause(150);
  const preferences = {
    automatic: true,
    interactionMode: 'comparison',
    translationServices: { pdf_inspector: { id: 'openai', values: mock.values } },
  };
  window.webContents.send('preferences:changed', preferences);
  await run(`window.previewPreferences.save(${JSON.stringify(preferences)})`);
  await new Promise((resolve) => {
    window.webContents.once('did-finish-load', resolve);
    window.webContents.reload();
  });
  await wait('window.previewReady===true');
  const fresh = await openSample();
  const requests = mock.requests.length;
  assert.ok(requests > 0, 'the first opening is translated by the provider');
  assert.ok(
    fresh.some((o) => o.pageNeutral && o.ringNeutral),
    'cache lookup is neutral in page and toolbar',
  );
  assert.ok(
    fresh.some((o) => !o.pageNeutral && !o.ringNeutral),
    'uncached translation uses the accent',
  );
  await new Promise((resolve) => {
    window.webContents.once('did-finish-load', resolve);
    window.webContents.reload();
  });
  const cached = await openSample();
  assert.ok(
    cached.length > 0 && cached.every((o) => o.pageNeutral && o.ringNeutral),
    'reopened cache never starts an accent translation request',
  );
  assert.equal(mock.requests.length, requests, 'the reopened page comes from the cache');
  console.log(
    'Cache progress passed: gray lookup and cached reload, accent for fresh translation, page and toolbar consistency.',
  );
  await mock.close();
  window.close();
}
