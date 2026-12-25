//! Standalone guide queries. The dispatcher gives these a fresh mode-specific session.
mod catalog;
use super::*;
use crate::{
    AgentAssignment, InfrastructureState, PlayerState,
    escalation::{Salvo, StrikeYield, interception},
    frame::Resources,
    mind::{AgentKind, Track},
    war::{Forces, MINIMUM_ESCORT, ResultStage, Stance, UnitKind, WarRules, batch_cost, invasion},
};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Combatant {
    ships: u32,
    troops: u32,
    orbital_warfare: u8,
    #[serde(default)]
    planetary_warfare: u8,
    #[serde(default)]
    swarm_tactics: u8,
    coordinator_tier: Option<u8>,
    stance: Stance,
}
#[derive(Deserialize)]
pub struct BattleWorld {
    #[serde(flatten)]
    combatant: Combatant,
    lattice: u8,
    ground_site: u8,
    cut_off: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StrikeWorld {
    lattice: u8,
    ground_site: u8,
    ships: u32,
    blockaded: bool,
}

fn invalid(message: &str) -> ValidationError {
    ValidationError::new("invalid_forecast", message)
}
fn defenses(lattice: u8, ground: u8) -> Result<(), ValidationError> {
    if lattice.max(ground) > MAX_INFRASTRUCTURE_LEVEL {
        return Err(invalid(
            "Choose defence levels within the installation level cap.",
        ));
    }
    Ok(())
}
impl Combatant {
    fn apply(
        &self,
        balance: &crate::BalanceConfig,
        p: &mut PlayerState,
    ) -> Result<(), ValidationError> {
        let m = balance
            .mind
            .as_ref()
            .ok_or_else(|| invalid("This mode has no warfare research."))?;
        let tier = self.coordinator_tier.unwrap_or(balance.final_tier - 1);
        if tier >= balance.final_tier
            || self.coordinator_tier.is_some()
                && m.agent_strength(AgentKind::BattleCoordinator, tier) == 0
        {
            return Err(invalid(
                "Choose a Battle Coordinator tier available before victory in this mode.",
            ));
        }
        if self.swarm_tactics > 0 && (self.planetary_warfare == 0 || self.orbital_warfare == 0) {
            return Err(invalid(
                "Swarm Tactics needs Self-Play Tactics and Terrain Models.",
            ));
        }
        p.model_tier = tier;
        for (track, level) in [
            (Track::OrbitalWarfare, self.orbital_warfare),
            (Track::PlanetaryWarfare, self.planetary_warfare),
            (Track::SwarmTactics, self.swarm_tactics),
        ] {
            if level == 0 {
                continue;
            }
            if m.levels
                .get(usize::from(level - 1))
                .is_none_or(|r| r.tier > tier)
                || !m.tracks.contains_key(&track)
            {
                return Err(invalid(
                    "Choose warfare research available at this model tier.",
                ));
            }
            p.research
                .set_level(ResearchBranch::Technology(track), level);
        }
        if self.coordinator_tier.is_some() {
            p.agents.push(AgentAssignment {
                role: <&str>::from(AgentKind::BattleCoordinator).into(),
                suspended: false,
                scope: "empire".into(),
                reserved_throughput: m.agents[&AgentKind::BattleCoordinator].throughput,
            });
        }
        Ok(())
    }
    fn forces(&self) -> Forces {
        Forces {
            ships: self.ships,
            troops: self.troops,
        }
    }
}

impl GameSession {
    /// The guide runs with all available sectors. Even an empire which subsequently lost
    /// its factories could never have built more units than the entire map supported.
    fn validate_manifest(&self, forces: Forces, w: &WarRules) -> Result<(), ValidationError> {
        for unit in UnitKind::ALL {
            let levels: u32 = self
                .scenario
                .starting_locations
                .iter()
                .map(|l| u32::from(self.config.balance.level_cap(&l.kind, &unit.factory())))
                .sum();
            if forces.count(unit) > levels * unit.rule(w).support {
                return Err(invalid(
                    "These forces exceed the support available in this system.",
                ));
            }
        }
        Ok(())
    }

