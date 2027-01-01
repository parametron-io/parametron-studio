//! Users of a PDM server, for administrators. The contract is
//! parametron-io/parametron-pdm#152. Users are never deleted.

use std::collections::BTreeSet;

use crate::admin_server::AdminServerError;
use crate::auth::SecretString;
use crate::error::PdmError;
use crate::pdm::model::{
    AdminCreateUserRequest, AdminServerState, AdminSetPasswordRequest, AdminSignOutResult,
    AdminUpdateUserRequest, AdminUser, AdminUserDefaults, AdminUserDetail, AdminUserEmail,
    DisableUserRequest, ReplaceTeamMembersRequest,
};
use crate::pdm::PdmClient;
use crate::runner_command::{RunnerAddressError, RunnerServerAddress};

const PAGE_SIZE: u32 = 200;
/// Without `i`, `l`, `o`, `0` and `1`, which look alike.
const PASSWORD_LETTERS: &[u8] = b"abcdefghjkmnpqrstuvwxyz23456789";
const PASSWORD_GROUP: usize = 4;
const MIN_PASSWORD_GROUPS: usize = 3;

/// Whether the server can email a temporary password.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SignInEmail {
    Ready,
    NotSetUp,
    /// The address Studio uses means the computer of the reader.
    LocalAddress,
    /// The address has more than host and port, which the server does not take.
    UnusableAddress,
}

