//! A private bare repository, no checkout, hooks or execution of imported files.
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::{
    fs,
    io::{Read, Write},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
};

use git2::{Oid, Repository};
pub struct Repo(pub PathBuf, Option<String>, Repository);
fn parse(id: &str) -> Result<Oid> {
    Ok(Oid::from_str(oid(id)?)?)
}

pub fn profile(name: &str) -> Result<&str> {
    ensure!(
        !name.is_empty()
            && name.len() <= 84
            && name
                .chars()
                .all(|c| c.is_alphanumeric() || c == '_' || c == '-'),
        "方案名限中英文、数字、下划线和短横线，最多 84 字节。"
    );
    Ok(name)
}
pub fn oid(id: &str) -> Result<&str> {
    ensure!(
        id.len() == 40 && id.bytes().all(|b| b.is_ascii_hexdigit()),
        "版本标识无效。"
    );
    Ok(id)
}

fn hidden(program: &str) -> Command {
    let mut cmd = Command::new(program);
    cmd.creation_flags(0x08000000)
        .stdin(Stdio::null())
        .stderr(Stdio::piped())
        .stdout(Stdio::piped());
    cmd
}

// Read only the HTTPS proxy for GitHub. Keep global rewrites, hooks and
// unrelated credential helpers out of the managed repository.
fn proxy() -> Option<String> {
    let out = hidden("git")
        .args([
            "config",
            "--global",
            "--get-urlmatch",
            "http.proxy",
            "https://github.com",
        ])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8(out.stdout).ok()?.trim().to_owned()).filter(|p| !p.is_empty())
}
fn github_proxy(cmd: &mut Command) {
    if let Some(proxy) = proxy() {
        cmd.env("HTTPS_PROXY", proxy);
    }
}

pub fn environment() -> Value {
    let available = |program: &str, args: &[&str]| {
        hidden(program)
            .args(args)
            .output()
            .is_ok_and(|o| o.status.success())
    };
    let git = available("git", &["--version"]);
    json!({"git":git,"gh":available("gh",&["--version"]),"manager":git && available("git",&["credential-manager","--version"])})
}

pub fn setup(target: &str) -> Result<()> {
    let url = match target {
        "git" => "https://git-scm.com/download/win",
        "gh" => "https://cli.github.com/",
        "new" => "https://github.com/new",
        _ => anyhow::bail!("未知的配置入口。"),
    };
    Command::new("explorer.exe").arg(url).spawn()?;
    Ok(())
}

fn github(args: &[&str]) -> Result<String> {
    let mut cli = hidden("gh");
    github_proxy(&mut cli);
    let out = cli
        .env("GH_PROMPT_DISABLED", "1")
        .args(args)
        .output()
        .context("未找到 GitHub CLI，请安装 gh 后重试。")?;
    ensure!(
        out.status.success(),
        "无法访问 GitHub，请检查登录、仓库名和访问权限。"
    );
    Ok(String::from_utf8(out.stdout)?.trim().to_owned())
}

// GCM can authenticate without gh. Keep credentials inside the backend
// and restrict the API request to github.com without following redirects.
fn authenticated_get(endpoint: &str, token: &str) -> Result<Value> {
    let mut builder = ureq::AgentBuilder::new()
        .tls_connector(std::sync::Arc::new(native_tls::TlsConnector::new()?))
        .timeout(std::time::Duration::from_secs(20))
        .redirects(0);
    if let Some(url) = proxy() {
        builder = builder
            .proxy(ureq::Proxy::new(&url).map_err(|_| anyhow::anyhow!("Git 代理设置无效。"))?);
    }
    let response = builder
        .build()
        .get(&format!("https://api.github.com/{endpoint}"))
        .set("User-Agent", "Quill")
        .set("Authorization", &format!("Bearer {token}"))
        .call()
        .map_err(|_| anyhow::anyhow!("无法访问 GitHub，请检查登录、网络和仓库权限。"))?;
    ensure!(response.status() == 200, "无法核对 GitHub 账号或仓库。");
    let mut bytes = vec![];
    response
        .into_reader()
        .take(1 << 20)
        .read_to_end(&mut bytes)?;
    Ok(serde_json::from_slice(&bytes)?)
}

