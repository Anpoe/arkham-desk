#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]
use serde_json::{json, Value};
use std::{
    fs::{self, File},
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::Mutex,
    thread,
};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, TrayIconBuilder, TrayIconEvent},
    Manager, RunEvent, WebviewUrl, WebviewWindowBuilder,
};

struct Panel {
    child: Mutex<Child>,
    status: Mutex<Value>,
}
impl Panel {
    fn send(&self, action: &str) -> Result<(), String> {
        let mut child = self.child.lock().unwrap();
        let pipe = child.stdin.as_mut().ok_or("管理进程已退出")?;
        writeln!(pipe, "{}", action).map_err(|_| "管理进程已退出，请重新打开 ARKHAM".into())
    }
}
fn play_request(args: impl Iterator<Item = String>) -> Option<String> {
    args.filter_map(|arg| arg.strip_prefix("--play:").map(str::to_owned))
        .find(|s| {
            s.split_once(':').is_some_and(|(intent, title)| {
                matches!(intent, "resume" | "new")
                    && (2..=1024).contains(&title.len())
                    && title.len() % 2 == 0
                    && title.bytes().all(|b| b.is_ascii_hexdigit())
            })
        })
        .map(|s| format!("play:{s}"))
}
fn show(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}
#[tauri::command]
fn panel(app: tauri::AppHandle, action: String) -> Result<Value, String> {
    let state = app.state::<Panel>();
    #[cfg(feature = "smoke")]
    eprintln!("Panel {action}: {}", state.status.lock().unwrap()["phase"]);
    match action.as_str() {
        "status" => {}
        "quit" => app.exit(0),
        "start" | "stop" | "restart" | "open" | "auto" | "browser" | "tray" | "folder"
        | "backup" | "backups" | "logs" | "update" | "release" | "takeover" | "copy" | "lan"
        | "stop-lan" | "cloud" | "stop-cloud" | "copy-lan" | "copy-cloud" | "open-lan"
        | "open-cloud" => state.send(&action)?,
        _ => return Err("未知操作".into()),
    }
    let data = state.status.lock().unwrap().clone();
    Ok(data)
}
fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    if std::env::args().any(|v| v == "--stop") {
        app.handle().exit(0);
        return Ok(());
    }
    let resources = app.path().resource_dir()?;
    let workspace = if cfg!(feature = "live") {
        // Both stage/panel and target/{debug,release} sit below desktop.
        std::env::current_exe()?
            .ancestors()
            .nth(3)
            .filter(|dir| dir.join("manager.py").is_file())
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")))
    } else {
        PathBuf::new()
    };
    let root = if cfg!(feature = "live") {
        workspace.join("stage/service")
    } else {
        resources.join("service")
    };
    let home = if cfg!(feature = "smoke") {
        PathBuf::from(std::env::var("ARKHAM_TEST_HOME")?)
    } else if cfg!(windows) && !cfg!(feature = "live") && resources.join("portable.flag").exists() {
        resources.join("profile")
    } else {
        app.path().app_local_data_dir()?
    };
    fs::create_dir_all(&home)?;
    let mut cmd = Command::new(root.join(if cfg!(windows) {
        "python/pythonw.exe"
    } else {
        "python/bin/python3.12"
    }));
    cmd.current_dir(&root)
        .args(["-I", "-B", "-X", "utf8"])
        .arg(if cfg!(feature = "live") {
            workspace.join("manager.py")
        } else {
            root.join("manager.py")
        })
        .arg(&home)
        .arg(std::env::current_exe()?)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(File::create(home.join("manager.log"))?);
    if cfg!(feature = "live") {
        cmd.arg("--workspace");
    }
    if cfg!(feature = "smoke") {
        cmd.arg("--smoke");
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd.spawn()?;
    let stdout = child.stdout.take().unwrap();
    app.manage(Panel {
        child: Mutex::new(child),
        status: Mutex::new(json!({"phase":"starting","tray":true})),
    });
    if let Some(request) = play_request(std::env::args()) {
        let _ = app.state::<Panel>().send(&request);
    } else if std::env::args().any(|v| v == "--open") {
        let _ = app.state::<Panel>().send("open");
    }
    let handle = app.handle().clone();
    thread::spawn(move || {
        let state = handle.state::<Panel>();
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Ok(data) = serde_json::from_str::<Value>(&line) {
                *state.status.lock().unwrap() = data;
            }
        }
        *state.status.lock().unwrap() =
            json!({"phase":"error","error":"管理进程已退出，请查看 manager.log 并重新启动。"});
    });
    // The smoke test waits for JavaScript polling. A hidden WKWebView can suspend timers.
    let hidden = cfg!(all(feature = "smoke", not(target_os = "macos")))
        || std::env::args().any(|v| v == "--background");
    let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
        .title("ARKHAM")
        .inner_size(528., 690.)
        .min_inner_size(365., 480.)
        .visible(!hidden)
        .center()
        .disable_drag_drop_handler()
        .on_navigation(|url| {
            matches!(
                (url.scheme(), url.host_str()),
                ("tauri", Some("localhost")) | ("http", Some("tauri.localhost"))
            )
        })
        .build()?;
    let w = window.clone();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            if w.state::<Panel>().status.lock().unwrap()["tray"]
                .as_bool()
                .unwrap_or(false)
            {
                api.prevent_close();
                let _ = w.hide();
            }
        }
    });
    let menu = Menu::new(app)?;
    for (id, label) in [
        ("open", "打开 ARKHAM"),
        ("panel", "管理面板"),
        ("start", "启动服务"),
        ("restart", "重启服务"),
        ("stop", "停止服务"),
        ("quit", "退出 ARKHAM"),
    ] {
        if id == "start" || id == "quit" {
            menu.append(&PredefinedMenuItem::separator(app)?)?;
        }
        menu.append(&MenuItem::with_id(app, id, label, true, None::<&str>)?)?;
    }
    let tray = TrayIconBuilder::new()
        .icon(app.default_window_icon().unwrap().clone())
        .tooltip("ARKHAM")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id.as_ref() {
            "panel" => show(app),
            "quit" => app.exit(0),
            action => {
                let _ = app.state::<Panel>().send(action);
            }
        })
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            } = e
            {
                show(tray.app_handle());
            }
            #[cfg(target_os = "macos")]
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                ..
            } = e
            {
                show(tray.app_handle());
            }
        })
        .build(app)?;
    if cfg!(feature = "smoke") {
        tray.set_visible(false)?;
    }

    Ok(())
}
fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if args.iter().any(|v| v == "--stop") {
                if let Some(panel) = app.try_state::<Panel>() {
                    let _ = panel.send("stop");
                }
            } else if let Some(request) = play_request(args.iter().cloned()) {
                if let Some(panel) = app.try_state::<Panel>() {
                    let _ = panel.send(&request);
                }
            } else if args.iter().any(|v| v == "--open") {
                if let Some(panel) = app.try_state::<Panel>() {
                    let _ = panel.send("open");
                }
            } else if !args.iter().any(|v| v == "--background") {
                show(app);
            }
        }))
        .invoke_handler(tauri::generate_handler![panel])
        .setup(setup)
        .build(tauri::generate_context!())
        .expect("ARKHAM")
        .run(|app, event| match event {
            RunEvent::Exit => {
                if let Some(state) = app.try_state::<Panel>() {
                    let mut child = state.child.lock().unwrap();
                    drop(child.stdin.take());
                    let _ = child.wait();
                }
            }
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => show(app),
            _ => {}
        });
}
