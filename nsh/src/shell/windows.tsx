import { effect, Image, type JSX, pixelRatio, resource, Scroll, Text, untracked, View } from 'nsh';
import { currentWindow, focusedWindow, isAvailable, Window, type WindowOptions } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import {
  opensWindows,
  refreshSystemAccentColor,
  refreshSystemAccessibility,
} from '../aids/display';
import { renderRevision } from '../aids/watermark';
import { navText } from '../navigation/strings';
import {
  activateWindow,
  addWindow,
  fullScreen,
  liveWindow,
  mergeAllWindows,
  moveTabToNewWindow,
  newTab,
  openFromLibrary,
  openWindows,
  setWindowControls,
  type Tab,
  windowClosed,
  windowTabs,
} from '../session';
import { windowFill, windowMaterial } from '../ui-glass';
import { tabText } from '../tabs/strings';
import { changeTabs } from './motion';
import { t } from './strings';
import { colors, solid } from './theme';
import { documentTitle } from './Toolbar';

/** What every document window opens with, the main one included: Electron's size and hidden
 * title bar with the traffic lights inset (`window-controller.mjs`: 1200 × 850, at least
 * 720 × 500), centered on the display as a `BrowserWindow` without a position opens, and at that
 * size at every launch: Electron keeps no window bounds. */
export const DOCUMENT_WINDOW: Omit<WindowOptions, 'id'> = {
  defaultSize: { width: 1200, height: 850 },
  defaultPosition: 'center',
  minSize: { width: 720, height: 500 },
  backdrop: 'sidebar',
};

/** How far down and right a tab moved to a window of its own opens from the window it left, as
 * Electron's `CASCADE_OFFSET` (`tab-groups.mjs`). */
const CASCADE_OFFSET = 28;

/** The title a window shows in the Window menu and the window switcher: its shown tab's document,
 * else the app's name. */
export function windowTitle(id: string): string {
  const doc = windowTabs(id)?.active.document();
  return doc ? documentTitle(doc.title) : 'PDFMathReader';
}

let content: (() => JSX.Element) | null = null;

/** The live window's content (the app's toolbar, reader and panels), which `App.tsx` registers. */
export function setWindowContent(render: () => JSX.Element): void {
  content = render;
}

/** A window's content: the app while it is the live window, else a still preview of its shown
 * tab. A window `Window.open` opened titles itself after its shown tab here (the main window's
 * title is its `<Window>` prop). */
export function WindowContent(props: { id: string }) {
  if (isAvailable) {
    const win = currentWindow();
    if (props.id !== 'main') effect(() => win.set({ title: windowTitle(props.id) }));
    effect(() => {
      if (liveWindow() === props.id) fullScreen.set(win.state()?.mode === 'fullScreen');
    });
  }
  return (
    <If when={liveWindow() === props.id} else={<ParkedWindow id={props.id} />}>
      {content ? content() : null}
    </If>
  );
}

/** A document window took the keyboard focus: it becomes the live one. */
export function windowFocused(id: string, focused: boolean): void {
  if (focused) {
    refreshSystemAccentColor();
    refreshSystemAccessibility();
  }
  if (focused && untracked(openWindows).includes(id)) activateWindow(id);
}

function openDocumentWindow(id: string, from?: string): void {
  if (!isAvailable) return;
  const source = from ? Window.get(from)?.state() : null;
  try {
    const ref = Window.open(() => <WindowContent id={id} />, {
      id,
      ...DOCUMENT_WINDOW,
      ...(source
        ? {
            defaultSize: {
              width: source.contentBounds.size.width,
              height: source.contentBounds.size.height,
            },
            defaultPosition: {
              x: source.bounds.origin.x + CASCADE_OFFSET,
              y: source.bounds.origin.y + CASCADE_OFFSET,
            },
          }
        : {}),
      title: untracked(() => windowTitle(id)),
      titleBar: { style: 'hidden', height: 64, controlsOffset: { x: 18, y: 24 } },
    });
    ref.on('focusChange', ({ focused }) => windowFocused(id, focused));
    ref.on('close', () => windowClosed(id, focusedWindow()?.id));
    ref.focus();
    activateWindow(id);
  } catch {
    windowClosed(id);
  }
}

