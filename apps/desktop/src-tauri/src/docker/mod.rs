mod commands;
mod create;
mod session;
mod validate;

pub use commands::*;
pub use create::*;
pub use session::*;

use std::process::Stdio;

use serde::Serialize;
use specta::Type;

use crate::Error;

const MANAGED_LABEL: &str = "com.dora.managed=true";

#[derive(Debug, Clone, Serialize, Type)]
pub struct DockerOutput {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: i32,
}

fn docker_command() -> tokio::process::Command {
    let mut command = tokio::process::Command::new("docker");
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command.kill_on_drop(true);
    command
}

async fn run_docker(args: Vec<String>) -> Result<DockerOutput, Error> {
    let output = docker_command()
        .args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .await
        .map_err(|error| Error::Io(format!("Failed to run docker: {error}")))?;

    Ok(DockerOutput {
        stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
        exit_code: output.status.code().unwrap_or(-1),
    })
}

fn args<const N: usize>(items: [&str; N]) -> Vec<String> {
    items.iter().map(|item| item.to_string()).collect()
}
