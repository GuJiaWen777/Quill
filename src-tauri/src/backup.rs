use crate::zip_extract::{extract, MAX_ENTRIES};
use crate::{
    data::{self, now, text, Config},
    skills::{self, basename, child, dirs, segment},
};
use anyhow::{bail, ensure, Context, Result};
use chrono::NaiveDate;
use rusqlite::Connection;
use serde_json::{json, Value};
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};
use walkdir::WalkDir;
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

const MAX_MANIFEST_BYTES: u64 = 1 << 20;
const DB: &str = "data/quill.db";

fn snapshot(root: &Path, cfg: &Config, dest: &Path) -> Result<()> {
    fs::create_dir_all(dest)?;
    data::db(root)?.backup(rusqlite::MAIN_DB, dest.join(data::DB_NAME), None)?;
    fs::copy(root.join("config.json"), dest.join("config.json"))?;
    if cfg.archive_path.exists() {
        ensure!(
            !dest
                .canonicalize()?
                .starts_with(cfg.archive_path.canonicalize()?),
            "BACKUP_INVALID_PATH"
        );
        skills::copy_tree(&cfg.archive_path, &dest.join("archive"))?;
    }
    Ok(())
}

pub fn create(root: &Path, cfg: &Config, path: &Path, include: bool) -> Result<Value> {
    let temp = tempfile::tempdir()?;
    let data = temp.path().join("data");
    snapshot(root, cfg, &data)?;
    let db = Connection::open(data.join(data::DB_NAME))?;
    let count = |table: &str| {
        db.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| {
            r.get::<_, i64>(0)
        })
    };
    let mut refs = vec![];
    let mut sources = vec![(data, "data".to_string())];
    if include {
        for f in cfg.active_frameworks() {
            for dir in dirs(&f.path)? {
                if !dir.join("SKILL.md").is_file() {
                    continue;
                }
                let name = segment(basename(&dir)?)?;
                refs.push(json!({"frameworkId":f.id,"dirName":name}));
                sources.push((dir.clone(), format!("skills/{}/{name}", f.id)));
            }
        }
    }
    let manifest = json!({
        "format": "quill-backup",
        "version": 1,
        "createdAt": now(),
        "appVersion": env!("CARGO_PKG_VERSION"),
        "includeSkills": include,
        "frameworks": cfg.frameworks,
        "skills": refs,
        "counts": {
            "prompts": count("prompts")?,
            "categories": count("prompt_categories")?,
            "revisions": count("prompt_revisions")?,
            "archivedSkills": skills::archives(cfg)?.len(),
            "skills": refs.len()
        }
    });
    let mut output =
        tempfile::NamedTempFile::new_in(path.parent().context("BACKUP_INVALID_PATH")?)?;
    let mut zip = ZipWriter::new(output.as_file_mut());
    let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    zip.start_file("manifest.json", opts)?;
    let manifest_bytes = serde_json::to_vec_pretty(&manifest)?;
    ensure!(
        manifest_bytes.len() as u64 <= MAX_MANIFEST_BYTES,
        "BACKUP_TOO_LARGE"
    );
    zip.write_all(&manifest_bytes)?;
    let mut remaining = 512u64 << 20;
    let mut entries = 1;
    for (base, prefix) in sources {
        for item in WalkDir::new(&base) {
            let item = item?;
            if !item.file_type().is_file() {
                continue;
            }
            let relative = item
                .path()
                .strip_prefix(&base)?
                .to_string_lossy()
                .replace('\\', "/");
            entries += 1;
            ensure!(
                entries <= MAX_ENTRIES && item.metadata()?.len() <= remaining,
                "BACKUP_TOO_LARGE"
            );
            zip.start_file(format!("{prefix}/{relative}"), opts)?;
            let bytes = io::copy(&mut File::open(item.path())?.take(remaining + 1), &mut zip)?;
            remaining = remaining.checked_sub(bytes).context("BACKUP_TOO_LARGE")?;
        }
    }
    zip.finish()?;
    let size = output.persist(path)?.metadata()?.len();
    Ok(json!({"manifest":manifest,"size":size,"path":path}))
}

