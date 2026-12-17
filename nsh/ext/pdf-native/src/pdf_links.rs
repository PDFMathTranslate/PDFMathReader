//! Link annotations read from the page dictionaries through Core Graphics:
//! PDFKit resolves a named destination (`/Dest (Card1990.cite)`, which
//! LaTeX writes for every citation) to its page only, while the reader
//! needs the point on it, as pdf.js gives the Electron app.

use std::{
    collections::HashMap,
    ffi::{CStr, c_char, c_void},
    ptr::{self, NonNull},
};

use objc2_core_graphics::{
    CGPDFArray, CGPDFArrayRef, CGPDFDictionary, CGPDFDictionaryRef, CGPDFDocument, CGPDFObject,
    CGPDFObjectRef, CGPDFObjectType, CGPDFPage, CGPDFString, CGPDFStringRef,
};

use crate::glyphs::{self, Crop, Rect};
use crate::links::PageLink;

/// The nesting a name tree may have before it is taken for a cycle.
const MAX_TREE_DEPTH: usize = 32;

fn get(dict: CGPDFDictionaryRef, key: &CStr) -> Option<CGPDFObjectRef> {
    if dict.is_null() {
        return None;
    }
    let mut object: CGPDFObjectRef = ptr::null_mut();
    let key = NonNull::new(key.as_ptr() as *mut c_char)?;
    (unsafe { CGPDFDictionary::object(dict, key, &mut object) } && !object.is_null())
        .then_some(object)
}

fn at(array: CGPDFArrayRef, index: usize) -> Option<CGPDFObjectRef> {
    let mut object: CGPDFObjectRef = ptr::null_mut();
    (unsafe { CGPDFArray::object(array, index, &mut object) } && !object.is_null())
        .then_some(object)
}

fn len(array: CGPDFArrayRef) -> usize {
    unsafe { CGPDFArray::count(array) }
}

fn value<T>(object: CGPDFObjectRef, kind: CGPDFObjectType) -> Option<T> {
    let mut out = std::mem::MaybeUninit::<T>::uninit();
    unsafe { CGPDFObject::value(object, kind, out.as_mut_ptr() as *mut c_void) }
        .then(|| unsafe { out.assume_init() })
}

fn as_dict(object: CGPDFObjectRef) -> Option<CGPDFDictionaryRef> {
    value::<CGPDFDictionaryRef>(object, CGPDFObjectType::Dictionary).filter(|dict| !dict.is_null())
}

fn as_array(object: CGPDFObjectRef) -> Option<CGPDFArrayRef> {
    value::<CGPDFArrayRef>(object, CGPDFObjectType::Array).filter(|array| !array.is_null())
}

/// A number; Core Graphics reads integers as reals too.
fn as_number(object: CGPDFObjectRef) -> Option<f64> {
    value::<f64>(object, CGPDFObjectType::Real).filter(|number| number.is_finite())
}

fn as_name(object: CGPDFObjectRef) -> Option<Vec<u8>> {
    let name = value::<*const c_char>(object, CGPDFObjectType::Name)?;
    (!name.is_null()).then(|| unsafe { CStr::from_ptr(name) }.to_bytes().to_vec())
}

fn as_string(object: CGPDFObjectRef) -> Option<Vec<u8>> {
    let string = value::<CGPDFStringRef>(object, CGPDFObjectType::String)?;
    if string.is_null() {
        return None;
    }
    let bytes = unsafe { CGPDFString::byte_ptr(string) };
    let length = unsafe { CGPDFString::length(string) };
    (!bytes.is_null()).then(|| unsafe { std::slice::from_raw_parts(bytes, length) }.to_vec())
}

/// A destination's key in `/Dests` or the `/Names` tree: a name or a string.
fn as_key(object: CGPDFObjectRef) -> Option<Vec<u8>> {
    as_name(object).or_else(|| as_string(object))
}

