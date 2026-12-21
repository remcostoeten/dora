use serde::{Deserialize, Serialize};
use specta::Type;
use std::{future::Future, sync::Mutex};

use crate::{security, storage::Storage, Error, Result};

// Manually-pasted Neon API key, encrypted on-device. Neon's API is token-based
// (Bearer), so this is the only credential we store.
const TOKEN_SETTING_KEY: &str = "integration.neon.access_token";
const API_BASE_URL: &str = "https://console.neon.tech/api/v2";
const PAGE_LIMIT: usize = 100;
const MAX_PAGES: usize = 1000;

// The Neon account the stored key belongs to (`/users/me`, or `/auth` fallback
// for organization/project-scoped keys), so the UI can show which account is
// connected. Both fields are optional in case the API omits one.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct NeonAccount {
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub name: String,
}

// A Neon organization accessible to the stored API key (`/users/me/organizations`).
// Personal API keys must pass `org_id` when listing projects.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct NeonOrganization {
    pub id: String,
    pub name: String,
}

// A selectable Neon project within an organization.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct NeonProject {
    pub id: String,
    pub name: String,
    pub region_id: String,
}

#[derive(Debug, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct NeonOrganizationList {
    pub organizations: Vec<NeonOrganization>,
    pub requires_org_id: bool,
}

#[derive(Debug, Default, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct NeonProjectList {
    pub projects: Vec<NeonProject>,
    pub unavailable_project_ids: Vec<String>,
}

/// A selectable Neon branch within a project. Surfaced so the user can connect
/// to a non-primary branch (e.g. a preview branch) instead of always landing on
/// the default one. `is_default` lets the UI preselect the primary branch.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct NeonBranch {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

// A Postgres database on a specific Neon branch.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct NeonBranchDatabase {
    pub name: String,
    pub owner_name: String,
}

// A Postgres role on a specific Neon branch.
#[derive(Debug, Clone, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct NeonRole {
    pub name: String,
    pub protected: bool,
}

#[derive(Debug, Deserialize)]
struct AuthDetailsResponse {
    #[serde(default)]
    account_id: String,
    #[serde(default)]
    auth_method: String,
}

impl AuthDetailsResponse {
    fn requires_org_id(&self) -> bool {
        !matches!(self.auth_method.as_str(), "api_key_org" | "api_key_project")
    }
}

#[derive(Debug, Deserialize)]
struct OrganizationsResponse {
    organizations: Vec<OrganizationResponse>,
}

#[derive(Debug, Deserialize)]
struct OrganizationResponse {
    id: String,
    #[serde(default)]
    name: String,
}

#[derive(Debug, Deserialize)]
struct ProjectsResponse {
    projects: Vec<ProjectResponse>,
    #[serde(default)]
    unavailable_project_ids: Vec<String>,
    #[serde(default)]
    pagination: Option<Pagination>,
}

#[derive(Debug, Deserialize)]
struct Pagination {
    #[serde(default)]
    cursor: Option<String>,
    #[serde(default)]
    next: Option<String>,
}

impl Pagination {
    fn next_cursor(&self) -> Option<&str> {
        self.next
            .as_deref()
            .filter(|value| !value.is_empty())
            .or_else(|| self.cursor.as_deref().filter(|value| !value.is_empty()))
    }
}

#[derive(Debug, Deserialize)]
struct ProjectResponse {
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    region_id: String,
}

#[derive(Debug, Deserialize)]
struct BranchesResponse {
    branches: Vec<BranchResponse>,
    #[serde(default)]
    pagination: Option<Pagination>,
}

#[derive(Debug, Deserialize)]
struct BranchResponse {
    id: String,
    // The human-readable branch name (e.g. `main`, `preview/pr-123`). Defaults
    // to empty if Neon ever omits it so decoding never fails on a sparse payload.
    #[serde(default)]
    name: String,
    // Neon flags the project's primary branch with `default`; older payloads
    // used `primary`, and current payloads carry BOTH keys. Read them as two
    // separate optional fields — a serde `alias` would route both keys into one
    // field and trip the duplicate-field check when both are present — then
    // treat either being true as "this is the branch to read".
    #[serde(default)]
    default: bool,
    #[serde(default)]
    primary: bool,
}

impl BranchResponse {
    fn is_default(&self) -> bool {
        self.default || self.primary
    }
}

#[derive(Debug, Deserialize)]
struct DatabasesResponse {
    databases: Vec<DatabaseResponse>,
}

#[derive(Debug, Deserialize)]
struct DatabaseResponse {
    name: String,
    // The role that owns the database — used as the default role when minting
    // a connection URI, though the user can pick any login role on the branch.
    #[serde(default)]
    owner_name: String,
}

#[derive(Debug, Deserialize)]
struct RolesResponse {
    roles: Vec<RoleResponse>,
}

