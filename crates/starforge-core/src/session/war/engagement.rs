use super::*;
use crate::frame::{Command, Frame, Owner};

impl Garrison {
    fn stationed(&self, owner: Option<PlayerId>, id: PlayerId) -> Forces {
        if owner == Some(id) {
            self.forces
        } else {
            self.siege
                .as_ref()
                .filter(|s| s.attacker == id)
                .map_or(Forces::default(), |s| s.forces)
        }
    }
    fn stationed_mut(&mut self, owner: Option<PlayerId>, id: PlayerId) -> &mut Forces {
        if owner == Some(id) {
            &mut self.forces
        } else {
            &mut self
                .siege
                .as_mut()
                .filter(|s| s.attacker == id)
                .expect("orbital holder")
                .forces
        }
    }
}
impl Battle {
    fn attacking_from_siege(&self, l: &LocationState) -> bool {
        self.stage == Stage::Surface && l.controller != Some(self.attacker)
    }
    fn attacking_forces(&self, l: &LocationState) -> Forces {
        if self.attacking_from_siege(l) {
            l.military.stationed(l.controller, self.attacker)
        } else {
            self.fleet
        }
    }
    fn attacking_mut<'a>(&'a mut self, l: &'a mut LocationState) -> &'a mut Forces {
        if self.attacking_from_siege(l) {
            l.military.stationed_mut(l.controller, self.attacker)
        } else {
            &mut self.fleet
        }
    }
    fn party(&self, id: PlayerId) -> bool {
        id == self.attacker || id == self.defender
    }
}
impl GameSession {
    fn exchange_lines(&self, l: &LocationState, b: &Battle) -> Exchange {
        let unit = b.stage.unit();
        let (defence_unit, fixed) = if l.controller == Some(b.defender) {
            let intel = self.military_intel(l);
            (intel.strength.count(unit), intel.fixed.count(unit))
        } else {
            (self.strengths(b.defender).count(unit), 0)
        };
        Exchange {
            lines: [
                Line {
                    units: b.attacking_forces(l).count(unit),
                    unit: self.strengths(b.attacker).count(unit),
                    fixed: 0,
                    stance: b.stance[0],
                },
                Line {
                    units: l.military.stationed(l.controller, b.defender).count(unit),
                    unit: defence_unit,
                    fixed,
                    stance: b.stance[1],
                },
            ],
            remainder: b.remainder,
        }
    }
    pub(crate) fn join_forecast(
        &self,
        id: PlayerId,
        l: &LocationState,
        arrivals: Forces,
    ) -> Option<BattleForecast> {
        let b = l.military.battle.as_ref().filter(|b| b.party(id))?;
        let unit = b.stage.unit();
        let side = usize::from(b.defender == id);
        let mut x = self.exchange_lines(l, b);
        x.lines[side].units = x.lines[side].units.saturating_add(arrivals.count(unit));
        let (win, rounds, loss) = x.resolve();
        let own_win = win == (side == 0);
        let casualties = [loss.attacker_lost, loss.defender_lost];
        let stage = StageForecast {
            attack: x.lines[side].strength(),
            defence: x.lines[1 - side].strength(),
            defence_known: true,
            attacker_wins: own_win,
            ticks: (b.next.saturating_sub(self.current_tick().0) as u32)
                .saturating_add((rounds - 1).saturating_mul(self.rules().ok()?.round_ticks.max(1))),
            attacker_losses: Forces::single(unit, casualties[side]),
            defender_losses: Forces::single(unit, casualties[1 - side]),
        };
        let result = match (b.stage, own_win, id == l.controller?) {
            (Stage::Orbit, false, _) => ResultStage::RepelledInOrbit,
            (Stage::Surface, false, _) => ResultStage::RepelledOnSurface,
            (_, true, true) => ResultStage::Relieved,
            (Stage::Orbit, true, false) => ResultStage::Blockade,
            (Stage::Surface, true, false) => {
                ResultStage::landing_win(l.homeworld_of == l.controller)
            }
        };
        let summary = format!(
            "If the reinforcements join the next round, your side {} the {:?} stage in {} ticks.",
            if own_win { "wins" } else { "loses" },
            b.stage,
            stage.ticks
        );
        let (orbit, surface) = if b.stage == Stage::Orbit {
            (Some(stage), None)
        } else {
            (None, Some(stage))
        };
        Some(BattleForecast {
            orbit,
            surface,
            result,
            hold_ticks: (result == ResultStage::Occupation).then(|| self.occupation_ticks(id)),
            cut_ticks: None,
            summary,
            stale: false,
        })
    }
    fn fallback(&self, id: PlayerId, body: u32) -> Option<(u32, u32)> {
        let now = self.current_tick().0;
        let from = self.position_at(body, now)?;
        self.state
            .locations
            .iter()
            .filter(|l| l.controller == Some(id) && l.location_id != body)
            .filter_map(|l| {
                Some((
                    crate::orbit::distance(from, self.position_at(l.location_id, now)?),
                    l.location_id,
                ))
            })
            .min()
            .and_then(|(_, dest)| Some((dest, self.fleet_cruise_ticks(id, body, dest)?)))
    }
    fn battle_notice(
        &self,
        action: WarEvent,
        body: u32,
        actor: PlayerId,
        other: PlayerId,
        detail: &str,
        data: Option<BattleData>,
    ) -> EventKind {
        EventKind::War {
            action,
            body,
            other: Some(other),
            strike: None,
            battle: data,
            text: format!(
                "{} facing {}. {detail}",
                self.player_name(actor),
                self.player_name(other)
            ),
        }
    }
    fn report_battle(
        &mut self,
        action: WarEvent,
        body: u32,
        b: &Battle,
        detail: &str,
        losses: Option<Losses>,
    ) {
        let event = self.battle_notice(
            action,
            body,
            b.attacker,
            b.defender,
            detail,
            Some(BattleData {
                stage: b.stage,
                relief: self.location_state(body).unwrap().controller == Some(b.attacker),
                losses,
            }),
        );
        self.log_war(b.attacker, event);
    }
    pub(crate) fn contest_view(
        &self,
        id: PlayerId,
        l: &LocationState,
        visible: bool,
    ) -> Option<Contest> {
        let b = l.military.battle.as_ref();
        let s = l.military.siege.as_ref();
        let attacker = b.map(|b| b.attacker).or_else(|| s.map(|s| s.attacker))?;
        let defender = b.map(|b| b.defender).or(l.controller)?;
        let party = id == attacker || id == defender;
        if !visible && !party {
            return None;
        }
        let round_ticks = self.rules().ok()?.round_ticks.max(1);
        let engagement = b.map(|b| {
            let x = self.exchange_lines(l, b);
            let (win, rounds, _) = x.resolve();
            let next = b.next.saturating_sub(self.current_tick().0) as u32;
            let side = |i: usize, id| {
                let v = x.lines[i];
                EngagementSide {
                    id,
                    units: v.units,
                    units_at_start: b.start[i],
                    strength: v.strength(),
                    fixed: v.fixed,
                    stance: v.stance,
                }
            };
            Engagement {
                stage: b.stage,
                next_round_ticks: next,
                round_ticks,
                rounds: b.rounds,
                attacker: side(0, attacker),
                defender: side(1, defender),
                forecast: EngagementForecast {
                    winner: if win { "attacker" } else { "defender" }.into(),
                    ticks: next.saturating_add((rounds - 1).saturating_mul(round_ticks)),
                },
                last_round: b.last,
            }
        });
        let stage = match b.map(|b| b.stage) {
            Some(Stage::Orbit) => "orbit_battle",
            Some(Stage::Surface) => "surface_battle",
            None if s.is_some_and(|s| s.capture_at.is_some()) => "hold",
            None => "blockade",
        };
        let options = party.then(|| {
            let over = self.skirmish_finished();
            ContestOptions {
                land: (b.is_none()
                    && id == attacker
                    && s.is_some_and(|s| {
                        s.landing_deferred && s.forces.troops > 0 && s.forces.ships > 0
                    }))
                .then(|| OrderOption {
                    enabled: !over,
                    reason: over.then(|| "The match has ended.".into()),
                }),
                retreat: (id == attacker).then(|| {
                    let route = self.fallback(id, l.location_id);
                    let ships = b
                        .map(|b| b.attacking_forces(l))
                        .or_else(|| s.map(|s| s.forces))
                        .unwrap_or_default()
                        .ships;
                    let reason = if over {
                        Some("The match has ended.")
                    } else if route.is_none() {
                        Some("No other owned world to return to.")
                    } else if ships == 0 {
                        Some("No escort remains in orbit.")
                    } else {
                        None
                    };
                    RetreatOption {
                        enabled: reason.is_none(),
                        reason: reason.map(str::to_owned),
                        destination: route.map(|r| r.0),
                        ticks: route.map(|r| r.1),
                    }
                }),
                stance: StanceOption {
                    current: b.map_or(Stance::Steady, |b| b.stance[usize::from(id == defender)]),
                    enabled: b.is_some() && !over,
                    reason: if over {
                        Some("The match has ended.".into())
                    } else {
                        b.is_none().then(|| "No battle round is pending.".into())
                    },
                },
            }
        });
        // A relief challenge can overlap the still-running occupation clock.
        let hold = s;
        Some(Contest {
            attacker_id: attacker,
            attacker: Owner::from_seat(id, attacker),
            stage: stage.into(),
            engagement,
            options,
            hold_ticks: hold
                .filter(|s| s.capture_at.is_some())
                .and_then(|s| s.hold_ticks.or_else(|| self.rules().ok().map(|w| w.hold))),
            remaining_ticks: hold
                .and_then(|s| s.capture_at)
                .map(|t| t.0.saturating_sub(self.current_tick().0)),
            forces: b
                .map(|b| b.attacking_forces(l))
                .or_else(|| s.map(|s| s.forces)),
        })
    }
    pub(in crate::session) fn land(
        &mut self,
        id: PlayerId,
        body: u32,
    ) -> Result<Vec<EventKind>, ValidationError> {
        let l = self.location_state(body)?;
        if !self
            .contest_view(id, l, false)
            .and_then(|c| c.options?.land)
            .is_some_and(|o| o.enabled)
        {
            return Err(invalid("No troops are awaiting a landing order here."));
        }
        let owner = l.controller.unwrap();
        self.location_state_mut(body)?
            .military
            .siege
            .as_mut()
            .unwrap()
            .landing_deferred = false;
        self.begin_battle(body, id, owner, Stage::Surface, Forces::default());
        Ok(vec![])
    }
    pub(in crate::session) fn set_stance(
        &mut self,
        id: PlayerId,
        body: u32,
        stance: Stance,
    ) -> Result<Vec<EventKind>, ValidationError> {
        let b = self
            .location_state_mut(body)?
            .military
            .battle
            .as_mut()
            .filter(|b| b.party(id))
            .ok_or_else(|| invalid("No active battle for your forces here."))?;
        let i = usize::from(b.defender == id);
        if b.stance[i] == stance {
            return Err(invalid("This stance is already ordered."));
        }
        b.stance[i] = stance;
        let other = if i == 0 { b.defender } else { b.attacker };
        let stage = b.stage;
        Ok(vec![self.battle_notice(
            WarEvent::StanceChanged,
            body,
            id,
            other,
            &format!("Ordered {stance:?} for the next round."),
            Some(BattleData {
                stage,
                relief: false,
                losses: None,
            }),
        )])
    }
    pub(in crate::session) fn retreat(
        &mut self,
        id: PlayerId,
        body: u32,
    ) -> Result<Vec<EventKind>, ValidationError> {
        let l = self.location_state(body)?;
        let option = self
            .contest_view(id, l, false)
            .and_then(|c| c.options?.retreat)
            .ok_or_else(|| invalid("Only an attacking fleet here can retreat."))?;
        if let Some(reason) = option.reason {
            return Err(invalid(&reason));
        }
        let dest = option.destination.unwrap();
        let defender = l
            .military
            .battle
            .as_ref()
            .map(|b| b.defender)
            .or(l.controller)
            .unwrap();
        let mut fleet;
        if let Some(mut b) = l.military.battle.clone() {
            let x = self.exchange_lines(l, &b);
            fleet = b.attacking_forces(l);
            let lost = x.lines[1].hits(x.lines[0], &mut b.remainder[0]);
            fleet = fleet.minus(Forces::single(b.stage.unit(), lost));
            self.report_battle(
                WarEvent::BattleRound,
                body,
                &b,
                "Parting fire struck the withdrawing force.",
                Some(Losses {
                    attacker_lost: lost,
                    defender_lost: 0,
                }),
            );
            let l = self.location_state_mut(body)?;
            if b.attacking_from_siege(l) {
                l.military.siege = None
            }
            l.military.battle = None;
        } else {
            fleet = self.siege_departure(l, id, l.military.siege.as_ref().unwrap().forces);
            self.location_state_mut(body)?.military.siege = None;
        }
        if fleet.ships > 0 {
            self.launch_flight(id, body, dest, fleet, option.ticks.unwrap())
        }
        self.state.recompute_economy(&self.config.balance);
        let detail = if fleet.ships == 0 {
            "The last escort was lost in parting fire.".into()
        } else {
            format!(
                "Withdrew {} to {}.",
                fleet.manifest(),
                self.location_state(dest)?.name
            )
        };
        let event = self.battle_notice(WarEvent::BattleRetreat, body, id, defender, &detail, None);
        self.log_war(id, event);
        self.release_waiting(body);
        Ok(vec![])
    }
    pub(in crate::session) fn release_waiting(&mut self, body: u32) {
        let now = self.current_tick().0;
        let l = self.location_state_mut(body).unwrap();
        if l.military.battle.is_none()
            && let Some((mut paused, at)) = l.military.suspended_landing.take()
            && l.military
                .siege
                .as_ref()
                .is_some_and(|s| s.attacker == paused.attacker && s.forces.ships > 0)
        {
            paused.next = paused.next.saturating_add(now - at);
            l.military.battle = Some(paused);
        }
        if l.military
            .battle
            .as_ref()
            .is_some_and(|b| b.stage == Stage::Orbit)
        {
            return;
        }
        for (id, f) in std::mem::take(&mut l.military.waiting) {
            self.arrive_at_contest(id, body, f)
        }
    }
    pub(super) fn arrive_at_contest(&mut self, id: PlayerId, body: u32, f: Forces) {
        let now = self.current_tick().0;
        let l = self.location_state_mut(body).unwrap();
        let owner = l.controller.expect("inhabited target");
        if let Some(mut b) = l.military.battle.take() {
            if b.party(id) {
                let other = if b.attacker == id {
                    b.defender
                } else {
                    b.attacker
                };
                let stage = b.stage;
                let units = if b.attacker == id {
                    b.attacking_mut(l)
                } else {
                    l.military.stationed_mut(Some(owner), id)
                };
                *units = units.plus(f);
                l.military.battle = Some(b);
                let e = self.battle_notice(
                    WarEvent::BattleReinforced,
                    body,
                    id,
                    other,
                    &format!("{} joined the battle.", f.manifest()),
                    Some(BattleData {
                        stage,
                        relief: false,
                        losses: None,
                    }),
                );
                self.log_war(id, e);
            } else if b.attacking_from_siege(l) {
                let holder = b.attacker;
                l.military.suspended_landing = Some((b, now));
                self.begin_battle(body, id, holder, Stage::Orbit, f);
            } else {
                // Simultaneous challengers fight in stable arrival order.
                l.military.battle = Some(b);
                l.military.waiting.push((id, f));
            }
            return;
        }
        if let Some(s) = &mut l.military.siege {
            if s.attacker == id && s.forces.ships > 0 {
                s.forces = s.forces.plus(f);
                if !s.landing_deferred && s.capture_at.is_none() && s.forces.troops > 0 {
                    self.begin_battle(body, id, owner, Stage::Surface, Forces::default())
                }
                return;
            }
            if s.attacker != id && (s.forces.ships > 0 || id == owner) {
                let holder = s.attacker;
                self.begin_battle(body, id, holder, Stage::Orbit, f);
                return;
            }
        }
        if id == owner {
            l.military.forces = l.military.forces.plus(f)
        } else {
            self.begin_battle(body, id, owner, Stage::Orbit, f)
        }
    }
    fn begin_battle(
        &mut self,
        body: u32,
        attacker: PlayerId,
        defender: PlayerId,
        stage: Stage,
        fleet: Forces,
    ) {
        let now = self.current_tick().0;
        let mut b = Battle {
            stage,
            attacker,
            defender,
            fleet,
            start: [0; 2],
            stance: [Stance::Steady; 2],
            remainder: [0; 2],
            rounds: 0,
            next: now + u64::from(self.rules().unwrap().round_ticks.max(1)),
            last: None,
        };
        let x = self.exchange_lines(self.location_state(body).unwrap(), &b);
        b.start = x.lines.map(|l| l.units);
        if x.lines[1].strength() == 0 {
            self.finish_stage(body, b, x.lines[0].strength() > 0);
        } else {
            self.report_battle(
                WarEvent::BattleStarted,
                body,
                &b,
                &format!("The {stage:?} battle began."),
                None,
            );
            self.location_state_mut(body).unwrap().military.battle = Some(b);
        }
    }
    pub(super) fn advance_battle(&mut self, body: u32) {
        let now = self.current_tick().0;
        let l = self.location_state(body).unwrap();
        if l.military.battle.as_ref().is_none_or(|b| b.next > now) {
            return;
        }
        let mut b = self
            .location_state_mut(body)
            .unwrap()
            .military
            .battle
            .take()
            .unwrap();
        let mut x = self.exchange_lines(self.location_state(body).unwrap(), &b);
        let (losses, winner) = x.volley();
        let l = self.location_state_mut(body).unwrap();
        let stage = b.stage;
        let a = b.attacking_mut(l);
        *a = a.minus(Forces::single(stage.unit(), losses.attacker_lost));
        let d = l.military.stationed_mut(l.controller, b.defender);
        *d = d.minus(Forces::single(stage.unit(), losses.defender_lost));
        b.rounds += 1;
        b.last = Some(losses);
        b.remainder = x.remainder;
        self.report_battle(
            WarEvent::BattleRound,
            body,
            &b,
            &format!(
                "Round {} cost the attackers {} and the defenders {}.",
                b.rounds, losses.attacker_lost, losses.defender_lost
            ),
            Some(losses),
        );
        if let Some(win) = winner {
            self.finish_stage(body, b, win);
            self.release_waiting(body);
        } else {
            b.next = now + u64::from(self.rules().unwrap().round_ticks.max(1));
            self.location_state_mut(body).unwrap().military.battle = Some(b);
        }
    }
    fn finish_stage(&mut self, body: u32, b: Battle, win: bool) {
        let now = self.current_tick().0;
        let friction = self.config.balance.friction.is_some();
        let l = self.location_state(body).unwrap();
        let owner = l.controller.unwrap();
        let hold = self.landing_hold(b.attacker, l, l.controller);
        let relief = owner == b.attacker;
        let l = self.location_state_mut(body).unwrap();
        if friction {
            l.friction.damaged_until = now + 120
        }
        let (action, detail) = match (b.stage, win) {
            (Stage::Orbit, true) => (WarEvent::OrbitWon, "Orbit secured."),
            (Stage::Orbit, false) => (WarEvent::OrbitLost, "Fleet repelled in orbit."),
            (Stage::Surface, true) => (
                WarEvent::LandingWon,
                "The landing force secured the surface.",
            ),
            (Stage::Surface, false) => (WarEvent::LandingLost, "The landing was repelled."),
        };
        self.report_battle(action, body, &b, detail, None);
        if b.stage == Stage::Orbit
            && win
            && let Some((landing, _)) = self
                .location_state_mut(body)
                .unwrap()
                .military
                .suspended_landing
                .take()
        {
            self.report_battle(
                WarEvent::LandingLost,
                body,
                &landing,
                "The landing force surrendered after losing its escorts.",
                None,
            );
        }
        let l = self.location_state_mut(body).unwrap();
        if b.stage == Stage::Orbit && win {
            if relief {
                let occupied = l
                    .military
                    .siege
                    .as_ref()
                    .is_some_and(|s| s.capture_at.is_some() && s.forces.troops > 0);
                if !occupied {
                    l.military.siege = None
                }
                self.report_battle(
                    WarEvent::BlockadeLifted,
                    body,
                    &b,
                    "Relief reopened orbit.",
                    None,
                );
                self.state.recompute_economy(&self.config.balance);
                if occupied && b.fleet.troops > 0 {
                    self.begin_battle(body, b.attacker, b.defender, Stage::Surface, b.fleet);
                } else {
                    let l = self.location_state_mut(body).unwrap();
                    l.military.forces = l.military.forces.plus(b.fleet);
                }
            } else {
                let prior = l.military.siege.take().filter(|s| s.attacker == b.attacker);
                let occupied = prior.as_ref().is_some_and(|s| s.capture_at.is_some());
                let mut siege = prior.unwrap_or(Siege {
                    landing_deferred: false,
                    attacker: b.attacker,
                    forces: Default::default(),
                    capture_at: None,
                    hold_ticks: None,
                });
                siege.forces = siege.forces.plus(b.fleet);
                let troops = siege.forces.troops;
                l.military.siege = Some(siege);
                self.report_battle(
                    WarEvent::BlockadeStarted,
                    body,
                    &b,
                    "The blockade shut down the relay and orbital installations.",
                    None,
                );
                self.state.recompute_economy(&self.config.balance);
                self.default_besieged_incident(body);
                if troops > 0 && !occupied {
                    self.begin_battle(body, b.attacker, owner, Stage::Surface, Forces::default())
                }
            }
        } else if b.stage == Stage::Surface {
            if relief {
                l.military.forces = l.military.forces.plus(b.fleet);
                if win {
                    l.military.siege = None;
                    self.report_battle(
                        WarEvent::OccupationBroken,
                        body,
                        &b,
                        "The relief force drove out the occupiers.",
                        None,
                    );
                }
            } else if !win {
                if l.military
                    .siege
                    .as_ref()
                    .is_some_and(|s| s.forces.ships == 0)
                {
                    l.military.siege = None
                } else {
                    l.military.siege.as_mut().unwrap().landing_deferred = true;
                }
            } else if hold == 0 {
                self.complete_capture(body, owner);
                return;
            } else {
                let s = l.military.siege.as_mut().unwrap();
                s.hold_ticks = Some(hold);
                s.capture_at = Some(TickId(now + u64::from(hold)));
                self.report_battle(
                    WarEvent::OccupationStarted,
                    body,
                    &b,
                    "Occupation began. Hold orbit and surface to capture.",
                    None,
                );
            }
        }
        self.state.recompute_economy(&self.config.balance);
        self.record_survey(b.attacker, body);
    }
}

