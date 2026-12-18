//! The app's look outside its windows: the alternate Dock icons of Settings ›
//! Appearance (Electron's `app-icon.mjs`) and the system accent colour that
//! the Accent colour setting's `system` stands for.

use crate::emphasis::{decode_png, encode_png};
use nsh_core::prelude::*;
use std::sync::{Condvar, Mutex};
use std::time::Duration;

/// The Dock icon and the accent colour, imported from TSX as `AppShell`.
#[module]
pub struct AppShell;

static PERSISTED: Mutex<Option<String>> = Mutex::new(None);

#[module]
impl AppShell {
    /// The path of a square preview PNG of icon `id`, `size` px wide (the
    /// icon's body without its shadow, as Electron's settings show it).
    pub async fn icon_preview(id: String, size: u32) -> Result<String, String> {
        blocking(move || preview_path(&id, size))
            .await
            .map_err(|error| error.to_string())?
    }

    /// Shows icon `shown` in the Dock now and saves icon `chosen` as the
    /// app bundle's Finder icon (Electron shows the moon icon in Dark Mode
    /// but keeps the chosen one for the closed app). Resolves with whether
    /// the bundle's icon was saved: false when the app does not run from a
    /// `.app` bundle or it already has that icon. The default icon is the
    /// bundle's own, so choosing it removes a custom icon saved before rather
    /// than writing one: an app whose icon was never changed keeps a bundle
    /// that passes `codesign --verify --strict`, which Finder's custom icon
    /// (an `Icon\r` file and a Finder info attribute) fails.
    pub async fn apply_icon(shown: String, chosen: String) -> Result<bool, String> {
        set_dock_icon(icon(&shown)?);
        let data = icon(&chosen)?;
        blocking(move || {
            let mut persisted = PERSISTED
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if persisted.as_deref() == Some(chosen.as_str()) {
                return Ok(false);
            }
            let saved = if chosen == DEFAULT_ICON {
                clear_icon()?
            } else {
                persist_icon(data)?
            };
            *persisted = Some(chosen);
            Ok(saved)
        })
        .await
        .map_err(|error| error.to_string())?
    }

    /// The system accent colour as `#rrggbb`, or `null` where there is none.
    pub fn system_accent_color() -> Option<String> {
        accent_color()
    }

    /// The system's display accessibility settings, which Electron reads as
    /// the `prefers-reduced-transparency` and `prefers-contrast` media
    /// queries: `[reduceTransparency, increaseContrast]`.
    pub fn system_display_accessibility() -> Vec<bool> {
        let (transparency, contrast) = display_accessibility();
        vec![transparency, contrast]
    }

    /// Resolves with `[reduceTransparency, increaseContrast]` once either
    /// changes in System Settings › Accessibility › Display, or after a
    /// minute with the settings then (Electron's media queries follow them
    /// live). The app observes NSWorkspace's
    /// `NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification` from the
    /// first call on; TSX calls again each time it resolves.
    pub async fn next_system_display_accessibility() -> Vec<bool> {
        watch_display_accessibility_changes(display_accessibility_changed);
        let seen = *DISPLAY_ACCESSIBILITY
            .0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let _ = blocking(move || {
            let guard = DISPLAY_ACCESSIBILITY
                .0
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            drop(
                DISPLAY_ACCESSIBILITY
                    .1
                    .wait_timeout_while(guard, ACCENT_WAIT, |tick| *tick == seen)
                    .unwrap_or_else(|poisoned| poisoned.into_inner()),
            );
        })
        .await;
        let (transparency, contrast) = display_accessibility();
        vec![transparency, contrast]
    }

    /// Resolves with the system accent colour once it changes in System
    /// Settings, or after a minute with the colour then (Electron's
    /// `accent-color-changed`). The app observes the change natively
    /// (`AppleColorPreferencesChangedNotification` and AppKit's
    /// `NSSystemColorsDidChangeNotification`) from the first call on; TSX
    /// calls again each time it resolves.
    pub async fn next_system_accent_color() -> Option<String> {
        watch_accent_changes(accent_changed);
        let seen = *ACCENT
            .0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        blocking(move || {
            let guard = ACCENT
                .0
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            drop(
                ACCENT
                    .1
                    .wait_timeout_while(guard, ACCENT_WAIT, |tick| *tick == seen)
                    .unwrap_or_else(|poisoned| poisoned.into_inner()),
            );
            accent_color()
        })
        .await
        .ok()
        .flatten()
    }