pub fn inspect(path: &Path) -> Result<Value> {
    let mut zip = ZipArchive::new(File::open(path)?).context("BACKUP_INVALID")?;
    ensure!(
        zip.len() <= MAX_ENTRIES
            && (zip.index_for_name(DB).is_some() ^ zip.index_for_name("data/aibench.db").is_some()),
        "BACKUP_INVALID"
    );
    let manifest: Value = {
        let f = zip.by_name("manifest.json").context("BACKUP_INVALID")?;
        ensure!(f.size() <= MAX_MANIFEST_BYTES, "BACKUP_TOO_LARGE");
        serde_json::from_reader(f.take(MAX_MANIFEST_BYTES)).context("BACKUP_INVALID")?
    };
    ensure!(
        (manifest["format"] == "quill-backup" || manifest["format"] == "aibench-backup")
            && manifest["skills"].is_array()
            && manifest["counts"].is_object(),
        "BACKUP_INVALID"
    );
    ensure!(manifest["version"] == 1, "BACKUP_UNSUPPORTED_VERSION");
    let archive = zip
        .file_names()
        .any(|s| s.starts_with("data/archive/") && !s.ends_with('/'));
    Ok(
        json!({"path":path,"size":path.metadata()?.len(),"manifest":manifest,"hasConfig":zip.index_for_name("data/config.json").is_some(),"hasArchive":archive}),
    )
}

pub fn restore(root: &Path, cfg: &Config, file: &Path, opts: &Value) -> Result<Value> {
    let preview = inspect(file)?;
    let temp = tempfile::tempdir()?;
    extract(file, temp.path(), 4u64 << 30)?;
    let data = temp.path().join("data");
    data::migrate_db(&data)?;
    let backup = Connection::open_with_flags(
        data.join(data::DB_NAME),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )?;
    ensure!(
        backup.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))? == "ok",
        "BACKUP_DB_INVALID"
    );
    data::check_schema(&backup)?;
    backup
        .prepare("SELECT id,title,body,tags,created_at,updated_at FROM prompts")
        .context("BACKUP_DB_INVALID")?;
    drop(backup);
    let source = data::db(&data)?;
    source
        .prepare("SELECT id,prompt_id,title,body,tags,created_at FROM prompt_revisions")
        .context("BACKUP_DB_INVALID")?;
    source
        .prepare("SELECT name,created_at FROM prompt_categories")
        .context("BACKUP_DB_INVALID")?;
    let mut next = cfg.clone();
    if opts["restoreConfig"] == true && preview["hasConfig"] == true {
        next = Config::load(&data)?;
        if let Some(parent) = root.parent() {
            next.rebase(&parent.join(data::LEGACY_DIR), root);
        }
        // Restoring an Electron backup must never replace the old app's archive.
        next.archive_path = cfg.archive_path.clone();
        if cfg.portable_location.is_some() || next.portable_location.is_some() {
            next.export_path = cfg.export_path.clone();
            next.portable_location = cfg.portable_location.clone();
        }
    }
    let snapshot_dir = root
        .join("restore-safety")
        .join(uuid::Uuid::new_v4().to_string());
    snapshot(root, cfg, &snapshot_dir)?;
    let apply = || -> Result<Value> {
        let archived = preview["hasArchive"] == true;
        if archived {
            let dest = &cfg.archive_path;
            if dest.exists() {
                ensure!(
                    !root.canonicalize()?.starts_with(dest.canonicalize()?) && !dest.is_symlink(),
                    "BACKUP_INVALID_PATH"
                );
                for entry in fs::read_dir(dest)? {
                    let entry = entry?;
                    ensure!(
                        entry.file_type()?.is_dir() && entry.path().join("SKILL.md").is_file(),
                        "BACKUP_INVALID_PATH"
                    );
                }
            }
            skills::replace_tree(&data.join("archive"), dest, true, false)?;
        }
        source.backup(rusqlite::MAIN_DB, root.join(data::DB_NAME), None)?;
        next.save(root)?;
        let mut installed = vec![];
        let mut skipped = vec![];
        if opts["restoreSkills"] == true && preview["manifest"]["includeSkills"] == true {
            for skill in preview["manifest"]["skills"]
                .as_array()
                .context("BACKUP_INVALID")?
            {
                let id = segment(text(&skill["frameworkId"])?)?;
                let name = segment(text(&skill["dirName"])?)?;
                let src = temp.path().join("skills").join(id).join(name);
                let reason = if !src.join("SKILL.md").is_file() {
                    "MISSING_IN_BACKUP"
                } else if let Ok(fw) = cfg.fw(id) {
                    let dest = child(&fw.path, name)?;
                    if dest.exists() && opts["overwriteSkills"] != true {
                        "TARGET_EXISTS"
                    } else {
                        skills::replace_tree(&src, &dest, opts["overwriteSkills"] == true, false)?;
                        installed.push(format!("{id}:{name}"));
                        continue;
                    }
                } else {
                    "FRAMEWORK_NOT_FOUND"
                };
                skipped.push(json!({"frameworkId":id,"dirName":name,"reason":reason}));
            }
        }
        Ok(
            json!({"manifest":preview["manifest"],"safetyBackupPath":snapshot_dir,"archiveRestored":archived,"skillsInstalled":installed,"skillsSkipped":skipped}),
        )
    };
    apply().with_context(|| format!("RESTORE_FAILED:{}", snapshot_dir.display()))
}

