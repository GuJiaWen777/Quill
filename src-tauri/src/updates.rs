use crate::{
    data::{names, text, Config},
    marketplace::{self, GithubSource},
    skills,
};
use anyhow::{bail, ensure, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    path::{Path, PathBuf},
    sync::Mutex,
};
use uuid::Uuid;

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Binding {
    pub framework_id: String,
    pub dir_name: String,
    pub source: GithubSource,
    pub(crate) baseline: String,
}

pub fn set_source(cfg: &mut Config, id: &str, name: &str, source: Option<(GithubSource, String)>) {
    cfg.skill_sources
        .retain(|b| b.framework_id != id || b.dir_name != name);
    if let Some((source, baseline)) = source {
        cfg.skill_sources.push(Binding {
            framework_id: id.into(),
            dir_name: name.into(),
            source,
            baseline,
        });
    }
}

// A folder or ZIP replacement must not silently inherit the old upstream.
// Explicit cross-platform copies carry the source and its original baseline.
pub fn reconcile(root: &Path, cfg: &mut Config, ch: &str, a: &Value, result: &Value) -> Result<()> {
    if cfg.skill_sources.is_empty()
        || (!matches!(ch, "skills:remove" | "skills:create") && !result["installed"].is_array())
    {
        return Ok(());
    }
    let before = cfg.skill_sources.clone();
    match ch {
        "skills:remove" => set_source(cfg, text(&a[0])?, text(&a[1])?, None),
        "skills:create" => set_source(
            cfg,
            text(&a[0]["frameworkId"])?,
            text(&a[0]["dirName"])?,
            None,
        ),
        _ => {
            let origin = before
                .iter()
                .find(|b| ch == "skills:sync" && a[0] == b.framework_id && a[1] == b.dir_name);
            for key in names(&result["installed"])? {
                let (id, name) = key.split_once(':').context("INVALID_DIR_NAME")?;
                set_source(
                    cfg,
                    id,
                    name,
                    origin.map(|b| (b.source.clone(), b.baseline.clone())),
                );
            }
        }
    }
    if before != cfg.skill_sources {
        cfg.save(root)?;
    }
    Ok(())
}

struct Candidate {
    binding: Binding,
    local: PathBuf,
    staged: PathBuf,
    upstream: String,
    eligible: bool,
}

struct Session {
    temp: tempfile::TempDir,
    items: HashMap<String, Candidate>,
}
#[derive(Default)]
pub struct CheckState {
    active: String,
    ready: Option<Session>,
}
pub type Staging = Mutex<CheckState>;

fn local_path(cfg: &Config, b: &Binding) -> Result<PathBuf> {
    let dir = skills::child(&cfg.fw(&b.framework_id)?.path, &b.dir_name)?;
    ensure!(dir.join("SKILL.md").is_file(), "SKILL_NOT_FOUND");
    Ok(dir.canonicalize()?)
}

fn compare(
    cfg: &Config,
    b: &Binding,
    repo: &Path,
    session: &mut Session,
    budget: &mut u64,
    cached: &mut HashMap<String, PathBuf>,
) -> Result<Value> {
    b.source.validate()?;
    let local = local_path(cfg, b)?;
    let remote = repo.join(&b.source.subdir);
    ensure!(remote.join("SKILL.md").is_file(), "GITHUB_NO_SKILLS");
    skills::read(&remote)?;
    let left = skills::scan(&local, true)?;
    let right = skills::scan(&remote, true)?;
    let upstream = skills::digest(&right);
    let current = skills::digest(&left);
    if upstream == current {
        return Ok(json!({"status":"current"}));
    }
    let status = if current == b.baseline {
        "available"
    } else if upstream == b.baseline {
        "local"
    } else {
        "conflict"
    };
    let files = skills::changes(&left, &right);
    let bytes = files
        .iter()
        .map(|f| f["bSize"].as_u64().unwrap_or(0))
        .sum::<u64>();
    let token = Uuid::new_v4().to_string();
    let staged = if let Some(path) = cached.get(&b.source.subdir) {
        path.clone()
    } else {
        ensure!(bytes <= *budget, "UPDATE_LIMIT");
        let path = session.temp.path().join(&token);
        skills::copy_tree(&remote, &path)?;
        *budget -= bytes;
        cached.insert(b.source.subdir.clone(), path.clone());
        path
    };
    session.items.insert(
        token.clone(),
        Candidate {
            binding: b.clone(),
            local,
            staged,
            upstream,
            eligible: status == "available",
        },
    );
    Ok(json!({"status":status, "token":token, "diff":{
        "dirName":b.dir_name, "identical":false, "files":files,
        "a":{"frameworkId":b.framework_id,"frameworkName":cfg.root_label(cfg.fw(&b.framework_id)?)},
        "b":{"frameworkId":"","frameworkName":format!("{}/{} @ {}",b.source.owner,b.source.repo,b.source.branch)}
    }}))
}

