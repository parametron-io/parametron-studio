//! Certificate authorities that are installed on the computer.
//!
//! They are trusted in addition to the list that is built into Studio.

use std::sync::OnceLock;

use rustls::pki_types::CertificateDer;
use rustls::RootCertStore;

/// Authorities that Studio trusts in addition to its built-in list.
#[derive(Clone, Default)]
pub struct TrustedAuthorities {
    certificates: Vec<reqwest::Certificate>,
    skipped: usize,
}

impl TrustedAuthorities {
    /// The authorities of this computer. The list is read once, at the first
    /// call; a new authority counts after Studio is started again.
    pub fn of_this_computer() -> &'static Self {
        static LIST: OnceLock<TrustedAuthorities> = OnceLock::new();
        LIST.get_or_init(|| {
            let (entries, unreadable) = read_computer_list();
            Self::from_entries(entries, unreadable)
        })
    }

    /// Keep the entries that can be used. `unreadable` is the number of entries
    /// that could not even be read.
    pub(crate) fn from_entries(entries: Vec<CertificateDer<'_>>, unreadable: usize) -> Self {
        let mut list = Self {
            certificates: Vec::with_capacity(entries.len()),
            skipped: unreadable,
        };
        // One entry that is not usable would stop the whole HTTP client.
        let mut check = RootCertStore::empty();
        for entry in entries {
            match reqwest::Certificate::from_der(&entry) {
                Ok(certificate) if check.add(entry).is_ok() => list.certificates.push(certificate),
                _ => list.skipped += 1,
            }
        }
        list
    }

    /// Number of authorities that Studio trusts from this list.
    #[must_use]
    pub fn len(&self) -> usize {
        self.certificates.len()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.certificates.is_empty()
    }

    /// Number of entries that could not be read or used.
    #[must_use]
    pub fn skipped(&self) -> usize {
        self.skipped
    }

    pub(crate) fn certificates(&self) -> &[reqwest::Certificate] {
        &self.certificates
    }
}

/// The entries of the computer's list and how many could not be read.
#[cfg(not(windows))]
fn read_computer_list() -> (Vec<CertificateDer<'static>>, usize) {
    let list = rustls_native_certs::load_native_certs();
    (list.certs, list.errors.len())
}

/// Same for Windows. `rustls-native-certs` panics there when a single entry
/// cannot be read. The list of the user also holds the entries of the computer.
#[cfg(windows)]
fn read_computer_list() -> (Vec<CertificateDer<'static>>, usize) {
    use schannel::cert_context::{CertContext, ValidUses};

    const SERVER_AUTHENTICATION: &str = "1.3.6.1.5.5.7.3.1";
    let usable = |entry: &CertContext| -> std::io::Result<bool> {
        let for_servers = match entry.valid_uses()? {
            ValidUses::All => true,
            ValidUses::Oids(uses) => uses.iter().any(|usage| usage == SERVER_AUTHENTICATION),
        };
        Ok(for_servers && entry.is_time_valid()?)
    };
    let Ok(store) = schannel::cert_store::CertStore::open_current_user("ROOT") else {
        return (Vec::new(), 1);
    };
    let mut entries = Vec::new();
    let mut unreadable = 0;
    for entry in store.certs() {
        match usable(&entry) {
            Ok(true) => entries.push(CertificateDer::from(entry.to_der().to_vec())),
            Ok(false) => {}
            Err(_) => unreadable += 1,
        }
    }
    (entries, unreadable)
}
