use super::*;
use crate::{
    frame::ProjectOption,
    mind::{AgentKind, Track},
    war::*,
};

fn invalid(msg: &str) -> ValidationError {
    ValidationError::new("military_order", msg)
}
fn notice(action: WarEvent, body: u32, other: Option<PlayerId>, text: String) -> EventKind {
    EventKind::War {
        strike: None,
        action,
        body,
        other,
        text,
    }
}
impl GameSession {
    fn rules(&self) -> Result<&WarRules, ValidationError> {
        self.config
            .balance
            .war()
            .ok_or_else(|| invalid("This scenario has no fleets or capital relocation."))
    }
    pub(crate) fn war_gate(
        &self,
        tier: u8,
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
                || l.working_level(InfrastructureKind::Datacenter) < 3)
        {
            return Some(invalid(
                "Research Strategic Ordnance and develop a working level-three datacenter here.",
            ));
        }
        self.config.balance.war()?;
        if tier < 2
            && matches!(
                k,
                InfrastructureKind::ShipyardRing | InfrastructureKind::MilitaryWorks
            )
        {
            return Some(invalid("Reach Analytical to build military production."));
        }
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
            ships: power(w.warship.strength, Track::OrbitalWarfare),
            troops: power(w.ground_force.strength, Track::PlanetaryWarfare),
        }
    }
    pub(crate) fn military_intel(&self, l: &LocationState) -> Intel {
        let Some(w) = self.config.balance.war() else {
            return Intel::default();
        };
        let c = self.config.balance.conflict().unwrap();
        let capital = l
            .controller
            .and_then(|id| self.player_state(id).ok())
            .is_some_and(|p| p.capital == Some(l.location_id));
        let scale = |n, t| {
            crate::balance::percent(
                n,
                100 + self.combat_bonus(l, t, AgentKind::BattleCoordinator),
            )
        };
        let relay = infrastructure_family_level(&l.infrastructure, InfrastructureKind::RelayUplink)
            .clamp(1, 5);
        let cut_ticks = crate::balance::percent(
            c.cut_ticks[relay as usize - 1],
            100u32.saturating_sub(self.combat_bonus(
                l,
                Track::ReliabilitySystems,
                AgentKind::LogisticsCoordinator,
            )),
        )
        .max(1);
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
            stationed_strength.ships = stationed_strength.ships.div_ceil(2);
            stationed_strength.troops = stationed_strength.troops.div_ceil(2);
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
            crippled: !l.crippled_families.is_empty(),
            observed_tick: Some(self.current_tick().0),
            orbital_holder,
            remnant: self.private_intel().then_some(l.hostile_remnant.is_some()),
            interception: Some(l.interception()),
            arsenal: l.working_level(InfrastructureKind::StrategicArsenal) > 0,
            destroyed: l.territory == TerritoryState::Destroyed,
            owner: l.controller,
            capital,
            forces: l.military.forces,
            strength: stationed_strength,
            fixed: Forces {
                ships: scale(
                    l.working_level(InfrastructureKind::DefenseLattice) * w.lattice,
                    Track::OrbitalWarfare,
                ),
                troops: if l.pacification_ticks_remaining > 0 {
                    0
                } else {
                    scale(
                        c.garrison(l)
                            + l.working_level(InfrastructureKind::CommandNexus) * c.nexus_defence
                            + u32::from(capital) * c.home_bonus,
                        Track::PlanetaryWarfare,
                    )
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
        if live {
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
        for l in &self.state.locations {
            if l.controller == Some(id) {
                s.total += if self.config.balance.friction.is_some() {
                    l.factory_level(unit)
                } else {
                    l.working_level(unit.factory())
                } * rule.support;
                s.used += l.military.forces.count(unit)
                    + l.military.queue.iter().filter(|u| **u == unit).count() as u32;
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
        let rule = unit.rule(self.rules().unwrap());
        let supported = self.support(id, unit);
        let reason = if self.skirmish_finished() {
            Some("The match has ended".into())
        } else if self.player_state(id).unwrap().model_tier < 2 {
            Some("Reach Analytical to build forces.".into())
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
            ticks: rule.ticks,
            strength: self.military_intel(l).strength.count(unit),
            enabled: reason.is_none(),
            reason,
            queued: l.military.queue.iter().filter(|u| **u == unit).count() as u32,
            remaining_ticks: (l.military.queue.first() == Some(&unit))
                .then(|| rule.ticks.saturating_sub(l.military.work)),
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
    // This depends only on whether the destination is ours and cannot reveal a hidden enemy capital.
    pub(crate) fn muster_window(&self, id: PlayerId, target: u32) -> u32 {
        if self
            .location_state(target)
            .is_ok_and(|l| l.controller == Some(id))
        {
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
        let from = self.location_state(origin)?;
        let to = self.location_state(target)?;
        let stationed = self
            .available_forces(id, from)
            .ok_or_else(|| invalid("Choose your own world or a fleet holding a blockade."))?;
        if origin == target || f.ships == 0 {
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
        let mut events = vec![];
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
            if s.forces.ships == 0 {
                l.military.siege = None;
                events.push(notice(
                    WarEvent::BlockadeWithdrawn,
                    origin,
                    l.controller,
                    "The last blockading ship withdrew.".into(),
                ));
            }
        }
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
    pub(super) fn evacuate_blockades(&mut self, defeated: PlayerId) {
        let fleets: Vec<_> = self
            .state
            .locations
            .iter()
            .filter(|l| l.controller == Some(defeated))
            .filter_map(|l| Some((l.location_id, l.military.siege.as_ref()?.clone())))
            .filter(|(_, s)| s.attacker != defeated && s.forces.ships > 0)
            .collect();
        for (origin, siege) in fleets {
            let route = self
                .state
                .locations
                .iter()
                .filter(|l| l.controller == Some(siege.attacker))
                .filter_map(|l| {
                    Some((
                        self.fleet_ticks(siege.attacker, origin, l.location_id)?,
                        l.location_id,
                        &l.name,
                    ))
                })
                .min();
            if let Some((ticks, destination, name)) = route {
                let text = format!(
                    "The world became a remnant. The blockading fleet is returning to {name}."
                );
                self.launch_flight(siege.attacker, origin, destination, siege.forces, ticks);
                self.log_war(
                    siege.attacker,
                    notice(WarEvent::FleetLaunched, origin, Some(defeated), text),
                );
            }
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
        if let Some(s) = &l.military.siege
            && (l.controller == Some(id) || s.attacker == id)
        {
            if l.controller == Some(id) {
                intel.forces = s.forces;
                intel.fixed = Forces::default();
                intel.strength = self.strengths(s.attacker);
            } else {
                if s.forces.ships > 0 {
                    intel.fixed.ships = 0;
                    intel.forces.ships = 0;
                }
                if s.capture_at.is_some() {
                    intel.fixed.troops = 0;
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
        let hold = continuing_hold.map_or(
            if self.config.balance.friction.is_some()
                && self
                    .player_state(id)
                    .is_ok_and(|p| p.capital == Some(l.location_id))
            {
                1
            } else if intel.capital {
                w.capital_hold
            } else {
                w.hold
            },
            |t| t.0.saturating_sub(self.current_tick().0) as u32,
        );
        let mut plan = forecast(f, self.strengths(id), &intel, hold, stale);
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
                    ResultStage::Occupation => "Relief wins orbit and surface immediately.",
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
        for target in frame
            .bodies
            .iter()
            .filter(|b| b.intel == "owned" && (b.is_capital || tuning.defend_contacts))
        {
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
    pub(super) fn arrive_fleet(&mut self, t: &TransitState) {
        let id = t.player_id;
        let body = t.destination_id;
        let mut f = t.forces.unwrap_or_default();
        let target = self.location_state(body).unwrap();
        let owner = target.controller;
        let siege = target.military.siege.clone();
        let relief = owner == Some(id) && siege.is_some();
        self.log_war(
            id,
            notice(
                WarEvent::FleetArrived,
                body,
                owner,
                format!("Fleet arrived with {}.", f.manifest()),
            ),
        );
        if owner == Some(id) && !relief {
            let l = self.location_state_mut(body).unwrap();
            l.military.forces = l.military.forces.plus(f);
            return;
        }
        if owner.is_none() {
            // A surveyed neutral world is a flyby, never a free colony.
            self.record_survey(id, body);
            if let Some(home) = self
                .state
                .locations
                .iter()
                .filter(|l| l.controller == Some(id))
                .min_by_key(|l| (l.location_id != t.origin_id, l.location_id))
                .map(|l| l.location_id)
            {
                self.launch_flight(id, body, home, f, self.fleet_ticks(id, body, home).unwrap());
            }
            return;
        }
        let target = self.location_state(body).unwrap();
        let friendly = siege.as_ref().filter(|s| s.attacker == id);
        if let Some(s) = friendly {
            f = f.plus(s.forces);
        }
        let plan = self.battle(id, f, self.military_intel(target), target, false);
        let mut defender = if relief {
            siege.as_ref().unwrap().forces
        } else {
            target.military.forces
        };
        let third = siege
            .as_ref()
            .filter(|s| s.attacker != id && !relief && s.forces.ships > 0);
        if let Some(s) = third {
            defender.ships = s.forces.ships;
        }
        let opponent = if let Some(s) = third {
            Some(s.attacker)
        } else if relief {
            siege.as_ref().map(|s| s.attacker)
        } else {
            owner
        };
        let orbital_attack = self.strengths(id).ships.saturating_mul(f.ships);
        let mut report = |action, other, text| self.log_war(id, notice(action, body, other, text));
        let orbit_won = plan.result != ResultStage::RepelledInOrbit;
        report(
            if orbit_won {
                WarEvent::OrbitWon
            } else {
                WarEvent::OrbitLost
            },
            opponent,
            format!(
                "{}. Orbital strength {} against {}. Warships lost on attack {}, on defence {}.",
                if orbit_won {
                    "Orbit secured"
                } else {
                    "Fleet repelled"
                },
                orbital_attack,
                plan.orbit.as_ref().map_or(0, |s| s.defence),
                plan.orbit.as_ref().map_or(0, |s| s.attacker_losses.ships),
                plan.orbit.as_ref().map_or(0, |s| s.defender_losses.ships)
            ),
        );
        if let Some(s) = &plan.orbit {
            f = f.minus(s.attacker_losses);
            defender = defender.minus(s.defender_losses);
        }
        if orbit_won && friendly.is_none() && !relief {
            report(
                WarEvent::BlockadeStarted,
                owner,
                "The blockade shuts down the relay and orbital installations.".into(),
            );
        }
        if let Some(s) = &plan.surface {
            f = f.minus(s.attacker_losses);
            defender = defender.minus(s.defender_losses);
            report(
                if s.attacker_wins {
                    WarEvent::LandingWon
                } else {
                    WarEvent::LandingLost
                },
                if relief { opponent } else { owner },
                format!(
                    "Landing strength {} against {}. Ground forces lost on attack {}, on defence {}.",
                    s.attack, s.defence, s.attacker_losses.troops, s.defender_losses.troops
                ),
            );
        }
        let now = self.current_tick().0;
        let friction = self.config.balance.friction.is_some();
        let l = self.location_state_mut(body).unwrap();
        if friction {
            l.friction.damaged_until = now + 120;
        }
        if relief {
            let s = l.military.siege.as_mut().unwrap();
            s.forces = defender;
            if orbit_won {
                l.military.forces = l.military.forces.plus(f);
                if defender.troops == 0 || s.capture_at.is_none() {
                    let held = s.capture_at.is_some();
                    l.military.siege = None;
                    if held {
                        self.log_war(
                            id,
                            notice(
                                WarEvent::OccupationBroken,
                                body,
                                opponent,
                                "The relief force drove out the occupiers.".into(),
                            ),
                        );
                    }
                }
                self.log_war(id,notice(WarEvent::BlockadeLifted,body,opponent,"Relief forces reopened the relay. Isolated occupiers cannot complete a takeover.".into()));
            }
        } else {
            if third.is_some() {
                if !orbit_won {
                    l.military.siege.as_mut().unwrap().forces.ships = defender.ships;
                }
                l.military.forces.troops = defender.troops;
            } else {
                l.military.forces = defender;
            }
            if orbit_won {
                let prior = friendly.and_then(|s| s.capture_at);
                let deadline = plan.hold_ticks.map(|n| TickId(now + u64::from(n)));
                l.military.siege = Some(Siege {
                    attacker: id,
                    forces: f,
                    hold_ticks: if prior.is_some() {
                        friendly.and_then(|s| s.hold_ticks).or(plan.hold_ticks)
                    } else {
                        plan.hold_ticks
                    },
                    capture_at: deadline,
                });
                if prior.is_none() && deadline.is_some() {
                    self.log_war(
                        id,
                        notice(
                            WarEvent::OccupationStarted,
                            body,
                            owner,
                            "Occupation began. Hold orbit and surface to capture.".into(),
                        ),
                    );
                }
            }
        }
        self.default_besieged_incident(body);
        self.record_survey(id, body);
        self.state.recompute_economy(&self.config.balance);
    }
    pub(crate) fn relocation(&self, id: PlayerId, l: &LocationState) -> Option<ProjectOption> {
        let w = self.config.balance.war()?;
        let p = self.player_state(id).ok()?;
        if l.controller != Some(id) || p.capital == Some(l.location_id) {
            return None;
        }
        let reason = if self.skirmish_finished() {
            Some("The match has ended.".into())
        } else if p.relocating.is_some() {
            Some("Capital relocation is underway.".into())
        } else if !l.economy.connected_to_empire && self.config.balance.friction.is_none() {
            Some("Reconnect the destination relay.".into())
        } else {
            self.available_stock(id, l)
                .shortfall(&w.relocate_cost)
                .map(|e| e.message)
        };
        Some(ProjectOption {
            cost: (&w.relocate_cost).into(),
            ticks: w.relocate_ticks,
            enabled: reason.is_none(),
            reason,
        })
    }
    pub(super) fn relocate(
        &mut self,
        id: PlayerId,
        body: u32,
    ) -> Result<Vec<EventKind>, ValidationError> {
        let w = self.rules()?;
        let offer = self
            .relocation(id, self.location_state(body)?)
            .ok_or_else(|| invalid("Choose another world you own."))?;
        if let Some(msg) = offer.reason {
            return Err(invalid(&msg));
        }
        let cost = w.relocate_cost.clone();
        let end = TickId(self.current_tick().0 + u64::from(offer.ticks));
        let connected = self.location_state(body)?.economy.connected_to_empire;
        self.pay_project_cost(id, body, connected, &cost, "relocation")?;
        self.player_state_mut(id)?.relocating = Some((body, end));
        self.state.recompute_economy(&self.config.balance);
        Ok(vec![])
    }
    pub(super) fn advance_war(&mut self) {
        let Some(w) = self.config.balance.war() else {
            return;
        };
        if self.skirmish_finished() {
            return;
        }
        let now = self.state.tick_id;
        let mut events = Vec::new();
        for l in &mut self.state.locations {
            let Some(owner) = l.controller else { continue };
            let body = l.location_id;
            if let Some(&unit) = l.military.queue.first()
                && (l.economy.connected_to_empire || self.config.balance.friction.is_some())
                && l.factory_level(unit) > 0
            {
                l.military.work += 1;
                if l.military.work >= unit.rule(w).ticks {
                    l.military.work = 0;
                    l.military.queue.remove(0);
                    match unit {
                        UnitKind::Warship => l.military.forces.ships += 1,
                        UnitKind::GroundForce => l.military.forces.troops += 1,
                    }
                    events.push((
                        owner,
                        notice(
                            WarEvent::UnitBuilt,
                            body,
                            None,
                            format!("{} ready for orders.", unit.name()),
                        ),
                    ));
                }
            }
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
            l.pacification_ticks_remaining = w.pacification;
            for i in &mut l.infrastructure {
                if i.condition == InfrastructureCondition::Offline {
                    continue;
                }
                if matches!(
                    i.kind,
                    InfrastructureKind::GroundDefenseSite | InfrastructureKind::DefenseLattice
                ) {
                    i.condition = InfrastructureCondition::Offline;
                    i.wear = self.config.balance.wear.offline;
                } else {
                    i.condition = InfrastructureCondition::Degraded;
                    i.wear = i.wear.max(self.config.balance.wear.degraded);
                }
            }
            events.push((
                s.attacker,
                EventKind::LocationCaptured {
                    location_id: body,
                    attacker_id: s.attacker,
                    defender_id: owner,
                    pacification_ticks: w.pacification,
                },
            ));
            if self
                .state
                .players
                .iter()
                .any(|p| p.player_id == owner && p.capital == Some(body))
            {
                events.push((
                    owner,
                    notice(
                        WarEvent::CapitalLost,
                        body,
                        Some(s.attacker),
                        "The sovereign capital fell.".into(),
                    ),
                ));
            }
        }
        let solo = self.is_solo_match();
        for p in &mut self.state.players {
            if let Some((body, t)) = p.relocating {
                if !self
                    .state
                    .locations
                    .iter()
                    .any(|l| l.location_id == body && l.controller == Some(p.player_id))
                {
                    p.relocating = None;
                } else if t <= now {
                    p.capital = Some(body);
                    p.relocating = None;
                    events.push((
                        p.player_id,
                        notice(
                            WarEvent::CapitalRelocated,
                            body,
                            None,
                            if solo {
                                "Your nexus moved to its new capital."
                            } else {
                                "The sovereign nexus moved to its new capital."
                            }
                            .into(),
                        ),
                    ));
                }
            }
        }
        for (id, e) in events {
            if let EventKind::LocationCaptured {
                location_id,
                attacker_id,
                defender_id,
                ..
            } = e
            {
                self.player_state_mut(attacker_id)
                    .unwrap()
                    .visibility
                    .mark_surveyed(location_id);
                self.player_state_mut(defender_id)
                    .unwrap()
                    .visibility
                    .mark_surveyed(location_id);
                self.record_survey(defender_id, location_id);
                self.record_survey(attacker_id, location_id);
            }
            self.log_war(id, e);
        }
    }
}
