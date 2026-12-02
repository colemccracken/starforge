//! Rules, saved orders and the public contract for local operations and strategic salvos.
use crate::{
    InfrastructureKind, LocationState, ResourceStockpiles,
    frame::{ProjectOption, Resources},
    war::UnitKind,
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct FrictionRules {
    pub boost_percent: u32,
    pub wear_multiplier: u32,
    pub incident_interval: std::num::NonZeroU32,
    pub incident_cooldown: u32,
    pub incident_window: std::num::NonZeroU32,
    pub incident_repair: ResourceStockpiles,
    pub ordnance: Option<OrdnanceRules>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct OrdnanceRules {
    pub cost: ResourceStockpiles,
    pub build_ticks: std::num::NonZeroU32,
    pub capacity_per_level: u32,
    pub flight_warning: u32,
}

#[derive(
    Clone,
    Copy,
    Debug,
    PartialEq,
    Eq,
    PartialOrd,
    Ord,
    Serialize,
    Deserialize,
    strum::EnumString,
    strum::IntoStaticStr,
)]
#[serde(rename_all = "snake_case")]
#[strum(serialize_all = "snake_case")]
pub enum StrikeYield {
    Cripple,
    Destroy,
}
impl StrikeYield {
    pub fn threshold(self) -> u32 {
        match self {
            Self::Cripple => 1,
            Self::Destroy => 2,
        }
    }
    pub fn effect(self) -> &'static str {
        match self {
            Self::Cripple => {
                "One penetrating warhead disables every installation except the relay until repaired and halves stationed forces."
            }
            Self::Destroy => {
                "Two penetrating warheads permanently destroy the world and all forces there. One disables installations and halves stationed forces."
            }
        }
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Salvo {
    pub r#yield: StrikeYield,
    pub warheads: u32,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StrikeForecast {
    pub launched: u32,
    pub intercepted: u32,
    pub landing: u32,
    pub effect: String,
    pub stale: bool,
}
impl Salvo {
    pub fn forecast(self, interception: u32, stale: bool) -> StrikeForecast {
        let landing = self.warheads.saturating_sub(interception);
        let effect = if landing == 0 {
            "All warheads will be intercepted."
        } else if self.r#yield == StrikeYield::Destroy && landing >= 2 {
            "The world and all forces there will be destroyed."
        } else {
            "Every installation except the relay will go offline until repaired. Half the stationed forces survive."
        };
        StrikeForecast {
            launched: self.warheads,
            intercepted: self.warheads - landing,
            landing,
            effect: effect.into(),
            stale,
        }
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StrikeNotice {
    pub transit_id: u32,
    pub data: StrikeEvent,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StrikeEvent {
    pub r#yield: StrikeYield,
    pub launched: u32,
    pub intercepted: Option<u32>,
    pub landed: Option<u32>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SalvoOutcome {
    Stopped,
    Crippled,
    Destroyed,
    Disarmed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SalvoResult {
    pub tick: u64,
    pub by_id: crate::PlayerId,
    pub r#yield: StrikeYield,
    pub launched: u32,
    pub intercepted: u32,
    pub landed: u32,
    pub result: SalvoOutcome,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Impact {
    pub salvo: SalvoResult,
    pub interception: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StrikeOptions {
    pub cripple: StrikeOption,
    pub destroy: StrikeOption,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StrikeOption {
    pub origin: u32,
    pub ticks: u32,
    pub warheads_needed: u32,
    pub warheads_available: u32,
    pub effect: String,
    pub enabled: bool,
    pub reason: Option<String>,
    pub stale: bool,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Arsenal {
    pub warheads: u32,
    pub capacity: u32,
    pub build: ProjectOption,
    pub remaining_ticks: Option<u32>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct OverdriveDelta {
    pub energy: i64,
    pub capacity: i64,
    pub throughput: i64,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Overdrive {
    pub delta: Option<OverdriveDelta>,
    pub would_unstall: bool,
    pub on: bool,
    pub effect: String,
    pub enabled: bool,
    pub reason: Option<String>,
}
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocalState {
    pub overdrive: bool,
    pub isolated: bool,
    pub warheads: u32,
    pub warhead_work: Option<u32>,
    pub incident: Option<IncidentState>,
    pub damaged_until: u64,
    pub outage: Option<(InfrastructureKind, u32)>,
}
impl LocalState {
    pub fn outage(&self, k: &InfrastructureKind) -> bool {
        self.outage.as_ref().is_some_and(|(family, _)| family == k)
    }
}
impl LocationState {
    pub fn factory_level(&self, unit: UnitKind) -> u32 {
        self.infrastructure
            .iter()
            .filter(|i| {
                i.kind == unit.factory() && i.condition != crate::InfrastructureCondition::Offline
            })
            .map(|i| u32::from(i.tier))
            .sum()
    }
    pub fn interception(&self) -> u32 {
        self.working_level(InfrastructureKind::DefenseLattice)
            + self
                .working_level(InfrastructureKind::GroundDefenseSite)
                .div_ceil(2)
            + self.military.forces.ships / 2
    }
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct IncidentState {
    pub id: u32,
    pub family: InfrastructureKind,
    pub cause: String,
    pub opened: u64,
    pub deadline: u64,
    pub cascade: bool,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Incident {
    pub agent_response_ticks: Option<u64>,
    pub id: u32,
    pub kind: String,
    pub body: u32,
    pub infra: Option<String>,
    pub title: String,
    pub text: String,
    pub remaining_ticks: u64,
    pub responses: Vec<IncidentResponse>,
    pub default_response: String,
    pub agent_note: Option<String>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct IncidentResponse {
    pub outage_ticks: u32,
    pub id: String,
    pub label: String,
    pub effect: String,
    pub cost: Resources,
    pub enabled: bool,
    pub reason: Option<String>,
}
pub(crate) fn fault(k: &InfrastructureKind) -> Option<(&'static str, &'static str)> {
    use InfrastructureKind::*;
    Some(match k {
        EnergyProducer => ("reactor_fault", "Reactor fault"),
        Datacenter => ("cooling_failure", "Cooling failure"),
        MiningSite => ("mine_collapse", "Mine collapse"),
        RelayUplink => ("relay_drift", "Relay drift"),
        _ => return None,
    })
}

impl LocationState {
    pub(crate) fn destroy(&mut self) {
        self.territory = crate::TerritoryState::Destroyed;
        self.controller = None;
        self.relay_status = crate::RelayStatus::Disconnected;
        self.relay_restore_at = None;
        self.infrastructure.clear();
        self.crippled_families.clear();
        self.infrastructure_projects.clear();
        self.stockpiles = Default::default();
        self.hostile_remnant = None;
        self.site = None;
        self.contesting_players.clear();
        self.takeover_attacker = None;
        self.takeover_ticks_remaining = 0;
        self.pacification_ticks_remaining = 0;
        self.military = Default::default();
        self.friction = Default::default();
    }
}