// Download each repository/ref once. Keep only the specific reviewed trees,
// and release the repository archive before moving to the next group.
pub(crate) fn check(
    cfg: &Config,
    staging: &Staging,
    id: &str,
    mut fetch: impl FnMut(&GithubSource) -> Result<(tempfile::TempDir, PathBuf)>,
) -> Result<Value> {
    ensure!(!id.is_empty(), "GITHUB_INVALID_REQUEST");
    *staging.lock().unwrap() = CheckState {
        active: id.into(),
        ready: None,
    };
    let mut groups = BTreeMap::new();
    for b in &cfg.skill_sources {
        // Ignore missing or linked installations, as in the visible inventory.
        if local_path(cfg, b).is_err() {
            continue;
        }
        let s = &b.source;
        groups
            .entry((&s.owner, &s.repo, &s.branch))
            .or_insert_with(Vec::new)
            .push(b);
    }
    let mut session = Session {
        temp: tempfile::tempdir()?,
        items: HashMap::new(),
    };
    let mut results = vec![];
    let mut budget = 512 << 20;
    for group in groups.values() {
        ensure!(
            staging.lock().unwrap().active == id,
            "GITHUB_SESSION_EXPIRED"
        );
        let repo = fetch(&group[0].source);
        let mut cached = HashMap::new();
        for b in group {
            ensure!(
                staging.lock().unwrap().active == id,
                "GITHUB_SESSION_EXPIRED"
            );
            let result = match &repo {
                Ok((_, path)) => compare(cfg, b, path, &mut session, &mut budget, &mut cached),
                Err(e) => Err(anyhow::anyhow!("{e}")),
            };
            let mut row =
                result.unwrap_or_else(|e| json!({"status":"failed","error":e.to_string()}));
            row["frameworkId"] = json!(b.framework_id);
            row["dirName"] = json!(b.dir_name);
            results.push(row);
        }
    }
    let mut lock = staging.lock().unwrap();
    ensure!(lock.active == id, "GITHUB_SESSION_EXPIRED");
    lock.ready = Some(session);
    Ok(json!(results))
}

fn apply_one(root: &Path, cfg: &mut Config, c: &Candidate) -> Result<()> {
    let b = &c.binding;
    ensure!(
        c.eligible && cfg.skill_sources.contains(b) && local_path(cfg, b)? == c.local,
        "UPDATE_STALE"
    );
    let verify = |path: &Path, expected: &str| -> Result<()> {
        ensure!(
            skills::digest(&skills::scan(path, true)?) == expected,
            "UPDATE_STALE"
        );
        Ok(())
    };
    verify(&c.local, &b.baseline)?;
    verify(&c.staged, &c.upstream)?;
    let f = cfg.fw(&b.framework_id)?;
    let backup = skills::archive_copy(cfg, f, &b.dir_name, &c.local)?;
    let mut archived = skills::files(&backup)?;
    archived.remove(".archive.json");
    ensure!(skills::digest(&archived) == b.baseline, "UPDATE_STALE");
    let mut next = cfg.clone();
    set_source(
        &mut next,
        &b.framework_id,
        &b.dir_name,
        Some((b.source.clone(), c.upstream.clone())),
    );
    // Re-check the actual swapped trees while the previous directory can
    // still be renamed back, including when persisting the baseline fails.
    skills::replace_checked(&c.staged, &c.local, true, false, |prev, dest| {
        ensure!(backup.join("SKILL.md").is_file(), "SKILL_NOT_FOUND");
        verify(prev, &b.baseline)?;
        verify(dest, &c.upstream)?;
        next.save(root)
    })?;
    *cfg = next;
    Ok(())
}

pub fn handle(
    root: &Path,
    cfg: &mut Config,
    staging: &Staging,
    ch: &str,
    a: &Value,
) -> Result<Value> {
    if ch == "updates:bind" {
        let id = text(&a[0])?;
        let name = text(&a[1])?;
        let dir = skills::child(&cfg.fw(id)?.path, name)?;
        let source = if a[2].is_null() {
            None
        } else {
            let src: GithubSource = serde_json::from_value(a[2].clone())?;
            src.validate()?;
            skills::read(&dir)?;
            Some((src, skills::digest(&skills::scan(&dir, true)?)))
        };
        set_source(cfg, id, name, source);
        cfg.save(root)?;
        return Ok(Value::Null);
    }
    let id = text(&a[0])?;
    if ch == "updates:check" {
        // A check may download an entire monorepo for a single nested skill.
        return check(cfg, staging, id, |source| {
            marketplace::download(source, std::time::Duration::from_secs(150), || {
                staging.lock().unwrap().active == id
            })
        });
    }
    let mut lock = staging.lock().unwrap();
    if ch == "updates:discard" {
        if lock.active == id {
            *lock = CheckState::default();
        }
        return Ok(Value::Null);
    }
    let session = lock
        .ready
        .as_ref()
        .filter(|_| lock.active == id)
        .context("GITHUB_SESSION_EXPIRED")?;
    if ch == "updates:preview" {
        let c = session
            .items
            .get(text(&a[1])?)
            .context("GITHUB_SESSION_EXPIRED")?;
        return skills::preview_file(&c.staged.canonicalize()?, text(&a[2])?, text(&a[3])?);
    }
    if ch != "updates:apply" {
        bail!("GITHUB_INVALID_REQUEST");
    }
    let tokens = names(&a[1])?;
    let mut unique = HashSet::new();
    ensure!(
        !tokens.is_empty()
            && tokens
                .iter()
                .all(|t| unique.insert(t) && session.items.contains_key(t)),
        "GITHUB_INVALID_REQUEST"
    );
    let mut installed = vec![];
    let mut updates = serde_json::Map::new();
    let mut failed = vec![];
    for token in tokens {
        let c = &session.items[&token];
        match apply_one(root, cfg, c) {
            Ok(()) => {
                let key = format!("{}:{}", c.binding.framework_id, c.binding.dir_name);
                updates.insert(key.clone(), json!(c.upstream));
                installed.push(key);
            }
            Err(err) => failed.push(json!({"token":token,"error":err.to_string()})),
        }
    }
    *lock = CheckState::default();
    Ok(json!({"installed":installed,"failed":failed,"updates":updates}))
}
