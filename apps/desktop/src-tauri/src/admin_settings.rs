//! Commands for the settings page of administrators.

use studio_core::admin_settings as settings;
use studio_core::pdm::model::AdminServerSettings;
use studio_core::AdminServerError;
use studio_ipc::*;

use super::{manager_for, map_admin_server_error, AuthState};

fn map_error(error: AdminServerError) -> IpcError {
    // The setting that the server refused. Nothing else is passed on.
    let field = match &error {
        AdminServerError::Pdm(pdm) => pdm
            .details()
            .and_then(|details| details.get("field")?.as_str())
            .map(str::to_string),
        _ => None,
    };
    let mut mapped = map_admin_server_error(error);
    mapped.details = field.map(|field| serde_json::json!({ "field": field }));
    mapped
}

fn map_settings(answer: AdminServerSettings) -> AdminSettingsResponse {
    AdminSettingsResponse {
        revision: answer.revision,
        settings: answer.settings,
        has_logo: answer.has_logo,
        text: answer.text,
    }
}

async fn admin_settings_get_impl(
    state: &AuthState,
    request: AuthConnectionRequest,
) -> Result<AdminSettingsResponse, IpcError> {
    let manager = manager_for(state, &request)?;
    settings::server_settings(manager.client())
        .await
        .map(map_settings)
        .map_err(map_error)
}

#[tauri::command]
pub(crate) async fn admin_settings_get(
    state: tauri::State<'_, AuthState>,
    request: AuthConnectionRequest,
) -> Result<AdminSettingsResponse, IpcError> {
    admin_settings_get_impl(&state, request).await
}

async fn admin_settings_save_impl(
    state: &AuthState,
    request: AdminSettingsSaveRequest,
) -> Result<AdminSettingsResponse, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    settings::save_settings(manager.client(), request.revision, request.settings)
        .await
        .map(map_settings)
        .map_err(map_error)
}

#[tauri::command]
pub(crate) async fn admin_settings_save(
    state: tauri::State<'_, AuthState>,
    request: AdminSettingsSaveRequest,
) -> Result<AdminSettingsResponse, IpcError> {
    admin_settings_save_impl(&state, request).await
}

async fn admin_settings_logo_impl(
    state: &AuthState,
    request: AdminSettingsLogoRequest,
) -> Result<AdminSettingsResponse, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let client = manager.client();
    match request.logo_base64 {
        Some(logo) => settings::save_logo(client, request.revision, logo).await,
        None => settings::remove_logo(client, request.revision.as_deref()).await,
    }
    .map(map_settings)
    .map_err(map_error)
}

#[tauri::command]
pub(crate) async fn admin_settings_logo(
    state: tauri::State<'_, AuthState>,
    request: AdminSettingsLogoRequest,
) -> Result<AdminSettingsResponse, IpcError> {
    admin_settings_logo_impl(&state, request).await
}

async fn admin_settings_changed_by_impl(
    state: &AuthState,
    request: AuthConnectionRequest,
) -> Result<AdminSettingsChangedByResponse, IpcError> {
    let manager = manager_for(state, &request)?;
    let user = settings::last_changed_by(manager.client()).await;
    Ok(AdminSettingsChangedByResponse {
        user: user.map(|user| AdminSettingsPersonIpc {
            id: user.id,
            username: user.username,
        }),
    })
}

#[tauri::command]
pub(crate) async fn admin_settings_changed_by(
    state: tauri::State<'_, AuthState>,
    request: AuthConnectionRequest,
) -> Result<AdminSettingsChangedByResponse, IpcError> {
    admin_settings_changed_by_impl(&state, request).await
}

#[cfg(test)]
#[path = "admin_settings_tests.rs"]
mod tests;
