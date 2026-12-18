//! A book's chapters laid out on A5 pages with Core Text, as Chromium prints them for Electron:
//! the page and the print margins (0.6 in top and bottom, 0.55 in left and right) in whole CSS
//! pixels, blocks starting on whole pixels, and Chromium's default type: Times at 12 pt,
//! headings at Chromium's sizes and margins, code in Menlo. Each chapter starts on a new
//! page; text flows across pages, an image is scaled to fit the text width and a page, and a
//! rule is a thin grey line. The book's style sheets set paragraph margins, alignment,
//! first-line indents and font sizes (`epub_css`); a table is drawn as a grid of cells, as wide
//! as its content up to the text width, as Electron's `max-width: 100%` keeps it; links in the
//! text become link annotations (`Links`). Images are read with ImageIO (PNG, JPEG, GIF's first
//! frame, WebP, and the rest it knows) and SVG with AppKit. The text is real text in the PDF,
//! so it can be selected, searched and translated like any other document's.

use crate::epub::{
    Align, Block, Cell, Kind, Links, Package, PageLink, Para, Picture, Run, Zip, chapter_fonts,
    chapter_styles, styled_blocks,
};
use crate::epub_css::FontFace;
use objc2::AnyThread;
use objc2::rc::Retained;
use objc2_app_kit::{NSGraphicsContext, NSImage};
use objc2_core_foundation::{
    CFArray, CFAttributedString, CFData, CFMutableAttributedString, CFMutableData, CFNumber,
    CFRange, CFRetained, CFString, CGAffineTransform, CGFloat, CGPoint, CGRect, CGSize,
};
use objc2_core_graphics::{
    CGColor, CGColorRenderingIntent, CGContext, CGDataConsumer, CGDataProvider, CGImage, CGLineCap,
    CGPDFContextBeginPage, CGPDFContextClose, CGPDFContextCreate, CGPDFContextEndPage, CGPath,
};
use objc2_core_text::{
    CTFont, CTFontDescriptor, CTFontManagerCreateFontDescriptorFromData, CTFontSymbolicTraits,
    CTFrame, CTFramesetter, CTLine, CTParagraphStyle, CTParagraphStyleSetting,
    CTParagraphStyleSpecifier, CTTextAlignment, kCTBaselineOffsetAttributeName,
    kCTFontAttributeName, kCTForegroundColorAttributeName, kCTParagraphStyleAttributeName,
    kCTUnderlineStyleAttributeName,
};
use objc2_foundation::NSData;
use objc2_image_io::CGImageSource;
use std::collections::{HashMap, HashSet};
use std::ffi::c_void;
use std::ptr::NonNull;

/// A5 in points as Chromium prints it: 560 by 794.56 CSS pixels.
const PAGE: CGSize = CGSize {
    width: 420.0,
    height: 595.92,
};
/// Electron's 0.6 in print margin, whole pixels (57 px).
const TOP: CGFloat = 42.75;
const BOTTOM: CGFloat = 42.75;
/// Electron's 0.55 in print margin, whole pixels (52 px), and Chromium's 8 px body margin.
const SIDE: CGFloat = 39.0 + 6.0;
/// A CSS pixel in points.
const PX: CGFloat = 0.75;
/// Chromium's body margin at the top of a chapter, which the first block's own top margin
/// replaces when it is larger.
const BODY_MARGIN: CGFloat = 6.0;
const BODY_SIZE: CGFloat = 12.0;
const MONO_SIZE: CGFloat = 9.75;
const MAX_PAGES: usize = 20_000;

fn content_width() -> CGFloat {
    PAGE.width - 2.0 * SIDE
}

fn content_height() -> CGFloat {
    PAGE.height - TOP - BOTTOM
}

/// A paragraph's size and spacing, as Chromium's default style sheet sets them.
struct Look {
    size: CGFloat,
    before: CGFloat,
    after: CGFloat,
    indent: CGFloat,
    italic: bool,
}

fn look(kind: Kind) -> Look {
    let plain = |size: CGFloat, margin: CGFloat| Look {
        size,
        before: margin,
        after: margin,
        indent: 0.0,
        italic: false,
    };
    match kind {
        Kind::Body => plain(BODY_SIZE, 12.0),
        Kind::Heading(level) => {
            let (scale, margin) = match level {
                1 => (2.0, 0.67),
                2 => (1.5, 0.83),
                3 => (1.17, 1.0),
                4 => (1.0, 1.33),
                5 => (0.83, 1.67),
                _ => (0.67, 2.33),
            };
            let size = BODY_SIZE * scale;
            plain(size, size * margin)
        }
        Kind::Pre => plain(MONO_SIZE, 12.0),
        Kind::Quote => Look {
            indent: 30.0,
            ..plain(BODY_SIZE, 12.0)
        },
        Kind::Caption => Look {
            italic: true,
            ..plain(BODY_SIZE * 0.9, 6.0)
        },
        Kind::Item(depth) => Look {
            indent: 30.0 * depth as CGFloat,
            ..plain(BODY_SIZE, 2.0)
        },
    }
}

fn font(mono: bool, bold: bool, italic: bool, size: CGFloat) -> CFRetained<CTFont> {
    let name = match (mono, bold, italic) {
        (false, false, false) => "Times-Roman",
        (false, true, false) => "Times-Bold",
        (false, false, true) => "Times-Italic",
        (false, true, true) => "Times-BoldItalic",
        (true, false, false) => "Menlo-Regular",
        (true, true, false) => "Menlo-Bold",
        (true, false, true) => "Menlo-Italic",
        (true, true, true) => "Menlo-BoldItalic",
    };
    unsafe { CTFont::with_name(&CFString::from_str(name), size, std::ptr::null()) }
}

