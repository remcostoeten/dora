use std::net::IpAddr;

use serde::Deserialize;
use specta::Type;

use super::{run_docker, validate, DockerOutput, MANAGED_LABEL};
use crate::Error;

const ALLOWED_IMAGES: &[&str] = &[
    "postgres",
    "mariadb",
    "mysql",
    "cockroachdb/cockroach",
    "redis",
    "valkey/valkey",
];
const PROJECT_LABEL_KEY: &str = "com.dora.project";
const COMPOSE_PATH_LABEL_KEY: &str = "com.dora.compose-file";
const MAX_LIST_LEN: usize = 32;

#[derive(Debug, Clone, Deserialize, Type)]
pub struct DockerEnvVar {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Clone, Deserialize, Type)]
pub struct DockerPortBinding {
    pub host_ip: Option<String>,
    pub host_port: u16,
    pub container_port: u16,
}

#[derive(Debug, Clone, Deserialize, Type)]
pub struct DockerHealthCheck {
    pub command: String,
    pub interval_secs: u32,
    pub timeout_secs: u32,
    pub retries: u32,
    pub start_period_secs: Option<u32>,
}

#[derive(Debug, Clone, Deserialize, Type)]
pub struct DockerNamedVolume {
    pub name: String,
    pub container_path: String,
}

#[derive(Debug, Clone, Deserialize, Type)]
pub struct DockerCreateDatabaseContainer {
    pub name: String,
    pub image: String,
    pub tag: String,
    pub env: Vec<DockerEnvVar>,
    pub ports: Vec<DockerPortBinding>,
    pub health_check: Option<DockerHealthCheck>,
    pub volume: Option<DockerNamedVolume>,
    pub cpus: Option<f64>,
    pub memory_mb: Option<u32>,
    pub project_name: Option<String>,
    pub compose_path: Option<String>,
    pub command: Vec<String>,
}

/// Builds `docker create` arguments for a local database container. Only
/// known database images, published ports and named volumes are allowed: no
/// bind mounts, privileges, capabilities or host networking.
pub fn build_create_args(spec: &DockerCreateDatabaseContainer) -> Result<Vec<String>, Error> {
    if !ALLOWED_IMAGES.contains(&spec.image.as_str()) {
        return Err(Error::InvalidInput(format!(
            "Image is not a supported database image: {}",
            spec.image
        )));
    }
    if spec.env.len() > MAX_LIST_LEN
        || spec.ports.len() > MAX_LIST_LEN
        || spec.command.len() > MAX_LIST_LEN
    {
        return Err(Error::InvalidInput(
            "Container spec has too many entries".into(),
        ));
    }

    let mut list = vec![
        "create".to_string(),
        "--name".into(),
        validate::container_ref(&spec.name)?.to_string(),
        "--label".into(),
        MANAGED_LABEL.into(),
    ];

    for var in &spec.env {
        validate::no_nul(&var.value, "Environment values")?;
        list.push("-e".into());
        list.push(format!("{}={}", validate::env_key(&var.key)?, var.value));
    }

    for port in &spec.ports {
        if port.host_port == 0 || port.container_port == 0 {
            return Err(Error::InvalidInput(
                "Ports must be between 1 and 65535".into(),
            ));
        }
        let binding = match port.host_ip.as_deref() {
            Some(ip) => {
                let ip: IpAddr = ip
                    .parse()
                    .map_err(|_| Error::InvalidInput(format!("Invalid host IP: {ip:?}")))?;
                match ip {
                    IpAddr::V4(v4) => format!("{v4}:{}:{}", port.host_port, port.container_port),
                    IpAddr::V6(v6) => format!("[{v6}]:{}:{}", port.host_port, port.container_port),
                }
            }
            None => format!("{}:{}", port.host_port, port.container_port),
        };
        list.push("-p".into());
        list.push(binding);
    }

    if let Some(health) = &spec.health_check {
        validate::no_nul(&health.command, "Health check command")?;
        list.push("--health-cmd".into());
        list.push(health.command.clone());
        list.push("--health-interval".into());
        list.push(format!("{}s", health.interval_secs));
        list.push("--health-timeout".into());
        list.push(format!("{}s", health.timeout_secs));
        list.push("--health-retries".into());
        list.push(health.retries.to_string());
        if let Some(start_period) = health.start_period_secs {
            list.push("--health-start-period".into());
            list.push(format!("{start_period}s"));
        }
    }

    if let Some(volume) = &spec.volume {
        list.push("-v".into());
        list.push(format!(
            "{}:{}",
            validate::volume_name(&volume.name)?,
            validate::container_path(&volume.container_path)?
        ));
    }

    if let Some(cpus) = spec.cpus {
        if !cpus.is_finite() || cpus <= 0.0 || cpus > 1024.0 {
            return Err(Error::InvalidInput(format!("Invalid CPU limit: {cpus}")));
        }
        list.push("--cpus".into());
        list.push(cpus.to_string());
    }

    if let Some(memory_mb) = spec.memory_mb {
        if memory_mb == 0 {
            return Err(Error::InvalidInput("Memory limit must be positive".into()));
        }
        list.push("-m".into());
        list.push(format!("{memory_mb}m"));
    }

    if let Some(project) = &spec.project_name {
        validate::no_nul(project, "Project name")?;
        list.push("--label".into());
        list.push(format!("{PROJECT_LABEL_KEY}={project}"));
    }

    if let Some(compose_path) = &spec.compose_path {
        validate::no_nul(compose_path, "Compose path")?;
        list.push("--label".into());
        list.push(format!("{COMPOSE_PATH_LABEL_KEY}={compose_path}"));
    }

    list.push(validate::image_spec(&spec.image, &spec.tag)?);

    for part in &spec.command {
        validate::no_nul(part, "Container command")?;
        list.push(part.clone());
    }

    Ok(list)
}

