//! Surface deposits, mining assignments and their whole-unit output per tick.
use crate::{
    BalanceConfig, EnergyPotential, InfrastructureKind, LocationKind, LocationState, PlayerState,
    ResourceRichness, ResourceStockpiles, TerritoryState, config::SingularSite, mind::Track,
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

impl Deposits {
    pub(crate) fn generate(
        kind: &LocationKind,
        richness: &ResourceRichness,
        energy: &EnergyPotential,
        starting_world: bool,
    ) -> Self {
        use LocationKind::*;
        let rock = if *richness == ResourceRichness::Rich {
            3
        } else {
            2
        };
        let ice = if *energy == EnergyPotential::High {
            3
        } else {
            2
        };
        let (common, volatiles, rare) = if starting_world {
            (8, 8, 8)
        } else {
            match kind {
                HabitablePlanet | BarrenWorld => (4, ice, rock),
                GasGiant | IceWorld => (rock, 4, 2),
                VolcanicWorld | AsteroidCluster => (rock, ice, 4),
                Moon => (3, ice, 2),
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
            deposits.rare = deposits.rare.max(4);
        }
        deposits
    }

    pub fn yields(&self) -> Yields {
        let grade = |rate| match rate {
            0..=2 => Yield::Low,
            3 => Yield::Medium,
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
        let tech = owner
            .filter(|_| connected || balance.friction.is_none())
            .map_or(0, |p| p.tech(mind, Track::ExtractionAndIndustry));
        let deposits = self.deposits();
        let output = |material, base: u8| {
            let share: u32 = if focus != material { 25 } else { 100 };
            let vein = if material == Material::Rare && self.site == Some(SingularSite::DeepVein) {
                balance.deep_vein_multiplier
            } else {
                1
            };
            // Combine the half-unit base and four percentage modifiers before rounding.
            const SCALE: u128 = 2 * 100_u128.pow(4);
            let units = u128::from(base)
                * u128::from(share)
                * u128::from(level)
                * u128::from(condition)
                * (100 + u128::from(tech))
                * u128::from(vein);
            let whole = units / SCALE;
            let units = whole.min(u128::from(u32::MAX)) as u32;
            if self.pacification_ticks_remaining > 0 {
                units / 2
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
