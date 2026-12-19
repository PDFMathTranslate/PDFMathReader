import os from 'os';
import { Clipboard, untracked } from 'nsh';
import { pickSavePath, revealPath } from 'nsh/desktop';
import { Pdf, type PdfInfo } from 'pdf-native';
import { currentDocument, notice } from '../session';
import { menuText } from '../shell/menu-strings';
import {
  ANNOTATION_EXPORT_FORMATS,
  type AnnotationExportFormat,
  annotationExportName,
  formatAnnotations,
  oneLine,
} from './browser';
import { type Annotation, annotations } from './state';
import { showToast } from '../shell/Toast';

/** A document's annotations: the open one's as the reader holds them, another's as saved. */
export async function annotationsOf(doc: PdfInfo): Promise<Annotation[]> {
  const shown = untracked(annotations);
  if (shown.docId === doc.id) return shown.items;
  try {
    const parsed = JSON.parse(await Pdf.annotations(doc.id)) as unknown;
    return Array.isArray(parsed) ? (parsed as Annotation[]) : [];
  } catch {
    return [];
  }
}

/** Whether File › Export Annotations has anything to export: the open document has a highlight
 * or comment with text (reactive). */
export function annotationsExportable(): boolean {
  const doc = currentDocument();
  const shown = annotations();
  return (
    !!doc &&
    shown.docId === doc.id &&
    shown.items.some((item) => oneLine(item.text) || oneLine(item.comment))
  );
}

/** Where the save panel starts: the user's Documents folder when the app may know it. */
function documentsFolder(): string | undefined {
  try {
    return `${os.homedir()}/Documents`;
  } catch {
    return undefined;
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** File › Export Annotations › As Markdown List, As Markdown Nested by Outline or As Plain Text:
 * asks where to save the open document's annotations, in any folder, and writes them there
 * (`Pdf.writeExport`, as NSH grants the save dialog's path no `fs.write`). When writing fails,
 * the export goes to the clipboard instead and the notice says so. */
export async function exportAnnotations(format: AnnotationExportFormat): Promise<void> {
  const doc = untracked(currentDocument);
  if (!doc) return;
  try {
    const items = await annotationsOf(doc);
    const outline = format === 'markdown-outline' ? await Pdf.outline(doc.id) : [];
    const text = formatAnnotations(items, { format, outline, title: doc.title });
    const kind = ANNOTATION_EXPORT_FORMATS[format];
    const path = await pickSavePath({
      fileName: annotationExportName(doc.title, format),
      filters: [{ name: kind.name, extensions: [kind.extension] }],
      buttonLabel: menuText('exportAnnotations'),
      directory: documentsFolder(),
    });
    if (!path) return;
    try {
      await Pdf.writeExport(path, text);
    } catch (error) {
      await Clipboard.writeText(text);
      showToast(
        `${menuText('exportFailed', { error: errorText(error) })} ${menuText('copiedInstead')}`,
        4500,
      );
      return;
    }
    showToast(menuText('annotationsExported'));
    void revealPath(path).catch(() => undefined);
  } catch (error) {
    showToast(menuText('exportFailed', { error: errorText(error) }), 4500);
  }
}
