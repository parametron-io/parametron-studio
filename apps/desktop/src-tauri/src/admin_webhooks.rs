//! Commands for the webhooks page of administrators.

use studio_core::admin_server::AdminServerError;
use studio_core::admin_webhooks as webhooks;
use studio_core::pdm::model::{AdminWebhook, CreateAdminWebhookRequest, UpdateAdminWebhookRequest};
use studio_ipc::*;

use super::{manager_for, map_admin_server_error, AuthState};

/// Of the details only what says which field is wrong, and why.
fn map_error(error: AdminServerError) -> IpcError {
    let details: serde_json::Map<_, _> = match &error {
        AdminServerError::Pdm(error) => ["field", "failure_code"]
            .into_iter()
            .filter_map(|key| {
                let value = error.details()?.get(key)?.as_str()?;
                Some((key.to_string(), value.into()))
            })
            .collect(),
        _ => serde_json::Map::new(),
    };
    let mut mapped = map_admin_server_error(error);
    mapped.details = (!details.is_empty()).then(|| details.into());
    mapped
}

fn map_webhook(webhook: AdminWebhook) -> AdminWebhookIpc {
    AdminWebhookIpc {
        id: webhook.id,
        name: webhook.name,
        url: webhook.url.expose_secret().to_string(),
        events: webhook.events,
        enabled: webhook.enabled,
        has_secret: webhook.has_secret,
        last_delivery: webhook
            .last_delivery
            .map(|delivery| AdminWebhookDeliveryIpc {
                at: delivery.at,
                status: delivery.status,
                error: delivery.error,
            }),
    }
}

async fn admin_webhooks_list_impl(
    state: &AuthState,
    request: AuthConnectionRequest,
) -> Result<Vec<AdminWebhookIpc>, IpcError> {
    let manager = manager_for(state, &request)?;
    let list = webhooks::admin_webhooks(manager.client())
        .await
        .map_err(map_error)?;
    Ok(list.into_iter().map(map_webhook).collect())
}

#[tauri::command]
pub(crate) async fn admin_webhooks_list(
    state: tauri::State<'_, AuthState>,
    request: AuthConnectionRequest,
) -> Result<Vec<AdminWebhookIpc>, IpcError> {
    admin_webhooks_list_impl(&state, request).await
}

async fn admin_webhook_create_impl(
    state: &AuthState,
    request: AdminWebhookCreateRequest,
) -> Result<AdminWebhookIpc, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let webhook = CreateAdminWebhookRequest {
        name: request.name,
        url: request.url.into(),
        events: request.events,
        secret: request.secret.map(Into::into),
    };
    webhooks::create_webhook(manager.client(), &webhook)
        .await
        .map(map_webhook)
        .map_err(map_error)
}

#[tauri::command]
pub(crate) async fn admin_webhook_create(
    state: tauri::State<'_, AuthState>,
    request: AdminWebhookCreateRequest,
) -> Result<AdminWebhookIpc, IpcError> {
    admin_webhook_create_impl(&state, request).await
}

async fn admin_webhook_update_impl(
    state: &AuthState,
    request: AdminWebhookUpdateRequest,
) -> Result<AdminWebhookIpc, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let changes = UpdateAdminWebhookRequest {
        name: request.name,
        url: request.url.map(Into::into),
        events: request.events,
        secret: if request.remove_secret {
            Some(None)
        } else {
            request.secret.map(|secret| Some(secret.into()))
        },
        enabled: request.enabled,
    };
    webhooks::update_webhook(manager.client(), request.webhook_id, &changes)
        .await
        .map(map_webhook)
        .map_err(map_error)
}

#[tauri::command]
pub(crate) async fn admin_webhook_update(
    state: tauri::State<'_, AuthState>,
    request: AdminWebhookUpdateRequest,
) -> Result<AdminWebhookIpc, IpcError> {
    admin_webhook_update_impl(&state, request).await
}

async fn admin_webhook_delete_impl(
    state: &AuthState,
    request: AdminWebhookRequest,
) -> Result<(), IpcError> {
    let manager = manager_for(state, &request.connection)?;
    webhooks::delete_webhook(manager.client(), request.webhook_id)
        .await
        .map_err(map_error)
}

#[tauri::command]
pub(crate) async fn admin_webhook_delete(
    state: tauri::State<'_, AuthState>,
    request: AdminWebhookRequest,
) -> Result<(), IpcError> {
    admin_webhook_delete_impl(&state, request).await
}

async fn admin_webhook_test_impl(
    state: &AuthState,
    request: AdminWebhookRequest,
) -> Result<AdminWebhookTestResponse, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    webhooks::test_webhook(manager.client(), request.webhook_id)
        .await
        .map(|error| AdminWebhookTestResponse { error })
        .map_err(map_error)
}

#[tauri::command]
pub(crate) async fn admin_webhook_test(
    state: tauri::State<'_, AuthState>,
    request: AdminWebhookRequest,
) -> Result<AdminWebhookTestResponse, IpcError> {
    admin_webhook_test_impl(&state, request).await
}

#[cfg(test)]
#[path = "admin_webhooks_tests.rs"]
mod tests;