#[tauri::command]
#[specta::specta]
pub async fn docker_create_database_container(
    spec: DockerCreateDatabaseContainer,
) -> Result<DockerOutput, Error> {
    run_docker(build_create_args(&spec)?).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn postgres_spec() -> DockerCreateDatabaseContainer {
        DockerCreateDatabaseContainer {
            name: "dora_pg".into(),
            image: "postgres".into(),
            tag: "16".into(),
            env: vec![DockerEnvVar {
                key: "POSTGRES_PASSWORD".into(),
                value: "secret --privileged".into(),
            }],
            ports: vec![DockerPortBinding {
                host_ip: Some("127.0.0.1".into()),
                host_port: 5432,
                container_port: 5432,
            }],
            health_check: None,
            volume: Some(DockerNamedVolume {
                name: "dora_pg_data".into(),
                container_path: "/var/lib/postgresql/data".into(),
            }),
            cpus: Some(1.5),
            memory_mb: Some(512),
            project_name: None,
            compose_path: None,
            command: vec![],
        }
    }

    #[test]
    fn builds_create_args_with_values_as_single_arguments() {
        let list = build_create_args(&postgres_spec()).unwrap();
        assert_eq!(
            list,
            vec![
                "create",
                "--name",
                "dora_pg",
                "--label",
                "com.dora.managed=true",
                "-e",
                "POSTGRES_PASSWORD=secret --privileged",
                "-p",
                "127.0.0.1:5432:5432",
                "-v",
                "dora_pg_data:/var/lib/postgresql/data",
                "--cpus",
                "1.5",
                "-m",
                "512m",
                "postgres:16",
            ]
        );
    }

    #[test]
    fn rejects_unknown_images_and_host_mounts() {
        let mut spec = postgres_spec();
        spec.image = "alpine".into();
        assert!(build_create_args(&spec).is_err());

        let mut spec = postgres_spec();
        spec.volume = Some(DockerNamedVolume {
            name: "/".into(),
            container_path: "/host".into(),
        });
        assert!(build_create_args(&spec).is_err());

        let mut spec = postgres_spec();
        spec.name = "--privileged".into();
        assert!(build_create_args(&spec).is_err());

        let mut spec = postgres_spec();
        spec.env[0].key = "A=B -v".into();
        assert!(build_create_args(&spec).is_err());
    }
}
