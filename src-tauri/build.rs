fn main() {
    println!("cargo:rerun-if-changed=desktop.m");
    println!("cargo:rerun-if-changed=../native/location/finders.h");
    println!("cargo:rerun-if-changed=../native/channel.m");
    let mut desktop = cc::Build::new();
    if cfg!(debug_assertions) {
        desktop.define("MYCAL_DEBUG", None);
    }
    desktop
        .file("desktop.m")
        .file("../native/channel.m")
        .flag("-fobjc-arc")
        .compile("desktop");
    for name in [
        "AppKit",
        "Security",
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
