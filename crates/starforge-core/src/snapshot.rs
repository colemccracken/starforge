use std::fmt;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{
    CommandEnvelope, EventRecord, GameConfig, GameState, ReplayLog, ScenarioConfig, SessionId,
};

pub const SNAPSHOT_VERSION: u32 = 7;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Snapshot {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seat_events: Option<crate::frame::SeatEvents>,
    pub version: u32,
    pub session_id: SessionId,
    pub config: GameConfig,
    pub scenario: ScenarioConfig,
    pub state: GameState,
    pub event_log: Vec<EventRecord>,
    pub replay_log: ReplayLog,
    pub pending_commands: Vec<CommandEnvelope>,
}

#[derive(Debug)]
pub enum SnapshotError {
    Json(serde_json::Error),
    MissingVersion,
    UnsupportedVersion(u32),
}

impl fmt::Display for SnapshotError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Json(error) => write!(f, "{error}"),
            Self::MissingVersion => write!(f, "snapshot is missing a version field"),
            Self::UnsupportedVersion(version) if *version < SNAPSHOT_VERSION => {
                f.write_str("This save is from an earlier version of the game.")
            }
            Self::UnsupportedVersion(version) => write!(
                f,
                "snapshot version {version} is unsupported; expected version {SNAPSHOT_VERSION}"
            ),
        }
    }
}

impl std::error::Error for SnapshotError {}

impl From<serde_json::Error> for SnapshotError {
    fn from(value: serde_json::Error) -> Self {
        Self::Json(value)
    }
}

impl Snapshot {
    pub fn new(
        session_id: SessionId,
        config: GameConfig,
        scenario: ScenarioConfig,
        state: GameState,
        event_log: Vec<EventRecord>,
        replay_log: ReplayLog,
        pending_commands: Vec<CommandEnvelope>,
    ) -> Self {
        Self {
            seat_events: None,
            version: SNAPSHOT_VERSION,
            session_id,
            config,
            scenario,
            state,
            event_log,
            replay_log,
            pending_commands,
        }
    }

    pub fn has_valid_orbital_layout(&self) -> bool {
        let bodies = &self.state.locations;
        !bodies.is_empty()
            && bodies.iter().all(|b| {
                b.orbit
                    .is_some_and(|o| o.radius > 0 && o.period_ticks > 0 && o.phase_mdeg < 360_000)
                    && crate::orbit::position(b.location_id, 0, bodies.len(), |id| {
                        bodies.iter().find(|l| l.location_id == id)?.orbit
                    })
                    .is_some()
            })
    }

    pub fn to_json(&self) -> Result<String, serde_json::Error> {
        serde_json::to_string_pretty(self)
    }

    pub fn from_json(json: &str) -> Result<Self, SnapshotError> {
        let mut value: Value = serde_json::from_str(json)?;
        let Some(version) = value.get("version").and_then(Value::as_u64) else {
            return Err(SnapshotError::MissingVersion);
        };
        if version == 4 {
            migrate_v4(&mut value);
        } else if version == 5 || version == 6 {
            value["version"] = SNAPSHOT_VERSION.into();
        } else if version != u64::from(SNAPSHOT_VERSION) {
            return Err(SnapshotError::UnsupportedVersion(version as u32));
        }

        // Older openings can still resume. Competitive saves embed the full ruleset,
        // including retired installations and research that cannot be translated.
        serde_json::from_value(value).map_err(|error| {
            if version < u64::from(SNAPSHOT_VERSION) {
                SnapshotError::UnsupportedVersion(version as u32)
            } else {
                SnapshotError::Json(error)
            }
        })
    }
}

fn migrate_v4(save: &mut Value) {
    save["version"] = SNAPSHOT_VERSION.into();
    if let Some(players) = save
        .pointer_mut("/state/players")
        .and_then(Value::as_array_mut)
    {
        for player in players {
            if let Some(research) = player.get_mut("research").and_then(Value::as_object_mut) {
                let project = research.remove("active_project").filter(|p| !p.is_null());
                research.insert(
                    "projects".into(),
                    Value::Array(project.into_iter().collect()),
                );
            }
        }
    }

    // Version 4 encoded unqualified cancels and research transitions as unit variants.
    fn migrate_command(envelope: &mut Value) {
        if envelope.get("command").and_then(Value::as_str) == Some("CancelResearch") {
            envelope["command"] = serde_json::json!({"CancelResearch": {}});
        }
    }
    for path in ["/pending_commands", "/replay_log/accepted_commands"] {
        if let Some(commands) = save.pointer_mut(path).and_then(Value::as_array_mut) {
            commands.iter_mut().for_each(migrate_command);
        }
    }
    if let Some(log) = save.get_mut("event_log").and_then(Value::as_array_mut) {
        for event in log {
            let Some(kind) = event.get_mut("kind") else {
                continue;
            };
            match kind.as_str() {
                Some(name @ ("ResearchPaused" | "ResearchResumed" | "ResearchCancelled")) => {
                    *kind = serde_json::json!({name: {}});
                }
                _ => {
                    if let Some(payload) = kind.as_object_mut().and_then(|v| v.values_mut().next())
                    {
                        migrate_command(payload);
                    }
                }
            }
        }
    }
}
