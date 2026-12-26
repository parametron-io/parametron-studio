use studio_ipc::{IpcError, PingRequest, PingResponse, StudioEvent, EVENT_CHANNEL};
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

/// Tauri desktop application entry point.
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![ping])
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
}
