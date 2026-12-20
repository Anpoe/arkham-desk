fn main() {
    for (from, to) in [
        ("../frontend/src/index.css", "splash/theme.css"),
        (
            "../frontend/src/cinzel-latin-600-normal.woff2",
            "splash/cinzel-latin-600-normal.woff2",
        ),
        (
            "../frontend/static/ARKHAM-logo.svg",
            "splash/ARKHAM-logo.svg",
        ),
    ] {
        println!("cargo:rerun-if-changed={from}");
        std::fs::copy(from, to).expect("copy ARKHAM branding");
    }
    println!("cargo:rerun-if-changed=splash/index.html");
    println!("cargo:rerun-if-changed=splash/startup.css");
    println!("cargo:rerun-if-changed=splash/startup.js");
    println!("cargo:rerun-if-changed=splash/icons.js");
    tauri_build::build()
}
