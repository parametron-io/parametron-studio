use std::time::Duration;

use studio_core::PdmClientConfig;
use studio_ipc::{
    IpcError, PdmClientConfigSummary, PingRequest, PingResponse, StudioEvent,
    ValidatePdmConfigRequest, EVENT_CHANNEL,
};
use tauri::Emitter;

/// Scaffold IPC command proving typed frontend-to-Rust invocation without any
/// OS, credential, or network operation.
#[tauri::command]
fn ping(request: PingRequest) -> Result<PingResponse, IpcError> {
    let client = request.client.trim();
    if client.is_empty() {
        return Err(IpcError::new("invalid_request", "client must not be empty"));
    }
    Ok(PingResponse {
        pong: true,
        service: studio_core::PRODUCT_SLUG.to_string(),
        version: studio_core::foundation_version().to_string(),
        echo: client.to_string(),
    })
}

/// Validate PDM client configuration and return a redacted summary.
///
/// This command exposes the studio-core configuration/error layer to the
/// frontend without accepting or returning credentials.
#[tauri::command]
fn validate_pdm_config(
    request: ValidatePdmConfigRequest,
) -> Result<PdmClientConfigSummary, IpcError> {
    let mut builder =
        PdmClientConfig::builder(request.base_url).allow_insecure_http(request.allow_insecure_http);
    if let Some(timeout_ms) = request.request_timeout_ms {
        builder = builder.request_timeout(Duration::from_millis(timeout_ms));
    }
    let config = builder
        .build()
        .map_err(|error| IpcError::new(error.code(), error.to_string()))?;
    Ok(PdmClientConfigSummary {
        base_url: config.base_url().to_string(),
        allow_insecure_http: config.allow_insecure_http(),
        user_agent: config.user_agent().to_string(),
        connect_timeout_ms: config.connect_timeout().as_millis() as u64,
        request_timeout_ms: config.request_timeout().as_millis() as u64,
        max_retries: config.max_retries(),
    })
}

/// Tauri desktop application entry point.
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![ping, validate_pdm_config])
        .setup(|app| {
            let _ = app.emit(
                EVENT_CHANNEL,
                StudioEvent::BackendReady {
                    version: studio_core::foundation_version().to_string(),
                },
            );
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Parametron Studio");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ping_returns_typed_backend_response() {
        let response = ping(PingRequest {
            client: "web".to_string(),
        })
        .expect("ping succeeds");
        assert!(response.pong);
        assert_eq!(response.service, "parametron-studio");
        assert_eq!(response.version, studio_core::foundation_version());
        assert_eq!(response.echo, "web");
    }

    #[test]
    fn ping_rejects_empty_client() {
        let error = ping(PingRequest {
            client: "   ".to_string(),
        })
        .expect_err("empty client rejected");
        assert_eq!(error.code, "invalid_request");
    }

    #[test]
    fn validate_pdm_config_exposes_safe_summary_and_stable_errors() {
        let summary = validate_pdm_config(ValidatePdmConfigRequest {
            base_url: "https://pdm.example.test/".to_string(),
            allow_insecure_http: false,
            request_timeout_ms: Some(15000),
        })
        .expect("valid config");
        assert_eq!(summary.base_url, "https://pdm.example.test");
        assert!(!summary.allow_insecure_http);
        assert_eq!(summary.request_timeout_ms, 15000);
        assert!(summary.user_agent.starts_with("parametron-studio/"));

        let error = validate_pdm_config(ValidatePdmConfigRequest {
            base_url: "http://127.0.0.1:8080".to_string(),
            allow_insecure_http: false,
            request_timeout_ms: None,
        })
        .expect_err("insecure http rejected by default");
        assert_eq!(error.code, "insecure_http_rejected");

        let error = validate_pdm_config(ValidatePdmConfigRequest {
            base_url: "https://user:secret@example.test".to_string(),
            allow_insecure_http: false,
            request_timeout_ms: None,
        })
        .expect_err("url credentials rejected");
        assert_eq!(error.code, "url_credentials_not_allowed");
        assert!(!error.message.contains("secret"));
    }
}
