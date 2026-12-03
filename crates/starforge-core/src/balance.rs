use crate::{BuildCapacity, InfrastructureCondition, InfrastructureKind, ResourceStockpiles};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProjectPreview {
    pub cost: ResourceStockpiles,
    pub duration_ticks: u32,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ResearchPreview {
    pub required_throughput: u32,
    pub required_ticks: u32,
}

#[derive(
    Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize, schemars::JsonSchema,
)]
pub struct TrainingPreview {
    pub required_throughput: u32,
    pub required_ticks: u32,
    pub minimum_worlds: usize,
}

const BUILDABLE_INFRASTRUCTURE_KINDS: [InfrastructureKind; 7] = [
    InfrastructureKind::MiningSite,
    InfrastructureKind::EnergyProducer,
    InfrastructureKind::Datacenter,
    InfrastructureKind::RelayUplink,
    InfrastructureKind::ShipyardRing,
    InfrastructureKind::MilitaryWorks,
    InfrastructureKind::GroundDefenseSite,
];

pub fn buildable_infrastructure_kinds() -> &'static [InfrastructureKind] {
    &BUILDABLE_INFRASTRUCTURE_KINDS
}

pub const fn is_unique_infrastructure(infrastructure_kind: &InfrastructureKind) -> bool {
    matches!(
        infrastructure_kind,
        InfrastructureKind::CommandNexus | InfrastructureKind::RelayUplink
    )
}

pub fn construction_preview(
    infrastructure_kind: &InfrastructureKind,
    build_capacity: BuildCapacity,
    has_environmental_hazard: bool,
    industry_level: u8,
) -> ProjectPreview {
    ProjectPreview {
        cost: construction_cost(infrastructure_kind, industry_level),
        duration_ticks: construction_duration(
            build_capacity,
            has_environmental_hazard,
            infrastructure_kind,
            industry_level,
        ),
    }
}

pub fn repair_preview(
    infrastructure_kind: &InfrastructureKind,
    condition: &InfrastructureCondition,
    build_capacity: BuildCapacity,
    has_environmental_hazard: bool,
    industry_level: u8,
) -> ProjectPreview {
    ProjectPreview {
        cost: repair_cost(infrastructure_kind, condition, industry_level),
        duration_ticks: repair_duration(
            build_capacity,
            has_environmental_hazard,
            condition,
            industry_level,
        ),
    }
}

pub fn research_preview(target_level: u8) -> ResearchPreview {
    ResearchPreview {
        required_throughput: research_throughput_requirement(target_level),
        required_ticks: research_duration_ticks(target_level),
    }
}

pub fn training_preview(target_tier: u8, models_level: u8) -> TrainingPreview {
    TrainingPreview {
        required_throughput: training_throughput_requirement(target_tier),
        required_ticks: training_duration_ticks(target_tier, models_level),
        minimum_worlds: minimum_worlds_for_tier(target_tier),
    }
}

pub fn strategic_strike_cost(warfare_level: u8) -> ResourceStockpiles {
    scale_cost_by_percent(
        ResourceStockpiles {
            common_materials: 120,
            volatiles: 80,
            rare_materials: 30,
        },
        100u32
            .saturating_sub(u32::from(warfare_level).saturating_mul(10))
            .max(70),
    )
}

fn training_throughput_requirement(target_tier: u8) -> u32 {
    match target_tier {
        2 => 20,
        3 => 35,
        4 => 50,
        5 => 70,
        _ => u32::MAX,
    }
}

fn training_duration_ticks(target_tier: u8, models_level: u8) -> u32 {
    let base_ticks = match target_tier {
        2 => 32,
        3 => 48,
        4 => 72,
        5 => 96,
        _ => u32::MAX,
    };
    let modifier_percent = match models_level {
        0 => 100,
        1 => 90,
        2 => 80,
        _ => 70,
    };

    base_ticks
        .saturating_mul(modifier_percent)
        .saturating_div(100)
        .max(1)
}

fn research_throughput_requirement(target_level: u8) -> u32 {
    match target_level {
        1 => 16,
        2 => 24,
        3 => 34,
        _ => u32::MAX,
    }
}

fn research_duration_ticks(target_level: u8) -> u32 {
    match target_level {
        1 => 8,
        2 => 12,
        3 => 16,
        _ => u32::MAX,
    }
}

fn minimum_worlds_for_tier(target_tier: u8) -> usize {
    match target_tier {
        2 => 1,
        3 => 2,
        4 => 3,
        5 => 4,
        _ => usize::MAX,
    }
}

