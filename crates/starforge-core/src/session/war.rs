mod engagement;
use super::*;
use crate::{
    mind::{AgentKind, Bonus, MindRules},
    war::*,
};

fn invalid(msg: &str) -> ValidationError {
    ValidationError::new("military_order", msg)
}
fn notice(action: WarEvent, body: u32, other: Option<PlayerId>, text: String) -> EventKind {
    EventKind::War {
        battle: None,
        strike: None,
        action,
        body,
        other,
        text,
    }
}
impl crate::PlayerState {
    pub(crate) fn unit_ticks(&self, mind: Option<&MindRules>, w: &WarRules, unit: UnitKind) -> u32 {
        let specialist = match unit {
            UnitKind::Warship => Bonus::ShipAssembly,
            UnitKind::GroundForce => Bonus::TroopDrills,
        };
        let saved = self.tech(mind, Bonus::RapidAssembly) + self.tech(mind, specialist);
        unit.rule(w).ticks.saturating_sub(saved).max(1)
    }

    pub(crate) fn unit_reserves(&self, mind: Option<&MindRules>) -> Forces {
        let reserves = self.tech(mind, Bonus::UnitReserves);
        Forces {
            ships: reserves,
            troops: reserves + self.tech(mind, Bonus::ForwardBases),
        }
    }
}

