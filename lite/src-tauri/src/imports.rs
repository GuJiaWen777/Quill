use crate::data::text;
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::path::Path;

pub const LIMIT: usize = 1000;

fn markdown(name: &str, source: &str) -> Result<Value> {
    let content = source.replace("\r\n", "\n");
    let fallback = Path::new(name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(name);
    let mut body = content.as_str();
    let mut header = json!({});
    if let Some(rest) = body.strip_prefix("---\n") {
        if let Some((metadata, text)) = rest.split_once("\n---\n") {
            header = serde_yaml::from_str(metadata).context("Markdown 文件头格式错误")?;
            body = text.strip_prefix('\n').unwrap_or(text);
        }
    }
    let title = header["title"]
        .as_str()
        .or_else(|| body.lines().next()?.strip_prefix("# "))
        .unwrap_or(fallback);
    Ok(json!({"title":title,"body":body,"tags":header.get("tags").cloned().unwrap_or(json!([]))}))
}

pub fn validate(item: &Value) -> Result<()> {
    ensure!(!text(&item["title"])?.trim().is_empty(), "缺少标题");
    ensure!(!text(&item["body"])?.trim().is_empty(), "缺少正文");
    if let Some(tags) = item.get("tags") {
        ensure!(
            tags.as_array()
                .is_some_and(|v| v.iter().all(Value::is_string)),
            "tags 必须是字符串数组"
        );
    }
    Ok(())
}

pub fn preview(files: &Value) -> Result<Value> {
    let mut rows = vec![];
    let mut size = 0;
    for file in files.as_array().context("未选择文件")? {
        let name = text(&file["name"])?;
        let source = text(&file["content"])?.trim_start_matches('\u{feff}');
        size += source.len();
        ensure!(size <= 10 * 1024 * 1024, "文件合计不能超过 10 MiB");
        let items = match name
            .rsplit('.')
            .next()
            .unwrap_or("")
            .to_lowercase()
            .as_str()
        {
            "json" => {
                let v: Value = serde_json::from_str(source)
                    .with_context(|| format!("{name} 的 JSON 格式错误"))?;
                match v {
                    Value::Array(a) => a,
                    Value::Object(mut obj) => match obj.get_mut("prompts") {
                        Some(Value::Array(items)) => std::mem::take(items),
                        _ => vec![Value::Object(obj)],
                    },
                    obj => vec![obj],
                }
            }
            "md" | "markdown" => {
                vec![markdown(name, source).with_context(|| format!("{name} 的文件头格式错误"))?]
            }
            _ => anyhow::bail!("不支持的文件：{name}"),
        };
        ensure!(rows.len() + items.len() <= LIMIT, "每次最多导入 1000 条");
        for (i, row) in items.into_iter().enumerate() {
            if let Err(e) = validate(&row) {
                anyhow::bail!(
                    "{name} 第 {} 条格式有误，请检查 title、body 和 tags：{e}",
                    i + 1
                );
            }
            rows.push(json!({
                "title": text(&row["title"])?.trim(),
                "body": row["body"],
                "tags": row.get("tags").cloned().unwrap_or(json!([]))
            }));
        }
    }
    ensure!(!rows.is_empty(), "文件中没有可导入的 Prompt");
    Ok(Value::Array(rows))
}
