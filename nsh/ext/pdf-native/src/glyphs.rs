//! A page's characters with their boxes, in the frame the rendered page
//! image uses: points from its top left corner, y down, rotation applied.

use nsh_core::prelude::*;

/// A box in page points, top-left origin. An empty box (no width or no
/// height) marks a character without ink, such as a space.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl Rect {
    pub fn is_empty(&self) -> bool {
        self.w <= 0.0 || self.h <= 0.0
    }

    fn right(&self) -> f64 {
        self.x + self.w
    }

    fn bottom(&self) -> f64 {
        self.y + self.h
    }

    fn union(&self, other: &Rect) -> Rect {
        let x = self.x.min(other.x);
        let y = self.y.min(other.y);
        Rect {
            x,
            y,
            w: self.right().max(other.right()) - x,
            h: self.bottom().max(other.bottom()) - y,
        }
    }
}

/// A crop box in PDF user space: origin bottom-left, y up.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Crop {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// One line of a page's text: the characters `start..end` (UTF-16 units of
/// `PageText.text`) and the box around their glyphs.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct TextLine {
    pub start: u32,
    pub end: u32,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// A page's text with a box per UTF-16 unit, for selecting it on the page
/// image.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct PageText {
    /// The page's text as PDFKit reads it.
    pub text: String,
    /// Four numbers (`x, y, width, height`) per UTF-16 unit of `text`, in
    /// page points from the top left corner of the rotated page; all zero
    /// for a character with no glyph.
    pub glyphs: Vec<f64>,
    /// The lines in the text's order.
    pub lines: Vec<TextLine>,
    /// Clockwise quarter turns from the page's upright frame, where lines
    /// run left to right, to the frame of `glyphs` and `lines`.
    pub turns: u32,
}

/// Maps a point of PDF user space onto the rotated page's top-left frame,
/// as `render` draws it: the crop box turned clockwise by `turns` quarter
/// turns.
pub fn to_view(x: f64, y: f64, crop: Crop, turns: i64) -> (f64, f64) {
    let (x, y) = (x - crop.x, y - crop.y);
    match turns.rem_euclid(4) {
        1 => (y, x),
        2 => (crop.w - x, y),
        3 => (crop.h - y, crop.w - x),
        _ => (x, crop.h - y),
    }
}

/// Maps a box of PDF user space (origin bottom-left) onto the rotated
/// page's top-left frame.
pub fn rect_to_view(rect: Rect, crop: Crop, turns: i64) -> Rect {
    if rect.is_empty() || !rect.x.is_finite() || !rect.y.is_finite() {
        return Rect::default();
    }
    let corners = [
        to_view(rect.x, rect.y, crop, turns),
        to_view(rect.right(), rect.bottom(), crop, turns),
    ];
    let x = corners[0].0.min(corners[1].0);
    let y = corners[0].1.min(corners[1].1);
    Rect {
        x,
        y,
        w: (corners[0].0 - corners[1].0).abs(),
        h: (corners[0].1 - corners[1].1).abs(),
    }
}

/// Turns a point of the upright page (`w` by `h` points, top-left origin)
/// clockwise by `turns` quarter turns, onto the rotated page.
pub fn turn_point(u: f64, v: f64, w: f64, h: f64, turns: i64) -> (f64, f64) {
    match turns.rem_euclid(4) {
        1 => (h - v, u),
        2 => (w - u, h - v),
        3 => (v, w - u),
        _ => (u, v),
    }
}

/// Turns a box of the upright page (`w` by `h` points) clockwise by
/// `turns` quarter turns, onto the rotated page.
pub fn turn(rect: Rect, w: f64, h: f64, turns: i64) -> Rect {
    if rect.is_empty() {
        return Rect::default();
    }
    let a = turn_point(rect.x, rect.y, w, h, turns);
    let b = turn_point(rect.right(), rect.bottom(), w, h, turns);
    Rect {
        x: a.0.min(b.0),
        y: a.1.min(b.1),
        w: (a.0 - b.0).abs(),
        h: (a.1 - b.1).abs(),
    }
}

fn is_break(unit: u16) -> bool {
    matches!(unit, 0x0a | 0x0d | 0x2028 | 0x2029)
}