/// The fonts a book brings (`@font-face`), by family in lower case: each face with whether it
/// is bold and italic.
#[derive(Default)]
struct Fonts {
    faces: HashMap<String, Vec<(bool, bool, CFRetained<CTFontDescriptor>)>>,
    read: HashSet<String>,
}

impl Fonts {
    /// Registers the faces `faces` of the book `zip`, each once; a file Core Text cannot read is
    /// left out, as Chromium leaves out a font it cannot load.
    fn add(&mut self, zip: &Zip, faces: Vec<FontFace>) {
        for face in faces {
            let key = format!(
                "{}|{}|{}|{}",
                face.family, face.source, face.bold, face.italic
            );
            if !self.read.insert(key) {
                continue;
            }
            let Ok(bytes) = zip.read(&face.source) else {
                continue;
            };
            let data = CFData::from_bytes(&bytes);
            if let Some(descriptor) = unsafe { CTFontManagerCreateFontDescriptorFromData(&data) } {
                self.faces
                    .entry(face.family.to_lowercase())
                    .or_default()
                    .push((face.bold, face.italic, descriptor));
            }
        }
    }

    /// The font for text of `families` (a style sheet's list, in order) as Chromium picks it:
    /// the first family it has, a book's own face closest in weight and slant, a generic
    /// family, or one macOS has; Times (Menlo for code) when there is none.
    fn pick(
        &self,
        families: Option<&[String]>,
        mono: bool,
        bold: bool,
        italic: bool,
        size: CGFloat,
    ) -> CFRetained<CTFont> {
        for name in families.unwrap_or_default() {
            let key = name.to_lowercase();
            if let Some((_, _, descriptor)) = self.faces.get(&key).and_then(|faces| {
                faces
                    .iter()
                    .max_by_key(|(b, i, _)| 2 * (*b == bold) as u8 + (*i == italic) as u8)
            }) {
                return unsafe { CTFont::with_font_descriptor(descriptor, size, std::ptr::null()) };
            }
            match key.as_str() {
                "serif" | "times" | "times new roman" => return font(false, bold, italic, size),
                "monospace" | "menlo" => return font(true, bold, italic, size),
                "sans-serif" => {
                    if let Some(found) = system("Helvetica", bold, italic, size) {
                        return found;
                    }
                }
                _ => {
                    if let Some(found) = system(name, bold, italic, size) {
                        return found;
                    }
                }
            }
        }
        font(mono, bold, italic, size)
    }
}

/// The installed family `name` at `size`, bold or italic when it has such a face; `None` when
/// macOS does not have it.
fn system(name: &str, bold: bool, italic: bool, size: CGFloat) -> Option<CFRetained<CTFont>> {
    let base = unsafe { CTFont::with_name(&CFString::from_str(name), size, std::ptr::null()) };
    let family = unsafe { base.family_name() }.to_string();
    if !family.eq_ignore_ascii_case(name) {
        return None;
    }
    let mut traits = CTFontSymbolicTraits::empty();
    if bold {
        traits |= CTFontSymbolicTraits::TraitBold;
    }
    if italic {
        traits |= CTFontSymbolicTraits::TraitItalic;
    }
    if traits.is_empty() {
        return Some(base);
    }
    let mask = CTFontSymbolicTraits::TraitBold | CTFontSymbolicTraits::TraitItalic;
    Some(
        unsafe { base.copy_with_symbolic_traits(size, std::ptr::null(), traits, mask) }
            .unwrap_or(base),
    )
}

/// A line of text in `font` as Chromium lays it out on macOS (`line-height: normal`): its
/// height and its baseline below the line's top. Blink rounds the font's ascent, descent and
/// line gap to whole CSS pixels each, and gives Times, Helvetica and Courier 15% more ascent to
/// match their Microsoft counterparts (`FontMetrics::AscentDescentWithHacks`); the line's
/// baseline is the ascent below its top, with half the line gap above it.
fn font_line(font: &CTFont) -> (CGFloat, CGFloat) {
    let (mut ascent, descent, gap) = unsafe {
        (
            (font.ascent() / PX).round(),
            (font.descent() / PX).round(),
            (font.leading() / PX).round(),
        )
    };
    let family = unsafe { font.family_name() }.to_string();
    if matches!(family.as_str(), "Times" | "Helvetica" | "Courier") {
        ascent += ((ascent + descent) * 0.15 + 0.5).floor();
    }
    (
        (ascent + descent + gap) * PX,
        (ascent + (gap / 2.0).floor()) * PX,
    )
}

