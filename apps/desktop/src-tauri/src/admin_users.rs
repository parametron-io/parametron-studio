//! Commands for the users pages of administrators.

use studio_core::admin_users::{self as users, NewUser, SignInEmail};
use studio_core::pdm::model::{AdminUpdateUserRequest, AdminUser, AdminUserEmail};
use studio_core::{AdminServerError, SecretString};
use studio_ipc::*;

use super::{manager_for, map_admin_server_error, AuthState};

fn map_error(error: AdminServerError) -> IpcError {
    // The shortest length may have changed meanwhile. Nothing else is passed on.
    let min_length = match &error {
        AdminServerError::Pdm(pdm) if pdm.code() == "invalid_password" => pdm
            .details()
            .and_then(|details| details.get("minLength")?.as_u64()),
        _ => None,
    };
    let mut mapped = map_admin_server_error(error);
    mapped.details = min_length.map(|length| serde_json::json!({ "minLength": length }));
    mapped
}

fn map_user(user: AdminUser) -> AdminUserIpc {
    AdminUserIpc {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role,
        project_limit: user.project_limit,
        own_project_limit: user.project_limit_source == "own",
        projects_owned: user.projects_owned,
        projects_count: user.projects_count,
        created_at: user.created_at,
        last_sign_in_at: user.last_sign_in_at,
        disabled: user.disabled,
        sessions: user.sessions,
        access_tokens: user.access_tokens,
        server_account: user.server_account,
    }
}

fn map_email(email: AdminUserEmail) -> AdminUserEmailIpc {
    match email {
        AdminUserEmail::Sent => AdminUserEmailIpc::Sent,
        AdminUserEmail::Failed => AdminUserEmailIpc::Failed,
        AdminUserEmail::NotRequested => AdminUserEmailIpc::NotRequested,
    }
}

async fn admin_users_list_impl(
    state: &AuthState,
    request: AuthConnectionRequest,
) -> Result<AdminUsersResponse, IpcError> {
    let manager = manager_for(state, &request)?;
    let users = users::admin_users(manager.client())
        .await
        .map_err(map_error)?;
    Ok(AdminUsersResponse {
        users: users.into_iter().map(map_user).collect(),
    })
}

#[tauri::command]
pub(crate) async fn admin_users_list(
    state: tauri::State<'_, AuthState>,
    request: AuthConnectionRequest,
) -> Result<AdminUsersResponse, IpcError> {
    admin_users_list_impl(&state, request).await
}

async fn admin_user_get_impl(
    state: &AuthState,
    request: AdminUserRequest,
) -> Result<AdminUserDetailResponse, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let detail = users::admin_user(manager.client(), request.user_id)
        .await
        .map_err(map_error)?;
    Ok(AdminUserDetailResponse {
        user: map_user(detail.user),
        projects: detail
            .projects
            .into_iter()
            .map(|project| AdminUserProjectIpc {
                slug: project.slug,
                name: project.name,
                owner: project.owner,
                teams: project.teams.into_iter().map(|team| team.name).collect(),
            })
            .collect(),
        checked_out: detail
            .checked_out
            .into_iter()
            .map(|entry| AdminUserCheckedOutIpc {
                project: entry.project,
                repository: entry.repository,
                since: entry.since,
            })
            .collect(),
    })
}

#[tauri::command]
pub(crate) async fn admin_user_get(
    state: tauri::State<'_, AuthState>,
    request: AdminUserRequest,
) -> Result<AdminUserDetailResponse, IpcError> {
    admin_user_get_impl(&state, request).await
}

async fn admin_user_options_impl(
    state: &AuthState,
    request: AuthConnectionRequest,
) -> Result<AdminUserOptionsResponse, IpcError> {
    let manager = manager_for(state, &request)?;
    let options = users::user_options(manager.client())
        .await
        .map_err(map_error)?;
    Ok(AdminUserOptionsResponse {
        role: options.defaults.role,
        max_projects: options.defaults.max_projects,
        min_password_length: options.defaults.min_password_length,
        change_temporary_password: options.defaults.change_temporary_password,
        email: match options.email {
            SignInEmail::Ready => SignInEmailIpc::Ready,
            SignInEmail::NotSetUp => SignInEmailIpc::NotSetUp,
            SignInEmail::LocalAddress => SignInEmailIpc::LocalAddress,
            SignInEmail::UnusableAddress => SignInEmailIpc::UnusableAddress,
        },
    })
}

#[tauri::command]
pub(crate) async fn admin_user_options(
    state: tauri::State<'_, AuthState>,
    request: AuthConnectionRequest,
) -> Result<AdminUserOptionsResponse, IpcError> {
    admin_user_options_impl(&state, request).await
}

#[tauri::command]
pub(crate) fn admin_password_new(
    request: AdminPasswordNewRequest,
) -> Result<AdminPasswordNewResponse, IpcError> {
    let password = users::new_temporary_password(request.min_length).map_err(map_error)?;
    Ok(AdminPasswordNewResponse {
        password: password.expose_secret().to_string(),
    })
}

async fn admin_user_create_impl(
    state: &AuthState,
    request: AdminUserCreateRequest,
) -> Result<AdminUserCreateResponse, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let created = users::create_user(
        manager.client(),
        NewUser {
            username: request.username,
            email: request.email,
            password: SecretString::new(request.password),
            role: request.role,
            must_change_password: request.must_change_password,
            send_email: request.send_email,
        },
    )
    .await
    .map_err(map_error)?;
    Ok(AdminUserCreateResponse {
        id: created.id,
        email: map_email(created.email),
    })
}

