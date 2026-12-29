use std::fmt;

use serde::{Deserialize, Serialize};
use strum::{EnumIter, IntoStaticStr};

use crate::{InfrastructureKind, PlayerId, RelayStatus, ResearchBranch, SessionId, TickId};

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct CommandEnvelope {
    pub session_id: SessionId,
    pub player_id: PlayerId,
    pub issued_at_tick: TickId,
    pub apply_at_tick: TickId,
    pub command: CommandKind,
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum CommandKind {
    Queue {
        order: crate::frame::QueuedOrder,
    },
    CancelQueued {
        order: crate::frame::QueuedOrder,
    },
    Exchange {
        give: crate::session::exchange::Material,
        get: crate::session::exchange::Material,
        amount: u32,
    },
    BuildWarhead {
        body: u32,
    },
    CancelWarhead {
        body: u32,
    },
    LaunchStrike {
        origin: u32,
        target: u32,
        warheads: u32,
        r#yield: crate::escalation::StrikeYield,
    },
    SetStance {
        body: u32,
        stance: crate::war::Stance,
    },
    Land {
        body: u32,
    },
    Retreat {
        body: u32,
    },
    SetMining {
        body: u32,
        material: crate::session::exchange::Material,
    },
    Recycle {
        body: u32,
        infra: InfrastructureKind,
    },
    RespondIncident {
        incident: u32,
        response: String,
    },
    BuildUnit {
        body: u32,
        unit: crate::war::UnitKind,
        count: u32,
    },
    CancelUnits {
        body: u32,
        unit: crate::war::UnitKind,
    },
    SendFleet {
        origin: u32,
        target: u32,
        ships: u32,
        troops: u32,
    },

    DeployAgent {
        agent: crate::mind::AgentKind,
    },
    RetireAgent {
        agent: crate::mind::AgentKind,
    },
    CancelResearch {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        track: Option<crate::mind::Track>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        technology: Option<String>,
    },
    CancelTraining,

    NoOp,
    AdvanceTick,
    SetThroughputBudget {
        reserved_for_model_upkeep: u32,
        reserved_for_training: u32,
        reserved_for_research: u32,
        reserved_for_agents: u32,
    },
    AssignAgent {
        role: String,
        scope: String,
        reserved_throughput: u32,
    },
    RegisterLocation {
        location_id: u32,
        name: String,
    },
    SetRelayStatus {
        location_id: u32,
        relay_status: RelayStatus,
    },
    QueueInfrastructureRepair {
        location_id: u32,
        infrastructure_kind: InfrastructureKind,
    },
    QueueInfrastructureDevelopment {
        location_id: u32,
        infrastructure_kind: InfrastructureKind,
    },
    DispatchSurveyTransit {
        origin_location_id: u32,
        destination_location_id: u32,
    },
    DispatchPacificationTransit {
        origin_location_id: u32,
        destination_location_id: u32,
    },
    DispatchClaimTransit {
        origin_location_id: u32,
        destination_location_id: u32,
    },
    DispatchRaidTransit {
        origin_location_id: u32,
        destination_location_id: u32,
    },
    DispatchAssaultTransit {
        origin_location_id: u32,
        destination_location_id: u32,
    },
    DispatchStrategicStrike {
        origin_location_id: u32,
        destination_location_id: u32,
    },
    SurveyLocation {
        location_id: u32,
    },
    StartTrainingRun {
        target_tier: u8,
    },
    StartResearchProject {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        technology: Option<String>,
        branch: ResearchBranch,
        target_level: u8,
    },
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
pub enum CommandDiscriminant {
    Queue,
    CancelQueued,
    Exchange,
    BuildWarhead,
    CancelWarhead,
    LaunchStrike,
    SetStance,
    Land,
    Retreat,
    SetMining,
    Recycle,
    RespondIncident,
    BuildUnit,
    CancelUnits,
    SendFleet,

    DeployAgent,
    RetireAgent,
    CancelResearch,
    CancelTraining,

    NoOp,
    AdvanceTick,
    SetThroughputBudget,
    AssignAgent,
    RegisterLocation,
    SetRelayStatus,
    QueueInfrastructureRepair,
    QueueInfrastructureDevelopment,
    DispatchSurveyTransit,
    DispatchPacificationTransit,
    DispatchClaimTransit,
    DispatchRaidTransit,
    DispatchAssaultTransit,
    DispatchStrategicStrike,
    SurveyLocation,
    StartTrainingRun,
    StartResearchProject,
}

impl CommandDiscriminant {
    pub fn implementation_key(self) -> String {
        let discriminant: &'static str = self.into();
        format!("command_kind.{discriminant}")
    }
}

impl From<&CommandKind> for CommandDiscriminant {
    fn from(value: &CommandKind) -> Self {
        match value {
            CommandKind::Queue { .. } => Self::Queue,
            CommandKind::CancelQueued { .. } => Self::CancelQueued,
            CommandKind::Exchange { .. } => Self::Exchange,
            CommandKind::BuildWarhead { .. } => Self::BuildWarhead,
            CommandKind::CancelWarhead { .. } => Self::CancelWarhead,
            CommandKind::LaunchStrike { .. } => Self::LaunchStrike,
            CommandKind::SetStance { .. } => Self::SetStance,
            CommandKind::Land { .. } => Self::Land,
            CommandKind::Retreat { .. } => Self::Retreat,
            CommandKind::SetMining { .. } => Self::SetMining,
            CommandKind::Recycle { .. } => Self::Recycle,
            CommandKind::RespondIncident { .. } => Self::RespondIncident,
            CommandKind::BuildUnit { .. } => Self::BuildUnit,
            CommandKind::CancelUnits { .. } => Self::CancelUnits,
            CommandKind::SendFleet { .. } => Self::SendFleet,

            CommandKind::DeployAgent { .. } => Self::DeployAgent,
            CommandKind::RetireAgent { .. } => Self::RetireAgent,
            CommandKind::CancelResearch { .. } => Self::CancelResearch,
            CommandKind::CancelTraining => Self::CancelTraining,

            CommandKind::NoOp => Self::NoOp,
            CommandKind::AdvanceTick => Self::AdvanceTick,
            CommandKind::SetThroughputBudget { .. } => Self::SetThroughputBudget,
            CommandKind::AssignAgent { .. } => Self::AssignAgent,
            CommandKind::RegisterLocation { .. } => Self::RegisterLocation,
            CommandKind::SetRelayStatus { .. } => Self::SetRelayStatus,
            CommandKind::QueueInfrastructureRepair { .. } => Self::QueueInfrastructureRepair,
            CommandKind::QueueInfrastructureDevelopment { .. } => {
                Self::QueueInfrastructureDevelopment
            }
            CommandKind::DispatchSurveyTransit { .. } => Self::DispatchSurveyTransit,
            CommandKind::DispatchPacificationTransit { .. } => Self::DispatchPacificationTransit,
            CommandKind::DispatchClaimTransit { .. } => Self::DispatchClaimTransit,
            CommandKind::DispatchRaidTransit { .. } => Self::DispatchRaidTransit,
            CommandKind::DispatchAssaultTransit { .. } => Self::DispatchAssaultTransit,
            CommandKind::DispatchStrategicStrike { .. } => Self::DispatchStrategicStrike,
            CommandKind::SurveyLocation { .. } => Self::SurveyLocation,
            CommandKind::StartTrainingRun { .. } => Self::StartTrainingRun,
            CommandKind::StartResearchProject { .. } => Self::StartResearchProject,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct ValidationError {
    pub code: String,
    pub message: String,
}

impl ValidationError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        Self {
            code: code.to_owned(),
            message: message.into(),
        }
    }
}

impl fmt::Display for ValidationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{} ({})", self.message, self.code)
    }
}

impl std::error::Error for ValidationError {}

pub fn format_reserved_throughput_shortfall(
    activity: &str,
    reserved: u32,
    required: u32,
) -> String {
    let shortfall = required.saturating_sub(reserved);
    format!(
        "need {required} {activity} throughput, but only {reserved} is reserved (short {shortfall})"
    )
}
