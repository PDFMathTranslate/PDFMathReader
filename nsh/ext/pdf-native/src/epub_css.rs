//! The part of CSS that a book's look depends on most, for `epub`'s chapter reader: style
//! sheets (`<style>`, linked files, `@media print` and `all`) and `style` attributes give each
//! element its font family, size, weight and slant, alignment, first-line indent, margins,
//! borders, an image's size and float, and `display: none`; `@font-face` names the book's own
//! fonts. Selectors are tags, classes, ids, attribute tests, `:first-child` and
//! `:first-of-type`, joined by descendant, child (`>`), adjacent (`+`) and sibling (`~`)
//! combinators, and `::first-letter`; a selector with anything else (`:hover`, `:not`, …) is left
//! out, as is a declaration it cannot read. Rules apply in specificity and source order, and a
//! `style` attribute last, as Chromium applies them when Electron prints a chapter.

use regex::Regex;
use std::collections::HashMap;
use std::sync::LazyLock;

/// The width of a chapter's text in points: A5 less Electron's print margins and Chromium's
/// body margins, what `%` margins and indents are taken of.
pub const LINE_WIDTH: f32 = 330.0;

/// A length: absolute points, a multiple of the font size (`em`), or a percentage of the line
/// width (a font size's `%` is read as `em`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Length {
    Pt(f32),
    Em(f32),
    Percent(f32),
}

impl Length {
    /// The length in points, for an element whose font size is `font` points.
    pub fn points(self, font: f32) -> f32 {
        match self {
            Length::Pt(value) => value,
            Length::Em(value) => value * font,
            Length::Percent(value) => value / 100.0 * LINE_WIDTH,
        }
    }
}

/// `text-align`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Align {
    Left,
    Right,
    Center,
    Justify,
}

/// An sRGB colour: red, green, blue and alpha, each from 0 to 1.
pub type Color = [f32; 4];

/// The declarations of one element that the reader uses; `None` where none applies.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Decls {
    pub hidden: Option<bool>,
    /// `em` and `%` against the parent's size.
    pub font_size: Option<Length>,
    pub bold: Option<bool>,
    pub italic: Option<bool>,
    pub align: Option<Align>,
    pub indent: Option<Length>,
    pub margin_top: Option<Length>,
    pub margin_bottom: Option<Length>,
    pub margin_left: Option<Length>,
    pub margin_right: Option<Length>,
    pub border: Option<bool>,
    /// The border's colour on each side: top, right, bottom, left. A `border` shorthand without
    /// a colour sets `currentColor`, black here.
    pub border_color: [Option<Color>; 4],
    /// `border-collapse: collapse`: adjacent cells share their borders.
    pub collapse: Option<bool>,
    /// Cell padding: top and bottom, then left and right.
    pub padding: Option<(Length, Length)>,
    /// `font-family`, in order of preference, quotes removed.
    pub family: Option<Vec<String>>,
    /// An image's `width` and `height`; `%` of the line width.
    pub width: Option<Length>,
    pub height: Option<Length>,
    /// `float: left` or `right`.
    pub float: Option<Align>,
}

impl Decls {
    /// These declarations with `other`'s on top.
    fn merge(&mut self, other: &Decls) {
        macro_rules! take {
            ($($field:ident),*) => {$(if other.$field.is_some() { self.$field = other.$field.clone(); })*};
        }
        for (side, color) in other.border_color.iter().enumerate() {
            if color.is_some() {
                self.border_color[side] = *color;
            }
        }
        take!(
            hidden,
            font_size,
            bold,
            italic,
            align,
            indent,
            margin_top,
            margin_bottom,
            margin_left,
            margin_right,
            border,
            collapse,
            padding,
            family,
            width,
            height,
            float
        );
    }
}

/// A CSS length or percentage; `None` for `auto` and what is not a length.
pub fn length(value: &str) -> Option<Length> {
    static NUMBER: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^([+-]?(?:\d+\.?\d*|\.\d+))(px|pt|em|rem|ex|%|in|cm|mm|pc)?$").unwrap()
    });
    let caps = NUMBER.captures(value.trim())?;
    let number: f32 = caps[1].parse().ok()?;
    Some(match caps.get(2).map(|unit| unit.as_str()) {
        None if number == 0.0 => Length::Pt(0.0),
        None => return None,
        Some("px") => Length::Pt(number * 0.75),
        Some("pt") => Length::Pt(number),
        Some("pc") => Length::Pt(number * 12.0),
        Some("em") => Length::Em(number),
        Some("rem") => Length::Pt(number * 12.0),
        Some("ex") => Length::Em(number * 0.5),
        Some("%") => Length::Percent(number),
        Some("in") => Length::Pt(number * 72.0),
        Some("cm") => Length::Pt(number * 72.0 / 2.54),
        Some(_) => Length::Pt(number * 72.0 / 25.4),
    })
}

