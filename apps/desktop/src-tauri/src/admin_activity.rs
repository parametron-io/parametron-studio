//! Commands for the jobs list and the activity page of administrators.

use studio_core::admin_activity::{self as activity, ActivityFilter, Part};
use studio_core::pdm::model::{AdminActivityEvent, AdminJob, AdminPlace};
use studio_ipc::*;

use super::{manager_for, map_admin_server_error, AuthState};

fn part_of(before: Option<i64>, down_to: Option<i64>) -> Part {
    match (before, down_to) {
        (Some(id), _) => Part::Before(id),
        (None, Some(id)) => Part::DownTo(id),
        (None, None) => Part::Newest,
    }
}

fn map_place(place: AdminPlace) -> AdminPlaceIpc {
    AdminPlaceIpc {
        id: place.id,
        slug: place.slug,
        name: place.name,
        deleted: place.deleted,
    }
}

fn map_job(job: AdminJob) -> AdminJobIpc {
    AdminJobIpc {
        id: job.id,
        status: job.status,
        project: map_place(job.project),
        repository: map_place(job.repository),
        runner: job.runner.map(|runner| AdminJobRunnerIpc {
            id: runner.id,
            name: runner.name,
        }),
        created_at: job.created_at,
        queued_at: job.queued_at,
        started_at: job.started_at,
        finished_at: job.finished_at,
        failure: job.failure.map(|failure| AdminJobFailureIpc {
            code: failure.code,
            message: failure.message,
        }),
        can_cancel: job.can_cancel,
        can_retry: job.can_retry,
    }
}

fn map_event(event: AdminActivityEvent) -> AdminActivityEventIpc {
    AdminActivityEventIpc {
        id: event.id,
        at: event.at,
        action: event.action,
        group: event.group,
        actor: event.actor.map(|actor| AdminSettingsPersonIpc {
            id: actor.id,
            username: actor.username,
        }),
        project: event.project.map(map_place),
        repository: event.repository.map(map_place),
        details: event.details,
    }
}

async fn admin_jobs_list_impl(
    state: &AuthState,
    request: AdminJobsRequest,
) -> Result<AdminJobsResponse, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let (jobs, counts) =
        activity::admin_jobs(manager.client(), part_of(request.before, request.down_to))
            .await
            .map_err(map_admin_server_error)?;
    Ok(AdminJobsResponse {
        items: jobs.items.into_iter().map(map_job).collect(),
        more: jobs.more,
        open: counts.queued + counts.running,
    })
}

#[tauri::command]
pub(crate) async fn admin_jobs_list(
    state: tauri::State<'_, AuthState>,
    request: AdminJobsRequest,
) -> Result<AdminJobsResponse, IpcError> {
    admin_jobs_list_impl(&state, request).await
}

async fn admin_job_cancel_impl(
    state: &AuthState,
    request: AdminJobRequest,
) -> Result<(), IpcError> {
    let manager = manager_for(state, &request.connection)?;
    activity::cancel_job(manager.client(), request.job)
        .await
        .map_err(map_admin_server_error)
}

#[tauri::command]
pub(crate) async fn admin_job_cancel(
    state: tauri::State<'_, AuthState>,
    request: AdminJobRequest,
) -> Result<(), IpcError> {
    admin_job_cancel_impl(&state, request).await
}

async fn admin_job_retry_impl(state: &AuthState, request: AdminJobRequest) -> Result<(), IpcError> {
    let manager = manager_for(state, &request.connection)?;
    activity::retry_job(manager.client(), request.job)
        .await
        .map_err(map_admin_server_error)
}

#[tauri::command]
pub(crate) async fn admin_job_retry(
    state: tauri::State<'_, AuthState>,
    request: AdminJobRequest,
) -> Result<(), IpcError> {
    admin_job_retry_impl(&state, request).await
}

async fn admin_activity_list_impl(
    state: &AuthState,
    request: AdminActivityRequest,
) -> Result<AdminActivityResponse, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let part = part_of(request.before, request.down_to);
    let filter = ActivityFilter {
        group: request.group,
        search: request.search,
    };
    let events = activity::admin_activity(manager.client(), part, &filter)
        .await
        .map_err(map_admin_server_error)?;
    Ok(AdminActivityResponse {
        items: events.items.into_iter().map(map_event).collect(),
        more: events.more,
    })
}

#[tauri::command]
pub(crate) async fn admin_activity_list(
    state: tauri::State<'_, AuthState>,
    request: AdminActivityRequest,
) -> Result<AdminActivityResponse, IpcError> {
    admin_activity_list_impl(&state, request).await
}

#[cfg(test)]
#[path = "admin_activity_tests.rs"]
mod tests;
