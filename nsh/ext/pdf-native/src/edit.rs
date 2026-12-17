//! Page edits: a new document made of pages of library documents, in any
//! order, repeated, left out or turned. The result is saved as a new library
//! document under the hash of its bytes, so the render and page text caches
//! of the edited document never show for it; the document it came from stays
//! in the library until the app discards it (its undo history holds it).
//! A document an edit brings into the library is marked history-only
//! (`store::set_history_only`), so a launch can discard the ones an undo
//! history left behind; one the user imported is never marked.

use crate::{PageRef, PdfInfo};

/// Pages of one document at most, as the Electron app allows.
pub const MAX_PAGES: usize = 10_000;

/// Checks the page list before any document is opened.
pub fn validate(pages: &[PageRef]) -> Result<(), String> {
    if pages.is_empty() {
        return Err("A document needs at least one page.".into());
    }
    if pages.len() > MAX_PAGES {
        return Err("Too many pages.".into());
    }
    if pages
        .iter()
        .any(|page| !page.scale.is_finite() || page.scale < 0.05 || page.scale > 20.0)
    {
        return Err("A page scale must be between 0.05 and 20.".into());
    }
    Ok(())
}

/// The page boxes Electron's `scalePage` scales with the page.
const BOXES: [&[u8]; 5] = [b"MediaBox", b"CropBox", b"BleedBox", b"TrimBox", b"ArtBox"];

/// Scales the pages of the PDF `data` by `scales` (one per page, in order) as
/// Electron's `scalePage` does: the content is drawn `scale` times as large
/// from the origin, the page's boxes (inherited ones made its own) and its
/// annotations' rects grow with it. Returns `data` itself when every scale is
/// 1.
pub fn scale_pages(data: Vec<u8>, scales: &[f64]) -> Result<Vec<u8>, String> {
    use lopdf::{Document, Object, Stream, dictionary};

    if scales.iter().all(|scale| (scale - 1.0).abs() <= 1e-12) {
        return Ok(data);
    }
    let mut document = Document::load_mem(&data).map_err(|error| error.to_string())?;
    let pages: Vec<_> = document.get_pages().into_values().collect();
    if pages.len() != scales.len() {
        return Err("The edited document has an unexpected page count.".into());
    }
    let scaled_box = |value: &Object, scale: f64| -> Option<Object> {
        let numbers = value.as_array().ok()?;
        let scaled: Option<Vec<Object>> = numbers
            .iter()
            .map(|number| number.as_float_f64().ok().map(|n| Object::Real(n * scale)))
            .collect();
        scaled.filter(|values| values.len() == 4).map(Object::Array)
    };
    for (page_id, &scale) in pages.iter().zip(scales) {
        if (scale - 1.0).abs() <= 1e-12 {
            continue;
        }
        let mut boxes = Vec::new();
        for name in BOXES {
            let mut node = Some(*page_id);
            while let Some(id) = node {
                let dictionary = document
                    .get_dictionary(id)
                    .map_err(|error| error.to_string())?;
                if let Ok(value) = dictionary.get(name) {
                    let value = match value {
                        Object::Reference(reference) => document
                            .get_object(*reference)
                            .map_err(|error| error.to_string())?
                            .clone(),
                        other => other.clone(),
                    };
                    if let Some(scaled) = scaled_box(&value, scale) {
                        boxes.push((name, scaled));
                    }
                    break;
                }
                node = dictionary
                    .get(b"Parent")
                    .and_then(Object::as_reference)
                    .ok();
            }
        }
        let annotations: Vec<_> = document
            .get_dictionary(*page_id)
            .ok()
            .and_then(|page| page.get(b"Annots").ok())
            .and_then(|value| match value {
                Object::Reference(reference) => document.get_object(*reference).ok(),
                other => Some(other),
            })
            .and_then(|value| value.as_array().ok())
            .map(|items| {
                items
                    .iter()
                    .filter_map(|item| item.as_reference().ok())
                    .collect()
            })
            .unwrap_or_default();
        for id in annotations {
            if let Ok(annotation) = document.get_dictionary_mut(id) {
                for key in [b"Rect".as_slice(), b"QuadPoints".as_slice()] {
                    let scaled = annotation.get(key).ok().and_then(|value| {
                        let numbers = value.as_array().ok()?;
                        numbers
                            .iter()
                            .map(|n| n.as_float_f64().ok().map(|n| Object::Real(n * scale)))
                            .collect::<Option<Vec<_>>>()
                    });
                    if let Some(values) = scaled {
                        annotation.set(key, Object::Array(values));
                    }
                }
            }
        }
        let before = document.add_object(Stream::new(
            dictionary! {},
            format!("q {scale} 0 0 {scale} 0 0 cm\n").into_bytes(),
        ));
        let after = document.add_object(Stream::new(dictionary! {}, b"\nQ\n".to_vec()));
        let page = document
            .get_dictionary_mut(*page_id)
            .map_err(|error| error.to_string())?;
        let mut contents = vec![Object::Reference(before)];
        match page.get(b"Contents") {
            Ok(Object::Array(items)) => contents.extend(items.iter().cloned()),
            Ok(other) => contents.push(other.clone()),
            Err(_) => {}
        }
        contents.push(Object::Reference(after));
        page.set("Contents", Object::Array(contents));
        for (name, value) in boxes {
            page.set(name, value);
        }
    }
    let mut bytes = Vec::new();
    document
        .save_to(&mut bytes)
        .map_err(|error| error.to_string())?;
    Ok(bytes)
}

