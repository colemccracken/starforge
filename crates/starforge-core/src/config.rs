use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::MatchSeed;
use crate::{
    BuildCapacity, EnergyPotential, HostileRemnantSeed, InfrastructureSeed, LocationKind, PlayerId,
    RelayStatus, ResourceRichness, StrategicPosition, TerritoryState,
};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct GameConfig {
    #[serde(default)]
    pub balance: BalanceConfig,
    pub tick_duration_secs: u32,
    pub max_players: u8,
}

impl Default for GameConfig {
    fn default() -> Self {
        Self {
            balance: Default::default(),
            tick_duration_secs: 1,
            max_players: 2,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScenarioConfig {
    pub name: String,
    pub player_ids: Vec<PlayerId>,
    pub seed: MatchSeed,
    /// Immutable generation result. Older saves and noncompetitive scenarios omit it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parity: Option<MapParity>,
    pub starting_locations: Vec<StartingLocation>,
    pub connections: Vec<LocationConnection>,
}

#[derive(
    Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, strum::IntoStaticStr,
)]
#[serde(rename_all = "snake_case")]
#[strum(serialize_all = "snake_case")]
pub enum PlanetFocus {
    Habitable,
    Ice,
    AsteroidBelt,
    Volcanic,
}

#[derive(
    Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, strum::IntoStaticStr,
)]
#[serde(rename_all = "snake_case")]
#[strum(serialize_all = "snake_case")]
pub enum StarKind {
    RedDwarf,
    OrangeDwarf,
    YellowDwarf,
    YellowWhite,
}

/// Inclusive radii in the same units as an Orbit. Persist these with the
/// assessment so a future change to the presets cannot reinterpret a save.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct SystemStar {
    pub kind: StarKind,
    pub habitable_inner: u32,
    pub habitable_outer: u32,
}

