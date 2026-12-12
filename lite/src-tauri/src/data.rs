use anyhow::{bail, ensure, Context, Result};
use chrono::{SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    env, fs,
    io::Write,
    path::{Path, PathBuf},
};
use uuid::Uuid;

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

pub fn db(root: &Path) -> Result<Connection> {
    let db = Connection::open(root.join("aibench.db"))?;
    let version: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    ensure!(version <= 1, "BACKUP_UNSUPPORTED_VERSION");
    if version == 0 {
        db.execute_batch(include_str!("schema.sql"))?;
    }
    // Additive metadata keeps older exports readable and never changes prompt revisions.
    db.execute_batch("CREATE TABLE IF NOT EXISTS prompt_usage (prompt_id TEXT PRIMARY KEY, favorite INTEGER NOT NULL DEFAULT 0, last_used TEXT)")?;
    Ok(db)
}

fn tags(raw: String) -> Vec<String> {
    serde_json::from_str(&raw).unwrap_or_default()
}
fn prompt(row: &rusqlite::Row) -> rusqlite::Result<Value> {
    Ok(
        json!({"id":row.get::<_,String>(0)?,"title":row.get::<_,String>(1)?,"body":row.get::<_,String>(2)?,
        "tags":tags(row.get(3)?),"createdAt":row.get::<_,String>(4)?,"updatedAt":row.get::<_,String>(5)?}),
    )
}
fn get(db: &Connection, id: &str) -> Result<Value> {
    db.query_row(
        "SELECT id,title,body,tags,created_at,updated_at FROM prompts WHERE id=?",
        [id],
        prompt,
    )
    .optional()?
    .context("PROMPT_NOT_FOUND")
}
fn categories(db: &Connection) -> Result<Value> {
    let mut q = db.prepare("SELECT name FROM prompt_categories")?;
    let mut counts = std::collections::BTreeMap::new();
    for name in q.query_map([], |r| r.get::<_, String>(0))? {
        counts.insert(name?, 0);
    }
    for row in db
        .prepare("SELECT tags FROM prompts")?
        .query_map([], |r| r.get::<_, String>(0))?
    {
        for tag in tags(row?) {
            *counts.entry(tag).or_default() += 1;
        }
    }
    Ok(Value::Array(
        counts
            .into_iter()
            .map(|(name, n)| json!({"name":name,"promptCount":n}))
            .collect(),
    ))
}

fn save(db: &Connection, id: &str, values: &Value, create: bool) -> Result<Value> {
    let title = text(&values[0])?;
    let body = text(&values[1])?;
    let mut list = Vec::<String>::new();
    for tag in names(&values[2])? {
        let name = tag.trim().to_string();
        if !name.is_empty() && !list.contains(&name) {
            list.push(name);
        }
    }
    let date = now();
    for name in &list {
        db.execute(
            "INSERT OR IGNORE INTO prompt_categories VALUES (?,?)",
            params![name, date],
        )?;
    }
    let raw = serde_json::to_string(&list)?;
    if create {
        db.execute(
            "INSERT INTO prompts(id,title,body,tags,created_at,updated_at) VALUES(?,?,?,?,?,?)",
            params![id, title, body, raw, date, date],
        )?;
    } else {
        let old = get(db, id)?;
        if old["title"] != title || old["body"] != body || old["tags"] != json!(list) {
            db.execute("INSERT INTO prompt_revisions(prompt_id,title,body,tags,created_at) SELECT id,title,body,tags,? FROM prompts WHERE id=?",params![date,id])?;
            db.execute("DELETE FROM prompt_revisions WHERE prompt_id=?1 AND id NOT IN (SELECT id FROM prompt_revisions WHERE prompt_id=?1 ORDER BY id DESC LIMIT 50)",[id])?;
        }
        db.execute(
            "UPDATE prompts SET title=?,body=?,tags=?,updated_at=? WHERE id=?",
            params![title, body, raw, date, id],
        )?;
    }
    get(db, id)
}

