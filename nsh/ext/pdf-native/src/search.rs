//! Finds a query in a page's text and boxes the matches on the page, in
//! the frame of `PageText.glyphs`: page points from the top left corner of
//! the page as rendered, rotation applied. Text is searched one paragraph
//! block at a time (lines that follow each other closely), as the
//! Electron reader did: a match never spans two blocks, and the lines of a
//! block join with a space, or without one after a line-end hyphen.

use crate::glyphs::{PageText, Rect, TextLine};
use nsh_core::prelude::*;
use regex::{Regex, RegexBuilder};
use unicode_normalization::UnicodeNormalization;

/// How a query matches.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    /// Case, width and spacing ignored (NFKC, lowercase, no whitespace).
    /// Words of a query of several words may come in any order within one
    /// paragraph block, which is then one match.
    Fuzzy,
    /// The query as written, ignoring case.
    Exact,
    /// A regular expression (Rust `regex` syntax), ignoring case.
    Regex,
}

impl Mode {
    /// `"fuzzy"`, `"exact"` or `"regex"`.
    pub fn parse(name: &str) -> Result<Mode, String> {
        match name {
            "fuzzy" => Ok(Mode::Fuzzy),
            "exact" => Ok(Mode::Exact),
            "regex" => Ok(Mode::Regex),
            _ => Err(format!("Unknown search mode {name:?}.")),
        }
    }
}

/// A box in page points, top-left origin.
#[derive(Debug, Clone, Copy, PartialEq, JsObject)]
pub struct SearchRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// One match on a page: a box per line it covers, in reading order.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct SearchMatch {
    /// The zero-based page.
    pub page: u32,
    pub rects: Vec<SearchRect>,
}

/// What the query compiles to.
pub enum Query {
    Pattern(Regex),
    Words(Vec<String>),
}

/// The error text that starts every message about an invalid regular
/// expression, so the interface can tell it from other failures.
pub const INVALID_REGEX: &str = "Invalid regular expression";

fn fold(text: &str) -> String {
    text.nfkc().flat_map(char::to_lowercase).collect()
}

impl Query {
    /// Compiles `query`; `None` when there is nothing to search for.
    pub fn new(query: &str, mode: Mode) -> Result<Option<Query>, String> {
        if query.trim().is_empty() {
            return Ok(None);
        }
        match mode {
            Mode::Fuzzy => {
                let mut words: Vec<String> = Vec::new();
                for word in query.split_whitespace().map(fold) {
                    let word: String = word.chars().filter(|c| !c.is_whitespace()).collect();
                    if !word.is_empty() && !words.contains(&word) {
                        words.push(word);
                    }
                }
                Ok((!words.is_empty()).then_some(Query::Words(words)))
            }
            Mode::Exact | Mode::Regex => {
                let source = if mode == Mode::Exact {
                    regex::escape(query)
                } else {
                    query.to_owned()
                };
                RegexBuilder::new(&source)
                    .case_insensitive(true)
                    .size_limit(1 << 22)
                    .build()
                    .map(|pattern| Some(Query::Pattern(pattern)))
                    .map_err(|error| format!("{INVALID_REGEX}: {error}"))
            }
        }
    }
}

/// A paragraph block's text as searched, with the UTF-16 units of the
/// page text each byte came from.
struct Haystack {
    text: String,
    /// For each char of `text`: its byte offset and its source unit.
    sources: Vec<(usize, u32)>,
}

impl Haystack {
    fn push(&mut self, c: char, unit: u32) {
        self.sources.push((self.text.len(), unit));
        self.text.push(c);
    }

    /// The source units of the bytes `start..end`.
    fn units(&self, start: usize, end: usize) -> impl Iterator<Item = u32> + '_ {
        let first = self.sources.partition_point(|&(byte, _)| byte < start);
        self.sources[first..]
            .iter()
            .take_while(move |&&(byte, _)| byte < end)
            .map(|&(_, unit)| unit)
    }
}

fn is_hyphen(c: char) -> bool {
    matches!(c, '-' | '\u{2010}' | '\u{00ad}')
}

/// The chars of `units[start..end]` with the index of their first unit.
fn chars(units: &[u16], start: u32, end: u32) -> Vec<(u32, char)> {
    let slice = &units[start as usize..(end as usize).min(units.len())];
    let mut offset = start;
    char::decode_utf16(slice.iter().copied())
        .map(|decoded| {
            let c = decoded.unwrap_or(char::REPLACEMENT_CHARACTER);
            let at = offset;
            offset += c.len_utf16() as u32;
            (at, c)
        })
        .collect()
}

