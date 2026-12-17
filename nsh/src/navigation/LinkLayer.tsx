import { openUrl, resource, View } from 'nsh';
import { Pdf, type PageLink } from 'pdf-native';
import { renderRevision } from '../aids/watermark';
import { compactRect } from '../translation/compaction';
import { notice } from '../session';
import { errorMessage } from '../backend';
import { pageColor } from '../reader/PageView';
import type { PageLayerProps } from '../reader/types';
import { followReference } from './history';
import { navText } from './strings';
import { pageTextLinks, type TextLink } from './text-links';

/** Electron's `.reading-links a:hover`: the accent at 12% over the link. */
const HOVER_FILL = 'rgba(0,122,255,0.12)';
const CACHED_PAGES = 64;

/** Link geometry is fixed in page points; only its projection changes with the zoom, so each
 * page's links are read once (Electron's `ReadingLinks` caches them the same way). */
const cache = new Map<string, Promise<PageLink[]>>();

function pageLinks(docId: string, index: number): Promise<PageLink[]> {
  const key = `${docId}:${index}`;
  let links = cache.get(key);
  if (!links) {
    links = Pdf.pageLinks(docId, index).catch(() => []);
    cache.set(key, links);
    if (cache.size > CACHED_PAGES) cache.delete(cache.keys().next().value as string);
  }
  return links;
}

const textCache = new Map<string, Promise<TextLink[]>>();

/** The DOIs, web addresses and arXiv identifiers in the page's text (Electron's
 * `linkifyDoiText`), read once per page. */
function textLinks(docId: string, index: number, revision: number): Promise<TextLink[]> {
  const key = `${docId}:${index}:${revision}`;
  let links = textCache.get(key);
  if (!links) {
    links = Pdf.pageText(docId, index)
      .then(pageTextLinks)
      .catch(() => []);
    textCache.set(key, links);
    if (textCache.size > CACHED_PAGES) textCache.delete(textCache.keys().next().value as string);
  }
  return links;
}

interface TextLinkBox {
  url: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The boxes of the text links that no PDF link already covers. */
function freeTextBoxes(text: TextLink[], links: PageLink[]): TextLinkBox[] {
  const covered = (box: Omit<TextLinkBox, 'url'>) =>
    links.some(
      (link) =>
        box.x < link.x + link.width &&
        box.x + box.width > link.x &&
        box.y < link.y + link.height &&
        box.y + box.height > link.y,
    );
  return text.flatMap((link) =>
    link.boxes.some(covered) ? [] : link.boxes.map((box) => ({ url: link.url, ...box })),
  );
}

/** Opens an external link in the browser, as Electron's links with `target="_blank"` do. */
async function openExternal(url: string): Promise<void> {
  try {
    await openUrl(url);
  } catch (error) {
    notice.set(errorMessage(error));
  }
}

/** The page's PDF links (Electron's `ReadingLinks`): an invisible target over each, tinted with
 * the accent while the pointer is over it. An internal link goes to its destination, which the
 * reader can be taken back from (⌘⌫); a URL opens in the browser. DOIs, web addresses and arXiv
 * identifiers written in the text become the same kind of target, opening in the browser, where
 * no PDF link covers them. */
export function LinkLayer(props: PageLayerProps) {
  const links = resource(
    () => ({ docId: props.page().docId, index: props.page().index }),
    (page) => pageLinks(page.docId, page.index),
  );
  const detected = resource(
    () => ({ docId: props.page().docId, index: props.page().index, revision: renderRevision() }),
    (page) => textLinks(page.docId, page.index, page.revision),
  );
  const textBoxes = () => freeTextBoxes(detected() ?? [], links() ?? []);
  /** A box as the page shows it, after Optimize Paragraph Gaps' cuts. */
  const shownBox = (box: { y: number; height: number }) =>
    compactRect(props.page(), { y: box.y, height: box.height });
  return (
    <>
      <Each of={links() ?? []} key={(link: PageLink) => `${link.x}:${link.y}:${link.width}`}>
        {(link) => {
          const scale = () => props.page().scale;
          const label = () =>
            link().page != null ? navText('followReference') : (link().url ?? navText('openLink'));
          return (
            <View
              role="link"
              testID={`link-${props.page().index + 1}-${Math.round(link().y)}-${Math.round(link().x)}`}
              accessibilityLabel={label()}
              tooltip={label()}
              onPress={() => {
                const target = link();
                if (target.page != null)
                  followReference({
                    page: target.page,
                    top: target.top,
                    left: target.left,
                    zoom: target.zoom,
                  });
                else if (target.url) void openExternal(target.url);
              }}
              hoverStyle={{ backgroundColor: pageColor(HOVER_FILL) }}
              class="absolute"
              style={{
                left: link().x * scale(),
                top: shownBox(link()).y * scale(),
                width: link().width * scale(),
                height: shownBox(link()).height * scale(),
                cursor: 'pointer',
              }}
            />
          );
        }}
      </Each>
      <Each of={textBoxes()} key={(box: TextLinkBox) => `${box.url}:${box.x}:${box.y}`}>
        {(box) => {
          const scale = () => props.page().scale;
          return (
            <View
              role="link"
              testID={`textlink-${props.page().index + 1}-${Math.round(box().y)}-${Math.round(box().x)}`}
              accessibilityLabel={box().url}
              tooltip={box().url}
              onPress={() => void openExternal(box().url)}
              hoverStyle={{ backgroundColor: pageColor(HOVER_FILL) }}
              class="absolute"
              style={{
                left: box().x * scale(),
                top: shownBox(box()).y * scale(),
                width: box().width * scale(),
                height: shownBox(box()).height * scale(),
                cursor: 'pointer',
              }}
            />
          );
        }}
      </Each>
    </>
  );
}