fn repair_cost(
    infrastructure_kind: &InfrastructureKind,
    condition: &InfrastructureCondition,
    industry_level: u8,
) -> ResourceStockpiles {
    let base_cost = match infrastructure_kind {
        InfrastructureKind::CommandNexus => ResourceStockpiles {
            common_materials: 60,
            volatiles: 20,
            rare_materials: 10,
        },
        InfrastructureKind::MiningSite => ResourceStockpiles {
            common_materials: 30,
            volatiles: 10,
            rare_materials: 0,
        },
        InfrastructureKind::EnergyProducer => ResourceStockpiles {
            common_materials: 45,
            volatiles: 15,
            rare_materials: 4,
        },
        InfrastructureKind::DefenseLattice
        | InfrastructureKind::SensorArray
        | InfrastructureKind::ComputePlatform
        | InfrastructureKind::StrategicArsenal
        | InfrastructureKind::HarvestPlatform
        | InfrastructureKind::AscensionComplex
        | InfrastructureKind::Datacenter => ResourceStockpiles {
            common_materials: 40,
            volatiles: 10,
            rare_materials: 4,
        },
        InfrastructureKind::RelayUplink => ResourceStockpiles {
            common_materials: 25,
            volatiles: 8,
            rare_materials: 2,
        },
        InfrastructureKind::ShipyardRing => ResourceStockpiles {
            common_materials: 70,
            volatiles: 20,
            rare_materials: 10,
        },
        InfrastructureKind::MilitaryWorks => ResourceStockpiles {
            common_materials: 60,
            volatiles: 16,
            rare_materials: 8,
        },
        InfrastructureKind::GroundDefenseSite => ResourceStockpiles {
            common_materials: 35,
            volatiles: 10,
            rare_materials: 4,
        },
    };

    let multiplier = match condition {
        InfrastructureCondition::Operational => 0,
        InfrastructureCondition::Degraded => 1,
        InfrastructureCondition::Offline => 2,
    };

    scale_cost_by_percent(
        ResourceStockpiles {
            common_materials: base_cost.common_materials.saturating_mul(multiplier),
            volatiles: base_cost.volatiles.saturating_mul(multiplier),
            rare_materials: base_cost.rare_materials.saturating_mul(multiplier),
        },
        industry_cost_percent(industry_level),
    )
}

fn repair_duration(
    build_capacity: BuildCapacity,
    has_environmental_hazard: bool,
    condition: &InfrastructureCondition,
    industry_level: u8,
) -> u32 {
    let base_duration: i32 = match condition {
        InfrastructureCondition::Operational => 0,
        InfrastructureCondition::Degraded => 3,
        InfrastructureCondition::Offline => 5,
    };
    let build_adjustment = match build_capacity {
        BuildCapacity::Constrained => 1,
        BuildCapacity::Standard => 0,
        BuildCapacity::Expansive => -1,
    };
    let hazard_adjustment = if has_environmental_hazard { 1 } else { 0 };
    let industry_adjustment = -(i32::from(industry_level));

    (base_duration + build_adjustment + hazard_adjustment + industry_adjustment).max(1) as u32
}

fn construction_cost(
    infrastructure_kind: &InfrastructureKind,
    industry_level: u8,
) -> ResourceStockpiles {
    let base_cost = match infrastructure_kind {
        InfrastructureKind::MiningSite => ResourceStockpiles {
            common_materials: 70,
            volatiles: 20,
            rare_materials: 0,
        },
        InfrastructureKind::EnergyProducer => ResourceStockpiles {
            common_materials: 90,
            volatiles: 30,
            rare_materials: 8,
        },
        InfrastructureKind::DefenseLattice
        | InfrastructureKind::SensorArray
        | InfrastructureKind::ComputePlatform
        | InfrastructureKind::StrategicArsenal
        | InfrastructureKind::HarvestPlatform
        | InfrastructureKind::AscensionComplex
        | InfrastructureKind::Datacenter => ResourceStockpiles {
            common_materials: 80,
            volatiles: 20,
            rare_materials: 8,
        },
        InfrastructureKind::RelayUplink => ResourceStockpiles {
            common_materials: 50,
            volatiles: 15,
            rare_materials: 4,
        },
        InfrastructureKind::ShipyardRing => ResourceStockpiles {
            common_materials: 120,
            volatiles: 40,
            rare_materials: 16,
        },
        InfrastructureKind::MilitaryWorks => ResourceStockpiles {
            common_materials: 110,
            volatiles: 35,
            rare_materials: 12,
        },
        InfrastructureKind::GroundDefenseSite => ResourceStockpiles {
            common_materials: 90,
            volatiles: 30,
            rare_materials: 10,
        },
        InfrastructureKind::CommandNexus => ResourceStockpiles::default(),
    };

    scale_cost_by_percent(base_cost, industry_cost_percent(industry_level))
}

