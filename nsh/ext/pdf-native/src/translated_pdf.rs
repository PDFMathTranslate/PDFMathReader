//! The translated PDF Electron's File › View Translated File in Finder and AirDrop Translated
//! File hand over (`document-file-actions.mjs`, `paragraph-pdf.mjs`): each page is the Fast or
//! Precise kernel's translated page where there is one, else the original page, its vectors
//! and images kept, with the Ultra-fast paragraph translations drawn over it as Electron's
//! `paragraphOverlay` draws them: a white box a little larger than the paragraph and the
//! translation wrapped in it, smaller until it fits, in the paragraph's alignment. Electron
//! rasterizes the overlay; here it is Core Text, so the translation stays selectable text.

use crate::OverlayParagraph;

/// The file name of the translated PDF of a document named `name`: `name-translated.pdf`,
/// without path separators.
pub fn file_name(name: &str) -> String {
    let stem = name
        .trim()
        .trim_end_matches(".pdf")
        .trim_end_matches(".PDF");
    let clean: String = stem
        .chars()
        .map(|c| {
            if c == '/' || c == ':' || c.is_control() {
                '-'
            } else {
                c
            }
        })
        .collect();
    let clean = clean.trim();
    format!(
        "{}-translated.pdf",
        if clean.is_empty() { "Document" } else { clean }
    )
}

/// Electron's fitting rule: the box is the paragraph's height, at least 1.1 × its font size.
pub fn box_height(paragraph: &OverlayParagraph) -> f64 {
    paragraph.height.max(paragraph.size * 1.1)
}

/// Electron's padding around the white box: 0.28 × the font size, at least 3 points.
pub fn padding(paragraph: &OverlayParagraph) -> f64 {
    (paragraph.size * 0.28).max(3.0)
}

/// Whether a paragraph's geometry can be drawn (Electron throws on any other).
pub fn valid(paragraph: &OverlayParagraph) -> bool {
    [
        paragraph.x,
        paragraph.y,
        paragraph.width,
        paragraph.height,
        paragraph.size,
    ]
    .iter()
    .all(|value| value.is_finite())
        && paragraph.width > 0.0
        && paragraph.height > 0.0
        && paragraph.size > 0.0
}

#[cfg(target_os = "macos")]
pub use platform::write;

#[cfg(not(target_os = "macos"))]
pub fn write(
    _base: &str,
    _pages: &[crate::TranslatedPage],
    _path: &std::path::Path,
) -> Result<(), String> {
    Err("Translated PDFs are made on macOS only.".into())
}

#[cfg(target_os = "macos")]
mod platform {
    use super::{box_height, padding, valid};
    use crate::{OverlayParagraph, TranslatedPage, store};
    use objc2_core_foundation::{
        CFAttributedString, CFData, CFMutableAttributedString, CFMutableData, CFRange, CFRetained,
        CFString, CGAffineTransform, CGFloat, CGPoint, CGRect, CGSize,
    };
    use objc2_core_graphics::{
        CGContext, CGDataConsumer, CGDataProvider, CGPDFBox, CGPDFContextClose, CGPDFContextCreate,
        CGPDFDocument, CGPDFPage, CGPath,
    };
    use objc2_core_text::{
        CTFont, CTFramesetter, CTParagraphStyle, CTParagraphStyleSetting,
        CTParagraphStyleSpecifier, CTTextAlignment, kCTFontAttributeName,
        kCTParagraphStyleAttributeName,
    };
    use std::collections::HashMap;
    use std::ffi::c_void;
    use std::path::Path;
    use std::ptr::NonNull;

    fn open(id: &str) -> Result<CFRetained<CGPDFDocument>, String> {
        let bytes = std::fs::read(store::document_path(id)?)
            .map_err(|_| "The document is no longer in the library.".to_string())?;
        let data = CFData::from_bytes(&bytes);
        let provider =
            CGDataProvider::with_cf_data(Some(&data)).ok_or("The PDF could not be read.")?;
        CGPDFDocument::with_provider(Some(&provider))
            .ok_or_else(|| "The PDF could not be read.".into())
    }