#[derive(Debug, Deserialize)]
struct RoleResponse {
    name: String,
    #[serde(default)]
    protected: bool,
    #[serde(default)]
    authentication_method: Option<String>,
}

impl RoleResponse {
    /// A connection string carries a password, so OAuth, OIDC and no-login roles
    /// can't use one. Older roles report no method and do have a password.
    fn has_password(&self) -> bool {
        matches!(
            self.authentication_method.as_deref(),
            None | Some("password")
        )
    }
}

#[derive(Debug, Deserialize)]
struct ConnectionUriResponse {
    uri: String,
}

#[derive(Debug, Deserialize)]
struct NeonApiErrorBody {
    #[serde(default)]
    code: String,
    #[serde(default)]
    message: String,
}

static TOKEN_GENERATION: Mutex<u64> = Mutex::new(0);

fn token_generation() -> Result<std::sync::MutexGuard<'static, u64>> {
    TOKEN_GENERATION
        .lock()
        .map_err(|_| Error::Any(anyhow::anyhow!("Neon key storage is unavailable.")))
}

/// Bumps the generation so that every validation still in flight is discarded.
fn supersede_validations() -> Result<std::sync::MutexGuard<'static, u64>> {
    let mut generation = token_generation()?;
    *generation += 1;
    Ok(generation)
}

/// Stores a key once `validation` accepts it. Returns `false` without storing
/// when a newer key was submitted or the account was disconnected meanwhile.
async fn store_if_current(
    validation: impl Future<Output = Result<()>>,
    store: impl FnOnce() -> Result<()>,
) -> Result<bool> {
    let request = *supersede_validations()?;
    let validated = validation.await;
    let current = token_generation()?;
    if *current != request {
        return Ok(false);
    }
    validated?;
    store()?;
    Ok(true)
}

fn store_token(storage: &Storage, token: &str) -> Result<()> {
    let encrypted = security::encrypt(token)
        .map_err(|error| Error::Any(anyhow::anyhow!("Failed to encrypt Neon token: {error}")))?;
    storage.set_setting(TOKEN_SETTING_KEY, &encrypted)
}

fn load_token(storage: &Storage) -> Result<Option<String>> {
    let Some(encrypted) = storage.get_setting(TOKEN_SETTING_KEY)? else {
        return Ok(None);
    };
    let decrypted = security::decrypt(&encrypted)
        .map_err(|error| Error::Any(anyhow::anyhow!("Failed to decrypt Neon token: {error}")))?;
    Ok(Some(decrypted))
}

fn require_token(storage: &Storage) -> Result<String> {
    load_token(storage)?.ok_or_else(|| {
        Error::Any(anyhow::anyhow!(
            "Neon is not connected. Add a Neon API key first."
        ))
    })
}

pub fn is_connected(storage: &Storage) -> bool {
    load_token(storage).ok().flatten().is_some()
}

pub fn disconnect(storage: &Storage) -> Result<()> {
    let _generation = supersede_validations()?;
    storage.delete_setting(TOKEN_SETTING_KEY)
}

/// Reads a response body, preserving context when it's empty or unreadable so a
/// failed request doesn't collapse into a bare `HTTP 502: ` with no detail.
async fn read_body(response: reqwest::Response) -> String {
    match response.text().await {
        Ok(text) if !text.trim().is_empty() => text,
        Ok(_) => "(empty response body)".to_string(),
        Err(error) => format!("(failed to read response body: {error})"),
    }
}

fn extract_retry_after(response: &reqwest::Response) -> Option<String> {
    response
        .headers()
        .get(reqwest::header::RETRY_AFTER)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

fn build_api_url(segments: &[&str]) -> Result<url::Url> {
    let mut url = url::Url::parse(API_BASE_URL)
        .map_err(|error| Error::Any(anyhow::anyhow!("Invalid Neon API base URL: {error}")))?;
    {
        let mut path = url
            .path_segments_mut()
            .map_err(|_| Error::Any(anyhow::anyhow!("Neon API base URL cannot be a base")))?;
        for segment in segments {
            let trimmed = segment.trim();
            if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
                return Err(Error::Any(anyhow::anyhow!("Invalid Neon API path segment")));
            }
            path.push(trimmed);
        }
    }
    Ok(url)
}

fn is_waking_or_busy_error(status: reqwest::StatusCode, code: &str, message: &str) -> bool {
    if status == reqwest::StatusCode::LOCKED {
        return true;
    }
    let lowered_code = code.to_ascii_lowercase();
    let lowered_msg = message.to_ascii_lowercase();
    let busy_hint = lowered_msg.contains("waking")
        || lowered_msg.contains("starting")
        || lowered_code.contains("endpoint_starting")
        || lowered_code.contains("compute_starting")
        || lowered_msg.contains("conflicting operations")
        || lowered_msg.contains("active operation")
        || lowered_msg.contains("endpoint is not active")
        || lowered_msg.contains("compute is not ready")
        || lowered_code.contains("locked")
        || lowered_code.contains("operation_in_progress");
    if busy_hint {
        return true;
    }
    matches!(
        status,
        reqwest::StatusCode::SERVICE_UNAVAILABLE | reqwest::StatusCode::GATEWAY_TIMEOUT
    ) && (lowered_msg.contains("compute") || lowered_msg.contains("endpoint"))
}

