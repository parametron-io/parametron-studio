//! Typed PDM API client boundary.

pub mod client;
pub mod model;
mod upload;

#[cfg(test)]
mod certificate_tests;
#[cfg(test)]
pub(crate) mod tests;
#[cfg(test)]
mod transfer_tests;

pub use client::PdmClient;
pub use upload::FileUploadError;
