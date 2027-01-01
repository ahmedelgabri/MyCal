//! What macOS does for the app: the menu bar, notifications, the login item, places and the clipboard
//! (desktop.m).
use serde_json::Value;
use std::{
    ffi::{c_char, c_void, CStr, CString},
    sync::OnceLock,
};

extern "C" {
    fn calendar_menus(testing: bool) -> bool;
    fn calendar_start(icon: *const u8, len: usize);
    fn calendar_native(json: *const c_char);
    fn calendar_login() -> bool;
    fn calendar_at_login() -> bool;
    fn calendar_finish_termination() -> bool;
    fn calendar_refuse(message: *const c_char);
    fn calendar_system_version(major: *mut i64, minor: *mut i64, patch: *mut i64);
    fn calendar_time(at: i64, day: bool, use_24_hour: bool) -> *mut c_char;
    fn calendar_edit(what: *const c_char, selection: *const c_char);
    fn calendar_substitutions(flipped: i32) -> i32;
    fn calendar_language(languages: *const c_char) -> *mut c_char;
    fn calendar_first_weekday() -> i32;
    fn calendar_secondary_dates(
        kind: *const c_char,
        language: *const c_char,
        first: i32,
    ) -> *mut c_char;
    fn calendar_words(
        language: *const c_char,
        template: *const c_char,
        zone: *const c_char,
        start: f64,
        end: f64,
    ) -> *mut c_char;
    fn calendar_list(language: *const c_char, items: *const c_char) -> *mut c_char;
    fn free(pointer: *mut c_void);
}

type Listener = Box<dyn Fn(Value) + Send + Sync>;
static LISTENER: OnceLock<Listener> = OnceLock::new();
// MyCal's drawing with an "N" or an "A", to tell the apps apart in the menu bar.
#[cfg(not(feature = "rune"))]
const ICON: &[u8] = include_bytes!("../../build/badges/menu-bar-next@2x.png");
#[cfg(not(feature = "rune"))]
const SMALL_ICON: &[u8] = include_bytes!("../../build/badges/menu-bar-next.png");
#[cfg(feature = "rune")]
const ICON: &[u8] = include_bytes!("../../build/badges/menu-bar-alpha@2x.png");
#[cfg(feature = "rune")]
const SMALL_ICON: &[u8] = include_bytes!("../../build/badges/menu-bar-alpha.png");

/// The app's name in the texts of desktop.m.
#[no_mangle]
extern "C" fn calendar_name() -> *const c_char {
    static NAME: OnceLock<CString> = OnceLock::new();
    NAME.get_or_init(|| CString::new(crate::NAME).unwrap())
        .as_ptr()
}

// AppKit borrows these embedded images only during startup.
#[no_mangle]
extern "C" fn calendar_dock_icon(dark: bool, len: &mut usize) -> *const u8 {
    let png: &[u8] = if dark {
        include_bytes!("../../resources/brand/dock-icon-dark.png")
    } else {
        include_bytes!("../../resources/brand/dock-icon-light.png")
    };
    *len = png.len();
    png.as_ptr()
}

/// "NEXT" or "ALPHA", over whatever icon the Dock shows.
#[no_mangle]
extern "C" fn calendar_badge(len: &mut usize) -> *const u8 {
    #[cfg(not(feature = "rune"))]
    let svg = include_bytes!("../../build/badges/next.svg");
    #[cfg(feature = "rune")]
    let svg = include_bytes!("../../build/badges/alpha.svg");
    *len = svg.len();
    svg.as_ptr()
}

#[no_mangle]
extern "C" fn calendar_tray_icon(len: &mut usize) -> *const u8 {
    *len = SMALL_ICON.len();
    SMALL_ICON.as_ptr()
}

#[no_mangle]
extern "C" fn calendar_event(raw: *const c_char) {
    // AppKit passes a borrowed UTF-8 string which lives only for this call.
    let bytes = unsafe { CStr::from_ptr(raw) }.to_bytes();
    if let (Some(listener), Ok(message)) = (LISTENER.get(), serde_json::from_slice(bytes)) {
        listener(message);
    }
}

/// Hears what the person chooses in the menu bar, the Dock and notifications. Once, before `start`.
pub fn listen(listener: impl Fn(Value) + Send + Sync + 'static) {
    assert!(LISTENER.set(Box::new(listener)).is_ok(), "one desktop");
}

/// Adds the app's own Dock menu. False when the app delegate has these actions already.
pub fn install_menus(testing: bool) -> bool {
    unsafe { calendar_menus(testing) }
}

/// Shows the menu bar item. On the main thread.
pub fn start() {
    unsafe { calendar_start(ICON.as_ptr(), ICON.len()) }
}

/// On the main thread.
pub fn send(message: &Value) {
    let payload = CString::new(message.to_string()).unwrap();
    unsafe { calendar_native(payload.as_ptr()) }
}

pub fn opens_at_login() -> bool {
    unsafe { calendar_login() }
}

/// Whether macOS opened the app at login. Only while the app finishes launching.
pub fn launched_at_login() -> bool {
    unsafe { calendar_at_login() }
}

