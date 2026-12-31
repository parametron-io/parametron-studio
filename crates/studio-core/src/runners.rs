//! Runners of a PDM server, for instance administrators. The contract is
//! parametron-io/parametron-pdm#132.

use std::fmt;

use crate::auth::SecretString;
use crate::error::PdmError;
use crate::pdm::model::{
    CreateRunnerJoinKeyRequest, Runner, RunnerCheck, RunnerCurrentJob, RunnerJoinKeyResponse,
    RunnerPhase, RunnerProject, RunnersResponse,
};
use crate::pdm::PdmClient;
use crate::runner_command::{
    is_safe_join_key, new_runner_command, reconnect_runner_command, update_runner_command,
    RunnerAddressError, RunnerImage, RunnerJoin, RunnerServerAddress,
};

/// Largest page the server gives.
const PAGE_SIZE: u32 = 200;

/// All runners of a server.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunnerList {
    pub runners: Vec<RunnerView>,
    pub runner_image: String,
    /// Address of the file storage, `None` when the server keeps the files.
    pub storage_origin: Option<String>,
}

/// A runner of a server that knows the contract, so it always has a phase.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunnerView {
    pub id: i64,
    pub name: String,
    pub phase: RunnerPhase,
    pub os: String,
    pub version: String,
    pub cad_version: String,
    /// Runs commands written in repositories, as the runner last reported.
    pub allows_commands: bool,
    pub check: Option<RunnerCheck>,
    /// `None` when it works for all projects.
    pub project: Option<RunnerProject>,
    pub current_job: Option<RunnerCurrentJob>,
    pub joined_at: Option<String>,
    pub join_expires_at: Option<String>,
    pub last_heartbeat_at: Option<String>,
    pub revoked_at: Option<String>,
    pub created_at: String,
}

impl TryFrom<Runner> for RunnerView {
    type Error = RunnerError;

    fn try_from(runner: Runner) -> Result<Self, RunnerError> {
        Ok(Self {
            id: runner.id,
            name: runner.name,
            phase: runner.phase.ok_or(RunnerError::ServerTooOld)?,
            os: runner.os,
            version: runner.version,
            cad_version: runner.cad_version,
            allows_commands: runner.capabilities.iter().any(|name| name == "shell"),
            check: runner.check,
            project: runner.project,
            current_job: runner.current_job,
            joined_at: runner.joined_at,
            join_expires_at: runner.join_expires_at,
            last_heartbeat_at: runner.last_heartbeat_at,
            revoked_at: runner.revoked_at,
            created_at: runner.created_at,
        })
    }
}

/// What the start command of a runner needs besides the key.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunnerStart {
    /// As typed. It is checked before anything is sent.
    pub server_address: String,
    pub allow_commands: bool,
}

/// A runner that waits for its first connection.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunnerConnect {
    pub runner: RunnerView,
    /// Holds the join key, which the server never shows again.
    pub command: SecretString,
    pub expires_at: String,
}

#[derive(Debug, Clone, PartialEq)]
pub enum RunnerError {
    Pdm(PdmError),
    /// A PDM server from before these requests.
    ServerTooOld,
    Address(RunnerAddressError),
    /// The image of the server cannot be part of a command.
    InvalidImage,
}

impl RunnerError {
    #[must_use]
    pub fn code(&self) -> &str {
        match self {
            Self::Pdm(error) => error.code(),
            Self::ServerTooOld => "server_too_old",
            Self::Address(RunnerAddressError::Invalid) => "invalid_runner_server_address",
            Self::Address(RunnerAddressError::Local) => "local_runner_server_address",
            Self::InvalidImage => "invalid_runner_image",
        }
    }

    #[must_use]
    pub fn request_id(&self) -> Option<&str> {
        match self {
            Self::Pdm(error) => error.request_id(),
            _ => None,
        }
    }
}

impl fmt::Display for RunnerError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Pdm(error) => write!(f, "{error}"),
            Self::ServerTooOld => {
                write!(f, "This server is too old for this. Update it first.")
            }
            Self::Address(RunnerAddressError::Invalid) => write!(
                f,
                "the server address may only be http or https, a host and a port"
            ),
            Self::Address(RunnerAddressError::Local) => {
                write!(f, "the server address means the computer of the runner")
            }
            Self::InvalidImage => write!(f, "the server sent an invalid runner image"),
        }
    }
}

impl std::error::Error for RunnerError {}

impl From<PdmError> for RunnerError {
    fn from(error: PdmError) -> Self {
        match error {
            // The answer for a path or method the server does not know. When it
            // knows the request, a missing runner has the code `not_found`.
            PdmError::UnexpectedStatus {
                status: 404 | 405, ..
            } => Self::ServerTooOld,
            other => Self::Pdm(other),
        }
    }
}

