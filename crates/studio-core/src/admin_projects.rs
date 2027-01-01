//! Projects of a PDM server, for administrators. The contract is
//! parametron-io/parametron-pdm#153.

use std::collections::BTreeSet;

use crate::admin_server::AdminServerError;
use crate::pdm::model::{
    AdminProject, AdminProjectDetail, AdminReleaseRequest, AdminUpdateProjectRequest,
    CreateProjectRequest, LifecycleDeleteRequest, Project, UpdateApprovalSettingsRequest,
    UpdateRepositoryRequest,
};
use crate::pdm::PdmClient;

const PAGE_SIZE: u32 = 200;
/// The server uses this branch, or one that starts with it and a dash.
const APPROVALS_BRANCH: &str = "approval-settings";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectPage {
    pub detail: AdminProjectDetail,
    /// The open pull request with a change of the approvals.
    pub approvals_pull_request: Option<i64>,
}

/// Every project, also archived ones, from all pages of the server.
pub async fn admin_projects(client: &PdmClient) -> Result<Vec<AdminProject>, AdminServerError> {
    let mut projects: Vec<AdminProject> = Vec::new();
    let mut seen = BTreeSet::new();
    let mut offset = 0;
    loop {
        let page = client.admin_projects(PAGE_SIZE, offset).await?;
        let received = page.projects.len();
        offset += received;
        // A new project moves the others, so one can come twice.
        projects.extend(
            page.projects
                .into_iter()
                .filter(|project| seen.insert(project.id)),
        );
        if received == 0 || offset >= page.total {
            return Ok(projects);
        }
    }
}

pub async fn admin_project(
    client: &PdmClient,
    project: &str,
) -> Result<ProjectPage, AdminServerError> {
    let mut detail = client.admin_project(project).await?;
    let mut approvals_pull_request = None;
    if let Some(config_repo_id) = client.get_project(project).await?.config_repo_id {
        // The server lists it too, but it is not one that people work in.
        detail
            .repository_list
            .retain(|repository| repository.id != config_repo_id);
        approvals_pull_request = open_approvals_pull_request(client, config_repo_id).await?;
    }
    Ok(ProjectPage {
        detail,
        approvals_pull_request,
    })
}

/// The server updates the oldest one, so that is the one that counts.
async fn open_approvals_pull_request(
    client: &PdmClient,
    config_repo_id: i64,
) -> Result<Option<i64>, AdminServerError> {
    let open = client
        .list_pull_requests(config_repo_id, &[("state", "open")])
        .await?;
    Ok(open
        .work_items
        .into_iter()
        .filter(|item| {
            item.source_branch
                .strip_prefix(APPROVALS_BRANCH)
                .is_some_and(|rest| rest.is_empty() || rest.starts_with('-'))
        })
        .map(|item| item.number)
        .min())
}

/// The server uses its defaults for everything that is not named here.
pub async fn create_project(
    client: &PdmClient,
    slug: String,
    name: &str,
    owner_id: i64,
) -> Result<Project, AdminServerError> {
    Ok(client
        .create_project(&CreateProjectRequest {
            slug,
            name: name.trim().to_string(),
            visibility: None,
            storage_quota_bytes: None,
            owner_id: Some(owner_id),
        })
        .await?)
}

pub async fn update_project(
    client: &PdmClient,
    project: &str,
    changes: &AdminUpdateProjectRequest,
) -> Result<(), AdminServerError> {
    client.admin_update_project(project, changes).await?;
    Ok(())
}

/// Open a pull request with the change, or update the one that is open. The team
/// that approves stays as it is. Returns the number of the pull request.
pub async fn update_approvals(
    client: &PdmClient,
    project: &str,
    needed: i64,
    ask_again: bool,
) -> Result<i64, AdminServerError> {
    let team = client.get_project_approval_settings(project).await?.team;
    let answer = client
        .update_project_approval_settings(
            project,
            &UpdateApprovalSettingsRequest {
                team,
                needed,
                ask_again,
            },
        )
        .await?;
    Ok(answer.summary.number)
}

pub async fn set_project_archived(
    client: &PdmClient,
    project: &str,
    archived: bool,
) -> Result<(), AdminServerError> {
    if archived {
        client.archive_project(project).await?;
    } else {
        client.unarchive_project(project).await?;
    }
    Ok(())
}

/// With all its repositories. The server keeps the files.
pub async fn delete_project(client: &PdmClient, project: &str) -> Result<(), AdminServerError> {
    let request = LifecycleDeleteRequest {
        confirm: true,
        force: Some(true),
    };
    client.delete_project(project, &request).await?;
    Ok(())
}

pub async fn update_repository(
    client: &PdmClient,
    project: &str,
    repository: &str,
    changes: &UpdateRepositoryRequest,
) -> Result<(), AdminServerError> {
    client
        .update_repository(project, repository, changes)
        .await?;
    Ok(())
}

pub async fn set_repository_archived(
    client: &PdmClient,
    project: &str,
    repository: &str,
    archived: bool,
) -> Result<(), AdminServerError> {
    if archived {
        client.archive_repository(project, repository).await?;
    } else {
        client.unarchive_repository(project, repository).await?;
    }
    Ok(())
}

/// Release everything that one person has checked out in one repository.
/// `not_checked_out` when they have nothing any more.
pub async fn release_repository(
    client: &PdmClient,
    project: &str,
    repository: &str,
    user_id: i64,
) -> Result<(), AdminServerError> {
    client
        .admin_release_repository(project, repository, &AdminReleaseRequest { user_id })
        .await?;
    Ok(())
}

#[cfg(test)]
#[path = "admin_projects_tests.rs"]
mod tests;