fn font_size(value: &str) -> Option<Length> {
    Some(match value {
        "xx-small" => Length::Pt(7.0),
        "x-small" => Length::Pt(7.5),
        "small" => Length::Pt(9.75),
        "medium" => Length::Pt(12.0),
        "large" => Length::Pt(13.5),
        "x-large" => Length::Pt(18.0),
        "xx-large" => Length::Pt(24.0),
        "smaller" => Length::Em(0.83),
        "larger" => Length::Em(1.2),
        other => match length(other)? {
            Length::Percent(value) => Length::Em(value / 100.0),
            length => length,
        },
    })
}

/// A CSS colour: `#rgb`, `#rrggbb` (with or without alpha), `rgb()`/`rgba()`, `transparent`,
/// `currentColor` (black, the text's colour here) and the basic named colours.
pub fn color(value: &str) -> Option<Color> {
    let value = value.trim().to_ascii_lowercase();
    if let Some(hex) = value.strip_prefix('#') {
        let digits: Vec<f32> = hex
            .chars()
            .map(|digit| digit.to_digit(16).map(|d| d as f32))
            .collect::<Option<_>>()?;
        let channels: Vec<f32> = match digits.len() {
            3 | 4 => digits.iter().map(|d| d * 17.0 / 255.0).collect(),
            6 | 8 => digits
                .chunks(2)
                .map(|pair| (pair[0] * 16.0 + pair[1]) / 255.0)
                .collect(),
            _ => return None,
        };
        return Some([
            channels[0],
            channels[1],
            channels[2],
            channels.get(3).copied().unwrap_or(1.0),
        ]);
    }
    if let Some(inner) = value
        .strip_prefix("rgba(")
        .or_else(|| value.strip_prefix("rgb("))
        .and_then(|rest| rest.strip_suffix(')'))
    {
        let parts: Vec<&str> = inner
            .split([',', ' ', '/'])
            .filter(|part| !part.is_empty())
            .collect();
        if parts.len() < 3 {
            return None;
        }
        let channel = |part: &str, scale: f32| -> Option<f32> {
            Some(match part.strip_suffix('%') {
                Some(percent) => percent.parse::<f32>().ok()? / 100.0,
                None => part.parse::<f32>().ok()? / scale,
            })
        };
        return Some([
            channel(parts[0], 255.0)?.clamp(0.0, 1.0),
            channel(parts[1], 255.0)?.clamp(0.0, 1.0),
            channel(parts[2], 255.0)?.clamp(0.0, 1.0),
            parts
                .get(3)
                .map_or(Some(1.0), |alpha| channel(alpha, 1.0))?
                .clamp(0.0, 1.0),
        ]);
    }
    let rgb: u32 = match value.as_str() {
        "transparent" => return Some([0.0; 4]),
        "currentcolor" | "black" => 0x000000,
        "white" => 0xffffff,
        "gray" | "grey" => 0x808080,
        "silver" => 0xc0c0c0,
        "lightgray" | "lightgrey" => 0xd3d3d3,
        "darkgray" | "darkgrey" => 0xa9a9a9,
        "dimgray" | "dimgrey" => 0x696969,
        "red" => 0xff0000,
        "maroon" => 0x800000,
        "green" => 0x008000,
        "lime" => 0x00ff00,
        "olive" => 0x808000,
        "blue" => 0x0000ff,
        "navy" => 0x000080,
        "teal" => 0x008080,
        "aqua" | "cyan" => 0x00ffff,
        "purple" => 0x800080,
        "fuchsia" | "magenta" => 0xff00ff,
        "yellow" => 0xffff00,
        "orange" => 0xffa500,
        "brown" => 0xa52a2a,
        _ => return None,
    };
    Some([
        (rgb >> 16) as f32 / 255.0,
        ((rgb >> 8) & 0xff) as f32 / 255.0,
        (rgb & 0xff) as f32 / 255.0,
        1.0,
    ])
}

/// The words of a value, a function's parentheses (`rgb(1, 2, 3)`) kept whole.
fn words(value: &str) -> Vec<String> {
    let mut words = Vec::new();
    let mut current = String::new();
    let mut depth = 0;
    for character in value.chars() {
        match character {
            '(' => depth += 1,
            ')' => depth -= 1,
            _ => {}
        }
        if character.is_whitespace() && depth == 0 {
            if !current.is_empty() {
                words.push(std::mem::take(&mut current));
            }
        } else {
            current.push(character);
        }
    }
    if !current.is_empty() {
        words.push(current);
    }
    words
}

