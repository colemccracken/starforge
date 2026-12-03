//! Player-facing projection and commands shared by the browser and headless CLI.
//! Snapshot enums retain their historical spelling. Only wire enums use snake case.
mod cognition;
mod military;
use crate::orbit::Orbit;
use crate::war::*;
use crate::*;
pub use cognition::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Frame {
    pub relocation: Option<Relocation>,
    pub you: PlayerId,
    pub players: Vec<Player>,
    pub exchange: Option<Vec<crate::session::exchange::ExchangeOffer>>,
    pub collapse: Option<Collapse>,
    pub path: Vec<TierStep>,
    pub agents: Vec<Agent>,
    pub research: Option<Research>,
    pub tick: u64,
    pub seed: u64,
    pub model: Model,
    pub stockpiles: Resources,
    pub income: Resources,
    pub compute: Compute,
    pub training: Option<TrainingRun>,
    pub training_option: Option<TrainingOption>,
    pub incidents: Vec<crate::escalation::Incident>,
    pub bodies: Vec<Body>,
    pub transits: Vec<Transit>,
    pub events: Vec<GameEvent>,
    pub next_event_index: usize,
    pub opening: Option<Opening>,
    pub r#match: Match,
    pub rival: Option<Rival>,
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MatchMode {
    #[default]
    Opening,
    Skirmish,
    Full,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Owner {
    You,
    Rival,
}

impl Owner {
    fn from_seat(viewer: PlayerId, actor: PlayerId) -> Self {
        if viewer == actor {
            Self::You
        } else {
            Self::Rival
        }
    }
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Match {
    pub strikes: bool,
    pub players: usize,
    pub mode: MatchMode,
    pub winning_tier: u8,
    pub outcome: Option<Outcome>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Outcome {
    pub worlds: Vec<WorldCount>,
    pub winner_id: PlayerId,
    pub winner: Owner,
    pub path: String,
    pub tick: u64,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorldCount {
    pub id: PlayerId,
    pub worlds: usize,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Relocation {
    pub destination: u32,
    pub remaining_ticks: u64,
    pub required_ticks: u32,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Defence {
    pub orbital: u32,
    pub surface: u32,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rival {
    pub id: PlayerId,
    pub personality: Option<crate::config::Personality>,
    pub collapse: Option<Collapse>,
    pub name: String,
    pub model: Model,
    pub worlds: usize,
    pub home: Option<u32>,
    pub training: Option<RivalTraining>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Player {
    pub id: PlayerId,
    pub name: String,
    pub you: bool,
    pub colour: usize,
    pub personality: Option<crate::config::Personality>,
    pub model: PublicModel,
    pub worlds: usize,
    pub home: Option<u32>,
    pub training: Option<RivalTraining>,
    pub collapse: Option<Collapse>,
    pub defeated: bool,
    pub defeated_tick: Option<u64>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PublicModel {
    pub tier: u8,
    pub name: String,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RivalTraining {
    pub interruption: Option<String>,
    pub kind: String,
    pub site: Option<u32>,
    pub target_tier: u8,
    pub target_name: String,
    pub progress_ticks: Option<u32>,
    pub required_ticks: Option<u32>,
    pub stalled: Option<bool>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Site {
    pub description: Option<String>,
    pub kind: String,
    pub output_pct: Option<u32>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Relay {
    pub status: String,
    pub restore_ticks: Option<u32>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LaunchWindow {
    pub best_ticks: u32,
    pub wait_ticks: u32,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AssaultOption {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub forecast: Option<BattleForecast>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub forces: Option<Forces>,
    #[serde(flatten)]
    pub expedition: ExpeditionOption,
    pub strength: u32,
    pub defence: u32,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Model {
    pub benefits: Vec<String>,
    pub next_benefits: Vec<String>,
    pub tier: u8,
    pub tier_name: String,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Resources {
    pub common: u32,
    pub volatiles: u32,
    pub rare: u32,
}
impl From<&ResourceStockpiles> for Resources {
    fn from(s: &ResourceStockpiles) -> Self {
        Self {
            common: s.common_materials,
            volatiles: s.volatiles,
            rare: s.rare_materials,
        }
    }
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Compute {
    pub agents: u32,
    pub research: u32,
    pub energy: u32,
    pub capacity: u32,
    pub throughput: u32,
    pub limiter: String,
    pub upkeep: u32,
    pub training: u32,
    pub free: u32,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TrainingRun {
    pub interruption: Option<String>,
    pub kind: String,
    pub site: Option<u32>,
    pub target_tier: u8,
    pub target_name: String,
    pub progress_ticks: u32,
    pub required_ticks: u32,
    pub required_throughput: u32,
    pub stalled: bool,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TrainingOption {
    pub kind: String,
    pub site: Option<u32>,
    pub cost: Resources,
    pub target_tier: u8,
    pub target_name: String,
    pub required_throughput: u32,
    pub available_throughput: u32,
    pub required_ticks: u32,
    pub required_worlds: usize,
    pub owned_worlds: usize,
    pub enabled: bool,
    pub blockers: Vec<String>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Traits {
    pub yields: crate::mining::Yields,
    pub richness: String,
    pub energy_potential: String,
    pub build_capacity: String,
    pub hazard: bool,
    pub remnant: bool,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Body {
    pub last_salvo: Option<crate::escalation::SalvoResult>,
    pub crippled: bool,
    pub intel_tick: Option<u64>,
    pub defence: Option<Defence>,
    pub owner_id: Option<PlayerId>,
    pub destroyed: bool,
    pub disconnected: bool,
    pub local_stock: Option<Resources>,
    pub feeds_rival_compute: Option<bool>,
    pub interception: Option<u32>,
    pub known_rival_arsenal: Option<bool>,
    pub arsenal: Option<crate::escalation::Arsenal>,
    pub strike: Option<crate::escalation::StrikeOptions>,
    pub mining: Option<Vec<MiningOption>>,
    pub is_capital: bool,
    pub forces: Option<Forces>,
    pub orbital_slots: Option<Slots>,
    pub units: Option<Vec<UnitOption>>,
    pub contest: Option<Contest>,
    pub relocate: Option<ProjectOption>,
    pub pacifying_ticks: Option<u32>,
    pub id: u32,
    pub name: String,
    pub kind: String,
    pub orbit: Orbit,
    pub intel: String,
    pub is_home: bool,
    pub traits: Option<Traits>,
    pub connected: Option<bool>,
    pub output: Option<BodyOutput>,
    pub infrastructure: Option<Vec<Infra>>,
    pub survey: Option<ExpeditionOption>,
    pub claim: Option<ExpeditionOption>,
    pub owner: Option<Owner>,
    pub in_sensor_range: bool,
    pub sensor_radius: Option<u32>,
    pub site: Option<Site>,
    pub relay: Option<Relay>,
    pub garrison: Option<u32>,
    pub pacify: Option<ExpeditionOption>,
    pub raid: Option<ExpeditionOption>,
    pub assault: Option<AssaultOption>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct BodyOutput {
    pub energy: u32,
    pub capacity: u32,
    pub income: Resources,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Infra {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outage_ticks: Option<u32>,
    pub orbital: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub kind: String,
    pub level: u8,
    pub max_level: u8,
    pub condition: Option<String>,
    pub effect: Option<InfraEffect>,
    pub upgrade: Option<ProjectOption>,
    pub recycle: Option<RecycleOption>,
    pub repair: Option<ProjectOption>,
    pub project: Option<Project>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct InfraEffect {
    pub stat: String,
    pub current: u32,
    pub next: u32,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct MiningOption {
    pub material: crate::session::exchange::Material,
    pub income: Resources,
    pub active: bool,
    pub enabled: bool,
    pub reason: Option<String>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecycleOption {
    pub refund: Resources,
    pub ticks: u32,
    pub enabled: bool,
    pub reason: Option<String>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProjectOption {
    pub cost: Resources,
    pub ticks: u32,
    pub enabled: bool,
    pub reason: Option<String>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Project {
    pub kind: String,
    pub remaining_ticks: u32,
    pub total_ticks: u32,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExpeditionOption {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub strength: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub defence: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cut_ticks: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raid_strength: Option<u32>,
    pub window: Option<LaunchWindow>,
    pub cost: Resources,
    pub ticks: u32,
    pub origin: u32,
    pub enabled: bool,
    pub reason: Option<String>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Transit {
    pub owner_id: PlayerId,
    pub strike: Option<crate::escalation::Salvo>,
    pub forces: Option<Forces>,
    pub owner: Owner,
    pub id: u32,
    pub kind: String,
    pub origin: u32,
    pub destination: u32,
    pub depart_tick: u64,
    pub arrive_tick: u64,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum IndustryEventData {
    Mining {
        material: crate::session::exchange::Material,
    },
    Recycling {
        refund: Resources,
    },
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct GameEvent {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data: Option<IndustryEventData>,
    pub strike: Option<crate::escalation::StrikeEvent>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_ticks: Option<u64>,
    pub actor_id: Option<PlayerId>,
    pub target_id: Option<PlayerId>,
    pub agent: Option<crate::mind::AgentKind>,
    pub transit: Option<u32>,
    pub actor: Option<Owner>,
    pub index: usize,
    pub tick: u64,
    pub kind: String,
    pub tone: String,
    pub body: Option<u32>,
    pub infra: Option<String>,
    pub text: String,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Opening {
    pub current: Option<String>,
    pub completed: Vec<String>,
    pub finished: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Command {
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
    SetMining {
        body: u32,
        material: crate::session::exchange::Material,
    },
    Recycle {
        body: u32,
        #[serde(with = "wire_infra")]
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
    RelocateCapital {
        body: u32,
    },

    DeployAgent {
        agent: crate::mind::AgentKind,
    },
    RetireAgent {
        agent: crate::mind::AgentKind,
    },
    CancelResearch,
    CancelTraining,
    StartResearch {
        track: crate::mind::Track,
    },
    Survey {
        target: u32,
    },
    Claim {
        target: u32,
    },
    Upgrade {
        body: u32,
        #[serde(with = "wire_infra")]
        infra: InfrastructureKind,
    },
    Repair {
        body: u32,
        #[serde(with = "wire_infra")]
        infra: InfrastructureKind,
    },
    Pacify {
        target: u32,
    },
    Raid {
        target: u32,
    },
    Assault {
        target: u32,
    },
    StartTraining,
}
mod wire_infra {
    use super::*;
    use serde::{Deserializer, Serializer};
    pub fn serialize<S: Serializer>(kind: &InfrastructureKind, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(kind.into())
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<InfrastructureKind, D::Error> {
        let name = String::deserialize(d)?;
        infrastructure_family_kinds()
            .iter()
            .find(|kind| <&str>::from(*kind) == name)
            .cloned()
            .ok_or_else(|| {
                serde::de::Error::custom(format!("Unknown infrastructure family '{name}'"))
            })
    }
}

fn run_kind(tier: u8) -> String {
    if tier == 5 { "ascension" } else { "training" }.into()
}
fn tier_name(tier: u8) -> String {
    match tier {
        1 => "Foundation",
        2 => "Analytical",
        3 => "Strategic",
        4 => "Transcendent",
        _ => "Superintelligence",
    }
    .into()
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ArrivalContacts {
    pub events: std::ops::Range<usize>,
    pub contacts: std::collections::BTreeMap<PlayerId, u32>,
}

// The browser cursor counts only events that seat could see when they happened.
// Store the projection with the snapshot so a later sensor footprint cannot rewrite history.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SeatEvents {
    #[serde(skip)]
    pub(crate) arrivals: Vec<ArrivalContacts>,
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub(crate) witnessed: std::collections::BTreeMap<PlayerId, Vec<usize>>,
    scanned: usize,
    by_player: std::collections::BTreeMap<PlayerId, Vec<GameEvent>>,
}

impl SeatEvents {
    pub(crate) fn restore_defeat_captor(&mut self, defeated: PlayerId, captor: Option<PlayerId>) {
        for (&viewer, events) in &mut self.by_player {
            if let Some(e) = events
                .iter_mut()
                .find(|e| e.kind == "player_defeated" && e.actor_id == Some(defeated))
            {
                e.target_id = captor;
                if captor == Some(viewer) {
                    e.tone = "good".into();
                }
            }
        }
    }
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum SeatCall {
    Frame { events_from: usize },
    Preview { command: Command },
    Command { command: Command },
}

impl SeatCall {
    pub fn dispatch(
        self,
        game: &mut GameSession,
        seat: PlayerId,
    ) -> Result<serde_json::Value, ValidationError> {
        use serde_json::json;
        match self {
            Self::Frame { events_from } => {
                Ok(json!({"ok":true,"frame":game.frame(seat,events_from)?}))
            }
            Self::Preview { command } => {
                Ok(json!({"ok":true,"preview":game.preview(seat,command)?}))
            }
            Self::Command { command } => {
                game.issue_frame_command(seat, command)?;
                Ok(json!({"ok":true}))
            }
        }
    }
}

impl Command {
    pub fn dispatch_from(&self, origin_location_id: u32) -> Option<CommandKind> {
        Some(match *self {
            Command::Survey { target } => CommandKind::DispatchSurveyTransit {
                origin_location_id,
                destination_location_id: target,
            },
            Command::Claim { target } => CommandKind::DispatchClaimTransit {
                origin_location_id,
                destination_location_id: target,
            },
            Command::Pacify { target } => CommandKind::DispatchPacificationTransit {
                origin_location_id,
                destination_location_id: target,
            },
            Command::Raid { target } => CommandKind::DispatchRaidTransit {
                origin_location_id,
                destination_location_id: target,
            },
            Command::Assault { target } => CommandKind::DispatchAssaultTransit {
                origin_location_id,
                destination_location_id: target,
            },
            _ => return None,
        })
    }
}
impl GameSession {
    pub fn issue_frame_command(
        &mut self,
        player: PlayerId,
        command: Command,
    ) -> Result<(), ValidationError> {
        if self.skirmish_finished() {
            return Err(ValidationError::new(
                "game_already_over",
                "The match has ended",
            ));
        }
        if self.player_state(player)?.collapse == CommandCollapseState::Defeated {
            return Err(ValidationError::new(
                "player_defeated",
                "This sovereign was defeated.",
            ));
        }
        let command = self.resolve_frame_command(player, command)?;
        self.issue_command_now(player, command)
    }
    fn resolve_frame_command(
        &self,
        player: PlayerId,
        command: Command,
    ) -> Result<CommandKind, ValidationError> {
        Ok(match command {
            Command::Exchange { give, get, amount } => CommandKind::Exchange { give, get, amount },
            Command::BuildWarhead { body } => CommandKind::BuildWarhead { body },
            Command::CancelWarhead { body } => CommandKind::CancelWarhead { body },
            Command::LaunchStrike {
                origin,
                target,
                warheads,
                r#yield,
            } => CommandKind::LaunchStrike {
                origin,
                target,
                warheads,
                r#yield,
            },
            Command::SetMining { body, material } => CommandKind::SetMining { body, material },
            Command::Recycle { body, infra } => CommandKind::Recycle { body, infra },
            Command::RespondIncident { incident, response } => {
                CommandKind::RespondIncident { incident, response }
            }
            Command::BuildUnit { body, unit, count } => {
                CommandKind::BuildUnit { body, unit, count }
            }
            Command::CancelUnits { body, unit } => CommandKind::CancelUnits { body, unit },
            Command::SendFleet {
                origin,
                target,
                ships,
                troops,
            } => CommandKind::SendFleet {
                origin,
                target,
                ships,
                troops,
            },
            Command::RelocateCapital { body } => CommandKind::RelocateCapital { body },

            Command::Assault { target }
                if self.config().balance.war().is_some() && !self.is_solo_match() =>
            {
                let p = self.player_state(player)?;
                if !p.visibility.surveyed_location_ids.contains(&target) {
                    return Err(ValidationError::new(
                        "location_not_surveyed",
                        "Survey this world before committing a fleet.",
                    ));
                }
                let l = self.location_state(target)?;
                let live = self
                    .sensors(player)
                    .is_some_and(|s| self.sees_body(&s, target));
                let intel = self
                    .known_defenders(player, l, live)
                    .filter(|i| i.owner.is_some_and(|other| other != player))
                    .ok_or_else(|| {
                        ValidationError::new("not_rival_world", "Select a surveyed rival world.")
                    })?;
                let (origin, f, _) = self.best_fleet(player, target, &intel).ok_or_else(|| {
                    ValidationError::new("no_origin", "No world can launch a fleet.")
                })?;
                CommandKind::SendFleet {
                    origin,
                    target,
                    ships: f.ships,
                    troops: f.troops,
                }
            }
            Command::Survey { target }
            | Command::Claim { target }
            | Command::Pacify { target }
            | Command::Raid { target }
            | Command::Assault { target } => {
                let kind = match command {
                    Command::Raid { .. } | Command::Assault { .. }
                        if self.config().balance.conflict().is_none() =>
                    {
                        return Err(ValidationError::new(
                            "conflict_unavailable",
                            "This scenario does not offer raids or assaults",
                        ));
                    }
                    Command::Raid { .. } => TransitKind::Raid,
                    Command::Assault { .. } => TransitKind::Assault,
                    Command::Survey { .. } => TransitKind::Survey,
                    Command::Pacify { .. } => TransitKind::Pacification,
                    _ => TransitKind::Claim,
                };
                let (origin_location_id, _) = self.fastest_origin(player, target, &kind)?;
                command
                    .dispatch_from(origin_location_id)
                    .expect("expedition command")
            }
            Command::Upgrade { body, infra } => CommandKind::QueueInfrastructureDevelopment {
                location_id: body,
                infrastructure_kind: infra,
            },
            Command::Repair { body, infra } => CommandKind::QueueInfrastructureRepair {
                location_id: body,
                infrastructure_kind: infra,
            },
            Command::DeployAgent { agent } => CommandKind::DeployAgent { agent },
            Command::RetireAgent { agent } => CommandKind::RetireAgent { agent },
            Command::CancelResearch => CommandKind::CancelResearch,
            Command::CancelTraining => CommandKind::CancelTraining,
            Command::StartResearch { track } => {
                let branch = ResearchBranch::Technology(track);
                CommandKind::StartResearchProject {
                    branch,
                    target_level: self
                        .player_state(player)?
                        .research
                        .level_for(branch)
                        .saturating_add(1),
                }
            }
            Command::StartTraining => CommandKind::StartTrainingRun {
                target_tier: self.player_state(player)?.model_tier.saturating_add(1),
            },
        })
    }

    pub(crate) fn fastest_origin(
        &self,
        player: PlayerId,
        target: u32,
        kind: &TransitKind,
    ) -> Result<(u32, u32), ValidationError> {
        self.location_state(target)?;
        self.state()
            .locations
            .iter()
            .filter(|l| {
                l.controller == Some(player)
                    && l.economy.connected_to_empire
                    && l.location_id != target
            })
            .filter_map(|l| {
                self.travel_time_for_transit(l.location_id, target, kind)
                    .ok()
                    .map(|ticks| (l.location_id, ticks))
            })
            .min_by_key(|&(id, ticks)| (ticks, id))
            .ok_or_else(|| {
                ValidationError::new("no_origin", "No connected launch world can reach this body")
            })
    }
    fn expedition(
        &self,
        p: &PlayerState,
        target: u32,
        kind: TransitKind,
    ) -> Option<ExpeditionOption> {
        let cost = self
            .config()
            .balance
            .expedition_cost_at(&kind, &self.location_state(target).ok()?.kind);
        let (origin, ticks) = self.fastest_origin(p.player_id, target, &kind).ok()?;
        let reason = if self.skirmish_finished() {
            Some("The match has ended".into())
        } else {
            self.validate_transit_destination(p.player_id, target, &kind)
                .err()
                .or_else(|| p.economy.connected_stockpiles.shortfall(&cost))
                .map(|e| e.message)
        };
        Some(ExpeditionOption {
            strength: None,
            defence: None,
            cut_ticks: None,
            raid_strength: (kind == TransitKind::Raid).then(|| self.raid_strength(target)),
            window: self.launch_window(p.player_id, target, &kind, ticks),
            cost: (&cost).into(),
            origin,
            ticks,
            enabled: reason.is_none(),
            reason,
        })
    }
    fn launch_window(
        &self,
        player: PlayerId,
        target: u32,
        kind: &TransitKind,
        now: u32,
    ) -> Option<LaunchWindow> {
        self.launch_window_from(player, target, kind, now, None)
    }
    fn launch_window_from(
        &self,
        player: PlayerId,
        target: u32,
        kind: &TransitKind,
        now: u32,
        only_origin: Option<u32>,
    ) -> Option<LaunchWindow> {
        let config = self.config().balance.skirmish.as_ref()?;
        let threshold = config.war.as_ref().map_or_else(
            || 5.max(now.div_ceil(5)),
            |w| w.window_min.max((now * w.window_percent).div_ceil(100)),
        );
        let muster = if *kind == TransitKind::Fleet {
            self.muster_window(player, target)
        } else {
            0
        };
        let floor = self.flight_ticks(Some(player), 0, kind).max(muster);
        if now.saturating_sub(floor) < threshold {
            return None;
        }
        let step = config.window_sample.get();
        let origins: Vec<_> = self
            .state()
            .locations
            .iter()
            .filter(|l| {
                l.location_id != target
                    && only_origin.map_or_else(
                        || l.controller == Some(player) && l.economy.connected_to_empire,
                        |origin| {
                            l.location_id == origin && self.available_forces(player, l).is_some()
                        },
                    )
            })
            .map(|l| (l.location_id, self.flight_owner(player, l)))
            .collect();
        let mut best = LaunchWindow {
            best_ticks: now,
            wait_ticks: 0,
        };
        for wait in (step..=config.window_horizon).step_by(step as usize) {
            let tick = self.current_tick().0.checked_add(u64::from(wait))?;
            let dest = self.position_at(target, tick)?;
            for &(origin, owner) in &origins {
                let distance = orbit::distance(self.position_at(origin, tick)?, dest);
                let ticks = self.flight_ticks(owner, distance, kind).max(muster);
                if ticks < best.best_ticks {
                    best = LaunchWindow {
                        best_ticks: ticks,
                        wait_ticks: wait,
                    };
                }
            }
            if best.best_ticks == floor {
                break;
            }
        }
        (now - best.best_ticks >= threshold).then_some(best)
    }

    pub fn frame(&self, id: PlayerId, events_from: usize) -> Result<Frame, ValidationError> {
        let p = self.player_state(id)?;
        let skirmish = self.config().balance.skirmish.as_ref();
        let sensors = self.sensors(id);
        let strikes = self
            .config()
            .balance
            .friction
            .as_ref()
            .is_some_and(|r| r.ordnance.is_some());
        let economy = &p.economy;
        let energy = economy.total_connected_energy;
        let capacity = economy.total_connected_datacenter_capacity;
        let throughput = economy.usable_throughput;
        let upkeep = p.throughput.reserved_for_model_upkeep.min(throughput);
        let training = p.throughput.reserved_for_training.min(throughput - upkeep);
        let (agents, research) = if self.config().balance.mind.is_some() {
            (
                p.throughput.reserved_for_agents,
                p.throughput.reserved_for_research,
            )
        } else {
            (0, 0)
        };
        let compute = Compute {
            energy,
            capacity,
            throughput,
            limiter: match energy.cmp(&capacity) {
                std::cmp::Ordering::Less => "energy",
                std::cmp::Ordering::Greater => "capacity",
                _ => "balanced",
            }
            .into(),
            upkeep,
            training,
            agents,
            research,
            free: throughput - upkeep - training - agents - research,
        };
        let mut income = ResourceStockpiles::default();
        let mut bodies = Vec::with_capacity(self.state().locations.len());
        for l in &self.state().locations {
            let owned = l.territory == TerritoryState::Owned && l.controller == Some(id);
            let surveyed = p.visibility.surveyed_location_ids.contains(&l.location_id);
            if owned && l.economy.connected_to_empire {
                income.add_assign(&l.economy.extraction_output);
            }
            let in_sensor_range = owned
                || sensors
                    .as_ref()
                    .is_some_and(|s| self.sees_body(s, l.location_id));
            let war = self.config().balance.war();
            let intel = war.and_then(|_| self.known_defenders(id, l, in_sensor_range));
            let remnant = intel
                .as_ref()
                .and_then(|i| i.remnant)
                .unwrap_or_else(|| !self.private_intel() && l.hostile_remnant.is_some());
            let neutral = if self.private_intel() {
                intel
                    .as_ref()
                    .is_some_and(|i| i.owner.is_none() && !i.destroyed)
            } else {
                l.territory == TerritoryState::Neutral
            };
            let announced = if self.private_intel() {
                self.public_sequence_site(l.location_id)
            } else {
                p.visibility.announced_sites.contains(&l.location_id)
            };
            let owner_id = if owned || in_sensor_range || announced || war.is_none() && surveyed {
                l.controller
            } else {
                intel.as_ref().and_then(|i| i.owner).filter(|&a| a != id)
            };
            let owner = owner_id.map(|actor| Owner::from_seat(id, actor));
            let conflict = self.config().balance.conflict();
            let target = conflict.filter(|_| surveyed && owner == Some(Owner::Rival));
            let siege = l
                .military
                .siege
                .as_ref()
                .filter(|s| in_sensor_range || s.attacker == id);
            let live = in_sensor_range || siege.is_some();
            let is_capital = if war.is_some() {
                intel.as_ref().is_some_and(|i| i.capital)
            } else {
                l.homeworld_of == Some(id)
            };
            let known_site = if !live && surveyed && !intel.as_ref().is_some_and(|i| i.destroyed) {
                self.scenario()
                    .starting_locations
                    .iter()
                    .find(|v| v.location_id == l.location_id)
                    .and_then(|v| v.site)
            } else {
                l.site
            };
            let observed = intel.as_ref().filter(|i| i.observed_tick.is_some());
            // A public impact updates interception only. All other defences retain their survey date.
            let observed_tick = observed.and_then(|i| i.observed_tick);
            let impact = l.last_impact.filter(|_| strikes);
            let (interception, intel_tick) = match impact {
                Some(hit) if Some(hit.salvo.tick) >= observed_tick => {
                    (Some(hit.interception), Some(hit.salvo.tick))
                }
                _ => (
                    observed.filter(|_| strikes).and_then(|i| i.interception),
                    observed_tick,
                ),
            };
            bodies.push(Body {
                last_salvo: impact.map(|hit| hit.salvo),
                crippled: observed.is_some_and(|i| i.crippled),
                intel_tick,
                defence: observed.map(|i| Defence {
                    orbital: i.orbital_defence_against(id),
                    surface: i.surface_defence(),
                }),
                owner_id,
                destroyed: intel.as_ref().is_some_and(|i| i.destroyed),
                disconnected: if owned {
                    !l.economy.connected_to_empire
                } else {
                    owner.is_some() && intel.as_ref().is_some_and(|i| !i.connected)
                },
                local_stock: (owned
                    && !l.economy.connected_to_empire
                    && self.config().balance.friction.is_some())
                .then(|| (&l.stockpiles).into()),
                feeds_rival_compute: intel
                    .as_ref()
                    .filter(|_| owner == Some(Owner::Rival))
                    .map(|i| i.connected && i.contribution > 0),
                interception,
                known_rival_arsenal: observed
                    .filter(|_| owner == Some(Owner::Rival))
                    .map(|i| i.arsenal),
                arsenal: owned.then(|| self.arsenal(id, l)).flatten(),
                strike: target
                    .filter(|_| {
                        observed.is_some_and(|i| {
                            !i.destroyed && i.owner.is_some_and(|owner| owner != id)
                        })
                    })
                    .and_then(|_| {
                        self.strike_options(
                            id,
                            l,
                            interception?,
                            intel_tick != Some(self.current_tick().0),
                        )
                    }),
                mining: (owned
                    && l.infrastructure
                        .iter()
                        .any(|i| i.kind == InfrastructureKind::MiningSite))
                .then(|| {
                    crate::session::exchange::Material::ALL
                        .into_iter()
                        .map(|material| {
                            let reason = self.mining_blocker(l, material);
                            MiningOption {
                                material,
                                active: l.mining_material() == Some(material),
                                enabled: reason.is_none(),
                                reason: reason.map(str::to_owned),
                                income: (&l.mine_output(
                                    Some(material),
                                    &self.config().balance,
                                    Some(p),
                                    l.economy.connected_to_empire,
                                ))
                                    .into(),
                            }
                        })
                        .collect()
                }),
                is_capital,
                forces: observed.map(|i| i.forces),
                orbital_slots: (surveyed || owned).then(|| Slots {
                    total: l.orbital_slots,
                    used: intel.as_ref().map_or_else(
                        || if war.is_none() { l.slots_used() } else { 0 },
                        |i| i.used_slots,
                    ),
                }),
                units: war.filter(|_| owned).map(|_| {
                    UnitKind::ALL
                        .into_iter()
                        .filter(|u| {
                            l.infrastructure.iter().any(|i| i.kind == u.factory())
                                || l.military.queue.contains(u)
                        })
                        .map(|u| self.unit_option(id, l, u))
                        .collect()
                }),
                contest: siege.map(|s| Contest {
                    hold_ticks: s.capture_at.and_then(|_| {
                        s.hold_ticks.or_else(|| {
                            war.map(|w| {
                                if self
                                    .player_state(s.attacker)
                                    .is_ok_and(|a| a.capital == Some(l.location_id))
                                    && self.config().balance.friction.is_some()
                                {
                                    1
                                } else if is_capital {
                                    w.capital_hold
                                } else {
                                    w.hold
                                }
                            })
                        })
                    }),
                    attacker_id: s.attacker,
                    attacker: Owner::from_seat(id, s.attacker),
                    stage: if s.capture_at.is_some() {
                        "hold"
                    } else {
                        "blockade"
                    }
                    .into(),
                    remaining_ticks: s
                        .capture_at
                        .map(|t| t.0.saturating_sub(self.current_tick().0)),
                    forces: Some(s.forces),
                }),
                relocate: self.relocation(id, l),
                pacifying_ticks: (live && l.pacification_ticks_remaining > 0)
                    .then_some(l.pacification_ticks_remaining),
                owner,
                in_sensor_range,
                sensor_radius: skirmish
                    .filter(|_| owned)
                    .map(|_| self.sensor_radius(id, l)),
                site: known_site
                    .filter(|_| skirmish.is_some() && (surveyed || owned))
                    .map(|site| Site {
                        description: (site == crate::config::SingularSite::DeepVein).then(|| {
                            format!(
                                "Mining here produces {} times the usual rare materials.",
                                self.config().balance.deep_vein_multiplier
                            )
                        }),
                        kind: <&str>::from(&site).into(),
                        output_pct: l.furnace_pct_for(site, self.current_tick().0),
                    }),
                relay: (owned || (surveyed && owner == Some(Owner::Rival))).then(|| Relay {
                    status: if (owned && !l.economy.connected_to_empire)
                        || (!owned
                            && intel
                                .as_ref()
                                .is_some_and(|i| !i.connected && i.restore_at.is_none()))
                        || siege.is_some_and(|s| s.forces.ships > 0)
                        || intel
                            .as_ref()
                            .map_or_else(
                                || {
                                    if war.is_none() {
                                        l.relay_restore_at
                                    } else {
                                        None
                                    }
                                },
                                |i| i.restore_at,
                            )
                            .is_some_and(|t| t > self.current_tick())
                    {
                        "cut"
                    } else {
                        "online"
                    }
                    .into(),
                    restore_ticks: intel
                        .as_ref()
                        .map_or_else(
                            || {
                                if war.is_none() {
                                    l.relay_restore_at
                                } else {
                                    None
                                }
                            },
                            |i| i.restore_at,
                        )
                        .filter(|t| *t > self.current_tick())
                        .map(|t| {
                            t.0.saturating_sub(self.current_tick().0)
                                .min(u64::from(u32::MAX)) as u32
                        }),
                }),
                garrison: conflict
                    .filter(|_| {
                        (war.is_none() || observed.is_some())
                            && (owned || surveyed && (owner.is_some() || remnant))
                    })
                    .map(|c| observed.map_or_else(|| self.garrison(c, l), |i| i.surface_defence())),
                raid: target
                    .filter(|_| war.is_none() || observed.is_some())
                    .filter(|_| {
                        war.is_some()
                            || l.homeworld_of.is_none()
                            || self.public_sequence_site(l.location_id)
                    })
                    .and_then(|_| {
                        let mut o = self.expedition(p, l.location_id, TransitKind::Raid)?;
                        if let Some(i) = &intel {
                            o.strength = o.raid_strength.take();
                            o.defence = observed.map(|i| i.orbital_defence_against(id));
                            o.cut_ticks = Some(i.cut_ticks);
                        }
                        Some(o)
                    }),
                assault: target.and_then(|c| {
                    if let Some(i) = observed {
                        return self.assault_option(
                            p,
                            l,
                            i,
                            i.observed_tick.is_some_and(|t| t < self.current_tick().0),
                        );
                    }
                    if war.is_some() {
                        return None;
                    }
                    Some(AssaultOption {
                        forces: None,
                        forecast: None,
                        expedition: self.expedition(p, l.location_id, TransitKind::Assault)?,
                        strength: self.expedition_strength(id),
                        defence: self.defence(c, l),
                    })
                }),
                pacify: (skirmish.is_some() && surveyed && remnant && neutral)
                    .then(|| self.expedition(p, l.location_id, TransitKind::Pacification))
                    .flatten(),
                id: l.location_id,
                name: l.name.clone(),
                kind: <&str>::from(&l.kind).into(),
                orbit: l.orbit.ok_or_else(|| {
                    ValidationError::new(
                        "missing_orbits",
                        "The browser frame requires a spatial scenario",
                    )
                })?,
                intel: if owned {
                    "owned"
                } else if surveyed {
                    "surveyed"
                } else {
                    "obscured"
                }
                .into(),
                is_home: l.homeworld_of == Some(id),
                traits: (surveyed || owned).then(|| Traits {
                    yields: l.yields(),
                    richness: {
                        let y = l.yields();
                        <&str>::from(y.common.max(y.rare).max(y.volatiles)).into()
                    },
                    energy_potential: match l.energy_potential {
                        EnergyPotential::Low => "low",
                        EnergyPotential::Moderate => "medium",
                        EnergyPotential::High => "high",
                    }
                    .into(),
                    build_capacity: match l.build_capacity {
                        BuildCapacity::Constrained => "low",
                        BuildCapacity::Standard => "medium",
                        BuildCapacity::Expansive => "high",
                    }
                    .into(),
                    hazard: l.has_environmental_hazard,
                    remnant,
                }),
                connected: owned.then_some(l.economy.connected_to_empire),
                output: owned.then(|| BodyOutput {
                    energy: l.economy.generated_energy,
                    capacity: l.economy.datacenter_capacity,
                    income: (&l.economy.extraction_output).into(),
                }),
                infrastructure: owned.then(|| {
                    infrastructure_family_kinds()
                        .iter()
                        .filter_map(|kind| self.infra(p, l, kind))
                        .collect()
                }),
                survey: (!owned
                    && (!surveyed
                        || war.is_some()
                            && !live
                            && (owner == Some(Owner::Rival) || observed.is_none())))
                .then(|| self.expedition(p, l.location_id, TransitKind::Survey))
                .flatten(),
                claim: (surveyed && !owned && neutral)
                    .then(|| self.expedition(p, l.location_id, TransitKind::Claim))
                    .flatten(),
            });
        }
        bodies.sort_by_key(|b| b.id);
        let transits: Vec<_> = self
            .state()
            .transits
            .iter()
            .filter(|t| {
                (t.salvo.is_some()
                    || t.player_id == id
                    || sensors.as_ref().is_some_and(|s| self.sees_craft(s, t)))
                    && (t.salvo.is_some()
                        || matches!(t.kind, TransitKind::Survey | TransitKind::Claim)
                        || (skirmish.is_some()
                            && matches!(
                                t.kind,
                                TransitKind::Pacification
                                    | TransitKind::Raid
                                    | TransitKind::Assault
                                    | TransitKind::Fleet
                            )))
            })
            .filter_map(|t| {
                Some(Transit {
                    owner_id: t.player_id,
                    strike: t.salvo,
                    forces: t.forces,
                    id: if skirmish.is_some() {
                        *t.contact_ids.get(&id)?
                    } else {
                        t.transit_id
                    },
                    owner: Owner::from_seat(id, t.player_id),
                    kind: if t.salvo.is_some() {
                        "strike"
                    } else if t.kind == TransitKind::Pacification {
                        "pacify"
                    } else {
                        <&str>::from(&t.kind)
                    }
                    .into(),
                    origin: t.origin_id,
                    destination: t.destination_id,
                    depart_tick: t.depart_tick.0,
                    arrive_tick: t.eta_tick.0,
                })
            })
            .collect();
        let run = p.training.as_ref().map(|r| TrainingRun {
            interruption: self.interruption(p),
            kind: run_kind(r.target_tier),
            site: r.ascension_site_location_id,
            target_tier: r.target_tier,
            target_name: tier_name(r.target_tier),
            progress_ticks: r.progress_ticks,
            required_ticks: r.required_ticks,
            required_throughput: r.required_training_throughput,
            stalled: r.stalled,
        });
        let training_option = if run.is_none() && p.model_tier < self.config().balance.final_tier {
            let target = p.model_tier.saturating_add(1);
            let req = self
                .config()
                .balance
                .training(target, p.research.models_level);
            let worlds = self.training_worlds(id);
            let mut blockers = Vec::new();
            if p.collapse == CommandCollapseState::Defeated {
                blockers.push("This sovereign was defeated.".into());
            }
            if self.skirmish_finished() {
                blockers.push("The match has ended".into());
            }
            let available = if self.config().balance.automatic_priority {
                compute.free
            } else {
                training
            };
            if available < req.required_throughput {
                blockers.push(format!(
                    "Needs {} more throughput",
                    req.required_throughput - available
                ));
            }
            if worlds < req.minimum_worlds {
                blockers.push(format!(
                    "Needs {} relay-connected worlds (have {worlds})",
                    req.minimum_worlds
                ));
            }
            if let Some(error) = self.training_home_gate(id, target) {
                blockers.push(error.message);
            }
            if !(self.player_has_research_site(id)
                || target == 5 && self.config().balance.mind.is_some())
            {
                blockers.push("Needs a working nexus and datacenter on one world".into());
            }
            let cost = self.training_cost(target);
            if let Some(error) = economy.connected_stockpiles.shortfall(&cost) {
                blockers.push(error.message);
            }
            let site = (target == 5)
                .then(|| self.select_ascension_site(id))
                .flatten();
            if target == 5 && site.is_none() {
                blockers.push(
                    if self.config().balance.mind.is_some() {
                        "Build and connect an ascension complex on a developed world."
                    } else {
                        "Connect a world with a working command nexus and datacenter."
                    }
                    .into(),
                );
            }
            Some(TrainingOption {
                kind: run_kind(target),
                site,
                cost: (&cost).into(),
                target_tier: target,
                target_name: tier_name(target),
                required_throughput: req.required_throughput,
                available_throughput: available,
                required_ticks: req.required_ticks,
                required_worlds: req.minimum_worlds,
                owned_worlds: worlds,
                enabled: blockers.is_empty(),
                blockers,
            })
        } else {
            None
        };
        let (events, next_event_index) = if skirmish.is_some() {
            let log = self
                .seat_events
                .by_player
                .get(&id)
                .map(Vec::as_slice)
                .unwrap_or_default();
            let mut events = log.get(events_from..).unwrap_or_default().to_vec();
            if self.state().players.len() > 2
                || skirmish.is_some_and(|s| !s.player_names.is_empty())
            {
                for e in &mut events {
                    self.name_event(e);
                }
            }
            (events, log.len())
        } else {
            let events = self
                .player_events_from_index(id, events_from)?
                .iter()
                .filter_map(|e| self.frame_event(id, e.event_index, &e.record))
                .collect();
            (events, self.event_log().len())
        };
        let steps = [
            "survey_a_world",
            "claim_a_world",
            "raise_throughput",
            "start_training",
            "complete_training",
        ];
        let completed = usize::from(p.opening_steps).min(steps.len());
        let mut collapse = Collapse::of(p);
        if let Some(clock) = &mut collapse {
            clock.suggested =
                self.suggested_relocation(p, &bodies, &transits, clock.remaining_ticks);
        }
        let players = self.roster(p, &bodies, collapse.as_ref());
        let leader = players
            .iter()
            .filter(|r| !r.you && !r.defeated)
            .max_by_key(|r| {
                (
                    r.model.tier,
                    r.training
                        .as_ref()
                        .map(|v| (v.target_tier, v.progress_ticks.unwrap_or(0))),
                    std::cmp::Reverse(r.id),
                )
            });
        let rival = leader.map(|r| Rival {
            id: r.id,
            personality: r
                .personality
                .or_else(|| (!skirmish.is_some_and(|s| s.hosted)).then_some(Default::default())),
            collapse: r.collapse.clone(),
            name: r.name.clone(),
            model: self.model(r.model.tier),
            worlds: if players.len() == 2 && !self.private_intel() {
                self.state()
                    .locations
                    .iter()
                    .filter(|l| l.controller == Some(r.id) && l.territory == TerritoryState::Owned)
                    .count()
            } else {
                r.worlds
            },
            home: if players.len() == 2 && !self.private_intel() {
                p.visibility.rival_home
            } else {
                r.home
            },
            training: r.training.clone(),
        });
        let world_counts = |counts: &[usize]| {
            self.state()
                .players
                .iter()
                .zip(counts)
                .map(|(p, &worlds)| WorldCount {
                    id: p.player_id,
                    worlds: if p.collapse == CommandCollapseState::Defeated {
                        0
                    } else {
                        worlds
                    },
                })
                .collect()
        };
        let elimination = players.iter().find(|r| r.you && r.defeated).and_then(|r| {
            Some(Outcome {
                worlds: world_counts(&p.elimination_worlds),
                winner: Owner::Rival,
                winner_id: leader?.id,
                path: "conquest".into(),
                tick: r.defeated_tick?,
            })
        });
        Ok(Frame {
            relocation: p.relocating.and_then(|(destination, end)| {
                Some(Relocation {
                    destination,
                    remaining_ticks: end.0.saturating_sub(self.current_tick().0),
                    required_ticks: self.config().balance.war()?.relocate_ticks,
                })
            }),
            you: id,
            players,
            exchange: self.exchange_offers(p),
            incidents: self.incidents(id),
            collapse,
            path: self.tier_path(p),
            tick: self.current_tick().0,
            seed: self.scenario().seed.0,
            agents: self.agent_catalog(p),
            research: self.research_catalog(p),
            model: self.model(p.model_tier),
            stockpiles: (&economy.connected_stockpiles).into(),
            income: (&income).into(),
            compute,
            training: run,
            training_option,
            transits,
            events,
            next_event_index,
            r#match: Match {
                strikes,
                players: self.state().players.len(),
                mode: if self.config().balance.is_full_match() {
                    MatchMode::Full
                } else if skirmish.is_some() {
                    MatchMode::Skirmish
                } else {
                    MatchMode::Opening
                },
                winning_tier: if skirmish.is_some() {
                    self.config().balance.final_tier
                } else {
                    2
                },
                outcome: match self.state().victory {
                    VictoryState::Won { winner } if skirmish.is_some() => Some(Outcome {
                        worlds: world_counts(&self.held_world_counts()),
                        winner_id: winner,
                        winner: Owner::from_seat(id, winner),
                        path: self.victory_path().unwrap_or("model").into(),
                        tick: self.current_tick().0,
                    }),
                    _ => elimination,
                },
            },
            rival,
            bodies,
            opening: skirmish.is_none().then(|| Opening {
                current: steps.get(completed).map(|s| s.to_string()),
                completed: steps[..completed].iter().map(|s| s.to_string()).collect(),
                finished: p.model_tier >= 2,
            }),
        })
    }

    fn suggested_relocation(
        &self,
        player: &PlayerState,
        bodies: &[Body],
        transits: &[Transit],
        remaining: u64,
    ) -> Option<u32> {
        let fallen = player.capital.or_else(|| {
            self.event_log()
                .iter()
                .rev()
                .find_map(|e| match e.kind {
                    EventKind::War {
                        action: WarEvent::CapitalLost,
                        body,
                        ..
                    } if e.player_id == Some(player.player_id) => Some(body),
                    _ => None,
                })
                .or_else(|| {
                    self.state()
                        .locations
                        .iter()
                        .find(|l| l.homeworld_of == Some(player.player_id))
                        .map(|l| l.location_id)
                })
        });
        // Use the owner's intel. A hostile fleet's known destination is a threat
        // even before it arrives, as are stationed forces and hostile sieges.
        let threats: Vec<_> = bodies
            .iter()
            .filter(|b| {
                b.owner == Some(Owner::Rival)
                    && b.forces.is_some_and(|f| f.ships > 0 || f.troops > 0)
                    || b.contest
                        .as_ref()
                        .is_some_and(|c| c.attacker == Owner::Rival)
            })
            .filter_map(|b| self.position_at(b.id, self.current_tick().0))
            .chain(
                transits
                    .iter()
                    .filter(|t| {
                        t.owner == Owner::Rival
                            && matches!(t.kind.as_str(), "fleet" | "raid" | "assault")
                    })
                    .flat_map(|t| {
                        [
                            self.craft_position(
                                t.origin,
                                t.destination,
                                t.depart_tick,
                                t.arrive_tick,
                            ),
                            self.position_at(t.destination, self.current_tick().0),
                        ]
                        .into_iter()
                        .flatten()
                    }),
            )
            .collect();
        bodies
            .iter()
            .filter(|b| {
                b.relocate
                    .as_ref()
                    .is_some_and(|o| o.enabled && u64::from(o.ticks) <= remaining)
            })
            .max_by_key(|b| {
                let position = self.position_at(b.id, self.current_tick().0);
                let distance = position
                    .and_then(|p| threats.iter().map(|&t| orbit::distance(p, t)).min())
                    .unwrap_or(u32::MAX);
                let levels: u32 = b
                    .infrastructure
                    .iter()
                    .flatten()
                    .map(|i| u32::from(i.level))
                    .sum();
                (
                    b.orbit.parent.is_none() || b.orbit.parent != fallen,
                    distance,
                    levels,
                    std::cmp::Reverse(b.id),
                )
            })
            .map(|b| b.id)
    }

    fn player_name(&self, id: PlayerId) -> String {
        if self.is_solo_match() {
            return "You".into();
        }
        self.config()
            .balance
            .skirmish
            .as_ref()
            .and_then(|s| s.player_names.get(&id))
            .cloned()
            .unwrap_or_else(|| format!("Sovereign {}", id.0))
    }

    // Seat logs (including older saves) retain the original duel copy. Apply the
    // roster when returning a frame so even contacts logged before a join use
    // the current name. Only replace the subject of a known event sentence.
    fn name_event(&self, e: &mut GameEvent) {
        let Some(actor) = e.actor_id else { return };
        let name = || self.player_name(actor);
        if e.kind == "player_defeated" {
            e.text = format!("{} was defeated.", name());
            return;
        }
        if self.state().players.len() <= 2 {
            return;
        }
        match e.kind.as_str() {
            "rival_sighted" | "rival_fleet_sighted" | "rival_incoming" => {
                if let Some(rest) = e.text.strip_prefix("Rival ") {
                    e.text = format!("{}'s {rest}", name());
                } else if let Some(rest) = e.text.strip_prefix("Incoming rival ") {
                    e.text = format!("{}'s incoming {rest}", name());
                }
            }
            "rival_training_started"
            | "rival_training_stalled"
            | "rival_training_completed"
            | "rival_collapse_started"
            | "rival_claimed"
            | "relay_cut"
            | "world_lost"
            | "match_lost" => {
                if let Some(rest) = e.text.strip_prefix("The rival") {
                    e.text = format!("{}{rest}", name());
                }
            }
            "raid_repelled" | "assault_repelled" => {
                if let Some((garrison, action)) = e.text.rsplit_once(" repelled the rival ") {
                    e.text = format!("{garrison} repelled {}'s {action}", name());
                }
            }
            "foreign_world_captured" => {
                if let (Some(world), Some(owner)) = (
                    e.body.and_then(|id| self.location_state(id).ok()),
                    e.target_id,
                ) {
                    e.text = format!(
                        "{} captured {} from {}.",
                        name(),
                        world.name,
                        self.player_name(owner)
                    );
                }
            }
            "match_won" if e.text == "You captured the rival homeworld command nexus" => {
                if let Some(defender) = self.event_log().iter().rev().find_map(|r| match r.kind {
                    EventKind::LocationCaptured {
                        defender_id,
                        attacker_id,
                        ..
                    } if attacker_id == actor && r.tick_id.0 == e.tick => Some(defender_id),
                    _ => None,
                }) {
                    e.text = format!(
                        "You captured {}'s homeworld command nexus",
                        self.player_name(defender)
                    );
                }
            }
            _ => {}
        }
    }

    fn roster(
        &self,
        viewer: &PlayerState,
        bodies: &[Body],
        own_collapse: Option<&Collapse>,
    ) -> Vec<Player> {
        let bots = self.config().balance.skirmish.as_ref();
        let mut opponent_colour = 0;
        let mut players = Vec::with_capacity(self.state().players.len());
        for seat in &self.state().players {
            let id = seat.player_id;
            let you = id == viewer.player_id;
            let defeated = seat.collapse == CommandCollapseState::Defeated;
            let colour = if you {
                0
            } else {
                opponent_colour += 1;
                opponent_colour
            };
            let home = if you {
                seat.capital
                    .filter(|id| {
                        bodies
                            .iter()
                            .any(|b| b.id == *id && b.owner_id == Some(seat.player_id))
                    })
                    .or_else(|| {
                        bodies
                            .iter()
                            .find(|b| b.is_home && bots.is_none())
                            .map(|b| b.id)
                    })
            } else if defeated {
                None
            } else {
                bodies
                    .iter()
                    .find(|b| b.owner_id == Some(id) && b.is_capital)
                    .map(|b| b.id)
                    .or_else(|| {
                        (!self.private_intel()
                            && self.state().players.len() == 2
                            && seat.collapse == CommandCollapseState::Stable)
                            .then_some(viewer.visibility.rival_home)
                            .flatten()
                    })
            };
            let training = seat.training.as_ref().filter(|_| !you).map(|run| {
                let details = self.knows_capital(viewer.player_id, Some(id))
                    || run.target_tier == self.config().balance.final_tier;
                RivalTraining {
                    kind: run_kind(run.target_tier),
                    site: run.ascension_site_location_id,
                    interruption: details.then(|| self.interruption(seat)).flatten(),
                    target_tier: run.target_tier,
                    target_name: tier_name(run.target_tier),
                    progress_ticks: details.then_some(run.progress_ticks),
                    required_ticks: details.then_some(run.required_ticks),
                    stalled: details.then_some(run.stalled),
                }
            });
            let defeated_tick = if defeated {
                self.event_log().iter().rev().find_map(|e| {
                    matches!(e.kind,EventKind::PlayerDefeated{player_id,..} if player_id==id)
                        .then_some(e.tick_id.0)
                })
            } else {
                None
            };
            let personality = bots.filter(|s| s.bot_players.contains(&id)).map(|s| {
                match s.personalities.get(&id).copied().unwrap_or_default() {
                    crate::config::Personality::Easy => crate::config::Personality::Easy,
                    crate::config::Personality::Aggressor => crate::config::Personality::Aggressor,
                    // The optional headless research policies are variants of Standard.
                    _ => crate::config::Personality::Standard,
                }
            });
            players.push(Player {
                id,
                you,
                colour,
                home,
                training,
                defeated,
                defeated_tick,
                personality,
                name: self.player_name(id),
                model: PublicModel {
                    tier: seat.model_tier,
                    name: tier_name(seat.model_tier),
                },
                worlds: bodies.iter().filter(|b| b.owner_id == Some(id)).count(),
                collapse: if you {
                    own_collapse.cloned()
                } else {
                    Collapse::of(seat)
                },
            });
        }
        players
    }

    fn infra(
        &self,
        p: &PlayerState,
        l: &LocationState,
        kind: &InfrastructureKind,
    ) -> Option<Infra> {
        let family = l.infrastructure.iter().find(|s| &s.kind == kind);
        let level = family.map_or(0, |s| s.tier);
        let balance = &self.config().balance;
        let max_level = balance.level_cap(&l.kind, kind);
        let offered = max_level > 0
            && balance.buildable.as_ref().map_or_else(
                || buildable_infrastructure_kinds().contains(kind) || level > 0,
                |kinds| kinds.contains(kind),
            );
        // A role restriction is part of the world's description. Keep a
        // zero-cap row so the browser can show why there is no upgrade.
        let forbidden = balance
            .world_roles
            .get(&l.kind)
            .is_some_and(|r| r.forbidden.contains(kind));
        if level == 0 && !offered && !forbidden {
            return None;
        }
        let bonus = if l.economy.connected_to_empire {
            p.agent_bonus(
                balance.mind.as_ref(),
                crate::mind::AgentKind::EconomicOptimizer,
            )
        } else {
            0
        };
        let estimate = |ticks| crate::mind::construction_ticks(self.current_tick().0, ticks, bonus);
        let project = l
            .infrastructure_projects
            .iter()
            .find(|s| s.kind.infrastructure_kind() == kind)
            .map(|s| Project {
                kind: match s.kind {
                    InfrastructureProjectKind::Development { .. } => "upgrade",
                    InfrastructureProjectKind::Repair { .. } => "repair",
                    InfrastructureProjectKind::Recycle { .. } => "recycle",
                }
                .into(),
                remaining_ticks: if s.started_at.is_some() {
                    estimate(s.remaining_ticks)
                } else {
                    s.remaining_ticks
                },
                total_ticks: s.started_at.map_or(s.total_ticks, |start| {
                    self.current_tick().0.saturating_sub(start.0) as u32
                        + estimate(s.remaining_ticks)
                }),
            });
        let option = |preview: ProjectPreview, cut_repair: bool| {
            let available =
                if cut_repair && balance.friction.is_none() || l.economy.connected_to_empire {
                    &p.economy.connected_stockpiles
                } else {
                    &l.stockpiles
                };
            let reason = if self.skirmish_finished() {
                Some("The match has ended".into())
            } else if project.is_some() && (!cut_repair || l.recycling(kind)) {
                Some("Work is already underway on this family".into())
            } else {
                available.shortfall(&preview.cost).map(|e| e.message)
            };
            ProjectOption {
                cost: (&preview.cost).into(),
                ticks: preview.duration_ticks,
                enabled: reason.is_none(),
                reason,
            }
        };
        let upgrade = (offered && level < max_level).then(|| {
            let mut upgrade = option(
                balance.construction(
                    kind,
                    l.build_capacity.clone(),
                    l.has_environmental_hazard,
                    p.research.industry_level,
                    level + 1,
                ),
                false,
            );
            upgrade.ticks = estimate(upgrade.ticks);
            if !self.skirmish_finished()
                && let Some(error) = self
                    .datacenter_gate(p.model_tier, kind, level + 1)
                    .or_else(|| self.complex_gate(p.model_tier, l, kind))
                    .or_else(|| self.war_gate(p.model_tier, l, kind))
            {
                upgrade.enabled = false;
                upgrade.reason = Some(error.message);
            }
            upgrade
        });
        let cut_repair = balance
            .conflict()
            .filter(|_| *kind == InfrastructureKind::RelayUplink && l.relay_restore_at.is_some());
        let repair = if let Some(c) = cut_repair {
            Some(option(
                ProjectPreview {
                    cost: c.restore_cost.clone(),
                    duration_ticks: 0,
                },
                true,
            ))
        } else {
            family
                .filter(|s| s.condition != InfrastructureCondition::Operational)
                .map(|s| {
                    option(
                        balance.repair(
                            kind,
                            &s.condition,
                            l.build_capacity.clone(),
                            l.has_environmental_hazard,
                            p.research.industry_level,
                        ),
                        false,
                    )
                })
        };
        let outage_ticks = l
            .friction
            .outage
            .as_ref()
            .filter(|(family, _)| family == kind)
            .map(|(_, ticks)| *ticks);
        Some(Infra {
            recycle: self.recycle_option(p, l, kind),
            outage_ticks,
            orbital: kind.orbital(),
            description: if outage_ticks.is_some() {
                Some("The incident took this installation temporarily offline.".into())
            } else {
                self.installation_description(kind)
            },
            kind: <&str>::from(kind).into(),
            level,
            max_level,
            condition: if cut_repair.is_some() || l.friction.outage(kind) {
                Some("offline".into())
            } else {
                family.map(|s| <&str>::from(&s.condition).into())
            },
            effect: effect(l, kind, level, max_level, balance, self.current_tick().0, p),
            upgrade,
            repair,
            project,
        })
    }
    pub(crate) fn refresh_frame_events(&mut self) {
        if self.config().balance.skirmish.is_none() {
            return;
        }
        for index in self.seat_events.scanned..self.event_log().len() {
            for seat in 0..self.state().players.len() {
                let id = self.state().players[seat].player_id;
                let record = &self.event_log()[index];
                let mut public = matches!(
                    record.kind,
                    EventKind::War {
                        strike: Some(_),
                        ..
                    } | EventKind::PlayerDefeated { .. }
                        | EventKind::CommandCollapseStarted { .. }
                        | EventKind::CommandCollapseRecovered { .. }
                        | EventKind::TrainingRunStarted { .. }
                        | EventKind::AscensionStarted { .. }
                        | EventKind::AscensionResumed { .. }
                        | EventKind::AscensionInterrupted { .. }
                        | EventKind::TrainingRunCompleted { .. }
                        | EventKind::TrainingStalled
                        | EventKind::VictoryDeclared { .. }
                        | EventKind::War {
                            action: WarEvent::StrikeLaunched,
                            ..
                        }
                        | EventKind::RelayCut { .. }
                        | EventKind::RelayRestored { .. }
                        | EventKind::RaidRepelled { .. }
                        | EventKind::AssaultRepelled { .. }
                        | EventKind::LocationCaptured { .. }
                );
                if self.private_intel() && record.player_id != Some(id) {
                    let seen = |body| {
                        self.sensors(id)
                            .is_some_and(|range| self.sees_body(&range, body))
                    };
                    public = match record.kind {
                        EventKind::LocationCaptured {
                            location_id,
                            defender_id,
                            ..
                        } => defender_id == id || seen(location_id),
                        EventKind::War {
                            action: WarEvent::CapitalLost,
                            ..
                        } => true,
                        EventKind::War {
                            action:
                                WarEvent::OrbitWon
                                | WarEvent::OrbitLost
                                | WarEvent::BlockadeStarted
                                | WarEvent::BlockadeLifted
                                | WarEvent::BlockadeWithdrawn
                                | WarEvent::LandingWon
                                | WarEvent::LandingLost
                                | WarEvent::OccupationStarted
                                | WarEvent::OccupationBroken
                                | WarEvent::OccupationWithdrawn,
                            body,
                            ..
                        } => seen(body),
                        EventKind::RelayCut { location_id, .. }
                        | EventKind::RaidRepelled { location_id }
                        | EventKind::RelayRestored { location_id } => {
                            self.location_state(location_id)
                                .is_ok_and(|l| l.controller == Some(id))
                                || seen(location_id)
                        }

                        EventKind::TrainingStalled => {
                            self.knows_capital(id, record.player_id)
                                || record
                                    .player_id
                                    .and_then(|p| self.player_state(p).ok()?.training.as_ref())
                                    .is_some_and(|r| {
                                        r.target_tier == self.config().balance.final_tier
                                    })
                        }
                        _ => public,
                    };
                }
                // Earlier snapshots didn't stamp an owner on wear or completion.
                let owner = record.player_id.or_else(|| match record.kind {
                    EventKind::InfrastructureConditionChanged { location_id, .. }
                    | EventKind::InfrastructureRepairCompleted { location_id, .. }
                    | EventKind::InfrastructureDevelopmentCompleted { location_id, .. } => {
                        self.location_state(location_id).ok()?.controller
                    }
                    _ => None,
                });
                if !public
                    && owner != Some(id)
                    && !matches!(record.kind,EventKind::War{other:Some(other),action,..} if other==id && !matches!(action,WarEvent::AttackLaunched|WarEvent::FleetLaunched))
                {
                    continue;
                }
                if let Some(mut event) = self.frame_event(id, 0, record) {
                    if matches!(
                        record.kind,
                        EventKind::War {
                            action: WarEvent::AttackLaunched | WarEvent::FleetLaunched,
                            ..
                        } | EventKind::TransitDispatched { .. }
                    ) {
                        event.transit = self
                            .state()
                            .transits
                            .iter()
                            .filter(|t| {
                                Some(t.player_id) == record.player_id
                                    && event.body == Some(t.destination_id)
                                    && t.depart_tick >= record.tick_id
                            })
                            .max_by_key(|t| t.transit_id)
                            .and_then(|t| t.contact_ids.get(&id))
                            .copied();
                    }
                    if self.private_intel() && owner != Some(id) {
                        self.seat_events
                            .witnessed
                            .entry(id)
                            .or_default()
                            .push(index);
                    }
                    if let Some(contact) = self.arrival_contact(index, seat) {
                        event.transit = Some(contact);
                    }
                    let events = self.seat_events.by_player.entry(id).or_default();
                    event.index = events.len();
                    events.push(event);
                }
            }
        }
        self.seat_events.scanned = self.event_log().len();
        self.seat_events.arrivals.clear();
    }

    pub(crate) fn knows_capital(&self, viewer: PlayerId, player: Option<PlayerId>) -> bool {
        if self
            .config()
            .balance
            .skirmish
            .as_ref()
            .is_some_and(|s| s.hosted)
        {
            return player.is_some_and(|owner| {
                self.player_state(viewer).is_ok_and(|v| {
                    v.visibility.surveys.iter().any(|(body, intel)| {
                        intel.capital
                            && intel.owner == Some(owner)
                            && v.visibility.surveyed_location_ids.contains(body)
                    })
                })
            });
        }
        player
            .and_then(|p| self.player_state(p).ok()?.capital)
            .is_some_and(|home| {
                self.player_state(viewer)
                    .is_ok_and(|v| v.visibility.surveyed_location_ids.contains(&home))
            })
    }

    fn frame_event(
        &self,
        viewer: PlayerId,
        index: usize,
        record: &EventRecord,
    ) -> Option<GameEvent> {
        use EventKind::*;
        let mut body = None;
        let mut infra = None;
        let mut world = |id: u32| {
            body = Some(id);
            self.location_state(id)
                .map(|l| l.name.clone())
                .unwrap_or_else(|_| format!("World {id}"))
        };
        let mut family = |kind: &InfrastructureKind| {
            let name = <&str>::from(kind);
            infra = Some(name.into());
            name.replace('_', " ")
        };
        let skirmish = self.config().balance.skirmish.is_some();
        let mut actor =
            skirmish.then(|| Owner::from_seat(viewer, record.player_id.unwrap_or(viewer)));
        let rival = actor == Some(Owner::Rival);
        let (kind, tone, text) = match &record.kind {
            PlayerDefeated { player_id, .. } => (
                "player_defeated",
                "warn",
                format!("Sovereign {} was defeated.", player_id.0),
            ),
            War {
                action: WarEvent::CapitalLost,
                body: b,
                other,
                ..
            } if rival && *other != Some(viewer) => (
                "foreign_capital_fell",
                "warn",
                format!("The capital on {} fell.", world(*b)),
            ),
            War {
                action,
                body: b,
                text,
                ..
            } => {
                let name = world(*b);
                (
                    if rival && *action == WarEvent::StrikeLaunched {
                        "rival_strike_launched"
                    } else {
                        <&str>::from(action)
                    },
                    "info",
                    format!("{name}. {text}"),
                )
            }
            CraftSighted {
                kind,
                destination,
                incoming,
                ..
            } => {
                actor = Some(Owner::Rival);
                let name = <&str>::from(kind);
                if *incoming {
                    (
                        "rival_incoming",
                        "warn",
                        format!("Rival {name} approaching {}.", world(*destination)),
                    )
                } else {
                    (
                        if *kind == TransitKind::Fleet {
                            "rival_fleet_sighted"
                        } else {
                            "rival_sighted"
                        },
                        "info",
                        format!("Rival {name} sighted."),
                    )
                }
            }
            CommandCollapseStarted { .. } => (
                if rival {
                    "rival_collapse_started"
                } else {
                    "collapse_started"
                },
                "warn",
                if rival {
                    "The rival must retake its capital or relocate before command collapses.".into()
                } else {
                    "Your capital fell. Retake it or relocate before command collapses.".into()
                },
            ),
            CommandCollapseRecovered { .. } => (
                if rival {
                    "rival_collapse_averted"
                } else {
                    "collapse_averted"
                },
                "good",
                "Sovereign command restored.".into(),
            ),
            AgentDeployed { agent } => (
                "agent_deployed",
                "good",
                format!("{} deployed.", agent.name()),
            ),
            AgentRetired { agent } => (
                "agent_retired",
                "info",
                format!("{} retired. Its compute is free.", agent.name()),
            ),
            AgentSuspended { agent } => (
                "agent_suspended",
                "warn",
                format!(
                    "{} suspended until more compute is available.",
                    agent.name()
                ),
            ),
            AgentResumed { agent } => (
                "agent_resumed",
                "good",
                format!("{} is running again.", agent.name()),
            ),
            AgentActed {
                agent,
                location_id,
                action,
            } => (
                "agent_acted",
                "info",
                format!("{} {action} at {}.", agent.name(), world(*location_id)),
            ),
            ResearchPaused => (
                "research_paused",
                "warn",
                "Research paused until its site and compute are available.".into(),
            ),
            ResearchResumed => ("research_resumed", "good", "Research resumed.".into()),
            ResearchCancelled => (
                "research_cancelled",
                "info",
                "Research abandoned. Progress and setup materials are lost.".into(),
            ),
            TrainingCancelled => (
                "training_cancelled",
                "info",
                "Run abandoned. Progress and setup materials are lost.".into(),
            ),
            ResearchProjectStarted {
                branch: ResearchBranch::Technology(t),
                target_level,
                ..
            } => (
                "research_started",
                "info",
                format!("{} level {target_level} research began.", t.name()),
            ),
            ResearchProjectCompleted {
                branch: ResearchBranch::Technology(t),
                achieved_level,
            } => (
                "research_completed",
                "good",
                format!("{} level {achieved_level} is now in effect.", t.name()),
            ),
            AscensionStarted { location_id, .. } if self.is_solo_match() => (
                "ascension_started",
                "good",
                format!("Ascension began on {}.", world(*location_id)),
            ),
            AscensionStarted { location_id, .. } => (
                if rival {
                    "rival_ascension_started"
                } else {
                    "ascension_started"
                },
                "warn",
                format!(
                    "Ascension began on {}. The relay is exposed to strength {} raids until the first successful cut.",
                    world(*location_id),
                    self.config()
                        .balance
                        .mind
                        .as_ref()
                        .map_or(0, |m| m.ascension_raid_strength)
                ),
            ),
            AscensionInterrupted {
                location_id,
                reason,
                ..
            } => (
                if rival {
                    "rival_ascension_interrupted"
                } else {
                    "ascension_interrupted"
                },
                "warn",
                format!("Ascension interrupted on {}. {reason}", world(*location_id)),
            ),
            AscensionResumed { location_id } => (
                "ascension_resumed",
                "good",
                format!("Ascension resumed on {}.", world(*location_id)),
            ),
            TrainingRunStarted { target_tier: 5, .. } => return None,
            TrainingRelayLocated { location_id } => {
                actor = Some(Owner::Rival);
                infra = Some("relay_uplink".into());
                let strength = self.config().balance.conflict()?.raid_strength;
                (
                    "training_relay_located",
                    "info",
                    format!(
                        "{} supplies the most compute of the surveyed colonies vulnerable to your raid (strength {strength}).",
                        world(*location_id)
                    ),
                )
            }
            RivalSighted { location_id, .. } => {
                actor = Some(Owner::Rival);
                (
                    "rival_sighted",
                    "info",
                    location_id
                        .map(|id| format!("Rival colony sighted on {}", world(id)))
                        .unwrap_or_else(|| "Rival expedition sighted".into()),
                )
            }
            RivalClaimed { location_id } => {
                actor = Some(Owner::Rival);
                (
                    "rival_claimed",
                    "warn",
                    format!("The rival claimed {}", world(*location_id)),
                )
            }
            TrainingRunStarted { target_tier, .. } if rival => (
                "rival_training_started",
                "warn",
                format!("The rival started training for {}", tier_name(*target_tier)),
            ),
            TrainingStalled if rival => (
                "rival_training_stalled",
                "info",
                "The rival's training has stalled".into(),
            ),
            TrainingRunCompleted { achieved_tier } if rival => (
                "rival_training_completed",
                "warn",
                format!("The rival reached {}", tier_name(*achieved_tier)),
            ),
            RivalIncoming {
                location_id,
                kind,
                strength,
                defence,
                ..
            } => {
                actor = Some(Owner::Rival);
                (
                    "rival_incoming",
                    "warn",
                    format!(
                        "Incoming rival {} at {} (strength {strength}, your defence {defence})",
                        <&str>::from(kind),
                        world(*location_id)
                    ),
                )
            }
            TransitDispatched {
                destination_id,
                kind: k @ (TransitKind::Raid | TransitKind::Assault),
                ..
            } => (
                if *k == TransitKind::Raid {
                    "raid_launched"
                } else {
                    "assault_launched"
                },
                "info",
                format!(
                    "Your {} launched toward {}",
                    <&str>::from(k),
                    world(*destination_id)
                ),
            ),
            TransitArrived {
                destination_id,
                kind: k @ (TransitKind::Raid | TransitKind::Assault),
                ..
            } => (
                if *k == TransitKind::Raid {
                    "raid_arrived"
                } else {
                    "assault_arrived"
                },
                "info",
                format!(
                    "Your {} arrived at {}",
                    <&str>::from(k),
                    world(*destination_id)
                ),
            ),
            RaidRepelled { location_id } | AssaultRepelled { location_id, .. } => {
                let raid = matches!(record.kind, RaidRepelled { .. });
                let action = if raid { "raid" } else { "assault" };
                let name = world(*location_id);
                (
                    if raid {
                        "raid_repelled"
                    } else {
                        "assault_repelled"
                    },
                    if rival { "good" } else { "bad" },
                    if rival {
                        format!("Your garrison on {name} repelled the rival {action}")
                    } else {
                        format!("The defenders on {name} repelled your {action}")
                    },
                )
            }
            RelayCut { location_id, .. } => {
                let name = world(*location_id);
                (
                    "relay_cut",
                    if rival { "bad" } else { "good" },
                    if rival {
                        format!("The rival cut your relay on {name}")
                    } else {
                        format!("Your raid cut the relay on {name}")
                    },
                )
            }
            RelayRestored { location_id } => (
                "relay_restored",
                if rival { "warn" } else { "good" },
                format!("{} is back on the relay network", world(*location_id)),
            ),
            LocationCaptured {
                location_id,
                attacker_id,
                defender_id,
                ..
            } if skirmish && *attacker_id != viewer && *defender_id != viewer => (
                "foreign_world_captured",
                "info",
                format!(
                    "Sovereign {} captured {} from Sovereign {}.",
                    attacker_id.0,
                    world(*location_id),
                    defender_id.0
                ),
            ),
            LocationCaptured { location_id, .. } if skirmish => {
                let name = world(*location_id);
                if rival {
                    ("world_lost", "bad", format!("The rival captured {name}"))
                } else {
                    ("world_captured", "good", format!("You captured {name}"))
                }
            }
            VictoryDeclared { winner, reason } if skirmish && reason == "command_collapse" => (
                if *winner == viewer {
                    "match_won"
                } else {
                    "match_lost"
                },
                "warn",
                "Sovereign command fell. The match ended by conquest.".into(),
            ),
            VictoryDeclared { winner, reason } if skirmish && reason == "homeworld_captured" => {
                if *winner == viewer {
                    (
                        "match_won",
                        "good",
                        "You captured the rival homeworld command nexus".into(),
                    )
                } else {
                    (
                        "match_lost",
                        "bad",
                        "The rival captured your homeworld command nexus".into(),
                    )
                }
            }
            VictoryDeclared { winner, .. } if skirmish => {
                actor = Some(Owner::from_seat(viewer, *winner));
                if *winner == viewer {
                    (
                        "match_won",
                        "good",
                        format!(
                            "Your model reached {}{}",
                            tier_name(self.config().balance.final_tier),
                            if self.is_solo_match() { "" } else { " first" }
                        ),
                    )
                } else {
                    (
                        "match_lost",
                        "bad",
                        format!(
                            "The rival reached {} first",
                            tier_name(self.config().balance.final_tier)
                        ),
                    )
                }
            }
            TransitDispatched {
                destination_id,
                kind: TransitKind::Pacification,
                ..
            } => (
                "pacify_launched",
                "info",
                format!("Pacification force launched to {}", world(*destination_id)),
            ),
            TransitArrived {
                destination_id,
                kind: TransitKind::Pacification,
                ..
            } => (
                "pacify_arrived",
                "info",
                format!("Pacification force arrived at {}", world(*destination_id)),
            ),

            TransitDispatched {
                destination_id,
                kind: TransitKind::Survey,
                ..
            } => (
                "survey_launched",
                "info",
                format!("Survey probe launched to {}", world(*destination_id)),
            ),
            TransitDispatched {
                destination_id,
                kind: TransitKind::Claim,
                ..
            } => (
                "claim_launched",
                "info",
                format!("Colony package launched to {}", world(*destination_id)),
            ),
            LocationSurveyed { location_id } => (
                "survey_arrived",
                "good",
                format!("Survey of {} complete", world(*location_id)),
            ),
            LocationClaimed { location_id, .. } => (
                "claim_arrived",
                "good",
                format!("{} joined the relay network", world(*location_id)),
            ),
            ClaimFailed {
                location_id,
                reason,
            } => (
                "claim_failed",
                "bad",
                format!("Claim at {} failed: {reason}", world(*location_id)),
            ),
            MiningChanged {
                location_id,
                material,
            } => (
                "mining_changed",
                "info",
                format!(
                    "{} now mines {}.",
                    world(*location_id),
                    <&str>::from(*material)
                ),
            ),
            RecycleStarted { location_id, kind } => (
                "project_started",
                "info",
                format!(
                    "{} began recycling its {}.",
                    world(*location_id),
                    family(kind)
                ),
            ),
            InfraRecycled {
                location_id,
                kind,
                refund,
            } => (
                "infra_recycled",
                "good",
                format!(
                    "{} recycled its {} and recovered {} common, {} volatiles and {} rare.",
                    world(*location_id),
                    family(kind),
                    refund.common_materials,
                    refund.volatiles,
                    refund.rare_materials
                ),
            ),
            InfrastructureDevelopmentQueued {
                location_id,
                kind,
                target_level,
                ..
            } => (
                "project_started",
                "info",
                format!(
                    "{} started level {target_level} {}",
                    world(*location_id),
                    family(kind)
                ),
            ),
            InfrastructureRepairQueued {
                location_id, kind, ..
            } => (
                "project_started",
                "info",
                format!(
                    "{} started repairing its {}",
                    world(*location_id),
                    family(kind)
                ),
            ),
            InfrastructureDevelopmentCompleted {
                location_id,
                kind,
                achieved_level,
            } => (
                "project_completed",
                "good",
                format!(
                    "{} completed level {achieved_level} {}",
                    world(*location_id),
                    family(kind)
                ),
            ),
            InfrastructureRepairCompleted { location_id, kind } => (
                "project_completed",
                "good",
                format!("{} repaired its {}", world(*location_id), family(kind)),
            ),
            InfrastructureConditionChanged {
                location_id,
                kind,
                condition,
            } => (
                "condition_changed",
                if *condition == InfrastructureCondition::Offline {
                    "bad"
                } else {
                    "warn"
                },
                format!(
                    "{} {} is {}",
                    world(*location_id),
                    family(kind),
                    <&str>::from(condition)
                ),
            ),
            TrainingRunStarted { target_tier, .. } => (
                "training_started",
                "info",
                format!("Training for {} began", tier_name(*target_tier)),
            ),
            TrainingStalled => (
                "training_stalled",
                "warn",
                "Training paused until compute and connected worlds recover".into(),
            ),
            TrainingResumed => ("training_resumed", "good", "Training resumed".into()),
            TrainingRunCompleted { achieved_tier } => (
                "training_completed",
                "good",
                format!(
                    "The model reached tier {achieved_tier} {}",
                    tier_name(*achieved_tier)
                ),
            ),
            _ => return None,
        };
        let target_id = match record.kind {
            PlayerDefeated { captor, .. } => captor,
            CraftSighted { incoming: true, .. } => Some(viewer),
            War { other, .. } => other.filter(|t| Some(*t) != record.player_id),
            LocationCaptured { defender_id, .. } | AssaultRepelled { defender_id, .. } => {
                Some(defender_id)
            }
            RelayCut { location_id, .. } | RaidRepelled { location_id } => {
                self.location_state(location_id).ok()?.controller
            }
            _ => None,
        };
        let actor_id = actor.and_then(|relative| match relative {
            Owner::You => Some(viewer),
            Owner::Rival if record.player_id != Some(viewer) => record.player_id,
            Owner::Rival => match record.kind {
                CraftSighted { source, .. }
                | RivalIncoming { source, .. }
                | RivalSighted {
                    source: source @ Some(_),
                    ..
                } => source,
                TrainingRelayLocated { location_id } if self.private_intel() => {
                    self.player_state(viewer)
                        .ok()?
                        .visibility
                        .surveys
                        .get(&location_id)?
                        .owner
                }
                RivalClaimed { .. } | RivalSighted { .. } | TrainingRelayLocated { .. } => {
                    body.and_then(|n| self.location_state(n).ok()?.controller)
                }
                _ => None,
            }
            .or_else(|| {
                (self.state().players.len() == 2).then(|| {
                    self.state()
                        .players
                        .iter()
                        .find(|p| p.player_id != viewer)
                        .unwrap()
                        .player_id
                })
            }),
        });
        let (actor_id, target_id) = if matches!(
            record.kind,
            War {
                action: WarEvent::CapitalLost,
                ..
            }
        ) {
            (target_id, actor_id)
        } else {
            (actor_id, target_id)
        };
        let actor = actor_id.map(|id| Owner::from_seat(viewer, id));
        let favours_actor = match kind {
            "orbit_won"
            | "landing_won"
            | "blockade_started"
            | "occupation_started"
            | "occupation_broken"
            | "capital_lost"
            | "foreign_capital_fell"
            | "capital_relocated"
            | "relay_cut"
            | "strike_landed"
            | "world_destroyed"
            | "world_crippled"
            | "collapse_averted"
            | "rival_collapse_averted" => Some(true),
            "orbit_lost"
            | "landing_lost"
            | "siege_withdrawn"
            | "raid_repelled"
            | "assault_repelled"
            | "strike_intercepted"
            | "collapse_started"
            | "rival_collapse_started"
            | "player_defeated" => Some(false),
            "blockade_lifted" => Some(!matches!(
                &record.kind,
                War {
                    action: WarEvent::BlockadeWithdrawn,
                    ..
                }
            )),
            "rival_incoming" | "rival_strike_launched" if target_id == Some(viewer) => Some(true),
            "unit_built" | "world_reconnected" | "local_stock_delivered" | "relay_restored" => {
                Some(true)
            }
            "world_disconnected" | "incident_opened" => Some(false),
            _ => None,
        };
        let tone = match (
            favours_actor,
            actor_id == Some(viewer),
            target_id == Some(viewer),
        ) {
            (Some(true), true, _) | (Some(false), _, true) => "good",
            (Some(false), true, _) | (Some(true), _, true) => "bad",
            (Some(_), _, _) => "info",
            _ if kind == "match_won" => "good",
            _ if kind == "match_lost" => "bad",
            _ => tone,
        };
        let foreign_relay = target_id.is_some_and(|p| p != viewer) && rival;
        let text = if foreign_relay && kind == "relay_cut" {
            format!(
                "A raid cut the relay on {}.",
                self.location_state(body?).ok()?.name
            )
        } else if foreign_relay && kind == "raid_repelled" {
            format!(
                "The defenders on {} repelled a raid.",
                self.location_state(body?).ok()?.name
            )
        } else {
            text
        };
        Some(GameEvent {
            data: match &record.kind {
                MiningChanged { material, .. } => Some(IndustryEventData::Mining {
                    material: *material,
                }),
                InfraRecycled { refund, .. } => Some(IndustryEventData::Recycling {
                    refund: refund.into(),
                }),
                _ => None,
            },
            strike: match &record.kind {
                War { strike, .. } => strike.map(|s| s.data),
                _ => None,
            },
            duration_ticks: match record.kind {
                RelayCut { duration, .. } => Some(u64::from(duration)),
                CommandCollapseStarted {
                    ticks_remaining, ..
                } => Some(ticks_remaining),
                _ => None,
            },
            actor_id,
            target_id,
            agent: match record.kind {
                AgentActed { agent, .. }
                | AgentDeployed { agent }
                | AgentRetired { agent }
                | AgentSuspended { agent }
                | AgentResumed { agent } => Some(agent),
                _ => None,
            },
            transit: match record.kind {
                War {
                    action: WarEvent::StrikeLaunched,
                    strike: Some(s),
                    ..
                } => self
                    .state()
                    .transits
                    .iter()
                    .find(|t| t.transit_id == s.transit_id)
                    .and_then(|t| t.contact_ids.get(&viewer))
                    .copied(),
                CraftSighted { contact, .. } => Some(contact),
                TransitDispatched { transit_id, .. } | TransitArrived { transit_id, .. }
                    if !skirmish =>
                {
                    Some(transit_id)
                }
                _ => None,
            },
            actor,
            index,
            tick: record.tick_id.0,
            kind: kind.into(),
            tone: tone.into(),
            text,
            body,
            infra,
        })
    }
}

fn effect(
    l: &LocationState,
    kind: &InfrastructureKind,
    level: u8,
    max_level: u8,
    balance: &BalanceConfig,
    tick: u64,
    owner: &PlayerState,
) -> Option<InfraEffect> {
    let (stat, measure): (&str, fn(&LocationEconomyState) -> u32) = match kind {
        InfrastructureKind::EnergyProducer => ("energy", |e| e.generated_energy),
        InfrastructureKind::ComputePlatform | InfrastructureKind::Datacenter => {
            ("capacity", |e| e.datacenter_capacity)
        }
        InfrastructureKind::HarvestPlatform => ("volatiles", |e| e.extraction_output.volatiles),
        InfrastructureKind::MiningSite => match l
            .mining_material()
            .unwrap_or(crate::session::exchange::Material::Common)
        {
            crate::session::exchange::Material::Common => {
                ("common", |e| e.extraction_output.common_materials)
            }
            crate::session::exchange::Material::Volatiles => {
                ("volatiles", |e| e.extraction_output.volatiles)
            }
            crate::session::exchange::Material::Rare => {
                ("rare", |e| e.extraction_output.rare_materials)
            }
        },
        _ => return None,
    };
    let current = measure(&l.economy);
    let next = if level >= max_level {
        current
    } else {
        let mut upgraded = l.clone();
        if let Some(s) = upgraded.infrastructure.iter_mut().find(|s| &s.kind == kind) {
            s.tier = level + 1;
        } else {
            if *kind == InfrastructureKind::MiningSite {
                upgraded.mining_focus = Some(upgraded.best_material());
            }
            upgraded.infrastructure.push(InfrastructureState {
                kind: kind.clone(),
                tier: 1,
                condition: InfrastructureCondition::Operational,
                wear: 0,
            });
        }
        measure(&state::compute_location_economy(
            &upgraded,
            balance,
            tick,
            Some(owner),
        ))
    };
    Some(InfraEffect {
        stat: stat.into(),
        current,
        next,
    })
}