fn format_api_error(
    action: &str,
    status: reqwest::StatusCode,
    retry_after: Option<&str>,
    body: &str,
) -> Error {
    let parsed = serde_json::from_str::<NeonApiErrorBody>(body).ok();
    let code = parsed.as_ref().map_or("", |error| error.code.as_str());
    let message = parsed.as_ref().map_or(body, |error| error.message.as_str());
    let lower = message.to_ascii_lowercase();
    if code.to_ascii_lowercase().contains("suspend")
        || lower.contains("suspended")
        || lower.contains("suspension")
    {
        return Error::Any(anyhow::anyhow!("This Neon resource is suspended (HTTP {status}). Check its status in the Neon Console."));
    }
    if is_waking_or_busy_error(status, code, message) {
        return Error::Any(anyhow::anyhow!(
            "This Neon compute is waking up or busy with another operation (HTTP {status}). Wait a few seconds and try again."
        ));
    }
    if status == reqwest::StatusCode::UNAUTHORIZED {
        return Error::Any(anyhow::anyhow!(
            "Neon rejected this API key (HTTP {status}). Generate a new key and try again."
        ));
    }
    if status == reqwest::StatusCode::FORBIDDEN {
        return Error::Any(anyhow::anyhow!(
            "This Neon API key doesn't have permission for that resource (HTTP {status}). Check the key's scope in Neon Console."
        ));
    }
    if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
        let wait_hint = retry_after
            .and_then(|value| value.parse::<u64>().ok())
            .filter(|seconds| *seconds > 0)
            .map(|seconds| {
                if seconds == 1 {
                    "Wait 1 second and try again.".to_string()
                } else {
                    format!("Wait {seconds} seconds and try again.")
                }
            })
            .unwrap_or_else(|| "Wait a moment and try again.".to_string());
        return Error::Any(anyhow::anyhow!(
            "Neon rate limit reached (HTTP {status}). {wait_hint}"
        ));
    }

    Error::Any(anyhow::anyhow!(
        "{action} failed (HTTP {status}). Try again."
    ))
}

fn build_projects_query(
    limit: &str,
    org_id: Option<&str>,
    cursor: Option<&str>,
) -> Vec<(&'static str, String)> {
    let mut query = vec![("limit", limit.to_string())];
    if let Some(org_id) = org_id.map(str::trim).filter(|id| !id.is_empty()) {
        query.push(("org_id", org_id.to_string()));
    }
    if let Some(cursor) = cursor.filter(|value| !value.is_empty()) {
        query.push(("cursor", cursor.to_string()));
    }
    query
}

fn build_connection_uri_query<'a>(
    branch_id: &'a str,
    database_name: &'a str,
    role_name: &'a str,
    pooled: bool,
) -> [(&'static str, &'a str); 4] {
    [
        ("branch_id", branch_id),
        ("database_name", database_name),
        ("role_name", role_name),
        ("pooled", if pooled { "true" } else { "false" }),
    ]
}

async fn get_auth_details(token: &str) -> Result<AuthDetailsResponse> {
    let response = crate::http::client()
        .get(format!("{API_BASE_URL}/auth"))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|error| Error::Any(anyhow::anyhow!("Neon auth check failed: {error}")))?;

    let status = response.status();
    let retry_after = extract_retry_after(&response);
    let body = read_body(response).await;
    if !status.is_success() {
        return Err(format_api_error(
            "Neon auth check",
            status,
            retry_after.as_deref(),
            &body,
        ));
    }

    serde_json::from_str(&body).map_err(|_| {
        Error::Any(anyhow::anyhow!(
            "Failed to decode Neon auth response (HTTP {status})."
        ))
    })
}

/// Validates a pasted API key via `/auth`, then persists it encrypted.
/// Validating via `/auth` works for personal, organization, and project-scoped
/// keys without requiring an `org_id` up front.
pub async fn save_token(storage: &Storage, token: String) -> Result<bool> {
    let token = token.trim().to_string();
    if token.is_empty() {
        return Err(Error::Any(anyhow::anyhow!("Neon API key is empty")));
    }
    let validation = async { get_auth_details(&token).await.map(|_| ()) };
    store_if_current(validation, || store_token(storage, &token)).await
}