/// Whether `glyph` continues the line whose glyphs so far cover `line`:
/// they overlap vertically by half the smaller height or its middle is
/// inside the line (a comma, a subscript), it does not jump back left, and
/// the gap before it is not a column gutter.
fn continues(line: &Rect, last: &Rect, glyph: &Rect) -> bool {
    let overlap = line.bottom().min(glyph.bottom()) - line.y.max(glyph.y);
    let middle = glyph.y + glyph.h / 2.0;
    let height = line.h.max(glyph.h);
    let level = overlap >= 0.5 * line.h.min(glyph.h) || (line.y < middle && middle < line.bottom());
    level && glyph.x >= last.x - height && glyph.x - last.right() <= 6.0 * height
}

/// Groups characters into lines by their order and their boxes in the
/// upright frame (`upright`), and boxes each line with `view`, the same
/// glyphs in the rotated frame. Line breaks end a line and belong to none;
/// characters without a glyph join the line they are in but add nothing
/// to its box, and none ends a line.
pub fn group_lines(units: &[u16], upright: &[Rect], view: &[Rect]) -> Vec<TextLine> {
    struct Open {
        start: usize,
        end: usize,
        bounds: Rect,
        last: Rect,
        view: Rect,
    }
    fn close(open: Option<Open>, lines: &mut Vec<TextLine>) {
        if let Some(open) = open {
            lines.push(TextLine {
                start: open.start as u32,
                end: open.end as u32,
                x: open.view.x,
                y: open.view.y,
                w: open.view.w,
                h: open.view.h,
            });
        }
    }
    let mut lines = Vec::new();
    let mut open: Option<Open> = None;
    for (index, (&unit, rect)) in units.iter().zip(upright).enumerate() {
        let shown = view.get(index).copied().unwrap_or(*rect);
        if is_break(unit) {
            close(open.take(), &mut lines);
        } else if rect.is_empty() {
            continue;
        } else if let Some(line) = open
            .as_mut()
            .filter(|line| continues(&line.bounds, &line.last, rect))
        {
            line.end = index + 1;
            line.bounds = line.bounds.union(rect);
            line.last = *rect;
            line.view = line.view.union(&shown);
        } else {
            close(open.take(), &mut lines);
            open = Some(Open {
                start: index,
                end: index + 1,
                bounds: *rect,
                last: *rect,
                view: shown,
            });
        }
    }
    close(open, &mut lines);
    lines
}

