use serde::{Deserialize, Serialize};
use strum::{EnumIter, IntoStaticStr};

use crate::{
    CommandKind, InfrastructureCondition, InfrastructureKind, MatchSeed, PlayerId, RelayStatus,
    ResearchBranch, ResourceStockpiles, TickId, TransitKind, ValidationError,
};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct IndexedEventRecord {
    pub event_index: usize,
    pub record: EventRecord,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct EventRecord {
    pub tick_id: TickId,
    pub player_id: Option<PlayerId>,
    pub kind: EventKind,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum EventKind {
    War {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        battle: Option<crate::war::BattleData>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        strike: Option<crate::escalation::StrikeNotice>,
        action: crate::war::WarEvent,
        body: u32,
        other: Option<PlayerId>,
        text: String,
    },
    CraftSighted {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        source: Option<PlayerId>,
        contact: u32,
        kind: TransitKind,
        destination: u32,
        incoming: bool,
    },
    AgentDeployed {
        agent: crate::mind::AgentKind,
    },
    AgentRetired {
        agent: crate::mind::AgentKind,
    },
    AgentSuspended {
        agent: crate::mind::AgentKind,
    },
    AgentResumed {
        agent: crate::mind::AgentKind,
    },
    AgentActed {
        agent: crate::mind::AgentKind,
        location_id: u32,
        action: String,
    },
    ResearchPaused {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
        track: Option<crate::mind::Track>,
    },
    ResearchResumed {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
        track: Option<crate::mind::Track>,
    },
    ResearchCancelled {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
        track: Option<crate::mind::Track>,
    },
    TrainingCancelled,
    AscensionResumed {
        location_id: u32,
    },

    RaidRepelled {
        location_id: u32,
    },
    RelayCut {
        location_id: u32,
        duration: u32,
    },
    RelayRestored {
        location_id: u32,
    },
    RivalIncoming {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        source: Option<PlayerId>,
        location_id: u32,
        kind: TransitKind,
        strength: u32,
        defence: u32,
    },
    TrainingRelayLocated {
        location_id: u32,
    },
    RivalSighted {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        source: Option<PlayerId>,
        location_id: Option<u32>,
    },
    RivalClaimed {
        location_id: u32,
    },
    SessionCreated {
        player_ids: Vec<PlayerId>,
        seed: MatchSeed,
    },
    TickAdvanced {
        tick_id: TickId,
    },
    CommandAccepted {
        command: CommandKind,
        apply_at_tick: TickId,
    },
    CommandApplied {
        command: CommandKind,
    },
    CommandRejected {
        command: CommandKind,
        error: ValidationError,
    },
    ThroughputBudgetSet {
        reserved_for_model_upkeep: u32,
        reserved_for_training: u32,
        reserved_for_research: u32,
        reserved_for_agents: u32,
        available: u32,
    },
    EconomyUpdated {
        player_id: PlayerId,
        total_connected_energy: u32,
        total_connected_datacenter_capacity: u32,
        usable_throughput: u32,
    },
    AgentAssigned {
        role: String,
        scope: String,
        reserved_throughput: u32,
    },
    LocationRegistered {
        location_id: u32,
        name: String,
    },
    RelayStatusChanged {
        location_id: u32,
        relay_status: RelayStatus,
    },
    InfrastructureConditionChanged {
        location_id: u32,
        kind: InfrastructureKind,
        condition: InfrastructureCondition,
    },
    MiningChanged {
        location_id: u32,
        material: crate::session::exchange::Material,
    },
    RecycleStarted {
        location_id: u32,
        kind: InfrastructureKind,
    },
    InfraRecycled {
        location_id: u32,
        kind: InfrastructureKind,
        refund: ResourceStockpiles,
    },
    InfrastructureRepairQueued {
        location_id: u32,
        kind: InfrastructureKind,
        duration_ticks: u32,
        cost: ResourceStockpiles,
    },
    InfrastructureRepairCompleted {
        location_id: u32,
        kind: InfrastructureKind,
    },
    InfrastructureDevelopmentQueued {
        location_id: u32,
        kind: InfrastructureKind,
        target_level: u8,
        duration_ticks: u32,
        cost: ResourceStockpiles,
    },
    InfrastructureDevelopmentCompleted {
        location_id: u32,
        kind: InfrastructureKind,
        achieved_level: u8,
    },
    TransitDispatched {
        transit_id: u32,
        origin_id: u32,
        destination_id: u32,
        eta_tick: TickId,
        kind: TransitKind,
    },
    TransitArrived {
        transit_id: u32,
        destination_id: u32,
        kind: TransitKind,
    },
    LocationSurveyed {
        location_id: u32,
    },
    HostileRemnantCleared {
        location_id: u32,
    },
    LocationClaimed {
        location_id: u32,
        player_id: PlayerId,
    },
    LocationContested {
        location_id: u32,
        attacker_id: PlayerId,
        defender_id: Option<PlayerId>,
    },
    AssaultRepelled {
        location_id: u32,
        attacker_id: PlayerId,
        defender_id: PlayerId,
    },
    LocationCaptured {
        location_id: u32,
        attacker_id: PlayerId,
        defender_id: PlayerId,
        pacification_ticks: u32,
    },
    StrategicStrikeIntercepted {
        location_id: u32,
        attacker_id: PlayerId,
        defender_id: PlayerId,
    },
    LocationDestroyed {
        location_id: u32,
        attacker_id: PlayerId,
        defender_id: PlayerId,
    },
    PacificationCompleted {
        location_id: u32,
        player_id: PlayerId,
    },
    AscensionStarted {
        player_id: PlayerId,
        location_id: u32,
        required_training_throughput: u32,
        required_ticks: u32,
    },
    AscensionInterrupted {
        player_id: PlayerId,
        location_id: u32,
        reason: String,
    },
    TrainingStalled,
    TrainingResumed,
    ClaimFailed {
        location_id: u32,
        reason: String,
    },
    TrainingRunStarted {
        target_tier: u8,
        required_training_throughput: u32,
        required_ticks: u32,
    },
    ResearchProjectStarted {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
        branch: ResearchBranch,
        target_level: u8,
        required_research_throughput: u32,
        required_ticks: u32,
    },
    TrainingRunCompleted {
        achieved_tier: u8,
    },
    ResearchProjectCompleted {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        name: Option<String>,
        branch: ResearchBranch,
        achieved_level: u8,
    },
    PlayerDefeated {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        captor: Option<PlayerId>,
        player_id: PlayerId,
        reason: String,
    },
    VictoryDeclared {
        winner: PlayerId,
        reason: String,
    },
}

impl EventKind {
    pub(crate) fn research_track(&self) -> Option<crate::mind::Track> {
        match *self {
            Self::ResearchProjectStarted { branch, .. }
            | Self::ResearchProjectCompleted { branch, .. } => branch.track(),
            Self::ResearchPaused { track, .. }
            | Self::ResearchResumed { track, .. }
            | Self::ResearchCancelled { track, .. } => track,
            _ => None,
        }
    }
}

#[derive(
    Clone,
    Copy,
    Debug,
    PartialEq,
    Eq,
    Hash,
    PartialOrd,
    Ord,
    Serialize,
    Deserialize,
    EnumIter,
    IntoStaticStr,
)]
#[strum(serialize_all = "snake_case")]
pub enum EventDiscriminant {
    War,
    CraftSighted,
    AgentDeployed,
    AgentRetired,
    AgentSuspended,
    AgentResumed,
    AgentActed,
    ResearchPaused,
    ResearchResumed,
    ResearchCancelled,
    TrainingCancelled,
    AscensionResumed,

