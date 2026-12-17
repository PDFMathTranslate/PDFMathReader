/** A translated page as a kernel returns it for a scanned document: a 300 × 200 pt page whose
 * original text is part of a sepia scan (dark bars standing for its lines) and whose translation
 * is drawn over it as text. The original paragraph is at `SCANNED_SOURCE` (points from the top
 * left), as `/api/math-layout` reports it. With `scan` false the page has no image. */
export const SCANNED_SOURCE = { x: 30, y: 40, width: 240, height: 40 };

export function scannedTranslatedPdf(scan = true): Uint8Array {
  const [width, height] = [150, 100];
  const pixels: number[] = [];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const line = x >= 15 && x < 135 && (y - 20) % 8 < 4 && y >= 20 && y < 40;
      pixels.push(...(line ? [40, 36, 30] : [245, 236, 214]));
    }
  const image = String.fromCharCode(...pixels);
  const text =
    'BT /F1 13 Tf 0.05 0.15 0.55 rg 34 146 Td (Translated paragraph over the scan) Tj 0 -16 Td (second line of the translation) Tj ET';
  const content = scan ? `q 300 0 0 200 0 0 cm /Im0 Do Q\n${text}` : text;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >>${scan ? ' /XObject << /Im0 5 0 R >>' : ''} >> /Contents 6 0 R >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${image.length} >>\nstream\n${image}\nendstream`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(pdf, (char) => char.charCodeAt(0));
}