    /// Electron's Share item (`ShareMenu`): the system's sharing picker for
    /// `text`, shown at `x`, `y` (points from the key window's top left).
    pub fn share_text(text: String, x: f64, y: f64) {
        share(text, x, y);
    }

    /// Electron's Look Up Selection: the system's definition popover for
    /// `text`, at `x`, `y` (points from the key window's top left).
    pub fn look_up(text: String, x: f64, y: f64) {
        look_up_text(text, x, y);
    }
}

/// How many accent colour changes were seen, and the threads waiting for
/// the next.
static ACCENT: (Mutex<u64>, Condvar) = (Mutex::new(0), Condvar::new());
/// How long `nextSystemAccentColor` waits before it answers anyway.
const ACCENT_WAIT: Duration = Duration::from_secs(60);

fn accent_changed() {
    *ACCENT
        .0
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) += 1;
    ACCENT.1.notify_all();
}

/// How many display accessibility changes were seen, and the threads waiting
/// for the next.
static DISPLAY_ACCESSIBILITY: (Mutex<u64>, Condvar) = (Mutex::new(0), Condvar::new());

fn display_accessibility_changed() {
    *DISPLAY_ACCESSIBILITY
        .0
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) += 1;
    DISPLAY_ACCESSIBILITY.1.notify_all();
}

/// The icon the bundle ships with (`shared/app-icons.mjs` `DEFAULT_APP_ICON`).
const DEFAULT_ICON: &str = "base";

/// Electron's icons (`electron/app-icons/<id>.png`, 512 px with the macOS
/// shadow), by id.
pub const ICONS: [(&str, &[u8]); 9] = [
    ("base", include_bytes!("../../../assets/app-icons/base.png")),
    ("warm", include_bytes!("../../../assets/app-icons/warm.png")),
    (
        "spring",
        include_bytes!("../../../assets/app-icons/spring.png"),
    ),
    ("hist", include_bytes!("../../../assets/app-icons/hist.png")),
    ("tech", include_bytes!("../../../assets/app-icons/tech.png")),
    ("moon", include_bytes!("../../../assets/app-icons/moon.png")),
    (
        "modern",
        include_bytes!("../../../assets/app-icons/modern.png"),
    ),
    ("art", include_bytes!("../../../assets/app-icons/art.png")),
    (
        "zotero",
        include_bytes!("../../../assets/app-icons/zotero.png"),
    ),
];

/// The PNG bytes of icon `id`.
pub fn icon(id: &str) -> Result<&'static [u8], String> {
    ICONS
        .iter()
        .find(|(name, _)| *name == id)
        .map(|(_, data)| *data)
        .ok_or_else(|| format!("Unknown app icon {id:?}."))
}

/// Electron's `appIconPreview`: the icon's body without its canvas and soft
/// shadow, as the tiles of macOS Settings show icons. Pixels under 96 alpha
/// (the shadow never passes about a third) are cleared, the square around
/// the opaque body (alpha 128 and up) is cut out and scaled to `size` px.
pub fn preview(rgba: &[u8], width: usize, height: usize, size: usize) -> Vec<u8> {
    let (mut left, mut top, mut right, mut bottom) = (width, height, 0, 0);
    for y in 0..height {
        for x in 0..width {
            if rgba[(y * width + x) * 4 + 3] >= 128 {
                left = left.min(x);
                right = right.max(x + 1);
                top = top.min(y);
                bottom = bottom.max(y + 1);
            }
        }
    }
    let mut pixels = rgba.to_vec();
    if right > left {
        for pixel in pixels.chunks_exact_mut(4) {
            if pixel[3] < 96 {
                pixel.fill(0);
            }
        }
    } else {
        (left, top, right, bottom) = (0, 0, width, height);
    }
    let side = (right - left).max(bottom - top).max(1);
    let mut out = vec![0u8; size * size * 4];
    let step = side as f64 / size as f64;
    for oy in 0..size {
        for ox in 0..size {
            let (x0, y0) = (
                left as f64 + ox as f64 * step,
                top as f64 + oy as f64 * step,
            );
            let mut sum = [0f64; 4];
            let mut count = 0f64;
            let mut y = y0.floor() as usize;
            while (y as f64) < y0 + step {
                let mut x = x0.floor() as usize;
                while (x as f64) < x0 + step {
                    if x < width && y < height {
                        let pixel = &pixels[(y * width + x) * 4..][..4];
                        let alpha = pixel[3] as f64;
                        for channel in 0..3 {
                            sum[channel] += pixel[channel] as f64 * alpha;
                        }
                        sum[3] += alpha;
                    }
                    count += 1.0;
                    x += 1;
                }
                y += 1;
            }
            let at = (oy * size + ox) * 4;
            if sum[3] > 0.0 {
                for channel in 0..3 {
                    out[at + channel] = (sum[channel] / sum[3]).round() as u8;
                }
                out[at + 3] = (sum[3] / count.max(1.0)).round() as u8;
            }
        }
    }
    out
}