    RaidRepelled,
    RelayCut,
    RelayRestored,
    RivalIncoming,
    TrainingRelayLocated,
    RivalSighted,
    RivalClaimed,
    SessionCreated,
    TickAdvanced,
    CommandAccepted,
    CommandApplied,
    CommandRejected,
    ThroughputBudgetSet,
    EconomyUpdated,
    AgentAssigned,
    LocationRegistered,
    RelayStatusChanged,
    InfrastructureConditionChanged,
    MiningChanged,
    RecycleStarted,
    InfraRecycled,
    InfrastructureRepairQueued,
    InfrastructureRepairCompleted,
    InfrastructureDevelopmentQueued,
    InfrastructureDevelopmentCompleted,
    TransitDispatched,
    TransitArrived,
    LocationSurveyed,
    HostileRemnantCleared,
    LocationClaimed,
    LocationContested,
    AssaultRepelled,
    LocationCaptured,
    StrategicStrikeIntercepted,
    LocationDestroyed,
    PacificationCompleted,
    AscensionStarted,
    AscensionInterrupted,
    TrainingStalled,
    TrainingResumed,
    ClaimFailed,
    TrainingRunStarted,
    ResearchProjectStarted,
    TrainingRunCompleted,
    ResearchProjectCompleted,
    PlayerDefeated,
    VictoryDeclared,
}

impl EventDiscriminant {
    pub fn implementation_key(self) -> String {
        let discriminant: &'static str = self.into();
        format!("event_kind.{discriminant}")
    }
}

