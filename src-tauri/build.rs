fn main() {
    println!("cargo:rerun-if-changed=desktop.m");
    println!("cargo:rerun-if-changed=../native/secondary-dates.h");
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
        "Security",
        "CoreLocation",
        "MapKit",
        "UserNotifications",
        "ServiceManagement",
        "UniformTypeIdentifiers",
        "WebKit",
    ] {
        println!("cargo:rustc-link-lib=framework={name}");
    }
    #[cfg(feature = "app")]
    tauri_build::build();
}
