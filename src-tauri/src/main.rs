#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod backup;
mod data;
mod desktop;
mod health;
mod imports;
mod library;
mod library_git;
mod maintenance;
mod marketplace;
mod platforms;
mod prompts;
mod skills;
#[cfg(test)]
mod tests;
mod updates;
#[cfg(test)]
mod updates_tests;
mod zip_extract;

use anyhow::{bail, Context, Result};
use data::{text, Config};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde_json::{json, Value};
use std::{
    env,
    path::PathBuf,
    sync::{Mutex, RwLock},
};
use tauri::{
    menu::MenuBuilder,
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

struct State {
    root: PathBuf,
    portable: bool,
    desktop: Mutex<desktop::Preferences>,
    watcher: Mutex<Option<RecommendedWatcher>>,
    staging: marketplace::Staging,
    updates: updates::Staging,
    data_lock: RwLock<()>,
    library: Mutex<()>,
}

fn watch(app: &AppHandle, cfg: &Config) -> Result<()> {
    let state = app.state::<State>();
    let mut current = state.watcher.lock().unwrap();
    if app.get_webview_window("main").is_none() {
        *current = None;
        return Ok(());
    }
    let handle = app.clone();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        if let Ok(e) = event {
            if !e.kind.is_access() {
                let _ = handle.emit("skills:changed", ());
            }
        }
    })?;
    for fw in cfg.active_frameworks() {
        if fw.path.is_dir() {
            let _ = watcher.watch(&fw.path, RecursiveMode::Recursive);
        }
    }
    *current = Some(watcher);
    Ok(())
}

// WebView2 creation must be initiated outside synchronous menu and hotkey callbacks.
fn schedule_window(app: &AppHandle, open: fn(&AppHandle) -> tauri::Result<()>) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(error) = open(&app) {
            eprintln!("打开窗口失败: {error}");
        }
    });
}

fn open_main(app: &AppHandle) -> tauri::Result<()> {
    if let Some(w) = app.get_webview_window("main") {
        w.unminimize()?;
        w.show()?;
        w.set_focus()?;
    } else {
        WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?.build()?;
        if let Ok(cfg) = Config::load(&app.state::<State>().root) {
            let _ = watch(app, &cfg);
        }
    }
    Ok(())
}

fn quick(app: &AppHandle) -> tauri::Result<()> {
    if let Some(w) = app.get_webview_window("quick") {
        return w.destroy();
    }
    WebviewWindowBuilder::new(app, "quick", WebviewUrl::App("index.html?quick=1".into()))
        .title(if app.state::<State>().desktop.lock().unwrap().english() {
            "Quill · Quick copy"
        } else {
            "Quill · 快速复制 Prompt"
        })
        .inner_size(680., 460.)
        .resizable(false)
        .decorations(false)
        .shadow(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .center()
        .focused(true)
        .build()?;
    Ok(())
}

fn tray_menu(app: &AppHandle, en: bool) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    MenuBuilder::new(app)
        .text("open", if en { "Open Quill" } else { "打开 Quill" })
        .text(
            "quick",
            if en {
                "Quick copy"
            } else {
                "快速复制 Prompt"
            },
        )
        .separator()
        .text("quit", if en { "Quit" } else { "退出" })
        .build()
}

fn tray_hint(en: bool) -> &'static str {
    if en {
        "Quill · Click to copy, right-click for menu"
    } else {
        "Quill · 左键快速复制，右键打开菜单"
    }
}

fn refresh_tray(app: &AppHandle, en: bool) -> tauri::Result<()> {
    if let Some(tray) = app.tray_by_id("quill") {
        tray.set_menu(Some(tray_menu(app, en)?))?;
        tray.set_tooltip(Some(tray_hint(en)))?;
    }
    if let Some(w) = app.get_webview_window("quick") {
        w.set_title(if en {
            "Quill · Quick copy"
        } else {
            "Quill · 快速复制 Prompt"
        })?;
    }
    Ok(())
}

