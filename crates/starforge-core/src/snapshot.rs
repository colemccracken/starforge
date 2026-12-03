use std::fmt;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{
    CommandEnvelope, EventRecord, GameConfig, GameState, ReplayLog, ScenarioConfig, SessionId,
};

pub const SNAPSHOT_VERSION: u32 = 3;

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

    // Pre-stage-eight saves counted the holdings a defeated seat surrendered.
    // Reconstruct its result at the recorded tick, before later conquests.
    pub(crate) fn restore_elimination_results(&mut self) {
        use crate::{CommandCollapseState, EventKind, PlayerId, war::WarEvent};
        use std::collections::BTreeMap;
        if !self.state.players.iter().any(|p| {
            p.collapse == CommandCollapseState::Defeated && p.elimination_worlds.is_empty()
        }) {
            return;
        }
        let mut owners: BTreeMap<u32, PlayerId> = self
            .scenario
            .starting_locations
            .iter()
            .filter_map(|l| Some((l.location_id, l.controller?)))
            .collect();
        for events in self.event_log.chunk_by_mut(|a, b| a.tick_id == b.tick_id) {
            let mut defeated = Vec::new();
            for e in events {
                match &mut e.kind {
                    EventKind::LocationClaimed {
                        location_id,
                        player_id,
                    }
                    | EventKind::LocationCaptured {
                        location_id,
                        attacker_id: player_id,
                        ..
                    } => {
                        owners.insert(*location_id, *player_id);
                    }
                    EventKind::War {
                        action: WarEvent::WorldDestroyed,
                        body,
                        ..
                    }
                    | EventKind::LocationDestroyed {
                        location_id: body, ..
                    } => {
                        owners.remove(body);
                    }
                    EventKind::PlayerDefeated {
                        player_id, captor, ..
                    } => {
                        defeated.push(*player_id);
                        if let Some(seat) =
                            self.state.players.iter().find(|p| {
                                p.player_id == *player_id && p.elimination_worlds.is_empty()
                            })
                        {
                            *captor = seat
                                .capital
                                .and_then(|id| owners.get(&id).copied())
                                .filter(|id| id != player_id);
                            if let Some(logs) = &mut self.seat_events {
                                logs.restore_defeat_captor(*player_id, *captor);
                            }
                        }
                    }
                    _ => {}
                }
            }
            if !defeated.is_empty() {
                owners.retain(|_, id| !defeated.contains(id));
                let counts: Vec<_> = self
                    .state
                    .players
                    .iter()
                    .map(|p| owners.values().filter(|&&id| id == p.player_id).count())
                    .collect();
                for seat in
                    self.state.players.iter_mut().filter(|p| {
                        defeated.contains(&p.player_id) && p.elimination_worlds.is_empty()
                    })
                {
                    seat.elimination_worlds.clone_from(&counts);
                }
            }
        }
    }

    pub fn to_json(&self) -> Result<String, serde_json::Error> {
        serde_json::to_string_pretty(self)
    }

    pub fn from_json(json: &str) -> Result<Self, SnapshotError> {
        let value: Value = serde_json::from_str(json)?;
        let Some(version) = value.get("version").and_then(Value::as_u64) else {
            return Err(SnapshotError::MissingVersion);
        };
        if version != u64::from(SNAPSHOT_VERSION) {
            return Err(SnapshotError::UnsupportedVersion(version as u32));
        }

        serde_json::from_value(value).map_err(SnapshotError::from)
    }
}
