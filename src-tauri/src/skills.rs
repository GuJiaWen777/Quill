use crate::data::{names, now, text, write, Config, Framework};
use anyhow::{bail, ensure, Context, Result};
use chrono::{DateTime, Utc};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::Read,
    path::{Path, PathBuf},
};
use walkdir::WalkDir;

pub fn segment(s: &str) -> Result<&str> {
    ensure!(
        !s.is_empty()
            && !s.ends_with(['.', ' '])
            && !s.contains(['/', '\\', ':', '\0', '*', '?', '<', '>', '|', '"']),
        "INVALID_DIR_NAME"
    );
    Ok(s)
}
// Directory junctions and symlinks can both point outside an installation.
pub(crate) fn linked(path: &Path) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        fs::symlink_metadata(path).is_ok_and(|m| m.file_attributes() & 0x400 != 0)
    }
    #[cfg(not(windows))]
    path.is_symlink()
}

pub fn child(root: &Path, s: &str) -> Result<PathBuf> {
    let path = root.join(segment(s)?);
    ensure!(!linked(&path), "INVALID_DIR_NAME");
    Ok(path)
}
pub fn dirs(root: &Path) -> Result<Vec<PathBuf>> {
    let mut dirs = vec![];
    if root.exists() {
        for entry in fs::read_dir(root)? {
            let e = entry?;
            if e.file_type()?.is_dir() && !linked(&e.path()) {
                dirs.push(e.path());
            }
        }
    }
    dirs.sort();
    Ok(dirs)
}
pub fn basename(p: &Path) -> Result<&str> {
    p.file_name()
        .and_then(|s| s.to_str())
        .context("INVALID_DIR_NAME")
}
pub fn roots(root: &Path) -> Result<Vec<PathBuf>> {
    let mut scan = WalkDir::new(root).max_depth(6).into_iter();
    let mut found = vec![];
    while let Some(entry) = scan.next() {
        let entry = entry?;
        if !entry.file_type().is_dir() {
            continue;
        }
        if matches!(
            entry.file_name().to_str(),
            Some(".git" | "node_modules" | "__MACOSX")
        ) {
            scan.skip_current_dir();
            continue;
        }
        if entry.path().join("SKILL.md").is_file() {
            found.push(entry.into_path());
            scan.skip_current_dir();
        }
    }
    ensure!(!found.is_empty(), "NO_SKILL_FOUND");
    Ok(found)
}

fn split_md(input: &str) -> (&str, &str) {
    let Some(rest) = input.strip_prefix("---\n") else {
        return ("", input);
    };
    if let Some((header, body)) = rest.split_once("\n---\n") {
        return (header, body);
    }
    if let Some(header) = rest.strip_suffix("\n---") {
        return (header, "");
    }
    ("", input)
}
// Patch one known plain scalar. Do not serialize the rest of the document.
fn quoted_header(content: &str) -> Option<String> {
    let raw = content.trim_start_matches('\u{feff}');
    let normalized = raw.replace("\r\n", "\n");
    let (header, _) = split_md(&normalized);
    let err = serde_yaml::from_str::<serde_yaml::Value>(header).err()?;
    let number = err.location()?.line();
    let line = header.lines().nth(number.checked_sub(1)?)?;
    let (key, rest) = line.split_once(':')?;
    let value = rest.trim();
    if !matches!(key, "description" | "name")
        || !rest.starts_with(' ')
        || !value.contains(": ")
        || !value.starts_with(char::is_alphanumeric)
        || value.contains(" #")
        || header
            .lines()
            .nth(number)
            .is_some_and(|next| next.starts_with(char::is_whitespace) && !next.trim().is_empty())
    {
        return None;
    }
    let start = content.len() - raw.len()
        + raw
            .split_inclusive('\n')
            .take(number)
            .map(str::len)
            .sum::<usize>()
        + key.len()
        + 1
        + rest.len()
        - rest.trim_start().len();
    let mut fixed = content.to_owned();
    if fixed.get(start..start + value.len())? != value {
        return None;
    }
    fixed.replace_range(
        start..start + value.len(),
        &serde_json::to_string(value).ok()?,
    );
    let normalized = fixed.trim_start_matches('\u{feff}').replace("\r\n", "\n");
    let data: serde_yaml::Mapping = serde_yaml::from_str(split_md(&normalized).0).ok()?;
    (data.get(key)?.as_str()? == value).then_some(fixed)
}

