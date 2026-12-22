//! 按实际目标平台收集运行依赖，生成供单文件部署离线读取的许可清单。
use flate2::{Compression, write::GzEncoder};
use serde_json::json;
use std::{
    collections::BTreeSet,
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};

/// 排除测试、构建工具及过程宏，保留同一依赖的不同版本。
fn dependencies() -> BTreeSet<String> {
    let output = Command::new(env::var_os("CARGO").unwrap())
        .args([
            "tree",
            "--locked",
            "--offline",
            "--target",
            &env::var("TARGET").unwrap(),
            "--edges",
            "normal,no-proc-macro",
            "--prefix",
            "none",
            "--format",
            "{p}|{l}|{r}",
        ])
        .output()
        .expect("读取 Cargo 依赖树");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout)
        .unwrap()
        .lines()
        .skip(1)
        .map(|line| line.trim_end_matches(" (*)").to_owned())
        .collect()
}

/// 读取包内的全部许可与附加声明，缺失时阻止生成不完整的发布包。
fn terms(dir: &Path, name: &str, version: &str) -> String {
    let mut files = Vec::new();
    for item in fs::read_dir(dir).unwrap() {
        let path = item.unwrap().path();
        let file = path
            .file_name()
            .unwrap()
            .to_string_lossy()
            .to_ascii_uppercase();
        if [
            "LICENSE",
            "LICENCE",
            "COPYING",
            "NOTICE",
            "UNLICENSE",
            "COPYRIGHT",
        ]
        .iter()
        .any(|p| file.starts_with(p))
        {
            if path.is_dir() {
                files.extend(
                    fs::read_dir(path)
                        .unwrap()
                        .map(|e| e.unwrap().path())
                        .filter(|p| p.is_file()),
                );
            } else {
                files.push(path);
            }
        }
    }
    // 绑定包声明 MIT，随包静态编译的 libwebp 另附许可与专利声明。
    if name == "libwebp-sys" && version == "0.9.6" {
        files.extend([
            PathBuf::from("notices/libwebp-sys-0.9.6.MIT"),
            dir.join("vendor/COPYING"),
            dir.join("vendor/PATENTS"),
        ]);
    }
    files.sort();
    // 两个发布包仅在上游仓库根目录提供许可，来源 Nugine/simd@d74c030d。
    if files.is_empty() && matches!(name, "uuid-simd" | "vsimd") && version == "0.8.0" {
        return include_str!("simd-0.8.0.MIT").into();
    }
    let text = files
        .iter()
        .map(|p| fs::read_to_string(p).unwrap_or_else(|e| panic!("{}: {e}", p.display())))
        .collect::<Vec<_>>()
        .join("\n\n");
    assert!(!text.trim().is_empty(), "缺少许可原文：{name} {version}");
    text
}

/// SQLite 由绑定库随包编译，版本和公有领域声明取自同一份头文件。
fn sqlite(dir: &Path) -> serde_json::Value {
    let header = fs::read_to_string(dir.join("sqlite3/sqlite3.h")).unwrap();
    let version = header
        .lines()
        .find(|l| l.starts_with("#define SQLITE_VERSION "))
        .unwrap()
        .split('"')
        .nth(1)
        .unwrap();
    let text = header
        .lines()
        .skip(1)
        .take_while(|line| !line.starts_with("*******"))
        .map(|line| line.trim_start_matches('*').trim())
        .collect::<Vec<_>>()
        .join("\n");
    json!({"name":"SQLite","version":version,"url":"https://sqlite.org/","license":"Public Domain","text":text})
}

/// 复用 Cargo 已下载的源码，构建和运行期间都不访问外部许可服务。
pub fn generate() {
    for path in [
        "Cargo.lock",
        "Cargo.toml",
        "notices",
        "../LICENSE",
        "../NOTICE",
    ] {
        println!("cargo:rerun-if-changed={path}");
    }
    let home = PathBuf::from(env::var_os("CARGO_HOME").unwrap());
    let mut roots: Vec<_> = fs::read_dir(home.join("registry/src"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .collect();
    roots.sort();
    let mut components = Vec::new();
    for line in dependencies() {
        let mut parts = line.split('|');
        let (name, version) = parts.next().unwrap().split_once(" v").unwrap();
        let license = parts.next().unwrap();
        let repo = parts.next().unwrap();
        let dir = roots
            .iter()
            .map(|root| root.join(format!("{name}-{version}")))
            .find(|p| p.is_dir())
            .unwrap_or_else(|| panic!("未找到依赖源码：{name} {version}"));
        let url = if repo.starts_with("https://") {
            repo.to_owned()
        } else {
            format!("https://crates.io/crates/{name}")
        };
        assert!(!license.is_empty(), "缺少许可证标识：{name} {version}");
        components.push(json!({"name":name,"version":version,"url":url,"license":license,"text":terms(&dir,name,version)}));
        if name == "libsqlite3-sys" {
            components.push(sqlite(&dir));
        }
    }
    let path = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("server-notices.json");
    let mut gzip = GzEncoder::new(
        fs::File::create(path.with_extension("json.gz")).unwrap(),
        Compression::best(),
    );
    serde_json::to_writer(&mut gzip, &components).unwrap();
    gzip.finish().unwrap();
}
