import { describe, expect, open, test } from 'nsh/test';

/** Covers one cold `swiftc` build of the Apple Translation helper (about 20 s), which only the first
 * run on a machine needs, and the connections poll of five seconds. */
const COLD_BUILD_TIMEOUT = 120_000;

describe('kernel sharing with iPhone and iPad, end to end', () => {
  test(
    'shares on 8891 behind the pairing code, lists the device, and stops',
    async () => {
      const app = await open('./aids-companion-harness.tsx', {
        width: 640,
        height: 300,
        platform: 'macos',
        network: 'live',
      });
      await app.waitFor('id:companion-ready', { timeout: COLD_BUILD_TIMEOUT - 10_000 });
      const texts = app.texts();
      if (texts.some((text) => text.startsWith('skipped:'))) return;
      const line = (prefix: string) =>
        texts.find((text) => text.startsWith(prefix)) ?? texts.join(' / ');
      expect(line('share:')).toBe('share:true:true:true:8891:');
      expect(line('health:')).toBe('health:ok:PDFMathReader:401');
      expect(line('device:').startsWith('device:Test iPad:')).toBe(true);
      expect(line('unshare:')).toBe('unshare:false:false:0');
    },
    COLD_BUILD_TIMEOUT,
  );
});