fn construction_duration(
    build_capacity: BuildCapacity,
    has_environmental_hazard: bool,
    infrastructure_kind: &InfrastructureKind,
    industry_level: u8,
) -> u32 {
    let base_duration: i32 = match infrastructure_kind {
        InfrastructureKind::MiningSite => 3,
        InfrastructureKind::EnergyProducer => 4,
        InfrastructureKind::DefenseLattice
        | InfrastructureKind::SensorArray
        | InfrastructureKind::ComputePlatform
        | InfrastructureKind::StrategicArsenal
        | InfrastructureKind::HarvestPlatform
        | InfrastructureKind::AscensionComplex
        | InfrastructureKind::Datacenter => 4,
        InfrastructureKind::RelayUplink => 3,
        InfrastructureKind::ShipyardRing => 6,
        InfrastructureKind::MilitaryWorks => 5,
        InfrastructureKind::GroundDefenseSite => 5,
        InfrastructureKind::CommandNexus => 0,
    };
    let build_adjustment = match build_capacity {
        BuildCapacity::Constrained => 1,
        BuildCapacity::Standard => 0,
        BuildCapacity::Expansive => -1,
    };
    let hazard_adjustment = if has_environmental_hazard { 1 } else { 0 };
    let industry_adjustment = -(i32::from(industry_level));

    (base_duration + build_adjustment + hazard_adjustment + industry_adjustment).max(1) as u32
}

fn industry_cost_percent(industry_level: u8) -> u32 {
    100u32
        .saturating_sub(u32::from(industry_level) * 10)
        .max(70)
}

pub(crate) fn percent(value: u32, factor: u32) -> u32 {
    (u64::from(value) * u64::from(factor) / 100).min(u64::from(u32::MAX)) as u32
}

pub(crate) fn scale_cost_by_percent(cost: ResourceStockpiles, factor: u32) -> ResourceStockpiles {
    ResourceStockpiles {
        common_materials: percent(cost.common_materials, factor),
        volatiles: percent(cost.volatiles, factor),
        rare_materials: percent(cost.rare_materials, factor),
    }
}

impl crate::BalanceConfig {
    pub fn construction(
        &self,
        kind: &InfrastructureKind,
        capacity: BuildCapacity,
        hazard: bool,
        industry: u8,
        target_level: u8,
    ) -> ProjectPreview {
        let mut preview = construction_preview(kind, capacity, hazard, industry);
        if let Some(cost) = self.build_costs.get(kind) {
            preview.cost = scale_cost_by_percent(cost.clone(), industry_cost_percent(industry));
        }
        let level = if self.level_scaling {
            u32::from(target_level)
        } else {
            1
        };
        let cost_factor = self
            .skirmish
            .as_ref()
            .and_then(|s| {
                let index = usize::from(target_level.saturating_sub(1));
                s.family_cost_by_level
                    .get(kind)
                    .and_then(|levels| levels.get(index))
                    .or_else(|| s.build_cost_by_level.get(index))
            })
            .copied()
            .unwrap_or(level);
        let multiplier = cost_factor.saturating_mul(self.build_cost_multiplier);
        preview.cost.common_materials = preview.cost.common_materials.saturating_mul(multiplier);
        preview.cost.volatiles = preview.cost.volatiles.saturating_mul(multiplier);
        preview.cost.rare_materials = preview.cost.rare_materials.saturating_mul(multiplier);
        preview.duration_ticks = preview
            .duration_ticks
            .saturating_mul(level)
            .saturating_mul(self.build_duration_multiplier)
            .max(1);
        if *kind == InfrastructureKind::GroundDefenseSite
            && let Some(c) = self.conflict()
        {
            preview.duration_ticks = c.garrison_build_ticks.saturating_mul(level).max(1);
        }
        preview
    }
    pub fn repair(
        &self,
        kind: &InfrastructureKind,
        condition: &InfrastructureCondition,
        capacity: BuildCapacity,
        hazard: bool,
        industry: u8,
    ) -> ProjectPreview {
        let mut preview = repair_preview(kind, condition, capacity, hazard, industry);
        if let Some(cost) = self.build_costs.get(kind) {
            let share = match condition {
                InfrastructureCondition::Operational => 0,
                InfrastructureCondition::Degraded => 25,
                InfrastructureCondition::Offline => 50,
            };
            preview.cost = scale_cost_by_percent(
                scale_cost_by_percent(cost.clone(), industry_cost_percent(industry)),
                share,
            );
        }
        preview
    }

