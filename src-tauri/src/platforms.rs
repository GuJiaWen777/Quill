use crate::data::{Config, Framework};
use anyhow::{Context, Result};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    env,
    path::{Path, PathBuf},
};

impl Framework {
    fn platform(&self) -> &str {
        self.platform_id.as_deref().unwrap_or(&self.id)
    }
}

fn path_key(path: &Path) -> String {
    let path = std::path::absolute(path).unwrap_or_else(|_| path.to_owned());
    path.to_string_lossy()
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase()
}

impl Config {
    pub fn catalog() -> Result<(Vec<Framework>, BTreeSet<String>)> {
        let home = PathBuf::from(env::var_os("USERPROFILE").context("找不到用户主目录")?);
        let pi = env::var_os("PI_CODING_AGENT_DIR")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .unwrap_or_else(|| home.join(".pi/agent"));
        let mut detected = BTreeSet::new();
        let mut roots = Vec::new();
        for (id, name, base) in [
            ("cursor", "Cursor", home.join(".cursor")),
            ("claude-code", "Claude Code", home.join(".claude")),
            ("codex", "Codex CLI", home.join(".codex")),
            ("hermes", "Hermes", home.join(".hermes")),
            ("openclaw", "OpenClaw", home.join(".openclaw")),
            ("pi", "Pi", pi),
        ] {
            let shared = home.join(".agents/skills");
            if base.is_dir() {
                detected.insert(id.to_owned());
            }
            let local = base.join("skills");
            // Preserve the historical Codex root ID for bindings and snapshots.
            roots.push(Framework {
                id: id.into(),
                name: name.into(),
                built_in: true,
                platform_id: None,
                path: if id == "codex" {
                    shared.clone()
                } else {
                    local.clone()
                },
            });
            if id == "pi" || (id == "codex" && local.is_dir()) {
                let (key, label, path) = if id == "pi" {
                    ("pi-shared", ".agents", shared)
                } else {
                    ("codex-local", ".codex", local)
                };
                roots.push(Framework {
                    id: key.into(),
                    name: format!("{name} · {label}"),
                    path,
                    built_in: false,
                    platform_id: Some(id.into()),
                });
            }
        }
        // A shared directory alone cannot identify which client is installed.
        Ok((roots, detected))
    }

    // Keep the stored platform rows intact. A shared folder has one stable
    // operation ID even after a reorder, and only enabled platforms as consumers.
    fn groups(&self) -> Vec<(&Framework, Vec<&str>, bool)> {
        let mut groups = BTreeMap::<String, Vec<&Framework>>::new();
        let mut keys = vec![];
        for f in &self.frameworks {
            let key = path_key(&f.path);
            if !groups.contains_key(&key) {
                keys.push(key.clone());
            }
            groups.entry(key).or_default().push(f);
        }
        keys.into_iter()
            .filter_map(|key| {
                let group = &groups[&key];
                let mut ids = vec![];
                for f in group {
                    let id = f.platform();
                    if !self.disabled_platforms.contains(id) && !ids.contains(&id) {
                        ids.push(id);
                    }
                }
                if ids.is_empty() {
                    return None;
                }
                let owner = group
                    .iter()
                    .copied()
                    .min_by_key(|f| (f.platform_id.is_some(), !f.built_in, &f.id))?;
                Some((owner, ids, group.len() > 1))
            })
            .collect()
    }
    pub fn active_frameworks(&self) -> impl Iterator<Item = &Framework> {
        self.groups().into_iter().map(|(f, _, _)| f)
    }
    pub fn fw(&self, id: &str) -> Result<&Framework> {
        self.active_frameworks()
            .find(|f| f.id == id)
            .context("平台已停用或目录不可用，请刷新后重试。")
    }
    fn label(&self, f: &Framework, ids: &[&str], shared: bool) -> String {
        if !shared {
            return f.name.clone();
        }
        let names = ids
            .iter()
            .filter_map(|id| {
                self.frameworks
                    .iter()
                    .find(|x| x.id == *id)
                    .map(|x| x.name.as_str())
            })
            .collect::<Vec<_>>();
        format!("{} · 共享", names.join(" / "))
    }
    pub fn labeled_roots(&self) -> impl Iterator<Item = (&Framework, String)> {
        self.groups()
            .into_iter()
            .map(|(root, ids, shared)| (root, self.label(root, &ids, shared)))
    }
    pub fn root_label(&self, f: &Framework) -> String {
        self.groups()
            .into_iter()
            .find(|(root, _, _)| root.id == f.id)
            .map(|(_, ids, shared)| self.label(f, &ids, shared))
            .unwrap_or_else(|| f.name.clone())
    }
    pub fn for_ui(&self) -> Result<Value> {
        let mut out = json!(self);
        let (catalog, detected) = Self::catalog()?;
        out["platformDefaults"] = json!(catalog);
        out["detectedPlatforms"] = json!(detected);
        out["activeRoots"] = Value::Array(
            self.groups()
                .into_iter()
                .map(|(f, ids, shared)| {
                    let mut row = json!(f);
                    row["platformIds"] = json!(ids);
                    row["name"] = json!(self.label(f, &ids, shared));
                    row
                })
                .collect(),
        );
        Ok(out)
    }
}
