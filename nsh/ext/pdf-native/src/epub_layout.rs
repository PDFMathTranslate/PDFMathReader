//! A book's chapters laid out on A5 pages with Core Text, with Electron's print margins
//! (0.6 in top and bottom, 0.55 in left and right) and Chromium's default type: Times at 12 pt,
//! headings at Chromium's sizes and margins, code in Courier. Each chapter starts on a new
//! page; text flows across pages, an image is scaled to fit the text width and a page, and a
//! rule is a thin grey line. The text is real text in the PDF, so it can be selected,
//! searched and translated like any other document's.

use crate::epub::{Block, Kind, Package, Run, Zip, chapter_blocks};
use objc2_core_foundation::{
    CFAttributedString, CFData, CFMutableAttributedString, CFMutableData, CFNumber, CFRange,
    CFRetained, CFString, CGAffineTransform, CGFloat, CGPoint, CGRect, CGSize,
};
use objc2_core_graphics::{
    CGColorRenderingIntent, CGContext, CGDataConsumer, CGDataProvider, CGImage,
    CGPDFContextBeginPage, CGPDFContextClose, CGPDFContextCreate, CGPDFContextEndPage, CGPath,
};
use objc2_core_text::{
    CTFont, CTFramesetter, CTParagraphStyle, CTParagraphStyleSetting, CTParagraphStyleSpecifier,
    kCTBaselineOffsetAttributeName, kCTFontAttributeName, kCTParagraphStyleAttributeName,
};
use std::collections::HashMap;
use std::ffi::c_void;
use std::ptr::NonNull;

/// A5 in points.
const PAGE: CGSize = CGSize {
    width: 419.53,
    height: 595.28,
};
const TOP: CGFloat = 43.2;
const BOTTOM: CGFloat = 43.2;
const SIDE: CGFloat = 39.6;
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
    bold: bool,
    italic: bool,
}

fn look(kind: Kind) -> Look {
    let plain = |size: CGFloat, margin: CGFloat| Look {
        size,
        before: margin,
        after: margin,
        indent: 0.0,
        bold: false,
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
            Look {
                bold: true,
                ..plain(size, size * margin)
            }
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
        (false, false, false) => "TimesNewRomanPSMT",
        (false, true, false) => "TimesNewRomanPS-BoldMT",
        (false, false, true) => "TimesNewRomanPS-ItalicMT",
        (false, true, true) => "TimesNewRomanPS-BoldItalicMT",
        (true, false, false) => "CourierNewPSMT",
        (true, true, false) => "CourierNewPS-BoldMT",
        (true, false, true) => "CourierNewPS-ItalicMT",
        (true, true, true) => "CourierNewPS-BoldItalicMT",
    };
    unsafe { CTFont::with_name(&CFString::from_str(name), size, std::ptr::null()) }
}

fn paragraph_style(look: &Look) -> CFRetained<CTParagraphStyle> {
    let values: [CGFloat; 2] = [look.indent, look.indent];
    let specs = [
        CTParagraphStyleSpecifier::FirstLineHeadIndent,
        CTParagraphStyleSpecifier::HeadIndent,
    ];
    let settings: Vec<CTParagraphStyleSetting> = specs
        .iter()
        .zip(values.iter())
        .map(|(spec, value)| CTParagraphStyleSetting {
            spec: *spec,
            valueSize: std::mem::size_of::<CGFloat>(),
            value: NonNull::from(value).cast::<c_void>(),
        })
        .collect();
    unsafe { CTParagraphStyle::new(settings.as_ptr(), settings.len()) }
}

fn utf16_len(text: &str) -> isize {
    text.encode_utf16().count() as isize
}

