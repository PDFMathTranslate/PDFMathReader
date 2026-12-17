//! Joins the lines of a page into paragraphs.

const TERMINALS: [char; 8] = ['.', '!', '?', ':', '。', '！', '？', '：'];

/// Where a line sits on its page, in points with y growing upwards.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Geometry {
    pub left: f64,
    pub bottom: f64,
    pub height: f64,
}

/// One line of a page, in reading order.
#[derive(Debug, Clone, PartialEq)]
pub struct Line {
    pub text: String,
    /// `None` when only the text is known.
    pub geometry: Option<Geometry>,
}

fn is_cjk(c: char) -> bool {
    matches!(
        c as u32,
        0x3000..=0x303F | 0x3040..=0x30FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xAC00..=0xD7AF | 0xFF00..=0xFFEF
    )
}

/// The usual line pitch: the 25th percentile of the steps between lines,
/// which stays the body text's pitch on pages with many paragraph gaps.
fn usual_pitch(mut steps: Vec<f64>) -> Option<f64> {
    if steps.is_empty() {
        return None;
    }
    steps.sort_by(f64::total_cmp);
    Some(steps[steps.len() / 4])
}

/// A typical full line's length: the 80th percentile of non-empty lines.
fn typical_width(lines: &[Line]) -> f64 {
    let mut widths: Vec<usize> = lines
        .iter()
        .map(|line| line.text.trim().chars().count())
        .filter(|&width| width > 0)
        .collect();
    if widths.is_empty() {
        return 0.0;
    }
    widths.sort_unstable();
    widths[(widths.len() * 4 / 5).min(widths.len() - 1)] as f64
}

fn join(paragraph: &mut String, line: &str) {
    let Some(last) = paragraph.chars().last() else {
        paragraph.push_str(line);
        return;
    };
    let first = line.chars().next().unwrap_or(' ');
    let before_hyphen = paragraph.chars().rev().nth(1).unwrap_or(' ');
    if last == '-' && before_hyphen.is_alphabetic() && first.is_lowercase() {
        paragraph.pop();
    } else if !(is_cjk(last) && is_cjk(first)) {
        paragraph.push(' ');
    }
    paragraph.push_str(line);
}

fn worth_translating(text: &str) -> bool {
    text.chars().filter(|c| c.is_alphabetic()).count() >= 3
}

/// Whether the layout puts `next` in a new paragraph after `previous`: a
/// gap well above the usual line pitch (a blank line, paragraph spacing, a
/// new column), a change of font size (a heading), or an indented first
/// line after a finished sentence.
fn layout_breaks(previous: Geometry, next: Geometry, pitch: f64, previous_text: &str) -> bool {
    let step = previous.bottom - next.bottom;
    let resized = (next.height - previous.height).abs() > 0.25 * previous.height.max(next.height);
    let indented =
        next.left > previous.left + 0.8 * next.height && previous_text.ends_with(TERMINALS);
    step < 0.0 || step > pitch * 1.35 || resized || indented
}

/// Paragraphs of `lines`. Besides the layout's breaks, a short line ends a
/// paragraph when it ends a sentence or is much shorter than a full line
/// (a heading or a caption). Words broken by a hyphen at a line's end are
/// joined again, CJK lines join without a space, and short lines and
/// paragraphs with fewer than three letters (page numbers, lone symbols)
/// are left out.
pub fn paragraphs(lines: &[Line]) -> Vec<String> {
    let typical = typical_width(lines);
    let pitch = usual_pitch(
        lines
            .windows(2)
            .filter_map(|pair| Some(pair[0].geometry?.bottom - pair[1].geometry?.bottom))
            .filter(|&step| step > 0.0)
            .collect(),
    )
    .unwrap_or(f64::INFINITY);
    let mut out = Vec::new();
    let mut current = String::new();
    let mut previous: Option<&Line> = None;
    let mut flush = |current: &mut String| {
        if worth_translating(current) {
            out.push(std::mem::take(current));
        } else {
            current.clear();
        }
    };
    for line in lines {
        let text = line.text.trim();
        let width = text.chars().count() as f64;
        if text.is_empty() || (width < typical * 0.6 && !worth_translating(text)) {
            flush(&mut current);
            previous = None;
            continue;
        }
        if let (Some(before), Some(next)) = (previous.and_then(|line| line.geometry), line.geometry)
        {
            if layout_breaks(
                before,
                next,
                pitch,
                previous.map_or("", |line| line.text.trim()),
            ) {
                flush(&mut current);
            }
        }
        join(&mut current, text);
        if width < typical * 0.85 && (text.ends_with(TERMINALS) || width < typical * 0.6) {
            flush(&mut current);
        }
        previous = Some(line);
    }
    flush(&mut current);
    out
}

