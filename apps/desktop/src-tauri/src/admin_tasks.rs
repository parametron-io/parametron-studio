//! Commands for the tasks page of administrators.

use studio_core::admin_tasks as tasks;
use studio_core::pdm::model::{AdminTask, AdminTaskRun, SaveTaskScheduleRequest};
use studio_ipc::*;

use super::{manager_for, map_admin_server_error, AuthState};

fn map_run(run: AdminTaskRun) -> AdminTaskRunIpc {
    let summary = run.summary.as_ref();
    AdminTaskRunIpc {
        size_bytes: summary.and_then(|summary| summary.size_bytes),
        files: summary.and_then(|summary| summary.files),
        damaged: summary.and_then(|summary| summary.damaged),
        deleted: summary.and_then(|summary| summary.deleted),
        started_at: run.started_at,
        finished_at: run.finished_at,
        result: run.result,
        error: run.error,
    }
}

fn map_task(task: AdminTask) -> AdminTaskIpc {
    AdminTaskIpc {
        id: task.id,
        schedule: task.schedule.map(|schedule| AdminTaskScheduleIpc {
            every: schedule.every,
            at: schedule.at,
            keep: schedule.keep,
        }),
        running: task.running,
        last_run: task.last_run.map(map_run),
        next_run_at: task.next_run_at,
        unavailable: task.unavailable,
    }
}

async fn admin_tasks_list_impl(
    state: &AuthState,
    request: AuthConnectionRequest,
) -> Result<AdminTasksResponse, IpcError> {
    let manager = manager_for(state, &request)?;
    let answer = tasks::admin_tasks(manager.client())
        .await
        .map_err(map_admin_server_error)?;
    Ok(AdminTasksResponse {
        tasks: answer.tasks.into_iter().map(map_task).collect(),
        time_zone: answer.time_zone,
    })
}

#[tauri::command]
pub(crate) async fn admin_tasks_list(
    state: tauri::State<'_, AuthState>,
    request: AuthConnectionRequest,
) -> Result<AdminTasksResponse, IpcError> {
    admin_tasks_list_impl(&state, request).await
}

async fn admin_task_run_impl(
    state: &AuthState,
    request: AdminTaskRunRequest,
) -> Result<(), IpcError> {
    let manager = manager_for(state, &request.connection)?;
    tasks::run_task(manager.client(), &request.task)
        .await
        .map_err(map_admin_server_error)
}

#[tauri::command]
pub(crate) async fn admin_task_run(
    state: tauri::State<'_, AuthState>,
    request: AdminTaskRunRequest,
) -> Result<(), IpcError> {
    admin_task_run_impl(&state, request).await
}

async fn admin_task_schedule_impl(
    state: &AuthState,
    request: AdminTaskScheduleRequest,
) -> Result<AdminTaskIpc, IpcError> {
    let manager = manager_for(state, &request.connection)?;
    let schedule = SaveTaskScheduleRequest {
        every: request.schedule.every,
        at: request.schedule.at,
        keep: request.schedule.keep,
    };
    tasks::save_schedule(manager.client(), &request.task, &schedule)
        .await
        .map(map_task)
        .map_err(map_admin_server_error)
}

#[tauri::command]
pub(crate) async fn admin_task_schedule(
    state: tauri::State<'_, AuthState>,
    request: AdminTaskScheduleRequest,
) -> Result<AdminTaskIpc, IpcError> {
    admin_task_schedule_impl(&state, request).await
}

#[cfg(test)]
#[path = "admin_tasks_tests.rs"]
mod tests;
