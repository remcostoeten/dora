use std::fs;
use std::io;
use std::panic::PanicHookInfo;
use std::path::{Path, PathBuf};

use serde::Serialize;
use specta::Type;
use tauri::State;

use crate::Error;

const KEEP_REPORTS: usize = 10;
const REPORT_PREFIX: &str = "crash-";
const PENDING_SUFFIX: &str = ".log";
const ACKNOWLEDGED_SUFFIX: &str = ".seen.log";

#[derive(Debug, Clone, Serialize, Type)]
pub struct CrashReport {
    pub file_name: String,
    pub contents: String,
    pub version: String,
    pub os: String,
}

#[derive(Debug, Clone, Default)]
pub struct CrashReporter {
    dir: Option<PathBuf>,
}

impl CrashReporter {
    pub fn new(dir: Option<PathBuf>) -> Self {
        Self { dir }
    }
}

fn app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

fn os_label() -> String {
    format!("{} {}", std::env::consts::OS, std::env::consts::ARCH)
}

/// @name crash_dir
/// @description Mirrors Tauri's `app_log_dir` for `identifier`, plus a `crashes` folder, so the hook can resolve it before the app exists.
/// @example
/// let dir = crash_dir("com.Dora.dev");
pub fn crash_dir(identifier: &str) -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    let base = dirs::home_dir().map(|home| home.join("Library/Logs").join(identifier));
    #[cfg(not(target_os = "macos"))]
    let base = dirs::data_local_dir().map(|dir| dir.join(identifier).join("logs"));
    base.map(|dir| dir.join("crashes"))
}

fn panic_message(info: &PanicHookInfo<'_>) -> String {
    if let Some(message) = info.payload().downcast_ref::<&str>() {
        (*message).to_string()
    } else if let Some(message) = info.payload().downcast_ref::<String>() {
        message.clone()
    } else {
        "<non-string panic payload>".to_string()
    }
}

fn is_report(name: &str) -> bool {
    name.starts_with(REPORT_PREFIX) && name.ends_with(PENDING_SUFFIX)
}

fn is_pending(name: &str) -> bool {
    is_report(name) && !name.ends_with(ACKNOWLEDGED_SUFFIX)
}

fn report_names(dir: &Path) -> io::Result<Vec<String>> {
    let mut names: Vec<String> = fs::read_dir(dir)?
        .filter_map(|entry| entry.ok())
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| is_report(name))
        .collect();
    names.sort();
    Ok(names)
}

fn prune(dir: &Path) -> io::Result<()> {
    let names = report_names(dir)?;
    let excess = names.len().saturating_sub(KEEP_REPORTS);
    for name in names.iter().take(excess) {
        let _ = fs::remove_file(dir.join(name));
    }
    Ok(())
}

/// @name write_crash_report
/// @description Writes one crash report to `dir` and prunes it to the newest 10 reports. File names sort by time.
/// @example
/// write_crash_report(&dir, "boom", Some("src/lib.rs:1:1"), "main", &backtrace)?;
pub fn write_crash_report(
    dir: &Path,
    message: &str,
    location: Option<&str>,
    thread: &str,
    backtrace: &str,
) -> io::Result<PathBuf> {
    fs::create_dir_all(dir)?;
    let now = chrono::Utc::now();
    let file_name = format!(
        "{REPORT_PREFIX}{}-{}{PENDING_SUFFIX}",
        now.format("%Y%m%dT%H%M%S%.3fZ"),
        std::process::id()
    );
    let path = dir.join(file_name);
    let contents = format!(
        "Dora crash report\n\
         Version: {}\n\
         OS: {}\n\
         Time: {}\n\
         Thread: {thread}\n\
         Message: {message}\n\
         Location: {}\n\
         \n\
         Backtrace:\n{backtrace}\n",
        app_version(),
        os_label(),
        now.to_rfc3339(),
        location.unwrap_or("<unknown>"),
    );
    fs::write(&path, contents)?;
    prune(dir)?;
    Ok(path)
}

/// @name install_panic_hook
/// @description Writes a crash report to `dir` on every panic, then runs the previous hook. Release builds abort on panic, so this is the only trace.
/// @example
/// install_panic_hook(crash_dir("com.Dora.dev").unwrap_or_default());
pub fn install_panic_hook(dir: PathBuf) {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let message = panic_message(info);
        let location = info.location().map(|location| {
            format!(
                "{}:{}:{}",
                location.file(),
                location.line(),
                location.column()
            )
        });
        let thread = std::thread::current()
            .name()
            .unwrap_or("<unnamed>")
            .to_string();
        let backtrace = std::backtrace::Backtrace::force_capture().to_string();
        let _ = write_crash_report(&dir, &message, location.as_deref(), &thread, &backtrace);
        previous(info);
    }));
}

/// @name pending_crash_report
/// @description Returns the newest crash report not yet acknowledged, if any.
/// @example
/// let report = pending_crash_report(&dir)?;
pub fn pending_crash_report(dir: &Path) -> io::Result<Option<CrashReport>> {
    if !dir.is_dir() {
        return Ok(None);
    }
    let Some(file_name) = report_names(dir)?
        .into_iter()
        .rev()
        .find(|name| is_pending(name))
    else {
        return Ok(None);
    };
    let contents = fs::read_to_string(dir.join(&file_name))?;
    Ok(Some(CrashReport {
        file_name,
        contents,
        version: app_version().to_string(),
        os: os_label(),
    }))
}

/// @name acknowledge_crash_reports
/// @description Marks every pending crash report as seen, so the crash dialog does not show it again.
/// @example
/// acknowledge_crash_reports(&dir)?;
pub fn acknowledge_crash_reports(dir: &Path) -> io::Result<()> {
    if !dir.is_dir() {
        return Ok(());
    }
    for name in report_names(dir)?
        .into_iter()
        .filter(|name| is_pending(name))
    {
        let stem = name.trim_end_matches(PENDING_SUFFIX);
        fs::rename(
            dir.join(&name),
            dir.join(format!("{stem}{ACKNOWLEDGED_SUFFIX}")),
        )?;
    }
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn get_pending_crash_report(
    reporter: State<'_, CrashReporter>,
) -> Result<Option<CrashReport>, Error> {
    match &reporter.dir {
        Some(dir) => pending_crash_report(dir).map_err(|error| Error::Io(error.to_string())),
        None => Ok(None),
    }
}

#[tauri::command]
#[specta::specta]
pub async fn acknowledge_crash_report(reporter: State<'_, CrashReporter>) -> Result<(), Error> {
    match &reporter.dir {
        Some(dir) => acknowledge_crash_reports(dir).map_err(|error| Error::Io(error.to_string())),
        None => Ok(()),
    }
}
