//! Jobs and activity of a PDM server, for administrators. The contract is
//! parametron-io/parametron-pdm#154.

use crate::admin_server::AdminServerError;
use crate::pdm::model::{AdminActivityEvent, AdminJob, AdminJobCounts};
use crate::pdm::PdmClient;

const PAGE_SIZE: u32 = 50;
/// The most that the server gives at once.
const MAX_PAGE_SIZE: u32 = 200;

/// Which entries of a list to load.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Part {
    /// The first 50.
    Newest,
    /// The next 50 after this one.
    Before(i64),
    /// Everything that is shown already, and what is new since then.
    DownTo(i64),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Entries<T> {
    /// Newest first.
    pub items: Vec<T>,
    /// There are older ones after the last.
    pub more: bool,
}

/// What to find. Empty texts find everything.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ActivityFilter {
    pub group: String,
    pub search: String,
}

trait Entry {
    fn id(&self) -> i64;
}

impl Entry for AdminJob {
    fn id(&self) -> i64 {
        self.id
    }
}

impl Entry for AdminActivityEvent {
    fn id(&self) -> i64 {
        self.id
    }
}

/// A list while its pages come in.
struct Loading<T> {
    limit: u32,
    before: Option<i64>,
    /// The oldest entry that is needed.
    last: Option<i64>,
    entries: Entries<T>,
}

impl<T: Entry> Loading<T> {
    fn new(part: Part) -> Self {
        let (limit, before, last) = match part {
            Part::Newest => (PAGE_SIZE, None, None),
            Part::Before(id) => (PAGE_SIZE, Some(id), None),
            Part::DownTo(id) => (MAX_PAGE_SIZE, None, Some(id)),
        };
        Self {
            limit,
            before,
            last,
            entries: Entries {
                items: Vec::new(),
                more: false,
            },
        }
    }

    /// The query of the next page.
    fn query(&self) -> Vec<(&'static str, String)> {
        let mut query = vec![("limit", self.limit.to_string())];
        query.extend(self.before.map(|before| ("before", before.to_string())));
        query
    }

    /// Add a page. `true` when no other is needed.
    fn take(&mut self, page: Vec<T>, next: Option<i64>) -> bool {
        let Entries { items, more } = &mut self.entries;
        items.extend(page);
        *more = next.is_some();
        if let Some(last) = self.last {
            if *more && items.last().is_some_and(|item| item.id() > last) {
                self.before = next;
                return false;
            }
            let loaded = items.len();
            items.retain(|item| item.id() >= last);
            *more |= items.len() < loaded;
        }
        true
    }
}

pub async fn admin_jobs(
    client: &PdmClient,
    part: Part,
) -> Result<(Entries<AdminJob>, AdminJobCounts), AdminServerError> {
    let mut jobs = Loading::new(part);
    loop {
        let page = client.admin_jobs(&jobs.query()).await?;
        if jobs.take(page.jobs, page.next_before) {
            return Ok((jobs.entries, page.counts));
        }
    }
}

pub async fn admin_activity(
    client: &PdmClient,
    part: Part,
    filter: &ActivityFilter,
) -> Result<Entries<AdminActivityEvent>, AdminServerError> {
    let mut events = Loading::new(part);
    loop {
        let mut query = events.query();
        query.extend(
            [("group", &filter.group), ("q", &filter.search)]
                .into_iter()
                .filter(|(_, value)| !value.is_empty())
                .map(|(key, value)| (key, value.clone())),
        );
        let page = client.admin_activity(&query).await?;
        if events.take(page.events, page.next_before) {
            return Ok(events.entries);
        }
    }
}

pub async fn cancel_job(client: &PdmClient, job: i64) -> Result<(), AdminServerError> {
    client.cancel_job(job).await?;
    Ok(())
}

/// The same job waits for a runner again.
pub async fn retry_job(client: &PdmClient, job: i64) -> Result<(), AdminServerError> {
    client.retry_job(job).await?;
    Ok(())
}

#[cfg(test)]
#[path = "admin_activity_tests.rs"]
mod tests;
