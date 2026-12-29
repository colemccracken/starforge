use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use strum::{EnumIter, IntoStaticStr};

use crate::{LocationConnection, MatchSeed, PlayerId, StartingLocation, TickId};

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct GameState {
    pub tick_id: TickId,
    #[serde(default)]
    pub last_incident: u32,
    pub rng_state: u64,
    pub players: Vec<PlayerState>,
    pub locations: Vec<LocationState>,
    pub connections: Vec<LocationConnection>,
    pub transits: Vec<TransitState>,
    pub victory: VictoryState,
}

impl GameState {
    pub fn new(
        player_ids: Vec<PlayerId>,
        seed: MatchSeed,
        starting_locations: Vec<StartingLocation>,
        connections: Vec<LocationConnection>,
        balance: &crate::BalanceConfig,
    ) -> Self {
        let mut state = Self {
            tick_id: TickId::default(),
            last_incident: 0,
            rng_state: seed.as_u64(),
            players: player_ids.into_iter().map(PlayerState::new).collect(),
            locations: starting_locations
                .into_iter()
                .map(|loc| LocationState::from_seed(loc, balance))
                .collect(),
            connections,
            transits: Vec::new(),
            victory: VictoryState::Ongoing,
        };
        state.recompute_economy(balance);
        state
    }

    pub fn next_random_u64(&mut self) -> u64 {
        self.rng_state = self.rng_state.wrapping_add(0x9e3779b97f4a7c15);

        let mut z = self.rng_state;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);

