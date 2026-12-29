use super::*;
use crate::{
    escalation::*,
    frame::ProjectOption,
    mind::{AgentKind, Bonus},
    war::WarEvent,
};
use InfrastructureKind as K;

pub(super) const SHUTDOWN_TICKS: u32 = 8;
pub(super) const CASCADE_TICKS: u32 = 36;
const OVERSEER_DELAY: u64 = 4;

fn invalid(s: impl Into<String>) -> ValidationError {
    ValidationError::new("local_order", s)
}
fn notice(
    action: WarEvent,
    body: u32,
    other: Option<PlayerId>,
    text: impl Into<String>,
) -> EventKind {
    EventKind::War {
        battle: None,
        strike: None,
        action,
        body,
        other,
        text: text.into(),
    }
}
impl OrdnanceRules {
    pub(crate) fn fabrication_ticks(&self, saved: u32) -> u32 {
        self.build_ticks.get().saturating_sub(saved).max(1)
    }

    pub(crate) fn storage(&self, level: u8, saved: u32) -> u32 {
        // Payload Fabrication adds a single extra level of storage per arsenal.
        (u32::from(level) + u32::from(saved > 0)) * self.capacity_per_level
    }
}

impl GameSession {
    fn friction_rules(&self) -> Result<&FrictionRules, ValidationError> {
        self.config
            .balance
            .friction
            .as_ref()
            .ok_or_else(|| invalid("This scenario has no local emergency orders."))
    }
    pub(crate) fn available_stock<'a>(
        &'a self,
        id: PlayerId,
        l: &'a LocationState,
    ) -> &'a ResourceStockpiles {
        if l.economy.connected_to_empire {
            &self.player_state(id).unwrap().economy.connected_stockpiles
        } else {
            &l.stockpiles
        }
    }
    pub(crate) fn ordnance_level(&self, id: PlayerId) -> u8 {
        self.player_state(id).map_or(0, |p| {
            p.tech(self.config.balance.mind.as_ref(), Bonus::StrategicOrdnance) as u8
        })
    }
    pub(crate) fn arsenal(&self, id: PlayerId, l: &LocationState) -> Option<Arsenal> {
        let r = self.config.balance.friction.as_ref()?.ordnance.as_ref()?;
        let level = infrastructure_family_level(&l.infrastructure, K::StrategicArsenal);
        if level == 0 || l.controller != Some(id) {
            return None;
        }
        let saved = self
            .player_state(id)
            .ok()?
            .tech(self.config.balance.mind.as_ref(), Bonus::PayloadFabrication);
        let capacity = r.storage(level, saved);
        let reason = if self.skirmish_finished() {
            Some("The match has ended.".into())
        } else if l.recycling(&K::StrategicArsenal) {
            Some("This arsenal is being recycled.".into())
        } else if l.working_level(K::StrategicArsenal) == 0 {
            Some("Repair this arsenal.".into())
        } else if self.ordnance_level(id) == 0 {
            Some("Research Military level 3.".into())
        } else if l.friction.warhead_work.is_some() {
            Some("A warhead is already under construction.".into())
        } else if l.friction.warheads >= capacity {
            Some("The arsenal is full.".into())
        } else {
            self.available_stock(id, l)
                .shortfall(&r.cost)
                .map(|e| e.message)
        };
        Some(Arsenal {
            capacity,
            warheads: l.friction.warheads,
            remaining_ticks: l.friction.warhead_work,
            build: ProjectOption {
                queueable: false,
                cost: (&r.cost).into(),
                ticks: r.fabrication_ticks(saved),
                enabled: reason.is_none(),
                reason,
            },
        })
    }
    pub(super) fn order_warhead(
        &mut self,
        id: PlayerId,
        body: u32,
        cancel: bool,
    ) -> Result<Vec<EventKind>, ValidationError> {
        let l = self.controlled_location_state(id, body)?;
        let a = self
            .arsenal(id, l)
            .ok_or_else(|| invalid("Build a strategic arsenal here first."))?;
        if cancel {
            if a.remaining_ticks.is_none() {
                return Err(invalid("There is no warhead under construction."));
            }
            self.location_state_mut(body)?.friction.warhead_work = None;
        } else {
            if let Some(s) = a.build.reason {
                return Err(invalid(s));
            }
            let cost = self
                .friction_rules()?
                .ordnance
                .as_ref()
                .unwrap()
                .cost
                .clone();
            self.pay_project_cost(id, body, l.economy.connected_to_empire, &cost, "warhead")?;
            self.location_state_mut(body)?.friction.warhead_work = Some(a.build.ticks);
            self.state.recompute_economy(&self.config.balance);
        }
        Ok(vec![])
    }
    pub(crate) fn strike_ticks(&self, origin: u32, target: u32) -> Option<u32> {
        let r = self.config.balance.friction.as_ref()?.ordnance.as_ref()?;
        self.travel_time_for_transit(origin, target, &TransitKind::StrategicStrike)
            .ok()
            .map(|ticks| {
                r.flight_warning
                    .saturating_add(ticks.saturating_mul(STRIKE_FLIGHT_MULTIPLIER))
            })
    }
    fn salvo_blocker(&self, id: PlayerId, l: &LocationState, s: Salvo) -> Option<&'static str> {
        if self.skirmish_finished() {
            Some("The match has ended.")
        } else if self.ordnance_level(id) < s.r#yield.threshold() as u8 {
            Some(match s.r#yield {
                StrikeYield::Cripple => "Research Military level 3.",
                StrikeYield::Destroy => "Specialize in Military at level 4 to destroy worlds.",
            })
        } else if l.working_level(K::StrategicArsenal) == 0 {
            Some("A working strategic arsenal is required.")
        } else if s.warheads == 0 || s.warheads > l.friction.warheads {
            Some("The arsenal needs more completed warheads.")
        } else {
            None
        }
    }
    pub(crate) fn strike_options(
        &self,
        id: PlayerId,
        l: &LocationState,
        interception: u32,
        stale: bool,
    ) -> Option<StrikeOptions> {
        let option = |y: StrikeYield| {
            let needed = interception.saturating_add(y.threshold());
            self.state
                .locations
                .iter()
                .filter(|b| {
                    b.controller == Some(id)
                        && b.infrastructure
                            .iter()
                            .any(|s| s.kind == K::StrategicArsenal)
                })
                .filter_map(|b| {
                    let reason = self
                        .salvo_blocker(
                            id,
                            b,
                            Salvo {
                                r#yield: y,
                                warheads: needed,
                            },
                        )
                        .map(String::from);
                    Some(StrikeOption {
                        origin: b.location_id,
                        ticks: self.strike_ticks(b.location_id, l.location_id)?,
                        warheads_needed: needed,
                        warheads_available: b.friction.warheads,
                        effect: y.effect().into(),
                        enabled: reason.is_none(),
                        reason,
                        stale,
                    })
                })
                .min_by_key(|o| {
                    (
                        !o.enabled,
                        needed.saturating_sub(o.warheads_available),
                        o.ticks,
                        o.origin,
                    )
                })
        };
        Some(StrikeOptions {
            cripple: option(StrikeYield::Cripple)?,
            destroy: option(StrikeYield::Destroy)?,
        })
    }
    pub(super) fn launch_salvo(
        &mut self,
        id: PlayerId,
        origin: u32,
        target: u32,
        s: Salvo,
    ) -> Result<Vec<EventKind>, ValidationError> {
        let l = self.controlled_location_state(id, origin)?;
        let ticks = self
            .strike_ticks(origin, target)
            .ok_or_else(|| invalid("Strategic strikes are unavailable here."))?;
        let p = self.player_state(id)?;
        let live = self
            .sensors(id)
            .is_some_and(|range| self.sees_body(&range, target));
        let intended_owner = self
            .known_defenders(id, self.location_state(target)?, live)
            .filter(|i| !i.destroyed)
            .and_then(|i| i.owner)
            .filter(|other| *other != id);
        if !p.visibility.surveyed_location_ids.contains(&target) || intended_owner.is_none() {
            return Err(invalid("Survey a rival-held world first."));
        }
        if let Some(r) = self.salvo_blocker(id, l, s) {
            return Err(invalid(r));
        }
        self.location_state_mut(origin)?.friction.warheads -= s.warheads;
        let depart = self.current_tick();
        let eta = TickId(depart.0 + u64::from(ticks));
        let transit_id = self.state.next_transit_id();
        self.state.transits.push(TransitState {
            transit_id,
            player_id: id,
            origin_id: origin,
            destination_id: target,
            kind: TransitKind::StrategicStrike,
            depart_tick: depart,
            eta_tick: eta,
            salvo: Some(s),
            warned: vec![],
            forces: None,
            force: None,
            contact_ids: Default::default(),
        });
        self.state
            .transits
            .sort_by_key(|t| (t.eta_tick, t.transit_id));
        Ok(vec![EventKind::War {
            battle: None,
            action: WarEvent::StrikeLaunched,
            body: target,
            other: intended_owner,
            text: format!(
                "{} warheads launched with {} yield.",
                s.warheads,
                <&str>::from(s.r#yield)
            ),
            strike: Some(StrikeNotice {
                transit_id,
                data: StrikeEvent {
                    r#yield: s.r#yield,
                    launched: s.warheads,
                    intercepted: None,
                    landed: None,
                },
            }),
        }])
    }
    pub(super) fn arrive_salvo(&mut self, t: &TransitState) {
        let body = t.destination_id;
        let l = self.location_state(body).unwrap();
        let owner = l.controller;
        let s = t.salvo.unwrap();
        let interception = l.interception();
        let f = s.forecast(interception, false);
        let disarmed = owner.is_none() || owner == Some(t.player_id);
        let result = if disarmed {
            SalvoOutcome::Disarmed
        } else {
            s.outcome(f.landing)
        };
        let now = self.current_tick().0;
        let salvo = SalvoResult {
            tick: now,
            by_id: t.player_id,
            r#yield: s.r#yield,
            launched: s.warheads,
            intercepted: if disarmed { 0 } else { f.intercepted },
            landed: if disarmed { 0 } else { f.landing },
            result,
        };
        self.location_state_mut(body).unwrap().last_impact = Some(Impact {
            salvo,
            interception,
        });
        let log = |game: &mut Self, action, text: String| {
            game.log_war(
                t.player_id,
                EventKind::War {
                    battle: None,
                    action,
                    body,
                    other: owner,
                    text,
                    strike: Some(StrikeNotice {
                        transit_id: t.transit_id,
                        data: StrikeEvent {
                            r#yield: salvo.r#yield,
                            launched: salvo.launched,
                            intercepted: Some(salvo.intercepted),
                            landed: Some(salvo.landed),
                        },
                    }),
                },
            )
        };
        if disarmed {
            log(
                self,
                WarEvent::StrikeDisarmed,
                "The target changed hands. The salvo disarmed.".into(),
            );
            return;
        }
        if result == SalvoOutcome::Stopped {
            let text = if s.warheads == 1 {
                "Defences stopped the warhead.".into()
            } else {
                format!("Defences stopped all {} warheads.", s.warheads)
            };
            log(self, WarEvent::StrikeIntercepted, text);
            return;
        }
        log(
            self,
            WarEvent::StrikeLanded,
            format!(
                "{} intercepted, {} penetrated.",
                salvo.intercepted, salvo.landed
            ),
        );
        let offline = self.config.balance.wear.offline;
        let l = self.location_state_mut(body).unwrap();
        if result == SalvoOutcome::Destroyed {
            l.destroy();
            log(
                self,
                WarEvent::WorldDestroyed,
                "The world and all forces there were destroyed.".into(),
            );
            self.check_defeat(owner.unwrap(), None);
            for seat in [t.player_id, owner.unwrap()] {
                self.player_state_mut(seat)
                    .unwrap()
                    .visibility
                    .mark_surveyed(body);
                self.record_survey(seat, body);
            }
        } else {
            for i in &mut l.infrastructure {
                if i.condition != InfrastructureCondition::Offline
                    && !l.crippled_families.contains(&i.kind)
                {
                    l.crippled_families.push(i.kind.clone());
                }
                i.condition = InfrastructureCondition::Offline;
                i.wear = offline;
            }
            let halve = |f: &mut crate::war::Forces| {
                f.ships /= CRIPPLE_SURVIVOR_DIVISOR;
                f.troops /= CRIPPLE_SURVIVOR_DIVISOR;
            };
            halve(&mut l.military.forces);
            if let Some(b) = &mut l.military.battle {
                halve(&mut b.fleet);
                if let Some(s) = &mut l.military.siege {
                    halve(&mut s.forces);
                }
                for (_, f) in &mut l.military.waiting {
                    halve(f);
                }
                l.military.waiting.retain(|(_, f)| f.ships > 0);
                if b.stage == crate::war::Stage::Surface
                    && l.military
                        .siege
                        .as_ref()
                        .is_some_and(|s| s.attacker == b.attacker && s.forces.ships == 0)
                {
                    l.military.siege.as_mut().unwrap().forces.troops = 0;
                }
            }
            l.infrastructure_projects.clear();
            l.friction.damaged_until = now + 120;
            log(
                self,
                WarEvent::WorldCrippled,
                "Every installation went offline. Half the stationed forces survived.".into(),
            );
        }
        self.state.recompute_economy(&self.config.balance);
    }
    pub(crate) fn interruption(&self, p: &crate::PlayerState) -> Option<String> {
        let r = p.training.as_ref().filter(|r| r.stalled)?;
        Some(
            if r.ascension_site_location_id.is_some_and(|id| {
                self.location_state(id)
                    .is_ok_and(|l| !l.economy.connected_to_empire)
            }) {
                "The ascension site is disconnected."
            } else if r.ascension_site_location_id.is_none()
                && !self.player_has_research_site(p.player_id)
            {
                "Restore a working datacenter on a connected world."
            } else if self.training_worlds(p.player_id)
                < self
                    .config
                    .balance
                    .training(r.target_tier, p.research.models_level)
                    .minimum_worlds
                && r.target_tier != 5
            {
                "Reconnect the required training worlds."
            } else {
                "Available compute is below the run requirement."
            }
            .into(),
        )
    }
    pub(super) fn sync_isolation(&mut self) {
        if self.config.balance.friction.is_none() {
            return;
        }
        let now = self.current_tick();
        for l in &mut self.state.locations {
            let Some(owner) = l.controller else { continue };
            let cut = !l.economy.connected_to_empire;
            if cut == l.friction.isolated {
                continue;
            }
            l.friction.isolated = cut;
            let mut emit = |action, msg: String| {
                self.event_log.push(EventRecord {
                    tick_id: now,
                    player_id: Some(owner),
                    kind: notice(action, l.location_id, None, msg),
                })
            };
            if cut {
                emit(
                    WarEvent::WorldDisconnected,
                    "Local extraction and orders continue while the relay is cut.".into(),
                )
            } else {
                emit(WarEvent::WorldReconnected, "Relay service restored.".into());
                emit(
                    WarEvent::LocalStockDelivered,
                    format!(
                        "Delivered {} common, {} volatiles and {} rare to the pool.",
                        l.stockpiles.common_materials,
                        l.stockpiles.volatiles,
                        l.stockpiles.rare_materials
                    ),
                );
                let p = self
                    .state
                    .players
                    .iter_mut()
                    .find(|p| p.player_id == owner)
                    .unwrap();
                p.treasury.add_assign(&std::mem::take(&mut l.stockpiles));
            }
        }
    }
    fn overseer(&self, id: PlayerId, l: &LocationState) -> bool {
        l.economy.connected_to_empire
            && self.player_state(id).is_ok_and(|p| {
                p.agent_bonus(
                    self.config.balance.mind.as_ref(),
                    AgentKind::MaintenanceOverseer,
                ) > 0
            })
    }
    fn shutdown_quote(&self, id: PlayerId) -> Result<(ResourceStockpiles, u32), ValidationError> {
        let base = &self.friction_rules()?.incident_repair;
        let player = self.player_state(id)?;
        let research = self.config.balance.mind.as_ref();
        let price = 100u32.saturating_sub(player.tech(research, Bonus::SpareParts));
        let ticks = SHUTDOWN_TICKS
            .saturating_sub(player.tech(research, Bonus::HotStandby))
            .max(1);
        Ok((
            crate::balance::scale_cost_by_percent(base.clone(), price),
            ticks,
        ))
    }
    pub(crate) fn incidents(&self, id: PlayerId) -> Vec<Incident> {
        let Ok((cost, ticks)) = self.shutdown_quote(id) else {
            return vec![];
        };
        let mut v: Vec<_> = self
            .state
            .locations
            .iter()
            .filter(|l| l.controller == Some(id))
            .filter_map(|l| {
                let incident = l.friction.incident.as_ref()?;
                let (kind, title) = fault(&incident.family)?;
                let shortfall = self
                    .available_stock(id, l)
                    .shortfall(&cost)
                    .map(|e| e.message);
                let action = if shortfall.is_some() {
                    "continue operation"
                } else {
                    "order a shutdown"
                };
                let ended = self
                    .skirmish_finished()
                    .then(|| "The match has ended.".to_string());
                let reason = ended.clone().or(shortfall);
                let responses = vec![
                    IncidentResponse {
                        id: "shutdown".into(),
                        outage_ticks: ticks,
                        label: "Controlled shutdown".into(),
                        effect:
                            "Briefly shut down this installation to remove its accumulated wear."
                                .into(),
                        cost: (&cost).into(),
                        enabled: reason.is_none(),
                        reason,
                    },
                    IncidentResponse {
                        id: "continue".into(),
                        outage_ticks: self.outage_duration(Some(id), CASCADE_TICKS),
                        label: "Continue operation".into(),
                        effect: "Keep working. There is a one-in-three chance of an outage.".into(),
                        cost: (&ResourceStockpiles::default()).into(),
                        enabled: ended.is_none(),
                        reason: ended,
                    },
                ];
                let now = self.current_tick().0;
                let auto = self.overseer(id, l);
                Some(Incident {
                    agent_response_ticks: auto
                        .then(|| (incident.opened + OVERSEER_DELAY).saturating_sub(now)),
                    id: incident.id,
                    body: l.location_id,
                    kind: kind.into(),
                    title: title.into(),
                    infra: Some(<&str>::from(&incident.family).into()),
                    text: incident.cause.clone(),
                    remaining_ticks: incident.deadline.saturating_sub(now),
                    agent_note: auto
                        .then(|| format!("The Maintenance Overseer will {action} automatically.")),
                    default_response: "continue".into(),
                    responses,
                })
            })
            .collect();
        v.sort_by_key(|i| i.id);
        v
    }
    pub(super) fn respond(
        &mut self,
        id: PlayerId,
        incident: u32,
        response: &str,
        defaulted: bool,
    ) -> Result<Vec<EventKind>, ValidationError> {
        let (cost, shutdown_ticks) = self.shutdown_quote(id)?;
        let l = self
            .state
            .locations
            .iter()
            .find(|l| {
                l.controller == Some(id)
                    && l.friction
                        .incident
                        .as_ref()
                        .is_some_and(|i| i.id == incident)
            })
            .ok_or_else(|| invalid("Choose an open incident on one of your worlds."))?;
        let body = l.location_id;
        if response == "shutdown" {
            self.pay_project_cost(
                id,
                body,
                l.economy.connected_to_empire,
                &cost,
                "controlled shutdown",
            )?
        } else if response != "continue" {
            return Err(invalid("Choose one of the offered responses."));
        }
        let cascade_ticks = self.outage_duration(Some(id), CASCADE_TICKS);
        let l = self.location_state_mut(body)?;
        let i = l.friction.incident.take().unwrap();
        let outage = if response == "shutdown" {
            if let Some(b) = l.infrastructure.iter_mut().find(|b| b.kind == i.family) {
                b.wear = 0;
                b.condition = InfrastructureCondition::Operational;
                l.crippled_families.retain(|k| k != &i.family);
            }
            shutdown_ticks
        } else if i.cascade {
            cascade_ticks
        } else {
            0
        };
        if outage > 0 {
            l.friction.outage = Some((i.family, outage))
        }
        self.state.recompute_economy(&self.config.balance);
        Ok(vec![notice(
            if defaulted {
                WarEvent::IncidentDefaulted
            } else {
                WarEvent::IncidentResolved
            },
            body,
            None,
            if outage == 0 {
                "The crew kept the installation running."
            } else {
                "The installation will return to service after the shutdown."
            },
        )])
    }
    pub(super) fn default_besieged_incident(&mut self, body: u32) {
        let l = self.location_state_mut(body).unwrap();
        if l.military.siege.is_some()
            && let Some(owner) = l.controller
            && l.friction.incident.take().is_some()
        {
            self.log_war(
                owner,
                notice(
                    WarEvent::IncidentDefaulted,
                    body,
                    None,
                    "The blockade forced the crew to continue operation. No cascade occurred.",
                ),
            );
        }
    }

    pub(super) fn advance_friction(&mut self) {
        let Some(r) = &self.config.balance.friction else {
            return;
        };
        let now = self.current_tick();
        let check = now.0.is_multiple_of(u64::from(r.incident_interval.get()));
        let window = r.incident_window.get();
        let cooldown = r.incident_cooldown;
        let mut orders = vec![];
        for l in &mut self.state.locations {
            let Some(owner) = l.controller else { continue };
            if let Some((_, time)) = &mut l.friction.outage {
                *time = time.saturating_sub(1);
                if *time == 0 {
                    l.friction.outage = None
                }
            }
            if l.working_level(K::StrategicArsenal) > 0
                && let Some(work) = &mut l.friction.warhead_work
            {
                *work = work.saturating_sub(1);
                if *work == 0 {
                    l.friction.warhead_work = None;
                    l.friction.warheads += 1;
                    self.event_log.push(EventRecord {
                        tick_id: now,
                        player_id: Some(owner),
                        kind: notice(
                            WarEvent::WarheadBuilt,
                            l.location_id,
                            None,
                            "One strategic warhead is ready.",
                        ),
                    })
                }
            }
            if let Some(i) = &l.friction.incident {
                orders.push((owner, l.location_id, i.id, i.opened, i.deadline));
            }
        }
        for (owner, body, id, opened, deadline) in orders {
            let l = self.location_state(body).unwrap();
            let auto = self.overseer(owner, l) && now.0 >= opened + OVERSEER_DELAY;
            if !auto && now.0 < deadline {
                continue;
            }
            let response = if auto
                && self.shutdown_quote(owner).is_ok_and(|(cost, _)| {
                    self.available_stock(owner, l).shortfall(&cost).is_none()
                }) {
                "shutdown"
            } else {
                "continue"
            };
            if let Ok(events) = self.respond(owner, id, response, !auto) {
                for e in events {
                    self.log_war(owner, e)
                }
                if auto {
                    self.log_war(
                        owner,
                        EventKind::AgentActed {
                            agent: AgentKind::MaintenanceOverseer,
                            location_id: body,
                            action: format!("answered the incident and chose to {response}"),
                        },
                    )
                }
            }
        }
        if !check {
            return;
        }
        for index in 0..self.state.players.len() {
            let owner = self.state.players[index].player_id;
            if self.state.players[index].next_incident_tick > now.0
                || self
                    .state
                    .locations
                    .iter()
                    .any(|l| l.controller == Some(owner) && l.friction.incident.is_some())
            {
                continue;
            }
            let mut candidates = Vec::new();
            let mut total = 0;
            for l in self
                .state
                .locations
                .iter()
                .filter(|l| l.controller == Some(owner))
            {
                for i in &l.infrastructure {
                    if l.recycling(&i.kind)
                        || fault(&i.kind).is_none()
                        || i.condition == InfrastructureCondition::Offline
                        || l.friction.outage(&i.kind)
                    {
                        continue;
                    }
                    let worn = i.condition == InfrastructureCondition::Degraded;
                    let damage = l.friction.damaged_until > now.0;
                    let deferred = worn
                        && !has_queued_infrastructure_family_project(
                            &l.infrastructure_projects,
                            i.kind.clone(),
                        );
                    let weight =
                        3 * u32::from(worn) + 3 * u32::from(deferred) + 6 * u32::from(damage);
                    if weight == 0 {
                        continue;
                    }
                    total += weight;
                    candidates.push((
                        total,
                        l.location_id,
                        i.kind.clone(),
                        if damage {
                            "Recent fighting damaged the installation."
                        } else if deferred {
                            "Wear has accumulated while repairs were deferred."
                        } else {
                            "The worn installation failed during operation."
                        },
                    ));
                }
            }
            if total == 0 {
                continue;
            }
            let roll = (self.next_random_u64() % u64::from(total.max(100))) as u32;
            if let Some((_, body, family, cause)) =
                candidates.into_iter().find(|(limit, ..)| roll < *limit)
            {
                // Keep the seeded incident schedule for other worlds and seats. A fault
                // selected inside a siege consumes its slot without opening a decision.
                let cascade = self.next_random_u64().is_multiple_of(3);
                self.state.players[index].next_incident_tick = now.0 + u64::from(cooldown);
                if self.location_state(body).unwrap().military.siege.is_some() {
                    continue;
                }
                self.state.last_incident += 1;
                let id = self.state.last_incident;
                let extra = self.state.players[index]
                    .tech(self.config.balance.mind.as_ref(), Bonus::IncidentBuffer);
                let l = self.location_state_mut(body).unwrap();
                l.friction.incident = Some(IncidentState {
                    id,
                    family: family.clone(),
                    cause: cause.into(),
                    opened: now.0,
                    deadline: now.0 + u64::from(window) + u64::from(extra),
                    cascade,
                });
                self.log_war(
                    owner,
                    notice(
                        WarEvent::IncidentOpened,
                        body,
                        None,
                        format!("{}. {cause}", fault(&family).unwrap().1),
                    ),
                );
            }
        }
    }
}
