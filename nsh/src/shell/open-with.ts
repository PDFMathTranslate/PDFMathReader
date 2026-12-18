import process from 'process';
import { signal, untracked } from 'nsh';
import { openPath, revealPath } from 'nsh/desktop';
import { type OverlayParagraph, Pdf, type PdfInfo, type TranslatedPage } from 'pdf-native';
import { annotationsSaved } from '../annotations/state';
import { library, sourcePathOf } from '../library';
import { currentDocument, notice } from '../session';
import { showTranslations } from '../translation/state';
import { pageTranslation } from '../translation/scheduler';
import { menuText } from './menu-strings';

/** An app that opens PDFs: its bundle's path and the name Finder shows. */
export interface PdfApplication {
  path: string;
  name: string;
}

/** Electron's `pdf-applications.mjs` query: the apps Launch Services offers for a PDF, through
 * JavaScript for Automation. */
const APPLICATIONS_SCRIPT = String.raw`
ObjC.import('AppKit');
ObjC.import('Foundation');
function run(args) {
  const url = $.NSURL.fileURLWithPath($(String(args[0] || '')));
  const apps = $.NSWorkspace.sharedWorkspace.URLsForApplicationsToOpenURL(url);
  const files = $.NSFileManager.defaultManager;
  const result = [];
  for (let index = 0; index < apps.count; index += 1) {
    const app = apps.objectAtIndex(index);
    const path = ObjC.unwrap(app.path) || '';
    const name = ObjC.unwrap(files.displayNameAtPath(app.path)) || '';
    if (path && name) result.push({ path: String(path), name: String(name).replace(/\.app$/, '') });
  }
  return JSON.stringify(result);
}
`;

const OSASCRIPT = '/usr/bin/osascript';
const OPEN = '/usr/bin/open';

/** The apps File › Continue Reading in Another App lists for the document `id`, `null` until
 * they are known; this app itself is left out. */
export const pdfApplications = signal<{ id: string; apps: PdfApplication[] } | null>(null);

const cache = new Map<string, { apps: PdfApplication[]; time: number }>();

/** Asks for the apps that open document `id`, at most every 30 seconds per document, as Electron
 * does. Off macOS the list stays empty and the submenu offers the default app alone. */
export async function refreshPdfApplications(id: string): Promise<void> {
  const cached = cache.get(id);
  if (cached && Date.now() - cached.time < 30000) {
    pdfApplications.set({ id, apps: cached.apps });
    return;
  }
  let apps: PdfApplication[] = [];
  if (process.platform === 'macos') {
    try {
      const output = await process.run(
        OSASCRIPT,
        ['-l', 'JavaScript', '-e', APPLICATIONS_SCRIPT, Pdf.documentPath(id)],
        { timeoutMs: 10000 },
      );
      const parsed = JSON.parse(output.stdout.trim() || '[]') as PdfApplication[];
      apps = parsed.filter((app) => !/PDFMathReader/i.test(app.name));
    } catch {
      apps = [];
    }
  }
  cache.set(id, { apps, time: Date.now() });
  if (cache.size > 16) cache.delete(cache.keys().next().value!);
  pdfApplications.set({ id, apps });
}

function failed(error: unknown): void {
  notice.set(
    menuText('openFailed', { error: error instanceof Error ? error.message : String(error) }),
  );
}

/** Runs `open` with `args`, rejecting with its message when it fails (a file gone, say). */
async function runOpen(args: string[]): Promise<void> {
  const output = await process.run(OPEN, args);
  if (output.code) throw new Error(output.stderr.trim() || `open exited with ${output.code}`);
}

/** Opens document `id`'s PDF in `app`, or in the system's default app for PDFs: the file it was
 * opened from while that is still there, else the library's copy; while the reader shows
 * translations of the document, its translated PDF, as Electron's `previewCurrentFileKind`. */
export function continueReadingIn(id: string, app: PdfApplication | null): void {
  const copy = Pdf.documentPath(id);
  const source = sourcePathOf(id);
  const inApp = (path: string) => runOpen(app ? ['-a', app.path, path] : [path]);
  const doc = untracked(currentDocument);
  if (doc?.id === id && untracked(showTranslations) && untracked(() => translatedFileReady(doc))) {
    void translatedFile(doc)
      .then((path) => (app ? inApp(path) : openPath(path)))
      .catch(failed);
    return;
  }
  const opening = annotatedFile(id).then((annotated) => {
    if (annotated) return app ? inApp(annotated) : openPath(annotated);
    return source
      ? inApp(source).catch(() => (app ? inApp(copy) : openPath(copy)))
      : app
        ? inApp(copy)
        : openPath(copy);
  });
  void opening.catch(failed);
}

/** Shows document `id`'s PDF selected in Finder: the file it was opened from while that is still
 * there, else the library's copy. */
export function revealDocument(id: string): void {
  const copy = Pdf.documentPath(id);
  const source = sourcePathOf(id);
  const revealing = source
    ? runOpen(['-R', source]).catch(() => revealPath(copy))
    : revealPath(copy);
  void revealing.catch(failed);
}

/** Electron's `document-file-actions.mjs` AirDrop: the system's AirDrop recipient picker for the
 * file, kept open by JavaScript for Automation until it finishes. */
