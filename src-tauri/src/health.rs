use crate::{
    data::{db, now, write, Config},
    skills::{self, basename, dirs},
};
use anyhow::{ensure, Result};
use serde_json::{json, Value};
use std::{fs, path::Path};

pub fn scan(root: &Path, cfg: &Config, fix: Option<&str>) -> Result<Value> {
    let mut issues = vec![];
    let mut fixed = false;
    let mut report = |severity: &str, code: &str, title: String, detail: String, fixable: bool| {
        let key = format!("{code}:{title}:{detail}");
        if fixable && fix == Some(&key) && !fixed {
            fixed = true;
            return true;
        }
        issues.push(json!({"id":key,"severity":severity,"code":code,"title":title,"detail":detail,"fixable":fixable}));
        false
    };
    for (name, path) in cfg
        .active_frameworks()
        .map(|f| (f.name.as_str(), &f.path))
        .chain([("归档", &cfg.archive_path), ("导出", &cfg.export_path)])
    {
        if !path.is_dir() {
            let absent = !path.exists();
            if report(
                if absent { "warning" } else { "error" },
                "PATH_INVALID",
                format!("{name} 目录不可用"),
                path.display().to_string(),
                absent,
            ) {
                fs::create_dir_all(path)?;
            }
        }
    }
    for f in cfg.active_frameworks() {
        if !f.path.is_dir() {
            continue;
        }
        for dir in dirs(&f.path)? {
            let label = format!("{} / {}", f.name, basename(&dir)?);
            if !dir.join("SKILL.md").exists() {
                report(
                    "info",
                    "SKILL_WITHOUT_MD",
                    label,
                    "缺少 SKILL.md".into(),
                    false,
                );
                continue;
            }
            match skills::read(&dir) {
                Err(e) => {
                    report("warning", "SKILL_UNREADABLE", label, e.to_string(), false);
                }
                Ok(v) if v["parseError"].is_string() => {
                    if report(
                        "warning",
                        "SKILL_PARSE_ERROR",
                        label,
                        v["parseError"].to_string(),
                        v["meta"]["name"] != "" || v["meta"]["description"] != "",
                    ) {
                        skills::save_md(
                            &dir,
                            &json!({"name":v["meta"]["name"],"description":v["meta"]["description"],"body":v["body"]}),
                        )?;
                    }
                }
                Ok(v) if v["meta"]["name"] != "" && v["meta"]["name"] != basename(&dir)? => {
                    report(
                        "info",
                        "SKILL_NAME_MISMATCH",
                        label,
                        format!("name 与目录名不一致：{}", v["meta"]["name"]),
                        false,
                    );
                }
                _ => {}
            }
        }
    }
    if cfg.archive_path.is_dir() {
        for r in skills::archives(cfg)? {
            let path = Path::new(r["archivePath"].as_str().unwrap()).join(".archive.json");
            let saved: Value = fs::read(&path)
                .ok()
                .and_then(|s| serde_json::from_slice(&s).ok())
                .unwrap_or_default();
            if (saved["id"] != r["id"] || !saved["dirName"].is_string())
                && report(
                    "warning",
                    "ARCHIVE_RECORD_INVALID",
                    "归档记录异常".into(),
                    path.display().to_string(),
                    true,
                )
            {
                write(&path, &serde_json::to_vec_pretty(&r)?)?;
            }
        }
    }
    let conn = db(root)?;
    let integrity: String = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
    if integrity != "ok" {
        report(
            "error",
            "DB_INTEGRITY",
            "数据库完整性异常".into(),
            integrity,
            false,
        );
    }
    let count: i64 = conn.query_row(
        "SELECT count(*) FROM prompt_revisions WHERE prompt_id NOT IN (SELECT id FROM prompts)",
        [],
        |r| r.get(0),
    )?;
    if count > 0
        && report(
            "warning",
            "ORPHAN_REVISIONS",
            "存在孤立历史版本".into(),
            format!("{count} 条"),
            true,
        )
    {
        conn.execute(
            "DELETE FROM prompt_revisions WHERE prompt_id NOT IN (SELECT id FROM prompts)",
            [],
        )?;
    }
    let over:i64=conn.query_row("SELECT count(*) FROM (SELECT prompt_id FROM prompt_revisions GROUP BY prompt_id HAVING count(*)>50)",[],|r|r.get(0))?;
    if over > 0
        && report(
            "warning",
            "EXTRA_REVISIONS",
            "历史版本超过 50 条".into(),
            format!("{over} 个 Prompt"),
            true,
        )
    {
        conn.execute("DELETE FROM prompt_revisions WHERE id IN (SELECT id FROM (SELECT id,row_number() OVER(PARTITION BY prompt_id ORDER BY id DESC) AS n FROM prompt_revisions) WHERE n>50)",[])?;
    }
    for row in conn.prepare("SELECT trim(title),count(*) FROM prompts GROUP BY lower(trim(title)) HAVING count(*)>1")?.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,i64>(1)?)))?{
        let (name,n)=row?;
        report("info","DUPLICATE_TITLE","Prompt 标题重复".into(),format!("{name}（{n} 条）"),false);
    }
    if fix.is_some() {
        ensure!(fixed, "HEALTH_FIX_UNAVAILABLE");
        return scan(root, cfg, None);
    }
    let total = |level: &str| issues.iter().filter(|v| v["severity"] == level).count();
    Ok(
        json!({"checkedAt":now(),"issues":issues,"summary":{"errors":total("error"),"warnings":total("warning"),"infos":total("info"),"total":issues.len()}}),
    )
}
