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
    pub archive_path: PathBuf,
    pub export_path: PathBuf,
    pub theme: String,
    #[serde(default)]
    pub codex_paths_checked: bool,
}
impl Config {
    pub fn fw(&self, id: &str) -> Result<&Framework> {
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
        let home = PathBuf::from(env::var_os("USERPROFILE").context("找不到用户主目录")?);
        let frameworks = [
            ("cursor", "Cursor", ".cursor"),
            ("claude-code", "Claude Code", ".claude"),
            ("codex", "Codex CLI", ".agents"),
            ("hermes", "Hermes", ".hermes"),
            ("openclaw", "OpenClaw", ".openclaw"),
        ]
        .into_iter()
        .map(|(id, name, dir)| Framework {
            id: id.into(),
            name: name.into(),
            path: home.join(dir).join("skills"),
            built_in: true,
            platform_id: None,
        })
        .collect();
        let mut cfg = Self {
            codex_paths_checked: false,
            frameworks,
            archive_path: root.join("archive"),
            export_path: root.join("exports/prompts"),
            theme: "system".into(),
        };
        cfg.discover_codex();
        cfg.save(root)?;
        Ok(cfg)
    }
    // Only augment the standard layout. An explicitly customized root is authoritative.
    fn discover_codex(&mut self) {
        if self.codex_paths_checked {
            return;
        }
        self.codex_paths_checked = true;
        let Ok(primary) = self.fw("codex") else {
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
                ensure!(self.fw(id)?.platform_id.is_none(), "FRAMEWORK_NOT_FOUND");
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
    let db = Connection::open(root.join("aibench.db"))?;
    let version = check_schema(&db)?;
    if version == 0 {
        db.execute_batch(include_str!("schema.sql"))?;
    }
    // Additive metadata keeps older exports readable and never changes prompt revisions.
    db.execute_batch("CREATE TABLE IF NOT EXISTS prompt_usage (prompt_id TEXT PRIMARY KEY, favorite INTEGER NOT NULL DEFAULT 0, last_used TEXT)")?;
    Ok(db)
}
