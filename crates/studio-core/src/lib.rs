//! Core, UI-independent Studio domain foundation.
//!
//! Feature modules (PDM API client, authentication boundary, local cache, and
//! workflows) are added by subsequent Phase tasks. This crate intentionally
//! has no Tauri or webview dependency so it remains fast to test and reusable
//! from the desktop shell.

/// Product name shown in diagnostics and backend handshakes.
pub const PRODUCT_NAME: &str = "Parametron Studio";

/// Stable machine-readable product slug used across IPC and diagnostics.
pub const PRODUCT_SLUG: &str = "parametron-studio";

/// Crate/application foundation version.
#[must_use]
pub fn foundation_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exposes_product_identity() {
        assert_eq!(PRODUCT_NAME, "Parametron Studio");
        assert_eq!(PRODUCT_SLUG, "parametron-studio");
        assert!(!foundation_version().is_empty());
    }
}