#[cfg(test)]
mod tests {
    use super::{Geometry, Line, paragraphs};

    fn text_lines(text: &str) -> Vec<Line> {
        text.lines()
            .map(|line| Line {
                text: line.to_owned(),
                geometry: None,
            })
            .collect()
    }

    fn placed(lines: &[(&str, f64, f64, f64)]) -> Vec<Line> {
        lines
            .iter()
            .map(|&(text, left, bottom, height)| Line {
                text: text.to_owned(),
                geometry: Some(Geometry {
                    left,
                    bottom,
                    height,
                }),
            })
            .collect()
    }

    #[test]
    fn joins_wrapped_lines_and_splits_at_short_sentence_ends() {
        let text = "1 Introduction\n\
            Reading papers in another language takes time and the formu-\n\
            las make machine translation harder than it should be for\n\
            most readers today.\n\
            We propose a reader that translates as you read, keeping the\n\
            layout of every page intact for all of its content.\n\
            12";
        assert_eq!(
            paragraphs(&text_lines(text)),
            vec![
                "1 Introduction",
                "Reading papers in another language takes time and the formulas make machine translation harder than it should be for most readers today.",
                "We propose a reader that translates as you read, keeping the layout of every page intact for all of its content.",
            ]
        );
    }

    #[test]
    fn keeps_cjk_text_unspaced() {
        assert_eq!(
            paragraphs(&text_lines(
                "这是一段很长的中文文本，它在这一行\n被换行了。"
            )),
            vec!["这是一段很长的中文文本，它在这一行被换行了。"]
        );
    }

    #[test]
    fn a_wider_gap_starts_a_paragraph_even_after_a_full_line() {
        let lines = placed(&[
            (
                "Reading papers in another language takes time, and formulas make",
                72.0,
                724.0,
                12.0,
            ),
            (
                "machine translation harder than it should be for most readers.",
                72.0,
                708.0,
                12.0,
            ),
            (
                "We propose a reader that translates as you read and keeps the",
                72.0,
                676.0,
                12.0,
            ),
            ("layout of every page intact.", 72.0, 660.0, 12.0),
        ]);
        assert_eq!(
            paragraphs(&lines),
            vec![
                "Reading papers in another language takes time, and formulas make machine translation harder than it should be for most readers.",
                "We propose a reader that translates as you read and keeps the layout of every page intact.",
            ]
        );
    }

    #[test]
    fn larger_type_and_indented_first_lines_start_paragraphs() {
        let lines = placed(&[
            (
                "A Heading In Larger Type Across The Line",
                72.0,
                740.0,
                18.0,
            ),
            (
                "The first paragraph runs across the whole line of the page and",
                72.0,
                720.0,
                12.0,
            ),
            (
                "ends with a sentence that also fills its line completely here.",
                72.0,
                704.0,
                12.0,
            ),
            (
                "An indented paragraph follows directly below without a gap and",
                90.0,
                688.0,
                12.0,
            ),
            ("continues on the next line.", 72.0, 672.0, 12.0),
        ]);
        assert_eq!(
            paragraphs(&lines),
            vec![
                "A Heading In Larger Type Across The Line",
                "The first paragraph runs across the whole line of the page and ends with a sentence that also fills its line completely here.",
                "An indented paragraph follows directly below without a gap and continues on the next line.",
            ]
        );
    }

    #[test]
    fn gaps_are_found_when_half_the_steps_are_gaps() {
        let lines = placed(&[
            ("1 Introduction", 72.0, 721.2, 12.0),
            (
                "Reading papers in another language takes time, and formulas make",
                72.0,
                689.2,
                12.0,
            ),
            (
                "machine translation harder than it should be for most readers.",
                72.0,
                673.2,
                12.0,
            ),
            (
                "We propose a reader that translates as you read and keeps the",
                72.0,
                641.2,
                12.0,
            ),
            ("layout of every page intact.", 72.0, 625.2, 12.0),
        ]);
        assert_eq!(paragraphs(&lines).len(), 3);
    }
}
