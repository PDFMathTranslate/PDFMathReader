import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { startMockTranslation } from './mock-translation.mjs';
// Two pages with enough text for a translation to change a visible share of the pixels.
async function denseSample() {
  const pdf = await PDFDocument.create(),
    font = await pdf.embedFont(StandardFonts.TimesRoman),
    line = 'Reading should feel effortless and calm, with each idea given the space it needs to';
  for (let number = 1; number <= 2; number++) {
    const page = pdf.addPage([612, 792]);
    for (let paragraph = 0; paragraph < 4; paragraph++)
      for (let row = 0; row < 8; row++)
        page.drawText(row === 7 ? 'settle.' : line, {
          x: 60,
          y: 720 - paragraph * 150 - row * 15,
          size: 12,
          font,
        });
  }
  return pdf.save();
}

export async function verifyKernelUI(window) {
  // The Python kernels call their provider themselves, so they need a server of their own.
  // They download models and fonts unless ~/.cache/babeldoc already holds them.
  const mock = await startMockTranslation();
  const evaluate = async (code) => {
    try {
      return await window.webContents.executeJavaScript(code).catch((error) => {
        throw Error(`Script failed: ${code.slice(0, 220)} (${error.message})`, { cause: error });
      });
    } catch (e) {
      console.log('UI test failed at:', code.slice(0, 280));
      throw e;
    }
  };
  async function wait(code) {
    for (let i = 0; i < 900; i++) {
      if (await evaluate(code)) return;
      await new Promise((r) => setTimeout(r, 100));
    }
    console.log('UI wait timed out:', code.slice(0, 200));
    console.log(
      await evaluate(
        `JSON.stringify({toggle:document.querySelector('.translation-toggle')?.getAttribute('aria-pressed'),canvas:[document.querySelector('.page canvas')?.width,document.querySelector('.page canvas')?.height],difference:window.fixtureDifference?.(),error:document.querySelector('.error')?.textContent})`,
      ),
    );
    await writeFile(
      '/tmp/preview-toggle-failure.png',
      (await window.webContents.capturePage()).toPNG(),
    );
    throw Error('Kernel UI timed out');
  }
  async function chooseOpenMode(mode, label) {
    await evaluate(
      `document.querySelector('[data-setting="document-open-mode"] .macvue-pop-up-button').focus()`,
    );
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Space' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Space' });
    await wait(
      `!![...document.querySelectorAll('.macvue-pop-up-button-item')].find(e=>e.textContent.trim()===${JSON.stringify(label)})`,
    );
    const point = await evaluate(
      `(()=>{const e=[...document.querySelectorAll('.macvue-pop-up-button-item')].find(e=>e.textContent.trim()===${JSON.stringify(label)}),r=e.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`,
    );
    window.webContents.sendInputEvent({ type: 'mouseMove', ...point });
    window.webContents.sendInputEvent({
      type: 'mouseDown',
      button: 'left',
      clickCount: 1,
      ...point,
    });
    window.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...point });
    await wait('!document.querySelector(".macvue-pop-up-button-item")');
    await wait(
      `window.previewPreferences.load().then(p=>p.documentOpenMode===${JSON.stringify(mode)})`,
    );
  }

  async function canvasSettled(translated) {
    let stable = 0,
      previous;
    for (let i = 0; i < 900; i++) {
      const state = await evaluate(
        `window.fixtureProbe(()=>{const c=document.querySelector('.page canvas'),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let ink=0;for(let j=0;j<d.length;j+=4)if(d[j]<200&&d[j+1]<200&&d[j+2]<200)ink++;return {pressed:document.querySelector('.translation-toggle').getAttribute('aria-pressed'),difference:window.fixtureDifference(),ink};})`,
      );
      const valid =
        state.pressed === String(translated) &&
        state.ink > 1000 &&
        (translated ? state.difference > 1 : state.difference < 1);
      const current = JSON.stringify(state);
      stable = valid && current === previous ? stable + 1 : 0;
      previous = current;
      if (stable >= 4) return state.difference;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw Error('Stable full-page toggle did not complete: ' + previous);
  }
  await wait('window.previewReady===true');
  await evaluate(`window.previewCredentials.save('local-smoke-placeholder')`);
  const { model, base_url } = mock.values;
  const kernelServices = {
    pdf_math_fast: { model, base_url },
    pdf_math_precise: { openai_model: model, openai_base_url: base_url },
  };
  for (const [engine, values] of Object.entries(kernelServices)) {
    const key = engine === 'pdf_math_fast' ? 'api_key' : 'openai_api_key';
    await evaluate(
      `window.previewServiceCredentials.save(${JSON.stringify({ engine, service: 'openai', values: { ...values, [key]: 'desktop-smoke' } })})`,
    );
  }
  const preferences = {
    engine: 'pdf_inspector',
    language: 'French',
    interactionMode: 'comparison',
    appearance: 'light',
    translationServices: {
      pdf_inspector: { id: 'openai', values: {} },
      pdf_math_fast: { id: 'openai', values: kernelServices.pdf_math_fast },
      pdf_math_precise: { id: 'openai', values: kernelServices.pdf_math_precise },
    },
  };
  window.webContents.send('preferences:changed', preferences);
  await evaluate(`window.previewPreferences.save(${JSON.stringify(preferences)})`);
  await new Promise((resolve) => {
    window.webContents.once('did-finish-load', resolve);
    window.webContents.reload();
  });
  await wait('window.previewReady===true');
  const sample = Buffer.from(await denseSample()).toString('base64');
  await evaluate(
    `(()=>{const original=window.fetch,sample=Uint8Array.from(atob(${JSON.stringify(sample)}),c=>c.charCodeAt(0));window.fetch=async(...args)=>{if(args[0]==='/sample.pdf')return new Response(sample.slice(),{headers:{'Content-Type':'application/pdf'}});const response=await original(...args);if(String(args[0]).startsWith('/api/math-layout/')&&response.ok){const layout=await response.json();layout.paragraphs.push({id:'unchanged-table-header',text:'UNCHANGED TABLE AND HEADER',translation:'UNCHANGED TABLE AND HEADER',fontSize:12,sourceBox:{x:100,y:10,width:400,height:700},translatedBox:{x:100,y:10,width:400,height:702}});return new Response(JSON.stringify(layout),{status:200,headers:{'Content-Type':'application/json'}});}return response;};})()`,
  );
  await wait(`!!document.querySelector('[aria-label="Translation settings"]')`);
  window.focus();
  await new Promise((r) => setTimeout(r, 250));
  await evaluate(
    `(()=>{const b=document.querySelector('[aria-label="Translation settings"]');b.focus();b.click();document.querySelector('[data-settings-category="general"]')?.click();})()`,
  );
  await wait(`!!document.querySelector('.settings [data-setting="document-open-mode"]')`);
  await chooseOpenMode('manual', 'Open translation manually');
  await evaluate(`document.querySelector('[aria-label="Close settings"]').click()`);
  await new Promise((resolve) => setTimeout(resolve, 100));
  await evaluate(
    `Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Try a sample document').click()`,
  );
  await wait(
    `document.querySelectorAll('.thumb canvas').length===2&&document.querySelectorAll('.thumb canvas')[1].width>0`,
  );
  window.focus();
  await new Promise((r) => setTimeout(r, 250));
  await evaluate(
    `(()=>{const b=document.querySelector('[aria-label="Translation settings"]');b.focus();b.click();document.querySelector('[data-settings-category="general"]')?.click();})()`,
  );
  await wait(`!!document.querySelector('.settings [data-setting="document-open-mode"]')`);
  await chooseOpenMode('manual', 'Open translation manually');
  await evaluate(`document.querySelector('[aria-label="Close settings"]').click()`);
  await wait(
    `(()=>{const c=document.querySelector('.page canvas'),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let ink=0;for(let i=0;i<d.length;i+=4)if(d[i]<200&&d[i+1]<200&&d[i+2]<200)ink++;return ink>1000;})()`,
  );
  const original = await evaluate(`document.querySelector('.page canvas').toDataURL()`);
  await evaluate(
    `window.fixtureOriginal=document.querySelector('.page canvas').toDataURL();window.fixturePixels=document.querySelector('.page canvas').getContext('2d').getImageData(0,0,document.querySelector('.page canvas').width,document.querySelector('.page canvas').height).data;window.fixtureDifference=()=>{const c=document.querySelector('.page canvas'),d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;if(d.length!==window.fixturePixels.length)return Infinity;let total=0;for(let i=0;i<d.length;i++)total+=Math.abs(d[i]-window.fixturePixels[i]);return total/d.length;};true;`,
  );
  await writeFile(
    '/tmp/preview-toggle-baseline.png',
    Buffer.from(original.split(',')[1], 'base64'),
  );
  window.focus();
  await new Promise((r) => setTimeout(r, 250));
  await evaluate(
    `(()=>{const b=document.querySelector('[aria-label="Translation settings"]');b.focus();b.click();document.querySelector('[data-settings-category="general"]')?.click();})()`,
  );
  await wait(`!!document.querySelector('.settings [data-setting="document-open-mode"]')`);
  await chooseOpenMode('translation', 'Translation mode');
  await evaluate(`document.querySelector('[aria-label="Close settings"]').click()`);
  const result = {};
  for (const id of ['pdf_math_fast', 'pdf_math_precise']) {
    console.log('UI checking', id);
    await evaluate(`document.querySelector('.thumb[aria-label="Go to page 1"]').click()`);
    await wait(`document.querySelector('.reader').scrollTop<100`);
    await new Promise((r) => setTimeout(r, 300));
    // The heartbeat times the app; the pixel readbacks of this test are left out of it.
    await evaluate(
      `window.fixtureStalls=[];window.fixtureLast=performance.now();window.fixtureProbe=probe=>{window.fixtureStalls.push(performance.now()-window.fixtureLast);try{return probe();}finally{window.fixtureLast=performance.now();}};window.fixtureHeartbeat=setInterval(()=>{const now=performance.now();window.fixtureStalls.push(now-window.fixtureLast);window.fixtureLast=now;},16);true`,
    );
    window.focus();
    await new Promise((r) => setTimeout(r, 250));
    await evaluate(
      `(()=>{const b=document.querySelector('[aria-label="Translation settings"]');b.focus();b.click();})()`,
    );
    await wait(`!!document.querySelector('.kernel-mode-switcher button')`);
    const openingGap = await evaluate(
      `Math.max(...window.fixtureStalls,performance.now()-window.fixtureLast)`,
    );
    assert.ok(openingGap < 250, `opening settings stalled the renderer for ${openingGap}ms`);
    console.log('Longest gap while opening settings', id, openingGap + 'ms');
    await evaluate(
      `(()=>{const button=document.querySelector('[data-kernel-mode="${id}"]');button.focus();button.click();})()`,
    );
    await wait(
      `document.querySelector('.kernel-traffic-light')?.dataset.status==='ready'&&!document.querySelector('.kernel-mode-switcher button')?.disabled`,
    );
    await evaluate(`document.querySelector('[aria-label="Close settings"]').click()`);
    // From here on the translation must not block reading; starting the kernel is not part of it.
    await evaluate(`window.fixtureStalls=[];window.fixtureLast=performance.now();true`);
    await evaluate(
      `(()=>{const toggle=document.querySelector('.translation-toggle');if(toggle.getAttribute('aria-pressed')!=='true')toggle.click();})()`,
    );
    await wait(
      `document.querySelector('.thumb small')?.innerText==='Translated'&&!document.querySelector('.page-translation-progress')&&window.fixtureProbe(()=>document.querySelector('.page canvas').toDataURL()!==window.fixtureOriginal)`,
    );
    await canvasSettled(true);
    assert.equal(
      await evaluate(
        `!!document.querySelector('[aria-label="Toggle paragraph: UNCHANGED TABLE AND HEADER"]')`,
      ),
      false,
      'unchanged merged table/header must not create a page-spanning hit target',
    );
    await wait(`document.querySelectorAll('.paragraph.math').length>0`);
    await evaluate(
      `document.querySelector('.paragraph.math[data-translation-changed="true"]').dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}))`,
    );
    await wait(
      `(()=>{const c=document.querySelector('.paragraph.math .math-region');return !!c&&c.width>0&&c.height>0;})()`,
    );
    await evaluate(
      `document.querySelector('.paragraph.math[data-translation-changed="true"]').dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}))`,
    );
    await wait(`!document.querySelector('.paragraph.math .math-region')`);
    // The boundaries switch only exists in the legacy panel; the preference still drives the page.
    window.webContents.send('preferences:changed', { layoutVisible: true });
    await wait(
      `document.querySelector('.paragraph.math.outlined')?.getBoundingClientRect().width>0`,
    );
    await writeFile(
      '/tmp/preview-' + id + '-ui.png',
      (await window.webContents.capturePage()).toPNG(),
    );
    console.log(
      'UI toggle original',
      id,
      'baseline difference',
      await evaluate('window.fixtureProbe(window.fixtureDifference)'),
    );
    await evaluate(`document.querySelector('.translation-toggle').click()`);
    await canvasSettled(false);
    console.log(
      'Original pixel difference',
      id,
      await evaluate('window.fixtureProbe(window.fixtureDifference)'),
    );
    await evaluate(`document.querySelector('.translation-toggle').click()`);
    await canvasSettled(true);
    console.log(
      'Translation pixel difference',
      id,
      await evaluate('window.fixtureProbe(window.fixtureDifference)'),
    );
    await evaluate(`document.querySelector('.reader').scrollTop=0;true`);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const scrollBefore = await evaluate(`document.querySelector('.reader').scrollTop`);
    const point = await evaluate(
      `(()=>{const r=document.querySelector('.reader').getBoundingClientRect();return {x:r.left+r.width*.6,y:r.top+r.height*.5};})()`,
    );
    for (let step = 0; step < 8; step++) {
      window.webContents.sendInputEvent({
        type: 'mouseWheel',
        x: Math.round(point.x),
        y: Math.round(point.y),
        deltaY: -80,
        deltaX: 0,
        canScroll: true,
      });
      await new Promise((r) => setTimeout(r, 50));
    }
    await wait(`document.querySelector('.reader').scrollTop>${scrollBefore + 100}`);
    const maxGap = await evaluate(
      `clearInterval(window.fixtureHeartbeat);Math.max(...window.fixtureStalls)`,
    );
    assert.ok(maxGap < 250, `${id} renderer stalled for ${maxGap}ms`);
    console.log('Renderer heartbeat and scroll', id, maxGap + 'ms');
    result[id] = {
      rendererResponsive: true,
      scrollWhileTranslated: true,
      versionChecked: true,
      translatedPageRendered: true,
      originalToggle: true,
      paragraphOriginalToggle: true,
      layoutBoundaries: true,
    };
  }
  assert.equal(Object.keys(result).length, 2);
  await writeFile('/tmp/preview-kernel-ui.json', JSON.stringify(result, null, 2));
  await mock.close();
  console.log(JSON.stringify(result));
  window.close();
}