/// The sides a border property names: all four, or one (top, right, bottom, left).
fn border_sides(name: &str) -> &'static [usize] {
    match name {
        "border-top" | "border-top-color" => &[0],
        "border-right" | "border-right-color" => &[1],
        "border-bottom" | "border-bottom-color" => &[2],
        "border-left" | "border-left-color" => &[3],
        _ => &[0, 1, 2, 3],
    }
}

/// A `font-family` list: names without quotes, in order.
fn families(value: &str) -> Vec<String> {
    value
        .split(',')
        .map(|name| {
            name.trim()
                .trim_matches(|c| c == '"' || c == '\'')
                .trim()
                .to_owned()
        })
        .filter(|name| !name.is_empty())
        .collect()
}

fn weight(value: &str) -> Option<bool> {
    match value {
        "bold" | "bolder" => Some(true),
        "normal" | "lighter" => Some(false),
        number => number.parse::<u32>().ok().map(|weight| weight >= 600),
    }
}

fn slant(value: &str) -> Option<bool> {
    match value {
        "italic" | "oblique" => Some(true),
        "normal" => Some(false),
        _ => None,
    }
}

/// The declarations of a block or `style` attribute.
pub fn declarations(text: &str) -> Decls {
    let mut decls = Decls::default();
    for declaration in text.split(';') {
        let Some((name, value)) = declaration.split_once(':') else {
            continue;
        };
        let name = name.trim().to_ascii_lowercase();
        let value = value.trim().trim_end_matches("!important").trim();
        if name == "font-family" {
            decls.family = Some(families(value));
            continue;
        }
        if name == "font" {
            let words: Vec<&str> = value.split_whitespace().collect();
            let sized = words.iter().position(|word| {
                font_size(
                    &word
                        .to_ascii_lowercase()
                        .split('/')
                        .next()
                        .unwrap_or("")
                        .to_owned(),
                )
                .is_some()
            });
            if let Some(at) = sized {
                let mut rest = &words[at + 1..];
                if rest.first().is_some_and(|word| word.starts_with('/')) {
                    rest = &rest[1..];
                }
                if !rest.is_empty() {
                    decls.family = Some(families(&rest.join(" ")));
                }
            }
        }
        let value = value.to_ascii_lowercase();
        let value = value.as_str();
        match name.as_str() {
            "display" => decls.hidden = Some(value == "none"),
            "font-size" => decls.font_size = font_size(value),
            "font-weight" => decls.bold = weight(value),
            "font-style" => decls.italic = slant(value),
            "font" => {
                for word in value.split_whitespace() {
                    if let Some(italic) = slant(word).filter(|italic| *italic) {
                        decls.italic = Some(italic);
                    } else if let Some(bold) = weight(word).filter(|bold| *bold) {
                        decls.bold = Some(bold);
                    } else if let Some(size) = font_size(word.split('/').next().unwrap_or("")) {
                        decls.font_size = Some(size);
                        break;
                    }
                }
            }
            "text-align" => {
                decls.align = match value {
                    "left" | "start" => Some(Align::Left),
                    "right" | "end" => Some(Align::Right),
                    "center" => Some(Align::Center),
                    "justify" => Some(Align::Justify),
                    _ => None,
                }
            }
            "text-indent" => decls.indent = length(value),
            "margin" => {
                let parts: Vec<&str> = value.split_whitespace().collect();
                let (top, right, bottom, left) = match parts.as_slice() {
                    [all] => (*all, *all, *all, *all),
                    [vertical, horizontal] => (*vertical, *horizontal, *vertical, *horizontal),
                    [top, horizontal, bottom] => (*top, *horizontal, *bottom, *horizontal),
                    [top, right, bottom, left, ..] => (*top, *right, *bottom, *left),
                    [] => continue,
                };
                decls.margin_top = length(top);
                decls.margin_bottom = length(bottom);
                decls.margin_left = length(left);
                decls.margin_right = length(right);
            }
            "margin-top" => decls.margin_top = length(value),
            "margin-bottom" => decls.margin_bottom = length(value),
            "margin-left" => decls.margin_left = length(value),
            "margin-right" => decls.margin_right = length(value),
            "border" | "border-top" | "border-bottom" | "border-left" | "border-right"
            | "border-style" | "border-width" => {
                decls.border = Some(!matches!(value, "none" | "0" | "hidden" | "0px"));
                if name != "border-style" && name != "border-width" {
                    let found = words(value)
                        .iter()
                        .find_map(|word| color(word))
                        .unwrap_or([0.0, 0.0, 0.0, 1.0]);
                    for side in border_sides(&name) {
                        decls.border_color[*side] = Some(found);
                    }
                }
            }
            "border-color" => {
                let found: Vec<Color> = words(value).iter().filter_map(|w| color(w)).collect();
                let sides = match found.as_slice() {
                    [all] => [*all; 4],
                    [vertical, horizontal] => [*vertical, *horizontal, *vertical, *horizontal],
                    [top, horizontal, bottom] => [*top, *horizontal, *bottom, *horizontal],
                    [top, right, bottom, left, ..] => [*top, *right, *bottom, *left],
                    [] => continue,
                };
                decls.border_color = sides.map(Some);
            }
            "border-top-color"
            | "border-right-color"
            | "border-bottom-color"
            | "border-left-color" => {
                if let Some(found) = color(value) {
                    decls.border_color[border_sides(&name)[0]] = Some(found);
                }
            }
            "border-collapse" => decls.collapse = Some(value == "collapse"),
            "width" => decls.width = length(value),
            "height" => decls.height = length(value),
            "float" => {
                decls.float = match value {
                    "left" => Some(Align::Left),
                    "right" => Some(Align::Right),
                    _ => None,
                }
            }
            "padding" => {
                let parts: Vec<Length> = value.split_whitespace().filter_map(length).collect();
                decls.padding = match parts.as_slice() {
                    [all] => Some((*all, *all)),
                    [vertical, horizontal, ..] => Some((*vertical, *horizontal)),
                    [] => None,
                };
            }
            _ => {}
        }
    }
    decls
}

