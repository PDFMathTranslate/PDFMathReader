import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
export async function verifyAdvanced(window) {
  const evaluate = (code) => window.webContents.executeJavaScript(code),
    pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const wait = async (code) => {
    for (let n = 0; n < 500; n++) {
      if (await evaluate(code)) return;
      await pause(50);
    }
    await writeFile(
      '/tmp/pdfmathreader-advanced-failure.png',
      (await window.webContents.capturePage()).toPNG(),
    );
    throw Error('Advanced UI timed out: ' + code);
  };
  await wait(
    `!!document.querySelector('[data-popover-trigger][aria-label="Translation settings"]')`,
  );
  await evaluate(`document.querySelector('[aria-label="Translation settings"]').click()`);
  await wait(`!!document.querySelector('.mac-mode-control')`);
  assert.deepEqual(
    await evaluate(
      `Array.from(document.querySelectorAll('.mac-mode-control button')).map(b=>b.textContent.trim())`,
    ),
    ['Speed', 'Balance', 'Quality'],
    'kernel mode labels are localized quality levels',
  );
  assert.equal(
    await evaluate(`!!document.querySelector('.advanced-settings')`),
    false,
    'Ultra fast has no unrelated kernel options',
  );
  const select = async (id) => {
    await evaluate(`document.querySelector('[data-settings-category="general"]')?.click()`);
    await wait(`!!document.querySelector('[data-kernel-mode="${id}"]')`);
    await evaluate(
      `(()=>{const button=document.querySelector('[data-kernel-mode="${id}"]');button.focus();button.click();})()`,
    );
    await evaluate(`document.querySelector('[data-settings-category="kernel"]')?.click()`);
    await wait(`!!document.querySelector('.advanced-settings')`);
  };
  assert.equal(
    await evaluate(
      `(()=>{const source=document.querySelector('[aria-label="Source language"]');return !!source&&!source.hasAttribute('disabled')})()`,
    ),
    true,
    'Inspector source language is editable',
  );
  await select('pdf_math_fast');
  await wait(`document.querySelectorAll('.advanced-option').length>0`);
  assert.equal(
    await evaluate(`document.querySelector('.advanced-settings').getAttribute('aria-labelledby')`),
    'settings-mode-options',
    'Advanced is the mode settings page',
  );
  assert.equal(
    await evaluate(
      `(()=>{const section=document.querySelector('.advanced-settings');return section.tagName==='SECTION'&&!section.querySelector('summary')&&!section.querySelector('details')&&section.querySelectorAll('.advanced-option').length>0})()`,
    ),
    true,
    'advanced mode settings are inline and visible',
  );
  assert.equal(
    await evaluate(`document.querySelectorAll('.advanced-option').length`),
    9,
    'mode settings load parser metadata',
  );
  assert.equal(
    await evaluate(`!!document.querySelector('[data-advanced-option="lang_in"]')`),
    false,
    'source language belongs to Translation',
  );
  await wait(`!!document.querySelector('input[aria-labelledby="advanced-vfont"]')`);
  await evaluate(
    `(()=>{const input=document.querySelector('input[aria-labelledby="advanced-vfont"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'a^');input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));})()`,
  );
  await wait(
    `(async()=> (await window.previewPreferences.load()).kernelAdvancedOptions?.pdf_math_fast?.vfont==='a^')()`,
  );
  await select('pdf_math_precise');
  await wait(`document.querySelectorAll('.advanced-option').length>0`);
  assert.equal(
    await evaluate(
      `(()=>{const section=document.querySelector('.advanced-settings');return section.tagName==='SECTION'&&!section.querySelector('summary')&&section.querySelectorAll('.advanced-option').length>0})()`,
    ),
    true,
    'kernel change keeps inline settings visible',
  );
  await wait(`document.querySelectorAll('.advanced-option').length>=19`);
  await wait(`!!document.querySelector('[aria-labelledby="advanced-split_short_lines"]')`);
  await wait(
    `!!Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Restore defaults')`,
  );
  await evaluate(
    `document.querySelector('[aria-labelledby="advanced-split_short_lines"]').click()`,
  );
  await wait(
    `(async()=> (await window.previewPreferences.load()).kernelAdvancedOptions?.pdf_math_precise?.split_short_lines===true)()`,
  );
  assert.equal(
    (await evaluate(`window.previewPreferences.load()`)).kernelAdvancedOptions.pdf_math_fast.vfont,
    'a^',
  );
  await writeFile(
    '/tmp/pdfmathreader-advanced-settings.png',
    (await window.webContents.capturePage()).toPNG(),
  );
  await new Promise((resolve) => {
    window.webContents.once('did-finish-load', resolve);
    window.webContents.reload();
  });
  await wait(`!!document.querySelector('[aria-label="Translation settings"]')`);
  await evaluate(`document.querySelector('[aria-label="Translation settings"]').click()`);
  await wait(`!!document.querySelector('[data-settings-category="kernel"]')`);
  await evaluate(`document.querySelector('[data-settings-category="kernel"]').click()`);
  await wait(`!!document.querySelector('.advanced-settings')`);
  await wait(`document.querySelectorAll('.advanced-option').length>0`);
  assert.equal(
    await evaluate(
      `(()=>{const section=document.querySelector('.advanced-settings');return section.tagName==='SECTION'&&!section.querySelector('summary')&&section.querySelectorAll('.advanced-option').length>0})()`,
    ),
    true,
    'reload keeps Advanced inline and visible',
  );
  await wait(`document.querySelectorAll('.advanced-option').length>=19`);
  await wait(`!!document.querySelector('[aria-labelledby="advanced-split_short_lines"]')`);
  await evaluate(
    `Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Restore defaults').click()`,
  );
  await wait(
    `(async()=> Object.keys((await window.previewPreferences.load()).kernelAdvancedOptions?.pdf_math_precise||{}).length===0)()`,
  );
  assert.equal(
    (await evaluate(`window.previewPreferences.load()`)).kernelAdvancedOptions.pdf_math_fast.vfont,
    'a^',
  );
  console.log(
    'Advanced UI passed: installed parser options, inline settings, dynamic mode change, independent saved overrides, reload and reset.',
  );
  window.close();
}
