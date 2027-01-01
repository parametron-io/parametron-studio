//! The five tasks that a PDM server does by itself, for administrators. The
//! contract is parametron-io/parametron-pdm#155.

use serde_json::Value;

use crate::admin_server::AdminServerError;
use crate::pdm::model::{AdminTask, SaveTaskScheduleRequest};
use crate::pdm::PdmClient;

#[derive(Debug, Clone, PartialEq)]
pub struct Tasks {
    pub tasks: Vec<AdminTask>,
    /// The schedules follow this clock. Without a company it is UTC.
    pub time_zone: String,
}

pub async fn admin_tasks(client: &PdmClient) -> Result<Tasks, AdminServerError> {
    let (list, settings) = tokio::try_join!(client.admin_tasks(), client.admin_server_settings())?;
    let time_zone = settings
        .settings
        .pointer("/company/time_zone")
        .and_then(Value::as_str)
        .filter(|zone| !zone.is_empty())
        .unwrap_or("UTC");
    Ok(Tasks {
        tasks: list.tasks,
        time_zone: time_zone.to_string(),
    })
}

/// The server answers when the task has started, not when it is done.
pub async fn run_task(client: &PdmClient, task: &str) -> Result<(), AdminServerError> {
    client.run_admin_task(task).await?;
    Ok(())
}

pub async fn save_schedule(
    client: &PdmClient,
    task: &str,
    schedule: &SaveTaskScheduleRequest,
) -> Result<AdminTask, AdminServerError> {
    Ok(client.save_admin_task_schedule(task, schedule).await?)
}

#[cfg(test)]
#[path = "admin_tasks_tests.rs"]
mod tests;