/// A destination array, or the `/D` array of a destination dictionary.
fn dest_array(object: CGPDFObjectRef) -> Option<CGPDFArrayRef> {
    as_array(object).or_else(|| {
        as_dict(object)
            .and_then(|dict| get(dict, c"D"))
            .and_then(as_array)
    })
}

/// The document's named destinations: the PDF 1.1 `/Dests` dictionary and
/// the `/Names /Dests` tree, read when a link first names one.
struct Names {
    catalog: CGPDFDictionaryRef,
    table: Option<HashMap<Vec<u8>, CGPDFArrayRef>>,
}

impl Names {
    fn walk(node: CGPDFDictionaryRef, depth: usize, table: &mut HashMap<Vec<u8>, CGPDFArrayRef>) {
        if depth > MAX_TREE_DEPTH {
            return;
        }
        if let Some(names) = get(node, c"Names").and_then(as_array) {
            for pair in (0..len(names) / 2).map(|index| index * 2) {
                let key = at(names, pair).and_then(as_key);
                let dest = at(names, pair + 1).and_then(dest_array);
                if let (Some(key), Some(dest)) = (key, dest) {
                    table.entry(key).or_insert(dest);
                }
            }
        }
        if let Some(kids) = get(node, c"Kids").and_then(as_array) {
            for index in 0..len(kids) {
                if let Some(kid) = at(kids, index).and_then(as_dict) {
                    Self::walk(kid, depth + 1, table);
                }
            }
        }
    }

    fn lookup(&mut self, key: &[u8]) -> Option<CGPDFArrayRef> {
        let catalog = self.catalog;
        let table = self.table.get_or_insert_with(|| {
            let mut table = HashMap::new();
            if let Some(tree) = get(catalog, c"Names")
                .and_then(as_dict)
                .and_then(|names| get(names, c"Dests"))
                .and_then(as_dict)
            {
                Self::walk(tree, 0, &mut table);
            }
            table
        });
        if let Some(dest) = table.get(key) {
            return Some(*dest);
        }
        let dests = get(catalog, c"Dests").and_then(as_dict)?;
        let key = std::ffi::CString::new(key).ok()?;
        get(dests, &key).and_then(dest_array)
    }
}

/// What a page needs to place points of PDF user space on its image.
pub struct PageFrame {
    pub crop: Crop,
    pub turns: i64,
}

impl PageFrame {
    fn size(&self) -> (f64, f64) {
        if self.turns % 2 == 1 {
            (self.crop.h, self.crop.w)
        } else {
            (self.crop.w, self.crop.h)
        }
    }

    fn point(&self, x: f64, y: f64) -> (f64, f64) {
        let (u, v) = glyphs::to_view(x, y, self.crop, 0);
        glyphs::turn_point(u, v, self.crop.w, self.crop.h, self.turns)
    }
}

/// Where a destination array goes: `[page /XYZ left top zoom]`, `/Fit`,
/// `/FitH top`, `/FitV left`, `/FitR left bottom right top` and their
/// `B` forms, as Electron's `destinationPoint` reads them.
struct Target {
    page: u32,
    top: Option<f64>,
    left: Option<f64>,
    zoom: Option<f64>,
}

fn target(
    dest: CGPDFArrayRef,
    pages: &[CGPDFDictionaryRef],
    frame: &dyn Fn(u32) -> Option<PageFrame>,
) -> Option<Target> {
    let first = at(dest, 0)?;
    let page = match as_dict(first) {
        Some(dict) => pages.iter().position(|page| *page == dict)? as u32,
        None => as_number(first).filter(|index| *index >= 0.0)? as u32,
    };
    if page as usize >= pages.len() {
        return None;
    }
    let number = |index: usize| at(dest, index).and_then(as_number);
    let kind = at(dest, 1).and_then(as_name).unwrap_or_default();
    let (x, y, zoom) = match kind.as_slice() {
        b"XYZ" => (number(2), number(3), number(4).filter(|zoom| *zoom > 0.0)),
        b"FitH" | b"FitBH" => (None, number(2), None),
        b"FitV" | b"FitBV" => (number(2), None, None),
        b"FitR" => (number(2), number(5), None),
        _ => (None, None, None),
    };
    let frame = frame(page)?;
    let (width, height) = frame.size();
    let (left, top) = frame.point(
        x.unwrap_or(frame.crop.x),
        y.unwrap_or(frame.crop.y + frame.crop.h),
    );
    Some(Target {
        page,
        top: y.map(|_| top.clamp(0.0, height)),
        left: x.map(|_| left.clamp(0.0, width)),
        zoom,
    })
}

