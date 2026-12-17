/** A ZIP archive of `files`, stored without compression (the EPUB reader does not check CRCs). */
export function storedZip(files: [string, string][]): Uint8Array {
  const encoder = new TextEncoder();
  const local: number[] = [];
  const central: number[] = [];
  const u16 = (out: number[], value: number) => out.push(value & 0xff, (value >> 8) & 0xff);
  const u32 = (out: number[], value: number) => {
    u16(out, value & 0xffff);
    u16(out, (value >>> 16) & 0xffff);
  };
  for (const [name, content] of files) {
    const nameBytes = encoder.encode(name);
    const data = encoder.encode(content);
    const offset = local.length;
    u32(local, 0x04034b50);
    u16(local, 20);
    u16(local, 0);
    u16(local, 0);
    u32(local, 0);
    u32(local, 0);
    u32(local, data.length);
    u32(local, data.length);
    u16(local, nameBytes.length);
    u16(local, 0);
    local.push(...nameBytes, ...data);
    u32(central, 0x02014b50);
    u16(central, 20);
    u16(central, 20);
    u16(central, 0);
    u16(central, 0);
    u32(central, 0);
    u32(central, 0);
    u32(central, data.length);
    u32(central, data.length);
    u16(central, nameBytes.length);
    for (let index = 0; index < 6; index++) u16(central, 0);
    u32(central, offset);
    central.push(...nameBytes);
  }
  const end: number[] = [];
  u32(end, 0x06054b50);
  u32(end, 0);
  u16(end, files.length);
  u16(end, files.length);
  u32(end, central.length);
  u32(end, local.length);
  u16(end, 0);
  return new Uint8Array([...local, ...central, ...end]);
}

const paragraph =
  'Synthetic control methods compare a treated unit with a weighted pool of donors, chosen so the synthetic unit tracks the treated one before the intervention. ';

/** A two-chapter book with a nav document; the first chapter runs over more than one page. */
export function sampleEpub(): Uint8Array {
  return storedZip([
    ['mimetype', 'application/epub+zip'],
    [
      'META-INF/container.xml',
      '<container><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    ],
    [
      'OEBPS/content.opf',
      `<package><metadata><dc:title>Donor Pools</dc:title><dc:language>en</dc:language></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="c1" href="one.xhtml" media-type="application/xhtml+xml"/>
<item id="c2" href="two.xhtml" media-type="application/xhtml+xml"/></manifest>
<spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
    ],
    [
      'OEBPS/nav.xhtml',
      '<html><body><nav epub:type="toc"><ol><li><a href="one.xhtml">Weighting Donors</a></li><li><a href="two.xhtml">Inference</a></li></ol></nav></body></html>',
    ],
    [
      'OEBPS/one.xhtml',
      `<html><head><title>One</title></head><body><h1>Weighting Donors</h1>${Array.from(
        { length: 14 },
        (_, index) => `<p>${index + 1}. ${paragraph.repeat(2)}</p>`,
      ).join('')}</body></html>`,
    ],
    [
      'OEBPS/two.xhtml',
      '<html><body><h1>Inference</h1><p>Placebo tests permute the treated unit across the donor pool.</p></body></html>',
    ],
  ]);
}
