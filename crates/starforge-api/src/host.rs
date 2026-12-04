//! HTTP host configuration and OS-generated match credentials.
mod http;
#[cfg(test)]
mod parity;
#[cfg(test)]
mod tests;
#[cfg(test)]
use {
    axum::http::StatusCode,
    serde_json::{Value, json},
    starforge_core::{GameSession, PlayerId},
};

use starforge_core::{config::Personality, frame::MatchMode};
use starforge_table::{Error, Table};
use std::{path::PathBuf, time::Duration};

pub struct HostConfig {
    pub mode: MatchMode,
    pub seed: u64,
    pub humans: u8,
    pub bots: Vec<Personality>,
    pub lan: bool,
    pub port: u16,
    pub web: Option<PathBuf>,
}
pub use http::serve;
fn secret<const N: usize>() -> Result<String, Error> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|e| format!("Cannot generate match credentials: {e}"))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

trait FromHostConfig: Sized {
    fn new(config: &HostConfig) -> Result<Self, Error>;
}

impl FromHostConfig for Table {
    fn new(config: &HostConfig) -> Result<Self, Error> {
        let seats = std::iter::repeat_n(None, usize::from(config.humans))
            .chain(config.bots.iter().copied().map(Some))
            .collect::<Vec<_>>();
        Self::with_credentials(
            config.mode,
            config.seed,
            &seats,
            config.lan.then(secret::<4>).transpose()?,
            |_| secret::<32>(),
        )
    }
}
