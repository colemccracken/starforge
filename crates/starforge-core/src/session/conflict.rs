//! Skirmish expeditions commit their force at launch and meet the current garrison on arrival.
use super::*;
use crate::config::ConflictConfig;

fn active_levels(location: &LocationState, kind: InfrastructureKind) -> u32 {
    location
        .infrastructure
        .iter()
        .filter(|i| i.kind == kind && i.condition != InfrastructureCondition::Offline)
        .map(|i| u32::from(i.tier))
        .sum()
}

impl ConflictConfig {
    pub(crate) fn garrison(&self, location: &LocationState) -> u32 {
        self.garrison_per_level
            .saturating_mul(active_levels(location, InfrastructureKind::MilitaryWorks))
    }
}

impl GameSession {
    pub(crate) fn raid_cut_ticks(&self, target: &LocationState, base: u32) -> u32 {
        use crate::mind::{AgentKind, Bonus};
        let reduction = self.combat_bonus(
            target,
            Bonus::ReliabilitySystems,
            AgentKind::LogisticsCoordinator,
        );
        let duration = crate::balance::percent(base, 100u32.saturating_sub(reduction)).max(1);
        self.outage_duration(target.controller, duration)
    }

    pub(super) fn outage_duration(&self, owner: Option<PlayerId>, duration: u32) -> u32 {
        let cap = owner
            .and_then(|id| self.player_state(id).ok())
            .map_or(0, |p| {
                p.tech(
                    self.config.balance.mind.as_ref(),
                    crate::mind::Bonus::RelayFailover,
                )
            });
        if cap > 0 { duration.min(cap) } else { duration }
    }

    pub(crate) fn combat_bonus(
        &self,
        location: &LocationState,
        track: crate::mind::Bonus,
        agent: crate::mind::AgentKind,
    ) -> u32 {
        let Some(p) = location
            .controller
            .and_then(|id| self.player_state(id).ok())
        else {
            return 0;
        };
        let rules = self.config.balance.mind.as_ref();
        let boost = if location.economy.connected_to_empire {
            p.agent_bonus(rules, agent)
        } else {
            0
        };
        if self.config.balance.friction.is_some() && !location.economy.connected_to_empire {
            0
        } else {
            boost + p.tech(rules, track)
        }
    }
    pub(crate) fn garrison(&self, c: &ConflictConfig, l: &LocationState) -> u32 {
        crate::balance::percent(
            c.garrison(l),
            100 + self.combat_bonus(
                l,
                crate::mind::Bonus::PlanetaryWarfare,
                crate::mind::AgentKind::BattleCoordinator,
            ),
        )
    }
    // Only compare the uplinks this seat has surveyed. The report discloses a
    // target, never the rival's throughput, other colonies or installed levels.
    pub(super) fn surveyed_training_relay(&self, viewer: PlayerId) -> Option<u32> {
        let rules = self.config.balance.conflict()?;
        let intel = &self.player_state(viewer).ok()?.visibility;
        if !self
            .state
            .players
            .iter()
            .any(|p| p.player_id != viewer && p.training.is_some())
        {
            return None;
        }
        if self.config.balance.war().is_some() {
            let sensors = self.sensors(viewer)?;
            return self
                .state
                .locations
                .iter()
                .filter(|l| intel.surveyed_location_ids.contains(&l.location_id))
                .filter_map(|l| {
                    let i =
                        self.known_defenders(viewer, l, self.sees_body(&sensors, l.location_id))?;
                    let owner = self.player_state(i.owner?).ok()?;
                    let run = owner.training.as_ref()?;
                    let public_progress = run.target_tier == self.config.balance.final_tier
                        || self.knows_rival_world(viewer, Some(owner.player_id));
                    (owner.player_id != viewer
                        && i.connected
                        && i.orbital_defence_against(viewer) < rules.raid_strength)
                        .then_some((
                            run.target_tier,
                            if public_progress {
                                run.progress_ticks
                            } else {
                                0
                            },
                            Reverse(owner.player_id),
                            i.contribution,
                            Reverse(l.location_id),
                        ))
                })
                .max()
                .map(|(.., Reverse(id))| id);
        }
        let rival = self
            .state
            .players
            .iter()
            .find(|p| p.player_id != viewer && p.training.is_some())?;
        self.state
            .locations
            .iter()
            .filter(|l| {
                l.controller == Some(rival.player_id)
                    && intel.surveyed_location_ids.contains(&l.location_id)
                    && l.economy.connected_to_empire
                    && self.garrison(rules, l) < rules.raid_strength
            })
            .max_by_key(|l| {
                (
                    l.economy
                        .generated_energy
                        .saturating_add(l.economy.datacenter_capacity),
                    Reverse(l.location_id),
                )
            })
            .map(|l| l.location_id)
    }