pub fn login(manager: bool) -> Result<()> {
    if manager {
        let mut cmd = hidden("git");
        github_proxy(&mut cmd);
        cmd.args(["credential-manager", "github", "login", "--browser"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .context("无法打开 Git 凭据管理器。")?;
        return Ok(());
    }
    // gh owns the interactive device flow and credentials. No tokens enter IPC.
    Command::new("gh")
        .args([
            "auth",
            "login",
            "--hostname",
            "github.com",
            "--web",
            "--git-protocol",
            "https",
        ])
        .creation_flags(0x00000010)
        .spawn()
        .context("无法打开授权窗口，请安装 GitHub CLI。")?;
    Ok(())
}

pub fn repository(input: &str) -> Result<&str> {
    let input = input.trim();
    let input = if let Some(url) = input.strip_prefix("https://github.com/") {
        let url = url.trim_end_matches('/');
        url.strip_suffix(".git").unwrap_or(url)
    } else {
        input
    };
    slug(input)
}

pub fn slug(input: &str) -> Result<&str> {
    let parts: Vec<_> = input.split('/').collect();
    ensure!(
        parts.len() == 2
            && parts.iter().all(|p| !p.is_empty()
                && p.len() <= 100
                && !p.starts_with('-')
                && !matches!(*p, "." | "..")
                && p.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))),
        "请填写 GitHub 的 所有者/仓库名。"
    );
    Ok(input)
}

impl Repo {
    pub fn authorize(&mut self, input: &str) -> Result<(String, String)> {
        let name = slug(input)?;
        let user = ["api", "--hostname", "github.com", "user", "--jq", ".login"];
        let api = ["api", "--hostname", "github.com", &format!("repos/{name}")];
        self.1 = None;
        let (login, data) = match github(&user) {
            Ok(login) => (login, serde_json::from_str::<Value>(&github(&api)?)?),
            Err(_) => {
                // Git for Windows may already be signed in even if gh isn't.
                let mut manager = hidden("git");
                manager
                    .args(["credential-manager", "get"])
                    .env("GCM_INTERACTIVE", "never")
                    .env("GIT_TERMINAL_PROMPT", "0");
                let out = run(manager, b"protocol=https\nhost=github.com\n\n")?;
                let credential = std::str::from_utf8(&out.stdout)?;
                let token = credential
                    .lines()
                    .find_map(|s| s.strip_prefix("password="))
                    .filter(|t| out.status.success() && !t.is_empty())
                    .context("请先使用 Git 凭据管理器或 GitHub CLI 登录。")?;
                let login = authenticated_get("user", token)?["login"]
                    .as_str()
                    .context("无法读取 GitHub 账号。")?
                    .to_owned();
                ensure!(
                    !login.is_empty()
                        && login
                            .bytes()
                            .all(|c| c.is_ascii_alphanumeric() || c == b'-'),
                    "GitHub 账号无效。"
                );
                let data = authenticated_get(&format!("repos/{name}"), token)?;
                self.1 = Some(login.clone());
                (login, data)
            }
        };
        Ok((login, verified_url(name, &data)?))
    }
}

fn verified_url(name: &str, info: &Value) -> Result<String> {
    ensure!(
        info["visibility"] == "private"
            && info["full_name"]
                .as_str()
                .is_some_and(|n| n.eq_ignore_ascii_case(name)),
        "请使用名称匹配的私有仓库。公开、内部及重定向的仓库均已拒绝。"
    );
    Ok(format!("https://github.com/{name}.git"))
}

fn command(repo: &Path) -> Command {
    let mut git = hidden("git");
    for (k, _) in std::env::vars_os() {
        if k.to_string_lossy().to_ascii_uppercase().starts_with("GIT_") {
            git.env_remove(k);
        }
    }
    git.env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "NUL")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env(
            "GIT_ALLOW_PROTOCOL",
            if cfg!(test) { "https:file" } else { "https" },
        )
        .env("GH_PROMPT_DISABLED", "1")
        .args([
            "-c",
            "core.hooksPath=NUL",
            "-c",
            "user.name=Quill",
            "-c",
            "user.email=quill@localhost",
            "-c",
            "credential.helper=",
            "-c",
            "credential.https://github.com.helper=!gh auth git-credential",
            "-c",
            "http.followRedirects=false",
            "-c",
            "fetch.fsckObjects=true",
        ])
        .arg("--git-dir")
        .arg(repo);
    git
}

