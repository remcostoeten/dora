use std::fs;
use std::path::{Path, PathBuf};

use app_lib::crash::{
    acknowledge_crash_reports, install_panic_hook, pending_crash_report, write_crash_report,
};

fn temp_dir(name: &str) -> PathBuf {
    let path = std::env::temp_dir().join(format!("dora-crash-test-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&path);
    path
}

fn report_files(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir)
        .expect("crash dir should exist")
        .map(|entry| {
            entry
                .expect("dir entry")
                .file_name()
                .into_string()
                .expect("utf-8 name")
        })
        .collect();
    names.sort();
    names
}

fn explode() {
    panic!("helper exploded");
}

#[test]
fn panic_writes_a_crash_report_and_shows_it_once() {
    let dir = temp_dir("hook");
    install_panic_hook(dir.clone());

    let result = std::panic::catch_unwind(explode);
    let _ = std::panic::take_hook();

    assert!(result.is_err());
    let files = report_files(&dir);
    assert_eq!(files.len(), 1, "expected one crash file, got {files:?}");

    let report = pending_crash_report(&dir)
        .expect("read pending report")
        .expect("a pending report");
    assert!(report.contents.contains("Message: helper exploded"));
    assert!(report.contents.contains("crash_reporter_tests.rs"));
    assert!(report
        .contents
        .contains(&format!("Version: {}", report.version)));
    assert!(report.contents.contains("Backtrace:"));

    acknowledge_crash_reports(&dir).expect("acknowledge");
    assert!(pending_crash_report(&dir).expect("read again").is_none());
    assert_eq!(report_files(&dir).len(), 1);

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn keeps_only_the_newest_ten_reports() {
    let dir = temp_dir("prune");
    for index in 0..12 {
        write_crash_report(&dir, &format!("crash {index}"), None, "main", "")
            .expect("write report");
        std::thread::sleep(std::time::Duration::from_millis(2));
    }

    let files = report_files(&dir);
    assert_eq!(files.len(), 10);
    let newest = pending_crash_report(&dir)
        .expect("read")
        .expect("pending report");
    assert!(newest.contents.contains("Message: crash 11"));

    let _ = fs::remove_dir_all(&dir);
}
