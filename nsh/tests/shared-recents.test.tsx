import { expect, test } from 'nsh/test';
import { createRecents } from '../src/storage/recents';

function access(initial: string | null = null) {
  let text = initial;
  return {
    read: async () => text,
    write: async (next: string) => {
      text = next;
    },
    modified: async () => (text === null ? null : 1),
    value: () => text,
  };
}

const view = (page: number) => ({
  page,
  offsetX: 0,
  offsetY: 0,
  zoom: 1,
  fit: 'width' as const,
  direction: 'vertical' as const,
  columns: 1 as const,
  sidebar: true,
  showTranslations: false,
});

test('an Electron recent entry is listed and its position is preserved', async () => {
  const file = access(
    JSON.stringify([
      { id: 'electron-id', path: '/tmp/electron.pdf', pinned: false, view: view(4) },
    ]),
  );
  const recents = createRecents(file);
  expect((await recents.list())[0].view?.page).toBe(4);
  await recents.setView('electron-id', view(7));
  expect(
    JSON.parse(file.value()!).find((entry: { id: string }) => entry.id === 'electron-id').view.page,
  ).toBe(7);
});

test('opening a path creates a UUID recent entry', async () => {
  const file = access();
  const recents = createRecents(file);
  const entry = await recents.remember('/tmp/opened.pdf');
  expect(entry.id).toBeTruthy();
  expect(entry.id).not.toBe('');
});

test('a saved view survives a reload', async () => {
  const file = access();
  const first = createRecents(file);
  const entry = await first.remember('/tmp/relaunch.pdf');
  await first.setView(entry.id, view(5));
  expect((await createRecents(file).list())[0].view?.page).toBe(5);
});

test('pin and remove affect the shared entry', async () => {
  const file = access();
  const recents = createRecents(file);
  const entry = await recents.remember('/tmp/shared.pdf');
  await recents.setPinned(entry.id, true);
  expect((await recents.list())[0].pinned).toBe(true);
  await recents.remove(entry.id);
  expect((await recents.list()).length).toBe(0);
});

test('path-less library documents are not written to recents', async () => {
  const file = access();
  const recents = createRecents(file);
  expect(await recents.list()).toEqual([]);
  expect(file.value()).toBe(null);
});