fn run(mut cmd: Command, input: &[u8]) -> Result<Output> {
    if !input.is_empty() {
        cmd.stdin(Stdio::piped());
    }
    let mut child = cmd
        .spawn()
        .context("找不到 Git，请安装 Git for Windows 后重启 Quill。")?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(input)?;
    }
    Ok(child.wait_with_output()?)
}

impl Repo {
    pub fn open(root: &Path) -> Result<Self> {
        let path = root.join("skill-library.git");
        ensure!(!crate::skills::linked(&path), "版本库路径不允许使用链接。");
        let db = if path.join("HEAD").is_file() {
            Repository::open_bare(&path)
        } else {
            Repository::init_bare(&path)
        }
        .context("无法打开本地版本库，请检查数据目录和权限。")?;
        Ok(Self(path, None, db))
    }

    pub fn git(&self, args: &[&str], input: &[u8]) -> Result<String> {
        let mut cmd = command(&self.0);
        if matches!(args.first(), Some(&"push" | &"fetch" | &"ls-remote")) {
            github_proxy(&mut cmd);
        }
        if let Some(login) = &self.1 {
            cmd.env("GCM_INTERACTIVE", "never").args([
                "-c",
                "credential.https://github.com.helper=",
                "-c",
                "credential.https://github.com.helper=manager",
                "-c",
                &format!("credential.https://github.com.username={login}"),
            ]);
        }
        cmd.args(args);
        let out = run(cmd, input)?;
        ensure!(
            out.status.success(),
            "Git 操作失败，{}",
            String::from_utf8_lossy(&out.stderr)
                .chars()
                .take(500)
                .collect::<String>()
        );
        Ok(String::from_utf8(out.stdout)?.trim().to_owned())
    }

    pub fn head(&self, name: &str) -> Result<String> {
        let branch = format!("refs/heads/quill/{}", profile(name)?);
        match self.2.refname_to_id(&branch) {
            Ok(id) => Ok(id.to_string()),
            Err(e) if e.code() == git2::ErrorCode::NotFound => Ok(String::new()),
            Err(e) => Err(e.into()),
        }
    }

    pub fn history(&self, head: &str) -> Result<Vec<Value>> {
        let mut rows = vec![];
        if !head.is_empty() {
            let mut commit = self.2.find_commit(parse(head)?)?;
            for _ in 0..100 {
                let time = chrono::DateTime::from_timestamp(commit.time().seconds(), 0)
                    .context("版本时间无效。")?
                    .to_rfc3339();
                rows.push(json!({"id":commit.id().to_string(),"time":time,"message":commit.summary().unwrap_or("无版本说明")}));
                if commit.parent_count() == 0 {
                    break;
                }
                commit = commit.parent(0)?;
            }
        }
        Ok(rows)
    }

    pub fn read(&self, rev: &str, name: &str, limit: usize) -> Result<Vec<u8>> {
        let tree = self.2.find_commit(parse(rev)?)?.tree()?;
        let entry = tree.get_name(name).context("版本文件丢失。")?;
        let (size, kind) = self.2.odb()?.read_header(entry.id())?;
        ensure!(
            entry.filemode() == 0o100644 && kind == git2::ObjectType::Blob,
            "版本文件类型无效。"
        );
        ensure!(size <= limit, "版本文件过大。");
        let blob = self.2.find_blob(entry.id())?;
        ensure!(blob.size() == size, "版本文件损坏。");
        Ok(blob.content().to_vec())
    }