    /// The page's size as shown: its crop box, turned by its rotation.
    fn shown_size(page: &CGPDFPage) -> CGSize {
        let crop = CGPDFPage::box_rect(Some(page), CGPDFBox::CropBox);
        let turned = CGPDFPage::rotation_angle(Some(page)).rem_euclid(180) == 90;
        if turned {
            CGSize::new(crop.size.height, crop.size.width)
        } else {
            crop.size
        }
    }

    fn attributed(
        paragraph: &OverlayParagraph,
        size: CGFloat,
    ) -> CFRetained<CFMutableAttributedString> {
        let string = CFMutableAttributedString::new(None, 0).expect("an attributed string");
        let length = paragraph.text.encode_utf16().count() as isize;
        let range = CFRange {
            location: 0,
            length,
        };
        let name = if paragraph.bold {
            "Helvetica-Bold"
        } else {
            "Helvetica"
        };
        let font = unsafe { CTFont::with_name(&CFString::from_str(name), size, std::ptr::null()) };
        let alignment = match paragraph.align.as_str() {
            "center" => CTTextAlignment::Center,
            "right" => CTTextAlignment::Right,
            _ => CTTextAlignment::Left,
        };
        let line: CGFloat = size * 1.2;
        let settings = [
            CTParagraphStyleSetting {
                spec: CTParagraphStyleSpecifier::Alignment,
                valueSize: std::mem::size_of::<CTTextAlignment>(),
                value: NonNull::from(&alignment).cast::<c_void>(),
            },
            CTParagraphStyleSetting {
                spec: CTParagraphStyleSpecifier::MinimumLineHeight,
                valueSize: std::mem::size_of::<CGFloat>(),
                value: NonNull::from(&line).cast::<c_void>(),
            },
            CTParagraphStyleSetting {
                spec: CTParagraphStyleSpecifier::MaximumLineHeight,
                valueSize: std::mem::size_of::<CGFloat>(),
                value: NonNull::from(&line).cast::<c_void>(),
            },
        ];
        let style = unsafe { CTParagraphStyle::new(settings.as_ptr(), settings.len()) };
        unsafe {
            CFMutableAttributedString::replace_string(
                Some(&string),
                CFRange {
                    location: 0,
                    length: 0,
                },
                Some(&CFString::from_str(&paragraph.text)),
            );
            CFMutableAttributedString::set_attribute(
                Some(&string),
                range,
                Some(kCTFontAttributeName),
                Some(font.as_ref()),
            );
            CFMutableAttributedString::set_attribute(
                Some(&string),
                range,
                Some(kCTParagraphStyleAttributeName),
                Some(style.as_ref()),
            );
        }
        string
    }

    /// Draws `paragraph` over a page `height` points tall: the white box, then the translation,
    /// half a point smaller each time until all of it fits the box.
    fn overlay(context: &CGContext, paragraph: &OverlayParagraph, height: CGFloat) {
        let room = box_height(paragraph);
        let pad = padding(paragraph);
        let top = height - paragraph.y;
        CGContext::set_rgb_fill_color(Some(context), 1.0, 1.0, 1.0, 1.0);
        CGContext::fill_rect(
            Some(context),
            CGRect::new(
                CGPoint::new(paragraph.x - pad, top - room - pad),
                CGSize::new(paragraph.width + pad * 2.0, room + pad * 2.0),
            ),
        );
        let mut size = paragraph.size;
        let (string, setter) = loop {
            let string = attributed(paragraph, size);
            let setter = unsafe { CTFramesetter::with_attributed_string(&string) };
            let length = CFAttributedString::length(&string);
            let mut fit = CFRange {
                location: 0,
                length: 0,
            };
            let used = unsafe {
                setter.suggest_frame_size_with_constraints(
                    CFRange {
                        location: 0,
                        length,
                    },
                    None,
                    CGSize::new(paragraph.width, CGFloat::MAX),
                    &mut fit,
                )
            };
            if used.height <= room || size <= 1.0 {
                break (string, setter);
            }
            size -= 0.5;
        };
        let _ = string;
        CGContext::set_rgb_fill_color(Some(context), 0.0, 0.0, 0.0, 1.0);
        let rect = CGRect::new(
            CGPoint::new(paragraph.x, top - room),
            CGSize::new(paragraph.width, room),
        );
        let path = unsafe { CGPath::with_rect(rect, std::ptr::null()) };
        let frame = unsafe {
            setter.frame(
                CFRange {
                    location: 0,
                    length: 0,
                },
                &path,
                None,
            )
        };
        unsafe { frame.draw(context) };
    }