/// An attribute test of a selector: `[name]`, `[name=value]` and the `~= |= ^= $= *=` forms.
#[derive(Debug, Clone, PartialEq)]
struct Attribute {
    name: String,
    /// The namespace prefix of `prefix|name`, which counts only when the sheet declares it.
    prefix: Option<String>,
    /// The operator's first character (`=` for an exact match), and the value.
    test: Option<(char, String)>,
}

/// One part of a selector: a tag (or any) with an id, classes, attribute tests and the
/// pseudo-classes known when an element opens (`:first-child`, `:first-of-type`).
#[derive(Debug, Clone, PartialEq, Default)]
struct Compound {
    tag: Option<String>,
    id: Option<String>,
    classes: Vec<String>,
    attributes: Vec<Attribute>,
    first_child: bool,
    first_of_type: bool,
}

impl Compound {
    /// What it adds to a selector's specificity: ids, then classes, attributes and
    /// pseudo-classes, then tags.
    fn specificity(&self) -> (u32, u32, u32) {
        (
            self.id.is_some() as u32,
            (self.classes.len()
                + self.attributes.len()
                + self.first_child as usize
                + self.first_of_type as usize) as u32,
            self.tag.is_some() as u32,
        )
    }
}

/// How a part of a selector stands to the part after it.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Combinator {
    Descendant,
    Child,
    /// `+`: the element just before it.
    Adjacent,
    /// `~`: any element before it.
    Sibling,
}

/// A style rule with a single selector.
#[derive(Debug, Clone)]
pub struct Rule {
    /// Outermost first; each part with how it stands to the next.
    selector: Vec<(Compound, Combinator)>,
    /// A `::first-letter` rule: it styles the first letter of the elements it selects.
    first_letter: bool,
    specificity: (u32, u32, u32),
    order: usize,
    decls: Decls,
}

fn compound(text: &str) -> Option<Compound> {
    let chars: Vec<char> = text.chars().collect();
    let name_end = |from: usize| {
        let mut end = from;
        while end < chars.len()
            && (chars[end].is_alphanumeric() || chars[end] == '-' || chars[end] == '_')
        {
            end += 1;
        }
        end
    };
    let mut part = Compound::default();
    let mut at = 0;
    if chars.first() == Some(&'*') {
        at = 1;
    } else if chars.first().is_some_and(|c| c.is_alphabetic()) {
        at = name_end(0);
        part.tag = Some(chars[..at].iter().collect::<String>().to_ascii_lowercase());
    }
    while at < chars.len() {
        match chars[at] {
            '.' | '#' => {
                let end = name_end(at + 1);
                if end == at + 1 {
                    return None;
                }
                let name: String = chars[at + 1..end].iter().collect();
                if chars[at] == '.' {
                    part.classes.push(name);
                } else {
                    part.id = Some(name);
                }
                at = end;
            }
            '[' => {
                let close = chars[at..].iter().position(|c| *c == ']')? + at;
                let inner: String = chars[at + 1..close].iter().collect();
                part.attributes.push(attribute(&inner)?);
                at = close + 1;
            }
            ':' => {
                let end = name_end(at + 1);
                match chars[at + 1..end].iter().collect::<String>().as_str() {
                    "first-child" => part.first_child = true,
                    "first-of-type" => part.first_of_type = true,
                    _ => return None,
                }
                at = end;
            }
            _ => return None,
        }
    }
    Some(part)
}