/** File › New Window: a window of its own on the start page, focused; while documents open in
 * tabs, a start-page tab of the live window, as Electron's `newWindow` in tab mode. */
export function newWindow(): void {
  if (!untracked(opensWindows)) {
    changeTabs(() => newTab());
    return;
  }
  openDocumentWindow(addWindow());
}

/** The library's Open in New Window: document `id` in a window of its own, or, while documents
 * open in tabs, in a new tab of the live window, as Electron's `openDocumentWindow` does. */
export function openInNewWindow(id: string): void {
  if (!untracked(opensWindows)) {
    changeTabs(() => {
      newTab();
      void openFromLibrary(id);
    });
    return;
  }
  openDocumentWindow(addWindow());
  void openFromLibrary(id);
}

/** Whether the settings window has the keyboard focus, so ⌘W and ⌃W act on it rather than on
 * the reader, as Electron's commands act on the focused window. */
export function settingsWindowFocused(): boolean {
  return isAvailable && focusedWindow()?.id === 'settings';
}

/** Window › Move Tab to New Window: the shown tab leaves for a window of its own, focused, at the
 * frame of the window it left moved 28 points down and right, as Electron's `moveToNewWindow`. */
export function moveTabToWindow(tab?: Tab): void {
  const from = untracked(liveWindow);
  const id = moveTabToNewWindow(tab);
  if (id) openDocumentWindow(id, from);
}

/** File › Close Window: closes the window the user works in (the live one). */
export function closeLiveWindow(): void {
  const ref = Window.get(untracked(liveWindow));
  if (ref) ref.close();
}

/** Window › Merge All Windows: the other windows' tabs join the live window, and they close. */
export function mergeWindows(): void {
  for (const id of mergeAllWindows()) Window.get(id)?.close();
}

/** Opens the windows a restored session parked (all but the live one). */
export function openParkedWindows(ids: readonly string[]): void {
  for (const id of ids) openDocumentWindow(id);
}

/** A window that is not the live one: its tab titles and its shown tab's page, still, until a
 * click focuses it and the reader moves in. */
function ParkedWindow(props: { id: string }) {
  const state = () => windowTabs(props.id);
  const doc = () => state()?.active.document() ?? null;
  const image = resource(
    () => {
      const shown = state()?.active;
      const document = shown?.document();
      if (!shown || !document) return null;
      return {
        id: document.id,
        index: shown.page(),
        pixels: Math.ceil(900 * pixelRatio()),
        revision: renderRevision(),
      };
    },
    (request) => Pdf.renderPage(request.id, request.index, request.pixels).catch(() => null),
  );
  return (
    <View
      testID={`parked-window-${props.id}`}
      class="flex-1"
      macos={windowMaterial()}
      style={{ backgroundColor: windowFill() }}
    >
      <View
        desktop={{ windowDrag: true }}
        class="flex-row items-center"
        style={{ height: 64, paddingLeft: 96, paddingRight: 14, gap: 8 }}
      >
        <Scroll horizontal class="flex-1">
          <View class="flex-row items-center" style={{ gap: 8 }}>
            <Each of={state()?.tabs ?? []} key={(tab) => tab.id}>
              {(tab) => (
                <Text
                  class="truncate"
                  style={{
                    fontSize: 13,
                    fontWeight: tab() === state()?.active ? '600' : '400',
                    color: tab() === state()?.active ? colors.text : colors.secondary,
                    maxWidth: 220,
                  }}
                >
                  {tab().document() ? documentTitle(tab().document()!.title) : tabText('newTab')}
                </Text>
              )}
            </Each>
          </View>
        </Scroll>
      </View>
      <View class="flex-1 items-center justify-center" style={{ padding: 24 }}>
        <If
          when={doc() && image()}
          else={
            <Text style={{ fontSize: 13, color: colors.secondary }}>
              {doc() ? navText('loadingPage') : t('description')}
            </Text>
          }
        >
          {(src) => (
            <Image
              testID={`parked-page-${props.id}`}
              src={src() as string}
              style={{ width: '100%', height: '100%', objectFit: 'contain' }}
            />
          )}
        </If>
      </View>
    </View>
  );
}

if (isAvailable)
  setWindowControls({ open: openDocumentWindow, focus: (id) => Window.get(id)?.focus() });
