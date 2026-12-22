use std::ffi::{c_char, CStr, CString};

extern "C" {
    fn calendar_guard(directory: *const c_char, next: bool, probe: bool) -> *const c_char;
    fn calendar_refuse(message: *const c_char);
}

pub fn check(probe: bool, test_directory: Option<&std::path::Path>) -> anyhow::Result<()> {
    let dir = test_directory
        .map(|p| CString::new(p.as_os_str().as_encoded_bytes()))
        .transpose()?;
    let message = unsafe {
        calendar_guard(
            dir.as_ref().map_or(std::ptr::null(), |d| d.as_ptr()),
            true,
            probe,
        )
    };
    if !message.is_null() {
        if !probe && dir.is_none() && !std::env::args().any(|arg| arg == "--background") {
            unsafe { calendar_refuse(message) };
        }
        anyhow::bail!("{}", unsafe { CStr::from_ptr(message) }.to_string_lossy())
    }
    Ok(())
}