/// The Neon account the stored key belongs to (`/users/me`), falling back to
/// `/auth` for organization- or project-scoped keys that have no user profile.
pub async fn current_account(storage: &Storage) -> Result<NeonAccount> {
    let token = require_token(storage)?;
    let response = crate::http::client()
        .get(format!("{API_BASE_URL}/users/me"))
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|error| Error::Any(anyhow::anyhow!("Neon account request failed: {error}")))?;

    let status = response.status();
    let retry_after = extract_retry_after(&response);
    let body = read_body(response).await;

    if matches!(
        status,
        reqwest::StatusCode::FORBIDDEN | reqwest::StatusCode::NOT_FOUND
    ) {
        let auth = get_auth_details(&token).await?;
        return Ok(NeonAccount {
            email: String::new(),
            name: auth.account_id,
        });
    }

    if !status.is_success() {
        return Err(format_api_error(
            "Neon account request",
            status,
            retry_after.as_deref(),
            &body,
        ));
    }

    serde_json::from_str(&body).map_err(|_| {
        Error::Any(anyhow::anyhow!(
            "Failed to decode Neon account response (HTTP {status})."
        ))
    })
}

pub async fn list_organizations(storage: &Storage) -> Result<NeonOrganizationList> {
    let token = require_token(storage)?;
    let response = crate::http::client()
        .get(format!("{API_BASE_URL}/users/me/organizations"))
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|error| {
            Error::Any(anyhow::anyhow!(
                "Neon organizations request failed: {error}"
            ))
        })?;

    let status = response.status();
    let retry_after = extract_retry_after(&response);
    let body = read_body(response).await;
    if matches!(
        status,
        reqwest::StatusCode::FORBIDDEN | reqwest::StatusCode::NOT_FOUND
    ) {
        let auth = get_auth_details(&token).await?;
        if !auth.requires_org_id() {
            return Ok(NeonOrganizationList {
                organizations: Vec::new(),
                requires_org_id: false,
            });
        }
    }

    if !status.is_success() {
        return Err(format_api_error(
            "Neon organizations request",
            status,
            retry_after.as_deref(),
            &body,
        ));
    }

    let parsed: OrganizationsResponse = serde_json::from_str(&body).map_err(|_| {
        Error::Any(anyhow::anyhow!(
            "Failed to decode Neon organizations response (HTTP {status})."
        ))
    })?;

    let requires_org_id =
        !parsed.organizations.is_empty() || get_auth_details(&token).await?.requires_org_id();
    let organizations = parsed
        .organizations
        .into_iter()
        .map(|org| {
            let name = if org.name.trim().is_empty() {
                org.id.clone()
            } else {
                org.name
            };
            NeonOrganization { id: org.id, name }
        })
        .collect();
    Ok(NeonOrganizationList {
        organizations,
        requires_org_id,
    })
}

impl NeonProjectList {
    fn append_page(&mut self, page: ProjectsResponse, cursor: Option<&str>) -> Option<String> {
        self.unavailable_project_ids
            .extend(page.unavailable_project_ids);
        self.projects
            .extend(page.projects.into_iter().map(|project| {
                let name = if project.name.trim().is_empty() {
                    project.id.clone()
                } else {
                    project.name
                };
                NeonProject {
                    id: project.id,
                    name,
                    region_id: project.region_id,
                }
            }));

        page.pagination
            .as_ref()
            .and_then(Pagination::next_cursor)
            .filter(|next| Some(*next) != cursor)
            .map(str::to_owned)
    }
}

/// Lists every project accessible to the stored key, scoped to `org_id` when
/// supplied (required by Neon for personal API keys).
pub async fn list_projects(storage: &Storage, org_id: Option<&str>) -> Result<NeonProjectList> {
    let token = require_token(storage)?;
    let client = crate::http::client();
    let limit = PAGE_LIMIT.to_string();
    let mut projects = NeonProjectList::default();
    let mut cursor: Option<String> = None;

    for _ in 0..MAX_PAGES {
        let query = build_projects_query(&limit, org_id, cursor.as_deref());
        let response = client
            .get(format!("{API_BASE_URL}/projects"))
            .query(&query)
            .bearer_auth(&token)
            .send()
            .await
            .map_err(|error| {
                Error::Any(anyhow::anyhow!("Neon projects request failed: {error}"))
            })?;

        let status = response.status();
        let retry_after = extract_retry_after(&response);
        let body = read_body(response).await;
        if !status.is_success() {
            return Err(format_api_error(
                "Neon projects request",
                status,
                retry_after.as_deref(),
                &body,
            ));
        }

        let parsed: ProjectsResponse = serde_json::from_str(&body).map_err(|_| {
            Error::Any(anyhow::anyhow!(
                "Failed to decode Neon projects response (HTTP {status})."
            ))
        })?;

        cursor = projects.append_page(parsed, cursor.as_deref());
        if cursor.is_none() {
            break;
        }
    }

    Ok(projects)
}

