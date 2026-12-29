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
    #[serde(default)]
    military: u8,
    #[serde(default)]
    military_alternatives: Vec<u8>,
    military_projects: Option<Vec<String>>,
    coordinator_tier: Option<u8>,
    stance: Stance,
}
#[derive(Deserialize)]
pub struct BattleWorld {
    #[serde(flatten)]
    combatant: Combatant,
    // Earlier calculator requests always modeled a homeworld.
    homeworld: Option<bool>,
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
    if lattice > 0 && lattice < InfrastructureKind::DefenseLattice.min_level() {
        return Err(invalid(
            "Choose no lattice or a lattice of at least level 2.",
        ));
    }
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
        p.model_tier = tier;
        let track = Track::Military;
        let shorthand;
        let ids = if let Some(projects) = self.military_projects.as_deref() {
            projects
        } else {
            // Legacy inputs describe exactly one project at each researched age.
            let levels = track.min_level()..=self.military;
            let picks: BTreeSet<_> = self.military_alternatives.iter().copied().collect();
            if self.military > tier
                || self.military != 0 && levels.is_empty()
                || picks.len() != self.military_alternatives.len()
                || picks.iter().any(|level| !levels.contains(level))
            {
                return Err(invalid(
                    "Choose each Military alternative once, at a researched level.",
                ));
            }
            shorthand = levels
                .map(|level| track.technology_id(level, picks.contains(&level)))
                .collect::<Vec<_>>();
            &shorthand
        };
        if !p.research.set_completed(m, track, ids)
            || p.research.level_for(ResearchBranch::Technology(track)) > tier
        {
            return Err(invalid(
                "Choose unique Military projects with prerequisites available at this model tier.",
            ));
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
    /// Minimum total factory levels for a manifest. Bonus support is per site,
    /// so spread the levels over as many working factories as possible.
    fn factory_levels(
        &self,
        forces: Forces,
        w: &WarRules,
        reserves: Forces,
    ) -> Result<Forces, ValidationError> {
        let required = |unit: UnitKind| {
            let count = forces.count(unit);
            if count == 0 {
                return Ok(0);
            }
            let factory = unit.factory();
            let first = u32::from(factory.min_level());
            let mut sites = 0;
            let mut cap = 0;
            for l in &self.scenario.starting_locations {
                let max = u32::from(self.config.balance.level_cap(&l.kind, &factory));
                if max >= first {
                    sites += 1;
                    cap += max;
                }
            }
            (first..=cap)
                .find(|&levels| {
                    let factories = sites.min(levels / first);
                    count <= levels * unit.rule(w).support + factories * reserves.count(unit)
                })
                .ok_or_else(|| invalid("These forces exceed the support available in this system."))
        };
        Ok(Forces {
            ships: required(UnitKind::Warship)?,
            troops: required(UnitKind::GroundForce)?,
        })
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
        attacker.apply(bal, &mut self.state.players[0])?;
        world.combatant.apply(bal, &mut self.state.players[1])?;
        let reserves = |p: &PlayerState| p.unit_reserves(bal.mind.as_ref());
        let player = &self.state.players[0];
        let levels = self.factory_levels(attacker.forces(), w, reserves(player))?;
        self.factory_levels(
            world.combatant.forces(),
            w,
            reserves(&self.state.players[1]),
        )?;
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
            (InfrastructureKind::MilitaryWorks, world.ground_site),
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
            world.homeworld.unwrap_or(true),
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
        let ticks = |kind| player.unit_ticks(bal.mind.as_ref(), w, kind);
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
                "ticks": forces.ships * ticks(UnitKind::Warship) + forces.troops * ticks(UnitKind::GroundForce),
                "shipyard_levels": levels.ships,
                "works_levels": levels.troops
            }
        }))
    }

    pub fn forecast_strike(
        &self,
        salvo: Salvo,
        world: StrikeWorld,
        payload_fabrication: bool,
    ) -> Result<Value, ValidationError> {
        let bal = &self.config.balance;
        let r = bal
            .friction
            .as_ref()
            .and_then(|f| f.ordnance.as_ref())
            .ok_or_else(|| invalid("This mode has no strategic strikes."))?;
        defenses(world.lattice, world.ground_site)?;
        self.factory_levels(
            Forces {
                ships: world.ships,
                troops: 0,
            },
            bal.war()
                .ok_or_else(|| invalid("This mode has no fleets."))?,
            Forces::default(),
        )?;
        let saved = if payload_fabrication {
            bal.mind
                .as_ref()
                .and_then(|m| m.tracks.get(&Track::Military))
                .and_then(|nodes| nodes.get(&crate::balance::TRANSCENDENT))
                .and_then(|n| n.alternative.as_ref())
                .and_then(|a| a.bonuses.get(&crate::mind::Bonus::PayloadFabrication))
                .copied()
                .ok_or_else(|| invalid("Payload Fabrication is unavailable in this mode."))?
        } else {
            0
        };
        let cap = bal.level_cap(
            &LocationKind::HabitablePlanet,
            &InfrastructureKind::StrategicArsenal,
        );
        let levels = (InfrastructureKind::StrategicArsenal.min_level()..=cap)
            .find(|&level| salvo.warheads > 0 && salvo.warheads <= r.storage(level, saved))
            .ok_or_else(|| invalid("Choose a positive salvo that fits in one arsenal."))?;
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
                "cost": Resources::from(&cost), "ticks": salvo.warheads * r.fabrication_ticks(saved),
                "arsenal_levels": levels
            }
        }))
    }
}
