import assert from 'node:assert/strict';
import { app } from 'electron';
export async function verifyAdvancedCache(window) {
  const evaluate = (code) => window.webContents.executeJavaScript(code);
  const wait = async (code) => {
    for (let i = 0; i < 400; i++) {
      if (await evaluate(code)) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw Error('Advanced cache UI timed out: ' + code);
  };
  await wait('window.previewReady===true');
  await evaluate('document.querySelector(\'[aria-label="Translation settings"]\').click()');
  await wait('!!document.querySelector(".mac-mode-control button")');
  await evaluate('document.querySelector("[data-kernel-mode=pdf_math_fast]").click()');
  await wait('!document.querySelector(".mac-mode-control button").disabled');
  // A delayed schema must leave the rest of Settings interactive.
  await evaluate(
    `(()=>{const upstream=window.fetch;window.__advancedPending=0;window.fetch=(url,options)=>{if(String(url).endsWith('/advanced')&&window.__advancedPending++<2)return Promise.resolve(new Response(JSON.stringify({id:'pdf_math_fast',options:[],pending:true}),{headers:{'Content-Type':'application/json'}}));return upstream(url,options);};document.querySelector('[data-settings-category="kernel"]').click();})()`,
  );
  await wait('!!document.querySelector(".advanced-settings")');
  await wait('window.__advancedPending>=1');
  await evaluate(`document.querySelector('[data-settings-category="general"]')?.click()`);
  await wait(`document.querySelector('.settings-workspace')?.dataset.section==='general'`);
  await evaluate(`document.querySelector('[data-settings-category="kernel"]')?.click()`);
  await wait(`document.querySelector('.settings-workspace')?.dataset.section==='kernel'`);
  assert.equal(await evaluate('document.querySelector(".advanced-settings").tagName'), 'SECTION');
  assert.equal(
    await evaluate('document.querySelector(".mac-mode-control button").disabled'),
    false,
  );
  await wait('document.querySelectorAll(".advanced-option").length>0');
  const result = await evaluate(
    `fetch('/api/engines/pdf_math_fast/advanced').then(response=>response.json())`,
  );
  assert.equal(result.pending, undefined);
  assert.ok(result.options.length > 0);
  const second = await evaluate(
    `fetch('/api/engines/pdf_math_fast/advanced').then(response=>response.json())`,
  );
  assert.deepEqual(second, result);
  console.log(
    'Advanced cache UI passed: pending detection leaves controls interactive, collapse cancels polling, cached schema renders and repeats.',
  );
  app.exit(0);
}