/// A paragraph's indents, line height and alignment: the kind's indent and the style sheets'
/// left margins, the first line further by `text-indent`; lines `line` points apart.
fn paragraph_style(look: &Look, para: &Para, line: CGFloat) -> CFRetained<CTParagraphStyle> {
    let head = look.indent + para.left as CGFloat;
    let values: [CGFloat; 6] = [
        head + para.indent.unwrap_or(0.0) as CGFloat,
        head,
        line,
        line,
        0.0,
        0.0,
    ];
    let specs = [
        CTParagraphStyleSpecifier::FirstLineHeadIndent,
        CTParagraphStyleSpecifier::HeadIndent,
        CTParagraphStyleSpecifier::MinimumLineHeight,
        CTParagraphStyleSpecifier::MaximumLineHeight,
        CTParagraphStyleSpecifier::MinimumLineSpacing,
        CTParagraphStyleSpecifier::MaximumLineSpacing,
    ];
    let mut settings: Vec<CTParagraphStyleSetting> = specs
        .iter()
        .zip(values.iter())
        .map(|(spec, value)| CTParagraphStyleSetting {
            spec: *spec,
            valueSize: std::mem::size_of::<CGFloat>(),
            value: NonNull::from(value).cast::<c_void>(),
        })
        .collect();
    let alignment = match para.align {
        Some(Align::Right) => CTTextAlignment::Right,
        Some(Align::Center) => CTTextAlignment::Center,
        Some(Align::Justify) => CTTextAlignment::Justified,
        _ => CTTextAlignment::Natural,
    };
    settings.push(CTParagraphStyleSetting {
        spec: CTParagraphStyleSpecifier::Alignment,
        valueSize: std::mem::size_of::<CTTextAlignment>(),
        value: NonNull::from(&alignment).cast::<c_void>(),
    });
    unsafe { CTParagraphStyle::new(settings.as_ptr(), settings.len()) }
}

/// Where the links of a paragraph are: UTF-16 start, length and target.
type Spans = Vec<(isize, isize, String)>;

fn utf16_len(text: &str) -> isize {
    text.encode_utf16().count() as isize
}

/// How tall a paragraph's lines are, as Chromium sizes line boxes: the strut (the paragraph's
/// own font, here the font of most of its text) and the tallest run, each as a line height and
/// baseline (`font_line`), and each run's ascent and descent by its UTF-16 range.
struct Heights {
    strut: (CGFloat, CGFloat),
    tallest: (CGFloat, CGFloat),
    runs: Vec<(isize, isize, CGFloat, CGFloat)>,
}

impl Heights {
    /// The ascent and descent of the line box holding the text `range`: the strut's, or more
    /// where a run in it is larger (a `::first-letter`, a bigger span).
    fn line(&self, range: CFRange) -> (CGFloat, CGFloat) {
        let (line, baseline) = self.strut;
        let mut extent = (baseline, line - baseline);
        for (start, length, ascent, descent) in &self.runs {
            if *start < range.location + range.length && range.location < start + length {
                extent = (extent.0.max(*ascent), extent.1.max(*descent));
            }
        }
        extent
    }
}

/// A paragraph as an attributed string: each run in its font, superscripts and subscripts
/// smaller and raised or lowered, the whole with the paragraph's style; its links, and how tall
/// its lines are. Core Text spaces the lines by the tallest run when `tallest` is set (table
/// cells), else by the strut, and the caller places taller lines itself (`Heights::line`).
fn attributed(
    kind: Kind,
    runs: &[Run],
    para: &Para,
    fonts: &Fonts,
    tallest: bool,
) -> (CFRetained<CFMutableAttributedString>, Spans, Heights) {
    let look = look(kind);
    let mut spans = Spans::new();
    let text: String = runs.iter().map(|run| run.text.as_str()).collect();
    let string = CFMutableAttributedString::new(None, 0).expect("an attributed string");
    unsafe {
        CFMutableAttributedString::replace_string(
            Some(&string),
            CFRange {
                location: 0,
                length: 0,
            },
            Some(&CFString::from_str(&text)),
        );
    }
    let run_font = |run: &Run| {
        let base = run.size.map_or(look.size, |size| size as CGFloat);
        let size = if run.script != 0 {
            base * 0.75
        } else if (run.mono || run.family.as_deref() == Some(&["monospace".to_owned()][..]))
            && kind != Kind::Pre
            && run.size.is_none()
        {
            base * 0.8125
        } else {
            base
        };
        fonts.pick(
            run.family.as_deref(),
            run.mono || kind == Kind::Pre,
            run.bold,
            run.italic || look.italic,
            size,
        )
    };
    let fallback = font_line(&font(kind == Kind::Pre, false, false, look.size));
    let mut heights = Heights {
        strut: fallback,
        tallest: fallback,
        runs: Vec::new(),
    };
    let mut most = 0;
    let mut at = 0;
    let mut found = false;
    for run in runs {
        let length = utf16_len(&run.text);
        if run.script == 0 {
            let (line, baseline) = font_line(&run_font(run));
            heights.runs.push((at, length, baseline, line - baseline));
            if !found || line > heights.tallest.0 {
                heights.tallest = (line, baseline);
            }
            if !found || length > most {
                heights.strut = (line, baseline);
                most = length;
            }
            found = true;
        }
        at += length;
    }
    let spacing = if tallest {
        heights.tallest.0
    } else {
        heights.strut.0
    };
    let style = paragraph_style(&look, para, spacing);
    let link_color = CGColor::new_srgb(0.0, 0.0, 238.0 / 255.0, 1.0);
    let underline = CFNumber::new_i32(1);
    let mut start = 0;
    for run in runs {
        let length = utf16_len(&run.text);
        let range = CFRange {
            location: start,
            length,
        };
        if let Some(link) = &run.link {
            spans.push((start, length, link.clone()));
        }
        start += length;
        let font = run_font(run);
        unsafe {
            CFMutableAttributedString::set_attribute(
                Some(&string),
                range,
                Some(kCTFontAttributeName),
                Some(font.as_ref()),
            );
            if run.link.is_some() {
                CFMutableAttributedString::set_attribute(
                    Some(&string),
                    range,
                    Some(kCTForegroundColorAttributeName),
                    Some(link_color.as_ref()),
                );
                CFMutableAttributedString::set_attribute(
                    Some(&string),
                    range,
                    Some(kCTUnderlineStyleAttributeName),
                    Some(underline.as_ref()),
                );
            }
            if run.script != 0 {
                let offset = CFNumber::new_cgfloat(look.size * 0.33 * run.script as CGFloat);
                CFMutableAttributedString::set_attribute(
                    Some(&string),
                    range,
                    Some(kCTBaselineOffsetAttributeName),
                    Some(offset.as_ref()),
                );
            }
        }
    }
    unsafe {
        CFMutableAttributedString::set_attribute(
            Some(&string),
            CFRange {
                location: 0,
                length: start,
            },
            Some(kCTParagraphStyleAttributeName),
            Some(style.as_ref()),
        );
    }
    (string, spans, heights)
}