pub fn handle(root: &Path, cfg: &Config, ch: &str, a: &Value) -> Result<Value> {
    match ch {
        "backup:info" => Ok(
            json!({"dataDir":root,"dbPath":root.join(data::DB_NAME),"archivePath":cfg.archive_path,"configPath":root.join("config.json")}),
        ),
        "backup:create" => {
            let file = rfd::FileDialog::new()
                .add_filter("Quill", &["zip"])
                .set_file_name(format!(
                    "Quill-{}.zip",
                    chrono::Local::now().format("%Y%m%d-%H%M%S")
                ))
                .save_file();
            if let Some(file) = file {
                create(root, cfg, &file, a[0]["includeSkills"] == true)
            } else {
                Ok(Value::Null)
            }
        }
        "backup:inspect" => inspect(Path::new(text(&a[0])?)),
        "backup:restore" => restore(root, cfg, Path::new(text(&a[0])?), &a[1]),
        _ => bail!("BACKUP_INVALID"),
    }
}

const AUTO_PREFIX: &str = "Quill-auto-";
const LEGACY_PREFIX: &str = "AIBench-Lite-auto-";

pub fn backup_dir(root: &Path) -> PathBuf {
    root.join("auto-backups")
}

fn snapshots(root: &Path) -> Result<Vec<(NaiveDate, PathBuf)>> {
    let dir = backup_dir(root);
    if !dir.exists() {
        return Ok(vec![]);
    }
    let mut dates = vec![];
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        if !entry.file_type()?.is_file() {
            continue;
        }
        let name = entry.file_name();
        let Some(date) = name
            .to_str()
            .and_then(|s| {
                s.strip_prefix(AUTO_PREFIX)
                    .or_else(|| s.strip_prefix(LEGACY_PREFIX))
            })
            .and_then(|s| s.strip_suffix(".zip"))
        else {
            continue;
        };
        if let Ok(day) = date.parse::<NaiveDate>() {
            if day.to_string() == date {
                dates.push((day, entry.path()));
            }
        }
    }
    dates.sort();
    Ok(dates)
}

pub fn daily_backup(root: &Path, today: NaiveDate, retention: usize) -> Result<()> {
    ensure!((1..=365).contains(&retention), "Invalid backup count");
    let dir = backup_dir(root);
    ensure!(
        !crate::skills::linked(&dir),
        "Backup folder cannot be a link"
    );
    let path = dir.join(format!("{AUTO_PREFIX}{today}.zip"));
    if path.is_file() || dir.join(format!("{LEGACY_PREFIX}{today}.zip")).is_file() {
        return Ok(());
    }
    fs::create_dir_all(&dir)?;
    let config = Config::load(root)?;
    if config.archive_path.exists() {
        ensure!(
            !dir.canonicalize()?
                .starts_with(config.archive_path.canonicalize()?),
            "请将归档目录移出自动备份目录的上级路径，避免重复打包"
        );
    }
    let temp = tempfile::tempdir_in(&dir)?;
    let staged = temp.path().join("snapshot.zip");
    create(root, &config, &staged, false)?;
    inspect(&staged)?;
    fs::rename(staged, path)?;
    // Only rotate files in the managed directory after a successful snapshot.
    for (_, file) in snapshots(root)?.into_iter().rev().skip(retention) {
        fs::remove_file(file)?;
    }
    Ok(())
}

pub fn last_backup(root: &Path) -> Option<String> {
    snapshots(root).ok()?.last().map(|(day, _)| day.to_string())
}
