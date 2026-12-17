/** A line of a generated page: its text and its size in points (Helvetica, or Helvetica-Bold
 * when `bold`), drawn below the one before it with 1.4 times its size of leading. */
export interface AidsLine {
  text: string;
  size?: number;
  bold?: boolean;
  gap?: number;
}

/** A PDF of Letter-sized pages of `AidsLine`s. Lines must be printable ASCII. */
export function aidsPdf(pages: AidsLine[][]): Uint8Array {
  const objects: string[] = [];
  const pageIds = pages.map((_, index) => 5 + index * 2);
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>';
  pages.forEach((lines, index) => {
    let y = 740;
    const ops = ['BT'];
    for (const line of lines) {
      const size = line.size ?? 11;
      y -= size * 1.4 + (line.gap ?? 0);
      const text = line.text.replace(/[\\()]/g, (char) => `\\${char}`);
      ops.push(`/${line.bold ? 'F2' : 'F1'} ${size} Tf`, `1 0 0 1 72 ${y} Tm`, `(${text}) Tj`);
    }
    ops.push('ET');
    const stream = ops.join('\n');
    objects[5 + index * 2] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + index * 2} 0 R >>`;
    objects[6 + index * 2] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id++) {
    offsets.push(pdf.length);
    pdf += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

const BODY = [
  'Synthetic control methods estimate the effect of an intervention on a single',
  'treated unit by comparing it with a weighted combination of untreated units. The',
  'weights are chosen so that the synthetic unit matches the treated unit before the',
  'intervention on the outcome and its predictors. However, the results suggest that',
  'inference must rely on placebo tests, because the number of units is small and the',
  'usual large sample arguments do not apply to this setting at all in practice.',
];

/** A short paper: a title page, then numbered sections in 16 pt with body text in 11 pt. */
export function aidsPaper(): AidsLine[][] {
  const section = (title: string) => [
    { text: title, size: 16, bold: true, gap: 18 },
    ...BODY.map((text) => ({ text })),
  ];
  return [
    [{ text: 'A Study of Synthetic Controls', size: 24, bold: true }, ...section('1 Introduction')],
    [...section('2 Method'), ...section('2.1 Weights')],
    [...section('3 Results'), ...section('4 Conclusion')],
  ];
}

/** A PDF of `pages` pages of body text, each with a translucent "CONFIDENTIAL" stamp set
 * diagonally across it, as watermarked papers have. */
export function stampedPdf(pages = 3): Uint8Array {
  const objects: string[] = [];
  const pageIds = Array.from({ length: pages }, (_, index) => 6 + index * 2);
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  objects[4] = '<< /GS1 << /ca 0.3 >> >>';
  objects[5] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>';
  for (let index = 0; index < pages; index++) {
    const body = Array.from(
      { length: 12 },
      (_, row) =>
        `BT /F1 11 Tf 72 ${700 - row * 16} Td (Synthetic control methods compare a treated unit with donors ${row}) Tj ET`,
    );
    const stamp =
      'q /GS1 gs 0.6 g BT /F2 72 Tf 0.7071 0.7071 -0.7071 0.7071 140 220 Tm (CONFIDENTIAL) Tj ET Q';
    const formula = 'BT /F1 14 Tf 250 450 Td (E = mc2) Tj ET';
    const stream = [...body, formula, stamp].join('\n');
    objects[6 + index * 2] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
      `/Resources << /Font << /F1 3 0 R /F2 5 0 R >> /ExtGState 4 0 R >> /Contents ${7 + index * 2} 0 R >>`;
    objects[7 + index * 2] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  }
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id++) {
    offsets.push(pdf.length);
    pdf += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}
