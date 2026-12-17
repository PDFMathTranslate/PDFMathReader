import { Image, View } from 'nsh';
import linkIcon from '../../assets/symbols/link@2x.png';
import type { PageLayerProps } from '../reader/types';
import { compactY } from '../translation/compaction';
import { anchorBox, followQuickLink, quickLinkButtons, type QuickLinkButton } from './quick-links';
import { navText } from './strings';

/** Electron's `.paragraph-quick-link` size, and how far stacked buttons of one paragraph sit
 * apart, in view points. */
const SIZE = 34;
const STACK = 38;
const GAP = 8;

/** Electron's `quick-link-layer`: a link button at the right of each paragraph a quick link joins
 * on this page; pressing it shows the paragraph at the link's other end. */
export function QuickLinkLayer(props: PageLayerProps) {
  const buttons = () => quickLinkButtons(props.page().docId, props.page().index);
  return (
    <Each of={buttons()} key={(button: QuickLinkButton) => button.id}>
      {(button) => {
        const page = () => props.page();
        const stacked = () => {
          const list = buttons();
          const index = list.findIndex((other) => other.id === button().id);
          return list
            .slice(0, Math.max(0, index))
            .filter((other) => other.anchor.box.y === button().anchor.box.y).length;
        };
        const left = () => {
          const box = anchorBox(page().docId, button().anchor);
          const scale = page().scale;
          const right = page().widthPt * (1 - (page().crop?.right ?? 0)) * scale;
          const start = page().widthPt * (page().crop?.left ?? 0) * scale;
          const limit = Math.max(start, right - SIZE - GAP);
          return Math.max(start, Math.min(limit, (box.x + box.width) * scale + GAP));
        };
        const label = () =>
          navText(
            button().side === 'origin' ? 'returnToSearchResult' : 'returnToOriginalParagraph',
          );
        return (
          <View
            testID={`quick-link-${page().index + 1}-${button().side}`}
            role="button"
            accessibilityLabel={label()}
            tooltip={label()}
            onPress={() => followQuickLink(button())}
            class="absolute items-center justify-center"
            hoverStyle={{ backgroundColor: '#e7e7e7' }}
            style={{
              left: left(),
              top:
                compactY(page(), anchorBox(page().docId, button().anchor).y) * page().scale +
                stacked() * STACK,
              width: SIZE,
              height: SIZE,
              borderRadius: 11,
              backgroundColor: '#f0f0f0',
              boxShadow: '0 1px 2px #0000000a, 0 3px 8px #0000000d',
              borderWidth: 1,
              borderColor: '#00000008',
              cursor: 'pointer',
            }}
          >
            <Image src={linkIcon} style={{ width: 20, height: 20, tintColor: '#575757' }} />
          </View>
        );
      }}
    </Each>
  );
}