/// Builds a page's text from PDFKit's string and one box per UTF-16 unit,
/// in the upright frame and in the frame turned by `turns`.
pub fn page_text(text: String, upright: &[Rect], rects: &[Rect], turns: u32) -> PageText {
    let units: Vec<u16> = text.encode_utf16().collect();
    let mut glyphs = Vec::with_capacity(units.len() * 4);
    for index in 0..units.len() {
        let rect = rects.get(index).copied().unwrap_or_default();
        glyphs
            .extend([rect.x, rect.y, rect.w, rect.h].map(|value| (value * 100.0).round() / 100.0));
    }
    let lines = group_lines(&units, &upright[..upright.len().min(units.len())], rects);
    PageText {
        text,
        glyphs,
        lines,
        turns,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: f64, y: f64, w: f64, h: f64) -> Rect {
        Rect { x, y, w, h }
    }

    #[test]
    fn an_upright_page_flips_y() {
        let crop = Crop {
            x: 10.0,
            y: 20.0,
            w: 100.0,
            h: 200.0,
        };
        assert_eq!(to_view(10.0, 220.0, crop, 0), (0.0, 0.0));
        assert_eq!(to_view(110.0, 20.0, crop, 0), (100.0, 200.0));
        assert_eq!(
            rect_to_view(rect(20.0, 200.0, 10.0, 12.0), crop, 0),
            rect(10.0, 8.0, 10.0, 12.0)
        );
    }

    #[test]
    fn quarter_turns_keep_corners_on_the_rotated_page() {
        let crop = Crop {
            x: 0.0,
            y: 0.0,
            w: 100.0,
            h: 200.0,
        };
        assert_eq!(to_view(0.0, 200.0, crop, 1), (200.0, 0.0));
        assert_eq!(to_view(0.0, 0.0, crop, 1), (0.0, 0.0));
        assert_eq!(to_view(0.0, 200.0, crop, 2), (100.0, 200.0));
        assert_eq!(to_view(0.0, 200.0, crop, 3), (0.0, 100.0));
    }

    #[test]
    fn turning_the_upright_frame_matches_mapping_from_user_space() {
        let crop = Crop {
            x: 10.0,
            y: 20.0,
            w: 100.0,
            h: 200.0,
        };
        for turns in 0..4 {
            for (x, y) in [(10.0, 20.0), (37.0, 151.0), (110.0, 220.0)] {
                let (u, v) = to_view(x, y, crop, 0);
                assert_eq!(
                    turn_point(u, v, 100.0, 200.0, turns),
                    to_view(x, y, crop, turns)
                );
            }
        }
    }

    #[test]
    fn empty_boxes_stay_empty() {
        let crop = Crop {
            x: 0.0,
            y: 0.0,
            w: 100.0,
            h: 100.0,
        };
        assert!(rect_to_view(Rect::default(), crop, 1).is_empty());
    }

    fn units(text: &str) -> Vec<u16> {
        text.encode_utf16().collect()
    }

    #[test]
    fn lines_split_at_breaks_and_baselines() {
        let text = units("ab c\nde");
        let rects = [
            rect(0.0, 0.0, 5.0, 10.0),
            rect(5.0, 0.0, 5.0, 10.0),
            Rect::default(),
            rect(14.0, 1.0, 5.0, 9.0),
            Rect::default(),
            rect(0.0, 14.0, 5.0, 10.0),
            rect(5.0, 14.0, 5.0, 10.0),
        ];
        let lines = group_lines(&text, &rects, &rects);
        assert_eq!(lines.len(), 2);
        assert_eq!((lines[0].start, lines[0].end), (0, 4));
        assert_eq!((lines[0].x, lines[0].w, lines[0].h), (0.0, 19.0, 10.0));
        assert_eq!((lines[1].start, lines[1].end, lines[1].y), (5, 7, 14.0));
    }

    #[test]
    fn a_new_baseline_without_a_break_starts_a_line() {
        let text = units("abcd");
        let rects = [
            rect(0.0, 0.0, 5.0, 10.0),
            rect(5.0, 0.0, 5.0, 10.0),
            rect(0.0, 12.0, 5.0, 10.0),
            rect(5.0, 12.0, 5.0, 10.0),
        ];
        let lines = group_lines(&text, &rects, &rects);
        assert_eq!(
            lines.iter().map(|l| (l.start, l.end)).collect::<Vec<_>>(),
            [(0, 2), (2, 4)]
        );
    }

    #[test]
    fn superscripts_stay_on_their_line_and_gutters_split() {
        let text = units("ab2cd");
        let rects = [
            rect(0.0, 0.0, 5.0, 10.0),
            rect(5.0, 0.0, 5.0, 10.0),
            rect(10.0, -2.0, 3.0, 6.0),
            rect(300.0, 0.0, 5.0, 10.0),
            rect(305.0, 0.0, 5.0, 10.0),
        ];
        let lines = group_lines(&text, &rects, &rects);
        assert_eq!(
            lines.iter().map(|l| (l.start, l.end)).collect::<Vec<_>>(),
            [(0, 3), (3, 5)]
        );
    }

    #[test]
    fn commas_below_the_letters_stay_on_the_line() {
        let text = units("a,b");
        let rects = [
            rect(0.0, 0.0, 5.0, 6.0),
            rect(5.0, 5.0, 2.0, 2.0),
            rect(8.0, 0.0, 5.0, 6.0),
        ];
        assert_eq!(group_lines(&text, &rects, &rects).len(), 1);
    }

    #[test]
    fn page_text_has_four_numbers_per_unit() {
        let page = page_text(
            "é𝑥".into(),
            &[rect(1.0, 2.0, 3.0, 4.0)],
            &[rect(1.0, 2.0, 3.0, 4.0)],
            0,
        );
        assert_eq!(page.glyphs.len(), 12);
        assert_eq!(&page.glyphs[..4], &[1.0, 2.0, 3.0, 4.0]);
        assert_eq!(&page.glyphs[4..], &[0.0; 8]);
    }
}
