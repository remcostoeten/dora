use std::process::Stdio;
use std::sync::Arc;

use dashmap::DashMap;
use serde::Serialize;
use specta::Type;
use tauri::ipc::Channel;
use tauri::State;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWriteExt, BufReader};
use tokio::process::ChildStdin;
use tokio::sync::{Mutex, Notify};

use super::{docker_command, validate};
use crate::Error;

const MAX_SESSION_ID_LEN: usize = 128;

#[derive(Debug, Clone, Serialize, Type)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum DockerStreamEvent {
    Output {
        data: String,
    },
    Error {
        message: String,
    },
    Closed {
        code: Option<i32>,
        signal: Option<i32>,
    },
}

struct Session {
    stdin: Option<Mutex<ChildStdin>>,
    stop: Notify,
}

#[derive(Default, Clone)]
pub struct DockerSessions(Arc<DashMap<String, Arc<Session>>>);

fn session_id(value: &str) -> Result<&str, Error> {
    let valid = !value.is_empty()
        && value.len() <= MAX_SESSION_ID_LEN
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'));
    if valid {
        Ok(value)
    } else {
        Err(Error::InvalidInput(format!(
            "Invalid session id: {value:?}"
        )))
    }
}

fn forward_lines<R>(reader: R, channel: Channel<DockerStreamEvent>) -> tokio::task::JoinHandle<()>
where
    R: AsyncRead + Unpin + Send + 'static,
{
    tokio::spawn(async move {
        let mut reader = BufReader::new(reader);
        let mut buf = Vec::new();
        loop {
            buf.clear();
            match reader.read_until(b'\n', &mut buf).await {
                Ok(0) => break,
                Ok(_) => {
                    let data = String::from_utf8_lossy(&buf).into_owned();
                    if channel.send(DockerStreamEvent::Output { data }).is_err() {
                        break;
                    }
                }
                Err(error) => {
                    let _ = channel.send(DockerStreamEvent::Error {
                        message: error.to_string(),
                    });
                    break;
                }
            }
        }
    })
}

#[cfg(unix)]
fn exit_signal(status: &std::process::ExitStatus) -> Option<i32> {
    use std::os::unix::process::ExitStatusExt;
    status.signal()
}

#[cfg(not(unix))]
fn exit_signal(_status: &std::process::ExitStatus) -> Option<i32> {
    None
}

fn start_session(
    sessions: &DockerSessions,
    id: String,
    docker_args: Vec<String>,
    interactive: bool,
    channel: Channel<DockerStreamEvent>,
) -> Result<(), Error> {
    if sessions.0.contains_key(&id) {
        return Err(Error::InvalidInput(format!("Session already exists: {id}")));
    }

    let mut child = docker_command()
        .args(&docker_args)
        .stdin(if interactive {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| Error::Io(format!("Failed to run docker: {error}")))?;

    let session = Arc::new(Session {
        stdin: child.stdin.take().map(Mutex::new),
        stop: Notify::new(),
    });
    sessions.0.insert(id.clone(), session.clone());

    let stdout = child
        .stdout
        .take()
        .map(|out| forward_lines(out, channel.clone()));
    let stderr = child
        .stderr
        .take()
        .map(|err| forward_lines(err, channel.clone()));
    let registry = sessions.0.clone();

    tokio::spawn(async move {
        let status = tokio::select! {
            status = child.wait() => status,
            _ = session.stop.notified() => {
                let _ = child.start_kill();
                child.wait().await
            }
        };
        for reader in [stdout, stderr].into_iter().flatten() {
            let _ = reader.await;
        }
        registry.remove(&id);

        let event = match status {
            Ok(status) => DockerStreamEvent::Closed {
                code: status.code(),
                signal: exit_signal(&status),
            },
            Err(error) => DockerStreamEvent::Error {
                message: error.to_string(),
            },
        };
        let _ = channel.send(event);
    });

    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn docker_stream_logs(
    session_id: String,
    container_id: String,
    tail: u32,
    on_event: Channel<DockerStreamEvent>,
    sessions: State<'_, DockerSessions>,
) -> Result<(), Error> {
    let id = self::session_id(&session_id)?.to_string();
    let docker_args = vec![
        "logs".into(),
        "-f".into(),
        "--tail".into(),
        tail.to_string(),
        validate::container_ref(&container_id)?.to_string(),
    ];
    start_session(&sessions, id, docker_args, false, on_event)
}

#[tauri::command]
#[specta::specta]
pub async fn docker_stream_stats(
    session_id: String,
    container_id: String,
    on_event: Channel<DockerStreamEvent>,
    sessions: State<'_, DockerSessions>,
) -> Result<(), Error> {
    let id = self::session_id(&session_id)?.to_string();
    let docker_args = vec![
        "stats".into(),
        "--format".into(),
        "{{json .}}".into(),
        validate::container_ref(&container_id)?.to_string(),
    ];
    start_session(&sessions, id, docker_args, false, on_event)
}

#[tauri::command]
#[specta::specta]
pub async fn docker_open_terminal(
    session_id: String,
    container_id: String,
    on_event: Channel<DockerStreamEvent>,
    sessions: State<'_, DockerSessions>,
) -> Result<(), Error> {
    let id = self::session_id(&session_id)?.to_string();
    let docker_args = vec![
        "exec".into(),
        "-i".into(),
        validate::container_ref(&container_id)?.to_string(),
        "sh".into(),
    ];
    start_session(&sessions, id, docker_args, true, on_event)
}

#[tauri::command]
#[specta::specta]
pub async fn docker_session_write(
    session_id: String,
    data: String,
    sessions: State<'_, DockerSessions>,
) -> Result<(), Error> {
    let session = sessions
        .0
        .get(&session_id)
        .map(|entry| entry.value().clone())
        .ok_or_else(|| Error::InvalidInput(format!("No such session: {session_id}")))?;
    let stdin = session
        .stdin
        .as_ref()
        .ok_or_else(|| Error::InvalidInput("Session does not accept input".into()))?;
    let mut stdin = stdin.lock().await;
    stdin
        .write_all(data.as_bytes())
        .await
        .map_err(|error| Error::Io(error.to_string()))?;
    stdin
        .flush()
        .await
        .map_err(|error| Error::Io(error.to_string()))
}

#[tauri::command]
#[specta::specta]
pub async fn docker_session_end(
    session_id: String,
    sessions: State<'_, DockerSessions>,
) -> Result<(), Error> {
    if let Some(entry) = sessions.0.get(&session_id) {
        entry.value().stop.notify_one();
    }
    Ok(())
}