// Saves from before the speed draw used the ruleset's normal periods.
fn normal_orbit_speed() -> u8 {
    100
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum SystemLayout {
    Axes {
        /// From compact (0) to frontier (100). Home moons are counted separately.
        spacing: u8,
        planet_focus: PlanetFocus,
        /// Relative to the ruleset's rate around the star, already applied to periods.
        #[serde(default = "normal_orbit_speed")]
        orbit_speed_percent: u8,
    },
    /// Preserve earlier saves without inventing settings for their original maps.
    Legacy { archetype: String },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct MapParity {
    #[serde(flatten)]
    pub layout: SystemLayout,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub star: Option<SystemStar>,
    pub attempts: u8,
    pub fallback: bool,
    pub passed: bool,
    pub home_moons: u8,
    pub window_ticks: u32,
    pub sample_step: u32,
    pub matched_starts: bool,
    pub checks: Vec<ParityCheck>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ParityCheck {
    pub metric: String,
    /// Worst elapsed ticks for each seat over all launch samples.
    pub seat_ticks: Vec<u32>,
    /// Largest gap between seats at the same launch tick.
    pub max_gap: u32,
    pub gap_limit: u32,
    pub time_limit: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StartingLocation {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub site: Option<SingularSite>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub orbit: Option<crate::orbit::Orbit>,
    pub location_id: u32,
    pub name: String,
    pub kind: LocationKind,
    pub resource_richness: ResourceRichness,
    pub energy_potential: EnergyPotential,
    pub build_capacity: BuildCapacity,
    pub strategic_position: StrategicPosition,
    pub territory: TerritoryState,
    pub controller: Option<PlayerId>,
    pub homeworld_of: Option<PlayerId>,
    pub relay_status: RelayStatus,
    pub orbital_slots: u8,
    pub has_environmental_hazard: bool,
    pub starting_infrastructure: Vec<InfrastructureSeed>,
    pub hostile_remnant: Option<HostileRemnantSeed>,
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub struct LocationConnection {
    pub from_location_id: u32,
    pub to_location_id: u32,
    pub travel_time_ticks: u32,
}

impl ScenarioConfig {
    pub fn test_fixture() -> Self {
        Self {
            name: "test_fixture".to_owned(),
            player_ids: vec![PlayerId::new(1), PlayerId::new(2)],
            seed: MatchSeed(42),
            parity: None,
            starting_locations: Vec::new(),
            connections: Vec::new(),
        }
    }
}

impl Default for ScenarioConfig {
    fn default() -> Self {
        Self::test_fixture()
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(default)]
pub struct BalanceConfig {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub friction: Option<crate::escalation::FrictionRules>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skirmish: Option<SkirmishConfig>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mind: Option<crate::mind::MindRules>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub world_roles: BTreeMap<LocationKind, WorldRole>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub build_costs: BTreeMap<crate::InfrastructureKind, crate::ResourceStockpiles>,
    pub recycle_refund_percent: u32,
    pub recycle_ticks: u32,
    pub retool_ticks: u32,
    pub deep_vein_multiplier: u32,
    pub spatial: bool,
    pub pooled_compute: bool,
    pub automatic_priority: bool,
    pub allow_pacification: bool,
    pub upkeep_by_tier: Vec<u32>,
    pub training_tiers: std::collections::BTreeMap<u8, crate::TrainingPreview>,
    pub final_tier: u8,
    pub travel: TravelConfig,
    pub home_stockpiles: Option<crate::ResourceStockpiles>,
    pub survey_cost: crate::ResourceStockpiles,
    pub claim_cost: crate::ResourceStockpiles,
    pub buildable: Option<Vec<crate::InfrastructureKind>>,
    pub level_scaling: bool,
    pub build_cost_multiplier: u32,
    pub build_duration_multiplier: u32,
    pub wear: WearConfig,
}

impl Default for BalanceConfig {
    fn default() -> Self {
        Self {
            friction: None,
            skirmish: None,
            mind: None,
            world_roles: BTreeMap::new(),
            build_costs: BTreeMap::new(),
            recycle_refund_percent: 50,
            recycle_ticks: 5,
            retool_ticks: 10,
            deep_vein_multiplier: 3,
            spatial: false,
            pooled_compute: false,
            automatic_priority: false,
            allow_pacification: true,
            upkeep_by_tier: vec![],
            training_tiers: Default::default(),
            final_tier: 5,
            travel: Default::default(),
            home_stockpiles: None,
            survey_cost: Default::default(),
            claim_cost: Default::default(),
            buildable: None,
            level_scaling: false,
            build_cost_multiplier: 1,
            build_duration_multiplier: 1,
            wear: Default::default(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(default)]
pub struct TravelConfig {
    pub probe_divisor: u32,
    pub probe_min: u32,
    pub base: u32,
    pub claim_extra: u32,
    pub speed: u32,
    pub min: u32,
    pub max: u32,
}

impl TravelConfig {
    pub fn probe_ticks(&self, convoy: u32) -> u32 {
        convoy
            .div_ceil(self.probe_divisor.max(1))
            .max(self.probe_min.max(1))
    }
    pub fn ticks(&self, distance: u32, kind: &crate::TransitKind) -> u32 {
        if *kind == crate::TransitKind::Survey {
            return self.probe_ticks(self.ticks(distance, &crate::TransitKind::Claim));
        }
        let extra = if *kind == crate::TransitKind::Claim {
            self.claim_extra
        } else {
            0
        };
        self.base
            .saturating_add(extra)
            .saturating_add(distance / self.speed.max(1))
            .max(self.min)
            .min(self.max)
    }
}

impl Default for TravelConfig {
    fn default() -> Self {
        Self {
            probe_divisor: 4,
            probe_min: 3,
            base: 12,
            claim_extra: 3,
            speed: 15,
            min: 15,
            max: 100,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(default)]
pub struct WearConfig {
    pub degraded: u32,
    pub offline: u32,
    pub light_rate: u32,
    pub industrial_rate: u32,
    pub datacenter_rate: u32,
    pub hazard_extra: u32,
}

impl Default for WearConfig {
    fn default() -> Self {
        Self {
            degraded: 300,
            offline: 600,
            light_rate: 1,
            industrial_rate: 2,
            datacenter_rate: 2,
            hazard_extra: 1,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, strum::IntoStaticStr)]
#[strum(serialize_all = "snake_case")]
pub enum SingularSite {
    DeepVein,
    DormantArray,
    TidalFurnace,
}

impl SingularSite {
    pub fn name(self) -> &'static str {
        match self {
            Self::DeepVein => "Deep vein",
            Self::TidalFurnace => "Tidal furnace",
            Self::DormantArray => "Dormant array",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(default)]
pub struct SkirmishConfig {
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub player_names: BTreeMap<PlayerId, String>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub hosted: bool,
    pub war: Option<crate::war::WarRules>,
    pub strategic_datacenter: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub conflict: Option<ConflictConfig>,
    pub sensor_radius: u32,
    pub window_horizon: u32,
    pub window_sample: std::num::NonZeroU32,
    pub pacify_cost: crate::ResourceStockpiles,
    pub build_cost_by_level: Vec<u32>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub family_cost_by_level: BTreeMap<crate::InfrastructureKind, Vec<u32>>,
    pub standard: BotTuning,
    pub personalities: BTreeMap<PlayerId, Personality>,
    pub reaction_ticks: std::num::NonZeroU32,
    pub bot_players: Vec<PlayerId>,
}

#[derive(
    Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema,
)]
#[serde(rename_all = "snake_case")]
pub enum Personality {
    #[default]
    Easy,
    Standard,
    Aggressor,
    TrainingOnly,
    NoAgents,
    NoResearch,
    AgentsFirst,
    ResearchFirst,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
pub struct BotTuning {
    #[serde(default)]
    pub allocation: Allocation,
    #[serde(default)]
    pub defend_contacts: bool,
    #[serde(default)]
    pub aggressive: bool,
    pub reaction_ticks: std::num::NonZeroU32,
    pub save_ticks: u32,
    #[serde(default)]
    pub training_buffer: u32,
    pub window_patience: u32,
    pub scarce_bonus: u32,
    #[serde(default)]
    pub survey_bonus: u32,
    #[serde(default)]
    pub trait_bonus: u32,
    pub array_bonus: u32,
}

#[derive(
    Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema,
)]
pub enum Allocation {
    #[default]
    Balanced,
    TrainingOnly,
    NoAgents,
    NoResearch,
    AgentsFirst,
    ResearchFirst,
}

impl Allocation {
    pub(crate) fn prioritizes_training(self) -> bool {
        matches!(self, Self::Balanced | Self::NoAgents | Self::NoResearch)
    }
}

impl Default for SkirmishConfig {
    fn default() -> Self {
        Self {
            hosted: false,
            player_names: BTreeMap::new(),
            war: None,
            strategic_datacenter: 0,
            conflict: None,
            sensor_radius: 260,
            window_horizon: 180,
            window_sample: 6.try_into().unwrap(),
            reaction_ticks: 18.try_into().unwrap(),
            bot_players: vec![],
            personalities: BTreeMap::new(),
            pacify_cost: Default::default(),
            build_cost_by_level: Vec::new(),
            family_cost_by_level: BTreeMap::new(),
            standard: BotTuning {
                allocation: Allocation::Balanced,
                defend_contacts: true,
                aggressive: false,
                reaction_ticks: 15.try_into().unwrap(),
                save_ticks: 20,
                training_buffer: 60,
                window_patience: 120,
                scarce_bonus: 60,
                survey_bonus: 60,
                trait_bonus: 0,
                array_bonus: 75,
            },
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
pub struct ConflictConfig {
    pub raid_cost: crate::ResourceStockpiles,
    pub assault_cost: crate::ResourceStockpiles,
    pub raid_strength: u32,
    pub cut_ticks: u32,
    pub garrison_per_level: u32,
    pub force_per_level: u32,
    pub assault_travel_multiplier: u32,
    pub garrison_build_ticks: u32,
}

impl BalanceConfig {
    pub fn starting_home_stockpiles(&self) -> crate::ResourceStockpiles {
        self.home_stockpiles
            .clone()
            .unwrap_or(crate::ResourceStockpiles {
                common_materials: 500,
                volatiles: 120,
                rare_materials: 60,
            })
    }

    pub fn is_full_match(&self) -> bool {
        self.skirmish.is_some() && self.mind.is_some() && self.final_tier == 5
    }

    pub fn war(&self) -> Option<&crate::war::WarRules> {
        self.skirmish.as_ref()?.war.as_ref()
    }
    pub fn conflict(&self) -> Option<&ConflictConfig> {
        self.skirmish.as_ref()?.conflict.as_ref()
    }

    pub fn travel_ticks(&self, distance: u32, kind: &crate::TransitKind) -> u32 {
        let ticks = self.travel.ticks(distance, kind);
        if matches!(
            kind,
            crate::TransitKind::Assault | crate::TransitKind::Fleet
        ) && let Some(c) = self.conflict()
        {
            ticks.saturating_mul(c.assault_travel_multiplier)
        } else {
            ticks
        }
    }
}

impl SkirmishConfig {
    pub fn tuning(&self, player: PlayerId) -> BotTuning {
        match self.personalities.get(&player).copied().unwrap_or_default() {
            Personality::Standard => self.standard,
            Personality::Aggressor => BotTuning {
                aggressive: true,
                ..self.standard
            },
            Personality::TrainingOnly => BotTuning {
                allocation: Allocation::TrainingOnly,
                ..self.standard
            },
            Personality::NoAgents => BotTuning {
                allocation: Allocation::NoAgents,
                ..self.standard
            },
            Personality::NoResearch => BotTuning {
                allocation: Allocation::NoResearch,
                ..self.standard
            },
            Personality::AgentsFirst => BotTuning {
                allocation: Allocation::AgentsFirst,
                ..self.standard
            },
            Personality::ResearchFirst => BotTuning {
                allocation: Allocation::ResearchFirst,
                ..self.standard
            },
            Personality::Easy => BotTuning::easy(self.reaction_ticks),
        }
    }
}

impl BotTuning {
    pub fn easy(reaction_ticks: std::num::NonZeroU32) -> Self {
        Self {
            allocation: Allocation::Balanced,
            defend_contacts: false,
            aggressive: false,
            reaction_ticks,
            save_ticks: 0,
            training_buffer: 0,
            window_patience: 0,
            scarce_bonus: 512,
            survey_bonus: 0,
            trait_bonus: 101,
            array_bonus: 0,
        }
    }
}

/// Percentages apply after traits. Caps apply to each family unless overridden.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(default)]
pub struct WorldRole {
    pub energy_percent: u32,
    pub capacity_percent: u32,
    pub claim_percent: u32,
    pub level_cap: u8,
    pub family_caps: BTreeMap<crate::InfrastructureKind, u8>,
    pub forbidden: Vec<crate::InfrastructureKind>,
    pub forced_hazard: bool,
}

impl Default for WorldRole {
    fn default() -> Self {
        Self {
            energy_percent: 100,
            capacity_percent: 100,
            claim_percent: 100,
            level_cap: crate::MAX_INFRASTRUCTURE_LEVEL,
            family_caps: BTreeMap::new(),
            forbidden: Vec::new(),
            forced_hazard: false,
        }
    }
}