/// An image to draw: a bitmap, or an SVG that AppKit draws as vector shapes.
enum Drawing {
    Bitmap(CFRetained<CGImage>),
    Vector(Retained<NSImage>),
}

/// An image and its size in CSS pixels: PNG and JPEG directly, the other bitmap formats
/// ImageIO reads (a GIF's first frame, WebP, TIFF, BMP, HEIC), and SVG through AppKit, kept as
/// vector shapes.
fn image(bytes: &[u8]) -> Option<(Drawing, CGFloat, CGFloat)> {
    let data = CFData::from_bytes(bytes);
    let provider = CGDataProvider::with_cf_data(Some(&data))?;
    let intent = CGColorRenderingIntent::RenderingIntentDefault;
    let sized = |image: CFRetained<CGImage>| {
        let (width, height) = (
            CGImage::width(Some(&image)) as CGFloat,
            CGImage::height(Some(&image)) as CGFloat,
        );
        Some((Drawing::Bitmap(image), width, height))
    };
    let direct = unsafe {
        if bytes.starts_with(b"\x89PNG") {
            CGImage::with_png_data_provider(Some(&provider), std::ptr::null(), true, intent)
        } else if bytes.starts_with(&[0xff, 0xd8]) {
            CGImage::with_jpeg_data_provider(Some(&provider), std::ptr::null(), true, intent)
        } else {
            None
        }
    };
    if let Some(image) = direct {
        return sized(image);
    }
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(512)]).to_ascii_lowercase();
    if !head.contains("<svg") {
        let source = unsafe { CGImageSource::with_data(&data, None) }?;
        return sized(unsafe { source.image_at_index(0, None) }?);
    }
    let picture = NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(bytes))?;
    let size = picture.size();
    if size.width < 1.0 || size.height < 1.0 {
        return None;
    }
    Some((Drawing::Vector(picture), size.width, size.height))
}

/// Draws `drawing` into `rect` of `context`; an SVG through an AppKit context made on it, so its
/// shapes reach the PDF as shapes.
fn draw_picture(context: &CGContext, drawing: &Drawing, rect: CGRect) {
    match drawing {
        Drawing::Bitmap(image) => CGContext::draw_image(Some(context), rect, Some(image)),
        Drawing::Vector(picture) => {
            CGContext::save_g_state(Some(context));
            let graphics = NSGraphicsContext::graphicsContextWithCGContext_flipped(context, false);
            let previous = NSGraphicsContext::currentContext();
            NSGraphicsContext::setCurrentContext(Some(&graphics));
            picture.drawInRect(rect);
            NSGraphicsContext::setCurrentContext(previous.as_deref());
            CGContext::restore_g_state(Some(context));
        }
    }
}

/// How many lines `frame` has, and its first line's baseline above the path's bottom.
fn frame_lines(frame: &CTFrame) -> (usize, CGFloat) {
    let placed = frame_placed(frame);
    (placed.len(), placed.first().map_or(0.0, |(_, at)| at.y))
}

/// The lines of `frame`, each with its origin from the corner of the frame's path.
fn frame_placed(frame: &CTFrame) -> Vec<(CFRetained<CTLine>, CGPoint)> {
    let lines = unsafe { frame.lines() };
    let lines: &CFArray<CTLine> = unsafe { lines.cast_unchecked() };
    let count = lines.len();
    if count == 0 {
        return Vec::new();
    }
    let mut origins = vec![CGPoint::new(0.0, 0.0); count];
    unsafe {
        frame.line_origins(
            CFRange {
                location: 0,
                length: 0,
            },
            NonNull::new(origins.as_mut_ptr()).unwrap(),
        )
    };
    lines.iter().zip(origins).collect()
}

/// The links of `frame`, drawn with its path's corner at `origin`, as rectangles on `page`.
fn frame_links(
    frame: &CTFrame,
    origin: CGPoint,
    spans: &Spans,
    page: usize,
    out: &mut Vec<PageLink>,
) {
    if spans.is_empty() {
        return;
    }
    for (line, at) in frame_placed(frame) {
        line_links(
            &line,
            CGPoint::new(origin.x + at.x, origin.y + at.y),
            spans,
            page,
            out,
        );
    }
}

