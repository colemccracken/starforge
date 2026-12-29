//! Data shared by simulation rules, player-facing descriptions and orders.
use crate::{PlayerResearchState, PlayerState, ResourceStockpiles};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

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
    JsonSchema,
    strum::IntoStaticStr,
    strum::EnumString,
)]
#[serde(rename_all = "snake_case")]
#[strum(serialize_all = "snake_case")]
pub enum AgentKind {
    MaintenanceOverseer,
    EconomicOptimizer,
    LogisticsCoordinator,
    ScoutDirector,
    ResearchDirector,
    BattleCoordinator,
}

impl AgentKind {
    pub fn name(self) -> &'static str {
        match self {
            Self::MaintenanceOverseer => "Maintenance Overseer",
            Self::EconomicOptimizer => "Economic Optimizer",
            Self::LogisticsCoordinator => "Logistics Coordinator",
            Self::ScoutDirector => "Scout Director",
            Self::ResearchDirector => "Research Director",
            Self::BattleCoordinator => "Battle Coordinator",
        }
    }
    pub fn effect(self, strength: u32) -> String {
        if strength == 0 {
            return "Unlocks at Analytical.".into();
        }
        match self {
            Self::MaintenanceOverseer => {
                format!("Reduces wear by {strength}%. Automatically orders repairs.")
            }
            Self::EconomicOptimizer => {
                format!("Adds {strength}% construction work each tick on connected worlds.")
            }
            Self::LogisticsCoordinator => {
                format!("Shortens flights and new relay outages by {strength}%.")
            }
            Self::ScoutDirector => format!(
                "Extends sensors by {strength} units and sends a paid probe to the nearest unsurveyed world every {} ticks.",
                scout_interval(strength)
            ),
            Self::ResearchDirector => {
                format!("Adds {strength}% research progress while the project has compute.")
            }
            Self::BattleCoordinator => {
                format!("Adds {strength}% to unit strength and connected fixed defences.")
            }
        }
    }
}

pub(crate) fn scout_interval(strength: u32) -> u64 {
    u64::from((1200 / strength.max(1)).max(1))
}

#[derive(
    Clone,
    Copy,
    Default,
    Debug,
    PartialEq,
    Eq,
    PartialOrd,
    Ord,
    Serialize,
    Deserialize,
    JsonSchema,
    strum::IntoStaticStr,
    strum::EnumString,
)]
#[serde(rename_all = "snake_case")]
#[strum(serialize_all = "snake_case")]
pub enum Track {
    #[default]
    Economy,
    Training,
    Inference,
    Defense,
    Military,
}