fn rect(annotation: CGPDFDictionaryRef) -> Option<Rect> {
    let rect = get(annotation, c"Rect").and_then(as_array)?;
    let values: Vec<f64> = (0..4)
        .map(|index| at(rect, index).and_then(as_number))
        .collect::<Option<_>>()?;
    let (x0, x1) = (values[0].min(values[2]), values[0].max(values[2]));
    let (y0, y1) = (values[1].min(values[3]), values[1].max(values[3]));
    Some(Rect {
        x: x0,
        y: y0,
        w: x1 - x0,
        h: y1 - y0,
    })
}

/// The link annotations of page `index` (zero-based) of `document`;
/// `frame` gives each page's crop box and rotation, as PDFKit has them.
pub fn page_links(
    document: &CGPDFDocument,
    index: u32,
    frame: &dyn Fn(u32) -> Option<PageFrame>,
) -> Vec<PageLink> {
    let count = CGPDFDocument::number_of_pages(Some(document));
    let pages: Vec<CGPDFDictionaryRef> = (1..=count)
        .map(|number| {
            CGPDFDocument::page(Some(document), number)
                .map_or(ptr::null_mut(), |page| CGPDFPage::dictionary(Some(&page)))
        })
        .collect();
    let Some(page) = pages
        .get(index as usize)
        .copied()
        .filter(|page| !page.is_null())
    else {
        return Vec::new();
    };
    let Some(own) = frame(index) else {
        return Vec::new();
    };
    let mut names = Names {
        catalog: CGPDFDocument::catalog(Some(document)),
        table: None,
    };
    let Some(annots) = get(page, c"Annots").and_then(as_array) else {
        return Vec::new();
    };
    let mut links = Vec::new();
    for position in 0..len(annots) {
        let Some(annotation) = at(annots, position).and_then(as_dict) else {
            continue;
        };
        if get(annotation, c"Subtype").and_then(as_name).as_deref() != Some(b"Link") {
            continue;
        }
        let action = get(annotation, c"A").and_then(as_dict);
        let kind = action
            .and_then(|action| get(action, c"S"))
            .and_then(as_name);
        let mut url = None;
        let mut dest = get(annotation, c"Dest");
        match kind.as_deref() {
            Some(b"GoTo") => dest = action.and_then(|action| get(action, c"D")),
            Some(b"URI") => {
                url = action
                    .and_then(|action| get(action, c"URI"))
                    .and_then(as_string)
                    .map(|bytes| String::from_utf8_lossy(&bytes).trim().to_owned());
            }
            _ => {}
        }
        let array = dest.and_then(|dest| {
            dest_array(dest).or_else(|| as_key(dest).and_then(|key| names.lookup(&key)))
        });
        let goes = array.and_then(|array| target(array, &pages, frame));
        if goes.is_none() && url.is_none() {
            continue;
        }
        let Some(area) = rect(annotation) else {
            continue;
        };
        let upright = glyphs::rect_to_view(area, own.crop, 0);
        let shown = glyphs::turn(upright, own.crop.w, own.crop.h, own.turns);
        links.push(PageLink {
            x: shown.x,
            y: shown.y,
            width: shown.w,
            height: shown.h,
            page: goes.as_ref().map(|goes| goes.page),
            top: goes.as_ref().and_then(|goes| goes.top),
            left: goes.as_ref().and_then(|goes| goes.left),
            zoom: goes.as_ref().and_then(|goes| goes.zoom),
            url,
        });
    }
    links
}
