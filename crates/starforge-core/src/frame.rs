//! Player-facing projection and commands shared by the browser and headless CLI.
//! Snapshot enums retain their historical spelling. Only wire enums use snake case.
mod cognition;
use crate::orbit::Orbit;
use crate::*;
pub use cognition::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Frame {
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
    pub mode: MatchMode,
    pub winning_tier: u8,
    pub outcome: Option<Outcome>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Outcome {
    pub winner: Owner,
    pub path: String,
    pub tick: u64,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rival {
    pub name: String,
    pub model: Model,
    pub worlds: usize,
    pub home: Option<u32>,
    pub training: Option<RivalTraining>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RivalTraining {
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
    pub richness: String,
    pub energy_potential: String,
    pub build_capacity: String,
    pub hazard: bool,
    pub remnant: bool,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Body {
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
    pub kind: String,
    pub level: u8,
    pub max_level: u8,
    pub condition: Option<String>,
    pub effect: Option<InfraEffect>,
    pub upgrade: Option<ProjectOption>,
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
    pub owner: Owner,
    pub id: u32,
    pub kind: String,
    pub origin: u32,
    pub destination: u32,
    pub depart_tick: u64,
    pub arrive_tick: u64,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct GameEvent {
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
// The browser cursor counts only events that seat could see when they happened.
// Rebuild this projection from the authoritative event log on load.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct SeatEvents {
    scanned: usize,
    by_player: std::collections::BTreeMap<PlayerId, Vec<GameEvent>>,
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
        let command = self.resolve_frame_command(player, command)?;
        self.issue_command_now(player, command)
    }
    fn resolve_frame_command(
        &self,
        player: PlayerId,
        command: Command,
    ) -> Result<CommandKind, ValidationError> {
        Ok(match command {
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
        let config = self.config().balance.skirmish.as_ref()?;
        let threshold = 5.max(now.div_ceil(5));
        let floor = self.flight_ticks(Some(player), 0, kind);
        if now.saturating_sub(floor) < threshold {
            return None;
        }
        let step = config.window_sample.get();
        let origins: Vec<_> = self
            .state()
            .locations
            .iter()
            .filter(|l| {
                l.controller == Some(player)
                    && l.economy.connected_to_empire
                    && l.location_id != target
            })
            .map(|l| l.location_id)
            .collect();
        let mut best = LaunchWindow {
            best_ticks: now,
            wait_ticks: 0,
        };
        for wait in (step..=config.window_horizon).step_by(step as usize) {
            let tick = self.current_tick().0.checked_add(u64::from(wait))?;
            let dest = self.position_at(target, tick)?;
            for &origin in &origins {
                let distance = orbit::distance(self.position_at(origin, tick)?, dest);
                let ticks = self.flight_ticks(Some(player), distance, kind);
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
            let owner = l
                .controller
                .filter(|_| {
                    owned
                        || (skirmish.is_some()
                            && (in_sensor_range
                                || surveyed
                                || p.visibility.announced_sites.contains(&l.location_id)))
                })
                .map(|actor| Owner::from_seat(id, actor));
            let conflict = self.config().balance.conflict();
            let target = conflict.filter(|_| surveyed && owner == Some(Owner::Rival));
            bodies.push(Body {
                owner,
                in_sensor_range,
                sensor_radius: skirmish
                    .filter(|_| owned)
                    .map(|_| self.sensor_radius(id, l)),
                site: l
                    .site
                    .filter(|_| skirmish.is_some() && (surveyed || owned))
                    .map(|site| Site {
                        kind: <&str>::from(&site).into(),
                        output_pct: l.furnace_output_pct(self.current_tick().0),
                    }),
                relay: (owned || (surveyed && owner == Some(Owner::Rival))).then(|| Relay {
                    status: if l.relay_restore_at.is_some() {
                        "cut"
                    } else {
                        "online"
                    }
                    .into(),
                    restore_ticks: l.relay_restore_at.map(|t| {
                        t.0.saturating_sub(self.current_tick().0)
                            .min(u64::from(u32::MAX)) as u32
                    }),
                }),
                garrison: conflict
                    .filter(|_| {
                        owned || surveyed && (owner.is_some() || l.hostile_remnant.is_some())
                    })
                    .map(|c| self.garrison(c, l)),
                raid: target
                    .filter(|_| {
                        l.homeworld_of.is_none() || self.public_sequence_site(l.location_id)
                    })
                    .and_then(|_| self.expedition(p, l.location_id, TransitKind::Raid)),
                assault: target.and_then(|c| {
                    Some(AssaultOption {
                        expedition: self.expedition(p, l.location_id, TransitKind::Assault)?,
                        strength: self.expedition_strength(id),
                        defence: self.defence(c, l),
                    })
                }),
                pacify: (skirmish.is_some()
                    && surveyed
                    && l.hostile_remnant.is_some()
                    && l.controller.is_none())
                .then(|| self.expedition(p, l.location_id, TransitKind::Pacification))
                .flatten(),
                id: l.location_id,
                name: match l.site.filter(|_| surveyed || owned) {
                    Some(site) => format!("{} ({})", l.name, site.name()),
                    None => l.name.clone(),
                },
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
                    richness: match l.resource_richness {
                        ResourceRichness::Sparse => "low",
                        ResourceRichness::Moderate => "medium",
                        ResourceRichness::Rich => "high",
                    }
                    .into(),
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
                    remnant: l.hostile_remnant.is_some(),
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
                survey: (!surveyed && !owned)
                    .then(|| self.expedition(p, l.location_id, TransitKind::Survey))
                    .flatten(),
                claim: (surveyed && !owned && l.territory == TerritoryState::Neutral)
                    .then(|| self.expedition(p, l.location_id, TransitKind::Claim))
                    .flatten(),
            });
        }
        bodies.sort_by_key(|b| b.id);
        let transits = self
            .state()
            .transits
            .iter()
            .filter(|t| {
                (t.player_id == id || sensors.as_ref().is_some_and(|s| self.sees_craft(s, t)))
                    && (matches!(t.kind, TransitKind::Survey | TransitKind::Claim)
                        || (skirmish.is_some()
                            && matches!(
                                t.kind,
                                TransitKind::Pacification
                                    | TransitKind::Raid
                                    | TransitKind::Assault
                            )))
            })
            .filter_map(|t| {
                Some(Transit {
                    id: if skirmish.is_some() {
                        *t.contact_ids.get(&id)?
                    } else {
                        t.transit_id
                    },
                    owner: Owner::from_seat(id, t.player_id),
                    kind: if t.kind == TransitKind::Pacification {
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
            (
                log.get(events_from..).unwrap_or_default().to_vec(),
                log.len(),
            )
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
        Ok(Frame {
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
                        winner: Owner::from_seat(id, winner),
                        path: self.victory_path().unwrap_or("model").into(),
                        tick: self.current_tick().0,
                    }),
                    _ => None,
                },
            },
            rival: skirmish
                .and_then(|_| self.state().players.iter().find(|r| r.player_id != id))
                .map(|r| {
                    let home = p.visibility.rival_home;
                    Rival {
                        name: format!("Sovereign {}", r.player_id.0),
                        model: self.model(r.model_tier),
                        worlds: self
                            .state()
                            .locations
                            .iter()
                            .filter(|l| {
                                l.controller == Some(r.player_id)
                                    && l.territory == TerritoryState::Owned
                            })
                            .count(),
                        home,
                        training: r.training.as_ref().map(|run| RivalTraining {
                            kind: run_kind(run.target_tier),
                            site: run.ascension_site_location_id,
                            target_tier: run.target_tier,
                            target_name: tier_name(run.target_tier),
                            progress_ticks: home.map(|_| run.progress_ticks),
                            required_ticks: home.map(|_| run.required_ticks),
                            stalled: home.or(run.ascension_site_location_id).map(|_| run.stalled),
                        }),
                    }
                }),
            bodies,
            opening: skirmish.is_none().then(|| Opening {
                current: steps.get(completed).map(|s| s.to_string()),
                completed: steps[..completed].iter().map(|s| s.to_string()).collect(),
                finished: p.model_tier >= 2,
            }),
        })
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
            let available = if cut_repair || l.economy.connected_to_empire {
                &p.economy.connected_stockpiles
            } else {
                &l.stockpiles
            };
            let reason = if self.skirmish_finished() {
                Some("The match has ended".into())
            } else if project.is_some() && !cut_repair {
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
        Some(Infra {
            kind: <&str>::from(kind).into(),
            level,
            max_level,
            condition: if cut_repair.is_some() {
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
                let public = matches!(
                    record.kind,
                    EventKind::TrainingRunStarted { .. }
                        | EventKind::AscensionStarted { .. }
                        | EventKind::AscensionResumed { .. }
                        | EventKind::AscensionInterrupted { .. }
                        | EventKind::TrainingRunCompleted { .. }
                        | EventKind::TrainingStalled
                        | EventKind::VictoryDeclared { .. }
                        | EventKind::RelayCut { .. }
                        | EventKind::RelayRestored { .. }
                        | EventKind::RaidRepelled { .. }
                        | EventKind::AssaultRepelled { .. }
                        | EventKind::LocationCaptured { .. }
                );
                // Earlier snapshots didn't stamp an owner on wear or completion.
                let owner = record.player_id.or_else(|| match record.kind {
                    EventKind::InfrastructureConditionChanged { location_id, .. }
                    | EventKind::InfrastructureRepairCompleted { location_id, .. }
                    | EventKind::InfrastructureDevelopmentCompleted { location_id, .. } => {
                        self.location_state(location_id).ok()?.controller
                    }
                    _ => None,
                });
                if !public && owner != Some(id) {
                    continue;
                }
                if let Some(mut event) = self.frame_event(id, 0, record) {
                    let events = self.seat_events.by_player.entry(id).or_default();
                    event.index = events.len();
                    events.push(event);
                }
            }
        }
        self.seat_events.scanned = self.event_log().len();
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
            AscensionStarted { location_id, .. } => (
                if rival {
                    "rival_ascension_started"
                } else {
                    "ascension_started"
                },
                "warn",
                format!(
                    "Ascension began on {}. Raids against its exposed relay launch with strength {}.",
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
                    "rival_sighted",
                    "info",
                    format!(
                        "{} supplies the most compute of the surveyed colonies vulnerable to your raid (strength {strength}).",
                        world(*location_id)
                    ),
                )
            }
            RivalSighted { location_id } => {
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
            RelayCut {
                location_id,
                duration,
            } => {
                let name = world(*location_id);
                (
                    "relay_cut",
                    if rival { "bad" } else { "good" },
                    if rival {
                        format!("The rival cut your relay on {name} for {duration} ticks")
                    } else {
                        format!("Your raid cut the relay on {name} for {duration} ticks")
                    },
                )
            }
            RelayRestored { location_id } => (
                "relay_restored",
                if rival { "warn" } else { "good" },
                format!("{} is back on the relay network", world(*location_id)),
            ),
            LocationCaptured { location_id, .. } if skirmish => {
                let name = world(*location_id);
                if rival {
                    ("world_lost", "bad", format!("The rival captured {name}"))
                } else {
                    ("world_captured", "good", format!("You captured {name}"))
                }
            }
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
                            "Your model reached {} first",
                            tier_name(self.config().balance.final_tier)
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
        Some(GameEvent {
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
        InfrastructureKind::Datacenter => ("capacity", |e| e.datacenter_capacity),
        InfrastructureKind::MiningSite => {
            let role = balance.world_roles.get(&l.kind);
            if l.homeworld_of.is_some() && balance.mind.is_some() {
                ("common", |e| e.extraction_output.common_materials)
            } else if role
                .is_some_and(|r| r.rare_percent > r.common_percent.max(r.volatiles_percent))
            {
                ("rare", |e| e.extraction_output.rare_materials)
            } else if role.is_some_and(|r| r.volatiles_percent > r.common_percent) {
                ("volatiles", |e| e.extraction_output.volatiles)
            } else {
                ("common", |e| e.extraction_output.common_materials)
            }
        }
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