    /// Writes the translated PDF of library document `base` to `path`: one page per entry of
    /// `pages`, in order.
    pub fn write(base: &str, pages: &[TranslatedPage], path: &Path) -> Result<(), String> {
        let original = open(base)?;
        let count = CGPDFDocument::number_of_pages(Some(&original));
        if count != pages.len() {
            return Err(
                "The original PDF page count has changed. Reopen the document and try again."
                    .into(),
            );
        }
        let mut kernels: HashMap<&str, CFRetained<CGPDFDocument>> = HashMap::new();
        for page in pages {
            if let Some(id) = page.kernel.as_deref()
                && !kernels.contains_key(id)
            {
                kernels.insert(id, open(id)?);
            }
        }
        let data = CFMutableData::new(None, 0).ok_or("Could not make the PDF.")?;
        let consumer =
            CGDataConsumer::with_cf_data(Some(&data)).ok_or("Could not make the PDF.")?;
        let context = unsafe { CGPDFContextCreate(Some(&consumer), std::ptr::null(), None) }
            .ok_or("Could not make the PDF.")?;
        for (index, entry) in pages.iter().enumerate() {
            let (source, number) = match entry.kernel.as_deref() {
                Some(id) => (&kernels[id], 1),
                None => (&original, index + 1),
            };
            let page = CGPDFDocument::page(Some(source), number)
                .ok_or_else(|| format!("No page {}.", index + 1))?;
            let size = shown_size(&page);
            let media = CGRect::new(CGPoint::new(0.0, 0.0), size);
            unsafe { CGContext::begin_page(Some(&context), &media) };
            CGContext::save_g_state(Some(&context));
            let transform =
                CGPDFPage::drawing_transform(Some(&page), CGPDFBox::CropBox, media, 0, true);
            CGContext::concat_ctm(Some(&context), transform);
            CGContext::draw_pdf_page(Some(&context), Some(&page));
            CGContext::restore_g_state(Some(&context));
            if entry.kernel.is_none() {
                CGContext::set_text_matrix(
                    Some(&context),
                    CGAffineTransform {
                        a: 1.0,
                        b: 0.0,
                        c: 0.0,
                        d: 1.0,
                        tx: 0.0,
                        ty: 0.0,
                    },
                );
                for paragraph in &entry.paragraphs {
                    if !valid(paragraph) {
                        return Err("Invalid translated paragraph geometry.".into());
                    }
                    if !paragraph.text.trim().is_empty() {
                        overlay(&context, paragraph, size.height);
                    }
                }
            }
            CGContext::end_page(Some(&context));
        }
        CGPDFContextClose(Some(&context));
        drop(context);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        std::fs::write(path, data.to_vec()).map_err(|error| error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn paragraph(height: f64, size: f64) -> OverlayParagraph {
        OverlayParagraph {
            x: 10.0,
            y: 20.0,
            width: 100.0,
            height,
            size,
            bold: false,
            align: "left".into(),
            text: "Übersetzung".into(),
        }
    }

    #[test]
    fn names_the_file_after_the_document() {
        assert_eq!(file_name("paper.pdf"), "paper-translated.pdf");
        assert_eq!(file_name("a/b: c"), "a-b- c-translated.pdf");
        assert_eq!(file_name("  "), "Document-translated.pdf");
    }

    #[test]
    fn sizes_the_box_as_electron() {
        assert_eq!(box_height(&paragraph(5.0, 10.0)), 11.0);
        assert_eq!(box_height(&paragraph(40.0, 10.0)), 40.0);
        assert_eq!(padding(&paragraph(40.0, 5.0)), 3.0);
        assert!((padding(&paragraph(40.0, 20.0)) - 5.6).abs() < 1e-9);
        assert!(valid(&paragraph(40.0, 10.0)));
        assert!(!valid(&paragraph(0.0, 10.0)));
        assert!(!valid(&paragraph(f64::NAN, 10.0)));
    }

    /// A PDF of one page per label, each with `Original <label>` near the top, turned by
    /// `rotate`.
    #[cfg(target_os = "macos")]
    fn labelled_pdf(labels: &[&str], rotate: u32) -> Vec<u8> {
        let count = labels.len();
        let mut objects = vec![
            "<< /Type /Catalog /Pages 2 0 R >>".to_owned(),
            format!(
                "<< /Type /Pages /Kids [{}] /Count {count} >>",
                (0..count)
                    .map(|index| format!("{} 0 R", 4 + index * 2))
                    .collect::<Vec<_>>()
                    .join(" ")
            ),
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_owned(),
        ];
        for (index, label) in labels.iter().enumerate() {
            let stream = format!("BT /F1 24 Tf 72 700 Td (Original {label}) Tj ET");
            objects.push(format!(
                "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Rotate {rotate} \
                 /Resources << /Font << /F1 3 0 R >> >> /Contents {} 0 R >>",
                5 + index * 2
            ));
            objects.push(format!(
                "<< /Length {} >>\nstream\n{stream}\nendstream",
                stream.len()
            ));
        }
        let mut pdf = String::from("%PDF-1.4\n");
        let mut offsets = Vec::new();
        for (index, object) in objects.iter().enumerate() {
            offsets.push(pdf.len());
            pdf += &format!("{} 0 obj\n{object}\nendobj\n", index + 1);
        }
        let xref = pdf.len();
        pdf += &format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1);
        for offset in offsets {
            pdf += &format!("{offset:010} 00000 n \n");
        }
        pdf += &format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n",
            objects.len() + 1
        );
        pdf.into_bytes()
    }