/// Lists every branch of a project, following cursor pagination so projects
/// with many preview branches are not truncated. Primary branches sort first.
pub async fn list_branches(storage: &Storage, project_id: &str) -> Result<Vec<NeonBranch>> {
    let token = require_token(storage)?;
    let url = build_api_url(&["projects", project_id, "branches"])?;
    let client = crate::http::client();
    let limit = PAGE_LIMIT.to_string();
    let mut branches = Vec::new();
    let mut cursor: Option<String> = None;

    for _ in 0..MAX_PAGES {
        let mut request = client
            .get(url.clone())
            .query(&[("limit", limit.as_str())])
            .bearer_auth(&token);
        if let Some(cursor) = &cursor {
            request = request.query(&[("cursor", cursor.as_str())]);
        }

        let response = request.send().await.map_err(|error| {
            Error::Any(anyhow::anyhow!("Neon branches request failed: {error}"))
        })?;

        let status = response.status();
        let retry_after = extract_retry_after(&response);
        let body = read_body(response).await;
        if !status.is_success() {
            return Err(format_api_error(
                "Neon branches request",
                status,
                retry_after.as_deref(),
                &body,
            ));
        }

        let parsed: BranchesResponse = serde_json::from_str(&body).map_err(|_| {
            Error::Any(anyhow::anyhow!(
                "Failed to decode Neon branches response (HTTP {status})."
            ))
        })?;

        let page_size = parsed.branches.len();
        let next_cursor = parsed
            .pagination
            .as_ref()
            .and_then(Pagination::next_cursor)
            .map(ToString::to_string);
        branches.extend(parsed.branches.into_iter().map(|branch| {
            let is_default = branch.is_default();
            let name = if branch.name.trim().is_empty() {
                branch.id.clone()
            } else {
                branch.name
            };
            NeonBranch {
                id: branch.id,
                name,
                is_default,
            }
        }));

        if page_size == 0 {
            break;
        }
        match next_cursor {
            Some(next) if Some(&next) != cursor.as_ref() => cursor = Some(next),
            _ => break,
        }
    }

    // Keep Neon's order among peers while lifting primary/default branches to
    // the top so they are easy to spot even with dozens of preview branches.
    branches.sort_by_key(|branch| !branch.is_default);
    Ok(branches)
}

/// Lists databases on a specific branch (so preview branches show their own
/// databases instead of inheriting the project's default branch list).
pub async fn list_branch_databases(
    storage: &Storage,
    project_id: &str,
    branch_id: &str,
) -> Result<Vec<NeonBranchDatabase>> {
    let token = require_token(storage)?;
    let url = build_api_url(&["projects", project_id, "branches", branch_id, "databases"])?;
    let response = crate::http::client()
        .get(url)
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|error| Error::Any(anyhow::anyhow!("Neon databases request failed: {error}")))?;

    let status = response.status();
    let retry_after = extract_retry_after(&response);
    let body = read_body(response).await;
    if !status.is_success() {
        return Err(format_api_error(
            "Neon databases request",
            status,
            retry_after.as_deref(),
            &body,
        ));
    }

    let parsed: DatabasesResponse = serde_json::from_str(&body).map_err(|_| {
        Error::Any(anyhow::anyhow!(
            "Failed to decode Neon databases response (HTTP {status})."
        ))
    })?;

    Ok(parsed
        .databases
        .into_iter()
        .map(|db| NeonBranchDatabase {
            name: db.name,
            owner_name: db.owner_name,
        })
        .collect())
}

/// Lists login-capable Postgres roles on a specific branch so the user can
/// connect as a role other than the database owner.
pub async fn list_branch_roles(
    storage: &Storage,
    project_id: &str,
    branch_id: &str,
) -> Result<Vec<NeonRole>> {
    let token = require_token(storage)?;
    let url = build_api_url(&["projects", project_id, "branches", branch_id, "roles"])?;
    let response = crate::http::client()
        .get(url)
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|error| Error::Any(anyhow::anyhow!("Neon roles request failed: {error}")))?;

    let status = response.status();
    let retry_after = extract_retry_after(&response);
    let body = read_body(response).await;
    if !status.is_success() {
        return Err(format_api_error(
            "Neon roles request",
            status,
            retry_after.as_deref(),
            &body,
        ));
    }

    let parsed: RolesResponse = serde_json::from_str(&body).map_err(|_| {
        Error::Any(anyhow::anyhow!(
            "Failed to decode Neon roles response (HTTP {status})."
        ))
    })?;

    Ok(parsed
        .roles
        .into_iter()
        .filter(RoleResponse::has_password)
        .map(|role| NeonRole {
            name: role.name,
            protected: role.protected,
        })
        .collect())
}

