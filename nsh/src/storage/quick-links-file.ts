/** Electron's quick-links files (`electron/main/services/quick-links.mjs`): a JSON list per
 * document, pages from 1. No imports, so `tests/node/quick-links-roundtrip.mjs` checks it against
 * Electron's store. */

export type SavedQuickLink = Record<string, unknown> & { id: string };

/** The links of a file, as they are in it. Throws on a damaged one, which must stay as it is. */
export function parseQuickLinksFile(text: string | null): SavedQuickLink[] {
  if (text === null) return [];
  const links = JSON.parse(text) as unknown;
  if (!Array.isArray(links) || links.some((link) => typeof link?.id !== 'string'))
    throw new Error('The saved quick links are damaged.');
  return links as SavedQuickLink[];
}

/** The file's links with the changes from `before` to `after` made in them, by id: what the other
 * app added or changed meanwhile, and the fields only it knows, stay. */
export function mergeQuickLinks(
  file: readonly SavedQuickLink[],
  before: readonly { id: string }[],
  after: readonly { id: string }[],
): SavedQuickLink[] {
  const old = new Map(before.map((link) => [link.id, JSON.stringify(link)]));
  const next = new Map(after.map((link) => [link.id, link]));
  const present = new Set(file.map((link) => link.id));
  return [
    ...file
      .filter((link) => next.has(link.id) || !old.has(link.id))
      .map((link) => {
        const changed = next.get(link.id);
        return changed && JSON.stringify(changed) !== old.get(link.id)
          ? { ...link, ...changed }
          : link;
      }),
    ...after
      .filter((link) => !present.has(link.id) && JSON.stringify(link) !== old.get(link.id))
      .map((link) => ({ ...link })),
  ];
}