fn repair(cfg: &Config, f: &Framework, name: &str, expected: &str) -> Result<Value> {
    let dir = child(&f.path, name)?;
    let file = child(&dir, "SKILL.md")?;
    let old = fs::read_to_string(&file)?;
    ensure!(
        format!("{:x}", Sha256::digest(old.as_bytes())) == expected,
        "SKILL_FILE_CHANGED"
    );
    let fixed = quoted_header(&old).context("无法安全修复，请用文本编辑器核对 YAML。")?;
    let backup = archive_copy(cfg, f, name, &dir)?;
    ensure!(
        fs::read(backup.join("SKILL.md"))? == old.as_bytes() && fs::read(&file)? == old.as_bytes(),
        "SKILL_FILE_CHANGED"
    );
    write(&file, fixed.as_bytes())?;
    detail(f, name, true)
}

pub fn read(dir: &Path) -> Result<Value> {
    let file = child(dir, "SKILL.md")?;
    let modified = DateTime::<Utc>::from(file.metadata()?.modified()?);
    let original = fs::read_to_string(&file)?;
    let content = original.replace("\r\n", "\n");
    let (header, body) = split_md(content.trim_start_matches('\u{feff}'));
    let parsed = serde_yaml::from_str::<serde_yaml::Value>(header);
    let field = |k: &str| -> String {
        if let Ok(data) = &parsed {
            let v = &data[k];
            if let Some(s) = v.as_str() {
                return s.to_string();
            }
            if v.is_number() || v.is_bool() {
                return serde_yaml::to_string(v).unwrap_or_default().trim().into();
            }
        }
        header
            .lines()
            .find_map(|line| line.strip_prefix(&format!("{k}:")))
            .unwrap_or_default()
            .trim()
            .trim_matches(['\'', '"'])
            .into()
    };
    let mut v = json!({"meta":{"name":field("name"),"description":field("description")},"body":body.trim(),"modifiedAt":modified.to_rfc3339()});
    if let Err(e) = parsed {
        let line = e
            .location()
            .map(|loc| format!("第 {} 行，第 {} 列", loc.line() + 1, loc.column()))
            .unwrap_or_default();
        let reason = e.to_string();
        let detail = reason.split(" at line ").next().unwrap_or(&reason);
        v["parseError"] = json!(format!("{line} · {detail}"));
        if quoted_header(&original).is_some() {
            v["repairDigest"] = json!(format!("{:x}", Sha256::digest(original.as_bytes())));
        }
    }
    Ok(v)
}
fn detail(fw: &Framework, name: &str, full: bool) -> Result<Value> {
    let dir = fw.path.join(segment(name)?);
    if !dir.join("SKILL.md").is_file() {
        return Ok(Value::Null);
    }
    let mut v = read(&dir)?;
    if !full {
        v.as_object_mut().unwrap().remove("body");
    }
    v["frameworkId"] = json!(fw.id);
    v["frameworkName"] = json!(fw.name);
    v["path"] = json!(dir);
    v["linked"] = json!(linked(&dir));
    v["realPath"] = json!(dir.canonicalize()?);
    v["dirName"] = json!(name);
    Ok(v)
}
pub fn save_md(dir: &Path, input: &Value) -> Result<()> {
    let file = child(dir, "SKILL.md")?;
    let mut data = serde_yaml::Mapping::new();
    if file.is_file() {
        let old = fs::read_to_string(&file)?.replace("\r\n", "\n");
        let fixed = quoted_header(&old);
        let header = split_md(
            fixed
                .as_deref()
                .unwrap_or(&old)
                .trim_start_matches('\u{feff}'),
        )
        .0;
        if !header.trim().is_empty() {
            data =
                serde_yaml::from_str(header).context("无法无损保存，请先修复 SKILL.md 文件头。")?;
        }
    }
    for key in ["name", "description"] {
        data.insert(key.into(), text(&input[key])?.into());
    }
    write(
        &file,
        format!(
            "---\n{}---\n{}",
            serde_yaml::to_string(&data)?,
            text(&input["body"])?
        )
        .as_bytes(),
    )
}

