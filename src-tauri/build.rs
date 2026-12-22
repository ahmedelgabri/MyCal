fn main() {
    println!("cargo:rerun-if-changed=desktop.m");
    println!("cargo:rerun-if-changed=../native/location/finders.h");
    let mut desktop = cc::Build::new();
    if cfg!(debug_assertions) {
        desktop.define("MYCAL_DEBUG", None);
    }
    desktop
        .file("desktop.m")
        .flag("-fobjc-arc")
        .compile("desktop");
    for name in [
        "AppKit",
        "CoreLocation",
        "MapKit",
        "UserNotifications",
        "ServiceManagement",
        "UniformTypeIdentifiers",
    ] {
        println!("cargo:rustc-link-lib=framework={name}");
    }
    tauri_build::build()
}
