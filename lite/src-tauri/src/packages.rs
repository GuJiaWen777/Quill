use crate::{
    data::{self, names, now, text, Config},
    skills::{self, basename, child, dirs, segment},
};
use anyhow::{bail, ensure, Context, Result};
use rusqlite::Connection;
use serde_json::{json, Value};
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use walkdir::WalkDir;
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

const MAX_ENTRIES: usize = 20000;
const DB: &str = "data/aibench.db";

pub fn extract(path: &Path, dir: &Path, mut limit: u64) -> Result<()> {
    let mut zip = ZipArchive::new(File::open(path)?)?;
    ensure!(zip.len() <= MAX_ENTRIES, "BACKUP_TOO_LARGE");
    for i in 0..zip.len() {
        let mut f = zip.by_index(i)?;
        let mut target = dir.to_path_buf();
        for part in f.name().trim_end_matches(['/', '\\']).split(['/', '\\']) {
            target.push(segment(part).context("BACKUP_ARCHIVE_UNSAFE")?);
        }
        ensure!(target != dir && !f.is_symlink(), "BACKUP_ARCHIVE_UNSAFE");
        if f.is_dir() {
            fs::create_dir_all(target)?;
            continue;
        }
        ensure!(f.size() <= limit, "BACKUP_TOO_LARGE");
        fs::create_dir_all(target.parent().context("BACKUP_INVALID")?)?;
        let bytes = io::copy(
            &mut f.by_ref().take(limit + 1),
            &mut File::create_new(target)?,
        )?;
        limit = limit.checked_sub(bytes).context("BACKUP_TOO_LARGE")?;
    }
    Ok(())
}