pub fn copy_tree(src: &Path, dest: &Path) -> Result<()> {
    fs::create_dir_all(dest)?;
    for entry in WalkDir::new(src).min_depth(1) {
        let entry = entry?;
        let target = dest.join(entry.path().strip_prefix(src)?);
        if entry.file_type().is_dir() {
            fs::create_dir_all(&target)?;
        } else if entry.file_type().is_file() {
            fs::copy(entry.path(), target)?;
        } else {
            bail!("无法复制含符号链接的目录：{}", entry.path().display());
        }
    }
    Ok(())
}
// Prepare the entire replacement beside the target before swapping directories.
pub fn replace_tree(src: &Path, dest: &Path, overwrite: bool, archive: bool) -> Result<()> {
    replace_checked(src, dest, overwrite, archive, |_, _| Ok(()))
}

pub(crate) fn replace_checked(
    src: &Path,
    dest: &Path,
    overwrite: bool,
    archive: bool,
    commit: impl FnOnce(&Path, &Path) -> Result<()>,
) -> Result<()> {
    let parent = dest.parent().context("INVALID_DIR_NAME")?;
    fs::create_dir_all(parent)?;
    let from = src.canonicalize()?;
    let to = if dest.exists() {
        dest.canonicalize()?
    } else {
        parent.canonicalize()?.join(basename(dest)?)
    };
    ensure!(from != to, "SOURCE_EQUALS_TARGET");
    ensure!(
        !from.starts_with(&to) && !to.starts_with(&from),
        "SOURCE_TARGET_OVERLAP"
    );
    let stage = tempfile::tempdir_in(parent)?;
    let next = stage.path().join("next");
    let prev = stage.path().join("previous");
    copy_tree(src, &next)?;
    if archive && next.join(".archive.json").exists() {
        fs::remove_file(next.join(".archive.json"))?;
    }
    if dest.exists() {
        ensure!(
            overwrite && dest.is_dir() && !dest.is_symlink(),
            "TARGET_EXISTS"
        );
        fs::rename(dest, &prev)?;
    }
    if let Err(err) = fs::rename(&next, dest) {
        if prev.exists() && fs::rename(&prev, dest).is_err() {
            bail!("写入失败，原副本保留在 {}", stage.keep().display());
        }
        return Err(err.into());
    }
    if let Err(err) = commit(&prev, dest) {
        if fs::rename(dest, &next).is_err() || (prev.exists() && fs::rename(&prev, dest).is_err()) {
            bail!("提交失败，原副本保留在 {}", stage.keep().display());
        }
        return Err(err);
    }
    Ok(())
}

pub fn install(
    cfg: &Config,
    sources: &[(String, PathBuf)],
    targets: &[String],
    overwrite: bool,
    archive: bool,
) -> Result<Value> {
    let mut installed = vec![];
    let mut conflicts = vec![];
    for (name, src) in sources {
        ensure!(src.join("SKILL.md").is_file(), "SKILL_NOT_FOUND");
        for id in targets {
            let target = child(&cfg.fw(id)?.path, name)?;
            if target.exists() && !overwrite {
                conflicts.push(json!({"dirName":name,"targetPath":target}));
                continue;
            }
            if target.exists() && overwrite {
                ensure!(
                    target.join("SKILL.md").is_file(),
                    "目标目录缺少 SKILL.md，无法安全归档。"
                );
                let snapshot = archive_copy(cfg, cfg.fw(id)?, name, &target)?;
                let mut saved = files(&snapshot)?;
                saved.remove(".archive.json");
                let before = digest(&saved);
                replace_checked(src, &target, overwrite, archive, |prev, _| {
                    ensure!(
                        prev.is_dir() && digest(&files(prev)?) == before,
                        "SKILL_FILE_CHANGED"
                    );
                    Ok(())
                })?;
            } else {
                replace_tree(src, &target, false, archive)?;
            }
            installed.push(format!("{id}:{name}"));
        }
    }
    Ok(json!({"installed":installed,"conflicts":conflicts}))
}

const LIMIT: u64 = 2 * 1024 * 1024;
pub(crate) struct FileInfo {
    hash: String,
    text_hash: Option<String>,
    size: u64,
    binary: bool,
}
pub(crate) type Files = BTreeMap<String, FileInfo>;
pub(crate) fn files(dir: &Path) -> Result<Files> {
    scan(dir, false)
}
pub(crate) fn scan(dir: &Path, strict: bool) -> Result<Files> {
    scan_tree(dir, strict, false)
}