    pub fn commit(
        &self,
        name: &str,
        parent: &str,
        dir: &Path,
        reason: &str,
        reuse: &std::collections::BTreeSet<String>,
    ) -> Result<String> {
        let db = &self.2;
        let parent = if parent.is_empty() {
            None
        } else {
            Some(db.find_commit(parse(parent)?)?)
        };
        let mut tree = db.treebuilder(None)?;
        if !reuse.is_empty() {
            let source = parent.as_ref().context("没有上一个版本。")?.tree()?;
            for file in reuse {
                let item = source.get_name(file).context("已有的版本文件丢失。")?;
                ensure!(item.filemode() == 0o100644, "版本文件类型无效。");
                tree.insert(file.as_str(), item.id(), 0o100644)?;
            }
        }
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let file = entry
                .file_name()
                .into_string()
                .map_err(|_| anyhow::anyhow!("文件名无效"))?;
            tree.insert(file.as_str(), db.blob_path(&entry.path())?, 0o100644)?;
        }
        let snapshot = db.find_tree(tree.write()?)?;
        let author = git2::Signature::now("Quill", "quill@localhost")?;
        let parents: Vec<_> = parent.iter().collect();
        let id = db
            .commit(None, &author, &author, reason, &snapshot, &parents)?
            .to_string();
        let old = parent.map(|c| c.id().to_string()).unwrap_or_default();
        self.advance(name, &old, &id)?;
        Ok(id)
    }

    pub fn advance(&self, name: &str, previous: &str, next: &str) -> Result<()> {
        let branch = format!("refs/heads/quill/{}", profile(name)?);
        if previous.is_empty() {
            self.2.reference(&branch, parse(next)?, false, "Quill")?;
        } else {
            self.2
                .reference_matching(&branch, parse(next)?, true, parse(previous)?, "Quill")?;
        }
        Ok(())
    }

    pub fn inspect(&self, url: &str, name: &str, head: &str) -> Result<(Vec<String>, String)> {
        let refs = self.git(&["ls-remote", "--heads", url, "refs/heads/quill/*"], &[])?;
        let mut branches = vec![];
        let mut remote = String::new();
        for (id, branch) in refs
            .lines()
            .filter_map(|s| s.split_once("\trefs/heads/quill/"))
        {
            if profile(branch).is_ok() {
                branches.push(branch.to_owned());
                if branch == name {
                    remote = oid(id)?.to_owned();
                }
            }
        }
        // Fetch objects for ancestry checks only. Never move a profile on refresh.
        if !remote.is_empty()
            && !head.is_empty()
            && remote != head
            && !self.2.odb()?.exists(parse(&remote)?)
        {
            remote = self.fetch_head(url, name)?;
        }
        Ok((branches, remote))
    }

    pub fn relation(&self, head: &str, remote: &str) -> Result<&'static str> {
        if remote.is_empty() {
            return Ok(if head.is_empty() {
                "empty"
            } else {
                "unpublished"
            });
        }
        if head == remote {
            return Ok("synced");
        }
        if head.is_empty() {
            return Ok("behind");
        }
        if !self.2.odb()?.exists(parse(remote)?) {
            return Ok("unknown");
        }
        if self.can_advance(head, remote)? {
            return Ok("behind");
        }
        if self.can_advance(remote, head)? {
            return Ok("ahead");
        }
        Ok("diverged")
    }

    pub fn push(&self, url: &str, name: &str, head: &str) -> Result<()> {
        let spec = format!("{}:refs/heads/quill/{}", oid(head)?, profile(name)?);
        self.git(&["push", "--no-follow-tags", url, &spec], &[])
            .context(
                "推送失败。请检查权限和网络。远端有新版本时请先拉取，分叉时可复制为新方案。",
            )?;
        Ok(())
    }

    // Fetch to FETCH_HEAD only. The caller validates the manifest before advancing.
    pub fn fetch(&self, url: &str, name: &str, head: &str) -> Result<String> {
        let next = self.fetch_head(url, name)?;
        ensure!(
            self.can_advance(head, &next)?,
            "本地有未推送的版本或已分叉。请先推送，或选择保留本地副本后拉取。"
        );
        Ok(next)
    }

    pub fn fetch_head(&self, url: &str, name: &str) -> Result<String> {
        let branch = format!("refs/heads/quill/{}", profile(name)?);
        self.git(
            &[
                "fetch",
                "--no-tags",
                "--no-recurse-submodules",
                url,
                &branch,
            ],
            &[],
        )
        .context("拉取失败，请检查网络、权限和远端方案名称。")?;
        self.git(&["rev-parse", "--verify", "FETCH_HEAD^{commit}"], &[])
    }
    fn can_advance(&self, head: &str, next: &str) -> Result<bool> {
        Ok(head.is_empty()
            || head == next
            || self.2.graph_descendant_of(parse(next)?, parse(head)?)?)
    }
}

#[cfg(test)]
#[test]
fn require_exact_private_repository() {
    let ok = json!({"visibility":"private","full_name":"Example/Skills"});
    assert_eq!(
        verified_url("example/skills", &ok).unwrap(),
        "https://github.com/example/skills.git"
    );
    assert!(verified_url("other/skills", &ok).is_err());
    for mode in ["public", "internal", ""] {
        assert!(verified_url(
            "Example/Skills",
            &json!({"visibility":mode,"full_name":"Example/Skills"})
        )
        .is_err());
    }
}
