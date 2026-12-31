//! Reading the authorities of the computer. This test has its own process,
//! because it points `SSL_CERT_FILE` to a test list before the only read.
//! Windows does not use this variable.
#![cfg(not(windows))]

use rcgen::{BasicConstraints, CertificateParams, IsCa, KeyPair};
use studio_core::TrustedAuthorities;

#[test]
fn a_broken_entry_in_the_list_of_the_computer_is_skipped() {
    let key = KeyPair::generate().expect("key");
    let mut params = CertificateParams::default();
    params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
    let good = params.self_signed(&key).expect("authority").pem();
    let broken = "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n";
    let unreadable = "-----BEGIN CERTIFICATE-----\n!!!!\n-----END CERTIFICATE-----\n";
    let path = std::env::temp_dir().join(format!(
        "parametron-studio-authorities-{}.pem",
        std::process::id()
    ));
    std::fs::write(&path, format!("{broken}{unreadable}{good}")).expect("write list");
    std::env::set_var("SSL_CERT_FILE", &path);
    std::env::remove_var("SSL_CERT_DIR");
    let list = TrustedAuthorities::of_this_computer();
    let _ = std::fs::remove_file(&path);
    assert_eq!(list.len(), 1);
    assert_eq!(list.skipped(), 2);
}
