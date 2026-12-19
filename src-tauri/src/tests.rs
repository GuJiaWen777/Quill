use super::{backup, data, health, prompts, skills};
use anyhow::Result;
use serde_json::{json, Value};
use std::fs;

pub(crate) fn fixture() -> Result<(tempfile::TempDir, data::Config)> {
    let temp = tempfile::tempdir()?;
    let mut cfg = data::Config::load(temp.path())?;
    for fw in &mut cfg.frameworks {
        fw.path = temp.path().join("frameworks").join(&fw.id);
        fs::create_dir_all(&fw.path)?;
    }
    cfg.save(temp.path())?;
    Ok((temp, cfg))
}

#[test]
fn migrate_installed_profile_once() -> Result<()> {
    let temp = tempfile::tempdir()?;
    let base = temp.path();
    let old = base.join("AIBench Lite");
    let mut cfg = data::Config::load(&old)?;
    let external = base.join("custom-skills");
    cfg.frameworks[0].path = external.clone();
    cfg.frameworks[1].path = old.join("local-skills");
    cfg.save(&old)?;
    fs::create_dir_all(&cfg.archive_path)?;
    fs::write(cfg.archive_path.join("example"), "archived")?;
    prompts::handle(&old, &cfg, "prompts:create", &json!(["demo", "kept", []]))?;
    fs::rename(old.join(data::DB_NAME), old.join("aibench.db"))?;
    fs::create_dir(base.join("Quill"))?;

    let root = data::installed_root(base)?;
    assert_eq!(root, base.join("Quill"));
    assert!(!old.exists());
    // Retry after the directory was moved but before the database was renamed.
    assert_eq!(data::installed_root(base)?, root);
    data::migrate_db(&root)?;
    let cfg = data::Config::load(&root)?;
    assert_eq!(cfg.archive_path, root.join("archive"));
    assert_eq!(
        fs::read_to_string(cfg.archive_path.join("example"))?,
        "archived"
    );
    assert_eq!(cfg.export_path, root.join("exports/prompts"));
    assert_eq!(cfg.frameworks[0].path, external);
    assert_eq!(cfg.frameworks[1].path, root.join("local-skills"));
    assert!(!root.join("aibench.db").exists());

    fs::create_dir(&old)?;
    fs::write(old.join("aibench.db"), "unrelated")?;
    assert_eq!(data::installed_root(base)?, root);
    data::migrate_db(&root)?;
    assert_eq!(fs::read_to_string(old.join("aibench.db"))?, "unrelated");
    assert_eq!(
        prompts::handle(&root, &cfg, "prompts:list", &json!([]))?[0]["body"],
        "kept"
    );
    Ok(())
}