// Extra digest for display only. Carry a trailing CR or split UTF-8 codepoint
// into the next block. Never normalize binary or invalid UTF-8 data.
#[derive(Default)]
struct TextHash {
    hash: Sha256,
    tail: Vec<u8>,
    changed: bool,
}
impl TextHash {
    fn feed(&mut self, bytes: &[u8]) -> Option<()> {
        if bytes
            .iter()
            .any(|&b| b < 32 && !matches!(b, b'\n' | b'\r' | b'\t' | 12))
        {
            return None;
        }
        self.tail.extend_from_slice(bytes);
        let len = match std::str::from_utf8(&self.tail) {
            Ok(s) => s.len() - usize::from(s.ends_with('\r')),
            Err(e) if e.error_len().is_none() => e.valid_up_to(),
            Err(_) => return None,
        };
        let body = &self.tail[..len];
        if body.contains(&b'\r') {
            let s = std::str::from_utf8(body).ok()?;
            self.changed |= s.contains("\r\n");
            self.hash.update(s.replace("\r\n", "\n"));
        } else {
            self.hash.update(body);
        }
        self.tail.drain(..len);
        Some(())
    }
    fn finish(mut self) -> Option<String> {
        if !self.changed || std::str::from_utf8(&self.tail).is_err() {
            return None;
        }
        self.hash.update(self.tail);
        Some(format!("{:x}", self.hash.finalize()))
    }
}
fn scan_tree(dir: &Path, strict: bool, comparison: bool) -> Result<Files> {
    let mut map = BTreeMap::new();
    let mut buf = vec![0; 128 * 1024];
    for entry in WalkDir::new(dir) {
        let entry = entry?;
        if strict {
            ensure!(
                !linked(entry.path())
                    && (entry.file_type().is_file() || entry.file_type().is_dir())
                    && !entry.file_name().eq_ignore_ascii_case(".git")
                    && !entry.file_name().eq_ignore_ascii_case(".archive.json"),
                "UPDATE_PROTECTED"
            );
        }
        if !entry.file_type().is_file() {
            continue;
        }
        let mut file = fs::File::open(entry.path())?;
        let mut digest = Sha256::new();
        let mut text = comparison.then(TextHash::default);
        let mut binary = false;
        let mut size = 0;
        loop {
            let n = file.read(&mut buf)?;
            if n == 0 {
                break;
            }
            digest.update(&buf[..n]);
            if text.as_mut().is_some_and(|t| t.feed(&buf[..n]).is_none()) {
                text = None;
            }
            binary |= buf[..n].contains(&0);
            size += n as u64;
        }
        map.insert(
            entry
                .path()
                .strip_prefix(dir)?
                .to_string_lossy()
                .into_owned(),
            FileInfo {
                hash: format!("{:x}", digest.finalize()),
                text_hash: text.and_then(TextHash::finish),
                size,
                binary,
            },
        );
    }
    Ok(map)
}
pub(crate) fn digest(tree: &Files) -> String {
    tree_hash(tree, false)
}
fn tree_hash(tree: &Files, normalized: bool) -> String {
    let mut sum = Sha256::new();
    for (name, f) in tree {
        sum.update(name);
        sum.update([0]);
        sum.update(if normalized {
            f.text_hash.as_ref().unwrap_or(&f.hash)
        } else {
            &f.hash
        });
    }
    format!("{:x}", sum.finalize())
}
fn platform_files(tree: &Files) -> Vec<String> {
    tree.keys()
        .map(|k| k.replace('\\', "/").to_lowercase())
        .filter(|k| {
            matches!(
                k.as_str(),
                "agents/openai.yaml"
                    | "agents/openai.yml"
                    | "claude.md"
                    | "gemini.md"
                    | "cursor.rules"
            ) || (k.starts_with("agents/") && k.ends_with(".toml"))
                || matches!(
                    k.split('/').next(),
                    Some(".claude" | ".codex" | ".cursor" | ".gemini" | ".opencode")
                )
        })
        .collect()
}
fn copies(cfg: &Config, name: &str) -> Result<Value> {
    let mut list = vec![];
    for (f, label) in cfg.labeled_roots() {
        let dir = f.path.join(segment(name)?);
        let file = dir.join("SKILL.md");
        let modified = if file.is_file() {
            Some(DateTime::<Utc>::from(file.metadata()?.modified()?).to_rfc3339())
        } else {
            None
        };
        list.push(json!({"frameworkId":f.id,"frameworkName":label,"path":dir,"linked":linked(&dir),"exists":modified.is_some(),"modifiedAt":modified,"contentHash":null}));
    }
    if list.iter().filter(|c| c["exists"] == true).count() > 1 {
        let mut hashes = BTreeMap::<PathBuf, Value>::new();
        // Only fingerprint installed copies. Reordering or renaming a platform is harmless.
        let mut snapshot = BTreeMap::new();
        for c in &mut list {
            if c["exists"] != true {
                continue;
            }
            let source = Path::new(text(&c["path"])?).canonicalize()?;
            if !hashes.contains_key(&source) {
                let tree = scan_tree(&source, false, true)?;
                hashes.insert(source.clone(),json!({"contentHash":digest(&tree),"normalizedHash":tree_hash(&tree,true),"platformFiles":platform_files(&tree)}));
            }
            c.as_object_mut()
                .unwrap()
                .extend(hashes[&source].as_object().unwrap().clone());
            snapshot.insert(
                text(&c["frameworkId"])?.to_owned(),
                json!([c["path"], source, c["linked"], c["contentHash"]]),
            );
        }
        if let Some(first) = hashes.values().next() {
            if hashes
                .values()
                .any(|v| v["platformFiles"] != first["platformFiles"])
            {
                let review = format!("{:x}", Sha256::digest(serde_json::to_vec(&snapshot)?));
                let confirmed = cfg.platform_reviews.get(name) == Some(&review);
                for copy in list.iter_mut().filter(|c| c["exists"] == true) {
                    copy["platformReviewId"] = json!(review);
                    copy["platformConfirmed"] = json!(confirmed);
                }
            }
        }
    }
    Ok(Value::Array(list))
}