/// Every runner of the server, from all pages.
pub async fn list_runners(client: &PdmClient) -> Result<RunnerList, RunnerError> {
    let mut page = client.list_runners(PAGE_SIZE, 0).await?;
    let mut list = RunnerList {
        runner_image: image_text(&mut page)?,
        storage_origin: page.storage_origin.take(),
        runners: Vec::new(),
    };
    let mut received: u32 = 0;
    loop {
        let count = u32::try_from(page.runners.len()).unwrap_or(u32::MAX);
        for runner in page.runners {
            list.runners.push(runner.try_into()?);
        }
        received = received.saturating_add(count);
        if count == 0 || u64::from(received) >= page.total {
            return Ok(list);
        }
        page = client.list_runners(PAGE_SIZE, received).await?;
    }
}

pub async fn get_runner(client: &PdmClient, runner_id: i64) -> Result<RunnerView, RunnerError> {
    client.get_runner(runner_id).await?.try_into()
}

/// Make a runner for one project, or for all without `project_id`, and the
/// command that starts it.
pub async fn create_runner(
    client: &PdmClient,
    name: &str,
    project_id: Option<i64>,
    start: &RunnerStart,
) -> Result<RunnerConnect, RunnerError> {
    let (server, image) = prepare(client, start).await?;
    let request = CreateRunnerJoinKeyRequest {
        name: name.to_string(),
        project_id,
    };
    let response = client.create_runner_join_key(&request).await?;
    connect(response, |key| {
        let join = RunnerJoin {
            server: &server,
            key,
        };
        new_runner_command(&image, join, start.allow_commands)
    })
}

/// Make a new join key and command for an existing runner. Its old key and its
/// connection stop working at once.
pub async fn reconnect_runner(
    client: &PdmClient,
    runner_id: i64,
    start: &RunnerStart,
) -> Result<RunnerConnect, RunnerError> {
    let (server, image) = prepare(client, start).await?;
    let response = client.replace_runner_join_key(runner_id).await?;
    connect(response, |key| {
        let join = RunnerJoin {
            server: &server,
            key,
        };
        reconnect_runner_command(&image, join, start.allow_commands)
    })
}

/// Ask a runner to check itself again.
pub async fn request_runner_check(
    client: &PdmClient,
    runner_id: i64,
) -> Result<RunnerView, RunnerError> {
    client.request_runner_check(runner_id).await?.try_into()
}

pub async fn remove_runner(client: &PdmClient, runner_id: i64) -> Result<(), RunnerError> {
    client.revoke_runner(runner_id).await?;
    Ok(())
}

/// The command that updates a runner to the image of the server. It keeps the
/// setting of the runner for commands written in repositories.
pub async fn runner_update_command(
    client: &PdmClient,
    runner_id: i64,
) -> Result<String, RunnerError> {
    let runner = get_runner(client, runner_id).await?;
    let image = server_image(client).await?;
    Ok(update_runner_command(&image, runner.allows_commands))
}

/// Everything that can go wrong with the command is checked before the server
/// makes a key, because that key would be lost.
async fn prepare(
    client: &PdmClient,
    start: &RunnerStart,
) -> Result<(RunnerServerAddress, RunnerImage), RunnerError> {
    let server = RunnerServerAddress::parse(&start.server_address).map_err(RunnerError::Address)?;
    let image = server_image(client).await?;
    Ok((server, image))
}

async fn server_image(client: &PdmClient) -> Result<RunnerImage, RunnerError> {
    let mut page = client.list_runners(1, 0).await?;
    RunnerImage::parse(&image_text(&mut page)?).ok_or(RunnerError::InvalidImage)
}

/// Older servers have the list, but no image in it.
fn image_text(page: &mut RunnersResponse) -> Result<String, RunnerError> {
    page.runner_image.take().ok_or(RunnerError::ServerTooOld)
}

fn connect(
    response: RunnerJoinKeyResponse,
    command: impl FnOnce(&SecretString) -> SecretString,
) -> Result<RunnerConnect, RunnerError> {
    if !is_safe_join_key(response.join_key.expose_secret()) {
        return Err(RunnerError::Pdm(PdmError::InvalidResponse {
            status: 201,
            request_id: None,
        }));
    }
    Ok(RunnerConnect {
        command: command(&response.join_key),
        runner: response.runner.try_into()?,
        expires_at: response.expires_at,
    })
}

#[cfg(test)]
#[path = "runners_tests.rs"]
mod tests;