fn haystack(units: &[u16], block: &[TextLine], fuzzy: bool) -> Haystack {
    let mut hay = Haystack {
        text: String::new(),
        sources: Vec::new(),
    };
    for (number, line) in block.iter().enumerate() {
        let mut line_chars = chars(units, line.start, line.end);
        while line_chars.last().is_some_and(|&(_, c)| c.is_whitespace()) {
            line_chars.pop();
        }
        let next = block.get(number + 1);
        let next_first = next.and_then(|next| {
            chars(units, next.start, next.end)
                .into_iter()
                .map(|(_, c)| c)
                .find(|c| !c.is_whitespace())
        });
        let hyphenated = line_chars.len() >= 2
            && is_hyphen(line_chars[line_chars.len() - 1].1)
            && line_chars[line_chars.len() - 2].1.is_alphabetic()
            && next_first.is_some_and(char::is_lowercase);
        if hyphenated {
            line_chars.pop();
        }
        for (unit, c) in line_chars {
            if fuzzy {
                if c.is_whitespace() || c == '\u{00ad}' {
                    continue;
                }
                for folded in fold(c.encode_utf8(&mut [0; 4])).chars() {
                    if !folded.is_whitespace() {
                        hay.push(folded, unit);
                    }
                }
            } else {
                hay.push(if c.is_whitespace() { ' ' } else { c }, unit);
            }
        }
        if !fuzzy && next.is_some() && !hyphenated {
            hay.push(' ', line.end);
        }
    }
    hay
}

/// A line's box in the page's upright frame, up to a shift, so that lines
/// run left to right and follow each other downwards whatever the
/// rotation.
fn upright(line: &TextLine, turns: u32) -> Rect {
    let (x, y, w, h) = (line.x, line.y, line.w, line.h);
    match turns % 4 {
        1 => Rect {
            x: y,
            y: -(x + w),
            w: h,
            h: w,
        },
        2 => Rect {
            x: -(x + w),
            y: -(y + h),
            w,
            h,
        },
        3 => Rect {
            x: -(y + h),
            y: x,
            w: h,
            h: w,
        },
        _ => Rect { x, y, w, h },
    }
}

/// Whether `next` continues the paragraph block whose last line is `last`:
/// it starts below it after at most a line's gap, and they overlap
/// horizontally.
fn same_block(last: &Rect, next: &Rect) -> bool {
    let height = last.h.max(next.h);
    let gap = next.y - (last.y + last.h);
    let overlap = (last.x + last.w).min(next.x + next.w) - last.x.max(next.x);
    gap >= -0.5 * height && gap <= 0.8 * height && overlap > 0.0
}

/// Splits the page's lines into paragraph blocks, in text order.
fn blocks(page: &PageText) -> Vec<&[TextLine]> {
    let mut blocks = Vec::new();
    let mut start = 0;
    for index in 1..=page.lines.len() {
        let split = index == page.lines.len()
            || !same_block(
                &upright(&page.lines[index - 1], page.turns),
                &upright(&page.lines[index], page.turns),
            );
        if split {
            blocks.push(&page.lines[start..index]);
            start = index;
        }
    }
    blocks
}

fn glyph(page: &PageText, unit: u32) -> Rect {
    let at = unit as usize * 4;
    match page.glyphs.get(at..at + 4) {
        Some(&[x, y, w, h]) => Rect { x, y, w, h },
        _ => Rect::default(),
    }
}

/// Boxes the units of a match: per line of `block`, the union of the glyph
/// boxes of its units that have ink (a char's box is on its first unit).
fn boxes(page: &PageText, block: &[TextLine], units: &[u32]) -> Vec<SearchRect> {
    let mut rects = Vec::new();
    for line in block {
        let mut bounds: Option<(f64, f64, f64, f64)> = None;
        for &unit in units
            .iter()
            .filter(|&&unit| line.start <= unit && unit < line.end)
        {
            let rect = glyph(page, unit);
            if rect.is_empty() {
                continue;
            }
            let (left, top, right, bottom) = bounds.unwrap_or((
                f64::INFINITY,
                f64::INFINITY,
                f64::NEG_INFINITY,
                f64::NEG_INFINITY,
            ));
            bounds = Some((
                left.min(rect.x),
                top.min(rect.y),
                right.max(rect.x + rect.w),
                bottom.max(rect.y + rect.h),
            ));
        }
        if let Some((left, top, right, bottom)) = bounds {
            rects.push(SearchRect {
                x: left,
                y: top,
                w: right - left,
                h: bottom - top,
            });
        }
    }
    rects
}

