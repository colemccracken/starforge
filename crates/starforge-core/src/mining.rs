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

impl LocationState {
    pub fn yields(&self) -> Yields {
        use LocationKind::*;
        use Yield::*;
        // Generated richness and energy vary by seed, including on otherwise similar worlds.
        let rock = if self.resource_richness == ResourceRichness::Rich {
            Medium
        } else {
            Low
        };
        let ice = if self.energy_potential == EnergyPotential::High {
            Medium
        } else {
            Low
        };
        let (common, volatiles, rare) = if self.homeworld_of.is_some() {
            (High, High, High)
        } else {
            match self.kind {
                HabitablePlanet | BarrenWorld => (High, ice, rock),
                GasGiant | IceWorld => (rock, High, Low),
                VolcanicWorld | AsteroidCluster => (rock, ice, High),
                Moon => (Medium, ice, Low),
            }
        };
        Yields {
            common,
            volatiles,
            rare: if self.site == Some(SingularSite::DeepVein) {
                High
            } else {
                rare
            },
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

    pub(crate) fn mining_material(&self) -> Option<Material> {
        self.mining_focus
            .or_else(|| self.homeworld_of.is_none().then(|| self.best_material()))
    }

    pub(crate) fn mine_output(
        &self,
        focus: Option<Material>,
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
        let yields = self.yields();
        let output = |material, grade, balanced: u32| {
            // Base rates are in half units. The richer home deposit supports mixed extraction.
            let base: u32 = if focus.is_none() {
                2 * balanced
            } else if self.homeworld_of.is_some() {
                8
            } else {
                match grade {
                    Yield::Low => 2,
                    Yield::Medium => 3,
                    Yield::High => 4,
                }
            };
            let share: u32 = if focus.is_some_and(|m| m != material) {
                25
            } else {
                100
            };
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
            let whole = if focus.is_none() && material == Material::Volatiles {
                units.div_ceil(SCALE)
            } else {
                units / SCALE
            };
            let units = whole.min(u128::from(u32::MAX)) as u32;
            if self.pacification_ticks_remaining > 0 {
                units / 2
            } else {
                units
            }
        };
        ResourceStockpiles {
            common_materials: output(Material::Common, yields.common, 3),
            volatiles: output(Material::Volatiles, yields.volatiles, 1),
            rare_materials: output(Material::Rare, yields.rare, 2),
        }
    }
}
