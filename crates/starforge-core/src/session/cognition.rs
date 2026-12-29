use super::*;
use crate::{
    PlayerState,
    mind::{AgentKind, ResearchOffer, Track, scout_interval},
};

impl GameSession {
    pub(crate) fn raid_strength(&self, target: u32) -> u32 {
        if self
            .state
            .players
            .iter()
            .filter_map(|p| p.training.as_ref())
            .any(|r| r.ascension_site_location_id == Some(target) && !r.exposure_used)
            && let Some(rules) = &self.config.balance.mind
        {
            return rules.ascension_raid_strength;
        }
        self.config
            .balance
            .conflict()
            .map_or(0, |c| c.raid_strength)
    }
    pub(crate) fn public_sequence_site(&self, site: u32) -> bool {
        self.state.players.iter().any(|p| {
            p.training
                .as_ref()
                .and_then(|r| r.ascension_site_location_id)
                == Some(site)
        })
    }
    pub(crate) fn training_cost(&self, tier: u8) -> ResourceStockpiles {
        self.config
            .balance
            .mind
            .as_ref()
            .and_then(|r| r.training_costs.get(&tier))
            .cloned()
            .unwrap_or_default()
    }

    pub(crate) fn training_setup(&self, player: &PlayerState, tier: u8) -> ResourceStockpiles {
        use crate::mind::Bonus;
        let mut cost = self.training_cost(tier);
        let tech = |bonus| player.tech(self.config.balance.mind.as_ref(), bonus);
        cost.common_materials = crate::balance::percent(
            cost.common_materials,
            100u32.saturating_sub(tech(Bonus::SampleReuse)),
        );
        cost.volatiles = crate::balance::percent(
            cost.volatiles,
            100u32.saturating_sub(tech(Bonus::BatchPacking)),
        );
        if tech(Bonus::SyntheticData) > 0 {
            cost.rare_materials = 0;
        }
        cost
    }

    pub(super) fn pay_setup(
        &mut self,
        player: PlayerId,
        cost: &ResourceStockpiles,
    ) -> Result<(), ValidationError> {
        if cost.is_zero() {
            return Ok(());
        }
        let id = self
            .state
            .locations
            .iter()
            .find(|l| l.controller == Some(player) && l.economy.connected_to_empire)
            .ok_or_else(|| {
                ValidationError::new("no_network", "Connect a world to pay the setup cost.")
            })?
            .location_id;
        self.pay_project_cost(player, id, true, cost, "setup")?;
        self.state.recompute_economy(&self.config.balance);
        Ok(())
    }

    pub(crate) fn agent_blocker(
        &self,
        p: &PlayerState,
        agent: AgentKind,
    ) -> Option<ValidationError> {
        let Some(rule) = self
            .config
            .balance
            .mind
            .as_ref()
            .and_then(|m| m.agents.get(&agent))
        else {
            return Some(ValidationError::new(
                "agent_unavailable",
                "This match does not offer that agent.",
            ));
        };
        if p.defeated {
            return Some(ValidationError::new(
                "player_defeated",
                "This sovereign was defeated.",
            ));
        }
        if self.skirmish_finished() {
            return Some(ValidationError::new(
                "game_already_over",
                "The match has ended.",
            ));
        }
        if rule.strength[usize::from(p.model_tier.clamp(1, 4) - 1)] == 0 {
            return Some(ValidationError::new(
                "needs_analytical",
                "Reach Analytical to deploy agents.",
            ));
        }
        if p.agents.iter().any(|a| a.role == <&str>::from(agent)) {
            return Some(ValidationError::new(
                "already_deployed",
                "This agent is already deployed.",
            ));
        }
        let needed = p.agent_cost(self.config.balance.mind.as_ref().unwrap(), agent);
        if p.free_compute() < needed || self.has_waiting_load(p) {
            return Some(ValidationError::new(
                "insufficient_throughput",
                format!("Needs {needed} free throughput after existing reservations."),
            ));
        }
        None
    }

    fn has_waiting_load(&self, p: &PlayerState) -> bool {
        p.agents.iter().any(|a| a.suspended)
            || p.training.as_ref().is_some_and(|r| {
                p.throughput.reserved_for_training < r.required_training_throughput
            })
    }

