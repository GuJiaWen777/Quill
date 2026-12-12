use crate::{
    data::{self, text, Config},
    packages, State,
};
use anyhow::{bail, ensure, Context, Result};
use chrono::{Local, NaiveDate};
use semver::Version;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{ErrorKind, Read},
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Modifiers, Shortcut};
use winreg::{enums::HKEY_CURRENT_USER, RegKey};

const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const ENTRY: &str = "AIBench Lite";
const RELEASES: &str = "https://github.com/GuJiaWen777/AIBench/releases";

pub(super) fn startup_command(exe: &Path, silent: bool) -> String {
    format!(
        "\"{}\"{}",
        exe.display(),
        if silent { " --silent" } else { "" }
    )
}

fn startup() -> Result<&'static str> {
    if env::var_os("AIBENCH_USER_DATA").is_some() {
        return Ok("portable");
    }
    let value: String = match RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(RUN)
        .and_then(|k| k.get_value(ENTRY))
    {
        Ok(value) => value,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok("off"),
        Err(e) => return Err(e.into()),
    };
    let exe = env::current_exe()?;
    Ok(if value == startup_command(&exe, true) {
        "silent"
    } else if value == startup_command(&exe, false) {
        "normal"
    } else {
        "other"
    })
}

fn set_startup(mode: &str) -> Result<()> {
    ensure!(matches!(mode, "off" | "normal" | "silent"), "启动方式无效");
    ensure!(startup()? != "portable", "隔离配置不修改系统启动项");
    let (key, _) = RegKey::predef(HKEY_CURRENT_USER).create_subkey(RUN)?;
    if mode == "off" {
        if let Err(e) = key.delete_value(ENTRY) {
            if e.kind() != ErrorKind::NotFound {
                return Err(e.into());
            }
        }
    } else {
        key.set_value(
            ENTRY,
            &startup_command(&env::current_exe()?, mode == "silent"),
        )?;
    }
    Ok(())
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Preferences {
    pub shortcut: String,
    auto_backup: bool,
    auto_check: bool,
    #[serde(skip)]
    backup_error: Option<String>,
    release: Option<String>,
    last_check: Option<String>,
    #[serde(skip)]
    check_error: Option<String>,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            shortcut: "Ctrl+Shift+Space".into(),
            auto_backup: false,
            auto_check: false,
            backup_error: None,
            release: None,
            last_check: None,
            check_error: None,
        }
    }
}

fn shortcut(value: &str) -> Result<Shortcut> {
    let key: Shortcut = value
        .parse()
        .map_err(|_| anyhow::anyhow!("无法识别这个组合键"))?;
    ensure!(
        key.mods.intersects(Modifiers::CONTROL | Modifiers::ALT),
        "快捷键需要包含 Ctrl 或 Alt"
    );
    Ok(key)
}

impl Preferences {
    pub fn load(root: &Path) -> Self {
        let mut prefs: Self = fs::read(root.join("desktop.json"))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        if shortcut(&prefs.shortcut).is_err() {
            prefs.shortcut = Self::default().shortcut;
        }
        prefs.release = prefs.release.filter(|s| {
            Version::parse(s).is_ok_and(|v| v > Version::parse(env!("CARGO_PKG_VERSION")).unwrap())
        });
        prefs
    }
    fn save(&self, root: &Path) -> Result<()> {
        data::write(
            &root.join("desktop.json"),
            &serde_json::to_vec_pretty(self)?,
        )
    }
    fn apply(&mut self, app: &AppHandle, root: &Path, key: &str, value: &Value) -> Result<()> {
        let mut next = self.clone();
        match key {
            "startup" => return set_startup(text(value)?),
            "autoBackup" => next.auto_backup = value.as_bool().context("备份选项无效")?,
            "autoCheck" => next.auto_check = value.as_bool().context("更新选项无效")?,
            "shortcut" => {
                let name = text(value)?;
                let new = shortcut(name)?;
                let old = shortcut(&self.shortcut)?;
                let manager = app.global_shortcut();
                let active = manager.is_registered(old);
                if new == old && active {
                    return Ok(());
                }
                manager
                    .register(new)
                    .context("组合键已被占用或不可用，请换一个")?;
                next.shortcut = name.into();
                if let Err(e) = next.save(root) {
                    let _ = manager.unregister(new);
                    return Err(e);
                }
                if active {
                    if let Err(e) = manager.unregister(old) {
                        let _ = manager.unregister(new);
                        self.save(root)?;
                        return Err(e.into());
                    }
                }
                *self = next;
                return Ok(());
            }
            _ => bail!("未知桌面设置"),
        }
        next.save(root)?;
        *self = next;
        Ok(())
    }
}

const AUTO_PREFIX: &str = "AIBench-Lite-auto-";

fn backup_dir(root: &Path) -> PathBuf {
    root.join("auto-backups")
}

fn snapshots(root: &Path) -> Result<Vec<NaiveDate>> {
    let dir = backup_dir(root);
    if !dir.exists() {
        return Ok(vec![]);
    }
    let mut dates = vec![];
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        if !entry.file_type()?.is_file() {
            continue;
        }
        let name = entry.file_name();
        let Some(date) = name
            .to_str()
            .and_then(|s| s.strip_prefix(AUTO_PREFIX))
            .and_then(|s| s.strip_suffix(".zip"))
        else {
            continue;
        };
        if let Ok(day) = date.parse::<NaiveDate>() {
            if day.to_string() == date {
                dates.push(day);
            }
        }
    }
    dates.sort();
    Ok(dates)
}

