use super::*;
use crate::tests::fixture;

fn add(cfg: &Config, name: &str, body: &str) -> Result<()> {
    let dir = cfg.fw("cursor")?.path.join(name);
    fs::create_dir_all(dir.join("docs"))?;
    fs::write(dir.join("SKILL.md"), body)?;
    fs::write(dir.join("docs/data.bin"), [0, 42, 255])?;
    Ok(())
}

#[test]
fn history_auto_restore_and_isolation() -> Result<()> {
    let (root, mut cfg) = fixture()?;
    let repo = Repo::open(root.path())?;
    let mut p = Settings::load(root.path())?;
    add(&cfg, "demo", "old")?;
    add(&cfg, "ignored", "excluded")?;
    let keys = BTreeSet::from(["cursor:demo".to_owned()]);
    assert!(save(&repo, &cfg, &mut p, Some(keys), "初始版本")?);
    let first = repo.head("默认")?;
    assert_eq!(manifest(&repo, &first)?.len(), 1);
    assert!(!save(&repo, &cfg, &mut p, None, "自动")?);
    add(&cfg, "demo", "new")?;
    add(&cfg, "新工具", "new skill")?;
    assert!(save(&repo, &cfg, &mut p, None, "自动")?);
    let head = repo.head("默认")?;
    let entries = manifest(&repo, &head)?;
    assert!(entries.contains_key("cursor:新工具") && !entries.contains_key("cursor:ignored"));
    assert_eq!(repo.history(&head)?.len(), 2);
    repo.advance("个人", "", &first)?;
    assert_eq!(repo.head("个人")?, first);
    let old = entries["cursor:demo"].hash.clone();
    let target = |expected| Target {
        key: "cursor:demo".into(),
        framework_id: "cursor".into(),
        expected,
    };
    let res = restore(
        root.path(),
        &mut cfg,
        &repo,
        &head,
        &first,
        vec![target(None)],
    )?;
    assert_eq!(res["installed"], json!([]));
    let res = restore(
        root.path(),
        &mut cfg,
        &repo,
        &head,
        &first,
        vec![target(Some(old))],
    )?;
    assert_eq!(res["installed"], json!(["cursor:demo"]));
    assert_eq!(
        fs::read(cfg.fw("cursor")?.path.join("demo/SKILL.md"))?,
        b"old"
    );
    assert_eq!(skills::archives(&cfg)?.len(), 1);
    Ok(())
}

#[test]
fn two_machines_fast_forward_and_reject_divergence() -> Result<()> {
    let (one, cfg) = fixture()?;
    let (two, mut cfg2) = fixture()?;
    let remote = tempfile::tempdir()?;
    let server = Repo::open(remote.path())?;
    let url = server.0.to_str().unwrap();
    let a = Repo::open(one.path())?;
    let b = Repo::open(two.path())?;
    let mut p = Settings::load(one.path())?;
    let mut p2 = Settings::load(two.path())?;
    let name = "默认";
    add(&cfg, "demo", "origin")?;
    save(&a, &cfg, &mut p, None, "第一次保存")?;
    let first = a.head(name)?;
    a.push(url, name, &first)?;
    assert_eq!(
        a.inspect(url, name, &first)?,
        (vec![name.to_owned()], first.clone())
    );
    assert_eq!(a.relation(&first, &first)?, "synced");
    let next = b.fetch(url, name, "")?;
    assert_eq!(next, first);
    b.advance(name, "", &next)?;
    let targets = vec![Target {
        key: "cursor:demo".into(),
        framework_id: "codex".into(),
        expected: None,
    }];
    let result = restore(two.path(), &mut cfg2, &b, &next, &next, targets)?;
    assert_eq!(result["installed"], json!(["codex:demo"]));
    assert_eq!(
        fs::read(cfg2.fw("codex")?.path.join("demo/docs/data.bin"))?,
        [0, 42, 255]
    );
    add(&cfg, "demo", "device one")?;
    save(&a, &cfg, &mut p, None, "设备一")?;
    a.push(url, name, &a.head(name)?)?;
    let (_, tip) = b.inspect(url, name, &next)?;
    assert_eq!(b.relation(&next, &tip)?, "behind");
    assert_eq!(b.head(name)?, next);
    assert_eq!(a.relation(&tip, &first)?, "ahead");
    let latest = b.fetch(url, name, &next)?;
    b.advance(name, &next, &latest)?;
    add(&cfg2, "other", "device two")?;
    save(&b, &cfg2, &mut p2, None, "设备二")?;
    add(&cfg, "demo", "newer")?;
    save(&a, &cfg, &mut p, None, "新版本")?;
    a.push(url, name, &a.head(name)?)?;
    let local = b.head(name)?;
    let (_, tip) = b.inspect(url, name, &local)?;
    assert_eq!(b.relation(&local, &tip)?, "diverged");
    assert!(b.push(url, name, &local).is_err());
    assert!(b.fetch(url, name, &local).is_err());
    assert_eq!(b.head(name)?, local);
    assert_eq!(server.head(name)?, a.head(name)?);
    Ok(())
}

