import process from 'process';
import { signal } from 'nsh';
import { openPath, revealPath } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { sourcePathOf } from '../library';
import { notice } from '../session';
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
 * opened from while that is still there, else the library's copy. */
export function continueReadingIn(id: string, app: PdfApplication | null): void {
  const copy = Pdf.documentPath(id);
  const source = sourcePathOf(id);
  const inApp = (path: string) => runOpen(app ? ['-a', app.path, path] : [path]);
  const opening = source
    ? inApp(source).catch(() => (app ? inApp(copy) : openPath(copy)))
    : app
      ? inApp(copy)
      : openPath(copy);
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