fn dispatch(app: &AppHandle, ch: &str, a: &Value) -> Result<Value> {
    let state = app.state::<State>();
    let root = &state.root;
    match ch {
        "app:relaunch" => app.restart(),
        _ if ch.starts_with("desktop:") => return desktop::handle(app, &state, ch, a),
        "library:environment" => return Ok(library_git::environment()),
        "library:setup" => {
            library_git::setup(data::text(&a[0])?)?;
            return Ok(Value::Null);
        }
        "library:run" => return library::handle(app, &state, &a[0]),
        "prompts:previewImport" => return imports::preview(&a[0]),
        "quick:show" => {
            quick(app)?;
            return Ok(Value::Null);
        }
        "quick:hide" => {
            if let Some(w) = app.get_webview_window("quick") {
                w.destroy()?;
            }
            return Ok(Value::Null);
        }
        "shell:pickDirectory" => return Ok(json!(rfd::FileDialog::new().pick_folder())),
        "shell:pickFile" | "backup:pick" => {
            return Ok(json!(rfd::FileDialog::new()
                .add_filter("Zip", &["zip"])
                .pick_file()))
        }
        _ => {}
    }
    // Keep snapshots and multi-file writes exclusive, but allow parallel reads.
    let read_only = matches!(
        ch,
        "config:get"
            | "backup:info"
            | "backup:inspect"
            | "skills:get"
            | "skills:openFolder"
            | "skills:copies"
            | "skills:list"
            | "skills:preview"
            | "updates:preview"
            | "updates:discard"
            | "skills:diff"
            | "archive:list"
            | "health:check"
            | "prompts:list"
            | "prompts:listCategories"
            | "prompts:listRevisions"
    );
    let _write = (!read_only && !matches!(ch, "marketplace:inspectGithub" | "updates:check"))
        .then(|| state.data_lock.write().unwrap());
    let _read = read_only.then(|| state.data_lock.read().unwrap());
    let mut cfg = Config::load(root)?;
    let v = match ch {
        "config:get" => return cfg.for_ui(),
        "config:update" => {
            let mut updated = json!(cfg);
            for (k, v) in a[0].as_object().context("设置格式错误")? {
                if !matches!(
                    k.as_str(),
                    "skillSources"
                        | "independentSkills"
                        | "platformReviews"
                        | "platformDefaults"
                        | "detectedPlatforms"
                        | "activeRoots"
                ) {
                    updated[k] = v.clone();
                }
            }
            let previous = cfg.frameworks.clone();
            cfg = serde_json::from_value(updated)?;
            cfg.skill_sources.retain(|b| {
                previous.iter().any(|old| {
                    old.id == b.framework_id
                        && cfg
                            .frameworks
                            .iter()
                            .any(|f| f.id == old.id && f.path == old.path)
                })
            });
            cfg.save(root)?;
            if a[0]["frameworks"].is_array() || a[0]["disabledPlatforms"].is_array() {
                watch(app, &cfg)?;
            }
            app.emit("theme:changed", ())?;
            cfg.for_ui()?
        }
        "skills:setPlatformReview" => {
            skills::set_platform_review(
                &mut cfg,
                data::text(&a[0])?,
                data::text(&a[1])?,
                a[2].as_bool().context("请选择是否确认平台适配。")?,
            )?;
            cfg.save(root)?;
            Value::Null
        }
        "skills:setIndependent" => {
            let name = skills::segment(data::text(&a[0])?)?;
            if a[1].as_bool().context("请选择是否独立管理。")? {
                cfg.independent_skills.insert(name.into());
            } else {
                cfg.independent_skills.remove(name);
            }
            cfg.save(root)?;
            Value::Null
        }
        "health:check" => health::scan(root, &cfg, None)?,
        "health:fix" => health::scan(root, &cfg, Some(text(&a[0])?))?,
        _ if ch.starts_with("prompts:") => prompts::handle(root, &cfg, ch, a)?,
        _ if ch.starts_with("skills:") || ch.starts_with("archive:") => {
            let result = skills::handle(&cfg, ch, a)?;
            updates::reconcile(root, &mut cfg, ch, a, &result)?;
            result
        }
        _ if ch.starts_with("marketplace:") => {
            marketplace::handle(root, &mut cfg, &state.staging, ch, a)?
        }
        _ if ch.starts_with("updates:") => updates::handle(root, &mut cfg, &state.updates, ch, a)?,
        _ if ch.starts_with("backup:") => backup::handle(root, &cfg, ch, a)?,
        _ => bail!("未知命令"),
    };
    if ch == "backup:restore" {
        app.emit("theme:changed", ())?;
    }
    if matches!(
        ch,
        "backup:restore"
            | "health:fix"
            | "skills:create"
            | "skills:installFromZip"
            | "skills:installFromPath"
            | "archive:restore"
            | "marketplace:installGithub"
            | "updates:apply"
            | "skills:sync"
    ) {
        watch(app, &Config::load(root)?)?;
    }
    if matches!(
        ch,
        "updates:bind"
            | "skills:setIndependent"
            | "skills:setPlatformReview"
            | "skills:repair"
            | "skills:update"
            | "skills:remove"
            | "skills:create"
            | "backup:restore"
            | "health:fix"
    ) || v["installed"].is_array()
    {
        app.emit("skills:changed", ())?;
    }
    Ok(v)
}

