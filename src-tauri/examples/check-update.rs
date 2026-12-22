//! Run the real updater against the release artifacts, always into a disposable app.
use std::{env, fs, path::Path, process::Command};
use tauri_plugin_updater::UpdaterExt;

fn check_installer(image: &Path, target: &Path) -> Result<(), Box<dyn std::error::Error>> {
    // A resumed publication downloads both artifacts. The cask must install the
    // same app as the verified update, not just a DMG with the expected name.
    let dir = tempfile::tempdir()?;
    let mount = dir.path().join("installer");
    let attached = Command::new("/usr/sbin/diskutil")
        .args([
            "image",
            "attach",
            "--readOnly",
            "--nobrowse",
            "--mountPoint",
        ])
        .arg(&mount)
        .arg(image)
        .status()?;
    if !attached.success() {
        return Err("Cannot mount the Next installer".into());
    }
    let comparison = Command::new("/usr/bin/diff")
        .arg("-qr")
        .arg(target)
        .arg(mount.join("MyCal Next.app"))
        .status();
    let detached = Command::new("/usr/sbin/diskutil")
        .arg("eject")
        .arg(&mount)
        .status()?;
    if !detached.success() {
        return Err("Cannot eject the Next installer".into());
    }
    if !comparison?.success() {
        return Err("Next installer does not match the verified update".into());
    }
    Ok(())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut context = tauri::generate_context!();
    let version = context.package_info().version.to_string();
    context.package_info_mut().version = "0.0.0".parse()?;
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)?;
    let dir = tempfile::tempdir()?;
    let target = dir.path().join("MyCal Next.app");
    fs::create_dir_all(target.join("Contents/MacOS"))?;
    let updater = app
        .updater_builder()
        .pubkey(env::var("MYCAL_TAURI_UPDATE_KEY")?)
        .executable_path(target.join("Contents/MacOS/mycal"))
        .build()?;
    let dist = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/next-dist");
    let feed = serde_json::from_slice(&fs::read(dist.join("mycal-next.json"))?)?;
    let update = updater.restore_update(feed)?.ok_or("Missing update")?;
    if update.version != version {
        return Err("Update does not match the app version".into());
    }
    let archive = fs::read(dist.join(format!("MyCal-Next-{version}-arm64.app.tar.gz")))?;
    let mut tampered = archive.clone();
    tampered[0] ^= 1;
    if update.install(tampered).is_ok() {
        return Err("Accepted modified update".into());
    }
    update.install(archive)?;
    let valid = Command::new("/usr/bin/codesign")
        .args(["--verify", "--deep", "--strict"])
        .arg(&target)
        .status()?;
    let cli = Command::new(target.join("Contents/Resources/bin/mycal-next"))
        .arg("--version")
        .output()?;
    if !valid.success()
        || !cli.status.success()
        || String::from_utf8(cli.stdout)?.trim() != format!("mycal-next {version}")
    {
        return Err("The installed update failed validation".into());
    }
    check_installer(
        &dist.join(format!("MyCal-Next-{version}-arm64.dmg")),
        &target,
    )?;
    println!("Verified the installer and installed MyCal Next {version} in a temporary directory");
    Ok(())
}