/// The links of `line`, drawn with its baseline's start at `at`, as rectangles on `page`.
fn line_links(line: &CTLine, at: CGPoint, spans: &Spans, page: usize, out: &mut Vec<PageLink>) {
    let range = unsafe { line.string_range() };
    let (mut ascent, mut descent) = (0.0, 0.0);
    unsafe { line.typographic_bounds(&mut ascent, &mut descent, std::ptr::null_mut()) };
    for (start, length, target) in spans {
        let from = (*start).max(range.location);
        let to = (start + length).min(range.location + range.length);
        if from >= to {
            continue;
        }
        let left = unsafe { line.offset_for_string_index(from, std::ptr::null_mut()) };
        let right = unsafe { line.offset_for_string_index(to, std::ptr::null_mut()) };
        out.push(PageLink {
            page,
            rect: [at.x + left, at.y - descent, at.x + right, at.y + ascent],
            target: target.clone(),
        });
    }
}

/// Pages being drawn into a PDF context; a page begins when something is first drawn on it.
struct Pages {
    context: CFRetained<CGContext>,
    /// Pages begun so far.
    count: usize,
    open: bool,
    /// Height used on the open page, from the top of the text area.
    cursor: CGFloat,
    /// The bottom margin of the block above, which collapses with the next block's top margin
    /// as CSS margins do; none at the top of a page.
    gap: CGFloat,
    /// Whether the next page begins a chapter, whose first block keeps its top margin (with
    /// the body's), as Chromium keeps it at the start of a printed document.
    chapter: bool,
    /// The top margin waiting for the next page.
    lead: CGFloat,
    /// A floating image the text beside it flows around.
    float: Option<Float>,
    fonts: Fonts,
    links: Links,
}

/// A floating image on the open page: its side, how much of the text width it takes with its
/// margin, and the height (from the text area's top) where it ends.
#[derive(Clone, Copy)]
struct Float {
    side: Align,
    width: CGFloat,
    bottom: CGFloat,
}

impl Pages {
    fn ensure(&mut self) -> Result<(), String> {
        if !self.open {
            if self.count >= MAX_PAGES {
                return Err("This EPUB is too long to convert.".into());
            }
            unsafe { CGPDFContextBeginPage(Some(&self.context), None) };
            let identity = CGAffineTransform {
                a: 1.0,
                b: 0.0,
                c: 0.0,
                d: 1.0,
                tx: 0.0,
                ty: 0.0,
            };
            CGContext::set_text_matrix(Some(&self.context), identity);
            self.open = true;
            self.count += 1;
            self.cursor = std::mem::take(&mut self.lead);
            self.chapter = false;
        }
        Ok(())
    }

    fn finish_page(&mut self) {
        if self.open {
            CGPDFContextEndPage(Some(&self.context));
            self.open = false;
        }
        self.cursor = 0.0;
        self.gap = 0.0;
        self.float = None;
    }

    /// Moves below a floating image, for a block that does not flow around it.
    fn clear_float(&mut self) {
        if let Some(float) = self.float.take() {
            self.cursor = self.cursor.max(float.bottom);
        }
    }

    /// Opens the space between the block above and one with margins `before` and `after`.
    fn space(&mut self, before: CGFloat, after: CGFloat) {
        if self.cursor > 0.0 {
            self.cursor += self.gap.max(before);
        } else if self.chapter && !self.open {
            self.lead = BODY_MARGIN.max(before);
        }
        self.gap = after;
    }

    fn room(&self) -> CGFloat {
        content_height() - self.cursor
    }

    /// The page index the next drawing lands on.
    fn current(&self) -> usize {
        if self.open {
            self.count - 1
        } else {
            self.count
        }
    }

    /// Records where the element `key` (`path#id`) starts: the next drawing's page and top.
    fn anchor(&mut self, key: &str) {
        let top = if self.open {
            PAGE.height - TOP - self.cursor
        } else {
            PAGE.height - TOP
        };
        let page = self.current();
        self.links
            .anchors
            .entry(key.to_owned())
            .or_insert((page, top));
    }

    /// A paragraph's lines, broken by Core Text and placed as Chromium stacks line boxes: each
    /// as tall as its strut or its tallest run (`Heights::line`), on whole CSS pixels. Lines
    /// whose top is beside a floating image are set in the width the image leaves, the first
    /// line's indent counted from the image's edge; the rest of the page takes the text width.
    fn text(&mut self, kind: Kind, runs: &[Run], para: &Para) -> Result<(), String> {
        let (string, spans, heights) = attributed(kind, runs, para, &self.fonts, false);
        let length = CFAttributedString::length(&string);
        let setter = unsafe { CTFramesetter::with_attributed_string(&string) };
        let margins = look(kind);
        self.space(
            para.before.map_or(margins.before, |v| v as CGFloat),
            para.after.map_or(margins.after, |v| v as CGFloat),
        );
        let strut = heights.strut.0;
        let mut start = 0;
        while start < length {
            if self.open && self.room() < strut {
                self.finish_page();
            }
            self.ensure()?;
            let top = (self.cursor / PX).round() * PX;
            let beside = self.float.filter(|float| float.bottom > top);
            let room = content_height() - top;
            let (x, width, height) = match beside {
                Some(float) => {
                    let rows = ((float.bottom - top) / strut).ceil().max(1.0);
                    let x = if float.side == Align::Left {
                        SIDE + float.width
                    } else {
                        SIDE
                    };
                    (x, content_width() - float.width, (rows * strut).min(room))
                }
                None => (SIDE, content_width(), room),
            };
            let rect = CGRect::new(
                CGPoint::new(x, PAGE.height - TOP - top - height),
                CGSize::new(width, height),
            );
            let path = unsafe { CGPath::with_rect(rect, std::ptr::null()) };
            let frame = unsafe {
                setter.frame(
                    CFRange {
                        location: start,
                        length: 0,
                    },
                    &path,
                    None,
                )
            };
            let mut y = top;
            let mut taken = 0;
            for (line, at) in frame_placed(&frame) {
                let range = unsafe { line.string_range() };
                let (ascent, descent) = heights.line(range);
                if taken > 0 && y + ascent + descent > content_height() + 0.01 {
                    break;
                }
                let origin = CGPoint::new(rect.origin.x + at.x, PAGE.height - TOP - y - ascent);
                CGContext::set_text_position(Some(&self.context), origin.x, origin.y);
                unsafe { line.draw(&self.context) };
                line_links(&line, origin, &spans, self.count - 1, &mut self.links.links);
                y += ascent + descent;
                taken += range.length;
            }
            if taken == 0 {
                if beside.is_some() {
                    self.clear_float();
                    continue;
                }
                if self.cursor > 0.0 {
                    self.finish_page();
                    continue;
                }
                break;
            }
            start += taken;
            self.cursor += y - top;
            if start < length && beside.is_none() {
                let gap = self.gap;
                self.finish_page();
                self.gap = gap;
            }
        }
        Ok(())
    }

