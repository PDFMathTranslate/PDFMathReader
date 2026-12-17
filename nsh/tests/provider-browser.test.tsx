import { expect, open, test } from 'nsh/test';

test('looks at a provider without using it, then uses it', async () => {
  const app = await open('./provider-browser-harness.tsx', { width: 747, height: 780 });
  await app.waitFor('id:provider-auto');
  expect(app.shows('id:provider-ready')).toBe(true);
  expect(app.shows('id:provider-use')).toBe(false);
  await app.press('id:provider-siliconflow-free');
  expect(app.texts()).toContain('auto 0');
  await app.press('id:provider-use');
  expect(app.texts()).toContain('siliconflow-free 0');
  expect(app.shows('id:provider-use')).toBe(false);
  await app.press('id:provider-chatgpt-subscription');
  expect(app.enabled('id:provider-use')).toBe(false);
  await app.press('id:provider-openai');
  expect(app.shows('id:openai')).toBe(true);
  await app.press('id:provider-add-custom');
  expect(app.texts()).toContain('siliconflow-free 1');
  expect(app.shows('id:custom-service-0')).toBe(true);
  await app.press('id:custom-service-0-remove');
  expect(app.shows('id:provider-ready')).toBe(true);
});
