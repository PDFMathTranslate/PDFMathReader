import {
  colorScheme,
  computed,
  effect,
  Image,
  keymap,
  pixelRatio,
  resource,
  Scroll,
  signal,
  Text,
  untracked,
  View,
  windowSize,
} from 'nsh';
import { Pdf } from 'pdf-native';
import type { EngineId } from '../backend';
import type { PageGeometry } from '../reader/types';
import { currentDocument, currentPage, toolbarHeight } from '../session';
import { PopUp } from '../settings/controls';
import { colors } from '../shell/theme';
import {
  closeCompare,
  type CompareLane,
  compareDefaultService,
  compareKernelReady,
  compareKernels,
  compareLeft,
  compareOpen,
  compareRight,
  compareServiceOptions,
} from './compare';
import { MathPageLayer } from './MathPageLayer';
import { setCurrentPage } from './scheduler';
import { engineLabel, tr } from './strings';
import { TranslationLayer } from './TranslationLayer';

/** Electron's `TranslationCompare.vue` metrics. */
const PADDING = 24;
const GAP = 16;
const ROW_GAP = 18;
const MAX_COLUMN = 920;
const HEADER = 52;
const RENDER_STEP = 256;

const palette = () =>
  colorScheme() === 'dark'
    ? { backdrop: '#1c1c1e', header: 'rgba(40,40,43,0.94)', text: '#f5f5f7', edge: '#3a3a3c' }
    : { backdrop: '#e9e9ec', header: 'rgba(247,247,249,0.94)', text: '#1d1d1f', edge: '#d2d2d7' };

function kernelItems() {
  return compareKernels.map((id) => ({
    value: id,
    title: compareKernelReady(id) ? engineLabel(id) : `${engineLabel(id)} — ${tr('notInstalled')}`,
    disabled: !compareKernelReady(id),
  }));
}

/** A side's kernel and service pickers. Once the side compares, a change applies at once;
 * the empty right side's draft applies with Translate (`CompareSideControls.vue`). */
function SideControls(props: {
  side: 'left' | 'right';
  draft: () => CompareLane;
  setDraft: (lane: CompareLane) => void;
}) {
  const services = () => compareServiceOptions(props.draft().engine);
  return (
    <View class="flex-row items-center" style={{ gap: 8 }}>
      <PopUp
        testID={`compare-${props.side}-kernel`}
        label={tr('kernel')}
        width={150}
        items={kernelItems()}
        value={props.draft().engine}
        onChange={(engine) =>
          props.setDraft({
            engine: engine as EngineId,
            service: compareDefaultService(engine as EngineId),
          })
        }
      />
      <If
        when={services()?.length}
        else={
          <Text style={{ fontSize: 12, color: colors.secondary }}>
            {services() ? tr('noServices') : tr('loadingServices')}
          </Text>
        }
      >
        <PopUp
          testID={`compare-${props.side}-service`}
          label={tr('service')}
          width={190}
          items={services() ?? []}
          value={props.draft().service}
          onChange={(service) => props.setDraft({ ...props.draft(), service })}
        />
      </If>
    </View>
  );
}

/** Electron's `suggestedKernel` for the empty right side: a ready kernel other than the left
 * one, else the left kernel with another of its services. */
function suggestedLane(): CompareLane {
  const left = compareLeft();
  const other = compareKernels.find((id) => id !== left?.engine && compareKernelReady(id));
  if (other) return { engine: other, service: compareDefaultService(other) };
  const engine = left?.engine ?? 'pdf_inspector';
  const service =
    compareServiceOptions(engine)?.find((option) => option.value !== left?.service)?.value ??
    compareDefaultService(engine);
  return { engine, service };
}

/** One page of one side: the page image with that side's translation over it. Pages away
 * from the view draw only their paper. */
