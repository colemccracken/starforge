//! Surface deposits, mining assignments and their whole-unit output per tick.
use crate::{
    BalanceConfig, EnergyPotential, InfrastructureKind, LocationKind, LocationState, PlayerState,
    ResourceRichness, ResourceStockpiles, TerritoryState, config::SingularSite, mind::Bonus,
    session::exchange::Material,
};
use serde::{Deserialize, Serialize};

#[derive(
    Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, strum::IntoStaticStr,
)]
#[strum(serialize_all = "snake_case")]
#[serde(rename_all = "snake_case")]
pub enum Yield {
    Low,
    Medium,
    High,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Yields {
    pub common: Yield,
    pub volatiles: Yield,
    pub rare: Yield,
}

/// Level-one focused yields in half units per tick, before bonuses and wear.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Deposits {
    common: u8,
    volatiles: u8,
    rare: u8,
}

pub(crate) const LOW: u8 = 2;
pub(crate) const MEDIUM: u8 = 3;
pub(crate) const HIGH: u8 = 4;
pub(crate) const HOME: u8 = 8;
pub(crate) const HALF_UNITS: u8 = 2;
pub(crate) const OFF_FOCUS_PERCENT: u32 = 25;
impl Deposits {
    pub(crate) fn generate(
        kind: &LocationKind,
        richness: &ResourceRichness,
        energy: &EnergyPotential,
        starting_world: bool,
    ) -> Self {
        use LocationKind::*;
        let rock = if *richness == ResourceRichness::Rich {
            MEDIUM
        } else {
            LOW
        };
        let ice = if *energy == EnergyPotential::High {
            MEDIUM
        } else {
            LOW
        };
        let (common, volatiles, rare) = if starting_world {
            (HOME, HOME, HOME)
        } else {
            match kind {
                HabitablePlanet | BarrenWorld => (HIGH, ice, rock),
                GasGiant | IceWorld => (rock, HIGH, LOW),
                VolcanicWorld | AsteroidCluster => (rock, ice, HIGH),
                Moon => (MEDIUM, ice, LOW),
            }
        };
        Self {
            common,
            volatiles,
            rare,
        }
    }
}

impl LocationState {
    fn deposits(&self) -> Deposits {
        let mut deposits = self.deposits;
        if self.site == Some(SingularSite::DeepVein) {
            deposits.rare = deposits.rare.max(HIGH);
        }
        deposits
    }

    pub fn yields(&self) -> Yields {
        let grade = |rate| match rate {
            0..=LOW => Yield::Low,
            MEDIUM => Yield::Medium,
            _ => Yield::High,
        };
        let deposits = self.deposits();
        Yields {
            common: grade(deposits.common),
            volatiles: grade(deposits.volatiles),
            rare: grade(deposits.rare),
        }
    }

    pub(crate) fn best_material(&self) -> Material {
        let y = self.yields();
        if self.site == Some(SingularSite::DeepVein) || y.rare > y.common.max(y.volatiles) {
            Material::Rare
        } else if y.volatiles > y.common {
            Material::Volatiles
        } else {
            Material::Common
        }
    }

    pub(crate) fn mining_material(&self) -> Material {
        self.mining_focus.unwrap_or_else(|| self.best_material())
    }

    pub(crate) fn mine_output(
        &self,
        focus: Material,
        balance: &BalanceConfig,
        owner: Option<&PlayerState>,
        connected: bool,
    ) -> ResourceStockpiles {
        if self.territory != TerritoryState::Owned
            || self.friction.outage(&InfrastructureKind::MiningSite)
        {
            return Default::default();
        }
        let Some(mine) = self
            .infrastructure
            .iter()
            .find(|i| i.kind == InfrastructureKind::MiningSite)
        else {
            return Default::default();
        };
        let condition = crate::state::condition_modifier_percent(&mine.condition);
        let mind = balance.mind.as_ref();
        let level = 100
            + u64::from(mine.tier.saturating_sub(1))
                * u64::from(mind.map_or(100, |m| m.mine_marginal_percent));
        let owner = owner.filter(|_| connected || balance.friction.is_none());
        let tech = owner.map_or(0, |p| p.tech(mind, Bonus::ExtractionAndIndustry));
        let sorting = owner.filter(|_| condition > 0).map_or(0, |p| {
            p.tech(
                mind,
                match focus {
                    Material::Common => Bonus::CommonSorting,
                    Material::Volatiles => Bonus::VolatileSorting,
                    Material::Rare => Bonus::RareSorting,
                },
            )
        });
        let deposits = self.deposits();
        let output = |material, base: u8| {
            let share: u32 = if focus != material {
                OFF_FOCUS_PERCENT
            } else {
                100
            };
            let vein = if material == Material::Rare && self.site == Some(SingularSite::DeepVein) {
                balance.deep_vein_multiplier
            } else {
                1
            };
            // Combine the half-unit base and four percentage modifiers before rounding.
            const SCALE: u128 = HALF_UNITS as u128 * 100_u128.pow(4);
            let units = u128::from(base)
                * u128::from(share)
                * u128::from(level)
                * u128::from(condition)
                * (100 + u128::from(tech))
                * u128::from(vein);
            let whole = units / SCALE;
            let mut units = whole.min(u128::from(u32::MAX)) as u32;
            if focus == material {
                units = units.saturating_add(sorting);
            }
            if self.pacification_ticks_remaining > 0 {
                units / crate::state::PACIFICATION_DIVISOR
            } else {
                units
            }
        };
        ResourceStockpiles {
            common_materials: output(Material::Common, deposits.common),
            volatiles: output(Material::Volatiles, deposits.volatiles),
            rare_materials: output(Material::Rare, deposits.rare),
        }
    }
}