fn attribute(inner: &str) -> Option<Attribute> {
    static TEST: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r#"^\s*([\w:-]+(?:\|[\w-]+)?)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))\s*i?)?\s*$"#,
        )
        .unwrap()
    });
    let caps = TEST.captures(inner)?;
    let written = caps[1].to_ascii_lowercase();
    let prefix = written
        .split_once('|')
        .map(|(prefix, _)| prefix.to_owned())
        .filter(|prefix| prefix != "*");
    let name = match written.split_once('|') {
        Some(("*", name)) => name.to_owned(),
        _ => written.replace('|', ":"),
    };
    let test = caps.get(2).map(|operator| {
        let value = caps
            .get(3)
            .or(caps.get(4))
            .or(caps.get(5))
            .map_or("", |m| m.as_str());
        (operator.as_str().chars().next().unwrap(), value.to_owned())
    });
    Some(Attribute { name, prefix, test })
}

/// A selector's parts, outermost first: compounds joined by white space (descendant), `>`, `+`
/// and `~`. `None` for a selector this reader does not know.
fn selector(text: &str) -> Option<(Vec<(Compound, Combinator)>, bool)> {
    let trimmed = text.trim();
    let lower = trimmed.to_ascii_lowercase();
    let (text, first_letter) = match ["::first-letter", ":first-letter"]
        .iter()
        .find(|suffix| lower.ends_with(*suffix))
    {
        Some(suffix) => (&trimmed[..trimmed.len() - suffix.len()], true),
        None => (trimmed, false),
    };
    parts(text).map(|parts| (parts, first_letter))
}

fn parts(text: &str) -> Option<Vec<(Compound, Combinator)>> {
    enum Token {
        Part(String),
        Join(char),
    }
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut depth = 0;
    for character in text.trim().chars() {
        match character {
            '[' | ']' => {
                depth += if character == '[' { 1 } else { -1 };
                current.push(character);
            }
            ' ' | '\t' | '\n' | '\r' | '>' | '+' | '~' if depth == 0 => {
                if !current.is_empty() {
                    tokens.push(Token::Part(std::mem::take(&mut current)));
                }
                tokens.push(Token::Join(character));
            }
            _ => current.push(character),
        }
    }
    if !current.is_empty() {
        tokens.push(Token::Part(current));
    }
    let mut parts: Vec<(Compound, Combinator)> = Vec::new();
    let mut join: Option<Combinator> = None;
    for token in tokens {
        match token {
            Token::Join(character) => {
                let combinator = match character {
                    '>' => Combinator::Child,
                    '+' => Combinator::Adjacent,
                    '~' => Combinator::Sibling,
                    _ => Combinator::Descendant,
                };
                if join.is_none_or(|known| known == Combinator::Descendant) {
                    join = Some(combinator);
                }
            }
            Token::Part(text) => {
                let part = compound(&text)?;
                if let Some(last) = parts.last_mut() {
                    last.1 = join?;
                }
                join = None;
                parts.push((part, Combinator::Descendant));
            }
        }
    }
    if join.is_some_and(|join| join != Combinator::Descendant) {
        return None;
    }
    (!parts.is_empty()).then_some(parts)
}

/// The rules of a style sheet, in source order, numbered from `first`. `@media` rules for
/// print or all media are read; other at-rules are left out.
pub fn sheet(text: &str, first: usize) -> Vec<Rule> {
    static COMMENT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)/\*.*?\*/").unwrap());
    static NAMESPACE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)@namespace\s+([\w-]+)\s").unwrap());
    let text = COMMENT.replace_all(text, "");
    let declared: Vec<String> = NAMESPACE
        .captures_iter(&text)
        .map(|caps| caps[1].to_ascii_lowercase())
        .collect();
    let mut rules = Vec::new();
    read_rules(&text, first, &mut rules, &mut Vec::new());
    rules.retain(|rule| {
        rule.selector.iter().all(|(part, _)| {
            part.attributes.iter().all(|test| {
                test.prefix
                    .as_ref()
                    .is_none_or(|prefix| declared.contains(prefix))
            })
        })
    });
    rules
}

/// A face of a book's own font, from `@font-face`: its family, file (`url(…)`, as written) and
/// whether it is the bold or the italic face.
#[derive(Debug, Clone, PartialEq)]
pub struct FontFace {
    pub family: String,
    pub source: String,
    pub bold: bool,
    pub italic: bool,
}

/// The `@font-face` rules of a style sheet.
pub fn font_faces(text: &str) -> Vec<FontFace> {
    static COMMENT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?s)/\*.*?\*/").unwrap());
    let text = COMMENT.replace_all(text, "");
    let mut faces = Vec::new();
    read_rules(&text, 0, &mut Vec::new(), &mut faces);
    faces
}