pub(crate) fn set_platform_review(
    cfg: &mut Config,
    name: &str,
    expected: &str,
    confirm: bool,
) -> Result<()> {
    let name = segment(name)?;
    if confirm {
        ensure!(
            !cfg.independent_skills.contains(name),
            "该 Skill 已独立管理。"
        );
        // Check again under the write lock, not just against the displayed comparison.
        let current = copies(cfg, name)?;
        ensure!(
            current
                .as_array()
                .unwrap()
                .iter()
                .any(|c| c["platformReviewId"] == expected),
            "副本已变化，请刷新并重新比较后再确认。"
        );
        cfg.platform_reviews
            .insert(name.to_owned(), expected.to_owned());
    } else {
        ensure!(
            cfg.platform_reviews.get(name).map(String::as_str) == Some(expected),
            "确认记录已变化，请刷新后重试。"
        );
        cfg.platform_reviews.remove(name);
    }
    Ok(())
}
fn diff(cfg: &Config, name: &str, a: &Framework, b: &Framework) -> Result<Value> {
    let side = |f: &Framework| json!({"frameworkId":f.id,"frameworkName":cfg.root_label(f)});
    let scan = |f: &Framework| -> Result<_> {
        let dir = f.path.join(segment(name)?);
        ensure!(dir.join("SKILL.md").is_file(), "SKILL_NOT_FOUND");
        scan_tree(&dir.canonicalize()?, false, true)
    };
    let left = scan(a)?;
    let right = scan(b)?;
    let items = changes(&left, &right);
    Ok(
        json!({"dirName":name,"a":side(a),"b":side(b),"identical":items.iter().all(|v|v["status"]=="same"),"files":items}),
    )
}
pub(crate) fn changes(left: &Files, right: &Files) -> Vec<Value> {
    let mut items = vec![];
    for key in left.keys().chain(right.keys()).collect::<BTreeSet<_>>() {
        let x = left.get(key);
        let y = right.get(key);
        let status = match (x, y) {
            (Some(l), Some(r)) if l.hash == r.hash => "same",
            (Some(_), Some(_)) => "modified",
            (None, _) => "onlyB",
            _ => "onlyA",
        };
        let preview = x
            .iter()
            .chain(y.iter())
            .all(|v| !v.binary && v.size <= LIMIT);
        let eol = matches!((x,y),(Some(a),Some(b)) if a.hash!=b.hash && a.text_hash.as_ref().unwrap_or(&a.hash)==b.text_hash.as_ref().unwrap_or(&b.hash));
        items.push(json!({"path":key,"status":status,"lineEndingsOnly":eol,"aDigest":x.map(|f|&f.hash),"bDigest":y.map(|f|&f.hash),"aSize":x.map_or(0,|f|f.size),"bSize":y.map_or(0,|f|f.size),"previewable":preview}));
    }
    items
}