#[test]
fn rejects_secrets_unsafe_names_and_stale_restore() -> Result<()> {
    let (root, mut cfg) = fixture()?;
    let repo = Repo::open(root.path())?;
    let mut p = Settings::load(root.path())?;
    for name in ["../default", "a/b", "--help space", ""] {
        assert!(git::profile(name).is_err());
    }
    for name in ["https://github.com/test/a", "../repo", "foo/a?b", "x/y/z"] {
        assert!(git::slug(name).is_err());
    }
    add(&cfg, "sample", "v1")?;
    add(&cfg, "private", "keep me")?;
    fs::write(cfg.fw("cursor")?.path.join("private/.env"), "example")?;
    save(&repo, &cfg, &mut p, None, "safe")?;
    let head = repo.head("默认")?;
    let entries = manifest(&repo, &head)?;
    assert_eq!(entries.len(), 1);
    add(&cfg, "sample", "edited")?;
    let targets = vec![Target {
        key: "cursor:sample".into(),
        framework_id: "cursor".into(),
        expected: Some(entries["cursor:sample"].hash.clone()),
    }];
    let result = restore(root.path(), &mut cfg, &repo, &head, &head, targets)?;
    assert_eq!(result["failed"][0]["error"], "UPDATE_STALE");
    assert_eq!(
        fs::read(cfg.fw("cursor")?.path.join("sample/SKILL.md"))?,
        b"edited"
    );
    Ok(())
}