impl GameSession {
    fn siege_departure(&self, l: &LocationState, id: PlayerId, mut f: Forces) -> Forces {
        let intel = self.military_intel(l);
        let enemy = Line {
            units: l.military.forces.ships,
            unit: intel.strength.ships,
            fixed: 0,
            stance: Stance::Steady,
        };
        f.ships -= enemy.hits(
            Line {
                units: f.ships,
                unit: self.strengths(id).ships,
                fixed: 0,
                stance: Stance::Steady,
            },
            &mut 0,
        );
        f
    }
    pub(super) fn evacuation(
        &mut self,
        id: PlayerId,
        body: u32,
        f: Forces,
    ) -> (Forces, Vec<EventKind>) {
        let l = self.location_state(body).unwrap();
        let Some(b) = l.military.battle.as_ref().filter(|b| b.defender == id) else {
            return (
                if l.military.siege.as_ref().is_some_and(|s| s.attacker == id) {
                    self.siege_departure(l, id, f)
                } else {
                    f
                },
                vec![],
            );
        };
        let x = self.exchange_lines(l, b);
        let stage = b.stage;
        let other = b.attacker;
        let mut carry = b.remainder[1];
        let mut withdrawing = x.lines[1];
        withdrawing.units = f.count(stage.unit());
        let hits = x.lines[0].hits(withdrawing, &mut carry);
        if withdrawing.units > 0 {
            self.location_state_mut(body)
                .unwrap()
                .military
                .battle
                .as_mut()
                .unwrap()
                .remainder[1] = carry;
        }
        let survivors = f.minus(Forces::single(stage.unit(), hits));
        (
            survivors,
            vec![self.battle_notice(
                WarEvent::BattleRetreat,
                body,
                id,
                other,
                &format!("Evacuated under fire, losing {hits} units."),
                Some(BattleData {
                    stage,
                    relief: false,
                    losses: Some(Losses {
                        attacker_lost: 0,
                        defender_lost: hits,
                    }),
                }),
            )],
        )
    }