/// The matches of `query` on `page`, in text order.
pub fn find(page: &PageText, index: u32, query: &Query) -> Vec<SearchMatch> {
    let units: Vec<u16> = page.text.encode_utf16().collect();
    let fuzzy = matches!(query, Query::Words(_));
    let mut found = Vec::new();
    for block in blocks(page) {
        let hay = haystack(&units, block, fuzzy);
        let mut push = |matched: Vec<u32>| {
            let rects = boxes(page, block, &matched);
            if !rects.is_empty() {
                found.push(SearchMatch { page: index, rects });
            }
        };
        match query {
            Query::Pattern(pattern) => {
                for hit in pattern.find_iter(&hay.text).filter(|hit| !hit.is_empty()) {
                    push(hay.units(hit.start(), hit.end()).collect());
                }
            }
            Query::Words(words) if words.len() == 1 => {
                for (start, word) in hay.text.match_indices(words[0].as_str()) {
                    push(hay.units(start, start + word.len()).collect());
                }
            }
            Query::Words(words) => {
                if words.iter().all(|word| hay.text.contains(word.as_str())) {
                    let mut matched: Vec<u32> = words
                        .iter()
                        .flat_map(|word| hay.text.match_indices(word.as_str()))
                        .flat_map(|(start, word)| hay.units(start, start + word.len()))
                        .collect();
                    matched.sort_unstable();
                    matched.dedup();
                    push(matched);
                }
            }
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::glyphs::page_text;

    /// A page with one 10 by 12 point glyph per char, a line per string,
    /// lines 14 points apart (an empty string leaves a gap), and a break
    /// between lines.
    fn page(lines: &[&str]) -> PageText {
        let mut text = String::new();
        let mut rects = Vec::new();
        for (row, line) in lines.iter().enumerate() {
            if row > 0 {
                text.push('\n');
                rects.push(Rect::default());
            }
            for (column, c) in line.chars().enumerate() {
                text.push(c);
                let rect = if c == ' ' {
                    Rect::default()
                } else {
                    Rect {
                        x: 10.0 * column as f64,
                        y: 14.0 * row as f64,
                        w: 10.0,
                        h: 12.0,
                    }
                };
                rects.extend(std::iter::repeat_n(rect, c.len_utf16()));
            }
        }
        page_text(text, &rects, &rects, 0)
    }

    fn search(page: &PageText, query: &str, mode: Mode) -> Vec<Vec<(f64, f64, f64)>> {
        let query = Query::new(query, mode).unwrap().unwrap();
        find(page, 0, &query)
            .into_iter()
            .map(|found| found.rects.iter().map(|r| (r.x, r.y, r.w)).collect())
            .collect()
    }

    #[test]
    fn fuzzy_ignores_case_and_spaces() {
        let page = page(&["Synthetic Control", "and synthetic con trol"]);
        assert_eq!(
            search(&page, "syntheticcontrol", Mode::Fuzzy),
            [vec![(0.0, 0.0, 170.0)], vec![(40.0, 14.0, 180.0)],]
        );
    }

    #[test]
    fn fuzzy_folds_math_letters_and_wide_forms() {
        let page = page(&["let 𝑥 be ＡＢ"]);
        assert_eq!(search(&page, "x", Mode::Fuzzy), [vec![(40.0, 0.0, 10.0)]]);
        assert_eq!(search(&page, "ab", Mode::Fuzzy).len(), 1);
    }

    #[test]
    fn a_match_spans_lines_of_a_block_but_not_blocks() {
        let page = page(&["the weighted com-", "bination of units", "", "weighted"]);
        assert_eq!(
            search(&page, "combination", Mode::Exact),
            [vec![(130.0, 0.0, 30.0), (0.0, 14.0, 80.0)]]
        );
        assert_eq!(
            search(&page, "units weighted", Mode::Exact),
            Vec::<Vec<_>>::new()
        );
        assert_eq!(search(&page, "of units", Mode::Exact).len(), 1);
    }

    #[test]
    fn words_of_a_fuzzy_query_meet_in_one_block() {
        let page = page(&["control units here", "and treated ones", "", "treated"]);
        let found = search(&page, "treated control", Mode::Fuzzy);
        assert_eq!(found, [vec![(0.0, 0.0, 70.0), (40.0, 14.0, 70.0)]]);
    }

    #[test]
    fn exact_escapes_and_regex_matches_patterns() {
        let page = page(&["a.b axb", "values 12 and 345"]);
        assert_eq!(search(&page, "A.B", Mode::Exact).len(), 1);
        assert_eq!(search(&page, "a.b", Mode::Regex).len(), 2);
        assert_eq!(
            search(&page, r"\d+", Mode::Regex),
            [vec![(70.0, 14.0, 20.0)], vec![(140.0, 14.0, 30.0)]]
        );
    }

    #[test]
    fn bad_patterns_and_empty_queries() {
        let error = Query::new("(", Mode::Regex).err().unwrap();
        assert!(error.starts_with(INVALID_REGEX));
        assert!(Query::new("  ", Mode::Fuzzy).unwrap().is_none());
        assert!(Query::new("(", Mode::Exact).unwrap().is_some());
    }

    #[test]
    fn rotated_lines_still_group_into_blocks() {
        let line = |x: f64, start: u32| TextLine {
            start,
            end: start + 2,
            x,
            y: 0.0,
            w: 12.0,
            h: 20.0,
        };
        let page = PageText {
            text: "ab\ncd".into(),
            glyphs: vec![0.0; 20],
            lines: vec![line(100.0, 0), line(86.0, 3)],
            turns: 1,
        };
        assert_eq!(blocks(&page).len(), 1);
    }
}