    /// An image as Chromium sets it in its line: the size the book gives it, or its own size
    /// in CSS pixels, no wider than the text (Electron's `max-width: 100%`) nor taller than a
    /// page; standing on the line's baseline, placed by the line's alignment. A floating image
    /// sits at its side of the text and the text that follows flows beside it.
    fn image(&mut self, picture: &Picture, bytes: &[u8]) -> Result<(), String> {
        let Some((image, pixels_wide, pixels_high)) = image(bytes) else {
            return Ok(());
        };
        if pixels_wide < 1.0 || pixels_high < 1.0 {
            return Ok(());
        }
        let aspect = pixels_wide / pixels_high;
        let given = (
            picture.width.map(|w| w as CGFloat),
            picture.height.map(|h| h as CGFloat),
        );
        let (mut width, mut height) = match given {
            (Some(width), Some(height)) => (width, height),
            (Some(width), None) => (width, width / aspect),
            (None, Some(height)) => (height * aspect, height),
            (None, None) => (pixels_wide * PX, pixels_high * PX),
        };
        let room = content_width() - picture.left as CGFloat;
        if width > room {
            width = room;
            if given.1.is_none() {
                height = width / aspect;
            }
        }
        if height > content_height() {
            width *= content_height() / height;
            height = content_height();
        }
        if let Some(side) = picture.float {
            self.clear_float();
            if self.cursor > 0.0 {
                self.cursor += self.gap;
                self.gap = 0.0;
            }
            if self.open && self.room() < height {
                self.finish_page();
            }
            self.ensure()?;
            let top = (self.cursor / PX).round() * PX;
            let x = if side == Align::Right {
                SIDE + content_width() - width
            } else {
                SIDE
            };
            let rect = CGRect::new(
                CGPoint::new(x, PAGE.height - TOP - top - height),
                CGSize::new(width, height),
            );
            draw_picture(&self.context, &image, rect);
            self.float = Some(Float {
                side,
                width: width + picture.margin as CGFloat,
                bottom: top + height,
            });
            return Ok(());
        }
        self.clear_float();
        let (line, above) = font_line(&font(false, false, false, BODY_SIZE));
        let total = height.max(above) + (line - above);
        self.space(picture.before as CGFloat, picture.after as CGFloat);
        if self.open && self.room() < total {
            self.finish_page();
        }
        self.ensure()?;
        let top = (self.cursor / PX).round() * PX + (height.max(above) - height);
        let x = SIDE
            + match picture.align {
                Some(Align::Center) => (content_width() - width) / 2.0,
                Some(Align::Right) => content_width() - width,
                _ => picture.left as CGFloat,
            };
        let rect = CGRect::new(
            CGPoint::new(x, PAGE.height - TOP - top - height),
            CGSize::new(width, height),
        );
        draw_picture(&self.context, &image, rect);
        self.cursor += total;
        Ok(())
    }