/// Answers macOS when it asked the app to quit. False when it did not. On the main thread.
pub fn finish_termination() -> bool {
    unsafe { calendar_finish_termination() }
}

pub fn refuse(message: &str) {
    let prompt = CString::new(message).unwrap_or_default();
    unsafe { calendar_refuse(prompt.as_ptr()) }
}

pub fn system_version() -> String {
    let (mut major, mut minor, mut patch) = (0, 0, 0);
    unsafe { calendar_system_version(&mut major, &mut minor, &mut patch) };
    format!("{major}.{minor}.{patch}")
}

/// What an item of the Edit or View menu does with the focused view. `selection` is the text to speak when
/// no field has one selected.
pub fn edit(what: &str, selection: &str) {
    let [what, selection] = [what, selection].map(|text| CString::new(text).unwrap_or_default());
    unsafe { calendar_edit(what.as_ptr(), selection.as_ptr()) }
}

/// Which changes macOS makes in text that is typed: smart quotes, smart dashes, and the user's
/// replacements. Those that are in `flipped` are switched first.
pub fn substitutions(flipped: [bool; 3]) -> [bool; 3] {
    let bits = (0..3).map(|at| i32::from(flipped[at]) << at).sum();
    let on = unsafe { calendar_substitutions(bits) };
    std::array::from_fn(|at| on & 1 << at != 0)
}

/// A text that desktop.m made with strdup.
unsafe fn taken(raw: *mut c_char) -> String {
    if raw.is_null() {
        return String::new();
    }
    let text = CStr::from_ptr(raw).to_string_lossy().into_owned();
    free(raw.cast());
    text
}

/// A time or a day, in the order and with the signs of the region.
pub fn local_label(at: i64, day: bool, use_24_hour: bool) -> String {
    unsafe { taken(calendar_time(at, day, use_24_hour)) }
}

/// The one of these languages that is nearest to the first language of the user.
pub fn language(languages: &[&str]) -> String {
    let all = CString::new(languages.join(",")).unwrap_or_default();
    unsafe { taken(calendar_language(all.as_ptr())) }
}

/// The day that weeks start with in the region of this Mac, where 0 is Sunday.
pub fn first_weekday() -> u32 {
    unsafe { calendar_first_weekday() }.unsigned_abs() % 7
}

#[derive(Clone, Debug, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecondaryDate {
    pub day: String,
    pub day_number: String,
    pub month_day: String,
    pub month: String,
    pub year: String,
    pub full: String,
}

/// A block of civil days beginning at `first` (days since 1970-01-01).
pub fn secondary_dates(
    kind: &str,
    language: &str,
    first: i32,
) -> serde_json::Result<Vec<SecondaryDate>> {
    let [kind, language] = [kind, language].map(|s| CString::new(s).unwrap_or_default());
    let json = unsafe {
        taken(calendar_secondary_dates(
            kind.as_ptr(),
            language.as_ptr(),
            first,
        ))
    };
    serde_json::from_str(&json)
}

/// A date, or a range up to `end`, in the words of a language and with the parts of an ICU template. The
/// times are seconds since 1970.
pub fn words(language: &str, template: &str, zone: &str, start: i64, end: Option<i64>) -> String {
    let [language, template, zone] =
        [language, template, zone].map(|text| CString::new(text).unwrap_or_default());
    let end = end.map_or(f64::NAN, |end| end as f64);
    unsafe {
        taken(calendar_words(
            language.as_ptr(),
            template.as_ptr(),
            zone.as_ptr(),
            start as f64,
            end,
        ))
    }
}

#[test]
fn secondary_dates_follow_the_chosen_calendar_and_language() {
    // 11 November 2026 starts Jumada II in Umm al-Qura, a day before Civil.
    let umm = secondary_dates("islamic-umalqura", "en-GB", 20768).unwrap();
    let civil = secondary_dates("islamic-civil", "ar", 20768).unwrap();
    assert_eq!(umm.len(), 128);
    assert_eq!(umm[0].day, umm[0].month_day);
    assert_eq!(umm[0].day_number, "1");
    assert_eq!(civil[1].day_number, "١");
    assert_eq!(umm[0].year, "1448 AH");
    assert_eq!(umm[1].day, "2");
    assert_eq!(civil[0].day, "٣٠");
    assert_eq!(civil[1].day, civil[1].month_day);
    assert!(civil[1].year.contains("١٤٤٨"));
    for kind in ["persian", "hebrew", "chinese"] {
        let dates = secondary_dates(kind, "ar", 20768).unwrap();
        assert_eq!(dates.len(), 128);
        assert!(dates.iter().all(|d| !d.full.is_empty()));
    }
}

/// "A, B, and C" in a language.
pub fn list(language: &str, items: &[&str]) -> String {
    let language = CString::new(language).unwrap_or_default();
    let items = CString::new(items.join("\n")).unwrap_or_default();
    unsafe { taken(calendar_list(language.as_ptr(), items.as_ptr())) }
}
