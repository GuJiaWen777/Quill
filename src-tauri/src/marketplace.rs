use crate::{
    data::{names, text, Config},
    skills::{self, basename, dirs, segment},
    zip_extract::extract,
};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::{
    fs::File,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use walkdir::WalkDir;

const SCRIPT_EXTENSIONS: &[&str] = &[
    "sh", "bash", "zsh", "fish", "ps1", "bat", "cmd", "js", "mjs", "cjs", "jsx", "ts", "mts",
    "cts", "tsx", "py", "rb", "pl", "php", "lua", "r", "exe", "dll", "so", "dylib", "jar", "app",
    "bin",
];

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct GithubSource {
    pub owner: String,
    pub repo: String,
    #[serde(rename = "ref")]
    pub branch: String,
    pub subdir: String,
}

impl GithubSource {
    pub fn validate(&self) -> Result<()> {
        for s in [&self.owner, &self.repo, &self.branch] {
            ensure!(
                s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                    && segment(s).is_ok(),
                "GITHUB_URL_INVALID"
            );
        }
        if !self.subdir.is_empty() {
            for s in self.subdir.split('/') {
                segment(s).context("GITHUB_URL_INVALID")?;
            }
        }
        Ok(())
    }
}

pub struct Session {
    source: GithubSource,
    repo_root: PathBuf,
    id: String,
    _dir: tempfile::TempDir,
    sources: Vec<(String, PathBuf)>,
}
pub type Staging = Mutex<Option<Session>>;

pub fn handle(
    root: &Path,
    cfg: &mut Config,
    staging: &Staging,
    ch: &str,
    a: &Value,
) -> Result<Value> {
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
    for (name, path) in &sources {
        let mut source = session.source.clone();
        source.subdir = path
            .strip_prefix(&session.repo_root)?
            .to_string_lossy()
            .replace('\\', "/");
        let hash = skills::digest(&skills::files(path)?);
        for id in &targets {
            if result["installed"]
                .as_array()
                .unwrap()
                .contains(&json!(format!("{id}:{name}")))
            {
                crate::updates::set_source(cfg, id, name, Some((source.clone(), hash.clone())));
            }
        }
    }
    if result["installed"] != json!([]) {
        cfg.save(root)?;
    }
    if result["conflicts"] == json!([]) {
        *lock = None;
    }
    Ok(result)
}

fn inspect(staging: &Staging, src: &Value) -> Result<Value> {
    let source: GithubSource = serde_json::from_value(src.clone())?;
    let (dir, repo_root) = download(&source, Duration::from_secs(60), || true)?;
    preview(staging, source, dir, repo_root)
}

pub(crate) fn download(
    source: &GithubSource,
    timeout: Duration,
    active: impl Fn() -> bool,
) -> Result<(tempfile::TempDir, PathBuf)> {
    source.validate()?;
    let GithubSource {
        owner,
        repo,
        branch,
        ..
    } = source;
    let dir = tempfile::tempdir()?;
    let file = dir.path().join("repo.zip");
    let url = format!("https://codeload.github.com/{owner}/{repo}/zip/{branch}");
    let agent = ureq::AgentBuilder::new()
        .tls_connector(Arc::new(native_tls::TlsConnector::new()?))
        .timeout(timeout)
        .build();
    let response = agent.get(&url).call().context("GITHUB_DOWNLOAD_FAILED")?;
    let mut reader = response.into_reader();
    let mut output = File::create(&file)?;
    let mut buf = vec![0; 128 * 1024];
    let mut total = 0;
    loop {
        ensure!(active(), "GITHUB_SESSION_EXPIRED");
        let n = reader.read(&mut buf).context("GITHUB_DOWNLOAD_FAILED")?;
        if n == 0 {
            break;
        }
        total += n;
        ensure!(total <= 100 << 20, "GITHUB_TOO_LARGE");
        output.write_all(&buf[..n])?;
    }
    drop(output);
    let unpack = dir.path().join("repo");
    extract(&file, &unpack, 256 << 20)?;
    let repo_root = dirs(&unpack)?
        .into_iter()
        .next()
        .context("GITHUB_NO_SKILLS")?;
    Ok((dir, repo_root))
}

pub(crate) fn preview(
    staging: &Staging,
    source: GithubSource,
    dir: tempfile::TempDir,
    repo_root: PathBuf,
) -> Result<Value> {
    source.validate()?;
    let GithubSource {
        owner,
        repo,
        branch,
        subdir: sub,
    } = &source;
    let base = repo_root.join(sub);
    let fallback = if sub.is_empty() {
        repo.as_str()
    } else {
        basename(&base)?
    };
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
        source,
        repo_root,
        sources,
    });
    Ok(result)
}
