import { signal } from 'nsh';
import { backendState, errorMessage, getJson, postBytes, postJson } from '../backend';
import { readingAids, setReadingAid } from './preferences';
import { at } from './strings';

/** What `/api/formula-ocr/status` reports of the local Pix2Text MFR model. */
export interface FormulaOcrStatus {
  ready: boolean;
  downloading?: boolean;
  progress?: number;
  state?: string;
  error?: string;
}

/** The model's state as last read, a download in progress, and the last error. */
export const formulaOcrStatus = signal<FormulaOcrStatus>({ ready: false });
export const formulaOcrBusy = signal(false);
export const formulaOcrError = signal('');

/** Reads the model's state from the backend. */
export async function refreshFormulaOcr(): Promise<FormulaOcrStatus> {
  const next = await getJson<FormulaOcrStatus>('/api/formula-ocr/status');
  formulaOcrStatus.set(next);
  if (next.ready) formulaOcrError.set('');
  return next;
}

/** Turns formula OCR on or off. Turning it on downloads the model the first time (Electron's
 * `useFormulaOcr.enable`), polling its progress meanwhile; Retry calls this again. */
export async function enableFormulaOcr(value: boolean): Promise<void> {
  setReadingAid('formulaOcrEnabled', value);
  if (!value || formulaOcrBusy() || backendState().status !== 'ready') return;
  formulaOcrBusy.set(true);
  formulaOcrError.set('');
  const poll = setInterval(() => void refreshFormulaOcr().catch(() => {}), 350);
  try {
    formulaOcrStatus.set(
      await postJson<FormulaOcrStatus>('/api/formula-ocr/download', {}, 30 * 60_000),
    );
  } catch (error) {
    formulaOcrError.set(errorMessage(error));
  } finally {
    clearInterval(poll);
    formulaOcrBusy.set(false);
    await refreshFormulaOcr().catch(() => {});
  }
}

/** The LaTeX of a formula image (PNG bytes), by the local model (`/api/formula-ocr/recognize`).
 * Throws a message for the user when OCR is off or not ready, or finds nothing. */
export async function recognizeFormula(png: Uint8Array, signal?: AbortSignal): Promise<string> {
  if (!readingAids().formulaOcrEnabled || backendState().status !== 'ready')
    throw new Error(at('formulaOcrNotReady'));
  const current = await refreshFormulaOcr();
  if (!current.ready) throw new Error(at('formulaOcrNotReady'));
  const result = await postBytes<{ latex?: string }>(
    '/api/formula-ocr/recognize',
    png,
    'image/png',
    120_000,
    signal,
  );
  const latex = String(result.latex ?? '').trim();
  if (!latex) throw new Error(at('formulaOcrFailed'));
  return latex;
}

/** A paragraph of a kernel's layout as `/api/math-layout` gives it, with the layout model's
 * classification when it has one. */
export interface LabelledParagraph {
  id: string;
  sourceBox: { x: number; y: number; width: number; height: number };
  translatedBox?: { x: number; y: number; width: number; height: number };
  isFormula?: boolean;
  layoutLabel?: string;
  type?: string;
  category?: string;
}

/** Whether a kernel paragraph is a formula (Electron's `isFormulaBlock`). */
export function isFormulaBlock(block: LabelledParagraph): boolean {
  const label = String(block.layoutLabel || block.type || block.category || '')
    .toLowerCase()
    .replace(/[\s_-]/g, '');
  return (
    block.isFormula === true ||
    ['formula', 'equation', 'isolateformula', 'displayformula', 'inlineformula'].includes(label)
  );
}

/** A formula region of a page: its box on the page shown (the kernel's translated page when
 * `translated`, else the original). */
export interface FormulaRegion {
  id: string;
  box: { x: number; y: number; width: number; height: number };
  translated: boolean;
}

/** The formula regions of a page's kernel paragraphs (Electron's `formulaRegions`). */
export function formulaRegions(
  blocks: LabelledParagraph[],
  translations: boolean,
): FormulaRegion[] {
  return blocks.filter(isFormulaBlock).flatMap((block) => {
    const translated = !!(translations && block.translatedBox);
    const box = (translated ? block.translatedBox : block.sourceBox) ?? block.sourceBox;
    if (
      !box ||
      ![box.x, box.y, box.width, box.height].every(Number.isFinite) ||
      box.width <= 0 ||
      box.height <= 0
    )
      return [];
    return [{ id: block.id, box, translated }];
  });
}
