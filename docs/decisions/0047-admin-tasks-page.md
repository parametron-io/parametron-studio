# ADR 0047: Tasks Page for Administrators

## Status

Accepted

## Context

The server does five tasks by itself, such as the backup (parametron-pdm#155). An
admin sees what came out, starts each one by hand and sets the time of three. A
task can take long, and the server keeps its answer about the backup folder for up
to 30 seconds.

## Decision

- "Running" comes only from the server. The answer to "Run now" means that the task
  has started, so the page then asks every 3 seconds until it is over, otherwise
  every 15. A backup and a file check never run together. The one that waits also
  shows "Running", because the server does not tell the two apart.
- `task_running` is not an error: the task runs, which is what was wanted.
- When "Run now" answers `no_backup_folder`, the row shows it at once. For 30 seconds
  this counts more than the list, which can still be old.
- The schedules follow the time zone of the company, and all other times that of this
  computer. When the two clocks differ, the zone stands under the schedule.
- The two fixed tasks always run within a minute and within 5 seconds. "Next" says
  that and does not count, because the clocks of the server and this computer differ.
- Results are sentences in `features/tasks/taskText.ts`. An error without a sentence
  shows "Failed", with the code under "Details".
- The Server page loads the last backup on its own, so a slow backup folder does not
  hold up the rest of the page.
- A saved schedule is one entry in the activity, whatever part of it changed.

## Consequences

- A task that the server adds later does not appear until Studio has its name.
- The lines for `compose.yaml` repeat those of parametron-pdm. When they change
  there, they have to change here.
- The server tells only the last run. After a failed backup the Server page shows the
  failure, not the time of the last good one.
