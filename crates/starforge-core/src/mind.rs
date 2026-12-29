//! Data shared by simulation rules, player-facing descriptions and orders.
use crate::{PlayerResearchState, PlayerState, ResourceStockpiles};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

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
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct Alternative {
    pub name: String,
    /// Only the gains of this choice, added to any earlier selections.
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

    pub(crate) fn selected_name(&self, alternative: bool) -> &str {
        self.alternative
            .as_ref()
            .filter(|_| alternative)
            .map_or(self.name.as_str(), |choice| choice.name.as_str())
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

    pub(crate) fn gain_description(&self, previous: Option<&Self>, level: u8) -> String {
        let gains = self
            .bonuses
            .keys()
            .map(|&k| (k, self.primary_gain(previous, k)))
            .collect();
        describe(&gains, Some(level))
    }
}

impl Alternative {
    pub(crate) fn description(&self, level: u8) -> String {
        describe(&self.bonuses, Some(level))
    }
}

impl crate::ResearchProjectState {
    pub(crate) fn technology_name<'a>(&self, rules: Option<&'a MindRules>) -> Option<&'a str> {
        let tech = rules?
            .tracks
            .get(&self.branch.track()?)?
            .get(&self.target_level)?;
        Some(tech.selected_name(self.alternative))
    }
}

impl PlayerResearchState {
    pub(crate) fn chose_alternative(&self, track: Track, level: u8) -> bool {
        self.alternatives
            .get(&track)
            .is_some_and(|picks| picks.contains(&level))
    }

    /// Replacing one level must leave the gains of every other level intact.
    /// The hot path (economy, flight and battles) computes only the requested
    /// bonus and allocates nothing.
    fn track_bonus(
        &self,
        track: Track,
        level: u8,
        nodes: &BTreeMap<u8, Technology>,
        bonus: Bonus,
    ) -> u32 {
        let mut total = nodes
            .get(&level)
            .and_then(|n| n.bonuses.get(&bonus))
            .copied()
            .unwrap_or(0);
        if let Some(picks) = self.alternatives.get(&track) {
            for &pick in picks.range(..=level) {
                let Some(node) = nodes.get(&pick) else {
                    continue;
                };
                let Some(alt) = &node.alternative else {
                    continue;
                };
                let previous = nodes.get(&pick.saturating_sub(1));
                total = total
                    .saturating_sub(node.primary_gain(previous, bonus))
                    .saturating_add(alt.bonuses.get(&bonus).copied().unwrap_or(0));
            }
        }
        total
    }

    pub(crate) fn track_effect(
        &self,
        track: Track,
        level: u8,
        nodes: &BTreeMap<u8, Technology>,
    ) -> Option<String> {
        let current = nodes.get(&level)?;
        let Some(picks) = self.alternatives.get(&track) else {
            return Some(current.description());
        };
        let mut benefits = current.bonuses.clone();
        for pick in picks.range(..=level) {
            if let Some(choice) = nodes.get(pick).and_then(|t| t.alternative.as_ref()) {
                benefits.extend(&choice.bonuses);
            }
        }
        for (&bonus, total) in &mut benefits {
            *total = self.track_bonus(track, level, nodes, bonus);
        }
        Some(describe(&benefits, None))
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
}
impl Bonus {
    pub fn effect(self, n: u32) -> String {
        match self {
            Self::RapidRetooling => "Switch a mine’s material instantly without losing output.".into(),
            Self::MarketMaking => format!("Trade any material at {n} to 1 on the exchange."),
            Self::ClosedLoop => format!("Recycle in one tick and recover {n}% of construction materials."),
            Self::GradientAccumulation => format!("New training runs, including ascension, reserve {n} less throughput."),
            Self::SyntheticData => "New training runs and ascension cost no rare materials.".into(),
            Self::CheckpointReplication => "If the ascension site is lost or cut off, transfer progress to another connected, working complex.".into(),
            Self::EdgeInference => format!("Each working, connected datacenter adds {n} capacity regardless of level."),
            Self::OrbitalMesh => format!("A working solar array and compute platform together add {n} energy and {n} capacity on a connected world."),
            Self::SparseExperts => format!("Each deployed agent reserves {n} less throughput."),
            Self::PatchSynthesis => "Repair installations without spending materials. Repair time is unchanged.".into(),
            Self::RelayFailover => format!("Raids and incident cascades cause at most {n} ticks of downtime. Blockades still cut the relay."),
            Self::SelfHealing => format!("Connected installations remove {n} wear each tick instead of accumulating wear, even when offline."),
            Self::UnitReserves => format!("Each working shipyard supports {n} extra warships. Each military works supports {n} extra troops."),
            Self::RapidAssembly => format!("Warships and ground forces take {n} fewer ticks to build, including units already queued."),
            Self::PayloadFabrication => format!("New warheads take {n} fewer ticks each. Each arsenal stores 4 extra warheads."),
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
        let bonus = self.tech(balance.mind.as_ref(), Bonus::ModelDistillation);
        quote.required_ticks = reduced_ticks(quote.required_ticks, bonus);
        quote.required_throughput = quote
            .required_throughput
            .saturating_sub(self.tech(balance.mind.as_ref(), Bonus::GradientAccumulation))
            .max(1);
        quote
    }

    pub(crate) fn agent_cost(&self, rules: &MindRules, agent: AgentKind) -> u32 {
        rules.agents[&agent]
            .throughput
            .saturating_sub(self.tech(Some(rules), Bonus::SparseExperts))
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
        let Some(rules) = rules else { return 0 };
        self.research
            .levels
            .iter()
            .filter_map(|(&track, &level)| {
                let nodes = rules.tracks.get(&track)?;
                Some(self.research.track_bonus(track, level, nodes, bonus))
            })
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