function ComparePage(props: {
  page: () => PageGeometry;
  lane: () => CompareLane | null;
  near: () => boolean;
  side: 'left' | 'right';
}) {
  const width = () => props.page().widthPt * props.page().scale;
  const height = () => props.page().heightPt * props.page().scale;
  const image = resource(
    () =>
      props.near()
        ? {
            id: props.page().docId,
            index: props.page().index,
            pixels: Math.ceil((width() * pixelRatio()) / RENDER_STEP) * RENDER_STEP,
          }
        : null,
    (request) => Pdf.renderPage(request.id, request.index, request.pixels),
  );
  return (
    <View
      testID={`compare-${props.side}-page-${props.page().index + 1}`}
      style={{
        width: width(),
        height: height(),
        backgroundColor: '#ffffff',
        boxShadow: '0 1px 6px rgba(0,0,0,0.16)',
        overflow: 'hidden',
      }}
    >
      <If when={image()}>
        {(src) => <Image src={src()} style={{ width: width(), height: height() }} />}
      </If>
      <If when={props.near() && props.lane()}>
        <MathPageLayer page={props.page} lane={props.lane} />
        <TranslationLayer page={props.page} lane={props.lane} />
      </If>
    </View>
  );
}

/** Translation › Compare…: Electron's experimental Compare Translations. The document twice,
 * side by side, page by page: the left side starts on the reader's kernel and service, the
 * right on one chosen in its picker. Each side translates on its own (its own jobs, keyed by
 * its kernel and service) without changing the reader's settings. Esc or Close leaves. As
 * Electron's `.translation-compare` it covers the reader and its sidebar, under the toolbar, which
 * stays usable: its header band reaches up under the toolbar, the two columns centred below it.
 * Mount it in the reader, under the toolbar. */