/// A paragraph as an attributed string: each run in its font, superscripts and subscripts
/// smaller and raised or lowered, the whole with the paragraph's style.
fn attributed(kind: Kind, runs: &[Run]) -> CFRetained<CFMutableAttributedString> {
    let look = look(kind);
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
    let style = paragraph_style(&look);
    let mut start = 0;
    for run in runs {
        let length = utf16_len(&run.text);
        let range = CFRange {
            location: start,
            length,
        };
        start += length;
        let size = if run.script != 0 {
            look.size * 0.75
        } else if run.mono && kind != Kind::Pre {
            look.size * 0.8125
        } else {
            look.size
        };
        let font = font(
            run.mono || kind == Kind::Pre,
            run.bold || look.bold,
            run.italic || look.italic,
            size,
        );
        unsafe {
            CFMutableAttributedString::set_attribute(
                Some(&string),
                range,
                Some(kCTFontAttributeName),
                Some(font.as_ref()),
            );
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
    string
}

fn image(bytes: &[u8]) -> Option<CFRetained<CGImage>> {
    let data = CFData::from_bytes(bytes);
    let provider = CGDataProvider::with_cf_data(Some(&data))?;
    let intent = CGColorRenderingIntent::RenderingIntentDefault;
    unsafe {
        if bytes.starts_with(b"\x89PNG") {
            CGImage::with_png_data_provider(Some(&provider), std::ptr::null(), true, intent)
        } else if bytes.starts_with(&[0xff, 0xd8]) {
            CGImage::with_jpeg_data_provider(Some(&provider), std::ptr::null(), true, intent)
        } else {
            None
        }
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
            self.cursor = 0.0;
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
    }

    /// Opens the space between the block above and one with margins `before` and `after`.
    fn space(&mut self, before: CGFloat, after: CGFloat) {
        if self.cursor > 0.0 {
            self.cursor += self.gap.max(before);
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

    fn text(&mut self, kind: Kind, runs: &[Run]) -> Result<(), String> {
        let string = attributed(kind, runs);
        let length = CFAttributedString::length(&string);
        let setter = unsafe { CTFramesetter::with_attributed_string(&string) };
        let margins = look(kind);
        let line = margins.size * 1.3;
        self.space(margins.before, margins.after);
        let mut start = 0;
        while start < length {
            if self.open && self.room() < line {
                self.finish_page();
            }
            self.ensure()?;
            let rect = CGRect::new(
                CGPoint::new(SIDE, BOTTOM),
                CGSize::new(content_width(), self.room()),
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
            let shown = unsafe { frame.visible_string_range() };
            if shown.length == 0 {
                if self.cursor > 0.0 {
                    self.finish_page();
                    continue;
                }
                break;
            }
            unsafe { frame.draw(&self.context) };
            let used = unsafe {
                setter.suggest_frame_size_with_constraints(
                    shown,
                    None,
                    CGSize::new(content_width(), CGFloat::MAX),
                    std::ptr::null_mut(),
                )
            };
            start += shown.length;
            if start < length {
                let gap = self.gap;
                self.finish_page();
                self.gap = gap;
            } else {
                self.cursor += used.height.ceil();
            }
        }
        Ok(())
    }

    fn image(&mut self, bytes: &[u8]) -> Result<(), String> {
        let Some(image) = image(bytes) else {
            return Ok(());
        };
        let (pixels_wide, pixels_high) = (
            CGImage::width(Some(&image)) as CGFloat,
            CGImage::height(Some(&image)) as CGFloat,
        );
        if pixels_wide < 1.0 || pixels_high < 1.0 {
            return Ok(());
        }
        let scale = (0.75f64)
            .min(content_width() / pixels_wide)
            .min(content_height() / pixels_high);
        let (width, height) = (pixels_wide * scale, pixels_high * scale);
        self.space(6.0, 6.0);
        if self.open && self.room() < height {
            self.finish_page();
        }
        self.ensure()?;
        let top = PAGE.height - TOP - self.cursor;
        let rect = CGRect::new(
            CGPoint::new(SIDE + (content_width() - width) / 2.0, top - height),
            CGSize::new(width, height),
        );
        CGContext::draw_image(Some(&self.context), rect, Some(&image));
        self.cursor += height;
        Ok(())
    }

    fn rule(&mut self) -> Result<(), String> {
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
pub fn render(zip: &Zip, package: &Package) -> Result<(Vec<u8>, HashMap<String, usize>), String> {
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
    };
    let mut starts = HashMap::new();
    for chapter in &package.spine {
        let Ok(xhtml) = zip.read_text(chapter) else {
            continue;
        };
        let blocks = chapter_blocks(&xhtml, chapter);
        if blocks.is_empty() {
            continue;
        }
        pages.finish_page();
        starts.insert(chapter.clone(), pages.current());
        for block in &blocks {
            match block {
                Block::Text { kind, runs } => pages.text(*kind, runs)?,
                Block::Image(path) => {
                    if let Ok(bytes) = zip.read(path) {
                        pages.image(&bytes)?;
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
    drop(pages);
    Ok((data.to_vec(), starts))
}
