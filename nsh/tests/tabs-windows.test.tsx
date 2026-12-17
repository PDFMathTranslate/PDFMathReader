import { describe, expect, test } from 'nsh/test';
import type { PdfInfo } from 'pdf-native';
import { parseSession } from '../src/navigation/restore';
import {
  activateWindow,
  activeTab,
  liveWindow,
  mergeAllWindows,
  moveTabToNewWindow,
  newTab,
  openWindows,
  tabs,
  windowClosed,
  windowTabs,
} from '../src/session';
import { modalSize } from '../src/shell/page-commands';

function doc(id: string): PdfInfo {
  return { id, title: id, pages: [{ width: 612, height: 792 }] };
}

const titles = (list: { document(): PdfInfo | null }[]) =>
  list.map((tab) => tab.document()?.id ?? null);

describe('windows', () => {
  test('a tab moves to a window of its own, which takes the reader when it is focused', () => {
    newTab(doc('a'));
    newTab(doc('b'));
    const moved = activeTab();
    const id = moveTabToNewWindow(moved)!;
    expect(id).toBe('window-2');
    expect(openWindows()).toEqual(['main', 'window-2']);
    expect(titles(tabs())).not.toContain('b');
    expect(windowTabs(id)!.active).toBe(moved);
    activateWindow(id);
    expect(liveWindow()).toBe(id);
    expect(titles(tabs())).toEqual(['b']);
    expect(titles(windowTabs('main')!.tabs)).toContain('a');
    activateWindow('main');
    expect(titles(tabs())).toContain('a');
    expect(windowTabs(id)!.active.document()!.id).toBe('b');
  });

  test('Merge All Windows brings every window’s tabs into the live one', () => {
    const closed = mergeAllWindows();
    expect(closed).toEqual(['window-2']);
    expect(openWindows()).toEqual(['main']);
    expect(titles(tabs()).slice(-2)).toEqual(['a', 'b']);
    expect(moveTabToNewWindow(tabs()[0])).not.toBeNull();
  });

  test('closing the live window hands the reader to another; the last keeps its tabs', () => {
    const other = openWindows()[1];
    windowClosed('main', other);
    expect(liveWindow()).toBe(other);
    expect(openWindows()).toEqual([other]);
    const kept = titles(tabs());
    windowClosed(other);
    expect(openWindows()).toEqual([]);
    expect(liveWindow()).toBe('main');
    expect(titles(tabs())).toEqual(kept);
  });
});

describe('Align Page Widths and Heights', () => {
  test('the size most pages share wins, counted to a tenth of a point; the first on a tie', () => {
    const sizes = [
      { width: 612, height: 792 },
      { width: 595.28, height: 841.89 },
      { width: 612.04, height: 792 },
    ];
    expect(modalSize(sizes, 'width')).toBe(612);
    expect(modalSize(sizes, 'height')).toBe(792);
    expect(modalSize([sizes[1], sizes[0]], 'width')).toBe(595.28);
    expect(modalSize([], 'width')).toBeNull();
  });
});

describe('saved windows', () => {
  test('each window keeps its documents; empty and unreadable ones are dropped', () => {
    const view = { page: 2, offsetX: 0, offsetY: 0.1 };
    const session = parseSession(
      JSON.stringify({
        documents: [{ id: 'a', view }],
        active: 0,
        sidebar: false,
        windows: [
          {
            documents: [
              { id: 'b', view },
              { id: 'c', view },
            ],
            active: 1,
          },
          { documents: [{ view }], active: 0 },
          7,
        ],
      }),
    );
    expect(session.documents.map((entry) => entry.id)).toEqual(['a']);
    expect(session.windows).toHaveLength(1);
    expect(session.windows[0].documents.map((entry) => entry.id)).toEqual(['b', 'c']);
    expect(session.windows[0].active).toBe(1);
    expect(parseSession(JSON.stringify({ documents: [] })).windows).toEqual([]);
  });
});
