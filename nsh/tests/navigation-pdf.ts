/** The page tops of the links on page 1 of `linkedPdf`, in points from the page's top edge. */
export const LINK_TOPS = { named: 40, direct: 56, url: 72 } as const;
/** Where the links go, as the reader should show them: page (from 0) and point from its top. */
export const TARGETS = { named: { page: 5, top: 292 }, direct: { page: 3, top: 492 } } as const;
export const LINK_URL = 'https://doi.org/10.1198/jasa.2009.ap08746';
/** Lines 5 to 10 of page 2 (from 1), written as text with no link annotation: a `doi:` DOI, a web
 * address, an arXiv identifier and a doi.org address wrapped over two lines. */
export const TEXT_LINES: Record<number, string> = {
  5: 'See doi:10.1000/xyz123 for details.',
  6: 'Code at https://example.org/repo here.',
  7: 'Preprint arXiv:2101.01234v2 online.',
  9: 'Wrapped https://doi.org/10.1000/',
  10: 'abc.def end.',
};
/** What the reader should open for each of `TEXT_LINES`' links. */
export const TEXT_URLS = {
  doi: 'https://doi.org/10.1000/xyz123',
  web: 'https://example.org/repo',
  arxiv: 'https://arxiv.org/abs/2101.01234v2',
  wrapped: 'https://doi.org/10.1000/abc.def',
} as const;

/** Six Letter-sized pages of 40 lines in 12 pt Helvetica with three link annotations on page 1,
 * as LaTeX writes them: a citation naming a destination of the `/Names` tree (`/Dest
 * (Card1990.cite)` to page 6, 500 pt up), a GoTo action with an `XYZ` array (page 4, 300 pt up)
 * and a URI action; page 2 carries `TEXT_LINES`. */
export function linkedPdf(): Uint8Array {
  const pageCount = 6;
  const objects: string[] = [];
  const pageId = (index: number) => 10 + index * 2;
  objects[1] =
    '<< /Type /Catalog /Pages 2 0 R /Names << /Dests << /Names [(Card1990.cite) ' +
    `[${pageId(5)} 0 R /XYZ 72 500 null]] >> >> >>`;
  objects[2] = `<< /Type /Pages /Kids [${Array.from({ length: pageCount }, (_, index) => `${pageId(index)} 0 R`).join(' ')}] /Count ${pageCount} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  objects[4] = '<< /Type /Annot /Subtype /Link /Rect [72 736 300 752] /Dest (Card1990.cite) >>';
  objects[5] =
    '<< /Type /Annot /Subtype /Link /Rect [72 720 300 736] ' +
    `/A << /S /GoTo /D [${pageId(3)} 0 R /XYZ null 300 null] >> >>`;
  objects[6] = `<< /Type /Annot /Subtype /Link /Rect [72 704 300 720] /A << /S /URI /URI (${LINK_URL}) >> >>`;
  for (let index = 0; index < pageCount; index++) {
    const lines = Array.from(
      { length: 40 },
      (_, line) =>
        (index === 1 ? TEXT_LINES[line + 1] : undefined) ?? `Page ${index + 1} line ${line + 1}.`,
    );
    const stream = [
      'BT',
      '/F1 12 Tf',
      '16 TL',
      '72 756 Td',
      ...lines.map((line) => `(${line}) '`),
      'ET',
    ].join('\n');
    const annots = index === 0 ? ' /Annots [4 0 R 5 0 R 6 0 R]' : '';
    objects[pageId(index)] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792]${annots} ` +
      `/Resources << /Font << /F1 3 0 R >> >> /Contents ${pageId(index) + 1} 0 R >>`;
    objects[pageId(index) + 1] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  }
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id++) {
    offsets.push(pdf.length);
    pdf += objects[id] === undefined ? '' : `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  pdf += offsets
    .map((offset, index) =>
      objects[index + 1] === undefined
        ? '0000000000 65535 f \n'
        : `${String(offset).padStart(10, '0')} 00000 n \n`,
    )
    .join('');
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}
