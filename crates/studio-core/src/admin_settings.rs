//! Settings of a PDM server, for administrators. The contract is
//! parametron-io/parametron-pdm#149, #150 and #152.

use serde_json::Value;

use crate::admin_server::AdminServerError;
use crate::pdm::model::{
    AdminActivityActor, AdminServerSettings, SaveAdminLogoRequest, SaveAdminSettingsRequest,
};
use crate::pdm::PdmClient;

const CHANGES: [&str; 3] = [
    "server.settings_updated",
    "server.logo_updated",
    "server.logo_deleted",
];
/// Other changes of the server may be newer.
const ACTIVITY_LIMIT: u32 = 50;

/// What the server saved, and the revision the next save must name.
pub async fn server_settings(client: &PdmClient) -> Result<AdminServerSettings, AdminServerError> {
    Ok(client.admin_server_settings().await?)
}

/// Save everything in one go. `settings_changed` when `revision` is not the newest.
pub async fn save_settings(
    client: &PdmClient,
    revision: Option<String>,
    settings: Value,
) -> Result<AdminServerSettings, AdminServerError> {
    let request = SaveAdminSettingsRequest { revision, settings };
    Ok(client.save_admin_settings(&request).await?)
}

pub async fn save_logo(
    client: &PdmClient,
    revision: Option<String>,
    logo_base64: String,
) -> Result<AdminServerSettings, AdminServerError> {
    let request = SaveAdminLogoRequest {
        revision,
        logo_base64,
    };
    Ok(client.save_admin_logo(&request).await?)
}

pub async fn remove_logo(
    client: &PdmClient,
    revision: Option<&str>,
) -> Result<AdminServerSettings, AdminServerError> {
    Ok(client.delete_admin_logo(revision).await?)
}

/// Who changed the settings last. The server tells it only in its activity
/// (parametron-io/parametron-pdm#154). Without it nobody is named.
pub async fn last_changed_by(client: &PdmClient) -> Option<AdminActivityActor> {
    let activity = client
        .admin_activity(&[
            ("group", "server".to_string()),
            ("limit", ACTIVITY_LIMIT.to_string()),
        ])
        .await
        .ok()?;
    activity
        .events
        .into_iter()
        .find(|event| CHANGES.contains(&event.action.as_str()))?
        .actor
}

#[cfg(test)]
#[path = "admin_settings_tests.rs"]
mod tests;