export function CompareView() {
  return (
    <If when={compareOpen() ? currentDocument() : null}>
      {(doc) => {
        const offset = signal(0);
        const columnWidth = computed(() =>
          Math.max(
            120,
            Math.min(MAX_COLUMN, Math.floor((windowSize().width - PADDING * 2 - GAP) / 2)),
          ),
        );
        const rows = computed(() => {
          let top = PADDING;
          return doc().pages.map((size, index) => {
            const scale = columnWidth() / size.width;
            const row = { index, top, height: size.height * scale, scale };
            top += row.height + ROW_GAP;
            return row;
          });
        });
        const viewport = () => windowSize().height - toolbarHeight() - HEADER;
        /** Where each row's two pages start: the pair centred in the window, as Electron's
         * `.compare-row` centres them. */
        const rowLeft = () => Math.max(PADDING, (windowSize().width - 2 * columnWidth() - GAP) / 2);
        const pickerHeight = signal(0);
        const near = (index: number) => {
          const row = rows()[index];
          if (!row) return false;
          return (
            row.top + row.height > offset() - viewport() && row.top < offset() + 2 * viewport()
          );
        };
        const focus = computed(() => {
          const center = offset() + viewport() / 2;
          let best = 0;
          for (const row of rows())
            if (
              Math.abs(row.top + row.height / 2 - center) <
              Math.abs(rows()[best].top + rows()[best].height / 2 - center)
            )
              best = row.index;
          return best;
        });
        let reported = -1;
        const report = () => {
          const index = focus();
          if (index !== reported) setCurrentPage((reported = index));
        };
        const initial = untracked(() => rows()[Math.min(currentPage(), rows().length - 1)]);
        offset.set(Math.max(0, initial.top - PADDING));
        queueMicrotask(report);
        const draft = signal<CompareLane>(untracked(suggestedLane));
        const leftDraft = () => compareLeft()!;
        const close = () => {
          setCurrentPage(untracked(currentPage));
          closeCompare();
        };
        effect(() => keymap.bind('escape', close, { when: 'always' }));
        const geometry = (index: number): PageGeometry => ({
          docId: doc().id,
          index,
          widthPt: doc().pages[index].width,
          heightPt: doc().pages[index].height,
          scale: rows()[index].scale,
        });
        return (
          <View
            testID="translation-compare"
            accessibilityLabel={tr('compareTitle')}
            class="absolute inset-0"
            style={{ backgroundColor: palette().backdrop }}
          >
            <View class="flex-1">
              <View
                class="flex-row items-center justify-center"
                style={{
                  height: toolbarHeight() + HEADER,
                  paddingTop: toolbarHeight(),
                  paddingHorizontal: PADDING,
                  gap: GAP,
                  backgroundColor: palette().header,
                  borderBottomWidth: 1,
                  borderColor: palette().edge,
                }}
              >
                <View style={{ width: columnWidth() }}>
                  <SideControls
                    side="left"
                    draft={leftDraft}
                    setDraft={(lane) => compareLeft.set(lane)}
                  />
                </View>
                <View
                  class="flex-row items-center justify-between"
                  style={{ width: columnWidth() }}
                >
                  <If
                    when={compareRight()}
                    else={
                      <Text style={{ fontSize: 13, color: colors.secondary }}>
                        {tr('compareChoose')}
                      </Text>
                    }
                  >
                    {(right) => (
                      <SideControls
                        side="right"
                        draft={right}
                        setDraft={(lane) => compareRight.set(lane)}
                      />
                    )}
                  </If>
                  <View
                    testID="compare-close"
                    role="button"
                    accessibilityLabel={tr('close')}
                    onPress={close}
                    class="items-center justify-center rounded-md corner-squircle px-3"
                    style={{ height: 26 }}
                    hoverStyle={{ backgroundColor: 'rgba(0,0,0,0.06)' }}
                  >
                    <Text style={{ fontSize: 13, color: palette().text }}>{tr('close')}</Text>
                  </View>
                </View>
              </View>
              <Scroll
                testID="compare-scroll"
                class="flex-1"
                contentOffset={{ y: untracked(offset) }}
                scrollEventThrottle={50}
                onScroll={(event) => {
                  offset.set(event.offset.y);
                  report();
                }}
              >
                <View
                  style={{
                    height: (rows().at(-1)?.top ?? 0) + (rows().at(-1)?.height ?? 0) + PADDING,
                  }}
                >
                  <Each of={rows()} key="index">
                    {(row) => (
                      <View
                        class="absolute flex-row"
                        style={{ left: rowLeft(), top: row().top, gap: GAP }}
                      >
                        <ComparePage
                          side="left"
                          page={() => geometry(row().index)}
                          lane={compareLeft}
                          near={() => near(row().index)}
                        />
                        <ComparePage
                          side="right"
                          page={() => geometry(row().index)}
                          lane={compareRight}
                          near={() => near(row().index)}
                        />
                      </View>
                    )}
                  </Each>
                </View>
              </Scroll>
              <If when={!compareRight()}>
                <View
                  testID="compare-picker"
                  onLayout={(event) => pickerHeight.set(event.bounds.size.height)}
                  class="absolute"
                  style={{
                    left: rowLeft() + columnWidth() + GAP + Math.max(0, (columnWidth() - 340) / 2),
                    top:
                      toolbarHeight() +
                      HEADER +
                      Math.max(
                        24,
                        (windowSize().height - toolbarHeight() - HEADER - pickerHeight()) / 2,
                      ),
                    width: Math.min(340, columnWidth()),
                    gap: 12,
                    padding: 20,
                    borderRadius: 14,
                    borderCurve: 'continuous',
                    borderWidth: 1,
                    borderColor: palette().edge,
                    backgroundColor: palette().header,
                    boxShadow: '0 12px 40px rgba(0,0,0,0.18)',
                  }}
                >
                  <Text style={{ fontSize: 15, fontWeight: '600', color: palette().text }}>
                    {tr('compareChoose')}
                  </Text>
                  <Text style={{ fontSize: 12, color: colors.secondary }}>
                    {tr('compareChooseHint')}
                  </Text>
                  <SideControls side="right" draft={draft} setDraft={(lane) => draft.set(lane)} />
                  <View
                    testID="compare-start"
                    role="button"
                    accessibilityLabel={tr('compareStart')}
                    accessibilityState={{
                      disabled:
                        !compareKernelReady(draft().engine) ||
                        !compareServiceOptions(draft().engine)?.some(
                          (option) => option.value === draft().service,
                        ),
                    }}
                    onPress={() => {
                      const lane = untracked(draft);
                      if (
                        compareKernelReady(lane.engine) &&
                        compareServiceOptions(lane.engine)?.some(
                          (option) => option.value === lane.service,
                        )
                      )
                        compareRight.set(lane);
                    }}
                    class="items-center justify-center rounded-lg corner-squircle"
                    style={{ height: 30, backgroundColor: colors.accent }}
                  >
                    <Text style={{ fontSize: 13, fontWeight: '600', color: '#ffffff' }}>
                      {tr('compareStart')}
                    </Text>
                  </View>
                </View>
              </If>
            </View>
          </View>
        );
      }}
    </If>
  );
}
