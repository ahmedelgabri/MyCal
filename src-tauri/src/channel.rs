use std::ffi::{c_char, CStr, CString};

extern "C" {
    fn calendar_guard(directory: *const c_char, next: bool, probe: bool) -> *const c_char;
    fn calendar_sibling(next: bool) -> bool;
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

// Run only the installed Stable exporter, before Tauri creates its profile.
// It takes the service lock itself, so a crash here cannot unlock a live copy.
pub fn prepare() -> anyhow::Result<()> {
    let support = std::env::home_dir()
        .ok_or_else(|| anyhow::anyhow!("No home folder"))?
        .join("Library/Application Support");
    if support.join("com.ahmedelgabri.mycal.tauri").try_exists()?
        || !support.join("MyCal/events.db").try_exists()?
    {
        return Ok(());
    }
    check(true, None)?;
    anyhow::ensure!(
        unsafe { calendar_sibling(false) },
        "Install a compatible signed MyCal beside MyCal Next before setting up Next."
    );
    let exe = std::env::current_exe()?;
    let stable = exe
        .ancestors()
        .nth(4)
        .ok_or_else(|| anyhow::anyhow!("Open the installed app."))?
        .join("MyCal.app/Contents/MacOS/MyCal");
    let status = std::process::Command::new(stable)
        .arg("--prepare-next")
        .status()?;
    if !status.success() {
        std::process::exit(1);
    }
    Ok(())
}

pub fn refuse(message: &str) -> ! {
    eprintln!("{message}");
    if !std::env::args().any(|arg| arg == "--background") {
        let prompt = CString::new(message).unwrap();
        unsafe { calendar_refuse(prompt.as_ptr()) };
    }
    std::process::exit(1)
}
