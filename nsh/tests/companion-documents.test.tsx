import { describe, expect, open, test } from 'nsh/test';

const TIMEOUT = 120_000;

describe('documents with iPhone and iPad, end to end', () => {
  test(
    'a device and this Mac hold a document in turn and hand their annotations over',
    async () => {
      const app = await open('./companion-documents-harness.tsx', {
        width: 720,
        height: 360,
        platform: 'macos',
        network: 'live',
      });
      await app.waitFor('id:documents-ready', { timeout: TIMEOUT - 10_000 });
      const texts = app.texts();
      if (texts.some((text) => text.startsWith('skipped:'))) return;
      const line = (prefix: string) =>
        texts.find((text) => text.startsWith(prefix)) ?? texts.join(' / ');
      expect(line('listed:')).toBe('listed:Shared paper.pdf:2');
      expect(line('ipad-open:')).toBe('ipad-open:200');
      expect(line('mac-open-while-held:')).toBe(
        'mac-open-while-held:none:This document is open on Test iPad. Close it there before opening it here.',
      );
      expect(line('ipad-save:')).toBe('ipad-save:200');
      expect(line('adopted:')).toBe('adopted:1');
      expect(line('mac-open:')).toBe('mac-open:true');
      expect(line('ipad-refused:')).toBe('ipad-refused:409:DOCUMENT_LOCKED:This Mac');
      expect(line('ipad-reopen:')).toBe('ipad-reopen:1#00FF00,2#FFFF00');
      expect(line('library:')).toBe('library:1');
      expect(line('ipad-edit:')).toBe('ipad-edit:200');
      expect(line('edited:')).toBe('edited:false:2:Edited on the iPad.');
    },
    TIMEOUT,
  );
});
