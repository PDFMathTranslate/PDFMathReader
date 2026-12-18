import {
  colorScheme,
  Image,
  keymap,
  pixelRatio,
  resource,
  signal,
  Text,
  untracked,
  View,
  type ViewRef,
  windowSize,
} from 'nsh';
import { Dialog } from 'nsh/base';
import { Pdf } from 'pdf-native';
import { renderRevision } from '../aids/watermark';
import { navText } from '../navigation/strings';
import { applyCrop, currentDocument, currentPage, pageCrop } from '../session';
import { CROP_MAX, NO_CROP, normalizeCrop, type PageCrop } from './crop-geometry';
import { cropDialogOpen } from './crop';
import { holdArrowKeys } from '../shell/focus-group';

/** Electron's `.crop-selection` outline and handle colour. */
const CROP_BLUE = '#1683ff';
const HANDLE = 24;
type Edge = keyof PageCrop;
const OPPOSITE: Record<Edge, Edge> = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };

/** Electron's crop dialog colours: light `#f5f5f7` on `#1d1d1f`, dark `#2c2c2e` on `#f5f5f7`. */
const palette = () =>
  colorScheme() === 'dark'
    ? { card: '#2c2c2e', text: '#f5f5f7', edge: 'rgba(255,255,255,0.08)', control: '#3a3a3c' }
    : { card: '#f5f5f7', text: '#1d1d1f', edge: 'rgba(0,0,0,0.08)', control: '#ffffff' };