impl From<&EventKind> for EventDiscriminant {
    fn from(value: &EventKind) -> Self {
        match value {
            EventKind::War { .. } => Self::War,
            EventKind::CraftSighted { .. } => Self::CraftSighted,
            EventKind::AgentDeployed { .. } => Self::AgentDeployed,
            EventKind::AgentRetired { .. } => Self::AgentRetired,
            EventKind::AgentSuspended { .. } => Self::AgentSuspended,
            EventKind::AgentResumed { .. } => Self::AgentResumed,
            EventKind::AgentActed { .. } => Self::AgentActed,
            EventKind::ResearchPaused { .. } => Self::ResearchPaused,
            EventKind::ResearchResumed { .. } => Self::ResearchResumed,
            EventKind::ResearchCancelled { .. } => Self::ResearchCancelled,
            EventKind::TrainingCancelled => Self::TrainingCancelled,
            EventKind::AscensionResumed { .. } => Self::AscensionResumed,

            EventKind::RaidRepelled { .. } => Self::RaidRepelled,
            EventKind::RelayCut { .. } => Self::RelayCut,
            EventKind::RelayRestored { .. } => Self::RelayRestored,
            EventKind::RivalIncoming { .. } => Self::RivalIncoming,
            EventKind::TrainingRelayLocated { .. } => Self::TrainingRelayLocated,
            EventKind::RivalSighted { .. } => Self::RivalSighted,
            EventKind::RivalClaimed { .. } => Self::RivalClaimed,
            EventKind::SessionCreated { .. } => Self::SessionCreated,
            EventKind::TickAdvanced { .. } => Self::TickAdvanced,
            EventKind::CommandAccepted { .. } => Self::CommandAccepted,
            EventKind::CommandApplied { .. } => Self::CommandApplied,
            EventKind::CommandRejected { .. } => Self::CommandRejected,
            EventKind::ThroughputBudgetSet { .. } => Self::ThroughputBudgetSet,
            EventKind::EconomyUpdated { .. } => Self::EconomyUpdated,
            EventKind::AgentAssigned { .. } => Self::AgentAssigned,
            EventKind::LocationRegistered { .. } => Self::LocationRegistered,
            EventKind::RelayStatusChanged { .. } => Self::RelayStatusChanged,
            EventKind::InfrastructureConditionChanged { .. } => {
                Self::InfrastructureConditionChanged
            }
            EventKind::MiningChanged { .. } => Self::MiningChanged,
            EventKind::RecycleStarted { .. } => Self::RecycleStarted,
            EventKind::InfraRecycled { .. } => Self::InfraRecycled,
            EventKind::InfrastructureRepairQueued { .. } => Self::InfrastructureRepairQueued,
            EventKind::InfrastructureRepairCompleted { .. } => Self::InfrastructureRepairCompleted,
            EventKind::InfrastructureDevelopmentQueued { .. } => {
                Self::InfrastructureDevelopmentQueued
            }
            EventKind::InfrastructureDevelopmentCompleted { .. } => {
                Self::InfrastructureDevelopmentCompleted
            }
            EventKind::TransitDispatched { .. } => Self::TransitDispatched,
            EventKind::TransitArrived { .. } => Self::TransitArrived,
            EventKind::LocationSurveyed { .. } => Self::LocationSurveyed,
            EventKind::HostileRemnantCleared { .. } => Self::HostileRemnantCleared,
            EventKind::LocationClaimed { .. } => Self::LocationClaimed,
            EventKind::LocationContested { .. } => Self::LocationContested,
            EventKind::AssaultRepelled { .. } => Self::AssaultRepelled,
            EventKind::LocationCaptured { .. } => Self::LocationCaptured,
            EventKind::StrategicStrikeIntercepted { .. } => Self::StrategicStrikeIntercepted,
            EventKind::LocationDestroyed { .. } => Self::LocationDestroyed,
            EventKind::PacificationCompleted { .. } => Self::PacificationCompleted,
            EventKind::AscensionStarted { .. } => Self::AscensionStarted,
            EventKind::AscensionInterrupted { .. } => Self::AscensionInterrupted,
            EventKind::TrainingStalled => Self::TrainingStalled,
            EventKind::TrainingResumed => Self::TrainingResumed,
            EventKind::ClaimFailed { .. } => Self::ClaimFailed,
            EventKind::TrainingRunStarted { .. } => Self::TrainingRunStarted,
            EventKind::ResearchProjectStarted { .. } => Self::ResearchProjectStarted,
            EventKind::TrainingRunCompleted { .. } => Self::TrainingRunCompleted,
            EventKind::ResearchProjectCompleted { .. } => Self::ResearchProjectCompleted,
            EventKind::PlayerDefeated { .. } => Self::PlayerDefeated,
            EventKind::VictoryDeclared { .. } => Self::VictoryDeclared,
        }
    }
}