fn snapshot(root: &Path, cfg: &Config, dest: &Path) -> Result<()> {
    fs::create_dir_all(dest)?;
    data::db(root)?.backup(rusqlite::MAIN_DB, dest.join("aibench.db"), None)?;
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
    let db = Connection::open(data.join("aibench.db"))?;
    let count = |table: &str| {
        db.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| {
            r.get::<_, i64>(0)
        })
    };
    let mut refs = vec![];
    let mut sources = vec![(data, "data".to_string())];
    if include {
        for f in &cfg.frameworks {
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
    let manifest = json!({"format":"aibench-backup","version":1,"createdAt":now(),"appVersion":env!("CARGO_PKG_VERSION"),
        "includeSkills":include,"frameworks":cfg.frameworks,"skills":refs,"counts":{"prompts":count("prompts")?,"categories":count("prompt_categories")?,"revisions":count("prompt_revisions")?,"archivedSkills":skills::archives(cfg)?.len(),"skills":refs.len()}});
    let mut output =
        tempfile::NamedTempFile::new_in(path.parent().context("BACKUP_INVALID_PATH")?)?;
    let mut zip = ZipWriter::new(output.as_file_mut());
    let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    zip.start_file("manifest.json", opts)?;
    let manifest_bytes = serde_json::to_vec_pretty(&manifest)?;
    ensure!(manifest_bytes.len() <= 1024 * 1024, "BACKUP_TOO_LARGE");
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
        zip.len() <= MAX_ENTRIES && zip.index_for_name(DB).is_some(),
        "BACKUP_INVALID"
    );
    let manifest: Value = {
        let f = zip.by_name("manifest.json").context("BACKUP_INVALID")?;
        ensure!(f.size() <= 1024 * 1024, "BACKUP_TOO_LARGE");
        serde_json::from_reader(f.take(1024 * 1024)).context("BACKUP_INVALID")?
    };
    ensure!(
        manifest["format"] == "aibench-backup"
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
    let backup = Connection::open(data.join("aibench.db"))?;
    ensure!(
        backup.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))? == "ok",
        "BACKUP_DB_INVALID"
    );
    ensure!(
        backup.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? <= 1,
        "BACKUP_UNSUPPORTED_VERSION"
    );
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
        // Restoring an Electron backup must never replace the old app's archive.
        next.archive_path = cfg.archive_path.clone();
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
        source.backup(rusqlite::MAIN_DB, root.join("aibench.db"), None)?;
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
            json!({"dataDir":root,"dbPath":root.join("aibench.db"),"archivePath":cfg.archive_path,"configPath":root.join("config.json")}),
        ),
        "backup:create" => {
            let file = rfd::FileDialog::new()
                .add_filter("AIBench", &["zip"])
                .set_file_name(format!(
                    "AIBench-{}.zip",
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

pub struct Session {
    id: String,
    _dir: tempfile::TempDir,
    sources: Vec<(String, PathBuf)>,
}
pub type Staging = Mutex<Option<Session>>;

pub fn github(cfg: &Config, staging: &Staging, ch: &str, a: &Value) -> Result<Value> {
    if ch != "marketplace:inspectGithub" {
        let mut lock = staging.lock().unwrap();
        let session = lock
            .as_ref()
            .filter(|s| a[0] == s.id)
            .context("GITHUB_SESSION_EXPIRED")?;
        if ch == "marketplace:cancelGithub" {
            *lock = None;
            return Ok(Value::Null);
        }
        ensure!(ch == "marketplace:installGithub", "GITHUB_INVALID_REQUEST");
        let wanted = names(&a[1])?;
        let sources = session
            .sources
            .iter()
            .filter(|(n, _)| wanted.contains(n))
            .cloned()
            .collect::<Vec<_>>();
        ensure!(!sources.is_empty(), "GITHUB_NO_SKILLS");
        let targets = names(&a[2])?;
        ensure!(!targets.is_empty(), "GITHUB_NO_FRAMEWORK");
        let result = skills::install(cfg, &sources, &targets, a[3] == true, false)?;
        if result["conflicts"] == json!([]) {
            *lock = None;
        }
        return Ok(result);
    }
    let src = &a[0];
    let part = |s: &str| -> Result<()> {
        ensure!(
            s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                && segment(s).is_ok(),
            "GITHUB_URL_INVALID"
        );
        Ok(())
    };
    let owner = text(&src["owner"])?;
    let repo = text(&src["repo"])?;
    let branch = text(&src["ref"])?;
    for p in [owner, repo, branch] {
        part(p)?;
    }
    let sub = text(&src["subdir"])?;
    let dir = tempfile::tempdir()?;
    let file = dir.path().join("repo.zip");
    let url = format!("https://codeload.github.com/{owner}/{repo}/zip/{branch}");
    let agent = ureq::AgentBuilder::new()
        .tls_connector(Arc::new(native_tls::TlsConnector::new()?))
        .timeout(Duration::from_secs(60))
        .build();
    let response = agent.get(&url).call().context("GITHUB_DOWNLOAD_FAILED")?;
    let limit = 100 << 20;
    ensure!(
        io::copy(
            &mut response.into_reader().take(limit + 1),
            &mut File::create(&file)?
        )? <= limit,
        "GITHUB_TOO_LARGE"
    );
    let unpack = dir.path().join("repo");
    extract(&file, &unpack, 256 << 20)?;
    let mut base = dirs(&unpack)?
        .into_iter()
        .next()
        .context("GITHUB_NO_SKILLS")?;
    let mut fallback = repo;
    for s in sub.split('/').filter(|s| !s.is_empty()) {
        part(s)?;
        base.push(s);
        fallback = s;
    }
    let found = skills::roots(&base).context("GITHUB_NO_SKILLS")?;
    let mut truncated = found.len() > 50;
    let mut sources = vec![];
    let mut items = vec![];
    let mut total = 0;
    for root in found.into_iter().take(50) {
        let name = if root == base {
            fallback
        } else {
            basename(&root)?
        };
        if sources.iter().any(|(n, _): &(String, PathBuf)| n == name) {
            continue;
        }
        let info = skills::read(&root)?;
        let mut files = vec![];
        let mut scripts = 0;
        let mut count = 0;
        let mut bytes = 0;
        for entry in WalkDir::new(&root) {
            let e = entry?;
            if !e.file_type().is_file() {
                continue;
            }
            let size = e.metadata()?.len();
            count += 1;
            bytes += size;
            let ext = e
                .path()
                .extension()
                .unwrap_or_default()
                .to_string_lossy()
                .to_lowercase();
            let script="sh bash zsh fish ps1 bat cmd js mjs cjs jsx ts mts cts tsx py rb pl php lua r exe dll so dylib jar app bin".split_whitespace().any(|s|s==ext);
            if script {
                scripts += 1;
            }
            if count <= 200 {
                files.push(
                    json!({"path":e.path().strip_prefix(&root)?,"size":size,"isScript":script}),
                );
            } else {
                truncated = true;
            }
        }
        total += bytes;
        items.push(json!({"dirName":name,"name":info["meta"]["name"],"description":info["meta"]["description"],"relativePath":root.strip_prefix(&base)?,"body":text(&info["body"])?.chars().take(12000).collect::<String>(),"files":files,"fileCount":count,"totalBytes":bytes,"scriptCount":scripts,"parseError":info["parseError"]}));
        sources.push((name.to_owned(), root));
    }
    let id = uuid::Uuid::new_v4().to_string();
    let result = json!({"sessionId":id,"repo":format!("{owner}/{repo}"),"ref":branch,"subdir":sub,"skills":items,"totalBytes":total,"truncated":truncated});
    *staging.lock().unwrap() = Some(Session {
        id,
        _dir: dir,
        sources,
    });
    Ok(result)
}