/// The preview PNG of icon `id`, `size` px square, made once into the cache
/// directory; resolves with its path.
pub fn preview_path(id: &str, size: u32) -> Result<String, String> {
    let size = size.clamp(16, 512);
    let path = crate::store::cache_path("app-icons", &format!("{id}@{size}.png"))?;
    if !path.exists() {
        let (rgba, width, height) = decode_png(icon(id)?)?;
        let small = preview(&rgba, width, height, size as usize);
        crate::store::write_atomically(&path, &encode_png(&small, size as usize, size as usize)?)?;
    }
    path.to_str()
        .map(str::to_owned)
        .ok_or_else(|| "The cache path is not UTF-8.".into())
}

/// `#rrggbb` for colour components from 0 to 1.
pub fn hex_color(red: f64, green: f64, blue: f64) -> String {
    let byte = |value: f64| (value.clamp(0.0, 1.0) * 255.0).round() as u8;
    format!("#{:02x}{:02x}{:02x}", byte(red), byte(green), byte(blue))
}

#[cfg(target_os = "macos")]
mod platform {
    use objc2::rc::{Allocated, Retained};
    use objc2::runtime::{AnyClass, AnyObject};
    use objc2::{AnyThread, MainThreadMarker, msg_send};
    use objc2_app_kit::{
        NSApplication, NSColor, NSColorSpace, NSImage, NSWorkspace, NSWorkspaceIconCreationOptions,
    };
    use objc2_foundation::{NSArray, NSData, NSPoint, NSRect, NSSize, NSString};
    use std::cell::RefCell;

    thread_local! {
        /// The sharing picker on screen, kept until the next one replaces it.
        static PICKER: RefCell<Option<Retained<AnyObject>>> = const { RefCell::new(None) };
    }

    /// The key window's content view and `x`, `y` (points from its top
    /// left) in that view's coordinates.
    fn content_point(
        mtm: MainThreadMarker,
        x: f64,
        y: f64,
    ) -> Option<(Retained<AnyObject>, NSPoint)> {
        let app = NSApplication::sharedApplication(mtm);
        let window: Option<Retained<AnyObject>> = unsafe { msg_send![&*app, keyWindow] };
        let window = window?;
        let view: Option<Retained<AnyObject>> = unsafe { msg_send![&*window, contentView] };
        let view = view?;
        let bounds: NSRect = unsafe { msg_send![&*view, bounds] };
        let flipped: bool = unsafe { msg_send![&*view, isFlipped] };
        let y = if flipped { y } else { bounds.size.height - y };
        Some((view, NSPoint::new(x, y)))
    }

    pub fn share(text: String, x: f64, y: f64) {
        dispatch2::DispatchQueue::main().exec_async(move || {
            // SAFETY: the main queue runs on the main thread.
            let mtm = unsafe { MainThreadMarker::new_unchecked() };
            let Some((view, point)) = content_point(mtm, x, y) else {
                return;
            };
            let Some(class) = AnyClass::get(c"NSSharingServicePicker") else {
                return;
            };
            let items = NSArray::from_retained_slice(&[NSString::from_str(&text)]);
            let picker: Option<Retained<AnyObject>> = unsafe {
                let allocated: Allocated<AnyObject> = msg_send![class, alloc];
                msg_send![allocated, initWithItems: &*items]
            };
            let Some(picker) = picker else {
                return;
            };
            let rect = NSRect::new(point, NSSize::new(1.0, 1.0));
            unsafe {
                let _: () = msg_send![&*picker, showRelativeToRect: rect, ofView: &*view, preferredEdge: 1usize];
            }
            PICKER.with(|kept| *kept.borrow_mut() = Some(picker));
        });
    }

