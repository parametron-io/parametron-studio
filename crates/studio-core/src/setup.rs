//! First setup of a PDM server: ask for its state, check the setup code and
//! finish. The contract is parametron-io/parametron-pdm#122.

use std::fmt;

use base64::engine::general_purpose::STANDARD;
use base64::Engine;

use crate::config::PdmClientConfig;
use crate::error::PdmError;
use crate::pdm::model::{SetupChecks, SetupStateResponse, VerifySetupRequest};
use crate::pdm::PdmClient;
use crate::session::AuthError;
use crate::{no_token_provider, SecretString};

/// Largest company logo Studio reads.
pub const MAX_SETUP_LOGO_BYTES: usize = 1024 * 1024;

const PDM_SERVICE_NAME: &str = "parametron-pdm";

/// Every value the contract allows in `details.field`.
const SETUP_FIELDS: [&str; 7] = [
    "company.name",
    "company.time_zone",
    "company.logo_base64",
    "administrator.username",
    "administrator.email",
    "administrator.password",
    "approvals",
];

/// Company shown before anyone is signed in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SetupCompany {
    pub name: String,
    /// The logo as a `data:` URL.
    pub logo: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SetupStatus {
    Required,
    Done(Option<SetupCompany>),
    /// A PDM server from before the setup requests.
    Unsupported,
}

/// Error of a setup request. The text of the server is left out of the
/// message, because it answers a request that holds the code and a password.
#[derive(Debug, Clone, PartialEq)]
pub enum SetupError {
    Pdm(PdmError),
    Auth(AuthError),
    NotAPdmServer,
}

impl SetupError {
    #[must_use]
    pub fn code(&self) -> &str {
        match self {
            Self::Pdm(error) => error.code(),
            Self::Auth(error) => error.code(),
            Self::NotAPdmServer => "not_a_pdm_server",
        }
    }

    /// The entry the server refused, when it named one of the contract.
    #[must_use]
    pub fn field(&self) -> Option<&'static str> {
        let field = self.detail("field")?.as_str()?;
        SETUP_FIELDS.into_iter().find(|known| *known == field)
    }

    #[must_use]
    pub fn retry_after_seconds(&self) -> Option<u64> {
        self.detail("retry_after_seconds")?.as_u64()
    }

    #[must_use]
    pub fn request_id(&self) -> Option<&str> {
        match self {
            Self::Pdm(error) => error.request_id(),
            Self::Auth(_) | Self::NotAPdmServer => None,
        }
    }

    fn detail(&self, key: &str) -> Option<&serde_json::Value> {
        match self {
            Self::Pdm(error) => error.details()?.get(key),
            Self::Auth(_) | Self::NotAPdmServer => None,
        }
    }
}

impl fmt::Display for SetupError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            // The answer may repeat what was typed, so its text stays out.
            Self::Pdm(PdmError::Api { .. }) => f.write_str("the server refused the request"),
            Self::Pdm(error) => write!(f, "{error}"),
            Self::Auth(error) => write!(f, "{error}"),
            Self::NotAPdmServer => write!(f, "the server is not a Parametron PDM server"),
        }
    }
}

impl std::error::Error for SetupError {}

impl From<PdmError> for SetupError {
    fn from(error: PdmError) -> Self {
        Self::Pdm(error)
    }
}

impl From<AuthError> for SetupError {
    fn from(error: AuthError) -> Self {
        match error {
            AuthError::Pdm(error) => Self::Pdm(error),
            other => Self::Auth(other),
        }
    }
}

/// Ask a server if it is set up. Needs no sign-in and no credential store.
pub async fn setup_status(config: PdmClientConfig) -> Result<SetupStatus, SetupError> {
    let client = PdmClient::new(config, no_token_provider())?;
    match client.setup_state().await {
        Ok(SetupStateResponse::Required) => Ok(SetupStatus::Required),
        Ok(SetupStateResponse::Done { company }) => {
            let Some(company) = company else {
                return Ok(SetupStatus::Done(None));
            };
            let logo = if company.has_logo {
                // Sign-in works without a logo, so a bad one is no error.
                let bytes = client.setup_logo(MAX_SETUP_LOGO_BYTES).await.ok();
                bytes.as_deref().and_then(logo_data_url)
            } else {
                None
            };
            Ok(SetupStatus::Done(Some(SetupCompany {
                name: company.name,
                logo,
            })))
        }
        Err(error) if error.status() == Some(404) => {
            require_pdm_server(&client).await?;
            Ok(SetupStatus::Unsupported)
        }
        // For example a web page that answers every address.
        Err(error @ PdmError::InvalidResponse { .. }) => {
            require_pdm_server(&client).await?;
            Err(error.into())
        }
        Err(error) => Err(error.into()),
    }
}

/// Check the setup code and get the state of the server's parts.
pub async fn verify_setup_code(
    config: PdmClientConfig,
    code: SecretString,
) -> Result<SetupChecks, SetupError> {
    let client = PdmClient::new(config, no_token_provider())?;
    let response = client.verify_setup(&VerifySetupRequest { code }).await?;
    Ok(response.checks)
}

async fn require_pdm_server(client: &PdmClient) -> Result<(), SetupError> {
    match client.health().await {
        Ok(health) if health.service == PDM_SERVICE_NAME => Ok(()),
        // No answer says nothing about what the server is.
        Err(error @ PdmError::Transport { .. }) => Err(error.into()),
        Ok(_) | Err(_) => Err(SetupError::NotAPdmServer),
    }
}

/// The type is taken from the content, not from what the server says.
fn logo_data_url(bytes: &[u8]) -> Option<String> {
    let mime = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        "image/jpeg"
    } else {
        return None;
    };
    Some(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

#[cfg(test)]
#[path = "setup_tests.rs"]
mod tests;