    pub fn forecast_battle(
        mut self,
        attacker: Combatant,
        world: BattleWorld,
    ) -> Result<Value, ValidationError> {
        let bal = &self.config.balance;
        let w = bal
            .war()
            .ok_or_else(|| invalid("This mode has no fleets."))?;
        if attacker.ships < MINIMUM_ESCORT {
            return Err(invalid("Send at least one escorting warship."));
        }
        defenses(world.lattice, world.ground_site)?;
        for (party, p) in [(&attacker, 0), (&world.combatant, 1)] {
            self.validate_manifest(party.forces(), w)?;
            party.apply(bal, &mut self.state.players[p])?;
        }
        let defender = self.state.players[1].player_id;
        let mut l = self
            .state
            .locations
            .iter()
            .find(|l| l.controller == Some(defender))
            .unwrap()
            .clone();
        l.military.forces = world.combatant.forces();
        l.economy.connected_to_empire = !world.cut_off;
        l.infrastructure = [
            (InfrastructureKind::DefenseLattice, world.lattice),
            (InfrastructureKind::GroundDefenseSite, world.ground_site),
        ]
        .into_iter()
        .filter(|(_, level)| *level > 0)
        .map(|(kind, tier)| InfrastructureState {
            kind,
            tier,
            condition: InfrastructureCondition::Operational,
            wear: 0,
        })
        .collect();
        let mut intel = self.military_intel(&l);
        intel.isolate_surface();
        let forces = attacker.forces();
        let (orbit, surface, result) = invasion(
            forces,
            self.strengths(self.state.players[0].player_id),
            &intel,
            w.round_ticks,
            [attacker.stance, world.combatant.stance],
        );
        let mut left = forces;
        let mut garrison = intel.forces;
        let mut stages = vec![];
        for (stage, fixed, battle) in [
            ("orbit", intel.fixed.ships, Some(orbit)),
            ("surface", intel.fixed.troops, surface),
        ] {
            let Some(b) = battle else { continue };
            left = left.minus(b.attacker_losses);
            garrison = garrison.minus(b.defender_losses);
            if b.ticks > 0 {
                stages.push(json!({
                    "stage": stage, "rounds": b.ticks / w.round_ticks, "ticks": b.ticks,
                    "winner": if b.attacker_wins { "attacker" } else { "defender" },
                    "attacker": {"strength": b.attack, "fixed": 0, "losses": b.attacker_losses},
                    "defender": {"strength": b.defence, "fixed": fixed, "losses": b.defender_losses}
                }));
            }
        }
        let mut cost = batch_cost(&w.warship.cost, forces.ships);
        cost.add_assign(&batch_cost(&w.ground_force.cost, forces.troops));
        let outcome = if result == ResultStage::RepelledOnSurface {
            json!("landing_repelled")
        } else {
            json!(result)
        };
        Ok(json!({
            "stages": stages, "result": outcome,
            "attacker_left": left, "defender_left": garrison,
            "hold_ticks": (result == ResultStage::Occupation).then(|| self.occupation_ticks(self.state.players[0].player_id)),
            "build": {
                "cost": Resources::from(&cost),
                "ticks": forces.ships * w.warship.ticks + forces.troops * w.ground_force.ticks,
                "shipyard_levels": forces.ships.div_ceil(w.warship.support),
                "works_levels": forces.troops.div_ceil(w.ground_force.support)
            }
        }))
    }

    pub fn forecast_strike(
        &self,
        salvo: Salvo,
        world: StrikeWorld,
    ) -> Result<Value, ValidationError> {
        let bal = &self.config.balance;
        let r = bal
            .friction
            .as_ref()
            .and_then(|f| f.ordnance.as_ref())
            .ok_or_else(|| invalid("This mode has no strategic strikes."))?;
        defenses(world.lattice, world.ground_site)?;
        self.validate_manifest(
            Forces {
                ships: world.ships,
                troops: 0,
            },
            bal.war()
                .ok_or_else(|| invalid("This mode has no fleets."))?,
        )?;
        let cap = bal.level_cap(
            &LocationKind::HabitablePlanet,
            &InfrastructureKind::StrategicArsenal,
        );
        if salvo.warheads == 0 || salvo.warheads > u32::from(cap) * r.capacity_per_level {
            return Err(invalid("Choose a positive salvo that fits in one arsenal."));
        }
        let capacity = interception(
            world.lattice.into(),
            world.ground_site.into(),
            world.ships,
            world.blockaded,
        );
        let f = salvo.forecast(capacity, false);
        let cost = batch_cost(&r.cost, salvo.warheads);
        Ok(json!({
            "intercepted": f.intercepted, "landed": f.landing, "result": salvo.outcome(f.landing),
            "needed_to_cripple": capacity + StrikeYield::Cripple.threshold(),
            "needed_to_destroy": capacity + StrikeYield::Destroy.threshold(),
            "build": {
                "cost": Resources::from(&cost), "ticks": salvo.warheads * r.build_ticks.get(),
                "arsenal_levels": salvo.warheads.div_ceil(r.capacity_per_level)
            }
        }))
    }
}