impl Track {
    pub fn name(self) -> &'static str {
        match self {
            Self::Economy => "Economy",
            Self::Training => "Training",
            Self::Inference => "Inference",
            Self::Defense => "Defense",
            Self::Military => "Military",
        }
    }

    pub fn min_level(self) -> u8 {
        if self == Self::Economy { 1 } else { 2 }
    }

    pub fn next_level(self, current: u8) -> u8 {
        self.min_level().max(current.saturating_add(1))
    }

    /// Track-only orders advance one age first, then fill gaps before looking further ahead.
    pub(crate) fn project_priority(self, current: u8, level: u8) -> (bool, bool) {
        (level != self.next_level(current), level > current)
    }

    pub fn technology_id(self, level: u8, alternative: bool) -> String {
        let suffix = if alternative { "_alt" } else { "" };
        format!("{}_{level}{suffix}", <&str>::from(self))
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct Technology {
    pub name: String,
    /// Cumulative totals for an uninterrupted primary path, including older saves.
    pub bonuses: BTreeMap<Bonus, u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alternative: Option<Alternative>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub extras: Vec<Extra>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct Extra {
    pub id: String,
    pub name: String,
    pub bonuses: BTreeMap<Bonus, u32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct Alternative {
    pub name: String,
    /// Independent gains, added to the other completed projects.
    pub bonuses: BTreeMap<Bonus, u32>,
}

fn describe(bonuses: &BTreeMap<Bonus, u32>, level: Option<u8>) -> String {
    bonuses
        .iter()
        .filter(|(_, n)| **n > 0)
        .map(|(&bonus, &n)| {
            if bonus == Bonus::StrategicOrdnance && level == Some(crate::balance::TRANSCENDENT) {
                "Unlocks destructive salvos.".to_owned()
            } else {
                bonus.effect(n)
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

impl Technology {
    pub fn description(&self) -> String {
        describe(&self.bonuses, None)
    }

    fn primary_gain(&self, previous: Option<&Self>, bonus: Bonus) -> u32 {
        let before = previous
            .and_then(|p| p.bonuses.get(&bonus))
            .copied()
            .unwrap_or(0);
        self.bonuses
            .get(&bonus)
            .copied()
            .unwrap_or(0)
            .saturating_sub(before)
    }
}

/// A single project with incremental effects and its own price, used by the
/// guide, live quotes and orders. Existing level prices still apply to both
/// original projects. Smaller projects round each half-price component up.
pub(crate) struct ResearchOffer<'a> {
    pub id: String,
    pub name: &'a str,
    pub level: u8,
    pub rule: ResearchLevel,
    pub bonuses: BTreeMap<Bonus, u32>,
}

impl ResearchOffer<'_> {
    pub(crate) fn description(&self) -> String {
        describe(&self.bonuses, Some(self.level))
    }
}

impl MindRules {
    pub(crate) fn projects(&self, track: Track) -> impl Iterator<Item = ResearchOffer<'_>> {
        self.tracks.get(&track).into_iter().flat_map(move |nodes| {
            nodes
                .range(track.min_level()..=crate::balance::TRANSCENDENT)
                .flat_map(move |(&level, node)| {
                    let rule = &self.levels[usize::from(level - 1)];
                    let previous = nodes.get(&(level - 1));
                    let primary = ResearchOffer {
                        id: track.technology_id(level, false),
                        name: &node.name,
                        level,
                        rule: rule.clone(),
                        bonuses: node
                            .bonuses
                            .keys()
                            .filter_map(|&bonus| {
                                let n = node.primary_gain(previous, bonus);
                                (n > 0).then_some((bonus, n))
                            })
                            .collect(),
                    };
                    let alternate = node.alternative.iter().map(move |alt| ResearchOffer {
                        id: track.technology_id(level, true),
                        name: &alt.name,
                        level,
                        rule: rule.clone(),
                        bonuses: alt.bonuses.clone(),
                    });
                    let extras = node.extras.iter().map(move |extra| ResearchOffer {
                        id: extra.id.clone(),
                        name: &extra.name,
                        level,
                        rule: ResearchLevel {
                            tier: rule.tier,
                            throughput: rule.throughput.div_ceil(2),
                            ticks: rule.ticks.div_ceil(2),
                            cost: ResourceStockpiles {
                                common_materials: rule.cost.common_materials.div_ceil(2),
                                volatiles: rule.cost.volatiles.div_ceil(2),
                                rare_materials: rule.cost.rare_materials.div_ceil(2),
                            },
                        },
                        bonuses: extra.bonuses.clone(),
                    });
                    std::iter::once(primary).chain(alternate).chain(extras)
                })
        })
    }
}

impl crate::ResearchProjectState {
    /// Stable ID of the project, including projects from saves predating explicit IDs.
    pub fn technology_id(&self) -> Option<String> {
        let track = self.branch.track()?;
        Some(
            self.technology
                .clone()
                .unwrap_or_else(|| track.technology_id(self.target_level, self.alternative)),
        )
    }

    pub(crate) fn matches_technology(&self, id: &str) -> bool {
        match self.technology.as_deref() {
            Some(technology) => technology == id,
            None => self.technology_id().as_deref() == Some(id),
        }
    }

    pub(crate) fn technology_name<'a>(&self, rules: Option<&'a MindRules>) -> Option<&'a str> {
        let id = self.technology_id()?;
        rules?
            .projects(self.branch.track()?)
            .find(|p| p.id == id)
            .map(|p| p.name)
    }
}

impl PlayerResearchState {
    pub(crate) fn is_researching(&self, track: Track, id: &str) -> bool {
        self.projects
            .iter()
            .any(|project| project.branch.track() == Some(track) && project.matches_technology(id))
    }

    pub(crate) fn completed_ids(&self, track: Track) -> BTreeSet<String> {
        self.completed.get(&track).cloned().unwrap_or_else(|| {
            let level = self.levels.get(&track).copied().unwrap_or(0);
            (track.min_level()..=level)
                .map(|n| {
                    let alt = self
                        .alternatives
                        .get(&track)
                        .is_some_and(|picks| picks.contains(&n));
                    track.technology_id(n, alt)
                })
                .collect()
        })
    }

    /// Used by standalone forecasts. Only adopt a complete, legal project list.
    pub fn set_completed(&mut self, rules: &MindRules, track: Track, ids: &[String]) -> bool {
        let completed: BTreeSet<_> = ids.iter().cloned().collect();
        if completed.len() != ids.len() {
            return false;
        }
        let mut levels = BTreeSet::new();
        let mut found = 0;
        for project in rules.projects(track).filter(|p| completed.contains(&p.id)) {
            levels.insert(project.level);
            found += 1;
        }
        let highest = levels.last().copied().unwrap_or(0);
        if found != ids.len() || (track.min_level()..=highest).any(|level| !levels.contains(&level))
        {
            return false;
        }
        self.completed.insert(track, completed);
        self.alternatives.remove(&track);
        self.refresh_gains(rules);
        true
    }

    pub(crate) fn complete_technology(&mut self, track: Track, id: String) {
        // Materialize only earned projects before raising the high-water mark.
        let mut ids = self.completed_ids(track);
        ids.insert(id);
        self.completed.insert(track, ids);
        self.alternatives.remove(&track);
    }

    /// Project IDs are authoritative. Rebuild totals only when they can change,
    /// keeping economy, battle and flight calculations free of project scans.
    pub(crate) fn refresh_gains(&mut self, rules: &MindRules) {
        self.gains.clear();
        for &track in rules.tracks.keys() {
            if !self.completed.contains_key(&track) && !self.levels.contains_key(&track) {
                continue;
            }
            let done = self.completed_ids(track);
            let mut highest = 0;
            let mut clearance = BTreeSet::new();
            for project in rules.projects(track).filter(|p| done.contains(&p.id)) {
                highest = highest.max(project.level);
                let gains = self.gains.entry(track).or_default();
                for (bonus, amount) in project.bonuses {
                    // Multiple projects at the same age grant the same launch clearance.
                    if bonus == Bonus::StrategicOrdnance && !clearance.insert(project.level) {
                        continue;
                    }
                    *gains.entry(bonus).or_default() += amount;
                }
            }
            if self.completed.contains_key(&track) {
                self.levels.insert(track, highest);
            }
        }
    }

    pub(crate) fn track_effect(&self, track: Track) -> Option<String> {
        self.gains.get(&track).map(|gains| describe(gains, None))
    }
}

#[derive(
    Clone,
    Copy,
    Default,
    Debug,
    PartialEq,
    Eq,
    PartialOrd,
    Ord,
    Serialize,
    Deserialize,
    JsonSchema,
    strum::IntoStaticStr,
    strum::EnumString,
)]
#[serde(rename_all = "snake_case")]
#[strum(serialize_all = "snake_case")]
pub enum Bonus {
    #[default]
    PowerSystems,
    DatacenterSystems,
    ReliabilitySystems,
    ExtractionAndIndustry,
    PropulsionAndLogistics,
    SensorsAndIntelligence,
    OrbitalWarfare,
    StrategicOrdnance,
    PlanetaryWarfare,
    ModelDistillation,
    EmbodiedIntelligence,
    SwarmTactics,
    RapidRetooling,
    MarketMaking,
    ClosedLoop,
    BatchPacking,
    SampleReuse,
    ParallelLabs,
    ResearchCache,
    TensorStreaming,
    FinalValidation,
    OptimizerCache,
    SolarTracking,
    TensorRelays,
    CryogenicCooling,
    FlagshipClusters,
    GeothermalRouting,
    HomeWatch,
    HardenedBunkers,
    LatticeSensors,
    HotStandby,
    IncidentBuffer,
    SpareParts,
    GradientAccumulation,
    SyntheticData,
    CheckpointReplication,
    EdgeInference,
    OrbitalMesh,
    SparseExperts,
    PatchSynthesis,
    RelayFailover,
    SelfHealing,
    UnitReserves,
    RapidAssembly,
    PayloadFabrication,
    FastSurveys,
    CommonSorting,
    FastClaims,
    VolatileSorting,
    RareSorting,
    SalvageCrews,
    EscortDrives,
    TroopDrills,
    ShipAssembly,
    RaidDrives,
    SiegeDrives,
    ForwardBases,
}
impl Bonus {
    pub fn effect(self, n: u32) -> String {
        match self {
            Self::RapidRetooling => "Switch a mine’s material instantly without losing output.".into(),
            Self::MarketMaking => format!("Trade any material at {n} to 1 on the exchange."),
            Self::ClosedLoop => format!("Recycle in one tick and recover {n}% of construction materials."),
            Self::BatchPacking => format!("New training runs and ascension cost {n}% fewer volatiles."),
            Self::SampleReuse => format!("New training runs and ascension cost {n}% fewer common materials."),
            Self::ParallelLabs => format!("Research progresses {n}% faster while training or ascension has compute."),
            Self::ResearchCache => format!("The Research Director reserves {n} less throughput."),
            Self::TensorStreaming => format!("New ascension runs reserve {n} less throughput."),
            Self::FinalValidation => format!("New ascension runs take {n}% less time."),
            Self::OptimizerCache => format!("The Economic Optimizer reserves {n} less throughput."),
            Self::SolarTracking => format!("Working solar arrays on connected worlds add {n} energy per level."),
            Self::TensorRelays => format!("Working compute platforms on connected worlds add {n} capacity per level."),
            Self::CryogenicCooling => format!("Working datacenters on connected ice worlds add {n} capacity each."),
            Self::FlagshipClusters => format!("Working level 4 datacenters on connected worlds add {n} capacity each."),
            Self::GeothermalRouting => format!("Working surface energy producers on connected volcanic worlds add {n} energy each."),
            Self::HomeWatch => format!("The connected homeworld gains {n} sensor range."),
            Self::HardenedBunkers => format!("Military works on connected worlds accumulate {n}% less wear."),
            Self::LatticeSensors => format!("Connected worlds with a working defense lattice gain {n} sensor range."),
            Self::HotStandby => format!("Controlled shutdowns during incidents take {n} fewer ticks."),
            Self::IncidentBuffer => format!("Gain {n} extra ticks to respond to new incidents before the default action."),
            Self::SpareParts => format!("Controlled shutdowns during incidents cost {n}% fewer materials."),
            Self::GradientAccumulation => format!("New training runs, including ascension, reserve {n} less throughput."),
            Self::SyntheticData => "New training runs and ascension cost no rare materials.".into(),
            Self::CheckpointReplication => "If the ascension site is lost or cut off, transfer progress to another connected, working complex.".into(),
            Self::EdgeInference => format!("Each working, connected datacenter adds {n} capacity regardless of level."),
            Self::OrbitalMesh => format!("A working solar array and compute platform together add {n} energy and {n} capacity on a connected world."),
            Self::SparseExperts => format!("Each deployed agent reserves {n} less throughput."),
            Self::PatchSynthesis => "Repair installations without spending materials.".into(),
            Self::RelayFailover => format!("Raids and incident cascades cause at most {n} ticks of downtime. Blockades still cut the relay."),
            Self::SelfHealing => format!("Connected installations remove {n} wear each tick instead of accumulating wear, even when offline."),
            Self::UnitReserves => format!("Each working shipyard supports {n} extra warships. Each operational military works site supports {n} extra troops."),
            Self::RapidAssembly => format!("Warships and ground forces take {n} fewer ticks to build, including units already queued."),
            Self::PayloadFabrication => format!("New warheads take {n} fewer ticks each. Each arsenal stores 4 extra warheads."),
            Self::FastSurveys => format!("Survey flights take {n}% less time, down to the minimum probe time."),
            Self::CommonSorting => format!("Each connected mine focused on common materials yields {n} extra common per tick."),
            Self::FastClaims => format!("Claim flights take {n}% less time."),
            Self::VolatileSorting => format!("Connected mines extracting volatiles add {n} per mine each tick."),
            Self::RareSorting => format!("Each connected mine focused on rare materials yields {n} extra rare per tick."),
            Self::SalvageCrews => format!("New installation repairs take {n}% less time."),
            Self::EscortDrives => format!("Fleet flights take {n}% less time. Attack warning times still apply."),
            Self::TroopDrills => format!("Ground forces take {n} fewer ticks to train, including units already queued."),
            Self::ShipAssembly => format!("Warships take {n} fewer ticks to build, including ships already queued."),
            Self::RaidDrives => format!("Raid flights take {n}% less time."),
            Self::SiegeDrives => format!("Strategic strikes spend {n}% less time in flight. The warning period stays the same."),
            Self::ForwardBases => format!("Each operational military works site supports {n} extra troops."),
            Self::ModelDistillation => {
                format!("New training runs, including ascension, take {n}% less time.")
            }
            Self::EmbodiedIntelligence => {
                format!("Connected worlds gain {n}% more construction work per tick.")
            }
            Self::SwarmTactics => {
                format!("Your new occupations take {n}% less time to capture a world.")
            }
            Self::PowerSystems => format!("Surface energy production increases by {n}%."),
            Self::DatacenterSystems => format!("Datacenter capacity increases by {n}%."),
            Self::ReliabilitySystems => format!("Wear and new relay outages decrease by {n}%."),
            Self::ExtractionAndIndustry => format!("Mine output increases by {n}%."),
            Self::PropulsionAndLogistics => format!("Expeditions take {n}% less time."),
            Self::SensorsAndIntelligence => format!("Sensor range increases by {n} orbital units."),
            Self::OrbitalWarfare => format!("Warship and lattice strength increases by {n}%."),
            Self::StrategicOrdnance => if n == 1 {
                "Build strategic arsenals and launch crippling salvos."
            } else {
                "Build arsenals and launch crippling or destructive salvos."
            }
            .into(),
            Self::PlanetaryWarfare => {
                format!("Ground force and fixed surface defence strength increases by {n}%.")
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct MindRules {
    pub agents: BTreeMap<AgentKind, AgentRule>,
    pub tracks: BTreeMap<Track, BTreeMap<u8, Technology>>,
    pub levels: [ResearchLevel; 4],
    pub mine_marginal_percent: u32,
    pub ascension_raid_strength: u32,
    pub efficiency: [u32; 4],
    pub training_costs: BTreeMap<u8, ResourceStockpiles>,
    pub complex_datacenter: u8,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct AgentRule {
    pub throughput: u32,
    pub strength: [u32; 4],
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct ResearchLevel {
    pub tier: u8,
    pub cost: ResourceStockpiles,
    pub ticks: u32,
    pub throughput: u32,
}

impl MindRules {
    pub(crate) fn agent_strength(&self, agent: AgentKind, tier: u8) -> u32 {
        self.agents
            .get(&agent)
            .map_or(0, |r| r.strength[usize::from(tier.clamp(1, 4) - 1)])
    }
    pub(crate) fn efficiency(&self, tier: u8) -> u32 {
        self.efficiency[usize::from(tier.clamp(1, 4) - 1)]
    }
}

pub(crate) fn reduced_ticks(ticks: u32, percent: u32) -> u32 {
    (u64::from(ticks) * u64::from(100 - percent.min(100)))
        .div_ceil(100)
        .max(1) as u32
}

impl PlayerState {
    pub(crate) fn construction_bonus(&self, rules: Option<&MindRules>) -> u32 {
        self.agent_bonus(rules, AgentKind::EconomicOptimizer)
            + self.tech(rules, Bonus::EmbodiedIntelligence)
    }

    pub(crate) fn training_quote(
        &self,
        balance: &crate::BalanceConfig,
        tier: u8,
    ) -> crate::TrainingPreview {
        let mut quote = balance.training(tier, self.research.models_level);
        let tech = |bonus| self.tech(balance.mind.as_ref(), bonus);
        let mut speed = tech(Bonus::ModelDistillation);
        let mut saved = tech(Bonus::GradientAccumulation);
        if tier == crate::balance::ASCENSION {
            speed += tech(Bonus::FinalValidation);
            saved += tech(Bonus::TensorStreaming);
        }
        quote.required_ticks = reduced_ticks(quote.required_ticks, speed);
        quote.required_throughput = quote.required_throughput.saturating_sub(saved).max(1);
        quote
    }

    pub(crate) fn agent_cost(&self, rules: &MindRules, agent: AgentKind) -> u32 {
        let discount = match agent {
            AgentKind::EconomicOptimizer => self.tech(Some(rules), Bonus::OptimizerCache),
            AgentKind::ResearchDirector => self.tech(Some(rules), Bonus::ResearchCache),
            _ => 0,
        };
        rules.agents[&agent]
            .throughput
            .saturating_sub(self.tech(Some(rules), Bonus::SparseExperts) + discount)
            .max(1)
    }

    pub(crate) fn agent_bonus(&self, rules: Option<&MindRules>, role: AgentKind) -> u32 {
        let Some(rules) = rules else {
            return 0;
        };
        if self
            .agents
            .iter()
            .any(|a| !a.suspended && a.role == <&str>::from(role))
        {
            rules.agent_strength(role, self.model_tier)
        } else {
            0
        }
    }
    pub(crate) fn tech(&self, rules: Option<&MindRules>, bonus: Bonus) -> u32 {
        if rules.is_none() {
            return 0;
        }
        self.research
            .gains
            .values()
            .filter_map(|gains| gains.get(&bonus))
            .sum()
    }
    pub(crate) fn free_compute(&self) -> u32 {
        self.economy
            .usable_throughput
            .saturating_sub(self.throughput.reserved_for_model_upkeep)
            .saturating_sub(self.throughput.reserved_for_training)
            .saturating_sub(self.throughput.reserved_for_agents)
            .saturating_sub(self.throughput.reserved_for_research)
    }
}

/// Forecast wall ticks to finish a construction queue at its current productivity.
pub(crate) fn construction_ticks(tick: u64, remaining: u32, bonus: u32) -> u32 {
    if bonus == 0 || remaining == 0 {
        return remaining;
    }
    let phase = (tick % 100) * u64::from(bonus) % 100;
    (u64::from(remaining) * 100 - phase).div_ceil(100 + u64::from(bonus)) as u32
}

/// Deterministic fractional work, with no floating point or rounding starvation at low rates.
pub(crate) fn work(tick: u64, rate: u32, percent: u32) -> u32 {
    let units = u64::from(rate) * u64::from(percent);
    (units / 100 + ((tick % 100 * (units % 100)) % 100 < units % 100) as u64) as u32
}
