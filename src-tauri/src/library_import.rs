//! Read-only import. Stage independent copies and verify both legacy and Quill hashes.
//! Never execute repository code, look up Git remotes, or install during import.
use super::*;
use crate::marketplace::GithubSource;
use sha2::{Digest, Sha256};
use std::path::PathBuf;

const HOME_MARKER: &str = "__SKILL_USER_HOME__";

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(super) struct Origin {
    client: String,
    linked_to: Option<String>,
    commit: Option<String>,
    version: Option<String>,
    pub(super) templates: Vec<String>,
}

fn checked(dir: &Path, name: &str) -> Result<PathBuf> {
    validate_dir(name)?;
    skills::child(dir, name)
}

fn optional(dir: &Path, name: &str) -> Result<Value> {
    let path = checked(dir, name)?;
    if !path.try_exists()? {
        return Ok(Value::Null);
    }
    ensure!(
        path.is_file() && path.metadata()?.len() <= 4 << 20,
        "清单文件过大或无效。"
    );
    serde_json::from_slice(&fs::read(&path)?).with_context(|| format!("无法读取 {name}"))
}

fn client_id(cfg: &Config, client: &str) -> String {
    // An existing custom installation path takes priority over a conventional ID.
    let suffix = format!(".{client}/skills");
    if let Some(f) = cfg.active_frameworks().find(|f| f.path.ends_with(&suffix)) {
        return f.id.clone();
    }
    match client {
        "agents" => "codex",
        "codex" => "codex-local",
        "claude" => "claude-code",
        other => other,
    }
    .to_owned()
}

fn plain_files(dir: &Path) -> Result<Vec<(String, PathBuf)>> {
    let mut files = vec![];
    let mut total = 0u64;
    let mut iter = WalkDir::new(dir).follow_root_links(false).into_iter();
    while let Some(item) = iter.next() {
        let item = item?;
        ensure!(!skills::linked(item.path()), "不允许链接。");
        if item.depth() == 0 {
            continue;
        }
        let name = item.file_name().to_str().context("文件名无效")?;
        if name.eq_ignore_ascii_case(".git") || matches!(name, "node_modules" | "__pycache__") {
            if item.file_type().is_dir() {
                iter.skip_current_dir();
            }
            continue;
        }
        validate_dir(name)?;
        if item.file_type().is_dir() {
            continue;
        }
        ensure!(item.file_type().is_file(), "只支持普通文件。");
        if name.ends_with(".pyc") {
            continue;
        }
        total += item.metadata()?.len();
        ensure!(
            total <= LIMIT && files.len() < zip_extract::MAX_ENTRIES,
            "单个 Skill 超出限制。"
        );
        let relative = item
            .path()
            .strip_prefix(dir)?
            .to_str()
            .context("路径无效")?
            .replace('\\', "/");
        files.push((relative, item.into_path()));
    }
    files.sort();
    Ok(files)
}

fn copy_source(src: &Path, dst: &Path) -> Result<()> {
    for (file, path) in plain_files(src)? {
        let dest = dst.join(file);
        fs::create_dir_all(dest.parent().context("无效文件名")?)?;
        fs::copy(path, dest)?;
    }
    Ok(())
}

pub(super) fn legacy_digest(dir: &Path) -> Result<(String, Vec<String>)> {
    let mut sum = Sha256::new();
    let mut templates = vec![];
    for (file, path) in plain_files(dir)? {
        let mut data = fs::read(path)?;
        if !data.contains(&0) {
            if data
                .windows(HOME_MARKER.len())
                .any(|s| s == HOME_MARKER.as_bytes())
            {
                templates.push(file.clone());
            }
            let mut w = 0;
            for i in 0..data.len() {
                if data[i] != b'\r' || data.get(i + 1) != Some(&b'\n') {
                    data[w] = data[i];
                    w += 1;
                }
            }
            data.truncate(w);
        }
        sum.update(file.as_bytes());
        sum.update([0]);
        sum.update(Sha256::digest(&data));
    }
    Ok((format!("{:x}", sum.finalize()), templates))
}

