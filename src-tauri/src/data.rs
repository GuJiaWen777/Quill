use anyhow::{ensure, Context, Result};
use chrono::{SecondsFormat, Utc};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    env, fs,
    io::Write,
    path::{Path, PathBuf},
};

pub const DB_NAME: &str = "quill.db";
const LEGACY_DB: &str = "aibench.db";
pub const LEGACY_DIR: &str = "AIBench Lite";

pub fn custom_root() -> Option<PathBuf> {
    env::var_os("QUILL_USER_DATA")
        .or_else(|| env::var_os("AIBENCH_USER_DATA"))
        .map(PathBuf::from)
}

pub fn installed_root(parent: &Path) -> Result<PathBuf> {
    let root = parent.join("Quill");
    let old = parent.join(LEGACY_DIR);
    if root.join(DB_NAME).try_exists()? {
        return Ok(root);
    }
    if old.join(LEGACY_DB).try_exists()? {
        if root.try_exists()? {
            ensure!(
                root.is_dir() && !root.is_symlink() && fs::read_dir(&root)?.next().is_none(),
                "Quill 和 AIBench Lite 数据目录同时存在，请先确认数据位置"
            );
            fs::remove_dir(&root)?;
        }
        ensure!(!old.is_symlink(), "请先将旧版数据目录迁移到 Quill");
        fs::rename(&old, &root).context("无法迁移数据目录，请先退出旧版 Quill")?;
    }
    // Rebase absolute paths even if a previous run was interrupted after the rename.
    if root.join(LEGACY_DB).is_file() && root.join("config.json").is_file() {
        let mut cfg = Config::load(&root)?;
        cfg.rebase(&old, &root);
        cfg.save(&root)?;
    }
    Ok(root)
}

