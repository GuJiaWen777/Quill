use crate::{
    backup,
    data::{self, text},
    State,
};
use anyhow::{bail, ensure, Context, Result};
use chrono::Local;
use semver::Version;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{ErrorKind, Read},
    path::Path,
    sync::Arc,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Modifiers, Shortcut};
use winreg::{enums::HKEY_CURRENT_USER, RegKey};

const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const ENTRY: &str = "Quill (jiawen)";
const RELEASES: &str = "https://github.com/GuJiaWen777/Quill/releases";

pub(super) fn startup_command(exe: &Path, silent: bool) -> String {
    format!(
        "\"{}\"{}",
        exe.display(),
        if silent { " --silent" } else { "" }
    )
}

fn startup(portable: bool) -> Result<&'static str> {
    if portable || data::custom_root().is_some() {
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

fn set_startup(mode: &str, portable: bool) -> Result<()> {
    ensure!(matches!(mode, "off" | "normal" | "silent"), "启动方式无效");
    ensure!(startup(portable)? != "portable", "隔离配置不修改系统启动项");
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
    pub language: String,
    pub close_action: String,
    pub retention: usize,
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
            language: "zh-CN".into(),
            close_action: "tray".into(),
            retention: 7,
            auto_backup: false,
            auto_check: false,
            backup_error: None,
            release: None,
            last_check: None,
            check_error: None,
        }
    }
}

pub fn system_english() -> bool {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetUserDefaultUILanguage() -> u16;
    }
    // Low ten bits contain the primary language ID. All Chinese locales use zh-CN.
    (unsafe { GetUserDefaultUILanguage() } & 0x03ff) != 4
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
        if !matches!(prefs.language.as_str(), "system" | "zh-CN" | "en") {
            prefs.language = "zh-CN".into();
        }
        if !matches!(prefs.close_action.as_str(), "tray" | "exit" | "ask") {
            prefs.close_action = "tray".into();
        }
        if !(1..=365).contains(&prefs.retention) {
            prefs.retention = 7;
        }
        if shortcut(&prefs.shortcut).is_err() {
            prefs.shortcut = Self::default().shortcut;
        }
        prefs.release = prefs.release.filter(|s| {
            Version::parse(s).is_ok_and(|v| v > Version::parse(env!("CARGO_PKG_VERSION")).unwrap())
        });
        prefs
    }
    pub fn initial(root: &Path, fresh: bool) -> Result<Self> {
        let mut prefs = Self::load(root);
        if fresh && !root.join("desktop.json").exists() {
            prefs.language = "system".into();
            prefs.save(root)?;
        }
        Ok(prefs)
    }
    pub fn english(&self) -> bool {
        match self.language.as_str() {
            "en" => true,
            "system" => system_english(),
            _ => false,
        }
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
            "language" => {
                let lang = text(value)?;
                ensure!(
                    matches!(lang, "system" | "zh-CN" | "en"),
                    "Invalid language"
                );
                next.language = lang.to_owned();
            }
            "closeAction" => {
                let action = text(value)?;
                ensure!(
                    matches!(action, "tray" | "exit" | "ask"),
                    "Invalid close action"
                );
                next.close_action = action.to_owned();
            }
            "retention" => {
                next.retention = value
                    .as_u64()
                    .filter(|n| (1..=365).contains(n))
                    .context("Invalid backup count")? as usize
            }
            "startup" => return set_startup(text(value)?, app.state::<State>().portable),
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

pub fn newest(releases: &Value, portable: bool) -> Result<Option<Version>> {
    let list = releases.as_array().context("GitHub 返回的版本列表无效")?;
    let current = Version::parse(env!("CARGO_PKG_VERSION"))?;
    let suffix = if portable {
        "-Portable-x64.zip"
    } else {
        "-Setup-x64.exe"
    };
    Ok(list
        .iter()
        .filter(|r| r["draft"] == false && r["prerelease"] == false)
        .flat_map(|r| r["assets"].as_array().into_iter().flatten())
        .filter_map(|a| {
            let name = a["name"].as_str()?;
            let version = name.strip_prefix("Quill-")?.strip_suffix(suffix)?;
            Version::parse(version).ok()
        })
        .filter(|v| v.pre.is_empty() && v > &current)
        .max())
}

fn fetch_release(portable: bool) -> Result<Option<Version>> {
    let agent = ureq::AgentBuilder::new()
        .tls_connector(Arc::new(native_tls::TlsConnector::new()?))
        .timeout(Duration::from_secs(15))
        .build();
    let response = agent
        .get("https://api.github.com/repos/GuJiaWen777/Quill/releases?per_page=50")
        .set("User-Agent", concat!("Quill/", env!("CARGO_PKG_VERSION")))
        .call()
        .context("无法访问 GitHub，请稍后重试")?;
    newest(
        &serde_json::from_reader(response.into_reader().take(4 << 20))?,
        portable,
    )
}

fn check_release(state: &State) {
    let result = fetch_release(state.portable);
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
        let current = state.desktop.lock().unwrap().clone();
        if current.auto_backup {
            let error = backup::daily_backup(&state.root, today, current.retention)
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
                "portable":state.portable,
                "installed":crate::maintenance::uninstaller(state).is_some(),
                "language":prefs.language,
                "locale":if prefs.english(){"en"}else{"zh-CN"},
                "closeAction":prefs.close_action,
                "retention":prefs.retention,
                "startup":startup(state.portable).unwrap_or("unknown"),
                "shortcut":prefs.shortcut,
                "registered":app.global_shortcut().is_registered(prefs.shortcut.as_str()),
                "version":env!("CARGO_PKG_VERSION"),
                "autoBackup":prefs.auto_backup,
                "lastBackup":backup::last_backup(&state.root),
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
            if key == "language" {
                let en = state.desktop.lock().unwrap().english();
                crate::refresh_tray(app, en)?;
            }
            if matches!(key, "autoBackup" | "autoCheck") && args[1] == true {
                let app = app.clone();
                tauri::async_runtime::spawn_blocking(move || background(&app));
            }
        }
        "desktop:storage" => return crate::maintenance::storage(app, state),
        "desktop:action" => return crate::maintenance::action(app, state, text(&args[0])?),
        "desktop:openBackups" => {
            let dir = backup::backup_dir(&state.root);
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
