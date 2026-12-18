import { expect, open, test } from 'nsh/test';

const ORIGIN = 'http://127.0.0.1:5199';

/** The system accent colour as macOS reports each change: the second report, a second after the
 * first, stands in for a change made in System Settings while the app runs. */
test('the accent follows the system accent colour as it changes', async () => {
  let reports = 0;
  /** The first report at once, the next a second later, then the same colour each time. */
  const report = () => {
    reports++;
    if (reports === 1) return Promise.resolve('#ff9500');
    return new Promise<string>((resolve) =>
      setTimeout(() => resolve('#af52de'), reports === 2 ? 1000 : 200),
    );
  };
  const app = await open('../App.tsx', {
    storage: { backend: JSON.stringify({ origin: ORIGIN, token: 't'.repeat(48) }) },
    network: { [`POST ${ORIGIN}/*`]: { body: {} }, [`GET ${ORIGIN}/*`]: { body: {} } } as never,
    modules: {
      'pdf-native': {
        'AppShell.systemAccentColor': () => '#007aff',
        'AppShell.nextSystemAccentColor': report,
      },
    },
    width: 1280,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
  });
  await app.waitFor('id:sample-document');
  const accent = () => app.spanStyle('text:Try a sample document')!.color.slice(0, 7);
  await app.waitUntil(() => accent() === '#af52de');
  expect(reports).toBeGreaterThan(1);
});
