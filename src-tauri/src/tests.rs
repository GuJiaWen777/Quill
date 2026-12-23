use super::{backup, data, health, prompts, skills};
use anyhow::Result;
use serde_json::{json, Value};
use std::fs;

pub(crate) fn fixture() -> Result<(tempfile::TempDir, data::Config)> {
    let temp = tempfile::tempdir()?;
    let mut cfg = data::Config::load(temp.path())?;
    cfg.disabled_platforms.clear();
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
            7,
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

#[test]
fn repair_yaml_preserves_other_fields_body_bom_and_stale_guard() -> Result<()> {
    let (_root, cfg) = fixture()?;
    let dir = cfg.fw("cursor")?.path.join("repair");
    fs::create_dir_all(&dir)?;
    let md = dir.join("SKILL.md");
    let raw="\u{feff}---\r\nname: repair\r\ndescription: 中文场景: demo\r\nallowed-tools: Bash, Read\r\nextra:\r\n  key: true # keep\r\n---\r\n\r\ncode: text  \n";
    fs::write(&md, raw)?;
    let info = skills::read(&dir)?;
    assert!(info["parseError"].as_str().unwrap().contains("第 3 行"));
    let args = json!(["cursor", "repair", info["repairDigest"]]);
    fs::write(&md, format!("{raw}more"))?;
    assert!(skills::handle(&cfg, "skills:repair", &args).is_err());
    assert!(skills::archives(&cfg)?.is_empty());
    fs::write(&md, raw)?;
    let result = skills::handle(&cfg, "skills:repair", &args)?;
    assert!(result.get("parseError").is_none());
    assert_eq!(result["meta"]["description"], "中文场景: demo");
    assert_eq!(
        fs::read_to_string(&md)?,
        raw.replace("中文场景: demo", "\"中文场景: demo\"")
    );
    let archive = skills::archives(&cfg)?;
    assert_eq!(
        fs::read_to_string(
            cfg.archive_path
                .join(archive[0]["id"].as_str().unwrap())
                .join("SKILL.md")
        )?,
        raw
    );
    for invalid in [
        "description: [broken",
        "description: demo: value # note",
        "description: demo: value\nextra: [oops",
    ] {
        let text = format!("---\nname: demo\n{invalid}\n---\nbody");
        fs::write(&md, &text)?;
        let report = skills::read(&dir)?;
        assert!(report.get("repairDigest").is_none());
        assert!(skills::handle(&cfg, "skills:repair", &args).is_err());
        assert!(skills::handle(&cfg,"skills:update",&json!([{"frameworkId":"cursor","dirName":"repair","name":"demo","description":"foo","body":"new"}])).is_err());
        assert_eq!(fs::read_to_string(&md)?, text);
    }
    Ok(())
}

#[test]
fn comparison_only_normalizes_utf8_crlf_across_chunks() -> Result<()> {
    let (_root, cfg) = fixture()?;
    let a = cfg.fw("cursor")?.path.join("test");
    let b = cfg.fw("codex")?.path.join("test");
    let content = format!(
        "{}\r\n第二行\r\n{}你\r\n",
        "a".repeat(131071),
        "x".repeat(131059)
    );
    for (dir, md) in [(&a, content.clone()), (&b, content.replace("\r\n", "\n"))] {
        fs::create_dir_all(dir)?;
        fs::write(dir.join("SKILL.md"), md)?;
    }
    let all = || skills::handle(&cfg, "skills:copies", &json!(["test"]));
    let dif = || skills::handle(&cfg, "skills:diff", &json!(["test", "cursor", "codex"]));
    let copies = all()?;
    let current = |id: &str| {
        copies
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["frameworkId"] == id)
            .unwrap()
    };
    assert_ne!(
        current("cursor")["contentHash"],
        current("codex")["contentHash"]
    );
    assert_eq!(
        current("cursor")["normalizedHash"],
        current("codex")["normalizedHash"]
    );
    assert_eq!(dif()?["files"][0]["lineEndingsOnly"], true);
    for marker in [0, 0xff, 1] {
        fs::write(a.join("data"), [marker, 13, 10])?;
        fs::write(b.join("data"), [marker, 10])?;
        assert_eq!(dif()?["files"][1]["lineEndingsOnly"], false);
    }
    fs::create_dir_all(a.join("agents"))?;
    fs::write(a.join("agents/openai.yaml"), "x")?;
    assert!(all()?
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["platformFiles"] == json!(["agents/openai.yaml"])));
    Ok(())
}