#[tauri::command]
pub(crate) async fn admin_user_create(
    state: tauri::State<'_, AuthState>,
    request: AdminUserCreateRequest,
) -> Result<AdminUserCreateResponse, IpcError> {
    admin_user_create_impl(&state, request).await
}

async fn admin_user_add_to_team_impl(
    state: &AuthState,
    request: AdminUserAddToTeamRequest,
) -> Result<(), IpcError> {
    let manager = manager_for(state, &request.connection)?;
    users::add_to_team(
        manager.client(),
        &request.project,
        &request.team,
        request.user_id,
    )
    .await
    .map_err(map_error)
}

#[tauri::command]
pub(crate) async fn admin_user_add_to_team(
    state: tauri::State<'_, AuthState>,
    request: AdminUserAddToTeamRequest,
) -> Result<(), IpcError> {
    admin_user_add_to_team_impl(&state, request).await
}

async fn admin_user_update_impl(
    state: &AuthState,
    request: AdminUserUpdateRequest,
) -> Result<(), IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let (project_limit, project_limit_default) = match request.project_limit {
        None => (None, None),
        Some(ProjectLimitIpc::Default) => (None, Some(true)),
        Some(ProjectLimitIpc::None) => (Some(None), None),
        Some(ProjectLimitIpc::Own { projects }) => (Some(Some(projects)), None),
    };
    let changes = AdminUpdateUserRequest {
        username: request.username,
        email: request.email,
        role: request.role,
        project_limit,
        project_limit_default,
    };
    users::update_user(manager.client(), request.user_id, &changes)
        .await
        .map_err(map_error)
}

#[tauri::command]
pub(crate) async fn admin_user_update(
    state: tauri::State<'_, AuthState>,
    request: AdminUserUpdateRequest,
) -> Result<(), IpcError> {
    admin_user_update_impl(&state, request).await
}

async fn admin_user_password_set_impl(
    state: &AuthState,
    request: AdminUserPasswordSetRequest,
) -> Result<AdminUserPasswordSetResponse, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let set = users::set_temporary_password(manager.client(), request.user_id, request.send_email)
        .await
        .map_err(map_error)?;
    Ok(AdminUserPasswordSetResponse {
        email: map_email(set.email),
        password: set
            .password
            .map(|password| password.expose_secret().to_string()),
    })
}

#[tauri::command]
pub(crate) async fn admin_user_password_set(
    state: tauri::State<'_, AuthState>,
    request: AdminUserPasswordSetRequest,
) -> Result<AdminUserPasswordSetResponse, IpcError> {
    admin_user_password_set_impl(&state, request).await
}

async fn admin_user_sign_out_impl(
    state: &AuthState,
    request: AdminUserRequest,
) -> Result<AdminUserSignOutResponse, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let ended = users::sign_out_user(manager.client(), request.user_id)
        .await
        .map_err(map_error)?;
    Ok(AdminUserSignOutResponse {
        sessions: ended.sessions,
        tokens: ended.tokens,
    })
}

#[tauri::command]
pub(crate) async fn admin_user_sign_out(
    state: tauri::State<'_, AuthState>,
    request: AdminUserRequest,
) -> Result<AdminUserSignOutResponse, IpcError> {
    admin_user_sign_out_impl(&state, request).await
}

async fn admin_user_deactivate_impl(
    state: &AuthState,
    request: AdminUserDeactivateRequest,
) -> Result<(), IpcError> {
    let manager = manager_for(state, &request.connection)?;
    users::deactivate_user(
        manager.client(),
        request.user_id,
        request.release_checked_out,
    )
    .await
    .map_err(map_error)
}

#[tauri::command]
pub(crate) async fn admin_user_deactivate(
    state: tauri::State<'_, AuthState>,
    request: AdminUserDeactivateRequest,
) -> Result<(), IpcError> {
    admin_user_deactivate_impl(&state, request).await
}

async fn admin_user_reactivate_impl(
    state: &AuthState,
    request: AdminUserRequest,
) -> Result<(), IpcError> {
    let manager = manager_for(state, &request.connection)?;
    users::reactivate_user(manager.client(), request.user_id)
        .await
        .map_err(map_error)
}

#[tauri::command]
pub(crate) async fn admin_user_reactivate(
    state: tauri::State<'_, AuthState>,
    request: AdminUserRequest,
) -> Result<(), IpcError> {
    admin_user_reactivate_impl(&state, request).await
}

async fn admin_user_release_impl(
    state: &AuthState,
    request: AdminUserReleaseRequest,
) -> Result<(), IpcError> {
    let manager = manager_for(state, &request.connection)?;
    users::release_checked_out(
        manager.client(),
        request.user_id,
        &request.project,
        &request.repository,
    )
    .await
    .map_err(map_error)
}

#[tauri::command]
pub(crate) async fn admin_user_release(
    state: tauri::State<'_, AuthState>,
    request: AdminUserReleaseRequest,
) -> Result<(), IpcError> {
    admin_user_release_impl(&state, request).await
}

#[cfg(test)]
#[path = "admin_users_tests.rs"]
mod tests;