        z ^ (z >> 31)
    }

    pub fn recompute_economy(&mut self, balance: &crate::BalanceConfig) {
        for location in &mut self.locations {
            let owner = self
                .players
                .iter()
                .find(|p| Some(p.player_id) == location.controller);
            location.economy = compute_location_economy(location, balance, self.tick_id.0, owner);
        }

        for player in &mut self.players {
            let connected_owned_locations: Vec<&LocationState> = self
                .locations
                .iter()
                .filter(|location| {
                    location.controller == Some(player.player_id)
                        && location.territory == TerritoryState::Owned
                        && location.economy.connected_to_empire
                })
                .collect();
            let disconnected_owned_location_ids = self
                .locations
                .iter()
                .filter(|location| {
                    location.controller == Some(player.player_id)
                        && location.territory == TerritoryState::Owned
                        && !location.economy.connected_to_empire
                })
                .map(|location| location.location_id)
                .collect();

            player.economy = PlayerEconomyState {
                total_connected_energy: connected_owned_locations
                    .iter()
                    .map(|location| location.economy.generated_energy)
                    .sum(),
                total_connected_datacenter_capacity: connected_owned_locations
                    .iter()
                    .map(|location| location.economy.datacenter_capacity)
                    .sum(),
                usable_throughput: connected_owned_locations
                    .iter()
                    .map(|location| location.economy.empire_usable_throughput)
                    .sum(),
                connected_stockpiles: connected_owned_locations.iter().fold(
                    player.treasury.clone(),
                    |mut total, location| {
                        total.add_assign(&location.stockpiles);
                        total
                    },
                ),
                disconnected_owned_location_ids,
            };
            if balance.pooled_compute {
                player.economy.usable_throughput = player
                    .economy
                    .total_connected_energy
                    .min(player.economy.total_connected_datacenter_capacity);
            }
            player.update_priority(balance);
            player.throughput.available = player.economy.usable_throughput;
        }
    }

    pub fn advance_resource_extraction(&mut self, balance: &crate::BalanceConfig) {
        for location in &mut self.locations {
            // This tick pays the previously quoted income. Recompute the next quote below.
            location.retooling_ticks = location.retooling_ticks.saturating_sub(1);
            if location.territory != TerritoryState::Owned || location.controller.is_none() {
                continue;
            }

            if balance.friction.is_none()
                && (location.relay_restore_at.is_some() || location.blockaded())
            {
                continue;
            }
            if balance.friction.is_some() && location.economy.connected_to_empire {
                let p = self
                    .players
                    .iter_mut()
                    .find(|p| Some(p.player_id) == location.controller)
                    .expect("owned world has a player");
                p.treasury.add_assign(&location.economy.extraction_output);
                // Starting supplies and unit refunds also enter the network. A returning
                // world's isolated balance is delivered and logged by sync_isolation.
                if !location.friction.isolated {
                    p.treasury
                        .add_assign(&std::mem::take(&mut location.stockpiles));
                }
                continue;
            }
            location
                .stockpiles
                .add_assign(&location.economy.extraction_output);
        }

        self.recompute_economy(balance);
    }

    pub(crate) fn normalize_infrastructure_families(&mut self, balance: &crate::BalanceConfig) {
        for location in &mut self.locations {
            normalize_location_infrastructure(location, &balance.wear);
        }

        self.recompute_economy(balance);
    }

    pub(crate) fn next_transit_id(&self) -> u32 {
        self.transits
            .iter()
            .map(|transit| transit.transit_id)
            .max()
            .unwrap_or(0)
            .saturating_add(1)
    }

    pub(crate) fn resolve_arrived_transits(&mut self) -> Vec<TransitState> {
        let mut arrived = Vec::new();
        let mut in_flight = Vec::with_capacity(self.transits.len());

        for transit in std::mem::take(&mut self.transits) {
            if transit.eta_tick <= self.tick_id {
                arrived.push(transit);
            } else {
                in_flight.push(transit);
            }
        }

        self.transits = in_flight;
        arrived
    }

    pub(crate) fn advance_infrastructure_projects(
        &mut self,
        balance: &crate::BalanceConfig,
    ) -> Vec<InfrastructureProjectCompletion> {
        let mut completions = Vec::new();

        for location in &mut self.locations {
            if location.infrastructure_projects.is_empty() {
                continue;
            }

            let bonus = self
                .players
                .iter()
                .find(|p| {
                    Some(p.player_id) == location.controller && location.economy.connected_to_empire
                })
                .map_or(0, |p| p.construction_bonus(balance.mind.as_ref()));
            for project in &mut location.infrastructure_projects {
                if matches!(project.kind, InfrastructureProjectKind::Recycle { .. })
                    && (location.military.siege.is_some()
                        || location.military.battle.is_some()
                        || location.territory != TerritoryState::Owned
                        || !location.contesting_players.is_empty())
                {
                    continue;
                }
                let work = if matches!(project.kind, InfrastructureProjectKind::Development { .. })
                {
                    crate::mind::work(self.tick_id.0, 1, 100 + bonus)
                } else {
                    1
                };
                project.remaining_ticks = project.remaining_ticks.saturating_sub(work);
            }

            let mut changed_families = false;
            let mut removed = Vec::new();
            let mut remaining_projects = Vec::with_capacity(location.infrastructure_projects.len());
            for project in std::mem::take(&mut location.infrastructure_projects) {
                if project.remaining_ticks == 0 {
                    match project.kind {
                        InfrastructureProjectKind::Repair {
                            infrastructure_kind,
                            target_index,
                        } => {
                            if let Some(infrastructure) = location
                                .infrastructure
                                .get_mut(target_index)
                                .filter(|infrastructure| infrastructure.kind == infrastructure_kind)
                            {
                                infrastructure.condition = InfrastructureCondition::Operational;
                                infrastructure.wear = 0;
                                location
                                    .crippled_families
                                    .retain(|k| k != &infrastructure_kind);
                                completions.push(InfrastructureProjectCompletion {
                                    location_id: location.location_id,
                                    kind: infrastructure_kind.clone(),
                                    project_kind: InfrastructureProjectKind::Repair {
                                        infrastructure_kind,
                                        target_index,
                                    },
                                });
                            }
                        }
                        InfrastructureProjectKind::Recycle {
                            ref infrastructure_kind,
                            ref refund,
                        } => {
                            removed.push(infrastructure_kind.clone());
                            location.installed_cost.remove(infrastructure_kind);
                            location
                                .crippled_families
                                .retain(|k| k != infrastructure_kind);
                            if location.friction.outage(infrastructure_kind) {
                                location.friction.outage = None;
                            }
                            match infrastructure_kind {
                                InfrastructureKind::StrategicArsenal => {
                                    location.friction.warheads = 0
                                }
                                InfrastructureKind::MiningSite => {
                                    location.mining_focus = None;
                                    location.retooling_ticks = 0;
                                }
                                _ => {}
                            }
                            location.stockpiles.add_assign(refund);
                            completions.push(InfrastructureProjectCompletion {
                                location_id: location.location_id,
                                kind: infrastructure_kind.clone(),
                                project_kind: project.kind,
                            });
                        }
                        InfrastructureProjectKind::Development {
                            infrastructure_kind,
                            paid,
                        } => {
                            let mut total = location.invested(balance, &infrastructure_kind);
                            total.add_assign(&paid);
                            location
                                .installed_cost
                                .insert(infrastructure_kind.clone(), total);
                            if let Some(infrastructure) = location
                                .infrastructure
                                .iter_mut()
                                .find(|infrastructure| infrastructure.kind == infrastructure_kind)
                            {
                                infrastructure.tier = infrastructure
                                    .tier
                                    .saturating_add(1)
                                    .min(MAX_INFRASTRUCTURE_LEVEL);
                            } else {
                                location.infrastructure.push(InfrastructureState {
                                    kind: infrastructure_kind.clone(),
                                    tier: infrastructure_kind.min_level(),
                                    condition: InfrastructureCondition::Operational,
                                    wear: 0,
                                });
                                changed_families = balance.spatial;
                                if infrastructure_kind == InfrastructureKind::MiningSite {
                                    location.retooling_ticks = 0;
                                    location.mining_focus = Some(location.best_material());
                                }
                            }
                            completions.push(InfrastructureProjectCompletion {
                                location_id: location.location_id,
                                kind: infrastructure_kind.clone(),
                                project_kind: InfrastructureProjectKind::Development {
                                    infrastructure_kind,
                                    paid,
                                },
                            });
                        }
                    }
                } else {
                    remaining_projects.push(project);
                }
            }

            location.infrastructure_projects = remaining_projects;
            if !removed.is_empty() {
                location
                    .infrastructure
                    .retain(|i| !removed.contains(&i.kind));
                changed_families = true;
            }
            if changed_families {
                // Reindex pending repairs after all of this tick's completions.
                normalize_location_infrastructure(location, &balance.wear);
            }
        }

        if !completions.is_empty() {
            self.recompute_economy(balance);
        }

        completions
    }

    pub(crate) fn advance_infrastructure_wear(
        &mut self,
        balance: &crate::BalanceConfig,
    ) -> Vec<InfrastructureConditionChange> {
        let mut changes = Vec::new();

        for location in &mut self.locations {
            if location.territory != TerritoryState::Owned || location.controller.is_none() {
                continue;
            }

            let owner = self
                .players
                .iter()
                .find(|p| Some(p.player_id) == location.controller);
            let healing = owner
                .filter(|_| location.economy.connected_to_empire)
                .map_or(0, |p| {
                    p.tech(balance.mind.as_ref(), crate::mind::Bonus::SelfHealing)
                });
            let reduction = owner.map_or(0, |p| {
                let m = balance.mind.as_ref();
                let maintenance = if location.economy.connected_to_empire {
                    p.agent_bonus(m, crate::mind::AgentKind::MaintenanceOverseer)
                } else {
                    0
                };
                if balance.friction.is_some() && !location.economy.connected_to_empire {
                    0
                } else {
                    maintenance + p.tech(m, crate::mind::Bonus::ReliabilitySystems)
                }
            });
            let bunker_reduction = owner
                .filter(|_| location.economy.connected_to_empire)
                .map_or(0, |p| {
                    p.tech(balance.mind.as_ref(), crate::mind::Bonus::HardenedBunkers)
                });
            let has_environmental_hazard = location.has_environmental_hazard;
            for infrastructure in &mut location.infrastructure {
                let reduction = if infrastructure.kind == InfrastructureKind::MilitaryWorks {
                    reduction + bunker_reduction
                } else {
                    reduction
                };
                let previous_condition = infrastructure.condition.clone();
                infrastructure.wear = if healing > 0 {
                    infrastructure.wear.saturating_sub(healing)
                } else {
                    infrastructure.wear.saturating_add(crate::mind::work(
                        self.tick_id.0,
                        infrastructure_wear_rate(
                            has_environmental_hazard,
                            &infrastructure.kind,
                            &balance.wear,
                        ),
                        100u32.saturating_sub(reduction),
                    ))
                };
                infrastructure.condition = condition_for_wear(infrastructure.wear, &balance.wear);

                if infrastructure.condition != previous_condition {
                    changes.push(InfrastructureConditionChange {
                        location_id: location.location_id,
                        kind: infrastructure.kind.clone(),
                        condition: infrastructure.condition.clone(),
                    });
                }
            }
        }

        if !changes.is_empty() {
            self.recompute_economy(balance);
        }

        changes
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlayerState {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub queue: Vec<crate::frame::QueuedOrder>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub elimination_worlds: Vec<usize>,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub next_incident_tick: u64,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub treasury: ResourceStockpiles,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub opening_steps: u8,
    pub player_id: PlayerId,
    pub model_tier: u8,
    pub economy: PlayerEconomyState,
    pub throughput: ThroughputBudget,
    pub research: PlayerResearchState,
    pub visibility: VisibilityState,
    pub training: Option<TrainingRunState>,
    pub defeated: bool,
    pub agents: Vec<AgentAssignment>,
}

impl PlayerState {
    pub(crate) fn update_priority(&mut self, balance: &crate::BalanceConfig) {
        if balance.automatic_priority {
            let throughput = self.economy.usable_throughput;
            let upkeep = balance
                .upkeep_by_tier
                .get(usize::from(self.model_tier.saturating_sub(1)))
                .copied()
                .unwrap_or(0)
                .min(throughput);
            self.throughput.reserved_for_model_upkeep = upkeep;
            if balance.mind.is_some() {
                return;
            }
            self.throughput.reserved_for_training = self.training.as_ref().map_or(0, |run| {
                run.required_training_throughput.min(throughput - upkeep)
            });
        }
    }

    pub fn new(player_id: PlayerId) -> Self {
        Self {
            player_id,
            next_incident_tick: 0,
            queue: Vec::new(),
            elimination_worlds: Vec::new(),
            treasury: Default::default(),
            opening_steps: 0,
            model_tier: 1,
            economy: PlayerEconomyState::default(),
            throughput: ThroughputBudget::default(),
            research: PlayerResearchState::default(),
            visibility: VisibilityState::default(),
            training: None,
            defeated: false,
            agents: Vec::new(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocationState {
    pub deposits: crate::mining::Deposits,
    pub mining_focus: Option<crate::session::exchange::Material>,
    #[serde(default)]
    pub retooling_ticks: u32,
    /// Cumulative price of installed levels, including the original value of seeded installations.
    #[serde(default)]
    pub installed_cost: BTreeMap<InfrastructureKind, ResourceStockpiles>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub crippled_families: Vec<InfrastructureKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_impact: Option<crate::escalation::Impact>,
    #[serde(default)]
    pub friction: crate::escalation::LocalState,
    #[serde(default)]
    pub military: crate::war::Garrison,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub relay_restore_at: Option<TickId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub site: Option<crate::config::SingularSite>,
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
    pub infrastructure: Vec<InfrastructureState>,
    pub infrastructure_projects: Vec<InfrastructureProjectState>,
    pub economy: LocationEconomyState,
    pub stockpiles: ResourceStockpiles,
    pub hostile_remnant: Option<HostileRemnantSeed>,
    #[serde(default)]
    pub contesting_players: Vec<PlayerId>,
    #[serde(default)]
    pub takeover_attacker: Option<PlayerId>,
    #[serde(default)]
    pub takeover_ticks_remaining: u32,
    #[serde(default)]
    pub pacification_ticks_remaining: u32,
}

impl LocationState {
    pub fn furnace_output_pct(&self, tick: u64) -> Option<u32> {
        self.furnace_pct_for(self.site?, tick)
    }
    pub(crate) fn furnace_pct_for(
        &self,
        site: crate::config::SingularSite,
        tick: u64,
    ) -> Option<u32> {
        if site != crate::config::SingularSite::TidalFurnace {
            return None;
        }
        let angle = self.orbit?.angle(tick);
        Some(50 + angle.min(360_000 - angle) / 1800)
    }

    fn from_seed(location: StartingLocation, balance: &crate::BalanceConfig) -> Self {
        let wear = &balance.wear;
        let stockpiles = if location.homeworld_of.is_some() {
            balance.starting_home_stockpiles()
        } else {
            initial_stockpiles(&location)
        };
        let infrastructure = normalize_infrastructure_family_states(
            location
                .starting_infrastructure
                .into_iter()
                .map(|seed| InfrastructureState::from_seed(seed, wear))
                .collect(),
            wear,
        );

        Self {
            deposits: crate::mining::Deposits::generate(
                &location.kind,
                &location.resource_richness,
                &location.energy_potential,
                location.homeworld_of.is_some(),
            ),
            retooling_ticks: 0,
            mining_focus: None,
            installed_cost: Default::default(),
            crippled_families: Vec::new(),
            last_impact: None,
            friction: Default::default(),
            military: Default::default(),
            relay_restore_at: None,
            site: location.site,
            orbit: location.orbit,
            location_id: location.location_id,
            name: location.name,
            kind: location.kind,
            resource_richness: location.resource_richness,
            energy_potential: location.energy_potential,
            build_capacity: location.build_capacity,
            strategic_position: location.strategic_position,
            territory: location.territory,
            controller: location.controller,
            homeworld_of: location.homeworld_of,
            relay_status: location.relay_status,
            orbital_slots: location.orbital_slots,
            has_environmental_hazard: location.has_environmental_hazard,
            infrastructure,
            infrastructure_projects: Vec::new(),
            economy: LocationEconomyState::default(),
            stockpiles,
            hostile_remnant: location.hostile_remnant,
            contesting_players: Vec::new(),
            takeover_attacker: None,
            takeover_ticks_remaining: 0,
            pacification_ticks_remaining: 0,
        }
    }
}

pub(crate) fn normalize_location_infrastructure(
    location: &mut LocationState,
    wear: &crate::WearConfig,
) {
    location.infrastructure =
        normalize_infrastructure_family_states(std::mem::take(&mut location.infrastructure), wear);

    for project in &mut location.infrastructure_projects {
        if let InfrastructureProjectKind::Repair {
            infrastructure_kind,
            target_index,
        } = &mut project.kind
            && let Some(index) = location
                .infrastructure
                .iter()
                .position(|infrastructure| infrastructure.kind == *infrastructure_kind)
        {
            *target_index = index;
        }
    }
}

fn normalize_infrastructure_family_states(
    infrastructure: Vec<InfrastructureState>,
    wear: &crate::WearConfig,
) -> Vec<InfrastructureState> {
    let mut merged = BTreeMap::<InfrastructureKind, InfrastructureState>::new();

    for segment in infrastructure {
        let kind = segment.kind.clone();
        let entry = merged.entry(kind.clone()).or_insert(InfrastructureState {
            kind,
            tier: 0,
            condition: InfrastructureCondition::Operational,
            wear: 0,
        });

        entry.tier = entry
            .tier
            .saturating_add(segment.tier)
            .min(MAX_INFRASTRUCTURE_LEVEL);
        entry.wear = entry.wear.max(segment.wear);
        entry.condition = condition_for_wear(entry.wear, wear);
    }

    let mut normalized = Vec::with_capacity(merged.len());
    for kind in infrastructure_family_kinds() {
        if let Some(segment) = merged.remove(kind) {
            normalized.push(segment);
        }
    }
    normalized.extend(merged.into_values());
    normalized
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransitState {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub salvo: Option<crate::escalation::Salvo>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub warned: Vec<PlayerId>,
    #[serde(default)]
    pub forces: Option<crate::war::Forces>,
    /// Strength is committed at launch, even if the origin later changes hands.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub force: Option<u32>,
    /// Stable contact number for each seat that has seen this flight.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub contact_ids: BTreeMap<PlayerId, u32>,
    #[serde(default)]
    pub depart_tick: TickId,
    pub transit_id: u32,
    pub player_id: PlayerId,
    pub origin_id: u32,
    pub destination_id: u32,
    pub eta_tick: TickId,
    pub kind: TransitKind,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct VisibilityState {
    #[serde(default)]
    pub surveys: BTreeMap<u32, crate::war::Intel>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub announced_sites: Vec<u32>,
    /// Last relay identified by this seat's surveys during an announced run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tracked_training_relay: Option<u32>,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub last_contact_id: u32,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sighted_rival_worlds: Vec<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rival_home: Option<u32>,
    pub surveyed_location_ids: Vec<u32>,
    pub observed_location_ids: Vec<u32>,
    pub stale_location_ids: Vec<u32>,
    pub contested_location_ids: Vec<u32>,
}

impl VisibilityState {
    pub fn mark_surveyed(&mut self, location_id: u32) {
        push_unique_sorted(&mut self.surveyed_location_ids, location_id);
        push_unique_sorted(&mut self.observed_location_ids, location_id);
        self.stale_location_ids
            .retain(|known_id| *known_id != location_id);
    }

    pub fn mark_contested(&mut self, location_id: u32) {
        self.mark_surveyed(location_id);
        push_unique_sorted(&mut self.contested_location_ids, location_id);
    }

    pub fn refresh_owned_and_contested(
        &mut self,
        owned_location_ids: &[u32],
        contested_location_ids: &[u32],
    ) {
        let mut observed_location_ids = owned_location_ids.to_vec();
        observed_location_ids.extend(contested_location_ids.iter().copied());
        observed_location_ids.sort_unstable();
        observed_location_ids.dedup();

        for location_id in &observed_location_ids {
            push_unique_sorted(&mut self.surveyed_location_ids, *location_id);
        }

        self.observed_location_ids = observed_location_ids;
        self.contested_location_ids = contested_location_ids.to_vec();
        self.contested_location_ids.sort_unstable();
        self.contested_location_ids.dedup();
        self.stale_location_ids = self
            .surveyed_location_ids
            .iter()
            .copied()
            .filter(|location_id| !self.observed_location_ids.contains(location_id))
            .collect();
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlayerStateView {
    pub tick_id: TickId,
    pub player_id: PlayerId,
    pub model_tier: u8,
    pub economy: PlayerEconomyState,
    pub throughput: ThroughputBudget,
    pub research: PlayerResearchState,
    pub training: Option<TrainingRunState>,
    pub defeated: bool,
    pub visibility: VisibilityState,
    pub locations: Vec<LocationView>,
    pub routes: Vec<LocationConnection>,
    pub transits: Vec<TransitView>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocationView {
    pub location_id: u32,
    pub name: String,
    pub visibility: LocationVisibility,
    pub territory: TerritoryState,
    pub controller: Option<PlayerId>,
    pub contesting_players: Option<Vec<PlayerId>>,
    pub pacification_ticks_remaining: Option<u32>,
    pub kind: Option<LocationKind>,
    pub resource_richness: Option<ResourceRichness>,
    pub energy_potential: Option<EnergyPotential>,
    pub build_capacity: Option<BuildCapacity>,
    pub relay_status: Option<RelayStatus>,
    pub orbital_slots: Option<u8>,
    pub has_environmental_hazard: Option<bool>,
    pub infrastructure: Option<Vec<InfrastructureFamilyView>>,
    pub infrastructure_projects: Option<Vec<InfrastructureProjectView>>,
    pub economy: Option<LocationEconomyState>,
    pub stockpiles: Option<ResourceStockpiles>,
    pub hostile_remnant_present: Option<bool>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, EnumIter, IntoStaticStr)]
#[strum(serialize_all = "snake_case")]
pub enum LocationVisibility {
    Owned,
    Observed,
    Surveyed,
    Obscured,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransitView {
    pub transit_id: u32,
    pub origin_id: u32,
    pub destination_id: u32,
    pub eta_tick: TickId,
    pub kind: TransitKind,
}

#[derive(
    Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, EnumIter, IntoStaticStr,
)]
#[strum(serialize_all = "snake_case")]
pub enum TransitKind {
    Survey,
    Pacification,
    Claim,
    Raid,
    Assault,
    StrategicStrike,
    Fleet,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ThroughputBudget {
    pub reserved_for_model_upkeep: u32,
    pub reserved_for_training: u32,
    pub reserved_for_research: u32,
    pub reserved_for_agents: u32,
    pub available: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct TrainingRunState {
    #[serde(default, skip_serializing_if = "is_zero")]
    pub exposure_used: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub stalled: bool,
    pub target_tier: u8,
    pub progress_ticks: u32,
    pub required_ticks: u32,
    pub required_training_throughput: u32,
    #[serde(default)]
    pub ascension_site_location_id: Option<u32>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlayerResearchState {
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub levels: BTreeMap<crate::mind::Track, u8>,
    /// Exact projects on each track. A missing entry uses the old level-and-alternative save format.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub completed: BTreeMap<crate::mind::Track, BTreeSet<String>>,
    /// Derived on completion and load. Only the actual purchases belong in saves.
    #[serde(skip)]
    pub gains: BTreeMap<crate::mind::Track, BTreeMap<crate::mind::Bonus, u32>>,
    /// Earlier saves completed one project per level, optionally the alternate.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub alternatives: BTreeMap<crate::mind::Track, BTreeSet<u8>>,
    pub industry_level: u8,
    pub models_level: u8,
    pub warfare_level: u8,
    pub resilience_level: u8,
    /// In start order, including paused projects.
    pub projects: Vec<ResearchProjectState>,
}

impl PlayerResearchState {
    pub(crate) fn has_project(&self, branch: ResearchBranch) -> bool {
        self.projects.iter().any(|p| p.branch == branch)
    }

    pub fn level_for(&self, branch: ResearchBranch) -> u8 {
        match branch {
            ResearchBranch::Technology(track) => self.levels.get(&track).copied().unwrap_or(0),
            ResearchBranch::Industry => self.industry_level,
            ResearchBranch::Models => self.models_level,
            ResearchBranch::Warfare => self.warfare_level,
            ResearchBranch::Resilience => self.resilience_level,
        }
    }

    pub fn set_level(&mut self, branch: ResearchBranch, level: u8) {
        match branch {
            ResearchBranch::Technology(track) => {
                self.levels.insert(track, level);
            }
            ResearchBranch::Industry => self.industry_level = level,
            ResearchBranch::Models => self.models_level = level,
            ResearchBranch::Warfare => self.warfare_level = level,
            ResearchBranch::Resilience => self.resilience_level = level,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResearchProjectState {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub technology: Option<String>,
    /// When technology is absent, older saves identify the project by this flag.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub alternative: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub paused: bool,
    pub branch: ResearchBranch,
    pub target_level: u8,
    pub progress_ticks: u32,
    pub required_ticks: u32,
    pub required_research_throughput: u32,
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
    EnumIter,
    IntoStaticStr,
)]
#[strum(serialize_all = "snake_case")]
pub enum ResearchBranch {
    Technology(crate::mind::Track),
    Industry,
    Models,
    Warfare,
    Resilience,
}

impl ResearchBranch {
    pub(crate) fn track(self) -> Option<crate::mind::Track> {
        match self {
            Self::Technology(track) => Some(track),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct AgentAssignment {
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub suspended: bool,
    pub role: String,
    pub scope: String,
    pub reserved_throughput: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct InfrastructureSeed {
    pub kind: InfrastructureKind,
    pub tier: u8,
    pub starts_online: bool,
    pub starts_damaged: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct InfrastructureState {
    pub kind: InfrastructureKind,
    pub tier: u8,
    pub condition: InfrastructureCondition,
    pub wear: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct InfrastructureProjectState {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started_at: Option<TickId>,
    pub kind: InfrastructureProjectKind,
    pub remaining_ticks: u32,
    pub total_ticks: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
pub enum InfrastructureProjectKind {
    Recycle {
        infrastructure_kind: InfrastructureKind,
        refund: ResourceStockpiles,
    },
    Repair {
        infrastructure_kind: InfrastructureKind,
        #[serde(default)]
        target_index: usize,
    },
    Development {
        paid: ResourceStockpiles,
        infrastructure_kind: InfrastructureKind,
    },
}

impl InfrastructureProjectKind {
    pub fn infrastructure_kind(&self) -> &InfrastructureKind {
        match self {
            Self::Repair {
                infrastructure_kind,
                ..
            }
            | Self::Recycle {
                infrastructure_kind,
                ..
            }
            | Self::Development {
                infrastructure_kind,
                ..
            } => infrastructure_kind,
        }
    }

    pub const fn view_kind(&self) -> InfrastructureProjectViewKind {
        match self {
            Self::Repair { .. } => InfrastructureProjectViewKind::Repair,
            Self::Development { .. } => InfrastructureProjectViewKind::Development,
            Self::Recycle { .. } => InfrastructureProjectViewKind::Recycle,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct InfrastructureFamilyView {
    pub kind: InfrastructureKind,
    pub level: u8,
    pub max_level: u8,
    pub operational_levels: u8,
    pub degraded_levels: u8,
    pub offline_levels: u8,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct InfrastructureProjectView {
    pub kind: InfrastructureKind,
    pub project_kind: InfrastructureProjectViewKind,
    pub remaining_ticks: u32,
    pub total_ticks: u32,
    pub target_level: u8,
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
    EnumIter,
    IntoStaticStr,
)]
#[strum(serialize_all = "snake_case")]
pub enum InfrastructureProjectViewKind {
    Recycle,
    Repair,
    Development,
}

impl InfrastructureState {
    fn from_seed(seed: InfrastructureSeed, wear: &crate::WearConfig) -> Self {
        let condition = if !seed.starts_online {
            InfrastructureCondition::Offline
        } else if seed.starts_damaged {
            InfrastructureCondition::Degraded
        } else {
            InfrastructureCondition::Operational
        };

        Self {
            kind: seed.kind,
            tier: seed.tier,
            wear: initial_wear_for_condition(&condition, wear),
            condition,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct InfrastructureConditionChange {
    pub location_id: u32,
    pub kind: InfrastructureKind,
    pub condition: InfrastructureCondition,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct InfrastructureProjectCompletion {
    pub location_id: u32,
    pub kind: InfrastructureKind,
    pub project_kind: InfrastructureProjectKind,
}

pub const MAX_INFRASTRUCTURE_LEVEL: u8 = 4;

const INFRASTRUCTURE_FAMILY_KINDS: [InfrastructureKind; 10] = [
    InfrastructureKind::DefenseLattice,
    InfrastructureKind::ComputePlatform,
    InfrastructureKind::SolarArray,
    InfrastructureKind::MiningSite,
    InfrastructureKind::EnergyProducer,
    InfrastructureKind::Datacenter,
    InfrastructureKind::ShipyardRing,
    InfrastructureKind::MilitaryWorks,
    InfrastructureKind::StrategicArsenal,
    InfrastructureKind::AscensionComplex,
];

pub fn infrastructure_family_kinds() -> &'static [InfrastructureKind] {
    &INFRASTRUCTURE_FAMILY_KINDS
}

pub fn infrastructure_family_level(
    infrastructure: &[InfrastructureState],
    kind: InfrastructureKind,
) -> u8 {
    infrastructure
        .iter()
        .filter(|infrastructure| infrastructure.kind == kind)
        .fold(0_u8, |level, infrastructure| {
            level.saturating_add(infrastructure.tier)
        })
        .min(MAX_INFRASTRUCTURE_LEVEL)
}

pub fn infrastructure_family_view(
    infrastructure: &[InfrastructureState],
    kind: InfrastructureKind,
) -> Option<InfrastructureFamilyView> {
    let mut operational_levels = 0_u8;
    let mut degraded_levels = 0_u8;
    let mut offline_levels = 0_u8;

    for segment in infrastructure.iter().filter(|segment| segment.kind == kind) {
        match segment.condition {
            InfrastructureCondition::Operational => {
                operational_levels = operational_levels.saturating_add(segment.tier);
            }
            InfrastructureCondition::Degraded => {
                degraded_levels = degraded_levels.saturating_add(segment.tier);
            }
            InfrastructureCondition::Offline => {
                offline_levels = offline_levels.saturating_add(segment.tier);
            }
        }
    }

    let level = operational_levels
        .saturating_add(degraded_levels)
        .saturating_add(offline_levels);
    if level == 0 {
        return None;
    }

    Some(InfrastructureFamilyView {
        kind,
        level,
        max_level: MAX_INFRASTRUCTURE_LEVEL,
        operational_levels,
        degraded_levels,
        offline_levels,
    })
}

pub fn grouped_infrastructure_families(
    infrastructure: &[InfrastructureState],
) -> Vec<InfrastructureFamilyView> {
    infrastructure_family_kinds()
        .iter()
        .filter_map(|kind| infrastructure_family_view(infrastructure, kind.clone()))
        .collect()
}

pub fn has_max_infrastructure_level(
    infrastructure: &[InfrastructureState],
    kind: InfrastructureKind,
) -> bool {
    infrastructure_family_level(infrastructure, kind) >= MAX_INFRASTRUCTURE_LEVEL
}

pub fn has_queued_infrastructure_family_project(
    projects: &[InfrastructureProjectState],
    kind: InfrastructureKind,
) -> bool {
    projects
        .iter()
        .any(|project| project.kind.infrastructure_kind() == &kind)
}

pub fn select_infrastructure_repair_target(
    infrastructure: &[InfrastructureState],
    kind: InfrastructureKind,
    blocked_target_indices: &[usize],
) -> Option<(usize, InfrastructureCondition)> {
    infrastructure
        .iter()
        .enumerate()
        .filter(|(index, infrastructure)| {
            infrastructure.kind == kind
                && infrastructure.condition != InfrastructureCondition::Operational
                && !blocked_target_indices.contains(index)
        })
        .min_by_key(|(index, infrastructure)| {
            let severity = match infrastructure.condition {
                InfrastructureCondition::Offline => 0_u8,
                InfrastructureCondition::Degraded => 1_u8,
                InfrastructureCondition::Operational => 2_u8,
            };
            (severity, *index)
        })
        .map(|(index, infrastructure)| (index, infrastructure.condition.clone()))
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct HostileRemnantSeed {
    pub kind: HostileRemnantKind,
    pub threat_level: ThreatLevel,
    pub holds_orbital_defenses: bool,
    pub holds_surface_defenses: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlayerEconomyState {
    pub total_connected_energy: u32,
    pub total_connected_datacenter_capacity: u32,
    pub usable_throughput: u32,
    pub connected_stockpiles: ResourceStockpiles,
    pub disconnected_owned_location_ids: Vec<u32>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct LocationEconomyState {
    pub generated_energy: u32,
    pub datacenter_capacity: u32,
    pub local_usable_throughput: u32,
    pub empire_usable_throughput: u32,
    pub extraction_output: ResourceStockpiles,
    pub connected_to_empire: bool,
}

#[derive(
    schemars::JsonSchema,
    Clone,
    Debug,
    Default,
    PartialEq,
    Eq,
    PartialOrd,
    Ord,
    Serialize,
    Deserialize,
)]
pub struct ResourceStockpiles {
    pub common_materials: u32,
    pub volatiles: u32,
    pub rare_materials: u32,
}

impl ResourceStockpiles {
    pub fn add_assign(&mut self, other: &Self) {
        self.common_materials = self.common_materials.saturating_add(other.common_materials);
        self.volatiles = self.volatiles.saturating_add(other.volatiles);
        self.rare_materials = self.rare_materials.saturating_add(other.rare_materials);
    }

    pub(crate) fn shortfall(&self, cost: &Self) -> Option<crate::ValidationError> {
        for (name, have, need) in [
            (
                "common materials",
                self.common_materials,
                cost.common_materials,
            ),
            ("volatiles", self.volatiles, cost.volatiles),
            ("rare materials", self.rare_materials, cost.rare_materials),
        ] {
            if have < need {
                return Some(crate::ValidationError::new(
                    "insufficient_materials",
                    format!("Not enough {name} (have {have}, need {need})"),
                ));
            }
        }
        None
    }
    pub const fn can_cover(&self, other: &Self) -> bool {
        self.common_materials >= other.common_materials
            && self.volatiles >= other.volatiles
            && self.rare_materials >= other.rare_materials
    }

    pub const fn is_zero(&self) -> bool {
        self.common_materials == 0 && self.volatiles == 0 && self.rare_materials == 0
    }

    pub fn spend_partial(&mut self, remaining_cost: &mut Self) {
        let common_materials = self.common_materials.min(remaining_cost.common_materials);
        self.common_materials -= common_materials;
        remaining_cost.common_materials -= common_materials;

        let volatiles = self.volatiles.min(remaining_cost.volatiles);
        self.volatiles -= volatiles;
        remaining_cost.volatiles -= volatiles;

        let rare_materials = self.rare_materials.min(remaining_cost.rare_materials);
        self.rare_materials -= rare_materials;
        remaining_cost.rare_materials -= rare_materials;
    }
}

#[derive(
    schemars::JsonSchema,
    Clone,
    Debug,
    PartialEq,
    Eq,
    PartialOrd,
    Ord,
    Serialize,
    Deserialize,
    EnumIter,
    IntoStaticStr,
)]
#[strum(serialize_all = "snake_case")]
pub enum LocationKind {
    HabitablePlanet,
    BarrenWorld,
    VolcanicWorld,
    IceWorld,
    Moon,
    AsteroidCluster,
    GasGiant,
}

#[derive(
    schemars::JsonSchema,
    Clone,
    Debug,
    PartialEq,
    Eq,
    PartialOrd,
    Ord,
    Serialize,
    Deserialize,
    EnumIter,
    IntoStaticStr,
)]
#[strum(serialize_all = "snake_case")]
pub enum InfrastructureKind {
    DefenseLattice,
    ComputePlatform,
    SolarArray,

    StrategicArsenal,
    AscensionComplex,
    MiningSite,
    EnergyProducer,
    Datacenter,
    ShipyardRing,
    MilitaryWorks,
}

impl InfrastructureKind {
    pub fn min_level(&self) -> u8 {
        match self {
            Self::StrategicArsenal => 3,
            Self::AscensionComplex => 4,
            _ if self.orbital() => 2,
            _ => 1,
        }
    }

    pub fn next_level(&self, current: u8) -> u8 {
        self.min_level().max(current.saturating_add(1))
    }

    // Prices and work start at the base quote even for late unlocks.
    pub(crate) fn build_step(&self, level: u8) -> u8 {
        level.saturating_sub(self.min_level()) + 1
    }
}

#[derive(
    Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, EnumIter, IntoStaticStr,
)]
#[strum(serialize_all = "snake_case")]
pub enum InfrastructureCondition {
    Operational,
    Degraded,
    Offline,
}

#[derive(
    Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, EnumIter, IntoStaticStr,
)]
#[strum(serialize_all = "snake_case")]
pub enum HostileRemnantKind {
    AutonomousDefenseCluster,
    RogueColony,
    DormantMilitaryRuin,
}

#[derive(
    Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, EnumIter, IntoStaticStr,
)]
#[strum(serialize_all = "snake_case")]
pub enum ThreatLevel {
    Low,
    Medium,
    High,
}

#[derive(
    Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, EnumIter, IntoStaticStr,
)]
#[strum(serialize_all = "snake_case")]
pub enum ResourceRichness {
    Sparse,
    Moderate,
    Rich,
}

#[derive(
    Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, EnumIter, IntoStaticStr,
)]
#[strum(serialize_all = "snake_case")]
pub enum EnergyPotential {
    Low,
    Moderate,
    High,
}

#[derive(
    Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, EnumIter, IntoStaticStr,
)]
#[strum(serialize_all = "snake_case")]
pub enum BuildCapacity {
    Constrained,
    Standard,
    Expansive,
}

#[derive(
    Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, EnumIter, IntoStaticStr,
)]
#[strum(serialize_all = "snake_case")]
pub enum StrategicPosition {
    Peripheral,
    Balanced,
    Central,
}

#[derive(
    Clone, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, EnumIter, IntoStaticStr,
)]
#[strum(serialize_all = "snake_case")]
pub enum TerritoryState {
    Neutral,
    Owned,
    Contested,
    Destroyed,
    Obscured,
}

#[derive(
    Clone,
    Debug,
    Default,
    PartialEq,
    Eq,
    PartialOrd,
    Ord,
    Serialize,
    Deserialize,
    EnumIter,
    IntoStaticStr,
)]
#[strum(serialize_all = "snake_case")]
pub enum RelayStatus {
    #[default]
    Connected,
    Disconnected,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum VictoryState {
    #[default]
    Ongoing,
    Won {
        winner: PlayerId,
    },
}

pub(crate) fn compute_location_economy(
    location: &LocationState,
    balance: &crate::BalanceConfig,
    tick: u64,
    owner: Option<&PlayerState>,
) -> LocationEconomyState {
    if location.territory != TerritoryState::Owned || location.controller.is_none() {
        return LocationEconomyState::default();
    }

    let pacification_modifier_percent = pacification_modifier_percent(location);
    let generated_energy: u32 = location
        .infrastructure
        .iter()
        .filter(|infrastructure| infrastructure.kind == InfrastructureKind::EnergyProducer)
        .map(|infrastructure| energy_output(location.energy_potential.clone(), infrastructure))
        .sum::<u32>()
        .saturating_mul(pacification_modifier_percent)
        .saturating_div(100);
    let datacenter_capacity: u32 = location
        .infrastructure
        .iter()
        .filter(|infrastructure| infrastructure.kind == InfrastructureKind::Datacenter)
        .map(|infrastructure| {
            datacenter_capacity_output(location.build_capacity.clone(), infrastructure)
        })
        .sum::<u32>()
        .saturating_mul(pacification_modifier_percent)
        .saturating_div(100);
    let (generated_energy, datacenter_capacity) =
        if let Some(role) = balance.world_roles.get(&location.kind) {
            use crate::balance::percent;
            (
                percent(generated_energy, role.energy_percent),
                percent(datacenter_capacity, role.capacity_percent),
            )
        } else {
            (generated_energy, datacenter_capacity)
        };
    let generated_energy = location
        .furnace_output_pct(tick)
        .map_or(generated_energy, |pct| {
            crate::balance::percent(generated_energy, pct)
        });
    let (mut generated_energy, mut datacenter_capacity) = (generated_energy, datacenter_capacity);
    let connected_to_empire = location.controller.is_some()
        && !location.blockaded()
        && location.relay_status == RelayStatus::Connected;
    let mut extraction_output = location.mine_output(
        location.mining_material(),
        balance,
        owner,
        connected_to_empire,
    );
    if location.retooling_ticks > 0 {
        extraction_output = Default::default();
    }
    if let (Some(m), Some(p)) = (&balance.mind, owner) {
        use crate::{balance::percent, mind::Bonus};
        let network = connected_to_empire || balance.friction.is_none();
        let tech = |track| if network { p.tech(Some(m), track) } else { 0 };
        let efficiency = if network {
            m.efficiency(p.model_tier)
        } else {
            0
        };
        generated_energy = percent(
            generated_energy,
            100 + efficiency + tech(Bonus::PowerSystems),
        );
        datacenter_capacity = percent(
            datacenter_capacity,
            100 + efficiency + tech(Bonus::DatacenterSystems),
        );
    }
    if balance.friction.is_some() {
        if location
            .friction
            .outage(&InfrastructureKind::EnergyProducer)
        {
            generated_energy = 0;
        }
        if location.friction.outage(&InfrastructureKind::Datacenter) {
            datacenter_capacity = 0;
        }
    }
    if let Some(w) = balance.war() {
        let factor = |kind| {
            location
                .infrastructure
                .iter()
                .filter(|i| i.kind == kind && !location.blockaded())
                .map(|i| u32::from(i.tier) * condition_modifier_percent(&i.condition))
                .sum::<u32>()
        };
        datacenter_capacity += w.capacity
            * factor(InfrastructureKind::ComputePlatform)
            * pacification_modifier_percent
            / 10000;
        generated_energy +=
            w.solar * factor(InfrastructureKind::SolarArray) * pacification_modifier_percent
                / 10000;
    }
    // Flat grants are added after all multipliers. Surface and orbital output
    // still obey their own outages and the colony needs a live relay.
    if let (true, Some(m), Some(p)) = (connected_to_empire, &balance.mind, owner) {
        use crate::mind::Bonus;
        let tech = |bonus| p.tech(Some(m), bonus);
        let dc = location.working_level(InfrastructureKind::Datacenter);
        if dc > 0 {
            datacenter_capacity += tech(Bonus::EdgeInference);
            if location.kind == LocationKind::IceWorld {
                datacenter_capacity += tech(Bonus::CryogenicCooling);
            }
            if dc == u32::from(crate::balance::TRANSCENDENT) {
                datacenter_capacity += tech(Bonus::FlagshipClusters);
            }
        }
        if location.kind == LocationKind::VolcanicWorld
            && location.working_level(InfrastructureKind::EnergyProducer) > 0
        {
            generated_energy += tech(Bonus::GeothermalRouting);
        }
        let solar = location.working_level(InfrastructureKind::SolarArray);
        let platform = location.working_level(InfrastructureKind::ComputePlatform);
        if solar > 0 {
            generated_energy += solar * tech(Bonus::SolarTracking);
        }
        if platform > 0 {
            datacenter_capacity += platform * tech(Bonus::TensorRelays);
        }
        if solar > 0 && platform > 0 {
            let bonus = tech(Bonus::OrbitalMesh);
            generated_energy += bonus;
            datacenter_capacity += bonus;
        }
    }
    let local_usable_throughput = generated_energy.min(datacenter_capacity);
    let empire_usable_throughput = if connected_to_empire {
        local_usable_throughput
    } else {
        0
    };

    LocationEconomyState {
        generated_energy,
        datacenter_capacity,
        local_usable_throughput,
        empire_usable_throughput,
        extraction_output,
        connected_to_empire,
    }
}

pub(crate) const ENERGY_PER_LEVEL: u32 = 40;
pub(crate) const CAPACITY_PER_LEVEL: u32 = 40;
pub(crate) const PACIFICATION_GROUND_DEFENCE: u32 = 0;
pub(crate) const PACIFICATION_DIVISOR: u32 = 2;
fn energy_output(potential: EnergyPotential, infrastructure: &InfrastructureState) -> u32 {
    let base_output = ENERGY_PER_LEVEL.saturating_mul(u32::from(infrastructure.tier));
    scaled_output(
        base_output,
        energy_potential_modifier(potential),
        &infrastructure.condition,
    )
}

fn datacenter_capacity_output(
    build_capacity: BuildCapacity,
    infrastructure: &InfrastructureState,
) -> u32 {
    let base_capacity = CAPACITY_PER_LEVEL.saturating_mul(u32::from(infrastructure.tier));
    scaled_output(
        base_capacity,
        build_capacity_modifier(build_capacity),
        &infrastructure.condition,
    )
}

fn scaled_output(
    base_value: u32,
    local_modifier_percent: u32,
    condition: &InfrastructureCondition,
) -> u32 {
    let conditioned = base_value
        .saturating_mul(local_modifier_percent)
        .saturating_div(100);
    conditioned
        .saturating_mul(condition_modifier_percent(condition))
        .saturating_div(100)
}

pub(crate) const fn energy_potential_modifier(potential: EnergyPotential) -> u32 {
    match potential {
        EnergyPotential::Low => 50,
        EnergyPotential::Moderate => 100,
        EnergyPotential::High => 150,
    }
}

pub(crate) const fn build_capacity_modifier(build_capacity: BuildCapacity) -> u32 {
    match build_capacity {
        BuildCapacity::Constrained => 75,
        BuildCapacity::Standard => 100,
        BuildCapacity::Expansive => 125,
    }
}

pub(crate) const fn condition_modifier_percent(condition: &InfrastructureCondition) -> u32 {
    match condition {
        InfrastructureCondition::Operational => 100,
        InfrastructureCondition::Degraded => 50,
        InfrastructureCondition::Offline => 0,
    }
}

const fn pacification_modifier_percent(location: &LocationState) -> u32 {
    if location.pacification_ticks_remaining > 0 {
        100 / PACIFICATION_DIVISOR
    } else {
        100
    }
}

const fn condition_for_wear(wear: u32, config: &crate::WearConfig) -> InfrastructureCondition {
    if wear >= config.offline {
        InfrastructureCondition::Offline
    } else if wear >= config.degraded {
        InfrastructureCondition::Degraded
    } else {
        InfrastructureCondition::Operational
    }
}

pub(crate) const fn initial_wear_for_condition(
    condition: &InfrastructureCondition,
    config: &crate::WearConfig,
) -> u32 {
    match condition {
        InfrastructureCondition::Operational => 0,
        InfrastructureCondition::Degraded => config.degraded,
        InfrastructureCondition::Offline => config.offline,
    }
}

fn infrastructure_wear_rate(
    has_environmental_hazard: bool,
    infrastructure_kind: &InfrastructureKind,
    config: &crate::WearConfig,
) -> u32 {
    let base_rate = match infrastructure_kind {
        InfrastructureKind::MiningSite => config.industrial_rate,
        InfrastructureKind::EnergyProducer => config.industrial_rate,
        InfrastructureKind::AscensionComplex | InfrastructureKind::Datacenter => {
            config.datacenter_rate
        }
        InfrastructureKind::ShipyardRing => config.industrial_rate,
        InfrastructureKind::MilitaryWorks => config.industrial_rate,
        InfrastructureKind::DefenseLattice
        | InfrastructureKind::ComputePlatform
        | InfrastructureKind::StrategicArsenal
        | InfrastructureKind::SolarArray => config.light_rate,
    };

    if has_environmental_hazard {
        base_rate.saturating_add(config.hazard_extra)
    } else {
        base_rate
    }
}

fn push_unique_sorted(values: &mut Vec<u32>, value: u32) {
    if !values.contains(&value) {
        values.push(value);
        values.sort_unstable();
    }
}

pub(crate) fn push_unique_sorted_player_id(values: &mut Vec<PlayerId>, value: PlayerId) {
    if !values.contains(&value) {
        values.push(value);
        values.sort_unstable();
    }
}

fn initial_stockpiles(location: &StartingLocation) -> ResourceStockpiles {
    match location.resource_richness {
        ResourceRichness::Sparse => ResourceStockpiles {
            common_materials: 60,
            volatiles: 10,
            rare_materials: 0,
        },
        ResourceRichness::Moderate => ResourceStockpiles {
            common_materials: 120,
            volatiles: 20,
            rare_materials: 10,
        },
        ResourceRichness::Rich => ResourceStockpiles {
            common_materials: 180,
            volatiles: 35,
            rare_materials: 20,
        },
    }
}

fn is_zero<T: Default + PartialEq>(v: &T) -> bool {
    v == &T::default()
}
