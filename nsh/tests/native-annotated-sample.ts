import { samplePdf } from './sample-pdf';

const BODY = Array.from(
  { length: 24 },
  (_, index) => `Line ${index + 1} weighs the control units by how well they fit.`,
);

/** The top and bottom (PDF points from the bottom) of body line `line` (from 1) under a heading
 * and a blank line. */
function lineBox(line: number): [number, number] {
  const top = 718 - 16 * line;
  return [top, top - 14];
}

function highlight(line: number, color: string, contents: string, extra: string): string {
  const [top, bottom] = lineBox(line);
  return (
    `<< /Type /Annot /Subtype /Highlight /Rect [72 ${bottom} 417 ${top}] ` +
    `/QuadPoints [72 ${top} 417 ${top} 72 ${bottom} 417 ${bottom}] /C [${color}] ` +
    `/Contents (${contents}) ${extra} >>`
  );
}

/** A three-page paper with annotations another reader made: a dated highlight by Reader and an
 * undated note on page 1, a highlight on page 2, and a link the import leaves alone. */
export function nativeAnnotatedPdf(): Uint8Array {
  return samplePdf(
    ['1 Introduction', '2 Method', '3 Results'].map((heading) => [heading, '', ...BODY]),
    [],
    [],
    [
      [
        highlight(
          2,
          '1 0.85 0.2',
          'Key idea: a weighted average of controls.',
          '/M (D:20261201093000Z) /T (Reader)',
        ),
        '<< /Type /Annot /Subtype /Text /Rect [540 640 560 660] /C [0.4 0.8 1] /Contents (Check the sample size.) /T (Reviewer) >>',
        '<< /Type /Annot /Subtype /Link /Rect [72 40 200 52] /Border [0 0 0] >>',
      ],
      [highlight(5, '0.5 0.9 0.4', 'Synthetic control.', '/M (D:20261202120000Z) /T (Reader)')],
    ],
  );
}