// Only substitute explicitly recorded text templates. No arbitrary variable expansion.
pub(super) fn translate(dir: &Path, templates: &[String], render: bool) -> Result<()> {
    if templates.is_empty() {
        return Ok(());
    }
    let home = std::env::var("USERPROFILE")?.replace('\\', "/");
    ensure!(!home.is_empty(), "无法获取用户主目录。");
    for relative in templates {
        let mut path = dir.to_path_buf();
        for part in relative.split('/') {
            path = checked(&path, part)?;
        }
        if !render && !path.try_exists()? {
            continue;
        }
        let data = fs::read_to_string(&path)?;
        let output = if render {
            data.replace(HOME_MARKER, &home)
        } else {
            data.replace(&home, HOME_MARKER)
        };
        if output != data {
            fs::write(&path, output)?;
        }
    }
    Ok(())
}

fn binding(
    row: &Value,
    suites: &Value,
    upstream: &Value,
    name: &str,
    client: &str,
    id: &str,
    hash: &str,
) -> Result<Option<updates::Binding>> {
    let spec = if upstream.is_null() {
        &row["upstream"]
    } else {
        upstream
    };
    let (slug, path) = if let Some(suite) = row["suite"].as_str() {
        let s = &suites[suite];
        (
            text(&s["source"])?,
            format!("{}/{}", text(&s["folder"])?.trim_end_matches('/'), name),
        )
    } else if let Some(repo) = spec["repo"].as_str() {
        (
            repo,
            spec["path"]
                .as_str()
                .unwrap_or("")
                .replace("{client}", client),
        )
    } else if let (Some(repo), Some(path)) = (row["source"].as_str(), row["folder"].as_str()) {
        (repo, path.replace("{client}", client))
    } else {
        return Ok(None);
    };
    let (owner, repo) = git::slug(slug)?.split_once('/').context("来源无效")?;
    let source = GithubSource {
        owner: owner.into(),
        repo: repo.into(),
        branch: spec["ref"].as_str().unwrap_or("HEAD").into(),
        subdir: path,
    };
    source.validate()?;
    Ok(Some(updates::Binding {
        framework_id: id.into(),
        dir_name: name.into(),
        source,
        baseline: hash.into(),
    }))
}

struct Prepared {
    hash: String,
    fingerprint: String,
    templates: Vec<String>,
}
fn prepare(folder: &Path, stage: &Path, remaining: &mut u64) -> Result<Prepared> {
    let hash = hash(folder)?;
    skills::read(folder)?;
    let (fingerprint, templates) = legacy_digest(folder)?;
    let file = stage.join(format!("{hash}.zip"));
    if !file.exists() {
        pack(folder, &file)?;
        let check = tempfile::tempdir()?;
        unpack(&file, &check.path().join("verify"), &hash, remaining)?;
    }
    Ok(Prepared {
        hash,
        fingerprint,
        templates,
    })
}

pub(super) struct Plan {
    stage: tempfile::TempDir,
    entries: Entries,
    groups: BTreeMap<String, BTreeSet<String>>,
    warnings: Vec<String>,
}
impl Plan {
    fn insert(&mut self, e: Entry, groups: &[String]) -> Result<()> {
        let k = e.key();
        ensure!(
            self.entries.len() < 4096
                && !self.entries.keys().any(|key| key.eq_ignore_ascii_case(&k)),
            "重复或过多的安装项 {k}"
        );
        self.entries.insert(k.clone(), e);
        for group in groups {
            self.groups
                .entry(group.clone())
                .or_default()
                .insert(k.clone());
        }
        Ok(())
    }

    fn token(&self) -> Result<String> {
        Ok(format!(
            "{:x}",
            Sha256::digest(serde_json::to_vec(&(
                &self.entries,
                &self.groups,
                &self.warnings
            ))?)
        ))
    }

    pub(super) fn preview(&self) -> Result<Value> {
        Ok(
            json!({"token":self.token()?,"entries":self.entries,"groups":self.groups,"warnings":self.warnings}),
        )
    }

