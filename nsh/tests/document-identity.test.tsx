import { describe, expect, open, test } from 'nsh/test';

describe('document identity', () => {
  test('a page edit keeps the recent document, and opening a shown one goes to its window', async () => {
    const app = await open('./document-identity-harness.tsx', {
      storage: {},
      width: 800,
      height: 600,
      platform: 'macos',
    });
    await app.waitUntil(() => app.texts().some((text) => text.startsWith('{')), {
      timeout: 20000,
    });
    const outcome = JSON.parse(app.texts().find((text) => text.startsWith('{'))!);
    expect(outcome.edit).toEqual({
      newId: true,
      oldListed: false,
      position: 0,
      pinned: true,
      openedAtKept: true,
      sourcePath: null,
      viewPage: 2,
      zoom: 1.5,
      statusCompleted: 2,
      annotationKey: true,
      firstId: true,
      lineage: 2,
      dismissal: true,
      dismissedOld: true,
      dismissedNew: true,
      dismissedOther: false,
    });
    expect(outcome.focus).toEqual({ live: true, shown: true, mainTabs: true });
    expect(outcome.back).toBe(true);
  });
});
