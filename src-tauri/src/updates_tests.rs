use super::{data::Config, marketplace, skills, tests::fixture, updates};
use anyhow::Result;
use serde_json::{json, Value};
use std::{fs, path::PathBuf};

fn repo(body: &str) -> Result<(tempfile::TempDir, PathBuf)> {
    let d = tempfile::tempdir()?;
    let root = d.path().join("collection-main");
    let dir = root.join("extensions/nested/example");
    fs::create_dir_all(&dir)?;
    fs::write(dir.join("SKILL.md"), body)?;
    fs::write(
        dir.join(if body == "old" {
            "removed.txt"
        } else {
            "new.txt"
        }),
        body,
    )?;
    Ok((d, root))
}

fn installed() -> Result<(tempfile::TempDir, Config)> {
    let (root, mut cfg) = fixture()?;
    let stage = Default::default();
    let (dir, path) = repo("old")?;
    let preview = marketplace::preview(
        &stage,
        marketplace::GithubSource {
            owner: "example".into(),
            repo: "collection".into(),
            branch: "main".into(),
            subdir: "extensions".into(),
        },
        dir,
        path,
    )?;
    let result = marketplace::handle(
        root.path(),
        &mut cfg,
        &stage,
        "marketplace:installGithub",
        &json!([
            preview["sessionId"],
            ["example"],
            ["cursor", "codex"],
            false
        ]),
    )?;
    assert_eq!(
        result["installed"],
        json!(["cursor:example", "codex:example"])
    );
    let saved = Config::load(root.path())?;
    assert_eq!(saved.skill_sources.len(), 2);
    assert_eq!(
        saved.skill_sources[0].source.subdir,
        "extensions/nested/example"
    );
    Ok((root, saved))
}

#[test]
fn github_check_once_preview_select_archive_restore() -> Result<()> {
    let (root, mut cfg) = installed()?;
    let stage = Default::default();
    let cursor = cfg.fw("cursor")?.path.join("example");
    let codex = cfg.fw("codex")?.path.join("example");
    let mut calls = 0;
    let rows = updates::check(&cfg, &stage, "a", |_| {
        calls += 1;
        repo("new")
    })?;
    assert_eq!(calls, 1);
    assert_eq!(rows[0]["status"], "available");
    assert_eq!(rows[1]["status"], "available");
    assert_eq!(fs::read_to_string(cursor.join("SKILL.md"))?, "old");
    let changes = rows[0]["diff"]["files"].as_array().unwrap();
    assert!(changes.iter().any(|f| f["status"] == "onlyA"));
    assert!(changes.iter().any(|f| f["status"] == "onlyB"));
    let md = changes.iter().find(|f| f["path"] == "SKILL.md").unwrap();
    let token = &rows[0]["token"];
    let preview = updates::handle(
        root.path(),
        &mut cfg,
        &stage,
        "updates:preview",
        &json!(["a", token, "SKILL.md", md["bDigest"]]),
    )?;
    assert_eq!(preview, "new");
    let apply = json!(["a", [token]]);
    let result = updates::handle(root.path(), &mut cfg, &stage, "updates:apply", &apply)?;
    assert_eq!(
        result,
        json!({"installed":["cursor:example"],"failed":[],"updates":{"cursor:example":skills::digest(&skills::scan(&cursor,true)?)}})
    );
    assert!(updates::handle(root.path(), &mut cfg, &stage, "updates:apply", &apply).is_err());
    assert_eq!(fs::read_to_string(cursor.join("SKILL.md"))?, "new");
    assert!(!cursor.join("removed.txt").exists());
    assert_eq!(fs::read_to_string(codex.join("SKILL.md"))?, "old");
    assert!(codex.join("removed.txt").exists());
    let cfg = Config::load(root.path())?;
    let rows = updates::check(&cfg, &stage, "b", |_| repo("new"))?;
    assert!(rows
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["frameworkId"] == "cursor" && r["status"] == "current"));
    let archive = skills::archives(&cfg)?;
    assert_eq!(archive.len(), 1);
    skills::handle(
        &cfg,
        "archive:restore",
        &json!([archive[0]["id"], ["cursor"], true]),
    )?;
    assert_eq!(fs::read_to_string(cursor.join("SKILL.md"))?, "old");
    assert!(cursor.join("removed.txt").exists());
    assert!(!cursor.join(".archive.json").exists());
    Ok(())
}

#[test]
fn update_protects_local_edits_and_rejects_stale_selection() -> Result<()> {
    let (root, mut cfg) = installed()?;
    let stage = Default::default();
    let file = cfg.fw("cursor")?.path.join("example/SKILL.md");
    fs::write(&file, "custom")?;
    assert_eq!(
        updates::check(&cfg, &stage, "a", |_| repo("old"))?[0]["status"],
        "local"
    );
    let rows = updates::check(&cfg, &stage, "b", |_| repo("new"))?;
    assert_eq!(rows[0]["status"], "conflict");
    let second = cfg.fw("codex")?.path.join("example/SKILL.md");
    fs::write(&second, "edited after check")?;
    let result = updates::handle(
        root.path(),
        &mut cfg,
        &stage,
        "updates:apply",
        &json!(["b", [rows[0]["token"], rows[1]["token"]]]),
    )?;
    assert_eq!(result["failed"].as_array().unwrap().len(), 2);
    assert_eq!(result["installed"], json!([]));
    assert_eq!(fs::read_to_string(file)?, "custom");
    assert_eq!(fs::read_to_string(second)?, "edited after check");
    assert!(skills::archives(&cfg)?.is_empty());
    Ok(())
}

