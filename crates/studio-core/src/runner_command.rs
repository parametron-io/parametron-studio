//! The commands a person copies to the computer of a runner.
//!
//! Every value is checked before it becomes part of a command, so that a shell
//! can read nothing in it as something else.

use std::net::IpAddr;

use reqwest::Url;

use crate::auth::SecretString;

const CONTAINER: &str = "parametron-runner";

/// Address of the server as the runner's computer reaches it: scheme, host and
/// port, nothing else.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunnerServerAddress(String);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RunnerAddressError {
    /// Not just `http` or `https`, a host and a port.
    Invalid,
    /// In a container this address means the runner itself.
    Local,
}

impl RunnerServerAddress {
    /// The input is not repaired: spaces around it are refused too.
    pub fn parse(input: &str) -> Result<Self, RunnerAddressError> {
        // `Url` drops line breaks and tabs and accepts forms like `https:host`,
        // so the text itself is checked first.
        let (scheme, rest) = input.split_once("://").ok_or(RunnerAddressError::Invalid)?;
        let authority = rest.strip_suffix('/').unwrap_or(rest);
        let allowed =
            |c: char| c.is_alphanumeric() || matches!(c, '.' | '-' | '_' | ':' | '[' | ']');
        let web = ["http", "https"]
            .iter()
            .any(|web| scheme.eq_ignore_ascii_case(web));
        if !web || authority.is_empty() || !authority.chars().all(allowed) {
            return Err(RunnerAddressError::Invalid);
        }
        let url = Url::parse(input).map_err(|_| RunnerAddressError::Invalid)?;
        let host = url.host_str().ok_or(RunnerAddressError::Invalid)?;
        if is_local(host) {
            return Err(RunnerAddressError::Local);
        }
        let address = url.origin().ascii_serialization();
        // Letters of other alphabets are gone now: `Url` writes them as `xn--`.
        let plain = |c: char| c.is_ascii_alphanumeric() || ".-_:/[]".contains(c);
        if !address.chars().all(plain) {
            return Err(RunnerAddressError::Invalid);
        }
        Ok(Self(address))
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// `Url` has already turned forms like `127.1` or `0x7f000001` into `127.0.0.1`.
fn is_local(host: &str) -> bool {
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = bare.parse::<IpAddr>() {
        let ip = match ip {
            IpAddr::V6(v6) => v6.to_ipv4_mapped().map_or(ip, IpAddr::V4),
            IpAddr::V4(_) => ip,
        };
        return ip.is_loopback() || ip.is_unspecified();
    }
    let name = host.trim_end_matches('.');
    name == "localhost" || name.ends_with(".localhost")
}

/// Image of the runner that fits the server, for example
/// `ghcr.io/parametron-io/parametron-runner:0.2.0`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunnerImage(String);

impl RunnerImage {
    /// `None` when the text is not an image name with only safe characters.
    #[must_use]
    pub fn parse(image: &str) -> Option<Self> {
        let safe = |c: char| c.is_ascii_alphanumeric() || ".-_:/".contains(c);
        // A leading `-` would be an option of docker.
        let starts_well = image.starts_with(|c: char| c.is_ascii_alphanumeric());
        (starts_well && image.chars().all(safe)).then(|| Self(image.to_string()))
    }

    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// `false` when the key has characters a shell could read as something else.
pub(crate) fn is_safe_join_key(key: &str) -> bool {
    !key.is_empty() && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// What a runner needs for its first start.
#[derive(Debug, Clone, Copy)]
pub(crate) struct RunnerJoin<'a> {
    pub(crate) server: &'a RunnerServerAddress,
    /// Checked with [`is_safe_join_key`].
    pub(crate) key: &'a SecretString,
}

/// Start a new runner.
pub(crate) fn new_runner_command(
    image: &RunnerImage,
    join: RunnerJoin<'_>,
    allow_commands: bool,
) -> SecretString {
    SecretString::new(run_command(image, Some(join), allow_commands))
}

/// Connect an existing runner again. Its old container goes first.
pub(crate) fn reconnect_runner_command(
    image: &RunnerImage,
    join: RunnerJoin<'_>,
    allow_commands: bool,
) -> SecretString {
    SecretString::new(replace_command(image, Some(join), allow_commands))
}

/// Update a runner. It keeps its data, so it needs no address and no key.
#[must_use]
pub fn update_runner_command(image: &RunnerImage, allow_commands: bool) -> String {
    replace_command(image, None, allow_commands)
}

fn replace_command(image: &RunnerImage, join: Option<RunnerJoin<'_>>, allow: bool) -> String {
    let run = run_command(image, join, allow);
    format!("docker rm -f {CONTAINER}\n{run}")
}

fn run_command(image: &RunnerImage, join: Option<RunnerJoin<'_>>, allow: bool) -> String {
    let mut lines = vec![
        format!("docker run -d --name {CONTAINER} --restart unless-stopped"),
        format!("-v {CONTAINER}:/data"),
    ];
    if let Some(join) = join {
        let server = join.server.as_str();
        // The brackets of an IPv6 address are a pattern for the shell.
        let quote = if server.contains('[') { "\"" } else { "" };
        lines.push(format!("-e {quote}PARAMETRON_SERVER={server}{quote}"));
        let key = join.key.expose_secret();
        lines.push(format!("-e PARAMETRON_JOIN_KEY={key}"));
    }
    if allow {
        lines.push("-e PARAMETRON_ALLOW_COMMANDS=true".to_string());
    }
    lines.push(image.as_str().to_string());
    lines.join(" \\\n  ")
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: &str = "join-k7qf2-m9xr4-tz3hw-8bncp";

    fn image() -> RunnerImage {
        RunnerImage::parse("ghcr.io/parametron-io/parametron-runner:0.2.0").expect("image")
    }

    fn address(text: &str) -> RunnerServerAddress {
        RunnerServerAddress::parse(text).expect("address")
    }

    fn first_start(server: &str, allow: bool) -> String {
        let (server, key) = (address(server), SecretString::new(KEY));
        let join = RunnerJoin {
            server: &server,
            key: &key,
        };
        let command = new_runner_command(&image(), join, allow);
        assert!(!format!("{command:?} {command}").contains(KEY));
        command.expose_secret().to_string()
    }

    #[test]
    fn command_of_a_new_runner() {
        assert_eq!(
            first_start("https://pdm.acme.example", true),
            r"docker run -d --name parametron-runner --restart unless-stopped \
  -v parametron-runner:/data \
  -e PARAMETRON_SERVER=https://pdm.acme.example \
  -e PARAMETRON_JOIN_KEY=join-k7qf2-m9xr4-tz3hw-8bncp \
  -e PARAMETRON_ALLOW_COMMANDS=true \
  ghcr.io/parametron-io/parametron-runner:0.2.0"
        );
        assert_eq!(
            first_start("https://pdm.acme.example", false),
            r"docker run -d --name parametron-runner --restart unless-stopped \
  -v parametron-runner:/data \
  -e PARAMETRON_SERVER=https://pdm.acme.example \
  -e PARAMETRON_JOIN_KEY=join-k7qf2-m9xr4-tz3hw-8bncp \
  ghcr.io/parametron-io/parametron-runner:0.2.0"
        );
    }

    #[test]
    fn a_new_command_for_an_existing_runner_removes_the_container_first() {
        let (server, key) = (address("http://192.168.1.20:8080"), SecretString::new(KEY));
        let join = RunnerJoin {
            server: &server,
            key: &key,
        };
        assert_eq!(
            reconnect_runner_command(&image(), join, false).expose_secret(),
            r"docker rm -f parametron-runner
docker run -d --name parametron-runner --restart unless-stopped \
  -v parametron-runner:/data \
  -e PARAMETRON_SERVER=http://192.168.1.20:8080 \
  -e PARAMETRON_JOIN_KEY=join-k7qf2-m9xr4-tz3hw-8bncp \
  ghcr.io/parametron-io/parametron-runner:0.2.0"
        );
    }

    #[test]
    fn the_update_has_no_server_and_no_key() {
        assert_eq!(
            update_runner_command(&image(), false),
            r"docker rm -f parametron-runner
docker run -d --name parametron-runner --restart unless-stopped \
  -v parametron-runner:/data \
  ghcr.io/parametron-io/parametron-runner:0.2.0"
        );
        assert_eq!(
            update_runner_command(&image(), true),
            r"docker rm -f parametron-runner
docker run -d --name parametron-runner --restart unless-stopped \
  -v parametron-runner:/data \
  -e PARAMETRON_ALLOW_COMMANDS=true \
  ghcr.io/parametron-io/parametron-runner:0.2.0"
        );
    }

    #[test]
    fn an_ipv6_address_is_quoted() {
        assert!(first_start("https://[fd00::1]:8443", false)
            .contains("\n  -e \"PARAMETRON_SERVER=https://[fd00::1]:8443\" \\\n"));
    }

    #[test]
    fn addresses_with_scheme_host_and_port_are_accepted() {
        for (input, expected) in [
            ("https://pdm.acme.example", "https://pdm.acme.example"),
            ("https://pdm.acme.example/", "https://pdm.acme.example"),
            ("HTTPS://PDM.Acme.example:443", "https://pdm.acme.example"),
            ("http://pdm:8080", "http://pdm:8080"),
            ("http://10.0.0.5", "http://10.0.0.5"),
            (
                "https://pdm.münchen.example",
                "https://pdm.xn--mnchen-3ya.example",
            ),
            // Not local, although they look a bit like it.
            (
                "https://localhost.acme.example",
                "https://localhost.acme.example",
            ),
            ("https://127.acme.example", "https://127.acme.example"),
        ] {
            assert_eq!(address(input).as_str(), expected, "{input}");
        }
    }

    #[test]
    fn addresses_with_anything_else_are_refused() {
        for input in [
            "",
            "pdm.acme.example",
            "https://",
            "https:///",
            "https:pdm.acme.example",
            "ftp://pdm.acme.example",
            "file:///data",
            " https://pdm.acme.example",
            "https://pdm.acme.example ",
            "https://pdm.acme .example",
            "https://pdm.acme.example\n",
            "https://pdm.acme.example\nrm -rf /",
            "https://pdm.ac\nme.example",
            "ht\ntps://pdm.acme.example",
            "https://pdm.acme.example\r",
            "https://pdm.ac\tme.example",
            "https://pdm.acme.example'",
            "https://\"pdm.acme.example\"",
            "https://pdm.acme.example`id`",
            "https://$HOME.acme.example",
            "https://$(id).acme.example",
            "https://pdm.acme.example;id",
            "https://pdm.acme.example&id",
            "https://pdm.acme.example|id",
            "https://pdm.acme.example\\id",
            "https://pdm.acme.example/pdm",
            "https://pdm.acme.example//",
            "https://pdm.acme.example?x=1",
            "https://pdm.acme.example/#x",
            "https://elif@pdm.acme.example",
            "https://elif:pass@pdm.acme.example",
            "https://pdm.acme.example:99999",
            "https://pdm.acme.example:80:80",
            "https://[fd00::1",
            "https://pdm%24.example",
            "https://pdm.acme.example\u{a0}",
        ] {
            assert_eq!(
                RunnerServerAddress::parse(input),
                Err(RunnerAddressError::Invalid),
                "{input:?}"
            );
        }
    }

    #[test]
    fn addresses_that_mean_the_runner_itself_are_refused() {
        for input in [
            "http://localhost",
            "https://LOCALHOST:8080/",
            "http://localhost.",
            "http://pdm.localhost",
            "http://127.0.0.1:8080",
            "http://127.1.2.3",
            "http://127.1",
            "http://2130706433",
            "http://0x7f.0.0.1",
            "http://0.0.0.0:8080",
            "http://0",
            "http://[::1]:8080",
            "http://[0:0:0:0:0:0:0:1]",
            "http://[::]",
            "http://[::ffff:127.0.0.1]",
            "http://ｌocalhost",
        ] {
            assert_eq!(
                RunnerServerAddress::parse(input),
                Err(RunnerAddressError::Local),
                "{input:?}"
            );
        }
    }

    #[test]
    fn images_and_keys_with_other_characters_are_refused() {
        for image in [
            "ghcr.io/parametron-io/parametron-runner:0.2.0",
            "ghcr.io/parametron-io/parametron-runner:dev",
            "registry.acme.example:5000/runner:0.3.0-rc.1",
        ] {
            assert_eq!(RunnerImage::parse(image).expect(image).as_str(), image);
        }
        for image in [
            "",
            "--privileged",
            "/runner",
            "runner:0.2.0 --privileged",
            "runner:0.2.0;id",
            "runner:$(id)",
            "runner:0.2.0\nid",
            "runner:'x'",
            "runnér:1",
        ] {
            assert_eq!(RunnerImage::parse(image), None, "{image:?}");
        }
        assert!(is_safe_join_key(KEY));
        for key in ["", "join-a b", "join-$x", "join-a\nid", "join-';id"] {
            assert!(!is_safe_join_key(key), "{key:?}");
        }
    }
}