    /// A table: columns as wide as their widest cell, shrunk in proportion when the table is
    /// wider than the text; rows move to the next page whole when they do not fit. Header
    /// cells are bold and centred; lines are drawn around the cells when the book draws them.
    fn table(
        &mut self,
        rows: &[Vec<Cell>],
        borders: bool,
        collapse: bool,
        para: &Para,
    ) -> Result<(), String> {
        self.clear_float();
        let columns = rows.iter().map(Vec::len).max().unwrap_or(0);
        if columns == 0 {
            return Ok(());
        }
        let pads: Vec<Vec<(CGFloat, CGFloat)>> = rows
            .iter()
            .map(|row| {
                row.iter()
                    .map(|cell| {
                        cell.padding
                            .map_or((0.75, 0.75), |(v, h)| (v as CGFloat, h as CGFloat))
                    })
                    .collect()
            })
            .collect();
        let spacing: CGFloat = if collapse { 0.0 } else { 1.5 };
        let built: Vec<Vec<(CFRetained<CTFramesetter>, isize, Spans, (CGFloat, CGFloat))>> = rows
            .iter()
            .map(|row| {
                row.iter()
                    .map(|cell| {
                        let para = Para {
                            align: cell.align.or(cell.header.then_some(Align::Center)),
                            ..Para::default()
                        };
                        let (string, spans, metrics) =
                            attributed(Kind::Body, &cell.runs, &para, &self.fonts, true);
                        let length = CFAttributedString::length(&string);
                        let setter = unsafe { CTFramesetter::with_attributed_string(&string) };
                        (setter, length, spans, metrics.tallest)
                    })
                    .collect()
            })
            .collect();
        let measure = |setter: &CTFramesetter, length: isize, width: CGFloat| unsafe {
            setter.suggest_frame_size_with_constraints(
                CFRange {
                    location: 0,
                    length,
                },
                None,
                CGSize::new(width, CGFloat::MAX),
                std::ptr::null_mut(),
            )
        };
        let mut natural = vec![0.0; columns];
        for (row, pads) in built.iter().zip(&pads) {
            for (column, ((setter, length, _, _), (_, across))) in row.iter().zip(pads).enumerate()
            {
                let width = (measure(setter, *length, CGFloat::MAX / 4.0).width / PX * 64.0).ceil()
                    / 64.0
                    * PX
                    + 2.0 * across;
                natural[column] = CGFloat::max(natural[column], width);
            }
        }
        let indent = para.left as CGFloat;
        let room = content_width() - indent - spacing * (columns as CGFloat + 1.0);
        let total: CGFloat = natural.iter().sum();
        let widths: Vec<CGFloat> = if total <= room {
            natural
        } else {
            natural.iter().map(|width| width * room / total).collect()
        };
        self.space(
            para.before.unwrap_or(0.0) as CGFloat,
            para.after.unwrap_or(0.0) as CGFloat,
        );
        for (row_index, (row, pads)) in built.iter().zip(&pads).enumerate() {
            let heights: Vec<CGFloat> = row
                .iter()
                .zip(pads)
                .enumerate()
                .map(
                    |(column, ((setter, length, _, (line, _)), (down, across)))| {
                        let line = *line;
                        let text = measure(setter, *length, widths[column] - 2.0 * across).height;
                        (text / line).round().max(1.0) * line + 2.0 * down
                    },
                )
                .collect();
            let rule = if !borders {
                0.0
            } else if collapse {
                0.75
            } else {
                1.5
            };
            let height = heights.iter().copied().fold(0.0, CGFloat::max) + rule + spacing;
            if self.open && self.room() < height {
                self.finish_page();
            }
            self.ensure()?;
            let top = PAGE.height - TOP - (self.cursor / PX).round() * PX - spacing;
            let side = if collapse { rule } else { 0.0 };
            let mut left = SIDE + indent + spacing + side / 2.0;
            for (column, ((setter, length, spans, (_, baseline)), (down, across))) in
                row.iter().zip(pads).enumerate()
            {
                let width = widths[column];
                let cell = CGRect::new(
                    CGPoint::new(left, top - (height - spacing)),
                    CGSize::new(width + side, height - spacing),
                );
                let edge = if collapse { rule } else { rule / 2.0 };
                let inner = CGRect::new(
                    CGPoint::new(cell.origin.x + side / 2.0 + across, cell.origin.y + down),
                    CGSize::new(width - 2.0 * across, cell.size.height - 2.0 * down - edge),
                );
                let path = unsafe { CGPath::with_rect(inner, std::ptr::null()) };
                let frame = unsafe {
                    setter.frame(
                        CFRange {
                            location: 0,
                            length: *length,
                        },
                        &path,
                        None,
                    )
                };
                let (_, first) = frame_lines(&frame);
                let lift = (inner.size.height - first) - baseline;
                CGContext::save_g_state(Some(&self.context));
                CGContext::translate_ctm(Some(&self.context), 0.0, lift);
                unsafe { frame.draw(&self.context) };
                CGContext::restore_g_state(Some(&self.context));
                frame_links(
                    &frame,
                    CGPoint::new(inner.origin.x, inner.origin.y + lift),
                    spans,
                    self.count - 1,
                    &mut self.links.links,
                );
                if borders {
                    self.cell_borders(cell, &rows[row_index][column].border_color);
                }
                left += width + side + spacing;
            }
            self.cursor += height;
        }
        self.cursor += spacing + if borders && collapse { 0.75 } else { 0.0 };
        Ok(())
    }

    /// The lines around a table cell, each side in its colour (black where the book gives
    /// none, Chromium's `currentColor` for black text).
    fn cell_borders(&self, cell: CGRect, colors: &[Option<crate::epub_css::Color>; 4]) {
        let (left, bottom) = (cell.origin.x, cell.origin.y);
        let (right, top) = (left + cell.size.width, bottom + cell.size.height);
        let sides = [
            ((left, top), (right, top)),
            ((right, top), (right, bottom)),
            ((left, bottom), (right, bottom)),
            ((left, top), (left, bottom)),
        ];
        CGContext::save_g_state(Some(&self.context));
        CGContext::set_line_width(Some(&self.context), 0.75);
        CGContext::set_line_cap(Some(&self.context), CGLineCap::Square);
        for (((x0, y0), (x1, y1)), color) in sides.iter().zip(colors) {
            let [red, green, blue, alpha] = color.unwrap_or([0.0, 0.0, 0.0, 1.0]);
            if alpha <= 0.0 {
                continue;
            }
            let context = Some(&*self.context);
            CGContext::set_rgb_stroke_color(
                context,
                red as CGFloat,
                green as CGFloat,
                blue as CGFloat,
                alpha as CGFloat,
            );
            CGContext::begin_path(context);
            CGContext::move_to_point(context, *x0, *y0);
            CGContext::add_line_to_point(context, *x1, *y1);
            CGContext::stroke_path(context);
        }
        CGContext::restore_g_state(Some(&self.context));
    }

