//! Status of a PDM server and its tests, for administrators. The contract is
//! parametron-io/parametron-pdm#151.

use std::fmt;

use crate::error::PdmError;
use crate::pdm::model::{AdminServer, AdminServerEmailTestRequest, AdminServerTest};
use crate::pdm::PdmClient;

#[derive(Debug, Clone, PartialEq)]
pub enum AdminServerError {
    Pdm(PdmError),
    /// A PDM server from before these requests.
    ServerTooOld,
    /// This computer gave no random numbers for a password.
    NoRandomNumbers,
}

impl AdminServerError {
    #[must_use]
    pub fn code(&self) -> &str {
        match self {
            Self::Pdm(error) => error.code(),
            Self::ServerTooOld => "server_too_old",
            Self::NoRandomNumbers => "random_numbers_unavailable",
        }
    }

    #[must_use]
    pub fn request_id(&self) -> Option<&str> {
        match self {
            Self::Pdm(error) => error.request_id(),
            Self::ServerTooOld | Self::NoRandomNumbers => None,
        }
    }
}

impl fmt::Display for AdminServerError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Pdm(error) => write!(f, "{error}"),
            Self::ServerTooOld => {
                write!(f, "This server is too old for this. Update it first.")
            }
            Self::NoRandomNumbers => {
                write!(f, "this computer could not make a secure password")
            }
        }
    }
}

impl std::error::Error for AdminServerError {}

impl From<PdmError> for AdminServerError {
    fn from(error: PdmError) -> Self {
        match error {
            // The answer for a path or method the server does not know.
            PdmError::UnexpectedStatus {
                status: 404 | 405, ..
            } => Self::ServerTooOld,
            other => Self::Pdm(other),
        }
    }
}

/// The last check of everything. The server does not check anew for this.
pub async fn admin_server(client: &PdmClient) -> Result<AdminServer, AdminServerError> {
    Ok(client.admin_server().await?)
}

/// Write, read and delete a small file in the file storage of the server.
pub async fn test_server_storage(client: &PdmClient) -> Result<AdminServerTest, AdminServerError> {
    Ok(client.test_admin_server_storage().await?)
}

/// Send one short email.
pub async fn test_server_email(
    client: &PdmClient,
    to: &str,
) -> Result<AdminServerTest, AdminServerError> {
    let request = AdminServerEmailTestRequest {
        to: to.trim().to_string(),
    };
    Ok(client.test_admin_server_email(&request).await?)
}

#[cfg(test)]
#[path = "admin_server_tests.rs"]
mod tests;