const AIRDROP_SCRIPT = String.raw`
ObjC.import('AppKit');
ObjC.import('Foundation');
var finished = false;
ObjC.registerSubclass({
  name: 'PDFMathReaderSharingDelegate',
  protocols: ['NSSharingServiceDelegate'],
  methods: {
    'sharingService:didShareItems:': {
      types: ['void', ['id', 'id']], implementation: function() { finished = true; }
    },
    'sharingService:didFailToShareItems:error:': {
      types: ['void', ['id', 'id', 'id']], implementation: function() { finished = true; }
    }
  }
});
function run(args) {
  var application = $.NSApplication.sharedApplication;
  application.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
  var items = $.NSArray.arrayWithObject($.NSURL.fileURLWithPath($(args[0])));
  var service = $.NSSharingService.sharingServiceNamed($.NSSharingServiceNameSendViaAirDrop);
  if (!service || !service.canPerformWithItems(items)) throw Error('AirDrop is unavailable.');
  var delegate = $.PDFMathReaderSharingDelegate.alloc.init;
  service.delegate = delegate;
  application.activateIgnoringOtherApps(true);
  service.performWithItems(items);
  while (!finished) {
    $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.1));
  }
}
`;

/** What the translated PDF draws for each of `doc`'s pages: the Fast or Precise kernel's page,
 * or the Ultra-fast paragraph translations over the original page (none: the original page).
 * Reactive. */
function translatedPages(doc: PdfInfo): TranslatedPage[] {
  return doc.pages.map((_, index) => {
    const state = pageTranslation({ docId: doc.id, index });
    const kernel = state?.math?.docId;
    if (kernel) return { kernel, paragraphs: [] };
    const paragraphs: OverlayParagraph[] = (state?.paragraphs ?? []).flatMap((paragraph) => {
      const text = state?.translations[paragraph.id];
      return text?.trim()
        ? [
            {
              x: paragraph.x,
              y: paragraph.y,
              width: paragraph.width,
              height: paragraph.height,
              size: paragraph.fontSize || 12,
              bold: paragraph.bold,
              align: paragraph.textAlign ?? 'left',
              text,
            },
          ]
        : [];
    });
    return { paragraphs };
  });
}

/** Whether `doc` has a translated file to show or share (Electron's `translatedFileReady`): a
 * page the kernel translated or a translated paragraph. Reactive. */
export function translatedFileReady(doc: PdfInfo): boolean {
  return translatedPages(doc).some((page) => page.kernel || page.paragraphs.length > 0);
}

/** Document `id`'s PDF with its annotations in, as Electron's file carries them once it saved
 * them (`Pdf.writeAnnotatedPdf`), named as the file it was opened from; `null` for a document
 * without annotations. */
async function annotatedFile(id: string): Promise<string | null> {
  await annotationsSaved();
  if ((await Pdf.annotations(id).catch(() => '[]')).trim() === '[]') return null;
  const source = sourcePathOf(id);
  const title = untracked(library).find((entry) => entry.id === id)?.title ?? 'Document';
  return Pdf.writeAnnotatedPdf(id, source ? (source.split('/').pop() ?? title) : title);
}

/** The file a document's PDF is read from: its PDF with its annotations in when it has any
 * (`annotatedFile`), else the one it was opened from while that is there, else the library's
 * copy. */
async function originalFile(id: string): Promise<string> {
  const annotated = await annotatedFile(id);
  if (annotated) return annotated;
  const source = sourcePathOf(id);
  if (source) {
    const output = await process.run('/bin/test', ['-f', source]).catch(() => null);
    if (output && output.code === 0) return source;
  }
  return Pdf.documentPath(id);
}

/** Electron's translated PDF (`document-file-actions.mjs`): the kernel's translated pages, and
 * the original pages with their paragraph translations drawn over them, saved as
 * `<name>-translated.pdf` in the app's data folder. */
async function translatedFile(doc: PdfInfo): Promise<string> {
  const pages = untracked(() => translatedPages(doc));
  if (!pages.some((page) => page.kernel || page.paragraphs.length > 0))
    throw new Error('Translate at least one page before viewing or sharing the translated PDF.');
  const source = sourcePathOf(doc.id);
  const name = source ? (source.split('/').pop() ?? doc.title) : doc.title;
  return Pdf.writeTranslatedPdf(doc.id, name, pages);
}

/** File › View Original / Translated File in Finder and AirDrop Original / Translated File, as
 * Electron's `fileActions.perform`. */
export function documentFileAction(
  doc: PdfInfo,
  kind: 'original' | 'translated',
  action: 'reveal' | 'airdrop',
): void {
  void (async () => {
    if (kind === 'original' && action === 'reveal') {
      revealDocument(doc.id);
      return;
    }
    const path = kind === 'original' ? await originalFile(doc.id) : await translatedFile(doc);
    if (action === 'reveal') {
      await runOpen(['-R', path]);
      return;
    }
    const output = await process.run(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', AIRDROP_SCRIPT, path],
      {
        timeoutMs: 10 * 60 * 1000,
      },
    );
    if (output.code) throw new Error(output.stderr.trim() || 'AirDrop is unavailable.');
  })().catch(failed);
}