#[test]
fn platform_review_is_bound_to_the_compared_copies() -> Result<()> {
    let (root, mut cfg) = fixture()?;
    let group = "sample";
    let read = |cfg: &data::Config| -> Result<Value> {
        let copies = skills::handle(cfg, "skills:copies", &json!([group]))?;
        Ok(copies
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["exists"] == true)
            .unwrap()
            .clone())
    };
    let a = cfg.fw("codex")?.path.join(group);
    let b = cfg.fw("cursor")?.path.join(group);
    for dir in [&a, &b] {
        fs::create_dir_all(dir)?;
        fs::write(dir.join("SKILL.md"), "same")?;
    }
    assert!(skills::set_platform_review(&mut cfg, group, "", true).is_err());
    fs::create_dir(a.join("agents"))?;
    fs::write(a.join("agents/openai.yaml"), "setting: true")?;
    let id = read(&cfg)?["platformReviewId"].as_str().unwrap().to_owned();
    skills::set_platform_review(&mut cfg, group, &id, true)?;
    cfg.save(root.path())?;
    let mut cfg = data::Config::load(root.path())?;
    cfg.frameworks.reverse();
    assert_eq!(read(&cfg)?["platformConfirmed"], true);
    assert!(cfg.independent_skills.is_empty());

    fs::write(b.join("extra.bin"), [1, 2])?;
    assert_eq!(read(&cfg)?["platformConfirmed"], false);
    assert!(skills::set_platform_review(&mut cfg, group, &id, true).is_err());
    let next = read(&cfg)?["platformReviewId"].as_str().unwrap().to_owned();
    skills::set_platform_review(&mut cfg, group, &next, true)?;
    assert!(skills::set_platform_review(&mut cfg, group, &id, false).is_err());
    skills::set_platform_review(&mut cfg, group, &next, false)?;
    assert_eq!(read(&cfg)?["platformConfirmed"], false);
    skills::set_platform_review(&mut cfg, group, &next, true)?;
    let third = cfg
        .frameworks
        .iter()
        .find(|f| f.id != "codex" && f.id != "cursor")
        .unwrap()
        .path
        .join(group);
    fs::create_dir_all(&third)?;
    fs::write(third.join("SKILL.md"), "same")?;
    assert_eq!(read(&cfg)?["platformConfirmed"], false);
    assert!(skills::archives(&cfg)?.is_empty());
    Ok(())
}

#[test]
fn independent_sync_and_archived_overwrite_round_trip() -> Result<()> {
    let (root, mut cfg) = fixture()?;
    for id in ["codex", "cursor"] {
        let dir = cfg.fw(id)?.path.join("review");
        fs::create_dir_all(&dir)?;
        fs::write(dir.join("SKILL.md"), id)?;
    }
    let dest = cfg.fw("codex")?.path.join("review");
    fs::write(dest.join("extra.bin"), [0, 255])?;
    let args = json!(["cursor", "review", ["codex"]]);
    cfg.independent_skills.insert("review".into());
    cfg.save(root.path())?;
    let mut cfg = data::Config::load(root.path())?;
    assert!(skills::handle(&cfg, "skills:sync", &args).is_err());
    assert!(skills::archives(&cfg)?.is_empty());
    cfg.independent_skills.clear();
    let archive = cfg.archive_path.clone();
    cfg.archive_path = root.path().join("unwritable");
    fs::write(&cfg.archive_path, "test")?;
    assert!(skills::handle(&cfg, "skills:sync", &args).is_err());
    assert_eq!(fs::read(dest.join("SKILL.md"))?, b"codex");
    cfg.archive_path = archive;
    skills::handle(&cfg, "skills:sync", &args)?;
    assert_eq!(fs::read(dest.join("SKILL.md"))?, b"cursor");
    let records = skills::archives(&cfg)?;
    assert_eq!(records.len(), 1);
    skills::handle(
        &cfg,
        "archive:restore",
        &json!([records[0]["id"], ["codex"], true]),
    )?;
    assert_eq!(fs::read(dest.join("SKILL.md"))?, b"codex");
    assert_eq!(fs::read(dest.join("extra.bin"))?, [0, 255]);
    assert_eq!(skills::archives(&cfg)?.len(), 2);
    Ok(())
}