impl GameSession {
    fn rules(&self) -> Result<&WarRules, ValidationError> {
        self.config
            .balance
            .war()
            .ok_or_else(|| invalid("This scenario has no fleets."))
    }
    pub(crate) fn war_gate(
        &self,
        l: &LocationState,
        k: &InfrastructureKind,
    ) -> Option<ValidationError> {
        if *k == InfrastructureKind::StrategicArsenal
            && (self
                .config
                .balance
                .friction
                .as_ref()
                .and_then(|r| r.ordnance.as_ref())
                .is_none()
                || l.controller.is_none_or(|id| self.ordnance_level(id) == 0)
                || l.working_level(InfrastructureKind::Datacenter)
                    < u32::from(crate::balance::ARSENAL_DATACENTER))
        {
            return Some(invalid(
                "Research Military level 3 and develop a working level-three datacenter here.",
            ));
        }
        self.config.balance.war()?;
        if k.orbital()
            && !l.infrastructure.iter().any(|i| &i.kind == k)
            && l.slots_used() >= l.orbital_slots.into()
        {
            return Some(invalid("Every orbital slot is occupied or reserved."));
        }
        None
    }
    pub(crate) fn strengths(&self, id: PlayerId) -> Forces {
        let Ok(w) = self.rules() else {
            return Forces::default();
        };
        let p = self.player_state(id).unwrap();
        let m = self.config.balance.mind.as_ref();
        let power = |base, t| {
            crate::balance::percent(
                base,
                100 + p.tech(m, t) + p.agent_bonus(m, AgentKind::BattleCoordinator),
            )
        };
        Forces {
            ships: power(w.warship.strength, Bonus::OrbitalWarfare),
            troops: power(w.ground_force.strength, Bonus::PlanetaryWarfare),
        }
    }
    pub(crate) fn military_intel(&self, l: &LocationState) -> Intel {
        let Some(w) = self.config.balance.war() else {
            return Intel::default();
        };
        let c = self.config.balance.conflict().unwrap();
        let scale = |n, t| {
            crate::balance::percent(
                n,
                100 + self.combat_bonus(l, t, AgentKind::BattleCoordinator),
            )
        };
        let cut_ticks = self.raid_cut_ticks(l, c.cut_ticks);
        let mut stationed_strength =
            if self.config.balance.friction.is_some() && !l.economy.connected_to_empire {
                Forces {
                    ships: w.warship.strength,
                    troops: w.ground_force.strength,
                }
            } else {
                l.controller
                    .map_or_else(Forces::default, |id| self.strengths(id))
            };
        // An occupying force has to guard supply routes and police the captured installations.
        if self.config.balance.friction.is_some() && l.pacification_ticks_remaining > 0 {
            stationed_strength.ships = stationed_strength
                .ships
                .div_ceil(crate::state::PACIFICATION_DIVISOR);
            stationed_strength.troops = stationed_strength
                .troops
                .div_ceil(crate::state::PACIFICATION_DIVISOR);
        }
        let orbital_holder = l
            .military
            .siege
            .as_ref()
            .filter(|s| self.state.players.len() > 2 && s.forces.ships > 0)
            .map(|s| OrbitalHolder {
                player: s.attacker,
                ships: s.forces.ships,
                strength: self.strengths(s.attacker).ships,
            });
        Intel {
            isolated_surface: self.config.balance.friction.as_ref().map(|_| {
                if l.pacification_ticks_remaining > 0 {
                    (
                        w.ground_force
                            .strength
                            .div_ceil(crate::state::PACIFICATION_DIVISOR),
                        crate::state::PACIFICATION_GROUND_DEFENCE,
                    )
                } else {
                    (w.ground_force.strength, c.garrison(l))
                }
            }),
            crippled: !l.crippled_families.is_empty(),
            observed_tick: Some(self.current_tick().0),
            orbital_holder,
            remnant: self.private_intel().then_some(l.hostile_remnant.is_some()),
            interception: Some(l.interception()),
            arsenal: l.working_level(InfrastructureKind::StrategicArsenal) > 0,
            destroyed: l.territory == TerritoryState::Destroyed,
            owner: l.controller,
            forces: l.military.forces,
            strength: stationed_strength,
            fixed: Forces {
                ships: scale(
                    l.working_level(InfrastructureKind::DefenseLattice) * w.lattice,
                    Bonus::OrbitalWarfare,
                ),
                troops: if l.pacification_ticks_remaining > 0 {
                    crate::state::PACIFICATION_GROUND_DEFENCE
                } else {
                    scale(c.garrison(l), Bonus::PlanetaryWarfare)
                },
            },
            used_slots: l.slots_used(),
            cut_ticks,
            restore_at: l.relay_restore_at,
            connected: l.economy.connected_to_empire,
            contribution: l.economy.generated_energy + l.economy.datacenter_capacity,
        }
    }
    pub(super) fn record_survey(&mut self, id: PlayerId, body: u32) {
        if self.config.balance.war().is_some()
            && let Ok(l) = self.location_state(body)
        {
            let intel = self.military_intel(l);
            self.player_state_mut(id)
                .unwrap()
                .visibility
                .surveys
                .insert(body, intel);
        }
    }
    pub(crate) fn known_defenders(
        &self,
        id: PlayerId,
        l: &LocationState,
        live: bool,
    ) -> Option<Intel> {
        if live
            || l.military
                .battle
                .as_ref()
                .is_some_and(|b| b.attacker == id || b.defender == id)
            || l.military.siege.as_ref().is_some_and(|s| s.attacker == id)
        {
            Some(self.military_intel(l))
        } else {
            self.player_state(id)
                .ok()?
                .visibility
                .surveys
                .get(&l.location_id)
                .cloned()
        }
    }
    fn support(&self, id: PlayerId, unit: UnitKind) -> Support {
        let mut s = Support::default();
        let rule = unit.rule(self.rules().unwrap());
        let reserves = self
            .player_state(id)
            .unwrap()
            .unit_reserves(self.config.balance.mind.as_ref())
            .count(unit);
        for l in &self.state.locations {
            if l.controller == Some(id) {
                let levels = if self.config.balance.friction.is_some() {
                    l.factory_level(unit)
                } else {
                    l.working_level(unit.factory())
                };
                if levels > 0 {
                    s.total += levels * rule.support + reserves;
                }
                s.used += l.military.forces.count(unit)
                    + l.military.queue.iter().filter(|u| **u == unit).count() as u32;
            }
            if let Some(b) = &l.military.battle
                && b.attacker == id
            {
                s.used += b.fleet.count(unit);
            }
            for (_, f) in l.military.waiting.iter().filter(|(p, _)| *p == id) {
                s.used += f.count(unit);
            }
            if let Some(b) = &l.military.siege
                && b.attacker == id
            {
                s.used += b.forces.count(unit);
            }
        }
        s.used += self
            .state
            .transits
            .iter()
            .filter(|t| t.player_id == id)
            .filter_map(|t| t.forces)
            .map(|f| f.count(unit))
            .sum::<u32>();
        s
    }
    pub(crate) fn unit_option(
        &self,
        id: PlayerId,
        l: &LocationState,
        unit: UnitKind,
    ) -> UnitOption {
        let w = self.rules().unwrap();
        let rule = unit.rule(w);
        let player = self.player_state(id).unwrap();
        let ticks = player.unit_ticks(self.config.balance.mind.as_ref(), w, unit);
        let supported = self.support(id, unit);
        let reason = if self.skirmish_finished() {
            Some("The match has ended".into())
        } else if player.model_tier < unit.factory().min_level() {
            Some("Reach Analytical to build warships.".into())
        } else if l.recycling(&unit.factory()) {
            Some("This factory is being recycled.".into())
        } else if l.factory_level(unit) == 0 {
            Some(format!(
                "Needs a working {}.",
                <&str>::from(&unit.factory()).replace('_', " ")
            ))
        } else if !l.economy.connected_to_empire && self.config.balance.friction.is_none() {
            Some("Reconnect the world's relay.".into())
        } else if supported.used >= supported.total {
            Some(format!(
                "Build or upgrade a {} to support more units.",
                <&str>::from(&unit.factory()).replace('_', " ")
            ))
        } else {
            self.available_stock(id, l)
                .shortfall(&rule.cost)
                .map(|e| e.message)
        };
        UnitOption {
            unit,
            name: unit.name().into(),
            cost: (&rule.cost).into(),
            ticks,
            strength: self.military_intel(l).strength.count(unit),
            enabled: reason.is_none(),
            reason,
            queued: l.military.queue.iter().filter(|u| **u == unit).count() as u32,
            remaining_ticks: (l.military.queue.first() == Some(&unit))
                .then(|| ticks.saturating_sub(l.military.work).max(1)),
            supported,
        }
    }
    pub(super) fn queue_units(
        &mut self,
        id: PlayerId,
        body: u32,
        unit: UnitKind,
        count: u32,
    ) -> Result<Vec<EventKind>, ValidationError> {
        let rule = unit.rule(self.rules()?).clone();
        let l = self.controlled_location_state(id, body)?;
        let offer = self.unit_option(id, l, unit);
        if let Some(msg) = offer.reason {
            return Err(invalid(&msg));
        }
        if count == 0 || count > offer.supported.total.saturating_sub(offer.supported.used) {
            return Err(invalid(
                "Choose a positive count within your support capacity.",
            ));
        }
        let cost = crate::war::batch_cost(&rule.cost, count);
        self.pay_project_cost(
            id,
            body,
            l.economy.connected_to_empire,
            &cost,
            "unit construction",
        )?;
        self.location_state_mut(body)?
            .military
            .queue
            .extend(std::iter::repeat_n(unit, count as usize));
        self.state.recompute_economy(&self.config.balance);
        Ok(vec![])
    }
    pub(super) fn cancel_units(
        &mut self,
        id: PlayerId,
        body: u32,
        unit: UnitKind,
    ) -> Result<Vec<EventKind>, ValidationError> {
        let rule = unit.rule(self.rules()?).clone();
        let l = self.controlled_location_state_mut(id, body)?;
        let mut first = true;
        let old = l.military.queue.len();
        l.military
            .queue
            .retain(|u| std::mem::take(&mut first) || *u != unit);
        let count = (old - l.military.queue.len()) as u32;
        if count == 0 {
            return Err(invalid(
                "No waiting units of this kind. The active unit is already in production.",
            ));
        }
        l.stockpiles
            .add_assign(&crate::war::batch_cost(&rule.cost, count));
        self.state.recompute_economy(&self.config.balance);
        Ok(vec![])
    }
    pub(crate) fn available_forces(&self, id: PlayerId, l: &LocationState) -> Option<Forces> {
        if l.controller == Some(id) {
            Some(l.military.forces)
        } else {
            l.military
                .siege
                .as_ref()
                .filter(|s| s.attacker == id)
                .map(|s| s.forces)
        }
    }
    pub(crate) fn fleet_ticks(&self, id: PlayerId, origin: u32, target: u32) -> Option<u32> {
        Some(
            self.fleet_cruise_ticks(id, origin, target)?
                .max(self.muster_window(id, target)),
        )
    }
    // Short outward missions muster at their origin. Friendly reinforcements and withdrawals fly immediately.
    // A party already fighting at the destination has also given away its approach.
    pub(crate) fn muster_window(&self, id: PlayerId, target: u32) -> u32 {
        if self.location_state(target).is_ok_and(|l| {
            l.controller == Some(id)
                || l.military
                    .battle
                    .as_ref()
                    .is_some_and(|b| b.attacker == id || b.defender == id)
        }) {
            0
        } else {
            self.config.balance.war().map_or(0, |w| w.attack_warning)
        }
    }
    fn fleet_cruise_ticks(&self, id: PlayerId, origin: u32, target: u32) -> Option<u32> {
        let now = self.current_tick().0;
        Some(self.flight_ticks(
            self.flight_owner(id, self.location_state(origin).ok()?),
            crate::orbit::distance(
                self.position_at(origin, now)?,
                self.position_at(target, now)?,
            ),
            &TransitKind::Fleet,
        ))
    }
    pub(crate) fn best_fleet(
        &self,
        id: PlayerId,
        target: u32,
        intel: &Intel,
    ) -> Option<(u32, Forces, u32)> {
        let strength = self.strengths(id);
        self.state
            .locations
            .iter()
            .filter(|l| l.location_id != target && l.controller == Some(id))
            .filter_map(|l| {
                let f = l.military.forces;
                Some((
                    l.location_id,
                    f,
                    self.fleet_ticks(id, l.location_id, target)?,
                ))
            })
            .max_by_key(|(origin, f, eta)| {
                (
                    f.ships * strength.ships > intel.orbital_defence_against(id)
                        && f.troops * strength.troops > intel.surface_defence(),
                    f.ships * strength.ships > intel.orbital_defence_against(id),
                    f.ships > 0,
                    Reverse(*eta),
                    f.troops,
                    f.ships,
                    Reverse(*origin),
                )
            })
    }
    pub(crate) fn fleet_validation(
        &self,
        id: PlayerId,
        origin: u32,
        target: u32,
        f: Forces,
    ) -> Result<(), ValidationError> {
        self.rules()?;
        if self.player_state(id)?.model_tier < crate::balance::ANALYTICAL {
            return Err(invalid("Reach Analytical to move forces."));
        }
        let from = self.location_state(origin)?;
        let to = self.location_state(target)?;
        let stationed = self
            .available_forces(id, from)
            .ok_or_else(|| invalid("Choose your own world or a fleet holding a blockade."))?;
        if from
            .military
            .battle
            .as_ref()
            .is_some_and(|b| b.attacker == id && from.controller != Some(id))
        {
            return Err(invalid("Use retreat to break off this engagement."));
        }
        if origin == target || f.ships < MINIMUM_ESCORT {
            return Err(invalid(
                "Select another world and at least one escorting warship.",
            ));
        }
        if f.ships > stationed.ships || f.troops > stationed.troops {
            return Err(invalid("These units are not stationed at the origin."));
        }
        if from.controller != Some(id) && to.controller != Some(id) {
            return Err(invalid("Withdraw blockading forces to a world you own."));
        }
        if from.controller != Some(id) && f.ships == stationed.ships && f.troops < stationed.troops
        {
            return Err(invalid("Take the remaining troops with the last escort."));
        }
        if to.controller != Some(id)
            && !self
                .player_state(id)?
                .visibility
                .surveyed_location_ids
                .contains(&target)
        {
            return Err(invalid("Survey the destination before sending a fleet."));
        }
        Ok(())
    }
    pub(super) fn send_fleet(
        &mut self,
        id: PlayerId,
        origin: u32,
        target: u32,
        f: Forces,
    ) -> Result<Vec<EventKind>, ValidationError> {
        self.fleet_validation(id, origin, target, f)?;
        let travel = self
            .fleet_ticks(id, origin, target)
            .ok_or_else(|| invalid("No flight route."))?;
        let (departing, mut events) = self.evacuation(id, origin, f);
        let l = self.location_state_mut(origin)?;
        if l.controller == Some(id) {
            l.military.forces = l.military.forces.minus(f);
        } else if let Some(s) = &mut l.military.siege {
            s.forces = s.forces.minus(f);
            if (s.forces.troops == 0 && s.capture_at.take().is_some()) || s.forces.ships == 0 {
                events.push(notice(
                    WarEvent::OccupationWithdrawn,
                    origin,
                    l.controller,
                    "The besieging fleet withdrew its forces.".into(),
                ));
            }
            if s.forces.ships == 0 && l.military.battle.is_none() {
                l.military.siege = None;
                events.push(notice(
                    WarEvent::BlockadeWithdrawn,
                    origin,
                    l.controller,
                    "The last blockading ship withdrew.".into(),
                ));
            }
        }
        if departing.ships == 0 {
            self.state.recompute_economy(&self.config.balance);
            return Ok(events);
        }
        let f = departing;
        self.launch_flight(id, origin, target, f, travel);
        let attack = self
            .location_state(target)?
            .controller
            .is_some_and(|owner| owner != id);
        let action = if attack {
            WarEvent::AttackLaunched
        } else {
            WarEvent::FleetLaunched
        };
        let manifest = f.manifest();
        let known_owner = self
            .known_defenders(
                id,
                self.location_state(target)?,
                self.sensors(id).is_some_and(|s| self.sees_body(&s, target)),
            )
            .and_then(|i| i.owner);
        events.push(notice(
            action,
            target,
            known_owner,
            format!("Fleet launched with {manifest}. Flights cannot be recalled."),
        ));
        self.state.recompute_economy(&self.config.balance);
        Ok(events)
    }
    fn launch_flight(&mut self, id: PlayerId, origin: u32, target: u32, f: Forces, ticks: u32) {
        let muster =
            ticks.saturating_sub(self.fleet_cruise_ticks(id, origin, target).unwrap_or(ticks));
        self.state.transits.push(TransitState {
            transit_id: self.state.next_transit_id(),
            contact_ids: Default::default(),
            depart_tick: TickId(self.current_tick().0 + u64::from(muster)),
            eta_tick: TickId(self.current_tick().0 + u64::from(ticks)),
            origin_id: origin,
            destination_id: target,
            kind: TransitKind::Fleet,
            salvo: None,
            warned: vec![],
            forces: Some(f),
            force: None,
            player_id: id,
        });
        self.state
            .transits
            .sort_by_key(|t| (t.eta_tick, t.transit_id));
    }
    pub(super) fn occupation_ticks(&self, id: PlayerId) -> u32 {
        let bonus = self
            .player_state(id)
            .unwrap()
            .tech(self.config.balance.mind.as_ref(), Bonus::SwarmTactics);
        crate::mind::reduced_ticks(self.rules().unwrap().hold, bonus)
    }

