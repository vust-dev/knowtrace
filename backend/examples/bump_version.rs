//! Keep release metadata in sync without touching dependency versions or past releases.
use anyhow::{Context, Result, bail, ensure};
use clap::Parser;
use regex::Regex;
use std::{
    fs,
    path::{Path, PathBuf},
};

const CURRENT: &str = env!("CARGO_PKG_VERSION");

#[derive(Parser)]
#[command(about = "检查或更新项目版本")]
struct Args {
    /// 仅检查各处版本是否一致
    #[arg(long, conflicts_with_all = ["target", "dry_run"])]
    check: bool,
    #[arg(
        required_unless_present = "check",
        value_name = "major|minor|patch|vX.Y.Z"
    )]
    target: Option<String>,
    /// 仅预览变更
    #[arg(long)]
    dry_run: bool,
}

fn parse(v: &str) -> Result<[u64; 3]> {
    let parts = v
        .split('.')
        .map(|s| {
            let n = s.parse::<u64>().context("版本号应为 X.Y.Z")?;
            ensure!(n.to_string() == s, "版本号格式错误");
            Ok(n)
        })
        .collect::<Result<Vec<_>>>()?;
    parts
        .try_into()
        .map_err(|_| anyhow::anyhow!("版本号应为 X.Y.Z"))
}
fn next(current: &str, target: &str) -> Result<String> {
    let mut v = parse(current)?;
    if let Some(i) = ["major", "minor", "patch"]
        .iter()
        .position(|&s| s == target)
    {
        v[i] = v[i].checked_add(1).context("版本号过大")?;
        v[i + 1..].fill(0);
        Ok(format!("{}.{}.{}", v[0], v[1], v[2]))
    } else {
        let target = target.strip_prefix('v').unwrap_or(target);
        ensure!(parse(target)? > v, "请指定更高的版本号");
        Ok(target.to_owned())
    }
}

struct Change {
    path: PathBuf,
    before: String,
    after: String,
}