fn read_rules(text: &str, first: usize, rules: &mut Vec<Rule>, faces: &mut Vec<FontFace>) {
    static URL: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)"#).unwrap());
    let mut rest = text;
    while let Some(open) = rest.find('{') {
        let prelude = rest[..open].trim();
        let prelude = prelude.rsplit(';').next().unwrap_or(prelude).trim();
        let mut depth = 0;
        let mut close = rest.len();
        for (index, character) in rest[open..].char_indices() {
            match character {
                '{' => depth += 1,
                '}' => {
                    depth -= 1;
                    if depth == 0 {
                        close = open + index;
                        break;
                    }
                }
                _ => {}
            }
        }
        let body = &rest[open + 1..close.min(rest.len())];
        if let Some(media) = prelude.strip_prefix("@media") {
            let media = media.to_ascii_lowercase();
            if media.contains("print") || media.contains("all") {
                read_rules(body, first + rules.len(), rules, faces);
            }
        } else if prelude.eq_ignore_ascii_case("@font-face") {
            let decls = declarations(body);
            let source = URL
                .captures(body)
                .and_then(|caps| caps.get(1).or(caps.get(2)).or(caps.get(3)))
                .map(|m| m.as_str().to_owned());
            if let (Some(family), Some(source)) = (
                decls.family.and_then(|list| list.into_iter().next()),
                source,
            ) {
                faces.push(FontFace {
                    family,
                    source,
                    bold: decls.bold == Some(true),
                    italic: decls.italic == Some(true),
                });
            }
        } else if !prelude.starts_with('@') {
            let decls = declarations(body);
            for text in prelude.split(',') {
                if let Some((selector, first_letter)) = selector(text.trim()) {
                    let specificity = selector.iter().fold((0, 0, 0), |(a, b, c), (part, _)| {
                        let (x, y, z) = part.specificity();
                        (a + x, b + y, c + z)
                    });
                    rules.push(Rule {
                        selector,
                        first_letter,
                        specificity,
                        order: first + rules.len(),
                        decls: decls.clone(),
                    });
                }
            }
        }
        rest = rest.get(close + 1..).unwrap_or("");
    }
}

/// What a selector can see of an element.
#[derive(Debug, Clone, Default)]
pub struct Element {
    pub tag: String,
    pub id: Option<String>,
    pub classes: Vec<String>,
    /// Its attributes, names in lower case.
    pub attributes: HashMap<String, String>,
}

/// An open element and the elements before it under the same parent, which `+`, `~`,
/// `:first-child` and `:first-of-type` look at.
#[derive(Debug, Clone, Copy)]
pub struct Node<'a> {
    pub element: &'a Element,
    pub before: &'a [Element],
}

fn attribute_matches(test: &Attribute, element: &Element) -> bool {
    let Some(value) = element.attributes.get(&test.name) else {
        return false;
    };
    let Some((operator, wanted)) = &test.test else {
        return true;
    };
    match operator {
        '=' => value == wanted,
        '~' => value.split_whitespace().any(|word| word == wanted),
        '|' => value == wanted || value.starts_with(&format!("{wanted}-")),
        '^' => !wanted.is_empty() && value.starts_with(wanted.as_str()),
        '$' => !wanted.is_empty() && value.ends_with(wanted.as_str()),
        _ => !wanted.is_empty() && value.contains(wanted.as_str()),
    }
}

fn matches(part: &Compound, element: &Element, before: &[Element]) -> bool {
    part.tag.as_ref().is_none_or(|tag| *tag == element.tag)
        && part
            .id
            .as_ref()
            .is_none_or(|id| element.id.as_ref() == Some(id))
        && part
            .classes
            .iter()
            .all(|class| element.classes.contains(class))
        && part
            .attributes
            .iter()
            .all(|test| attribute_matches(test, element))
        && (!part.first_child || before.is_empty())
        && (!part.first_of_type || !before.iter().any(|other| other.tag == element.tag))
}

/// Whether the parts `parts` (outermost first) match, the last one at `element` with the
/// siblings `before` before it, under the open elements `path[..depth]`.
fn matches_from(
    parts: &[(Compound, Combinator)],
    path: &[Node],
    depth: usize,
    element: &Element,
    before: &[Element],
) -> bool {
    let Some(((last, _), rest)) = parts.split_last() else {
        return true;
    };
    if !matches(last, element, before) {
        return false;
    }
    let Some((_, join)) = rest.last() else {
        return true;
    };
    match join {
        Combinator::Child => {
            depth > 0 && {
                let parent = path[depth - 1];
                matches_from(rest, path, depth - 1, parent.element, parent.before)
            }
        }
        Combinator::Descendant => (0..depth).rev().any(|above| {
            let node = path[above];
            matches_from(rest, path, above, node.element, node.before)
        }),
        Combinator::Adjacent => before
            .split_last()
            .is_some_and(|(previous, earlier)| matches_from(rest, path, depth, previous, earlier)),
        Combinator::Sibling => (0..before.len())
            .rev()
            .any(|at| matches_from(rest, path, depth, &before[at], &before[..at])),
    }
}

