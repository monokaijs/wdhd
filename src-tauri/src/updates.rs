use crate::Worker;
use std::{
    path::PathBuf,
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::Duration,
};
use tauri::{
    menu::{CheckMenuItem, MenuItem},
    AppHandle, Manager,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_updater::UpdaterExt;

static CHECKING: AtomicBool = AtomicBool::new(false);

pub struct Updates {
    pub check: MenuItem<tauri::Wry>,
    pub automatic: CheckMenuItem<tauri::Wry>,
    preference: PathBuf,
}

impl Updates {
    pub fn new(app: &AppHandle, enabled: bool) -> tauri::Result<Self> {
        let preference = app.path().app_local_data_dir()?.join("auto-install");
        Ok(Self {
            check: MenuItem::with_id(app, "update", "Check for updates…", enabled, None::<&str>)?,
            automatic: CheckMenuItem::with_id(
                app,
                "auto-update",
                "Install updates automatically",
                enabled,
                enabled && preference.exists(),
                None::<&str>,
            )?,
            preference,
        })
    }

    pub fn save(&self, app: &AppHandle) {
        let result = if self.automatic.is_checked().unwrap_or(false) {
            std::fs::write(&self.preference, b"enabled")
        } else {
            std::fs::remove_file(&self.preference)
        };
        if result.is_err() {
            let _ = self.automatic.set_checked(self.preference.exists());
            app.dialog()
                .message("Could not save the automatic update setting.")
                .show(|_| {});
        }
    }
}

pub fn schedule(app: AppHandle) {
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(30));
        loop {
            check(&app, false);
            thread::sleep(Duration::from_secs(12 * 3600));
        }
    });
}

pub fn check(app: &AppHandle, manual: bool) {
    if CHECKING.swap(true, Ordering::AcqRel) {
        return;
    }
    let app = app.clone();
    thread::spawn(move || {
        let menu = &app.state::<Updates>().check;
        let _ = menu.set_enabled(false);
        let _ = menu.set_text("Checking for updates…");
        let mut installing = false;
        let result = tauri::async_runtime::block_on(run(&app, manual, &mut installing));
        if let Err(error) = result {
            eprintln!("Update failed: {error}");
            if manual || installing {
                app.dialog().message(if installing {
                    "WDHD could not verify or install the update. Please retry from the tray menu."
                } else {
                    "Could not check for updates. Check your connection and try again."
                }).blocking_show();
            }
        }
        let _ = menu.set_text("Check for updates…");
        let _ = menu.set_enabled(true);
        CHECKING.store(false, Ordering::Release);
    });
}

async fn run(
    app: &AppHandle,
    manual: bool,
    installing: &mut bool,
) -> tauri_plugin_updater::Result<()> {
    let handle = app.clone();
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(300))
        .on_before_exit(move || {
            // The Windows installer needs the bundled node.exe unlocked.
            handle.state::<Worker>().stop();
            handle.cleanup_before_exit();
        })
        .build()?;
    let Some(update) = updater.check().await? else {
        if manual {
            app.dialog()
                .message(format!(
                    "WDHD {} is up to date.",
                    app.package_info().version
                ))
                .blocking_show();
        }
        return Ok(());
    };
    let settings = app.state::<Updates>();
    if (manual || !settings.preference.exists())
        && !app
            .dialog()
            .message(format!(
                "WDHD {} is available. Download, install and restart now?",
                update.version
            ))
            .buttons(MessageDialogButtons::OkCancelCustom(
                "Install and restart".into(),
                "Later".into(),
            ))
            .blocking_show()
    {
        return Ok(());
    }
    *installing = true;
    let _ = settings.check.set_text("Downloading update…");
    let bytes = update.download(|_, _| {}, || {}).await?;
    let _ = settings.check.set_text("Installing update…");
    update.install(bytes)?;
    // Windows exits in the updater. macOS needs an explicit relaunch.
    app.state::<Worker>().stop();
    app.restart()
}