/// Mints a pooled or direct connection URI (password embedded) for a database
/// and role on a branch. This is the credential Dora stores on the connection
/// so the user never has to copy a password.
pub async fn create_connection_uri(
    storage: &Storage,
    project_id: &str,
    branch_id: &str,
    database_name: &str,
    role_name: &str,
    pooled: bool,
) -> Result<String> {
    let token = require_token(storage)?;
    let url = build_api_url(&["projects", project_id, "connection_uri"])?;
    let query = build_connection_uri_query(branch_id, database_name, role_name, pooled);
    let response = crate::http::client()
        .get(url)
        .query(&query)
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|error| {
            Error::Any(anyhow::anyhow!(
                "Neon connection URI request failed: {error}"
            ))
        })?;

    let status = response.status();
    let retry_after = extract_retry_after(&response);
    let body = read_body(response).await;
    if !status.is_success() {
        return Err(format_api_error(
            "Neon connection URI request",
            status,
            retry_after.as_deref(),
            &body,
        ));
    }

    let parsed: ConnectionUriResponse = serde_json::from_str(&body).map_err(|_| {
        Error::Any(anyhow::anyhow!(
            "Failed to decode Neon connection URI response (HTTP {status})."
        ))
    })?;
    Ok(parsed.uri)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn stale_validation_cannot_replace_or_restore_a_key() {
        let path = std::env::temp_dir().join(format!("dora-neon-{}.sqlite", uuid::Uuid::new_v4()));
        let storage = Storage::new(path.clone()).expect("storage should initialize");
        let save = |key: &'static str| storage.set_setting(TOKEN_SETTING_KEY, key);
        let stored = || storage.get_setting(TOKEN_SETTING_KEY).unwrap();

        let (finish_first, first_done) = tokio::sync::oneshot::channel::<()>();
        let (first, second) = tokio::join!(
            store_if_current(
                async {
                    first_done.await.unwrap();
                    Ok(())
                },
                || save("first"),
            ),
            async {
                let result = store_if_current(async { Ok(()) }, || save("second")).await;
                finish_first.send(()).unwrap();
                result
            },
        );
        assert!(!first.unwrap());
        assert!(second.unwrap());
        assert_eq!(stored().as_deref(), Some("second"));

        let late = store_if_current(async { disconnect(&storage) }, || save("late")).await;
        assert!(!late.unwrap());
        assert_eq!(stored(), None);

        save("kept").unwrap();
        let rejected = store_if_current(
            async { Err(Error::Any(anyhow::anyhow!("rejected"))) },
            || save("bad"),
        )
        .await;
        assert!(rejected.is_err());
        assert_eq!(stored().as_deref(), Some("kept"));

        drop(storage);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn follows_cursor_past_unavailable_projects() {
        let mut list = NeonProjectList::default();
        let first = serde_json::from_str(
            r#"{"projects":[],"unavailable_project_ids":["slow"],"pagination":{"next":"c2"}}"#,
        )
        .unwrap();
        let cursor = list.append_page(first, None);
        assert_eq!(cursor.as_deref(), Some("c2"));
        let second =
            serde_json::from_str(r#"{"projects":[{"id":"ready"}],"pagination":{"cursor":"c2"}}"#)
                .unwrap();
        assert_eq!(list.append_page(second, cursor.as_deref()), None);
        assert_eq!(list.unavailable_project_ids, ["slow"]);
        assert_eq!(list.projects[0].id, "ready");
    }

    #[test]
    fn classifies_neon_errors_before_permissions_without_echoing_details() {
        for (body, expected) in [
            (
                r#"{"code":"PROJECT_SUSPENDED","message":"secret"}"#,
                "suspended",
            ),
            (
                r#"{"code":"FORBIDDEN","message":"Project is suspended"}"#,
                "suspended",
            ),
            (r#"{"code":"ENDPOINT_STARTING"}"#, "waking"),
            (r#"{"message":"secret"}"#, "permission"),
            ("secret", "permission"),
        ] {
            let error =
                format_api_error("Neon", reqwest::StatusCode::FORBIDDEN, None, body).to_string();
            assert!(error.contains(expected));
            assert!(error.contains("HTTP 403"));
            assert!(!error.contains("secret"));
        }
    }

    #[test]
    fn decodes_organizations() {
        let parsed: OrganizationsResponse = serde_json::from_str(
            r#"{ "organizations": [
                { "id": "org-1", "name": "Acme", "handle": "acme", "plan": "free" },
                { "id": "org-2" }
            ] }"#,
        )
        .expect("organizations json should deserialize");
        assert_eq!(parsed.organizations.len(), 2);
        assert_eq!(parsed.organizations[0].id, "org-1");
        assert_eq!(parsed.organizations[0].name, "Acme");
        assert_eq!(parsed.organizations[1].name, "");
    }

    #[test]
    fn decodes_projects() {
        let parsed: ProjectsResponse = serde_json::from_str(
            r#"{ "projects": [ { "id": "cool-darkness-123", "name": "my-app", "region_id": "aws-us-east-2" } ] }"#,
        )
        .expect("projects json should deserialize");
        assert_eq!(parsed.projects.len(), 1);
        assert_eq!(parsed.projects[0].id, "cool-darkness-123");
        assert_eq!(parsed.projects[0].name, "my-app");
        assert_eq!(parsed.projects[0].region_id, "aws-us-east-2");
    }

    #[test]
    fn build_projects_query_includes_org_id_and_cursor() {
        let with_org = build_projects_query("100", Some("org-123"), Some("cur-1"));
        assert_eq!(
            with_org,
            vec![
                ("limit", "100".to_string()),
                ("org_id", "org-123".to_string()),
                ("cursor", "cur-1".to_string()),
            ]
        );

        let without_org = build_projects_query("100", None, None);
        assert_eq!(without_org, vec![("limit", "100".to_string())]);
    }

    #[test]
    fn build_connection_uri_query_sets_pooled_flag() {
        let pooled = build_connection_uri_query("br-1", "neondb", "neondb_owner", true);
        assert_eq!(pooled[3], ("pooled", "true"));

        let direct = build_connection_uri_query("br-1", "neondb", "readonly_role", false);
        assert_eq!(direct[2], ("role_name", "readonly_role"));
        assert_eq!(direct[3], ("pooled", "false"));
    }

    #[test]
    fn picks_default_branch_field() {
        let parsed: BranchesResponse = serde_json::from_str(
            r#"{ "branches": [
                { "id": "br-1", "default": false },
                { "id": "br-2", "default": true }
            ] }"#,
        )
        .expect("branches json should deserialize");
        let chosen = parsed
            .branches
            .iter()
            .find(|b| b.is_default())
            .map(|b| &b.id);
        assert_eq!(chosen, Some(&"br-2".to_string()));
    }

    #[test]
    fn tolerates_primary_only_payload() {
        let parsed: BranchesResponse =
            serde_json::from_str(r#"{ "branches": [ { "id": "br-1", "primary": true } ] }"#)
                .expect("branches json should deserialize with primary only");
        assert!(parsed.branches[0].is_default());
    }

    #[test]
    fn tolerates_both_default_and_primary_keys() {
        // Current Neon payloads carry both keys; aliasing one onto the other
        // used to fail with a serde duplicate-field error.
        let parsed: BranchesResponse = serde_json::from_str(
            r#"{ "branches": [ { "id": "br-1", "default": true, "primary": true } ] }"#,
        )
        .expect("branches json should deserialize with both default and primary");
        assert!(parsed.branches[0].is_default());
    }

    #[test]
    fn decodes_branches_with_next_pagination_cursor() {
        let parsed: BranchesResponse = serde_json::from_str(
            r#"{
                "branches": [
                    { "id": "br-main", "name": "main", "default": true },
                    { "id": "br-prev", "name": "preview/pr-123", "primary": false }
                ],
                "pagination": { "next": "cursor-page-2" }
            }"#,
        )
        .expect("paginated branches json should deserialize");
        assert_eq!(parsed.branches.len(), 2);
        assert_eq!(
            parsed.pagination.as_ref().and_then(Pagination::next_cursor),
            Some("cursor-page-2")
        );
    }

    #[test]
    fn tolerates_branch_missing_name() {
        // A sparse payload (no `name`) must still decode — name falls back to "".
        let parsed: BranchesResponse =
            serde_json::from_str(r#"{ "branches": [ { "id": "br-1", "default": true } ] }"#)
                .expect("branches json should deserialize without a name");
        assert_eq!(parsed.branches[0].name, "");
    }

    #[test]
    fn decodes_database_owner_as_role() {
        let parsed: DatabasesResponse = serde_json::from_str(
            r#"{ "databases": [ { "name": "neondb", "owner_name": "neondb_owner" } ] }"#,
        )
        .expect("databases json should deserialize");
        assert_eq!(parsed.databases[0].name, "neondb");
        assert_eq!(parsed.databases[0].owner_name, "neondb_owner");
    }

    #[test]
    fn decodes_roles_and_keeps_only_password_roles() {
        let parsed: RolesResponse = serde_json::from_str(
            r#"{ "roles": [
                { "name": "neondb_owner", "protected": false, "authentication_method": "password" },
                { "name": "cloud_admin", "protected": true },
                { "name": "sso_user", "protected": false, "authentication_method": "oauth" },
                { "name": "ci_user", "protected": false, "authentication_method": "oidc" },
                { "name": "internal_nologin", "protected": true, "authentication_method": "no_login" }
            ] }"#,
        )
        .expect("roles json should deserialize");
        let login_roles: Vec<&str> = parsed
            .roles
            .iter()
            .filter(|r| r.has_password())
            .map(|r| r.name.as_str())
            .collect();
        assert_eq!(login_roles, vec!["neondb_owner", "cloud_admin"]);
    }

    #[test]
    fn decodes_projects_with_pagination_cursor() {
        let parsed: ProjectsResponse = serde_json::from_str(
            r#"{ "projects": [ { "id": "p1", "name": "one" } ], "pagination": { "cursor": "next-cursor" } }"#,
        )
        .expect("paginated projects json should deserialize");
        assert_eq!(parsed.projects.len(), 1);
        assert_eq!(
            parsed.pagination.as_ref().and_then(Pagination::next_cursor),
            Some("next-cursor")
        );
    }

    #[test]
    fn decodes_auth_details() {
        let parsed: AuthDetailsResponse = serde_json::from_str(
            r#"{ "account_id": "org-abc-123", "auth_method": "api_key_org" }"#,
        )
        .expect("auth details json should deserialize");
        assert_eq!(parsed.account_id, "org-abc-123");
    }

    #[test]
    fn decodes_account_fields() {
        let account: NeonAccount = serde_json::from_str(
            r#"{ "id": "u-1", "email": "dev@example.com", "name": "Dev", "image": "x" }"#,
        )
        .expect("account json should deserialize and ignore extra fields");
        assert_eq!(account.email, "dev@example.com");
        assert_eq!(account.name, "Dev");
    }

    #[test]
    fn tolerates_account_missing_name() {
        let account: NeonAccount = serde_json::from_str(r#"{ "email": "dev@example.com" }"#)
            .expect("account json should deserialize with only email");
        assert_eq!(account.email, "dev@example.com");
        assert_eq!(account.name, "");
    }

    #[test]
    fn decodes_connection_uri() {
        let parsed: ConnectionUriResponse = serde_json::from_str(
            r#"{ "uri": "postgresql://neondb_owner:pass@ep-x-pooler.neon.tech/neondb?sslmode=require" }"#,
        )
        .expect("uri json");
        assert!(parsed.uri.contains("pooler"));
    }

    #[test]
    fn formats_rate_limit_error_in_plain_words() {
        let with_header = format_api_error(
            "Neon projects request",
            reqwest::StatusCode::TOO_MANY_REQUESTS,
            Some("12"),
            r#"{"code":"TOO_MANY_REQUESTS","message":"rate limit exceeded"}"#,
        )
        .to_string();
        assert!(with_header.contains("rate limit"));
        assert!(with_header.contains("12 seconds"));

        let without_header = format_api_error(
            "Neon projects request",
            reqwest::StatusCode::TOO_MANY_REQUESTS,
            None,
            "",
        )
        .to_string();
        assert!(without_header.contains("rate limit"));
        assert!(without_header.contains("Wait a moment"));
    }

    #[test]
    fn formats_waking_compute_error_in_plain_words() {
        let locked = format_api_error(
            "Neon connection URI request",
            reqwest::StatusCode::LOCKED,
            None,
            r#"{"code":"PROJECT_LOCKED","message":"project already has conflicting operations"}"#,
        )
        .to_string();
        assert!(locked.contains("waking up or busy"));

        let waking_body = format_api_error(
            "Neon databases request",
            reqwest::StatusCode::SERVICE_UNAVAILABLE,
            None,
            r#"{"code":"ENDPOINT_STARTING","message":"compute endpoint is starting"}"#,
        )
        .to_string();
        assert!(waking_body.contains("waking up or busy"));
    }

    #[test]
    fn formats_unauthorized_and_json_errors_cleanly() {
        let unauth = format_api_error(
            "Neon auth check",
            reqwest::StatusCode::UNAUTHORIZED,
            None,
            "invalid",
        )
        .to_string();
        assert!(unauth.contains("rejected this API key"));

        let generic = format_api_error(
            "Neon branches request",
            reqwest::StatusCode::NOT_FOUND,
            None,
            r#"{"code":"NOT_FOUND","message":"project not found"}"#,
        )
        .to_string();
        assert!(generic.contains("HTTP 404"));
        assert!(!generic.contains("project not found"));
        assert!(!generic.contains("{\"code\""));
    }

    #[test]
    fn preserves_error_code_even_when_message_is_empty() {
        let waking = format_api_error(
            "Neon branches request",
            reqwest::StatusCode::CONFLICT,
            None,
            r#"{"code":"PROJECT_LOCKED","message":""}"#,
        )
        .to_string();
        assert!(waking.contains("waking up or busy"));
    }

    #[test]
    fn build_api_url_encodes_and_validates_segments() {
        let valid = build_api_url(&["projects", "proj-1", "branches", "br-1", "databases"])
            .expect("valid segments should build URL");
        assert_eq!(
            valid.as_str(),
            "https://console.neon.tech/api/v2/projects/proj-1/branches/br-1/databases"
        );

        let encoded = build_api_url(&["projects", "a/b?x=1#y", "branches"])
            .expect("special characters should be percent-encoded");
        assert_eq!(
            encoded.as_str(),
            "https://console.neon.tech/api/v2/projects/a%2Fb%3Fx=1%23y/branches"
        );

        assert!(build_api_url(&["projects", "", "branches"]).is_err());
        assert!(build_api_url(&["projects", "..", "branches"]).is_err());
    }

    #[test]
    fn decodes_auth_details_with_auth_method() {
        let parsed: AuthDetailsResponse =
            serde_json::from_str(r#"{"account_id":"org-abc","auth_method":"api_key_org"}"#)
                .expect("auth details should deserialize");
        assert_eq!(parsed.account_id, "org-abc");
        assert_eq!(parsed.auth_method, "api_key_org");
    }
}