/// Whether `rule` selects the last of `path` (the element and its ancestors, outermost first).
fn selects(rule: &Rule, path: &[Node]) -> bool {
    let Some(node) = path.last() else {
        return false;
    };
    matches_from(
        &rule.selector,
        path,
        path.len() - 1,
        node.element,
        node.before,
    )
}

/// The `::first-letter` declarations for the last of `path`; `None` when no rule has any.
pub fn first_letter(rules: &[Rule], path: &[Node]) -> Option<Decls> {
    let mut chosen: Vec<&Rule> = rules
        .iter()
        .filter(|rule| rule.first_letter && selects(rule, path))
        .collect();
    if chosen.is_empty() {
        return None;
    }
    chosen.sort_by_key(|rule| (rule.specificity, rule.order));
    let mut decls = Decls::default();
    for rule in chosen {
        decls.merge(&rule.decls);
    }
    Some(decls)
}

/// The declarations for the last of `path` from `rules`, then its `style` attribute.
pub fn cascade(rules: &[Rule], path: &[Node], inline: Option<&str>) -> Decls {
    let mut chosen: Vec<&Rule> = rules
        .iter()
        .filter(|rule| !rule.first_letter && selects(rule, path))
        .collect();
    chosen.sort_by_key(|rule| (rule.specificity, rule.order));
    let mut decls = Decls::default();
    for rule in chosen {
        decls.merge(&rule.decls);
    }
    if let Some(inline) = inline {
        decls.merge(&declarations(inline));
    }
    decls
}

#[cfg(test)]
mod tests {
    use super::*;

    fn element(tag: &str, classes: &[&str]) -> Element {
        Element {
            tag: tag.into(),
            id: None,
            classes: classes.iter().map(|class| class.to_string()).collect(),
            attributes: HashMap::new(),
        }
    }

    fn node<'a>(element: &'a Element, before: &'a [Element]) -> Node<'a> {
        Node { element, before }
    }

    #[test]
    fn rules_apply_by_specificity_then_order() {
        let rules = sheet(
            "/* c */ p { text-indent: 1.5em; margin: 0 } .first { text-indent: 0 }\n\
             div.box p { text-align: center } p:first-child { display: none }\n\
             @media screen { p { font-weight: bold } } @media print { p { font-style: italic } }\n\
             @font-face { font-family: x }",
            0,
        );
        let div = element("div", &["box"]);
        let p = element("p", &["first"]);
        let heading = [element("h1", &[])];
        let decls = cascade(
            &rules,
            &[node(&div, &[]), node(&p, &heading)],
            Some("font-size: 150%"),
        );
        assert_eq!(decls.indent, Some(Length::Pt(0.0)));
        assert_eq!(decls.margin_top, Some(Length::Pt(0.0)));
        assert_eq!(decls.align, Some(Align::Center));
        assert_eq!(decls.hidden, None);
        assert_eq!(decls.bold, None);
        assert_eq!(decls.italic, Some(true));
        assert_eq!(decls.font_size, Some(Length::Em(1.5)));
        let p = element("p", &[]);
        let plain = cascade(&rules, &[node(&p, &heading)], None);
        assert_eq!(plain.indent, Some(Length::Em(1.5)));
        assert_eq!(plain.align, None);
        assert_eq!(cascade(&rules, &[node(&p, &[])], None).hidden, Some(true));
    }

    #[test]
    fn attributes_pseudo_classes_and_sibling_combinators() {
        let rules = sheet(
            "h1 + p { text-indent: 0 } h1 ~ p { font-style: italic } \
             p:first-of-type { font-weight: bold } div > p { text-align: right } \
             img[alt] { display: none } a[href^=\"http\"] { font-size: 10pt } \
             p[lang|=en] { margin-left: 1em } span.x:hover { display: none }",
            0,
        );
        let div = element("div", &[]);
        let h1 = element("h1", &[]);
        let first = element("p", &[]);
        let mut english = element("p", &[]);
        english.attributes.insert("lang".into(), "en-GB".into());
        let after_heading = cascade(
            &rules,
            &[node(&div, &[]), node(&first, &[h1.clone()])],
            None,
        );
        assert_eq!(after_heading.indent, Some(Length::Pt(0.0)));
        assert_eq!(after_heading.italic, Some(true));
        assert_eq!(after_heading.bold, Some(true));
        assert_eq!(after_heading.align, Some(Align::Right));
        let later = [h1.clone(), first.clone()];
        let second = cascade(&rules, &[node(&div, &[]), node(&english, &later)], None);
        assert_eq!(
            (second.indent, second.italic, second.bold),
            (None, Some(true), None)
        );
        assert_eq!(second.margin_left, Some(Length::Em(1.0)));
        let nested = cascade(
            &rules,
            &[node(&div, &[]), node(&h1, &[]), node(&first, &[])],
            None,
        );
        assert_eq!(nested.align, None);
        let mut img = element("img", &[]);
        img.attributes.insert("alt".into(), String::new());
        assert_eq!(cascade(&rules, &[node(&img, &[])], None).hidden, Some(true));
        let mut link = element("a", &[]);
        link.attributes
            .insert("href".into(), "https://example.com".into());
        assert_eq!(
            cascade(&rules, &[node(&link, &[])], None).font_size,
            Some(Length::Pt(10.0))
        );
    }