    pub fn look_up_text(text: String, x: f64, y: f64) {
        dispatch2::DispatchQueue::main().exec_async(move || {
            // SAFETY: the main queue runs on the main thread.
            let mtm = unsafe { MainThreadMarker::new_unchecked() };
            let Some((view, point)) = content_point(mtm, x, y) else {
                return;
            };
            let Some(class) = AnyClass::get(c"NSAttributedString") else {
                return;
            };
            let string = NSString::from_str(&text);
            let attributed: Option<Retained<AnyObject>> = unsafe {
                let allocated: Allocated<AnyObject> = msg_send![class, alloc];
                msg_send![allocated, initWithString: &*string]
            };
            if let Some(attributed) = attributed {
                unsafe {
                    let _: () = msg_send![&*view, showDefinitionForAttributedString: &*attributed, atPoint: point];
                }
            }
        });
    }

    fn image(data: &[u8]) -> Option<objc2::rc::Retained<NSImage>> {
        NSImage::initWithData(NSImage::alloc(), &NSData::with_bytes(data))
    }

    /// Shows `data` (a PNG) as the Dock icon of the running app.
    pub fn set_dock_icon(data: &'static [u8]) {
        dispatch2::DispatchQueue::main().exec_async(move || {
            // SAFETY: the main queue runs on the main thread.
            let mtm = unsafe { MainThreadMarker::new_unchecked() };
            if let Some(image) = image(data) {
                unsafe {
                    NSApplication::sharedApplication(mtm).setApplicationIconImage(Some(&image))
                };
            }
        });
    }

    /// The `.app` bundle the app runs from, when it runs from one.
    pub fn bundle() -> Option<std::path::PathBuf> {
        let exe = std::env::current_exe().ok()?;
        let bundle = exe.parent()?.parent()?.parent()?.to_path_buf();
        bundle
            .extension()
            .is_some_and(|extension| extension == "app")
            .then_some(bundle)
    }

    /// Electron's `persistent-app-icon.mjs`: the icon saved as the bundle's
    /// Finder icon, so the Dock and Finder show it while the app is closed.
    /// The signed bundle's resources stay as they are; only Finder's custom
    /// icon metadata changes.
    pub fn persist_icon(data: &[u8]) -> Result<bool, String> {
        let Some(bundle) = bundle() else {
            return Ok(false);
        };
        let image = image(data).ok_or("The icon could not be read.")?;
        let path = NSString::from_str(&bundle.to_string_lossy());
        let saved = NSWorkspace::sharedWorkspace().setIcon_forFile_options(
            Some(&image),
            &path,
            NSWorkspaceIconCreationOptions(0),
        );
        if saved {
            Ok(true)
        } else {
            Err("The application icon could not be saved; the application must be writable.".into())
        }
    }

    /// Removes the custom Finder icon `persist_icon` saved, if the bundle has
    /// one; resolves with whether it did.
    pub fn clear_icon() -> Result<bool, String> {
        let Some(bundle) = bundle() else {
            return Ok(false);
        };
        if !bundle.join("Icon\r").exists() {
            return Ok(false);
        }
        let path = NSString::from_str(&bundle.to_string_lossy());
        if NSWorkspace::sharedWorkspace().setIcon_forFile_options(
            None,
            &path,
            NSWorkspaceIconCreationOptions(0),
        ) {
            Ok(true)
        } else {
            Err("The application icon could not be reset; the application must be writable.".into())
        }
    }

    /// System Settings › Accessibility › Display: Reduce transparency and
    /// Increase contrast.
    pub fn display_accessibility() -> (bool, bool) {
        let workspace = NSWorkspace::sharedWorkspace();
        // SAFETY: both are BOOL properties of NSWorkspace, readable on any thread.
        unsafe {
            (
                msg_send![&*workspace, accessibilityDisplayShouldReduceTransparency],
                msg_send![&*workspace, accessibilityDisplayShouldIncreaseContrast],
            )
        }
    }

    /// Calls `changed` on the main thread whenever the system accent colour
    /// changes, from now on; observing starts once whatever the calls.
    pub fn watch_accent_changes(changed: fn()) {
        static ONCE: std::sync::Once = std::sync::Once::new();
        ONCE.call_once(move || {
            dispatch2::DispatchQueue::main().exec_async(move || {
                let block = block2::RcBlock::new(
                    move |_: std::ptr::NonNull<objc2_foundation::NSNotification>| changed(),
                );
                let queue = objc2_foundation::NSOperationQueue::mainQueue();
                let distributed = NSString::from_str("AppleColorPreferencesChangedNotification");
                // SAFETY: the observers live for the app's run; the tokens are
                // kept so the centers keep calling the block.
                unsafe {
                    let shared = objc2_foundation::NSDistributedNotificationCenter::defaultCenter()
                        .addObserverForName_object_queue_usingBlock(
                            Some(&distributed),
                            None,
                            Some(&queue),
                            &block,
                        );
                    let local = objc2_foundation::NSNotificationCenter::defaultCenter()
                        .addObserverForName_object_queue_usingBlock(
                            Some(objc2_app_kit::NSSystemColorsDidChangeNotification),
                            None,
                            Some(&queue),
                            &block,
                        );
                    std::mem::forget((shared, local));
                }
            });
        });
    }

