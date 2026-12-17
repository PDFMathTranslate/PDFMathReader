//! A page's link annotations: where each one is on the page as rendered and
//! where it goes, a place in the document or a URL.

use nsh_core::prelude::*;

/// One link of a page, boxed in page points from the top left corner of
/// the page as rendered (the frame of `pageText`), rotation applied.
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct PageLink {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// The zero-based page an internal link goes to.
    pub page: Option<u32>,
    /// How far down that page it goes, in its points from its top edge;
    /// `None` for its top.
    pub top: Option<f64>,
    /// How far across that page it goes, in its points from its left edge.
    pub left: Option<f64>,
    /// The scale the destination asks for (an `XYZ` zoom), when it asks.
    pub zoom: Option<f64>,
    /// The address an external link opens.
    pub url: Option<String>,
}

/// Keeps the links that go somewhere and have an area, in reading order:
/// top to bottom, then left to right.
pub fn tidy(mut links: Vec<PageLink>) -> Vec<PageLink> {
    links.retain(|link| {
        link.width > 0.0
            && link.height > 0.0
            && [link.x, link.y, link.width, link.height]
                .iter()
                .all(|value| value.is_finite())
            && (link.page.is_some() || link.url.as_deref().is_some_and(|url| !url.is_empty()))
    });
    links.sort_by(|a, b| a.y.total_cmp(&b.y).then(a.x.total_cmp(&b.x)));
    links
}

#[cfg(test)]
mod tests {
    use super::{PageLink, tidy};

    fn link(y: f64, x: f64, page: Option<u32>, url: Option<&str>) -> PageLink {
        PageLink {
            x,
            y,
            width: 10.0,
            height: 4.0,
            page,
            top: None,
            left: None,
            zoom: None,
            url: url.map(str::to_owned),
        }
    }

    #[test]
    fn keeps_links_with_a_target_in_reading_order() {
        let links = tidy(vec![
            link(50.0, 5.0, Some(3), None),
            link(10.0, 80.0, None, Some("https://example.org")),
            link(10.0, 20.0, Some(1), None),
            link(30.0, 0.0, None, None),
            link(40.0, 0.0, None, Some("")),
        ]);
        let order: Vec<(f64, f64)> = links.iter().map(|link| (link.y, link.x)).collect();
        assert_eq!(order, vec![(10.0, 20.0), (10.0, 80.0), (50.0, 5.0)]);
    }

    #[test]
    fn drops_links_without_an_area() {
        let mut flat = link(10.0, 0.0, Some(0), None);
        flat.height = 0.0;
        assert!(tidy(vec![flat]).is_empty());
    }
}