    #[test]
    fn namespaced_attributes_need_their_namespace_and_first_letters_are_kept_apart() {
        let mut note = element("p", &[]);
        note.attributes
            .insert("epub:type".into(), "note footnote".into());
        let undeclared = sheet("[epub|type~=note] { font-style: italic }", 0);
        assert_eq!(cascade(&undeclared, &[node(&note, &[])], None).italic, None);
        let declared = sheet(
            "@namespace epub \"http://www.idpf.org/2007/ops\"; [epub|type~=note] { font-style: italic } \
             p::first-letter { font-size: 2em } p:first-letter { font-weight: bold }",
            0,
        );
        assert_eq!(
            cascade(&declared, &[node(&note, &[])], None).italic,
            Some(true)
        );
        assert_eq!(
            cascade(&declared, &[node(&note, &[])], None).font_size,
            None
        );
        let letter = first_letter(&declared, &[node(&note, &[])]).unwrap();
        assert_eq!(
            (letter.font_size, letter.bold),
            (Some(Length::Em(2.0)), Some(true))
        );
    }

    #[test]
    fn font_faces_and_families() {
        let css = "@font-face { font-family: 'Book Serif'; font-style: italic; src: url(\"../fonts/a.otf\") format('opentype') } \
                   p { font: italic 12pt/1.4 \"Book Serif\", serif }";
        let faces = font_faces(css);
        assert_eq!(
            faces,
            vec![FontFace {
                family: "Book Serif".into(),
                source: "../fonts/a.otf".into(),
                bold: false,
                italic: true,
            }]
        );
        let rules = sheet(css, 0);
        let p = element("p", &[]);
        assert_eq!(
            cascade(&rules, &[node(&p, &[])], None).family,
            Some(vec!["Book Serif".to_owned(), "serif".to_owned()])
        );
        assert_eq!(
            declarations("width: 50%; height: 30px; float: right"),
            Decls {
                width: Some(Length::Percent(50.0)),
                height: Some(Length::Pt(22.5)),
                float: Some(Align::Right),
                ..Decls::default()
            }
        );
    }

    #[test]
    fn lengths_and_shorthands() {
        assert_eq!(length("16px"), Some(Length::Pt(12.0)));
        assert_eq!(length("2em"), Some(Length::Em(2.0)));
        assert_eq!(length("auto"), None);
        let decls = declarations("margin: 1em 0 2em 3em; font: italic bold 14pt/1.2 serif");
        assert_eq!(decls.margin_bottom, Some(Length::Em(2.0)));
        assert_eq!(decls.margin_left, Some(Length::Em(3.0)));
        assert_eq!(decls.margin_right, Some(Length::Pt(0.0)));
        assert_eq!(
            declarations("margin: 0 6px").margin_right,
            Some(Length::Pt(4.5))
        );
        assert_eq!(
            (decls.italic, decls.bold, decls.font_size),
            (Some(true), Some(true), Some(Length::Pt(14.0)))
        );
        assert_eq!(declarations("border: 1px solid #000").border, Some(true));
        let grey = [68.0 / 255.0, 68.0 / 255.0, 68.0 / 255.0, 1.0];
        assert_eq!(
            declarations("border: 1px solid #444; border-left: 2px dotted rgb(255, 0, 0)")
                .border_color,
            [
                Some(grey),
                Some(grey),
                Some(grey),
                Some([1.0, 0.0, 0.0, 1.0])
            ]
        );
        assert_eq!(
            declarations("border-color: red blue; border-bottom-color: currentColor").border_color,
            [
                Some([1.0, 0.0, 0.0, 1.0]),
                Some([0.0, 0.0, 1.0, 1.0]),
                Some([0.0, 0.0, 0.0, 1.0]),
                Some([0.0, 0.0, 1.0, 1.0])
            ]
        );
        assert_eq!(color("#0f08"), Some([0.0, 1.0, 0.0, 136.0 / 255.0]));
        assert_eq!(color("solid"), None);
    }
}