    // A captured homeworld held by the victor is an ordinary colony from then on.
    fn landing_hold(&self, attacker: PlayerId, l: &LocationState, owner: Option<PlayerId>) -> u32 {
        if owner.is_some() && l.homeworld_of == owner {
            self.occupation_ticks(attacker)
        } else {
            0
        }
    }

    pub(crate) fn battle(
        &self,
        id: PlayerId,
        f: Forces,
        mut intel: Intel,
        l: &LocationState,
        stale: bool,
    ) -> BattleForecast {
        let w = self.rules().unwrap();
        if intel.owner != Some(id) {
            intel.isolate_surface();
        }
        if let Some(s) = &l.military.siege
            && (l.controller == Some(id) || s.attacker == id)
        {
            if l.controller == Some(id) {
                intel.forces = s.forces;
                if s.capture_at.is_none() {
                    intel.forces.troops = 0;
                }
                intel.fixed = Forces::default();
                intel.strength = self.strengths(s.attacker);
            } else {
                if s.forces.ships > 0 {
                    intel.fixed.ships = 0;
                    intel.forces.ships = 0;
                }
                if s.capture_at.is_some() {
                    intel.fixed.troops = 0;
                    intel.forces.troops = 0;
                }
            }
        }
        // A third fleet must defeat the current orbital holder. Cut off from their
        // escorts, its landing party surrenders. The legal owner's surface still defends.
        intel.use_hostile_blockade(id);
        let continuing_hold = l
            .military
            .siege
            .as_ref()
            .filter(|s| s.attacker == id)
            .and_then(|s| s.capture_at);
        let hold = continuing_hold.map_or_else(
            || self.landing_hold(id, l, intel.owner),
            |t| t.0.saturating_sub(self.current_tick().0) as u32,
        );
        let mut plan = forecast_with_round_ticks(
            f,
            self.strengths(id),
            &intel,
            hold,
            stale,
            w.round_ticks.max(1),
        );
        if let Some(s) = &l.military.siege {
            if l.controller == Some(id) {
                plan.hold_ticks = None;
                plan.summary = match plan.result {
                    ResultStage::Unknown
                    | ResultStage::RelayCut
                    | ResultStage::Relieved
                    | ResultStage::BlockadeBroken => {
                        unreachable!("ordinary invasion")
                    }
                    ResultStage::RepelledInOrbit => "Relief fails in orbit.",
                    ResultStage::RepelledOnSurface => {
                        "Orbit reopens. Surviving occupiers remain isolated."
                    }
                    ResultStage::Occupation | ResultStage::Capture => {
                        "Relief wins orbit and surface."
                    }
                    ResultStage::Blockade => {
                        "Relief reopens orbit. Any surviving occupiers remain isolated."
                    }
                }
                .into();
                if plan.result != ResultStage::RepelledInOrbit {
                    plan.result = if s.capture_at.is_some()
                        && s.forces.troops > 0
                        && !plan.surface.as_ref().is_some_and(|s| s.attacker_wins)
                    {
                        ResultStage::BlockadeBroken
                    } else {
                        ResultStage::Relieved
                    };
                }
                plan.summary += &format!(
                    " Orbital strength {} against {}. Flights cannot be recalled.",
                    self.strengths(id).ships.saturating_mul(f.ships),
                    intel.orbital_defence()
                );
            } else if s.attacker == id
                && s.forces.ships == 0
                && plan.result == ResultStage::RepelledInOrbit
                && let Some(orbit) = &mut plan.orbit
            {
                // Troops already ashore did not embark on the relief flight.
                orbit.attacker_losses.troops =
                    orbit.attacker_losses.troops.saturating_sub(s.forces.troops);
            }
        }
        plan
    }
    pub(super) fn log_war(&mut self, id: PlayerId, kind: EventKind) {
        self.event_log.push(EventRecord {
            tick_id: self.current_tick(),
            player_id: Some(id),
            kind,
        });
    }
    pub(super) fn relief_order(
        &self,
        id: PlayerId,
        frame: &crate::frame::Frame,
        tuning: crate::config::BotTuning,
    ) -> Option<crate::frame::Command> {
        use crate::frame::{Command, Owner};
        let mut targets: Vec<_> = frame.bodies.iter().filter(|b| b.intel == "owned").collect();
        targets.sort_by_key(|b| (Reverse(crate::bot::development(b)), b.id));
        for target in targets {
            if target
                .contest
                .as_ref()
                .is_some_and(|c| c.engagement.is_some())
            {
                continue;
            }
            let hostile = target.contest.is_some()
                || (tuning.defend_contacts
                    && frame.transits.iter().any(|t| {
                        t.owner == Owner::Rival && t.kind == "fleet" && t.destination == target.id
                    }));
            if !hostile
                || frame.transits.iter().any(|t| {
                    t.owner == Owner::You && t.kind == "fleet" && t.destination == target.id
                })
            {
                continue;
            }
            let mut candidates = frame
                .bodies
                .iter()
                .filter(|b| b.intel == "owned" && b.id != target.id)
                .filter_map(|b| {
                    let f = b.forces?;
                    (f.ships > 0).then_some((b.id, f))
                })
                .collect::<Vec<_>>();
            candidates.sort_by_key(|(n, _)| self.fleet_ticks(id, *n, target.id));
            for (origin, f) in candidates {
                if target.contest.is_none()
                    && let Some(incoming) = frame
                        .transits
                        .iter()
                        .filter(|v| {
                            v.owner == Owner::Rival
                                && v.kind == "fleet"
                                && v.destination == target.id
                        })
                        .min_by_key(|v| v.arrive_tick)
                    && self
                        .fleet_ticks(id, origin, target.id)
                        .is_none_or(|ticks| frame.tick + u64::from(ticks) > incoming.arrive_tick)
                {
                    continue;
                }
                let cmd = Command::SendFleet {
                    origin,
                    target: target.id,
                    ships: f.ships,
                    troops: f.troops,
                };
                let l = self.location_state(target.id).ok()?;
                if self.fleet_validation(id, origin, target.id, f).is_ok()
                    && (l.military.siege.is_none()
                        || self.battle(id, f, self.military_intel(l), l, false).result
                            != ResultStage::RepelledInOrbit)
                {
                    return Some(cmd);
                }
            }
        }
        None
    }
    pub(super) fn return_fleet(&mut self, id: PlayerId, body: u32, origin: Option<u32>, f: Forces) {
        if let Some(home) = self
            .state
            .locations
            .iter()
            .filter(|l| l.controller == Some(id))
            .min_by_key(|l| (Some(l.location_id) != origin, l.location_id))
            .map(|l| l.location_id)
            && let Some(ticks) = self.fleet_ticks(id, body, home)
        {
            self.launch_flight(id, body, home, f, ticks);
        }
    }
    pub(super) fn arrive_fleet(&mut self, t: &TransitState) {
        let id = t.player_id;
        let body = t.destination_id;
        let f = t.forces.unwrap_or_default();
        let target = self.location_state(body).unwrap();
        let owner = target.controller;
        let peaceful = target.military.siege.is_none() && target.military.battle.is_none();
        self.log_war(
            id,
            notice(
                WarEvent::FleetArrived,
                body,
                owner,
                format!("Fleet arrived with {}.", f.manifest()),
            ),
        );
        if owner == Some(id) && peaceful {
            let l = self.location_state_mut(body).unwrap();
            l.military.forces = l.military.forces.plus(f);
            return;
        }
        if owner.is_none() {
            // A surveyed neutral world is a flyby, never a free colony.
            self.record_survey(id, body);
            self.return_fleet(id, body, Some(t.origin_id), f);
            return;
        }
        self.arrive_at_contest(id, body, f);
        self.state.recompute_economy(&self.config.balance);
        self.record_survey(id, body);
    }
    pub(super) fn advance_war(&mut self) {
        let Some(w) = self.config.balance.war().cloned() else {
            return;
        };
        if self.skirmish_finished() {
            return;
        }
        let now = self.state.tick_id;
        for index in 0..self.state.locations.len() {
            let l = &self.state.locations[index];
            let Some(owner) = l.controller else { continue };
            let body = l.location_id;
            if let Some(&unit) = l.military.queue.first()
                && (l.economy.connected_to_empire || self.config.balance.friction.is_some())
                && l.factory_level(unit) > 0
            {
                let ticks = self.player_state(owner).unwrap().unit_ticks(
                    self.config.balance.mind.as_ref(),
                    &w,
                    unit,
                );
                let l = &mut self.state.locations[index];
                l.military.work += 1;
                if l.military.work >= ticks {
                    l.military.work = 0;
                    l.military.queue.remove(0);
                    match unit {
                        UnitKind::Warship => l.military.forces.ships += 1,
                        UnitKind::GroundForce => l.military.forces.troops += 1,
                    }
                    self.event_log.push(EventRecord {
                        tick_id: now,
                        player_id: Some(owner),
                        kind: notice(
                            WarEvent::UnitBuilt,
                            body,
                            None,
                            format!("{} ready for orders.", unit.name()),
                        ),
                    });
                }
            }
            self.advance_battle(body);
            let l = &mut self.state.locations[index];
            let Some(s) = &mut l.military.siege else {
                continue;
            };
            if s.forces.ships == 0 {
                if let Some(t) = &mut s.capture_at {
                    t.0 += 1;
                }
                continue;
            }
            if s.capture_at.is_none_or(|t| t > now) {
                continue;
            }
            self.complete_capture(body, owner);
            if self.skirmish_finished() {
                break;
            }
        }
    }

