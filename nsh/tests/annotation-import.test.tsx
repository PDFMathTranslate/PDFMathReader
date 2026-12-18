import { describe, expect, open, test } from 'nsh/test';

describe('PDF annotation import', () => {
  test('another reader’s highlights and notes come in once, and the export brings them back', async () => {
    const app = await open('./annotation-import-harness.tsx', {
      storage: {},
      width: 800,
      height: 600,
      platform: 'macos',
    });
    await app.waitUntil(() => app.texts().some((text) => text.startsWith('{')), {
      timeout: 20000,
    });
    const outcome = JSON.parse(app.texts().find((text) => text.startsWith('{'))!);
    expect(outcome.first).toEqual([
      [0, 'highlight', 'Key idea: a weighted average of controls.', 'Reader'],
      [0, 'comment', 'Check the sample size.', 'Reviewer'],
      [1, 'highlight', 'Synthetic control.', 'Reader'],
    ]);
    expect(outcome.dates[0]).toEqual(['2026-12-01T09:30:00.000Z', false]);
    expect(outcome.dates[1][1]).toBe(true);
    expect(outcome.colors).toEqual(['#ffd933', '#66ccff', '#80e666']);
    expect(outcome.rect).toEqual({ x: 72, y: 106, width: 345, height: 14 });
    expect(outcome.keptClean).toBe(true);
    expect(outcome.sameId).toBe(true);
    expect(outcome.reopened).toBe(3);
    expect(outcome.afterDelete).toEqual([
      [0, 'comment', 'Check the sample size.', 'Reviewer'],
      [1, 'highlight', 'Synthetic control.', 'Reader'],
    ]);
    expect(outcome.exportedName).toBe('native.pdf');
    expect(outcome.newDocument).toBe(true);
    expect(outcome.roundTrip).toBe(true);
    expect(outcome.transfer).toBe('');
  });
});