#[test]
fn restore_legacy_backup_into_quill() -> Result<()> {
    use std::io::Write;
    let (dir, cfg) = fixture()?;
    let root = dir.path();
    prompts::handle(root, &cfg, "prompts:create", &json!(["demo", "legacy", []]))?;
    let file = root.join("legacy.zip");
    let mut zip = zip::ZipWriter::new(fs::File::create(&file)?);
    let options = zip::write::SimpleFileOptions::default();
    zip.start_file("manifest.json", options)?;
    zip.write_all(br#"{"version":1,"format":"aibench-backup","skills":[],"counts":{}}"#)?;
    zip.start_file("data/aibench.db", options)?;
    zip.write_all(&fs::read(root.join(data::DB_NAME))?)?;
    zip.finish()?;
    let (dest, new_cfg) = fixture()?;
    backup::restore(dest.path(), &new_cfg, &file, &json!({}))?;
    assert_eq!(
        prompts::handle(dest.path(), &new_cfg, "prompts:list", &json!([]))?[0]["body"],
        "legacy"
    );
    Ok(())
}

#[test]
fn revisions_tags_and_snapshot() -> Result<()> {
    let (dir, cfg) = fixture()?;
    let call = |ch: &str, a: Value| prompts::handle(dir.path(), &cfg, ch, &a);
    let first = call("prompts:create", json!(["分析", "正文", [" 测试", "测试"]]))?;
    assert_eq!(first["tags"], json!(["测试"]));
    let id = &first["id"];
    for n in 0..52 {
        call(
            "prompts:update",
            json!([id, "分析", n.to_string(), ["测试"]]),
        )?;
    }
    let revs = call("prompts:listRevisions", json!([id]))?;
    assert_eq!(revs.as_array().unwrap().len(), 50);
    let restored = call("prompts:restoreRevision", json!([id, revs[0]["id"]]))?;
    assert_eq!(restored["body"], "50");
    assert_eq!(
        call("prompts:renameCategory", json!(["测试", "示例"]))?[0]["promptCount"],
        1
    );
    call("prompts:favorite", json!([id, true]))?;
    call("prompts:used", json!([id]))?;
    let current = call("prompts:list", json!([]))?[0].clone();
    assert_eq!(current["favorite"], true);
    assert!(current["lastUsed"].is_string());
    let zip = dir.path().join("backup.zip");
    backup::create(dir.path(), &cfg, &zip, false)?;
    call("prompts:delete", json!([id]))?;
    assert_eq!(call("prompts:list", json!([]))?, json!([]));
    let result = backup::restore(dir.path(), &cfg, &zip, &json!({"restoreConfig":true}))?;
    assert!(
        std::path::Path::new(result["safetyBackupPath"].as_str().unwrap())
            .join(data::DB_NAME)
            .is_file()
    );
    assert_eq!(call("prompts:list", json!(["分析", "示例"]))?[0], current);
    assert_eq!(
        call("prompts:listRevisions", json!([id]))?
            .as_array()
            .unwrap()
            .len(),
        50
    );
    let export = call("prompts:exportOne", json!([id]))?;
    assert!(fs::read_to_string(export.as_str().unwrap())?.contains("50"));
    Ok(())
}

#[test]
fn compare_archive_and_reinstall() -> Result<()> {
    let (dir, cfg) = fixture()?;
    let call = |ch: &str, a: Value| skills::handle(&cfg, ch, &a);
    let src = cfg.fw("cursor")?.path.join("review");
    fs::create_dir_all(&src)?;
    fs::write(
        src.join("SKILL.md"),
        "---\r\nname: review\r\ndescription: 测试\r\nextra: keep\r\n---\r\nbody",
    )?;
    call(
        "skills:update",
        json!([{"frameworkId":"cursor","dirName":"review","name":"review","description":"描述","body":"new"}]),
    )?;
    assert!(fs::read_to_string(src.join("SKILL.md"))?.contains("extra: keep"));
    assert!(call("skills:get", json!(["cursor", ".."])).is_err());
    call("skills:sync", json!(["cursor", "review", ["codex"]]))?;
    let args = json!(["review", "cursor", "codex"]);
    assert_eq!(call("skills:diff", args.clone())?["identical"], true);
    fs::write(src.join("notes.md"), "delta")?;
    let diff = call("skills:diff", args)?;
    let file = diff["files"]
        .as_array()
        .unwrap()
        .iter()
        .find(|f| f["path"] == "notes.md")
        .unwrap();
    assert_eq!(file["status"], "onlyA");
    let args = json!(["cursor", "review", "notes.md", file["aDigest"]]);
    assert_eq!(call("skills:preview", args.clone())?, "delta");
    fs::write(src.join("notes.md"), "changed")?;
    assert!(call("skills:preview", args).is_err());
    call("skills:remove", json!(["cursor", "review"]))?;
    assert!(!src.exists());
    let key = call("archive:list", json!([]))?[0]["id"].clone();
    let zip = dir.path().join("backup.zip");
    backup::create(dir.path(), &cfg, &zip, true)?;
    call("archive:deletePermanent", json!([key]))?;
    let result = backup::restore(dir.path(), &cfg, &zip, &json!({"restoreSkills":true}))?;
    assert_eq!(result["archiveRestored"], true);
    assert_eq!(result["skillsSkipped"][0]["reason"], "TARGET_EXISTS");
    call("archive:restore", json!([key, ["cursor"]]))?;
    assert!(src.join("SKILL.md").exists() && !src.join(".archive.json").exists());
    assert_eq!(
        health::scan(dir.path(), &cfg, None)?["summary"]["errors"],
        0
    );
    Ok(())
}

#[test]
fn rejects_unsafe_paths_and_newer_schema() -> Result<()> {
    for part in ["..", "a\\b", "a/b", "C:hi", "name.", ".", ""] {
        assert!(skills::segment(part).is_err());
    }
    let (dir, _) = fixture()?;
    let db = data::db(dir.path())?;
    db.execute_batch("PRAGMA user_version=2")?;
    assert!(data::db(dir.path()).is_err());
    Ok(())
}

#[test]
fn import_is_atomic_and_preserves_distinct_bodies() -> Result<()> {
    let (dir, cfg) = fixture()?;
    let rows = crate::imports::preview(&json!([
        {"name":"a.md","content":"---\r\ntitle: 计划\r\ntags: [demo]\r\n---\r\n\r\n正文"},
        {"name":"b.json","content":r#"{"prompts":[{"title":"计划","body":"正文"},{"title":"计划","body":"另一份"}]}"#}
    ]))?;
    assert_eq!(
        rows[0],
        json!({"title":"计划","body":"正文","tags":["demo"]})
    );
    let import = |rows: Value| prompts::handle(dir.path(), &cfg, "prompts:import", &json!([rows]));
    assert_eq!(import(rows.clone())?, json!({"added":2,"skipped":1}));
    assert_eq!(import(rows)?, json!({"added":0,"skipped":3}));
    assert!(
        import(json!([{"title":"rollback","body":"test"},{"title":"bad","body":" "}])).is_err()
    );
    assert_eq!(
        prompts::handle(dir.path(), &cfg, "prompts:list", &json!([]))?
            .as_array()
            .unwrap()
            .len(),
        2
    );
    Ok(())
}

#[test]
fn automatic_backups_rotate_only_after_success() -> Result<()> {
    let (dir, mut cfg) = fixture()?;
    let root = dir.path();
    let daily = |day| {
        backup::daily_backup(
            root,
            chrono::NaiveDate::from_ymd_opt(2026, 12, day).unwrap(),
        )
    };
    let dest = root.join("auto-backups");
    daily(1)?;
    fs::write(dest.join("manual.zip"), "keep")?;
    prompts::handle(root, &cfg, "prompts:create", &json!(["demo", "body", []]))?;
    let first = dest.join("AIBench-Lite-auto-2026-12-01.zip");
    let renamed = dest.join("Quill-auto-2026-12-01.zip");
    fs::rename(&renamed, &first)?;
    assert_eq!(backup::last_backup(root).as_deref(), Some("2026-12-01"));
    daily(1)?;
    assert!(!renamed.exists());
    assert_eq!(backup::inspect(&first)?["manifest"]["counts"]["prompts"], 0);
    for day in 2..=8 {
        daily(day)?;
    }
    assert!(!first.exists());
    let last = backup::inspect(&dest.join("Quill-auto-2026-12-08.zip"))?;
    assert_eq!(last["manifest"]["counts"]["prompts"], 1);
    assert_eq!(last["manifest"]["includeSkills"], false);
    cfg.archive_path = root.to_path_buf();
    cfg.save(root)?;
    assert!(daily(9).is_err());
    assert_eq!(fs::read_dir(&dest)?.count(), 8);
    assert_eq!(fs::read_to_string(dest.join("manual.zip"))?, "keep");
    Ok(())
}

#[test]
fn only_new_stable_quill_packages_are_offered() -> Result<()> {
    let releases = json!([
        {"draft":false,"prerelease":false,"assets":[{"name":"AIBench-99.0.0-Setup-x64.exe"},{"name":"Quill-1.0.0-Setup-x64.exe"}]},
        {"draft":true,"prerelease":false,"assets":[{"name":"Quill-98.0.0-Setup-x64.exe"}]},
        {"draft":false,"prerelease":true,"assets":[{"name":"Quill-97.0.0-Setup-x64.exe"}]}
    ]);
    assert_eq!(crate::desktop::newest(&releases, false)?, None);
    let mut releases = releases;
    releases[0]["assets"] =
        json!([{"name":"Quill-9.9.0-Setup-x64.exe"},{"name":"Quill-9.10.0-Setup-x64.exe"}]);
    assert_eq!(
        crate::desktop::newest(&releases, false)?
            .unwrap()
            .to_string(),
        "9.10.0"
    );
    assert_eq!(crate::desktop::newest(&releases, true)?, None);
    releases[0]["assets"][1]["name"] = json!("Quill-9.10.0-Portable-x64.zip");
    assert_eq!(
        crate::desktop::newest(&releases, true)?
            .unwrap()
            .to_string(),
        "9.10.0"
    );
    let exe = std::path::Path::new(r"C:\Program Files\Quill\quill.exe");
    assert_eq!(
        crate::desktop::startup_command(exe, true),
        r#""C:\Program Files\Quill\quill.exe" --silent"#
    );
    Ok(())
}

#[test]
fn skill_metadata_round_trips_and_recovers_invalid_yaml() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let file = dir.path().join("SKILL.md");
    fs::write(
        &file,
        "---\nname: demo\ndescription: Use when: x\n---\nbody",
    )?;
    let recovered = skills::read(dir.path())?;
    assert!(recovered["parseError"].is_string());
    assert_eq!(recovered["meta"]["description"], "Use when: x");
    let description = "Use when: x\nPath C:\\Users\\demo";
    skills::save_md(
        dir.path(),
        &json!({"name":"demo","description":description,"body":"body"}),
    )?;
    let saved = skills::read(dir.path())?;
    assert!(saved.get("parseError").is_none());
    assert_eq!(saved["meta"]["description"], description);
    assert_eq!(saved["body"], "body");
    Ok(())
}

#[test]
fn overlapping_skill_copies_leave_source_intact() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let src = dir.path().join("nested/skills/demo");
    fs::create_dir_all(&src)?;
    fs::write(src.join("SKILL.md"), "original")?;
    assert_eq!(skills::roots(dir.path())?, vec![src.clone()]);
    for target in [&src, &src.join("subdir"), dir.path()] {
        assert!(skills::replace_tree(&src, target, true, false).is_err());
        assert_eq!(fs::read_to_string(src.join("SKILL.md"))?, "original");
    }
    Ok(())
}