/// Whether position `index` takes a copy of its page: pages of another
/// document, and pages an earlier position of the edited document already
/// uses. The first use moves the page itself, so outline entries and links
/// keep finding it.
pub fn repeats(pages: &[PageRef], index: usize, base: &str) -> bool {
    let page = &pages[index];
    page.doc != base
        || pages[..index]
            .iter()
            .any(|earlier| earlier.doc == page.doc && earlier.page == page.page)
}

#[cfg(target_os = "macos")]
pub fn edit(base: &str, pages: &[PageRef]) -> Result<PdfInfo, String> {
    use std::collections::HashMap;

    use objc2::{AllocAnyThread, rc::Retained};
    use objc2_foundation::{NSCopying, NSString, NSURL};
    use objc2_pdf_kit::{PDFDocument, PDFPage};

    use crate::store;

    validate(pages)?;
    let open = |id: &str| -> Result<Retained<PDFDocument>, String> {
        let path = store::document_path(id)?;
        if !path.exists() {
            return Err("The document is no longer in the library.".into());
        }
        let path = path.to_str().ok_or("The library path is not UTF-8.")?;
        let url = NSURL::fileURLWithPath(&NSString::from_str(path));
        let document = unsafe { PDFDocument::initWithURL(PDFDocument::alloc(), &url) }
            .ok_or("PDFKit could not open the document.")?;
        if unsafe { document.isLocked() } {
            return Err("Password-protected documents cannot be edited.".into());
        }
        Ok(document)
    };
    let page_of = |document: &PDFDocument, index: u32| -> Result<Retained<PDFPage>, String> {
        if index as usize >= unsafe { document.pageCount() } {
            return Err(format!("No page {}.", index + 1));
        }
        unsafe { document.pageAtIndex(index as usize) }
            .ok_or_else(|| format!("No page {}.", index + 1))
    };

    let document = open(base)?;
    let mut others: HashMap<&str, Retained<PDFDocument>> = HashMap::new();
    for page in pages {
        if page.doc != base && !others.contains_key(page.doc.as_str()) {
            others.insert(&page.doc, open(&page.doc)?);
        }
    }
    let sequence = pages
        .iter()
        .enumerate()
        .map(|(index, page)| {
            let source = if page.doc == base {
                &document
            } else {
                &others[page.doc.as_str()]
            };
            let original = page_of(source, page.page)?;
            let placed = if repeats(pages, index, base) {
                original.copy()
            } else {
                original
            };
            if page.turns % 4 != 0 {
                let rotation = unsafe { placed.rotation() } + 90 * (page.turns % 4) as isize;
                unsafe { placed.setRotation(rotation.rem_euclid(360)) };
            }
            Ok(placed)
        })
        .collect::<Result<Vec<_>, String>>()?;
    for index in (0..unsafe { document.pageCount() }).rev() {
        unsafe { document.removePageAtIndex(index) };
    }
    for (index, page) in sequence.iter().enumerate() {
        unsafe { document.insertPage_atIndex(page, index) };
    }
    let data = unsafe { document.dataRepresentation() }
        .ok_or("PDFKit could not write the edited document.")?
        .to_vec();
    let scales: Vec<f64> = pages.iter().map(|page| page.scale).collect();
    let data = scale_pages(data, &scales)?;
    let fresh = !store::document_path(&store::document_id(&data))?.exists();
    let id = store::save(&data)?;
    if fresh {
        store::set_history_only(&id, true)?;
    }
    store::set_title(&id, &store::title(base))?;
    crate::platform::info(&id)
}