pub(crate) fn archive_copy(cfg: &Config, f: &Framework, n: &str, dir: &Path) -> Result<PathBuf> {
    let data = read(dir)?;
    let stamp = Utc::now().timestamp_millis();
    let mut key = format!("{stamp}-{n}");
    if cfg.archive_path.join(&key).exists() {
        key = format!("{stamp}-{}-{n}", uuid::Uuid::new_v4());
    }
    let dest = child(&cfg.archive_path, &key)?;
    replace_tree(dir, &dest, false, false)?;
    let record = json!({"id":key,"dirName":n,"removedFrom":cfg.root_label(f),"originalPath":dir,"removedAt":now(),"meta":data["meta"]});
    write(
        &dest.join(".archive.json"),
        &serde_json::to_vec_pretty(&record)?,
    )?;
    Ok(dest)
}
pub fn archives(cfg: &Config) -> Result<Vec<Value>> {
    let mut records = vec![];
    for dir in dirs(&cfg.archive_path)? {
        if !dir.join("SKILL.md").is_file() {
            continue;
        }
        let id = basename(&dir)?;
        let name = id
            .split_once('-')
            .filter(|(p, _)| p.len() == 13 && p.chars().all(|c| c.is_ascii_digit()))
            .map_or(id, |(_, s)| s);
        let saved: Value = fs::read(dir.join(".archive.json"))
            .ok()
            .and_then(|s| serde_json::from_slice(&s).ok())
            .unwrap_or(Value::Null);
        records.push(json!({"id":id,"archivePath":dir,"dirName":saved["dirName"].as_str().unwrap_or(name),"removedFrom":saved["removedFrom"].as_str().unwrap_or("未知"),"originalPath":saved["originalPath"].as_str().unwrap_or(""),"removedAt":saved["removedAt"].as_str().unwrap_or(&DateTime::<Utc>::from(dir.metadata()?.modified()?).to_rfc3339()),"meta":read(&dir)?["meta"]}));
    }
    records.reverse();
    Ok(records)
}