    fn rule(&mut self) -> Result<(), String> {
        self.clear_float();
        self.space(0.0, 0.0);
        if self.open && self.room() < 14.0 {
            self.finish_page();
        }
        self.ensure()?;
        let y = PAGE.height - TOP - self.cursor - 7.0;
        CGContext::save_g_state(Some(&self.context));
        CGContext::set_rgb_fill_color(Some(&self.context), 0.6, 0.6, 0.6, 1.0);
        CGContext::fill_rect(
            Some(&self.context),
            CGRect::new(CGPoint::new(SIDE, y), CGSize::new(content_width(), 0.75)),
        );
        CGContext::restore_g_state(Some(&self.context));
        self.cursor += 14.0;
        Ok(())
    }
}

/// The book's chapters as PDF bytes, and the page each chapter starts on (zero-based) by its
/// archive path. A chapter that cannot be read is left out, as Electron leaves out one that
/// does not print.
pub fn render(
    zip: &Zip,
    package: &Package,
) -> Result<(Vec<u8>, HashMap<String, usize>, Links), String> {
    let data = CFMutableData::new(None, 0).ok_or("Could not make the PDF.")?;
    let consumer = CGDataConsumer::with_cf_data(Some(&data)).ok_or("Could not make the PDF.")?;
    let media = CGRect::new(CGPoint::new(0.0, 0.0), PAGE);
    let context = unsafe { CGPDFContextCreate(Some(&consumer), &media, None) }
        .ok_or("Could not make the PDF.")?;
    let mut pages = Pages {
        context,
        count: 0,
        open: false,
        cursor: 0.0,
        gap: 0.0,
        chapter: false,
        lead: 0.0,
        float: None,
        fonts: Fonts::default(),
        links: Links::default(),
    };
    let mut starts = HashMap::new();
    for chapter in &package.spine {
        let Ok(xhtml) = zip.read_text(chapter) else {
            continue;
        };
        let blocks = styled_blocks(&xhtml, chapter, &chapter_styles(zip, &xhtml, chapter));
        pages.fonts.add(zip, chapter_fonts(zip, &xhtml, chapter));
        if blocks.is_empty() {
            continue;
        }
        pages.finish_page();
        pages.chapter = true;
        starts.insert(chapter.clone(), pages.current());
        for block in &blocks {
            match block {
                Block::Text { kind, runs, para } => pages.text(*kind, runs, para)?,
                Block::Table {
                    rows,
                    borders,
                    collapse,
                    para,
                } => pages.table(rows, *borders, *collapse, para)?,
                Block::Anchor(key) => pages.anchor(key),
                Block::Image(picture) => {
                    if let Ok(bytes) = zip.read(&picture.path) {
                        pages.image(picture, &bytes)?;
                    }
                }
                Block::Rule => pages.rule()?,
            }
        }
    }
    pages.finish_page();
    CGPDFContextClose(Some(&pages.context));
    if pages.count == 0 {
        return Err("This EPUB has no printable chapters.".into());
    }
    let links = std::mem::take(&mut pages.links);
    drop(pages);
    Ok((data.to_vec(), starts, links))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_gif_and_svg_images() {
        let gif: &[u8] = b"GIF89a\x02\x00\x01\x00\x80\x00\x00\xff\xff\xff\x00\x00\x00!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x02\x00\x01\x00\x00\x02\x02D\x01\x00;";
        let (gif, width, height) = image(gif).expect("a GIF");
        assert_eq!((width, height), (2.0, 1.0));
        assert!(matches!(gif, Drawing::Bitmap(_)));
        let svg = br#"<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="red"/></svg>"#;
        let (picture, width, height) = image(svg).expect("an SVG");
        assert_eq!((width, height), (40.0, 20.0));
        assert!(matches!(picture, Drawing::Vector(_)));
        assert!(image(b"not an image").is_none());
    }

    #[test]
    fn lines_are_as_tall_as_chromium_makes_them() {
        assert_eq!(font_line(&font(false, false, false, 12.0)), (13.5, 10.5));
        assert_eq!(font_line(&font(false, true, false, 21.6)), (24.75, 19.5));
        let georgia = system("Georgia", false, false, 12.0).expect("Georgia");
        assert_eq!(font_line(&georgia), (14.25, 11.25));
        let runs = [
            Run {
                text: "T".into(),
                size: Some(24.0),
                family: Some(vec!["Georgia".into()]),
                ..Run::default()
            },
            Run {
                text: "he first line, and more lines after it.".into(),
                family: Some(vec!["Georgia".into()]),
                ..Run::default()
            },
        ];
        let (_, _, heights) = attributed(
            Kind::Body,
            &runs,
            &Para::default(),
            &Fonts::default(),
            false,
        );
        assert_eq!(heights.strut, (14.25, 11.25));
        let range = |location, length| CFRange { location, length };
        assert_eq!(heights.line(range(0, 10)), (21.75, 5.25));
        assert_eq!(heights.line(range(10, 10)), (11.25, 3.0));
    }
}