#[tauri::command]
async fn request(app: AppHandle, channel: String, args: Value) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        dispatch(&app, &channel, &args).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn main() {
    // Set these before starting Tauri or WebView2. Explicit test profiles take precedence.
    let exe = env::current_exe().expect("无法确定应用目录");
    let mut profile = data::custom_root();
    let portable = exe.with_file_name("portable.txt").is_file() && profile.is_none();
    if portable {
        let root = exe.with_file_name("data");
        if let Err(e) =
            std::fs::create_dir_all(&root).and_then(|_| tempfile::tempfile_in(&root).map(drop))
        {
            let english = desktop::system_english();
            rfd::MessageDialog::new()
                .set_title(if english {
                    "Quill Portable"
                } else {
                    "Quill 便携版"
                })
                .set_description(if english {
                    format!(
                        "Cannot write to {}. Extract to a writable folder first.\n{e}",
                        root.display()
                    )
                } else {
                    format!(
                        "无法写入 {}。请完整解压到可写目录后再启动。\n{e}",
                        root.display()
                    )
                })
                .set_level(rfd::MessageLevel::Error)
                .show();
            return;
        }
        env::set_var("WEBVIEW2_USER_DATA_FOLDER", root.join("webview"));
        profile = Some(root);
    }
    let start_quick = env::args_os().skip(1).any(|arg| arg == "--quick");
    let mut context = tauri::generate_context!();
    // Portable/test profiles must not forward their commands to the user's instance.
    if let Some(profile) = &profile {
        use sha2::{Digest, Sha256};
        let key = Sha256::digest(profile.as_os_str().as_encoded_bytes());
        context
            .config_mut()
            .identifier
            .push_str(&format!(".profile-{:x}", key));
    }
    if start_quick || env::args_os().skip(1).any(|arg| arg == "--silent") {
        context.config_mut().app.windows[0].create = false;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if args.iter().skip(1).any(|arg| arg == "--quick") {
                schedule_window(app, quick);
            } else if !args.iter().skip(1).any(|arg| arg == "--silent") {
                schedule_window(app, open_main);
            }
        }))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _, event| {
                    if event.state == ShortcutState::Pressed {
                        schedule_window(app, quick);
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![request])
        .setup(move |app| {
            let root = match profile {
                Some(root) => root,
                None => data::installed_root(&app.path().data_dir()?)?,
            };
            data::migrate_db(&root)?;
            let fresh = !root.join("config.json").exists();
            let mut cfg = Config::load(&root)?;
            if portable {
                cfg.prepare_portable(&root)?;
            }
            data::db(&root)?;
            let desktop = desktop::Preferences::initial(&root, fresh)?;
            let en = desktop.english();
            let _ = app.global_shortcut().register(desktop.shortcut.as_str());
            app.manage(State {
                desktop: Mutex::new(desktop),
                root,
                portable,
                watcher: Mutex::new(None),
                staging: Mutex::new(None),
                updates: Default::default(),
                data_lock: RwLock::new(()),
                library: Mutex::new(()),
            });
            watch(app.handle(), &cfg)?;
            let menu = tray_menu(app.handle(), en)?;
            TrayIconBuilder::with_id("quill")
                .icon(app.default_window_icon().context("缺少应用图标")?.clone())
                .tooltip(tray_hint(en))
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => {
                        schedule_window(app, open_main);
                    }
                    "quick" => {
                        schedule_window(app, quick);
                    }
                    "quit" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.emit("desktop:quit-requested", ());
                        } else {
                            app.exit(0)
                        }
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if matches!(
                        event,
                        TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        }
                    ) {
                        schedule_window(tray.app_handle(), quick);
                    }
                })
                .build(app)?;
            desktop::schedule(app.handle().clone());
            library::schedule(app.handle().clone());
            if start_quick {
                schedule_window(app.handle(), quick);
            }
            Ok(())
        })
        .on_window_event(|win, event| {
            if win.label() == "main" && matches!(event, WindowEvent::Destroyed) {
                *win.state::<State>().watcher.lock().unwrap() = None;
            }
            if win.label() == "quick" && matches!(event, WindowEvent::Focused(false)) {
                let _ = win.destroy();
            }
        })
        .build(context)
        .expect("无法启动 Quill")
        .run(|_, event| {
            if let tauri::RunEvent::ExitRequested {
                api, code: None, ..
            } = event
            {
                api.prevent_exit();
            }
        });
}