    pub(crate) fn expedition_strength(&self, player: PlayerId) -> u32 {
        let Some(rules) = self.config.balance.conflict() else {
            return 0;
        };
        let levels = self
            .state
            .locations
            .iter()
            .filter(|l| l.controller == Some(player) && l.economy.connected_to_empire)
            .map(|l| active_levels(l, InfrastructureKind::MilitaryWorks))
            .sum::<u32>();
        let p = self.player_state(player).expect("active player");
        let m = self.config.balance.mind.as_ref();
        crate::balance::percent(
            levels.saturating_mul(rules.force_per_level),
            100 + p.agent_bonus(m, crate::mind::AgentKind::BattleCoordinator)
                + p.tech(m, crate::mind::Bonus::OrbitalWarfare),
        )
    }

    pub fn victory_path(&self) -> Option<&'static str> {
        if self.state.victory == crate::VictoryState::Ongoing {
            return None;
        }
        self.event_log.iter().rev().find_map(|e| match &e.kind {
            EventKind::VictoryDeclared { reason, .. } => Some(if reason == "military_conquest" {
                "conquest"
            } else {
                "model"
            }),
            _ => None,
        })
    }

    pub(super) fn restore_due_relays(&mut self) {
        if self.config.balance.conflict().is_none() {
            return;
        }
        let now = self.current_tick();
        let mut restored = false;
        for l in &mut self.state.locations {
            if l.relay_restore_at.is_some_and(|t| t <= now) {
                restored = true;
                l.relay_restore_at = None;
                l.relay_status = RelayStatus::Connected;
                self.event_log.push(EventRecord {
                    tick_id: now,
                    player_id: l.controller,
                    kind: EventKind::RelayRestored {
                        location_id: l.location_id,
                    },
                });
            }
        }
        if restored {
            self.state.recompute_economy(&self.config.balance);
        }
    }

    pub(super) fn resolve_conflict_arrival(&mut self, flight: &TransitState) {
        let Some(rules) = self.config.balance.conflict() else {
            return;
        };
        let location_id = flight.destination_id;
        let Ok(target) = self.location_state(location_id) else {
            return;
        };
        let attacker_id = flight.player_id;
        let Some(defender_id) = target.controller.filter(|&id| id != attacker_id) else {
            return;
        };
        let force = flight.force.unwrap_or(0);
        let tick = self.current_tick();
        let result = if flight.kind == TransitKind::Raid {
            // Strength is quoted at launch. A concurrent boosted flight cannot take
            // a second exposure bonus once another raid has cut this running sequence.
            let spent = self
                .player_state(defender_id)
                .ok()
                .and_then(|p| p.training.as_ref())
                .is_some_and(|run| {
                    run.ascension_site_location_id == Some(location_id) && run.exposure_used
                });
            let strength = if spent {
                force.min(rules.raid_strength)
            } else {
                force
            };
            if strength
                <= if self.config.balance.war().is_some() {
                    self.military_intel(target)
                        .orbital_defence_against(attacker_id)
                } else {
                    self.garrison(rules, target)
                }
            {
                EventKind::RaidRepelled { location_id }
            } else {
                let duration = self.raid_cut_ticks(target, rules.cut_ticks);
                if self.config.balance.friction.is_some() {
                    self.location_state_mut(location_id)
                        .unwrap()
                        .friction
                        .damaged_until = tick.0 + 120;
                }
                if let Some(run) = self
                    .player_state_mut(defender_id)
                    .ok()
                    .and_then(|p| p.training.as_mut())
                    .filter(|r| r.ascension_site_location_id == Some(location_id))
                {
                    run.exposure_used = true;
                }
                let target = self.location_state_mut(location_id).unwrap();
                target.relay_status = RelayStatus::Disconnected;
                target.relay_restore_at = Some(TickId(tick.0.saturating_add(u64::from(duration))));
                EventKind::RelayCut {
                    location_id,
                    duration,
                }
            }
        } else if force <= self.garrison(rules, target) {
            EventKind::AssaultRepelled {
                location_id,
                attacker_id,
                defender_id,
            }
        } else {
            // Transfer intact. Captured-world damage would apply here, before relinking.
            let target = self.location_state_mut(location_id).unwrap();
            target.controller = Some(attacker_id);
            target.relay_restore_at = None;
            target.relay_status = RelayStatus::Connected;
            self.refresh_visibility();
            EventKind::LocationCaptured {
                location_id,
                attacker_id,
                defender_id,
                pacification_ticks: 0,
            }
        };
        let captured = matches!(result, EventKind::LocationCaptured { .. });
        self.event_log.push(EventRecord {
            tick_id: tick,
            player_id: Some(attacker_id),
            kind: result,
        });
        self.state.recompute_economy(&self.config.balance);
        if captured {
            self.check_defeat(defender_id, Some(attacker_id));
        }
    }
}
