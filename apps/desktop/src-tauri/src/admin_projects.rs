//! Commands for the projects pages of administrators.

use studio_core::admin_projects as projects;
use studio_core::pdm::model::{
    AdminProject, AdminProjectRepository, AdminUpdateProjectRequest, UpdateRepositoryRequest,
};
use studio_core::AdminServerError;
use studio_ipc::*;

use super::{manager_for, map_admin_server_error, AuthState};

fn map_error(error: AdminServerError) -> IpcError {
    // The repositories that more people can read. Nothing else is passed on.
    let repositories = match &error {
        AdminServerError::Pdm(pdm) if pdm.code() == "visibility_exceeds_project" => pdm
            .details()
            .and_then(|details| details.get("repositories").cloned()),
        _ => None,
    };
    let mut mapped = map_admin_server_error(error);
    mapped.details =
        repositories.map(|repositories| serde_json::json!({ "repositories": repositories }));
    mapped
}

fn map_project(project: AdminProject) -> AdminProjectIpc {
    AdminProjectIpc {
        id: project.id,
        slug: project.slug,
        name: project.name,
        owner: AdminSettingsPersonIpc {
            id: project.owner.id,
            username: project.owner.username,
        },
        visibility: project.visibility,
        archived: project.archived,
        repositories: project.repositories,
        max_repositories: project.max_repositories,
        storage_used_bytes: project.storage_used_bytes,
        storage_limit_bytes: project.storage_limit_bytes,
        last_change_at: project.last_change_at,
        blocked_repositories: project.blocked_repositories,
    }
}

fn map_repository(repository: AdminProjectRepository) -> AdminProjectRepositoryIpc {
    AdminProjectRepositoryIpc {
        id: repository.id,
        slug: repository.slug,
        name: repository.name,
        size_bytes: repository.size_bytes,
        visibility: repository.visibility,
        visibility_follows_project: repository.visibility_follows_project,
        max_file_bytes: repository.max_file_bytes,
        delete_merged_branch: repository.delete_merged_branch,
        archived: repository.archived,
        last_change_at: repository.last_change_at,
        checked_out: repository
            .checked_out
            .into_iter()
            .map(|entry| AdminProjectCheckedOutIpc {
                user_id: entry.user_id,
                username: entry.user,
                since: entry.since,
                disabled: entry.disabled,
            })
            .collect(),
    }
}

async fn admin_projects_list_impl(
    state: &AuthState,
    request: AuthConnectionRequest,
) -> Result<AdminProjectsResponse, IpcError> {
    let manager = manager_for(state, &request)?;
    let projects = projects::admin_projects(manager.client())
        .await
        .map_err(map_error)?;
    Ok(AdminProjectsResponse {
        projects: projects.into_iter().map(map_project).collect(),
    })
}

#[tauri::command]
pub(crate) async fn admin_projects_list(
    state: tauri::State<'_, AuthState>,
    request: AuthConnectionRequest,
) -> Result<AdminProjectsResponse, IpcError> {
    admin_projects_list_impl(&state, request).await
}

async fn admin_project_get_impl(
    state: &AuthState,
    request: AdminProjectRequest,
) -> Result<AdminProjectDetailResponse, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let page = projects::admin_project(manager.client(), &request.project)
        .await
        .map_err(map_error)?;
    Ok(AdminProjectDetailResponse {
        project: map_project(page.detail.project),
        approvals: page.detail.approvals,
        ask_again: page.detail.ask_again,
        repositories: page
            .detail
            .repository_list
            .into_iter()
            .map(map_repository)
            .collect(),
        approvals_pull_request: page.approvals_pull_request,
    })
}

#[tauri::command]
pub(crate) async fn admin_project_get(
    state: tauri::State<'_, AuthState>,
    request: AdminProjectRequest,
) -> Result<AdminProjectDetailResponse, IpcError> {
    admin_project_get_impl(&state, request).await
}

async fn admin_project_create_impl(
    state: &AuthState,
    request: AdminProjectCreateRequest,
) -> Result<AdminProjectCreateResponse, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let created = projects::create_project(
        manager.client(),
        request.slug,
        &request.name,
        request.owner_id,
    )
    .await
    .map_err(map_error)?;
    Ok(AdminProjectCreateResponse {
        slug: created.slug,
        name: created.name,
    })
}

