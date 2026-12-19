import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { startMockTranslation } from './mock-translation.mjs';
export async function verifyAnimation(window) {
  // The Python kernel calls its provider itself, so it needs a server of its own.
  const mock = await startMockTranslation(() => '示例译文：段落保持自然换行。');
  window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
  });
  const evaluate = async (code) => {
      try {
        return await window.webContents.executeJavaScript(code);
      } catch (error) {
        console.log('Animation UI action failed:', code.slice(0, 180));
        throw error;
      }
    },
    pause = (ms) => new Promise((r) => setTimeout(r, ms));
  async function wait(code) {
    for (let i = 0; i < 2000; i++) {
      if (await evaluate(code)) return;
      await pause(30);
    }
    console.log(
      await evaluate(
        `JSON.stringify({reduce:matchMedia('(prefers-reduced-motion: reduce)').matches,paragraphs:document.querySelectorAll('.paragraph').length,translation:!!document.querySelector('.paragraph-text'),status:document.querySelector('.page-caption')?.textContent})`,
      ),
    );
    throw Error('Animation check timed out: ' + code);
  }
  await wait(`!!document.querySelector('.empty')`);
  await evaluate(`window.previewCredentials.save('local-smoke-placeholder')`);
  await evaluate(
    `window.previewServiceCredentials.save(${JSON.stringify({ engine: 'pdf_math_fast', service: 'openai', values: { ...mock.values, api_key: 'desktop-smoke' } })})`,
  );
  const service = { id: 'openai', values: {} };
  const preferences = {
    engine: 'pdf_inspector',
    automatic: true,
    interactionMode: 'comparison',
    reuseTranslations: false,
    // Paragraphs outside the viewport skip their animation, so show the whole page.
    fit: 'height',
    translationServices: {
      pdf_inspector: service,
      pdf_math_fast: { id: 'openai', values: mock.values },
    },
  };
  window.webContents.send('preferences:changed', preferences);
  await evaluate(`window.previewPreferences.save(${JSON.stringify(preferences)})`);
  await new Promise((resolve) => {
    window.webContents.once('did-finish-load', resolve);
    window.webContents.reload();
  });
  await wait('window.previewReady===true');
  await evaluate(
    `Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Try a sample document').click()`,
  );
  await wait(
    `(()=>{const e=document.querySelector('.paragraph .digital-refocusing');if(!e)return false;const c=getComputedStyle(e);window.arrival={name:c.animationName,duration:c.animationDuration,filter:c.filter,opacity:Number(c.opacity),text:e.textContent};return true;})()`,
  );
  const arrival = await evaluate('window.arrival');
  assert.equal(arrival.name, 'digital-refocus');
  assert.equal(arrival.duration, '0.52s');
  assert.match(arrival.filter, /blur\((?!0px)/, 'the arriving translation starts out of focus');
  assert.ok(arrival.opacity < 1);
  assert.ok(arrival.text.includes('👩🏽‍💻'));
  await wait(
    `!!document.querySelector('.paragraph.translated')&&!document.querySelector('.digital-refocusing')`,
  );
  // The button's hover halo extends 8 px beyond its box even at opacity zero.
  // Check the translated text scroller rather than that decorative overflow.
  assert.ok(
    await evaluate(
      `(()=>{const p=document.querySelector('.paragraph.translated .paragraph-text');return p&&p.scrollWidth<=p.clientWidth+1;})()`,
    ),
  );
  assert.ok(
    await evaluate(
      `(()=>{const p=document.querySelector('.paragraph.translated').getBoundingClientRect(),r=document.querySelector('.reader').getBoundingClientRect();return p.top>=r.top&&p.bottom<=r.bottom;})()`,
    ),
    'the animated paragraph is on screen',
  );
  const originalCanvas = await evaluate(`document.querySelector('.page canvas').toDataURL()`);
  await evaluate(`document.querySelector('.paragraph.translated').click()`);
  await wait(`!!document.querySelector('.native-paragraph-reveal .digital-refocus-region')`);
  assert.ok(
    await evaluate(
      `(()=>{const texture=document.querySelector('.native-paragraph-reveal .digital-refocus-region canvas');return texture.width>0&&texture.getBoundingClientRect().width>0&&texture.getAnimations().some(a=>a.effect.getTiming().duration===520);})()`,
    ),
  );
  await writeFile(
    '/tmp/preview-paragraph-original-transition.png',
    (await window.webContents.capturePage()).toPNG(),
  );
  await wait(`!document.querySelector('.native-paragraph-reveal')`);
  assert.equal(
    await evaluate(`document.querySelector('.page canvas').toDataURL()`),
    originalCanvas,
  );
  await evaluate(`document.querySelector('.paragraph').click()`);
  await wait(`!!document.querySelector('.digital-refocusing')`);
  await evaluate(`const p=document.querySelector('.paragraph');p.click();p.click();true`);
  await pause(650);
  assert.equal(await evaluate(`!!document.querySelector('.native-paragraph-reveal')`), false);
  await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  await evaluate(`document.querySelector('.paragraph').click()`);
  await pause(80);
  assert.equal(
    await evaluate(
      `document.querySelectorAll('.digital-refocusing,.digital-refocus-layer').length`,
    ),
    0,
  );
  await evaluate(`document.querySelector('.paragraph').click()`);
  await pause(80);
  assert.equal(
    await evaluate(
      `document.querySelectorAll('.digital-refocusing,.digital-refocus-layer').length`,
    ),
    0,
  );
  await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
  });
  console.log('Inspector reveal checks passed; checking math reveal');
  await evaluate(`document.querySelector('[aria-label="Translation settings"]').click()`);
  await wait(`!!document.querySelector('.mac-mode-control')`);
  await evaluate(
    `document.querySelector('.mac-mode-control [data-kernel-mode="pdf_math_fast"]').click()`,
  );
  await wait(`(async()=> (await window.previewPreferences.load()).engine==='pdf_math_fast')()`);
  await wait(`!document.querySelector('.mac-mode-control').disabled`);
  await evaluate(`document.querySelector('[aria-label="Close settings"]').click()`);
  await wait(`!!document.querySelector('.page .digital-refocus-region')`);
  assert.ok(
    await evaluate(
      `[...document.querySelectorAll('.page .digital-refocus-region canvas')].some(c=>c.width>0&&c.getAnimations().length>0)`,
    ),
  );
  await wait(
    `!document.querySelector('.digital-refocus-layer')&&document.querySelector('.thumb small')?.textContent==='Translated'`,
  );
  window.webContents.send('reader:action', 'translation');
  await wait(`!!document.querySelector('.digital-refocus-layer .digital-refocus-region')`);
  await wait(`!document.querySelector('.digital-refocus-layer')`);
  const result = {
    incomingTranslationRefocuses: true,
    originalUsesNativePDFPixels: true,
    originalCanvasUnchanged: true,
    rapidToggleCleanup: true,
    reducedMotionSkipsAnimation: true,
    nativeMathArrivalAndReturn: true,
    mockOnly: true,
  };
  await writeFile('/tmp/preview-animation-verification.json', JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
  window.webContents.debugger.detach();
  await mock.close();
  window.close();
}