fn export(dir: &Path, p: &Value) -> Result<PathBuf> {
    fs::create_dir_all(dir)?;
    let title = text(&p["title"])?;
    let stem: String = title
        .chars()
        .filter(|c| c.is_alphanumeric() || *c == '-' || *c == '_' || *c == ' ')
        .take(80)
        .collect();
    let stem = stem.trim().replace(' ', "-");
    let stem = if stem.is_empty() { "prompt" } else { &stem };
    let body = format!(
        "---\ntitle: {}\ntags: {}\ncreated_at: {}\nupdated_at: {}\n---\n\n{}",
        p["title"],
        p["tags"],
        p["createdAt"],
        p["updatedAt"],
        text(&p["body"])?
    );
    for i in 0..100000 {
        let path = dir.join(if i == 0 {
            format!("{stem}.md")
        } else {
            format!("{stem}-{i}.md")
        });
        match fs::File::create_new(&path) {
            Ok(mut f) => {
                f.write_all(body.as_bytes())?;
                return Ok(path);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e.into()),
        }
    }
    bail!("导出目录中存在过多同名文件")
}

pub fn prompts(root: &Path, cfg: &Config, channel: &str, a: &Value) -> Result<Value> {
    let mut conn = db(root)?;
    let db = conn.transaction()?;
    let id = a[0].as_str().unwrap_or("");
    let result = match channel {
        "prompts:list" | "prompts:exportAll" => {
            let query = id.trim().to_lowercase();
            let tag = a[1].as_str().unwrap_or("");
            let mut q=db.prepare("SELECT p.id,title,body,tags,created_at,updated_at,COALESCE(u.favorite,0),u.last_used FROM prompts p LEFT JOIN prompt_usage u ON u.prompt_id=p.id ORDER BY updated_at DESC")?;
            let mut items = vec![];
            for row in q.query_map([], |row| {
                let mut p = prompt(row)?;
                p["favorite"] = json!(row.get::<_, bool>(6)?);
                p["lastUsed"] = json!(row.get::<_, Option<String>>(7)?);
                Ok(p)
            })? {
                let p = row?;
                if channel == "prompts:exportAll" {
                    items.push(json!(export(&cfg.export_path, &p)?));
                    continue;
                }
                let tags = names(&p["tags"])?;
                if !tag.is_empty() && !tags.iter().any(|t| t == tag) {
                    continue;
                }
                if query.is_empty()
                    || [text(&p["body"])?, text(&p["title"])?]
                        .into_iter()
                        .chain(tags.iter().map(String::as_str))
                        .any(|s| s.to_lowercase().contains(&query))
                {
                    items.push(p);
                }
            }
            Value::Array(items)
        }
        "prompts:exportOne" => json!(export(&cfg.export_path, &get(&db, id)?)?),
        "prompts:import" => {
            let rows = a[0].as_array().context("导入内容无效")?;
            ensure!((1..=1000).contains(&rows.len()), "每次可导入 1 至 1000 条");
            let mut added = 0;
            let mut existing =
                db.prepare("SELECT 1 FROM prompts WHERE title=? AND body=? LIMIT 1")?;
            for row in rows {
                crate::imports::validate(row)?;
                let title = text(&row["title"])?.trim();
                let body = text(&row["body"])?;
                if existing.exists(params![title, body])? {
                    continue;
                }
                let tags = row.get("tags").cloned().unwrap_or(json!([]));
                save(
                    &db,
                    &Uuid::new_v4().to_string(),
                    &json!([title, body, tags]),
                    true,
                )?;
                added += 1;
            }
            json!({"added":added,"skipped":rows.len()-added})
        }
        "prompts:create" => save(&db, &Uuid::new_v4().to_string(), a, true)?,
        "prompts:update" => save(&db, id, &json!([a[1], a[2], a[3]]), false)?,
        "prompts:favorite" => {
            db.execute(
                "INSERT INTO prompt_usage(prompt_id, favorite) SELECT id, ? FROM prompts WHERE id=?
                ON CONFLICT(prompt_id) DO UPDATE SET favorite=excluded.favorite",
                params![a[1].as_bool().context("参数格式错误")?, id],
            )?;
            Value::Null
        }
        "prompts:used" => {
            db.execute("INSERT INTO prompt_usage(prompt_id, last_used) SELECT id, ? FROM prompts WHERE id=?
                ON CONFLICT(prompt_id) DO UPDATE SET last_used=excluded.last_used", params![now(), id])?;
            Value::Null
        }
        "prompts:delete" => {
            db.execute("DELETE FROM prompt_usage WHERE prompt_id=?", [id])?;
            db.execute("DELETE FROM prompt_revisions WHERE prompt_id=?", [id])?;
            db.execute("DELETE FROM prompts WHERE id=?", [id])?;
            Value::Null
        }
        "prompts:listRevisions" => {
            let mut q=db.prepare("SELECT id,title,body,tags,created_at FROM prompt_revisions WHERE prompt_id=? ORDER BY id DESC")?;
            let rows=q.query_map([id],|r|Ok(json!({"id":r.get::<_,i64>(0)?,"promptId":id,"title":r.get::<_,String>(1)?,"body":r.get::<_,String>(2)?,"tags":tags(r.get(3)?),"createdAt":r.get::<_,String>(4)?})))?.collect::<rusqlite::Result<Vec<_>>>()?;
            Value::Array(rows)
        }
        "prompts:restoreRevision" => {
            let values = db
                .query_row(
                    "SELECT title,body,tags FROM prompt_revisions WHERE prompt_id=? AND id=?",
                    params![id, a[1].as_i64()],
                    |r| {
                        Ok(json!([
                            r.get::<_, String>(0)?,
                            r.get::<_, String>(1)?,
                            tags(r.get(2)?)
                        ]))
                    },
                )
                .optional()?
                .context("REVISION_NOT_FOUND")?;
            save(&db, id, &values, false)?
        }
        "prompts:listCategories" => categories(&db)?,
        "prompts:createCategory" | "prompts:renameCategory" | "prompts:deleteCategory" => {
            let old = id.trim();
            let new = match channel {
                "prompts:renameCategory" => text(&a[1])?.trim(),
                "prompts:deleteCategory" => "",
                _ => old,
            };
            ensure!(
                !old.is_empty() && (channel == "prompts:deleteCategory" || !new.is_empty()),
                "INVALID_CATEGORY_NAME"
            );
            if old != new {
                let rows = db
                    .prepare("SELECT id,tags FROM prompts")?
                    .query_map([], |r| Ok((r.get::<_, String>(0)?, tags(r.get(1)?))))?
                    .collect::<rusqlite::Result<Vec<_>>>()?;
                for (pid, list) in rows {
                    if !list.iter().any(|s| s == old) {
                        continue;
                    }
                    let mut updated = vec![];
                    for item in list {
                        let n = if item == old { new.to_string() } else { item };
                        if !n.is_empty() && !updated.contains(&n) {
                            updated.push(n);
                        }
                    }
                    db.execute(
                        "UPDATE prompts SET tags=?,updated_at=? WHERE id=?",
                        params![serde_json::to_string(&updated)?, now(), pid],
                    )?;
                }
                db.execute("DELETE FROM prompt_categories WHERE name=?", [old])?;
            }
            if !new.is_empty() {
                db.execute(
                    "INSERT OR IGNORE INTO prompt_categories VALUES(?,?)",
                    params![new, now()],
                )?;
            }
            categories(&db)?
        }
        _ => bail!("未知 Prompt 操作"),
    };
    db.commit()?;
    Ok(result)
}