#[test]
fn import_offline_validates_snapshots_and_rejects_preview_drift() -> Result<()> {
    use sha2::{Digest, Sha256};
    let (root, mut cfg) = fixture()?;
    let src = tempfile::tempdir()?;
    let dir = src.path().join("skills/example");
    fs::create_dir_all(&dir)?;
    fs::write(dir.join("SKILL.md"), "line\r\n")?;
    let a = import::legacy_digest(&dir)?.0;
    fs::write(dir.join("SKILL.md"), "line\n")?;
    assert_eq!(a, import::legacy_digest(&dir)?.0);
    fs::create_dir_all(src.path().join("manifests/auto"))?;
    fs::create_dir_all(src.path().join("bundles"))?;
    let zip = src.path().join("bundles/tool.zip");
    pack(&dir, &zip)?;
    let sha = format!("{:x}", Sha256::digest(fs::read(&zip)?));
    let reg = src.path().join("manifests/external.json");
    fs::write(&reg, br#"{"format":2,"skills":{}}"#)?;
    let auto = src.path().join("manifests/auto/other.json");
    fs::write(&auto,json!({"installs":{"agents":a,"claude":a},"links":{"claude":"agents"},"bundle":{"file":"tool.zip","sha256":sha}}).to_string())?;
    let plan = import::scan(src.path(), &cfg, "cursor")?;
    let preview = plan.preview()?;
    assert_eq!(preview["entries"].as_object().unwrap().len(), 3);
    let repo = Repo::open(root.path())?;
    let mut prefs = Settings::load(root.path())?;
    let args = json!({"keys":["cursor:example"],"name":"imported","token":preview["token"]});
    fs::write(dir.join("SKILL.md"), "after preview")?;
    assert!(import::scan(src.path(), &cfg, "cursor")?
        .commit(&repo, root.path(), &mut prefs, &args)
        .is_err());
    assert!(repo.head("imported")?.is_empty());
    plan.commit(&repo, root.path(), &mut prefs, &args)?;
    let id = repo.head("imported")?;
    assert_eq!(manifest(&repo, &id)?.len(), 1);
    assert!(!cfg.fw("cursor")?.path.join("example").exists());
    assert_eq!(prefs.active, "默认");
    let targets = vec![Target {
        key: "cursor:example".into(),
        framework_id: "cursor".into(),
        expected: None,
    }];
    restore(root.path(), &mut cfg, &repo, &id, &id, targets)?;
    assert_eq!(
        fs::read(cfg.fw("cursor")?.path.join("example/SKILL.md"))?,
        b"line\n"
    );
    fs::write(zip, b"changed")?;
    assert!(import::scan(src.path(), &cfg, "cursor").is_err());
    fs::write(
        auto,
        json!({"installs":{"agents":a},"bundle":{"file":"../other.zip","sha256":sha}}).to_string(),
    )?;
    assert!(import::scan(src.path(), &cfg, "cursor").is_err());
    Ok(())
}

#[test]
fn import_portable_templates_round_trip_without_local_home() -> Result<()> {
    let (root, mut cfg) = fixture()?;
    let src = tempfile::tempdir()?;
    let dir = src.path().join("tools");
    fs::create_dir_all(&dir)?;
    fs::write(dir.join("SKILL.md"), "__SKILL_USER_HOME__/source")?;
    let plan = import::scan(src.path(), &cfg, "cursor")?;
    let token = plan.preview()?["token"].clone();
    let repo = Repo::open(root.path())?;
    let mut prefs = Settings::load(root.path())?;
    plan.commit(
        &repo,
        root.path(),
        &mut prefs,
        &json!({"keys":["cursor:tools"],"name":"test","token":token}),
    )?;
    prefs.active = "test".into();
    let id = repo.head("test")?;
    let target = Target {
        key: "cursor:tools".into(),
        framework_id: "cursor".into(),
        expected: None,
    };
    restore(root.path(), &mut cfg, &repo, &id, &id, vec![target])?;
    let restored = cfg.fw("cursor")?.path.join("tools/SKILL.md");
    assert_eq!(
        fs::read_to_string(restored)?,
        format!(
            "{}/source",
            std::env::var("USERPROFILE")?.replace('\\', "/")
        )
    );
    assert!(!save(&repo, &cfg, &mut prefs, None, "unchanged")?);
    Ok(())
}

#[test]
fn save_only_successful_updates_and_reject_subsequent_edits() -> Result<()> {
    let (root, mut cfg) = fixture()?;
    let repo = Repo::open(root.path())?;
    let mut prefs = Settings::load(root.path())?;
    add(&cfg, "other", "previous")?;
    add(&cfg, "updated", "original")?;
    save(
        &repo,
        &cfg,
        &mut prefs,
        Some(BTreeSet::from(["cursor:other".into()])),
        "initial",
    )?;
    let first = repo.head("默认")?;
    let old = manifest(&repo, &first)?;
    add(&cfg, "other", "unrelated unsaved edit")?;
    add(&cfg, "new", "not selected")?;
    add(&cfg, "updated", "success")?;
    let digest = hash(&cfg.fw("cursor")?.path.join("updated"))?;
    updates::set_source(
        &mut cfg,
        "cursor",
        "updated",
        Some((
            crate::marketplace::GithubSource {
                owner: "example".into(),
                repo: "skills".into(),
                branch: "main".into(),
                subdir: "updated".into(),
            },
            digest.clone(),
        )),
    );
    let changes = BTreeMap::from([("cursor:updated".into(), digest.clone())]);
    assert!(save_scope(
        &repo,
        &cfg,
        &mut prefs,
        None,
        "update",
        Some(changes.clone())
    )?);
    let head = repo.head("默认")?;
    let saved = manifest(&repo, &head)?;
    assert_eq!(saved.len(), 2);
    assert_eq!(saved["cursor:other"].hash, old["cursor:other"].hash);
    assert_eq!(saved["cursor:updated"].hash, digest);
    assert!(!prefs.current().excluded.contains("cursor:updated"));
    add(&cfg, "updated", "later user edit")?;
    assert!(save_scope(&repo, &cfg, &mut prefs, None, "stale", Some(changes)).is_err());
    assert_eq!(repo.head("默认")?, head);
    assert!(repo.advance("默认", &first, &first).is_err());
    assert_eq!(repo.head("默认")?, head);
    Ok(())
}

#[test]
fn prior_profile_is_unverified_until_explicit_check() -> Result<()> {
    let (root, _) = fixture()?;
    let repo = Repo::open(root.path())?;
    let mut p: Profile =
        serde_json::from_value(json!({"remote":"sample/demo","auto":false,"excluded":[]}))?;
    assert_eq!(p.sync(&repo, ""), "unknown");
    p.checked("");
    assert_eq!(p.sync(&repo, ""), "empty");
    assert_eq!(p.sync(&repo, "local"), "unpublished");
    assert_eq!(
        git::repository("https://github.com/sample/demo.git/")?,
        "sample/demo"
    );
    assert_eq!(git::repository("sample/demo")?, "sample/demo");
    for bad in [
        "https://github.com.evil/sample/demo",
        "https://github.com/sample/demo/tree/main",
        "http://github.com/sample/demo",
        "https://github.com/../demo",
        "https://github.com/sample/demo?x",
    ] {
        assert!(git::repository(bad).is_err());
    }
    Ok(())
}
