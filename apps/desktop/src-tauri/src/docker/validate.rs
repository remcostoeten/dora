use crate::Error;

const MAX_CONTAINER_REF_LEN: usize = 128;
const MAX_IMAGE_LEN: usize = 255;
const MAX_TAG_LEN: usize = 128;

fn invalid(message: impl Into<String>) -> Error {
    Error::InvalidInput(message.into())
}

/// A container id or name: `[A-Za-z0-9][A-Za-z0-9_.-]*`, so it can never be read as a flag.
pub fn container_ref(value: &str) -> Result<&str, Error> {
    let valid = !value.is_empty()
        && value.len() <= MAX_CONTAINER_REF_LEN
        && value.starts_with(|c: char| c.is_ascii_alphanumeric())
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'));
    if valid {
        Ok(value)
    } else {
        Err(invalid(format!("Invalid container id or name: {value:?}")))
    }
}

/// An image repository such as `postgres` or `ghcr.io/org/app`, without a tag.
pub fn image_name(value: &str) -> Result<&str, Error> {
    let valid = !value.is_empty()
        && value.len() <= MAX_IMAGE_LEN
        && value.starts_with(|c: char| c.is_ascii_alphanumeric())
        && !value.ends_with('/')
        && !value.contains("//")
        && value.chars().all(|c| {
            c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '_' | '.' | '-' | '/' | ':')
        });
    if valid {
        Ok(value)
    } else {
        Err(invalid(format!("Invalid image name: {value:?}")))
    }
}

/// An image tag: `[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}`.
pub fn image_tag(value: &str) -> Result<&str, Error> {
    let valid = !value.is_empty()
        && value.len() <= MAX_TAG_LEN
        && value.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_')
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'));
    if valid {
        Ok(value)
    } else {
        Err(invalid(format!("Invalid image tag: {value:?}")))
    }
}

pub fn image_spec(image: &str, tag: &str) -> Result<String, Error> {
    Ok(format!("{}:{}", image_name(image)?, image_tag(tag)?))
}

/// A `docker logs --since` value: a timestamp or a relative duration such as `10m`.
pub fn since(value: &str) -> Result<&str, Error> {
    let valid = !value.is_empty()
        && value.len() <= 64
        && value.starts_with(|c: char| c.is_ascii_alphanumeric())
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '.' | '+' | '-'));
    if valid {
        Ok(value)
    } else {
        Err(invalid(format!("Invalid --since value: {value:?}")))
    }
}

/// A named volume. No `/`, so it can never be a host bind mount.
pub fn volume_name(value: &str) -> Result<&str, Error> {
    let valid = value.len() >= 2
        && value.len() <= MAX_CONTAINER_REF_LEN
        && value.starts_with(|c: char| c.is_ascii_alphanumeric())
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'));
    if valid {
        Ok(value)
    } else {
        Err(invalid(format!("Invalid volume name: {value:?}")))
    }
}

/// An absolute path inside a container.
pub fn container_path(value: &str) -> Result<&str, Error> {
    let valid = value.starts_with('/')
        && value.len() <= 4096
        && !value.contains(':')
        && !value.contains('\0')
        && !value.split('/').any(|part| part == "..");
    if valid {
        Ok(value)
    } else {
        Err(invalid(format!("Invalid container path: {value:?}")))
    }
}

/// An environment variable name: `[A-Za-z_][A-Za-z0-9_]*`.
pub fn env_key(value: &str) -> Result<&str, Error> {
    let valid = value.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_')
        && value.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    if valid {
        Ok(value)
    } else {
        Err(invalid(format!(
            "Invalid environment variable name: {value:?}"
        )))
    }
}

pub fn no_nul(value: &str, what: &str) -> Result<(), Error> {
    if value.contains('\0') {
        Err(invalid(format!("{what} must not contain NUL bytes")))
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn container_refs_reject_flags_and_separators() {
        assert!(container_ref("dora_pg").is_ok());
        assert!(container_ref("3f2a9c1b7e4d").is_ok());
        assert!(container_ref("-v").is_err());
        assert!(container_ref("--privileged").is_err());
        assert!(container_ref("a b").is_err());
        assert!(container_ref("a:b").is_err());
        assert!(container_ref("").is_err());
    }

    #[test]
    fn image_specs_reject_flags_and_whitespace() {
        assert_eq!(image_spec("postgres", "16").unwrap(), "postgres:16");
        assert_eq!(
            image_spec("cockroachdb/cockroach", "v25.1.1").unwrap(),
            "cockroachdb/cockroach:v25.1.1"
        );
        assert!(image_spec("ghcr.io:5000/org/app", "latest").is_ok());
        assert!(image_spec("-v", "1").is_err());
        assert!(image_spec("postgres", "-1").is_err());
        assert!(image_spec("postgres", "16 --privileged").is_err());
        assert!(image_spec("Postgres", "16").is_err());
    }

    #[test]
    fn volume_names_cannot_be_host_paths() {
        assert!(volume_name("dora_pg_data").is_ok());
        assert!(volume_name("/").is_err());
        assert!(volume_name("/etc").is_err());
        assert!(volume_name("./data").is_err());
        assert!(volume_name("~").is_err());
    }

    #[test]
    fn container_paths_must_be_absolute_without_traversal() {
        assert!(container_path("/tmp/seed.sql").is_ok());
        assert!(container_path("tmp/seed.sql").is_err());
        assert!(container_path("/tmp/../etc").is_err());
        assert!(container_path("/a:b").is_err());
    }

    #[test]
    fn since_rejects_flags() {
        assert!(since("10m").is_ok());
        assert!(since("2024-01-01T00:00:00Z").is_ok());
        assert!(since("--follow").is_err());
    }
}
