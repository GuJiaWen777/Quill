use crate::{
    backup,
    data::{self, Config},
    skills::linked,
    State,
};
use anyhow::{bail, ensure, Context, Result};
use serde_json::{json, Value};
use std::{
    env,
    path::{Path, PathBuf},
    process::Command,
    sync::mpsc,
    time::Duration,
};
use tauri::{AppHandle, Manager};
use webview2_com::{
    ClearBrowsingDataCompletedHandler,
    Microsoft::Web::WebView2::Win32::{
        ICoreWebView2Profile2, ICoreWebView2_13, COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE,
    },
};
use windows_core::Interface;
use winreg::{enums::HKEY_CURRENT_USER, RegKey};

fn size(root: &Path) -> u64 {
    if linked(root) {
        return 0;
    }
    walkdir::WalkDir::new(root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| !linked(e.path()))
        .flatten()
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| e.metadata().ok())
        .map(|m| m.len())
        .sum()
}

pub fn storage(app: &AppHandle, state: &State) -> Result<Value> {
    let root = &state.root;
    let cfg = Config::load(root)?;
    let browser = match env::var_os("WEBVIEW2_USER_DATA_FOLDER") {
        Some(path) => PathBuf::from(path),
        None => app.path().app_local_data_dir()?,
    };
    let db: u64 = ["quill.db", "quill.db-wal", "quill.db-shm"]
        .iter()
        .map(|p| size(&root.join(p)))
        .sum();
    Ok(json!({"database":db,"archive":size(&cfg.archive_path),
        "backups":size(&backup::backup_dir(root)), "library":size(&root.join("skill-library.git")),
        "cache":size(&browser.join("EBWebView/Default/Cache"))}))
}

// The WebView owns the cache. Never remove the profile, local storage, or cookies.
fn clear_cache(app: &AppHandle) -> Result<()> {
    let window = app
        .get_webview_window("main")
        .context("Window unavailable")?;
    let (tx, rx) = mpsc::channel();
    window.with_webview(move |w| {
        let start = || -> windows_core::Result<()> {
            let done = tx.clone();
            let callback = ClearBrowsingDataCompletedHandler::create(Box::new(move |result| {
                let _ = done.send(result.is_ok());
                Ok(())
            }));
            unsafe {
                let profile: ICoreWebView2Profile2 = w
                    .controller()
                    .CoreWebView2()?
                    .cast::<ICoreWebView2_13>()?
                    .Profile()?
                    .cast()?;
                profile.ClearBrowsingData(COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE, &callback)
            }
        };
        if start().is_err() {
            let _ = tx.send(false);
        }
    })?;
    ensure!(
        rx.recv_timeout(Duration::from_secs(30)).unwrap_or(false),
        "清理缓存失败，请更新 WebView2 后重试。"
    );
    Ok(())
}

pub fn uninstaller(state: &State) -> Option<PathBuf> {
    if state.portable || data::custom_root().is_some() {
        return None;
    }
    let exe = env::current_exe().ok()?;
    let folder = exe.parent()?;
    let target = folder.join("uninstall.exe");
    let entry = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Quill")
        .ok()?;
    let path: String = entry.get_value("InstallLocation").ok()?;
    let command: String = entry.get_value("UninstallString").ok()?;
    (Path::new(path.trim_matches('"')) == folder
        && Path::new(command.trim_matches('"')) == target
        && !linked(&target)
        && target.is_file())
    .then_some(target)
}

pub fn action(app: &AppHandle, state: &State, action: &str) -> Result<Value> {
    let url = match action {
        "quit" => {
            let _lock = state.data_lock.write().unwrap();
            app.exit(0);
            return Ok(Value::Null);
        }
        "cache" => {
            clear_cache(app)?;
            return Ok(Value::Null);
        }
        "uninstall" => {
            let exe = uninstaller(state).context("当前实例不支持卸载。")?;
            let _lock = state.data_lock.write().unwrap();
            Command::new(exe).spawn()?;
            app.exit(0);
            return Ok(Value::Null);
        }
        "data" => state.root.clone(),
        "install" => env::current_exe()?
            .parent()
            .context("Missing directory")?
            .to_owned(),
        "repository" => "https://github.com/GuJiaWen777/Quill".into(),
        "issues" => "https://github.com/GuJiaWen777/Quill/issues".into(),
        "notices" => env::current_exe()?.with_file_name("GIT-NOTICES.txt"),
        _ => bail!("Unsupported action"),
    };
    Command::new("explorer.exe").arg(url).spawn()?;
    Ok(Value::Null)
}