    /// Kernel pages replace their pages, paragraph translations become text over the original
    /// pages, and turned pages keep their shown size.
    #[cfg(target_os = "macos")]
    #[test]
    fn writes_kernel_pages_and_paragraph_overlays() {
        use crate::{TranslatedPage, store};
        let dir = std::env::temp_dir().join(format!("pdf-native-test-{}", std::process::id()));
        store::configure(dir.join("data"), dir.join("cache")).unwrap();
        for rotate in [0, 90] {
            let base = store::save(&labelled_pdf(&["one", "two", "three"], rotate)).unwrap();
            let kernel = store::save(&labelled_pdf(&["kernel"], 0)).unwrap();
            let mut overlay = paragraph(30.0, 14.0);
            overlay.x = 60.0;
            overlay.y = 60.0;
            overlay.width = 300.0;
            overlay.text = "Übersetzter Absatz 翻译".into();
            let pages = vec![
                TranslatedPage {
                    kernel: None,
                    paragraphs: vec![overlay],
                },
                TranslatedPage {
                    kernel: Some(kernel.clone()),
                    paragraphs: vec![],
                },
                TranslatedPage {
                    kernel: None,
                    paragraphs: vec![],
                },
            ];
            let path = dir.join(format!("translated-{rotate}.pdf"));
            write(&base, &pages, &path).unwrap();
            let made = store::save(&std::fs::read(&path).unwrap()).unwrap();
            let info = crate::platform::info(&made).unwrap();
            assert_eq!(info.pages.len(), 3);
            let shown = if rotate == 90 {
                (792.0, 612.0)
            } else {
                (612.0, 792.0)
            };
            assert_eq!((info.pages[0].width, info.pages[0].height), shown);
            assert_eq!((info.pages[1].width, info.pages[1].height), (612.0, 792.0));
            let first = crate::platform::page_text(&made, 0).unwrap().text;
            assert!(
                first.contains("Übersetzter Absatz"),
                "rotate {rotate}: {first}"
            );
            assert!(first.contains("翻译"), "rotate {rotate}: {first}");
            let second = crate::platform::page_text(&made, 1).unwrap().text;
            assert!(second.contains("Original kernel"), "{second}");
            let third = crate::platform::page_text(&made, 2).unwrap().text;
            assert!(third.contains("Original three"), "{third}");
            assert!(write(&base, &pages[..2], &path).is_err());
        }
    }
}