#[test]
fn shared_directory_survives_disabling_and_is_backed_up_once() -> Result<()> {
    let (temp, mut cfg) = fixture()?;
    data::db(temp.path())?;
    let main = cfg.fw("codex")?.path.clone();
    let alias = cfg
        .frameworks
        .iter_mut()
        .find(|x| x.id == "pi-shared")
        .unwrap();
    alias.path = main
        .to_string_lossy()
        .to_uppercase()
        .replace('\\', "/")
        .into();
    let dir = main.join("test");
    fs::create_dir_all(&dir)?;
    fs::write(dir.join("SKILL.md"), "shared")?;
    let copies = skills::handle(&cfg, "skills:copies", &json!(["test"]))?;
    assert_eq!(
        copies
            .as_array()
            .unwrap()
            .iter()
            .filter(|c| c["exists"] == true)
            .count(),
        1
    );
    assert_eq!(
        backup::create(temp.path(), &cfg, &temp.path().join("shared.zip"), true)?["manifest"]
            ["counts"]["skills"],
        1
    );
    cfg.frameworks.reverse();
    cfg.disabled_platforms.insert("codex".into());
    assert_eq!(cfg.fw("codex")?.path, main);
    assert_eq!(cfg.root_label(cfg.fw("codex")?), "Pi · 共享");
    cfg.disabled_platforms.insert("pi".into());
    assert!(cfg.fw("codex").is_err());
    assert!(skills::handle(&cfg, "skills:remove", &json!(["codex", "test"])).is_err());
    assert_eq!(
        backup::create(temp.path(), &cfg, &temp.path().join("disabled.zip"), true)?["manifest"]
            ["counts"]["skills"],
        0
    );
    assert_eq!(fs::read_to_string(dir.join("SKILL.md"))?, "shared");
    Ok(())
}

#[test]
fn disabled_root_is_not_recreated_by_health_or_used_for_sync() -> Result<()> {
    let (temp, mut cfg) = fixture()?;
    let disabled = cfg.fw("cursor")?.path.clone();
    fs::remove_dir(&disabled)?;
    cfg.disabled_platforms.insert("cursor".into());
    cfg.save(temp.path())?;
    let cfg = data::Config::load(temp.path())?;
    assert!(!health::scan(temp.path(), &cfg, None)?
        .to_string()
        .contains("Cursor"));
    assert!(cfg.fw("cursor").is_err());
    let source = cfg.fw("codex")?.path.join("test");
    fs::create_dir_all(&source)?;
    fs::write(source.join("SKILL.md"), "source")?;
    let _ = skills::handle(&cfg, "skills:sync", &json!(["codex", "test", ["cursor"]]));
    assert!(!disabled.exists());
    Ok(())
}

#[test]
fn custom_retention_never_rotates_manual_backups_or_rotates_before_success() -> Result<()> {
    let (dir, _) = fixture()?;
    let root = dir.path();
    let daily = |day, n| {
        backup::daily_backup(
            root,
            chrono::NaiveDate::from_ymd_opt(2026, 10, day).unwrap(),
            n,
        )
    };
    daily(1, 14)?;
    let folder = backup::backup_dir(root);
    let first = folder.join("Quill-auto-2026-10-01.zip");
    let manual = folder.join("my-backup.zip");
    fs::write(&manual, "keep")?;
    daily(2, 14)?;
    daily(2, 1)?;
    assert!(first.exists());
    assert!(daily(3, 0).is_err());
    assert!(daily(3, 366).is_err());
    assert!(first.exists());
    daily(3, 1)?;
    assert!(!first.exists() && !folder.join("Quill-auto-2026-10-02.zip").exists());
    assert!(folder.join("Quill-auto-2026-10-03.zip").is_file());
    assert_eq!(fs::read_to_string(manual)?, "keep");
    Ok(())
}

#[test]
fn desktop_migration_distinguishes_existing_and_new_profiles() -> Result<()> {
    use crate::desktop::Preferences;
    let temp = tempfile::tempdir()?;
    let path = temp.path().join("desktop.json");
    let old = Preferences::initial(temp.path(), false)?;
    assert_eq!(old.language, "zh-CN");
    assert!(!path.exists());
    let fresh = Preferences::initial(temp.path(), true)?;
    assert_eq!(fresh.language, "system");
    assert_eq!(Preferences::load(temp.path()).language, "system");
    let previous = json!({"shortcut":"Ctrl+Alt+F10","autoBackup":true,"autoCheck":true,"language":"x","closeAction":"invalid","retention":0});
    fs::write(&path, serde_json::to_vec(&previous)?)?;
    let prefs = Preferences::initial(temp.path(), false)?;
    assert_eq!(prefs.language, "zh-CN");
    assert_eq!(prefs.close_action, "tray");
    assert_eq!(prefs.retention, 7);
    let stored = json!(prefs);
    for field in ["shortcut", "autoBackup", "autoCheck"] {
        assert_eq!(stored[field], previous[field]);
    }
    Ok(())
}
