//! The offline browser's second session. Only protocol requests traverse the simulated link.
use super::{Simulator, ValidationError};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json, value::RawValue};
use starforge_core::{config::Personality, frame::MatchMode};
use starforge_table::{Endpoint, Table};
use std::{borrow::Cow, ops::Range};

#[derive(Default)]
pub struct BrowserModule {
    solo: Simulator,
    hosted: Option<BrowserTable>,
}

#[derive(Serialize, Deserialize)]
struct BrowserTable {
    version: u8,
    now_ms: u64,
    outage: Option<Range<u64>>,
    table: Table,
}

#[derive(Deserialize)]
struct Envelope<'a> {
    #[serde(borrow)]
    op: Cow<'a, str>,
    // Keep the POST body verbatim, including duplicate keys and the order of invalid fields.
    #[serde(borrow)]
    body: Option<&'a RawValue>,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum SeatKind {
    Human,
    Easy,
    Standard,
    Aggressor,
}
impl SeatKind {
    fn personality(self) -> Option<Personality> {
        match self {
            Self::Human => None,
            Self::Easy => Some(Personality::Easy),
            Self::Standard => Some(Personality::Standard),
            Self::Aggressor => Some(Personality::Aggressor),
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
enum TableOperation {
    #[serde(rename = "table_create")]
    Create {
        mode: MatchMode,
        #[serde(deserialize_with = "starforge_core::system::deserialize_seed")]
        seed: u64,
        seats: Vec<SeatKind>,
        code: Option<String>,
    },
    #[serde(rename = "table_advance")]
    Advance { ms: u64 },
    #[serde(rename = "table_save")]
    Save,
    #[serde(rename = "table_load")]
    Load { snapshot: String },
    #[serde(rename = "table_dev_set_connected")]
    DevSetConnected {
        seat: usize,
        connected: Option<bool>,
    },
    #[serde(rename = "table_dev_outage")]
    DevOutage {
        ms: u64,
        #[serde(default)]
        after_ms: u64,
    },
}

impl BrowserModule {
    pub fn dispatch(&mut self, input: &[u8]) -> Value {
        let Ok(envelope) = serde_json::from_slice::<Envelope>(input) else {
            return self.solo.dispatch(input);
        };
        if !envelope.op.starts_with("table_") {
            return self.solo.dispatch(input);
        }
        self.hosted_request(envelope, input)
            .unwrap_or_else(|e| json!({"ok":false,"code":e.code,"message":e.message}))
    }

    fn table(&mut self) -> Result<&mut BrowserTable, ValidationError> {
        self.hosted
            .as_mut()
            .ok_or_else(|| ValidationError::new("no_table", "Create or load a table first."))
    }

    fn hosted_request(
        &mut self,
        envelope: Envelope,
        input: &[u8],
    ) -> Result<Value, ValidationError> {
        let endpoint = match envelope.op.as_ref() {
            "table_info" => Some(Endpoint::Info),
            "table_join" => Some(Endpoint::Join),
            "table_control" => Some(Endpoint::Control),
            "table_call" => Some(Endpoint::Call),
            _ => None,
        };
        if let Some(endpoint) = endpoint {
            let host = self.table()?;
            if host
                .outage
                .as_ref()
                .is_some_and(|r| r.contains(&host.now_ms))
            {
                return Err(ValidationError::new("offline", "Failed to fetch"));
            }
            let body = envelope.body.map_or("null", RawValue::get);
            return Ok(json!(host.table.request(
                endpoint,
                body.as_bytes(),
                host.now_ms
            )));
        }

        let operation = serde_json::from_slice(input)
            .map_err(|e| ValidationError::new("invalid_request", e.to_string()))?;
        match operation {
            TableOperation::Create {
                mode,
                seed,
                seats,
                code,
            } => {
                let lineup: Vec<_> = seats.into_iter().map(SeatKind::personality).collect();
                // Deterministic fixture credentials. Safe for identifying local seats only.
                let table = Table::with_credentials(mode, seed, &lineup, code, |i| {
                    Ok(format!("{seed:016x}{:048x}", i + 1))
                })
                .map_err(|e| ValidationError::new("invalid_table", e.to_string()))?;
                self.hosted = Some(BrowserTable {
                    version: 1,
                    now_ms: 0,
                    outage: None,
                    table,
                });
            }
            TableOperation::Advance { ms } => {
                let host = self.table()?;
                host.now_ms = deadline(host.now_ms, ms)?;
                host.table.clock(host.now_ms);
                return Ok(json!({"ok":true,"tick":host.table.game.current_tick().0}));
            }
            TableOperation::Save => {
                let snapshot = serde_json::to_string(self.table()?)
                    .map_err(|e| ValidationError::new("save_failed", e.to_string()))?;
                return Ok(json!({"ok":true,"snapshot":snapshot}));
            }
            TableOperation::Load { snapshot } => {
                let host: BrowserTable = serde_json::from_str(&snapshot)
                    .map_err(|e| ValidationError::new("invalid_snapshot", e.to_string()))?;
                if host.version != 1 {
                    return Err(ValidationError::new(
                        "invalid_snapshot",
                        "Unsupported table snapshot version.",
                    ));
                }
                host.table.validate_snapshot()?;
                self.hosted = Some(host);
            }
            TableOperation::DevSetConnected { seat, connected } => {
                self.table()?.table.dev_set_connected(seat, connected)?;
            }
            TableOperation::DevOutage { ms, after_ms } => {
                let host = self.table()?;
                let start = deadline(host.now_ms, after_ms)?;
                host.outage = Some(start..deadline(start, ms)?);
            }
        }
        Ok(json!({"ok":true}))
    }
}

// Leave room for the next clock slot, including after a long suspension.
fn deadline(start: u64, delta: u64) -> Result<u64, ValidationError> {
    start
        .checked_add(delta)
        .filter(|t| *t <= u64::MAX - 1000)
        .ok_or_else(|| ValidationError::new("invalid_time", "Time exceeds the table clock range."))
}
