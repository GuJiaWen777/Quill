#[path = "library_import.rs"]
mod import;
#[cfg(test)]
#[path = "library_tests.rs"]
mod tests;

use crate::{
    data::{self, text, Config},
    library_git::{self as git, Repo},
    skills, updates, zip_extract, State,
};
use anyhow::{bail, ensure, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{self, Read},
    path::Path,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};
use walkdir::WalkDir;
use zip::{write::SimpleFileOptions, ZipWriter};

const INDEX: &str = "quill.json";
const LIMIT: u64 = 256 << 20;
const TOTAL: u64 = 1024 << 20;
const PACK: usize = 95 << 20;

#[derive(Default, Serialize, Deserialize)]
struct Profile {
    remote: String,
    #[serde(default)]
    account: String,
    #[serde(default)]
    checked_at: String,
    #[serde(default)]
    remote_head: String,
    auto: bool,
    excluded: BTreeSet<String>,
    #[serde(default)]
    error: String,
}
impl Profile {
    fn checked(&mut self, id: &str) {
        self.checked_at = chrono::Utc::now().to_rfc3339();
        self.remote_head = id.to_owned();
    }
    fn sync(&self, repo: &Repo, head: &str) -> &'static str {
        if self.remote.is_empty() {
            "offline"
        } else if self.checked_at.is_empty() {
            "unknown"
        } else {
            repo.relation(head, &self.remote_head).unwrap_or("unknown")
        }
    }
}
#[derive(Serialize, Deserialize)]
struct Settings {
    active: String,
    profiles: BTreeMap<String, Profile>,
}
impl Settings {
    fn load(root: &Path) -> Result<Self> {
        let file = root.join("library.json");
        if !file.exists() {
            return Ok(Self {
                active: "默认".into(),
                profiles: BTreeMap::from([("默认".into(), Profile::default())]),
            });
        }
        let s: Self = serde_json::from_slice(&fs::read(file)?)?;
        ensure!(s.profiles.contains_key(&s.active), "当前方案不存在。");
        git::profile(&s.active)?;
        Ok(s)
    }
    fn current(&mut self) -> &mut Profile {
        self.profiles.get_mut(&self.active).unwrap()
    }
    fn save(&self, root: &Path) -> Result<()> {
        data::write(
            &root.join("library.json"),
            &serde_json::to_vec_pretty(self)?,
        )
    }
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Entry {
    framework_id: String,
    dir_name: String,
    hash: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    binding: Option<updates::Binding>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    origin: Option<import::Origin>,
}
impl Entry {
    fn key(&self) -> String {
        format!("{}:{}", self.framework_id, self.dir_name)
    }
    fn filename(&self) -> String {
        format!("{}.zip", self.hash)
    }
}
type Entries = BTreeMap<String, Entry>;
#[derive(Serialize, Deserialize)]
struct Manifest {
    format: String,
    entries: Entries,
}

fn validate_dir(s: &str) -> Result<()> {
    skills::segment(s)?;
    let stem = s
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_lowercase();
    ensure!(
        !matches!(
            stem.as_str(),
            "con" | "prn" | "nul" | "aux" | "conin$" | "conout$"
        ) && !((stem.starts_with("com") || stem.starts_with("lpt"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit())
            && !s.eq_ignore_ascii_case(".git")
            && !s.chars().any(char::is_control),
        "版本中含有无效路径。"
    );
    Ok(())
}

fn manifest(repo: &Repo, id: &str) -> Result<Entries> {
    if id.is_empty() {
        return Ok(Entries::new());
    }
    let m: Manifest = serde_json::from_slice(&repo.read(id, INDEX, 4 << 20)?)
        .context("无法读取 Quill 版本清单。")?;
    ensure!(
        m.format == "quill-skills-v1" && m.entries.len() <= 4096,
        "版本格式不支持。"
    );
    let mut names = BTreeSet::new();
    for (key, e) in &m.entries {
        validate_dir(&e.framework_id)?;
        validate_dir(&e.dir_name)?;
        ensure!(
            *key == e.key()
                && names.insert(key.to_lowercase())
                && e.hash.len() == 64
                && e.hash.bytes().all(|b| b.is_ascii_hexdigit()),
            "版本清单无效。"
        );
        if let Some(b) = &e.binding {
            b.source.validate()?;
            ensure!(
                b.framework_id == e.framework_id
                    && b.dir_name == e.dir_name
                    && b.baseline.len() == 64,
                "版本来源无效。"
            );
        }
    }
    Ok(m.entries)
}

fn hash(dir: &Path) -> Result<String> {
    ensure!(
        !skills::linked(dir) && dir.join("SKILL.md").is_file(),
        "链接或缺少 SKILL.md"
    );
    let files = skills::scan(dir, true)?;
    ensure!(files.len() <= zip_extract::MAX_ENTRIES, "文件太多");
    for name in files.keys() {
        let base = name
            .rsplit(['/', '\\'])
            .next()
            .unwrap_or("")
            .to_ascii_lowercase();
        ensure!(
            !(base == ".env"
                || base.starts_with(".env.")
                || base == ".npmrc"
                || base == "id_rsa"
                || base == "id_ed25519"
                || base.ends_with(".pem")
                || base.ends_with(".key")
                || base.ends_with(".pfx")),
            "含可能敏感的配置或密钥文件，已跳过"
        );
    }
    Ok(skills::digest(&files))
}

fn inventory(cfg: &Config) -> Result<(Entries, Vec<Value>)> {
    let mut live = Entries::new();
    let mut skipped = vec![];
    for fw in cfg.active_frameworks() {
        if !fw.path.is_dir() {
            continue;
        }
        for item in fs::read_dir(&fw.path)? {
            let dir = item?.path();
            if !dir.join("SKILL.md").is_file() {
                continue;
            }
            let name = skills::basename(&dir)?;
            let key = format!("{}:{name}", fw.id);
            let result = validate_dir(name).and_then(|_| hash(&dir));
            match result {
                Ok(hash) => {
                    let binding = cfg
                        .skill_sources
                        .iter()
                        .find(|b| b.framework_id == fw.id && b.dir_name == name)
                        .cloned();
                    live.insert(
                        key,
                        Entry {
                            framework_id: fw.id.clone(),
                            dir_name: name.into(),
                            hash,
                            binding,
                            origin: None,
                        },
                    );
                }
                Err(e) => skipped.push(json!({"key":key,"error":e.to_string()})),
            }
        }
    }
    Ok((live, skipped))
}

fn pack(dir: &Path, target: &Path) -> Result<()> {
    let mut zip = ZipWriter::new(io::BufWriter::new(fs::File::create_new(target)?));
    let opts = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let mut remaining = LIMIT;
    for item in WalkDir::new(dir).sort_by_file_name() {
        let f = item?;
        ensure!(!skills::linked(f.path()), "UPDATE_PROTECTED");
        if f.file_type().is_dir() {
            continue;
        }
        ensure!(f.file_type().is_file(), "不支持特殊文件。");
        let path = f
            .path()
            .strip_prefix(dir)?
            .to_str()
            .context("无效文件名")?
            .replace('\\', "/");
        for part in path.split('/') {
            validate_dir(part)?;
        }
        zip.start_file(path, opts)?;
        let n = io::copy(&mut fs::File::open(f.path())?.take(remaining + 1), &mut zip)?;
        remaining = remaining
            .checked_sub(n)
            .context("单个 Skill 超过 256 MiB。")?;
    }
    io::Write::flush(&mut zip.finish()?)?;
    ensure!(
        target.metadata()?.len() <= PACK as u64,
        "单个 Skill 压缩后超过 95 MiB。"
    );
    Ok(())
}

fn unpack(path: &Path, out: &Path, expected: &str, remaining: &mut u64) -> Result<()> {
    zip_extract::extract(path, out, LIMIT.min(*remaining))?;
    ensure!(hash(out)? == expected, "文件校验未通过，请重新保存或拉取。");
    skills::read(out)?;
    for f in WalkDir::new(out) {
        let f = f?;
        if f.file_type().is_file() {
            *remaining = remaining
                .checked_sub(f.metadata()?.len())
                .context("单次恢复超过 1 GiB。")?;
        }
    }
    Ok(())
}

fn save(
    repo: &Repo,
    cfg: &Config,
    settings: &mut Settings,
    keys: Option<BTreeSet<String>>,
    message: &str,
) -> Result<bool> {
    save_scope(repo, cfg, settings, keys, message, None)
}

fn save_scope(
    repo: &Repo,
    cfg: &Config,
    settings: &mut Settings,
    keys: Option<BTreeSet<String>>,
    message: &str,
    updates: Option<BTreeMap<String, String>>,
) -> Result<bool> {
    let name = settings.active.clone();
    let head = repo.head(&name)?;
    let previous = manifest(repo, &head)?;
    let (mut live, _) = inventory(cfg)?;
    // A follow-up save must preserve all unrelated entries at their last saved version.
    if let Some(changes) = &updates {
        ensure!(!changes.is_empty(), "没有可保存的更新。");
        for (key, expected) in changes {
            let item = live
                .get(key)
                .context("更新项已移除或不可收录，请在版本库中检查。")?;
            ensure!(
                item.hash == *expected
                    && item
                        .binding
                        .as_ref()
                        .is_some_and(|b| b.baseline == *expected),
                "更新后的文件或来源已变化，请在版本库中复核。"
            );
        }
        live.retain(|key, _| changes.contains_key(key));
    }
    let automatic = keys.is_none();
    let profile = settings.current();
    let selected = keys.unwrap_or_else(|| {
        previous
            .keys()
            .chain(live.keys())
            .filter(|k| updates.is_some() || !profile.excluded.contains(*k))
            .cloned()
            .collect()
    });
    ensure!(selected.len() <= 4096, "一个方案最多管理 4096 个副本。");
    let mut next = Entries::new();
    let normalized = tempfile::tempdir()?;
    let mut prepared = BTreeMap::new();
    for key in &selected {
        let e = live
            .get(key)
            .or_else(|| previous.get(key))
            .context("副本已变化，请刷新后重试。")?;
        let mut current = e.clone();
        if let Some(old) = previous.get(key).filter(|_| live.contains_key(key)) {
            current.origin = old.origin.clone();
            if let Some(origin) = &old.origin {
                if !origin.templates.is_empty() {
                    let dir = skills::child(&cfg.fw(&e.framework_id)?.path, &e.dir_name)?;
                    let temp = normalized.path().join(prepared.len().to_string());
                    skills::copy_tree(&dir, &temp)?;
                    import::translate(&temp, &origin.templates, false)?;
                    current.hash = hash(&temp)?;
                    if let Some(b) = &mut current.binding {
                        if b.baseline == e.hash {
                            b.baseline = current.hash.clone();
                        }
                    }
                    prepared.insert(key.clone(), temp);
                }
            }
            if old.origin.is_some() && current.hash == old.hash && current.binding.is_none() {
                current.binding = old.binding.clone();
            }
        }
        next.insert(key.clone(), current);
    }
    if updates.is_some() {
        profile.excluded.retain(|k| !live.contains_key(k));
    }
    if !automatic {
        ensure!(!selected.is_empty(), "请至少选择一个副本。");
        profile.excluded.extend(
            live.keys()
                .chain(previous.keys())
                .filter(|k| !selected.contains(*k))
                .cloned(),
        );
        profile.excluded.retain(|k| !selected.contains(k));
    }
    if previous == next {
        return Ok(false);
    }
    let temp = tempfile::tempdir()?;
    let mut remaining = TOTAL;
    let known: BTreeSet<_> = previous.values().map(Entry::filename).collect();
    let mut reuse = BTreeSet::new();
    for (key, e) in &next {
        if known.contains(&e.filename()) {
            reuse.insert(e.filename());
            continue;
        }
        let path = temp.path().join(e.filename());
        if path.exists() {
            continue;
        }
        if let Some(local) = live.get(key) {
            let dir = skills::child(&cfg.fw(&local.framework_id)?.path, &local.dir_name)?;
            pack(prepared.get(key).unwrap_or(&dir), &path)?;
        } else {
            fs::write(&path, repo.read(&head, &e.filename(), PACK)?)?;
        }
        // Verify what will be committed, including edits made while compressing.
        let check = tempfile::tempdir()?;
        unpack(&path, &check.path().join("skill"), &e.hash, &mut remaining)?;
    }
    let bytes = serde_json::to_vec_pretty(&Manifest {
        format: "quill-skills-v1".into(),
        entries: next,
    })?;
    ensure!(bytes.len() <= 4 << 20, "版本清单过大。");
    fs::write(temp.path().join(INDEX), bytes)?;
    let message = message.trim();
    ensure!(
        message.len() <= 320 && !message.chars().any(char::is_control),
        "版本说明过长或包含控制字符。"
    );
    let reason = if message.is_empty() {
        "保存 Skill 方案"
    } else {
        message
    };
    repo.commit(&name, &head, temp.path(), reason, &reuse)?;
    Ok(true)
}

// The stored hash represents the portable template. Compare its rendered
// version in the UI but keep the original Git manifest and restore guard intact.
fn display_entries(repo: &Repo, id: &str, mut entries: Entries, live: &Entries) -> Result<Entries> {
    let mut remaining = TOTAL;
    for (key, e) in &mut entries {
        if !live.contains_key(key) {
            continue;
        }
        let Some(origin) = &e.origin else { continue };
        if origin.templates.is_empty() {
            continue;
        }
        let temp = tempfile::tempdir()?;
        let pack = temp.path().join("view.zip");
        fs::write(&pack, repo.read(id, &e.filename(), PACK)?)?;
        let out = temp.path().join("source");
        unpack(&pack, &out, &e.hash, &mut remaining)?;
        render(e, &out)?;
    }
    Ok(entries)
}
fn render(entry: &mut Entry, dir: &Path) -> Result<()> {
    if let Some(origin) = &entry.origin {
        import::translate(dir, &origin.templates, true)?;
        let rendered = hash(dir)?;
        if let Some(b) = &mut entry.binding {
            if b.baseline == entry.hash {
                b.baseline = rendered.clone();
            }
        }
        entry.hash = rendered;
    }
    Ok(())
}

fn status(
    repo: &Repo,
    cfg: &Config,
    s: &Settings,
    info: &str,
    preview: Option<(&str, Entries)>,
) -> Result<Value> {
    let head = repo.head(&s.active)?;
    let saved = manifest(repo, &head)?;
    let (live, blocked) = inventory(cfg)?;
    let saved = display_entries(repo, &head, saved, &live)?;
    let preview = match preview {
        Some((id, entries)) => Some(display_entries(repo, id, entries, &live)?),
        None => None,
    };
    let p = &s.profiles[&s.active];
    Ok(
        json!({"path":repo.0,"active":s.active,"profiles":s.profiles.keys().collect::<Vec<_>>(),
        "account":p.account,"checkedAt":p.checked_at,"sync":p.sync(repo,&head),
        "auto":p.auto,"error":p.error,"remote":p.remote,"history":repo.history(&head)?,
        "live":live,"saved":saved,"blocked":blocked,"message":info,"preview":preview}),
    )
}

fn revision(repo: &Repo, head: &str, id: &str) -> Result<Entries> {
    ensure!(
        !id.is_empty() && repo.history(head)?.iter().any(|v| v["id"] == id),
        "版本已变化，请刷新。"
    );
    manifest(repo, id)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Target {
    key: String,
    framework_id: String,
    expected: Option<String>,
}

fn restore(
    root: &Path,
    cfg: &mut Config,
    repo: &Repo,
    head: &str,
    id: &str,
    targets: Vec<Target>,
) -> Result<Value> {
    let entries = revision(repo, head, id)?;
    ensure!(
        !targets.is_empty() && targets.len() <= entries.len(),
        "请先选择要恢复的副本。"
    );
    let temp = tempfile::tempdir()?;
    let mut remaining = TOTAL;
    let mut destinations = BTreeSet::new();
    let mut work = vec![];
    // Decode and verify the full selection before touching an installed file.
    for t in targets {
        let e = entries.get(&t.key).context("版本里没有这个副本。")?;
        let fw = cfg.fw(&t.framework_id)?;
        let dest = skills::child(&fw.path, &e.dir_name)?;
        let path = if fw.path.exists() {
            fw.path.canonicalize()?.join(&e.dir_name)
        } else {
            dest.clone()
        };
        ensure!(
            destinations.insert(path.to_string_lossy().to_lowercase()),
            "多个副本映射到同一目录。"
        );
        let out = temp.path().join(&e.hash);
        if !out.exists() {
            let pack = temp.path().join(e.filename());
            fs::write(&pack, repo.read(id, &e.filename(), PACK)?)?;
            unpack(&pack, &out, &e.hash, &mut remaining)?;
        }
        let mut applied = e.clone();
        let mut source = out;
        if let Some(origin) = &e.origin {
            if !origin.templates.is_empty() {
                let rendered = temp.path().join(format!("render-{}", work.len()));
                skills::copy_tree(&source, &rendered)?;
                render(&mut applied, &rendered)?;
                source = rendered;
            }
        }
        work.push((t, applied, dest, source));
    }
    let mut installed = vec![];
    let mut failed = vec![];
    for (t, e, dest, source) in work {
        let mut apply = || -> Result<()> {
            let fw = cfg.fw(&t.framework_id)?;
            let dir = skills::child(&fw.path, &e.dir_name)?;
            ensure!(dir == dest, "UPDATE_STALE");
            if let Some(old) = &t.expected {
                ensure!(hash(&dest)? == *old, "UPDATE_STALE");
                skills::archive_copy(cfg, fw, &e.dir_name, &dest)?;
            } else {
                ensure!(!dest.exists(), "TARGET_EXISTS");
            }
            let mut next = cfg.clone();
            updates::set_source(
                &mut next,
                &t.framework_id,
                &e.dir_name,
                e.binding
                    .as_ref()
                    .map(|b| (b.source.clone(), b.baseline.clone())),
            );
            skills::replace_checked(&source, &dest, t.expected.is_some(), false, |prev, new| {
                if let Some(old) = &t.expected {
                    ensure!(hash(prev)? == *old, "UPDATE_STALE");
                }
                ensure!(hash(new)? == e.hash, "UPDATE_STALE");
                if next.skill_sources != cfg.skill_sources {
                    next.save(root)?;
                }
                Ok(())
            })?;
            *cfg = next;
            Ok(())
        };
        match apply() {
            Ok(()) => installed.push(format!("{}:{}", t.framework_id, e.dir_name)),
            Err(err) => failed.push(json!({"key":t.key,"error":err.to_string()})),
        }
    }
    Ok(json!({"installed":installed,"failed":failed}))
}

pub fn handle(app: &AppHandle, state: &State, a: &Value) -> Result<Value> {
    let _job = state.library.lock().unwrap();
    let root = &state.root;
    let op = text(&a["op"])?;
    let mut prefs = Settings::load(root)?;
    let mut repo = Repo::open(root)?;
    let name = prefs.active.clone();
    let head = repo.head(&name)?;
    if op != "status" {
        ensure!(
            a["active"] == name && a["head"] == head,
            "方案或版本已变化，请先刷新。"
        );
    }
    let mut info = String::new();
    let mut extra = json!({});
    let mut preview = None;
    let remote = || text(&a["remote"]).map(str::trim);
    match op {
        "status" => {}
        "importPreview" | "importApply" => {
            let cfg = Config::load(root)?;
            let plan = import::scan(Path::new(text(&a["path"])?), &cfg, text(&a["personal"])?)?;
            if op == "importPreview" {
                extra["migration"] = plan.preview()?;
            } else {
                let n = plan.commit(&repo, root, &mut prefs, a)?;
                info=format!("已向独立方案「{}」导入 {n} 个副本。可切换方案查看历史，原目录和当前安装保持不变。",text(&a["name"])?);
            }
        }
        "create" | "copy" | "switch" => {
            let new = git::profile(text(&a["name"])?.trim())?.to_owned();
            if op == "switch" {
                ensure!(prefs.profiles.contains_key(&new), "找不到方案。");
            } else {
                ensure!(
                    !prefs
                        .profiles
                        .keys()
                        .any(|k| k.to_lowercase() == new.to_lowercase())
                        && repo.head(&new)?.is_empty(),
                    "已有同名方案。"
                );
                if op == "copy" {
                    ensure!(!head.is_empty(), "请先保存当前版本。");
                    repo.advance(&new, "", &head)?;
                }
                prefs.profiles.insert(new.clone(), Profile::default());
            }
            prefs.active = new;
            prefs.save(root)?;
            info = "已切换方案，本机安装目录保持不变。".into();
        }
        "saveUpdates" => {
            let _read = state.data_lock.read().unwrap();
            let updates: BTreeMap<String, String> = serde_json::from_value(a["updates"].clone())?;
            let message = format!("上游更新 · {} 个副本", updates.len());
            let changed = save_scope(
                &repo,
                &Config::load(root)?,
                &mut prefs,
                None,
                &message,
                Some(updates),
            )?;
            prefs.save(root)?;
            info = if changed {
                "已保存本次更新。"
            } else {
                "本次更新已在最新版本中。"
            }
            .into();
        }
        "save" | "auto" => {
            let auto = a["enabled"] == true;
            if op == "save" || auto {
                let keys: BTreeSet<String> = serde_json::from_value(a["keys"].clone())?;
                let _read = state.data_lock.read().unwrap();
                let cfg = Config::load(root)?;
                let changed = save(
                    &repo,
                    &cfg,
                    &mut prefs,
                    Some(keys),
                    a["message"].as_str().unwrap_or(""),
                )?;
                info = if changed {
                    "已保存本地版本。"
                } else {
                    "与最新版本一致，无需重复保存。"
                }
                .into();
            }
            if op == "auto" {
                prefs.current().auto = auto;
                info = if auto {
                    "已启用自动收录，仅保存在本地。"
                } else {
                    "已停用自动收录。"
                }
                .into();
            }
            prefs.current().error.clear();
            prefs.save(root)?;
        }
        "version" => {
            let id = text(&a["id"])?;
            preview = Some((id, revision(&repo, &head, id)?));
        }
        "restore" => {
            let _write = state.data_lock.write().unwrap();
            let mut cfg = Config::load(root)?;
            extra["result"] = restore(
                root,
                &mut cfg,
                &repo,
                &head,
                text(&a["id"])?,
                serde_json::from_value(a["targets"].clone())?,
            )?;
            if prefs.current().auto {
                prefs.current().auto = false;
                prefs.save(root)?;
                info = "恢复后已暂停自动收录，可在确认内容后重新开启。".into();
            }
            let _ = crate::watch(app, &cfg);
            let _ = app.emit("skills:changed", ());
        }
        "login" => {
            git::login(a["manager"] == true)?;
            info = "请在授权窗口完成登录，再检查连接。".into();
        }
        "connect" => {
            let slug = git::repository(remote()?)?;
            let (login, url) = repo.authorize(slug)?;
            let (branches, remote_head) = repo.inspect(&url, &name, &head)?;
            prefs.current().checked(&remote_head);
            prefs.current().account = login.clone();
            extra["branches"] = json!(branches);
            prefs.current().remote = slug.into();
            prefs.save(root)?;
            info = format!("已验证私有仓库，当前账号为 {login}。");
        }
        "disconnect" => {
            prefs.current().remote.clear();
            prefs.current().account.clear();
            prefs.current().checked_at.clear();
            prefs.current().remote_head.clear();
            prefs.save(root)?;
            info = "已断开此方案的仓库关联，远端文件保持不变。".into();
        }
        "push" | "pull" | "keepAndPull" => {
            ensure!(
                !remote()?.is_empty() && remote()? == prefs.current().remote,
                "请先检查仓库连接。"
            );
            let (login, url) = repo.authorize(remote()?)?;
            ensure!(
                login == prefs.current().account,
                "登录账号已变化，请重新检查连接。"
            );
            if op == "push" {
                ensure!(!head.is_empty(), "请先保存版本。");
                repo.push(&url, &name, &head)?;
                prefs.current().checked(&head);
                prefs.save(root)?;
                info = format!("已推送保存的版本及历史到 quill/{name}。");
            } else {
                let selected = git::profile(text(&a["name"])?)?.to_owned();
                ensure!(
                    selected == name
                        || !prefs
                            .profiles
                            .keys()
                            .any(|k| k.to_lowercase() == selected.to_lowercase()),
                    "本机已有该方案，请切换后拉取。"
                );
                let before = repo.head(&selected)?;
                let keep = op == "keepAndPull";
                ensure!(
                    !keep || (selected == name && !before.is_empty()),
                    "请选择当前本地方案。"
                );
                let next = if keep {
                    repo.fetch_head(&url, &selected)?
                } else {
                    repo.fetch(&url, &selected, &before)?
                };
                manifest(&repo, &next)?;
                if keep && before != next {
                    let backup = format!("保留-{}", chrono::Utc::now().timestamp_millis());
                    ensure!(
                        !prefs.profiles.contains_key(&backup),
                        "存在同名保留方案，请重试。"
                    );
                    repo.advance(&backup, "", &before)?;
                    prefs.profiles.insert(backup.clone(), Profile::default());
                    prefs.save(root)?;
                    info = format!("原有历史已另存为 {backup}。");
                }
                repo.advance(&selected, &before, &next)?;
                let p = prefs.profiles.entry(selected.clone()).or_default();
                p.remote = remote()?.into();
                p.account = login;
                p.checked(&next);
                p.auto = false;
                prefs.active = selected;
                prefs.save(root)?;
                info.push_str("已拉取版本。请预览恢复清单，本机文件尚未改动，自动收录已关闭。");
            }
        }
        _ => bail!("未知版本库操作。"),
    }
    let _read = state.data_lock.read().unwrap();
    let mut result = status(&repo, &Config::load(root)?, &prefs, &info, preview)?;
    result
        .as_object_mut()
        .unwrap()
        .extend(extra.as_object().unwrap().clone());
    Ok(result)
}

fn auto_save(state: &State) -> Result<bool> {
    let Ok(_job) = state.library.try_lock() else {
        return Ok(false);
    };
    let root = &state.root;
    if !root.join("library.json").is_file() {
        return Ok(false);
    }
    let mut prefs = Settings::load(root)?;
    if !prefs.current().auto {
        return Ok(false);
    }
    let _guard = state.data_lock.read().unwrap();
    let result = (|| {
        let repo = Repo::open(root)?;
        save(&repo, &Config::load(root)?, &mut prefs, None, "自动收录")
    })();
    let message = result
        .as_ref()
        .err()
        .map(ToString::to_string)
        .unwrap_or_default();
    let changed = message != prefs.current().error;
    if changed {
        prefs.current().error = message;
        prefs.save(root)?;
    }
    Ok(changed || result.unwrap_or(false))
}

pub fn schedule(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;
            let app = app.clone();
            let _ = tauri::async_runtime::spawn_blocking(move || {
                if auto_save(&app.state::<State>()).unwrap_or(false) {
                    let _ = app.emit("library:changed", ());
                }
            })
            .await;
        }
    });
}
