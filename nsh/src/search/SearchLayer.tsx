import { computed, View } from 'nsh';
import type { PageLayerProps } from '../reader/types';
import { compactY } from '../translation/compaction';
import { searchOpen } from '../session';
import { searchFor, type SearchBox } from './state';

/** How far a highlight reaches past its text, in page points. */
const PADDING_PT = 1.5;

const matchStyle = {
  backgroundColor: 'rgba(255,210,0,0.3)',
  borderRadius: 3,
} as const;

const currentStyle = {
  backgroundColor: 'rgba(255,170,0,0.45)',
  borderWidth: 1.5,
  borderColor: 'rgba(220,135,0,0.95)',
  borderRadius: 4,
} as const;

function Highlight(props: {
  box: () => SearchBox;
  /** The box's top as shown: below Optimize Paragraph Gaps' cuts. */
  y: () => number;
  scale: () => number;
  current: boolean;
}) {
  const pad = () => PADDING_PT * props.scale();
  return (
    <View
      testID={props.current ? 'search-current' : 'search-match'}
      style={{
        position: 'absolute',
        pointerEvents: 'none',
        left: props.box().x * props.scale() - pad(),
        top: props.y() * props.scale() - pad(),
        width: props.box().w * props.scale() + 2 * pad(),
        height: props.box().h * props.scale() + 2 * pad(),
        ...(props.current ? currentStyle : matchStyle),
      }}
    />
  );
}

/** The search's matches on this page while the search bar is open, the
 * current match stronger and drawn last. */
export function SearchLayer(props: PageLayerProps) {
  const search = () => searchFor(props.page().docId);
  const current = computed(() => search().hits()[search().index()] ?? null);
  const boxes = computed(() => {
    if (!searchOpen()) return [];
    const hits = search().byPage().get(props.page().index) ?? [];
    const ordered = [
      ...hits.filter((hit) => hit !== current()),
      ...hits.filter((hit) => hit === current()),
    ];
    return ordered.flatMap((hit) =>
      hit.rects.map((box, line) => ({
        key: `${hits.indexOf(hit)}:${line}:${hit === current() ? 'current' : 'match'}`,
        box,
        current: hit === current(),
      })),
    );
  });
  return (
    <View
      style={{ pointerEvents: 'none', position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }}
    >
      <Each of={boxes()} key={(item) => item.key}>
        {(item) => (
          <Highlight
            box={() => item().box}
            y={() => compactY(props.page(), item().box.y)}
            scale={() => props.page().scale}
            current={item().current}
          />
        )}
      </Each>
    </View>
  );
}