/// What the dialogs about users need to know of the server.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UserOptions {
    pub defaults: AdminUserDefaults,
    pub email: SignInEmail,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewUser {
    pub username: String,
    pub email: String,
    pub password: SecretString,
    pub role: String,
    pub must_change_password: bool,
    pub send_email: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CreatedUser {
    pub id: i64,
    pub email: AdminUserEmail,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TemporaryPassword {
    pub email: AdminUserEmail,
    /// `None` when the email went out, because then nobody has to pass it on.
    pub password: Option<SecretString>,
}

/// Everyone with an account, from all pages of the server.
pub async fn admin_users(client: &PdmClient) -> Result<Vec<AdminUser>, AdminServerError> {
    let mut users: Vec<AdminUser> = Vec::new();
    let mut seen = BTreeSet::new();
    let mut offset = 0;
    loop {
        let page = client.admin_users(PAGE_SIZE, offset).await?;
        let received = page.users.len();
        offset += received;
        // A new user moves the others, so one can come twice.
        users.extend(page.users.into_iter().filter(|user| seen.insert(user.id)));
        if received == 0 || offset >= page.total {
            return Ok(users);
        }
    }
}

pub async fn admin_user(
    client: &PdmClient,
    user_id: i64,
) -> Result<AdminUserDetail, AdminServerError> {
    Ok(client.admin_user(user_id).await?)
}

pub async fn user_options(client: &PdmClient) -> Result<UserOptions, AdminServerError> {
    let (settings, server) = tokio::try_join!(client.admin_settings(), client.admin_server())?;
    let email = if server.email.status == AdminServerState::NotSetUp {
        SignInEmail::NotSetUp
    } else {
        match email_address(client) {
            Ok(_) => SignInEmail::Ready,
            Err(RunnerAddressError::Local) => SignInEmail::LocalAddress,
            Err(RunnerAddressError::Invalid) => SignInEmail::UnusableAddress,
        }
    };
    Ok(UserOptions {
        defaults: settings.settings.defaults.user,
        email,
    })
}

/// The address Studio uses, as scheme, host and an optional port.
fn email_address(client: &PdmClient) -> Result<String, RunnerAddressError> {
    RunnerServerAddress::parse(client.config().base_url())
        .map(|address| address.as_str().to_string())
}

/// The server refuses `send_email` without an address, and then changes nothing.
fn server_address(client: &PdmClient, send_email: bool) -> Option<String> {
    send_email.then(|| email_address(client).ok()).flatten()
}

/// A password like `k7qf-m9xr-tz3h`, at least `min_length` long.
pub fn new_temporary_password(min_length: u32) -> Result<SecretString, AdminServerError> {
    let min_length = usize::try_from(min_length).unwrap_or(usize::MAX).min(256);
    let groups = (min_length + 1)
        .div_ceil(PASSWORD_GROUP + 1)
        .max(MIN_PASSWORD_GROUPS);
    let letters = PASSWORD_LETTERS.len();
    // Bytes above this would make some letters more likely than others.
    let fair = 256 - 256 % letters;
    let mut password = String::with_capacity(groups * (PASSWORD_GROUP + 1));
    let mut made = 0;
    while made < groups * PASSWORD_GROUP {
        let mut bytes = [0_u8; 32];
        getrandom::fill(&mut bytes).map_err(|_| AdminServerError::NoRandomNumbers)?;
        for byte in bytes.map(usize::from) {
            if byte >= fair || made == groups * PASSWORD_GROUP {
                continue;
            }
            if made > 0 && made % PASSWORD_GROUP == 0 {
                password.push('-');
            }
            password.push(char::from(PASSWORD_LETTERS[byte % letters]));
            made += 1;
        }
    }
    Ok(SecretString::new(password))
}

pub async fn create_user(
    client: &PdmClient,
    user: NewUser,
) -> Result<CreatedUser, AdminServerError> {
    let created = client
        .admin_create_user(&AdminCreateUserRequest {
            username: user.username.trim().to_string(),
            email: user.email.trim().to_string(),
            password: user.password,
            role: user.role,
            must_change_password: user.must_change_password,
            send_email: user.send_email,
            server_address: server_address(client, user.send_email),
        })
        .await?;
    Ok(CreatedUser {
        id: created.id,
        email: created.email,
    })
}

/// Add one person to a team. The server only takes the whole list of members.
pub async fn add_to_team(
    client: &PdmClient,
    project: &str,
    team: &str,
    user_id: i64,
) -> Result<(), AdminServerError> {
    let members = client.list_team_members(project, team).await?.members;
    let mut user_ids: BTreeSet<i64> = members.iter().map(|member| member.user_id).collect();
    if user_ids.insert(user_id) {
        client
            .replace_team_members(
                project,
                team,
                &ReplaceTeamMembersRequest {
                    user_ids: user_ids.into_iter().collect(),
                    usernames: Vec::new(),
                },
            )
            .await?;
    }
    Ok(())
}

pub async fn update_user(
    client: &PdmClient,
    user_id: i64,
    changes: &AdminUpdateUserRequest,
) -> Result<(), AdminServerError> {
    client.admin_update_user(user_id, changes).await?;
    Ok(())
}

/// Make a temporary password and set it. The person is signed out everywhere.
pub async fn set_temporary_password(
    client: &PdmClient,
    user_id: i64,
    send_email: bool,
) -> Result<TemporaryPassword, AdminServerError> {
    let settings = client.admin_settings().await?.settings;
    let password = new_temporary_password(settings.defaults.user.min_password_length)?;
    let answer = client
        .admin_set_password(
            user_id,
            &AdminSetPasswordRequest {
                password: password.clone(),
                send_email,
                server_address: server_address(client, send_email),
            },
        )
        .await?;
    Ok(TemporaryPassword {
        email: answer.email,
        password: (answer.email != AdminUserEmail::Sent).then_some(password),
    })
}

pub async fn sign_out_user(
    client: &PdmClient,
    user_id: i64,
) -> Result<AdminSignOutResult, AdminServerError> {
    Ok(client.admin_sign_out_user(user_id).await?)
}

pub async fn deactivate_user(
    client: &PdmClient,
    user_id: i64,
    release_locks: bool,
) -> Result<(), AdminServerError> {
    client
        .disable_user(user_id, &DisableUserRequest { release_locks })
        .await?;
    Ok(())
}

pub async fn reactivate_user(client: &PdmClient, user_id: i64) -> Result<(), AdminServerError> {
    client.enable_user(user_id).await?;
    Ok(())
}

/// Release everything that one person has checked out in one repository.
pub async fn release_checked_out(
    client: &PdmClient,
    user_id: i64,
    project: &str,
    repository: &str,
) -> Result<(), AdminServerError> {
    let repository = client.get_repository(project, repository).await?;
    let locks = client.list_repository_locks(repository.id).await?.locks;
    let groups: BTreeSet<String> = locks
        .into_iter()
        .filter(|lock| lock.holder.id == user_id)
        .map(|lock| lock.lock_group_id)
        .collect();
    for group in groups {
        match client.release_lock_group(repository.id, &group).await {
            Ok(_) => {}
            // It was checked in or released meanwhile.
            Err(PdmError::Api { code, .. }) if code == "not_found" => {}
            Err(error) => return Err(error.into()),
        }
    }
    Ok(())
}

#[cfg(test)]
#[path = "admin_users_tests.rs"]
mod tests;
