//! Which servers Studio trusts, against local HTTPS servers with certificates of
//! a test authority. The real list of the computer is not changed.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::Arc;
use std::thread;

use rcgen::{BasicConstraints, CertificateParams, IsCa, Issuer, KeyPair};
use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
use rustls::{ServerConfig, ServerConnection, StreamOwned};
use time::{Duration, OffsetDateTime};

use crate::auth::static_token_provider;
use crate::certificates::TrustedAuthorities;
use crate::config::PdmClientConfig;
use crate::error::PdmError;
use crate::pdm::client::NotificationSseEvent;
use crate::pdm::PdmClient;

const HOST: &str = "127.0.0.1";

struct Authority {
    issuer: Issuer<'static, KeyPair>,
    der: CertificateDer<'static>,
}

impl Authority {
    fn new() -> Self {
        let key = KeyPair::generate().expect("key");
        let mut params = CertificateParams::default();
        params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
        let der = params.self_signed(&key).expect("authority").der().clone();
        Self {
            issuer: Issuer::new(params, key),
            der,
        }
    }

    /// Start a server whose certificate is for `host` and ends after `valid_for`.
    fn server(&self, host: &str, valid_for: Duration) -> String {
        let key = KeyPair::generate().expect("key");
        let mut params = CertificateParams::new([host.to_string()]).expect("params");
        params.not_before = OffsetDateTime::now_utc() - Duration::days(30);
        params.not_after = OffsetDateTime::now_utc() + valid_for;
        let certificate = params.signed_by(&key, &self.issuer).expect("certificate");
        let key = PrivateKeyDer::from(PrivatePkcs8KeyDer::from(key.serialize_der()));
        #[allow(deprecated)] // One provider is enough for a test server.
        let config = ServerConfig::builder()
            .with_no_client_auth()
            .with_single_cert(vec![certificate.der().clone()], key)
            .expect("server config");
        serve(Arc::new(config))
    }
}

fn serve(config: Arc<ServerConfig>) -> String {
    let listener = TcpListener::bind((HOST, 0)).expect("bind");
    let address = listener.local_addr().expect("address");
    thread::spawn(move || {
        for stream in listener.incoming() {
            let connection = ServerConnection::new(Arc::clone(&config)).expect("connection");
            let mut stream = StreamOwned::new(connection, stream.expect("accept"));
            // A client that does not trust the server ends the handshake.
            let _ = answer(&mut stream);
        }
    });
    format!("https://{address}")
}

fn answer(stream: &mut (impl Read + Write)) -> std::io::Result<()> {
    let mut request = Vec::new();
    let mut buffer = [0u8; 4096];
    while !request.ends_with(b"\r\n\r\n") && !request.ends_with(b"file content") {
        match stream.read(&mut buffer)? {
            0 => return Ok(()),
            read => request.extend_from_slice(&buffer[..read]),
        }
    }
    let request = String::from_utf8_lossy(&request);
    let body = if request.starts_with("GET /healthz ") {
        r#"{"status":"ok","service":"pdm","version":"1"}"#
    } else if request.starts_with("GET /api/v1/notifications/stream ") {
        ": connected\n\n"
    } else {
        "file content"
    };
    write!(
        stream,
        "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )?;
    stream.flush()
}

fn client(base_url: &str, trusted: &TrustedAuthorities) -> PdmClient {
    let config = PdmClientConfig::builder(base_url).build().expect("config");
    PdmClient::with_authorities(config, static_token_provider("pdp_api_tls"), trusted)
        .expect("client")
}

fn trust(authority: &Authority) -> TrustedAuthorities {
    TrustedAuthorities::from_entries(vec![authority.der.clone()], 0)
}

/// Every kind of connection to the server. Files go to it as to a storage
/// server with its own address.
async fn connect(server: &str, trusted: &TrustedAuthorities) -> [Result<(), PdmError>; 4] {
    let pdm = client(server, trusted);
    let files = client("https://pdm.example.test", trusted);
    let url = format!("{server}/object?signature=secret-value");
    let stream = match pdm.open_notification_stream().await {
        Ok(mut stream) => stream.next_event().await.map(|event| {
            assert_eq!(event, Some(NotificationSseEvent::Connected));
        }),
        Err(error) => Err(error),
    };
    [
        pdm.health().await.map(|_| ()),
        stream,
        files.presigned_put(&url, b"file content", None).await,
        files.presigned_get(&url).await.map(|bytes| {
            assert_eq!(bytes, b"file content");
        }),
    ]
}

async fn assert_refused(server: &str, trusted: &TrustedAuthorities) {
    let codes = connect(server, trusted)
        .await
        .map(|result| result.expect_err("not trusted").code().to_string());
    assert_eq!(
        codes,
        [
            "certificate_error",
            "certificate_error",
            "presigned_transfer_failed",
            "presigned_transfer_failed"
        ]
    );
}

#[tokio::test]
async fn an_installed_authority_is_trusted_for_every_connection() {
    let authority = Authority::new();
    let server = authority.server(HOST, Duration::days(1));
    for result in connect(&server, &trust(&authority)).await {
        result.expect("trusted");
    }
}

#[tokio::test]
async fn an_authority_that_is_not_installed_is_refused() {
    let server = Authority::new().server(HOST, Duration::days(1));
    assert_refused(&server, &TrustedAuthorities::default()).await;
    assert_refused(&server, &trust(&Authority::new())).await;
}

#[tokio::test]
async fn an_expired_certificate_is_refused() {
    let authority = Authority::new();
    let server = authority.server(HOST, -Duration::days(1));
    assert_refused(&server, &trust(&authority)).await;
}

#[tokio::test]
async fn a_certificate_for_another_host_is_refused() {
    let authority = Authority::new();
    let server = authority.server("other.example.test", Duration::days(1));
    assert_refused(&server, &trust(&authority)).await;
}

#[tokio::test]
async fn broken_entries_are_skipped_and_counted() {
    let authority = Authority::new();
    let broken = CertificateDer::from(b"not a certificate".to_vec());
    let entries = vec![broken.clone(), authority.der.clone(), broken];
    let trusted = TrustedAuthorities::from_entries(entries, 3);
    assert_eq!(trusted.skipped(), 5);
    let server = authority.server(HOST, Duration::days(1));
    for result in connect(&server, &trusted).await {
        result.expect("trusted");
    }
}
