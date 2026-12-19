#[path = "notices/build.rs"]
mod notices;
use shadow_rs::ShadowBuilder;

fn main() {
    notices::generate();
    ShadowBuilder::builder()
        .build()
        .expect("generate build information");
    for path in ["src", "openapi.json", "../.git/HEAD", "../.git/refs/heads"] {
        if std::path::Path::new(path).exists() {
            println!("cargo:rerun-if-changed={path}");
        }
    }
    println!("cargo:rerun-if-changed=migrations");
    println!("cargo:rerun-if-changed=../frontend/dist");
    println!("cargo:rustc-check-cfg=cfg(embedded_web)");

    // API-only development and tests can run without a Node.js build.
    if std::path::Path::new("../frontend/dist/index.html").is_file() {
        println!("cargo:rustc-cfg=embedded_web");
    } else if std::env::var("PROFILE").unwrap() == "release" {
        panic!("Missing frontend/dist/index.html. Run pnpm build in frontend/ first.");
    }
}