    pub(super) fn commit(
        self,
        repo: &Repo,
        root: &Path,
        settings: &mut Settings,
        a: &Value,
    ) -> Result<usize> {
        ensure!(
            text(&a["token"])? == self.token()?,
            "仓库内容已变化，请重新预览。"
        );
        let name = git::profile(text(&a["name"])?.trim())?;
        ensure!(
            !settings
                .profiles
                .keys()
                .any(|n| n.to_lowercase() == name.to_lowercase())
                && repo.head(name)?.is_empty(),
            "已有同名方案，请换一个名称。"
        );
        let selected: BTreeSet<String> = serde_json::from_value(a["keys"].clone())?;
        let entries: Entries = self
            .entries
            .into_iter()
            .filter(|(k, _)| selected.contains(k))
            .collect();
        ensure!(
            !entries.is_empty() && selected.len() == entries.len(),
            "请选择有效的导入项。"
        );
        let save = tempfile::tempdir()?;
        for item in entries.values() {
            let target = save.path().join(item.filename());
            if !target.exists() {
                fs::rename(self.stage.path().join(item.filename()), target)?;
            }
        }
        let count = entries.len();
        let bytes = serde_json::to_vec_pretty(&Manifest {
            format: "quill-skills-v1".into(),
            entries,
        })?;
        ensure!(bytes.len() <= 4 << 20, "版本清单过大。");
        fs::write(save.path().join(INDEX), bytes)?;
        repo.commit(
            name,
            "",
            save.path(),
            "导入已有 Skill 仓库",
            &BTreeSet::new(),
        )?;
        settings.profiles.insert(name.into(), Profile::default());
        settings.save(root)?;
        Ok(count)
    }
}