function DialogButton(props: {
  testID: string;
  label: string;
  onPress: () => void;
  prominent?: boolean;
  disabled?: boolean;
}) {
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: !!props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      class="items-center justify-center"
      hoverStyle={{ opacity: 0.88 }}
      style={{
        minHeight: 28,
        minWidth: 72,
        paddingHorizontal: 14,
        borderRadius: 7,
        borderCurve: 'continuous',
        borderWidth: props.prominent ? 0 : 1,
        borderColor: palette().edge,
        backgroundColor: props.prominent ? CROP_BLUE : palette().control,
        opacity: props.disabled ? 0.45 : 1,
      }}
    >
      <Text
        style={{
          fontSize: 13,
          fontWeight: props.prominent ? '600' : '400',
          color: props.prominent ? '#ffffff' : palette().text,
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

/** View › Page Crop › Adjust Crop…, as Electron's `CropDialog`: the current page with the crop
 * drawn over it, its four edges dragged to change it (each axis keeps at least a fifth of the
 * page), then applied to every page of the document. Reset clears the draft; Cancel and Escape
 * leave the crop as it was. */
export function CropDialog() {
  const close = () => cropDialogOpen.set(false);
  return (
    <If when={cropDialogOpen() ? currentDocument() : null}>
      {(doc) => {
        const index = untracked(currentPage);
        const size = doc().pages[index] ?? { width: 612, height: 792 };
        const draft = signal<PageCrop>(untracked(pageCrop));
        const image = resource(
          () => ({ id: doc().id, index, revision: renderRevision() }),
          (page) =>
            Pdf.renderPage(page.id, page.index, Math.ceil((600 * pixelRatio()) / 256) * 256),
        );
        const cardWidth = () => Math.min(620, windowSize().width - 40);
        const stageHeight = () => Math.max(180, Math.min(0.58 * windowSize().height, 580));
        const preview = () => {
          const room = { width: cardWidth() - 48 - 28, height: stageHeight() - 28 };
          const scale = Math.min(room.width / size.width, room.height / size.height);
          return { width: size.width * scale, height: size.height * scale };
        };
        let grab: { edge: Edge; x: number; y: number; value: number } | null = null;
        const handles: Partial<Record<Edge, ViewRef>> = {};
        const drag = (edge: Edge) => ({
          onStartShouldSetResponder: () => true,
          onResponderTerminationRequest: () => false,
          onResponderGrant: (event: { pageX: number; pageY: number }) => {
            grab = { edge, x: event.pageX, y: event.pageY, value: untracked(draft)[edge] };
            handles[edge]?.focus();
          },
          onResponderMove: (event: { pageX: number; pageY: number }) => {
            if (!grab) return;
            const box = untracked(preview);
            const sign = grab.edge === 'left' || grab.edge === 'top' ? 1 : -1;
            const delta =
              grab.edge === 'left' || grab.edge === 'right'
                ? (event.pageX - grab.x) / box.width
                : (event.pageY - grab.y) / box.height;
            const crop = untracked(draft);
            const limit = CROP_MAX - crop[OPPOSITE[grab.edge]];
            const value = Math.max(0, Math.min(limit, grab.value + sign * delta));
            draft.set({ ...crop, [grab.edge]: Math.round(value * 1000) / 1000 });
          },
          onResponderRelease: () => (grab = null),
        });
        /** Electron's `key`: the arrows move a focused edge by 1 % of the page, 5 % with Shift,
         * ← and ↑ toward the left and top, → and ↓ toward the right and bottom. */
        const nudge = (edge: Edge, direction: 1 | -1, large: boolean) => {
          const crop = untracked(draft);
          const sign = edge === 'right' || edge === 'bottom' ? -1 : 1;
          const limit = CROP_MAX - crop[OPPOSITE[edge]];
          const value = crop[edge] + direction * sign * (large ? 0.05 : 0.01);
          draft.set({
            ...crop,
            [edge]: Math.round(Math.max(0, Math.min(limit, value)) * 1000) / 1000,
          });
        };
        const edgeKeys = (edge: Edge) => {
          let unbind: (() => void) | undefined;
          const moves = { left: -1, up: -1, right: 1, down: 1 } as const;
          return {
            onFocus: () => {
              unbind?.();
              const release = holdArrowKeys();
              const unbindKeys = keymap.bind(
                Object.fromEntries(
                  Object.entries(moves).flatMap(([key, direction]) => [
                    [key, () => nudge(edge, direction, false)],
                    [`shift+${key}`, () => nudge(edge, direction, true)],
                  ]),
                ),
                { when: 'always' },
              );
              unbind = () => {
                unbindKeys();
                release();
              };
            },
            onBlur: () => {
              unbind?.();
              unbind = undefined;
            },
          };
        };
        const handle = (edge: Edge) => {
          const across = edge === 'left' || edge === 'right';
          const box = () => preview();
          const selection = () => draft();
          const place = () => {
            const crop = selection();
            const left = crop.left * box().width;
            const right = (1 - crop.right) * box().width;
            const top = crop.top * box().height;
            const bottom = (1 - crop.bottom) * box().height;
            return across
              ? {
                  left: (edge === 'left' ? left : right) - HANDLE / 2,
                  top,
                  width: HANDLE,
                  height: bottom - top,
                }
              : {
                  left: left + HANDLE / 2,
                  top: (edge === 'top' ? top : bottom) - HANDLE / 2,
                  width: Math.max(0, right - left - HANDLE),
                  height: HANDLE,
                };
          };
          return (
            <View
              testID={`crop-handle-${edge}`}
              role="adjustable"
              focusable
              ref={(view: ViewRef) => (handles[edge] = view)}
              {...edgeKeys(edge)}
              accessibilityLabel={navText(edge)}
              accessibilityValue={{
                min: 0,
                max: Math.round((CROP_MAX - selection()[OPPOSITE[edge]]) * 100),
                now: Math.round(selection()[edge] * 100),
                text: `${Math.round(selection()[edge] * 100)}%`,
              }}
              class="absolute items-center justify-center"
              style={{ ...place(), cursor: across ? 'ew-resize' : 'ns-resize' }}
              {...drag(edge)}
            >
              <View
                style={{
                  width: across ? 7 : 30,
                  height: across ? 30 : 7,
                  borderRadius: 5,
                  borderCurve: 'continuous',
                  borderWidth: 2,
                  borderColor: CROP_BLUE,
                  backgroundColor: '#ffffff',
                  boxShadow: '0 1px 4px rgba(0,0,0,0.27)',
                }}
              />
            </View>
          );
        };
        /** The dimmed parts of the page outside the crop (Electron's 999-point box shadow). */
        const shade = () => {
          const crop = draft();
          const { width, height } = preview();
          const top = crop.top * height;
          const bottom = (1 - crop.bottom) * height;
          return [
            { left: 0, top: 0, width, height: top },
            { left: 0, top: bottom, width, height: height - bottom },
            { left: 0, top, width: crop.left * width, height: bottom - top },
            {
              left: (1 - crop.right) * width,
              top,
              width: crop.right * width,
              height: bottom - top,
            },
          ];
        };
        return (
          <Dialog
            open
            animation="none"
            onOpenChange={({ open }) => !open && close()}
            accessibilityLabel={navText('adjustCropTitle')}
            backdropStyle={{ backgroundColor: 'rgba(0,0,0,0.4)' }}
            style={{
              position: 'absolute',
              left: (windowSize().width - cardWidth()) / 2,
              top: Math.max(20, (windowSize().height - stageHeight() - 160) / 2),
              width: cardWidth(),
              backgroundColor: 'transparent',
            }}
          >
            <View
              testID="crop-dialog"
              style={{
                paddingHorizontal: 24,
                paddingVertical: 22,
                borderRadius: 20,
                borderCurve: 'continuous',
                borderWidth: 1,
                borderColor: palette().edge,
                backgroundColor: palette().card,
                boxShadow: '0 24px 72px rgba(0,0,0,0.27), 0 4px 16px rgba(0,0,0,0.13)',
              }}
            >
              <Text
                role="header"
                style={{ fontSize: 15, fontWeight: '600', color: palette().text }}
              >
                {navText('adjustCropTitle')}
              </Text>
              <Text style={{ marginTop: 5, fontSize: 13, color: palette().text, opacity: 0.72 }}>
                {navText('cropHint')}
              </Text>
              <View
                class="items-center justify-center"
                style={{
                  marginVertical: 18,
                  padding: 14,
                  height: stageHeight(),
                  overflow: 'hidden',
                  borderRadius: 10,
                  borderCurve: 'continuous',
                  backgroundColor: 'rgba(119,119,119,0.13)',
                }}
              >
                <View
                  testID="crop-preview"
                  style={{
                    width: preview().width,
                    height: preview().height,
                    backgroundColor: '#ffffff',
                    boxShadow: '0 2px 10px rgba(0,0,0,0.2)',
                  }}
                >
                  <If when={image()}>
                    {(src) => (
                      <Image
                        src={src()}
                        fadeDuration={0}
                        class="absolute inset-0"
                        style={{ width: preview().width, height: preview().height }}
                      />
                    )}
                  </If>
                  <If when={!image() || image.error()}>
                    <View
                      role="status"
                      class="absolute inset-0 items-center justify-center"
                      style={{ backgroundColor: 'rgba(255,255,255,0.94)' }}
                    >
                      <Text style={{ fontSize: 13, color: '#333333' }}>
                        {image.error() ? navText('previewFailed') : navText('loadingPage')}
                      </Text>
                    </View>
                  </If>
                  <If when={!image.error()}>
                    {shade().map((part) => (
                      <View
                        class="absolute"
                        style={{
                          ...part,
                          backgroundColor: 'rgba(0,0,0,0.53)',
                          pointerEvents: 'none',
                        }}
                      />
                    ))}
                    <View
                      testID="crop-selection"
                      class="absolute"
                      style={{
                        pointerEvents: 'none',
                        left: draft().left * preview().width,
                        top: draft().top * preview().height,
                        width: (1 - draft().left - draft().right) * preview().width,
                        height: (1 - draft().top - draft().bottom) * preview().height,
                        borderWidth: 2,
                        borderColor: CROP_BLUE,
                      }}
                    />
                    {handle('left')}
                    {handle('right')}
                    {handle('top')}
                    {handle('bottom')}
                  </If>
                </View>
              </View>
              <View class="flex-row items-center justify-between" style={{ gap: 8 }}>
                <DialogButton
                  testID="crop-reset"
                  label={navText('reset')}
                  onPress={() => draft.set(NO_CROP)}
                />
                <View class="flex-row items-center" style={{ gap: 8 }}>
                  <DialogButton testID="crop-cancel" label={navText('cancel')} onPress={close} />
                  <DialogButton
                    testID="crop-apply"
                    label={navText('apply')}
                    prominent
                    disabled={!image() || !!image.error()}
                    onPress={() => {
                      applyCrop(normalizeCrop(untracked(draft)));
                      close();
                    }}
                  />
                </View>
              </View>
            </View>
          </Dialog>
        );
      }}
    </If>
  );
}
