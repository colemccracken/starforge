//! Shared deterministic battle arithmetic, saved military state and player-facing forecasts.
pub use crate::war_rounds::*;
use crate::{InfrastructureKind, PlayerId, ResourceStockpiles, TickId};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

pub const MINIMUM_ESCORT: u32 = 1;

fn round_ticks() -> u32 {
    5
}
fn fleet_signature() -> u32 {
    4
}
fn attack_warning() -> u32 {
    40
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct WarRules {
    #[serde(default = "round_ticks")]
    pub round_ticks: u32,
    #[serde(default = "fleet_signature")]
    pub fleet_signature: u32,
    #[serde(default = "attack_warning")]
    pub attack_warning: u32,
    pub warship: UnitRule,
    pub ground_force: UnitRule,
    pub lattice: u32,
    pub capacity: u32,
    pub solar: u32,
    pub hold: u32,
    pub pacification: u32,
    pub window_percent: u32,
    pub window_min: u32,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct UnitRule {
    pub cost: ResourceStockpiles,
    pub ticks: u32,
    pub strength: u32,
    pub support: u32,
}
#[derive(
    Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, strum::IntoStaticStr,
)]
#[serde(rename_all = "snake_case")]
#[strum(serialize_all = "snake_case")]
pub enum UnitKind {
    Warship,
    GroundForce,
}
impl UnitKind {
    pub const ALL: [Self; 2] = [Self::Warship, Self::GroundForce];
    pub fn name(self) -> &'static str {
        match self {
            Self::Warship => "Warship",
            Self::GroundForce => "Ground force",
        }
    }
    pub fn factory(self) -> InfrastructureKind {
        match self {
            Self::Warship => InfrastructureKind::ShipyardRing,
            Self::GroundForce => InfrastructureKind::MilitaryWorks,
        }
    }
    pub fn rule(self, w: &WarRules) -> &UnitRule {
        match self {
            Self::Warship => &w.warship,
            Self::GroundForce => &w.ground_force,
        }
    }
}
#[derive(Clone, Copy, Default, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Forces {
    pub ships: u32,
    pub troops: u32,
}
impl Forces {
    pub(crate) fn manifest(self) -> String {
        let ships = if self.ships == 1 {
            "warship"
        } else {
            "warships"
        };
        let troops = if self.troops == 1 {
            "ground force"
        } else {
            "ground forces"
        };
        format!("{} {ships} and {} {troops}", self.ships, self.troops)
    }
    pub fn count(self, u: UnitKind) -> u32 {
        match u {
            UnitKind::Warship => self.ships,
            UnitKind::GroundForce => self.troops,
        }
    }
    pub fn plus(self, b: Self) -> Self {
        Self {
            ships: self.ships.saturating_add(b.ships),
            troops: self.troops.saturating_add(b.troops),
        }
    }
    pub fn minus(self, b: Self) -> Self {
        Self {
            ships: self.ships.saturating_sub(b.ships),
            troops: self.troops.saturating_sub(b.troops),
        }
    }
    pub(crate) fn single(unit: UnitKind, n: u32) -> Self {
        match unit {
            UnitKind::Warship => Self {
                ships: n,
                troops: 0,
            },
            UnitKind::GroundForce => Self {
                ships: 0,
                troops: n,
            },
        }
    }
}
#[derive(Clone, Default, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Garrison {
    pub forces: Forces,
    pub queue: Vec<UnitKind>,
    pub work: u32,
    pub siege: Option<Siege>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub battle: Option<Battle>,
    /// Surface fighting pauses when another sovereign challenges the supporting fleet.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suspended_landing: Option<(Battle, u64)>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub waiting: Vec<(PlayerId, Forces)>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Siege {
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub landing_deferred: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hold_ticks: Option<u32>,
    pub attacker: PlayerId,
    pub forces: Forces,
    pub capture_at: Option<TickId>,
}
#[derive(Clone, Default, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Intel {
    /// Snapshot of surface unit and site strengths after the relay falls.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub isolated_surface: Option<(u32, u32)>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub crippled: bool,
    #[serde(default)]
    pub observed_tick: Option<u64>,
    /// The blockading fleet as last observed, independent of the surface owner.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub orbital_holder: Option<OrbitalHolder>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remnant: Option<bool>,
    #[serde(default)]
    pub interception: Option<u32>,
    #[serde(default)]
    pub arsenal: bool,
    #[serde(default)]
    pub destroyed: bool,
    pub owner: Option<PlayerId>,
    pub forces: Forces,
    pub strength: Forces,
    pub fixed: Forces,
    pub used_slots: u32,
    pub cut_ticks: u32,
    pub restore_at: Option<TickId>,
    pub connected: bool,
    pub contribution: u32,
}
impl Intel {
    pub(crate) fn isolate_surface(&mut self) {
        if let Some((unit, fixed)) = self.isolated_surface {
            self.strength.troops = unit;
            self.fixed.troops = fixed;
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StageForecast {
    #[serde(default)]
    pub ticks: u32,
    pub defence_known: bool,
    pub attack: u32,
    pub defence: u32,
    pub attacker_wins: bool,
    pub attacker_losses: Forces,
    pub defender_losses: Forces,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ResultStage {
    Unknown,
    RelayCut,
    Relieved,
    BlockadeBroken,
    RepelledInOrbit,
    Blockade,
    RepelledOnSurface,
    Capture,
    Occupation,
}
impl ResultStage {
    pub(crate) fn landing_win(homeworld: bool) -> Self {
        if homeworld {
            Self::Occupation
        } else {
            Self::Capture
        }
    }

    pub(crate) fn wins_landing(self) -> bool {
        matches!(self, Self::Capture | Self::Occupation)
    }
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct BattleForecast {
    pub orbit: Option<StageForecast>,
    pub surface: Option<StageForecast>,
    pub result: ResultStage,
    pub cut_ticks: Option<u32>,
    pub hold_ticks: Option<u32>,
    pub summary: String,
    pub stale: bool,
}
fn stage(unit: UnitKind, exchange: Exchange, round_ticks: u32) -> StageForecast {
    let [attack, defence] = exchange.lines.map(Line::strength);
    let (attacker_wins, rounds, losses) = exchange.resolve();
    StageForecast {
        ticks: if defence == 0 {
            0
        } else {
            rounds.saturating_mul(round_ticks)
        },
        defence_known: true,
        attack,
        defence,
        attacker_wins,
        attacker_losses: Forces::single(unit, losses.attacker_lost),
        defender_losses: Forces::single(unit, losses.defender_lost),
    }
}
pub fn forecast(
    f: Forces,
    strength: Forces,
    intel: &Intel,
    hold: u32,
    stale: bool,
) -> BattleForecast {
    forecast_with_round_ticks(f, strength, intel, hold, stale, round_ticks())
}

pub fn forecast_with_round_ticks(
    f: Forces,
    strength: Forces,
    intel: &Intel,
    hold: u32,
    stale: bool,
    round_ticks: u32,
) -> BattleForecast {
    let (orbit, surface, result) = invasion(
        f,
        strength,
        intel,
        round_ticks,
        [Stance::Steady; 2],
        hold > 0,
    );
    let mut summary = format!("Orbit {} against {}. ", orbit.attack, orbit.defence);
    if let Some(s) = &surface {
        summary += &format!("Landing {} against {}. ", s.attack, s.defence);
    }
    summary += match result {
        ResultStage::Unknown
        | ResultStage::RelayCut
        | ResultStage::Relieved
        | ResultStage::BlockadeBroken => {
            unreachable!("ordinary invasion")
        }
        ResultStage::Capture => "The colony changes hands as soon as the landing succeeds.",
        ResultStage::Occupation => "Hold orbit and surface to capture the homeworld.",
        ResultStage::RepelledInOrbit => "The fleet will be lost with all embarked troops.",
        ResultStage::Blockade => "The fleet will blockade the relay.",
        ResultStage::RepelledOnSurface => "The landing will fail. Surviving ships will blockade.",
    };
    summary += &format!(
        " Expected fighting time {} ticks. Flights cannot be recalled.",
        orbit
            .ticks
            .saturating_add(surface.as_ref().map_or(0, |s| s.ticks))
    );
    BattleForecast {
        orbit: (orbit.defence > 0).then_some(orbit),
        surface,
        result,
        cut_ticks: None,
        hold_ticks: (result == ResultStage::Occupation).then_some(hold),
        summary,
        stale,
    }
}
/// Straight invasion without reinforcements. New engagements start steady.
pub(crate) fn invasion(
    f: Forces,
    strength: Forces,
    intel: &Intel,
    round_ticks: u32,
    stances: [Stance; 2],
    homeworld: bool,
) -> (StageForecast, Option<StageForecast>, ResultStage) {
    let resolve = |unit, stance: [Stance; 2]| {
        stage(
            unit,
            Exchange {
                lines: [
                    Line {
                        units: f.count(unit),
                        unit: strength.count(unit),
                        fixed: 0,
                        stance: stance[0],
                    },
                    Line {
                        units: intel.forces.count(unit),
                        unit: intel.strength.count(unit),
                        fixed: intel.fixed.count(unit),
                        stance: stance[1],
                    },
                ],
                remainder: [0; 2],
            },
            round_ticks,
        )
    };
    let mut orbit = resolve(UnitKind::Warship, stances);
    if !orbit.attacker_wins {
        orbit.attacker_losses.troops = f.troops;
    }
    let surface = (orbit.attacker_wins && f.troops > 0).then(|| {
        resolve(
            UnitKind::GroundForce,
            if orbit.ticks == 0 {
                stances
            } else {
                [Stance::Steady; 2]
            },
        )
    });
    let result = match &surface {
        Some(s) if s.attacker_wins => ResultStage::landing_win(homeworld),
        Some(_) => ResultStage::RepelledOnSurface,
        None if orbit.attacker_wins => ResultStage::Blockade,
        None => ResultStage::RepelledInOrbit,
    };
    (orbit, surface, result)
}
impl BattleForecast {
    pub(crate) fn unknown(f: Forces, strength: Forces) -> Self {
        let stage = |attack| StageForecast {
            ticks: 0,
            attack,
            defence_known: false,
            defence: 0,
            attacker_wins: false,
            attacker_losses: Forces::default(),
            defender_losses: Forces::default(),
        };
        Self {
            orbit: Some(stage(f.ships.saturating_mul(strength.ships))),
            surface: (f.troops > 0).then(|| stage(f.troops.saturating_mul(strength.troops))),
            result: ResultStage::Unknown,
            cut_ticks: None,
            hold_ticks: None,
            stale: false,
            summary: "Defences are unknown. Survey this world to forecast the battle.".into(),
        }
    }
}
impl InfrastructureKind {
    pub fn orbital(&self) -> bool {
        use InfrastructureKind::*;
        matches!(
            self,
            ShipyardRing | DefenseLattice | ComputePlatform | SolarArray
        )
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, strum::IntoStaticStr)]
#[strum(serialize_all = "snake_case")]
pub enum WarEvent {
    BattleStarted,
    BattleRound,
    BattleReinforced,
    BattleRetreat,
    StanceChanged,
    ExchangeMade,
    WarheadBuilt,
    StrikeLaunched,
    StrikeIntercepted,
    StrikeDisarmed,
    StrikeLanded,
    WorldCrippled,
    WorldDestroyed,
    IncidentOpened,
    IncidentResolved,
    IncidentDefaulted,
    WorldDisconnected,
    WorldReconnected,
    LocalStockDelivered,
    UnitBuilt,
    FleetLaunched,
    #[strum(serialize = "fleet_launched")]
    AttackLaunched,
    FleetArrived,
    OrbitWon,
    OrbitLost,
    BlockadeStarted,
    BlockadeLifted,
    #[strum(serialize = "blockade_lifted")]
    BlockadeWithdrawn,
    LandingWon,
    LandingLost,
    OccupationStarted,
    OccupationBroken,
    #[strum(serialize = "siege_withdrawn")]
    OccupationWithdrawn,
}

impl crate::LocationState {
    pub fn blockaded(&self) -> bool {
        self.military
            .siege
            .as_ref()
            .is_some_and(|s| s.forces.ships > 0)
    }
    pub fn working_level(&self, k: InfrastructureKind) -> u32 {
        if self.friction.outage(&k) || (k.orbital() && self.blockaded()) {
            return 0;
        }
        self.operating_level(k)
    }
    /// Operational or degraded installations, before blockade effects.
    pub(crate) fn operating_level(&self, k: InfrastructureKind) -> u32 {
        self.infrastructure
            .iter()
            .filter(|i| i.kind == k && i.condition != crate::InfrastructureCondition::Offline)
            .map(|i| u32::from(i.tier))
            .sum()
    }
    pub fn slots_used(&self) -> u32 {
        crate::infrastructure_family_kinds()
            .iter()
            .filter(|k| {
                k.orbital()
                    && (self.infrastructure.iter().any(|i| &i.kind == *k)
                        || self
                            .infrastructure_projects
                            .iter()
                            .any(|p| p.kind.infrastructure_kind() == *k))
            })
            .count() as u32
    }
}
#[derive(Clone, Default, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Support {
    pub used: u32,
    pub total: u32,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct UnitOption {
    pub unit: UnitKind,
    pub name: String,
    pub cost: crate::frame::Resources,
    pub ticks: u32,
    pub strength: u32,
    pub enabled: bool,
    pub reason: Option<String>,
    pub queued: u32,
    pub remaining_ticks: Option<u32>,
    pub supported: Support,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Slots {
    pub used: u32,
    pub total: u8,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Contest {
    pub engagement: Option<Engagement>,
    pub options: Option<ContestOptions>,
    pub hold_ticks: Option<u32>,
    pub attacker_id: PlayerId,
    pub attacker: crate::frame::Owner,
    pub stage: String,
    pub remaining_ticks: Option<u64>,
    pub forces: Option<Forces>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TierStep {
    pub tier: u8,
    pub name: String,
    pub kind: String,
    pub required_throughput: u32,
    pub required_ticks: u32,
    pub required_worlds: usize,
    pub cost: crate::frame::Resources,
    pub requirements: Vec<String>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Forecast {
    Battle(BattleForecast),
    Strike(crate::escalation::StrikeForecast),
}
impl Forecast {
    pub fn battle(self) -> Option<BattleForecast> {
        if let Self::Battle(b) = self {
            Some(b)
        } else {
            None
        }
    }
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct CommandPreview {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub window: Option<crate::frame::LaunchWindow>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    pub enabled: bool,
    pub reason: Option<String>,
    pub cost: crate::frame::Resources,
    pub ticks: Option<u32>,
    pub forecast: Option<Forecast>,
}
pub fn batch_cost(r: &ResourceStockpiles, n: u32) -> ResourceStockpiles {
    ResourceStockpiles {
        common_materials: r.common_materials.saturating_mul(n),
        volatiles: r.volatiles.saturating_mul(n),
        rare_materials: r.rare_materials.saturating_mul(n),
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct OrbitalHolder {
    pub player: PlayerId,
    pub ships: u32,
    pub strength: u32,
}
impl Intel {
    fn hostile_blockade(&self, attacker: PlayerId) -> Option<OrbitalHolder> {
        self.orbital_holder
            .filter(|holder| holder.player != attacker && self.owner != Some(attacker))
    }
    pub fn orbital_defence_against(&self, attacker: PlayerId) -> u32 {
        self.hostile_blockade(attacker).map_or_else(
            || self.orbital_defence(),
            |holder| holder.ships.saturating_mul(holder.strength),
        )
    }
    pub(crate) fn use_hostile_blockade(&mut self, attacker: PlayerId) {
        if let Some(holder) = self.hostile_blockade(attacker) {
            self.forces.ships = holder.ships;
            self.strength.ships = holder.strength;
            self.fixed.ships = 0;
        }
    }
    pub fn orbital_defence(&self) -> u32 {
        self.forces
            .ships
            .saturating_mul(self.strength.ships)
            .saturating_add(self.fixed.ships)
    }
    pub fn surface_defence(&self) -> u32 {
        self.forces
            .troops
            .saturating_mul(self.strength.troops)
            .saturating_add(self.fixed.troops)
    }
}