#[tauri::command]
pub(crate) async fn admin_project_create(
    state: tauri::State<'_, AuthState>,
    request: AdminProjectCreateRequest,
) -> Result<AdminProjectCreateResponse, IpcError> {
    admin_project_create_impl(&state, request).await
}

async fn admin_project_update_impl(
    state: &AuthState,
    request: AdminProjectUpdateRequest,
) -> Result<(), IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let changes = AdminUpdateProjectRequest {
        name: request.name,
        visibility: request.visibility,
        owner_id: request.owner_id,
        storage_limit_bytes: request.storage_limit_bytes,
        max_repositories: request.max_repositories,
    };
    projects::update_project(manager.client(), &request.project, &changes)
        .await
        .map_err(map_error)
}

#[tauri::command]
pub(crate) async fn admin_project_update(
    state: tauri::State<'_, AuthState>,
    request: AdminProjectUpdateRequest,
) -> Result<(), IpcError> {
    admin_project_update_impl(&state, request).await
}

async fn admin_project_approvals_impl(
    state: &AuthState,
    request: AdminProjectApprovalsRequest,
) -> Result<AdminProjectApprovalsResponse, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let pull_request = projects::update_approvals(
        manager.client(),
        &request.project,
        request.approvals,
        request.ask_again,
    )
    .await
    .map_err(map_error)?;
    Ok(AdminProjectApprovalsResponse { pull_request })
}

#[tauri::command]
pub(crate) async fn admin_project_approvals(
    state: tauri::State<'_, AuthState>,
    request: AdminProjectApprovalsRequest,
) -> Result<AdminProjectApprovalsResponse, IpcError> {
    admin_project_approvals_impl(&state, request).await
}

async fn admin_project_archive_impl(
    state: &AuthState,
    request: AdminProjectArchiveRequest,
) -> Result<(), IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let client = manager.client();
    let (project, archived) = (&request.project, request.archived);
    match &request.repository {
        Some(repository) => {
            projects::set_repository_archived(client, project, repository, archived).await
        }
        None => projects::set_project_archived(client, project, archived).await,
    }
    .map_err(map_error)
}

#[tauri::command]
pub(crate) async fn admin_project_archive(
    state: tauri::State<'_, AuthState>,
    request: AdminProjectArchiveRequest,
) -> Result<(), IpcError> {
    admin_project_archive_impl(&state, request).await
}

async fn admin_project_delete_impl(
    state: &AuthState,
    request: AdminProjectRequest,
) -> Result<(), IpcError> {
    let manager = manager_for(state, &request.connection)?;
    projects::delete_project(manager.client(), &request.project)
        .await
        .map_err(map_error)
}

#[tauri::command]
pub(crate) async fn admin_project_delete(
    state: tauri::State<'_, AuthState>,
    request: AdminProjectRequest,
) -> Result<(), IpcError> {
    admin_project_delete_impl(&state, request).await
}

async fn admin_repository_update_impl(
    state: &AuthState,
    request: AdminRepositoryUpdateRequest,
) -> Result<(), IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let follows = request.visibility.as_deref() == Some("project");
    let changes = UpdateRepositoryRequest {
        visibility: request.visibility.filter(|_| !follows),
        visibility_follows_project: follows.then_some(true),
        max_file_bytes: request.max_file_bytes,
        delete_merged_branch: request.delete_merged_branch,
        ..Default::default()
    };
    projects::update_repository(
        manager.client(),
        &request.project,
        &request.repository,
        &changes,
    )
    .await
    .map_err(map_error)
}

#[tauri::command]
pub(crate) async fn admin_repository_update(
    state: tauri::State<'_, AuthState>,
    request: AdminRepositoryUpdateRequest,
) -> Result<(), IpcError> {
    admin_repository_update_impl(&state, request).await
}

async fn admin_repository_release_impl(
    state: &AuthState,
    request: AdminRepositoryReleaseRequest,
) -> Result<(), IpcError> {
    let manager = manager_for(state, &request.connection)?;
    projects::release_repository(
        manager.client(),
        &request.project,
        &request.repository,
        request.user_id,
    )
    .await
    .map_err(map_error)
}

#[tauri::command]
pub(crate) async fn admin_repository_release(
    state: tauri::State<'_, AuthState>,
    request: AdminRepositoryReleaseRequest,
) -> Result<(), IpcError> {
    admin_repository_release_impl(&state, request).await
}

#[cfg(test)]
#[path = "admin_projects_tests.rs"]
mod tests;