pub(crate) fn preview_file(dir: &Path, relative: &str, digest: &str) -> Result<Value> {
    let path = dir.join(relative).canonicalize()?;
    ensure!(
        dir.join("SKILL.md").is_file() && path.starts_with(dir) && path.is_file(),
        "INVALID_DIR_NAME"
    );
    let mut buf = vec![];
    fs::File::open(path)?
        .take(LIMIT + 1)
        .read_to_end(&mut buf)?;
    ensure!(
        buf.len() <= LIMIT as usize && format!("{:x}", Sha256::digest(&buf)) == digest,
        "SKILL_FILE_CHANGED"
    );
    Ok(json!(String::from_utf8_lossy(&buf)))
}
pub fn handle(cfg: &Config, ch: &str, a: &Value) -> Result<Value> {
    let id = || text(&a[0]);
    let fw = || cfg.fw(id()?);
    let name = || text(&a[1]);
    let overwrite = |n: usize| a[n] == true;
    match ch {
        "skills:list" => {
            let f = fw()?;
            let label = cfg.root_label(f);
            let mut items = vec![];
            if f.path.is_dir() {
                let sources: BTreeMap<_, _> = cfg
                    .skill_sources
                    .iter()
                    .filter(|b| b.framework_id == f.id)
                    .map(|b| (b.dir_name.as_str(), &b.source))
                    .collect();
                let mut entries = fs::read_dir(&f.path)?.collect::<std::io::Result<Vec<_>>>()?;
                entries.sort_by_key(|entry| entry.file_name());
                for entry in entries {
                    let dir = entry.path();
                    if dir.join("SKILL.md").is_file() {
                        let name = basename(&dir)?;
                        let mut item = detail(f, name, false)?;
                        if !item.is_null() {
                            item["frameworkName"] = json!(label);
                            item["independent"] = json!(cfg.independent_skills.contains(name));
                            if let Some(source) = sources.get(name) {
                                item["github"] = json!(source);
                            }
                            items.push(item);
                        }
                    }
                }
            }
            Ok(Value::Array(items))
        }
        "skills:openFolder" => {
            let dir = fw()?.path.join(segment(name()?)?);
            ensure!(dir.join("SKILL.md").is_file(), "SKILL_NOT_FOUND");
            std::process::Command::new("explorer.exe")
                .arg(&dir)
                .spawn()?;
            Ok(Value::Null)
        }
        "skills:repair" => repair(cfg, fw()?, name()?, text(&a[2])?),
        "skills:get" => {
            let root = fw()?;
            let mut item = detail(root, name()?, true)?;
            if !item.is_null() {
                item["frameworkName"] = json!(cfg.root_label(root));
            }
            Ok(item)
        }
        "skills:create" | "skills:update" => {
            let input = &a[0];
            let f = cfg.fw(text(&input["frameworkId"])?)?;
            let n = text(&input["dirName"])?;
            let dir = child(&f.path, n)?;
            if ch == "skills:create" {
                ensure!(
                    !n.starts_with('-')
                        && n.bytes()
                            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'),
                    "INVALID_DIR_NAME"
                );
                ensure!(!dir.exists(), "TARGET_EXISTS");
                fs::create_dir_all(&dir)?;
            } else {
                ensure!(dir.join("SKILL.md").is_file(), "SKILL_NOT_FOUND");
                ensure!(
                    read(&dir)?.get("parseError").is_none(),
                    "请先修复文件头，避免丢失自定义字段。"
                );
            }
            save_md(&dir, input)?;
            detail(f, n, true)
        }
        "skills:remove" => {
            let f = fw()?;
            let n = name()?;
            let dir = child(&f.path, n)?;
            archive_copy(cfg, f, n, &dir)?;
            fs::remove_dir_all(dir)?;
            Ok(Value::Null)
        }
        "skills:copies" => copies(cfg, id()?),
        "skills:diff" => diff(cfg, id()?, cfg.fw(name()?)?, cfg.fw(text(&a[2])?)?),
        "skills:preview" => {
            let dir = fw()?.path.join(segment(name()?)?).canonicalize()?;
            preview_file(&dir, text(&a[2])?, text(&a[3])?)
        }
        "skills:sync" => {
            let n = name()?;
            ensure!(
                !cfg.independent_skills.contains(n),
                "该 Skill 已独立管理，请先解除标记。"
            );
            let targets = names(&a[2])?
                .into_iter()
                .filter(|s| Some(s.as_str()) != a[0].as_str())
                .collect::<Vec<_>>();
            install(
                cfg,
                &[(n.into(), child(&fw()?.path, n)?)],
                &targets,
                true,
                false,
            )
        }
        "skills:installFromZip" | "skills:installFromPath" => {
            let temp = tempfile::tempdir()?;
            let base = if ch.ends_with("Zip") {
                crate::zip_extract::extract(Path::new(id()?), temp.path(), 512 << 20)?;
                temp.path()
            } else {
                Path::new(id()?)
            };
            let mut sources = vec![];
            for dir in roots(base)? {
                let n = if dir == temp.path() {
                    Path::new(id()?)
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .context("INVALID_DIR_NAME")?
                } else {
                    basename(&dir)?
                };
                sources.push((n.into(), dir));
            }
            install(cfg, &sources, &names(&a[1])?, overwrite(2), false)
        }
        "archive:list" => Ok(Value::Array(archives(cfg)?)),
        "archive:restore" | "archive:deletePermanent" => {
            let key = id()?;
            let r = archives(cfg)?
                .into_iter()
                .find(|r| r["id"] == key)
                .context("ARCHIVE_NOT_FOUND")?;
            let dir = child(&cfg.archive_path, key)?;
            if ch.ends_with("Permanent") {
                fs::remove_dir_all(dir)?;
                return Ok(Value::Null);
            }
            install(
                cfg,
                &[(text(&r["dirName"])?.into(), dir)],
                &names(&a[1])?,
                overwrite(2),
                true,
            )
        }
        _ => bail!("未知 Skill 操作"),
    }
}
