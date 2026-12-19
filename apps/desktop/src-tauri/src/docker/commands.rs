use rfd::AsyncFileDialog;
use serde::{Deserialize, Serialize};
use specta::Type;

use super::{args, run_docker, validate, DockerOutput, MANAGED_LABEL};
use crate::Error;

const MAX_INSPECT_IDS: usize = 1000;

#[derive(Debug, Clone, Copy, Deserialize, Type)]
#[serde(rename_all = "snake_case")]
pub enum DockerContainerAction {
    Start,
    Stop,
    Restart,
}

#[derive(Debug, Clone, Serialize, Type)]
pub struct DockerCopiedFile {
    pub name: String,
    pub size_bytes: f64,
}

#[tauri::command]
#[specta::specta]
pub async fn docker_info() -> Result<DockerOutput, Error> {
    run_docker(args(["info", "--format", "{{.ServerVersion}}"])).await
}

#[tauri::command]
#[specta::specta]
pub async fn docker_list_containers(
    show_all: bool,
    managed_only: bool,
) -> Result<DockerOutput, Error> {
    let mut list = args(["ps", "--format", "{{json .}}"]);
    if show_all {
        list.push("-a".into());
    }
    if managed_only {
        list.push("--filter".into());
        list.push(format!("label={MANAGED_LABEL}"));
    }
    run_docker(list).await
}

#[tauri::command]
#[specta::specta]
pub async fn docker_inspect_containers(container_ids: Vec<String>) -> Result<DockerOutput, Error> {
    if container_ids.is_empty() || container_ids.len() > MAX_INSPECT_IDS {
        return Err(Error::InvalidInput(format!(
            "Expected 1 to {MAX_INSPECT_IDS} container ids"
        )));
    }
    let mut list = vec!["inspect".to_string(), "--type".into(), "container".into()];
    for id in &container_ids {
        list.push(validate::container_ref(id)?.to_string());
    }
    run_docker(list).await
}

#[tauri::command]
#[specta::specta]
pub async fn docker_container_logs(
    container_id: String,
    tail: Option<u32>,
    since: Option<String>,
) -> Result<DockerOutput, Error> {
    let mut list = vec!["logs".to_string()];
    if let Some(tail) = tail {
        list.push("--tail".into());
        list.push(tail.to_string());
    }
    if let Some(since) = since.as_deref() {
        list.push("--since".into());
        list.push(validate::since(since)?.to_string());
    }
    list.push(validate::container_ref(&container_id)?.to_string());
    run_docker(list).await
}

#[tauri::command]
#[specta::specta]
pub async fn docker_container_action(
    container_id: String,
    action: DockerContainerAction,
) -> Result<DockerOutput, Error> {
    let verb = match action {
        DockerContainerAction::Start => "start",
        DockerContainerAction::Stop => "stop",
        DockerContainerAction::Restart => "restart",
    };
    run_docker(vec![
        verb.to_string(),
        validate::container_ref(&container_id)?.to_string(),
    ])
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn docker_remove_container(
    container_id: String,
    force: bool,
    remove_volumes: bool,
) -> Result<DockerOutput, Error> {
    let mut list = vec!["rm".to_string()];
    if force {
        list.push("-f".into());
    }
    if remove_volumes {
        list.push("-v".into());
    }
    list.push(validate::container_ref(&container_id)?.to_string());
    run_docker(list).await
}

#[tauri::command]
#[specta::specta]
pub async fn docker_pull_image(image: String, tag: String) -> Result<DockerOutput, Error> {
    run_docker(vec!["pull".into(), validate::image_spec(&image, &tag)?]).await
}

#[tauri::command]
#[specta::specta]
pub async fn docker_image_exists(image: String, tag: String) -> Result<bool, Error> {
    let output = run_docker(vec![
        "image".into(),
        "inspect".into(),
        validate::image_spec(&image, &tag)?,
    ])
    .await?;
    Ok(output.exit_code == 0)
}

/// Runs `command` inside the container. Everything after the container id is
/// handed to the container, so it cannot add docker flags.
#[tauri::command]
#[specta::specta]
pub async fn docker_exec(
    container_id: String,
    command: Vec<String>,
) -> Result<DockerOutput, Error> {
    if command.is_empty() {
        return Err(Error::InvalidInput("Exec command cannot be empty".into()));
    }
    for part in &command {
        validate::no_nul(part, "Exec arguments")?;
    }
    let mut list = vec![
        "exec".to_string(),
        validate::container_ref(&container_id)?.to_string(),
    ];
    list.extend(command);
    run_docker(list).await
}

#[tauri::command]
#[specta::specta]
pub async fn docker_system_df() -> Result<DockerOutput, Error> {
    run_docker(args(["system", "df", "-v", "--format", "{{json .}}"])).await
}

/// Shows the native open dialog and copies the chosen file to
/// `container_path`. The host path never comes from the webview. `None` when
/// the user cancels.
#[tauri::command]
#[specta::specta]
pub async fn docker_copy_file_to_container(
    app: tauri::AppHandle,
    container_id: String,
    container_path: String,
    title: Option<String>,
    extensions: Vec<String>,
) -> Result<Option<DockerCopiedFile>, Error> {
    let container_id = validate::container_ref(&container_id)?.to_string();
    let container_path = validate::container_path(&container_path)?.to_string();
    let dialog_title = title.unwrap_or_else(|| "Choose a file".to_string());

    let Some(file) = crate::window::commands::run_dialog(app, move || {
        let mut dialog = AsyncFileDialog::new().set_title(&dialog_title);
        if !extensions.is_empty() {
            dialog = dialog.add_filter("Files", &extensions);
        }
        dialog.pick_file()
    })
    .await?
    else {
        return Ok(None);
    };

    let host_path = file.path().to_path_buf();
    let metadata = tokio::fs::metadata(&host_path)
        .await
        .map_err(|error| Error::Io(format!("Failed to read {}: {error}", host_path.display())))?;
    if !metadata.is_file() {
        return Err(Error::InvalidInput(format!(
            "Not a file: {}",
            host_path.display()
        )));
    }

    let output = run_docker(vec![
        "cp".into(),
        host_path.to_string_lossy().into_owned(),
        format!("{container_id}:{container_path}"),
    ])
    .await?;
    if output.exit_code != 0 {
        let message = output.stderr.trim();
        return Err(Error::Internal(if message.is_empty() {
            "Failed to copy file to container".into()
        } else {
            message.to_string()
        }));
    }

    Ok(Some(DockerCopiedFile {
        name: file.file_name(),
        size_bytes: metadata.len() as f64,
    }))
}