    /// Calls `changed` on the main thread whenever Reduce transparency or
    /// Increase contrast changes, from now on; observing starts once
    /// whatever the calls.
    pub fn watch_display_accessibility_changes(changed: fn()) {
        static ONCE: std::sync::Once = std::sync::Once::new();
        ONCE.call_once(move || {
            dispatch2::DispatchQueue::main().exec_async(move || {
                let block = block2::RcBlock::new(
                    move |_: std::ptr::NonNull<objc2_foundation::NSNotification>| changed(),
                );
                let queue = objc2_foundation::NSOperationQueue::mainQueue();
                let name = NSString::from_str(
                    "NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification",
                );
                // SAFETY: the observer lives for the app's run; the token is
                // kept so the center keeps calling the block.
                unsafe {
                    let token = NSWorkspace::sharedWorkspace()
                        .notificationCenter()
                        .addObserverForName_object_queue_usingBlock(
                            Some(&name),
                            None,
                            Some(&queue),
                            &block,
                        );
                    std::mem::forget(token);
                }
            });
        });
    }

    /// The system accent colour (System Settings › Appearance) as `#rrggbb`.
    pub fn accent_color() -> Option<String> {
        let color =
            NSColor::controlAccentColor().colorUsingColorSpace(&NSColorSpace::sRGBColorSpace())?;
        Some(super::hex_color(
            color.redComponent(),
            color.greenComponent(),
            color.blueComponent(),
        ))
    }
}

#[cfg(not(target_os = "macos"))]
mod platform {
    pub fn set_dock_icon(_data: &'static [u8]) {}
    pub fn share(_text: String, _x: f64, _y: f64) {}
    pub fn look_up_text(_text: String, _x: f64, _y: f64) {}
    pub fn persist_icon(_data: &[u8]) -> Result<bool, String> {
        Ok(false)
    }
    pub fn clear_icon() -> Result<bool, String> {
        Ok(false)
    }
    pub fn accent_color() -> Option<String> {
        None
    }
    pub fn watch_accent_changes(_changed: fn()) {}
    pub fn watch_display_accessibility_changes(_changed: fn()) {}
    pub fn display_accessibility() -> (bool, bool) {
        (false, false)
    }
}

pub use platform::{
    accent_color, clear_icon, display_accessibility, look_up_text, persist_icon, set_dock_icon,
    share, watch_accent_changes, watch_display_accessibility_changes,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_icon_decodes_and_previews_without_its_shadow() {
        for (id, data) in ICONS {
            let (rgba, width, height) = decode_png(data).unwrap();
            assert_eq!((width, height), (512, 512), "{id}");
            let small = preview(&rgba, width, height, 96);
            assert_eq!(small.len(), 96 * 96 * 4);
            let opaque = small.chunks_exact(4).filter(|p| p[3] > 200).count();
            assert!(opaque > 96 * 96 / 2, "{id} keeps its body: {opaque}");
        }
    }

    #[test]
    fn the_preview_crops_to_the_body_and_drops_faint_pixels() {
        let (width, height) = (8, 8);
        let mut rgba = vec![0u8; width * height * 4];
        for y in 0..height {
            for x in 0..width {
                let at = (y * width + x) * 4;
                let body = (2..6).contains(&x) && (2..6).contains(&y);
                rgba[at..at + 4].copy_from_slice(if body {
                    &[200, 10, 10, 255]
                } else {
                    &[0, 0, 0, 60]
                });
            }
        }
        let small = preview(&rgba, width, height, 4);
        assert!(small.chunks_exact(4).all(|p| p == [200, 10, 10, 255]));
    }

    #[test]
    fn hex_colors() {
        assert_eq!(hex_color(0.0, 122.0 / 255.0, 1.0), "#007aff");
        assert_eq!(hex_color(2.0, -1.0, 0.5), "#ff0080");
    }
}