#[test]
fn update_rolls_back_if_config_cannot_be_saved() -> Result<()> {
    let (root, mut cfg) = installed()?;
    let stage = Default::default();
    let rows = updates::check(&cfg, &stage, "a", |_| repo("new"))?;
    let before = fs::read(root.path().join("config.json"))?;
    let result = updates::handle(
        &root.path().join("nonexistent"),
        &mut cfg,
        &stage,
        "updates:apply",
        &json!(["a", [rows[0]["token"]]]),
    )?;
    assert_eq!(result["failed"].as_array().unwrap().len(), 1);
    assert_eq!(
        fs::read(cfg.fw("cursor")?.path.join("example/SKILL.md"))?,
        b"old"
    );
    assert_eq!(before, fs::read(root.path().join("config.json"))?);
    assert_eq!(skills::archives(&cfg)?.len(), 1);
    Ok(())
}

#[test]
fn manual_sources_validate_isolate_errors_and_discard() -> Result<()> {
    let (root, mut cfg) = installed()?;
    let stage = Default::default();
    let bind = |path: &str| json!(["cursor","example",{"owner":"example","repo":"other","ref":"HEAD","subdir":path}]);
    assert!(updates::handle(
        root.path(),
        &mut cfg,
        &stage,
        "updates:bind",
        &bind("../other")
    )
    .is_err());
    updates::handle(root.path(), &mut cfg, &stage, "updates:bind", &bind(""))?;
    let rows = updates::check(&cfg, &stage, "a", |s| {
        if s.repo == "other" {
            anyhow::bail!("offline")
        }
        repo("new")
    })?;
    assert_eq!(rows[0]["status"], "available");
    assert_eq!(rows[1]["status"], "failed");
    updates::handle(
        root.path(),
        &mut cfg,
        &stage,
        "updates:discard",
        &json!(["a"]),
    )?;
    assert!(updates::handle(
        root.path(),
        &mut cfg,
        &stage,
        "updates:apply",
        &json!(["a", [rows[0]["token"]]])
    )
    .is_err());
    updates::handle(
        root.path(),
        &mut cfg,
        &stage,
        "updates:bind",
        &json!(["cursor", "example", Value::Null]),
    )?;
    assert_eq!(Config::load(root.path())?.skill_sources.len(), 1);
    let args = json!(["codex", "example", ["cursor"]]);
    let sync = skills::handle(&cfg, "skills:sync", &args)?;
    updates::reconcile(root.path(), &mut cfg, "skills:sync", &args, &sync)?;
    assert_eq!(cfg.skill_sources.len(), 2);
    let remove = json!(["cursor", "example"]);
    let removed = skills::handle(&cfg, "skills:remove", &remove)?;
    updates::reconcile(root.path(), &mut cfg, "skills:remove", &remove, &removed)?;
    assert_eq!(cfg.skill_sources.len(), 1);
    Ok(())
}

#[test]
fn restored_sources_and_mixed_update_results() -> Result<()> {
    let (root, mut cfg) = installed()?;
    let stage = Default::default();
    let zip = root.path().join("backup.zip");
    drop(crate::data::db(root.path())?);
    crate::backup::create(root.path(), &cfg, &zip, false)?;
    cfg.skill_sources.clear();
    cfg.save(root.path())?;
    crate::backup::restore(root.path(), &cfg, &zip, &json!({"restoreConfig":true}))?;
    cfg = Config::load(root.path())?;
    assert_eq!(cfg.skill_sources.len(), 2);
    let rows = updates::check(&cfg, &stage, "a", |_| repo("new"))?;
    updates::handle(
        root.path(),
        &mut cfg,
        &stage,
        "updates:bind",
        &json!(["cursor", "example", null]),
    )?;
    let result = updates::handle(
        root.path(),
        &mut cfg,
        &stage,
        "updates:apply",
        &json!(["a", [rows[0]["token"], rows[1]["token"]]]),
    )?;
    assert_eq!(result["installed"], json!(["codex:example"]));
    assert_eq!(result["updates"].as_object().unwrap().len(), 1);
    assert!(result["updates"]["codex:example"].is_string());
    assert_eq!(result["failed"][0]["error"], "UPDATE_STALE");
    assert_eq!(
        fs::read(cfg.fw("cursor")?.path.join("example/SKILL.md"))?,
        b"old"
    );
    assert_eq!(
        fs::read(cfg.fw("codex")?.path.join("example/SKILL.md"))?,
        b"new"
    );
    Ok(())
}
