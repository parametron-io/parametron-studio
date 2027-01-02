//! Webhooks that tell other programs about every project, for administrators.
//! The contract is parametron-io/parametron-pdm#156.

use crate::admin_server::AdminServerError;
use crate::pdm::model::{
    AdminWebhook, AdminWebhookTestError, CreateAdminWebhookRequest, UpdateAdminWebhookRequest,
};
use crate::pdm::PdmClient;

pub async fn admin_webhooks(client: &PdmClient) -> Result<Vec<AdminWebhook>, AdminServerError> {
    Ok(client.admin_webhooks().await?.webhooks)
}

pub async fn create_webhook(
    client: &PdmClient,
    request: &CreateAdminWebhookRequest,
) -> Result<AdminWebhook, AdminServerError> {
    Ok(client.create_admin_webhook(request).await?)
}

pub async fn update_webhook(
    client: &PdmClient,
    webhook: i64,
    request: &UpdateAdminWebhookRequest,
) -> Result<AdminWebhook, AdminServerError> {
    Ok(client.update_admin_webhook(webhook, request).await?)
}

pub async fn delete_webhook(client: &PdmClient, webhook: i64) -> Result<(), AdminServerError> {
    client.delete_admin_webhook(webhook).await?;
    Ok(())
}

/// Send one message and wait for the other side. `None` when it was delivered,
/// else why not, written like `error` of the last delivery in the list.
pub async fn test_webhook(
    client: &PdmClient,
    webhook: i64,
) -> Result<Option<String>, AdminServerError> {
    let result = client.test_admin_webhook(webhook).await?;
    Ok(match result.error {
        _ if result.ok => None,
        // The list has only the message here, which names the status.
        Some(AdminWebhookTestError { code, message }) if code == "webhook_delivery_failed" => {
            Some(message)
        }
        Some(AdminWebhookTestError { code, message }) => Some(format!("{code}: {message}")),
        None => Some(String::new()),
    })
}

#[cfg(test)]
#[path = "admin_webhooks_tests.rs"]
mod tests;