    pub(super) fn deploy_agent(
        &mut self,
        id: PlayerId,
        agent: AgentKind,
    ) -> Result<Vec<EventKind>, ValidationError> {
        if let Some(error) = self.agent_blocker(self.player_state(id)?, agent) {
            return Err(error);
        }
        let reserved_throughput = self
            .player_state(id)?
            .agent_cost(self.config.balance.mind.as_ref().unwrap(), agent);
        self.player_state_mut(id)?
            .agents
            .push(crate::AgentAssignment {
                role: <&str>::from(agent).into(),
                scope: "empire".into(),
                reserved_throughput,
                suspended: false,
            });
        Ok(vec![EventKind::AgentDeployed { agent }])
    }

    pub(super) fn retire_agent(
        &mut self,
        id: PlayerId,
        agent: AgentKind,
    ) -> Result<Vec<EventKind>, ValidationError> {
        self.require_mind()?;
        let agents = &mut self.player_state_mut(id)?.agents;
        let pos = agents
            .iter()
            .position(|a| a.role == <&str>::from(agent))
            .ok_or_else(|| ValidationError::new("agent_inactive", "Deploy this agent first."))?;
        agents.remove(pos);
        Ok(vec![EventKind::AgentRetired { agent }])
    }

    pub(crate) fn research_offer(
        &self,
        player: &PlayerState,
        track: Track,
        technology: Option<&str>,
    ) -> Result<ResearchOffer<'_>, ValidationError> {
        let rules = self.require_mind()?;
        let done = player.research.completed_ids(track);
        let current = player.research.level_for(ResearchBranch::Technology(track));
        let mut projects = rules.projects(track).filter(|p| !done.contains(&p.id));
        // Track-only scripts advance to the next age before filling old gaps.
        let offer = if let Some(id) = technology {
            projects.find(|p| p.id == id)
        } else {
            projects
                .filter(|p| !player.research.is_researching(track, &p.id))
                .min_by_key(|p| track.project_priority(current, p.level))
        };
        offer.ok_or_else(|| {
            ValidationError::new(
                "invalid_technology",
                format!("Choose an unfinished {} project.", track.name()),
            )
        })
    }
    fn require_mind(&self) -> Result<&crate::mind::MindRules, ValidationError> {
        self.config.balance.mind.as_ref().ok_or_else(|| {
            ValidationError::new("unavailable", "This match does not offer that action.")
        })
    }
    pub(crate) fn research_blocker(
        &self,
        p: &PlayerState,
        track: Track,
        offer: &ResearchOffer<'_>,
    ) -> Option<ValidationError> {
        let target = offer.level;
        let rule = &offer.rule;
        if p.defeated {
            return Some(ValidationError::new(
                "player_defeated",
                "This sovereign was defeated.",
            ));
        }
        if self.skirmish_finished() {
            return Some(ValidationError::new(
                "game_already_over",
                "The match has ended.",
            ));
        }
        if p.research.is_researching(track, &offer.id) {
            return Some(ValidationError::new(
                "research_active",
                format!("{} is already in progress.", offer.name),
            ));
        }
        if p.model_tier < rule.tier {
            return Some(ValidationError::new(
                "tier_required",
                format!(
                    "Reach {} to research level {}.",
                    crate::frame::tier_name(rule.tier),
                    target
                ),
            ));
        }
        if target > track.next_level(p.research.level_for(ResearchBranch::Technology(track))) {
            return Some(ValidationError::new(
                "research_prerequisite",
                format!(
                    "Complete one {} project at level {}.",
                    track.name(),
                    target - 1
                ),
            ));
        }
        if self.has_waiting_load(p) || p.free_compute() < rule.throughput {
            return Some(ValidationError::new(
                "insufficient_throughput",
                format!(
                    "Needs {} free throughput after higher-priority work.",
                    rule.throughput
                ),
            ));
        }
        if !self.player_has_research_site(p.player_id) {
            return Some(ValidationError::new(
                "missing_site",
                "Connect a working datacenter.",
            ));
        }
        p.economy.connected_stockpiles.shortfall(&rule.cost)
    }

    pub(super) fn cancel_research(
        &mut self,
        id: PlayerId,
        track: Option<Track>,
        technology: Option<&str>,
    ) -> Result<Vec<EventKind>, ValidationError> {
        self.require_mind()?;
        let projects = &mut self.player_state_mut(id)?.research.projects;
        // Older clients can omit a selector only if their choice is unambiguous.
        let mut matches = projects.iter().enumerate().filter(|(_, project)| {
            track.is_none_or(|t| project.branch.track() == Some(t))
                && technology.is_none_or(|id| project.matches_technology(id))
        });
        let Some((index, _)) = matches.next() else {
            return Err(ValidationError::new(
                "no_active_project",
                "No research project matches that selection.",
            ));
        };
        if matches.next().is_some() {
            return Err(if track.is_none() && technology.is_none() {
                ValidationError::new(
                    "research_track_required",
                    "Choose which research project to cancel by technology or track.",
                )
            } else {
                ValidationError::new(
                    "research_technology_required",
                    "Choose a technology to cancel when a track has multiple projects.",
                )
            });
        }
        let project = projects.remove(index);
        Ok(vec![EventKind::ResearchCancelled {
            name: project
                .technology_name(self.config.balance.mind.as_ref())
                .map(String::from),
            track: project.branch.track(),
        }])
    }

    pub(super) fn cancel_training(
        &mut self,
        id: PlayerId,
    ) -> Result<Vec<EventKind>, ValidationError> {
        self.require_mind()?;
        let run = self.player_state_mut(id)?.training.take().ok_or_else(|| {
            ValidationError::new(
                "no_active_project",
                "There is no active project of this kind.",
            )
        })?;
        let mut events = vec![EventKind::TrainingCancelled];
        if let Some(location_id) = run.ascension_site_location_id {
            events.push(EventKind::AscensionInterrupted {
                player_id: id,
                location_id,
                reason: "The sequence was abandoned.".into(),
            });
        }
        Ok(events)
    }

    pub(crate) fn complex_gate(
        &self,
        tier: u8,
        l: &LocationState,
        kind: &InfrastructureKind,
    ) -> Option<ValidationError> {
        if *kind != InfrastructureKind::AscensionComplex {
            return None;
        }
        if !self.config.balance.is_full_match() {
            return Some(ValidationError::new(
                "unavailable",
                "This match does not offer ascension.",
            ));
        }
        let need = self.config.balance.mind.as_ref()?.complex_datacenter;
        if tier < crate::balance::TRANSCENDENT
            || l.working_level(InfrastructureKind::Datacenter) < u32::from(need)
        {
            return Some(ValidationError::new(
                "complex_requirements",
                format!("Reach Transcendent and keep a level {need} datacenter working here."),
            ));
        }
        None
    }
    pub(super) fn working_complex(&self, player: PlayerId, site: u32) -> bool {
        self.location_state(site).is_ok_and(|l| {
            !l.recycling(&InfrastructureKind::AscensionComplex)
                && l.controller == Some(player)
                && l.territory == TerritoryState::Owned
                && l.infrastructure.iter().any(|i| {
                    i.kind == InfrastructureKind::AscensionComplex
                        && i.condition != InfrastructureCondition::Offline
                })
        })
    }

    /// Move a live checkpoint only on failure. Reconnecting the old site must
    /// not bounce the run back or reopen its one boosted raid.
    fn transfer_checkpoint(&mut self, index: usize) {
        let player = &self.state.players[index];
        let id = player.player_id;
        let Some(site) = player
            .training
            .as_ref()
            .and_then(|r| r.ascension_site_location_id)
        else {
            return;
        };
        if self.is_valid_ascension_site(id, site)
            || player.tech(
                self.config.balance.mind.as_ref(),
                crate::mind::Bonus::CheckpointReplication,
            ) == 0
        {
            return;
        }
        let Some(location_id) = self.select_ascension_site(id) else {
            return;
        };
        let run = self.state.players[index].training.as_mut().unwrap();
        run.ascension_site_location_id = Some(location_id);
        let kind = EventKind::AscensionStarted {
            player_id: id,
            location_id,
            required_training_throughput: run.required_training_throughput,
            required_ticks: run.required_ticks,
        };
        self.announce_ascension_site(id, location_id);
        self.event_log.push(EventRecord {
            tick_id: self.state.tick_id,
            player_id: Some(id),
            kind,
        });
    }

    pub(super) fn announce_ascension_site(&mut self, id: PlayerId, location_id: u32) {
        for opponent in self.state.players.iter_mut().filter(|p| p.player_id != id) {
            if !opponent.visibility.announced_sites.contains(&location_id) {
                opponent.visibility.announced_sites.push(location_id);
            }
        }
    }

    pub(super) fn allocate_mind(&mut self) {
        for index in 0..self.state.players.len() {
            self.transfer_checkpoint(index);
            let id = self.state.players[index].player_id;
            let site = self.state.players[index]
                .training
                .as_ref()
                .and_then(|r| r.ascension_site_location_id);
            let lost = site.is_some_and(|s| !self.working_complex(id, s));
            let cut = site.is_some_and(|s| {
                !self
                    .location_state(s)
                    .is_ok_and(|l| l.economy.connected_to_empire)
            });
            let worlds = self.training_worlds(id);
            let research_site = self.player_has_research_site(id);
            let p = &mut self.state.players[index];
            let budget = &mut p.throughput;
            let mut free = p
                .economy
                .usable_throughput
                .saturating_sub(budget.reserved_for_model_upkeep);
            let mut shed = Vec::new();
            let mut resume = Vec::new();
            // Walk in service order. Reverse the shutdown events to show which loads were shed first.
            if let Some(site) = site.filter(|_| lost) {
                p.training = None;
                shed.push(EventKind::AscensionInterrupted {
                    player_id: id,
                    location_id: site,
                    reason: "The site or its complex was lost. Restart the sequence.".into(),
                });
            }
            budget.reserved_for_training = 0;
            let mut blocked = false;
            if let Some(run) = &mut p.training {
                let enough = free >= run.required_training_throughput;
                blocked = !enough;
                let stalled = !enough
                    || self.config.balance.friction.is_some() && site.is_none() && !research_site
                    || cut
                    || site.is_none()
                        && worlds
                            < self
                                .config
                                .balance
                                .training(run.target_tier, p.research.models_level)
                                .minimum_worlds;
                if enough {
                    budget.reserved_for_training = run.required_training_throughput;
                    free -= budget.reserved_for_training;
                }
                if run.stalled != stalled {
                    run.stalled = stalled;
                    match (stalled, site) {
                        (true, Some(site)) => shed.push(EventKind::AscensionInterrupted {
                            player_id: id,
                            location_id: site,
                            reason: if cut {
                                "Reconnect the site to resume."
                            } else {
                                "Restore the required throughput to resume."
                            }
                            .into(),
                        }),
                        (false, Some(site)) => {
                            resume.push(EventKind::AscensionResumed { location_id: site })
                        }
                        (true, None) => shed.push(EventKind::TrainingStalled),
                        (false, None) => resume.push(EventKind::TrainingResumed),
                    }
                }
            }
            budget.reserved_for_agents = 0;
            for assignment in &mut p.agents {
                blocked |= free < assignment.reserved_throughput;
                if !blocked {
                    free -= assignment.reserved_throughput;
                    budget.reserved_for_agents += assignment.reserved_throughput;
                }
                if assignment.suspended != blocked {
                    assignment.suspended = blocked;
                    if let Ok(agent) = assignment.role.parse() {
                        if blocked {
                            shed.push(EventKind::AgentSuspended { agent });
                        } else {
                            resume.push(EventKind::AgentResumed { agent });
                        }
                    }
                }
            }
            budget.reserved_for_research = allocate_projects(
                &mut p.research.projects,
                self.config.balance.mind.as_ref(),
                free,
                !blocked && research_site,
                &mut shed,
                &mut resume,
            );
            self.record_compute_transitions(id, shed, resume);
        }
    }

    // Headless rulesets with manual budgets reserve a pool for all research branches.
    pub(super) fn allocate_manual_research(&mut self) {
        for index in 0..self.state.players.len() {
            let p = &self.state.players[index];
            if p.research.projects.is_empty() {
                continue;
            }
            let id = p.player_id;
            let site = self.player_has_research_site(id);
            let free = p
                .throughput
                .reserved_for_research
                .min(p.throughput.available);
            let mut shed = Vec::new();
            let mut resume = Vec::new();
            allocate_projects(
                &mut self.state.players[index].research.projects,
                None,
                free,
                site,
                &mut shed,
                &mut resume,
            );
            self.record_compute_transitions(id, shed, resume);
        }
    }

    fn record_compute_transitions(
        &mut self,
        id: PlayerId,
        shed: Vec<EventKind>,
        resume: Vec<EventKind>,
    ) {
        for kind in shed.into_iter().rev().chain(resume) {
            self.event_log.push(EventRecord {
                tick_id: self.state.tick_id,
                player_id: Some(id),
                kind,
            });
        }
    }

    pub(super) fn run_agents(&mut self) {
        if self.config.balance.mind.is_none() || self.skirmish_finished() {
            return;
        }
        for i in 0..self.state.players.len() {
            let p = &self.state.players[i];
            let id = p.player_id;
            let rules = self.config.balance.mind.as_ref();
            let maintenance = p.agent_bonus(rules, AgentKind::MaintenanceOverseer);
            let scout = p.agent_bonus(rules, AgentKind::ScoutDirector);
            if maintenance > 0 {
                let repair = self
                    .state
                    .locations
                    .iter()
                    .filter(|l| l.controller == Some(id) && l.economy.connected_to_empire)
                    .find_map(|l| {
                        l.infrastructure
                            .iter()
                            .filter(|s| {
                                s.condition != InfrastructureCondition::Operational
                                    && !has_queued_infrastructure_family_project(
                                        &l.infrastructure_projects,
                                        s.kind.clone(),
                                    )
                            })
                            .find_map(|s| {
                                let cost = self
                                    .config
                                    .balance
                                    .repair(
                                        &s.kind,
                                        &s.condition,
                                        l.build_capacity.clone(),
                                        l.has_environmental_hazard,
                                        p,
                                    )
                                    .cost;
                                p.economy
                                    .connected_stockpiles
                                    .can_cover(&cost)
                                    .then_some((l.location_id, s.kind.clone()))
                            })
                    });
                if let Some((site, family)) = repair {
                    let action = format!(
                        "ordered repairs to the {}",
                        <&str>::from(&family).replace('_', " ")
                    );
                    let events = self.apply_queue_infrastructure_repair(id, site, family);
                    self.record_agent_work(
                        id,
                        AgentKind::MaintenanceOverseer,
                        site,
                        action,
                        events,
                    );
                }
            }
            if scout > 0 && self.current_tick().0.is_multiple_of(scout_interval(scout)) {
                let tick = self.current_tick().0;
                let origins: Vec<_> = self
                    .state
                    .locations
                    .iter()
                    .filter(|l| l.controller == Some(id) && l.economy.connected_to_empire)
                    .filter_map(|l| Some((l.location_id, self.position_at(l.location_id, tick)?)))
                    .collect();
                let best = self
                    .state
                    .locations
                    .iter()
                    .filter(|l| {
                        !self
                            .player_state(id)
                            .unwrap()
                            .visibility
                            .surveyed_location_ids
                            .contains(&l.location_id)
                            && self
                                .validate_transit_destination(
                                    id,
                                    l.location_id,
                                    &TransitKind::Survey,
                                )
                                .is_ok()
                    })
                    .filter_map(|l| {
                        let destination = self.position_at(l.location_id, tick)?;
                        origins
                            .iter()
                            .map(|&(origin, position)| {
                                (
                                    crate::orbit::distance(position, destination),
                                    l.location_id,
                                    origin,
                                )
                            })
                            .min()
                    })
                    .min();
                if let Some((_, site, origin)) = best {
                    let events = self.apply_dispatch_transit(id, origin, site, TransitKind::Survey);
                    self.record_agent_work(
                        id,
                        AgentKind::ScoutDirector,
                        site,
                        "commissioned a survey".into(),
                        events,
                    );
                }
            }
        }
    }

    fn record_agent_work(
        &mut self,
        id: PlayerId,
        agent: AgentKind,
        location_id: u32,
        action: String,
        events: Result<Vec<EventKind>, ValidationError>,
    ) {
        if let Ok(events) = events {
            for kind in events.into_iter().chain([EventKind::AgentActed {
                agent,
                location_id,
                action,
            }]) {
                self.event_log.push(EventRecord {
                    tick_id: self.state.tick_id,
                    player_id: Some(id),
                    kind,
                });
            }
        }
    }
}

fn allocate_projects(
    projects: &mut [crate::ResearchProjectState],
    rules: Option<&crate::mind::MindRules>,
    available: u32,
    can_work: bool,
    shed: &mut Vec<EventKind>,
    resume: &mut Vec<EventKind>,
) -> u32 {
    let mut free = available;
    for project in projects {
        let paused = !can_work || free < project.required_research_throughput;
        if !paused {
            free -= project.required_research_throughput;
        }
        if project.paused != paused {
            project.paused = paused;
            let track = project.branch.track();
            let name = project.technology_name(rules).map(String::from);
            if paused {
                shed.push(EventKind::ResearchPaused { track, name });
            } else {
                resume.push(EventKind::ResearchResumed { track, name });
            }
        }
    }
    available - free
}