    // New colony landings and completed holds (including those in old saves)
    // transfer the same surviving forces, damage and recovery period.
    fn complete_capture(&mut self, body: u32, owner: PlayerId) {
        let recovery = self.rules().unwrap().pacification;
        let wear = &self.config.balance.wear;
        let l = self
            .state
            .locations
            .iter_mut()
            .find(|l| l.location_id == body)
            .unwrap();
        let s = l.military.siege.take().unwrap();
        l.friction.incident = None;
        l.friction.warhead_work = None;
        l.controller = Some(s.attacker);
        l.military.forces = s.forces;
        l.military.queue.clear();
        l.military.work = 0;
        l.infrastructure_projects.clear();
        l.relay_restore_at = None;
        l.relay_status = RelayStatus::Connected;
        l.pacification_ticks_remaining = recovery;
        for i in &mut l.infrastructure {
            if i.condition == InfrastructureCondition::Offline {
                continue;
            }
            if matches!(
                i.kind,
                InfrastructureKind::MilitaryWorks | InfrastructureKind::DefenseLattice
            ) {
                i.condition = InfrastructureCondition::Offline;
                i.wear = wear.offline;
            } else {
                i.condition = InfrastructureCondition::Degraded;
                i.wear = i.wear.max(wear.degraded);
            }
        }
        let attacker = s.attacker;
        self.state.recompute_economy(&self.config.balance);
        for seat in [attacker, owner] {
            self.player_state_mut(seat)
                .unwrap()
                .visibility
                .mark_surveyed(body);
            self.record_survey(seat, body);
        }
        self.log_war(
            attacker,
            EventKind::LocationCaptured {
                location_id: body,
                attacker_id: attacker,
                defender_id: owner,
                pacification_ticks: recovery,
            },
        );
        self.check_defeat(owner, Some(attacker));
    }
}