fn plan(root: &Path, current: &str, new: &str) -> Result<Vec<Change>> {
    let mut changes = vec![];
    // Each expression captures only the release number, never a dependency constraint.
    for (name, pattern, count) in [
        ("backend/Cargo.toml", r#"(?m)^version = "([^"]+)"\r?$"#, 1),
        (
            "backend/Cargo.lock",
            r#"(?m)^name = "knowtrace"\r?\nversion = "([^"]+)"\r?$"#,
            1,
        ),
        (
            "backend/openapi.json",
            r#"(?m)^    "version": "([^"]+)"\r?$"#,
            1,
        ),
        (
            "skills/knowtrace/manifest.json",
            r#"(?m)^  "version": "([^"]+)",\r?$"#,
            1,
        ),
    ] {
        let path = root.join(name);
        let before = fs::read_to_string(&path).with_context(|| name)?;
        let re = Regex::new(pattern)?;
        let matches: Vec<_> = re
            .captures_iter(&before)
            .map(|m| m.get(1).unwrap())
            .collect();
        ensure!(
            matches.len() == count && matches.iter().all(|m| m.as_str() == current),
            "{name} 应包含 {count} 处版本 {current}"
        );
        let mut after = before.clone();
        for m in matches.into_iter().rev() {
            after.replace_range(m.range(), new);
        }
        changes.push(Change {
            path,
            before,
            after,
        });
    }
    let path = root.join("CHANGELOG.md");
    let before = fs::read_to_string(&path)?;
    let after = update_changelog(&before, current, new)?;
    changes.push(Change {
        path,
        before,
        after,
    });
    Ok(changes)
}

fn update_changelog(log: &str, current: &str, new: &str) -> Result<String> {
    let newline = if log.contains("\r\n") { "\r\n" } else { "\n" };
    let mut headings = log.lines().filter(|line| line.starts_with("## "));
    let repo = "https://github.com/vust-dev/knowtrace";
    let pending = |version: &str| format!("## [Unreleased]({repo}/compare/v{version}...HEAD)");
    let release = |version: &str, previous: Option<&str>| {
        let url = match previous {
            Some(prev) => format!("{repo}/compare/v{prev}...v{version}"),
            None => format!("{repo}/releases/tag/v{version}"),
        };
        format!("## [{version}]({url}) - ")
    };
    let header = headings
        .next()
        .context("CHANGELOG.md 缺少 Unreleased 标题")?;
    let next_header = if header == "## [Unreleased]" {
        header.to_owned()
    } else {
        ensure!(
            header == pending(current),
            "CHANGELOG.md 的 Unreleased 链接应从 v{current} 开始比较"
        );
        pending(new)
    };
    let latest = headings.next().context("CHANGELOG.md 缺少已发布版本")?;
    let previous = headings
        .next()
        .map(|line| {
            line.strip_prefix("## [")
                .and_then(|s| s.split_once("]("))
                .map(|(version, _)| version)
                .context("历史版本标题格式错误")
        })
        .transpose()?;
    let date = latest
        .strip_prefix(&release(current, previous))
        .with_context(|| format!("请检查 CHANGELOG.md 的版本 {current} 及其链接"))?;
    chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d").context("版本日期应为 YYYY-MM-DD")?;
    if current == new {
        return Ok(log.to_owned());
    }
    let today = chrono::Local::now().date_naive();
    let published = release(new, Some(current));
    Ok(log.replacen(
        header,
        &format!("{next_header}{newline}{newline}{published}{today}"),
        1,
    ))
}

fn apply(changes: &[Change]) -> Result<()> {
    for (index, change) in changes.iter().enumerate() {
        if let Err(e) = fs::write(&change.path, &change.after) {
            for entry in changes[..=index].iter().rev() {
                if let Err(err) = fs::write(&entry.path, &entry.before) {
                    eprintln!("回滚 {} 失败 {err}", entry.path.display());
                }
            }
            bail!("写入 {} 失败 {e}", change.path.display());
        }
    }
    Ok(())
}
fn main() -> Result<()> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let args = Args::parse();
    let Some(target) = args.target else {
        plan(root, CURRENT, CURRENT)?;
        println!("版本一致 v{CURRENT}");
        return Ok(());
    };
    let new = next(CURRENT, &target)?;
    let changes = plan(root, CURRENT, &new)?;
    println!("v{CURRENT} → v{new}");
    for c in &changes {
        println!("{}", c.path.strip_prefix(root)?.display());
    }
    if !args.dry_run {
        apply(&changes)?;
        println!("已同步版本，请补充 CHANGELOG.md 的新版本内容。");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn version_targets() {
        for (target, expected) in [
            ("patch", "1.2.4"),
            ("minor", "1.3.0"),
            ("major", "2.0.0"),
            ("v3.4.5", "3.4.5"),
        ] {
            assert_eq!(next("1.2.3", target).unwrap(), expected);
        }
        for bad in ["1.2.3", "0.1.0", "v2", "2.01.0", "2.0.0-rc.1"] {
            assert!(next("1.2.3", bad).is_err());
        }
    }
    #[test]
    fn release_moves_pending_entries_and_preserves_history() -> Result<()> {
        let repo = "https://github.com/vust-dev/knowtrace";
        let history = format!(
            "## [0.1.0]({repo}/releases/tag/v0.1.0) - 2026-12-16\n\n### Added\n\n- 首次发布"
        );
        let log = format!(
            "## [Unreleased]({repo}/compare/v0.1.0...HEAD)\n\n### Fixed\n\n- 搜索\n\n{history}\n"
        );
        assert!(update_changelog(&log, "0.2.0", "0.2.0").is_err());
        let updated = update_changelog(&log, "0.1.0", "0.1.1")?;
        assert!(updated.starts_with(&format!(
            "## [Unreleased]({repo}/compare/v0.1.1...HEAD)\n\n## [0.1.1]({repo}/compare/v0.1.0...v0.1.1) - "
        )));
        assert!(updated.ends_with(&format!("\n\n### Fixed\n\n- 搜索\n\n{history}\n")));
        assert_eq!(update_changelog(&updated, "0.1.1", "0.1.1")?, updated);
        let plain = log.replacen(log.lines().next().unwrap(), "## [Unreleased]", 1);
        let bumped = update_changelog(&plain, "0.1.0", "0.1.1")?;
        assert!(bumped.starts_with("## [Unreleased]\n\n## [0.1.1]("));
        assert_eq!(update_changelog(&bumped, "0.1.1", "0.1.1")?, bumped);
        let broken = updated.replace("v0.1.0...v0.1.1", "v0.0.1...v0.1.1");
        assert!(update_changelog(&broken, "0.1.1", "0.1.1").is_err());
        Ok(())
    }

    #[test]
    fn upgrade_preserves_history_and_detects_drift() -> Result<()> {
        let src = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let tmp = tempfile::tempdir()?;
        let target = next(CURRENT, "patch")?;
        for change in plan(src, CURRENT, &target)? {
            let dst = tmp.path().join(change.path.strip_prefix(src)?);
            fs::create_dir_all(dst.parent().unwrap())?;
            fs::write(dst, change.before)?;
        }
        let changes = plan(tmp.path(), CURRENT, &target)?;
        apply(&changes)?;
        plan(tmp.path(), &target, &target)?;
        let manifest = tmp.path().join("skills/knowtrace/manifest.json");
        let updated = fs::read_to_string(&manifest)?;
        let skill: serde_json::Value = serde_json::from_str(&updated)?;
        assert_eq!(skill["version"], target);
        fs::write(&manifest, updated.replace(&target, CURRENT))?;
        assert!(plan(tmp.path(), &target, &target).is_err());
        fs::write(&manifest, updated)?;
        plan(tmp.path(), &target, &target)?;
        let log = fs::read_to_string(tmp.path().join("CHANGELOG.md"))?;
        assert!(log.contains(&format!("## [{CURRENT}](")));
        for name in ["README.md", "compose.yaml"] {
            assert!(!tmp.path().join(name).exists());
        }
        fs::write(tmp.path().join("backend/openapi.json"), "")?;
        assert!(plan(tmp.path(), &target, &target).is_err());
        Ok(())
    }
}
