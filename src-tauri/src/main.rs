#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod updates;
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Write},
    process::{Child, Command, Stdio},
    sync::Mutex,
    time::Duration,
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Manager,
};
use uuid::Uuid;

#[cfg(target_os = "macos")]
fn idle() -> f64 {
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventSourceSecondsSinceLastEventType(state: i32, event: u32) -> f64;
    }
    unsafe { CGEventSourceSecondsSinceLastEventType(0, u32::MAX) }
}
#[cfg(windows)]
fn idle() -> f64 {
    #[repr(C)]
    struct Info {
        size: u32,
        time: u32,
    }
    #[link(name = "user32")]
    extern "system" {
        fn GetLastInputInfo(i: *mut Info) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetTickCount() -> u32;
    }
    let mut i = Info { size: 8, time: 0 };
    unsafe {
        if GetLastInputInfo(&mut i) == 0 {
            return 300.0;
        };
        GetTickCount().wrapping_sub(i.time) as f64 / 1000.0
    }
}
#[cfg(not(any(windows, target_os = "macos")))]
fn idle() -> f64 {
    300.0
}
struct Worker {
    url: String,
    token: String,
    child: Mutex<Child>,
}
impl Worker {
    fn stop(&self) {
        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    fn post(&self, b: Value) -> Result<Value, String> {
        ureq::post(&self.url)
            .timeout(Duration::from_secs(120))
            .set("Authorization", &format!("Bearer {}", self.token))
            .send_json(b)
            .map_err(|_| "Collector unavailable. Restart WDHD.")?
            .into_json()
            .map_err(|_| "Invalid response".into())
    }
}
#[tauri::command]
async fn request(app: tauri::AppHandle, body: Value) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<Worker>().post(body))
        .await
        .map_err(|e| e.to_string())?
}
fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![request])
        .setup(|app| {
            let dir = app.path().app_local_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let entry = keyring::Entry::new("dev.wdhd.desktop", "vault")?;
            let key = match entry.get_password() {
                Ok(s) => s,
                Err(keyring::Error::NoEntry) => {
                    let s = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
                    entry.set_password(&s)?;
                    s
                }
                Err(e) => return Err(e.into()),
            };
            let token = Uuid::new_v4().to_string();
            let resources = if cfg!(debug_assertions) {
                std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources")
            } else {
                app.path().resource_dir()?.join("resources")
            };
            let mut cmd =
                Command::new(resources.join(if cfg!(windows) { "node.exe" } else { "node" }));
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x08000000);
            }
            #[cfg(target_os = "macos")]
            cmd.env(
                "PATH",
                format!(
                    "/opt/homebrew/bin:/usr/local/bin:{}/.local/share/mise/shims:{}",
                    std::env::var("HOME")?,
                    std::env::var("PATH")?
                ),
            );
            let mut child = cmd
                .arg(resources.join("agent.cjs"))
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .spawn()?;
            writeln!(
                child.stdin.as_mut().unwrap(),
                "{}",
                json!({"dir":dir,"token":token,"key":key})
            )?;
            let mut url = String::new();
            BufReader::new(child.stdout.take().unwrap()).read_line(&mut url)?;
            if !url.starts_with("http://127.0.0.1:") {
                return Err("Collector could not start".into());
            }
            app.manage(Worker {
                url: format!("{}/desktop", url.trim()),
                token,
                child: Mutex::new(child),
            });
            let open = MenuItem::with_id(app, "open", "Show WDHD", true, None::<&str>)?;
            let pause = MenuItem::with_id(app, "pause", "Pause locally", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit WDHD", true, None::<&str>)?;
            let enabled = app.config().plugins.0["updater"]["pubkey"]
                .as_str()
                .is_some_and(|key| !key.is_empty());
            let updater = updates::Updates::new(app.handle(), enabled)?;
            let menu = Menu::with_items(
                app,
                &[&open, &pause, &updater.check, &updater.automatic, &quit],
            )?;
            app.manage(updater);
            if enabled {
                updates::schedule(app.handle().clone());
            }
            let label = pause.clone();
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&menu)
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "open" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                    "pause" => {
                        if let Ok(v) = app.state::<Worker>().post(json!({"op":"toggle"})) {
                            let _ = label.set_text(if v["localPause"] == true {
                                "Clear local pause"
                            } else {
                                "Pause locally"
                            });
                        }
                    }
                    "update" => updates::check(app, true),
                    "auto-update" => app.state::<updates::Updates>().save(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            let handle = app.handle().clone();
            std::thread::spawn(move || loop {
                if let Ok(v) = handle
                    .state::<Worker>()
                    .post(json!({"op":"idle","idle":idle()}))
                {
                    let _ = pause.set_text(if v["localPause"] == true {
                        "Clear local pause"
                    } else {
                        "Pause locally"
                    });
                }
                std::thread::sleep(Duration::from_secs(15));
            });
            Ok(())
        })
        .on_window_event(|w, e| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                api.prevent_close();
                let _ = w.hide();
            }
        })
        .build(tauri::generate_context!())
        .expect("WDHD startup failed")
        .run(|app, e| {
            if let tauri::RunEvent::Exit = e {
                app.state::<Worker>().stop();
            }
        });
}
