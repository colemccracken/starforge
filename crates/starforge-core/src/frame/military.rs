use super::*;
impl GameSession {
    pub(super) fn tier_path(&self, p: &PlayerState) -> Vec<TierStep> {
        let bal = &self.config().balance;
        (p.model_tier + 1..=if bal.skirmish.is_some() {
            bal.final_tier
        } else {
            2
        })
            .map(|tier| {
                let r = p.training_quote(bal, tier);
                let mut requirements = vec![];
                if tier == 5 {
                    requirements.push("A connected working ascension complex.".into());
                } else {
                    requirements.push("A working datacenter on one connected world.".into());
                }
                if tier == 3
                    && let Some(s) = &bal.skirmish
                    && s.strategic_datacenter > 0
                {
                    requirements.push(format!(
                        "A level {} connected datacenter.",
                        s.strategic_datacenter
                    ));
                }
                TierStep {
                    tier,
                    name: tier_name(tier),
                    kind: run_kind(tier),
                    required_throughput: r.required_throughput,
                    required_ticks: r.required_ticks,
                    required_worlds: r.minimum_worlds,
                    cost: (&self.training_setup(p, tier)).into(),
                    requirements,
                }
            })
            .collect()
    }
    pub(super) fn installation_description(&self, k: &InfrastructureKind) -> Option<String> {
        let w = self.config().balance.war()?;
        use InfrastructureKind::*;
        let ordnance = self
            .config()
            .balance
            .friction
            .as_ref()
            .and_then(|r| r.ordnance.as_ref());
        let mut description = match k {
            ShipyardRing => format!(
                "Builds warships. Each working level supports {} warships.",
                w.warship.support
            ),
            MilitaryWorks => format!(
                "Trains ground forces. Each working level supports {} troops and adds {} fixed landing defence. Move troops with a warship escort from Analytical.",
                w.ground_force.support,
                self.config().balance.conflict()?.garrison_per_level
            ),
            DefenseLattice => format!(
                "Adds {} fixed orbital defence per working level.",
                w.lattice
            ),
            ComputePlatform => format!(
                "Adds {} datacenter capacity per level in orbit.",
                w.capacity
            ),
            SolarArray => format!("Captures {} energy per level in orbit.", w.solar),
            StrategicArsenal => format!(
                "Requires Military level 3 and a working level-three datacenter. Each arsenal level stores {} warheads. Recycling scraps any stored warheads.",
                ordnance?.capacity_per_level
            ),
            _ => return None,
        };
        if ordnance.is_some() {
            match k {
                MilitaryWorks => description
                    .push_str(" Working levels one and three each add one interception per salvo."),
                DefenseLattice => {
                    description.push_str(" Each working level intercepts one warhead per salvo.")
                }
                ShipyardRing => description
                    .push_str(" Each pair of stationed warships intercepts one warhead per salvo."),
                _ => {}
            }
        }
        Some(description)
    }
    pub(super) fn assault_option(
        &self,
        p: &PlayerState,
        l: &LocationState,
        intel: &Intel,
        stale: bool,
    ) -> Option<AssaultOption> {
        let id = p.player_id;
        let target = l.location_id;
        let (origin, f, ticks) = self.best_fleet(id, target, intel)?;
        let forecast = self.fleet_forecast(id, l, f, intel, stale);
        let reason = if self.skirmish_finished() {
            Some("The match has ended.".into())
        } else {
            self.fleet_validation(id, origin, target, f)
                .err()
                .map(|e| e.message)
        };
        Some(AssaultOption {
            strength: self.strengths(id).ships * f.ships,
            defence: intel.orbital_defence_against(id),
            forces: Some(f),
            forecast: Some(forecast),
            expedition: ExpeditionOption {
                raid_strength: None,
                strength: None,
                defence: None,
                cut_ticks: None,
                origin,
                ticks,
                cost: (&ResourceStockpiles::default()).into(),
                enabled: reason.is_none(),
                reason,
                window: self.launch_window_from(
                    id,
                    target,
                    &TransitKind::Fleet,
                    ticks,
                    Some(origin),
                ),
            },
        })
    }
    fn fleet_forecast(
        &self,
        id: PlayerId,
        l: &LocationState,
        f: Forces,
        i: &Intel,
        stale: bool,
    ) -> BattleForecast {
        if i.observed_tick.is_none() {
            return BattleForecast::unknown(f, self.strengths(id));
        }
        if let Some(forecast) = self.join_forecast(id, l, f) {
            return forecast;
        }
        let f = l
            .military
            .siege
            .as_ref()
            .filter(|s| s.attacker == id)
            .map_or(f, |s| s.forces.plus(f));
        let mut plan = self.battle(id, f, i.clone(), l, stale);
        if l.military
            .siege
            .as_ref()
            .is_some_and(|s| s.attacker == id && s.landing_deferred)
            && f.troops > 0
        {
            plan.summary
                .push_str(" Troops wait aboard until you order a landing.");
        }
        plan
    }
    pub fn preview(
        &self,
        id: PlayerId,
        command: Command,
    ) -> Result<CommandPreview, ValidationError> {
        let frame = self.frame(id, usize::MAX)?;
        let body = |n: u32| frame.bodies.iter().find(|b| b.id == n);
        let mut p = CommandPreview {
            window: None,
            detail: None,
            enabled: true,
            reason: None,
            cost: (&ResourceStockpiles::default()).into(),
            ticks: None,
            forecast: None,
        };
        let mut quote = |cost: &Resources, ticks: u32| {
            p.cost = cost.clone();
            p.ticks = Some(ticks);
        };
        // Quote the work itself, including its full price even when payment is deferred.
        let quoted = match &command {
            Command::Queue {
                order: QueuedOrder::Upgrade { body, infra, .. },
            } => &Command::Upgrade {
                body: *body,
                infra: infra.clone(),
            },
            Command::Queue {
                order: QueuedOrder::Research { track, technology },
            } => &Command::StartResearch {
                track: *track,
                technology: Some(technology.clone()),
            },
            other => other,
        };
        match quoted {
            Command::Exchange { give, amount, .. } => {
                let rate = self.exchange_rate(self.player_state(id)?);
                p.cost = (&give.stock(amount.saturating_mul(rate))).into()
            }
            Command::LaunchStrike {
                origin,
                target,
                warheads,
                r#yield,
            } => {
                p.ticks = body(*origin)
                    .filter(|b| b.arsenal.is_some())
                    .and_then(|_| self.strike_ticks(*origin, *target));
                if let Some(b) =
                    body(*target).filter(|b| b.owner == Some(Owner::Rival) && b.intel == "surveyed")
                    && let Some(n) = b.interception
                {
                    p.forecast = Some(Forecast::Strike(
                        crate::escalation::Salvo {
                            r#yield: *r#yield,
                            warheads: *warheads,
                        }
                        .forecast(n, b.intel_tick.is_some_and(|t| t < frame.tick)),
                    ));
                }
            }
            Command::BuildWarhead { body: n } => {
                if let Some(a) = body(*n).and_then(|b| b.arsenal.as_ref()) {
                    quote(&a.build.cost, a.build.ticks);
                }
            }
            Command::RespondIncident { incident, response } => {
                if let Some(r) = frame
                    .incidents
                    .iter()
                    .find(|i| i.id == *incident)
                    .and_then(|i| i.responses.iter().find(|r| r.id == *response))
                {
                    p.cost = r.cost.clone();
                    if r.id == "shutdown" {
                        p.ticks = Some(r.outage_ticks);
                    }
                }
            }
            Command::BuildUnit { body, unit, count } => {
                if let Some(w) = self.config().balance.war() {
                    let r = unit.rule(w);
                    let player = self.player_state(id)?;
                    let ticks =
                        |kind| player.unit_ticks(self.config().balance.mind.as_ref(), w, kind);
                    let backlog = self
                        .location_state(*body)
                        .ok()
                        .filter(|l| l.controller == Some(id))
                        .map_or(0, |l| {
                            let Some((head, rest)) = l.military.queue.split_first() else {
                                return 0;
                            };
                            // An assembly unlock can leave the active unit due on the next tick.
                            let remaining = ticks(*head).saturating_sub(l.military.work).max(1);
                            rest.iter()
                                .fold(remaining, |total, u| total.saturating_add(ticks(*u)))
                        });
                    quote(
                        &(&batch_cost(&r.cost, *count)).into(),
                        backlog.saturating_add(ticks(*unit).saturating_mul(*count)),
                    );
                }
            }
            Command::SendFleet {
                origin,
                target,
                ships,
                troops,
            } => {
                p.ticks = self
                    .location_state(*origin)
                    .ok()
                    .filter(|l| self.available_forces(id, l).is_some())
                    .and_then(|_| self.fleet_ticks(id, *origin, *target));
                if self.config().balance.war().is_some()
                    && let Some(b) = body(*target)
                    && b.owner != Some(Owner::You)
                    && b.defence.is_none()
                {
                    p.forecast = Some(Forecast::Battle(BattleForecast::unknown(
                        Forces {
                            ships: *ships,
                            troops: *troops,
                        },
                        self.strengths(id),
                    )));
                } else if self.config().balance.war().is_some()
                    && let Some(b) = body(*target)
                    && (b.owner == Some(Owner::Rival) || b.contest.is_some())
                    && let Ok(l) = self.location_state(*target)
                    && let Some(i) = self.known_defenders(id, l, b.in_sensor_range)
                {
                    p.forecast = Some(Forecast::Battle(self.fleet_forecast(
                        id,
                        l,
                        Forces {
                            ships: *ships,
                            troops: *troops,
                        },
                        &i,
                        i.observed_tick.is_some_and(|t| t < frame.tick),
                    )));
                }
            }
            Command::Assault { target } => {
                if let Some(o) = body(*target).and_then(|b| b.assault.as_ref()) {
                    quote(&o.expedition.cost, o.expedition.ticks);
                    p.forecast = o.forecast.clone().map(Forecast::Battle);
                } else if self.config().balance.war().is_some()
                    && let Ok(CommandKind::SendFleet {
                        origin,
                        target,
                        ships,
                        troops,
                    }) = self.resolve_frame_command(id, command.clone())
                {
                    p.ticks = self.fleet_ticks(id, origin, target);
                    p.forecast = Some(Forecast::Battle(BattleForecast::unknown(
                        Forces { ships, troops },
                        self.strengths(id),
                    )));
                }
            }
            Command::Survey { target }
            | Command::Claim { target }
            | Command::Pacify { target }
            | Command::Raid { target } => {
                if let Some(b) = body(*target) {
                    let o = match command {
                        Command::Survey { .. } => &b.survey,
                        Command::Claim { .. } => &b.claim,
                        Command::Pacify { .. } => &b.pacify,
                        _ => &b.raid,
                    };
                    let direct = match command {
                        Command::Survey { .. } if o.is_none() => Some(TransitKind::Survey),
                        Command::Raid { .. }
                            if o.is_none()
                                && b.intel == "surveyed"
                                && b.owner == Some(Owner::Rival) =>
                        {
                            Some(TransitKind::Raid)
                        }
                        _ => None,
                    }
                    .and_then(|kind| self.expedition(self.player_state(id).ok()?, *target, kind));
                    if let Some(o) = o.as_ref().or(direct.as_ref()) {
                        quote(&o.cost, o.ticks);
                        if matches!(command, Command::Raid { .. })
                            && b.defence.is_none()
                            && let Some(attack) = o.strength.or(o.raid_strength)
                        {
                            p.forecast = Some(Forecast::Battle(BattleForecast::unknown(
                                Forces {
                                    ships: 1,
                                    troops: 0,
                                },
                                Forces {
                                    ships: attack,
                                    troops: 0,
                                },
                            )));
                        } else if let (Some(attack), Some(defence)) = (o.strength, o.defence) {
                            let wins = attack > defence;
                            let cut = o.cut_ticks.unwrap_or(0);
                            p.forecast = Some(Forecast::Battle(BattleForecast {
                                orbit: (defence > 0).then_some(StageForecast {
                                    ticks: 0,
                                    attack,
                                    defence_known: b.defence.is_some(),
                                    defence,
                                    attacker_wins: wins,
                                    attacker_losses: Default::default(),
                                    defender_losses: Default::default(),
                                }),
                                surface: None,
                                result: if wins {
                                    ResultStage::RelayCut
                                } else {
                                    ResultStage::RepelledInOrbit
                                },
                                cut_ticks: Some(cut),
                                hold_ticks: None,
                                summary: if wins {
                                    format!(
                                        "Raid strength {attack} beats orbital defence {defence}. The relay goes dark."
                                    )
                                } else {
                                    format!(
                                        "Orbital defence {defence} repels this strength {attack} raid."
                                    )
                                },
                                stale: !b.in_sensor_range
                                    && self
                                        .player_state(id)?
                                        .visibility
                                        .surveys
                                        .get(target)
                                        .and_then(|i| i.observed_tick)
                                        .is_some_and(|t| t < frame.tick),
                            }));
                        }
                    }
                }
            }
            Command::Upgrade { body: n, infra } | Command::Repair { body: n, infra } => {
                if let Some(i) = body(*n)
                    .and_then(|b| b.infrastructure.as_ref())
                    .and_then(|v| v.iter().find(|i| i.kind == <&str>::from(infra)))
                    && let Some(o) = if matches!(quoted, Command::Upgrade { .. }) {
                        &i.upgrade
                    } else {
                        &i.repair
                    }
                {
                    quote(&o.cost, o.ticks);
                }
            }
            Command::Land { body: n } => {
                if let Some(c) = body(*n).and_then(|b| b.contest.as_ref())
                    && c.options.as_ref().is_some_and(|o| o.land.is_some())
                    && let Some(f) = c.forces
                    && let Ok(l) = self.location_state(*n)
                {
                    let plan = self.battle(id, f, self.military_intel(l), l, false);
                    p.ticks = plan.surface.as_ref().map(|s| s.ticks);
                    p.forecast = Some(Forecast::Battle(plan));
                }
            }
            Command::Retreat { body: n } => {
                p.ticks = body(*n).and_then(|b| {
                    b.contest
                        .as_ref()?
                        .options
                        .as_ref()?
                        .retreat
                        .as_ref()?
                        .ticks
                });
            }
            Command::SetMining { body: n, material } => {
                p.ticks = body(*n)
                    .and_then(|b| b.mining.as_ref())
                    .and_then(|opts| opts.iter().find(|o| o.material == *material))
                    .map(|o| o.retool_ticks);
            }
            Command::Recycle { body: n, infra } => {
                if let Some(o) = body(*n)
                    .and_then(|b| b.infrastructure.as_ref())
                    .and_then(|rows| rows.iter().find(|i| i.kind == <&str>::from(infra)))
                    .and_then(|i| i.recycle.as_ref())
                {
                    p.ticks = Some(o.ticks);
                }
            }
            Command::StartResearch { track, technology } => {
                if let Some(track) = frame
                    .research
                    .as_ref()
                    .and_then(|r| r.tracks.iter().find(|t| t.kind == *track))
                    && let Some(option) = match technology {
                        Some(id) => track.options.iter().find(|o| o.id == *id),
                        None => track.next.as_ref(),
                    }
                {
                    quote(&option.cost, option.ticks);
                }
            }
            Command::StartTraining => {
                if let Some(o) = frame.training_option {
                    quote(&o.cost, o.required_ticks);
                }
            }
            _ => {}
        }
        // Exercise the same authoritative command path, including legacy rules, without changing the session.
        if let Err(e) = self.clone().issue_frame_command(id, command.clone()) {
            p.enabled = false;
            p.reason = Some(e.message);
        } else if matches!(command, Command::Queue { .. }) {
            p.detail =
                Some("Work starts as soon as it can. Materials are spent at the start.".into());
        } else if let Command::SendFleet { origin, target, .. } = command
            && let Some(ticks) = p.ticks
        {
            p.window =
                self.launch_window_from(id, target, &TransitKind::Fleet, ticks, Some(origin));
            p.detail = Some(
                if body(target).is_some_and(|b| b.owner.is_none()) {
                    "Survey the neutral world and return to base. Flights cannot be recalled."
                } else if p.forecast.is_none() {
                    "Reinforce the destination. Flights cannot be recalled."
                } else {
                    "Fight for orbit on arrival. Flights cannot be recalled."
                }
                .into(),
            );
            if self.muster_window(id, target) > 0
                && self
                    .travel_time_for_transit(origin, target, &TransitKind::Fleet)
                    .is_ok_and(|flight| flight < ticks)
            {
                p.detail
                    .as_mut()
                    .unwrap()
                    .push_str(" The fleet musters at its origin before departure.");
            }
        }
        Ok(p)
    }
}