// SQLite may have recovery files beside the database. Let SQLite recover
// them first and never separate a database from an active journal.
pub fn migrate_db(root: &Path) -> Result<()> {
    let old = root.join(LEGACY_DB);
    let new = root.join(DB_NAME);
    if new.try_exists()? || !old.try_exists()? {
        return Ok(());
    }
    let conn = Connection::open_with_flags(&old, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    check_schema(&conn)?;
    drop(conn);
    for suffix in ["-wal", "-shm", "-journal"] {
        ensure!(
            !root.join(format!("{LEGACY_DB}{suffix}")).try_exists()?,
            "请先关闭使用旧数据库的程序"
        );
    }
    fs::rename(old, new)?;
    Ok(())
}

pub fn now() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}
pub fn text(v: &Value) -> Result<&str> {
    v.as_str().context("参数格式错误")
}
pub fn names(v: &Value) -> Result<Vec<String>> {
    Ok(serde_json::from_value(v.clone())?)
}
pub fn write(path: &Path, data: &[u8]) -> Result<()> {
    let mut f = tempfile::NamedTempFile::new_in(path.parent().context("目录不存在")?)?;
    f.write_all(data)?;
    f.persist(path)?;
    Ok(())
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Framework {
    pub id: String,
    pub name: String,
    pub path: PathBuf,
    pub built_in: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub platform_id: Option<String>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub frameworks: Vec<Framework>,
    #[serde(default)]
    pub disabled_platforms: std::collections::BTreeSet<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub skill_sources: Vec<crate::updates::Binding>,
    #[serde(default, skip_serializing_if = "std::collections::BTreeSet::is_empty")]
    pub independent_skills: std::collections::BTreeSet<String>,
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub platform_reviews: std::collections::BTreeMap<String, String>,
    pub archive_path: PathBuf,
    pub export_path: PathBuf,
    pub theme: String,
    #[serde(default)]
    pub codex_paths_checked: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub portable_location: Option<(PathBuf, PathBuf)>,
}
impl Config {
    fn configured(&self, id: &str) -> Result<&Framework> {
        self.frameworks
            .iter()
            .find(|f| f.id == id)
            .context("FRAMEWORK_NOT_FOUND")
    }
    pub fn load(root: &Path) -> Result<Self> {
        fs::create_dir_all(root)?;
        let file = root.join("config.json");
        if file.exists() {
            let mut c: Self = serde_json::from_slice(&fs::read(&file)?)?;
            c.discover_codex();
            c.validate()?;
            return Ok(c);
        }
        let (frameworks, detected) = Self::catalog()?;
        let disabled_platforms = frameworks
            .iter()
            .filter(|f| f.platform_id.is_none() && !detected.contains(&f.id))
            .map(|f| f.id.clone())
            .collect();
        let mut cfg = Self {
            codex_paths_checked: false,
            portable_location: None,
            frameworks,
            disabled_platforms,
            skill_sources: Vec::new(),
            independent_skills: Default::default(),
            platform_reviews: Default::default(),
            archive_path: root.join("archive"),
            export_path: root.join("exports/prompts"),
            theme: "system".into(),
        };
        cfg.discover_codex();
        cfg.save(root)?;
        Ok(cfg)
    }
    pub fn rebase(&mut self, from: &Path, to: &Path) {
        for path in self
            .frameworks
            .iter_mut()
            .map(|f| &mut f.path)
            .chain([&mut self.archive_path, &mut self.export_path])
        {
            if let Ok(relative) = path.strip_prefix(from) {
                *path = to.join(relative);
            }
        }
    }

    // Paths remain absolute for the file APIs. Rebase local data and built-in
    // framework paths only when the portable folder or Windows profile changes.
    pub fn prepare_portable(&mut self, root: &Path) -> Result<()> {
        let home = PathBuf::from(env::var_os("USERPROFILE").context("找不到用户主目录")?);
        if let Some((old_root, old_home)) = &self.portable_location {
            if old_root == root && old_home == &home {
                return Ok(());
            }
            let relocate = |path: &mut PathBuf| {
                if let Ok(relative) = path.strip_prefix(old_root) {
                    *path = root.join(relative);
                }
            };
            relocate(&mut self.archive_path);
            relocate(&mut self.export_path);
            for fw in &mut self.frameworks {
                if (fw.built_in || fw.id == "codex-local" || fw.id == "pi-shared")
                    && fw.path.starts_with(old_home)
                    && !fw.path.starts_with(old_root)
                {
                    fw.path = home.join(fw.path.strip_prefix(old_home)?);
                } else {
                    relocate(&mut fw.path);
                }
            }
            self.codex_paths_checked = false;
            self.discover_codex();
        }
        self.portable_location = Some((root.to_path_buf(), home));
        self.save(root)
    }

    // Only augment the standard layout. An explicitly customized root is authoritative.
    fn discover_codex(&mut self) {
        if self.codex_paths_checked {
            return;
        }
        self.codex_paths_checked = true;
        let Ok(primary) = self.configured("codex") else {
            return;
        };
        if !primary.path.ends_with(".agents/skills") {
            return;
        }
        let Some(home) = primary.path.parent().and_then(Path::parent) else {
            return;
        };
        let path = home.join(".codex/skills");
        if !path.is_dir()
            || self
                .frameworks
                .iter()
                .any(|f| f.path == path || f.id == "codex-local")
        {
            return;
        }
        self.frameworks.push(Framework {
            id: "codex-local".into(),
            name: format!("{} · .codex", primary.name),
            path,
            built_in: false,
            platform_id: Some("codex".into()),
        });
    }

    pub fn validate(&self) -> Result<()> {
        for dir in self
            .frameworks
            .iter()
            .map(|fw| &fw.path)
            .chain([&self.archive_path, &self.export_path])
        {
            ensure!(
                dir.is_absolute() && dir.parent().is_some(),
                "BACKUP_INVALID_PATH"
            );
        }
        for f in &self.frameworks {
            crate::skills::segment(&f.id)?;
            if let Some(id) = &f.platform_id {
                ensure!(
                    self.configured(id)?.platform_id.is_none(),
                    "FRAMEWORK_NOT_FOUND"
                );
            }
        }
        Ok(())
    }
    pub fn save(&self, root: &Path) -> Result<()> {
        self.validate()?;
        let file = root.join("config.json");
        if file.exists() {
            fs::copy(&file, root.join("config.json.bak"))?;
        }
        write(&file, &serde_json::to_vec_pretty(self)?)
    }
}

pub fn check_schema(db: &Connection) -> Result<i64> {
    let version: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    ensure!(version <= 1, "BACKUP_UNSUPPORTED_VERSION");
    Ok(version)
}

pub fn db(root: &Path) -> Result<Connection> {
    let db = Connection::open(root.join(DB_NAME))?;
    let version = check_schema(&db)?;
    if version == 0 {
        db.execute_batch(include_str!("schema.sql"))?;
    }
    // Additive metadata keeps older exports readable and never changes prompt revisions.
    db.execute_batch("CREATE TABLE IF NOT EXISTS prompt_usage (prompt_id TEXT PRIMARY KEY, favorite INTEGER NOT NULL DEFAULT 0, last_used TEXT)")?;
    Ok(db)
}
