import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { PDFDocument, StandardFonts } from 'pdf-lib';

// A page whose kernel layout reports the table and header as one unchanged, page-high region.
async function generatedFixture() {
  const rows = ['Model', 'Baseline', 'Ours'].map((name, i) => `${name}   ${i}.1   ${i}.2   ${i}.3`);
  const bodies = [
    ['The first paragraph follows the table.', 'Der erste Absatz folgt der Tabelle.', 330],
    ['The second paragraph closes the page.', 'Der zweite Absatz beendet die Seite.', 430],
  ];
  const render = async (index) => {
    const pdf = await PDFDocument.create(),
      font = await pdf.embedFont(StandardFonts.Helvetica),
      page = pdf.addPage([612, 792]);
    page.drawText('RUNNING HEADER', { x: 100, y: 750, size: 12, font });
    rows.forEach((row, i) => page.drawText(row, { x: 100, y: 690 - 20 * i, size: 12, font }));
    for (const body of bodies)
      page.drawText(body[index], { x: 100, y: 792 - body[2] - 12, size: 12, font });
    return Buffer.from(await pdf.save());
  };
  const region = { x: 100, y: 10, width: 400, height: 700 },
    text = ['RUNNING HEADER', ...rows].join(' ');
  return {
    source: await render(0),
    translated: await render(1),
    layout: {
      page: 1,
      paragraphs: [
        {
          id: 'table-and-header',
          text,
          translation: text,
          fontSize: 12,
          sourceBox: region,
          translatedBox: region,
        },
        ...bodies.map(([original, translation, y], i) => ({
          id: 'body-' + i,
          text: original,
          translation,
          fontSize: 12,
          sourceBox: { x: 100, y, width: 300, height: 16 },
          translatedBox: { x: 100, y, width: 300, height: 16 },
        })),
      ],
    },
  };
}

async function suppliedFixture() {
  return {
    layout: JSON.parse(await readFile(process.env.PDF_READER_LAYOUT_FIXTURE, 'utf8')),
    source: await readFile(process.env.PDF_READER_SOURCE_FIXTURE),
    translated: await readFile(process.env.PDF_READER_TRANSLATED_FIXTURE),
  };
}

export async function verifyLayoutRegion(window) {
  const fixture = await (process.env.PDF_READER_LAYOUT_FIXTURE
    ? suppliedFixture()
    : generatedFixture());
  const { layout } = fixture;
  const original = await PDFDocument.load(fixture.source);
  const one = await PDFDocument.create();
  const [page] = await one.copyPages(original, [layout.page - 1]);
  one.addPage(page);
  const source = Buffer.from(await one.save()).toString('base64'),
    translated = fixture.translated.toString('base64');
  const evaluate = (code) => window.webContents.executeJavaScript(code);
  async function wait(code) {
    for (let n = 0; n < 400; n++) {
      if (await evaluate(code)) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    console.log(
      await evaluate(
        `JSON.stringify({title:document.title,paragraphs:document.querySelectorAll('.paragraph.math').length,status:document.querySelector('.page-caption')?.innerText,thumb:document.querySelector('.thumb small')?.innerText,error:document.querySelector('.error-banner')?.innerText,diagnostics:window.previewRenderDiagnostics?.()})`,
      ),
    );
    await writeFile(
      '/tmp/pdfmathreader-layout-region-failure.png',
      (await window.webContents.capturePage()).toPNG(),
    );
    throw Error('Actual page verification timed out: ' + code);
  }
  window.show();
  window.focus();
  // Paragraph switch targets exist in comparison mode; reading is the default.
  await wait('window.previewReady');
  await evaluate(`window.previewPreferences.save({interactionMode:'comparison'})`);
  await new Promise((resolve) => {
    window.webContents.once('did-finish-load', resolve);
    window.webContents.reload();
  });
  await wait('window.previewReady');
  await wait(`!!document.querySelector('[aria-label="Translation settings"]')`);
  await evaluate(
    `(()=>{const original=window.fetch;window.fetch=async(...args)=>{const url=String(args[0]),json=body=>new Response(JSON.stringify(body),{status:200,headers:{'Content-Type':'application/json'}});if(url==='/api/reader-tasks')return json({id:'fixture'});if(url==='/api/reader-tasks/fixture')return json({id:'fixture',state:'completed',completed:1,total:1,pages:[{number:1,state:'done'}]});if(url==='/api/reader-tasks/fixture/pages/1')return new Response(Uint8Array.from(atob(${JSON.stringify(translated)}),c=>c.charCodeAt(0)),{status:200,headers:{'Content-Type':'application/pdf','X-Layout-Key':'fixture'}});if(url==='/api/math-layout/fixture')return json(${JSON.stringify(layout)});return original(...args);};const b=document.querySelector('[aria-label="Translation settings"]');b.focus();b.click();})()`,
  );
  const fast = `document.querySelector('.kernel-mode-switcher [data-kernel-mode="pdf_math_fast"]')`;
  await wait(`${fast}?.disabled===false`);
  await evaluate(`(()=>{const b=${fast};b.focus();b.click();})()`);
  await wait(
    `${fast}?.getAttribute('aria-checked')==='true'&&document.querySelector('.kernel-traffic-light')?.dataset.status==='ready'&&!${fast}.disabled`,
  );
  await evaluate(
    `document.querySelector('[aria-label="Close settings"]').click();(()=>{const dt=new DataTransfer();dt.items.add(new File([Uint8Array.from(atob(${JSON.stringify(source)}),c=>c.charCodeAt(0))],'A quieter way to read.pdf',{type:'application/pdf'}));const input=document.querySelector('input[type="file"]');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`,
  );
  const changed = layout.paragraphs.filter((b) => b.text !== b.translation).length;
  await wait(
    `document.querySelectorAll('.paragraph.math').length===${changed}&&document.querySelector('.thumb small')?.innerText==='Translated'`,
  );
  await new Promise((r) => setTimeout(r, 5000));
  const boxes = await evaluate(
    `(()=>{const page=document.querySelector('.page').getBoundingClientRect();return [...document.querySelectorAll('.paragraph.math')].map(b=>{const r=b.getBoundingClientRect();return {top:(r.top-page.top)/page.height,height:r.height/page.height,left:(r.left-page.left)/page.width};});})()`,
  );
  assert.ok(boxes.length > 0);
  assert.ok(
    boxes.every((b) => b.height < 0.4),
    'No overlay should span unrelated table/header and body',
  );
  await writeFile(
    '/tmp/pdfmathreader-layout-region-fixed.png',
    (await window.webContents.capturePage()).toPNG(),
  );
  console.log(
    JSON.stringify({
      actualPage: layout.page,
      visibleSwitchTargets: boxes.length,
      unchangedRegionsOmitted: layout.paragraphs.length - changed,
      pageSpanningOverlayAbsent: true,
      boxes,
    }),
  );
  window.close();
}