#[cfg(not(target_os = "macos"))]
pub fn edit(_base: &str, pages: &[PageRef]) -> Result<PdfInfo, String> {
    validate(pages)?;
    Err("Page edits are only implemented on macOS in this pilot.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn page(doc: &str, page: u32) -> PageRef {
        PageRef {
            doc: doc.into(),
            page,
            turns: 0,
            scale: 1.0,
        }
    }

    #[test]
    fn a_scale_out_of_range_is_refused() {
        let mut tiny = page("a", 0);
        tiny.scale = 0.0;
        assert!(validate(&[tiny]).is_err());
    }

    #[test]
    fn only_later_uses_and_other_documents_are_copies() {
        let pages = [page("a", 2), page("a", 0), page("a", 2), page("b", 0)];
        let copies: Vec<bool> = (0..pages.len())
            .map(|index| repeats(&pages, index, "a"))
            .collect();
        assert_eq!(copies, [false, false, true, true]);
    }

    #[test]
    fn an_empty_document_is_refused() {
        assert!(validate(&[]).is_err());
        assert!(validate(&[page("a", 0)]).is_ok());
    }

    #[cfg(target_os = "macos")]
    mod pdfkit {
        use super::*;
        use crate::store;

        /// A PDF of Letter pages whose text is `Page <label>` for each label.
        fn labelled_pdf(labels: &[&str]) -> Vec<u8> {
            let mut objects = vec![
                "<< /Type /Catalog /Pages 2 0 R >>".to_owned(),
                String::new(),
                "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_owned(),
            ];
            let mut kids = Vec::new();
            for label in labels {
                let stream = format!("BT /F1 24 Tf 72 700 Td (Page {label}) Tj ET");
                let page_id = objects.len() + 1;
                kids.push(format!("{page_id} 0 R"));
                objects.push(format!(
                    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] \
                     /Resources << /Font << /F1 3 0 R >> >> /Contents {} 0 R >>",
                    page_id + 1
                ));
                objects.push(format!(
                    "<< /Length {} >>\nstream\n{stream}\nendstream",
                    stream.len()
                ));
            }
            objects[1] = format!(
                "<< /Type /Pages /Kids [{}] /Count {} >>",
                kids.join(" "),
                labels.len()
            );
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

        fn texts(id: &str) -> Vec<String> {
            let count = crate::platform::info(id).unwrap().pages.len() as u32;
            (0..count)
                .map(|index| {
                    crate::platform::page_text(id, index)
                        .unwrap()
                        .text
                        .trim()
                        .to_owned()
                })
                .collect()
        }

        static SERIAL: std::sync::Mutex<()> = std::sync::Mutex::new(());

        /// Configures the store for this test process and holds the other
        /// tests off, as a sweep discards what they make.
        fn configure() -> std::sync::MutexGuard<'static, ()> {
            let guard = SERIAL
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            let dir = std::env::temp_dir().join(format!("pdf-native-test-{}", std::process::id()));
            store::configure(dir.join("data"), dir.join("cache")).unwrap();
            guard
        }

        #[test]
        fn pages_move_repeat_drop_and_turn() {
            let _serial = configure();
            let base = store::save(&labelled_pdf(&["1", "2", "3"])).unwrap();
            store::set_title(&base, "paper.pdf").unwrap();
            let mut turned = page(&base, 0);
            turned.turns = 1;
            let info = edit(&base, &[page(&base, 2), turned, page(&base, 2)]).unwrap();
            assert_ne!(info.id, base);
            assert_eq!(info.title, "paper");
            assert_eq!(texts(&info.id), ["Page 3", "Page 1", "Page 3"]);
            let sizes: Vec<(f64, f64)> = info.pages.iter().map(|p| (p.width, p.height)).collect();
            assert_eq!(sizes, [(612.0, 792.0), (792.0, 612.0), (612.0, 792.0)]);
            assert_eq!(texts(&base), ["Page 1", "Page 2", "Page 3"]);
        }

        #[test]
        fn pages_of_another_document_are_inserted() {
            let _serial = configure();
            let base = store::save(&labelled_pdf(&["A", "B"])).unwrap();
            let other = store::save(&labelled_pdf(&["X", "Y", "Z"])).unwrap();
            let info = edit(&base, &[page(&base, 0), page(&other, 2), page(&base, 1)]).unwrap();
            assert_eq!(texts(&info.id), ["Page A", "Page Z", "Page B"]);
        }

        #[test]
        fn missing_pages_are_refused() {
            let _serial = configure();
            let base = store::save(&labelled_pdf(&["only"])).unwrap();
            assert!(edit(&base, &[page(&base, 1)]).is_err());
            assert!(edit(&base, &[page("0123456789abcdef", 0)]).is_err());
        }

        #[test]
        fn discarded_documents_leave_the_library() {
            let _serial = configure();
            let id = store::save(&labelled_pdf(&["gone"])).unwrap();
            crate::platform::render(&id, 0, 64).unwrap();
            store::save_annotations(&id, "[]").unwrap();
            crate::discard(&id).unwrap();
            assert!(!store::document_path(&id).unwrap().exists());
            assert!(crate::platform::info(&id).is_err());
        }

        #[test]
        fn a_sweep_discards_only_unkept_edits() {
            let _serial = configure();
            let imported = store::save(&labelled_pdf(&["sweep 1", "sweep 2"])).unwrap();
            let kept = edit(&imported, &[page(&imported, 1), page(&imported, 0)]).unwrap();
            let left = edit(&imported, &[page(&imported, 1)]).unwrap();
            let marks = store::history_only().unwrap();
            assert!(marks.contains(&kept.id) && marks.contains(&left.id));
            assert!(!marks.contains(&imported));
            let swept = crate::sweep_history(&[kept.id.clone()]).unwrap();
            assert!(swept.contains(&left.id));
            assert!(!swept.contains(&kept.id) && !swept.contains(&imported));
            assert!(!store::document_path(&left.id).unwrap().exists());
            assert!(store::document_path(&kept.id).unwrap().exists());
            assert!(store::document_path(&imported).unwrap().exists());
            assert!(!store::history_only().unwrap().contains(&left.id));
        }

        #[test]
        fn an_import_claims_an_edited_document() {
            let _serial = configure();
            let base = store::save(&labelled_pdf(&["claim 1", "claim 2"])).unwrap();
            let edited = edit(&base, &[page(&base, 1), page(&base, 0)]).unwrap();
            let bytes = std::fs::read(store::document_path(&edited.id).unwrap()).unwrap();
            assert_eq!(crate::import(&bytes, "edited.pdf").unwrap().id, edited.id);
            assert!(!store::history_only().unwrap().contains(&edited.id));
            assert!(
                crate::sweep_history(&[])
                    .unwrap()
                    .iter()
                    .all(|id| id != &edited.id)
            );
            assert!(store::document_path(&edited.id).unwrap().exists());
        }

        #[test]
        fn a_scaled_page_grows_with_its_text() {
            let _serial = configure();
            let base = store::save(&labelled_pdf(&["small", "large"])).unwrap();
            let mut large = page(&base, 1);
            large.scale = 2.0;
            let edited = edit(&base, &[page(&base, 0), large]).unwrap();
            assert_eq!(
                (edited.pages[0].width, edited.pages[0].height),
                (612.0, 792.0)
            );
            assert_eq!(
                (edited.pages[1].width, edited.pages[1].height),
                (1224.0, 1584.0)
            );
            let text = crate::platform::page_text(&edited.id, 1).unwrap();
            assert!(text.text.contains("large"));
        }
    }
}