#[test]
fn large_skill_files_are_compared_to_the_last_byte_without_preview() -> Result<()> {
    let (_dir, cfg) = fixture()?;
    let mut bytes = vec![b'A'; (2 << 20) + 1];
    for id in ["cursor", "codex"] {
        let dir = cfg.fw(id)?.path.join("demo");
        fs::create_dir(&dir)?;
        fs::write(dir.join("SKILL.md"), "demo")?;
        fs::write(dir.join("asset"), &bytes)?;
        *bytes.last_mut().unwrap() = b'B';
    }
    let result = skills::handle(&cfg, "skills:diff", &json!(["demo", "cursor", "codex"]))?;
    let file = result["files"]
        .as_array()
        .unwrap()
        .iter()
        .find(|f| f["path"] == "asset")
        .unwrap();
    assert_eq!(file["status"], "modified");
    assert_eq!(file["previewable"], false);
    Ok(())
}

#[test]
fn archives_cannot_write_outside_the_extraction_directory() -> Result<()> {
    use std::io::Write;
    use zip::{write::SimpleFileOptions, ZipWriter};
    let temp = tempfile::tempdir()?;
    let path = temp.path().join("test.zip");
    let dest = temp.path().join("extracted");
    for entry in [
        "../escape",
        r"data\..\..\escape",
        "data//file",
        "data/./file",
    ] {
        let mut zip = ZipWriter::new(fs::File::create(&path)?);
        zip.start_file(entry, SimpleFileOptions::default())?;
        zip.write_all(b"unexpected")?;
        zip.finish()?;
        assert!(crate::zip_extract::extract(&path, &dest, 1024).is_err());
        assert!(!temp.path().join("escape").exists());
    }
    Ok(())
}