pub fn daily_backup(root: &Path, today: NaiveDate) -> Result<()> {
    let dir = backup_dir(root);
    let path = |d: NaiveDate| dir.join(format!("{AUTO_PREFIX}{d}.zip"));
    if path(today).is_file() {
        return Ok(());
    }
    fs::create_dir_all(&dir)?;
    let config = Config::load(root)?;
    if config.archive_path.exists() {
        ensure!(
            !dir.canonicalize()?
                .starts_with(config.archive_path.canonicalize()?),
            "请将归档目录移出自动备份目录的上级路径，避免重复打包"
        );
    }
    let temp = tempfile::tempdir_in(&dir)?;
    let staged = temp.path().join("snapshot.zip");
    packages::create(root, &config, &staged, false)?;
    packages::inspect(&staged)?;
    fs::rename(staged, path(today))?;
    // Only rotate files in the managed directory after a successful snapshot.
    for date in snapshots(root)?.into_iter().rev().skip(7) {
        fs::remove_file(path(date))?;
    }
    Ok(())
}

pub fn newest(releases: &Value) -> Result<Option<Version>> {
    let list = releases.as_array().context("GitHub 返回的版本列表无效")?;
    let current = Version::parse(env!("CARGO_PKG_VERSION"))?;
    Ok(list
        .iter()
        .filter(|r| r["draft"] == false && r["prerelease"] == false)
        .flat_map(|r| r["assets"].as_array().into_iter().flatten())
        .filter_map(|a| {
            let name = a["name"].as_str()?;
            let version = name
                .strip_prefix("AIBench-Lite-")?
                .strip_suffix("-Setup-x64.exe")?;
            Version::parse(version).ok()
        })
        .filter(|v| v.pre.is_empty() && v > &current)
        .max())
}

fn fetch_release() -> Result<Option<Version>> {
    let agent = ureq::AgentBuilder::new()
        .tls_connector(Arc::new(native_tls::TlsConnector::new()?))
        .timeout(Duration::from_secs(15))
        .build();
    let response = agent
        .get("https://api.github.com/repos/GuJiaWen777/AIBench/releases?per_page=50")
        .set(
            "User-Agent",
            concat!("AIBench-Lite/", env!("CARGO_PKG_VERSION")),
        )
        .call()
        .context("无法访问 GitHub，请稍后重试")?;
    newest(&serde_json::from_reader(
        response.into_reader().take(4 << 20),
    )?)
}

fn check_release(state: &State) {
    let result = fetch_release();
    let mut prefs = state.desktop.lock().unwrap();
    prefs.check_error = result.as_ref().err().map(ToString::to_string);
    if let Ok(version) = result {
        prefs.last_check = Some(Local::now().date_naive().to_string());
        prefs.release = version.map(|v| v.to_string());
        if let Err(e) = prefs.save(&state.root) {
            prefs.check_error = Some(format!("无法保存检查结果：{e}"));
        }
    }
}

fn background(app: &AppHandle) {
    let state = app.state::<State>();
    let today = Local::now().date_naive();
    let prefs = state.desktop.lock().unwrap().clone();
    if prefs.auto_backup {
        let _lock = state.data_lock.write().unwrap();
        if state.desktop.lock().unwrap().auto_backup {
            let error = daily_backup(&state.root, today)
                .err()
                .map(|e| e.to_string());
            state.desktop.lock().unwrap().backup_error = error;
        }
    }
    if prefs.auto_check && prefs.last_check != Some(today.to_string()) {
        check_release(&state);
    }
    if prefs.auto_backup || prefs.auto_check {
        let _ = app.emit("desktop:changed", ());
    }
}

pub fn schedule(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            let handle = app.clone();
            let _ = tauri::async_runtime::spawn_blocking(move || background(&handle)).await;
            tokio::time::sleep(Duration::from_secs(1800)).await;
        }
    });
}

pub fn handle(app: &AppHandle, state: &State, ch: &str, args: &Value) -> Result<Value> {
    match ch {
        "desktop:status" => {
            let prefs = state.desktop.lock().unwrap().clone();
            return Ok(json!({
                "startup":startup().unwrap_or("unknown"),
                "shortcut":prefs.shortcut,
                "registered":app.global_shortcut().is_registered(prefs.shortcut.as_str()),
                "version":env!("CARGO_PKG_VERSION"),
                "autoBackup":prefs.auto_backup,
                "lastBackup":snapshots(&state.root).ok().and_then(|s|s.last().map(ToString::to_string)),
                "backupError":prefs.backup_error,
                "autoCheck":prefs.auto_check,
                "lastCheck":prefs.last_check,
                "checkError":prefs.check_error,
                "available":prefs.release
            }));
        }
        "desktop:set" => {
            let key = text(&args[0])?;
            state
                .desktop
                .lock()
                .unwrap()
                .apply(app, &state.root, key, &args[1])?;
            if matches!(key, "autoBackup" | "autoCheck") && args[1] == true {
                let app = app.clone();
                tauri::async_runtime::spawn_blocking(move || background(&app));
            }
        }
        "desktop:openBackups" => {
            let dir = backup_dir(&state.root);
            fs::create_dir_all(&dir)?;
            std::process::Command::new("explorer.exe")
                .arg(dir)
                .spawn()?;
        }
        "desktop:check" => check_release(state),
        "desktop:releases" => {
            std::process::Command::new("explorer.exe")
                .arg(RELEASES)
                .spawn()?;
        }
        _ => bail!("未知桌面操作"),
    }
    app.emit("desktop:changed", ())?;
    Ok(Value::Null)
}