    pub fn training(&self, target: u8, models: u8) -> TrainingPreview {
        self.training_tiers
            .get(&target)
            .cloned()
            .unwrap_or_else(|| training_preview(target, models))
    }
    pub fn level_cap(&self, world: &crate::LocationKind, family: &InfrastructureKind) -> u8 {
        if *family == InfrastructureKind::StrategicArsenal {
            return if self.friction.as_ref().is_some_and(|r| r.ordnance.is_some()) {
                2
            } else {
                0
            };
        }
        if *family == InfrastructureKind::AscensionComplex {
            return u8::from(self.is_full_match());
        }
        let Some(role) = self.world_roles.get(world) else {
            return crate::MAX_INFRASTRUCTURE_LEVEL;
        };
        if role.forbidden.contains(family) {
            return 0;
        }
        role.family_caps
            .get(family)
            .copied()
            .unwrap_or(role.level_cap)
            .min(crate::MAX_INFRASTRUCTURE_LEVEL)
    }

    pub fn expedition_cost_at(
        &self,
        kind: &crate::TransitKind,
        world: &crate::LocationKind,
    ) -> ResourceStockpiles {
        let cost = self.expedition_cost(kind);
        match (kind, self.world_roles.get(world)) {
            (crate::TransitKind::Claim, Some(role)) => {
                scale_cost_by_percent(cost, role.claim_percent)
            }
            _ => cost,
        }
    }

    pub fn expedition_cost(&self, kind: &crate::TransitKind) -> ResourceStockpiles {
        match kind {
            crate::TransitKind::Raid => self
                .conflict()
                .map(|c| c.raid_cost.clone())
                .unwrap_or_default(),
            crate::TransitKind::Assault => self
                .conflict()
                .map(|c| c.assault_cost.clone())
                .unwrap_or_default(),
            crate::TransitKind::Survey => self.survey_cost.clone(),
            crate::TransitKind::Pacification => self
                .skirmish
                .as_ref()
                .map(|s| s.pacify_cost.clone())
                .unwrap_or_default(),
            crate::TransitKind::Claim => self.claim_cost.clone(),
            _ => ResourceStockpiles::default(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{
        ProjectPreview, ResearchPreview, TrainingPreview, buildable_infrastructure_kinds,
        construction_preview, is_unique_infrastructure, repair_preview, research_preview,
        strategic_strike_cost, training_preview,
    };
    use crate::{BuildCapacity, InfrastructureCondition, InfrastructureKind, ResourceStockpiles};

    #[test]
    fn construction_preview_matches_expected_values() {
        assert_eq!(
            construction_preview(
                &InfrastructureKind::Datacenter,
                BuildCapacity::Standard,
                false,
                0,
            ),
            ProjectPreview {
                cost: ResourceStockpiles {
                    common_materials: 80,
                    volatiles: 20,
                    rare_materials: 8,
                },
                duration_ticks: 4,
            }
        );
    }

    #[test]
    fn repair_preview_matches_expected_values() {
        assert_eq!(
            repair_preview(
                &InfrastructureKind::Datacenter,
                &InfrastructureCondition::Offline,
                BuildCapacity::Expansive,
                false,
                1,
            ),
            ProjectPreview {
                cost: ResourceStockpiles {
                    common_materials: 72,
                    volatiles: 18,
                    rare_materials: 7,
                },
                duration_ticks: 3,
            }
        );
    }

    #[test]
    fn research_preview_matches_expected_values() {
        assert_eq!(
            research_preview(2),
            ResearchPreview {
                required_throughput: 24,
                required_ticks: 12,
            }
        );
    }

    #[test]
    fn training_preview_matches_expected_values() {
        assert_eq!(
            training_preview(4, 2),
            TrainingPreview {
                required_throughput: 50,
                required_ticks: 57,
                minimum_worlds: 3,
            }
        );
    }

    #[test]
    fn helper_surfaces_buildable_and_unique_kinds() {
        assert!(buildable_infrastructure_kinds().contains(&InfrastructureKind::MiningSite));
        assert!(!buildable_infrastructure_kinds().contains(&InfrastructureKind::CommandNexus));
        assert!(is_unique_infrastructure(&InfrastructureKind::RelayUplink));
        assert!(!is_unique_infrastructure(&InfrastructureKind::Datacenter));
    }

    #[test]
    fn strategic_strike_cost_scales_with_warfare_level() {
        assert_eq!(
            strategic_strike_cost(2),
            ResourceStockpiles {
                common_materials: 96,
                volatiles: 64,
                rare_materials: 24,
            }
        );
    }
}