    pub(in crate::session) fn battle_order(
        &self,
        id: PlayerId,
        frame: &Frame,
        tuning: crate::config::BotTuning,
    ) -> Option<Command> {
        for target in &frame.bodies {
            let Some(contest) = &target.contest else {
                continue;
            };
            let Some(options) = &contest.options else {
                continue;
            };
            if options.land.as_ref().is_some_and(|o| o.enabled)
                && contest.forces.is_some_and(|f| {
                    f.troops * self.strengths(id).troops
                        > target.defence.as_ref().map_or(0, |d| d.surface)
                })
            {
                return Some(Command::Land { body: target.id });
            }
            let Some(eng) = &contest.engagement else {
                continue;
            };
            let l = self.location_state(target.id).ok()?;
            let b = l.military.battle.as_ref()?;
            let side = usize::from(b.defender == id);
            let mut x = self.exchange_lines(l, b);
            let (win, time, _) = x.resolve();
            let winning = win == (side == 0);
            let alternate = if b.stance[side] == Stance::Steady {
                Stance::Press
            } else {
                Stance::Steady
            };
            x.lines[side].stance = alternate;
            let (other, shorter, _) = x.resolve();
            if other == (side == 0) && (!winning || shorter < time) {
                return Some(Command::SetStance {
                    body: target.id,
                    stance: alternate,
                });
            }
            if winning {
                continue;
            }
            if frame.transits.iter().any(|t| {
                t.owner == Owner::You
                    && t.kind == "fleet"
                    && t.destination == target.id
                    && t.arrive_tick <= frame.tick + u64::from(eng.forecast.ticks)
            }) {
                continue;
            }
            if tuning.defend_contacts || tuning.aggressive {
                let candidates = frame
                    .bodies
                    .iter()
                    .filter(|h| {
                        h.id != target.id && h.owner == Some(Owner::You) && h.contest.is_none()
                    })
                    .filter_map(|h| Some((self.fleet_ticks(id, h.id, target.id)?, h.id, h.forces?)))
                    .filter(|(eta, _, f)| *eta < eng.forecast.ticks && f.ships > 0);
                if let Some((_, origin, f)) = candidates
                    .filter(|(_, _, f)| {
                        let mut joined = self.exchange_lines(l, b);
                        joined.lines[side].units = joined.lines[side]
                            .units
                            .saturating_add(f.count(b.stage.unit()));
                        joined.resolve().0 == (side == 0)
                    })
                    .min_by_key(|(eta, h, _)| (*eta, *h))
                {
                    return Some(Command::SendFleet {
                        origin,
                        target: target.id,
                        ships: f.ships,
                        troops: f.troops,
                    });
                }
            }
            if options.retreat.as_ref().is_some_and(|r| r.enabled) {
                let x = self.exchange_lines(l, b);
                let losses = x.lines[1].hits(x.lines[0], &mut b.remainder[0].clone());
                // A failed landing leaves the escorts in orbit anyway.
                if x.lines[0].units > losses {
                    return Some(Command::Retreat { body: target.id });
                }
            }
        }
        None
    }
}
