# ADR 0036: Requests and Start Commands for Runners

## Status

Accepted

## Context

An instance administrator connects a runner with one command that holds a
one-time join key. The contract is
[parametron-pdm#132](https://github.com/parametron-io/parametron-pdm/issues/132).
This decision covers the client and the commands of Studio. It adds no screens.

## Decision

| Command | Does |
| --- | --- |
| `runners_list` | All runners, from all pages, with the runner image and the file storage address |
| `runner_get` | One runner, also a removed one |
| `runner_create` | Makes a runner and its start command |
| `runner_reconnect` | New join key and command for an existing runner |
| `runner_check` | Asks the runner to check itself again |
| `runner_remove` | Removes the runner |
| `runner_update_command` | The command for the image of the server, without a key |

- **Command text:** made only in `runner_command.rs`. The image always comes from
  the server at that moment.
- **Checks first:** address and image are checked before the server makes a key.
  Otherwise a new runner would be left without a command, or a working one would
  be cut off.
- **Server address:** only `http` or `https`, a host and a port. Nothing is
  repaired. It is refused when it means the runner's own container: `localhost`,
  `*.localhost`, `127.*`, `0.0.0.0`, `[::1]`, `[::]`, and other ways to write them.
- **Image and key** may only have letters, digits and `. - _ : /`. An IPv6 address is
  put in quotes, because its brackets are a pattern for the shell.
- **Join key:** it reaches the web page inside the command, because a person copies
  it. This is an exception to the rule in
  [ADR 0012](0012-typed-tauri-ipc-and-event-transport.md). Studio saves it nowhere,
  and it is in no error, log or debug output.
- **Older servers:** `server_too_old`, when the list has no image, a runner has no
  `phase`, or the server does not know the path. Removing works there too, because
  that request is older.
- **Unknown `phase`:** becomes `unknown`.
- **Commands written in repositories:** a runner reports its `capabilities` each time
  it registers. The web page gets `allowsCommands`, which is true when they have
  `shell`. A new runner that has not connected yet is false. The update command reads
  the runner and keeps this setting, because an update replaces the container.
- **No repeats:** the POST requests are sent once.

## Consequences

- When the answer to `runner_create` is lost, the runner exists but its key is not
  known. `runner_reconnect` gives a new one.

## Verification

Tests in `crates/studio-core/src/runners_tests.rs` and `runner_command.rs`, and of the
Tauri commands in `apps/desktop/src-tauri/src/lib.rs`.