pub(super) fn scan(root: &Path, cfg: &Config, personal: &str) -> Result<Plan> {
    ensure!(
        root.is_absolute() && root.is_dir() && !skills::linked(root),
        "请选择实际的本地仓库目录。"
    );
    validate_dir(personal)?;
    let manifests = checked(root, "manifests")?;
    let mut registry = optional(&manifests, "external.json")?;
    let profiles = optional(&manifests, "profiles.json")?;
    let upstreams = optional(&manifests, "upstreams.json")?;
    let bundles = checked(root, "bundles")?;
    let mut plan = Plan {
        stage: tempfile::tempdir()?,
        entries: Entries::new(),
        groups: BTreeMap::new(),
        warnings: vec![],
    };
    let mut remaining = TOTAL;
    if let Some(groups) = profiles.as_object() {
        for (name, items) in groups {
            if items
                .as_array()
                .is_some_and(|v| v.contains(&json!("@aligned")))
            {
                plan.warnings.push(format!("组合 {name} 只选择清单中有 previous 的记录。若旧安装脚本另有补充，请按需勾选。全选不受影响。"));
            }
        }
    }
    if !registry.is_null() {
        ensure!(
            registry["format"] == 2 && registry["skills"].is_object(),
            "不支持此版本的仓库清单。"
        );
        let auto = checked(&manifests, "auto")?;
        if auto.exists() {
            for item in fs::read_dir(&auto)? {
                let path = item?.path();
                if path.extension().and_then(|s| s.to_str()) != Some("json") {
                    continue;
                }
                let name = path
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .context("清单文件名无效")?;
                ensure!(registry["skills"][name].is_null(), "重复记录 {name}");
                registry["skills"][name] = optional(&auto, skills::basename(&path)?)?;
            }
        }
        let mut cache = BTreeMap::<String, Prepared>::new();
        for (name, row) in registry["skills"].as_object().unwrap() {
            validate_dir(name)?;
            let installs = row["installs"]
                .as_object()
                .with_context(|| format!("{name} 缺少安装清单"))?;
            ensure!(!installs.is_empty(), "空安装记录 {name}");
            for (client, expected) in installs {
                validate_dir(client)?;
                let id = client_id(cfg, client);
                let parent = row["links"][client].as_str();
                if let Some(link) = parent {
                    ensure!(
                        client != link
                            && installs.get(link) == Some(expected)
                            && row["links"][link].is_null(),
                        "共享关系无效 {name}"
                    );
                }
                let prepared = if row["git"] == true {
                    let pin = text(&row["commit"])?;
                    git::oid(pin)?;
                    let local = cfg
                        .fw(&id)
                        .ok()
                        .map(|f| checked(&f.path, name))
                        .transpose()?;
                    let Some(src) = local.filter(|p| p.join("SKILL.md").is_file()) else {
                        plan.warnings
                            .push(format!("{client}/{name} 没有本机固定版本，已跳过。"));
                        continue;
                    };
                    let temp = tempfile::tempdir()?;
                    let folder = temp.path().join("source");
                    copy_source(&src, &folder)?;
                    cache.entry(format!("git:{id}:{name}")).or_insert(prepare(
                        &folder,
                        plan.stage.path(),
                        &mut remaining,
                    )?)
                } else {
                    let bundle = if row["bundles"].is_object() {
                        &row["bundles"][client]
                    } else {
                        &row["bundle"]
                    };
                    let file = text(&bundle["file"])?;
                    ensure!(file.ends_with(".zip"), "快照名称无效 {file}");
                    let path = checked(&bundles, file)?;
                    let key = format!("{file}:{}", text(&bundle["sha256"])?);
                    if !cache.contains_key(&key) {
                        ensure!(path.metadata()?.len() <= PACK as u64, "快照过大 {file}");
                        let bytes = fs::read(&path)?;
                        ensure!(
                            format!("{:x}", Sha256::digest(&bytes)) == bundle["sha256"],
                            "快照校验失败 {file}"
                        );
                        let temp = tempfile::tempdir()?;
                        let zip = temp.path().join("source.zip");
                        fs::write(&zip, bytes)?;
                        let folder = temp.path().join("content");
                        zip_extract::extract(&zip, &folder, LIMIT.min(remaining))?;
                        cache.insert(
                            key.clone(),
                            prepare(&folder, plan.stage.path(), &mut remaining)
                                .with_context(|| format!("无法验证快照 {file}"))?,
                        );
                    }
                    &cache[&key]
                };
                ensure!(
                    *expected == prepared.fingerprint,
                    "内容指纹不匹配 {client}/{name}"
                );
                let suite = row["suite"].as_str().unwrap_or("");
                let mut groups = vec![];
                if let Some(list) = profiles.as_object() {
                    for (group, items) in list {
                        if items.as_array().is_some_and(|items| {
                            items.iter().any(|x| {
                                x == name
                                    || (x == "@external" && suite.is_empty())
                                    || (!suite.is_empty() && *x == format!("@{suite}"))
                                    || (x == "@aligned" && row["previous"].is_object())
                            })
                        }) {
                            groups.push(group.clone());
                        }
                    }
                }
                let origin = Origin {
                    client: client.clone(),
                    linked_to: parent.map(str::to_owned),
                    commit: row["commit"]
                        .as_str()
                        .or_else(|| registry["suites"][suite]["commit"].as_str())
                        .map(str::to_owned),
                    version: row["clientVersions"][client]
                        .as_str()
                        .or_else(|| row["version"].as_str())
                        .map(str::to_owned),
                    templates: prepared.templates.clone(),
                };
                let e = Entry {
                    framework_id: id.clone(),
                    dir_name: name.clone(),
                    hash: prepared.hash.clone(),
                    binding: binding(
                        row,
                        &registry["suites"],
                        &upstreams[name],
                        name,
                        client,
                        &id,
                        &prepared.hash,
                    )?,
                    origin: Some(origin),
                };
                plan.insert(e, &groups)?;
            }
        }
    }
    let skills = checked(root, "skills")?;
    let base = if skills.is_dir() {
        skills
    } else {
        root.to_path_buf()
    };
    let folders = if base.join("SKILL.md").is_file() {
        vec![base]
    } else {
        skills::dirs(&base)?
    };
    for folder in folders {
        if !folder.join("SKILL.md").is_file() {
            continue;
        }
        let name = skills::basename(&folder)?;
        validate_dir(name)?;
        let temp = tempfile::tempdir()?;
        let source = temp.path().join("content");
        copy_source(&folder, &source)?;
        let item = prepare(&source, plan.stage.path(), &mut remaining)?;
        let groups = profiles
            .as_object()
            .into_iter()
            .flatten()
            .filter_map(|(n, v)| {
                v.as_array()
                    .filter(|a| a.contains(&json!(name)))
                    .map(|_| n.clone())
            })
            .collect::<Vec<_>>();
        let origin = Origin {
            client: personal.into(),
            linked_to: None,
            commit: None,
            version: None,
            templates: item.templates,
        };
        plan.insert(
            Entry {
                framework_id: personal.into(),
                dir_name: name.into(),
                hash: item.hash,
                binding: None,
                origin: Some(origin),
            },
            &groups,
        )?;
    }
    ensure!(
        !plan.entries.is_empty(),
        "没有找到可导入的 SKILL.md 或快照。"
    );
    plan.warnings.sort();
    Ok(plan)
}
