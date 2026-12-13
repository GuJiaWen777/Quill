use crate::{
    data::{names, text, Config},
    skills::{self, basename, dirs, segment},
    zip_extract::extract,
};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::{
    fs::File,
    io::{self, Read},
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};
use walkdir::WalkDir;

const SCRIPT_EXTENSIONS: &[&str] = &[
    "sh", "bash", "zsh", "fish", "ps1", "bat", "cmd", "js", "mjs", "cjs", "jsx", "ts", "mts",
    "cts", "tsx", "py", "rb", "pl", "php", "lua", "r", "exe", "dll", "so", "dylib", "jar", "app",
    "bin",
];

pub struct Session {
    id: String,
    _dir: tempfile::TempDir,
    sources: Vec<(String, PathBuf)>,
}
pub type Staging = Mutex<Option<Session>>;

pub fn handle(cfg: &Config, staging: &Staging, ch: &str, a: &Value) -> Result<Value> {
    if ch == "marketplace:inspectGithub" {
        return inspect(staging, &a[0]);
    }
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
    Ok(result)
}

fn inspect(staging: &Staging, src: &Value) -> Result<Value> {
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
            let script = SCRIPT_EXTENSIONS.contains(&ext.as_str());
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
        items.push(json!({
            "dirName": name,
            "name": info["meta"]["name"],
            "description": info["meta"]["description"],
            "relativePath": root.strip_prefix(&base)?,
            "body": text(&info["body"])?.chars().take(12000).collect::<String>(),
            "files": files,
            "fileCount": count,
            "totalBytes": bytes,
            "scriptCount": scripts,
            "parseError": info["parseError"]
        }));
        sources.push((name.to_owned(), root));
    }
    let id = uuid::Uuid::new_v4().to_string();
    let result = json!({
        "sessionId": id,
        "repo": format!("{owner}/{repo}"),
        "ref": branch,
        "subdir": sub,
        "skills": items,
        "totalBytes": total,
        "truncated": truncated
    });
    *staging.lock().unwrap() = Some(Session {
        id,
        _dir: dir,
        sources,
    });
    Ok(result)
}
