/** An entry of a sample's table of contents, to a zero-based page. */
export interface SampleOutlineItem {
  title: string;
  page: number;
  depth: number;
}

/** A PDF of Letter-sized pages (or the `[width, height]` of `sizes`, page by page), each showing
 * its lines in 12 pt Helvetica, with `outline` as its table of contents and `annots[page]` (PDF
 * dictionaries, written as given) as each page's annotations. Lines and titles must be printable
 * ASCII. */
export function samplePdf(
  pages: string[][],
  sizes: [number, number][] = [],
  outline: SampleOutlineItem[] = [],
  annots: string[][] = [],
): Uint8Array {
  const objects: string[] = [];
  const pageIds = pages.map((_, index) => 4 + index * 2);
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  pages.forEach((lines, index) => {
    const escaped = lines.map((line) => `(${line.replace(/[\\()]/g, (char) => `\\${char}`)}) '`);
    const stream = ['BT', '/F1 12 Tf', '16 TL', '72 740 Td', ...escaped, 'ET'].join('\n');
    const [width, height] = sizes[index] ?? [612, 792];
    objects[4 + index * 2] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] ` +
      `/Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`;
    objects[5 + index * 2] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });
  if (outline.length) {
    const root = 4 + pages.length * 2;
    const parentOf = (index: number) => {
      for (let at = index - 1; at >= 0; at--)
        if (outline[at].depth < outline[index].depth) return at;
      return -1;
    };
    const childrenOf = (parent: number) =>
      outline.map((_, index) => index).filter((index) => parentOf(index) === parent);
    const ref = (index: number) => `${root + 1 + index} 0 R`;
    const ends = (children: number[]) =>
      children.length
        ? `/First ${ref(children[0])} /Last ${ref(children[children.length - 1])} /Count ${children.length}`
        : '';
    objects[1] = `<< /Type /Catalog /Pages 2 0 R /Outlines ${root} 0 R >>`;
    objects[root] = `<< /Type /Outlines ${ends(childrenOf(-1))} >>`;
    outline.forEach((item, index) => {
      const siblings = childrenOf(parentOf(index));
      const at = siblings.indexOf(index);
      objects[root + 1 + index] = [
        `<< /Title (${item.title}) /Parent ${parentOf(index) < 0 ? `${root} 0 R` : ref(parentOf(index))}`,
        at > 0 ? `/Prev ${ref(siblings[at - 1])}` : '',
        at < siblings.length - 1 ? `/Next ${ref(siblings[at + 1])}` : '',
        ends(childrenOf(index)),
        `/Dest [${pageIds[item.page]} 0 R /XYZ 0 792 0] >>`,
      ].join(' ');
    });
  }
  annots.forEach((dicts, page) => {
    if (!dicts.length || !objects[pageIds[page]]) return;
    const refs = dicts.map((dict) => {
      objects.push(dict);
      return `${objects.length - 1} 0 R`;
    });
    objects[pageIds[page]] = objects[pageIds[page]].replace(
      / >>$/,
      ` /Annots [${refs.join(' ')}] >>`,
    );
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
