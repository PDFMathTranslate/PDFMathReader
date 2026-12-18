import { expect, open, test } from 'nsh/test';
import { ownUserData } from './user-data';

const ORIGIN = 'http://127.0.0.1:5199';
const TOKEN = 't'.repeat(48);

const SCHEMA = {
  options: [
    { id: 'lang_in', type: 'string', default: 'en' },
    { id: 'prompt', type: 'string', default: '' },
    { id: 'debug', type: 'boolean', default: false, label: 'Debug' },
    { id: 'min_text_length', type: 'number', default: 5, integer: true, min: 0, label: 'Min' },
    {
      id: 'primary_font_family',
      type: 'string',
      default: 'serif',
      choices: ['serif', 'sans-serif', 'script'],
    },
  ],
};

async function openPrefs(preferences: Record<string, unknown> = {}, topic = true) {
  let polls = 0;
  const app = await open('./prefs-harness.tsx', {
    modules: ownUserData(),
    storage: {
      backend: JSON.stringify({ origin: ORIGIN, token: TOKEN }),
      preferences: JSON.stringify({ engine: 'pdf_math_fast', ...preferences }),
    },
    network: {
      [`GET ${ORIGIN}/api/engines`]: {
        body: {
          uv: { available: true },
          engines: [
            { id: 'pdf_inspector', label: 'Ultra Fast', installed: true, available: true },
            { id: 'pdf_math_fast', label: 'Fast', installed: true, available: true, version: '1' },
          ],
        },
      },
      [`GET ${ORIGIN}/api/engines/pdf_math_fast/advanced`]: () =>
        ++polls < 2 ? { body: { pending: true } } : { body: SCHEMA },
      [`POST ${ORIGIN}/api/topic-sentence`]: {
        body: { status: 'classified', isTopicSentence: topic },
      },
    } as never,
    platform: 'macos',
    width: 800,
    height: 900,
  });
  return app;
}

type App = Awaited<ReturnType<typeof openPrefs>>;
const state = (app: App) => app.texts().find((text) => text.startsWith('options:')) ?? '';

test('kernel options come from the schema and keep only values away from the defaults', async () => {
  const app = await openPrefs({
    kernelAdvancedOptions: { pdf_math_fast: { debug: false, prompt: 'p.txt' } },
  });
  await app.waitFor('id:kernel-option-debug', { timeout: 10000 });
  expect(app.count('kernel-option-lang_in')).toBe(0);
  expect(state(app)).toContain('options:{"prompt":"p.txt"}');
  expect(app.enabled('kernel-options-restore')).toBe(false);
  await app.press('kernel-option-debug');
  await app.waitUntil(() => state(app).includes('"debug":true'));
  await app.type('id:kernel-option-min_text_length', '12\n');
  await app.waitUntil(() => state(app).includes('"min_text_length":512'));
  await app.press('kernel-options-restore');
  await app.waitUntil(() => state(app).includes('options:{"prompt":"p.txt"}'));
});

test('a kernel failure shows until the document is dismissed for good', async () => {
  const app = await openPrefs();
  await app.waitUntil(() => state(app).includes('options:'), { timeout: 10000 });
  await app.waitFor('id:kernel-option-debug', { timeout: 10000 });
  await app.press('fail');
  await app.waitFor('id:kernel-error-popover');
  expect(app.texts()).toContain('Kernel crashed');
  await app.press('kernel-error-ignore');
  await app.waitUntil(() => app.count('kernel-error-popover') === 0);
  expect(state(app)).toContain('dismissed:translation-error-dismissed:doc-1');
  await app.press('fail');
  await app.wait(200);
  expect(app.count('kernel-error-popover')).toBe(0);
});

test('the toolbar kernel shortcut shows only when it is on', async () => {
  const off = await openPrefs();
  await off.wait(300);
  expect(off.count('toolbar-kernel')).toBe(0);
  const on = await openPrefs({ showKernelToolbarShortcut: true });
  await on.waitFor('id:toolbar-kernel');
});

test('Jev topic-sentence checks drop a sentence the classifier rejects', async () => {
  const aids = { emphasizeTopicSentences: true };
  const off = await openPrefs({ readingAids: aids, jevApiToken: 'jev' }, false);
  await off.wait(300);
  expect(state(off)).toContain('topic:true');
  const on = await openPrefs(
    { readingAids: aids, jevApiToken: 'jev', topicSentenceDetection: true },
    false,
  );
  await on.waitUntil(() => state(on).includes('topic:false'), { timeout: 10000 });
});

test('documents of mixed widths are aligned on opening when the setting is on', async () => {
  const off = await openPrefs();
  await off.press('open-mixed');
  await off.waitUntil(() => state(off).includes('widths:612,500,612'), { timeout: 20000 });
  const on = await openPrefs({ autoAlignDocumentWidth: true });
  await on.press('open-mixed');
  await on.waitUntil(() => state(on).includes('widths:612,612,612'), { timeout: 20000 });
});
