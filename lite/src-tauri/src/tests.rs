use super::{data, health, packages, skills};
use anyhow::Result;
use serde_json::{json, Value};
use std::fs;

fn fixture() -> Result<(tempfile::TempDir, data::Config)> {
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
fn revisions_tags_and_snapshot() -> Result<()> {
    let (dir, cfg) = fixture()?;
    let call = |ch: &str, a: Value| data::prompts(dir.path(), &cfg, ch, &a);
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
    packages::create(dir.path(), &cfg, &zip, false)?;
    call("prompts:delete", json!([id]))?;
    assert_eq!(call("prompts:list", json!([]))?, json!([]));
    let result = packages::restore(dir.path(), &cfg, &zip, &json!({"restoreConfig":true}))?;
    assert!(
        std::path::Path::new(result["safetyBackupPath"].as_str().unwrap())
            .join("aibench.db")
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
    packages::create(dir.path(), &cfg, &zip, true)?;
    call("archive:deletePermanent", json!([key]))?;
    let result = packages::restore(dir.path(), &cfg, &zip, &json!({"restoreSkills":true}))?;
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
