# ADR 0035: Trust the Certificate Authorities of the Computer

## Status

Accepted.

## Context

Studio trusted only the public certificate authorities that are built into it. A
company with its own authority got "The certificate of {host} is not trusted",
although the authority was installed on the computer. The only way around it was
`http://`, which sends passwords without encryption.

## Decision

- **Both lists count:** the authorities of the computer are added to the built-in
  list. A computer with an empty or broken list still reaches servers with a public
  certificate.
- **Where the list comes from:**

  | System | List |
  | --- | --- |
  | Windows | "Trusted Root Certification Authorities" of the user, which includes those of the computer |
  | macOS | Keychain, with the trust settings of the user, the administrator, and the system |
  | Linux | The list of OpenSSL, such as `/etc/ssl/certs` |

  `SSL_CERT_FILE` and `SSL_CERT_DIR` replace this list on Linux and macOS.
- **An entry that cannot be read or used** is skipped. The number of skipped entries
  is in the diagnostics log as `certificate_authorities_skipped`.
- **On Windows** Studio reads the list itself with `schannel`. The library used on
  the other systems, `rustls-native-certs`, stops with a panic there when a single
  entry cannot be read.
- **One place for all connections:** `build_http_client` in `pdm/client.rs` makes the
  clients for requests, the notification stream, and transfers with signed URLs.
- **The list is read once, when Studio starts.** After a new authority is installed,
  Studio must be started again.

The checks stay: an unknown authority, an expired certificate, and a wrong host name
are refused. There is no setting that turns them off.

## Consequences

- Whoever may install an authority on the computer decides which servers Studio
  trusts, as in the browser.
- An authority that is only distrusted on the computer, but is in the built-in list,
  is still trusted.
- The certificate of the server itself is not an authority. Installing it does not
  help when it was made without an authority.

## Verification

`crates/studio-core/src/pdm/certificate_tests.rs` uses local HTTPS servers and a test
authority for every kind of connection.
`crates/studio-core/tests/computer_authorities.rs` reads a test list with broken
entries. Neither changes the list of the computer. How to install an authority is in
[Local Development](../development/local-development.md#servers-with-a-company-certificate).
